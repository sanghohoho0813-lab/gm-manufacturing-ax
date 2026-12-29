'use client';
import type { DataSet } from '@/domain/types';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Circle, Loader2, Save, Send } from 'lucide-react';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Badge, Button, Card, CardHeader, cx, ErrorBox, Field, Input, KeyValue, Notice, PageHeader, Textarea } from '../../components/ui';
import { StackedBar } from '../../charts/charts';
import { Modal, useToast } from '../../components/overlay';
import { AxLink, Explain, Status, useAxHref, useNames } from '../common';
import { AiButton, appendDraft } from '../AiAssist';
import { quoteDecision, type QuoteDecision } from '../quoteDecision';

import type { QuoteLineAnalysis } from '@/domain/engines/quoteAnalysis';
import { quoteAnalysisFor } from '@/domain/ai/actions';
import { recordDemoAiCall } from '../../data/aiAuditStore';
import { api } from '../../live/session';
import { bpToPct, formatKRW, marginBp } from '@/domain/money';
import { formatDateTime, formatLocalDate } from '@/domain/calendar';
import { quoteCustomerStatus } from '@/domain/customerStatus';

interface LineDraft {
  productId: string;
  qty: number;
  unitPrice: number;
}

export function QuoteWorkbench({ id }: { id: string }) {
  const { ds, canRun, can, actor } = useTenant();
  const names = useNames();
  const router = useRouter();
  const href = useAxHref();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const q = ds.quotes[id];
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [promised, setPromised] = useState('');
  const [note, setNote] = useState('');
  const [custNote, setCustNote] = useState('');
  const [returnNote, setReturnNote] = useState('');
  const [modal, setModal] = useState<'return' | 'cancel' | null>(null);
  const [dueRisk, setDueRisk] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    if (!q) return;
    setLines(q.lines.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice })));
    setPromised(q.promisedDate ?? '');
    setNote(q.internalNote);
    setCustNote(q.customerNote);
  }, [q?.id, q?.version, actor.role, actor.userId]); // eslint-disable-line react-hooks/exhaustive-deps -- re-seed from the role-projected record when the role changes
  const request = q?.requestId ? ds.requests[q.requestId] : null;
  // feasibility is judged against what the CUSTOMER asked for (falls back to the promise only when no request date exists)
  const { analyses, status: analysisStatus, stale: analysisStale, refresh: refreshAnalysis, previous: previousAnalysis } = useQuoteAnalyses(q ? lines : [], request?.requestedDueDate || promised || null);
  if (!q) return <Notice tone="warning" title="견적을 찾을 수 없습니다." />;
  const editable = q.status === 'draft' && canRun('quote.update');
  const dirty = JSON.stringify(lines) !== JSON.stringify(q.lines.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice }))) || promised !== (q.promisedDate ?? '') || note !== q.internalNote || custNote !== q.customerNote;
  const total = lines.reduce((s, l) => s + l.qty * l.unitPrice, 0);
  const totalCost = q.lines.reduce((s, l) => s + l.qty * l.unitCostSnapshot, 0);
  const ev = { [q.id]: q.version };
  // the decision states margins → only for roles that may see selling margins (a researcher's prices are projected to 0)
  const decisionFor = (ls: typeof lines, as: typeof analyses) => (can('cost.read') && can('margin.read') ? quoteDecision(ls, as, ds.settings.minMarginBp, request?.requestedDueDate ? '고객 요청' : '약속', ['draft', 'pending_approval'].includes(q.status)) : null);
  const current = decisionFor(lines, analyses);
  // B-21 ①: recalculating in LIVE → the previous decision stays, marked as being for the previous quantities/prices
  const recalculating = !current && analysisStatus === 'loading' && !!previousAnalysis;
  const decision = current ?? (recalculating && previousAnalysis ? decisionFor(previousAnalysis.lines, previousAnalysis.analyses) : null);

  async function save() {
    return run('quote.update', { quoteId: q.id, lines, promisedDate: promised || null, internalNote: note, customerNote: custNote }, { expectedVersions: ev });
  }
  async function submit(acceptDueRisk = false) {
    if (dirty) {
      const s = await save();
      if (!s.ok) return;
    }
    const res = await run<{ status: string }>('quote.submit', { quoteId: q.id, acceptDueRisk });
    if (res.ok) {
      setDueRisk(null);
      toast(res.result.status === 'pending_approval' ? '마진 기준 미달로 대표 승인을 요청했습니다.' : '마진·납기 기준을 충족해 승인되었습니다.');
    } else if (res.error.code === 'DUE_CONFLICT') {
      setDueRisk(res.error.details);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow={<AxLink to="requests?tab=quotes">← 견적 목록</AxLink>}
        title={`견적 ${q.code}`}
        badge={<Status machine="quote" status={q.status} />}
        desc={`${names.customer(q.customerId)} · 작성 ${formatDateTime(q.createdAt)}${request ? ` · 요청 ${request.code}` : ''}`}
        mobileBar
        actions={
          <>
            {/* phones: the decision in one line, right above the buttons it is about (PC shows the full strip below) */}
            {decision && <div className={cx('basis-full truncate text-[0.76rem] font-medium text-ink-2 lg:hidden', recalculating && 'opacity-60')} data-testid="quote-decision-short">{recalculating ? '다시 계산 중 · ' : ''}{decision.short}</div>}
            {editable && <Button size="sm" variant="secondary" icon={<Save className="h-4 w-4" />} disabled={!dirty} loading={pending} onClick={() => save().then((r) => r.ok && toast('저장했습니다.'))} data-testid="quote-save">저장</Button>}
            {q.status === 'draft' && canRun('quote.submit') && <Button size="sm" loading={pending} onClick={() => submit(false)} data-testid="quote-submit">승인 요청·확정</Button>}
            {q.status === 'pending_approval' && canRun('quote.approve') && (
              <>
                <Button size="sm" loading={pending} onClick={() => run('quote.approve', { quoteId: q.id }, { expectedVersions: ev }).then((r) => r.ok && toast('승인했습니다.'))} data-testid="quote-approve">대표 승인</Button>
                <Button size="sm" variant="secondary" onClick={() => { setReturnNote(''); setModal('return'); }} data-testid="quote-return">반려</Button>
              </>
            )}
            {q.status === 'pending_approval' && !canRun('quote.approve') && <Badge tone="warning">대표·관리자 승인 대기 — 역할을 대표로 바꿔 승인해 보세요</Badge>}
            {q.status === 'approved' && canRun('quote.send') && <Button size="sm" icon={<Send className="h-4 w-4" />} loading={pending} onClick={() => run('quote.send', { quoteId: q.id }, { expectedVersions: ev }).then((r) => r.ok && toast('고객에게 발송했습니다. 고객 포털에 바로 표시됩니다.'))} data-testid="quote-send">고객에게 발송</Button>}
            {['sent', 'declined', 'expired'].includes(q.status) && canRun('quote.revise') && <Button size="sm" variant="secondary" loading={pending} onClick={() => run<{ quoteId: string }>('quote.revise', { quoteId: q.id }).then((r) => { if (r.ok) { toast('개정 견적을 만들었습니다.'); router.push(href(`quotes/${r.result.quoteId}`)); } })}>개정 견적</Button>}
          </>
        }
      />
      <ErrorBox error={error && error.code !== 'DUE_CONFLICT' ? error : null} onDismiss={clearError} />
      {analysisStale && (
        // LIVE: the analysis is not re-run on every data refresh (each run is an audited server call) — say so instead
        <div className="mb-4">
          <Notice tone="info" title="계산 뒤에 자료가 바뀌었습니다" action={<Button size="sm" variant="secondary" onClick={refreshAnalysis} data-testid="quote-analysis-refresh">원가·납기 다시 계산</Button>}>
            단가·재고·일정이 바뀌었을 수 있습니다. 아래 원가·납기는 이전 자료 기준입니다(저장하는 견적은 서버가 최신 자료로 다시 계산).
          </Notice>
        </div>
      )}
      {decision && <DecisionStrip decision={decision} editable={editable} recalculating={recalculating} />}
      {q.rejectNote && q.status === 'draft' && <div className="mb-4"><Notice tone="warning" title="대표 반려 의견">{q.rejectNote}</Notice></div>}
      {q.approvalReason && q.status === 'pending_approval' && <div className="mb-4"><Notice tone="warning" title="승인이 필요한 이유">{q.approvalReason}</Notice></div>}

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          {lines.map((l, i) => {
            const a = analyses[i];
            const m = a ? marginBp(l.unitPrice, a.cost.unitCost) : null;
            return (
              <Card key={l.productId} className="p-5" data-testid={`quote-line-${i}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-[1.02rem] font-bold">{names.product(l.productId)}</div>
                    <div className="text-[0.78rem] text-muted">{names.productCode(l.productId)} · {ds.products[l.productId]?.packageLabel}</div>
                  </div>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  <Field label="수량(개)" htmlFor={`qty-${i}`}>
                    <Input id={`qty-${i}`} inputMode="numeric" value={l.qty.toLocaleString('ko-KR')} disabled={!editable} onChange={(e) => setLines((s) => s.map((x, j) => (j === i ? { ...x, qty: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 } : x)))} className="num" />
                  </Field>
                  <Field label="제안 단가(원)" htmlFor={`price-${i}`} hint={a ? `목표 마진 ${bpToPct(ds.settings.targetMarginBp, 0)} 기준 권장가 ${a.suggestedPrice.toLocaleString('ko-KR')}원` : undefined}>
                    <Input id={`price-${i}`} inputMode="numeric" value={l.unitPrice.toLocaleString('ko-KR')} disabled={!editable} onChange={(e) => setLines((s) => s.map((x, j) => (j === i ? { ...x, unitPrice: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 } : x)))} className="num" data-testid={`price-input-${i}`} />
                  </Field>
                  <div className="rounded-xl bg-canvas p-3">
                    <div className="text-[0.76rem] text-muted">예상 마진</div>
                    <div className={`num text-[1.4rem] font-bold ${m !== null && m < ds.settings.minMarginBp ? 'text-danger' : 'text-ink'}`}>{bpToPct(m)}</div>
                    <div className="text-[0.72rem] text-muted">최소 기준 {bpToPct(ds.settings.minMarginBp, 0)}</div>
                  </div>
                </div>
                {editable && a && l.unitPrice !== a.suggestedPrice && <button className="mt-2 text-[0.8rem] text-primary underline" onClick={() => setLines((s) => s.map((x, j) => (j === i ? { ...x, unitPrice: a.suggestedPrice } : x)))}>권장가 적용</button>}
                {a ? (
                  <div className="mt-4 space-y-4">
                    <div>
                      <div className="mb-2 flex items-baseline justify-between text-[0.84rem]"><span className="font-medium">단위원가 {formatKRW(a.cost.unitCost)}</span><span className="text-muted">배치 {a.cost.batchQty.toLocaleString('ko-KR')}개 기준</span></div>
                      <StackedBar ariaLabel="단위원가 구성" parts={a.recipeRedacted ? [{ label: '원재료·포장재', value: a.cost.unitMaterial, className: 'bg-primary' }, { label: '가공·셋업', value: a.cost.unitConversion, className: 'bg-accent' }, { label: '불량 여유', value: a.cost.unitScrap, className: 'bg-warning' }] : [{ label: '원재료', value: a.cost.unitMaterial, className: 'bg-primary' }, { label: '포장재', value: a.cost.unitPackaging, className: 'bg-secondary' }, { label: '가공·셋업', value: a.cost.unitConversion, className: 'bg-accent' }, { label: '불량 여유', value: a.cost.unitScrap, className: 'bg-warning' }]} />
                    </div>
                    <div className="grid gap-3 md:grid-cols-3">
                      <div className={`rounded-xl border p-3 ${a.producibleNow >= l.qty ? 'border-success/30 bg-success/5' : 'border-warning/30 bg-warning/5'}`}>
                        <div className="text-[0.76rem] text-muted">현재 재고로 생산 가능</div>
                        <div className="num text-[1.15rem] font-bold">{a.producibleNow.toLocaleString('ko-KR')}개</div>
                        {a.producibleNow < l.qty && <div className="text-[0.74rem] text-warning">{a.limitingMaterialId ? `제약 원료: ${names.material(a.limitingMaterialId)}` : '부족 원료는 구매 담당 확인'}</div>}
                      </div>
                      <div className={`rounded-xl border p-3 ${a.feasibility.meetsRequest === false || !a.feasibility.shipDate ? 'border-danger/30 bg-danger/5' : 'border-line bg-canvas'}`}>
                        <div className="text-[0.76rem] text-muted">예상 출하일</div>
                        <div className="num text-[1.15rem] font-bold">{a.feasibility.shipDate ? formatLocalDate(a.feasibility.shipDate) : '계산 불가'}</div>
                        <div className="text-[0.74rem] text-muted">{!a.feasibility.shipDate ? '생산 계획 범위 안에 일정을 잡을 수 없는 수량입니다 — 수량을 나누거나 줄여 주세요' : a.feasibility.meetsRequest === false ? `${request?.requestedDueDate ? '고객 요청' : '약속'} ${formatLocalDate(a.feasibility.requestedDate)} 불가 · 긴급 시 ${a.feasibility.expedite?.shipDate ? formatLocalDate(a.feasibility.expedite.shipDate) : '-'}` : a.feasibility.requestedDate ? `${request?.requestedDueDate ? '고객 요청 납기' : '약속 납기'} ${formatLocalDate(a.feasibility.requestedDate)} 충족 가능` : '요청 납기 없음'}</div>
                      </div>
                      <div className="rounded-xl border border-line bg-canvas p-3">
                        <div className="text-[0.76rem] text-muted">통합 생산 기회</div>
                        <div className="text-[1.0rem] font-bold">{a.merge?.recommended ? `셋업 절감 ${formatKRW(a.merge.setupSavings)}` : a.merge ? '이득 없음' : '해당 없음'}</div>
                        {a.merge && !a.merge.recommended && <div className="text-[0.74rem] text-muted">{a.merge.reasons[0] ?? (!a.merge.meetsAllDueDates ? '함께 만들면 일부 주문 납기를 못 맞춤' : `셋업 절감 ${formatKRW(a.merge.setupSavings)} ≤ 보관비 ${formatKRW(a.merge.holdingCost)}`)}</div>}
                        {a.merge && <div className="text-[0.74rem] text-muted">같은 제품 확정 주문 {a.merge.lines.length - 1}건</div>}
                      </div>
                    </div>
                    {a.feasibility.shortages.length > 0 && (
                      <Notice tone="warning" title="부족 원재료">
                        {a.feasibility.shortages.map((s) => `${names.material(s.materialId)} ${s.unit === 'kg' ? `${(s.shortBy / 1000).toFixed(1)}kg` : `${s.shortBy}개`}`).join(', ')} — 입고 후 착수
                      </Notice>
                    )}
                    {a.recipeRedacted && a.materialShort && (
                      <Notice tone="warning" title="원재료 부족">
                        이 수량에는 일부 원재료가 부족해 입고 후 착수합니다(예상 출하 {a.feasibility.shipDate ? formatLocalDate(a.feasibility.shipDate) : '확인 필요'}). 품목·수량은 구매 담당에게 확인하세요.
                      </Notice>
                    )}
                    <Explain method="OPTIMIZATION" reasons={a.reasons} inputs={{ 수량: l.qty.toLocaleString('ko-KR'), ...(a.recipeRedacted ? { '원재료·포장재': formatKRW(a.cost.materialCost) } : { 원재료: formatKRW(a.cost.materialCost), 포장재: formatKRW(a.cost.packagingCost) }), 가공비: formatKRW(a.cost.conversionCost), 셋업비: formatKRW(a.cost.setupCost), '불량 여유': `${(a.cost.scrapRateBp / 100).toFixed(1)}%` }} />
                  </div>
                ) : (
                  <p className="mt-3 text-[0.8rem] text-muted" data-testid={`quote-analysis-${analysisStatus}`}>{!can('cost.read') ? '이 역할에서는 원가 정보가 표시되지 않습니다.' : analysisStatus === 'loading' ? '바뀐 수량·단가로 원가와 납기를 다시 계산하는 중…' : analysisStatus === 'busy' ? '요청이 많아 계산을 잠시 멈췄습니다. 몇 초 뒤 수량이나 단가를 다시 확인해 주세요.' : analysisStatus === 'invalid' ? '수량·단가·납기 입력값을 확인해 주세요.' : analysisStatus === 'error' ? '서버 연결 문제로 계산하지 못했습니다. 새로고침 후 다시 시도해 주세요.' : '원가를 계산할 수 없습니다(배합·구성표 확인).'}</p>
                )}
              </Card>
            );
          })}
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader title="견적 조건" action={<AiButton spot="quote" size="sm" request={() => ({ spot: 'quote', quoteId: q.id, lines, promised: promised || null })} onInsert={editable ? (t) => setCustNote((cur) => appendDraft(cur, t)) : undefined} insertLabel="고객 안내에 넣기" />} />
            <div className="space-y-3 px-5 pb-5 pt-3">
              <Field label="약속 납기" htmlFor="promised" hint={request?.requestedDueDate ? `고객 희망 납기 ${formatLocalDate(request.requestedDueDate)}` : undefined}>
                <Input id="promised" type="date" value={promised} disabled={!editable} onChange={(e) => setPromised(e.target.value)} data-testid="quote-promised" />
              </Field>
              <Field label="고객 안내(고객 화면에 표시)" htmlFor="qcust" hint="AI 견적 코멘트의 초안을 넣고 수정할 수 있습니다">
                <Textarea id="qcust" value={custNote} disabled={!editable} onChange={(e) => setCustNote(e.target.value)} data-testid="quote-customer-note" />
              </Field>
              <Field label="내부 메모(고객 비공개)" htmlFor="qnote">
                <Textarea id="qnote" value={note} disabled={!editable} onChange={(e) => setNote(e.target.value)} />
              </Field>
              <KeyValue cols={1} items={[{ k: '견적 금액', v: formatKRW(total) }, ...(can('cost.read') ? [{ k: '예상 원가(저장값)', v: formatKRW(totalCost) }, { k: '예상 마진', v: bpToPct(marginBp(total, totalCost)) }] : []), { k: '유효기간', v: formatLocalDate(q.validUntil) }, { k: '견적 차수', v: `${q.revision}차` }]} />
            </div>
          </Card>
          <Card>
            <CardHeader title="고객에게 보이는 화면" sub="원가·마진·내부 메모는 고객에게 전달되지 않습니다" />
            <div className="px-5 pb-5 pt-3">
              <div className="rounded-xl border border-line bg-canvas p-4">
                <div className="text-[0.95rem] font-bold">{['sent', 'accepted', 'declined', 'expired', 'superseded'].includes(q.status) ? quoteCustomerStatus(q).label : '아직 고객에게 보이지 않음'}</div>
                <ul className="mt-2 space-y-1 text-[0.82rem] text-ink-2">
                  {q.lines.map((l) => <li key={l.productId}>{names.product(l.productId)} · {l.qty.toLocaleString('ko-KR')}개 × {l.unitPrice.toLocaleString('ko-KR')}원</li>)}
                </ul>
                <div className="mt-2 text-[0.78rem] text-muted">납기 {formatLocalDate(q.promisedDate)} · 유효 {formatLocalDate(q.validUntil)}</div>
              </div>
              {q.status === 'sent' && <p className="mt-2 text-[0.78rem] text-muted">고객 포털 &gt; 내 요청·주문에서 수락 또는 거절할 수 있습니다.</p>}
              {q.status === 'accepted' && <Notice tone="success" title="고객이 발주했습니다"><AxLink to="requests?tab=orders">주문 목록 보기</AxLink></Notice>}
              {q.status === 'declined' && <Notice tone="danger" title="고객 거절">{q.declineReason}</Notice>}
            </div>
          </Card>
          <p className="text-[0.74rem] text-muted">처리자: {actor.name} · 같은 견적을 다른 기기에서 먼저 수정하면 저장 시 충돌을 알려 덮어쓰기를 막습니다.</p>
        </div>
      </div>

      {['draft', 'pending_approval', 'approved', 'sent'].includes(q.status) && canRun('quote.cancel') && (
        <div className="mt-6 flex flex-col gap-2 rounded-2xl border border-dashed border-line p-4 sm:flex-row sm:items-center sm:justify-between" data-testid="quote-manage">
          <p className="text-[0.82rem] text-ink-2">고객이 더 이상 진행하지 않나요? 취소하면 이 견적으로는 발주할 수 없습니다(사유 필수).</p>
          <Button size="sm" variant="ghost" onClick={() => { setReturnNote(''); setModal('cancel'); }} data-testid="quote-cancel">견적 취소</Button>
        </div>
      )}
      <Modal open={!!dueRisk} onClose={() => setDueRisk(null)} title="약속 납기 충돌" size="sm" footer={<><Button variant="secondary" onClick={() => setDueRisk(null)}>납기 다시 정하기</Button><Button variant="danger" onClick={() => submit(true)} data-testid="accept-due-risk">위험을 알고 제출</Button></>}>
        <div className="space-y-2 text-[0.88rem]">
          <p className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 text-warning" /> 현재 공정 부하·원재료 기준 예상 출하일은 <b>{String(dueRisk?.shipDate ?? '-')}</b>입니다.</p>
          {dueRisk?.expediteShipDate ? <p className="flex items-start gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 text-success" /> 최우선 생산으로 앞당기면 <b>{String(dueRisk.expediteShipDate)}</b> 출하 가능 (다른 작업 {String(dueRisk.slipped)}건 일정 영향)</p> : null}
          <p className="text-muted">납기를 조정하거나, 위험을 인지했다는 기록을 남기고 제출할 수 있습니다.</p>
        </div>
      </Modal>
      <Modal
        open={modal !== null}
        onClose={() => setModal(null)}
        title={modal === 'return' ? '견적 반려(재작성 요청)' : '견적 취소'}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModal(null)}>닫기</Button>
            <Button variant={modal === 'cancel' ? 'danger' : 'primary'} disabled={returnNote.trim().length < 2} loading={pending} onClick={async () => { const r = await run(modal === 'return' ? 'quote.returnToDraft' : 'quote.cancel', modal === 'return' ? { quoteId: q.id, note: returnNote } : { quoteId: q.id, reason: returnNote }, { expectedVersions: ev }); if (r.ok) { setModal(null); toast(modal === 'return' ? '반려했습니다.' : '취소했습니다.'); } }}>
              {modal === 'return' ? '반려' : '견적 취소'}
            </Button>
          </>
        }
      >
        <Field label={modal === 'return' ? '반려 의견' : '취소 사유'} required>
          <Textarea value={returnNote} onChange={(e) => setReturnNote(e.target.value)} data-testid="return-note" />
        </Field>
      </Modal>
    </div>
  );
}

const TONE_ICON = { ok: CheckCircle2, warn: AlertTriangle, neutral: Circle } as const;
const TONE_CLS = { ok: 'text-success', warn: 'text-warning', neutral: 'text-muted' } as const;
const TONE_WORD = { ok: '충족', warn: '확인 필요', neutral: '정보' } as const;

/** The three facts the approver decides on, side by side (icon + word + text: never colour alone). */
function DecisionStrip({ decision, editable, recalculating = false }: { decision: QuoteDecision; editable: boolean; recalculating?: boolean }) {
  return (
    <section className="mb-4 rounded-2xl border border-line bg-raised p-4 shadow-card" aria-label="결정 요약" aria-busy={recalculating} data-testid="quote-decision" data-recalculating={recalculating ? 'true' : undefined}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[0.92rem] font-bold">결정 요약</h2>
        {recalculating ? (
          <span className="inline-flex items-center gap-1.5 text-[0.76rem] font-medium text-ink-2" role="status" data-testid="quote-decision-recalculating">
            <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />다시 계산 중 — 아래는 바꾸기 전 수량·단가 기준
          </span>
        ) : (
          <span className="text-[0.72rem] text-muted">원가·납기 엔진 계산값{editable ? ' · 수량·단가를 바꾸면 바로 다시 계산' : ''}</span>
        )}
      </div>
      <ul className={cx('grid gap-2 md:grid-cols-3 transition-opacity', recalculating && 'opacity-60')}>
        {decision.items.map((it) => {
          const I = TONE_ICON[it.tone];
          return (
            <li key={it.key} className="flex items-start gap-2 rounded-xl bg-canvas p-3" data-testid={`quote-decision-${it.key}`} data-tone={it.tone}>
              <I className={cx('mt-0.5 h-4 w-4 shrink-0', TONE_CLS[it.tone])} aria-hidden />
              <div className="min-w-0">
                <div className="text-[0.76rem] font-bold text-ink-2">{it.label} <span className={cx('font-medium', TONE_CLS[it.tone])}>· {TONE_WORD[it.tone]}</span></div>
                <div className="num text-[0.86rem] leading-snug">{it.text}</div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Quote line analyses. DEMO: computed in the browser over the isolated demo data. LIVE: computed on
 * the SERVER with full data (debounced), so roles without material-price access still get correct
 * costs and dates — and never receive per-material prices or recipe lines.
 */
/** Wait until typing pauses this long before analysing: "1", "10", "100" on the way to 1000 are not questions. */
const SETTLE_MS = 700;
type AnalysisStatus = 'ready' | 'loading' | 'busy' | 'invalid' | 'error';
/** Fingerprint of what a quote analysis reads: products, formulations, materials, work orders, stock movements, settings. */
function analysisInputsRev(ds: DataSet): string {
  const maxU = (c: Record<string, { updatedAt: string }>) => Object.values(c).reduce((m, x) => (x.updatedAt > m ? x.updatedAt : m), '');
  return [maxU(ds.products), maxU(ds.formulations), maxU(ds.materials), maxU(ds.workOrders), Object.keys(ds.workOrders).length, ds.ledger.length, JSON.stringify(ds.settings)].join('|');
}

function useQuoteAnalyses(lines: { productId: string; qty: number; unitPrice: number }[], requestedDate: string | null): { analyses: (QuoteLineAnalysis | null)[]; status: AnalysisStatus; stale: boolean; refresh: () => void; previous: { lines: { productId: string; qty: number; unitPrice: number }[]; analyses: (QuoteLineAnalysis | null)[] } | null } {
  const { mode, engineDs, actor, now, can, ds } = useTenant();
  const norm = lines.map((l) => ({ productId: l.productId, qty: Math.max(1, Math.round(l.qty) || 1), unitPrice: Math.max(0, Math.round(l.unitPrice) || 0) }));
  const key = JSON.stringify([norm, requestedDate]);
  const allowed = can('cost.read') && can('quotes.read');
  const local = useMemo(() => {
    if (mode === 'LIVE' || !allowed || !norm.length) return [];
    try {
      return quoteAnalysisFor(engineDs, actor, now, { lines: norm, requestedDate });
    } catch {
      return norm.map(() => null);
    }
  }, [mode, allowed, engineDs, actor, now, key]); // eslint-disable-line react-hooks/exhaustive-deps
  // B-16: DEMO records the analysis call like the server does, once the inputs settle (same debounce)
  useEffect(() => {
    if (mode === 'LIVE' || !allowed || !norm.length) return;
    const t = setTimeout(() => recordDemoAiCall(actor, 'quote_analysis', { lines: norm }, local.every((x) => x === null) ? 'invalid' : 'ok'), SETTLE_MS);
    return () => clearTimeout(t);
  }, [mode, allowed, key, actor.userId]); // eslint-disable-line react-hooks/exhaustive-deps
  // the server result is tagged with the inputs it was computed for — a result for OLD inputs is never shown
  const [remote, setRemote] = useState<{ key: string; rev: string; lines: { productId: string; qty: number; unitPrice: number }[]; analyses: (QuoteLineAnalysis | null)[]; status: AnalysisStatus } | null>(null);
  // only data the analysis reads counts (red team: saving the quote itself, or someone answering a request, showed
  // "data changed" and invited extra audited calls)
  const inputsRev = useMemo(() => analysisInputsRev(ds), [ds]);
  const [nonce, setNonce] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    if (mode !== 'LIVE' || !allowed || !norm.length) return;
    const id = ++seq.current;
    const rev = inputsRev;
    const t = setTimeout(async () => {
      try {
        const r = await api<{ analyses: (QuoteLineAnalysis | null)[] }>('POST', 'analyze/quote', { tenant: ds.meta.slug, lines: norm, requestedDate });
        if (id !== seq.current) return;
        if (r.status === 200 && r.body.ok) setRemote({ key, rev, lines: norm, analyses: r.body.analyses, status: 'ready' });
        else setRemote({ key, rev, lines: norm, analyses: norm.map(() => null), status: r.status === 429 ? 'busy' : r.status === 400 ? 'invalid' : 'error' });
      } catch {
        if (id === seq.current) setRemote({ key, rev, lines: norm, analyses: norm.map(() => null), status: 'error' });
      }
    }, SETTLE_MS);
    return () => clearTimeout(t);
    // not re-run on every data refresh (ds.meta.revision): each run is an audited server call, and a page left
    // open would log calls nobody made (red team round 6); the analysis re-runs when the inputs change, and the
    // screen says when the data changed since (re-review) with a button to re-run on purpose
  }, [mode, allowed, key, ds.meta.slug, nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => setNonce((n) => n + 1);
  if (mode !== 'LIVE') return { analyses: local, status: 'ready', stale: false, refresh, previous: null };
  // B-21 ①: while the server recalculates, the last result stays available WITH the inputs it was computed for —
  // the screen keeps the decision in place, dimmed and labelled, instead of letting it vanish and jump back
  const previous = remote?.status === 'ready' && remote.lines.length === norm.length ? { lines: remote.lines, analyses: remote.analyses } : null;
  if (!remote || remote.key !== key) return { analyses: norm.map(() => null), status: 'loading', stale: false, refresh, previous };
  return { analyses: remote.analyses, status: remote.status, stale: remote.status === 'ready' && remote.rev !== inputsRev, refresh, previous: null };
}
