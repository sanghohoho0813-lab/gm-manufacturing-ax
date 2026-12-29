import { expect, test } from '@playwright/test';
import { freshStart, setCustomer, setRole, watchErrors } from './helpers';

/**
 * B-11 (TYPE A): the researcher sends an evaluation sample from the R&D project; the customer answers in
 * plain words in the portal; the project shows what to re-measure, pre-selects it in the next test plan and
 * flags related substitution candidates — without ever showing the customer a formulation.
 */
test('B-11: sample → customer plain-language evaluation → project focus, test plan, related candidates; no formulation in the portal', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/gm/ax');
  await setRole(page, 'gm_u_res');
  await page.goto('/gm/ax/rnd/gm_prj_02');
  const card = page.getByTestId('project-feedback');
  await expect(page.getByTestId('project-feedback-focus')).toContainText('열전도율 보강');
  await expect(page.getByTestId('project-feedback-focus')).toContainText('점도 낮춤');
  await expect(card).toContainText('되직해서 바르거나 짜기 어려워요');
  // second round
  await page.getByTestId('project-sample-new').click();
  await expect(page.getByTestId('project-sample-formulation')).toHaveValue('gm_f430d2');
  await page.getByTestId('project-sample-save').click();
  await expect(page.getByTestId('project-sample-sheet')).toHaveCount(0);
  await page.locator('[data-testid^="project-sample-ship-"]').click();
  await expect(card).toContainText('고객 평가 대기');
  await expect(page.getByTestId('project-sample-new')).toHaveCount(0);

  // the customer answers in the portal
  await page.goto('/gm/portal/my?tab=samples');
  await setCustomer(page, 'gm_cu_c07');
  await page.locator('[data-testid^="sample-ng-"]').click();
  const sheet = page.getByTestId('sample-feedback-sheet');
  await expect(page.getByTestId('sample-feedback-send')).toBeDisabled(); // a rejection needs a reason
  await page.getByTestId('aspect-cure_slow').click();
  await expect(page.getByTestId('aspect-cure_slow')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('aspect-cure_fast')).toBeDisabled(); // the opposite cannot be picked too
  await page.getByTestId('aspect-adhesion_weak').click();
  await page.getByTestId('sample-feedback-note').fill('도포 후 2시간이 지나도 끈적임');
  await expect(sheet).not.toContainText(/F-GE430|배합 코드|실리콘 오일/);
  await page.getByTestId('sample-feedback-send').click();
  await expect(sheet).toHaveCount(0);
  const sent = page.locator('[data-testid^="sample-sent-"]').first();
  await expect(sent).toContainText('굳는 데 너무 오래 걸려요');
  await expect(sent).toContainText('잘 붙지 않거나 떨어져요');
  // this sample belongs to an open R&D project → the customer is told a researcher receives it (no promise of results)
  await expect(sent).toContainText('연구 담당자에게 전달');
  await expect(page.locator('main')).not.toContainText(/F-GE430|gm_f430/);

  // back in the AX the project shows the new focus and pre-selects it for the next test
  await page.goto('/gm/ax/rnd/gm_prj_02');
  await setRole(page, 'gm_u_res');
  await expect(page.getByTestId('project-feedback-focus')).toContainText('표면 경화시간 단축');
  await expect(page.getByTestId('project-feedback-focus')).toContainText('접착강도 보강');
  // the focus is the latest round only — the earlier round's remarks stay in the sample history
  await expect(page.getByTestId('project-feedback-focus')).not.toContainText('열전도율 보강');
  await page.getByTestId('plan-F-GE430-D2').click();
  for (const k of ['tackFreeMin', 'adhesionMPa', 'thermalCondW', 'viscosityPas']) await expect(page.getByTestId(`plan-prop-${k}`)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  // substitution candidates touching those properties are marked (relevance, not a promise)
  await page.goto('/gm/ax/formulation');
  await page.getByTestId('prj-select').selectOption('gm_prj_02');
  await expect(page.getByTestId('variant-customer').first()).toContainText('좋아질지 나빠질지는 시험 전 알 수 없음');
  expect(errors).toEqual([]);
});

test('B-11 (red team): an evaluation the customer gave by phone is recorded by staff; the next round can go; the portal shows who said it', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/gm/ax');
  await setRole(page, 'gm_u_res');
  await page.goto('/gm/ax/rnd/gm_prj_02');
  const card = page.getByTestId('project-feedback');
  await page.getByTestId('project-sample-new').click();
  await page.getByTestId('project-sample-save').click();
  await expect(page.getByTestId('project-sample-sheet')).toHaveCount(0);
  await page.locator('[data-testid^="project-sample-ship-"]').click();
  await expect(card).toContainText('고객 평가 대기');
  // the customer phoned instead of using the portal
  await page.locator('[data-testid^="sample-record-SMP"]').click();
  const sheet = page.getByTestId('sample-record-sheet');
  await expect(page.getByTestId('sample-record-save')).toBeDisabled();
  await sheet.getByTestId('aspect-cure_slow').click();
  await expect(page.getByTestId('sample-record-save')).toBeDisabled(); // who said it is required
  await page.getByTestId('sample-record-contact').fill('김연구 책임');
  await page.getByTestId('sample-record-save').click();
  await expect(sheet).toHaveCount(0);
  await expect(card).toContainText('김연구 책임(전화) 전달');
  await expect(page.getByTestId('project-feedback-focus')).toContainText('표면 경화시간 단축');
  await expect(page.getByTestId('project-sample-new')).toBeVisible(); // the next round is no longer blocked
  // the portal shows the evaluation and who at the customer gave it
  await page.goto('/gm/portal/my?tab=samples');
  await setCustomer(page, 'gm_cu_c07');
  await expect(page.locator('[data-testid^="sample-sent-"]').first()).toContainText('김연구 책임님(전화)');
  expect(errors).toEqual([]);
});
