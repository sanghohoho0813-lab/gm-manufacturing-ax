import { expect, test } from '@playwright/test';
import { freshStart, setCustomer, setRole, watchErrors } from './helpers';

// this container has no UTF-8 locale, and headless Chromium then names any non-ASCII download "download";
// a normal desktop/phone OS is UTF-8 — give the browser that locale for this file only
test.use({ launchOptions: { env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } } });

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(3000, 1)]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(5000, 2)]);

/**
 * B-02: a customer sends a drawing with an inquiry; staff open the same file in Business AX. A renamed program is
 * refused before it is sent. (DEMO: the bytes stay in this browser's IndexedDB.)
 */
test('B-02: customer attaches a drawing to an inquiry → the request carries it → staff download the same bytes', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/portal/request/inquiry');
  await setCustomer(page, 'sme_cu_c06');
  await page.getByTestId('req-message').fill('첨부 도면대로 가공 가능한지 문의드립니다.');
  // a program renamed to .pdf is refused on the spot
  await page.getByTestId('req-file-input').setInputFiles({ name: 'setup.pdf', mimeType: 'application/pdf', buffer: Buffer.from('MZ\x90\x00 program') });
  await expect(page.getByTestId('req-file-error')).toContainText('형식이 아닙니다');
  // each file keeps the kind chosen when it was added (review: all took the last kind)
  await page.getByLabel('파일 종류').selectOption('drawing');
  await page.getByTestId('req-file-input').setInputFiles({ name: '브라켓 도면.pdf', mimeType: 'application/pdf', buffer: PDF });
  await page.getByLabel('파일 종류').selectOption('photo');
  await page.getByTestId('req-file-input').setInputFiles({ name: '현장 사진.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByTestId('req-file-kind')).toHaveText(['도면', '사진']);
  await page.getByTestId('req-submit').click();
  await expect(page.getByTestId('request-done-files')).toContainText('첨부 파일 2개');
  const code = (await page.getByTestId('request-done').locator('b').textContent())!.trim();
  await page.getByTestId('request-done-status').click();
  await expect(page).toHaveURL(/\/portal\/requests\//);
  const statusUrl = page.url();
  const files = page.getByTestId('portal-request-files');
  await expect(files.getByTestId('portal-request-files-item')).toHaveCount(2);
  await expect(files.getByTestId('portal-request-files-item').first()).toContainText('도면');
  await expect(files.getByTestId('portal-request-files-item').nth(1)).toContainText('사진');
  // the customer can still remove its own file while the request waits — one more tap confirms
  await expect(files.getByTestId('portal-request-files-remove')).toHaveCount(2);
  await files.getByTestId('portal-request-files-remove').nth(1).click();
  await expect(files.getByTestId('portal-request-files-item')).toHaveCount(2);
  await files.getByTestId('portal-request-files-remove-confirm').click();
  await expect(files.getByTestId('portal-request-files-item')).toHaveCount(1);

  // staff side
  await page.goto('/sme/ax/requests');
  await setRole(page, 'sme_u_sales');
  await page.getByTestId('requests-table').getByText(code).first().click();
  const ax = page.getByTestId('ax-request-files');
  await expect(ax).toContainText('브라켓 도면.pdf');
  await expect(ax).toContainText('고객');
  const [download] = await Promise.all([page.waitForEvent('download'), ax.getByTestId('ax-request-files-open').first().click()]);
  expect(download.suggestedFilename()).toBe('브라켓 도면.pdf');
  const body = await (await download.createReadStream()).toArray();
  expect(Buffer.concat(body).equals(PDF)).toBe(true);
  // a staff file is internal unless shared on purpose — labelled, and the customer does not get it
  await ax.getByTestId('ax-request-files-kind').selectOption('spec');
  await ax.getByTestId('ax-request-files-input').setInputFiles({ name: '내부 원가검토.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([PDF, Buffer.from('internal')]) });
  await expect(ax.getByTestId('ax-request-files-item').last()).toContainText('내부 전용');
  await ax.getByTestId('ax-request-files-share-check').check();
  await ax.getByTestId('ax-request-files-input').setInputFiles({ name: '회신 사양서.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([PDF, Buffer.from('shared')]) });
  await expect(ax.getByTestId('ax-request-files-item').last()).toContainText('고객과 공유');
  await page.goto(statusUrl);
  await setCustomer(page, 'sme_cu_c06');
  const mine = page.getByTestId('portal-request-files');
  await expect(mine).toContainText('회신 사양서.pdf');
  await expect(mine).not.toContainText('내부 원가검토.pdf');
  expect(errors).toEqual([]);
});
