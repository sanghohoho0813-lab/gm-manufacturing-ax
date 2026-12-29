'use client';

import { useEffect, useSyncExternalStore } from 'react';

/**
 * LIVE browser session (B-04, round 6). Sign-in goes through OUR server (/api/auth/*): the long-lived refresh
 * token sits in an HttpOnly cookie that page scripts cannot read, and this module keeps only the short-lived
 * access token IN MEMORY (never in sessionStorage/localStorage). A reload or a new tab asks /api/auth/refresh,
 * which uses the cookie. The browser never talks to Supabase or the database directly.
 */
const LEGACY_KEY = 'gmx:live:auth:v1';

interface Session {
  accessToken: string;
  expiresAt: number; // epoch seconds
  email: string;
}

let mem: Session | null = null;
let checked = false;
let inflight: Promise<string | null> | null = null;
const listeners = new Set<() => void>();

function setSession(s: Session | null) {
  mem = s;
  markChecked();
}

function markChecked() {
  checked = true;
  for (const f of listeners) f();
}

/** Tokens that older versions stored in sessionStorage are removed — they must not stay readable. */
function dropLegacyToken() {
  try {
    window.sessionStorage.removeItem(LEGACY_KEY);
  } catch {
    /* storage blocked */
  }
}

export function authConfigured(): boolean {
  return !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
}

async function authCall(action: 'login' | 'refresh' | 'logout', body?: unknown, bearer?: string | null): Promise<{ status: number; json: { ok?: boolean; accessToken?: string; expiresAt?: number; email?: string; error?: ApiError } }> {
  const res = await fetch(`/api/auth/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GMX-Auth': '1', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify(body ?? {}),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as { ok?: boolean; accessToken?: string; expiresAt?: number; email?: string; error?: ApiError } };
}

export async function signIn(email: string, password: string): Promise<void> {
  dropLegacyToken();
  let r: Awaited<ReturnType<typeof authCall>>;
  try {
    r = await authCall('login', { email, password });
  } catch {
    throw Object.assign(new Error('네트워크 연결을 확인해 주세요.'), { code: 'NETWORK' });
  }
  if (r.status !== 200 || !r.json.accessToken) throw Object.assign(new Error(r.json.error?.message ?? '로그인하지 못했습니다.'), { code: r.json.error?.code ?? 'LOGIN' });
  setSession({ accessToken: r.json.accessToken, expiresAt: r.json.expiresAt ?? 0, email: r.json.email ?? email });
}

/** Ends the sign-in on this browser (cookie cleared by the server) and at Supabase (best effort). */
export async function signOut(): Promise<void> {
  const token = mem?.accessToken ?? null;
  setSession(null);
  dropLegacyToken();
  try {
    await authCall('logout', {}, token);
  } catch {
    /* the server clears the cookie on the next successful call; memory is already empty */
  }
}

export function currentEmail(): string | null {
  return mem?.email ?? null;
}

async function refreshNow(): Promise<string | null> {
  try {
    const r = await authCall('refresh');
    if (r.status === 200 && r.json.accessToken) {
      setSession({ accessToken: r.json.accessToken, expiresAt: r.json.expiresAt ?? 0, email: r.json.email || mem?.email || '' });
      return r.json.accessToken;
    }
    if (r.status === 401) setSession(null);
    else markChecked();
    return null;
  } catch {
    markChecked();
    return null;
  }
}

/** Valid access token: from memory, else renewed through the cookie (one request at a time). Null = not signed in. */
export async function accessToken(): Promise<string | null> {
  dropLegacyToken();
  if (mem && mem.expiresAt - 60 > Date.now() / 1000) return mem.accessToken;
  if (!inflight) inflight = refreshNow().finally(() => (inflight = null));
  return inflight;
}

/** The signed-in email for screens (null while unknown or signed out); `checked` = the cookie was asked. */
export function useSessionEmail(): { email: string | null; checked: boolean } {
  const snap = useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => `${checked ? 1 : 0}|${mem?.email ?? ''}`,
    () => '0|',
  );
  useEffect(() => {
    if (!checked) void accessToken();
  }, []);
  const [c, email] = [snap.startsWith('1'), snap.slice(2) || null];
  return { email, checked: c };
}

export interface ApiError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

/** Calls the LIVE server API with the user's token. Network failures become a friendly error. */
export async function api<T>(method: 'GET' | 'POST', path: string, body?: unknown, query?: Record<string, string>): Promise<{ status: number; body: T & { ok?: boolean; error?: ApiError } }> {
  const token = await accessToken();
  const qs = query ? `?${new URLSearchParams(query).toString()}` : '';
  try {
    const res = await fetch(`/api/live/${path}${qs}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
      cache: 'no-store',
    });
    const j = (await res.json().catch(() => ({ ok: false, error: { code: 'BAD_RESPONSE', message: '서버 응답을 읽을 수 없습니다.' } }))) as T & { ok?: boolean; error?: ApiError };
    return { status: res.status, body: j };
  } catch {
    return { status: 0, body: { ok: false, error: { code: 'NETWORK', message: '네트워크 연결을 확인해 주세요. 입력한 내용은 그대로 남아 있으며, 다시 시도해도 중복 저장되지 않습니다.' } } as T & { ok?: boolean; error?: ApiError } };
  }
}
