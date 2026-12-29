import { heldOwnStock } from '@/domain/claims';
import type { InspectionItem, Order, WorkOrder } from '@/domain/types';
import { DomainError } from '@/domain/money';
import { assertTransition } from '@/domain/stateMachines';
import { batchRequirements, costBreakdown } from '@/domain/engines/costing';
import { allocateFifo, lotBalances, shortagesFor, stockPositions } from '@/domain/engines/inventory';
import { executableSteps } from '@/domain/engines/scheduling';
import { inRange, PROPERTY_META } from '@/domain/engines/formulation';
import { recordStep } from '@/domain/engines/quality';
import { CONDITION_META } from '@/domain/conditions';
import { heldLots } from '@/domain/claims';
import { CONSENT_METHODS, CONSENT_METHOD_LABEL, freeStock, heldStock, ownStock, pickLots, remainderTitle, shipProgress, shippableBalances } from '@/domain/shipping';
import type { Tx } from '../tx';
import { arr, date, int, num, obj, oneOf, str } from '../validate';
import { releaseReservations, type Handler } from './sales';
import { cancelLossEvent, closeOpenWork } from './woCleanup';

/** Quantity of a product still to be produced for an order: ordered − (planned in open WOs) − (good output of completed WOs). */
/**
 * What an order still needs made of a product: not shipped / picked / closed − its own finished stock still on
 * hand − work orders already open for it. Same rule before and after a split (red team: a re-planned work order
 * repeated quantity already picked from stock, and lost output still counted as covering the order).
 */
function remainingForOrder(tx: Tx, orderId: string, productId: string): number {
  return remainderToMake(tx, tx.get('orders', orderId, '주문'), productId);
}

/** After a split delivery: how much of a product the order still needs made. */
function remainderToMake(tx: Tx, o: Order, productId: string): number {
  const ds = tx.view();
  const rest = shipProgress(ds, o).lines.find((l) => l.productId === productId)?.remaining ?? 0;
  const open = tx.all('workOrders').filter((w) => w.productId === productId && !['completed', 'cancelled'].includes(w.status)).reduce((s, w) => s + w.allocations.filter((a) => a.orderId === o.id).reduce((x, a) => x + a.qty, 0), 0);
  return rest - ownStock(ds, o, productId) - open;
}

/** A shipment being prepared keeps the order where it can still ship (never back to 'confirmed'). */
function hasPrepared(tx: Tx, orderId: string): boolean {
  return tx.all('shipments').some((x) => x.orderId === orderId && x.status === 'prepared');
}

/** Keep the remainder task of a split order saying what it really waits for (stock / running work order / to make). */
export function refreshRemainderTask(tx: Tx, orderId: string): void {
  const o = tx.get('orders', orderId);
  if (o.status !== 'partially_shipped') return;
  const title = remainderTitle(tx.view(), o);
  const open = tx.all('tasks').find((t) => t.refId === o.id && t.kind === 'shortfall' && t.status !== 'done');
  if (open) {
    if (open.title !== title) tx.update('tasks', open.id, { title });
  } else tx.insert('tasks', { title, kind: 'shortfall', assigneeRole: 'manager', assigneeId: null, refType: 'order', refId: o.id, dueAt: null, status: 'open', completedAt: null });
}

function syncOrderStatus(tx: Tx, orderId: string): void {
  const o = tx.get('orders', orderId);
  if (o.status === 'partially_shipped') return refreshRemainderTask(tx, orderId);
  // a partially shipped order keeps its status while the remainder is produced; the remainder ships from there
  if (['cancelled', 'shipped', 'delivered', 'closed', 'ready_to_ship', 'partially_shipped'].includes(o.status)) return;
  const wos = tx.all('workOrders').filter((w) => w.status !== 'cancelled' && w.allocations.some((a) => a.orderId === orderId));
  const remaining = o.lines.map((l) => remainingForOrder(tx, orderId, l.productId));
  const allDone = remaining.every((r) => r <= 0) && wos.every((w) => w.status === 'completed');
  if (allDone && o.status === 'in_production') {
    tx.update('orders', o.id, { status: 'ready_to_ship' }, '생산 완료 → 출하 대기');
    // 3rd red team P2: a shortfall task (e.g. after a LOT scrap) is answered once the order is ready again
    for (const t of tx.all('tasks').filter((t) => t.refId === o.id && t.kind === 'shortfall' && t.status !== 'done')) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    tx.insert('tasks', { title: `출하 준비: ${o.code}`, kind: 'shipping', assigneeRole: 'production', assigneeId: null, refType: 'order', refId: o.id, dueAt: null, status: 'open', completedAt: null });
  } else if (wos.length && wos.every((w) => w.status === 'completed') && remaining.some((r) => r > 0)) {
    if (!tx.all('tasks').some((t) => t.refId === o.id && t.kind === 'shortfall' && t.status !== 'done')) {
      tx.insert('tasks', { title: `생산 부족분 ${remaining.reduce((s, r) => s + Math.max(0, r), 0).toLocaleString('ko-KR')}개 — 재생산 또는 재고 출하 결정 (${o.code})`, kind: 'shortfall', assigneeRole: 'manager', assigneeId: null, refType: 'order', refId: o.id, dueAt: null, status: 'open', completedAt: null });
    }
  } else if (wos.some((w) => ['released', 'in_progress', 'qc_hold', 'completed'].includes(w.status)) && o.status === 'confirmed') {
    tx.update('orders', o.id, { status: 'in_production' }, '생산 시작');
  }
}

function demandByProduct(lines: { productId: string; qty: number }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of lines) m.set(l.productId, (m.get(l.productId) ?? 0) + l.qty);
  return m;
}


export const productionHandlers: Record<string, Handler> = {
  'workOrder.create': (tx, p) => {
    const productId = str(p.productId, '제품');
    const product = tx.get('products', productId, '제품');
    if (!product.formulationId) throw new DomainError('NO_FORMULATION', '승인된 배합(제품 구성표)이 없는 제품은 생산할 수 없습니다.');
    const f = tx.get('formulations', product.formulationId, '배합');
    // PRODUCTION GATE: never produce with an unverified formulation
    if (f.status !== 'approved') throw new DomainError('FORMULATION_NOT_APPROVED', '연구원 승인과 시험을 거친 배합만 생산에 사용할 수 있습니다.', { formulationId: f.id, status: f.status });
    const orderIds = [...new Set(arr<string>(p.orderIds, '주문', { min: 1, max: 10 }).map((x) => String(x)))];
    const allocations = orderIds.map((orderId) => {
      const o = tx.get('orders', orderId, '주문');
      if (o.status !== 'confirmed' && o.status !== 'in_production' && o.status !== 'partially_shipped') throw new DomainError('INVALID_TRANSITION', `${o.code}: 확정된 주문만 작업지시를 만들 수 있습니다.`);
      if (!o.lines.some((l) => l.productId === productId)) throw new DomainError('INVALID_INPUT', `${o.code}에는 이 제품이 없습니다.`);
      // after a split delivery only the part not yet shipped can still need production
      // (what it still needs − its own finished stock still on hand − work orders already open for it;
      // a completed work order whose output was lost or taken no longer counts as covering it)
      const held = heldOwnStock(tx.view(), o, productId);
      const remaining = remainderToMake(tx, o, productId) - held;
      if (remaining <= 0 && held > 0) throw new DomainError('LOT_ON_HOLD', `${o.code}의 자체 생산분 ${held.toLocaleString('ko-KR')}개가 품질 보류(클레임 조사) 중입니다. 조사 결과(해제·폐기)가 나온 뒤 다시 계획해 주세요.`);
      if (remaining <= 0) throw new DomainError('ALREADY_PLANNED', `${o.code}은(는) 이미 작업지시가 모두 생성되었습니다.`);
      return { orderId, qty: remaining };
    });
    const extra = p.extraQty !== undefined ? int(p.extraQty, '추가 생산 수량', { min: 0, max: 1_000_000 }) : 0;
    const qty = allocations.reduce((s, a) => s + a.qty, 0) + extra;
    const plannedStart = date(p.plannedStart ?? tx.today, '착수 예정일', { notBefore: tx.today })!;
    const wo = tx.insert('workOrders', {
      code: tx.nextCode('WO'),
      productId,
      formulationId: f.id,
      qty,
      allocations,
      lotNo: '',
      status: 'planned',
      priority: int(p.priority ?? 0, '우선순위', { min: -100, max: 1000 }),
      plannedStart,
      currentStepIndex: 0,
      releasedAt: null,
      completedAt: null,
      consumedLots: [],
      goodQty: 0,
      scrapQty: 0,
      reworkCount: 0,
      cancelReason: null,
      note: str(p.note, '메모', { optional: true, max: 500 }),
    }, allocations.length > 1 ? `통합 작업지시(${allocations.length}개 주문)` : '작업지시 생성');
    for (const a of allocations) {
      const o = tx.get('orders', a.orderId);
      tx.update('orders', o.id, { workOrderIds: [...o.workOrderIds, wo.id] });
      for (const t of tx.all('tasks').filter((t) => t.refId === o.id && t.kind === 'planning' && t.status !== 'done')) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    }
    tx.event({ eventType: 'workOrder.created', entityType: 'workOrder', entityId: wo.id, decision: allocations.length > 1 ? `주문 ${allocations.length}건 통합 생산` : '단일 주문 생산', decisionMethod: allocations.length > 1 ? 'OPTIMIZATION' : 'HUMAN', recommendationId: typeof p.recommendationId === 'string' ? p.recommendationId : null });
    for (const a of allocations) refreshRemainderTask(tx, a.orderId);
    return { workOrderId: wo.id, code: wo.code };
  },

  'workOrder.release': (tx, p) => {
    const wo = tx.get('workOrders', str(p.workOrderId, '작업지시'), '작업지시');
    assertTransition('workOrder', wo.status, 'released');
    const f = tx.get('formulations', wo.formulationId);
    if (f.status !== 'approved') throw new DomainError('FORMULATION_NOT_APPROVED', '승인되지 않은 배합으로는 작업을 시작할 수 없습니다.');
    const ds = tx.view();
    const short = shortagesFor(ds, wo.productId, wo.qty, stockPositions(ds, 'material'));
    if (short.length) {
      throw new DomainError('MATERIAL_SHORTAGE', `원재료 ${short.length}종이 부족해 작업을 시작할 수 없습니다.`, { shortages: short.map((s) => ({ ...s, name: ds.materials[s.materialId]?.name })) });
    }
    const product = tx.get('products', wo.productId);
    for (const r of batchRequirements(ds, product, f, wo.qty)) {
      tx.ledger({ itemType: 'material', itemId: r.materialId, lotNo: '-', kind: 'reserve', onHandDelta: 0, reservedDelta: r.qty, unitPrice: 0, refType: 'workOrder', refId: wo.id });
    }
    const seq = tx.all('workOrders').filter((w) => w.lotNo.startsWith(`${product.code}-${tx.today.slice(2).replace(/-/g, '')}`)).length + 1;
    tx.update('workOrders', wo.id, { status: 'released', releasedAt: tx.now, lotNo: `${product.code}-${tx.today.slice(2).replace(/-/g, '')}-${String(seq).padStart(2, '0')}` }, '작업 시작(자재 확보)');
    for (const a of wo.allocations) syncOrderStatus(tx, a.orderId);
    tx.event({ eventType: 'workOrder.released', entityType: 'workOrder', entityId: wo.id, result: '원재료 예약 완료' });
    return { ok: true };
  },

  'workOrder.recordStep': (tx, p) => {
    const wo = tx.get('workOrders', str(p.workOrderId, '작업지시'), '작업지시');
    if (!['released', 'in_progress'].includes(wo.status)) throw new DomainError('INVALID_TRANSITION', '진행 중인 작업지시만 실적을 입력할 수 있습니다.');
    const steps = executableSteps(tx.ds);
    const step = steps[wo.currentStepIndex];
    if (!step) throw new DomainError('INVALID_STATE', '모든 공정이 끝났습니다.');
    const stepId = str(p.stepId, '공정');
    if (stepId !== step.id) throw new DomainError('STEP_ORDER', `지금은 '${step.name}' 공정 차례입니다.`, { expected: step.id });
    if (step.kind === 'inspection') throw new DomainError('USE_INSPECTION', '품질검사 공정은 품질 화면에서 검사 결과로 입력합니다.');
    const prevRecords = tx.all('stepRecords').filter((r) => r.workOrderId === wo.id && !r.correctedById).sort((a, b) => a.finishedAt.localeCompare(b.finishedAt));
    const last = prevRecords[prevRecords.length - 1];
    const lostAtQc = tx.all('inspections').filter((i) => i.workOrderId === wo.id && i.disposition === 'scrap').reduce((s, i) => s + i.dispositionQty, 0);
    const inputQty = last ? last.goodQty - (step.kind === 'packing' ? lostAtQc : 0) : wo.qty;
    const goodQty = int(p.goodQty, '양품 수량', { min: 0, max: inputQty });
    const defectQty = int(p.defectQty ?? 0, '불량 수량', { min: 0, max: inputQty });
    if (goodQty + defectQty !== inputQty) throw new DomainError('QTY_MISMATCH', `양품(${goodQty}) + 불량(${defectQty})이 투입 수량(${inputQty})과 같아야 합니다.`, { inputQty });
    const conditions: Record<string, number> = {};
    const rawCond = p.conditions ? obj(p.conditions, '공정 조건') : {};
    for (const k of step.conditionKeys) {
      if (rawCond[k] === undefined || rawCond[k] === '') continue;
      const meta = CONDITION_META[k];
      // plausible physical range so typos (999°C) never feed the quality analysis
      conditions[k] = num(rawCond[k], meta ? `${meta.label}(${meta.unit})` : k, { min: meta?.min ?? -1000, max: meta?.max ?? 10000 });
    }
    const isRework = wo.reworkCount > 0 && prevRecords.some((r) => r.stepId === step.id);
    const ds = tx.view();
    if (step.kind === 'material_issue' && !isRework) {
      const product = tx.get('products', wo.productId);
      const f = tx.get('formulations', wo.formulationId);
      const consumed = [...wo.consumedLots];
      for (const r of batchRequirements(ds, product, f, wo.qty)) {
        const lots = allocateFifo(tx.view(), r.materialId, r.qty);
        if (!lots) throw new DomainError('MATERIAL_SHORTAGE', `${ds.materials[r.materialId]?.name} 실재고가 부족합니다. 재고를 확인해 주세요.`, { materialId: r.materialId });
        for (const lot of lots) {
          tx.ledger({ itemType: 'material', itemId: r.materialId, lotNo: lot.lotNo, kind: 'issue', onHandDelta: -lot.qty, reservedDelta: 0, unitPrice: lot.unitPrice, refType: 'workOrder', refId: wo.id });
          consumed.push({ materialId: r.materialId, lotNo: lot.lotNo, qty: lot.qty, unitPrice: lot.unitPrice });
        }
      }
      releaseReservations(tx, wo.id);
      tx.update('workOrders', wo.id, { consumedLots: consumed });
    }
    const rec = tx.insert('stepRecords', {
      workOrderId: wo.id,
      stepId: step.id,
      stepName: step.name,
      stepKind: step.kind,
      stepCostPerUnit: step.costPerUnit,
      stepSetupCost: step.setupCost,
      inputQty,
      goodQty,
      defectQty,
      defectCause: defectQty > 0 ? str(p.defectCause, '불량 원인', { max: 80 }) : null,
      conditions,
      operatorId: tx.actor.userId,
      startedAt: typeof p.startedAt === 'string' ? p.startedAt : tx.now,
      finishedAt: tx.now,
      isRework,
      correctedById: null,
      isCorrection: false,
      note: str(p.note, '메모', { optional: true, max: 500 }),
    }, `공정 실적: ${step.name}`);
    let nextIndex = wo.currentStepIndex + 1;
    // after a rework pass we jump straight back to inspection
    if (isRework) {
      const qcIndex = steps.findIndex((s) => s.kind === 'inspection');
      const lastProcessIndex = steps.map((s, i) => (s.kind === 'process' ? i : -1)).filter((i) => i >= 0).pop() ?? qcIndex - 1;
      if (wo.currentStepIndex >= lastProcessIndex) nextIndex = qcIndex;
    }
    const nextStep = steps[nextIndex];
    const patch: Partial<WorkOrder> = { currentStepIndex: nextIndex, status: 'in_progress' };
    if (step.kind === 'packing') {
      const product = tx.get('products', wo.productId);
      const cb = costBreakdown(ds, wo.productId, wo.qty);
      tx.ledger({ itemType: 'product', itemId: wo.productId, lotNo: wo.lotNo, kind: 'fg_receipt', onHandDelta: goodQty, reservedDelta: 0, unitPrice: cb.unitCost, refType: 'workOrder', refId: wo.id });
      patch.status = 'completed';
      patch.completedAt = tx.now;
      patch.goodQty = goodQty;
      patch.scrapQty = wo.qty - goodQty;
      tx.event({ eventType: 'workOrder.completed', entityType: 'workOrder', entityId: wo.id, result: `${product.name} 양품 ${goodQty.toLocaleString('ko-KR')}개 입고`, kpiKey: 'yield_bp', kpiValue: Math.round((goodQty / wo.qty) * 10000) });
    } else if (nextStep?.kind === 'inspection') {
      patch.status = 'qc_hold';
      const product = tx.get('products', wo.productId);
      const items: InspectionItem[] = Object.entries(product.spec).slice(0, 5).map(([key, r]) => {
        const meta = PROPERTY_META[key as keyof typeof PROPERTY_META];
        return { key: key as InspectionItem['key'], label: meta ? `${meta.label}(${meta.unit})` : key, min: r?.min, max: r?.max, measured: null, pass: null };
      });
      items.push({ key: 'appearance', label: '외관', measured: null, pass: null });
      tx.insert('inspections', { code: tx.nextCode('QC'), workOrderId: wo.id, lotNo: wo.lotNo, productId: wo.productId, items, sampleQty: 5, status: 'pending', disposition: null, dispositionQty: 0, dispositionReason: '', inspectorId: null, inspectedAt: null, coaIssued: false }, '품질검사 대기 생성');
      tx.insert('tasks', { title: `품질검사: ${wo.lotNo}`, kind: 'inspection', assigneeRole: 'quality', assigneeId: null, refType: 'workOrder', refId: wo.id, dueAt: null, status: 'open', completedAt: null });
    }
    tx.update('workOrders', wo.id, patch, `공정 진행: ${step.name}`);
    for (const a of wo.allocations) syncOrderStatus(tx, a.orderId);
    tx.event({ eventType: 'workOrder.stepRecorded', entityType: 'workOrder', entityId: wo.id, result: `${step.name}: 양품 ${goodQty}, 불량 ${defectQty}`, kpiKey: defectQty ? 'defect_qty' : null, kpiValue: defectQty || null });
    return { stepRecordId: rec.id, nextStep: nextStep?.name ?? null };
  },

  'workOrder.correctStep': (tx, p) => {
    const rec = tx.get('stepRecords', str(p.stepRecordId, '공정 실적'), '공정 실적');
    if (rec.correctedById) throw new DomainError('ALREADY_CORRECTED', '이미 정정된 기록입니다.');
    // (re-review) the kind the record was made with — a later layout change must not make a packing record "correctable"
    const step = recordStep(tx.ds, rec);
    if (!step || step.kind !== 'process') throw new DomainError('NOT_CORRECTABLE', '가공 공정 실적만 정정할 수 있습니다(재고에 영향을 주는 공정은 재고 조정으로 처리).');
    const reason = str(p.reason, '정정 사유', { min: 2, max: 300 });
    const goodQty = int(p.goodQty, '양품 수량', { min: 0, max: rec.inputQty });
    const defectQty = rec.inputQty - goodQty;
    const later = tx.all('stepRecords').some((r) => r.workOrderId === rec.workOrderId && r.finishedAt > rec.finishedAt && !r.correctedById);
    if (later) throw new DomainError('NOT_CORRECTABLE', '다음 공정 실적이 이미 입력되어 정정할 수 없습니다. 관리자 재고 조정으로 처리하세요.');
    const repl = tx.insert('stepRecords', { ...rec, id: undefined as unknown as string, goodQty, defectQty, defectCause: defectQty > 0 ? str(p.defectCause ?? rec.defectCause ?? '정정', '불량 원인', { max: 80 }) : null, isCorrection: true, correctedById: null, note: `정정: ${reason}` } as never, '공정 실적 정정');
    tx.update('stepRecords', rec.id, { correctedById: (repl as { id: string }).id }, '정정으로 대체됨');
    tx.event({ eventType: 'workOrder.stepCorrected', entityType: 'workOrder', entityId: rec.workOrderId, why: reason });
    return { ok: true };
  },

  'workOrder.cancel': (tx, p) => {
    const wo = tx.get('workOrders', str(p.workOrderId, '작업지시'), '작업지시');
    const reason = str(p.reason, '취소 사유', { min: 2, max: 300 });
    assertTransition('workOrder', wo.status, 'cancelled');
    releaseReservations(tx, wo.id);
    tx.update('workOrders', wo.id, { status: 'cancelled', cancelReason: reason }, '작업지시 취소');
    closeOpenWork(tx, wo.id, reason);
    for (const a of wo.allocations) {
      const o = tx.get('orders', a.orderId);
      const active = tx.all('workOrders').some((w) => w.id !== wo.id && w.status !== 'cancelled' && w.allocations.some((x) => x.orderId === o.id));
      if (!active && o.status === 'in_production' && !hasPrepared(tx, o.id)) tx.update('orders', o.id, { status: 'confirmed' }, '작업지시 취소로 생산 대기');
      refreshRemainderTask(tx, o.id);
    }
    cancelLossEvent(tx, wo.id, reason);
    return { ok: true };
  },

  'workOrder.reprioritize': (tx, p) => {
    const wo = tx.get('workOrders', str(p.workOrderId, '작업지시'), '작업지시');
    if (['completed', 'cancelled'].includes(wo.status)) throw new DomainError('INVALID_TRANSITION', '끝난 작업지시는 일정을 바꿀 수 없습니다.');
    const patch: Partial<WorkOrder> = {};
    if (p.priority !== undefined) patch.priority = int(p.priority, '우선순위', { min: -100, max: 1000 });
    if (p.plannedStart !== undefined) patch.plannedStart = date(p.plannedStart, '착수일', { notBefore: tx.today })!;
    if ((patch.priority === undefined || patch.priority === wo.priority) && (patch.plannedStart === undefined || patch.plannedStart === wo.plannedStart)) throw new DomainError('NO_CHANGE', '바뀐 우선순위·착수일이 없습니다.');
    tx.update('workOrders', wo.id, patch, '생산 일정 변경');
    tx.event({ eventType: 'workOrder.rescheduled', entityType: 'workOrder', entityId: wo.id, decisionMethod: 'HUMAN', recommendationId: typeof p.recommendationId === 'string' ? p.recommendationId : null });
    return { ok: true };
  },

  'inspection.record': (tx, p) => {
    const ins = tx.get('inspections', str(p.inspectionId, '검사'), '품질검사');
    if (ins.status !== 'pending') throw new DomainError('INVALID_TRANSITION', '이미 판정된 검사입니다.');
    const woCheck = tx.get('workOrders', ins.workOrderId);
    if (woCheck.status !== 'qc_hold') throw new DomainError('INVALID_TRANSITION', '검사 대기 중인 작업지시가 아닙니다(취소되었거나 이미 처리됨).', { workOrderStatus: woCheck.status });
    const raw = obj(p.measured ?? {}, '측정값');
    const appearanceOk = p.appearanceOk === true;
    const items: InspectionItem[] = ins.items.map((it) => {
      if (it.key === 'appearance') return { ...it, measured: null, pass: appearanceOk };
      const v = raw[it.key];
      if (v === undefined || v === null || v === '') throw new DomainError('REQUIRED', `${it.label} 측정값을 입력해 주세요.`, { key: it.key });
      const measured = num(v, it.label, { min: -10000, max: 1_000_000 });
      return { ...it, measured, pass: inRange(measured, { min: it.min, max: it.max }) };
    });
    const pass = items.every((i) => i.pass);
    tx.update('inspections', ins.id, { items, status: pass ? 'passed' : 'failed', inspectorId: tx.actor.userId, inspectedAt: tx.now, coaIssued: pass }, pass ? '검사 합격' : '검사 불합격');
    const wo = tx.get('workOrders', ins.workOrderId);
    if (pass) {
      assertTransition('workOrder', wo.status, 'in_progress');
      tx.update('workOrders', wo.id, { status: 'in_progress', currentStepIndex: wo.currentStepIndex + 1 }, '검사 합격 → 포장');
    }
    for (const t of tx.all('tasks').filter((t) => t.refId === wo.id && t.kind === 'inspection' && t.status !== 'done')) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    tx.event({ eventType: pass ? 'inspection.passed' : 'inspection.failed', entityType: 'inspection', entityId: ins.id, correlationId: wo.id, result: pass ? '시험성적서(COA) 발행' : `불합격 항목: ${items.filter((i) => !i.pass).map((i) => i.label).join(', ')}` });
    return { pass };
  },

  'inspection.disposition': (tx, p) => {
    const ins = tx.get('inspections', str(p.inspectionId, '검사'), '품질검사');
    assertTransition('inspection', ins.status, 'dispositioned');
    const disposition = oneOf(p.disposition, '처리 방법', ['rework', 'scrap', 'concession'] as const);
    if (disposition === 'concession' && !['owner', 'manager'].includes(tx.actor.role)) throw new DomainError('FORBIDDEN', '특채(조건부 합격)는 대표·관리자만 승인할 수 있습니다.');
    const wo = tx.get('workOrders', ins.workOrderId);
    if (wo.status !== 'qc_hold') throw new DomainError('INVALID_TRANSITION', '검사 대기 중인 작업지시가 아닙니다(취소되었거나 이미 처리됨).', { workOrderStatus: wo.status });
    assertTransition('workOrder', wo.status, 'in_progress');
    const reason = str(p.reason, '처리 사유', { min: 2, max: 300 });
    const lastGood = tx.all('stepRecords').filter((r) => r.workOrderId === wo.id && !r.correctedById).sort((a, b) => a.finishedAt.localeCompare(b.finishedAt)).pop()?.goodQty ?? wo.qty;
    const qty = disposition === 'concession' ? 0 : int(p.qty, '처리 수량', { min: 1, max: lastGood });
    tx.update('inspections', ins.id, { status: 'dispositioned', disposition, dispositionQty: qty, dispositionReason: reason, coaIssued: disposition === 'concession' }, `불량 처리: ${disposition}`);
    const steps = executableSteps(tx.ds);
    if (disposition === 'rework') {
      const reworkStepId = str(p.reworkStepId ?? steps.filter((s) => s.kind === 'process').pop()?.id, '재작업 공정');
      const idx = steps.findIndex((s) => s.id === reworkStepId && s.kind === 'process');
      if (idx < 0) throw new DomainError('INVALID_INPUT', '재작업은 가공 공정으로만 보낼 수 있습니다.');
      tx.update('workOrders', wo.id, { status: 'in_progress', currentStepIndex: idx, reworkCount: wo.reworkCount + 1 }, `재작업: ${steps[idx].name}`);
    } else {
      // scrap the failed quantity (if any) and continue with remaining good units; concession continues as is
      const qcIndex = steps.findIndex((s) => s.kind === 'inspection');
      tx.update('workOrders', wo.id, { status: 'in_progress', currentStepIndex: qcIndex + 1, scrapQty: wo.scrapQty + qty }, disposition === 'scrap' ? '부분 폐기 후 포장' : '특채 후 포장');
      if (disposition === 'scrap' && qty >= lastGood) {
        releaseReservations(tx, wo.id);
        tx.update('workOrders', wo.id, { status: 'cancelled', cancelReason: '전량 폐기' });
        closeOpenWork(tx, wo.id, '전량 폐기');
        for (const a of wo.allocations) {
          const o = tx.get('orders', a.orderId);
          const active = tx.all('workOrders').some((w) => w.id !== wo.id && w.status !== 'cancelled' && w.allocations.some((x) => x.orderId === o.id));
          if (!active && o.status === 'in_production' && !hasPrepared(tx, o.id)) tx.update('orders', o.id, { status: 'confirmed' }, '전량 폐기로 재생산 필요');
          refreshRemainderTask(tx, o.id);
        }
      }
      if (disposition === 'scrap') tx.insert('tasks', { title: `폐기 ${qty.toLocaleString('ko-KR')}개 — 부족분 재생산 검토 (${wo.code})`, kind: 'replan', assigneeRole: 'manager', assigneeId: null, refType: 'workOrder', refId: wo.id, dueAt: null, status: 'open', completedAt: null });
    }
    tx.event({ eventType: 'inspection.dispositioned', entityType: 'inspection', entityId: ins.id, correlationId: wo.id, decision: disposition, decisionMethod: 'HUMAN', why: reason, humanApproval: disposition === 'concession' ? `${tx.actor.name} 특채 승인` : null, kpiKey: disposition === 'rework' ? 'rework_qty' : disposition === 'scrap' ? 'scrap_qty' : null, kpiValue: qty || null });
    return { ok: true };
  },

  /** Exception path: fulfil a short order from finished-goods stock (other LOTs). */
  'order.readyFromStock': (tx, p) => {
    const o = tx.get('orders', str(p.orderId, '주문'), '주문');
    if (o.status !== 'in_production' && o.status !== 'confirmed') throw new DomainError('INVALID_TRANSITION', '생산 중이거나 확정된 주문만 재고 출하로 전환할 수 있습니다.');
    const ds = tx.view();
    for (const [productId, need] of demandByProduct(o.lines)) {
      const available = freeStock(ds, productId, o.id);
      if (available < need) throw new DomainError('FG_SHORTAGE', `${tx.get('products', productId).name} 완제품 재고가 ${(need - Math.max(0, available)).toLocaleString('ko-KR')}개 부족합니다(다른 출하 대기 주문 몫 제외). 부족분을 재생산해 주세요.`, { productId, short: need - Math.max(0, available) });
    }
    if (o.status === 'confirmed') tx.update('orders', o.id, { status: 'in_production' });
    tx.update('orders', o.id, { status: 'ready_to_ship' }, '완제품 재고로 출하 준비');
    for (const t of tx.all('tasks').filter((t) => t.refId === o.id && t.kind === 'shortfall' && t.status !== 'done')) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    tx.event({ eventType: 'order.readyFromStock', entityType: 'order', entityId: o.id, decisionMethod: 'HUMAN' });
    return { ok: true };
  },

  /**
   * Prepare a shipment. Without `lines` it covers everything still to ship (the normal case).
   * With `lines` it may cover only part of the order (B-03 split delivery): allowed only with the
   * customer's recorded consent (who agreed, how), and never more than what is in stock and not
   * promised to other orders waiting for shipment.
   */
  'shipment.create': (tx, p) => {
    const o = tx.get('orders', str(p.orderId, '주문'), '주문');
    if (!['ready_to_ship', 'partially_shipped', 'in_production'].includes(o.status)) throw new DomainError('INVALID_TRANSITION', '출하 대기·부분 출하·생산 중(분할 출하) 주문만 출하를 준비할 수 있습니다.');
    if (o.shipmentIds.some((id) => tx.find('shipments', id)?.status === 'prepared')) throw new DomainError('ALREADY_EXISTS', '이미 준비 중인 출하가 있습니다. 먼저 출하 처리해 주세요.');
    const ds = tx.view();
    const prog = shipProgress(ds, o);
    // what this shipment should carry, per product
    const want = new Map<string, number>();
    if (p.lines !== undefined) {
      for (const raw of arr<Record<string, unknown>>(p.lines, '출하 품목', { min: 1, max: 20 })) {
        const line = obj(raw, '출하 품목');
        const productId = str(line.productId, '제품');
        const pl = prog.lines.find((l) => l.productId === productId);
        if (!pl) throw new DomainError('INVALID_INPUT', '이 주문에 없는 제품입니다.');
        if (want.has(productId)) throw new DomainError('INVALID_INPUT', '같은 제품이 두 번 들어 있습니다.');
        const qty = int(line.qty, '출하 수량', { min: 0, max: 10_000_000 });
        if (qty > pl.remaining) throw new DomainError('QTY_EXCEEDS', `${tx.get('products', productId).name}: 남은 수량 ${pl.remaining.toLocaleString('ko-KR')}개보다 많이 출하할 수 없습니다.`, { productId, remaining: pl.remaining });
        if (qty > 0) want.set(productId, qty);
      }
      if (!want.size) throw new DomainError('INVALID_INPUT', '출하할 수량을 1개 이상 입력해 주세요.');
    } else {
      for (const l of prog.lines) if (l.remaining > 0) want.set(l.productId, l.remaining);
      if (!want.size) throw new DomainError('INVALID_INPUT', '더 출하할 수량이 없습니다.');
    }
    const partial = prog.lines.some((l) => (want.get(l.productId) ?? 0) < l.remaining);
    if (o.status === 'in_production' && !partial) throw new DomainError('INVALID_TRANSITION', '생산 중인 주문은 일부 수량만 먼저 출하할 수 있습니다(전량은 생산 완료 또는 ‘재고로 출하 준비’ 뒤).');
    let consent = null as null | { method: (typeof CONSENT_METHODS)[number]; contact: string; note: string; restDate: string | null; recordedBy: string; recordedAt: string };
    if (partial) {
      // split delivery changes what the customer receives and when: never without their recorded consent
      if (!p.consent) throw new DomainError('CONSENT_REQUIRED', '주문 수량 중 일부만 출하하려면 고객의 동의(동의한 담당자·방법)를 먼저 기록해야 합니다.');
      const c = obj(p.consent, '고객 동의');
      consent = {
        method: oneOf(c.method, '동의 방법', CONSENT_METHODS),
        contact: str(c.contact, '동의한 고객 담당자', { min: 1, max: 40 }),
        note: str(c.note ?? '', '메모', { max: 200, optional: true }) ?? '',
        restDate: date(c.restDate, '남은 수량 예정일', { optional: true, notBefore: tx.today }),
        recordedBy: tx.actor.name,
        recordedAt: tx.now,
      };
    }
    const used = new Map<string, number>();
    for (const other of tx.all('shipments').filter((x) => x.status === 'prepared' && x.orderId !== o.id)) for (const l of other.lines) used.set(`${l.productId}|${l.lotNo}`, (used.get(`${l.productId}|${l.lotNo}`) ?? 0) + l.qty);
    const lines = [...want.entries()].map(([productId, qty]) => {
      // a LOT on quality hold (claim under investigation) is never picked
      const lots = shippableBalances(ds, productId).map((x) => ({ ...x, qty: x.qty - (used.get(`${productId}|${x.lotNo}`) ?? 0) })).filter((x) => x.qty > 0);
      const holdNote = heldStock(ds, productId) > 0 ? ` 품질 보류 중인 LOT ${heldStock(ds, productId).toLocaleString('ko-KR')}개는 조사가 끝날 때까지 출하할 수 없습니다.` : '';
      // every shipment (full ones too — red team) may only use stock no other order is counting on; among
      // ready-to-ship orders the earlier promised date goes first
      const free = freeStock(ds, productId, o.id, { queue: true });
      if (free < qty) throw new DomainError('FG_SHORTAGE', `${tx.get('products', productId).name}: 지금 출하할 수 있는 수량은 ${Math.max(0, free).toLocaleString('ko-KR')}개입니다(납기가 앞선 주문·다른 주문의 생산분 제외).${free > 0 ? ' 고객 동의를 받아 나눠 보낼 수 있습니다.' : ''}${holdNote}`, { productId, available: Math.max(0, free) });
      const out = pickLots(ds, o.id, productId, qty, lots).map((l) => ({ productId, qty: l.qty, lotNo: l.lotNo }));
      for (const l of out) used.set(`${productId}|${l.lotNo}`, (used.get(`${productId}|${l.lotNo}`) ?? 0) + l.qty);
      const remaining = qty - out.reduce((s, l) => s + l.qty, 0);
      if (remaining > 0) throw new DomainError('FG_SHORTAGE', `${tx.get('products', productId).name} 완제품 재고가 ${remaining.toLocaleString('ko-KR')}개 부족합니다.${holdNote}`, { productId, short: remaining });
      return out;
    }).flat();
    const sh = tx.insert('shipments', { code: tx.nextCode('SH'), orderId: o.id, customerId: o.customerId, lines, carrier: '', trackingNo: '', status: 'prepared', plannedDate: date(p.plannedDate ?? tx.today, '출하 예정일', { notBefore: tx.today })!, shippedAt: null, deliveredAt: null, receivedConfirmedByCustomer: false, partial, consent }, partial ? '분할 출하 준비' : '출하 준비');
    tx.update('orders', o.id, { shipmentIds: [...o.shipmentIds, sh.id] });
    if (consent) {
      const total = lines.reduce((s, l) => s + l.qty, 0);
      tx.event({ eventType: 'shipment.splitAgreed', entityType: 'shipment', entityId: sh.id, correlationId: o.id, decision: `분할 출하 ${total.toLocaleString('ko-KR')}개`, decisionMethod: 'HUMAN', humanApproval: `고객 ${consent.contact}(${CONSENT_METHOD_LABEL[consent.method]}) 동의 — 기록 ${tx.actor.name}`, why: consent.note || undefined });
    }
    return { shipmentId: sh.id, partial };
  },

  /** Undo a prepared (picked, not shipped) shipment: the stock is free again, the order keeps its status. */
  'shipment.cancel': (tx, p) => {
    const sh = tx.get('shipments', str(p.shipmentId, '출하'), '출하');
    const reason = str(p.reason, '취소 사유', { min: 2, max: 300 });
    assertTransition('shipment', sh.status, 'cancelled');
    tx.update('shipments', sh.id, { status: 'cancelled' }, `출하 준비 취소: ${reason}`);
    tx.event({ eventType: 'shipment.cancelled', entityType: 'shipment', entityId: sh.id, correlationId: sh.orderId, why: reason, cancelled: true });
    const o = tx.get('orders', sh.orderId);
    // an in-production order whose split shipment is undone and has no work order left waits for planning again
    if (o.status === 'in_production' && !tx.all('workOrders').some((w) => w.status !== 'cancelled' && w.allocations.some((a) => a.orderId === o.id))) tx.update('orders', o.id, { status: 'confirmed' }, '출하 준비 취소 — 생산 대기');
    refreshRemainderTask(tx, o.id);
    return { ok: true };
  },

  'shipment.ship': (tx, p) => {
    const sh = tx.get('shipments', str(p.shipmentId, '출하'), '출하');
    assertTransition('shipment', sh.status, 'shipped');
    const carrier = str(p.carrier, '운송사', { min: 1, max: 40 });
    const trackingNo = str(p.trackingNo, '송장번호', { min: 3, max: 40 });
    // a LOT put on quality hold after this shipment was prepared does not leave the plant (B-03 claims)
    for (const l of sh.lines) {
      if (heldLots(tx.view(), l.productId).has(l.lotNo)) throw new DomainError('LOT_ON_HOLD', `LOT ${l.lotNo}은(는) 품질 클레임 조사로 출하 보류 중입니다. 출하 준비를 되돌리고 다른 LOT으로 다시 준비하거나, 조사가 끝난 뒤 출하해 주세요.`, { lotNo: l.lotNo });
    }
    for (const l of sh.lines) {
      // fresh view per line: the previous line's ledger entry is already staged in this command
      const lot = lotBalances(tx.view(), l.productId).find((x) => x.lotNo === l.lotNo);
      if (!lot || lot.qty < l.qty) throw new DomainError('FG_SHORTAGE', `LOT ${l.lotNo} 재고가 부족합니다.`);
      tx.ledger({ itemType: 'product', itemId: l.productId, lotNo: l.lotNo, kind: 'ship', onHandDelta: -l.qty, reservedDelta: 0, unitPrice: lot.unitPrice, refType: 'shipment', refId: sh.id });
    }
    tx.update('shipments', sh.id, { status: 'shipped', carrier, trackingNo, shippedAt: tx.now }, '출하');
    const o = tx.get('orders', sh.orderId);
    const prog = shipProgress(tx.view(), o);
    if (prog.unshipped > 0) {
      // split delivery: the order stays open for the rest; the on-time KPI waits for the last shipment
      if (o.status !== 'partially_shipped') {
        assertTransition('order', o.status, 'partially_shipped');
        tx.update('orders', o.id, { status: 'partially_shipped' }, `분할 출하 ${prog.shipped.toLocaleString('ko-KR')}/${prog.ordered.toLocaleString('ko-KR')}개`);
      }
      refreshRemainderTask(tx, o.id);
      tx.event({ eventType: 'shipment.shipped', entityType: 'shipment', entityId: sh.id, correlationId: o.id, result: `분할 출하 ${prog.shipped.toLocaleString('ko-KR')}/${prog.ordered.toLocaleString('ko-KR')}개 (잔량 ${prog.unshipped.toLocaleString('ko-KR')}개)` });
      return { ok: true, partial: true, unshipped: prog.unshipped };
    }
    assertTransition('order', o.status, 'shipped');
    tx.update('orders', o.id, { status: 'shipped', shippedAt: tx.now }, prog.split ? '잔량 출하 — 전량 출하 완료' : '출하 완료');
    for (const t of tx.all('tasks').filter((t) => t.refId === o.id && (t.kind === 'shipping' || t.kind === 'shortfall') && t.status !== 'done')) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    // on time = the LAST shipment that completes the order left by the promised date
    const onTime = tx.today <= o.promisedDate;
    tx.event({ eventType: 'shipment.shipped', entityType: 'shipment', entityId: sh.id, correlationId: o.id, result: `${prog.split ? '분할 출하 완료 · ' : ''}${onTime ? '납기 내 출하' : '납기 지연 출하'}`, kpiKey: 'on_time', kpiValue: onTime ? 1 : 0 });
    return { ok: true, partial: false, unshipped: 0 };
  },

  'shipment.deliver': (tx, p) => deliver(tx, str(p.shipmentId, '출하'), false),
  'shipment.confirmReceipt': (tx, p) => deliver(tx, str(p.shipmentId, '출하'), true),
};

function deliver(tx: Tx, shipmentId: string, byCustomer: boolean) {
  const sh = tx.get('shipments', shipmentId, '출하');
  if (byCustomer && tx.actor.customerId !== sh.customerId) throw new DomainError('FORBIDDEN', '다른 거래처의 출하입니다.');
  assertTransition('shipment', sh.status, 'delivered');
  tx.update('shipments', sh.id, { status: 'delivered', deliveredAt: tx.now, receivedConfirmedByCustomer: byCustomer }, byCustomer ? '고객 수령 확인' : '납품 완료');
  const o = tx.get('orders', sh.orderId);
  // split delivery: the order is delivered only when every shipment of a fully shipped order arrived
  const allArrived = shipProgress(tx.view(), o).shipments.every((x) => x.id === sh.id || x.status === 'delivered');
  if (o.status === 'shipped' && allArrived) tx.update('orders', o.id, { status: 'delivered', deliveredAt: tx.now }, '납품 완료');
  tx.event({ eventType: 'shipment.delivered', entityType: 'shipment', entityId: sh.id, correlationId: o.id, result: byCustomer ? '고객이 포털에서 수령 확인' : '납품 완료 처리' });
  return { ok: true };
}
