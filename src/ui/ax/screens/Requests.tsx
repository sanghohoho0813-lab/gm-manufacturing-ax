'use client';
import { RecordSampleFeedbackButton } from '../SampleFeedbackRecord';

import { ViewSplit } from '../../shell/ViewMode';
import { AiButton, appendDraft } from '../AiAssist';

import { useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Check, FileText, FlaskConical, Inbox, MessageSquare, Paperclip, TestTube } from 'lucide-react';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, CardHeader, cx, ErrorBox, Field, KeyValue, Notice, PageHeader, Tabs, Textarea } from '../../components/ui';
import { DataTable } from '../../components/table';
import { Modal, useToast } from '../../components/overlay';
import { AxLink, Status, useAxHref, useNames } from '../common';
import { formatDateTime, hoursBetween, formatLocalDate } from '@/domain/calendar';
import { formatKRW } from '@/domain/money';
import { PROPERTY_META, formatRange } from '@/domain/engines/formulation';
import type { CustomerRequest, Order, PropertyKey, Quote } from '@/domain/types';
import { requestCustomerStatus } from '@/domain/customerStatus';
import { useFollowUrlTab } from '../../shell/hooks';
import { orderAmount } from '@/domain/shipping';

const TYPE_LABEL: Record<CustomerRequest['type'], string> = { quote: '견적', sample: '샘플', inquiry: '문의', development: '맞춤 개발', reorder: '재주문' };
const TYPE_ICON = { quote: FileText, sample: TestTube, inquiry: MessageSquare, development: FlaskConical, reorder: Inbox };

type Scope = 'open' | 'done' | 'all';
const OPEN_REQ: string[] = ['submitted', 'received', 'in_progress'];
const inScope = (s: Scope, open: boolean) => s === 'all' || (s === 'open' ? open : !open);

/** 진행 중 / 완료 / 전체 — text + count + pressed state (never colour alone); counts are the same data as the list. */
function ScopeChips({ value, onChange, counts, doneLabel, testId }: { value: Scope; onChange: (v: Scope) => void; counts: Record<Scope, number>; doneLabel: string; testId: string }) {
  const items: { v: Scope; l: string }[] = [{ v: 'open', l: '진행 중' }, { v: 'done', l: doneLabel }, { v: 'all', l: '전체' }];
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="목록 범위" data-testid={testId}>
      {items.map((it) => (
        <button key={it.v} type="button" onClick={() => onChange(it.v)} aria-pressed={value === it.v} data-testid={`${testId}-${it.v}`} className={cx('press inline-flex min-h-[44px] lg:min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 text-[0.82rem] font-medium', value === it.v ? 'border-primary bg-primary/10 font-bold text-ink' : 'border-line bg-raised text-ink-2 hover:bg-soft/60')}>
          {value === it.v && <Check className="h-3.5 w-3.5 text-primary" aria-hidden />}
          {it.l} <span className="num text-muted">{counts[it.v]}</span>
        </button>
      ))}
    </div>
  );
}

export function RequestsScreen({ initialTab }: { initialTab?: 'requests' | 'quotes' | 'orders' }) {
  const { ds, now, can, profile } = useTenant();
  const sp = useSearchParams();
  const router = useRouter();
  const href = useAxHref();
  const names = useNames();
  const [tab, setTab] = useState<'requests' | 'quotes' | 'orders'>((sp.get('tab') as 'requests' | 'quotes' | 'orders') || initialTab || 'requests');
  useFollowUrlTab<'requests' | 'quotes' | 'orders'>(sp.get('tab'), ['requests', 'quotes', 'orders'], initialTab || 'requests', tab, setTab);
  const requests = useMemo(() => Object.values(ds.requests).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [ds.requests]);
  const quotes = useMemo(() => Object.values(ds.quotes).filter((q) => q.status !== 'superseded').sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [ds.quotes]);
  const orders = useMemo(() => Object.values(ds.orders).sort((a, b) => b.placedAt.localeCompare(a.placedAt)), [ds.orders]);
  const openReq = requests.filter((r) => ['submitted', 'received', 'in_progress'].includes(r.status));
  // v5.3: each list opens on what still needs work ("진행 중"); finished items are one tap away
  // the scope of the visible tab is kept in the URL (?scope=done|all) so Back from a detail screen lands on the same list
  const urlScope = sp.get('scope');
  const firstScope: Scope = urlScope === 'done' || urlScope === 'all' ? urlScope : 'open';
  const [scope, setScopeState] = useState<Record<'requests' | 'quotes' | 'orders', Scope>>(() => ({ requests: 'open', quotes: 'open', orders: 'open', [tab]: firstScope }));
  const listHref = (t: string, sc: Scope) => href(`requests?tab=${t}${sc === 'open' ? '' : `&scope=${sc}`}`);
  const setScope = (k: 'requests' | 'quotes' | 'orders', v: Scope) => { setScopeState((s) => ({ ...s, [k]: v })); router.replace(listHref(k, v)); };
  const isOpen = {
    requests: (r: CustomerRequest) => OPEN_REQ.includes(r.status),
    quotes: (q: Quote) => ['draft', 'pending_approval', 'approved', 'sent'].includes(q.status),
    orders: (o: Order) => !['closed', 'cancelled'].includes(o.status),
  };
  const overdue = (r: CustomerRequest) => r.status === 'submitted' && hoursBetween(r.createdAt, now) >= ds.settings.requestSlaHours;
  // urgency order for the inbox: past the response time first, then not yet received (oldest first), then the rest
  const urgency = (r: CustomerRequest) => (overdue(r) ? 0 : r.status === 'submitted' ? 1 : OPEN_REQ.includes(r.status) ? 2 : 3);
  const reqRows = useMemo(() => {
    const list = requests.filter((r) => inScope(scope.requests, isOpen.requests(r)));
    return [...list].sort((a, b) => urgency(a) - urgency(b) || (urgency(a) < 3 ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)));
  }, [requests, scope.requests, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const scopeChips = <K extends 'requests' | 'quotes' | 'orders'>(k: K, all: Parameters<(typeof isOpen)[K]>[0][]) => {
    const open = all.filter((x) => (isOpen[k] as (v: typeof x) => boolean)(x)).length;
    return <ScopeChips value={scope[k]} onChange={(v) => setScope(k, v)} counts={{ open, done: all.length - open, all: all.length }} doneLabel={k === 'requests' ? '처리 완료' : '완료·종결'} testId={`${k}-scope`} />;
  };
  // 간편하게 보기: the next 3 things to do across requests, quotes and orders (same data as the tables)
  const todo = [
    ...requests.filter((r) => r.status === 'submitted').sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((r) => ({ key: r.id, score: 3 + hoursBetween(r.createdAt, now) / 24, title: `요청 확인 · ${r.title}`, note: `${names.customer(r.customerId)} · 접수 후 ${Math.round(hoursBetween(r.createdAt, now))}시간`, to: `requests/${r.id}`, cta: '요청 열기' })),
    ...quotes.filter((q) => q.status === 'pending_approval').map((q) => ({ key: q.id, score: 4, title: `대표 승인 대기 · 견적 ${q.code}`, note: `${names.customer(q.customerId)} · ${q.approvalReason ?? ''}`, to: `quotes/${q.id}`, cta: '견적 열기' })),
    ...quotes.filter((q) => q.status === 'approved').map((q) => ({ key: q.id, score: 3.5, title: `고객에게 발송 · 견적 ${q.code}`, note: `${names.customer(q.customerId)} · 승인 완료`, to: `quotes/${q.id}`, cta: '발송하러 가기' })),
    ...orders.filter((o) => o.status === 'placed').map((o) => ({ key: o.id, score: 3.8, title: `주문 확정 · ${o.code}`, note: `${names.customer(o.customerId)} · 약속 납기 ${formatLocalDate(o.promisedDate)}${o.replacementOf ? ' · 클레임 대체품(무상)' : ''}`, to: `orders/${o.id}`, cta: '주문 열기' })),
  ].sort((a, b) => b.score - a.score);
  return (
    <div>
      <PageHeader title={profile.type === 'materials_rnd' ? '고객 요청·견적·주문' : '견적·주문'} desc="고객 포털에서 들어온 요청이 같은 번호로 이곳에 쌓입니다. 접수 → 견적(원가·납기 자동 계산) → 승인 → 발송 → 주문 확정까지 이어서 처리합니다." />
      <ViewSplit
        storageKey="requests"
        more={`전체 보기 — 요청 ${openReq.length} · 견적 ${quotes.filter((q) => ['draft', 'pending_approval', 'approved', 'sent'].includes(q.status)).length} · 주문 ${orders.filter((o) => !['closed', 'cancelled'].includes(o.status)).length}건 (검색·정렬)`}
        summary={
          <section aria-labelledby="req-todo">
            <h2 id="req-todo" className="text-[1.2rem] font-bold">지금 처리할 일 {todo.length > 3 ? `(전체 ${todo.length}건 중 먼저 3건)` : todo.length ? `${todo.length}건` : ''}</h2>
            <ul className="mt-3 space-y-3">
              {todo.length === 0 && <li className="rounded-2xl border border-line bg-raised p-5 text-[0.95rem] text-ink-2">처리 기다리는 요청·견적·주문이 없습니다.</li>}
              {todo.slice(0, 3).map((t) => (
                <li key={t.key} className="flex flex-col gap-3 rounded-2xl border border-line bg-raised p-5 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="text-[1.02rem] font-bold leading-snug">{t.title}</div>
                    <div className="mt-1 text-[0.86rem] text-ink-2">{t.note}</div>
                  </div>
                  <Button onClick={() => router.push(href(t.to))} data-testid="simple-todo">{t.cta}</Button>
                </li>
              ))}
            </ul>
          </section>
        }
      >
      <Tabs
        value={tab}
        onChange={(v) => {
          setTab(v);
          router.replace(listHref(v, scope[v]));
        }}
        tabs={[
          { value: 'requests', label: '요청함', count: openReq.length },
          { value: 'quotes', label: '견적', count: quotes.filter((q) => ['draft', 'pending_approval', 'approved', 'sent'].includes(q.status)).length },
          { value: 'orders', label: '주문', count: orders.filter((o) => !['closed', 'cancelled'].includes(o.status)).length },
        ]}
      />
      {tab === 'requests' && (
        <DataTable<CustomerRequest>
          testId="requests-table"
          rows={reqRows}
          toolbar={scopeChips('requests', requests)}
          rowKey={(r) => r.id}
          onRowClick={(r) => router.push(href(`requests/${r.id}`))}
          search={(r) => `${r.code} ${r.title} ${names.customer(r.customerId)}`}
          columns={[
            { key: 'title', header: '요청', primary: true, cell: (r) => { const I = TYPE_ICON[r.type]; return <span className="flex items-center gap-2"><I className="h-4 w-4 shrink-0 text-g-growth" /><span className="min-w-0"><span className="line-clamp-2 block font-medium md:line-clamp-1">{r.title}</span><span className="text-[0.74rem] text-muted">{r.code}{OPEN_REQ.includes(r.status) && hoursBetween(r.createdAt, now) >= 0 && hoursBetween(r.createdAt, now) < 1 && <span className="ml-1.5 rounded-full bg-accent/10 px-1.5 py-px text-[0.68rem] font-bold text-accent" data-testid={`req-new-${r.id}`}>방금 도착</span>}</span></span></span>; } },
            { key: 'type', header: '유형', cell: (r) => <Badge>{TYPE_LABEL[r.type]}</Badge> },
            { key: 'customer', header: '거래처', cell: (r) => names.customer(r.customerId), sort: (r) => names.customer(r.customerId) },
            { key: 'status', header: '상태', cell: (r) => <Status machine="request" status={r.status} /> },
            { key: 'age', header: '경과', align: 'right', sort: (r) => r.createdAt, cell: (r) => { const h = hoursBetween(r.createdAt, now); const over = r.status === 'submitted' && h >= ds.settings.requestSlaHours; return <span className={over ? 'font-bold text-danger' : ''}>{h < 24 ? `${Math.floor(h)}시간` : `${Math.floor(h / 24)}일`}{over && ' · 기준 초과'}</span>; } },
          ]}
          empty={scope.requests === 'open' ? { title: '처리할 요청이 없습니다', desc: '회신·종결된 요청은 ‘처리 완료’ 또는 ‘전체’에서 볼 수 있습니다.' } : { title: '들어온 요청이 없습니다', desc: '고객 포털에서 견적·샘플·문의를 요청하면 여기에 바로 표시됩니다.' }}
        />
      )}
      {tab === 'quotes' && (
        <DataTable<Quote>
          testId="quotes-table"
          rows={quotes.filter((q) => inScope(scope.quotes, isOpen.quotes(q)))}
          toolbar={scopeChips('quotes', quotes)}
          rowKey={(q) => q.id}
          onRowClick={(q) => router.push(href(`quotes/${q.id}`))}
          search={(q) => `${q.code} ${names.customer(q.customerId)} ${q.lines.map((l) => names.product(l.productId)).join(' ')}`}
          columns={[
            { key: 'code', header: '견적', primary: true, cell: (q) => <span className="font-medium">{q.code}</span> },
            { key: 'customer', header: '거래처', cell: (q) => names.customer(q.customerId) },
            { key: 'items', header: '품목', cell: (q) => q.lines.map((l) => `${names.productCode(l.productId)} ${l.qty.toLocaleString('ko-KR')}`).join(', ') },
            { key: 'amount', header: '금액', align: 'right', sort: (q) => q.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0), cell: (q) => (can('quotes.read') ? formatKRW(q.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0)) : '—') },
            { key: 'due', header: '약속 납기', cell: (q) => q.promisedDate ?? '—' },
            { key: 'status', header: '상태', cell: (q) => <Status machine="quote" status={q.status} /> },
          ]}
          empty={{ title: scope.quotes === 'open' ? '진행 중인 견적이 없습니다' : '견적이 없습니다' }}
        />
      )}
      {tab === 'orders' && (
        <DataTable<Order>
          testId="orders-table"
          rows={orders.filter((o) => inScope(scope.orders, isOpen.orders(o)))}
          toolbar={scopeChips('orders', orders)}
          empty={{ title: scope.orders === 'open' ? '진행 중인 주문이 없습니다' : '주문이 없습니다' }}
          rowKey={(o) => o.id}
          onRowClick={(o) => router.push(href(`orders/${o.id}`))}
          search={(o) => `${o.code} ${names.customer(o.customerId)}`}
          columns={[
            { key: 'code', header: '주문', primary: true, cell: (o) => <span className="font-medium">{o.code}{o.isReorder && <Badge className="ml-1.5" tone="accent">재주문</Badge>}{o.replacementOf && <Badge className="ml-1.5" tone="warning">클레임 대체품</Badge>}</span> },
            { key: 'customer', header: '거래처', cell: (o) => names.customer(o.customerId), sort: (o) => names.customer(o.customerId) },
            { key: 'items', header: '품목', cell: (o) => o.lines.map((l) => `${names.productCode(l.productId)} ${l.qty.toLocaleString('ko-KR')}`).join(', ') },
            { key: 'amount', header: '금액', align: 'right', sort: (o) => orderAmount(o), cell: (o) => (can('quotes.read') ? formatKRW(orderAmount(o)) : '—') },
            { key: 'due', header: '약속 납기', sort: (o) => o.promisedDate, cell: (o) => o.promisedDate },
            { key: 'status', header: '상태', cell: (o) => <Status machine="order" status={o.status} /> },
          ]}
          initialSort={{ key: 'due', dir: 'asc' }}
        />
      )}
      </ViewSplit>
    </div>
  );
}

export function RequestDetail({ id }: { id: string }) {
  const { ds, canRun, profile } = useTenant();
  const names = useNames();
  const router = useRouter();
  const href = useAxHref();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const [modal, setModal] = useState<'answer' | 'reject' | null>(null);
  const [text, setText] = useState('');
  const r = ds.requests[id];
  if (!r) return <Notice tone="warning" title="요청을 찾을 수 없습니다." />;
  const cs = requestCustomerStatus(ds, r);
  const exec = async (type: string, payload: Record<string, unknown>, ok: string, then?: (res: Record<string, unknown>) => void) => {
    const res = await run<Record<string, unknown>>(type, payload, { expectedVersions: { [r.id]: r.version } });
    if (res.ok) {
      toast(ok);
      then?.(res.result);
    }
    return res;
  };
  const isOpen = ['submitted', 'received', 'in_progress'].includes(r.status);
  return (
    <div>
      <PageHeader
        eyebrow={<AxLink to="requests">← 요청함</AxLink>}
        title={r.title}
        badge={<Status machine="request" status={r.status} />}
        desc={`${r.code} · ${names.customer(r.customerId)} · ${r.requesterName} · 고객 요청 ${formatDateTime(r.createdAt)}`}
        mobileBar
        actions={
          <>
            {r.status === 'submitted' && canRun('request.receive') && <Button size="sm" variant="secondary" loading={pending} onClick={() => exec('request.receive', { requestId: r.id }, '담당자로 접수했습니다.')} data-testid="req-receive">담당 접수</Button>}
            {isOpen && ['quote', 'reorder'].includes(r.type) && canRun('quote.createFromRequest') && !r.linkedQuoteId && (
              <Button size="sm" loading={pending} onClick={() => exec('quote.createFromRequest', { requestId: r.id }, '원가·납기를 계산해 견적 초안을 만들었습니다.', (res) => router.push(href(`quotes/${res.quoteId as string}`)))} data-testid="req-make-quote">견적 작성(자동 계산)</Button>
            )}
            {r.linkedQuoteId && <Button size="sm" variant="secondary" onClick={() => router.push(href(`quotes/${r.linkedQuoteId}`))}>견적 보기</Button>}
            {isOpen && r.type === 'sample' && canRun('sample.create') && !r.linkedSampleId && <Button size="sm" loading={pending} onClick={() => exec('sample.create', { requestId: r.id }, '샘플 준비를 시작했습니다.')} data-testid="req-sample">샘플 준비</Button>}
            {r.linkedSampleId && ds.samples[r.linkedSampleId]?.status === 'preparing' && canRun('sample.ship') && <Button size="sm" loading={pending} onClick={() => exec('sample.ship', { sampleId: r.linkedSampleId }, '샘플을 발송 처리했습니다.')} data-testid="req-sample-ship">샘플 발송</Button>}
            {r.linkedSampleId && ds.samples[r.linkedSampleId] && <RecordSampleFeedbackButton sample={ds.samples[r.linkedSampleId]} />}
            {isOpen && r.type === 'development' && profile.type === 'materials_rnd' && canRun('project.create') && !r.linkedProjectId && (
              <Button size="sm" loading={pending} onClick={() => exec('project.create', { requestId: r.id, baseFormulationId: null }, '개발 과제를 만들었습니다.', (res) => router.push(href(`rnd/${res.projectId as string}`)))} data-testid="req-project">개발 과제로 전환</Button>
            )}
            {r.linkedProjectId && <Button size="sm" variant="secondary" onClick={() => router.push(href(`rnd/${r.linkedProjectId}`))}>개발 과제 보기</Button>}
            {isOpen && canRun('request.answer') && <AiButton spot="reply" size="sm" request={{ spot: 'reply', requestId: r.id }} onInsert={(t) => { setText((cur) => appendDraft(cur, t)); setModal('answer'); }} insertLabel="회신 창에 넣기" />}
            {isOpen && canRun('request.answer') && <Button size="sm" variant="secondary" onClick={() => { setText(''); setModal('answer'); }} data-testid="req-answer">회신</Button>}
            {isOpen && canRun('request.reject') && <Button size="sm" variant="ghost" onClick={() => { setText(''); setModal('reject'); }}>반려</Button>}
          </>
        }
      />
      <ErrorBox error={error} onDismiss={clearError} />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="요청 내용" />
          <div className="space-y-4 px-5 pb-5 pt-3">
            {r.message && <p className="whitespace-pre-wrap rounded-xl bg-canvas p-3 text-[0.9rem]">{r.message}</p>}
            {r.lines.length > 0 && (
              <table className="w-full text-[0.88rem]">
                <thead className="text-left text-[0.76rem] text-muted"><tr><th className="py-1">제품</th><th className="py-1 text-right">수량</th></tr></thead>
                <tbody>{r.lines.map((l) => <tr key={l.productId} className="border-t border-line"><td className="py-2">{names.product(l.productId)} <span className="text-muted">({names.productCode(l.productId)})</span></td><td className="num py-2 text-right">{l.qty.toLocaleString('ko-KR')}개</td></tr>)}</tbody>
              </table>
            )}
            {r.requirement && (
              <div>
                <div className="mb-2 text-[0.84rem] font-bold">개발 요구조건</div>
                <KeyValue
                  items={[
                    { k: '용도', v: r.requirement.application },
                    ...(Object.entries(r.requirement.targets) as [PropertyKey, { min?: number; max?: number }][]).map(([k, v]) => ({ k: PROPERTY_META[k].label, v: formatRange(v, ` ${PROPERTY_META[k].unit}`) })),
                    { k: '희망 단가', v: r.requirement.targetPricePerKg ? `${r.requirement.targetPricePerKg.toLocaleString('ko-KR')}원/kg` : '—' },
                    { k: '연간 예상 물량', v: r.requirement.annualVolumeKg ? `${r.requirement.annualVolumeKg.toLocaleString('ko-KR')}kg` : '—' },
                    { k: '제외 조건', v: r.requirement.excludedTags.length ? r.requirement.excludedTags.map((t) => ({ tin: '주석 촉매', oxime: '옥심계', non_silicone: '비실리콘 가소제' }[t] ?? t)).join(', ') : '—' },
                  ]}
                />
              </div>
            )}
            {r.attachments.length > 0 && (
              <ul className="space-y-1 text-[0.84rem]">
                {r.attachments.map((a) => <li key={a.fileId} className="flex items-center gap-2"><Paperclip className="h-4 w-4 text-muted" /> {a.name} <span className="text-muted">({Math.round(a.size / 1024)}KB · 시연: 파일 내용은 저장하지 않음)</span></li>)}
              </ul>
            )}
            {r.answer && <Notice tone="success" title="고객에게 보낸 회신">{r.answer}</Notice>}
            {r.rejectReason && <Notice tone="danger" title="반려 사유">{r.rejectReason}</Notice>}
          </div>
        </Card>
        <Card>
          <CardHeader title="고객에게 보이는 상태" sub="내부 처리 상태에 따라 고객 화면 문구가 자동으로 바뀝니다" />
          <div className="px-5 pb-5 pt-3">
            <div className="rounded-xl border border-line bg-canvas p-4">
              <div className="text-[1.05rem] font-bold">{cs.label}</div>
              <p className="mt-1 text-[0.82rem] text-ink-2">{cs.detail}</p>
              {cs.nextAction && <p className="mt-2 text-[0.78rem] text-primary">고객 다음 행동: {cs.nextAction}</p>}
            </div>
            {/* two different moments, two different names: when the customer sent it, and when staff took it */}
            <div className="mt-4"><KeyValue cols={1} items={[{ k: '고객 요청 시각', v: formatDateTime(r.createdAt) }, { k: '담당 접수 시각', v: r.receivedAt ? formatDateTime(r.receivedAt) : '아직 접수 전' }, { k: '응답 기한', v: r.dueBy ? formatDateTime(r.dueBy) : '—' }, { k: '담당자', v: names.member(r.assigneeId) }, { k: '희망 납기', v: r.requestedDueDate ?? '—' }]} /></div>
          </div>
        </Card>
      </div>
      <Modal
        open={modal !== null}
        onClose={() => setModal(null)}
        title={modal === 'answer' ? '고객에게 회신' : '요청 반려'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setModal(null)}>취소</Button>
            <Button
              loading={pending}
              disabled={text.trim().length < 2}
              variant={modal === 'reject' ? 'danger' : 'primary'}
              onClick={async () => {
                const res = await exec(modal === 'answer' ? 'request.answer' : 'request.reject', modal === 'answer' ? { requestId: r.id, answer: text } : { requestId: r.id, reason: text }, modal === 'answer' ? '회신을 보냈습니다. 고객 화면에 바로 표시됩니다.' : '반려했습니다.');
                if (res.ok) setModal(null);
              }}
            >
              {modal === 'answer' ? '회신 보내기' : '반려'}
            </Button>
          </>
        }
      >
        <Field label={modal === 'answer' ? '회신 내용' : '반려 사유(고객에게 표시)'} required>
          <Textarea value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
      </Modal>
    </div>
  );
}
