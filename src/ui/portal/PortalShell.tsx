'use client';

import { ViewToggle } from '../shell/ViewMode';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { ArrowLeftRight, Briefcase, FileText, Home, LayoutGrid, Menu, MoreHorizontal, Search, UserRound } from 'lucide-react';
import { useTenant } from '../data/TenantProvider';
import { Badge, cx, DemoBadge } from '../components/ui';
import { Drawer, Modal } from '../components/overlay';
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
  return (
    <div className="no-print flex flex-wrap items-center justify-between gap-2 bg-ink px-4 py-1.5 text-[0.74rem] text-white/80" data-testid="portal-demo-bar">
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
      <div className="flex items-center gap-3">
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
          <p className="text-[0.78rem] text-muted">이 기능은 현재 시연 범위에 포함되지 않은 확장 방향입니다. 실제 도입 범위는 계약으로 정합니다.</p>
          <button className="text-[0.84rem] text-primary underline" onClick={() => setSel(null)}>목록으로</button>
        </div>
      )}
    </Modal>
  );
}

export function PortalShell({ children }: { children: ReactNode }) {
  const { profile, member, ds } = useTenant();
  const href = usePortalHref();
  const pathname = usePathname();
  const inFrame = useInFrame();
  const [menu, setMenu] = useState(false);
  const [future, setFuture] = useState(false);
  const me = member.customerId ? ds.customers[member.customerId] : null;
  const pendingActions = Object.values(ds.quotes).filter((q) => q.status === 'sent').length + Object.values(ds.shipments).filter((s) => s.status === 'shipped').length + Object.values(ds.samples).filter((s) => s.status === 'shipped').length;
  const nav = profile.portal.nav;
  const isActive = (p: string) => pathname.startsWith(href(p));
  return (
    <DeviceStage toolbar={<DemoBar />}>
      <div className="min-h-[100dvh] bg-canvas" data-portal>
        <DemoBar />
        <header className="sticky top-0 z-30 border-b border-line bg-raised/95 backdrop-blur">
          <div className="mx-auto flex h-16 max-w-[1240px] items-center gap-4 px-4 md:px-6">
            <button className="press rounded-lg p-2 md:hidden" onClick={() => setMenu(true)} aria-label="전체 메뉴 열기" data-testid="portal-menu"><Menu className="h-6 w-6" /></button>
            <Link href={href('')} className="flex items-center gap-2" aria-label="고객 플랫폼 홈">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-shell"><span className="text-[0.74rem] font-extrabold text-wordmark">{profile.slug === 'gm' ? 'GM' : 'NS'}</span></span>
              <span className="hidden whitespace-nowrap leading-tight sm:block"><span className="block text-[0.92rem] font-bold">{profile.shortName}</span><span className="hidden text-[0.68rem] text-muted xl:block">{profile.portal.brandLine}</span></span>
            </Link>
            <nav className="ml-2 hidden min-w-0 items-center gap-0.5 md:flex" aria-label="고객 메뉴">
              {nav.map((n) => (
                <Link key={n.path} href={href(n.path)} className={cx('press whitespace-nowrap rounded-lg px-3 py-2 text-[0.88rem] font-medium', isActive(n.path) ? 'bg-soft text-ink' : 'text-ink-2 hover:bg-soft/60')} aria-current={isActive(n.path) ? 'page' : undefined}>{n.label}</Link>
              ))}
              <button onClick={() => setFuture(true)} className="press hidden whitespace-nowrap rounded-lg px-3 py-2 text-[0.84rem] text-muted hover:bg-soft/60 2xl:inline-flex" data-testid="future-open">향후 확장</button>
            </nav>
            <div className="ml-auto flex shrink-0 items-center gap-2 pl-3">
              <span className="hidden items-center gap-1.5 lg:inline-flex"><span className="text-[0.76rem] text-muted">보기</span><ViewToggle compact testId="portal-view-toggle" /></span>
              <Link href={href('products')} className="press hidden shrink-0 rounded-lg p-2 text-ink-2 hover:bg-soft/60 xl:inline-flex" aria-label="제품 검색"><Search className="h-5 w-5" /></Link>
              <Link href={href('my')} className="press relative inline-flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-[0.84rem] font-medium" data-testid="portal-my">
                <UserRound className="h-4 w-4" /> <span className="hidden max-w-[150px] truncate whitespace-nowrap xl:inline">{me?.name ?? '내 계정'}</span>
                {pendingActions > 0 && <span className="num absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[0.68rem] font-bold text-white">{pendingActions}</span>}
              </Link>
              <Link href={href(profile.portal.primaryCta.path)} className="press hidden h-10 items-center whitespace-nowrap rounded-xl bg-primary px-4 text-[0.86rem] font-bold text-on-primary hover:brightness-110 xl:inline-flex" data-testid="portal-cta">{profile.portal.primaryCta.label}</Link>
            </div>
          </div>
        </header>
        <main id="main" className="mx-auto max-w-[1240px] px-4 pb-28 pt-6 md:px-6 md:pb-16">{children}</main>
        <footer className="border-t border-line bg-raised pb-20 md:pb-0">
          <div className="mx-auto flex max-w-[1240px] flex-col gap-1 px-4 py-6 text-[0.76rem] text-muted md:flex-row md:justify-between md:px-6">
            <span>{profile.companyName} 고객 플랫폼 · 제안·시연용 샘플</span>
            <span>Developed by 미래에이아이랩 (MIRAE AI LAB)</span>
          </div>
        </footer>
        <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-raised/95 backdrop-blur md:hidden" aria-label="하단 메뉴">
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
          <button onClick={() => setMenu(true)} className="press flex flex-col items-center gap-0.5 py-2 text-[0.7rem] text-muted"><MoreHorizontal className="h-5 w-5" /> 더보기</button>
        </nav>
      </div>
      <Drawer open={menu} onClose={() => setMenu(false)} title="메뉴" testId="portal-drawer">
        <ul className="space-y-1.5">
          {nav.map((n) => <li key={n.path}><Link onClick={() => setMenu(false)} href={href(n.path)} className="press block rounded-xl border border-line px-4 py-3 text-[0.92rem] font-medium">{n.label}</Link></li>)}
          {profile.portal.quickActions.map((q) => <li key={q.label}><Link onClick={() => setMenu(false)} href={href(q.path)} className="press block rounded-xl px-4 py-2.5 text-[0.86rem] text-ink-2">{q.label}</Link></li>)}
          <li className="flex items-center justify-between gap-2 rounded-xl border border-line px-4 py-3"><span className="text-[0.9rem] font-medium">화면 보기</span><ViewToggle compact testId="portal-view-toggle-mobile" /></li>
          <li><button onClick={() => { setMenu(false); setFuture(true); }} className="press block w-full rounded-xl border border-dashed border-line px-4 py-3 text-left text-[0.86rem] text-muted">향후 확장 기능 보기</button></li>
        </ul>
      </Drawer>
      <FutureSheet open={future} onClose={() => setFuture(false)} />
      {!inFrame && <CourseRunner />}
    </DeviceStage>
  );
}
