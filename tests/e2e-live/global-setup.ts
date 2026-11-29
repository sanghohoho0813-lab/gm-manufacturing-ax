import { writeFileSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { SignJWT } from 'jose';
import { migrate, pgClient } from '../../src/infrastructure/pg/sql';
import { addMember, createFirstTenant } from '../../src/infrastructure/pg/pgRepository';
import { handleLive } from '../../src/server/liveApi';
import { LIVE_DB, LIVE_JWT_SECRET } from '../../playwright.live.config';

/** Fresh isolated database → migrations → first company → master data → members. */
export default async function globalSetup() {
  if (/supabase\.co|amazonaws|vercel/i.test(LIVE_DB)) throw new Error('Refusing to touch a hosted database.');
  const name = LIVE_DB.split('/').pop()!;
  const admin = new pg.Client({ connectionString: LIVE_DB.replace(/\/[^/]*$/, '/postgres') });
  await admin.connect();
  await admin.query(`drop database if exists ${name} with (force)`);
  await admin.query(`create database ${name}`);
  await admin.end();
  const pool = new pg.Pool({ connectionString: LIVE_DB });
  const db = pgClient(pool);
  await migrate(db);
  const sign = (sub: string) => new SignJWT({ role: 'authenticated', email: `${sub.slice(0, 6)}@e2e.test` }).setProtectedHeader({ alg: 'HS256' }).setSubject(sub).setAudience('authenticated').setIssuedAt().setExpirationTime('3h').sign(new TextEncoder().encode(LIVE_JWT_SECRET));
  const users = { owner: randomUUID(), sales: randomUUID(), customer: randomUUID() };
  const tenantId = await createFirstTenant(db, { slug: 'live-co', type: 'general_mfg', companyName: '라이브검증(주)', ownerUserId: users.owner, ownerName: '검증 대표' });
  const deps = { db, auth: { jwtSecret: LIVE_JWT_SECRET, audience: 'authenticated' }, setupCode: 'x'.repeat(12), missing: [] };
  const ownerToken = await sign(users.owner);
  let n = 0;
  const cmd = async (type: string, payload: Record<string, unknown>) => {
    const r = await handleLive(deps, { method: 'POST', path: ['command'], query: {}, authorization: `Bearer ${ownerToken}`, clientKey: 'setup', body: { tenant: 'live-co', commandId: `cmd_e2esetup${String(++n).padStart(6, '0')}`, type, payload } });
    if (r.status !== 200) throw new Error(`${type}: ${JSON.stringify(r.body)}`);
    return (r.body as { result: Record<string, string> }).result;
  };
  await cmd('import.records', { collection: 'materials', rows: [{ code: 'RM-A', name: '실리콘 폴리머(검증)', price: 6000, unit: 'kg', supplier: '검증 공급사', category: 'polymer' }, { code: 'RM-B', name: '탄산칼슘(검증)', price: 400, unit: 'kg', supplier: '검증 공급사', category: 'filler_extending' }] });
  const mats = (await pool.query("select data->>'id' as id, data->>'code' as code from app.records where collection = 'materials'")).rows as { id: string; code: string }[];
  const id = (c: string) => mats.find((m) => m.code === c)!.id;
  await cmd('product.create', { code: 'LV-1', name: '검증 실란트', fillWeightG: 300, listPrice: 4000, minOrderQty: 100, isPublic: true, lines: [{ materialId: id('RM-A'), bp: 4000 }, { materialId: id('RM-B'), bp: 6000 }] });
  const { customerId } = await cmd('customer.create', { name: '검증 고객사', segment: '건설' });
  await addMember(db, tenantId, { memberId: 'm_sales', userId: users.sales, role: 'sales', customerId: null, name: '검증 영업' });
  await addMember(db, tenantId, { memberId: 'm_cust', userId: users.customer, role: 'customer', customerId, name: '검증 고객 담당' });
  await pool.end();
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/live-e2e-tokens.json', JSON.stringify({ owner: ownerToken, sales: await sign(users.sales), customer: await sign(users.customer), stranger: await sign(randomUUID()) }));
}
