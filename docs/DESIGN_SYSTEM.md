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
- (6회차 B-08) **글자 대비 4.5:1 이상**(로고 같은 큰 글자만 3:1): 7테마 모두에서 본문·흐린 글자·주 색 글자·상태 글자(`success`·`warning`·`danger`·`info`, 자기 색 5~10% 배경 위 포함)·흰 글자(주 색·상태·AI 위)·메뉴 글자를 `tests/unit/contrast.test.ts`가 `globals.css`에서 직접 읽어 검사. 이를 위해 상태색을 한 단계 진하게(success 24 120 79, warning 150 92 12, danger 180 58 40, info 40 98 196)·T5 주 색 7 112 121. `accent`·`secondary`·`highlight`는 **채움 전용**(작은 글자 금지 — 테스트가 `text-accent` 등을 막음). 실제 화면 픽셀(그림자·이미지 위 글자) 비교는 NOT RUN.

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
- 360~768px 모바일에서 가로 넘침 0(실제 모바일 컨텍스트 E2E). 기기 미리보기는 실제 390px(모바일)·1280px(PC) 프레임(DEVICE_VIEW_MATRIX).
- 기본/간편 보기 계약은 `docs/VIEW_MODE_MATRIX.md`. 간편 보기에서 화면 설명은 2줄로 줄이되(`.page-desc`) 경고·고지는 줄이지 않는다.
- DEMO 화면에는 "가상 시연 데이터"·"시안 이미지" 표기와 MIRAE AI LAB 워터마크. LIVE에는 데모 배지·시안 이미지 없음.

## 5. 경쟁 제품

다른 제품의 코드·화면 구성·디자인을 복제하지 않는다. 일반적인 UI 패턴(카드·표·탭·드로어)만 사용한다.

## 6. 헤더·메뉴·설정 계약 (v5.2 — HEADER_NAV_SETTINGS_CONTRACT)

| 항목 | 계약 | 코드 |
|---|---|---|
| 헤더 고정 정보 | 회사/서비스명, **실제 데이터 모드**(DEMO · 가상 데이터 / 실제 운영 — 앱 모드에서 유도, 고정 문자열 금지), 날짜·요일·시분초, 전체 메뉴, ⚙ 화면 설정 | `AxShell` DesktopHeader·MobileHeader, `PortalShell` 상태 줄, `DataModeBadge` |
| 시계 | `YYYY.MM.DD (요일) HH:mm:ss`, Asia/Seoul, 24시간, 1초 갱신, 탭 복귀 즉시 갱신, 마운트 후 렌더(하이드레이션 불일치 없음), 매초 읽어 주는 live region 아님, `tabular-nums` | `HeaderClock`, `useClock` |
| 좁은 폭 | 모바일: 1줄(☰·회사·모드·⚙) + 2줄(시계). PC 1280px 미만·PC+모바일의 PC 쪽: 시계·모드를 둘째 줄로. 잘림·말줄임·가로 넘침 금지(360px 포함) | Q20 테스트 |
| 데이터 갱신 시각 | 시계와 별도 필드 — 페이지 하단 제작 표시 옆(모든 기기) | `Freshness` |
| 전체 메뉴 | 왼쪽 Drawer `NavigationDrawer`(폭 min(88vw, 340px), 전체 높이, safe area), 햄버거 = 하단 `전체`(접근성 이름 "전체 메뉴 열기"), 상단: 회사·데이터 모드·현재 위치·보기 상태·화면 설정·(DEMO) 시연 제어, 가운데: PC와 같은 그룹 메뉴(`NavGroups`), 하단: 개발사 표시. 닫기·바깥·Esc·뒤로가기, 포커스 복귀, 메뉴 선택 후 뒤로가기 1회로 이전 화면 | `overlay.tsx`, `AxShell.tsx`, `PortalShell.tsx` |
| Bottom Sheet | 전체 메뉴에는 금지. 업무 입력·확인·상세 시트는 허용 | `Drawer`(업무용) |
| 화면 설정 | 같은 `ScreenSettingsPanel`: 보기 방식 · 기기 보기 · 테마 7 · 글자 크기 · 화면 움직임 · 도움말·시연. PC·모바일·AX·포털·설정 화면 동일 | `ScreenSettings.tsx` |
| 터치 | 메뉴·전체·설정 등 주요 터치 대상 44px 이상 | Q23 |

### 기본 보기 / 간편하게 보기 색

| 상태 | 배경 | 글자·아이콘 | 아이콘 |
|---|---|---|---|
| 기본 보기(선택) | `--view-std-bg` #EAF1FF | `--view-std-fg` #315B9D | 목록(LayoutList) |
| 간편하게 보기(선택) | `--view-simple-bg` #E5F5EF | `--view-simple-fg` #17654F | 단순 카드(LayoutPanelTop) — AI의 반짝임·보라와 구별 |

선택 상태 = 은은한 전체 배경 + 네 면 같은 링 + 체크 + 이름 + `aria-checked`. 미선택도 아이콘 색으로 구별. 기기 보기(PC/모바일)와 이름·아이콘이 겹치지 않는다.

## 7. 결정 우선 컴포넌트 (5회차 v5.3 UX)

| 컴포넌트 | 쓰임 | 규칙 | 코드 |
|---|---|---|---|
| 판단 요약 `DecisionStrip` | 견적 상세 | 항목마다 아이콘 + 글자 상태(충족 / 확인 필요 / 정보) — 색만으로 구분 금지. 수치는 엔진 결과만 | `Quote.tsx`, `quoteDecision.ts` |
| 진행 단계 `ProgressSteps` | 주문·작업지시 | PC: 단계 칩(완료 ✓, 현재 `aria-current="step"`), 휴대폰: "지금: … · n/N" + 막대 + 단계 목록 | `components/progress.tsx` |
| 다음 할 일 `NextStep` | 주문 | 상태마다 1개, 권한이 있으면 바로가기 버튼 | `progress.tsx`, `Order.tsx` |
| 범위 칩 | 견적·주문 목록 | 진행 중(기본) · 완료 · 전체, 개수 표시, `aria-pressed`, 선택은 ✓ 아이콘 | `Requests.tsx` |
| 관리 상자 | 취소 등 되돌리기 어려운 동작 | 화면 맨 아래 점선 상자, 주 행동 옆·고정 막대에 두지 않음 | `order-manage`, `wo-manage` |
| 탭 가장자리 흐림 | 휴대폰 가로 스크롤 탭 | 오른쪽 끝을 흐리게 해 더 있음을 표시(테두리 막대 아님) | `ui.tsx` Tabs |
| 막대 차트 값 | 좁은 폭 | 이름이 잘리면 값을 다음 줄로 내림. 기준 미달은 글자로도 표시 | `charts.tsx` HBar |
