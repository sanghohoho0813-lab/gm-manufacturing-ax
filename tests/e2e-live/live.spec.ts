import { devices, expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { LIVE_DB, LIVE_PASSWORD } from '../../playwright.live.config';

type Who = 'owner' | 'sales' | 'customer' | 'stranger';

/**
 * Signs in the way the login screen does (B-04): POST /api/auth/login through OUR server, which talks to the
 * local stand-in auth server and sets the HttpOnly refresh cookie in this browser context. Pages then get their
 * access token from /api/auth/refresh — nothing is planted in browser storage.
 */
async function as(page: Page, who: Who) {
  const r = await page.request.post('/api/auth/login', { headers: { 'X-GMX-Auth': '1' }, data: { email: `${who}@e2e.test`, password: LIVE_PASSWORD } });
  expect(r.status(), await r.text()).toBe(200);
  await page.addInitScript(() => sessionStorage.setItem('gmx:live:tenant:v1', 'live-co'));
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
  // B-02 review P0: a drawing near the 3MB limit goes through the real server route (it was refused above ~375KB)
  const big = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(3 * 1024 * 1024 - 64, 7)]);
  await cust.getByTestId('req-file-input').setInputFiles({ name: 'drawing-A.pdf', mimeType: 'application/pdf', buffer: big });
  await expect(cust.getByTestId('req-file-list')).toContainText('drawing-A.pdf');
  await cust.getByTestId('req-submit').click();
  await expect(cust.getByTestId('request-done')).toBeVisible();
  await expect(cust.getByTestId('request-done-files')).toContainText('첨부 파일 1개');
  // the row is in the database, sourced 'live'
  const c = new pg.Client({ connectionString: LIVE_DB });
  await c.connect();
  const r = await c.query("select data->>'source' as source, data->>'status' as status from app.records where collection = 'requests'");
  const c2query = async (sql: string) => (await c.query(sql)).rows;
  expect(r.rows).toEqual([{ source: 'live', status: 'submitted' }]);
  const blob = await c2query('select size, octet_length(content) as bytes from app.attachment_blobs');
  await c.end();
  expect(blob).toEqual([{ size: big.length, bytes: big.length }]);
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

test('B-04 LIVE: signing in through the form keeps no token in browser storage; the refresh cookie is HttpOnly; reload and logout work (PC header + phone menu)', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/live/login');
  await page.getByLabel('이메일').fill('owner@e2e.test');
  await page.getByLabel('비밀번호').fill('wrong-password');
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page.locator('main')).toContainText('이메일 또는 비밀번호가 올바르지 않습니다');
  await page.getByLabel('비밀번호').fill(LIVE_PASSWORD);
  await page.getByRole('button', { name: '로그인' }).click();
  await page.waitForURL('**/live/ax**');
  await expect(page.getByTestId('live-signout')).toBeVisible();
  // nothing readable by page scripts: no token in either storage, the cookie is not in document.cookie
  const stored = await page.evaluate(() => JSON.stringify({ s: { ...sessionStorage }, l: { ...localStorage }, c: document.cookie }));
  expect(stored).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\./); // no JWT anywhere
  expect(stored).not.toContain('gmx_rt');
  const cookie = (await ctx.cookies()).find((c) => c.name === 'gmx_rt');
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/api/auth' });
  // a reload has no token in memory: the cookie gets a new one and the workspace comes back
  await page.reload();
  await expect(page.getByTestId('live-signout')).toBeVisible();
  await expect(page.locator('main')).not.toContainText('로그인이 필요합니다');
  // another site cannot use the cookie: no custom header / foreign origin → refused
  expect((await page.request.post('/api/auth/refresh')).status()).toBe(403);
  expect((await page.request.post('/api/auth/refresh', { headers: { 'X-GMX-Auth': '1', Origin: 'https://evil.example' } })).status()).toBe(403);
  // (red team) a logout that cannot reach the server says so and stays signed in (no silent re-login later)
  await page.route('**/api/auth/logout', (r) => r.abort());
  await page.getByTestId('live-signout').click();
  await expect(page.getByTestId('live-signout-failed')).toContainText('아직 로그인된 상태');
  expect(page.url()).toContain('/live/ax');
  await page.unroute('**/api/auth/logout');
  // (red team) a second tab of the same browser is signed in too …
  const tab2 = await ctx.newPage();
  await tab2.goto('/live/ax');
  await expect(tab2.getByTestId('live-signout')).toBeVisible();
  // logout from the PC header → login page; the old cookie is gone and cannot be replayed
  const oldRt = (await ctx.cookies()).find((c) => c.name === 'gmx_rt')!.value;
  await page.getByTestId('live-signout').click();
  await page.waitForURL('**/live/login');
  // … and leaves for the login screen at once — its in-memory token is dropped, no stale data stays on screen
  await tab2.waitForURL('**/live/login');
  expect((await ctx.cookies()).find((c) => c.name === 'gmx_rt')).toBeUndefined();
  expect((await page.request.post('/api/auth/refresh', { headers: { 'X-GMX-Auth': '1', Cookie: `gmx_rt=${oldRt}` } })).status()).toBe(401);
  await page.goto('/live/ax');
  await expect(page.locator('main')).toContainText('로그인이 필요합니다');
  await ctx.close();

  // phone: the same logout is in the left menu
  const phone = await browser.newContext({ ...devices['Pixel 7'] });
  const p = await phone.newPage();
  await as(p, 'sales');
  await p.goto('/live/ax');
  await p.getByTestId('mobile-more').click();
  await p.locator('[data-testid="mobile-drawer"] [data-testid="drawer-signout"]').click();
  await p.waitForURL('**/live/login');
  expect((await phone.cookies()).find((c) => c.name === 'gmx_rt')).toBeUndefined();
  await phone.close();
});

test('B-19 LIVE: an idle screen checks a change number instead of reloading everything; a save in one tab refreshes the other at once', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await as(a, 'owner');
  // (RT-K) tab B is opened from a bookmark: no company stored in this tab — the server resolves it (one membership)
  const b = await ctx.newPage();
  const seen: string[] = [];
  b.on('request', (r) => {
    const m = /\/api\/live\/(snapshot|revision)/.exec(r.url());
    if (m) seen.push(m[1]);
  });
  await a.goto('/live/ax/settings?tab=rules');
  await b.goto('/live/ax/settings?tab=rules');
  await expect(b.getByTestId('rules-save')).toBeVisible();
  await expect.poll(() => seen.filter((x) => x === 'snapshot').length).toBe(1);
  // (RT-K) a focus while the first load runs waits for it — never a second full download
  await b.waitForTimeout(300);
  expect(seen.filter((x) => x === 'snapshot').length).toBe(1);
  // nothing changed: the check (focus, timer) asks for the number only — no full reload
  await b.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => seen.filter((x) => x === 'revision').length).toBeGreaterThanOrEqual(1);
  await b.waitForTimeout(500);
  expect(seen.filter((x) => x === 'snapshot').length).toBe(1);
  // a save in tab A: tab B reloads right away (not after 30 seconds)
  const reload = b.waitForRequest((r) => r.url().includes('/api/live/snapshot'), { timeout: 5000 });
  await a.locator('#r-requestSlaHours').fill('30');
  await a.getByTestId('rules-save').click();
  await reload;
  // a change made elsewhere (another computer): the next check sees the new number and reloads
  const c = new pg.Client({ connectionString: LIVE_DB });
  await c.connect();
  await c.query("update app.tenants set revision = revision + 1 where slug = 'live-co'");
  await c.end();
  const reload2 = b.waitForRequest((r) => r.url().includes('/api/live/snapshot'), { timeout: 5000 });
  await b.evaluate(() => window.dispatchEvent(new Event('focus')));
  await reload2;
  await ctx.close();
});

test('B-21 ① LIVE: while the server recalculates a quote, the decision stays in place — dimmed and labelled as the previous numbers', async ({ browser }) => {
  const tokens = JSON.parse(readFileSync('test-results/live-e2e-tokens.json', 'utf8')) as Record<string, string>;
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  let n = 0;
  const call = async (who: string, type: string, payload: Record<string, unknown>) => {
    const r = await page.request.post('/api/live/command', { headers: { Authorization: `Bearer ${tokens[who]}` }, data: { tenant: 'live-co', commandId: `cmd_e2eq21${String(++n).padStart(6, '0')}`, type, payload } });
    expect(r.status(), await r.text()).toBe(200);
    return ((await r.json()) as { result: Record<string, string> }).result;
  };
  const products = await page.request.get('/api/live/snapshot?surface=ax&tenant=live-co', { headers: { Authorization: `Bearer ${tokens.owner}` } });
  const productId = Object.values(((await products.json()) as { ds: { products: Record<string, { id: string; code: string }> } }).ds.products).find((p) => p.code === 'LV-1')!.id;
  const { requestId } = await call('customer', 'request.submit', { type: 'quote', lines: [{ productId, qty: 500 }], message: '재계산 표시 확인' });
  const { quoteId } = await call('owner', 'quote.createFromRequest', { requestId });
  await as(page, 'owner');
  await page.goto(`/live/ax/quotes/${quoteId}`);
  await expect(page.getByTestId('quote-decision')).toBeVisible();
  await expect(page.getByTestId('quote-decision-recalculating')).toHaveCount(0);
  // hold the next analysis on the server side of the network for 2 s
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/api/live/analyze/quote', async (route) => {
    await held;
    await route.continue();
  });
  await page.locator('#qty-0').fill('800');
  // the decision does not vanish: it stays, dimmed, and says it is for the previous quantity
  await expect(page.getByTestId('quote-decision-recalculating')).toBeVisible();
  await expect(page.getByTestId('quote-decision')).toHaveAttribute('data-recalculating', 'true');
  await expect(page.getByTestId('quote-decision')).toHaveAttribute('aria-busy', 'true');
  release();
  await expect(page.getByTestId('quote-decision-recalculating')).toHaveCount(0);
  await expect(page.getByTestId('quote-decision')).not.toHaveAttribute('data-recalculating', 'true');
  await ctx.close();
});

test('B-09 LIVE: screen settings follow the person — chosen on one PC, applied on sign-in elsewhere; device view stays per device', async ({ browser }) => {
  // PC 1: the owner picks theme 3 and 간편하게 보기
  const one = await browser.newContext();
  const a = await one.newPage();
  await as(a, 'owner');
  await a.goto('/live/ax');
  await expect(a.locator('nav[aria-label="주요 메뉴"]')).toBeVisible();
  const saved = a.waitForResponse((r) => r.url().includes('/api/live/prefs') && r.request().method() === 'POST' && r.status() === 200);
  await a.getByTestId('open-settings').first().click();
  await a.getByTestId('ss-theme-t3').click();
  await saved;
  await expect(a.locator('html')).toHaveAttribute('data-theme', 't3');
  await one.close();
  // PC 2 (nothing stored in this browser): the same person signs in — the stored choice is applied
  const two = await browser.newContext();
  const b = await two.newPage();
  await as(b, 'owner');
  await b.goto('/live/ax');
  await expect(b.locator('html')).toHaveAttribute('data-theme', 't3');
  // device view is not carried over
  expect(await b.evaluate(() => JSON.parse(localStorage.getItem('gmx:prefs:v1') ?? '{}').deviceView ?? 'auto')).toBe('auto');
  // another person keeps their own (the sales member never chose t3)
  const three = await browser.newContext();
  const c = await three.newPage();
  await as(c, 'sales');
  await c.goto('/live/ax');
  await expect(c.locator('nav[aria-label="주요 메뉴"]')).toBeVisible();
  await c.waitForResponse((r) => r.url().includes('/api/live/prefs'), { timeout: 5000 }).catch(() => undefined);
  await expect(c.locator('html')).not.toHaveAttribute('data-theme', 't3');
  await two.close();
  await three.close();
});

test('(6회차 독립 검토) a member suspended while their screen is open loses the company data at the next check — not kept under a warning', async ({ page }) => {
  await as(page, 'sales');
  await page.goto('/live/ax/customers');
  await expect(page.locator('main')).toContainText('검증');
  await expect(page.getByTestId('recipe-hidden-notice')).toHaveCount(0);
  const c = new pg.Client({ connectionString: LIVE_DB });
  await c.connect();
  try {
    await c.query("update app.members set status = 'suspended' where member_id = 'm_sales'");
    await c.query("update app.tenants set revision = revision + 1 where slug = 'live-co'");
    // the regular check (focus here instead of waiting 30 s) sees the change and reloads → refused
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.locator('main')).toContainText('접근 권한이 없습니다');
    await expect(page.getByTestId('ax-header')).toHaveCount(0); // the whole workspace is gone, not just a banner
    await expect(page.getByText('최신 데이터를 불러오지 못했습니다')).toHaveCount(0);
  } finally {
    await c.query("update app.members set status = 'active' where member_id = 'm_sales'");
    await c.end();
  }
});

test('(B-23) LIVE roles without recipes (영업·구매): dashboard, products, planning, stock and today’s AX work from results the server computed — and the browser never receives a recipe', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const snaps: { ds: { formulations: Record<string, { lines: unknown[] }>; products: Record<string, { name: string }>; meta: { derived?: { products: Record<string, { producible: number | null; unitCost: number | null }>; reorder: unknown[] | null; schedule: unknown } | null } } }[] = [];
  page.on('response', async (r) => {
    if (/\/api\/live\/snapshot/.test(r.url()) && r.ok()) snaps.push(await r.json().catch(() => null));
  });
  const visit = async () => {
    for (const path of ['/live/ax', '/live/ax/products', '/live/ax/planning', '/live/ax/inventory', '/live/ax/coach', '/live/ax/requests', '/live/ax/costs', '/live/ax/costs?tab=sim', '/live/ax/evidence']) {
      await page.goto(path);
      await expect(page.locator('main h1')).toBeVisible();
      await expect(page.getByTestId('recipe-hidden-notice')).toHaveCount(0);
      await expect(page.getByText('이 화면을 표시하는 중 문제가 생겼습니다')).toHaveCount(0);
    }
  };
  await as(page, 'sales');
  await visit();
  // what reached the browser: no recipe lines anywhere, but the server's results are there
  const snap = snaps.filter(Boolean).at(-1)!;
  expect(Object.values(snap.ds.formulations).every((f) => f.lines.length === 0)).toBe(true);
  const derived = snap.ds.meta.derived!;
  expect(derived.schedule).toBeTruthy();
  expect(derived.reorder).toBeNull(); // 영업 is not given material demand
  const pid = Object.keys(snap.ds.products).find((id) => snap.ds.products[id].name === '검증 실란트')!;
  expect(typeof derived.products[pid].producible).toBe('number');
  expect(derived.products[pid].unitCost).toBeGreaterThan(0); // 영업 reads costs: the total only
  // the screens show the server's figures, and say plainly what is not calculated for this role (never a 0)
  await page.goto('/live/ax/products');
  await expect(page.getByText('지금 생산 가능').first()).toBeVisible();
  await expect(page.getByText('정가 마진').first()).toBeVisible();
  await page.goto('/live/ax/inventory?tab=reorder');
  await expect(page.getByTestId('reorder-hidden')).toBeVisible();
  // (review) the price-impact simulation needs ratios → says so; the rest of 원가·손익 keeps working
  await page.goto('/live/ax/costs?tab=sim');
  await expect(page.getByTestId('sim-hidden')).toBeVisible();
  // (re-review) 영업 has no material prices → no "actual" cost that counts materials as ₩0
  await page.goto('/live/ax/costs?tab=variance');
  await expect(page.getByTestId('variance-hidden')).toBeVisible();
  // producible quantity is rounded (one significant digit) so it cannot be divided back into grams per unit
  expect(String(derived.products[pid].producible).replace(/0+$/, '').length).toBeLessThanOrEqual(1);

  // the same member as 구매: material demand and reorder suggestions now come from the server
  const c = new pg.Client({ connectionString: LIVE_DB });
  await c.connect();
  try {
    await c.query("update app.members set role = 'purchasing' where member_id = 'm_sales'");
    await c.query("update app.tenants set revision = revision + 1 where slug = 'live-co'");
    snaps.length = 0;
    await visit();
    const s2 = snaps.filter(Boolean).at(-1)!;
    expect(Array.isArray(s2.ds.meta.derived!.reorder)).toBe(true);
    expect(Object.values(s2.ds.meta.derived!.products).every((x) => x.unitCost === null)).toBe(true); // 구매 does not read product costs
    expect(Object.values(s2.ds.formulations).every((f) => f.lines.length === 0)).toBe(true);
    await page.goto('/live/ax/inventory?tab=reorder');
    await expect(page.getByTestId('reorder-list')).toBeVisible();
    await expect(page.getByTestId('reorder-hidden')).toHaveCount(0);
  } finally {
    await c.query("update app.members set role = 'sales' where member_id = 'm_sales'");
    await c.query("update app.tenants set revision = revision + 1 where slug = 'live-co'");
    await c.end();
  }
  expect(errors).toEqual([]);
});
