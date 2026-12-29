'use client';

import { ViewSplit } from '../../shell/ViewMode';
import { AiButton } from '../AiAssist';
import { useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, Layers, Play } from 'lucide-react';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, CardHeader, cx, ErrorBox, Notice, PageHeader, Section, Tabs } from '../../components/ui';
import { DataTable } from '../../components/table';
import { useToast } from '../../components/overlay';
import { HBar } from '../../charts/charts';
import { AxLink, Explain, Status, useAxHref, useNames } from '../common';
import { rescheduleImpact, executableSteps, type StepLoad } from '@/domain/engines/scheduling';
import { planFor, unlessRecipeHidden } from '../../data/plan';
import { mergeSuggestions, unplannedOrderLines } from '@/domain/engines/batching';
import { formatKRW } from '@/domain/money';
import { formatLocalDate } from '@/domain/calendar';
import type { WorkOrder } from '@/domain/types';
import { useFollowUrlTab } from '../../shell/hooks';

/** The busiest single day of a step over the planning window (same numbers as the grid cells). */
function peakOf(l: StepLoad): { date: string; pct: number } | null {
  let best: { date: string; pct: number } | null = null;
  for (const x of l.days) {
    const pct = l.capacityPerDay ? Math.round((x.used / l.capacityPerDay) * 100) : 0;
    if (pct > 0 && (!best || pct > best.pct)) best = { date: formatLocalDate(x.date).slice(0, 5), pct };
  }
  return best;
}

export function PlanningScreen({ initialTab }: { initialTab?: 'plan' | 'workorders' }) {
  const { ds, now, canRun, can, engineDs: eds } = useTenant();
  const names = useNames();
  const router = useRouter();
  const href = useAxHref();
  const sp = useSearchParams();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const [tab, setTab] = useState<'plan' | 'workorders'>((sp.get('tab') as 'plan' | 'workorders') || initialTab || 'plan');
  useFollowUrlTab<'plan' | 'workorders'>(sp.get('tab'), ['plan', 'workorders'], initialTab || 'plan', tab, setTab);
  const [openReq, setOpenReq] = useState(0);
  const [showDone, setShowDone] = useState(false);
  const [sim, setSim] = useState<{ woId: string; priority: number } | null>(null);
  const d = useMemo(() => {
    // B-23: in LIVE a role without recipes gets the schedule from the server; merge economics need the recipe → null
    const { sched, risks } = planFor(eds, now);
    return { sched, risks, merges: unlessRecipeHidden(eds, () => mergeSuggestions(eds, now)), unplanned: unplannedOrderLines(eds) };
  }, [eds, now]);
  const impact = useMemo(() => (sim ? rescheduleImpact(eds, now, { [sim.woId]: { priority: sim.priority } }) : null), [eds, now, sim]);
  const steps = executableSteps(ds);
  const days = d.sched.loads[0]?.days ?? [];
  const wos = Object.values(ds.workOrders).filter((w) => w.status !== 'cancelled').sort((a, b) => (b.status === 'completed' ? -1 : 1) - (a.status === 'completed' ? -1 : 1) || b.createdAt.localeCompare(a.createdAt));

  async function createWo(productId: string, orderIds: string[], recommendationKey?: string) {
    const rec = recommendationKey ? Object.values(ds.recommendations).find((r) => r.key === recommendationKey) : undefined;
    const r = await run<{ workOrderId: string }>('workOrder.create', { productId, orderIds, recommendationId: rec?.id });
    if (r.ok) {
      toast(orderIds.length > 1 ? `주문 ${orderIds.length}건을 통합한 작업지시를 만들었습니다.` : '작업지시를 만들었습니다.');
      router.push(href(`work-orders/${r.result.workOrderId}`));
    }
  }

  return (
    <div>
      <PageHeader title="생산계획·작업" desc="공정별 하루 처리능력으로 작업지시를 순서대로 배정해 예상 출하일을 계산합니다(같은 입력 → 같은 결과). 원재료가 부족한 작업은 입고 예정일 이후로 자동 배치합니다." actions={<AiButton spot="planning" request={{ spot: 'planning' }} />} />
      <ErrorBox error={error} onDismiss={clearError} />
      <ViewSplit
        storageKey="planning"
        openWhen={tab === 'workorders' ? `wo${openReq}` : false}
        more={`전체 계획 보기 — 공정 부하·통합 생산·작업지시 ${wos.filter((w) => w.status !== 'completed').length}건`}
        summary={(() => {
          const busiest = d.sched.loads.find((l) => l.stepId === d.sched.bottleneckStepId);
          const active = wos.filter((w) => ['released', 'in_progress', 'qc_hold'].includes(w.status));
          return (
            <div className="space-y-4">
              <section aria-labelledby="plan-risk" className="rounded-2xl border border-line bg-raised p-5">
                <h2 id="plan-risk" className="text-[1.15rem] font-bold">{d.risks.length ? `늦어질 수 있는 주문 ${d.risks.length}건` : '모든 주문이 납기 안에 계산됩니다'}</h2>
                <ul className="mt-3 space-y-3">
                  {d.risks.slice(0, 3).map((r) => (
                    <li key={r.orderId} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <div className="min-w-0 flex-1">
                        <div className="text-[1rem] font-semibold">{r.orderCode} · {names.customer(r.customerId)}</div>
                        <div className="text-[0.86rem] text-ink-2">약속 {formatLocalDate(r.promisedDate)} → 예상 {r.projectedShip ? formatLocalDate(r.projectedShip) : '미정'}{r.lateDays ? ` (${r.lateDays}일 지연)` : ''} · {r.cause}</div>
                      </div>
                      <Button size="sm" variant="secondary" onClick={() => router.push(href(`orders/${r.orderId}`))}>주문 보기</Button>
                    </li>
                  ))}
                </ul>
              </section>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-line bg-raised p-5">
                  <div className="text-[0.9rem] text-ink-2">가장 바쁜 공정</div>
                  <div className="mt-1 text-[1.3rem] font-bold">{busiest ? `${busiest.name} 평균 ${Math.round(busiest.utilizationBp / 100)}%` : '—'}</div>
                  {busiest && peakOf(busiest) && <div className="num text-[0.84rem] text-ink-2">가장 붐비는 날 {peakOf(busiest)!.date} · {peakOf(busiest)!.pct}%</div>}
                  <div className="text-[0.84rem] text-ink-2">{busiest && busiest.utilizationBp >= 8000 ? '병목 — 이 공정이 납기를 결정합니다' : '여유 있음'}</div>
                </div>
                <button onClick={() => { setTab('workorders'); setOpenReq((n) => n + 1); router.replace(href('planning?tab=workorders'), { scroll: false }); }} className="hover-lift press rounded-2xl border border-line bg-raised p-5 text-left">
                  <div className="text-[0.9rem] text-ink-2">진행 중 작업지시</div>
                  <div className="num mt-1 text-[1.3rem] font-bold">{active.length}건</div>
                  <div className="text-[0.84rem] text-primary">작업지시 목록 열기</div>
                </button>
              </div>
            </div>
          );
        })()}
      >
      <Tabs value={tab} onChange={(v) => { setTab(v); router.replace(href(`planning?tab=${v}`), { scroll: false }); }} tabs={[{ value: 'plan', label: '생산계획' }, { value: 'workorders', label: '작업지시 목록', count: wos.filter((w) => w.status !== 'completed').length }]} />
      {tab === 'plan' ? (
        <>
          <div className="mb-6 grid gap-5 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="공정별 부하 (향후 10영업일)" sub="병목 공정을 기준으로 납기가 결정됩니다" icon={<Layers className="h-5 w-5 text-g-ops" />} />
              <div className="px-5 pb-5 pt-3">
                {/* the bar is the 10-day AVERAGE; the busiest single day is named next to it so it never contradicts the grid below */}
                <HBar items={d.sched.loads.map((l) => { const pk = peakOf(l); return { label: `${l.name}${d.sched.bottleneckStepId === l.stepId ? (l.utilizationBp >= 8000 ? ' · 병목' : ' · 가장 바쁨') : ''}`, value: l.utilizationBp / 100, tone: l.utilizationBp > 9000 ? 'danger' : l.utilizationBp > 7000 ? 'warning' : 'primary', right: `평균 ${Math.round(l.utilizationBp / 100)}%${pk ? ` · 최대 ${pk.pct}%(${pk.date})` : ''} · 일 ${l.capacityPerDay.toLocaleString('ko-KR')}${steps.find((s) => s.id === l.stepId)?.kind === 'inspection' ? 'LOT' : '개'}` }; })} max={100} />
                <div className="mt-4 relative overflow-x-auto">
                  <table className="w-full min-w-[560px] text-[0.74rem]">
                    <thead><tr><th className="py-1 text-left text-muted">공정</th>{days.map((x) => <th key={x.date} className="num py-1 text-center font-medium text-muted">{formatLocalDate(x.date).slice(0, 5)}</th>)}</tr></thead>
                    <tbody>
                      {d.sched.loads.map((l) => (
                        <tr key={l.stepId}>
                          <td className="whitespace-nowrap py-1 pr-2 text-ink-2">{l.name}</td>
                          {l.days.map((x) => {
                            const u = l.capacityPerDay ? x.used / l.capacityPerDay : 0;
                            const pct = Math.round(u * 100);
                            // the % is printed in the cell (no hover needed — phones have no mouse)
                            return <td key={x.date} className="p-0.5"><div className={`num flex h-6 items-center justify-center rounded text-[0.66rem] font-bold ${u > 0.95 ? 'bg-danger text-white' : u > 0.7 ? 'bg-warning/60 text-ink' : u > 0 ? 'bg-primary/40 text-ink' : 'bg-line/50 text-transparent'}`} title={`${pct}%`} aria-label={`${l.name} ${formatLocalDate(x.date).slice(0, 5)} 부하 ${pct}%`} data-testid="load-cell">{u > 0 ? pct : ''}</div></td>;
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-[0.72rem] text-muted" aria-label="부하 색상 범례">
                  <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-line/50" />없음</span>
                  <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-primary/40" />70% 이하</span>
                  <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-warning/60" />70~95%</span>
                  <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-danger/70" />95% 초과(과부하)</span>
                  <span>· 칸의 숫자 = 그날 처리능력 대비 부하(%)</span>
                </div>
              </div>
            </Card>
            <Card>
              <CardHeader title="납기 위험" icon={<AlertTriangle className="h-5 w-5 text-danger" />} />
              <ul className="divide-y divide-line px-5 pb-4 pt-2">
                {d.risks.length === 0 && <li className="py-2 text-[0.84rem] text-muted">예상 지연 주문이 없습니다.</li>}
                {d.risks.map((r) => (
                  <li key={r.orderId} className="py-2.5">
                    <div className="flex items-center justify-between gap-2"><AxLink to={`orders/${r.orderId}`} className="font-bold">{ds.orders[r.orderId]?.code}</AxLink><Badge tone="danger">+{r.lateDays}일</Badge></div>
                    <div className="text-[0.78rem] text-ink-2">{names.customer(r.customerId)} · 약속 {formatLocalDate(r.promisedDate)} → 예상 {r.projectedShip ? formatLocalDate(r.projectedShip) : '미정'}</div>
                    <div className="text-[0.76rem] text-muted">{r.cause}</div>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <Section title="작업지시가 필요한 확정 주문" desc="같은 제품 주문은 합쳐서 생산할 때의 경제성을 함께 계산합니다.">
            {Object.keys(d.unplanned).length === 0 ? <Notice tone="success" title="모든 확정 주문에 작업지시가 있습니다." /> : (
              <div className="grid gap-4 lg:grid-cols-2">
                {Object.entries(d.unplanned).map(([productId, lines]) => {
                  const merge = d.merges?.find((m) => m.productId === productId);
                  return (
                    <Card key={productId} className="p-5" data-testid={`unplanned-${productId}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold">{names.product(productId)}</div>
                          <div className="text-[0.78rem] text-muted">주문 {lines.length}건 · 합계 {lines.reduce((s, l) => s + l.qty, 0).toLocaleString('ko-KR')}개</div>
                        </div>
                        {merge?.recommended && <Badge tone="success">통합 생산 추천</Badge>}
                      </div>
                      <ul className="mt-3 space-y-1 text-[0.84rem]">
                        {lines.map((l) => (
                          <li key={l.orderId} className="flex items-center justify-between gap-2">
                            <span><AxLink to={`orders/${l.orderId}`}>{l.orderCode}</AxLink> {names.customer(l.customerId)}</span>
                            <span className="num text-ink-2">{l.qty.toLocaleString('ko-KR')}개 · 납기 {formatLocalDate(l.promisedDate)}</span>
                          </li>
                        ))}
                      </ul>
                      {!d.merges && can('cost.read') && <p className="mt-3 text-[0.78rem] text-muted" data-testid="merge-hidden">통합 생산 경제성은 배합을 보는 역할(대표·관리자·생산)의 화면에서 계산됩니다.</p>}
                      {merge && can('cost.read') && (
                        <div className="mt-3">
                          <Explain method="OPTIMIZATION" title="통합 생산 경제성" inputs={{ '셋업 절감': formatKRW(merge.setupSavings), '보관 비용': formatKRW(merge.holdingCost), '순 절감': formatKRW(merge.netBenefit), '단위원가(개별)': formatKRW(merge.unitCostSeparate), '단위원가(통합)': formatKRW(merge.unitCostMerged), '통합 시 출하': merge.mergedShipDate ?? '-' }} reasons={merge.reasons} defaultOpen={merge.recommended} />
                        </div>
                      )}
                      {canRun('workOrder.create') && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {lines.length > 1 && <Button size="sm" loading={pending} onClick={() => createWo(productId, lines.map((l) => l.orderId), `merge:${productId}:${lines.map((l) => l.orderId).sort().join(',')}`)} data-testid={`merge-${productId}`}>통합 작업지시 만들기</Button>}
                          {lines.map((l) => <Button key={l.orderId} size="sm" variant="secondary" loading={pending} onClick={() => createWo(productId, [l.orderId])}>{l.orderCode}만 생산</Button>)}
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            )}
          </Section>

          <Section title="생산 일정 · 변경 영향 분석" desc="우선순위를 바꿨을 때 어떤 주문의 출하일이 바뀌는지 미리 계산합니다(저장 전 시뮬레이션).">
            <div className="relative overflow-x-auto rounded-2xl border border-line bg-raised">
              <table className="w-full min-w-[720px] text-[0.84rem]">
                <thead className="bg-canvas/80 text-left text-[0.76rem] text-muted"><tr><th className="whitespace-nowrap px-4 py-2.5">작업지시(생산 순서)</th><th className="px-4">제품</th><th className="px-4 text-right">수량</th><th className="px-4">상태</th><th className="whitespace-nowrap px-4">예상 완료</th><th className="whitespace-nowrap px-4">예상 출하</th><th className="px-4">약속</th><th className="px-4"><span className="sr-only">시뮬레이션</span></th></tr></thead>
                <tbody>
                  {d.sched.workOrders.map((s) => {
                    const wo = ds.workOrders[s.workOrderId];
                    const im = impact?.find((x) => x.workOrderId === s.workOrderId);
                    return (
                      <tr key={s.workOrderId} className={cx('row-hover border-t border-line', s.lateDays > 0 && 'bg-danger/[0.04]')}>
                        <td className="whitespace-nowrap px-4 py-2.5"><AxLink to={`work-orders/${s.workOrderId}`}>{s.code}</AxLink>{s.blockedBy.length > 0 && <Badge tone="warning" className="ml-1.5">자재 대기</Badge>}</td>
                        <td className="px-4">{names.product(s.productId)}</td>
                        <td className="num px-4 text-right">{s.qty.toLocaleString('ko-KR')}</td>
                        <td className="px-4">{wo && <Status machine="workOrder" status={wo.status} />}</td>
                        <td className="num whitespace-nowrap px-4">{s.completion ?? '—'}</td>
                        <td className="num whitespace-nowrap px-4">{formatLocalDate(s.shipDate)}{im && im.deltaDays !== 0 && <Badge tone={im.deltaDays > 0 ? 'danger' : 'success'} className="ml-1">{im.deltaDays > 0 ? '+' : ''}{im.deltaDays}일</Badge>}</td>
                        <td className="num whitespace-nowrap px-4">{formatLocalDate(s.promisedDate)}{s.lateDays > 0 && <Badge tone="danger" className="ml-1">지연 {s.lateDays}일</Badge>}</td>
                        <td className="px-4 text-right">
                          {canRun('workOrder.reprioritize') && (
                            <div className="flex justify-end gap-1">
                              <Button size="sm" variant="ghost" className="whitespace-nowrap" onClick={() => setSim({ woId: s.workOrderId, priority: (wo?.priority ?? 0) + 100 })} title="저장하지 않고 다른 주문 영향만 계산합니다">앞당기면?</Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {sim && impact && (
              <div className="mt-3">
                <Notice
                  tone="info"
                  title={`${ds.workOrders[sim.woId]?.code} 최우선 생산 시 영향`}
                  action={
                    <div className="flex gap-2">
                      <Button size="sm" variant="secondary" onClick={() => setSim(null)}>취소</Button>
                      <Button size="sm" loading={pending} onClick={async () => { const r = await run('workOrder.reprioritize', { workOrderId: sim.woId, priority: sim.priority }); if (r.ok) { toast('생산 우선순위를 변경했습니다.'); setSim(null); } }} data-testid="apply-priority">이대로 적용</Button>
                    </div>
                  }
                >
                  {impact.filter((x) => x.deltaDays !== 0).map((x) => `${x.code}: ${x.shipBefore} → ${x.shipAfter} (${x.deltaDays > 0 ? '+' : ''}${x.deltaDays}일${x.lateAfter > x.lateBefore ? ', 새 지연 발생' : ''})`).join(' · ') || '다른 작업의 출하일 변화가 없습니다.'}
                </Notice>
              </div>
            )}
          </Section>
        </>
      ) : (
        <DataTable<WorkOrder>
          testId="wo-table"
          rows={showDone ? wos : wos.filter((w) => w.status !== 'completed')}
          rowKey={(w) => w.id}
          onRowClick={(w) => router.push(href(`work-orders/${w.id}`))}
          search={(w) => `${w.code} ${w.lotNo} ${names.product(w.productId)}`}
          columns={[
            { key: 'code', header: '작업지시', primary: true, cell: (w) => <span className="font-medium">{w.code}</span> },
            { key: 'product', header: '제품', cell: (w) => names.product(w.productId) },
            { key: 'qty', header: '수량', align: 'right', sort: (w) => w.qty, cell: (w) => w.qty.toLocaleString('ko-KR') },
            { key: 'lot', header: 'LOT', cell: (w) => w.lotNo || '—' },
            { key: 'step', header: '현재 공정', cell: (w) => (w.status === 'completed' ? '완료' : steps[w.currentStepIndex]?.name ?? '—') },
            { key: 'status', header: '상태', cell: (w) => <Status machine="workOrder" status={w.status} /> },
            { key: 'start', header: '착수', sort: (w) => w.plannedStart, cell: (w) => w.plannedStart },
          ]}
          toolbar={
            <span className="flex flex-wrap items-center gap-3 text-[0.78rem] text-muted">
              <span><Play className="mr-1 inline h-3.5 w-3.5" />작업지시를 눌러 공정 실적을 입력합니다(모바일 현장 입력 지원)</span>
              {/* completed work orders are history — shown on request so the open work stays on one screen */}
              <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} data-testid="wo-show-done" /> 완료된 작업 포함({wos.filter((w) => w.status === 'completed').length}건)</label>
            </span>
          }
        />
      )}
      <p className="mt-6 text-[0.74rem] text-muted">계획 기준일 {d.sched.today} · 근무일 월~금 · 출하 리드 {ds.settings.shippingLeadDays}영업일</p>
      </ViewSplit>
    </div>
  );
}
