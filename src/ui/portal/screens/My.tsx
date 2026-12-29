'use client';

import { RequestFiles } from '../../components/RequestFiles';
import { ViewSplit } from '../../shell/ViewMode';
import Link from 'next/link';
import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { CheckCircle2, Circle, RefreshCw, Truck } from 'lucide-react';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Notice, Progress, Tabs, Textarea, cx, type Tone } from '../../components/ui';
import { Modal, useToast } from '../../components/overlay';
import { usePortalHref } from '../PortalShell';
import { ClaimReportButton } from '../../components/ClaimReport';
import { CLAIM_CUSTOMER_STATUS, CLAIM_REASON_LABEL, CLAIM_REMEDY_LABEL } from '@/domain/claims';
import { CONSENT_METHOD_LABEL, shipProgress } from '@/domain/shipping';
import { SAMPLE_ASPECTS, aspectsFor, sampleGoesToResearch, type SampleAspect } from '@/domain/sampleFeedback';
import { SampleAspectPicker } from '../../components/SampleAspectPicker';
import { isQuoteExpired, orderCustomerStatus, quoteCustomerStatus, requestCustomerStatus, sampleCustomerStatus, type CustomerTone } from '@/domain/customerStatus';
import { formatDateTime, formatLocalDate, toLocalDate } from '@/domain/calendar';
import { executableSteps } from '@/domain/engines/scheduling';
import { formatKRW } from '@/domain/money';
import { useFollowUrlTab } from '../../shell/hooks';

export const TONE: Record<CustomerTone, Tone> = { neutral: 'neutral', progress: 'primary', action: 'accent', done: 'success', stopped: 'neutral' };
type TabKey = 'requests' | 'quotes' | 'orders' | 'samples' | 'claims';

export function MyPage({ initialTab }: { initialTab?: TabKey }) {
  const { ds, member, now } = useTenant();
  const today = toLocalDate(now);
  const href = usePortalHref();
  const sp = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const [tab, setTab] = useState<TabKey>((sp.get('tab') as TabKey) || initialTab || 'requests');
  useFollowUrlTab<TabKey>(sp.get('tab'), ['requests', 'quotes', 'orders', 'samples', 'claims'], initialTab || 'requests', tab, setTab);
  const [openReq, setOpenReq] = useState(sp.get('tab') ? 1 : 0);
  const [decline, setDecline] = useState<{ id: string; reason: string; revise: boolean } | null>(null);
  const [confirmQuote, setConfirmQuote] = useState<string | null>(null);
  const [reorderDraft, setReorderDraft] = useState<{ orderId: string; lines: { productId: string; qty: number }[]; due: string } | null>(null);
  const [feedback, setFeedback] = useState<{ id: string; ok: boolean; note: string; aspects: SampleAspect[] } | null>(null);
  const feedbackSample = feedback ? ds.samples[feedback.id] : undefined;
  const me = member.customerId ? ds.customers[member.customerId] : null;
  const requests = Object.values(ds.requests).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const quotes = Object.values(ds.quotes).sort((a, b) => (b.sentAt ?? '').localeCompare(a.sentAt ?? ''));
  const orders = Object.values(ds.orders).sort((a, b) => b.placedAt.localeCompare(a.placedAt));
  const samples = Object.values(ds.samples).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); // newest first — the one awaiting an answer is on top
  async function reorder() {
    if (!reorderDraft) return;
    const o = ds.orders[reorderDraft.orderId];
    const r = await run<{ requestId: string }>('request.submit', { type: 'reorder', lines: reorderDraft.lines.filter((l) => l.qty > 0), message: `${o.code}와 같은 품목 재주문 요청`, requestedDueDate: reorderDraft.due || null });
    if (r.ok) {
      setReorderDraft(null);
      toast('재주문을 요청했습니다. 담당자가 가격·납기를 견적으로 확정해 드립니다.');
      router.push(href(`requests/${r.result.requestId}`));
    }
  }
  const cq = confirmQuote ? ds.quotes[confirmQuote] : null;
  const cqTotal = cq ? cq.lines.reduce((a, l) => a + l.qty * l.unitPrice, 0) : 0;
  return (
    <div>
      <h1 className="text-[1.6rem] font-bold">내 요청·주문</h1>
      <p className="mt-1 text-[0.9rem] text-ink-2">{me?.name} · 진행 상태는 담당자 처리와 동시에 바뀝니다.</p>
      <div className="mt-4"><ErrorBox error={error} onDismiss={clearError} /></div>
      <ViewSplit
        storageKey="portal-my"
        openWhen={openReq}
        more={`전체 내역 보기 — 요청 ${requests.length} · 견적 ${quotes.length} · 주문 ${orders.length} · 샘플 ${samples.length}`}
        summary={(() => {
          const decide = quotes.filter((q) => q.status === 'sent' && !isQuoteExpired(q, today));
          // anything on the way: a whole order, or one part of a split delivery
          const toReceive = orders.filter((o) => ['shipped', 'partially_shipped'].includes(o.status) && o.shipmentIds.some((id) => ds.shipments[id]?.status === 'shipped'));
          const running = orders.filter((o) => ['placed', 'confirmed', 'in_production', 'ready_to_ship', 'partially_shipped'].includes(o.status) && !toReceive.includes(o));
          const activeReq = requests.filter((r) => ['submitted', 'received', 'in_progress'].includes(r.status));
          const go = (t: TabKey) => { setTab(t); setOpenReq((n) => n + 1); router.replace(href(`my?tab=${t}`), { scroll: false }); };
          return (
            <div className="mt-4 space-y-3">
              {decide.length > 0 && (
                <div className="flex flex-col gap-3 rounded-2xl border border-line bg-raised p-5 sm:flex-row sm:items-center">
                  <div className="flex-1"><div className="text-[1.05rem] font-bold">결정할 견적 {decide.length}건</div><div className="text-[0.88rem] text-ink-2">{decide[0].code} · 유효기간 {formatLocalDate(decide[0].validUntil)}</div></div>
                  <Button onClick={() => go('quotes')} data-testid="simple-my-quotes">견적 확인하기</Button>
                </div>
              )}
              {toReceive.length > 0 && (
                <div className="flex flex-col gap-3 rounded-2xl border border-line bg-raised p-5 sm:flex-row sm:items-center">
                  <div className="flex-1"><div className="text-[1.05rem] font-bold">배송 중 {toReceive.length}건</div><div className="text-[0.88rem] text-ink-2">도착하면 수령 확인을 눌러 주세요.</div></div>
                  <Button variant="secondary" onClick={() => router.push(href(`orders/${toReceive[0].id}`))}>주문 보기</Button>
                </div>
              )}
              <div className="rounded-2xl border border-line bg-raised p-5">
                <div className="text-[1.05rem] font-bold">진행 중 주문 {running.length}건</div>
                <ul className="mt-2 space-y-2">
                  {running.length === 0 && <li className="text-[0.9rem] text-ink-2">진행 중인 주문이 없습니다.</li>}
                  {running.slice(0, 3).map((o) => { const st = orderCustomerStatus(ds, o); return <li key={o.id}><Link href={href(`orders/${o.id}`)} className="block text-[0.92rem] hover:underline"><span className="flex items-center justify-between gap-2"><span>주문 {o.code}</span><Badge tone={TONE[st.tone]}>{st.label}</Badge></span>{st.tone === 'action' && <span className="mt-0.5 block text-[0.8rem] text-warning" data-testid="simple-order-notice">{st.detail}</span>}</Link></li>; })}
                </ul>
              </div>
              {activeReq.length > 0 && (
                <div className="rounded-2xl border border-line bg-raised p-5" data-testid="simple-my-requests">
                  <div className="flex items-center justify-between gap-2"><div className="text-[1.05rem] font-bold">진행 중 요청 {activeReq.length}건</div><Button size="sm" variant="secondary" onClick={() => go('requests')}>요청 전체 보기</Button></div>
                  <ul className="mt-2 space-y-2">
                    {activeReq.slice(0, 3).map((r) => { const st = requestCustomerStatus(ds, r); return <li key={r.id}><Link href={href(`requests/${r.id}`)} className="block text-[0.92rem] hover:underline"><span className="flex items-center justify-between gap-2"><span className="min-w-0 truncate">{r.title}</span><Badge tone={TONE[st.tone]}>{st.label}</Badge></span>{st.detail && <span className="mt-0.5 block text-[0.8rem] text-ink-2">{st.detail}</span>}</Link></li>; })}
                  </ul>
                </div>
              )}
            </div>
          );
        })()}
      >
      <div className="mt-4">
        <Tabs value={tab} onChange={(v) => { setTab(v); router.replace(href(`my?tab=${v}`), { scroll: false }); }} tabs={[{ value: 'requests', label: '요청', count: requests.length }, { value: 'quotes', label: '견적', count: quotes.filter((q) => q.status === 'sent').length }, { value: 'orders', label: '주문·배송', count: orders.filter((o) => !['closed', 'cancelled'].includes(o.status)).length }, { value: 'samples', label: '샘플', count: samples.length }, { value: 'claims', label: '품질 문의', count: Object.values(ds.claims).filter((c) => c.status === 'open' || c.status === 'investigating').length }]} />
      {tab === 'claims' && <PortalClaimList />}
      </div>
      {tab === 'requests' && (
        <ul className="space-y-2" data-testid="my-requests">
          {requests.length === 0 && <EmptyState title="아직 요청이 없습니다" action={<Link className="text-primary underline" href={href('request/quote')}>견적 요청하기</Link>} />}
          {requests.map((r) => {
            const s = requestCustomerStatus(ds, r);
            return (
              <li key={r.id}>
                <Link href={href(`requests/${r.id}`)} className="hover-lift press block rounded-2xl border border-line bg-raised p-4">
                  <div className="flex items-start justify-between gap-2"><span className="min-w-0 font-bold">{r.title}</span><span className="shrink-0"><Badge tone={TONE[s.tone]}>{s.label}</Badge></span></div>
                  <div className="mt-1 text-[0.78rem] text-muted">{r.code} · {formatDateTime(r.createdAt)}</div>
                  <div className="mt-2"><Progress value={s.progress} label="진행률" /></div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {tab === 'quotes' && (
        <div className="space-y-3" data-testid="my-quotes">
          {quotes.length === 0 && <EmptyState title="받은 견적이 없습니다" />}
          {quotes.map((q) => {
            const s = quoteCustomerStatus(q, today);
            const expired = isQuoteExpired(q, today);
            const total = q.lines.reduce((a, l) => a + l.qty * l.unitPrice, 0);
            return (
              <Card key={q.id} className={cx('p-5', q.status === 'sent' && 'border-accent/50')}>
                <div className="flex items-start justify-between gap-2"><div className="min-w-0 font-bold">견적 {q.code}</div><span className="shrink-0"><Badge tone={TONE[s.tone]}>{s.label}</Badge></span></div>
                <ul className="mt-2 space-y-1 text-[0.86rem]">{q.lines.map((l) => <li key={l.productId} className="flex justify-between gap-2"><span>{ds.products[l.productId]?.name ?? '제품'}</span><span className="num">{l.qty.toLocaleString('ko-KR')}개 × {l.unitPrice.toLocaleString('ko-KR')}원</span></li>)}</ul>
                <div className="mt-2 flex flex-wrap justify-between gap-2 border-t border-line pt-2 text-[0.86rem]"><span className="text-muted">납기 {formatLocalDate(q.promisedDate)} · 유효기간 {formatLocalDate(q.validUntil)}</span><span className="num font-bold">합계 {formatKRW(total)} (VAT 별도)</span></div>
                {q.customerNote && <p className="mt-2 text-[0.8rem] text-ink-2">안내: {q.customerNote}</p>}
                {q.status === 'sent' && expired && (
                  <div className="mt-3 flex flex-wrap items-center gap-2" data-testid={`expired-${q.id}`}>
                    <span className="text-[0.84rem] text-ink-2">유효기간이 지나 이 견적으로는 발주할 수 없습니다.</span>
                    <Button variant="secondary" onClick={() => router.push(href(`request/quote${q.lines[0] ? `?product=${q.lines[0].productId}` : ''}`))}>다시 견적 요청</Button>
                  </div>
                )}
                {q.status === 'sent' && !expired && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button onClick={() => setConfirmQuote(q.id)} data-testid={`accept-${q.id}`}>이 견적으로 발주</Button>
                    <Button variant="secondary" onClick={() => setDecline({ id: q.id, reason: '', revise: true })} data-testid={`decline-${q.id}`}>수정 요청·거절</Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
      {tab === 'orders' && (
        <ul className="space-y-2" data-testid="my-orders">
          {orders.length === 0 && <EmptyState title="주문 내역이 없습니다" />}
          {orders.map((o) => {
            const s = orderCustomerStatus(ds, o);
            return (
              <li key={o.id} className="rounded-2xl border border-line bg-raised p-4">
                <Link href={href(`orders/${o.id}`)} className="block">
                  <div className="flex items-start justify-between gap-2"><span className="min-w-0 font-bold">주문 {o.code}</span><span className="shrink-0"><Badge tone={TONE[s.tone]}>{s.label}</Badge></span></div>
                  <div className="mt-1 text-[0.8rem] text-ink-2">{o.lines.map((l) => `${ds.products[l.productId]?.name ?? ''} ${l.qty.toLocaleString('ko-KR')}개`).join(', ')}</div>
                  <div className="mt-2"><Progress value={s.progress} label="진행률" tone={s.tone === 'done' ? 'success' : 'primary'} /></div>
                  <div className="mt-1 text-[0.76rem] text-muted">{s.detail}</div>
                </Link>
                {['delivered', 'closed'].includes(o.status) && <Button className="mt-3" size="sm" variant="secondary" icon={<RefreshCw className="h-4 w-4" />} onClick={() => setReorderDraft({ orderId: o.id, lines: o.lines.map((l) => ({ productId: l.productId, qty: l.qty })), due: '' })} data-testid={`reorder-${o.id}`}>같은 품목으로 재주문 요청</Button>}
              </li>
            );
          })}
        </ul>
      )}
      {tab === 'samples' && (
        <ul className="space-y-2">
          {samples.length === 0 && <EmptyState title="샘플 요청이 없습니다" action={<Link className="text-primary underline" href={href('request/sample')}>샘플 요청</Link>} />}
          {samples.map((s) => {
            const st = sampleCustomerStatus(s);
            return (
              <li key={s.id} className="rounded-2xl border border-line bg-raised p-4">
                <div className="flex items-start justify-between gap-2"><span className="min-w-0 font-bold">{s.code} · {ds.products[s.productId ?? '']?.name ?? '개발 샘플'} {s.qty}개</span><span className="shrink-0"><Badge tone={TONE[st.tone]}>{st.label}</Badge></span></div>
                <div className="text-[0.8rem] text-muted">{st.detail}</div>
                {s.status === 'feedback_received' && ((s.aspects?.length ?? 0) > 0 || s.feedbackNote) && (
                  <div className="mt-2 rounded-xl bg-canvas p-3 text-[0.8rem] text-ink-2" data-testid={`sample-sent-${s.id}`}>
                    <div className="font-bold text-ink">{s.feedbackSource ? `전해 주신 평가 — ${s.feedbackSource.contact}님(${CONSENT_METHOD_LABEL[s.feedbackSource.method]}), 담당자가 기록` : '보내신 평가'}</div>
                    {(s.aspects?.length ?? 0) > 0 && <div>{s.aspects!.map((a) => SAMPLE_ASPECTS[a].label).join(' · ')}</div>}
                    {s.feedbackNote && <div className="mt-0.5 whitespace-pre-wrap">{s.feedbackNote}</div>}
                    <div className="mt-1 text-muted">{sampleGoesToResearch(ds, s) ? '연구 담당자에게 전달되어 다음 시험에서 이 항목을 확인합니다(결과를 미리 약속하지는 않습니다).' : '영업 담당자가 확인한 뒤 연락드립니다.'}</div>
                  </div>
                )}
                {s.status === 'shipped' && <div className="mt-3 flex gap-2"><Button size="sm" onClick={() => setFeedback({ id: s.id, ok: true, note: '', aspects: [] })} data-testid={`sample-ok-${s.id}`}>적합 회신</Button><Button size="sm" variant="secondary" onClick={() => setFeedback({ id: s.id, ok: false, note: '', aspects: [] })} data-testid={`sample-ng-${s.id}`}>부적합 회신</Button></div>}
              </li>
            );
          })}
        </ul>
      )}
      <Modal open={!!cq} onClose={() => setConfirmQuote(null)} title="발주 내용을 확인해 주세요" size="sm" testId="accept-sheet" footer={<><Button variant="secondary" onClick={() => setConfirmQuote(null)}>취소</Button><Button loading={pending} onClick={() => cq && run<{ orderId: string }>('quote.accept', { quoteId: cq.id }, { expectedVersions: { [cq.id]: cq.version } }).then((r) => { if (r.ok) { setConfirmQuote(null); toast('발주했습니다. 생산 일정이 확정되면 알려드립니다.'); router.push(href(`orders/${r.result.orderId}`)); } })} data-testid="accept-confirm">발주 확정</Button></>}>
        {cq && (
          <div className="space-y-2 text-[0.88rem]">
            <ul className="space-y-1">{cq.lines.map((l) => <li key={l.productId} className="flex justify-between gap-2"><span>{ds.products[l.productId]?.name ?? '제품'}</span><span className="num">{l.qty.toLocaleString('ko-KR')}개 × {l.unitPrice.toLocaleString('ko-KR')}원</span></li>)}</ul>
            <div className="space-y-0.5 border-t border-line pt-2">
              <div className="flex justify-between"><span className="text-muted">공급가액</span><span className="num">{formatKRW(cqTotal)}</span></div>
              <div className="flex justify-between"><span className="text-muted">부가세(10%)</span><span className="num">{formatKRW(Math.round(cqTotal * 0.1))}</span></div>
              <div className="flex justify-between font-bold"><span>합계(VAT 포함)</span><span className="num">{formatKRW(cqTotal + Math.round(cqTotal * 0.1))}</span></div>
            </div>
            <p className="text-[0.8rem] text-ink-2">약속 납기 {formatLocalDate(cq.promisedDate)} · 발주하면 주문이 생성되며, 생산 시작 전까지 취소를 요청할 수 있습니다.</p>
          </div>
        )}
      </Modal>
      <Modal open={!!reorderDraft} onClose={() => setReorderDraft(null)} title="재주문 요청" size="sm" testId="reorder-sheet" footer={<><Button variant="secondary" onClick={() => setReorderDraft(null)}>취소</Button><Button loading={pending} disabled={!reorderDraft || reorderDraft.lines.every((l) => l.qty <= 0)} onClick={reorder} data-testid="reorder-confirm">요청 보내기</Button></>}>
        {reorderDraft && (
          <div className="space-y-3 text-[0.88rem]">
            {reorderDraft.lines.map((l, i) => (
              <Field key={l.productId} label={`${ds.products[l.productId]?.name ?? '제품'} 수량(개)`} htmlFor={`ro-${i}`}>
                <input id={`ro-${i}`} inputMode="numeric" className="h-11 w-full rounded-xl border border-line bg-surface px-3 num" value={l.qty} onChange={(e) => setReorderDraft((d) => d && { ...d, lines: d.lines.map((x, j) => (j === i ? { ...x, qty: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 } : x)) })} />
              </Field>
            ))}
            <Field label="희망 납기(선택)" htmlFor="ro-due"><input id="ro-due" type="date" className="h-11 w-full rounded-xl border border-line bg-surface px-3" value={reorderDraft.due} onChange={(e) => setReorderDraft((d) => d && { ...d, due: e.target.value })} /></Field>
            <p className="text-[0.8rem] text-ink-2">이전 주문과 같은 가격이 보장되지는 않습니다. 담당자가 현재 원가·일정으로 견적을 보내 드리면, 그 견적으로 발주를 확정합니다.</p>
          </div>
        )}
      </Modal>
      <Modal open={!!decline} onClose={() => setDecline(null)} title="견적 수정 요청·거절" size="sm" footer={<><Button variant="secondary" onClick={() => setDecline(null)}>취소</Button><Button loading={pending} disabled={!decline || decline.reason.trim().length < 2} onClick={async () => { if (!decline) return; const r = await run('quote.decline', { quoteId: decline.id, reason: decline.reason, wantsRevision: decline.revise }); if (r.ok) { setDecline(null); toast(decline.revise ? '수정 견적을 요청했습니다.' : '견적을 거절했습니다.'); } }} data-testid="decline-save">보내기</Button></>}>
        {decline && (
          <div className="space-y-3">
            <div className="flex gap-2">{[true, false].map((b) => <button key={String(b)} onClick={() => setDecline({ ...decline, revise: b })} className={cx('press h-11 flex-1 rounded-xl border text-[0.86rem]', decline.revise === b ? 'border-primary bg-primary/10 font-bold text-primary' : 'border-line')}>{b ? '수정 견적 요청' : '거절'}</button>)}</div>
            <Field label="사유" required><Textarea value={decline.reason} onChange={(e) => setDecline({ ...decline, reason: e.target.value })} placeholder="예: 단가 조정 요청, 납기 앞당김 필요" data-testid="decline-reason" /></Field>
          </div>
        )}
      </Modal>
      <Modal open={!!feedback} onClose={() => setFeedback(null)} title={feedback?.ok ? '샘플 평가 회신 — 적합' : '샘플 평가 회신 — 부적합'} size="sm" testId="sample-feedback-sheet" footer={<><Button variant="secondary" onClick={() => setFeedback(null)}>취소</Button><Button loading={pending} disabled={!!feedback && ((!feedback.ok && feedback.aspects.length === 0 && feedback.note.trim().length < 2) || (feedback.aspects.includes('other') && feedback.note.trim().length < 2))} onClick={async () => { if (!feedback) return; const r = await run<{ toResearch: boolean }>('sample.feedback', { sampleId: feedback.id, feedback: feedback.ok ? 'approved' : 'rejected', note: feedback.note, aspects: feedback.aspects }); if (r.ok) { setFeedback(null); toast(r.result?.toResearch ? '평가 결과를 보냈습니다. 연구 담당자에게 전달됩니다.' : '평가 결과를 보냈습니다. 영업 담당자가 확인한 뒤 연락드립니다.'); } }} data-testid="sample-feedback-send">보내기</Button></>}>
        {feedback && (
          <div className="space-y-3">
            <SampleAspectPicker options={feedbackSample ? feedbackSample.portalHints?.aspects ?? aspectsFor(ds, feedbackSample) : []} value={feedback.aspects} onChange={(aspects) => setFeedback({ ...feedback, aspects })} legend={feedback.ok ? '아쉬운 점이 있었나요? (선택)' : '어떤 점이 맞지 않았나요? (해당하는 것 모두)'} />
            <Field label={feedback.aspects.includes('other') || (!feedback.ok && feedback.aspects.length === 0) ? '평가 의견 (필수)' : '평가 의견(선택)'}><Textarea value={feedback.note} onChange={(e) => setFeedback({ ...feedback, note: e.target.value })} placeholder="예: 시험 부위, 사용 조건, 기존 제품과 비교한 느낌" data-testid="sample-feedback-note" /></Field>
            <p className="text-[0.76rem] text-muted">{feedbackSample && (feedbackSample.portalHints?.toResearch ?? sampleGoesToResearch(ds, feedbackSample)) ? '고르신 항목은 연구 담당자에게 그대로 전달되어 다음 시험에서 확인할 항목이 됩니다.' : '고르신 항목은 영업 담당자에게 전달되고, 확인한 뒤 연락드립니다.'} 결과를 미리 약속하지는 않습니다.</p>
          </div>
        )}
      </Modal>
      </ViewSplit>
    </div>
  );
}

export function PortalOrderDetail({ id }: { id: string }) {
  const { ds } = useTenant();
  const href = usePortalHref();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const o = ds.orders[id];
  if (!o) return <NotFound what="주문" />;
  const s = orderCustomerStatus(ds, o);
  const steps = executableSteps(ds);
  const prog0 = (x: typeof o) => shipProgress(ds, x);
  const wos = Object.values(ds.workOrders).filter((w) => w.allocations.some((a) => a.orderId === o.id));
  // after a split delivery the steps show the REMAINDER: its open work orders, or "not started" if none is open yet
  // (red team: every step looked done while the rest was not made). Stock the customer cannot see is not assumed.
  const openWos = wos.filter((w) => !['completed', 'cancelled'].includes(w.status));
  const restWaiting = o.status === 'partially_shipped' && openWos.length === 0 && prog0(o).prepared === 0;
  const idx = o.status === 'partially_shipped'
    ? openWos.length ? Math.min(...openWos.map((w) => w.currentStepIndex)) : restWaiting ? 0 : steps.length
    : wos.length ? Math.min(...wos.map((w) => (w.status === 'completed' ? steps.length : w.currentStepIndex))) : -1;
  // a shipment that was picked and then undone never left the plant: the customer does not need it
  const shipments = Object.values(ds.shipments).filter((x) => x.orderId === o.id && x.status !== 'cancelled');
  // split delivery (B-03): say exactly what left and what is still coming
  const prog = prog0(o);
  const nf = (v: number) => v.toLocaleString('ko-KR');
  const coas = Object.values(ds.inspections).filter((i) => shipments.some((sh) => sh.lines.some((l) => l.lotNo === i.lotNo)));
  const timeline = [
    { label: '발주 접수', done: true, at: o.placedAt },
    { label: '주문 확정', done: !!o.confirmedAt, at: o.confirmedAt },
    ...steps.map((st, i) => ({ label: o.status === 'partially_shipped' && i === 0 ? `${st.name} (남은 수량${restWaiting ? ' — 생산·재고 확인 중' : ''})` : st.name, done: idx > i, at: null as string | null, current: idx === i && (o.status === 'in_production' || (o.status === 'partially_shipped' && openWos.length > 0)) })),
    { label: o.status === 'partially_shipped' ? `출하 ${nf(prog.shipped)} / ${nf(prog.ordered)}개 (남은 ${nf(prog.unshipped)}개 준비 중)` : '출하', done: !!o.shippedAt, at: o.shippedAt, current: o.status === 'partially_shipped' },
    { label: '납품 완료', done: !!o.deliveredAt, at: o.deliveredAt },
  ];
  return (
    <div className="mx-auto max-w-3xl">
      <Link href={href('my?tab=orders')} className="text-[0.84rem] text-primary">← 내 주문</Link>
      <h1 className="mt-2 text-[1.5rem] font-bold">주문 {o.code}</h1>
      <div className="mt-1 flex flex-wrap items-center gap-2"><Badge tone={TONE[s.tone]}>{s.label}</Badge><span className="text-[0.84rem] text-ink-2">{s.detail}</span></div>
      <div className="mt-4"><ErrorBox error={error} onDismiss={clearError} /></div>
      <Card className="mt-4 p-5" data-testid="order-timeline">
        <ol className="space-y-3">
          {timeline.map((t, i) => (
            <li key={i} className="flex items-center gap-3">
              {t.done ? <CheckCircle2 className="h-5 w-5 text-success" /> : 'current' in t && t.current ? <span className="h-5 w-5 animate-pulse rounded-full border-2 border-primary" /> : <Circle className="h-5 w-5 text-line" />}
              <span className={cx('text-[0.9rem]', t.done ? 'font-medium' : 'text-muted')}>{t.label}</span>
              {t.at && <span className="ml-auto text-[0.76rem] text-muted">{formatDateTime(t.at)}</span>}
            </li>
          ))}
        </ol>
      </Card>
      <Card className="mt-4 p-5">
        <div className="font-bold">주문 내용</div>
        <ul className="mt-2 space-y-1 text-[0.88rem]">{o.lines.map((l) => <li key={l.productId} className="flex justify-between"><span>{ds.products[l.productId]?.name}</span><span className="num">{l.qty.toLocaleString('ko-KR')}개 × {l.unitPrice.toLocaleString('ko-KR')}원</span></li>)}</ul>
        <div className="mt-2 text-[0.8rem] text-muted">약속 납기 {formatLocalDate(o.promisedDate)}</div>
      </Card>
      {o.remainderClosed && (
        <Card className="mt-4 p-5" data-testid="portal-rest-closed">
          <div className="font-bold">남은 {nf(o.remainderClosed.qty)}개 취소</div>
          <div className="mt-1 text-[0.84rem] text-ink-2">협의에 따라 받으신 수량으로 주문을 마쳤습니다 — {o.remainderClosed.consent.contact}님 동의({CONSENT_METHOD_LABEL[o.remainderClosed.consent.method]}, {formatDateTime(o.remainderClosed.consent.recordedAt)}). 다르게 알고 계시면 담당자에게 알려 주세요.</div>
        </Card>
      )}
      {shipments.map((sh) => (
        <Card key={sh.id} className="mt-4 p-5" data-testid="portal-shipment">
          <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2 font-bold"><Truck className="h-5 w-5 text-primary" /> 출하 {sh.code}</div><Badge tone={sh.status === 'delivered' ? 'success' : 'primary'}>{{ prepared: '출하 준비', shipped: '배송 중', delivered: '배송 완료', cancelled: '취소' }[sh.status]}</Badge></div>
          <div className="mt-1 text-[0.84rem] text-ink-2">{sh.carrier} {sh.trackingNo} · {nf(sh.lines.reduce((a, l) => a + l.qty, 0))}개 · LOT {sh.lines.map((l) => l.lotNo).join(', ')}</div>
          {sh.partial && <div className="mt-1 text-[0.8rem] text-ink-2" data-testid="portal-split-note">분할 출하{sh.consent ? ` — ${sh.consent.contact}님 동의(${CONSENT_METHOD_LABEL[sh.consent.method]}, ${formatDateTime(sh.consent.recordedAt)})` : ''}. 남은 수량은 출하되면 이 화면에 추가됩니다.</div>}
          {sh.status === 'shipped' && <Button className="mt-3" loading={pending} onClick={() => run('shipment.confirmReceipt', { shipmentId: sh.id }).then((r) => r.ok && toast('수령을 확인했습니다. 감사합니다.'))} data-testid="confirm-receipt">수령 확인</Button>}
          <div className="mt-3 flex flex-wrap items-center gap-2"><ClaimReportButton shipment={sh} /></div>
        </Card>
      ))}
      {Object.values(ds.claims).some((c) => c.orderId === o.id) && <div className="mt-4"><PortalClaimList orderId={o.id} /></div>}
      {coas.length > 0 && (
        <Card className="mt-4 p-5">
          <div className="font-bold">시험성적서(COA)</div>
          <ul className="mt-2 space-y-1 text-[0.86rem]">{coas.map((c) => <li key={c.id}><Link className="text-primary underline" href={href(`documents/coa/${c.id}`)}>{c.lotNo} 시험성적서</Link></li>)}</ul>
        </Card>
      )}
    </div>
  );
}

export function PortalRequestDetail({ id }: { id: string }) {
  const { ds } = useTenant();
  const href = usePortalHref();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const r = ds.requests[id];
  if (!r) return <NotFound what="요청" />;
  const s = requestCustomerStatus(ds, r);
  const prj = r.linkedProjectId ? ds.projects[r.linkedProjectId] : null;
  const exps = prj ? Object.values(ds.experiments).filter((e) => e.projectId === prj.id && e.status !== 'cancelled') : [];
  return (
    <div className="mx-auto max-w-3xl">
      <Link href={href('my')} className="text-[0.84rem] text-primary">← 내 요청</Link>
      <h1 className="mt-2 text-[1.5rem] font-bold">{r.title}</h1>
      <div className="mt-1 text-[0.82rem] text-muted">{r.code} · {formatDateTime(r.createdAt)}{r.requestedDueDate ? ` · 희망 납기 ${formatLocalDate(r.requestedDueDate)}` : ''}</div>
      <div className="mt-4"><ErrorBox error={error} onDismiss={clearError} /></div>
      <Card className="mt-4 p-5" data-testid="portal-request-status">
        <Badge tone={TONE[s.tone]}>{s.label}</Badge>
        <p className="mt-2 text-[0.9rem]">{s.detail}</p>
        <div className="mt-3"><Progress value={s.progress} label="진행률" /></div>
        {s.nextAction && <p className="mt-2 text-[0.82rem] text-primary">다음 행동: {s.nextAction}</p>}
        {r.linkedQuoteId && ds.quotes[r.linkedQuoteId]?.status === 'sent' && <Link className="mt-3 inline-flex h-11 items-center rounded-xl bg-primary px-4 font-bold text-on-primary" href={href('my?tab=quotes')}>견적 확인하기</Link>}
        {prj && (
          <div className="mt-4 rounded-xl bg-canvas p-3 text-[0.84rem]">
            <div className="font-medium">개발 진행: {exps.length}차 시험 진행</div>
            <div className="text-[0.78rem] text-muted">시험 세부 수치는 연구원 검토 후 기술자료로 안내됩니다.</div>
          </div>
        )}
        {['submitted', 'received'].includes(r.status) && <Button className="mt-4" variant="secondary" loading={pending} onClick={() => run('request.cancel', { requestId: r.id }, { expectedVersions: { [r.id]: r.version } }).then((x) => x.ok && toast('요청을 취소했습니다.'))} data-testid="portal-cancel">요청 취소</Button>}
      </Card>
      <Card className="mt-4 p-5">
        <div className="font-bold">요청 내용</div>
        {r.lines.length > 0 && <ul className="mt-2 space-y-1 text-[0.88rem]">{r.lines.map((l) => <li key={l.productId} className="flex justify-between"><span>{ds.products[l.productId]?.name ?? '제품'}</span><span className="num">{l.qty.toLocaleString('ko-KR')}개</span></li>)}</ul>}
        {r.message && <p className="mt-2 whitespace-pre-wrap text-[0.86rem] text-ink-2">{r.message}</p>}
        {r.answer && <Notice tone="success" title="담당자 회신">{r.answer}</Notice>}
        <RequestFiles request={r} testId="portal-request-files" />
      </Card>
    </div>
  );
}

/** A record this customer cannot see (another company's, or a wrong address): say why and give the way back. */
function NotFound({ what }: { what: '주문' | '요청' }) {
  const href = usePortalHref();
  return (
    <div className="mx-auto max-w-lg py-10" data-testid="portal-not-found">
      <Notice tone="warning" title={`${what}을(를) 찾을 수 없습니다.`}>
        주소가 잘못되었거나, 다른 회사의 {what}이라 이 계정에서는 볼 수 없습니다.
      </Notice>
      <div className="mt-4 flex flex-wrap gap-2">
        <Link href={href('my')} className="press inline-flex min-h-[44px] items-center rounded-xl bg-primary px-4 text-[0.88rem] font-bold text-on-primary" data-testid="portal-not-found-my">내 요청·주문으로</Link>
        <Link href={href('')} className="press inline-flex min-h-[44px] items-center rounded-xl border border-line px-4 text-[0.88rem]">고객 플랫폼 홈</Link>
      </div>
    </div>
  );
}

/** The customer's quality claims (own only — projection) with the state and the answer it was given. */
function PortalClaimList({ orderId }: { orderId?: string }) {
  const { ds } = useTenant();
  const href = usePortalHref();
  const list = Object.values(ds.claims).filter((c) => !orderId || c.orderId === orderId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (!list.length) return <EmptyState title="품질 문의가 없습니다" desc="받은 제품에 문제가 있으면 주문 상세의 배송 카드에서 '품질 문의·반품 요청'을 눌러 주세요." />;
  return (
    <ul className="space-y-2" data-testid="portal-claims">
      {list.map((c) => {
        const repl = c.replacementOrderId ? ds.orders[c.replacementOrderId] : undefined;
        return (
          <li key={c.id} className="rounded-2xl border border-line bg-raised p-4" data-testid={`portal-claim-${c.code}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold">{c.code} · {ds.products[c.productId]?.name ?? '제품'} {c.qty.toLocaleString('ko-KR')}개</span>
              <Badge tone={c.status === 'closed' ? 'success' : c.status === 'cancelled' ? 'neutral' : 'warning'}>{CLAIM_CUSTOMER_STATUS[c.status]}</Badge>
            </div>
            <div className="mt-1 text-[0.82rem] text-ink-2">LOT {c.lotNo} · {CLAIM_REASON_LABEL[c.reason]}{orderId ? '' : <> · <Link className="text-primary underline" href={href(`orders/${c.orderId}`)}>{ds.orders[c.orderId]?.code ?? '주문'}</Link></>}</div>
            <p className="mt-1 whitespace-pre-wrap text-[0.84rem]">{c.description}</p>
            {c.status === 'investigating' && <p className="mt-2 text-[0.82rem] text-ink-2">품질 담당자가 확인하고 있습니다.{c.returnedQty > 0 ? ` 반품 ${c.returnedQty.toLocaleString('ko-KR')}개를 받았습니다.` : ''}</p>}
            {c.status === 'closed' && (
              <div className="mt-2 rounded-xl border border-line bg-canvas p-3 text-[0.84rem]" data-testid="portal-claim-answer">
                <div className="font-semibold">안내</div>
                <p className="mt-0.5 whitespace-pre-wrap">{c.customerMessage}</p>
                {c.remedy && c.remedy !== 'none' && <div className="mt-1 text-ink-2">조치: {CLAIM_REMEDY_LABEL[c.remedy]}{repl ? <> — <Link className="text-primary underline" href={href(`orders/${repl.id}`)}>{repl.code}</Link></> : null}</div>}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
