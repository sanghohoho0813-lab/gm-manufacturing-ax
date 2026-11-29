import type { LocalDate } from './types';

/**
 * Local-date helpers. Business dates are calendar days in the tenant timezone (default Asia/Seoul);
 * timestamps are UTC ISO strings. We never use the server timezone.
 */

const DEFAULT_TZ = 'Asia/Seoul';

export function toLocalDate(iso: string | Date, timeZone = DEFAULT_TZ): LocalDate {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function parseLocalDate(date: LocalDate): { y: number; m: number; d: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`Invalid local date: ${date}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  // round-trip check rejects impossible dates such as 2026-12-45 or 2026-02-30
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) throw new Error(`Invalid local date: ${date}`);
  return { y, m, d };
}

/** Day index since epoch for a local date (timezone independent arithmetic). */
export function dayNumber(date: LocalDate): number {
  const { y, m, d } = parseLocalDate(date);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function fromDayNumber(n: number): LocalDate {
  const dt = new Date(n * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return fromDayNumber(dayNumber(date) + days);
}

export function diffDays(a: LocalDate, b: LocalDate): number {
  return dayNumber(a) - dayNumber(b);
}

/** 0 = Sunday … 6 = Saturday */
export function weekday(date: LocalDate): number {
  return new Date(dayNumber(date) * 86_400_000).getUTCDay();
}

export function isWorkDay(date: LocalDate, workDays: number[]): boolean {
  return workDays.includes(weekday(date));
}

export function nextWorkDay(date: LocalDate, workDays: number[], includeSelf = true): LocalDate {
  let cur = includeSelf ? date : addDays(date, 1);
  for (let i = 0; i < 14; i++) {
    if (isWorkDay(cur, workDays)) return cur;
    cur = addDays(cur, 1);
  }
  throw new Error('No work day configured');
}

export function addWorkDays(date: LocalDate, n: number, workDays: number[]): LocalDate {
  let cur = date;
  let remaining = n;
  while (remaining > 0) {
    cur = addDays(cur, 1);
    if (isWorkDay(cur, workDays)) remaining--;
  }
  return cur;
}

export function workDaysBetween(from: LocalDate, to: LocalDate, workDays: number[]): number {
  if (dayNumber(to) <= dayNumber(from)) return 0;
  let count = 0;
  let cur = from;
  while (dayNumber(cur) < dayNumber(to)) {
    cur = addDays(cur, 1);
    if (isWorkDay(cur, workDays)) count++;
  }
  return count;
}

const WEEKDAY_KO = ['일', '월', '화', '수', '목', '금', '토'];

export function formatLocalDate(date: LocalDate | null | undefined, style: 'short' | 'long' = 'short'): string {
  if (!date) return '—';
  const { y, m, d } = parseLocalDate(date);
  const wd = WEEKDAY_KO[weekday(date)];
  if (style === 'long') return `${y}년 ${m}월 ${d}일 (${wd})`;
  return `${String(m).padStart(2, '0')}.${String(d).padStart(2, '0')} (${wd})`;
}

export function formatDateTime(iso: string | null | undefined, timeZone = DEFAULT_TZ): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const date = toLocalDate(d, timeZone);
  const time = new Intl.DateTimeFormat('ko-KR', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  return `${formatLocalDate(date)} ${time}`;
}

export function hoursBetween(aIso: string, bIso: string): number {
  return (new Date(bIso).getTime() - new Date(aIso).getTime()) / 3_600_000;
}

export function monthKey(date: LocalDate): string {
  return date.slice(0, 7);
}
