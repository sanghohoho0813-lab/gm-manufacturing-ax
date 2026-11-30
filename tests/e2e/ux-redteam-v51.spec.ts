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

test('P0 (re-review): recommendation links open the real screen, never "/ax/ax/…" (dashboard, simple view, coach, AI panel)', async ({ page }) => {
  const notFound = /요청한 화면을 찾을 수 없습니다/;
  await freshStart(page);
  for (const t of ['sme', 'gm']) {
    await page.goto(`/${t}/ax`);
    await page.getByTestId('mission-0').click();
    await expect(page).not.toHaveURL(/\/ax\/ax\//);
    await expect(page.locator('main')).not.toContainText(notFound);
  }
  await page.goto('/sme/ax/coach');
  await page.getByRole('button', { name: /바로 이동/ }).first().click();
  await expect(page).not.toHaveURL(/\/ax\/ax\//);
  await expect(page.locator('main')).not.toContainText(notFound);
  await page.goto('/sme/ax/coach');
  await page.getByTestId('ai-coach').click();
  const panel = page.getByTestId('ai-panel-coach');
  await expect(panel.getByTestId('ai-headline')).toBeVisible();
  await panel.getByTestId('ai-briefing').getByRole('button').first().click();
  await expect(page).not.toHaveURL(/\/ax\/ax\//);
  await expect(page.locator('main')).not.toContainText(notFound);
  await simple(page);
  await page.goto('/sme/ax');
  await page.getByTestId('simple-mission-0').click();
  await expect(page).not.toHaveURL(/\/ax\/ax\//);
  await expect(page.locator('main')).not.toContainText(notFound);
});

test('P2 (re-review): the header clock is fully visible at 1024–1700px', async ({ browser }) => {
  for (const width of [1024, 1280, 1366, 1440, 1536, 1600]) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await ctx.newPage();
    await page.goto('/sme/ax');
    const clock = page.locator('[data-testid="ax-header"] [data-testid="header-clock"]');
    await expect(clock).toContainText(/\d{2}:\d{2}/);
    const ok = await clock.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const p = (el.parentElement as HTMLElement).getBoundingClientRect();
      const h = (el.closest('header') as HTMLElement).getBoundingClientRect();
      return r.width > 30 && r.right <= p.right + 1 && r.right <= h.right && el.scrollWidth <= Math.ceil(r.width) + 1;
    });
    expect(ok, `clock clipped at ${width}px`).toBe(true);
    const overflow = await page.evaluate(() => {
      const h = document.querySelector('header.sticky') as HTMLElement;
      return h.scrollWidth - h.clientWidth;
    });
    expect(overflow, `header overflows at ${width}px`).toBeLessThanOrEqual(1);
    await ctx.close();
  }
});

test('P2 (re-review): opening the work-order list from the simple summary scrolls to it on a phone; production keeps its work-order tile', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
  const page = await ctx.newPage();
  await freshStart(page);
  await simple(page);
  await page.goto('/sme/ax/planning');
  await page.getByTestId('simple-summary').getByRole('button', { name: /작업지시/ }).first().click();
  await expect(page.getByTestId('simple-more')).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 3000 }).toBeGreaterThan(100);
  await ctx.close();
  const p2 = await browser.newPage();
  await freshStart(p2);
  await simple(p2);
  await p2.goto('/sme/ax');
  await setRole(p2, 'sme_u_prod');
  await expect(p2.getByTestId('simple-summary')).toContainText('진행 중 작업지시');
  await expect(p2.getByTestId('simple-summary')).not.toContainText('긴급 발주 필요 원재료');
  await p2.close();
});
