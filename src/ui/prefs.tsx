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
export type DeviceView = 'pc' | 'mobile' | 'dual';
export interface Prefs {
  theme: ThemeDef['id'];
  font: FontScale;
  reducedMotion: boolean;
  deviceView: DeviceView;
  view: ViewDensity;
  tourDone: Record<string, boolean>;
}

const KEY = 'gmx:prefs:v1';
const DEFAULT: Prefs = { theme: DEFAULT_THEME, font: 'md', reducedMotion: false, deviceView: 'pc', view: 'standard', tourDone: {} };

export function readPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULT;
    const p = { ...DEFAULT, ...(JSON.parse(raw) as Partial<Prefs>) };
    if (!THEMES.some((t) => t.id === p.theme)) p.theme = DEFAULT_THEME;
    if (!['sm', 'md', 'lg'].includes(p.font)) p.font = 'md';
    if (!['pc', 'mobile', 'dual'].includes(p.deviceView)) p.deviceView = 'pc';
    if (p.view !== 'simple' && p.view !== 'standard') p.view = 'standard';
    return p;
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
    const onStorage = (e: StorageEvent) => {
      if (e.key !== KEY) return;
      const next = readPrefs();
      setPrefs(next);
      apply(next);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const set = useCallback((patch: Partial<Prefs>) => {
    setPrefs((cur) => {
      const next = { ...cur, ...patch };
      try {
        window.localStorage.setItem(KEY, JSON.stringify(next));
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
