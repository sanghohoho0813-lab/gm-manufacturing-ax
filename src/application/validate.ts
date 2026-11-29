import { DomainError } from '@/domain/money';
import type { LocalDate } from '@/domain/types';
import { dayNumber, parseLocalDate } from '@/domain/calendar';

/** Input validation helpers. Never trust client values (ids, roles, tenant, prices, quantities). */

export function str(v: unknown, field: string, opts: { min?: number; max?: number; optional?: boolean } = {}): string {
  if (v === undefined || v === null || v === '') {
    if (opts.optional) return '';
    throw new DomainError('REQUIRED', `${field}을(를) 입력해 주세요.`, { field });
  }
  if (typeof v !== 'string') throw new DomainError('INVALID_INPUT', `${field} 형식이 올바르지 않습니다.`, { field });
  const t = v.trim();
  if (opts.min !== undefined && t.length < opts.min) throw new DomainError('INVALID_INPUT', `${field}은(는) ${opts.min}자 이상 입력해 주세요.`, { field });
  if (t.length > (opts.max ?? 2000)) throw new DomainError('INVALID_INPUT', `${field}이(가) 너무 깁니다.`, { field });
  return t;
}

export function int(v: unknown, field: string, opts: { min?: number; max?: number } = {}): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n)) throw new DomainError('INVALID_NUMBER', `${field}: 정수를 입력해 주세요.`, { field, value: v });
  if (opts.min !== undefined && n < opts.min) throw new DomainError('OUT_OF_RANGE', `${field}: ${opts.min.toLocaleString('ko-KR')} 이상이어야 합니다.`, { field, value: n });
  if (opts.max !== undefined && n > opts.max) throw new DomainError('OUT_OF_RANGE', `${field}: ${opts.max.toLocaleString('ko-KR')} 이하이어야 합니다.`, { field, value: n });
  return n;
}

export function num(v: unknown, field: string, opts: { min?: number; max?: number } = {}): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new DomainError('INVALID_NUMBER', `${field}: 숫자를 입력해 주세요.`, { field, value: v });
  if (opts.min !== undefined && n < opts.min) throw new DomainError('OUT_OF_RANGE', `${field}: ${opts.min} 이상이어야 합니다.`, { field, value: n });
  if (opts.max !== undefined && n > opts.max) throw new DomainError('OUT_OF_RANGE', `${field}: ${opts.max} 이하이어야 합니다.`, { field, value: n });
  return n;
}

export function date(v: unknown, field: string, opts: { notBefore?: LocalDate; optional?: boolean } = {}): LocalDate | null {
  if (v === undefined || v === null || v === '') {
    if (opts.optional) return null;
    throw new DomainError('REQUIRED', `${field}을(를) 선택해 주세요.`, { field });
  }
  if (typeof v !== 'string') throw new DomainError('INVALID_INPUT', `${field} 날짜 형식이 올바르지 않습니다.`, { field });
  try {
    parseLocalDate(v);
  } catch {
    throw new DomainError('INVALID_INPUT', `${field} 날짜 형식이 올바르지 않습니다.`, { field });
  }
  if (opts.notBefore && dayNumber(v) < dayNumber(opts.notBefore)) throw new DomainError('PAST_DATE', `${field}은(는) 오늘 이후여야 합니다.`, { field, value: v });
  return v;
}

export function oneOf<T extends string>(v: unknown, field: string, values: readonly T[]): T {
  if (typeof v !== 'string' || !values.includes(v as T)) throw new DomainError('INVALID_INPUT', `${field} 값이 올바르지 않습니다.`, { field, value: v });
  return v as T;
}

export function bool(v: unknown): boolean {
  return v === true;
}

export function arr<T>(v: unknown, field: string, opts: { min?: number; max?: number } = {}): T[] {
  if (!Array.isArray(v)) throw new DomainError('INVALID_INPUT', `${field} 형식이 올바르지 않습니다.`, { field });
  if (opts.min !== undefined && v.length < opts.min) throw new DomainError('REQUIRED', `${field}을(를) ${opts.min}개 이상 입력해 주세요.`, { field });
  if (opts.max !== undefined && v.length > opts.max) throw new DomainError('OUT_OF_RANGE', `${field}은(는) 최대 ${opts.max}개입니다.`, { field });
  return v as T[];
}

export function obj(v: unknown, field: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new DomainError('INVALID_INPUT', `${field} 형식이 올바르지 않습니다.`, { field });
  return v as Record<string, unknown>;
}
