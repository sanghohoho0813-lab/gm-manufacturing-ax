# STATE_MACHINE — 상태 전이 규칙

> 상태 전이는 `src/domain/stateMachines.ts`의 표 한 곳에서만 정의합니다. 모든 명령은 상태를 바꾸기 전에 `assertTransition`을 호출하므로 단계 건너뛰기·되살리기(예: 취소된 작업지시 재가동)는 서버에서 거부됩니다.
> 운영(LIVE) DB에도 같은 상태 목록이 `app.valid_status()`로 이중 검증됩니다(`supabase/migrations/002_indexes_integrity.sql`). 두 목록의 일치는 `tests/db/live.test.ts`의 "DB status rules match the domain"이 시드 전체로 확인합니다.

## 핵심 원칙

| 원칙 | 구현 위치 |
|---|---|
| 고객 화면 상태는 내부 상태에서 **단일 매핑 함수**로만 계산 | `src/domain/customerStatus.ts` (`requestCustomerStatus`, `quoteCustomerStatus`, `orderCustomerStatus`, `sampleCustomerStatus`) |
| 생산 게이트: 승인(approved) 배합만 작업지시 생성·착수 | `workOrder.create`/`workOrder.release` + DB 트리거 `FORMULATION_NOT_APPROVED` |
| 검사 판정은 `qc_hold` 작업지시에만 가능 | `inspection.record`/`inspection.disposition` (작업지시 취소 시 대기 검사는 `cancelled`) |
| 확정 기록은 수정하지 않고 정정 기록을 추가 | 공정 실적 `workOrder.correctStep`(대체 기록), 재고 원장 append-only + 역분개 |
| 고객이 취소·반려·종결된 요청은 견적/과제/샘플로 되살릴 수 없음 | `quote.createFromRequest`, `project.create`, `sample.create` |
| 납기 위험·지연은 고객에게도 정직하게 표시 | 고객 투영 시 `lateRisks` 결과만 `customerNotice`로 전달 |

## 상태 전이표 (코드에서 자동 생성)

<!-- GENERATED:BEGIN -->
### request

| 상태 | 화면 표시 | 허용되는 다음 상태 |
|---|---|---|
| `submitted` | 접수 대기 | `received`, `rejected`, `cancelled` |
| `received` | 접수 | `in_progress`, `answered`, `rejected`, `cancelled` |
| `in_progress` | 처리 중 | `answered`, `rejected`, `closed` |
| `answered` | 회신 완료 | `closed`, `in_progress` |
| `closed` | 종결 | — (종료 상태) |
| `rejected` | 반려 | — (종료 상태) |
| `cancelled` | 취소 | — (종료 상태) |

### quote

| 상태 | 화면 표시 | 허용되는 다음 상태 |
|---|---|---|
| `draft` | 작성 중 | `pending_approval`, `approved`, `cancelled` |
| `pending_approval` | 대표 승인 대기 | `approved`, `draft`, `cancelled` |
| `approved` | 승인됨 | `sent`, `draft`, `cancelled` |
| `sent` | 고객 발송 | `accepted`, `declined`, `expired`, `superseded`, `cancelled` |
| `accepted` | 수락(발주) | — (종료 상태) |
| `declined` | 거절 | `superseded` |
| `expired` | 유효기간 만료 | `superseded` |
| `superseded` | 개정됨 | — (종료 상태) |
| `cancelled` | 취소 | — (종료 상태) |

### order

| 상태 | 화면 표시 | 허용되는 다음 상태 |
|---|---|---|
| `placed` | 발주 접수 | `confirmed`, `cancelled` |
| `confirmed` | 주문 확정 | `in_production`, `cancelled` |
| `in_production` | 생산 중 | `ready_to_ship`, `partially_shipped`, `cancelled` |
| `ready_to_ship` | 출하 대기 | `shipped`, `partially_shipped`, `in_production` |
| `partially_shipped` | 부분 출하 | `shipped` |
| `shipped` | 출하 완료 | `delivered` |
| `delivered` | 납품 완료 | `closed` |
| `closed` | 마감 | — (종료 상태) |
| `cancelled` | 취소 | — (종료 상태) |

### workOrder

| 상태 | 화면 표시 | 허용되는 다음 상태 |
|---|---|---|
| `planned` | 계획 | `released`, `cancelled` |
| `released` | 작업지시(자재 확보) | `in_progress`, `cancelled` |
| `in_progress` | 진행 중 | `qc_hold`, `completed`, `cancelled` |
| `qc_hold` | 품질 보류 | `in_progress`, `completed`, `cancelled` |
| `completed` | 완료 | — (종료 상태) |
| `cancelled` | 취소 | — (종료 상태) |

### inspection

| 상태 | 화면 표시 | 허용되는 다음 상태 |
|---|---|---|
| `pending` | 검사 대기 | `passed`, `failed`, `cancelled` |
| `passed` | 합격 | — (종료 상태) |
| `failed` | 불합격 | `dispositioned`, `cancelled` |
| `dispositioned` | 처리 완료 | — (종료 상태) |
| `cancelled` | 취소(작업지시 취소) | — (종료 상태) |

### shipment

| 상태 | 화면 표시 | 허용되는 다음 상태 |
|---|---|---|
| `prepared` | 출하 준비 | `shipped`, `cancelled` |
| `shipped` | 배송 중 | `delivered` |
| `delivered` | 배송 완료 | — (종료 상태) |
| `cancelled` | 취소 | — (종료 상태) |

### claim

| 상태 | 화면 표시 | 허용되는 다음 상태 |
|---|---|---|
| `open` | 접수 | `investigating`, `cancelled` |
| `investigating` | 조사 중 | `closed` |
| `closed` | 처리 완료 | — (종료 상태) |
| `cancelled` | 취소 | — (종료 상태) |

### sample

| 상태 | 화면 표시 | 허용되는 다음 상태 |
|---|---|---|
| `requested` | 요청 접수 | `preparing`, `cancelled` |
| `preparing` | 샘플 준비 | `shipped`, `cancelled` |
| `shipped` | 샘플 발송 | `feedback_received` |
| `feedback_received` | 평가 회신 | — (종료 상태) |
| `cancelled` | 취소 | — (종료 상태) |

### purchase

| 상태 | 화면 표시 | 허용되는 다음 상태 |
|---|---|---|
| `draft` | 발주 초안 | `ordered`, `cancelled` |
| `ordered` | 발주 완료 | `received`, `cancelled` |
| `received` | 입고 완료 | — (종료 상태) |
| `cancelled` | 취소 | — (종료 상태) |

### formulation

| 상태 | 화면 표시 | 허용되는 다음 상태 |
|---|---|---|
| `draft` | 초안 | `testing`, `rejected` |
| `testing` | 시험 중 | `approved`, `rejected`, `draft` |
| `approved` | 승인(양산 가능) | `retired` |
| `rejected` | 반려 | — (종료 상태) |
| `retired` | 사용 중지 | — (종료 상태) |

### experiment

| 상태 | 화면 표시 | 허용되는 다음 상태 |
|---|---|---|
| `planned` | 계획 | `result_entered`, `cancelled` |
| `result_entered` | 결과 입력(검토 대기) | `reviewed`, `planned` |
| `reviewed` | 검토 완료 | — (종료 상태) |
| `cancelled` | 취소 | — (종료 상태) |

### project

| 상태 | 화면 표시 | 허용되는 다음 상태 |
|---|---|---|
| `intake` | 접수 | `design`, `dropped` |
| `design` | 배합 설계 | `testing`, `dropped` |
| `testing` | 시험·검증 | `design`, `approved`, `dropped` |
| `approved` | 승인 | `transferred`, `testing` |
| `transferred` | 양산 이관 | — (종료 상태) |
| `dropped` | 중단 | — (종료 상태) |

### task

| 상태 | 화면 표시 | 허용되는 다음 상태 |
|---|---|---|
| `open` | 대기 | `in_progress`, `done`, `cancelled` |
| `in_progress` | 진행 중 | `done`, `cancelled`, `open` |
| `done` | 완료 | — (종료 상태) |
| `cancelled` | 취소 | — (종료 상태) |

### recommendation

| 상태 | 화면 표시 | 허용되는 다음 상태 |
|---|---|---|
| `exposed` | 추천됨 | `adopted`, `dismissed`, `deferred` |
| `deferred` | 보류 | `exposed`, `adopted`, `dismissed` |
| `adopted` | 채택 | `executed`, `dismissed` |
| `executed` | 실행됨 | `result_recorded` |
| `result_recorded` | 결과 확인 | — (종료 상태) |
| `dismissed` | 무시 | — (종료 상태) |

<!-- GENERATED:END -->
