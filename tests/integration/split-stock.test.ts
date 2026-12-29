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

/**
 * Independent re-review (round 6): reservations must hold per LOT, for in-production orders too, when two
 * orders share one batch, and a re-planned work order must not repeat quantity already picked.
 */
describe('re-review: one reservation table per LOT (lotClaims)', () => {
  it('R4: a full shipment of another order takes free stock first, not the split order’s own LOT (even if older)', async () => {
    const s = twoOrders(600);
    const h = new Harness('demo-sme', [s.ds], NOW);
    await h.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: s.pid, lotNo: 'ZZ-SPARE', delta: 600, reason: '실사 추가 발견' });
    await h.ok('sme_u_mgr', 'order.readyFromStock', { orderId: s.b });
    const sh = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId: s.a, lines: [{ productId: s.pid, qty: 600 }], consent: CONSENT });
    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId: sh.shipmentId, carrier: 'X', trackingNo: 'T-1' });
    const b = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId: s.b });
    let ds = await h.ds();
    expect(ds.shipments[b.shipmentId].lines.map((l) => l.lotNo)).toEqual(['ZZ-SPARE']);
    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId: b.shipmentId, carrier: 'X', trackingNo: 'T-2' });
    ds = await h.ds();
    expect(ownStock(ds, ds.orders[s.a], s.pid)).toBe(600);
    await h.ok('sme_u_prod', 'shipment.create', { orderId: s.a }); // A's remainder still ships from its own stock
  });

  it('R5: an in-production order’s finished output is held for it; its next work order makes only the rest', async () => {
    const s = twoOrders(600);
    const a = s.ds.orders[s.a];
    a.status = 'in_production';
    a.lines[0].qty = 3000; // its completed work order made 1,200 of 3,000
    const h = new Harness('demo-sme', [s.ds], NOW);
    let ds = await h.ds();
    expect(ownStock(ds, ds.orders[s.a], s.pid)).toBe(1200);
    expect(freeStock(ds, s.pid, s.b)).toBe(0);
    expect((await h.fail('sme_u_mgr', 'order.readyFromStock', { orderId: s.b })).code).toBe('FG_SHORTAGE');
    const { workOrderId } = await h.ok<{ workOrderId: string }>('sme_u_prod', 'workOrder.create', { productId: s.pid, orderIds: [s.a] });
    ds = await h.ds();
    expect(ds.workOrders[workOrderId].allocations).toEqual([{ orderId: s.a, qty: 1800 }]);
  });

  it('R6: a work order re-planned after a split was picked from other stock does not repeat the picked quantity', async () => {
    const ds0 = seedTypeB(NOW);
    const o = ds0.orders.sme_ord_0707;
    const pid = o.lines[0].productId;
    const h = new Harness('demo-sme', [ds0], NOW);
    await h.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: pid, lotNo: 'ZZ-PICK', delta: 300, reason: '실사 추가 발견' });
    await h.ok('sme_u_prod', 'shipment.create', { orderId: o.id, lines: [{ productId: pid, qty: 300 }], consent: CONSENT });
    let ds = await h.ds();
    const wo = Object.values(ds.workOrders).find((w) => w.status !== 'cancelled' && w.allocations.some((a) => a.orderId === o.id))!;
    await h.ok('sme_u_mgr', 'workOrder.cancel', { workOrderId: wo.id, reason: '설비 고장으로 재계획' });
    const { workOrderId } = await h.ok<{ workOrderId: string }>('sme_u_prod', 'workOrder.create', { productId: pid, orderIds: [o.id] });
    ds = await h.ds();
    expect(ds.workOrders[workOrderId].allocations).toEqual([{ orderId: o.id, qty: o.lines[0].qty - 300 }]);
  });

  it('R9: two orders sharing one batch LOT never claim more than the LOT holds; the one left short can re-plan', async () => {
    const s = twoOrders(600);
    const a = s.ds.orders[s.a];
    const d = s.ds.orders[s.b];
    const wo = s.ds.workOrders[a.workOrderIds[0]];
    a.status = 'in_production';
    a.lines[0].qty = 600;
    d.status = 'in_production';
    d.promisedDate = a.promisedDate < '2026-12-20' ? '2026-12-31' : a.promisedDate; // A is promised earlier
    wo.allocations = [{ orderId: a.id, qty: 600 }, { orderId: d.id, qty: 600 }];
    d.workOrderIds = [wo.id];
    const h = new Harness('demo-sme', [s.ds], NOW);
    await h.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: s.pid, lotNo: wo.lotNo!, delta: -700, reason: '파손 폐기' });
    const ds = await h.ds();
    expect(stockOf(ds, s.pid)).toBe(500);
    const ownA = ownStock(ds, ds.orders[a.id], s.pid);
    const ownD = ownStock(ds, ds.orders[d.id], s.pid);
    expect(ownA + ownD).toBe(500);
    expect(ownA).toBe(500); // the earlier promise is served first
    expect(freeStock(ds, s.pid, 'nobody')).toBe(0);
    const { workOrderId } = await h.ok<{ workOrderId: string }>('sme_u_prod', 'workOrder.create', { productId: s.pid, orderIds: [d.id] });
    expect((await h.ds()).workOrders[workOrderId].allocations).toEqual([{ orderId: d.id, qty: 600 }]);
  });

  it('(red team P1-4) a full shipment cannot take stock an earlier-promised ready order counts on; the earlier one ships first', async () => {
    const s = twoOrders(500);
    s.ds.orders[s.b].promisedDate = '2026-12-01'; // B promised before A
    s.ds.orders[s.a].promisedDate = '2026-12-10';
    const h = new Harness('demo-sme', [s.ds], NOW);
    await h.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: s.pid, lotNo: 'ZZ-SPARE', delta: 500, reason: '실사 추가 발견' });
    await h.ok('sme_u_mgr', 'order.readyFromStock', { orderId: s.b }); // B made ready from the spare 500
    const lotA = (await h.ds()).workOrders[s.ds.orders[s.a].workOrderIds[0]].lotNo!;
    await h.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: s.pid, lotNo: lotA, delta: -300, reason: '파손' });
    const ds = await h.ds();
    expect(freeStock(ds, s.pid, s.a, { queue: true })).toBe(900);
    // A's full shipment would need 300 of B's stock → refused, with the amount that can go now
    const e = await h.fail('sme_u_prod', 'shipment.create', { orderId: s.a });
    expect(e.code).toBe('FG_SHORTAGE');
    expect(e.details?.available).toBe(900);
    // B (earlier promise) ships in full; A can still ship 900 with the customer's consent
    await h.ok('sme_u_prod', 'shipment.create', { orderId: s.b });
    await h.ok('sme_u_prod', 'shipment.create', { orderId: s.a, lines: [{ productId: s.pid, qty: 900 }], consent: CONSENT });
  });

  it('(red team P1-4) two ready orders short of stock do not block each other: the earlier promise ships, the later one keeps its own production', async () => {
    const s = twoOrders(500);
    s.ds.orders[s.a].promisedDate = '2026-12-01'; // A (own LOT 1,200) promised first
    s.ds.orders[s.b].promisedDate = '2026-12-10';
    const h = new Harness('demo-sme', [s.ds], NOW);
    await h.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: s.pid, lotNo: 'ZZ-SPARE', delta: 500, reason: '실사 추가 발견' });
    await h.ok('sme_u_mgr', 'order.readyFromStock', { orderId: s.b });
    const lotA = (await h.ds()).workOrders[s.ds.orders[s.a].workOrderIds[0]].lotNo!;
    await h.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: s.pid, lotNo: lotA, delta: -300, reason: '파손' });
    // A was promised first → it may use the spare stock B was made ready from (B is then short and must re-plan)
    await h.ok('sme_u_prod', 'shipment.create', { orderId: s.a });
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId: s.b })).code).toBe('FG_SHORTAGE');
  });
});
