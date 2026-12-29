import { expect, test } from '@playwright/test';
import { freshStart, setRole, watchErrors } from './helpers';

/**
 * B-06: adopted recommendations are re-measured 7 and 14 days after adoption — a before/after comparison with a
 * plain verdict, labelled as demo data and as "not a causal claim".
 */
test('B-06: adopted recommendations show before → after with a verdict in words, demo label and no causal claim', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  for (const slug of ['sme', 'gm']) {
    await page.goto(`/${slug}/ax/coach`);
    await setRole(page, slug === 'sme' ? 'sme_u_owner' : 'gm_u_owner');
    const list = page.getByTestId('effect-list');
    await expect(list).toBeVisible();
    await expect(page.getByTestId('effect-demo-note')).toContainText('실제 성과가 아닙니다');
    await expect(page.locator('main')).toContainText('단정하지 않습니다');
    // the stock-ledger based check of a past reorder: both windows measured, a value pair and a verdict in words
    for (const d of [7, 14]) {
      const box = page.getByTestId(`effect-reorder-${d}`);
      await expect(box).toContainText('→');
      await expect(box).toContainText(/좋아짐|나빠짐|변화 거의 없음|판단할 자료 부족/);
    }
    await expect(page.getByTestId('effect-reorder')).toContainText('안전재고 미만 일수');
  }
  expect(errors).toEqual([]);
});
