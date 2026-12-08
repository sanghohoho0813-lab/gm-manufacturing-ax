'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useTenant } from '../../data/TenantProvider';
import { Badge, Card, CardHeader, KeyValue, Notice, PageHeader } from '../../components/ui';
import { DataTable } from '../../components/table';
import { AxLink, Explain, Status, useAxHref, useNames } from '../common';
import { customerInsights, type CustomerInsight } from '@/domain/engines/crm';
import { bpToPct, formatKRWCompact, formatKRW } from '@/domain/money';
import { formatDateTime, formatLocalDate, toLocalDate } from '@/domain/calendar';

const STATUS_LABEL: Record<CustomerInsight['status'], { label: string; tone: 'neutral' | 'warning' | 'danger' | 'success' | 'info' }> = {
  due_soon: { label: '재주문 시점', tone: 'warning' },
  overdue: { label: '예상일 경과', tone: 'danger' },
  dormant: { label: '장기 미주문', tone: 'neutral' },
  active: { label: '정상 거래', tone: 'success' },
  new: { label: '신규(주문 없음)', tone: 'info' },
};

/** Same-year dates as "MM.DD (요일)"; other years keep the year so an old last order is never read as this year's. */
function dateNear(date: string, now: string): string {
  return date.slice(0, 4) === now.slice(0, 4) ? formatLocalDate(date) : date.replace(/-/g, '.');
}

export function CustomersScreen() {
  const { now, can, engineDs: eds } = useTenant();
  const router = useRouter();
  const href = useAxHref();
  const rows = useMemo(() => customerInsights(eds, now), [eds, now]);
  return (
    <div>
      <PageHeader title="거래처" desc="주문 이력으로 거래처별 평균 주문 주기를 계산해 다음 주문 예상일, 장기 미주문, 견적 수주율, 수익성, 추가 판매 기회를 보여줍니다." />
      <DataTable<CustomerInsight>
        testId="customers-table"
        rows={rows}
        rowKey={(c) => c.customerId}
        onRowClick={(c) => router.push(href(`customers/${c.customerId}`))}
        search={(c) => `${c.name} ${c.segment}`}
        columns={[
          { key: 'name', header: '거래처', primary: true, cell: (c) => <span className="font-medium">{c.name}</span>, sort: (c) => c.name },
          { key: 'seg', header: '업종', cell: (c) => c.segment },
          { key: 'status', header: '관리 상태', cell: (c) => <Badge tone={STATUS_LABEL[c.status].tone}>{STATUS_LABEL[c.status].label}</Badge> },
          { key: 'last', header: '최근 주문', sort: (c) => c.lastOrderDate ?? '', cell: (c) => (c.lastOrderDate ? <span className="num whitespace-nowrap">{dateNear(c.lastOrderDate, now)}</span> : '—') },
          { key: 'next', header: '다음 예상', cell: (c) => (c.nextExpectedDate ? <span><span className="num whitespace-nowrap">{dateNear(c.nextExpectedDate, now)}</span> <span className="text-[0.8em] text-muted">· {c.avgIntervalDays}일 주기</span></span> : c.intervalConfidence === 'reference' ? '표본 부족' : '—') },
          ...(can('quotes.read') ? [{ key: 'rev', header: '누적 매출', align: 'right' as const, sort: (c: CustomerInsight) => c.revenue, cell: (c: CustomerInsight) => formatKRWCompact(c.revenue) }] : []),
          { key: 'conv', header: '견적 수주율', align: 'right', cell: (c) => (c.conversionBp === null ? '—' : `${bpToPct(c.conversionBp, 0)} (${c.quotesAccepted})`) },
        ]}
        initialSort={{ key: 'rev', dir: 'desc' }}
      />
    </div>
  );
}

export function CustomerDetail({ id }: { id: string }) {
  const { ds, now, can, engineDs: eds } = useTenant();
  const names = useNames();
  const c = ds.customers[id];
  const ins = useMemo(() => customerInsights(eds, now).find((x) => x.customerId === id), [eds, now, id]);
  if (!c || !ins) return <Notice tone="warning" title="거래처를 찾을 수 없습니다." />;
  const orders = Object.values(ds.orders).filter((o) => o.customerId === id).sort((a, b) => b.placedAt.localeCompare(a.placedAt));
  const requests = Object.values(ds.requests).filter((r) => r.customerId === id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <div>
      <PageHeader eyebrow={<AxLink to="customers">← 거래처 목록</AxLink>} title={c.name} badge={<Badge tone={STATUS_LABEL[ins.status].tone}>{STATUS_LABEL[ins.status].label}</Badge>} desc={`${c.segment} · ${c.region} · 등급 ${c.grade} · 결제 ${c.paymentTermsDays}일`} />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card>
          <CardHeader title="관리 포인트" />
          <div className="space-y-3 px-5 pb-5 pt-3">
            {ins.reasons.length === 0 ? <p className="text-[0.84rem] text-muted">특이사항 없음</p> : ins.reasons.map((r) => <Notice key={r} tone="info" title={r} />)}
            {ins.upsellProductIds.length > 0 && (
              <div>
                <div className="mb-1 text-[0.84rem] font-bold">추가 판매 기회</div>
                <ul className="list-disc pl-5 text-[0.84rem]">{ins.upsellProductIds.map((p) => <li key={p}>{names.product(p)}</li>)}</ul>
                <p className="mt-1 text-[0.74rem] text-muted">같은 업종 거래처 2곳 이상이 구매하는 제품 중 미구매 제품</p>
              </div>
            )}
            <Explain method="STATISTICAL" inputs={{ 주문수: ins.orders, '평균 주문 주기': ins.avgIntervalDays ? `${ins.avgIntervalDays}일` : '—', '예측 신뢰': ins.intervalConfidence === 'ok' ? '주문 3회 이상' : ins.intervalConfidence === 'reference' ? '참고(2회)' : '불가' }} reasons={['다음 예상일 = 최근 주문일 + 평균 주문 간격 (주문 3회 이상일 때만 예측)', `장기 미주문 기준 ${ds.settings.dormantCustomerDays}일`]} />
          </div>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="거래 요약" />
          <div className="px-5 pb-5 pt-3">
            <KeyValue items={[...(can('quotes.read') ? [{ k: '누적 매출(시연)', v: formatKRW(ins.revenue) }] : []), ...(can('margin.read') ? [{ k: '예상 이익', v: formatKRW(ins.expectedMargin) }, { k: '마진율', v: bpToPct(ins.marginBp) }] : []), { k: '견적 수주율', v: ins.conversionBp === null ? '—' : bpToPct(ins.conversionBp, 0) }, { k: '최근 주문', v: ins.lastOrderDate ? dateNear(ins.lastOrderDate, now) : '—' }, { k: '다음 예상', v: ins.nextExpectedDate ? dateNear(ins.nextExpectedDate, now) : '—' }]} />
            {can('internalNote.read') && c.internalNote && <p className="mt-3 rounded-xl bg-canvas p-3 text-[0.84rem]">내부 메모: {c.internalNote}</p>}
            <div className="mt-5 text-[0.86rem] font-bold">주문 이력</div>
            <ul className="mt-2 divide-y divide-line">
              {orders.slice(0, 12).map((o) => (
                <li key={o.id} className="flex items-center justify-between gap-2 py-2 text-[0.84rem]">
                  <AxLink to={`orders/${o.id}`}>{o.code}</AxLink>
                  <span className="text-ink-2">{o.lines.map((l) => `${names.productCode(l.productId)} ${l.qty.toLocaleString('ko-KR')}`).join(', ')}</span>
                  <span className="num text-muted">{toLocalDate(o.placedAt)}</span>
                  <Status machine="order" status={o.status} />
                </li>
              ))}
            </ul>
            <div className="mt-5 text-[0.86rem] font-bold">요청 이력</div>
            <ul className="mt-2 divide-y divide-line">
              {requests.slice(0, 8).map((r) => <li key={r.id} className="flex items-center justify-between gap-2 py-2 text-[0.84rem]"><AxLink to={`requests/${r.id}`}>{r.title}</AxLink><span className="text-muted">{formatDateTime(r.createdAt)}</span><Status machine="request" status={r.status} /></li>)}
            </ul>
          </div>
        </Card>
      </div>
    </div>
  );
}
