import type { AppMode, EvidenceStatus, ProofEvent, RecordSource } from './types';

/**
 * Evidence classifier — ONE module used by performance screens, readiness, reports and exports.
 * A missing tag is never treated as live evidence (→ UNKNOWN).
 */

export function classifyEvidence(input: { source?: RecordSource | null; cancelled?: boolean; verified?: boolean }): EvidenceStatus {
  if (input.cancelled) return 'CANCELLED';
  switch (input.source) {
    case 'demo_seed':
    case 'demo_action':
      return 'DEMO';
    case 'test':
      return 'TEST';
    case 'practice':
      return 'PRACTICE';
    case 'migrated':
      return 'MIGRATED';
    case 'live':
      return input.verified ? 'LIVE_VERIFIED' : 'LIVE_RECORDED';
    default:
      return 'UNKNOWN';
  }
}

export const EVIDENCE_LABEL: Record<EvidenceStatus, string> = {
  DEMO: '시연 데이터',
  TEST: '테스트',
  PRACTICE: '연습 입력',
  MIGRATED: '이관 자료',
  CANCELLED: '취소·정정됨',
  LIVE_RECORDED: '실운영 기록(검증 전)',
  LIVE_VERIFIED: '실운영 검증 완료',
  UNKNOWN: '출처 미확인',
};

/** Which records may feed performance KPIs in a mode. DEMO tenants compute on demo data but label it. */
export function kpiEligibleSources(mode: AppMode): RecordSource[] {
  return mode === 'DEMO' ? ['demo_seed', 'demo_action'] : ['live'];
}

export function isOperatingEvidence(status: EvidenceStatus): boolean {
  return status === 'LIVE_RECORDED' || status === 'LIVE_VERIFIED';
}

export function sourceForMode(mode: AppMode): RecordSource {
  return mode === 'DEMO' ? 'demo_action' : 'live';
}

export interface EvidenceSummary {
  total: number;
  byStatus: Record<EvidenceStatus, number>;
  byType: Record<string, number>;
  operating: number;
}

export function summarizeEvidence(events: ProofEvent[]): EvidenceSummary {
  const byStatus = { DEMO: 0, TEST: 0, PRACTICE: 0, MIGRATED: 0, CANCELLED: 0, LIVE_RECORDED: 0, LIVE_VERIFIED: 0, UNKNOWN: 0 } as Record<EvidenceStatus, number>;
  const byType: Record<string, number> = {};
  for (const e of events) {
    const status = classifyEvidence({ source: e.source, cancelled: e.cancelled, verified: !!e.verifiedAt });
    byStatus[status]++;
    byType[e.eventType] = (byType[e.eventType] ?? 0) + 1;
  }
  return { total: events.length, byStatus, byType, operating: byStatus.LIVE_RECORDED + byStatus.LIVE_VERIFIED };
}

export const PROOF_EVENT_LABEL: Record<string, string> = {
  'import.completed': '데이터 가져오기',
  'settings.processUpdated': '공정 설정 변경',
  'product.priceUpdated': '기준 판매가 변경',
  'master.productRegistered': '제품·기준 BOM 등록',
  'baseline.locked': '도입 전 기준값 확정',
  'request.submitted': '고객 요청 접수',
  'request.received': '요청 담당자 접수',
  'request.answered': '고객 회신',
  'quote.created': '견적 작성(원가·납기 분석)',
  'quote.approved': '견적 승인',
  'quote.sent': '견적 발송',
  'quote.accepted': '견적 수락 → 주문',
  'quote.declined': '견적 거절',
  'order.confirmed': '주문 확정',
  'order.cancelled': '주문 취소',
  'workOrder.created': '작업지시 생성',
  'workOrder.released': '자재 확보·작업 시작',
  'workOrder.stepRecorded': '공정 실적 기록',
  'workOrder.completed': '생산 완료',
  'inspection.passed': '품질검사 합격',
  'inspection.failed': '품질검사 불합격',
  'inspection.dispositioned': '불량 처리(재작업/폐기)',
  'shipment.shipped': '출하',
  'shipment.delivered': '납품 완료',
  'order.closed': '주문 마감(실제원가 확정)',
  'purchase.ordered': '원재료 발주',
  'purchase.received': '원재료 입고',
  'material.priceChanged': '원재료 단가 변경',
  'project.created': '개발 과제 생성',
  'formulation.drafted': '배합 후보 등록',
  'experiment.planned': '시험 계획',
  'experiment.resultEntered': '시험 결과 입력',
  'experiment.reviewed': '시험 결과 검토',
  'formulation.approved': '배합 승인(양산 가능)',
  'formulation.rejected': '배합 반려',
  'project.transferred': '양산 이관',
  'sample.shipped': '샘플 발송',
  'sample.feedback': '샘플 평가 회신',
  'claim.created': '품질 클레임 접수',
  'claim.started': '클레임 조사 시작',
  'claim.hold': '클레임 LOT 출하 보류 변경',
  'claim.returned': '클레임 반품 입고',
  'claim.closed': '클레임 처리 완료',
  'claim.cancelled': '클레임 취소',
  'request.fileAttached': '요청 파일 첨부',
  'request.fileRemoved': '요청 파일 삭제',
  'recommendation.adopted': 'AX 추천 채택',
  'recommendation.executed': 'AX 추천 실행 확인',
  'recommendation.result': 'AX 추천 결과 확인',
  'recommendation.dismissed': 'AX 추천 무시(사유 기록)',
};
