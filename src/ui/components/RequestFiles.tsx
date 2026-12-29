'use client';
import { useRef, useState } from 'react';
import { Download, Eye, EyeOff, FileText, Image as ImageIcon, Paperclip, Trash2 } from 'lucide-react';
import { ATTACHMENT_ACCEPT, ATTACHMENT_KIND_LABEL, ATTACHMENT_RULE_TEXT, ATTACHMENTS_PER_REQUEST, attachmentCounts, hasContent, type AttachmentKind } from '@/domain/attachments';
import type { CustomerRequest, FileRef } from '@/domain/types';
import { useTenant } from '../data/TenantProvider';
import { saveBlob } from '../data/files';
import { Button, Select } from './ui';

const OPEN = ['submitted', 'received', 'in_progress', 'answered'];
const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);

/**
 * B-02: files on a request — same component in the customer portal and in Business AX, on PC and phone.
 * Customers add while the request is open and remove their own until the plant starts on it; staff add and remove.
 */
export function RequestFiles({ request: r, testId = 'request-files' }: { request: CustomerRequest; testId?: string }) {
  const { files, actor, canRun, mode } = useTenant();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<AttachmentKind>('drawing');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  // staff: a file is internal unless shared on purpose (customers see only shared staff files)
  const [share, setShare] = useState(false);
  // a removal is one more tap to confirm (in LIVE the bytes are deleted for good)
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const isCustomer = actor.role === 'customer';
  // (re-review) the limit is per audience: files the customer sees / internal staff files (a customer's list is
  // already only what it sees)
  const counts = attachmentCounts(r.attachments);
  const roomFor = (sharedWithCustomer: boolean) => ATTACHMENTS_PER_REQUEST - (isCustomer || sharedWithCustomer ? counts.visible : counts.internal);
  const mayAdd = canRun('request.attach') && OPEN.includes(r.status) && (isCustomer ? roomFor(true) > 0 : roomFor(true) > 0 || roomFor(false) > 0);
  // staff remove only while the request is open (finished requests keep their files); customers only their own, before review
  const mayRemove = (f: FileRef) => canRun('request.detach') && OPEN.includes(r.status) && (!isCustomer || (f.uploadedBy !== 'staff' && ['submitted', 'received'].includes(r.status)));

  async function add(list: FileList | null) {
    if (!list?.length) return;
    setMsg(null);
    const room = Math.max(0, roomFor(share));
    const picked = [...list].slice(0, room);
    const errors: string[] = [];
    for (const f of picked) {
      setBusy(`${f.name} 올리는 중…`);
      const res = await files.upload(r.id, f, kind, isCustomer ? undefined : { shared: share });
      if (!res.ok) errors.push(res.message);
    }
    if (list.length > room) errors.push(`${isCustomer || share ? '고객이 보는 파일은' : '내부 전용 파일은'} 요청 하나에 ${ATTACHMENTS_PER_REQUEST}개까지라 ${list.length - room}개는 올리지 않았습니다.`);
    setBusy(null);
    setShare(false); // (re-review) sharing is chosen per upload — never carried over to the next file
    if (input.current) input.current.value = '';
    setMsg(errors.length ? { tone: 'err', text: errors.join(' ') } : { tone: 'ok', text: `${picked.length}개 파일을 붙였습니다.` });
  }

  return (
    <div className="mt-4 rounded-xl border border-line p-3" data-testid={testId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[0.86rem] font-semibold"><Paperclip className="h-4 w-4" aria-hidden /> 첨부 파일 {isCustomer ? `${counts.visible}/${ATTACHMENTS_PER_REQUEST}` : <span data-testid={`${testId}-counts`}>고객 공유 {counts.visible}/{ATTACHMENTS_PER_REQUEST} · 내부 {counts.internal}/{ATTACHMENTS_PER_REQUEST}</span>}</div>
        {mode === 'DEMO' && <span className="text-[0.72rem] text-muted">시연: 파일은 이 브라우저에만 저장됩니다</span>}
      </div>
      {r.attachments.length === 0 ? (
        <p className="mt-1 text-[0.8rem] text-muted">붙인 파일이 없습니다.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {r.attachments.map((f) => (
            <li key={f.fileId} className="flex flex-wrap items-center gap-2 py-2 text-[0.84rem]" data-testid={`${testId}-item`}>
              {f.mime.startsWith('image/') && f.mime !== 'image/vnd.dwg' ? <ImageIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden /> : <FileText className="h-4 w-4 shrink-0 text-muted" aria-hidden />}
              <span className="min-w-0 flex-1 break-all">{f.name}</span>
              <span className="text-[0.74rem] text-muted">{f.kind ? ATTACHMENT_KIND_LABEL[f.kind] : '파일'} · {kb(f.size)}{f.uploadedBy ? ` · ${f.uploadedBy === 'customer' ? '고객' : '담당자'}` : ''}{hasContent(f) ? '' : f.contentMissing ? ' · 복원 기록(내용 없음)' : ' · 이름만 기록'}</span>
              {!isCustomer && f.uploadedBy === 'staff' && (
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.72rem] ${f.shared ? 'bg-info/10 text-info' : 'bg-canvas text-ink-2'}`} data-testid={`${testId}-visibility`}>
                  {f.shared ? <Eye className="h-3.5 w-3.5" aria-hidden /> : <EyeOff className="h-3.5 w-3.5" aria-hidden />}
                  {f.shared ? '고객과 공유' : '내부 전용'}
                </span>
              )}
              <span className="flex gap-1">
                <Button size="sm" variant="secondary" className="min-h-[44px]" disabled={!hasContent(f)} onClick={async () => { const res = await files.open(r.id, f); if (res.ok) saveBlob(res.blob, f.name); else setMsg({ tone: 'err', text: res.message }); }} data-testid={`${testId}-open`}><Download className="h-4 w-4" aria-hidden /> 받기</Button>
                {mayRemove(f) &&
                  (confirmId === f.fileId ? (
                    <Button size="sm" variant="danger" className="min-h-[44px]" onClick={async () => { setConfirmId(null); const res = await files.remove(r.id, f); setMsg(res.ok ? { tone: 'ok', text: `${f.name}을(를) 지웠습니다.` } : { tone: 'err', text: res.message }); }} data-testid={`${testId}-remove-confirm`}>지우기 확인</Button>
                  ) : (
                    <Button size="sm" variant="ghost" className="min-h-[44px] min-w-[44px]" aria-label={`${f.name} 삭제`} onClick={() => setConfirmId(f.fileId)} data-testid={`${testId}-remove`}><Trash2 className="h-4 w-4" aria-hidden /></Button>
                  ))}
              </span>
            </li>
          ))}
        </ul>
      )}
      {mayAdd && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Select aria-label="파일 종류" className="h-11 w-36" value={kind} onChange={(e) => setKind(e.target.value as AttachmentKind)} data-testid={`${testId}-kind`}>
            {(Object.keys(ATTACHMENT_KIND_LABEL) as AttachmentKind[]).map((k) => <option key={k} value={k}>{ATTACHMENT_KIND_LABEL[k]}</option>)}
          </Select>
          {!isCustomer && (
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl px-2 text-[0.82rem]" data-testid={`${testId}-share`}>
              <input type="checkbox" className="h-5 w-5" checked={share} onChange={(e) => setShare(e.target.checked)} data-testid={`${testId}-share-check`} />
              고객도 받을 수 있게 공유
            </label>
          )}
          <label className="press inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-line px-3 text-[0.84rem] font-medium hover:bg-canvas">
            <Paperclip className="h-4 w-4" aria-hidden /> 파일 붙이기
            <input ref={input} type="file" multiple accept={ATTACHMENT_ACCEPT} className="sr-only" onChange={(e) => void add(e.target.files)} data-testid={`${testId}-input`} />
          </label>
          <span className="text-[0.74rem] text-muted">{ATTACHMENT_RULE_TEXT}{!isCustomer ? ' · 공유하지 않은 파일은 내부 전용(고객에게 안 보임)' : ''}</span>
        </div>
      )}
      {busy && <p className="mt-2 text-[0.8rem] text-muted" role="status">{busy}</p>}
      {msg && <p className={`mt-2 text-[0.8rem] ${msg.tone === 'err' ? 'text-danger' : 'text-success'}`} role={msg.tone === 'err' ? 'alert' : 'status'} data-testid={`${testId}-msg`}>{msg.text}</p>}
    </div>
  );
}
