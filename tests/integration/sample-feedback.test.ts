import { beforeEach, describe, expect, it } from 'vitest';
import { seedTypeA } from '@/seed/typeA';
import { seedTypeB } from '@/seed/typeB';
import { Harness, actorFor } from './helpers';
import { projectDataSet } from '@/domain/permissions';
import { generateVariants } from '@/domain/engines/formulation';
import { aspectsFor, projectFeedbackFocus, projectSamples, sampleGoesToResearch, sampleProjectId } from '@/domain/sampleFeedback';

const NOW = '2026-11-30T01:00:00.000Z';

describe('B-11 (TYPE A): customer sample evaluation → R&D project', () => {
  let h: Harness;
  beforeEach(() => {
    h = new Harness('demo-gm', [seedTypeA(NOW), seedTypeB(NOW)], NOW);
  });

  it('the seeded D1 evaluation already points the project at heat transfer and dispensing (no prediction, only what to re-measure)', async () => {
    const ds = await h.ds();
    const focus = projectFeedbackFocus(ds, 'gm_prj_02');
    expect(focus.map((f) => [f.property, f.need])).toEqual([['thermalCondW', 'higher'], ['viscosityPas', 'lower']]);
    expect(focus[0].categories).toContain('filler_thermal');
    // variants that touch a flagged property are marked and ranked before unrelated ones
    const prj = ds.projects.gm_prj_02;
    const req = { application: prj.application, targets: prj.targets, targetCostPerKg: null, excludedTags: prj.excludedTags, projectId: prj.id, customerFocus: focus.map((f) => f.property) };
    const v = generateVariants(ds, 'gm_f410', req);
    expect(v.length).toBeGreaterThan(0);
    expect(v.some((x) => x.customerRelated.length > 0)).toBe(true);
    for (const x of v) for (const k of focus.map((f) => f.property)) expect(x.propertiesToMeasure).toContain(k);
    // (red team) the flag says "this swap changes what the customer complained about" — not that it fixes it:
    // it must not lift a candidate in the ranking (the order is the same with or without customer focus)
    const plain = generateVariants(ds, 'gm_f410', { ...req, customerFocus: [] });
    expect(v.map((x) => x.key)).toEqual(plain.map((x) => x.key));
    // without customer focus nothing is flagged
    expect(plain.every((x) => x.customerRelated.length === 0)).toBe(true);
  });

  it('second-round sample from the project → customer picks plain-language problems → researcher task + project history; customer never sees the formulation', async () => {
    let ds = await h.ds();
    const reqId = ds.projects.gm_prj_02.requestId!;
    // the earlier sample was answered, so a new round is allowed
    const { sampleId } = await h.ok<{ sampleId: string }>('gm_u_res', 'sample.create', { requestId: reqId, formulationId: 'gm_f430d2', qty: 3 });
    // only one unanswered sample at a time
    expect((await h.fail('gm_u_res', 'sample.create', { requestId: reqId, formulationId: 'gm_f430d2', qty: 3 })).code).toBe('ALREADY_EXISTS');
    // the customer cannot answer before it is shipped
    expect((await h.fail('gm_cu_c07', 'sample.feedback', { sampleId, feedback: 'rejected', aspects: ['cure_slow'] })).code).toBe('INVALID_TRANSITION');
    await h.ok('gm_u_res', 'sample.ship', { sampleId });
    ds = await h.ds();
    expect(ds.requests[reqId].status).toBe('in_progress'); // a development request stays open after a sample
    // another customer cannot answer it; contradictory or unknown choices are refused; 'other' needs words
    expect((await h.fail('gm_cu_c01', 'sample.feedback', { sampleId, feedback: 'approved' })).code).toBe('FORBIDDEN');
    expect((await h.fail('gm_cu_c07', 'sample.feedback', { sampleId, feedback: 'rejected', aspects: ['too_hard', 'too_soft'] })).code).toBe('INVALID_INPUT');
    expect((await h.fail('gm_cu_c07', 'sample.feedback', { sampleId, feedback: 'rejected', aspects: ['constructor'] })).code).toBe('INVALID_INPUT');
    expect((await h.fail('gm_cu_c07', 'sample.feedback', { sampleId, feedback: 'rejected', aspects: 'cure_slow' })).code).toBe('INVALID_INPUT');
    expect((await h.fail('gm_cu_c07', 'sample.feedback', { sampleId, feedback: 'rejected', aspects: ['other'], note: '' })).code).toBe('REQUIRED');
    const r = await h.ok<Record<string, unknown>>('gm_cu_c07', 'sample.feedback', { sampleId, feedback: 'rejected', aspects: ['cure_slow', 'cure_slow', 'adhesion_weak'], note: '도포 후 2시간이 지나도 끈적임' });
    // the customer learns that a researcher receives it — not the internal project id
    expect(r).toEqual({ ok: true, toResearch: true });
    ds = await h.ds();
    expect(ds.samples[sampleId].aspects).toEqual(['cure_slow', 'adhesion_weak']); // duplicates removed
    const task = Object.values(ds.tasks).find((t) => t.refType === 'project' && t.refId === 'gm_prj_02' && t.status === 'open');
    expect(task?.assigneeRole).toBe('researcher');
    expect(task?.assigneeId).toBe('gm_u_res');
    expect(task?.title).toContain('표면 경화시간 단축');
    expect(ds.proofEvents.some((e) => e.eventType === 'project.customerFeedback' && e.entityId === 'gm_prj_02' && /부적합/.test(e.result ?? ''))).toBe(true);
    // the focus is the LATEST evaluation (cure time + adhesion); the earlier round stays in the history
    expect(projectFeedbackFocus(ds, 'gm_prj_02').map((f) => f.property)).toEqual(['tackFreeMin', 'adhesionMPa']);
    expect(projectSamples(ds, 'gm_prj_02')).toHaveLength(2);
    // the customer's view: own samples, words they chose — no formulation, no project internals, no tasks/events
    const view = projectDataSet(ds, actorFor(ds, 'gm_cu_c07'), NOW);
    expect(view.samples[sampleId].formulationId).toBeNull();
    expect(view.samples[sampleId].aspects).toEqual(['cure_slow', 'adhesion_weak']);
    expect(Object.keys(view.formulations)).toEqual([]);
    expect(view.tasks).toEqual({});
    expect(view.proofEvents).toEqual([]);
    expect(view.projects.gm_prj_02.baseFormulationId).toBeNull();
    // another customer sees none of it
    const other = projectDataSet(ds, actorFor(ds, 'gm_cu_c01'), NOW);
    expect(other.samples[sampleId]).toBeUndefined();
    expect(other.projects.gm_prj_02).toBeUndefined();
  });

  it('an approving evaluation may still name a small issue; a dropped project gets history but no new task', async () => {
    let ds = await h.ds();
    const reqId = ds.projects.gm_prj_02.requestId!;
    const { sampleId } = await h.ok<{ sampleId: string }>('gm_u_res', 'sample.create', { requestId: reqId, formulationId: 'gm_f430d2', qty: 2 });
    await h.ok('gm_u_res', 'sample.ship', { sampleId });
    await h.ok('gm_u_lab', 'project.update', { projectId: 'gm_prj_02', status: 'dropped', reason: '고객 일정 변경(시연)' });
    await h.ok('gm_cu_c07', 'sample.feedback', { sampleId, feedback: 'approved', aspects: ['sags'] });
    ds = await h.ds();
    expect(Object.values(ds.tasks).some((t) => t.refType === 'project' && t.refId === 'gm_prj_02' && t.status === 'open')).toBe(false);
    expect(ds.proofEvents.some((e) => e.eventType === 'project.customerFeedback' && /적합/.test(e.result ?? ''))).toBe(true);
    // the latest word: 'sags' (thicker) replaces the earlier 'hard to apply' (thinner); heat transfer is no longer asked
    expect(projectFeedbackFocus(ds, 'gm_prj_02').map((f) => [f.property, f.need])).toEqual([['viscosityPas', 'higher']]);
  });

  it('(red team) a later round that passes with no remarks clears the focus', async () => {
    let ds = await h.ds();
    const reqId = ds.projects.gm_prj_02.requestId!;
    const { sampleId } = await h.ok<{ sampleId: string }>('gm_u_res', 'sample.create', { requestId: reqId, formulationId: 'gm_f430d2', qty: 2 });
    await h.ok('gm_u_res', 'sample.ship', { sampleId });
    await h.ok('gm_cu_c07', 'sample.feedback', { sampleId, feedback: 'approved' });
    ds = await h.ds();
    expect(projectFeedbackFocus(ds, 'gm_prj_02')).toEqual([]);
    expect(projectSamples(ds, 'gm_prj_02')).toHaveLength(2);
  });

  it('(red team) a sample of a formulation made by a project for ANOTHER customer goes to the requesting project, not that one', async () => {
    let ds = await h.ds();
    const reqId = ds.projects.gm_prj_02.requestId!;
    // GE-410 (gm_f410) belongs to the transferred project gm_prj_h4 made for another customer
    expect(ds.projects[ds.formulations.gm_f410.projectId!].customerId).not.toBe('gm_c07');
    const { sampleId } = await h.ok<{ sampleId: string }>('gm_u_res', 'sample.create', { requestId: reqId, formulationId: 'gm_f410', qty: 2 });
    await h.ok('gm_u_res', 'sample.ship', { sampleId });
    expect(sampleProjectId(await h.ds(), (await h.ds()).samples[sampleId])).toBe('gm_prj_02');
    await h.ok('gm_cu_c07', 'sample.feedback', { sampleId, feedback: 'rejected', aspects: ['adhesion_weak'], note: '기준품도 접착 약함' });
    ds = await h.ds();
    const other = ds.formulations.gm_f410.projectId!;
    expect(ds.proofEvents.some((e) => e.eventType === 'project.customerFeedback' && e.entityId === other)).toBe(false);
    expect(projectFeedbackFocus(ds, other)).toEqual([]);
    expect(projectFeedbackFocus(ds, 'gm_prj_02').map((f) => f.property)).toEqual(['adhesionMPa']);
  });
});

describe('B-11 honesty for an ordinary sample request (no R&D project)', () => {
  it('the customer is told sales will follow up — not that a researcher will test it', async () => {
    const ds0 = seedTypeB(NOW);
    const req = Object.values(ds0.requests).find((r) => r.type === 'sample')!;
    const h2 = new Harness('demo-sme', [ds0], NOW);
    const { sampleId } = await h2.ok<{ sampleId: string }>('sme_u_sales', 'sample.create', { requestId: req.id, qty: 3 });
    await h2.ok('sme_u_sales', 'sample.ship', { sampleId });
    const ds1 = await h2.ds();
    expect(sampleGoesToResearch(ds1, ds1.samples[sampleId])).toBe(false);
    const cust = Object.values(ds1.members).find((m) => m.customerId === req.customerId && m.role === 'customer')!;
    const r = await h2.ok<Record<string, unknown>>(cust.id, 'sample.feedback', { sampleId, feedback: 'rejected', aspects: ['too_hard'] });
    expect(r).toEqual({ ok: true, toResearch: false });
  });
});

describe('(red team) an evaluation given by phone/e-mail is recorded by staff — an unanswered sample no longer blocks the next round', () => {
  it('staff record it with who said it and how; the customer cannot use the staff command; the next round can be sent', async () => {
    const h = new Harness('demo-gm', [seedTypeA(NOW), seedTypeB(NOW)], NOW);
    let ds = await h.ds();
    const reqId = ds.projects.gm_prj_02.requestId!;
    const { sampleId } = await h.ok<{ sampleId: string }>('gm_u_res', 'sample.create', { requestId: reqId, formulationId: 'gm_f430d2', qty: 3 });
    await h.ok('gm_u_res', 'sample.ship', { sampleId });
    // unanswered → the next round waits
    expect((await h.fail('gm_u_res', 'sample.create', { requestId: reqId, formulationId: 'gm_f430d2', qty: 3 })).code).toBe('ALREADY_EXISTS');
    expect((await h.fail('gm_cu_c07', 'sample.recordFeedback', { sampleId, feedback: 'approved', source: { method: 'phone', contact: '김' } })).code).toBe('FORBIDDEN');
    expect((await h.fail('gm_u_sales', 'sample.recordFeedback', { sampleId, feedback: 'rejected', aspects: ['cure_slow'] })).code).toBe('INVALID_INPUT');
    expect((await h.fail('gm_u_sales', 'sample.recordFeedback', { sampleId, feedback: 'rejected', aspects: [], source: { method: 'phone', contact: '김연구 책임' } })).code).toBe('REQUIRED');
    const r = await h.ok<Record<string, unknown>>('gm_u_sales', 'sample.recordFeedback', { sampleId, feedback: 'rejected', aspects: ['cure_slow'], source: { method: 'phone', contact: '김연구 책임' } });
    expect(r).toMatchObject({ ok: true, toResearch: true });
    ds = await h.ds();
    expect(ds.samples[sampleId].feedbackSource).toMatchObject({ method: 'phone', contact: '김연구 책임', recordedBy: ds.members.gm_u_sales.name });
    expect(projectFeedbackFocus(ds, 'gm_prj_02').map((f) => f.property)).toEqual(['tackFreeMin']);
    expect(ds.proofEvents.some((e) => e.eventType === 'sample.feedback' && e.entityId === sampleId && /김연구 책임\(전화\)/.test(e.humanApproval ?? ''))).toBe(true);
    // the customer sees the evaluation and who at their company gave it — not the staff name
    const view = projectDataSet(ds, actorFor(ds, 'gm_cu_c07'), NOW);
    expect(view.samples[sampleId].feedbackSource).toMatchObject({ contact: '김연구 책임', recordedBy: '' });
    // the next round can go out; the customer cannot answer an already-recorded sample again
    await h.ok('gm_u_res', 'sample.create', { requestId: reqId, formulationId: 'gm_f430d2', qty: 3 });
    expect((await h.fail('gm_cu_c07', 'sample.feedback', { sampleId, feedback: 'approved' })).code).toBe('INVALID_TRANSITION');
  });

  it('heat dissipation is offered only where it makes sense (thermal product or thermal development)', async () => {
    const a = seedTypeA(NOW);
    const s = Object.values(a.samples).find((x) => x.requestId === a.projects.gm_prj_02.requestId)!;
    expect(aspectsFor(a, s)).toContain('heat_transfer');
    const b = seedTypeB(NOW);
    const req = Object.values(b.requests).find((r) => r.type === 'sample')!;
    const fake = { ...s, id: 'x', requestId: req.id, customerId: req.customerId, productId: req.lines[0]?.productId ?? null, formulationId: null };
    expect(aspectsFor(b, fake)).not.toContain('heat_transfer');
  });
});

describe('re-review R8/R11: evaluations per evaluator; routing decided on full data', () => {
  it('R8: on a shared internal project, one customer’s later pass does not erase another customer’s complaint', () => {
    const ds = seedTypeA(NOW);
    ds.formulations.zz_f1 = { ...ds.formulations.gm_f430d2, id: 'zz_f1', code: 'ZZ-1', projectId: 'gm_prj_01' };
    const base = ds.samples.gm_sam_0998;
    ds.requests.zz_ra = { ...ds.requests.gm_req_1000, id: 'zz_ra', customerId: 'gm_c01', linkedProjectId: null };
    ds.requests.zz_rb = { ...ds.requests.gm_req_1000, id: 'zz_rb', customerId: 'gm_c07', linkedProjectId: null };
    ds.samples.zz_sa = { ...base, id: 'zz_sa', code: 'SMP-ZZ-A', requestId: 'zz_ra', customerId: 'gm_c01', formulationId: 'zz_f1', status: 'feedback_received', feedback: 'rejected', aspects: ['adhesion_weak'], feedbackAt: '2026-11-28T01:00:00.000Z' };
    ds.samples.zz_sb = { ...base, id: 'zz_sb', code: 'SMP-ZZ-B', requestId: 'zz_rb', customerId: 'gm_c07', formulationId: 'zz_f1', status: 'feedback_received', feedback: 'approved', aspects: [], feedbackAt: '2026-11-29T01:00:00.000Z' };
    expect(projectSamples(ds, 'gm_prj_01').map((s) => s.id).sort()).toEqual(['zz_sa', 'zz_sb']);
    expect(projectFeedbackFocus(ds, 'gm_prj_01').map((f) => f.property)).toEqual(['adhesionMPa']);
    // the same customer passing later does clear it
    ds.samples.zz_sc = { ...ds.samples.zz_sa, id: 'zz_sc', code: 'SMP-ZZ-C', feedback: 'approved', aspects: [], feedbackAt: '2026-11-29T02:00:00.000Z' };
    expect(projectFeedbackFocus(ds, 'gm_prj_01')).toEqual([]);
  });

  it('(red team) opposite requests stay apart; the same customer passing under a NEW request clears its old complaint', () => {
    const ds = seedTypeA(NOW);
    ds.formulations.zz_f1 = { ...ds.formulations.gm_f430d2, id: 'zz_f1', code: 'ZZ-1', projectId: 'gm_prj_01' };
    const base = ds.samples.gm_sam_0998;
    ds.requests.zz_ra = { ...ds.requests.gm_req_1000, id: 'zz_ra', customerId: 'gm_c01', linkedProjectId: null };
    ds.requests.zz_rb = { ...ds.requests.gm_req_1000, id: 'zz_rb', customerId: 'gm_c07', linkedProjectId: null };
    ds.samples.zz_sa = { ...base, id: 'zz_sa', code: 'SMP-ZZ-A', requestId: 'zz_ra', customerId: 'gm_c01', formulationId: 'zz_f1', status: 'feedback_received', feedback: 'rejected', aspects: ['cure_slow'], feedbackAt: '2026-11-29T01:00:00.000Z' };
    ds.samples.zz_sb = { ...base, id: 'zz_sb', code: 'SMP-ZZ-B', requestId: 'zz_rb', customerId: 'gm_c07', formulationId: 'zz_f1', status: 'feedback_received', feedback: 'rejected', aspects: ['cure_fast'], feedbackAt: '2026-11-28T01:00:00.000Z' };
    const f = projectFeedbackFocus(ds, 'gm_prj_01');
    expect(f.map((x) => [x.property, x.need, x.samples])).toEqual([
      ['tackFreeMin', 'lower', ['SMP-ZZ-A']],
      ['tackFreeMin', 'higher', ['SMP-ZZ-B']],
    ]);
    // customer A passes later under a NEW request → only B's complaint remains
    ds.requests.zz_ra2 = { ...ds.requests.zz_ra, id: 'zz_ra2' };
    ds.samples.zz_sa2 = { ...ds.samples.zz_sa, id: 'zz_sa2', code: 'SMP-ZZ-A2', requestId: 'zz_ra2', feedback: 'approved', aspects: [], feedbackAt: '2026-11-29T05:00:00.000Z' };
    expect(projectFeedbackFocus(ds, 'gm_prj_01').map((x) => x.samples)).toEqual([['SMP-ZZ-B']]);
  });

  it('R8: a sample for the same customer’s other request still reaches the project its formulation came from; another customer’s does not', () => {
    const ds = seedTypeA(NOW);
    const base = ds.samples.gm_sam_0998;
    ds.requests.zz_req = { ...ds.requests.gm_req_0995, id: 'zz_req', linkedProjectId: null };
    const same = { ...base, id: 'zz_s1', requestId: 'zz_req', customerId: 'gm_c07', formulationId: 'gm_f430d2' };
    ds.requests.zz_r1 = { ...ds.requests.gm_req_1000, id: 'zz_r1', customerId: 'gm_c01', linkedProjectId: null };
    const other = { ...base, id: 'zz_s2', requestId: 'zz_r1', customerId: 'gm_c01', formulationId: 'gm_f430d2' };
    expect(sampleProjectId(ds, same)).toBe('gm_prj_02');
    expect(sampleProjectId(ds, other)).toBeNull();
  });

  it('R11: the portal is told on full data whether a researcher receives the evaluation (it cannot see projects)', () => {
    const ds = seedTypeA(NOW);
    ds.requests.zz_r = { ...ds.requests.gm_req_1000, id: 'zz_r', customerId: 'gm_c07', linkedProjectId: null };
    ds.samples.zz_s = { ...ds.samples.gm_sam_0998, id: 'zz_s', code: 'SMP-ZZ', status: 'shipped', feedback: null, aspects: [], feedbackAt: null, requestId: 'zz_r', formulationId: 'gm_f430d2' };
    const view = projectDataSet(ds, actorFor(ds, 'gm_cu_c07'), NOW);
    expect(view.samples.zz_s.formulationId).toBeNull();
    expect(sampleGoesToResearch(view, view.samples.zz_s)).toBe(false); // what the portal alone would conclude
    expect(view.samples.zz_s.portalHints).toEqual({ toResearch: sampleGoesToResearch(ds, ds.samples.zz_s), aspects: aspectsFor(ds, ds.samples.zz_s) });
    expect(view.samples.zz_s.portalHints!.toResearch).toBe(true);
    // other customers' samples are not in the view at all
    expect(projectDataSet(ds, actorFor(ds, 'gm_cu_c01'), NOW).samples.zz_s).toBeUndefined();
  });
});
