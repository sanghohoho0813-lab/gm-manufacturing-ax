import { RateLimiter } from '@/infrastructure/auth';
import { DomainError } from '@/domain/money';

/**
 * LIVE sign-in through OUR server (B-04, round 6).
 *
 * Before: the browser called Supabase Auth itself and kept the access AND refresh token in sessionStorage —
 * one injected script could read and send away a token that renews itself.
 * Now: the browser sends the password here; the server talks to Supabase Auth and puts the refresh token in an
 * HttpOnly cookie that page scripts cannot read (SameSite=Strict, only sent to /api/auth). The browser keeps just
 * the short-lived access token in memory (gone on reload; a reload asks /api/auth/refresh for a new one).
 *
 * Cross-site use of the cookie is blocked three ways: SameSite=Strict, a custom header a plain form or image cannot
 * send (`X-GMX-Auth: 1`, which also forces a CORS preflight that we never approve), and an Origin check.
 */
export const REFRESH_COOKIE = 'gmx_rt';
/** Sliding idle limit: not used for 12 hours (no page open) → sign in again. Each refresh renews it. */
export const REFRESH_MAX_AGE_S = 12 * 60 * 60;
export const AUTH_HEADER = 'x-gmx-auth';

export interface AuthEnv {
  supabaseUrl: string;
  anonKey: string;
}

export interface AuthRequest {
  action: string;
  method: string;
  /** Origin header (null when the client sent none — e.g. a same-origin request from some browsers, or a server tool) */
  origin: string | null;
  /** host the request was addressed to (Host / X-Forwarded-Host) */
  host: string | null;
  https: boolean;
  csrfHeader: string | null;
  cookieHeader: string | null;
  authorization: string | null;
  clientKey: string;
  body: unknown;
}

export interface AuthResponse {
  status: number;
  body: Record<string, unknown>;
  setCookie?: string;
}

type Fetch = typeof fetch;

/**
 * (RT-K) Sign-ins from one network address: a plant is usually ONE public address, so 20 people signing in at shift
 * start must work — the per-minute cap is a flood cap (60). Guessing is limited by FAILURES instead: 30 failed tries
 * per address in 10 minutes over all accounts (was up to 100 under the old 10-a-minute rule) and 10 per account.
 */
const loginByClient = new RateLimiter(60, 60_000);
const failedByClient = new RateLimiter(30, 10 * 60_000);
/** FAILED sign-ins per account and client — someone else's wrong guesses cannot lock the owner out (red team) */
const failedLogins = new RateLimiter(10, 10 * 60_000);
const refreshByClient = new RateLimiter(60, 60_000);

export function authEnvFromProcess(env: Record<string, string | undefined> = process.env): AuthEnv | null {
  // server-side names first (not inlined into the browser bundle), the public names as before
  const supabaseUrl = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '';
  const anonKey = env.SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return supabaseUrl && anonKey ? { supabaseUrl: supabaseUrl.replace(/\/$/, ''), anonKey } : null;
}

export function refreshCookie(token: string | null, https: boolean): string {
  const parts = [`${REFRESH_COOKIE}=${token ? encodeURIComponent(token) : ''}`, 'Path=/api/auth', 'HttpOnly', 'SameSite=Strict', token ? `Max-Age=${REFRESH_MAX_AGE_S}` : 'Max-Age=0'];
  if (https) parts.push('Secure');
  return parts.join('; ');
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      const v = part.slice(i + 1).trim();
      try {
        return v ? decodeURIComponent(v) : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

const err = (status: number, code: string, message: string, setCookie?: string): AuthResponse => ({ status, body: { ok: false, error: { code, message } }, setCookie });

interface TokenJson {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user?: { email?: string };
}

async function tokenGrant(env: AuthEnv, grant: 'password' | 'refresh_token', body: Record<string, string>, fetchImpl: Fetch): Promise<{ status: number; json: TokenJson }> {
  const res = await fetchImpl(`${env.supabaseUrl}/auth/v1/token?grant_type=${grant}`, {
    method: 'POST',
    headers: { apikey: env.anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  });
  return { status: res.status, json: ((await res.json().catch(() => ({}))) ?? {}) as TokenJson };
}

function signedIn(j: TokenJson, https: boolean, fallbackEmail: string): AuthResponse {
  return {
    status: 200,
    // lifetime, not a clock time: the browser computes expiry on ITS clock (red team: a skewed PC clock either
    // refreshed on every call or kept sending expired tokens)
    body: { ok: true, accessToken: j.access_token, expiresIn: j.expires_in ?? 3600, email: j.user?.email ?? fallbackEmail },
    setCookie: refreshCookie(j.refresh_token ?? null, https),
  };
}

/** sign-ins waiting for the auth server, per account|address and per address (their reservations are not failures yet) */
const inflight = new Map<string, number>();
const BUSY = '로그인 요청이 몰려 있습니다. 잠시 후 다시 시도해 주세요.';

export async function handleAuth(env: AuthEnv | null, req: AuthRequest, fetchImpl: Fetch = fetch): Promise<AuthResponse> {
  if (req.method !== 'POST') return err(405, 'METHOD', 'POST만 허용됩니다.');
  if (!['login', 'refresh', 'logout'].includes(req.action)) return err(404, 'NOT_FOUND', '없는 주소입니다.');
  // cross-site protection (in addition to SameSite=Strict)
  if (req.csrfHeader !== '1') return err(403, 'CSRF', '허용되지 않은 요청입니다.');
  if (req.origin) {
    let originHost = '';
    try {
      originHost = new URL(req.origin).host;
    } catch {
      /* "null" or garbage → refused below */
    }
    if (!originHost || !req.host || originHost !== req.host) return err(403, 'CSRF', '허용되지 않은 출처의 요청입니다.');
  }
  if (!env) return err(503, 'NOT_CONFIGURED', '로그인 설정(SUPABASE_URL / SUPABASE_ANON_KEY)이 없습니다.');

  try {
    if (req.action === 'logout') {
      // the cookie is cleared whatever happens; with the access token, the sign-in is also ended at Supabase
      // (best effort, so a network problem never keeps someone signed in on this browser)
      const bearer = req.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
      if (bearer) {
        // scope=local: this sign-in only, not the user's other devices
        await fetchImpl(`${env.supabaseUrl}/auth/v1/logout?scope=local`, { method: 'POST', headers: { apikey: env.anonKey, Authorization: `Bearer ${bearer}` }, signal: AbortSignal.timeout(3_000), cache: 'no-store' }).catch(() => undefined);
      }
      return { status: 200, body: { ok: true }, setCookie: refreshCookie(null, req.https) };
    }

    if (req.action === 'login') {
      const b = (req.body ?? {}) as { email?: unknown; password?: unknown };
      const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
      const password = typeof b.password === 'string' ? b.password : '';
      if (!email || email.length > 254 || !email.includes('@') || !password || password.length > 200) return err(400, 'INVALID_INPUT', '이메일과 비밀번호를 확인해 주세요.');
      loginByClient.check(req.clientKey);
      const failKey = `${email}|${req.clientKey}`;
      // (re-review) attempts still waiting for the auth server are reserved as possible failures; when only those fill
      // the limit, say "wait a moment" — the 10-minute message is for real failures
      if (failedLogins.blocked(failKey)) return err(429, 'RATE_LIMITED', (inflight.get(failKey) ?? 0) > 0 ? BUSY : '로그인 실패가 많아 10분 동안 이 계정 로그인을 막았습니다. 잠시 후 다시 시도해 주세요.');
      if (failedByClient.blocked(req.clientKey)) return err(429, 'RATE_LIMITED', (inflight.get(req.clientKey) ?? 0) > 0 ? BUSY : '이 네트워크에서 로그인 실패가 많아 10분 동안 로그인을 막았습니다. 잠시 후 다시 시도해 주세요.');
      // (6회차 독립 검토 P1) the failure is counted BEFORE asking the auth server and given back if it was not a wrong
      // password: parallel attempts used to all pass the check above first and only be counted afterwards (60 parallel
      // guesses all reached the auth server). Both counters are taken without throwing, so one limit can never skip
      // the other.
      failedLogins.hit(failKey);
      failedByClient.hit(req.clientKey);
      const refund = () => {
        failedLogins.refund(failKey);
        failedByClient.refund(req.clientKey);
      };
      const bump = (k: string, d: number) => {
        const n = (inflight.get(k) ?? 0) + d;
        if (n > 0) inflight.set(k, n);
        else inflight.delete(k);
      };
      bump(failKey, 1);
      bump(req.clientKey, 1);
      let r: Awaited<ReturnType<typeof tokenGrant>>;
      try {
        r = await tokenGrant(env, 'password', { email, password }, fetchImpl);
      } catch (e) {
        refund();
        throw e;
      } finally {
        bump(failKey, -1);
        bump(req.clientKey, -1);
      }
      if (r.status === 200 && r.json.access_token && r.json.refresh_token) {
        refund();
        return signedIn(r.json, req.https, email);
      }
      if (r.status === 400 || r.status === 401 || r.status === 422) return err(401, 'INVALID_LOGIN', '이메일 또는 비밀번호가 올바르지 않습니다.');
      refund();
      if (r.status === 429) return err(429, 'RATE_LIMITED', '로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.');
      return err(502, 'AUTH_UNAVAILABLE', '로그인 서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    }

    // refresh
    const token = readCookie(req.cookieHeader, REFRESH_COOKIE);
    if (!token) return err(401, 'NO_SESSION', '로그인이 필요합니다.');
    refreshByClient.check(req.clientKey);
    const r = await tokenGrant(env, 'refresh_token', { refresh_token: token }, fetchImpl);
    if (r.status === 200 && r.json.access_token && r.json.refresh_token) return signedIn(r.json, req.https, '');
    // a refused token (expired, revoked, reused) ends the session on this browser
    if (r.status === 400 || r.status === 401 || r.status === 403 || r.status === 422) return err(401, 'SESSION_ENDED', '로그인이 만료되었습니다. 다시 로그인해 주세요.', refreshCookie(null, req.https));
    // a temporary failure keeps the cookie so the next try can succeed
    return err(502, 'AUTH_UNAVAILABLE', '로그인 서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.');
  } catch (e) {
    if (e instanceof DomainError && e.code === 'RATE_LIMITED') return err(429, 'RATE_LIMITED', e.message);
    return err(502, 'AUTH_UNAVAILABLE', '로그인 서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.');
  }
}
