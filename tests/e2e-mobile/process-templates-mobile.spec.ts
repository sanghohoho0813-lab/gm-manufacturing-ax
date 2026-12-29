import { expect, test } from '@playwright/test';
import { freshStart, noHorizontalOverflow, watchErrors } from '../e2e/helpers';

test('B-12 on a phone: left menu → 설정 → 공정 설정 shows the same templates (44px, no sideways page scroll)', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.evaluate(() => localStorage.setItem('gmx:session:v1:sme:ax', 'sme_u_owner'));
  await page.goto('/sme/ax');
  await page.getByTestId('mobile-menu').click();
  await page.locator('[data-testid="mobile-drawer"] [data-nav-item="settings"]').click();
  await page.getByRole('tab', { name: '공정 설정' }).click();
  const t = page.getByTestId('process-template-machining');
  await expect(t).toBeVisible();
  expect((await t.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await t.click();
  await expect(page.getByTestId('process-template-picked')).toContainText('기계 가공');
  await noHorizontalOverflow(page);
  expect(errors).toEqual([]);
});
