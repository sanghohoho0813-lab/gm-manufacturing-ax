import type { DataSet, Recommendation, Role } from './types';
import { reorderSuggestions } from './engines/inventory';
import { lateRisks, buildSchedule } from './engines/scheduling';
import { mergeSuggestions } from './engines/batching';
import { customerInsights } from './engines/crm';
import { conditionFocus } from './engines/quality';
import { priceImpact } from './engines/costing';
import { monthlyVolumes } from './engines/inventory';
import { diffDays, hoursBetween, toLocalDate } from './calendar';
import { formatKRWCompact, formatQty } from './money';

/**
 * AX Coach — turns REAL records into at most 3 "today" missions per role.
 * Every candidate carries: reason, expected effect, method, inputs, target route, subject.
 * Completion is never a checkbox: `progressOf` inspects domain records to decide whether the
 * adopted recommendation was actually executed and whether a result can be confirmed.
 */

export interface CoachCandidate {
  key: string;
  type: string;
  title: string;
  reason: string;
  expectedEffect: string;
  method: Recommendation['method'];
  inputs: Record<string, string | number>;
  role: Role;
  route: string;
  subjectType: string;
  subjectId: string;
  priority: number;
}

/** Engines must never crash a screen: on partial (role-projected) data a failing signal is skipped. */
function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

export function coachCandidates(ds: DataSet, nowIso: string): CoachCandidate[] {
  const out: CoachCandidate[] = [];
  const today = toLocalDate(nowIso, ds.settings.timezone);
  const isA = ds.meta.type === 'materials_rnd';

  // 1. Customer requests waiting beyond SLA (development requests → researchers, others → sales)
  const waitingAll = Object.values(ds.requests).filter((r) => r.status === 'submitted');
  const groups: { role: Role; label: string; items: typeof waitingAll }[] = [
    { role: 'sales', label: '고객 요청', items: waitingAll.filter((r) => r.type !== 'development') },
    { role: 'researcher', label: '개발 요청', items: waitingAll.filter((r) => r.type === 'development') },
  ];
  for (const g of groups) {
    if (!g.items.length) continue;
    const overdue = g.items.filter((r) => hoursBetween(r.createdAt, nowIso) >= ds.settings.requestSlaHours);
    const oldest = g.items.reduce((a, b2) => (a.createdAt < b2.createdAt ? a : b2));
    out.push({
      key: `request_backlog:${g.role}:${today}`,
      type: 'request_backlog',
      title: `${g.label} ${g.items.length}건 접수 처리`,
      reason: overdue.length ? `${overdue.length}건이 응답 기준(${ds.settings.requestSlaHours}시간)을 넘었습니다. 가장 오래된 요청: ${oldest.title}` : `새 ${g.label}이 접수 대기 중입니다. 가장 오래된 요청: ${oldest.title}`,
      expectedEffect: '응답이 빠를수록 수주 가능성이 높아지는 경향이 있습니다(효과는 실측으로 확인).',
      method: 'RULE',
      inputs: { 대기건수: g.items.length, 기준초과: overdue.length, 응답기준시간: ds.settings.requestSlaHours },
      role: g.role,
      route: `/ax/requests/${oldest.id}`,
      subjectType: 'request',
      subjectId: oldest.id,
      priority: 90 + overdue.length * 2,
    });
  }
  void isA;

  // 2. Quotes waiting for owner approval
  const pend = Object.values(ds.quotes).filter((q) => q.status === 'pending_approval');
  if (pend.length) {
    out.push({
      key: `quote_approval:${pend.map((q) => q.id).sort().join(',')}`,
      type: 'quote_approval',
      title: `저마진 견적 ${pend.length}건 승인 판단`,
      reason: `최소 마진 기준(${ds.settings.minMarginBp / 100}%) 미만이라 대표 승인이 필요합니다: ${pend.map((q) => q.code).join(', ')}`,
      expectedEffect: '승인 지연으로 견적 발송이 늦어지는 것을 막습니다.',
      method: 'RULE',
      inputs: { 대기견적: pend.length, 최소마진: `${ds.settings.minMarginBp / 100}%` },
      role: 'owner',
      route: `/ax/quotes/${pend[0].id}`,
      subjectType: 'quote',
      subjectId: pend[0].id,
      priority: 85,
    });
  }

  // 3. Critical material shortage → purchase
  for (const s of safe(() => reorderSuggestions(ds, nowIso), []).filter((x) => x.urgency === 'critical').slice(0, 2)) {
    const m = ds.materials[s.materialId];
    out.push({
      key: `reorder:${s.materialId}:${today}`,
      type: 'reorder',
      title: `${s.materialName} 발주 (${formatQty(s.suggestedQty, s.unit)})`,
      reason: `계획된 생산 필요량 ${formatQty(s.plannedDemand, s.unit)} > 가용 ${formatQty(s.available, s.unit)} + 입고예정 ${formatQty(s.onOrder, s.unit)}. 공급 리드타임 ${m?.leadTimeDays ?? '?'}일.`,
      expectedEffect: `생산 중단·납기 지연 방지 (예상 발주금액 ${formatKRWCompact(s.estimatedCost)})`,
      method: 'RULE',
      inputs: { 가용재고: formatQty(s.available, s.unit), 계획수요: formatQty(s.plannedDemand, s.unit), 입고예정: formatQty(s.onOrder, s.unit), 안전재고: formatQty(s.safetyStock, s.unit), 리드타임: `${s.leadTimeDays}일` },
      role: 'purchasing',
      route: '/ax/inventory',
      subjectType: 'material',
      subjectId: s.materialId,
      priority: 95,
    });
  }

  // 4. Late delivery risk
  const risks = safe(() => lateRisks(ds, nowIso, buildSchedule(ds, nowIso)), []);
  if (risks.length) {
    const r = risks[0];
    out.push({
      key: `late_risk:${r.orderId}:${today}`,
      type: 'late_risk',
      title: `납기 위험 주문 ${risks.length}건 일정 조정`,
      reason: `${r.orderCode}: ${r.cause} (약속 ${r.promisedDate}, 예상 ${r.projectedShip ?? '미정'}, ${r.lateDays}일 지연)`,
      expectedEffect: '우선순위 조정·통합생산으로 지연을 줄이거나 고객에게 미리 알릴 수 있습니다.',
      method: 'OPTIMIZATION',
      inputs: { 위험주문: risks.length, 최대지연일: r.lateDays },
      role: 'manager',
      route: '/ax/planning',
      subjectType: 'order',
      subjectId: r.orderId,
      priority: 88 + Math.min(10, r.lateDays),
    });
  }

  // 5. Merge production
  const merge = safe(() => mergeSuggestions(ds, nowIso).find((m) => m.recommended), undefined);
  if (merge) {
    const p = ds.products[merge.productId];
    out.push({
      key: `merge:${merge.productId}:${merge.lines.map((l) => l.orderId).sort().join(',')}`,
      type: 'merge',
      title: `${p?.name ?? '제품'} 주문 ${merge.lines.length}건 통합 생산`,
      reason: `같은 제품 주문을 한 번에 생산하면 셋업 ${merge.lines.length - 1}회를 줄이고 모든 납기를 지킬 수 있습니다.`,
      expectedEffect: `순절감 약 ${formatKRWCompact(merge.netBenefit)} (셋업 절감 ${formatKRWCompact(merge.setupSavings)} − 보관비 ${formatKRWCompact(merge.holdingCost)})`,
      method: 'OPTIMIZATION',
      inputs: { 주문수: merge.lines.length, 총수량: `${merge.totalQty.toLocaleString('ko-KR')}개`, 셋업절감: formatKRWCompact(merge.setupSavings), 보관비: formatKRWCompact(merge.holdingCost) },
      role: 'production',
      route: '/ax/planning',
      subjectType: 'product',
      subjectId: merge.productId,
      priority: 70 + Math.min(20, Math.round(merge.netBenefit / 50000)),
    });
  }

  // 6. Pending inspections
  const pendingIns = Object.values(ds.inspections).filter((i) => i.status === 'pending');
  if (pendingIns.length) {
    out.push({
      key: `inspection:${pendingIns.map((i) => i.id).sort().join(',')}`,
      type: 'inspection',
      title: `품질검사 대기 ${pendingIns.length}건`,
      reason: `검사가 끝나야 출하할 수 있습니다: ${pendingIns.map((i) => i.lotNo).slice(0, 3).join(', ')}`,
      expectedEffect: '출하 대기 시간을 줄입니다.',
      method: 'RULE',
      inputs: { 대기검사: pendingIns.length },
      role: 'quality',
      route: '/ax/quality',
      subjectType: 'inspection',
      subjectId: pendingIns[0].id,
      priority: 80,
    });
  }

  // 7. Process condition hot-spot
  const focus = safe(() => conditionFocus(ds), null);
  if (focus) {
    const cv = focus.cv;
    const high = cv.bins.find((b) => b.flag === 'high');
    if (high) {
      out.push({
        key: `condition:${focus.stepId}:${focus.key}:${high.label}`,
        type: 'condition',
        title: `${focus.stepName} ${focus.key === 'temperatureC' ? '온도' : focus.label} ${high.label}${focus.unit} 구간 점검`,
        reason: cv.finding,
        expectedEffect: '해당 구간 작업을 표준 조건으로 옮기면 불량 손실을 줄일 수 있는지 확인합니다.',
        method: 'STATISTICAL',
        inputs: { 구간불량률: `${((high.rateBp ?? 0) / 100).toFixed(1)}%`, 전체불량률: `${((cv.overallRateBp ?? 0) / 100).toFixed(1)}%`, 배치수: high.batches },
        role: 'quality',
        route: '/ax/quality',
        subjectType: 'step',
        subjectId: focus.stepId,
        priority: 72,
      });
    }
  }

  // 8. Customer reorder timing / dormant
  const ins = safe(() => customerInsights(ds, nowIso), []);
  const due = ins.filter((c) => c.status === 'due_soon' || c.status === 'overdue').sort((a, b) => b.revenue - a.revenue)[0];
  if (due) {
    out.push({
      key: `reorder_contact:${due.customerId}:${today}`,
      type: 'customer_followup',
      title: `${due.name} 재주문 시점 연락`,
      reason: due.reasons[0] ?? '재주문 예상 시점입니다.',
      expectedEffect: `최근 매출 ${formatKRWCompact(due.revenue)} 거래처의 반복 주문 유지`,
      method: 'STATISTICAL',
      inputs: { 평균주문주기: due.avgIntervalDays ?? '-', 주문횟수: due.orders },
      role: 'sales',
      route: `/ax/customers/${due.customerId}`,
      subjectType: 'customer',
      subjectId: due.customerId,
      priority: 65,
    });
  }
  const dormant = ins.filter((c) => c.status === 'dormant').sort((a, b) => b.revenue - a.revenue)[0];
  if (dormant) {
    out.push({
      key: `dormant:${dormant.customerId}`,
      type: 'customer_followup',
      title: `장기 미주문 거래처 ${dormant.name} 관리`,
      reason: dormant.reasons[0] ?? '',
      expectedEffect: '이탈 여부를 확인하고 재거래 기회를 찾습니다.',
      method: 'RULE',
      inputs: { 누적매출: formatKRWCompact(dormant.revenue) },
      role: 'sales',
      route: `/ax/customers/${dormant.customerId}`,
      subjectType: 'customer',
      subjectId: dormant.customerId,
      priority: 55,
    });
  }

  // 9. Raw-material price increase squeezing margin below minimum
  const recentChanges = Object.values(ds.priceChanges).filter((c) => diffDays(today, c.effectiveDate) <= 45 && c.newPrice > c.previousPrice);
  if (recentChanges.length) {
    const rows = safe(() => priceImpact(ds, {}, monthlyVolumes(ds, nowIso)), []).filter((r) => r.marginAfterBp !== null && r.marginAfterBp < ds.settings.minMarginBp);
    if (rows.length) {
      out.push({
        key: `price_review:${rows.map((r) => r.productId).sort().join(',')}`,
        type: 'price_review',
        title: `원가 상승 제품 ${rows.length}종 판매가 검토`,
        reason: `최근 원재료 단가 인상(${recentChanges.map((c) => ds.materials[c.materialId]?.name).filter(Boolean).join(', ')})으로 정가 기준 마진이 ${ds.settings.minMarginBp / 100}% 미만입니다.`,
        expectedEffect: `월 원가 영향 약 ${formatKRWCompact(rows.reduce((s, r) => s + Math.max(0, r.monthlyImpact), 0))}`,
        method: 'RULE',
        inputs: { 대상제품: rows.length },
        role: 'owner',
        route: '/ax/costs',
        subjectType: 'product',
        subjectId: rows[0].productId,
        priority: 78,
      });
    }
  }

  // 10. R&D: results waiting for review / approval-ready formulations
  if (isA) {
    const toReview = Object.values(ds.experiments).filter((e) => e.status === 'result_entered');
    if (toReview.length) {
      out.push({
        key: `exp_review:${toReview.map((e) => e.id).sort().join(',')}`,
        type: 'experiment_review',
        title: `시험 결과 검토 ${toReview.length}건`,
        reason: `결과가 입력되었지만 검토되지 않아 다음 단계(승인·재실험)가 멈춰 있습니다: ${toReview.map((e) => e.code).join(', ')}`,
        expectedEffect: '개발 리드타임 단축',
        method: 'RULE',
        inputs: { 검토대기: toReview.length },
        role: 'researcher',
        route: `/ax/experiments/${toReview[0].id}`,
        subjectType: 'experiment',
        subjectId: toReview[0].id,
        priority: 86,
      });
    }
    const stalled = Object.values(ds.projects).filter((p) => p.status === 'design' && !Object.values(ds.experiments).some((e) => e.projectId === p.id && e.status !== 'cancelled'));
    if (stalled.length) {
      out.push({
        key: `rnd_plan:${stalled.map((p) => p.id).sort().join(',')}`,
        type: 'rnd_plan',
        title: `배합 후보 분석 후 시험 계획 (${stalled.length}개 과제)`,
        reason: `설계 단계 과제에 계획된 시험이 없습니다: ${stalled.map((p) => p.code).join(', ')}`,
        expectedEffect: '승인 배합·대체 원료 후보를 비교해 시험 횟수를 줄입니다.',
        method: 'RULE',
        inputs: { 과제: stalled.length },
        role: 'researcher',
        route: `/ax/rnd/${stalled[0].id}`,
        subjectType: 'project',
        subjectId: stalled[0].id,
        priority: 75,
      });
    }
  }

  // 11. Quotes about to expire without decision
  const expiring = Object.values(ds.quotes).filter((q) => q.status === 'sent' && diffDays(q.validUntil, today) <= 3);
  if (expiring.length) {
    out.push({
      key: `quote_followup:${expiring.map((q) => q.id).sort().join(',')}`,
      type: 'quote_followup',
      title: `유효기간 임박 견적 ${expiring.length}건 후속 연락`,
      reason: `고객 결정이 없는 견적이 3일 안에 만료됩니다: ${expiring.map((q) => q.code).join(', ')}`,
      expectedEffect: '수주 전환 기회 유지',
      method: 'RULE',
      inputs: { 만료임박: expiring.length },
      role: 'sales',
      route: `/ax/quotes/${expiring[0].id}`,
      subjectType: 'quote',
      subjectId: expiring[0].id,
      priority: 68,
    });
  }

  return out.sort((a, b) => b.priority - a.priority);
}

const ROLE_SCOPE: Record<Role, Role[]> = {
  owner: ['owner', 'manager', 'sales', 'researcher', 'production', 'quality', 'purchasing'],
  manager: ['manager', 'production', 'quality', 'purchasing', 'sales', 'researcher'],
  sales: ['sales'],
  researcher: ['researcher'],
  production: ['production', 'manager'],
  quality: ['quality'],
  purchasing: ['purchasing'],
  customer: [],
};

/** Whether a viewer role works on items assigned to `itemRole` (same scope as today's missions). */
export function inRoleScope(itemRole: Role, viewer: Role): boolean {
  return ROLE_SCOPE[viewer].includes(itemRole);
}

/** Today's missions for a role: max 3, only work this role can actually do. */
export function missionsForRole(candidates: CoachCandidate[], role: Role, limit = 3): CoachCandidate[] {
  const scope = ROLE_SCOPE[role];
  return candidates.filter((c) => scope.includes(c.role)).slice(0, limit);
}

export interface RecommendationProgress {
  executed: boolean;
  resultReady: boolean;
  evidence: string;
}

/**
 * Inspect real records to see whether an adopted recommendation was executed and has a result.
 * Never trusts a manual "done" flag.
 */
/** A staff action recorded AFTER adoption — the customer's own behaviour is never "our execution". */
function staffActed(ds: DataSet, since: string, types: string[], match: (e: DataSet['proofEvents'][number]) => boolean): boolean {
  return ds.proofEvents.some((e) => e.occurredAt > since && e.actorRole !== 'customer' && types.includes(e.eventType) && match(e));
}

export function progressOf(ds: DataSet, rec: Recommendation): RecommendationProgress {
  const since = rec.adoptedAt ?? rec.exposedAt;
  switch (rec.type) {
    case 'reorder': {
      const po = rec.actionRef?.type === 'purchaseOrder' ? ds.purchaseOrders[rec.actionRef.id] : Object.values(ds.purchaseOrders).find((p) => p.recommendationId === rec.id);
      if (!po) return { executed: false, resultReady: false, evidence: '연결된 발주가 아직 없습니다.' };
      return { executed: po.status === 'ordered' || po.status === 'received', resultReady: po.status === 'received', evidence: `발주 ${po.code} · ${po.status === 'received' ? '입고 완료' : po.status === 'ordered' ? '발주 완료' : '초안'}` };
    }
    case 'request_backlog': {
      const r = ds.requests[rec.subjectId];
      const done = !!r && staffActed(ds, since, ['request.received', 'request.answered', 'request.rejected', 'quote.created', 'project.created'], (e) => e.entityId === r.id || e.correlationId === r.id);
      return { executed: done, resultReady: done && !!r && ['answered', 'closed'].includes(r.status), evidence: r ? (done ? `담당자 처리 기록 · 요청 상태: ${r.status}` : r.status === 'cancelled' ? '고객이 요청을 취소함(담당자 처리 기록 없음)' : `요청 상태: ${r.status}`) : '요청 없음' };
    }
    case 'quote_approval':
    case 'quote_followup': {
      const q = ds.quotes[rec.subjectId];
      const executed = !!q && (rec.type === 'quote_approval'
        ? staffActed(ds, since, ['quote.approved', 'quote.returned', 'quote.cancelled'], (e) => e.entityId === q.id)
        : staffActed(ds, since, ['quote.sent', 'quote.cancelled', 'quote.created', 'request.answered'], (e) => e.entityId === q.id || e.correlationId === q.id || (!!q.requestId && e.correlationId === q.requestId)) || Object.values(ds.quotes).some((x) => x.previousQuoteId === q.id && x.createdAt > since));
      return { executed, resultReady: executed && !!q && ['accepted', 'declined', 'expired'].includes(q.status), evidence: q ? `견적 ${q.code}: ${q.status}${executed ? '' : ' (담당자 후속 기록 없음)'}` : '견적 없음' };
    }
    case 'late_risk': {
      const o = ds.orders[rec.subjectId];
      const woIds = new Set(Object.values(ds.workOrders).filter((w) => !!o && w.allocations.some((a) => a.orderId === o.id)).map((w) => w.id));
      const changed = !!o && staffActed(ds, since, ['workOrder.rescheduled', 'workOrder.created', 'workOrder.released', 'purchase.ordered', 'purchase.received', 'order.readyFromStock'], (e) => woIds.has(e.entityId) || e.entityId === o.id || e.correlationId === o.id || e.eventType.startsWith('purchase.'));
      const shipped = !!o && !!o.shippedAt;
      return { executed: changed, resultReady: shipped, evidence: o ? (shipped ? `출하 ${o.shippedAt ? toLocalDate(o.shippedAt, ds.settings.timezone) : '-'} (약속 ${o.promisedDate})` : '조정 기록 확인 중') : '주문 없음' };
    }
    case 'merge': {
      const wo = Object.values(ds.workOrders).find((w) => w.productId === rec.subjectId && w.allocations.length > 1 && w.createdAt > since);
      return { executed: !!wo, resultReady: !!wo && wo.status === 'completed', evidence: wo ? `통합 작업지시 ${wo.code}` : '통합 작업지시 미생성' };
    }
    case 'inspection': {
      const i = ds.inspections[rec.subjectId];
      return { executed: !!i && i.status !== 'pending', resultReady: !!i && i.status !== 'pending', evidence: i ? `검사 ${i.code}: ${i.status}` : '' };
    }
    case 'experiment_review': {
      const e = ds.experiments[rec.subjectId];
      return { executed: !!e && e.status === 'reviewed', resultReady: !!e && e.status === 'reviewed', evidence: e ? `실험 ${e.code}: ${e.status}` : '' };
    }
    case 'rnd_plan': {
      const planned = Object.values(ds.experiments).some((e) => e.projectId === rec.subjectId && e.createdAt > since);
      return { executed: planned, resultReady: Object.values(ds.experiments).some((e) => e.projectId === rec.subjectId && e.status === 'reviewed' && (e.reviewedAt ?? '') > since), evidence: planned ? '시험 계획 등록됨' : '시험 계획 없음' };
    }
    case 'customer_followup': {
      const newer = Object.values(ds.requests).some((r) => r.customerId === rec.subjectId && r.createdAt > since) || Object.values(ds.quotes).some((q) => q.customerId === rec.subjectId && q.createdAt > since);
      const ordered = Object.values(ds.orders).some((o) => o.customerId === rec.subjectId && o.placedAt > since);
      return { executed: newer || ordered, resultReady: ordered, evidence: ordered ? '신규 주문 발생' : newer ? '견적·요청 발생' : '후속 거래 기록 없음' };
    }
    case 'price_review': {
      const changed = staffActed(ds, since, ['product.priceUpdated'], (e) => e.entityId === rec.subjectId);
      return { executed: changed, resultReady: false, evidence: changed ? '기준 판매가 변경 기록' : '가격 조정 기록 없음' };
    }
    case 'condition':
      return { executed: false, resultReady: false, evidence: '조건 표준화 이후 공정 실적이 쌓이면 비교합니다.' };
    default:
      return { executed: false, resultReady: false, evidence: '' };
  }
}

export interface CoachReview {
  windowDays: number;
  exposed: number;
  adopted: number;
  executed: number;
  results: number;
  dismissed: number;
  openReasons: string[];
}

export function coachReview(ds: DataSet, nowIso: string, windowDays: 7 | 14): CoachReview {
  const recs = Object.values(ds.recommendations).filter((r) => hoursBetween(r.exposedAt, nowIso) <= windowDays * 24);
  return {
    windowDays,
    exposed: recs.length,
    adopted: recs.filter((r) => ['adopted', 'executed', 'result_recorded'].includes(r.status)).length,
    executed: recs.filter((r) => ['executed', 'result_recorded'].includes(r.status)).length,
    results: recs.filter((r) => r.status === 'result_recorded').length,
    dismissed: recs.filter((r) => r.status === 'dismissed').length,
    openReasons: recs.filter((r) => r.status === 'dismissed' && r.dismissReason).map((r) => `${r.title}: ${r.dismissReason}`).slice(0, 5),
  };
}
