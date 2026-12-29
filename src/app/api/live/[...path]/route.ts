import { bodyLimit, rfc8187, tooLargeMessage } from '@/server/bodyLimit';
import { NextResponse, type NextRequest } from 'next/server';
import { handleLive, type LiveDeps } from '@/server/liveApi';
import { authConfigFromEnv } from '@/infrastructure/auth';
import { pgClient, type SqlClient } from '@/infrastructure/pg/sql';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * LIVE API adapter. Disabled (404) unless the build runs in LIVE mode, so a DEMO deployment can
 * never touch a database. Required settings are checked on every call and reported by NAME only.
 */
let client: SqlClient | null = null;

async function deps(): Promise<LiveDeps> {
  const env = process.env;
  const missing: string[] = [];
  if (!env.DATABASE_URL) missing.push('DATABASE_URL');
  if (!env.SUPABASE_JWT_SECRET && !env.NEXT_PUBLIC_SUPABASE_URL) missing.push('SUPABASE_JWT_SECRET 또는 NEXT_PUBLIC_SUPABASE_URL');
  if (!env.NEXT_PUBLIC_SUPABASE_URL) missing.push('NEXT_PUBLIC_SUPABASE_URL');
  if (!env.NEXT_PUBLIC_SUPABASE_ANON_KEY) missing.push('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  if (!client && env.DATABASE_URL) {
    const { Pool } = await import('pg');
    client = pgClient(new Pool({ connectionString: env.DATABASE_URL, max: Number(env.DATABASE_POOL_MAX ?? 5), idleTimeoutMillis: 10_000, statement_timeout: 15_000 }));
  }
  return { db: client, auth: authConfigFromEnv(env), setupCode: env.SETUP_CODE, missing };
}

async function handle(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  if (process.env.NEXT_PUBLIC_APP_MODE !== 'LIVE') return NextResponse.json({ ok: false, error: { code: 'NOT_FOUND', message: 'DEMO 모드에서는 운영 API가 비활성화됩니다.' } }, { status: 404 });
  const { path } = await ctx.params;
  let body: unknown = null;
  if (req.method === 'POST') {
    const limit = bodyLimit(path);
    // refuse by the declared length before reading the body (the body is still measured below)
    const declared = Number(req.headers.get('content-length') ?? '0');
    if (declared > limit) return NextResponse.json({ ok: false, error: { code: 'TOO_LARGE', message: tooLargeMessage(path) } }, { status: 413 });
    const text = await req.text();
    if (text.length > limit) return NextResponse.json({ ok: false, error: { code: 'TOO_LARGE', message: tooLargeMessage(path) } }, { status: 413 });
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      return NextResponse.json({ ok: false, error: { code: 'INVALID_INPUT', message: '요청 형식이 올바르지 않습니다.' } }, { status: 400 });
    }
  }
  const query = Object.fromEntries(req.nextUrl.searchParams.entries());
  // platform-set headers first (Vercel overwrites these); the LAST x-forwarded-for hop is the one our
  // proxy added — the first one is client-controlled and must not be trusted for rate limiting
  const xff = req.headers.get('x-forwarded-for')?.split(',').map((x) => x.trim()).filter(Boolean) ?? [];
  // same order as the sign-in route (2nd red team: the two keyed the same client differently)
  const clientKey = req.headers.get('x-vercel-forwarded-for') || xff[xff.length - 1] || req.headers.get('x-real-ip') || 'local';
  const res = await handleLive(await deps(), { method: req.method, path, query, authorization: req.headers.get('authorization'), clientKey, body });
  if (res.file) {
    // B-02: always a download (never rendered in our origin), exact type, no sniffing, no caching
    return new NextResponse(Buffer.from(res.file.bytes), {
      status: 200,
      headers: {
        'Content-Type': res.file.mime,
        'Content-Disposition': `attachment; filename="file"; filename*=UTF-8''${rfc8187(res.file.name)}`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'Cache-Control': 'no-store',
      },
    });
  }
  return NextResponse.json(res.body, { status: res.status, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = handle;
export const POST = handle;
