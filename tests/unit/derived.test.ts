import { describe, expect, it } from 'vitest';
import { seedTypeA } from '@/seed/typeA';
import { seedTypeB } from '@/seed/typeB';
import { projectDataSet } from '@/domain/permissions';
import { derivedFor, roughDown } from '@/domain/derived';
import { computeKpi } from '@/domain/kpi';
import { analyzeQuoteLine } from '@/domain/engines/quoteAnalysis';
import { orderVariance, withoutActuals } from '@/domain/engines/variance';
import { buildSchedule, lateRisks } from '@/domain/engines/scheduling';
import { producibleQty, reorderSuggestions } from '@/domain/engines/inventory';
import { costBreakdown, priceImpact, standardBatchQty } from '@/domain/engines/costing';
import { coachCandidates } from '@/domain/coach';
import { coachFor, planFor, reorderFor, unlessRecipeHidden } from '@/ui/data/plan';
import type { DataSet, Role } from '@/domain/types';

/**
 * B-23: in LIVE, 영업·구매 get formulations without lines. The server computes the recipe-based results on the full
 * data (domain/derived.ts) and sends them with the role's snapshot. Contract:
 *  - the numbers are exactly what the engines give on the full data (the same plan the owner sees);
 *  - nothing that reveals a recipe goes out: no material lines, no per-product material quantities, no limiting
 *    material, no reorder demand for 영업, no unit cost for a role that does not read costs;
 *  - roles with recipes (and customers) get nothing extra — they compute in the browser as before.
 */
const NOW = '2026-12-29T03:00:00.000Z';
const actor = (ds: DataSet, role: Role) => ({ userId: 'u', role, tenantId: ds.meta.tenantId, customerId: null, name: 'x' });

describe.each([['지엠코리아(A)', seedTypeA(NOW)], ['누리실링(B)', seedTypeB(NOW)]] as const)('%s: server-computed results for roles without recipes', (_n, full) => {
  it('only 영업·구매 get them; roles with recipes and customers do not', () => {
    for (const role of ['owner', 'manager', 'researcher', 'production', 'quality', 'customer'] as Role[]) expect(derivedFor(full, role, NOW)).toBeNull();
    expect(derivedFor(full, 'sales', NOW)).not.toBeNull();
    expect(derivedFor(full, 'purchasing', NOW)).not.toBeNull();
  });

  it('the numbers are the engines’ numbers on the full data', () => {
    const sched = buildSchedule(full, NOW);
    for (const role of ['sales', 'purchasing'] as const) {
      const d = derivedFor(full, role, NOW)!;
      expect(d.schedule).toEqual(sched);
      expect(d.lateRisks).toEqual(lateRisks(full, NOW, sched));
      expect(d.coach).toEqual(coachCandidates(full, NOW).filter((c) => c.role === role));
      for (const p of Object.values(full.products).filter((x) => x.formulationId)) {
        expect(d.products[p.id].producible).toBe(roughDown(producibleQty(full, p.id).qty));
        expect(d.products[p.id].unitCost).toBe(role === 'sales' ? costBreakdown(full, p.id, standardBatchQty(full, p.id)).unitCost : null);
      }
    }
    expect(derivedFor(full, 'purchasing', NOW)!.reorder).toEqual(reorderSuggestions(full, NOW));
    expect(derivedFor(full, 'sales', NOW)!.reorder).toBeNull();
  });

  it('producible quantity is rounded down to one significant digit (review: the exact count divided into the visible stock of the limiting material gave its grams per unit within 0.2%)', () => {
    expect([0, 7, 10, 674, 1_234, 99_999, 2.5].map(roughDown)).toEqual([0, 7, 10, 600, 1_000, 90_000, 2]);
    for (const role of ['sales', 'purchasing'] as const) {
      for (const [id, f] of Object.entries(derivedFor(full, role, NOW)!.products)) {
        if (f.producible === null) continue;
        expect(f.producible).toBeLessThanOrEqual(producibleQty(full, id).qty); // never promises more than can be made
        expect(String(f.producible).replace(/0+$/, '').length).toBeLessThanOrEqual(1);
      }
    }
  });

  it('(re-review) the quote analysis 영업 gets from the server says the same rounded count — the exact one never leaves; “can we make it” stays exact', () => {
    for (const p of Object.values(full.products).filter((x) => x.formulationId)) {
      const exact = producibleQty(full, p.id).qty;
      for (const qty of [1, Math.max(1, exact), exact + 1]) {
        const r = analyzeQuoteLine(full, p.id, qty, null, null, NOW, { redactRecipe: true });
        expect(r.producibleNow).toBe(roughDown(exact));
        expect(r.canMakeNow).toBe(exact >= qty);
        if (exact >= 10 && exact !== roughDown(exact)) expect(r.reasons.join(' ')).not.toContain(exact.toLocaleString('ko-KR'));
        const owner = analyzeQuoteLine(full, p.id, qty, null, null, NOW);
        expect(owner.producibleNow).toBe(exact);
      }
    }
  });

  it('(re-review) the projection for these roles carries no consumed quantity per work order; owners keep it', () => {
    for (const role of ['sales', 'purchasing'] as const) {
      const p = projectDataSet(full, actor(full, role), NOW);
      expect(Object.values(p.workOrders).flatMap((w) => w.consumedLots).every((c) => c.qty === 0)).toBe(true);
    }
    const o = projectDataSet(full, actor(full, 'owner'), NOW);
    const all = Object.values(o.workOrders).flatMap((w) => w.consumedLots);
    if (all.length) expect(all.some((c) => c.qty > 0)).toBe(true);
  });

  it('(re-review) without material prices an order has no “actual” figures — never a false saving from ₩0 materials', () => {
    for (const o of Object.values(full.orders)) {
      const v = withoutActuals(orderVariance(full, o));
      expect([v.actualCost, v.variance, v.actualMarginBp, v.complete]).toEqual([null, null, null, false]);
      expect(v.components.every((c) => c.actual === null)).toBe(true);
    }
  });

  it('nothing in them reveals a recipe', () => {
    for (const role of ['sales', 'purchasing'] as const) {
      const text = JSON.stringify(derivedFor(full, role, NOW));
      for (const key of ['"lines"', '"bp"', '"requirements"', '"limitingMaterialId"', '"unitMaterial"', '"formulationId"', '"perUnit']) expect(text).not.toContain(key);
      for (const c of derivedFor(full, role, NOW)!.coach) expect(c.role).toBe(role);
    }
  });

  it('screens on the role’s own snapshot: the server’s results are used, recipe-only figures become “not here” (null), never a crash or a 0', () => {
    for (const role of ['sales', 'purchasing'] as const) {
      const p = projectDataSet(full, actor(full, role), NOW);
      // without the server's results the recipe engines refuse (that was the crash B-23 fixes)
      expect(() => planFor(p, NOW)).toThrow();
      p.meta.derived = derivedFor(full, role, NOW);
      p.meta.mode = 'LIVE';
      expect(planFor(p, NOW).sched).toEqual(buildSchedule(full, NOW));
      expect(reorderFor(p, NOW)).toEqual(role === 'purchasing' ? reorderSuggestions(full, NOW) : null);
      expect(coachFor(p, NOW).every((c) => c.role === role)).toBe(true);
      expect(unlessRecipeHidden(p, () => priceImpact(p, {}, {}))).toBeNull();
    }
  });

  it('KPI that needs the recipe (지엠코리아 kg당 재료원가) is “not calculated here” for these roles — no crash, no 0', () => {
    for (const role of ['sales', 'purchasing'] as const) {
      const p = projectDataSet(full, actor(full, role), NOW);
      for (const wo of Object.values(p.workOrders)) if (wo.status === 'completed') wo.source = 'live';
      p.meta.mode = 'LIVE';
      const k = computeKpi(p, 'a_material_cost', NOW);
      if (full.meta.type === 'materials_rnd') expect(k.value).toBeNull();
    }
  });

  it('a DEMO data set that carries server results (hand-made backup) is ignored — DEMO always computes itself', () => {
    const owner = projectDataSet(full, actor(full, 'owner'), NOW);
    owner.meta.derived = { ...derivedFor(full, 'sales', NOW)!, lateRisks: [] };
    expect(owner.meta.mode).not.toBe('LIVE');
    expect(planFor(owner, NOW).risks).toEqual(lateRisks(full, NOW));
  });

  it('DEMO and roles with recipes keep computing in the browser — and a real error is never hidden', () => {
    const owner = projectDataSet(full, actor(full, 'owner'), NOW);
    expect(planFor(owner, NOW).sched).toEqual(buildSchedule(full, NOW));
    expect(reorderFor(owner, NOW)).toEqual(reorderSuggestions(full, NOW));
    expect(() => unlessRecipeHidden(owner, () => { throw Object.assign(new Error('x'), { code: 'FORMULATION_EMPTY' }); })).toThrow('x');
  });
});
