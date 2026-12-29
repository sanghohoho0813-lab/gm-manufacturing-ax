import { describe, expect, it } from 'vitest';
import { seedTypeB } from '@/seed/typeB';
import { freeStock, remainderPlan } from '@/domain/shipping';
import { orderCustomerStatus } from '@/domain/customerStatus';
import { projectDataSet } from '@/domain/permissions';
import { addDays, toLocalDate } from '@/domain/calendar';
import { Harness, actorFor } from './helpers';

/**
 * Round-6 red-team regressions (B-03 follow-ups): a prepared split shipment never gets stuck, it can be
 * undone, the remainder task says what it really waits for, and the customer sees the agreed date.
 */
const NOW = '2026-11-30T01:00:00.000Z';
const CONSENT = { method: 'phone', contact: '박구매 과장', note: '' };

/** The seed's in-production order (one running work order) with 300 spare finished goods to split from. */
async function inProductionWithSpare() {
  const ds = seedTypeB(NOW);
  const o = ds.orders.sme_ord_0707;
  const pid = o.lines[0].productId;
  const h = new Harness('demo-sme', [ds], NOW);
  await h.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: pid, lotNo: 'SPARE', delta: 300, reason: '창고 실사 추가 발견' });
  return { h, orderId: o.id, pid, woId: o.workOrderIds[0] };
}

describe('split delivery follow-ups (red-team regressions)', () => {
  it('cancelling an order cancels its prepared split shipment (the stock is free again)', async () => {
    const { h, orderId, pid } = await inProductionWithSpare();
    const { shipmentId } = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId: pid, qty: 300 }], consent: CONSENT });
    expect(freeStock(await h.ds(), pid, 'other')).toBe(0);
    await h.ok('sme_u_mgr', 'order.cancel', { orderId, reason: '고객 취소' });
    const ds = await h.ds();
    expect(ds.shipments[shipmentId].status).toBe('cancelled');
    expect(freeStock(ds, pid, 'other')).toBe(300);
  });

  it('cancelling the work order keeps a prepared split shippable; the remainder can be planned again', async () => {
    const { h, orderId, pid, woId } = await inProductionWithSpare();
    const { shipmentId } = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId: pid, qty: 300 }], consent: CONSENT });
    await h.ok('sme_u_mgr', 'workOrder.cancel', { workOrderId: woId, reason: '설비 고장으로 재계획' });
    expect((await h.ds()).orders[orderId].status).toBe('in_production');
    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId, carrier: 'X', trackingNo: 'T-77' });
    let ds = await h.ds();
    expect(ds.orders[orderId].status).toBe('partially_shipped');
    // nothing is making the rest now → the task and the plan say so
    const plan = remainderPlan(ds, ds.orders[orderId]);
    expect(plan.toMake).toBe(plan.remaining);
    expect(Object.values(ds.tasks).find((t) => t.refId === orderId && t.kind === 'shortfall' && t.status !== 'done')?.title).toContain('재생산');
    await h.ok('sme_u_prod', 'workOrder.create', { productId: pid, orderIds: [orderId] });
    ds = await h.ds();
    const title = Object.values(ds.tasks).find((t) => t.refId === orderId && t.kind === 'shortfall' && t.status !== 'done')?.title ?? '';
    expect(title).toContain('생산 중');
    expect(remainderPlan(ds, ds.orders[orderId]).toMake).toBe(0);
  });

  it('a split from an order still in production says the running work order covers the rest (not "re-produce")', async () => {
    const { h, orderId, pid } = await inProductionWithSpare();
    const { shipmentId } = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId: pid, qty: 300 }], consent: CONSENT });
    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId, carrier: 'X', trackingNo: 'T-1' });
    const ds = await h.ds();
    const task = Object.values(ds.tasks).find((t) => t.refId === orderId && t.kind === 'shortfall' && t.status !== 'done');
    expect(task?.title).toContain('생산 중');
    expect(task?.title).not.toContain('재생산');
    // no duplicate work order is offered
    expect((await h.fail('sme_u_prod', 'workOrder.create', { productId: pid, orderIds: [orderId] })).code).toBe('ALREADY_PLANNED');
  });

  it('a prepared shipment can be undone by staff with a reason; not by the customer; not after it left', async () => {
    const { h, orderId, pid } = await inProductionWithSpare();
    const { shipmentId } = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId: pid, qty: 300 }], consent: CONSENT });
    const ds0 = await h.ds();
    const cust = Object.values(ds0.members).find((m) => m.customerId === ds0.orders[orderId].customerId && m.role === 'customer')!;
    expect((await h.fail(cust.id, 'shipment.cancel', { shipmentId, reason: '보류' })).code).toBe('FORBIDDEN');
    expect((await h.fail('sme_u_prod', 'shipment.cancel', { shipmentId })).code).toBe('REQUIRED');
    await h.ok('sme_u_prod', 'shipment.cancel', { shipmentId, reason: '고객 요청으로 출하 보류' });
    let ds = await h.ds();
    expect(ds.shipments[shipmentId].status).toBe('cancelled');
    expect(ds.orders[orderId].status).toBe('in_production');
    expect(freeStock(ds, pid, 'other')).toBe(300);
    // ship a new split; once it left it cannot be "un-prepared"
    const second = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId: pid, qty: 100 }], consent: CONSENT });
    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId: second.shipmentId, carrier: 'X', trackingNo: 'T-2' });
    expect((await h.fail('sme_u_prod', 'shipment.cancel', { shipmentId: second.shipmentId, reason: '실수' })).code).toBe('INVALID_TRANSITION');
    ds = await h.ds();
    expect(ds.orders[orderId].status).toBe('partially_shipped');
  });

  it('the customer sees the date agreed for the rest (or that it is still being arranged) — never a promised notification', async () => {
    for (const restDate of [addDays(toLocalDate(NOW), 7), null]) {
      const { h, orderId, pid } = await inProductionWithSpare();
      if (restDate) expect((await h.fail('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId: pid, qty: 300 }], consent: { ...CONSENT, restDate: addDays(toLocalDate(NOW), -1) } })).code).toBeTruthy();
      const { shipmentId } = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId, lines: [{ productId: pid, qty: 300 }], consent: { ...CONSENT, restDate } });
      await h.ok('sme_u_prod', 'shipment.ship', { shipmentId, carrier: 'X', trackingNo: 'T-3' });
      const ds = await h.ds();
      const cust = Object.values(ds.members).find((m) => m.customerId === ds.orders[orderId].customerId && m.role === 'customer')!;
      const view = projectDataSet(ds, actorFor(ds, cust.id), NOW);
      const st = orderCustomerStatus(view, view.orders[orderId]);
      expect(st.detail).toContain(restDate ? '예정(협의)' : '일정 협의 중');
      expect(st.nextAction).toContain('이 화면에 표시됩니다');
      expect(st.nextAction).not.toContain('알려 드립니다');
    }
  });
});
