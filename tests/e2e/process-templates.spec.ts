import { expect, test } from '@playwright/test';
import { freshStart, setRole, watchErrors } from './helpers';

/**
 * B-12: an industry template fills the process editor; saving follows the normal rules, so with running work orders
 * a different layout is refused with a reason (the demo data has running work orders — nothing is re-routed).
 */
test('B-12: pick the assembly template → table filled, nothing saved yet; save is refused while work orders run', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax/settings?tab=process');
  await setRole(page, 'sme_u_owner');
  await expect(page.getByTestId('process-templates')).toContainText('진행 중인 작업지시');
  await page.getByTestId('process-template-assembly').click();
  await expect(page.getByTestId('process-template-assembly')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('process-template-picked')).toContainText('저장하세요');
  const editor = page.getByTestId('process-editor');
  await expect(editor.locator('input[aria-label="공정 이름"]').nth(2)).toHaveValue('부분 조립');
  await page.getByTestId('process-save').click();
  await expect(page.locator('main')).toContainText('진행 중인 작업지시가 있어 공정 순서·구성을 바꿀 수 없습니다');
  // the saved layout is unchanged: reload shows the sealant steps
  await page.reload();
  await expect(page.getByTestId('process-editor').locator('input[aria-label="공정 이름"]').nth(2)).toHaveValue('배합·가공');
  expect(errors.filter((e) => !/409|422|PROCESS_IN_USE/.test(e))).toEqual([]);
});
