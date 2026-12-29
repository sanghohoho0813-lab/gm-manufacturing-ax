import { costBreakdown } from './engines/costing';
import type { Claim, ClaimCause, ClaimReason, ClaimRemedy, DataSet, LocalDate, Order } from './types';
import { traceLot } from './engines/quality';
import { lotBalances } from './engines/inventory';
import { toLocalDate, addDays } from './calendar';

/**
 * Quality claims & returns (B-03, round 6) — rules shared by the command layer, the screens and the tests.
 * Everything here is a lookup over records (LOT trace, other shipments of the LOT, earlier claims): it shows
 * where to look, it does not decide a cause.
 */
export const CLAIM_REASONS: ClaimReason[] = ['cure', 'adhesion', 'appearance', 'quantity', 'damage', 'wrong_item', 'other'];
export const CLAIM_REASON_LABEL: Record<ClaimReason, string> = {
  cure: '경화가 안 되거나 늦음',
  adhesion: '접착·부착 불량',
  appearance: '외관·색상 문제',
  quantity: '수량 차이',
  damage: '포장·운송 파손',
  wrong_item: '다른 제품이 옴',
  other: '기타',
};
export const CLAIM_CAUSES: ClaimCause[] = ['process', 'material', 'transport', 'usage', 'not_found'];
export const CLAIM_CAUSE_LABEL: Record<ClaimCause, string> = {
  process: '제조 공정',
  material: '원재료',
  transport: '포장·운송',
  usage: '사용 조건(고객 현장)',
  not_found: '원인 확인 안 됨(제품 이상 없음)',
};
export const CLAIM_REMEDIES: ClaimRemedy[] = ['replace', 'credit', 'none'];
export const CLAIM_REMEDY_LABEL: Record<ClaimRemedy, string> = {
  replace: '대체품 무상 출하',
  credit: '대금 공제',
  none: '별도 조치 없음',
};
/** what the customer sees as the state (one mapping, like orders) */
export const CLAIM_CUSTOMER_STATUS: Record<Claim['status'], string> = {
  open: '접수됨',
  investigating: '확인 중',
  closed: '처리 완료',
  cancelled: '취소',
};

const ACTIVE: Claim['status'][] = ['open', 'investigating'];

/** LOTs of a product that may not be shipped or promised now: an investigation put them on hold. */
export function heldLots(ds: Pick<DataSet, 'claims'>, productId: string): Set<string> {
  const out = new Set<string>();
  for (const c of Object.values(ds.claims ?? {})) if (c.productId === productId && c.lotHold && ACTIVE.includes(c.status)) out.add(c.lotNo);
  return out;
}

/** How much of a shipped LOT line can still be claimed: shipped qty − earlier claims on it (not cancelled). */
export function claimableQty(ds: DataSet, shipmentId: string, productId: string, lotNo: string, exceptClaimId?: string): number {
  const sh = ds.shipments[shipmentId];
  if (!sh || !['shipped', 'delivered'].includes(sh.status)) return 0;
  const shipped = sh.lines.filter((l) => l.productId === productId && l.lotNo === lotNo).reduce((s, l) => s + l.qty, 0);
  const claimed = Object.values(ds.claims ?? {})
    .filter((c) => c.id !== exceptClaimId && c.shipmentId === shipmentId && c.productId === productId && c.lotNo === lotNo && c.status !== 'cancelled')
    .reduce((s, c) => s + c.qty, 0);
  return Math.max(0, shipped - claimed);
}

/** A claim is accepted for this long after delivery (shipping date when no delivery date). */
export const CLAIM_WINDOW_DAYS = 365;

export function claimDeadline(ds: DataSet, shipmentId: string): LocalDate | null {
  const sh = ds.shipments[shipmentId];
  const at = sh?.deliveredAt ?? sh?.shippedAt;
  return at ? addDays(toLocalDate(at), CLAIM_WINDOW_DAYS) : null;
}

/** Unit value of a finished-goods LOT (its production cost as booked when it was received). */
export function lotUnitCost(ds: DataSet, productId: string, lotNo: string): number {
  return claimUnitCost(ds, productId, lotNo).unitCost;
}

/**
 * D-77: unit cost for a claim's scrapped goods — the LOT's production receipt; when that is missing or 0 (stock
 * entered by adjustment, opening stock) the product's standard cost from the costing engine, marked as an estimate
 * (it used to be 0, so quality-loss totals were understated).
 */
export function claimUnitCost(ds: DataSet, productId: string, lotNo: string): { unitCost: number; basis: 'lot' | 'standard' | 'none' } {
  const rec = ds.ledger.find((e) => e.itemType === 'product' && e.itemId === productId && e.lotNo === lotNo && e.kind === 'fg_receipt' && e.unitPrice > 0);
  if (rec) return { unitCost: rec.unitPrice, basis: 'lot' };
  try {
    const p = ds.products[productId];
    const u = costBreakdown(ds, productId, Math.max(1, p?.minOrderQty ?? 1)).unitCost;
    if (u > 0) return { unitCost: u, basis: 'standard' };
  } catch {
    // no approved formulation / prices not visible — say so instead of guessing
  }
  return { unitCost: 0, basis: 'none' };
}

/** Stock of a held LOT that is physically here and not already picked for a shipment (what "scrap the rest" removes). */
export function heldLotStock(ds: DataSet, productId: string, lotNo: string): number {
  const bal = lotBalances(ds, productId).find((l) => l.lotNo === lotNo)?.qty ?? 0;
  const picked = Object.values(ds.shipments)
    .filter((s) => s.status === 'prepared')
    .reduce((s, sh) => s + sh.lines.filter((l) => l.productId === productId && l.lotNo === lotNo).reduce((a, l) => a + l.qty, 0), 0);
  return Math.max(0, bal - picked);
}

export interface ClaimTrace {
  workOrderCode: string | null;
  inspections: { code: string; status: string; failed: string[] }[];
  materials: { materialId: string; lotNo: string; qty: number }[];
  /** other customers' deliveries of the SAME LOT — who else may be affected (internal only) */
  otherShipments: { code: string; customerId: string; qty: number; date: string | null }[];
  /** stock of this LOT still here (not picked) */
  stockLeft: number;
  /** other claims on the same LOT, and on the same product in the last 90 days */
  sameLot: { code: string; status: Claim['status']; reason: ClaimReason }[];
  sameProduct90d: number;
}

export function claimTrace(ds: DataSet, c: Claim): ClaimTrace {
  const t = traceLot(ds, c.lotNo);
  const wo = t ? ds.workOrders[t.workOrderId] : undefined;
  const since = addDays(toLocalDate(c.createdAt), -90);
  return {
    workOrderCode: wo?.code ?? null,
    inspections: (t?.inspections ?? []).map((i) => ({
      code: i.code,
      status: i.status,
      failed: (ds.inspections[i.id]?.items ?? []).filter((it) => it.pass === false).map((it) => it.label),
    })),
    materials: t?.materials ?? [],
    otherShipments: (t?.shipments ?? [])
      .filter((s) => s.id !== c.shipmentId)
      .map((s) => ({ code: s.code, customerId: s.customerId, qty: s.qty, date: ds.shipments[s.id]?.shippedAt ? toLocalDate(ds.shipments[s.id].shippedAt!) : null })),
    stockLeft: heldLotStock(ds, c.productId, c.lotNo),
    sameLot: Object.values(ds.claims).filter((o) => o.id !== c.id && o.lotNo === c.lotNo && o.status !== 'cancelled').map((o) => ({ code: o.code, status: o.status, reason: o.reason })),
    sameProduct90d: Object.values(ds.claims).filter((o) => o.id !== c.id && o.productId === c.productId && o.status !== 'cancelled' && toLocalDate(o.createdAt) >= since).length,
  };
}

/** Claims that need someone now: open first (oldest first), then investigating. */
export function activeClaims(ds: Pick<DataSet, 'claims'>): Claim[] {
  return Object.values(ds.claims ?? {})
    .filter((c) => ACTIVE.includes(c.status))
    .sort((a, b) => (a.status === b.status ? a.createdAt.localeCompare(b.createdAt) : a.status === 'open' ? -1 : 1));
}

/**
 * Finished goods this order's OWN completed work orders made that sit in a LOT on quality hold (2nd red team P2:
 * held stock was not counted as covering the order, so a duplicate work order could be made while the claim ran).
 * 3rd red team P2: one held LOT balance is shared by the orders of that work order in promise order (each order was
 * credited the whole balance before, so a split work order under-planned the new one).
 */
export function heldOwnStock(ds: DataSet, o: Order, productId: string): number {
  return heldOwnStockByOrder(ds, productId).get(o.id) ?? 0;
}

export function heldOwnStockByOrder(ds: DataSet, productId: string): Map<string, number> {
  const out = new Map<string, number>();
  const held = heldLots(ds, productId);
  if (!held.size) return out;
  const bal = new Map(lotBalances(ds, productId).map((l) => [l.lotNo, Math.max(0, l.qty)]));
  const wants: { order: Order; lotNo: string; qty: number }[] = [];
  for (const w of Object.values(ds.workOrders)) {
    if (w.status !== 'completed' || w.productId !== productId || !w.lotNo || !held.has(w.lotNo)) continue;
    const total = w.allocations.reduce((s, a) => s + a.qty, 0) || 1;
    for (const a of w.allocations) {
      const o = ds.orders[a.orderId];
      if (!o || ['cancelled', 'shipped', 'delivered', 'closed'].includes(o.status)) continue;
      const made = Math.min(a.qty, Math.floor((w.goodQty * a.qty) / total));
      let taken = 0;
      for (const sid of o.shipmentIds) {
        const sh = ds.shipments[sid];
        if (sh && sh.status !== 'cancelled') for (const l of sh.lines) if (l.productId === productId && l.lotNo === w.lotNo) taken += l.qty;
      }
      if (made - taken > 0) wants.push({ order: o, lotNo: w.lotNo, qty: made - taken });
    }
  }
  wants.sort((a, b) => a.order.promisedDate.localeCompare(b.order.promisedDate) || a.order.code.localeCompare(b.order.code));
  for (const w of wants) {
    const k = Math.min(w.qty, bal.get(w.lotNo) ?? 0);
    if (k <= 0) continue;
    bal.set(w.lotNo, (bal.get(w.lotNo) ?? 0) - k);
    out.set(w.order.id, (out.get(w.order.id) ?? 0) + k);
  }
  return out;
}

/**
 * Units of a claim the customer did not send back (recorded at close). A short delivery ('quantity') has nothing to
 * return — 0 even if extra units came back. The screen asks for confirmation exactly when this is > 0 after a PARTIAL
 * return; screen and command use this one rule (re-review: they disagreed for 'quantity' claims).
 */
export function unreturnedFor(c: Pick<Claim, 'reason' | 'qty' | 'returnedQty'>): number {
  return c.reason === 'quantity' ? 0 : Math.max(0, c.qty - c.returnedQty);
}
