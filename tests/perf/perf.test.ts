import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { seedTypeB } from '@/seed/typeB';
import { seedTypeA } from '@/seed/typeA';
import type { DataSet } from '@/domain/types';
import { projectDataSet } from '@/domain/permissions';
import { moneyKpis } from '@/domain/kpi';
import { coachCandidates } from '@/domain/coach';
import { derivedFor } from '@/domain/derived';
import { buildSchedule, lateRisks } from '@/domain/engines/scheduling';
import { reorderSuggestions, stockPositions } from '@/domain/engines/inventory';
import { runAiAction } from '@/domain/ai/actions';
import { PgRepository } from '@/infrastructure/pg/pgRepository';
import { actorFor } from '../integration/helpers';
import { ApiUser, createTestDb, depsFor, pgAvailable, tokenFor, type TestDb } from '../db/helpers';
import { copiesFor, recordCount, scaleUp, timeAsync, timeIt } from './scale';

/**
 * B-07 performance measurement (round 6). Measures, it does not assert speed: the only assertions are that the
 * work completes and returns data. Results go to docs via `PERF_OUT=<file>`; the table in docs/QA_REPORT.md is
 * copied from a run on this container (numbers depend on the machine).
 */
const NOW = '2026-12-15T01:00:00.000Z';
const rows: string[] = [];
const row = (...c: (string | number)[]) => rows.push(`| ${c.join(' | ')} |`);
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)}MB`;

function sizes(seed: DataSet): { label: string; ds: DataSet }[] {
  return [
    { label: 'seed', ds: scaleUp(seed, 1) },
    { label: '~10k', ds: scaleUp(seed, copiesFor(seed, 10_000)) },
    { label: '~50k', ds: scaleUp(seed, copiesFor(seed, 50_000)) },
  ];
}

describe('B-07 DEMO engines (browser does the same work on every screen)', () => {
  for (const [name, seed, owner, cust] of [
    ['누리실링', seedTypeB(NOW), 'sme_u_owner', 'sme_cu_c01'],
    ['지엠코리아', seedTypeA(NOW), 'gm_u_owner', null],
  ] as const) {
    it(`${name}: projection, dashboard numbers, missions, schedule, stock, AI briefing`, () => {
      for (const { label, ds } of sizes(seed)) {
        const o = actorFor(ds, owner);
        const custId = cust ?? Object.values(ds.members).find((m) => m.role === 'customer')?.id;
        const c = custId ? actorFor(ds, custId) : null;
        const t = {
          projOwner: timeIt(() => projectDataSet(ds, o, NOW)),
          projCust: c ? timeIt(() => projectDataSet(ds, c, NOW)) : -1,
          kpi: timeIt(() => moneyKpis(ds, NOW)),
          coach: timeIt(() => coachCandidates(ds, NOW)),
          schedule: timeIt(() => lateRisks(ds, NOW, buildSchedule(ds, NOW))),
          stock: timeIt(() => {
            stockPositions(ds, 'material');
            stockPositions(ds, 'product');
            reorderSuggestions(ds, NOW);
          }),
          ai: timeIt(() => runAiAction(ds, o, NOW, { spot: 'dashboard' })),
        };
        const json = JSON.stringify(ds).length;
        row('DEMO', name, label, recordCount(ds), t.projOwner, t.projCust, t.kpi, t.coach, t.schedule, t.stock, t.ai, mb(json));
        expect(t.kpi).toBeGreaterThanOrEqual(0);
      }
    });
  }
});

describe('B-23 server-side results for LIVE roles without recipes (computed on every snapshot of 영업·구매)', () => {
  for (const [name, seed] of [['누리실링', seedTypeB(NOW)], ['지엠코리아', seedTypeA(NOW)]] as const) {
    it(`${name}: derivedFor(sales) and derivedFor(purchasing)`, () => {
      for (const { label, ds } of sizes(seed)) {
        let size = 0;
        const sales = timeIt(() => derivedFor(ds, 'sales', NOW));
        const purchasing = timeIt(() => { size = JSON.stringify(derivedFor(ds, 'purchasing', NOW)).length; });
        row('B-23', name, label, recordCount(ds), `${sales}ms`, `${purchasing}ms`, `${(size / 1024).toFixed(0)}KB`);
        expect(size).toBeGreaterThan(0);
      }
    });
  }
});

describe.skipIf(!(await pgAvailable()))('B-07 LIVE on isolated Postgres (every snapshot and every command loads the whole company)', () => {
  let t: TestDb;
  afterAll(async () => t?.drop());

  async function load(ds: DataSet): Promise<{ tenantId: string; slug: string; ownerToken: string; ownerId: string }> {
    const slug = `perf-${randomUUID().slice(0, 8)}`;
    const tenantId = (await t.db.query<{ id: string }>('insert into app.tenants (slug, type, company_name, settings) values ($1,$2,$3,$4) returning id', [slug, ds.meta.type, ds.meta.companyName, JSON.stringify(ds.settings)])).rows[0].id;
    const ownerId = randomUUID();
    await t.db.query("insert into app.members (tenant_id, member_id, user_id, role, name, can_approve) values ($1, 'm_owner', $2, 'owner', '성능 측정', true)", [tenantId, ownerId]);
    const recs = (['customers', 'materials', 'priceChanges', 'products', 'formulations', 'projects', 'experiments', 'recommendations', 'requests', 'quotes', 'orders', 'workOrders', 'stepRecords', 'inspections', 'shipments', 'samples', 'claims', 'purchaseOrders', 'tasks'] as const).flatMap((c) =>
      Object.values(ds[c]).map((d) => ({ collection: c, id: d.id, version: d.version, data: { ...d, tenantId }, created_at: d.createdAt, updated_at: d.updatedAt })),
    );
    for (let i = 0; i < recs.length; i += 1000) {
      await t.db.query(
        'insert into app.records (tenant_id, collection, id, version, data, created_at, updated_at) select $1, x.collection, x.id, x.version, x.data, x.created_at, x.updated_at from jsonb_to_recordset($2::jsonb) as x(collection text, id text, version int, data jsonb, created_at timestamptz, updated_at timestamptz)',
        [tenantId, JSON.stringify(recs.slice(i, i + 1000))],
      );
    }
    // the demo history goes in as it is: since round 6 every LOT is received before use and never below zero, so
    // the database's per-LOT check at commit accepts it unchanged (it refused the old pseudo-LOT write-offs)
    const led = ds.ledger.map((l) => ({ ...l, source: 'test' }));
    for (let i = 0; i < led.length; i += 2000) {
      await t.db.query(
        `insert into app.ledger (tenant_id, id, item_type, item_id, lot_no, kind, on_hand_delta, reserved_delta, unit_price, ref_type, ref_id, occurred_at, created_by, command_id, reversal_of, note, source)
         select $1, v->>'id', v->>'itemType', v->>'itemId', v->>'lotNo', v->>'kind', (v->>'onHandDelta')::bigint, (v->>'reservedDelta')::bigint, (v->>'unitPrice')::bigint, v->>'refType', v->>'refId', (v->>'occurredAt')::timestamptz, v->>'createdBy', v->>'commandId', v->>'reversalOf', coalesce(v->>'note', ''), v->>'source'
         from jsonb_array_elements($2::jsonb) with ordinality as e(v, ord) order by ord`,
        [tenantId, JSON.stringify(led.slice(i, i + 2000))],
      );
    }
    return { tenantId, slug, ownerToken: await tokenFor(ownerId), ownerId };
  }

  it('누리실링 scaled: repository load, owner snapshot over the API, one command over the API', async () => {
    t = await createTestDb();
    const deps = depsFor(t.db);
    for (const { label, ds } of sizes(seedTypeB(NOW))) {
      const { tenantId, slug, ownerId } = await load(ds);
      const repo = new PgRepository(t.db);
      const loadMs = await timeAsync(() => repo.load(tenantId));
      const owner = new ApiUser(deps, ownerId, await tokenFor(ownerId), slug);
      let bytes = 0;
      const snapMs = await timeAsync(async () => {
        const r = await owner.snapshot();
        expect(r.status).toBe(200);
        bytes = JSON.stringify(r.body).length;
      });
      const cust = Object.values(ds.customers)[0];
      let n = 0;
      const cmdMs = await timeAsync(async () => {
        n++;
        const r = await owner.cmd('customer.update', { customerId: cust.id, region: n % 2 ? '서울' : '부산' });
        expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(200);
      });
      row('LIVE', '누리실링', label, recordCount(ds), loadMs, snapMs, cmdMs, mb(bytes));
    }
  });
});

afterAll(() => {
  const out = process.env.PERF_OUT;
  const text = rows.join('\n');
  console.log(`\n${text}\n`);
  if (out) writeFileSync(out, `${text}\n`);
});
