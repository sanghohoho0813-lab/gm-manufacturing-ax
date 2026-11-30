'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, ChevronRight, LayoutList, Sparkle } from 'lucide-react';
import { usePrefs } from '../prefs';
import { cx } from '../components/ui';
import { useTenant } from '../data/TenantProvider';

/** 기본 보기 / 간편하게 보기 switch — the current state is always written out in words. */
export function ViewToggle({ compact, testId = 'view-toggle', header }: { compact?: boolean; testId?: string; header?: boolean }) {
  const { view, set } = usePrefs();
  const opts = [
    { v: 'standard' as const, full: '기본 보기', short: '기본', icon: <LayoutList className="h-4 w-4" aria-hidden /> },
    { v: 'simple' as const, full: '간편하게 보기', short: '간편', icon: <Sparkle className="h-4 w-4" aria-hidden /> },
  ];
  return (
    <div className="inline-flex shrink-0 rounded-xl border border-line bg-canvas p-1" role="radiogroup" aria-label="화면 보기 방식" data-testid={testId}>
      {opts.map((o) => (
        <button
          key={o.v}
          role="radio"
          aria-checked={view === o.v}
          title={o.full}
          aria-label={o.full}
          onClick={() => set({ view: o.v })}
          className={cx('press inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-[0.78rem] font-medium', view === o.v ? 'bg-raised text-ink shadow-card' : 'text-muted hover:text-ink')}
          data-testid={`${testId}-${o.v}`}
        >
          {o.icon}
          {compact ? o.short : header ? <><span className="hidden min-[1700px]:inline">{o.full}</span><span className="hidden xl:inline min-[1700px]:hidden">{o.short}</span></> : <><span className="hidden 2xl:inline">{o.full}</span><span className="2xl:hidden">{o.short}</span></>}
        </button>
      ))}
    </div>
  );
}

export function useSimple(): boolean {
  return usePrefs().view === 'simple';
}

/**
 * Progressive disclosure for 간편하게 보기: the decision-first summary is shown on top and the full
 * view stays MOUNTED below (hidden until opened), so switching modes never loses filters, search,
 * selections or form input. In 기본 보기 the full view renders exactly as before.
 */
/**
 * openWhen: a truthy value opens the full view (e.g. the user asked for a specific tab). Pass a value
 * that CHANGES on every request (a counter) so asking again after folding opens it again.
 */
export function ViewSplit({ summary, more, children, storageKey, openWhen = false }: { summary: ReactNode; more: string; children: ReactNode; storageKey: string; openWhen?: boolean | string | number }) {
  const simple = useSimple();
  const id = useId();
  const key = `gmx:view-open:${storageKey}`;
  const [open, setOpenState] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const setOpen = (v: boolean) => {
    setOpenState(v);
    try {
      window.sessionStorage.setItem(key, v ? '1' : '0');
    } catch {
      /* ignore */
    }
  };
  useEffect(() => {
    try {
      setOpenState(window.sessionStorage.getItem(key) === '1');
    } catch {
      /* ignore */
    }
  }, [key]);
  // a specific tab/detail asked for by the user opens the full view once — and it can still be folded again
  const [scrollReq, setScrollReq] = useState(0);
  useEffect(() => {
    if (!openWhen || !simple) return;
    setOpen(true);
    setScrollReq((n) => n + 1);
  }, [openWhen]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the request changes
  // scroll AFTER the content is committed un-hidden (on a phone it starts far below the summary)
  useEffect(() => {
    if (!scrollReq || !open) return;
    contentRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [scrollReq, open]);
  const toggle = () => setOpen(!open);
  return (
    <>
      {simple ? <div className="animate-fade-up" data-testid="simple-summary">{summary}</div> : null}
      {simple ? (
        <button type="button" onClick={toggle} aria-expanded={open} aria-controls={id} className="press mt-5 flex w-full items-center justify-between rounded-2xl border border-line bg-raised px-5 py-4 text-left text-[0.95rem] font-semibold text-ink hover:border-primary/40" data-testid="simple-more">
          <span>{open ? '간단히 접기' : more}</span>
          <ChevronDown className={cx('h-5 w-5 text-muted transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      ) : null}
      <div id={id} ref={contentRef} hidden={simple && !open} className={simple ? 'mt-5 scroll-mt-20' : undefined}>
        {children}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ current location (breadcrumb)

const DETAIL_LABEL: Record<string, { parent: string; label: string }> = {
  quotes: { parent: 'requests', label: '견적 상세' },
  orders: { parent: 'requests', label: '주문 상세' },
  requests: { parent: 'requests', label: '요청 상세' },
  'work-orders': { parent: 'planning', label: '작업지시' },
  rnd: { parent: 'rnd', label: '과제 상세' },
  experiments: { parent: 'experiments', label: '시험 상세' },
  customers: { parent: 'customers', label: '거래처 상세' },
};

/** 업무 그룹 › 현재 화면 › 상세 — shown on every AX screen (PC and mobile). */
export function Breadcrumb() {
  const { profile, base } = useTenant();
  const pathname = usePathname() ?? '';
  const rest = pathname.replace(`${base}/ax`, '').split('/').filter(Boolean);
  const [a, b] = rest;
  const moduleKey = a ? (DETAIL_LABEL[a] && b ? DETAIL_LABEL[a].parent : a === 'why' ? 'guide' : a) : '';
  let group: string | null = null;
  let screen: { label: string; path: string } | null = null;
  for (const g of profile.menu) {
    const it = g.items.find((x) => x.path === moduleKey || (a === 'experiments' && !b && x.path === 'rnd'));
    if (it) {
      group = g.label;
      screen = { label: it.label, path: it.path };
      break;
    }
  }
  if (!screen) {
    const home = profile.menu[0]?.items[0];
    group = profile.menu[0]?.label ?? null;
    screen = home ? { label: home.label, path: '' } : null;
  }
  const detail = a && b && DETAIL_LABEL[a] ? DETAIL_LABEL[a].label : a === 'why' ? '왜 이 AX인가' : a === 'experiments' && !b ? '시험·실험' : null;
  return (
    <nav aria-label="현재 위치" className="mb-3 flex min-w-0 items-center gap-1 overflow-hidden text-[0.8rem] text-muted" data-testid="breadcrumb">
      {group && <span className="hidden shrink-0 sm:inline">{group}</span>}
      {group && <ChevronRight className="hidden h-3.5 w-3.5 shrink-0 sm:inline" aria-hidden />}
      {screen && (detail ? <Link href={`${base}/ax${screen.path ? `/${screen.path}` : ''}`} className="shrink-0 hover:text-ink hover:underline">{screen.label}</Link> : <span className="font-semibold text-ink-2" aria-current="page">{screen.label}</span>)}
      {detail && <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden />}
      {detail && <span className="truncate font-semibold text-ink-2" aria-current="page">{detail}</span>}
    </nav>
  );
}
