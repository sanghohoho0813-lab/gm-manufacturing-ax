import type { DataSet, LedgerEntry, LocalDate, Material } from '../types';
import { batchRequirements, standardBatchQty } from './costing';
import { addDays, dayNumber, diffDays, toLocalDate } from '../calendar';
import { ceilTo, materialMilliCost, milliToWon, roundHalfUp } from '../money';

/**
 * Inventory engine. Stock is NEVER stored as a mutable number: on-hand and reserved quantities
 * are always derived from the append-only ledger (single source of truth).
 */

export interface StockPosition {
  itemId: string;
  onHand: number;
  reserved: number;
  available: number;
  onOrder: number;
}

export function stockPositions(ds: DataSet, itemType: 'material' | 'product'): Record<string, StockPosition> {
  const out: Record<string, StockPosition> = {};
  const ensure = (id: string) => (out[id] ??= { itemId: id, onHand: 0, reserved: 0, available: 0, onOrder: 0 });
  if (itemType === 'material') for (const m of Object.values(ds.materials)) ensure(m.id);
  else for (const p of Object.values(ds.products)) ensure(p.id);
  for (const e of ds.ledger) {
    if (e.itemType !== itemType) continue;
    const pos = ensure(e.itemId);
    pos.onHand += e.onHandDelta;
    pos.reserved += e.reservedDelta;
  }
  if (itemType === 'material') {
    for (const po of Object.values(ds.purchaseOrders)) {
      if (po.status === 'ordered') ensure(po.materialId).onOrder += po.qty;
    }
  }
  for (const pos of Object.values(out)) pos.available = pos.onHand - pos.reserved;
  return out;
}

export interface LotBalance {
  itemId: string;
  lotNo: string;
  qty: number;
  receivedAt: string;
  unitPrice: number;
}

/** Remaining quantity per lot, oldest first (FIFO order). */
export function lotBalances(ds: DataSet, itemId: string): LotBalance[] {
  const lots = new Map<string, LotBalance>();
  for (const e of ds.ledger) {
    if (e.itemId !== itemId || e.onHandDelta === 0) continue;
    const lot = lots.get(e.lotNo) ?? { itemId, lotNo: e.lotNo, qty: 0, receivedAt: e.occurredAt, unitPrice: e.unitPrice };
    if ((e.kind === 'receipt' || e.kind === 'fg_receipt') && e.occurredAt < lot.receivedAt) lot.receivedAt = e.occurredAt;
    if (e.kind === 'receipt' || e.kind === 'fg_receipt') lot.unitPrice = e.unitPrice;
    lot.qty += e.onHandDelta;
    lots.set(e.lotNo, lot);
  }
  return [...lots.values()].filter((l) => l.qty > 0).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
}

/** FIFO allocation of `qty` from lots. Returns null if not enough stock. */
export function allocateFifo(ds: DataSet, itemId: string, qty: number): { lotNo: string; qty: number; unitPrice: number }[] | null {
  const lots = lotBalances(ds, itemId);
  const out: { lotNo: string; qty: number; unitPrice: number }[] = [];
  let remaining = qty;
  for (const lot of lots) {
    if (remaining <= 0) break;
    const take = Math.min(lot.qty, remaining);
    out.push({ lotNo: lot.lotNo, qty: take, unitPrice: lot.unitPrice });
    remaining -= take;
  }
  return remaining > 0 ? null : out;
}

export interface Shortage {
  materialId: string;
  required: number;
  available: number;
  shortBy: number;
  unit: 'kg' | 'ea';
}

/** Material shortages for producing qty EA of a product (against AVAILABLE = on-hand − reserved). */
export function shortagesFor(ds: DataSet, productId: string, qty: number, positions = stockPositions(ds, 'material')): Shortage[] {
  const product = ds.products[productId];
  if (!product?.formulationId) return [];
  const f = ds.formulations[product.formulationId];
  if (!f) return [];
  const reqs = batchRequirements(ds, product, f, qty);
  const out: Shortage[] = [];
  for (const r of reqs) {
    const avail = positions[r.materialId]?.available ?? 0;
    if (r.qty > avail) out.push({ materialId: r.materialId, required: r.qty, available: avail, shortBy: r.qty - avail, unit: r.unit });
  }
  return out;
}

/** Max EA producible now from available stock, and the limiting material. */
export function producibleQty(ds: DataSet, productId: string, positions = stockPositions(ds, 'material')): { qty: number; limitingMaterialId: string | null } {
  const product = ds.products[productId];
  if (!product?.formulationId) return { qty: 0, limitingMaterialId: null };
  const f = ds.formulations[product.formulationId];
  if (!f) return { qty: 0, limitingMaterialId: null };
  // per-unit requirement (unrounded) for every material
  const lossFactor = 1 + f.processLossBp / 10000;
  let best = Number.POSITIVE_INFINITY;
  let limiting: string | null = null;
  for (const line of f.lines) {
    const perUnit = (product.fillWeightG * line.bp * lossFactor) / 10000;
    const avail = Math.max(0, positions[line.materialId]?.available ?? 0);
    const can = Math.floor(avail / perUnit + 1e-9);
    if (can < best) {
      best = can;
      limiting = line.materialId;
    }
  }
  for (const p of product.packaging) {
    const avail = Math.max(0, positions[p.materialId]?.available ?? 0);
    const can = Math.floor(avail / p.qtyPerUnit);
    if (can < best) {
      best = can;
      limiting = p.materialId;
    }
  }
  if (!Number.isFinite(best)) best = 0;
  // Batch rounding (ceil per material) can make the exact max one unit lower; verify downward.
  let q = best;
  while (q > 0 && shortagesFor(ds, productId, q, positions).length > 0) q--;
  return { qty: q, limitingMaterialId: limiting };
}

/** Average daily usage (issued quantity) over the last `windowDays` days. */
export function averageDailyUsage(ds: DataSet, materialId: string, nowIso: string, windowDays = 60): number {
  if (!(windowDays > 0)) return 0; // (6회차 경계값 시험) an empty window has no usage, never NaN
  const today = toLocalDate(nowIso, ds.settings.timezone);
  const from = addDays(today, -windowDays);
  let issued = 0;
  for (const e of ds.ledger) {
    if (e.itemId !== materialId || e.itemType !== 'material') continue;
    if (e.kind !== 'issue' && !(e.kind === 'reversal' && e.onHandDelta > 0)) continue;
    const d = toLocalDate(e.occurredAt, ds.settings.timezone);
    if (dayNumber(d) <= dayNumber(from) || dayNumber(d) > dayNumber(today)) continue;
    issued += -e.onHandDelta;
  }
  return Math.max(0, issued) / windowDays;
}

/** Material demand of planned/released work orders not yet issued, plus open confirmed orders not yet planned. */
export function plannedDemand(ds: DataSet): Record<string, number> {
  const demand: Record<string, number> = {};
  const add = (id: string, q: number) => (demand[id] = (demand[id] ?? 0) + q);
  for (const wo of Object.values(ds.workOrders)) {
    if (wo.status !== 'planned') continue; // released WOs are already reserved in the ledger
    const p = ds.products[wo.productId];
    const f = ds.formulations[wo.formulationId];
    if (!p || !f) continue;
    for (const r of batchRequirements(ds, p, f, wo.qty)) add(r.materialId, r.qty);
  }
  for (const o of Object.values(ds.orders)) {
    if (o.status !== 'placed' && o.status !== 'confirmed') continue;
    for (const line of o.lines) {
      const planned = Object.values(ds.workOrders)
        .filter((w) => w.status !== 'cancelled')
        .flatMap((w) => w.allocations)
        .filter((a) => a.orderId === o.id)
        .reduce((s, a) => s + a.qty, 0);
      const remaining = line.qty - planned;
      if (remaining <= 0) continue;
      const p = ds.products[line.productId];
      if (!p?.formulationId) continue;
      const f = ds.formulations[p.formulationId];
      if (!f) continue;
      for (const r of batchRequirements(ds, p, f, remaining)) add(r.materialId, r.qty);
    }
  }
  return demand;
}

export interface ReorderSuggestion {
  materialId: string;
  materialName: string;
  unit: 'kg' | 'ea';
  available: number;
  onOrder: number;
  safetyStock: number;
  dailyUsage: number;
  leadTimeDays: number;
  reorderPoint: number;
  plannedDemand: number;
  suggestedQty: number;
  estimatedCost: number;
  urgency: 'critical' | 'soon' | 'ok';
  /** Days of cover left at current usage (null when usage is 0). */
  coverDays: number | null;
  reasons: string[];
}

/**
 * Rule-based reorder recommendation:
 *   reorder point = daily usage × lead time + safety stock
 *   suggested qty = planned demand + reorder point − (available + on order), rounded up to order multiple.
 * 'critical' when planned demand exceeds available + on order (production would stop).
 */
export function reorderSuggestions(ds: DataSet, nowIso: string): ReorderSuggestion[] {
  const pos = stockPositions(ds, 'material');
  const demand = plannedDemand(ds);
  const out: ReorderSuggestion[] = [];
  for (const m of Object.values(ds.materials)) {
    const p = pos[m.id];
    const usage = averageDailyUsage(ds, m.id, nowIso);
    const rop = roundHalfUp(usage * m.leadTimeDays + m.safetyStock);
    const need = demand[m.id] ?? 0;
    const projected = p.available + p.onOrder - need;
    const gap = need + rop - (p.available + p.onOrder);
    const reasons: string[] = [];
    let urgency: ReorderSuggestion['urgency'] = 'ok';
    if (projected < 0) {
      urgency = 'critical';
      reasons.push('계획된 생산에 필요한 수량보다 가용 재고(입고 예정 포함)가 부족합니다.');
    } else if (p.available + p.onOrder - need < rop) {
      urgency = 'soon';
      reasons.push('예상 사용량 기준 재주문점 아래로 내려갑니다.');
    }
    if (p.available < m.safetyStock) reasons.push('현재 가용 재고가 안전재고보다 적습니다.');
    if (urgency === 'ok') continue;
    const qty = ceilTo(Math.max(gap, m.orderMultiple), m.orderMultiple);
    out.push({
      materialId: m.id,
      materialName: m.name,
      unit: m.unit,
      available: p.available,
      onOrder: p.onOrder,
      safetyStock: m.safetyStock,
      dailyUsage: usage,
      leadTimeDays: m.leadTimeDays,
      reorderPoint: rop,
      plannedDemand: need,
      suggestedQty: qty,
      estimatedCost: milliToWon(materialMilliCost(qty, m.price, m.unit)),
      urgency,
      coverDays: usage > 0 ? Math.floor(Math.max(0, p.available - need) / usage) : null,
      reasons,
    });
  }
  return out.sort((a, b) => (a.urgency === b.urgency ? b.estimatedCost - a.estimatedCost : a.urgency === 'critical' ? -1 : 1));
}

export interface AgedLot {
  itemId: string;
  name: string;
  lotNo: string;
  qty: number;
  unit: 'kg' | 'ea';
  ageDays: number;
  value: number;
  expiresInDays: number | null;
  reason: 'aged' | 'expiring' | 'expired';
}

/** Lots older than the aged-stock threshold or close to shelf-life expiry. */
export function agedStock(ds: DataSet, nowIso: string): AgedLot[] {
  const today = toLocalDate(nowIso, ds.settings.timezone);
  const out: AgedLot[] = [];
  for (const m of Object.values(ds.materials)) {
    for (const lot of lotBalances(ds, m.id)) {
      const age = diffDays(today, toLocalDate(lot.receivedAt, ds.settings.timezone));
      const expiresIn = m.shelfLifeDays !== null ? m.shelfLifeDays - age : null;
      let reason: AgedLot['reason'] | null = null;
      if (expiresIn !== null && expiresIn < 0) reason = 'expired';
      else if (expiresIn !== null && expiresIn <= 30) reason = 'expiring';
      else if (age >= ds.settings.agedStockDays) reason = 'aged';
      if (!reason) continue;
      out.push({
        itemId: m.id,
        name: m.name,
        lotNo: lot.lotNo,
        qty: lot.qty,
        unit: m.unit,
        ageDays: age,
        value: milliToWon(materialMilliCost(lot.qty, lot.unitPrice, m.unit)),
        expiresInDays: expiresIn,
        reason,
      });
    }
  }
  return out.sort((a, b) => b.value - a.value);
}

export function inventoryValue(ds: DataSet): { materials: number; products: number } {
  const pos = stockPositions(ds, 'material');
  let materials = 0;
  for (const m of Object.values(ds.materials)) materials += milliToWon(materialMilliCost(Math.max(0, pos[m.id].onHand), m.price, m.unit));
  const fg = stockPositions(ds, 'product');
  let products = 0;
  for (const p of Object.values(ds.products)) {
    if (!p.formulationId || fg[p.id].onHand <= 0) continue;
    const lots = lotBalances(ds, p.id);
    products += lots.reduce((s, l) => s + l.qty * l.unitPrice, 0);
  }
  return { materials, products };
}

/** Scrap / write-off ledger value within a date range (KRW). */
export function stockLossValue(ds: DataSet, from: LocalDate, to: LocalDate): number {
  let total = 0;
  for (const e of ds.ledger) {
    if (e.kind !== 'scrap') continue;
    const d = toLocalDate(e.occurredAt, ds.settings.timezone);
    if (d < from || d > to) continue;
    const m = ds.materials[e.itemId];
    if (m) total += milliToWon(materialMilliCost(-e.onHandDelta, e.unitPrice, m.unit));
    else total += -e.onHandDelta * e.unitPrice;
  }
  return total;
}

/** Inventory turnover (annualised) = issued material value in window / average inventory value. */
export function materialTurnover(ds: DataSet, nowIso: string, windowDays = 90): { turns: number | null; issuedValue: number; inventoryValue: number } {
  const today = toLocalDate(nowIso, ds.settings.timezone);
  const from = addDays(today, -windowDays);
  let issuedValue = 0;
  for (const e of ds.ledger) {
    if (e.itemType !== 'material' || e.kind !== 'issue') continue;
    const d = toLocalDate(e.occurredAt, ds.settings.timezone);
    if (d <= from || d > today) continue;
    const m = ds.materials[e.itemId];
    if (m) issuedValue += milliToWon(materialMilliCost(-e.onHandDelta, e.unitPrice, m.unit));
  }
  const inv = inventoryValue(ds).materials;
  if (inv <= 0) return { turns: null, issuedValue, inventoryValue: inv };
  return { turns: Math.round(((issuedValue / inv) * (365 / windowDays)) * 10) / 10, issuedValue, inventoryValue: inv };
}

export function monthlyVolumes(ds: DataSet, nowIso: string): Record<string, number> {
  // average monthly shipped EA over the last 90 days
  const today = toLocalDate(nowIso, ds.settings.timezone);
  const from = addDays(today, -90);
  const vol: Record<string, number> = {};
  for (const e of ds.ledger) {
    if (e.itemType !== 'product' || e.kind !== 'ship') continue;
    const d = toLocalDate(e.occurredAt, ds.settings.timezone);
    if (d <= from || d > today) continue;
    vol[e.itemId] = (vol[e.itemId] ?? 0) + -e.onHandDelta;
  }
  for (const k of Object.keys(vol)) vol[k] = Math.round(vol[k] / 3);
  return vol;
}

export function isMaterialLedger(e: LedgerEntry): boolean {
  return e.itemType === 'material';
}

export function materialName(ds: DataSet, id: string): string {
  return ds.materials[id]?.name ?? id;
}

export function describeMaterial(m: Material): string {
  return `${m.name} (${m.code})`;
}

export { standardBatchQty };
