import type { DataSet } from '@/domain/types';

/** Collections that grow with business volume (master data — customers, products, materials… — stays as is). */
export const VOLUME_COLLECTIONS = ['requests', 'quotes', 'orders', 'workOrders', 'stepRecords', 'inspections', 'shipments', 'samples', 'claims', 'purchaseOrders', 'tasks'] as const;

export function recordCount(ds: DataSet): number {
  const entity = (['customers', 'materials', 'priceChanges', 'products', 'formulations', 'projects', 'experiments', 'recommendations', ...VOLUME_COLLECTIONS] as const).reduce((a, c) => a + Object.keys(ds[c]).length, 0);
  return entity + ds.ledger.length;
}

/**
 * Synthetic scale-up for measurement only: the seed's business records copied `copies` times, every reference
 * between copied records renamed consistently (`id~k`), ledger rows copied with their references. The numbers on
 * screens become meaningless (stock multiplies); only the SIZE is realistic.
 */
export function scaleUp(seed: DataSet, copies: number): DataSet {
  // ledger in the seed's own order, each copy appended whole: the database refuses a commit that leaves a LOT
  // negative, and the seed's order keeps every running balance ≥ 0 (its dates do not — see QA_REPORT B-07 note)
  const ordered = seed.ledger;
  const ds = structuredClone({ ...seed, ledger: ordered });
  const ids = new Set<string>();
  for (const c of VOLUME_COLLECTIONS) for (const id of Object.keys(seed[c])) ids.add(id);
  const ledgerIds = new Set(seed.ledger.map((l) => l.id));
  const rename = (v: unknown, k: number): unknown => {
    if (typeof v === 'string') return ids.has(v) || ledgerIds.has(v) ? `${v}~${k}` : v;
    if (Array.isArray(v)) return v.map((x) => rename(x, k));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([key, x]) => [key, rename(x, k)]));
    return v;
  };
  for (let k = 1; k < copies; k++) {
    for (const c of VOLUME_COLLECTIONS) {
      const target = ds[c] as Record<string, unknown>;
      for (const r of Object.values(seed[c])) {
        const copy = rename(r, k) as { id: string };
        target[copy.id] = copy;
      }
    }
    for (const l of ordered) ds.ledger.push(rename(l, k) as (typeof ds.ledger)[number]);
  }
  return ds;
}

export function copiesFor(seed: DataSet, target: number): number {
  const base = recordCount(seed);
  const vol = VOLUME_COLLECTIONS.reduce((a, c) => a + Object.keys(seed[c]).length, 0) + seed.ledger.length;
  return Math.max(1, Math.round((target - (base - vol)) / vol));
}

export function timeIt(fn: () => unknown, runs = 3): number {
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    fn();
    t.push(performance.now() - s);
  }
  return Math.round(t.sort((a, b) => a - b)[Math.floor(t.length / 2)]);
}

export async function timeAsync(fn: () => Promise<unknown>, runs = 3): Promise<number> {
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    await fn();
    t.push(performance.now() - s);
  }
  return Math.round(t.sort((a, b) => a - b)[Math.floor(t.length / 2)]);
}
