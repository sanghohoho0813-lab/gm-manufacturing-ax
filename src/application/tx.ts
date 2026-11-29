import type {
  Actor,
  AuditEntry,
  BaseEntity,
  DataSet,
  EntityCollection,
  LedgerEntry,
  ProofEvent,
  RecordSource,
  TenantSettings,
} from '@/domain/types';
import { DomainError } from '@/domain/money';
import { classifyEvidence } from '@/domain/evidence';
import { toLocalDate } from '@/domain/calendar';

export interface Command<P = Record<string, unknown>> {
  commandId: string;
  type: string;
  payload: P;
  /** Optimistic concurrency: entity id → version the user saw. */
  expectedVersions?: Record<string, number>;
}

export interface CommandContext {
  actor: Actor;
  now: string;
  source: RecordSource;
}

export interface Change {
  collection: EntityCollection;
  entity: BaseEntity;
  /** null = insert (must not exist); number = version the entity had when read. */
  expectedVersion: number | null;
}

export interface ChangeSet {
  changes: Change[];
  ledger: LedgerEntry[];
  events: ProofEvent[];
  audit: AuditEntry[];
  counters: Record<string, number>;
  /** Proof-event verification updates (the only allowed mutation of the append-only log). */
  eventVerifications: { id: string; verifiedBy: string; verifiedAt: string }[];
  /** Tenant settings patch (shallow merge). */
  settingsPatch: Partial<TenantSettings> | null;
  /** Tenant revision the command was computed against. LIVE commits are serialized per tenant and
   * re-run on fresh data when another command committed in between (see PgRepository). */
  baseRevision: number;
}

export function newId(prefix: string): string {
  const uuid = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${uuid.replace(/-/g, '').slice(0, 20)}`;
}

type EntityOf<C extends EntityCollection> = DataSet[C][string];
type Draft<C extends EntityCollection> = Omit<EntityOf<C>, keyof BaseEntity> & Partial<Pick<BaseEntity, 'id'>>;

/**
 * Transaction builder used by every command handler. Reads see staged writes; nothing is
 * persisted until the repository commits the whole ChangeSet atomically.
 */
export class Tx {
  private staged = new Map<string, Change>();
  private ledgerEntries: LedgerEntry[] = [];
  private eventList: ProofEvent[] = [];
  private auditList: AuditEntry[] = [];
  private counterUpdates: Record<string, number> = {};
  private verifications: ChangeSet['eventVerifications'] = [];
  private settingsPatchValue: Partial<TenantSettings> | null = null;
  private viewCache: DataSet | null = null;

  constructor(
    readonly ds: DataSet,
    readonly ctx: CommandContext,
    readonly cmd: Command,
  ) {}

  get actor(): Actor {
    return this.ctx.actor;
  }

  get now(): string {
    return this.ctx.now;
  }

  get today(): string {
    return toLocalDate(this.ctx.now, this.ds.settings.timezone);
  }

  private key(collection: string, id: string) {
    return `${collection}:${id}`;
  }

  find<C extends EntityCollection>(collection: C, id: string | null | undefined): EntityOf<C> | null {
    if (!id) return null;
    const staged = this.staged.get(this.key(collection, id));
    if (staged) return staged.entity as EntityOf<C>;
    return (this.ds[collection] as Record<string, EntityOf<C>>)[id] ?? null;
  }

  get<C extends EntityCollection>(collection: C, id: string | null | undefined, label = '대상'): EntityOf<C> {
    const e = this.find(collection, id);
    if (!e) throw new DomainError('NOT_FOUND', `${label}을(를) 찾을 수 없습니다.`, { collection, id });
    return e;
  }

  all<C extends EntityCollection>(collection: C): EntityOf<C>[] {
    const base = { ...(this.ds[collection] as Record<string, EntityOf<C>>) };
    for (const ch of this.staged.values()) if (ch.collection === collection) base[ch.entity.id] = ch.entity as EntityOf<C>;
    return Object.values(base);
  }

  /** A DataSet view including staged changes — for engines that need the post-change state. */
  view(): DataSet {
    if (this.viewCache) return this.viewCache;
    const v: DataSet = { ...this.ds, settings: { ...this.ds.settings, ...(this.settingsPatchValue ?? {}) }, ledger: [...this.ds.ledger, ...this.ledgerEntries] };
    for (const ch of this.staged.values()) {
      const coll = { ...(v[ch.collection] as Record<string, BaseEntity>) };
      coll[ch.entity.id] = ch.entity;
      (v as unknown as Record<string, unknown>)[ch.collection] = coll;
    }
    this.viewCache = v;
    return v;
  }

  insert<C extends EntityCollection>(collection: C, draft: Draft<C>, summary?: string): EntityOf<C> {
    const id = draft.id ?? newId(collection.slice(0, 3));
    if (this.find(collection, id)) throw new DomainError('DUPLICATE_ID', '이미 존재하는 항목입니다.', { collection, id });
    const entity = {
      ...draft,
      id,
      tenantId: this.ds.meta.tenantId,
      version: 1,
      createdAt: this.now,
      createdBy: this.actor.userId,
      updatedAt: this.now,
      updatedBy: this.actor.userId,
      source: this.ctx.source,
    } as unknown as EntityOf<C>;
    this.staged.set(this.key(collection, id), { collection, entity: entity as BaseEntity, expectedVersion: null });
    this.viewCache = null;
    this.auditList.push(this.auditEntry(collection, id, summary ?? '생성', null, entity));
    return entity;
  }

  update<C extends EntityCollection>(collection: C, id: string, patch: Partial<EntityOf<C>>, summary?: string): EntityOf<C> {
    const k = this.key(collection, id);
    const existing = this.staged.get(k);
    const current = (existing?.entity ?? (this.ds[collection] as Record<string, BaseEntity>)[id]) as EntityOf<C> | undefined;
    if (!current) throw new DomainError('NOT_FOUND', '수정할 항목을 찾을 수 없습니다.', { collection, id });
    const expected = this.cmd.expectedVersions?.[id];
    const original = existing ? existing.expectedVersion : (current as BaseEntity).version;
    if (expected !== undefined && original !== null && expected !== original) {
      throw new DomainError('STALE_VERSION', '다른 사용자가 먼저 수정했습니다. 최신 내용을 불러온 뒤 다시 시도해 주세요.', { collection, id, expected, actual: original });
    }
    const next = {
      ...current,
      ...patch,
      id,
      tenantId: (current as BaseEntity).tenantId,
      version: existing ? (current as BaseEntity).version : (current as BaseEntity).version + 1,
      updatedAt: this.now,
      updatedBy: this.actor.userId,
    } as EntityOf<C>;
    this.staged.set(k, { collection, entity: next as BaseEntity, expectedVersion: existing ? existing.expectedVersion : original });
    this.viewCache = null;
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const key of Object.keys(patch)) {
      before[key] = (current as unknown as Record<string, unknown>)[key];
      after[key] = (next as unknown as Record<string, unknown>)[key];
    }
    this.auditList.push(this.auditEntry(collection, id, summary ?? '수정', before, after));
    return next;
  }

  ledger(entry: Omit<LedgerEntry, 'id' | 'tenantId' | 'createdBy' | 'commandId' | 'source' | 'occurredAt' | 'reversalOf' | 'note'> & { note?: string; reversalOf?: string | null; occurredAt?: string }): LedgerEntry {
    if (!Number.isInteger(entry.onHandDelta) || !Number.isInteger(entry.reservedDelta)) throw new DomainError('INVALID_NUMBER', '재고 수량은 정수여야 합니다.');
    const e: LedgerEntry = {
      id: newId('led'),
      tenantId: this.ds.meta.tenantId,
      createdBy: this.actor.userId,
      commandId: this.cmd.commandId,
      source: this.ctx.source,
      occurredAt: entry.occurredAt ?? this.now,
      reversalOf: entry.reversalOf ?? null,
      note: entry.note ?? '',
      ...entry,
    } as LedgerEntry;
    this.ledgerEntries.push(e);
    this.viewCache = null;
    return e;
  }

  event(e: Partial<ProofEvent> & Pick<ProofEvent, 'eventType' | 'entityType' | 'entityId'>): ProofEvent {
    const entity = this.findAny(e.entityType, e.entityId);
    const ev: ProofEvent = {
      id: newId('pev'),
      tenantId: this.ds.meta.tenantId,
      commandId: this.cmd.commandId,
      correlationId: e.correlationId ?? e.entityId,
      actorId: this.actor.userId,
      actorRole: this.actor.role,
      occurredAt: this.now,
      source: this.ctx.source,
      evidenceStatus: classifyEvidence({ source: this.ctx.source }),
      entityVersion: entity?.version ?? 1,
      trigger: '',
      decision: '',
      decisionMethod: 'NONE',
      why: '',
      humanApproval: null,
      result: '',
      kpiKey: null,
      kpiValue: null,
      recommendationId: null,
      verifiedBy: null,
      verifiedAt: null,
      cancelled: false,
      ...e,
    };
    this.eventList.push(ev);
    return ev;
  }

  patchSettings(patch: Partial<TenantSettings>): void {
    this.settingsPatchValue = { ...(this.settingsPatchValue ?? {}), ...patch };
    this.viewCache = null;
  }

  verifyEvent(id: string): void {
    this.verifications.push({ id, verifiedBy: this.actor.userId, verifiedAt: this.now });
  }

  private findAny(entityType: string, id: string): BaseEntity | null {
    const map: Record<string, EntityCollection> = {
      request: 'requests', quote: 'quotes', order: 'orders', workOrder: 'workOrders', inspection: 'inspections', shipment: 'shipments', purchaseOrder: 'purchaseOrders',
      material: 'materials', product: 'products', formulation: 'formulations', experiment: 'experiments', project: 'projects', sample: 'samples', recommendation: 'recommendations', customer: 'customers', task: 'tasks',
    };
    const coll = map[entityType];
    return coll ? (this.find(coll, id) as BaseEntity | null) : null;
  }

  private auditEntry(collection: string, id: string, summary: string, before: unknown, after: unknown): AuditEntry {
    return {
      id: newId('aud'),
      tenantId: this.ds.meta.tenantId,
      at: this.now,
      actorId: this.actor.userId,
      actorRole: this.actor.role,
      commandId: this.cmd.commandId,
      commandType: this.cmd.type,
      entityType: collection,
      entityId: id,
      summary,
      before,
      after,
    };
  }

  nextCode(kind: string): string {
    const ym = this.today.slice(2, 7).replace('-', '');
    const key = `${kind}:${ym}`;
    const n = (this.counterUpdates[key] ?? this.ds.counters[key] ?? 0) + 1;
    this.counterUpdates[key] = n;
    return `${kind}-${ym}-${String(n).padStart(3, '0')}`;
  }

  finish(): ChangeSet {
    return {
      changes: [...this.staged.values()],
      ledger: this.ledgerEntries,
      events: this.eventList,
      audit: this.auditList,
      counters: this.counterUpdates,
      eventVerifications: this.verifications,
      settingsPatch: this.settingsPatchValue,
      baseRevision: this.ds.meta.revision,
    };
  }
}
