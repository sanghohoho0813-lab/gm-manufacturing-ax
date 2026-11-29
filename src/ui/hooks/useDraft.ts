'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Form draft autosave (임시 보관). Keeps unsent input in localStorage so a refresh, a phone call
 * or a failed save never loses what the worker typed. Cleared explicitly after a successful save.
 */
export function useDraft<T>(key: string, initial: T): { value: T; set: (v: T | ((p: T) => T)) => void; clear: () => void; restored: boolean } {
  const storageKey = `gmx:draft:v1:${key}`;
  const [value, setValue] = useState<T>(initial);
  const [restored, setRestored] = useState(false);
  const loaded = useRef(false);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        setValue({ ...initial, ...(JSON.parse(raw) as T) });
        setRestored(true);
      } else {
        setValue(initial);
        setRestored(false);
      }
    } catch {
      /* ignore */
    }
    loaded.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);
  const set = useCallback(
    (v: T | ((p: T) => T)) => {
      setValue((prev) => {
        const next = typeof v === 'function' ? (v as (p: T) => T)(prev) : v;
        if (loaded.current) {
          try {
            window.localStorage.setItem(storageKey, JSON.stringify(next));
          } catch {
            /* ignore */
          }
        }
        return next;
      });
    },
    [storageKey],
  );
  const clear = useCallback(() => {
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      /* ignore */
    }
    setRestored(false);
  }, [storageKey]);
  return { value, set, clear, restored };
}
