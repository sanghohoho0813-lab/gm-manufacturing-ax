'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, Paperclip, Plus, Trash2 } from 'lucide-react';
import { useCommand, useTenant } from '../../data/TenantProvider';
import { Button, Card, DecimalInput, ErrorBox, Field, Input, Notice, Select, Textarea, cx } from '../../components/ui';
import { Modal } from '../../components/overlay';
import { useDraft } from '../../hooks/useDraft';
import { usePortalHref } from '../PortalShell';
import { PROPERTY_KEYS, PROPERTY_META } from '@/domain/engines/formulation';
import { addWorkDays, toLocalDate } from '@/domain/calendar';
import type { PropertyKey, PropertyRange, FileRef } from '@/domain/types';
import { ATTACHMENT_ACCEPT, ATTACHMENT_KIND_LABEL, ATTACHMENT_RULE_TEXT, ATTACHMENTS_PER_REQUEST, type AttachmentKind } from '@/domain/attachments';
import { fileMessage, readChecked } from '../../data/files';

type ReqType = 'quote' | 'sample' | 'inquiry' | 'development';
const TITLE: Record<ReqType, [string, string]> = {
  quote: ['견적 요청', '제품과 수량, 희망 납기를 알려주시면 원가·생산 일정을 확인해 견적을 보내드립니다.'],
  sample: ['샘플 요청', '평가용 샘플을 요청하세요. 준비·발송 상태를 이 화면에서 확인할 수 있습니다.'],
  inquiry: ['기술상담·문의', '사용 방법, 사양, 거래 조건 등 궁금한 점을 남겨주세요.'],
  development: ['맞춤 소재 개발 요청', '용도와 목표 물성을 알려주시면 연구원이 기존 승인 배합과 대체 원료 후보를 검토합니다.'],
};

interface DraftState {
  lines: { productId: string; qty: number }[];
  due: string;
  message: string;
  application: string;
  targets: Partial<Record<PropertyKey, PropertyRange>>;
  targetPrice: string;
  volume: string;
  excludeTin: boolean;
  attachments: FileRef[];
}

export function RequestForm({ type }: { type: ReqType }) {
  const { ds, now, profile, member, files } = useTenant();
  const href = usePortalHref();
  const sp = useSearchParams();
  const { run, pending, error, clearError } = useCommand();
  const products = Object.values(ds.products).filter((p) => p.status === 'active');
  const minDue = addWorkDays(toLocalDate(now), 3, ds.settings.workDays);
  const draft = useDraft<DraftState>(`portal:${profile.slug}:${member.id}:${type}`, { lines: type === 'inquiry' || type === 'development' ? [] : [{ productId: sp.get('product') ?? products[0]?.id ?? '', qty: type === 'sample' ? 5 : products[0]?.minOrderQty ?? 1000 }], due: addWorkDays(toLocalDate(now), 10, ds.settings.workDays), message: '', application: '전자부품', targets: {}, targetPrice: '', volume: '', excludeTin: false, attachments: [] });
  const v = draft.value;
  const tooEarly = type !== 'inquiry' && !!v.due && v.due < minDue;
  const [done, setDone] = useState<{ id: string; code: string } | null>(null);
  const [dup, setDup] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  // B-02: files picked here are uploaded right after the request is created (they are not kept in the draft)
  // each picked file keeps the kind chosen when it was added (B-02 review: all files took the last kind)
  const [picked, setPicked] = useState<{ file: File; kind: AttachmentKind }[]>([]);
  // the form stays locked until every file is uploaded (no second request while files are still going up)
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [pickKind, setPickKind] = useState<AttachmentKind>('drawing');
  const [uploadNote, setUploadNote] = useState<{ ok: number; errors: string[] } | null>(null);
  useEffect(() => {
    if (type !== 'development') return;
    try {
      const raw = window.sessionStorage.getItem('gmx:finder:req');
      if (raw) {
        const f = JSON.parse(raw) as { application: string; targets: Partial<Record<PropertyKey, PropertyRange>> };
        draft.set((s) => ({ ...s, application: f.application, targets: f.targets }));
        window.sessionStorage.removeItem('gmx:finder:req');
      }
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);
  useEffect(() => {
    const pid = sp.get('product');
    if (pid && (type === 'quote' || type === 'sample') && ds.products[pid] && !v.lines.some((l) => l.productId === pid)) draft.set((s) => ({ ...s, lines: [{ productId: pid, qty: type === 'sample' ? 5 : ds.products[pid].minOrderQty }] }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sp]);

  const payload = (confirmDuplicate = false) => ({
    type,
    lines: v.lines.filter((l) => l.productId && l.qty > 0),
    requestedDueDate: type === 'inquiry' ? null : v.due || null,
    message: v.message,
    confirmDuplicate,
    ...(type === 'development' ? { requirement: { application: v.application, targets: v.targets, targetPricePerKg: v.targetPrice ? Number(v.targetPrice) : null, annualVolumeKg: v.volume ? Number(v.volume) : null, excludedTags: v.excludeTin ? ['tin'] : [] } } : {}),
  });
  async function submit(confirmDuplicate = false) {
    if (uploading) return;
    const r = await run<{ requestId: string; code: string }>('request.submit', payload(confirmDuplicate));
    if (r.ok) {
      setDup(false);
      let okN = 0;
      const errors: string[] = [];
      const list = picked;
      if (list.length) setUploading({ done: 0, total: list.length });
      for (const [i, p] of list.entries()) {
        const u = await files.upload(r.result.requestId, p.file, p.kind);
        if (u.ok) okN++;
        else errors.push(u.message);
        setUploading({ done: i + 1, total: list.length });
      }
      draft.clear();
      setPicked([]);
      setUploading(null);
      setUploadNote(list.length ? { ok: okN, errors } : null);
      setDone({ id: r.result.requestId, code: r.result.code });
    } else if (r.error.code === 'DUPLICATE_SUSPECTED') setDup(true);
  }
  if (done) {
    return (
      <Card className="mx-auto max-w-xl p-8 text-center" data-testid="request-done">
        <CheckCircle2 className="mx-auto h-12 w-12 text-success" />
        <h1 className="mt-3 text-[1.4rem] font-bold">{TITLE[type][0]}이 접수되었습니다</h1>
        <p className="mt-1 text-[0.9rem] text-ink-2">접수번호 <b className="num">{done.code}</b> · 담당자 업무함에 바로 등록되었습니다. 응답 기준 {ds.settings.requestSlaHours}시간 이내.</p>
        {uploadNote && (
          <p className={cx('mt-2 text-[0.84rem]', uploadNote.errors.length ? 'text-danger' : 'text-success')} data-testid="request-done-files" role={uploadNote.errors.length ? 'alert' : 'status'}>
            첨부 파일 {uploadNote.ok}개를 함께 보냈습니다.{uploadNote.errors.length ? ` 올리지 못한 파일: ${uploadNote.errors.join(' ')} — 진행 상태 화면에서 다시 붙일 수 있습니다.` : ''}
          </p>
        )}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Link href={href(`requests/${done.id}`)} className="press inline-flex h-11 items-center rounded-xl bg-primary px-4 font-bold text-on-primary" data-testid="request-done-status">진행 상태 보기</Link>
          <Link href={href('')} className="press inline-flex h-11 items-center rounded-xl border border-line px-4">홈으로</Link>
        </div>
      </Card>
    );
  }
  const invalidLines = (type === 'quote' || type === 'sample') && (!v.lines.length || v.lines.some((l) => !l.productId || l.qty <= 0));
  const invalidDev = type === 'development' && Object.keys(v.targets).length === 0;
  const invalidInquiry = type === 'inquiry' && v.message.trim().length < 2;
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-[1.6rem] font-bold">{TITLE[type][0]}</h1>
      <p className="mt-1 text-[0.9rem] text-ink-2">{TITLE[type][1]}</p>
      {draft.restored && <p className="mt-3 rounded-xl bg-info/5 px-3 py-2 text-[0.8rem] text-info">작성 중이던 내용을 불러왔습니다. (브라우저에 임시 보관)</p>}
      <div className="mt-4"><ErrorBox error={error && error.code !== 'DUPLICATE_SUSPECTED' ? error : null} onRetry={() => submit(false)} onDismiss={clearError} /></div>
      <Card className="mt-4 space-y-5 p-5 md:p-6" data-testid={`request-form-${type}`}>
        {(type === 'quote' || type === 'sample') && (
          <div>
            <div className="mb-2 text-[0.9rem] font-bold">1. 제품·수량</div>
            <div className="space-y-2">
              {/* visible column names + unit + each product's minimum order, instead of a bare number box */}
              <div className="grid grid-cols-[1fr_128px_44px] gap-2 px-0.5 text-[0.76rem] font-bold text-ink-2" aria-hidden>
                <span>제품 <span className="text-danger">*</span></span><span>수량(개) <span className="text-danger">*</span></span><span />
              </div>
              {v.lines.map((l, i) => {
                const prod = ds.products[l.productId];
                const under = !!prod && type === 'quote' && l.qty < prod.minOrderQty;
                return (
                <div key={i}>
                <div className="grid grid-cols-[1fr_128px_44px] gap-2">
                  <Select aria-label={`제품 ${i + 1}`} required value={l.productId} onChange={(e) => draft.set((s) => ({ ...s, lines: s.lines.map((x, j) => (j === i ? { ...x, productId: e.target.value } : x)) }))} data-testid={`req-product-${i}`}>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}
                  </Select>
                  <div className="relative">
                    <Input aria-label={`수량 ${i + 1}(개)`} required inputMode="numeric" className="num pr-8 text-right" value={l.qty ? l.qty.toLocaleString('ko-KR') : ''} onChange={(e) => draft.set((s) => ({ ...s, lines: s.lines.map((x, j) => (j === i ? { ...x, qty: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 } : x)) }))} data-testid={`req-qty-${i}`} />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[0.8rem] text-muted" aria-hidden>개</span>
                  </div>
                  <Button variant="ghost" className="h-11 w-11 border border-line p-0" aria-label={`품목 ${i + 1} 삭제`} title={v.lines.length <= 1 ? '품목이 하나일 때는 삭제할 수 없습니다' : '품목 삭제'} onClick={() => draft.set((s) => ({ ...s, lines: s.lines.filter((_, j) => j !== i) }))} disabled={v.lines.length <= 1}><Trash2 className="h-4 w-4" /></Button>
                </div>
                {prod && type === 'quote' && <p className={cx('mt-1 px-0.5 text-[0.74rem]', under ? 'font-medium text-warning' : 'text-muted')} data-testid={`req-moq-${i}`}>{under ? '⚠ ' : ''}최소 주문 {prod.minOrderQty.toLocaleString('ko-KR')}개{prod.packageLabel ? ` · ${prod.packageLabel}` : ''}</p>}
                </div>
                );
              })}
              {type === 'quote' && v.lines.length < 5 && <Button size="sm" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => draft.set((s) => ({ ...s, lines: [...s.lines, { productId: products.find((p) => !s.lines.some((x) => x.productId === p.id))?.id ?? '', qty: 1000 }] }))}>품목 추가</Button>}
              {v.lines.some((l) => ds.products[l.productId] && type === 'quote' && l.qty < ds.products[l.productId].minOrderQty) && <p className="text-[0.78rem] text-warning">최소 주문 수량보다 적은 품목이 있습니다. 담당자가 조건을 안내해 드립니다.</p>}
            </div>
          </div>
        )}
        {type === 'development' && (
          <div>
            <div className="mb-2 text-[0.9rem] font-bold">1. 용도·목표 물성</div>
            <Field label="용도" htmlFor="dev-app"><Select id="dev-app" value={v.application} onChange={(e) => draft.set((s) => ({ ...s, application: e.target.value }))}>{['건축', '자동차', '전자부품', '태양광', '산업용'].map((a) => <option key={a}>{a}</option>)}</Select></Field>
            <div className="mt-3 space-y-2">
              {PROPERTY_KEYS.map((k) => (
                <div key={k} className="grid grid-cols-[1fr_90px_90px] items-center gap-2 text-[0.84rem]">
                  <span>{PROPERTY_META[k].label} <span className="text-muted">{PROPERTY_META[k].unit}</span></span>
                  <DecimalInput aria-label={`${PROPERTY_META[k].label} 이상`} className="h-10" placeholder="이상" value={v.targets[k]?.min} onValue={(n) => draft.set((s) => { const t = { ...s.targets, [k]: { ...s.targets[k], min: n } }; if (t[k]?.min === undefined && t[k]?.max === undefined) delete t[k]; return { ...s, targets: t }; })} data-testid={`dev-${k}-min`} />
                  <DecimalInput aria-label={`${PROPERTY_META[k].label} 이하`} className="h-10" placeholder="이하" value={v.targets[k]?.max} onValue={(n) => draft.set((s) => { const t = { ...s.targets, [k]: { ...s.targets[k], max: n } }; if (t[k]?.min === undefined && t[k]?.max === undefined) delete t[k]; return { ...s, targets: t }; })} />
                </div>
              ))}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="희망 단가(원/kg, 선택)"><Input inputMode="numeric" value={v.targetPrice} onChange={(e) => draft.set((s) => ({ ...s, targetPrice: e.target.value.replace(/[^0-9]/g, '') }))} /></Field>
              <Field label="연간 예상 물량(kg, 선택)"><Input inputMode="numeric" value={v.volume} onChange={(e) => draft.set((s) => ({ ...s, volume: e.target.value.replace(/[^0-9]/g, '') }))} /></Field>
            </div>
            <label className="mt-3 inline-flex items-center gap-2 text-[0.86rem]"><input type="checkbox" className="h-5 w-5" checked={v.excludeTin} onChange={(e) => draft.set((s) => ({ ...s, excludeTin: e.target.checked }))} /> 주석(Sn) 촉매 사용 제외</label>
          </div>
        )}
        {type !== 'inquiry' && (
          <div>
            <div className="mb-2 text-[0.9rem] font-bold">{type === 'development' ? '2' : '2'}. 희망 일정</div>
            <Field label={type === 'development' ? '희망 개발 완료일' : '희망 납기'} htmlFor="due" hint={`가장 빠른 선택 가능일 ${minDue} (영업일 기준)`}>
              <Input id="due" type="date" min={minDue} value={v.due} onChange={(e) => draft.set((s) => ({ ...s, due: e.target.value }))} data-testid="req-due" />
              {tooEarly && <span className="mt-1 block text-[0.78rem] text-warning">{minDue} 이후 날짜를 선택해 주세요. 더 급하시면 요청 내용에 적어 주시면 담당자가 가능 여부를 확인합니다.</span>}
            </Field>
          </div>
        )}
        <div>
          <div className="mb-2 text-[0.9rem] font-bold">{type === 'inquiry' ? '1' : '3'}. 요청 내용</div>
          <Textarea value={v.message} onChange={(e) => draft.set((s) => ({ ...s, message: e.target.value }))} placeholder={type === 'inquiry' ? '문의 내용을 적어주세요' : '현장 조건, 포장, 배송지 등 (선택)'} aria-label="요청 내용" data-testid="req-message" />
          <div className="mt-3 rounded-xl border border-line p-3" data-testid="req-files">
            <div className="flex flex-wrap items-center gap-2">
              <Select aria-label="파일 종류" className="h-11 w-36" value={pickKind} onChange={(e) => setPickKind(e.target.value as AttachmentKind)}>
                {(Object.keys(ATTACHMENT_KIND_LABEL) as AttachmentKind[]).map((k) => <option key={k} value={k}>{ATTACHMENT_KIND_LABEL[k]}</option>)}
              </Select>
              <label className="press inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-line px-3 text-[0.84rem] font-medium text-primary hover:bg-canvas">
                <Paperclip className="h-4 w-4" aria-hidden /> 파일 첨부(도면·사양서·사진)
                <input
                  type="file"
                  multiple
                  accept={ATTACHMENT_ACCEPT}
                  className="sr-only"
                  data-testid="req-file-input"
                  onChange={async (e) => {
                    const list = [...(e.target.files ?? [])];
                    e.target.value = '';
                    const errs: string[] = [];
                    const ok: File[] = [];
                    for (const f of list) {
                      try {
                        await readChecked(f); // the same checks the server makes, before anything is sent
                        ok.push(f);
                      } catch (err) {
                        errs.push(fileMessage(err));
                      }
                    }
                    const room = ATTACHMENTS_PER_REQUEST - picked.length;
                    if (ok.length > room) errs.push(`요청 하나에 ${ATTACHMENTS_PER_REQUEST}개까지 붙일 수 있습니다.`);
                    setPicked((p) => [...p, ...ok.slice(0, Math.max(0, room)).map((file) => ({ file, kind: pickKind }))]);
                    setFileError(errs.length ? errs.join(' ') : null);
                  }}
                />
              </label>
            </div>
            <p className="mt-1 text-[0.74rem] text-muted">{ATTACHMENT_RULE_TEXT} · 요청을 보낼 때 함께 올라갑니다.{profile.isFictional ? ' 시연에서는 이 브라우저에만 저장됩니다.' : ''}</p>
            {fileError && <p className="mt-1 text-[0.78rem] text-danger" role="alert" data-testid="req-file-error">{fileError}</p>}
            {picked.length > 0 && (
              <ul className="mt-2 space-y-1 text-[0.8rem] text-ink-2" data-testid="req-file-list">
                {picked.map(({ file: f, kind: k }, i) => (
                  <li key={`${f.name}-${i}`} className="flex items-center gap-2" data-testid="req-file-item">
                    <span className="min-w-0 flex-1 break-all">{f.name} ({Math.max(1, Math.round(f.size / 1024))}KB)</span>
                    <span className="rounded-full bg-canvas px-2 py-0.5 text-[0.72rem] text-ink-2" data-testid="req-file-kind">{ATTACHMENT_KIND_LABEL[k]}</span>
                    <button type="button" disabled={!!uploading} className="press inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-canvas disabled:opacity-40" aria-label={`${f.name} 빼기`} onClick={() => setPicked((p) => p.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {error && error.code !== 'DUPLICATE_SUSPECTED' && <p className="text-[0.82rem] text-danger" role="alert">{error.message}</p>}
        <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
          <Button variant="ghost" disabled={!!uploading} onClick={() => draft.clear()}>작성 내용 지우기</Button>
          {uploading && <span className="self-center text-[0.8rem] text-ink-2" role="status" data-testid="req-uploading">파일 올리는 중 {uploading.done}/{uploading.total}</span>}
          <Button size="lg" loading={pending || !!uploading} disabled={!!uploading || invalidLines || invalidDev || invalidInquiry || tooEarly} onClick={() => submit(false)} data-testid="req-submit">요청 보내기</Button>
        </div>
        {(invalidDev || invalidInquiry) && <p className={cx('text-right text-[0.78rem] text-muted')}>{invalidDev ? '목표 물성을 하나 이상 입력해 주세요.' : '문의 내용을 입력해 주세요.'}</p>}
      </Card>
      <Modal open={dup} onClose={() => setDup(false)} title="같은 요청이 방금 접수되었습니다" size="sm" footer={<><Button variant="secondary" onClick={() => setDup(false)}>보내지 않기</Button><Button onClick={() => submit(true)} data-testid="dup-confirm">그래도 다시 보내기</Button></>}>
        <Notice tone="warning" title={error?.message ?? '중복 요청 확인'}>버튼을 두 번 누르셨다면 보내지 않으셔도 됩니다. 이미 접수된 요청은 ‘내 요청·주문’에서 확인할 수 있습니다.</Notice>
      </Modal>
    </div>
  );
}
