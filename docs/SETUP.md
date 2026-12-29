# SETUP — 설치 가이드 (총 4단계)

> 대상: 개발자가 아닌 운영 담당자도 따라 할 수 있도록 순서대로 적었습니다.
> **시연(DEMO)만 할 경우 0단계만 하면 됩니다.** 운영(LIVE)은 1~4단계를 모두 해야 합니다.

## 0단계 — 시연(DEMO) 실행 (DB 불필요)

```bash
npm ci
```

```bash
npm run build && npm start
```

- 브라우저에서 `http://localhost:3000` → 기업 유형 선택(TYPE A 지엠코리아 제안 샘플 / TYPE B 가상 중소 제조기업).
- 데이터는 **브라우저 저장소(localStorage)** 의 가상 시연 데이터입니다. 다른 사람·다른 기기와 공유되지 않습니다.
- 시연 초기화: AX 화면 → 가이드 → "시연 데이터 초기화" (또는 설정 → 데이터).
- Vercel 배포 시 환경변수 없이 배포하면 DEMO로 동작합니다(외부 배포는 승인 후 진행).

## 1단계 — Supabase 프로젝트 준비 (운영 계정 필요)

1. Supabase에서 새 프로젝트를 만듭니다(지역: Seoul 권장).
2. Authentication → Providers → Email 사용(비밀번호 로그인). "Confirm email"은 회사 정책에 맞게.
3. 대표 계정을 Authentication → Users → **Add user**(초대 또는 비밀번호 설정)로 만듭니다.
4. 아래 값을 메모합니다(값은 채팅·문서에 붙여 넣지 말고 환경변수에만 입력).
   - Project URL → `NEXT_PUBLIC_SUPABASE_URL`
   - anon public key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - JWT Secret(레거시 프로젝트인 경우) → `SUPABASE_JWT_SECRET` (비대칭 키 프로젝트는 비워 두면 JWKS로 검증)
   - Database connection string(Transaction pooler, `?sslmode=require`) → `DATABASE_URL`

## 2단계 — DB 마이그레이션 적용

Supabase SQL Editor에서 아래 파일을 **번호 순서대로** 실행합니다. 모든 파일은 다시 실행해도 안전합니다(idempotent).

| 순서 | 파일 | 내용 |
|---|---|---|
| 1 | `supabase/migrations/001_base_schema.sql` | `app` 스키마, 테넌트·구성원·기록·재고원장·실증이벤트·감사로그·명령(중복방지)·첨부·최초설정 테이블 |
| 2 | `supabase/migrations/002_indexes_integrity.sql` | 인덱스, 상태값 검증, 버전 증가 강제, 생산 게이트, append-only, 재고·LOT 음수 금지(커밋 시) |
| 3 | `supabase/migrations/003_rls.sql` | RLS 활성 + anon/authenticated 권한 회수(브라우저 키로는 아무것도 못 읽음) |
| 4 | `supabase/migrations/004_no_seed.sql` | 운영에는 시연 데이터를 넣지 않음(기록만) |
| 5 | `supabase/migrations/005_partial_shipment.sql` | (6회차) 주문 상태 `partially_shipped`(분할 출하) 허용 — 상태 검증 함수 교체 |
| 6 | `supabase/migrations/006_ai_calls.sql` | (6회차) AI·견적 분석 호출 기록 표 `app.ai_calls`(추가만 가능, RLS·권한 회수) |
| 7 | `supabase/migrations/007_ai_calls_tenant_key.sql` | (6회차 악마판사) `app.ai_calls` 기본키를 회사별 `(tenant_id, id)`로 — 백업을 새 회사로 복원할 때 원본 기록과 충돌하지 않음. 백업 파일에 AI 호출 기록 포함(건수 검증) |
| 8 | `supabase/migrations/008_quality_claims.sql` | (6회차) 품질 클레임 기록 `claims` 컬렉션 허용·상태 검증 |
| 9 | `supabase/migrations/009_attachments.sql` | (6회차 B-02) 고객 요청 첨부 파일 내용 표 `app.attachment_blobs`(서버만 접근, RLS·권한 회수, 3MB·형식 검사, 크기 일치 검사) |
| 10 | `supabase/migrations/010_member_prefs.sql` | (6회차 B-09) 구성원별 화면 설정 표 `app.member_prefs`(테마·글자·움직임·기본/간편 보기만, 서버만 접근, RLS·권한 회수, 1KB 상한, 구성원 삭제 시 함께 삭제). 회사 백업에는 포함하지 않음 |

확인: SQL Editor에서 `select * from app.schema_migrations;` → 10행(001~010).

## 3단계 — 환경변수 설정 후 LIVE 빌드·배포

`.env.example`의 이름대로 값을 넣습니다(Vercel: Project → Settings → Environment Variables).

| 이름 | 필수 | 설명 |
|---|---|---|
| `NEXT_PUBLIC_APP_MODE` | ✓ | `LIVE` |
| `DATABASE_URL` | ✓ | 서버 전용. 절대 `NEXT_PUBLIC_` 접두사 금지 |
| `NEXT_PUBLIC_SUPABASE_URL` | ✓ | 로그인 설정 확인용(브라우저는 Supabase에 직접 접속하지 않음 — 6회차 B-04) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | ✓ | 위와 같음(공개 키) |
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` | △ | 서버가 로그인을 대신 처리할 때 쓰는 값. 비우면 위 `NEXT_PUBLIC_` 값을 사용 |
| `SUPABASE_JWT_SECRET` | △ | 레거시 HS256 프로젝트만. 비우면 JWKS 검증 |
| `SETUP_CODE` | ✓ | 12자 이상 임의 문자열. 최초 설정·복원에만 사용, 설정 후 교체 |

- **로그인 방식(6회차 B-04)**: 비밀번호는 이 서비스 서버(`/api/auth/login`)로 보내고, 서버가 Supabase Auth와 통신합니다. 갱신용 토큰은 **페이지 스크립트가 읽을 수 없는 쿠키**(HttpOnly·SameSite=Strict·`/api/auth` 전용, https에서는 Secure)에만 있고, 화면은 1시간짜리 접근 토큰을 **메모리에만** 둡니다(브라우저 저장소 사용 안 함). 12시간 사용하지 않으면 다시 로그인. 탭을 닫아도 로그인이 유지되므로 **공용 PC에서는 화면 오른쪽 위(휴대폰은 왼쪽 메뉴)의 `로그아웃`** 을 사용합니다.
- 하나라도 빠지면 화면에 **"운영 설정이 완료되지 않았습니다 + 누락된 이름"** 이 표시되고 API는 503을 반환합니다. 시연 데이터로 대체하지 않습니다.
- LIVE 빌드에서는 시연 경로(`/gm`, `/sme`)가 차단되고, 기업 유형 전환·역할 전환·시연 초기화가 없습니다.

## 4단계 — 최초 설정(1회)과 기준정보 입력

1. `/live/login`에서 1단계의 대표 계정으로 로그인.
2. `/live/setup`에서 `SETUP_CODE`, 회사명, 회사 주소(영문), 기업 유형, 대표자 이름 입력 → 회사 생성(이후 다시 실행 불가).
3. AX → 설정 → **데이터** 탭:
   - CSV 가져오기: 원재료(코드·이름·단가·단위·공급사·분류), 거래처. 한 행이라도 오류면 아무것도 저장하지 않습니다.
   - 제품·기준 BOM 등록: TYPE B는 현재 표준 BOM을 등록자 책임으로 승인 상태 등록, TYPE A는 초안(시험·승인 후 생산) 또는 승인권자의 "기존 양산 배합 이관".
   - 구성원 초대: Supabase Auth에 사용자 생성 → 사용자 ID(UUID)와 역할 등록(거래처 사용자는 거래처 지정).
   - 초기 재고: 구매 → 발주 → 입고로 등록(원장에 기록) 또는 재고 조정.
4. 설정 → 공정: 회사 공정 순서·능력·비용 확인. 설정 → 실증: 도입 전 실측값이 있으면 Baseline 잠금(잠그면 변경 불가).

## 개발자용 검증 명령

```bash
npm run qa
```

- `npm run test:db`는 로컬 격리 Postgres(`TEST_PG_ADMIN_URL`, 기본 `postgres://postgres@127.0.0.1:54329/postgres`)가 필요합니다. 연결이 안 되면 테스트는 "NOT RUN"으로 건너뜁니다.
- `npm run e2e:live`는 별도 LIVE 빌드(`.next-live`)와 격리 DB(`gmx_e2e_live`)를 만들어 실제 브라우저로 검증합니다. **운영 DB 주소를 넣지 마세요**(호스팅 DB 주소는 코드에서 거부).
