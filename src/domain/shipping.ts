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
 * Finished goods of a product that no OTHER order is counting on (single source for
 * ‘재고로 출하 준비’, split delivery and the order screen):
 * on hand − other orders' prepared shipments − what other ready-to-ship orders still need.
 */
export function freeStock(ds: DataSet, productId: string, orderId: string): number {
  const onHand = lotBalances(ds, productId).reduce((s, l) => s + l.qty, 0);
  const prepared = Object.values(ds.shipments)
    .filter((sh) => sh.status === 'prepared' && sh.orderId !== orderId)
    .reduce((s, sh) => s + sh.lines.filter((l) => l.productId === productId).reduce((a, l) => a + l.qty, 0), 0);
  const promised = Object.values(ds.orders)
    .filter((o) => o.id !== orderId && o.status === 'ready_to_ship')
    .reduce((s, o) => s + (shipProgress(ds, o).lines.find((l) => l.productId === productId)?.remaining ?? 0), 0);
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
