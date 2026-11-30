'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Columns2, Maximize2, Monitor, MonitorSmartphone, RefreshCw, Smartphone, X } from 'lucide-react';
import { usePrefs, type DeviceView } from '../prefs';
import { cx } from '../components/ui';
import { useInFrame, useMediaQuery, useMounted } from './hooks';
import { HeaderClock } from './HeaderClock';
import { safeAppPath } from './devicePath';
export { safeAppPath };

/**
 * Device View (v4.1 → v5.2).
 *
 * - `auto` (실제 기기에 맞게 보기) is the normal responsive app on the physical device.
 * - On a DESKTOP: `pc` = the real app, `mobile` = the same app in a real 390px frame, `dual` = app + frame.
 * - On a PHONE/TABLET (< 1024px): `mobile` = the real app, `pc` = the same app in a real 1280px frame
 *   (fit / 100%), `dual` = both frames in a compare screen (tabs — not side by side; it says so).
 * - The controls live in the HOST (header, settings, preview bar), never only inside content that a
 *   mode unmounts. Inside a frame the same controls send a request to the host (no nested previews).
 * Same route, same data, same role; routes are synced both ways with origin-checked postMessage.
 */

const MSG_ROUTE = 'gmx:route';
const MSG_NAV = 'gmx:navigate';
const MSG_DEVICE = 'gmx:device';
const MSG_READY = 'gmx:ready';

export const DEVICE_LABEL: Record<DeviceView, string> = { auto: '실제 기기에 맞게 보기', pc: 'PC 보기', mobile: '모바일 보기', dual: 'PC+모바일 보기' };
const DEVICE_SHORT: Record<DeviceView, string> = { auto: '실제 기기', pc: 'PC', mobile: '모바일', dual: 'PC+모바일' };
const DEVICE_ICON: Record<DeviceView, ReactNode> = {
  auto: <MonitorSmartphone className="h-3.5 w-3.5" aria-hidden />,
  pc: <Monitor className="h-3.5 w-3.5" aria-hidden />,
  mobile: <Smartphone className="h-3.5 w-3.5" aria-hidden />,
  dual: <Columns2 className="h-3.5 w-3.5" aria-hidden />,
};

function currentPath(pathname: string, search: URLSearchParams | null): string {
  const s = new URLSearchParams(search?.toString() ?? '');
  s.delete('frame');
  const q = s.toString();
  return q ? `${pathname}?${q}` : pathname;
}

export type DeviceLayout = 'actual' | 'mobileFrame' | 'dual' | 'pcFrame' | 'compare';

/** One place that decides what the device view means on THIS device. */
export function useDevice(allowPreview = true) {
  const { deviceView, set, ready } = usePrefs();
  const inFrame = useInFrame();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const mounted = useMounted();
  const layout: DeviceLayout =
    !mounted || !ready || inFrame || !allowPreview
      ? 'actual'
      : desktop
        ? deviceView === 'mobile' ? 'mobileFrame' : deviceView === 'dual' ? 'dual' : 'actual'
        : deviceView === 'pc' ? 'pcFrame' : deviceView === 'dual' ? 'compare' : 'actual';
  /** what the user sees as selected: on a desktop "실제 기기" and "PC" are the same screen */
  const selected: DeviceView = desktop && deviceView === 'auto' ? 'pc' : !desktop && deviceView === 'auto' ? 'mobile' : deviceView;
  const choose = (v: DeviceView) => {
    if (inFrame) {
      // inside a preview: ask the host (it owns the stage); never build a preview in a preview
      window.parent.postMessage({ type: MSG_DEVICE, view: v }, window.location.origin);
      return;
    }
    set({ deviceView: v });
  };
  return { deviceView, selected, layout, desktop, inFrame, ready: mounted && ready, choose };
}

/**
 * The device-view control. `variant`:
 * - `header`: PC / 모바일 / PC+모바일 (on a desktop PC == 실제 기기); labels only for the selected one
 * - `full`: all four options with full names (settings panel, preview bar)
 */
export function DeviceSwitch({ variant = 'header', testId = 'device-switch' }: { variant?: 'header' | 'full' | 'host'; testId?: string }) {
  const { selected, deviceView, choose, ready } = useDevice();
  if (!ready) return null;
  const opts: DeviceView[] = variant === 'header' ? ['pc', 'mobile', 'dual'] : ['auto', 'pc', 'mobile', 'dual'];
  return (
    <div className={cx('inline-flex rounded-xl border border-line bg-canvas p-1', variant === 'full' && 'flex-wrap')} role="radiogroup" aria-label="기기 보기" data-testid={testId}>
      {opts.map((v) => {
        // full list: exactly the stored choice is checked; header (no 실제 기기 option): PC stands for it on a desktop
        const active = variant === 'header' ? selected === v : deviceView === v;
        return (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={DEVICE_LABEL[v]}
            title={DEVICE_LABEL[v]}
            onClick={() => choose(v)}
            className={cx('press inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[0.78rem] font-medium', variant === 'host' ? 'h-11 min-w-[44px] justify-center md:h-8 md:min-w-0' : 'h-8', active ? 'bg-raised text-ink shadow-card ring-1 ring-line' : 'text-muted hover:text-ink')}
            data-testid={`${testId}-${v}`}
          >
            {DEVICE_ICON[v]}
            {variant === 'full' ? <><span className="hidden sm:inline">{DEVICE_LABEL[v]}</span><span className="sm:hidden">{DEVICE_SHORT[v]}</span></> : variant === 'host' ? <><span className="hidden md:inline">{DEVICE_LABEL[v]}</span><span className={cx('md:hidden', !active && 'sr-only')}>{DEVICE_SHORT[v]}</span></> : <span className={active ? undefined : 'hidden min-[1700px]:inline'}>{DEVICE_SHORT[v]}</span>}
          </button>
        );
      })}
    </div>
  );
}

function useRouteSync(ref: React.RefObject<HTMLIFrameElement | null>) {
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useRouter();
  const path = currentPath(pathname, search);
  const pathRef = useRef(path);
  pathRef.current = path;
  // host → frame: the frame FOLLOWS (replace), so one navigation = one history entry
  useEffect(() => {
    const w = ref.current?.contentWindow;
    if (w) w.postMessage({ type: MSG_NAV, path }, window.location.origin);
  }, [path, ref]);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== ref.current?.contentWindow) return;
      const data = e.data as { type?: string; path?: unknown };
      // a frame that just loaded asks where the host is (it never drags the host back to its first URL)
      if (data?.type === MSG_READY) {
        ref.current?.contentWindow?.postMessage({ type: MSG_NAV, path: pathRef.current }, window.location.origin);
        return;
      }
      if (data?.type !== MSG_ROUTE) return;
      const to = safeAppPath(data.path);
      // frame → host: the host follows with REPLACE as well (the frame's own entry is the history step)
      if (to && to !== currentPath(window.location.pathname, new URLSearchParams(window.location.search))) router.replace(to, { scroll: false });
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [router, ref]);
}

function useInitialSrc(kind: 'mobile' | 'pc') {
  const pathname = usePathname();
  const search = useSearchParams();
  const [initial] = useState(() => {
    const p = currentPath(pathname, search);
    return `${p}${p.includes('?') ? '&' : '?'}frame=${kind}`;
  });
  return initial;
}

function PhoneFrame({ reloadKey, maxHeight }: { reloadKey: number; maxHeight?: number }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const initial = useInitialSrc('mobile');
  const [scale, setScale] = useState(1);
  useRouteSync(ref);
  useEffect(() => {
    const fit = () => setScale(Math.min(1, ((maxHeight ?? window.innerHeight) - 110) / (844 + 20), (window.innerWidth - 24) / (390 + 20)));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [maxHeight]);
  return (
    <div className="flex flex-col items-center" data-testid="device-frame-wrap">
      <div style={{ width: (390 + 20) * scale, height: (844 + 20) * scale }}>
        <div className="origin-top-left rounded-[46px] border-[10px] border-[#1d2229] bg-[#1d2229] shadow-frame" style={{ width: 410, height: 864, transform: `scale(${scale})` }}>
          <iframe key={reloadKey} ref={ref} src={initial} title="모바일 화면 (390px 실제 렌더링)" data-testid="device-frame" className="h-[844px] w-[390px] rounded-[36px] bg-canvas" />
        </div>
      </div>
      <p className="mt-2 text-center text-[0.72rem] text-muted">실제 390px 모바일 화면 · 같은 경로 · 같은 데이터</p>
    </div>
  );
}

/** A real 1280px PC layout inside a phone/tablet: fit-to-width or 100% (scrolls inside its own box, never the page). */
function PcFrame({ reloadKey, availHeight }: { reloadKey: number; availHeight: number }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const initial = useInitialSrc('pc');
  const [zoom, setZoom] = useState<'fit' | 'full'>('fit');
  const [w, setW] = useState(360);
  useRouteSync(ref);
  useEffect(() => {
    const measure = () => setW(box.current?.clientWidth ?? window.innerWidth);
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  const caption = useRef<HTMLDivElement>(null);
  const [capH, setCapH] = useState(40);
  useEffect(() => {
    const el = caption.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCapH(Math.ceil(el.getBoundingClientRect().height) + 8));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const LOGICAL = 1280;
  const scale = zoom === 'fit' ? Math.min(1, w / LOGICAL) : 1;
  const boxH = Math.max(240, availHeight - capH);
  const frameH = Math.max(480, Math.round(boxH / scale));
  return (
    <div className="w-full" data-testid="pc-frame-wrap">
      <div ref={caption} className="mb-2 flex items-center justify-between gap-2 px-1 text-[0.74rem] text-muted">
        <span className="min-w-0">실제 1280px PC 화면 · {zoom === 'fit' ? `맞춤 ${Math.round(scale * 100)}%` : '100% (상자 안에서 이동)'}</span>
        <button type="button" onClick={() => setZoom(zoom === 'fit' ? 'full' : 'fit')} className="press inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-line bg-raised px-2 py-1 text-ink" data-testid="pc-frame-zoom">
          <Maximize2 className="h-3.5 w-3.5" aria-hidden /> {zoom === 'fit' ? '100%' : '맞춤'}
        </button>
      </div>
      <div ref={box} className={cx('w-full rounded-xl border border-line bg-canvas', zoom === 'full' ? 'overflow-auto' : 'overflow-hidden')} style={{ height: boxH }}>
        <div style={{ width: LOGICAL * scale, height: frameH * scale }}>
          <iframe key={reloadKey} ref={ref} src={initial} title="PC 화면 (1280px 실제 렌더링)" data-testid="device-frame-pc" className="origin-top-left bg-canvas" style={{ width: LOGICAL, height: frameH, transform: `scale(${scale})` }} />
        </div>
      </div>
    </div>
  );
}

let frameAnnounced = false;

/** Inside a frame: say "ready", report the frame's own navigations, and FOLLOW host navigation with replace. */
export function FrameSync() {
  const inFrame = useInFrame();
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useRouter();
  const path = currentPath(pathname, search);
  const following = useRef<string | null>(null);
  useEffect(() => {
    if (!inFrame) return;
    if (!frameAnnounced) {
      // first render of THIS frame document: do NOT report the (possibly stale) initial URL — ask the host.
      // Module-level flag: switching AX ↔ portal inside the frame remounts this component but must not
      // ask again (the host would answer with its old path and undo the switch).
      frameAnnounced = true;
      window.parent.postMessage({ type: MSG_READY }, window.location.origin);
      return;
    }
    if (following.current === path) {
      following.current = null; // this change came from the host — do not echo it back
      return;
    }
    window.parent.postMessage({ type: MSG_ROUTE, path }, window.location.origin);
  }, [inFrame, path]);
  useEffect(() => {
    if (!inFrame) return;
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      const data = e.data as { type?: string; path?: unknown };
      if (data?.type !== MSG_NAV) return;
      const to = safeAppPath(data.path);
      if (to && to !== currentPath(window.location.pathname, new URLSearchParams(window.location.search))) {
        following.current = to;
        router.replace(to, { scroll: false });
      }
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [inFrame, router]);
  return null;
}

/** The persistent control bar of every preview: current mode, all options, exit, retry, live clock. */
function DeviceHostBar({ layout, extra, onRetry, barRef }: { layout: DeviceLayout; extra?: ReactNode; onRetry: () => void; barRef: React.RefObject<HTMLDivElement | null> }) {
  const { choose } = useDevice();
  const label = layout === 'mobileFrame' ? '모바일 보기 미리보기 (390px)' : layout === 'pcFrame' ? 'PC 보기 미리보기 (1280px)' : layout === 'compare' ? 'PC+모바일 비교 (탭으로 번갈아 보기)' : 'PC+모바일 보기';
  return (
    <div ref={barRef} tabIndex={-1} style={{ outline: 'none' }} className="sticky top-0 z-40 border-b border-line bg-raised/95 px-3 py-1.5 backdrop-blur md:px-6 md:py-2" data-testid="device-host-bar" aria-label={`${label} — 기기 보기 제어`}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="text-[0.8rem] font-bold text-ink" data-testid="device-host-label">{label}</span>
          <HeaderClock testId="host-clock" className="text-[0.74rem]" />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {extra}
          <DeviceSwitch variant="host" testId="host-device-switch" />
          <button type="button" onClick={onRetry} className="press inline-flex h-11 min-w-[44px] items-center justify-center gap-1 rounded-lg border border-line bg-raised px-2.5 text-[0.78rem] text-ink-2 md:h-9" aria-label="미리보기 다시 불러오기" title="미리보기 다시 불러오기" data-testid="device-retry">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden /><span className="hidden md:inline">다시 불러오기</span>
          </button>
          <button type="button" onClick={() => choose('auto')} className="press inline-flex h-11 items-center gap-1 whitespace-nowrap rounded-lg bg-primary px-3 text-[0.8rem] font-bold text-on-primary md:h-9" aria-label="미리보기 종료 — 실제 기기에 맞게 보기" data-testid="device-exit">
            <X className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">미리보기 </span>종료
          </button>
        </div>
      </div>
    </div>
  );
}

/** Height of an element, kept up to date (the preview bar wraps differently on each width). */
function useHeight(ref: React.RefObject<HTMLElement | null>, active: boolean) {
  const [h, setH] = useState(0);
  useEffect(() => {
    if (!active || !ref.current) {
      setH(0);
      return;
    }
    const el = ref.current;
    const ro = new ResizeObserver(() => setH(Math.ceil(el.getBoundingClientRect().height)));
    ro.observe(el);
    setH(Math.ceil(el.getBoundingClientRect().height));
    return () => ro.disconnect();
  }, [ref, active]);
  return h;
}

function useViewportHeight() {
  const [h, setH] = useState(800);
  useEffect(() => {
    const on = () => setH(window.innerHeight);
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return h;
}

export function DeviceStage({ children, toolbar, allowPreview = true }: { children: ReactNode; toolbar?: ReactNode; allowPreview?: boolean }) {
  const { layout } = useDevice(allowPreview);
  const [reloadKey, setReloadKey] = useState(0);
  const [tab, setTab] = useState<'pc' | 'mobile'>('pc');
  const preview = layout !== 'actual';
  const barRef = useRef<HTMLDivElement>(null);
  const barH = useHeight(barRef, preview);
  const vh = useViewportHeight();
  // sticky app headers and the side frame sit BELOW the preview bar (never under it)
  useEffect(() => {
    document.documentElement.style.setProperty('--device-bar-h', `${preview ? barH : 0}px`);
    return () => document.documentElement.style.setProperty('--device-bar-h', '0px');
  }, [preview, barH]);
  // focus follows the switch: the bar when a preview opens, the page when it closes
  const prevLayout = useRef(layout);
  useEffect(() => {
    if (prevLayout.current === layout) return;
    const wasPreview = prevLayout.current !== 'actual';
    prevLayout.current = layout;
    if (layout !== 'actual') barRef.current?.focus({ preventScroll: true });
    else if (wasPreview) document.getElementById('main')?.focus({ preventScroll: true });
  }, [layout]);
  const retry = () => setReloadKey((k) => k + 1);
  const appHidden = layout === 'mobileFrame' || layout === 'pcFrame' || layout === 'compare';
  const testId = layout === 'mobileFrame' ? 'mobile-stage' : layout === 'pcFrame' ? 'pc-stage' : layout === 'compare' ? 'compare-stage' : layout === 'dual' ? 'dual-view' : undefined;
  // the visible area for a frame: the screen minus the bar, the tab row / caption and some padding
  // the visible area for a frame: screen − preview bar − stage padding − (compare tab row); PcFrame subtracts its caption
  const avail = Math.max(160, vh - barH - 32 - (layout === 'compare' ? 60 : 0));
  const showPhone = layout === 'mobileFrame' || layout === 'dual' || (layout === 'compare' && tab === 'mobile');
  const showPc = layout === 'pcFrame' || (layout === 'compare' && tab === 'pc');
  // The real app and each preview frame stay mounted at FIXED places in the tree in every mode (only
  // hidden/shown), so switching views never reloads a frame or loses search text and unsaved input (v5.2 §2.3).
  return (
    <div data-testid={testId} className={cx(preview && 'min-h-[100dvh]', layout === 'mobileFrame' && 'bg-[radial-gradient(ellipse_at_top,rgb(var(--soft))_0%,rgb(var(--canvas))_60%)]', (layout === 'pcFrame' || layout === 'compare') && 'bg-canvas')}>
      {preview && <DeviceHostBar layout={layout} extra={layout === 'mobileFrame' ? toolbar : undefined} onRetry={retry} barRef={barRef} />}
      {layout === 'compare' && (
        <div className="px-3 pt-3">
          <div className="inline-flex rounded-xl border border-line bg-raised p-1" role="tablist" aria-label="비교할 화면">
            {(['pc', 'mobile'] as const).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx('press h-9 rounded-lg px-4 text-[0.84rem] font-medium', tab === t ? 'bg-canvas text-ink shadow-card ring-1 ring-line' : 'text-muted')} data-testid={`compare-tab-${t}`}>
                {t === 'pc' ? 'PC 화면' : '모바일 화면'}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className={layout === 'dual' ? 'flex w-full' : undefined}>
        <div hidden={appHidden} className={layout === 'dual' ? 'min-w-0 flex-[2_1_0%] overflow-x-clip' : undefined} data-dual={layout === 'dual' ? 'true' : undefined}>
          {children}
        </div>
        {/* phone frame slot: the same element for 모바일 / PC+모바일 / 비교 */}
        <div
          hidden={!showPhone}
          className={cx(
            layout === 'dual' && 'sticky flex w-[33%] min-w-[430px] shrink-0 flex-col items-center justify-center border-l border-line bg-[radial-gradient(ellipse_at_top,rgb(var(--soft))_0%,rgb(var(--canvas))_70%)] px-3',
            (layout === 'mobileFrame' || layout === 'compare') && 'flex justify-center py-4',
          )}
          style={layout === 'dual' ? { top: barH, height: `calc(100dvh - ${barH}px)` } : undefined}
        >
          {/* the phone frame's own caption (≈28px) and slot padding (≈32px) are inside `avail` too */}
          {(layout === 'mobileFrame' || layout === 'dual' || layout === 'compare') && <PhoneFrame reloadKey={reloadKey} maxHeight={layout === 'dual' ? vh - barH + 40 : avail + 40} />}
        </div>
        {/* PC frame slot: the same element for PC 보기 / 비교 (phones) */}
        <div hidden={!showPc} className="p-3">
          {(layout === 'pcFrame' || layout === 'compare') && <PcFrame reloadKey={reloadKey} availHeight={avail} />}
        </div>
      </div>
    </div>
  );
}

export function useDualMode(): boolean {
  return useDevice().layout === 'dual';
}
