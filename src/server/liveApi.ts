import type { Actor, DataSet, Member, Role, TenantType } from '@/domain/types';
import { derivedFor, type DerivedPlan } from '@/domain/derived';

/**
 * B-23: the server-side results take ~40–80 ms on a seed-sized company and ~2–3.5 s at 50k records (QA_REPORT B-23
 * row). After one change every open 영업·구매 screen reloads at once, so the same result is reused for the same
 * company, change number, role and minute (results only — never the data). Per server instance, small and bounded.
 */
const derivedCache = new Map<string, DerivedPlan | null>();
function cachedDerived(ds: DataSet, role: Role, nowIso: string): DerivedPlan | null {
  const key = `${ds.meta.tenantId}:${ds.meta.revision}:${role}:${nowIso.slice(0, 16)}`;
  if (derivedCache.has(key)) return derivedCache.get(key) ?? null;
  let d: DerivedPlan | null;
  try {
    d = derivedFor(ds, role, nowIso);
  } catch (e) {
    // one engine error must not take the whole workspace away from 영업·구매: no server results → those screens show
    // their reason (recipe-hidden-notice) while everything else keeps working
    console.error('[live] server-side results failed', (e as Error)?.message);
    return null;
  }
  if (derivedCache.size >= 200) derivedCache.delete(derivedCache.keys().next().value as string);
  derivedCache.set(key, d);
  return d;
}
import { cleanSyncedPrefs } from '@/config/prefsSync';
import { DomainError } from '@/domain/money';
import { projectDataSet } from '@/domain/permissions';
import { executeCommand } from '@/application/execute';
import { aiPrecheck, quoteAnalysisFor, quotePrecheck, runAiAction, type AiRequest } from '@/domain/ai/actions';
import { newId } from '@/application/tx';
import { PgRepository, addMember, createFirstTenant, exportTenant, listAiCalls, recordAiCall, restoreTenant, setMemberStatus, type BackupFile } from '@/infrastructure/pg/pgRepository';
import { AI_BURST_RULE, aiBursts, aiCallKindOf, describeAiCall, type AiCallKind, type AiCallOutcome } from '@/domain/aiAudit';
import { can } from '@/domain/permissions';
import { ATTACHMENT_MAX_BYTES, checkAttachment, hasContent } from '@/domain/attachments';
import { FILE_COMMANDS } from '@/application/handlers/attachments';
import { createHash } from 'node:crypto';
import type { SqlClient } from '@/infrastructure/pg/sql';
import { RateLimiter, safeEqual, verifyAccessToken, type AuthConfig } from '@/infrastructure/auth';

/**
 * Framework-independent LIVE API. The Next.js route only adapts HTTP to this function, so the
 * whole server contract (auth → membership → role → projection → command) is testable against an
 * isolated Postgres without a browser.
 */
export interface LiveDeps {
  db: SqlClient | null;
  auth: AuthConfig;
  setupCode?: string;
  /** Names of required settings that are missing (→ 503 with a setup hint, never a crash). */
  missing: string[];
}

export interface ApiRequest {
  method: string;
  path: string[];
  query: Record<string, string>;
  authorization: string | null;
  clientKey: string;
  body: unknown;
}

export interface ApiResponse {
  status: number;
  body: unknown;
  /** B-02: a file download (the route sends these bytes instead of JSON). */
  file?: { bytes: Uint8Array; mime: string; name: string };
}

const STATUS_BY_CODE: Record<string, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  TENANT_NOT_FOUND: 404,
  NO_MEMBERSHIP: 403,
  RATE_LIMITED: 429,
  NOT_CONFIGURED: 503,
  SETUP_DONE: 409,
  STALE_VERSION: 409,
  IDEMPOTENCY_CONFLICT: 409,
  CONFLICT_RETRY: 409,
  DUPLICATE_ID: 409,
};

const setupLimiter = new RateLimiter(5, 15 * 60_000);
// global ceiling: client keys can be rotated (forwarded headers), so the admin code also has a
// per-instance cap across ALL clients and is only checked AFTER a valid login token
const setupGlobalLimiter = new RateLimiter(20, 15 * 60_000);
const commandLimiter = new RateLimiter(240, 60_000);
const readLimiter = new RateLimiter(600, 60_000);
/** AI and quote analysis load and compute over the whole company data — a tighter per-member budget. */
const aiLimiter = new RateLimiter(60, 60_000);
/** B-02: uploads are large — a separate, smaller budget per client and per member. */
const uploadLimiter = new RateLimiter(30, 10 * 60_000);
// B-02 review P2: the tight budget is per member (after sign-in); per address only a loose ceiling (offices share one)
const uploadIpLimiter = new RateLimiter(300, 10 * 60_000);

const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;
const ROLES: Role[] = ['owner', 'manager', 'sales', 'researcher', 'production', 'quality', 'purchasing', 'customer'];

function fail(e: unknown): ApiResponse {
  if (e instanceof DomainError) return { status: STATUS_BY_CODE[e.code] ?? 400, body: { ok: false, error: { code: e.code, message: e.message } } };
  // Never leak internals (SQL, stack) to the client.
  console.error('[live-api]', e);
  return { status: 500, body: { ok: false, error: { code: 'INTERNAL', message: '서버에서 처리하지 못했습니다. 잠시 후 다시 시도해 주세요. 데이터는 변경되지 않았습니다.' } } };
}

function str(v: unknown, field: string, max = 200): string {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new DomainError('INVALID_INPUT', `${field} 값을 확인해 주세요.`);
  return v.trim();
}

interface Membership {
  tenantId: string;
  slug: string;
  type: TenantType;
  companyName: string;
  memberId: string;
  role: Role;
  customerId: string | null;
  name: string;
}

async function memberships(db: SqlClient, userId: string): Promise<Membership[]> {
  const r = await db.query<{ tenant_id: string; slug: string; type: TenantType; company_name: string; member_id: string; role: Role; customer_id: string | null; name: string }>(
    "select m.tenant_id, t.slug, t.type, t.company_name, m.member_id, m.role, m.customer_id, m.name from app.members m join app.tenants t on t.id = m.tenant_id where m.user_id = $1 and m.status = 'active' order by t.slug",
    [userId],
  );
  return r.rows.map((x) => ({ tenantId: x.tenant_id, slug: x.slug, type: x.type, companyName: x.company_name, memberId: x.member_id, role: x.role, customerId: x.customer_id, name: x.name }));
}

async function resolve(deps: LiveDeps, req: ApiRequest, tenantSlug?: string): Promise<{ db: SqlClient; actor: Actor; ms: Membership }> {
  const db = deps.db!;
  const token = req.authorization?.startsWith('Bearer ') ? req.authorization.slice(7) : null;
  const { userId } = await verifyAccessToken(token, deps.auth);
  const all = await memberships(db, userId);
  if (!all.length) throw new DomainError('NO_MEMBERSHIP', '이 계정은 아직 회사에 등록되지 않았습니다. 관리자에게 초대를 요청해 주세요.');
  const ms = tenantSlug ? all.find((m) => m.slug === tenantSlug) : all.length === 1 ? all[0] : null;
  if (!ms) throw new DomainError('FORBIDDEN', tenantSlug ? '이 회사에 접근할 권한이 없습니다.' : '접속할 회사를 선택해 주세요.');
  return { db, ms, actor: { userId: ms.memberId, role: ms.role, tenantId: ms.tenantId, customerId: ms.customerId, name: ms.name } };
}

function outcomeOf(e: unknown): AiCallOutcome {
  if (!(e instanceof DomainError)) return 'error';
  if (e.code === 'FORBIDDEN') return 'denied';
  if (e.code === 'RATE_LIMITED') return 'limited';
  if (e.code === 'INVALID_INPUT' || e.code === 'NOT_FOUND') return 'invalid';
  return 'error';
}

/**
 * B-16: run an AI / quote-analysis call and record it (who, when, what, quantity range, outcome) —
 * also when it is refused or rate-limited. No record → no result: if the record cannot be written,
 * the call fails instead of running unaudited.
 */
const lastLimitedLog = new Map<string, number>();

async function audited<T>(db: SqlClient, actor: Actor, kind: AiCallKind, raw: unknown, run: () => Promise<T>): Promise<T> {
  const what = describeAiCall(kind, raw);
  const rec = (outcome: AiCallOutcome) => recordAiCall(db, actor.tenantId, { id: newId('aic'), at: new Date().toISOString(), memberId: actor.userId, memberName: actor.name, role: actor.role, kind, ...what, outcome });
  let result: T;
  try {
    result = await run();
  } catch (e) {
    // a client hammering the rate limit is logged once a minute per member, not once per refused request
    const outcome = outcomeOf(e);
    const k = `${actor.tenantId}|${actor.userId}`;
    const repeatLimited = outcome === 'limited' && Date.now() - (lastLimitedLog.get(k) ?? 0) < 60_000;
    if (!repeatLimited) {
      if (outcome === 'limited') lastLimitedLog.set(k, Date.now());
      try {
        await rec(outcome);
      } catch (auditErr) {
        console.error('[live-api] ai audit write failed', auditErr);
      }
    }
    throw e;
  }
  await rec('ok');
  return result;
}

/** B-02: does any request of the company (as stored now) list this file? */
/**
 * (RT-K) File bytes that no request lists — left by an upload that died between storing and recording, or by a
 * removal whose delete failed — are never served (a download needs the record) but would stay forever. They go after
 * an hour, checked at most once an hour per company, in one pass over the company's requests (best effort). A retried
 * upload refreshes its bytes' age first (see the upsert), so bytes about to be recorded are never taken.
 */
const lastSweep = new Map<string, number>();
export const ORPHAN_BLOB_AGE = '1 hour';
export async function sweepOrphanBlobs(db: SqlClient, tenantId: string, force = false): Promise<number> {
  const now = Date.now();
  if (!force && now - (lastSweep.get(tenantId) ?? 0) < 3_600_000) return 0;
  lastSweep.set(tenantId, now);
  if (lastSweep.size > 5000) for (const [k, t] of lastSweep) if (now - t > 3_600_000) lastSweep.delete(k);
  const r = await db.query<{ file_id: string }>(
    `with refs as (
       select distinct a->>'fileId' as file_id
         from app.records r, jsonb_array_elements(case when jsonb_typeof(r.data->'attachments') = 'array' then r.data->'attachments' else '[]'::jsonb end) a
        where r.tenant_id = $1 and r.collection = 'requests')
     delete from app.attachment_blobs b
      where b.tenant_id = $1 and b.created_at < now() - interval '${ORPHAN_BLOB_AGE}'
        and not exists (select 1 from refs where refs.file_id = b.file_id)
     returning b.file_id`,
    [tenantId],
  );
  return r.rows.length;
}

async function fileReferenced(db: SqlClient, tenantId: string, fileId: string): Promise<boolean> {
  const r = await db.query("select 1 from app.records where tenant_id = $1 and collection = 'requests' and data->'attachments' @> $2::jsonb limit 1", [tenantId, JSON.stringify([{ fileId }])]);
  return r.rows.length > 0;
}

/** B-02: does the request record (as stored now) list this file? */
async function requestHasFile(db: SqlClient, tenantId: string, requestId: string, fileId: string): Promise<boolean> {
  const r = await db.query("select 1 from app.records where tenant_id = $1 and collection = 'requests' and id = $2 and data->'attachments' @> $3::jsonb", [tenantId, requestId, JSON.stringify([{ fileId }])]);
  return r.rows.length > 0;
}

export async function handleLive(deps: LiveDeps, req: ApiRequest): Promise<ApiResponse> {
  try {
    const route = `${req.method} ${req.path.join('/')}`;
    if (route === 'GET status') {
      let setupDone: boolean | null = null;
      if (deps.db && !deps.missing.length) {
        try {
          setupDone = !!(await deps.db.query('select 1 from app.setup_state')).rowCount;
        } catch {
          return { status: 503, body: { ok: false, configured: false, missing: [], error: { code: 'DB_UNREACHABLE', message: '데이터베이스에 연결할 수 없거나 마이그레이션이 적용되지 않았습니다(SETUP.md 2단계).' } } };
        }
      }
      return { status: deps.missing.length ? 503 : 200, body: { ok: !deps.missing.length, configured: !deps.missing.length, missing: deps.missing, setupDone } };
    }
    if (deps.missing.length || !deps.db) throw new DomainError('NOT_CONFIGURED', `운영 설정이 완료되지 않았습니다: ${deps.missing.join(', ')}`);

    switch (route) {
      case 'GET me': {
        readLimiter.check(req.clientKey);
        const token = req.authorization?.startsWith('Bearer ') ? req.authorization.slice(7) : null;
        const { userId, email } = await verifyAccessToken(token, deps.auth);
        const ms = await memberships(deps.db, userId);
        return { status: 200, body: { ok: true, userId, email, memberships: ms.map(({ tenantId: _t, ...m }) => m) } };
      }
      case 'POST setup': {
        if (!deps.setupCode || deps.setupCode.length < 12) throw new DomainError('NOT_CONFIGURED', '최초 설정 코드(SETUP_CODE, 12자 이상)가 서버에 설정되지 않았습니다.');
        const b = (req.body ?? {}) as Record<string, unknown>;
        const token = req.authorization?.startsWith('Bearer ') ? req.authorization.slice(7) : null;
        const { userId } = await verifyAccessToken(token, deps.auth); // login first: no anonymous code guessing
        setupLimiter.check(`setup:${userId}`);
        setupLimiter.check(`setup:${req.clientKey}`);
        setupGlobalLimiter.check('setup');
        if (!safeEqual(String(b.setupCode ?? ''), deps.setupCode)) throw new DomainError('FORBIDDEN', '최초 설정 코드가 올바르지 않습니다.');
        const slug = str(b.slug, '회사 주소', 40).toLowerCase();
        if (!SLUG.test(slug)) throw new DomainError('INVALID_INPUT', '회사 주소는 영문 소문자·숫자·하이픈 2~40자입니다.');
        const type = b.type === 'materials_rnd' || b.type === 'general_mfg' ? b.type : null;
        if (!type) throw new DomainError('INVALID_INPUT', '기업 유형을 선택해 주세요.');
        const tenantId = await createFirstTenant(deps.db, { slug, type, companyName: str(b.companyName, '회사명', 120), ownerUserId: userId, ownerName: str(b.ownerName, '대표자 이름', 40) });
        return { status: 201, body: { ok: true, slug, tenantCreated: !!tenantId } };
      }
      case 'GET snapshot': {
        readLimiter.check(req.clientKey);
        const { db, actor, ms } = await resolve(deps, req, req.query.tenant);
        const surface = req.query.surface === 'portal' ? 'portal' : 'ax';
        if (surface === 'ax' && actor.role === 'customer') throw new DomainError('FORBIDDEN', '거래처 계정은 고객 포털만 사용할 수 있습니다.');
        const ds = await new PgRepository(db).load(actor.tenantId);
        ds.meta.companyName = ms.companyName;
        ds.meta.shortName = ms.companyName;
        const projected = projectDataSet(ds, actor);
        // B-23: recipe-based results for roles without recipes, computed here on the full data (domain/derived.ts)
        if (surface === 'ax') projected.meta.derived = cachedDerived(ds, actor.role, new Date().toISOString());
        return { status: 200, body: { ok: true, ds: projected, actor, type: ms.type } };
      }
      case 'GET prefs': {
        // B-09: the signed-in member's own screen settings (any role, customers too) — nothing about anyone else
        readLimiter.check(req.clientKey);
        const { db, actor } = await resolve(deps, req, req.query.tenant);
        const r = await db.query<{ prefs: unknown }>('select prefs from app.member_prefs where tenant_id = $1 and member_id = $2', [actor.tenantId, actor.userId]);
        return { status: 200, body: { ok: true, prefs: cleanSyncedPrefs(r.rows[0]?.prefs) } };
      }
      case 'POST prefs': {
        commandLimiter.check(req.clientKey);
        const b = (req.body ?? {}) as Record<string, unknown>;
        const { db, actor } = await resolve(deps, req, typeof b.tenant === 'string' ? b.tenant : undefined);
        const prefs = cleanSyncedPrefs(b.prefs);
        if (!Object.keys(prefs).length) throw new DomainError('INVALID_INPUT', '저장할 화면 설정이 없습니다.');
        // merged into what is stored (a screen that only knows some keys never wipes the others)
        await db.query(
          `insert into app.member_prefs (tenant_id, member_id, prefs, updated_at) values ($1, $2, $3::jsonb, now())
           on conflict (tenant_id, member_id) do update set prefs = app.member_prefs.prefs || excluded.prefs, updated_at = now()`,
          [actor.tenantId, actor.userId, JSON.stringify(prefs)],
        );
        return { status: 200, body: { ok: true, prefs } };
      }
      case 'GET revision': {
        // B-19: a cheap "did anything change?" check — screens fetch the whole snapshot only when this number moves
        // (a full snapshot is ~26MB at 50k records). Staff only: the count of everything the company processed is
        // internal; customer portals keep the plain periodic reload of their own small snapshot.
        readLimiter.check(req.clientKey);
        const { db, actor } = await resolve(deps, req, req.query.tenant);
        if (actor.role === 'customer') throw new DomainError('FORBIDDEN', '거래처 계정은 변경 확인을 사용하지 않습니다.');
        const r = await db.query<{ revision: string }>('select revision from app.tenants where id = $1', [actor.tenantId]);
        return { status: 200, body: { ok: true, revision: Number(r.rows[0]?.revision ?? 0) } };
      }
      case 'POST command': {
        commandLimiter.check(req.clientKey);
        const b = (req.body ?? {}) as Record<string, unknown>;
        const { db, actor } = await resolve(deps, req, typeof b.tenant === 'string' ? b.tenant : undefined);
        const repo = new PgRepository(db);
        const cmd = { commandId: String(b.commandId ?? ''), type: String(b.type ?? ''), payload: b.payload as Record<string, unknown>, expectedVersions: (b.expectedVersions ?? undefined) as Record<string, number> | undefined };
        // B-02: a file record only comes with its file, through the upload endpoint
        if (FILE_COMMANDS.has(cmd.type)) throw new DomainError('FORBIDDEN', '파일은 파일 올리기 기능으로만 붙이거나 지울 수 있습니다.');
        // executeCommand re-runs a command computed on stale data (CONFLICT_RETRY) on fresh data
        const res = await executeCommand(repo, actor, cmd, { source: 'live' });
        // (re-review) no company-wide revision here: customers send commands too, and screens use GET revision
        if (res.ok) return { status: 200, body: { ok: true, result: res.result, replayed: res.replayed } };
        if (res.error.code === 'INTERNAL') {
          console.error('[live-api] command failed', cmd.type, res.error.details);
          return { status: 500, body: { ok: false, error: { code: 'INTERNAL', message: res.error.message } } };
        }
        return { status: STATUS_BY_CODE[res.error.code] ?? 400, body: res };
      }
      case 'POST attachments': {
        // B-02: check the member's right to the request (command layer) and the file itself, then keep the bytes
        const b = (req.body ?? {}) as Record<string, unknown>;
        uploadIpLimiter.check(`up:${req.clientKey}`);
        const { db, actor } = await resolve(deps, req, typeof b.tenant === 'string' ? b.tenant : undefined);
        uploadLimiter.check(`up:${actor.tenantId}:${actor.userId}`);
        const data = typeof b.data === 'string' ? b.data : '';
        if (!data || data.length > Math.ceil(ATTACHMENT_MAX_BYTES / 3) * 4 + 4) throw new DomainError('FILE_TOO_LARGE', '파일이 비었거나 3MB를 넘습니다.');
        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new DomainError('INVALID_FILE', '파일 내용을 읽을 수 없습니다.');
        const bytes = new Uint8Array(Buffer.from(data, 'base64'));
        const f = checkAttachment(String(b.name ?? ''), bytes);
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        const commandId = String(b.commandId ?? '');
        if (!/^[A-Za-z0-9_-]{8,80}$/.test(commandId)) throw new DomainError('INVALID_COMMAND_ID', '요청 식별자가 올바르지 않습니다. 화면을 새로고침한 뒤 다시 시도해 주세요.');
        // the same upload retried (same key) → the same file id → replayed, never stored twice
        const fileId = `f_${createHash('sha256').update(`${actor.tenantId}|${actor.userId}|${commandId}`).digest('hex').slice(0, 32)}`;
        const requestId = String(b.requestId ?? '');
        const repo = new PgRepository(db);
        // B-02 review P1: bytes FIRST (idempotent on the file id), then the record. A record never points at
        // missing bytes; bytes no record points at are removed right away (failed or refused command, replay of
        // an upload whose file was already removed).
        const ins = await db.query<{ file_id: string; inserted: boolean }>(
          'insert into app.attachment_blobs (tenant_id, file_id, owner_type, owner_id, mime, size, sha256, content, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (tenant_id, file_id) do update set created_at = now() returning file_id, (xmax = 0) as inserted',
          [actor.tenantId, fileId, 'request', requestId, f.mime, f.size, sha256, Buffer.from(bytes), actor.userId],
        );
        // a retry of the same upload refreshes the stored bytes' age (the orphan sweep never takes bytes about to be
        // recorded) but did not store them — only a fresh insert counts as "stored here"
        const insertedHere = ins.rows[0]?.inserted === true;
        // (re-review P1) only bytes THIS call stored are ever removed here, and only when no request lists the file —
        // an old upload key sent again (other request, conflict) can never delete a file that is on record
        const dropIfUnreferenced = async () => {
          if (insertedHere && !(await fileReferenced(db, actor.tenantId, fileId))) {
            await db.query('delete from app.attachment_blobs where tenant_id = $1 and file_id = $2 and owner_id = $3', [actor.tenantId, fileId, requestId]);
          }
        };
        let res;
        try {
          res = await executeCommand(repo, actor, { commandId, type: 'request.attach', payload: { requestId, fileId, name: f.name, mime: f.mime, size: f.size, sha256, kind: b.kind, ...(b.shared === undefined ? {} : { shared: b.shared }) } }, { source: 'live' });
        } catch (e) {
          await dropIfUnreferenced().catch(() => undefined);
          throw e;
        }
        if (!res.ok) {
          await dropIfUnreferenced();
          return { status: STATUS_BY_CODE[res.error.code] ?? 400, body: res };
        }
        if (res.replayed && !(await requestHasFile(db, actor.tenantId, requestId, fileId))) {
          // B-02 review P2: this upload was already made and the file removed since — do not bring the bytes back
          await dropIfUnreferenced();
          return { status: 409, body: { ok: false, error: { code: 'FILE_REMOVED', message: '이 파일은 이미 올린 뒤 지워졌습니다. 다시 붙이려면 파일을 새로 선택해 주세요.' } } };
        }
        await sweepOrphanBlobs(db, actor.tenantId).catch(() => 0);
        return { status: 200, body: { ok: true, result: { fileId, name: f.name, size: f.size }, replayed: res.replayed } };
      }
      case 'GET attachments/file': {
        // B-02: the member must see the request AND the file on it in their own projection
        readLimiter.check(req.clientKey);
        const { db, actor } = await resolve(deps, req, req.query.tenant);
        const ds = projectDataSet(await new PgRepository(db).load(actor.tenantId), actor);
        const r = ds.requests[String(req.query.requestId ?? '')];
        const ref = r?.attachments.find((a) => a.fileId === req.query.fileId);
        if (!r || !ref) throw new DomainError('NOT_FOUND', '파일을 찾을 수 없거나 볼 권한이 없습니다.');
        if (!hasContent(ref)) throw new DomainError('NOT_FOUND', '이 파일은 이름만 기록되어 있습니다(내용 없음).');
        const row = await db.query<{ mime: string; sha256: string; content: Buffer }>('select mime, sha256, content from app.attachment_blobs where tenant_id = $1 and file_id = $2 and owner_type = $3 and owner_id = $4', [actor.tenantId, ref.fileId, 'request', r.id]);
        const blob = row.rows[0];
        if (!blob || blob.sha256 !== ref.sha256 || createHash('sha256').update(blob.content).digest('hex') !== ref.sha256) throw new DomainError('NOT_FOUND', '파일 내용이 없거나 기록과 다릅니다. 담당자에게 다시 보내 달라고 요청해 주세요.');
        return { status: 200, body: null, file: { bytes: new Uint8Array(blob.content), mime: ref.mime, name: ref.name } };
      }
      case 'POST attachments/remove': {
        const b = (req.body ?? {}) as Record<string, unknown>;
        commandLimiter.check(req.clientKey);
        const { db, actor } = await resolve(deps, req, typeof b.tenant === 'string' ? b.tenant : undefined);
        const requestId = String(b.requestId ?? '');
        const fileId = String(b.fileId ?? '');
        const res = await executeCommand(new PgRepository(db), actor, { commandId: String(b.commandId ?? ''), type: 'request.detach', payload: { requestId, fileId } }, { source: 'live' });
        if (!res.ok) return { status: STATUS_BY_CODE[res.error.code] ?? 400, body: res };
        // removed from the request → the bytes go too (no copy kept)
        await db.query('delete from app.attachment_blobs where tenant_id = $1 and file_id = $2 and owner_id = $3', [actor.tenantId, fileId, requestId]);
        await sweepOrphanBlobs(db, actor.tenantId).catch(() => 0);
        return { status: 200, body: { ok: true } };
      }
      case 'POST ai': {
        // AI actions run on the FULL server data; only the role-filtered briefing leaves the server
        readLimiter.check(req.clientKey);
        const b = (req.body ?? {}) as Record<string, unknown>;
        const { db, actor, ms } = await resolve(deps, req, typeof b.tenant === 'string' ? b.tenant : undefined);
        const briefing = await audited(db, actor, aiCallKindOf(b.request), b.request, async () => {
          aiLimiter.check(`ai:${actor.tenantId}:${actor.userId}`);
          aiPrecheck(b.request, actor, ms.type); // refuse before loading any company data
          const ds = await new PgRepository(db).load(actor.tenantId);
          return runAiAction(ds, actor, new Date().toISOString(), b.request as AiRequest);
        });
        return { status: 200, body: { ok: true, briefing } };
      }
      case 'POST analyze/quote': {
        // quote analysis for roles that may not see material prices or recipes (e.g. sales)
        readLimiter.check(req.clientKey);
        const b = (req.body ?? {}) as Record<string, unknown>;
        const { db, actor } = await resolve(deps, req, typeof b.tenant === 'string' ? b.tenant : undefined);
        const analyses = await audited(db, actor, 'quote_analysis', b, async () => {
          aiLimiter.check(`ai:${actor.tenantId}:${actor.userId}`);
          quotePrecheck(actor); // refuse before loading any company data
          const ds = await new PgRepository(db).load(actor.tenantId);
          return quoteAnalysisFor(ds, actor, new Date().toISOString(), { lines: b.lines, requestedDate: b.requestedDate ?? null });
        });
        return { status: 200, body: { ok: true, analyses } };
      }
      case 'GET audit/ai': {
        // B-16: owners and managers review AI / quote-analysis calls and the burst warnings
        readLimiter.check(req.clientKey);
        const { db, actor } = await resolve(deps, req, req.query.tenant);
        if (!can(actor.role, 'audit.read')) throw new DomainError('FORBIDDEN', 'AI 호출 기록은 대표·관리자만 볼 수 있습니다.');
        const now = new Date().toISOString();
        const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
        const calls = await listAiCalls(db, actor.tenantId, since, 500);
        // warnings are judged on every call of the look-back window, not only on the newest 500 shown
        const recent = await listAiCalls(db, actor.tenantId, new Date(Date.now() - AI_BURST_RULE.lookbackHours * 3_600_000).toISOString(), 200_000, 5_000);
        return { status: 200, body: { ok: true, calls, bursts: aiBursts(recent, now), rule: AI_BURST_RULE } };
      }
      case 'GET export': {
        readLimiter.check(req.clientKey);
        const { db, actor } = await resolve(deps, req, req.query.tenant);
        if (actor.role !== 'owner') throw new DomainError('FORBIDDEN', '백업은 대표(소유자)만 내려받을 수 있습니다.');
        return { status: 200, body: await exportTenant(db, actor.tenantId) };
      }
      case 'POST restore': {
        const b = (req.body ?? {}) as Record<string, unknown>;
        const { userId: restorer } = await verifyAccessToken(req.authorization?.startsWith('Bearer ') ? req.authorization.slice(7) : null, deps.auth);
        setupLimiter.check(`restore:${restorer}`);
        setupLimiter.check(`restore:${req.clientKey}`);
        setupGlobalLimiter.check('setup');
        if (!deps.setupCode || !safeEqual(String(b.setupCode ?? ''), deps.setupCode)) throw new DomainError('FORBIDDEN', '복원에는 관리자 설정 코드가 필요합니다.');
        const slug = str(b.newSlug, '새 회사 주소', 40).toLowerCase();
        if (!SLUG.test(slug)) throw new DomainError('INVALID_INPUT', '회사 주소 형식이 올바르지 않습니다.');
        await restoreTenant(deps.db, b.backup as BackupFile, slug);
        return { status: 201, body: { ok: true, slug } };
      }
      case 'POST members': {
        const b = (req.body ?? {}) as Record<string, unknown>;
        const { db, actor, ms } = await resolve(deps, req, typeof b.tenant === 'string' ? b.tenant : undefined);
        if (actor.role !== 'owner') throw new DomainError('FORBIDDEN', '구성원 초대는 대표(소유자)만 할 수 있습니다.');
        const role = ROLES.includes(b.role as Role) ? (b.role as Role) : null;
        if (!role || role === 'owner') throw new DomainError('INVALID_INPUT', '역할을 확인해 주세요.');
        if (role === 'researcher' && ms.type !== 'materials_rnd') throw new DomainError('INVALID_INPUT', '연구원 역할은 연구개발형(TYPE A) 회사에서만 사용합니다.');
        const userId = str(b.userId, '사용자 ID', 36);
        if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new DomainError('INVALID_INPUT', '사용자 ID(Supabase Auth UUID) 형식이 올바르지 않습니다.');
        const memberId = newId('m');
        await addMember(db, actor.tenantId, { memberId, userId, role, customerId: role === 'customer' ? str(b.customerId, '거래처', 80) : null, name: str(b.name, '이름', 40), title: typeof b.title === 'string' ? b.title.slice(0, 40) : '', canApprove: role !== 'customer' && b.canApprove === true });
        return { status: 201, body: { ok: true, memberId } };
      }
      case 'POST members/status': {
        const b = (req.body ?? {}) as Record<string, unknown>;
        const { db, actor } = await resolve(deps, req, typeof b.tenant === 'string' ? b.tenant : undefined);
        if (actor.role !== 'owner') throw new DomainError('FORBIDDEN', '구성원 관리는 대표(소유자)만 할 수 있습니다.');
        const memberId = str(b.memberId, '구성원', 80);
        if (memberId === actor.userId) throw new DomainError('INVALID_INPUT', '본인 계정은 정지할 수 없습니다.');
        const status = b.status === 'suspended' ? 'suspended' : 'active';
        await setMemberStatus(db, actor.tenantId, memberId, status);
        return { status: 200, body: { ok: true } };
      }
      default:
        return { status: 404, body: { ok: false, error: { code: 'NOT_FOUND', message: '지원하지 않는 요청입니다.' } } };
    }
  } catch (e) {
    return fail(e);
  }
}

export type LiveSnapshot = { ok: true; ds: DataSet; actor: Actor; type: TenantType };
export type { Member };
