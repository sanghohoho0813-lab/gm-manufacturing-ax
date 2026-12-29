import type {
  BaseEntity,
  DataSet,
  EntityCollection,
  InspectionItem,
  LedgerEntry,
  LocalDate,
  Material,
  Order,
  OrderLine,
  ProcessStepConfig,
  TenantMeta,
  TenantSettings,
  WorkOrder,
} from '@/domain/types';
import { addDays, addWorkDays, dayNumber, nextWorkDay, toLocalDate } from '@/domain/calendar';
import { costBreakdown } from '@/domain/engines/costing';
import { allocateFifo } from '@/domain/engines/inventory';
import { executableSteps } from '@/domain/engines/scheduling';
import { ceilTo } from '@/domain/money';

/**
 * Deterministic DEMO seed builder. Everything it creates is tagged source = 'demo_seed'
 * and lives only in the DEMO namespace of one tenant. LIVE never runs this code.
 */

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function emptyDataSet(meta: TenantMeta, settings: TenantSettings): DataSet {
  return {
    meta,
    settings,
    members: {},
    customers: {},
    materials: {},
    priceChanges: {},
    products: {},
    formulations: {},
    projects: {},
    experiments: {},
    requests: {},
    quotes: {},
    orders: {},
    workOrders: {},
    stepRecords: {},
    inspections: {},
    shipments: {},
    samples: {},
    claims: {},
    purchaseOrders: {},
    tasks: {},
    recommendations: {},
    ledger: [],
    proofEvents: [],
    audit: [],
    commands: {},
    counters: {},
  };
}

type Partialize<T extends BaseEntity> = Omit<T, keyof BaseEntity> & Partial<BaseEntity>;

export class SeedBuilder {
  readonly ds: DataSet;
  readonly now: string;
  readonly today: LocalDate;
  readonly rand: () => number;
  private seq = 0;
  readonly prefix: string;
  readonly systemUser = 'system-seed';

  constructor(meta: TenantMeta, settings: TenantSettings, nowIso: string, seed: number) {
    this.ds = emptyDataSet(meta, settings);
    this.now = nowIso;
    this.today = toLocalDate(nowIso, settings.timezone);
    this.rand = mulberry32(seed);
    this.prefix = meta.slug;
  }

  id(kind: string): string {
    this.seq++;
    return `${this.prefix}_${kind}_${String(this.seq).padStart(4, '0')}`;
  }

  /** Human-readable code using the tenant counter table (same scheme as runtime commands). */
  code(kind: string, date: LocalDate): string {
    const key = `${kind}:${date.slice(2, 7).replace('-', '')}`;
    const n = (this.ds.counters[key] ?? 0) + 1;
    this.ds.counters[key] = n;
    return `${kind}-${date.slice(2, 7).replace('-', '')}-${String(n).padStart(3, '0')}`;
  }

  /** ISO timestamp for a local date at an hour in the tenant timezone (KST = UTC+9). */
  at(date: LocalDate, hour = 10, minute = 0): string {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, hour - 9, minute)).toISOString();
  }

  daysAgo(n: number, hour = 10, minute = 0): string {
    return this.at(addDays(this.today, -n), hour, minute);
  }

  hoursAgo(h: number): string {
    return new Date(new Date(this.now).getTime() - h * 3_600_000).toISOString();
  }

  dateAgo(n: number): LocalDate {
    return addDays(this.today, -n);
  }

  workDaysFrom(date: LocalDate, n: number): LocalDate {
    return addWorkDays(nextWorkDay(date, this.ds.settings.workDays), n, this.ds.settings.workDays);
  }

  add<C extends EntityCollection>(collection: C, entity: Partialize<DataSet[C][string]>, createdAt?: string, createdBy?: string): DataSet[C][string] {
    const ts = createdAt ?? entity.createdAt ?? this.now;
    const full = {
      version: 1,
      tenantId: this.ds.meta.tenantId,
      createdAt: ts,
      createdBy: createdBy ?? entity.createdBy ?? this.systemUser,
      updatedAt: entity.updatedAt ?? ts,
      updatedBy: createdBy ?? entity.updatedBy ?? this.systemUser,
      source: 'demo_seed' as const,
      ...entity,
      id: entity.id ?? this.id(collection.slice(0, 3)),
    } as DataSet[C][string];
    (this.ds[collection] as Record<string, DataSet[C][string]>)[full.id] = full;
    return full;
  }

  ledger(e: Omit<LedgerEntry, 'id' | 'tenantId' | 'createdBy' | 'commandId' | 'reversalOf' | 'source' | 'note'> & { note?: string }): LedgerEntry {
    const entry: LedgerEntry = {
      id: this.id('led'),
      tenantId: this.ds.meta.tenantId,
      createdBy: this.systemUser,
      commandId: 'seed',
      reversalOf: null,
      source: 'demo_seed',
      note: '',
      ...e,
    };
    this.ds.ledger.push(entry);
    return entry;
  }

  /** Price of a material on a date, honouring recorded price changes. */
  priceOn(m: Material, date: LocalDate): number {
    const changes = Object.values(this.ds.priceChanges).filter((c) => c.materialId === m.id).sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
    let price = changes.length ? changes[0].previousPrice : m.price;
    for (const c of changes) if (dayNumber(c.effectiveDate) <= dayNumber(date)) price = c.newPrice;
    return price;
  }

  receipt(materialId: string, qty: number, iso: string, lotNo?: string): LedgerEntry {
    const m = this.ds.materials[materialId];
    const date = toLocalDate(iso, this.ds.settings.timezone);
    return this.ledger({
      itemType: 'material',
      itemId: materialId,
      lotNo: lotNo ?? `${m.code}-${date.slice(2).replace(/-/g, '')}`,
      kind: 'receipt',
      onHandDelta: qty,
      reservedDelta: 0,
      unitPrice: this.priceOn(m, date),
      refType: 'seed',
      refId: 'opening',
      occurredAt: iso,
    });
  }

  /** Bring a material's on-hand quantity up to `target` with a receipt `daysAgo` (seed tuning). */
  topUp(materialId: string, target: number, daysAgo: number): void {
    const onHand = this.ds.ledger.filter((e) => e.itemId === materialId).reduce((s, e) => s + e.onHandDelta, 0);
    if (onHand >= target) return;
    const m = this.ds.materials[materialId];
    this.receipt(materialId, ceilTo(target - onHand, m.orderMultiple), this.daysAgo(daysAgo, 9));
  }

  /** Issue materials FIFO; if stock would run out, a replenishment receipt is inserted 3 days earlier. */
  issueFor(wo: WorkOrder, iso: string): void {
    const p = this.ds.products[wo.productId];
    const f = this.ds.formulations[wo.formulationId];
    const lossFactor = 1 + f.processLossBp / 10000;
    const reqs: { materialId: string; qty: number }[] = [
      ...f.lines.map((l) => ({ materialId: l.materialId, qty: Math.ceil((p.fillWeightG * wo.qty * l.bp * lossFactor) / 10000 - 1e-9) })),
      ...p.packaging.map((pk) => ({ materialId: pk.materialId, qty: pk.qtyPerUnit * wo.qty })),
    ];
    for (const r of reqs) {
      let lots = allocateFifo(this.ds, r.materialId, r.qty);
      if (!lots) {
        const m = this.ds.materials[r.materialId];
        const refill = ceilTo(r.qty * 3, m.orderMultiple);
        this.receipt(r.materialId, refill, new Date(new Date(iso).getTime() - 3 * 86_400_000).toISOString());
        lots = allocateFifo(this.ds, r.materialId, r.qty)!;
      }
      for (const lot of lots) {
        this.ledger({ itemType: 'material', itemId: r.materialId, lotNo: lot.lotNo, kind: 'issue', onHandDelta: -lot.qty, reservedDelta: 0, unitPrice: lot.unitPrice, refType: 'workOrder', refId: wo.id, occurredAt: iso });
        wo.consumedLots.push({ materialId: r.materialId, lotNo: lot.lotNo, qty: lot.qty, unitPrice: lot.unitPrice });
      }
    }
  }

  reserveFor(wo: WorkOrder, iso: string): void {
    const p = this.ds.products[wo.productId];
    const f = this.ds.formulations[wo.formulationId];
    const lossFactor = 1 + f.processLossBp / 10000;
    for (const l of f.lines) {
      const qty = Math.ceil((p.fillWeightG * wo.qty * l.bp * lossFactor) / 10000 - 1e-9);
      this.ledger({ itemType: 'material', itemId: l.materialId, lotNo: '-', kind: 'reserve', onHandDelta: 0, reservedDelta: qty, unitPrice: 0, refType: 'workOrder', refId: wo.id, occurredAt: iso });
    }
    for (const pk of p.packaging) {
      this.ledger({ itemType: 'material', itemId: pk.materialId, lotNo: '-', kind: 'reserve', onHandDelta: 0, reservedDelta: pk.qtyPerUnit * wo.qty, unitPrice: 0, refType: 'workOrder', refId: wo.id, occurredAt: iso });
    }
  }

  unreserveFor(wo: WorkOrder, iso: string): void {
    for (const e of this.ds.ledger.filter((x) => x.refId === wo.id && x.kind === 'reserve')) {
      this.ledger({ itemType: 'material', itemId: e.itemId, lotNo: '-', kind: 'unreserve', onHandDelta: 0, reservedDelta: -e.reservedDelta, unitPrice: 0, refType: 'workOrder', refId: wo.id, occurredAt: iso });
    }
  }

  orderLine(productId: string, qty: number, unitPrice?: number): OrderLine {
    const cb = costBreakdown(this.ds, productId, qty);
    const p = this.ds.products[productId];
    return {
      productId,
      qty,
      unitPrice: unitPrice ?? p.listPrice,
      unitCostSnapshot: cb.unitCost,
      costDetailSnapshot: { material: cb.unitMaterial, packaging: cb.unitPackaging, conversion: cb.unitConversion, scrap: cb.unitScrap },
    };
  }

  steps(): ProcessStepConfig[] {
    return executableSteps(this.ds);
  }

  /**
   * Complete history of one order: request → quote (accepted) → order → work order → step records →
   * inspection → shipment → delivered → closed, with consistent ledger entries.
   */
  historicOrder(opts: {
    customerId: string;
    productId: string;
    qty: number;
    placedDaysAgo: number;
    leadWorkDays: number;
    shipDelayWorkDays?: number;
    mixTemp?: number;
    defectRateBp?: number;
    failInspection?: 'rework' | 'scrap' | null;
    unitPrice?: number;
    salesId: string;
    prodId: string;
    qualityId: string;
    customerUserId: string;
    viaRequest?: boolean;
  }): Order {
    const ds = this.ds;
    const placedDate = nextWorkDay(this.dateAgo(opts.placedDaysAgo), ds.settings.workDays);
    const reqIso = this.at(addDays(placedDate, -2), 9, 30);
    const placedIso = this.at(placedDate, 14);
    const promised = this.workDaysFrom(placedDate, opts.leadWorkDays);
    const line = this.orderLine(opts.productId, opts.qty, opts.unitPrice);
    let requestId: string | null = null;
    if (opts.viaRequest !== false) {
      const req = this.add('requests', {
        code: this.code('REQ', toLocalDate(reqIso)),
        type: 'quote',
        customerId: opts.customerId,
        requesterName: ds.members[opts.customerUserId]?.name ?? '',
        title: `${ds.products[opts.productId].name} ${opts.qty.toLocaleString('ko-KR')}개 견적 요청`,
        message: '정기 발주 건 견적 부탁드립니다.',
        lines: [{ productId: opts.productId, qty: opts.qty }],
        requestedDueDate: promised,
        requirement: null,
        status: 'closed',
        assigneeId: opts.salesId,
        dueBy: null,
        answer: '견적을 발송했습니다.',
        linkedQuoteId: null,
        linkedProjectId: null,
        linkedOrderId: null,
        linkedSampleId: null,
        rejectReason: null,
        attachments: [],
        receivedAt: this.at(toLocalDate(reqIso), 11),
        answeredAt: this.at(addDays(placedDate, -1), 16),
      }, reqIso, opts.customerUserId);
      requestId = req.id;
    }
    const quoteSent = this.at(addDays(placedDate, -1), 16);
    const quote = this.add('quotes', {
      code: this.code('QT', toLocalDate(quoteSent)),
      requestId,
      customerId: opts.customerId,
      revision: 1,
      previousQuoteId: null,
      lines: [{ productId: line.productId, qty: line.qty, unitPrice: line.unitPrice, unitCostSnapshot: line.unitCostSnapshot, costDetailSnapshot: line.costDetailSnapshot, formulationIdSnapshot: ds.products[opts.productId].formulationId }],
      promisedDate: promised,
      validUntil: addDays(placedDate, 14),
      status: 'accepted',
      approvalReason: null,
      approvedBy: opts.salesId,
      approvedAt: quoteSent,
      sentAt: quoteSent,
      decidedAt: placedIso,
      declineReason: null,
      rejectNote: null,
      customerNote: '',
      internalNote: '',
    }, this.at(addDays(placedDate, -1), 13), opts.salesId);
    if (requestId) ds.requests[requestId].linkedQuoteId = quote.id;
    const order = this.add('orders', {
      code: this.code('SO', placedDate),
      customerId: opts.customerId,
      quoteId: quote.id,
      requestId,
      lines: [line],
      promisedDate: promised,
      status: 'closed',
      workOrderIds: [],
      shipmentIds: [],
      placedAt: placedIso,
      confirmedAt: this.at(placedDate, 16),
      shippedAt: null,
      deliveredAt: null,
      closedAt: null,
      cancelReason: null,
      isReorder: false,
    }, placedIso, opts.customerUserId);
    if (requestId) ds.requests[requestId].linkedOrderId = order.id;

    // production
    const product = ds.products[opts.productId];
    const startDate = this.workDaysFrom(placedDate, 1);
    const wo = this.add('workOrders', {
      code: this.code('WO', startDate),
      productId: opts.productId,
      formulationId: product.formulationId!,
      qty: opts.qty,
      allocations: [{ orderId: order.id, qty: opts.qty }],
      lotNo: `${product.code}-${startDate.slice(2).replace(/-/g, '')}-${String(this.seq % 97).padStart(2, '0')}`,
      status: 'completed',
      priority: 0,
      plannedStart: startDate,
      currentStepIndex: this.steps().length,
      releasedAt: this.at(startDate, 8),
      completedAt: null,
      consumedLots: [],
      goodQty: 0,
      scrapQty: 0,
      reworkCount: 0,
      cancelReason: null,
      note: '',
    }, this.at(placedDate, 16), opts.prodId);
    order.workOrderIds.push(wo.id);
    const totalDays = Math.max(2, opts.leadWorkDays - 2 + (opts.shipDelayWorkDays ?? 0));
    let qtyIn = opts.qty;
    let goodFinal = opts.qty;
    const steps = this.steps();
    steps.forEach((st, idx) => {
      const day = this.workDaysFrom(startDate, Math.floor((idx * totalDays) / steps.length));
      const startIso = this.at(day, 8 + (idx % 3));
      const endIso = this.at(day, 12 + (idx % 4));
      if (st.kind === 'material_issue') this.issueFor(wo, startIso);
      if (st.kind === 'inspection') {
        const fail = opts.failInspection ?? null;
        const items = this.inspectionItems(opts.productId, fail !== null);
        const insp = this.add('inspections', {
          code: this.code('QC', day),
          workOrderId: wo.id,
          lotNo: wo.lotNo,
          productId: opts.productId,
          items,
          sampleQty: 5,
          status: fail ? 'dispositioned' : 'passed',
          disposition: fail,
          dispositionQty: fail ? Math.max(1, Math.round(qtyIn * 0.04)) : 0,
          dispositionReason: fail === 'rework' ? '외관 기포 — 재충진' : fail === 'scrap' ? '경화 불량 — 폐기' : '',
          inspectorId: opts.qualityId,
          inspectedAt: endIso,
          coaIssued: true,
        }, startIso, opts.qualityId);
        if (fail === 'scrap') {
          goodFinal = qtyIn - insp.dispositionQty;
          qtyIn = goodFinal;
        }
        if (fail === 'rework') wo.reworkCount += 1;
        return;
      }
      const isProcess = st.kind === 'process';
      const defectBp = isProcess ? (opts.defectRateBp ?? 120) + (st.conditionKeys.includes('temperatureC') && (opts.mixTemp ?? 25) >= 30 ? 260 : 0) : 0;
      const defect = isProcess ? Math.round((qtyIn * defectBp) / 10000) : 0;
      const conditions: Record<string, number> = {};
      if (st.conditionKeys.includes('temperatureC')) conditions.temperatureC = opts.mixTemp ?? 25;
      if (st.conditionKeys.includes('mixingMin')) conditions.mixingMin = 40 + Math.round(this.rand() * 20);
      if (st.conditionKeys.includes('vacuumKPa')) conditions.vacuumKPa = -90 + Math.round(this.rand() * 6);
      if (st.conditionKeys.includes('fillSpeed')) conditions.fillSpeed = 18 + Math.round(this.rand() * 6);
      this.add('stepRecords', {
        workOrderId: wo.id,
        stepId: st.id,
        stepName: st.name,
        stepKind: st.kind,
        stepCostPerUnit: st.costPerUnit,
        stepSetupCost: st.setupCost,
        inputQty: qtyIn,
        goodQty: qtyIn - defect,
        defectQty: defect,
        defectCause: defect > 0 ? (st.conditionKeys.includes('temperatureC') ? (opts.mixTemp ?? 25) >= 30 ? '점도 이상(고온)' : '기포 혼입' : '충진량 편차') : null,
        conditions,
        operatorId: opts.prodId,
        startedAt: startIso,
        finishedAt: endIso,
        isRework: false,
        correctedById: null,
        isCorrection: false,
        note: '',
      }, endIso, opts.prodId);
      qtyIn -= defect;
      goodFinal = qtyIn;
      if (st.kind === 'packing') {
        this.ledger({ itemType: 'product', itemId: opts.productId, lotNo: wo.lotNo, kind: 'fg_receipt', onHandDelta: goodFinal, reservedDelta: 0, unitPrice: line.unitCostSnapshot, refType: 'workOrder', refId: wo.id, occurredAt: endIso });
        wo.completedAt = endIso;
      }
    });
    wo.goodQty = goodFinal;
    wo.scrapQty = opts.qty - goodFinal;
    // shipment (ship whatever good qty is available, up to the order qty)
    const shipDate = this.workDaysFrom(startDate, totalDays + 1);
    const shippedIso = this.at(shipDate, 15);
    const shipQty = Math.min(opts.qty, goodFinal);
    const sh = this.add('shipments', {
      code: this.code('SH', shipDate),
      orderId: order.id,
      customerId: opts.customerId,
      lines: [{ productId: opts.productId, qty: shipQty, lotNo: wo.lotNo }],
      carrier: '한결화물(가상)',
      trackingNo: `DEMO-${shipDate.replace(/-/g, '')}-${String(this.seq).slice(-4)}`,
      status: 'delivered',
      plannedDate: shipDate,
      shippedAt: shippedIso,
      deliveredAt: this.at(this.workDaysFrom(shipDate, 1), 11),
      receivedConfirmedByCustomer: true,
    }, this.at(shipDate, 9), opts.prodId);
    this.ledger({ itemType: 'product', itemId: opts.productId, lotNo: wo.lotNo, kind: 'ship', onHandDelta: -shipQty, reservedDelta: 0, unitPrice: line.unitCostSnapshot, refType: 'shipment', refId: sh.id, occurredAt: shippedIso });
    order.shipmentIds.push(sh.id);
    order.shippedAt = shippedIso;
    order.deliveredAt = sh.deliveredAt;
    order.closedAt = this.at(this.workDaysFrom(shipDate, 2), 17);
    order.updatedAt = order.closedAt;
    return order;
  }

  inspectionItems(productId: string, failing: boolean) {
    const p = this.ds.products[productId];
    const items: InspectionItem[] = (Object.entries(p.spec) as [string, { min?: number; max?: number; typical?: number }][]).slice(0, 4).map(([key, r], i) => {
      const typical = r.typical ?? r.min ?? r.max ?? 0;
      const measured = Math.round(typical * (0.97 + this.rand() * 0.06) * 100) / 100;
      const pass = failing && i === 0 ? false : true;
      return {
        key: key as never,
        label: key,
        min: r.min,
        max: r.max,
        measured: pass ? measured : r.min !== undefined ? Math.round(r.min * 0.85 * 100) / 100 : Math.round((r.max ?? measured) * 1.2 * 100) / 100,
        pass,
      };
    });
    items.push({ key: 'appearance' as never, label: '외관', min: undefined, max: undefined, measured: null, pass: !failing });
    return items;
  }
}
