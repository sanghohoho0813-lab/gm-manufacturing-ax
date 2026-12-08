'use client';

import { useEffect, useState } from 'react';

export function useMounted(): boolean {
  const [m, setM] = useState(false);
  useEffect(() => setM(true), []);
  return m;
}

/** true when rendered inside the 390px device-view iframe (recursive preview is blocked there). */
export function useInFrame(): boolean {
  const [v, setV] = useState(false);
  useEffect(() => {
    try {
      setV(window.self !== window.top);
    } catch {
      setV(true);
    }
  }, []);
  return v;
}

export function useMediaQuery(q: string): boolean {
  const [v, setV] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setV(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [q]);
  return v;
}

/** Ticking clock (1s) rendered only after mount to avoid SSR/CSR hydration mismatch. */
export function useClock(intervalMs = 1000): Date | null {
  const [d, setD] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setD(new Date());
    tick();
    const t = setInterval(tick, intervalMs);
    // a background tab's timers are throttled: refresh at once when the tab becomes visible again
    const onVis = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [intervalMs]);
  return d;
}

const WD = ['일', '월', '화', '수', '목', '금', '토'];
export function formatClock(d: Date, tz = 'Asia/Seoul'): { date: string; short: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const ymd = `${g('year')}-${g('month')}-${g('day')}`;
  const wd = WD[new Date(`${ymd}T12:00:00Z`).getUTCDay()];
  const hh = g('hour') === '24' ? '00' : g('hour');
  return { date: `${g('year')}.${g('month')}.${g('day')} (${wd})`, short: `${g('month')}.${g('day')} ${wd}`, time: `${hh}:${g('minute')}:${g('second')}` };
}

/**
 * Keep a screen's tab in step with `?tab=` AFTER mount too: re-clicking the sidebar entry (same route,
 * no tab) or Back/Forward between tabs changes only the URL, and the screen must follow it.
 * The screen still owns its state; this only reacts to URL changes.
 */
export function useFollowUrlTab<T extends string>(urlTab: string | null, keys: readonly T[], fallback: T, tab: T, setTab: (t: T) => void): void {
  useEffect(() => {
    const want = (urlTab && (keys as readonly string[]).includes(urlTab) ? urlTab : fallback) as T;
    if (want !== tab) setTab(want);
    // the URL (and a role-dependent default) drive this; local tab changes write the URL themselves
  }, [urlTab, fallback]); // eslint-disable-line react-hooks/exhaustive-deps
}
