# CLAUDE.md — GM MANUFACTURING INTELLIGENCE 작업 계약

> 이 파일은 모든 개발 세션의 진입 규칙입니다. 상세 목표는 `PROJECT_MASTER_PLAN.md`, 현재 상태는 `docs/PROJECT_STATE.md`.
> 적용 기준: **미래AI랩 AX + Platform Unified Design & Development System v5.2** (v5.1·v5.0·v4.1 이하 상세 규칙 계승, 충돌 시 v5.2 → v5.1 → v5.0 → v4.1 순).
> 기준서 원문은 다른 고객사 정보가 포함되어 있어 **저장소에 커밋하지 않는다** — 이 프로젝트에 필요한 규칙은 아래와 연결 문서에 정리되어 있다.

## 1. 정체성 (변경 금지)

- 서비스: **GM MANUFACTURING INTELLIGENCE** · 개발: 미래에이아이랩(MIRAE AI LAB) · 유형: Manufacturing AX + Materials R&D + B2B Customer Platform
- 하나의 코드베이스, 두 제조기업 유형 (`src/config/tenants.ts` 프로필 기반 — 별도 프로그램·저장소로 복제 금지)

| 식별자 | 기업 | type | 성격 |
|---|---|---|---|
| `gm` | TYPE A 지엠코리아 (제안용 맞춤 시연 샘플) | `materials_rnd` | 실리콘·실란트·기능성 소재, R&D·소재기술 중심 고급 제조 AX |
| `sme` | TYPE B 누리실링산업 (가상 중소기업, 연매출 10~30억 가정) | `general_mfg` | 범용 제조 AX — 다른 제조업 대표에게 적용 가능성을 보여주는 영업용 샘플 |

- 기준서의 Commerce/Booking "TYPE A/B"와 이 프로젝트의 기업 유형 A/B는 **다른 개념**이다.
- 지엠코리아의 실제 배합비·원가·거래처·재무·시험결과는 없다 → 모든 수치는 **가상 시연 데이터**로 표시. 실제 회사명·자료의 외부 사용 범위는 사전 확인.

## 2. 필수 참조 문서

| 문서 | 용도 |
|---|---|
| `PROJECT_MASTER_PLAN.md` | 궁극 목표, 두 유형의 발전 방향, 단계·완료 기준, 영구 금지 |
| `docs/PROJECT_STATE.md` | 현재 브랜치·커밋·단계·결함·다음 작업·재개 지점 |
| `docs/BACKLOG.md` | 우선순위·acceptance test·외부 입력 |
| `docs/DECISIONS.md` | 설계 결정(WHY / WHY NOT / REVISIT) |
| `docs/QA_REPORT.md` | Q01~Q17 결과·점수(검증 항목만)·NOT RUN |
| `docs/AI_ACTION_REGISTRY.md` | AI 버튼 8개 계약(코드 `src/config/aiSpots.ts`에서 생성) |
| `docs/VIEW_MODE_MATRIX.md` | 기본/간편 보기 화면별 계약 |
| `docs/MOBILE_PARITY_MATRIX.md` | (v5.2) 역할별 PC 진입 ↔ 모바일 진입 대조, 예외·testId |
| `docs/DEVICE_VIEW_MATRIX.md` | (v5.2) 실제 기기/미리보기 상태표(from→to), 복귀 경로, 상태 보존 |
| `docs/PERMISSION_MATRIX.md`, `docs/STATE_MACHINE.md` | 권한·상태 (코드에서 생성, 테스트로 동기화) |
| `docs/ROUTE_INVENTORY.md`, `docs/DATA_DICTIONARY.md`, `docs/DESIGN_SYSTEM.md` | 화면·데이터·디자인/서체 |
| `docs/SETUP.md`, `docs/GO_LIVE.md`, `docs/DEMO_SCRIPT.md`, `docs/EVIDENCE_PLAN.md`, `docs/AX_COACH_PLAN.md` | 설치·운영 전환·시연·실증 |

## 3. 코드 구조 (어디를 고치나)

- 계산·규칙 SSOT: `src/domain/engines/*` (원가·재고·스케줄·통합생산·품질·배합·KPI), 상태기계 `src/domain/stateMachines.ts`, 권한·투영 `src/domain/permissions.ts`
- 모든 쓰기: 명령 계층 `src/application/execute.ts` + `handlers/*` (권한 → 중복방지 → 상태기계 → 트랜잭션). 화면에서 직접 데이터 수정 금지.
- 의존 방향(B-13, lint로 강제): `src/domain`·`src/application`은 UI·라우트·서버·DB 어댑터·시드·React/Next를 import하지 않는다(DEMO·LIVE 공용 규칙).
- AI: `src/config/aiSpots.ts`(registry·역할) → `src/domain/ai/actions.ts`(단일 dispatcher, DEMO 어댑터·LIVE 서버 공용) → `briefings.ts`(규칙 엔진). 숫자는 엔진에서만.
- LIVE: `supabase/migrations/*`, `src/infrastructure/pg/*`, `src/server/liveApi.ts`, `src/app/api/live/[...path]/route.ts`. DEMO 데이터는 브라우저 localStorage.
- UI: `src/ui/*` (보기 모드 `src/ui/shell/ViewMode.tsx`, 환경설정 `src/ui/prefs.tsx`).
- 쉘(v5.2): 기기 보기 `src/ui/shell/device.tsx`(useDevice·DeviceStage·호스트 막대), 헤더 시계 `HeaderClock.tsx`, 공통 화면 설정 `ScreenSettings.tsx`, 메뉴 정의 `AxShell.tsx`의 `NavGroups`(PC 사이드바와 모바일 왼쪽 메뉴가 같은 것을 씀), 왼쪽 메뉴 `overlay.tsx`의 `NavigationDrawer`.

## 4. 실행·검증 명령

```bash
npm run typecheck && npm run lint && npm test
```

```bash
npm run test:db
```

```bash
npm run build && npm run e2e
```

```bash
npm run e2e:live
```

```bash
npx playwright test --project=mobile --trace off
```

- DB 테스트·LIVE E2E는 로컬 격리 Postgres(`127.0.0.1:54329`)가 필요. 없으면 **NOT RUN**으로 기록(통과로 쓰지 않음).
- `npm run e2e`는 PC 프로젝트와 **실제 모바일 컨텍스트 프로젝트(mobile: 터치·모바일 UA)**를 모두 실행한다. PC의 390px iframe 미리보기 검사는 실기기 검증이 아니다. 실제 Android/iOS·인앱 브라우저 확인은 수동 증거가 없으면 NOT RUN.
- 재빌드 후에는 남은 서버를 **포트로** 종료하고 테스트(`fuser -k 3200/tcp`; 오래된 청크 → 빈 화면·전체 실패).
- 문서 표(권한·상태·AI registry)는 `GEN_DOCS=1 npx vitest run tests/unit/docs-sync.test.ts`로 재생성, 일반 테스트가 불일치를 잡는다.

## 5. "다음 단계 고도화해줘" 영구 해석 (8 PASS)

짧은 지시도 실제 개발 명령이다: **PASS1 현재 상태 조사**(브랜치·커밋·문서·실제 테스트, 문서의 "완료"를 그대로 믿지 않음, **모바일 동등성·기기 복귀부터 확인**) → **PASS2 목표 대비 GAP**(제조 핵심기술·R&D·업무 연결·수익성·정합성·보안·고객 플랫폼·운영·UX·AI·QA·성능·확장성) → **PASS3 범위 선정**(우선순위: ①보안·데이터 손실·허위 성과·핵심 업무 실패 ②원가·재고·수량·생산·R&D 판단 정확성 ③운영 안정성·업무 연결 ④제조·소재 핵심기술 ⑤수주·반복주문 ⑥디자인·사용성 ⑦성능·확장성) → **PASS4 실제 구현**(TODO로 대체 금지) → **PASS5 독립 악마판사**(가능하면 별도 에이전트; 실제 전문가 검증으로 표현 금지) → **PASS6 P0/핵심 P1 수정·재검토·회귀 테스트화** → **PASS7 마지막 코드 기준 전체 회귀(Q01~Q17)** → **PASS8 문서·상태 갱신과 보고**(12개 항목, 시작·종료 시각).

## 5-1. v5.2 모바일·기기 계약 (모든 회차에서 유지 — 깨지면 해당 요구 완료 선언 불가)

- **기능 동등성**: 같은 역할이면 화면 크기 때문에 기능을 잃지 않는다. PC에서 화면 폭으로 숨기는 요소는 모바일 대체 진입점(왼쪽 메뉴·⚙ 화면 설정·카드)을 함께 만든다. 새 메뉴·버튼·화면을 추가하면 `docs/MOBILE_PARITY_MATRIX.md`와 mobile 테스트를 같이 고친다.
- **기기 보기**: 실제 기기에 맞게 / PC / 모바일 / PC+모바일을 PC와 휴대폰 모두에서 고를 수 있고, 모든 미리보기에 호스트 막대(전체 선택지 + 미리보기 종료)가 남는다. 미리보기 안의 선택은 호스트에 요청만 한다(재귀 금지). 전환해도 앱은 같은 위치에 마운트되어 입력·검색·탭이 유지된다.
- **헤더**: AX·포털, PC·모바일, 모든 보기에서 실제 데이터 모드(DEMO/실제 운영)와 `YYYY.MM.DD (요일) HH:mm:ss`(Asia/Seoul, 초 단위) 시계를 상단 고정 영역에 표시. 메뉴 안에만 두거나 잘리게 두지 않는다. `· DEMO` 같은 고정 문자열 금지.
- **전체 메뉴**: 햄버거와 하단 `전체`는 같은 **왼쪽** 메뉴(NavigationDrawer)를 연다. Bottom Sheet 금지. PC 사이드바와 같은 그룹·순서·권한·현재 위치. 닫기·바깥·Esc·뒤로가기로 닫힘.
- **화면 설정**: PC·모바일·AX·포털이 같은 `ScreenSettingsPanel`(보기 방식·기기 보기·테마 7·글자·움직임·도움말). 기본 보기=은은한 블루, 간편하게 보기=민트·틸 + 아이콘·글자·체크·aria(색만으로 구분 금지).
- **검증**: Q18~Q24(모바일 동등성·기기 왕복·헤더 시계·왼쪽 메뉴·설정·모바일 시각·배포 일치)를 Q01~Q17과 함께 매 회차 실행. 배포 확인은 승인된 범위에서만, 아니면 NOT RUN.

## 6. 절대 규칙 (요약 — 전체는 PROJECT_MASTER_PLAN.md §9)

- 기존 정상 기능 삭제·전면 재개발 금지, 두 유형 데이터 혼합 금지, LIVE에서 데모 데이터로 자동 전환 금지.
- 미승인 배합·제조조건 생산 금지, 실험 없는 물성·안전성 예측 금지, 규칙 기반을 학습형 AI로 과장 금지, 장식용 AI 버튼 금지.
- 편측 강조 테두리·가장자리 막대 금지(lint 규칙 + E2E로 강제), Noto Sans KR 단일 서체, 간편 보기에서 기능·권한·데이터·필수 고지 손실 금지.
- 화면 폭을 이유로 기능 삭제·숨김 금지(대체 진입점 필수), 기기 보기 전환 후 복귀 불가 금지, 전체 메뉴 Bottom Sheet 금지, 시계를 메뉴 안에만 두기 금지.
- 허위 개선율·가상 데이터를 실제 성과로 표현 금지, 테스트 삭제·기준 약화·허위 통과 보고 금지, 점수 부풀리기 금지.
- **승인 필요**: 운영 DB 변경, 외부 배포·공개, 과금(외부 AI API 포함), 개인정보·영업비밀 외부 전송, 비가역 삭제, 사업 범위 변경. 비밀키·다른 고객사 정보 커밋 금지.
- 커밋·푸시는 지정 작업 브랜치에만. PR은 요청 시에만.
