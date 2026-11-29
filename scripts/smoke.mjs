// Smoke test against a RUNNING server (default http://localhost:3000; override with SMOKE_URL).
// Checks that every main route answers 200 with HTML and that the LIVE API is closed in DEMO.
const base = (process.env.SMOKE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const routes = ['/', '/gm/ax', '/sme/ax', '/gm/portal', '/sme/portal', '/gm/portal/finder', '/sme/ax/planning', '/gm/ax/rnd', '/sme/ax/settings', '/live/login'];
let failed = 0;
for (const r of routes) {
  try {
    const res = await fetch(base + r, { redirect: 'manual' });
    const ok = res.status === 200 && (res.headers.get('content-type') ?? '').includes('text/html');
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${res.status} ${r}`);
    if (!ok) failed++;
  } catch (e) {
    console.log(`FAIL ---- ${r} ${e instanceof Error ? e.message : e}`);
    failed++;
  }
}
const api = await fetch(`${base}/api/live/status`).catch(() => null);
const mode = process.env.SMOKE_MODE ?? 'DEMO';
const apiOk = mode === 'DEMO' ? api?.status === 404 : api !== null && [200, 503].includes(api.status);
console.log(`${apiOk ? 'OK  ' : 'FAIL'} ${api?.status ?? '---'} /api/live/status (${mode}: ${mode === 'DEMO' ? 'must be closed' : 'must answer'})`);
if (!apiOk) failed++;
console.log(failed ? `\n${failed} check(s) failed` : '\nall smoke checks passed');
process.exit(failed ? 1 : 0);
