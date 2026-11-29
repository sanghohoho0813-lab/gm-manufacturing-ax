import { describe, expect, it, beforeEach } from 'vitest';
import { seedTypeA } from '@/seed/typeA';
import { seedTypeB } from '@/seed/typeB';
import { Harness, actorFor } from './helpers';
import { requestCustomerStatus } from '@/domain/customerStatus';
import { projectDataSet } from '@/domain/permissions';
import { analyzeCandidates, generateVariants } from '@/domain/engines/formulation';
import { addWorkDays, toLocalDate } from '@/domain/calendar';

const NOW = '2026-11-30T01:00:00.000Z';

describe('TYPE A closed loop: 고객 요구조건 → 배합 후보 → 실험·검증 → 승인 → 양산 → 품질 → 공급', () => {
  let h: Harness;
  beforeEach(() => {
    h = new Harness('demo-gm', [seedTypeA(NOW), seedTypeB(NOW)], NOW);
  });

  it('reviews results with four-eyes, approves, transfers to production and informs the customer', async () => {
    let ds = await h.ds();
    const exp = Object.values(ds.experiments).find((e) => e.status === 'result_entered')!;
    // the researcher who entered the result cannot review it
    expect((await h.fail('gm_u_res', 'experiment.review', { experimentId: exp.id, decision: 'accept' })).code).toBe('FORBIDDEN');
    // the lab head (approver) reviews → pass
    const reviewed = await h.ok<{ outcome: string }>('gm_u_lab', 'experiment.review', { experimentId: exp.id, decision: 'accept', note: '목표 충족' });
    expect(reviewed.outcome).toBe('pass');
    // a non-approver cannot approve the formulation
    expect((await h.fail('gm_u_res', 'formulation.approve', { formulationId: exp.formulationId })).code).toBe('FORBIDDEN');
    await h.ok('gm_u_lab', 'formulation.approve', { formulationId: exp.formulationId });
    ds = await h.ds();
    expect(ds.formulations[exp.formulationId].status).toBe('approved');
    expect(ds.projects.gm_prj_02.status).toBe('approved');
    // transfer to production as a new product
    const { productId } = await h.ok<{ productId: string }>('gm_u_lab', 'project.transfer', { projectId: 'gm_prj_02', formulationId: exp.formulationId, newProduct: { code: 'GE-430', name: '고열전도 방열 실리콘 GE-430', listPrice: 24000, fillWeightG: 900, minOrderQty: 300 } });
    ds = await h.ds();
    const product = ds.products[productId];
    expect(product.formulationId).toBe(exp.formulationId);
    expect(product.spec.thermalCondW?.typical).toBe(2.04);
    const req = ds.requests[ds.projects.gm_prj_02.requestId!];
    expect(requestCustomerStatus(ds, req).label).toBe('양산 가능');
    // the customer sees the product and their request, but no formulation / measurements of others
    const view = projectDataSet(ds, actorFor(ds, 'gm_cu_c07'));
    expect(view.products[productId]).toBeTruthy();
    expect(view.products[productId].formulationId).toBeNull();
    expect(view.formulations).toEqual({});
    expect(Object.values(view.experiments).every((e) => Object.keys(e.measured).length === 0)).toBe(true);
    // customer now requests a quote for the new product → staff quote → accept → production uses the approved formulation
    const due = addWorkDays(toLocalDate(NOW), 15, ds.settings.workDays);
    const { requestId } = await h.ok<{ requestId: string }>('gm_cu_c07', 'request.submit', { type: 'quote', lines: [{ productId, qty: 600 }], requestedDueDate: due });
    await h.ok('gm_u_sales', 'request.receive', { requestId });
    const { quoteId } = await h.ok<{ quoteId: string }>('gm_u_sales', 'quote.createFromRequest', { requestId });
    const sub = await h.ok<{ status: string }>('gm_u_sales', 'quote.submit', { quoteId, acceptDueRisk: true });
    if (sub.status === 'pending_approval') await h.ok('gm_u_owner', 'quote.approve', { quoteId });
    await h.ok('gm_u_sales', 'quote.send', { quoteId });
    const { orderId } = await h.ok<{ orderId: string }>('gm_cu_c07', 'quote.accept', { quoteId });
    await h.ok('gm_u_sales', 'order.confirm', { orderId });
    const { workOrderId } = await h.ok<{ workOrderId: string }>('gm_u_mgr', 'workOrder.create', { productId, orderIds: [orderId] });
    ds = await h.ds();
    expect(ds.workOrders[workOrderId].formulationId).toBe(exp.formulationId);
  });

  it('never lets an unverified formulation reach production', async () => {
    let ds = await h.ds();
    // generate a cost-down variant for the internal project and save it as a draft
    const prj = ds.projects.gm_prj_01;
    const req = { application: prj.application, targets: prj.targets, targetCostPerKg: prj.targetCostPerKg, excludedTags: prj.excludedTags, projectId: prj.id };
    const variant = generateVariants(ds, 'gm_f100', req)[0];
    expect(variant.savingPerKg).toBeGreaterThan(0);
    const { formulationId } = await h.ok<{ formulationId: string }>('gm_u_res', 'formulation.createDraft', { projectId: prj.id, basedOnId: 'gm_f100', lines: variant.lines, changeSummary: variant.changeSummary });
    // duplicate draft with same composition is refused
    expect((await h.fail('gm_u_res', 'formulation.createDraft', { projectId: prj.id, basedOnId: 'gm_f100', lines: variant.lines })).code).toBe('DUPLICATE');
    ds = await h.ds();
    // the engine does not invent properties: the draft is 'needs_test' with all targets unverified
    const cand = analyzeCandidates(ds, req).find((c) => c.formulationId === formulationId)!;
    expect(cand.verdict).toBe('needs_test');
    expect(cand.checks.every((c) => c.status === 'unverified')).toBe(true);
    // approval is blocked without passed + reviewed experiments
    const blocked = await h.fail('gm_u_lab', 'formulation.approve', { formulationId });
    expect(blocked.code).toBe('INVALID_TRANSITION');
    await h.ok('gm_u_res', 'experiment.plan', { formulationId, propertiesToMeasure: Object.keys(prj.targets) });
    ds = await h.ds();
    expect(ds.formulations[formulationId].status).toBe('testing');
    const blocked2 = await h.fail('gm_u_lab', 'formulation.approve', { formulationId });
    expect(blocked2.code).toBe('APPROVAL_BLOCKED');
    // and a product pointing to a non-approved formulation cannot get a work order
    const repoDs = await h.ds();
    repoDs.products.gm_p100.formulationId = formulationId;
    h.repo.put(repoDs);
    const order = Object.values(repoDs.orders).find((o) => o.status === 'confirmed')!;
    const gate = await h.fail('gm_u_mgr', 'workOrder.create', { productId: 'gm_p100', orderIds: [order.id] });
    expect(['FORMULATION_NOT_APPROVED', 'INVALID_INPUT']).toContain(gate.code);
  });

  it('records a failed experiment and a retest chain', async () => {
    let ds = await h.ds();
    const prj = ds.projects.gm_prj_01;
    const variant = generateVariants(ds, 'gm_f100', { application: prj.application, targets: prj.targets, targetCostPerKg: prj.targetCostPerKg, excludedTags: [] })[1];
    const { formulationId } = await h.ok<{ formulationId: string }>('gm_u_res', 'formulation.createDraft', { projectId: prj.id, basedOnId: 'gm_f100', lines: variant.lines, changeSummary: variant.changeSummary });
    const props = Object.keys(prj.targets);
    const { experimentId } = await h.ok<{ experimentId: string }>('gm_u_res', 'experiment.plan', { formulationId, propertiesToMeasure: props });
    // missing measurement is rejected
    expect((await h.fail('gm_u_res', 'experiment.recordResult', { experimentId, measured: { tackFreeMin: 20 } })).code).toBe('REQUIRED');
    await h.ok('gm_u_res', 'experiment.recordResult', { experimentId, measured: { tackFreeMin: 22, tensileMPa: 1.05, elongationPct: 410, hardnessShoreA: 26 } });
    const r = await h.ok<{ outcome: string }>('gm_u_lab', 'experiment.review', { experimentId, decision: 'accept', note: '인장강도 미달' });
    expect(r.outcome).toBe('fail');
    const { experimentId: retest } = await h.ok<{ experimentId: string }>('gm_u_res', 'experiment.plan', { formulationId, propertiesToMeasure: props, retestOf: experimentId });
    ds = await h.ds();
    expect(ds.experiments[retest].retestOf).toBe(experimentId);
    expect(ds.proofEvents.filter((e) => e.eventType === 'experiment.reviewed').length).toBeGreaterThan(0);
  });

  it('refuses R&D commands for the general manufacturing tenant', async () => {
    const hb = new Harness('demo-sme', [seedTypeB(NOW)], NOW);
    const err = await hb.fail('sme_u_owner', 'project.create', { title: '테스트', application: '건축', targets: { tensileMPa: { min: 1 } } });
    expect(err.code).toBe('MODULE_DISABLED');
  });
});
