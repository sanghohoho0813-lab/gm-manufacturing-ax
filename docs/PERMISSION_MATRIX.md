# PERMISSION_MATRIX — 역할별 권한

> 권한은 UI에서 버튼을 숨기는 것만으로 처리하지 않습니다. **모든 쓰기는 서버(또는 DEMO의 동일 명령 계층)에서 `assertCanRun`으로 검사**하고, **모든 조회 데이터는 역할별 투영(`projectDataSet`)을 거친 뒤에만** 화면으로 전달됩니다. 운영(LIVE)에서는 투영이 서버에서 실행되므로 숨긴 값(원가·원재료 단가·배합 비율·다른 거래처 정보)은 브라우저로 전송되지 않습니다.

## 데이터 범위 규칙

| 대상 | 규칙 |
|---|---|
| 회사(테넌트) | 모든 명령은 `actor.tenantId == data.tenantId` 확인. LIVE는 `app.members`에서 회사·역할을 서버가 결정(브라우저 값 불신). 레코드 JSON 안의 tenantId도 DB CHECK로 행과 일치 강제 |
| 거래처 사용자 | 자기 거래처의 요청·견적·주문·출하·샘플만. 통합 생산 시에도 자기 배정 수량만 보임(다른 고객 물량 추정 불가). 원가·원재료·배합·원장·감사로그·KPI 기준값·카운터 제거 |
| R&D 정보 | `rnd.read` 없는 역할은 과제·실험·개발 배합이 투영에서 제거(양산 BOM만 남음) |
| 금액 정보 | 원가·단가·마진 권한이 모두 없는 역할은 실증 이벤트·추천 문구의 금액 표현을 "(권한상 숨김)"으로 대체, 추천은 자기 역할 것만 |
| 승인 분리 | 저마진 견적: 제출한 관리자는 본인 승인 불가(대표만 가능, 감사기록). 실험 결과: 입력자는 검토 불가(4-eyes) |
| 재실행(replay) | 같은 요청 번호라도 **다른 사용자**가 보내면 충돌 처리, 권한 검사는 replay 전에 수행 |
| 추천 채택 | 채택이 원래 명령 권한을 넘지 못함(예: 품질 담당은 발주 추천 채택 불가) |
| 업무 완료 | 담당 역할(또는 대표·관리자)만, 승인 업무는 승인·반려로만 종료 |
| 표준 BOM | TYPE B는 대표·관리자만 승인 상태 BOM 등록, TYPE A는 초안(승인권자만 기존 양산 배합 이관). TYPE B 회사에는 연구원 역할 초대 불가 |
| 추천 연결 | 발주 생성 등에서 추천 ID를 연결(=채택)할 때도 추천의 담당 역할 규칙 적용 |
| 최초 설정·복원 | 로그인 확인 → 사용자·IP·전역 시도 제한 → 설정 코드 상수 시간 비교 순서(익명 코드 탐색 불가) |
| DB 직접 접근 | `anon`/`authenticated` 역할은 `app` 스키마 전체 권한 없음 + RLS 활성(정책 없음 = 전부 거부) |

## 권한표 (코드에서 자동 생성)

<!-- GENERATED:BEGIN -->
### 명령(쓰기) 권한 — 서버에서 매 요청 검사

| 명령 | 대표 | 공장장·관리자 | 영업·견적 | 연구원 | 생산 담당 | 품질 담당 | 자재·구매 | 거래처(고객) |
|---|---|---|---|---|---|---|---|---|
| `claim.cancel` | ✓ | ✓ | ✓ | × | × | ✓ | × | ✓ |
| `claim.close` | ✓ | ✓ | × | × | × | ✓ | × | × |
| `claim.create` | ✓ | ✓ | ✓ | × | × | ✓ | × | ✓ |
| `claim.receiveReturn` | ✓ | ✓ | × | × | ✓ | ✓ | × | × |
| `claim.setHold` | ✓ | ✓ | × | × | × | ✓ | × | × |
| `claim.start` | ✓ | ✓ | × | × | × | ✓ | × | × |
| `customer.create` | ✓ | ✓ | ✓ | × | × | × | × | × |
| `customer.update` | ✓ | ✓ | ✓ | × | × | × | × | × |
| `evidence.verify` | ✓ | × | × | × | × | × | × | × |
| `experiment.plan` | ✓ | ✓ | × | ✓ | × | × | × | × |
| `experiment.recordResult` | ✓ | ✓ | × | ✓ | × | ✓ | × | × |
| `experiment.review` | ✓ | ✓ | × | ✓ | × | × | × | × |
| `formulation.approve` | ✓ | ✓ | × | ✓ | × | × | × | × |
| `formulation.createDraft` | ✓ | ✓ | × | ✓ | × | × | × | × |
| `formulation.reject` | ✓ | ✓ | × | ✓ | × | × | × | × |
| `formulation.startTesting` | ✓ | ✓ | × | ✓ | × | × | × | × |
| `import.records` | ✓ | ✓ | × | × | × | × | × | × |
| `inspection.disposition` | ✓ | ✓ | × | × | × | ✓ | × | × |
| `inspection.record` | ✓ | ✓ | × | × | × | ✓ | × | × |
| `inventory.adjust` | ✓ | ✓ | × | × | × | × | × | × |
| `inventory.scrap` | ✓ | ✓ | × | × | × | ✓ | ✓ | × |
| `material.create` | ✓ | ✓ | × | × | × | × | ✓ | × |
| `material.updatePrice` | ✓ | ✓ | × | × | × | × | ✓ | × |
| `order.cancel` | ✓ | ✓ | × | × | × | × | × | × |
| `order.close` | ✓ | ✓ | ✓ | × | × | × | × | × |
| `order.closeRemainder` | ✓ | ✓ | × | × | × | × | × | × |
| `order.confirm` | ✓ | ✓ | ✓ | × | × | × | × | × |
| `order.readyFromStock` | ✓ | ✓ | × | × | × | × | × | × |
| `product.create` | ✓ | ✓ | × | ✓ | × | × | × | × |
| `product.update` | ✓ | ✓ | × | × | × | × | × | × |
| `project.create` | ✓ | ✓ | × | ✓ | × | × | × | × |
| `project.transfer` | ✓ | ✓ | × | ✓ | × | × | × | × |
| `project.update` | ✓ | ✓ | × | ✓ | × | × | × | × |
| `purchase.cancel` | ✓ | ✓ | × | × | × | × | ✓ | × |
| `purchase.create` | ✓ | ✓ | × | × | × | × | ✓ | × |
| `purchase.order` | ✓ | ✓ | × | × | × | × | ✓ | × |
| `purchase.receive` | ✓ | ✓ | × | × | ✓ | × | ✓ | × |
| `quote.accept` | × | × | × | × | × | × | × | ✓ |
| `quote.approve` | ✓ | ✓ | × | × | × | × | × | × |
| `quote.cancel` | ✓ | ✓ | ✓ | × | × | × | × | × |
| `quote.createFromRequest` | ✓ | ✓ | ✓ | × | × | × | × | × |
| `quote.decline` | × | × | × | × | × | × | × | ✓ |
| `quote.returnToDraft` | ✓ | ✓ | × | × | × | × | × | × |
| `quote.revise` | ✓ | ✓ | ✓ | × | × | × | × | × |
| `quote.send` | ✓ | ✓ | ✓ | × | × | × | × | × |
| `quote.submit` | ✓ | ✓ | ✓ | × | × | × | × | × |
| `quote.update` | ✓ | ✓ | ✓ | × | × | × | × | × |
| `recommendation.adopt` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | × |
| `recommendation.defer` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | × |
| `recommendation.dismiss` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | × |
| `recommendation.refresh` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | × |
| `request.answer` | ✓ | ✓ | ✓ | ✓ | × | × | × | × |
| `request.attach` | ✓ | ✓ | ✓ | ✓ | × | × | × | ✓ |
| `request.cancel` | ✓ | ✓ | ✓ | × | × | × | × | ✓ |
| `request.detach` | ✓ | ✓ | ✓ | ✓ | × | × | × | ✓ |
| `request.receive` | ✓ | ✓ | ✓ | ✓ | × | × | × | × |
| `request.reject` | ✓ | ✓ | ✓ | ✓ | × | × | × | × |
| `request.submit` | ✓ | ✓ | ✓ | × | × | × | × | ✓ |
| `sample.create` | ✓ | ✓ | ✓ | ✓ | × | × | × | × |
| `sample.feedback` | × | × | × | × | × | × | × | ✓ |
| `sample.recordFeedback` | ✓ | ✓ | ✓ | ✓ | × | × | × | × |
| `sample.ship` | ✓ | ✓ | ✓ | ✓ | ✓ | × | × | × |
| `settings.lockBaseline` | ✓ | × | × | × | × | × | × | × |
| `settings.update` | ✓ | ✓ | × | × | × | × | × | × |
| `settings.updateProcessSteps` | ✓ | ✓ | × | × | × | × | × | × |
| `shipment.cancel` | ✓ | ✓ | ✓ | × | ✓ | × | × | × |
| `shipment.confirmReceipt` | × | × | × | × | × | × | × | ✓ |
| `shipment.create` | ✓ | ✓ | ✓ | × | ✓ | × | × | × |
| `shipment.deliver` | ✓ | ✓ | ✓ | × | ✓ | × | × | × |
| `shipment.ship` | ✓ | ✓ | × | × | ✓ | × | × | × |
| `task.complete` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | × |
| `workOrder.cancel` | ✓ | ✓ | × | × | × | × | × | × |
| `workOrder.correctStep` | ✓ | ✓ | × | × | × | × | × | × |
| `workOrder.create` | ✓ | ✓ | × | × | ✓ | × | × | × |
| `workOrder.recordStep` | ✓ | ✓ | × | × | ✓ | × | × | × |
| `workOrder.release` | ✓ | ✓ | × | × | ✓ | × | × | × |
| `workOrder.reprioritize` | ✓ | ✓ | × | × | ✓ | × | × | × |

### 조회(필드) 권한 — 서버 투영(projectDataSet)에서 제거

| 항목 | 대표 | 공장장·관리자 | 영업·견적 | 연구원 | 생산 담당 | 품질 담당 | 자재·구매 | 거래처(고객) |
|---|---|---|---|---|---|---|---|---|
| `audit.read` | ✓ | ✓ | × | × | × | × | × | × |
| `cost.read` | ✓ | ✓ | ✓ | ✓ | × | × | × | × |
| `evidence.read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | × |
| `formulaLines.read` | ✓ | ✓ | × | ✓ | ✓ | ✓ | × | × |
| `internalNote.read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | × |
| `margin.read` | ✓ | ✓ | ✓ | × | × | × | × | × |
| `materialPrice.read` | ✓ | ✓ | × | ✓ | × | × | ✓ | × |
| `quotes.read` | ✓ | ✓ | ✓ | × | × | × | × | × |
| `rnd.read` | ✓ | ✓ | × | ✓ | × | ✓ | × | × |
| `settings.read` | ✓ | ✓ | × | × | × | × | × | × |
<!-- GENERATED:END -->
