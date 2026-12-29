/** @type {import('next').NextConfig} */
import { execSync } from 'node:child_process';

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
/**
 * Content-Security-Policy: pages get a per-request nonce policy from `src/middleware.ts`
 * (no script 'unsafe-inline' — BACKLOG B-04). This static header is only the floor for anything the
 * middleware does not cover (static files, API JSON, prefetch responses): no plugins, no foreign
 * framing, no <base> hijack. Two CSP headers intersect, so on pages the stricter middleware policy rules.
 */
const baseCsp = ["frame-ancestors 'self'", "object-src 'none'", "base-uri 'self'"].join('; ');

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Same-origin framing only: the Device View renders the same app in a 390px iframe.
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Content-Security-Policy', value: baseCsp },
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
