'use client';
import { ATTACHMENT_MAX_BYTES, checkAttachment, hasContent, type AttachmentKind } from '@/domain/attachments';
import { DomainError } from '@/domain/money';
import type { FileRef } from '@/domain/types';

/**
 * B-02: one way for screens to attach, open and remove request files — DEMO keeps the bytes in this browser's
 * IndexedDB (the request record goes through the normal command layer); LIVE sends them to the server, which
 * checks the right to the request and stores them in a server-only table.
 */
export type FileResult<T = unknown> = ({ ok: true } & T) | { ok: false; message: string };
export interface FilesPort {
  upload(requestId: string, file: File, kind: AttachmentKind, opts?: { shared?: boolean }): Promise<FileResult<{ fileId: string }>>;
  open(requestId: string, ref: FileRef): Promise<FileResult<{ blob: Blob }>>;
  remove(requestId: string, ref: FileRef): Promise<FileResult>;
}

export async function readChecked(file: File): Promise<{ bytes: Uint8Array; name: string; mime: string; size: number; sha256: string }> {
  // B-02 review P2: refuse by size before reading (a phone video read into memory can crash the tab)
  if (file.size > ATTACHMENT_MAX_BYTES) throw new DomainError('FILE_TOO_LARGE', `${file.name}: 3MB를 넘어 올릴 수 없습니다. 파일을 나누거나 담당자에게 메일로 보내 주세요.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const f = checkAttachment(file.name, bytes);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('');
  return { bytes, ...f, sha256 };
}

export const fileMessage = (e: unknown) => (e instanceof DomainError ? e.message : '파일을 읽지 못했습니다. 다시 선택해 주세요.');
export const noContent = (ref: FileRef) => (hasContent(ref) ? null : ref.contentMissing ? '백업에서 복원한 기록이라 파일 내용이 없습니다. 원본을 다시 붙여 주세요.' : '이 파일은 이전 시연 기록이라 이름만 있고 내용은 없습니다.');

// ---------- DEMO: IndexedDB ----------
const DB = 'gmx-files';
const STORE = 'blobs';
function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function idbDo<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
export const demoBlobKey = (tenantId: string, fileId: string) => `${tenantId}:${fileId}`;
export const demoFiles = {
  put: (key: string, value: { bytes: Uint8Array; mime: string; sha256: string }) => idbDo('readwrite', (s) => s.put(value, key)),
  get: (key: string) => idbDo<{ bytes: Uint8Array; mime: string; sha256: string } | undefined>('readonly', (s) => s.get(key)),
  del: (key: string) => idbDo('readwrite', (s) => s.delete(key)),
  /** B-02 review P2: "시연 데이터 초기화" also removes files uploaded in this browser for that company */
  clearTenant: (tenantId: string) => idbDo('readwrite', (s) => s.delete(IDBKeyRange.bound(`${tenantId}:`, `${tenantId}:\uffff`))),
};

/** A random file id in the same shape the server makes (f_ + 32 hex). */
export function newFileId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return `f_${[...b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Opens a downloaded file for the person: a download with its name (never rendered inside our pages). */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  // the browser reads the name after the click returns — remove the link a moment later
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 30_000);
}
