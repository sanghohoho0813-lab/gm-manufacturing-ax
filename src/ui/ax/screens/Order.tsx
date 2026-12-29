'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Truck } from 'lucide-react';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, CardHeader, ErrorBox, Field, Input, KeyValue, Notice, PageHeader, Select, Textarea } from '../../components/ui';
import { Modal, useToast } from '../../components/overlay';
import { AxLink, Explain, Status, useAxHref, useNames } from '../common';
import { orderVariance, withoutActuals } from '@/domain/engines/variance';
import { orderCustomerStatus } from '@/domain/customerStatus';
import { bpToPct, formatKRW } from '@/domain/money';
import { formatDateTime, formatLocalDate, toLocalDate } from '@/domain/calendar';
import { lotBalances } from '@/domain/engines/inventory';
import { ProgressSteps, NextStep } from '../../components/progress';
import { STATUS_LABELS } from '@/domain/stateMachines';
import { ClaimReportButton } from '../../components/ClaimReport';
import { CLAIM_REASON_LABEL } from '@/domain/claims';
import { CONSENT_METHODS, CONSENT_METHOD_LABEL, freeStock, perProductQty, remainderPlan, shipProgress, type ConsentMethod } from '@/domain/shipping';

const ORDER_FLOW = ['placed', 'confirmed', 'in_production', 'ready_to_ship', 'shipped', 'delivered', 'closed'] as const;

export function OrderDetail({ id }: { id: string }) {
  const { ds, canRun, can, mode, engineDs: eds } = useTenant();
  const names = useNames();
  const router = useRouter();
  const href = useAxHref();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const [ship, setShip] = useState<{ id: string; carrier: string; tracking: string } | null>(null);
  const [cancel, setCancel] = useState(false);
  const [reason, setReason] = useState('');
  const [unprep, setUnprep] = useState<{ id: string; code: string; reason: string } | null>(null);
  const [rest, setRest] = useState<{ method: ConsentMethod; contact: string; note: string; reason: string } | null>(null);
  const [split, setSplit] = useState<{ qty: Record<string, string>; method: ConsentMethod; contact: string; note: string; restDate: string } | null>(null);
  const o = ds.orders[id];
  if (!o) return <Notice tone="warning" title="주문을 찾을 수 없습니다." />;
  const wos = Object.values(ds.workOrders).filter((w) => w.allocations.some((a) => a.orderId === o.id));
  const shipments = o.shipmentIds.map((s) => ds.shipments[s]).filter(Boolean);
  // LIVE roles without material prices: no actual figures (they would count materials as ₩0)
  const v = can('cost.read') ? (mode === 'LIVE' && !can('materialPrice.read') ? withoutActuals(orderVariance(eds, o)) : orderVariance(eds, o)) : null;
  const cs = orderCustomerStatus(ds, o);
  const orderClaims = Object.values(ds.claims).filter((c) => c.orderId === o.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const shortfallTask = Object.values(ds.tasks).find((t) => t.refId === o.id && t.kind === 'shortfall' && t.status !== 'done');
  const ev = { [o.id]: o.version };
  const exec = async (type: string, payload: Record<string, unknown>, msg: string) => {
    const r = await run<Record<string, unknown>>(type, payload, { expectedVersions: type.startsWith('order.') ? ev : undefined });
    if (r.ok) toast(msg);
    return r;
  };
  const fgAvailable = o.lines.every((l) => lotBalances(eds, l.productId).reduce((s, x) => s + x.qty, 0) >= l.qty);
  // B-03 split delivery: what has left, what is picked, what is still to ship, and what stock is free for it
  const prog = shipProgress(ds, o);
  const plan = remainderPlan(ds, o);
  const prepared = shipments.find((s) => s.status === 'prepared');
  const free = Object.fromEntries(prog.lines.map((l) => [l.productId, Math.max(0, freeStock(eds, l.productId, o.id, { queue: true }))]));
  const restCovered = prog.lines.every((l) => free[l.productId] >= l.remaining);
  // offered only when some stock is free for it (otherwise the dialog could only say "0")
  const canSplit = ['ready_to_ship', 'partially_shipped', 'in_production'].includes(o.status) && !prepared && prog.remaining > 0 && canRun('shipment.create') && prog.lines.some((l) => free[l.productId] > 0);
  const openSplit = () => setSplit({ qty: Object.fromEntries(prog.lines.map((l) => [l.productId, String(Math.min(l.remaining, free[l.productId]))])), method: 'phone', contact: '', note: '', restDate: '' });
  const splitLines = split ? prog.lines.map((l) => ({ productId: l.productId, qty: Number(split.qty[l.productId] || 0) })) : [];
  const splitIsPartial = split ? prog.lines.some((l) => (Number(split.qty[l.productId] || 0)) < l.remaining) : false;
  const splitInvalid = !split || splitLines.every((l) => l.qty <= 0) || splitLines.some((l, i) => !Number.isInteger(l.qty) || l.qty < 0 || l.qty > prog.lines[i].remaining || l.qty > free[l.productId]) || (splitIsPartial && split.contact.trim().length < 1) || (!splitIsPartial && o.status === 'in_production');
  const n = (v: number) => v.toLocaleString('ko-KR');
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
            {shortfallTask && o.status !== 'partially_shipped' && canRun('order.readyFromStock') && <Button size="sm" variant="secondary" disabled={!fgAvailable} loading={pending} onClick={() => exec('order.readyFromStock', { orderId: o.id }, '완제품 재고로 출하 준비 상태가 되었습니다.')}>재고로 출하 준비{!fgAvailable && ' (재고 부족)'}</Button>}
            {o.status === 'ready_to_ship' && canRun('shipment.create') && !prepared && <Button size="sm" loading={pending} onClick={() => exec('shipment.create', { orderId: o.id }, '출하를 준비했습니다(LOT 자동 배정).')} data-testid="ship-create">출하 준비</Button>}
            {/* split delivery: the rest of the order ships once stock covers it (no new consent: it completes the order) */}
            {o.status === 'partially_shipped' && canRun('shipment.create') && !prepared && <Button size="sm" disabled={!restCovered} loading={pending} onClick={() => exec('shipment.create', { orderId: o.id }, `남은 ${n(prog.remaining)}개 출하를 준비했습니다.`)} data-testid="ship-rest">잔량 {n(prog.remaining)}개 출하 준비{!restCovered && ' (재고 부족)'}</Button>}
            {/* after 출하 준비 the main action is shipping it — in the header (and the phone action bar), not only in the list below */}
            {prepared && canRun('shipment.ship') && <Button size="sm" icon={<Truck className="h-4 w-4" />} onClick={() => setShip({ id: prepared.id, carrier: '한결화물(가상)', tracking: '' })} data-testid="order-ship">출하 처리</Button>}
            {['shipped', 'delivered'].includes(o.status) && o.status === 'delivered' && canRun('order.close') && <Button size="sm" variant="secondary" loading={pending} onClick={() => exec('order.close', { orderId: o.id }, '주문을 마감했습니다. 실제 원가가 확정됩니다.')} data-testid="order-close">주문 마감</Button>}
          </>
        }
      />
      <ErrorBox error={error} onDismiss={clearError} />
      {/* a refused full shipment for lack of stock points straight at the way out (red team: it was only a ghost button below) */}
      {error?.code === 'FG_SHORTAGE' && canSplit && !split && (
        <div className="mb-4">
          <Notice tone="info" title="있는 만큼 먼저 보낼 수 있습니다" action={<Button size="sm" onClick={() => { clearError(); openSplit(); }} data-testid="split-open-error">일부 수량 먼저 출하</Button>}>
            고객이 동의하면 지금 출하 가능한 재고만 먼저 보내고, 나머지는 생산·입고 후 보냅니다. 동의한 담당자와 방법을 기록합니다.
          </Notice>
        </div>
      )}
      <ProgressSteps
        steps={ORDER_FLOW.map((k) => ({ key: k, label: k === 'shipped' && o.status === 'partially_shipped' ? '부분 출하' : STATUS_LABELS.order[k] }))}
        current={o.status === 'partially_shipped' ? ORDER_FLOW.indexOf('shipped') : ORDER_FLOW.indexOf(o.status as (typeof ORDER_FLOW)[number])}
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
                {canRun('workOrder.create') && (o.status === 'partially_shipped' ? plan.lines.filter((l) => l.toMake > 0) : o.lines).map((l) => (
                  <Button key={l.productId} size="sm" loading={pending} onClick={async () => { const r = await run<{ workOrderId: string }>('workOrder.create', { productId: l.productId, orderIds: [o.id] }); if (r.ok) { toast('부족분 작업지시를 만들었습니다.'); router.push(href(`work-orders/${r.result.workOrderId}`)); } }} data-testid="shortfall-replan">부족분 재생산{o.lines.length > 1 ? ` · ${names.product(l.productId)}` : ''}</Button>
                ))}
                {o.status !== 'partially_shipped' && canRun('order.readyFromStock') && <Button size="sm" variant="secondary" disabled={!fgAvailable} loading={pending} onClick={() => exec('order.readyFromStock', { orderId: o.id }, '완제품 재고로 출하 준비 상태가 되었습니다.')}>재고로 출하{!fgAvailable && ' (재고 부족)'}</Button>}
                {canSplit && <Button size="sm" variant="secondary" onClick={openSplit} data-testid="split-open-notice">있는 만큼 먼저 출하</Button>}
              </div>
            }
          >
            {o.status === 'partially_shipped'
              ? <>{plan.toMake > 0 ? <>아직 아무도 만들지 않는 {perProductQty(plan.lines, (l) => l.toMake, names.product)}는 ‘부족분 재생산’으로 작업지시를 만들거나, 재고가 생기면 ‘잔량 출하 준비’로 보내세요.</> : plan.inProduction > 0 ? <>남은 수량은 {plan.workOrderCodes.join(', ')}에서 만들고 있습니다. 끝나면 ‘잔량 출하 준비’로 보내세요.</> : <>남은 수량만큼 재고가 있습니다. ‘잔량 출하 준비’로 보내세요.</>} 고객이 더 받지 않기로 했다면 아래 ‘남은 수량 닫기’.</>
              : <>부족분을 다시 생산하거나, 다른 LOT 완제품 재고로 채워 출하하세요. 고객이 동의하면 있는 만큼 먼저 보내고 나머지는 나중에 보낼 수 있습니다(분할 출하). 고객 화면에는 ‘부족분 처리 중’으로 안내됩니다.</>}{' '}
            {!canRun('workOrder.create') && !canRun('order.readyFromStock') && '이 결정은 생산·관리 담당 권한입니다.'}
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
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="text-[0.86rem] font-bold">출하{(prog.split || o.status === 'partially_shipped') && <span className="ml-2 font-normal text-ink-2" data-testid="ship-progress">출하 {n(prog.shipped)} / {n(prog.ordered)}개{prog.unshipped > 0 && ` · 남은 ${n(prog.unshipped)}개`}{prog.closed > 0 && ` · 취소 ${n(prog.closed)}개(고객 동의)`}</span>}</div>
                {canSplit && <Button size="sm" variant="ghost" onClick={openSplit} data-testid="split-open">일부 수량 먼저 출하</Button>}
              </div>
              {o.remainderClosed && (
                <div className="mb-2 rounded-xl border border-line bg-canvas p-3 text-[0.8rem] text-ink-2" data-testid="rest-closed-note">
                  <b className="text-ink">남은 {n(o.remainderClosed.qty)}개 취소</b> — 고객 {o.remainderClosed.consent.contact}({CONSENT_METHOD_LABEL[o.remainderClosed.consent.method]}) 동의 · 기록 {o.remainderClosed.consent.recordedBy} {formatDateTime(o.remainderClosed.consent.recordedAt)}
                  <div className="mt-0.5">사유: {o.remainderClosed.reason}{o.remainderClosed.consent.note && ` · ${o.remainderClosed.consent.note}`}</div>
                </div>
              )}
              {orderClaims.length > 0 && (
                <div className="mb-2 space-y-1.5" data-testid="order-claims">
                  {orderClaims.map((c) => (
                    <AxLink key={c.id} to={`quality?claim=${c.id}`} className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-canvas p-3 text-[0.82rem]" testId={`order-claim-${c.code}`}>
                      <b>품질 클레임 {c.code}</b> <Status machine="claim" status={c.status} /> <span className="text-ink-2">LOT {c.lotNo} · {c.qty.toLocaleString('ko-KR')}개 · {CLAIM_REASON_LABEL[c.reason]}</span>
                    </AxLink>
                  ))}
                </div>
              )}
              {o.replacementOf && ds.claims[o.replacementOf] && <div className="mb-2 rounded-xl border border-line bg-canvas p-3 text-[0.82rem]" data-testid="replacement-note">클레임 {ds.claims[o.replacementOf].code}의 <b>대체품 무상 출하</b> 주문입니다(매출 0원).</div>}
              {shipments.length === 0 ? <p className="text-[0.84rem] text-muted">출하 기록이 없습니다.</p> : (
                <ul className="space-y-2">
                  {shipments.map((s) => (
                    <li key={s.id} className="flex flex-col gap-2 rounded-xl border border-line p-3 text-[0.86rem] sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5 font-medium">{s.code} <Status machine="shipment" status={s.status} />{s.partial && <Badge tone="warning">분할</Badge>}</div>
                        <div className="text-[0.78rem] text-muted">{s.lines.map((l) => `${l.lotNo} ${l.qty.toLocaleString('ko-KR')}개`).join(', ')} {s.trackingNo && `· ${s.carrier} ${s.trackingNo}`} {s.receivedConfirmedByCustomer && '· 고객 수령 확인'}</div>
                        {s.consent && <div className="text-[0.78rem] text-ink-2" data-testid="split-consent">고객 동의: {s.consent.contact}({CONSENT_METHOD_LABEL[s.consent.method]}) · 기록 {s.consent.recordedBy} {formatDateTime(s.consent.recordedAt)}{s.consent.restDate && ` · 남은 수량 ${formatLocalDate(s.consent.restDate)} 예정`}{s.consent.note && ` · ${s.consent.note}`}</div>}
                      </div>
                      <div className="flex gap-2">
                        {s.status === 'prepared' && canRun('shipment.ship') && <Button size="sm" icon={<Truck className="h-4 w-4" />} onClick={() => setShip({ id: s.id, carrier: '한결화물(가상)', tracking: '' })} data-testid="ship-go">출하 처리</Button>}
                        {s.status === 'prepared' && canRun('shipment.cancel') && <Button size="sm" variant="ghost" onClick={() => setUnprep({ id: s.id, code: s.code, reason: '' })} data-testid="ship-unprepare">준비 취소</Button>}
                        {s.status === 'shipped' && canRun('shipment.deliver') && <Button size="sm" variant="secondary" loading={pending} onClick={() => exec('shipment.deliver', { shipmentId: s.id }, '납품 완료로 처리했습니다.')}>납품 완료</Button>}
                        <ClaimReportButton shipment={s} staff onDone={(id) => router.push(href(`quality?claim=${id}`))} />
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
      <Modal
        open={!!split}
        onClose={() => setSplit(null)}
        title="분할 출하 준비"
        size="md"
        footer={<><Button variant="secondary" onClick={() => setSplit(null)}>취소</Button><Button loading={pending} disabled={splitInvalid} onClick={async () => { if (!split) return; const r = await exec('shipment.create', { orderId: o.id, lines: splitLines, ...(splitIsPartial ? { consent: { method: split.method, contact: split.contact, note: split.note, restDate: split.restDate || null } } : {}) }, splitIsPartial ? '분할 출하를 준비했습니다. ‘출하 처리’에서 송장을 입력하세요.' : '출하를 준비했습니다.'); if (r.ok) setSplit(null); }} data-testid="split-confirm">출하 준비</Button></>}
      >
        {split && (
          <div className="space-y-4">
            <p className="text-[0.86rem] text-ink-2">지금 있는 만큼 먼저 보내고 나머지는 나중에 보냅니다. <b className="text-ink">고객 동의 없이 분할 출하하지 않습니다</b> — 동의한 고객 담당자와 방법을 기록해 주세요. 납기 준수는 마지막 분량이 나갈 때 판정됩니다.</p>
            <ul className="space-y-3">
              {prog.lines.map((l) => (
                <li key={l.productId} className="rounded-xl bg-canvas p-3">
                  <div className="text-[0.88rem] font-medium">{names.product(l.productId)}</div>
                  <div className="mb-2 text-[0.78rem] text-muted">주문 {n(l.ordered)} · 출하 {n(l.shipped)} · 남은 {n(l.remaining)} · 지금 출하 가능 {n(free[l.productId])}개(다른 출하 대기 주문 몫 제외)</div>
                  <Field label="이번에 출하할 수량" htmlFor={`split-${l.productId}`}><Input id={`split-${l.productId}`} inputMode="numeric" value={split.qty[l.productId] ?? ''} onChange={(e) => setSplit({ ...split, qty: { ...split.qty, [l.productId]: e.target.value.replace(/[^0-9]/g, '') } })} data-testid="split-qty" /></Field>
                </li>
              ))}
            </ul>
            {splitIsPartial ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="동의 방법" htmlFor="split-method" required><Select id="split-method" value={split.method} onChange={(e) => setSplit({ ...split, method: e.target.value as ConsentMethod })} data-testid="split-method">{CONSENT_METHODS.map((m) => <option key={m} value={m}>{CONSENT_METHOD_LABEL[m]}</option>)}</Select></Field>
                <Field label="동의한 고객 담당자" htmlFor="split-contact" required><Input id="split-contact" value={split.contact} maxLength={40} onChange={(e) => setSplit({ ...split, contact: e.target.value })} placeholder="예: 박구매 과장" data-testid="split-contact" /></Field>
                <Field label="남은 수량 예정일(고객과 합의)" htmlFor="split-rest-date" hint="정해지지 않았으면 비워 두세요 — 고객 화면에 ‘일정 협의 중’으로 보입니다."><Input id="split-rest-date" type="date" min={toLocalDate(new Date())} value={split.restDate} onChange={(e) => setSplit({ ...split, restDate: e.target.value })} data-testid="split-rest-date" /></Field>
                <Field label="메모(내부)" htmlFor="split-note" hint="고객 화면에는 보이지 않습니다."><Input id="split-note" value={split.note} maxLength={200} onChange={(e) => setSplit({ ...split, note: e.target.value })} /></Field>
              </div>
            ) : (
              <Notice tone="info" title={o.status === 'in_production' ? '생산 중인 주문은 일부 수량만 먼저 보낼 수 있습니다' : '남은 수량 전부 — 분할이 아닙니다'}>{o.status === 'in_production' ? '전량은 생산이 끝나거나 ‘재고로 출하’ 후에 준비하세요.' : '고객 동의 기록 없이 일반 출하로 준비됩니다.'}</Notice>
            )}
          </div>
        )}
      </Modal>
      <Modal
        open={!!unprep}
        onClose={() => setUnprep(null)}
        title="출하 준비 취소"
        size="sm"
        testId="unprepare-sheet"
        footer={<><Button variant="secondary" onClick={() => setUnprep(null)}>닫기</Button><Button variant="danger" loading={pending} disabled={!unprep || unprep.reason.trim().length < 2} onClick={async () => { if (!unprep) return; const r = await exec('shipment.cancel', { shipmentId: unprep.id, reason: unprep.reason }, `${unprep.code} 출하 준비를 취소했습니다. 배정했던 재고는 다시 쓸 수 있습니다.`); if (r.ok) setUnprep(null); }} data-testid="unprepare-confirm">준비 취소</Button></>}
      >
        {unprep && (
          <div className="space-y-3">
            <p className="text-[0.84rem] text-ink-2">{unprep.code}는 아직 출하되지 않았습니다. 취소하면 배정했던 LOT가 다시 출하 가능한 재고가 되고, 주문은 그대로 남습니다.</p>
            <Field label="취소 사유" htmlFor="unprepare-reason" required><Textarea id="unprepare-reason" value={unprep.reason} maxLength={300} onChange={(e) => setUnprep({ ...unprep, reason: e.target.value })} placeholder="예: 고객 요청으로 출하 보류" data-testid="unprepare-reason" /></Field>
          </div>
        )}
      </Modal>
      {o.status === 'partially_shipped' && canRun('order.closeRemainder') && (
        <div className="mt-6 flex flex-col gap-2 rounded-2xl border border-dashed border-line p-4 sm:flex-row sm:items-center sm:justify-between" data-testid="rest-manage">
          <p className="text-[0.82rem] text-ink-2">고객이 남은 {n(prog.unshipped)}개를 받지 않기로 했나요? 고객 동의(담당자·방법)를 기록하고 받은 수량으로 주문을 마칩니다.{prepared ? ' 준비 중인 출하를 먼저 처리해 주세요.' : ''}</p>
          <Button size="sm" variant="ghost" disabled={!!prepared} onClick={() => setRest({ method: 'phone', contact: '', note: '', reason: '' })} data-testid="rest-close-open">남은 수량 닫기</Button>
        </div>
      )}
      <Modal
        open={!!rest}
        onClose={() => setRest(null)}
        title="남은 수량 닫기"
        size="sm"
        testId="rest-sheet"
        footer={<><Button variant="secondary" onClick={() => setRest(null)}>취소</Button><Button loading={pending} disabled={!rest || !rest.contact.trim() || rest.reason.trim().length < 2} onClick={async () => { if (!rest) return; const r = await exec('order.closeRemainder', { orderId: o.id, reason: rest.reason, consent: { method: rest.method, contact: rest.contact, note: rest.note } }, `남은 ${n(prog.unshipped)}개를 닫고 받은 수량으로 주문을 마쳤습니다.`); if (r.ok) setRest(null); }} data-testid="rest-confirm">남은 {n(prog.unshipped)}개 닫기</Button></>}
      >
        {rest && (
          <div className="space-y-3">
            <p className="text-[0.84rem] text-ink-2">출하한 {n(prog.shipped)}개로 주문을 마칩니다. <b className="text-ink">고객 동의 없이 닫지 않습니다.</b> 이 주문을 위해 계획만 된 작업지시는 함께 취소되고, 이미 진행 중인 작업지시가 있으면 생산 관리자가 먼저 정리해야 합니다.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="동의 방법" htmlFor="rest-method" required><Select id="rest-method" value={rest.method} onChange={(e) => setRest({ ...rest, method: e.target.value as ConsentMethod })} data-testid="rest-method">{CONSENT_METHODS.map((m) => <option key={m} value={m}>{CONSENT_METHOD_LABEL[m]}</option>)}</Select></Field>
              <Field label="동의한 고객 담당자" htmlFor="rest-contact" required><Input id="rest-contact" value={rest.contact} maxLength={40} onChange={(e) => setRest({ ...rest, contact: e.target.value })} placeholder="예: 박구매 과장" data-testid="rest-contact" /></Field>
            </div>
            <Field label="사유(내부 기록)" htmlFor="rest-reason" required><Textarea id="rest-reason" value={rest.reason} maxLength={300} onChange={(e) => setRest({ ...rest, reason: e.target.value })} placeholder="예: 고객 라인 변경으로 남은 수량 불필요" data-testid="rest-reason" /></Field>
            <Field label="메모" htmlFor="rest-note"><Input id="rest-note" value={rest.note} maxLength={200} onChange={(e) => setRest({ ...rest, note: e.target.value })} /></Field>
            <p className="text-[0.76rem] text-muted">{toLocalDate(new Date()) > o.promisedDate ? '납기가 지난 주문이라 닫아도 납기 지연으로 집계됩니다.' : '납기 전에 닫으면 이 주문은 납기 준수 판정에서 빠집니다.'} 고객 화면에는 ‘협의에 따라 남은 수량 취소’와 동의 기록만 보이고 사유·메모는 보이지 않습니다.</p>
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
  const names = useNames();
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
    case 'partially_shipped': {
      const p = shipProgress(ds, o);
      const prepared = p.shipments.some((s) => s.status === 'prepared');
      if (prepared)
        return <NextStep testId="order-next" title={canRun('shipment.ship') ? '남은 분량의 출하 처리를 하세요' : '출하 담당의 출하 처리 대기'}>송장을 입력하면 고객 포털에 다음 분량이 배송 중으로 표시됩니다.</NextStep>;
      const r = remainderPlan(ds, o);
      const how = r.toMake > 0 ? `부족분 ${perProductQty(r.lines, (l) => l.toMake, names.product)}는 아직 작업지시가 없습니다 — ‘부족분 재생산’ 또는 재고 확보.` : r.inProduction > 0 ? `${r.workOrderCodes.join(', ')}에서 생산 중 — 끝나면 ‘잔량 출하 준비’.` : '재고가 확보되어 있습니다 — ‘잔량 출하 준비’.';
      return <NextStep testId="order-next" title={`부분 출하 ${p.shipped.toLocaleString('ko-KR')}/${p.ordered.toLocaleString('ko-KR')}개 — 남은 ${p.unshipped.toLocaleString('ko-KR')}개`}>{how} 고객이 더 받지 않기로 했다면 아래 ‘남은 수량 닫기’(대표·관리자). 납기 준수는 마지막 분량이 나갈 때 판정됩니다.</NextStep>;
    }
    case 'shipped':
      return <NextStep testId="order-next" title="고객 도착 후 납품 완료 처리">아래 출하 목록에서 ‘납품 완료’를 누르거나, 고객이 포털에서 수령 확인을 할 수 있습니다.</NextStep>;
    case 'delivered':
      return <NextStep testId="order-next" title="주문을 마감하세요">마감하면 실제원가가 확정되어 예상원가와 비교됩니다.</NextStep>;
    default:
      return null;
  }
}
