import { describe, expect, it } from 'vitest';
import type { Currency, Prices } from './api';
import {
  BACKUP_KEY,
  loadHoldings,
  mergePrices,
  parseAmount,
  restoreHolding,
  saveHoldings,
  STALE_MS,
  STORAGE_KEY,
  toInputValue,
  valuePortfolio,
  type Holding,
} from './portfolio';

const NOW = 1_800_000_000_000;

function holding(coin: string, amount: number, paid: number, currency: Currency = 'usd'): Holding {
  return {
    id: `${coin}-${amount}-${currency}`,
    coin: { id: coin, name: coin, symbol: coin.slice(0, 3), image: '' },
    amount,
    paid,
    currency,
  };
}

const prices: Prices = {
  bitcoin: { usd: 100, eur: 90, czk: 2000, at: NOW },
  ethereum: { usd: 10, eur: 9, czk: 200, at: NOW },
  gone: { usd: null, eur: null, czk: null, at: null },
};

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('parseAmount', () => {
  it.each([
    ['2', 2],
    ['0.5', 0.5],
    ['0,5', 0.5],
    ['0,125', 0.125],
    [',5', 0.5],
    ['.5', 0.5],
    ['5,', 5],
    ['1.234', 1.234],
    ['12,3456', 12.3456],
    ['1234,567', 1234.567],
    [' 1 234,50 ', 1234.5],
    ['1\u00a0234\u202f567', 1234567],
    ['1,234.56', 1234.56],
    ['1.234,56', 1234.56],
    ['1,234,567', 1234567],
    ['1.234.567', 1234567],
    ['0.00000001', 1e-8],
    ['0', 0],
  ])('reads %j as %d', (text, value) => {
    expect(parseAmount(text)).toEqual({ value });
  });

  it.each(['1,234', '12,345', '123,000'])('refuses to guess what %j means', (text) => {
    const result = parseAmount(text);
    expect(result).toHaveProperty('error');
    expect((result as { error: string }).error).toContain(text.replace(',', '.'));
    expect((result as { error: string }).error).toContain(text.replace(',', ''));
  });

  it.each([
    '', '  ', '-1', '+1', '1e5', 'abc', '1 2', '12 34', '1,2,3', '1.2.3', '1,23.4', '1.234,567.8', '.', ',',
    'Infinity', '0x10', '$5', '1,234,56', '9999999999999999999', `0.${'0'.repeat(30)}1`,
  ])('rejects %j', (text) => {
    expect(parseAmount(text)).toHaveProperty('error');
  });

  it('reads back what the edit form is filled with', () => {
    for (const n of [0, 0.1, 1.234, 1e-8, 1.5e-18, 1234567.891, 1e15, 0.30000000000000004]) {
      expect(parseAmount(toInputValue(n))).toEqual({ value: n });
    }
  });
});

describe('valuePortfolio', () => {
  it('values holdings, their profit and share', () => {
    const p = valuePortfolio([holding('ethereum', 10, 125), holding('bitcoin', 3, 200)], prices, 'usd', NOW);
    expect(p.total).toBe(400);
    expect(p.rows.map((r) => [r.holding.coin.id, r.value, r.profit, r.profitPct, r.share])).toEqual([
      ['bitcoin', 300, 100, 50, 75],
      ['ethereum', 100, -25, -20, 25],
    ]);
    expect(p.costs).toEqual([{ currency: 'usd', paid: 325, profit: 75, profitPct: (75 / 325) * 100 }]);
  });

  it('counts profit in the currency paid and never mixes currencies', () => {
    const p = valuePortfolio([holding('bitcoin', 1, 100, 'eur'), holding('ethereum', 1, 5)], prices, 'usd', NOW);
    expect(p.total).toBe(110);
    expect(p.rows[0]).toMatchObject({ value: 100, profit: -10, profitPct: -10 });
    expect(p.costs).toEqual([
      { currency: 'usd', paid: 5, profit: 5, profitPct: 100 },
      { currency: 'eur', paid: 100, profit: -10, profitPct: -10 },
    ]);
  });

  it('leaves a coin without a price out of the value and profit, not out of what was paid', () => {
    const p = valuePortfolio([holding('gone', 5, 50), holding('bitcoin', 1, 50)], prices, 'usd', NOW);
    expect(p.rows.map((r) => r.holding.coin.id)).toEqual(['bitcoin', 'gone']);
    expect(p.rows[1]).toMatchObject({ price: null, value: null, profit: null, share: null });
    expect(p.rows[0].share).toBe(100);
    expect(p.total).toBe(100);
    expect(p.costs[0]).toEqual({ currency: 'usd', paid: 100, profit: 50, profitPct: 100 });
  });

  it('has no total, instead of zero, when nothing has a price', () => {
    const p = valuePortfolio([holding('gone', 5, 50)], {}, 'usd', NOW);
    expect(p.total).toBeNull();
    expect(p.costs[0]).toMatchObject({ paid: 50, profit: null, profitPct: null });
  });

  it('gives no percentage for something that cost nothing', () => {
    const p = valuePortfolio([holding('bitcoin', 1, 0)], prices, 'usd', NOW);
    expect(p.rows[0]).toMatchObject({ profit: 100, profitPct: null });
  });

  it('does not divide by zero when everything is worth nothing', () => {
    const p = valuePortfolio([holding('x', 1, 10)], { x: { usd: 0, eur: 0, czk: 0, at: NOW } }, 'usd', NOW);
    expect(p.total).toBe(0);
    expect(p.rows[0]).toMatchObject({ share: null, profitPct: -100 });
  });

  it('shows floating point noise as no profit', () => {
    const p = valuePortfolio([holding('x', 3, 0.3)], { x: { usd: 0.1, eur: 1, czk: 1, at: NOW } }, 'usd', NOW);
    expect(p.rows[0].profit).toBe(0);
    const at = { eur: 1, czk: 1, at: NOW };
    const sum = valuePortfolio(
      [holding('a', 1, 1), holding('b', 1, 1), holding('c', 1, 1)],
      { a: { usd: 1.1, ...at }, b: { usd: 1.2, ...at }, c: { usd: 0.7, ...at } },
      'usd',
      NOW,
    );
    expect(sum.costs[0].profit).toBe(0);
  });

  it('marks old prices, and prices of unknown age', () => {
    const p = valuePortfolio(
      [holding('fresh', 3, 1), holding('old', 2, 1), holding('ageless', 1, 1)],
      {
        fresh: { usd: 1, eur: 1, czk: 1, at: NOW - STALE_MS },
        old: { usd: 1, eur: 1, czk: 1, at: NOW - STALE_MS - 1 },
        ageless: { usd: 1, eur: 1, czk: 1, at: null },
      },
      'usd',
      NOW,
    );
    expect(p.rows.map((r) => r.stale)).toEqual([false, true, true]);
  });

  it('does not find prices on the object prototype', () => {
    expect(valuePortfolio([holding('constructor', 1, 1)], {}, 'usd', NOW).total).toBeNull();
  });
});

describe('mergePrices', () => {
  it('keeps the last known price, with its time, when a refresh has none', () => {
    const none = { usd: null, eur: null, czk: null, at: null };
    const merged = mergePrices(prices, { bitcoin: none, fresh: none, ethereum: { usd: 11, eur: 10, czk: 220, at: NOW + 1 } });
    expect(merged.bitcoin).toBe(prices.bitcoin);
    expect(merged.ethereum.usd).toBe(11);
    expect(merged.fresh).toBe(none);
  });
});

describe('restoreHolding', () => {
  const [a, b, c] = [holding('a', 1, 1), holding('b', 1, 1), holding('c', 1, 1)];

  it('puts it back where it was', () => {
    expect(restoreHolding([a, c], b, 1)).toEqual([a, b, c]);
  });
  it('changes nothing when it is already back', () => {
    const all = [a, { ...b }, c];
    expect(restoreHolding(all, b, 1)).toBe(all);
  });
  it('gives it a new id when the old one now belongs to something else', () => {
    const all = restoreHolding([a, { ...b, amount: 2 }], b, 1);
    expect(all).toHaveLength(3);
    expect(new Set(all.map((h) => h.id)).size).toBe(3);
  });
});

describe('mergePrices with awkward input', () => {
  it('does not let an older answer replace a newer price', () => {
    const older = { usd: 90, eur: 80, czk: 1800, at: NOW - 60_000 };
    expect(mergePrices(prices, { bitcoin: older }).bitcoin).toBe(prices.bitcoin);
  });

  it('stores a coin called __proto__ like any other', () => {
    const none = { usd: null, eur: null, czk: null, at: null };
    expect(Object.hasOwn(mergePrices({}, Object.fromEntries([['__proto__', none]])), '__proto__')).toBe(true);
  });
});

describe('storage', () => {
  const list = [holding('bitcoin', 0.5, 1000, 'czk'), holding('ethereum', 1e-8, 0)];

  it('round-trips', () => {
    const s = memoryStorage();
    expect(saveHoldings(list, s)).toBe(true);
    expect(loadHoldings(s)).toEqual({ holdings: list, problem: false });
    expect(s.data.has(BACKUP_KEY)).toBe(false);
  });

  it('starts empty', () => {
    expect(loadHoldings(memoryStorage())).toEqual({ holdings: [], problem: false });
  });

  it.each(['{oops', 'null', '42', '[]', '{"version":2,"holdings":[]}', '{"version":1,"holdings":{}}'])(
    'survives %s and keeps the original',
    (raw) => {
      const s = memoryStorage({ [STORAGE_KEY]: raw });
      expect(loadHoldings(s)).toEqual({ holdings: [], problem: true });
      expect(s.data.get(BACKUP_KEY)).toBe(raw);
    },
  );

  it('keeps the readable entries when others are broken', () => {
    const [good] = list;
    const broken = [
      null,
      { ...good, amount: '5' },
      { ...good, amount: -1 },
      { ...good, amount: 0 },
      { ...good, amount: 1e300 },
      { ...good, paid: null },
      { ...good, currency: 'gbp' },
      { ...good, currency: 'toString' },
      { ...good, coin: { id: '' } },
      { ...good, coin: undefined },
    ];
    const raw = JSON.stringify({ version: 1, holdings: [...broken, good] });
    const s = memoryStorage({ [STORAGE_KEY]: raw });
    expect(loadHoldings(s)).toEqual({ holdings: [good], problem: true });
    expect(s.data.get(BACKUP_KEY)).toBe(raw);
  });

  it('gives duplicate entries their own ids and drops image addresses that are not https', () => {
    const odd = { ...list[0], coin: { ...list[0].coin, image: 'javascript:alert(1)' } };
    const s = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ version: 1, holdings: [odd, odd] }) });
    const { holdings, problem } = loadHoldings(s);
    expect(problem).toBe(false);
    expect(new Set(holdings.map((h) => h.id)).size).toBe(2);
    expect(holdings[0].coin.image).toBe('');
  });

  it('reports storage that cannot be used', () => {
    const blocked = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(loadHoldings(blocked)).toEqual({ holdings: [], problem: false });
    expect(saveHoldings(list, blocked)).toBe(false);
  });
});
