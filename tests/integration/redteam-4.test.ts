import { describe, expect, it } from 'vitest';
import { seedTypeA } from '@/seed/typeA';
import { seedTypeB } from '@/seed/typeB';
import { projectDataSet } from '@/domain/permissions';
import { workOrderActual } from '@/domain/engines/variance';
import { sniffAttachment } from '@/domain/attachments';
import { recommendationEffect } from '@/domain/coachEffect';
import { attachmentCounts } from '@/domain/attachments';
import { unreturnedFor } from '@/domain/claims';
import type { DataSet, Recommendation } from '@/domain/types';
import { Harness, actorFor } from './helpers';
import { LOT_A, NOW as CLAIM_NOW, PID, fixture } from './redteam-claims2.test';

/** Round 6 re-review of the RT-H / RT-I fixes (independent review; findings P1-1, P2-1, P2-2, P2-4, P2-5, P2-8). */
const NOW = '2026-12-15T01:00:00.000Z';

describe('round 6 re-review regressions', () => {
  it('P1-1: roles without cost access get no step costs, also not from the per-record snapshot', () => {
    for (const [ds, prodId] of [[seedTypeA(NOW), 'gm_u_prod'], [seedTypeB(NOW), 'sme_u_prod']] as const) {
      expect(Object.values(ds.stepRecords).some((r) => (r.stepCostPerUnit ?? 0) > 0 || (r.stepSetupCost ?? 0) > 0)).toBe(true);
      for (const id of [prodId, Object.values(ds.members).find((m) => m.role === 'quality')!.id, Object.values(ds.members).find((m) => m.role === 'purchasing')!.id]) {
        const out = projectDataSet(ds, actorFor(ds, id), NOW);
        expect(Object.values(out.stepRecords).every((r) => !r.stepCostPerUnit && !r.stepSetupCost), id).toBe(true);
        const wo = Object.values(out.workOrders).find((w) => w.status === 'completed')!;
        expect(workOrderActual(out, wo).conversion, id).toBe(0);
      }
      // owner keeps them
      const owner = projectDataSet(ds, actorFor(ds, Object.values(ds.members).find((m) => m.role === 'owner')!.id), NOW);
      expect(Object.values(owner.stepRecords).some((r) => (r.stepCostPerUnit ?? 0) > 0)).toBe(true);
    }
  });

  it('P2-2: a record keeps the step kind it was made with — a layout change does not make a packing record "correctable"', async () => {
    const seed = seedTypeB(NOW);
    const packing = Object.values(seed.stepRecords).find((r) => r.stepKind === 'packing' && !r.correctedById)!;
    expect(packing).toBeTruthy();
    // the layout now calls that step a processing step (allowed while no work order runs)
    const changed: DataSet = { ...seed, settings: { ...seed.settings, processSteps: seed.settings.processSteps.map((s) => (s.id === packing.stepId ? { ...s, kind: 'process' as const } : s)) } };
    const h = new Harness('demo-sme', [changed], NOW);
    expect((await h.fail('sme_u_mgr', 'workOrder.correctStep', { stepRecordId: packing.id, goodQty: Math.max(0, packing.goodQty - 1), reason: '포장 수량 정정 시도' })).code).toBe('NOT_CORRECTABLE');
  });

  it('P2-1: internal staff files neither reveal themselves to the customer (no "same file") nor count toward its limit', async () => {
    const h = new Harness('demo-sme', [seedTypeB(NOW)], NOW);
    const requestId = (await h.ok<{ requestId: string }>('sme_cu_c03', 'request.submit', { type: 'inquiry', message: '도면 검토 문의' })).requestId;
    const f = (n: number, sha = String(n).padStart(64, 'b')) => ({ requestId, fileId: `f_${String(n).padStart(32, '0')}`, name: `파일-${n}.pdf`, mime: 'application/pdf', size: 1000 + n, sha256: sha, kind: 'spec' });
    for (let i = 1; i <= 5; i++) await h.ok('sme_u_sales', 'request.attach', f(i)); // 5 internal staff files
    // the customer can still attach (its view has 0 files) — and the same bytes as an internal file are not refused
    await h.ok('sme_cu_c03', 'request.attach', f(6, String(1).padStart(64, 'b')));
    const ds = await h.ds();
    expect(projectDataSet(ds, actorFor(ds, 'sme_cu_c03'), NOW).requests[requestId].attachments.map((a) => a.name)).toEqual(['파일-6.pdf']);
    // staff count everything: the request is full for them
    expect((await h.fail('sme_u_sales', 'request.attach', f(7))).code).toBe('LIMIT');
    // (RT-K) the limit is per audience: 5 internal files do not block a file shared with the customer
    await h.ok('sme_u_sales', 'request.attach', { ...f(8), shared: true });
    const after = await h.ds();
    expect(attachmentCounts(after.requests[requestId].attachments)).toEqual({ visible: 2, internal: 5 });
  });

  it('RT-K: a short-delivery claim with extras sent back closes without the "rest not coming back" step (screen = command)', async () => {
    const h = new Harness('demo-sme', [fixture()], CLAIM_NOW);
    const q = (await h.ok<{ claimId: string }>('sme_cu_c04', 'claim.create', { shipmentId: 'zz_sh', productId: PID, lotNo: LOT_A, qty: 4, reason: 'quantity', description: '수량 확인 부탁드립니다' })).claimId;
    await h.ok('sme_u_qc', 'claim.start', { claimId: q, lotHold: false });
    await h.ok('sme_u_prod', 'claim.receiveReturn', { claimId: q, qty: 1 });
    const c = (await h.ds()).claims[q];
    expect(unreturnedFor(c)).toBe(0); // the screen asks for the confirmation only when this is > 0
    await h.ok('sme_u_qc', 'claim.close', { claimId: q, cause: 'not_found', finding: '출하 수량 확인 결과 정상', customerMessage: '수량을 다시 확인했습니다.', restockQty: 1, scrapQty: 0, remedy: 'none' });
    expect((await h.ds()).claims[q].unreturnedQty).toBe(0);
    expect(unreturnedFor({ reason: 'appearance', qty: 4, returnedQty: 1 })).toBe(3);
  });

  it('P2-4: a claim closed with nothing returned records the units not sent back; a short delivery has none', async () => {
    const h = new Harness('demo-sme', [fixture()], CLAIM_NOW);
    const create = async (reason: string) => (await h.ok<{ claimId: string }>('sme_cu_c04', 'claim.create', { shipmentId: 'zz_sh', productId: PID, lotNo: LOT_A, qty: 4, reason, description: '확인 부탁드립니다(재검토 회귀)' })).claimId;
    const close = (claimId: string) => ({ claimId, cause: 'not_found', finding: '보관 시료 이상 없음', customerMessage: '이상이 없었습니다.', restockQty: 0, scrapQty: 0, remedy: 'none' });
    const a = await create('appearance');
    await h.ok('sme_u_qc', 'claim.start', { claimId: a, lotHold: false });
    await h.ok('sme_u_qc', 'claim.close', close(a)); // nothing came back: no confirmation needed, but the record says so
    expect((await h.ds()).claims[a].unreturnedQty).toBe(4);
    const q = await create('quantity');
    await h.ok('sme_u_qc', 'claim.start', { claimId: q, lotHold: false });
    await h.ok('sme_u_qc', 'claim.close', close(q));
    expect((await h.ds()).claims[q].unreturnedQty).toBe(0);
  });

  it('P2-5: R11/R12 drawings (AC1009) are accepted as DWG; unknown codes are not', () => {
    const b = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)).concat(new Array(20).fill(0)));
    expect(sniffAttachment(b('AC1009'))).toBe('image/vnd.dwg');
    expect(sniffAttachment(b('AC1015'))).toBe('image/vnd.dwg');
    expect(sniffAttachment(b('AC1010'))).toBeNull();
  });

  it('P2-8: a customer follow-up is a two-window count comparison (it keeps its 7/14-day window)', () => {
    const ds = seedTypeB('2026-12-29T06:00:00.000Z');
    const cust = Object.values(ds.customers)[0];
    const rec = { id: 'r_t', tenantId: 'demo-sme', version: 1, createdAt: NOW, updatedAt: NOW, createdBy: 'x', updatedBy: 'x', key: 'k', type: 'customer_followup', title: 't', reason: '', expectedEffect: '', method: 'RULE', inputs: {}, role: 'sales', route: '/ax', subjectType: 'customer', subjectId: cust.id, priority: 1, status: 'adopted', exposedAt: NOW, adoptedAt: '2026-12-01T06:00:00.000Z', executedAt: null, resultAt: null, actionRef: null, dismissReason: null, resultNote: '' } as unknown as Recommendation;
    expect(recommendationEffect(ds, rec, '2026-12-29T06:00:00.000Z', 7).days).toBe(7);
    expect(recommendationEffect(ds, rec, '2026-12-29T06:00:00.000Z', 14).days).toBe(14);
  });
});
