# DESIGN_SYSTEM — 디자인·서체 계약 (v5.1)

> 원칙: 단순·고급·정보 우선(과밀 금지). 상태는 색만이 아니라 **아이콘·문구**로 전달한다. 코드: `src/app/globals.css`, `tailwind.config.ts`, `src/config/themes.ts`, `src/ui/components/*`.

## 1. 서체 (FONT INVENTORY)

| 항목 | 값 |
|---|---|
| 서체 | **Noto Sans KR** 단일 (`@fontsource/noto-sans-kr`, SIL Open Font License 1.1) |
| 배포 | self-host WOFF2 (외부 CDN 없음 → CSP `font-src 'self'` 유지) |
| 포함 굵기 | 400 · 500 · 600 · 700 · 800 (사용 굵기만) |
| 대체 순서 | `'Noto Sans KR', 'Noto Sans CJK KR', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif` (`--font-sans`) |
| 합성 금지 | `font-synthesis: none` — 없는 굵기를 브라우저가 가짜로 만들지 않음 |
| 상속 | `button, input, select, textarea { font: inherit }`, `svg text { font-family: var(--font-sans) }` |
| 숫자 | `.num`/`.tabular` = `tabular-nums` (표·금액 정렬) |
| 크기 | 루트 `--font-scale` 17/19/21px(AX), 포털 16.5/18/20px — 설정 › 글자 크기 |
| 검증 | `tests/e2e/view-mode.spec.ts` Q13: 한글 글리프에 대해 각 굵기 `document.fonts.check` 통과, 폼·SVG 상속 확인 |

### 굵기 위계

| 용도 | 굵기 |
|---|---|
| 본문·표 값 | 400 |
| 보조 라벨·탭 | 500 |
| 카드 제목(CardHeader) | 600 |
| 화면 제목·KPI 숫자·버튼 | 700 |
| 랜딩 대표 문구 등 극소수 강조 | 800 |

## 2. 색 토큰과 테마

- 모든 색은 CSS 변수(RGB 채널) → Tailwind 토큰(`ink`, `ink-2`, `muted`, `line`, `canvas`, `raised`, `soft`, `primary`, `success`, `warning`, `danger`, `ai`, `ai-2`).
- 테마 7종: t1 Deep Navy Blue · t2 Navy Gold · t3 Emerald Gold · t4 Forest Sage · t5 Deep Teal · t6 Onyx Gold · t7 Pure White.
- **AI 색**(`--ai` 보라, `--ai-2` 남색)은 테마와 무관하게 고정 — AI 자리임을 어디서나 알아보게 함. AI 버튼은 registry 위치에만(AI_ACTION_REGISTRY).
- 빨강(`danger`)은 오류·위험 전용, 장식에 쓰지 않음.

## 3. 테두리 규칙 — 편측 강조 테두리 영구 금지

| 허용 | 금지 |
|---|---|
| 박스 전체에 같은 색 테두리(`border border-ink/[0.14]` 등) | 박스 한쪽만 색칠된 테두리(`border-l-4 border-primary` 등) |
| 배경 톤·아이콘·배지·문구로 상태 표시 | `before:`/`after:` 의사 요소로 만든 얇은 세로·가로 막대 |
| 표 행 구분선(`border-b border-line`, 중립색) | 인라인 스타일 `borderLeft*` 등 |

**강제 장치**
- ESLint `no-restricted-syntax`(`eslint.config.mjs`): 한쪽 굵은/색 테두리 클래스, 의사 요소 막대, 인라인 편측 테두리 스타일을 오류로 처리 — `tests/unit/design-guards.test.ts`가 규칙 자체를 검사.
- E2E Q15: 대시보드·포털·AI 패널에서 테마 t1/t4/t7 × 기본/간편 보기의 **계산된 스타일**을 검사해 편측 강조가 없음을 확인.

**명시적 예외(구조선, 강조 아님)** — 추가 시 여기에 사유를 기록한다.
1. 탭의 활성 밑줄 (`src/ui/components/ui.tsx` Tabs)
2. 인쇄 문서(TDS/COA) 레터헤드 구분선 (`src/ui/portal/screens/Documents.tsx`)

## 4. 레이아웃·밀도

- 카드 간격·모서리(rounded-xl/2xl) 통일, 그리드 자식 `min-width: 0`(넘침 방지).
- 390px 모바일에서 가로 넘침 0(E2E), PC/Mobile/PC+Mobile 미리보기는 실제 390px 프레임.
- 기본/간편 보기 계약은 `docs/VIEW_MODE_MATRIX.md`. 간편 보기에서 화면 설명은 2줄로 줄이되(`.page-desc`) 경고·고지는 줄이지 않는다.
- DEMO 화면에는 "가상 시연 데이터"·"시안 이미지" 표기와 MIRAE AI LAB 워터마크. LIVE에는 데모 배지·시안 이미지 없음.

## 5. 경쟁 제품

다른 제품의 코드·화면 구성·디자인을 복제하지 않는다. 일반적인 UI 패턴(카드·표·탭·드로어)만 사용한다.
