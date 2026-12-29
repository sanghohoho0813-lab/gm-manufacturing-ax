import { describe, expect, it } from 'vitest';
import { AI_BURST_RULE, QUOTE_TIERS_PER_PRODUCT, aiBursts, aiCallKindOf, describeAiCall, qtyBucket, type AiCallRecord } from '@/domain/aiAudit';
import { runAiAction } from '@/domain/ai/actions';
import { seedTypeB } from '@/seed/typeB';

const NOW = '2026-12-29T06:00:00.000Z';
const at = (minAgo: number) => new Date(Date.parse(NOW) - minAgo * 60_000).toISOString();
const rec = (memberId: string, minAgo: number, qty = 100, kind: AiCallRecord['kind'] = 'quote_analysis'): AiCallRecord => ({
  id: `${memberId}-${minAgo}-${qty}`, at: at(minAgo), memberId, memberName: memberId, role: 'sales', kind, productIds: ['p1'], qtyBuckets: [qtyBucket(qty)], outcome: 'ok',
});

describe('B-16 AI call audit rules', () => {
  it('quantity ranges (1-2-5 scale), never exact quantities', () => {
    expect(qtyBucket(1)).toBe('1');
    expect(qtyBucket(99)).toBe('50~99');
    expect(qtyBucket(100)).toBe('100~199');
    expect(qtyBucket(1_000)).toBe('1천~2천 미만');
    expect(qtyBucket(9_999)).toBe('5천~1만 미만');
    expect(qtyBucket(10_000)).toBe('1만~2만 미만');
    expect(qtyBucket(5_000_000)).toBe('10만 이상');
    expect(qtyBucket(0)).toBe('확인 불가');
    expect(qtyBucket(Number.NaN)).toBe('확인 불가');
    // a sweep inside one thousand-range is still visible as several ranges
    expect(new Set([1_000, 3_000, 6_000, 9_000].map(qtyBucket)).size).toBe(3);
  });

  it('describes only products and quantity ranges (bounded, no free text)', () => {
    const d = describeAiCall('quote_analysis', { lines: [{ productId: 'p1', qty: 1234, unitPrice: 999 }, { productId: 42, qty: 'x' }], requestedDate: '2026-12-31', note: '비밀' });
    expect(d).toEqual({ productIds: ['p1', '?'], qtyBuckets: ['1천~2천 미만', '확인 불가'] });
    expect(JSON.stringify(d)).not.toContain('999');
    const many = describeAiCall('quote', { lines: Array.from({ length: 50 }, (_, i) => ({ productId: `p${i}`, qty: i + 1 })) });
    expect(many.productIds).toHaveLength(20);
    expect(describeAiCall('dashboard', { spot: 'dashboard' })).toEqual({ productIds: [], qtyBuckets: [] });
    expect(aiCallKindOf({ spot: 'planning' })).toBe('planning');
    expect(aiCallKindOf({ spot: '__proto__' })).toBe('unknown');
    expect(aiCallKindOf({ spot: 'quote_analysis' })).toBe('unknown');
    expect(aiCallKindOf(null)).toBe('unknown');
  });

  it(`quantity sweep: ${AI_BURST_RULE.distinctQty} different product·quantity ranges within ${AI_BURST_RULE.windowMinutes} minutes by ONE member`, () => {
    const qtys = [1, 3, 7, 15, 30, 70, 150, 300];
    const below = qtys.slice(0, AI_BURST_RULE.distinctQty - 1).map((q, i) => rec('a', i, q));
    expect(aiBursts(below, NOW)).toEqual([]);
    const hit = qtys.slice(0, AI_BURST_RULE.distinctQty).map((q, i) => rec('a', i, q));
    const b = aiBursts(hit, NOW);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ memberId: 'a', reason: 'quantity_sweep', qtyRanges: AI_BURST_RULE.distinctQty, products: 1 });
    // spread over an hour → not a burst
    expect(aiBursts(qtys.map((q, i) => rec('c', i * 12, q)), NOW)).toEqual([]);
    // two members are never added together
    expect(aiBursts([...qtys.slice(0, 3).map((q, i) => rec('x', i, q)), ...qtys.slice(3, 6).map((q, i) => rec('y', i, q))], NOW)).toEqual([]);
    // older than the look-back window → not warned
    expect(aiBursts(qtys.map((q, i) => rec('o', AI_BURST_RULE.lookbackHours * 60 + 10 + i * 0.1, q)), NOW)).toEqual([]);
  });

  it('(red team) ordinary quote editing is not a warning: many analyses of the SAME quantities (price edits, refreshes) add nothing', () => {
    const edits = Array.from({ length: 40 }, (_, i) => rec('s', i * 0.2, i % 2 ? 1_000 : 1_200)); // one line, price changes
    expect(aiBursts(edits, NOW)).toEqual([]);
  });

  it(`heavy AI-button use: ${AI_BURST_RULE.calls} AI calls within ${AI_BURST_RULE.windowMinutes} minutes (quote analysis not counted) — said as possibly normal`, () => {
    const ai = Array.from({ length: AI_BURST_RULE.calls }, (_, i) => ({ ...rec('m', i * 0.5, 0, 'dashboard'), productIds: [], qtyBuckets: [] }));
    expect(aiBursts(ai.slice(1), NOW)).toEqual([]);
    expect(aiBursts(ai, NOW)[0]).toMatchObject({ memberId: 'm', reason: 'many_calls', count: AI_BURST_RULE.calls });
    // a sweep outranks heavy use and is listed first
    const sweep = [1, 3, 7, 15, 30, 70, 150].map((q, i) => rec('a', i, q));
    expect(aiBursts([...ai, ...sweep], NOW).map((x) => [x.memberId, x.reason])).toEqual([['a', 'quantity_sweep'], ['m', 'many_calls']]);
  });

  it('re-review R7b: one quote with many products, or a 3-line quote edited once, is not a quantity sweep', () => {
    const multi = (memberId: string, minAgo: number, lines: [string, number][]): AiCallRecord => ({ ...rec(memberId, minAgo), productIds: lines.map((l) => l[0]), qtyBuckets: lines.map((l) => qtyBucket(l[1])) });
    expect(aiBursts([multi('q', 1, [['p1', 10], ['p2', 30], ['p3', 70], ['p4', 150], ['p5', 300], ['p6', 700]])], NOW)).toEqual([]);
    expect(aiBursts([multi('q', 2, [['p1', 10], ['p2', 300], ['p3', 7000]]), multi('q', 1, [['p1', 30], ['p2', 700], ['p3', 15000]])], NOW)).toEqual([]);
  });

  it('re-review R7: probing INSIDE one quantity range is caught by volume (600 analyses × 20 lines, or 400 a day)', () => {
    const inside = Array.from({ length: 600 }, (_, i) => ({ ...rec('v', 9 - i * 0.015, 1_000 + (i % 900)), productIds: Array(20).fill('p1'), qtyBuckets: Array(20).fill(qtyBucket(1_500)) }));
    const b = aiBursts(inside, NOW);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ memberId: 'v', reason: 'many_quotes' });
    expect(b[0].quoteLines).toBeGreaterThanOrEqual(AI_BURST_RULE.quoteLines);
    // slow and steady all day (below the 10-minute limits) is still seen over the look-back period
    const day = Array.from({ length: AI_BURST_RULE.dayQuoteCalls }, (_, i) => rec('d', i * 3, 1_200));
    expect(aiBursts(day, NOW)[0]).toMatchObject({ memberId: 'd', reason: 'many_quotes', quoteCalls: AI_BURST_RULE.dayQuoteCalls });
    expect(aiBursts(day.slice(1), NOW)).toEqual([]);
  });

  it('re-review R10: 14,000 records from one member are checked quickly (one pass, not O(n·window))', () => {
    const flood = Array.from({ length: 14_000 }, (_, i) => rec('f', i / 60, 1_000 + (i % 7))); // 1 per second
    const t = performance.now();
    const b = aiBursts(flood, NOW);
    expect(performance.now() - t).toBeLessThan(1_500);
    expect(b[0]).toMatchObject({ memberId: 'f', reason: 'many_quotes' });
  });

  it('(red team) one ordinary 6-step volume quote is NOT a quantity sweep; two different 6-step sweeps of one product are', () => {
    const tiers = (memberId: string, minAgo: number, qtys: number[]): AiCallRecord => ({ ...rec(memberId, minAgo), id: `${memberId}-${minAgo}`, productIds: qtys.map(() => 'p1'), qtyBuckets: qtys.map(qtyBucket) });
    expect(aiBursts([tiers('a', 1, [100, 300, 700, 1_500, 3_000, 7_000])], NOW)).toEqual([]);
    const b = aiBursts([tiers('a', 3, [1, 3, 7, 15, 30, 70]), tiers('a', 1, [150, 300, 700, 1_500, 3_000, 7_000])], NOW);
    expect(b[0]).toMatchObject({ reason: 'quantity_sweep', wholeDay: false, qtyRanges: 12 });
  });

  it('(red team) a SLOW sweep — 12 ranges of one product over 3 hours, never 7 in 10 minutes — is caught over the whole day', () => {
    const qtys = [1, 3, 7, 15, 30, 70, 150, 300, 700, 1_500, 3_000, 7_000];
    const slow = qtys.map((q, i) => rec('s', i * 15, q)); // one every 15 minutes
    const b = aiBursts(slow, NOW);
    expect(b[0]).toMatchObject({ memberId: 's', reason: 'quantity_sweep', wholeDay: true, qtyRanges: 12 });
    // ordinary day: one product quoted in a handful of ranges is fine
    expect(aiBursts(qtys.slice(0, AI_BURST_RULE.dayDistinctQty - 1).map((q, i) => rec('n', i * 15, q)), NOW)).toEqual([]);
  });

  it('(red team) many lines of one product in one analysis are refused, so a curve cannot be probed point by point', () => {
    const ds = seedTypeB('2026-11-30T01:00:00.000Z');
    const pid = Object.keys(ds.products)[0];
    const actor = { tenantId: 'demo-sme', memberId: 'sme_u_owner', role: 'owner' as const, name: '대표' };
    const lines = (n: number) => Array.from({ length: n }, (_, i) => ({ productId: pid, qty: 1_000 + i * 37, unitPrice: 5_000 }));
    const q = Object.values(ds.quotes)[0];
    const run = (n: number) => () => runAiAction(ds, actor as never, '2026-11-30T01:00:00.000Z', { spot: 'quote', quoteId: q.id, lines: lines(n), promised: null });
    expect(run(QUOTE_TIERS_PER_PRODUCT + 1)).toThrow(/수량 단계는/);
    expect(run(QUOTE_TIERS_PER_PRODUCT)).not.toThrow();
  });

  it('(red team) the daily-count title is labelled as a daily count, not next to a 10-minute line count', () => {
    const many = Array.from({ length: AI_BURST_RULE.dayQuoteCalls }, (_, i) => rec('d', i * 3, 100));
    const b = aiBursts(many, NOW);
    expect(b[0]).toMatchObject({ reason: 'many_quotes', wholeDay: true, dayQuoteCalls: AI_BURST_RULE.dayQuoteCalls });
  });
});
