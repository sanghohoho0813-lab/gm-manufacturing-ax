import { expect, type Page } from '@playwright/test';

/** Fresh demo state for both tenants (DEMO storage lives in the browser context). */
export async function freshStart(page: Page) {
  await page.goto('/');
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('gmx:')) localStorage.removeItem(k);
    sessionStorage.clear();
  });
}

export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return errors;
}

export async function setRole(page: Page, memberId: string) {
  await page.getByTestId('role-switch').selectOption(memberId);
  await page.waitForTimeout(150);
}

export async function setCustomer(page: Page, memberId: string) {
  await page.getByTestId('customer-switch').selectOption(memberId);
  await page.waitForTimeout(150);
}

export async function expectToast(page: Page, text: string | RegExp) {
  await expect(page.getByText(text).first()).toBeVisible();
}

export async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'horizontal overflow (px)').toBeLessThanOrEqual(1);
}

export async function noStuckOverlay(page: Page) {
  const state = await page.evaluate(() => ({
    bodyOverflow: document.body.style.overflow,
    dialogs: document.querySelectorAll('[role="dialog"]').length,
  }));
  expect(state.bodyOverflow).not.toBe('hidden');
  expect(state.dialogs).toBe(0);
}
