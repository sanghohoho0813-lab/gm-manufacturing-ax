import { DomainError } from '@/domain/money';
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_TYPES, ATTACHMENTS_PER_REQUEST, FILE_ID, attachmentCounts, cleanFileName, customerVisible, type AttachmentKind } from '@/domain/attachments';
import type { FileRef } from '@/domain/types';
import type { Tx } from '../tx';
import { bool, int, oneOf, str } from '../validate';
import type { Handler } from './sales';

/**
 * B-02 attachments on a request. These two commands record WHICH file belongs to WHICH request; the bytes are
 * stored next to them by the caller (DEMO: this browser's IndexedDB · LIVE: a server-only table, written by the
 * upload endpoint only — the generic command endpoint refuses these two types).
 */
const OPEN = ['submitted', 'received', 'in_progress', 'answered'];

function scope(tx: Tx, customerId: string) {
  if (tx.actor.role === 'customer' && tx.actor.customerId !== customerId) throw new DomainError('FORBIDDEN', '다른 거래처의 요청입니다.');
}

export const attachmentHandlers: Record<string, Handler> = {
  'request.attach': (tx, p) => {
    const r = tx.get('requests', str(p.requestId, '요청'), '요청');
    scope(tx, r.customerId);
    if (!OPEN.includes(r.status)) throw new DomainError('INVALID_STATE', '마감·취소된 요청에는 파일을 붙일 수 없습니다. 새 요청으로 보내 주세요.');
    const fileId = str(p.fileId, '파일 ID', { max: 40 });
    if (!FILE_ID.test(fileId)) throw new DomainError('INVALID_INPUT', '파일 ID 형식이 올바르지 않습니다.');
    if (r.attachments.some((a) => a.fileId === fileId)) throw new DomainError('DUPLICATE', '이미 붙인 파일입니다.');
    const byCustomer = tx.actor.role === 'customer';
    // B-02 review P1: a staff file is internal unless the person chose to share it with the customer
    const shared = byCustomer ? true : p.shared === undefined ? false : bool(p.shared);
    // (re-review) a customer's rules only see the files it can see — internal staff files neither count toward its
    // limit nor reveal themselves through a "same file" refusal; the limit is per audience (shared / internal)
    const seen = byCustomer ? r.attachments.filter(customerVisible) : r.attachments;
    const counts = attachmentCounts(r.attachments);
    if ((shared ? counts.visible : counts.internal) >= ATTACHMENTS_PER_REQUEST)
      throw new DomainError('LIMIT', byCustomer || shared ? `요청 하나에 고객이 보는 파일은 ${ATTACHMENTS_PER_REQUEST}개까지 붙일 수 있습니다.` : `요청 하나에 내부 전용 파일은 ${ATTACHMENTS_PER_REQUEST}개까지 붙일 수 있습니다.`);
    const name = cleanFileName(str(p.name, '파일 이름', { min: 1, max: 200 }));
    const mime = oneOf(p.mime, '파일 형식', Object.keys(ATTACHMENT_TYPES) as (keyof typeof ATTACHMENT_TYPES)[]);
    const size = int(p.size, '파일 크기', { min: 1, max: ATTACHMENT_MAX_BYTES });
    const sha256 = str(p.sha256, '파일 확인값', { min: 64, max: 64 });
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new DomainError('INVALID_INPUT', '파일 확인값 형식이 올바르지 않습니다.');
    // B-02 review P2: the same file twice on one request is a retry or a slip, not a new document
    if (seen.some((x) => x.sha256 === sha256)) throw new DomainError('DUPLICATE', `${name}: 같은 파일이 이미 붙어 있습니다.`);
    const kind = oneOf(p.kind ?? 'other', '파일 종류', ['drawing', 'spec', 'photo', 'other'] as AttachmentKind[]);
    const ref: FileRef = { fileId, name, size, mime, sha256, kind, uploadedAt: tx.now, uploadedBy: byCustomer ? 'customer' : 'staff', shared };
    tx.update('requests', r.id, { attachments: [...r.attachments, ref] }, `파일 첨부: ${name}`);
    tx.event({ eventType: 'request.fileAttached', entityType: 'request', entityId: r.id, result: `${name} (${Math.round(size / 1024)}KB${byCustomer ? '' : shared ? ', 고객과 공유' : ', 내부 전용'})` });
    return { fileId };
  },

  'request.detach': (tx, p) => {
    const r = tx.get('requests', str(p.requestId, '요청'), '요청');
    scope(tx, r.customerId);
    const fileId = str(p.fileId, '파일 ID', { max: 40 });
    const f = r.attachments.find((a) => a.fileId === fileId);
    if (!f) throw new DomainError('NOT_FOUND', '이 요청에 없는 파일입니다.');
    // a customer removes only what it attached, while the request is still waiting for the plant
    if (tx.actor.role === 'customer' && (f.uploadedBy === 'staff' || !['submitted', 'received'].includes(r.status))) {
      throw new DomainError('FORBIDDEN', '담당자가 검토를 시작한 뒤에는 파일을 지울 수 없습니다. 담당자에게 요청해 주세요.');
    }
    // B-02 review P2: files of a finished request are part of its record — staff remove only while it is open
    if (!OPEN.includes(r.status)) throw new DomainError('INVALID_STATE', '마감·취소된 요청의 파일은 기록으로 남깁니다.');
    tx.update('requests', r.id, { attachments: r.attachments.filter((a) => a.fileId !== fileId) }, `파일 삭제: ${f.name}`);
    tx.event({ eventType: 'request.fileRemoved', entityType: 'request', entityId: r.id, result: f.name });
    return { ok: true };
  },
};

/** Commands the LIVE generic command endpoint refuses (they must come with the file through the upload endpoint). */
export const FILE_COMMANDS = new Set(['request.attach', 'request.detach']);
