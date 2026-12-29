# DATA_DICTIONARY — 데이터 사전

> 정의 원본: `src/domain/types.ts` (TypeScript 타입이 SSOT). LIVE 저장 위치: `supabase/migrations/001_base_schema.sql`.
> 단위 규칙: 금액 = **정수 원(KRW)** · 비율 = **bp(1/100 %)** · 원재료 수량 = **g**(kg 단위 원료) 또는 **개**(포장재) · 날짜 = Asia/Seoul 로컬 `YYYY-MM-DD` · 시각 = ISO-8601 UTC.
> 0과 "값 없음(null)"은 구분합니다(예: 측정하지 않은 물성 = null, 0이 아님).

## 공통 필드 (모든 엔티티, `BaseEntity`)

| 필드 | 타입 | 설명 |
|---|---|---|
| id | text | 전역 고유 ID(접두사_랜덤) |
| tenantId | text/uuid | 회사(테넌트). LIVE는 DB CHECK로 행의 tenant_id와 일치 강제 |
| version | int | 낙관적 동시성 버전. 수정마다 +1(DB 트리거가 +1 외 거부) |
| createdAt/updatedAt | ISO | 생성·수정 시각 |
| createdBy/updatedBy | text | 구성원 ID |
| source | enum | `demo_seed` · `demo_action` · `test` · `practice` · `migrated` · `live` — 실증 분류의 근거 |

## 엔티티

| 엔티티 | 저장(LIVE) | 핵심 필드 | 민감도 | AI/분석 사용 |
|---|---|---|---|---|
| Member 구성원 | `app.members` | role, customerId(거래처 사용자만), canApprove, status | 중 | — |
| Customer 거래처 | records/customers | name, segment, grade, paymentTermsDays, salesRepId, internalNote | 중(내부메모 高) | 재주문 주기·휴면 |
| Material 원재료 | records/materials | code, category, unit(kg/ea), price(원/kg·원/개), safetyStock, leadTimeDays, orderMultiple, substitutionGroup, tags | **高(단가)** | 원가·재발주·대체 후보 |
| PriceChange 단가 이력 | records/priceChanges | materialId, previousPrice, newPrice, effectiveDate, reason | 高 | 단가 영향 |
| Product 제품 | records/products | code, fillWeightG, listPrice, minOrderQty, formulationId(승인 배합), packaging[], spec(승인 시험 기반), isPublic, status | 중 | 견적·포털 |
| Formulation 배합/BOM | records/formulations | lines[{materialId, bp}] 합계 10000, processLossBp, status(draft→testing→approved), approvedBy | **최고(배합비)** | 원가·충돌 진단 |
| RndProject 과제 (A) | records/projects | targets(물성 범위), targetCostPerKg, excludedTags, status | 高 | 후보 생성 |
| Experiment 실험 (A) | records/experiments | formulationId, measured{물성:값}, conditions, enteredBy≠reviewedBy, outcome | 高 | 검증 물성(검토 완료분만) |
| CustomerRequest 고객 요청 | records/requests | type(quote/sample/inquiry/development/reorder), lines, requestedDueDate, requirement, dueBy(SLA) | 중 | 응답시간 KPI |
| Quote 견적 | records/quotes | lines[{qty, unitPrice, unitCostSnapshot, costDetailSnapshot}], promisedDate, validUntil, revision, previousQuoteId, submittedBy, approvedBy | **高(원가)** | 전환율(체인 단위) |
| Order 주문 | records/orders | lines(가격·원가 스냅샷), promisedDate, status(6회차 `partially_shipped` 추가), remainderClosed{lines[{productId, qty}], qty, reason, consent}(6회차 잔량 닫기 — 고객 투영에서 reason·consent.note·recordedBy 비움), workOrderIds, shipmentIds, customerNotice(고객 투영 전용) | 高 | 납기 준수율 |
| WorkOrder 작업지시 | records/workOrders | productId, formulationId, qty, allocations[{orderId, qty}], lotNo, currentStepIndex, consumedLots, goodQty, scrapQty | 中 | 부하·손실 |
| StepRecord 공정 실적 | records/stepRecords | stepId, inputQty, goodQty, defectQty, defectCause, conditions{온도·시간…}, correctedById(정정 체인), (6회차 D-77) stepKind·stepCostPerUnit·stepSetupCost(만들 때 공정 기준 스냅샷 — 이후 템플릿 변경과 무관) | 中 | 조건 편차 |
| Inspection 검사 | records/inspections | items[{key,min,max,measured,pass}], status, disposition(rework/scrap/concession), coaIssued | 中 | FPY·COPQ |
| Shipment 출하 | records/shipments | lines[{productId, qty, lotNo}], carrier, trackingNo, receivedConfirmedByCustomer, partial(분할 여부), consent{restDate(남은 수량 예정일, 선택), method 전화·이메일·방문·메신저, contact, note, recordedBy, recordedAt}(분할 시 필수 · 고객 투영에서 note·recordedBy 제거) | 中 | 추적성 |
| AiCallRecord AI 호출 기록 | `app.ai_calls`(LIVE, 추가만, 키 (tenant_id, id) — 007, 백업 `aiCalls` 포함; 경고 AiBurst.reason `quantity_sweep`·`many_calls`) / 브라우저 `gmx:aiaudit:v1:<tenant>`(DEMO) | at, memberId, memberName, role, kind(AI 버튼 8종·quote_analysis·unknown), productIds(≤20), qtyBuckets(수량 범위), outcome(ok·denied·limited·invalid·error) | 中 | 영업비밀 보호(K-6) |
| Sample 샘플 | records/samples | requestId, productId/formulationId(고객 투영에서 null), feedback, feedbackNote, (6회차) aspects(고정 문장 키 ≤8, 반대 항목 동시 불가), feedbackSource{method, contact, recordedBy, recordedAt}(담당자 대리 기록 — 고객 투영에서 recordedBy 비움), feedbackAt | 中 | — |
| Claim 품질 클레임 (6회차 B-03) | records/claims (마이그레이션 008) | customerId, orderId, shipmentId, productId, lotNo, qty(그 출하·LOT 수량 − 앞선 클레임), reason(경화·접착·외관·수량·파손·오품·기타), description, reportSource{method, contact, recordedBy, recordedAt}(담당자 대신 기록 시), status(open→investigating→closed / open→cancelled), lotHold(남은 LOT 출하·약속 제외), returnedQty·returnedAt(판정 전 별도 보관), handlerId, cause(공정·원재료·포장운송·사용·미확인), finding(내부), customerMessage(고객 안내), restockQty·scrapQty(=반품 수량, 공정·원재료 결함이면 재입고 불가), remedy(replace·credit·none), creditAmount(≤ 그 수량 판매 금액), replacementOrderId(0원 대체 주문), lotAction(release·scrap), cost{credit, returnScrap, lotScrap}, (D-77) cost.basis(lot=LOT 입고 단가·standard=표준원가·none), unreturnedQty(일부 반품 종결 시 회수되지 않은 수량 — 확인 필수) | 高(고객 품질·비용) | 고객 투영: 자기 것만, finding·cause·handler·hold·반품 처리·비용·기록자 비움 · 가격 권한 없는 직원은 금액 0 · 품질 비용(COPQ)에 합산 |
| FileRef 요청 첨부 기록 (6회차 B-02) | `requests.attachments[]` | fileId(`f_`+32hex), name(경로·제어문자 제거, 100자), mime(서명으로 판정), size(≤3MB), sha256, kind(drawing/spec/photo/other), uploadedAt, uploadedBy(customer/staff), shared(담당자 파일: 기본 false=내부 전용, 고객 파일은 항상 true), contentMissing(백업 복원 기록 — 내용 없음) | 요청 하나 5개, 같은 sha256 중복 금지. 고객 투영에서 공유되지 않은 담당자 파일 제거. 내용 없는 옛 기록은 '이름만 기록'으로 표시 |
| attachment_blobs 첨부 내용 (6회차 B-02) | `app.attachment_blobs`(LIVE, 마이그레이션 009) / IndexedDB `gmx-files`(DEMO) | (tenant_id, file_id) PK, owner_type='request', owner_id, mime, size(=octet_length), sha256, content, created_by | 서버만 접근(RLS·권한 회수). 백업 JSON 미포함 |
| member_prefs 화면 설정 (6회차 B-09) | `app.member_prefs`(LIVE, 마이그레이션 010) / localStorage `gmx:prefs:v1`(DEMO·기기별) | (tenant_id, member_id) PK → app.members(cascade), prefs jsonb(허용 키만: theme t1~t7, font sm/md/lg, reducedMotion, view standard/simple — `src/config/prefsSync.ts`), 1KB 상한. 기기 보기·둘러보기 진행은 저장하지 않음(기기별). 업무 데이터·백업 아님 |
| PurchaseOrder 발주 | records/purchaseOrders | materialId, qty, unitPrice, expectedDate, recommendationId | 高 | 재발주 결과 |
| LedgerEntry 재고 원장 | `app.ledger`(append-only) | itemType, itemId, lotNo, kind(receipt/issue/reserve/unreserve/adjust/scrap/fg_receipt/ship/reversal), onHandDelta, reservedDelta, unitPrice, refType/refId, commandId | 高(단가) | **재고의 유일한 원천** |
| Task 업무 | records/tasks | kind, assigneeRole/Id, refType/refId, dueAt, status | 低 | 코치 |
| Recommendation 추천 | records/recommendations | type, reason, expectedEffect, method, inputs, role, status(exposed→adopted→executed→result_recorded), actionRef | 中 | 추천 성과 |
| ProofEvent 실증 이벤트 | `app.proof_events` | PROOF_EVENT_SCHEMA.md 참조 | 中 | KPI |
| AuditEntry 감사 | `app.audit_log`(append-only) | actorId, commandId, entity, summary, before, after | 高 | — |
| CommandRecord 명령 | `app.commands`(append-only) | commandId, payloadHash(SHA-256), actorId, result | 中 | 중복 방지 |
| TenantSettings 설정 | `app.tenants.settings` | processSteps[], workDays, minMarginBp, targetMarginBp, defaultScrapRateBp, reworkCostPerUnit, quoteValidityDays, requestSlaHours, baselines{} | 高 | 모든 엔진 |

## 파생값(저장하지 않고 계산)

| 값 | 계산 위치 | 비고 |
|---|---|---|
| 재고(현재고·예약) | `engines/inventory.stockPositions` | 원장 합계 |
| 단위원가 | `engines/costing.costBreakdown` | 배합×단가 + 포장 + 공정비(셋업 배분) + 실측 손실 충당 |
| 예상 출하일·납기 위험 | `engines/scheduling` | 유한 능력 전진 스케줄 180일 |
| 고객 화면 상태 | `customerStatus.ts` | 내부 상태 → 고객 문구 단일 매핑 |
| KPI | `kpi.ts` | 계약(분자·분모·기간·출처) 고정 |
| (6회차 B-06) 추천 효과 확인 | `coachEffect.recommendationEffect` | 채택 전 N일 vs 채택 후 N일(N=7·14)의 같은 지표: 발주→원료 안전재고 미만 일수(원장), 검사→검사 대기 시간, 요청 처리→첫 응답 시간, 공정 조건→그 공정 불량률, 납기 위험→그 주문 첫 출하일 vs 약속 납기, 고객 연락→그 고객의 새 요청·주문 수, 견적 후속→견적 결과. 각 3건(배치) 미만이면 '자료 부족', 상대 변화 10% 미만이면 '변화 거의 없음', 지표 없는 유형은 '자동 측정 지표 없음'. **비교일 뿐 인과 단정 아님** |

## 12개월 데이터 질문 (축적 시 답할 수 있게 되는 것)

1. 제품별 실제 손실률과 표준 손실률 차이(원가 충당 보정).
2. 거래처별 견적 응답시간·전환율·재주문 주기.
3. 공정 조건(온도·시간)과 불량의 관계(표본 축적 후 통계 검증).
4. (A) 목표 물성별 승인까지의 실험 횟수와 기간 — ML 예측의 학습 데이터.
