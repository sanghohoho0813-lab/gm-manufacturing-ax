import { expect, test } from '@playwright/test';
import { expectToast, freshStart, setCustomer, setRole, watchErrors } from './helpers';

/**
 * B-03 quality claims (TYPE B): the customer reports a problem with a delivered LOT in the portal; quality
 * investigates with the LOT trace, holds the rest of the LOT, receives the return, decides (restock only when no
 * product defect), and sends a free replacement; the customer sees the answer — never the internal finding.
 */
test('B-03 claims: portal report → AX investigation (trace, hold, return) → close with replacement → portal answer', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  // the seeded open claim of this customer is listed
  await page.goto('/sme/portal/my?tab=claims');
  await setCustomer(page, 'sme_cu_c04');
  const list = page.getByTestId('portal-claims');
  await expect(list).toContainText('접수됨');
  await expect(list).toContainText('경화가 안 되거나 늦음');
  // open its order and report another problem on the same delivery
  await list.getByRole('link').first().click();
  await page.locator('[data-testid^="claim-report-SH-"]').first().click();
  const sheet = page.getByTestId('claim-report-sheet');
  await expect(sheet).toBeVisible();
  await expect(page.getByTestId('claim-report-save')).toBeDisabled();
  await page.getByTestId('claim-qty').fill('10');
  await page.getByTestId('claim-reason-damage').click();
  await page.getByTestId('claim-desc').fill('카톤 하나가 찢어져 카트리지 10개가 눌려 있었습니다.');
  await page.getByTestId('claim-report-save').click();
  await expect(sheet).toHaveCount(0);
  await expectToast(page, '접수했습니다');
  await expect(page.getByTestId('portal-claims')).toContainText('포장·운송 파손');

  // AX: quality handles it from the dashboard notice
  await page.goto('/sme/ax');
  await setRole(page, 'sme_u_qc');
  await expect(page.getByTestId('dashboard-claims')).toContainText('고객 클레임 2건');
  await page.getByTestId('dashboard-claims-open').click();
  await expect(page.getByTestId('claims-panel')).toBeVisible();
  const card = page.locator('[data-testid^="claim-CLM-"]').filter({ hasText: '포장·운송 파손' });
  await card.click();
  const cs = page.getByTestId('claim-sheet');
  await expect(cs.getByTestId('claim-trace')).toContainText('작업지시');
  await expect(cs.getByTestId('claim-description')).toContainText('고객이 포털에서 직접 접수');
  await expect(page.getByTestId('claim-hold-check')).toBeChecked();
  await page.getByTestId('claim-start').click();
  await expect(cs).toContainText('LOT');
  await expect(cs).toContainText('출하 보류 중');
  await page.getByTestId('claim-return-qty').fill('10');
  await page.getByTestId('claim-return-save').click();
  await expect(cs).toContainText('반품 입고 10개');
  // closing needs every decision; a transport cause allows restocking the undamaged returns
  await expect(page.getByTestId('claim-close')).toBeDisabled();
  await page.getByTestId('claim-cause').selectOption('transport');
  await page.getByTestId('claim-finding').fill('내부 조사: 운송사 상차 중 카톤 압착 흔적, 내용물 이상 없음');
  await page.getByTestId('claim-message').fill('운송 중 파손으로 확인되어 같은 수량을 무상으로 다시 보내 드립니다.');
  await page.getByTestId('claim-restock').fill('10');
  await page.getByTestId('claim-scrap').fill('0');
  // 2nd red team P1-3: quality (no price access) cannot decide a credit — the option says who does
  await expect(page.getByTestId('claim-remedy-credit')).toBeDisabled();
  await expect(page.getByTestId('claim-credit-note')).toContainText('대표·관리자·영업');
  await page.getByTestId('claim-remedy-replace').click();
  await page.getByTestId('claim-lot-release').click();
  await page.getByTestId('claim-close').click();
  await expect(cs.getByTestId('claim-result')).toContainText('대체품 무상 출하');
  const replLink = cs.getByTestId('claim-result').getByRole('link');
  await expect(replLink).toHaveText(/SO-/);
  await replLink.click();
  await expect(page.getByTestId('replacement-note')).toContainText('대체품 무상 출하');

  // the customer sees the answer and the replacement order — not the internal finding or cause
  await page.goto('/sme/portal/my?tab=claims');
  await setCustomer(page, 'sme_cu_c04');
  const done = page.locator('[data-testid^="portal-claim-CLM-"]').filter({ hasText: '포장·운송 파손' });
  await expect(done).toContainText('처리 완료');
  await expect(done.getByTestId('portal-claim-answer')).toContainText('무상으로 다시 보내 드립니다');
  await expect(done.getByTestId('portal-claim-answer')).toContainText(/SO-/);
  await expect(page.locator('main')).not.toContainText('내부 조사');
  await expect(page.locator('main')).not.toContainText('운송사 상차');
  expect(errors).toEqual([]);
});

test('B-03 claims: staff record a phone complaint on the order; another customer never sees it; a defect cannot be restocked', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax');
  await setRole(page, 'sme_u_sales');
  // a delivered order of another customer (SO-2612-012, 거래처 c02)
  await page.goto('/sme/ax/orders/sme_ord_0870');
  await page.locator('[data-testid^="claim-record-SH-"]').first().click();
  await expect(page.getByTestId('claim-report-save')).toBeDisabled();
  await page.getByTestId('claim-qty').fill('5');
  await page.getByTestId('claim-reason-appearance').click();
  await page.getByTestId('claim-desc').fill('색이 평소보다 누렇다는 현장 연락');
  await expect(page.getByTestId('claim-report-save')).toBeDisabled(); // who said it is required
  await page.getByTestId('claim-contact').fill('현장 소장');
  await page.getByTestId('claim-report-save').click();
  await expect(page).toHaveURL(/quality\?claim=/);
  const cs = page.getByTestId('claim-sheet');
  await expect(cs.getByTestId('claim-description')).toContainText('현장 소장');
  // sales may record but not investigate
  await expect(page.getByTestId('claim-start')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // quality: a process defect → restock is not possible
  await setRole(page, 'sme_u_qc');
  await page.locator('[data-testid^="claim-CLM-"]').filter({ hasText: '현장 소장' }).click();
  await page.getByTestId('claim-hold-check').uncheck();
  await page.getByTestId('claim-start').click();
  await page.getByTestId('claim-return-qty').fill('5');
  await page.getByTestId('claim-return-save').click();
  await page.getByTestId('claim-cause').selectOption('process');
  await expect(page.getByTestId('claim-restock')).toBeDisabled();
  await expect(page.getByTestId('claim-scrap')).toHaveValue('5');
  await page.keyboard.press('Escape');
  // customer c04 does not see c02's claim
  await page.goto('/sme/portal/my?tab=claims');
  await setCustomer(page, 'sme_cu_c04');
  await expect(page.getByTestId('portal-claims')).not.toContainText('현장 소장');
  await expect(page.getByTestId('portal-claims')).not.toContainText('누렇다');
  expect(errors).toEqual([]);
});
