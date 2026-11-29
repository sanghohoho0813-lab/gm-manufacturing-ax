# PROOF_EVENT_SCHEMA — 실증 이벤트 스키마

> 모든 의미 있는 업무 행동은 명령 처리와 **같은 트랜잭션**에서 실증 이벤트 1건 이상을 남깁니다(`Tx.event`). 이벤트는 수정·삭제할 수 없고(LIVE DB 트리거), **검증(verify) 표시만 1회** 가능합니다.

## 필드

| 필드 | 설명 |
|---|---|
| id | 이벤트 ID |
| tenantId | 회사 |
| eventType | 예: `quote.sent`, `workOrder.released`, `inspection.dispositioned` (화면 표시는 `PROOF_EVENT_LABEL`) |
| entityType / entityId / entityVersion | 대상 엔티티와 그 시점 버전 |
| commandId | 원인 명령(중복 방지 키와 동일) |
| correlationId | 같은 흐름 묶음(예: 요청 ID로 요청→견적→주문 연결) |
| actorId / actorRole | 실행자 |
| occurredAt | 발생 시각 |
| source | `demo_seed`/`demo_action`/`test`/`practice`/`migrated`/`live` |
| evidenceStatus | DEMO · TEST · PRACTICE · MIGRATED · CANCELLED · LIVE_UNVERIFIED · LIVE_VERIFIED · UNKNOWN (`classifyEvidence`) |
| trigger → decision → decisionMethod → why → humanApproval → result | 증거 사슬(무엇이 계기였고, 무엇을 어떤 방법으로 왜 결정했고, 누가 승인했고, 결과가 무엇인지) |
| kpiKey / kpiValue | KPI 원천 값(예: `on_time` 1/0, `request_response_hours`, `cancel_loss`) |
| recommendationId | AX 추천과 연결(노출→채택→실행→결과 추적) |
| verifiedBy / verifiedAt | 대표의 검증(LIVE 이벤트만 가능) |
| cancelled | 취소 성격의 이벤트 |

## 규칙

- **DEMO·TEST·PRACTICE 이벤트는 KPI·성과에 절대 포함하지 않습니다**(`kpiEligibleSources`).
- 금액이 들어간 이벤트 문구는 금액 권한이 없는 역할에게 "(권한상 숨김)"으로 투영됩니다.
- before/after 값은 감사로그(`AuditEntry`)에 저장하고, 이벤트는 업무 의미(사슬)를 저장합니다.
- 추천 실행 판정은 **채택 이후 직원의 실제 행동 이벤트**로만 합니다(고객 자신의 행동, 내용 없는 수정은 실행으로 세지 않음).
