import type { AuditEntry, CommandRecord, DataSet, LedgerEntry, Member, ProofEvent, TenantSettings, TenantType } from '@/domain/types';
import { ENTITY_COLLECTIONS } from '@/domain/types';
import type { Repository } from '@/application/repository';
import type { ChangeSet } from '@/application/tx';
import { DomainError } from '@/domain/money';
import { defaultSettings } from '@/config/tenants';
import type { SqlClient } from './sql';
import type { AiCallRecord } from '@/domain/aiAudit';

/**
 * LIVE repository on Postgres. A command commits in ONE transaction:
 *   idempotency row → version-checked updates / inserts → ledger → events → audit → counters → revision.
 * Any conflict rolls the whole transaction back. Integrity is also enforced by the database
 * (status check, production gate, append-only tables, non-negative stock at commit).
 */

interface TenantRow {
  id: string;
  slug: string;
  type: TenantType;
  company_name: string;
  settings: TenantSettings;
  revision: string;
  updated_at: Date;
}

function mapPgError(e: unknown): never {
  const msg = e instanceof Error ? e.message : String(e);
  if (msg.includes('FORMULATION_NOT_APPROVED')) throw new DomainError('FORMULATION_NOT_APPROVED', '승인된 배합만 생산에 사용할 수 있습니다.');
  if (msg.includes('NEGATIVE_STOCK') || msg.includes('NEGATIVE_RESERVATION')) throw new DomainError('NEGATIVE_STOCK', '재고가 음수가 되는 작업은 저장할 수 없습니다.');
  if (msg.includes('STALE_VERSION')) throw new DomainError('STALE_VERSION', '다른 사용자가 먼저 수정했습니다. 최신 내용을 불러온 뒤 다시 시도해 주세요.');
  if (msg.includes('INVALID_STATUS')) throw new DomainError('INVALID_TRANSITION', '허용되지 않는 상태입니다.');
  if (msg.includes('duplicate key')) throw new DomainError('DUPLICATE_ID', '이미 저장된 항목입니다.');
  if (e instanceof DomainError) throw e;
  throw e;
}

export class PgRepository implements Repository {
  readonly kind = 'postgres' as const;
  constructor(private readonly db: SqlClient) {}

  async tenantBySlug(slug: string): Promise<{ id: string; slug: string; type: TenantType } | null> {
    const r = await this.db.query<{ id: string; slug: string; type: TenantType }>('select id, slug, type from app.tenants where slug = $1', [slug]);
    return r.rows[0] ?? null;
  }

  async load(tenantId: string): Promise<DataSet> {
    const t = await this.db.query<TenantRow>('select id, slug, type, company_name, settings, revision, updated_at from app.tenants where id = $1', [tenantId]);
    const row = t.rows[0];
    if (!row) throw new DomainError('TENANT_NOT_FOUND', '회사 데이터를 찾을 수 없습니다.');
    const ds: DataSet = {
      meta: { tenantId: row.id, slug: row.slug, type: row.type, mode: 'LIVE', companyName: row.company_name, shortName: row.company_name, isFictional: false, seedVersion: 'live', seededAt: null, lastUpdatedAt: new Date(row.updated_at).toISOString(), revision: Number(row.revision) },
      settings: { ...defaultSettings(row.type), ...row.settings },
      members: {},
      customers: {},
      materials: {},
      priceChanges: {},
      products: {},
      formulations: {},
      projects: {},
      experiments: {},
      requests: {},
      quotes: {},
      orders: {},
      workOrders: {},
      stepRecords: {},
      inspections: {},
      shipments: {},
      samples: {},
      claims: {},
      purchaseOrders: {},
      tasks: {},
      recommendations: {},
      ledger: [],
      proofEvents: [],
      audit: [],
      commands: {},
      counters: {},
    };
    const members = await this.db.query<{ member_id: string; user_id: string; role: Member['role']; customer_id: string | null; name: string; title: string; can_approve: boolean; status: Member['status']; created_at: Date; updated_at: Date }>('select * from app.members where tenant_id = $1', [tenantId]);
    for (const m of members.rows) {
      ds.members[m.member_id] = { id: m.member_id, tenantId, version: 1, createdAt: new Date(m.created_at).toISOString(), createdBy: 'system', updatedAt: new Date(m.updated_at).toISOString(), updatedBy: 'system', source: 'live', name: m.name, role: m.role, title: m.title, customerId: m.customer_id, status: m.status, canApprove: m.can_approve };
    }
    const recs = await this.db.query<{ collection: string; data: unknown }>('select collection, data from app.records where tenant_id = $1', [tenantId]);
    for (const r of recs.rows) {
      const coll = r.collection as (typeof ENTITY_COLLECTIONS)[number];
      if (coll === 'members') continue;
      const d = r.data as { id: string };
      (ds[coll] as Record<string, unknown>)[d.id] = d;
    }
    const led = await this.db.query<Record<string, unknown>>('select * from app.ledger where tenant_id = $1 order by occurred_at, id', [tenantId]);
    ds.ledger = led.rows.map((e) => ({
      id: e.id as string, tenantId, itemType: e.item_type as LedgerEntry['itemType'], itemId: e.item_id as string, lotNo: e.lot_no as string, kind: e.kind as LedgerEntry['kind'],
      onHandDelta: Number(e.on_hand_delta), reservedDelta: Number(e.reserved_delta), unitPrice: Number(e.unit_price), refType: e.ref_type as string, refId: e.ref_id as string,
      occurredAt: new Date(e.occurred_at as string).toISOString(), createdBy: e.created_by as string, commandId: e.command_id as string, reversalOf: (e.reversal_of as string) ?? null, note: e.note as string, source: e.source as LedgerEntry['source'],
    }));
    const ev = await this.db.query<{ data: ProofEvent; verified_by: string | null; verified_at: Date | null }>('select data, verified_by, verified_at from app.proof_events where tenant_id = $1 order by occurred_at', [tenantId]);
    ds.proofEvents = ev.rows.map((r) => ({ ...r.data, verifiedBy: r.verified_by, verifiedAt: r.verified_at ? new Date(r.verified_at).toISOString() : null, evidenceStatus: r.verified_at ? 'LIVE_VERIFIED' : r.data.evidenceStatus }));
    const au = await this.db.query<{ data: AuditEntry }>('select data from app.audit_log where tenant_id = $1 order by at desc limit 2000', [tenantId]);
    ds.audit = au.rows.map((r) => r.data).reverse();
    const cmds = await this.db.query<{ command_id: string; type: string; payload_hash: string; actor_id: string; at: Date; result: unknown }>('select * from app.commands where tenant_id = $1 order by at desc limit 5000', [tenantId]);
    for (const c of cmds.rows) ds.commands[c.command_id] = { commandId: c.command_id, type: c.type, payloadHash: c.payload_hash, actorId: c.actor_id, at: new Date(c.at).toISOString(), result: c.result };
    const ctr = await this.db.query<{ key: string; value: string }>('select key, value from app.counters where tenant_id = $1', [tenantId]);
    for (const c of ctr.rows) ds.counters[c.key] = Number(c.value);
    return ds;
  }

  async commit(tenantId: string, record: CommandRecord, cs: ChangeSet): Promise<{ revision: number; replayed: boolean; result?: unknown }> {
    try {
      return await this.db.transaction(async (tx) => {
        // Serialize commits per tenant. A command computed on stale data is re-run by the caller
        // (CONFLICT_RETRY) so FIFO lots, codes and stock checks always see the latest state.
        const lock = await tx.query<{ revision: string }>('select revision from app.tenants where id = $1 for update', [tenantId]);
        if (!lock.rows[0]) throw new DomainError('TENANT_NOT_FOUND', '회사 데이터를 찾을 수 없습니다.');
        const ins = await tx.query('insert into app.commands (tenant_id, command_id, type, payload_hash, actor_id, at, result) values ($1,$2,$3,$4,$5,$6,$7) on conflict (tenant_id, command_id) do nothing returning command_id', [tenantId, record.commandId, record.type, record.payloadHash, record.actorId, record.at, JSON.stringify(record.result ?? null)]);
        if (!ins.rowCount) {
          const prev = await tx.query<{ payload_hash: string; actor_id: string; result: unknown }>('select payload_hash, actor_id, result from app.commands where tenant_id = $1 and command_id = $2', [tenantId, record.commandId]);
          if (prev.rows[0]?.payload_hash === record.payloadHash && prev.rows[0]?.actor_id === record.actorId) {
            return { revision: Number(lock.rows[0].revision), replayed: true, result: prev.rows[0].result };
          }
          throw new DomainError('IDEMPOTENCY_CONFLICT', '같은 요청 번호로 다른 내용이 전송되었습니다. 화면을 새로고침해 주세요.');
        }
        if (Number(lock.rows[0].revision) !== cs.baseRevision) throw new DomainError('CONFLICT_RETRY', '동시에 처리된 작업이 있어 최신 데이터로 다시 계산합니다.');
        for (const ch of cs.changes) {
          const e = ch.entity as unknown as { id: string; version: number; createdAt: string; updatedAt: string; tenantId: string };
          if (e.tenantId !== tenantId) throw new DomainError('FORBIDDEN', '다른 회사 데이터에는 쓸 수 없습니다.');
          if (ch.collection === 'members') throw new DomainError('FORBIDDEN', '구성원 정보는 관리 기능으로만 변경합니다.');
          if (ch.expectedVersion === null) {
            await tx.query('insert into app.records (tenant_id, collection, id, version, data, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7)', [tenantId, ch.collection, e.id, e.version, JSON.stringify(e), e.createdAt, e.updatedAt]);
          } else {
            const up = await tx.query('update app.records set version = $5, data = $6, updated_at = $7 where tenant_id = $1 and collection = $2 and id = $3 and version = $4', [tenantId, ch.collection, e.id, ch.expectedVersion, e.version, JSON.stringify(e), e.updatedAt]);
            if (!up.rowCount) throw new DomainError('STALE_VERSION', '다른 사용자가 먼저 수정했습니다. 최신 내용을 불러온 뒤 다시 시도해 주세요.', { id: e.id });
          }
        }
        for (const l of cs.ledger) {
          await tx.query('insert into app.ledger (tenant_id, id, item_type, item_id, lot_no, kind, on_hand_delta, reserved_delta, unit_price, ref_type, ref_id, occurred_at, created_by, command_id, reversal_of, note, source) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)', [tenantId, l.id, l.itemType, l.itemId, l.lotNo, l.kind, l.onHandDelta, l.reservedDelta, l.unitPrice, l.refType, l.refId, l.occurredAt, l.createdBy, l.commandId, l.reversalOf, l.note, l.source]);
        }
        for (const ev of cs.events) {
          await tx.query('insert into app.proof_events (tenant_id, id, event_type, entity_type, entity_id, command_id, occurred_at, source, data) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [tenantId, ev.id, ev.eventType, ev.entityType, ev.entityId, ev.commandId, ev.occurredAt, ev.source, JSON.stringify(ev)]);
        }
        for (const a of cs.audit) {
          await tx.query('insert into app.audit_log (tenant_id, id, at, actor_id, command_id, command_type, entity_type, entity_id, data) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [tenantId, a.id, a.at, a.actorId, a.commandId, a.commandType, a.entityType, a.entityId, JSON.stringify(a)]);
        }
        for (const v of cs.eventVerifications) {
          const r = await tx.query('update app.proof_events set verified_by = $3, verified_at = $4 where tenant_id = $1 and id = $2 and verified_at is null', [tenantId, v.id, v.verifiedBy, v.verifiedAt]);
          if (!r.rowCount) throw new DomainError('ALREADY_VERIFIED', '이미 검증된 기록입니다.');
        }
        for (const [k, v] of Object.entries(cs.counters)) {
          await tx.query('insert into app.counters (tenant_id, key, value) values ($1,$2,$3) on conflict (tenant_id, key) do update set value = greatest(app.counters.value, excluded.value)', [tenantId, k, v]);
        }
        if (cs.settingsPatch) await tx.query('update app.tenants set settings = settings || $2::jsonb where id = $1', [tenantId, JSON.stringify(cs.settingsPatch)]);
        const rev = await tx.query<{ revision: string }>('update app.tenants set revision = revision + 1, updated_at = now() where id = $1 returning revision', [tenantId]);
        return { revision: Number(rev.rows[0].revision), replayed: false };
      });
    } catch (e) {
      mapPgError(e);
    }
  }
}

/** First company + owner, exactly once (guarded by app.setup_state). */
export async function createFirstTenant(db: SqlClient, input: { slug: string; type: TenantType; companyName: string; ownerUserId: string; ownerName: string }): Promise<string> {
  return db.transaction(async (tx) => {
    const done = await tx.query('select 1 from app.setup_state');
    if (done.rowCount) throw new DomainError('SETUP_DONE', '최초 설정은 이미 완료되었습니다.');
    const t = await tx.query<{ id: string }>('insert into app.tenants (slug, type, company_name, settings) values ($1,$2,$3,$4) returning id', [input.slug, input.type, input.companyName, JSON.stringify(defaultSettings(input.type))]);
    const tenantId = t.rows[0].id;
    await tx.query("insert into app.members (tenant_id, member_id, user_id, role, customer_id, name, title, can_approve) values ($1,'m_owner',$2,'owner',null,$3,'대표',true)", [tenantId, input.ownerUserId, input.ownerName]);
    await tx.query('insert into app.setup_state (singleton, completed_at, tenant_id) values (true, now(), $1)', [tenantId]);
    return tenantId;
  });
}

export async function addMember(db: SqlClient, tenantId: string, m: { memberId: string; userId: string; role: Member['role']; customerId: string | null; name: string; title?: string; canApprove?: boolean }) {
  if (m.role === 'customer') {
    const c = await db.query("select 1 from app.records where tenant_id = $1 and collection = 'customers' and id = $2", [tenantId, m.customerId]);
    if (!c.rowCount) throw new DomainError('NOT_FOUND', '거래처를 찾을 수 없습니다.');
  }
  await db.query('insert into app.members (tenant_id, member_id, user_id, role, customer_id, name, title, can_approve) values ($1,$2,$3,$4,$5,$6,$7,$8)', [tenantId, m.memberId, m.userId, m.role, m.customerId, m.name, m.title ?? '', m.canApprove ?? false]);
  await bumpRevision(db, tenantId);
}

export async function setMemberStatus(db: SqlClient, tenantId: string, memberId: string, status: 'active' | 'suspended') {
  await db.query('update app.members set status = $3, updated_at = now() where tenant_id = $1 and member_id = $2', [tenantId, memberId, status]);
  await bumpRevision(db, tenantId);
}

/** B-19: member changes are written outside the command path — they still move the company revision so every open
 *  screen notices (a command that loaded before this retries on the new revision, as with any concurrent commit). */
async function bumpRevision(db: SqlClient, tenantId: string) {
  await db.query('update app.tenants set revision = revision + 1, updated_at = now() where id = $1', [tenantId]);
}

export interface BackupFile {
  format: 'gmx-live-backup';
  version: 1;
  exportedAt: string;
  tenant: { slug: string; type: TenantType; companyName: string; settings: TenantSettings };
  members: Record<string, unknown>[];
  records: { collection: string; data: unknown; created_at?: string | Date; updated_at?: string | Date }[];
  ledger: Record<string, unknown>[];
  proofEvents: Record<string, unknown>[];
  audit: Record<string, unknown>[];
  commands: Record<string, unknown>[];
  counters: Record<string, unknown>[];
  /** B-16 call audit (added in round 6; older backups have none). */
  aiCalls?: Record<string, unknown>[];
  checksum: { records: number; ledger: number; onHandSum: string; aiCalls?: number };
}

export async function exportTenant(db: SqlClient, tenantId: string): Promise<BackupFile> {
  const t = await db.query<TenantRow>('select * from app.tenants where id = $1', [tenantId]);
  if (!t.rows[0]) throw new DomainError('TENANT_NOT_FOUND', '회사를 찾을 수 없습니다.');
  const q = (sql: string) => db.query<Record<string, unknown>>(sql, [tenantId]).then((r) => r.rows.map(({ tenant_id: _t, ...rest }) => rest));
  const records = (await db.query<{ collection: string; data: unknown; created_at: Date; updated_at: Date }>('select collection, data, created_at, updated_at from app.records where tenant_id = $1 order by collection, id', [tenantId])).rows;
  const ledger = await q('select * from app.ledger where tenant_id = $1 order by occurred_at, id');
  const aiCalls = await q('select * from app.ai_calls where tenant_id = $1 order by at, id');
  return {
    format: 'gmx-live-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    tenant: { slug: t.rows[0].slug, type: t.rows[0].type, companyName: t.rows[0].company_name, settings: t.rows[0].settings },
    members: await q('select * from app.members where tenant_id = $1'),
    records,
    ledger,
    proofEvents: await q('select * from app.proof_events where tenant_id = $1'),
    audit: await q('select * from app.audit_log where tenant_id = $1'),
    commands: await q('select * from app.commands where tenant_id = $1'),
    counters: await q('select * from app.counters where tenant_id = $1'),
    aiCalls,
    checksum: { records: records.length, ledger: ledger.length, onHandSum: String(ledger.reduce((s, l) => s + BigInt(String(l.on_hand_delta)), 0n)), aiCalls: aiCalls.length },
  };
}

/** Restore a backup into a NEW tenant (never over existing data). All-or-nothing; verified by checksum. */
export async function restoreTenant(db: SqlClient, backup: BackupFile, newSlug: string): Promise<string> {
  if (backup.format !== 'gmx-live-backup' || backup.version !== 1) throw new DomainError('INVALID_BACKUP', '백업 파일 형식이 올바르지 않습니다.');
  if (backup.records.length !== backup.checksum.records || backup.ledger.length !== backup.checksum.ledger) throw new DomainError('INVALID_BACKUP', '백업 파일이 손상되었습니다(건수 불일치).');
  if (backup.checksum.aiCalls !== undefined && (backup.aiCalls?.length ?? 0) !== backup.checksum.aiCalls) throw new DomainError('INVALID_BACKUP', '백업 파일이 손상되었습니다(AI 호출 기록 건수 불일치).');
  return db.transaction(async (tx) => {
    const t = await tx.query<{ id: string }>('insert into app.tenants (slug, type, company_name, settings) values ($1,$2,$3,$4) returning id', [newSlug, backup.tenant.type, backup.tenant.companyName, JSON.stringify(backup.tenant.settings)]);
    const id = t.rows[0].id;
    const retag = (data: unknown) => ({ ...(data as Record<string, unknown>), tenantId: id });
    for (const m of backup.members) await tx.query('insert into app.members (tenant_id, member_id, user_id, role, customer_id, name, title, can_approve, status) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id, m.member_id, m.user_id, m.role, m.customer_id, m.name, m.title, m.can_approve, m.status]);
    for (const r of backup.records) {
      const d = retag(r.data) as unknown as { id: string; version: number; createdAt: string; updatedAt: string; attachments?: { sha256?: string; contentMissing?: boolean }[] };
      // B-02 review P2: backups carry no file contents — a restored file reference says "name only" instead of
      // offering a download that can only fail
      if (r.collection === 'requests' && Array.isArray(d.attachments)) d.attachments = d.attachments.map(({ sha256: _drop, ...f }) => ({ ...f, contentMissing: true }));
      await tx.query('insert into app.records (tenant_id, collection, id, version, data, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7)', [id, r.collection, d.id, d.version, JSON.stringify(d), r.created_at ?? d.createdAt, r.updated_at ?? d.updatedAt]);
    }
    for (const l of backup.ledger) await tx.query('insert into app.ledger (tenant_id, id, item_type, item_id, lot_no, kind, on_hand_delta, reserved_delta, unit_price, ref_type, ref_id, occurred_at, created_by, command_id, reversal_of, note, source) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)', [id, l.id, l.item_type, l.item_id, l.lot_no, l.kind, l.on_hand_delta, l.reserved_delta, l.unit_price, l.ref_type, l.ref_id, l.occurred_at, l.created_by, l.command_id, l.reversal_of, l.note, l.source]);
    for (const e of backup.proofEvents) await tx.query('insert into app.proof_events (tenant_id, id, event_type, entity_type, entity_id, command_id, occurred_at, source, data, verified_by, verified_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [id, e.id, e.event_type, e.entity_type, e.entity_id, e.command_id, e.occurred_at, e.source, JSON.stringify(e.data), e.verified_by, e.verified_at]);
    for (const a of backup.audit) await tx.query('insert into app.audit_log (tenant_id, id, at, actor_id, command_id, command_type, entity_type, entity_id, data) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id, a.id, a.at, a.actor_id, a.command_id, a.command_type, a.entity_type, a.entity_id, JSON.stringify(a.data)]);
    for (const c of backup.commands) await tx.query('insert into app.commands (tenant_id, command_id, type, payload_hash, actor_id, at, result) values ($1,$2,$3,$4,$5,$6,$7)', [id, c.command_id, c.type, c.payload_hash, c.actor_id, c.at, JSON.stringify(c.result ?? null)]);
    for (const c of backup.counters) await tx.query('insert into app.counters (tenant_id, key, value) values ($1,$2,$3)', [id, c.key, c.value]);
    for (const c of backup.aiCalls ?? []) await tx.query('insert into app.ai_calls (tenant_id, id, at, member_id, member_name, role, kind, product_ids, qty_buckets, outcome) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [id, c.id, c.at, c.member_id, c.member_name, c.role, c.kind, c.product_ids, c.qty_buckets, c.outcome]);
    const sum = await tx.query<{ s: string }>('select coalesce(sum(on_hand_delta),0)::text as s from app.ledger where tenant_id = $1', [id]);
    if (sum.rows[0].s !== backup.checksum.onHandSum) throw new DomainError('INVALID_BACKUP', '복원 후 재고 합계가 백업과 다릅니다.');
    return id;
  });
}

/** B-16: append one AI / quote-analysis call record (append-only table app.ai_calls). */
export async function recordAiCall(db: SqlClient, tenantId: string, r: AiCallRecord): Promise<void> {
  await db.query(
    'insert into app.ai_calls (tenant_id, id, at, member_id, member_name, role, kind, product_ids, qty_buckets, outcome) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [tenantId, r.id, r.at, r.memberId, r.memberName.slice(0, 80), r.role, r.kind, r.productIds.slice(0, 20), r.qtyBuckets.slice(0, 20), r.outcome],
  );
}

/**
 * B-16: AI call records of one tenant since a time (newest first). With perMember, each member keeps their own
 * newest `perMember` records, so one member's flood cannot push everyone else's evidence out (re-review R10);
 * quote records are kept before other calls, so cheap calls cannot push a member's own sweep out (red team).
 */
export async function listAiCalls(db: SqlClient, tenantId: string, sinceIso: string, limit = 500, perMember?: number): Promise<AiCallRecord[]> {
  const cols = 'id, at, member_id, member_name, role, kind, product_ids, qty_buckets, outcome';
  const res = await db.query<{ id: string; at: Date | string; member_id: string; member_name: string; role: AiCallRecord['role']; kind: AiCallRecord['kind']; product_ids: string[]; qty_buckets: string[]; outcome: AiCallRecord['outcome'] }>(
    perMember
      ? `select ${cols} from (select ${cols}, row_number() over (partition by member_id order by (kind in ('quote', 'quote_analysis')) desc, at desc) as rn from app.ai_calls where tenant_id = $1 and at >= $2) t where rn <= $4 order by at desc limit $3`
      : `select ${cols} from app.ai_calls where tenant_id = $1 and at >= $2 order by at desc limit $3`,
    perMember ? [tenantId, sinceIso, Math.min(Math.max(1, limit), 200_000), Math.min(Math.max(1, perMember), 20_000)] : [tenantId, sinceIso, Math.min(Math.max(1, limit), 20_000)],
  );
  return res.rows.map((x) => ({ id: x.id, at: new Date(x.at).toISOString(), memberId: x.member_id, memberName: x.member_name, role: x.role, kind: x.kind, productIds: x.product_ids ?? [], qtyBuckets: x.qty_buckets ?? [], outcome: x.outcome }));
}
