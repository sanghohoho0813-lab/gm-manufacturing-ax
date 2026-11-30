'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEFAULT_THEME, THEMES, type ThemeDef } from '@/config/themes';

/**
 * Per-viewer display preferences (theme, font scale, motion, device view). These are UI
 * conveniences only — stored in localStorage, shared by the parent window and the 390px device
 * frame (same origin) so both always show the same state.
 */

export type FontScale = 'sm' | 'md' | 'lg';
/**
 * 기본 보기(standard) / 간편하게 보기(simple). A presentation choice ONLY: both show the same
 * data, permissions, calculations and functions — simple puts the main decisions first and opens
 * details on request. Independent from theme, font scale, role, device view and DEMO/LIVE.
 */
export type ViewDensity = 'standard' | 'simple';
/**
 * Device view (v5.2). `auto` = 실제 기기에 맞게 보기 (normal responsive app on the physical device).
 * `pc` / `mobile` / `dual` are previews when they differ from the device: on a desktop `pc` is the
 * real app and `mobile` / `dual` render the same app in a real 390px frame; on a phone `mobile` is
 * the real app and `pc` / `dual` render a real 1280px frame. A preview never removes the controls.
 */
export type DeviceView = 'auto' | 'pc' | 'mobile' | 'dual';
export interface Prefs {
  theme: ThemeDef['id'];
  font: FontScale;
  reducedMotion: boolean;
  deviceView: DeviceView;
  view: ViewDensity;
  tourDone: Record<string, boolean>;
}

const KEY = 'gmx:prefs:v1';
const DEFAULT: Prefs = { theme: DEFAULT_THEME, font: 'md', reducedMotion: false, deviceView: 'auto', view: 'standard', tourDone: {} };
/** Marker written with every save since v5.2: older stored `deviceView: 'pc'` was a default, not a choice. */
const DEVICE_V = 2;

export function readPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULT;
    const stored = JSON.parse(raw) as Partial<Prefs> & { deviceV?: number };
    const p = { ...DEFAULT, ...stored };
    // migration: before v5.2 every save wrote deviceView 'pc' (also on phones, where no switch existed)
    if (stored.deviceV !== DEVICE_V && stored.deviceView === 'pc') p.deviceView = 'auto';
    if (!THEMES.some((t) => t.id === p.theme)) p.theme = DEFAULT_THEME;
    if (!['sm', 'md', 'lg'].includes(p.font)) p.font = 'md';
    if (!['auto', 'pc', 'mobile', 'dual'].includes(p.deviceView)) p.deviceView = 'auto';
    if (p.view !== 'simple' && p.view !== 'standard') p.view = 'standard';
    p.reducedMotion = p.reducedMotion === true;
    const td = p.tourDone as unknown;
    p.tourDone = td && typeof td === 'object' && !Array.isArray(td) ? Object.fromEntries(Object.entries(td as Record<string, unknown>).filter(([, v]) => typeof v === 'boolean')) as Record<string, boolean> : {};
    // only known keys are kept (nothing foreign is written back)
    return { theme: p.theme, font: p.font, reducedMotion: p.reducedMotion, deviceView: p.deviceView, view: p.view, tourDone: p.tourDone };
  } catch {
    return DEFAULT;
  }
}

function apply(p: Prefs) {
  const el = document.documentElement;
  el.dataset.theme = p.theme;
  el.dataset.font = p.font;
  el.dataset.motion = p.reducedMotion ? 'reduced' : 'auto';
  el.dataset.view = p.view;
}

interface PrefsCtx extends Prefs {
  set: (patch: Partial<Prefs>) => void;
  ready: boolean;
}

const Ctx = createContext<PrefsCtx | null>(null);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const p = readPrefs();
    setPrefs(p);
    apply(p);
    setReady(true);
    // a frame (390px / 1280px preview) asks the host to change the device view — the host owns the controls
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const frames = Array.from(document.querySelectorAll('iframe[data-testid^="device-frame"]')) as HTMLIFrameElement[];
      if (!frames.some((f) => f.contentWindow === e.source)) return;
      const d = e.data as { type?: string; view?: unknown };
      if (d?.type !== 'gmx:device' || !['auto', 'pc', 'mobile', 'dual'].includes(String(d.view))) return;
      setPrefs((cur) => {
        const next = { ...cur, deviceView: d.view as DeviceView };
        try {
          window.localStorage.setItem(KEY, JSON.stringify({ ...next, deviceV: DEVICE_V }));
        } catch {
          /* ignore */
        }
        apply(next);
        return next;
      });
    };
    window.addEventListener('message', onMsg);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== KEY) return;
      const next = readPrefs();
      setPrefs(next);
      apply(next);
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('message', onMsg);
    };
  }, []);
  const set = useCallback((patch: Partial<Prefs>) => {
    setPrefs((cur) => {
      const next = { ...cur, ...patch };
      try {
        window.localStorage.setItem(KEY, JSON.stringify({ ...next, deviceV: DEVICE_V }));
      } catch {
        /* storage unavailable: keep in memory */
      }
      apply(next);
      return next;
    });
  }, []);
  const value = useMemo(() => ({ ...prefs, set, ready }), [prefs, set, ready]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePrefs(): PrefsCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('PrefsProvider missing');
  return v;
}

/** Inline script that applies stored prefs before first paint (prevents theme flash). */
export const PREFS_BOOT_SCRIPT = `(function(){try{var p=JSON.parse(localStorage.getItem('${KEY}')||'{}');var e=document.documentElement;e.dataset.theme=p.theme||'${DEFAULT_THEME}';e.dataset.font=p.font||'md';e.dataset.motion=p.reducedMotion?'reduced':'auto';e.dataset.view=p.view==='simple'?'simple':'standard';}catch(_){document.documentElement.dataset.theme='${DEFAULT_THEME}';}})();`;
