import { NextResponse, type NextRequest } from 'next/server';

/**
 * Per-request Content-Security-Policy with a script nonce (BACKLOG B-04).
 *
 * Before: `script-src 'self' 'unsafe-inline'` — any inline script that reached the page (an HTML
 * injection bug) would run and could move the top window to a foreign URL carrying the LIVE session
 * token (CSP cannot block top-level navigation). Now only scripts carrying this request's nonce
 * (Next.js' own bootstrap, the theme boot script) and scripts they load ('strict-dynamic') run;
 * an injected `<script>` or `onerror=` handler is refused by the browser.
 *
 * Styles keep 'unsafe-inline' (React style props); styles cannot run code. Dev keeps only the
 * framing rule because React Refresh needs eval.
 */
const supabaseOrigin = (() => {
  try {
    return process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin : '';
  } catch {
    return '';
  }
})();

export function buildCsp(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${supabaseOrigin ? ` ${supabaseOrigin}` : ''}`,
    "frame-src 'self'",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

export function middleware(request: NextRequest) {
  if (process.env.NODE_ENV !== 'production') return NextResponse.next();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const nonce = btoa(String.fromCharCode(...bytes));
  const csp = buildCsp(nonce);
  // Next.js reads the nonce from the request's CSP header and puts it on its own <script> tags;
  // the root layout reads x-nonce for the theme boot script
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('content-security-policy', csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  // pages only: API responses are JSON, static files carry no scripts
  matcher: [
    {
      source: '/((?!api/|_next/static|_next/image|assets/|favicon\\.svg).*)',
      // only Next's own RSC prefetch (a fetch, never a document) is skipped; a browser document prefetch
      // (`Purpose: prefetch`) can become the page the user sees, so it gets the nonce policy too
      missing: [{ type: 'header', key: 'next-router-prefetch' }],
    },
  ],
};
