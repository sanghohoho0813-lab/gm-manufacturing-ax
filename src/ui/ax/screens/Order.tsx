'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Truck } from 'lucide-react';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Button, Card, CardHeader, ErrorBox, Field, Input, KeyValue, Notice, PageHeader, Textarea } from '../../components/ui';
import { Modal, useToast } from '../../components/overlay';
import { AxLink, Explain, Status, useAxHref, useNames } from '../common';
import { orderVariance } from '@/domain/engines/variance';
import { orderCustomerStatus } from '@/domain/customerStatus';
import { bpToPct, formatKRW } from '@/domain/money';
import { formatDateTime, formatLocalDate } from '@/domain/calendar';
import { lotBalances } from '@/domain/engines/inventory';
import { ProgressSteps, NextStep } from '../../components/progress';
import { STATUS_LABELS } from '@/domain/stateMachines';

const ORDER_FLOW = ['placed', 'confirmed', 'in_production', 'ready_to_ship', 'shipped', 'delivered', 'closed'] as const;

export function OrderDetail({ id }: { id: string }) {
  const { ds, canRun, can, engineDs: eds } = useTenant();
  const names = useNames();
  const router = useRouter();
  const href = useAxHref();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const [ship, setShip] = useState<{ id: string; carrier: string; tracking: string } | null>(null);
  const [cancel, setCancel] = useState(false);
  const [reason, setReason] = useState('');
  const o = ds.orders[id];
  if (!o) return <Notice tone="warning" title="주문을 찾을 수 없습니다." />;
  const wos = Object.values(ds.workOrders).filter((w) => w.allocations.some((a) => a.orderId === o.id));
  const shipments = o.shipmentIds.map((s) => ds.shipments[s]).filter(Boolean);
  const v = can('cost.read') ? orderVariance(eds, o) : null;
  const cs = orderCustomerStatus(ds, o);
  const shortfallTask = Object.values(ds.tasks).find((t) => t.refId === o.id && t.kind === 'shortfall' && t.status !== 'done');
  const ev = { [o.id]: o.version };
  const exec = async (type: string, payload: Record<string, unknown>, msg: string) => {
    const r = await run<Record<string, unknown>>(type, payload, { expectedVersions: type.startsWith('order.') ? ev : undefined });
    if (r.ok) toast(msg);
    return r;
  };
  const fgAvailable = o.lines.every((l) => lotBalances(eds, l.productId).reduce((s, x) => s + x.qty, 0) >= l.qty);
  return (
    <div>
      <PageHeader
        eyebrow={<AxLink to="requests?tab=orders">← 주문 목록</AxLink>}
        title={`주문 ${o.code}`}
        badge={<Status machine="order" status={o.status} />}
        desc={`${names.customer(o.customerId)} · 주문 ${formatDateTime(o.placedAt)} · 약속 납기 ${formatLocalDate(o.promisedDate)}`}
        mobileBar
        actions={
          <>
            {o.status === 'placed' && canRun('order.confirm') && <Button size="sm" loading={pending} onClick={() => exec('order.confirm', { orderId: o.id }, '주문을 확정했습니다. 생산 담당에게 작업지시 업무가 생성됩니다.')} data-testid="order-confirm">주문 확정</Button>}
            {o.status === 'confirmed' && canRun('workOrder.create') && <Button size="sm" onClick={() => router.push(href('planning'))} data-testid="order-plan">작업지시 만들기</Button>}
            {shortfallTask && canRun('order.readyFromStock') && <Button size="sm" variant="secondary" disabled={!fgAvailable} loading={pending} onClick={() => exec('order.readyFromStock', { orderId: o.id }, '완제품 재고로 출하 준비 상태가 되었습니다.')}>재고로 출하 준비{!fgAvailable && ' (재고 부족)'}</Button>}
            {o.status === 'ready_to_ship' && canRun('shipment.create') && !shipments.some((s) => s.status === 'prepared') && <Button size="sm" loading={pending} onClick={() => exec('shipment.create', { orderId: o.id }, '출하를 준비했습니다(LOT 자동 배정).')} data-testid="ship-create">출하 준비</Button>}
            {/* after 출하 준비 the main action is shipping it — in the header (and the phone action bar), not only in the list below */}
            {o.status === 'ready_to_ship' && canRun('shipment.ship') && shipments.find((s) => s.status === 'prepared') && <Button size="sm" icon={<Truck className="h-4 w-4" />} onClick={() => setShip({ id: shipments.find((s) => s.status === 'prepared')!.id, carrier: '한결화물(가상)', tracking: '' })} data-testid="order-ship">출하 처리</Button>}
            {['shipped', 'delivered'].includes(o.status) && o.status === 'delivered' && canRun('order.close') && <Button size="sm" variant="secondary" loading={pending} onClick={() => exec('order.close', { orderId: o.id }, '주문을 마감했습니다. 실제 원가가 확정됩니다.')} data-testid="order-close">주문 마감</Button>}
          </>
        }
      />
      <ErrorBox error={error} onDismiss={clearError} />
      <ProgressSteps
        steps={ORDER_FLOW.map((k) => ({ key: k, label: STATUS_LABELS.order[k] }))}
        current={ORDER_FLOW.indexOf(o.status as (typeof ORDER_FLOW)[number])}
        done={o.status === 'closed'}
        label="주문 진행"
        testId="order-progress"
        terminal={o.status === 'cancelled' ? <>취소된 주문입니다{o.cancelReason ? ` — ${o.cancelReason}` : ''}.</> : undefined}
      />
      <OrderNextStep orderId={o.id} />
      {shortfallTask && (
        <div className="mb-4">
          <Notice
            tone="warning"
            title={shortfallTask.title}
            action={
              <div className="flex flex-wrap gap-2">
                {canRun('workOrder.create') && o.lines.map((l) => (
                  <Button key={l.productId} size="sm" loading={pending} onClick={async () => { const r = await run<{ workOrderId: string }>('workOrder.create', { productId: l.productId, orderIds: [o.id] }); if (r.ok) { toast('부족분 작업지시를 만들었습니다.'); router.push(href(`work-orders/${r.result.workOrderId}`)); } }} data-testid="shortfall-replan">부족분 재생산{o.lines.length > 1 ? ` · ${names.product(l.productId)}` : ''}</Button>
                ))}
                {canRun('order.readyFromStock') && <Button size="sm" variant="secondary" disabled={!fgAvailable} loading={pending} onClick={() => exec('order.readyFromStock', { orderId: o.id }, '완제품 재고로 출하 준비 상태가 되었습니다.')}>재고로 출하{!fgAvailable && ' (재고 부족)'}</Button>}
              </div>
            }
          >
            부족분을 다시 생산하거나, 다른 LOT 완제품 재고로 채워 출하하세요. 고객 화면에는 ‘부족분 처리 중’으로 안내됩니다. {!canRun('workOrder.create') && !canRun('order.readyFromStock') && '이 결정은 생산·관리 담당 권한입니다.'}
          </Notice>
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="주문 품목" />
          <div className="px-5 pb-5 pt-3">
            <table className="w-full text-[0.88rem]">
              <thead className="text-left text-[0.76rem] text-muted"><tr><th className="py-1">제품</th><th className="py-1 text-right">수량</th>{can('quotes.read') && <th className="py-1 text-right">단가</th>}{can('cost.read') && <th className="py-1 text-right">예상원가</th>}</tr></thead>
              <tbody>
                {o.lines.map((l) => (
                  <tr key={l.productId} className="border-t border-line">
                    <td className="py-2">{names.product(l.productId)}</td>
                    <td className="num py-2 text-right">{l.qty.toLocaleString('ko-KR')}</td>
                    {can('quotes.read') && <td className="num py-2 text-right">{formatKRW(l.unitPrice)}</td>}
                    {can('cost.read') && <td className="num py-2 text-right">{formatKRW(l.unitCostSnapshot)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-5">
              <div className="mb-2 text-[0.86rem] font-bold">작업지시 · LOT</div>
              {wos.length === 0 ? <p className="text-[0.84rem] text-muted">아직 작업지시가 없습니다.</p> : (
                <ul className="divide-y divide-line rounded-xl border border-line">
                  {wos.map((w) => (
                    <li key={w.id} className="row-hover flex items-center justify-between gap-2 px-3 py-2.5 text-[0.86rem]">
                      <AxLink to={`work-orders/${w.id}`} className="font-medium">{w.code}</AxLink>
                      <span className="text-ink-2">{w.lotNo || 'LOT 미배정'} · {w.qty.toLocaleString('ko-KR')}개{w.allocations.length > 1 && ` (통합 ${w.allocations.length}건)`}</span>
                      <Status machine="workOrder" status={w.status} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="mt-5">
              <div className="mb-2 text-[0.86rem] font-bold">출하</div>
              {shipments.length === 0 ? <p className="text-[0.84rem] text-muted">출하 기록이 없습니다.</p> : (
                <ul className="space-y-2">
                  {shipments.map((s) => (
                    <li key={s.id} className="flex flex-col gap-2 rounded-xl border border-line p-3 text-[0.86rem] sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <div className="font-medium">{s.code} <Status machine="shipment" status={s.status} /></div>
                        <div className="text-[0.78rem] text-muted">{s.lines.map((l) => `${l.lotNo} ${l.qty.toLocaleString('ko-KR')}개`).join(', ')} {s.trackingNo && `· ${s.carrier} ${s.trackingNo}`} {s.receivedConfirmedByCustomer && '· 고객 수령 확인'}</div>
                      </div>
                      <div className="flex gap-2">
                        {s.status === 'prepared' && canRun('shipment.ship') && <Button size="sm" icon={<Truck className="h-4 w-4" />} onClick={() => setShip({ id: s.id, carrier: '한결화물(가상)', tracking: '' })} data-testid="ship-go">출하 처리</Button>}
                        {s.status === 'shipped' && canRun('shipment.deliver') && <Button size="sm" variant="secondary" loading={pending} onClick={() => exec('shipment.deliver', { shipmentId: s.id }, '납품 완료로 처리했습니다.')}>납품 완료</Button>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader title="고객에게 보이는 상태" />
            <div className="px-5 pb-5 pt-3">
              <div className="rounded-xl bg-canvas p-4">
                <div className="text-[1rem] font-bold">{cs.label}</div>
                <p className="text-[0.82rem] text-ink-2">{cs.detail}</p>
              </div>
            </div>
          </Card>
          {v && (
            <Card data-testid="variance-card">
              <CardHeader title="예상원가 vs 실제원가" sub={v.complete ? '생산 실적·투입 LOT 단가 기준' : '생산 완료 후 계산'} />
              <div className="px-5 pb-5 pt-3">
                <KeyValue cols={1} items={[...(can('margin.read') ? [{ k: '매출', v: formatKRW(v.revenue) }] : []), { k: '예상원가', v: formatKRW(v.expectedCost) }, { k: '실제원가', v: v.actualCost !== null ? formatKRW(v.actualCost) : '—' }, { k: '차이', v: v.variance !== null ? formatKRW(v.variance) : '—' }, ...(can('margin.read') ? [{ k: '예상 마진', v: bpToPct(v.expectedMarginBp) }, { k: '실제 마진', v: bpToPct(v.actualMarginBp) }] : [])]} />
                <div className="mt-3">
                  <Explain method="ARITHMETIC" reasons={v.explanation} inputs={Object.fromEntries(v.components.map((c) => [c.label, `${formatKRW(c.expected)} → ${c.actual !== null ? formatKRW(c.actual) : '—'}`]))} defaultOpen={v.complete} />
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>
      <Modal open={!!ship} onClose={() => setShip(null)} title="출하 처리" size="sm" footer={<><Button variant="secondary" onClick={() => setShip(null)}>취소</Button><Button loading={pending} disabled={!ship || ship.tracking.trim().length < 3} onClick={async () => { if (!ship) return; const r = await exec('shipment.ship', { shipmentId: ship.id, carrier: ship.carrier, trackingNo: ship.tracking }, '출하했습니다. 고객 화면에 배송 정보가 표시됩니다.'); if (r.ok) setShip(null); }} data-testid="ship-confirm">출하</Button></>}>
        {ship && (
          <div className="space-y-3">
            <Field label="운송사" htmlFor="carrier"><Input id="carrier" value={ship.carrier} onChange={(e) => setShip({ ...ship, carrier: e.target.value })} /></Field>
            <Field label="송장번호" htmlFor="tracking" hint="시연에서는 임의 번호를 입력하세요."><Input id="tracking" value={ship.tracking} onChange={(e) => setShip({ ...ship, tracking: e.target.value })} placeholder="DEMO-0001" data-testid="tracking-input" /></Field>
          </div>
        )}
      </Modal>
      {['placed', 'confirmed', 'in_production'].includes(o.status) && canRun('order.cancel') && (
        <div className="mt-6 flex flex-col gap-2 rounded-2xl border border-dashed border-line p-4 sm:flex-row sm:items-center sm:justify-between" data-testid="order-manage">
          <p className="text-[0.82rem] text-ink-2">고객 요청으로 주문을 취소해야 하나요? 생산이 시작된 경우 투입 원재료는 손실로 기록됩니다(사유 필수).</p>
          <Button size="sm" variant="ghost" onClick={() => { setReason(''); setCancel(true); }} data-testid="order-cancel">주문 취소</Button>
        </div>
      )}
      <Modal open={cancel} onClose={() => setCancel(false)} title="주문 취소" size="sm" footer={<><Button variant="secondary" onClick={() => setCancel(false)}>닫기</Button><Button variant="danger" disabled={reason.trim().length < 2} loading={pending} onClick={async () => { const r = await exec('order.cancel', { orderId: o.id, reason }, '주문을 취소했습니다. 예약된 원재료가 해제됩니다.'); if (r.ok) setCancel(false); }}>주문 취소</Button></>}>
        <Field label="취소 사유" required hint="생산이 시작된 경우 투입된 원재료는 손실로 기록됩니다."><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </Modal>
    </div>
  );
}

/**
 * What moves this order forward, and who does it (v5.3 UX). Read-only guidance: the buttons that
 * act are the same command buttons as in the header; links only navigate.
 */
function OrderNextStep({ orderId }: { orderId: string }) {
  const { ds, canRun } = useTenant();
  const href = useAxHref();
  const o = ds.orders[orderId];
  if (!o) return null;
  const wos = Object.values(ds.workOrders).filter((w) => w.allocations.some((a) => a.orderId === o.id) && w.status !== 'cancelled');
  const held = wos.find((w) => w.status === 'qc_hold');
  const inspection = held ? Object.values(ds.inspections).filter((i) => i.workOrderId === held.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] : undefined;
  const canQc = canRun('inspection.record') || canRun('inspection.disposition');
  const link = (to: string, label: string, testId: string) => <Link href={href(to)} className="press inline-flex min-h-[44px] items-center rounded-xl bg-primary px-4 text-[0.86rem] font-bold text-on-primary hover:brightness-110" data-testid={testId}>{label}</Link>;
  switch (o.status) {
    case 'placed':
      return <NextStep testId="order-next" title={canRun('order.confirm') ? '주문을 확정하세요' : '관리자의 주문 확정 대기'}>확정하면 원재료가 예약되고 생산 담당에게 작업지시 업무가 생깁니다.</NextStep>;
    case 'confirmed':
      return <NextStep testId="order-next" title={wos.length ? '작업지시 착수 대기' : '작업지시를 만들어 생산을 시작하세요'} action={wos[0] ? link(`work-orders/${wos[0].id}`, `${wos[0].code} 열기`, 'order-next-wo') : undefined}>{wos.length ? '생산 담당이 작업을 시작하면 ‘생산 중’으로 바뀝니다.' : '생산계획 화면에서 같은 제품 주문과 묶어 만들 수 있습니다.'}</NextStep>;
    case 'in_production':
      if (held)
        return (
          <NextStep testId="order-next" title={`${held.code} 품질 보류 — 검사 판정이 필요합니다`} action={canQc && inspection ? link(`quality?inspection=${inspection.id}`, '품질 보류 처리', 'order-next-qc') : link(`work-orders/${held.id}`, `${held.code} 열기`, 'order-next-wo')}>
            {canQc ? '합격이면 포장 공정으로, 불합격이면 재작업·폐기·특채를 정합니다.' : '판정은 품질 담당 권한입니다. 품질 담당에게 업무가 전달되어 있습니다.'}
          </NextStep>
        );
      return <NextStep testId="order-next" title="생산 진행 중" action={wos[0] ? link(`work-orders/${wos[0].id}`, `${wos[0].code} 열기`, 'order-next-wo') : undefined}>모든 공정이 끝나면 완제품이 입고되고 ‘출하 대기’로 바뀝니다.</NextStep>;
    case 'ready_to_ship': {
      // after '출하 준비' the order stays ready_to_ship with a prepared shipment — the next step is shipping it
      const prepared = Object.values(ds.shipments).some((s) => s.orderId === o.id && s.status === 'prepared');
      if (prepared)
        return <NextStep testId="order-next" title={canRun('shipment.ship') ? '출하 처리를 하세요' : '출하 담당의 출하 처리 대기'}>{canRun('shipment.ship') ? '위의 ‘출하 처리’(휴대폰은 아래 버튼 막대)에서 택배사·송장번호를 입력하면 고객 포털에 배송 중으로 표시됩니다.' : '출하 처리(송장 입력)는 출하 권한이 있는 담당자가 합니다.'}</NextStep>;
      return <NextStep testId="order-next" title={canRun('shipment.create') ? '출하를 준비하세요' : '출하 준비 대기'}>‘출하 준비’를 누르면 완제품 LOT가 선입선출로 배정됩니다{canRun('shipment.create') ? '' : '(출하 권한이 있는 담당자)'}.</NextStep>;
    }
    case 'shipped':
      return <NextStep testId="order-next" title="고객 도착 후 납품 완료 처리">아래 출하 목록에서 ‘납품 완료’를 누르거나, 고객이 포털에서 수령 확인을 할 수 있습니다.</NextStep>;
    case 'delivered':
      return <NextStep testId="order-next" title="주문을 마감하세요">마감하면 실제원가가 확정되어 예상원가와 비교됩니다.</NextStep>;
    default:
      return null;
  }
}
