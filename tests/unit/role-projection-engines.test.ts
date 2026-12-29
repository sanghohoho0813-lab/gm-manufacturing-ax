import { describe, expect, it } from 'vitest';
import { seedTypeA } from '@/seed/typeA';
import { seedTypeB } from '@/seed/typeB';
import { can, projectDataSet } from '@/domain/permissions';
import { costBreakdown, priceImpact, standardBatchQty } from '@/domain/engines/costing';
import { productProfitability, orderVariance } from '@/domain/engines/variance';
import { costOfPoorQuality, defectPareto } from '@/domain/engines/quality';
import { agedStock, inventoryValue, monthlyVolumes, producibleQty, reorderSuggestions, shortagesFor, stockPositions } from '@/domain/engines/inventory';
import { assessFeasibility, buildSchedule, lateRisks } from '@/domain/engines/scheduling';
import { customerInsights, monthlyRevenue } from '@/domain/engines/crm';
import { coachCandidates } from '@/domain/coach';
import { DomainError } from '@/domain/money';
import type { DataSet, Role } from '@/domain/types';

/**
 * (6회차 회귀에서 발견) In LIVE the browser only receives its role's projection, so the engines run on THAT data.
 * Roles without recipes (영업·구매) get formulations with no lines. Contract:
 *  - engines that do not need the recipe work for every role;
 *  - engines that need it refuse with exactly FORMULATION_EMPTY (the screen then explains why — ScreenBoundary),
 *    never a TypeError and never a number computed without the recipe (a cost missing its materials, a "feasible"
 *    date without a material check).
 * Server-side calculation for these roles is backlog B-23.
 */
const NOW = '2026-12-29T03:00:00.000Z';
const STAFF: Role[] = ['owner', 'manager', 'sales', 'researcher', 'production', 'quality', 'purchasing'];

function recipeFree(p: DataSet): [string, () => unknown][] {
  return [
    ['불량 비용', () => costOfPoorQuality(p, '2026-11-30', '2026-12-29')],
    ['불량 파레토', () => defectPareto(p, '2026-11-30', '2026-12-29')],
    ['장기 재고', () => agedStock(p, NOW)],
    ['재고 금액', () => inventoryValue(p)],
    ['재고 위치', () => stockPositions(p, 'material')],
    ['고객 분석', () => customerInsights(p, NOW)],
    ['월 매출', () => monthlyRevenue(p, NOW)],
    ['제품 수익성(저장된 원가)', () => productProfitability(p)],
    ['주문 원가 차이', () => Object.values(p.orders).map((o) => orderVariance(p, o))],
  ];
}
function recipeBased(p: DataSet): [string, () => unknown][] {
  const out: [string, () => unknown][] = [
    ['생산 일정', () => buildSchedule(p, NOW)],
    ['출하 위험', () => lateRisks(p, NOW)],
    ['재발주', () => reorderSuggestions(p, NOW)],
    ['단가 영향', () => priceImpact(p, {}, monthlyVolumes(p, NOW))],
    ['오늘의 AX 후보', () => coachCandidates(p, NOW)],
  ];
  for (const prod of Object.values(p.products).filter((x) => x.formulationId)) {
    out.push(
      [`원가 ${prod.code}`, () => costBreakdown(p, prod.id, standardBatchQty(p, prod.id))],
      [`생산 가능 ${prod.code}`, () => producibleQty(p, prod.id)],
      [`부족 ${prod.code}`, () => shortagesFor(p, prod.id, 10)],
      [`납기 판단 ${prod.code}`, () => assessFeasibility(p, prod.id, 10, null, NOW)],
    );
  }
  return out;
}
const failure = (f: () => unknown): string | null => {
  try {
    f();
    return null;
  } catch (e) {
    return e instanceof DomainError ? e.code : `${(e as Error).name}: ${(e as Error).message}`;
  }
};

describe.each([['지엠코리아(A)', seedTypeA(NOW)], ['누리실링(B)', seedTypeB(NOW)]] as const)('%s: engines on each role’s own data (LIVE)', (_n, ds) => {
  for (const role of STAFF) {
    it(`${role}: works where the recipe is not needed; where it is, works only with the recipe — otherwise refuses with FORMULATION_EMPTY`, () => {
      const p = projectDataSet(ds, { userId: 'u', role, tenantId: ds.meta.tenantId, customerId: null, name: 'x' }, NOW);
      expect(recipeFree(p).map(([n, f]) => [n, failure(f)]).filter(([, e]) => e)).toEqual([]);
      const got = recipeBased(p).map(([n, f]) => [n, failure(f)] as const);
      if (can(role, 'formulaLines.read')) expect(got.filter(([, e]) => e)).toEqual([]);
      else {
        // coach candidates swallow per-rule errors (coach.ts safe()): for these roles the reorder/late-risk items are
        // simply missing in LIVE — recorded in B-23, not hidden behind a number
        expect(got.filter(([, e]) => e !== null && e !== 'FORMULATION_EMPTY')).toEqual([]);
        expect(got.filter(([n]) => !String(n).startsWith('오늘의')).every(([, e]) => e === 'FORMULATION_EMPTY')).toBe(true);
      }
    });
  }
});
