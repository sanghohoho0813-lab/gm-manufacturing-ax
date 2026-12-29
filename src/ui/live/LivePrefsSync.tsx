'use client';

import { useEffect, useRef, useState } from 'react';
import { cleanSyncedPrefs, type SyncedPrefs } from '@/config/prefsSync';
import { usePrefs } from '../prefs';
import { api } from './session';

/**
 * B-09 (LIVE) The signed-in person's screen settings follow them to another PC or phone: on sign-in the stored
 * choice is applied (nothing stored yet → this device's choice becomes the stored one), and a change made here is
 * saved half a second later. Device view stays per device. Preview frames inside this window do not sync (the
 * window that holds them does, and they follow it).
 */
export function LivePrefsSync({ slug, who }: { slug: string; who: string }) {
  const { theme, font, reducedMotion, view, ready, set } = usePrefs();
  const current = JSON.stringify(cleanSyncedPrefs({ theme, font, reducedMotion, view }));
  const latest = useRef(current);
  latest.current = current;
  // what the server holds for this person (null: not read yet / could not read — then nothing is sent)
  const [stored, setStored] = useState<string | null>(null);

  useEffect(() => {
    if (!ready || window.self !== window.top) return;
    let alive = true;
    setStored(null);
    void api<{ prefs: SyncedPrefs }>('GET', 'prefs', undefined, { tenant: slug }).then((r) => {
      if (!alive || r.status !== 200 || !r.body.ok) return;
      const server = cleanSyncedPrefs(r.body.prefs);
      if (Object.keys(server).length) {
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
    const t = setTimeout(() => {
      void api('POST', 'prefs', { tenant: slug, prefs: JSON.parse(current) as SyncedPrefs }).then((r) => {
        if (r.status === 200) setStored(current);
      });
    }, 500);
    return () => clearTimeout(t);
  }, [current, stored, slug]);

  return null;
}
