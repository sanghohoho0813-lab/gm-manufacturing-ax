import { describe, expect, it } from 'vitest';
import { seedTypeB } from '@/seed/typeB';
import { seedTypeA } from '@/seed/typeA';
import { stockPositions, reorderSuggestions, agedStock, producibleQty } from '@/domain/engines/inventory';
import { buildSchedule, lateRisks } from '@/domain/engines/scheduling';
import { mergeSuggestions } from '@/domain/engines/batching';
import { moneyKpis } from '@/domain/kpi';
import { coachCandidates } from '@/domain/coach';
import { customerInsights } from '@/domain/engines/crm';
import { conditionVariance, costOfPoorQuality } from '@/domain/engines/quality';

const NOW = '2026-11-30T01:00:00.000Z';

describe('TYPE B seed integrity', () => {
  const ds = seedTypeB(NOW);
  it('has no negative on-hand or available stock', () => {
    for (const p of Object.values(stockPositions(ds, 'material'))) {
      expect(p.onHand, ds.materials[p.itemId].name).toBeGreaterThanOrEqual(0);
    }
    for (const p of Object.values(stockPositions(ds, 'product'))) expect(p.onHand).toBeGreaterThanOrEqual(0);
  });
  it('produces a scenario the engines can explain', () => {
    const sched = buildSchedule(ds, NOW);
    const risks = lateRisks(ds, NOW, sched);
    const reorder = reorderSuggestions(ds, NOW);
    const merges = mergeSuggestions(ds, NOW);
    const kpis = moneyKpis(ds, NOW);
    const coach = coachCandidates(ds, NOW);
    console.log('orders', Object.keys(ds.orders).length, 'WOs', Object.keys(ds.workOrders).length, 'ledger', ds.ledger.length);
    console.log('risks', risks.map((r) => `${r.orderCode}:${r.lateDays}:${r.cause}`));
    console.log('reorder', reorder.map((r) => `${r.materialName}:${r.urgency}:${r.suggestedQty}`));
    console.log('merge', merges.map((m) => `${m.productId}:${m.netBenefit}:${m.recommended}`));
    console.log('kpis', kpis.map((k) => `${k.contract.key}=${k.value} n=${k.n}`));
    console.log('coach', coach.map((c) => `${c.type}:${c.title}`));
    console.log('aged', agedStock(ds, NOW).map((a) => `${a.name}:${a.reason}:${a.ageDays}`));
    console.log('cust', customerInsights(ds, NOW).map((c) => `${c.name}:${c.status}:${c.avgIntervalDays}`));
    console.log('cond', JSON.stringify(conditionVariance(ds, 'mix', 'temperatureC', [20, 25, 30, 35, 40]).bins));
    console.log('copq', costOfPoorQuality(ds).total);
    console.log('producible NS-400', producibleQty(ds, 'sme_pr400'));
    expect(risks.length).toBeGreaterThan(0);
    expect(reorder.some((r) => r.urgency === 'critical')).toBe(true);
    expect(merges.some((m) => m.recommended)).toBe(true);
    expect(coach.length).toBeGreaterThan(3);
  });
});

describe('round 6 (B-07 finding): every LOT in the demo data is received before it is used — both companies, any date', () => {
  for (const [name, make] of [['누리실링', seedTypeB], ['지엠코리아', seedTypeA]] as const) {
    for (const now of [NOW, '2026-12-29T06:00:00.000Z']) {
      it(`${name} @ ${now.slice(0, 10)}: no outflow before its LOT's receipt, no LOT below zero at any time`, () => {
        const ds = make(now);
        const firstIn = new Map<string, string>();
        for (const e of ds.ledger) {
          if (e.onHandDelta <= 0) continue;
          const k = `${e.itemType}|${e.itemId}|${e.lotNo}`;
          if (!firstIn.has(k) || e.occurredAt < firstIn.get(k)!) firstIn.set(k, e.occurredAt);
        }
        const early = ds.ledger.filter((e) => e.onHandDelta < 0 && !(firstIn.get(`${e.itemType}|${e.itemId}|${e.lotNo}`)! <= e.occurredAt));
        expect(early.map((e) => `${e.kind} ${e.itemId} ${e.lotNo} ${e.occurredAt}`)).toEqual([]);
        // running balance per LOT in time order never dips below zero (what LIVE's per-LOT check enforces at commit)
        const run = new Map<string, number>();
        for (const e of [...ds.ledger].filter((x) => x.onHandDelta !== 0).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || b.onHandDelta - a.onHandDelta)) {
          const k = `${e.itemType}|${e.itemId}|${e.lotNo}`;
          const v = (run.get(k) ?? 0) + e.onHandDelta;
          run.set(k, v);
          expect(v, k).toBeGreaterThanOrEqual(0);
        }
        // a work order's consumed LOTs are the LOTs its issue rows took
        for (const wo of Object.values(ds.workOrders)) {
          for (const c of wo.consumedLots) expect(ds.ledger.some((e) => e.refId === wo.id && e.kind === 'issue' && e.lotNo === c.lotNo && e.itemId === c.materialId), `${wo.code} ${c.lotNo}`).toBe(true);
        }
      });
    }
  }
});
