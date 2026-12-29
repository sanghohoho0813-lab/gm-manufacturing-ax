import { beforeEach, describe, expect, it } from 'vitest';
import { seedTypeB } from '@/seed/typeB';
import { lotBalances } from '@/domain/engines/inventory';
import { costOfPoorQuality } from '@/domain/engines/quality';
import { freeStock, heldStock } from '@/domain/shipping';
import { claimTrace, heldLots } from '@/domain/claims';
import { projectDataSet } from '@/domain/permissions';
import type { DataSet } from '@/domain/types';
import { Harness, actorFor } from './helpers';

/**
 * B-03 (round 6) quality claims & returns: a customer reports a problem with delivered goods of one LOT;
 * quality investigates (optionally holding the rest of that LOT), receives the returned goods apart from stock,
 * and closes with a decision. Stock, cost of poor quality, replacement orders and the customer's view follow.
 */
const NOW = '2026-11-30T01:00:00.000Z';
const SH = 'sme_shi_0698'; // delivered to sme_c04: sme_pr200, LOT NS-200-261110-94, 1,372
const LOT = 'NS-200-261110-94';
const HELD_LOT = 'NS-200-261124-33'; // in stock, picked by the prepared shipment sme_shi_0836 of sme_ord_0796
const SRC = { method: 'phone', contact: '박구매 과장' };

function seed(): DataSet {
  const ds = seedTypeB(NOW);
  // a delivered shipment of the in-stock LOT, so a claim can point at it (no stock effect needed here)
  ds.shipments.zz_sh = { ...ds.shipments[SH], id: 'zz_sh', code: 'SH-ZZ', lines: [{ productId: 'sme_pr200', qty: 50, lotNo: HELD_LOT }] };
  return ds;
}

describe('B-03 quality claims & returns', () => {
  let h: Harness;
  beforeEach(() => {
    h = new Harness('demo-sme', [seed()], NOW);
  });

  it('a customer files on its own delivered LOT; limits: quantity received, other customers, not-yet-shipped, staff must say who reported it', async () => {
    const r = (await h.ok('sme_cu_c04', 'claim.create', { shipmentId: SH, productId: 'sme_pr200', lotNo: LOT, qty: 40, reason: 'cure', description: '현장 시공 후 48시간이 지나도 표면이 끈적임' })) as { claimId: string; code: string };
    const ds = await h.ds();
    const c = ds.claims[r.claimId];
    expect(c).toMatchObject({ status: 'open', customerId: 'sme_c04', orderId: ds.shipments[SH].orderId, qty: 40, reportSource: null, lotHold: false });
    expect(Object.values(ds.tasks).some((t) => t.refType === 'claim' && t.refId === c.id && t.assigneeRole === 'quality' && t.status === 'open')).toBe(true);
    // the rest of the delivered quantity can still be claimed, not more
    expect((await h.fail('sme_cu_c04', 'claim.create', { shipmentId: SH, productId: 'sme_pr200', lotNo: LOT, qty: 1372 - 40 + 1, reason: 'cure', description: '추가 수량 접수 시도' })).code).toBe('OUT_OF_RANGE');
    expect((await h.fail('sme_cu_c01', 'claim.create', { shipmentId: SH, productId: 'sme_pr200', lotNo: LOT, qty: 1, reason: 'cure', description: '남의 출하 접수 시도' })).code).toBe('FORBIDDEN');
    expect((await h.fail('sme_cu_c04', 'claim.create', { shipmentId: 'sme_shi_0836', productId: 'sme_pr200', lotNo: HELD_LOT, qty: 1, reason: 'cure', description: '출하 전 제품 접수 시도' })).code).toBe('INVALID_STATE');
    expect((await h.fail('sme_cu_c04', 'claim.create', { shipmentId: SH, productId: 'sme_pr200', lotNo: 'NO-LOT', qty: 1, reason: 'cure', description: '없는 LOT 접수 시도' })).code).toBe('INVALID_INPUT');
    expect((await h.fail('sme_u_sales', 'claim.create', { shipmentId: SH, productId: 'sme_pr200', lotNo: LOT, qty: 1, reason: 'cure', description: '전화로 받은 클레임' })).code).toBe('INVALID_INPUT');
    const staff = (await h.ok('sme_u_sales', 'claim.create', { shipmentId: SH, productId: 'sme_pr200', lotNo: LOT, qty: 2, reason: 'damage', description: '전화로 받은 파손 2개', source: SRC })) as { claimId: string };
    expect((await h.ds()).claims[staff.claimId].reportSource).toMatchObject({ method: 'phone', contact: '박구매 과장', recordedBy: '박소연' });
    // production may not decide; a customer may not investigate
    expect((await h.fail('sme_u_prod', 'claim.start', { claimId: r.claimId, lotHold: false })).code).toBe('FORBIDDEN');
    expect((await h.fail('sme_cu_c04', 'claim.close', { claimId: r.claimId })).code).toBe('FORBIDDEN');
  });

  it('a LOT on hold is neither promised nor shipped until the hold ends', async () => {
    const before = await h.ds();
    const r = (await h.ok('sme_cu_c04', 'claim.create', { shipmentId: 'zz_sh', productId: 'sme_pr200', lotNo: HELD_LOT, qty: 10, reason: 'appearance', description: '색이 평소보다 진함' })) as { claimId: string };
    const started = (await h.ok('sme_u_qc', 'claim.start', { claimId: r.claimId, lotHold: true })) as { preparedOnLot: string[] };
    expect(started.preparedOnLot).toEqual(['SH-2611-008']); // the screen warns: a prepared shipment holds this LOT
    const held = await h.ds();
    expect([...heldLots(held, 'sme_pr200')]).toEqual([HELD_LOT]);
    expect(heldStock(held, 'sme_pr200')).toBeGreaterThan(0);
    expect(freeStock(held, 'sme_pr200', 'zz_other')).toBeLessThanOrEqual(freeStock(before, 'sme_pr200', 'zz_other'));
    const blocked = await h.fail('sme_u_prod', 'shipment.ship', { shipmentId: 'sme_shi_0836', carrier: '한진', trackingNo: 'T-12345' });
    expect(blocked.code).toBe('LOT_ON_HOLD');
    // hold released at close (nothing wrong found) → the prepared shipment can leave
    await h.ok('sme_u_qc', 'claim.close', { claimId: r.claimId, cause: 'not_found', finding: '보관 샘플 색차 측정 이상 없음', customerMessage: '같은 LOT 보관 시료를 확인한 결과 이상이 없었습니다.', remedy: 'none', lotAction: 'release' });
    await h.ok('sme_u_prod', 'shipment.ship', { shipmentId: 'sme_shi_0836', carrier: '한진', trackingNo: 'T-12345' });
  });

  it('closing: defective goods are never restocked; scrapped returns and credit count as quality cost; a free replacement order is created', async () => {
    const r = (await h.ok('sme_cu_c04', 'claim.create', { shipmentId: SH, productId: 'sme_pr200', lotNo: LOT, qty: 40, reason: 'cure', description: '현장 시공 후 경화 지연' })) as { claimId: string };
    await h.ok('sme_u_qc', 'claim.start', { claimId: r.claimId, lotHold: false });
    expect((await h.fail('sme_u_qc', 'claim.receiveReturn', { claimId: r.claimId, qty: 41 })).code).toBe('OUT_OF_RANGE');
    await h.ok('sme_u_prod', 'claim.receiveReturn', { claimId: r.claimId, qty: 30 });
    const lotBefore = lotBalances(await h.ds(), 'sme_pr200').find((l) => l.lotNo === LOT)?.qty ?? 0;
    const close = { claimId: r.claimId, cause: 'process', finding: '해당 LOT 배합 공정 온도 기록 이탈 확인', customerMessage: '제조 공정 문제로 확인되어 대체품을 보내드립니다.', remedy: 'replace' };
    expect((await h.fail('sme_u_qc', 'claim.close', { ...close, restockQty: 10, scrapQty: 10 })).code).toBe('CLAIM_QTY');
    expect((await h.fail('sme_u_qc', 'claim.close', { ...close, restockQty: 30, scrapQty: 0 })).code).toBe('CLAIM_RESTOCK');
    // 30 of 40 came back: closing needs an explicit “the other 10 are not coming back” (D-77)
    expect((await h.fail('sme_u_qc', 'claim.close', { ...close, restockQty: 0, scrapQty: 30 })).code).toBe('CLAIM_UNRETURNED');
    const out = (await h.ok('sme_u_qc', 'claim.close', { ...close, restockQty: 0, scrapQty: 30, unreturnedAck: true })) as { replacementOrderId: string };
    const ds = await h.ds();
    const c = ds.claims[r.claimId];
    expect(c.status).toBe('closed');
    expect(c.cost!.returnScrap).toBeGreaterThan(0);
    expect(lotBalances(ds, 'sme_pr200').find((l) => l.lotNo === LOT)?.qty ?? 0).toBe(lotBefore); // scrapped returns never re-entered stock
    const rep = ds.orders[out.replacementOrderId];
    expect(rep).toMatchObject({ customerId: 'sme_c04', status: 'placed', replacementOf: c.id });
    expect(rep.lines).toEqual([expect.objectContaining({ productId: 'sme_pr200', qty: 40, unitPrice: 0 })]);
    expect(Object.values(ds.tasks).some((t) => t.refId === rep.id && t.assigneeRole === 'sales')).toBe(true);
    expect(Object.values(ds.tasks).filter((t) => t.refType === 'claim' && t.refId === c.id).every((t) => t.status === 'done')).toBe(true);
    const copq = costOfPoorQuality(ds, '2026-11-01', '2026-11-30');
    expect(copq.claims).toBe(1);
    expect(copq.claimCost).toBe(c.cost!.returnScrap);
    expect(copq.total).toBeGreaterThanOrEqual(copq.claimCost);
  });

  it('closing: goods found fine go back to stock; credit is capped by what the customer paid for that quantity', async () => {
    const r = (await h.ok('sme_cu_c04', 'claim.create', { shipmentId: SH, productId: 'sme_pr200', lotNo: LOT, qty: 20, reason: 'adhesion', description: '일부 면에서 접착 약함' })) as { claimId: string };
    await h.ok('sme_u_qc', 'claim.start', { claimId: r.claimId, lotHold: false });
    await h.ok('sme_u_qc', 'claim.receiveReturn', { claimId: r.claimId, qty: 20 });
    const ds0 = await h.ds();
    const price = ds0.orders[ds0.claims[r.claimId].orderId].lines.find((l) => l.productId === 'sme_pr200')!.unitPrice;
    const lotBefore = lotBalances(ds0, 'sme_pr200').find((l) => l.lotNo === LOT)?.qty ?? 0;
    const close = { claimId: r.claimId, cause: 'usage', finding: '프라이머 미사용 시공 확인', customerMessage: '시공 조건 안내서를 보내드립니다.', restockQty: 20, scrapQty: 0, remedy: 'credit' };
    // 2nd red team P1-3: the quality role cannot see prices → cannot decide a credit, and the refusal names no amount
    const qcTry = await h.fail('sme_u_qc', 'claim.close', { ...close, creditAmount: 999_999_999 });
    expect(qcTry.code).toBe('FORBIDDEN');
    expect(qcTry.message).not.toMatch(/[0-9]{2},?[0-9]{3}/);
    expect((await h.fail('sme_u_mgr', 'claim.close', { ...close, creditAmount: price * 20 + 1 })).code).toBe('OUT_OF_RANGE');
    await h.ok('sme_u_mgr', 'claim.close', { ...close, creditAmount: price * 5 });
    const ds = await h.ds();
    expect(lotBalances(ds, 'sme_pr200').find((l) => l.lotNo === LOT)?.qty ?? 0).toBe(lotBefore + 20);
    expect(ds.claims[r.claimId].cost).toMatchObject({ credit: price * 5, returnScrap: 0, lotScrap: 0 });
  });

  it('a held LOT judged bad: its remaining stock is scrapped — only after picked shipments are undone', async () => {
    const r = (await h.ok('sme_cu_c04', 'claim.create', { shipmentId: 'zz_sh', productId: 'sme_pr200', lotNo: HELD_LOT, qty: 10, reason: 'cure', description: '경화 안 됨' })) as { claimId: string };
    await h.ok('sme_u_qc', 'claim.start', { claimId: r.claimId, lotHold: true });
    const close = { claimId: r.claimId, cause: 'material', finding: '원료 LOT 수분 과다', customerMessage: '원재료 문제로 확인되었습니다. 대금을 공제해 드립니다.', remedy: 'none', lotAction: 'scrap' };
    expect((await h.fail('sme_u_qc', 'claim.close', close)).code).toBe('LOT_PICKED');
    await h.ok('sme_u_mgr', 'shipment.cancel', { shipmentId: 'sme_shi_0836', reason: '보류 LOT 출하 취소' });
    const before = lotBalances(await h.ds(), 'sme_pr200').find((l) => l.lotNo === HELD_LOT)!.qty;
    expect(before).toBeGreaterThan(0);
    await h.ok('sme_u_qc', 'claim.close', close);
    const ds = await h.ds();
    expect(lotBalances(ds, 'sme_pr200').find((l) => l.lotNo === HELD_LOT)?.qty ?? 0).toBe(0);
    expect(ds.claims[r.claimId]).toMatchObject({ lotAction: 'scrap', lotHold: false });
    expect(ds.claims[r.claimId].cost!.lotScrap).toBeGreaterThan(0);
    expect(heldLots(ds, 'sme_pr200').size).toBe(0);
  });

  it('the customer sees its own claims and the outcome it is told — not the finding, cause, hold, costs or other customers', async () => {
    const r = (await h.ok('sme_cu_c04', 'claim.create', { shipmentId: 'zz_sh', productId: 'sme_pr200', lotNo: HELD_LOT, qty: 10, reason: 'cure', description: '경화 안 됨' })) as { claimId: string };
    await h.ok('sme_u_sales', 'claim.create', { shipmentId: 'sme_shi_0649', productId: 'sme_pr110', lotNo: 'NS-110-261110-48', qty: 3, reason: 'damage', description: '포장 파손 3개', source: SRC });
    await h.ok('sme_u_qc', 'claim.start', { claimId: r.claimId, lotHold: true });
    const ds = await h.ds();
    const trace = claimTrace(ds, ds.claims[r.claimId]);
    expect(trace.workOrderCode).toBeTruthy();
    expect(trace.stockLeft).toBeGreaterThanOrEqual(0);
    const view = projectDataSet(ds, actorFor(ds, 'sme_cu_c04'), NOW);
    expect(Object.keys(view.claims)).toContain(r.claimId);
    expect(Object.values(view.claims).every((c) => c.customerId === 'sme_c04')).toBe(true);
    expect(Object.values(ds.claims).some((c) => c.customerId === 'sme_c01')).toBe(true); // exists, but not in c04's view
    expect(view.claims[r.claimId]).toMatchObject({ status: 'investigating', finding: '', cause: null, lotHold: false, handlerId: null, cost: null });
    const prod = projectDataSet(ds, actorFor(ds, 'sme_u_prod'), NOW);
    expect(Object.values(prod.claims).every((c) => c.creditAmount === 0 && c.cost === null)).toBe(true);
  });
});
