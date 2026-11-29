import type { DataSet, Formulation, Material, Product, ProcessStepConfig } from '../types';
import { DomainError, materialMilliCost, milliToWon, marginBp, priceForMargin, roundHalfUp } from '../money';

/**
 * BOM / formulation requirement and product costing engine (RULE / arithmetic — no AI).
 *
 * Requirement of a kg-material per EA = fillWeightG × bp/10000 × (1 + processLoss).
 * Batch requirements are rounded UP to whole grams per material.
 */

export interface MaterialRequirement {
  materialId: string;
  /** Base units (g or ea) required for the batch, rounded up. */
  qty: number;
  unit: 'kg' | 'ea';
  /** Cost of this requirement at the price vector used (KRW, rounded). */
  cost: number;
  role: 'formula' | 'packaging';
}

export type PriceVector = Record<string, number>;

export function currentPrices(ds: DataSet): PriceVector {
  const out: PriceVector = {};
  for (const m of Object.values(ds.materials)) out[m.id] = m.price;
  return out;
}

export function validateFormulationLines(f: Pick<Formulation, 'lines'>): void {
  if (!f.lines.length) throw new DomainError('FORMULATION_EMPTY', '배합 구성 원료가 없습니다.');
  let total = 0;
  const seen = new Set<string>();
  for (const line of f.lines) {
    if (!Number.isInteger(line.bp) || line.bp <= 0) {
      throw new DomainError('FORMULATION_RATIO', '배합 비율은 0보다 큰 값이어야 합니다.', { materialId: line.materialId });
    }
    if (seen.has(line.materialId)) {
      throw new DomainError('FORMULATION_DUP', '같은 원료가 두 번 들어 있습니다.', { materialId: line.materialId });
    }
    seen.add(line.materialId);
    total += line.bp;
  }
  if (total !== 10000) {
    throw new DomainError('FORMULATION_SUM', `배합 비율 합계가 100%가 아닙니다 (현재 ${(total / 100).toFixed(2)}%).`, { total });
  }
}

function getMaterial(ds: DataSet, id: string): Material {
  const m = ds.materials[id];
  if (!m) throw new DomainError('NOT_FOUND', `원료를 찾을 수 없습니다: ${id}`);
  return m;
}

/** Requirements for producing `qty` EA of a product with the given formulation. */
export function batchRequirements(
  ds: DataSet,
  product: Product,
  formulation: Formulation,
  qty: number,
  prices: PriceVector = currentPrices(ds),
): MaterialRequirement[] {
  if (!Number.isInteger(qty) || qty <= 0) throw new DomainError('INVALID_QTY', '수량은 1 이상의 정수여야 합니다.');
  validateFormulationLines(formulation);
  const lossFactor = 1 + formulation.processLossBp / 10000;
  const reqs: MaterialRequirement[] = [];
  for (const line of formulation.lines) {
    const m = getMaterial(ds, line.materialId);
    const grams = Math.ceil((product.fillWeightG * qty * line.bp * lossFactor) / 10000 - 1e-9);
    const price = prices[m.id] ?? m.price;
    reqs.push({
      materialId: m.id,
      qty: grams,
      unit: m.unit,
      cost: milliToWon(materialMilliCost(grams, price, m.unit)),
      role: 'formula',
    });
  }
  for (const p of product.packaging) {
    const m = getMaterial(ds, p.materialId);
    const pieces = p.qtyPerUnit * qty;
    const price = prices[m.id] ?? m.price;
    reqs.push({ materialId: m.id, qty: pieces, unit: m.unit, cost: milliToWon(materialMilliCost(pieces, price, m.unit)), role: 'packaging' });
  }
  return reqs;
}

/** KRW per kg of mixed compound (before packaging), at a price vector. Includes process loss. */
export function formulationCostPerKg(ds: DataSet, formulation: Pick<Formulation, 'lines' | 'processLossBp'>, prices: PriceVector = currentPrices(ds)): number {
  validateFormulationLines(formulation);
  let milli = 0;
  for (const line of formulation.lines) {
    const m = getMaterial(ds, line.materialId);
    const price = prices[m.id] ?? m.price;
    // grams of this material per 1 kg compound = bp/10 ; milli-won = grams × price/kg
    milli += (line.bp / 10) * price;
  }
  return roundHalfUp((milli / 1000) * (1 + formulation.processLossBp / 10000));
}

export interface CostBreakdown {
  productId: string;
  formulationId: string;
  batchQty: number;
  materialCost: number;
  packagingCost: number;
  conversionCost: number;
  setupCost: number;
  scrapAllowance: number;
  /** Per-EA values */
  unitMaterial: number;
  unitPackaging: number;
  unitConversion: number;
  unitScrap: number;
  unitCost: number;
  scrapRateBp: number;
  scrapRateSource: 'measured' | 'default';
  requirements: MaterialRequirement[];
  steps: { stepId: string; name: string; perUnit: number; setup: number }[];
}

export function activeSteps(steps: ProcessStepConfig[]): ProcessStepConfig[] {
  return steps.filter((s) => s.enabled);
}

/**
 * Full unit cost for a batch of `qty`. Setup cost is spread over the batch — which is exactly
 * why merging orders of the same product lowers unit cost (see batching engine).
 * Scrap allowance: unitCost / (1 − scrapRate) − unitCost, using measured product scrap rate when
 * the sample is large enough, otherwise the tenant default (source is reported).
 */
export function costBreakdown(
  ds: DataSet,
  productId: string,
  qty: number,
  opts: { prices?: PriceVector; formulationId?: string; scrapRateBp?: number } = {},
): CostBreakdown {
  const product = ds.products[productId];
  if (!product) throw new DomainError('NOT_FOUND', '제품을 찾을 수 없습니다.');
  const formulationId = opts.formulationId ?? product.formulationId;
  if (!formulationId) throw new DomainError('NO_FORMULATION', '승인된 배합(제품 구성표)이 없는 제품입니다.');
  const formulation = ds.formulations[formulationId];
  if (!formulation) throw new DomainError('NOT_FOUND', '배합을 찾을 수 없습니다.');
  const prices = opts.prices ?? currentPrices(ds);
  const reqs = batchRequirements(ds, product, formulation, qty, prices);
  const materialCost = reqs.filter((r) => r.role === 'formula').reduce((s, r) => s + r.cost, 0);
  const packagingCost = reqs.filter((r) => r.role === 'packaging').reduce((s, r) => s + r.cost, 0);
  const steps = activeSteps(ds.settings.processSteps).map((s) => ({ stepId: s.id, name: s.name, perUnit: s.costPerUnit, setup: s.setupCost }));
  const conversionCost = steps.reduce((s, st) => s + st.perUnit * qty, 0);
  const setupCost = steps.reduce((s, st) => s + st.setup, 0);

  let scrapRateBp = ds.settings.defaultScrapRateBp;
  let scrapRateSource: 'measured' | 'default' = 'default';
  if (opts.scrapRateBp !== undefined) {
    scrapRateBp = opts.scrapRateBp;
    scrapRateSource = 'measured';
  } else {
    const measured = measuredScrapRate(ds, productId);
    if (measured) {
      scrapRateBp = measured.rateBp;
      scrapRateSource = 'measured';
    }
  }
  const base = materialCost + packagingCost + conversionCost + setupCost;
  // allowance is capped at 50 % loss so a broken record can never produce absurd or zero allowances
  const effectiveBp = Math.min(Math.max(scrapRateBp, 0), 5000);
  const withScrap = base / (1 - effectiveBp / 10000);
  const scrapAllowance = roundHalfUp(withScrap - base);
  const total = base + scrapAllowance;
  return {
    productId,
    formulationId,
    batchQty: qty,
    materialCost,
    packagingCost,
    conversionCost,
    setupCost,
    scrapAllowance,
    unitMaterial: roundHalfUp(materialCost / qty),
    unitPackaging: roundHalfUp(packagingCost / qty),
    unitConversion: roundHalfUp((conversionCost + setupCost) / qty),
    unitScrap: roundHalfUp(scrapAllowance / qty),
    unitCost: roundHalfUp(total / qty),
    scrapRateBp,
    scrapRateSource,
    requirements: reqs,
    steps,
  };
}

/** Measured scrap+defect rate for a product from step records; null when fewer than 500 units observed. */
/**
 * Measured yield loss of a product = 1 − Σ(final good output) / Σ(planned batch quantity) over
 * COMPLETED work orders. Losses compound across steps and include QC scrap, so this is the real
 * "how much of what we start never ships" rate (cancelled batches are booked as quality cost).
 */
export function measuredScrapRate(ds: DataSet, productId: string, minUnits = 500): { rateBp: number; units: number } | null {
  let planned = 0;
  let good = 0;
  for (const wo of Object.values(ds.workOrders)) {
    if (wo.productId !== productId || wo.status !== 'completed' || wo.qty <= 0) continue;
    planned += wo.qty;
    good += Math.min(wo.goodQty, wo.qty);
  }
  if (planned < minUnits) return null;
  return { rateBp: roundHalfUp(((planned - good) / planned) * 10000), units: planned };
}

export interface PriceImpactRow {
  productId: string;
  productName: string;
  unitCostBefore: number;
  unitCostAfter: number;
  delta: number;
  deltaBp: number;
  marginBeforeBp: number | null;
  marginAfterBp: number | null;
  monthlyVolume: number;
  monthlyImpact: number;
}

/**
 * Raw-material price change impact on every active product, using the standard batch size
 * (recent average work-order size, or minimum order qty).
 */
export function priceImpact(ds: DataSet, changes: Record<string, number>, monthlyVolumes: Record<string, number>): PriceImpactRow[] {
  const base = currentPrices(ds);
  const after: PriceVector = { ...base, ...changes };
  const rows: PriceImpactRow[] = [];
  for (const p of Object.values(ds.products)) {
    if (p.status !== 'active' || !p.formulationId) continue;
    const batch = standardBatchQty(ds, p.id);
    const before = costBreakdown(ds, p.id, batch, { prices: base });
    const aft = costBreakdown(ds, p.id, batch, { prices: after });
    const vol = monthlyVolumes[p.id] ?? 0;
    rows.push({
      productId: p.id,
      productName: p.name,
      unitCostBefore: before.unitCost,
      unitCostAfter: aft.unitCost,
      delta: aft.unitCost - before.unitCost,
      deltaBp: before.unitCost > 0 ? roundHalfUp(((aft.unitCost - before.unitCost) / before.unitCost) * 10000) : 0,
      marginBeforeBp: marginBp(p.listPrice, before.unitCost),
      marginAfterBp: marginBp(p.listPrice, aft.unitCost),
      monthlyVolume: vol,
      monthlyImpact: (aft.unitCost - before.unitCost) * vol,
    });
  }
  return rows.sort((a, b) => b.monthlyImpact - a.monthlyImpact || b.delta - a.delta);
}

/** Average completed work-order size for a product (last 10), falling back to min order qty × 2. */
export function standardBatchQty(ds: DataSet, productId: string): number {
  const wos = Object.values(ds.workOrders)
    .filter((w) => w.productId === productId && w.status === 'completed')
    .sort((a, b) => (a.completedAt ?? '').localeCompare(b.completedAt ?? ''))
    .slice(-10);
  if (wos.length) return Math.max(1, roundHalfUp(wos.reduce((s, w) => s + w.qty, 0) / wos.length));
  const p = ds.products[productId];
  return Math.max(1, (p?.minOrderQty ?? 100) * 2);
}

export function suggestedPrice(unitCost: number, targetMarginBp: number): number {
  return priceForMargin(unitCost, targetMarginBp);
}
