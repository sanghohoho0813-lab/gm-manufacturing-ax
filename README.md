# GM MANUFACTURING INTELLIGENCE

제조기업 AX + 소재 R&D + B2B 고객 플랫폼 — 하나의 코드베이스로 두 기업 유형을 지원합니다.
개발: **미래에이아이랩 (MIRAE AI LAB)** · 기준: AX Platform Unified Design & Development System v5.0

> ⚠️ **제안·시연용 샘플**: TYPE A(㈜지엠코리아) 화면의 배합비·제조조건·원재료 가격·시험결과·거래처·재무 수치는 모두 **가상 데이터**이며 실제 회사 정보가 아닙니다. 실제 도입·성과 사례가 아닙니다. TYPE B는 가상 기업입니다.

| 유형 | 대상 | 핵심 |
|---|---|---|
| TYPE A | 연구개발형 소재 제조기업 | R&D 과제·실험(4-eyes)·배합·원가 엔진·승인 배합만 생산·소재 찾기 포털 |
| TYPE B | 일반 중소 제조기업(10~30억) | 대표 대시보드·견적 원가/납기·생산계획·재고·품질·고객 포털 |

## AI 버튼

AX 화면의 보라색 **AI 버튼 8곳**(경영 브리핑·오늘의 의사결정·생산 브리핑·견적 코멘트·품질 브리핑·구매 브리핑·시험 우선순위·회신 초안)은 AI의 역할이 정의된 자리입니다. 지금은 규칙 기반 엔진이 실제 데이터로 결론·근거·결정 사항·초안을 만들고, 승인 후 같은 버튼에 서버 전용 LLM을 연결합니다(설정 → AI 상태).

## 빠른 시작 (시연)

```bash
npm ci
```

```bash
npm run build && npm start
```

`http://localhost:3000` → 기업 유형 선택. 데이터는 브라우저에만 저장되는 가상 데이터입니다.

## 운영(LIVE)

`docs/SETUP.md`(총 4단계) → `docs/GO_LIVE.md`. 환경변수 이름은 `.env.example`.

## 검증

```bash
npm run qa
```

- 단위·통합 `npm test` · DB(격리 Postgres) `npm run test:db` · E2E `npm run e2e` · LIVE E2E `npm run e2e:live` · 스모크 `npm run smoke`
- 결과와 점수: `docs/QA_REPORT.md`

## 문서

| 문서 | 내용 |
|---|---|
| [PROJECT_SPEC](docs/PROJECT_SPEC.md) | 전략·범위·KPI·AI 방법·시그니처 |
| [PROJECT_STATE](docs/PROJECT_STATE.md) | 현재 상태·이슈·사용자 작업 |
| [DECISIONS](docs/DECISIONS.md) | 설계 결정 |
| [QA_REPORT](docs/QA_REPORT.md) | 테스트·레드팀·점수 |
| [RECOMMENDATIONS](docs/RECOMMENDATIONS.md) | 다음 단계 |
| [DATA_DICTIONARY](docs/DATA_DICTIONARY.md) · [STATE_MACHINE](docs/STATE_MACHINE.md) · [PERMISSION_MATRIX](docs/PERMISSION_MATRIX.md) | 데이터·상태·권한 |
| [ROUTE_INVENTORY](docs/ROUTE_INVENTORY.md) | 화면 목록 |
| [EVIDENCE_PLAN](docs/EVIDENCE_PLAN.md) · [AX_COACH_PLAN](docs/AX_COACH_PLAN.md) · [PROOF_EVENT_SCHEMA](docs/PROOF_EVENT_SCHEMA.md) | 실증 |
| [DEMO_SCRIPT](docs/DEMO_SCRIPT.md) | 3~5분 시연 대본 |
| [SETUP](docs/SETUP.md) · [GO_LIVE](docs/GO_LIVE.md) | 설치·운영 전환 |

## 기술

Next.js 15 · React 19 · TypeScript · Tailwind · Postgres(Supabase 호환) · jose(JWT) · Vitest · Playwright
