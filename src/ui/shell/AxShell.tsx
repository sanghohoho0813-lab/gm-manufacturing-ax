'use client';

import { Breadcrumb, CurrentLocationText, ViewToggle, roleMenuLabel } from './ViewMode';
import { HeaderClock } from './HeaderClock';
import { ScreenSettingsButton, ScreenSettingsHost, ViewStatus, openScreenSettings } from './ScreenSettings';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeftRight, LayoutGrid, Menu, Store, UserRound } from 'lucide-react';
import { useTenant } from '../data/TenantProvider';
import type { MenuItem, ModuleKey } from '@/config/tenants';
import type { Capability } from '@/domain/permissions';
import { ROLE_LABEL } from '@/domain/permissions';
import { cx, DemoBadge } from '../components/ui';
import { GROUP_STYLE, Icon } from './icons';
import { DeviceStage, DeviceSwitch, useDualMode } from './device';
import { useInFrame } from './hooks';
import { NavigationDrawer } from '../components/overlay';
import { CourseRunner } from '../guide/CourseRunner';
import { SignOutButton } from '../live/SignOutButton';
import { TourOverlay } from '../guide/Tour';

const MODULE_CAP: Partial<Record<ModuleKey, Capability>> = {
  costs: 'cost.read',
  rnd: 'rnd.read',
  formulation: 'rnd.read',
  experiments: 'rnd.read',
};
const MODULE_ROLES: Partial<Record<ModuleKey, string[]>> = {
  requests: ['owner', 'manager', 'sales', 'researcher'],
  customers: ['owner', 'manager', 'sales'],
};

export function useVisibleMenu() {
  const { profile, actor, can } = useTenant();
  return profile.menu
    .map((g) => ({
      ...g,
      items: g.items.filter((it) => {
        const cap = MODULE_CAP[it.key];
        if (cap && !can(cap)) return false;
        const roles = MODULE_ROLES[it.key];
        if (roles && !roles.includes(actor.role)) return false;
        return true;
      })
      // the owner's "대표 대시보드" is the same screen with role-first content for everyone else (v5.3)
      .map((it) => ({ ...it, label: roleMenuLabel(it.key, it.label, actor.role) })),
    }))
    .filter((g) => g.items.length);
}

function isActive(pathname: string, base: string, item: MenuItem): boolean {
  const target = `${base}/ax${item.path ? `/${item.path}` : ''}`;
  if (!item.path) return pathname === `${base}/ax` || pathname === `${base}/ax/`;
  if (pathname.startsWith(target)) return true;
  // detail routes belong to their list module
  const map: Record<string, string[]> = { requests: ['quotes', 'orders'], planning: ['work-orders'], rnd: ['experiments'], customers: [] };
  return (map[item.path] ?? []).some((p) => pathname.startsWith(`${base}/ax/${p}`));
}

function Wordmark({ compact }: { compact?: boolean }) {
  const { profile } = useTenant();
  return (
    <div className={cx('flex items-center gap-2.5', compact && 'flex-col gap-1')}>
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-wordmark/15 ring-1 ring-wordmark/40">
        <span className="text-[0.78rem] font-extrabold tracking-tight text-wordmark">GM</span>
      </div>
      {!compact && (
        <div className="min-w-0 leading-tight">
          <div className="truncate text-[0.95rem] font-bold text-on-shell">{profile.shortName}</div>
          <div className="text-[0.78rem] font-bold tracking-wide text-wordmark">{profile.axName}</div>
        </div>
      )}
    </div>
  );
}

/**
 * ONE menu definition for the PC sidebar and the mobile left drawer (v5.2 §1.2/§4): same groups,
 * same order, same role filter (useVisibleMenu), same icons, same current-location marking.
 */
function NavGroups({ compact = false, tone, onNavigate }: { compact?: boolean; tone: 'shell' | 'drawer'; onNavigate?: (href: string) => void }) {
  const { base } = useTenant();
  const pathname = usePathname();
  const groups = useVisibleMenu();
  const shell = tone === 'shell';
  return (
    <>
      {groups.map((g) => (
        <div key={g.key} className={shell ? 'mb-3' : 'mb-4'} data-nav-group={g.key}>
          {!compact && <div className={cx('px-3 font-bold uppercase tracking-wider', shell ? 'nav-label mb-1 text-[0.68rem]' : 'mb-1.5 text-[0.74rem] text-muted')}>{g.label}</div>}
          <ul className="flex flex-col gap-0.5">
            {g.items.map((it) => {
              const active = isActive(pathname, base, it);
              const st = GROUP_STYLE[g.key];
              const to = `${base}/ax${it.path ? `/${it.path}` : ''}`;
              return (
                <li key={it.key}>
                  <Link
                    href={to}
                    onClick={onNavigate ? (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); onNavigate(to); } : undefined}
                    aria-current={active ? 'page' : undefined}
                    data-testid={shell ? `nav-${it.key}` : `drawer-nav-${it.key}`}
                    data-nav-item={it.key}
                    className={cx(
                      'press group relative flex items-center rounded-xl transition-colors',
                      compact ? 'flex-col gap-1 px-1 py-2 text-center text-[0.66rem] font-medium' : shell ? 'min-h-[40px] gap-2.5 px-3 py-1 text-[0.88rem]' : 'min-h-[44px] gap-3 px-3 py-2.5 text-[0.95rem]',
                      shell
                        ? active ? 'bg-on-shell/10 font-bold text-on-shell' : 'font-medium text-on-shell-muted hover:bg-on-shell/5 hover:text-on-shell'
                        : active ? 'bg-soft font-bold text-ink ring-1 ring-line' : 'font-medium text-ink-2 hover:bg-soft/60',
                    )}
                  >
                    <span className={cx('flex shrink-0 items-center justify-center rounded-lg', shell && !compact ? 'h-6 w-6' : 'h-8 w-8', st.tile)}>
                      <Icon name={it.icon} className={cx(shell && !compact ? 'h-[15px] w-[15px]' : 'h-[18px] w-[18px]', st.icon)} />
                    </span>
                    <span className={cx(compact ? 'leading-tight' : 'truncate')}>{it.label}</span>
                    {active && !compact && <span className="ml-auto text-[0.7rem] font-bold opacity-80">현재</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </>
  );
}

function Sidebar({ compact }: { compact: boolean }) {
  const { base, mode } = useTenant();
  return (
    <nav aria-label="주요 메뉴" className={cx('sticky top-[var(--device-bar-h,0px)] hidden h-[calc(100dvh_-_var(--device-bar-h,0px))] shrink-0 flex-col border-r bg-shell lg:flex', compact ? 'w-[92px]' : 'w-[280px]')} style={{ borderColor: 'rgb(var(--shell-border))' }} data-tour="sidebar">
      <div className={cx('px-5 pb-3 pt-4', compact && 'px-2')}>
        <Link href={`${base}/ax`} aria-label="대시보드로 이동">
          <Wordmark compact={compact} />
        </Link>
        {!compact && mode === 'DEMO' && (
          <div className="mt-2.5 flex items-center gap-2">
            <DemoBadge />
            <span className="text-[0.72rem] text-on-shell-muted">제안·시연용 샘플</span>
          </div>
        )}
      </div>
      <div className="scrollbar-thin flex-1 overflow-y-auto px-3 pb-4">
        <NavGroups compact={compact} tone="shell" />
        {/* fade hint: more menu items below when the window is short */}
        <div className="pointer-events-none sticky -bottom-4 -mx-3 h-8 bg-gradient-to-t from-shell to-transparent" aria-hidden />
      </div>
      {!compact && (
        <div className="border-t px-5 py-2.5 text-[0.66rem] leading-snug text-on-shell-muted" style={{ borderColor: 'rgb(var(--shell-border))' }}>
          GM MANUFACTURING INTELLIGENCE · Developed by 미래에이아이랩
        </div>
      )}
    </nav>
  );
}

/** The REAL data mode of this screen (derived from the app mode — never a hard-coded "DEMO"). */
export function DataModeBadge({ tone = 'default' }: { tone?: 'default' | 'shell' }) {
  const { mode } = useTenant();
  return mode === 'DEMO' ? (
    <span className={cx('inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[0.68rem] font-bold', tone === 'shell' ? 'bg-on-shell/15 text-on-shell' : 'bg-warning/10 text-warning ring-1 ring-warning/25')} data-testid="data-mode">DEMO<span className="hidden min-[400px]:inline">&nbsp;· 가상 데이터</span></span>
  ) : (
    <span className={cx('inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[0.68rem] font-bold', tone === 'shell' ? 'bg-on-shell/15 text-on-shell' : 'bg-success/10 text-success ring-1 ring-success/25')} data-testid="data-mode">실제 운영</span>
  );
}

export function Freshness() {
  const { ds, mode } = useTenant();
  const t = new Date(ds.meta.lastUpdatedAt);
  const time = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(t);
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[0.72rem] font-medium tracking-normal text-muted" data-testid="freshness">
      {mode === 'DEMO' ? <DemoBadge /> : <span className="rounded-md bg-success/10 px-1.5 py-0.5 text-[0.68rem] font-bold text-success">LIVE</span>}
      마지막 업데이트 <span className="num">{time}</span>
    </span>
  );
}

export function RoleSwitch({ size = 'md' }: { size?: 'md' | 'lg' }) {
  const { staff, member, setMember, mode } = useTenant();
  if (mode !== 'DEMO') return <span className="text-[0.82rem] text-ink-2">{member.name} · {ROLE_LABEL[member.role]}</span>;
  return (
    <label className="inline-flex items-center gap-1.5" data-tour="role">
      <UserRound className="h-4 w-4 text-muted" aria-hidden />
      <span className="sr-only">시연 역할 전환</span>
      <select value={member.id} onChange={(e) => setMember(e.target.value)} className={cx('rounded-lg border border-line bg-raised px-2 text-ink', size === 'lg' ? 'h-11 min-w-0 flex-1 text-[0.86rem]' : 'h-9 max-w-[140px] text-[0.78rem] min-[1700px]:max-w-[190px]')} data-testid="role-switch">
        {staff.map((m) => (
          <option key={m.id} value={m.id}>
            {ROLE_LABEL[m.role]} · {m.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function HeaderLinks({ compact }: { compact?: boolean }) {
  const { base, mode } = useTenant();
  // LIVE: staff accounts never "become" a customer, and there is no company-type switch
  if (mode === 'LIVE') return null;
  return (
    <>
      <Link href={`${base}/portal`} className="press inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-raised px-3 text-[0.78rem] font-medium text-ink hover:border-primary/40" data-testid="to-portal" data-tour="surface">
        <Store className="h-4 w-4 text-g-growth" /> {compact ? '고객 화면' : <><span className="hidden min-[1700px]:inline">고객 화면 보기</span><span className="min-[1700px]:hidden">고객 화면</span></>}
      </Link>
      <Link href="/" title="기업 유형 선택" aria-label="기업 유형 선택" className="press inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[0.78rem] text-ink-2 hover:bg-soft/60" data-testid="to-select">
        <ArrowLeftRight className="h-4 w-4" /> {!compact && <span className="hidden min-[1700px]:inline">기업 유형 선택</span>}
      </Link>
    </>
  );
}

function DesktopHeader({ compact }: { compact: boolean }) {
  // one clock element; when the header is narrow (below 1280px, or the PC half of PC+모바일) the clock and
  // data mode move to a second line instead of being shortened or cut (v5.2 §3)
  const two = compact ? 'w-full order-2 border-t border-line/70 py-1' : 'w-full order-2 border-t border-line/70 py-1 xl:order-1 xl:w-auto xl:border-0 xl:py-0';
  return (
    <header className="sticky top-[var(--device-bar-h,0px)] z-30 hidden flex-wrap items-center justify-between gap-x-3 border-b border-line bg-raised/90 px-6 backdrop-blur lg:flex" data-testid="ax-header">
      <div className={cx('flex min-w-0 shrink-0 items-center gap-2 whitespace-nowrap', two)} data-testid="ax-header-status">
        <HeaderClock />
        <DataModeBadge />
      </div>
      {/* compact (the PC half of PC+모바일): the controls wrap instead of being cut off */}
      <div className={cx('order-1 ml-auto flex items-center gap-1.5', compact ? 'min-w-0 flex-wrap justify-end py-2' : 'h-14 shrink-0 xl:order-2 xl:h-16')}>
        <ViewToggle compact={compact} header />
        <RoleSwitch />
        <SignOutButton />
        <HeaderLinks compact />
        {/* device controls: the segmented switch when there is room, otherwise the settings gear holds them */}
        {!compact && <span className="hidden min-[1440px]:inline-flex"><DeviceSwitch /></span>}
        <ScreenSettingsButton />
      </div>
    </header>
  );
}

function MobileHeader({ onMenu }: { onMenu: () => void }) {
  const { profile } = useTenant();
  return (
    <header className="safe-top sticky top-[var(--device-bar-h,0px)] z-30 bg-shell lg:hidden" data-testid="ax-mobile-header">
      <div className="flex h-12 items-center justify-between gap-2 px-2">
        <button onClick={onMenu} className="press flex h-11 w-11 items-center justify-center rounded-lg text-on-shell" aria-label="전체 메뉴 열기" data-testid="mobile-menu" data-tour-fallback>
          <Menu className="h-6 w-6" />
        </button>
        <div className="min-w-0 flex-1 text-center leading-tight">
          <div className="truncate text-[0.86rem] font-bold text-on-shell">{profile.shortName}</div>
          <div className="flex items-center justify-center gap-1.5"><span className="truncate text-[0.66rem] font-bold text-wordmark">{profile.axName}</span><DataModeBadge tone="shell" /></div>
        </div>
        <ScreenSettingsButton tone="shell" testId="mobile-settings" />
      </div>
      <div className="flex h-7 items-center justify-center border-t px-2" style={{ borderColor: 'rgb(var(--shell-border))' }}>
        <HeaderClock tone="shell" />
      </div>
    </header>
  );
}

/** Publishes the bottom menu's real height (font size and safe area change it) for bars that sit above it. */
function useBottomNavHeight(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // (a fixed element has no offsetParent — check its display instead: the menu is hidden on PC)
    const set = () => document.documentElement.style.setProperty('--bottom-nav-h', `${getComputedStyle(el).display === 'none' ? 0 : Math.ceil(el.getBoundingClientRect().height)}px`);
    const ro = new ResizeObserver(set);
    ro.observe(el);
    set();
    window.addEventListener('resize', set);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', set);
      document.documentElement.style.removeProperty('--bottom-nav-h');
    };
  }, [ref]);
}

function MobileBottomNav({ onMore }: { onMore: () => void }) {
  const { base, actor } = useTenant();
  const pathname = usePathname();
  const navRef = useRef<HTMLElement>(null);
  useBottomNavHeight(navRef);
  const visible = new Set(useVisibleMenu().flatMap((g) => g.items.map((it) => it.key as string)));
  // the 4th slot follows the role: a module the role cannot open never appears here
  const fourth = visible.has('requests')
    ? { href: `${base}/ax/requests`, label: '요청·주문', icon: 'Inbox' }
    : actor.role === 'quality' && visible.has('quality')
      ? { href: `${base}/ax/quality`, label: '품질', icon: 'ShieldCheck' }
      : actor.role === 'purchasing' && visible.has('inventory')
        ? { href: `${base}/ax/inventory`, label: '재고', icon: 'Boxes' }
        : visible.has('quality')
          ? { href: `${base}/ax/quality`, label: '품질', icon: 'ShieldCheck' }
          : null;
  const items: { href: string; label: string; icon: string; exact?: boolean }[] = [
    { href: `${base}/ax`, label: '홈', icon: 'LayoutDashboard', exact: true },
    { href: `${base}/ax/coach`, label: '오늘의 AX', icon: 'Sparkles' },
    { href: `${base}/ax/planning`, label: '생산', icon: 'Factory' },
    ...(fourth ? [fourth] : []),
  ];
  return (
    <nav ref={navRef} className={cx("safe-bottom fixed inset-x-0 bottom-0 z-30 grid border-t border-line bg-raised/95 backdrop-blur lg:hidden", items.length === 4 ? "grid-cols-5" : "grid-cols-4")} aria-label="하단 메뉴">
      {items.map((it) => {
        const active = it.exact ? pathname === it.href : pathname.startsWith(it.href);
        return (
          <Link key={it.href} href={it.href} className={cx('press flex flex-col items-center gap-0.5 py-2 text-[0.7rem]', active ? 'text-primary' : 'text-muted')} aria-current={active ? 'page' : undefined}>
            <Icon name={it.icon} className="h-5 w-5" />
            {it.label}
          </Link>
        );
      })}
      <button onClick={onMore} className="press flex min-h-[44px] flex-col items-center gap-0.5 py-2 text-[0.7rem] text-muted" aria-label="전체 메뉴 열기" data-testid="mobile-more">
        <Menu className="h-5 w-5" />
        전체
      </button>
    </nav>
  );
}

function MobileMenu({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { base, mode, profile, member } = useTenant();
  return (
    <NavigationDrawer
      open={open}
      onClose={onClose}
      title="전체 메뉴"
      testId="mobile-drawer"
      footer={<div className="text-[0.7rem] leading-relaxed text-muted"><div className="font-bold text-ink-2">GM MANUFACTURING INTELLIGENCE</div>Developed by 미래에이아이랩 (MIRAE AI LAB)</div>}
    >
      {(navigate, closeThen) => (
        <>
          <div className="mb-4 space-y-2 rounded-2xl border border-line bg-canvas p-3" data-testid="drawer-top">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-[0.92rem] font-bold">{profile.shortName}</div>
                <div className="text-[0.74rem] text-ink-2" data-testid="drawer-role">{mode === 'LIVE' ? `${member.name} · ${ROLE_LABEL[member.role]}` : `시연 역할: ${ROLE_LABEL[member.role]} · ${member.name}`}</div>
              </div>
              <DataModeBadge />
            </div>
            <div className="text-[0.76rem] text-ink-2" data-testid="drawer-location">현재 위치: <CurrentLocationText /></div>
            {mode === 'LIVE' && <SignOutButton variant="drawer" testId="drawer-signout" />}
            <div className="flex items-center justify-between gap-2">
              <ViewStatus />
              <button type="button" onClick={() => closeThen(openScreenSettings)} className="press inline-flex min-h-[44px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-line bg-raised px-3 text-[0.8rem] font-medium" data-testid="drawer-settings">화면 설정</button>
            </div>
          </div>
          <NavGroups tone="drawer" onNavigate={navigate} />
          {mode === 'DEMO' && (
            <div className="mt-2 space-y-2 rounded-2xl border border-dashed border-line p-3" data-testid="drawer-demo-tools">
              <div className="text-[0.74rem] font-bold text-muted">시연 도구 (발표자용)</div>
              <RoleSwitch size="lg" />
              <div className="flex flex-wrap gap-2">
                <Link href={`${base}/portal`} onClick={(e) => { e.preventDefault(); navigate(`${base}/portal`); }} className="press inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-line px-3 text-[0.84rem]" data-testid="drawer-to-portal"><Store className="h-4 w-4 text-g-growth" /> 고객 화면 보기</Link>
                <Link href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }} className="press inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-line px-3 text-[0.84rem]" data-testid="drawer-to-select"><LayoutGrid className="h-4 w-4" /> 기업 유형 선택</Link>
              </div>
            </div>
          )}
        </>
      )}
    </NavigationDrawer>
  );
}

export function Watermark() {
  const { mode } = useTenant();
  return (
    <div className="mt-10 flex select-none flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-[0.7rem] font-bold tracking-[0.16em] text-ink/35" aria-label="제작 표시">
      <span>MIRAE AI LAB · 미래에이아이랩</span>
      {/* data freshness: a separate field from the live clock, shown on every device (v5.2 §3) */}
      <Freshness />
      <span className="num font-medium tracking-normal" data-testid="build-id" title="이 화면을 만든 코드 버전(배포본 확인용)">버전 {process.env.NEXT_PUBLIC_BUILD_SHA ?? '로컬'}</span>
      <span>{mode === 'DEMO' ? '제안·시연용 샘플 · 가상 데이터' : '실제 운영'}</span>
    </div>
  );
}

export function AxShell({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const dual = useDualMode();
  const inFrame = useInFrame();
  const { storageWarning } = useTenant();
  return (
    <>
    <DeviceStage
      toolbar={
        <>
          <RoleSwitch />
          <HeaderLinks compact />
        </>
      }
    >
      <div className="flex min-h-[100dvh] w-full">
        <Sidebar compact={dual} />
        <div className="flex min-w-0 flex-1 flex-col">
          <DesktopHeader compact={dual} />
          <MobileHeader onMenu={() => setMenu(true)} />
          {storageWarning && <div className="bg-warning/10 px-4 py-2 text-center text-[0.78rem] text-warning">{storageWarning}</div>}
          <main id="main" tabIndex={-1} style={{ outline: 'none' }} className="mx-auto w-full max-w-[1640px] flex-1 px-4 pb-28 pt-5 md:px-6 lg:px-8 lg:pb-12 lg:pt-7">
            <Breadcrumb />
            {children}
            {!inFrame && <Watermark />}
          </main>
        </div>
      </div>
      <MobileBottomNav onMore={() => setMenu(true)} />
      <MobileMenu open={menu} onClose={() => setMenu(false)} />
      <ScreenSettingsHost surface="ax" />
      <TourOverlay />
    </DeviceStage>
    {/* the demo course belongs to the HOST: it stays visible in every device preview (not inside the hidden app) */}
    <CourseRunner />
    </>
  );
}
