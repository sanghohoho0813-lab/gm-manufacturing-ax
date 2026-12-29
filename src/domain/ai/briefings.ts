import { roughText } from '../disclosure';
import type { DataSet, PropertyKey, Role } from '../types';
import { addDays, toLocalDate } from '../calendar';
import { bpToPct, formatKRW as fmtFull, formatKRWCompact as fmtCompact, marginBp } from '../money';
import { orderAmount } from '../shipping';

/** Amount formatters that respect the viewer's permission (roles without cost access see no amounts). */
function money(show: boolean) {
  return { formatKRW: (v: number) => (show ? fmtFull(v) : '금액 비공개'), formatKRWCompact: (v: number) => (show ? fmtCompact(v) : '금액 비공개') };
}
const formatKRW = fmtFull;
const formatKRWCompact = fmtCompact;
import { buildSchedule, lateRisks } from '../engines/scheduling';
import { mergeSuggestions } from '../engines/batching';
import { agedStock, reorderSuggestions, shortagesFor, stockPositions } from '../engines/inventory';
import { conditionFocus, costOfPoorQuality, defectPareto } from '../engines/quality';
import { customerInsights, quoteConversion } from '../engines/crm';
import { coachCandidates, missionsForRole, type CoachCandidate } from '../coach';
import { redactMoneyText } from '../permissions';
import { STATUS_LABELS } from '../stateMachines';
const STAGE_LABEL: Record<string, string> = STATUS_LABELS.project;
import type { QuoteLineAnalysis } from '../engines/quoteAnalysis';
import type { CandidateResult } from '../engines/formulation';
import { PROPERTY_META, formatRange } from '../engines/formulation';
import { assessFeasibility } from '../engines/scheduling';
import type { AiSpotId } from '@/config/aiSpots';

/**
 * Stage-1 "AI" briefing engine: deterministic summaries of what the engines already calculated.
 * Every number here comes from an engine function; sentences are templates. The output shape is
 * the evidence bundle a future server-side LLM will receive (it may rephrase, never invent numbers).
 */
export type Tone = 'neutral' | 'warning' | 'danger' | 'success';

export interface Briefing {
  spot: AiSpotId;
  title: string;
  headline: string;
  points: { text: string; tone?: Tone }[];
  decisions: string[];
  actions: { label: string; to: string }[];
  draft?: { label: string; text: string };
  basis: string[];
  method: string;
  generatedAt: string;
}

const qty = (n: number, unit: 'kg' | 'ea') => (unit === 'kg' ? `${(n / 1000).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}kg` : `${n.toLocaleString('ko-KR')}개`);
const name = (ds: DataSet, coll: 'products' | 'customers' | 'materials', id: string | null | undefined) => (id ? (ds[coll][id] as { name?: string } | undefined)?.name ?? id : '-');

function base(spot: AiSpotId, title: string, nowIso: string, method: string): Pick<Briefing, 'spot' | 'title' | 'generatedAt' | 'method'> {
  return { spot, title, generatedAt: nowIso, method };
}

// ------------------------------------------------------------------------- 대표 대시보드
export function dashboardBriefing(ds: DataSet, nowIso: string, opts: { money?: boolean; lossMoney?: boolean } = {}): Briefing {
  const { formatKRWCompact } = money(opts.money !== false);
  const today = toLocalDate(nowIso, ds.settings.timezone);
  const risks = lateRisks(ds, nowIso).sort((a, b) => b.lateDays - a.lateDays);
  const pending = Object.values(ds.quotes).filter((q) => q.status === 'pending_approval');
  const reorder = reorderSuggestions(ds, nowIso).filter((r) => r.urgency === 'critical');
  const copq = costOfPoorQuality(ds, addDays(today, -29), today);
  const waiting = Object.values(ds.requests).filter((r) => r.status === 'submitted');
  type Item = { score: number; short: string; text: string; tone: Tone; decision: string; action: { label: string; to: string } };
  const items: Item[] = [];
  if (risks.length) {
    const r = risks[0];
    const value = ds.orders[r.orderId] ? orderAmount(ds.orders[r.orderId]) : 0;
    items.push({ score: 3 + r.lateDays, short: `${r.orderCode} 납기 대응`, tone: 'danger', text: `납기 위험 ${risks.length}건 — 가장 큰 건은 ${r.orderCode}(${name(ds, 'customers', r.customerId)}) ${r.lateDays > 0 ? `${r.lateDays}일 지연 예상` : '납기 임박'}, 주문 금액 ${formatKRWCompact(value)}. 원인: ${r.cause}`, decision: `${r.orderCode}: 작업 순서를 당길지, 고객과 납기를 재협의할지`, action: { label: '생산계획 보기', to: 'planning' } });
  }
  if (pending.length) {
    const q = pending[0];
    const amt = q.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0);
    // approval is triggered per LINE (quote.submit) — report the lowest line margin, not the blended one
    const lineMargins = q.lines.map((l) => marginBp(l.unitPrice, l.unitCostSnapshot)).filter((x): x is number => x !== null);
    const lowest = lineMargins.length ? Math.min(...lineMargins) : null;
    const low = lowest !== null && lowest < ds.settings.minMarginBp;
    items.push({ score: 4, short: `${q.code} 승인 여부`, tone: 'warning', text: `${low ? '저마진 ' : ''}견적 승인 대기 ${pending.length}건 — ${q.code} ${formatKRWCompact(amt)}, ${lowest !== null ? `최저 품목 마진 ${bpToPct(lowest)} (기준 ${bpToPct(ds.settings.minMarginBp, 0)})` : '마진 계산 불가'}${q.approvalReason && !low ? ` · 승인 사유: ${q.approvalReason}` : ''}`, decision: `${q.code}: 승인(물량·관계 가치) 또는 반려(가격 재작성)`, action: { label: '견적 열기', to: `quotes/${q.id}` } });
  }
  if (reorder.length) {
    const total = reorder.reduce((s, r) => s + r.estimatedCost, 0);
    items.push({ score: 3, short: `긴급 발주 ${reorder.length}종`, tone: 'warning', text: `원재료 긴급 발주 ${reorder.length}종(예상 ${formatKRWCompact(total)}) — ${reorder.slice(0, 2).map((r) => `${r.materialName} 재고 ${r.coverDays === null ? '(최근 사용 기록 없음)' : `${r.coverDays}일분`}`).join(', ')}`, decision: '긴급 발주 승인 여부와 공급사 확인', action: { label: '재고 보기', to: 'inventory' } });
  }
  if (copq.total > 0 || copq.reworkUnits + copq.scrapUnits > 0) items.push({ score: 2, short: '품질 개선 과제', tone: 'neutral', text: `최근 30일 불량·재작업${opts.lossMoney === false ? ' ' : ` 손실 ${formatKRWCompact(copq.total)}`}(재작업 ${copq.reworkUnits.toLocaleString('ko-KR')}개, 폐기 ${copq.scrapUnits.toLocaleString('ko-KR')}개${copq.cancelledBatches ? `, 취소 배치 ${copq.cancelledBatches}건` : ''})`, decision: '품질 개선 과제 1개 지정', action: { label: '품질 보기', to: 'quality' } });
  if (waiting.length) items.push({ score: 2 + waiting.length / 5, short: `요청 ${waiting.length}건 배정`, tone: 'neutral', text: `접수 대기 고객 요청 ${waiting.length}건 — 응답이 늦을수록 수주 전환이 떨어집니다`, decision: '담당 배정', action: { label: '요청함 보기', to: 'requests' } });
  const top = items.sort((a, b) => b.score - a.score).slice(0, 3);
  return {
    ...base('dashboard', 'AI 경영 브리핑', nowIso, '규칙 기반 우선순위(금액·지연일 가중) — 외부 AI 미연결'),
    headline: top.length ? `오늘 결정할 일 ${top.length}가지 — ${top.map((t) => t.short).join(' · ')}` : '오늘 대표 결정이 필요한 긴급 항목은 없습니다.',
    points: [...top.map((t) => ({ text: t.text, tone: t.tone })), { text: '‘오늘의 AX’(역할별 할 일 목록)와 달리, 여기서는 대표가 직접 내릴 결정만 금액·납기 영향 순으로 골랐습니다.', tone: 'neutral' as Tone }],
    decisions: top.map((t) => t.decision),
    actions: top.map((t) => t.action),
    basis: ['스케줄러 납기 위험', '견적 승인 대기', '재발주 계산', '품질 손실비용(30일)', '접수 대기 요청'],
  };
}

// ------------------------------------------------------------------------- 오늘의 AX
export function coachBriefing(ds: DataSet, nowIso: string, role: Role, opts: { money?: boolean } = {}): Briefing {
  const all = coachCandidates(ds, nowIso);
  // candidates are built on full data; roles without cost access get the same money redaction as stored recommendations
  const mine: CoachCandidate[] = missionsForRole(all, role, 3).map((c) => (opts.money === false ? { ...c, title: redactMoneyText(c.title), reason: redactMoneyText(c.reason), expectedEffect: redactMoneyText(c.expectedEffect) } : c));
  const top = mine[0];
  return {
    ...base('coach', 'AI 오늘의 의사결정', nowIso, '추천 후보 우선순위(긴급도·금액·납기) — 외부 AI 미연결'),
    headline: top ? `오늘은 “${top.title}”을(를) 먼저 결정하시길 추천드립니다.` : '지금 이 역할로 우선 처리할 추천이 없습니다.',
    points: top
      ? [
          { text: `이유: ${top.reason}`, tone: 'warning' },
          { text: `기대 효과(가정): ${top.expectedEffect}` },
          ...mine.slice(1).map((m, i) => ({ text: `대안 ${i + 1}: ${m.title} — ${m.reason}` })),
          { text: '미루면: 다음 갱신 때 같은 추천이 다시 노출되고, 납기·재고 위험은 그대로 남습니다.', tone: 'neutral' as Tone },
        ]
      : [{ text: '새 업무가 생기면 근거와 함께 이곳에 나타납니다.' }],
    decisions: mine.map((m) => `${m.title}: 채택 / 보류 / 무시(사유)`),
    actions: mine.map((m) => ({ label: m.title.length > 28 ? `${m.title.slice(0, 28)}…` : m.title, to: m.route })),
    basis: ['오늘의 AX 추천 후보(역할별 최대 3개)', '각 추천의 계산 근거'],
  };
}

// ------------------------------------------------------------------------- 생산계획
export function planningBriefing(ds: DataSet, nowIso: string, opts: { money?: boolean } = {}): Briefing {
  const { formatKRW } = money(opts.money !== false);
  const sched = buildSchedule(ds, nowIso);
  const risks = lateRisks(ds, nowIso, sched).sort((a, b) => b.lateDays - a.lateDays);
  const merges = mergeSuggestions(ds, nowIso).filter((m) => m.recommended);
  const bottleneck = sched.loads.find((l) => l.stepId === sched.bottleneckStepId);
  const blocked = sched.workOrders.filter((w) => w.blockedBy.length);
  const points: Briefing['points'] = [];
  if (bottleneck) points.push({ text: `가장 바쁜 공정: ${bottleneck.name} 부하 ${Math.round(bottleneck.utilizationBp / 100)}% (향후 10영업일)${bottleneck.utilizationBp >= 8000 ? ' — 병목' : ''}`, tone: bottleneck.utilizationBp >= 9000 ? 'danger' : bottleneck.utilizationBp >= 8000 ? 'warning' : 'neutral' });
  for (const r of risks.slice(0, 3)) points.push({ text: `${r.orderCode}(${name(ds, 'customers', r.customerId)}) 약속 ${r.promisedDate} → 예상 ${r.projectedShip ?? '미정'}${r.lateDays ? ` (${r.lateDays}일 지연)` : ''} · 원인: ${r.cause}`, tone: r.lateDays > 0 ? 'danger' : 'warning' });
  if (blocked.length) points.push({ text: `자재 부족으로 시작 못 하는 작업지시 ${blocked.length}건: ${blocked.slice(0, 2).map((w) => `${w.code}(${w.blockedBy.map((id) => name(ds, 'materials', id)).join(', ')})`).join(', ')}`, tone: 'warning' });
  for (const m of merges.slice(0, 2)) points.push({ text: opts.money !== false ? `통합 생산 기회: ${name(ds, 'products', m.productId)} 주문 ${m.lines.length}건을 묶으면 셋업비 ${formatKRW(m.setupSavings)} 절감(보관비 ${formatKRW(m.holdingCost)} 반영 순이익 ${formatKRW(m.netBenefit)})` : `통합 생산 기회: ${name(ds, 'products', m.productId)} 주문 ${m.lines.length}건을 한 번에 생산하면 셋업 ${m.lines.length - 1}회를 줄이고 모든 납기를 지킬 수 있습니다(금액 효과는 권한상 표시 안 함)`, tone: 'success' });
  if (!points.length) points.push({ text: '모든 진행 주문이 약속 납기 안에 계산됩니다.', tone: 'success' });
  const decisions = [
    ...(risks.length ? [`지연 주문 ${risks[0].orderCode}: 우선순위 상향 또는 고객 납기 재협의`] : []),
    ...(blocked.length ? ['부족 자재 긴급 발주 또는 대체 일정'] : []),
    ...(merges.length ? [`${name(ds, 'products', merges[0].productId)} 통합 작업지시 생성 여부`] : []),
  ];
  return {
    ...base('planning', 'AI 생산 브리핑', nowIso, '유한 능력 스케줄러 결과 요약 — 외부 AI 미연결'),
    headline: risks.length ? `이번 주 생산 회의 안건 ${decisions.length}건 — 지연 위험 ${risks.length}건부터 다루세요.` : '이번 주는 납기 위험 없이 계획대로 진행 가능합니다.',
    points,
    decisions: decisions.length ? decisions : ['특이 결정 없음 — 계획 유지'],
    actions: [{ label: '작업지시 목록', to: 'planning?tab=workorders' }, ...(blocked.length ? [{ label: '재고·발주', to: 'inventory' }] : [])],
    basis: ['공정별 일 처리능력', '작업지시·주문 약속일', '자재 재고·리드타임', '통합 생산 경제성'],
  };
}

// ------------------------------------------------------------------------- 견적
export function quoteBriefing(ds: DataSet, nowIso: string, input: { quoteId: string; analyses: (QuoteLineAnalysis | null)[]; lines: { productId: string; qty: number; unitPrice: number }[]; promised: string | null }): Briefing {
  const q = ds.quotes[input.quoteId];
  const cust = customerInsights(ds, nowIso).find((c) => c.customerId === q.customerId);
  // same window as the Evidence KPI (last 90 days, per negotiation chain) so the two screens agree
  const convTo = toLocalDate(nowIso, ds.settings.timezone);
  const convFrom = addDays(convTo, -89);
  const conv = quoteConversion(ds, convFrom, convTo, nowIso);
  const points: Briefing['points'] = [];
  const issues: string[] = [];
  let promiseConflict = false;
  let latestShip: string | null = null;
  const requested = q.requestId ? ds.requests[q.requestId]?.requestedDueDate ?? null : null;
  input.lines.forEach((l, i) => {
    const a = input.analyses[i];
    if (!a) return;
    const m = marginBp(l.unitPrice, a.cost.unitCost);
    const pos = l.unitPrice >= a.suggestedPrice ? '제안가 이상' : `제안가(${a.suggestedPrice.toLocaleString('ko-KR')}원)보다 ${(a.suggestedPrice - l.unitPrice).toLocaleString('ko-KR')}원 낮음`;
    points.push({ text: `${name(ds, 'products', l.productId)} ${l.qty.toLocaleString('ko-KR')}개 × ${l.unitPrice.toLocaleString('ko-KR')}원 — 원가 ${a.cost.unitCost.toLocaleString('ko-KR')}원, 마진 ${bpToPct(m)} (${pos})`, tone: m === null || m < ds.settings.minMarginBp ? 'danger' : 'success' });
    if (a.feasibility.meetsRequest === false) issues.push(`${name(ds, 'products', l.productId)}: 고객 요청 납기 ${a.feasibility.requestedDate} 불가(예상 출하 ${a.feasibility.shipDate ?? '미정'})`);
    // the same rule quote.submit applies: the PROMISED date must be on or after the expected ship date
    if (input.promised && (!a.feasibility.shipDate || a.feasibility.shipDate > input.promised)) {
      promiseConflict = true;
      issues.push(`${name(ds, 'products', l.productId)}: 약속 납기 ${input.promised}보다 예상 출하(${a.feasibility.shipDate ?? '계획 범위 밖'})가 늦어 제출 시 납기 충돌 확인이 필요합니다`);
    }
    if (a.feasibility.shipDate && (!latestShip || a.feasibility.shipDate > latestShip)) latestShip = a.feasibility.shipDate;
    if (!a.canMakeNow) issues.push(`${name(ds, 'products', l.productId)}: 현재 재고로 ${a.recipeRedacted ? `약 ${roughText(a.producibleNow)}` : `${a.producibleNow.toLocaleString('ko-KR')}개`}만 생산 가능(${a.limitingMaterialId ? `${name(ds, 'materials', a.limitingMaterialId)} 조달 필요` : '원재료 조달 필요 — 구매 담당 확인'})`);
  });
  for (const t of issues) points.push({ text: t, tone: 'warning' });
  if (cust) points.push({ text: `${cust.name}: 주문 ${cust.orders}건 · 누적 ${formatKRWCompact(cust.revenue)} · 견적 ${cust.quotesSent}건 발송${cust.marginBp !== null ? ` · 평균 마진 ${bpToPct(cust.marginBp)}` : ''}` });
  if (conv.rateBp !== null) points.push({ text: `최근 90일 회사 견적 전환율 ${bpToPct(conv.rateBp, 2)} (${convFrom} ~ ${convTo}, 결론 난 협상 ${conv.decided}건 기준 — 실증 화면과 같은 공식)` });
  const total = input.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0);
  const lowest = input.analyses.reduce<number | null>((min, a, i) => (a ? Math.min(min ?? Infinity, marginBp(input.lines[i].unitPrice, a.cost.unitCost) ?? -Infinity) : min), null);
  const custName = name(ds, 'customers', q.customerId);
  const draft = [
    `${custName} 담당자님, 요청하신 견적을 보내드립니다.`,
    ...input.lines.map((l) => `· ${name(ds, 'products', l.productId)} ${l.qty.toLocaleString('ko-KR')}개 — 단가 ${l.unitPrice.toLocaleString('ko-KR')}원(VAT 별도)`),
    promiseConflict || !input.promised
      ? `· 납기: 협의 필요 — 현재 생산 일정상 ${latestShip ? `${latestShip} 출하 예정` : '일정 확인 후 안내'}입니다`
      : `· 납기: ${input.promised}${requested && input.promised > requested ? ` (요청하신 ${requested}보다 늦어 조정 가능 여부를 함께 안내드립니다)` : ''}`,
    `· 견적 유효기간: ${q.validUntil}`,
    '수량이나 납기 조정이 필요하시면 이 화면에서 수정 요청을 남겨 주세요.',
  ].join('\n');
  return {
    ...base('quote', 'AI 견적 코멘트', nowIso, '원가·납기·거래처 이력 규칙 평가 + 문구 템플릿 — 외부 AI 미연결'),
    headline: lowest === null ? '원가 정보가 없어 가격 평가를 할 수 없습니다.' : lowest < ds.settings.minMarginBp ? `최저 마진 ${bpToPct(lowest)}로 기준 미달 — 발송 전 대표 승인이 필요합니다. 견적 총액 ${formatKRW(total)}.${promiseConflict ? ' 약속 납기도 다시 정해야 합니다.' : ''}` : promiseConflict ? `마진 기준은 충족하지만(최저 ${bpToPct(lowest)}) 약속 납기가 예상 출하일보다 빨라 이대로는 제출할 수 없습니다 — 납기를 ${latestShip ?? '다시'} 이후로 조정하세요.` : `마진 기준을 충족합니다(최저 ${bpToPct(lowest)}). ${issues.length ? '다만 납기·자재 확인이 필요합니다.' : input.promised ? '바로 제출할 수 있습니다.' : '약속 납기를 입력하면 제출할 수 있습니다.'}`,
    points,
    decisions: ['최종 단가 확정', '약속 납기 확정(위험 인지 시 사유 기록)', '발송 여부'],
    actions: [],
    draft: { label: '고객 안내 문구 초안', text: draft },
    basis: ['원가 계산(배합·포장·공정·손실)', '스케줄러 예상 출하일', '거래처 주문·견적 이력', '전환율(협상 체인 단위)'],
  };
}

// ------------------------------------------------------------------------- 품질
export function qualityBriefing(ds: DataSet, nowIso: string, opts: { money?: boolean } = {}): Briefing {
  const { formatKRWCompact } = money(opts.money !== false);
  const today = toLocalDate(nowIso, ds.settings.timezone);
  const from = addDays(today, -29);
  const pareto = defectPareto(ds, from, today);
  const copq = costOfPoorQuality(ds, from, today);
  const focus = conditionFocus(ds);
  const cond = focus?.cv ?? null;
  const condName = focus ? focus.label : '';
  const flagged = cond?.bins.find((b) => b.flag === 'high');
  const pendingIns = Object.values(ds.inspections).filter((i) => i.status === 'pending' || i.status === 'failed');
  const top = pareto[0];
  const points: Briefing['points'] = [];
  if (top) points.push({ text: `불량 1위 원인: ${top.cause} ${top.qty.toLocaleString('ko-KR')}개 (전체의 ${bpToPct(top.shareBp)})${pareto[1] ? ` · 2위 ${pareto[1].cause} ${bpToPct(pareto[1].shareBp)}` : ''}`, tone: 'warning' });
  if (flagged && cond) points.push({ text: `조건 신호: ${condName} ${flagged.label}${focus?.unit ?? ''} 구간 불량률 ${bpToPct(flagged.rateBp)} — 전체 평균 ${bpToPct(cond.overallRateBp)}의 1.5배 이상 (배치 ${flagged.batches}건, 인과관계는 미확정)`, tone: 'danger' });
  else if (cond) points.push({ text: `${condName} 구간별 불량률에 뚜렷한 차이 없음(표본 3배치 미만 구간은 판단 보류)` });
  if (opts.money !== false) points.push({ text: `최근 30일 품질 손실 ${formatKRWCompact(copq.total)} — 재작업 ${formatKRWCompact(copq.reworkCost)}, 폐기·공정불량 ${formatKRWCompact(copq.scrapCost)}${copq.cancelledBatchCost ? `, 취소 배치 ${formatKRWCompact(copq.cancelledBatchCost)}` : ''}` });
  else if (copq.reworkUnits || copq.scrapUnits) points.push({ text: `최근 30일 재작업 ${copq.reworkUnits.toLocaleString('ko-KR')}개 · 폐기·공정불량 ${copq.scrapUnits.toLocaleString('ko-KR')}개 (손실 금액은 권한상 표시 안 함)` });
  if (pendingIns.length) points.push({ text: `판정·처리 대기 검사 ${pendingIns.length}건 — 대기 중에는 포장·출하가 멈춥니다`, tone: 'warning' });
  const nextFocus = flagged ? `${condName} ${flagged.label}${focus?.unit ?? ''} 구간 관리 기준 재확인` : top ? `“${top.cause}” 발생 공정 점검` : null;
  return {
    ...base('quality', 'AI 품질 브리핑', nowIso, '파레토 + 조건 구간 통계(표본 수 병기) — 외부 AI 미연결'),
    headline: nextFocus ? `이번 주 품질 과제 1개: ${nextFocus}` : '최근 30일 기록된 불량이 없습니다.',
    points,
    decisions: ['원인 판정(현장 확인 후)', '작업 표준·조건 변경 여부', '대기 검사 처리 순서'],
    actions: [{ label: '불량 원인 분석', to: 'quality' }],
    draft: nextFocus ? { label: '현장 점검표', text: [`[이번 주 품질 점검] ${nextFocus}`, `1. ${top ? `${top.cause} 발생 LOT의 공정 조건 기록 확인` : '공정 조건 기록 확인'}`, `2. ${flagged ? `${condName} ${flagged.label}${focus?.unit ?? ''} 구간 작업 시 ${focus?.label ?? '조건'} 기록 주기 단축` : '설비·원료 LOT 변경 이력 확인'}`, '3. 재발 시 검사 표본 확대, 결과는 공정 실적 메모에 기록', '※ 위 신호는 통계적 경향이며 원인 판정은 품질 담당이 합니다.'].join('\n') } : undefined,
    basis: ['공정 실적 불량 수량·원인(30일)', `공정 조건(${condName || '기록된 조건'}) 구간별 불량률`, '검사 처리 기록'],
  };
}

// ------------------------------------------------------------------------- 재고·구매
export function inventoryBriefing(ds: DataSet, nowIso: string, opts: { money?: boolean } = {}): Briefing {
  const { formatKRW, formatKRWCompact } = money(opts.money !== false);
  const reorder = reorderSuggestions(ds, nowIso).filter((r) => r.urgency !== 'ok');
  const aged = agedStock(ds, nowIso).sort((a, b) => b.value - a.value);
  const pos = stockPositions(ds, 'material');
  const planned = Object.values(ds.workOrders).filter((w) => w.status === 'planned');
  const blocking = new Map<string, number>();
  for (const w of planned) for (const s of shortagesFor(ds, w.productId, w.qty, pos)) blocking.set(s.materialId, (blocking.get(s.materialId) ?? 0) + s.shortBy);
  const total = reorder.reduce((s, r) => s + r.estimatedCost, 0);
  const show = opts.money !== false;
  const points: Briefing['points'] = reorder.slice(0, 5).map((r) => ({ text: `${r.materialName}: ${qty(r.suggestedQty, r.unit)} 발주 제안${show ? `(약 ${formatKRWCompact(r.estimatedCost)})` : ''} — 가용 ${qty(r.available, r.unit)}, 리드타임 ${r.leadTimeDays}일${r.coverDays !== null ? `, ${r.coverDays}일분 남음` : ''}`, tone: r.urgency === 'critical' ? 'danger' : 'warning' }));
  for (const [id, short] of blocking) points.push({ text: `생산 차단: ${name(ds, 'materials', id)} ${qty(short, ds.materials[id]?.unit ?? 'kg')} 부족으로 작업지시를 시작할 수 없습니다`, tone: 'danger' });
  if (aged.length) points.push({ text: `장기·만료 임박 재고 ${aged.length}건${show ? `, 금액 ${formatKRWCompact(aged.reduce((s, a) => s + a.value, 0))}` : ''} — 가장 큰 건 ${aged[0].name} LOT ${aged[0].lotNo}(${aged[0].ageDays}일)` });
  return {
    ...base('inventory', 'AI 구매 브리핑', nowIso, '재발주점·계획 수요·리드타임 규칙 — 외부 AI 미연결'),
    headline: reorder.length ? `이번 주 발주 ${reorder.length}종${show ? `, 예상 ${formatKRWCompact(total)}` : ''}. ${blocking.size ? `생산을 막는 자재 ${blocking.size}종부터 처리하세요.` : ''}` : '이번 주 추가 발주가 필요한 원재료가 없습니다.',
    points: points.length ? points : [{ text: '모든 원재료가 재발주점 위에 있습니다.', tone: 'success' }],
    decisions: ['발주 확정 품목·수량', '공급사·납기 확인', '장기 재고 소진(우선 투입) 여부'],
    actions: [{ label: '발주 관리', to: 'inventory' }],
    draft: reorder.length ? { label: '구매 요청서 초안', text: ['[이번 주 원재료 발주 요청]', ...reorder.map((r) => `· ${r.materialName} ${qty(r.suggestedQty, r.unit)}${show ? ` — 예상 ${formatKRW(r.estimatedCost)}` : ''} (${r.urgency === 'critical' ? '긴급' : '이번 주'})`), ...(show ? [`합계 ${formatKRW(total)}`, '※ 금액은 현재 표준 단가 기준 추정이며, 확정 단가는 공급사 견적으로 갱신합니다.'] : ['※ 금액은 구매 담당이 표준 단가로 채웁니다.'])].join('\n') } : undefined,
    basis: ['원장 기반 재고·예약', '평균 사용량·계획 수요', '리드타임·안전재고', '로트 입고일·유통기한'],
  };
}

// ------------------------------------------------------------------------- 배합 (TYPE A)
export function formulationBriefing(ds: DataSet, nowIso: string, input: { title: string; candidates: CandidateResult[]; targets: Partial<Record<PropertyKey, { min?: number; max?: number }>>; targetCostPerKg: number | null; money?: boolean }): Briefing {
  const showCost = input.money !== false;
  // without cost access the order must not encode cost either: ties break by code, and no "cheapest" pick
  const tie = (a: CandidateResult, b: CandidateResult) => (showCost ? a.costPerKg - b.costPerKg : a.code.localeCompare(b.code));
  const ranked = [...input.candidates].filter((c) => c.verdict !== 'mismatch').sort((a, b) => (a.verdict === b.verdict ? (b.passCount - a.passCount) || tie(a, b) : a.verdict === 'verified_match' ? -1 : 1));
  const firstCost = ranked[0]?.costPerKg ?? null;
  // a "cost-saving" candidate must actually be cheaper than the first pick
  const cheapestUntested = showCost && firstCost !== null ? [...input.candidates].filter((c) => c.verdict === 'needs_test' && c.violations.length === 0 && c.costPerKg < firstCost).sort((a, b) => a.costPerKg - b.costPerKg)[0] : undefined;
  const meetsTargetCost = showCost && input.targetCostPerKg ? ranked.filter((c) => c.costPerKg <= input.targetCostPerKg!).length : null;
  const points: Briefing['points'] = ranked.slice(0, 3).map((c, i) => {
    const unverified = c.checks.filter((k) => k.status === 'unverified').map((k) => PROPERTY_META[k.key].label);
    return { text: `${i + 1}순위 ${c.code} — ${showCost ? `kg당 ${c.costPerKg.toLocaleString('ko-KR')}원` : '원가 비공개'}${showCost && input.targetCostPerKg ? (c.costPerKg <= input.targetCostPerKg ? ' (목표 원가 충족)' : ` (목표보다 ${(c.costPerKg - input.targetCostPerKg).toLocaleString('ko-KR')}원 높음)`) : ''} · ${c.verdict === 'verified_match' ? '검토 완료 시험으로 목표 충족' : `미검증 항목: ${unverified.join(', ') || '없음'}`}`, tone: c.verdict === 'verified_match' ? 'success' : 'warning' };
  });
  const excluded = input.candidates.filter((c) => c.verdict === 'mismatch').length;
  if (excluded) points.push({ text: `제외 ${excluded}건 — 목표 미달 시험 결과 또는 규칙 위반(용도별 금지 원료·배합 범위)` });
  points.push({ text: showCost ? '주의: 이 순위는 검토 완료된 시험값과 원가만으로 계산했습니다. 시험하지 않은 물성은 예측하지 않습니다.' : '주의: 이 순위는 검토 완료된 시험값만으로 계산했습니다(원가는 권한상 반영·표시하지 않음). 시험하지 않은 물성은 예측하지 않습니다.', tone: 'neutral' });
  const measure = Object.keys(input.targets).map((k) => `${PROPERTY_META[k as PropertyKey].label}(목표 ${formatRange(input.targets[k as PropertyKey], ` ${PROPERTY_META[k as PropertyKey].unit}`)})`);
  const first = ranked[0];
  return {
    ...base('formulation', 'AI 시험 우선순위', nowIso, '검증 데이터·원가 기반 순위 규칙 — 물성 예측 없음, 외부 AI 미연결'),
    headline: first ? `${input.title}: 먼저 ${first.code}${cheapestUntested && cheapestUntested.code !== first.code ? `, 원가 절감 후보로 ${cheapestUntested.code}(kg당 ${(firstCost! - cheapestUntested.costPerKg).toLocaleString('ko-KR')}원 낮음)` : ''}를 시험하시길 권합니다.${meetsTargetCost === 0 ? ` 단, 모든 후보가 목표 원가(kg당 ${input.targetCostPerKg!.toLocaleString('ko-KR')}원)보다 높습니다 — 목표 원가 재협의 또는 원료 대체 검토가 필요합니다.` : ''}` : '조건을 만족할 수 있는 후보가 없습니다 — 목표 또는 제외 조건을 다시 확인하세요.',
    points,
    decisions: ['시험할 후보 선택·시험 계획 등록', '측정 항목 확정', '승인권자 검토 일정'],
    actions: [{ label: '시험 목록', to: 'experiments' }],
    draft: first ? { label: '연구원 메모 초안', text: [`[${input.title}] 시험 계획 메모`, `· 1차 시험: ${first.code}${cheapestUntested && cheapestUntested.code !== first.code ? ` / 원가 후보 ${cheapestUntested.code}` : ''}`, `· 측정 항목: ${measure.join(', ') || '제품 규격 항목'}`, '· 판정: 검토 완료된 결과만 승인 근거로 사용(입력자와 검토자 분리)', '· 미검증 물성은 시험 전 고객에게 약속하지 않음'].join('\n') } : undefined,
    basis: [...(showCost ? ['후보별 kg당 원가(현재 단가)'] : []), '검토 완료 실험 결과', '목표 물성·제외 조건', '배합 범위 규칙'],
  };
}

// ------------------------------------------------------------------------- 고객 요청 회신
export function replyBriefing(ds: DataSet, nowIso: string, requestId: string): Briefing {
  const r = ds.requests[requestId];
  const custName = name(ds, 'customers', r.customerId);
  const lines = r.lines.map((l) => {
    const f = assessFeasibility(ds, l.productId, l.qty, r.requestedDueDate, nowIso);
    return { l, f };
  });
  const points: Briefing['points'] = lines.map(({ l, f }) => ({ text: `${name(ds, 'products', l.productId)} ${l.qty.toLocaleString('ko-KR')}개 — 예상 출하 ${f.shipDate ?? '계산 불가'}${!f.shipDate ? ' (생산 계획 범위 밖 — 수량 분할 검토)' : r.requestedDueDate ? (f.meetsRequest === false ? ` (희망 ${r.requestedDueDate} 불가)` : ` (희망 ${r.requestedDueDate} 가능)`) : ''}`, tone: f.meetsRequest === false || !f.shipDate ? 'warning' : 'success' }));
  // development requests: answer with the stated requirement and the linked project's real stage
  const prj = r.linkedProjectId ? ds.projects[r.linkedProjectId] : null;
  const req = r.requirement;
  const targetText = req ? Object.entries(req.targets).map(([k, v]) => `${PROPERTY_META[k as PropertyKey]?.label ?? k} ${formatRange(v, ` ${PROPERTY_META[k as PropertyKey]?.unit ?? ''}`)}`).join(', ') : '';
  const prjStage = prj ? (STAGE_LABEL[prj.status] ?? prj.status) : null;
  const tests = prj ? Object.values(ds.experiments).filter((e) => e.projectId === prj.id && e.status !== 'cancelled') : [];
  if (req) points.push({ text: `요구조건: ${targetText || '물성 조건 없음'}${req.excludedTags.length ? ` · 제외 조건 ${req.excludedTags.length}개` : ''}` });
  if (prj) points.push({ text: `연결 과제 ${prj.code}: ${prjStage} · 시험 ${tests.length}건(검토 완료 ${tests.filter((e) => e.status === 'reviewed').length}건)`, tone: 'neutral' });
  if (!lines.length && !req) points.push({ text: `문의 내용: ${r.message.slice(0, 80)}${r.message.length > 80 ? '…' : ''}` });
  const waitedH = Math.round((new Date(nowIso).getTime() - new Date(r.createdAt).getTime()) / 3_600_000);
  // response-time rule: the explicit due time, or the company SLA counted from submission
  const overdue = r.dueBy ? new Date(r.dueBy).getTime() < new Date(nowIso).getTime() : waitedH >= ds.settings.requestSlaHours && !r.answeredAt;
  points.push({ text: `접수 후 ${waitedH.toLocaleString('ko-KR')}시간 경과${overdue ? ` — 응답 기준(${ds.settings.requestSlaHours}시간) 초과` : ''}`, tone: overdue ? 'danger' : 'neutral' });
  // the requester field often already contains the company name — never greet "가온창호 가온창호 구매담당님"
  const baseName = custName.replace(/\(가상\)/g, '').trim();
  const who = r.requesterName ? (baseName && r.requesterName.includes(baseName) ? r.requesterName : `${custName} ${r.requesterName}`) : `${custName} 담당자`;
  const body: string[] =
    r.type === 'development'
      ? [
          `· 요청하신 조건(${targetText || '요구 물성'})을 기준으로 검토하고 있습니다.`,
          prj ? `· 현재 진행 단계: ${prjStage}${tests.length ? ` — 시험 ${tests.length}건 진행·완료` : ''}. 시험 결과가 확인되면 결과와 다음 일정을 바로 안내드리겠습니다.` : '· 담당 연구원이 배정되면 개발 가능 여부와 예상 일정을 안내드리겠습니다.',
          '· 시험으로 확인되기 전의 물성은 확정 사양으로 안내드리지 않습니다.',
        ]
      : lines.length
        ? lines.map(({ l, f }) => `· ${name(ds, 'products', l.productId)} ${l.qty.toLocaleString('ko-KR')}개: ${f.shipDate ? `${f.shipDate} 출하 가능${r.requestedDueDate && f.meetsRequest === false ? `(희망하신 ${r.requestedDueDate}보다 늦어 일정 조정을 협의드리고자 합니다)` : ''}` : '생산 일정 확인 후 다시 안내드리겠습니다'}`)
        : ['· 문의하신 내용은 담당 부서에서 확인 중이며, 확인되는 대로 상세히 안내드리겠습니다.'];
  const priceLine = r.type === 'quote' || r.type === 'reorder' ? '· 단가는 견적서로 별도 안내드리며, 이 포털에서 바로 확인하실 수 있습니다.' : r.type === 'sample' ? '· 샘플 발송 일정이 정해지면 이 포털의 요청 상세에서 확인하실 수 있습니다.' : '';
  const draft = [`${who}님, 문의 주셔서 감사합니다.`, ...body, priceLine, '추가로 필요하신 자료(TDS·성적서)가 있으면 말씀해 주세요.'].filter(Boolean).join('\n');
  return {
    ...base('reply', 'AI 회신 초안', nowIso, '스케줄러 출하일 + 회신 템플릿 — 외부 AI 미연결'),
    headline: `${custName}의 ${r.code} 요청에 대한 회신 초안을 만들었습니다. 확인·수정 후 보내세요.`,
    points,
    decisions: ['문안 수정', '회신 발송 또는 견적 작성'],
    actions: [],
    draft: { label: '회신 문안 초안', text: draft },
    basis: ['요청 품목·수량·희망 납기', '스케줄러 예상 출하일', '응답 기준 시간'],
  };
}

export function briefingAsText(b: Briefing): string {
  return [`[${b.title}] ${b.headline}`, ...b.points.map((p) => `- ${p.text}`), b.decisions.length ? `결정 필요: ${b.decisions.join(' / ')}` : '', `(${b.method} · ${b.generatedAt.slice(0, 16).replace('T', ' ')} 기준)`].filter(Boolean).join('\n');
}

