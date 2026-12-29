import { NextResponse } from 'next/server';

/**
 * Any /api path that is not a real endpoint: a plain JSON 404. (Re-review round 6: Next's HTML not-found page
 * here was blank — its bootstrap scripts are blocked by the strict no-inline policy these paths get.)
 */
export const dynamic = 'force-dynamic';

function notFound() {
  return NextResponse.json({ ok: false, error: { code: 'NOT_FOUND', message: '없는 API 주소입니다.' } }, { status: 404 });
}

export const GET = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
