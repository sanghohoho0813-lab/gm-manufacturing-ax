'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Columns2, Monitor, Smartphone } from 'lucide-react';
import { usePrefs, type DeviceView } from '../prefs';
import { Segmented } from '../components/ui';
import { useInFrame, useMediaQuery, useMounted } from './hooks';

/**
 * Device View (v4.1): [PC] [Mobile] [PC+Mobile]. The mobile view is the SAME app, SAME route and
 * SAME data rendered in a real 390px iframe; routes are synced both ways with origin-checked
 * postMessage. Inside the frame the switch is hidden, so previews can never nest.
 */

const MSG_ROUTE = 'gmx:route';
const MSG_NAV = 'gmx:navigate';

function currentPath(pathname: string, search: URLSearchParams | null): string {
  const s = new URLSearchParams(search?.toString() ?? '');
  s.delete('frame');
  const q = s.toString();
  return q ? `${pathname}?${q}` : pathname;
}

export function DeviceSwitch() {
  const { deviceView, set, ready } = usePrefs();
  const inFrame = useInFrame();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const mounted = useMounted();
  if (!mounted || !ready || inFrame || !desktop) return null;
  return (
    <Segmented<DeviceView>
      testId="device-switch"
      size="sm"
      value={deviceView}
      onChange={(v) => set({ deviceView: v })}
      // narrower headers show the label of the selected view only (icons + accessible names for the rest)
      options={([
        { value: 'pc', text: 'PC', icon: <Monitor className="h-3.5 w-3.5" /> },
        { value: 'mobile', text: 'Mobile', icon: <Smartphone className="h-3.5 w-3.5" /> },
        { value: 'dual', text: 'PC+Mobile', icon: <Columns2 className="h-3.5 w-3.5" /> },
      ] as const).map((o) => ({ value: o.value, icon: o.icon, ariaLabel: o.text, label: <span className={deviceView === o.value ? undefined : 'hidden min-[1700px]:inline'}>{o.text}</span> }))}
    />
  );
}

function PhoneFrame() {
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useRouter();
  const ref = useRef<HTMLIFrameElement>(null);
  const [initial] = useState(() => {
    const p = currentPath(pathname, search);
    return `${p}${p.includes('?') ? '&' : '?'}frame=mobile`;
  });
  const [scale, setScale] = useState(1);
  const path = currentPath(pathname, search);

  // parent → frame
  useEffect(() => {
    const w = ref.current?.contentWindow;
    if (w) w.postMessage({ type: MSG_NAV, path }, window.location.origin);
  }, [path]);
  // frame → parent
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== ref.current?.contentWindow) return;
      const data = e.data as { type?: string; path?: string };
      if (data?.type === MSG_ROUTE && typeof data.path === 'string' && data.path.startsWith('/') && data.path !== currentPath(window.location.pathname, new URLSearchParams(window.location.search))) {
        router.push(data.path);
      }
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [router]);
  useEffect(() => {
    const fit = () => setScale(Math.min(1, (window.innerHeight - 96) / (844 + 20)));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return (
    <div className="flex flex-col items-center" data-testid="device-frame-wrap">
      <div style={{ width: (390 + 20) * scale, height: (844 + 20) * scale }}>
        <div className="origin-top-left rounded-[46px] border-[10px] border-[#1d2229] bg-[#1d2229] shadow-frame" style={{ width: 410, height: 864, transform: `scale(${scale})` }}>
          <iframe ref={ref} src={initial} title="모바일 화면 (390px 실제 렌더링)" data-testid="device-frame" className="h-[844px] w-[390px] rounded-[36px] bg-canvas" />
        </div>
      </div>
      <p className="mt-2 text-center text-[0.72rem] text-muted">실제 390px 모바일 화면 · 같은 경로 · 같은 데이터</p>
    </div>
  );
}

/** Inside the frame: report route changes to the parent and follow parent navigation. */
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
      if (data?.type === MSG_NAV && typeof data.path === 'string' && data.path.startsWith('/') && data.path !== currentPath(window.location.pathname, new URLSearchParams(window.location.search))) router.push(data.path);
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [inFrame, router]);
  return null;
}

export function DeviceStage({ children, toolbar }: { children: ReactNode; toolbar: ReactNode }) {
  const { deviceView, ready } = usePrefs();
  const inFrame = useInFrame();
  const desktop = useMediaQuery('(min-width: 1024px)');
  const mounted = useMounted();
  if (!mounted || !ready || inFrame || !desktop || deviceView === 'pc') return <>{children}</>;
  if (deviceView === 'mobile') {
    return (
      <div className="min-h-[100dvh] bg-[radial-gradient(ellipse_at_top,rgb(var(--soft))_0%,rgb(var(--canvas))_60%)]" data-testid="mobile-stage">
        <div className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-raised/90 px-6 py-3 backdrop-blur">{toolbar}</div>
        <div className="flex justify-center py-6">
          <PhoneFrame />
        </div>
      </div>
    );
  }
  return (
    <div className="flex min-h-[100dvh] w-full" data-testid="dual-view">
      <div className="min-w-0 flex-[2_1_0%] overflow-x-clip" data-dual="true">
        {children}
      </div>
      <aside className="sticky top-0 flex h-[100dvh] w-[33%] min-w-[430px] shrink-0 flex-col items-center justify-center border-l border-line bg-[radial-gradient(ellipse_at_top,rgb(var(--soft))_0%,rgb(var(--canvas))_70%)] px-3">
        <PhoneFrame />
      </aside>
    </div>
  );
}

export function useDualMode(): boolean {
  const { deviceView, ready } = usePrefs();
  const inFrame = useInFrame();
  const desktop = useMediaQuery('(min-width: 1024px)');
  return ready && !inFrame && desktop && deviceView === 'dual';
}
