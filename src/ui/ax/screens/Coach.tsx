'use client';

import { ViewSplit } from '../../shell/ViewMode';
import { AiButton } from '../AiAssist';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowRight, CheckCircle2, Clock, HelpCircle, Minus, RefreshCw, Sparkles } from 'lucide-react';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, ErrorBox, Field, Notice, PageHeader, Section, Segmented, Textarea } from '../../components/ui';
import { Modal, useToast } from '../../components/overlay';
import { coachFor } from '../../data/plan';
import { coachReview, inRoleScope, missionsForRole, progressOf } from '@/domain/coach';
import { EFFECT_VERDICT_LABEL, adoptedRecommendations, recommendationEffect, type EffectVerdict } from '@/domain/coachEffect';
import { ROLE_LABEL } from '@/domain/permissions';
import { Explain, Status, useAxHref } from '../common';
import type { Recommendation } from '@/domain/types';
import { formatDateTime } from '@/domain/calendar';

const METHOD = { RULE: 'RULE', OPTIMIZATION: 'OPTIMIZATION', STATISTICAL: 'STATISTICAL' } as const;

export function CoachScreen() {
  const { ds, now, actor, canRun, mode, engineDs: eds } = useTenant();
  const href = useAxHref();
  const router = useRouter();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [dismiss, setDismiss] = useState<Recommendation | null>(null);
  const [reason, setReason] = useState('');
  const candidates = useMemo(() => coachFor(eds, now), [eds, now]); // B-23: from the server for LIVE roles without recipes
  const mine = useMemo(() => missionsForRole(candidates, actor.role, 3), [candidates, actor.role]);
  const recs = useMemo(() => Object.values(ds.recommendations).sort((a, b) => b.exposedAt.localeCompare(a.exposedAt)), [ds.recommendations]);
  const byKey = useMemo(() => new Map(recs.map((r) => [r.key, r])), [recs]);
  const autoRefreshed = useRef(false);
  // persist today's candidates once per visit so exposure → adoption → execution can be tracked
  useEffect(() => {
    if (autoRefreshed.current || !canRun('recommendation.refresh')) return;
    const missing = candidates.some((c) => !byKey.has(c.key));
    const progressable = recs.some((r) => (r.status === 'adopted' || r.status === 'executed') && (progressOf(eds, r).executed || progressOf(eds, r).resultReady));
    if (missing || progressable) {
      autoRefreshed.current = true;
      void run('recommendation.refresh', { at: now.slice(0, 16) });
    }
  }, [candidates, byKey, recs, eds, run, now, canRun]);
  const review7 = coachReview(eds, now, 7);
  const review14 = coachReview(eds, now, 14);
  const list = scope === 'mine' ? mine : candidates;

  async function adopt(r: Recommendation) {
    const res = await run<{ actionRef: { type: string; id: string } | null }>('recommendation.adopt', { recommendationId: r.id }, { expectedVersions: { [r.id]: r.version } });
    if (res.ok) {
      toast('추천을 채택했습니다. 실제 업무 기록이 생기면 실행으로 확인됩니다.');
      if (res.result.actionRef?.type === 'purchaseOrder') router.push(href('inventory?tab=purchase'));
      else router.push(href(r.route));
    }
  }

  return (
    <div>
      <PageHeader
        title="오늘의 AX"
        desc="실제 업무 기록을 보고 오늘 해야 할 핵심 업무를 최대 3개까지 추천합니다. 버튼만 눌러서는 완료되지 않고, 발주·입고·검사·출하 같은 실제 기록이 생겨야 ‘실행됨’으로 바뀝니다."
        actions={
          <>
          <AiButton spot="coach" request={{ spot: 'coach' }} />
          <Button variant="secondary" size="sm" icon={<RefreshCw className="h-4 w-4" />} loading={pending} onClick={() => run('recommendation.refresh', { at: new Date().toISOString().slice(0, 19) }).then((r) => r.ok && toast(`추천 갱신: 신규 ${(r.result as { created: number }).created}건 · 진행 확인 ${(r.result as { advanced: number }).advanced}건`))} data-testid="coach-refresh">
            지금 다시 계산
          </Button>
          </>
        }
      />
      <ErrorBox error={error} onDismiss={clearError} />
      <ViewSplit
        storageKey="coach"
        more={`다른 추천 보기 · 채택/보류/무시 관리 (${list.length}개)`}
        summary={
          list[0] ? (
            <section className="rounded-2xl border border-line bg-raised p-6" aria-labelledby="coach-top1">
              <div className="text-[0.86rem] font-semibold text-g-ax">가장 먼저 할 일 · {ROLE_LABEL[list[0].role]}</div>
              <h2 id="coach-top1" className="mt-1 text-[1.35rem] font-bold leading-snug">{list[0].title}</h2>
              <p className="mt-2 text-[0.95rem] text-ink-2">{list[0].reason}</p>
              <details className="mt-3 text-[0.88rem] text-ink-2">
                <summary className="cursor-pointer font-medium text-primary">왜 추천했나요?</summary>
                <p className="mt-1">기대 효과(가정): {list[0].expectedEffect}</p>
                <p>계산 방식: {list[0].method === 'RULE' ? '규칙 기반' : list[0].method === 'OPTIMIZATION' ? '일정·부하 계산' : '통계'} · 입력: {Object.entries(list[0].inputs).slice(0, 3).map(([k, v]) => `${k} ${v}`).join(', ')}</p>
              </details>
              <div className="mt-4 flex flex-wrap gap-2">
                {(() => {
                  // adoption is recorded in simple view too, so exposure → adoption tracking stays complete
                  const rec = byKey.get(list[0].key);
                  return rec && (rec.status === 'exposed' || rec.status === 'deferred') && canRun('recommendation.adopt') ? (
                    <>
                      <Button onClick={() => adopt(rec)} data-testid="simple-coach-adopt">채택하고 처리하기</Button>
                      <Button variant="secondary" onClick={() => run('recommendation.defer', { recommendationId: rec.id })}>보류</Button>
                      <Button variant="ghost" onClick={() => { setDismiss(rec); setReason(''); }}>무시(사유)</Button>
                    </>
                  ) : (
                    <>
                      <Button onClick={() => router.push(href(list[0].route))} data-testid="simple-coach-go">바로 처리</Button>
                      {list[0].role !== actor.role && <span className="self-center text-[0.8rem] text-muted">담당: {ROLE_LABEL[list[0].role]} — 채택·보류 기록은 담당 역할이 합니다</span>}
                    </>
                  );
                })()}
              </div>
            </section>
          ) : (
            <Notice tone="success" title="지금 이 역할로 우선 처리할 업무가 없습니다." />
          )
        }
      >
      <div className="mb-4 flex items-center justify-between">
        <Segmented value={scope} onChange={setScope} options={[{ value: 'mine', label: `내 역할(${ROLE_LABEL[actor.role]}) 3개` }, { value: 'all', label: mode === 'LIVE' && eds.meta.derived ? `내 역할 후보 전체 ${candidates.length}개` : `전체 후보 ${candidates.length}개` }]} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3" data-testid="coach-missions">
        {list.length === 0 && <Notice tone="success" title="지금 이 역할로 우선 처리할 업무가 없습니다." />}
        {list.map((c, i) => {
          const rec = byKey.get(c.key);
          return (
            <Card key={c.key} className="flex flex-col p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[0.76rem] font-bold text-g-ax"><Sparkles className="h-4 w-4" /> {scope === 'mine' ? `오늘 ${i + 1}순위` : `우선순위 ${c.priority}`}</span>
                {rec ? <Status machine="recommendation" status={rec.status} /> : <Badge>계산됨</Badge>}
              </div>
              <h3 className="mt-2 text-[1.05rem] font-bold leading-snug">{c.title}</h3>
              <p className="mt-1 text-[0.84rem] text-ink-2">{c.reason}</p>
              <div className="mt-2 rounded-xl bg-g-ax/10 px-3 py-2 text-[0.8rem] text-ink"><b>기대효과</b> {c.expectedEffect}</div>
              <div className="mt-2 text-[0.76rem] text-muted">담당 역할: {ROLE_LABEL[c.role]}</div>
              <div className="mt-3">
                <Explain method={METHOD[c.method]} inputs={c.inputs as Record<string, string | number>} reasons={['추천 → 사용 데이터 → 핵심 근거 → 다음 행동 순서로 판단합니다.', '사람이 채택해야 실행되며, 중요한 금전·생산 결정은 자동 실행하지 않습니다.']} />
              </div>
              {/* one decision row (채택 · 보류 · 무시 never wrap apart), then the plain "go there" link */}
              <div className="mt-auto space-y-2 pt-4">
                {rec && (rec.status === 'exposed' || rec.status === 'deferred') && canRun('recommendation.adopt') && (
                  <div className="flex gap-2">
                    <Button size="sm" className="flex-1" onClick={() => adopt(rec)} data-testid={`adopt-${c.type}`}>채택</Button>
                    <Button size="sm" variant="secondary" className="shrink-0" onClick={() => run('recommendation.defer', { recommendationId: rec.id })}>보류</Button>
                    <Button size="sm" variant="ghost" className="shrink-0" onClick={() => { setDismiss(rec); setReason(''); }}>무시</Button>
                  </div>
                )}
                <Button size="sm" variant="ghost" className="w-full justify-center" onClick={() => router.push(href(c.route))}>바로 이동 <ArrowRight className="h-4 w-4" /></Button>
              </div>
              {rec && (rec.status === 'adopted' || rec.status === 'executed' || rec.status === 'result_recorded') && (
                <p className="mt-2 flex items-start gap-1.5 text-[0.76rem] text-ink-2"><Clock className="mt-0.5 h-3.5 w-3.5" /> {progressOf(eds, rec).evidence}</p>
              )}
            </Card>
          );
        })}
      </div>

      <Section className="mt-8" title="추천 실행 추적" desc="노출 → 채택 → 실제 실행 → 결과 확인을 같은 추천 ID로 연결합니다.">
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          {/* identical windows say the same thing once */}
          {(JSON.stringify({ ...review7, windowDays: 0 }) === JSON.stringify({ ...review14, windowDays: 0 }) ? [review14] : [review7, review14]).map((r) => (
            <Card key={r.windowDays} className="col-span-2 p-4">
              <div className="text-[0.82rem] font-bold">최근 {r.windowDays}일{r.windowDays === 14 && JSON.stringify({ ...review7, windowDays: 0 }) === JSON.stringify({ ...review14, windowDays: 0 }) ? ' (최근 7일도 같음)' : ''}</div>
              <div className="mt-2 grid grid-cols-5 gap-2 text-center">
                {[
                  ['노출', r.exposed],
                  ['채택', r.adopted],
                  ['실행', r.executed],
                  ['결과', r.results],
                  ['무시', r.dismissed],
                ].map(([k, v]) => (
                  <div key={k as string} className="rounded-lg bg-canvas py-2">
                    <div className="num text-[1.2rem] font-bold">{v}</div>
                    <div className="text-[0.7rem] text-muted">{k}</div>
                  </div>
                ))}
              </div>
              {r.openReasons.length > 0 && <ul className="mt-2 list-disc pl-5 text-[0.74rem] text-muted">{r.openReasons.map((x) => <li key={x}>{x}</li>)}</ul>}
            </Card>
          ))}
        </div>
        <div className="overflow-hidden rounded-2xl border border-line bg-raised">
          <ul className="divide-y divide-line">
            {recs.length === 0 && <li className="p-4 text-[0.84rem] text-muted">아직 기록된 추천이 없습니다.</li>}
            {recs.slice(0, 20).map((r) => (
              <li key={r.id} className="row-hover flex flex-col gap-1 px-4 py-3 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <div className="text-[0.88rem] font-medium">{r.title}</div>
                  <div className="text-[0.74rem] text-muted">노출 {formatDateTime(r.exposedAt)} {r.adoptedAt && `· 채택 ${formatDateTime(r.adoptedAt)}`} {r.executedAt && `· 실행 확인 ${formatDateTime(r.executedAt)}`} {r.resultNote && `· ${r.resultNote}`}</div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {r.status === 'result_recorded' && <CheckCircle2 className="h-4 w-4 text-success" />}
                  <Status machine="recommendation" status={r.status} />
                </div>
              </li>
            ))}
          </ul>
        </div>
      </Section>

      <Section className="mt-8" title="채택 후 효과 확인" desc="채택한 추천이 다루던 지표를 채택 전 N일과 채택 후 N일로 비교합니다. 비교일 뿐 추천 때문이라고 단정하지 않습니다(주문량·인원·계절 등 다른 요인 가능).">
        <EffectList />
      </Section>

      <Modal
        open={!!dismiss}
        onClose={() => setDismiss(null)}
        title="추천 무시 사유"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDismiss(null)}>취소</Button>
            <Button
              disabled={reason.trim().length < 2}
              onClick={async () => {
                if (!dismiss) return;
                const r = await run('recommendation.dismiss', { recommendationId: dismiss.id, reason });
                if (r.ok) {
                  setDismiss(null);
                  toast('사유와 함께 기록했습니다.');
                }
              }}
            >
              기록
            </Button>
          </>
        }
      >
        <Field label="왜 이 추천을 따르지 않나요?" hint="사유는 추천 품질 개선과 실증 평가에 사용됩니다." required>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="예: 다음 주 대량 입고 예정" />
        </Field>
      </Modal>
      </ViewSplit>
    </div>
  );
}

const EFFECT_ICON: Record<EffectVerdict, typeof CheckCircle2> = { improved: CheckCircle2, worsened: AlertTriangle, same: Minus, waiting: Clock, insufficient: HelpCircle, no_metric: HelpCircle };
const EFFECT_TONE: Record<EffectVerdict, 'success' | 'danger' | 'neutral' | 'info'> = { improved: 'success', worsened: 'danger', same: 'neutral', waiting: 'info', insufficient: 'neutral', no_metric: 'neutral' };

/** B-06: before/after of each adopted recommendation at 7 and 14 days (fixed rules; demo data is labelled). */
function EffectList() {
  const { now, mode, actor, engineDs: eds } = useTenant();
  // 3rd red team P2: the same role scope as today's missions
  const list = useMemo(() => adoptedRecommendations(eds, now).filter((r) => inRoleScope(r.role, actor.role)).slice(0, 12), [eds, now, actor.role]);
  if (!list.length) return <Card className="p-4 text-[0.84rem] text-muted" data-testid="effect-empty">최근 60일 안에 채택한 추천이 없습니다.</Card>;
  return (
    <div className="space-y-2" data-testid="effect-list">
      {mode === 'DEMO' && <p className="text-[0.76rem] text-muted" data-testid="effect-demo-note">시연용 가상 데이터로 계산한 비교입니다 — 실제 성과가 아닙니다.</p>}
      {list.map((r) => {
        const e7 = recommendationEffect(eds, r, now, 7);
        const e14 = recommendationEffect(eds, r, now, 14);
        // an outcome (on-time shipment, quote answer) is one result, shown once — not as two time windows
        const shown = e14.days === 0 ? [e14] : [e7, e14].filter((e, i) => i === 1 || e.verdict !== 'no_metric');
        return (
          <Card key={r.id} className="p-4" data-testid={`effect-${r.type}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="min-w-0 text-[0.9rem] font-medium">{r.title}</div>
              <div className="text-[0.74rem] text-muted">채택 {formatDateTime(r.adoptedAt)}</div>
            </div>
            <div className="mt-1 text-[0.8rem] text-ink-2">{e14.metric}{e14.betterWhen === 'lower' ? ' · 낮을수록 좋음' : e14.betterWhen === 'higher' ? ' · 많을수록 좋음' : ''}</div>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {shown.map((e) => {
                const Icon = EFFECT_ICON[e.verdict];
                return (
                  <div key={e.days} className="rounded-xl border border-line bg-canvas p-3 text-[0.8rem]" data-testid={`effect-${r.type}-${e.days}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{e.verdict === 'no_metric' ? '측정' : e.days === 0 ? '결과' : `전후 ${e.days}일`}</span>
                      <Badge tone={EFFECT_TONE[e.verdict]} icon={<Icon className="h-3.5 w-3.5" aria-hidden />}>{EFFECT_VERDICT_LABEL[e.verdict]}</Badge>
                    </div>
                    {(e.before || e.after) && <div className="num mt-1">{e.before ?? '—'} → {e.after ?? '—'}</div>}
                    {e.note && <div className="mt-0.5 text-[0.74rem] text-muted">{e.note}</div>}
                  </div>
                );
              })}
            </div>
          </Card>
        );
      })}
    </div>
  );
}
