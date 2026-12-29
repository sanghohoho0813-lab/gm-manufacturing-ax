import type { DataSet, ISODateTime, Recommendation } from './types';
import { addDays, toLocalDate } from './calendar';
import { defectByStep } from './engines/quality';

/**
 * B-06 (round 6): did the indicator a recommendation was about change after it was adopted?
 *
 * A before/after COMPARISON of the same indicator over the same length of time (N days before adoption vs the N
 * days after) — never a causal claim: other things change too (orders, staff, season). Fixed rules, no model.
 * Types without an indicator that can be read from records say so instead of inventing one.
 */
export type EffectVerdict = 'improved' | 'worsened' | 'same' | 'waiting' | 'insufficient' | 'no_metric';

export interface RecommendationEffect {
  verdict: EffectVerdict;
  /** what was measured, in plain words */
  metric: string;
  /** shown values (already formatted), null when not measured */
  before: string | null;
  after: string | null;
  /** how the indicator is better (for the reader) */
  betterWhen: 'lower' | 'higher' | 'outcome' | null;
  /** short explanation: sample sizes, days left, why not measured */
  note: string;
  /** the comparison window in days (7 or 14); 0 = an outcome check (one result, not a time window) */
  days: number;
}

export const EFFECT_VERDICT_LABEL: Record<EffectVerdict, string> = {
  improved: '좋아짐',
  worsened: '나빠짐',
  same: '변화 거의 없음',
  waiting: '측정 대기',
  insufficient: '판단할 자료 부족',
  no_metric: '자동 측정 지표 없음',
};

/** Changes smaller than this (relative) are "same" — small moves are noise at these sample sizes. */
const SAME_BAND = 0.1;
const MIN_SAMPLES = 3;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function compare(before: number, after: number, betterWhen: 'lower' | 'higher', floor = 1e-9): EffectVerdict {
  const base = Math.max(Math.abs(before), floor);
  if (Math.abs(after - before) / base < SAME_BAND || (before === 0 && after === 0)) return 'same';
  const lower = after < before;
  return (betterWhen === 'lower') === lower ? 'improved' : 'worsened';
}

/**
 * 3rd red team P2: counts (days below safety, requests+orders) are judged only with at least MIN_SAMPLES events in
 * the two windows together and a change of 2 or more — 0 → 1 is not "better" or "worse"; the base is at least 1.
 */
function compareCounts(before: number, after: number, betterWhen: 'lower' | 'higher'): EffectVerdict | 'insufficient' {
  if (before + after < MIN_SAMPLES) return 'insufficient';
  if (Math.abs(after - before) < 2) return 'same';
  return compare(before, after, betterWhen, 1);
}

/** Outcome checks (one result, not a time window) are shown once — `days: 0`. */
export const OUTCOME_TYPES = new Set(['late_risk', 'quote_followup']);

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const hours = (h: number) => (h >= 48 ? `${(h / 24).toFixed(1)}일` : `${h.toFixed(1)}시간`);

/** On-hand of one material at the END of each day in [from, to) (ledger as of that moment). */
function daysBelowSafety(ds: DataSet, materialId: string, fromMs: number, toMs: number): { below: number; days: number } {
  const safety = ds.materials[materialId]?.safetyStock ?? 0;
  const entries = ds.ledger.filter((l) => l.itemType === 'material' && l.itemId === materialId).map((l) => ({ t: Date.parse(l.occurredAt), d: l.onHandDelta })).sort((a, b) => a.t - b.t);
  let i = 0;
  let bal = 0;
  let below = 0;
  let days = 0;
  for (let end = fromMs + DAY; end <= toMs; end += DAY) {
    while (i < entries.length && entries[i].t < end) bal += entries[i++].d;
    days++;
    if (bal < safety) below++;
  }
  return { below, days };
}

/**
 * The effect check of one adopted recommendation, `days` after adoption (7 or 14). Before = the same number of
 * days right before adoption.
 */
export function recommendationEffect(ds: DataSet, rec: Recommendation, nowIso: ISODateTime, days: 7 | 14): RecommendationEffect {
  const base = { days, before: null, after: null, betterWhen: null } as const;
  if (!rec.adoptedAt) return { ...base, verdict: 'waiting', metric: '채택 전', note: '채택한 추천만 확인합니다.' };
  const t0 = Date.parse(rec.adoptedAt);
  const now = Date.parse(nowIso);
  const fromMs = t0 - days * DAY;
  const toMs = t0 + days * DAY;
  const left = Math.ceil((toMs - now) / DAY);
  const inBefore = (iso: string | null | undefined) => !!iso && Date.parse(iso) >= fromMs && Date.parse(iso) < t0;
  const inAfter = (iso: string | null | undefined) => !!iso && Date.parse(iso) >= t0 && Date.parse(iso) < toMs;

  switch (rec.type) {
    case 'reorder': {
      const metric = `${ds.materials[rec.subjectId]?.name ?? '원료'} 안전재고 미만 일수`;
      if (left > 0) return { ...base, verdict: 'waiting', metric, betterWhen: 'lower', note: `채택 ${days}일 뒤에 확인합니다(${left}일 남음).` };
      const b = daysBelowSafety(ds, rec.subjectId, fromMs, t0);
      const a = daysBelowSafety(ds, rec.subjectId, t0, toMs);
      const v = compareCounts(b.below, a.below, 'lower');
      return { days, metric, betterWhen: 'lower', before: `${b.below}/${b.days}일`, after: `${a.below}/${a.days}일`, verdict: v, note: v === 'insufficient' ? `부족했던 날이 적어(전후 합 ${b.below + a.below}일, ${MIN_SAMPLES}일 이상 필요) 판단하지 않습니다.` : '하루 끝 재고(원장 기준)가 안전재고보다 적었던 날 수' };
    }
    case 'inspection': {
      const metric = '검사 대기 시간(평균)';
      if (left > 0) return { ...base, verdict: 'waiting', metric, betterWhen: 'lower', note: `채택 ${days}일 뒤에 확인합니다(${left}일 남음).` };
      // 3rd red team P2: each window counts waiting only up to its own end (before: adoption, after: +N days), so an
      // item still open is not given more time in one window than the other
      const wait = (created: string, done: string | null, end: number) => (Math.min(done ? Date.parse(done) : Infinity, end, now) - Date.parse(created)) / HOUR;
      const b = Object.values(ds.inspections).filter((i) => inBefore(i.createdAt) && i.status !== 'cancelled').map((i) => wait(i.createdAt, i.inspectedAt, t0));
      const a = Object.values(ds.inspections).filter((i) => inAfter(i.createdAt) && i.status !== 'cancelled').map((i) => wait(i.createdAt, i.inspectedAt, toMs));
      if (b.length < MIN_SAMPLES || a.length < MIN_SAMPLES) return { ...base, verdict: 'insufficient', metric, betterWhen: 'lower', note: `비교할 검사 수가 적습니다(전 ${b.length}건 · 후 ${a.length}건, 각 ${MIN_SAMPLES}건 이상 필요).` };
      return { days, metric, betterWhen: 'lower', before: hours(mean(b)), after: hours(mean(a)), verdict: compare(mean(b), mean(a), 'lower'), note: `검사 전 ${b.length}건 · 후 ${a.length}건(각 기간이 끝날 때까지 기다린 시간으로 계산)` };
    }
    case 'request_backlog': {
      const metric = '요청 첫 응답까지 걸린 시간(평균)';
      if (left > 0) return { ...base, verdict: 'waiting', metric, betterWhen: 'lower', note: `채택 ${days}일 뒤에 확인합니다(${left}일 남음).` };
      const resp = (r: { createdAt: string; receivedAt: string | null; answeredAt: string | null }, end: number) => {
        const first = r.receivedAt ?? r.answeredAt;
        return (Math.min(first ? Date.parse(first) : Infinity, end, now) - Date.parse(r.createdAt)) / HOUR;
      };
      const b = Object.values(ds.requests).filter((r) => inBefore(r.createdAt)).map((r) => resp(r, t0));
      const a = Object.values(ds.requests).filter((r) => inAfter(r.createdAt)).map((r) => resp(r, toMs));
      if (b.length < MIN_SAMPLES || a.length < MIN_SAMPLES) return { ...base, verdict: 'insufficient', metric, betterWhen: 'lower', note: `비교할 요청 수가 적습니다(전 ${b.length}건 · 후 ${a.length}건, 각 ${MIN_SAMPLES}건 이상 필요).` };
      return { days, metric, betterWhen: 'lower', before: hours(mean(b)), after: hours(mean(a)), verdict: compare(mean(b), mean(a), 'lower'), note: `요청 전 ${b.length}건 · 후 ${a.length}건(각 기간이 끝날 때까지 기다린 시간으로 계산)` };
    }
    case 'condition': {
      const metric = `${ds.settings.processSteps.find((s) => s.id === rec.subjectId)?.name ?? '공정'} 불량률`;
      if (left > 0) return { ...base, verdict: 'waiting', metric, betterWhen: 'lower', note: `채택 ${days}일 뒤에 확인합니다(${left}일 남음).` };
      const d = (from: number, to: number) => defectByStep(ds, toLocalDate(new Date(from).toISOString()), addDays(toLocalDate(new Date(to).toISOString()), -1)).find((x) => x.key === rec.subjectId);
      const b = d(fromMs, t0);
      const a = d(t0, toMs);
      if (!b || !a || b.rateBp === null || a.rateBp === null || b.batches < MIN_SAMPLES || a.batches < MIN_SAMPLES) return { ...base, verdict: 'insufficient', metric, betterWhen: 'lower', note: `비교할 배치가 적습니다(전 ${b?.batches ?? 0} · 후 ${a?.batches ?? 0}배치, 각 ${MIN_SAMPLES}배치 이상 필요).` };
      return { days, metric, betterWhen: 'lower', before: `${(b.rateBp / 100).toFixed(1)}%`, after: `${(a.rateBp / 100).toFixed(1)}%`, verdict: compare(b.rateBp, a.rateBp, 'lower'), note: `전 ${b.batches}배치 · 후 ${a.batches}배치(공정 실적 기준)` };
    }
    case 'late_risk': {
      const o = ds.orders[rec.subjectId];
      const metric = `${o?.code ?? '주문'} 납기 결과`;
      if (!o) return { ...base, days: 0, verdict: 'insufficient', metric, note: '주문 기록이 없습니다.' };
      const firstShip = o.shipmentIds.map((id) => ds.shipments[id]).filter((s) => s?.shippedAt).map((s) => s!.shippedAt!).sort()[0];
      const before = `예상 ${rec.inputs['최대지연일'] ?? '?'}일 지연`;
      if (o.status === 'cancelled') return { ...base, days: 0, verdict: 'insufficient', metric, betterWhen: 'outcome', before, note: '주문이 취소되었습니다.' };
      if (firstShip) {
        const late = Math.round((Date.parse(`${toLocalDate(firstShip)}T00:00:00Z`) - Date.parse(`${o.promisedDate}T00:00:00Z`)) / DAY);
        return { days: 0, metric, betterWhen: 'outcome', before, after: late <= 0 ? '납기 안에 출하' : `${late}일 늦게 출하`, verdict: late <= 0 ? 'improved' : 'worsened', note: '첫 출하일 기준' };
      }
      if (o.promisedDate < toLocalDate(nowIso)) return { days: 0, metric, betterWhen: 'outcome', before, after: '납기 지남(미출하)', verdict: 'worsened', note: '약속 납기가 지났는데 아직 출하 전입니다.' };
      return { ...base, days: 0, verdict: 'waiting', metric, betterWhen: 'outcome', before, note: `약속 납기(${o.promisedDate})가 지나면 확인합니다.` };
    }
    case 'customer_followup': {
      const metric = '그 고객의 새 요청·주문 건수';
      if (left > 0) return { ...base, days: 0, verdict: 'waiting', metric, betterWhen: 'higher', note: `채택 ${days}일 뒤에 확인합니다(${left}일 남음).` };
      const count = (inWin: (iso: string) => boolean) =>
        Object.values(ds.requests).filter((r) => r.customerId === rec.subjectId && inWin(r.createdAt)).length + Object.values(ds.orders).filter((o) => o.customerId === rec.subjectId && !o.replacementOf && inWin(o.placedAt)).length;
      const b = count(inBefore);
      const a = count(inAfter);
      const v = compareCounts(b, a, 'higher');
      return { days: 0, metric, betterWhen: 'higher', before: `${b}건`, after: `${a}건`, verdict: v, note: v === 'insufficient' ? `건수가 적어(전후 합 ${a + b}건, ${MIN_SAMPLES}건 이상 필요) 판단하지 않습니다.` : '요청과 주문을 합친 건수(대체품 주문 제외) — 2건 이상 차이만 판단' };
    }
    case 'quote_followup': {
      const q = ds.quotes[rec.subjectId];
      const metric = `${q?.code ?? '견적'} 결과`;
      if (!q) return { ...base, days: 0, verdict: 'insufficient', metric, note: '견적 기록이 없습니다.' };
      if (q.status === 'accepted') return { days: 0, metric, betterWhen: 'outcome', before: '만료 임박', after: '수락됨', verdict: 'improved', note: '' };
      if (q.status === 'declined' || q.status === 'expired') return { days: 0, metric, betterWhen: 'outcome', before: '만료 임박', after: q.status === 'declined' ? '거절됨' : '만료됨', verdict: 'worsened', note: '' };
      return { ...base, days: 0, verdict: 'waiting', metric, betterWhen: 'outcome', before: '만료 임박', note: '고객 회신 전입니다.' };
    }
    default:
      return { ...base, verdict: 'no_metric', metric: '—', note: '이 추천은 기록에서 자동으로 잴 지표가 아직 없습니다 — 실행 결과 메모로 남겨 주세요.' };
  }
}

/** Adopted recommendations of the last `sinceDays` days, newest adoption first. */
export function adoptedRecommendations(ds: DataSet, nowIso: ISODateTime, sinceDays = 60): Recommendation[] {
  const from = Date.parse(nowIso) - sinceDays * DAY;
  return Object.values(ds.recommendations)
    .filter((r) => r.adoptedAt && Date.parse(r.adoptedAt) >= from && ['adopted', 'executed', 'result_recorded'].includes(r.status))
    .sort((a, b) => (b.adoptedAt ?? '').localeCompare(a.adoptedAt ?? ''));
}
