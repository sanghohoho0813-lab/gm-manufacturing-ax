/**
 * Consultant / sales content per company type. Plain language for owners and field staff.
 * Nothing here claims achieved results — comparisons describe HOW work changes.
 */

export interface BeforeAfterRow {
  task: string;
  before: string;
  after: string;
  who: string;
}

export interface MethodRow {
  feature: string;
  question: string;
  input: string;
  method: 'RULE' | 'OPTIMIZATION' | 'STATISTICAL' | 'HUMAN';
  output: string;
  why: string;
  errorCost: 'LOW' | 'MID' | 'HIGH';
  approval: string;
}

export const BEFORE_AFTER: Record<string, BeforeAfterRow[]> = {
  sme: [
    { task: '견적 요청 접수', before: '전화·카톡·메일로 받아 담당자가 엑셀에 다시 입력', after: '거래처가 포털에 입력 → 같은 번호로 업무함에 자동 생성·담당 배정', who: '영업' },
    { task: '견적 원가 계산', before: '지난 견적서를 복사해 감으로 단가 결정, 원재료 인상 반영 누락', after: '구성표·최신 원재료 단가·공정비·불량 여유로 단위원가와 마진 자동 계산', who: '영업·대표' },
    { task: '납기 회신', before: '공장에 전화해 “될 것 같다”로 답변', after: '공정별 처리능력·재고로 예상 출하일 계산, 늦어지면 원인과 대안 표시', who: '영업·생산' },
    { task: '저마진 견적 승인', before: '대표가 사후에 알게 됨', after: '마진 기준 미달이면 대표 승인 대기로 자동 전환', who: '대표' },
    { task: '작업지시', before: '화이트보드·구두 지시, 같은 제품 주문을 따로 생산', after: '확정 주문에서 작업지시 생성, 같은 제품은 통합 생산 절감액 계산', who: '생산' },
    { task: '원재료 발주', before: '바닥나면 급히 주문', after: '계획 생산량·사용량·리드타임으로 부족 예정 원료와 권장 발주량 제시', who: '자재' },
    { task: '불량 관리', before: '불량 수량만 대충 기록, 원인 파악 어려움', after: '공정·조건(온도 등)별 불량률과 원인 파레토, LOT 추적', who: '품질' },
    { task: '실제 원가 확인', before: '연말 결산 때 대략 파악', after: '주문 마감 시 실제 투입 원료 단가·재작업까지 반영한 실제원가와 차이 원인', who: '대표' },
    { task: '거래처 관리', before: '담당자 기억에 의존', after: '평균 주문 주기로 재주문 시점·장기 미주문·추가 판매 기회 알림', who: '영업' },
  ],
  gm: [
    { task: '고객 요구 물성 접수', before: '메일·회의록에 흩어진 요구사항을 연구원이 정리', after: '포털에서 용도·목표 물성·제외 조건을 구조화해 개발 과제로 바로 전환', who: '기술영업·연구' },
    { task: '기존 배합 검토', before: '연구원 개인 엑셀·노트에서 과거 배합 검색', after: '승인 배합과 검토 완료 시험 결과를 목표 물성과 자동 비교(검증/미검증 구분)', who: '연구' },
    { task: '원가 목표 검토', before: '배합이 정해진 뒤에야 원가 확인', after: '후보 배합의 kg당 원가와 목표 원가 충돌을 설계 단계에서 진단', who: '연구·대표' },
    { task: '원료 대체 검토', before: '경험에 의존, 시험 범위 누락', after: '같은 대체 그룹 원료 후보와 다시 측정해야 할 물성을 자동 제시', who: '연구' },
    { task: '시험 결과 승인', before: '입력·검토·승인 이력이 불분명', after: '입력자와 검토자 분리(두 사람 확인), 승인 조건 충족 시에만 양산 가능', who: '연구소장' },
    { task: '양산 이관', before: '배합표 수기 전달, 버전 혼동', after: '승인 배합만 작업지시에 연결, 미승인 배합은 생산 차단', who: '연구·생산' },
    { task: '품질 편차 분석', before: 'LOT별 기록 분산', after: '공정 조건 구간별 불량률(표본 수 병기)과 LOT 정·역추적', who: '품질' },
    { task: '고객 진행 공유', before: '전화로 진행 상황 문의', after: '고객 포털에서 개발 단계·시험 차수·샘플·주문 진행을 실시간 확인', who: '고객' },
  ],
};

export const METHOD_MATRIX: Record<string, MethodRow[]> = {
  common: [
    { feature: '견적 원가·마진', question: '이 수량을 얼마에 팔아야 남는가?', input: '구성표/배합, 원재료 단가, 공정 단가·셋업비, 불량률 실적', method: 'RULE', output: '단위원가 구성, 권장가, 마진', why: '정확한 산술로 충분 — AI 불필요', errorCost: 'MID', approval: '마진 미달 시 대표 승인' },
    { feature: '예상 출하일·납기 충돌', question: '요청 납기를 지킬 수 있는가?', input: '공정별 일 처리능력, 진행 작업, 원재료 부족·리드타임', method: 'OPTIMIZATION', output: '예상 출하일, 병목 공정, 긴급 생산 시 영향', why: '유한 능력 일정 계산은 결정적 알고리즘이 재현성 높음', errorCost: 'MID', approval: '납기 위험 인지 후 제출 기록' },
    { feature: '발주 추천', question: '무엇을 얼마나 언제 사야 하나?', input: '계획 생산 소요량, 가용·입고예정 재고, 사용량, 리드타임, 안전재고', method: 'RULE', output: '긴급도, 권장 발주량, 예상 금액', why: '재주문점 공식으로 설명 가능', errorCost: 'MID', approval: '구매 담당 발주 확정' },
    { feature: '통합 생산', question: '주문을 합치면 이익인가?', input: '셋업비, 보관비율, 납기, 공정 능력', method: 'OPTIMIZATION', output: '순 절감액, 납기 충족 여부', why: '비용 비교와 일정 검증을 동시에 계산', errorCost: 'LOW', approval: '생산 담당 채택' },
    { feature: '품질 편차 신호', question: '어떤 조건에서 불량이 늘었나?', input: '공정 실적·조건(온도 등)·불량 수량', method: 'STATISTICAL', output: '구간별 불량률·표본 수·점검 신호', why: '표본 수와 함께 기술통계로 제시 — 인과 단정 금지', errorCost: 'MID', approval: '품질 담당 판단' },
    { feature: '재주문 시점', question: '어느 거래처에 먼저 연락할까?', input: '거래처별 주문 이력', method: 'STATISTICAL', output: '다음 예상일, 장기 미주문, 추가 판매 기회', why: '주문 3회 이상일 때만 예측', errorCost: 'LOW', approval: '영업 판단' },
  ],
  gm: [
    { feature: '배합 후보 판정', question: '요구 물성을 충족하는 승인 배합이 있는가?', input: '승인 배합, 검토 완료 시험 결과, 목표 물성, 제외 조건', method: 'RULE', output: '검증 충족/시험 필요/부적합', why: '측정값으로만 판단 — 물성 예측하지 않음', errorCost: 'HIGH', approval: '연구원 검토·승인' },
    { feature: '원료 대체 후보', question: '원가를 낮출 대체 원료는?', input: '대체 그룹, 원료 단가, 배합 비율 규칙', method: 'RULE', output: '후보 배합, kg당 절감액, 재측정 항목', why: '가설 생성 → 시험으로 검증', errorCost: 'HIGH', approval: '시험 + 4-eyes 검토 + 승인 전 생산 불가' },
  ],
};

export const STAKEHOLDER: Record<string, { role: string; value: string[] }[]> = {
  sme: [
    { role: '대표', value: ['오늘 판단할 3가지와 근거', '저마진 견적 사전 승인', '원재료 인상의 제품별 영향', '주문별 실제 이익'] },
    { role: '현장·사무 직원', value: ['전화·재입력 감소', '큰 버튼 모바일 실적 입력', '오늘 할 일 자동 정리', '입력 임시 보관'] },
    { role: '거래처', value: ['전화 없이 견적·진행·배송 확인', '지난 주문 그대로 재주문', '샘플 요청·문의 이력'] },
  ],
  gm: [
    { role: '대표·경영진', value: ['과제·원가·품질·고객을 한 데이터로', '원가 목표와 물성 충돌 조기 확인', '사업화 진척 가시화'] },
    { role: '연구원', value: ['과거 배합·시험 검색 시간 감소', '대체 후보와 측정 항목 자동 제시', '승인 이력 자동 기록'] },
    { role: '생산·품질', value: ['승인 배합만 작업지시', '조건별 품질 편차', 'LOT 정·역추적'] },
    { role: '고객사 연구원', value: ['요구 물성으로 승인 제품 추천', '개발 진행·시험 차수 확인', '시험성적서·기술자료'] },
  ],
};
