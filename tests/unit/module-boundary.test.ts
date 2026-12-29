import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';

/** B-13: the inward-dependency rule exists and fires (a removed or broken rule fails this test). */
describe('B-13 module boundary (lint)', () => {
  const eslint = new ESLint({ cwd: process.cwd() });
  const lint = async (filePath: string, code: string) => (await eslint.lintText(code, { filePath }))[0].messages.filter((m) => m.ruleId === 'no-restricted-imports').map((m) => m.message);

  it('domain and application code cannot import screens, routes, server, DB adapters, seeds or frameworks', async () => {
    for (const file of ['src/domain/engines/zz_probe.ts', 'src/application/handlers/zz_probe.ts']) {
      for (const spec of ['@/ui/components/ui', '@/app/api/live/[...path]/route', '@/server/liveApi', '@/infrastructure/pg/pgRepository', '@/seed/typeB', '../../ui/prefs', 'react', 'next/navigation']) {
        const msgs = await lint(file, `import x from '${spec}';\nexport const y = x;\n`);
        expect(msgs.join(' '), `${file} ← ${spec}`).toContain('B-13');
      }
    }
  }, 60_000);

  it('allowed: domain ↔ domain, config, application → domain', async () => {
    expect(await lint('src/domain/engines/zz_probe.ts', "import { addDays } from '@/domain/calendar';\nimport { AI_SPOTS } from '@/config/aiSpots';\nexport const y = [addDays, AI_SPOTS];\n")).toEqual([]);
    expect(await lint('src/application/handlers/zz_probe.ts', "import { lotBalances } from '@/domain/engines/inventory';\nexport const y = lotBalances;\n")).toEqual([]);
  }, 60_000);
});
