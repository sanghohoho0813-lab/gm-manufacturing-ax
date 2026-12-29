import { describe, expect, it } from 'vitest';
import { AI_BURST_RULE, aiBursts, aiCallKindOf, describeAiCall, qtyBucket, type AiCallRecord } from '@/domain/aiAudit';

const NOW = '2026-12-29T06:00:00.000Z';
const at = (minAgo: number) => new Date(Date.parse(NOW) - minAgo * 60_000).toISOString();
const rec = (memberId: string, minAgo: number, qty = 100, kind: AiCallRecord['kind'] = 'quote_analysis'): AiCallRecord => ({
  id: `${memberId}-${minAgo}-${qty}`, at: at(minAgo), memberId, memberName: memberId, role: 'sales', kind, productIds: ['p1'], qtyBuckets: [qtyBucket(qty)], outcome: 'ok',
});

describe('B-16 AI call audit rules', () => {
  it('quantity ranges, never exact quantities', () => {
    expect(qtyBucket(1)).toBe('1~99');
    expect(qtyBucket(99)).toBe('1~99');
    expect(qtyBucket(100)).toBe('100~999');
    expect(qtyBucket(9_999)).toBe('1천~1만 미만');
    expect(qtyBucket(10_000)).toBe('1만~10만 미만');
    expect(qtyBucket(5_000_000)).toBe('10만 이상');
    expect(qtyBucket(0)).toBe('확인 불가');
    expect(qtyBucket(Number.NaN)).toBe('확인 불가');
  });

  it('describes only products and quantity ranges (bounded, no free text)', () => {
    const d = describeAiCall('quote_analysis', { lines: [{ productId: 'p1', qty: 1234, unitPrice: 999 }, { productId: 42, qty: 'x' }], requestedDate: '2026-12-31', note: '비밀' });
    expect(d).toEqual({ productIds: ['p1', '?'], qtyBuckets: ['1천~1만 미만', '확인 불가'] });
    expect(JSON.stringify(d)).not.toContain('999');
    const many = describeAiCall('quote', { lines: Array.from({ length: 50 }, (_, i) => ({ productId: `p${i}`, qty: i + 1 })) });
    expect(many.productIds).toHaveLength(20);
    expect(describeAiCall('dashboard', { spot: 'dashboard' })).toEqual({ productIds: [], qtyBuckets: [] });
    expect(aiCallKindOf({ spot: 'planning' })).toBe('planning');
    expect(aiCallKindOf({ spot: '__proto__' })).toBe('unknown');
    expect(aiCallKindOf({ spot: 'quote_analysis' })).toBe('unknown');
    expect(aiCallKindOf(null)).toBe('unknown');
  });

  it(`warns at ${AI_BURST_RULE.calls} calls within ${AI_BURST_RULE.windowMinutes} minutes by ONE member — not below, not spread out, not other members combined`, () => {
    const below = Array.from({ length: AI_BURST_RULE.calls - 1 }, (_, i) => rec('a', i * 0.5, 100 + i * 100));
    expect(aiBursts(below, NOW)).toEqual([]);
    const exactly = [...below, rec('a', 5.5, 7_000)];
    const b = aiBursts(exactly, NOW);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ memberId: 'a', count: AI_BURST_RULE.calls, products: 1 });
    expect(b[0].qtyRanges).toBeGreaterThanOrEqual(2);
    // the same number of calls spread over an hour is not a burst
    const spread = Array.from({ length: AI_BURST_RULE.calls }, (_, i) => rec('c', i * 6));
    expect(aiBursts(spread, NOW)).toEqual([]);
    // two members' calls are never added together
    const two = [...Array.from({ length: 8 }, (_, i) => rec('x', i)), ...Array.from({ length: 8 }, (_, i) => rec('y', i))];
    expect(aiBursts(two, NOW)).toEqual([]);
    // older than the look-back window → not warned
    const old = Array.from({ length: 20 }, (_, i) => rec('o', AI_BURST_RULE.lookbackHours * 60 + 10 + i * 0.1));
    expect(aiBursts(old, NOW)).toEqual([]);
    // busiest member first, one entry per member
    const both = [...exactly, ...Array.from({ length: 20 }, (_, i) => rec('z', 30 + i * 0.2))];
    expect(aiBursts(both, NOW).map((x) => [x.memberId, x.count])).toEqual([['z', 20], ['a', AI_BURST_RULE.calls]]);
  });
});
