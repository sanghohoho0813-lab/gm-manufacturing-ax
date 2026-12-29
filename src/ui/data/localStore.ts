import type { CommandRecord, DataSet } from '@/domain/types';
import type { Repository } from '@/application/repository';
import { applyChangeSet } from '@/application/repository';
import type { ChangeSet } from '@/application/tx';
import { DomainError } from '@/domain/money';
import { seedTypeA, GM_SEED_VERSION } from '@/seed/typeA';
import { clearDemoAiCalls } from './aiAuditStore';
import { seedTypeB, SME_SEED_VERSION } from '@/seed/typeB';

/**
 * DEMO-only browser repository. Each tenant has its own namespace key, so resetting or using one
 * company type never touches the other. LIVE mode never uses this class (see ApiClient).
 */

export const DEMO_TENANTS: Record<string, { tenantId: string; seed: (now: string) => DataSet; version: string }> = {
  gm: { tenantId: 'demo-gm', seed: (now) => seedTypeA(now, 'demo-gm'), version: GM_SEED_VERSION },
  sme: { tenantId: 'demo-sme', seed: (now) => seedTypeB(now, 'demo-sme'), version: SME_SEED_VERSION },
};

const storageKey = (tenantId: string) => `gmx:demo:v1:${tenantId}`;
const EVENT = 'gmx:demo-change';

export class LocalDemoStore {
  private current: DataSet | null = null;
  private listeners = new Set<() => void>();
  private memoryOnly = false;
  lastError: string | null = null;

  constructor(readonly slug: string) {}

  get def() {
    const d = DEMO_TENANTS[this.slug];
    if (!d) throw new Error(`Unknown demo tenant ${this.slug}`);
    return d;
  }

  private readRaw(): DataSet | null {
    if (this.memoryOnly) return this.current;
    try {
      const raw = window.localStorage.getItem(storageKey(this.def.tenantId));
      if (!raw) return null;
      const ds = JSON.parse(raw) as DataSet;
      if (ds?.meta?.tenantId !== this.def.tenantId || ds.meta.seedVersion !== this.def.version || ds.meta.mode !== 'DEMO') return null;
      return ds;
    } catch {
      return null;
    }
  }

  private writeRaw(ds: DataSet): void {
    if (this.memoryOnly) return;
    try {
      window.localStorage.setItem(storageKey(this.def.tenantId), JSON.stringify(ds));
      this.lastError = null;
    } catch {
      // private mode / quota: keep working in memory and tell the user
      this.memoryOnly = true;
      this.lastError = '브라우저 저장 공간을 사용할 수 없어 이 탭에서만 시연 데이터가 유지됩니다.';
    }
  }

  getSnapshot = (): DataSet => {
    if (this.current) return this.current;
    let ds = this.readRaw();
    if (!ds) {
      ds = this.def.seed(new Date().toISOString());
      this.writeRaw(ds);
    }
    this.current = ds;
    return ds;
  };

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== storageKey(this.def.tenantId)) return;
      const ds = this.readRaw();
      if (ds) {
        this.current = ds;
        cb();
      }
    };
    const onLocal = (e: Event) => {
      if ((e as CustomEvent).detail === this.def.tenantId) cb();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(EVENT, onLocal);
    return () => {
      this.listeners.delete(cb);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(EVENT, onLocal);
    };
  };

  private notify() {
    window.dispatchEvent(new CustomEvent(EVENT, { detail: this.def.tenantId }));
  }

  /** Demo reset: re-seed THIS tenant only. */
  reset(): DataSet {
    clearDemoAiCalls(this.def.tenantId); // the demo AI call log belongs to this demo data set
    const ds = this.def.seed(new Date().toISOString());
    this.current = ds;
    this.writeRaw(ds);
    this.notify();
    return ds;
  }

  replace(ds: DataSet): void {
    if (ds.meta.tenantId !== this.def.tenantId || ds.meta.mode !== 'DEMO') throw new DomainError('INVALID_BACKUP', '이 시연 회사의 백업 파일이 아닙니다.');
    this.current = ds;
    this.writeRaw(ds);
    this.notify();
  }

  repository(): Repository {
    return {
      kind: 'local',
      load: async (tenantId: string) => {
        if (tenantId !== this.def.tenantId) throw new DomainError('FORBIDDEN', '다른 회사 데이터에는 접근할 수 없습니다.');
        // fresh read so that another tab/frame's commit is seen before validating
        const latest = this.readRaw() ?? this.getSnapshot();
        return structuredClone(latest);
      },
      commit: async (tenantId: string, record: CommandRecord, cs: ChangeSet) => {
        if (tenantId !== this.def.tenantId) throw new DomainError('FORBIDDEN', '다른 회사 데이터에는 접근할 수 없습니다.');
        const latest = structuredClone(this.readRaw() ?? this.getSnapshot());
        const res = applyChangeSet(latest, record, cs);
        if (!res.replayed) {
          this.current = latest;
          this.writeRaw(latest);
          this.notify();
        }
        return res;
      },
    };
  }
}

const stores = new Map<string, LocalDemoStore>();
export function getDemoStore(slug: string): LocalDemoStore {
  let s = stores.get(slug);
  if (!s) {
    s = new LocalDemoStore(slug);
    stores.set(slug, s);
  }
  return s;
}
