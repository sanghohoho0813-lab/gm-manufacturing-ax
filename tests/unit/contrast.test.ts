import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * (6회차 B-08) WCAG 2.x contrast of the text pairings the screens actually use, in all 7 themes — read from the
 * real stylesheet, so a token change that makes small text unreadable fails here. 4.5:1 for normal text, 3:1 only
 * for the large wordmark. This checks tokens, not rendered pixels (screenshots per theme stay NOT RUN).
 */
const CSS = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8');
type RGB = [number, number, number];

function block(selector: string): Record<string, RGB> {
  const start = CSS.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = CSS.slice(start, CSS.indexOf('}', start));
  const out: Record<string, RGB> = {};
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*(\d+) (\d+) (\d+)\s*;/g)) out[m[1]] = [Number(m[2]), Number(m[3]), Number(m[4])];
  return out;
}
const channel = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: RGB) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
export function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
/** `bg-x/10` over a white card */
const tint = (fg: RGB, bg: RGB, alpha: number): RGB => fg.map((v, i) => Math.round(v * alpha + bg[i] * (1 - alpha))) as RGB;
const WHITE: RGB = [255, 255, 255];
function uiFiles(): string[] {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(f)) files.push(p);
    }
  };
  walk(join(process.cwd(), 'src/ui'));
  return files;
}
const THEMES = ['t1', 't2', 't3', 't4', 't5', 't6', 't7'];

describe('(B-08) text contrast in all 7 themes', () => {
  const base = block(':root');
  for (const t of THEMES) {
    it(`${t}: every text pairing the screens use is ≥ 4.5:1 (wordmark ≥ 3:1)`, () => {
      const v = { ...base, ...block(`:root[data-theme='${t}']`) };
      const pairs: [string, RGB, RGB, number][] = [
        ['본문/카드', v.ink, v.surface, 4.5],
        ['보조 본문/바탕', v['ink-2'], v.canvas, 4.5],
        ['흐린 글자/카드', v.muted, v.surface, 4.5],
        ['흐린 글자/바탕', v.muted, v.canvas, 4.5],
        ['흐린 글자/선택 배경', v.muted, v.soft, 4.5],
        ['버튼 글자/주 색', v['on-primary'], v.primary, 4.5],
        ['주 색 글자/카드', v.primary, v.surface, 4.5],
        ['주 색 글자/선택 배경', v.primary, v.soft, 4.5],
        ['주 색 글자/주 색 10%', v.primary, tint(v.primary, v.surface, 0.1), 4.5],
        ['메뉴 글자/메뉴 바탕', v['on-shell'], v.shell, 4.5],
        ['메뉴 보조 글자/메뉴 바탕', v['on-shell-muted'], v.shell, 4.5],
        ['로고(큰 글자)/메뉴 바탕', v.wordmark, v.shell, 3],
        ['AI 글자/카드', v.ai, v.surface, 4.5],
        ['흰 글자/AI', WHITE, v.ai, 4.5],
        ['흰 글자/AI 2', WHITE, v['ai-2'], 4.5],
        ['기본 보기 표시', v['view-std-fg'], v['view-std-bg'], 4.5],
        ['간편 보기 표시', v['view-simple-fg'], v['view-simple-bg'], 4.5],
      ];
      for (const s of ['success', 'warning', 'danger', 'info']) {
        pairs.push([`${s} 글자/카드`, v[s], v.surface, 4.5], [`${s} 글자/바탕`, v[s], v.canvas, 4.5], [`${s} 글자/${s} 10%`, v[s], tint(v[s], v.surface, 0.1), 4.5], [`흰 글자/${s}`, WHITE, v[s], 4.5]);
        // (6회차 독립 검토) a badge sits on the page background as often as on a card
        pairs.push([`${s} 글자/${s} 10% (바탕 위)`, v[s], tint(v[s], v.canvas, 0.1), 4.5]);
      }
      pairs.push(
        ['주 색 글자/주 색 10% (바탕 위)', v.primary, tint(v.primary, v.canvas, 0.1), 4.5],
        // planning load cells (Planning.tsx): the number is printed on the fill
        ['부하 70~95% 칸', v.ink, tint(v.warning, v.surface, 0.6), 4.5],
        ['부하 0~70% 칸', v.ink, tint(v.primary, v.surface, 0.4), 4.5],
        // (재검토) the AX green is used for small labels and under white step numbers (Dashboard, Coach)
        ['AX 초록 글자/카드', v['g-ax'], v.surface, 4.5],
        ['AX 초록 글자/바탕', v['g-ax'], v.canvas, 4.5],
        ['AX 초록 글자/바탕 60%', v['g-ax'], tint(v.canvas, v.surface, 0.6), 4.5],
        ['흰 글자/AX 초록', WHITE, v['g-ax'], 4.5],
        ['본문/AX 초록 10%', v.ink, tint(v['g-ax'], v.surface, 0.1), 4.5],
      );
      const failing = pairs.filter(([, a, b, min]) => contrast(a, b) < min).map(([n, a, b, min]) => `${n} ${contrast(a, b).toFixed(2)} < ${min}`);
      expect(failing).toEqual([]);
    });
  }

  it('(6회차 독립 검토) no text on fill-only colours or on see-through status fills; results are not dimmed with opacity', () => {
    const files = uiFiles();
    // white text on accent/secondary/highlight (not contrast-checked fills) or on a status colour at < 100%
    const whiteOnFill = /(\bbg-(accent|secondary|highlight)\b[^'"`]*\btext-white\b)|(\btext-white\b[^'"`]*\bbg-(accent|secondary|highlight)\b)|(\bbg-(success|warning|danger|info|primary|ai)\/\d+[^'"`]*\btext-white\b)|(\btext-white\b[^'"`]*\bbg-(success|warning|danger|info|primary|ai)\/\d+)/;
    expect(files.filter((f) => whiteOnFill.test(readFileSync(f, 'utf8')))).toEqual([]);
    // opacity dims text below the checked ratios (B-21 ① "다시 계산 중" used opacity-60: 2.5:1; corrected work records
    // opacity-50: 2.1:1) — label it instead. Only disabled controls may fade (WCAG exempts them).
    const dim = /(?<![\w:-])opacity-(10|20|30|40|50|60|70)\b/;
    expect(files.filter((f) => dim.test(readFileSync(f, 'utf8')))).toEqual([]);
  });

  it('fill-only colours (accent, secondary, highlight) are never used for text', () => {
    const files = uiFiles();
    const bad = files.filter((f) => /\btext-(accent|secondary|highlight)\b/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
