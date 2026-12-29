import { writeFileSync, mkdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { SignJWT } from 'jose';
import { migrate, pgClient } from '../../src/infrastructure/pg/sql';
import { addMember, createFirstTenant } from '../../src/infrastructure/pg/pgRepository';
import { handleLive } from '../../src/server/liveApi';
import { LIVE_AUTH_PORT, LIVE_DB, LIVE_JWT_SECRET, LIVE_PASSWORD } from '../../playwright.live.config';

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
  const sign = (sub: string, email = `${sub.slice(0, 6)}@e2e.test`, ttl = '3h') => new SignJWT({ role: 'authenticated', email }).setProtectedHeader({ alg: 'HS256' }).setSubject(sub).setAudience('authenticated').setIssuedAt().setExpirationTime(ttl).sign(new TextEncoder().encode(LIVE_JWT_SECRET));
  const users = { owner: randomUUID(), sales: randomUUID(), customer: randomUUID() };
  const authServer = startMockAuth({ ...users, stranger: randomUUID() }, sign);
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
  return async () => {
    await new Promise<void>((r) => authServer.close(() => r()));
  };
}

/**
 * A local stand-in for Supabase Auth (GoTrue) — only the three calls the app's server makes: password grant,
 * refresh grant (rotating: a used refresh token is refused, like GoTrue after its reuse window) and logout
 * (revokes the user's refresh tokens). Tokens are signed with the isolated test secret. Never a real project.
 */
function startMockAuth(ids: Record<'owner' | 'sales' | 'customer' | 'stranger', string>, sign: (sub: string, email?: string, ttl?: string) => Promise<string>): Server {
  const byEmail = new Map(Object.entries(ids).map(([who, sub]) => [`${who}@e2e.test`, sub]));
  const refresh = new Map<string, { sub: string; email: string }>();
  const issue = async (sub: string, email: string) => {
    const rt = randomUUID();
    refresh.set(rt, { sub, email });
    return { access_token: await sign(sub, email, '1h'), token_type: 'bearer', expires_in: 3600, refresh_token: rt, user: { id: sub, email } };
  };
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (req.headers.apikey !== 'test-anon-key-not-real') return send(401, { msg: 'no apikey' });
      const url = new URL(req.url ?? '/', 'http://x');
      const body = raw ? (JSON.parse(raw) as Record<string, string>) : {};
      if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
        const sub = byEmail.get(String(body.email));
        if (!sub || body.password !== LIVE_PASSWORD) return send(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
        return send(200, await issue(sub, String(body.email)));
      }
      if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token') {
        const cur = refresh.get(String(body.refresh_token));
        if (!cur) return send(400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token: Refresh Token Not Found' });
        refresh.delete(String(body.refresh_token));
        return send(200, await issue(cur.sub, cur.email));
      }
      if (url.pathname === '/auth/v1/logout') {
        const token = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
        const sub = token ? JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString() || '{}').sub : null;
        for (const [k, v] of refresh) if (v.sub === sub) refresh.delete(k);
        res.writeHead(204).end();
        return;
      }
      send(404, { msg: 'not found' });
    });
  });
  server.listen(LIVE_AUTH_PORT, '127.0.0.1');
  return server;
}
