import { ATTACHMENT_MAX_BYTES } from '@/domain/attachments';

/**
 * Largest request body each LIVE API route accepts. B-02 review P0: an upload carries the file as base64 inside
 * JSON (3MB file → 4MB text), so it has its own limit — still under Vercel's 4.5MB request body cap.
 */
export const BODY_LIMIT = {
  restore: 25_000_000,
  attachments: Math.ceil(ATTACHMENT_MAX_BYTES / 3) * 4 + 8_192,
  default: 512_000,
} as const;
export const PLATFORM_BODY_CAP = 4_500_000;

export function bodyLimit(path: string[]): number {
  if (path.length === 1 && (path[0] === 'restore' || path[0] === 'attachments')) return BODY_LIMIT[path[0]];
  return BODY_LIMIT.default;
}

export const tooLargeMessage = (path: string[]) => (path[0] === 'attachments' && path.length === 1 ? '파일이 너무 큽니다(파일당 3MB까지).' : '요청이 너무 큽니다.');

/** RFC 8187 value for filename*: percent-encode everything outside attr-char (encodeURIComponent leaves ' ( ) * ! raw). */
export const rfc8187 = (s: string) => encodeURIComponent(s.toWellFormed()).replace(/['()*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
