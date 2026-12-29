'use client';

import { seesQualityLoss } from '@/domain/permissions';
import { ViewSplit } from '../../shell/ViewMode';
import { useMemo, useState } from 'react';
import { useTenant, useCommand } from '../../data/TenantProvider';
import { Badge, Button, Card, DemoBadge, ErrorBox, Field, Input, KeyValue, Notice, PageHeader, Section, Select, Textarea } from '../../components/ui';
import { Modal, useToast } from '../../components/overlay';
import { DataTable } from '../../components/table';
import { moneyKpis, type KpiValue } from '@/domain/kpi';
import { EVIDENCE_LABEL, PROOF_EVENT_LABEL, classifyEvidence, summarizeEvidence } from '@/domain/evidence';
import { formatDateTime, toLocalDate } from '@/domain/calendar';
import { ROLE_LABEL } from '@/domain/permissions';
import type { EvidenceStatus, ProofEvent } from '@/domain/types';
import { formatKRW } from '@/domain/money';
import { Info } from 'lucide-react';

function fmt(k: KpiValue, seesLoss = true): string {
  // 3rd red team P1: the quality-loss amount is only correct for roles that see every input (DEMO = LIVE)
  if (k.contract.key === 'b_copq' && !seesLoss) return '대표·관리자만 확인';
  if (k.value === null) return '측정값 없음';
  if (k.contract.unit === '원/30일') return formatKRW(k.value);
  if (k.contract.unit === '원/kg') return `${k.value.toLocaleString('ko-KR')}원/kg`;
  return `${k.value.toLocaleString('ko-KR')}${k.contract.unit}`;
}

const CAT_LABEL = { COST: '비용 지표', REVENUE: '매출 지표', SCALE: '확장 지표', SUPPORT: '보조 지표' } as const;

export function EvidenceScreen() {
  const { ds, now, canRun, mode, actor, engineDs: eds } = useTenant();
  const seesLoss = seesQualityLoss(actor.role);
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const kpis = useMemo(() => moneyKpis(eds, now), [eds, now]);
  const [filter, setFilter] = useState<EvidenceStatus | 'ALL'>('ALL');
  const [lock, setLock] = useState<{ key: string; value: string; n: string; method: string } | null>(null);
  const events = [...ds.proofEvents].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  const sum = summarizeEvidence(events);
  const shown = filter === 'ALL' ? events : events.filter((e) => classifyEvidence({ source: e.source, cancelled: e.cancelled, verified: !!e.verifiedAt }) === filter);
  return (
    <div>
      <PageHeader title="실증·성과" badge={mode === 'DEMO' ? <DemoBadge label="시연 데이터 · 실측 아님" /> : undefined} desc="돈과 연결된 지표 3개의 측정 기준·현재 값과, 실제 업무 처리에서 자동으로 남은 증거 기록을 보여줍니다. 도입 전 기준값이 확정(잠금)되기 전에는 개선율을 표시하지 않습니다." />
      <ErrorBox error={error} onDismiss={clearError} />
      {mode === 'DEMO' && <div className="mb-5"><Notice tone="warning" title="이 화면의 값은 시연용 가상 데이터로 계산한 것입니다">실제 고객사의 성과가 아니며, 정책자금·인증 심사 자료로 사용할 수 없습니다. 실제 도입 시 12주 실증 계획에 따라 도입 전 기준값을 측정한 뒤 같은 공식으로 비교합니다.</Notice></div>}
      <ViewSplit
        storageKey="evidence"
        more="측정 기준·표본·실증 기록 전체 보기"
        summary={
          <section aria-labelledby="ev-simple" className="space-y-3">
            <h2 id="ev-simple" className="text-[1.2rem] font-bold">돈과 연결된 지표 3가지</h2>
            <ul className="grid gap-3 sm:grid-cols-3">
              {kpis.filter((k) => k.contract.category !== 'SUPPORT').map((k) => (
                <li key={k.contract.key} className="rounded-2xl border border-line bg-raised p-5">
                  <div className="text-[0.9rem] font-semibold text-ink-2">{k.contract.name}</div>
                  <div className="num mt-1 text-[1.6rem] font-bold">{fmt(k, seesLoss)}</div>
                  <div className="num text-[0.76rem] text-muted">기간 {k.periodLabel}{k.n ? ` · 표본 ${k.n}건` : ''}</div>
                  <div className="mt-1 text-[0.84rem] text-ink-2">{k.baseline.status === 'LOCKED' ? `도입 전 기준값 ${k.baseline.value}` : '도입 전 기준값 없음 → 개선율 표시 안 함'}{!k.sufficient && k.n > 0 ? ' · 표본 부족(참고값)' : ''}</div>
                </li>
              ))}
            </ul>
            <div className="rounded-2xl border border-line bg-raised p-5 text-[0.92rem]">
              <div className="font-semibold">다음 할 일</div>
              <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-ink-2">
                <li>도입 전 실제 기록으로 기준값을 측정해 확정(잠금)하기</li>
                <li>운영 데이터가 표본 수를 채울 때까지 같은 공식으로 기록</li>
                <li>실증 기록은 대표가 확인(검증)한 것만 성과로 사용</li>
              </ol>
              <p className="mt-2 text-[0.8rem] text-muted">기준값 잠금·실증 기록 확인은 아래 ‘측정 기준·표본·실증 기록 전체 보기’에서 합니다{mode === 'DEMO' ? '(시연 데이터는 성과로 잠글 수 없습니다)' : ''}.</p>
            </div>
          </section>
        }
      >
      <p className="mb-3 flex items-start gap-2 text-[0.84rem] text-ink-2" data-testid="kpi-rule"><Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden /><span><b className="text-ink">공통 규칙</b> · 도입 전 실측값을 기준값으로 확정해야 개선율을 계산합니다(확정 전·시연 데이터는 ‘표시 안 함’). 목표값은 임의로 정하지 않고 도입 기업과 합의 후 설정합니다.</span></p>
      <div className="grid gap-4 lg:grid-cols-3" data-testid="kpi-cards">
        {kpis.filter((k) => k.contract.category !== 'SUPPORT').map((k) => (
          <Card key={k.contract.key} className="flex flex-col p-5">
            <div className="flex items-center justify-between gap-2"><Badge tone="primary">{CAT_LABEL[k.contract.category]}</Badge>{k.dataNature === 'demo' && <DemoBadge />}</div>
            <div className="mt-2 text-[1rem] font-bold">{k.contract.name}</div>
            <div className="num mt-2 text-[1.7rem] font-bold">{fmt(k, seesLoss)}</div>
            <div className="text-[0.76rem] text-muted">{k.periodLabel} · 표본 {k.n}{k.contract.sampleUnit === '작업지시' ? '건' : '건'} (최소 {k.contract.minSample}) {!k.sufficient && k.n > 0 && <Badge tone="warning">참고값</Badge>}</div>
            {k.value === null && k.note.startsWith('배합을 보는') && <div className="text-[0.8rem] font-medium text-ink-2" data-testid="kpi-hidden">이 역할에서는 계산하지 않음 — {k.note}</div>}
            {/* the shared rule (baseline → improvement, no arbitrary target) is stated once above the cards */}
            <dl className="mt-3 grid grid-cols-2 gap-2 text-[0.78rem]" data-testid={`kpi-status-${k.contract.key}`}>
              <div className="rounded-xl bg-canvas px-3 py-2"><dt className="text-muted">도입 전 기준값</dt><dd className="num font-semibold text-ink">{k.baseline.status === 'LOCKED' ? `${k.baseline.value} · 표본 ${k.baseline.sampleSize}건` : '아직 없음'}</dd>{k.baseline.status === 'LOCKED' && k.baseline.lockedAt && <dd className="text-[0.7rem] text-muted">{toLocalDate(k.baseline.lockedAt)} 확정</dd>}</div>
              <div className="rounded-xl bg-canvas px-3 py-2"><dt className="text-muted">개선율</dt><dd className="num font-semibold text-ink">{k.improvementBp === null ? '표시 안 함' : `${(k.improvementBp / 100).toFixed(1)}%`}</dd></div>
            </dl>
            <details className="mt-3 text-[0.78rem] text-ink-2">
              <summary className="cursor-pointer font-medium text-primary">측정 기준 전체 보기</summary>
              <KeyValue items={[{ k: '계산식', v: k.contract.formula }, { k: '분자', v: k.contract.numerator }, { k: '분모', v: k.contract.denominator }, { k: '기간', v: k.contract.period }, { k: '비교 조건', v: k.contract.comparison }, { k: '데이터 출처', v: k.contract.source }, { k: '누락 처리', v: k.contract.missing }, { k: '교란 요인', v: k.contract.confounders }, { k: '책임자', v: k.contract.owner }]} />
              {k.note && <p className="mt-1">{k.note}</p>}
            </details>
            {canRun('settings.lockBaseline') && k.baseline.status !== 'LOCKED' && <Button className="mt-3" size="sm" variant="secondary" onClick={() => setLock({ key: k.contract.key, value: '', n: '', method: '' })}>도입 전 기준값 확정하기</Button>}
          </Card>
        ))}
      </div>
      <Section className="mt-6" title="보조 지표">
        <div className="grid gap-3 md:grid-cols-3">
          {kpis.filter((k) => k.contract.category === 'SUPPORT').map((k) => (
            <Card key={k.contract.key} className="p-4"><div className="text-[0.84rem] font-bold">{k.contract.name}</div><div className="num mt-1 text-[1.3rem] font-bold">{fmt(k, seesLoss)}</div><div className="text-[0.74rem] text-muted">표본 {k.n} · {k.contract.formula}</div></Card>
          ))}
        </div>
      </Section>
      <Section title="증거 기록" desc="실제 업무 처리(접수·견적·생산·출하 등)가 성공했을 때만 자동으로 남습니다. 출처에 따라 자동 분류되며, 출처 표시가 없는 기록은 실운영 증거로 인정하지 않습니다.">
        <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
          {(Object.keys(sum.byStatus) as EvidenceStatus[]).filter((s) => sum.byStatus[s] > 0 || s === 'LIVE_VERIFIED').map((s) => (
            <button key={s} type="button" aria-pressed={filter === s} onClick={() => setFilter(filter === s ? 'ALL' : s)} className={`press rounded-xl border p-3 text-left ${filter === s ? 'border-primary bg-primary/5' : 'border-line bg-raised'}`}>
              <div className="text-[0.76rem] text-muted">{EVIDENCE_LABEL[s]}</div>
              <div className="num text-[1.2rem] font-bold">{sum.byStatus[s]}</div>
            </button>
          ))}
        </div>
        <DataTable<ProofEvent>
          testId="proof-events"
          rows={shown}
          rowKey={(e) => e.id}
          search={(e) => `${PROOF_EVENT_LABEL[e.eventType] ?? e.eventType} ${e.result} ${e.why}`}
          columns={[
            { key: 't', header: '시각', primary: true, cell: (e) => formatDateTime(e.occurredAt), sort: (e) => e.occurredAt },
            { key: 'e', header: '업무', cell: (e) => PROOF_EVENT_LABEL[e.eventType] ?? e.eventType },
            { key: 'a', header: '처리자', cell: (e) => `${ROLE_LABEL[e.actorRole]} · ${ds.members[e.actorId]?.name ?? ''}` },
            { key: 'd', header: '판단·결과', cell: (e) => <span className="text-[0.8rem] text-ink-2">{[e.decision, e.result, e.humanApproval].filter(Boolean).join(' · ')}</span>, hideOnMobile: true },
            { key: 's', header: '분류', cell: (e) => <Badge tone={e.source === 'live' ? 'success' : 'warning'}>{EVIDENCE_LABEL[classifyEvidence({ source: e.source, cancelled: e.cancelled, verified: !!e.verifiedAt })]}</Badge> },
            { key: 'v', header: '', cell: (e) => (e.source === 'live' && !e.verifiedAt && canRun('evidence.verify') ? <Button size="sm" variant="ghost" loading={pending} onClick={() => run('evidence.verify', { proofEventId: e.id }).then((r) => r.ok && toast('대표 검증 완료로 기록했습니다.'))}>검증</Button> : null) },
          ]}
          empty={{ title: '아직 증거 기록이 없습니다', desc: '고객 요청·견적·생산·출하 같은 실제 업무를 처리하면 여기에 쌓입니다. (시드 데이터의 과거 이력은 증거 기록으로 만들지 않았습니다)' }}
        />
      </Section>
      <Modal open={!!lock} onClose={() => setLock(null)} title="도입 전 기준값 확정(잠금)" size="sm" footer={<><Button variant="secondary" onClick={() => setLock(null)}>취소</Button><Button loading={pending} disabled={!lock || lock.method.trim().length < 4 || !lock.value || !lock.n} onClick={async () => { if (!lock) return; const r = await run('settings.lockBaseline', { kpiKey: lock.key, value: Number(lock.value), sampleSize: Number(lock.n), method: lock.method }); if (r.ok) { setLock(null); toast('도입 전 기준값을 확정했습니다. 이후에는 바꿀 수 없습니다.'); } }}>확정</Button></>}>
        {lock && (
          <div className="space-y-3">
            <Notice tone="info" title="도입 전 실제 기록을 측정한 값만 입력하세요">시연 데이터나 추정치를 기준값으로 쓰면 개선율이 허위가 됩니다. 확정 후에는 변경할 수 없습니다.</Notice>
            <Field label="도입 전 기준값"><Input inputMode="decimal" value={lock.value} onChange={(e) => setLock({ ...lock, value: e.target.value })} /></Field>
            <Field label="표본 수"><Input inputMode="numeric" value={lock.n} onChange={(e) => setLock({ ...lock, n: e.target.value.replace(/[^0-9]/g, '') })} /></Field>
            <Field label="측정 방법·기간" required><Textarea value={lock.method} onChange={(e) => setLock({ ...lock, method: e.target.value })} placeholder="예: 2026-09~11 수기 견적대장 40건 측정" /></Field>
            <Field label="지표"><Select value={lock.key} disabled><option value={lock.key}>{kpis.find((k) => k.contract.key === lock.key)?.contract.name ?? lock.key}</option></Select></Field>
          </div>
        )}
      </Modal>
      </ViewSplit>
    </div>
  );
}
