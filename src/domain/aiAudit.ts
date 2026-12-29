import type { ISODateTime, Role } from './types';
import { AI_SPOTS, type AiSpotId } from '@/config/aiSpots';

/**
 * B-16 AI / quote-analysis call audit. Every call of an AI button or of the server quote analysis is
 * recorded with WHO (member, role), WHEN, WHAT (screen/function, products) and a quantity RANGE —
 * never the analysis result, prices or recipe. Owners and managers can review it and are warned when
 * one member makes many calls in a short time (e.g. a sales user trying many quantities to infer
 * material usage). The warning is a fixed rule (count in a time window), not an AI judgement.
 */
export type AiCallKind = AiSpotId | 'quote_analysis' | 'unknown';
export type AiCallOutcome = 'ok' | 'denied' | 'limited' | 'invalid' | 'error';

export interface AiCallRecord {
  id: string;
  at: ISODateTime;
  memberId: string;
  memberName: string;
  role: Role;
  kind: AiCallKind;
  productIds: string[];
  qtyBuckets: string[];
  outcome: AiCallOutcome;
}

export const AI_CALL_KINDS: AiCallKind[] = [...AI_SPOTS.map((s) => s.id), 'quote_analysis', 'unknown'];
export const AI_CALL_OUTCOMES: AiCallOutcome[] = ['ok', 'denied', 'limited', 'invalid', 'error'];

export const AI_CALL_KIND_LABEL: Record<AiCallKind, string> = {
  ...(Object.fromEntries(AI_SPOTS.map((s) => [s.id, s.label])) as Record<AiSpotId, string>),
  quote_analysis: '견적 원가·납기 분석',
  unknown: '알 수 없는 요청',
};

export const AI_CALL_OUTCOME_LABEL: Record<AiCallOutcome, string> = {
  ok: '실행',
  denied: '권한 없음(거부)',
  limited: '호출 한도 초과',
  invalid: '입력 오류',
  error: '오류',
};

/**
 * Quantity ranges on a 1-2-5 scale: fine enough to see "many different quantities" (a sweep from 1,000 to 9,000
 * spans three ranges), coarse enough not to log exact order sizes.
 */
const BUCKETS: [number, string][] = [
  [2, '1'],
  [5, '2~4'],
  [10, '5~9'],
  [20, '10~19'],
  [50, '20~49'],
  [100, '50~99'],
  [200, '100~199'],
  [500, '200~499'],
  [1_000, '500~999'],
  [2_000, '1천~2천 미만'],
  [5_000, '2천~5천 미만'],
  [10_000, '5천~1만 미만'],
  [20_000, '1만~2만 미만'],
  [50_000, '2만~5만 미만'],
  [100_000, '5만~10만 미만'],
  [Infinity, '10만 이상'],
];

export function qtyBucket(qty: number): string {
  if (!Number.isFinite(qty) || qty < 1) return '확인 불가';
  return BUCKETS.find(([lim]) => qty < lim)![1];
}

/** What a request asked about, bounded and without free text (names/notes are never logged). */
export function describeAiCall(kind: AiCallKind, raw: unknown): { productIds: string[]; qtyBuckets: string[] } {
  const lines = (() => {
    if (kind === 'quote_analysis') return (raw as { lines?: unknown } | null)?.lines;
    if (kind === 'quote') return (raw as { lines?: unknown } | null)?.lines;
    return null;
  })();
  if (!Array.isArray(lines)) return { productIds: [], qtyBuckets: [] };
  const picked = lines.slice(0, 20).map((l) => l as { productId?: unknown; qty?: unknown } | null);
  return {
    productIds: picked.map((l) => (typeof l?.productId === 'string' ? l.productId.slice(0, 80) : '?')),
    qtyBuckets: picked.map((l) => qtyBucket(Number(l?.qty))),
  };
}

export function aiCallKindOf(raw: unknown): AiCallKind {
  const spot = (raw as { spot?: unknown } | null)?.spot;
  return typeof spot === 'string' && (AI_CALL_KINDS as string[]).includes(spot) && spot !== 'quote_analysis' ? (spot as AiCallKind) : 'unknown';
}

/**
 * The warning rules (fixed, not an AI judgement), per member within any windowMinutes during the last lookbackHours:
 * - quantity_sweep: quote analyses / quote AI calls that asked about at least `distinctQty` different quantity ranges
 *   of ONE product — trying many quantities can be used to infer material usage. A quote with many products, or a
 *   few quantity edits, does not reach it (re-review R7b); repeating the same question adds nothing.
 * - many_quotes: very many quote analyses — at least `quoteCalls` analyses or `quoteLines` quantity lines in one
 *   window, or `dayQuoteCalls` analyses in the look-back period. Catches probing INSIDE one quantity range, which
 *   the ranges alone cannot show (re-review R7).
 * - many_calls: at least `calls` AI-button calls (quote analysis is counted by the rule above).
 * Computed with a sliding window and running counters: linear in the number of records (re-review R10).
 */
/**
 * Fixed warning rules. distinctQty is above what ONE analysis can ask (QUOTE_TIERS_PER_PRODUCT), so an ordinary
 * volume-tier quote never trips it (red team: a single 6-tier quote was flagged); dayDistinctQty catches a slow
 * sweep spread over hours (red team: 12 ranges over 30 minutes passed unnoticed).
 */
export const QUOTE_TIERS_PER_PRODUCT = 6;
export const AI_BURST_RULE = { windowMinutes: 10, calls: 12, distinctQty: 7, dayDistinctQty: 10, quoteCalls: 60, quoteLines: 240, dayQuoteCalls: 400, lookbackHours: 24 } as const;
export type AiBurstRule = { [K in keyof typeof AI_BURST_RULE]: number };
export type AiBurstReason = 'quantity_sweep' | 'many_quotes' | 'many_calls';
const REASON_RANK: Record<AiBurstReason, number> = { quantity_sweep: 3, many_quotes: 2, many_calls: 1 };

export interface AiBurst {
  memberId: string;
  memberName: string;
  role: Role;
  reason: AiBurstReason;
  /** calls inside that window (all kinds) */
  count: number;
  from: ISODateTime;
  to: ISODateTime;
  kinds: AiCallKind[];
  /** the most quantity ranges asked for ONE product in that window (quote functions) */
  qtyRanges: number;
  products: number;
  /** quote analyses / quantity lines in that window */
  quoteCalls: number;
  quoteLines: number;
  /** the rule that fired looked at the whole look-back (slow sweep / daily count), not one short window */
  wholeDay: boolean;
  /** quote analyses in the whole look-back */
  dayQuoteCalls: number;
}

const isQuoteKind = (k: AiCallKind) => k === 'quote_analysis' || k === 'quote';

/** Per member: the window with the highest score for each rule, found in one pass with running counters. */
function scan(sorted: AiCallRecord[], win: number, rule: AiBurstRule) {
  const ranges = new Map<string, Map<string, number>>(); // product → range → count in window
  let i = 0;
  let aiCalls = 0;
  let quoteCalls = 0;
  let quoteLines = 0;
  type Best = { i: number; j: number; score: number } | null;
  const best: { sweep: Best; quotes: Best; calls: Best } = { sweep: null, quotes: null, calls: null };
  const put = (r: AiCallRecord, d: 1 | -1) => {
    if (isQuoteKind(r.kind)) {
      quoteCalls += d;
      quoteLines += d * r.productIds.length;
      r.productIds.forEach((p, k) => {
        const m = ranges.get(p) ?? new Map<string, number>();
        const b = r.qtyBuckets[k] ?? '';
        const n = (m.get(b) ?? 0) + d;
        if (n > 0) m.set(b, n);
        else m.delete(b);
        if (m.size) ranges.set(p, m);
        else ranges.delete(p);
      });
    } else aiCalls += d;
  };
  const keep = (k: keyof typeof best, j: number, score: number) => {
    const b = best[k];
    if (!b || score > b.score) best[k] = { i, j, score };
  };
  for (let j = 0; j < sorted.length; j++) {
    const tj = Date.parse(sorted[j].at);
    while (tj - Date.parse(sorted[i].at) > win) put(sorted[i++], -1);
    put(sorted[j], 1);
    // only the products touched by record j can have reached a new maximum (exact — see the window argument in D-64)
    let sweep = 0;
    for (const p of sorted[j].productIds) sweep = Math.max(sweep, ranges.get(p)?.size ?? 0);
    if (isQuoteKind(sorted[j].kind)) {
      keep('sweep', j, sweep);
      keep('quotes', j, Math.max(quoteCalls / rule.quoteCalls, quoteLines / rule.quoteLines));
    } else keep('calls', j, aiCalls);
  }
  return best;
}

/** One entry per member who crossed a rule (most serious reason per member), most serious first. */
export function aiBursts(records: AiCallRecord[], nowIso: string, rule: AiBurstRule = AI_BURST_RULE): AiBurst[] {
  const now = Date.parse(nowIso);
  const since = now - rule.lookbackHours * 3_600_000;
  const win = rule.windowMinutes * 60_000;
  const byMember = new Map<string, AiCallRecord[]>();
  for (const r of records) {
    const t = Date.parse(r.at);
    if (!Number.isFinite(t) || t < since || t > now + 60_000) continue;
    const list = byMember.get(r.memberId);
    if (list) list.push(r);
    else byMember.set(r.memberId, [r]);
  }
  const out: AiBurst[] = [];
  for (const [memberId, list] of byMember) {
    const sorted = list.sort((a, b) => a.at.localeCompare(b.at));
    const b = scan(sorted, win, rule);
    const dayQuotes = sorted.filter((r) => isQuoteKind(r.kind)).length;
    // slow sweep: distinct ranges of ONE product over the whole look-back
    const dayRanges = new Map<string, Set<string>>();
    for (const r of sorted) if (isQuoteKind(r.kind)) r.productIds.forEach((p, k) => (dayRanges.get(p) ?? dayRanges.set(p, new Set()).get(p)!).add(r.qtyBuckets[k] ?? ''));
    let slow: { pid: string; n: number } | null = null;
    for (const [pid, set] of dayRanges) if (set.size >= rule.dayDistinctQty && (!slow || set.size > slow.n)) slow = { pid, n: set.size };
    let hit: { i: number; j: number } | null = null;
    let reason: AiBurstReason | null = null;
    let wholeDay = false;
    if (b.sweep && b.sweep.score >= rule.distinctQty) [hit, reason] = [b.sweep, 'quantity_sweep'];
    else if (slow) {
      const idx = sorted.map((r, k) => (r.productIds.includes(slow!.pid) && isQuoteKind(r.kind) ? k : -1)).filter((k) => k >= 0);
      [hit, reason, wholeDay] = [{ i: idx[0], j: idx[idx.length - 1] }, 'quantity_sweep', true];
    } else if (b.quotes && b.quotes.score >= 1) [hit, reason] = [b.quotes, 'many_quotes'];
    else if (dayQuotes >= rule.dayQuoteCalls) {
      const idx = sorted.map((r, k) => (isQuoteKind(r.kind) ? k : -1)).filter((k) => k >= 0);
      [hit, reason, wholeDay] = [{ i: idx[0], j: idx[idx.length - 1] }, 'many_quotes', true];
    } else if (b.calls && b.calls.score >= rule.calls) [hit, reason] = [b.calls, 'many_calls'];
    if (!hit || !reason) continue;
    const w = sorted.slice(hit.i, hit.j + 1);
    const per = new Map<string, Set<string>>();
    for (const r of w) if (isQuoteKind(r.kind)) r.productIds.forEach((p, k) => (per.get(p) ?? per.set(p, new Set()).get(p)!).add(r.qtyBuckets[k] ?? ''));
    const quotes = w.filter((r) => isQuoteKind(r.kind));
    out.push({
      memberId,
      memberName: w[w.length - 1].memberName,
      role: w[w.length - 1].role,
      reason,
      count: w.length,
      from: w[0].at,
      to: w[w.length - 1].at,
      kinds: [...new Set(w.map((r) => r.kind))],
      qtyRanges: Math.max(0, ...[...per.values()].map((x) => x.size)),
      products: new Set(w.flatMap((r) => r.productIds)).size,
      quoteCalls: quotes.length,
      quoteLines: quotes.reduce((s, r) => s + r.productIds.length, 0),
      wholeDay,
      dayQuoteCalls: dayQuotes,
    });
  }
  return out.sort((a, b) => REASON_RANK[b.reason] - REASON_RANK[a.reason] || b.count - a.count);
}
