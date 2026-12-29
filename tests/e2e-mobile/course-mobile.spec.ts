import { expect, test } from '@playwright/test';
import { freshStart, noHorizontalOverflow, watchErrors } from '../e2e/helpers';

test('B-10 on a phone: the folded course card still offers the hands-on step (44px) and it presses the real AI button', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/');
  await page.getByTestId('course-sme').click();
  await expect(page.getByTestId('course-runner')).toBeVisible();
  const tryBtn = page.getByTestId('course-try');
  await expect(tryBtn).toBeVisible(); // the card starts folded on phones — the action stays
  expect((await tryBtn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await tryBtn.click();
  await expect(page.getByTestId('ai-headline')).toBeVisible();
  await noHorizontalOverflow(page);
  expect(errors).toEqual([]);
});
