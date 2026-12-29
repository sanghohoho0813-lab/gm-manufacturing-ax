'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Atom, FlaskConical, ShieldAlert } from 'lucide-react';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, CardHeader, DecimalInput, ErrorBox, Field, Input, Notice, PageHeader, Section, Select, cx } from '../../components/ui';
import { useToast } from '../../components/overlay';
import { HBar } from '../../charts/charts';
import { AxLink, Explain, Status, useAxHref, useNames } from '../common';
import { AiButton } from '../AiAssist';

import { projectFeedbackFocus } from '@/domain/sampleFeedback';
import { PROPERTY_KEYS, PROPERTY_META, analyzeCandidates, costPerformanceConflict, formatRange, generateVariants, type CandidateResult, type Requirement } from '@/domain/engines/formulation';
import { formulationCostPerKg } from '@/domain/engines/costing';
import type { PropertyKey, PropertyRange } from '@/domain/types';

const TAGS = [
  { v: 'tin', l: '주석 촉매 배제' },
  { v: 'oxime', l: '옥심계 가교 배제' },
  { v: 'non_silicone', l: '비실리콘 가소제 배제' },
];

function CheckChips({ c }: { c: CandidateResult }) {
  return (
    <div className="flex flex-wrap gap-1">
      {c.checks.map((x) => (
        <span key={x.key} className={cx('inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[0.7rem]', x.status === 'pass' ? 'border-success/30 bg-success/10 text-success' : x.status === 'fail' ? 'border-danger/30 bg-danger/10 text-danger' : 'border-line bg-canvas text-muted')}>
          {PROPERTY_META[x.key].short} {x.measured !== null ? x.measured : '미검증'}
        </span>
      ))}
    </div>
  );
}

export function FormulationScreen() {
  const { ds, canRun, engineDs: eds } = useTenant();
  const names = useNames();
  const router = useRouter();
  const href = useAxHref();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const projects = Object.values(ds.projects).filter((p) => ['intake', 'design', 'testing', 'approved'].includes(p.status));
  const [projectId, setProjectId] = useState<string>(projects.find((p) => p.status === 'design')?.id ?? projects[0]?.id ?? '');
  const prj = projectId ? ds.projects[projectId] : null;
  const [custom, setCustom] = useState<{ application: string; targets: Partial<Record<PropertyKey, PropertyRange>>; targetCost: string; tags: string[] }>({ application: '건축', targets: { tensileMPa: { min: 1.2 } }, targetCost: '', tags: [] });
  const req: Requirement = prj
    ? { application: prj.application, targets: prj.targets, targetCostPerKg: prj.targetCostPerKg, excludedTags: prj.excludedTags, projectId: prj.id, customerFocus: [...new Set(projectFeedbackFocus(ds, prj.id).map((f) => f.property))] }
    : { application: custom.application, targets: custom.targets, targetCostPerKg: custom.targetCost ? Number(custom.targetCost) : null, excludedTags: custom.tags };
  const approved = Object.values(ds.formulations).filter((f) => f.status === 'approved');
  const [baseId, setBaseId] = useState<string>(prj?.baseFormulationId ?? approved[0]?.id ?? '');
  const effectiveBase = baseId || prj?.baseFormulationId || approved[0]?.id || '';
  const cands = useMemo(() => analyzeCandidates(eds, req), [eds, JSON.stringify(req)]); // eslint-disable-line react-hooks/exhaustive-deps
  const conflict = costPerformanceConflict(req, cands);
  const variants = useMemo(() => (effectiveBase ? generateVariants(eds, effectiveBase, req) : []), [eds, effectiveBase, JSON.stringify(req)]); // eslint-disable-line react-hooks/exhaustive-deps
  // one emphasised action: the rule-clean variant with the largest saving (a cost fact, not a safety claim — it still needs testing)
  const bestVariant = variants.slice(0, 6).filter((v) => v.violations.length === 0 && v.savingPerKg > 0).sort((a, b) => b.savingPerKg - a.savingPerKg)[0]?.key;
  const base = ds.formulations[effectiveBase];
  const contribution = base ? base.lines.map((l) => ({ id: l.materialId, value: Math.round(((l.bp / 10) * (ds.materials[l.materialId]?.price ?? 0)) / 1000) })).sort((a, b) => b.value - a.value) : [];

  async function saveVariant(v: (typeof variants)[number]) {
    const r = await run<{ formulationId: string; code: string }>('formulation.createDraft', { projectId: prj?.id ?? null, basedOnId: v.baseFormulationId, lines: v.lines, changeSummary: v.changeSummary, why: `kg당 ${v.savingPerKg.toLocaleString('ko-KR')}원 절감 후보 · ${v.note}` });
    if (r.ok) {
      toast(`후보 배합 ${r.result.code}을(를) 저장했습니다. 시험 전에는 생산에 쓸 수 없습니다.`);
      const p = await run('experiment.plan', { formulationId: r.result.formulationId, propertiesToMeasure: v.propertiesToMeasure });
      if (p.ok) toast('추천 측정 항목으로 시험 계획을 만들었습니다.');
      if (prj) router.push(href(`rnd/${prj.id}`));
    }
  }

  return (
    <div>
      <PageHeader title="배합·원가 최적화 엔진" desc="승인된 기존 배합과 원료 대체 후보를 비교해 kg당 원가를 계산하고, 목표 물성·제외 조건·배합 비율 규칙을 점검합니다. 물성은 검토 완료된 시험 결과로만 판단합니다." actions={<AiButton spot="formulation" request={() => (prj ? { spot: 'formulation', projectId: prj.id } : { spot: 'formulation', custom: { application: req.application, targets: req.targets, targetCostPerKg: req.targetCostPerKg, excludedTags: req.excludedTags } })} />} />
      <Notice tone="info" title="검증되지 않은 물성 예측값을 만들지 않습니다">
        대체 원료 후보는 ‘검증 필요’ 가설입니다. 후보 배합 저장 → 시험 계획 → 결과 입력(연구원) → 입력자가 아닌 승인권자의 결과 검토 → 승인권자의 배합 승인을 거쳐야만 작업지시에 사용할 수 있습니다(검토자와 승인자는 같은 사람일 수 있음 — 운영 시 분리 권장). 배합 비율 범위 규칙은 시연용입니다.
      </Notice>
      <ErrorBox error={error} onDismiss={clearError} />

      <div className="mt-5 grid gap-5 xl:grid-cols-3">
        <Card className="p-5">
          <div className="mb-3 font-bold">요구조건</div>
          <Field label="연구개발 과제" htmlFor="prj">
            <Select id="prj" value={projectId} onChange={(e) => { setProjectId(e.target.value); setBaseId(''); }} data-testid="prj-select">
              {projects.map((p) => <option key={p.id} value={p.id}>{p.code} {p.title}</option>)}
              <option value="">직접 입력(가상 고객 요구)</option>
            </Select>
          </Field>
          {prj ? (
            <div className="mt-3 space-y-1 text-[0.82rem]">
              <div><b>용도</b> {prj.application}</div>
              {(Object.entries(prj.targets) as [PropertyKey, PropertyRange][]).map(([k, r]) => <div key={k}><b>{PROPERTY_META[k].label}</b> {formatRange(r, ` ${PROPERTY_META[k].unit}`)}</div>)}
              <div><b>목표 원가</b> {prj.targetCostPerKg ? `${prj.targetCostPerKg.toLocaleString('ko-KR')}원/kg 이하` : '—'}</div>
              <div><b>제외 조건</b> {prj.excludedTags.map((t) => TAGS.find((x) => x.v === t)?.l ?? t).join(', ') || '—'}</div>
              <AxLink to={`rnd/${prj.id}`}>과제 상세 보기</AxLink>
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              <Field label="용도"><Select value={custom.application} onChange={(e) => setCustom({ ...custom, application: e.target.value })}>{['건축', '자동차', '전자부품', '태양광', '산업용'].map((a) => <option key={a}>{a}</option>)}</Select></Field>
              {PROPERTY_KEYS.map((k) => (
                <div key={k} className="grid grid-cols-[1fr_80px_80px] items-center gap-2 text-[0.8rem]">
                  <span>{PROPERTY_META[k].label}<span className="text-muted"> {PROPERTY_META[k].unit}</span></span>
                  <DecimalInput aria-label={`${PROPERTY_META[k].label} 최소`} className="h-9 text-[0.8rem]" placeholder="최소" value={custom.targets[k]?.min} onValue={(n) => setCustom((s) => ({ ...s, targets: { ...s.targets, [k]: { ...s.targets[k], min: n } } }))} />
                  <DecimalInput aria-label={`${PROPERTY_META[k].label} 최대`} className="h-9 text-[0.8rem]" placeholder="최대" value={custom.targets[k]?.max} onValue={(n) => setCustom((s) => ({ ...s, targets: { ...s.targets, [k]: { ...s.targets[k], max: n } } }))} />
                </div>
              ))}
              <Field label="목표 원가(원/kg)"><Input inputMode="numeric" value={custom.targetCost} onChange={(e) => setCustom({ ...custom, targetCost: e.target.value.replace(/[^0-9]/g, '') })} /></Field>
              <div className="flex flex-wrap gap-2">{TAGS.map((t) => <button key={t.v} onClick={() => setCustom((s) => ({ ...s, tags: s.tags.includes(t.v) ? s.tags.filter((x) => x !== t.v) : [...s.tags, t.v] }))} className={cx('press rounded-lg border px-2.5 py-1 text-[0.78rem]', custom.tags.includes(t.v) ? 'border-primary bg-primary/10 text-primary' : 'border-line')}>{t.l}</button>)}</div>
            </div>
          )}
        </Card>

        <div className="space-y-5 xl:col-span-2">
          <Notice tone={conflict.hasConflict ? 'warning' : 'success'} title={conflict.hasConflict ? '목표 원가와 목표 물성 충돌' : '충돌 진단'}>{conflict.summary}</Notice>
          <Card>
            <CardHeader title="배합 후보 분석" sub="검증 충족 → 시험 필요 → 부적합 순 · kg당 재료원가(공정 손실 포함, 현재 단가)" icon={<Atom className="h-5 w-5 text-g-ax" />} />
            <div className="relative overflow-x-auto px-5 pb-5 pt-3">
              <table className="w-full min-w-[640px] text-[0.84rem]" data-testid="candidates">
                <thead className="text-left text-[0.74rem] text-muted"><tr><th className="py-1.5 pr-3">배합</th><th className="pr-3">상태</th><th className="whitespace-nowrap pr-4 text-right">원가(원/kg)</th><th className="whitespace-nowrap pr-3">물성 판정</th><th>목표 물성(측정값)</th></tr></thead>
                <tbody>
                  {cands.slice(0, 8).map((c) => (
                    <tr key={c.formulationId} className="row-hover border-t border-line align-top">
                      <td className="py-2.5 pr-3"><div className="num whitespace-nowrap font-medium">{c.code}</div><div className="text-[0.72rem] text-muted">{c.name}</div></td>
                      <td className="py-2.5 pr-3"><Status machine="formulation" status={c.status} /></td>
                      <td className="num whitespace-nowrap py-2.5 pr-4 text-right">{c.costPerKg.toLocaleString('ko-KR')}{c.meetsCost === false && <div className="text-[0.72rem] text-danger">{req.targetCostPerKg ? `목표보다 +${(c.costPerKg - req.targetCostPerKg).toLocaleString('ko-KR')}` : '목표 초과'}</div>}{c.meetsCost === true && <div className="text-[0.72rem] text-success">목표 이하</div>}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3"><Badge tone={c.verdict === 'verified_match' ? 'success' : c.verdict === 'needs_test' ? 'warning' : 'danger'}>{c.verdict === 'verified_match' ? '검증 충족' : c.verdict === 'needs_test' ? '시험 필요' : '부적합'}</Badge></td>
                      <td className="py-2.5"><CheckChips c={c} /><div className="mt-1 text-[0.72rem] text-muted">{c.reasons.slice(0, 2).join(' · ')}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      </div>

      <Section className="mt-8" title="원료 대체 후보 (원가 절감 가설)" desc="같은 대체 그룹의 승인 원료로 동일 중량 치환했을 때 kg당 원가를 계산합니다. 제외 조건에 걸린 원료는 반드시 대체 대상으로 표시합니다.">
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <Field label="기준 배합(승인)" htmlFor="base"><Select id="base" value={effectiveBase} onChange={(e) => setBaseId(e.target.value)} className="w-80" data-testid="base-select">{approved.map((f) => <option key={f.id} value={f.id}>{f.code} · {f.name}</option>)}</Select></Field>
          {base && <div className="pb-2 text-[0.86rem]">기준 원가 <b className="num">{formulationCostPerKg(eds, base).toLocaleString('ko-KR')}원/kg</b></div>}
        </div>
        <div className="grid gap-5 xl:grid-cols-3">
          <div className="space-y-3 xl:col-span-2" data-testid="variants">
            {variants.length === 0 && <Notice tone="info" title="대체 후보가 없습니다" />}
            {variants.slice(0, 6).map((v) => (
              <Card key={v.key} className="p-4" data-best={v.key === bestVariant ? 'true' : undefined}>
                <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 font-bold">{v.changeSummary}{v.key === bestVariant && <Badge tone="info">절감 폭 최대 · 시험 전 가설</Badge>}{v.forced && <Badge tone="warning" icon={<ShieldAlert className="h-3.5 w-3.5" />}>제외 조건 — 대체 필수</Badge>}{v.violations.length > 0 && <Badge tone="danger">규칙 위반 {v.violations.length}</Badge>}</div>
                    <div className="mt-1 text-[0.8rem] text-ink-2">{v.note}</div>
                    <div className="mt-1 text-[0.76rem] text-muted">재측정 필요: {v.propertiesToMeasure.map((k) => PROPERTY_META[k].label).join(', ')}</div>
                    {v.customerRelated.length > 0 && <div className="mt-1" data-testid="variant-customer"><Badge tone="warning">고객이 지적한 {v.customerRelated.map((k) => PROPERTY_META[k].label).join(', ')}이(가) 바뀌는 치환 — 좋아질지 나빠질지는 시험 전 알 수 없음</Badge></div>}
                    {v.violations.map((x) => <div key={x.rule} className="text-[0.76rem] text-danger">{x.rule}: {x.detail}</div>)}
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="num text-[1.15rem] font-bold">{v.costPerKg.toLocaleString('ko-KR')}원/kg</div>
                    <div className={`num text-[0.8rem] ${v.savingPerKg > 0 ? 'text-success' : 'text-danger'}`}>{v.savingPerKg > 0 ? '−' : '+'}{Math.abs(v.savingPerKg).toLocaleString('ko-KR')}원/kg</div>
                    {req.targetCostPerKg && <div className="text-[0.72rem] text-muted">{v.costPerKg <= req.targetCostPerKg ? '목표 원가 충족' : '목표 원가 초과'}</div>}
                  </div>
                </div>
                {canRun('formulation.createDraft') && <Button className="mt-3" size="sm" variant={v.key === bestVariant ? 'primary' : 'secondary'} icon={<FlaskConical className="h-4 w-4" />} loading={pending} disabled={v.violations.length > 0} onClick={() => saveVariant(v)} data-testid="save-variant">후보 배합 저장 + 시험 계획</Button>}
              </Card>
            ))}
          </div>
          {base && (
            <Card className="p-5">
              <div className="mb-2 font-bold">원가 기여도(기준 배합)</div>
              <HBar items={contribution.map((c) => ({ label: names.material(c.id), value: c.value, right: `${c.value.toLocaleString('ko-KR')}원/kg` }))} />
              <div className="mt-3"><Explain method="ARITHMETIC" reasons={['원료별 기여 = 배합 비율(%) × 원료 단가(원/kg)', '기여도가 큰 원료부터 대체·구매 단가 협상을 검토']} /></div>
            </Card>
          )}
        </div>
      </Section>
    </div>
  );
}
