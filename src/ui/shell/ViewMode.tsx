'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Check, ChevronDown, ChevronRight, LayoutList, LayoutPanelTop } from 'lucide-react';
import { usePrefs } from '../prefs';
import { cx } from '../components/ui';
import { useTenant } from '../data/TenantProvider';

/**
 * 기본 보기 / 간편하게 보기 switch (v5.2): 기본 = soft blue + list icon, 간편 = soft mint/teal +
 * single-card icon (not the AI sparkle — AI keeps its fixed violet). The selected option has a soft
 * full background, an equal 4-side ring, a check mark and its name in words; aria-checked always.
 * Not to be confused with the device view (PC / 모바일).
 */
const VIEW_STYLE = {
  standard: { on: 'bg-[rgb(var(--view-std-bg))] text-[rgb(var(--view-std-fg))] ring-1 ring-[rgb(var(--view-std-fg)/0.35)]', icon: 'text-[rgb(var(--view-std-fg))]' },
  simple: { on: 'bg-[rgb(var(--view-simple-bg))] text-[rgb(var(--view-simple-fg))] ring-1 ring-[rgb(var(--view-simple-fg)/0.35)]', icon: 'text-[rgb(var(--view-simple-fg))]' },
} as const;

export function ViewToggle({ compact, testId = 'view-toggle', header }: { compact?: boolean; testId?: string; header?: boolean }) {
  const { view, set } = usePrefs();
  const opts = [
    { v: 'standard' as const, full: '기본 보기', short: '기본', Icon: LayoutList },
    { v: 'simple' as const, full: '간편하게 보기', short: '간편', Icon: LayoutPanelTop },
  ];
  return (
    <div className="inline-flex shrink-0 rounded-xl border border-line bg-canvas p-1" role="radiogroup" aria-label="화면 보기 방식" data-testid={testId}>
      {opts.map((o) => {
        const on = view === o.v;
        // the selected option always shows its name; in a narrow header the other one may be icon-only
        const label = compact ? o.short : header ? (on ? <><span className="hidden min-[1700px]:inline">{o.full}</span><span className="min-[1700px]:hidden">{o.short}</span></> : <><span className="hidden min-[1700px]:inline">{o.full}</span><span className="hidden xl:inline min-[1700px]:hidden">{o.short}</span></>) : o.full;
        return (
          <button
            key={o.v}
            type="button"
            role="radio"
            aria-checked={on}
            title={o.full}
            aria-label={o.full}
            onClick={() => set({ view: o.v })}
            className={cx('press inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-[0.78rem] font-medium', on ? `${VIEW_STYLE[o.v].on} font-bold` : 'text-muted hover:text-ink')}
            data-testid={`${testId}-${o.v}`}
            data-view-option={o.v}
          >
            <o.Icon className={cx('h-4 w-4', VIEW_STYLE[o.v].icon)} aria-hidden />
            {label}
            {on && <Check className="h-3.5 w-3.5" aria-hidden />}
          </button>
        );
      })}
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
  // an experiment belongs to the R&D project menu (the list breadcrumb says the same — v5.3)
  experiments: { parent: 'rnd', label: '시험 상세' },
  customers: { parent: 'customers', label: '거래처 상세' },
};

/** The menu label a role sees: the owner's "대표 대시보드" reads "내 업무 대시보드" for everyone else (same screen, role-first content). */
export function roleMenuLabel(key: string, label: string, role: string): string {
  return key === 'dashboard' && label.startsWith('대표') && !['owner', 'manager'].includes(role) ? '내 업무 대시보드' : label;
}

function useLocation() {
  const { profile, base, actor } = useTenant();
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
      screen = { label: roleMenuLabel(it.key, it.label, actor.role), path: it.path };
      break;
    }
  }
  if (!screen) {
    const home = profile.menu[0]?.items[0];
    group = profile.menu[0]?.label ?? null;
    screen = home ? { label: roleMenuLabel(home.key, home.label, actor.role), path: '' } : null;
  }
  const detail = a && b && DETAIL_LABEL[a] ? DETAIL_LABEL[a].label : a === 'why' ? '왜 이 AX인가' : a === 'experiments' && !b ? '시험·실험' : null;
  return { base, group, screen, detail };
}

/** "운영 › 생산계획 › 작업지시" as plain text (full menu header). */
export function CurrentLocationText() {
  const { group, screen, detail } = useLocation();
  return <span className="font-medium text-ink">{[group, screen?.label, detail].filter(Boolean).join(' › ')}</span>;
}

/** 업무 그룹 › 현재 화면 › 상세 — shown on every AX screen (PC and mobile; wraps instead of hiding on phones). */
export function Breadcrumb() {
  const { base, group, screen, detail } = useLocation();
  return (
    <nav aria-label="현재 위치" className="mb-3 flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 text-[0.8rem] text-muted" data-testid="breadcrumb">
      {group && <span className="shrink-0">{group}</span>}
      {group && <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden />}
      {screen && (detail ? <Link href={`${base}/ax${screen.path ? `/${screen.path}` : ''}`} className="shrink-0 hover:text-ink hover:underline">{screen.label}</Link> : <span className="font-semibold text-ink-2" aria-current="page">{screen.label}</span>)}
      {detail && <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden />}
      {detail && <span className="min-w-0 break-words font-semibold text-ink-2" aria-current="page">{detail}</span>}
    </nav>
  );
}
