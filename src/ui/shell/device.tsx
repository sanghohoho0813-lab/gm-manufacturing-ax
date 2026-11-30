'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Columns2, Maximize2, Monitor, MonitorSmartphone, RefreshCw, Smartphone, X } from 'lucide-react';
import { usePrefs, type DeviceView } from '../prefs';
import { cx } from '../components/ui';
import { useInFrame, useMediaQuery, useMounted } from './hooks';
import { HeaderClock } from './HeaderClock';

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
export function useDevice() {
  const { deviceView, set, ready } = usePrefs();
  const inFrame = useInFrame();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const mounted = useMounted();
  const layout: DeviceLayout =
    !mounted || !ready || inFrame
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
export function DeviceSwitch({ variant = 'header', testId = 'device-switch' }: { variant?: 'header' | 'full'; testId?: string }) {
  const { selected, deviceView, choose, ready } = useDevice();
  if (!ready) return null;
  const opts: DeviceView[] = variant === 'full' ? ['auto', 'pc', 'mobile', 'dual'] : ['pc', 'mobile', 'dual'];
  return (
    <div className={cx('inline-flex rounded-xl border border-line bg-canvas p-1', variant === 'full' && 'flex-wrap')} role="radiogroup" aria-label="기기 보기" data-testid={testId}>
      {opts.map((v) => {
        // full list: exactly the stored choice is checked; header (no 실제 기기 option): PC stands for it on a desktop
        const active = variant === 'full' ? deviceView === v : selected === v;
        return (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={DEVICE_LABEL[v]}
            title={DEVICE_LABEL[v]}
            onClick={() => choose(v)}
            className={cx('press inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[0.78rem] font-medium', active ? 'bg-raised text-ink shadow-card ring-1 ring-line' : 'text-muted hover:text-ink')}
            data-testid={`${testId}-${v}`}
          >
            {DEVICE_ICON[v]}
            {variant === 'full' ? <><span className="hidden sm:inline">{DEVICE_LABEL[v]}</span><span className="sm:hidden">{DEVICE_SHORT[v]}</span></> : <span className={active ? undefined : 'hidden min-[1700px]:inline'}>{DEVICE_SHORT[v]}</span>}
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
  // host → frame
  useEffect(() => {
    const w = ref.current?.contentWindow;
    if (w) w.postMessage({ type: MSG_NAV, path }, window.location.origin);
  }, [path, ref]);
  // frame → host
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== ref.current?.contentWindow) return;
      const data = e.data as { type?: string; path?: string };
      if (data?.type === MSG_ROUTE && typeof data.path === 'string' && data.path.startsWith('/') && !data.path.startsWith('//') && data.path !== currentPath(window.location.pathname, new URLSearchParams(window.location.search))) {
        router.push(data.path);
      }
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
  const LOGICAL = 1280;
  const scale = zoom === 'fit' ? Math.min(1, w / LOGICAL) : 1;
  const frameH = Math.max(480, Math.round(availHeight / scale));
  return (
    <div className="w-full" data-testid="pc-frame-wrap">
      <div className="mb-2 flex items-center justify-between gap-2 px-1 text-[0.74rem] text-muted">
        <span>실제 1280px PC 화면 {zoom === 'fit' ? `· 화면에 맞춤(${Math.round(scale * 100)}%)` : '· 100% (안에서 좌우로 이동)'}</span>
        <button type="button" onClick={() => setZoom(zoom === 'fit' ? 'full' : 'fit')} className="press inline-flex items-center gap-1 rounded-lg border border-line bg-raised px-2 py-1 text-ink" data-testid="pc-frame-zoom">
          <Maximize2 className="h-3.5 w-3.5" aria-hidden /> {zoom === 'fit' ? '100%로 보기' : '화면에 맞춤'}
        </button>
      </div>
      <div ref={box} className={cx('w-full rounded-xl border border-line bg-canvas', zoom === 'full' ? 'overflow-auto' : 'overflow-hidden')} style={{ height: availHeight }}>
        <div style={{ width: LOGICAL * scale, height: frameH * scale }}>
          <iframe key={reloadKey} ref={ref} src={initial} title="PC 화면 (1280px 실제 렌더링)" data-testid="device-frame-pc" className="origin-top-left bg-canvas" style={{ width: LOGICAL, height: frameH, transform: `scale(${scale})` }} />
        </div>
      </div>
    </div>
  );
}

/** Inside a frame: report route changes to the host and follow host navigation. */
export function FrameSync() {
  const inFrame = useInFrame();
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useRouter();
  const path = currentPath(pathname, search);
  useEffect(() => {
    if (!inFrame) return;
    window.parent.postMessage({ type: MSG_ROUTE, path }, window.location.origin);
  }, [inFrame, path]);
  useEffect(() => {
    if (!inFrame) return;
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      const data = e.data as { type?: string; path?: string };
      if (data?.type === MSG_NAV && typeof data.path === 'string' && data.path.startsWith('/') && !data.path.startsWith('//') && data.path !== currentPath(window.location.pathname, new URLSearchParams(window.location.search))) router.push(data.path);
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [inFrame, router]);
  return null;
}

/** The persistent control bar of every preview: current mode, all options, exit, retry, live clock. */
function DeviceHostBar({ layout, extra, onRetry }: { layout: DeviceLayout; extra?: ReactNode; onRetry: () => void }) {
  const { choose } = useDevice();
  const label = layout === 'mobileFrame' ? '모바일 보기 미리보기 (390px)' : layout === 'pcFrame' ? 'PC 보기 미리보기 (1280px)' : layout === 'compare' ? 'PC+모바일 비교 (좁은 화면: 탭으로 번갈아 보기)' : 'PC+모바일 보기';
  return (
    <div className="sticky top-0 z-40 border-b border-line bg-raised/95 px-3 py-2 backdrop-blur md:px-6" data-testid="device-host-bar">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[0.82rem] font-bold text-ink" data-testid="device-host-label">{label}</div>
          <HeaderClock testId="host-clock" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {extra}
          <DeviceSwitch variant="full" testId="host-device-switch" />
          <button type="button" onClick={onRetry} className="press inline-flex h-9 items-center gap-1 rounded-lg border border-line bg-raised px-2.5 text-[0.78rem] text-ink-2" aria-label="미리보기 다시 불러오기" data-testid="device-retry">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden /> 다시 불러오기
          </button>
          <button type="button" onClick={() => choose('auto')} className="press inline-flex h-9 items-center gap-1 rounded-lg bg-primary px-3 text-[0.8rem] font-bold text-on-primary" data-testid="device-exit">
            <X className="h-4 w-4" aria-hidden /> 미리보기 종료
          </button>
        </div>
      </div>
    </div>
  );
}

function useAvailHeight(offset: number) {
  const [h, setH] = useState(600);
  useEffect(() => {
    const on = () => setH(Math.max(360, window.innerHeight - offset));
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, [offset]);
  return h;
}

export function DeviceStage({ children, toolbar }: { children: ReactNode; toolbar?: ReactNode }) {
  const { layout } = useDevice();
  const [reloadKey, setReloadKey] = useState(0);
  const [tab, setTab] = useState<'pc' | 'mobile'>('pc');
  const avail = useAvailHeight(layout === 'compare' ? 190 : 150);
  const retry = () => setReloadKey((k) => k + 1);
  const preview = layout !== 'actual';
  const appHidden = layout === 'mobileFrame' || layout === 'pcFrame' || layout === 'compare';
  const testId = layout === 'mobileFrame' ? 'mobile-stage' : layout === 'pcFrame' ? 'pc-stage' : layout === 'compare' ? 'compare-stage' : layout === 'dual' ? 'dual-view' : undefined;
  // The real app stays mounted at the SAME place in the tree in every mode (hidden while only frames are
  // shown), so switching views never loses search text, open tabs or unsaved input (v5.2 §2.3).
  return (
    <div data-testid={testId} className={cx(preview && 'min-h-[100dvh]', layout === 'mobileFrame' && 'bg-[radial-gradient(ellipse_at_top,rgb(var(--soft))_0%,rgb(var(--canvas))_60%)]', (layout === 'pcFrame' || layout === 'compare') && 'bg-canvas')}>
      {preview && <DeviceHostBar layout={layout} extra={layout === 'mobileFrame' ? toolbar : undefined} onRetry={retry} />}
      <div className={layout === 'dual' ? 'flex w-full' : undefined}>
        <div hidden={appHidden} className={layout === 'dual' ? 'min-w-0 flex-[2_1_0%] overflow-x-clip' : undefined} data-dual={layout === 'dual' ? 'true' : undefined}>
          {children}
        </div>
        {layout === 'dual' && (
          <aside className="sticky top-[60px] flex h-[calc(100dvh-60px)] w-[33%] min-w-[430px] shrink-0 flex-col items-center justify-center border-l border-line bg-[radial-gradient(ellipse_at_top,rgb(var(--soft))_0%,rgb(var(--canvas))_70%)] px-3">
            <PhoneFrame reloadKey={reloadKey} />
          </aside>
        )}
        {layout === 'mobileFrame' && (
          <div className="flex justify-center py-6">
            <PhoneFrame reloadKey={reloadKey} />
          </div>
        )}
        {layout === 'pcFrame' && (
          <div className="p-3">
            <PcFrame reloadKey={reloadKey} availHeight={avail} />
          </div>
        )}
        {layout === 'compare' && (
          <div className="p-3">
            <div className="mb-2 inline-flex rounded-xl border border-line bg-raised p-1" role="tablist" aria-label="비교할 화면">
              {(['pc', 'mobile'] as const).map((t) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx('press h-9 rounded-lg px-4 text-[0.84rem] font-medium', tab === t ? 'bg-canvas text-ink shadow-card ring-1 ring-line' : 'text-muted')} data-testid={`compare-tab-${t}`}>
                  {t === 'pc' ? 'PC 화면' : '모바일 화면'}
                </button>
              ))}
            </div>
            {/* both stay mounted so switching tabs keeps each screen's state */}
            <div hidden={tab !== 'pc'}><PcFrame reloadKey={reloadKey} availHeight={avail} /></div>
            <div hidden={tab !== 'mobile'} className="flex justify-center"><PhoneFrame reloadKey={reloadKey} maxHeight={avail + 110} /></div>
          </div>
        )}
      </div>
    </div>
  );
}

export function useDualMode(): boolean {
  return useDevice().layout === 'dual';
}
