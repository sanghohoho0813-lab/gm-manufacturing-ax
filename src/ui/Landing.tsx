'use client';

import Image from 'next/image';
import { portalBanner } from '@/config/assets';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Boxes, Building2, CheckCircle2, Factory, FlaskConical, Presentation, RefreshCcw, ShieldCheck, Store } from 'lucide-react';
import { TENANT_PROFILES } from '@/config/tenants';
import { THEMES } from '@/config/themes';
import { usePrefs } from './prefs';
import { startCourse } from './guide/CourseRunner';
import { cx } from './components/ui';
import { CartridgeArt, FactoryLineArt, HeroBackdrop, LabArt, PailArt } from './visuals';

const TYPE_ICON = { gm: FlaskConical, sme: Factory } as const;

export function Landing() {
  const router = useRouter();
  const { theme, set } = usePrefs();
  const profiles = [TENANT_PROFILES.gm, TENANT_PROFILES.sme];
  return (
    <div className="min-h-[100dvh] bg-canvas">
      {/* Hero */}
      <header className="relative overflow-hidden text-white">
        <HeroBackdrop />
        <div className="relative mx-auto max-w-[1240px] px-5 pb-16 pt-6 md:px-8 md:pb-24">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 ring-1 ring-[rgb(var(--wordmark))]/50">
                <span className="text-[0.8rem] font-extrabold text-[rgb(var(--wordmark))]">GM</span>
              </div>
              <div className="leading-tight">
                <div className="text-[0.95rem] font-bold tracking-wide">GM MANUFACTURING INTELLIGENCE</div>
                <div className="text-[0.72rem] text-white/70">by 미래에이아이랩 · MIRAE AI LAB</div>
              </div>
            </div>
            <span className="hidden rounded-full border border-white/25 px-3 py-1 text-[0.72rem] text-white/80 sm:inline">제안·시연용 샘플 · DEMO</span>
          </div>
          <div className="mt-12 grid items-center gap-10 md:mt-16 md:grid-cols-[1.25fr_1fr]">
            <div className="animate-fade-up">
              <p className="text-[0.85rem] font-bold tracking-wide text-[rgb(var(--wordmark))]">Manufacturing AX · Materials R&D · B2B Customer Platform</p>
              <h1 className="mt-3 text-[2.1rem] font-bold leading-[1.2] md:text-[2.9rem]">
                연구·생산·원가·고객이
                <br />
                하나의 데이터로 연결되는 제조 AX
              </h1>
              <p className="mt-4 max-w-xl text-[1rem] leading-relaxed text-white/80">
                고객 요청이 들어오면 원가·재고·생산능력을 계산해 견적과 납기를 정하고, 생산·품질·출하·실제 원가까지 같은 업무 번호로 이어집니다. 두 가지 기업 유형 중 하나를 골라 직접 눌러 보세요.
              </p>
              <div className="mt-6 flex flex-wrap gap-2">
                {['실제 계산 엔진(규칙·최적화·통계)', 'PC · Mobile · PC+Mobile', '고객 ↔ 직원 양방향 연동', '실증(Proof Event) 기록'].map((t) => (
                  <span key={t} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[0.78rem] text-white/90">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[rgb(var(--wordmark))]" /> {t}
                  </span>
                ))}
              </div>
            </div>
            <div className="relative hidden h-[320px] md:block" aria-hidden>
              <div className="absolute right-6 top-0 w-[300px] rotate-2 rounded-3xl bg-white/5 p-3 ring-1 ring-white/10 backdrop-blur">
                <LabArt className="w-full" />
              </div>
              <div className="absolute bottom-0 left-4 flex items-end gap-2">
                <CartridgeArt className="h-[170px] w-auto drop-shadow-xl" label="GS" />
                <CartridgeArt className="h-[150px] w-auto drop-shadow-xl" color="#3a3f46" label="GA" />
                <PailArt className="h-[120px] w-auto drop-shadow-xl" label="NS" />
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Type select */}
      <main id="main" className="relative mx-auto -mt-10 max-w-[1240px] px-5 pb-16 md:px-8">
        <h2 className="sr-only">기업 유형 선택</h2>
        <div className="grid gap-5 md:grid-cols-2">
          {profiles.map((p) => {
            const TIcon = TYPE_ICON[p.slug as 'gm' | 'sme'];
            return (
              <article key={p.slug} className="flex animate-fade-up flex-col overflow-hidden rounded-3xl border border-line bg-raised shadow-lift" data-testid={`type-card-${p.slug}`}>
                <div className="relative overflow-hidden bg-shell px-6 pb-5 pt-6 text-on-shell">
                  {portalBanner(p.slug) && (
                    <div className="pointer-events-none absolute -bottom-3 right-0 hidden h-36 w-56 sm:block" aria-hidden>
                      <Image src={portalBanner(p.slug)!} alt="" fill unoptimized sizes="224px" className="object-contain object-right-bottom drop-shadow-xl" />
                    </div>
                  )}
                  <div className="relative flex items-start justify-between gap-3">
                    <div className="sm:max-w-[60%]">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-on-shell/10 px-2.5 py-0.5 text-[0.72rem] font-bold text-wordmark">TYPE {p.typeCode} · {p.typeLabel}</span>
                      <h3 className="mt-2 text-[1.45rem] font-bold">{p.companyName}</h3>
                      <p className="mt-1 text-[0.86rem] text-on-shell-muted">{p.tagline}</p>
                    </div>
                    <span className={cx('flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-on-shell/10', portalBanner(p.slug) && 'sm:hidden')}>
                      <TIcon className="h-6 w-6 text-wordmark" />
                    </span>
                  </div>
                </div>
                <div className="flex flex-1 flex-col gap-5 px-6 py-5">
                  <p className="text-[0.9rem] leading-relaxed text-ink-2">{p.description}</p>
                  <div>
                    <div className="mb-2 text-[0.78rem] font-bold text-muted">주요 AX 적용 영역</div>
                    <div className="grid grid-cols-2 gap-2">
                      {p.axAreas.map((a, i) => {
                        const AreaIcon = [Boxes, ShieldCheck, Building2, RefreshCcw][i % 4];
                        return (
                          <div key={a} className="flex items-center gap-2 rounded-xl bg-soft/70 px-3 py-2.5 text-[0.86rem] font-medium text-ink">
                            <AreaIcon className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                            {a}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <ul className="flex flex-col gap-1.5">
                    {p.highlights.map((h) => (
                      <li key={h} className="flex items-start gap-2 text-[0.86rem] text-ink-2">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /> {h}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-auto grid gap-2 sm:grid-cols-2">
                    <Link href={`/${p.slug}/ax`} className="press inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-[0.92rem] font-bold text-on-primary shadow-card hover:brightness-110" data-testid={`enter-ax-${p.slug}`}>
                      내부 직원 AX <ArrowRight className="h-4 w-4" />
                    </Link>
                    <Link href={`/${p.slug}/portal`} className="press inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-line bg-raised px-4 text-[0.92rem] font-bold text-ink hover:border-primary/40" data-testid={`enter-portal-${p.slug}`}>
                      <Store className="h-4 w-4 text-g-growth" /> 고객 플랫폼
                    </Link>
                  </div>
                  <button onClick={() => startCourse(p.slug, (path) => router.push(path))} className="press inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-[0.84rem] font-medium text-primary hover:bg-soft/60" data-testid={`course-${p.slug}`}>
                    <Presentation className="h-4 w-4" /> 3~5분 컨설턴트 시연 코스로 보기
                  </button>
                  <p className="rounded-xl border border-warning/25 bg-warning/5 px-3 py-2 text-[0.74rem] leading-relaxed text-ink-2">{p.disclosure}</p>
                </div>
              </article>
            );
          })}
        </div>

        {/* How it works */}
        <section className="mt-14">
          <h2 className="text-[1.3rem] font-bold">하나의 공통 엔진, 두 가지 기업 유형</h2>
          <p className="mt-1 max-w-3xl text-[0.9rem] text-ink-2">디자인·권한·데이터 저장·견적·생산·원가·품질·실증 엔진은 공통이고, 기업 유형별로 메뉴 이름·정보 밀도·전문 모듈(소재 R&D·배합 엔진)만 달라집니다. 공정 이름과 순서는 설정에서 바꿀 수 있어 다른 제조업에도 적용할 수 있습니다.</p>
          <div className="mt-5 overflow-hidden rounded-3xl border border-line bg-raised p-5 shadow-card">
            <FactoryLineArt className="w-full" />
            <div className="mt-4 grid gap-3 md:grid-cols-3">
              {[
                ['고객 행동', '견적·샘플·개발·재주문 요청이 같은 번호로 내부 업무함에 생성'],
                ['AX 판단', '원가·재고·공정 부하·납기를 계산해 근거와 함께 추천 (LLM 미사용 규칙·최적화·통계)'],
                ['결과·실증', '생산·품질·출하·실제 원가가 고객 화면과 성과 지표(Proof Event)에 반영'],
              ].map(([t, d]) => (
                <div key={t} className="rounded-2xl bg-soft/60 p-4">
                  <div className="text-[0.92rem] font-bold">{t}</div>
                  <p className="mt-1 text-[0.82rem] text-ink-2">{d}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="mt-10 flex flex-col gap-3 rounded-3xl border border-line bg-raised p-5 shadow-card md:flex-row md:items-center md:justify-between">
          <div>
            <div className="text-[0.95rem] font-bold">화면 테마</div>
            <p className="text-[0.8rem] text-muted">7가지 공식 테마 · 모든 화면(PC·모바일·고객 플랫폼)에 같은 상태로 적용됩니다.</p>
          </div>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="테마 선택">
            {THEMES.map((t) => (
              <button key={t.id} role="radio" aria-checked={theme === t.id} onClick={() => set({ theme: t.id })} className={cx('press flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-[0.76rem]', theme === t.id ? 'border-primary ring-2 ring-primary/20' : 'border-line')}>
                <span className="flex overflow-hidden rounded-md ring-1 ring-line">{t.swatch.slice(0, 4).map((c) => <span key={c} className="h-4 w-2.5" style={{ background: c }} />)}</span>
                {t.name}
              </button>
            ))}
          </div>
        </section>
      </main>
      <footer className="border-t border-line bg-raised">
        <div className="mx-auto flex max-w-[1240px] flex-col gap-1 px-5 py-6 text-[0.78rem] text-muted md:flex-row md:items-center md:justify-between md:px-8">
          <span>© 미래에이아이랩 (MIRAE AI LAB) · GM MANUFACTURING INTELLIGENCE</span>
          <span>제안·시연용 샘플이며 실제 도입 성과나 실제 기업 데이터를 나타내지 않습니다.</span>
        </div>
      </footer>
    </div>
  );
}
