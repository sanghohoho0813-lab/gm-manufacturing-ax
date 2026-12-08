import type { Role, TenantType } from '@/domain/types';

/**
 * AI SPOTS — the ONLY places where AI has a defined job in this product.
 *
 * Stage 1 (now): each spot runs a deterministic briefing engine (`src/domain/ai/briefings.ts`) over
 * the same calculated data the screen shows — rule/optimisation/statistics, no external AI call.
 * Stage 2 (after approval): the same button sends the SAME evidence bundle to a server-side LLM
 * that writes the sentences / answers follow-up questions. Numbers never come from the LLM.
 * In both stages AI never executes money, contract, production or safety decisions by itself.
 */
export type AiSpotId = 'dashboard' | 'coach' | 'planning' | 'quote' | 'quality' | 'inventory' | 'formulation' | 'reply';

export interface AiSpot {
  id: AiSpotId;
  label: string;
  screen: string;
  types: TenantType[];
  /** Roles that may run this action (checked in the shared dispatcher — DEMO adapter and LIVE server). */
  roles: Role[];
  /** Stable method/version label shown in the result and the registry. */
  method: 'RULE' | 'OPTIMIZATION' | 'STATISTICAL' | 'TEMPLATE';
  /** What the AI does at this spot (one sentence). */
  job: string;
  reads: string[];
  produces: string;
  humanDecides: string;
  /** Stage 2 plan once an LLM is connected. */
  next: string;
}

export const AI_SPOTS: AiSpot[] = [
  {
    id: 'dashboard', label: 'AI 경영 브리핑', screen: '대표 대시보드', types: ['materials_rnd', 'general_mfg'],
    roles: ['owner', 'manager'], method: 'RULE',
    job: '오늘 대표가 내려야 할 결정 3가지를 돈·납기 영향 순으로 골라 한 장으로 정리합니다.',
    reads: ['납기 위험 주문', '승인 대기 견적', '원재료 부족', '불량 손실', '수주 현황'],
    produces: '결정 3가지 + 근거 숫자 + 바로가기',
    humanDecides: '승인·반려, 일정 조정, 발주 여부',
    next: 'LLM이 같은 근거로 아침 보고 문장을 쓰고 “왜?” 질문에 답변',
  },
  {
    id: 'coach', label: 'AI 오늘의 의사결정', screen: '오늘의 AX', types: ['materials_rnd', 'general_mfg'],
    roles: ['owner', 'manager', 'sales', 'researcher', 'production', 'quality', 'purchasing'], method: 'RULE',
    job: '역할별 추천 후보를 모아 “오늘 가장 먼저 할 결정 1개”와 대안을 제시합니다.',
    reads: ['역할별 AX 추천 후보(최대 3)', '각 추천의 근거·기대 효과'],
    produces: '추천 결정 1개 + 대안 2개 + 하지 않을 때의 위험',
    humanDecides: '채택·보류·무시(사유)',
    next: 'LLM이 담당자 말투로 설명하고, 대화로 우선순위를 바꿔 볼 수 있게',
  },
  {
    id: 'planning', label: 'AI 생산 브리핑', screen: '생산계획·LOT', types: ['materials_rnd', 'general_mfg'],
    roles: ['owner', 'manager', 'production', 'sales', 'purchasing', 'quality'], method: 'OPTIMIZATION',
    job: '병목 공정, 늦어질 주문과 원인, 통합 생산·긴급 조달 기회를 생산회의용으로 정리합니다.',
    reads: ['유한 능력 스케줄', '공정 부하', '납기 위험', '통합 생산 후보', '자재 부족'],
    produces: '이번 주 생산 회의 안건 + 순서 조정 제안',
    humanDecides: '작업 순서·우선순위 변경, 고객 납기 재협의',
    next: 'LLM이 “A 주문을 당기면?” 같은 질문을 스케줄러 재계산으로 답변',
  },
  {
    id: 'quote', label: 'AI 견적 코멘트', screen: '견적 작업대', types: ['materials_rnd', 'general_mfg'],
    roles: ['owner', 'manager', 'sales'], method: 'RULE',
    job: '원가·마진·납기·거래처 이력을 보고 가격 위치를 평가하고, 고객 안내 문구 초안을 씁니다.',
    reads: ['원가 구성', '마진 기준', '예상 출하일', '거래처 주문·전환 이력'],
    produces: '내부 코멘트 + 고객 안내 문구 초안(“고객 안내”에 넣기)',
    humanDecides: '최종 단가·납기, 발송 여부',
    next: 'LLM이 거래처 성향에 맞춰 문구를 다듬고 협상 포인트 제시',
  },
  {
    id: 'quality', label: 'AI 품질 브리핑', screen: '품질검사(GM)·품질관리(누리실링)', types: ['materials_rnd', 'general_mfg'],
    roles: ['owner', 'manager', 'quality', 'production'], method: 'STATISTICAL',
    job: '불량 원인 상위 항목과 공정 조건 신호(표본 수 포함)를 묶어 이번 주 개선 과제 1개를 제안합니다.',
    reads: ['불량 파레토(30일)', '조건 구간별 불량률', '품질 손실비용', '검사 대기'],
    produces: '집중 과제 1개 + 현장 점검표',
    humanDecides: '원인 판정, 작업 표준 변경',
    next: 'LLM이 작업일지 메모까지 읽어 원인 후보를 설명(판정은 사람)',
  },
  {
    id: 'inventory', label: 'AI 구매 브리핑', screen: '원재료·재고', types: ['materials_rnd', 'general_mfg'],
    roles: ['owner', 'manager', 'purchasing', 'production'], method: 'RULE',
    job: '이번 주 발주해야 할 원재료와 금액, 오래된 재고 소진 방안을 구매 보고서로 정리합니다.',
    reads: ['재발주 계산', '생산 차단 자재', '장기·만료 임박 재고'],
    produces: '발주 목록·예상 금액 + 소진 제안',
    humanDecides: '발주 확정·공급사 선택',
    next: 'LLM이 공급사 견적 메일 초안 작성',
  },
  {
    id: 'formulation', label: 'AI 시험 우선순위', screen: '배합·원가 엔진', types: ['materials_rnd'],
    roles: ['owner', 'manager', 'researcher', 'quality'], method: 'RULE',
    job: '후보 배합을 원가·검증 상태로 줄 세워 “먼저 시험할 후보와 측정 항목”을 연구원 메모로 정리합니다(물성 예측 없음).',
    reads: ['후보별 kg당 원가', '검토 완료 시험 결과', '목표 물성·제외 조건', '규칙 위반'],
    produces: '시험 우선순위 + 측정 항목 + 주의점',
    humanDecides: '시험 계획 등록, 배합 승인',
    next: '실험 데이터가 충분히 쌓이면(200건+) ML 물성 예측 검토 — 그전에는 예측값을 만들지 않음',
  },
  {
    id: 'reply', label: 'AI 회신 초안', screen: '고객 요청 상세', types: ['materials_rnd', 'general_mfg'],
    roles: ['owner', 'manager', 'sales', 'researcher'], method: 'TEMPLATE',
    job: '고객 요청 내용과 제품·재고·일정 데이터를 보고 회신 문안을 작성해 회신 창에 넣습니다.',
    reads: ['요청 내용·품목·희망 납기', '제품 정보', '생산 가능 수량·예상 출하일'],
    produces: '회신 문안 초안(수정 후 발송)',
    humanDecides: '문안 수정·발송',
    next: 'LLM이 질문 의도를 읽어 기술 문의에 맞는 답변 초안 작성',
  },
];

export function aiSpot(id: AiSpotId): AiSpot {
  return AI_SPOTS.find((s) => s.id === id)!;
}
