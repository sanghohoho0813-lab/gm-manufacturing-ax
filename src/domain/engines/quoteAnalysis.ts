import { roughDown, roughText } from '../disclosure';
import type { DataSet, LocalDate } from '../types';
import { costBreakdown, suggestedPrice, type CostBreakdown } from './costing';
import { assessFeasibility, type FeasibilityResult } from './scheduling';
import { producibleQty, stockPositions } from './inventory';
import { unplannedOrderLines, evaluateMerge, type MergeSuggestion } from './batching';
import { marginBp } from '../money';

/**
 * Quote workbench analysis — composes the deterministic engines into one explainable decision:
 * cost → margin → producibility → delivery feasibility → merge opportunity → approval need.
 */

export interface QuoteLineAnalysis {
  productId: string;
  qty: number;
  cost: CostBreakdown;
  suggestedPrice: number;
  proposedPrice: number;
  marginBp: number | null;
  belowMinMargin: boolean;
  producibleNow: number;
  limitingMaterialId: string | null;
  feasibility: FeasibilityResult;
  merge: MergeSuggestion | null;
  reasons: string[];
  /** True when at least one material (formula or packaging) is short for this quantity. */
  materialShort: boolean;
  /** this quantity can be made from stock now (yes/no). producibleNow is rounded down when the recipe is redacted. */
  canMakeNow: boolean;
  /**
   * True when the analysis was built for a role without recipe/material-price access: no
   * per-material lines, quantities or ids, and material + packaging cost reported as ONE total
   * (a single packaging item's total would otherwise equal its purchase price).
   */
  recipeRedacted: boolean;
}

export function analyzeQuoteLine(
  ds: DataSet,
  productId: string,
  qty: number,
  proposedPrice: number | null,
  requestedDate: LocalDate | null,
  nowIso: string,
  opts: { redactRecipe?: boolean } = {},
): QuoteLineAnalysis {
  const redact = opts.redactRecipe === true;
  const full = costBreakdown(ds, productId, qty);
  const cost = redact
    ? { ...full, formulationId: '', requirements: [], materialCost: full.materialCost + full.packagingCost, packagingCost: 0, unitMaterial: full.unitMaterial + full.unitPackaging, unitPackaging: 0 }
    : full;
  const sp = suggestedPrice(cost.unitCost, ds.settings.targetMarginBp);
  const price = proposedPrice && proposedPrice > 0 ? proposedPrice : sp;
  const m = marginBp(price, cost.unitCost);
  const positions = stockPositions(ds, 'material');
  const prod = producibleQty(ds, productId, positions);
  const fullFeas = assessFeasibility(ds, productId, qty, requestedDate, nowIso);
  const materialShort = fullFeas.shortages.length > 0;
  // shortage quantities = batch grams per material → they would reveal the recipe ratios
  // the per-material lead time would let a caller bisect qty to find each material's per-unit need,
  // so redacted results keep only "short or not" and the resulting ship date
  const feas = redact
    ? { ...fullFeas, shortages: [], materialReadyDate: '', reasons: fullFeas.reasons.map((r) => r.replace(/원재료 \d+종이 부족하여 입고\(최대 \d+영업일\) 후/, '원재료 일부가 부족하여 입고 후')) }
    : fullFeas;
  const pending = unplannedOrderLines(ds)[productId] ?? [];
  let merge: MergeSuggestion | null = null;
  if (pending.length) {
    merge = evaluateMerge(ds, productId, [...pending, { orderId: '__quote__', orderCode: '이번 견적', customerId: '', qty, promisedDate: requestedDate ?? feas.shipDate ?? pending[0].promisedDate }], nowIso);
  }
  const reasons: string[] = [];
  reasons.push(
    redact
      ? `단위원가 ${cost.unitCost.toLocaleString('ko-KR')}원 = 원재료·포장재 ${cost.unitMaterial.toLocaleString('ko-KR')} + 가공·셋업 ${cost.unitConversion.toLocaleString('ko-KR')} + 불량 여유 ${cost.unitScrap.toLocaleString('ko-KR')}`
      : `단위원가 ${cost.unitCost.toLocaleString('ko-KR')}원 = 원재료 ${cost.unitMaterial.toLocaleString('ko-KR')} + 포장재 ${cost.unitPackaging.toLocaleString('ko-KR')} + 가공·셋업 ${cost.unitConversion.toLocaleString('ko-KR')} + 불량 여유 ${cost.unitScrap.toLocaleString('ko-KR')}`,
  );
  reasons.push(`불량 여유율 ${(cost.scrapRateBp / 100).toFixed(1)}% (${cost.scrapRateSource === 'measured' ? '실제 공정 실적 기준' : '기본 설정값 — 실적 부족'})`);
  if (m !== null && m < ds.settings.minMarginBp) reasons.push(`제안가 마진 ${(m / 100).toFixed(1)}%가 최소 기준 ${(ds.settings.minMarginBp / 100).toFixed(0)}%보다 낮아 대표 승인이 필요합니다.`);
  // (B-23 review) roles without recipes get the count rounded down — the exact count ÷ the limiting material's
  // visible stock gives its amount per unit (domain/disclosure.ts)
  if (redact) reasons.push(prod.qty >= qty ? `현재 가용 원재료로 ${roughText(roughDown(prod.qty))} 생산할 수 있습니다.` : `현재 가용 원재료로는 이번 수량을 모두 만들 수 없습니다(약 ${roughText(roughDown(prod.qty))}) — 부족 원료는 구매 담당 확인.`);
  else if (prod.qty >= qty) reasons.push(`현재 가용 원재료로 ${prod.qty.toLocaleString('ko-KR')}개까지 생산할 수 있습니다.`);
  else reasons.push(`현재 가용 원재료로는 ${prod.qty.toLocaleString('ko-KR')}개만 생산할 수 있습니다 (제약 원료: ${prod.limitingMaterialId ? ds.materials[prod.limitingMaterialId]?.name : '-'}).`);
  reasons.push(...feas.reasons);
  if (merge?.recommended) reasons.push(`같은 제품의 확정 주문 ${pending.length}건과 함께 생산하면 셋업비 ${merge.setupSavings.toLocaleString('ko-KR')}원을 줄일 수 있습니다.`);
  return {
    productId,
    qty,
    cost,
    suggestedPrice: sp,
    proposedPrice: price,
    marginBp: m,
    belowMinMargin: m !== null && m < ds.settings.minMarginBp,
    producibleNow: redact ? roughDown(prod.qty) : prod.qty,
    canMakeNow: prod.qty >= qty,
    limitingMaterialId: redact ? null : prod.limitingMaterialId,
    feasibility: feas,
    merge,
    reasons,
    materialShort,
    recipeRedacted: redact,
  };
}
