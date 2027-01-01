import { describe, expect, it } from 'vitest';
import type { Currency, Prices } from './api';
import {
  BACKUP_KEY,
  loadOldTab,
  loadTrades,
  MAX_COINS,
  MAX_TRADES,
  mergePrices,
  parseAmount,
  offersOf,
  OLD_STORAGE_KEY,
  overLimit,
  readAnswered,
  readOldTab,
  readTrade,
  restoreTrade,
  saveAnswered,
  saveTrades,
  STALE_MS,
  STORAGE_KEY,
  toInputValue,
  valuePortfolio as value,
} from './portfolio';
import { buildLedger, type Trade } from './ledger';

const NOW = 1_800_000_000_000;

function holding(coin: string, amount: number, total: number, currency: Currency = 'usd'): Trade {
  return {
    id: `${coin}-${amount}-${currency}`,
    side: 'buy',
    coin: { id: coin, name: coin, symbol: coin.slice(0, 3), image: '' },
    amount,
    total,
    fee: 0,
    currency,
    date: null,
  };
}
const valuePortfolio = (trades: Trade[], ...rest: [Prices, Currency, number]) => value(buildLedger(trades).positions, ...rest);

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
    expect(p.rows.map((r) => [r.position.coin.id, r.value, r.profit, r.profitPct, r.share])).toEqual([
      ['bitcoin', 300, 100, 50, 75],
      ['ethereum', 100, -25, -20, 25],
    ]);
    expect(p.costs).toEqual([
      { currency: 'usd', paid: 325, profit: 75, profitPct: (75 / 325) * 100, sales: 0, realised: 0, realisedPct: null },
    ]);
  });

  it('counts profit in the currency paid and never mixes currencies', () => {
    const p = valuePortfolio([holding('bitcoin', 1, 100, 'eur'), holding('ethereum', 1, 5)], prices, 'usd', NOW);
    expect(p.total).toBe(110);
    expect(p.rows[0]).toMatchObject({ value: 100, profit: -10, profitPct: -10 });
    expect(p.costs).toMatchObject([
      { currency: 'usd', paid: 5, profit: 5, profitPct: 100 },
      { currency: 'eur', paid: 100, profit: -10, profitPct: -10 },
    ]);
  });

  it('leaves a coin without a price out of the value and profit, not out of what was paid', () => {
    const p = valuePortfolio([holding('gone', 5, 50), holding('bitcoin', 1, 50)], prices, 'usd', NOW);
    expect(p.rows.map((r) => r.position.coin.id)).toEqual(['bitcoin', 'gone']);
    expect(p.rows[1]).toMatchObject({ price: null, value: null, profit: null, share: null });
    expect(p.rows[0].share).toBe(100);
    expect(p.total).toBe(100);
    expect(p.costs[0]).toMatchObject({ currency: 'usd', paid: 100, profit: 50, profitPct: 100 });
  });

  it('has no total, instead of zero, when nothing has a price', () => {
    const p = valuePortfolio([holding('gone', 5, 50)], {}, 'usd', NOW);
    expect(p.total).toBeNull();
    expect(p.costs[0]).toMatchObject({ paid: 50, profit: null, profitPct: null });
  });

  it('keeps what sales made apart from the profit on what is held', () => {
    const sale: Trade = { ...holding('bitcoin', 1, 90), id: 's', side: 'sell', date: '2026-01-01' };
    const all: Trade = { ...holding('gone', 1, 30), id: 'x', side: 'sell', date: '2026-01-01' };
    const p = valuePortfolio([holding('bitcoin', 4, 200), sale, holding('gone', 1, 50), all], prices, 'usd', NOW);
    // The coin sold out has no price, and needs none.
    expect(p.total).toBe(300);
    expect(p.rows.map((r) => [r.position.amount, r.value, r.share])).toEqual([[3, 300, 100], [0, 0, null]]);
    expect(p.costs).toEqual([
      { currency: 'usd', paid: 150, profit: 150, profitPct: 100, sales: 2, realised: 20, realisedPct: 20 },
    ]);
  });

  it('does not take a coin that was sold for a known value of zero', () => {
    const sold = [holding('ethereum', 1, 50), { ...holding('ethereum', 1, 60), id: 's', side: 'sell', date: '2026-01-01' } as Trade];
    const p = valuePortfolio([holding('bitcoin', 1, 50), ...sold], {}, 'usd', NOW);
    expect(p.total).toBeNull();
    expect(p.costs[0]).toMatchObject({ paid: 50, profit: null, profitPct: null, realised: 10 });
    const none = valuePortfolio(sold, {}, 'usd', NOW);
    expect(none.total).toBe(0);
    expect(none.costs[0]).toMatchObject({ paid: 0, profit: 0, profitPct: null });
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

describe('restoreTrade', () => {
  const [a, b, c] = [holding('a', 1, 1), holding('b', 1, 1), holding('c', 1, 1)];

  it('puts it back where it was', () => {
    expect(restoreTrade([a, c], b, 1)).toEqual([a, b, c]);
  });
  it('changes nothing when it is already back', () => {
    const all = [a, { ...b }, c];
    expect(restoreTrade(all, b, 1)).toBe(all);
  });
  it('gives it a new id when the old one now belongs to something else', () => {
    const all = restoreTrade([a, { ...b, amount: 2 }], b, 1);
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

describe('readTrade', () => {
  const good: Trade = { ...holding('bitcoin', 1, 5), date: '2026-03-14', fee: 0.5 };
  it('takes a transaction, and one without a fee', () => {
    expect(readTrade(good)).toEqual(good);
    expect(readTrade({ ...good, fee: undefined })).toEqual({ ...good, fee: 0 });
  });
  it.each([
    [{ side: 'swap' }, /neither/],
    [{ total: '5' }, /sum that is not a number/],
    [{ total: -5 }, /below zero/],
    [{ fee: -1 }, /fee below zero/],
    [{ fee: '1' }, /fee that is not a number/],
    [{ fee: 1e300 }, /too large/],
    [{ date: '14.3.2026' }, /not a day/],
    [{ date: 20260314 }, /not a day/],
    [{ date: '2026-02-30' }, /not a day/],
    [{ side: 'sell', date: null }, /sale without a date/],
  ])('refuses %j', (change, reason) => expect(readTrade({ ...good, ...change })).toMatch(reason));
});

it('limits transactions, and separately the coins', () => {
  const list = (n: number, coins: number) => Array.from({ length: n }, (_, i) => holding(`c${i % coins}`, i + 1, 1));
  expect(overLimit(list(MAX_TRADES, MAX_COINS))).toBeNull();
  expect(overLimit(list(MAX_TRADES + 1, 1))).toMatch(/501 transactions.*500/);
  expect(overLimit(list(MAX_COINS + 1, MAX_COINS + 1))).toMatch(/101 coins.*100/);
});

describe('storage', () => {
  const list = [holding('bitcoin', 0.5, 1000, 'czk'), holding('ethereum', 1e-8, 0)];

  it('round-trips', () => {
    const s = memoryStorage();
    expect(saveTrades(list, s)).toBe(true);
    expect(loadTrades(s)).toEqual({ trades: list, problem: false });
    expect(s.data.has(BACKUP_KEY)).toBe(false);
  });

  it('starts empty', () => {
    expect(loadTrades(memoryStorage())).toEqual({ trades: [], problem: false });
  });

  it.each(['{oops', 'null', '42', '[]', '{"version":3,"trades":[]}', '{"version":2,"holdings":[]}', '{"version":2,"trades":{}}'])(
    'survives %s and keeps the original',
    (raw) => {
      const s = memoryStorage({ [STORAGE_KEY]: raw });
      expect(loadTrades(s)).toEqual({ trades: [], problem: true });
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
      { ...good, total: null },
      { ...good, currency: 'gbp' },
      { ...good, currency: 'toString' },
      { ...good, coin: { id: '' } },
      { ...good, coin: undefined },
    ];
    const raw = JSON.stringify({ version: 2, trades: [...broken, good] });
    const s = memoryStorage({ [STORAGE_KEY]: raw });
    expect(loadTrades(s)).toEqual({ trades: [good], problem: true });
    expect(s.data.get(BACKUP_KEY)).toBe(raw);
  });

  it('gives duplicate entries their own ids and drops image addresses that are not https', () => {
    const odd = { ...list[0], coin: { ...list[0].coin, image: 'javascript:alert(1)' } };
    const s = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ version: 2, trades: [odd, odd] }) });
    const { trades, problem } = loadTrades(s);
    expect(problem).toBe(false);
    expect(new Set(trades.map((h) => h.id)).size).toBe(2);
    expect(trades[0].coin.image).toBe('');
  });

  describe('from the first version', () => {
    const coin = { id: 'bitcoin', name: 'Bitcoin', symbol: 'btc', image: 'https://coin-images.coingecko.com/b.png' };
    const old = [
      { id: 'a', coin, amount: 0.1, paid: 1000.55, currency: 'czk' },
      { id: 'b', coin, amount: 0.2, paid: 0, currency: 'czk' },
    ];
    const text = JSON.stringify({ version: 1, holdings: old });

    it('takes every holding over as a purchase without a date', () => {
      const s = memoryStorage({ [OLD_STORAGE_KEY]: text });
      const { trades, problem } = loadTrades(s);
      expect(problem).toBe(false);
      const same = { side: 'buy', coin, fee: 0, currency: 'czk', date: null };
      expect(trades).toEqual([{ ...same, id: 'a', amount: 0.1, total: 1000.55 }, { ...same, id: 'b', amount: 0.2, total: 0 }]);
      expect(buildLedger(trades).positions).toMatchObject([{ amount: 0.3, cost: 1000.55, sales: 0 }]);
      expect([...s.data.keys()]).toEqual([OLD_STORAGE_KEY]);
    });

    it('leaves the old data alone when saving, and does not go back to it', () => {
      const s = memoryStorage({ [OLD_STORAGE_KEY]: text });
      expect(saveTrades([], s)).toBe(true);
      expect(loadTrades(s)).toEqual({ trades: [], problem: false });
      expect(s.data.get(OLD_STORAGE_KEY)).toBe(text);
    });

    it('finds what a tab with the first version has added since', () => {
      const added = (after: unknown, before: string | null = text) => {
        const listed = readOldTab(typeof after === 'string' ? after : JSON.stringify({ version: 1, holdings: after }));
        return offersOf(listed, readOldTab(before).map((t) => t.id), []);
      };
      const more = { ...old[0], id: 'c', amount: 3 };
      expect(added([...old, more])).toMatchObject([{ id: 'c', side: 'buy', amount: 3, total: 1000.55, date: null }]);
      expect(added([more], null)).toHaveLength(1);
      // A removal, a changed amount and an unreadable entry are not additions.
      expect(added([{ ...old[1], amount: 5 }, { ...more, amount: -1 }])).toEqual([]);
      expect(added('{')).toEqual([]);
      expect(added([more], '{')).toHaveLength(1);
    });

    it('offers only what is neither answered nor here, and nothing before an old tab was noticed', () => {
      const listed = readOldTab(text);
      expect(offersOf(listed, null, [])).toEqual([]);
      expect(offersOf(listed, [], []).map((t) => t.id)).toEqual(['a', 'b']);
      expect(offersOf(listed, ['a'], []).map((t) => t.id)).toEqual(['b']);
      expect(offersOf(listed, ['a'], [listed[1]])).toEqual([]);
    });

    it('remembers the answers, and survives damaged ones', () => {
      const s = memoryStorage({ [OLD_STORAGE_KEY]: text });
      expect(loadOldTab(s)).toEqual({ listed: [], answered: null });
      expect(saveAnswered(['a'], s)).toBe(true);
      expect(loadOldTab(s)).toMatchObject({ listed: [{ id: 'a' }, { id: 'b' }], answered: ['a'] });
      expect(['{', 'null', '{"a":1}', '["a",5,null]'].map(readAnswered)).toEqual([[], [], [], ['a']]);
    });

    it('keeps the readable ones and a copy when some are damaged', () => {
      const raw = JSON.stringify({ version: 1, holdings: [{ ...old[0], paid: null }, old[1]] });
      const s = memoryStorage({ [OLD_STORAGE_KEY]: raw });
      const { trades, problem } = loadTrades(s);
      expect([trades.map((t) => t.id), problem]).toEqual([['b'], true]);
      expect(s.data.get(BACKUP_KEY)).toBe(raw);
    });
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
    expect(loadTrades(blocked)).toEqual({ trades: [], problem: false });
    expect(saveTrades(list, blocked)).toBe(false);
    expect(loadOldTab(blocked)).toEqual({ listed: [], answered: null });
    expect(saveAnswered(['a'], blocked)).toBe(false);
  });
});
