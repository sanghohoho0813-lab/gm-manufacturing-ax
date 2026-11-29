import type { InspectionItem, WorkOrder } from '@/domain/types';
import { DomainError } from '@/domain/money';
import { assertTransition } from '@/domain/stateMachines';
import { batchRequirements, costBreakdown } from '@/domain/engines/costing';
import { allocateFifo, lotBalances, shortagesFor, stockPositions } from '@/domain/engines/inventory';
import { executableSteps } from '@/domain/engines/scheduling';
import { inRange, PROPERTY_META } from '@/domain/engines/formulation';
import { CONDITION_META } from '@/domain/conditions';
import type { Tx } from '../tx';
import { arr, date, int, num, obj, oneOf, str } from '../validate';
import { releaseReservations, type Handler } from './sales';

/** Quantity of a product still to be produced for an order: ordered − (planned in open WOs) − (good output of completed WOs). */
function remainingForOrder(tx: Tx, orderId: string, productId: string): number {
  const o = tx.get('orders', orderId, '주문');
  const ordered = o.lines.filter((l) => l.productId === productId).reduce((s, l) => s + l.qty, 0);
  let covered = 0;
  for (const w of tx.all('workOrders')) {
    if (w.status === 'cancelled' || w.productId !== productId) continue;
    const alloc = w.allocations.filter((a) => a.orderId === orderId).reduce((s, a) => s + a.qty, 0);
    if (!alloc) continue;
    if (w.status === 'completed') {
      const totalAlloc = w.allocations.reduce((s, a) => s + a.qty, 0) || 1;
      covered += Math.min(alloc, Math.floor((w.goodQty * alloc) / totalAlloc));
    } else covered += alloc;
  }
  return ordered - covered;
}

function syncOrderStatus(tx: Tx, orderId: string): void {
  const o = tx.get('orders', orderId);
  if (['cancelled', 'shipped', 'delivered', 'closed', 'ready_to_ship'].includes(o.status)) return;
  const wos = tx.all('workOrders').filter((w) => w.status !== 'cancelled' && w.allocations.some((a) => a.orderId === orderId));
  const remaining = o.lines.map((l) => remainingForOrder(tx, orderId, l.productId));
  const allDone = remaining.every((r) => r <= 0) && wos.every((w) => w.status === 'completed');
  if (allDone && o.status === 'in_production') {
    tx.update('orders', o.id, { status: 'ready_to_ship' }, '생산 완료 → 출하 대기');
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

/** Finished goods already promised to OTHER orders that are waiting for shipment. */
function promisedToOthers(tx: Tx, productId: string, orderId: string): number {
  return tx.all('orders').filter((o) => o.id !== orderId && o.status === 'ready_to_ship').reduce((s, o) => s + o.lines.filter((l) => l.productId === productId).reduce((a, l) => a + l.qty, 0), 0);
}

/** Value (KRW) of material already issued to a work order — becomes a loss when it is cancelled. */
function consumedValue(tx: Tx, workOrderId: string): number {
  return Math.round(tx.view().ledger.filter((e) => e.refId === workOrderId && e.itemType === 'material' && e.kind === 'issue').reduce((s, e) => {
    const m = tx.find('materials', e.itemId);
    return s + (-e.onHandDelta * e.unitPrice) / (m?.unit === 'kg' ? 1000 : 1);
  }, 0));
}

/** A cancelled work order leaves no pending inspection or open task behind. */
function closeOpenWork(tx: Tx, workOrderId: string, reason: string): void {
  for (const i of tx.all('inspections').filter((i) => i.workOrderId === workOrderId && i.status === 'pending')) tx.update('inspections', i.id, { status: 'cancelled', dispositionReason: `작업지시 취소: ${reason}` }, '검사 취소(작업지시 취소)');
  for (const t of tx.all('tasks').filter((t) => t.refId === workOrderId && ['open', 'in_progress'].includes(t.status))) tx.update('tasks', t.id, { status: 'cancelled' });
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
      if (o.status !== 'confirmed' && o.status !== 'in_production') throw new DomainError('INVALID_TRANSITION', `${o.code}: 확정된 주문만 작업지시를 만들 수 있습니다.`);
      if (!o.lines.some((l) => l.productId === productId)) throw new DomainError('INVALID_INPUT', `${o.code}에는 이 제품이 없습니다.`);
      const remaining = remainingForOrder(tx, orderId, productId);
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
    const step = tx.ds.settings.processSteps.find((s) => s.id === rec.stepId);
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
      if (!active && o.status === 'in_production') tx.update('orders', o.id, { status: 'confirmed' }, '작업지시 취소로 생산 대기');
    }
    const lossKrw = consumedValue(tx, wo.id);
    tx.event({ eventType: 'workOrder.cancelled', entityType: 'workOrder', entityId: wo.id, why: reason, cancelled: true, result: lossKrw > 0 ? `이미 투입된 원재료 ${lossKrw.toLocaleString('ko-KR')}원 손실(품질비용에 반영)` : '예약 원재료 해제', kpiKey: lossKrw > 0 ? 'cancel_loss' : null, kpiValue: lossKrw > 0 ? lossKrw : null });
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
          if (!active && o.status === 'in_production') tx.update('orders', o.id, { status: 'confirmed' }, '전량 폐기로 재생산 필요');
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
      const available = lotBalances(ds, productId).reduce((s, x) => s + x.qty, 0) - promisedToOthers(tx, productId, o.id);
      if (available < need) throw new DomainError('FG_SHORTAGE', `${tx.get('products', productId).name} 완제품 재고가 ${(need - Math.max(0, available)).toLocaleString('ko-KR')}개 부족합니다(다른 출하 대기 주문 몫 제외). 부족분을 재생산해 주세요.`, { productId, short: need - Math.max(0, available) });
    }
    if (o.status === 'confirmed') tx.update('orders', o.id, { status: 'in_production' });
    tx.update('orders', o.id, { status: 'ready_to_ship' }, '완제품 재고로 출하 준비');
    for (const t of tx.all('tasks').filter((t) => t.refId === o.id && t.kind === 'shortfall' && t.status !== 'done')) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    tx.event({ eventType: 'order.readyFromStock', entityType: 'order', entityId: o.id, decisionMethod: 'HUMAN' });
    return { ok: true };
  },

  'shipment.create': (tx, p) => {
    const o = tx.get('orders', str(p.orderId, '주문'), '주문');
    if (o.status !== 'ready_to_ship') throw new DomainError('INVALID_TRANSITION', '출하 대기 상태의 주문만 출하를 준비할 수 있습니다.');
    if (o.shipmentIds.some((id) => tx.find('shipments', id)?.status === 'prepared')) throw new DomainError('ALREADY_EXISTS', '이미 준비 중인 출하가 있습니다.');
    const ds = tx.view();
    const used = new Map<string, number>();
    for (const other of tx.all('shipments').filter((x) => x.status === 'prepared' && x.orderId !== o.id)) for (const l of other.lines) used.set(`${l.productId}|${l.lotNo}`, (used.get(`${l.productId}|${l.lotNo}`) ?? 0) + l.qty);
    const lines = o.lines.map((l) => {
      const lots = lotBalances(ds, l.productId).map((x) => ({ ...x, qty: x.qty - (used.get(`${l.productId}|${x.lotNo}`) ?? 0) })).filter((x) => x.qty > 0);
      const own = tx.all('workOrders').filter((w) => w.status === 'completed' && w.allocations.some((a) => a.orderId === o.id) && w.productId === l.productId).map((w) => w.lotNo);
      const preferred = [...lots.filter((x) => own.includes(x.lotNo)), ...lots.filter((x) => !own.includes(x.lotNo))];
      let remaining = l.qty;
      const out: { productId: string; qty: number; lotNo: string }[] = [];
      for (const lot of preferred) {
        if (remaining <= 0) break;
        const take = Math.min(lot.qty, remaining);
        out.push({ productId: l.productId, qty: take, lotNo: lot.lotNo });
        used.set(`${l.productId}|${lot.lotNo}`, (used.get(`${l.productId}|${lot.lotNo}`) ?? 0) + take);
        lot.qty -= take;
        remaining -= take;
      }
      if (remaining > 0) throw new DomainError('FG_SHORTAGE', `${tx.get('products', l.productId).name} 완제품 재고가 ${remaining.toLocaleString('ko-KR')}개 부족합니다.`, { productId: l.productId, short: remaining });
      return out;
    }).flat();
    const sh = tx.insert('shipments', { code: tx.nextCode('SH'), orderId: o.id, customerId: o.customerId, lines, carrier: '', trackingNo: '', status: 'prepared', plannedDate: date(p.plannedDate ?? tx.today, '출하 예정일', { notBefore: tx.today })!, shippedAt: null, deliveredAt: null, receivedConfirmedByCustomer: false }, '출하 준비');
    tx.update('orders', o.id, { shipmentIds: [...o.shipmentIds, sh.id] });
    return { shipmentId: sh.id };
  },

  'shipment.ship': (tx, p) => {
    const sh = tx.get('shipments', str(p.shipmentId, '출하'), '출하');
    assertTransition('shipment', sh.status, 'shipped');
    const carrier = str(p.carrier, '운송사', { min: 1, max: 40 });
    const trackingNo = str(p.trackingNo, '송장번호', { min: 3, max: 40 });
    for (const l of sh.lines) {
      // fresh view per line: the previous line's ledger entry is already staged in this command
      const lot = lotBalances(tx.view(), l.productId).find((x) => x.lotNo === l.lotNo);
      if (!lot || lot.qty < l.qty) throw new DomainError('FG_SHORTAGE', `LOT ${l.lotNo} 재고가 부족합니다.`);
      tx.ledger({ itemType: 'product', itemId: l.productId, lotNo: l.lotNo, kind: 'ship', onHandDelta: -l.qty, reservedDelta: 0, unitPrice: lot.unitPrice, refType: 'shipment', refId: sh.id });
    }
    tx.update('shipments', sh.id, { status: 'shipped', carrier, trackingNo, shippedAt: tx.now }, '출하');
    const o = tx.get('orders', sh.orderId);
    tx.update('orders', o.id, { status: 'shipped', shippedAt: tx.now }, '출하 완료');
    for (const t of tx.all('tasks').filter((t) => t.refId === o.id && t.kind === 'shipping' && t.status !== 'done')) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
    const onTime = tx.today <= o.promisedDate;
    tx.event({ eventType: 'shipment.shipped', entityType: 'shipment', entityId: sh.id, correlationId: o.id, result: onTime ? '납기 내 출하' : '납기 지연 출하', kpiKey: 'on_time', kpiValue: onTime ? 1 : 0 });
    return { ok: true };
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
  if (o.status === 'shipped') tx.update('orders', o.id, { status: 'delivered', deliveredAt: tx.now }, '납품 완료');
  tx.event({ eventType: 'shipment.delivered', entityType: 'shipment', entityId: sh.id, correlationId: o.id, result: byCustomer ? '고객이 포털에서 수령 확인' : '납품 완료 처리' });
  return { ok: true };
}
