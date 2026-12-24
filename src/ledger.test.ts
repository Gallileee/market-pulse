import { describe, expect, it } from 'vitest';
import type { Currency } from './api';
import { brokenBy, buildLedger, dayNumber, fromUnits, isDate, sellable, toUnits, type Side, type Trade } from './ledger';

let n = 0;
interface Extra {
  fee?: number;
  coin?: string;
  currency?: Currency;
  id?: string;
}
function trade(side: Side, date: string | null, amount: number, total: number, x: Extra = {}): Trade {
  const { fee = 0, coin = 'btc', currency = 'usd', id = `t${++n}` } = x;
  return { id, side, coin: { id: coin, name: coin, symbol: coin, image: '' }, amount, total, fee, currency, date };
}
const buy = (date: string | null, amount: number, total: number, x?: Extra) => trade('buy', date, amount, total, x);
const sell = (date: string | null, amount: number, total: number, x?: Extra) => trade('sell', date, amount, total, x);
const only = (...trades: Trade[]) => {
  const { positions } = buildLedger(trades);
  expect(positions).toHaveLength(1);
  return positions[0];
};

describe('exact decimals', () => {
  it.each([0, 1, 0.1, 0.30000000000000004, 1e-18, 1.234567890123456e-18, 1e15, 99999999999999.9, 1e-7, 123.456])('keeps %s', (v) => {
    expect(fromUnits(toUnits(v))).toBe(v);
    expect(fromUnits(-toUnits(v))).toBe(v === 0 ? 0 : -v);
  });
});

describe('dates', () => {
  it.each(['2026-12-24', '2024-02-29', '2009-01-03'])('takes %s', (d) => expect(isDate(d)).toBe(true));
  it.each(['2026-02-30', '2025-02-29', '2026-13-01', '0026-12-24', '2008-12-31', '24.12.2026', '2026-1-1', '', null, 20260101, '2026-12-24T00:00'])(
    'refuses %s',
    (d) => expect(isDate(d)).toBe(false),
  );
});

describe('a position', () => {
  it('puts the fee of a purchase into its cost', () => {
    expect(only(buy('2026-01-01', 2, 100, { fee: 1.5 }))).toMatchObject({ amount: 2, cost: 101.5, sales: 0, realised: 0 });
  });

  it('takes a part of the average cost out with a part of the coins', () => {
    const p = only(buy('2026-01-01', 1, 100), buy('2026-01-02', 3, 500), sell('2026-01-03', 1, 200, { fee: 5 }));
    // 600 for 4 is 150 each; 200 − 5 − 150 = 45.
    expect(p).toMatchObject({ amount: 3, cost: 450, sales: 1, soldCost: 150, realised: 45 });
  });

  it('uses the average at the time of the sale, not one including later purchases', () => {
    const p = only(buy('2026-01-01', 1, 100), sell('2026-01-02', 0.5, 80), buy('2026-01-03', 1, 1000));
    expect(p).toMatchObject({ amount: 1.5, cost: 1050, realised: 30 });
  });

  it('leaves nothing behind when all is sold, whatever floating point makes of the sum', () => {
    const buys = Array.from({ length: 10 }, (_, i) => buy(`2026-01-0${(i % 9) + 1}`, 0.1, 0.1));
    expect(only(...buys, sell('2026-02-01', 1, 1))).toMatchObject({ amount: 0, cost: 0, soldCost: 1, realised: 0 });
    expect(only(buy(null, 0.1, 1), buy(null, 0.2, 2), sell('2026-01-01', 0.3, 3))).toMatchObject({ amount: 0, cost: 0, realised: 0 });
  });

  it('loses nothing in thirds', () => {
    const p = only(buy(null, 3, 100), ...[1, 2, 3].map((d) => sell(`2026-01-0${d}`, 1, 50)));
    expect(p).toMatchObject({ amount: 0, cost: 0, soldCost: 100, realised: 50 });
  });

  it('sells all even if the sum has more digits than a number holds', () => {
    const buys = [buy(null, 1e15, 1), buy(null, 1e-18, 1)];
    expect(only(...buys, sell('2026-01-01', 1e15, 5))).toMatchObject({ amount: 0, cost: 0, realised: 3 });
  });

  it('starts anew after everything was sold', () => {
    const p = only(buy('2026-01-01', 1, 100), sell('2026-01-02', 1, 300), buy('2026-01-03', 2, 50));
    expect(p).toMatchObject({ amount: 2, cost: 50, soldCost: 100, realised: 200 });
  });

  it('counts coins got for nothing and a fee above the proceeds', () => {
    expect(only(buy(null, 1, 0), sell('2026-01-01', 0.5, 1, { fee: 3 }))).toMatchObject({ amount: 0.5, cost: 0, realised: -2 });
  });

  it('counts purchases before sales on the same day, in whichever order they were entered', () => {
    const list = [sell('2026-01-01', 1, 110), buy('2026-01-01', 1, 100), buy('2026-01-01', 1, 120)];
    expect(only(...list)).toMatchObject({ amount: 1, cost: 110, realised: 0 });
    expect(only(...list.toReversed())).toMatchObject({ amount: 1, cost: 110, realised: 0 });
  });

  it('counts an undated purchase as the oldest', () => {
    expect(only(sell('2010-01-01', 1, 5), buy(null, 1, 2))).toMatchObject({ amount: 0, realised: 3 });
  });

  it('keeps currencies apart in money and together in coins held', () => {
    const l = buildLedger([buy('2026-01-01', 1, 100), buy('2026-01-01', 2, 180, { currency: 'eur' }), sell('2026-01-05', 1, 120)]);
    expect(l.positions.map((p) => [p.currency, p.amount, p.realised])).toEqual([['usd', 0, 20], ['eur', 2, 0]]);
    expect(l.steps.get('btc')).toEqual([{ day: dayNumber('2026-01-01'), amount: 3 }, { day: dayNumber('2026-01-05'), amount: 2 }]);
  });
});

describe('a sale of more than was held', () => {
  it('does not count, and does not disturb the rest', () => {
    const early = sell('2026-01-01', 1, 500);
    const l = buildLedger([early, buy('2026-01-02', 1, 100), sell('2026-01-03', 1, 150)]);
    expect([...l.short]).toEqual([early.id]);
    expect(l.positions[0]).toMatchObject({ amount: 0, sales: 1, realised: 50 });
    expect(l.counted).toHaveLength(2);
  });

  it('makes no position on its own, nor from coins bought in another currency', () => {
    const l = buildLedger([buy('2026-01-01', 1, 100, { currency: 'eur' }), sell('2026-01-02', 1, 100)]);
    expect(l.short.size).toBe(1);
    expect(l.positions.map((p) => p.currency)).toEqual(['eur']);
  });

  it('is found before saving, whichever sale it hits', () => {
    const b = buy('2026-01-01', 1, 100);
    const late = sell('2026-01-10', 0.8, 90);
    const ids = (t: Trade) => brokenBy([b, late], t).map((x) => x.id);
    expect(ids(sell('2026-01-05', 0.2, 1))).toEqual([]);
    expect(ids(sell('2026-01-05', 0.5, 1))).toEqual([late.id]);
    expect(ids(sell('2026-01-10', 0.5, 1, { id: 'new' }))).toEqual(['new']);
    expect(ids(sell('2025-12-31', 0.1, 1, { id: 'new' }))).toEqual(['new']);
    expect(ids({ ...b, amount: 0.5 })).toEqual([late.id]);
    expect(ids({ ...b, date: '2026-01-11' })).toEqual([late.id]);
    expect(ids({ ...b, currency: 'eur' })).toEqual([late.id]);
    expect(ids({ ...late, amount: 1 })).toEqual([]);
  });

  it('does not stop a purchase that was missing, even if a later sale is then the one too many', () => {
    const first = buy('2026-01-01', 1, 1);
    const list = [first, sell('2026-02-01', 5, 1), sell('2026-03-01', 1, 1)];
    expect(brokenBy(list, buy('2026-01-02', 4, 1))).toEqual([]);
    expect(brokenBy(list, { ...first, amount: 5 })).toEqual([]);
    expect(brokenBy(list, { ...first, amount: 0.5 })).toHaveLength(1);
  });

  it('is not blamed on a change that has nothing to do with it', () => {
    expect(brokenBy([sell('2026-01-01', 1, 1)], buy('2026-02-01', 1, 1))).toEqual([]);
  });
});

describe('what can be sold on a day', () => {
  const list = [buy('2026-01-01', 1, 1), sell('2026-01-10', 0.7, 1), buy('2026-01-20', 2, 1)];
  it.each([
    ['2025-12-31', 0],
    ['2026-01-01', 0.3],
    ['2026-01-10', 0.3],
    ['2026-01-19', 0.3],
    ['2026-01-20', 2.3],
  ])('%s: %s', (date, most) => {
    expect(sellable(list, 'btc', 'usd', date)).toBe(most);
    if (most) expect(brokenBy(list, sell(date, most, 1))).toEqual([]);
    expect(brokenBy(list, sell(date, most + 0.01, 1))).not.toEqual([]);
  });

  it('is never rounded up to more than there is', () => {
    const eth = [99.54017068862915, 0.419049758911133, 1.436046142578125].map((a, i) => buy(`2026-01-0${i + 1}`, a, 1));
    const all = [...eth, sell('2026-03-01', 0.672807235717773, 1)];
    const most = sellable(all, 'btc', 'usd', '2026-02-01');
    expect(most).toBeCloseTo(100.722459354400635, 10);
    expect(brokenBy(all, sell('2026-02-01', most, 1))).toEqual([]);
  });

  it('is nothing for another coin or currency', () => {
    expect(sellable(list, 'eth', 'usd', '2026-02-01')).toBe(0);
    expect(sellable(list, 'btc', 'eur', '2026-02-01')).toBe(0);
  });
});

describe('random histories', () => {
  // A small generator with a seed, so a failure can be repeated.
  const random = (seed: number) => () => ((seed = (seed * 48271) % 2147483647) - 1) / 2147483646;

  it('balance to the cent and do not depend on the order of entry', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = random(seed);
      const cents = () => Math.floor(r() * 100_000) / 100;
      const trades = Array.from({ length: 12 }, () => {
        const date = `2026-01-${String(1 + Math.floor(r() * 15)).padStart(2, '0')}`;
        return trade(r() < 0.55 ? 'buy' : 'sell', date, (1 + Math.floor(r() * 500)) / 100, cents(), { fee: Math.floor(r() * 300) / 100 });
      });
      const l = buildLedger(trades);

      // Whole hundredths and cents, added without any division, are exact in floating point.
      const sum = (pick: (t: Trade) => number) => l.counted.reduce((s, t) => s + Math.round(pick(t) * 100), 0);
      const sign = (t: Trade) => (t.side === 'buy' ? 1 : -1);
      const p = l.positions[0];
      expect(l.counted.length + l.short.size).toBe(12);
      if (!p) continue;
      expect(Math.round(p.amount * 100)).toBe(sum((t) => sign(t) * t.amount));
      const netPaid = sum((t) => sign(t) * t.total) + sum((t) => t.fee);
      expect((p.cost - p.realised) * 100).toBeCloseTo(netPaid, 5);
      expect([...l.realised.values()].reduce((a, b) => a + b, 0)).toBeCloseTo(p.realised, 6);
      expect(p.amount).toBeGreaterThanOrEqual(0);
      if (p.amount === 0) expect(p.cost).toBe(0);

      const other = buildLedger(trades.toReversed().filter((t) => !l.short.has(t.id)));
      expect(other.short.size).toBe(0);
      expect(other.positions[0].realised).toBeCloseTo(p.realised, 8);
    }
  });
});
