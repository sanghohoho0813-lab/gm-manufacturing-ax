import { describe, expect, it } from 'vitest';
import { seedTypeB } from '@/seed/typeB';
import { analyzeQuoteLine } from '@/domain/engines/quoteAnalysis';
import { quoteDecision } from '@/ui/ax/quoteDecision';
import { marginBp } from '@/domain/money';

const NOW = '2026-12-08T01:00:00.000Z';

/**
 * v5.3 quote decision strip: presentation only — it must agree with the engine analyses and with the
 * approval rule the command layer enforces (quote.submit: ANY line below the minimum margin → approval).
 */
describe('quote decision summary (v5.3)', () => {
  const ds = seedTypeB(NOW);
  const product = Object.values(ds.products).find((p) => p.status === 'active')!;
  const analyse = (qty: number, price: number, due: string | null) => analyzeQuoteLine(ds, product.id, qty, price, due, NOW);

  it('margin below the minimum → warn + "대표 승인 필요" while approval is open, not after', () => {
    const a = analyse(1000, 1, null);
    const cheap = a.cost.unitCost + 1; // a hair above cost → far below the minimum margin
    const lines = [{ qty: 1000, unitPrice: cheap }];
    const an = [analyse(1000, cheap, null)];
    const d = quoteDecision(lines, an, ds.settings.minMarginBp, '약속', true)!;
    const m = d.items.find((x) => x.key === 'margin')!;
    expect(m.tone).toBe('warn');
    expect(m.text).toContain('대표 승인 필요');
    expect(d.needsApproval).toBe(true);
    const sent = quoteDecision(lines, an, ds.settings.minMarginBp, '약속', false)!;
    expect(sent.items.find((x) => x.key === 'margin')!.text).not.toContain('승인 필요');
  });

  it('uses the LOWEST line margin (same rule as quote.submit), not the blended total', () => {
    const a = analyse(1000, 1, null);
    const rich = Math.ceil(a.cost.unitCost * 3);
    const poor = a.cost.unitCost + 1;
    const lines = [{ qty: 100000, unitPrice: rich }, { qty: 1, unitPrice: poor }];
    const an = [analyse(100000, rich, null), analyse(1, poor, null)];
    const lowest = Math.min(...lines.map((l, i) => marginBp(l.unitPrice, an[i].cost.unitCost)!));
    const d = quoteDecision(lines, an, ds.settings.minMarginBp, '약속')!;
    expect(d.needsApproval).toBe(lowest < ds.settings.minMarginBp);
    expect(d.items.find((x) => x.key === 'margin')!.text).toContain(`최저 품목 마진 ${(lowest / 100).toFixed(1)}%`);
  });

  it('a ship date later than the asked date is reported with the exact day difference from the engine', () => {
    const tooSoon = NOW.slice(0, 10); // today: cannot ship today
    const a = analyse(1000, 99999, tooSoon);
    expect(a.feasibility.meetsRequest).toBe(false);
    const d = quoteDecision([{ qty: 1000, unitPrice: 99999 }], [a], ds.settings.minMarginBp, '고객 요청')!;
    const due = d.items.find((x) => x.key === 'due')!;
    expect(due.tone).toBe('warn');
    expect(due.text).toMatch(/고객 요청 .*보다 \d+일 늦음/);
    expect(d.short).toMatch(/납기 \d+일 늦음/);
  });

  it('no analysis yet (loading / role without cost) → no strip at all, never a guessed number', () => {
    expect(quoteDecision([{ qty: 1, unitPrice: 1 }], [null], ds.settings.minMarginBp, '약속')).toBeNull();
    expect(quoteDecision([], [], ds.settings.minMarginBp, '약속')).toBeNull();
  });
});
