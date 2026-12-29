import { defineConfig } from 'vitest/config';
import path from 'node:path';

// B-07: performance measurement (not part of `npm test` — run with `npm run perf`; LIVE part needs the isolated Postgres)
export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: {
    include: ['tests/perf/**/*.test.ts'],
    environment: 'node',
    testTimeout: 600_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
