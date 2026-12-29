import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { ApiUser, SETUP_CODE, cmdId, createTestDb, depsFor, pgAvailable, tokenFor, type TestDb } from './helpers';
import { handleLive, sweepOrphanBlobs, type LiveDeps } from '@/server/liveApi';
import { PgRepository, exportTenant, listAiCalls, recordAiCall, restoreTenant, type BackupFile } from '@/infrastructure/pg/pgRepository';
import { migrate } from '@/infrastructure/pg/sql';
import { stockPositions } from '@/domain/engines/inventory';
import { addWorkDays, toLocalDate } from '@/domain/calendar';
import type { DataSet } from '@/domain/types';
import { ENTITY_COLLECTIONS } from '@/domain/types';
import { TRANSITIONS } from '@/domain/stateMachines';
import { freeStock } from '@/domain/shipping';
import { seedTypeA } from '@/seed/typeA';
import { seedTypeB } from '@/seed/typeB';

const available = await pgAvailable();
if (!available) console.warn('[test:db] Postgres not reachable at TEST_PG_ADMIN_URL — DB tests NOT RUN.');

describe.skipIf(!available)('LIVE on isolated Postgres', () => {
  let t: TestDb;
  let deps: LiveDeps;
  let owner: ApiUser;
  let sales: ApiUser;
  let prod: ApiUser;
  let qc: ApiUser;
  let custA: ApiUser;
  let custB: ApiUser;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestDb();
    deps = depsFor(t.db);
  });
  afterAll(async () => {
    await t?.drop();
  });

  it('migrations are re-runnable and the empty database has no data', async () => {
    await migrate(t.db); // second run must not fail or duplicate
    const v = await t.db.query<{ version: string }>('select version from app.schema_migrations order by version');
    expect(v.rows.map((r) => r.version)).toEqual(['001_base_schema', '002_indexes_integrity', '003_rls', '004_no_seed', '005_partial_shipment', '006_ai_calls', '007_ai_calls_tenant_key', '008_quality_claims', '009_attachments', '010_member_prefs']);
    for (const table of ['tenants', 'members', 'records', 'ledger', 'proof_events', 'audit_log', 'commands', 'member_prefs']) {
      expect((await t.db.query(`select 1 from app.${table}`)).rowCount).toBe(0);
    }
  });

  it('DB status rules mirror the state machines exactly (every state accepted, unknown refused) — incl. partially_shipped', async () => {
    const coll: Record<string, string> = { request: 'requests', quote: 'quotes', order: 'orders', workOrder: 'workOrders', inspection: 'inspections', shipment: 'shipments', sample: 'samples', claim: 'claims', purchase: 'purchaseOrders', formulation: 'formulations', experiment: 'experiments', project: 'projects', task: 'tasks', recommendation: 'recommendations' };
    for (const [machine, states] of Object.entries(TRANSITIONS)) {
      for (const st of Object.keys(states)) {
        const r = await t.db.query<{ ok: boolean }>('select app.valid_status($1, $2) as ok', [coll[machine], st]);
        expect(r.rows[0].ok, `${machine}.${st}`).toBe(true);
      }
      const bad = await t.db.query<{ ok: boolean }>('select app.valid_status($1, $2) as ok', [coll[machine], 'not_a_state']);
      expect(bad.rows[0].ok).toBe(false);
    }
    expect((await t.db.query<{ ok: boolean }>("select app.valid_status('orders', 'partially_shipped') as ok")).rows[0].ok).toBe(true);
  });

  it('DB status rules match the domain: every status in both demo seeds is accepted', async () => {
    const pairs = new Set<string>();
    for (const ds of [seedTypeA('2026-11-30T01:00:00.000Z'), seedTypeB('2026-11-30T01:00:00.000Z')]) {
      for (const coll of ENTITY_COLLECTIONS) {
        if (coll === 'members') continue;
        for (const r of Object.values(ds[coll]) as { status?: string }[]) pairs.add(`${coll}|${r.status ?? ''}`);
      }
    }
    for (const p of pairs) {
      const [coll, status] = p.split('|');
      const r = await t.db.query<{ ok: boolean }>('select app.valid_status($1, $2) as ok', [coll, status || null]);
      expect(r.rows[0].ok, p).toBe(true);
    }
    expect(pairs.size).toBeGreaterThan(30);
  });

  it('anon / authenticated database roles cannot read or write app tables (RLS + revoke)', async () => {
    const c = new pg.Client({ connectionString: t.url });
    await c.connect();
    for (const role of ['anon', 'authenticated']) {
      await c.query(`set role ${role}`);
      await expect(c.query('select * from app.records')).rejects.toThrow(/permission denied/);
      await expect(c.query("insert into app.tenants (slug, type, company_name, settings) values ('x1','general_mfg','x','{}')")).rejects.toThrow(/permission denied/);
      await c.query('reset role');
    }
    const rls = await c.query("select count(*)::int as n from pg_tables where schemaname = 'app' and rowsecurity");
    expect(rls.rows[0].n).toBeGreaterThanOrEqual(11);
    await c.end();
  });

  it('missing configuration → 503 with setting NAMES only; unknown route → 404', async () => {
    const r = await handleLive({ ...depsFor(null), missing: ['DATABASE_URL'] }, { method: 'GET', path: ['status'], query: {}, authorization: null, clientKey: 'x', body: null });
    expect(r.status).toBe(503);
    expect(JSON.stringify(r.body)).toContain('DATABASE_URL');
    const c = await handleLive({ ...depsFor(null), missing: ['DATABASE_URL'] }, { method: 'POST', path: ['command'], query: {}, authorization: null, clientKey: 'x', body: {} });
    expect(c.status).toBe(503);
    const s = await handleLive(deps, { method: 'GET', path: ['status'], query: {}, authorization: null, clientKey: 'x', body: null });
    expect(s.body).toMatchObject({ configured: true, setupDone: false });
    const nf = await handleLive(deps, { method: 'GET', path: ['nope'], query: {}, authorization: null, clientKey: 'x', body: null });
    expect(nf.status).toBe(404);
  });

  it('one-time first setup: requires a valid token + setup code, then locks', async () => {
    owner = await ApiUser.create(deps, 'sme-live');
    const body = { setupCode: SETUP_CODE, slug: 'sme-live', type: 'general_mfg', companyName: '테스트 실란트(주)', ownerName: '테스트 대표' };
    expect((await handleLive(deps, { method: 'POST', path: ['setup'], query: {}, authorization: null, clientKey: 's1', body })).status).toBe(401);
    expect((await owner.req('POST', 'setup', { ...body, setupCode: 'wrong-code-000000' })).status).toBe(403);
    // no login → 401 for ANY code (the setup code cannot be probed anonymously)
    expect((await handleLive(deps, { method: 'POST', path: ['setup'], query: {}, authorization: null, clientKey: 's9', body: { ...body, setupCode: SETUP_CODE } })).status).toBe(401);
    expect((await handleLive(deps, { method: 'POST', path: ['restore'], query: {}, authorization: null, clientKey: 's10', body: { setupCode: 'guess-guess-guess', backup: {}, newSlug: 'x-co' } })).status).toBe(401);
    expect((await handleLive({ ...deps, setupCode: undefined }, { method: 'POST', path: ['setup'], query: {}, authorization: null, clientKey: 's2', body })).status).toBe(503);
    const expired = await tokenFor(owner.userId, { expiresIn: '-1m' });
    expect((await handleLive(deps, { method: 'POST', path: ['setup'], query: {}, authorization: `Bearer ${expired}`, clientKey: 's3', body })).status).toBe(401);
    const forged = await tokenFor(owner.userId, { secret: 'attacker-secret-attacker-secret-0000' });
    expect((await handleLive(deps, { method: 'POST', path: ['setup'], query: {}, authorization: `Bearer ${forged}`, clientKey: 's4', body })).status).toBe(401);
    expect((await owner.req('POST', 'setup', body)).status).toBe(201);
    const again = await (await ApiUser.create(deps)).req('POST', 'setup', { ...body, slug: 'other-co' });
    expect(again.status).toBe(409);
    const snap = await owner.snapshot();
    expect(snap.status).toBe(200);
    const ds = (snap.body as { ds: DataSet }).ds;
    expect(ds.meta.mode).toBe('LIVE');
    expect(Object.keys(ds.products)).toHaveLength(0); // LIVE starts EMPTY — no demo seed
    expect(ds.meta.isFictional).toBe(false);
  });

  it('a signed-in user without membership sees nothing', async () => {
    const stranger = await ApiUser.create(deps, 'sme-live');
    expect((await stranger.snapshot()).status).toBe(403);
    expect((await stranger.cmd('customer.create', { name: '침입 시도', segment: 'x' })).status).toBe(403);
  });

  it('owner onboards master data and invites members (empty DB → working company)', async () => {
    const imp = await owner.ok<{ imported: number }>('import.records', { collection: 'materials', rows: [
      { code: 'RM-01', name: '실리콘 폴리머', price: 6200, unit: 'kg', leadTimeDays: 5, orderMultiple: 1000, supplier: '가상 공급사A' },
      { code: 'RM-02', name: '탄산칼슘', price: 420, unit: 'kg', leadTimeDays: 3, orderMultiple: 1000, supplier: '가상 공급사B' },
    ] });
    expect(imp.imported).toBe(2);
    // all-or-nothing import: one bad row → nothing saved
    const bad = await owner.cmd('import.records', { collection: 'materials', rows: [{ code: 'RM-03', name: '정상', price: 100 }, { code: 'RM-01', name: '중복', price: 100 }] });
    expect(bad.status).toBe(400);
    let ds = (await owner.snapshot()).body as { ds: DataSet };
    expect(Object.keys(ds.ds.materials)).toHaveLength(2);
    const mat = Object.fromEntries(Object.values(ds.ds.materials).map((m) => [m.code, m.id]));
    const pk = await owner.ok<{ materialId: string }>('material.create', { code: 'PK-01', name: '카트리지 300ml', unit: 'ea', price: 180, category: 'packaging', supplier: '가상 포장재' });
    const p = await owner.ok<{ productId: string; formulationId: string; approved: boolean }>('product.create', {
      code: 'LV-100', name: '라이브 실란트', fillWeightG: 300, listPrice: 4200, minOrderQty: 100, isPublic: true,
      lines: [{ materialId: mat['RM-01'], bp: 4500 }, { materialId: mat['RM-02'], bp: 5500 }], packaging: [{ materialId: pk.materialId, qtyPerUnit: 1 }],
    });
    expect(p.approved).toBe(true); // TYPE B: owner registers the existing standard BOM
    ids.product = p.productId;
    ids.rm1 = mat['RM-01'];
    ids.rm2 = mat['RM-02'];
    ids.pk = pk.materialId;
    const ca = await owner.ok<{ customerId: string }>('customer.create', { name: '고객사 에이', segment: '건설' });
    const cb = await owner.ok<{ customerId: string }>('customer.create', { name: '고객사 비', segment: '창호' });
    ids.custA = ca.customerId;
    ids.custB = cb.customerId;
    const invite = async (role: string, customerId?: string) => {
      const u = await ApiUser.create(deps, 'sme-live');
      const r = await owner.req('POST', 'members', { tenant: 'sme-live', userId: u.userId, role, customerId, name: `${role} 사용자`, canApprove: false });
      expect(r.status).toBe(201);
      return u;
    };
    sales = await invite('sales');
    prod = await invite('production');
    qc = await invite('quality');
    custA = await invite('customer', ids.custA);
    custB = await invite('customer', ids.custB);
    // non-owner cannot invite; nobody can invite a second owner
    expect((await sales.req('POST', 'members', { tenant: 'sme-live', userId: randomUUID(), role: 'manager', name: 'x' })).status).toBe(403);
    expect((await owner.req('POST', 'members', { tenant: 'sme-live', userId: randomUUID(), role: 'owner', name: 'x' })).status).toBe(400);
    // customer member must be bound to an existing customer
    expect((await owner.req('POST', 'members', { tenant: 'sme-live', userId: randomUUID(), role: 'customer', customerId: 'nope', name: 'x' })).status).toBe(404);
    // a TYPE B company has no researcher role (the production gate depends on it)
    expect((await owner.req('POST', 'members', { tenant: 'sme-live', userId: randomUUID(), role: 'researcher', name: 'x' })).status).toBe(400);
    // stock in via purchase → receipt
    for (const [m, qty] of [[ids.rm1, 600_000], [ids.rm2, 700_000], [ids.pk, 3000]] as const) {
      const po = await owner.ok<{ purchaseOrderId: string }>('purchase.create', { materialId: m, qty });
      await owner.ok('purchase.order', { purchaseOrderId: po.purchaseOrderId });
      await owner.ok('purchase.receive', { purchaseOrderId: po.purchaseOrderId });
    }
    ds = (await owner.snapshot()).body as { ds: DataSet };
    expect(stockPositions(ds.ds, 'material')[ids.rm1].onHand).toBe(600_000);
  });

  it('server-side projection: customers never receive costs, prices of materials or other customers', async () => {
    expect((await custA.snapshot('ax')).status).toBe(403); // customers cannot open the internal AX
    const snap = (await custA.snapshot('portal')).body as { ds: DataSet };
    expect(snap.ds.materials).toEqual({});
    expect(snap.ds.formulations).toEqual({});
    expect(snap.ds.ledger).toEqual([]);
    expect(snap.ds.audit).toEqual([]);
    expect(Object.keys(snap.ds.customers)).toEqual([ids.custA]);
    expect(Object.keys(snap.ds.members)).toHaveLength(1);
    expect(snap.ds.products[ids.product].formulationId).toBeNull();
    const salesSnap = (await sales.snapshot()).body as { ds: DataSet };
    expect(Object.values(salesSnap.ds.materials).every((m) => m.price === 0)).toBe(true);
    expect(Object.values(salesSnap.ds.formulations).every((f) => f.lines.length === 0)).toBe(true);
  });

  it('B-09: each member screen settings follow them (own only, known keys only, merged); not in the company data', async () => {
    const get = async (u: ApiUser) => {
      const r = await u.req('GET', 'prefs', null, { tenant: 'sme-live' });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return (r.body as { prefs: Record<string, unknown> }).prefs;
    };
    expect(await get(sales)).toEqual({});
    // unknown keys and bad values are dropped; device view is never stored (a phone and a PC differ on purpose)
    const save = await sales.req('POST', 'prefs', { tenant: 'sme-live', prefs: { theme: 't3', view: 'simple', deviceView: 'mobile', font: 'xl', evil: '<script>' } });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    expect(await get(sales)).toEqual({ theme: 't3', view: 'simple' });
    // a later save merges (a screen that only sends one setting does not wipe the others)
    expect((await sales.req('POST', 'prefs', { tenant: 'sme-live', prefs: { font: 'lg' } })).status).toBe(200);
    expect(await get(sales)).toEqual({ theme: 't3', view: 'simple', font: 'lg' });
    // nothing valid → refused, nothing changes
    expect((await sales.req('POST', 'prefs', { tenant: 'sme-live', prefs: { theme: 't99' } })).status).toBe(400);
    expect(await get(sales)).toEqual({ theme: 't3', view: 'simple', font: 'lg' });
    // one person's settings never show up for another (staff or customer); customers keep their own
    expect(await get(owner)).toEqual({});
    expect((await custA.req('POST', 'prefs', { tenant: 'sme-live', prefs: { view: 'simple' } })).status).toBe(200);
    expect(await get(custA)).toEqual({ view: 'simple' });
    // signed out → 401; not a member → refused
    expect((await handleLive(deps, { method: 'GET', path: ['prefs'], query: { tenant: 'sme-live' }, authorization: null, clientKey: 'p1', body: null })).status).toBe(401);
    const outsider = await ApiUser.create(deps, 'sme-live');
    expect((await outsider.req('GET', 'prefs', null, { tenant: 'sme-live' })).status).not.toBe(200);
    // screen settings are not company data: the snapshot and the backup do not carry them
    expect(JSON.stringify((await sales.snapshot()).body)).not.toContain('"simple"');
  });

  it('B-19: staff screens ask "did anything change?" (a number) and reload only when it moves; customers never see it', async () => {
    const rev = async (u: ApiUser) => {
      const r = await u.req('GET', 'revision', null, { tenant: 'sme-live' });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return (r.body as { revision: number }).revision;
    };
    const snap = (await sales.snapshot()).body as { ds: DataSet };
    const r0 = await rev(sales);
    expect(r0).toBe(snap.ds.meta.revision); // the snapshot carries the same number the check returns
    expect(await rev(sales)).toBe(r0); // nothing changed → same number (screens skip the 26MB reload)
    await owner.ok('customer.create', { name: '변경 확인 고객사', segment: '건설' });
    expect(await rev(sales)).toBe(r0 + 1);
    // member changes are written outside the command path — they still move the number
    const extra = await ApiUser.create(deps, 'sme-live');
    expect((await owner.req('POST', 'members', { tenant: 'sme-live', userId: extra.userId, role: 'production', name: '변경 확인 작업자' })).status).toBe(201);
    expect(await rev(sales)).toBe(r0 + 2);
    // customers: no company-wide change count in the check or in their snapshot
    const c = await custA.req('GET', 'revision', null, { tenant: 'sme-live' });
    expect(c.status).toBe(403);
    expect(((await custA.snapshot('portal')).body as { ds: DataSet }).ds.meta.revision).toBe(0);
    // (RT-K) nor through a command's answer, nor through "last updated" moving with other people's work
    const before = ((await custA.snapshot('portal')).body as { ds: DataSet }).ds.meta.lastUpdatedAt;
    // (one answer shape for every role — a customer's own command answers the same way)
    const own = await owner.cmd('customer.create', { name: '활동량 확인 고객사', segment: '창호' });
    expect(own.status).toBe(200);
    expect(Object.keys(own.body)).not.toContain('revision');
    expect(((await custA.snapshot('portal')).body as { ds: DataSet }).ds.meta.lastUpdatedAt).toBe(before);
    // signed-out: refused like every other read
    const anon = await handleLive(deps, { method: 'GET', path: ['revision'], query: { tenant: 'sme-live' }, authorization: null, clientKey: 'anon', body: null });
    expect(anon.status).toBe(401);
  });

  it('closed loop over the API: request → quote → order → production → QC → shipment → receipt', async () => {
    const today = toLocalDate(new Date().toISOString());
    const due = addWorkDays(today, 15, [1, 2, 3, 4, 5]);
    const submitId = cmdId();
    const payload = { type: 'quote', lines: [{ productId: ids.product, qty: 1000 }], requestedDueDate: due, message: 'LIVE 테스트 요청' };
    const r1 = await custA.cmd<{ requestId: string }>('request.submit', payload, { commandId: submitId });
    expect(r1.status).toBe(200);
    // network retry with the same command id → same result, no duplicate row
    const r2 = await custA.cmd<{ requestId: string }>('request.submit', payload, { commandId: submitId });
    expect(r2.body.replayed).toBe(true);
    expect(r2.body.result.requestId).toBe(r1.body.result.requestId);
    expect((await custA.cmd('request.submit', { ...payload, message: '변조' }, { commandId: submitId })).status).toBe(409);
    const n = await t.db.query("select count(*)::int as n from app.records where collection = 'requests'");
    expect(n.rows[0].n).toBe(1);
    const requestId = r1.body.result.requestId;
    // another customer can neither see nor cancel it
    const bSnap = (await custB.snapshot('portal')).body as { ds: DataSet };
    expect(bSnap.ds.requests[requestId]).toBeUndefined();
    expect((await custB.cmd('request.cancel', { requestId })).status).toBe(403);

    await sales.ok('request.receive', { requestId });
    const { quoteId } = await sales.ok<{ quoteId: string }>('quote.createFromRequest', { requestId });
    const sub = await sales.ok<{ status: string }>('quote.submit', { quoteId, acceptDueRisk: true });
    if (sub.status === 'pending_approval') {
      expect((await sales.cmd('quote.approve', { quoteId })).status).toBe(403);
      await owner.ok('quote.approve', { quoteId });
    }
    await sales.ok('quote.send', { quoteId });
    const cq = (await custA.snapshot('portal')).body as { ds: DataSet };
    expect(cq.ds.quotes[quoteId].lines[0].unitCostSnapshot).toBe(0);
    expect(cq.ds.quotes[quoteId].lines[0].costDetailSnapshot).toBeNull();
    expect((await custB.cmd('quote.accept', { quoteId })).status).toBe(403);
    const { orderId } = await custA.ok<{ orderId: string }>('quote.accept', { quoteId });
    await sales.ok('order.confirm', { orderId });

    const { workOrderId } = await prod.ok<{ workOrderId: string }>('workOrder.create', { productId: ids.product, orderIds: [orderId] });
    await prod.ok('workOrder.release', { workOrderId });
    await prod.ok('workOrder.recordStep', { workOrderId, stepId: 'weigh', goodQty: 1000, defectQty: 0 });
    await prod.ok('workOrder.recordStep', { workOrderId, stepId: 'mix', goodQty: 1000, defectQty: 0, conditions: { temperatureC: 24, mixingMin: 40 } });
    await prod.ok('workOrder.recordStep', { workOrderId, stepId: 'fill', goodQty: 1000, defectQty: 0 });
    let ds = (await owner.snapshot()).body as { ds: DataSet };
    const ins = Object.values(ds.ds.inspections).find((i) => i.workOrderId === workOrderId && i.status === 'pending')!;
    expect(ins).toBeTruthy();
    expect((await prod.cmd('inspection.record', { inspectionId: ins.id, measured: {}, appearanceOk: true })).status).toBe(403);
    expect((await qc.ok<{ pass: boolean }>('inspection.record', { inspectionId: ins.id, measured: {}, appearanceOk: true })).pass).toBe(true);
    await prod.ok('workOrder.recordStep', { workOrderId, stepId: 'pack', goodQty: 1000, defectQty: 0 });
    const { shipmentId } = await prod.ok<{ shipmentId: string }>('shipment.create', { orderId });
    await prod.ok('shipment.ship', { shipmentId, carrier: '테스트 화물', trackingNo: 'T-0001' });
    expect((await custB.cmd('shipment.confirmReceipt', { shipmentId })).status).toBe(403);
    await custA.ok('shipment.confirmReceipt', { shipmentId });
    ds = (await owner.snapshot()).body as { ds: DataSet };
    expect(ds.ds.orders[orderId].status).toBe('delivered');
    // stock moved exactly once through the ledger; nothing negative
    const pos = stockPositions(ds.ds, 'material');
    expect(pos[ids.rm1].onHand).toBeLessThan(600_000);
    expect(Object.values(pos).every((x) => x.onHand >= 0 && x.reserved >= 0)).toBe(true);
    // proof events are LIVE-sourced (eligible for KPI after verification)
    expect(ds.ds.proofEvents.length).toBeGreaterThan(5);
    expect(ds.ds.proofEvents.every((e) => e.source === 'live')).toBe(true);
    // audit log has before/after per change and cannot be altered
    const audit = await t.db.query("select count(*)::int as n from app.audit_log");
    expect(audit.rows[0].n).toBeGreaterThan(10);
    await expect(t.db.query('delete from app.audit_log')).rejects.toThrow(/APPEND_ONLY/);
    await expect(t.db.query('update app.ledger set on_hand_delta = 0')).rejects.toThrow(/APPEND_ONLY/);
  });

  it('B-03 split delivery over the API: consent required, partially_shipped stored in Postgres, the customer sees no internal memo', async () => {
    const today = toLocalDate(new Date().toISOString());
    const due = addWorkDays(today, 15, [1, 2, 3, 4, 5]);
    const { requestId } = await custA.ok<{ requestId: string }>('request.submit', { type: 'quote', lines: [{ productId: ids.product, qty: 500 }], requestedDueDate: due, message: '분할 출하 테스트' });
    await sales.ok('request.receive', { requestId });
    const { quoteId } = await sales.ok<{ quoteId: string }>('quote.createFromRequest', { requestId });
    const sub = await sales.ok<{ status: string }>('quote.submit', { quoteId, acceptDueRisk: true });
    if (sub.status === 'pending_approval') await owner.ok('quote.approve', { quoteId });
    await sales.ok('quote.send', { quoteId });
    const { orderId } = await custA.ok<{ orderId: string }>('quote.accept', { quoteId });
    await sales.ok('order.confirm', { orderId });
    const { workOrderId } = await prod.ok<{ workOrderId: string }>('workOrder.create', { productId: ids.product, orderIds: [orderId] });
    await prod.ok('workOrder.release', { workOrderId });
    await prod.ok('workOrder.recordStep', { workOrderId, stepId: 'weigh', goodQty: 500, defectQty: 0 });
    await prod.ok('workOrder.recordStep', { workOrderId, stepId: 'mix', goodQty: 500, defectQty: 0, conditions: { temperatureC: 24, mixingMin: 40 } });
    await prod.ok('workOrder.recordStep', { workOrderId, stepId: 'fill', goodQty: 460, defectQty: 40, defectCause: '기포' });
    let snap = (await owner.snapshot()).body as { ds: DataSet };
    const ins = Object.values(snap.ds.inspections).find((i) => i.workOrderId === workOrderId && i.status === 'pending')!;
    await qc.ok('inspection.record', { inspectionId: ins.id, measured: {}, appearanceOk: true });
    await prod.ok('workOrder.recordStep', { workOrderId, stepId: 'pack', goodQty: 460, defectQty: 0 });
    snap = (await owner.snapshot()).body as { ds: DataSet };
    const free = freeStock(snap.ds, ids.product, orderId);
    const qty = Math.min(460, free);
    expect(qty).toBeGreaterThan(0);
    // no consent → refused; with consent → prepared and recorded
    const noConsent = await prod.cmd('shipment.create', { orderId, lines: [{ productId: ids.product, qty }] });
    expect(noConsent.status).not.toBe(200);
    expect(noConsent.body.error?.code).toBe('CONSENT_REQUIRED');
    const { shipmentId } = await prod.ok<{ shipmentId: string }>('shipment.create', { orderId, lines: [{ productId: ids.product, qty }], consent: { method: 'phone', contact: '구매 담당', note: '내부메모-LIVE' } });
    await prod.ok('shipment.ship', { shipmentId, carrier: '테스트 화물', trackingNo: 'SPLIT-LIVE-1' });
    const row = await t.db.query<{ status: string }>("select status from app.records where collection = 'orders' and id = $1", [orderId]);
    expect(row.rows[0].status).toBe('partially_shipped');
    // the customer's snapshot (server projection) carries the consent, not the memo or the staff name
    const c = (await custA.snapshot('portal')).body as { ds: DataSet };
    expect(c.ds.orders[orderId].status).toBe('partially_shipped');
    expect(c.ds.shipments[shipmentId].consent).toMatchObject({ method: 'phone', contact: '구매 담당', note: '', recordedBy: '' });
    expect(JSON.stringify(c.ds)).not.toContain('내부메모-LIVE');
    // receiving the first part keeps the order open
    await custA.ok('shipment.confirmReceipt', { shipmentId });
    const after = await t.db.query<{ status: string }>("select status from app.records where collection = 'orders' and id = $1", [orderId]);
    expect(after.rows[0].status).toBe('partially_shipped');
  });

  it('server-side AI and quote analysis: sales gets correct cost without recipe or material prices; customers get nothing', async () => {
    const lines = [{ productId: ids.product, qty: 1000, unitPrice: 4200 }];
    const qa = await sales.req('POST', 'analyze/quote', { tenant: 'sme-live', lines, requestedDate: null });
    expect(qa.status).toBe(200);
    const a = (qa.body as { analyses: { cost: { unitCost: number; requirements: unknown[]; formulationId: string } }[] }).analyses[0];
    expect(a.cost.unitCost).toBeGreaterThan(0); // the projection gives sales price 0 — this proves the server used full data
    expect(a.cost.requirements).toEqual([]);
    expect(a.cost.formulationId).toBe('');
    expect((await custA.req('POST', 'analyze/quote', { tenant: 'sme-live', lines, requestedDate: null })).status).toBe(403);
    expect((await prod.req('POST', 'analyze/quote', { tenant: 'sme-live', lines, requestedDate: null })).status).toBe(403);
    const ai = await prod.req('POST', 'ai', { tenant: 'sme-live', request: { spot: 'planning' } });
    expect(ai.status).toBe(200);
    expect(JSON.stringify(ai.body)).not.toMatch(/\d{1,3}(,\d{3})+원/);
    expect((await prod.req('POST', 'ai', { tenant: 'sme-live', request: { spot: 'dashboard' } })).status).toBe(403);
    expect((await custA.req('POST', 'ai', { tenant: 'sme-live', request: { spot: 'reply', requestId: 'x' } })).status).toBe(403);
    expect((await owner.req('POST', 'ai', { tenant: 'sme-live', request: { spot: 'nope' } })).status).toBe(400);
    // red-team regressions (v5.1): extreme quantity must not reveal per-material grams or packaging prices
    const big = await sales.req('POST', 'analyze/quote', { tenant: 'sme-live', lines: [{ productId: ids.product, qty: 10_000_000, unitPrice: 1 }], requestedDate: null });
    const ba = (big.body as { analyses: { feasibility: { shortages: unknown[] }; limitingMaterialId: string | null; materialShort: boolean; recipeRedacted: boolean; cost: { packagingCost: number } }[] }).analyses[0];
    expect(ba.recipeRedacted).toBe(true);
    expect(ba.materialShort).toBe(true);
    expect(ba.feasibility.shortages).toEqual([]);
    expect(ba.limitingMaterialId).toBeNull();
    expect(ba.cost.packagingCost).toBe(0);
    // crafted ids / impossible dates → 4xx, never 500
    for (const request of [{ spot: 'reply', requestId: '__proto__' }, { spot: 'quote', quoteId: 'constructor', lines, promised: null }, { spot: 'formulation', projectId: 'toString' }]) {
      const r = await owner.req('POST', 'ai', { tenant: 'sme-live', request });
      expect(r.status, JSON.stringify(request)).toBeGreaterThanOrEqual(400);
      expect(r.status, JSON.stringify(request)).toBeLessThan(500);
    }
    expect((await sales.req('POST', 'analyze/quote', { tenant: 'sme-live', lines, requestedDate: '2026-13-45' })).status).toBe(400);
    // production's coach briefing carries no amounts
    const coach = await prod.req('POST', 'ai', { tenant: 'sme-live', request: { spot: 'coach' } });
    expect(coach.status).toBe(200);
    expect(JSON.stringify(coach.body)).not.toMatch(/\d[\d,.]*\s*(원|만원|억|천원)/);
  });

  it('B-16 AI call audit: every AI / quote-analysis call is recorded (also refusals), bursts are flagged, the log is append-only and owner/manager-only', async () => {
    const before = (await t.db.query<{ n: number }>('select count(*)::int as n from app.ai_calls')).rows[0].n;
    // the previous test's calls are already recorded, refusals included
    expect(before).toBeGreaterThan(5);
    const denied = await t.db.query<{ n: number }>("select count(*)::int as n from app.ai_calls where outcome = 'denied'");
    expect(denied.rows[0].n).toBeGreaterThanOrEqual(4);
    // a sales user tries many quantities in a short time
    const sweep = [7, 37, 77, 137, 377, 777, 1377, 3777, 7377, 13777, 37777, 77777, 137777];
    for (const qty of sweep) {
      const r = await sales.req('POST', 'analyze/quote', { tenant: 'sme-live', lines: [{ productId: ids.product, qty, unitPrice: 4200 }], requestedDate: null });
      expect(r.status).toBe(200);
    }
    const rows = await t.db.query<{ member_id: string; kind: string; qty_buckets: string[]; product_ids: string[] }>("select member_id, kind, qty_buckets, product_ids from app.ai_calls where kind = 'quote_analysis' order by at desc limit 13");
    expect(rows.rows).toHaveLength(13);
    expect(rows.rows.every((r) => r.product_ids[0] === ids.product)).toBe(true);
    // ranges only: the exact quantities never reach the log
    const flat = JSON.stringify(rows.rows);
    for (const q of sweep.filter((x) => x >= 1000)) expect(flat).not.toContain(String(q));
    // owner sees the log and the burst warning for that member; sales and customers do not get the log
    const log = await owner.req('GET', 'audit/ai', null, { tenant: 'sme-live' });
    expect(log.status).toBe(200);
    const body = log.body as unknown as { calls: { memberId: string; kind: string }[]; bursts: { memberId: string; count: number; kinds: string[]; reason: string; qtyRanges: number }[] };
    expect(body.calls.length).toBeGreaterThanOrEqual(before + 13);
    const salesBurst = body.bursts.find((b) => b.memberId === rows.rows[0].member_id);
    expect(salesBurst?.count).toBeGreaterThanOrEqual(13);
    expect(salesBurst?.reason).toBe('quantity_sweep');
    expect(salesBurst?.qtyRanges).toBeGreaterThanOrEqual(13);
    expect(salesBurst?.kinds).toContain('quote_analysis');
    expect((await sales.req('GET', 'audit/ai', null, { tenant: 'sme-live' })).status).toBe(403);
    expect((await custA.req('GET', 'audit/ai', null, { tenant: 'sme-live' })).status).toBe(403);
    // append-only and unreachable with the public database roles
    await expect(t.db.query("update app.ai_calls set outcome = 'ok'")).rejects.toThrow(/APPEND_ONLY/);
    await expect(t.db.query('delete from app.ai_calls')).rejects.toThrow(/APPEND_ONLY/);
    const c = new pg.Client({ connectionString: t.url });
    await c.connect();
    for (const role of ['anon', 'authenticated']) {
      await c.query(`set role ${role}`);
      await expect(c.query('select * from app.ai_calls')).rejects.toThrow(/permission denied/);
      await c.query('reset role');
    }
    await c.end();
    // (re-review R10) one member's flood cannot push another member's evidence out of the warning check
    const tenant = (await t.db.query<{ id: string }>("select id from app.tenants where slug = 'sme-live'")).rows[0].id;
    const since = new Date(Date.now() - 3_600_000).toISOString();
    for (let i = 0; i < 30; i++) await recordAiCall(t.db, tenant, { id: `aic_flood_${i}`, at: new Date(Date.now() - i * 1000).toISOString(), memberId: 'm_flood', memberName: '홍수', role: 'sales', kind: 'quote_analysis', productIds: ['p1'], qtyBuckets: ['1천~2천 미만'], outcome: 'ok' });
    await recordAiCall(t.db, tenant, { id: 'aic_quiet_1', at: new Date(Date.now() - 600_000).toISOString(), memberId: 'm_quiet', memberName: '조용', role: 'sales', kind: 'quote_analysis', productIds: ['p2'], qtyBuckets: ['1'], outcome: 'ok' });
    const capped = await listAiCalls(t.db, tenant, since, 10);
    expect(capped.some((r) => r.memberId === 'm_quiet')).toBe(false); // a plain newest-N cut loses the quiet member
    const fair = await listAiCalls(t.db, tenant, since, 200_000, 10);
    expect(fair.filter((r) => r.memberId === 'm_flood')).toHaveLength(10);
    expect(fair.some((r) => r.memberId === 'm_quiet')).toBe(true);
    // (red team) cheap calls made AFTER a sweep cannot push the member's own quote records out of the cap
    for (let i = 0; i < 20; i++) await recordAiCall(t.db, tenant, { id: `aic_cover_${i}`, at: new Date(Date.now() + 1000 + i).toISOString(), memberId: 'm_flood', memberName: '홍수', role: 'sales', kind: 'dashboard', productIds: [], qtyBuckets: [], outcome: 'ok' });
    const kept = await listAiCalls(t.db, tenant, since, 200_000, 10);
    expect(kept.filter((r) => r.memberId === 'm_flood').every((r) => r.kind === 'quote_analysis')).toBe(true);
  });

  it('B-02 request files over the API: checked bytes stored server-side, only people who see the request get them, removal deletes the bytes', async () => {
    const reqId = (await custA.ok<{ requestId: string }>('request.submit', { type: 'inquiry', message: '도면 첨부 문의(LIVE)' })).requestId;
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2000, 7)]);
    const up = (u: ApiUser, body: Record<string, unknown>) => u.req('POST', 'attachments', { tenant: u.tenant, requestId: reqId, kind: 'drawing', commandId: cmdId(), ...body });
    // the generic command endpoint cannot create a file record without the file
    expect((await custA.cmd('request.attach', { requestId: reqId, fileId: `f_${'0'.repeat(32)}`, name: 'x.pdf', mime: 'application/pdf', size: 10, sha256: 'a'.repeat(64) })).status).toBe(403);
    // a renamed program and a type/extension mismatch are refused before anything is stored
    expect((await up(custA, { name: 'setup.pdf', data: Buffer.from('MZ\x90\x00rest').toString('base64') })).status).toBe(400);
    expect((await up(custA, { name: '도면.png', data: pdf.toString('base64') })).status).toBe(400);
    // another customer cannot attach to it
    expect((await up(custB, { name: '도면.pdf', data: pdf.toString('base64') })).status).toBe(403);
    const commandId = cmdId();
    const ok = await custA.req('POST', 'attachments', { tenant: custA.tenant, requestId: reqId, kind: 'drawing', commandId, name: '..\\도면 A.pdf', data: pdf.toString('base64') });
    expect(ok.status).toBe(200);
    const fileId = (ok.body as { result: { fileId: string } }).result.fileId;
    // a retried upload (same key) is the same file, stored once
    const again = await custA.req('POST', 'attachments', { tenant: custA.tenant, requestId: reqId, kind: 'drawing', commandId, name: '..\\도면 A.pdf', data: pdf.toString('base64') });
    expect((again.body as { replayed?: boolean }).replayed).toBe(true);
    expect((await t.db.query('select count(*)::int as n from app.attachment_blobs where owner_id = $1', [reqId])).rows[0]).toEqual({ n: 1 });
    // the customer and staff download the same bytes; another customer gets nothing
    const get = (u: ApiUser) => u.req('GET', 'attachments/file', null, { tenant: u.tenant!, requestId: reqId, fileId });
    const mine = await get(custA);
    expect(mine.status).toBe(200);
    expect(Buffer.from(mine.file!.bytes).equals(pdf)).toBe(true);
    expect(mine.file).toMatchObject({ mime: 'application/pdf', name: '도면 A.pdf' });
    expect((await get(sales)).status).toBe(200);
    expect((await get(custB)).status).toBe(404);
    // tampered bytes are not served as the recorded file
    await t.db.query("update app.attachment_blobs set content = decode(repeat('00', size), 'hex') where file_id = $1", [fileId]);
    expect((await get(custA)).status).toBe(404);
    // removal (customer, request still waiting) deletes the record and the bytes
    expect((await custA.req('POST', 'attachments/remove', { tenant: custA.tenant, requestId: reqId, fileId, commandId: cmdId() })).status).toBe(200);
    expect((await t.db.query('select count(*)::int as n from app.attachment_blobs where file_id = $1', [fileId])).rows[0]).toEqual({ n: 0 });
    const snap = (await custA.snapshot('portal')).body as { ds: DataSet };
    expect(snap.ds.requests[reqId].attachments).toEqual([]);
    // the blob table is closed to database client roles
    const c = new pg.Client({ connectionString: t.url });
    await c.connect();
    await c.query('set role authenticated');
    await expect(c.query('select * from app.attachment_blobs')).rejects.toThrow(/permission denied/);
    await c.end();
  });

  it('B-02 review: bytes before record (no dangling record), no bytes kept for refused or replayed uploads, staff files internal unless shared, duplicates refused, emoji names stored', async () => {
    const reqId = (await custA.ok<{ requestId: string }>('request.submit', { type: 'inquiry', message: '첨부 검토(LIVE)' })).requestId;
    const pdf = (n: number) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2000, n)]);
    const up = (u: ApiUser, body: Record<string, unknown>) => u.req('POST', 'attachments', { tenant: u.tenant, requestId: reqId, kind: 'drawing', commandId: cmdId(), ...body });
    const blobs = async () => (await t.db.query<{ n: number }>('select count(*)::int as n from app.attachment_blobs where owner_id = $1', [reqId])).rows[0].n;
    const files = async (u: ApiUser = owner) => ((await u.snapshot(u === custA ? 'portal' : undefined)).body as { ds: DataSet }).ds.requests[reqId].attachments;
    // P1: the bytes write fails → no record is left pointing at missing bytes
    const q = t.db.query.bind(t.db);
    let failOnce = true;
    t.db.query = (async (sql: string, params?: unknown[]) => {
      if (failOnce && sql.startsWith('insert into app.attachment_blobs')) {
        failOnce = false;
        throw new Error('disk full (test)');
      }
      return q(sql, params);
    }) as typeof t.db.query;
    try {
      expect((await up(custA, { name: '실패.pdf', data: pdf(1).toString('base64') })).status).toBe(500);
    } finally {
      t.db.query = q;
    }
    expect(await files()).toEqual([]);
    expect(await blobs()).toBe(0);
    // a refused command keeps no bytes (another customer's request)
    expect((await up(custB, { name: '남의요청.pdf', data: pdf(2).toString('base64') })).status).toBe(403);
    expect(await blobs()).toBe(0);
    // P2: a long name with an emoji at the cut point is stored (no broken character)
    const longName = `${'a'.repeat(95)}😀${'b'.repeat(10)}.pdf`;
    const e = await up(custA, { name: longName, data: pdf(3).toString('base64') });
    expect(e.status).toBe(200);
    // P2: the same content twice on one request is refused, nothing extra stored
    const dup = await up(custA, { name: '다른이름.pdf', data: pdf(3).toString('base64') });
    expect(dup.status).toBe(400);
    expect((dup.body as { error?: { code: string } }).error?.code).toBe('DUPLICATE');
    expect(await blobs()).toBe(1);
    // P1: a staff file is internal by default — the customer neither lists nor downloads it; a shared one reaches them
    const internal = await up(sales, { name: '내부_원가검토.pdf', data: pdf(4).toString('base64') });
    const shared = await up(sales, { name: '회신_사양서.pdf', data: pdf(5).toString('base64'), shared: true });
    expect([internal.status, shared.status]).toEqual([200, 200]);
    const internalId = (internal.body as { result: { fileId: string } }).result.fileId;
    const sharedId = (shared.body as { result: { fileId: string } }).result.fileId;
    expect((await files()).map((f) => [f.name.slice(-12), f.uploadedBy, f.shared])).toEqual([['aaaaaa😀.pdf', 'customer', true], ['내부_원가검토.pdf', 'staff', false], ['회신_사양서.pdf', 'staff', true]]);
    expect((await files(custA)).map((f) => f.name.slice(-12))).toEqual(['aaaaaa😀.pdf', '회신_사양서.pdf']);
    expect((await files())[0].name).toBe(`${'a'.repeat(95)}😀.pdf`); // cut by whole characters, emoji kept intact
    const get = (u: ApiUser, fileId: string) => u.req('GET', 'attachments/file', null, { tenant: u.tenant!, requestId: reqId, fileId });
    expect((await get(custA, internalId)).status).toBe(404);
    expect((await get(custA, sharedId)).status).toBe(200);
    // P2: replaying an upload after its file was removed answers 409 and does not bring the bytes back
    const commandId = cmdId();
    const first = await custA.req('POST', 'attachments', { tenant: custA.tenant, requestId: reqId, kind: 'photo', commandId, name: '현장.pdf', data: pdf(6).toString('base64') });
    const fid = (first.body as { result: { fileId: string } }).result.fileId;
    expect((await custA.req('POST', 'attachments/remove', { tenant: custA.tenant, requestId: reqId, fileId: fid, commandId: cmdId() })).status).toBe(200);
    const replay = await custA.req('POST', 'attachments', { tenant: custA.tenant, requestId: reqId, kind: 'photo', commandId, name: '현장.pdf', data: pdf(6).toString('base64') });
    expect(replay.status).toBe(409);
    expect((replay.body as { error?: { code: string } }).error?.code).toBe('FILE_REMOVED');
    expect((await t.db.query('select count(*)::int as n from app.attachment_blobs where file_id = $1', [fid])).rows[0]).toEqual({ n: 0 });
    // an invalid upload key is refused before anything is stored
    expect((await up(custA, { name: 'x.pdf', data: pdf(7).toString('base64'), commandId: 'bad:key' })).status).toBe(400);
    expect(await blobs()).toBe(3);
    // (re-review P1) an old upload key sent again — to another request — can never delete a file that is on record
    const keptKey = cmdId();
    const kept = await custA.req('POST', 'attachments', { tenant: custA.tenant, requestId: reqId, kind: 'drawing', commandId: keptKey, name: '보관.pdf', data: pdf(8).toString('base64') });
    const keptId = (kept.body as { result: { fileId: string } }).result.fileId;
    await sales.ok('request.receive', { requestId: reqId });
    await sales.ok('request.answer', { requestId: reqId, answer: '도면 확인했습니다. 견적 요청으로 보내 주세요.' });
    const other = (await custA.ok<{ requestId: string }>('request.submit', { type: 'inquiry', message: '다른 문의(키 재사용)' })).requestId;
    const reuse = await custA.req('POST', 'attachments', { tenant: custA.tenant, requestId: other, kind: 'drawing', commandId: keptKey, name: '보관.pdf', data: pdf(8).toString('base64') });
    expect(reuse.status).not.toBe(200);
    expect((await t.db.query('select count(*)::int as n from app.attachment_blobs where file_id = $1', [keptId])).rows[0]).toEqual({ n: 1 });
    expect((await get(sales, keptId)).status).toBe(200);
    // (RT-K) bytes no request lists (an upload that died between storing and recording) go after an hour;
    // bytes on record, and fresh bytes (an upload still in progress), stay
    const tenantId = (await t.db.query<{ id: string }>('select id from app.tenants where slug = $1', [custA.tenant])).rows[0].id;
    const blob = (fileId: string, age: string) =>
      t.db.query(`insert into app.attachment_blobs (tenant_id, file_id, owner_type, owner_id, mime, size, sha256, content, created_at, created_by) values ($1, $2, 'request', $3, 'application/pdf', 4, repeat('0', 64), decode('00000000', 'hex'), now() - interval '${age}', 'test')`, [tenantId, fileId, reqId]);
    const oldOrphan = `f_${'a'.repeat(32)}`;
    const freshOrphan = `f_${'b'.repeat(32)}`;
    await blob(oldOrphan, '2 hours');
    await blob(freshOrphan, '1 minute');
    await t.db.query("update app.attachment_blobs set created_at = now() - interval '3 hours' where file_id = $1", [keptId]);
    expect(await sweepOrphanBlobs(t.db, tenantId, true)).toBe(1);
    const left = (await t.db.query<{ file_id: string }>('select file_id from app.attachment_blobs where tenant_id = $1', [tenantId])).rows.map((r) => r.file_id);
    expect(left).not.toContain(oldOrphan);
    expect(left).toContain(freshOrphan);
    expect(left).toContain(keptId);
    expect((await get(sales, keptId)).status).toBe(200);
    // a retried upload refreshes its bytes' age, so the sweep never takes bytes that are about to be recorded
    await t.db.query("update app.attachment_blobs set created_at = now() - interval '3 hours' where file_id = $1", [keptId]);
    const again = await custA.req('POST', 'attachments', { tenant: custA.tenant, requestId: reqId, kind: 'drawing', commandId: keptKey, name: '보관.pdf', data: pdf(8).toString('base64') });
    expect(again.status).toBe(200);
    const age = (await t.db.query<{ fresh: boolean }>("select created_at > now() - interval '1 minute' as fresh from app.attachment_blobs where file_id = $1", [keptId])).rows[0];
    expect(age.fresh).toBe(true);
  });

  it('optimistic concurrency: stale expected version → 409; parallel commands are serialized (no duplicate codes)', async () => {
    const ds = ((await owner.snapshot()).body as { ds: DataSet }).ds;
    const cust = ds.customers[ids.custB];
    await owner.ok('customer.update', { customerId: cust.id, region: '서울' }, { expectedVersions: { [cust.id]: cust.version } });
    const stale = await sales.cmd('customer.update', { customerId: cust.id, region: '부산' }, { expectedVersions: { [cust.id]: cust.version } });
    expect(stale.status).toBe(409);
    expect(stale.body.error?.code).toBe('STALE_VERSION');
    // 6 purchase drafts at the same time → all succeed with unique codes
    const res = await Promise.all(Array.from({ length: 6 }, () => owner.cmd<{ code: string }>('purchase.create', { materialId: ids.rm2, qty: 1000 })));
    expect(res.map((r) => (r.status === 200 ? 200 : `${r.status}:${r.body.error?.code}`))).toEqual([200, 200, 200, 200, 200, 200]);
    const codes = res.map((r) => r.body.result.code);
    expect(new Set(codes).size).toBe(6);
  });

  it('database guards hold even if application code is bypassed', async () => {
    const tenant = (await t.db.query<{ id: string }>("select id from app.tenants where slug = 'sme-live'")).rows[0].id;
    // production gate: a released work order with a non-approved formulation is rejected by the DB
    const now = new Date().toISOString();
    const fid = 'f_gate_test';
    await t.db.query('insert into app.records (tenant_id, collection, id, version, data, created_at, updated_at) values ($1,$2,$3,1,$4,$5,$5)', [tenant, 'formulations', fid, JSON.stringify({ id: fid, version: 1, tenantId: tenant, status: 'draft' }), now]);
    await expect(t.db.query('insert into app.records (tenant_id, collection, id, version, data, created_at, updated_at) values ($1,$2,$3,1,$4,$5,$5)', [tenant, 'workOrders', 'wo_gate', JSON.stringify({ id: 'wo_gate', version: 1, tenantId: tenant, status: 'released', formulationId: fid }), now])).rejects.toThrow(/FORMULATION_NOT_APPROVED/);
    // invalid status and version jumps are rejected
    await expect(t.db.query('insert into app.records (tenant_id, collection, id, version, data, created_at, updated_at) values ($1,$2,$3,1,$4,$5,$5)', [tenant, 'orders', 'o_bad', JSON.stringify({ id: 'o_bad', version: 1, tenantId: tenant, status: 'teleported' }), now])).rejects.toThrow(/INVALID_STATUS/);
    await expect(t.db.query("update app.records set version = 5, data = jsonb_set(data, '{version}', '5') where tenant_id = $1 and id = $2", [tenant, fid])).rejects.toThrow(/STALE_VERSION/);
    // cross-tenant data: tenantId inside the document must match the row
    await expect(t.db.query('insert into app.records (tenant_id, collection, id, version, data, created_at, updated_at) values ($1,$2,$3,1,$4,$5,$5)', [tenant, 'tasks', 'tk_x', JSON.stringify({ id: 'tk_x', version: 1, tenantId: randomUUID(), status: 'open' }), now])).rejects.toThrow(/check/);
    // negative stock is rejected at COMMIT even inside a multi-row transaction
    await expect(t.db.transaction(async (tx) => {
      await tx.query("insert into app.ledger (tenant_id, id, item_type, item_id, lot_no, kind, on_hand_delta, reserved_delta, unit_price, ref_type, ref_id, occurred_at, created_by, command_id, source) values ($1,'l_neg','material',$2,'X','issue',-999999999,0,0,'test','t',now(),'t','cmd_test_neg','test')", [tenant, ids.rm1]);
    })).rejects.toThrow(/NEGATIVE_STOCK/);
    // per-LOT: the item total stays positive, but one LOT would go below zero → rejected
    const lots = await t.db.query<{ lot_no: string; q: string }>("select lot_no, sum(on_hand_delta)::text as q from app.ledger where tenant_id = $1 and item_id = $2 and lot_no <> '-' group by lot_no having sum(on_hand_delta) > 0 order by lot_no limit 1", [tenant, ids.rm2]);
    const lot = lots.rows[0];
    await expect(t.db.transaction(async (tx) => {
      await tx.query("insert into app.ledger (tenant_id, id, item_type, item_id, lot_no, kind, on_hand_delta, reserved_delta, unit_price, ref_type, ref_id, occurred_at, created_by, command_id, source) values ($1,'l_other','material',$2,'OTHER-LOT','receipt',5000000,0,0,'test','t',now(),'t','cmd_test_lot1','test')", [tenant, ids.rm2]);
      await tx.query("insert into app.ledger (tenant_id, id, item_type, item_id, lot_no, kind, on_hand_delta, reserved_delta, unit_price, ref_type, ref_id, occurred_at, created_by, command_id, source) values ($1,'l_lotneg','material',$2,$3,'issue',$4,0,0,'test','t',now(),'t','cmd_test_lot2','test')", [tenant, ids.rm2, lot.lot_no, -(Number(lot.q) + 1)]);
    })).rejects.toThrow(/NEGATIVE_STOCK .* lot/);
  });

  it('suspended members lose access immediately', async () => {
    const m = await t.db.query<{ member_id: string }>("select member_id from app.members where role = 'quality'");
    expect((await owner.req('POST', 'members/status', { tenant: 'sme-live', memberId: m.rows[0].member_id, status: 'suspended' })).status).toBe(200);
    expect((await qc.snapshot()).status).toBe(403);
  });

  it('backup → restore into a NEW tenant reproduces the data; corrupted backups change nothing; tenants stay isolated', async () => {
    const tenant = (await t.db.query<{ id: string }>("select id from app.tenants where slug = 'sme-live'")).rows[0].id;
    // (red team round 6) the AI call audit is part of the company's records: it travels with the backup
    await recordAiCall(t.db, tenant, { id: 'aic_backup_probe', at: new Date().toISOString(), memberId: 'm_x', memberName: '백업 확인', role: 'sales', kind: 'quote_analysis', productIds: ['p1'], qtyBuckets: ['100~199'], outcome: 'ok' });
    const aiBefore = (await t.db.query<{ n: number }>('select count(*)::int as n from app.ai_calls where tenant_id = $1', [tenant])).rows[0].n;
    const exp = await owner.req('GET', 'export', null, { tenant: 'sme-live' });
    expect(exp.status).toBe(200);
    const backup = exp.body as BackupFile;
    expect((await sales.req('GET', 'export', null, { tenant: 'sme-live' })).status).toBe(403);
    // corrupted file: nothing is created
    const before = (await t.db.query('select count(*)::int as n from app.tenants')).rows[0].n;
    await expect(restoreTenant(t.db, { ...backup, records: backup.records.slice(1) }, 'broken-restore')).rejects.toThrow(/손상|INVALID/);
    await expect(restoreTenant(t.db, { ...backup, aiCalls: [] }, 'broken-restore2')).rejects.toThrow(/손상|INVALID/);
    expect((await t.db.query('select count(*)::int as n from app.tenants')).rows[0].n).toBe(before);
    // restore requires the admin setup code
    expect((await owner.req('POST', 'restore', { backup, newSlug: 'restored-co', setupCode: 'nope-nope-nope' })).status).toBe(403);
    expect((await owner.req('POST', 'restore', { backup, newSlug: 'restored-co', setupCode: SETUP_CODE })).status).toBe(201);
    const restoredId = (await t.db.query<{ id: string }>("select id from app.tenants where slug = 'restored-co'")).rows[0].id;
    expect(backup.aiCalls?.length).toBe(aiBefore);
    // same ids under a new company: keyed per company (migration 007), so no collision with the original rows
    expect((await t.db.query<{ n: number }>('select count(*)::int as n from app.ai_calls where tenant_id = $1', [restoredId])).rows[0].n).toBe(aiBefore);
    expect((await t.db.query<{ n: number }>("select count(*)::int as n from app.ai_calls where id = 'aic_backup_probe'")).rows[0].n).toBe(2);
    const repo = new PgRepository(t.db);
    const a = await repo.load(tenant);
    const b = await repo.load(restoredId);
    for (const coll of ['customers', 'materials', 'products', 'formulations', 'requests', 'quotes', 'orders', 'workOrders', 'shipments', 'inspections'] as const) {
      expect(Object.keys(b[coll]).sort()).toEqual(Object.keys(a[coll]).sort());
    }
    expect(stockPositions(b, 'material')).toEqual(stockPositions(a, 'material'));
    expect(b.ledger.length).toBe(a.ledger.length);
    expect(Object.values(b.orders).every((o) => o.tenantId === restoredId)).toBe(true);
    // B-02 review: the backup has no file contents — restored file records say so instead of offering a failing download
    const withFiles = Object.values(a.requests).filter((r) => r.attachments.some((f) => f.sha256));
    expect(withFiles.length).toBeGreaterThan(0);
    for (const r of withFiles) {
      expect(b.requests[r.id].attachments.length).toBe(r.attachments.length);
      expect(b.requests[r.id].attachments.every((f) => f.contentMissing === true && !f.sha256)).toBe(true);
    }
    // re-export of the restored tenant matches the original counts
    const again = await exportTenant(t.db, restoredId);
    expect(again.checksum).toEqual(backup.checksum);
    // members are restored with the backup (disaster recovery keeps the same people)
    const ma = await t.db.query("select user_id, role from app.members where tenant_id = $1 order by user_id", [tenant]);
    const mb = await t.db.query("select user_id, role from app.members where tenant_id = $1 order by user_id", [restoredId]);
    expect(mb.rows).toEqual(ma.rows);
    // isolation: memberships are per company. The owner now has two and must pick one explicitly.
    expect((await owner.req('GET', 'snapshot', null, { surface: 'ax' })).status).toBe(403);
    expect((await owner.snapshot('ax', 'restored-co')).status).toBe(200);
    const salesMember = await t.db.query<{ member_id: string }>("select member_id from app.members where tenant_id = $1 and role = 'sales'", [restoredId]);
    expect((await owner.req('POST', 'members/status', { tenant: 'restored-co', memberId: salesMember.rows[0].member_id, status: 'suspended' })).status).toBe(200);
    expect((await sales.snapshot('ax', 'sme-live')).status).toBe(200);
    expect((await sales.snapshot('ax', 'restored-co')).status).toBe(403);
    const salesInOther = await sales.req('POST', 'command', { tenant: 'restored-co', commandId: cmdId(), type: 'customer.create', payload: { name: '교차 접근', segment: 'x' } });
    expect(salesInOther.status).toBe(403);
    expect((await sales.req('POST', 'command', { tenant: 'no-such-co', commandId: cmdId(), type: 'customer.create', payload: { name: '교차 접근', segment: 'x' } })).status).toBe(403);
  });
});
