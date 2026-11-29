import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { SignJWT } from 'jose';
import { migrate, pgClient, type SqlClient } from '@/infrastructure/pg/sql';
import { handleLive, type ApiRequest, type LiveDeps } from '@/server/liveApi';

/**
 * Isolated test database helpers. Each test file creates a throw-away database on the local test
 * server (never a production URL) and drops it afterwards.
 *   TEST_PG_ADMIN_URL (default postgres://postgres@127.0.0.1:54329/postgres)
 */
export const ADMIN_URL = process.env.TEST_PG_ADMIN_URL ?? 'postgres://postgres@127.0.0.1:54329/postgres';
export const JWT_SECRET = 'test-only-secret-not-for-production-0123456789';
export const SETUP_CODE = 'test-setup-code-123456';

export async function pgAvailable(): Promise<boolean> {
  const c = new pg.Client({ connectionString: ADMIN_URL, connectionTimeoutMillis: 2000 });
  try {
    await c.connect();
    await c.end();
    return true;
  } catch {
    return false;
  }
}

export interface TestDb {
  name: string;
  url: string;
  pool: pg.Pool;
  db: SqlClient;
  drop(): Promise<void>;
}

export async function createTestDb(): Promise<TestDb> {
  if (/supabase\.co|amazonaws|vercel/i.test(ADMIN_URL)) throw new Error('Refusing to run DB tests against a hosted database.');
  const name = `gmx_t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`create database ${name}`);
  // Supabase-like roles so RLS/grant behaviour can be verified.
  await admin.query(`do $$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if; if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if; end $$;`);
  await admin.end();
  const url = ADMIN_URL.replace(/\/[^/]*$/, `/${name}`);
  const pool = new pg.Pool({ connectionString: url, max: 6 });
  const db = pgClient(pool);
  await migrate(db);
  return {
    name,
    url,
    pool,
    db,
    async drop() {
      await pool.end();
      const a = new pg.Client({ connectionString: ADMIN_URL });
      await a.connect();
      await a.query(`drop database if exists ${name} with (force)`);
      await a.end();
    },
  };
}

export async function tokenFor(userId: string, opts: { secret?: string; expiresIn?: string; audience?: string } = {}): Promise<string> {
  return new SignJWT({ role: 'authenticated', email: `${userId.slice(0, 8)}@example.test` })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setAudience(opts.audience ?? 'authenticated')
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? '1h')
    .sign(new TextEncoder().encode(opts.secret ?? JWT_SECRET));
}

export function depsFor(db: SqlClient | null, over: Partial<LiveDeps> = {}): LiveDeps {
  return { db, auth: { jwtSecret: JWT_SECRET, audience: 'authenticated' }, setupCode: SETUP_CODE, missing: [], ...over };
}

let n = 0;
export function cmdId(): string {
  n++;
  return `cmd_t${Date.now().toString(36)}${n.toString().padStart(5, '0')}`;
}

/** Tiny client that talks to the API exactly like the browser does (Bearer token, JSON body). */
export class ApiUser {
  constructor(private readonly deps: LiveDeps, public readonly userId: string, private token: string, public tenant?: string) {}
  static async create(deps: LiveDeps, tenant?: string) {
    const id = randomUUID();
    return new ApiUser(deps, id, await tokenFor(id), tenant);
  }
  req(method: string, path: string, body: unknown = null, query: Record<string, string> = {}) {
    const r: ApiRequest = { method, path: path.split('/'), query, authorization: `Bearer ${this.token}`, clientKey: `t-${this.userId}`, body };
    return handleLive(this.deps, r);
  }
  snapshot(surface: 'ax' | 'portal' = 'ax', tenant = this.tenant) {
    return this.req('GET', 'snapshot', null, { surface, ...(tenant ? { tenant } : {}) });
  }
  async cmd<R = Record<string, unknown>>(type: string, payload: Record<string, unknown>, opts: { commandId?: string; expectedVersions?: Record<string, number> } = {}): Promise<{ status: number; body: { ok: boolean; result: R; replayed?: boolean; error?: { code: string; message: string } } }> {
    const res = await this.req('POST', 'command', { tenant: this.tenant, commandId: opts.commandId ?? cmdId(), type, payload, expectedVersions: opts.expectedVersions });
    return res as never;
  }
  async ok<R = Record<string, unknown>>(type: string, payload: Record<string, unknown>, opts: { commandId?: string; expectedVersions?: Record<string, number> } = {}): Promise<R> {
    const r = await this.cmd<R>(type, payload, opts);
    if (r.status !== 200 || !r.body.ok) throw new Error(`${type} → ${r.status} ${JSON.stringify(r.body.error ?? r.body)}`);
    return r.body.result;
  }
}
