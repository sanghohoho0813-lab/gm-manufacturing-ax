import type { CostDetail, DataSet, Order, WorkOrder } from '../types';
import { materialMilliCost, milliToWon, marginBp, roundHalfUp } from '../money';
import { effectiveLines } from '../shipping';
import { recordStep } from './quality';

/**
 * Expected-vs-actual cost analysis (arithmetic over recorded facts).
 *  Actual WO cost = consumed material lots × their purchase price
 *                 + Σ step conversion cost × units actually processed (incl. rework passes)
 *                 + setup cost per pass
 *                 + rework disposition cost.
 *  Actual unit cost = actual WO cost / good units.
 *  Order actual cost is allocated from its work orders by allocated quantity.
 */

export interface WorkOrderActual {
  workOrderId: string;
  goodQty: number;
  material: number;
  packaging: number;
  conversion: number;
  rework: number;
  total: number;
  unitCost: number | null;
  complete: boolean;
}

export function workOrderActual(ds: DataSet, wo: WorkOrder): WorkOrderActual {
  let materialMilli = 0;
  let packagingMilli = 0;
  for (const c of wo.consumedLots) {
    const m = ds.materials[c.materialId];
    if (!m) continue;
    const milli = materialMilliCost(c.qty, c.unitPrice, m.unit);
    if (m.category === 'packaging') packagingMilli += milli;
    else materialMilli += milli;
  }
  let conversion = 0;
  // costs as recorded at each step (3rd red team P2: a later layout change must not restate a finished order)
  for (const r of Object.values(ds.stepRecords)) {
    if (r.workOrderId !== wo.id || r.correctedById) continue;
    const step = recordStep(ds, r);
    if (!step) continue;
    conversion += step.costPerUnit * r.inputQty + step.setupCost;
  }
  let rework = 0;
  for (const ins of Object.values(ds.inspections)) {
    if (ins.workOrderId === wo.id && ins.disposition === 'rework') rework += ins.dispositionQty * ds.settings.reworkCostPerUnit;
  }
  const material = milliToWon(materialMilli);
  const packaging = milliToWon(packagingMilli);
  const total = material + packaging + conversion + rework;
  return {
    workOrderId: wo.id,
    goodQty: wo.goodQty,
    material,
    packaging,
    conversion,
    rework,
    total,
    unitCost: wo.goodQty > 0 ? roundHalfUp(total / wo.goodQty) : null,
    complete: wo.status === 'completed',
  };
}

export interface OrderVariance {
  orderId: string;
  orderCode: string;
  customerId: string;
  revenue: number;
  expectedCost: number;
  actualCost: number | null;
  variance: number | null;
  expectedMarginBp: number | null;
  actualMarginBp: number | null;
  components: { key: keyof CostDetail; label: string; expected: number; actual: number | null }[];
  complete: boolean;
  explanation: string[];
}

/**
 * (B-23 re-review) LIVE roles without material prices get consumed lots priced at 0 (permissions projection), so
 * an "actual" cost from their data would count materials as ₩0 and show a false saving. Their screens use this:
 * the expected side stays, every actual figure becomes "not calculated here".
 */
export function withoutActuals(v: OrderVariance): OrderVariance {
  return {
    ...v,
    actualCost: null,
    variance: null,
    actualMarginBp: null,
    complete: false,
    components: v.components.map((c) => ({ ...c, actual: null })),
    explanation: ['실제원가는 원재료 단가를 보는 역할(대표·관리자 등)의 화면에서 계산됩니다 — 이 역할에는 투입 LOT 단가가 보내지지 않습니다.'],
  };
}

const LABELS: Record<keyof CostDetail, string> = {
  material: '원재료',
  packaging: '포장재',
  conversion: '가공비(인건·설비·셋업)',
  scrap: '불량·재작업',
};

export function orderVariance(ds: DataSet, order: Order): OrderVariance {
  // a remainder closed with the customer's consent is neither revenue nor expected cost
  const lines = effectiveLines(order);
  const revenue = lines.reduce((s, l) => s + l.qty * l.unitPrice, 0);
  const expectedCost = lines.reduce((s, l) => s + l.qty * l.unitCostSnapshot, 0);
  const expected: CostDetail = { material: 0, packaging: 0, conversion: 0, scrap: 0 };
  for (const l of lines) {
    if (l.costDetailSnapshot) {
      expected.material += l.costDetailSnapshot.material * l.qty;
      expected.packaging += l.costDetailSnapshot.packaging * l.qty;
      expected.conversion += l.costDetailSnapshot.conversion * l.qty;
      expected.scrap += l.costDetailSnapshot.scrap * l.qty;
    } else {
      expected.material += l.unitCostSnapshot * l.qty;
    }
  }
  const wos = Object.values(ds.workOrders).filter((w) => w.status !== 'cancelled' && w.allocations.some((a) => a.orderId === order.id));
  // the work orders must cover the whole order: if part came from other stock (e.g. a split delivery),
  // comparing the full order's expected cost with a part's actual cost would invent a saving
  const allocFor = (productId: string) => wos.filter((w) => w.productId === productId).reduce((s, w) => s + w.allocations.filter((x) => x.orderId === order.id).reduce((a, x) => a + x.qty, 0), 0);
  const covered = lines.every((l) => allocFor(l.productId) >= l.qty);
  // after a closed remainder the work orders must match what was actually delivered, product by product —
  // otherwise the cost of units that never reached the customer would be charged to (or hidden from) this order
  const closedMismatch = !!order.remainderClosed && [...new Set([...lines.map((l) => l.productId), ...wos.map((w) => w.productId)])].some((pid) => allocFor(pid) !== lines.filter((l) => l.productId === pid).reduce((s, l) => s + l.qty, 0));
  const complete = wos.length > 0 && covered && !closedMismatch && wos.every((w) => w.status === 'completed');
  const actual: CostDetail = { material: 0, packaging: 0, conversion: 0, scrap: 0 };
  let actualTotal = 0;
  for (const wo of wos) {
    const a = workOrderActual(ds, wo);
    const alloc = wo.allocations.filter((x) => x.orderId === order.id).reduce((s, x) => s + x.qty, 0);
    const allocatedGood = Math.max(1, Math.min(wo.goodQty || wo.qty, wo.qty));
    const share = alloc / allocatedGood;
    // scrap component = cost of units that did not become good output
    const lost = Math.max(0, wo.qty - wo.goodQty);
    const perUnitInput = wo.qty > 0 ? (a.material + a.packaging + a.conversion) / wo.qty : 0;
    const scrapPart = lost * perUnitInput + a.rework;
    const goodPart = a.total - scrapPart;
    const goodShare = a.total > 0 ? goodPart / a.total : 1;
    actual.material += a.material * goodShare * share;
    actual.packaging += a.packaging * goodShare * share;
    actual.conversion += a.conversion * goodShare * share;
    actual.scrap += scrapPart * share;
    actualTotal += a.total * share;
  }
  const actualCost = complete ? roundHalfUp(actualTotal) : null;
  const explanation: string[] = [];
  if (complete && actualCost !== null) {
    const diff = actualCost - expectedCost;
    const comps = (Object.keys(LABELS) as (keyof CostDetail)[])
      .map((k) => ({ k, d: roundHalfUp(actual[k]) - expected[k] }))
      .sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
    if (Math.abs(diff) < expectedCost * 0.01) explanation.push('실제원가가 견적 시점 예상원가와 1% 이내로 일치합니다.');
    else explanation.push(`실제원가가 예상보다 ${diff > 0 ? '높습니다' : '낮습니다'} (${Math.round(diff).toLocaleString('ko-KR')}원).`);
    if (comps[0] && Math.abs(comps[0].d) > 0) explanation.push(`가장 큰 차이 요인: ${LABELS[comps[0].k]} (${comps[0].d > 0 ? '+' : ''}${comps[0].d.toLocaleString('ko-KR')}원)`);
  } else {
    explanation.push(
      wos.length > 0 && closedMismatch
        ? '남은 수량을 고객 동의로 취소한 주문이라 작업지시 수량과 실제 납품 수량이 달라 실제원가를 주문 단위로 계산하지 않습니다.'
        : wos.length > 0 && !covered
          ? '작업지시가 주문 수량 전체를 덮지 않아(일부는 다른 재고에서 출하) 실제원가를 주문 단위로 계산하지 않습니다.'
          : '생산이 끝나지 않아 실제원가를 아직 계산할 수 없습니다.',
    );
  }
  return {
    orderId: order.id,
    orderCode: order.code,
    customerId: order.customerId,
    revenue,
    expectedCost,
    actualCost,
    variance: actualCost !== null ? actualCost - expectedCost : null,
    expectedMarginBp: marginBp(revenue, expectedCost),
    actualMarginBp: actualCost !== null ? marginBp(revenue, actualCost) : null,
    components: (Object.keys(LABELS) as (keyof CostDetail)[]).map((k) => ({ key: k, label: LABELS[k], expected: expected[k], actual: complete ? roundHalfUp(actual[k]) : null })),
    complete,
    explanation,
  };
}

export function productProfitability(ds: DataSet): { productId: string; revenue: number; cost: number; marginBp: number | null; orders: number }[] {
  const map = new Map<string, { productId: string; revenue: number; cost: number; orders: number }>();
  for (const o of Object.values(ds.orders)) {
    if (o.status === 'cancelled') continue;
    // a remainder closed with the customer's consent is not revenue (re-review R2)
    for (const l of effectiveLines(o)) {
      if (l.qty <= 0) continue;
      const row = map.get(l.productId) ?? { productId: l.productId, revenue: 0, cost: 0, orders: 0 };
      row.revenue += l.qty * l.unitPrice;
      row.cost += l.qty * l.unitCostSnapshot;
      row.orders += 1;
      map.set(l.productId, row);
    }
  }
  return [...map.values()].map((r) => ({ ...r, marginBp: marginBp(r.revenue, r.cost) })).sort((a, b) => (a.marginBp ?? 0) - (b.marginBp ?? 0));
}
