/**
 * A missing file under /assets (real files in public/assets are served before this route): a plain-text 404
 * instead of Next's HTML not-found page, which would be blank under the strict no-inline policy of /assets.
 */
export const dynamic = 'force-dynamic';

export function GET() {
  return new Response('파일을 찾을 수 없습니다.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
