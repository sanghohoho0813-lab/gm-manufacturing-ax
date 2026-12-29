import { expect, test } from '@playwright/test';
import { freshStart, setRole, watchErrors } from './helpers';

/**
 * B-16 AI call audit on the real screens (DEMO adapter = same rule as the server):
 * running an AI button or the quote analysis leaves a record; many calls by one member in a short
 * window show a warning to the owner; roles without audit permission do not see the log.
 */
test('B-16: AI and quote-analysis calls are recorded; a burst is flagged for the owner; sales does not see the log', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax');
  await page.getByTestId('ai-dashboard').first().click();
  await expect(page.getByTestId('ai-headline')).toBeVisible(); // the result is in → the call is recorded
  await expect(page.getByText(/호출은 누가·언제·어떤 기능으로 실행했는지 기록/).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/sme/ax/settings?tab=ai');
  const log = page.getByTestId('ai-calls');
  await expect(log).toBeVisible();
  await expect(log).toContainText('AI 경영 브리핑');
  await expect(page.getByTestId('ai-burst-none')).toBeVisible();
  // simulate a member who tried 8 different quantity ranges of one product in 4 minutes (as the server would record it)
  await page.evaluate(() => {
    const now = Date.now();
    const ranges = ['1', '2~4', '5~9', '10~19', '20~49', '50~99', '100~199', '200~499'];
    const calls = ranges.map((q, i) => ({ id: `aic_t${i}`, at: new Date(now - (8 - i) * 30_000).toISOString(), memberId: 'sme_u_sales', memberName: '시연 영업', role: 'sales', kind: 'quote_analysis', productIds: ['sme_pr100'], qtyBuckets: [q], outcome: 'ok' }));
    const key = 'gmx:aiaudit:v1:demo-sme';
    localStorage.setItem(key, JSON.stringify([...JSON.parse(localStorage.getItem(key) ?? '[]'), ...calls]));
  });
  await page.reload();
  await expect(page.getByTestId('ai-burst')).toBeVisible();
  await expect(page.getByTestId('ai-calls')).toContainText('10분 안에 한 제품의 수량 범위 8가지를 조회');
  await expect(page.getByTestId('ai-calls')).toContainText('견적 원가·납기 분석');
  // the owner also sees it on the dashboard (both views), with a way into the log
  await page.goto('/sme/ax');
  await expect(page.getByTestId('dashboard-ai-burst')).toContainText('시연 영업');
  await page.getByTestId('dashboard-ai-burst-open').click();
  await expect(page).toHaveURL(/settings\?tab=ai/);
  await expect(page.getByTestId('ai-burst')).toBeVisible();
  // sales may open the AI tab (what each button does) but not the call log
  await setRole(page, 'sme_u_sales');
  await page.goto('/sme/ax/settings?tab=ai');
  await expect(page.getByTestId('ai-spots')).toBeVisible();
  await expect(page.getByTestId('ai-calls')).toHaveCount(0);
  await page.goto('/sme/ax');
  await expect(page.getByTestId('dashboard-ai-burst')).toHaveCount(0); // sales does not see who was flagged
  expect(errors).toEqual([]);
});

test('B-16: a long call log shows 50 rows at a time with "더 보기" (PC table)', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax');
  await page.waitForFunction(() => !!localStorage.getItem('gmx:demo:v1:demo-sme'));
  await page.evaluate(() => {
    const now = Date.now();
    // 120 ordinary briefings spread over 5 days: no burst, just a long log
    const calls = Array.from({ length: 120 }, (_, i) => ({ id: `aic_l${i}`, at: new Date(now - (120 - i) * 3_600_000).toISOString(), memberId: 'sme_u_mgr', memberName: '시연 관리', role: 'manager', kind: 'dashboard', productIds: [], qtyBuckets: [], outcome: 'ok' }));
    localStorage.setItem('gmx:aiaudit:v1:demo-sme', JSON.stringify(calls));
  });
  await page.goto('/sme/ax/settings?tab=ai');
  const table = page.getByTestId('ai-calls-table');
  await expect(table.locator('tbody tr')).toHaveCount(50);
  await page.getByTestId('ai-calls-table-more').click();
  await expect(table.locator('tbody tr')).toHaveCount(100);
  await page.getByTestId('ai-calls-table-more').click();
  await expect(table.locator('tbody tr')).toHaveCount(120);
  await expect(page.getByTestId('ai-calls-table-more')).toHaveCount(0);
  expect(errors).toEqual([]);
});
