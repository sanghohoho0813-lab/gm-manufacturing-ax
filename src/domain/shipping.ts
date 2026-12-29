import type { DataSet, Order, Shipment } from './types';
import { lotBalances } from './engines/inventory';

/**
 * Shipped / prepared / remaining quantities of one order, per product (B-03 partial shipment).
 * Single source for the handlers, the AX order screen and the customer portal, so every screen
 * says the same "600 / 1,000개 출하 · 남은 400개".
 *
 * - shipped: shipments that left the plant (`shipped` or `delivered`)
 * - prepared: a shipment being prepared (picked, not yet shipped)
 * - remaining: ordered − shipped − prepared (what still needs a shipment)
 */
export interface ShipLine {
  productId: string;
  ordered: number;
  shipped: number;
  prepared: number;
  remaining: number;
}

export interface ShipProgress {
  lines: ShipLine[];
  ordered: number;
  shipped: number;
  prepared: number;
  remaining: number;
  /** ordered − shipped: what the customer has not received a shipment for yet */
  unshipped: number;
  shipments: Shipment[];
  /** more than one shipment (or one that does not cover the order) */
  split: boolean;
}

export function shipProgress(ds: Pick<DataSet, 'shipments'>, o: Order): ShipProgress {
  const shipments = o.shipmentIds.map((id) => ds.shipments[id]).filter((s): s is Shipment => !!s && s.status !== 'cancelled');
  const byProduct = new Map<string, ShipLine>();
  for (const l of o.lines) {
    const cur = byProduct.get(l.productId) ?? { productId: l.productId, ordered: 0, shipped: 0, prepared: 0, remaining: 0 };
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
  const lines = [...byProduct.values()].map((x) => ({ ...x, remaining: Math.max(0, x.ordered - x.shipped - x.prepared) }));
  const sum = (k: keyof Omit<ShipLine, 'productId'>) => lines.reduce((s, l) => s + l[k], 0);
  const ordered = sum('ordered');
  const shipped = sum('shipped');
  return {
    lines,
    ordered,
    shipped,
    prepared: sum('prepared'),
    remaining: sum('remaining'),
    unshipped: Math.max(0, ordered - shipped),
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
