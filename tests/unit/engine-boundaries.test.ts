import { describe, expect, it } from 'vitest';
import { seedTypeA } from '@/seed/typeA';
import { seedTypeB } from '@/seed/typeB';
import { costBreakdown, priceImpact } from '@/domain/engines/costing';
import { allocateFifo, agedStock, averageDailyUsage, inventoryValue, lotBalances, producibleQty, reorderSuggestions, shortagesFor } from '@/domain/engines/inventory';
import { assessFeasibility, buildSchedule } from '@/domain/engines/scheduling';
import { bandEdges, conditionVariance, costOfPoorQuality, defectPareto, firstPassYield } from '@/domain/engines/quality';
import { orderVariance, productProfitability } from '@/domain/engines/variance';
import { customerInsights, quoteConversion } from '@/domain/engines/crm';
import { analyzeQuoteLine } from '@/domain/engines/quoteAnalysis';
import { DomainError, priceForMargin } from '@/domain/money';
import type { DataSet } from '@/domain/types';

/**
 * (6회차 PROJECT_MASTER_PLAN Phase 3 "엔진 경계값·예외 시험") Every calculation engine, on both companies' data, at the
 * edges: 1 unit, odd quantities, a billion units, empty date windows, impossible inputs. A number on screen is never
 * NaN/Infinity, an impossible input is a clear refusal (DomainError), and the business rules hold: unit cost never
 * rises with quantity, unit parts add up, the suggested price meets the target margin, FIFO takes the oldest lots
 * first and exactly the quantity asked, and "producible" really has no shortage while one more unit does.
 */
const NOW = '2026-12-29T03:00:00.000Z';
const COMPANIES: [string, DataSet][] = [
  ['지엠코리아(A)', seedTypeA(NOW)],
  ['누리실링(B)', seedTypeB(NOW)],
];

function nonFinite(x: unknown, path = ''): string[] {
  if (typeof x === 'number') return Number.isFinite(x) ? [] : [`${path}=${x}`];
  if (Array.isArray(x)) return x.flatMap((y, i) => nonFinite(y, `${path}[${i}]`));
  if (x && typeof x === 'object') return Object.entries(x).flatMap(([k, y]) => nonFinite(y, `${path}.${k}`));
  return [];
}

describe.each(COMPANIES)('%s: engines at the edges', (_name, ds) => {
  const products = Object.values(ds.products).filter((p) => p.formulationId);
  const materials = Object.keys(ds.materials);

  it('no NaN/Infinity anywhere — 1 unit, odd and huge quantities, empty windows, unknown or zero prices', () => {
    const results: [string, unknown][] = [];
    for (const p of products) {
      for (const q of [1, 7, 1_000_000_000]) {
        results.push([`cost ${p.code} ${q}`, costBreakdown(ds, p.id, q)]);
        results.push([`shortage ${p.code} ${q}`, shortagesFor(ds, p.id, q)]);
        results.push([`feasibility ${p.code} ${q}`, assessFeasibility(ds, p.id, q, null, NOW)]);
        results.push([`quote ${p.code} ${q}`, analyzeQuoteLine(ds, p.id, q, null, null, NOW)]);
      }
      results.push([`producible ${p.code}`, producibleQty(ds, p.id)]);
    }
    for (const m of materials) results.push([`usage ${m}`, averageDailyUsage(ds, m, NOW)], [`usage-0d ${m}`, averageDailyUsage(ds, m, NOW, 0)]);
    const far = ['2030-01-01', '2030-01-02'] as const;
    results.push(
      ['reorder', reorderSuggestions(ds, NOW)],
      ['aged', agedStock(ds, NOW)],
      ['value', inventoryValue(ds)],
      ['schedule', buildSchedule(ds, NOW)],
      ['copq', costOfPoorQuality(ds)],
      ['copq empty', costOfPoorQuality(ds, ...far)],
      ['fpy empty', firstPassYield(ds, ...far)],
      ['pareto empty', defectPareto(ds, ...far)],
      ['profit', productProfitability(ds)],
      ['orders', Object.values(ds.orders).map((o) => orderVariance(ds, o))],
      ['crm', customerInsights(ds, NOW)],
      ['conversion empty', quoteConversion(ds, ...far, NOW)],
      ['price impact unknown material', priceImpact(ds, { not_a_material: 1000 }, {})],
      ['price impact all free', priceImpact(ds, Object.fromEntries(materials.map((m) => [m, 0])), Object.fromEntries(products.map((p) => [p.id, 100])))],
    );
    expect(results.flatMap(([n, r]) => nonFinite(r).map((x) => `${n}: ${x}`))).toEqual([]);
    // an empty window has no rate (shown as "—"), not 0% and not NaN
    expect(firstPassYield(ds, ...far).rateBp).toBeNull();
    expect(quoteConversion(ds, ...far, NOW).rateBp).toBeNull();
  });

  it('impossible inputs are refused with a clear reason, never a silent 0 or NaN', () => {
    const p = products[0];
    for (const q of [0, -1, 1.5, Number.NaN]) {
      expect(() => costBreakdown(ds, p.id, q)).toThrow(DomainError);
      expect(() => shortagesFor(ds, p.id, q)).toThrow(DomainError);
      expect(() => assessFeasibility(ds, p.id, q, null, NOW)).toThrow(DomainError);
    }
    expect(() => costBreakdown(ds, 'no-such-product', 1)).toThrow(DomainError);
    expect(() => priceForMargin(1000, 10000)).toThrow(DomainError);
    // no spread in a condition: no bands (the screen says so) instead of NaN edges
    for (const [a, b] of [[5, 5], [10, 1], [Number.NaN, 1]]) {
      expect(bandEdges(a, b)).toEqual([]);
      expect(conditionVariance(ds, 'x', 'temperatureC', bandEdges(a, b)).bins).toEqual([]);
    }
  });

  it('cost rules: unit cost never rises with quantity, parts add up, suggested price meets the target margin', () => {
    const problems: string[] = [];
    for (const p of products) {
      const qs = [1, 10, 100, 1000, 10_000, 100_000];
      const unit = qs.map((q) => costBreakdown(ds, p.id, q).unitCost);
      for (let i = 1; i < qs.length; i++) if (unit[i] > unit[i - 1] + 1) problems.push(`${p.code}: ${qs[i - 1]}→${qs[i]} ${unit[i - 1]}→${unit[i]}`);
      for (const q of qs) {
        const c = costBreakdown(ds, p.id, q);
        if (c.unitCost <= 0) problems.push(`${p.code} ${q}: unit cost ${c.unitCost}`);
        if (Math.abs(c.unitMaterial + c.unitPackaging + c.unitConversion + c.unitScrap - c.unitCost) > 2) problems.push(`${p.code} ${q}: parts ≠ unit cost`);
        const price = priceForMargin(c.unitCost, ds.settings.targetMarginBp);
        if (((price - c.unitCost) / price) * 10000 + 1e-6 < ds.settings.targetMarginBp) problems.push(`${p.code} ${q}: price ${price} under target margin`);
        if (analyzeQuoteLine(ds, p.id, q, null, null, NOW).suggestedPrice !== price) problems.push(`${p.code} ${q}: quote suggests another price`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('stock rules: FIFO takes the oldest lots first and exactly what is asked; "producible" has no shortage, one more unit does', () => {
    const problems: string[] = [];
    for (const m of materials) {
      const lots = lotBalances(ds, m);
      if (lots.some((l) => l.qty < 0)) problems.push(`${m}: negative lot`);
      const total = lots.reduce((s, l) => s + l.qty, 0);
      if (total <= 0) continue;
      const half = Math.floor(total / 2) || total;
      const taken = allocateFifo(ds, m, half);
      if (!taken) {
        problems.push(`${m}: FIFO refused ${half} of ${total}`);
        continue;
      }
      if (Math.abs(taken.reduce((s, x) => s + x.qty, 0) - half) > 1e-6) problems.push(`${m}: FIFO took a different quantity`);
      if (taken.some((x, i) => x.lotNo !== lots[i].lotNo)) problems.push(`${m}: FIFO skipped an older lot`);
      if (allocateFifo(ds, m, total + 1) !== null) problems.push(`${m}: FIFO allocated more than on hand`);
    }
    for (const p of products) {
      const { qty } = producibleQty(ds, p.id);
      if (qty > 0 && shortagesFor(ds, p.id, qty).length) problems.push(`${p.code}: ${qty} producible but short`);
      if (shortagesFor(ds, p.id, qty + 1).length === 0) problems.push(`${p.code}: ${qty + 1} has no shortage but ${qty} was reported as the maximum`);
    }
    expect(problems).toEqual([]);
  });
});
