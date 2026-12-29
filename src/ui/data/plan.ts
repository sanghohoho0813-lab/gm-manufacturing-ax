import type { DataSet } from '@/domain/types';
import { buildSchedule, lateRisks, type LateRisk, type Schedule } from '@/domain/engines/scheduling';
import { reorderSuggestions, type ReorderSuggestion } from '@/domain/engines/inventory';
import { coachCandidates, type CoachCandidate } from '@/domain/coach';

/**
 * (B-23) One place where screens get recipe-based results: from the server when it computed them for this role
 * (LIVE, no recipes — `meta.derived`), otherwise from the engines in the browser as before (DEMO, or roles with
 * recipes). `reorder` is null when this role is not given material demand (영업 in LIVE) — show "not calculated
 * here", never 0.
 */
/** Server results are only trusted in LIVE (a hand-made DEMO backup could carry the field). */
function serverResults(eds: DataSet) {
  return eds.meta.mode === 'LIVE' ? eds.meta.derived ?? null : null;
}

export function planFor(eds: DataSet, now: string): { sched: Schedule; risks: LateRisk[] } {
  const d = serverResults(eds);
  if (d) return { sched: d.schedule, risks: d.lateRisks };
  const sched = buildSchedule(eds, now);
  return { sched, risks: lateRisks(eds, now, sched) };
}

export function reorderFor(eds: DataSet, now: string): ReorderSuggestion[] | null {
  const d = serverResults(eds);
  return d ? d.reorder : reorderSuggestions(eds, now);
}

export function coachFor(eds: DataSet, now: string): CoachCandidate[] {
  const d = serverResults(eds);
  return d ? d.coach : coachCandidates(eds, now);
}

/** A recipe-based figure this role cannot have in the browser (LIVE, no recipes) → null instead of a crash. */
export function unlessRecipeHidden<T>(eds: DataSet, f: () => T): T | null {
  try {
    return f();
  } catch (e) {
    if (serverResults(eds) && (e as { code?: string }).code === 'FORMULATION_EMPTY') return null;
    throw e;
  }
}

/** Product figures from the server (LIVE, no recipes) — producible is rounded down (see domain/derived.ts). */
export function serverProductFigures(eds: DataSet) {
  return serverResults(eds)?.products ?? null;
}
