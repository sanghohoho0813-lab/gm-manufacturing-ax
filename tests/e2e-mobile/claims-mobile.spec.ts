import { expect, test, type Page } from '@playwright/test';
import { freshStart, noHorizontalOverflow, watchErrors } from '../e2e/helpers';

/**
 * B-03 quality claims on a phone (Pixel 7 context): the customer reports from the order's delivery card, the
 * quality member reaches the claims tab from the left menu and runs the same sheet — same functions as PC
 * (v5.2 parity), 44px touch targets, no sideways scrolling.
 */
async function asRole(page: Page, slug: 'sme' | 'gm', surface: 'ax' | 'portal', memberId: string) {
  await page.evaluate(([s, f, m]) => localStorage.setItem(`gmx:session:v1:${s}:${f}`, m), [slug, surface, memberId] as const);
}

async function minTouch(page: Page, testIds: string[]) {
  for (const id of testIds) {
    const b = (await page.getByTestId(id).first().boundingBox())!;
    expect(b.height, `${id} touch height`).toBeGreaterThanOrEqual(43.5);
  }
}

test('B-03 on a phone: portal claim report and the AX claims tab (left menu → 품질 → 고객 클레임) work like PC', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await asRole(page, 'sme', 'portal', 'sme_cu_c04');
  await page.goto('/sme/portal/my?tab=claims');
  await expect(page.getByTestId('portal-claims')).toContainText('접수됨');
  await noHorizontalOverflow(page);
  await page.getByTestId('portal-claims').getByRole('link').first().click();
  await page.locator('[data-testid^="claim-report-SH-"]').first().click();
  await expect(page.getByTestId('claim-report-sheet')).toBeVisible();
  await minTouch(page, ['claim-line-0', 'claim-reason-cure', 'claim-report-save']);
  await page.getByTestId('claim-qty').fill('3');
  await page.getByTestId('claim-reason-appearance').click();
  await page.getByTestId('claim-desc').fill('표면에 기포가 보입니다 (모바일 접수)');
  await page.getByTestId('claim-report-save').click();
  await expect(page.getByTestId('claim-report-sheet')).toHaveCount(0);
  await expect(page.getByTestId('portal-claims')).toContainText('모바일 접수');
  await noHorizontalOverflow(page);

  // AX quality member: left menu → quality → claims tab
  await asRole(page, 'sme', 'ax', 'sme_u_qc');
  await page.goto('/sme/ax');
  await page.getByTestId('mobile-menu').click();
  await page.locator('[data-testid="mobile-drawer"] [data-nav-item="quality"]').click();
  await page.getByRole('tab', { name: /고객 클레임/ }).click();
  await expect(page.getByTestId('claims-panel')).toBeVisible();
  await noHorizontalOverflow(page);
  await page.locator('[data-testid^="claim-CLM-"]').filter({ hasText: '모바일 접수' }).click();
  const cs = page.getByTestId('claim-sheet');
  await expect(cs.getByTestId('claim-trace')).toBeVisible();
  await minTouch(page, ['claim-hold-label', 'claim-start']); // the whole label row toggles the checkbox
  await page.getByTestId('claim-start').click();
  await expect(cs).toContainText('출하 보류 중');
  await expect(page.getByTestId('claim-close-form')).toBeVisible();
  // D-77: 1 of 3 returned → closing asks to confirm the other 2 are not coming back (whole row is the target)
  await page.getByTestId('claim-return-qty').fill('1');
  await page.getByTestId('claim-return-save').click();
  await expect(cs).toContainText('반품 입고 1개');
  await expect(page.getByTestId('claim-unreturned')).toContainText('2개');
  await minTouch(page, ['claim-unreturned']);
  await noHorizontalOverflow(page);
  expect(errors).toEqual([]);
});
