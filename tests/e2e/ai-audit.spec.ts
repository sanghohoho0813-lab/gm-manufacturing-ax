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
  // simulate a member who ran the quote analysis 14 times in 7 minutes (as the server would record it)
  await page.evaluate(() => {
    const now = Date.now();
    const calls = Array.from({ length: 14 }, (_, i) => ({ id: `aic_t${i}`, at: new Date(now - (14 - i) * 30_000).toISOString(), memberId: 'sme_u_sales', memberName: '시연 영업', role: 'sales', kind: 'quote_analysis', productIds: ['sme_pr100'], qtyBuckets: [i % 2 ? '100~999' : '1천~1만 미만'], outcome: 'ok' }));
    const key = 'gmx:aiaudit:v1:demo-sme';
    localStorage.setItem(key, JSON.stringify([...JSON.parse(localStorage.getItem(key) ?? '[]'), ...calls]));
  });
  await page.reload();
  await expect(page.getByTestId('ai-burst')).toBeVisible();
  await expect(page.getByTestId('ai-calls')).toContainText('14회 / 10분 이내');
  await expect(page.getByTestId('ai-calls')).toContainText('견적 원가·납기 분석');
  // sales may open the AI tab (what each button does) but not the call log
  await setRole(page, 'sme_u_sales');
  await page.goto('/sme/ax/settings?tab=ai');
  await expect(page.getByTestId('ai-spots')).toBeVisible();
  await expect(page.getByTestId('ai-calls')).toHaveCount(0);
  expect(errors).toEqual([]);
});
