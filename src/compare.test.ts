import { describe, expect, it } from 'vitest';
import type { Coin } from './api';
import { addCoin, compareDaily, compareLines, isSlots, removeCoin, segments, spread, ticks, valueAt } from './compare';
import type { DayPrice } from './history';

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
    expect(lines.map((l) => [l.slot, l.values.map((v) => Math.round(v! * 1e6) / 1e6)])).toEqual([[0, [0, 50, -50]], [2, [0, 50]]]);
  });
  it('names the coins it cannot draw', () => {
    const coins = [coin('empty', []), coin('none', undefined), coin('zero', [0, 1])];
    expect(compareLines(['empty', 'none', 'zero', 'gone', null], coins)).toEqual({ lines: [], without: ['empty', 'none', 'zero', 'gone'] });
  });
});

describe('compareDaily', () => {
  const TODAY = 1000;
  const slots = ['a', 'b', null, null, null];
  const coins = [coin('a', undefined), coin('b', undefined)];
  /** One price a day from `from` to `to`, going up by 1 from 10. */
  const days = (from: number, to: number): DayPrice[] => Array.from({ length: to - from + 1 }, (_, i) => [from + i, 10 + i]);
  const compare = (a: DayPrice[], b?: DayPrice[], period = 30) => compareDaily(slots, coins, b ? { a, b } : { a }, period, TODAY);

  it('takes the days of the period and starts every coin at zero', () => {
    const { lines, start, end } = compare(days(900, TODAY), [[970, 4], [985, 8], [TODAY, 2]]);
    expect([start, end]).toEqual([970, TODAY]);
    expect(lines.map((l) => [l.values.length, l.values[0], l.values.at(-1)])).toEqual([[31, 0, 37.5], [31, 0, -50]]);
    expect(lines.map((l) => [l.since, l.until])).toEqual([[null, null], [null, null]]);
  });
  it('leaves a day without a price empty', () => {
    const { lines } = compare([[970, 4], [971, 5], [973, 6]]);
    expect(lines[0].values).toEqual([0, 25, null, 50]);
  });
  it('starts a younger coin on its own first day and says so', () => {
    const { lines, start } = compare(days(970, TODAY), days(990, TODAY));
    expect(start).toBe(970);
    expect(lines[1]).toMatchObject({ since: 990, until: null });
    expect(lines[1].values.slice(18, 21)).toEqual([null, null, 0]);
    expect(lines[1].values[21]).toBeCloseTo(10);
  });
  it('starts with the later one when they are a day or two apart', () => {
    const { lines, start } = compare(days(971, TODAY), days(973, TODAY));
    expect(start).toBe(973);
    expect(lines.map((l) => [l.values[0], l.since])).toEqual([[0, null], [0, null]]);
  });
  it('begins with the prices when all coins are younger than the period', () => {
    expect(compare(days(990, TODAY), days(995, TODAY), 365).start).toBe(990);
  });
  it('says when the prices of one end earlier', () => {
    const { lines, end } = compare(days(970, 980), days(970, 999));
    expect(end).toBe(999);
    expect(lines.map((l) => l.until)).toEqual([980, null]);
    expect(lines[0].values.at(-1)).toBeNull();
  });
  it('does not count from a price of zero', () => {
    const { lines } = compare([[970, 0], [971, 0], [980, 2], [981, 3]], days(970, TODAY));
    expect(lines[0].since).toBe(980);
    expect(lines[0].values.slice(9, 12)).toEqual([null, 0, 50]);
  });
  it('names the coins it cannot draw', () => {
    expect(compare([[TODAY, 5]], [])).toMatchObject({ lines: [], without: ['a', 'b'] });
    // Its two days are over before the other one begins.
    expect(compare(days(970, 971), days(972, TODAY)).without).toEqual(['a']);
    expect(compare(days(900, 950)).without).toEqual(['a', 'b']);
    expect(compareDaily(['constructor', null, null, null, null], [coin('constructor', undefined)], {}, 30, TODAY).without).toEqual(['constructor']);
  });
});

it('cuts a line where values are missing', () => {
  expect(segments([null, 0, 1, null, null, 2, null])).toEqual([[[1, 0], [2, 1]], [[5, 2]]]);
  expect(segments([null])).toEqual([]);
});

it.each([
  [[50, 10]],
  [[50, 50, 48]],
  [[0, 0]],
  [[99, 98, 20]],
])('puts labels for %j where they do not cover each other', (wanted) => {
  const placed = spread(wanted, 13, 10, 90);
  const sorted = [...placed].sort((a, b) => a - b);
  sorted.forEach((y, i) => i && expect(y - sorted[i - 1]).toBeGreaterThanOrEqual(13));
  expect(sorted[0]).toBeGreaterThanOrEqual(10);
  expect(sorted.at(-1)).toBeLessThanOrEqual(90);
  // In the order of the lines.
  wanted.forEach((a, i) => wanted.forEach((b, j) => a < b && expect(placed[i]).toBeLessThan(placed[j])));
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
