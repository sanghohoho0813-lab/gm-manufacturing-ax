import { DomainError } from './money';
import type { FileRef } from './types';

/**
 * B-02 (round 6): files a customer (or staff for them) attaches to a request — drawings, specifications, photos.
 * One rule set for DEMO (browser storage) and LIVE (server-only table): what types, how big, how many, how named,
 * and that the bytes really are the declared type (a renamed .exe is refused by its signature, not its name).
 */
export const ATTACHMENT_MAX_BYTES = 3 * 1024 * 1024;
export const ATTACHMENTS_PER_REQUEST = 5;

export const ATTACHMENT_TYPES = {
  'application/pdf': { label: 'PDF', ext: ['pdf'] },
  'image/png': { label: 'PNG', ext: ['png'] },
  'image/jpeg': { label: 'JPG', ext: ['jpg', 'jpeg'] },
  'image/webp': { label: 'WEBP', ext: ['webp'] },
  'image/vnd.dwg': { label: 'DWG(캐드 도면)', ext: ['dwg'] },
} as const;
export type AttachmentMime = keyof typeof ATTACHMENT_TYPES;
export const ATTACHMENT_ACCEPT = Object.values(ATTACHMENT_TYPES).flatMap((t) => t.ext.map((e) => `.${e}`)).join(',');
export const ATTACHMENT_RULE_TEXT = `PDF·PNG·JPG·WEBP·DWG, 파일당 3MB, 요청당 ${ATTACHMENTS_PER_REQUEST}개까지`;

export type AttachmentKind = 'drawing' | 'spec' | 'photo' | 'other';
export const ATTACHMENT_KIND_LABEL: Record<AttachmentKind, string> = { drawing: '도면', spec: '사양서·규격', photo: '사진', other: '기타' };

const DWG_RELEASES = new Set(['AC1001', 'AC1002', 'AC1003', 'AC1004', 'AC1006', 'AC1009', 'AC1012', 'AC1014', 'AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032']);
const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** The type the bytes really are (by file signature), or null. */
export function sniffAttachment(b: Uint8Array): AttachmentMime | null {
  if (startsWith(b, ascii('%PDF-'))) return 'application/pdf';
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(b, ascii('RIFF')) && startsWith(b, ascii('WEBP'), 8)) return 'image/webp';
  // DWG: a published release code (AC1001 … AC1009 R11/R12, AC1012 R13 … AC1032 R2018+), not any "AC10…" text
  if (b.length > 6 && DWG_RELEASES.has(String.fromCharCode(...b.subarray(0, 6)))) return 'image/vnd.dwg';
  return null;
}

/**
 * File name safe to store and to offer for download: no path, no control/format characters (incl. bidi overrides
 * and zero-width), no reserved characters, ≤ 100 characters counted as whole characters (an emoji is never cut in
 * half — a lone surrogate broke storage), Unicode NFC.
 */
export function cleanFileName(raw: string): string {
  const base = (String(raw ?? '').split(/[\\/]/).pop() ?? '').normalize('NFC');
  const s = [...base]
    .filter((ch) => !/[\p{Cc}\p{Cf}\p{Cs}\p{Co}<>:"|?*]/u.test(ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = [...s];
  if (chars.length <= 100) return s;
  const dot = s.lastIndexOf('.');
  const ext = dot > 0 && s.length - dot <= 6 ? s.slice(dot) : '';
  return chars.slice(0, 100 - [...ext].length).join('') + ext;
}

/** Checks a file before it is stored. Returns its real type; throws a DomainError a person can act on. */
export function checkAttachment(name: string, bytes: Uint8Array): { name: string; mime: AttachmentMime; size: number } {
  const clean = cleanFileName(name);
  if (!clean || clean.startsWith('.')) throw new DomainError('INVALID_FILE', '파일 이름이 올바르지 않습니다.');
  if (bytes.length === 0) throw new DomainError('INVALID_FILE', `${clean}: 빈 파일입니다.`);
  if (bytes.length > ATTACHMENT_MAX_BYTES) throw new DomainError('FILE_TOO_LARGE', `${clean}: 3MB를 넘어 올릴 수 없습니다. 파일을 나누거나 담당자에게 메일로 보내 주세요.`);
  const mime = sniffAttachment(bytes);
  if (!mime) throw new DomainError('INVALID_FILE', `${clean}: 올릴 수 있는 형식이 아닙니다(${ATTACHMENT_RULE_TEXT}).`);
  const ext = clean.includes('.') ? clean.slice(clean.lastIndexOf('.') + 1).toLowerCase() : '';
  if (!(ATTACHMENT_TYPES[mime].ext as readonly string[]).includes(ext)) throw new DomainError('INVALID_FILE', `${clean}: 파일 내용(${ATTACHMENT_TYPES[mime].label})과 확장자가 다릅니다.`);
  return { name: clean, mime, size: bytes.length };
}

/** A stored file (has content) vs. an older demo record that kept only the name. */
export const hasContent = (f: FileRef) => typeof f.sha256 === 'string' && /^[a-f0-9]{64}$/.test(f.sha256);

export const FILE_ID = /^f_[a-f0-9]{32}$/;

/** A file the customer can see: its own uploads and staff files shared on purpose. */
export function customerVisible(f: Pick<FileRef, 'uploadedBy' | 'shared'>): boolean {
  return f.uploadedBy !== 'staff' || f.shared === true;
}

/**
 * (re-review) The per-request limit applies to each audience separately: up to N files the customer can see and up
 * to N internal staff files — so a customer that filled its share never blocks staff's internal review notes, and
 * an internal file never counts against (or reveals itself to) the customer.
 */
export function attachmentCounts(files: readonly Pick<FileRef, 'uploadedBy' | 'shared'>[]): { visible: number; internal: number } {
  let visible = 0;
  for (const f of files) if (customerVisible(f)) visible++;
  return { visible, internal: files.length - visible };
}
