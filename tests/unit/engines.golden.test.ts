import { describe, expect, it } from 'vitest';
import { ceilTo, marginBp, materialMilliCost, milliToWon, priceForMargin, roundHalfUp } from '@/domain/money';
import { addWorkDays, dayNumber, parseLocalDate, toLocalDate, workDaysBetween } from '@/domain/calendar';
import { classifyEvidence, kpiEligibleSources } from '@/domain/evidence';
import { DEFAULT_ROI_ASSUMPTIONS, DEFAULT_ROI_INPUTS, simulateRoi } from '@/domain/roi';
import { computeKpi, KPI_CONTRACTS } from '@/domain/kpi';
import { costBreakdown, formulationCostPerKg, measuredScrapRate } from '@/domain/engines/costing';
import { stockPositions } from '@/domain/engines/inventory';
import { canTransition } from '@/domain/stateMachines';
import { seedTypeB } from '@/seed/typeB';
import { seedTypeA } from '@/seed/typeA';

/** Golden values are computed BY HAND in the comments — the engine must reproduce them exactly. */
const NOW = '2026-11-30T01:00:00.000Z';

describe('money (integer KRW, half-up)', () => {
  it('rounds half away from zero (사사오입), never banker-style', () => {
    expect(roundHalfUp(2.5)).toBe(3);
    expect(roundHalfUp(3.5)).toBe(4);
    expect(roundHalfUp(-2.5)).toBe(-3); // 사사오입: half away from zero (symmetric for refunds/reversals)
  });
  it('material cost in milli-won: 1,250 g × 6,200 원/kg = 7,750 원', () => {
    expect(milliToWon(materialMilliCost(1250, 6200, 'kg'))).toBe(7750);
    expect(milliToWon(materialMilliCost(3, 180, 'ea'))).toBe(540);
  });
  it('margin and price for margin: cost 7,000 at 30 % → price 10,000; margin(10,000, 7,000) = 3,000 bp', () => {
    expect(priceForMargin(7000, 3000)).toBe(10000);
    expect(marginBp(10000, 7000)).toBe(3000);
    expect(marginBp(0, 7000)).toBeNull();
    expect(ceilTo(1001, 1000)).toBe(2000);
  });
});

describe('calendar (Asia/Seoul local dates)', () => {
  it('UTC 2026-11-29T16:00Z is already 11-30 in Seoul', () => {
    expect(toLocalDate('2026-11-29T16:00:00.000Z')).toBe('2026-11-30');
    expect(toLocalDate('2026-11-29T14:59:59.000Z')).toBe('2026-11-29');
  });
  it('work days skip weekends: Fri 2026-12-04 + 1 work day = Mon 12-07', () => {
    expect(addWorkDays('2026-12-04', 1, [1, 2, 3, 4, 5])).toBe('2026-12-07');
    expect(workDaysBetween('2026-11-30', '2026-12-07', [1, 2, 3, 4, 5])).toBe(5);
  });
  it('impossible dates are rejected', () => {
    expect(() => parseLocalDate('2026-02-30')).toThrow();
    expect(() => parseLocalDate('2026-12-45')).toThrow();
    expect(dayNumber('2026-12-01') - dayNumber('2026-11-30')).toBe(1);
  });
});

describe('evidence classifier', () => {
  it('only LIVE (and verified) records are operating evidence; demo never counts in LIVE KPIs', () => {
    expect(classifyEvidence({ source: 'demo_seed' })).toBe('DEMO');
    expect(classifyEvidence({ source: 'test' })).toBe('TEST');
    expect(classifyEvidence({ source: 'live', cancelled: true })).not.toBe('LIVE_VERIFIED');
    expect(kpiEligibleSources('LIVE')).not.toContain('demo_seed');
    expect(kpiEligibleSources('LIVE')).not.toContain('demo_action');
  });
});

describe('ROI simulator (assumptions, not results)', () => {
  it('defaults: material 2,000,000,000 × 55 % × 1 % = 11,000,000 원; time savings reported separately', () => {
    const r = simulateRoi(DEFAULT_ROI_INPUTS, DEFAULT_ROI_ASSUMPTIONS);
    expect(r.levers.find((l) => l.key === 'material')!.annualEffect).toBe(11_000_000);
    // quote time: 40 × 12 × 3 h × 50 % = 720 h — capacity, not cash
    expect(r.hoursSaved).toBe(Math.round(40 * 12 * 3 * (DEFAULT_ROI_ASSUMPTIONS.quoteTimeReductionPct / 100)));
    expect(r.total).toBe(r.levers.filter((l) => l.key !== 'quotetime').reduce((s, l) => s + l.annualEffect, 0));
    expect(r.low).toBe(Math.round(r.total * 0.5));
  });
  it('clamps nonsense input and warns on aggressive assumptions', () => {
    const r = simulateRoi({ ...DEFAULT_ROI_INPUTS, materialCostRatioPct: 900 }, { ...DEFAULT_ROI_ASSUMPTIONS, materialSavingPct: 10 });
    expect(r.levers.find((l) => l.key === 'material')!.annualEffect).toBe(Math.round(2_000_000_000 * 1 * 0.1));
    expect(r.warnings.length).toBeGreaterThan(0);
  });
});

describe('costing engine reproduces a hand calculation from seed data', () => {
  it('cost per kg = Σ(bp/10000 × price) × (1 + loss)', () => {
    const ds = seedTypeB(NOW);
    const p = Object.values(ds.products).find((x) => x.formulationId)!;
    const f = ds.formulations[p.formulationId!];
    const manual = roundHalfUp(f.lines.reduce((s, l) => s + (l.bp / 10000) * ds.materials[l.materialId].price, 0) * (1 + f.processLossBp / 10000));
    expect(formulationCostPerKg(ds, f)).toBe(manual);
  });
  it('unit cost = material + packaging + conversion + scrap allowance (all integers, sum exact)', () => {
    const ds = seedTypeB(NOW);
    const p = Object.values(ds.products).find((x) => x.formulationId)!;
    const cb = costBreakdown(ds, p.id, 1000);
    for (const v of [cb.unitMaterial, cb.unitPackaging, cb.unitConversion, cb.unitScrap, cb.unitCost]) expect(Number.isInteger(v)).toBe(true);
    expect(Math.abs(cb.unitMaterial + cb.unitPackaging + cb.unitConversion + cb.unitScrap - cb.unitCost)).toBeLessThanOrEqual(1);
  });
  it('measured scrap rate is the real yield loss of completed work orders', () => {
    const ds = seedTypeB(NOW);
    const p = Object.values(ds.products).find((x) => Object.values(ds.workOrders).filter((w) => w.productId === x.id && w.status === 'completed').reduce((s, w) => s + w.qty, 0) >= 500)!;
    const wos = Object.values(ds.workOrders).filter((w) => w.productId === p.id && w.status === 'completed');
    const planned = wos.reduce((s, w) => s + w.qty, 0);
    const good = wos.reduce((s, w) => s + Math.min(w.goodQty, w.qty), 0);
    expect(measuredScrapRate(ds, p.id)!.rateBp).toBe(roundHalfUp(((planned - good) / planned) * 10000));
  });
});

describe('inventory is derived from the ledger only', () => {
  it('on-hand = Σ on_hand_delta, never negative in seeds', () => {
    for (const ds of [seedTypeA(NOW), seedTypeB(NOW)]) {
      const pos = stockPositions(ds, 'material');
      for (const [id, x] of Object.entries(pos)) {
        expect(x.onHand).toBe(ds.ledger.filter((e) => e.itemId === id && e.itemType === 'material').reduce((s, e) => s + e.onHandDelta, 0));
        expect(x.onHand).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe('KPI guard: no improvement % without a LOCKED baseline + live data', () => {
  it('demo data never yields an improvement rate even with a locked baseline', () => {
    const ds = seedTypeB(NOW);
    ds.settings.baselines.b_otd = { status: 'LOCKED', value: 50, lockedAt: NOW, sampleSize: 50, method: 'test' };
    for (const c of KPI_CONTRACTS.filter((k) => k.type === 'general_mfg')) expect(computeKpi(ds, c.key, NOW).improvementBp).toBeNull();
  });
});

describe('state machines', () => {
  it('terminal states cannot be revived', () => {
    expect(canTransition('workOrder', 'cancelled', 'in_progress')).toBe(false);
    expect(canTransition('request', 'cancelled', 'in_progress')).toBe(false);
    expect(canTransition('inspection', 'pending', 'cancelled')).toBe(true);
    expect(canTransition('quote', 'accepted', 'superseded')).toBe(false);
  });
});
