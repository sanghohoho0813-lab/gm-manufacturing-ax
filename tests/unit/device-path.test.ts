import { afterEach, describe, expect, it } from 'vitest';
import { safeAppPath } from '@/ui/shell/devicePath';

/** v5.2 red team: preview route messages may only move within this origin (URL-parser normalised). */
afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe('safeAppPath', () => {
  it('accepts same-origin app paths and normalises them', () => {
    (globalThis as unknown as { window: unknown }).window = { location: { origin: 'https://app.test' } };
    expect(safeAppPath('/sme/ax/planning?tab=workorders')).toBe('/sme/ax/planning?tab=workorders');
    expect(safeAppPath('/sme/ax/../portal')).toBe('/sme/portal');
  });
  it('rejects anything that could leave the origin', () => {
    (globalThis as unknown as { window: unknown }).window = { location: { origin: 'https://app.test' } };
    for (const bad of ['//evil.test/a', '/\\evil.test/b', '/\t/evil.test/c', '/\n\\evil.test', 'javascript:alert(1)', 'https://evil.test', '', 42, null, `/${'a'.repeat(3000)}`]) {
      expect(safeAppPath(bad), String(bad)).toBeNull();
    }
  });
});
