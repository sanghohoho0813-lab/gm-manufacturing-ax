import { describe, expect, it } from 'vitest';
import { seedTypeA } from '@/seed/typeA';
import { seedTypeB } from '@/seed/typeB';
import { quoteAnalysisFor, runAiAction, validDate } from '@/domain/ai/actions';
import { projectDataSet } from '@/domain/permissions';
import { DomainError } from '@/domain/money';
import { lateRisks } from '@/domain/engines/scheduling';
import { orderCustomerStatus } from '@/domain/customerStatus';
import type { Actor, DataSet, Role } from '@/domain/types';

/** Regressions for the v5.1 independent red team (AI dispatcher, LIVE AI routes, simple view). */
const NOW = '2026-11-30T01:00:00.000Z';
const actor = (ds: DataSet, role: Role, customerId?: string): Actor => {
  const m = Object.values(ds.members).find((x) => x.role === role && (!customerId || x.customerId === customerId))!;
  return { userId: m.id, role, tenantId: ds.meta.tenantId, customerId: m.customerId, name: m.name };
};
const MONEY = /\d[\d,.]*\s*(원|만원|억|천원)/;

describe('v5.1 red team regressions', () => {
  it('P0: sales cannot rebuild the recipe or packaging prices from quote analysis, even at extreme quantities', () => {
    const ds = seedTypeA(NOW);
    const sales = actor(ds, 'sales');
    for (const p of Object.values(ds.products).filter((x) => x.formulationId)) {
      const [a] = quoteAnalysisFor(ds, sales, NOW, { lines: [{ productId: p.id, qty: 10_000_000, unitPrice: 1 }], requestedDate: null });
      if (!a) continue;
      expect(a.recipeRedacted).toBe(true);
      expect(a.materialShort).toBe(true); // the fact is kept…
      expect(a.feasibility.shortages).toEqual([]); // …the per-material grams are not
      expect(a.limitingMaterialId).toBeNull();
      expect(a.cost.requirements).toEqual([]);
      expect(a.cost.formulationId).toBe('');
      expect(a.cost.packagingCost).toBe(0);
      expect(a.cost.unitPackaging).toBe(0);
      const text = JSON.stringify(a);
      for (const m of Object.values(ds.materials)) expect(text).not.toContain(m.id);
      expect(a.reasons.join(' ')).not.toMatch(/\+ 포장재 \d|원재료 \d+종/);
    }
    // the owner still gets the full breakdown, and the unit cost is identical for both roles
    const p = ds.products.gm_p100p;
    const [s] = quoteAnalysisFor(ds, sales, NOW, { lines: [{ productId: p.id, qty: 1000, unitPrice: 1 }], requestedDate: null });
    const [o] = quoteAnalysisFor(ds, actor(ds, 'owner'), NOW, { lines: [{ productId: p.id, qty: 1000, unitPrice: 1 }], requestedDate: null });
    expect(o!.cost.packagingCost).toBeGreaterThan(0);
    expect(o!.recipeRedacted).toBe(false);
    expect(s!.cost.unitCost).toBe(o!.cost.unitCost);
    expect(s!.cost.materialCost).toBe(o!.cost.materialCost + o!.cost.packagingCost);
  });

  it('re-review: stored quote/order cost snapshots never show a separate packaging cost to sales; no lead-time oracle', () => {
    const ds = seedTypeA(NOW);
    const sales = actor(ds, 'sales');
    const view = projectDataSet(ds, sales, NOW);
    const own = projectDataSet(ds, actor(ds, 'owner'), NOW);
    let seen = 0;
    for (const q of Object.values(view.quotes)) q.lines.forEach((l, i) => {
      if (!l.costDetailSnapshot) return;
      seen++;
      expect(l.costDetailSnapshot.packaging).toBe(0);
      expect(l.formulationIdSnapshot).toBeNull();
      const o = own.quotes[q.id].lines[i].costDetailSnapshot!;
      expect(l.costDetailSnapshot.material).toBe(o.material + o.packaging);
    });
    for (const o of Object.values(view.orders)) for (const l of o.lines) if (l.costDetailSnapshot) expect(l.costDetailSnapshot.packaging).toBe(0);
    expect(seen).toBeGreaterThan(0);
    const [a] = quoteAnalysisFor(ds, sales, NOW, { lines: [{ productId: 'gm_p100', qty: 10_000_000, unitPrice: 1 }], requestedDate: null });
    expect(a!.feasibility.materialReadyDate).toBe('');
    expect(a!.feasibility.reasons.join(' ')).not.toMatch(/영업일\) 후|\d+종/);
  });

  it('P1: the coach AI briefing hides amounts for roles without cost access (same rule as stored recommendations)', () => {
    for (const seed of [seedTypeA, seedTypeB]) {
      const ds = seed(NOW);
      for (const role of ['production', 'quality', 'purchasing'] as Role[]) {
        if (!Object.values(ds.members).some((m) => m.role === role)) continue;
        const b = runAiAction(ds, actor(ds, role), NOW, { spot: 'coach' });
        const text = [b.headline, ...b.points.map((x) => x.text), ...b.decisions].join(' ');
        expect(text, `${ds.meta.type} ${role}`).not.toMatch(MONEY);
      }
      // a calmer week (no late orders) makes the merge mission production's top item — still no amounts
      const calm = seed(NOW);
      for (const o of Object.values(calm.orders)) o.promisedDate = '2027-06-30';
      expect(JSON.stringify(runAiAction(calm, actor(calm, 'production'), NOW, { spot: 'coach' }))).not.toMatch(MONEY);
      // roles with cost access keep the figures
      const ownerCoach = runAiAction(calm, actor(calm, 'owner'), NOW, { spot: 'coach' });
      expect(ownerCoach.points.length).toBeGreaterThan(0);
    }
  });

  it('P2: crafted ids and malformed targets give a DomainError (4xx), never a TypeError (500)', () => {
    const ds = seedTypeA(NOW);
    const owner = actor(ds, 'owner');
    const q = Object.values(ds.quotes)[0];
    const reqs: unknown[] = [
      { spot: 'quote', quoteId: '__proto__', lines: [{ productId: 'gm_p100', qty: 1, unitPrice: 1 }], promised: null },
      { spot: 'quote', quoteId: 'constructor', lines: [{ productId: 'gm_p100', qty: 1, unitPrice: 1 }], promised: null },
      { spot: 'quote', quoteId: q.id, lines: [{ productId: 'constructor', qty: 1, unitPrice: 1 }], promised: null },
      { spot: 'reply', requestId: '__proto__' },
      { spot: 'reply', requestId: 'constructor' },
      { spot: 'formulation', projectId: '__proto__' },
      { spot: 'formulation', projectId: 'toString' },
      { spot: 'formulation', custom: { application: 'x', targets: { bogus: { min: 1 } }, targetCostPerKg: null, excludedTags: [] } },
      { spot: 'formulation', custom: { application: 'x', targets: 'ab', targetCostPerKg: null, excludedTags: [] } },
      { spot: 'formulation', custom: { application: 'x', targets: { viscosityPas: 5 }, targetCostPerKg: null, excludedTags: [] } },
    ];
    for (const r of reqs) {
      let err: unknown = null;
      try {
        runAiAction(ds, owner, NOW, r as never);
      } catch (e) {
        err = e;
      }
      expect(err, JSON.stringify(r)).toBeInstanceOf(DomainError);
    }
  });

  it('P3: impossible dates are rejected and never written into a customer-facing draft', () => {
    for (const d of ['2026-13-45', '0000-00-00', '2026-02-30']) expect(validDate(d)).toBeNull();
    expect(validDate('2026-02-28')).toBe('2026-02-28');
    const ds = seedTypeB(NOW);
    const sales = actor(ds, 'sales');
    const p = Object.values(ds.products).find((x) => x.formulationId)!;
    expect(() => quoteAnalysisFor(ds, sales, NOW, { lines: [{ productId: p.id, qty: 10, unitPrice: 1 }], requestedDate: '2026-13-45' })).toThrow(DomainError);
    const q = Object.values(ds.quotes)[0];
    const b = runAiAction(ds, sales, NOW, { spot: 'quote', quoteId: q.id, lines: [{ productId: p.id, qty: 10, unitPrice: 1000 }], promised: '2026-13-45' });
    expect(b.draft!.text).not.toContain('2026-13-45');
  });

  it('P3: quality (no cost access) gets a test order that does not reveal cost ranking', () => {
    const ds = seedTypeA(NOW);
    const prj = Object.values(ds.projects)[0];
    const b = runAiAction(ds, actor(ds, 'quality'), NOW, { spot: 'formulation', projectId: prj.id });
    const text = JSON.stringify(b);
    expect(text).not.toMatch(/원가 절감 후보|원가 후보|kg당 \d/);
    expect(b.basis.join(' ')).not.toMatch(/원가/);
  });

  it('P2: a late order is disclosed in the status label itself (shown in simple and standard views)', () => {
    let checked = 0;
    for (const seed of [seedTypeB, seedTypeA]) {
      const ds = seed(NOW);
      const r = lateRisks(ds, NOW).find((x) => x.lateDays > 0);
      if (!r) continue;
      const cust = actor(ds, 'customer', r.customerId);
      if (cust.customerId !== r.customerId) continue;
      const view = projectDataSet(ds, cust, NOW);
      const st = orderCustomerStatus(view, view.orders[r.orderId]);
      expect(st.label).toMatch(/지연 예상/);
      expect(st.detail).toMatch(/늦어질 수 있습니다/);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe('v5.1 UX red team regressions (AI content)', () => {
  it('quote AI uses the same promise-date rule as submit: never "바로 제출" when the promise is before the ship date', () => {
    const ds = seedTypeB(NOW);
    const sales = actor(ds, 'sales');
    const q = Object.values(ds.quotes).find((x) => x.status === 'draft')!;
    const lines = q.lines.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice * 3 }));
    const b = runAiAction(ds, sales, NOW, { spot: 'quote', quoteId: q.id, lines, promised: '2026-12-01' });
    expect(b.headline).not.toContain('바로 제출할 수 있습니다');
    expect(b.headline).toMatch(/제출할 수 없습니다|납기/);
    expect(b.draft!.text).not.toContain('납기: 2026-12-01');
  });

  it('dashboard approval item reports the lowest line margin and only says "저마진" when it is below the minimum', () => {
    for (const seed of [seedTypeA, seedTypeB]) {
      const ds = seed(NOW);
      const b = runAiAction(ds, actor(ds, 'owner'), NOW, { spot: 'dashboard' });
      const t = b.points.map((p) => p.text).find((x) => x.includes('견적 승인 대기'));
      if (!t) continue;
      const m = /최저 품목 마진 (-?[\d.]+)%/.exec(t);
      expect(m, t).not.toBeNull();
      if (t.startsWith('저마진')) expect(Number(m![1])).toBeLessThan(ds.settings.minMarginBp / 100);
    }
  });

  it('reply drafts: no duplicated company in the greeting, no price line for samples, development answers use the real stage', () => {
    for (const seed of [seedTypeA, seedTypeB]) {
      const ds = seed(NOW);
      for (const r of Object.values(ds.requests)) {
        const b = runAiAction(ds, actor(ds, 'owner'), NOW, { spot: 'reply', requestId: r.id });
        const first = b.draft!.text.split('\n')[0];
        const base = ds.customers[r.customerId]?.name.replace(/\(가상\)/g, '').trim();
        if (base) expect(first.split(base).length - 1, first).toBeLessThanOrEqual(1);
        if (r.type === 'sample') expect(b.draft!.text).not.toContain('단가는 견적서로');
        if (r.type === 'development' && r.linkedProjectId) expect(b.draft!.text).toContain('현재 진행 단계');
      }
    }
  });

  it('formulation AI only names a "cost-saving" candidate that is actually cheaper than the first pick', () => {
    const ds = seedTypeA(NOW);
    for (const prj of Object.values(ds.projects)) {
      const b = runAiAction(ds, actor(ds, 'owner'), NOW, { spot: 'formulation', projectId: prj.id });
      const m = /원가 절감 후보로 [^(]+\(kg당 ([\d,]+)원 낮음\)/.exec(b.headline);
      if (b.headline.includes('원가 절감 후보')) expect(m && Number(m[1].replace(/,/g, '')) > 0, b.headline).toBe(true);
    }
  });
});
