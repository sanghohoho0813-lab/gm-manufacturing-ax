import { afterEach, describe, expect, it } from 'vitest';
import { readPrefs } from '@/ui/prefs';

/** v5.2: device-view preference migration — an old default must not force a PC preview on phones. */
function withStorage(value: string | null) {
  const store: Record<string, string> = value === null ? {} : { 'gmx:prefs:v1': value };
  (globalThis as unknown as { window: unknown }).window = { localStorage: { getItem: (k: string) => store[k] ?? null } };
}
afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe('prefs: device view migration (v5.2)', () => {
  it('new users get 실제 기기에 맞게 보기 (auto)', () => {
    withStorage(null);
    expect(readPrefs().deviceView).toBe('auto');
  });
  it('an old stored default "pc" (no marker) becomes auto; other old prefs are kept', () => {
    withStorage(JSON.stringify({ deviceView: 'pc', theme: 't4', view: 'simple' }));
    const p = readPrefs();
    expect(p.deviceView).toBe('auto');
    expect(p.theme).toBe('t4');
    expect(p.view).toBe('simple');
  });
  it('an explicit choice saved by v5.2 is kept (pc, mobile, dual)', () => {
    for (const v of ['pc', 'mobile', 'dual'] as const) {
      withStorage(JSON.stringify({ deviceView: v, deviceV: 2 }));
      expect(readPrefs().deviceView).toBe(v);
    }
  });
  it('broken or hostile values fall back safely', () => {
    for (const raw of ['{', JSON.stringify({ deviceView: '__proto__' }), JSON.stringify({ deviceView: 'bogus', deviceV: 2 }), JSON.stringify({ theme: 'x', font: 'xl', view: 'tiny' })]) {
      withStorage(raw);
      const p = readPrefs();
      expect(['auto', 'pc', 'mobile', 'dual']).toContain(p.deviceView);
      expect(['standard', 'simple']).toContain(p.view);
      expect(['sm', 'md', 'lg']).toContain(p.font);
    }
  });
});
