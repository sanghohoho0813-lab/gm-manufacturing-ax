import { describe, expect, it } from 'vitest';
import { seedTypeB } from '@/seed/typeB';
import { seedTypeA } from '@/seed/typeA';
import { bandEdges, conditionFocus, conditionVariance } from '@/domain/engines/quality';
import { heldOwnStock } from '@/domain/claims';
import { projectDataSet, seesQualityLoss } from '@/domain/permissions';
import { runAiAction } from '@/domain/ai/actions';
import type { DataSet, Order } from '@/domain/types';
import { Harness, actorFor } from './helpers';
import { LOT_A, NOW, PID, closeScrap, fixture, holdLotA } from './redteam-claims2.test';

/** Round-6, 3rd independent red team — each case reproduces the reported scenario. */

describe('3rd red team P1-1/P2-9: condition bands', () => {
  it('a tiny spread (12.3 vs 12.3005) gives a few bands instantly instead of a runaway loop', () => {
    const t0 = Date.now();
    const e = bandEdges(12.3, 12.3005);
    expect(Date.now() - t0).toBeLessThan(50);
    expect(e.length).toBeGreaterThanOrEqual(2);
    expect(e.length).toBeLessThanOrEqual(7);
    expect(e[0]).toBeLessThanOrEqual(12.3);
    expect(e[e.length - 1]).toBeGreaterThanOrEqual(12.3005);
  });
  it('float noise never drops the smallest value; labels stay readable', () => {
    for (const [lo, hi] of [[1.7, 2.0], [0.1, 0.3], [-101, 0], [10, 60000], [7.05, 7.35]] as const) {
      const e = bandEdges(lo, hi);
      expect(e[0]).toBeLessThanOrEqual(lo);
      expect(e[e.length - 1]).toBeGreaterThanOrEqual(hi);
      for (const x of e) expect(String(x).length).toBeLessThan(12);
    }
    expect(bandEdges(1.7, 2.0)[0]).toBe(1.7);
  });
  it('the quality focus with torque values 12.3 / 12.3005 returns quickly (assembly layout)', () => {
    const ds = seedTypeB(NOW);
    ds.settings.processSteps = ds.settings.processSteps.map((s) => (s.kind === 'process' ? { ...s, conditionKeys: s.conditionKeys.filter((k) => k !== 'temperatureC').concat('torqueNm') } : s));
    const recs = Object.values(ds.stepRecords).filter((r) => r.stepId === 'mix' && !r.correctedById).slice(0, 2);
    recs[0].conditions = { torqueNm: 12.3 };
    recs[1].conditions = { torqueNm: 12.3005 };
    for (const r of Object.values(ds.stepRecords)) if (!recs.includes(r)) r.conditions = {};
    const t0 = Date.now();
    const f = conditionFocus(ds);
    expect(Date.now() - t0).toBeLessThan(200);
    expect(f?.key).toBe('torqueNm');
    const v = conditionVariance(ds, f!.stepId, 'torqueNm', bandEdges(12.3, 12.3005));
    expect(v.bins.reduce((s, b) => s + b.batches, 0)).toBe(2);
  });
});

describe('3rd red team P1-2: quality-loss amount only where it can be correct', () => {
  it('owner/manager see the amount; sales, researcher, quality, production do not (no ₩0 shown as a loss)', () => {
    expect(seesQualityLoss('owner')).toBe(true);
    expect(seesQualityLoss('manager')).toBe(true);
    for (const r of ['sales', 'researcher', 'quality', 'production', 'purchasing', 'customer'] as const) expect(seesQualityLoss(r)).toBe(false);
  });
  it('briefings: quality and production roles (quality briefing) get counts, never a won loss amount (DEMO = LIVE: projected data)', () => {
    for (const seed of [seedTypeB(NOW), seedTypeA(NOW)]) {
      for (const [role, spot] of [['quality', 'quality'], ['production', 'quality']] as const) {
        const m = Object.values(seed.members).find((x) => x.role === role);
        if (!m) continue;
        const actor = actorFor(seed, m.id);
        const b = runAiAction(projectDataSet(seed, actor, NOW), actor, NOW, { spot });
        const text = [b.headline, ...b.points.map((p) => p.text)].join(' ');
        expect(text).not.toMatch(/손실 ₩|손실 [0-9]/);
      }
    }
  });
});

describe('3rd red team P1-3/P2-4: a scrap re-plans only the orders it made short, in promise order', () => {
  function withLot(ds: DataSet, lotNo: string, qty: number, shipmentId: string) {
    const receipt = ds.ledger.find((e) => e.itemType === 'product' && e.lotNo === LOT_A && e.kind === 'fg_receipt')!;
    ds.ledger.push({ ...receipt, id: `rt3_${lotNo}`, lotNo, onHandDelta: qty, refId: `rt3_ref_${lotNo}` });
    const delivered = ds.shipments.zz_sh;
    ds.shipments[shipmentId] = { ...delivered, id: shipmentId, code: `SH-${lotNo}`, lines: [{ productId: PID, qty: 5, lotNo }] };
  }
  async function scrapLot(h: Harness, shipmentId: string, lotNo: string) {
    const r = (await h.ok('sme_cu_c04', 'claim.create', { shipmentId, productId: PID, lotNo, qty: 5, reason: 'cure', description: '경화 안 됨' })) as { claimId: string };
    await h.ok('sme_u_qc', 'claim.start', { claimId: r.claimId, lotHold: true });
    await h.ok('sme_u_qc', 'claim.close', closeScrap(r.claimId));
  }

  it('R1: an order short only because ITS OWN LOT is held elsewhere is not demoted by scrapping another LOT', async () => {
    const ds0 = fixture();
    withLot(ds0, 'LW', 100, 'zz_shw');
    const h = new Harness('demo-sme', [ds0], NOW);
    await holdLotA(h); // A's own LOT on hold (claim X, still open)
    await scrapLot(h, 'zz_shw', 'LW'); // claim W scraps an unrelated LOT
    const ds = await h.ds();
    expect(ds.orders.sme_ord_0796.status).toBe('ready_to_ship');
    expect(Object.values(ds.tasks).some((t) => t.refId === 'sme_ord_0796' && t.kind === 'shortfall' && t.status === 'open')).toBe(false);
    expect(ds.orders.rt_ord_b.status).toBe('ready_to_ship');
  });

  it('R2: X (earlier promise, 150) is re-planned first; Y (later, 50) still fits and stays ready', async () => {
    const ds0 = fixture();
    withLot(ds0, 'LF1', 100, 'zz_shf1');
    withLot(ds0, 'LF2', 100, 'zz_shf2');
    const base = ds0.orders.rt_ord_b;
    const mk = (id: string, code: string, qty: number, promisedDate: string, placedAt: string): Order => ({ ...JSON.parse(JSON.stringify(base)), id, code, qty, promisedDate, placedAt, workOrderIds: [], shipmentIds: [], lines: [{ ...base.lines[0], qty }] });
    ds0.orders.rt_y = mk('rt_y', 'SO-RT-Y', 50, '2026-12-20', '2026-11-01T00:00:00.000Z');
    ds0.orders.rt_x = mk('rt_x', 'SO-RT-X', 150, '2026-12-02', '2026-11-20T00:00:00.000Z');
    const h = new Harness('demo-sme', [ds0], NOW);
    await scrapLot(h, 'zz_shf1', 'LF1');
    const ds = await h.ds();
    expect(ds.orders.rt_x.status).toBe('in_production');
    expect(ds.orders.rt_y.status).toBe('ready_to_ship');
  });
});

describe('3rd red team P2-6: held stock of one LOT is shared, not credited to each order', () => {
  it('a 600/600 work order with 300 left in the held LOT credits 300 in total (earlier promise first)', async () => {
    const ds = fixture();
    const a = ds.orders.sme_ord_0796;
    const wo = ds.workOrders[a.workOrderIds[0]];
    const twin: Order = { ...JSON.parse(JSON.stringify(a)), id: 'rt_twin', code: 'SO-RT-T', promisedDate: '2026-12-05', shipmentIds: [] };
    ds.orders.rt_twin = twin;
    wo.allocations = [{ orderId: a.id, qty: 600 }, { orderId: twin.id, qty: 600 }];
    wo.goodQty = 1200;
    const h = new Harness('demo-sme', [ds], NOW);
    await h.ok('sme_u_mgr', 'inventory.adjust', { itemType: 'product', itemId: PID, lotNo: LOT_A, delta: -900, reason: '파손' });
    await holdLotA(h);
    const v = await h.ds();
    const total = heldOwnStock(v, v.orders.sme_ord_0796, PID) + heldOwnStock(v, v.orders.rt_twin, PID);
    expect(total).toBe(300);
    expect(heldOwnStock(v, v.orders.sme_ord_0796, PID)).toBe(300); // promised first
  });
});

describe('3rd red team P2-10: the field checklist names the condition that was flagged', () => {
  it('no “배합 온도” wording when the focus is not temperature', () => {
    const ds = seedTypeB(NOW);
    const actor = actorFor(ds, 'sme_u_owner');
    const b = runAiAction(ds, actor, NOW, { spot: 'quality' });
    if (b.draft && !conditionFocus(ds)?.key.startsWith('temperature')) expect(b.draft.text).not.toContain('배합 온도');
  });
});

describe('D-77 (D-75 leftovers): claim close is honest about returns and unit cost', () => {
  it('a partial return needs an explicit “rest not coming back” before close; the count is kept', async () => {
    const h = new Harness('demo-sme', [fixture()], NOW);
    const r = (await h.ok('sme_cu_c04', 'claim.create', { shipmentId: 'zz_sh', productId: PID, lotNo: LOT_A, qty: 10, reason: 'other', description: '포장 오염' })) as { claimId: string };
    await h.ok('sme_u_qc', 'claim.start', { claimId: r.claimId, lotHold: false });
    await h.ok('sme_u_qc', 'claim.receiveReturn', { claimId: r.claimId, qty: 4 });
    const close = { claimId: r.claimId, cause: 'not_found', finding: '외관 이상 없음 확인', customerMessage: '이상이 없었습니다.', restockQty: 0, scrapQty: 4, remedy: 'none' };
    expect((await h.fail('sme_u_qc', 'claim.close', close)).code).toBe('CLAIM_UNRETURNED');
    await h.ok('sme_u_qc', 'claim.close', { ...close, unreturnedAck: true });
    const c = (await h.ds()).claims[r.claimId];
    expect(c.unreturnedQty).toBe(6);
    expect(c.cost?.basis).toBe('lot');
  });

  it('a LOT without a production receipt is costed at the standard cost (marked), not 0', async () => {
    const ds0 = fixture();
    const receipt = ds0.ledger.find((e) => e.itemType === 'product' && e.lotNo === LOT_A && e.kind === 'fg_receipt')!;
    ds0.ledger.push({ ...receipt, id: 'rt3_adj', kind: 'adjust', lotNo: 'LADJ', onHandDelta: 40, unitPrice: 0, refId: 'adj' });
    ds0.shipments.zz_adj = { ...ds0.shipments.zz_sh, id: 'zz_adj', code: 'SH-ADJ', lines: [{ productId: PID, qty: 5, lotNo: 'LADJ' }] };
    const h = new Harness('demo-sme', [ds0], NOW);
    const r = (await h.ok('sme_cu_c04', 'claim.create', { shipmentId: 'zz_adj', productId: PID, lotNo: 'LADJ', qty: 5, reason: 'cure', description: '경화 안 됨' })) as { claimId: string };
    await h.ok('sme_u_qc', 'claim.start', { claimId: r.claimId, lotHold: true });
    await h.ok('sme_u_qc', 'claim.close', closeScrap(r.claimId));
    const c = (await h.ds()).claims[r.claimId];
    expect(c.cost?.basis).toBe('standard');
    expect(c.cost!.lotScrap).toBeGreaterThan(0);
  });
});
