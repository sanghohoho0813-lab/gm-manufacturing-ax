import { expect, test } from '@playwright/test';
import { freshStart, noHorizontalOverflow, noStuckOverlay, setRole, watchErrors } from './helpers';

test('landing → both company types → back to selection', async ({ page }) => {
  await freshStart(page);
  await page.goto('/');
  await expect(page.getByTestId('type-card-gm')).toContainText('TYPE A');
  await expect(page.getByTestId('type-card-sme')).toContainText('TYPE B');
  await page.getByTestId('enter-ax-gm').click();
  await expect(page.getByRole('heading', { name: /R&D·생산 통합 대시보드/ })).toBeVisible();
  await page.getByTestId('to-select').click();
  await page.getByTestId('enter-portal-sme').click();
  await expect(page.getByTestId('hero-primary')).toBeVisible();
  await page.getByTestId('portal-to-select').click();
  await expect(page.getByTestId('type-card-sme')).toBeVisible();
});

test('demo data of the two company types is isolated (reset one, the other keeps its changes)', async ({ page }) => {
  await freshStart(page);
  // change TYPE B: confirm the placed? use settings rule change via command
  await page.goto('/sme/ax/settings?tab=rules');
  await page.locator('#r-requestSlaHours').fill('12');
  await page.getByTestId('rules-save').click();
  await expect(page.getByText('운영 기준을 저장했습니다').first()).toBeVisible();
  // reset TYPE A
  await page.goto('/gm/ax/guide?tab=reset');
  await page.getByTestId('demo-reset').click();
  await page.getByTestId('demo-reset-confirm').click();
  // TYPE B kept its change
  await page.goto('/sme/ax/settings?tab=rules');
  await expect(page.locator('#r-requestSlaHours')).toHaveValue('12');
  const keys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('gmx:demo')));
  expect(keys.sort()).toEqual(['gmx:demo:v1:demo-gm', 'gmx:demo:v1:demo-sme']);
});

test('device view: PC+Mobile renders the same route in a real 390px frame and syncs routes', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax');
  await page.getByTestId('device-switch-dual').click();
  await expect(page.getByTestId('dual-view')).toBeVisible();
  const frame = page.frameLocator('[data-testid="device-frame"]');
  await expect(frame.getByRole('heading', { name: '대표 운영 대시보드' })).toBeVisible();
  // frame width is a real 390px viewport; inside it there is no preview stage, no host bar and no nested frame
  // (v5.2: its settings may REQUEST a change from the host — tested in v52-device.spec.ts)
  const inner = await page.locator('[data-testid="device-frame"]').evaluate((el: HTMLIFrameElement) => el.contentWindow!.innerWidth);
  expect(inner).toBe(390);
  await expect(frame.getByTestId('device-switch')).toBeHidden();
  await expect(frame.getByTestId('device-host-bar')).toHaveCount(0);
  await expect(frame.locator('iframe')).toHaveCount(0);
  // PC navigation → frame follows
  await page.getByTestId('nav-inventory').click();
  await expect(frame.getByRole('heading', { name: '원재료·재고' })).toBeVisible();
  // mobile mode keeps working and persists after reload
  // the host bar keeps every option in every preview (v5.2 DeviceControlHost)
  await page.getByTestId('host-device-switch-mobile').click();
  await page.reload();
  await expect(page.getByTestId('mobile-stage')).toBeVisible();
  await expect(page.getByTestId('device-exit')).toBeVisible();
  await page.getByTestId('host-device-switch-pc').click();
  await expect(page.getByTestId('dual-view')).toHaveCount(0);
});

test('roles change what is visible (UI) — production does not see cost', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax');
  await expect(page.getByTestId('kpi-copq')).toBeVisible();
  await setRole(page, 'sme_u_prod');
  await expect(page.getByTestId('kpi-copq')).toHaveCount(0);
  await expect(page.getByTestId('kpi-revenue')).toHaveCount(0);
  await expect(page.getByTestId('nav-costs')).toHaveCount(0);
});

test('3rd red team P1-2: sales sees defect counts but no quality-loss amount (it could not be computed correctly for that role)', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax');
  await setRole(page, 'sme_u_sales');
  await expect(page.getByTestId('kpi-copq')).toHaveCount(0);
  await page.goto('/sme/ax/quality');
  await page.getByRole('tab', { name: '불량·편차 분석' }).click();
  await expect(page.getByTestId('copq-no-amount')).toBeVisible();
});

test('7 themes switch and leave no stuck overlay; font scale applies', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/settings');
  for (const t of ['t1', 't2', 't3', 't4', 't5', 't6', 't7']) {
    await page.getByTestId(`theme-${t}`).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', t);
  }
  await page.getByTestId('font-scale').getByRole('tab', { name: '크게' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-font', 'lg');
  await noStuckOverlay(page);
});

test('mobile 390px: dashboard and portal fit, drawer opens/closes cleanly', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await freshStart(page);
  await page.goto('/sme/ax');
  await noHorizontalOverflow(page);
  await page.getByTestId('mobile-more').click();
  await expect(page.getByTestId('mobile-drawer')).toBeVisible();
  await page.keyboard.press('Escape');
  await noStuckOverlay(page);
  await page.goto('/sme/portal');
  await noHorizontalOverflow(page);
  await page.getByTestId('portal-menu').click();
  await expect(page.getByTestId('portal-drawer')).toBeVisible();
  await page.getByLabel('닫기').click();
  await noStuckOverlay(page);
  await ctx.close();
});

test('guided tour runs on the real screen and cleans up', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax');
  await page.getByTestId('start-tour').click();
  await expect(page.getByRole('dialog', { name: '가이드 투어' })).toBeVisible();
  for (let i = 0; i < 3; i++) await page.getByTestId('tour-next').click();
  await page.getByTestId('tour-done').click();
  await expect(page.getByTestId('tour')).toHaveCount(0);
  await page.getByTestId('nav-coach').click();
  await expect(page.getByRole('heading', { name: '오늘의 AX' })).toBeVisible();
});

test('consultant demo course walks real routes', async ({ page }) => {
  await freshStart(page);
  await page.goto('/');
  await page.getByTestId('course-sme').click();
  await expect(page.getByTestId('course-runner')).toBeVisible();
  // B-10: step 1 presses the real AI button of the dashboard (rule engine — the note says so)
  await expect(page.getByTestId('course-try-note')).toContainText('외부 AI 호출 없음');
  await page.getByTestId('course-try').click();
  await expect(page.getByTestId('ai-headline')).toBeVisible();
  await page.keyboard.press('Escape');
  for (let i = 0; i < 4; i++) await page.getByTestId('course-next').click();
  // step 5 (production plan): switch to 간편하게 보기 — the decision summary appears on the same screen
  await expect(page).toHaveURL(/\/ax\/planning/);
  await expect(page.getByTestId('simple-summary')).toHaveCount(0);
  await page.getByTestId('course-try').click();
  await expect(page.getByTestId('simple-summary')).toBeVisible();
  await expect(page.getByTestId('course-try')).toHaveText(/기본 보기로 되돌리기/);
  await page.getByTestId('course-next').click();
  await page.getByTestId('course-next').click();
  await expect(page).toHaveURL(/guide\?tab=roi/);
  await expect(page.getByTestId('roi-total')).toBeVisible();
  // ending the course puts the view back as the presenter had it
  await page.getByTestId('course-done').click();
  await expect(page.getByTestId('course-runner')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gmx:prefs:v1') ?? '{}').view)).toBe('standard');
});

test('B-10: the GM course offers 간편하게 보기 on the dashboard and the quality AI; a role without the button gets a clear note', async ({ page }) => {
  await freshStart(page);
  await page.goto('/');
  await page.getByTestId('course-gm').click();
  await expect(page.getByTestId('course-runner')).toBeVisible();
  await page.getByTestId('course-try').click();
  await expect(page.getByTestId('simple-summary').first()).toBeVisible();
  for (let i = 0; i < 5; i++) await page.getByTestId('course-next').click();
  await expect(page).toHaveURL(/\/gm\/ax\/quality/);
  await page.getByTestId('course-try').click();
  await expect(page.getByTestId('ai-headline')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByTestId('course-exit').click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gmx:prefs:v1') ?? '{}').view)).toBe('standard');
});

test('@walk every AX and portal route renders without errors, 404 or overflow', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  const ax = ['', 'coach', 'requests', 'requests?tab=quotes', 'requests?tab=orders', 'planning', 'planning?tab=workorders', 'inventory', 'inventory?tab=reorder', 'inventory?tab=purchase', 'inventory?tab=aged', 'products', 'quality', 'costs', 'customers', 'evidence', 'guide', 'guide?tab=roi', 'guide?tab=principles', 'guide?tab=loop', 'why', 'settings', 'settings?tab=roles', 'settings?tab=process', 'settings?tab=audit'];
  const axA = ['rnd', 'rnd/gm_prj_02', 'formulation', 'experiments'];
  const portal = ['', 'products', 'request/quote', 'request/sample', 'request/inquiry', 'my', 'my?tab=orders', 'documents'];
  for (const [slug, extra] of [['sme', [] as string[]], ['gm', axA]] as const) {
    for (const r of [...ax, ...extra]) {
      await page.goto(`/${slug}/ax${r ? `/${r}` : ''}`);
      await expect(page.locator('main h1').first()).toBeVisible();
      await expect(page.getByText('요청한 화면을 찾을 수 없습니다')).toHaveCount(0);
      await noHorizontalOverflow(page);
    }
    for (const r of [...portal, ...(slug === 'gm' ? ['finder', 'request/development'] : [])]) {
      await page.goto(`/${slug}/portal${r ? `/${r}` : ''}`);
      await expect(page.getByText('요청한 화면을 찾을 수 없습니다')).toHaveCount(0);
      await noHorizontalOverflow(page);
    }
  }
  // TYPE B must not expose R&D modules
  await page.goto('/sme/ax/rnd');
  await expect(page.getByText('이 기업 유형에서는 제공하지 않는 기능입니다')).toBeVisible();
  // detail routes reached by clicking (not only direct URLs)
  await page.goto('/sme/ax/requests?tab=orders');
  await page.getByTestId('orders-table').locator('tbody tr').first().click();
  await expect(page).toHaveURL(/\/orders\//);
  await setRole(page, 'sme_u_owner');
  expect(errors, errors.join('\n')).toEqual([]);
});

test('@walk every staff role can open the main screens without crashing', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  const roles: Record<string, string[]> = {
    sme: ['sme_u_owner', 'sme_u_mgr', 'sme_u_sales', 'sme_u_prod', 'sme_u_qc', 'sme_u_pur'],
    gm: ['gm_u_owner', 'gm_u_lab', 'gm_u_res', 'gm_u_mgr', 'gm_u_prod', 'gm_u_qc', 'gm_u_sales', 'gm_u_pur'],
  };
  for (const [slug, ids] of Object.entries(roles)) {
    await page.goto(`/${slug}/ax`);
    for (const id of ids) {
      await setRole(page, id);
      for (const r of ['', 'coach', 'planning', 'inventory', 'quality', 'evidence']) {
        await page.goto(`/${slug}/ax${r ? `/${r}` : ''}`);
        await expect(page.locator('main h1').first()).toBeVisible();
        await expect(page.getByText('이 화면을 표시하는 중 문제가 생겼습니다')).toHaveCount(0);
      }
    }
  }
  expect(errors, errors.join('\n')).toEqual([]);
});

test('B-21 ②: a list search with no match says the search word is the reason (not the range) and clears it', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/requests?scope=all');
  const table = page.getByTestId('requests-table');
  const rows = await table.locator('tbody tr').count();
  expect(rows).toBeGreaterThan(0);
  await table.getByLabel('목록 검색').fill('없는검색어123');
  await expect(page.getByTestId('requests-table-empty-search')).toContainText(`${rows}건 안에서 찾았습니다`);
  await page.getByTestId('requests-table-clear-search').click();
  await expect(table.locator('tbody tr')).toHaveCount(rows);
});

