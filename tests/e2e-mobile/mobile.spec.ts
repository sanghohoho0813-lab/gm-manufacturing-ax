import { expect, test, type Browser, type Page } from '@playwright/test';
import { freshStart, noHorizontalOverflow, watchErrors } from '../e2e/helpers';

/**
 * v5.2 Q18–Q23 in a REAL mobile context (Pixel 7 descriptor: isMobile, hasTouch, mobile UA, DPR).
 * This is not the desktop 390px iframe preview (that is tested in tests/e2e). Real Android/iOS
 * hardware and in-app browsers are NOT covered here (QA_REPORT: NOT RUN).
 */

const CLOCK = /^\d{4}\.\d{2}\.\d{2} \([일월화수목금토]\)\s*\d{2}:\d{2}:\d{2}$/;

async function asRole(page: Page, slug: 'sme' | 'gm', surface: 'ax' | 'portal', memberId: string) {
  await page.evaluate(([s, f, m]) => localStorage.setItem(`gmx:session:v1:${s}:${f}`, m), [slug, surface, memberId] as const);
}

async function clockText(page: Page, scope: string): Promise<string> {
  return (await page.locator(`${scope} [data-testid="header-clock"]`).innerText()).replace(/\s+/g, ' ').trim();
}

/** Menu items of the PC sidebar for a role (desktop context), in order. */
async function desktopMenu(browser: Browser, slug: 'sme' | 'gm', memberId: string): Promise<string[]> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  await freshStart(p);
  await asRole(p, slug, 'ax', memberId);
  await p.goto(`/${slug}/ax`);
  await expect(p.locator('nav[aria-label="주요 메뉴"] [data-nav-item]').first()).toBeVisible();
  const items = await p.locator('nav[aria-label="주요 메뉴"] [data-nav-item]').evaluateAll((els) => els.map((e) => e.getAttribute('data-nav-item')!));
  await ctx.close();
  return items;
}

test('Q20: AX and portal headers show date, weekday and HH:mm:ss at 360/390/430px, ticking, never cut, real data mode', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  for (const width of [360, 390, 430]) {
    await page.setViewportSize({ width, height: 800 });
    for (const [url, scope] of [['/sme/ax', '[data-testid="ax-mobile-header"]'], ['/gm/portal', '[data-testid="portal-header"]']] as const) {
      await page.goto(url);
      const clock = page.locator(`${scope} [data-testid="header-clock"]`);
      await expect(clock).toBeVisible();
      await expect.poll(() => clockText(page, scope)).toMatch(CLOCK);
      const first = await clockText(page, scope);
      await expect.poll(() => clockText(page, scope), { timeout: 3000 }).not.toBe(first);
      // fully inside the viewport and not truncated
      const ok = await clock.evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth && el.scrollWidth <= Math.ceil(r.width) + 1; });
      expect(ok, `${url} ${width}px clock clipped`).toBe(true);
      // the header is sticky: still visible after scrolling
      await page.mouse.wheel(0, 1500);
      await expect(clock).toBeInViewport();
      await expect(page.locator(`${scope} [data-testid="data-mode"]`).first()).toContainText('DEMO');
      await noHorizontalOverflow(page);
    }
  }
  expect(errors).toEqual([]);
});

test('Q21: hamburger and bottom "전체" open the SAME left drawer; same order/permissions as the PC sidebar; current item; close by X/Esc/back', async ({ page, browser }) => {
  for (const [slug, memberId] of [['sme', 'sme_u_owner'], ['sme', 'sme_u_prod'], ['gm', 'gm_u_res'], ['gm', 'gm_u_qc']] as const) {
    const pc = await desktopMenu(browser, slug, memberId);
    await freshStart(page);
    await asRole(page, slug, 'ax', memberId);
    await page.goto(`/${slug}/ax/planning`);
    for (const opener of ['mobile-menu', 'mobile-more']) {
      await page.getByTestId(opener).click();
      const panel = page.locator('[data-testid="mobile-drawer"] [data-side="left"]');
      await expect(panel).toBeVisible();
      const box = (await panel.boundingBox())!;
      const vp = page.viewportSize()!;
      expect(box.x, 'drawer starts at the left edge').toBeLessThanOrEqual(1);
      expect(box.y, 'drawer is full height, not a bottom sheet').toBeLessThanOrEqual(1);
      expect(box.height).toBeGreaterThan(vp.height * 0.9);
      expect(box.width).toBeLessThanOrEqual(Math.min(vp.width * 0.88, 340) + 1);
      const mobile = await page.locator('[data-testid="mobile-drawer"] [data-nav-item]').evaluateAll((els) => els.map((e) => e.getAttribute('data-nav-item')!));
      expect(mobile, `${memberId} menu order/permissions`).toEqual(pc);
      await expect(page.locator('[data-testid="mobile-drawer"] [aria-current="page"]')).toHaveAttribute('data-nav-item', 'planning');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('mobile-drawer')).toHaveCount(0);
    }
  }
  // back button closes the menu and stays on the page; focus returns to the opener; last item reachable
  await freshStart(page);
  await page.goto('/sme/ax/planning');
  await page.getByTestId('mobile-menu').click();
  await expect(page.getByTestId('mobile-drawer')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('mobile-drawer')).toHaveCount(0);
  await expect(page).toHaveURL(/\/sme\/ax\/planning$/);
  await expect(page.getByTestId('mobile-menu')).toBeFocused();
  await page.getByTestId('mobile-more').click();
  const last = page.locator('[data-testid="mobile-drawer"] [data-nav-item]').last();
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect(page.getByTestId('mobile-drawer')).toHaveCount(0);
  await expect(page).toHaveURL(/\/sme\/ax\/settings$/);
  // one back press returns to the previous page (no leftover menu history entry)
  await page.goBack();
  await expect(page).toHaveURL(/\/sme\/ax\/planning$/);
});

test('Q21: the portal menu is also a left drawer from both entries and holds every PC portal entry', async ({ page }) => {
  await freshStart(page);
  await page.goto('/gm/portal/products');
  for (const opener of ['portal-menu', 'portal-more']) {
    await page.getByTestId(opener).click();
    const panel = page.locator('[data-testid="portal-drawer"] [data-side="left"]');
    await expect(panel).toBeVisible();
    expect((await panel.boundingBox())!.x).toBeLessThanOrEqual(1);
    for (const id of ['pdrawer-home', 'pdrawer-products', 'pdrawer-finder', 'pdrawer-documents', 'pdrawer-my', 'pdrawer-future', 'drawer-settings', 'drawer-customer-switch', 'drawer-to-ax', 'drawer-portal-to-select']) {
      await expect(page.getByTestId(id), id).toBeVisible();
    }
    await expect(page.getByTestId('pdrawer-products')).toHaveAttribute('aria-current', 'page');
    await page.getByTestId('nav-drawer-close').click();
    await expect(page.getByTestId('portal-drawer')).toHaveCount(0);
  }
});

test('Q19: on a phone every device view is selectable and the way back never disappears (incl. reload, frame request, rotation)', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax/inventory');
  // 1 tap to settings, 1 tap to a view
  await page.getByTestId('mobile-settings').click();
  await page.getByTestId('ss-device-switch-pc').click();
  await expect(page.getByTestId('pc-stage')).toBeVisible();
  const pcFrame = page.frameLocator('[data-testid="device-frame-pc"]');
  await expect(pcFrame.getByRole('heading', { name: '원재료·재고' })).toBeVisible(); // same route
  expect(await page.locator('[data-testid="device-frame-pc"]').evaluate((el: HTMLIFrameElement) => el.contentWindow!.innerWidth)).toBe(1280);
  await expect(page.getByTestId('device-exit')).toBeVisible();
  await noHorizontalOverflow(page);
  // reload keeps the mode AND the controls
  await page.reload();
  await expect(page.getByTestId('pc-stage')).toBeVisible();
  await expect(page.getByTestId('host-device-switch')).toBeVisible();
  // PC → PC+모바일 (compare, says it is tabs) → 모바일 (= actual) → PC → exit
  await page.getByTestId('host-device-switch-dual').click();
  await expect(page.getByTestId('compare-stage')).toBeVisible();
  await expect(page.getByTestId('device-host-label')).toContainText('탭');
  await page.getByTestId('compare-tab-mobile').click();
  await expect(page.frameLocator('[data-testid="device-frame"]').getByRole('heading', { name: '원재료·재고' })).toBeVisible();
  await page.getByTestId('host-device-switch-mobile').click();
  await expect(page.getByTestId('ax-mobile-header')).toBeVisible();
  await page.getByTestId('mobile-settings').click();
  await page.getByTestId('ss-device-switch-pc').click();
  await expect(page.getByTestId('pc-stage')).toBeVisible();
  // a choice made INSIDE the preview goes to the host (no nested preview): the frame's own settings
  await pcFrame.getByTestId('open-settings').click();
  await pcFrame.getByTestId('ss-device-switch-mobile').click();
  await expect(page.getByTestId('pc-stage')).toHaveCount(0);
  await expect(page.getByTestId('ax-mobile-header')).toBeVisible();
  // rotation (landscape phone, still < 1024px) keeps the controls
  await page.getByTestId('mobile-settings').click();
  await page.getByTestId('ss-device-switch-dual').click();
  await page.setViewportSize({ width: 915, height: 412 });
  await expect(page.getByTestId('compare-stage')).toBeVisible();
  await expect(page.getByTestId('device-exit')).toBeVisible();
  await page.getByTestId('device-exit').click();
  await expect(page.getByTestId('compare-stage')).toHaveCount(0);
  await page.setViewportSize({ width: 412, height: 915 });
  // a stale or broken stored value never traps the user
  await page.evaluate(() => localStorage.setItem('gmx:prefs:v1', JSON.stringify({ deviceView: 'bogus' })));
  await page.reload();
  await expect(page.getByTestId('ax-mobile-header')).toBeVisible();
  // a preview URL opened directly (?frame=mobile) is a normal page with its menu and settings
  await page.goto('/sme/ax?frame=mobile');
  await expect(page.getByTestId('mobile-settings')).toBeVisible();
  await expect(page.getByTestId('mobile-menu')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Q19: portal on a phone — device views and the way back work the same', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/portal/products');
  await page.getByTestId('portal-settings').click();
  await page.getByTestId('ss-device-switch-pc').click();
  await expect(page.getByTestId('pc-stage')).toBeVisible();
  await expect(page.frameLocator('[data-testid="device-frame-pc"]').getByTestId('portal-header')).toBeVisible();
  await page.getByTestId('device-exit').click();
  await expect(page.getByTestId('portal-header')).toBeVisible();
});

test('Q22: the same screen settings on phone and PC (AX + portal); view colours, icons and aria are distinct', async ({ page, browser }) => {
  const optionIds = async (p: Page) => p.locator('[data-testid="screen-settings"] [data-testid]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!).filter((id) => /^ss-/.test(id)).sort());
  await freshStart(page);
  await page.goto('/sme/ax');
  await page.getByTestId('mobile-settings').click();
  const mobileAx = await optionIds(page);
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const dp = await desk.newPage();
  await freshStart(dp);
  await dp.goto('/sme/ax');
  await dp.getByTestId('open-settings').click();
  expect(mobileAx).toEqual(await optionIds(dp));
  for (const id of ['ss-view-toggle-standard', 'ss-view-toggle-simple', 'ss-device-switch-auto', 'ss-device-switch-pc', 'ss-device-switch-mobile', 'ss-device-switch-dual', 'ss-theme-t1', 'ss-theme-t7', 'ss-font-scale', 'ss-motion', 'ss-tour']) expect(mobileAx, id).toContain(id);
  // portal: same option set as AX except the AX-only help entry
  await page.goto('/sme/portal');
  await page.getByTestId('portal-settings').click();
  const mobilePortal = await optionIds(page);
  expect(mobilePortal).toEqual(mobileAx.filter((x) => x !== 'ss-tour'));
  await dp.goto('/sme/portal');
  await dp.getByTestId('portal-settings').click();
  expect(await optionIds(dp)).toEqual(mobilePortal);
  await desk.close();
  // settings really apply on the phone
  await page.getByTestId('ss-theme-t4').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 't4');
  await page.getByTestId('ss-font-scale').getByRole('tab', { name: '크게' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-font', 'lg');
  // 기본 = soft blue, 간편 = soft mint; selected = background + ring + check + aria-checked (not colour alone)
  const std = page.getByTestId('ss-view-toggle-standard');
  const simple = page.getByTestId('ss-view-toggle-simple');
  await expect(std).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => std.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(234, 241, 255)');
  await simple.click();
  await expect(simple).toHaveAttribute('aria-checked', 'true');
  await expect(std).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => simple.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(229, 245, 239)');
  expect(await simple.locator('svg').count()).toBeGreaterThanOrEqual(2); // mode icon + check
  await expect(page.locator('html')).toHaveAttribute('data-view', 'simple');
});

test('Q18: business on a real phone — customer requests a quote, staff (switched in the full menu) sees it and a worker records a step', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/portal');
  await page.getByTestId('portal-more').click();
  await page.getByTestId('pdrawer-cta').or(page.getByTestId('pdrawer-request-quote')).first().click();
  await expect(page).toHaveURL(/\/sme\/portal\/request\/quote/);
  await page.getByTestId('req-product-0').selectOption('sme_pr110');
  await page.getByTestId('req-qty-0').fill('500');
  await page.getByTestId('req-message').fill('모바일 견적 요청');
  await page.getByTestId('req-submit').click();
  await expect(page.getByTestId('request-done')).toBeVisible();
  const code = (await page.getByTestId('request-done').locator('b').textContent())!.trim();
  // to the AX from the full menu, switch role there, open the inbox from the bottom bar
  await page.getByTestId('portal-more').click();
  await page.getByTestId('drawer-to-ax').click();
  await page.waitForURL(/\/sme\/ax/);
  await page.getByTestId('mobile-more').click();
  await page.locator('[data-testid="mobile-drawer"] [data-testid="role-switch"]').selectOption('sme_u_sales');
  await page.keyboard.press('Escape');
  await page.locator('nav[aria-label="하단 메뉴"]').getByText('요청·주문').click();
  await expect(page).toHaveURL(/\/sme\/ax\/requests/);
  // the PC table is in the DOM but hidden on a phone: act on the visible card
  await page.getByTestId('requests-table').getByText(code).locator('visible=true').first().click();
  await expect(page.getByTestId('req-receive')).toBeVisible();
  // worker: open an in-progress work order and record a step
  await page.getByTestId('mobile-more').click();
  await page.locator('[data-testid="mobile-drawer"] [data-testid="role-switch"]').selectOption('sme_u_prod');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !!localStorage.getItem('gmx:demo:v1:demo-sme')); // the store writes after mount
  const wo = await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('gmx:demo:v1:demo-sme')!); return Object.values(d.workOrders as Record<string, { id: string; status: string }>).find((w) => w.status === 'in_progress')!.id; });
  await page.goto(`/sme/ax/work-orders/${wo}`);
  await expect(page.getByTestId('step-form')).toBeVisible();
  await page.getByTestId('step-submit').click();
  await expect(page.getByText(/실적을 저장했습니다/).first()).toBeVisible();
  // the PC table's column sort exists on the phone as a select
  await page.goto('/sme/ax/planning?tab=workorders');
  await expect(page.getByTestId('wo-table-mobile-sort')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Q18: PC-only entry points are reachable on a phone (tour, AI, portal link, company switch, role, theme, demo customer, future)', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax');
  await expect(page.getByTestId('start-tour')).toBeVisible();
  await expect(page.getByTestId('ai-dashboard')).toBeVisible();
  await page.getByTestId('mobile-menu').click();
  for (const id of ['role-switch', 'drawer-to-portal', 'drawer-to-select', 'drawer-settings', 'drawer-location']) await expect(page.locator(`[data-testid="mobile-drawer"] [data-testid="${id}"]`), id).toBeVisible();
  await page.keyboard.press('Escape');
  // the tour points at the menu button for items that live in the full menu on a phone
  await page.getByTestId('start-tour').click();
  await expect(page.getByTestId('tour-in-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  // breadcrumb shows the group on a phone
  await page.goto('/sme/ax/planning');
  await expect(page.getByTestId('breadcrumb')).toContainText('운영');
  await page.goto('/sme/portal');
  await page.getByTestId('portal-more').click();
  await page.getByTestId('pdrawer-future').click();
  await expect(page.getByTestId('future-sheet')).toBeVisible();
});

test('Q23: 360/390/430/768px with large text and the simple view — no page overflow, header and bottom bar usable', async ({ page }) => {
  await freshStart(page);
  await page.evaluate(() => localStorage.setItem('gmx:prefs:v1', JSON.stringify({ font: 'lg', view: 'simple', theme: 't6' })));
  const routes = ['/sme/ax', '/sme/ax/requests', '/sme/ax/planning', '/sme/ax/inventory', '/sme/ax/quality', '/gm/ax/rnd', '/gm/ax/formulation', '/sme/portal', '/sme/portal/products', '/sme/portal/my', '/gm/portal/finder'];
  for (const width of [360, 390, 430, 768]) {
    await page.setViewportSize({ width, height: 800 });
    for (const r of routes) {
      await page.goto(r);
      await expect(page.locator('main')).toBeVisible();
      await noHorizontalOverflow(page);
      // touch targets of the menu entries are at least 44px
      const opener = r.includes('/ax') ? page.getByTestId('mobile-menu') : page.getByTestId('portal-menu');
      const b = (await opener.boundingBox())!;
      expect(b.height, `${r} menu button height`).toBeGreaterThanOrEqual(44);
    }
  }
});

test('red team: phone PC preview fits the screen (no outer scroll) and its header stays usable', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/inventory');
  await page.getByTestId('mobile-settings').click();
  await page.getByTestId('ss-device-switch-pc').click();
  await expect(page.getByTestId('pc-stage')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(2);
  const bar = (await page.getByTestId('device-host-bar').boundingBox())!;
  expect(bar.height, 'compact preview bar on a phone').toBeLessThanOrEqual(140);
  const frame = page.frameLocator('[data-testid="device-frame-pc"]');
  await frame.getByTestId('open-settings').click();
  await expect(frame.getByTestId('ss-device-switch-auto')).toBeVisible();
});

test('red team: settings opened from the full menu close with ONE Back; touch targets ≥ 44px', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax');
  await page.getByTestId('mobile-more').click();
  await page.getByTestId('drawer-nav-inventory').click();
  await expect(page).toHaveURL(/\/sme\/ax\/inventory$/);
  await page.getByTestId('mobile-menu').click();
  await page.getByTestId('drawer-settings').click();
  await expect(page.getByTestId('settings-drawer')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('settings-drawer')).toHaveCount(0);
  await expect(page).toHaveURL(/\/sme\/ax\/inventory$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/sme\/ax$/);
  for (const [url, ids] of [['/sme/ax', ['mobile-menu', 'mobile-settings', 'mobile-more']], ['/sme/portal', ['portal-menu', 'portal-settings', 'portal-more']]] as const) {
    await page.goto(url);
    for (const id of ids) {
      const b = (await page.getByTestId(id).boundingBox())!;
      expect(Math.min(b.width, b.height), `${url} ${id}`).toBeGreaterThanOrEqual(44);
    }
  }
  // portal: 향후 확장 from the menu also leaves no extra Back step
  await page.goto('/sme/portal/products');
  await page.getByTestId('portal-more').click();
  await page.getByTestId('pdrawer-future').click();
  await expect(page.getByTestId('future-sheet')).toBeVisible();
  await page.getByLabel('닫기').last().click();
  await page.goBack();
  await expect(page).toHaveURL(/\/sme\/portal$/);
});

test('v5.3 UX: detail screens keep their actions in a bar just above the bottom menu while scrolling (one set of buttons)', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/requests');
  await page.waitForFunction(() => !!localStorage.getItem('gmx:demo:v1:demo-sme')); // the store writes after mount
  const ids = await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('gmx:demo:v1:demo-sme')!);
    const q = Object.values(d.quotes as Record<string, { id: string; status: string }>).find((x) => x.status === 'draft')!.id;
    const o = Object.values(d.orders as Record<string, { id: string; status: string }>).find((x) => x.status === 'placed' || x.status === 'confirmed')!.id;
    return { q, o };
  });
  for (const url of [`/sme/ax/quotes/${ids.q}`, `/sme/ax/orders/${ids.o}`]) {
    await page.goto(url);
    const bar = page.getByTestId('page-actions');
    await expect(bar).toBeVisible();
    await page.mouse.wheel(0, 1500);
    await page.waitForTimeout(300);
    await expect(bar).toBeInViewport();
    const m = await page.evaluate(() => {
      const a = document.querySelector('[data-testid=page-actions]')!.getBoundingClientRect();
      const n = document.querySelector('nav[aria-label="하단 메뉴"]')!.getBoundingClientRect();
      return { gap: Math.abs(n.top - a.bottom), buttons: document.querySelectorAll('[data-testid=page-actions] button').length };
    });
    expect(m.gap, `${url}: bar sits on the bottom menu`).toBeLessThanOrEqual(2);
    expect(m.buttons).toBeGreaterThan(0);
    // the last content is not hidden behind the bar
    await page.mouse.wheel(0, 20000);
    await page.waitForTimeout(300);
    const covered = await page.evaluate(() => {
      const w = document.querySelector('[aria-label="제작 표시"]')!.getBoundingClientRect();
      const a = document.querySelector('[data-testid=page-actions]')!.getBoundingClientRect();
      return w.bottom > a.top;
    });
    expect(covered, `${url}: footer hidden behind the bar`).toBe(false);
  }
  // the quote's own button works from the bar; the destructive cancel is not in the bar
  await page.goto(`/sme/ax/quotes/${ids.q}`);
  await expect(page.getByTestId('quote-submit')).toBeVisible();
  await expect(page.getByTestId('page-actions').getByTestId('quote-cancel')).toHaveCount(0);
});

test('v5.3 regression: every AX menu screen (standard view) and the portal fit a phone — no page overflow, no zoom-out, bottom menu clickable', async ({ page }) => {
  for (const [slug, memberId] of [['sme', 'sme_u_owner'], ['sme', 'sme_u_prod'], ['gm', 'gm_u_owner'], ['gm', 'gm_u_res']] as const) {
    await freshStart(page);
    await asRole(page, slug, 'ax', memberId);
    await page.goto(`/${slug}/ax`);
    await page.getByTestId('mobile-menu').click();
    const hrefs = await page.locator('[data-testid="mobile-drawer"] a[data-nav-item]').evaluateAll((els) => els.map((e) => (e as HTMLAnchorElement).getAttribute('href')!));
    await page.keyboard.press('Escape');
    expect(hrefs.length).toBeGreaterThan(3);
    for (const h of hrefs) {
      await page.goto(h);
      await expect(page.locator('main')).toBeVisible();
      await page.waitForTimeout(150);
      await noHorizontalOverflow(page);
      // the bottom "전체" is really clickable (nothing of the page lies over it)
      await page.getByTestId('mobile-more').click({ timeout: 5000 });
      await expect(page.getByTestId('mobile-drawer')).toBeVisible();
      await page.keyboard.press('Escape');
    }
  }
  for (const r of ['/sme/portal', '/gm/portal', '/sme/portal/products', '/gm/portal/finder', '/sme/portal/my', '/sme/portal/request/quote']) {
    await page.goto(r);
    await expect(page.locator('main')).toBeVisible();
    await noHorizontalOverflow(page);
  }
});

test('v5.3 UX on a phone: compact progress, the quote decision in the action bar, "내 작업" rows ≥ 44px, portal demo tools in the menu', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/requests');
  await page.waitForFunction(() => !!localStorage.getItem('gmx:demo:v1:demo-sme')); // the store writes after mount
  const ids = await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('gmx:demo:v1:demo-sme')!);
    return {
      q: Object.values(d.quotes as Record<string, { id: string; status: string }>).find((x) => x.status === 'draft')!.id,
      o: Object.values(d.orders as Record<string, { id: string; status: string }>).find((x) => ['confirmed', 'in_production'].includes(x.status))!.id,
    };
  });
  // progress: on a phone the compact form (now/next, n of N) is shown instead of a row of chips
  await page.goto(`/sme/ax/orders/${ids.o}`);
  await expect(page.getByTestId('order-progress-compact')).toBeVisible();
  await expect(page.getByTestId('order-progress-compact')).toContainText(/지금:/);
  await expect(page.getByTestId('order-progress').locator('ol')).toBeHidden();
  await expect(page.getByTestId('order-next')).toBeVisible();
  await noHorizontalOverflow(page);
  // the quote's decision is readable next to its buttons while scrolling
  await page.goto(`/sme/ax/quotes/${ids.q}`);
  const short = page.getByTestId('quote-decision-short');
  await expect(short).toBeVisible();
  await expect(short).toContainText(/마진|납기/);
  await page.mouse.wheel(0, 1500);
  await expect(short).toBeInViewport();
  // production: own work first, big rows
  await asRole(page, 'sme', 'ax', 'sme_u_prod');
  await page.goto('/sme/ax');
  await expect(page.getByTestId('my-work')).toBeVisible();
  for (const b of await page.getByTestId('my-work-open').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // portal: one bar less on a phone; the DEMO disclosure stays in the header; customer switch lives in the menu
  await page.goto('/sme/portal');
  await expect(page.getByTestId('portal-demo-bar')).toBeHidden();
  await expect(page.getByTestId('portal-header').getByTestId('data-mode')).toContainText('DEMO');
  await page.getByTestId('portal-menu').click();
  const sw = page.getByTestId('drawer-customer-switch');
  await expect(sw).toBeVisible();
  const current = await sw.inputValue();
  const other = await sw.locator('option').evaluateAll((os, cur) => os.map((o) => ({ v: (o as HTMLOptionElement).value, t: o.textContent ?? '' })).find((o) => o.v !== cur)!, current);
  await sw.selectOption(other.v);
  await expect(page.getByTestId('drawer-top')).toContainText(other.t.split(' ')[0]);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('portal-drawer')).toHaveCount(0);
  await noHorizontalOverflow(page);
});

test('red team v5.3: the demo-course card sits above the phone action bar (never covers the page buttons); the bar keeps 44px targets', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/requests');
  await page.waitForFunction(() => !!localStorage.getItem('gmx:demo:v1:demo-sme')); // the store writes after mount
  const q = await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('gmx:demo:v1:demo-sme')!);
    return Object.values(d.quotes as Record<string, { id: string; status: string }>).find((x) => x.status === 'draft')!.id;
  });
  await page.evaluate(() => sessionStorage.setItem('gmx:course:v1', JSON.stringify({ slug: 'sme', step: 3, startedAt: Date.now() })));
  await page.goto(`/sme/ax/quotes/${q}`);
  const runner = page.getByTestId('course-runner');
  const bar = page.getByTestId('page-actions');
  await expect(runner).toBeVisible();
  await expect(bar).toBeVisible();
  for (const unfold of [false, true]) {
    if (unfold) await page.getByTestId('course-fold').click();
    await page.waitForTimeout(250);
    const m = await page.evaluate(() => {
      const r = document.querySelector('[data-testid=course-runner]')!.getBoundingClientRect();
      const a = document.querySelector('[data-testid=page-actions]')!.getBoundingClientRect();
      const small = [...document.querySelectorAll('[data-testid=page-actions] :is(button, a)')].filter((b) => (b as HTMLElement).offsetParent && b.getBoundingClientRect().height < 43.5).length;
      return { runnerBottom: r.bottom, barTop: a.top, small };
    });
    expect(m.runnerBottom, `course card above the action bar (unfolded=${unfold})`).toBeLessThanOrEqual(m.barTop + 1);
    expect(m.small, 'action bar buttons ≥ 44px').toBe(0);
  }
  await expect(page.getByTestId('quote-submit')).toBeInViewport();
});

test('v5.3 UX on a phone: the material finder brings its results into view (they sit below the long form)', async ({ page }) => {
  await freshStart(page);
  await page.goto('/gm/portal/finder');
  await expect(page.getByText('조건을 입력하고 ‘추천 보기’를 누르세요')).toBeVisible();
  await page.getByTestId('finder-heatResistC-min').fill('150');
  // the run button is at the end of the long form; the results area starts below the screen at that moment
  // put the run button at the bottom of the screen (above the bottom menu), as a user who just filled the form sees it
  await page.evaluate(() => { const b = document.querySelector('[data-testid=finder-run]')!; b.scrollIntoView({ block: 'end' }); window.scrollBy(0, 90); });
  const before = await page.getByTestId('finder-results-area').evaluate((el) => el.getBoundingClientRect().top / window.innerHeight);
  expect(before, 'precondition: results area is low on the screen').toBeGreaterThan(0.6);
  // tap where it is (a plain click() would let the test tool scroll the page first and hide the behaviour)
  await page.getByTestId('finder-run').dispatchEvent('click');
  await expect(page.getByTestId('finder-results')).toBeVisible();
  // wait for the (smooth) scroll to settle instead of a fixed delay, then check where the results landed
  const where = () => page.evaluate(() => {
    const top = document.querySelector('[data-testid=finder-results-area]')!.getBoundingClientRect().top;
    const header = document.querySelector('[data-testid=portal-header]')!.getBoundingClientRect().bottom;
    const atEnd = window.scrollY >= document.documentElement.scrollHeight - window.innerHeight - 2;
    return { top: Math.round(top), header: Math.round(header), ratio: top / window.innerHeight, atEnd };
  });
  await expect.poll(async () => { const a = (await where()).top; await page.waitForTimeout(150); return a === (await where()).top; }, { message: 'scroll settles', timeout: 5000 }).toBe(true);
  const w = await where();
  // brought up near the top — or as far as the page can scroll when the results are short
  expect(w.ratio < 0.35 || w.atEnd, `results are brought up into view (top ${w.ratio.toFixed(2)} of screen, at page end: ${w.atEnd})`).toBe(true);
  expect(w.ratio, 'results moved up from where they were').toBeLessThan(before);
  // …and not hidden under the fixed top header (clock + company bar)
  expect(w.top, `results start below the fixed header (${w.header}px)`).toBeGreaterThanOrEqual(w.header);
});

test('v5.3 UX on a phone: results halfway down the screen are also brought up (not left half visible), below the fixed header', async ({ page }) => {
  await freshStart(page);
  await page.goto('/gm/portal/finder');
  await page.getByTestId('finder-heatResistC-min').fill('150');
  // the results area starts around the middle of the screen (the form's end and the button are still in view)
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid=finder-results-area]')!;
    window.scrollBy(0, el.getBoundingClientRect().top - window.innerHeight * 0.5);
  });
  const before = await page.getByTestId('finder-results-area').evaluate((el) => el.getBoundingClientRect().top / window.innerHeight);
  expect(before, 'precondition: results start around the middle').toBeGreaterThan(0.4);
  expect(before).toBeLessThan(0.6);
  await page.getByTestId('finder-run').dispatchEvent('click');
  await expect(page.getByTestId('finder-results')).toBeVisible();
  const where = () => page.evaluate(() => {
    const top = document.querySelector('[data-testid=finder-results-area]')!.getBoundingClientRect().top;
    const header = document.querySelector('[data-testid=portal-header]')!.getBoundingClientRect().bottom;
    return { top: Math.round(top), header: Math.round(header), ratio: top / window.innerHeight };
  });
  await expect.poll(async () => { const a = (await where()).top; await page.waitForTimeout(150); return a === (await where()).top; }, { message: 'scroll settles', timeout: 5000 }).toBe(true);
  const w = await where();
  expect(w.ratio, 'results moved up toward the top').toBeLessThan(0.3);
  expect(w.top, `results start below the fixed header (${w.header}px)`).toBeGreaterThanOrEqual(w.header);
});

test('B-03 on a phone: split delivery with recorded consent is reachable and usable (same as PC), no horizontal overflow', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax');
  await page.waitForFunction(() => !!localStorage.getItem('gmx:demo:v1:demo-sme')); // the store writes after mount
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
  await page.goto(`/sme/ax/orders/${id}`);
  await page.getByTestId('split-open').tap();
  await expect(page.getByText('고객 동의 없이 분할 출하하지 않습니다')).toBeVisible();
  await expect(page.getByTestId('split-confirm')).toBeDisabled();
  await page.getByTestId('split-contact').fill('박구매 과장');
  await page.getByTestId('split-confirm').tap();
  await expect(page.getByTestId('split-consent')).toContainText('박구매 과장(전화)');
  // the ship action is in the phone's action bar
  const ship = page.getByTestId('order-ship');
  await expect(ship).toBeVisible();
  expect((await ship.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  await ship.tap();
  await page.getByTestId('tracking-input').fill('SPLIT-M1');
  await page.getByTestId('ship-confirm').tap();
  await expect(page.getByTestId('ship-progress')).toContainText('남은');
  await expect(page.getByTestId('order-next')).toContainText('부분 출하');
  await noHorizontalOverflow(page);
  // the customer agreed not to take the rest: close it on the phone too
  await page.getByTestId('rest-close-open').tap();
  await page.getByTestId('rest-contact').fill('박구매 과장');
  await page.getByTestId('rest-reason').fill('고객 라인 변경');
  await page.getByTestId('rest-confirm').tap();
  await expect(page.getByTestId('rest-closed-note')).toContainText('박구매 과장(전화)');
  await noHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test('B-16 on a phone: the owner reaches the AI call log from the left menu (설정 → AI 상태) and it fits the screen', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax');
  await page.getByTestId('ai-dashboard').first().tap();
  await expect(page.getByTestId('ai-headline')).toBeVisible(); // the result is in → the call is recorded
  await page.keyboard.press('Escape');
  // the same left menu as the PC sidebar → 설정 → the 'AI 상태' tab
  await page.getByTestId('mobile-menu').tap();
  const settings = page.locator('[data-testid="mobile-drawer"] [data-nav-item]').last();
  await settings.scrollIntoViewIfNeeded();
  await settings.tap();
  await expect(page).toHaveURL(/\/sme\/ax\/settings$/);
  await page.getByRole('tab', { name: 'AI 상태' }).tap();
  const log = page.getByTestId('ai-calls');
  await expect(log).toBeVisible();
  await expect(log).toContainText('AI 경영 브리핑');
  await expect(page.getByTestId('ai-burst-none')).toBeVisible();
  await noHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test('B-11 on a phone: the customer answers a sample with plain-language choices (large touch targets) and the researcher sees the focus', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/gm/ax');
  await page.waitForFunction(() => !!localStorage.getItem('gmx:demo:v1:demo-gm')); // the store writes after mount
  // a shipped second-round sample (as the researcher would send it from the project)
  await page.evaluate(() => {
    const key = 'gmx:demo:v1:demo-gm';
    const st = JSON.parse(localStorage.getItem(key)!);
    const ds = st.ds ?? st;
    const reqId = ds.projects.gm_prj_02.requestId;
    const now = new Date().toISOString();
    const seeded = Object.values(ds.samples)[0] as Record<string, unknown>;
    ds.samples.gm_smp_m1 = { ...seeded, id: 'gm_smp_m1', version: 1, createdAt: now, updatedAt: now, code: 'SMP-M-01', requestId: reqId, formulationId: 'gm_f430d2', qty: 3, status: 'shipped', shippedAt: now, feedback: null, feedbackNote: '', aspects: [], feedbackAt: null };
    localStorage.setItem(key, JSON.stringify(st));
  });
  await page.goto('/gm/portal/my?tab=samples');
  await page.getByTestId('portal-menu').tap();
  await page.getByTestId('drawer-customer-switch').selectOption('gm_cu_c07');
  await page.keyboard.press('Escape');
  await page.getByTestId('sample-ng-gm_smp_m1').tap();
  const chip = page.getByTestId('aspect-cure_slow');
  const box = await chip.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await chip.tap();
  await page.getByTestId('sample-feedback-send').tap();
  await expect(page.getByTestId('sample-feedback-sheet')).toHaveCount(0);
  await expect(page.getByTestId('sample-sent-gm_smp_m1')).toContainText('굳는 데 너무 오래 걸려요');
  await noHorizontalOverflow(page);
  await page.goto('/gm/ax/rnd/gm_prj_02');
  await page.getByTestId('mobile-menu').tap();
  await page.locator('[data-testid="mobile-drawer"] [data-testid="role-switch"]').selectOption('gm_u_res');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('project-feedback-focus')).toContainText('표면 경화시간 단축');
  await noHorizontalOverflow(page);
  expect(errors).toEqual([]);
});

test('B-03 follow-up on a phone: a prepared split shipment can be undone (same as PC), the dialog fits', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax');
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
  await page.goto(`/sme/ax/orders/${id}`);
  await page.getByTestId('split-open').tap();
  await expect(page.getByTestId('split-confirm')).toBeDisabled();
  await page.getByTestId('split-contact').fill('박구매 과장');
  await page.getByTestId('split-confirm').tap();
  await expect(page.getByTestId('split-consent')).toBeVisible();
  const undo = page.getByTestId('ship-unprepare');
  await undo.scrollIntoViewIfNeeded();
  expect((await undo.boundingBox())!.height).toBeGreaterThanOrEqual(36);
  await undo.tap();
  await page.getByTestId('unprepare-reason').fill('고객 요청으로 보류');
  await noHorizontalOverflow(page);
  await page.getByTestId('unprepare-confirm').tap();
  await expect(page.getByTestId('ship-unprepare')).toHaveCount(0);
  await expect(page.getByTestId('split-open')).toBeVisible();
  expect(errors).toEqual([]);
});

test('B-11 follow-up on a phone: staff record an evaluation given by phone (same dialog as PC), touch targets and fit', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/gm/ax/rnd/gm_prj_02');
  await page.getByTestId('mobile-more').click();
  await page.locator('[data-testid="mobile-drawer"] [data-testid="role-switch"]').selectOption('gm_u_res');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('project-sample-new')).toBeVisible();
  await page.getByTestId('project-sample-new').tap();
  await page.getByTestId('project-sample-save').tap();
  await expect(page.getByTestId('project-sample-sheet')).toHaveCount(0);
  await page.locator('[data-testid^="project-sample-ship-"]').tap();
  const rec = page.locator('[data-testid^="sample-record-SMP"]');
  await rec.scrollIntoViewIfNeeded();
  await rec.tap();
  const chip = page.getByTestId('sample-record-sheet').getByTestId('aspect-cure_slow');
  expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await chip.tap();
  await page.getByTestId('sample-record-contact').fill('김연구 책임');
  await noHorizontalOverflow(page);
  await page.getByTestId('sample-record-save').tap();
  await expect(page.getByTestId('sample-record-sheet')).toHaveCount(0);
  await expect(page.getByTestId('project-feedback')).toContainText('김연구 책임(전화) 전달');
  expect(errors).toEqual([]);
});

test('B-16 follow-up on a phone: the burst warning is on the dashboard (same as PC) and a long log shows 50 cards at a time', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax');
  await page.waitForFunction(() => !!localStorage.getItem('gmx:demo:v1:demo-sme'));
  await page.evaluate(() => {
    const now = Date.now();
    const old = Array.from({ length: 110 }, (_, i) => ({ id: `aic_l${i}`, at: new Date(now - (110 - i) * 3_600_000).toISOString(), memberId: 'sme_u_mgr', memberName: '시연 관리', role: 'manager', kind: 'dashboard', productIds: [], qtyBuckets: [], outcome: 'ok' }));
    const ranges = ['1', '2~4', '5~9', '10~19', '20~49', '50~99', '100~199', '200~499'];
    const sweep = ranges.map((q, i) => ({ id: `aic_t${i}`, at: new Date(now - (8 - i) * 30_000).toISOString(), memberId: 'sme_u_sales', memberName: '시연 영업', role: 'sales', kind: 'quote_analysis', productIds: ['sme_pr100'], qtyBuckets: [q], outcome: 'ok' }));
    localStorage.setItem('gmx:aiaudit:v1:demo-sme', JSON.stringify([...old, ...sweep]));
  });
  await page.reload();
  await expect(page.getByTestId('dashboard-ai-burst')).toContainText('시연 영업');
  await page.getByTestId('dashboard-ai-burst-open').tap();
  await expect(page).toHaveURL(/settings\?tab=ai/);
  // the phone shows cards, not the PC table: count the visible cards via the "n / total" line
  const more = page.getByTestId('ai-calls-table-more');
  await more.scrollIntoViewIfNeeded();
  expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByText('50 / 118건 표시')).toBeVisible();
  await more.tap();
  await expect(page.getByText('100 / 118건 표시')).toBeVisible();
  await noHorizontalOverflow(page);
  expect(errors).toEqual([]);
});
