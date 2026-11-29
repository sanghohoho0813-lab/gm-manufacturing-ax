import { expect, test } from '@playwright/test';
import { expectToast, freshStart, setCustomer, setRole, watchErrors } from './helpers';

/**
 * TYPE A: 고객 요구조건 → 개발 과제 → 시험 결과 검토(4-eyes) → 승인 → 양산 이관 → 고객 화면 반영,
 * and the formulation engine never lets an unverified candidate into production.
 */
test('TYPE A: experiment review → approval → transfer → customer sees 양산 가능', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  // customer view before: development in progress
  await page.goto('/gm/portal/my');
  await setCustomer(page, 'gm_cu_c07');
  await expect(page.getByTestId('my-requests')).toContainText('고열전도 방열 실리콘');
  await expect(page.getByTestId('my-requests')).toContainText('시험 진행 중');

  // the researcher who entered the result cannot review it
  await page.goto('/gm/ax/experiments');
  await setRole(page, 'gm_u_res');
  await page.getByTestId('experiments-table').getByText('EXP-2611-02').first().click();
  await expect(page.getByText('결과를 입력한 사람은 검토할 수 없습니다').first()).toBeVisible();
  await expect(page.getByTestId('exp-accept')).toBeDisabled();
  // lab head reviews
  await setRole(page, 'gm_u_lab');
  await page.getByTestId('exp-accept').click();
  await expectToast(page, '검토 완료 — 합격');

  // approve and transfer from the project page
  await page.goto('/gm/ax/rnd/gm_prj_02');
  await page.getByTestId('approve-F-GE430-D2').click();
  await expectToast(page, '배합을 승인했습니다');
  await page.getByTestId('transfer-F-GE430-D2').click();
  await page.getByTestId('transfer-price').fill('24000');
  await page.getByTestId('transfer-save').click();
  await expectToast(page, '양산 이관했습니다');

  // customer now sees 양산 가능 and can find the new product with approved data
  await page.goto('/gm/portal/my');
  await setCustomer(page, 'gm_cu_c07');
  await expect(page.getByTestId('my-requests')).toContainText('양산 가능');
  await page.goto('/gm/portal/finder');
  await page.getByTestId('finder-app').selectOption('전자부품');
  // typed key by key (a trailing "." must not be dropped: 2.5 must stay 2.5, never 25)
  await page.getByTestId('finder-thermalCondW-min').pressSequentially('2.5');
  await expect(page.getByTestId('finder-thermalCondW-min')).toHaveValue('2.5');
  await page.getByTestId('finder-thermalCondW-min').fill('');
  await page.getByTestId('finder-thermalCondW-min').pressSequentially('2.0');
  await page.getByTestId('finder-run').click();
  await expect(page.getByTestId('finder-results')).toContainText('GE-430');
  await expect(page.getByTestId('finder-results')).toContainText('입력 조건 충족');
  expect(errors, errors.join('\n')).toEqual([]);
});

test('TYPE A: formulation engine — variant is saved as draft + experiment, never production-ready', async ({ page }) => {
  await freshStart(page);
  await page.goto('/gm/ax/formulation');
  await setRole(page, 'gm_u_res');
  await expect(page.getByText('목표 원가와 목표 물성 충돌').first()).toBeVisible();
  await expect(page.getByTestId('candidates')).toContainText('검증 충족');
  await page.getByTestId('save-variant').first().click();
  await expectToast(page, '후보 배합');
  await page.waitForURL(/\/gm\/ax\/rnd\/gm_prj_01/);
  await expect(page.getByTestId('project-formulations')).toContainText('시험 중');
  await expect(page.getByTestId('project-formulations')).toContainText('검토 완료된 합격 시험이 없습니다');
});

test('TYPE A: customer finder → development request lands in the researcher inbox', async ({ page }) => {
  await freshStart(page);
  await page.goto('/gm/portal/finder');
  await setCustomer(page, 'gm_cu_c04');
  await page.getByTestId('finder-app').selectOption('전자부품');
  await page.getByTestId('finder-thermalCondW-min').fill('3.0');
  await page.getByTestId('finder-run').click();
  await page.getByTestId('finder-to-dev').click();
  await page.waitForURL(/request\/development/);
  await expect(page.getByTestId('dev-thermalCondW-min')).toHaveValue('3');
  await page.getByTestId('req-submit').click();
  await expect(page.getByTestId('request-done')).toBeVisible();
  await page.goto('/gm/ax/requests');
  await setRole(page, 'gm_u_res');
  await expect(page.getByTestId('requests-table')).toContainText('맞춤 개발');
});
