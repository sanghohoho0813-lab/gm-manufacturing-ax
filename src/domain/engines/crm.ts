import type { DataSet, LocalDate, Quote } from '../types';
import { addDays, diffDays, toLocalDate, dayNumber } from '../calendar';
import { marginBp, roundHalfUp } from '../money';
import { effectiveLines, orderAmount } from '../shipping';

/**
 * Customer & revenue growth analytics (RULE + descriptive statistics).
 *  - Reorder prediction: last order date + mean interval between orders (needs ≥ 3 orders for a
 *    prediction; with 2 orders the interval is shown as '참고' only).
 *  - Dormant: has history and no order within `dormantCustomerDays`.
 *  - Quote conversion: accepted / (accepted + declined + expired) — undecided quotes are excluded.
 */

export interface CustomerInsight {
  customerId: string;
  name: string;
  segment: string;
  orders: number;
  revenue: number;
  expectedMargin: number;
  marginBp: number | null;
  lastOrderDate: LocalDate | null;
  avgIntervalDays: number | null;
  intervalConfidence: 'ok' | 'reference' | 'none';
  nextExpectedDate: LocalDate | null;
  daysUntilNext: number | null;
  status: 'due_soon' | 'overdue' | 'dormant' | 'active' | 'new';
  quotesSent: number;
  quotesAccepted: number;
  conversionBp: number | null;
  upsellProductIds: string[];
  reasons: string[];
}

export function customerInsights(ds: DataSet, nowIso: string): CustomerInsight[] {
  const today = toLocalDate(nowIso, ds.settings.timezone);
  const bySegmentProducts = new Map<string, Map<string, Set<string>>>();
  const orderDates = new Map<string, LocalDate[]>();
  const revenue = new Map<string, number>();
  const margin = new Map<string, number>();
  const bought = new Map<string, Set<string>>();
  for (const o of Object.values(ds.orders)) {
    // a free replacement for a claim is not a re-order (2nd red team P2: it shortened the reorder cycle)
    if (o.status === 'cancelled' || o.replacementOf) continue;
    const d = toLocalDate(o.placedAt, ds.settings.timezone);
    (orderDates.get(o.customerId) ?? orderDates.set(o.customerId, []).get(o.customerId)!).push(d);
    let rev = 0;
    let cost = 0;
    for (const l of effectiveLines(o)) {
      rev += l.qty * l.unitPrice;
      cost += l.qty * l.unitCostSnapshot;
      (bought.get(o.customerId) ?? bought.set(o.customerId, new Set()).get(o.customerId)!).add(l.productId);
      const c = ds.customers[o.customerId];
      if (c) {
        const seg = bySegmentProducts.get(c.segment) ?? bySegmentProducts.set(c.segment, new Map()).get(c.segment)!;
        (seg.get(l.productId) ?? seg.set(l.productId, new Set()).get(l.productId)!).add(o.customerId);
      }
    }
    revenue.set(o.customerId, (revenue.get(o.customerId) ?? 0) + rev);
    margin.set(o.customerId, (margin.get(o.customerId) ?? 0) + (rev - cost));
  }
  const out: CustomerInsight[] = [];
  for (const c of Object.values(ds.customers)) {
    const dates = (orderDates.get(c.id) ?? []).sort();
    const reasons: string[] = [];
    let avg: number | null = null;
    let conf: CustomerInsight['intervalConfidence'] = 'none';
    if (dates.length >= 2) {
      const gaps: number[] = [];
      for (let i = 1; i < dates.length; i++) gaps.push(diffDays(dates[i], dates[i - 1]));
      avg = roundHalfUp(gaps.reduce((s, g) => s + g, 0) / gaps.length);
      conf = dates.length >= 3 ? 'ok' : 'reference';
    }
    const last = dates.length ? dates[dates.length - 1] : null;
    const next = last && avg && conf === 'ok' ? addDays(last, avg) : null;
    const daysUntil = next ? diffDays(next, today) : null;
    let status: CustomerInsight['status'] = dates.length ? 'active' : 'new';
    if (last && diffDays(today, last) > ds.settings.dormantCustomerDays) {
      status = 'dormant';
      reasons.push(`마지막 주문 후 ${diffDays(today, last)}일 동안 주문이 없습니다.`);
    } else if (daysUntil !== null && avg) {
      if (daysUntil < -Math.max(7, roundHalfUp(avg * 0.3))) {
        status = 'overdue';
        reasons.push(`평균 ${avg}일 주기로 주문했는데 예상일보다 ${-daysUntil}일 지났습니다.`);
      } else if (daysUntil <= 14) {
        status = 'due_soon';
        reasons.push(`평균 주문 주기(${avg}일) 기준 ${daysUntil >= 0 ? `${daysUntil}일 후` : `${-daysUntil}일 전`} 재주문 예상일입니다.`);
      }
    }
    const quotes = Object.values(ds.quotes).filter((q) => q.customerId === c.id);
    const decided = quotes.filter((q) => ['accepted', 'declined', 'expired'].includes(q.status));
    const accepted = decided.filter((q) => q.status === 'accepted').length;
    const seg = bySegmentProducts.get(c.segment);
    const mine = bought.get(c.id) ?? new Set<string>();
    const upsell: string[] = [];
    if (seg) {
      for (const [pid, buyers] of seg) {
        const others = [...buyers].filter((b) => b !== c.id).length;
        if (!mine.has(pid) && others >= 2 && ds.products[pid]?.status === 'active') upsell.push(pid);
      }
    }
    if (upsell.length && dates.length) reasons.push(`같은 업종 거래처 다수가 구매하는 제품 ${upsell.length}종을 아직 구매하지 않았습니다.`);
    const rev = revenue.get(c.id) ?? 0;
    out.push({
      customerId: c.id,
      name: c.name,
      segment: c.segment,
      orders: dates.length,
      revenue: rev,
      expectedMargin: margin.get(c.id) ?? 0,
      marginBp: marginBp(rev, rev - (margin.get(c.id) ?? 0)),
      lastOrderDate: last,
      avgIntervalDays: avg,
      intervalConfidence: conf,
      nextExpectedDate: next,
      daysUntilNext: daysUntil,
      status,
      quotesSent: quotes.filter((q) => q.sentAt).length,
      quotesAccepted: accepted,
      conversionBp: decided.length ? roundHalfUp((accepted / decided.length) * 10000) : null,
      upsellProductIds: upsell,
      reasons,
    });
  }
  return out.sort((a, b) => b.revenue - a.revenue);
}

export interface QuoteChain {
  rootId: string;
  quoteIds: string[];
  customerId: string;
  outcome: 'accepted' | 'declined' | 'expired' | null;
  decidedAt: string | null;
  source: Quote['source'];
}

/**
 * One negotiation = one chain of revisions (previousQuoteId). Its outcome is ACCEPTED if any
 * revision was accepted; otherwise DECLINED if any revision was declined (even if a new revision
 * is being drafted), EXPIRED if a sent quote passed its validity date; otherwise undecided.
 * This prevents "revise the declined quote" from removing a loss from the conversion rate.
 */
export function quoteChains(ds: DataSet, nowIso?: string): QuoteChain[] {
  const today = nowIso ? toLocalDate(nowIso, ds.settings.timezone) : null;
  const all = Object.values(ds.quotes);
  const rootOf = (q: Quote): Quote => {
    let cur = q;
    for (let i = 0; i < 50 && cur.previousQuoteId && ds.quotes[cur.previousQuoteId]; i++) cur = ds.quotes[cur.previousQuoteId];
    return cur;
  };
  const groups = new Map<string, Quote[]>();
  for (const q of all) {
    const r = rootOf(q).id;
    groups.set(r, [...(groups.get(r) ?? []), q]);
  }
  const out: QuoteChain[] = [];
  for (const [rootId, qs] of groups) {
    const acc = qs.find((q) => q.status === 'accepted');
    const declined = qs.filter((q) => q.status === 'declined' || (q.status === 'superseded' && !!q.declineReason)).sort((a, b) => (b.decidedAt ?? '').localeCompare(a.decidedAt ?? ''))[0];
    const expired = qs.filter((q) => q.status === 'expired' || (today !== null && q.status === 'sent' && q.validUntil < today)).sort((a, b) => b.validUntil.localeCompare(a.validUntil))[0];
    const active = qs.some((q) => ['draft', 'pending_approval', 'approved'].includes(q.status) || (q.status === 'sent' && (today === null || q.validUntil >= today)));
    let outcome: QuoteChain['outcome'] = null;
    let decidedAt: string | null = null;
    if (acc) {
      outcome = 'accepted';
      decidedAt = acc.decidedAt;
    } else if (declined) {
      // conservative: a decline counts until a later revision is actually ACCEPTED, so drafting a
      // revision can never remove a loss from the conversion rate
      outcome = 'declined';
      decidedAt = declined.decidedAt;
    } else if (expired && !active) {
      outcome = 'expired';
      decidedAt = expired.decidedAt ?? new Date(`${expired.validUntil}T23:59:59+09:00`).toISOString();
    }
    if (qs.every((q) => q.status === 'cancelled')) outcome = null;
    out.push({ rootId, quoteIds: qs.map((q) => q.id), customerId: qs[0].customerId, outcome, decidedAt, source: rootOf(qs[0]).source });
  }
  return out;
}

export function quoteConversion(ds: DataSet, from?: LocalDate, to?: LocalDate, nowIso?: string): { rateBp: number | null; accepted: number; decided: number } {
  const decided = quoteChains(ds, nowIso).filter((c) => {
    if (!c.outcome || !c.decidedAt) return false;
    const d = toLocalDate(c.decidedAt, ds.settings.timezone);
    return (!from || d >= from) && (!to || d <= to);
  });
  const accepted = decided.filter((c) => c.outcome === 'accepted').length;
  return { rateBp: decided.length ? roundHalfUp((accepted / decided.length) * 10000) : null, accepted, decided: decided.length };
}

export function monthlyRevenue(ds: DataSet, nowIso: string, months = 6): { month: string; revenue: number; orders: number }[] {
  const today = toLocalDate(nowIso, ds.settings.timezone);
  const keys: string[] = [];
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  for (let i = 0; i < months; i++) {
    keys.unshift(`${y}-${String(m).padStart(2, '0')}`);
    m--;
    if (m === 0) {
      m = 12;
      y--;
    }
  }
  const map = new Map(keys.map((k) => [k, { month: k, revenue: 0, orders: 0 }]));
  for (const o of Object.values(ds.orders)) {
    if (o.status === 'cancelled' || o.replacementOf) continue;
    const k = toLocalDate(o.placedAt, ds.settings.timezone).slice(0, 7);
    const row = map.get(k);
    if (!row) continue;
    row.revenue += orderAmount(o);
    row.orders += 1;
  }
  return [...map.values()];
}

export function isWithin(date: LocalDate, from: LocalDate, to: LocalDate): boolean {
  return dayNumber(date) >= dayNumber(from) && dayNumber(date) <= dayNumber(to);
}
