import { claimHandlers } from './handlers/claims';
import { attachmentHandlers } from './handlers/attachments';
import type { Actor, DataSet, RecordSource } from '@/domain/types';
import { DomainError } from '@/domain/money';
import { assertCanRun } from '@/domain/permissions';
import { Tx, type Command } from './tx';
import type { Repository } from './repository';
import { salesHandlers, type Handler } from './handlers/sales';
import { productionHandlers } from './handlers/production';
import { inventoryHandlers } from './handlers/inventory';
import { rndHandlers } from './handlers/rnd';
import { systemHandlers } from './handlers/system';
import { masterHandlers } from './handlers/master';

export const HANDLERS: Record<string, Handler> = {
  ...salesHandlers,
  ...productionHandlers,
  ...inventoryHandlers,
  ...rndHandlers,
  ...systemHandlers,
  ...masterHandlers,
  ...claimHandlers,
  ...attachmentHandlers,
};

export interface CommandResult<R = unknown> {
  ok: true;
  result: R;
  replayed: boolean;
  revision: number;
}

export interface CommandFailure {
  ok: false;
  error: { code: string; message: string; details: Record<string, unknown> };
}

/** Stable JSON (sorted keys) so equal payloads hash equally regardless of key order. */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const keys = Object.keys(v as Record<string, unknown>).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`).join(',')}}`;
}

export async function hashPayload(type: string, payload: unknown): Promise<string> {
  const data = new TextEncoder().encode(`${type}|${stableStringify(payload)}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const COMMAND_ID = /^[A-Za-z0-9_-]{8,80}$/;

/**
 * Execute one command. Same code path in DEMO (browser, local repository) and LIVE (server,
 * Postgres repository). The actor MUST come from the authenticated session — never from input.
 */
export async function executeCommand<R = unknown>(
  repo: Repository,
  actor: Actor,
  cmd: Command,
  opts: { now?: string; source?: RecordSource; preloaded?: DataSet } = {},
): Promise<CommandResult<R> | CommandFailure> {
  // A command computed on stale data is re-run on a fresh snapshot (bounded, jittered back-off).
  for (let attempt = 0; ; attempt++) {
    const res = await executeOnce<R>(repo, actor, cmd, attempt === 0 ? opts : { ...opts, preloaded: undefined });
    if (res.ok || res.error.code !== 'CONFLICT_RETRY' || attempt >= 9) return res;
    await new Promise((r) => setTimeout(r, Math.round((3 + Math.random() * 20) * (attempt + 1))));
  }
}

async function executeOnce<R = unknown>(
  repo: Repository,
  actor: Actor,
  cmd: Command,
  opts: { now?: string; source?: RecordSource; preloaded?: DataSet },
): Promise<CommandResult<R> | CommandFailure> {
  try {
    if (!COMMAND_ID.test(cmd.commandId)) throw new DomainError('INVALID_COMMAND_ID', '요청 번호 형식이 올바르지 않습니다.');
    const handler = HANDLERS[cmd.type];
    if (!handler) throw new DomainError('UNKNOWN_COMMAND', '지원하지 않는 작업입니다.', { type: cmd.type });
    if (!cmd.payload || typeof cmd.payload !== 'object' || Array.isArray(cmd.payload)) throw new DomainError('INVALID_INPUT', '요청 내용이 올바르지 않습니다.');
    const ds = opts.preloaded ?? (await repo.load(actor.tenantId));
    if (ds.meta.tenantId !== actor.tenantId) throw new DomainError('FORBIDDEN', '다른 회사 데이터에는 접근할 수 없습니다.');
    const member = ds.members[actor.userId];
    if (!member || member.status !== 'active' || member.role !== actor.role || (member.customerId ?? null) !== (actor.customerId ?? null)) {
      throw new DomainError('FORBIDDEN', '사용자 권한을 확인할 수 없습니다. 다시 로그인해 주세요.');
    }
    // permission is checked BEFORE a replay so a replay can never leak another role's result
    assertCanRun(actor, cmd.type);
    const payloadHash = await hashPayload(cmd.type, cmd.payload);
    const prev = ds.commands[cmd.commandId];
    if (prev) {
      if (prev.payloadHash === payloadHash && prev.actorId === actor.userId) return { ok: true, result: prev.result as R, replayed: true, revision: ds.meta.revision };
      throw new DomainError('IDEMPOTENCY_CONFLICT', '같은 요청 번호로 다른 내용이 전송되었습니다. 화면을 새로고침해 주세요.');
    }
    const now = opts.now ?? new Date().toISOString();
    const source: RecordSource = opts.source ?? (ds.meta.mode === 'DEMO' ? 'demo_action' : 'live');
    const tx = new Tx(ds, { actor: { ...actor, name: member.name }, now, source }, cmd);
    const result = handler(tx, cmd.payload as Record<string, unknown>) as R;
    const cs = tx.finish();
    const commit = await repo.commit(actor.tenantId, { commandId: cmd.commandId, type: cmd.type, payloadHash, actorId: actor.userId, at: now, result }, cs);
    // on a concurrent replay the stored result is authoritative (ids in `result` were never saved)
    return { ok: true, result: (commit.replayed ? commit.result : result) as R, replayed: commit.replayed, revision: commit.revision };
  } catch (e) {
    if (e instanceof DomainError) return { ok: false, error: { code: e.code, message: e.message, details: e.details } };
    const message = e instanceof Error ? e.message : String(e);
    return { ok: false, error: { code: 'INTERNAL', message: '처리 중 오류가 발생했습니다. 입력 내용은 보관되어 있으니 다시 시도해 주세요.', details: { cause: message.slice(0, 200) } } };
  }
}
