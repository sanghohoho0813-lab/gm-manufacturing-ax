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
 * - quantity_sweep: quote analyses / quote AI calls that together asked about at least `distinctQty` different
 *   (product, quantity-range) combinations — trying many quantities can be used to infer material usage.
 *   Repeating the same question (price edits, a page refresh) adds nothing, so it is not counted.
 * - many_calls: at least `calls` AI-button calls (quote analysis excluded: it runs on its own while typing).
 */
export const AI_BURST_RULE = { windowMinutes: 10, calls: 12, distinctQty: 6, lookbackHours: 24 } as const;
export type AiBurstReason = 'quantity_sweep' | 'many_calls';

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
  /** different (product, quantity range) combinations asked for in that window (quote functions) */
  qtyRanges: number;
  products: number;
}

const isQuoteKind = (k: AiCallKind) => k === 'quote_analysis' || k === 'quote';
const signatures = (r: AiCallRecord) => (isQuoteKind(r.kind) ? r.productIds.map((p, k) => `${p}|${r.qtyBuckets[k] ?? ''}`) : []);

/** The window [i, j] with the highest score, among windows whose score reaches `min`. */
function busiest(sorted: AiCallRecord[], win: number, score: (w: AiCallRecord[]) => number, min: number): { i: number; j: number; score: number } | null {
  let best: { i: number; j: number; score: number } | null = null;
  let i = 0;
  for (let j = 0; j < sorted.length; j++) {
    while (Date.parse(sorted[j].at) - Date.parse(sorted[i].at) > win) i++;
    const v = score(sorted.slice(i, j + 1));
    if (v >= min && (!best || v > best.score)) best = { i, j, score: v };
  }
  return best;
}

/** One entry per member who crossed a rule (a quantity sweep outranks plain heavy use), most serious first. */
export function aiBursts(records: AiCallRecord[], nowIso: string, rule: { windowMinutes: number; calls: number; distinctQty: number; lookbackHours: number } = AI_BURST_RULE): AiBurst[] {
  const now = Date.parse(nowIso);
  const since = now - rule.lookbackHours * 3_600_000;
  const win = rule.windowMinutes * 60_000;
  const byMember = new Map<string, AiCallRecord[]>();
  for (const r of records) {
    const t = Date.parse(r.at);
    if (!Number.isFinite(t) || t < since || t > now + 60_000) continue;
    byMember.set(r.memberId, [...(byMember.get(r.memberId) ?? []), r]);
  }
  const out: AiBurst[] = [];
  for (const [memberId, list] of byMember) {
    const sorted = [...list].sort((a, b) => a.at.localeCompare(b.at));
    const sweep = busiest(sorted, win, (w) => new Set(w.flatMap(signatures)).size, rule.distinctQty);
    const heavy = sweep ? null : busiest(sorted, win, (w) => w.filter((r) => r.kind !== 'quote_analysis').length, rule.calls);
    const hit = sweep ?? heavy;
    if (!hit) continue;
    const w = sorted.slice(hit.i, hit.j + 1);
    out.push({
      memberId,
      memberName: w[w.length - 1].memberName,
      role: w[w.length - 1].role,
      reason: sweep ? 'quantity_sweep' : 'many_calls',
      count: w.length,
      from: w[0].at,
      to: w[w.length - 1].at,
      kinds: [...new Set(w.map((r) => r.kind))],
      qtyRanges: new Set(w.flatMap(signatures)).size,
      products: new Set(w.flatMap((r) => r.productIds)).size,
    });
  }
  return out.sort((a, b) => Number(b.reason === 'quantity_sweep') - Number(a.reason === 'quantity_sweep') || b.count - a.count);
}
