import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Minimal SQL client port so the same repository runs on node-postgres (LIVE/Supabase) and on an
 * isolated local Postgres in tests.
 */
export interface SqlClient {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[]; rowCount: number }>;
  transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T>;
  end?(): Promise<void>;
}

interface PgPoolLike {
  query(text: string, params?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
  connect(): Promise<{ query(text: string, params?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>; release(): void }>;
  end(): Promise<void>;
}

export function pgClient(pool: PgPoolLike): SqlClient {
  const wrap = (q: PgPoolLike['query']): SqlClient['query'] => async (text, params) => {
    const r = await q(text, params);
    return { rows: r.rows as never[], rowCount: r.rowCount ?? 0 };
  };
  return {
    query: wrap(pool.query.bind(pool)),
    async transaction(fn) {
      const conn = await pool.connect();
      const inner: SqlClient = {
        query: wrap(conn.query.bind(conn)),
        transaction: async (f) => f(inner),
      };
      try {
        await conn.query('begin isolation level read committed');
        const out = await fn(inner);
        await conn.query('commit');
        return out;
      } catch (e) {
        await conn.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        conn.release();
      }
    },
    end: () => pool.end(),
  };
}

export function migrationFiles(dir = path.join(process.cwd(), 'supabase', 'migrations')): { name: string; sql: string }[] {
  return readdirSync(dir)
    .filter((f) => /^\d{3}_.+\.sql$/.test(f))
    .sort()
    .map((f) => ({ name: f, sql: readFileSync(path.join(dir, f), 'utf8') }));
}

/** Applies all migrations in order. Every migration is idempotent, so re-running is safe. */
export async function migrate(client: SqlClient, dir?: string): Promise<string[]> {
  const applied: string[] = [];
  for (const m of migrationFiles(dir)) {
    await client.query(m.sql);
    applied.push(m.name);
  }
  return applied;
}
