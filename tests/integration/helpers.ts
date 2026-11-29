import type { Actor, DataSet } from '@/domain/types';
import { executeCommand, type CommandFailure, type CommandResult } from '@/application/execute';
import { MemoryRepository } from '@/application/repository';

let counter = 0;
export function cid(prefix = 'cmd'): string {
  counter++;
  return `${prefix}_${Date.now().toString(36)}_${counter.toString().padStart(6, '0')}`;
}

export function actorFor(ds: DataSet, memberId: string): Actor {
  const m = ds.members[memberId];
  if (!m) throw new Error(`no member ${memberId}`);
  return { userId: m.id, role: m.role, tenantId: ds.meta.tenantId, customerId: m.customerId, name: m.name };
}

export class Harness {
  repo: MemoryRepository;
  clock: string;
  constructor(public tenantId: string, datasets: DataSet[], now: string) {
    this.repo = new MemoryRepository(datasets);
    this.clock = now;
  }
  async ds(): Promise<DataSet> {
    return this.repo.load(this.tenantId);
  }
  advance(hours: number) {
    this.clock = new Date(new Date(this.clock).getTime() + hours * 3_600_000).toISOString();
  }
  async run<R = Record<string, unknown>>(memberId: string, type: string, payload: Record<string, unknown>, opts: { commandId?: string; expectedVersions?: Record<string, number>; tenantId?: string } = {}): Promise<CommandResult<R> | CommandFailure> {
    const ds = await this.repo.load(opts.tenantId ?? this.tenantId);
    const actor = actorFor(ds, memberId);
    return executeCommand<R>(this.repo, actor, { commandId: opts.commandId ?? cid(), type, payload, expectedVersions: opts.expectedVersions }, { now: this.clock });
  }
  async ok<R = Record<string, unknown>>(memberId: string, type: string, payload: Record<string, unknown>, opts: { commandId?: string; expectedVersions?: Record<string, number> } = {}): Promise<R> {
    const r = await this.run<R>(memberId, type, payload, opts);
    if (!r.ok) throw new Error(`${type} failed: ${r.error.code} ${r.error.message} ${JSON.stringify(r.error.details)}`);
    return r.result;
  }
  async fail(memberId: string, type: string, payload: Record<string, unknown>, opts: { commandId?: string; expectedVersions?: Record<string, number>; tenantId?: string } = {}): Promise<CommandFailure['error']> {
    const r = await this.run(memberId, type, payload, opts);
    if (r.ok) throw new Error(`${type} unexpectedly succeeded`);
    return r.error;
  }
}
