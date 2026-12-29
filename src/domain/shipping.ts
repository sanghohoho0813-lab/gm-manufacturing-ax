import type { DataSet, Order, OrderLine, Shipment } from './types';
import { lotBalances } from './engines/inventory';

/**
 * Shipped / prepared / remaining quantities of one order, per product (B-03 partial shipment).
 * Single source for the handlers, the AX order screen and the customer portal, so every screen
 * says the same "600 / 1,000개 출하 · 남은 400개".
 *
 * - shipped: shipments that left the plant (`shipped` or `delivered`)
 * - prepared: a shipment being prepared (picked, not yet shipped)
 * - closed: quantity the customer agreed not to receive (remainder closed)
 * - remaining: ordered − closed − shipped − prepared (what still needs a shipment)
 */
export interface ShipLine {
  productId: string;
  ordered: number;
  shipped: number;
  prepared: number;
  closed: number;
  remaining: number;
}

export interface ShipProgress {
  lines: ShipLine[];
  ordered: number;
  shipped: number;
  prepared: number;
  remaining: number;
  /** quantity closed with the customer's consent (never shipped, no longer owed) */
  closed: number;
  /** ordered − closed − shipped: what the customer is still owed a shipment for */
  unshipped: number;
  shipments: Shipment[];
  /** more than one shipment (or one that does not cover the order) */
  split: boolean;
}

export function shipProgress(ds: Pick<DataSet, 'shipments'>, o: Order): ShipProgress {
  const shipments = o.shipmentIds.map((id) => ds.shipments[id]).filter((s): s is Shipment => !!s && s.status !== 'cancelled');
  const byProduct = new Map<string, ShipLine>();
  for (const l of o.lines) {
    const cur = byProduct.get(l.productId) ?? { productId: l.productId, ordered: 0, shipped: 0, prepared: 0, closed: 0, remaining: 0 };
    cur.ordered += l.qty;
    byProduct.set(l.productId, cur);
  }
  for (const s of shipments) {
    for (const l of s.lines) {
      const cur = byProduct.get(l.productId);
      if (!cur) continue;
      if (s.status === 'prepared') cur.prepared += l.qty;
      else cur.shipped += l.qty;
    }
  }
  for (const c of o.remainderClosed?.lines ?? []) {
    const cur = byProduct.get(c.productId);
    if (cur) cur.closed += c.qty;
  }
  const lines = [...byProduct.values()].map((x) => ({ ...x, remaining: Math.max(0, x.ordered - x.closed - x.shipped - x.prepared) }));
  const sum = (k: keyof Omit<ShipLine, 'productId'>) => lines.reduce((s, l) => s + l[k], 0);
  const ordered = sum('ordered');
  const shipped = sum('shipped');
  return {
    lines,
    ordered,
    shipped,
    prepared: sum('prepared'),
    remaining: sum('remaining'),
    closed: sum('closed'),
    unshipped: Math.max(0, ordered - sum('closed') - shipped),
    shipments,
    split: shipments.length > 1 || shipments.some((s) => s.partial),
  };
}

export const CONSENT_METHODS = ['phone', 'email', 'visit', 'messenger'] as const;
export type ConsentMethod = (typeof CONSENT_METHODS)[number];
export const CONSENT_METHOD_LABEL: Record<ConsentMethod, string> = { phone: '전화', email: '이메일', visit: '방문', messenger: '메신저' };


/**
 * Finished goods that this order's OWN completed work orders made and the order has not shipped
 * (or picked) yet, still on hand. After a split delivery this is the stock the remainder counts on.
 */
export function ownStock(ds: DataSet, o: Order, productId: string): number {
  const bal = new Map(lotBalances(ds, productId).map((l) => [l.lotNo, l.qty]));
  const taken = new Map<string, number>();
  for (const sid of o.shipmentIds) {
    const sh = ds.shipments[sid];
    if (!sh || sh.status === 'cancelled') continue;
    for (const l of sh.lines) if (l.productId === productId) taken.set(l.lotNo, (taken.get(l.lotNo) ?? 0) + l.qty);
  }
  let own = 0;
  for (const w of Object.values(ds.workOrders)) {
    if (w.status !== 'completed' || w.productId !== productId || !w.lotNo) continue;
    const alloc = w.allocations.filter((a) => a.orderId === o.id).reduce((s, a) => s + a.qty, 0);
    if (!alloc) continue;
    const totalAlloc = w.allocations.reduce((s, a) => s + a.qty, 0) || 1;
    const made = Math.min(alloc, Math.floor((w.goodQty * alloc) / totalAlloc));
    own += Math.min(Math.max(0, made - (taken.get(w.lotNo) ?? 0)), bal.get(w.lotNo) ?? 0);
  }
  return own;
}

/**
 * Finished goods of a product that no OTHER order is counting on (single source for
 * ‘재고로 출하 준비’, split delivery, the remainder of a split order and the order screen):
 * on hand − other orders' prepared shipments − what other ready-to-ship orders still need
 * − what other partially shipped orders' own production made for their remainder.
 */
export function freeStock(ds: DataSet, productId: string, orderId: string): number {
  const onHand = lotBalances(ds, productId).reduce((s, l) => s + l.qty, 0);
  const prepared = Object.values(ds.shipments)
    .filter((sh) => sh.status === 'prepared' && sh.orderId !== orderId)
    .reduce((s, sh) => s + sh.lines.filter((l) => l.productId === productId).reduce((a, l) => a + l.qty, 0), 0);
  let promised = 0;
  for (const o of Object.values(ds.orders)) {
    if (o.id === orderId) continue;
    const rest = () => shipProgress(ds, o).lines.find((l) => l.productId === productId)?.remaining ?? 0;
    if (o.status === 'ready_to_ship') promised += rest();
    else if (o.status === 'partially_shipped') promised += Math.min(rest(), ownStock(ds, o, productId));
  }
  return onHand - prepared - promised;
}

/**
 * Order lines as they finally stand: a closed remainder is taken off (from the last line of that product
 * backwards), so revenue, expected cost and coverage are judged on what the customer actually receives.
 */
export function effectiveLines(o: Order): OrderLine[] {
  const left = new Map<string, number>();
  for (const c of o.remainderClosed?.lines ?? []) left.set(c.productId, (left.get(c.productId) ?? 0) + c.qty);
  const out = o.lines.map((l) => ({ ...l }));
  for (let i = out.length - 1; i >= 0; i--) {
    const take = Math.min(out[i].qty, left.get(out[i].productId) ?? 0);
    if (take > 0) {
      out[i].qty -= take;
      left.set(out[i].productId, (left.get(out[i].productId) ?? 0) - take);
    }
  }
  return out.filter((l) => l.qty > 0);
}

export interface RemainderLine {
  productId: string;
  /** Still to ship (excluding a shipment being prepared). */
  remaining: number;
  /** This order's own finished goods on hand for it. */
  ownStock: number;
  /** Quantity open work orders are making for this order. */
  inProduction: number;
  /** What nobody is making yet. */
  toMake: number;
}

/**
 * How the rest of an order will be covered (B-03 remainder): own stock on hand, work orders running,
 * or still to be made. Single source for the remainder task, the order screen's next step and the
 * ‘부족분 재생산’ buttons (offered only for products that really still need making).
 */
export function remainderPlan(ds: DataSet, o: Order): { lines: RemainderLine[]; remaining: number; ownStock: number; inProduction: number; toMake: number; workOrderCodes: string[] } {
  const prog = shipProgress(ds, o);
  const open = Object.values(ds.workOrders).filter((w) => !['completed', 'cancelled'].includes(w.status) && w.allocations.some((a) => a.orderId === o.id));
  const lines = prog.lines.map((l) => {
    const own = Math.min(l.remaining, ownStock(ds, o, l.productId));
    const making = open.filter((w) => w.productId === l.productId).reduce((s, w) => s + w.allocations.filter((a) => a.orderId === o.id).reduce((x, a) => x + a.qty, 0), 0);
    return { productId: l.productId, remaining: l.remaining, ownStock: own, inProduction: making, toMake: Math.max(0, l.remaining - own - making) };
  });
  const sum = (k: 'remaining' | 'ownStock' | 'inProduction' | 'toMake') => lines.reduce((s, l) => s + l[k], 0);
  return { lines, remaining: sum('remaining'), ownStock: sum('ownStock'), inProduction: sum('inProduction'), toMake: sum('toMake'), workOrderCodes: open.map((w) => w.code) };
}

/** One line for staff: what the rest of a split order is waiting for. */
export function remainderTitle(ds: DataSet, o: Order): string {
  const r = remainderPlan(ds, o);
  const n = (v: number) => v.toLocaleString('ko-KR');
  if (r.toMake > 0) return `잔량 ${n(r.remaining)}개 — 부족분 ${n(r.toMake)}개 재생산 또는 재고 확인 (${o.code})`;
  if (r.inProduction > 0) return `잔량 ${n(r.remaining)}개 — ${r.workOrderCodes.join(', ')} 생산 중, 끝나면 잔량 출하 (${o.code})`;
  return `잔량 ${n(r.remaining)}개 — 재고 확보, 잔량 출하 준비 (${o.code})`;
}

/**
 * "제품A 200개, 제품B 1,000개" — quantities of different products are never added into one number
 * (red team: a two-product order showed '부족분 1,200개'). One product → just "1,200개".
 */
export function perProductQty<L extends { productId: string }>(lines: L[], qty: (l: L) => number, name: (productId: string) => string): string {
  const rows = lines.map((l) => ({ id: l.productId, q: qty(l) })).filter((r) => r.q > 0);
  if (rows.length === 1) return `${rows[0].q.toLocaleString('ko-KR')}개`;
  return rows.map((r) => `${name(r.id)} ${r.q.toLocaleString('ko-KR')}개`).join(', ');
}
