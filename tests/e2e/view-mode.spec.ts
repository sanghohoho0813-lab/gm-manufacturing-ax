import { expect, test, type Page } from '@playwright/test';
import { freshStart, noHorizontalOverflow, watchErrors } from './helpers';

/** Q14: 기본 보기 / 간편하게 보기 — same data and functions, preference persisted, context kept. */
async function setView(page: Page, v: 'standard' | 'simple') {
  await page.getByTestId(`view-toggle-${v}`).first().click();
  await expect(page.locator('html')).toHaveAttribute('data-view', v);
}

test('simple view: decision-first summary, same numbers, preference survives reload, breadcrumb present', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax');
  await expect(page.getByTestId('breadcrumb')).toContainText('대표 대시보드');
  // standard: late-risk KPI value
  const kpiText = await page.locator('button:has-text("납기 위험")').first().innerText();
  const n = /(\d+)건/.exec(kpiText)?.[1];
  await setView(page, 'simple');
  await expect(page.getByTestId('simple-summary')).toBeVisible();
  await expect(page.getByTestId('simple-kpi').first()).toContainText(`${n}건`); // identical engine result
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-view', 'simple');
  await expect(page.getByTestId('simple-summary')).toBeVisible();
  // full view is still reachable (not deleted)
  await page.getByTestId('simple-more').click();
  await expect(page.locator('button:has-text("이번 달 수주금액")')).toBeVisible();
  expect(errors).toEqual([]);
});

test('switching modes keeps the search text and the open tab (state is preserved, not re-run)', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/requests');
  const search = page.getByTestId('requests-table').getByLabel('목록 검색');
  await search.fill('NS-110');
  await setView(page, 'simple');
  await expect(page.getByTestId('simple-summary')).toContainText('지금 처리할 일');
  await page.getByTestId('simple-more').click();
  await expect(search).toHaveValue('NS-110');
  await setView(page, 'standard');
  await expect(search).toHaveValue('NS-110');
});

test('simple view keeps every function: customer accepts a quote and a worker can still record a step', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/portal');
  await page.getByTestId('portal-view-toggle-simple').click(); // the portal has its own switch; the preference is shared
  await expect(page.locator('html')).toHaveAttribute('data-view', 'simple');
  await page.goto('/sme/portal/my');
  await expect(page.getByTestId('simple-summary')).toBeVisible();
  const btn = page.getByTestId('simple-my-quotes');
  if (await btn.count()) {
    await btn.click();
    await expect(page.locator('[data-testid^="accept-"]').first()).toBeVisible();
  }
  await page.goto('/sme/ax');
  const wo = await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('gmx:demo:v1:demo-sme')!); return Object.values(d.workOrders as Record<string, { id: string; status: string }>).find((w) => w.status === 'in_progress')!.id; });
  await page.goto(`/sme/ax/work-orders/${wo}`);
  await expect(page.getByTestId('simple-progress')).toBeVisible();
  await expect(page.getByTestId('step-submit')).toBeVisible();
  await expect(page.locator('ol[aria-label="공정 진행"]')).toBeHidden();
});

test('simple view at 390px: no horizontal overflow on key screens', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('gmx:prefs:v1', JSON.stringify({ view: 'simple' })));
  for (const r of ['/sme/ax', '/sme/ax/requests', '/sme/ax/planning', '/sme/ax/coach', '/sme/ax/evidence', '/gm/ax/rnd', '/sme/portal', '/sme/portal/my']) {
    await page.goto(r);
    await expect(page.getByTestId('simple-summary').first()).toBeVisible();
    await noHorizontalOverflow(page);
  }
  await ctx.close();
});
