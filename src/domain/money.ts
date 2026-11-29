/**
 * Money & quantity contract.
 *  - All money is integer KRW. Intermediate material cost math uses integer milli-won
 *    (grams × KRW/kg is exactly milli-won) so that no floating error accumulates.
 *  - Rounding: half-up to the nearest won at the end of a calculation unit (per batch / per unit).
 *  - Suggested selling prices are rounded UP to the nearest 10 KRW.
 */

export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export function assertInt(value: number, field: string, opts: { min?: number; max?: number } = {}): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    throw new DomainError('INVALID_NUMBER', `${field}: 정수만 입력할 수 있습니다.`, { field, value });
  }
  if (opts.min !== undefined && value < opts.min) {
    throw new DomainError('OUT_OF_RANGE', `${field}: ${opts.min} 이상이어야 합니다.`, { field, value });
  }
  if (opts.max !== undefined && value > opts.max) {
    throw new DomainError('OUT_OF_RANGE', `${field}: ${opts.max} 이하이어야 합니다.`, { field, value });
  }
  return value;
}

export function assertFiniteNumber(value: number, field: string, opts: { min?: number; max?: number } = {}): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new DomainError('INVALID_NUMBER', `${field}: 숫자를 입력해 주세요.`, { field, value });
  }
  if (opts.min !== undefined && value < opts.min) {
    throw new DomainError('OUT_OF_RANGE', `${field}: ${opts.min} 이상이어야 합니다.`, { field, value });
  }
  if (opts.max !== undefined && value > opts.max) {
    throw new DomainError('OUT_OF_RANGE', `${field}: ${opts.max} 이하이어야 합니다.`, { field, value });
  }
  return value;
}

/** Half-up rounding for non-negative and negative values (symmetric, away from zero at .5). */
export function roundHalfUp(value: number): number {
  if (!Number.isFinite(value)) throw new DomainError('INVALID_NUMBER', '계산값이 올바르지 않습니다.');
  return value >= 0 ? Math.floor(value + 0.5) : -Math.floor(-value + 0.5);
}

export function milliToWon(milli: number): number {
  return roundHalfUp(milli / 1000);
}

/** Cost in milli-won of `qtyBase` units of a material with `price` (KRW/kg if unit kg, KRW/ea if ea). */
export function materialMilliCost(qtyBase: number, price: number, unit: 'kg' | 'ea'): number {
  return unit === 'kg' ? qtyBase * price : qtyBase * price * 1000;
}

export function ceilTo(value: number, step: number): number {
  if (step <= 0) return Math.ceil(value);
  return Math.ceil(value / step) * step;
}

/** Margin in basis points; null when price is 0 (undefined margin). */
export function marginBp(price: number, cost: number): number | null {
  if (price <= 0) return null;
  return roundHalfUp(((price - cost) / price) * 10000);
}

export function priceForMargin(cost: number, targetMarginBp: number): number {
  if (targetMarginBp >= 10000) throw new DomainError('OUT_OF_RANGE', '목표 마진은 100% 미만이어야 합니다.');
  return ceilTo(cost / (1 - targetMarginBp / 10000), 10);
}

export function bpToPct(bp: number | null, digits = 1): string {
  if (bp === null || bp === undefined) return '—';
  return `${(bp / 100).toFixed(digits)}%`;
}

export function formatKRW(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${Math.round(value).toLocaleString('ko-KR')}원`;
}

/** Compact Korean money: 1.2억 / 3,450만 / 12,300원 */
export function formatKRWCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 100_000_000) return `${sign}${(abs / 100_000_000).toFixed(abs >= 1_000_000_000 ? 1 : 2)}억원`;
  if (abs >= 10_000) return `${sign}${Math.round(abs / 10_000).toLocaleString('ko-KR')}만원`;
  return `${sign}${Math.round(abs).toLocaleString('ko-KR')}원`;
}

export function formatGrams(g: number): string {
  if (g === 0) return '0kg'; // zero is shown in the same unit as the rest of a kg table
  if (Math.abs(g) >= 1000) return `${(g / 1000).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}kg`;
  return `${Math.round(g).toLocaleString('ko-KR')}g`;
}

export function formatQty(qty: number, unit: 'kg' | 'ea' | 'EA'): string {
  if (unit === 'kg') return formatGrams(qty);
  return `${Math.round(qty).toLocaleString('ko-KR')}개`;
}

export function sum(values: number[]): number {
  let s = 0;
  for (const v of values) s += v;
  return s;
}
