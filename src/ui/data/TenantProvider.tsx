'use client';

import { demoBlobKey, demoFiles, fileMessage, newFileId, noContent, readChecked, type FilesPort } from './files';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Actor, DataSet, Member } from '@/domain/types';
import { getProfile, type TenantProfile } from '@/config/tenants';
import { can, canRun, projectDataSet, type Capability } from '@/domain/permissions';
import { executeCommand, type CommandFailure, type CommandResult } from '@/application/execute';
import { getDemoStore } from './localStore';
import { newId } from '@/application/tx';

export type Surface = 'ax' | 'portal';

export interface DispatchOptions {
  commandId?: string;
  expectedVersions?: Record<string, number>;
}

export interface TenantCtx {
  profile: TenantProfile;
  mode: 'DEMO' | 'LIVE';
  surface: Surface;
  /** Role-projected data for the current actor (what this user may see). */
  ds: DataSet;
  /**
   * Data used for ENGINE computations. DEMO: the full tenant data set already held by this
   * browser (UI shows only what the role may see). LIVE: the projected set — the server never
   * sends hidden fields; engines degrade gracefully instead of crashing.
   */
  engineDs: DataSet;
  actor: Actor;
  member: Member;
  staff: Member[];
  customers: Member[];
  now: string;
  base: string;
  dispatch: <R = Record<string, unknown>>(type: string, payload: Record<string, unknown>, opts?: DispatchOptions) => Promise<CommandResult<R> | CommandFailure>;
  setMember: (memberId: string) => void;
  reset: () => void;
  can: (cap: Capability) => boolean;
  canRun: (type: string) => boolean;
  storageWarning: string | null;
  replaceAll: (ds: DataSet) => void;
  rawForExport: () => DataSet;
  /** B-02: request files (DEMO: this browser · LIVE: server). */
  files: FilesPort;
  /** LIVE: reload after a write made outside `dispatch` (e.g. member management) and tell the other open screens. */
  refresh?: () => Promise<void>;
}

const Ctx = createContext<TenantCtx | null>(null);

// v5.3: the demo portal opens as a customer who has something to decide (sme: a sent quote · gm: a delivery to confirm + a development request)
const DEFAULT_PORTAL_MEMBER: Record<string, string> = { gm: 'gm_cu_c06', sme: 'sme_cu_c04' };
const sessionKey = (slug: string, surface: Surface) => `gmx:session:v1:${slug}:${surface}`;

function readSession(slug: string, surface: Surface): string | null {
  try {
    return window.localStorage.getItem(sessionKey(slug, surface));
  } catch {
    return null;
  }
}

/** Minute-resolution clock so engine memoisation stays stable but "today" stays correct. */
function useMinuteClock(): string {
  const [now, setNow] = useState(() => new Date(Math.floor(Date.now() / 60000) * 60000).toISOString());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date(Math.floor(Date.now() / 60000) * 60000).toISOString()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function DemoTenantProvider({ slug, surface, children }: { slug: string; surface: Surface; children: ReactNode }) {
  const profile = getProfile(slug)!;
  const store = useMemo(() => getDemoStore(slug), [slug]);
  const raw = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const repo = useMemo(() => store.repository(), [store]);
  const now = useMinuteClock();
  const staff = useMemo(() => Object.values(raw.members).filter((m) => m.role !== 'customer' && m.status === 'active'), [raw.members]);
  const customers = useMemo(() => Object.values(raw.members).filter((m) => m.role === 'customer' && m.status === 'active'), [raw.members]);
  const fits = (id: string | null): id is string => !!id && !!raw.members[id] && raw.members[id].status === 'active' && (surface === 'ax' ? raw.members[id].role !== 'customer' : raw.members[id].role === 'customer');
  // the provider renders only after mount (AxRoot/PortalRoot), so the saved session is read in the FIRST render:
  // never one frame as the owner (or as another customer) before switching to the chosen member
  const [memberId, setMemberId] = useState<string>(() => {
    const saved = readSession(slug, surface);
    if (fits(saved)) return saved;
    return (surface === 'ax' ? staff.find((m) => m.role === 'owner')?.id : DEFAULT_PORTAL_MEMBER[slug]) ?? staff[0]?.id;
  });
  useEffect(() => {
    const saved = readSession(slug, surface);
    if (fits(saved)) setMemberId(saved);
    const onStorage = (e: StorageEvent) => {
      if (e.key === sessionKey(slug, surface) && fits(e.newValue)) setMemberId(e.newValue);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [slug, surface, raw.members]); // eslint-disable-line react-hooks/exhaustive-deps
  const member = raw.members[memberId] ?? (surface === 'ax' ? staff[0] : customers[0]);
  const actor: Actor = useMemo(() => ({ userId: member.id, role: member.role, tenantId: raw.meta.tenantId, customerId: member.customerId, name: member.name }), [member, raw.meta.tenantId]);
  const ds = useMemo(() => projectDataSet(raw, actor), [raw, actor]);
  const setMember = useCallback(
    (id: string) => {
      setMemberId(id);
      try {
        window.localStorage.setItem(sessionKey(slug, surface), id);
      } catch {
        /* ignore */
      }
    },
    [slug, surface],
  );
  const dispatch = useCallback<TenantCtx['dispatch']>(
    (type, payload, opts = {}) => executeCommand(repo, actor, { commandId: opts.commandId ?? newId('cmd'), type, payload, expectedVersions: opts.expectedVersions }),
    [repo, actor],
  );
  const files = useMemo<FilesPort>(() => ({
    async upload(requestId, file, kind, opts) {
      let f;
      try {
        f = await readChecked(file);
      } catch (e) {
        return { ok: false, message: fileMessage(e) };
      }
      const fileId = newFileId();
      const key = demoBlobKey(raw.meta.tenantId, fileId);
      try {
        await demoFiles.put(key, { bytes: f.bytes, mime: f.mime, sha256: f.sha256 });
      } catch {
        return { ok: false, message: '이 브라우저에 파일을 저장하지 못했습니다(저장 공간·사생활 보호 모드 확인).' };
      }
      const r = await dispatch<{ fileId: string }>('request.attach', { requestId, fileId, name: f.name, mime: f.mime, size: f.size, sha256: f.sha256, kind, ...(opts?.shared === undefined ? {} : { shared: opts.shared }) });
      if (!r.ok) {
        await demoFiles.del(key).catch(() => undefined);
        return { ok: false, message: r.error.message };
      }
      return { ok: true, fileId };
    },
    async open(_requestId, ref) {
      const missing = noContent(ref);
      if (missing) return { ok: false, message: missing };
      const v = await demoFiles.get(demoBlobKey(raw.meta.tenantId, ref.fileId)).catch(() => undefined);
      if (!v || v.sha256 !== ref.sha256) return { ok: false, message: '이 브라우저에 파일 내용이 없습니다(시연 데이터는 파일을 올린 브라우저에만 저장됩니다).' };
      return { ok: true, blob: new Blob([v.bytes as BlobPart], { type: v.mime }) };
    },
    async remove(requestId, ref) {
      const r = await dispatch('request.detach', { requestId, fileId: ref.fileId });
      if (!r.ok) return { ok: false, message: r.error.message };
      await demoFiles.del(demoBlobKey(raw.meta.tenantId, ref.fileId)).catch(() => undefined);
      return { ok: true };
    },
  }), [dispatch, raw.meta.tenantId]);
  const value: TenantCtx = {
    files,
    profile,
    mode: 'DEMO',
    surface,
    ds,
    engineDs: raw,
    actor,
    member,
    staff,
    customers,
    now,
    base: `/${slug}`,
    dispatch,
    setMember,
    reset: () => {
      void demoFiles.clearTenant(raw.meta.tenantId).catch(() => undefined);
      store.reset();
    },
    can: (cap) => can(actor.role, cap),
    canRun: (type) => canRun(actor.role, type),
    storageWarning: store.lastError,
    replaceAll: (d) => store.replace(d),
    rawForExport: () => structuredClone(raw),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTenant(): TenantCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('TenantProvider missing');
  return v;
}

export { Ctx as TenantContext };

/**
 * Command hook: keeps the SAME command id across retries of the same payload so a retry after a
 * network/save failure can never create a duplicate; a changed payload gets a new id.
 */
export function useCommand() {
  const { dispatch } = useTenant();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<CommandFailure['error'] | null>(null);
  const last = useRef<{ key: string; id: string } | null>(null);
  const run = useCallback(
    async <R = Record<string, unknown>,>(type: string, payload: Record<string, unknown>, opts: DispatchOptions = {}) => {
      const key = `${type}|${JSON.stringify(payload)}`;
      if (!last.current || last.current.key !== key) last.current = { key, id: newId('cmd') };
      setPending(true);
      setError(null);
      try {
        const res = await dispatch<R>(type, payload, { ...opts, commandId: opts.commandId ?? last.current.id });
        if (res.ok) {
          last.current = null;
          window.dispatchEvent(new CustomEvent('gmx:command-ok'));
        } else {
          setError(res.error);
          // open modals/drawers show the failure inside themselves (see overlay.tsx)
          window.dispatchEvent(new CustomEvent('gmx:command-error', { detail: res.error }));
        }
        return res;
      } finally {
        setPending(false);
      }
    },
    [dispatch],
  );
  return { run, pending, error, clearError: () => setError(null) };
}
