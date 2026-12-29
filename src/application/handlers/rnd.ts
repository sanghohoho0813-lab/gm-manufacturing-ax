import type { FormulationLine, PropertyKey, Product, Sample } from '@/domain/types';
import { DomainError } from '@/domain/money';
import { assertTransition } from '@/domain/stateMachines';
import { validateFormulationLines } from '@/domain/engines/costing';
import { PROPERTY_KEYS, approvalReadiness, effectiveExcludedTags, evaluateExperiment, ruleViolations, verifiedProperties } from '@/domain/engines/formulation';
import type { Tx } from '../tx';
import { arr, date, int, num, obj, oneOf, str } from '../validate';
import type { Handler } from './sales';
import { SAMPLE_ASPECTS, SAMPLE_ASPECT_KEYS, contradictoryAspects, sampleProjectId } from '@/domain/sampleFeedback';
import { CONSENT_METHODS, CONSENT_METHOD_LABEL } from '@/domain/shipping';

function requireRnd(tx: Tx) {
  if (tx.ds.meta.type !== 'materials_rnd') throw new DomainError('MODULE_DISABLED', '이 기업 유형에서는 연구개발 모듈을 사용하지 않습니다.');
}

function targetsFor(tx: Tx, projectId: string | null, formulationId: string) {
  if (projectId) {
    const prj = tx.get('projects', projectId, '과제');
    return { targets: prj.targets, excluded: effectiveExcludedTags({ application: prj.application, targets: prj.targets, targetCostPerKg: prj.targetCostPerKg, excludedTags: prj.excludedTags }) };
  }
  const f = tx.get('formulations', formulationId);
  const product = f.productId ? tx.find('products', f.productId) : null;
  const targets: Partial<Record<PropertyKey, { min?: number; max?: number }>> = {};
  for (const [k, r] of Object.entries(product?.spec ?? {})) targets[k as PropertyKey] = { min: r?.min, max: r?.max };
  return { targets, excluded: [] as string[] };
}

function parseLines(raw: unknown): FormulationLine[] {
  return arr<Record<string, unknown>>(raw, '배합 구성', { min: 1, max: 30 }).map((l, i) => ({ materialId: str(l.materialId, `원료 ${i + 1}`), bp: int(l.bp, '배합 비율', { min: 1, max: 10000 }) }));
}

export const rndHandlers: Record<string, Handler> = {
  'project.create': (tx, p) => {
    requireRnd(tx);
    const requestId = typeof p.requestId === 'string' && p.requestId ? p.requestId : null;
    const req = requestId ? tx.get('requests', requestId, '개발 요청') : null;
    if (req && req.type !== 'development') throw new DomainError('INVALID_INPUT', '개발 요청만 과제로 전환할 수 있습니다.');
    if (req?.linkedProjectId) throw new DomainError('ALREADY_EXISTS', '이미 과제가 생성된 요청입니다.');
    if (req && ['closed', 'rejected', 'cancelled'].includes(req.status)) throw new DomainError('INVALID_TRANSITION', '취소·반려·종결된 요청으로는 과제를 만들 수 없습니다.');
    const targetsRaw = req?.requirement?.targets ?? (p.targets as Record<string, unknown>);
    const targets: Partial<Record<PropertyKey, { min?: number; max?: number }>> = {};
    for (const [k, v] of Object.entries(obj(targetsRaw ?? {}, '목표 물성'))) {
      if (!PROPERTY_KEYS.includes(k as PropertyKey)) continue;
      const r = obj(v, k);
      targets[k as PropertyKey] = { min: r.min === undefined || r.min === null ? undefined : num(r.min, k), max: r.max === undefined || r.max === null ? undefined : num(r.max, k) };
    }
    if (!Object.keys(targets).length) throw new DomainError('REQUIRED', '목표 물성을 하나 이상 입력해 주세요.');
    const baseFormulationId = typeof p.baseFormulationId === 'string' && p.baseFormulationId ? p.baseFormulationId : null;
    if (baseFormulationId) {
      const base = tx.get('formulations', baseFormulationId, '기준 배합');
      if (base.status !== 'approved') throw new DomainError('INVALID_INPUT', '기준 배합은 승인된 배합이어야 합니다.');
    }
    const prj = tx.insert('projects', {
      code: tx.nextCode('PRJ'),
      title: str(p.title ?? req?.title, '과제명', { min: 2, max: 120 }),
      customerId: req?.customerId ?? null,
      requestId,
      application: str(p.application ?? req?.requirement?.application, '용도', { max: 40 }),
      targets,
      targetCostPerKg: p.targetCostPerKg ? int(p.targetCostPerKg, '목표 원가', { min: 1, max: 10_000_000 }) : null,
      excludedTags: req?.requirement?.excludedTags ?? (Array.isArray(p.excludedTags) ? (p.excludedTags as string[]).slice(0, 10) : []),
      baseFormulationId,
      leadResearcherId: tx.actor.userId,
      status: 'design',
      dueDate: date(p.dueDate ?? req?.requestedDueDate ?? null, '목표일', { optional: true }),
      transferredProductId: null,
      note: str(p.note, '메모', { optional: true, max: 500 }),
    }, '개발 과제 생성');
    if (req) {
      if (req.status === 'submitted') tx.update('requests', req.id, { status: 'received', receivedAt: tx.now, assigneeId: tx.actor.userId });
      tx.update('requests', req.id, { status: 'in_progress', linkedProjectId: prj.id }, '개발 과제 착수');
      for (const t of tx.all('tasks').filter((t) => t.refId === req.id && ['open', 'in_progress'].includes(t.status))) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    }
    tx.event({ eventType: 'project.created', entityType: 'project', entityId: prj.id, correlationId: requestId ?? prj.id, trigger: req ? `고객 개발 요청 ${req.code}` : '내부 과제' });
    return { projectId: prj.id, code: prj.code };
  },

  'project.update': (tx, p) => {
    requireRnd(tx);
    const prj = tx.get('projects', str(p.projectId, '과제'), '과제');
    const status = p.status !== undefined ? oneOf(p.status, '상태', ['design', 'testing', 'dropped'] as const) : null;
    const patch: Record<string, unknown> = {};
    if (status) {
      assertTransition('project', prj.status, status);
      patch.status = status;
      if (status === 'dropped') {
        const reason = str(p.reason, '중단 사유', { min: 2, max: 300 });
        patch.note = `${prj.note} [중단: ${reason}]`.trim();
        if (prj.requestId) {
          const r = tx.find('requests', prj.requestId);
          if (r && !['closed', 'rejected', 'cancelled'].includes(r.status)) tx.update('requests', r.id, { status: 'answered', answer: `개발을 중단했습니다: ${reason}`, answeredAt: tx.now });
        }
      }
    }
    if (p.targetCostPerKg !== undefined) patch.targetCostPerKg = p.targetCostPerKg ? int(p.targetCostPerKg, '목표 원가', { min: 1, max: 10_000_000 }) : null;
    tx.update('projects', prj.id, patch, '과제 수정');
    return { ok: true };
  },

  'formulation.createDraft': (tx, p) => {
    requireRnd(tx);
    const lines = parseLines(p.lines);
    validateFormulationLines({ lines });
    for (const l of lines) tx.get('materials', l.materialId, '원료');
    const basedOnId = typeof p.basedOnId === 'string' && p.basedOnId ? p.basedOnId : null;
    const base = basedOnId ? tx.get('formulations', basedOnId, '기준 배합') : null;
    const projectId = typeof p.projectId === 'string' && p.projectId ? p.projectId : null;
    if (projectId) tx.get('projects', projectId, '과제');
    const sig = JSON.stringify([...lines].sort((a, b) => a.materialId.localeCompare(b.materialId)));
    const dup = tx.all('formulations').find((f) => f.status !== 'rejected' && f.projectId === projectId && JSON.stringify([...f.lines].sort((a, b) => a.materialId.localeCompare(b.materialId))) === sig);
    if (dup) throw new DomainError('DUPLICATE', `같은 구성의 배합(${dup.code})이 이미 있습니다.`, { formulationId: dup.id });
    const count = tx.all('formulations').filter((f) => f.projectId === projectId).length + 1;
    const f = tx.insert('formulations', {
      code: `${projectId ? tx.get('projects', projectId).code.replace('PRJ', 'F') : 'F-DRAFT'}-D${count}`,
      name: str(p.name, '배합명', { optional: true, max: 80 }) || `${base?.name ?? '신규'} 후보 D${count}`,
      productId: null,
      projectId,
      basedOnId,
      revision: 1,
      status: 'draft',
      lines,
      processLossBp: base?.processLossBp ?? 120,
      note: '검증 전 후보 배합 — 시험·승인 전 생산 사용 불가',
      changeSummary: str(p.changeSummary, '변경 내용', { optional: true, max: 200 }) || '직접 입력',
      approvedBy: null,
      approvedAt: null,
      rejectedReason: null,
    }, '배합 후보 등록');
    tx.event({ eventType: 'formulation.drafted', entityType: 'formulation', entityId: f.id, correlationId: projectId ?? f.id, decision: f.changeSummary, decisionMethod: 'RULE', why: typeof p.why === 'string' ? p.why.slice(0, 300) : '' , recommendationId: typeof p.recommendationId === 'string' ? p.recommendationId : null });
    return { formulationId: f.id, code: f.code };
  },

  'experiment.plan': (tx, p) => {
    requireRnd(tx);
    const f = tx.get('formulations', str(p.formulationId, '배합'), '배합');
    if (['rejected', 'retired'].includes(f.status)) throw new DomainError('INVALID_TRANSITION', '반려·중지된 배합은 시험할 수 없습니다.');
    const props = arr<string>(p.propertiesToMeasure, '측정 항목', { min: 1, max: 8 }).filter((k): k is PropertyKey => PROPERTY_KEYS.includes(k as PropertyKey));
    if (!props.length) throw new DomainError('REQUIRED', '측정 항목을 선택해 주세요.');
    const projectId = f.projectId ?? (typeof p.projectId === 'string' ? p.projectId : null);
    const prior = tx.all('experiments').filter((e) => e.formulationId === f.id && e.status !== 'cancelled');
    const retestOf = typeof p.retestOf === 'string' && p.retestOf ? p.retestOf : null;
    if (retestOf) tx.get('experiments', retestOf, '재실험 대상');
    const cond = obj(p.conditions ?? {}, '시험 조건');
    const e = tx.insert('experiments', {
      code: tx.nextCode('EXP'),
      projectId,
      formulationId: f.id,
      retestOf,
      attempt: tx.all('experiments').filter((x) => x.projectId === projectId && projectId && x.status !== 'cancelled').length + 1 || prior.length + 1,
      purpose: str(p.purpose, '시험 목적', { optional: true, max: 120 }) || (retestOf ? '재실험' : '물성 평가'),
      conditions: { cureTempC: num(cond.cureTempC ?? 23, '경화 온도', { min: -50, max: 300 }), humidityPct: num(cond.humidityPct ?? 50, '습도', { min: 0, max: 100 }), cureDays: num(cond.cureDays ?? 7, '경화 일수', { min: 0, max: 60 }) },
      propertiesToMeasure: props,
      measured: {},
      status: 'planned',
      outcome: null,
      enteredBy: null,
      enteredAt: null,
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: '',
      plannedDate: date(p.plannedDate ?? tx.today, '시험 예정일', { notBefore: tx.today })!,
      costKrw: tx.ds.settings.experimentCostKrw,
    }, '시험 계획');
    if (f.status === 'draft') tx.update('formulations', f.id, { status: 'testing' }, '시험 시작');
    if (projectId) {
      const prj = tx.get('projects', projectId);
      if (prj.status === 'design') tx.update('projects', prj.id, { status: 'testing' }, '시험 단계 진입');
    }
    tx.event({ eventType: 'experiment.planned', entityType: 'experiment', entityId: e.id, correlationId: projectId ?? f.id, recommendationId: typeof p.recommendationId === 'string' ? p.recommendationId : null });
    return { experimentId: e.id, code: e.code };
  },

  'experiment.recordResult': (tx, p) => {
    requireRnd(tx);
    const e = tx.get('experiments', str(p.experimentId, '실험'), '실험');
    assertTransition('experiment', e.status, 'result_entered');
    const raw = obj(p.measured, '측정값');
    const measured: Partial<Record<PropertyKey, number>> = {};
    for (const k of e.propertiesToMeasure) {
      if (raw[k] === undefined || raw[k] === null || raw[k] === '') throw new DomainError('REQUIRED', `측정 항목 '${k}' 값을 입력해 주세요.`, { key: k });
      measured[k] = num(raw[k], k, { min: -1000, max: 100000 });
    }
    tx.update('experiments', e.id, { measured, status: 'result_entered', enteredBy: tx.actor.userId, enteredAt: tx.now }, '시험 결과 입력');
    tx.insert('tasks', { title: `시험 결과 검토: ${e.code}`, kind: 'review', assigneeRole: 'researcher', assigneeId: null, refType: 'experiment', refId: e.id, dueAt: null, status: 'open', completedAt: null });
    tx.event({ eventType: 'experiment.resultEntered', entityType: 'experiment', entityId: e.id, correlationId: e.projectId ?? e.formulationId });
    return { ok: true };
  },

  'experiment.review': (tx, p) => {
    requireRnd(tx);
    const e = tx.get('experiments', str(p.experimentId, '실험'), '실험');
    const decision = oneOf(p.decision, '검토 결과', ['accept', 'remeasure'] as const);
    const me = tx.find('members', tx.actor.userId);
    if (!me?.canApprove && tx.actor.role !== 'owner') throw new DomainError('FORBIDDEN', '시험 결과 검토 권한(승인권자)이 없습니다.');
    if (e.enteredBy === tx.actor.userId) throw new DomainError('FOUR_EYES', '결과를 입력한 사람과 검토자는 달라야 합니다.');
    const note = str(p.note, '검토 의견', { optional: true, max: 500 });
    if (decision === 'remeasure') {
      assertTransition('experiment', e.status, 'planned');
      tx.update('experiments', e.id, { status: 'planned', measured: {}, enteredBy: null, enteredAt: null, reviewNote: `재측정 요청: ${note}` }, '재측정 요청');
      return { outcome: null };
    }
    assertTransition('experiment', e.status, 'reviewed');
    const { targets } = targetsFor(tx, e.projectId, e.formulationId);
    const outcome = evaluateExperiment(e.measured, e.propertiesToMeasure, targets);
    if (outcome === 'incomplete') throw new DomainError('INCOMPLETE', '측정값이 빠진 항목이 있습니다.');
    tx.update('experiments', e.id, { status: 'reviewed', outcome, reviewedBy: tx.actor.userId, reviewedAt: tx.now, reviewNote: note }, `시험 검토: ${outcome === 'pass' ? '합격' : '불합격'}`);
    for (const t of tx.all('tasks').filter((t) => t.refId === e.id && t.status !== 'done')) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    tx.event({ eventType: 'experiment.reviewed', entityType: 'experiment', entityId: e.id, correlationId: e.projectId ?? e.formulationId, decision: outcome, decisionMethod: 'HUMAN', humanApproval: `${tx.actor.name} 검토`, result: outcome === 'pass' ? '목표 물성 충족' : '목표 미달 — 재설계/재실험 필요', kpiKey: 'experiment_outcome', kpiValue: outcome === 'pass' ? 1 : 0 });
    return { outcome };
  },

  'formulation.approve': (tx, p) => {
    requireRnd(tx);
    const f = tx.get('formulations', str(p.formulationId, '배합'), '배합');
    assertTransition('formulation', f.status, 'approved');
    const me = tx.find('members', tx.actor.userId);
    if (!me?.canApprove && tx.actor.role !== 'owner') throw new DomainError('FORBIDDEN', '배합 승인 권한(연구소장 등 승인권자)이 없습니다.');
    const { targets, excluded } = targetsFor(tx, f.projectId, f.id);
    const check = approvalReadiness(tx.view(), f.id, targets, excluded);
    if (!check.ok) throw new DomainError('APPROVAL_BLOCKED', '승인 조건을 충족하지 않습니다.', { reasons: check.reasons });
    tx.update('formulations', f.id, { status: 'approved', approvedBy: tx.actor.userId, approvedAt: tx.now }, '배합 승인(양산 가능)');
    if (f.projectId) {
      const prj = tx.get('projects', f.projectId);
      if (prj.status === 'testing') tx.update('projects', prj.id, { status: 'approved' }, '과제 승인');
    }
    tx.event({ eventType: 'formulation.approved', entityType: 'formulation', entityId: f.id, correlationId: f.projectId ?? f.id, decisionMethod: 'HUMAN', humanApproval: `${tx.actor.name} 승인`, why: `합격 시험 ${check.passedExperiments}건 · 목표 물성 전 항목 측정 충족`, result: '양산 사용 가능' });
    return { ok: true };
  },

  'formulation.reject': (tx, p) => {
    requireRnd(tx);
    const f = tx.get('formulations', str(p.formulationId, '배합'), '배합');
    const reason = str(p.reason, '반려 사유', { min: 2, max: 300 });
    assertTransition('formulation', f.status, 'rejected');
    tx.update('formulations', f.id, { status: 'rejected', rejectedReason: reason }, '배합 반려');
    tx.event({ eventType: 'formulation.rejected', entityType: 'formulation', entityId: f.id, correlationId: f.projectId ?? f.id, why: reason });
    return { ok: true };
  },

  'project.transfer': (tx, p) => {
    requireRnd(tx);
    const prj = tx.get('projects', str(p.projectId, '과제'), '과제');
    assertTransition('project', prj.status, 'transferred');
    const f = tx.get('formulations', str(p.formulationId, '배합'), '배합');
    if (f.status !== 'approved') throw new DomainError('FORMULATION_NOT_APPROVED', '승인된 배합만 양산 이관할 수 있습니다.');
    if (f.projectId !== prj.id) throw new DomainError('INVALID_INPUT', '이 과제의 배합이 아닙니다.');
    const verified = verifiedProperties(tx.view(), f.id);
    const spec: Product['spec'] = {};
    for (const [k, r] of Object.entries(prj.targets)) {
      const v = verified[k as PropertyKey];
      spec[k as PropertyKey] = { min: r?.min, max: r?.max, typical: v?.value };
    }
    let productId = typeof p.productId === 'string' && p.productId ? p.productId : null;
    if (productId) {
      const prod = tx.get('products', productId, '제품');
      const old = prod.formulationId ? tx.find('formulations', prod.formulationId) : null;
      const activeWo = tx.all('workOrders').some((w) => w.formulationId === old?.id && ['released', 'in_progress', 'qc_hold'].includes(w.status));
      if (old && old.status === 'approved' && !activeWo) tx.update('formulations', old.id, { status: 'retired' }, '신규 배합으로 대체');
      tx.update('products', prod.id, { formulationId: f.id, spec }, '양산 배합 교체');
    } else {
      const np = obj(p.newProduct, '신규 제품');
      const code = str(np.code, '제품 코드', { min: 2, max: 20 });
      if (tx.all('products').some((x) => x.code === code)) throw new DomainError('DUPLICATE', '같은 제품 코드가 있습니다.');
      const base = prj.baseFormulationId ? tx.all('products').find((x) => x.formulationId === prj.baseFormulationId) : null;
      const prod = tx.insert('products', {
        code,
        name: str(np.name, '제품명', { min: 2, max: 80 }),
        category: base?.category ?? '개발 제품',
        applications: [prj.application],
        packageLabel: base?.packageLabel ?? '300ml 카트리지',
        fillWeightG: int(np.fillWeightG ?? base?.fillWeightG ?? 420, '충진 중량', { min: 1, max: 1_000_000 }),
        listPrice: int(np.listPrice, '기준 판매가', { min: 1, max: 100_000_000 }),
        minOrderQty: int(np.minOrderQty ?? 500, '최소 주문', { min: 1, max: 1_000_000 }),
        formulationId: f.id,
        packaging: base?.packaging ?? [],
        spec,
        isPublic: np.isPublic !== false,
        status: 'active',
        description: str(np.description, '설명', { optional: true, max: 300 }) || prj.title,
        features: [],
        shelfLifeMonths: 12,
        color: '—',
      }, '신규 양산 제품 등록');
      productId = prod.id;
      tx.update('formulations', f.id, { productId: prod.id });
    }
    tx.update('projects', prj.id, { status: 'transferred', transferredProductId: productId }, '양산 이관');
    if (prj.requestId) {
      const r = tx.find('requests', prj.requestId);
      if (r && !['closed', 'rejected', 'cancelled'].includes(r.status)) tx.update('requests', r.id, { status: 'answered', answeredAt: tx.now, answer: `개발이 완료되어 양산 제품(${tx.get('products', productId).code})으로 등록되었습니다. 견적을 요청하실 수 있습니다.` });
    }
    tx.event({ eventType: 'project.transferred', entityType: 'project', entityId: prj.id, correlationId: prj.requestId ?? prj.id, result: `제품 ${tx.get('products', productId).code} 양산 가능` });
    return { productId };
  },

  'sample.create': (tx, p) => {
    const r = tx.get('requests', str(p.requestId, '요청'), '샘플 요청');
    if (r.type !== 'sample' && r.type !== 'development') throw new DomainError('INVALID_INPUT', '샘플·개발 요청에서만 샘플을 만들 수 있습니다.');
    if (['closed', 'rejected', 'cancelled'].includes(r.status)) throw new DomainError('INVALID_TRANSITION', '취소·반려·종결된 요청으로는 샘플을 만들 수 없습니다.');
    // a development project sends several rounds of samples: only an unanswered one blocks the next
    const prev = r.linkedSampleId ? tx.find('samples', r.linkedSampleId) : null;
    if (prev && ['requested', 'preparing', 'shipped'].includes(prev.status)) throw new DomainError('ALREADY_EXISTS', prev.status === 'shipped' ? `이전 샘플(${prev.code})의 고객 평가를 기다리는 중입니다.` : '이미 샘플이 준비 중입니다.');
    const productId = typeof p.productId === 'string' && p.productId ? p.productId : r.lines[0]?.productId ?? null;
    const formulationId = typeof p.formulationId === 'string' && p.formulationId ? p.formulationId : null;
    if (formulationId) {
      const f = tx.get('formulations', formulationId, '배합');
      if (f.status !== 'approved' && f.status !== 'testing') throw new DomainError('INVALID_INPUT', '시험 중이거나 승인된 배합만 샘플로 보낼 수 있습니다.');
    }
    const s = tx.insert('samples', { code: tx.nextCode('SMP'), requestId: r.id, customerId: r.customerId, productId, formulationId, qty: int(p.qty ?? r.lines[0]?.qty ?? 5, '샘플 수량', { min: 1, max: 1000 }), status: 'preparing', shippedAt: null, feedback: null, feedbackNote: '' }, '샘플 준비');
    if (r.status === 'submitted') tx.update('requests', r.id, { status: 'received', receivedAt: tx.now, assigneeId: tx.actor.userId });
    tx.update('requests', r.id, { status: 'in_progress', linkedSampleId: s.id });
    return { sampleId: s.id };
  },

  'sample.ship': (tx, p) => {
    const s = tx.get('samples', str(p.sampleId, '샘플'), '샘플');
    assertTransition('sample', s.status, 'shipped');
    tx.update('samples', s.id, { status: 'shipped', shippedAt: tx.now }, '샘플 발송');
    const r = tx.find('requests', s.requestId);
    if (r && r.type === 'sample' && ['received', 'in_progress'].includes(r.status)) tx.update('requests', r.id, { status: 'answered', answeredAt: tx.now, answer: `샘플 ${s.qty}개를 발송했습니다. 평가 후 결과를 알려주세요.` });
    // a sample request is answered by the shipment; a development request stays open (its tasks belong to the project)
    if (r?.type === 'sample') for (const t of tx.all('tasks').filter((t) => t.refId === s.requestId && ['open', 'in_progress'].includes(t.status))) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    tx.event({ eventType: 'sample.shipped', entityType: 'sample', entityId: s.id, correlationId: s.requestId });
    return { ok: true };
  },

  'sample.feedback': (tx, p) => {
    const s = tx.get('samples', str(p.sampleId, '샘플'), '샘플');
    if (tx.actor.customerId !== s.customerId) throw new DomainError('FORBIDDEN', '다른 거래처의 샘플입니다.');
    return applySampleFeedback(tx, s, p, null);
  },

  /**
   * (red team round 6) The customer answered by phone / e-mail / visit instead of the portal: staff record it,
   * with who said it and how — otherwise an unanswered sample blocks every later round.
   */
  'sample.recordFeedback': (tx, p) => {
    const s = tx.get('samples', str(p.sampleId, '샘플'), '샘플');
    const c = obj(p.source, '평가를 전한 고객');
    const source = {
      method: oneOf(c.method, '전달 방법', CONSENT_METHODS),
      contact: str(c.contact, '평가를 전한 고객 담당자', { min: 1, max: 40 }),
      recordedBy: tx.actor.name,
      recordedAt: tx.now,
    };
    return applySampleFeedback(tx, s, p, source);
  },
};

type FeedbackSource = { method: (typeof CONSENT_METHODS)[number]; contact: string; recordedBy: string; recordedAt: string };

function applySampleFeedback(tx: Tx, s: Sample, p: Record<string, unknown>, source: FeedbackSource | null) {
    assertTransition('sample', s.status, 'feedback_received');
    const feedback = oneOf(p.feedback, '평가 결과', ['approved', 'rejected'] as const);
    const raw = p.aspects === undefined || p.aspects === null ? [] : arr(p.aspects, '평가 항목', { max: 8 });
    const aspects = [...new Set(raw.map((a) => oneOf(a, '평가 항목', SAMPLE_ASPECT_KEYS)))];
    const clash = contradictoryAspects(aspects);
    if (clash) throw new DomainError('INVALID_INPUT', `'${SAMPLE_ASPECTS[clash[0]].label}'와(과) '${SAMPLE_ASPECTS[clash[1]].label}'는 함께 고를 수 없습니다.`);
    const note = str(p.note, '평가 의견', { optional: true, max: 500 });
    if (aspects.includes('other') && note.trim().length < 2) throw new DomainError('REQUIRED', "'기타'를 고르셨다면 의견에 내용을 적어 주세요.");
    if (feedback === 'rejected' && aspects.length === 0 && note.trim().length < 2) throw new DomainError('REQUIRED', '부적합이면 맞지 않는 점을 하나 이상 고르거나 의견을 적어 주세요.');
    tx.update('samples', s.id, { status: 'feedback_received', feedback, feedbackNote: note, aspects, feedbackAt: tx.now, feedbackSource: source }, source ? `샘플 평가 대리 기록(${source.contact}, ${CONSENT_METHOD_LABEL[source.method]})` : '샘플 평가 회신');
    const summary = aspects.length ? aspects.map((a) => SAMPLE_ASPECTS[a].needLabel).join(', ') : feedback === 'approved' ? '지적 사항 없음' : '항목 미선택';
    if (!source) tx.insert('tasks', { title: `샘플 평가 회신(${feedback === 'approved' ? '적합' : '부적합'}): ${s.code}`, kind: 'sample', assigneeRole: 'sales', assigneeId: null, refType: 'sample', refId: s.id, dueAt: null, status: 'open', completedAt: null });
    // (B-11) the evaluation goes back to the R&D project of its request — never to a project made for another customer
    const prjId = sampleProjectId(tx.view(), s);
    const prj = prjId ? tx.find('projects', prjId) ?? null : null;
    if (prj) {
      if (!['transferred', 'dropped'].includes(prj.status)) {
        tx.insert('tasks', { title: `고객 샘플 평가 반영 검토: ${prj.code} — ${summary}`, kind: 'rnd', assigneeRole: 'researcher', assigneeId: prj.leadResearcherId, refType: 'project', refId: prj.id, dueAt: null, status: 'open', completedAt: null });
      }
      tx.event({ eventType: 'project.customerFeedback', entityType: 'project', entityId: prj.id, correlationId: s.requestId, result: `${s.code} ${feedback === 'approved' ? '적합' : '부적합'} — ${summary}${source ? ` (고객 ${source.contact} ${CONSENT_METHOD_LABEL[source.method]} 전달, 기록 ${source.recordedBy})` : ''}` });
    }
    tx.event({ eventType: 'sample.feedback', entityType: 'sample', entityId: s.id, correlationId: s.requestId, result: feedback, humanApproval: source ? `고객 ${source.contact}(${CONSENT_METHOD_LABEL[source.method]}) 전달 — 기록 ${source.recordedBy}` : null });
    // the customer learns only whether a researcher receives it — not the internal project id
    return { ok: true, toResearch: !!prj && !['transferred', 'dropped'].includes(prj.status) };
}

export { ruleViolations };
