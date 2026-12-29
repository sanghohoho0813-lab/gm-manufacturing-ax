import { describe, expect, it } from 'vitest';
import { RateLimiter } from '@/infrastructure/auth';

describe('(재검토) RateLimiter reservations', () => {
  it('a reserved-then-refunded key leaves nothing behind; expired keys are pruned past 5000', () => {
    const l = new RateLimiter(10, 1000);
    const size = () => (l as unknown as { hits: Map<string, unknown> }).hits.size;
    for (let i = 0; i < 6000; i++) {
      l.hit(`k${i}`, 0);
      l.refund(`k${i}`, 0);
    }
    expect(size()).toBe(0);
    for (let i = 0; i < 5001; i++) l.hit(`old${i}`, 0);
    l.hit('new', 2000); // old window over → pruned
    expect(size()).toBe(1);
  });
  it('refund never goes below zero and only within the window', () => {
    const l = new RateLimiter(2, 1000);
    l.refund('x', 0);
    l.hit('x', 0);
    l.hit('x', 0);
    expect(l.blocked('x', 10)).toBe(true);
    l.refund('x', 10);
    expect(l.blocked('x', 10)).toBe(false);
  });
});
