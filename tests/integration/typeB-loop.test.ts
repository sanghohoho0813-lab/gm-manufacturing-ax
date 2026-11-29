import { describe, expect, it, beforeEach } from 'vitest';
import { seedTypeB } from '@/seed/typeB';
import { seedTypeA } from '@/seed/typeA';
import { Harness, actorFor, cid } from './helpers';
import { executableSteps } from '@/domain/engines/scheduling';
import { stockPositions } from '@/domain/engines/inventory';
import { orderVariance } from '@/domain/engines/variance';
import { requestCustomerStatus, quoteCustomerStatus, orderCustomerStatus } from '@/domain/customerStatus';
import { projectDataSet } from '@/domain/permissions';
import { addWorkDays, toLocalDate } from '@/domain/calendar';
import { executeCommand } from '@/application/execute';

const NOW = '2026-11-30T01:00:00.000Z';

describe('TYPE B closed loop: 견적 요청 → … → 출하 → 실제원가', () => {
  let h: Harness;
  beforeEach(() => {
    h = new Harness('demo-sme', [seedTypeB(NOW), seedTypeA(NOW)], NOW);
  });

  it('runs the full customer ↔ staff cycle with exceptions', async () => {
    const ds0 = await h.ds();
    const today = toLocalDate(NOW);
    const due = addWorkDays(today, 12, ds0.settings.workDays);
    // 1. customer submits (idempotent retry with same command id)
    const submitId = cid('submit');
    const payload = { type: 'quote', lines: [{ productId: 'sme_pr110', qty: 1000 }], requestedDueDate: due, message: '신규 현장용' };
    const r1 = await h.run<{ requestId: string }>('sme_cu_c08', 'request.submit', payload, { commandId: submitId });
    const r1b = await h.run<{ requestId: string }>('sme_cu_c08', 'request.submit', payload, { commandId: submitId });
    expect(r1.ok && r1b.ok && r1b.replayed).toBe(true);
    if (!r1.ok || !r1b.ok) return;
    expect(r1b.result.requestId).toBe(r1.result.requestId);
    // same command id, different payload → conflict
    const conflict = await h.fail('sme_cu_c08', 'request.submit', { ...payload, message: '다른 내용' }, { commandId: submitId });
    expect(conflict.code).toBe('IDEMPOTENCY_CONFLICT');
    // different command id, same content → soft duplicate guard
    const dup = await h.fail('sme_cu_c08', 'request.submit', payload);
    expect(dup.code).toBe('DUPLICATE_SUSPECTED');
    const requestId = r1.result.requestId;
    let ds = await h.ds();
    expect(Object.values(ds.requests).filter((r) => r.customerId === 'sme_c08' && r.status === 'submitted')).toHaveLength(1);
    expect(Object.values(ds.tasks).some((t) => t.refId === requestId && t.assigneeRole === 'sales')).toBe(true);
    // customer of another company cannot see or cancel it
    const foreign = await h.fail('sme_cu_c01', 'request.cancel', { requestId });
    expect(foreign.code).toBe('FORBIDDEN');

    // 2. staff: receive → quote draft with real cost analysis
    h.advance(1);
    await h.ok('sme_u_sales', 'request.receive', { requestId });
    const { quoteId } = await h.ok<{ quoteId: string }>('sme_u_sales', 'quote.createFromRequest', { requestId });
    ds = await h.ds();
    const q = ds.quotes[quoteId];
    expect(q.status).toBe('draft');
    expect(q.lines[0].unitCostSnapshot).toBeGreaterThan(1000);
    expect(q.lines[0].unitPrice).toBeGreaterThan(q.lines[0].unitCostSnapshot);
    expect(requestCustomerStatus(ds, ds.requests[requestId]).label).toBe('견적 작성 중');

    // 3. low price → owner approval required; sales cannot approve
    await h.ok('sme_u_sales', 'quote.update', { quoteId, lines: [{ productId: 'sme_pr110', qty: 1000, unitPrice: Math.round(q.lines[0].unitCostSnapshot * 1.05) }] });
    const submitted = await h.ok<{ status: string }>('sme_u_sales', 'quote.submit', { quoteId });
    expect(submitted.status).toBe('pending_approval');
    expect((await h.fail('sme_u_sales', 'quote.approve', { quoteId })).code).toBe('FORBIDDEN');
    // owner returns it (반려) with a note, sales fixes the price and resubmits → auto-approved
    await h.ok('sme_u_owner', 'quote.returnToDraft', { quoteId, note: '마진 기준 맞춰 재작성' });
    await h.ok('sme_u_sales', 'quote.update', { quoteId, lines: [{ productId: 'sme_pr110', qty: 1000, unitPrice: Math.round(q.lines[0].unitCostSnapshot * 1.5) }] });
    expect((await h.ok<{ status: string }>('sme_u_sales', 'quote.submit', { quoteId })).status).toBe('approved');
    await h.ok('sme_u_sales', 'quote.send', { quoteId });
    ds = await h.ds();
    expect(quoteCustomerStatus(ds.quotes[quoteId]).label).toBe('견적 도착');
    // the customer projection shows the quote but never the cost
    const custView = projectDataSet(ds, actorFor(ds, 'sme_cu_c08'));
    expect(custView.quotes[quoteId].lines[0].unitCostSnapshot).toBe(0);
    expect(Object.keys(custView.customers)).toEqual(['sme_c08']);
    expect(custView.materials).toEqual({});
    expect(custView.ledger).toEqual([]);

    // 4. customer accepts → order
    h.advance(2);
    expect((await h.fail('sme_cu_c01', 'quote.accept', { quoteId })).code).toBe('FORBIDDEN');
    const { orderId } = await h.ok<{ orderId: string }>('sme_cu_c08', 'quote.accept', { quoteId });
    await h.ok('sme_u_sales', 'order.confirm', { orderId });

    // 5. production
    const { workOrderId } = await h.ok<{ workOrderId: string }>('sme_u_prod', 'workOrder.create', { productId: 'sme_pr110', orderIds: [orderId] });
    await h.ok('sme_u_prod', 'workOrder.release', { workOrderId });
    ds = await h.ds();
    expect(ds.orders[orderId].status).toBe('in_production');
    const reservedBefore = stockPositions(ds, 'material').sme_m01.reserved;
    expect(reservedBefore).toBeGreaterThan(0);
    const steps = executableSteps(ds);
    let wo = ds.workOrders[workOrderId];
    // wrong step order is rejected
    expect((await h.fail('sme_u_prod', 'workOrder.recordStep', { workOrderId, stepId: 'fill', goodQty: 1000, defectQty: 0 })).code).toBe('STEP_ORDER');
    // quantity mismatch is rejected
    expect((await h.fail('sme_u_prod', 'workOrder.recordStep', { workOrderId, stepId: 'weigh', goodQty: 900, defectQty: 0 })).code).toBe('QTY_MISMATCH');
    await h.ok('sme_u_prod', 'workOrder.recordStep', { workOrderId, stepId: 'weigh', goodQty: 1000, defectQty: 0 });
    ds = await h.ds();
    expect(stockPositions(ds, 'material').sme_m01.reserved).toBe(reservedBefore - Object.values(ds.ledger).filter((e) => e.refId === workOrderId && e.kind === 'reserve' && e.itemId === 'sme_m01').reduce((s, e) => s + e.reservedDelta, 0));
    expect(ds.workOrders[workOrderId].consumedLots.length).toBeGreaterThan(0);
    await h.ok('sme_u_prod', 'workOrder.recordStep', { workOrderId, stepId: 'mix', goodQty: 990, defectQty: 10, defectCause: '기포 혼입', conditions: { temperatureC: 24, mixingMin: 45 } });
    await h.ok('sme_u_prod', 'workOrder.recordStep', { workOrderId, stepId: 'fill', goodQty: 985, defectQty: 5, defectCause: '충진량 편차' });
    ds = await h.ds();
    wo = ds.workOrders[workOrderId];
    expect(wo.status).toBe('qc_hold');
    const ins1 = Object.values(ds.inspections).find((i) => i.workOrderId === workOrderId && i.status === 'pending')!;
    expect(ins1).toBeTruthy();
    // 6. QC fails → rework → back to fill → QC again → pass
    const failMeasured: Record<string, number> = {};
    for (const it of ins1.items) if (it.key !== 'appearance') failMeasured[it.key] = it.max !== undefined ? it.max + 100 : (it.min ?? 0) - 1;
    expect((await h.ok<{ pass: boolean }>('sme_u_qc', 'inspection.record', { inspectionId: ins1.id, measured: failMeasured, appearanceOk: true })).pass).toBe(false);
    expect((await h.fail('sme_u_prod', 'inspection.disposition', { inspectionId: ins1.id, disposition: 'concession', reason: '테스트' })).code).toBe('FORBIDDEN');
    await h.ok('sme_u_qc', 'inspection.disposition', { inspectionId: ins1.id, disposition: 'rework', qty: 985, reason: '경화시간 초과 — 재충진', reworkStepId: 'fill' });
    ds = await h.ds();
    expect(ds.workOrders[workOrderId].currentStepIndex).toBe(steps.findIndex((s) => s.id === 'fill'));
    await h.ok('sme_u_prod', 'workOrder.recordStep', { workOrderId, stepId: 'fill', goodQty: 985, defectQty: 0 });
    ds = await h.ds();
    const ins2 = Object.values(ds.inspections).find((i) => i.workOrderId === workOrderId && i.status === 'pending')!;
    const okMeasured: Record<string, number> = {};
    for (const it of ins2.items) if (it.key !== 'appearance') okMeasured[it.key] = it.min !== undefined && it.max !== undefined ? (it.min + it.max) / 2 : it.min !== undefined ? it.min + 1 : (it.max ?? 10) - 1;
    expect((await h.ok<{ pass: boolean }>('sme_u_qc', 'inspection.record', { inspectionId: ins2.id, measured: okMeasured, appearanceOk: true })).pass).toBe(true);
    await h.ok('sme_u_prod', 'workOrder.recordStep', { workOrderId, stepId: 'pack', goodQty: 985, defectQty: 0 });
    ds = await h.ds();
    expect(ds.workOrders[workOrderId].status).toBe('completed');
    // produced 985 < ordered 1000: order is NOT ready (short), staff must replan — engine refuses shipment
    expect(ds.orders[orderId].status).toBe('in_production');
    // 7. shortfall of 15 → a task is created and the remaining quantity can be re-planned
    expect(Object.values(ds.tasks).some((t) => t.refId === orderId && t.kind === 'shortfall')).toBe(true);
    const replan = await h.ok<{ workOrderId: string }>('sme_u_prod', 'workOrder.create', { productId: 'sme_pr110', orderIds: [orderId] });
    ds = await h.ds();
    expect(ds.workOrders[replan.workOrderId].qty).toBe(15);
    // alternatively the manager fulfils from FG stock (if enough exists) — cancel the replan first
    await h.ok('sme_u_mgr', 'workOrder.cancel', { workOrderId: replan.workOrderId, reason: '재고 출하로 대체' });
    ds = await h.ds();
    const fg = stockPositions(ds, 'product').sme_pr110.onHand;
    const ready = await h.run('sme_u_mgr', 'order.readyFromStock', { orderId });
    expect(ready.ok).toBe(fg >= 1000);
    if (ready.ok) {
      const { shipmentId } = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId });
      await h.ok('sme_u_prod', 'shipment.ship', { shipmentId, carrier: '한결화물(가상)', trackingNo: 'DEMO-998877' });
      await h.ok('sme_cu_c08', 'shipment.confirmReceipt', { shipmentId });
      ds = await h.ds();
      expect(ds.orders[orderId].status).toBe('delivered');
    } else {
      expect(ready.error.code).toBe('FG_SHORTAGE');
    }
  });

  it('blocks release on material shortage and resolves it through an adopted AX recommendation', async () => {
    let ds = await h.ds();
    const plannedWo = Object.values(ds.workOrders).find((w) => w.status === 'planned' && w.productId === 'sme_pr400')!;
    const err = await h.fail('sme_u_prod', 'workOrder.release', { workOrderId: plannedWo.id });
    expect(err.code).toBe('MATERIAL_SHORTAGE');
    await h.ok('sme_u_pur', 'recommendation.refresh', {});
    ds = await h.ds();
    const rec = Object.values(ds.recommendations).find((r) => r.type === 'reorder' && r.subjectId === 'sme_m09')!;
    expect(rec.status).toBe('exposed');
    const adopt = await h.ok<{ actionRef: { id: string } }>('sme_u_pur', 'recommendation.adopt', { recommendationId: rec.id });
    const poId = adopt.actionRef.id;
    // adoption alone is not execution
    await h.ok('sme_u_pur', 'recommendation.refresh', {});
    ds = await h.ds();
    expect(ds.recommendations[rec.id].status).toBe('adopted');
    await h.ok('sme_u_pur', 'purchase.order', { purchaseOrderId: poId });
    await h.ok('sme_u_pur', 'recommendation.refresh', {});
    ds = await h.ds();
    expect(ds.recommendations[rec.id].status).toBe('executed');
    await h.ok('sme_u_pur', 'purchase.receive', { purchaseOrderId: poId });
    await h.ok('sme_u_pur', 'recommendation.refresh', {});
    ds = await h.ds();
    expect(ds.recommendations[rec.id].status).toBe('result_recorded');
    // now the work order can start
    await h.ok('sme_u_prod', 'workOrder.release', { workOrderId: plannedWo.id });
    expect(ds.proofEvents.some((e) => e.eventType === 'recommendation.result' && e.recommendationId === rec.id)).toBe(true);
  });

  it('rejects stale concurrent edits instead of last-write-wins', async () => {
    const ds = await h.ds();
    const draft = Object.values(ds.quotes).find((q) => q.status === 'draft')!;
    const v = draft.version;
    await h.ok('sme_u_sales', 'quote.update', { quoteId: draft.id, internalNote: '첫 번째 기기' }, { expectedVersions: { [draft.id]: v } });
    const stale = await h.fail('sme_u_owner', 'quote.update', { quoteId: draft.id, internalNote: '두 번째 기기(이전 화면)' }, { expectedVersions: { [draft.id]: v } });
    expect(stale.code).toBe('STALE_VERSION');
    expect((await h.ds()).quotes[draft.id].internalNote).toBe('첫 번째 기기');
  });

  it('detects delivery conflicts and lets staff accept the risk explicitly', async () => {
    const ds = await h.ds();
    const draft = Object.values(ds.quotes).find((q) => q.status === 'draft')!;
    await h.ok('sme_u_sales', 'quote.update', { quoteId: draft.id, lines: [{ productId: draft.lines[0].productId, qty: 60000, unitPrice: 5000 }], promisedDate: toLocalDate(NOW) });
    const conflict = await h.fail('sme_u_sales', 'quote.submit', { quoteId: draft.id });
    expect(conflict.code).toBe('DUE_CONFLICT');
    const ok = await h.ok<{ status: string }>('sme_u_sales', 'quote.submit', { quoteId: draft.id, acceptDueRisk: true });
    expect(['approved', 'pending_approval']).toContain(ok.status);
  });

  it('keeps tenants isolated', async () => {
    const dsA = await h.repo.load('demo-gm');
    const gmActor = actorFor(dsA, 'gm_u_owner');
    // an actor of tenant A trying to run a command on tenant B's repository data
    const res = await executeCommand(h.repo, { ...gmActor, tenantId: 'demo-sme' }, { commandId: cid(), type: 'task.complete', payload: { taskId: 'x' } }, { now: NOW });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('FORBIDDEN');
    expect(() => projectDataSet(dsA, { ...gmActor, tenantId: 'demo-sme' })).toThrow();
    // forged role (member exists but role mismatch) is refused
    const dsB = await h.ds();
    const forged = await executeCommand(h.repo, { ...actorFor(dsB, 'sme_u_prod'), role: 'owner' }, { commandId: cid(), type: 'quote.approve', payload: { quoteId: 'x' } }, { now: NOW });
    expect(forged.ok).toBe(false);
  });

  it('lets a customer cancel only before processing, and handles save failure with the same command id', async () => {
    const due = addWorkDays(toLocalDate(NOW), 10, [1, 2, 3, 4, 5]);
    const commandId = cid('retry');
    h.repo.failNextCommit = new Error('network down');
    const failed = await h.run('sme_cu_c03', 'request.submit', { type: 'sample', lines: [{ productId: 'sme_pr100', qty: 3 }], requestedDueDate: due }, { commandId });
    expect(failed.ok).toBe(false);
    const retried = await h.run<{ requestId: string }>('sme_cu_c03', 'request.submit', { type: 'sample', lines: [{ productId: 'sme_pr100', qty: 3 }], requestedDueDate: due }, { commandId });
    expect(retried.ok).toBe(true);
    if (!retried.ok) return;
    await h.ok('sme_cu_c03', 'request.cancel', { requestId: retried.result.requestId });
    const ds = await h.ds();
    expect(ds.requests[retried.result.requestId].status).toBe('cancelled');
    const again = await h.fail('sme_cu_c03', 'request.cancel', { requestId: retried.result.requestId });
    expect(again.code).toBe('INVALID_TRANSITION');
  });

  it('ships a ready order, customer confirms receipt and actual cost is computed', async () => {
    let ds = await h.ds();
    const ready = Object.values(ds.orders).find((o) => o.status === 'ready_to_ship')!;
    const prepared = ready.shipmentIds.map((id) => ds.shipments[id]).find((s) => s.status === 'prepared');
    const shipmentId = prepared ? prepared.id : (await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId: ready.id })).shipmentId;
    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId, carrier: '한결화물(가상)', trackingNo: 'DEMO-123456' });
    ds = await h.ds();
    expect(orderCustomerStatus(ds, ds.orders[ready.id]).label).toBe('배송 중');
    const userId = Object.values(ds.members).find((m) => m.customerId === ready.customerId)!.id;
    await h.ok(userId, 'shipment.confirmReceipt', { shipmentId });
    await h.ok('sme_u_sales', 'order.close', { orderId: ready.id });
    ds = await h.ds();
    const v = orderVariance(ds, ds.orders[ready.id]);
    expect(v.complete).toBe(true);
    expect(v.actualCost).not.toBeNull();
    expect(ds.audit.length).toBeGreaterThan(0);
  });
});
