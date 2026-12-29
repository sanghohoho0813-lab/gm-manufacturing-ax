import { DomainError } from './money';

/**
 * State machines — the ONLY place that defines which status transitions are legal.
 * Commands call `assertTransition` before changing a status; skipping states is rejected.
 * See docs/STATE_MACHINE.md (generated from the same table).
 */

export const TRANSITIONS = {
  request: {
    submitted: ['received', 'rejected', 'cancelled'],
    received: ['in_progress', 'answered', 'rejected', 'cancelled'],
    in_progress: ['answered', 'rejected', 'closed'],
    answered: ['closed', 'in_progress'],
    closed: [],
    rejected: [],
    cancelled: [],
  },
  quote: {
    draft: ['pending_approval', 'approved', 'cancelled'],
    pending_approval: ['approved', 'draft', 'cancelled'],
    approved: ['sent', 'draft', 'cancelled'],
    sent: ['accepted', 'declined', 'expired', 'superseded', 'cancelled'],
    accepted: [],
    declined: ['superseded'],
    expired: ['superseded'],
    superseded: [],
    cancelled: [],
  },
  order: {
    placed: ['confirmed', 'cancelled'],
    confirmed: ['in_production', 'cancelled'],
    in_production: ['ready_to_ship', 'partially_shipped', 'cancelled'],
    ready_to_ship: ['shipped', 'partially_shipped', 'in_production'],
    partially_shipped: ['shipped'],
    shipped: ['delivered'],
    delivered: ['closed'],
    closed: [],
    cancelled: [],
  },
  workOrder: {
    planned: ['released', 'cancelled'],
    released: ['in_progress', 'cancelled'],
    in_progress: ['qc_hold', 'completed', 'cancelled'],
    qc_hold: ['in_progress', 'completed', 'cancelled'],
    completed: [],
    cancelled: [],
  },
  inspection: {
    pending: ['passed', 'failed', 'cancelled'],
    passed: [],
    failed: ['dispositioned', 'cancelled'],
    dispositioned: [],
    cancelled: [],
  },
  shipment: {
    prepared: ['shipped', 'cancelled'],
    shipped: ['delivered'],
    delivered: [],
    cancelled: [],
  },
  claim: {
    open: ['investigating', 'cancelled'],
    investigating: ['closed'],
    closed: [],
    cancelled: [],
  },
  sample: {
    requested: ['preparing', 'cancelled'],
    preparing: ['shipped', 'cancelled'],
    shipped: ['feedback_received'],
    feedback_received: [],
    cancelled: [],
  },
  purchase: {
    draft: ['ordered', 'cancelled'],
    ordered: ['received', 'cancelled'],
    received: [],
    cancelled: [],
  },
  formulation: {
    draft: ['testing', 'rejected'],
    testing: ['approved', 'rejected', 'draft'],
    approved: ['retired'],
    rejected: [],
    retired: [],
  },
  experiment: {
    planned: ['result_entered', 'cancelled'],
    result_entered: ['reviewed', 'planned'],
    reviewed: [],
    cancelled: [],
  },
  project: {
    intake: ['design', 'dropped'],
    design: ['testing', 'dropped'],
    testing: ['design', 'approved', 'dropped'],
    approved: ['transferred', 'testing'],
    transferred: [],
    dropped: [],
  },
  task: {
    open: ['in_progress', 'done', 'cancelled'],
    in_progress: ['done', 'cancelled', 'open'],
    done: [],
    cancelled: [],
  },
  recommendation: {
    exposed: ['adopted', 'dismissed', 'deferred'],
    deferred: ['exposed', 'adopted', 'dismissed'],
    adopted: ['executed', 'dismissed'],
    executed: ['result_recorded'],
    result_recorded: [],
    dismissed: [],
  },
} as const;

export type MachineName = keyof typeof TRANSITIONS;

export function canTransition(machine: MachineName, from: string, to: string): boolean {
  const table = TRANSITIONS[machine] as Record<string, readonly string[]>;
  return (table[from] ?? []).includes(to);
}

export function assertTransition(machine: MachineName, from: string, to: string): void {
  if (!canTransition(machine, from, to)) {
    throw new DomainError('INVALID_TRANSITION', `현재 상태(${statusLabel(machine, from)})에서는 '${statusLabel(machine, to)}'(으)로 바꿀 수 없습니다.`, { machine, from, to });
  }
}

export const STATUS_LABELS: Record<MachineName, Record<string, string>> = {
  request: { submitted: '접수 대기', received: '접수', in_progress: '처리 중', answered: '회신 완료', closed: '종결', rejected: '반려', cancelled: '취소' },
  quote: { draft: '작성 중', pending_approval: '대표 승인 대기', approved: '승인됨', sent: '고객 발송', accepted: '수락(발주)', declined: '거절', expired: '유효기간 만료', superseded: '개정됨', cancelled: '취소' },
  order: { placed: '발주 접수', confirmed: '주문 확정', in_production: '생산 중', ready_to_ship: '출하 대기', partially_shipped: '부분 출하', shipped: '출하 완료', delivered: '납품 완료', closed: '마감', cancelled: '취소' },
  workOrder: { planned: '계획', released: '작업지시(자재 확보)', in_progress: '진행 중', qc_hold: '품질 보류', completed: '완료', cancelled: '취소' },
  inspection: { pending: '검사 대기', passed: '합격', failed: '불합격', dispositioned: '처리 완료', cancelled: '취소(작업지시 취소)' },
  shipment: { prepared: '출하 준비', shipped: '배송 중', delivered: '배송 완료', cancelled: '취소' },
  claim: { open: '접수', investigating: '조사 중', closed: '처리 완료', cancelled: '취소' },
  sample: { requested: '요청 접수', preparing: '샘플 준비', shipped: '샘플 발송', feedback_received: '평가 회신', cancelled: '취소' },
  purchase: { draft: '발주 초안', ordered: '발주 완료', received: '입고 완료', cancelled: '취소' },
  formulation: { draft: '초안', testing: '시험 중', approved: '승인(양산 가능)', rejected: '반려', retired: '사용 중지' },
  experiment: { planned: '계획', result_entered: '결과 입력(검토 대기)', reviewed: '검토 완료', cancelled: '취소' },
  project: { intake: '접수', design: '배합 설계', testing: '시험·검증', approved: '승인', transferred: '양산 이관', dropped: '중단' },
  task: { open: '대기', in_progress: '진행 중', done: '완료', cancelled: '취소' },
  recommendation: { exposed: '추천됨', deferred: '보류', adopted: '채택', executed: '실행됨', result_recorded: '결과 확인', dismissed: '무시' },
};

export function statusLabel(machine: MachineName, status: string): string {
  return STATUS_LABELS[machine]?.[status] ?? status;
}
