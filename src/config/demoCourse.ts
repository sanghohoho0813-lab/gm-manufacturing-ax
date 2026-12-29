/**
 * 3~5 minute consultant demo course (Presentation mode). Each step navigates to a REAL route of the
 * product — no slides. `talk` is the suggested talk track for the consultant.
 */
/**
 * B-10: one hands-on action a step can offer ("해 보기") — press a real button of the screen (e.g. an AI button,
 * which runs the same rule engine as everywhere else) or switch the view mode. The course puts the view back
 * as it was when it ends.
 */
export type CourseTry =
  | { kind: 'click'; target: string; label: string; note: string; role: string }
  | { kind: 'view'; view: 'simple' | 'standard'; label: string; note: string };

export interface CourseStep {
  path: string;
  title: string;
  talk: string;
  show: string[];
  seconds: number;
  try?: CourseTry;
}

const AI_NOTE = '규칙 기반 계산 — 숫자는 엔진 값 그대로, 외부 AI 호출 없음';

export const COURSES: Record<string, CourseStep[]> = {
  sme: [
    { path: '/sme/ax', title: '대표 대시보드 — 오늘 판단할 것', talk: '아침에 엑셀·전화로 확인하던 주문·재고·납기·마진이 한 화면에 모입니다. 숫자를 누르면 실제 목록으로 들어갑니다.', show: ['오늘 처리할 업무 3가지', '이익률 낮은 제품·원재료 가격 영향', '납기 위험·재고 부족'], seconds: 35 , try: { kind: 'click', target: 'ai-dashboard', label: 'AI 경영 브리핑 열어 보기', note: AI_NOTE, role: '대표·관리자' } },
    { path: '/sme/portal/request/quote', title: '거래처가 포털에서 견적 요청', talk: '거래처는 전화 대신 제품·수량·납기를 입력합니다. 직원이 다시 옮겨 적을 필요가 없습니다.', show: ['제품 선택·수량 입력', '희망 납기', '제출 후 진행 상태 확인'], seconds: 35 },
    { path: '/sme/ax/requests', title: '직원 업무함에 자동 접수', talk: '거래처가 보낸 요청은 같은 번호로 이 업무함에 생깁니다(앞 단계에서 보냈다면 ‘방금 도착’ 표시가 붙습니다 — 목록은 응답 기한이 지난 요청부터 보여 줍니다). 누가 언제까지 처리할지도 자동으로 정해집니다.', show: ['응답 기준 시간 경과 표시', '접수 → 견적 작성 1클릭'], seconds: 30 },
    { path: '/sme/ax/requests?tab=quotes', title: '견적 근거 — 원가·마진·납기 자동 계산', talk: '견적을 열면 원재료·포장·가공·불량 여유까지 원가가 계산되고, 지금 재고로 몇 개 만들 수 있는지, 언제 출하 가능한지가 함께 나옵니다. 마진 기준 미달이면 대표 승인으로 넘어갑니다.', show: ['원가 구성(계산 근거)', '생산 가능 수량·예상 출하일', '저마진 승인 흐름'], seconds: 45 },
    { path: '/sme/ax/planning', title: '생산계획 — 납기 위험과 통합 생산', talk: '공정별 부하로 납기가 늦어질 주문을 미리 보여주고, 같은 제품 주문을 합치면 셋업비를 얼마나 줄이는지 계산합니다.', show: ['공정 부하(병목)', '납기 위험 원인', '통합 생산 절감액'], seconds: 35 , try: { kind: 'view', view: 'simple', label: '간편하게 보기로 바꿔 보기', note: '같은 기능·같은 숫자, 판단할 것만 위로 — 언제든 전체 화면 보기로 펼침' } },
    { path: '/sme/ax/coach', title: '오늘의 AX — 실제 기록 기반 행동', talk: '추천은 3개까지만, 이유와 기대효과가 함께 나옵니다. 버튼만 누른다고 완료되지 않고, 실제 발주·입고 같은 기록이 생겨야 실행으로 인정됩니다.', show: ['추천 근거·입력값', '채택 → 실제 업무 → 결과 추적'], seconds: 30 },
    { path: '/sme/ax/guide?tab=roi', title: '우리 회사 숫자로 효과 추정', talk: '대표님 회사의 매출·원재료비·불량률을 넣으면 연간 효과 범위를 계산합니다. 실적이 아니라 가정 기반 추정이고, 도입 후 실측으로 검증합니다.', show: ['입력 가정', '항목별 계산식', '보수적 범위'], seconds: 40 },
  ],
  gm: [
    { path: '/gm/ax', title: '소재 R&D·생산 통합 대시보드', talk: '연구과제·실험·배합 원가·생산 LOT·품질이 한 데이터로 연결되어, 대표와 연구소장이 같은 숫자를 봅니다.', show: ['진행 과제·검토 대기 실험', '원재료 단가 영향', '품질·납기 위험'], seconds: 35 , try: { kind: 'view', view: 'simple', label: '간편하게 보기로 바꿔 보기', note: '같은 기능·같은 숫자, 판단할 것만 위로 — 언제든 전체 화면 보기로 펼침' } },
    { path: '/gm/portal/finder', title: '고객 요구 물성으로 승인 제품 추천', talk: '고객사 연구원이 요구 물성을 입력하면 승인된 시험 데이터가 있는 제품만 추천합니다. 맞는 제품이 없으면 바로 맞춤 개발 요청으로 이어집니다.', show: ['요구조건 입력', '검증된 값만 비교', '개발 요청 전환'], seconds: 40 },
    { path: '/gm/ax/rnd/gm_prj_02', title: '개발 과제 — 시험·재실험 이력', talk: '고객 요청이 과제로 전환되고, 1차 실패 → 배합 수정 → 재실험 이력이 남습니다. 누가 입력하고 누가 검토했는지도 분리됩니다.', show: ['목표 물성 대비 결과', '재실험 체인', '고객 화면 진행 상태'], seconds: 40 },
    { path: '/gm/ax/formulation', title: '배합·원가 엔진 — 목표 원가 vs 물성', talk: '승인된 배합을 기준으로 원료 대체 후보를 만들고 kg당 원가를 계산합니다. 시험하지 않은 물성은 절대 예측값으로 보여주지 않고 "검증 필요"로 표시합니다.', show: ['원가·물성 충돌 진단', '대체 후보 절감액', '추천 실험 생성'], seconds: 45 },
    { path: '/gm/ax/experiments', title: '시험 검토 → 승인 → 양산 이관', talk: '검토와 승인을 거친 배합만 생산에 쓸 수 있습니다. 승인되지 않은 배합은 작업지시가 막힙니다.', show: ['두 사람 검토(입력자≠검토자)', '승인 조건 체크', '양산 이관'], seconds: 35 },
    { path: '/gm/ax/quality', title: 'LOT·공정 조건별 품질 편차', talk: '배합 온도 구간별 불량률을 표본 수와 함께 보여줍니다. 표본이 부족하면 판단을 보류합니다.', show: ['조건 구간별 불량률', '불량 원인 파레토', 'LOT 추적'], seconds: 30 , try: { kind: 'click', target: 'ai-quality', label: 'AI 품질 브리핑 열어 보기', note: AI_NOTE, role: '대표·관리자·품질·생산' } },
    { path: '/gm/ax/guide?tab=roi', title: '효과 추정과 실증 계획', talk: '원가·리드타임·실험 횟수 KPI의 측정 기준과 12주 실증 계획으로, 도입 효과를 숫자로 확인하는 방법을 설명합니다.', show: ['Money KPI 3', '가정 기반 시뮬레이터', '12주 실증'], seconds: 35 },
  ],
};
