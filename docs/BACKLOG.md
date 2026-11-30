# BACKLOG — 우선순위 작업 목록

> 우선순위: P0(보안·데이터 손실·허위 성과·핵심 업무 실패) > P1(계산 정확성·운영 안정성·업무 연결) > P2(전문기술·사용성·성능). 상태: TODO / DOING / DONE / BLOCKED(외부 입력).
> 완료 판정은 acceptance test가 **실제로 실행되어 통과**했을 때만. 외부 입력이 필요한 항목은 대신 수행하지 않는다.

## 열린 항목

| ID | 우선 | 항목 | 문제·가치 | 선행 조건 | Acceptance test | 상태 |
|---|---|---|---|---|---|---|
| B-01 | P0 | 실계정 LIVE 리허설(GO_LIVE B) | 로컬 격리 DB로만 검증 — 실계정 전에는 "운영 가능"이라 할 수 없음 | 고객사 명의 Supabase·Vercel 계정, 비용·배포 승인 | GO_LIVE B 체크리스트 전 항목 + `e2e:live`를 실계정 Preview에서 통과, 백업→새 공간 복원 체크섬 일치 | BLOCKED(계정·승인) |
| B-02 | P1 | 첨부파일(도면·스펙·성적서) | 고객 요청에 도면을 붙일 수 없음 | 스토리지 버킷(LIVE), 보관 정책 승인 | 비공개 버킷·서명 URL·크기/형식/확장자 검사, 다른 회사·다른 고객 파일 접근 거부 DB 테스트, 포털 업로드 E2E | TODO |
| B-03 | P1 | 부분 출하·반품 | 부족분 발생 시 재생산 또는 재고 출하만 가능 | 고객 동의 기록 방식 결정 | 주문 1건 2회 출하, 잔량·고객 표시·실제원가 배분 일치, 반품 시 재고 원장·품질 보류 연결, 상태기계 문서 재생성 | TODO |
| B-04 | P1 | 스크립트 CSP nonce + 토큰 보관 방식 | 현재 `script-src 'self' 'unsafe-inline'`(Next 인라인 부트스트랩). fetch·beacon·이미지 외부 전송은 차단되지만, **HTML 주입이 생기면 `location.href`(최상위 이동)로 sessionStorage 토큰이 유출될 수 있음**(레드팀 확인, CSP로는 막을 수 없음). 현재 코드에 사용자 입력을 HTML로 넣는 곳은 없음(React 이스케이프, `dangerouslySetInnerHTML`은 고정 부트 스크립트 1곳) | Next 미들웨어 nonce, 리프레시 토큰을 httpOnly 쿠키로 옮기는 설계 검토 | `'unsafe-inline'` 제거 후 전 경로 E2E 통과·위반 0, 주입 시나리오에서 토큰 미노출 | TODO(실데이터 입력 전 필수) |
| B-05 | P1 | CI 실행 | `.github/workflows/qa.yml`은 수동 실행 전용이며 실행 기록 없음(NOT RUN) | 사용자 승인 | Actions에서 typecheck·lint·test·test:db(Postgres 서비스)·build·e2e 통과 기록 | BLOCKED(승인) |
| B-06 | P1 | 오늘의 AX 채택 후 효과 재측정 | 7·14일 **노출→채택→실행 퍼널**은 있음(`coachReview`). 채택한 추천이 실제 지표(납기·재고·불량)를 바꿨는지 재측정하는 고리는 없음 | 실증 이벤트 기반 | 채택 후 7·14일 시점 관련 지표 재계산, "효과 미확인/개선/악화" 표시(인과 단정 금지), 가상 데이터는 시연 표기 | TODO |
| B-07 | P2 | 성능 측정 | 회사 단위 스냅샷 로드 — 대용량 응답 시간 미측정 | 합성 데이터 생성기 | 1만·5만 레코드에서 snapshot·command p95 측정 기록, 기준 초과 시 조회 API 분할(R-04) | TODO |
| B-08 | P2 | 7테마 × 전 경로 시각 QA | 현재 t1/t4/t7 대표 화면만 자동 검사 | — | 7테마 × AX·포털 주요 경로 스크린샷 비교, 대비 4.5:1 검사 | TODO |
| B-09 | P2 | LIVE 사용자 환경설정 서버 저장 | 보기 모드·테마가 브라우저별 저장 | LIVE 운영 | 구성원별 prefs 저장·복원, 다른 기기 로그인 시 유지 | TODO |
| B-10 | P2 | 시연 코스 개선 | 간편 보기·AI 버튼을 시연 코스에 반영 | — | 3분 코스에서 AI 버튼 1회·간편 보기 1회 포함, 코스 E2E | TODO |
| B-11 | P2 | (A) 샘플 피드백 → R&D 고리 | 고객 샘플 평가가 과제·후보로 돌아오는 흐름이 약함 | — | 포털 샘플 평가 입력 → 과제 이력·다음 시험 후보에 반영, 배합 정보 비노출 E2E | TODO |
| B-12 | P2 | (B) 공정 설정형 템플릿 | 기본 7공정 외 업종 템플릿(조립·가공) | — | 설정에서 공정 템플릿 선택 → 스케줄러·작업 실행 반영, 기존 데이터 영향 없음 | TODO |
| B-13 | P2 | 모듈 경계 점검 | 공통 엔진과 유형별 모듈의 의존 방향 문서화 | — | `domain/engines`가 UI·유형별 화면을 import하지 않음을 lint 규칙으로 강제 | TODO |
| B-14 | P2 | (A) 실험 200건+ 후 ML 물성 예측 검토 | 데이터 없이 예측 금지 | 실제 실험 데이터·사용 동의 | 규칙 기반 대비 검증 세트 성능 개선 증명 시에만 도입 | BLOCKED(데이터) |
| B-16 | P1 | AI·견적 분석 호출 감사 로그 | 영업이 예상 출하일 변화로 수량을 바꿔 가며 원료 소요를 추정할 여지(K-6, 레드팀) — 현재는 호출 한도(60회/분)만 | LIVE 운영 | 구성원별 호출 기록(시각·spot·수량 범위), 짧은 시간 다량 호출 경고, 감사 화면 조회, DB 테스트 | TODO |
| B-17 | P1 | 실제 휴대폰·인앱 브라우저 확인 | 자동 테스트는 모바일 컨텍스트(Chromium, 터치·모바일 UA)까지 — 실제 Android/iOS·Safari·카카오톡 인앱은 미확인 | 기기·담당자 | DEMO_SCRIPT v5.2 휴대폰 시연 4단계 + GO_LIVE v5.2 체크리스트를 실제 기기 2종 이상에서 통과, 캡처 보관 | BLOCKED(기기) |
| B-18 | P1 | 배포본 일치 확인(Q24) | 배포 승인·계정 없음 — 로컬 프로덕션 빌드까지만 확인 | 배포 승인 | `SMOKE_URL=<배포 URL> EXPECT_SHA=<커밋> npm run smoke` 통과 + 배포본에서 모바일 헤더·왼쪽 메뉴·설정·기기 전환 수동 확인 | BLOCKED(승인) |
| B-19 | P2 | LIVE 비교 미리보기의 중복 조회 | PC+모바일 비교 시 LIVE 앱 인스턴스마다 30초 조회 → 조회 3배, 미리보기 안 명령 후 바깥 화면은 최대 30초 늦게 갱신 | LIVE 운영 | 같은 탭의 인스턴스 간 갱신 신호 공유(BroadcastChannel) 또는 미리보기 중 바깥 앱 조회 일시정지, 측정 기록 | TODO |
| B-15 | P2 | LLM 문장 생성 연결 | AI 버튼 문장 품질 향상 | 과금·데이터 전송 승인 | AI_ACTION_REGISTRY §6 절차, 숫자 대조 실패 시 규칙 결과로 대체 테스트 | BLOCKED(승인) |

## 외부 입력 필요 (대표님·고객사)

- 운영 계정(Supabase·Vercel) 생성 주체·비용 승인, 외부 배포 승인 → B-01, B-05
- 지엠코리아 회사명·시각자료의 외부 시연 사용 범위 확인
- 실제 기준정보(원재료·BOM·공정·거래처) 이관 동의와 담당자 → EVIDENCE_PLAN Baseline
- LLM 연결 여부·비용·데이터 전송 범위 → B-15

## 완료 (최근)

| ID | 항목 | 근거 |
|---|---|---|
| D-v51-1 | 서버 견적 원가 분석 API(영업이 단가 없이 결과만) | `POST /api/live/analyze/quote`, `tests/db/live.test.ts` |
| D-v51-2 | AI 단일 dispatcher + LIVE 서버 AI | `src/domain/ai/actions.ts`, `tests/unit/ai-actions.test.ts` |
| D-v51-3 | 기본/간편 보기, Breadcrumb | `tests/e2e/view-mode.spec.ts` |
| D-v51-4 | Noto Sans KR 서체 계약, 편측 테두리·가장자리 막대 lint 금지, 운영 CSP | `tests/unit/design-guards.test.ts`, view-mode E2E Q13/Q15/CSP |
| D-v52-1 | v5.2 모바일 기능 동등성·기기 보기 4종·상단 시계·왼쪽 메뉴·공통 화면 설정·보기 색 | `tests/e2e-mobile/mobile.spec.ts`, `tests/e2e/v52-device.spec.ts`, LIVE 모바일 테스트 |
| D-v51-5 | v5.1 레드팀 2개 + 재검토 수정(배합 역산 차단, 코치 금액, 간편 보기 역할·접기 등) | `tests/unit/ai-redteam-v51.test.ts`, `tests/e2e/ux-redteam-v51.spec.ts`, DB 테스트 |
