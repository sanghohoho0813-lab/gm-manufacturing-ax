import { describe, expect, it } from 'vitest';
import { seedTypeA } from '@/seed/typeA';
import { seedTypeB } from '@/seed/typeB';
import { quoteAnalysisFor, runAiAction } from '@/domain/ai/actions';
import { AI_SPOTS } from '@/config/aiSpots';
import type { Actor, DataSet, Role } from '@/domain/types';

const NOW = '2026-11-30T01:00:00.000Z';
const actor = (ds: DataSet, role: Role): Actor => {
  const m = Object.values(ds.members).find((x) => x.role === role)!;
  return { userId: m.id, role, tenantId: ds.meta.tenantId, customerId: m.customerId, name: m.name };
};

describe('AI actions: one dispatcher, registry-based permissions (Q16)', () => {
  it('customers can run no internal AI action; roles outside the registry are refused', () => {
    const ds = seedTypeB(NOW);
    for (const s of AI_SPOTS) {
      // permission is checked before any input is read
      expect(() => runAiAction(ds, actor(ds, 'customer'), NOW, { spot: s.id } as never)).toThrow(/역할/);
    }
    expect(() => runAiAction(ds, actor(ds, 'production'), NOW, { spot: 'dashboard' })).toThrow(/역할/);
    expect(() => runAiAction(ds, actor(ds, 'production'), NOW, { spot: 'formulation', projectId: null })).toThrow();
  });

  it('roles without cost access never get amounts; the same engine numbers otherwise', () => {
    const ds = seedTypeB(NOW);
    const prod = runAiAction(ds, actor(ds, 'production'), NOW, { spot: 'planning' });
    const owner = runAiAction(ds, actor(ds, 'owner'), NOW, { spot: 'planning' });
    expect(JSON.stringify(prod)).not.toMatch(/\d{1,3}(,\d{3})+원/);
    expect(prod.headline).toBe(owner.headline);
    const q = runAiAction(ds, actor(ds, 'quality'), NOW, { spot: 'quality' });
    expect(JSON.stringify(q)).not.toMatch(/\d억|\d만원|\d{1,3}(,\d{3})+원/);
  });

  it('quote analysis for sales keeps unit cost but removes recipe lines and per-material prices', () => {
    const ds = seedTypeB(NOW);
    const p = Object.values(ds.products).find((x) => x.formulationId)!;
    const [a] = quoteAnalysisFor(ds, actor(ds, 'sales'), NOW, { lines: [{ productId: p.id, qty: 1000, unitPrice: 5000 }], requestedDate: null });
    expect(a!.cost.unitCost).toBeGreaterThan(0);
    expect(a!.cost.requirements).toEqual([]);
    expect(a!.cost.formulationId).toBe('');
    const [o] = quoteAnalysisFor(ds, actor(ds, 'owner'), NOW, { lines: [{ productId: p.id, qty: 1000, unitPrice: 5000 }], requestedDate: null });
    expect(o!.cost.requirements.length).toBeGreaterThan(0);
    expect(() => quoteAnalysisFor(ds, actor(ds, 'production'), NOW, { lines: [{ productId: p.id, qty: 1000, unitPrice: 5000 }], requestedDate: null })).toThrow(/권한/);
    expect(() => quoteAnalysisFor(ds, actor(ds, 'sales'), NOW, { lines: [{ productId: 'nope', qty: 1, unitPrice: 1 }], requestedDate: null })).toThrow();
  });

  it('results follow the data: changing stock/prices changes the briefing', () => {
    const ds = seedTypeB(NOW);
    const before = runAiAction(ds, actor(ds, 'purchasing'), NOW, { spot: 'inventory' });
    // remove all stock of every material → more reorders and blocked work orders
    const changed: DataSet = { ...ds, ledger: ds.ledger.filter((e) => e.itemType !== 'material') };
    const after = runAiAction(changed, actor(changed, 'purchasing'), NOW, { spot: 'inventory' });
    expect(after.headline).not.toBe(before.headline);
    const qd = Object.values(ds.quotes).find((x) => x.status === 'draft')!;
    const lines = qd.lines.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice }));
    const cheap = runAiAction(ds, actor(ds, 'sales'), NOW, { spot: 'quote', quoteId: qd.id, lines: lines.map((l) => ({ ...l, unitPrice: 1 })), promised: qd.promisedDate });
    const rich = runAiAction(ds, actor(ds, 'sales'), NOW, { spot: 'quote', quoteId: qd.id, lines: lines.map((l) => ({ ...l, unitPrice: 99_999 })), promised: qd.promisedDate });
    expect(cheap.headline).toContain('기준 미달');
    expect(rich.headline).toContain('충족');
  });

  it('TYPE A formulation priority: quality (no cost access) sees ranking without cost; researcher sees cost', () => {
    const ds = seedTypeA(NOW);
    const r = runAiAction(ds, actor(ds, 'researcher'), NOW, { spot: 'formulation', projectId: 'gm_prj_01' });
    const qa = runAiAction(ds, actor(ds, 'quality'), NOW, { spot: 'formulation', projectId: 'gm_prj_01' });
    expect(JSON.stringify(r)).toMatch(/kg당 [\d,]+원/);
    expect(JSON.stringify(qa)).not.toMatch(/kg당 [\d,]+원/);
    expect(() => runAiAction(seedTypeB(NOW), actor(seedTypeB(NOW), 'owner'), NOW, { spot: 'formulation', projectId: null })).toThrow(/역할/);
  });
});
