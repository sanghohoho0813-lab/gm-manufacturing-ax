import { describe, expect, it } from 'vitest';
import { perProductQty } from '@/domain/shipping';

describe('(red team) quantities of different products are never added into one number', () => {
  const name = (id: string) => ({ a: '실란트 A', b: '프라이머 B' })[id] ?? id;
  it('one product → just the quantity; two products → each named; zero lines dropped', () => {
    expect(perProductQty([{ productId: 'a', q: 1200 }], (l) => l.q, name)).toBe('1,200개');
    expect(perProductQty([{ productId: 'a', q: 200 }, { productId: 'b', q: 1000 }], (l) => l.q, name)).toBe('실란트 A 200개, 프라이머 B 1,000개');
    expect(perProductQty([{ productId: 'a', q: 0 }, { productId: 'b', q: 1000 }], (l) => l.q, name)).toBe('1,000개');
  });
});
