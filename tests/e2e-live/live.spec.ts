import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { LIVE_DB } from '../../playwright.live.config';

type Who = 'owner' | 'sales' | 'customer' | 'stranger';
const tokens = () => JSON.parse(readFileSync('test-results/live-e2e-tokens.json', 'utf8')) as Record<Who, string>;

/** Signs in exactly like the login screen does (token in sessionStorage) — the SERVER verifies it. */
async function as(page: Page, who: Who) {
  const t = tokens()[who];
  await page.addInitScript(([token]) => {
    sessionStorage.setItem('gmx:live:auth:v1', JSON.stringify({ accessToken: token, refreshToken: '', expiresAt: Math.floor(Date.now() / 1000) + 3600, email: 'e2e@test' }));
    sessionStorage.setItem('gmx:live:tenant:v1', 'live-co');
  }, [t]);
}

test('LIVE: owner sees the empty-company workspace with server data and no demo controls', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await as(page, 'owner');
  await page.goto('/live/ax');
  await expect(page.locator('nav[aria-label="주요 메뉴"]')).toBeVisible();
  await expect(page.locator('[aria-label="제작 표시"]')).toContainText('LIVE');
  await expect(page.getByText('DEMO DATA')).toHaveCount(0);
  // no type switch, no role switch, no demo reset, no "customer view" for staff
  await expect(page.getByTestId('to-select')).toHaveCount(0);
  await expect(page.getByTestId('role-switch')).toHaveCount(0);
  await expect(page.getByTestId('to-portal')).toHaveCount(0);
  await page.goto('/live/ax/settings?tab=data');
  await expect(page.getByTestId('live-admin')).toBeVisible();
  await expect(page.getByTestId('backup-download')).toBeHidden();
  await page.goto('/live/ax/products');
  await expect(page.locator('main')).toContainText('검증 실란트');
  // v5.2 header contract in LIVE: real data mode (never a hard-coded DEMO), full live clock
  await expect(page.locator('[data-testid="ax-header"] [data-testid="data-mode"]')).toHaveText('실제 운영');
  await expect(page.locator('[data-testid="ax-header"] [data-testid="header-clock"]')).toHaveText(/\d{4}\.\d{2}\.\d{2} \([일월화수목금토]\)\s*\d{2}:\d{2}:\d{2}/);
  expect(errors).toEqual([]);
});

test('LIVE on a phone: header shows the real mode and clock; the left menu has no demo controls', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await as(page, 'owner');
  await page.goto('/live/ax');
  const header = page.getByTestId('ax-mobile-header');
  await expect(header.getByTestId('data-mode')).toHaveText('실제 운영');
  await expect(header.getByTestId('header-clock')).toBeVisible();
  await expect(header).not.toContainText('DEMO');
  await page.getByTestId('mobile-more').click();
  const drawer = page.getByTestId('mobile-drawer');
  await expect(drawer.locator('[data-side="left"]')).toBeVisible();
  await expect(drawer.getByTestId('role-switch')).toHaveCount(0);
  await expect(drawer.getByTestId('drawer-to-portal')).toHaveCount(0);
  await expect(drawer.getByTestId('drawer-settings')).toBeVisible();
  await ctx.close();
});

test('LIVE: customer submits a quote request in the portal; sales sees it; customer cannot open the AX', async ({ browser }) => {
  const cust = await browser.newPage();
  await as(cust, 'customer');
  await cust.goto('/live/portal/request/quote');
  await expect(cust.getByTestId('req-submit')).toBeVisible();
  await cust.getByTestId('req-submit').click();
  await expect(cust.getByTestId('request-done')).toBeVisible();
  // the row is in the database, sourced 'live'
  const c = new pg.Client({ connectionString: LIVE_DB });
  await c.connect();
  const r = await c.query("select data->>'source' as source, data->>'status' as status from app.records where collection = 'requests'");
  await c.end();
  expect(r.rows).toEqual([{ source: 'live', status: 'submitted' }]);
  // a customer account can never open the internal AX (server refuses the snapshot)
  await cust.goto('/live/ax');
  await expect(cust.locator('main')).toContainText('접근 권한이 없습니다');
  await cust.close();

  const sales = await browser.newPage();
  await as(sales, 'sales');
  await sales.goto('/live/ax/requests');
  await expect(sales.locator('main')).toContainText('검증 고객사');
  await sales.close();
});

test('LIVE: a customer never gets device previews, even with a stored PC+모바일 choice; no demo wording', async ({ page }) => {
  await as(page, 'customer');
  await page.addInitScript(() => localStorage.setItem('gmx:prefs:v1', JSON.stringify({ deviceView: 'dual', deviceV: 2 })));
  await page.goto('/live/portal');
  await expect(page.getByTestId('portal-header')).toBeVisible();
  await expect(page.getByTestId('dual-view')).toHaveCount(0);
  await expect(page.getByTestId('device-host-bar')).toHaveCount(0);
  await expect(page.locator('footer')).not.toContainText('시연');
  await page.getByTestId('portal-settings').click();
  await expect(page.getByTestId('ss-device-switch')).toHaveCount(0);
});

test('LIVE: a signed-in user without membership and an anonymous visitor see nothing', async ({ browser }) => {
  const s = await browser.newPage();
  await as(s, 'stranger');
  await s.goto('/live/ax');
  await expect(s.locator('main')).toContainText('접근 권한이 없습니다');
  await s.close();
  const anon = await browser.newPage();
  await anon.goto('/live/ax');
  await expect(anon.locator('main')).toContainText('로그인이 필요합니다');
  const res = await anon.request.get('/api/live/snapshot?surface=ax');
  expect(res.status()).toBe(401);
  // DEMO routes are blocked in a LIVE build (no fallback to browser demo data)
  await anon.goto('/sme/ax');
  await expect(anon.locator('main')).toContainText('운영(LIVE) 모드에서는 시연 화면을 사용할 수 없습니다');
  await anon.close();
});
