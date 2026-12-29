import { expect, test, type Page } from '@playwright/test';
import { freshStart, setRole, watchErrors } from './helpers';

/**
 * Round 5 red-team regressions. Each test pins one finding so it cannot come back:
 * the screen must say what is really true (expired, already drafted, next step) and
 * must not show money to a role without the permission.
 */

type Demo = Record<string, Record<string, Record<string, unknown>>>;

/** Edit the stored DEMO data set and reload (the store re-reads localStorage on load). */
async function patchDemo(page: Page, slug: 'sme' | 'gm', fn: (d: Demo) => void) {
  await page.waitForFunction((s) => !!localStorage.getItem(`gmx:demo:v1:demo-${s}`), slug);
  await page.evaluate(([s, src]) => {
    const key = `gmx:demo:v1:demo-${s}`;
    const d = JSON.parse(localStorage.getItem(key)!);
    new Function('d', `(${src})(d)`)(d);
    localStorage.setItem(key, JSON.stringify(d));
  }, [slug, fn.toString()] as const);
  await page.reload();
}

async function demo<T>(page: Page, slug: 'sme' | 'gm', pick: (d: Demo) => T): Promise<T> {
  await page.waitForFunction((s) => !!localStorage.getItem(`gmx:demo:v1:demo-${s}`), slug);
  return page.evaluate(([s, fn]) => {
    const d = JSON.parse(localStorage.getItem(`gmx:demo:v1:demo-${s}`)!);
    return new Function('d', `return (${fn})(d)`)(d);
  }, [slug, pick.toString()] as const) as Promise<T>;
}

test('portal: an expired quote is not offered for acceptance — it is named as expired with a "다시 견적 요청" path', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/portal');
  await expect(page.getByTestId('portal-decide-quote').first()).toBeVisible();
  await patchDemo(page, 'sme', (d) => {
    for (const q of Object.values(d.quotes)) if (q.status === 'sent') q.validUntil = '2020-01-31';
  });
  const card = page.getByTestId('portal-decide');
  await expect(card.getByTestId('portal-decide-expired')).toBeVisible();
  await expect(card.getByTestId('portal-decide-expired')).toContainText('유효기간이 끝나 수락할 수 없습니다');
  await expect(card.getByTestId('portal-decide-quote')).toHaveCount(0);
  await card.getByTestId('portal-decide-requote').click();
  await expect(page).toHaveURL(/\/sme\/portal\/request\/quote\?product=/);
  // the My page agrees: no accept button, the status says 만료, no "결정할 견적"
  await page.goto('/sme/portal/my?tab=quotes');
  await expect(page.locator('[data-testid^="accept-"]')).toHaveCount(0);
  await expect(page.locator('[data-testid^="expired-"]').first()).toBeVisible();
  await expect(page.getByTestId('my-quotes')).toContainText('유효기간 만료');
  expect(errors).toEqual([]);
});

test('order: once the shipment is prepared, "다음 할 일" moves on to shipping it (not "출하를 준비하세요" again)', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax');
  const id = await demo(page, 'sme', (d) => {
    const shipped = Object.values(d.shipments).filter((s) => s.status === 'prepared').map((s) => s.orderId);
    return (Object.values(d.orders).find((o) => o.status === 'ready_to_ship' && shipped.includes(o.id)) ?? { id: null }).id as string | null;
  });
  expect(id, 'the demo data has a ready-to-ship order with a prepared shipment').not.toBeNull();
  await page.goto(`/sme/ax/orders/${id}`);
  await expect(page.getByTestId('order-next')).toContainText('출하 처리를 하세요');
  await expect(page.getByTestId('order-next')).not.toContainText('출하를 준비하세요');
  // the step has its button where the main actions live (header / phone action bar)
  await page.getByTestId('page-actions').getByTestId('order-ship').click();
  await expect(page.getByRole('dialog', { name: '출하 처리' })).toBeVisible();
});

test('quality "내 작업": a failed inspection comes first as "불량 처리" and opens the disposition dialog directly', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax');
  await patchDemo(page, 'sme', (d) => {
    const pending = Object.values(d.inspections).find((i) => i.status === 'pending');
    if (pending) pending.status = 'failed';
  });
  await setRole(page, 'sme_u_qc');
  const work = page.getByTestId('my-work');
  await expect(work).toBeVisible();
  await expect(work).toContainText('불량 처리 1건');
  const first = work.getByTestId('my-work-open').first();
  await expect(first).toContainText('불량 처리');
  await first.click();
  await expect(page).toHaveURL(/\/sme\/ax\/quality\?inspection=/);
  const dialog = page.getByRole('dialog', { name: '불량 처리 결정' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(/LOT|INS|QC/); // the dialog names which inspection/LOT it is for
  // re-review P1: once closed it must NOT re-open on its own when the data changes (it could then be saved for the wrong LOT)
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await setRole(page, 'sme_u_mgr');
  await page.waitForTimeout(400);
  await expect(page.getByRole('dialog', { name: '불량 처리 결정' })).toHaveCount(0);
});

test('costs: a researcher (no margin permission) sees no revenue or margin — a notice instead; the owner still sees them', async ({ page }) => {
  await freshStart(page);
  await page.goto('/gm/ax/costs');
  await expect(page.getByTestId('profit-bars')).toBeVisible();
  await setRole(page, 'gm_u_res');
  await page.goto('/gm/ax/costs');
  // a researcher opens on the price-impact simulation (what they can use), not on a notice
  await expect(page.getByRole('tab', { name: /원재료 가격 영향/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('profit-bars')).toHaveCount(0);
  await page.goto('/gm/ax/costs?tab=profit');
  await expect(page.getByTestId('profit-bars')).toHaveCount(0);
  await expect(page.getByText('제품별 매출·마진은 대표·관리자·영업 권한에서 보입니다')).toBeVisible();
  await page.goto('/gm/ax/costs?tab=sim');
  const main = await page.locator('main').innerText();
  expect(main).not.toContain('정가 마진');
  await page.goto('/gm/ax/costs?tab=customer');
  await expect(page.getByText('거래처별 매출·이익은 대표·관리자·영업 권한에서 보입니다')).toBeVisible();
  // order variance: costs yes, selling margin no
  await page.goto('/gm/ax/costs?tab=variance');
  await expect(page.getByTestId('variance-table')).toBeVisible();
  await expect(page.getByTestId('variance-table')).not.toContainText('마진');
  // the tab is part of the URL (a link or Back lands on the same tab)
  await page.getByRole('tab', { name: /원재료 가격 영향/ }).click();
  await expect(page).toHaveURL(/costs\?tab=sim/);
});

test('inventory: after a draft is made the row says "발주 초안 있음" instead of offering a second draft', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/inventory');
  const btn = page.locator('[data-testid^="row-po-"]:visible').first();
  const mid = (await btn.getAttribute('data-testid'))!.replace('row-po-', '');
  await btn.click();
  await expect(page).toHaveURL(/inventory\?tab=purchase/);
  await page.goto('/sme/ax/inventory');
  await expect(page.locator(`[data-testid="row-po-draft-${mid}"]:visible`)).toHaveText('발주 초안 있음');
  await expect(page.locator(`[data-testid="row-po-${mid}"]`)).toHaveCount(0);
  const drafts = await demo(page, 'sme', (d) => Object.values(d.purchaseOrders).filter((p) => p.status === 'draft').length);
  expect(drafts).toBeGreaterThan(0);
  // the 발주 추천 tab says the same instead of offering another draft for that material
  await page.goto('/sme/ax/inventory?tab=reorder');
  await expect(page.getByTestId(`po-draft-exists-${mid}`)).toBeVisible();
  await expect(page.getByTestId(`po-create-${mid}`)).toHaveCount(0);
});

test('requests: a request that just arrived from the portal is marked "방금 도착" (the list itself is sorted by urgency)', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/requests');
  await patchDemo(page, 'sme', (d) => {
    const r = Object.values(d.requests).find((x) => x.status === 'received' || x.status === 'submitted') ?? Object.values(d.requests)[0];
    r.createdAt = new Date(Date.now() - 5 * 60_000).toISOString();
  });
  await expect(page.locator('[data-testid^="req-new-"]:visible').first()).toHaveText(/방금 도착/);
});

test('quote: a quote that can no longer be edited does not promise "바꾸면 바로 다시 계산"', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax');
  const ids = await demo(page, 'sme', (d) => ({
    draft: (Object.values(d.quotes).find((q) => q.status === 'draft') as { id: string }).id,
    sent: (Object.values(d.quotes).find((q) => q.status === 'sent') as { id: string }).id,
  }));
  await page.goto(`/sme/ax/quotes/${ids.draft}`);
  await expect(page.getByTestId('quote-decision')).toContainText('바로 다시 계산');
  await page.goto(`/sme/ax/quotes/${ids.sent}`);
  await expect(page.getByTestId('quote-decision')).toBeVisible();
  await expect(page.getByTestId('quote-decision')).not.toContainText('바로 다시 계산');
});

test('margins follow margin.read everywhere (same as the server projection): a researcher sees unit costs, not selling margins, on products, dashboard and orders', async ({ page }) => {
  await freshStart(page);
  await page.goto('/gm/ax');
  await expect(page.getByText('이익률 낮은 제품')).toBeVisible();
  await expect(page.getByText(/정가 기준 마진/).first()).toBeVisible();
  await setRole(page, 'gm_u_res');
  await page.goto('/gm/ax');
  await expect(page.locator('main')).toBeVisible();
  await expect(page.getByText('이익률 낮은 제품')).toHaveCount(0);
  await expect(page.getByText(/정가 기준 마진/)).toHaveCount(0);
  await page.goto('/gm/ax/products');
  await expect(page.locator('main')).toContainText('지금 생산 가능');
  await expect(page.getByText('정가 마진')).toHaveCount(0);
  const oid = await demo(page, 'gm', (d) => (Object.values(d.orders).find((o) => ['delivered', 'closed', 'shipped'].includes(o.status as string)) as { id: string } | undefined)?.id ?? null);
  if (oid) {
    await page.goto(`/gm/ax/orders/${oid}`);
    const card = page.getByTestId('variance-card');
    if (await card.count()) {
      await expect(card).toContainText('예상원가');
      await expect(card).not.toContainText('마진');
      await expect(card).not.toContainText('매출');
    }
  }
});

test('requests: the chosen list scope survives opening a detail and coming Back (kept in the URL)', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/requests');
  await page.getByTestId('requests-scope-all').click();
  await expect(page).toHaveURL(/requests\?tab=requests&scope=all/);
  await expect(page.getByTestId('requests-scope-all')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('requests-scope-done')).toContainText('처리 완료');
  await page.locator('table tbody tr').first().click();
  await expect(page).toHaveURL(/\/sme\/ax\/requests\/[^?]+$/);
  await page.goBack();
  await expect(page.getByTestId('requests-scope-all')).toHaveAttribute('aria-pressed', 'true');
  // tabs carry their own scope; switching tab and back keeps it
  await page.getByRole('tab', { name: /견적/ }).click();
  await expect(page).toHaveURL(/tab=quotes$/);
  await page.getByRole('tab', { name: /요청함/ }).click();
  await expect(page).toHaveURL(/tab=requests&scope=all/);
});

test('tabs follow the URL after the screen is open: re-clicking the sidebar entry or Back returns to the matching tab', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/inventory?tab=purchase');
  await expect(page.getByRole('tab', { name: /구매 발주/ })).toHaveAttribute('aria-selected', 'true');
  // the sidebar entry for the same screen (no ?tab) brings the first tab back
  await page.getByTestId('nav-inventory').click();
  await expect(page).toHaveURL(/\/sme\/ax\/inventory$/);
  await expect(page.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
  // Back returns to the earlier URL (?tab=purchase) on the same open screen: the tab follows it
  await page.goBack();
  await expect(page).toHaveURL(/inventory\?tab=purchase/);
  await expect(page.getByRole('tab', { name: /구매 발주/ })).toHaveAttribute('aria-selected', 'true');
  // switching tabs replaces the URL (tabs do not pile up Back steps)
  await page.getByRole('tab', { name: /발주 추천/ }).click();
  await expect(page).toHaveURL(/inventory\?tab=reorder/);
  // cost screen: a role-dependent first tab still lands right when the role is known only after load
  await page.goto('/gm/ax/costs');
  await setRole(page, 'gm_u_res');
  await page.goto('/gm/ax/costs');
  await expect(page.getByRole('tab', { name: /원재료 가격 영향/ })).toHaveAttribute('aria-selected', 'true');
});

test('role flash (round 6): a page opened as a researcher never renders the owner view first — not even for one frame', async ({ page }) => {
  await freshStart(page);
  await page.goto('/gm/ax/costs');
  await setRole(page, 'gm_u_res');
  // watch every DOM change from the first byte: an owner-only column must never appear
  await page.addInitScript(() => {
    (window as unknown as { __saw: number }).__saw = 0;
    const check = () => { if (document.body && /정가 마진/.test(document.body.innerText)) (window as unknown as { __saw: number }).__saw++; };
    new MutationObserver(check).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto('/gm/ax/costs?tab=sim');
  await expect(page.getByRole('tab', { name: /원재료 가격 영향/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('role-switch')).toHaveValue('gm_u_res');
  expect(await page.evaluate(() => (window as unknown as { __saw: number }).__saw)).toBe(0);
});
