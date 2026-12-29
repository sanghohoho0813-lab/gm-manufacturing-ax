import { beforeEach, describe, expect, it } from 'vitest';
import { seedTypeA } from '@/seed/typeA';
import { seedTypeB } from '@/seed/typeB';
import { Harness, actorFor } from './helpers';
import { projectDataSet } from '@/domain/permissions';
import { generateVariants } from '@/domain/engines/formulation';
import { projectFeedbackFocus, projectSamples } from '@/domain/sampleFeedback';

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
    const firstUnrelated = v.findIndex((x) => !x.forced && x.violations.length === 0 && x.customerRelated.length === 0);
    const lastRelated = v.map((x, i) => (!x.forced && x.violations.length === 0 && x.customerRelated.length > 0 ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
    if (firstUnrelated >= 0 && lastRelated >= 0) expect(lastRelated).toBeLessThan(firstUnrelated);
    // without customer focus nothing is flagged
    expect(generateVariants(ds, 'gm_f410', { ...req, customerFocus: [] }).every((x) => x.customerRelated.length === 0)).toBe(true);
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
    const r = await h.ok<{ projectId: string | null }>('gm_cu_c07', 'sample.feedback', { sampleId, feedback: 'rejected', aspects: ['cure_slow', 'cure_slow', 'adhesion_weak'], note: '도포 후 2시간이 지나도 끈적임' });
    expect(r.projectId).toBe('gm_prj_02');
    ds = await h.ds();
    expect(ds.samples[sampleId].aspects).toEqual(['cure_slow', 'adhesion_weak']); // duplicates removed
    const task = Object.values(ds.tasks).find((t) => t.refType === 'project' && t.refId === 'gm_prj_02' && t.status === 'open');
    expect(task?.assigneeRole).toBe('researcher');
    expect(task?.assigneeId).toBe('gm_u_res');
    expect(task?.title).toContain('표면 경화시간 단축');
    expect(ds.proofEvents.some((e) => e.eventType === 'project.customerFeedback' && e.entityId === 'gm_prj_02' && /부적합/.test(e.result ?? ''))).toBe(true);
    // the newest evaluation is first: cure time + adhesion join heat transfer + viscosity
    expect(projectFeedbackFocus(ds, 'gm_prj_02').map((f) => f.property)).toEqual(['tackFreeMin', 'adhesionMPa', 'thermalCondW', 'viscosityPas']);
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
    // the newest word wins on a property: 'sags' (thicker) overrides the earlier 'hard to apply' (thinner)
    expect(projectFeedbackFocus(ds, 'gm_prj_02').find((f) => f.property === 'viscosityPas')?.need).toBe('higher');
  });
});
