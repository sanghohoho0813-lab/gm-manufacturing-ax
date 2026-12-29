'use client';

import { useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTenant } from '../../data/TenantProvider';
import { Badge, Card, CardHeader, Input, Notice, PageHeader, Section, Tabs } from '../../components/ui';
import { DataTable } from '../../components/table';
import { HBar } from '../../charts/charts';
import { AxLink, Explain, useAxHref, useNames } from '../common';
import { priceImpact } from '@/domain/engines/costing';
import { unlessRecipeHidden } from '../../data/plan';
import { monthlyVolumes } from '@/domain/engines/inventory';
import { orderVariance, productProfitability } from '@/domain/engines/variance';
import { customerInsights } from '@/domain/engines/crm';
import { bpToPct, formatKRW, formatKRWCompact } from '@/domain/money';
import { useFollowUrlTab } from '../../shell/hooks';

export function CostsScreen() {
  const { ds, now, can, mode, engineDs: eds } = useTenant();
  // LIVE roles without material prices: consumed lots arrive priced at 0 → no actual figures (B-23 re-review)
  const actualHidden = mode === 'LIVE' && !can('materialPrice.read');
  // revenue and margin need margin.read (researcher has cost.read only — unit costs yes, selling margins no)
  const seeMargin = can('margin.read');
  const names = useNames();
  const router = useRouter();
  const href = useAxHref();
  const sp = useSearchParams();
  type CostTab = 'profit' | 'sim' | 'variance' | 'customer';
  const fromUrl = sp.get('tab') as CostTab | null;
  // the tab is in the URL so a link (or Back) lands on the same tab, like the other list screens
  const [tab, setTabState] = useState<CostTab>(fromUrl && ['profit', 'sim', 'variance', 'customer'].includes(fromUrl) ? fromUrl : seeMargin ? 'profit' : 'sim');
  const setTab = (v: CostTab) => { setTabState(v); router.replace(href(`costs?tab=${v}`)); };
  useFollowUrlTab<CostTab>(fromUrl, ['profit', 'sim', 'variance', 'customer'], seeMargin ? 'profit' : 'sim', tab, setTabState);
  const [changes, setChanges] = useState<Record<string, string>>({});
  const vols = useMemo(() => monthlyVolumes(eds, now), [eds, now]);
  const parsed = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== '' && Number(v) > 0).map(([k, v]) => [k, Number(v)]));
  // B-23 review: LIVE roles without recipes cannot compute price impact (it needs material ratios) → null, and only
  // that tab/card says so; 제품별 수익성·주문별 차이·거래처 수익성 do not need recipes and keep working
  const impact = useMemo(() => unlessRecipeHidden(eds, () => priceImpact(eds, parsed, vols)), [eds, JSON.stringify(parsed), vols]); // eslint-disable-line react-hooks/exhaustive-deps
  const impactNow = useMemo(() => unlessRecipeHidden(eds, () => priceImpact(eds, {}, vols)), [eds, vols]);
  const prof = useMemo(() => productProfitability(eds), [eds]);
  const variances = useMemo(() => Object.values(eds.orders).filter((o) => ['delivered', 'closed', 'shipped', 'ready_to_ship'].includes(o.status)).map((o) => orderVariance(eds, o)).filter((v) => v.complete).sort((a, b) => Math.abs(b.variance ?? 0) - Math.abs(a.variance ?? 0)), [eds]);
  const cust = useMemo(() => customerInsights(eds, now).filter((c) => c.orders > 0), [eds, now]);
  const mats = Object.values(ds.materials).filter((m) => m.category !== 'packaging');
  const totalImpact = (impact ?? []).reduce((s, r) => s + r.monthlyImpact, 0);
  return (
    <div>
      <PageHeader title="원가·손익" desc="제품·주문·거래처별로 예상 이익과 실제 이익을 비교하고, 원재료 가격이 바뀌면 어느 제품 마진이 얼마나 줄어드는지 계산합니다." />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'profit', label: '제품별 수익성' }, { value: 'sim', label: '원재료 가격 영향 시뮬레이션' }, { value: 'variance', label: '주문별 예상 vs 실제', count: variances.length }, { value: 'customer', label: '거래처별 수익성' }]} />
      {tab === 'profit' && !seeMargin && <Notice tone="info" title="제품별 매출·마진은 대표·관리자·영업 권한에서 보입니다">원재료 단가가 바뀔 때의 단위원가 변화는 ‘원재료 가격 영향 시뮬레이션’에서 볼 수 있습니다.</Notice>}
      {tab === 'profit' && seeMargin && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="제품별 마진(수주 기준)" sub={`수주 시점 예상원가 기준 · 마진 낮은 순 · 최소 기준 ${bpToPct(ds.settings.minMarginBp)}`} />
            <div className="px-5 pb-5 pt-3" data-testid="profit-bars"><HBar items={[...prof].sort((a, b) => (a.marginBp ?? 0) - (b.marginBp ?? 0)).map((p) => { const low = p.marginBp !== null && p.marginBp < ds.settings.minMarginBp; return { label: names.product(p.productId), value: Math.max(0, p.marginBp ?? 0), tone: p.marginBp === null ? 'muted' : low ? 'danger' : 'primary', right: p.marginBp === null ? '계산 불가' : `${low ? '기준 미달 · ' : ''}${bpToPct(p.marginBp)} · 매출 ${formatKRWCompact(p.revenue)}` }; })} max={6000} /></div>
          </Card>
          <Card>
            <CardHeader title="현재 단가 기준 정가 마진" sub={`오늘 원재료 단가로 다시 계산 · 마진 낮은 순 · 최소 기준 ${bpToPct(ds.settings.minMarginBp)}`} />
            <div className="px-5 pb-5 pt-3">{impactNow === null ? <p className="text-[0.84rem] text-muted" data-testid="impact-hidden">현재 단가 기준 정가 마진은 배합을 보는 역할의 화면에서 계산됩니다. 왼쪽 수주 기준 마진은 그대로 볼 수 있습니다.</p> : <HBar items={[...impactNow].sort((a, b) => (a.marginAfterBp ?? 0) - (b.marginAfterBp ?? 0)).map((r) => { const low = r.marginAfterBp !== null && r.marginAfterBp < ds.settings.minMarginBp; return { label: r.productName, value: Math.max(0, r.marginAfterBp ?? 0), tone: r.marginAfterBp === null ? 'muted' : low ? 'danger' : 'primary', right: r.marginAfterBp === null ? `계산 불가 · 원가 ${formatKRW(r.unitCostAfter)}` : `${low ? '기준 미달 · ' : ''}${bpToPct(r.marginAfterBp)} · 원가 ${formatKRW(r.unitCostAfter)}` }; })} max={7000} />}</div>
          </Card>
        </div>
      )}
      {tab === 'sim' && (
        <div className="grid gap-5 xl:grid-cols-3">
          <Card className="p-5">
            <div className="mb-1 font-bold">원재료 단가 가정</div>
            <p className="mb-3 text-[0.78rem] text-muted">새 단가를 입력하면 즉시 다시 계산합니다(저장되지 않는 시뮬레이션).</p>
            <ul className="space-y-2">
              {mats.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-2">
                  <label htmlFor={`sim-${m.id}`} className="min-w-0 truncate text-[0.82rem]">{m.name}<span className="block text-[0.72rem] text-muted">현재 {m.price.toLocaleString('ko-KR')}원/{m.unit}</span></label>
                  <Input id={`sim-${m.id}`} className="h-10 w-28 num text-right text-[0.86rem]" inputMode="numeric" placeholder={String(m.price)} value={changes[m.id] ?? ''} onChange={(e) => setChanges((s) => ({ ...s, [m.id]: e.target.value.replace(/[^0-9]/g, '') }))} data-testid={`sim-${m.code}`} />
                </li>
              ))}
            </ul>
          </Card>
          <div className="space-y-4 xl:col-span-2">
            {impact === null ? (
              <div data-testid="sim-hidden"><Notice tone="info" title="원재료 가격 영향 시뮬레이션은 배합을 보는 역할의 화면에서 계산됩니다.">제품별 단위원가가 원재료 단가에 얼마나 반응하는지는 배합 비율에서 나오므로, 배합을 보지 않는 역할에는 계산해 보내지 않습니다. 제품별 수익성·주문별 차이·거래처 수익성은 이 화면에서 그대로 볼 수 있습니다.</Notice></div>
            ) : (
              <>
            <Notice tone={totalImpact > 0 ? 'warning' : 'info'} title={`월 원가 영향 합계 ${totalImpact >= 0 ? '+' : ''}${formatKRW(totalImpact)}`}>최근 3개월 평균 출하량 × 단위원가 변화. 실제 영향은 판매량에 따라 달라집니다.</Notice>
            <DataTable
              testId="impact-table"
              rows={impact}
              rowKey={(r) => r.productId}
              columns={[
                { key: 'p', header: '제품', primary: true, cell: (r) => r.productName },
                { key: 'b', header: '현재 원가', align: 'right', cell: (r) => formatKRW(r.unitCostBefore) },
                { key: 'a', header: '가정 원가', align: 'right', cell: (r) => formatKRW(r.unitCostAfter) },
                { key: 'd', header: '변화', align: 'right', sort: (r) => r.delta, cell: (r) => <span className={r.delta > 0 ? 'text-danger' : r.delta < 0 ? 'text-success' : ''}>{r.delta > 0 ? '+' : ''}{r.delta.toLocaleString('ko-KR')}원 ({bpToPct(r.deltaBp)})</span> },
                ...(seeMargin ? [{ key: 'm', header: '정가 마진', align: 'right' as const, cell: (r: NonNullable<typeof impact>[number]) => `${bpToPct(r.marginBeforeBp)} → ${bpToPct(r.marginAfterBp)}` }] : []),
                { key: 'mi', header: '월 영향', align: 'right', sort: (r) => r.monthlyImpact, cell: (r) => formatKRW(r.monthlyImpact) },
              ]}
            />
            <Explain method="ARITHMETIC" reasons={['제품 단위원가 = Σ(배합 비율 × 충진 중량 × 원재료 단가) + 포장재 + 가공비 + 셋업 배분 + 불량 여유', '제품별 표준 배치(최근 작업지시 평균 수량) 기준으로 계산']} />
              </>
            )}
          </div>
        </div>
      )}
      {tab === 'variance' && actualHidden && (
        <div data-testid="variance-hidden"><Notice tone="info" title="주문별 실제원가는 원재료 단가를 보는 역할의 화면에서 계산됩니다.">실제원가는 투입한 원료 LOT의 단가로 계산하는데, 이 역할에는 원재료 단가가 보내지지 않습니다. 예상원가·예상 마진은 각 주문 화면에서 볼 수 있습니다.</Notice></div>
      )}
      {tab === 'variance' && !actualHidden && (
        <Section desc="견적 승인 시점에 저장한 예상원가와, 실제 투입 원료 LOT 단가·공정 실적·재작업으로 계산한 실제원가를 비교합니다.">
          <DataTable
            testId="variance-table"
            rows={variances}
            rowKey={(v) => v.orderId}
            onRowClick={(v) => router.push(href(`orders/${v.orderId}`))}
            columns={[
              { key: 'o', header: '주문', primary: true, cell: (v) => v.orderCode },
              { key: 'c', header: '거래처', cell: (v) => names.customer(v.customerId) },
              { key: 'e', header: '예상원가', align: 'right', cell: (v) => formatKRW(v.expectedCost) },
              { key: 'a', header: '실제원가', align: 'right', cell: (v) => formatKRW(v.actualCost) },
              { key: 'v', header: '차이', align: 'right', sort: (v) => v.variance ?? 0, cell: (v) => <Badge tone={(v.variance ?? 0) > v.expectedCost * 0.02 ? 'danger' : (v.variance ?? 0) < -v.expectedCost * 0.02 ? 'success' : 'neutral'}>{(v.variance ?? 0) > 0 ? '+' : ''}{formatKRW(v.variance)}</Badge> },
              ...(seeMargin ? [{ key: 'm', header: '마진(예상→실제)', align: 'right' as const, cell: (v: (typeof variances)[number]) => `${bpToPct(v.expectedMarginBp)} → ${bpToPct(v.actualMarginBp)}` }] : []),
              { key: 'x', header: '주요 원인', cell: (v) => <span className="text-[0.8rem] text-ink-2">{v.explanation[1] ?? v.explanation[0]}</span>, hideOnMobile: true },
            ]}
            empty={{ title: '생산이 완료된 주문이 없습니다' }}
          />
        </Section>
      )}
      {tab === 'customer' && !seeMargin && <Notice tone="info" title="거래처별 매출·이익은 대표·관리자·영업 권한에서 보입니다">연구원 역할에는 판매 금액을 보여 주지 않습니다.</Notice>}
      {tab === 'customer' && seeMargin && (
        <DataTable
          rows={cust}
          rowKey={(c) => c.customerId}
          onRowClick={(c) => router.push(href(`customers/${c.customerId}`))}
          columns={[
            { key: 'n', header: '거래처', primary: true, cell: (c) => <AxLink to={`customers/${c.customerId}`}>{c.name}</AxLink> },
            { key: 'r', header: '누적 매출', align: 'right', sort: (c) => c.revenue, cell: (c) => formatKRWCompact(c.revenue) },
            { key: 'p', header: '예상 이익', align: 'right', sort: (c) => c.expectedMargin, cell: (c) => formatKRWCompact(c.expectedMargin) },
            { key: 'm', header: '마진율', align: 'right', sort: (c) => c.marginBp ?? 0, cell: (c) => bpToPct(c.marginBp) },
            { key: 'o', header: '주문 수', align: 'right', cell: (c) => c.orders },
          ]}
          initialSort={{ key: 'p', dir: 'desc' }}
        />
      )}
    </div>
  );
}
