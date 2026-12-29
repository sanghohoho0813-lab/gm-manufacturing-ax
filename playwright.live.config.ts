import { defineConfig, devices } from '@playwright/test';

/**
 * LIVE end-to-end: a LIVE-mode build talking to an ISOLATED local Postgres with signed test
 * tokens (HS256 test secret). Never point this at a real Supabase project.
 *   npm run e2e:live   (builds .next-live, prepares the test DB, runs the browser flows)
 */
const PORT = Number(process.env.E2E_LIVE_PORT ?? 3400);
export const LIVE_DB = process.env.TEST_LIVE_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:54329/gmx_e2e_live';
export const LIVE_JWT_SECRET = 'e2e-live-test-secret-not-for-production-000000';
/** local stand-in for Supabase Auth started by global-setup (B-04: sign-in goes through our server) */
export const LIVE_AUTH_PORT = Number(process.env.E2E_LIVE_AUTH_PORT ?? 3499);
export const LIVE_PASSWORD = 'e2e-live-password-1234';

export default defineConfig({
  testDir: './tests/e2e-live',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [['list']],
  globalSetup: './tests/e2e-live/global-setup.ts',
  use: { baseURL: `http://localhost:${PORT}`, trace: 'off', screenshot: 'only-on-failure', locale: 'ko-KR', timezoneId: 'Asia/Seoul' },
  projects: [{ name: 'live-desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/live/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NEXT_DIST_DIR: '.next-live',
      NEXT_PUBLIC_APP_MODE: 'LIVE',
      DATABASE_URL: LIVE_DB,
      SUPABASE_JWT_SECRET: LIVE_JWT_SECRET,
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:9',
      // the server-side sign-in uses these (runtime values, not baked into the browser bundle)
      SUPABASE_URL: `http://127.0.0.1:${LIVE_AUTH_PORT}`,
      SUPABASE_ANON_KEY: 'test-anon-key-not-real',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon-key-not-real',
      SETUP_CODE: 'e2e-live-setup-code-123456',
    },
  },
});
