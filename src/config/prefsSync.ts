import { THEMES, type ThemeDef } from './themes';

/**
 * B-09 The screen settings that follow a person (LIVE): theme, text size, motion and 기본/간편 보기. Device view is NOT
 * here — a phone and a PC are meant to differ — and neither is the tour progress (per device). One rule for the
 * server (what it stores) and the screen (what it sends and applies).
 */
export interface SyncedPrefs {
  theme?: ThemeDef['id'];
  font?: 'sm' | 'md' | 'lg';
  reducedMotion?: boolean;
  view?: 'standard' | 'simple';
}
export const SYNCED_PREF_KEYS = ['theme', 'font', 'reducedMotion', 'view'] as const;

/** Known keys with valid values only; anything else is dropped (never stored, never applied). */
export function cleanSyncedPrefs(x: unknown): SyncedPrefs {
  const out: SyncedPrefs = {};
  if (!x || typeof x !== 'object' || Array.isArray(x)) return out;
  const v = x as Record<string, unknown>;
  const th = THEMES.find((t) => t.id === v.theme);
  if (th) out.theme = th.id;
  if (v.font === 'sm' || v.font === 'md' || v.font === 'lg') out.font = v.font;
  if (typeof v.reducedMotion === 'boolean') out.reducedMotion = v.reducedMotion;
  if (v.view === 'standard' || v.view === 'simple') out.view = v.view;
  return out;
}
