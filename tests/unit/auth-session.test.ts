import { describe, expect, it } from 'vitest';
import { handleAuth, readCookie, REFRESH_COOKIE, type AuthRequest } from '@/server/authSession';

const ENV = { supabaseUrl: 'http://auth.test', anonKey: 'anon' };
let n = 0;
const req = (action: string, over: Partial<AuthRequest> = {}): AuthRequest => ({
  action,
  method: 'POST',
  origin: 'https://app.example',
  host: 'app.example',
  https: true,
  csrfHeader: '1',
  cookieHeader: null,
  authorization: null,
  clientKey: `c${++n}`,
  body: {},
  ...over,
});

/** A stand-in for Supabase Auth: records calls, answers like GoTrue. */
function fakeAuth(answer: (url: string, body: Record<string, string>) => { status: number; json?: unknown } | Error) {
  const calls: { url: string; body: Record<string, string>; headers: Record<string, string> }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, string>) : {};
    calls.push({ url, body, headers: init.headers as Record<string, string> });
    const a = answer(url, body);
    if (a instanceof Error) throw a;
    return new Response(JSON.stringify(a.json ?? {}), { status: a.status });
  }) as unknown as typeof fetch;
  return { f, calls };
}
const tokens = (rt: string) => ({ status: 200, json: { access_token: `at-${rt}`, refresh_token: rt, expires_in: 3600, user: { email: 'a@b.co' } } });

describe('B-04: sign-in through the server, refresh token only in an HttpOnly cookie', () => {
  it('login: the access token comes back in the body, the refresh token ONLY as an HttpOnly, SameSite=Strict cookie on /api/auth', async () => {
    const { f, calls } = fakeAuth(() => tokens('rt-1'));
    const r = await handleAuth(ENV, req('login', { body: { email: ' A@B.co ', password: 'pw' } }), f);
    expect(r.status).toBe(200);
    // a lifetime, not a server clock time — the browser computes expiry on its own clock (red team: clock skew)
    expect(r.body).toMatchObject({ ok: true, accessToken: 'at-rt-1', email: 'a@b.co', expiresIn: 3600 });
    expect(r.body).not.toHaveProperty('expiresAt');
    expect(Object.values(r.body)).not.toContain('rt-1'); // the refresh token is not in the body
    expect(Object.keys(r.body).some((k) => /refresh/i.test(k))).toBe(false);
    expect(r.setCookie).toMatch(/^gmx_rt=rt-1; Path=\/api\/auth; HttpOnly; SameSite=Strict; Max-Age=43200; Secure$/);
    expect(calls[0].url).toBe('http://auth.test/auth/v1/token?grant_type=password');
    expect(calls[0].body).toEqual({ email: 'a@b.co', password: 'pw' });
    expect(calls[0].headers.apikey).toBe('anon');
  });

  it('login: wrong password → 401 with a plain message and no cookie; bad input never reaches the auth server', async () => {
    const { f, calls } = fakeAuth(() => ({ status: 400, json: { error_description: 'Invalid login credentials' } }));
    const r = await handleAuth(ENV, req('login', { body: { email: 'a@b.co', password: 'x' } }), f);
    expect(r.status).toBe(401);
    expect(r.body).toMatchObject({ error: { code: 'INVALID_LOGIN' } });
    expect(r.setCookie).toBeUndefined();
    expect((await handleAuth(ENV, req('login', { body: { email: 'nope', password: 'x' } }), f)).status).toBe(400);
    expect(calls).toHaveLength(1);
  });

  it('refresh: uses the cookie, rotates it; a refused token clears the cookie; a network failure keeps it', async () => {
    const ok = fakeAuth((_, b) => tokens(`${b.refresh_token}-next`));
    const r = await handleAuth(ENV, req('refresh', { cookieHeader: `other=1; ${REFRESH_COOKIE}=rt-1` }), ok.f);
    expect(r.status).toBe(200);
    expect(ok.calls[0].url).toContain('grant_type=refresh_token');
    expect(ok.calls[0].body).toEqual({ refresh_token: 'rt-1' });
    expect(readCookie(r.setCookie!.split(';')[0], REFRESH_COOKIE)).toBe('rt-1-next');

    const refused = fakeAuth(() => ({ status: 400, json: { error_description: 'Invalid Refresh Token: Already Used' } }));
    const r2 = await handleAuth(ENV, req('refresh', { cookieHeader: `${REFRESH_COOKIE}=rt-1` }), refused.f);
    expect(r2.status).toBe(401);
    expect(r2.setCookie).toContain('Max-Age=0');

    const down = fakeAuth(() => new Error('ECONNREFUSED'));
    const r3 = await handleAuth(ENV, req('refresh', { cookieHeader: `${REFRESH_COOKIE}=rt-1` }), down.f);
    expect(r3.status).toBe(502);
    expect(r3.setCookie).toBeUndefined();

    const none = fakeAuth(() => tokens('x'));
    expect((await handleAuth(ENV, req('refresh'), none.f)).status).toBe(401);
    expect(none.calls).toHaveLength(0);
  });

  it('cross-site use is refused: missing custom header, another origin, an opaque origin, GET', async () => {
    const { f, calls } = fakeAuth(() => tokens('rt'));
    const cookie = `${REFRESH_COOKIE}=rt-1`;
    expect((await handleAuth(ENV, req('refresh', { cookieHeader: cookie, csrfHeader: null }), f)).status).toBe(403);
    expect((await handleAuth(ENV, req('refresh', { cookieHeader: cookie, origin: 'https://evil.example' }), f)).status).toBe(403);
    expect((await handleAuth(ENV, req('refresh', { cookieHeader: cookie, origin: 'null' }), f)).status).toBe(403);
    expect((await handleAuth(ENV, req('logout', { method: 'GET' }), f)).status).toBe(405);
    expect(calls).toHaveLength(0);
    // a same-origin call without an Origin header (some browsers, server tools) is fine
    expect((await handleAuth(ENV, req('refresh', { cookieHeader: cookie, origin: null }), f)).status).toBe(200);
  });

  it('logout: clears the cookie and ends the session at the auth server; still clears it when that server is down', async () => {
    const { f, calls } = fakeAuth(() => ({ status: 204 }));
    const r = await handleAuth(ENV, req('logout', { authorization: 'Bearer at-1' }), f);
    expect(r.status).toBe(200);
    expect(r.setCookie).toMatch(/^gmx_rt=; Path=\/api\/auth; HttpOnly; SameSite=Strict; Max-Age=0/);
    expect(calls[0].url).toBe('http://auth.test/auth/v1/logout?scope=local'); // this sign-in only, not the user's other devices
    expect(calls[0].headers.Authorization).toBe('Bearer at-1');
    const down = fakeAuth(() => new Error('down'));
    const r2 = await handleAuth(ENV, req('logout', { authorization: 'Bearer at-1' }), down.f);
    expect(r2.status).toBe(200);
    expect(r2.setCookie).toContain('Max-Age=0');
  });

  it('password guessing is slowed: 30 FAILED tries per client in 10 minutes over all accounts (was up to 100 under 10-a-minute); 10 per account', async () => {
    const { f } = fakeAuth(() => ({ status: 400 }));
    const one = { clientKey: 'same-client' };
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await handleAuth(ENV, req('login', { ...one, body: { email: `u${i}@b.co`, password: 'x' } }), f)).status);
    expect(statuses.slice(0, 30).every((s) => s === 401)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  it('(6회차 독립 검토 P1) PARALLEL guesses are counted before the auth server is asked: 60 at once reach it 10 times per account, 30 per address', async () => {
    // a slow auth server: every guess is in flight before any answer comes back
    const slow = (status: number) => {
      const calls: string[] = [];
      const f = (async (_url: string, init: RequestInit) => {
        calls.push(String(init.body));
        await new Promise((r) => setTimeout(r, 20));
        return new Response(JSON.stringify({}), { status });
      }) as unknown as typeof fetch;
      return { f, calls };
    };
    const one = slow(400);
    const codes = await Promise.all(Array.from({ length: 60 }, () => handleAuth(ENV, req('login', { clientKey: 'par-1', body: { email: 'owner@b.co', password: 'guess' } }), one.f)));
    expect(one.calls.length).toBe(10);
    expect(codes.filter((r) => r.status === 401).length).toBe(10);
    expect(codes.filter((r) => r.status === 429).length).toBe(50);
    // bursts against a new account each time: the address limit (30 / 10 min) holds across them
    const spray = slow(400);
    for (let burst = 0; burst < 6; burst++) {
      await Promise.all(Array.from({ length: 10 }, () => handleAuth(ENV, req('login', { clientKey: 'par-2', body: { email: `v${burst}@b.co`, password: 'guess' } }), spray.f)));
    }
    expect(spray.calls.length).toBe(30);
  });

  it('(재검토) many RIGHT passwords at once from one plant address are never told "10분 막음"; a slow rush gets "잠시 후"', async () => {
    const slowOk = (async () => {
      await new Promise((r) => setTimeout(r, 20));
      return new Response(JSON.stringify(tokens('rt-rush').json), { status: 200 });
    }) as unknown as typeof fetch;
    const res = await Promise.all(Array.from({ length: 35 }, (_, i) => handleAuth(ENV, req('login', { clientKey: 'rush', body: { email: `p${i}@b.co`, password: 'ok' } }), slowOk)));
    const busy = res.filter((r) => r.status === 429);
    expect(res.filter((r) => r.status === 200).length).toBe(30);
    expect(busy.length).toBe(5);
    expect(busy.every((r) => JSON.stringify(r.body).includes('잠시 후') && !JSON.stringify(r.body).includes('10분'))).toBe(true);
    // all settled: nothing was a failure, so the address is free again at once
    expect((await handleAuth(ENV, req('login', { clientKey: 'rush', body: { email: 'late@b.co', password: 'ok' } }), slowOk)).status).toBe(200);
  });

  it('(6회차 독립 검토 P1) a right password, an auth-server 429 or an outage gives the reserved count back', async () => {
    const ok = fakeAuth(() => tokens('rt-ok'));
    for (let i = 0; i < 40; i++) expect((await handleAuth(ENV, req('login', { clientKey: 'refund-1', body: { email: `r${i}@b.co`, password: 'ok' } }), ok.f)).status).toBe(200);
    const busy = fakeAuth(() => ({ status: 429 }));
    for (let i = 0; i < 12; i++) expect((await handleAuth(ENV, req('login', { clientKey: 'refund-2', body: { email: 'r@b.co', password: 'x' } }), busy.f)).status).toBe(429);
    const down = fakeAuth(() => new Error('offline'));
    for (let i = 0; i < 12; i++) expect((await handleAuth(ENV, req('login', { clientKey: 'refund-2', body: { email: 'r@b.co', password: 'x' } }), down.f)).status).toBe(502);
    // none of those counted as wrong passwords: the account still gets its 10 real tries
    const wrong = fakeAuth(() => ({ status: 400 }));
    for (let i = 0; i < 10; i++) expect((await handleAuth(ENV, req('login', { clientKey: 'refund-2', body: { email: 'r@b.co', password: 'x' } }), wrong.f)).status).toBe(401);
    expect((await handleAuth(ENV, req('login', { clientKey: 'refund-2', body: { email: 'r@b.co', password: 'x' } }), wrong.f)).status).toBe(429);
  });

  it('(RT-K) shift start behind one plant address: 25 people sign in within a minute; only a flood (61st a minute) is refused', async () => {
    const { f } = fakeAuth((_u, b) => (b.password === 'ok' ? tokens('rt-shift') : { status: 400 }));
    const plant = { clientKey: 'plant-nat' };
    for (let i = 0; i < 25; i++) expect((await handleAuth(ENV, req('login', { ...plant, body: { email: `w${i}@b.co`, password: 'ok' } }), f)).status).toBe(200);
    // a few typos on the floor do not lock the plant out
    for (let i = 0; i < 5; i++) expect((await handleAuth(ENV, req('login', { ...plant, body: { email: `w${i}@b.co`, password: 'typo' } }), f)).status).toBe(401);
    expect((await handleAuth(ENV, req('login', { ...plant, body: { email: 'w0@b.co', password: 'ok' } }), f)).status).toBe(200);
    const flood = { clientKey: 'flood' };
    const codes: number[] = [];
    for (let i = 0; i < 61; i++) codes.push((await handleAuth(ENV, req('login', { ...flood, body: { email: `f${i}@b.co`, password: 'ok' } }), f)).status);
    expect(codes.slice(0, 60).every((c) => c === 200)).toBe(true);
    expect(codes[60]).toBe(429);
  });

  it('(red team) wrong guesses from other machines cannot lock the owner out; repeated failures from one machine are stopped', async () => {
    const { f } = fakeAuth((_u, b) => (b.password === 'right-pw' ? tokens('rt-own') : { status: 400 }));
    // 10 attackers, one wrong guess each, then many more from 10 more machines
    for (let i = 0; i < 20; i++) expect((await handleAuth(ENV, req('login', { clientKey: `atk-${i}`, body: { email: 'owner@b.co', password: `g${i}` } }), f)).status).toBe(401);
    // the owner still signs in from the office PC
    expect((await handleAuth(ENV, req('login', { clientKey: 'office-pc', body: { email: 'owner@b.co', password: 'right-pw' } }), f)).status).toBe(200);
    // successful sign-ins are not counted as failures
    for (let i = 0; i < 9; i++) expect((await handleAuth(ENV, req('login', { clientKey: 'office-pc-2', body: { email: 'owner@b.co', password: 'right-pw' } }), f)).status).toBe(200);
    // one machine that keeps guessing the same account: blocked after 10 failures (2 a minute — not the per-minute limit)
    const t0 = Date.now();
    const realNow = Date.now;
    try {
      const codes: number[] = [];
      for (let i = 0; i < 11; i++) {
        Date.now = () => t0 + i * 30_000; // 2 a minute: under the per-minute limit, inside the 10-minute window
        codes.push((await handleAuth(ENV, req('login', { clientKey: 'slow-guesser', body: { email: 'owner2@b.co', password: `w${i}` } }), f)).status);
      }
      expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
      expect(codes[10]).toBe(429);
    } finally {
      Date.now = realNow;
    }
  });

  it('not configured → 503 naming what is missing; plain http (local test) leaves out Secure', async () => {
    expect((await handleAuth(null, req('login', { body: { email: 'a@b.co', password: 'x' } }))).status).toBe(503);
    const { f } = fakeAuth(() => tokens('rt-h'));
    const r = await handleAuth(ENV, req('login', { https: false, origin: 'http://localhost:3400', host: 'localhost:3400', body: { email: 'a@b.co', password: 'x' } }), f);
    expect(r.setCookie).not.toContain('Secure');
  });
});
