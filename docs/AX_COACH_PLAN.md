# AX_COACH_PLAN — 오늘의 AX(코치)

> 구현: `src/domain/coach.ts` (`coachCandidates`, `missionsForRole`, `progressOf`), 명령 `recommendation.refresh/adopt/dismiss/defer`.

## 원칙

1. 하루 **최대 3개**, 역할별(대표·영업·생산·품질·구매·연구원)로 다르게.
2. 각 카드: 왜(근거 2~4개) · 기대 효과(가정임을 표기) · 담당 역할 · 바로 가는 버튼 · 계산 방법(RULE/OPTIMIZATION/STATISTICAL).
3. 생명주기: 노출 → 채택 → **실행(실제 기록으로 확인)** → 결과(7/14일) — 무시(사유)·보류 가능.
4. 실행 확인은 채택 이후 **직원의 실제 업무 이벤트**로만(red-team 수정: 고객의 취소·결정, 변경 없는 저장은 실행 아님).
5. 채택이 권한을 넘지 못함: 예) 발주 추천은 발주 권한이 있는 역할만 채택.

## 추천 유형

| type | 트리거(규칙) | 실행 확인 이벤트 | 결과 |
|---|---|---|---|
| reorder | 재고 < 재발주점(평균 사용량×리드타임+안전재고, 계획 수요 반영) | purchase.ordered | purchase.received |
| request_backlog | 응답 SLA 임박·초과 요청 | request.received/answered/rejected, quote.created, project.created | 요청 회신·종결 |
| quote_approval | 저마진 승인 대기 | quote.approved/returned/cancelled | — |
| quote_followup | 발송 후 미결정 견적 | quote.sent/created, 개정 견적 생성 | 고객 결정 |
| late_risk | 예상 출하일 > 약속 납기 | workOrder.rescheduled/created/released, purchase.ordered/received, order.readyFromStock | 출하 |
| merge | 같은 제품 미계획 주문 2건+ 셋업 절감 | 통합 작업지시 생성 | 완료 |
| inspection | 검사 대기 | 판정 | 판정 |
| experiment_review (A) | 결과 입력 후 검토 대기 | 검토 완료 | 검토 완료 |
| rnd_plan (A) | 시험 계획 없는 과제 | 시험 계획 등록 | 검토 완료 시험 |
| customer_followup | 재주문 예상일 경과·휴면 | 요청·견적 발생 | 신규 주문 |
| price_review | 단가 상승으로 마진 기준 미달 제품 | product.priceUpdated | — |
| condition | 조건 편차 신호(표본≥3) | — (표준화 후 실적 비교) | — |

## 측정

- 추천 성과 = (실행 수 ÷ 채택 수), (결과 기록 수 ÷ 실행 수) — 실증 화면에서 이벤트 ID로 추적.
- 기대 효과 금액은 **가정**으로 표시하며 KPI 성과로 합산하지 않습니다.

## AI 오늘의 의사결정(`coach` AI 버튼)과의 관계 (v5.1)

- 오늘의 AX 추천(최대 3)은 엔진이 만들고, AI 버튼은 그 추천 후보를 **"가장 먼저 할 결정 1개 + 대안 2개 + 하지 않을 때의 위험"**으로 다시 정리할 뿐 새 추천을 만들지 않는다.
- 채택·보류·무시는 기존 추천 카드에서만 기록된다(실증 이벤트). AI 버튼 실행 자체는 채택으로 세지 않는다.
- 7·14일 후 효과 추적은 BACKLOG B-06(미구현). 구현 전까지 "효과 미확인"으로 표시하며 기대 효과는 가정이다.
