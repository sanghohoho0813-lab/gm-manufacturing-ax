'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { AI_BURST_RULE, aiBursts, type AiBurst, type AiCallRecord } from '@/domain/aiAudit';
import { useTenant } from './TenantProvider';
import { api } from '../live/session';
import { AI_AUDIT_EVENT, EMPTY_AI_CALLS, readDemoAiCalls } from './aiAuditStore';

function subscribe(cb: () => void): () => void {
  window.addEventListener(AI_AUDIT_EVENT, cb);
  window.addEventListener('storage', cb);
  return () => {
    window.removeEventListener(AI_AUDIT_EVENT, cb);
    window.removeEventListener('storage', cb);
  };
}

/** `stale`: the last re-read failed — the list shown is the previous one (it is not wiped by one busy answer). */
export type AiCallLog = { status: 'ready' | 'loading' | 'error' | 'forbidden'; calls: AiCallRecord[]; bursts: AiBurst[]; rule: typeof AI_BURST_RULE; stale?: boolean };

/** Newest first, with the burst warnings (same rule in DEMO and LIVE). */
export function useAiCallLog(enabled: boolean): AiCallLog {
  const { mode, ds, now } = useTenant();
  const tenantId = ds.meta.tenantId;
  const demo = useSyncExternalStore(subscribe, () => (mode === 'DEMO' ? readDemoAiCalls(tenantId) : EMPTY_AI_CALLS), () => EMPTY_AI_CALLS);
  const [live, setLive] = useState<AiCallLog | null>(null);
  // (RT-K) AI calls do not change the company's change number, so an open screen also re-reads on the regular check
  // (every 30 s, on focus) — a burst shows up without waiting for some unrelated save. The list stays on screen while
  // it re-reads; only another company starts from "loading".
  useEffect(() => setLive(null), [ds.meta.slug]);
  useEffect(() => {
    if (mode !== 'LIVE' || !enabled) return;
    let alive = true;
    // (6회차 독립 검토) a busy (429) or failing re-read keeps the list already on screen, marked stale
    const failed = (prev: AiCallLog | null): AiCallLog => (prev?.status === 'ready' ? { ...prev, stale: true } : { status: 'error', calls: [], bursts: [], rule: AI_BURST_RULE });
    api<{ calls: AiCallRecord[]; bursts: AiBurst[] }>('GET', 'audit/ai', undefined, { tenant: ds.meta.slug })
      .then((r) => {
        if (!alive) return;
        if (r.status === 200 && r.body.ok) setLive({ status: 'ready', calls: r.body.calls, bursts: r.body.bursts, rule: AI_BURST_RULE });
        else if (r.status === 403) setLive({ status: 'forbidden', calls: [], bursts: [], rule: AI_BURST_RULE });
        else setLive(failed);
      })
      .catch(() => alive && setLive(failed));
    return () => {
      alive = false;
    };
  }, [mode, enabled, ds.meta.slug, ds.meta.revision, now]);
  if (mode === 'LIVE') return live ?? { status: 'loading', calls: [], bursts: [], rule: AI_BURST_RULE };
  const since = Date.now() - 7 * 86_400_000;
  const calls = [...demo].filter((c) => Date.parse(c.at) >= since).reverse();
  return { status: 'ready', calls, bursts: aiBursts(calls, new Date().toISOString()), rule: AI_BURST_RULE };
}
