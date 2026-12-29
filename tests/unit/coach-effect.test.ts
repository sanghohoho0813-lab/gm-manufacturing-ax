import { describe, expect, it } from 'vitest';
import { seedTypeB } from '@/seed/typeB';
import { seedTypeA } from '@/seed/typeA';
import { adoptedRecommendations, recommendationEffect } from '@/domain/coachEffect';
import { coachReview } from '@/domain/coach';
import type { Recommendation } from '@/domain/types';

const NOW = '2026-12-29T06:00:00.000Z';
const rec = (over: Partial<Recommendation>): Recommendation => ({
  id: 'r_t', tenantId: 'demo-sme', version: 1, createdAt: NOW, updatedAt: NOW, createdBy: 'x', updatedBy: 'x',
  key: 'k', type: 'reorder', title: 't', reason: '', expectedEffect: '', method: 'RULE', inputs: {}, role: 'purchasing', route: '/ax', subjectType: 'material', subjectId: 'sme_m01',
  priority: 1, status: 'adopted', exposedAt: NOW, adoptedAt: NOW, executedAt: null, resultAt: null, actionRef: null, dismissReason: null, resultNote: '', ...over,
} as Recommendation);

describe('B-06 effect check after adoption (before/after comparison, not a causal claim)', () => {
  it('waits until the window has passed; says how many days are left', () => {
    const ds = seedTypeB(NOW);
    const e = recommendationEffect(ds, rec({ adoptedAt: '2026-12-25T06:00:00.000Z' }), NOW, 7);
    expect(e.verdict).toBe('waiting');
    expect(e.note).toContain('3일 남음');
  });

  it('reorder: days below safety stock before vs after, read from the stock ledger', () => {
    const ds = seedTypeB(NOW);
    const m = ds.materials.sme_m01;
    // make the material sit below safety stock for the whole "before" week, then a receipt restores it
    const t0 = Date.parse('2026-12-10T06:00:00.000Z');
    const onHand = ds.ledger.filter((l) => l.itemType === 'material' && l.itemId === m.id && Date.parse(l.occurredAt) < t0 - 7 * 86_400_000).reduce((s, l) => s + l.onHandDelta, 0);
    ds.ledger = ds.ledger.filter((l) => !(l.itemType === 'material' && l.itemId === m.id && Date.parse(l.occurredAt) >= t0 - 7 * 86_400_000));
    const base = { ...ds.ledger.find((l) => l.itemType === 'material' && l.itemId === m.id)! };
    ds.ledger.push({ ...base, id: 'l_low', occurredAt: new Date(t0 - 7 * 86_400_000 + 1000).toISOString(), onHandDelta: -(onHand - (m.safetyStock - 1)) });
    ds.ledger.push({ ...base, id: 'l_rcv', occurredAt: new Date(t0 + 1000).toISOString(), onHandDelta: m.safetyStock * 2 });
    const e = recommendationEffect(ds, rec({ adoptedAt: new Date(t0).toISOString() }), NOW, 7);
    expect(e).toMatchObject({ verdict: 'improved', before: '7/7일', after: '0/7일', betterWhen: 'lower' });
  });

  it('too few samples → "insufficient", never a verdict from one or two points', () => {
    const ds = seedTypeB(NOW);
    for (const id of Object.keys(ds.inspections)) delete ds.inspections[id];
    const e = recommendationEffect(ds, rec({ type: 'inspection', subjectType: 'inspection', subjectId: '', adoptedAt: '2026-12-01T06:00:00.000Z' }), NOW, 7);
    expect(e.verdict).toBe('insufficient');
    expect(e.note).toContain('전 0건 · 후 0건');
  });

  it('late risk: judged on the order outcome (first shipment vs promised date)', () => {
    const ds = seedTypeB(NOW);
    const o = Object.values(ds.orders).find((x) => x.shipmentIds.some((id) => ds.shipments[id]?.shippedAt))!;
    const e = recommendationEffect(ds, rec({ type: 'late_risk', subjectType: 'order', subjectId: o.id, inputs: { 최대지연일: 3 } }), NOW, 7);
    expect(['improved', 'worsened']).toContain(e.verdict);
    expect(e.before).toBe('예상 3일 지연');
  });

  it('types without an indicator say so instead of inventing one', () => {
    const ds = seedTypeB(NOW);
    expect(recommendationEffect(ds, rec({ type: 'merge', adoptedAt: '2026-11-01T06:00:00.000Z' }), NOW, 14).verdict).toBe('no_metric');
  });

  it('the demo seeds hold past adoptions that are measured — and do not change the 7/14-day funnel', () => {
    for (const ds of [seedTypeB(NOW), seedTypeA(NOW)]) {
      const past = adoptedRecommendations(ds, NOW);
      expect(past.length).toBeGreaterThanOrEqual(3);
      for (const r of past) for (const d of [7, 14] as const) expect(recommendationEffect(ds, r, NOW, d).verdict).not.toBe('waiting');
      expect(coachReview(ds, NOW, 14).exposed).toBe(0);
    }
  });
});

describe('3rd red team P2: the effect check judges only what the stated rule allows', () => {
  it('customer follow-up 0 → 1 is “too few to judge”, not “좋아짐”; 1 → 4 is judged', () => {
    const ds = seedTypeB(NOW);
    const t0 = '2026-12-01T06:00:00.000Z';
    for (const r of Object.values(ds.requests)) if (r.customerId === 'sme_cu_c06' || r.customerId === 'sme_c06') delete ds.requests[r.id];
    for (const o of Object.values(ds.orders)) if (o.customerId === 'sme_c06') delete ds.orders[o.id];
    const r0 = rec({ type: 'customer_followup', subjectType: 'customer', subjectId: 'sme_c06', role: 'sales', adoptedAt: t0 });
    const anyReq = Object.values(seedTypeB(NOW).requests)[0];
    ds.requests.x1 = { ...anyReq, id: 'x1', customerId: 'sme_c06', createdAt: '2026-12-03T00:00:00.000Z' };
    expect(recommendationEffect(ds, r0, NOW, 7).verdict).toBe('insufficient');
    for (const [i, d] of ['2026-12-04', '2026-12-05', '2026-12-06'].entries()) ds.requests[`x${i + 2}`] = { ...anyReq, id: `x${i + 2}`, customerId: 'sme_c06', createdAt: `${d}T00:00:00.000Z` };
    expect(recommendationEffect(ds, r0, NOW, 7).verdict).toBe('improved');
  });

  it('outcome checks (late risk, quote follow-up) are one result with days = 0, not two time windows', () => {
    const ds = seedTypeB(NOW);
    const q = Object.values(ds.quotes).find((x) => x.status === 'accepted')!;
    const e = recommendationEffect(ds, rec({ type: 'quote_followup', subjectType: 'quote', subjectId: q.id, role: 'sales', adoptedAt: '2026-11-01T06:00:00.000Z' }), NOW, 7);
    expect(e.days).toBe(0);
    expect(e.verdict).toBe('improved');
  });

  it('waiting time: an item still open counts only up to the end of its own window', () => {
    const ds = seedTypeB(NOW);
    for (const id of Object.keys(ds.inspections)) delete ds.inspections[id];
    const tpl = Object.values(seedTypeB(NOW).inspections)[0];
    const t0 = Date.parse('2026-12-08T00:00:00.000Z');
    const iso = (ms: number) => new Date(ms).toISOString();
    // before window: 3 items created 1 day before adoption, still open → 24h each (capped at adoption), not 15 days
    for (let i = 0; i < 3; i++) ds.inspections[`b${i}`] = { ...tpl, id: `b${i}`, status: 'pending', createdAt: iso(t0 - 86_400_000), inspectedAt: null };
    // after window: 3 items done in 24h
    for (let i = 0; i < 3; i++) ds.inspections[`a${i}`] = { ...tpl, id: `a${i}`, status: 'passed', createdAt: iso(t0 + 86_400_000), inspectedAt: iso(t0 + 2 * 86_400_000) };
    const e = recommendationEffect(ds, rec({ type: 'inspection', subjectType: 'inspection', subjectId: 'x', role: 'quality', adoptedAt: iso(t0) }), NOW, 7);
    expect(e.before).toBe('24.0시간');
    expect(e.verdict).toBe('same');
  });
});
