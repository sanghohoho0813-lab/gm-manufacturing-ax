import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { STATUS_LABELS, TRANSITIONS } from '@/domain/stateMachines';
import { CAPABILITIES, COMMAND_PERMISSIONS, ROLE_LABEL } from '@/domain/permissions';
import type { Role } from '@/domain/types';
import { AI_SPOTS } from '@/config/aiSpots';

/**
 * docs/STATE_MACHINE.md, docs/PERMISSION_MATRIX.md and docs/AI_ACTION_REGISTRY.md contain tables GENERATED from the code.
 * `GEN_DOCS=1 npx vitest run tests/unit/docs-sync.test.ts` rewrites them; the normal test run fails
 * when code and docs drift apart.
 */
const ROLES: Role[] = ['owner', 'manager', 'sales', 'researcher', 'production', 'quality', 'purchasing', 'customer'];
const BEGIN = '<!-- GENERATED:BEGIN -->';
const END = '<!-- GENERATED:END -->';

function stateTables(): string {
  const out: string[] = [];
  for (const [machine, table] of Object.entries(TRANSITIONS)) {
    const labels = (STATUS_LABELS as Record<string, Record<string, string>>)[machine] ?? {};
    out.push(`### ${machine}`, '', '| 상태 | 화면 표시 | 허용되는 다음 상태 |', '|---|---|---|');
    for (const [from, to] of Object.entries(table as Record<string, readonly string[]>)) {
      out.push(`| \`${from}\` | ${labels[from] ?? ''} | ${to.length ? to.map((t) => `\`${t}\``).join(', ') : '— (종료 상태)'} |`);
    }
    out.push('');
  }
  return out.join('\n');
}

function permissionTables(): string {
  const out: string[] = ['### 명령(쓰기) 권한 — 서버에서 매 요청 검사', '', `| 명령 | ${ROLES.map((r) => ROLE_LABEL[r]).join(' | ')} |`, `|---|${ROLES.map(() => '---').join('|')}|`];
  for (const cmd of Object.keys(COMMAND_PERMISSIONS).sort()) {
    out.push(`| \`${cmd}\` | ${ROLES.map((r) => (COMMAND_PERMISSIONS[cmd].includes(r) ? '✓' : '×')).join(' | ')} |`);
  }
  const caps = [...new Set(Object.values(CAPABILITIES).flat())].sort();
  out.push('', '### 조회(필드) 권한 — 서버 투영(projectDataSet)에서 제거', '', `| 항목 | ${ROLES.map((r) => ROLE_LABEL[r]).join(' | ')} |`, `|---|${ROLES.map(() => '---').join('|')}|`);
  for (const c of caps) out.push(`| \`${c}\` | ${ROLES.map((r) => (CAPABILITIES[r].includes(c) ? '✓' : '×')).join(' | ')} |`);
  return out.join('\n');
}

function aiRegistryTable(): string {
  const TYPE: Record<string, string> = { materials_rnd: 'A 지엠코리아', general_mfg: 'B 누리실링' };
  const out: string[] = ['| actionId | 버튼 | 화면 | 기업 유형 | 실행 가능 역할 | 방식 | 읽는 데이터 | 결과 | 사람이 결정 | AI 연결 후 |', '|---|---|---|---|---|---|---|---|---|---|'];
  for (const s of AI_SPOTS) {
    out.push(`| \`${s.id}\` | ${s.label} | ${s.screen} | ${s.types.map((t) => TYPE[t]).join(', ')} | ${s.roles.map((r) => ROLE_LABEL[r]).join(', ')} | \`${s.method}\` | ${s.reads.join(', ')} | ${s.produces} | ${s.humanDecides} | ${s.next} |`);
  }
  return out.join('\n');
}

function sync(file: string, generated: string) {
  const p = path.join(process.cwd(), 'docs', file);
  const current = existsSync(p) ? readFileSync(p, 'utf8') : '';
  const a = current.indexOf(BEGIN);
  const b = current.indexOf(END);
  const body = `${BEGIN}\n${generated}\n${END}`;
  if (process.env.GEN_DOCS === '1') {
    const next = a >= 0 && b > a ? current.slice(0, a) + body + current.slice(b + END.length) : `${current}\n${body}\n`;
    writeFileSync(p, next);
    return;
  }
  expect(a >= 0 && b > a, `${file} has no generated block — run GEN_DOCS=1`).toBe(true);
  expect(current.slice(a + BEGIN.length + 1, b - 1)).toBe(generated);
}

describe('docs are generated from code', () => {
  it('STATE_MACHINE.md matches stateMachines.ts', () => sync('STATE_MACHINE.md', stateTables()));
  it('PERMISSION_MATRIX.md matches permissions.ts', () => sync('PERMISSION_MATRIX.md', permissionTables()));
  it('AI_ACTION_REGISTRY.md matches aiSpots.ts', () => sync('AI_ACTION_REGISTRY.md', aiRegistryTable()));
});
