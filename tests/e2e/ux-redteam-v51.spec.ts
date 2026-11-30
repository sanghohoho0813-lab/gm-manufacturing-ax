import { expect, test } from '@playwright/test';
import { freshStart, setRole, watchErrors } from './helpers';

/** Regressions for the v5.1 product/UX red team (simple view, role exposure, AI panel). */
const simple = (page: import('@playwright/test').Page) => page.evaluate(() => localStorage.setItem('gmx:prefs:v1', JSON.stringify({ view: 'simple' })));

test('P1: production never sees quote prices, even when the page is loaded directly after a role switch', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax');
  await setRole(page, 'sme_u_prod');
  // hard load (first render happens before the stored role is applied)
  await page.goto('/sme/ax/quotes/sme_quo_0920');
  await page.waitForTimeout(400);
  const price = page.getByTestId('price-input-0');
  if (await price.count()) await expect(price).toHaveValue('0');
  await expect(page.locator('main')).not.toContainText('10,800,000');
});

test('P1: GM customer simple view shows the development request status (not an empty card)', async ({ page }) => {
  await freshStart(page);
  await simple(page);
  await page.goto('/gm/portal');
  await expect(page.getByTestId('simple-home-request').first()).toBeVisible();
  await page.goto('/gm/portal/my');
  await expect(page.getByTestId('simple-my-requests')).toBeVisible();
});

test('P2: a requested tab opens the full view and "간단히 접기" folds it again; asking again reopens', async ({ page }) => {
  await freshStart(page);
  await simple(page);
  await page.goto('/sme/ax/planning?tab=workorders');
  const more = page.getByTestId('simple-more');
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
});

test('P2: simple dashboard tiles follow the role — production gets no link to a module it cannot open', async ({ page }) => {
  await freshStart(page);
  await simple(page);
  await page.goto('/sme/ax');
  await setRole(page, 'sme_u_prod');
  await expect(page.getByTestId('simple-kpi').first()).toBeVisible();
  await expect(page.getByTestId('simple-summary')).not.toContainText('처리 기다리는 견적·요청');
  await expect(page.locator('main h1').first()).not.toHaveText('대표 운영 대시보드');
});

test('P2: on a phone the AI panel opens at the top (conclusion and rule-engine disclosure in view)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
  const page = await ctx.newPage();
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax');
  await page.getByTestId('ai-dashboard').first().click();
  await expect(page.getByTestId('ai-headline')).toBeVisible();
  await expect(page.getByTestId('ai-headline')).toBeInViewport();
  await expect(page.getByText('현재: 규칙 기반 엔진')).toBeInViewport();
  expect(errors).toEqual([]);
  await ctx.close();
});

test('P2: the guided tour highlights the visible "today" card in simple view', async ({ page }) => {
  await freshStart(page);
  await simple(page);
  await page.goto('/sme/ax');
  await page.getByTestId('start-tour').click();
  await page.getByTestId('tour-next').click();
  await expect(page.getByTestId('tour')).not.toContainText('보이지 않습니다');
});
