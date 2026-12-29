'use client';

import { useEffect, useRef, useState } from 'react';
import { cleanSyncedPrefs, type SyncedPrefs } from '@/config/prefsSync';
import { usePrefs } from '../prefs';
import { api } from './session';

/** (6회차 독립 검토) written just before a tab applies a person's stored settings, so other tabs of this browser
 * (which share the same local setting) can tell "another person / company was applied" from "changed here". */
const APPLIED = 'gmx:prefs-applied';

/**
 * B-09 (LIVE) The signed-in person's screen settings follow them to another PC or phone: on sign-in the stored
 * choice is applied (nothing stored yet → this device's choice becomes the stored one), and a change made here is
 * saved half a second later. Device view stays per device. Preview frames inside this window do not sync (the
 * window that holds them does, and they follow it).
 * (6회차 독립 검토) Only the keys changed here are sent (the server merges per key), and settings that another tab
 * applied for another person or company are not saved as this person's choice.
 */
export function LivePrefsSync({ slug, who }: { slug: string; who: string }) {
  const { theme, font, reducedMotion, view, ready, set } = usePrefs();
  const current = JSON.stringify(cleanSyncedPrefs({ theme, font, reducedMotion, view }));
  const latest = useRef(current);
  latest.current = current;
  // what the server holds for this person (null: not read yet / could not read — then nothing is sent)
  const [stored, setStored] = useState<string | null>(null);
  // settings another tab applied for ANOTHER person or company: adopted on screen (the browser shares them), never
  // saved as this person's choice
  const foreign = useRef<{ prefs: SyncedPrefs; at: number } | null>(null);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== APPLIED || !e.newValue) return;
      try {
        const m = JSON.parse(e.newValue) as { who?: string; prefs?: unknown };
        if (m.who !== who) foreign.current = { prefs: cleanSyncedPrefs(m.prefs), at: Date.now() };
      } catch {
        /* ignore */
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [who]);

  useEffect(() => {
    if (!ready || window.self !== window.top) return;
    let alive = true;
    setStored(null);
    void api<{ prefs: SyncedPrefs }>('GET', 'prefs', undefined, { tenant: slug }).then((r) => {
      if (!alive || r.status !== 200 || !r.body.ok) return;
      const server = cleanSyncedPrefs(r.body.prefs);
      if (Object.keys(server).length) {
        try {
          window.localStorage.setItem(APPLIED, JSON.stringify({ who, prefs: server, at: Date.now() }));
        } catch {
          /* storage unavailable: other tabs simply do not hear about it */
        }
        set(server);
        setStored(JSON.stringify(cleanSyncedPrefs({ ...(JSON.parse(latest.current) as SyncedPrefs), ...server })));
      } else setStored('{}'); // nothing stored yet: this device's choice is sent below
    });
    return () => {
      alive = false;
    };
  }, [ready, slug, who, set]);

  useEffect(() => {
    if (stored === null || current === stored) return;
    const cur = JSON.parse(current) as SyncedPrefs;
    // (re-review) a marker is used once and only right after it arrived — an old one never swallows a later real change
    const f = foreign.current;
    foreign.current = null;
    if (f && Date.now() - f.at < 2000 && (Object.keys(f.prefs) as (keyof SyncedPrefs)[]).every((k) => cur[k] === f.prefs[k])) {
      setStored(current); // another tab applied someone else's settings: shown here, not saved as this person's
      return;
    }
    // only the keys changed here are sent, so a change on one device does not overwrite another key chosen on another
    const before = JSON.parse(stored) as SyncedPrefs;
    const diff = Object.fromEntries((Object.keys(cur) as (keyof SyncedPrefs)[]).filter((k) => cur[k] !== before[k]).map((k) => [k, cur[k]])) as SyncedPrefs;
    if (!Object.keys(diff).length) {
      setStored(current);
      return;
    }
    const t = setTimeout(() => {
      void api('POST', 'prefs', { tenant: slug, prefs: diff }).then((r) => {
        if (r.status === 200) setStored(current);
      });
    }, 500);
    return () => clearTimeout(t);
  }, [current, stored, slug]);

  return null;
}
