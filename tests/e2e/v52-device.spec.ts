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
  await page.waitForFunction(() => !!localStorage.getItem('gmx:demo:v1:demo-sme')); // the store writes after mount
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('gmx:demo:v1:demo-sme')!).meta.revision);
  await page.getByTestId('device-switch-dual').click();
  await expect(page.getByTestId('dual-view')).toBeVisible();
  await expect(page.getByLabel('목록 검색').first()).toHaveValue('가온');
  await page.getByTestId('device-exit').click();
  await expect(page.getByLabel('목록 검색').first()).toHaveValue('가온');
  await page.waitForFunction(() => !!localStorage.getItem('gmx:demo:v1:demo-sme')); // the store writes after mount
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
  // the same number of options once the screen has rendered (the device options mount after the shell)
  expect(drawer).toBeGreaterThanOrEqual(18);
  await expect(page.locator('[data-testid="screen-settings"] [role="radio"], [data-testid="screen-settings"] [role="tab"]')).toHaveCount(drawer);
});

test('red team P1: Back walks through history in a preview (no ping-pong between host and frame)', async ({ page }) => {
  await freshStart(page);
  await page.goto('/gm/ax');
  await page.getByTestId('device-switch-mobile').click();
  const frame = page.frameLocator('[data-testid="device-frame"]');
  await expect(frame.getByTestId('mobile-menu')).toBeVisible();
  // navigate INSIDE the frame twice
  await frame.getByTestId('mobile-more').click();
  await frame.getByTestId('drawer-nav-planning').click();
  await expect(page).toHaveURL(/\/gm\/ax\/planning$/);
  await frame.getByTestId('mobile-more').click();
  await frame.getByTestId('drawer-nav-coach').click();
  await expect(page).toHaveURL(/\/gm\/ax\/coach$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/gm\/ax\/planning$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/gm\/ax$/);
  await expect(frame.getByRole('heading', { name: 'R&D·생산 통합 대시보드' })).toBeVisible();
  // and the host side: navigate on the host in PC+모바일, back returns, the frame follows
  await page.getByTestId('host-device-switch-dual').click();
  await page.getByTestId('nav-inventory').click();
  await expect(frame.getByRole('heading', { name: '원재료·재고' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/gm\/ax$/);
  await expect(frame.getByRole('heading', { name: 'R&D·생산 통합 대시보드' })).toBeVisible();
});

test('red team P1: in PC+모바일 the app header and the phone frame stay BELOW the preview bar after scrolling (1024–1440px)', async ({ browser }) => {
  for (const width of [1024, 1280, 1440]) {
    const ctx = await browser.newContext({ viewport: { width, height: 860 } });
    const page = await ctx.newPage();
    await freshStart(page);
    await page.goto('/sme/ax/inventory');
    await page.getByTestId('open-settings').click();
    await page.getByTestId('ss-device-switch-dual').click();
    await expect(page.getByTestId('dual-view')).toBeVisible();
    await page.mouse.move(width / 3, 500);
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => {
      const bar = document.querySelector('[data-testid=device-host-bar]')!.getBoundingClientRect();
      const hdr = document.querySelector('[data-testid=ax-header]')!.getBoundingClientRect();
      const frame = document.querySelector('[data-testid=device-frame]')!.getBoundingClientRect();
      const gear = document.querySelector('[data-testid=ax-header] [data-testid=open-settings]')!.getBoundingClientRect();
      const pane = document.querySelector('[data-dual=true]')!.getBoundingClientRect();
      return { barBottom: bar.bottom, hdrTop: hdr.top, frameTop: frame.top, gearRight: gear.right, paneRight: pane.right, gearW: gear.width };
    });
    expect(m.hdrTop, `${width}: header under bar`).toBeGreaterThanOrEqual(m.barBottom - 1);
    expect(m.frameTop, `${width}: frame under bar`).toBeGreaterThanOrEqual(m.barBottom - 1);
    expect(m.gearRight, `${width}: settings gear cut off`).toBeLessThanOrEqual(m.paneRight + 1);
    expect(m.gearW).toBeGreaterThan(30);
    await ctx.close();
  }
});

test('red team P2: switching 모바일 → PC+모바일 keeps the frame (no reload: input typed inside survives); the demo course stays visible', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/customers');
  await page.getByTestId('device-switch-mobile').click();
  const frame = page.frameLocator('[data-testid="device-frame"]');
  await frame.getByLabel('목록 검색').first().fill('가온');
  await page.getByTestId('host-device-switch-dual').click();
  await expect(page.getByTestId('dual-view')).toBeVisible();
  await expect(frame.getByLabel('목록 검색').first()).toHaveValue('가온');
  // demo course runner (host level) is visible while previewing
  await page.evaluate(() => sessionStorage.setItem('gmx:course:v1', JSON.stringify({ slug: 'sme', step: 0 })));
  await page.getByTestId('host-device-switch-mobile').click();
  await page.reload();
  await expect(page.getByTestId('mobile-stage')).toBeVisible();
  await expect(page.getByTestId('course-runner')).toBeVisible();
});

test('re-review P1: buttons in the shared settings panel really navigate (close first, then go); one Back returns', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax');
  await page.goto('/sme/ax/inventory');
  await page.getByTestId('open-settings').click();
  await page.getByTestId('settings-drawer').getByRole('button', { name: '시연·도입 가이드' }).click();
  await expect(page).toHaveURL(/\/sme\/ax\/guide$/);
  await expect(page.getByTestId('settings-drawer')).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/sme\/ax\/inventory$/);
  await page.getByTestId('open-settings').click();
  await page.getByTestId('ss-tour').click();
  await expect(page).toHaveURL(/\/sme\/ax$/);
  await expect(page.getByTestId('tour')).toHaveCount(1); // the tour container itself has no box; its steps are fixed children
  await expect(page.getByTestId('tour')).toContainText('업무 순서대로 묶은 메뉴');
  await page.keyboard.press('Escape');
  await page.goto('/sme/portal/products');
  await page.getByTestId('portal-settings').click();
  await page.getByTestId('settings-drawer').getByRole('button', { name: '담당자에게 문의' }).click();
  await expect(page).toHaveURL(/\/sme\/portal\/request\/inquiry$/);
});

test('re-review N2/N3: double-click on X goes back only once; switching AX ↔ portal INSIDE a preview frame sticks', async ({ page }) => {
  await freshStart(page);
  await page.goto('/gm/ax/inventory');
  await page.goto('/gm/ax/planning');
  await page.getByTestId('open-settings').click();
  await expect(page.getByTestId('settings-drawer')).toBeVisible();
  await page.getByTestId('settings-drawer').getByLabel('닫기').dblclick();
  await expect(page.getByTestId('settings-drawer')).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(page).toHaveURL(/\/gm\/ax\/planning$/);
  // surface switch inside the 390px frame
  await page.getByTestId('device-switch-mobile').click();
  const frame = page.frameLocator('[data-testid="device-frame"]');
  await frame.getByTestId('mobile-more').click();
  await frame.getByTestId('drawer-to-portal').click();
  await expect(page).toHaveURL(/\/gm\/portal$/);
  await expect(frame.getByTestId('portal-header')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/gm\/portal$/);
  await frame.getByTestId('portal-more').click();
  await frame.getByTestId('drawer-to-ax').click();
  await expect(page).toHaveURL(/\/gm\/ax$/);
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/gm\/ax$/);
  // closing the preview gives focus back to the page
  await page.getByTestId('device-exit').click();
  await expect(page.locator('#main')).toBeFocused();
});
