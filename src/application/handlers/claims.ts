import { DomainError } from '@/domain/money';
import { assertTransition } from '@/domain/stateMachines';
import { addDays } from '@/domain/calendar';
import { CLAIM_CAUSES, CLAIM_CAUSE_LABEL, CLAIM_REASONS, CLAIM_REASON_LABEL, CLAIM_REMEDIES, CLAIM_REMEDY_LABEL, claimDeadline, claimableQty, heldLotStock, lotUnitCost } from '@/domain/claims';
import { CONSENT_METHODS } from '@/domain/shipping';
import type { Claim } from '@/domain/types';
import type { Tx } from '../tx';
import { bool, date, int, obj, oneOf, str } from '../validate';
import type { Handler } from './sales';

/**
 * Quality claims & returns (B-03, round 6).
 * open → investigating (optionally holding the rest of the LOT) → closed (returned goods restocked or scrapped;
 * free replacement / credit / nothing). A customer files from the portal; staff can record one the customer
 * reported by phone or e-mail (who said it, how).
 */
function closeClaimTasks(tx: Tx, claimId: string) {
  for (const t of tx.all('tasks').filter((t) => t.refType === 'claim' && t.refId === claimId && ['open', 'in_progress'].includes(t.status))) tx.update('tasks', t.id, { status: 'done', completedAt: tx.now });
}

function mine(tx: Tx, c: Claim) {
  if (tx.actor.role === 'customer' && tx.actor.customerId !== c.customerId) throw new DomainError('FORBIDDEN', '다른 거래처의 클레임입니다.');
}

export const claimHandlers: Record<string, Handler> = {
  'claim.create': (tx, p) => {
    const sh = tx.get('shipments', str(p.shipmentId, '출하'), '출하');
    const customer = tx.actor.role === 'customer';
    if (customer && tx.actor.customerId !== sh.customerId) throw new DomainError('FORBIDDEN', '다른 거래처의 출하입니다.');
    let reportSource: Claim['reportSource'] = null;
    if (!customer) {
      const c = obj(p.source, '클레임을 알린 고객');
      reportSource = { method: oneOf(c.method, '전달 방법', CONSENT_METHODS), contact: str(c.contact, '알린 고객 담당자', { min: 1, max: 40 }), recordedBy: tx.actor.name, recordedAt: tx.now };
    }
    if (!['shipped', 'delivered'].includes(sh.status)) throw new DomainError('INVALID_STATE', '출하된 제품에만 품질 문의·반품을 접수할 수 있습니다.');
    const productId = str(p.productId, '제품');
    const lotNo = str(p.lotNo, 'LOT', { min: 1, max: 60 });
    if (!sh.lines.some((l) => l.productId === productId && l.lotNo === lotNo)) throw new DomainError('INVALID_INPUT', '이 출하에 없는 제품·LOT입니다.');
    const deadline = claimDeadline(tx.view(), sh.id);
    if (deadline && deadline < tx.today) throw new DomainError('CLAIM_EXPIRED', `출하 후 1년이 지나 온라인 접수 기간이 끝났습니다(${deadline}까지). 영업 담당자에게 문의해 주세요.`);
    const max = claimableQty(tx.view(), sh.id, productId, lotNo);
    if (max <= 0) throw new DomainError('CLAIM_QTY', '이 LOT은 받은 수량만큼 이미 접수되어 있습니다.');
    const qty = int(p.qty, '수량', { min: 1, max });
    const reason = oneOf(p.reason, '문제 유형', CLAIM_REASONS);
    const description = str(p.description, '증상 설명', { min: 5, max: 1000 });
    const c = tx.insert('claims', {
      code: tx.nextCode('CLM'),
      customerId: sh.customerId,
      orderId: sh.orderId,
      shipmentId: sh.id,
      productId,
      lotNo,
      qty,
      reason,
      description,
      reportSource,
      status: 'open',
      lotHold: false,
      returnedQty: 0,
      returnedAt: null,
      handlerId: null,
      startedAt: null,
      closedAt: null,
      cause: null,
      finding: '',
      customerMessage: '',
      restockQty: 0,
      scrapQty: 0,
      remedy: null,
      creditAmount: 0,
      replacementOrderId: null,
      lotAction: null,
      cost: null,
    }, '품질 클레임 접수');
    const product = tx.find('products', productId)?.name ?? '제품';
    tx.insert('tasks', { title: `품질 클레임 조사: ${c.code} — ${product} LOT ${lotNo} (${CLAIM_REASON_LABEL[reason]})`, kind: 'quality', assigneeRole: 'quality', assigneeId: null, refType: 'claim', refId: c.id, dueAt: null, status: 'open', completedAt: null });
    tx.event({ eventType: 'claim.created', entityType: 'claim', entityId: c.id, correlationId: sh.orderId, result: `${CLAIM_REASON_LABEL[reason]} ${qty.toLocaleString('ko-KR')}개${reportSource ? ` · 고객 ${reportSource.contact} 전달, ${tx.actor.name} 기록` : ''}` });
    return { claimId: c.id, code: c.code };
  },

  'claim.cancel': (tx, p) => {
    const c = tx.get('claims', str(p.claimId, '클레임'), '클레임');
    mine(tx, c);
    assertTransition('claim', c.status, 'cancelled');
    tx.update('claims', c.id, { status: 'cancelled', closedAt: tx.now, customerMessage: str(p.reason, '취소 사유', { optional: true, max: 300 }) || c.customerMessage }, '클레임 취소');
    closeClaimTasks(tx, c.id);
    tx.event({ eventType: 'claim.cancelled', entityType: 'claim', entityId: c.id });
    return { ok: true };
  },

  'claim.start': (tx, p) => {
    const c = tx.get('claims', str(p.claimId, '클레임'), '클레임');
    assertTransition('claim', c.status, 'investigating');
    const lotHold = bool(p.lotHold);
    tx.update('claims', c.id, { status: 'investigating', startedAt: tx.now, handlerId: tx.actor.userId, lotHold }, lotHold ? '조사 시작 · LOT 출하 보류' : '조사 시작');
    const prepared = tx.all('shipments').filter((s) => s.status === 'prepared' && s.lines.some((l) => l.productId === c.productId && l.lotNo === c.lotNo)).map((s) => s.code);
    tx.event({ eventType: 'claim.started', entityType: 'claim', entityId: c.id, result: lotHold ? `LOT ${c.lotNo} 출하 보류` : '조사 시작' });
    return { ok: true, preparedOnLot: lotHold ? prepared : [] };
  },

  'claim.setHold': (tx, p) => {
    const c = tx.get('claims', str(p.claimId, '클레임'), '클레임');
    if (c.status !== 'investigating') throw new DomainError('INVALID_STATE', '조사 중인 클레임만 LOT 보류를 바꿀 수 있습니다.');
    const lotHold = bool(p.lotHold);
    tx.update('claims', c.id, { lotHold }, lotHold ? 'LOT 출하 보류' : 'LOT 출하 보류 해제');
    tx.event({ eventType: 'claim.hold', entityType: 'claim', entityId: c.id, result: lotHold ? `LOT ${c.lotNo} 출하 보류` : `LOT ${c.lotNo} 보류 해제` });
    return { ok: true };
  },

  'claim.receiveReturn': (tx, p) => {
    const c = tx.get('claims', str(p.claimId, '클레임'), '클레임');
    if (c.status !== 'investigating') throw new DomainError('INVALID_STATE', '조사를 시작한 뒤 반품 입고를 기록해 주세요.');
    const left = c.qty - c.returnedQty;
    if (left <= 0) throw new DomainError('CLAIM_QTY', '클레임 수량만큼 이미 반품을 받았습니다.');
    const qty = int(p.qty, '반품 받은 수량', { min: 1, max: left });
    // kept apart (not sellable stock) until the decision at close: restock or scrap
    tx.update('claims', c.id, { returnedQty: c.returnedQty + qty, returnedAt: tx.now }, `반품 ${qty.toLocaleString('ko-KR')}개 입고(품질 보류)`);
    tx.event({ eventType: 'claim.returned', entityType: 'claim', entityId: c.id, result: `반품 ${qty.toLocaleString('ko-KR')}개 입고 — 판정 전 판매 재고 제외` });
    return { ok: true };
  },

  'claim.close': (tx, p) => {
    const c = tx.get('claims', str(p.claimId, '클레임'), '클레임');
    assertTransition('claim', c.status, 'closed');
    const cause = oneOf(p.cause, '원인', CLAIM_CAUSES);
    const finding = str(p.finding, '조사 내용', { min: 5, max: 1000 });
    const customerMessage = str(p.customerMessage, '고객 안내', { min: 5, max: 500 });
    const restockQty = int(p.restockQty ?? 0, '재입고 수량', { min: 0, max: c.returnedQty });
    const scrapQty = int(p.scrapQty ?? 0, '폐기 수량', { min: 0, max: c.returnedQty });
    if (restockQty + scrapQty !== c.returnedQty) throw new DomainError('CLAIM_QTY', `반품 받은 ${c.returnedQty.toLocaleString('ko-KR')}개를 재입고와 폐기로 모두 나눠 주세요.`);
    // goods judged defective never go back into sellable stock
    if (restockQty > 0 && (cause === 'process' || cause === 'material')) throw new DomainError('CLAIM_RESTOCK', `원인이 '${CLAIM_CAUSE_LABEL[cause]}'이면 반품 제품을 재입고할 수 없습니다(폐기).`);
    const remedy = oneOf(p.remedy, '고객 조치', CLAIM_REMEDIES);
    const o = tx.get('orders', c.orderId, '주문');
    const unitPrice = Math.max(0, ...o.lines.filter((l) => l.productId === c.productId).map((l) => l.unitPrice));
    let creditAmount = 0;
    if (remedy === 'credit') {
      const cap = unitPrice * c.qty;
      if (cap <= 0) throw new DomainError('CLAIM_CREDIT', '이 주문에는 공제할 대금이 없습니다.');
      creditAmount = int(p.creditAmount, '공제 금액', { min: 1, max: cap });
    }
    const unitCost = lotUnitCost(tx.view(), c.productId, c.lotNo);
    let lotAction: Claim['lotAction'] = null;
    let lotScrap = 0;
    if (c.lotHold) {
      lotAction = oneOf(p.lotAction, '보류 LOT 처리', ['release', 'scrap'] as const);
      if (lotAction === 'scrap') {
        const picked = tx.all('shipments').filter((s) => s.status === 'prepared' && s.lines.some((l) => l.productId === c.productId && l.lotNo === c.lotNo));
        if (picked.length) throw new DomainError('LOT_PICKED', `출하 준비된 ${picked.map((s) => s.code).join(', ')}에 이 LOT이 들어 있습니다. 출하 준비를 먼저 되돌려 주세요.`);
        const left = heldLotStock(tx.view(), c.productId, c.lotNo);
        if (left > 0) {
          tx.ledger({ itemType: 'product', itemId: c.productId, lotNo: c.lotNo, kind: 'scrap', onHandDelta: -left, reservedDelta: 0, unitPrice: unitCost, refType: 'claim', refId: c.id, note: `클레임 ${c.code}: 보류 LOT 잔량 폐기` });
          lotScrap = left * unitCost;
        }
      }
    }
    if (restockQty > 0) tx.ledger({ itemType: 'product', itemId: c.productId, lotNo: c.lotNo, kind: 'adjust', onHandDelta: restockQty, reservedDelta: 0, unitPrice: unitCost, refType: 'claim', refId: c.id, note: `클레임 ${c.code}: 반품 재입고(이상 없음 판정)` });
    let replacementOrderId: string | null = null;
    if (remedy === 'replace') {
      const order = tx.insert('orders', {
        code: tx.nextCode('SO'),
        customerId: c.customerId,
        quoteId: null,
        requestId: null,
        lines: [{ productId: c.productId, qty: c.qty, unitPrice: 0, unitCostSnapshot: unitCost, costDetailSnapshot: null }],
        promisedDate: date(p.replaceDate, '대체품 납기', { optional: true, notBefore: tx.today }) || addDays(tx.today, 7),
        status: 'placed',
        workOrderIds: [],
        shipmentIds: [],
        placedAt: tx.now,
        confirmedAt: null,
        shippedAt: null,
        deliveredAt: null,
        closedAt: null,
        cancelReason: null,
        isReorder: false,
        replacementOf: c.id,
      }, `클레임 ${c.code} 대체품 주문`);
      replacementOrderId = order.id;
      tx.insert('tasks', { title: `대체품 주문 확정: ${order.code} (클레임 ${c.code}, 무상)`, kind: 'order', assigneeRole: 'sales', assigneeId: null, refType: 'order', refId: order.id, dueAt: null, status: 'open', completedAt: null });
    }
    const cost = { credit: creditAmount, returnScrap: scrapQty * unitCost, lotScrap };
    tx.update('claims', c.id, { status: 'closed', closedAt: tx.now, cause, finding, customerMessage, restockQty, scrapQty, remedy, creditAmount, replacementOrderId, lotAction, lotHold: false, cost }, '클레임 처리 완료');
    closeClaimTasks(tx, c.id);
    tx.event({ eventType: 'claim.closed', entityType: 'claim', entityId: c.id, correlationId: c.orderId, result: `${CLAIM_CAUSE_LABEL[cause]} · ${CLAIM_REMEDY_LABEL[remedy]}${lotAction === 'scrap' ? ' · 보류 LOT 폐기' : lotAction === 'release' ? ' · 보류 해제' : ''}` });
    return { ok: true, replacementOrderId };
  },
};
