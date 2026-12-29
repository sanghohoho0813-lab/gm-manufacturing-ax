import type { Order, WorkOrder, LocalDate, Task } from '@/domain/types';
import { addDays, nextWorkDay, toLocalDate } from '@/domain/calendar';
import { PROPERTY_META } from '@/domain/engines/formulation';
import type { SeedBuilder } from './builder';

export interface Cadence {
  customerId: string;
  userId: string;
  intervalDays: number;
  firstDaysAgo: number;
  lastDaysAgo: number;
  products: { productId: string; min: number; max: number; weight?: number }[];
}

export interface Staff {
  owner: string;
  manager: string;
  sales: string;
  production: string;
  quality: string;
  purchasing: string;
  researcher?: string;
}

/** Generate closed historic orders for each customer cadence. Deterministic via builder PRNG. */
export function buildHistory(b: SeedBuilder, cadences: Cadence[], staff: Staff, opts: { leadWorkDays: number; hotTempShare: number; lateShare: number }) {
  const events: { daysAgo: number; c: Cadence }[] = [];
  for (const c of cadences) {
    for (let d = c.firstDaysAgo; d >= c.lastDaysAgo; d -= c.intervalDays + Math.round((b.rand() - 0.5) * 4)) events.push({ daysAgo: d, c });
  }
  events.sort((a, b2) => b2.daysAgo - a.daysAgo);
  let failCounter = 0;
  for (const ev of events) {
    const pickW = ev.c.products.reduce((s, p) => s + (p.weight ?? 1), 0);
    let r = b.rand() * pickW;
    const prod = ev.c.products.find((p) => (r -= p.weight ?? 1) <= 0) ?? ev.c.products[0];
    const qty = Math.round((prod.min + b.rand() * (prod.max - prod.min)) / 100) * 100 || prod.min;
    const hot = b.rand() < opts.hotTempShare;
    const late = b.rand() < opts.lateShare;
    failCounter++;
    const fail = failCounter % 11 === 0 ? 'rework' : failCounter % 17 === 0 ? 'scrap' : null;
    b.historicOrder({
      customerId: ev.c.customerId,
      productId: prod.productId,
      qty,
      placedDaysAgo: ev.daysAgo,
      leadWorkDays: opts.leadWorkDays,
      shipDelayWorkDays: late ? 2 : 0,
      mixTemp: hot ? 30 + Math.round(b.rand() * 4) : 21 + Math.round(b.rand() * 7),
      defectRateBp: 80 + Math.round(b.rand() * 80),
      failInspection: fail,
      salesId: staff.sales,
      prodId: staff.production,
      qualityId: staff.quality,
      customerUserId: ev.c.userId,
    });
  }
}

export function fixInspectionLabels(b: SeedBuilder) {
  for (const i of Object.values(b.ds.inspections)) {
    for (const it of i.items) {
      const meta = PROPERTY_META[it.key as keyof typeof PROPERTY_META];
      if (meta) it.label = `${meta.label}(${meta.unit})`;
    }
  }
}

export type OpenStage = 'placed' | 'confirmed' | 'planned' | 'released' | 'in_progress' | 'qc_hold' | 'ready_to_ship' | 'shipped' | 'delivered';

/** Create an open order at a specific stage with consistent ledger and records. */
export function openOrder(
  b: SeedBuilder,
  staff: Staff,
  opts: { customerId: string; userId: string; productId: string; qty: number; placedDaysAgo: number; promisedInWorkDays: number; stage: OpenStage; stepIndex?: number; unitPrice?: number; mixTemp?: number; isReorder?: boolean },
): { order: Order; wo: WorkOrder | null } {
  const ds = b.ds;
  const placedDate = nextWorkDay(b.dateAgo(opts.placedDaysAgo), ds.settings.workDays);
  const placedIso = b.at(placedDate, 11);
  const promised = b.workDaysFrom(b.today, opts.promisedInWorkDays);
  const line = b.orderLine(opts.productId, opts.qty, opts.unitPrice);
  const product = ds.products[opts.productId];
  const quote = b.add('quotes', {
    code: b.code('QT', placedDate),
    requestId: null,
    customerId: opts.customerId,
    revision: 1,
    previousQuoteId: null,
    lines: [{ productId: opts.productId, qty: opts.qty, unitPrice: line.unitPrice, unitCostSnapshot: line.unitCostSnapshot, costDetailSnapshot: line.costDetailSnapshot, formulationIdSnapshot: product.formulationId }],
    promisedDate: promised,
    validUntil: addDays(placedDate, 14),
    status: 'accepted',
    approvalReason: null,
    approvedBy: staff.sales,
    approvedAt: b.at(addDays(placedDate, -1), 15),
    sentAt: b.at(addDays(placedDate, -1), 16),
    decidedAt: placedIso,
    declineReason: null,
    rejectNote: null,
    customerNote: '',
    internalNote: '',
  }, b.at(addDays(placedDate, -1), 14), staff.sales);
  const stageOrder: OpenStage[] = ['placed', 'confirmed', 'planned', 'released', 'in_progress', 'qc_hold', 'ready_to_ship', 'shipped', 'delivered'];
  const reached = (s: OpenStage) => stageOrder.indexOf(opts.stage) >= stageOrder.indexOf(s);
  const status: Order['status'] =
    opts.stage === 'placed' ? 'placed' : opts.stage === 'confirmed' || opts.stage === 'planned' || opts.stage === 'released' ? (opts.stage === 'released' ? 'in_production' : 'confirmed') : opts.stage === 'in_progress' || opts.stage === 'qc_hold' ? 'in_production' : opts.stage === 'ready_to_ship' ? 'ready_to_ship' : opts.stage === 'shipped' ? 'shipped' : 'delivered';
  const order = b.add('orders', {
    code: b.code('SO', placedDate),
    customerId: opts.customerId,
    quoteId: quote.id,
    requestId: null,
    lines: [line],
    promisedDate: promised,
    status,
    workOrderIds: [],
    shipmentIds: [],
    placedAt: placedIso,
    confirmedAt: reached('confirmed') ? b.at(placedDate, 15) : null,
    shippedAt: null,
    deliveredAt: null,
    closedAt: null,
    cancelReason: null,
    isReorder: !!opts.isReorder,
  }, placedIso, opts.userId);
  if (!reached('planned')) return { order, wo: null };

  const steps = b.steps();
  const stepIndex = opts.stepIndex ?? (opts.stage === 'qc_hold' ? steps.findIndex((s) => s.kind === 'inspection') : opts.stage === 'in_progress' ? 1 : reached('ready_to_ship') ? steps.length : 0);
  const startDate: LocalDate = nextWorkDay(addDays(placedDate, 1), ds.settings.workDays);
  const woStatus: WorkOrder['status'] = opts.stage === 'planned' ? 'planned' : opts.stage === 'released' ? 'released' : opts.stage === 'in_progress' ? 'in_progress' : opts.stage === 'qc_hold' ? 'qc_hold' : 'completed';
  // per-step loss of the demo process (the same rule the performed steps below use)
  const stepLoss = (st: (typeof steps)[number], qtyIn: number) => (st.kind === 'process' ? Math.round(qtyIn * ((opts.mixTemp ?? 24) >= 30 && st.conditionKeys.includes('temperatureC') ? 0.035 : 0.01)) : 0);
  const goodFrom = (q: number) => steps.reduce((x, st) => x - stepLoss(st, x), q);
  // a finished order was planned with the smallest loss allowance that covers it (as real plants do), so a
  // "ready to ship" demo order really has its full quantity of good product (B-03: short = partial)
  let woQty = opts.qty;
  if (woStatus === 'completed') while (goodFrom(woQty) < opts.qty) woQty++;
  const wo = b.add('workOrders', {
    code: b.code('WO', startDate),
    productId: opts.productId,
    formulationId: product.formulationId!,
    qty: woQty,
    allocations: [{ orderId: order.id, qty: opts.qty }],
    lotNo: `${product.code}-${startDate.slice(2).replace(/-/g, '')}-${String(Object.keys(ds.workOrders).length % 97).padStart(2, '0')}`,
    status: woStatus,
    priority: 0,
    plannedStart: opts.stage === 'planned' ? b.today : startDate,
    currentStepIndex: woStatus === 'completed' ? steps.length : stepIndex,
    releasedAt: woStatus === 'planned' ? null : b.at(startDate, 8),
    completedAt: null,
    consumedLots: [],
    goodQty: 0,
    scrapQty: 0,
    reworkCount: 0,
    cancelReason: null,
    note: '',
  }, b.at(placedDate, 16), staff.production);
  order.workOrderIds.push(wo.id);
  if (woStatus === 'planned') return { order, wo };
  if (woStatus === 'released') {
    b.reserveFor(wo, b.at(startDate, 8));
    return { order, wo };
  }
  // performed steps
  let qtyIn = woQty;
  const doneCount = woStatus === 'completed' ? steps.length : stepIndex;
  for (let i = 0; i < doneCount; i++) {
    const st = steps[i];
    const iso = b.at(startDate, 9 + i);
    if (st.kind === 'material_issue') {
      b.reserveFor(wo, b.at(startDate, 8));
      b.issueFor(wo, iso);
      b.unreserveFor(wo, iso);
    }
    if (st.kind === 'inspection') {
      b.add('inspections', {
        code: b.code('QC', startDate),
        workOrderId: wo.id,
        lotNo: wo.lotNo,
        productId: opts.productId,
        items: b.inspectionItems(opts.productId, false),
        sampleQty: 5,
        status: 'passed',
        disposition: null,
        dispositionQty: 0,
        dispositionReason: '',
        inspectorId: staff.quality,
        inspectedAt: iso,
        coaIssued: true,
      }, iso, staff.quality);
      continue;
    }
    const defect = stepLoss(st, qtyIn);
    const conditions: Record<string, number> = {};
    if (st.conditionKeys.includes('temperatureC')) conditions.temperatureC = opts.mixTemp ?? 24;
    if (st.conditionKeys.includes('mixingMin')) conditions.mixingMin = 45;
    if (st.conditionKeys.includes('vacuumKPa')) conditions.vacuumKPa = -88;
    if (st.conditionKeys.includes('fillSpeed')) conditions.fillSpeed = 20;
    b.add('stepRecords', {
      workOrderId: wo.id,
      stepId: st.id,
      stepName: st.name,
      stepKind: st.kind,
      stepCostPerUnit: st.costPerUnit,
      stepSetupCost: st.setupCost,
      inputQty: qtyIn,
      goodQty: qtyIn - defect,
      defectQty: defect,
      defectCause: defect ? '기포 혼입' : null,
      conditions,
      operatorId: staff.production,
      startedAt: iso,
      finishedAt: b.at(startDate, 10 + i),
      isRework: false,
      correctedById: null,
      isCorrection: false,
      note: '',
    }, iso, staff.production);
    qtyIn -= defect;
    if (st.kind === 'packing') {
      b.ledger({ itemType: 'product', itemId: opts.productId, lotNo: wo.lotNo, kind: 'fg_receipt', onHandDelta: qtyIn, reservedDelta: 0, unitPrice: line.unitCostSnapshot, refType: 'workOrder', refId: wo.id, occurredAt: b.at(startDate, 10 + i) });
      wo.completedAt = b.at(startDate, 10 + i);
    }
  }
  wo.goodQty = woStatus === 'completed' ? qtyIn : 0;
  wo.scrapQty = woStatus === 'completed' ? woQty - qtyIn : 0;
  if (woStatus === 'completed' && wo.goodQty < opts.qty) throw new Error(`seed: ${order.code} good output ${wo.goodQty} < ordered ${opts.qty}`);
  if (opts.stage === 'qc_hold') {
    b.add('inspections', {
      code: b.code('QC', b.today),
      workOrderId: wo.id,
      lotNo: wo.lotNo,
      productId: opts.productId,
      items: b.inspectionItems(opts.productId, false).map((it) => ({ ...it, measured: null, pass: null })),
      sampleQty: 5,
      status: 'pending',
      disposition: null,
      dispositionQty: 0,
      dispositionReason: '',
      inspectorId: null,
      inspectedAt: null,
      coaIssued: false,
    }, b.hoursAgo(3), staff.production);
  }
  if (reached('ready_to_ship')) {
    const shipQty = opts.qty;
    const shipped = reached('shipped');
    const sh = b.add('shipments', {
      code: b.code('SH', b.today),
      orderId: order.id,
      customerId: opts.customerId,
      lines: [{ productId: opts.productId, qty: shipQty, lotNo: wo.lotNo }],
      carrier: '한결화물(가상)',
      trackingNo: shipped ? `DEMO-${b.today.replace(/-/g, '')}-${String(Object.keys(ds.shipments).length).padStart(3, '0')}` : '',
      status: opts.stage === 'delivered' ? 'delivered' : shipped ? 'shipped' : 'prepared',
      plannedDate: b.today,
      shippedAt: shipped ? b.daysAgo(opts.stage === 'delivered' ? 3 : 1, 15) : null,
      deliveredAt: opts.stage === 'delivered' ? b.daysAgo(2, 11) : null,
      receivedConfirmedByCustomer: opts.stage === 'delivered',
    }, b.daysAgo(1, 9), staff.production);
    order.shipmentIds.push(sh.id);
    if (shipped) {
      b.ledger({ itemType: 'product', itemId: opts.productId, lotNo: wo.lotNo, kind: 'ship', onHandDelta: -shipQty, reservedDelta: 0, unitPrice: line.unitCostSnapshot, refType: 'shipment', refId: sh.id, occurredAt: sh.shippedAt! });
      order.shippedAt = sh.shippedAt;
    }
    if (opts.stage === 'delivered') order.deliveredAt = sh.deliveredAt;
  }
  return { order, wo };
}

export function addTask(b: SeedBuilder, t: Omit<Task, 'id' | 'tenantId' | 'version' | 'createdAt' | 'createdBy' | 'updatedAt' | 'updatedBy' | 'source'>, at: string) {
  return b.add('tasks', t, at);
}

export function declinedQuotes(b: SeedBuilder, staff: Staff, items: { customerId: string; productId: string; qty: number; daysAgo: number; status: 'declined' | 'expired'; reason: string; priceFactor: number }[]) {
  for (const it of items) {
    const d = nextWorkDay(b.dateAgo(it.daysAgo), b.ds.settings.workDays);
    const line = b.orderLine(it.productId, it.qty);
    b.add('quotes', {
      code: b.code('QT', d),
      requestId: null,
      customerId: it.customerId,
      revision: 1,
      previousQuoteId: null,
      lines: [{ productId: it.productId, qty: it.qty, unitPrice: Math.round((line.unitPrice * it.priceFactor) / 10) * 10, unitCostSnapshot: line.unitCostSnapshot, costDetailSnapshot: line.costDetailSnapshot, formulationIdSnapshot: b.ds.products[it.productId].formulationId }],
      promisedDate: b.workDaysFrom(d, 10),
      validUntil: addDays(d, 14),
      status: it.status,
      approvalReason: null,
      approvedBy: staff.sales,
      approvedAt: b.at(d, 15),
      sentAt: b.at(d, 16),
      decidedAt: it.status === 'declined' ? b.at(addDays(d, 4), 10) : b.at(addDays(d, 14), 23, 59),
      declineReason: it.status === 'declined' ? it.reason : null,
      rejectNote: null,
      customerNote: '',
      internalNote: '',
    }, b.at(d, 14), staff.sales);
  }
}

export function todayLocal(b: SeedBuilder): LocalDate {
  return toLocalDate(b.now, b.ds.settings.timezone);
}

/**
 * Round 6 (B-07 finding): the seed builds history out of time order, so some batches used a material LOT whose
 * receipt is dated after them (47 of 377 outflows for 누리실링, 72 of 436 for 지엠코리아), and two write-offs sat on
 * pseudo LOTs that were never received (a negative LOT balance real commands can never produce). Fixed AFTER the
 * history is built, so no id, quantity or price changes: such a receipt moves to 3 days before the LOT's first use
 * (the LOT number carries the date and follows), and a pseudo-LOT write-off is taken out of real LOTs that had
 * arrived by then (FIFO, only what is left — every LOT stays ≥ 0 at every point in time).
 */
export function fixMaterialLotTimeline(b: SeedBuilder) {
  const ds = b.ds;
  const tz = ds.settings.timezone;
  const key = (itemId: string, lot: string) => `${itemId}|${lot}`;
  const dayCode = (iso: string) => toLocalDate(iso, tz).slice(2).replace(/-/g, '');
  const mats = ds.ledger.filter((e) => e.itemType === 'material');
  const received = new Set(mats.filter((e) => e.kind === 'receipt').map((e) => key(e.itemId, e.lotNo)));
  const firstUse = new Map<string, string>();
  for (const e of mats) {
    if (e.onHandDelta >= 0) continue;
    const k = key(e.itemId, e.lotNo);
    const t = firstUse.get(k);
    if (!t || e.occurredAt < t) firstUse.set(k, e.occurredAt);
  }
  // 1) receipts after first use move before it
  const names = new Set(mats.map((e) => key(e.itemId, e.lotNo)));
  const rename = new Map<string, string>();
  for (const e of mats) {
    if (e.kind !== 'receipt') continue;
    const k = key(e.itemId, e.lotNo);
    const use = firstUse.get(k);
    if (!use || use >= e.occurredAt) continue;
    const iso = new Date(Date.parse(use) - 3 * 86_400_000).toISOString();
    e.occurredAt = iso;
    if (rename.has(k)) continue;
    const base = `${ds.materials[e.itemId].code}-${dayCode(iso)}`;
    let lot = base;
    for (let n = 2; lot !== e.lotNo && names.has(key(e.itemId, lot)); n++) lot = `${base}-${n}`;
    names.add(key(e.itemId, lot));
    rename.set(k, lot);
  }
  for (const e of mats) {
    const n = rename.get(key(e.itemId, e.lotNo));
    if (n) e.lotNo = n;
  }
  for (const wo of Object.values(ds.workOrders)) {
    for (const c of wo.consumedLots) {
      const n = rename.get(key(c.materialId, c.lotNo));
      if (n) c.lotNo = n;
    }
  }
  // 2) write-offs on LOTs that were never received → real LOTs on hand at that time
  for (let i = 0; i < ds.ledger.length; i++) {
    const r = ds.ledger[i];
    if (r.itemType !== 'material' || r.onHandDelta >= 0 || received.has(key(r.itemId, r.lotNo)) || rename.has(key(r.itemId, r.lotNo))) continue;
    if (r.lotNo === '-') continue;
    const bal = new Map<string, { qty: number; at: string; price: number }>();
    for (const e of ds.ledger) {
      if (e === r || e.itemId !== r.itemId || e.itemType !== 'material' || e.onHandDelta === 0) continue;
      const x = bal.get(e.lotNo) ?? { qty: 0, at: '9999', price: 0 };
      x.qty += e.onHandDelta;
      if (e.kind === 'receipt' && e.occurredAt < x.at) {
        x.at = e.occurredAt;
        x.price = e.unitPrice;
      }
      bal.set(e.lotNo, x);
    }
    let need = -r.onHandDelta;
    const rows = [];
    for (const [lotNo, x] of [...bal.entries()].filter(([, x]) => x.qty > 0 && x.at <= r.occurredAt).sort((a, b) => a[1].at.localeCompare(b[1].at))) {
      if (need <= 0) break;
      const take = Math.min(x.qty, need);
      rows.push({ ...r, id: `${r.id}-${rows.length + 1}`, lotNo, onHandDelta: -take, unitPrice: x.price });
      need -= take;
    }
    if (need > 0) throw new Error(`seed: ${r.itemId} write-off ${r.lotNo} exceeds stock on hand at ${r.occurredAt}`);
    ds.ledger.splice(i, 1, ...rows);
    i += rows.length - 1;
  }
}
