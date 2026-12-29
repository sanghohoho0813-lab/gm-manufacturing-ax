import { describe, expect, it } from 'vitest';
import { seedTypeB } from '@/seed/typeB';
import { lotBalances } from '@/domain/engines/inventory';
import { freeStock } from '@/domain/shipping';
import { customerInsights } from '@/domain/engines/crm';
import { projectDataSet } from '@/domain/permissions';
import type { DataSet, Order } from '@/domain/types';
import { Harness, actorFor } from './helpers';

/**
 * Round-6, 2nd independent red team (claims + queue rule) — each case reproduces the reported scenario.
 * A = sme_ord_0796 (ready, own LOT HELD_LOT 1,200, promised first); B = another ready order with its OWN finished LOT.
 */
export const NOW = '2026-11-30T01:00:00.000Z';
export const LOT_A = 'NS-200-261124-33';
const SRC = { method: 'phone', contact: '박구매 과장' };
const CONSENT = { method: 'phone', contact: '박구매 과장', note: '잔량 다음 주' };
export const PID = 'sme_pr200';

export function fixture(bQty = 500): DataSet {
  const ds = seedTypeB(NOW);
  const a = ds.orders.sme_ord_0796;
  for (const id of a.shipmentIds) delete ds.shipments[id];
  a.shipmentIds = [];
  a.promisedDate = '2026-12-01';
  const woA = ds.workOrders[a.workOrderIds[0]];
  const b: Order = JSON.parse(JSON.stringify(a));
  Object.assign(b, { id: 'rt_ord_b', code: 'SO-RT-B', customerId: 'sme_c03', status: 'ready_to_ship', promisedDate: '2026-12-10', shipmentIds: [], workOrderIds: ['rt_wo_b'] });
  b.lines[0].qty = bQty;
  ds.orders[b.id] = b;
  ds.workOrders.rt_wo_b = { ...JSON.parse(JSON.stringify(woA)), id: 'rt_wo_b', code: 'WO-RT-B', lotNo: 'LB', goodQty: bQty, qty: bQty, allocations: [{ orderId: b.id, qty: bQty }] };
  const receipt = ds.ledger.find((e) => e.itemType === 'product' && e.lotNo === LOT_A && e.kind === 'fg_receipt')!;
  ds.ledger.push({ ...receipt, id: 'rt_led_b', lotNo: 'LB', onHandDelta: bQty, refId: 'rt_wo_b' });
  // delivered shipments of A's LOT (to c04 and c03) so claims can hold / judge it
  const delivered = Object.values(ds.shipments).find((s) => s.id === 'sme_shi_0698')!;
  ds.shipments.zz_sh = { ...delivered, id: 'zz_sh', code: 'SH-ZZ', lines: [{ productId: PID, qty: 50, lotNo: LOT_A }] };
  const c03 = Object.values(ds.orders).find((o) => o.customerId === 'sme_c03' && o.status !== 'cancelled' && o.id !== b.id)!;
  ds.shipments.zz_sh3 = { ...delivered, id: 'zz_sh3', code: 'SH-ZZ3', orderId: c03.id, customerId: 'sme_c03', lines: [{ productId: PID, qty: 50, lotNo: LOT_A }] };
  c03.shipmentIds = [...c03.shipmentIds, 'zz_sh3'];
  return ds;
}

export async function holdLotA(h: Harness) {
  const r = (await h.ok('sme_cu_c04', 'claim.create', { shipmentId: 'zz_sh', productId: PID, lotNo: LOT_A, qty: 10, reason: 'cure', description: '경화 안 됨' })) as { claimId: string };
  await h.ok('sme_u_qc', 'claim.start', { claimId: r.claimId, lotHold: true });
  return r.claimId;
}
export const closeScrap = (claimId: string) => ({ claimId, cause: 'process', finding: '배합 온도 이탈 확인', customerMessage: '대체품을 보내드립니다.', restockQty: 0, scrapQty: 0, remedy: 'none', lotAction: 'scrap' });

describe('2nd red team: one short or held order never freezes other orders’ own production', () => {
  it('(a) A short by 300: B still ships its own 500; A ships 900 with consent', async () => {
    const h = new Harness('demo-sme', [fixture()], NOW);
    await h.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: PID, lotNo: LOT_A, delta: -300, reason: '파손' });
    const ds = await h.ds();
    expect(freeStock(ds, PID, 'rt_ord_b', { queue: true })).toBe(500);
    expect(freeStock(ds, PID, 'sme_ord_0796', { queue: true })).toBe(900);
    await h.ok('sme_u_prod', 'shipment.create', { orderId: 'rt_ord_b' });
    expect((await h.fail('sme_u_prod', 'shipment.create', { orderId: 'sme_ord_0796' })).code).toBe('FG_SHORTAGE');
    await h.ok('sme_u_prod', 'shipment.create', { orderId: 'sme_ord_0796', lines: [{ productId: PID, qty: 900 }], consent: CONSENT });
  });

  it('(b) A’s LOT on hold: B ships its own stock; A cannot ship until the hold ends', async () => {
    const h = new Harness('demo-sme', [fixture()], NOW);
    await holdLotA(h);
    const ds = await h.ds();
    expect(freeStock(ds, PID, 'rt_ord_b', { queue: true })).toBe(500);
    expect(freeStock(ds, PID, 'sme_ord_0796', { queue: true })).toBe(0);
    await h.ok('sme_u_prod', 'shipment.create', { orderId: 'rt_ord_b' });
  });

  it('(c) + P1-2: A’s LOT scrapped at close → A goes back to production with a shortfall task and can be re-planned; C ships', async () => {
    const h = new Harness('demo-sme', [fixture(1200)], NOW);
    const claimId = await holdLotA(h);
    await h.ok('sme_u_qc', 'claim.close', closeScrap(claimId));
    let ds = await h.ds();
    expect(lotBalances(ds, PID).find((l) => l.lotNo === LOT_A)?.qty ?? 0).toBe(0);
    expect(ds.orders.sme_ord_0796.status).toBe('in_production');
    expect(Object.values(ds.tasks).some((t) => t.refId === 'sme_ord_0796' && t.kind === 'shortfall' && t.status === 'open')).toBe(true);
    expect(ds.orders.rt_ord_b.status).toBe('ready_to_ship'); // own LOT intact → untouched
    const wo = await h.ok<{ workOrderId: string }>('sme_u_prod', 'workOrder.create', { productId: PID, orderIds: ['sme_ord_0796'] });
    ds = await h.ds();
    expect(ds.workOrders[wo.workOrderId].qty).toBe(ds.orders.sme_ord_0796.lines[0].qty);
    await h.ok('sme_u_prod', 'shipment.create', { orderId: 'rt_ord_b' });
  });
});

describe('2nd red team: claim close rules', () => {
  it('P1-4: a LOT judged defective and scrapped never takes returned goods back (other claim, or the same claim scrapping it)', async () => {
    const h = new Harness('demo-sme', [fixture()], NOW);
    const x = await holdLotA(h);
    // claim Y on the same LOT (c03)
    const y = (await h.ok('sme_cu_c03', 'claim.create', { shipmentId: 'zz_sh3', productId: PID, lotNo: LOT_A, qty: 10, reason: 'other', description: '포장 겉면 오염' })) as { claimId: string };
    await h.ok('sme_u_qc', 'claim.start', { claimId: y.claimId, lotHold: false });
    await h.ok('sme_u_qc', 'claim.receiveReturn', { claimId: y.claimId, qty: 10 });
    await h.ok('sme_u_qc', 'claim.close', closeScrap(x));
    const e = await h.fail('sme_u_qc', 'claim.close', { claimId: y.claimId, cause: 'not_found', finding: '외관 이상 없음 확인', customerMessage: '이상이 없었습니다.', restockQty: 10, scrapQty: 0, remedy: 'none' });
    expect(e.code).toBe('CLAIM_RESTOCK');
    await h.ok('sme_u_qc', 'claim.close', { claimId: y.claimId, cause: 'not_found', finding: '외관 이상 없음 확인', customerMessage: '이상이 없었습니다.', restockQty: 0, scrapQty: 10, remedy: 'none' });
    expect(lotBalances(await h.ds(), PID).find((l) => l.lotNo === LOT_A)?.qty ?? 0).toBe(0);
  });

  it('P1-4 variant: the same claim cannot scrap its held LOT and restock returns into it', async () => {
    const h = new Harness('demo-sme', [fixture()], NOW);
    const x = await holdLotA(h);
    await h.ok('sme_u_qc', 'claim.receiveReturn', { claimId: x, qty: 10 });
    expect((await h.fail('sme_u_qc', 'claim.close', { ...closeScrap(x), cause: 'transport', restockQty: 10 })).code).toBe('CLAIM_RESTOCK');
  });

  it('P2: while the order’s own LOT is held, no duplicate work order is made for it', async () => {
    const h = new Harness('demo-sme', [fixture()], NOW);
    const sh = await h.ok<{ shipmentId: string }>('sme_u_prod', 'shipment.create', { orderId: 'sme_ord_0796', lines: [{ productId: PID, qty: 600 }], consent: CONSENT });
    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId: sh.shipmentId, carrier: 'X', trackingNo: 'T-1' });
    await holdLotA(h);
    expect((await h.fail('sme_u_prod', 'workOrder.create', { productId: PID, orderIds: ['sme_ord_0796'] })).code).toBe('LOT_ON_HOLD');
  });

  it('P2: a held LOT cannot be moved or written off by a stock adjustment', async () => {
    const h = new Harness('demo-sme', [fixture()], NOW);
    await holdLotA(h);
    expect((await h.fail('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: PID, lotNo: LOT_A, delta: -100, reason: '이동' })).code).toBe('LOT_ON_HOLD');
  });

  it('P2: a staff cancel keeps its reason internal; the customer sees a neutral line', async () => {
    const h = new Harness('demo-sme', [fixture()], NOW);
    const id = await holdLotA(h).catch(() => '');
    const r = (await h.ok('sme_u_sales', 'claim.create', { shipmentId: 'zz_sh', productId: PID, lotNo: LOT_A, qty: 5, reason: 'other', description: '전화 접수 테스트', source: SRC })) as { claimId: string };
    await h.ok('sme_u_sales', 'claim.cancel', { claimId: r.claimId, reason: '악성 민원 — 내부 메모' });
    const ds = await h.ds();
    expect(ds.claims[r.claimId].finding).toContain('악성 민원');
    const cust = projectDataSet(ds, actorFor(ds, 'sme_cu_c04'), NOW);
    expect(cust.claims[r.claimId].customerMessage).not.toContain('악성');
    expect(JSON.stringify(cust.claims)).not.toContain('악성');
    expect(id).not.toBe('');
  });

  it('P2: staff can still record a claim after the online window (phone/visit); customers cannot', async () => {
    const ds = fixture();
    ds.shipments.zz_sh = { ...ds.shipments.zz_sh, shippedAt: '2025-06-01T01:00:00.000Z', deliveredAt: '2025-06-02T01:00:00.000Z' };
    const h = new Harness('demo-sme', [ds], NOW);
    expect((await h.fail('sme_cu_c04', 'claim.create', { shipmentId: 'zz_sh', productId: PID, lotNo: LOT_A, qty: 5, reason: 'cure', description: '경화 안 됨' })).code).toBe('CLAIM_EXPIRED');
    await h.ok('sme_u_sales', 'claim.create', { shipmentId: 'zz_sh', productId: PID, lotNo: LOT_A, qty: 5, reason: 'cure', description: '경화 안 됨(전화)', source: SRC });
  });

  it('P2: a free replacement is not a re-order in CRM; the researcher sees scrap cost but not the credit (DEMO = LIVE)', async () => {
    const h = new Harness('demo-sme', [fixture()], NOW);
    const before = customerInsights(await h.ds(), NOW).find((c) => c.customerId === 'sme_c04')!;
    const x = await holdLotA(h);
    await h.ok('sme_u_qc', 'claim.receiveReturn', { claimId: x, qty: 10 });
    await h.ok('sme_u_mgr', 'claim.close', { ...closeScrap(x), scrapQty: 10, remedy: 'replace' });
    const ds = await h.ds();
    const after = customerInsights(ds, NOW).find((c) => c.customerId === 'sme_c04')!;
    expect(after.orders).toBe(before.orders);
    expect(after.lastOrderDate).toBe(before.lastOrderDate);
    // TYPE B has no researcher member — the same role projection is checked with a researcher actor
    const research = projectDataSet(ds, { ...actorFor(ds, 'sme_u_qc'), role: 'researcher' }, NOW).claims[x];
    expect(research.cost?.credit).toBe(0);
    expect(research.cost?.returnScrap).toBe(ds.claims[x].cost!.returnScrap);
    expect(projectDataSet(ds, actorFor(ds, 'sme_u_prod'), NOW).claims[x].cost).toBeNull();
  });
});
