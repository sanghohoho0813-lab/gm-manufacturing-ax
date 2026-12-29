import { NextResponse, type NextRequest } from 'next/server';
import { AUTH_HEADER, authEnvFromProcess, handleAuth } from '@/server/authSession';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** LIVE sign-in / token refresh / sign-out (see src/server/authSession.ts). Disabled in a DEMO build. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  if (process.env.NEXT_PUBLIC_APP_MODE !== 'LIVE') return NextResponse.json({ ok: false, error: { code: 'NOT_FOUND', message: 'DEMO 모드에서는 로그인 API가 비활성화됩니다.' } }, { status: 404 });
  const { action } = await ctx.params;
  const text = await req.text();
  if (text.length > 4_000) return NextResponse.json({ ok: false, error: { code: 'TOO_LARGE', message: '요청이 너무 큽니다.' } }, { status: 413 });
  let body: unknown = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json({ ok: false, error: { code: 'INVALID_INPUT', message: '요청 형식이 올바르지 않습니다.' } }, { status: 400 });
  }
  // platform header first, then the hop our own proxy appended (last XFF), then x-real-ip; never the client's own
  const xff = req.headers.get('x-forwarded-for')?.split(',').map((x) => x.trim()).filter(Boolean) ?? [];
  const clientKey = req.headers.get('x-vercel-forwarded-for') || xff[xff.length - 1] || req.headers.get('x-real-ip') || 'local';
  // chained proxies: the first value is the one the browser used (red team: "a, b" refused every login)
  const first = (h: string | null) => h?.split(',')[0]?.trim() || null;
  const proto = first(req.headers.get('x-forwarded-proto')) ?? req.nextUrl.protocol.replace(':', '');
  const res = await handleAuth(authEnvFromProcess(), {
    action,
    method: req.method,
    origin: req.headers.get('origin'),
    host: first(req.headers.get('x-forwarded-host')) ?? req.headers.get('host'),
    https: proto === 'https',
    csrfHeader: req.headers.get(AUTH_HEADER),
    cookieHeader: req.headers.get('cookie'),
    authorization: req.headers.get('authorization'),
    clientKey,
    body,
  });
  const out = NextResponse.json(res.body, { status: res.status, headers: { 'Cache-Control': 'no-store' } });
  if (res.setCookie) out.headers.append('Set-Cookie', res.setCookie);
  return out;
}
