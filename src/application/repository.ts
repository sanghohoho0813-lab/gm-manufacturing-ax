import type { CommandRecord, DataSet } from '@/domain/types';
import type { ChangeSet } from './tx';
import { DomainError } from '@/domain/money';

/**
 * Persistence port. Implementations MUST commit a ChangeSet atomically:
 *  - command id unique per tenant (idempotency),
 *  - every update's expectedVersion equals the stored version (no last-write-wins),
 *  - inserts must not collide,
 *  - ledger / events / audit appended in the same transaction.
 */
export interface Repository {
  readonly kind: 'memory' | 'local' | 'postgres';
  load(tenantId: string): Promise<DataSet>;
  /** On replay (same command id + same payload) returns the STORED result of the first commit. */
  commit(tenantId: string, record: CommandRecord, cs: ChangeSet): Promise<{ revision: number; replayed: boolean; result?: unknown }>;
}

/** Apply a change set to an in-memory data set (used by memory/local repositories). Throws on conflicts. */
export function applyChangeSet(ds: DataSet, record: CommandRecord, cs: ChangeSet): { revision: number; replayed: boolean; result?: unknown } {
  const prev = ds.commands[record.commandId];
  if (prev) {
    if (prev.payloadHash === record.payloadHash && prev.actorId === record.actorId) return { revision: ds.meta.revision, replayed: true, result: prev.result };
    throw new DomainError('IDEMPOTENCY_CONFLICT', '같은 요청 번호로 다른 내용이 전송되었습니다. 화면을 새로고침해 주세요.', { commandId: record.commandId });
  }
  // Commands are computed on a snapshot. If anything committed since (another tab, device frame or
  // user), the command is re-run on fresh data — this also covers ledger-only commands and codes.
  if (cs.baseRevision !== ds.meta.revision) throw new DomainError('CONFLICT_RETRY', '동시에 처리된 작업이 있어 최신 데이터로 다시 계산합니다.');
  for (const ch of cs.changes) {
    const coll = ds[ch.collection] as Record<string, { version: number }>;
    const existing = coll[ch.entity.id];
    if (ch.expectedVersion === null) {
      if (existing) throw new DomainError('DUPLICATE_ID', '이미 저장된 항목입니다.', { id: ch.entity.id });
    } else if (!existing || existing.version !== ch.expectedVersion) {
      throw new DomainError('STALE_VERSION', '다른 사용자가 먼저 수정했습니다. 최신 내용을 불러온 뒤 다시 시도해 주세요.', { id: ch.entity.id, expected: ch.expectedVersion, actual: existing?.version ?? null });
    }
  }
  for (const ch of cs.changes) {
    (ds[ch.collection] as Record<string, unknown>)[ch.entity.id] = ch.entity;
  }
  ds.ledger.push(...cs.ledger);
  ds.proofEvents.push(...cs.events);
  ds.audit.push(...cs.audit);
  for (const v of cs.eventVerifications) {
    const ev = ds.proofEvents.find((e) => e.id === v.id);
    if (ev) {
      ev.verifiedBy = v.verifiedBy;
      ev.verifiedAt = v.verifiedAt;
      ev.evidenceStatus = ev.source === 'live' ? 'LIVE_VERIFIED' : ev.evidenceStatus;
    }
  }
  for (const [k, v] of Object.entries(cs.counters)) ds.counters[k] = Math.max(ds.counters[k] ?? 0, v);
  if (cs.settingsPatch) ds.settings = { ...ds.settings, ...cs.settingsPatch };
  ds.commands[record.commandId] = record;
  ds.meta.revision += 1;
  ds.meta.lastUpdatedAt = record.at;
  return { revision: ds.meta.revision, replayed: false };
}

/** In-memory repository for unit/integration tests. Deep-clones on load so callers cannot mutate state. */
export class MemoryRepository implements Repository {
  readonly kind = 'memory' as const;
  private store = new Map<string, string>();
  /** Test hook: fail the next commit (simulates a save failure / network drop). */
  failNextCommit: Error | null = null;

  constructor(datasets: DataSet[] = []) {
    for (const ds of datasets) this.store.set(ds.meta.tenantId, JSON.stringify(ds));
  }

  async load(tenantId: string): Promise<DataSet> {
    const raw = this.store.get(tenantId);
    if (!raw) throw new DomainError('TENANT_NOT_FOUND', '회사 데이터를 찾을 수 없습니다.', { tenantId });
    return JSON.parse(raw) as DataSet;
  }

  async commit(tenantId: string, record: CommandRecord, cs: ChangeSet) {
    if (this.failNextCommit) {
      const e = this.failNextCommit;
      this.failNextCommit = null;
      throw e;
    }
    const ds = await this.load(tenantId);
    const res = applyChangeSet(ds, record, cs);
    if (!res.replayed) this.store.set(tenantId, JSON.stringify(ds));
    return res;
  }

  put(ds: DataSet) {
    this.store.set(ds.meta.tenantId, JSON.stringify(ds));
  }
}
