import { BODY_LIMIT, PLATFORM_BODY_CAP, bodyLimit, rfc8187, tooLargeMessage } from '@/server/bodyLimit';
import { describe, expect, it } from 'vitest';
import { ATTACHMENT_MAX_BYTES, checkAttachment, cleanFileName, sniffAttachment } from '@/domain/attachments';

const bytes = (head: number[] | string, len = 64) => {
  const h = typeof head === 'string' ? [...head].map((c) => c.charCodeAt(0)) : head;
  const b = new Uint8Array(Math.max(len, h.length));
  b.set(h);
  return b;
};
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe('B-02 attachment rules (shared by DEMO, LIVE server and screens)', () => {
  it('the real type comes from the file signature, not the name', () => {
    expect(sniffAttachment(bytes('%PDF-1.7'))).toBe('application/pdf');
    expect(sniffAttachment(bytes(PNG))).toBe('image/png');
    expect(sniffAttachment(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    const webp = bytes('RIFF....WEBPVP8 ');
    expect(sniffAttachment(webp)).toBe('image/webp');
    expect(sniffAttachment(bytes('AC1032'))).toBe('image/vnd.dwg');
    expect(sniffAttachment(bytes('MZ\x90\x00'))).toBeNull(); // a Windows program
    expect(sniffAttachment(bytes('<svg onload=alert(1)>'))).toBeNull(); // SVG/HTML are never accepted
  });

  it('refuses renamed programs, type/extension mismatch, empty and too large files', () => {
    expect(() => checkAttachment('도면.pdf', bytes('MZ\x90\x00'))).toThrow(/형식이 아닙니다/);
    expect(() => checkAttachment('도면.pdf', bytes(PNG))).toThrow(/확장자가 다릅니다/);
    expect(() => checkAttachment('a.pdf', new Uint8Array(0))).toThrow(/빈 파일/);
    expect(() => checkAttachment('a.pdf', bytes('%PDF-', ATTACHMENT_MAX_BYTES + 1))).toThrow(/3MB/);
    expect(checkAttachment('C:\\Users\\kim\\Desktop\\현장 사진.JPG', bytes([0xff, 0xd8, 0xff]))).toEqual({ name: '현장 사진.JPG', mime: 'image/jpeg', size: 64 });
  });

  it('file names: no path, no control or reserved characters, long names keep their extension', () => {
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('a\u0000b<c>:"d|?*.pdf')).toBe('abcd.pdf');
    const long = `${'가'.repeat(150)}.pdf`;
    expect(cleanFileName(long)).toHaveLength(100);
    expect(cleanFileName(long).endsWith('.pdf')).toBe(true);
    expect(() => checkAttachment('.pdf', bytes('%PDF-'))).toThrow(/이름/);
  });

  it('B-02 review: names are cut by whole characters (an emoji never breaks), invisible/direction characters are removed; DWG needs a real release code', () => {
    const name = cleanFileName(`${'a'.repeat(95)}😀${'b'.repeat(10)}.pdf`);
    expect(name).toBe(`${'a'.repeat(95)}😀.pdf`);
    expect(name.isWellFormed()).toBe(true);
    expect(cleanFileName('invoice\u202Efdp.exe.pdf')).toBe('invoicefdp.exe.pdf'); // right-to-left override spoofing
    expect(cleanFileName('도\u200b면\u0085.pdf')).toBe('도면.pdf'); // zero-width + C1 control
    expect(cleanFileName('\u1100\u1161.pdf')).toBe('가.pdf'); // NFC (macOS decomposed Korean)
    expect(sniffAttachment(bytes('AC1015\0\0'))).toBe('image/vnd.dwg');
    expect(sniffAttachment(bytes('AC10<html><script>'))).toBeNull();
    expect(sniffAttachment(bytes('AC1099'))).toBeNull();
  });
});

describe('B-02 review: LIVE upload body limit and download name', () => {
  it('a 3MB file as base64 JSON fits the upload limit, which stays under the platform cap; other routes keep the small limit', () => {
    const body = JSON.stringify({ tenant: 'sme-live', requestId: 'req_'.padEnd(40, 'x'), kind: 'drawing', commandId: 'cmd_'.padEnd(80, 'x'), name: '가'.repeat(100) + '.pdf', shared: true, data: 'A'.repeat(Math.ceil(ATTACHMENT_MAX_BYTES / 3) * 4) });
    expect(body.length).toBeLessThanOrEqual(bodyLimit(['attachments']));
    expect(bodyLimit(['attachments'])).toBeLessThan(PLATFORM_BODY_CAP);
    expect(bodyLimit(['attachments', 'remove'])).toBe(BODY_LIMIT.default);
    expect(bodyLimit(['command'])).toBe(BODY_LIMIT.default);
    expect(tooLargeMessage(['attachments'])).toMatch(/3MB/);
  });

  it('download names are fully percent-encoded (apostrophe, brackets) and never throw on broken characters', () => {
    expect(rfc8187("it's (최종).pdf")).toBe('it%27s%20%28%EC%B5%9C%EC%A2%85%29.pdf');
    expect(() => rfc8187('a\ud800b.pdf')).not.toThrow();
  });
});
