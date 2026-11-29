import type { ProcessStepConfig, Recommendation, TenantSettings } from '@/domain/types';
import { DomainError } from '@/domain/money';
import { addWorkDays } from '@/domain/calendar';
import { assertCanRun } from '@/domain/permissions';
import { assertTransition } from '@/domain/stateMachines';
import { coachCandidates, progressOf } from '@/domain/coach';
import { reorderSuggestions } from '@/domain/engines/inventory';
import { computeKpi, KPI_CONTRACTS } from '@/domain/kpi';
import { EXECUTABLE_KINDS } from '@/domain/engines/scheduling';
import { arr, int, num, obj, oneOf, str } from '../validate';
import type { Handler } from './sales';

const MATERIAL_CATEGORIES = ['polymer', 'plasticizer', 'filler_reinforcing', 'filler_extending', 'filler_thermal', 'crosslinker', 'catalyst', 'adhesion_promoter', 'pigment', 'additive', 'packaging'] as const;

export const systemHandlers: Record<string, Handler> = {
  'task.complete': (tx, p) => {
    const t = tx.get('tasks', str(p.taskId, '업무'), '업무');
    assertTransition('task', t.status, 'done');
    // approvals are closed by the approval itself; other tasks by their role (or owner/manager)
    if (t.kind === 'approval') throw new DomainError('FORBIDDEN', '승인 업무는 승인·반려로만 처리됩니다.');
    if (!['owner', 'manager'].includes(tx.actor.role) && t.assigneeRole !== tx.actor.role && t.assigneeId !== tx.actor.userId) throw new DomainError('FORBIDDEN', '담당 역할의 업무만 완료 처리할 수 있습니다.');
    tx.update('tasks', t.id, { status: 'done', completedAt: tx.now }, '업무 완료');
    return { ok: true };
  },

  /**
   * Persist today's coach candidates (as 'exposed') and advance adopted recommendations
   * ONLY when real records prove execution/result (progressOf).
   */
  'recommendation.refresh': (tx) => {
    const ds = tx.view();
    const existing = new Map(tx.all('recommendations').map((r) => [r.key, r]));
    let created = 0;
    for (const c of coachCandidates(ds, tx.now)) {
      if (existing.has(c.key)) continue;
      tx.insert('recommendations', { key: c.key, type: c.type, title: c.title, reason: c.reason, expectedEffect: c.expectedEffect, method: c.method, inputs: c.inputs, role: c.role, route: c.route, subjectType: c.subjectType, subjectId: c.subjectId, priority: c.priority, status: 'exposed', exposedAt: tx.now, adoptedAt: null, executedAt: null, resultAt: null, actionRef: null, dismissReason: null, resultNote: '' }, 'AX 추천 노출');
      created++;
    }
    let advanced = 0;
    for (const r of tx.all('recommendations')) {
      if (r.status !== 'adopted' && r.status !== 'executed') continue;
      const prog = progressOf(tx.view(), r);
      if (r.status === 'adopted' && prog.executed) {
        tx.update('recommendations', r.id, { status: 'executed', executedAt: tx.now, resultNote: prog.evidence }, '추천 실행 확인(실제 기록)');
        tx.event({ eventType: 'recommendation.executed', entityType: 'recommendation', entityId: r.id, recommendationId: r.id, decision: r.title, decisionMethod: r.method, why: r.reason, result: prog.evidence });
        advanced++;
      }
      const cur = tx.get('recommendations', r.id);
      if (cur.status === 'executed' && prog.resultReady) {
        tx.update('recommendations', r.id, { status: 'result_recorded', resultAt: tx.now, resultNote: prog.evidence }, '추천 결과 확인');
        tx.event({ eventType: 'recommendation.result', entityType: 'recommendation', entityId: r.id, recommendationId: r.id, result: prog.evidence });
        advanced++;
      }
    }
    return { created, advanced };
  },

  'recommendation.adopt': (tx, p) => {
    const r = tx.get('recommendations', str(p.recommendationId, '추천'), 'AX 추천');
    assertTransition('recommendation', r.status, 'adopted');
    let actionRef: Recommendation['actionRef'] = null;
    // adopting a recommendation never grants more than the underlying command would
    if (r.role !== tx.actor.role && !['owner', 'manager'].includes(tx.actor.role)) throw new DomainError('FORBIDDEN', '다른 역할에 배정된 추천은 채택할 수 없습니다.');
    if (r.type === 'reorder') {
      assertCanRun(tx.actor, 'purchase.create');
      const s = reorderSuggestions(tx.view(), tx.now).find((x) => x.materialId === r.subjectId);
      const m = tx.get('materials', r.subjectId);
      const po = tx.insert('purchaseOrders', { code: tx.nextCode('PO'), materialId: m.id, qty: s?.suggestedQty ?? m.orderMultiple, unitPrice: m.price, supplier: m.supplier, status: 'draft', expectedDate: addWorkDays(tx.today, m.leadTimeDays, tx.ds.settings.workDays), recommendationId: r.id, orderedAt: null, receivedAt: null, receivedLotNo: null }, 'AX 추천으로 발주 초안 생성');
      actionRef = { type: 'purchaseOrder', id: po.id };
    }
    tx.update('recommendations', r.id, { status: 'adopted', adoptedAt: tx.now, actionRef }, 'AX 추천 채택');
    tx.event({ eventType: 'recommendation.adopted', entityType: 'recommendation', entityId: r.id, recommendationId: r.id, decision: r.title, decisionMethod: r.method, why: r.reason, humanApproval: `${tx.actor.name} 채택` });
    return { actionRef };
  },

  'recommendation.dismiss': (tx, p) => {
    const r = tx.get('recommendations', str(p.recommendationId, '추천'), 'AX 추천');
    assertTransition('recommendation', r.status, 'dismissed');
    const reason = str(p.reason, '무시 사유', { min: 2, max: 200 });
    tx.update('recommendations', r.id, { status: 'dismissed', dismissReason: reason }, 'AX 추천 무시');
    tx.event({ eventType: 'recommendation.dismissed', entityType: 'recommendation', entityId: r.id, recommendationId: r.id, why: reason });
    return { ok: true };
  },

  'recommendation.defer': (tx, p) => {
    const r = tx.get('recommendations', str(p.recommendationId, '추천'), 'AX 추천');
    assertTransition('recommendation', r.status, 'deferred');
    tx.update('recommendations', r.id, { status: 'deferred' }, 'AX 추천 보류');
    return { ok: true };
  },

  'evidence.verify': (tx, p) => {
    const id = str(p.proofEventId, '증거');
    const ev = tx.ds.proofEvents.find((e) => e.id === id);
    if (!ev) throw new DomainError('NOT_FOUND', '증거 기록을 찾을 수 없습니다.');
    if (ev.source !== 'live') throw new DomainError('NOT_LIVE', '시연·테스트 기록은 실운영 증거로 검증할 수 없습니다.');
    if (ev.verifiedAt) throw new DomainError('ALREADY_VERIFIED', '이미 검증된 기록입니다.');
    tx.verifyEvent(id);
    return { ok: true };
  },

  'settings.update': (tx, p) => {
    const patch = obj(p.patch, '설정');
    const s = tx.ds.settings;
    const next: Partial<TenantSettings> = {};
    const bp = (k: keyof TenantSettings, label: string) => {
      if (patch[k] !== undefined) (next as Record<string, unknown>)[k] = int(patch[k], label, { min: 0, max: 9000 });
    };
    bp('minMarginBp', '최소 마진');
    bp('targetMarginBp', '목표 마진');
    bp('defaultScrapRateBp', '기본 불량 여유율');
    if (patch.reworkCostPerUnit !== undefined) next.reworkCostPerUnit = int(patch.reworkCostPerUnit, '재작업 단가', { min: 0, max: 1_000_000 });
    if (patch.quoteValidityDays !== undefined) next.quoteValidityDays = int(patch.quoteValidityDays, '견적 유효기간', { min: 1, max: 180 });
    if (patch.requestSlaHours !== undefined) next.requestSlaHours = int(patch.requestSlaHours, '응답 기준시간', { min: 1, max: 720 });
    if (patch.agedStockDays !== undefined) next.agedStockDays = int(patch.agedStockDays, '장기재고 기준', { min: 7, max: 3650 });
    if (patch.dormantCustomerDays !== undefined) next.dormantCustomerDays = int(patch.dormantCustomerDays, '장기 미주문 기준', { min: 7, max: 3650 });
    if (patch.axOwnerName !== undefined) next.axOwnerName = str(patch.axOwnerName, 'AX 책임자', { max: 40 });
    if ((next.minMarginBp ?? s.minMarginBp) > (next.targetMarginBp ?? s.targetMarginBp)) throw new DomainError('OUT_OF_RANGE', '최소 마진은 목표 마진보다 클 수 없습니다.');
    tx.patchSettings(next);
    tx.event({ eventType: 'settings.updated', entityType: 'settings', entityId: tx.ds.meta.tenantId, result: Object.keys(next).join(', ') });
    return { patch: next };
  },

  'settings.updateProcessSteps': (tx, p) => {
    const raw = arr<Record<string, unknown>>(p.steps, '공정', { min: 3, max: 15 });
    const ids = new Set<string>();
    const steps: ProcessStepConfig[] = raw.map((r, i) => {
      const id = str(r.id, `공정 ${i + 1} ID`, { max: 30 }).replace(/[^a-z0-9_-]/gi, '');
      if (!id || ids.has(id)) throw new DomainError('DUPLICATE', '공정 ID가 중복되었습니다.');
      ids.add(id);
      return {
        id,
        name: str(r.name, `공정 ${i + 1} 이름`, { min: 1, max: 30 }),
        kind: oneOf(r.kind, '공정 유형', ['receiving', 'material_issue', 'process', 'inspection', 'packing', 'shipping'] as const),
        capacityPerDay: int(r.capacityPerDay ?? 0, '일 처리능력', { min: 0, max: 10_000_000 }),
        costPerUnit: int(r.costPerUnit ?? 0, '단위 가공비', { min: 0, max: 1_000_000 }),
        setupCost: int(r.setupCost ?? 0, '셋업비', { min: 0, max: 100_000_000 }),
        conditionKeys: Array.isArray(r.conditionKeys) ? (r.conditionKeys as string[]).filter((k) => typeof k === 'string').slice(0, 6) : [],
        enabled: r.enabled !== false,
      };
    });
    const exec = steps.filter((s) => s.enabled && EXECUTABLE_KINDS.includes(s.kind));
    const kinds = exec.map((s) => s.kind);
    if (kinds[0] !== 'material_issue') throw new DomainError('INVALID_PROCESS', '첫 작업 공정은 계량·자재 투입이어야 합니다.');
    if (kinds[kinds.length - 1] !== 'packing') throw new DomainError('INVALID_PROCESS', '마지막 작업 공정은 포장이어야 합니다.');
    if (kinds.filter((k) => k === 'inspection').length !== 1) throw new DomainError('INVALID_PROCESS', '품질검사 공정은 정확히 1개여야 합니다.');
    if (!kinds.includes('process')) throw new DomainError('INVALID_PROCESS', '가공 공정이 1개 이상 필요합니다.');
    // structure = order of ids AND their kinds (swapping a kind under the same id breaks running WOs)
    const before = tx.ds.settings.processSteps.filter((s) => s.enabled && EXECUTABLE_KINDS.includes(s.kind)).map((s) => `${s.id}:${s.kind}`).join('>');
    const after = exec.map((s) => `${s.id}:${s.kind}`).join('>');
    if (before !== after && tx.all('workOrders').some((w) => ['released', 'in_progress', 'qc_hold'].includes(w.status))) {
      throw new DomainError('PROCESS_IN_USE', '진행 중인 작업지시가 있어 공정 순서·구성을 바꿀 수 없습니다. 이름·능력·비용만 수정할 수 있습니다.');
    }
    tx.patchSettings({ processSteps: steps });
    tx.event({ eventType: 'settings.processUpdated', entityType: 'settings', entityId: tx.ds.meta.tenantId, result: after });
    return { ok: true };
  },

  'settings.lockBaseline': (tx, p) => {
    const key = str(p.kpiKey, 'KPI');
    if (!KPI_CONTRACTS.some((k) => k.key === key && k.type === tx.ds.meta.type)) throw new DomainError('NOT_FOUND', '이 기업 유형의 KPI가 아닙니다.');
    const method = str(p.method, '측정 방법', { min: 4, max: 300 });
    const contract = KPI_CONTRACTS.find((k) => k.key === key)!;
    // a LOCKED baseline is immutable: re-locking would let anyone move the goalposts
    if (tx.ds.settings.baselines[key]?.status === 'LOCKED') throw new DomainError('BASELINE_LOCKED', '이미 잠긴 Baseline은 변경할 수 없습니다. 변경이 필요하면 새 KPI 기간으로 관리해 주세요.');
    let value: number;
    let sampleSize: number;
    if (p.value !== undefined && p.value !== '') {
      value = num(p.value, 'Baseline 값');
      sampleSize = int(p.sampleSize, '표본 수', { min: contract.minSample, max: 1_000_000 });
    } else {
      const k = computeKpi(tx.view(), key, tx.now);
      if (k.value === null || !k.sufficient) throw new DomainError('INSUFFICIENT_SAMPLE', '현재 기록의 표본이 부족해 Baseline으로 잠글 수 없습니다.');
      if (k.dataNature !== 'live') throw new DomainError('NOT_LIVE', '시연 데이터는 Baseline으로 잠글 수 없습니다. 도입 전 실측값을 직접 입력해 주세요.');
      value = k.value;
      sampleSize = k.n;
    }
    const baselines = { ...tx.ds.settings.baselines, [key]: { status: 'LOCKED' as const, value, lockedAt: tx.now, sampleSize, method } };
    tx.patchSettings({ baselines });
    tx.event({ eventType: 'baseline.locked', entityType: 'settings', entityId: key, humanApproval: `${tx.actor.name} 잠금`, result: `${value} (n=${sampleSize})` });
    return { ok: true };
  },

  /** Bulk import of master data with all-or-nothing validation and a row-level report. */
  'import.records': (tx, p) => {
    const collection = oneOf(p.collection, '가져올 데이터', ['customers', 'materials'] as const);
    const rows = arr<Record<string, unknown>>(p.rows, '행', { min: 1, max: 2000 });
    const errors: { row: number; message: string }[] = [];
    const seen = new Set<string>();
    const existingNames = new Set(tx.all(collection).map((r) => ('name' in r ? (r as { name: string }).name : '')));
    const existingCodes = new Set(tx.all(collection).map((r) => ('code' in r ? (r as { code: string }).code : '')));
    const valid: Record<string, unknown>[] = [];
    rows.forEach((r, i) => {
      try {
        const name = str(r.name, '이름', { min: 1, max: 80 });
        const key = collection === 'materials' ? str(r.code, '코드', { min: 1, max: 20 }) : name;
        if (seen.has(key)) throw new DomainError('DUPLICATE', '파일 안에서 중복되었습니다.');
        if (collection === 'materials' ? existingCodes.has(key) : existingNames.has(key)) throw new DomainError('DUPLICATE', '이미 등록된 항목입니다.');
        seen.add(key);
        if (collection === 'materials') {
          int(r.price, '단가', { min: 0, max: 100_000_000 });
          oneOf(r.unit ?? 'kg', '단위', ['kg', 'ea'] as const);
        }
        valid.push(r);
      } catch (e) {
        errors.push({ row: i + 1, message: e instanceof Error ? e.message : String(e) });
      }
    });
    if (errors.length) throw new DomainError('IMPORT_INVALID', `${errors.length}개 행에 오류가 있어 아무것도 저장하지 않았습니다.`, { errors: errors.slice(0, 50), total: rows.length });
    for (const r of valid) {
      if (collection === 'customers') {
        tx.insert('customers', { code: tx.nextCode('CUS'), name: String(r.name).trim(), segment: String(r.segment ?? '미분류').slice(0, 40), region: String(r.region ?? '').slice(0, 40), grade: (['A', 'B', 'C'].includes(String(r.grade)) ? r.grade : 'B') as 'A' | 'B' | 'C', contactName: String(r.contactName ?? '').slice(0, 40), contactPhone: String(r.contactPhone ?? '').slice(0, 40), paymentTermsDays: Number(r.paymentTermsDays) > 0 ? Math.min(365, Math.round(Number(r.paymentTermsDays))) : 30, salesRepId: null, internalNote: '' }, '가져오기');
      } else {
        tx.insert('materials', { code: String(r.code).trim(), name: String(r.name).trim(), category: (MATERIAL_CATEGORIES as readonly string[]).includes(String(r.category)) ? (r.category as (typeof MATERIAL_CATEGORIES)[number]) : r.unit === 'ea' ? 'packaging' : 'additive', unit: r.unit === 'ea' ? 'ea' : 'kg', price: Math.round(Number(r.price)), safetyStock: Math.max(0, Math.round(Number(r.safetyStock ?? 0)) || 0), leadTimeDays: Math.max(0, Math.round(Number(r.leadTimeDays ?? 7)) || 7), orderMultiple: Math.max(1, Math.round(Number(r.orderMultiple ?? 1)) || 1), supplier: String(r.supplier ?? '').slice(0, 60), approvedForFormulation: false, substitutionGroup: null, tags: [], shelfLifeDays: null, datasheet: {} }, '가져오기');
      }
    }
    tx.event({ eventType: 'import.completed', entityType: collection, entityId: tx.cmd.commandId, result: `${valid.length}건 가져오기` });
    return { imported: valid.length };
  },
};
