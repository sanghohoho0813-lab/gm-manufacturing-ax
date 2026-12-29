import type { DataSet, LedgerEntry, LocalDate, ProcessStepConfig, StepRecord } from '../types';
import { toLocalDate } from '../calendar';
import { roundHalfUp } from '../money';
import { costBreakdown } from './costing';
import { CONDITION_META } from '../conditions';

/**
 * Quality analytics (STATISTICAL — descriptive statistics with explicit sample sizes).
 * We never claim significance on small samples: any group with fewer than MIN_BATCHES
 * batches is reported as "표본 부족".
 */

export const MIN_BATCHES = 3;

function inRange(ds: DataSet, iso: string, from?: LocalDate, to?: LocalDate): boolean {
  const d = toLocalDate(iso, ds.settings.timezone);
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}

/** The step a record was made at: its own snapshot, else the current layout (older records). */
export function recordStep(ds: DataSet, r: StepRecord): { kind: ProcessStepConfig['kind']; costPerUnit: number; setupCost: number } | null {
  if (r.stepKind) return { kind: r.stepKind, costPerUnit: r.stepCostPerUnit ?? 0, setupCost: r.stepSetupCost ?? 0 };
  const s = ds.settings.processSteps.find((x) => x.id === r.stepId);
  return s ? { kind: s.kind, costPerUnit: s.costPerUnit, setupCost: s.setupCost } : null;
}

function validRecords(ds: DataSet, from?: LocalDate, to?: LocalDate) {
  return Object.values(ds.stepRecords).filter((r) => !r.correctedById && inRange(ds, r.finishedAt, from, to));
}

export interface DefectSummary {
  key: string;
  label: string;
  inputQty: number;
  defectQty: number;
  rateBp: number | null;
  batches: number;
}

export function defectByProduct(ds: DataSet, from?: LocalDate, to?: LocalDate): DefectSummary[] {
  const map = new Map<string, DefectSummary & { wos: Set<string> }>();
  for (const r of validRecords(ds, from, to)) {
    const wo = ds.workOrders[r.workOrderId];
    if (!wo) continue;
    const step = recordStep(ds, r);
    if (!step || step.kind !== 'process') continue;
    const p = ds.products[wo.productId];
    const m = map.get(wo.productId) ?? { key: wo.productId, label: p?.name ?? wo.productId, inputQty: 0, defectQty: 0, rateBp: null, batches: 0, wos: new Set<string>() };
    m.inputQty += r.goodQty + r.defectQty;
    m.defectQty += r.defectQty;
    m.wos.add(r.workOrderId);
    map.set(wo.productId, m);
  }
  return [...map.values()]
    .map(({ wos, ...m }) => ({ ...m, batches: wos.size, rateBp: m.inputQty ? roundHalfUp((m.defectQty / m.inputQty) * 10000) : null }))
    .sort((a, b) => (b.rateBp ?? 0) - (a.rateBp ?? 0));
}

export function defectByStep(ds: DataSet, from?: LocalDate, to?: LocalDate): DefectSummary[] {
  const map = new Map<string, DefectSummary & { wos: Set<string> }>();
  for (const r of validRecords(ds, from, to)) {
    const m = map.get(r.stepId) ?? { key: r.stepId, label: r.stepName, inputQty: 0, defectQty: 0, rateBp: null, batches: 0, wos: new Set<string>() };
    m.inputQty += r.goodQty + r.defectQty;
    m.defectQty += r.defectQty;
    m.wos.add(r.workOrderId);
    map.set(r.stepId, m);
  }
  return [...map.values()].map(({ wos, ...m }) => ({ ...m, batches: wos.size, rateBp: m.inputQty ? roundHalfUp((m.defectQty / m.inputQty) * 10000) : null }));
}

export interface ParetoRow {
  cause: string;
  qty: number;
  shareBp: number;
  cumulativeBp: number;
}

export function defectPareto(ds: DataSet, from?: LocalDate, to?: LocalDate): ParetoRow[] {
  const counts = new Map<string, number>();
  for (const r of validRecords(ds, from, to)) {
    if (r.defectQty <= 0) continue;
    const c = r.defectCause || '원인 미기록';
    counts.set(c, (counts.get(c) ?? 0) + r.defectQty);
  }
  const total = [...counts.values()].reduce((s, v) => s + v, 0);
  let cum = 0;
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([cause, qty]) => {
      cum += qty;
      return { cause, qty, shareBp: total ? roundHalfUp((qty / total) * 10000) : 0, cumulativeBp: total ? roundHalfUp((cum / total) * 10000) : 0 };
    });
}

export interface ConditionBin {
  label: string;
  min: number;
  max: number;
  batches: number;
  inputQty: number;
  defectQty: number;
  rateBp: number | null;
  flag: 'high' | 'normal' | 'insufficient';
}

export interface ConditionVariance {
  stepId: string;
  conditionKey: string;
  overallRateBp: number | null;
  bins: ConditionBin[];
  finding: string;
}

/**
 * Defect rate by condition band (e.g. mixing temperature). A band is flagged 'high' when it has at least
 * MIN_BATCHES batches and its defect rate is ≥ 1.5 × the overall rate. This is a descriptive signal for
 * engineers to investigate — not a causal claim.
 */
export function conditionVariance(ds: DataSet, stepId: string, conditionKey: string, edges: number[]): ConditionVariance {
  const recs = validRecords(ds).filter((r) => r.stepId === stepId && typeof r.conditions[conditionKey] === 'number');
  const totalIn = recs.reduce((s, r) => s + r.goodQty + r.defectQty, 0);
  const totalDef = recs.reduce((s, r) => s + r.defectQty, 0);
  const overall = totalIn ? roundHalfUp((totalDef / totalIn) * 10000) : null;
  const bins: ConditionBin[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const min = edges[i];
    const max = edges[i + 1];
    const inBin = recs.filter((r) => r.conditions[conditionKey] >= min && (i === edges.length - 2 ? r.conditions[conditionKey] <= max : r.conditions[conditionKey] < max));
    const input = inBin.reduce((s, r) => s + r.goodQty + r.defectQty, 0);
    const def = inBin.reduce((s, r) => s + r.defectQty, 0);
    const rate = input ? roundHalfUp((def / input) * 10000) : null;
    const batches = new Set(inBin.map((r) => r.workOrderId)).size;
    let flag: ConditionBin['flag'] = 'normal';
    if (batches < MIN_BATCHES) flag = 'insufficient';
    else if (overall !== null && rate !== null && overall > 0 && rate >= overall * 1.5) flag = 'high';
    bins.push({ label: `${min}~${max}`, min, max, batches, inputQty: input, defectQty: def, rateBp: rate, flag });
  }
  const high = bins.filter((b) => b.flag === 'high');
  const finding = high.length
    ? `${high.map((b) => b.label).join(', ')} 구간의 불량률이 전체 평균의 1.5배 이상입니다 (배치 ${high.reduce((s, b) => s + b.batches, 0)}건). 공정 조건 표준화 검토를 권장합니다.`
    : bins.some((b) => b.flag === 'insufficient')
      ? '일부 구간은 표본(배치)이 부족해 판단을 보류합니다.'
      : '구간별 불량률 차이가 기준(1.5배) 미만입니다.';
  return { stepId, conditionKey, overallRateBp: overall, bins, finding };
}

/**
 * B-12: which recorded process condition the quality analysis looks at. The temperature of a mixing step stays the
 * default (fixed bands 20~40°C, unchanged); with other process templates (assembly torque, CNC spindle speed, mould
 * temperature …) the condition with the most records is used and its bands are 4 equal ranges over the recorded values.
 */
export interface ConditionFocus { stepId: string; stepName: string; key: string; label: string; unit: string; cv: ConditionVariance }

function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

export function conditionFocus(ds: DataSet): ConditionFocus | null {
  const steps = ds.settings.processSteps.filter((s) => s.enabled && s.kind === 'process' && s.conditionKeys.length);
  const meta = (key: string) => ({ label: CONDITION_META[key]?.label ?? key, unit: CONDITION_META[key]?.unit ?? '' });
  const temp = steps.find((s) => s.conditionKeys.includes('temperatureC'));
  if (temp) return { stepId: temp.id, stepName: temp.name, key: 'temperatureC', ...meta('temperatureC'), cv: conditionVariance(ds, temp.id, 'temperatureC', [20, 25, 30, 35, 40]) };
  const recs = validRecords(ds);
  let best: { stepId: string; stepName: string; key: string; values: number[] } | null = null;
  for (const s of steps)
    for (const k of s.conditionKeys) {
      const values = recs.filter((r) => r.stepId === s.id && typeof r.conditions[k] === 'number').map((r) => r.conditions[k]);
      if (!best || values.length > best.values.length) best = { stepId: s.id, stepName: s.name, key: k, values };
    }
  if (!best || best.values.length < 2) return null;
  const min = Math.min(...best.values);
  const max = Math.max(...best.values);
  if (!(max - min > 1e-9 * Math.max(1, Math.abs(max)))) return null;
  return { stepId: best.stepId, stepName: best.stepName, key: best.key, ...meta(best.key), cv: conditionVariance(ds, best.stepId, best.key, bandEdges(min, max)) };
}

/**
 * 4–5 equal bands with a round step that cover [min, max]. 3rd red team P1: edges are start + i·step, rounded to the
 * step's own precision (never coarser), and the count is bounded — a step below the rounding unit used to stall the
 * loop until the array overflowed. The first edge is never above the smallest value (float noise must not drop it).
 */
export function bandEdges(min: number, max: number): number[] {
  // (6회차 경계값 시험) no range (all values equal, inverted or not numbers): no bands — callers show "구간 없음"
  if (!Number.isFinite(min) || !Number.isFinite(max) || !(max > min)) return [];
  const step = niceStep((max - min) / 4);
  const decimals = Math.min(12, Math.max(0, 1 - Math.floor(Math.log10(step))));
  const round = (x: number) => Number(x.toFixed(decimals));
  let start = round(Math.floor(min / step) * step);
  if (start > min) start = round(start - step);
  const edges: number[] = [];
  for (let i = 0; i <= 6; i++) {
    edges.push(round(start + i * step));
    if (edges[edges.length - 1] >= max) break;
  }
  return edges;
}

export interface PoorQualityCost {
  reworkUnits: number;
  reworkCost: number;
  scrapUnits: number;
  scrapCost: number;
  /** Material already issued to work orders that were then cancelled (fully lost). */
  cancelledBatchCost: number;
  cancelledBatches: number;
  /** (B-03) closed customer claims: credits + scrapped returned goods + scrapped stock of a held LOT */
  claimCost: number;
  claims: number;
  total: number;
  byProduct: { productId: string; reworkCost: number; scrapCost: number }[];
}

/** Cost of poor quality: rework (units × rework cost per unit) + scrap (units × standard unit cost). */
export function costOfPoorQuality(ds: DataSet, from?: LocalDate, to?: LocalDate): PoorQualityCost {
  const per = new Map<string, { productId: string; reworkCost: number; scrapCost: number }>();
  let reworkUnits = 0;
  let scrapUnits = 0;
  let reworkCost = 0;
  let scrapCost = 0;
  const unitCostCache = new Map<string, number>();
  const unitCost = (productId: string, qty: number) => {
    if (!unitCostCache.has(productId)) {
      try {
        unitCostCache.set(productId, costBreakdown(ds, productId, Math.max(qty, 1)).unitCost);
      } catch {
        unitCostCache.set(productId, 0);
      }
    }
    return unitCostCache.get(productId)!;
  };
  // B-07: material issues indexed once by work order (was a full ledger scan per inspection and per cancelled batch —
  // quadratic: 4.4s at 50k records). Same rows, same order.
  const issuesByWo = new Map<string, LedgerEntry[]>();
  for (const e of ds.ledger) {
    if (e.itemType !== 'material' || e.kind !== 'issue') continue;
    const list = issuesByWo.get(e.refId);
    if (list) list.push(e);
    else issuesByWo.set(e.refId, [e]);
  }
  const lossBooked = (woId: string) => ds.workOrders[woId]?.status === 'cancelled' && (issuesByWo.get(woId)?.length ?? 0) > 0;
  for (const ins of Object.values(ds.inspections)) {
    if (ins.status !== 'dispositioned' || !ins.inspectedAt || !inRange(ds, ins.inspectedAt, from, to)) continue;
    // cancelled batch: its whole issued material is counted below — don't count the same loss twice
    if (ins.disposition === 'scrap' && lossBooked(ins.workOrderId)) continue;
    const row = per.get(ins.productId) ?? { productId: ins.productId, reworkCost: 0, scrapCost: 0 };
    if (ins.disposition === 'rework') {
      const c = ins.dispositionQty * ds.settings.reworkCostPerUnit;
      reworkUnits += ins.dispositionQty;
      reworkCost += c;
      row.reworkCost += c;
    } else if (ins.disposition === 'scrap') {
      const c = ins.dispositionQty * unitCost(ins.productId, ins.dispositionQty);
      scrapUnits += ins.dispositionQty;
      scrapCost += c;
      row.scrapCost += c;
    }
    per.set(ins.productId, row);
  }
  // cancelled batches: everything issued is lost (their step defects are not counted twice)
  let cancelledBatchCost = 0;
  let cancelledBatches = 0;
  for (const wo of Object.values(ds.workOrders)) {
    if (wo.status !== 'cancelled' || !inRange(ds, wo.updatedAt, from, to)) continue;
    const issued = issuesByWo.get(wo.id) ?? [];
    if (!issued.length) continue;
    const c = Math.round(issued.reduce((s, e) => s + (-e.onHandDelta * e.unitPrice) / (ds.materials[e.itemId]?.unit === 'kg' ? 1000 : 1), 0));
    cancelledBatchCost += c;
    cancelledBatches++;
    const row = per.get(wo.productId) ?? { productId: wo.productId, reworkCost: 0, scrapCost: 0 };
    row.scrapCost += c;
    per.set(wo.productId, row);
  }
  // in-process defects are scrapped at standard cost
  for (const r of validRecords(ds, from, to)) {
    if (r.defectQty <= 0) continue;
    const wo = ds.workOrders[r.workOrderId];
    if (!wo || wo.status === 'cancelled') continue;
    const row = per.get(wo.productId) ?? { productId: wo.productId, reworkCost: 0, scrapCost: 0 };
    const c = r.defectQty * unitCost(wo.productId, wo.qty);
    scrapUnits += r.defectQty;
    scrapCost += c;
    row.scrapCost += c;
    per.set(wo.productId, row);
  }
  // customer claims closed in the window (external failure): the amounts booked at close
  let claimCost = 0;
  let claims = 0;
  for (const c of Object.values(ds.claims ?? {})) {
    if (c.status !== 'closed' || !c.cost || !c.closedAt || !inRange(ds, c.closedAt, from, to)) continue;
    const v = c.cost.credit + c.cost.returnScrap + c.cost.lotScrap;
    claimCost += v;
    claims++;
    const row = per.get(c.productId) ?? { productId: c.productId, reworkCost: 0, scrapCost: 0 };
    row.scrapCost += c.cost.returnScrap + c.cost.lotScrap;
    per.set(c.productId, row);
  }
  return { reworkUnits, reworkCost, scrapUnits, scrapCost, cancelledBatchCost, cancelledBatches, claimCost, claims, total: reworkCost + scrapCost + cancelledBatchCost + claimCost, byProduct: [...per.values()].sort((a, b) => b.reworkCost + b.scrapCost - (a.reworkCost + a.scrapCost)) };
}

export interface LotTrace {
  lotNo: string;
  workOrderId: string;
  productId: string;
  materials: { materialId: string; lotNo: string; qty: number }[];
  inspections: { id: string; code: string; status: string }[];
  shipments: { id: string; code: string; customerId: string; qty: number }[];
}

/** Forward/backward traceability for a finished-goods LOT. */
export function traceLot(ds: DataSet, lotNo: string): LotTrace | null {
  const wo = Object.values(ds.workOrders).find((w) => w.lotNo === lotNo);
  if (!wo) return null;
  return {
    lotNo,
    workOrderId: wo.id,
    productId: wo.productId,
    materials: wo.consumedLots.map((c) => ({ materialId: c.materialId, lotNo: c.lotNo, qty: c.qty })),
    inspections: Object.values(ds.inspections).filter((i) => i.workOrderId === wo.id).map((i) => ({ id: i.id, code: i.code, status: i.status })),
    shipments: Object.values(ds.shipments)
      .filter((s) => s.status !== 'cancelled' && s.lines.some((l) => l.lotNo === lotNo))
      .map((s) => ({ id: s.id, code: s.code, customerId: s.customerId, qty: s.lines.filter((l) => l.lotNo === lotNo).reduce((a, l) => a + l.qty, 0) })),
  };
}

/** First-pass yield of inspections in a window (passed without disposition / total decided). */
export function firstPassYield(ds: DataSet, from?: LocalDate, to?: LocalDate): { rateBp: number | null; n: number } {
  // FIRST inspection per work order only: re-inspections after rework are not first-pass attempts,
  // and a concession (특채) is a deviation, not a pass.
  const firstByWo = new Map<string, (typeof ds.inspections)[string]>();
  for (const i of Object.values(ds.inspections)) {
    if (!i.inspectedAt || i.status === 'pending' || i.status === 'cancelled') continue;
    const prev = firstByWo.get(i.workOrderId);
    if (!prev || i.inspectedAt < prev.inspectedAt!) firstByWo.set(i.workOrderId, i);
  }
  const decided = [...firstByWo.values()].filter((i) => inRange(ds, i.inspectedAt!, from, to));
  if (!decided.length) return { rateBp: null, n: 0 };
  const passed = decided.filter((i) => i.status === 'passed').length;
  return { rateBp: roundHalfUp((passed / decided.length) * 10000), n: decided.length };
}
