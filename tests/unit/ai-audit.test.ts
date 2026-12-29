import { describe, expect, it } from 'vitest';
import { AI_BURST_RULE, aiBursts, aiCallKindOf, describeAiCall, qtyBucket, type AiCallRecord } from '@/domain/aiAudit';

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
    const sweep = [1, 3, 7, 15, 30, 70].map((q, i) => rec('a', i, q));
    expect(aiBursts([...ai, ...sweep], NOW).map((x) => [x.memberId, x.reason])).toEqual([['a', 'quantity_sweep'], ['m', 'many_calls']]);
  });
});
