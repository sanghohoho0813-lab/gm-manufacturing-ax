import { expect, test } from '@playwright/test';
import { freshStart, noHorizontalOverflow, watchErrors } from '../e2e/helpers';

test('B-21 ② on a phone: an empty search says the search word is the reason and clears it in one tap (44px)', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax/requests?scope=all');
  const table = page.getByTestId('requests-table');
  await table.getByLabel('목록 검색').fill('없는검색어123');
  await expect(page.getByTestId('requests-table-empty-search')).toContainText('‘없는검색어123’ 검색 결과가 없습니다');
  const clear = page.getByTestId('requests-table-clear-search');
  expect((await clear.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect((await table.getByLabel('목록 검색').boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await clear.click();
  // (re-review) a trailing space from the phone keyboard does not empty the list (codes start with 'REQ-')
  await table.getByLabel('목록 검색').fill('REQ ');
  await expect(page.getByTestId('requests-table-empty-search')).toHaveCount(0);
  await table.getByLabel('목록 검색').fill('');
  await expect(page.getByTestId('requests-table-empty-search')).toHaveCount(0);
  await expect(table.getByLabel('목록 검색')).toHaveValue('');
  await noHorizontalOverflow(page);
  expect(errors).toEqual([]);
});
