'use client';

import { ViewToggle } from '../shell/ViewMode';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeftRight, Briefcase, FileText, Home, LayoutGrid, Menu, Search, UserRound } from 'lucide-react';
import { useTenant } from '../data/TenantProvider';
import { Badge, cx, DemoBadge } from '../components/ui';
import { Modal, NavigationDrawer } from '../components/overlay';
import { HeaderClock } from '../shell/HeaderClock';
import { ScreenSettingsButton, ScreenSettingsHost, ViewStatus, openScreenSettings } from '../shell/ScreenSettings';
import { DataModeBadge } from '../shell/AxShell';
import { SignOutButton } from '../live/SignOutButton';
import { DeviceStage, DeviceSwitch } from '../shell/device';
import { useInFrame } from '../shell/hooks';
import { CourseRunner } from '../guide/CourseRunner';

export function usePortalHref() {
  const { base } = useTenant();
  return (to: string) => `${base}/portal${to ? (to.startsWith('/') ? to : `/${to}`) : ''}`;
}

/** Demo control bar: visible to the presenter only (DEMO). Real customers never see AX entry points. */
function DemoBar() {
  const { customers, member, setMember, base, mode, profile } = useTenant();
  if (mode !== 'DEMO') return null;
  // v5.3: on phones this bar is folded into the full menu's "시연 도구" (customer switch) — the header
  // keeps the DEMO data-mode badge, so the disclosure never disappears and the header is one bar shorter.
  return (
    <div className="no-print hidden flex-wrap items-center justify-between gap-2 bg-ink px-4 py-1.5 text-[0.74rem] text-white/80 md:flex" data-testid="portal-demo-bar">
      <div className="flex items-center gap-2">
        <DemoBadge className="border-white/20 bg-white/10 text-white" label="시연 모드" />
        <span className="hidden whitespace-nowrap text-white/70 md:inline" title={profile.disclosure}>{profile.slug === 'gm' ? '제안 샘플 · 실제 회사 데이터 아님' : '가상 기업 · 제안 샘플'}</span>
        <label className="inline-flex items-center gap-1">
          <UserRound className="h-3.5 w-3.5" />
          <span className="sr-only">시연 거래처</span>
          <select value={member.id} onChange={(e) => setMember(e.target.value)} className="rounded bg-white/10 px-1.5 py-0.5 text-white" data-testid="customer-switch">
            {customers.map((m) => (
              <option key={m.id} value={m.id} className="text-ink">
                {m.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {/* on phones these three are in the full menu (Business AX, 기업 유형 선택) and ⚙ 화면 설정 (기기 보기) */}
      <div className="hidden items-center gap-3 md:flex">
        <Link href={`${base}/ax`} className="inline-flex items-center gap-1 font-bold text-white hover:underline" data-testid="to-ax">
          <Briefcase className="h-3.5 w-3.5" /> Business AX 보기
        </Link>
        <Link href="/" className="inline-flex items-center gap-1 hover:underline" data-testid="portal-to-select">
          <ArrowLeftRight className="h-3.5 w-3.5" /> 기업 유형 선택
        </Link>
        <DeviceSwitch />
      </div>
    </div>
  );
}

/** The presenter's demo controls, also inside the full menu on phones (same functions as the demo bar). */
function DemoControls({ onGo }: { onGo: (to: string) => void }) {
  const { customers, member, setMember, base } = useTenant();
  return (
    <div className="space-y-2" data-testid="drawer-demo">
      <label className="flex items-center gap-2 text-[0.8rem]">
        <span className="shrink-0 text-ink-2">시연 거래처</span>
        <select value={member.id} onChange={(e) => setMember(e.target.value)} className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-line bg-raised px-2 text-[0.82rem]" data-testid="drawer-customer-switch">
          {customers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => onGo(`${base}/ax`)} className="press inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-line px-3 text-[0.84rem]" data-testid="drawer-to-ax"><Briefcase className="h-4 w-4" /> Business AX 보기</button>
        <button type="button" onClick={() => onGo('/')} className="press inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-line px-3 text-[0.84rem]" data-testid="drawer-portal-to-select"><ArrowLeftRight className="h-4 w-4" /> 기업 유형 선택</button>
      </div>
    </div>
  );
}

function FutureSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { profile } = useTenant();
  const [sel, setSel] = useState<string | null>(null);
  const item = profile.portal.futureExpansion.find((f) => f.key === sel);
  return (
    <Modal open={open} onClose={() => { setSel(null); onClose(); }} title={item ? item.label : '향후 확장 (Next Phase)'} size="md" testId="future-sheet">
      {!item ? (
        <ul className="space-y-2">
          {profile.portal.futureExpansion.map((f) => (
            <li key={f.key}>
              <button onClick={() => setSel(f.key)} className="hover-lift press w-full rounded-xl border border-dashed border-line p-3.5 text-left">
                <div className="flex items-center gap-2 font-bold">{f.label} <Badge tone="neutral">향후 확장</Badge></div>
                <p className="text-[0.82rem] text-ink-2">{f.summary}</p>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="space-y-3">
          <Badge tone="neutral">향후 확장 · 현재 미구현</Badge>
          <p className="text-[0.9rem] text-ink-2">{item.summary}</p>
          <ul className="list-disc space-y-1 pl-5 text-[0.86rem]">{item.features.map((x) => <li key={x}>{x}</li>)}</ul>
          <p className="text-[0.78rem] text-muted">이 기능은 현재 제공 범위에 포함되지 않은 확장 방향입니다. 실제 도입 범위는 계약으로 정합니다.</p>
          <button className="text-[0.84rem] text-primary underline" onClick={() => setSel(null)}>목록으로</button>
        </div>
      )}
    </Modal>
  );
}

export function PortalShell({ children }: { children: ReactNode }) {
  const { profile, member, ds, mode } = useTenant();
  const href = usePortalHref();
  const pathname = usePathname();
  const inFrame = useInFrame();
  const [menu, setMenu] = useState(false);
  const [future, setFuture] = useState(false);
  useEffect(() => {
    const on = () => setFuture(true);
    window.addEventListener('gmx:open-future', on);
    return () => window.removeEventListener('gmx:open-future', on);
  }, []);
  const me = member.customerId ? ds.customers[member.customerId] : null;
  const pendingActions = Object.values(ds.quotes).filter((q) => q.status === 'sent').length + Object.values(ds.shipments).filter((s) => s.status === 'shipped').length + Object.values(ds.samples).filter((s) => s.status === 'shipped').length;
  const nav = profile.portal.nav;
  const isActive = (p: string) => pathname.startsWith(href(p));
  // existing LIVE limit kept: real customers get the screen that fits their device (no device previews)
  const allowPreview = !(mode === 'LIVE' && member.role === 'customer');
  return (
    <>
    <DeviceStage allowPreview={allowPreview}>
      <div className="min-h-[100dvh] bg-canvas" data-portal>
        <DemoBar />
        <header className="sticky top-[var(--device-bar-h,0px)] z-30 border-b border-line bg-raised/95 backdrop-blur" data-testid="portal-header">
          {/* v5.2 header contract: real data mode + date/weekday/HH:mm:ss + settings, on every width */}
          <div className="border-b border-line/70 bg-canvas/70">
            <div className="mx-auto flex h-11 max-w-[1240px] items-center justify-between gap-2 px-3 md:px-6">
              <div className="flex min-w-0 items-center gap-2">
                <DataModeBadge />
                <span className="hidden truncate text-[0.72rem] text-muted md:inline">{profile.companyName} 고객 플랫폼</span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {/* view mode sits in the utility row so the customer menu never runs under it (v5.3) */}
                <span className="hidden items-center gap-1.5 lg:inline-flex"><span className="text-[0.72rem] text-muted">보기</span><ViewToggle compact testId="portal-view-toggle" /></span>
                <HeaderClock />
                <SignOutButton testId="portal-signout" className="hidden lg:inline-flex" />
                <ScreenSettingsButton testId="portal-settings" className="h-11 w-11 border-0 bg-transparent" />
              </div>
            </div>
          </div>
          <div className="mx-auto flex h-16 max-w-[1240px] items-center gap-2 px-3 md:px-6 lg:gap-4">
            <button className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-lg" onClick={() => setMenu(true)} aria-label="전체 메뉴 열기" data-testid="portal-menu" data-tour-fallback><Menu className="h-6 w-6" /></button>
            <Link href={href('')} className="flex min-w-0 items-center gap-2" aria-label="고객 플랫폼 홈">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-shell"><span className="text-[0.74rem] font-extrabold text-wordmark">{profile.slug === 'gm' ? 'GM' : 'NS'}</span></span>
              <span className="min-w-0 whitespace-nowrap leading-tight"><span className="block truncate text-[0.92rem] font-bold">{profile.shortName}</span><span className="hidden text-[0.68rem] text-muted xl:block">{profile.portal.brandLine}</span></span>
            </Link>
            <nav className="ml-1 hidden min-w-0 items-center gap-0.5 lg:flex" aria-label="고객 메뉴">
              {nav.map((n) => (
                <Link key={n.path} href={href(n.path)} className={cx('press shrink-0 whitespace-nowrap rounded-lg px-2.5 py-2 text-[0.86rem] font-medium xl:px-3', isActive(n.path) ? 'bg-soft text-ink' : 'text-ink-2 hover:bg-soft/60')} aria-current={isActive(n.path) ? 'page' : undefined}>{n.label}</Link>
              ))}
              {/* 향후 확장 lives in the full menu (☰) on every width, so the customer menu never runs into the account button */}
            </nav>
            <div className="ml-auto flex shrink-0 items-center gap-2 pl-3">
              <Link href={href('products')} className="press hidden shrink-0 rounded-lg p-2 text-ink-2 hover:bg-soft/60 xl:inline-flex" aria-label="제품 검색"><Search className="h-5 w-5" /></Link>
              <Link href={href('my')} className="press relative inline-flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-[0.84rem] font-medium" data-testid="portal-my">
                <UserRound className="h-4 w-4" /> <span className="hidden max-w-[150px] truncate whitespace-nowrap 2xl:inline">{me?.name ?? '내 계정'}</span><span className="sr-only 2xl:hidden">{me?.name ?? '내 계정'}</span>
                {pendingActions > 0 && <span className="num absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[0.68rem] font-bold text-white">{pendingActions}</span>}
              </Link>
              <Link href={href(profile.portal.primaryCta.path)} className="press hidden h-10 items-center whitespace-nowrap rounded-xl bg-primary px-4 text-[0.86rem] font-bold text-on-primary hover:brightness-110 xl:inline-flex" data-testid="portal-cta">{profile.portal.primaryCta.label}</Link>
            </div>
          </div>
        </header>
        <main id="main" tabIndex={-1} style={{ outline: 'none' }} className="mx-auto min-h-[60vh] max-w-[1240px] px-4 pb-28 pt-6 md:px-6 lg:pb-16">{children}</main>
        <footer className="border-t border-line bg-raised pb-20 lg:pb-0">
          <div className="mx-auto flex max-w-[1240px] flex-col gap-1 px-4 py-6 text-[0.76rem] text-muted md:flex-row md:justify-between md:px-6">
            <span>{profile.companyName} 고객 플랫폼{mode === 'DEMO' ? ' · 제안·시연용 샘플' : ''}</span>
            <span>Developed by 미래에이아이랩 (MIRAE AI LAB)</span>
          </div>
        </footer>
        <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-raised/95 backdrop-blur lg:hidden" aria-label="하단 메뉴">
          {[
            { p: '', l: '홈', I: Home },
            { p: 'products', l: '제품', I: LayoutGrid },
            { p: profile.portal.primaryCta.path, l: profile.slug === 'gm' ? '소재추천' : '견적요청', I: FileText },
            { p: 'my', l: '내 주문', I: UserRound },
          ].map(({ p, l, I }) => {
            const active = p === '' ? pathname === href('') : isActive(p);
            return (
              <Link key={l} href={href(p)} className={cx('press flex flex-col items-center gap-0.5 py-2 text-[0.7rem]', active ? 'text-primary' : 'text-muted')} aria-current={active ? 'page' : undefined}>
                <I className="h-5 w-5" /> {l}
              </Link>
            );
          })}
          <button onClick={() => setMenu(true)} className="press flex min-h-[44px] flex-col items-center gap-0.5 py-2 text-[0.7rem] text-muted" aria-label="전체 메뉴 열기" data-testid="portal-more"><Menu className="h-5 w-5" /> 전체</button>
        </nav>
      </div>
      <NavigationDrawer
        open={menu}
        onClose={() => setMenu(false)}
        title="전체 메뉴"
        testId="portal-drawer"
        footer={<div className="text-[0.7rem] text-muted">{profile.companyName} 고객 플랫폼 · Developed by 미래에이아이랩 (MIRAE AI LAB)</div>}
      >
        {(navigate, closeThen) => {
          const go = (to: string) => (e: React.MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate(to); };
          const item = (to: string, label: string, active: boolean, testId: string) => (
            <li key={testId}>
              <Link href={to} onClick={go(to)} aria-current={active ? 'page' : undefined} data-testid={testId} className={cx('press flex min-h-[44px] items-center justify-between rounded-xl px-4 py-2.5 text-[0.92rem]', active ? 'bg-soft font-bold text-ink ring-1 ring-line' : 'font-medium text-ink-2 hover:bg-soft/60')}>
                {label}{active && <span className="text-[0.7rem] font-bold opacity-80">현재</span>}
              </Link>
            </li>
          );
          const navPaths = new Set(nav.map((n) => n.path));
          return (
            <>
              <div className="mb-4 space-y-2 rounded-2xl border border-line bg-canvas p-3" data-testid="drawer-top">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0"><div className="truncate text-[0.92rem] font-bold">{profile.shortName}</div><div className="truncate text-[0.74rem] text-ink-2">{me?.name ?? '내 계정'}</div></div>
                  <DataModeBadge />
                </div>
                {mode === 'LIVE' && <SignOutButton variant="drawer" testId="drawer-signout" />}
                <div className="flex items-center justify-between gap-2">
                  <ViewStatus />
                  <button type="button" onClick={() => closeThen(openScreenSettings)} className="press inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-lg border border-line bg-raised px-3 text-[0.8rem] font-medium" data-testid="drawer-settings">화면 설정</button>
                </div>
              </div>
              <div className="mb-1.5 px-3 text-[0.74rem] font-bold text-muted">고객 메뉴</div>
              <ul className="mb-4 flex flex-col gap-0.5" data-testid="portal-drawer-nav">
                {item(href(''), '홈', pathname === href(''), 'pdrawer-home')}
                {nav.map((n) => item(href(n.path), n.label, isActive(n.path), `pdrawer-${n.path.replace(/\//g, '-')}`))}
                {!navPaths.has('my') && item(href('my'), '내 요청·주문', isActive('my'), 'pdrawer-my')}
                {!navPaths.has(profile.portal.primaryCta.path) && item(href(profile.portal.primaryCta.path), profile.portal.primaryCta.label, isActive(profile.portal.primaryCta.path), 'pdrawer-cta')}
              </ul>
              <div className="mb-1.5 px-3 text-[0.74rem] font-bold text-muted">바로가기</div>
              <ul className="mb-4 flex flex-col gap-0.5">
                {profile.portal.quickActions.map((q, i) => item(href(q.path), q.label, false, `pdrawer-qa-${i}-${q.path.replace(/\//g, '-')}`))}
              </ul>
              <button type="button" onClick={() => closeThen(() => setFuture(true))} className="press block min-h-[44px] w-full rounded-xl border border-dashed border-line px-4 py-3 text-left text-[0.86rem] text-muted" data-testid="pdrawer-future">향후 확장 기능 보기</button>
              {mode === 'DEMO' && (
                <div className="mt-4 rounded-2xl border border-dashed border-line p-3">
                  <div className="mb-2 text-[0.74rem] font-bold text-muted">시연 도구 (발표자용)</div>
                  <DemoControls onGo={navigate} />
                </div>
              )}
            </>
          );
        }}
      </NavigationDrawer>
      <ScreenSettingsHost surface="portal" />
      <FutureSheet open={future} onClose={() => setFuture(false)} />
    </DeviceStage>
    {/* host-level demo course: visible in every device preview */}
    {!inFrame && <CourseRunner />}
    </>
  );
}
