'use client';

import { Breadcrumb, ViewToggle } from './ViewMode';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { ArrowLeftRight, LayoutGrid, Menu, MoreHorizontal, Store, UserRound } from 'lucide-react';
import { useTenant } from '../data/TenantProvider';
import type { MenuItem, ModuleKey } from '@/config/tenants';
import type { Capability } from '@/domain/permissions';
import { ROLE_LABEL } from '@/domain/permissions';
import { cx, DemoBadge } from '../components/ui';
import { GROUP_STYLE, Icon } from './icons';
import { DeviceStage, DeviceSwitch, useDualMode } from './device';
import { formatClock, useClock, useInFrame } from './hooks';
import { Drawer } from '../components/overlay';
import { CourseRunner } from '../guide/CourseRunner';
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
      }),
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

function Sidebar({ compact }: { compact: boolean }) {
  const { base, mode } = useTenant();
  const pathname = usePathname();
  const groups = useVisibleMenu();
  return (
    <nav aria-label="주요 메뉴" className={cx('sticky top-0 hidden h-[100dvh] shrink-0 flex-col border-r bg-shell lg:flex', compact ? 'w-[92px]' : 'w-[280px]')} style={{ borderColor: 'rgb(var(--shell-border))' }} data-tour="sidebar">
      <div className={cx('px-5 pb-4 pt-5', compact && 'px-2')}>
        <Link href={`${base}/ax`} aria-label="대시보드로 이동">
          <Wordmark compact={compact} />
        </Link>
        {!compact && mode === 'DEMO' && (
          <div className="mt-3 flex items-center gap-2">
            <DemoBadge />
            <span className="text-[0.72rem] text-on-shell-muted">제안·시연용 샘플</span>
          </div>
        )}
      </div>
      <div className="scrollbar-thin flex-1 overflow-y-auto px-3 pb-4">
        {groups.map((g) => (
          <div key={g.key} className="mb-4">
            {!compact && <div className="nav-label mb-1.5 px-3 text-[0.74rem] font-bold uppercase tracking-wider">{g.label}</div>}
            <ul className="flex flex-col gap-0.5">
              {g.items.map((it) => {
                const active = isActive(pathname, base, it);
                const st = GROUP_STYLE[g.key];
                return (
                  <li key={it.key}>
                    <Link
                      href={`${base}/ax${it.path ? `/${it.path}` : ''}`}
                      aria-current={active ? 'page' : undefined}
                      data-testid={`nav-${it.key}`}
                      className={cx(
                        'press group relative flex items-center rounded-xl font-medium transition-colors',
                        compact ? 'flex-col gap-1 px-1 py-2 text-center text-[0.66rem]' : 'gap-3 px-3 py-2.5 text-[0.95rem]',
                        active ? 'bg-on-shell/10 text-on-shell' : 'text-on-shell-muted hover:bg-on-shell/5 hover:text-on-shell',
                      )}
                    >
                      <span className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', st.tile)}>
                        <Icon name={it.icon} className={cx('h-[18px] w-[18px]', st.icon)} />
                      </span>
                      <span className={cx(compact ? 'leading-tight' : 'truncate')}>{it.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {/* fade hint: more menu items below when the window is short */}
        <div className="pointer-events-none sticky -bottom-4 -mx-3 h-8 bg-gradient-to-t from-shell to-transparent" aria-hidden />
      </div>
      {!compact && (
        <div className="border-t px-5 py-4 text-[0.72rem] leading-relaxed text-on-shell-muted" style={{ borderColor: 'rgb(var(--shell-border))' }}>
          <div className="font-bold text-on-shell">GM MANUFACTURING INTELLIGENCE</div>
          <div>Developed by 미래에이아이랩 (MIRAE AI LAB)</div>
        </div>
      )}
    </nav>
  );
}

export function DemoClock({ compact }: { compact?: boolean }) {
  const d = useClock();
  if (!d) return <span className="num inline-block w-[170px] text-[0.82rem] text-muted" aria-hidden>&nbsp;</span>;
  const c = formatClock(d);
  return (
    <span className="num shrink-0 whitespace-nowrap text-[0.82rem] text-ink-2" aria-label="현재 날짜와 시각">
      {compact ? (
        <>
          <span className="font-medium">{c.short}</span> <span className="text-muted">{c.time}</span>
        </>
      ) : (
        <>
          <span className="font-medium"><span className="hidden min-[1700px]:inline">{c.date}</span><span className="hidden xl:inline min-[1700px]:hidden">{c.short}</span></span> <span className="text-muted">{c.time}</span>
        </>
      )}
    </span>
  );
}

export function Freshness() {
  const { ds, mode } = useTenant();
  const t = new Date(ds.meta.lastUpdatedAt);
  const time = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(t);
  return (
    <span className="hidden items-center gap-1.5 whitespace-nowrap text-[0.74rem] text-muted 2xl:inline-flex" data-testid="freshness">
      {mode === 'DEMO' ? <DemoBadge /> : <span className="rounded-md bg-success/10 px-1.5 py-0.5 text-[0.68rem] font-bold text-success">LIVE</span>}
      마지막 업데이트 <span className="num">{time}</span>
    </span>
  );
}

export function RoleSwitch() {
  const { staff, member, setMember, mode } = useTenant();
  if (mode !== 'DEMO') return <span className="text-[0.82rem] text-ink-2">{member.name} · {ROLE_LABEL[member.role]}</span>;
  return (
    <label className="inline-flex items-center gap-1.5" data-tour="role">
      <UserRound className="h-4 w-4 text-muted" aria-hidden />
      <span className="sr-only">시연 역할 전환</span>
      <select value={member.id} onChange={(e) => setMember(e.target.value)} className="h-9 max-w-[124px] rounded-lg border border-line bg-raised px-2 text-[0.78rem] text-ink min-[1700px]:max-w-[170px]" data-testid="role-switch">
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
  return (
    <header className="sticky top-0 z-30 hidden h-16 items-center justify-between gap-3 border-b border-line bg-raised/90 px-6 backdrop-blur lg:flex">
      <div className="flex min-w-0 shrink-0 items-center gap-3 overflow-hidden whitespace-nowrap">
        <DemoClock compact={compact} />
        {/* the freshness line yields first when the header gets crowded — the clock is never clipped */}
        {!compact && <span className="hidden min-w-0 truncate min-[1700px]:inline"><Freshness /></span>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <ViewToggle compact={compact} header />
        <RoleSwitch />
        <HeaderLinks compact={compact} />
        <DeviceSwitch />
      </div>
    </header>
  );
}

function MobileHeader({ onMenu }: { onMenu: () => void }) {
  const { profile } = useTenant();
  return (
    <header className="safe-top sticky top-0 z-30 flex h-14 items-center justify-between gap-2 bg-shell px-3 lg:hidden">
      <button onClick={onMenu} className="press rounded-lg p-2 text-on-shell" aria-label="전체 메뉴 열기" data-testid="mobile-menu">
        <Menu className="h-6 w-6" />
      </button>
      <div className="min-w-0 flex-1 text-center leading-tight">
        <div className="truncate text-[0.88rem] font-bold text-on-shell">{profile.shortName}</div>
        <div className="text-[0.68rem] font-bold text-wordmark">{profile.axName} · DEMO</div>
      </div>
      <div className="w-10" />
    </header>
  );
}

function MobileBottomNav({ onMore }: { onMore: () => void }) {
  const { base, actor } = useTenant();
  const pathname = usePathname();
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
    <nav className={cx("safe-bottom fixed inset-x-0 bottom-0 z-30 grid border-t border-line bg-raised/95 backdrop-blur lg:hidden", items.length === 4 ? "grid-cols-5" : "grid-cols-4")} aria-label="하단 메뉴">
      {items.map((it) => {
        const active = it.exact ? pathname === it.href : pathname.startsWith(it.href);
        return (
          <Link key={it.href} href={it.href} className={cx('press flex flex-col items-center gap-0.5 py-2 text-[0.7rem]', active ? 'text-primary' : 'text-muted')} aria-current={active ? 'page' : undefined}>
            <Icon name={it.icon} className="h-5 w-5" />
            {it.label}
          </Link>
        );
      })}
      <button onClick={onMore} className="press flex flex-col items-center gap-0.5 py-2 text-[0.7rem] text-muted" data-testid="mobile-more">
        <MoreHorizontal className="h-5 w-5" />
        더보기
      </button>
    </nav>
  );
}

function MobileMenu({ open, onClose }: { open: boolean; onClose: () => void }) {
  const groups = useVisibleMenu();
  const { base, mode } = useTenant();
  return (
    <Drawer open={open} onClose={onClose} title="전체 메뉴" testId="mobile-drawer">
      <div className="mb-4 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2"><span className="text-[0.84rem] font-medium text-ink-2">화면 보기</span><ViewToggle testId="view-toggle-mobile" /></div>
        <DemoClock compact />
        <RoleSwitch />
        <div className={mode === 'LIVE' ? 'hidden' : 'flex flex-wrap gap-2'}>
          <Link onClick={onClose} href={`${base}/portal`} className="press inline-flex h-10 items-center gap-1.5 rounded-lg border border-line px-3 text-[0.84rem]"><Store className="h-4 w-4 text-g-growth" /> 고객 화면 보기</Link>
          <Link onClick={onClose} href="/" className="press inline-flex h-10 items-center gap-1.5 rounded-lg border border-line px-3 text-[0.84rem]"><LayoutGrid className="h-4 w-4" /> 기업 유형 선택</Link>
        </div>
      </div>
      {groups.map((g) => (
        <div key={g.key} className="mb-4">
          <div className="mb-1.5 text-[0.76rem] font-bold text-muted">{g.label}</div>
          <ul className="grid grid-cols-2 gap-2">
            {g.items.map((it) => (
              <li key={it.key}>
                <Link href={`${base}/ax${it.path ? `/${it.path}` : ''}`} onClick={onClose} className="press flex items-center gap-2 rounded-xl border border-line bg-raised p-3 text-[0.86rem] font-medium">
                  <span className={cx('flex h-8 w-8 items-center justify-center rounded-lg', GROUP_STYLE[g.key].tile)}>
                    <Icon name={it.icon} className={cx('h-[18px] w-[18px]', GROUP_STYLE[g.key].icon)} />
                  </span>
                  {it.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Drawer>
  );
}

export function Watermark() {
  const { mode } = useTenant();
  return (
    <div className="mt-10 flex select-none items-center justify-between gap-3 border-t border-line pt-4 text-[0.7rem] font-bold tracking-[0.16em] text-ink/35" aria-label="제작 표시">
      <span>MIRAE AI LAB · 미래에이아이랩</span>
      <span>{mode === 'DEMO' ? 'DEMO SAMPLE · 제안·시연용' : 'LIVE'}</span>
    </div>
  );
}

export function AxShell({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const dual = useDualMode();
  const inFrame = useInFrame();
  const { storageWarning } = useTenant();
  return (
    <DeviceStage
      toolbar={
        <>
          <DemoClock />
          <div className="flex items-center gap-2">
            <RoleSwitch />
            <HeaderLinks />
            <DeviceSwitch />
          </div>
        </>
      }
    >
      <div className="flex min-h-[100dvh] w-full">
        <Sidebar compact={dual} />
        <div className="flex min-w-0 flex-1 flex-col">
          <DesktopHeader compact={dual} />
          <MobileHeader onMenu={() => setMenu(true)} />
          {storageWarning && <div className="bg-warning/10 px-4 py-2 text-center text-[0.78rem] text-warning">{storageWarning}</div>}
          <main id="main" className="mx-auto w-full max-w-[1640px] flex-1 px-4 pb-28 pt-5 md:px-6 lg:px-8 lg:pb-12 lg:pt-7">
            <Breadcrumb />
            {children}
            {!inFrame && <Watermark />}
          </main>
        </div>
      </div>
      <MobileBottomNav onMore={() => setMenu(true)} />
      <MobileMenu open={menu} onClose={() => setMenu(false)} />
      <CourseRunner />
      <TourOverlay />
    </DeviceStage>
  );
}
