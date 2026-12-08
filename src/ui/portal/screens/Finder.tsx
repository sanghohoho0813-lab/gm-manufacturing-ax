'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, FlaskConical, HelpCircle, XCircle } from 'lucide-react';
import { useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, DecimalInput, Field, Notice, Select, cx } from '../../components/ui';
import { usePortalHref } from '../PortalShell';
import { PROPERTY_KEYS, PROPERTY_META, inRange } from '@/domain/engines/formulation';
import type { Product, PropertyKey, PropertyRange } from '@/domain/types';
import { ProductVisual } from '../../visuals';

type Verdict = 'match' | 'partial' | 'mismatch';

/** Recommend APPROVED products only, comparing the customer's targets to published (test-backed) spec values. */
export function matchProduct(p: Product, application: string, targets: Partial<Record<PropertyKey, PropertyRange>>): { verdict: Verdict; checks: { key: PropertyKey; status: 'pass' | 'fail' | 'unknown'; value: number | null }[] } {
  const checks = (Object.entries(targets) as [PropertyKey, PropertyRange][]).map(([k, r]) => {
    const s = p.spec[k];
    const value = s?.typical ?? null;
    if (value === null) return { key: k, status: 'unknown' as const, value: null };
    return { key: k, status: inRange(value, r) ? ('pass' as const) : ('fail' as const), value };
  });
  if (application && !p.applications.includes(application)) return { verdict: 'mismatch', checks };
  if (checks.some((c) => c.status === 'fail')) return { verdict: 'mismatch', checks };
  if (checks.some((c) => c.status === 'unknown')) return { verdict: 'partial', checks };
  return { verdict: 'match', checks };
}

export function Finder() {
  const { ds } = useTenant();
  const href = usePortalHref();
  const router = useRouter();
  const apps = [...new Set(Object.values(ds.products).flatMap((p) => p.applications))];
  const [application, setApplication] = useState(apps[0] ?? '');
  const [targets, setTargets] = useState<Partial<Record<PropertyKey, PropertyRange>>>({});
  const [done, setDone] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);
  // on a phone the results sit below a long form — bring them into view (PC shows them side by side)
  // scroll AFTER the results are on the page: scrolling in the click handler ran against the old,
  // shorter page and stopped short (the browser clamps to the old page end)
  const [scrollReq, setScrollReq] = useState(0);
  const showResults = () => { setDone(true); setScrollReq((n) => n + 1); };
  useEffect(() => {
    if (!scrollReq) return;
    const id = requestAnimationFrame(() => {
      const el = resultsRef.current;
      // already in the upper part of the screen (e.g. the side column on a wide screen) → leave the page alone
      if (!el || el.getBoundingClientRect().top < window.innerHeight * 0.35) return;
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduced';
      // land just below the fixed top header (clock + company bar), not under it
      const headerBottom = document.querySelector('[data-testid=portal-header]')?.getBoundingClientRect().bottom ?? 0;
      window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - Math.max(0, headerBottom) - 12, behavior: reduce ? 'auto' : 'smooth' });
    });
    return () => cancelAnimationFrame(id);
  }, [scrollReq]);
  const results = useMemo(() => Object.values(ds.products).filter((p) => p.status === 'active').map((p) => ({ p, ...matchProduct(p, application, targets) })).filter((r) => r.verdict !== 'mismatch').sort((a, b) => (a.verdict === b.verdict ? 0 : a.verdict === 'match' ? -1 : 1)), [ds.products, application, targets]);
  const hasTargets = Object.keys(targets).length > 0;
  const inverted = (Object.entries(targets) as [PropertyKey, PropertyRange][]).filter(([, r]) => r.min !== undefined && r.max !== undefined && r.min > r.max).map(([k]) => k);
  const setT = (k: PropertyKey, side: 'min' | 'max', v: number | undefined) => setTargets((s) => {
    const next = { ...s, [k]: { ...s[k], [side]: v } };
    if (next[k]?.min === undefined && next[k]?.max === undefined) delete next[k];
    return next;
  });
  function toDevelopment() {
    try {
      window.sessionStorage.setItem('gmx:finder:req', JSON.stringify({ application, targets }));
    } catch {
      /* ignore */
    }
    router.push(href('request/development'));
  }
  return (
    <div>
      <p className="sr-only" aria-live="polite">{done && hasTargets ? `추천 결과 ${results.length}개` : ''}</p>
      <h1 className="text-[1.6rem] font-bold">요구조건으로 소재 찾기</h1>
      <p className="mt-1 text-[0.9rem] text-ink-2">용도와 필요한 물성 범위를 입력하면 승인된 시험 데이터가 있는 제품만 비교해 추천합니다. 시험 데이터가 없는 항목은 ‘확인 필요’로 표시합니다.</p>
      <div className="mt-5 grid gap-5 lg:grid-cols-[380px_1fr]">
        <Card className="p-5">
          <Field label="용도" htmlFor="app"><Select id="app" value={application} onChange={(e) => setApplication(e.target.value)} data-testid="finder-app">{apps.map((a) => <option key={a}>{a}</option>)}</Select></Field>
          <div className="mt-4 space-y-2">
            <div className="text-[0.86rem] font-medium">필요 물성 (입력한 항목만 비교)</div>
            {PROPERTY_KEYS.map((k) => (
              <div key={k} className="grid grid-cols-[1fr_80px_80px] items-center gap-2 text-[0.82rem]">
                <span>{PROPERTY_META[k].label} <span className="text-muted">{PROPERTY_META[k].unit}</span></span>
                <DecimalInput aria-label={`${PROPERTY_META[k].label} 최소`} className="h-10 text-[0.84rem]" placeholder="이상" value={targets[k]?.min} onValue={(v) => setT(k, 'min', v)} data-testid={`finder-${k}-min`} />
                <DecimalInput aria-label={`${PROPERTY_META[k].label} 최대`} className="h-10 text-[0.84rem]" placeholder="이하" value={targets[k]?.max} onValue={(v) => setT(k, 'max', v)} data-testid={`finder-${k}-max`} />
              </div>
            ))}
          </div>
          {inverted.length > 0 && <p className="mt-3 text-[0.8rem] text-danger">최소값이 최대값보다 큰 항목이 있습니다: {inverted.map((k) => PROPERTY_META[k].label).join(', ')}</p>}
          <Button className="mt-5 w-full" size="lg" disabled={!hasTargets || inverted.length > 0} onClick={showResults} data-testid="finder-run">추천 보기</Button>
          {!hasTargets && <p className="mt-2 text-center text-[0.78rem] text-muted">필요 물성을 하나 이상 입력하면 비교할 수 있습니다.</p>}
        </Card>
        <div ref={resultsRef} data-testid="finder-results-area">
          {!done || !hasTargets ? (
            <Notice tone="info" title="조건을 입력하고 ‘추천 보기’를 누르세요">예: 전자부품 · 열전도율 2.0 이상 · 점도 220 이하</Notice>
          ) : (
            <div className="space-y-3" data-testid="finder-results">
              {results.filter((r) => r.verdict === 'match').length === 0 && (
                <Notice tone="warning" title="조건을 모두 충족하는 승인 제품이 없습니다" action={<Button size="sm" icon={<FlaskConical className="h-4 w-4" />} onClick={toDevelopment} data-testid="finder-to-dev">맞춤 개발 요청</Button>}>
                  입력한 조건 그대로 맞춤 개발을 요청하면 연구원이 기존 배합과 원료 대체 후보를 검토합니다.
                </Notice>
              )}
              {results.map(({ p, verdict, checks }) => (
                <Card key={p.id} className="flex flex-col gap-4 p-4 sm:flex-row">
                  <ProductVisual code={p.code} packageLabel={p.packageLabel} color={p.color} className="h-28 w-full shrink-0 sm:w-28" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><Link href={href(`products/${p.id}`)} className="text-[1rem] font-bold hover:underline">{p.name}</Link><Badge tone={verdict === 'match' ? 'success' : 'warning'}>{verdict === 'match' ? '입력 조건 충족(공개 대표값 기준)' : '일부 항목 확인 필요'}</Badge></div>
                    <p className="mt-1 text-[0.74rem] text-muted">공개 규격의 대표값(승인 시험 결과) 기준 비교입니다. 실제 적용 조건에서의 성능은 샘플 평가로 확인해 주세요.</p>
                    <ul className="mt-2 flex flex-wrap gap-1.5">
                      {checks.map((c) => (
                        <li key={c.key} className={cx('inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[0.76rem]', c.status === 'pass' ? 'border-success/30 bg-success/10 text-success' : c.status === 'fail' ? 'border-danger/30 bg-danger/10 text-danger' : 'border-line text-muted')}>
                          {c.status === 'pass' ? <CheckCircle2 className="h-3.5 w-3.5" /> : c.status === 'fail' ? <XCircle className="h-3.5 w-3.5" /> : <HelpCircle className="h-3.5 w-3.5" />}
                          {PROPERTY_META[c.key].label} {c.value ?? '데이터 없음'}
                        </li>
                      ))}
                    </ul>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => router.push(href(`request/sample?product=${p.id}`))}>샘플 요청</Button>
                      <Button size="sm" variant="secondary" onClick={() => router.push(href(`request/quote?product=${p.id}`))}>견적 요청</Button>
                      {verdict === 'partial' && <Button size="sm" variant="ghost" onClick={() => router.push(href('request/inquiry'))}>기술상담</Button>}
                    </div>
                  </div>
                </Card>
              ))}
              {results.length > 0 && <div className="pt-2 text-center"><Button variant="ghost" onClick={toDevelopment}>조건에 꼭 맞는 소재가 필요하신가요? 맞춤 개발 요청 →</Button></div>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
