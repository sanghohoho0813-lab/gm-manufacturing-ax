import type { Tx } from '../tx';
import { assertTransition } from '@/domain/stateMachines';

/**
 * Shared work-order cancellation side effects — used by EVERY path that cancels a work order
 * (workOrder.cancel, order.cancel, full-scrap disposition) so none leaves work behind.
 */

/** Value (KRW) of material already issued to a work order — becomes a loss when it is cancelled. */
export function consumedValue(tx: Tx, workOrderId: string): number {
  return Math.round(tx.view().ledger.filter((e) => e.refId === workOrderId && e.itemType === 'material' && e.kind === 'issue').reduce((s, e) => {
    const m = tx.find('materials', e.itemId);
    return s + (-e.onHandDelta * e.unitPrice) / (m?.unit === 'kg' ? 1000 : 1);
  }, 0));
}

/** A cancelled work order leaves no pending/failed inspection or open task behind. */
export function closeOpenWork(tx: Tx, workOrderId: string, reason: string): void {
  for (const i of tx.all('inspections').filter((i) => i.workOrderId === workOrderId && (i.status === 'pending' || i.status === 'failed'))) {
    assertTransition('inspection', i.status, 'cancelled');
    tx.update('inspections', i.id, { status: 'cancelled', dispositionReason: `작업지시 취소: ${reason}` }, '검사 취소(작업지시 취소)');
  }
  for (const t of tx.all('tasks').filter((t) => t.refId === workOrderId && ['open', 'in_progress'].includes(t.status))) tx.update('tasks', t.id, { status: 'cancelled' });
}

/** Proof event for a cancelled batch, with the material loss as KPI value. */
export function cancelLossEvent(tx: Tx, workOrderId: string, reason: string): void {
  const lossKrw = consumedValue(tx, workOrderId);
  tx.event({ eventType: 'workOrder.cancelled', entityType: 'workOrder', entityId: workOrderId, why: reason, cancelled: true, result: lossKrw > 0 ? `이미 투입된 원재료 ${lossKrw.toLocaleString('ko-KR')}원 손실(품질비용에 반영)` : '예약 원재료 해제', kpiKey: lossKrw > 0 ? 'cancel_loss' : null, kpiValue: lossKrw > 0 ? lossKrw : null });
}
