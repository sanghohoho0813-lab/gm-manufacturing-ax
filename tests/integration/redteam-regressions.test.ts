import { describe, expect, it } from 'vitest';
import { seedTypeB } from '@/seed/typeB';
import { seedTypeA } from '@/seed/typeA';
import { Harness, actorFor, cid } from './helpers';
import { executeCommand } from '@/application/execute';
import { lotBalances } from '@/domain/engines/inventory';
import { projectDataSet } from '@/domain/permissions';
import { computeKpi } from '@/domain/kpi';
import { addWorkDays, toLocalDate } from '@/domain/calendar';

/** Regression tests for defects found by the internal red-team review (security & integrity). */
const NOW = '2026-11-30T01:00:00.000Z';
const mk = () => new Harness('demo-sme', [seedTypeB(NOW), seedTypeA(NOW)], NOW);

describe('red-team regressions', () => {
  it('P0 concurrent scrap of the same lot: the second command is re-run on fresh data and refused', async () => {
    const h = mk();
    const ds = await h.ds();
    const actor = actorFor(ds, 'sme_u_pur');
    const lot = lotBalances(ds, 'sme_m01')[0];
    const run = () => executeCommand(h.repo, actor, { commandId: cid('scr'), type: 'inventory.scrap', payload: { materialId: 'sme_m01', lotNo: lot.lotNo, qty: lot.qty, reason: '오염 폐기' } }, { now: NOW });
    const [a, b] = await Promise.all([run(), run()]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const after = await h.ds();
    const sum = after.ledger.filter((e) => e.itemId === 'sme_m01' && e.lotNo === lot.lotNo).reduce((s, e) => s + e.onHandDelta, 0);
    expect(sum).toBe(0);
  });

  it('P1 concurrent retry with the same command id returns the STORED result (no phantom ids)', async () => {
    const h = mk();
    const ds = await h.ds();
    const actor = actorFor(ds, 'sme_cu_c08');
    const cmd = { commandId: cid('dup'), type: 'request.submit', payload: { type: 'inquiry', message: '재고 문의드립니다' } };
    const [a, b] = await Promise.all([executeCommand(h.repo, actor, cmd, { now: NOW }), executeCommand(h.repo, actor, cmd, { now: NOW })]);
    const after = await h.ds();
    const ids = [a, b].map((r) => (r.ok ? (r.result as { requestId: string }).requestId : r.error.code));
    expect(ids[0]).toBe(ids[1]);
    expect(after.requests[ids[0]]).toBeTruthy();
  });

  it('P1 a replayed command id cannot be reused by another user/role', async () => {
    const h = mk();
    const id = cid('own');
    await h.ok('sme_u_owner', 'customer.create', { name: '재사용 시험 거래처', segment: '건설' }, { commandId: id });
    const r = await h.run('sme_u_sales', 'customer.create', { name: '재사용 시험 거래처', segment: '건설' }, { commandId: id });
    expect(r.ok).toBe(false);
    const p = await h.run('sme_u_prod', 'customer.create', { name: '재사용 시험 거래처', segment: '건설' }, { commandId: id });
    expect(p.ok ? 'ok' : p.error.code).toBe('FORBIDDEN');
  });

  it('P0 a cancelled work order cannot be revived by recording its pending inspection', async () => {
    const h = mk();
    const ins = (await h.ds()).inspections['sme_ins_0787'];
    await h.ok('sme_u_mgr', 'workOrder.cancel', { workOrderId: 'sme_wor_0751', reason: '고객 사정 취소' });
    const ds = await h.ds();
    expect(ds.inspections[ins.id].status).toBe('cancelled');
    const err = await h.fail('sme_u_qc', 'inspection.record', { inspectionId: ins.id, measured: {}, appearanceOk: true });
    expect(err.code).toBe('INVALID_TRANSITION');
    expect(ds.workOrders['sme_wor_0751'].status).toBe('cancelled');
  });

  it('P1 a request the customer cancelled cannot get a quote', async () => {
    const h = mk();
    // look the open request up (seed ids shift when the demo data grows)
    const requestId = Object.values((await h.ds()).requests).find((r) => r.customerId === 'sme_c01' && r.status === 'submitted')!.id;
    await h.ok('sme_cu_c01', 'request.cancel', { requestId });
    expect((await h.fail('sme_u_sales', 'quote.createFromRequest', { requestId })).code).toBe('INVALID_TRANSITION');
  });

  it('P0 duplicate product lines are rejected (no double shipment of one lot)', async () => {
    const h = mk();
    const ds = await h.ds();
    const total = lotBalances(ds, 'sme_pr200').reduce((s, l) => s + l.qty, 0);
    const q = Object.values(ds.quotes).find((x) => x.customerId === 'sme_c08' && x.status === 'draft')!;
    const err = await h.fail('sme_u_sales', 'quote.update', { quoteId: q.id, lines: [{ productId: 'sme_pr200', qty: total, unitPrice: 99999 }, { productId: 'sme_pr200', qty: total, unitPrice: 99999 }] });
    expect(err.code).toBe('DUPLICATE_LINE');
  });

  it('P0 an order beyond the scheduling horizon cannot be promised (DUE_CONFLICT)', async () => {
    const h = mk();
    const due = addWorkDays(toLocalDate(NOW), 10, (await h.ds()).settings.workDays);
    const { requestId } = await h.ok<{ requestId: string }>('sme_cu_c08', 'request.submit', { type: 'quote', lines: [{ productId: 'sme_pr110', qty: 1_000_000 }], requestedDueDate: due });
    const { quoteId } = await h.ok<{ quoteId: string }>('sme_u_sales', 'quote.createFromRequest', { requestId });
    expect((await h.fail('sme_u_sales', 'quote.submit', { quoteId })).code).toBe('DUE_CONFLICT');
  });

  it('P0 margin rule uses CURRENT cost at submit (a stale snapshot cannot auto-approve)', async () => {
    const h = mk();
    let ds = await h.ds();
    const q = Object.values(ds.quotes).find((x) => x.status === 'sent' && x.customerId)!;
    const main = ds.formulations[ds.products[q.lines[0].productId].formulationId!].lines.sort((a, b) => b.bp - a.bp)[0].materialId;
    await h.ok('sme_u_pur', 'material.updatePrice', { materialId: main, newPrice: ds.materials[main].price * 5, reason: '급등 시험' });
    const { quoteId } = await h.ok<{ quoteId: string }>('sme_u_sales', 'quote.revise', { quoteId: q.id });
    const r = await h.ok<{ status: string }>('sme_u_sales', 'quote.submit', { quoteId, acceptDueRisk: true });
    expect(r.status).toBe('pending_approval');
    ds = await h.ds();
    expect(ds.quotes[quoteId].lines[0].unitCostSnapshot).toBeGreaterThan(q.lines[0].unitCostSnapshot);
  });

  it('P1 a manager cannot approve the low-margin quote they submitted', async () => {
    const h = mk();
    const ds = await h.ds();
    const q = Object.values(ds.quotes).find((x) => x.status === 'draft')!;
    await h.ok('sme_u_mgr', 'quote.update', { quoteId: q.id, lines: q.lines.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: Math.max(1, Math.round(l.unitCostSnapshot * 1.01)) })) });
    expect((await h.ok<{ status: string }>('sme_u_mgr', 'quote.submit', { quoteId: q.id, acceptDueRisk: true })).status).toBe('pending_approval');
    expect((await h.fail('sme_u_mgr', 'quote.approve', { quoteId: q.id })).code).toBe('FORBIDDEN');
    await h.ok('sme_u_owner', 'quote.approve', { quoteId: q.id });
  });

  it('P1 projections: no material prices in events for production; customers see only their own share of a merged batch', async () => {
    const h = mk();
    await h.ok('sme_u_pur', 'material.updatePrice', { materialId: 'sme_m01', newPrice: 7777, reason: '공급가 인상' });
    await h.ok('sme_u_prod', 'workOrder.create', { productId: 'sme_pr110', orderIds: ['sme_ord_0792', 'sme_ord_0794'] });
    const ds = await h.ds();
    const v = projectDataSet(ds, actorFor(ds, 'sme_u_prod'));
    expect(v.proofEvents.some((e) => /7,777/.test(`${e.result} ${e.decision} ${e.why}`))).toBe(false);
    expect(Object.values(v.recommendations).every((r) => r.role === 'production')).toBe(true);
    const custId = ds.orders['sme_ord_0792'].customerId;
    const cust = Object.values(ds.members).find((m) => m.customerId === custId)!;
    const c = projectDataSet(ds, actorFor(ds, cust.id));
    for (const w of Object.values(c.workOrders)) expect(w.qty).toBe(w.allocations.reduce((s, a) => s + a.qty, 0));
    expect(c.counters).toEqual({});
    expect(c.settings.baselines).toEqual({});
  });

  it('P1 revising a declined quote does not remove the loss from conversion', async () => {
    const h = mk();
    let ds = await h.ds();
    const before = computeKpi(ds, 'b_quote_conversion', NOW);
    for (const q of Object.values(ds.quotes).filter((x) => x.status === 'declined')) await h.ok('sme_u_sales', 'quote.revise', { quoteId: q.id });
    ds = await h.ds();
    const after = computeKpi(ds, 'b_quote_conversion', NOW);
    // revisions still being negotiated are undecided — the rate can never improve by revising
    expect(after.value === null || before.value === null || after.value <= before.value + 1e-9).toBe(true);
  });

  it('P1 duplicated order ids do not double production; invalid dates are rejected', async () => {
    const h = mk();
    const r = await h.ok<{ workOrderId: string }>('sme_u_prod', 'workOrder.create', { productId: 'sme_pr110', orderIds: ['sme_ord_0792', 'sme_ord_0792'] });
    const ds = await h.ds();
    expect(ds.workOrders[r.workOrderId].allocations).toHaveLength(1);
    expect(ds.workOrders[r.workOrderId].qty).toBe(ds.orders['sme_ord_0792'].lines.find((l) => l.productId === 'sme_pr110')!.qty);
    expect((await h.fail('sme_cu_c08', 'request.submit', { type: 'inquiry', message: '날짜 테스트', requestedDueDate: '2026-12-45' })).code).toBe('INVALID_INPUT');
  });

  it('P2 recommendations/tasks never grant more than the role has; locked baselines are immutable', async () => {
    const h = mk();
    await h.ok('sme_u_owner', 'recommendation.refresh', {});
    const ds = await h.ds();
    const rec = Object.values(ds.recommendations).find((r) => r.type === 'reorder' && r.status === 'exposed'); // a fresh one (the seed also holds past, finished ones)
    expect(rec).toBeDefined();
    if (rec) expect((await h.fail('sme_u_qc', 'recommendation.adopt', { recommendationId: rec.id })).code).toBe('FORBIDDEN');
    const t = Object.values(ds.tasks).find((x) => x.kind === 'approval' && x.status === 'open');
    if (t) expect((await h.fail('sme_u_prod', 'task.complete', { taskId: t.id })).code).toBe('FORBIDDEN');
    await h.ok('sme_u_owner', 'settings.lockBaseline', { kpiKey: 'b_otd', method: '도입 전 실측', value: 90, sampleSize: 50 });
    expect((await h.fail('sme_u_owner', 'settings.lockBaseline', { kpiKey: 'b_otd', method: '다시 잠금', value: 40, sampleSize: 50 })).code).toBe('BASELINE_LOCKED');
    expect((await h.fail('sme_u_owner', 'settings.lockBaseline', { kpiKey: 'b_copq', method: '표본 부족', value: 1, sampleSize: 1 })).code).toBe('OUT_OF_RANGE');
  });

  it('re-review: every cancel path closes pending AND failed inspections and books the material loss', async () => {
    const h = mk();
    await h.ok('sme_u_mgr', 'order.cancel', { orderId: 'sme_ord_0750', reason: '고객 사정' });
    let ds = await h.ds();
    expect(ds.inspections['sme_ins_0787'].status).toBe('cancelled');
    expect(ds.proofEvents.some((e) => e.entityId === 'sme_wor_0751' && e.kpiKey === 'cancel_loss')).toBe(true);
    const h2 = mk();
    const ins = (await h2.ds()).inspections['sme_ins_0787'];
    const bad: Record<string, number> = {};
    for (const it of ins.items) if (it.key !== 'appearance') bad[it.key] = it.max !== undefined ? it.max + 100 : (it.min ?? 0) - 1;
    await h2.ok('sme_u_qc', 'inspection.record', { inspectionId: ins.id, measured: bad, appearanceOk: true });
    await h2.ok('sme_u_mgr', 'workOrder.cancel', { workOrderId: 'sme_wor_0751', reason: '재계획' });
    ds = await h2.ds();
    expect(ds.inspections[ins.id].status).toBe('cancelled');
  });

  it('re-review: COPQ counts a fully scrapped batch once', async () => {
    const h = mk();
    const ins = (await h.ds()).inspections['sme_ins_0787'];
    const bad: Record<string, number> = {};
    for (const it of ins.items) if (it.key !== 'appearance') bad[it.key] = it.max !== undefined ? it.max + 100 : (it.min ?? 0) - 1;
    const { costOfPoorQuality } = await import('@/domain/engines/quality');
    const before = costOfPoorQuality(await h.ds()).total;
    await h.ok('sme_u_qc', 'inspection.record', { inspectionId: ins.id, measured: bad, appearanceOk: true });
    const ds0 = await h.ds();
    const lastGood = Object.values(ds0.stepRecords).filter((r) => r.workOrderId === ins.workOrderId && !r.correctedById).sort((a, b) => a.finishedAt.localeCompare(b.finishedAt)).pop()!.goodQty;
    await h.ok('sme_u_qc', 'inspection.disposition', { inspectionId: ins.id, disposition: 'scrap', qty: lastGood, reason: '전량 폐기' });
    const ds = await h.ds();
    expect(ds.workOrders[ins.workOrderId].status).toBe('cancelled');
    const after = costOfPoorQuality(ds);
    const issued = Math.round(ds.ledger.filter((e) => e.refId === ins.workOrderId && e.kind === 'issue').reduce((s, e) => s + (-e.onHandDelta * e.unitPrice) / (ds.materials[e.itemId]?.unit === 'kg' ? 1000 : 1), 0));
    // the increase is the issued material once (in-process defects of the cancelled batch are not re-counted either)
    expect(after.total - before).toBeLessThanOrEqual(issued + 1);
  });

  it('re-review: TYPE B researcher-less BOM gate, linked purchase cannot adopt another role\'s recommendation, money fields hidden', async () => {
    const h = mk();
    await h.ok('sme_u_owner', 'recommendation.refresh', {});
    let ds = await h.ds();
    const other = Object.values(ds.recommendations).find((r) => r.role !== 'purchasing' && r.status === 'exposed');
    if (other) expect((await h.fail('sme_u_pur', 'purchase.create', { materialId: 'sme_m01', qty: 1000, recommendationId: other.id })).code).toBe('FORBIDDEN');
    ds = await h.ds();
    const v = projectDataSet(ds, actorFor(ds, 'sme_u_prod'));
    expect(v.settings.minMarginBp).toBe(0);
    expect(Object.values(v.quotes).every((q) => !q.approvalReason || q.approvalReason === '(권한상 숨김)')).toBe(true);
    const hA = new Harness('demo-gm', [seedTypeB(NOW), seedTypeA(NOW)], NOW);
    const dsA = await hA.ds();
    const qa = projectDataSet(dsA, actorFor(dsA, 'gm_u_qc'));
    expect(Object.values(qa.experiments).every((e) => e.costKrw === 0)).toBe(true);
    expect(Object.values(qa.projects).every((p) => p.targetCostPerKg === null)).toBe(true);
    const pa = projectDataSet(dsA, actorFor(dsA, 'gm_u_prod'));
    expect(Object.values(pa.requests).every((r) => !r.requirement || r.requirement.targetPricePerKg === null)).toBe(true);
  });
});

