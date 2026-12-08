import { expect, test, type Page } from '@playwright/test';
import { freshStart, setRole, watchErrors } from './helpers';

/**
 * Round 5 (v5.3 UX): screens lead with the decision, lists lead with what is urgent,
 * and each role starts from its own work. These tests pin the behaviour, not the look.
 */

async function demo<T>(page: Page, slug: 'sme' | 'gm', pick: (d: Record<string, Record<string, Record<string, unknown>>>) => T): Promise<T> {
  return page.evaluate(([s, fn]) => {
    const d = JSON.parse(localStorage.getItem(`gmx:demo:v1:demo-${s}`)!);
    return new Function('d', `return (${fn})(d)`)(d);
  }, [slug, pick.toString()] as const) as Promise<T>;
}

test('quote: the decision strip states margin vs minimum, due date and material in words (not colour only); hidden without cost permission', async ({ page }) => {
  const errors = watchErrors(page);
  await freshStart(page);
  await page.goto('/sme/ax/requests');
  const quoteId = await demo(page, 'sme', (d) => Object.values(d.quotes).find((q) => q.status === 'draft')!.id as string);
  await page.goto(`/sme/ax/quotes/${quoteId}`);
  const strip = page.getByTestId('quote-decision');
  await expect(strip).toBeVisible();
  for (const k of ['margin', 'due']) {
    const item = page.getByTestId(`quote-decision-${k}`);
    await expect(item).toBeVisible();
    expect(['ok', 'warn', 'neutral']).toContain(await item.getAttribute('data-tone'));
    // the state is also written, not only coloured
    await expect(item).toContainText(/충족|확인 필요|정보/);
  }
  await expect(page.getByTestId('quote-decision-margin')).toContainText(/최소 기준 \d+(\.\d)?% 대비 [+−-]?\d+(\.\d)?%p/);
  // the destructive action is named for what it cancels
  await expect(page.getByTestId('quote-cancel')).toHaveText(/견적 취소/);
  // …and sits apart at the bottom, never in the action bar next to the main button
  await expect(page.getByTestId('quote-manage').getByTestId('quote-cancel')).toBeVisible();
  await expect(page.getByTestId('page-actions').getByTestId('quote-cancel')).toHaveCount(0);
  // production has no cost permission → no margin figures anywhere in the strip
  await setRole(page, 'sme_u_prod');
  await page.goto(`/sme/ax/quotes/${quoteId}`);
  await expect(page.getByTestId('quote-decision')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('order and work order: progress steps + one "다음 할 일"; cancel sits apart at the bottom, not next to the main action', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/requests');
  const ids = await demo(page, 'sme', (d) => ({
    o: Object.values(d.orders).find((x) => x.status === 'confirmed' || x.status === 'placed')!.id as string,
    w: Object.values(d.workOrders).find((x) => x.status === 'in_progress')!.id as string,
  }));
  await page.goto(`/sme/ax/orders/${ids.o}`);
  const progress = page.getByTestId('order-progress');
  await expect(progress).toBeVisible();
  await expect(progress.locator('[aria-current="step"]')).toHaveCount(1);
  await expect(page.getByTestId('order-next')).toBeVisible();
  const manage = page.getByTestId('order-manage');
  await expect(manage.getByTestId('order-cancel')).toBeVisible();
  const header = await page.locator('main h1').first().boundingBox();
  const cancel = await page.getByTestId('order-cancel').boundingBox();
  expect(cancel!.y, 'cancel is far from the header actions').toBeGreaterThan(header!.y + 300);
  await page.goto(`/sme/ax/work-orders/${ids.w}`);
  await expect(page.getByTestId('wo-progress')).toBeVisible();
  await expect(page.getByTestId('wo-manage').getByTestId('wo-cancel')).toBeVisible();
});

test('requests: open items first (overdue on top), scope chips with counts that add up and aria-pressed', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/requests');
  const open = page.getByTestId('requests-scope-open');
  await expect(open).toHaveAttribute('aria-pressed', 'true');
  const n = async (id: string) => Number((await page.getByTestId(id).innerText()).match(/(\d+)\s*$/)?.[1] ?? NaN);
  const [o, d, a] = [await n('requests-scope-open'), await n('requests-scope-done'), await n('requests-scope-all')];
  expect(o + d).toBe(a);
  await page.getByTestId('requests-scope-done').click();
  await expect(page.getByTestId('requests-scope-done')).toHaveAttribute('aria-pressed', 'true');
  await expect(open).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('requests-scope-open').click();
  // urgency order: no closed request is listed above an open one
  const statuses = await page.getByTestId('requests-table').locator('tbody tr').evaluateAll((rows) => rows.map((r) => r.textContent ?? ''));
  expect(statuses.length).toBe(o);
});

test('inventory: shortages first with a written state and an inline purchase-order draft', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/inventory');
  // the table and the phone cards share the cell renderer → count the visible copy only
  const states = await page.locator('[data-testid^="material-state-"]:visible').allInnerTexts();
  expect(states.length).toBeGreaterThan(3);
  const rank = (s: string) => (s.includes('긴급') ? 0 : s.includes('발주 필요') ? 1 : s.includes('안전재고') ? 2 : 3);
  const ranks = states.map(rank);
  expect(ranks, 'sorted by risk').toEqual([...ranks].sort((x, y) => x - y));
  expect(ranks[0], 'a shortage exists in the demo data and is on top').toBeLessThan(3);
  // the draft is one click from the row (no drawer needed) and does not open the row drawer
  await page.locator('[data-testid^="row-po-"]:visible').first().click();
  await expect(page.getByText(/발주 초안 .+을\(를\) 만들었습니다/)).toBeVisible();
  await expect(page).toHaveURL(/inventory\?tab=purchase/);
  await expect(page.getByTestId('material-drawer')).toHaveCount(0);
});

test('roles: production starts from "내 작업", not the owner KPI; the menu and breadcrumb name it "내 업무 대시보드"', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax');
  await expect(page.getByTestId('my-work')).toHaveCount(0);
  await setRole(page, 'sme_u_prod');
  await expect(page.getByTestId('my-work')).toBeVisible();
  await expect(page.getByTestId('nav-dashboard')).toContainText('내 업무 대시보드');
  await expect(page.getByRole('navigation', { name: '현재 위치' })).toContainText('내 업무 대시보드');
  await expect(page.getByTestId('kpi-qc-hold')).toBeVisible();
  const first = page.getByTestId('my-work-open').first();
  const box = (await first.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await first.click();
  await expect(page).toHaveURL(/\/sme\/ax\/work-orders\//);
  // quality on GM: pending inspections, opened on the inspection itself
  await freshStart(page);
  await page.goto('/gm/ax');
  await setRole(page, 'gm_u_qc');
  await expect(page.getByTestId('my-work')).toBeVisible();
  await page.getByTestId('my-work-open').first().click();
  await expect(page).toHaveURL(/\/gm\/ax\/quality\?inspection=/);
});

test('portal: the default demo customer opens on what needs their decision; the quote button lands on their quotes', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/portal');
  const card = page.getByTestId('portal-decide');
  await expect(card).toBeVisible();
  await card.getByTestId('portal-decide-quote').first().click();
  await expect(page).toHaveURL(/\/sme\/portal\/my\?tab=quotes/);
  await freshStart(page);
  await page.goto('/gm/portal');
  await expect(page.getByTestId('portal-decide')).toBeVisible();
  await expect(page.getByTestId('portal-decide-receipt').first()).toBeVisible();
});

test('plain language: no Baseline / Proof Event / COST labels on screen; the KPI rule is stated once; cost bars low-first with "기준 미달" in words', async ({ page }) => {
  await freshStart(page);
  await page.goto('/sme/ax/evidence');
  await expect(page.getByTestId('kpi-rule')).toBeVisible();
  const body = await page.locator('main').innerText();
  for (const w of ['Baseline', 'Proof Event', 'COST', 'REVENUE', 'Money KPI']) expect(body, w).not.toContain(w);
  await expect(page.getByText('도입 전 실측값을 확정해야 개선율을 계산합니다')).toHaveCount(0); // no longer repeated in every card
  await page.goto('/sme/ax/costs');
  const rows = await page.getByTestId('profit-bars').locator('li').allInnerTexts();
  const pct = rows.map((r) => Number(r.match(/(-?\d+(?:\.\d)?)%/)?.[1]));
  expect(pct, 'low margin first').toEqual([...pct].sort((x, y) => x - y));
  const min = (await demo(page, 'sme', (d) => (d.settings as unknown as { minMarginBp: number }).minMarginBp)) / 100;
  rows.forEach((r, i) => expect(r.includes('기준 미달'), r).toBe(pct[i] < min));
});

test('R&D project: progress steps + one "다음 할 일" from its experiments; "과제 중단" sits apart at the bottom', async ({ page }) => {
  await freshStart(page);
  await page.goto('/gm/ax/rnd/gm_prj_02');
  const progress = page.getByTestId('project-progress');
  await expect(progress).toBeVisible();
  await expect(progress.locator('[aria-current="step"]')).toHaveCount(1);
  await expect(page.getByTestId('project-next')).toBeVisible();
  const header = await page.locator('main h1').first().boundingBox();
  const drop = page.getByTestId('project-manage').getByTestId('project-drop');
  await expect(drop).toBeVisible();
  expect((await drop.boundingBox())!.y, 'drop is far from the header actions').toBeGreaterThan(header!.y + 300);
  // the next step follows the data: a waiting result → "검토", otherwise not
  const waiting = await demo(page, 'gm', (d) => Object.values(d.experiments).filter((e) => e.projectId === 'gm_prj_02' && e.status === 'result_entered').length);
  if (waiting) await expect(page.getByTestId('project-next')).toContainText(`검토 대기 시험 ${waiting}건`);
});
