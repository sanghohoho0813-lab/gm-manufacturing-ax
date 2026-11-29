import type { DataSet, LocalDate } from '../types';
import { costBreakdown } from './costing';
import { buildSchedule } from './scheduling';
import { dayNumber, diffDays, toLocalDate, nextWorkDay } from '../calendar';
import { roundHalfUp } from '../money';

/**
 * Merge-production economics (RULE + arithmetic):
 *   setup savings  = (batches − 1) × Σ step setup cost
 *   holding cost   = Σ later lines: qty × unit cost × annual holding rate × days produced early / 365
 *   net benefit    = setup savings − holding cost
 * A merge is only recommended when net benefit > 0 AND the merged batch does not make any order late.
 */

export interface MergeLine {
  orderId: string;
  orderCode: string;
  customerId: string;
  qty: number;
  promisedDate: LocalDate;
}

export interface MergeSuggestion {
  productId: string;
  lines: MergeLine[];
  totalQty: number;
  setupSavings: number;
  holdingCost: number;
  netBenefit: number;
  unitCostSeparate: number;
  unitCostMerged: number;
  mergedShipDate: LocalDate | null;
  meetsAllDueDates: boolean;
  recommended: boolean;
  reasons: string[];
}

export function unplannedOrderLines(ds: DataSet): Record<string, MergeLine[]> {
  const byProduct: Record<string, MergeLine[]> = {};
  for (const o of Object.values(ds.orders)) {
    if (o.status !== 'confirmed') continue;
    for (const line of o.lines) {
      const planned = Object.values(ds.workOrders)
        .filter((w) => w.status !== 'cancelled' && w.productId === line.productId)
        .flatMap((w) => w.allocations)
        .filter((a) => a.orderId === o.id)
        .reduce((s, a) => s + a.qty, 0);
      const remaining = line.qty - planned;
      if (remaining <= 0) continue;
      (byProduct[line.productId] ??= []).push({ orderId: o.id, orderCode: o.code, customerId: o.customerId, qty: remaining, promisedDate: o.promisedDate });
    }
  }
  return byProduct;
}

export function evaluateMerge(ds: DataSet, productId: string, lines: MergeLine[], nowIso: string): MergeSuggestion {
  const sorted = [...lines].sort((a, b) => a.promisedDate.localeCompare(b.promisedDate));
  const totalQty = sorted.reduce((s, l) => s + l.qty, 0);
  const setupPerBatch = ds.settings.processSteps.filter((s) => s.enabled).reduce((s, st) => s + st.setupCost, 0);
  const setupSavings = setupPerBatch * (sorted.length - 1);
  const merged = costBreakdown(ds, productId, totalQty);
  const separateTotal = sorted.reduce((s, l) => s + costBreakdown(ds, productId, l.qty).unitCost * l.qty, 0);
  const earliest = sorted[0].promisedDate;
  let holding = 0;
  for (const l of sorted.slice(1)) {
    const early = Math.max(0, diffDays(l.promisedDate, earliest));
    holding += (l.qty * merged.unitCost * (ds.settings.holdingCostRateBpPerYear / 10000) * early) / 365;
  }
  const holdingCost = roundHalfUp(holding);
  const today = nextWorkDay(toLocalDate(nowIso, ds.settings.timezone), ds.settings.workDays);
  const sched = buildSchedule(ds, nowIso, { extra: [{ id: '__merge__', productId, qty: totalQty, priority: 0, plannedStart: today, promisedDate: earliest }] });
  const mine = sched.workOrders.find((w) => w.workOrderId === '__merge__')!;
  const meets = !!mine.shipDate && dayNumber(mine.shipDate) <= dayNumber(earliest);
  const net = setupSavings - holdingCost;
  const reasons: string[] = [
    `같은 제품 주문 ${sorted.length}건을 한 번에 생산하면 공정 준비·세척(셋업) ${sorted.length - 1}회를 줄입니다.`,
    `미리 생산한 재고의 보관비용(연 ${(ds.settings.holdingCostRateBpPerYear / 100).toFixed(0)}% 가정)을 차감했습니다.`,
  ];
  if (!meets) reasons.push('합쳐서 생산하면 가장 빠른 납기를 맞추지 못해 권장하지 않습니다.');
  return {
    productId,
    lines: sorted,
    totalQty,
    setupSavings,
    holdingCost,
    netBenefit: net,
    unitCostSeparate: totalQty ? roundHalfUp(separateTotal / totalQty) : 0,
    unitCostMerged: merged.unitCost,
    mergedShipDate: mine.shipDate,
    meetsAllDueDates: meets,
    recommended: meets && net > 0 && sorted.length > 1,
    reasons,
  };
}

export function mergeSuggestions(ds: DataSet, nowIso: string): MergeSuggestion[] {
  const out: MergeSuggestion[] = [];
  for (const [productId, lines] of Object.entries(unplannedOrderLines(ds))) {
    if (lines.length < 2) continue;
    const p = ds.products[productId];
    if (!p?.formulationId) continue;
    out.push(evaluateMerge(ds, productId, lines, nowIso));
  }
  return out.sort((a, b) => b.netBenefit - a.netBenefit);
}
