import { expect, test } from '@playwright/test';
import { expectToast, freshStart, noStuckOverlay, setCustomer, setRole, watchErrors } from './helpers';

/**
 * TYPE B end-to-end through the REAL UI: 고객 견적 요청 → 내부 AX 접수 → 원가·납기 분석 → 저마진 승인 →
 * 발송 → 고객 발주 → 주문 확정 → 작업지시 → 공정 실적 → 품질검사 → 출하 → 고객 수령 → 실제원가.
 */
test('TYPE B: customer ↔ AX full cycle with approval, QC and shipping', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);

  // 1. customer requests a quote in the portal
  await page.goto('/sme/portal/request/quote');
  await setCustomer(page, 'sme_cu_c06');
  await page.getByTestId('req-product-0').selectOption('sme_pr110');
  await page.getByTestId('req-qty-0').fill('1000');
  await page.getByTestId('req-message').fill('E2E 견적 요청');
  await page.getByTestId('req-submit').click();
  await expect(page.getByTestId('request-done')).toBeVisible();
  const code = (await page.getByTestId('request-done').locator('b').textContent())!.trim();
  await page.getByTestId('request-done-status').click();
  await expect(page.getByTestId('portal-request-status')).toContainText('접수 대기');

  // 2. staff side: request appears in the AX inbox with the same code
  await page.getByTestId('to-ax').click();
  await page.waitForURL(/\/sme\/ax/);
  await setRole(page, 'sme_u_sales');
  await page.goto('/sme/ax/requests');
  await page.getByTestId('requests-table').getByText(code).first().click();
  await page.getByTestId('req-receive').click();
  await expectToast(page, '담당자로 접수했습니다');
  await page.getByTestId('req-make-quote').click();
  await page.waitForURL(/\/sme\/ax\/quotes\//);
  await expect(page.getByTestId('quote-line-0')).toContainText('단위원가');

  // 3. price below minimum margin → owner approval required
  await page.getByTestId('price-input-0').fill('2000');
  await page.getByTestId('quote-save').click();
  await page.getByTestId('quote-submit').click();
  const risk = page.getByTestId('accept-due-risk');
  if (await risk.isVisible().catch(() => false)) await risk.click();
  await expect(page.getByText('대표 승인 대기').first()).toBeVisible();
  await setRole(page, 'sme_u_owner');
  await page.getByTestId('quote-approve').click();
  await expectToast(page, '승인했습니다');
  await page.getByTestId('quote-send').click();
  await expectToast(page, '고객에게 발송했습니다');

  // 4. customer accepts in the portal
  await page.goto('/sme/portal/my?tab=quotes');
  const accept = page.locator('[data-testid^="accept-"]').first();
  await accept.click();
  // binding action: a confirmation sheet shows quantities, total incl. VAT and the promised date
  await expect(page.getByTestId('accept-sheet')).toContainText('VAT 포함');
  await page.getByTestId('accept-confirm').click();
  await page.waitForURL(/\/sme\/portal\/orders\//);
  await expect(page.getByTestId('order-timeline')).toBeVisible();
  const orderUrl = page.url();
  const orderId = orderUrl.split('/').pop()!;

  // 5. staff confirms the order and creates + releases a work order
  await page.goto(`/sme/ax/orders/${orderId}`);
  const orderCode = ((await page.locator('main h1').first().textContent()) ?? '').replace('주문', '').replace(/주문 확정|발주 접수/, '').trim().split(/\s/)[0];
  await page.getByTestId('order-confirm').click();
  await expectToast(page, '주문을 확정했습니다');
  await page.goto('/sme/ax/planning');
  await page.getByTestId('unplanned-sme_pr110').getByRole('button', { name: `${orderCode}만 생산` }).click();
  await page.waitForURL(/\/sme\/ax\/work-orders\//);
  const woUrl = page.url();
  await page.getByTestId('wo-release').click();
  await expectToast(page, '원재료를 확보');

  // 6. record steps on the (mobile-friendly) step form
  for (const step of ['계량·준비', '배합·가공', '충진·조립']) {
    await expect(page.getByTestId('step-form')).toContainText(step);
    if (step === '배합·가공') await page.getByTestId('cond-temperatureC').fill('24');
    await page.getByTestId('step-submit').click();
    await expectToast(page, `${step} 실적을 저장했습니다`);
  }
  // 7. QC
  await page.getByTestId('wo-to-qc').click();
  await page.waitForURL(/\/sme\/ax\/quality/);
  const modal = page.getByRole('dialog');
  await expect(modal).toBeVisible();
  for (const input of await modal.locator('[data-testid^="measure-"]').all()) {
    const hint = await input.locator('xpath=ancestor::div[contains(@class,"flex-col")][1]').innerText();
    // spec hint formats: "규격 10~30", "규격 10 이상", "규격 30 이하"
    const both = /규격\s*([\d.]+)~([\d.]+)/.exec(hint);
    const minOnly = /규격\s*([\d.]+)\D*이상/.exec(hint);
    const maxOnly = /규격\s*([\d.]+)\D*이하/.exec(hint);
    const lo = both ? Number(both[1]) : minOnly ? Number(minOnly[1]) : null;
    const hi = both ? Number(both[2]) : maxOnly ? Number(maxOnly[1]) : null;
    const v = lo !== null && hi !== null ? (lo + hi) / 2 : lo !== null ? lo + 1 : hi !== null ? hi - 1 : 10;
    await input.fill(String(v));
  }
  await page.getByTestId('inspection-save').click();
  await expectToast(page, '합격 — 시험성적서');
  await noStuckOverlay(page);
  // 8. packing → order ready
  await page.goto(woUrl);
  await expect(page.getByTestId('step-form')).toContainText('포장');
  await page.getByTestId('step-submit').click();
  await expectToast(page, '포장 실적을 저장했습니다');

  // 9. ship
  await page.goto(`/sme/ax/orders/${orderId}`);
  const readyFromStock = page.getByRole('button', { name: /재고로 출하 준비/ });
  if (await readyFromStock.isVisible().catch(() => false)) {
    // a small in-process defect may leave a shortfall — fulfil from FG stock if available, else replan
    if (await readyFromStock.isEnabled()) await readyFromStock.click();
  }
  await page.getByTestId('ship-create').click();
  await page.getByTestId('ship-go').click();
  await page.getByTestId('tracking-input').fill('DEMO-E2E-0001');
  await page.getByTestId('ship-confirm').click();
  await expectToast(page, '출하했습니다');

  // 10. customer confirms receipt in the portal
  await page.goto(`/sme/portal/orders/${orderId}`);
  await setCustomer(page, 'sme_cu_c06');
  await expect(page.getByTestId('portal-shipment')).toContainText('DEMO-E2E-0001');
  await page.getByTestId('confirm-receipt').click();
  await expectToast(page, '수령을 확인했습니다');

  // 11. close and see the expected-vs-actual cost
  await page.goto(`/sme/ax/orders/${orderId}`);
  await setRole(page, 'sme_u_owner');
  await page.getByTestId('order-close').click();
  await expect(page.getByTestId('variance-card')).toContainText('실제원가');

  // proof events were recorded for the loop
  await page.goto('/sme/ax/evidence');
  await expect(page.getByTestId('proof-events')).toContainText('견적 수락');
  expect(errors, errors.join('\n')).toEqual([]);
});

test('TYPE B: material shortage blocks production and the AX recommendation resolves it', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/planning');
  await setRole(page, 'sme_u_prod');
  // find the planned urethane work order
  await page.goto('/sme/ax/planning?tab=workorders');
  await page.getByTestId('wo-table').getByText('우레탄 실란트 600ml').first().click();
  await page.getByTestId('wo-release').click();
  await expect(page.getByText('원재료 1종이 부족해 작업을 시작할 수 없습니다').first()).toBeVisible();
  // purchasing adopts the reorder recommendation in today's AX
  await setRole(page, 'sme_u_pur');
  await page.goto('/sme/ax/coach');
  await page.getByTestId('adopt-reorder').first().click();
  await page.waitForURL(/inventory\?tab=purchase/);
  await page.locator('[data-testid^="po-order-"]').first().click();
  await expectToast(page, '발주를 확정했습니다');
  await page.locator('[data-testid^="po-receive-"]').first().click();
  await expectToast(page, '입고 처리했습니다');
  // coach confirms execution from the real records
  await page.goto('/sme/ax/coach');
  await page.getByTestId('coach-refresh').click();
  await expect(page.getByText(/결과 확인|실행됨/).first()).toBeVisible();
});
