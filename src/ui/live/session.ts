'use client';

import { useEffect, useSyncExternalStore } from 'react';

/**
 * LIVE browser session (B-04, round 6). Sign-in goes through OUR server (/api/auth/*): the long-lived refresh
 * token sits in an HttpOnly cookie that page scripts cannot read, and this module keeps only the short-lived
 * access token IN MEMORY (never in sessionStorage/localStorage). A reload or a new tab asks /api/auth/refresh,
 * which uses the cookie. The browser never talks to Supabase or the database directly.
 */
const LEGACY_KEY = 'gmx:live:auth:v1';
/** Logout in one tab (or device-preview frame) ends the in-memory sign-in of every other tab of this browser. */
const LOGOUT_CHANNEL = 'gmx:live:auth';
const LOGOUT_STORAGE_KEY = 'gmx:live:logout';

interface Session {
  accessToken: string;
  expiresAt: number; // epoch seconds ON THIS BROWSER'S CLOCK (server sends a lifetime, not a time — red team: clock skew)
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

function sessionFrom(j: { accessToken?: string; expiresIn?: number; email?: string }, fallbackEmail: string): Session | null {
  if (!j.accessToken) return null;
  const life = typeof j.expiresIn === 'number' && j.expiresIn > 0 ? Math.min(j.expiresIn, 24 * 3600) : 3600;
  return { accessToken: j.accessToken, expiresAt: Math.floor(Date.now() / 1000) + life, email: j.email || fallbackEmail };
}

/** Another tab logged out: forget the token here too and leave for the login screen (no stale data on screen). */
function onLoggedOutElsewhere() {
  if (!mem && checked) return;
  setSession(null);
  const p = window.location.pathname;
  if (p.startsWith('/live') && !p.startsWith('/live/login')) window.location.assign('/live/login');
}

let wired = false;
function wireLogoutSignal() {
  if (wired || typeof window === 'undefined') return;
  wired = true;
  try {
    const ch = new BroadcastChannel(LOGOUT_CHANNEL);
    ch.onmessage = (e) => {
      if (e.data === 'logout') onLoggedOutElsewhere();
    };
  } catch {
    /* old browser: the storage event below still works */
  }
  window.addEventListener('storage', (e) => {
    if (e.key === LOGOUT_STORAGE_KEY && e.newValue) onLoggedOutElsewhere();
  });
}

function announceLogout() {
  try {
    const ch = new BroadcastChannel(LOGOUT_CHANNEL);
    ch.postMessage('logout');
    ch.close();
  } catch {
    /* no BroadcastChannel */
  }
  try {
    window.localStorage.setItem(LOGOUT_STORAGE_KEY, String(Date.now())); // fires 'storage' in the other tabs (no token in it)
  } catch {
    /* storage blocked */
  }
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

type AuthJson = { ok?: boolean; accessToken?: string; expiresIn?: number; email?: string; error?: ApiError };
async function authCall(action: 'login' | 'refresh' | 'logout', body?: unknown, bearer?: string | null): Promise<{ status: number; json: AuthJson }> {
  const res = await fetch(`/api/auth/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GMX-Auth': '1', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify(body ?? {}),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as AuthJson };
}

export async function signIn(email: string, password: string): Promise<void> {
  dropLegacyToken();
  let r: Awaited<ReturnType<typeof authCall>>;
  try {
    r = await authCall('login', { email, password });
  } catch {
    throw Object.assign(new Error('네트워크 연결을 확인해 주세요.'), { code: 'NETWORK' });
  }
  const s = r.status === 200 ? sessionFrom(r.json, email) : null;
  if (!s) throw Object.assign(new Error(r.json.error?.message ?? '로그인하지 못했습니다.'), { code: r.json.error?.code ?? 'LOGIN' });
  wireLogoutSignal();
  setSession(s);
}

/**
 * Ends the sign-in on this browser: the server clears the cookie (and ends this sign-in at Supabase), then every
 * other tab of this browser is told to forget its token. If the server could not be reached the cookie is still
 * there — we say so and stay signed in, instead of showing "logged out" and silently signing back in on the next
 * page load (red team).
 */
export async function signOut(): Promise<{ ok: true } | { ok: false; message: string }> {
  // an expired in-memory token would make Supabase refuse the sign-out (2nd red team) — refresh it first
  let token = mem?.accessToken ?? null;
  try {
    token = (await accessToken()) ?? token;
  } catch {
    /* keep the old one: the server still clears the cookie */
  }
  let r: Awaited<ReturnType<typeof authCall>> | null = null;
  try {
    r = await authCall('logout', {}, token);
  } catch {
    r = null;
  }
  if (!r || r.status !== 200) return { ok: false, message: '로그아웃하지 못했습니다(서버에 연결하지 못함). 네트워크를 확인하고 다시 눌러 주세요 — 아직 로그인된 상태입니다.' };
  setSession(null);
  dropLegacyToken();
  announceLogout();
  return { ok: true };
}

export function currentEmail(): string | null {
  return mem?.email ?? null;
}

async function refreshNow(): Promise<string | null> {
  try {
    const r = await authCall('refresh');
    const s = r.status === 200 ? sessionFrom(r.json, mem?.email ?? '') : null;
    if (s) {
      setSession(s);
      return s.accessToken;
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
export async function accessToken(force = false): Promise<string | null> {
  dropLegacyToken();
  wireLogoutSignal();
  if (!force && mem && mem.expiresAt - 60 > Date.now() / 1000) return mem.accessToken;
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

/**
 * Calls the LIVE server API with the user's token. Network failures become a friendly error. A 401 with a token
 * in hand (expired early, revoked) renews it once through the cookie and repeats the call — commands are
 * idempotent by key, so a repeat never saves twice.
 */
export async function api<T>(method: 'GET' | 'POST', path: string, body?: unknown, query?: Record<string, string>): Promise<{ status: number; body: T & { ok?: boolean; error?: ApiError } }> {
  const first = await apiOnce<T>(await accessToken(), method, path, body, query);
  if (first.status !== 401 || !mem) return first;
  const renewed = await accessToken(true);
  if (!renewed) return first;
  return apiOnce<T>(renewed, method, path, body, query);
}

async function apiOnce<T>(token: string | null, method: 'GET' | 'POST', path: string, body?: unknown, query?: Record<string, string>): Promise<{ status: number; body: T & { ok?: boolean; error?: ApiError } }> {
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

/** B-02: downloads a file from the LIVE API with the user's token (renewed once on a 401, like api()). */
export async function apiDownload(path: string, query: Record<string, string>): Promise<{ ok: true; blob: Blob } | { ok: false; message: string }> {
  const once = async (token: string | null) => {
    try {
      return await fetch(`/api/live/${path}?${new URLSearchParams(query).toString()}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: 'no-store' });
    } catch {
      return null;
    }
  };
  let res = await once(await accessToken());
  if (res?.status === 401 && mem) res = await once(await accessToken(true));
  if (!res) return { ok: false, message: '네트워크 연결을 확인해 주세요.' };
  if (res.status !== 200) {
    const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    return { ok: false, message: j?.error?.message ?? '파일을 받지 못했습니다.' };
  }
  return { ok: true, blob: await res.blob() };
}
