import { expect, test, type Page } from '@playwright/test';
import { freshStart, noStuckOverlay, watchErrors } from './helpers';

/** Reads the browser's demo data (DEMO keeps it in localStorage) to pick real record ids. */
async function demoData(page: Page, tenant: 'demo-sme' | 'demo-gm') {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}'), `gmx:demo:v1:${tenant}`) as Promise<{ quotes: Record<string, { id: string; status: string }>; requests: Record<string, { id: string; status: string; lines: unknown[] }> }>;
}

async function openAi(page: Page, spot: string) {
  await page.getByTestId(`ai-${spot}`).click();
  const panel = page.getByTestId(`ai-panel-${spot}`);
  await expect(panel.getByTestId('ai-headline')).toBeVisible();
  await expect(panel).toContainText('현재: 규칙 기반 엔진');
  return panel;
}

test('AI buttons: dashboard, coach, planning, quality, inventory build briefings from real data', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax');
  for (const [route, spot] of [['/sme/ax', 'dashboard'], ['/sme/ax/coach', 'coach'], ['/sme/ax/planning', 'planning'], ['/sme/ax/quality', 'quality'], ['/sme/ax/inventory', 'inventory']] as const) {
    await page.goto(route);
    const panel = await openAi(page, spot);
    await expect(panel.getByTestId('ai-briefing')).toContainText('근거');
    await page.keyboard.press('Escape');
    await noStuckOverlay(page);
  }
  // KPI boxes have no one-sided colour bar
  await page.goto('/sme/ax');
  expect(await page.locator('main [class*="before:w-1"]').count()).toBe(0);
  expect(errors).toEqual([]);
});

test('AI quote comment inserts a customer note draft; AI reply draft fills the answer box', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax');
  const ds = await demoData(page, 'demo-sme');
  const draft = Object.values(ds.quotes).find((q) => q.status === 'draft')!;
  await page.goto(`/sme/ax/quotes/${draft.id}`);
  const panel = await openAi(page, 'quote');
  await expect(panel.getByTestId('ai-draft')).toContainText('VAT 별도');
  await panel.getByTestId('ai-insert').click();
  await expect(page.getByTestId('quote-customer-note')).toHaveValue(/견적/);
  const req = Object.values(ds.requests).find((r) => r.status === 'submitted' && r.lines.length > 0)!;
  await page.goto(`/sme/ax/requests/${req.id}`);
  const rp = await openAi(page, 'reply');
  await rp.getByTestId('ai-insert').click();
  await expect(page.getByRole('dialog')).toContainText('고객에게 회신');
  await expect(page.getByRole('dialog').locator('textarea')).toHaveValue(/감사합니다/);
});

test('TYPE A: AI test-priority on the formulation engine never shows predictions', async ({ page }) => {
  await freshStart(page);
  await page.goto('/gm/ax/formulation');
  const panel = await openAi(page, 'formulation');
  await expect(panel).toContainText('예측하지 않습니다');
});

test('portal images: product photos, hero banner and quick-action images load', async ({ page }) => {
  await freshStart(page);
  for (const slug of ['sme', 'gm']) {
    await page.goto(`/${slug}/portal/products`);
    const imgs = page.locator(`main img[src*="/assets/${slug}/products/"]`);
    await expect(imgs.first()).toBeVisible();
    await expect.poll(() => imgs.count()).toBeGreaterThanOrEqual(7);
    await page.goto(`/${slug}/portal`);
    const all = page.locator(`img[src*="/assets/${slug}/portal/"]`);
    await expect(all).toHaveCount(7); // banner + 6 quick actions
    const broken = await all.evaluateAll((els) => els.filter((e) => !(e as HTMLImageElement).complete || (e as HTMLImageElement).naturalWidth === 0).length);
    // lazy images below the fold may not be loaded yet — scroll and re-check
    if (broken) {
      await page.mouse.wheel(0, 2000);
      await page.waitForTimeout(500);
    }
    expect(await all.evaluateAll((els) => els.filter((e) => (e as HTMLImageElement).naturalWidth === 0).length)).toBe(0);
  }
});
