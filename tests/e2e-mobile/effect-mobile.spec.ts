import { expect, test, type Page } from '@playwright/test';
import { freshStart, noHorizontalOverflow, watchErrors } from '../e2e/helpers';

async function asRole(page: Page, slug: 'sme' | 'gm', surface: 'ax' | 'portal', memberId: string) {
  await page.evaluate(([s, f, m]) => localStorage.setItem(`gmx:session:v1:${s}:${f}`, m), [slug, surface, memberId] as const);
}

test('B-06 on a phone: left menu → 오늘의 AX shows the same effect check (one column, no sideways scroll)', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await asRole(page, 'sme', 'ax', 'sme_u_owner');
  await page.goto('/sme/ax');
  await page.getByTestId('mobile-menu').click();
  await page.locator('[data-testid="mobile-drawer"] [data-nav-item="coach"]').click();
  await expect(page.getByTestId('effect-list')).toBeVisible();
  await expect(page.getByTestId('effect-reorder-14')).toContainText('→');
  await expect(page.getByTestId('effect-demo-note')).toBeVisible();
  await noHorizontalOverflow(page);
  expect(errors).toEqual([]);
});
