/** @type {import('next').NextConfig} */
import { execSync } from 'node:child_process';

const isProd = process.env.NODE_ENV === 'production';
/**
 * Build identity (v5.2 Q24): the commit this build was made from, so a deployed copy can be matched
 * to local code. Vercel provides VERCEL_GIT_COMMIT_SHA; locally we read git. Never secret.
 */
const buildSha = (() => {
  const v = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GIT_COMMIT_SHA;
  if (v) return v.slice(0, 12);
  try {
    return execSync('git rev-parse --short=12 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'unknown';
  }
})();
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
  env: { NEXT_PUBLIC_BUILD_SHA: buildSha, NEXT_PUBLIC_BUILD_TIME: new Date().toISOString() },
  // separate output folder lets a LIVE build (tests/e2e-live) coexist with the DEMO build
  distDir: process.env.NEXT_DIST_DIR || '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
