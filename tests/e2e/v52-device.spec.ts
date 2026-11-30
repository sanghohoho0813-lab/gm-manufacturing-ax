import { expect, test, type Page } from '@playwright/test';
import { freshStart, noHorizontalOverflow, watchErrors } from './helpers';

/** v5.2 Q19/Q20 on a desktop (the 390px iframe here is a PREVIEW; real phones are tests/e2e-mobile). */

const CLOCK = /^\d{4}\.\d{2}\.\d{2} \([일월화수목금토]\)\s*\d{2}:\d{2}:\d{2}$/;
const stageOf = async (page: Page) => ((await page.getByTestId('dual-view').count()) ? 'dual' : (await page.getByTestId('mobile-stage').count()) ? 'mobile' : 'pc');

test('Q19: every start mode reaches every other mode and back; controls visible at each step; reload keeps mode and controls', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax/planning');
  const go = async (to: 'pc' | 'mobile' | 'dual') => {
    // in the real PC app the header switch is used; in a preview the host bar holds the same options
    const host = page.getByTestId(`host-device-switch-${to}`);
    if (await host.count()) await host.click();
    else await page.getByTestId(`device-switch-${to}`).click();
    await expect.poll(() => stageOf(page)).toBe(to);
    if (to !== 'pc') {
      await expect(page.getByTestId('device-exit')).toBeVisible();
      await expect(page.getByTestId('host-device-switch')).toBeVisible();
    } else {
      await expect(page.getByTestId('device-switch')).toBeVisible();
    }
  };
  const path: ('pc' | 'mobile' | 'dual')[] = ['mobile', 'dual', 'pc', 'dual', 'mobile', 'pc', 'mobile', 'pc'];
  for (const to of path) await go(to);
  // exit from both previews
  for (const v of ['mobile', 'dual'] as const) {
    await go(v);
    await page.reload();
    await expect.poll(() => stageOf(page)).toBe(v);
    await page.getByTestId('device-exit').click();
    await expect.poll(() => stageOf(page)).toBe('pc');
  }
  // a request from INSIDE the 390px frame (its settings) changes the host — no nested preview
  await go('mobile');
  const frame = page.frameLocator('[data-testid="device-frame"]');
  await expect(frame.getByTestId('mobile-settings')).toBeVisible();
  await expect(frame.getByTestId('device-host-bar')).toHaveCount(0);
  await frame.getByTestId('mobile-settings').click();
  await frame.getByTestId('ss-device-switch-dual').click();
  await expect.poll(() => stageOf(page)).toBe('dual');
  await expect(page.locator('iframe')).toHaveCount(1); // still one frame, no recursion
  // the route stays the same through all switches
  await expect(page).toHaveURL(/\/sme\/ax\/planning$/);
  await page.getByTestId('device-exit').click();
  expect(errors).toEqual([]);
});

test('Q19: switching device view keeps unsaved input and the open screen (no data loss, no duplicate command)', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/requests');
  await page.getByLabel('목록 검색').first().fill('가온');
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('gmx:demo:v1:demo-sme')!).meta.revision);
  await page.getByTestId('device-switch-dual').click();
  await expect(page.getByTestId('dual-view')).toBeVisible();
  await expect(page.getByLabel('목록 검색').first()).toHaveValue('가온');
  await page.getByTestId('device-exit').click();
  await expect(page.getByLabel('목록 검색').first()).toHaveValue('가온');
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('gmx:demo:v1:demo-sme')!).meta.revision);
  expect(after).toBe(before);
});

test('Q20: AX and portal desktop headers show the full date, weekday and seconds at 1024–1920px, ticking, no overflow', async ({ browser }) => {
  for (const width of [1024, 1280, 1440, 1920]) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await ctx.newPage();
    for (const [url, scope] of [['/sme/ax', '[data-testid="ax-header"]'], ['/gm/portal', '[data-testid="portal-header"]']] as const) {
      await page.goto(url);
      const clock = page.locator(`${scope} [data-testid="header-clock"]`);
      await expect(clock).toBeVisible();
      const read = async () => (await clock.innerText()).replace(/\s+/g, ' ').trim();
      await expect.poll(read).toMatch(CLOCK);
      const first = await read();
      await expect.poll(read, { timeout: 3000 }).not.toBe(first);
      const ok = await clock.evaluate((el) => { const r = el.getBoundingClientRect(); return r.width > 100 && r.right <= window.innerWidth && el.scrollWidth <= Math.ceil(r.width) + 1; });
      expect(ok, `${url} ${width}px`).toBe(true);
      const over = await page.locator(scope).evaluate((h) => h.scrollWidth - h.clientWidth);
      expect(over, `${url} header overflow at ${width}px`).toBeLessThanOrEqual(1);
      await expect(page.locator(`${scope} [data-testid="data-mode"]`).first()).toContainText('DEMO');
      await noHorizontalOverflow(page);
    }
    await ctx.close();
  }
});

test('Q22: desktop gear opens the shared settings; the AX settings screen renders the very same options', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax');
  await page.getByTestId('open-settings').click();
  await expect(page.getByTestId('settings-drawer')).toBeVisible();
  const drawer = await page.locator('[data-testid="screen-settings"] [role="radio"], [data-testid="screen-settings"] [role="tab"]').count();
  await page.keyboard.press('Escape');
  await page.goto('/sme/ax/settings');
  const route = await page.locator('[data-testid="screen-settings"] [role="radio"], [data-testid="screen-settings"] [role="tab"]').count();
  expect(route).toBe(drawer);
});
