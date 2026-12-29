import type { DataSet, Order, OrderLine, Shipment } from './types';
import { lotBalances } from './engines/inventory';
import { heldLots } from './claims';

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


/** Orders whose own finished production is held for them until it ships. */
const CLAIMING: Order['status'][] = ['confirmed', 'in_production', 'ready_to_ship', 'partially_shipped'];

/**
 * (red team round 6) Per LOT of a product: how much each waiting order's OWN completed production still holds
 * there — its share of the work order's good output, minus what it already shipped or picked from that LOT,
 * never more than it still needs. Claims on one LOT never add up to more than the LOT physically has left
 * (on hand − picked shipments); when a LOT lost stock, the earlier promised date is served first.
 * Single source for ownStock, freeStock and which LOT a shipment picks.
 */
/**
 * LOT balances that can be shipped or promised: a LOT on quality hold (a claim under investigation) is left out
 * until the hold ends (B-03 claims). Single source for lotClaims, freeStock and shipment picking.
 */
export function shippableBalances(ds: DataSet, productId: string): ReturnType<typeof lotBalances> {
  const held = heldLots(ds, productId);
  const all = lotBalances(ds, productId);
  return held.size ? all.filter((l) => !held.has(l.lotNo)) : all;
}

/** Stock of a product that is here but on quality hold (shown next to shortages so the reason is clear). */
export function heldStock(ds: DataSet, productId: string): number {
  const held = heldLots(ds, productId);
  return held.size ? lotBalances(ds, productId).filter((l) => held.has(l.lotNo)).reduce((s, l) => s + Math.max(0, l.qty), 0) : 0;
}

export function lotClaims(ds: DataSet, productId: string): Map<string, Map<string, number>> {
  const left = new Map(shippableBalances(ds, productId).map((l) => [l.lotNo, l.qty]));
  for (const sh of Object.values(ds.shipments)) {
    if (sh.status !== 'prepared') continue;
    for (const l of sh.lines) if (l.productId === productId && left.has(l.lotNo)) left.set(l.lotNo, left.get(l.lotNo)! - l.qty);
  }
  const raw: { lotNo: string; order: Order; qty: number }[] = [];
  for (const w of Object.values(ds.workOrders)) {
    if (w.status !== 'completed' || w.productId !== productId || !w.lotNo) continue;
    const totalAlloc = w.allocations.reduce((s, a) => s + a.qty, 0) || 1;
    const per = new Map<string, number>();
    for (const a of w.allocations) per.set(a.orderId, (per.get(a.orderId) ?? 0) + a.qty);
    for (const [orderId, alloc] of per) {
      const o = ds.orders[orderId];
      if (!o || !CLAIMING.includes(o.status)) continue;
      const made = Math.min(alloc, Math.floor((w.goodQty * alloc) / totalAlloc));
      let taken = 0;
      for (const sid of o.shipmentIds) {
        const sh = ds.shipments[sid];
        if (!sh || sh.status === 'cancelled') continue;
        for (const l of sh.lines) if (l.productId === productId && l.lotNo === w.lotNo) taken += l.qty;
      }
      if (made - taken > 0) raw.push({ lotNo: w.lotNo, order: o, qty: made - taken });
    }
  }
  raw.sort((a, b) => a.order.promisedDate.localeCompare(b.order.promisedDate) || a.order.code.localeCompare(b.order.code) || a.lotNo.localeCompare(b.lotNo));
  const need = new Map<string, number>();
  const claims = new Map<string, Map<string, number>>();
  for (const r of raw) {
    if (!need.has(r.order.id)) need.set(r.order.id, shipProgress(ds, r.order).lines.find((l) => l.productId === productId)?.remaining ?? 0);
    const give = Math.min(r.qty, Math.max(0, left.get(r.lotNo) ?? 0), need.get(r.order.id)!);
    if (give <= 0) continue;
    left.set(r.lotNo, (left.get(r.lotNo) ?? 0) - give);
    need.set(r.order.id, need.get(r.order.id)! - give);
    const m = claims.get(r.lotNo) ?? new Map<string, number>();
    m.set(r.order.id, (m.get(r.order.id) ?? 0) + give);
    claims.set(r.lotNo, m);
  }
  return claims;
}

function claimedBy(claims: Map<string, Map<string, number>>, orderId: string): number {
  let n = 0;
  for (const m of claims.values()) n += m.get(orderId) ?? 0;
  return n;
}

/**
 * Finished goods that this order's OWN completed work orders made and the order has not shipped
 * (or picked) yet, still on hand (see lotClaims). After a split delivery this is the stock the remainder counts on.
 */
export function ownStock(ds: DataSet, o: Order, productId: string): number {
  return claimedBy(lotClaims(ds, productId), o.id);
}

/**
 * Finished goods of a product that no OTHER order is counting on (single source for
 * ‘재고로 출하 준비’, split delivery, the remainder of a split order and the order screen):
 * on hand − other orders' picked shipments − what other ready-to-ship orders still need
 * − what other waiting orders' own completed production holds for them (in production, confirmed,
 * partially shipped — red team: an in-production order's finished output was free for anyone).
 */
export function freeStock(ds: DataSet, productId: string, orderId: string, opts: { queue?: boolean } = {}): number {
  const held = heldLots(ds, productId);
  // queue (when SHIPPING a ready-to-ship order): among ready-to-ship orders the earlier promise goes first — a
  // later one keeps only what its own work orders made (red team: a full shipment silently took the stock another,
  // earlier-promised order was made ready from; without an order, two short orders would block each other)
  const me = ds.orders[orderId];
  const queue = !!opts.queue && me?.status === 'ready_to_ship';
  const ahead = (o: Order) => !queue || o.promisedDate < me.promisedDate || (o.promisedDate === me.promisedDate && o.code < me.code);
  const onHand = shippableBalances(ds, productId).reduce((s, l) => s + l.qty, 0);
  const prepared = Object.values(ds.shipments)
    .filter((sh) => sh.status === 'prepared' && sh.orderId !== orderId)
    .reduce((s, sh) => s + sh.lines.filter((l) => l.productId === productId && !held.has(l.lotNo)).reduce((a, l) => a + l.qty, 0), 0);
  const claims = lotClaims(ds, productId);
  // Each order's OWN production is its own; an earlier promise competes only for stock nobody made for anyone
  // (2nd red team P0/P1: counting an earlier ready order's full remainder against everything let one short or
  // held order freeze every shipment of the product — including other orders' own finished work orders).
  let claimedAll = 0;
  for (const m of claims.values()) for (const n of m.values()) claimedAll += n;
  let aheadNeed = 0;
  for (const o of Object.values(ds.orders)) {
    if (o.id === orderId || o.status !== 'ready_to_ship' || !ahead(o)) continue;
    const remaining = shipProgress(ds, o).lines.find((l) => l.productId === productId)?.remaining ?? 0;
    aheadNeed += Math.max(0, remaining - claimedBy(claims, o.id));
  }
  return claimedBy(claims, orderId) + Math.max(0, onHand - prepared - claimedAll - aheadNeed);
}

/**
 * Which LOTs a shipment of this order takes: its own claimed stock first, then stock nobody claims (oldest
 * first), and another order's claimed stock only as a last resort (red team: a full shipment took a split
 * order's own LOT because it was older). `available` is each LOT's balance minus other picked shipments.
 */
export function pickLots(ds: DataSet, orderId: string, productId: string, qty: number, available: { lotNo: string; qty: number }[]): { lotNo: string; qty: number }[] {
  const claims = lotClaims(ds, productId);
  const left = new Map(available.map((l) => [l.lotNo, l.qty]));
  const take = new Map<string, number>();
  let want = qty;
  const grab = (lotNo: string, n: number) => {
    const t = Math.min(n, left.get(lotNo) ?? 0, want);
    if (t <= 0) return;
    left.set(lotNo, left.get(lotNo)! - t);
    take.set(lotNo, (take.get(lotNo) ?? 0) + t);
    want -= t;
  };
  for (const l of available) grab(l.lotNo, claims.get(l.lotNo)?.get(orderId) ?? 0);
  for (const l of available) {
    const others = [...(claims.get(l.lotNo)?.entries() ?? [])].filter(([id]) => id !== orderId).reduce((s, [, n]) => s + n, 0);
    grab(l.lotNo, (left.get(l.lotNo) ?? 0) - others);
  }
  for (const l of available) grab(l.lotNo, left.get(l.lotNo) ?? 0);
  return available.filter((l) => take.has(l.lotNo)).map((l) => ({ lotNo: l.lotNo, qty: take.get(l.lotNo)! }));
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

/** What the order is worth once a closed remainder is taken off (revenue, lists, briefings). */
export function orderAmount(o: Order): number {
  return effectiveLines(o).reduce((s, l) => s + l.qty * l.unitPrice, 0);
}
