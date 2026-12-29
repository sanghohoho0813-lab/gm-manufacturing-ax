import { describe, expect, it } from 'vitest';
import { seedTypeB } from '@/seed/typeB';
import { lotBalances } from '@/domain/engines/inventory';
import { freeStock, ownStock } from '@/domain/shipping';
import type { DataSet, Order } from '@/domain/types';
import { Harness } from './helpers';

/**
 * Round-6 red-team regressions (B-03): the stock a partially shipped order still counts on must not be
 * promised to another order, the remainder of a split order may only take free stock, and a remainder
 * whose own stock was lost can be made again.
 */
const NOW = '2026-11-30T01:00:00.000Z';
const CONSENT = { method: 'phone', contact: '박구매 과장', note: '잔량 다음 주' };
const stockOf = (ds: DataSet, pid: string) => lotBalances(ds, pid).reduce((s, l) => s + l.qty, 0);

/** Order A = the seed's ready-to-ship order with its own 1,200 LOT (prepared shipment removed); order B = same product, confirmed. */
function twoOrders(bQty: number, aExtra = 0) {
  const ds = seedTypeB(NOW);
  const a = ds.orders.sme_ord_0796;
  for (const id of a.shipmentIds) delete ds.shipments[id];
  a.shipmentIds = [];
  a.lines[0].qty += aExtra;
  const b: Order = JSON.parse(JSON.stringify(a));
  Object.assign(b, { id: 'rt_ord_b', code: 'SO-RT-B', customerId: 'sme_c03', status: 'confirmed', shipmentIds: [], workOrderIds: [] });
  b.lines[0].qty = bQty;
  ds.orders[b.id] = b;
  return { ds, a: a.id, b: b.id, pid: a.lines[0].productId };
}

describe('split delivery: stock reservations (red-team regressions)', () => {
  it('the rest of a partially shipped order, still in its own LOT, is not handed to another order', async () => {
    const s = twoOrders(600);
    const h = new Harness('demo-sme', [s.ds], NOW);
    expect(stockOf(s.ds, s.pid)).toBe(1200);
    const sh = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId: s.a, lines: [{ productId: s.pid, qty: 600 }], consent: CONSENT });
    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId: sh.shipmentId, carrier: 'X', trackingNo: 'T-001' });
    const ds = await h.ds();
    expect(ds.orders[s.a].status).toBe('partially_shipped');
    expect(ownStock(ds, ds.orders[s.a], s.pid)).toBe(600);
    expect(freeStock(ds, s.pid, s.b)).toBe(0);
    expect((await h.fail('sme_u_mgr', 'order.readyFromStock', { orderId: s.b })).code).toBe('FG_SHORTAGE');
    // A itself can ship its remainder from that stock
    await h.ok('sme_u_prod', 'shipment.create', { orderId: s.a });
  });

  it('the remainder of a split order (no lines) cannot take stock promised to a ready-to-ship order', async () => {
    const s = twoOrders(500, 500); // A ordered 1,700; 1,200 shipped; the rest has no stock of its own
    const h = new Harness('demo-sme', [s.ds], NOW);
    const sh = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId: s.a, lines: [{ productId: s.pid, qty: 1200 }], consent: CONSENT });
    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId: sh.shipmentId, carrier: 'X', trackingNo: 'T-001' });
    await h.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: s.pid, lotNo: 'B-LOT', delta: 500, reason: '실사 추가 발견' });
    await h.ok('sme_u_mgr', 'order.readyFromStock', { orderId: s.b });
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId: s.a })).code).toBe('FG_SHORTAGE');
    await h.ok('sme_u_prod', 'shipment.create', { orderId: s.b });
  });

  it('a remainder whose own stock was lost after the split can be made again (no false ALREADY_PLANNED)', async () => {
    const s = twoOrders(1);
    const lot = s.ds.workOrders[s.ds.orders[s.a].workOrderIds[0]].lotNo;
    const h = new Harness('demo-sme', [s.ds], NOW);
    const sh = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId: s.a, lines: [{ productId: s.pid, qty: 600 }], consent: CONSENT });
    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId: sh.shipmentId, carrier: 'X', trackingNo: 'T-1' });
    // while its own 600 are on hand there is nothing to make
    expect((await h.fail('sme_u_prod', 'workOrder.create', { productId: s.pid, orderIds: [s.a] })).code).toBe('ALREADY_PLANNED');
    await h.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: s.pid, lotNo: lot, delta: -600, reason: '파손 폐기' });
    const { workOrderId } = await h.ok<{ workOrderId: string }>('sme_u_prod', 'workOrder.create', { productId: s.pid, orderIds: [s.a] });
    const ds = await h.ds();
    expect(ds.workOrders[workOrderId].allocations).toEqual([{ orderId: s.a, qty: 600 }]);
    // and not twice
    expect((await h.fail('sme_u_prod', 'workOrder.create', { productId: s.pid, orderIds: [s.a] })).code).toBe('ALREADY_PLANNED');
  });
});
