import { beforeEach, describe, expect, it } from 'vitest';
import { seedTypeB } from '@/seed/typeB';
import { lotBalances } from '@/domain/engines/inventory';
import { freeStock, shipProgress } from '@/domain/shipping';
import { orderCustomerStatus } from '@/domain/customerStatus';
import { orderVariance } from '@/domain/engines/variance';
import { projectDataSet } from '@/domain/permissions';
import type { DataSet } from '@/domain/types';
import { Harness, actorFor } from './helpers';

/**
 * B-03 split delivery: ship what is in stock now (only with the customer's recorded consent),
 * the rest later. The order says honestly what left and what is still coming; the on-time KPI
 * is judged on the shipment that completes the order; "delivered" needs every part to arrive.
 */
const NOW = '2026-11-30T01:00:00.000Z';
const CONSENT = { method: 'phone', contact: '박구매 과장', note: '부족분은 다음 주 받기로 함' };

/** The seed's ready-to-ship order for sme_pr200, made SHORT: no prepared shipment, ordered = stock + 500. */
function shortReadyOrder(): { ds: DataSet; orderId: string; productId: string; stock: number } {
  const ds = seedTypeB(NOW);
  const o = Object.values(ds.orders).find((x) => x.status === 'ready_to_ship' && x.customerId === 'sme_c04')!;
  for (const id of o.shipmentIds) delete ds.shipments[id];
  o.shipmentIds = [];
  const productId = o.lines[0].productId;
  const stock = lotBalances(ds, productId).reduce((s, l) => s + l.qty, 0);
  o.lines[0].qty = stock + 500;
  return { ds, orderId: o.id, productId, stock };
}

describe('B-03 partial shipment', () => {
  let h: Harness;
  let orderId: string;
  let productId: string;
  let stock: number;

  beforeEach(() => {
    const s = shortReadyOrder();
    orderId = s.orderId;
    productId = s.productId;
    stock = s.stock;
    h = new Harness('demo-sme', [s.ds], NOW);
  });

  it('refuses a split without recorded consent, more than the remainder, or more than free stock', async () => {
    expect(stock).toBeGreaterThan(0);
    // the whole order cannot be prepared: stock is short
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId })).code).toBe('FG_SHORTAGE');
    // a split needs the customer's consent on record
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId, qty: 100 }] })).code).toBe('CONSENT_REQUIRED');
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId, qty: 100 }], consent: { method: 'phone', contact: '' } })).code).toBe('REQUIRED');
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId, qty: 100 }], consent: { method: 'fax', contact: '박구매' } })).code).toBe('INVALID_INPUT');
    // never more than the order still needs, never more than the stock
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId, qty: stock + 501 }], consent: CONSENT })).code).toBe('QTY_EXCEEDS');
    const short = await h.fail('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId, qty: stock + 1 }], consent: CONSENT });
    expect(short.code).toBe('FG_SHORTAGE');
    expect(short.details).toMatchObject({ available: stock });
    // other products / duplicates / zero are rejected
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId: 'sme_pr900', qty: 1 }], consent: CONSENT })).code).toBe('INVALID_INPUT');
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId, qty: 1 }, { productId, qty: 1 }], consent: CONSENT })).code).toBe('INVALID_INPUT');
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId, qty: 0 }], consent: CONSENT })).code).toBe('INVALID_INPUT');
    // a customer cannot prepare shipments
    expect((await h.fail('sme_cu_c04', 'shipment.create', { orderId, lines: [{ productId, qty: 1 }], consent: CONSENT })).code).toBe('FORBIDDEN');
  });

  it('ships what is in stock, keeps the order open for the rest, and completes it with the remainder', async () => {
    const first = await h.ok<{ shipmentId: string; partial: boolean }>('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId, qty: stock }], consent: CONSENT });
    expect(first.partial).toBe(true);
    let ds = await h.ds();
    const sh1 = ds.shipments[first.shipmentId];
    expect(sh1.consent).toMatchObject({ method: 'phone', contact: '박구매 과장', recordedBy: ds.members.sme_u_prod.name });
    expect(ds.proofEvents.some((e) => e.eventType === 'shipment.splitAgreed' && e.entityId === sh1.id && /박구매 과장\(전화\)/.test(e.humanApproval ?? ''))).toBe(true);
    // one shipment being prepared at a time
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId, qty: 1 }], consent: CONSENT })).code).toBe('ALREADY_EXISTS');

    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId: sh1.id, carrier: '한결화물(가상)', trackingNo: 'SPLIT-001' });
    ds = await h.ds();
    const o = ds.orders[orderId];
    expect(o.status).toBe('partially_shipped');
    const p = shipProgress(ds, o);
    expect(p).toMatchObject({ shipped: stock, unshipped: 500, remaining: 500 });
    // the remainder is a manager task; the on-time KPI is not decided by a partial shipment
    expect(Object.values(ds.tasks).some((t) => t.refId === orderId && t.kind === 'shortfall' && t.status === 'open' && t.title.includes('잔량 500개'))).toBe(true);
    expect(ds.proofEvents.filter((e) => e.eventType === 'shipment.shipped' && e.correlationId === orderId && e.kpiKey === 'on_time')).toHaveLength(0);
    // the work orders do not cover the whole order → no actual cost / margin is invented for it
    const v = orderVariance(ds, o);
    expect(v.complete).toBe(false);
    expect(v.actualCost).toBeNull();
    expect(v.explanation[0]).toContain('주문 수량 전체를 덮지 않아');
    // the customer sees exactly what left and what is still coming
    const cust = projectDataSet(ds, actorFor(ds, 'sme_cu_c04'), NOW);
    const st = orderCustomerStatus(cust, cust.orders[orderId]);
    expect(st.label).toBe('부분 출하');
    expect(st.detail).toContain(`${stock.toLocaleString('ko-KR')} / ${(stock + 500).toLocaleString('ko-KR')}개 출하`);
    expect(st.detail).toContain('남은 500개');
    expect(st.detail).toContain('SPLIT-001');

    // the first part arrives: the order is NOT delivered while the rest has not shipped
    await h.ok('sme_cu_c04', 'shipment.confirmReceipt', { shipmentId: sh1.id });
    ds = await h.ds();
    expect(ds.orders[orderId].status).toBe('partially_shipped');

    // the remainder: production may plan only what has not shipped
    const wo = await h.ok<{ workOrderId: string }>('sme_u_prod', 'workOrder.create', { productId, orderIds: [orderId] });
    ds = await h.ds();
    expect(ds.workOrders[wo.workOrderId].qty).toBeLessThanOrEqual(500);
    await h.ok('sme_u_mgr', 'workOrder.cancel', { workOrderId: wo.workOrderId, reason: '재고 입고로 대체' });
    // stock turns up (adjustment) → the remainder ships without a new consent (it completes the order)
    await h.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: productId, lotNo: 'TEST-REST', delta: 500, reason: '창고 실사 추가 발견' });
    const second = await h.ok<{ shipmentId: string; partial: boolean }>('sme_u_prod', 'shipment.create', { orderId });
    expect(second.partial).toBe(false);
    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId: second.shipmentId, carrier: '한결화물(가상)', trackingNo: 'SPLIT-002' });
    ds = await h.ds();
    expect(ds.orders[orderId].status).toBe('shipped');
    expect(Object.values(ds.tasks).filter((t) => t.refId === orderId && t.kind === 'shortfall' && t.status !== 'done')).toHaveLength(0);
    // exactly one on-time judgement for the order, on the completing shipment
    expect(ds.proofEvents.filter((e) => e.eventType === 'shipment.shipped' && e.correlationId === orderId && e.kpiKey === 'on_time')).toHaveLength(1);
    // nothing more to ship
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId })).code).toBe('INVALID_TRANSITION');
    // the last part arrives → delivered
    await h.ok('sme_cu_c04', 'shipment.confirmReceipt', { shipmentId: second.shipmentId });
    ds = await h.ds();
    expect(ds.orders[orderId].status).toBe('delivered');
  });

  it('a fully shipped split order is delivered only when every part arrived (the last one first is not enough)', async () => {
    const first = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId, qty: stock }], consent: CONSENT });
    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId: first.shipmentId, carrier: 'A', trackingNo: 'P-001' });
    await h.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: productId, lotNo: 'TEST-REST', delta: 500, reason: '창고 실사 추가 발견' });
    const second = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId });
    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId: second.shipmentId, carrier: 'A', trackingNo: 'P-002' });
    await h.ok('sme_cu_c04', 'shipment.confirmReceipt', { shipmentId: second.shipmentId });
    let ds = await h.ds();
    expect(ds.orders[orderId].status).toBe('shipped');
    await h.ok('sme_u_prod', 'shipment.deliver', { shipmentId: first.shipmentId });
    ds = await h.ds();
    expect(ds.orders[orderId].status).toBe('delivered');
  });

  it('a split from an order still in production needs consent and may not take stock promised to orders waiting to ship', async () => {
    let ds = await h.ds();
    const running = Object.values(ds.orders).find((o) => o.status === 'in_production')!;
    const pid = running.lines[0].productId;
    // the whole order from production is not a split → refused (that is ‘재고로 출하 준비’ or completing production)
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId: running.id })).code).toBe('INVALID_TRANSITION');
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId: running.id, lines: [{ productId: pid, qty: 1 }] })).code).toBe('CONSENT_REQUIRED');
    // free stock for a split = stock − what other waiting orders still need
    const free = lotBalances(ds, pid).reduce((s, l) => s + l.qty, 0) - Object.values(ds.orders).filter((o) => o.id !== running.id && o.status === 'ready_to_ship').reduce((s, o) => s + (shipProgress(ds, o).lines.find((l) => l.productId === pid)?.remaining ?? 0), 0);
    if (free >= 1) {
      const qty = Math.min(free, running.lines[0].qty - 1);
      await h.ok('sme_u_prod', 'shipment.create', { orderId: running.id, lines: [{ productId: pid, qty }], consent: CONSENT });
      ds = await h.ds();
      expect(ds.orders[running.id].status).toBe('in_production');
    } else {
      expect((await h.fail('sme_u_prod', 'shipment.create', { orderId: running.id, lines: [{ productId: pid, qty: 1 }], consent: CONSENT })).code).toBe('FG_SHORTAGE');
    }
  });

  it('stock already picked for another order is not offered again — ready-from-stock and split (regression)', async () => {
    const seed = seedTypeB(NOW);
    const ready = Object.values(seed.orders).find((x) => x.status === 'ready_to_ship' && x.customerId === 'sme_c04')!;
    const pid = ready.lines[0].productId;
    // some extra stock beyond the picked shipment (found in a stock count)
    const h1 = new Harness('demo-sme', [seed], NOW);
    await h1.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: pid, lotNo: 'TEST-EXTRA', delta: 50, reason: '창고 실사 추가 발견' });
    const ds = await h1.ds();
    const onHand = lotBalances(ds, pid).reduce((s, l) => s + l.qty, 0);
    const picked = ready.shipmentIds.map((id) => ds.shipments[id]).filter((x) => x.status === 'prepared').reduce((s, x) => s + x.lines.reduce((a, l) => a + l.qty, 0), 0);
    expect(picked).toBeGreaterThan(0);
    expect(freeStock(ds, pid, 'someone-else')).toBe(onHand - picked);
    const other = Object.values(ds.orders).find((x) => x.status === 'in_production')!;
    other.lines = [{ ...other.lines[0], productId: pid, qty: onHand - picked + 100 }];
    const h2 = new Harness('demo-sme', [ds], NOW);
    expect((await h2.fail('sme_u_mgr', 'order.readyFromStock', { orderId: other.id })).code).toBe('FG_SHORTAGE');
    const split = await h2.fail('sme_u_mgr', 'shipment.create', { orderId: other.id, lines: [{ productId: pid, qty: onHand - picked + 1 }], consent: CONSENT });
    expect(split.code).toBe('FG_SHORTAGE');
    expect(split.details).toMatchObject({ available: onHand - picked });
    await h2.ok('sme_u_mgr', 'shipment.create', { orderId: other.id, lines: [{ productId: pid, qty: onHand - picked }], consent: CONSENT });
  });
});
