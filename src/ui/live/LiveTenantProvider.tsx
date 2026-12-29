'use client';

import { toLocalDate } from '@/domain/calendar';
import { fileMessage, noContent, readChecked, toBase64, type FilesPort } from '../data/files';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import type { Actor, DataSet, TenantType } from '@/domain/types';
import { getProfile } from '@/config/tenants';
import { can, canRun } from '@/domain/permissions';
import type { CommandFailure, CommandResult } from '@/application/execute';
import { newId } from '@/application/tx';
import { TenantContext, type Surface, type TenantCtx } from '../data/TenantProvider';
import { api, apiDownload } from './session';
import { LivePrefsSync } from './LivePrefsSync';
import { Button, Notice, Skeleton } from '../components/ui';

interface Snapshot {
  ds: DataSet;
  actor: Actor;
  type: TenantType;
}

/**
 * LIVE tenant context. Data comes ONLY from the server API (already role-projected on the server).
 * There is no demo fallback: when the server is unreachable or not configured, the screen says so.
 * Type switching, role switching and demo reset do not exist here.
 */
export function LiveTenantProvider({ surface, tenant, children }: { surface: Surface; tenant?: string; children: ReactNode }) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  // B-23: when the server computed this role's plan, it is valid for the time it was computed — with no change in the
  // company, a plan from another day (or more than 10 minutes old) is fetched again (review: overnight, 영업 kept
  // yesterday's schedule while the owner's browser moved on)
  const derivedAt = useRef<{ received: number; day: string } | null>(null);
  const [error, setError] = useState<{ status: number; code: string; message: string } | null>(null);
  const [now, setNow] = useState(() => new Date().toISOString());
  // B-19 (re-review): one load at a time; a caller that needs data at least as new as "now" bumps `want`, and the
  // running load goes round once more — so a command's own change is on screen before its promise resolves, and a
  // plain check during a load just waits for it (no second full download on page open + focus)
  const inflight = useRef<Promise<void> | null>(null);
  const want = useRef(0);
  // the revision of the last snapshot, and whether this account uses the cheap check (staff) or reloads (customers)
  const seen = useRef<number | null>(null);
  const cheap = useRef(false);
  // the company this instance shows, as the SERVER resolved it (the stored choice can be empty in a fresh tab)
  const company = useRef<string | null>(null);

  const load = useCallback((): Promise<void> => {
    want.current += 1;
    if (inflight.current) return inflight.current;
    const run = (async () => {
      try {
        let done = -1;
        while (done < want.current) {
          done = want.current;
          const r = await api<Snapshot>('GET', 'snapshot', undefined, { surface, ...(tenant ? { tenant } : {}) });
          if (r.status === 200 && r.body.ok) {
            setSnap({ ds: r.body.ds, actor: r.body.actor, type: r.body.type });
            // age from this browser's own clock (re-review: comparing with the server's time made a fast browser clock
            // reload everything at every check); the day comes from the server's computation time
            derivedAt.current = r.body.ds.meta.derived ? { received: Date.now(), day: toLocalDate(r.body.ds.meta.derived.at) } : null;
            cheap.current = r.body.actor.role !== 'customer';
            seen.current = cheap.current ? r.body.ds.meta.revision : null;
            company.current = r.body.ds.meta.tenantId;
            setError(null);
          } else if (r.status === 401 || (r.status === 403 && (r.body.error?.code === 'NO_MEMBERSHIP' || (r.body.error?.code === 'FORBIDDEN' && !!tenant)))) {
            // (re-review) only the server's own "no access to this company" drops the data — not a proxy's 403 page
            // or "choose a company" (no company chosen in this tab yet)
            // (6회차 독립 검토) signed out, suspended or removed from this company: the company data leaves the
            // screen AND memory — it is not kept under a "couldn't load the latest" banner
            setSnap(null);
            seen.current = null;
            setError({ status: r.status, code: r.body.error?.code ?? 'ERROR', message: r.body.error?.message ?? '접근 권한이 없습니다.' });
          } else {
            // the last good snapshot and its revision stay (a failed load is not "changed")
            setError({ status: r.status, code: r.body.error?.code ?? 'ERROR', message: r.body.error?.message ?? '데이터를 불러오지 못했습니다.' });
          }
        }
      } finally {
        inflight.current = null;
        setNow(new Date().toISOString());
      }
    })();
    inflight.current = run;
    return run;
  }, [surface, tenant]);

  /** B-19: ask the server whether anything changed (a few bytes) and fetch the snapshot only then. */
  const check = useCallback(async (announced = false): Promise<void> => {
    // (re-review) a change announced by another tab/preview may have been saved after the running load started:
    // customers (no cheap check) ask the running load to go round once more instead of waiting up to 30 s
    if (announced && !cheap.current && seen.current === null && inflight.current) return load();
    if (inflight.current) {
      await inflight.current; // a load is already bringing the latest data
      // (6회차 독립 검토) customers have no cheap check: that load WAS the refresh — no second full download.
      // Staff go on to the few-byte check, which catches a change made while that load was on its way.
      if (!cheap.current) return;
    }
    if (!cheap.current || seen.current === null) return load(); // customers, or nothing loaded yet
    const r = await api<{ revision: number }>('GET', 'revision', undefined, tenant ? { tenant } : {});
    if (r.status === 200 && r.body.ok) {
      if (r.body.revision !== seen.current) return load();
      const at = derivedAt.current;
      if (at && (Date.now() - at.received > 10 * 60_000 || at.day < toLocalDate(new Date().toISOString()))) return load();
      setError(null);
      setNow(new Date().toISOString()); // nothing changed: time-based views (waiting hours, due dates) still move on
      return;
    }
    // signed out or no longer allowed: the full load shows that state. Network trouble, a busy or failing server:
    // keep the last data with the warning and try again at the next check — never escalate to a full download
    if (r.status === 401 || r.status === 403) return load();
    setError({ status: r.status, code: r.body.error?.code ?? 'ERROR', message: r.body.error?.message ?? '변경 여부를 확인하지 못했습니다.' });
  }, [load, tenant]);

  // B-19: every app instance in this browser (PC + phone previews are separate instances, other tabs too) hears
  // about a change made here at once — no 30-second wait for the outer screen
  const channel = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('gmx-live-changes');
    channel.current = ch;
    ch.onmessage = (e: MessageEvent<{ company?: string }>) => {
      if (company.current && e.data?.company === company.current) void check(true);
    };
    return () => {
      ch.close();
      channel.current = null;
    };
  }, [check]);
  const announce = useCallback(() => {
    if (company.current) channel.current?.postMessage({ company: company.current });
  }, []);
  /** After a write made outside `dispatch` (member management): show it here and tell the other instances. */
  const refresh = useCallback(async () => {
    await load();
    announce();
  }, [load, announce]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void check(), 30_000);
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
  }, [load, check]);

  const dispatch = useCallback<TenantCtx['dispatch']>(
    async (type, payload, opts = {}) => {
      const r = await api<CommandResult<never> | CommandFailure>('POST', 'command', { tenant, commandId: opts.commandId ?? newId('cmd'), type, payload, expectedVersions: opts.expectedVersions });
      await load();
      if (r.status === 200) announce();
      const b = r.body as unknown as CommandResult<never> | CommandFailure;
      if (r.status === 200 && b.ok) return b as never;
      return { ok: false, error: (b as CommandFailure).error ?? { code: 'ERROR', message: '처리하지 못했습니다.', details: {} } } as CommandFailure;
    },
    [load, tenant, announce],
  );

  const files = useMemo<FilesPort>(() => ({
    async upload(requestId, file, kind, opts) {
      let f;
      try {
        f = await readChecked(file); // same checks before sending; the server checks again
      } catch (e) {
        return { ok: false, message: fileMessage(e) };
      }
      const r = await api<{ result?: { fileId: string } }>('POST', 'attachments', { tenant, requestId, name: f.name, kind, data: toBase64(f.bytes), commandId: newId('cmd'), ...(opts?.shared === undefined ? {} : { shared: opts.shared }) });
      await load();
      if (r.status === 200) announce();
      if (r.status === 200 && r.body.ok && r.body.result) return { ok: true, fileId: r.body.result.fileId };
      return { ok: false, message: r.body.error?.message ?? '파일을 올리지 못했습니다.' };
    },
    async open(requestId, ref) {
      const missing = noContent(ref);
      if (missing) return { ok: false, message: missing };
      const r = await apiDownload('attachments/file', { ...(tenant ? { tenant } : {}), requestId, fileId: ref.fileId });
      return r.ok ? { ok: true, blob: r.blob } : { ok: false, message: r.message };
    },
    async remove(requestId, ref) {
      const r = await api('POST', 'attachments/remove', { tenant, requestId, fileId: ref.fileId, commandId: newId('cmd') });
      await load();
      if (r.status === 200) announce();
      return r.status === 200 && r.body.ok ? { ok: true } : { ok: false, message: r.body.error?.message ?? '파일을 지우지 못했습니다.' };
    },
  }), [load, tenant, announce]);

  const value = useMemo<TenantCtx | null>(() => {
    if (!snap) return null;
    const base = getProfile(snap.type === 'materials_rnd' ? 'gm' : 'sme')!;
    const profile = { ...base, companyName: snap.ds.meta.companyName, shortName: snap.ds.meta.companyName, isFictional: false, disclosure: '운영 데이터입니다. 권한에 따라 보이는 항목이 다릅니다.' };
    const member = snap.ds.members[snap.actor.userId];
    const staff = Object.values(snap.ds.members).filter((m) => m.role !== 'customer' && m.status === 'active');
    const customers = Object.values(snap.ds.members).filter((m) => m.role === 'customer' && m.status === 'active');
    return {
      profile,
      mode: 'LIVE',
      surface,
      ds: snap.ds,
      engineDs: snap.ds,
      actor: snap.actor,
      member,
      staff,
      customers,
      now,
      base: '/live',
      dispatch,
      setMember: () => undefined,
      reset: () => undefined,
      can: (cap) => can(snap.actor.role, cap),
      canRun: (type) => canRun(snap.actor.role, type),
      storageWarning: null,
      replaceAll: () => undefined,
      rawForExport: () => snap.ds,
      files,
      refresh,
    };
  }, [snap, surface, now, dispatch, files, refresh]);

  // a 401 means the sign-in ended (logged out elsewhere, expired): the last snapshot is NOT kept on screen (red team)
  if (error && (!snap || error.status === 401 || (error.status === 403 && (error.code === 'NO_MEMBERSHIP' || error.code === 'FORBIDDEN')))) return <LiveError error={error} onRetry={load} />;
  if (!value) {
    return (
      <div className="mx-auto max-w-5xl p-8">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="mt-6 h-64" />
      </div>
    );
  }
  return (
    <TenantContext.Provider value={value}>
      <LivePrefsSync slug={value.ds.meta.slug} who={`${value.ds.meta.tenantId}:${value.actor.userId}`} />
      {error && <div className="fixed inset-x-0 top-0 z-[90] p-2"><Notice tone="warning" title="최신 데이터를 불러오지 못했습니다" action={<Button size="sm" variant="secondary" onClick={load}>다시 시도</Button>}>{error.message} — 마지막으로 불러온 내용을 보여 주고 있습니다.</Notice></div>}
      {children}
    </TenantContext.Provider>
  );
}

function LiveError({ error, onRetry }: { error: { status: number; code: string; message: string }; onRetry: () => void }) {
  const login = error.status === 401;
  const config = error.status === 503;
  return (
    <main id="main" className="flex min-h-[100dvh] items-center justify-center p-6">
      <div className="max-w-md text-center">
        <h1 className="text-[1.4rem] font-bold">{login ? '로그인이 필요합니다' : config ? '운영 설정이 완료되지 않았습니다' : error.status === 403 ? '접근 권한이 없습니다' : '데이터를 불러오지 못했습니다'}</h1>
        <p className="mt-2 text-ink-2">{error.message}</p>
        {config && <p className="mt-2 text-[0.84rem] text-muted">관리자: docs/SETUP.md의 환경변수와 마이그레이션 단계를 확인해 주세요. 시연 데이터로 대체하지 않습니다.</p>}
        <div className="mt-5 flex justify-center gap-2">
          {login ? <Link href="/live/login" className="rounded-xl bg-primary px-4 py-2.5 text-on-primary">로그인</Link> : <Button onClick={onRetry}>다시 시도</Button>}
          {!login && <Link href="/live/login" className="rounded-xl border border-line px-4 py-2.5">다른 계정으로 로그인</Link>}
        </div>
      </div>
    </main>
  );
}
