/**
 * (B-23 review) How much a role without recipes may learn about "how many can be made now".
 * The exact count divided into the visible stock of the limiting material gives its amount per unit (within 0.2%),
 * so roles without recipes get it rounded DOWN to one significant digit: 674 → 600, 1,234 → 1,000, 7 → 7 — enough
 * to answer "can we make this order?", not enough to work back a ratio. Never rounds up (no false promise).
 */
export function roughDown(n: number): number {
  if (!(n >= 10)) return Math.max(0, Math.floor(n));
  const unit = 10 ** Math.floor(Math.log10(n));
  return Math.floor(n / unit) * unit;
}

/** "600개 이상" for a rounded count, "7개" for an exact small one. */
export function roughText(n: number): string {
  return n >= 10 ? `${n.toLocaleString('ko-KR')}개 이상` : `${n.toLocaleString('ko-KR')}개`;
}
