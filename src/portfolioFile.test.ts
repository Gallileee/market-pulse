import { describe, expect, it } from 'vitest';
import type { Currency } from './api';
import type { Trade } from './ledger';
import { MAX_TRADES } from './portfolio';
import { fileName, FORMAT, planImport, readPortfolioFile, writePortfolioFile, type PortfolioFile } from './portfolioFile';

const NOW = new Date(2026, 11, 2, 9, 30);

function trade(id: string, coin = 'bitcoin', amount = 1, total = 100, currency: Currency = 'usd'): Trade {
  const image = `https://coin-images.coingecko.com/${coin}.png`;
  return { id, side: 'buy', coin: { id: coin, name: coin, symbol: coin.slice(0, 3), image }, amount, total, fee: 0, currency, date: '2026-03-14' };
}
const file = (trades: unknown, rest: object = {}) => JSON.stringify({ format: FORMAT, version: 2, trades, ...rest });
const oldFile = (holdings: unknown) => JSON.stringify({ format: FORMAT, version: 1, holdings });
const read = (text: string) => readPortfolioFile(text, NOW.getTime()) as PortfolioFile;

describe('the file', () => {
  it('reads back exactly what was written', () => {
    const list = [trade('a', 'bitcoin', 0.1 + 0.2, 1e15, 'czk'), trade('b', 'shiba-inu', 1e-18, 0, 'eur')];
    expect(read(writePortfolioFile(list, NOW))).toEqual({ trades: list, exportedAt: NOW, skipped: [] });
  });

  it('is named by the day', () => {
    expect(fileName(NOW)).toBe('market-pulse-portfolio-2026-12-02.json');
  });

  it.each([
    ['', /not valid JSON/],
    ['{"format":', /not valid JSON/],
    ['['.repeat(500_000), /not valid JSON/],
    ['null', /not a portfolio/],
    ['42', /not a portfolio/],
    ['[]', /not a portfolio/],
    ['{"version":1,"holdings":[]}', /not a portfolio/],
    [file([], { version: 3 }), /newer version/],
    [file([], { version: '1' }), /missing or unknown/],
    [file([], { version: 0 }), /missing or unknown/],
    [file({}), /no list of transactions/],
    [file([]), /nothing in it/],
    [file([{ ...trade('a'), amount: '1' }]), /Entry 1 has an amount that is not a number/],
    [file(Array.from({ length: MAX_TRADES + 1 }, (_, i) => trade(`h${i}`))), /501 transactions.*up to 500/],
  ])('refuses %.40s', (text, reason) => {
    expect((readPortfolioFile(text) as { error: string }).error).toMatch(reason);
  });

  it('keeps the readable entries and says what is wrong with each of the others', () => {
    const good = trade('ok');
    const { trades, skipped } = read(
      file([
        null,
        { ...good, coin: null },
        { ...good, amount: '0.5' },
        { ...good, amount: 0 },
        { ...good, total: undefined },
        { ...good, total: -1 },
        good,
        { ...good, currency: 'gbp' },
        { ...good, coin: { id: 'x'.repeat(201) } },
      ]).replace(/\]\}$/, `,${JSON.stringify(good).replace('"amount":1', '"amount":1e999')}]}`),
    );
    expect(trades).toEqual([good]);
    expect(skipped).toEqual([
      { entry: 1, reason: 'is not a transaction' },
      { entry: 2, reason: 'has no coin id' },
      { entry: 3, reason: 'has an amount that is not a number' },
      { entry: 4, reason: 'has an amount that is not above zero' },
      { entry: 5, reason: 'has a paid or received sum that is not a number' },
      { entry: 6, reason: 'has a paid or received sum below zero' },
      { entry: 8, reason: 'is not in USD, EUR, CZK' },
      { entry: 9, reason: 'has a coin id that is too long' },
      { entry: 10, reason: 'has a number too large or too small to work with' },
    ]);
  });

  it('accepts the least a person would write by hand, with a byte order mark', () => {
    const { trades, exportedAt } = read(
      '\uFEFF' + file([{ side: 'buy', coin: { id: 'bitcoin' }, amount: 1, total: 5, currency: 'usd' }], { exportedAt: 'yesterday' }),
    );
    expect(trades[0]).toMatchObject({ coin: { id: 'bitcoin', name: 'bitcoin', symbol: '', image: '' }, amount: 1 });
    expect(trades[0].id).toBeTruthy();
    expect(exportedAt).toBeNull();
  });

  it('gives copied entries their own ids and shortens endless names', () => {
    const long = trade('a');
    long.coin.name = 'x'.repeat(5000);
    const { trades } = read(file([long, long]));
    expect(new Set(trades.map((h) => h.id)).size).toBe(2);
    expect(trades[0].coin.name).toHaveLength(200);
  });

  it.each([
    'https://tracker.example/pixel.png',
    'http://assets.coingecko.com/a.png',
    'https://evilcoingecko.com/a.png',
    'https://assets.coingecko.com.evil.example/a.png',
    'https://assets.coingecko.com@evil.example/a.png',
    'javascript:alert(1)',
  ])('does not load a picture from %s', (image) => {
    const h = trade('a');
    expect(read(file([{ ...h, coin: { ...h.coin, image } }])).trades[0].coin.image).toBe('');
  });
});

it.each(['__proto__', '\ud800', 'a\udc00b', 'two,ids', 'with space', '..'])('refuses the coin id %j', (id) => {
  const h = trade('a');
  const { skipped, trades } = read(file([{ ...h, coin: { ...h.coin, id } }, h]));
  expect(skipped).toEqual([{ entry: 1, reason: 'has a coin id that CoinGecko could not have' }]);
  expect(trades).toEqual([h]);
});

describe('dates in a file', () => {
  const dated = (date: unknown, side = 'buy') => read(file([{ ...trade('a'), date, side }, trade('b')]));
  it('may be a day ahead, because of time zones, and no further', () => {
    expect(dated('2026-12-03').skipped).toEqual([]);
    expect(dated('2026-12-04').skipped).toEqual([{ entry: 1, reason: 'has a date in the future' }]);
  });
  it('are required for a sale only', () => {
    expect(dated(undefined).trades[0].date).toBeNull();
    expect(dated(null, 'sell').skipped).toEqual([{ entry: 1, reason: 'is a sale without a date' }]);
  });
});

describe('a file of version 1', () => {
  const { coin } = trade('a');
  const old = { id: 'a', coin, amount: 0.5, paid: 40_000, currency: 'usd' };

  it('is read as purchases without a date', () => {
    expect(read(oldFile([old]))).toMatchObject({
      trades: [{ id: 'a', side: 'buy', coin, amount: 0.5, total: 40_000, fee: 0, currency: 'usd', date: null }],
      skipped: [],
    });
    expect(read(oldFile([{ ...old, paid: '1' }, old])).skipped).toEqual([
      { entry: 1, reason: 'has a paid or received sum that is not a number' },
    ]);
  });

  it('adds nothing to the portfolio it was saved from, even once a day was filled in', () => {
    const { trades } = read(oldFile([old]));
    expect(planImport(trades, trades, 'merge')).toMatchObject({ added: 0, entries: [{ effect: 'same' }] });
    const mine = [{ ...trades[0], date: '2026-01-05' }];
    expect(planImport(mine, trades, 'merge')).toMatchObject({ added: 0, entries: [{ effect: 'kept' }], result: mine });
  });
});

it('says how many sales an import would leave without coins', () => {
  const sale: Trade = { ...trade('s'), side: 'sell', date: '2026-04-01' };
  expect(planImport([], [sale], 'merge').short).toBe(1);
  expect(planImport([trade('a')], [sale], 'merge').short).toBe(0);
  expect(planImport([trade('a')], [sale], 'replace').short).toBe(1);
});

describe('planImport', () => {
  const effects = (current: Trade[], incoming: Trade[]) =>
    planImport(current, incoming, 'merge').entries.map((e) => e.effect);

  it('merges what is new and leaves the rest alone', () => {
    const mine = [trade('a'), trade('b', 'ethereum', 5)];
    const incoming = [trade('a'), trade('b', 'ethereum', 7), trade('c', 'solana')];
    const plan = planImport(mine, incoming, 'merge');
    expect(plan.entries.map((e) => e.effect)).toEqual(['same', 'kept', 'added']);
    expect(plan.result).toEqual([...mine, incoming[2]]);
    expect(plan).toMatchObject({ added: 1, lost: 0, over: null, short: 0 });
  });

  it('adds nothing the second time', () => {
    const incoming = [trade('a'), trade('b')];
    const once = planImport([], incoming, 'merge').result;
    expect(planImport(once, incoming, 'merge')).toMatchObject({ added: 0, result: once });
  });

  it('recognises the same purchase under another id, once for each one here', () => {
    expect(effects([trade('mine')], [trade('x'), trade('y')])).toEqual(['same', 'added']);
    expect(effects([trade('a'), trade('b')], [trade('x'), trade('a')])).toEqual(['same', 'same']);
    expect(effects([trade('a', 'bitcoin', 1, 100, 'usd')], [trade('x', 'bitcoin', 1, 100, 'eur')])).toEqual(['added']);
  });

  it('replaces everything and counts what is missing or different in the file', () => {
    const incoming = [trade('a'), trade('z', 'solana'), trade('c', 'solana', 2)];
    const mine = [trade('a'), trade('b', 'ethereum'), trade('c', 'solana', 3)];
    expect(planImport(mine, incoming, 'replace')).toMatchObject({ added: 3, lost: 2, result: incoming });
  });

  it('notices when both together would not fit', () => {
    const many = (prefix: string, coin: string) => Array.from({ length: 300 }, (_, i) => trade(prefix + i, coin, i + 1));
    expect(planImport(many('a', 'bitcoin'), many('b', 'solana'), 'merge').over).toMatch(/600 transactions/);
    expect(planImport(many('a', 'bitcoin'), many('b', 'solana'), 'replace').over).toBeNull();
  });
});
