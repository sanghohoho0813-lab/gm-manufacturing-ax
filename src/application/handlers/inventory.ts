import { heldLots } from '@/domain/claims';
import { DomainError, ceilTo } from '@/domain/money';
import { assertTransition } from '@/domain/stateMachines';
import { addWorkDays } from '@/domain/calendar';
import { lotBalances } from '@/domain/engines/inventory';
import type { Tx } from '../tx';
import { date, int, oneOf, str } from '../validate';
import type { Handler } from './sales';

function linkRecommendation(tx: Tx, recommendationId: unknown, actionRef: { type: string; id: string }) {
  if (typeof recommendationId !== 'string' || !recommendationId) return null;
  const rec = tx.find('recommendations', recommendationId);
  if (!rec) return null;
  // linking adopts the recommendation — same rule as recommendation.adopt (own role, or owner/manager)
  if (rec.role !== tx.actor.role && !['owner', 'manager'].includes(tx.actor.role)) throw new DomainError('FORBIDDEN', '다른 역할에 배정된 추천은 채택할 수 없습니다.');
  if (rec.status === 'exposed' || rec.status === 'deferred') {
    tx.update('recommendations', rec.id, { status: 'adopted', adoptedAt: tx.now, actionRef }, 'AX 추천 채택');
    tx.event({ eventType: 'recommendation.adopted', entityType: 'recommendation', entityId: rec.id, recommendationId: rec.id, decision: rec.title, decisionMethod: rec.method, why: rec.reason });
  }
  return rec.id;
}

export const inventoryHandlers: Record<string, Handler> = {
  'purchase.create': (tx, p) => {
    const m = tx.get('materials', str(p.materialId, '원재료'), '원재료');
    const qty = ceilTo(int(p.qty, '발주 수량', { min: 1, max: 1_000_000_000 }), m.orderMultiple);
    const unitPrice = p.unitPrice !== undefined && p.unitPrice !== '' ? int(p.unitPrice, '단가', { min: 1, max: 100_000_000 }) : m.price;
    const po = tx.insert('purchaseOrders', {
      code: tx.nextCode('PO'),
      materialId: m.id,
      qty,
      unitPrice,
      supplier: str(p.supplier ?? m.supplier, '공급사', { max: 60 }),
      status: 'draft',
      expectedDate: date(p.expectedDate ?? addWorkDays(tx.today, m.leadTimeDays, tx.ds.settings.workDays), '입고 예정일', { notBefore: tx.today })!,
      recommendationId: typeof p.recommendationId === 'string' ? p.recommendationId : null,
      orderedAt: null,
      receivedAt: null,
      receivedLotNo: null,
    }, '발주 초안');
    linkRecommendation(tx, p.recommendationId, { type: 'purchaseOrder', id: po.id });
    return { purchaseOrderId: po.id, code: po.code };
  },

  'purchase.order': (tx, p) => {
    const po = tx.get('purchaseOrders', str(p.purchaseOrderId, '발주'), '발주');
    assertTransition('purchase', po.status, 'ordered');
    tx.update('purchaseOrders', po.id, { status: 'ordered', orderedAt: tx.now }, '발주 확정');
    tx.event({ eventType: 'purchase.ordered', entityType: 'purchaseOrder', entityId: po.id, recommendationId: po.recommendationId, result: `${tx.get('materials', po.materialId).name} 발주` });
    return { ok: true };
  },

  'purchase.receive': (tx, p) => {
    const po = tx.get('purchaseOrders', str(p.purchaseOrderId, '발주'), '발주');
    assertTransition('purchase', po.status, 'received');
    const m = tx.get('materials', po.materialId);
    const qty = int(p.receivedQty ?? po.qty, '입고 수량', { min: 1, max: po.qty * 2 });
    const unitPrice = p.unitPrice !== undefined && p.unitPrice !== '' ? int(p.unitPrice, '입고 단가', { min: 1, max: 100_000_000 }) : po.unitPrice;
    const lotNo = str(p.lotNo, 'LOT 번호', { optional: true, max: 40 }) || `${m.code}-${tx.today.slice(2).replace(/-/g, '')}-${po.code.slice(-3)}`;
    if (tx.view().ledger.some((e) => e.itemId === m.id && e.lotNo === lotNo && e.kind === 'receipt')) throw new DomainError('DUPLICATE', '이미 입고된 LOT 번호입니다.');
    tx.ledger({ itemType: 'material', itemId: m.id, lotNo, kind: 'receipt', onHandDelta: qty, reservedDelta: 0, unitPrice, refType: 'purchaseOrder', refId: po.id });
    tx.update('purchaseOrders', po.id, { status: 'received', receivedAt: tx.now, receivedLotNo: lotNo }, '입고 완료');
    if (unitPrice !== m.price) {
      tx.insert('priceChanges', { materialId: m.id, previousPrice: m.price, newPrice: unitPrice, effectiveDate: tx.today, reason: `입고 단가 반영 (${po.code})` });
      tx.update('materials', m.id, { price: unitPrice }, '구매 단가 갱신');
      tx.event({ eventType: 'material.priceChanged', entityType: 'material', entityId: m.id, result: `${m.price.toLocaleString('ko-KR')} → ${unitPrice.toLocaleString('ko-KR')}원` });
    }
    tx.event({ eventType: 'purchase.received', entityType: 'purchaseOrder', entityId: po.id, recommendationId: po.recommendationId, result: `${m.name} ${qty.toLocaleString('ko-KR')} 입고 (LOT ${lotNo})` });
    return { ok: true, lotNo };
  },

  'purchase.cancel': (tx, p) => {
    const po = tx.get('purchaseOrders', str(p.purchaseOrderId, '발주'), '발주');
    assertTransition('purchase', po.status, 'cancelled');
    tx.update('purchaseOrders', po.id, { status: 'cancelled' }, '발주 취소');
    return { ok: true };
  },

  'material.updatePrice': (tx, p) => {
    const m = tx.get('materials', str(p.materialId, '원재료'), '원재료');
    const newPrice = int(p.newPrice, '새 단가', { min: 1, max: 100_000_000 });
    if (newPrice === m.price) throw new DomainError('NO_CHANGE', '현재 단가와 같습니다.');
    tx.insert('priceChanges', { materialId: m.id, previousPrice: m.price, newPrice, effectiveDate: date(p.effectiveDate ?? tx.today, '적용일')!, reason: str(p.reason, '변경 사유', { min: 2, max: 200 }) });
    tx.update('materials', m.id, { price: newPrice }, '단가 변경');
    tx.event({ eventType: 'material.priceChanged', entityType: 'material', entityId: m.id, result: `${m.price.toLocaleString('ko-KR')} → ${newPrice.toLocaleString('ko-KR')}원` });
    return { ok: true };
  },

  'inventory.adjust': (tx, p) => {
    const itemType = oneOf(p.itemType ?? 'material', '품목 구분', ['material', 'product'] as const);
    const itemId = str(p.itemId, '품목');
    if (itemType === 'material') tx.get('materials', itemId, '원재료');
    else tx.get('products', itemId, '제품');
    const delta = int(p.delta, '조정 수량', { min: -1_000_000_000, max: 1_000_000_000 });
    if (delta === 0) throw new DomainError('NO_CHANGE', '조정 수량이 0입니다.');
    const lotNo = str(p.lotNo, 'LOT', { min: 1, max: 40 });
    // 2nd red team P2: stock on quality hold is not moved or written off outside the claim that holds it
    if (itemType === 'product' && heldLots(tx.view(), itemId).has(lotNo)) throw new DomainError('LOT_ON_HOLD', `LOT ${lotNo}은(는) 클레임 조사로 보류 중입니다. 클레임을 마감하면서 해제·폐기해 주세요.`);
    if (delta < 0) {
      const lot = lotBalances(tx.view(), itemId).find((l) => l.lotNo === lotNo);
      if (!lot || lot.qty + delta < 0) throw new DomainError('NEGATIVE_STOCK', '조정 후 재고가 음수가 됩니다.');
    }
    const price = itemType === 'material' ? tx.get('materials', itemId).price : 0;
    tx.ledger({ itemType, itemId, lotNo, kind: 'adjust', onHandDelta: delta, reservedDelta: 0, unitPrice: price, refType: 'adjust', refId: tx.cmd.commandId, note: str(p.reason, '조정 사유', { min: 2, max: 200 }) });
    tx.event({ eventType: 'inventory.adjusted', entityType: itemType === 'material' ? 'material' : 'product', entityId: itemId, why: String(p.reason) });
    return { ok: true };
  },

  'inventory.scrap': (tx, p) => {
    const m = tx.get('materials', str(p.materialId, '원재료'), '원재료');
    const lotNo = str(p.lotNo, 'LOT', { min: 1, max: 40 });
    const lot = lotBalances(tx.view(), m.id).find((l) => l.lotNo === lotNo);
    if (!lot) throw new DomainError('NOT_FOUND', '해당 LOT 재고가 없습니다.');
    const qty = int(p.qty ?? lot.qty, '폐기 수량', { min: 1, max: lot.qty });
    tx.ledger({ itemType: 'material', itemId: m.id, lotNo, kind: 'scrap', onHandDelta: -qty, reservedDelta: 0, unitPrice: lot.unitPrice, refType: 'scrap', refId: tx.cmd.commandId, note: str(p.reason, '폐기 사유', { min: 2, max: 200 }) });
    tx.event({ eventType: 'inventory.scrapped', entityType: 'material', entityId: m.id, why: String(p.reason), kpiKey: 'stock_loss', kpiValue: Math.round((qty * lot.unitPrice) / (m.unit === 'kg' ? 1000 : 1)) });
    return { ok: true };
  },

  'material.create': (tx, p) => {
    const code = str(p.code, '원재료 코드', { min: 1, max: 20 });
    if (tx.all('materials').some((m) => m.code === code)) throw new DomainError('DUPLICATE', '같은 코드의 원재료가 있습니다.');
    const m = tx.insert('materials', {
      code,
      name: str(p.name, '원재료명', { min: 1, max: 60 }),
      category: oneOf(p.category ?? 'additive', '분류', ['polymer', 'plasticizer', 'filler_reinforcing', 'filler_extending', 'filler_thermal', 'crosslinker', 'catalyst', 'adhesion_promoter', 'pigment', 'additive', 'packaging'] as const),
      unit: oneOf(p.unit ?? 'kg', '단위', ['kg', 'ea'] as const),
      price: int(p.price, '단가', { min: 0, max: 100_000_000 }),
      safetyStock: int(p.safetyStock ?? 0, '안전재고', { min: 0, max: 1_000_000_000 }),
      leadTimeDays: int(p.leadTimeDays ?? 7, '리드타임', { min: 0, max: 365 }),
      orderMultiple: int(p.orderMultiple ?? 1, '발주 단위', { min: 1, max: 1_000_000_000 }),
      supplier: str(p.supplier, '공급사', { optional: true, max: 60 }),
      approvedForFormulation: false,
      substitutionGroup: null,
      tags: [],
      shelfLifeDays: null,
      datasheet: {},
    }, '원재료 등록');
    return { materialId: m.id };
  },
};
