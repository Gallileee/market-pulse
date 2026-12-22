import { describe, expect, it } from 'vitest';
import { axisStep, formatAge, formatAmount, formatShare, makeFormatters, trend } from './format';

const usd = makeFormatters('usd');

describe('money', () => {
  it.each([
    [null, '—'],
    [0, '$0.00'],
    [0.5, '$0.50'],
    [0.00001234, '<$0.01'],
    [-0.004, '-<$0.01'],
    [0.01, '$0.01'],
    [1234.5, '$1,234.50'],
    [-1234.5, '-$1,234.50'],
    [2_500_000_000, '$2.5B'],
  ])('formats %s as %s', (v, text) => {
    expect(usd.money(v)).toBe(text);
  });

  it('puts a sign on profit but not on zero', () => {
    expect(usd.signed(12)).toBe('+$12.00');
    expect(usd.signed(-12)).toBe('-$12.00');
    expect(usd.signed(0)).toBe('$0.00');
    expect(usd.signed(null)).toBe('—');
  });

  it('uses the symbol of the currency', () => {
    expect(makeFormatters('eur').money(1)).toBe('€1.00');
    expect(makeFormatters('czk').money(1)).toMatch(/^Kč\s?1\.00$/);
  });
});

describe('amounts and shares', () => {
  it.each([
    [0.5, '0.5'],
    [1234.56789, '1,234.56789'],
    [1e-8, '0.00000001'],
    [1.5e-12, '0.0000000000015'],
    [420_000_000_000_000, '420T'],
  ])('formats %d coins as %s', (v, text) => {
    expect(formatAmount(v)).toBe(text);
  });

  it.each([
    [null, '—'],
    [100, '100.0%'],
    [33.333, '33.3%'],
    [0.01, '<0.1%'],
    [99.99, '>99.9%'],
  ])('formats a share of %s as %s', (v, text) => {
    expect(formatShare(v)).toBe(text);
  });
});

it('calls a change that rounds to zero flat', () => {
  expect([trend(0.004), trend(-0.004), trend(1), trend(-1), trend(null)]).toEqual(['flat', 'flat', 'up', 'down', 'flat']);
});

it.each([
  [0, 0.01],
  [70_000, 0.01],
  [0.4, 0.0001],
  [0.0004, 1e-7],
  [1e-30, 1e-15],
])('steps a scale up to %d by %d', (highest, step) => {
  expect(axisStep(highest)).toBeCloseTo(step, 18);
});

it.each([
  [-3000, 'just now'],
  [4000, 'just now'],
  [12_000, '12s ago'],
  [59_900, '1 min ago'],
  [185_000, '3 min ago'],
  [7_300_000, '2 h ago'],
])('says %d ms was %s', (ms, text) => {
  expect(formatAge(ms)).toBe(text);
});
