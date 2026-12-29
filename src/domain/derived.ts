import type { DataSet, ISODateTime, Role } from './types';
import { can } from './permissions';
import { buildSchedule, lateRisks, type LateRisk, type Schedule } from './engines/scheduling';
import { producibleQty, reorderSuggestions, stockPositions, type ReorderSuggestion } from './engines/inventory';
import { costBreakdown, standardBatchQty } from './engines/costing';
import { coachCandidates, type CoachCandidate } from './coach';

/**
 * (6회차 B-23 1단계) LIVE roles that are not given recipes (영업·구매) cannot run recipe-based engines in the browser.
 * The server runs them on the FULL data and sends only results that do not reveal a recipe, the same way the quote
 * cost analysis works (D-20):
 *  - schedule and late-delivery risks: dates, step loads, work-order quantities (already visible) and the names of
 *    materials that block a work order — no per-material quantities;
 *  - reorder suggestions (planned material demand) only to 구매 — buying the right amount is their job; for 영업 the
 *    demand of a single scheduled product would reveal its ratios, so it is not sent (null = "not calculated here");
 *  - today's AX items only for the member's own role (other roles' items carry their own numbers);
 *  - per product: how many can be made from stock now, ROUNDED DOWN to one significant digit (independent review:
 *    the exact count divided into the visible stock of the limiting material gave its grams per unit within 0.2%)
 *    and, for a role that reads costs (영업), the standard unit cost total (as in the quote analysis — no lines).
 *
 * Limits (D-89, BACKLOG B-25): this hides recipes from the screens and from what is sent with them. It does not stop
 * a person who sees exact material movements over time (재고 원장, 구매의 소요량) from estimating ratios — that needs
 * a decision on who may see material movements.
 * Roles with recipes compute everything in the browser as before (null).
 */
export interface DerivedPlan {
  at: ISODateTime;
  schedule: Schedule;
  lateRisks: LateRisk[];
  reorder: ReorderSuggestion[] | null;
  coach: CoachCandidate[];
  products: Record<string, { producible: number | null; unitCost: number | null }>;
}

/** 674 → 600, 1,234 → 1,000, 7 → 7: enough to answer "can we make this order?", not enough to work back a ratio. */
export function roughDown(n: number): number {
  if (!(n >= 10)) return Math.max(0, Math.floor(n));
  const unit = 10 ** Math.floor(Math.log10(n));
  return Math.floor(n / unit) * unit;
}

function attempt<T>(f: () => T): T | null {
  try {
    return f();
  } catch {
    return null;
  }
}

export function derivedFor(full: DataSet, role: Role, nowIso: string): DerivedPlan | null {
  if (role === 'customer' || can(role, 'formulaLines.read')) return null;
  const schedule = buildSchedule(full, nowIso);
  const positions = stockPositions(full, 'material');
  const readsCost = can(role, 'cost.read');
  const products: DerivedPlan['products'] = {};
  for (const p of Object.values(full.products)) {
    products[p.id] = {
      producible: p.formulationId ? attempt(() => roughDown(producibleQty(full, p.id, positions).qty)) : null,
      unitCost: readsCost && p.formulationId ? attempt(() => costBreakdown(full, p.id, standardBatchQty(full, p.id)).unitCost) : null,
    };
  }
  return {
    at: nowIso,
    schedule,
    lateRisks: lateRisks(full, nowIso, schedule),
    reorder: role === 'purchasing' ? reorderSuggestions(full, nowIso) : null,
    coach: coachCandidates(full, nowIso).filter((c) => c.role === role),
    products,
  };
}
