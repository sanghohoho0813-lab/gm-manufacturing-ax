'use client';
import { useEffect, useMemo, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { useCommand, useTenant } from '../data/TenantProvider';
import { Badge, Button, Card, ErrorBox, Field, Input, Notice, Select, Textarea, cx } from '../components/ui';
import { Modal, useToast } from '../components/overlay';
import { AxLink, Status, useNames } from './common';
import { CLAIM_CAUSES, CLAIM_CAUSE_LABEL, CLAIM_REASON_LABEL, CLAIM_REMEDIES, CLAIM_REMEDY_LABEL, activeClaims, claimTrace, unreturnedFor } from '@/domain/claims';
import { CONSENT_METHOD_LABEL } from '@/domain/shipping';
import { toLocalDate, formatLocalDate } from '@/domain/calendar';
import { formatKRW } from '@/domain/money';
import type { Claim, ClaimCause, ClaimRemedy } from '@/domain/types';

/**
 * Quality claims (B-03, round 6) — the quality tab. Open claims first (oldest first), then those under
 * investigation. The detail sheet shows the LOT trace (records only — it does not decide a cause) and the
 * next action for the claim's state. Same component on PC and phone (cards, 44px controls).
 */
export function ClaimsPanel({ focusId }: { focusId?: string | null }) {
  const { ds } = useTenant();
  const names = useNames();
  const [all, setAll] = useState(false);
  const [openId, setOpenId] = useState<string | null>(focusId && ds.claims[focusId] ? focusId : null);
  const list = useMemo(() => (all ? Object.values(ds.claims).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : activeClaims(ds)), [ds, all]);
  const open = openId ? ds.claims[openId] : undefined;
  return (
    <div className="space-y-3" data-testid="claims-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[0.84rem] text-ink-2">고객이 받은 제품의 품질 문제와 반품입니다. 조사 → 반품 입고 → 처리 결정 순서로 진행합니다.</p>
        <Button size="sm" variant="secondary" onClick={() => setAll(!all)} data-testid="claims-show-all">{all ? '처리할 것만 보기' : '지난 클레임 포함'}</Button>
      </div>
      {list.length === 0 && <Card className="p-5 text-[0.86rem] text-ink-2" data-testid="claims-empty">{all ? '기록된 클레임이 없습니다.' : '처리할 클레임이 없습니다.'}</Card>}
      {list.map((c) => (
        <button key={c.id} type="button" onClick={() => setOpenId(c.id)} className="press block w-full rounded-2xl border border-line bg-raised p-4 text-left" data-testid={`claim-${c.code}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">{c.code}</span>
            <Status machine="claim" status={c.status} />
            {c.lotHold && <Badge tone="danger" icon={<ShieldAlert className="h-3.5 w-3.5" aria-hidden />}>LOT 출하 보류</Badge>}
            <span className="ml-auto text-[0.78rem] text-muted">{formatLocalDate(toLocalDate(c.createdAt))} 접수</span>
          </div>
          <div className="mt-1 text-[0.9rem]">{names.customer(c.customerId)} · {names.product(c.productId)} {c.qty.toLocaleString('ko-KR')}개</div>
          <div className="mt-0.5 text-[0.8rem] text-ink-2">{CLAIM_REASON_LABEL[c.reason]} · LOT {c.lotNo}{c.reportSource ? ` · ${CONSENT_METHOD_LABEL[c.reportSource.method]}로 받음(${c.reportSource.contact})` : ' · 고객이 직접 접수'}</div>
          <div className="mt-0.5 line-clamp-1 text-[0.8rem] text-muted">{c.description}</div>
        </button>
      ))}
      {open && <ClaimSheet claim={open} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function ClaimSheet({ claim: c, onClose }: { claim: Claim; onClose: () => void }) {
  const { ds, canRun, can } = useTenant();
  const names = useNames();
  const toast = useToast();
  const { run, pending, error, clearError } = useCommand();
  const trace = useMemo(() => claimTrace(ds, c), [ds, c]);
  const [hold, setHold] = useState(true);
  const [ret, setRet] = useState('');
  const [f, setF] = useState<{ cause: ClaimCause | ''; finding: string; message: string; restock: string; scrap: string; remedy: ClaimRemedy | ''; credit: string; replaceDate: string; lotAction: 'release' | 'scrap' | '' }>({ cause: '', finding: '', message: '', restock: '0', scrap: String(c.returnedQty), remedy: '', credit: '', replaceDate: '', lotAction: '' });
  const order = ds.orders[c.orderId];
  const unitPrice = Math.max(0, ...(order?.lines ?? []).filter((l) => l.productId === c.productId).map((l) => l.unitPrice));
  const creditCap = unitPrice * c.qty;
  // a LOT already judged defective / scrapped by an earlier claim, or scrapped now, takes nothing back (server rule)
  const condemned = Object.values(ds.claims ?? {}).some((x) => x.id !== c.id && x.status === 'closed' && x.productId === c.productId && x.lotNo === c.lotNo && (x.cause === 'process' || x.cause === 'material' || x.lotAction === 'scrap'));
  const defect = f.cause === 'process' || f.cause === 'material' || condemned || f.lotAction === 'scrap';
  const mayCredit = can('quotes.read');
  const restockN = Number(f.restock) || 0;
  const scrapN = Number(f.scrap) || 0;
  const [unreturnedAck, setUnreturnedAck] = useState(false);
  // (re-review) a confirmation is for one returned count — a new count asks again
  useEffect(() => setUnreturnedAck(false), [c.returnedQty]);
  const closeInvalid = (c.returnedQty > 0 && unreturnedFor(c) > 0 && !unreturnedAck) || !f.cause || f.finding.trim().length < 5 || f.message.trim().length < 5 || !f.remedy || restockN + scrapN !== c.returnedQty || (defect && restockN > 0) || (f.remedy === 'credit' && !(Number(f.credit) >= 1 && Number(f.credit) <= creditCap)) || (c.lotHold && !f.lotAction);
  const act = async (type: string, payload: Record<string, unknown>, msg: string) => {
    const r = await run(type, { claimId: c.id, ...payload });
    if (r.ok) toast(msg);
    return r;
  };
  return (
    <Modal open onClose={onClose} title={`${c.code} 품질 클레임`} size="lg" testId="claim-sheet">
      <div className="space-y-4">
        <ErrorBox error={error} onDismiss={clearError} />
        <section>
          <div className="flex flex-wrap items-center gap-2">
            <Status machine="claim" status={c.status} />
            {c.lotHold && <Badge tone="danger">LOT {c.lotNo} 출하 보류 중</Badge>}
          </div>
          <dl className="mt-2 grid gap-x-4 gap-y-1 text-[0.86rem] sm:grid-cols-2">
            <div><dt className="inline text-muted">고객 </dt><dd className="inline">{names.customer(c.customerId)}</dd></div>
            <div><dt className="inline text-muted">주문 </dt><dd className="inline">{order ? <AxLink to={`orders/${order.id}`}>{order.code}</AxLink> : '—'} · 출하 {ds.shipments[c.shipmentId]?.code ?? '—'}</dd></div>
            <div><dt className="inline text-muted">제품·LOT </dt><dd className="inline">{names.product(c.productId)} · {c.lotNo}</dd></div>
            <div><dt className="inline text-muted">수량 </dt><dd className="inline">{c.qty.toLocaleString('ko-KR')}개 (반품 입고 {c.returnedQty.toLocaleString('ko-KR')}개)</dd></div>
          </dl>
          <div className="mt-2 rounded-xl border border-line bg-canvas p-3 text-[0.86rem]" data-testid="claim-description">
            <div className="text-[0.76rem] font-bold text-muted">{CLAIM_REASON_LABEL[c.reason]} — {c.reportSource ? `고객 ${c.reportSource.contact}(${CONSENT_METHOD_LABEL[c.reportSource.method]}) 전달, ${c.reportSource.recordedBy} 기록` : '고객이 포털에서 직접 접수'}</div>
            <p className="mt-1 whitespace-pre-wrap">{c.description}</p>
          </div>
        </section>

        <section data-testid="claim-trace">
          <h3 className="text-[0.92rem] font-bold">LOT 추적 (기록 기준)</h3>
          <p className="text-[0.76rem] text-muted">생산·검사·출하 기록을 모은 것입니다. 원인을 판단하지 않습니다 — 조사 내용은 담당자가 기록합니다.</p>
          <ul className="mt-2 space-y-1 text-[0.84rem]">
            <li>작업지시: {trace.workOrderCode ?? '기록 없음'}</li>
            <li>출하검사: {trace.inspections.length ? trace.inspections.map((i) => `${i.code} ${i.status === 'passed' ? '합격' : i.status === 'dispositioned' ? '처분 완료' : i.status}${i.failed.length ? ` (불합격 항목: ${i.failed.join(', ')})` : ''}`).join(' · ') : '기록 없음'}</li>
            <li>사용 원재료 LOT: {trace.materials.length ? trace.materials.map((m) => `${names.material(m.materialId)} ${m.lotNo}`).join(', ') : '기록 없음'}</li>
            <li data-testid="claim-trace-others">같은 LOT을 받은 다른 출하: {trace.otherShipments.length ? trace.otherShipments.map((s) => `${names.customer(s.customerId)} ${s.qty.toLocaleString('ko-KR')}개(${s.code})`).join(', ') : '없음'}</li>
            <li>공장에 남은 이 LOT 재고: {trace.stockLeft.toLocaleString('ko-KR')}개{trace.stockLeft > 0 && !c.lotHold && c.status !== 'closed' && c.status !== 'cancelled' ? ' — 조사 중 출하를 막으려면 보류하세요' : ''}</li>
            <li>같은 LOT의 다른 클레임: {trace.sameLot.length ? trace.sameLot.map((o) => `${o.code}(${CLAIM_REASON_LABEL[o.reason]})`).join(', ') : '없음'} · 같은 제품 최근 90일 {trace.sameProduct90d}건</li>
          </ul>
        </section>

        {c.status === 'open' && canRun('claim.start') && (
          <section className="space-y-2 rounded-xl border border-line p-3">
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-[0.88rem]" data-testid="claim-hold-label">
              <input type="checkbox" className="h-5 w-5" checked={hold} onChange={(e) => setHold(e.target.checked)} data-testid="claim-hold-check" />
              조사하는 동안 남은 LOT {c.lotNo} 출하 보류 ({trace.stockLeft.toLocaleString('ko-KR')}개)
            </label>
            <div className="flex flex-wrap gap-2">
              <Button loading={pending} onClick={async () => {
                const r = await act('claim.start', { lotHold: hold }, hold ? '조사를 시작했습니다. 이 LOT은 출하·약속 재고에서 빠집니다.' : '조사를 시작했습니다.');
                const prepared = r.ok ? (r.result as { preparedOnLot?: string[] }).preparedOnLot ?? [] : [];
                if (prepared.length) toast(`출하 준비된 ${prepared.join(', ')}에 이 LOT이 있습니다 — 보류 중에는 출하되지 않습니다.`);
              }} data-testid="claim-start">조사 시작</Button>
              {canRun('claim.cancel') && <Button variant="ghost" loading={pending} onClick={() => act('claim.cancel', { reason: '고객 요청 철회' }, '클레임을 취소했습니다.')} data-testid="claim-cancel">접수 취소(고객 철회)</Button>}
            </div>
          </section>
        )}

        {c.status === 'investigating' && (
          <>
            {canRun('claim.setHold') && (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" loading={pending} onClick={() => act('claim.setHold', { lotHold: !c.lotHold }, c.lotHold ? 'LOT 출하 보류를 풀었습니다.' : 'LOT 출하를 보류했습니다.')} data-testid="claim-hold-toggle">
                  {c.lotHold ? 'LOT 출하 보류 풀기' : '남은 LOT 출하 보류'}
                </Button>
              </div>
            )}
            {canRun('claim.receiveReturn') && c.returnedQty < c.qty && (
              <section className="space-y-2 rounded-xl border border-line p-3">
                <h3 className="text-[0.9rem] font-bold">반품 입고</h3>
                <p className="text-[0.78rem] text-muted">받은 반품은 판정 전까지 판매 재고에 넣지 않습니다(따로 보관).</p>
                <div className="flex items-end gap-2">
                  <Field label={`받은 수량 (최대 ${(c.qty - c.returnedQty).toLocaleString('ko-KR')}개)`} htmlFor="claim-return-qty"><Input id="claim-return-qty" inputMode="numeric" value={ret} onChange={(e) => setRet(e.target.value.replace(/[^0-9]/g, ''))} data-testid="claim-return-qty" /></Field>
                  <Button loading={pending} disabled={!(Number(ret) >= 1 && Number(ret) <= c.qty - c.returnedQty)} onClick={async () => { const r = await act('claim.receiveReturn', { qty: Number(ret) }, '반품 입고를 기록했습니다.'); if (r.ok) { setRet(''); setF((x) => ({ ...x, scrap: String(c.returnedQty + Number(ret)), restock: '0' })); } }} data-testid="claim-return-save">기록</Button>
                </div>
              </section>
            )}
            {canRun('claim.close') && (
              <section className="space-y-3 rounded-xl border border-line p-3" data-testid="claim-close-form">
                <h3 className="text-[0.9rem] font-bold">처리 결정</h3>
                <Field label="원인" htmlFor="claim-cause" required>
                  <Select id="claim-cause" value={f.cause} onChange={(e) => setF({ ...f, cause: e.target.value as ClaimCause, restock: e.target.value === 'process' || e.target.value === 'material' ? '0' : f.restock, scrap: e.target.value === 'process' || e.target.value === 'material' ? String(c.returnedQty) : f.scrap })} data-testid="claim-cause">
                    <option value="">선택</option>
                    {CLAIM_CAUSES.map((k) => <option key={k} value={k}>{CLAIM_CAUSE_LABEL[k]}</option>)}
                  </Select>
                </Field>
                <Field label="조사 내용 (내부용)" htmlFor="claim-finding" required><Textarea id="claim-finding" value={f.finding} maxLength={1000} onChange={(e) => setF({ ...f, finding: e.target.value })} data-testid="claim-finding" /></Field>
                <Field label="고객에게 보낼 안내" htmlFor="claim-message" required><Textarea id="claim-message" value={f.message} maxLength={500} onChange={(e) => setF({ ...f, message: e.target.value })} data-testid="claim-message" /></Field>
                {c.returnedQty > 0 && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={defect ? (f.cause === 'process' || f.cause === 'material' ? '재입고 (제품 결함 — 불가)' : '재입고 (폐기·불량 판정된 LOT — 불가)') : '반품 재입고 (이상 없음)'} htmlFor="claim-restock"><Input id="claim-restock" inputMode="numeric" disabled={defect} value={f.restock} onChange={(e) => setF({ ...f, restock: e.target.value.replace(/[^0-9]/g, '') })} data-testid="claim-restock" /></Field>
                    <Field label="반품 폐기" htmlFor="claim-scrap"><Input id="claim-scrap" inputMode="numeric" value={f.scrap} onChange={(e) => setF({ ...f, scrap: e.target.value.replace(/[^0-9]/g, '') })} data-testid="claim-scrap" /></Field>
                    {restockN + scrapN !== c.returnedQty && <p className="text-[0.78rem] text-danger sm:col-span-2">반품 {c.returnedQty.toLocaleString('ko-KR')}개를 재입고와 폐기로 모두 나눠 주세요.</p>}
                  </div>
                )}
                {c.returnedQty > 0 && unreturnedFor(c) > 0 && (
                  <label className="flex min-h-[44px] items-start gap-2 rounded-xl bg-warning/10 p-3 text-[0.82rem]" data-testid="claim-unreturned">
                    <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={unreturnedAck} onChange={(e) => setUnreturnedAck(e.target.checked)} data-testid="claim-unreturned-ack" />
                    <span>반품 {c.qty.toLocaleString('ko-KR')}개 중 <b className="num">{unreturnedFor(c).toLocaleString('ko-KR')}개</b>는 아직 오지 않았습니다. 나머지는 받지 않고 마감합니다(고객 보관·현장 폐기). 마감 후 도착한 물건은 이 클레임으로 입고할 수 없습니다.</span>
                  </label>
                )}
                <fieldset>
                  <legend className="mb-1 text-[0.84rem] font-semibold">고객 조치</legend>
                  <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="고객 조치">
                    {CLAIM_REMEDIES.map((k) => (
                      <Button key={k} variant={f.remedy === k ? 'primary' : 'secondary'} role="radio" aria-checked={f.remedy === k} disabled={k === 'credit' && !mayCredit} onClick={() => setF({ ...f, remedy: k })} data-testid={`claim-remedy-${k}`}>{CLAIM_REMEDY_LABEL[k]}</Button>
                    ))}
                  </div>
                  {!mayCredit && <p className="mt-1 text-[0.76rem] text-muted" data-testid="claim-credit-note">대금 공제는 가격을 볼 수 있는 대표·관리자·영업이 결정합니다.</p>}
                </fieldset>
                {f.remedy === 'credit' && (
                  <Field label={`공제 금액 (최대 ${formatKRW(creditCap)} — 이 수량의 판매 금액)`} htmlFor="claim-credit" required><Input id="claim-credit" inputMode="numeric" value={f.credit} onChange={(e) => setF({ ...f, credit: e.target.value.replace(/[^0-9]/g, '') })} data-testid="claim-credit" /></Field>
                )}
                {f.remedy === 'replace' && (
                  <Field label="대체품 납기(비우면 7일 뒤)" htmlFor="claim-replace-date"><Input id="claim-replace-date" type="date" value={f.replaceDate} onChange={(e) => setF({ ...f, replaceDate: e.target.value })} data-testid="claim-replace-date" /></Field>
                )}
                {c.lotHold && (
                  <fieldset>
                    <legend className="mb-1 text-[0.84rem] font-semibold">보류한 LOT {c.lotNo} (남은 {trace.stockLeft.toLocaleString('ko-KR')}개)</legend>
                    <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="보류 LOT 처리">
                      <Button variant={f.lotAction === 'release' ? 'primary' : 'secondary'} role="radio" aria-checked={f.lotAction === 'release'} onClick={() => setF({ ...f, lotAction: 'release' })} data-testid="claim-lot-release">보류 풀기(출하 가능)</Button>
                      <Button variant={f.lotAction === 'scrap' ? 'danger' : 'secondary'} role="radio" aria-checked={f.lotAction === 'scrap'} onClick={() => setF({ ...f, lotAction: 'scrap' })} data-testid="claim-lot-scrap">남은 재고 폐기</Button>
                    </div>
                  </fieldset>
                )}
                <Button
                  loading={pending}
                  disabled={closeInvalid}
                  onClick={() => act('claim.close', { cause: f.cause, finding: f.finding, customerMessage: f.message, restockQty: restockN, scrapQty: scrapN, remedy: f.remedy, unreturnedAck, ...(f.remedy === 'credit' ? { creditAmount: Number(f.credit) } : {}), ...(f.replaceDate ? { replaceDate: f.replaceDate } : {}), ...(c.lotHold ? { lotAction: f.lotAction } : {}) }, f.remedy === 'replace' ? '처리 완료 — 대체품 주문을 만들었습니다(영업 확정 필요).' : '클레임 처리를 완료했습니다.')}
                  data-testid="claim-close"
                >
                  처리 완료
                </Button>
              </section>
            )}
          </>
        )}

        {c.status === 'closed' && (
          <section className="space-y-1 rounded-xl border border-line p-3 text-[0.86rem]" data-testid="claim-result">
            <div><span className="text-muted">원인 </span>{c.cause ? CLAIM_CAUSE_LABEL[c.cause] : '—'}</div>
            <div><span className="text-muted">조사 내용 </span>{c.finding}</div>
            <div><span className="text-muted">고객 안내 </span>{c.customerMessage}</div>
            <div><span className="text-muted">반품 </span>재입고 {c.restockQty.toLocaleString('ko-KR')}개 · 폐기 {c.scrapQty.toLocaleString('ko-KR')}개{c.lotAction ? ` · 보류 LOT ${c.lotAction === 'scrap' ? '잔량 폐기' : '보류 해제'}` : ''}</div>
            <div><span className="text-muted">고객 조치 </span>{c.remedy ? CLAIM_REMEDY_LABEL[c.remedy] : '—'}{c.replacementOrderId && ds.orders[c.replacementOrderId] ? <> · <AxLink to={`orders/${c.replacementOrderId}`}>{ds.orders[c.replacementOrderId].code}</AxLink></> : null}{c.remedy === 'credit' && can('quotes.read') ? ` · ${formatKRW(c.creditAmount)}` : ''}</div>
            {c.cost && can('cost.read') && <div className={cx('text-ink-2')}><span className="text-muted">품질 비용 </span>{formatKRW(c.cost.credit + c.cost.returnScrap + c.cost.lotScrap)} (공제 {formatKRW(c.cost.credit)} · 반품 폐기 {formatKRW(c.cost.returnScrap)} · 보류 LOT 폐기 {formatKRW(c.cost.lotScrap)}){c.cost.basis === 'standard' ? ' · 단가는 표준원가 추정(LOT 생산 기록 없음)' : c.cost.basis === 'none' ? ' · 단가 기록 없음 — 폐기 금액 0으로 계산' : ''}{c.unreturnedQty ? ` · 미회수 ${c.unreturnedQty.toLocaleString('ko-KR')}개` : ''}</div>}
          </section>
        )}
        {c.status === 'cancelled' && <Notice tone="info" title="취소된 클레임">{c.customerMessage || '고객이 접수를 철회했습니다.'}</Notice>}
      </div>
    </Modal>
  );
}
