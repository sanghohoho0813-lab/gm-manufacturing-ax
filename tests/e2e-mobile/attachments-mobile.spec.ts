import { expect, test } from '@playwright/test';
import { freshStart, noHorizontalOverflow, watchErrors } from '../e2e/helpers';

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(4000, 3)]);

test('B-02 on a phone: a customer adds a photo to a waiting request from its status screen (44px, no sideways scroll)', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/portal/request/inquiry');
  await page.getByTestId('req-message').fill('모바일에서 현장 사진 첨부');
  await page.getByTestId('req-submit').click();
  await page.getByTestId('request-done-status').click();
  const files = page.getByTestId('portal-request-files');
  await expect(files).toContainText('붙인 파일이 없습니다');
  const add = files.locator('label', { hasText: '파일 붙이기' });
  expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await files.getByTestId('portal-request-files-kind').selectOption('photo');
  await files.getByTestId('portal-request-files-input').setInputFiles({ name: '현장.jpg', mimeType: 'image/jpeg', buffer: JPG });
  await expect(files.getByTestId('portal-request-files-item')).toContainText('현장.jpg');
  await expect(files.getByTestId('portal-request-files-item')).toContainText('사진');
  await noHorizontalOverflow(page);
  expect(errors).toEqual([]);
});
