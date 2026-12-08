import type { QuoteLineAnalysis } from '@/domain/engines/quoteAnalysis';
import { diffDays, formatLocalDate } from '@/domain/calendar';
import { marginBp } from '@/domain/money';

/**
 * The quote's decision facts in one place (v5.3 UX): margin vs the minimum, ship date vs the date the
 * customer asked for, and material availability. Presentation only — every number comes from the
 * engine analyses (quoteAnalysis), nothing is estimated here.
 */
export type DecisionTone = 'ok' | 'warn' | 'neutral';
export interface DecisionItem {
  key: 'margin' | 'due' | 'material';
  label: string;
  text: string;
  tone: DecisionTone;
}
export interface QuoteDecision {
  items: DecisionItem[];
  /** One short line for the phone action bar ("마진 15.2%(기준 −2.8%p) · 납기 3일 늦음 · 원재료 부족"). */
  short: string;
  needsApproval: boolean;
}

export function quoteDecision(
  lines: { qty: number; unitPrice: number }[],
  analyses: (QuoteLineAnalysis | null)[],
  minMarginBp: number,
  dueLabel: '고객 요청' | '약속',
  /** false once the quote is approved/sent: the "승인 필요" consequence no longer applies */
  approvalOpen = true,
): QuoteDecision | null {
  if (!lines.length || analyses.length !== lines.length || analyses.some((a) => !a)) return null;
  const as = analyses as QuoteLineAnalysis[];
  const items: DecisionItem[] = [];
  const short: string[] = [];

  // the approval rule is per line (sales.ts quote.submit: ANY line below the minimum) → show the lowest line
  const margins = lines.map((l, i) => marginBp(l.unitPrice, as[i].cost.unitCost));
  const m = margins.some((x) => x === null) ? null : Math.min(...(margins as number[]));
  const needsApproval = m === null || m < minMarginBp;
  const name = lines.length > 1 ? '최저 품목 마진' : '마진';
  if (m === null) {
    items.push({ key: 'margin', label: '마진', text: '단가가 없어 계산할 수 없음', tone: 'warn' });
    short.push('마진 계산 불가');
  } else {
    // same precision for the margin, the minimum and the gap; 2 decimals when 1 decimal would make
    // different values look equal (e.g. 14.96% vs 15% must not read "15.0% … −0.0%p → 승인 필요")
    const dec = m !== minMarginBp && (m / 100).toFixed(1) === (minMarginBp / 100).toFixed(1) ? 2 : 1;
    const pct = (m / 100).toFixed(dec);
    const minShown = (minMarginBp / 100).toFixed(dec);
    // the gap is taken from the SHOWN numbers so the three always add up (17.8% vs 18.0% → −0.2%p)
    const gapText = `${m >= minMarginBp ? '+' : '−'}${Math.abs(Number(pct) - Number(minShown)).toFixed(dec)}%p`;
    items.push({ key: 'margin', label: '마진', text: `${name} ${pct}% · 최소 기준 ${minShown}% 대비 ${gapText}${needsApproval && approvalOpen ? ' → 대표 승인 필요' : ''}`, tone: needsApproval ? 'warn' : 'ok' });
    short.push(`마진 ${pct}%(${gapText})`);
  }

  const late = as.filter((a) => a.feasibility.meetsRequest === false);
  const requested = as.find((a) => a.feasibility.requestedDate)?.feasibility.requestedDate ?? null;
  // a line the scheduler cannot place has no ship date (meetsRequest is null then, not false):
  // never report "맞출 수 있음" for it — quote.submit rejects it as DUE_CONFLICT
  if (as.some((a) => !a.feasibility.shipDate)) {
    items.push({ key: 'due', label: '납기', text: `출하일 계산 불가 — 생산 계획 범위 안에 일정을 잡을 수 없는 수량입니다(수량을 나누거나 줄여 주세요)`, tone: 'warn' });
    short.push('출하일 계산 불가');
  } else if (late.length) {
    const days = Math.max(...late.map((a) => diffDays(a.feasibility.shipDate!, a.feasibility.requestedDate!)));
    const ship = late.map((a) => a.feasibility.shipDate).filter(Boolean).sort().pop();
    items.push({ key: 'due', label: '납기', text: `예상 출하 ${formatLocalDate(ship)} · ${dueLabel} ${formatLocalDate(requested)}보다 ${days}일 늦음`, tone: 'warn' });
    short.push(`납기 ${days}일 늦음`);
  } else if (requested) {
    items.push({ key: 'due', label: '납기', text: `${dueLabel} 납기 ${formatLocalDate(requested)} 맞출 수 있음`, tone: 'ok' });
    short.push('납기 가능');
  } else {
    items.push({ key: 'due', label: '납기', text: '요청 납기 없음 — 약속 납기를 정해 주세요', tone: 'neutral' });
  }

  if (as.some((a) => a.materialShort)) {
    items.push({ key: 'material', label: '원재료', text: '일부 부족 — 입고 후 착수(아래 품목 확인)', tone: 'warn' });
    short.push('원재료 부족');
  } else {
    items.push({ key: 'material', label: '원재료', text: '현재 재고로 생산 가능', tone: 'ok' });
  }
  return { items, short: short.join(' · '), needsApproval };
}
