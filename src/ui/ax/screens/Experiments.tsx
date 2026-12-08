'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, CardHeader, ErrorBox, Field, Input, KeyValue, Notice, PageHeader, Textarea } from '../../components/ui';
import { DataTable } from '../../components/table';
import { useToast } from '../../components/overlay';
import { AxLink, Status, useAxHref, useNames } from '../common';
import { PROPERTY_META, evaluateExperiment, formatRange, inRange } from '@/domain/engines/formulation';
import { formatDateTime, formatLocalDate } from '@/domain/calendar';
import type { Experiment, PropertyKey, PropertyRange } from '@/domain/types';

export function ExperimentsScreen() {
  const { ds } = useTenant();
  const names = useNames();
  const router = useRouter();
  const href = useAxHref();
  const rows = Object.values(ds.experiments).sort((a, b) => (a.status === 'result_entered' ? -1 : 0) - (b.status === 'result_entered' ? -1 : 0) || b.createdAt.localeCompare(a.createdAt));
  return (
    <div>
      <PageHeader title="시험·실험" desc="결과를 입력한 사람과 검토하는 사람은 반드시 다릅니다(두 사람 확인). 검토가 끝난 결과만 배합 판단과 제품 규격에 사용됩니다." />
      <DataTable<Experiment>
        testId="experiments-table"
        rows={rows}
        rowKey={(e) => e.id}
        onRowClick={(e) => router.push(href(`experiments/${e.id}`))}
        search={(e) => `${e.code} ${ds.formulations[e.formulationId]?.code ?? ''}`}
        columns={[
          { key: 'c', header: '실험', primary: true, cell: (e) => <span className="font-medium">{e.code}{e.retestOf && <Badge className="ml-1.5" tone="warning">재실험</Badge>}</span> },
          { key: 'f', header: '배합', cell: (e) => ds.formulations[e.formulationId]?.code ?? '—' },
          { key: 'p', header: '과제', cell: (e) => (e.projectId ? ds.projects[e.projectId]?.code : '승인 시험') },
          { key: 'who', header: '입력/검토', cell: (e) => `${names.member(e.enteredBy)} / ${names.member(e.reviewedBy)}` },
          { key: 's', header: '상태', cell: (e) => <Status machine="experiment" status={e.status} /> },
          { key: 'o', header: '결과', cell: (e) => (e.outcome ? <Badge tone={e.outcome === 'pass' ? 'success' : 'danger'}>{e.outcome === 'pass' ? '합격' : '불합격'}</Badge> : '—') },
        ]}
      />
    </div>
  );
}

export function ExperimentDetail({ id }: { id: string }) {
  const { ds, canRun, actor } = useTenant();
  const names = useNames();
  const router = useRouter();
  const href = useAxHref();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const e = ds.experiments[id];
  const [measured, setMeasured] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  if (!e) return <Notice tone="warning" title="실험을 찾을 수 없습니다." />;
  const prj = e.projectId ? ds.projects[e.projectId] : null;
  const f = ds.formulations[e.formulationId];
  const targets: Partial<Record<PropertyKey, PropertyRange>> = prj?.targets ?? Object.fromEntries(Object.entries(ds.products[f?.productId ?? '']?.spec ?? {}).map(([k, r]) => [k, { min: r?.min, max: r?.max }]));
  const preview = e.status === 'result_entered' ? evaluateExperiment(e.measured, e.propertiesToMeasure, targets) : null;
  const sameAsEnterer = e.enteredBy === actor.userId;
  const canApprove = !!ds.members[actor.userId]?.canApprove || actor.role === 'owner';
  return (
    <div>
      <PageHeader eyebrow={<AxLink to="experiments">← 시험·실험</AxLink>} title={`${e.code} · ${e.attempt}차 시험`} badge={<Status machine="experiment" status={e.status} />} desc={`${f?.code ?? ''} · ${prj ? prj.title : '제품 승인 시험'} · 계획일 ${formatLocalDate(e.plannedDate)}`} actions={prj ? <Button size="sm" variant="secondary" onClick={() => router.push(href(`rnd/${prj.id}`))}>과제 보기</Button> : undefined} />
      <ErrorBox error={error} onDismiss={clearError} />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="측정 항목 · 목표 대비" />
          <div className="px-5 pb-5 pt-3">
            <table className="w-full text-[0.86rem]">
              <thead className="text-left text-[0.76rem] text-muted"><tr><th className="py-1">항목</th><th>목표</th><th className="text-right">측정값</th><th className="text-right">판정</th></tr></thead>
              <tbody>
                {e.propertiesToMeasure.map((k) => {
                  const v = e.status === 'planned' ? (measured[k] === undefined || measured[k] === '' ? null : Number(measured[k])) : e.measured[k] ?? null;
                  const ok = v === null || targets[k] === undefined ? null : inRange(v, targets[k]!);
                  return (
                    <tr key={k} className="border-t border-line">
                      <td className="py-2">{PROPERTY_META[k].label}</td>
                      <td className="text-ink-2">{formatRange(targets[k], ` ${PROPERTY_META[k].unit}`)}</td>
                      <td className="text-right">{e.status === 'planned' && canRun('experiment.recordResult') ? <Input aria-label={`${PROPERTY_META[k].label} 측정값`} className="ml-auto h-10 w-28 num text-right" inputMode="decimal" value={measured[k] ?? ''} onChange={(ev) => setMeasured((s) => ({ ...s, [k]: ev.target.value }))} data-testid={`exp-${k}`} /> : <span className="num">{v ?? '—'}</span>}</td>
                      <td className="text-right">{ok === null ? '—' : <Badge tone={ok ? 'success' : 'danger'}>{ok ? '충족' : '미달'}</Badge>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {e.status === 'planned' && canRun('experiment.recordResult') && <Button className="mt-4" loading={pending} onClick={() => run('experiment.recordResult', { experimentId: e.id, measured: Object.fromEntries(Object.entries(measured).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)])) }, { expectedVersions: { [e.id]: e.version } }).then((r) => r.ok && toast('결과를 입력했습니다. 다른 연구원의 검토를 기다립니다.'))} data-testid="exp-record">결과 입력</Button>}
            {e.status === 'result_entered' && (
              <div className="mt-4 space-y-3">
                <Notice tone={preview === 'pass' ? 'success' : 'warning'} title={`자동 판정 미리보기: ${preview === 'pass' ? '목표 충족' : preview === 'fail' ? '목표 미달' : '측정 누락'}`}>검토자가 데이터 신뢰성을 확인해야 확정됩니다. 입력: {names.member(e.enteredBy)} · {formatDateTime(e.enteredAt)}</Notice>
                {canRun('experiment.review') && (
                  <>
                    {sameAsEnterer && <Notice tone="warning" title="결과를 입력한 사람은 검토할 수 없습니다(두 사람 확인)">역할 전환에서 연구소장(승인권자)으로 바꿔 검토해 보세요.</Notice>}
                    {!canApprove && <Notice tone="warning" title="검토 권한(승인권자)이 없는 계정입니다" />}
                    <Field label="검토 의견" htmlFor="rn"><Textarea id="rn" value={note} onChange={(ev) => setNote(ev.target.value)} /></Field>
                    <div className="flex gap-2">
                      <Button loading={pending} disabled={sameAsEnterer || !canApprove} onClick={() => run<{ outcome: string }>('experiment.review', { experimentId: e.id, decision: 'accept', note }, { expectedVersions: { [e.id]: e.version } }).then((r) => r.ok && toast(r.result.outcome === 'pass' ? '검토 완료 — 합격' : '검토 완료 — 불합격(재설계·재실험 필요)'))} data-testid="exp-accept">결과 확정</Button>
                      <Button variant="secondary" disabled={sameAsEnterer || !canApprove} onClick={() => run('experiment.review', { experimentId: e.id, decision: 'remeasure', note }).then((r) => r.ok && toast('재측정을 요청했습니다.'))}>재측정 요청</Button>
                    </div>
                  </>
                )}
              </div>
            )}
            {e.status === 'reviewed' && e.outcome === 'fail' && canRun('experiment.plan') && <Button className="mt-4" variant="secondary" loading={pending} onClick={() => run<{ experimentId: string }>('experiment.plan', { formulationId: e.formulationId, propertiesToMeasure: e.propertiesToMeasure, retestOf: e.id }).then((r) => { if (r.ok) { toast('재실험을 계획했습니다.'); router.push(href(`experiments/${r.result.experimentId}`)); } })}>같은 배합 재실험 계획</Button>}
          </div>
        </Card>
        <Card>
          <CardHeader title="시험 정보" />
          <div className="px-5 pb-5 pt-3">
            <KeyValue cols={1} items={[{ k: '목적', v: e.purpose }, { k: '경화 조건', v: `${e.conditions.cureTempC}°C · ${e.conditions.humidityPct}%RH · ${e.conditions.cureDays}일` }, { k: '재실험 대상', v: e.retestOf ? ds.experiments[e.retestOf]?.code : '—' }, { k: '입력자', v: names.member(e.enteredBy) }, { k: '검토자', v: names.member(e.reviewedBy) }, { k: '검토 시각', v: formatDateTime(e.reviewedAt) }]} />
            {e.reviewNote && <p className="mt-3 rounded-xl bg-canvas p-3 text-[0.8rem]">{e.reviewNote}</p>}
          </div>
        </Card>
      </div>
    </div>
  );
}
