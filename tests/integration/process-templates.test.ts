import { describe, expect, it } from 'vitest';
import { seedTypeB } from '@/seed/typeB';
import { Harness } from './helpers';
import { buildSchedule, executableSteps } from '@/domain/engines/scheduling';
import { conditionFocus, defectByProduct } from '@/domain/engines/quality';
import { workOrderActual } from '@/domain/engines/variance';
import { PROCESS_TEMPLATES } from '@/config/processTemplates';
import { costBreakdown } from '@/domain/engines/costing';
import type { DataSet } from '@/domain/types';

const NOW = '2026-11-30T01:00:00.000Z';
const assembly = PROCESS_TEMPLATES.find((t) => t.id === 'assembly')!;

/** a seed without running work orders, so the process structure may change */
function idleSeed(): DataSet {
  const ds = seedTypeB(NOW);
  for (const w of Object.values(ds.workOrders)) if (['released', 'in_progress', 'qc_hold'].includes(w.status)) w.status = 'completed';
  return ds;
}

describe('B-12 industry process templates (assembly / machining / injection)', () => {
  it('every template passes the same validation as a manual edit', async () => {
    for (const t of PROCESS_TEMPLATES) {
      const h = new Harness('demo-sme', [idleSeed()], NOW);
      await h.ok('sme_u_owner', 'settings.updateProcessSteps', { steps: t.steps(1) });
      expect(executableSteps(await h.ds()).map((s) => s.kind)[0]).toBe('material_issue');
    }
  });

  it('a different layout is refused while work orders run (existing data is never re-routed)', async () => {
    const h = new Harness('demo-sme', [seedTypeB(NOW)], NOW);
    expect((await h.fail('sme_u_owner', 'settings.updateProcessSteps', { steps: assembly.steps(1) })).code).toBe('PROCESS_IN_USE');
  });

  it('after switching to assembly, a work order runs kit → sub → final → test → QC → pack with torque/leak conditions', async () => {
    const h = new Harness('demo-sme', [idleSeed()], NOW);
    const before = await h.ds();
    const costBefore = costBreakdown(before, 'sme_pr110', 1000).unitConversion;
    await h.ok('sme_u_owner', 'settings.updateProcessSteps', { steps: assembly.steps(1) });
    let ds = await h.ds();
    expect(executableSteps(ds).map((s) => s.id)).toEqual(['kit', 'sub', 'final', 'test', 'qc', 'pack']);
    // costing and scheduling read the new layout at once
    expect(costBreakdown(ds, 'sme_pr110', 1000).unitConversion).not.toBe(costBefore);
    const order = Object.values(ds.orders).find((o) => o.status === 'confirmed' && o.lines.some((l) => l.productId === 'sme_pr110'))
      ?? Object.values(ds.orders).find((o) => o.status === 'confirmed')!;
    const productId = order.lines[0].productId;
    const { workOrderId } = await h.ok<{ workOrderId: string }>('sme_u_prod', 'workOrder.create', { productId, orderIds: [order.id] });
    ds = await h.ds();
    expect(buildSchedule(ds, NOW).workOrders.find((w) => w.workOrderId === workOrderId)?.steps.map((s) => s.stepId)).toEqual(['kit', 'sub', 'final', 'test', 'qc', 'pack']);
    await h.ok('sme_u_prod', 'workOrder.release', { workOrderId });
    const qty = (await h.ds()).workOrders[workOrderId].qty;
    await h.ok('sme_u_prod', 'workOrder.recordStep', { workOrderId, stepId: 'kit', goodQty: qty, defectQty: 0 });
    // a torque outside the plausible range is a typo, not data
    expect((await h.fail('sme_u_prod', 'workOrder.recordStep', { workOrderId, stepId: 'sub', goodQty: qty, defectQty: 0, conditions: { torqueNm: 9999 } })).code).toBe('OUT_OF_RANGE');
    await h.ok('sme_u_prod', 'workOrder.recordStep', { workOrderId, stepId: 'sub', goodQty: qty, defectQty: 0, conditions: { torqueNm: 12.5 } });
    await h.ok('sme_u_prod', 'workOrder.recordStep', { workOrderId, stepId: 'final', goodQty: qty - 2, defectQty: 2, defectCause: '체결 불량', conditions: { torqueNm: 18 } });
    await h.ok('sme_u_prod', 'workOrder.recordStep', { workOrderId, stepId: 'test', goodQty: qty - 2, defectQty: 0, conditions: { leakKPa: 300 } });
    ds = await h.ds();
    expect(ds.workOrders[workOrderId].status).toBe('qc_hold');
    const rec = Object.values(ds.stepRecords).find((r) => r.workOrderId === workOrderId && r.stepId === 'sub')!;
    expect(rec.conditions).toEqual({ torqueNm: 12.5 });
    expect(rec.stepName).toBe('부분 조립');
  });

  it('quality analysis follows the recorded condition of the layout (no hard-wired temperature)', () => {
    const ds = idleSeed();
    ds.settings.processSteps = PROCESS_TEMPLATES.find((t) => t.id === 'machining')!.steps(1);
    expect(conditionFocus(ds)).toBeNull(); // nothing recorded yet → no chart, no signal
    const base = Object.values(ds.stepRecords)[0];
    const rpm = [800, 1200, 1500, 2200, 2400, 3100];
    rpm.forEach((v, i) => { ds.stepRecords[`x${i}`] = { ...base, id: `x${i}`, workOrderId: `wo${i}`, stepId: 'cnc', stepName: 'CNC 가공', conditions: { spindleRpm: v }, goodQty: 100, defectQty: i, correctedById: null }; });
    const f = conditionFocus(ds)!;
    expect(f).toMatchObject({ stepId: 'cnc', key: 'spindleRpm', label: '스핀들 회전수', unit: 'rpm' });
    expect(f.cv.bins[0].min).toBeLessThanOrEqual(800);
    expect(f.cv.bins[f.cv.bins.length - 1].max).toBeGreaterThanOrEqual(3100);
    // the default sealant layout still uses the fixed 20~40 °C bands
    expect(conditionFocus(seedTypeB(NOW))?.cv.bins.map((b) => b.label)).toEqual(['20~25', '25~30', '30~35', '35~40']);
  });
});

describe('3rd red team P2: a new layout never restates history', () => {
  it('a finished order keeps its recorded conversion cost and its past defect rows after switching templates', async () => {
    const machining = PROCESS_TEMPLATES.find((t) => t.id === 'machining')!;
    const h = new Harness('demo-sme', [idleSeed()], NOW);
    const before = await h.ds();
    const done = Object.values(before.workOrders).find((w) => w.status === 'completed' && Object.values(before.stepRecords).some((r) => r.workOrderId === w.id))!;
    const costBefore = workOrderActual(before, done).conversion;
    const rowsBefore = defectByProduct(before, '2026-09-01', '2026-11-30').length;
    expect(costBefore).toBeGreaterThan(0);
    expect(rowsBefore).toBeGreaterThan(0);
    await h.ok('sme_u_owner', 'settings.updateProcessSteps', { steps: machining.steps(1) });
    const after = await h.ds();
    expect(workOrderActual(after, after.workOrders[done.id]).conversion).toBe(costBefore);
    expect(defectByProduct(after, '2026-09-01', '2026-11-30').length).toBe(rowsBefore);
  });
});
