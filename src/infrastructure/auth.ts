import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { DomainError } from '@/domain/money';

/**
 * Verifies a Supabase Auth access token on the SERVER. The browser never decides who it is:
 * the user id comes from a signature-checked JWT, and tenant + role come from app.members.
 *
 *  - SUPABASE_JWT_SECRET set → HS256 verification (legacy shared secret projects)
 *  - otherwise → asymmetric keys from <SUPABASE_URL>/auth/v1/.well-known/jwks.json
 */
export interface AuthConfig {
  jwtSecret?: string;
  supabaseUrl?: string;
  audience?: string;
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

export function authConfigFromEnv(env: Record<string, string | undefined> = process.env): AuthConfig {
  return { jwtSecret: env.SUPABASE_JWT_SECRET || undefined, supabaseUrl: env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || undefined, audience: 'authenticated' };
}

export async function verifyAccessToken(token: string | null | undefined, cfg: AuthConfig): Promise<{ userId: string; email: string | null }> {
  if (!token) throw new DomainError('UNAUTHENTICATED', '로그인이 필요합니다.');
  let payload: JWTPayload;
  try {
    if (cfg.jwtSecret) {
      ({ payload } = await jwtVerify(token, new TextEncoder().encode(cfg.jwtSecret), { algorithms: ['HS256'], audience: cfg.audience }));
    } else if (cfg.supabaseUrl) {
      const url = `${cfg.supabaseUrl.replace(/\/$/, '')}/auth/v1/.well-known/jwks.json`;
      let jwks = jwksCache.get(url);
      if (!jwks) {
        jwks = createRemoteJWKSet(new URL(url));
        jwksCache.set(url, jwks);
      }
      ({ payload } = await jwtVerify(token, jwks, { audience: cfg.audience }));
    } else {
      throw new DomainError('NOT_CONFIGURED', '인증 설정이 없습니다.');
    }
  } catch (e) {
    if (e instanceof DomainError) throw e;
    throw new DomainError('UNAUTHENTICATED', '로그인 정보가 만료되었거나 올바르지 않습니다. 다시 로그인해 주세요.');
  }
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  if (!/^[0-9a-f-]{36}$/i.test(sub)) throw new DomainError('UNAUTHENTICATED', '로그인 정보가 올바르지 않습니다.');
  const email = typeof (payload as { email?: unknown }).email === 'string' ? ((payload as { email: string }).email) : null;
  return { userId: sub, email };
}

/** Constant-time string comparison for the one-time setup code. */
export function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  const n = Math.max(ea.length, eb.length);
  for (let i = 0; i < n; i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

/** Fixed-window limiter (per server instance). Enough to slow brute force on setup/login-bound APIs. */
export class RateLimiter {
  private hits = new Map<string, { n: number; reset: number }>();
  constructor(private readonly limit: number, private readonly windowMs: number) {}
  check(key: string, now = Date.now()): void {
    const h = this.hits.get(key);
    if (!h || h.reset <= now) {
      this.hits.set(key, { n: 1, reset: now + this.windowMs });
      if (this.hits.size > 5000) for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
      return;
    }
    h.n += 1;
    if (h.n > this.limit) throw new DomainError('RATE_LIMITED', '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.');
  }
  /** Count one without ever throwing (a reservation taken before an await; see `refund`). */
  hit(key: string, now = Date.now()): void {
    const h = this.hits.get(key);
    if (!h || h.reset <= now) {
      this.hits.set(key, { n: 1, reset: now + this.windowMs });
      if (this.hits.size > 5000) for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
    } else h.n += 1;
  }
  /** Give back one count taken by `hit` (the attempt turned out not to be a failure). */
  refund(key: string, now = Date.now()): void {
    const h = this.hits.get(key);
    if (h && h.reset > now && h.n > 0) h.n -= 1;
    if (h && h.n <= 0) this.hits.delete(key); // a refunded success leaves nothing behind (re-review: entries grew forever)
  }
  /** Over the limit right now, without counting this call (for "count only failures" limits). */
  blocked(key: string, now = Date.now()): boolean {
    const h = this.hits.get(key);
    return !!h && h.reset > now && h.n >= this.limit;
  }
}
