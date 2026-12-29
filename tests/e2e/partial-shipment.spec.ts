import { expect, test, type Page } from '@playwright/test';
import { expectToast, freshStart, setCustomer, watchErrors } from './helpers';

/**
 * B-03 split delivery on the real screens: when stock is short, staff ship what is there only
 * after recording who at the customer agreed and how; the order shows shipped / remaining, the
 * customer portal says what left and what is still coming (without the plant's internal memo).
 */

/** Make the TYPE B ready-to-ship order short: no shipment yet and far more ordered than in stock. */
async function makeShortOrder(page: Page): Promise<string> {
  await page.waitForFunction(() => !!localStorage.getItem('gmx:demo:v1:demo-sme'));
  const id = await page.evaluate(() => {
    const key = 'gmx:demo:v1:demo-sme';
    const d = JSON.parse(localStorage.getItem(key)!);
    const o = Object.values(d.orders as Record<string, { id: string; status: string; customerId: string; shipmentIds: string[]; lines: { qty: number }[] }>).find((x) => x.status === 'ready_to_ship' && x.customerId === 'sme_c04')!;
    for (const sid of o.shipmentIds) delete d.shipments[sid];
    o.shipmentIds = [];
    o.lines[0].qty += 100_000;
    localStorage.setItem(key, JSON.stringify(d));
    return o.id;
  });
  await page.reload();
  return id;
}

test('B-03 split delivery: consent is required and recorded, the order stays open for the rest, the portal shows what left', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax');
  const id = await makeShortOrder(page);
  await page.goto(`/sme/ax/orders/${id}`);
  // the whole order cannot leave: stock is short → a full ‘출하 준비’ is refused with the real reason — physically short,
  // or short after what earlier-due orders keep (which one depends on the demo date)
  await page.getByTestId('ship-create').click();
  await expect(page.getByText(/완제품 재고가 .*개 부족합니다|지금 출하할 수 있는 수량은 .*개입니다/).first()).toBeVisible();
  // ship what is there: the refusal itself offers it; the dialog will not prepare it without the customer's consent on record
  await page.getByTestId('split-open-error').click();
  await expect(page.getByText('고객 동의 없이 분할 출하하지 않습니다')).toBeVisible();
  await expect(page.getByTestId('split-confirm')).toBeDisabled();
  await page.getByTestId('split-method').selectOption('email');
  await page.getByTestId('split-contact').fill('박구매 과장');
  await page.getByLabel('메모').fill('내부메모-공개금지');
  await expect(page.getByTestId('split-confirm')).toBeEnabled();
  // more than is free for this order is not accepted
  const preset = Number(await page.getByTestId('split-qty').inputValue());
  expect(preset).toBeGreaterThan(0);
  await page.getByTestId('split-qty').fill(String(preset + 1));
  await expect(page.getByTestId('split-confirm')).toBeDisabled();
  await page.getByTestId('split-qty').fill(String(preset));
  await page.getByTestId('split-confirm').click();
  await expectToast(page, '분할 출하를 준비했습니다');
  await expect(page.getByTestId('split-consent')).toContainText('박구매 과장(이메일)');
  // ship it (header action)
  await page.getByTestId('order-ship').click();
  await page.getByTestId('tracking-input').fill('SPLIT-0001');
  await page.getByTestId('ship-confirm').click();
  await expect(page.locator('main').getByText('부분 출하').first()).toBeVisible();
  await expect(page.getByTestId('ship-progress')).toContainText(`출하 ${preset.toLocaleString('ko-KR')} /`);
  await expect(page.getByTestId('ship-progress')).toContainText('남은');
  await expect(page.getByTestId('order-next')).toContainText('부분 출하');
  // nothing left in stock for the rest → the remainder button says so instead of failing later
  await expect(page.getByTestId('ship-rest')).toBeDisabled();

  // the customer sees exactly what left and what is still coming — not the internal memo
  await page.goto('/sme/portal');
  await setCustomer(page, 'sme_cu_c04');
  await page.goto(`/sme/portal/orders/${id}`);
  await expect(page.getByText('부분 출하').first()).toBeVisible();
  await expect(page.getByTestId('portal-split-note')).toContainText('박구매 과장님 동의(이메일');
  await expect(page.locator('main')).not.toContainText('내부메모-공개금지');
  // the production steps describe the REST (nothing open for it yet), not "all done"
  await expect(page.getByTestId('order-timeline')).toContainText('(남은 수량 — 생산·재고 확인 중)');
  await page.getByTestId('confirm-receipt').click();
  await expectToast(page, '수령을 확인했습니다');
  // receiving the first part does not close the order: the rest is still coming
  await expect(page.getByText('부분 출하').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('B-03 remainder closed: after a split the owner closes the rest with the customer consent; the portal shows the agreement, not the reason', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax');
  const id = await makeShortOrder(page);
  await page.goto(`/sme/ax/orders/${id}`);
  await expect(page.getByTestId('order-next')).toBeVisible();
  await page.getByTestId('split-open').click();
  await expect(page.getByTestId('split-confirm')).toBeDisabled();
  await page.getByTestId('split-contact').fill('박구매 과장');
  await expect(page.getByTestId('split-confirm')).toBeEnabled();
  await page.getByTestId('split-confirm').click();
  await expectToast(page, '분할 출하를 준비했습니다');
  // nothing has left yet → there is no remainder to close (the pending-shipment refusal is covered by the integration test)
  await expect(page.getByTestId('rest-close-open')).toHaveCount(0);
  await page.getByTestId('order-ship').click();
  await page.getByTestId('tracking-input').fill('SPLIT-R01');
  await page.getByTestId('ship-confirm').click();
  await expect(page.getByTestId('ship-progress')).toContainText('남은');
  await page.getByTestId('rest-close-open').click();
  const sheet = page.getByTestId('rest-sheet');
  await expect(sheet).toContainText('고객 동의 없이 닫지 않습니다');
  await expect(page.getByTestId('rest-confirm')).toBeDisabled();
  await page.getByTestId('rest-method').selectOption('email');
  await page.getByTestId('rest-contact').fill('박구매 과장');
  await expect(page.getByTestId('rest-confirm')).toBeDisabled(); // a reason is required too
  await page.getByTestId('rest-reason').fill('내부사유-공개금지: 고객 라인 변경');
  await page.getByTestId('rest-confirm').click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId('rest-closed-note')).toContainText('박구매 과장(이메일)');
  await expect(page.getByTestId('ship-progress')).toContainText('취소');
  await expect(page.getByTestId('rest-manage')).toHaveCount(0);
  await expect(page.getByTestId('ship-rest')).toHaveCount(0);
  // the customer
  await page.goto(`/sme/portal/orders/${id}`);
  await setCustomer(page, 'sme_cu_c04');
  await expect(page.getByTestId('portal-rest-closed')).toContainText('박구매 과장님 동의(이메일');
  await expect(page.locator('main')).not.toContainText('내부사유-공개금지');
  expect(errors).toEqual([]);
});

test('B-03 follow-ups: the agreed date for the rest reaches the portal; a prepared shipment can be undone with a reason', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax');
  const id = await makeShortOrder(page);
  await page.goto(`/sme/ax/orders/${id}`);
  await expect(page.getByTestId('order-next')).toBeVisible();
  // prepare a split, then undo it
  await page.getByTestId('split-open').click();
  await expect(page.getByTestId('split-confirm')).toBeDisabled();
  await page.getByTestId('split-contact').fill('박구매 과장');
  await page.getByTestId('split-confirm').click();
  await expectToast(page, '분할 출하를 준비했습니다');
  await page.getByTestId('ship-unprepare').click();
  await expect(page.getByTestId('unprepare-confirm')).toBeDisabled();
  await page.getByTestId('unprepare-reason').fill('고객 요청으로 출하 보류');
  await page.getByTestId('unprepare-confirm').click();
  await expectToast(page, '출하 준비를 취소했습니다');
  await expect(page.getByTestId('ship-unprepare')).toHaveCount(0);
  // split again, this time with the date agreed for the rest
  await page.getByTestId('split-open').click();
  await page.getByTestId('split-contact').fill('박구매 과장');
  await page.getByTestId('split-rest-date').fill('2027-01-15');
  await page.getByTestId('split-confirm').click();
  await expect(page.getByTestId('split-consent').filter({ hasText: '남은 수량 01.15' })).toHaveCount(1); // the undone one stays listed as cancelled
  await page.getByTestId('order-ship').click();
  await page.getByTestId('tracking-input').fill('SPLIT-D1');
  await page.getByTestId('ship-confirm').click();
  await expect(page.getByTestId('ship-progress')).toContainText('남은');
  await page.goto(`/sme/portal/orders/${id}`);
  await setCustomer(page, 'sme_cu_c04');
  await expect(page.locator('main')).toContainText(/01\.15 \(.\) 예정\(협의\)/);
  // the undone shipment never left → not listed for the customer
  await expect(page.getByTestId('portal-shipment')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('(6회차 회귀 발견) typing key by key in a dialog field keeps focus there — the dialog does not jump back to its first field on every keystroke', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax');
  const id = await makeShortOrder(page);
  await page.goto(`/sme/ax/orders/${id}`);
  await page.getByTestId('split-open').click();
  await expect(page.getByTestId('split-qty')).toBeFocused(); // the dialog's own first focus
  await page.getByTestId('split-contact').click();
  await page.keyboard.type('박구매 과장', { delay: 60 });
  await expect(page.getByTestId('split-contact')).toHaveValue('박구매 과장');
  await expect(page.getByTestId('split-contact')).toBeFocused();
  await page.getByTestId('split-note').click();
  await page.keyboard.type('메모 입력', { delay: 60 });
  await expect(page.getByTestId('split-note')).toHaveValue('메모 입력');
  await expect(page.getByTestId('split-confirm')).toBeEnabled();
  // Esc still closes it (the latest close handler is used)
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('split-confirm')).toHaveCount(0);
  expect(errors).toEqual([]);
});
