'use client';

import { seesQualityLoss } from '@/domain/permissions';
import { ViewSplit } from '../../shell/ViewMode';
import { AiButton } from '../AiAssist';
import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowRight, Boxes, Factory, FlaskConical, Inbox, LineChart, ShieldCheck, Sparkles, TrendingDown, Wallet } from 'lucide-react';
import { useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, CardHeader, CountUp, DemoBadge, Kpi, Notice, PageHeader, Section } from '../../components/ui';
import { BarChart, HBar } from '../../charts/charts';
import { AxLink, DemoNote, Status, useAxHref, useNames } from '../common';
import { missionsForRole } from '@/domain/coach';
import { coachFor, planFor, reorderFor, unlessRecipeHidden } from '../../data/plan';
import { executableSteps } from '@/domain/engines/scheduling';
import type { Inspection, WorkOrder } from '@/domain/types';
import { agedStock, monthlyVolumes, stockPositions, averageDailyUsage } from '@/domain/engines/inventory';
import { costOfPoorQuality, defectPareto } from '@/domain/engines/quality';
import { customerInsights, monthlyRevenue } from '@/domain/engines/crm';
import { productProfitability } from '@/domain/engines/variance';
import { priceImpact } from '@/domain/engines/costing';
import { addDays, toLocalDate, diffDays, formatLocalDate } from '@/domain/calendar';
import { bpToPct, formatKRWCompact, formatKRW } from '@/domain/money';
import { startTour } from '../../guide/Tour';
import { ROLE_LABEL, redactMoneyText } from '@/domain/permissions';
import { useVisibleMenu } from '../../shell/AxShell';
import { useAiCallLog } from '../../data/useAiCallLog';
import { activeClaims } from '@/domain/claims';

export function Dashboard() {
  const { ds, now, profile, actor, can, member, mode, engineDs: eds } = useTenant();
  const seesLoss = seesQualityLoss(actor.role);
  const menu = useVisibleMenu();
  const href = useAxHref();
  const router = useRouter();
  const names = useNames();
  const isA = profile.type === 'materials_rnd';
  const today = toLocalDate(now);
  const openClaims = useMemo(() => activeClaims(ds), [ds]);
  const d = useMemo(() => {
    // B-23: in LIVE a role without recipes gets these from the server (planFor/reorderFor/coachFor)
    const { sched, risks } = planFor(eds, now);
    const reorderOrNull = reorderFor(eds, now);
    const reorder = reorderOrNull ?? [];
    const pos = stockPositions(eds, 'material');
    const excess = Object.values(eds.materials)
      .map((m) => {
        const use = averageDailyUsage(eds, m.id, now);
        const cover = use > 0 ? Math.floor(pos[m.id].available / use) : null;
        return { m, cover };
      })
      .filter((x) => x.cover !== null && x.cover > 60 && x.m.category !== 'packaging')
      .sort((a, b) => (b.cover ?? 0) - (a.cover ?? 0));
    const aged = agedStock(eds, now);
    const copq = costOfPoorQuality(eds, addDays(today, -29), today);
    const pareto = defectPareto(eds, addDays(today, -29), today);
    const cust = customerInsights(eds, now);
    const rev = monthlyRevenue(eds, now, 6);
    const prof = can('cost.read') ? productProfitability(eds) : [];
    const impact = can('cost.read') ? unlessRecipeHidden(eds, () => priceImpact(eds, {}, monthlyVolumes(eds, now))) : [];
    const recentChanges = Object.values(eds.priceChanges).filter((c) => diffDays(today, c.effectiveDate) <= 60).sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate));
    const missions = missionsForRole(coachFor(eds, now), actor.role, 3);
    const thisMonth = rev[rev.length - 1];
    const activeOrders = Object.values(eds.orders).filter((o) => ['placed', 'confirmed', 'in_production', 'ready_to_ship', 'partially_shipped', 'shipped'].includes(o.status));
    const waitingReq = Object.values(eds.requests).filter((r) => r.status === 'submitted').length;
    const pendingQuotes = Object.values(eds.quotes).filter((q) => q.status === 'pending_approval').length;
    const activeWo = Object.values(eds.workOrders).filter((w) => ['released', 'in_progress', 'qc_hold'].includes(w.status));
    const pendingIns = Object.values(eds.inspections).filter((i) => i.status === 'pending');
    // failed inspections still hold their work order until 재작업·폐기·특채 is decided
    const failedIns = Object.values(eds.inspections).filter((i) => i.status === 'failed');
    return { sched, risks, reorder, reorderHidden: reorderOrNull === null, excess, aged, copq, pareto, cust, rev, prof, impact, recentChanges, missions, thisMonth, activeOrders, waitingReq, pendingQuotes, activeWo, pendingIns, failedIns };
  }, [eds, now, today, can, actor.role]);

  const projects = Object.values(ds.projects);
  const expReview = Object.values(ds.experiments).filter((e) => e.status === 'result_entered');
  const critical = d.reorder.filter((r) => r.urgency === 'critical');
  // simple view: only numbers this role works on, and only modules this role can open
  const visible = new Set(menu.flatMap((g) => g.items.map((it) => it.key as string)));
  const role = actor.role;
  const tileDefs: { roles: string[]; module: string; label: string; value: string; note: string; to: string }[] = [
    { roles: ['production'], module: 'planning', label: '진행 중 작업지시', value: `${d.activeWo.length}건`, note: '현재 공정·실적 입력', to: 'planning?tab=workorders' },
    { roles: ['owner', 'manager', 'sales', 'production'], module: 'planning', label: '납기 위험 주문', value: `${d.risks.length}건`, note: d.risks[0] ? `${d.risks[0].orderCode} 최대 ${d.risks[0].lateDays}일 지연 예상` : '예상 지연 없음', to: 'planning' },
    { roles: ['owner', 'manager', 'purchasing'], module: 'inventory', label: '긴급 발주 필요 원재료', value: `${critical.length}종`, note: critical[0] ? `${critical[0].materialName} 먼저` : '부족 없음', to: 'inventory' },
    { roles: ['purchasing'], module: 'inventory', label: '발주 검토 원재료', value: `${d.reorder.length}종`, note: d.reorder.length ? '재발주점 이하 — 수량·공급사 확인' : '재발주 필요 없음', to: 'inventory' },
    { roles: ['owner', 'manager', 'researcher', 'quality'], module: 'rnd', label: '검토 기다리는 시험', value: `${expReview.length}건`, note: expReview.length ? '입력자와 다른 검토자 확인 필요' : '대기 없음', to: 'experiments' },
    { roles: ['researcher'], module: 'rnd', label: '진행 중 개발 과제', value: `${projects.filter((p) => !['transferred', 'dropped'].includes(p.status)).length}건`, note: '과제별 다음 시험 확인', to: 'rnd' },
    { roles: ['owner', 'manager', 'sales'], module: 'requests', label: '처리 기다리는 견적·요청', value: `${d.waitingReq + d.pendingQuotes}건`, note: `접수 대기 ${d.waitingReq} · 승인 대기 ${d.pendingQuotes}`, to: 'requests' },
    { roles: ['production', 'quality'], module: 'quality', label: '판정 기다리는 검사', value: `${d.pendingIns.length}건`, note: d.pendingIns.length ? '판정 전에는 포장·출하가 멈춥니다' : '대기 없음', to: 'quality' },
  ];
  // shop-floor roles: their own work list comes first, and no tile links to a screen the role cannot open
  const floor = role === 'production' || role === 'quality';
  const simpleTiles = tileDefs.filter((t) => t.roles.includes(role) && visible.has(t.module)).slice(0, 3);
  const showMoney = can('cost.read');
  const priority = d.cust.filter((c) => c.status !== 'active' && c.status !== 'new').slice(0, 4);

  return (
    <div>
      <PageHeader
        eyebrow={`${profile.companyName} · ${ROLE_LABEL[member.role]} ${member.name}`}
        title={isA ? 'R&D·생산 통합 대시보드' : ['owner', 'manager'].includes(actor.role) ? '대표 운영 대시보드' : `${ROLE_LABEL[actor.role]} 업무 대시보드`}
        badge={<DemoBadge />}
        desc={floor ? (role === 'quality' ? '판정 기다리는 검사와 품질 보류 작업을 먼저 보여줍니다. 숫자를 누르면 실제 목록으로 이동합니다.' : '오늘 진행할 작업지시와 품질 판정 대기·원재료 부족을 먼저 보여줍니다. 숫자를 누르면 실제 목록으로 이동합니다.') : isA ? '연구과제·배합 원가·생산 LOT·품질·고객 요청을 하나의 데이터로 봅니다. 숫자를 누르면 실제 목록으로 이동합니다.' : '오늘 처리할 일과 돈이 새는 곳(마진·원가·재고·불량·납기)을 한 화면에서 봅니다. 숫자를 누르면 실제 목록으로 이동합니다.'}
        actions={
          <>
            <AiButton spot="dashboard" request={{ spot: 'dashboard' }} />
            <Button variant="secondary" size="sm" onClick={startTour} data-testid="start-tour">4단계 화면 안내</Button>
            <Button size="sm" onClick={() => router.push(href('why'))} variant="subtle">왜 이 AX를 만들었나요?</Button>
          </>
        }
      />
      <AiBurstNotice />
      <ViewSplit
        storageKey={`dashboard:${profile.slug}`}
        more="전체 현황 보기 (지표·납기·원가·품질·고객)"
        summary={
          <div className="space-y-5">
            <section aria-labelledby="simple-today" data-tour="coach-card">
              <h2 id="simple-today" className="text-[1.25rem] font-bold">오늘 해야 할 일 {d.missions.length ? `${d.missions.length}가지` : ''}</h2>
              <ol className="mt-3 space-y-3">
                {d.missions.length === 0 && <li className="rounded-2xl border border-line bg-raised p-5 text-[0.95rem] text-ink-2">지금 이 역할로 먼저 처리할 일이 없습니다. 오늘 들어오는 요청·작업은 여기에 나타납니다.</li>}
                {d.missions.map((m, i) => (
                  <li key={m.key} className="flex flex-col gap-3 rounded-2xl border border-line bg-raised p-5 md:flex-row md:items-center">
                    <span className="num flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-g-ax text-[1rem] font-bold text-white">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[1.08rem] font-bold leading-snug">{m.title}</div>
                      <p className="mt-1 text-[0.9rem] text-ink-2">{showMoney ? m.reason : redactMoneyText(m.reason)}</p>
                    </div>
                    <Button onClick={() => router.push(href(m.route))} data-testid={`simple-mission-${i}`}>바로 처리 <ArrowRight className="h-4 w-4" /></Button>
                  </li>
                ))}
              </ol>
            </section>
            <section aria-label="핵심 숫자" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {simpleTiles.map((k) => (
                <button key={k.label} onClick={() => router.push(href(k.to))} className="hover-lift press rounded-2xl border border-ink/[0.14] bg-raised p-5 text-left" data-testid="simple-kpi">
                  <div className="text-[0.9rem] font-medium text-ink-2">{k.label}</div>
                  <div className="num mt-1 text-[2rem] font-bold leading-tight">{k.value}</div>
                  <div className="mt-1 text-[0.84rem] text-ink-2">{k.note}</div>
                </button>
              ))}
            </section>
          </div>
        }
      >

      {floor && <MyWork role={role} activeWo={d.activeWo} pendingIns={d.pendingIns} failedIns={d.failedIns} />}

      {/* Today */}
      <Card className="mb-6 overflow-hidden" data-tour="coach-card">
        <div className="flex flex-col gap-4 p-5 xl:flex-row xl:items-start">
          <div className="flex shrink-0 items-center gap-3 xl:w-56">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-g-ax/15"><Sparkles className="h-5 w-5 text-g-ax" /></span>
            <div>
              <div className="text-[1rem] font-bold">오늘의 AX</div>
              <div className="text-[0.76rem] text-muted">실제 업무 기록 기반 · 최대 3개</div>
            </div>
          </div>
          <ol className="dual-1col grid flex-1 gap-3 md:grid-cols-3">
            {d.missions.length === 0 && <li className="text-[0.86rem] text-muted">지금 이 역할로 우선 처리할 업무가 없습니다.</li>}
            {d.missions.map((m, i) => (
              <li key={m.key}>
                <button onClick={() => router.push(href(m.route))} className="hover-lift press h-full w-full rounded-xl border border-line bg-canvas/60 p-3.5 text-left" data-testid={`mission-${i}`}>
                  <div className="flex items-center gap-2 text-[0.72rem] font-bold text-g-ax">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-g-ax text-white">{i + 1}</span> {ROLE_LABEL[m.role]}
                  </div>
                  <div className="mt-1.5 text-[0.92rem] font-bold leading-snug">{m.title}</div>
                  <p className="mt-1 line-clamp-2 text-[0.78rem] text-ink-2">{m.reason}</p>
                  <div className="mt-2 text-[0.74rem] font-medium text-primary">기대효과: {m.expectedEffect}</div>
                </button>
              </li>
            ))}
          </ol>
        </div>
        <div className="flex items-center justify-between border-t border-line bg-canvas/50 px-5 py-2.5 text-[0.78rem]">
          <span className="text-muted">추천 → 채택 → 실제 업무 기록 → 결과까지 추적합니다.</span>
          <AxLink to="coach">전체 보기 <ArrowRight className="inline h-3.5 w-3.5" /></AxLink>
        </div>
      </Card>

      {/* KPIs */}
      <div className="mb-8 grid grid-cols-2 gap-3 md:grid-cols-3 min-[1700px]:grid-cols-6">
        {can('quotes.read') && (
          <Kpi label="이번 달 수주금액" value={<CountUp value={d.thisMonth.revenue} format={(v) => formatKRWCompact(v)} />} sub={`주문 ${d.thisMonth.orders}건 · 주문 기준`} icon={<Wallet className="h-4 w-4 text-g-growth" />} onClick={() => router.push(href('requests?tab=orders'))} testId="kpi-revenue" tone="primary" />
        )}
        <Kpi label="진행 중 주문" value={<CountUp value={d.activeOrders.length} />} sub={`작업지시 ${d.activeWo.length}건 진행`} icon={<Factory className="h-4 w-4 text-g-ops" />} onClick={() => router.push(href('planning'))} testId="kpi-active-orders" />
        <Kpi label="납기 위험" value={<CountUp value={d.risks.length} format={(v) => `${Math.round(v)}건`} />} sub={d.risks[0] ? `최대 ${d.risks[0].lateDays}일 지연 예상` : '예상 지연 없음'} tone={d.risks.length ? 'danger' : 'success'} icon={<AlertTriangle className="h-4 w-4 text-danger" />} onClick={() => router.push(href('planning'))} testId="kpi-late" />
        <Kpi label="원재료 부족" value={d.reorderHidden ? '—' : <CountUp value={critical.length} format={(v) => `${Math.round(v)}종`} />} sub={d.reorderHidden ? '자재 소요는 구매 담당 화면에서 계산' : `발주 검토 ${d.reorder.length}종`} tone={d.reorderHidden ? undefined : critical.length ? 'warning' : 'success'} icon={<Boxes className="h-4 w-4 text-warning" />} onClick={() => router.push(href('inventory'))} testId="kpi-shortage" />
        {seesLoss ? (
          <Kpi label="불량·재작업 손실(30일)" value={<CountUp value={d.copq.total} format={(v) => formatKRWCompact(v)} />} sub={d.pareto[0] ? `주원인: ${d.pareto[0].cause}` : '기록 없음'} icon={<TrendingDown className="h-4 w-4 text-danger" />} onClick={() => router.push(href('quality'))} testId="kpi-copq" />
        ) : (
          <Kpi label="품질검사 대기" value={<CountUp value={d.pendingIns.length} format={(v) => `${Math.round(v)}건`} />} sub="검사 후 출하 가능" icon={<ShieldCheck className="h-4 w-4 text-g-ax" />} onClick={() => router.push(href('quality'))} testId="kpi-inspections" />
        )}
        {isA ? (
          <Kpi label="검토 대기 실험" value={<CountUp value={expReview.length} format={(v) => `${Math.round(v)}건`} />} sub={`진행 과제 ${projects.filter((p) => ['intake', 'design', 'testing', 'approved'].includes(p.status)).length}건`} icon={<FlaskConical className="h-4 w-4 text-g-ax" />} onClick={() => router.push(href('experiments'))} testId="kpi-experiments" tone={expReview.length ? 'warning' : 'neutral'} />
        ) : visible.has('requests') ? (
          <Kpi label="견적 처리 대기" value={<CountUp value={d.waitingReq + d.pendingQuotes} format={(v) => `${Math.round(v)}건`} />} sub={`접수 대기 ${d.waitingReq} · 승인 대기 ${d.pendingQuotes}`} icon={<Inbox className="h-4 w-4 text-g-growth" />} onClick={() => router.push(href('requests'))} testId="kpi-quotes" tone={d.waitingReq ? 'warning' : 'neutral'} />
        ) : (
          <Kpi label="품질 보류 작업" value={<CountUp value={d.activeWo.filter((w) => w.status === 'qc_hold').length} format={(v) => `${Math.round(v)}건`} />} sub="판정 후 포장·출하로 넘어갑니다" icon={<ShieldCheck className="h-4 w-4 text-g-ax" />} onClick={() => router.push(href('quality'))} testId="kpi-qc-hold" />
        )}
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        {/* Late risks */}
        <Card className="xl:col-span-2">
          <CardHeader title="납기 위험 주문" sub="공정 부하·원재료 부족을 반영한 예상 출하일 기준" action={<AxLink to="planning">생산계획</AxLink>} icon={<AlertTriangle className="h-5 w-5 text-danger" />} />
          <div className="px-5 pb-5 pt-3">
            {d.risks.length === 0 ? (
              <p className="text-[0.86rem] text-muted">모든 진행 주문이 약속 납기 안에 출하될 것으로 계산됩니다.</p>
            ) : (
              <ul className="divide-y divide-line">
                {d.risks.slice(0, 5).map((r) => (
                  <li key={r.orderId} className="row-hover flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <AxLink to={`orders/${r.orderId}`} className="font-bold">{ds.orders[r.orderId]?.code}</AxLink> <span className="text-[0.84rem] text-ink-2">{names.customer(r.customerId)}</span>
                      <div className="text-[0.78rem] text-muted">{r.cause}</div>
                    </div>
                    <div className="num shrink-0 text-[0.84rem]">약속 {formatLocalDate(r.promisedDate)} → 예상 {r.projectedShip ? formatLocalDate(r.projectedShip) : '미정'} <Badge tone="danger">+{r.lateDays}일</Badge></div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>

        {/* Revenue trend */}
        {can('quotes.read') ? (
          <Card>
            <CardHeader title="월별 수주금액" sub={`최근 6개월 · 주문 기준${mode === 'DEMO' ? '(시연 데이터)' : ''}`} icon={<LineChart className="h-5 w-5 text-g-growth" />} />
            <div className="px-5 pb-5 pt-3">
              <BarChart ariaLabel="월별 수주금액" data={d.rev.slice(Math.max(0, d.rev.findIndex((r) => r.orders > 0))).map((r, i, arr) => ({ label: `${Number(r.month.slice(5))}월`, value: r.revenue, tone: i === arr.length - 1 ? 'accent' : 'primary' }))} format={(v) => `${(v / 1e8).toFixed(1)}억`} height={150} />
            </div>
          </Card>
        ) : (
          <Card>
            <CardHeader title="오늘 진행 중 작업" sub="현장 작업지시" icon={<Factory className="h-5 w-5 text-g-ops" />} />
            <ul className="divide-y divide-line px-5 pb-4 pt-2">
              {d.activeWo.slice(0, 6).map((w) => (
                <li key={w.id} className="flex items-center justify-between py-2 text-[0.86rem]">
                  <AxLink to={`work-orders/${w.id}`}>{w.code}</AxLink>
                  <span className="text-ink-2">{names.product(w.productId)}</span>
                  <Status machine="workOrder" status={w.status} />
                </li>
              ))}
            </ul>
          </Card>
        )}

        {/* Low margin & price impact — selling margins need margin.read (a researcher sees unit costs, not margins) */}
        {can('cost.read') && can('margin.read') && (
          <Card>
            <CardHeader title="이익률 낮은 제품" sub="실제 수주가 ÷ 수주 시점 원가 기준(아래 '정가 기준 마진'과 다를 수 있음)" action={<AxLink to="costs">원가·손익</AxLink>} />
            <div className="px-5 pb-5 pt-3">
              <HBar items={d.prof.slice(0, 4).map((p) => ({ label: names.product(p.productId), value: Math.max(0, p.marginBp ?? 0), tone: (p.marginBp ?? 0) < ds.settings.minMarginBp ? 'danger' : 'primary', right: bpToPct(p.marginBp) }))} max={5000} />
              <DemoNote>최소 마진 기준 {bpToPct(ds.settings.minMarginBp, 0)} 미만은 빨간색으로 표시합니다.</DemoNote>
            </div>
          </Card>
        )}
        {can('cost.read') && can('materialPrice.read') && (
          <Card>
            <CardHeader title="원재료 가격 상승 영향" sub="최근 60일 단가 변경 반영 · 월 영향액" />
            <div className="px-5 pb-5 pt-3">
              <ul className="mb-3 space-y-1 text-[0.82rem]">
                {d.recentChanges.slice(0, 3).map((c) => (
                  <li key={c.id} className="flex justify-between gap-2">
                    <span className="text-ink-2">{names.material(c.materialId)} <span className="text-muted">({formatLocalDate(c.effectiveDate)})</span></span>
                    <span className="num font-medium">{c.previousPrice.toLocaleString('ko-KR')} → {c.newPrice.toLocaleString('ko-KR')}원 <Badge tone={c.newPrice > c.previousPrice ? 'warning' : 'success'}>{c.newPrice > c.previousPrice ? '+' : ''}{(((c.newPrice - c.previousPrice) / c.previousPrice) * 100).toFixed(1)}%</Badge></span>
                  </li>
                ))}
              </ul>
              <div className="text-[0.76rem] text-muted">현재 단가 기준 제품별 월 원가 영향(최근 3개월 평균 출하량)</div>
              <ul className="mt-1 space-y-1 text-[0.82rem]">
                {d.impact === null && <li className="text-muted" data-testid="impact-hidden">제품별 원가 영향은 배합을 보는 역할(대표·관리자)의 화면에서 계산됩니다.</li>}
                {d.impact && (can('margin.read') ? d.impact.filter((r) => r.marginAfterBp !== null).sort((a, b) => (a.marginAfterBp ?? 0) - (b.marginAfterBp ?? 0)) : [...d.impact].sort((a, b) => b.unitCostAfter - a.unitCostAfter)).slice(0, 3).map((r) => (
                  <li key={r.productId} className="flex justify-between gap-2">
                    <span className="truncate">{r.productName}</span>
                    {can('margin.read') ? <span className="num">정가 기준 마진 {bpToPct(r.marginAfterBp)}</span> : <span className="num">단위원가 {formatKRW(r.unitCostAfter)}</span>}
                  </li>
                ))}
              </ul>
            </div>
          </Card>
        )}

        {/* Inventory */}
        <Card>
          <CardHeader title="재고 부족 · 과잉 · 장기재고" action={<AxLink to="inventory">원재료·재고</AxLink>} icon={<Boxes className="h-5 w-5 text-warning" />} />
          <div className="space-y-3 px-5 pb-5 pt-3 text-[0.84rem]">
            {critical.map((r) => (
              <div key={r.materialId} className="flex items-center justify-between gap-2 rounded-xl bg-danger/5 px-3 py-2">
                <span><b>{r.materialName}</b> <span className="text-muted">계획 수요 대비 부족</span></span>
                <Badge tone="danger">발주 필요</Badge>
              </div>
            ))}
            {d.excess.slice(0, 2).map((x) => (
              <div key={x.m.id} className="flex items-center justify-between gap-2 rounded-xl bg-warning/5 px-3 py-2">
                <span><b>{x.m.name}</b> <span className="text-muted">현재 사용량으로 {x.cover}일분</span></span>
                <Badge tone="warning">과잉재고</Badge>
              </div>
            ))}
            {d.aged.slice(0, 2).map((a) => (
              <div key={a.lotNo} className="flex items-center justify-between gap-2 rounded-xl bg-canvas px-3 py-2">
                <span><b>{a.name}</b> <span className="text-muted">LOT {a.lotNo} · {a.ageDays}일 경과</span></span>
                <Badge tone={a.reason === 'aged' ? 'neutral' : 'warning'}>{a.reason === 'expired' ? '유효기간 경과' : a.reason === 'expiring' ? `유효 ${a.expiresInDays}일 남음` : '장기재고'}</Badge>
              </div>
            ))}
            {d.reorderHidden && <p className="text-muted" data-testid="reorder-hidden">원재료 부족·발주 수량은 구매 담당 화면에서 계산됩니다(배합 비공개 역할).</p>}
            {!d.reorderHidden && !critical.length && !d.excess.length && !d.aged.length && <p className="text-muted">특이 재고가 없습니다.</p>}
          </div>
        </Card>

        {/* Quality */}
        <Card>
          <CardHeader title="불량 및 재작업" sub="최근 30일 공정 실적·품질검사" action={<AxLink to="quality">품질</AxLink>} icon={<ShieldCheck className="h-5 w-5 text-g-ax" />} />
          <div className="px-5 pb-5 pt-3">
            {seesLoss && <div className="num mb-2 text-[1.4rem] font-bold">{formatKRW(d.copq.total)}</div>}
            <HBar items={d.pareto.slice(0, 4).map((p) => ({ label: p.cause, value: p.qty, tone: 'warning', right: `${p.qty.toLocaleString('ko-KR')}개 · ${bpToPct(p.shareBp, 0)}` }))} />
            {d.pendingIns.length > 0 && <Notice tone="warning" title={`품질검사 대기 ${d.pendingIns.length}건`}>검사가 끝나야 출하할 수 있습니다.</Notice>}
            {openClaims.length > 0 && (
              <div className="mt-2" data-testid="dashboard-claims">
                <Notice tone="warning" title={`고객 클레임 ${openClaims.length}건 처리 중`} action={<AxLink to="quality?tab=claims" testId="dashboard-claims-open">보기</AxLink>}>
                  {openClaims.some((c) => c.lotHold) ? '출하 보류 중인 LOT이 있습니다. ' : ''}조사·반품·처리 결정을 품질 화면에서 진행합니다.
                </Notice>
              </div>
            )}
          </div>
        </Card>

        {/* Customers */}
        {can('quotes.read') && (
          <Card>
            <CardHeader title="우선관리 거래처" sub="주문 주기·미주문 기간 기반" action={<AxLink to="customers">거래처</AxLink>} />
            <ul className="divide-y divide-line px-5 pb-4 pt-2">
              {priority.length === 0 && <li className="py-2 text-[0.84rem] text-muted">특이 거래처가 없습니다.</li>}
              {priority.map((c) => (
                <li key={c.customerId} className="row-hover py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <AxLink to={`customers/${c.customerId}`} className="font-bold">{c.name}</AxLink>
                    <Badge tone={c.status === 'dormant' ? 'neutral' : c.status === 'overdue' ? 'danger' : 'warning'}>{c.status === 'dormant' ? '장기 미주문' : c.status === 'overdue' ? '주문 예상일 경과' : '재주문 시점'}</Badge>
                  </div>
                  <p className="text-[0.78rem] text-muted">{c.reasons[0]}</p>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {/* R&D pipeline (TYPE A) */}
        {isA && (
          <Card className="xl:col-span-2">
            <CardHeader title="신규 소재 사업화 진척" sub="개발 과제 단계별 현황 · 고객 요청과 연결" action={<AxLink to="rnd">연구개발 과제</AxLink>} icon={<FlaskConical className="h-5 w-5 text-g-ax" />} />
            <div className="grid grid-cols-2 gap-3 px-5 pb-5 pt-3 md:grid-cols-5">
              {(['intake', 'design', 'testing', 'approved', 'transferred'] as const).map((st) => (
                <div key={st} className="rounded-xl bg-canvas p-3">
                  <Status machine="project" status={st} />
                  <div className="num mt-1.5 text-[1.5rem] font-bold">{projects.filter((p) => p.status === st).length}</div>
                  <ul className="mt-1 space-y-0.5 text-[0.74rem] text-ink-2">
                    {projects.filter((p) => p.status === st).slice(0, 2).map((p) => <li key={p.id} className="truncate"><AxLink to={`rnd/${p.id}`}>{p.title}</AxLink></li>)}
                  </ul>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>
      <Section className="mt-8">
        <DemoNote>모든 수치는 시연용 가상 데이터로 계산한 값이며 실제 기업의 실적이 아닙니다. 계산 방식은 각 화면의 “계산 근거”에서 확인할 수 있습니다.</DemoNote>
      </Section>
      </ViewSplit>
    </div>
  );
}

/**
 * The shop-floor first block (v5.3): production sees its running work orders, quality the inspections
 * waiting for a decision — big rows, one tap to the screen where the work is recorded.
 */
function MyWork({ role, activeWo, pendingIns, failedIns }: { role: string; activeWo: WorkOrder[]; pendingIns: Inspection[]; failedIns: Inspection[] }) {
  const router = useRouter();
  const href = useAxHref();
  const names = useNames();
  const { ds } = useTenant();
  const quality = role === 'quality';
  const steps = executableSteps(ds);
  const rows = quality
    ? [
        ...failedIns.map((i) => ({ key: i.id, title: `${i.code} · ${names.product(ds.workOrders[i.workOrderId]?.productId)}`, note: `불합격 — 재작업·폐기·특채를 정해야 작업이 다시 움직입니다`, to: `quality?inspection=${i.id}`, cta: '불량 처리' })),
        ...pendingIns.map((i) => ({ key: i.id, title: `${i.code} · ${names.product(ds.workOrders[i.workOrderId]?.productId)}`, note: `LOT ${i.lotNo || '-'} · 판정 전에는 포장·출하가 멈춥니다`, to: `quality?inspection=${i.id}`, cta: '검사 열기' })),
      ].slice(0, 5)
    : [...activeWo].sort((a, b) => (a.status === 'qc_hold' ? 1 : 0) - (b.status === 'qc_hold' ? 1 : 0)).slice(0, 5).map((w) => ({ key: w.id, title: `${w.code} · ${names.product(w.productId)}`, note: w.status === 'qc_hold' ? '품질 판정 대기 — 품질 담당 처리 후 포장' : `${w.qty.toLocaleString('ko-KR')}개 · 지금 ${steps[w.currentStepIndex]?.name ?? '-'}`, to: `work-orders/${w.id}`, cta: w.status === 'qc_hold' ? '작업 보기' : '실적 입력' }));
  return (
    <section className="mb-6 rounded-2xl border border-line bg-raised p-5 shadow-card" aria-labelledby="my-work" data-testid="my-work">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 id="my-work" className="text-[1.1rem] font-bold">{quality ? `내 작업 · 판정 ${pendingIns.length}건${failedIns.length ? ` · 불량 처리 ${failedIns.length}건` : ''}` : `내 작업 · 진행 중 ${activeWo.length}건`}</h2>
        <AxLink to={quality ? 'quality' : 'planning?tab=workorders'} className="shrink-0 text-[0.84rem]">전체 목록</AxLink>
      </div>
      {rows.length === 0 ? (
        <p className="text-[0.9rem] text-ink-2">{quality ? '지금 판정하거나 처리할 검사가 없습니다.' : '지금 진행 중인 작업지시가 없습니다.'}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.key}>
              {/* the whole row is one big target (gloves, tablets); the action is named on the right */}
              <button type="button" onClick={() => router.push(href(r.to))} className="press flex min-h-[56px] w-full items-center gap-3 rounded-xl bg-canvas p-3.5 text-left hover:bg-soft" data-testid="my-work-open">
                <span className="min-w-0 flex-1">
                  <span className="num line-clamp-2 block text-[1rem] font-bold leading-snug">{r.title}</span>
                  <span className="block text-[0.84rem] text-ink-2">{r.note}</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-primary px-3 py-2 text-[0.84rem] font-bold text-on-primary">{r.cta}<ArrowRight className="h-4 w-4" aria-hidden /></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * (red team round 6) The quote-probing warning was only in Settings → 감사 이력; the owner/manager now sees it on
 * the dashboard (both views, PC and phone) with a link to the log. Same rule and data as the log.
 */
function AiBurstNotice() {
  const { can } = useTenant();
  const allowed = can('audit.read');
  const log = useAiCallLog(allowed);
  if (!allowed || log.status !== 'ready' || log.bursts.length === 0) return null;
  const names = [...new Set(log.bursts.map((b) => b.memberName))];
  return (
    <div className="mb-4" data-testid="dashboard-ai-burst">
      <Notice tone="warning" title={`가격 계산을 짧은 시간에 많이 조회한 구성원 ${names.length}명`} action={<AxLink to="settings?tab=ai" testId="dashboard-ai-burst-open" className="text-[0.84rem] font-bold text-primary">조회 기록 보기</AxLink>}>
        {names.join(', ')} — 최근 {log.rule.lookbackHours}시간 안에 경고 기준을 넘었습니다. 업무상 필요한 조회였는지 확인하세요(자동 차단은 하지 않습니다).
      </Notice>
    </div>
  );
}
