/** @type {import('next').NextConfig} */
const isProd = process.env.NODE_ENV === 'production';
const supabaseOrigin = (() => {
  try {
    return process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin : '';
  } catch {
    return '';
  }
})();

/**
 * Content-Security-Policy (production). The LIVE session token lives in sessionStorage, so the main
 * XSS risk is exfiltration: scripts may only come from this origin and the browser may only talk to
 * this origin (+ the Supabase Auth origin for login). 'unsafe-inline' is still needed for Next.js'
 * inline bootstrap and the theme boot script on statically rendered pages (no per-request nonce);
 * no 'unsafe-eval', no external script/style/font/image hosts, no plugins, no foreign framing.
 */
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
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

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Same-origin framing only: the Device View renders the same app in a 390px iframe.
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  // dev keeps only framing rules (React refresh needs eval); production gets the full policy
  { key: 'Content-Security-Policy', value: isProd ? csp : "frame-ancestors 'self'" },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const nextConfig = {
  // separate output folder lets a LIVE build (tests/e2e-live) coexist with the DEMO build
  distDir: process.env.NEXT_DIST_DIR || '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
