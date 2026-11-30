import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';

/** Q15: the one-sided accent border ban is enforced by lint, so it cannot silently come back. */
describe('design guard: one-sided accent borders are rejected by lint', () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const lint = async (code: string) => (await eslint.lintText(code, { filePath: 'src/ui/__probe__.tsx' }))[0].messages.filter((m) => m.ruleId === 'no-restricted-syntax').length;

  it('flags left/top/right/bottom accent strips in class strings, templates, pseudo-elements and inline styles', async () => {
    expect(await lint('export const a = "rounded-xl border-l-4 border-primary";')).toBe(1);
    expect(await lint('export const a = "border-t-2";')).toBe(1);
    expect(await lint('export const a = (c: string) => `card ${c} border-r-[3px]`;')).toBe(1);
    expect(await lint('export const a = "relative before:w-1 before:bg-primary";')).toBe(1);
    expect(await lint('export const a = { borderLeft: "4px solid red" };')).toBe(1);
  }, 60_000);

  it('allows uniform borders and neutral structural lines', async () => {
    expect(await lint('export const a = "rounded-2xl border border-line";')).toBe(0);
    expect(await lint('export const a = "border-t border-line";')).toBe(0);
  }, 60_000);
});
