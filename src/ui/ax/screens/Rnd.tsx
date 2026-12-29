'use client';

import { ViewSplit } from '../../shell/ViewMode';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, CheckCircle2, FlaskConical, Rocket, XCircle } from 'lucide-react';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, CardHeader, ErrorBox, Field, Input, KeyValue, Notice, PageHeader, Select, Textarea, cx } from '../../components/ui';
import { Modal, useToast } from '../../components/overlay';
import { DataTable } from '../../components/table';
import { AxLink, Status, useAxHref, useNames } from '../common';
import { RecordSampleFeedbackButton } from '../SampleFeedbackRecord';
import { CONSENT_METHOD_LABEL } from '@/domain/shipping';
import { CATEGORY_LABEL, PROPERTY_META, approvalReadiness, checkTargets, effectiveExcludedTags, formatRange } from '@/domain/engines/formulation';
import { SAMPLE_ASPECTS, projectFeedbackFocus, projectSamples } from '@/domain/sampleFeedback';
import { formulationCostPerKg } from '@/domain/engines/costing';
import { requestCustomerStatus } from '@/domain/customerStatus';
import { formatDateTime, formatLocalDate, diffDays, toLocalDate } from '@/domain/calendar';
import { STATUS_LABELS } from '@/domain/stateMachines';
import { NextStep, ProgressSteps } from '../../components/progress';
import type { PropertyKey, PropertyRange, RndProject } from '@/domain/types';

export function RndScreen() {
  const { ds } = useTenant();
  const names = useNames();
  const router = useRouter();
  const href = useAxHref();
  const rows = Object.values(ds.projects).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <div>
      <PageHeader title="연구개발 과제" desc="고객 개발 요청과 내부 원가절감 과제를 같은 흐름으로 관리합니다: 접수 → 배합 설계 → 시험·검증 → 승인 → 양산 이관." />
      <ViewSplit
        storageKey="rnd"
        more={`전체 과제 ${rows.length}건 보기 (검색·정렬)`}
        summary={(() => {
          // 진행 중 과제와 다음 단계: R&D에서 매일 필요한 질문은 “무엇이 다음 단계를 막고 있나”
          const NEXT: Record<string, string> = { intake: '과제 착수·기준 배합 선택', design: '후보 배합 저장·시험 계획', testing: '시험 결과 입력·검토', approved: '양산 이관(제품 등록)' };
          const active = rows.filter((p) => ['intake', 'design', 'testing', 'approved'].includes(p.status));
          return (
            <section aria-labelledby="rnd-simple">
              <h2 id="rnd-simple" className="text-[1.2rem] font-bold">진행 중 과제 {active.length}건 — 다음 단계</h2>
              <ul className="mt-3 space-y-3">
                {active.length === 0 && <li className="rounded-2xl border border-line bg-raised p-5 text-ink-2">진행 중인 과제가 없습니다.</li>}
                {active.slice(0, 4).map((p) => {
                  const waiting = Object.values(ds.experiments).filter((e) => e.projectId === p.id && e.status === 'result_entered').length;
                  return (
                    <li key={p.id} className="flex flex-col gap-3 rounded-2xl border border-line bg-raised p-5 sm:flex-row sm:items-center">
                      <div className="min-w-0 flex-1">
                        <div className="text-[1.02rem] font-bold">{p.title}</div>
                        <div className="mt-1 text-[0.86rem] text-ink-2">{p.customerId ? names.customer(p.customerId) : '내부 과제'} · 다음 단계: {NEXT[p.status]}{waiting ? ` · 검토 대기 시험 ${waiting}건` : ''}</div>
                      </div>
                      <Button onClick={() => router.push(href(`rnd/${p.id}`))} data-testid="simple-rnd">과제 열기</Button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })()}
      >
      <DataTable<RndProject>
        testId="projects-table"
        rows={rows}
        rowKey={(p) => p.id}
        onRowClick={(p) => router.push(href(`rnd/${p.id}`))}
        search={(p) => `${p.code} ${p.title} ${names.customer(p.customerId)}`}
        columns={[
          { key: 't', header: '과제', primary: true, cell: (p) => <span><span className="font-medium">{p.title}</span><span className="block text-[0.74rem] text-muted">{p.code}</span></span> },
          { key: 'c', header: '고객', cell: (p) => (p.customerId ? names.customer(p.customerId) : <Badge>내부 과제</Badge>) },
          { key: 'a', header: '용도', cell: (p) => p.application },
          { key: 'e', header: '실험', align: 'right', cell: (p) => Object.values(ds.experiments).filter((e) => e.projectId === p.id && e.status !== 'cancelled').length },
          { key: 's', header: '단계', cell: (p) => <Status machine="project" status={p.status} /> },
          { key: 'd', header: '경과일', align: 'right', sort: (p) => p.createdAt, cell: (p) => `${diffDays(toLocalDate(new Date().toISOString()), toLocalDate(p.createdAt))}일` },
        ]}
      />
      </ViewSplit>
    </div>
  );
}

const PROJECT_FLOW = ['intake', 'design', 'testing', 'approved', 'transferred'] as const;

/** One "다음 할 일" for the project, from its status and its experiments (same idea as the order screen). */
function ProjectNextStep({ status, waiting, planned }: { status: RndProject['status']; waiting: number; planned: number }) {
  const { canRun } = useTenant();
  switch (status) {
    case 'intake':
      return <NextStep testId="project-next" title="과제를 착수하세요">목표 물성을 확인하고 기준 배합을 고른 뒤, 배합·원가 엔진에서 후보를 분석합니다.</NextStep>;
    case 'design':
      return <NextStep testId="project-next" title="후보 배합으로 시험 계획을 세우세요">아래 ‘배합 후보’에서 ‘시험 계획’을 누르면 측정할 물성이 목표에 맞춰 채워집니다.</NextStep>;
    case 'testing':
      if (waiting) return <NextStep testId="project-next" title={`검토 대기 시험 ${waiting}건을 검토하세요`}>입력한 사람이 아닌 다른 연구원이 검토해야 배합 승인 판단에 쓰입니다.</NextStep>;
      if (planned) return <NextStep testId="project-next" title={`시험 결과 ${planned}건을 입력하세요`}>측정값을 입력하면 목표 물성과 바로 비교됩니다. 시험하지 않은 물성은 ‘미검증’으로 남습니다.</NextStep>;
      return <NextStep testId="project-next" title="승인 조건을 확인하세요">검토 완료 합격 시험과 목표 물성 전 항목 측정이 있어야 승인할 수 있습니다. 부족하면 재실험을 계획합니다.</NextStep>;
    case 'approved':
      return <NextStep testId="project-next" title={canRun('project.transfer') ? '승인된 배합을 양산 이관하세요' : '양산 이관 대기'}>이관하면 제품이 등록되어 이 승인 배합으로 작업지시를 낼 수 있습니다(승인 전 배합은 생산에 쓸 수 없음).</NextStep>;
    default:
      return null;
  }
}

export function ProjectDetail({ id }: { id: string }) {
  const { ds, canRun, engineDs: eds } = useTenant();
  const names = useNames();
  const router = useRouter();
  const href = useAxHref();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const p = ds.projects[id];
  const [plan, setPlan] = useState<{ formulationId: string; props: PropertyKey[] } | null>(null);
  const [transfer, setTransfer] = useState<{ formulationId: string; mode: 'new' | 'existing'; productId: string; code: string; name: string; price: string } | null>(null);
  const [drop, setDrop] = useState<string | null>(null);
  const [sendSample, setSendSample] = useState<{ formulationId: string; qty: string } | null>(null);
  const forms = useMemo(() => Object.values(ds.formulations).filter((f) => f.projectId === id || f.id === p?.baseFormulationId), [ds.formulations, id, p?.baseFormulationId]);
  if (!p) return <Notice tone="warning" title="과제를 찾을 수 없습니다." />;
  const exps = Object.values(ds.experiments).filter((e) => e.projectId === id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const req = p.requestId ? ds.requests[p.requestId] : null;
  const excluded = effectiveExcludedTags({ application: p.application, targets: p.targets, targetCostPerKg: p.targetCostPerKg, excludedTags: p.excludedTags });
  const samples = projectSamples(ds, p.id);
  const focus = projectFeedbackFocus(ds, p.id);
  const planProps = (): PropertyKey[] => [...new Set([...(Object.keys(p.targets) as PropertyKey[]), ...focus.map((f) => f.property)])];
  const activeSample = samples.find((x) => ['requested', 'preparing', 'shipped'].includes(x.status));
  const sendable = forms.filter((f) => f.projectId === p.id && ['testing', 'approved'].includes(f.status));
  return (
    <div>
      <PageHeader
        eyebrow={<AxLink to="rnd">← 연구개발 과제</AxLink>}
        title={p.title}
        badge={<Status machine="project" status={p.status} />}
        desc={`${p.code} · ${p.customerId ? names.customer(p.customerId) : '내부 과제'} · 책임 ${names.member(p.leadResearcherId)} · 시작 ${formatDateTime(p.createdAt)}`}
        actions={
          <>
            <Button size="sm" variant="secondary" onClick={() => router.push(href('formulation'))} icon={<FlaskConical className="h-4 w-4" />}>배합·원가 엔진에서 후보 분석</Button>
          </>
        }
      />
      <ErrorBox error={error} onDismiss={clearError} />
      <ProgressSteps
        steps={PROJECT_FLOW.map((k) => ({ key: k, label: STATUS_LABELS.project[k] }))}
        current={PROJECT_FLOW.indexOf(p.status as (typeof PROJECT_FLOW)[number])}
        done={p.status === 'transferred'}
        label="과제 진행"
        testId="project-progress"
        terminal={p.status === 'dropped' ? <>중단된 과제입니다. 시험·배합 이력은 그대로 남아 있습니다.</> : undefined}
      />
      <ProjectNextStep status={p.status} waiting={exps.filter((e) => e.status === 'result_entered').length} planned={exps.filter((e) => e.status === 'planned').length} />
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5">
        <Card>
          <CardHeader title="목표 물성·조건" />
          <div className="px-5 pb-5 pt-3">
            <KeyValue cols={1} items={[{ k: '용도', v: p.application }, ...(Object.entries(p.targets) as [PropertyKey, PropertyRange][]).map(([k, r]) => ({ k: PROPERTY_META[k].label, v: formatRange(r, ` ${PROPERTY_META[k].unit}`) })), { k: '목표 원가', v: p.targetCostPerKg ? `${p.targetCostPerKg.toLocaleString('ko-KR')}원/kg` : '—' }, { k: '제외 조건', v: excluded.join(', ') || '—' }, { k: '목표일', v: formatLocalDate(p.dueDate) }]} />
            {p.note && <p className="mt-3 rounded-xl bg-canvas p-3 text-[0.8rem] text-ink-2">{p.note}</p>}
            {req && (
              <div className="mt-4 rounded-xl border border-line p-3">
                <div className="text-[0.76rem] text-muted">고객에게 보이는 상태 (<AxLink to={`requests/${req.id}`}>{req.code}</AxLink>)</div>
                <div className="font-bold">{requestCustomerStatus(ds, req).label}</div>
                <div className="text-[0.78rem] text-ink-2">{requestCustomerStatus(ds, req).detail}</div>
              </div>
            )}
          </div>
        </Card>
        <Card data-testid="project-feedback">
          <CardHeader title="고객 샘플 평가" sub="고객이 고른 문장 → 다시 확인할 물성(고정 규칙). 측정값을 대신하지 않습니다." />
          <div className="space-y-3 px-5 pb-5 pt-3">
            {focus.length > 0 && (
              <div className="rounded-xl border border-primary/30 bg-primary/5 p-3" data-testid="project-feedback-focus">
                <div className="text-[0.84rem] font-bold">다음 시험에서 꼭 다시 잴 물성</div>
                <ul className="mt-1 space-y-1 text-[0.8rem] text-ink-2">
                  {focus.map((f) => (
                    <li key={`${f.property}|${f.need}`}>
                      <b className="text-ink">{f.needLabel}</b> <span className="text-muted">({PROPERTY_META[f.property].label} · {f.samples.join(', ')})</span>
                      {f.categories.length > 0 && <div className="text-[0.74rem] text-muted">영향을 주는 원료 분류(규칙 표): {f.categories.map((c) => CATEGORY_LABEL[c]).join(', ')}</div>}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-[0.74rem] text-muted">시험 계획을 열면 이 물성이 미리 선택됩니다. 배합·원가 엔진의 치환 후보 중 이 원료 분류를 바꾸는 후보에는 ‘고객 지적 관련’ 표시가 붙습니다. 효과는 시험으로만 확인합니다.</p>
              </div>
            )}
            {samples.length === 0 && <p className="text-[0.84rem] text-muted">아직 보낸 샘플이 없습니다.</p>}
            <ul className="space-y-2" data-testid="project-samples">
              {samples.map((x) => (
                <li key={x.id} className="rounded-xl border border-line p-3 text-[0.8rem]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold">{x.code} · {x.formulationId ? ds.formulations[x.formulationId]?.code ?? '배합' : '배합 미지정'} · {x.qty}개</span>
                    {x.status === 'feedback_received' ? <Badge tone={x.feedback === 'approved' ? 'success' : 'danger'}>{x.feedback === 'approved' ? '고객 적합' : '고객 부적합'}</Badge> : <Status machine="sample" status={x.status} />}
                  </div>
                  {(x.aspects?.length ?? 0) > 0 && <div className="mt-1 text-ink-2">{x.aspects!.map((a) => `“${SAMPLE_ASPECTS[a].label}”`).join(' ')}</div>}
                  {x.feedbackNote && <div className="mt-1 whitespace-pre-wrap text-ink-2">{x.feedbackNote}</div>}
                  <div className="mt-1 text-[0.74rem] text-muted">{x.feedbackAt ? `회신 ${formatDateTime(x.feedbackAt)}` : x.shippedAt ? `발송 ${formatDateTime(x.shippedAt)} · 고객 평가 대기` : `준비 시작 ${formatDateTime(x.createdAt)}`}</div>
                  {x.status === 'preparing' && canRun('sample.ship') && <Button size="sm" className="mt-2" loading={pending} onClick={() => run('sample.ship', { sampleId: x.id }).then((r) => r.ok && toast('샘플을 발송 처리했습니다. 고객 포털에서 평가를 회신받습니다.'))} data-testid={`project-sample-ship-${x.code}`}>발송 처리</Button>}
                  <RecordSampleFeedbackButton sample={x} />
                  {x.feedbackSource && <div className="mt-1 text-[0.74rem] text-muted">고객 {x.feedbackSource.contact}({CONSENT_METHOD_LABEL[x.feedbackSource.method]}) 전달 · 기록 {x.feedbackSource.recordedBy}</div>}
                </li>
              ))}
            </ul>
            {p.requestId && canRun('sample.create') && !['transferred', 'dropped'].includes(p.status) && (
              activeSample
                ? <p className="text-[0.76rem] text-muted">{activeSample.code}의 고객 평가를 받은 뒤 다음 샘플을 보낼 수 있습니다.</p>
                : sendable.length > 0
                  ? <Button size="sm" variant="secondary" onClick={() => setSendSample({ formulationId: sendable[0].id, qty: '3' })} data-testid="project-sample-new">고객 평가용 샘플 보내기</Button>
                  : <p className="text-[0.76rem] text-muted">시험 중이거나 승인된 배합이 있어야 고객 평가용 샘플을 보낼 수 있습니다.</p>
            )}
          </div>
        </Card>
        </div>
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title="배합 후보" sub="승인 조건: 검토 완료 합격 시험 + 목표 물성 전 항목 측정 충족 + 규칙 위반 없음" />
            <ul className="divide-y divide-line px-5 pb-4 pt-2" data-testid="project-formulations">
              {forms.map((f) => {
                const checks = checkTargets(eds, f.id, p.targets);
                const ready = approvalReadiness(eds, f.id, p.targets, excluded);
                return (
                  <li key={f.id} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div><span className="font-bold">{f.code}</span> <Status machine="formulation" status={f.status} /> {f.id === p.baseFormulationId && <Badge>기준 배합</Badge>}<div className="text-[0.76rem] text-muted">{f.changeSummary} · {f.lines.length ? `${formulationCostPerKg(eds, f).toLocaleString('ko-KR')}원/kg` : ''}</div></div>
                      <div className="flex flex-wrap gap-2">
                        {f.projectId === p.id && ['draft', 'testing'].includes(f.status) && canRun('experiment.plan') && <Button size="sm" variant="secondary" onClick={() => setPlan({ formulationId: f.id, props: planProps() })} data-testid={`plan-${f.code}`}>시험 계획</Button>}
                        {f.projectId === p.id && f.status === 'testing' && canRun('formulation.approve') && <Button size="sm" disabled={!ready.ok} loading={pending} onClick={() => run('formulation.approve', { formulationId: f.id }, { expectedVersions: { [f.id]: f.version } }).then((r) => r.ok && toast('배합을 승인했습니다. 이제 양산 이관할 수 있습니다.'))} data-testid={`approve-${f.code}`}>승인</Button>}
                        {f.projectId === p.id && f.status === 'approved' && p.status === 'approved' && canRun('project.transfer') && <Button size="sm" icon={<Rocket className="h-4 w-4" />} onClick={() => setTransfer({ formulationId: f.id, mode: 'new', productId: '', code: 'GE-430', name: p.title.split('(')[0].trim(), price: '' })} data-testid={`transfer-${f.code}`}>양산 이관</Button>}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {checks.map((c) => <span key={c.key} className={cx('rounded-md border px-1.5 py-0.5 text-[0.72rem]', c.status === 'pass' ? 'border-success/30 bg-success/10 text-success' : c.status === 'fail' ? 'border-danger/30 bg-danger/10 text-danger' : 'border-line text-muted')}>{PROPERTY_META[c.key].label} {c.measured ?? '미검증'}</span>)}
                    </div>
                    {f.projectId === p.id && f.status === 'testing' && !ready.ok && <ul className="mt-1 list-disc pl-5 text-[0.74rem] text-muted">{ready.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
                    {f.rejectedReason && <p className="mt-1 text-[0.76rem] text-danger">반려: {f.rejectedReason}</p>}
                  </li>
                );
              })}
            </ul>
          </Card>
          <Card>
            <CardHeader title="시험 이력 (재실험 체인)" />
            <ol className="relative space-y-3 px-5 pb-5 pt-3">
              {exps.length === 0 && <li className="text-[0.84rem] text-muted">아직 시험이 없습니다. 배합 후보를 저장하고 시험을 계획하세요.</li>}
              {exps.map((e) => (
                <li key={e.id} className="flex gap-3">
                  <div className="mt-1">{e.outcome === 'pass' ? <CheckCircle2 className="h-5 w-5 text-success" /> : e.outcome === 'fail' ? <XCircle className="h-5 w-5 text-danger" /> : <span className="block h-5 w-5 rounded-full border-2 border-warning" />}</div>
                  <div className="min-w-0 flex-1 rounded-xl border border-line p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <AxLink to={`experiments/${e.id}`} className="font-bold">{e.code} · {e.attempt}차 {e.retestOf && '(재실험)'}</AxLink>
                      <Status machine="experiment" status={e.status} />
                    </div>
                    <div className="text-[0.76rem] text-muted">{ds.formulations[e.formulationId]?.code} · {e.purpose} · 입력 {names.member(e.enteredBy)} / 검토 {names.member(e.reviewedBy)}</div>
                    {Object.keys(e.measured).length > 0 && <div className="mt-1 text-[0.78rem] text-ink-2">{(Object.entries(e.measured) as [PropertyKey, number][]).map(([k, v]) => `${PROPERTY_META[k].short} ${v}`).join(' · ')}</div>}
                    {e.reviewNote && <div className="mt-1 text-[0.76rem] text-ink-2">검토: {e.reviewNote}</div>}
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
      <Modal open={!!plan} onClose={() => setPlan(null)} title="시험 계획" size="sm" footer={<><Button variant="secondary" onClick={() => setPlan(null)}>취소</Button><Button loading={pending} disabled={!plan?.props.length} onClick={async () => { if (!plan) return; const r = await run<{ experimentId: string }>('experiment.plan', { formulationId: plan.formulationId, propertiesToMeasure: plan.props }); if (r.ok) { setPlan(null); toast('시험을 계획했습니다.'); router.push(href(`experiments/${r.result.experimentId}`)); } }} data-testid="plan-save">계획 저장</Button></>}>
        {plan && (
          <div className="flex flex-wrap gap-2">
            {(Object.keys(PROPERTY_META) as PropertyKey[]).map((k) => <button key={k} type="button" aria-pressed={plan.props.includes(k)} data-testid={`plan-prop-${k}`} onClick={() => setPlan({ ...plan, props: plan.props.includes(k) ? plan.props.filter((x) => x !== k) : [...plan.props, k] })} className={cx('press rounded-lg border px-2.5 py-1.5 text-[0.8rem]', plan.props.includes(k) ? 'border-primary bg-primary/10 text-primary' : 'border-line')}>{PROPERTY_META[k].label}</button>)}
          </div>
        )}
      </Modal>
      <Modal open={!!transfer} onClose={() => setTransfer(null)} title="양산 이관" footer={<><Button variant="secondary" onClick={() => setTransfer(null)}>취소</Button><Button loading={pending} onClick={async () => { if (!transfer) return; const payload = transfer.mode === 'existing' ? { projectId: p.id, formulationId: transfer.formulationId, productId: transfer.productId } : { projectId: p.id, formulationId: transfer.formulationId, newProduct: { code: transfer.code, name: transfer.name, listPrice: Number(transfer.price) } }; const r = await run('project.transfer', payload); if (r.ok) { setTransfer(null); toast('양산 이관했습니다. 고객 화면에 “양산 가능”으로 표시됩니다.'); } }} data-testid="transfer-save">이관 <ArrowRight className="h-4 w-4" /></Button></>}>
        {transfer && (
          <div className="space-y-3">
            <div className="flex gap-2">{(['new', 'existing'] as const).map((m) => <button key={m} onClick={() => setTransfer({ ...transfer, mode: m })} className={cx('press h-11 flex-1 rounded-xl border text-[0.86rem]', transfer.mode === m ? 'border-primary bg-primary/10 font-bold text-primary' : 'border-line')}>{m === 'new' ? '신규 제품 등록' : '기존 제품 배합 교체'}</button>)}</div>
            {transfer.mode === 'new' ? (
              <>
                <Field label="제품 코드"><Input value={transfer.code} onChange={(e) => setTransfer({ ...transfer, code: e.target.value })} /></Field>
                <Field label="제품명"><Input value={transfer.name} onChange={(e) => setTransfer({ ...transfer, name: e.target.value })} /></Field>
                <Field label="기준 판매가(원/개)"><Input inputMode="numeric" value={transfer.price} onChange={(e) => setTransfer({ ...transfer, price: e.target.value.replace(/[^0-9]/g, '') })} data-testid="transfer-price" /></Field>
              </>
            ) : (
              <Field label="제품"><Select value={transfer.productId} onChange={(e) => setTransfer({ ...transfer, productId: e.target.value })}><option value="">선택</option>{Object.values(ds.products).map((x) => <option key={x.id} value={x.id}>{x.code} {x.name}</option>)}</Select></Field>
            )}
            <p className="text-[0.76rem] text-muted">제품 규격의 대표값은 검토 완료된 시험 측정값으로만 채워집니다.</p>
          </div>
        )}
      </Modal>
      <Modal open={!!sendSample} onClose={() => setSendSample(null)} title="고객 평가용 샘플" size="sm" testId="project-sample-sheet" footer={<><Button variant="secondary" onClick={() => setSendSample(null)}>취소</Button><Button loading={pending} disabled={!sendSample || !(Number(sendSample.qty) >= 1)} onClick={async () => { if (!sendSample || !p.requestId) return; const r = await run('sample.create', { requestId: p.requestId, formulationId: sendSample.formulationId, qty: Number(sendSample.qty) }); if (r.ok) { setSendSample(null); toast('샘플 준비를 시작했습니다. 발송 처리하면 고객이 포털에서 평가를 회신합니다.'); } }} data-testid="project-sample-save">샘플 준비</Button></>}>
        {sendSample && (
          <div className="space-y-3">
            <Field label="배합"><Select value={sendSample.formulationId} onChange={(e) => setSendSample({ ...sendSample, formulationId: e.target.value })} data-testid="project-sample-formulation">{sendable.map((f) => <option key={f.id} value={f.id}>{f.code} · {STATUS_LABELS.formulation[f.status]}</option>)}</Select></Field>
            <Field label="수량(개)"><Input inputMode="numeric" value={sendSample.qty} onChange={(e) => setSendSample({ ...sendSample, qty: e.target.value.replace(/[^0-9]/g, '').slice(0, 4) })} data-testid="project-sample-qty" /></Field>
            <p className="text-[0.76rem] text-muted">고객 평가용 샘플입니다. 시험 중 배합은 승인 전까지 양산에 쓸 수 없고, 고객에게는 배합 정보가 보이지 않습니다.</p>
          </div>
        )}
      </Modal>
      {['intake', 'design', 'testing'].includes(p.status) && canRun('project.update') && (
        <div className="mt-6 flex flex-col gap-2 rounded-2xl border border-dashed border-line p-4 sm:flex-row sm:items-center sm:justify-between" data-testid="project-manage">
          <p className="text-[0.82rem] text-ink-2">과제를 더 진행하지 않기로 했나요? 중단 사유는 기록되고, 고객 요청 과제면 고객에게 회신됩니다.</p>
          <Button size="sm" variant="ghost" onClick={() => setDrop('')} data-testid="project-drop">과제 중단</Button>
        </div>
      )}
      <Modal open={drop !== null} onClose={() => setDrop(null)} title="과제 중단" size="sm" footer={<><Button variant="secondary" onClick={() => setDrop(null)}>취소</Button><Button variant="danger" disabled={(drop ?? '').trim().length < 2} onClick={async () => { const r = await run('project.update', { projectId: p.id, status: 'dropped', reason: drop }); if (r.ok) { setDrop(null); toast('과제를 중단했습니다.'); } }}>중단</Button></>}>
        <Field label="중단 사유(고객 요청이면 고객에게 회신됨)" required><Textarea value={drop ?? ''} onChange={(e) => setDrop(e.target.value)} /></Field>
      </Modal>
    </div>
  );
}
