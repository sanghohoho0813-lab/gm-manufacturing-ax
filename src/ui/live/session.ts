'use client';

/**
 * LIVE browser session: Supabase Auth (email + password) over its REST API, no extra SDK.
 * The access token is kept in sessionStorage (cleared when the tab closes) and sent as a Bearer
 * token to OUR server API — the browser never talks to the database directly.
 */
const KEY = 'gmx:live:auth:v1';

interface Stored {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch seconds
  email: string;
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

export function authConfigured(): boolean {
  return !!SUPABASE_URL && !!ANON_KEY;
}

function read(): Stored | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}

function write(s: Stored | null) {
  try {
    if (s) window.sessionStorage.setItem(KEY, JSON.stringify(s));
    else window.sessionStorage.removeItem(KEY);
  } catch {
    /* storage blocked: the session simply won't survive a reload */
  }
}

async function tokenRequest(grant: 'password' | 'refresh_token', body: Record<string, string>): Promise<Stored> {
  const res = await fetch(`${SUPABASE_URL.replace(/\/$/, '')}/auth/v1/token?grant_type=${grant}`, {
    method: 'POST',
    headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; user?: { email?: string }; error_description?: string; msg?: string };
  if (!res.ok || !j.access_token) throw new Error(res.status === 400 ? '이메일 또는 비밀번호가 올바르지 않습니다.' : j.error_description || j.msg || '로그인 서버에 연결할 수 없습니다.');
  return { accessToken: j.access_token, refreshToken: j.refresh_token ?? '', expiresAt: Math.floor(Date.now() / 1000) + (j.expires_in ?? 3600), email: j.user?.email ?? body.email ?? '' };
}

export async function signIn(email: string, password: string): Promise<void> {
  write(await tokenRequest('password', { email, password }));
}

export function signOut(): void {
  write(null);
}

export function currentEmail(): string | null {
  return read()?.email ?? null;
}

/** Valid access token, refreshed shortly before expiry. Null = not signed in. */
export async function accessToken(): Promise<string | null> {
  const s = read();
  if (!s) return null;
  if (s.expiresAt - 60 > Date.now() / 1000) return s.accessToken;
  if (!s.refreshToken) {
    write(null);
    return null;
  }
  try {
    const next = await tokenRequest('refresh_token', { refresh_token: s.refreshToken });
    write({ ...next, email: s.email });
    return next.accessToken;
  } catch {
    write(null);
    return null;
  }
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
