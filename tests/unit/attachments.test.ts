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
});
