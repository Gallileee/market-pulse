import { describe, expect, it } from 'vitest';
import type { Coin } from './api';
import { addCoin, compareLines, isSlots, removeCoin, ticks, valueAt } from './compare';

const coin = (id: string, price: number[] | undefined) => ({ id, sparkline_in_7d: price && { price } }) as Coin;

describe('the chosen coins', () => {
  it('keep their colour when another is removed, and the free one is used next', () => {
    const slots = ['a', 'b', 'c', null, null];
    const fewer = removeCoin(slots, 'b');
    expect(fewer).toEqual(['a', null, 'c', null, null]);
    expect(addCoin(fewer, 'd')).toEqual(['a', 'd', 'c', null, null]);
  });
  it('are never doubled or more than five', () => {
    const full = ['a', 'b', 'c', 'd', 'e'];
    expect(addCoin(full, 'f')).toBe(full);
    const two = ['a', 'b', null, null, null];
    expect(addCoin(two, 'a')).toBe(two);
  });
  it.each([null, {}, ['a'], ['a', 'a', null, null, null], [1, null, null, null, null]])('refuse a saved %j', (v) => {
    expect(isSlots(v)).toBe(false);
  });
});

describe('compareLines', () => {
  it('starts every coin at zero, whatever its price', () => {
    const { lines } = compareLines(['a', null, 'b', null, null], [coin('a', [100, 150, 50]), coin('b', [0.0002, 0.0003])]);
    expect(lines.map((l) => [l.slot, l.values.map((v) => Math.round(v * 1e6) / 1e6)])).toEqual([[0, [0, 50, -50]], [2, [0, 50]]]);
  });
  it('names the coins it cannot draw', () => {
    const coins = [coin('empty', []), coin('none', undefined), coin('zero', [0, 1])];
    expect(compareLines(['empty', 'none', 'zero', 'gone', null], coins)).toEqual({ lines: [], without: ['empty', 'none', 'zero', 'gone'] });
  });
});

it('reads a line at a share of the week', () => {
  expect([0, 0.4, 0.5, 1].map((s) => valueAt([0, 1, 2], s))).toEqual([0, 1, 1, 2]);
});

it.each([
  [-3, 8, [-5, 0, 5, 10]],
  [1, 9, [0, 5, 10]],
  [-9, -1, [-10, -5, 0]],
  [0, 0, [0, 0.5, 1]],
  [-0.02, 0.05, [-0.02, 0, 0.02, 0.04, 0.06]],
  [-90, 900, [-500, 0, 500, 1000]],
])('puts round steps around %d to %d', (low, high, expected) => {
  const t = ticks(low, high);
  expect(t[0]).toBeLessThanOrEqual(Math.min(0, low));
  expect(t.at(-1)).toBeGreaterThanOrEqual(high);
  expect(t).toContain(0);
  expect(t.length).toBeLessThanOrEqual(7);
  if (high !== 0) expect(t).toEqual(expected);
});
