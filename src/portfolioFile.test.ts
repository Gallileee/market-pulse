import { describe, expect, it } from 'vitest';
import type { Currency } from './api';
import { MAX_HOLDINGS, type Holding } from './portfolio';
import { fileName, FORMAT, planImport, readPortfolioFile, writePortfolioFile, type PortfolioFile } from './portfolioFile';

const NOW = new Date(2026, 11, 2, 9, 30);

function holding(id: string, coin = 'bitcoin', amount = 1, paid = 100, currency: Currency = 'usd'): Holding {
  const image = `https://coin-images.coingecko.com/${coin}.png`;
  return { id, coin: { id: coin, name: coin, symbol: coin.slice(0, 3), image }, amount, paid, currency };
}
const file = (holdings: unknown, rest: object = {}) => JSON.stringify({ format: FORMAT, version: 1, holdings, ...rest });
const read = (text: string) => readPortfolioFile(text) as PortfolioFile;

describe('the file', () => {
  it('reads back exactly what was written', () => {
    const list = [holding('a', 'bitcoin', 0.1 + 0.2, 1e15, 'czk'), holding('b', 'shiba-inu', 1e-18, 0, 'eur')];
    expect(read(writePortfolioFile(list, NOW))).toEqual({ holdings: list, exportedAt: NOW, skipped: [] });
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
    [file([], { version: 2 }), /newer version/],
    [file([], { version: '1' }), /missing or unknown/],
    [file([], { version: 0 }), /missing or unknown/],
    [file({}), /no list/],
    [file([]), /no holdings/],
    [file([{ ...holding('a'), amount: '1' }]), /Entry 1 has an amount that is not a number/],
    [file(Array.from({ length: MAX_HOLDINGS + 1 }, (_, i) => holding(`h${i}`))), /101 holdings.*up to 100/],
  ])('refuses %.40s', (text, reason) => {
    expect((readPortfolioFile(text) as { error: string }).error).toMatch(reason);
  });

  it('keeps the readable entries and says what is wrong with each of the others', () => {
    const good = holding('ok');
    const { holdings, skipped } = read(
      file([
        null,
        { ...good, coin: null },
        { ...good, amount: '0.5' },
        { ...good, amount: 0 },
        { ...good, paid: undefined },
        { ...good, paid: -1 },
        good,
        { ...good, currency: 'gbp' },
        { ...good, coin: { id: 'x'.repeat(201) } },
      ]).replace(/\]\}$/, `,${JSON.stringify(good).replace('"amount":1', '"amount":1e999')}]}`),
    );
    expect(holdings).toEqual([good]);
    expect(skipped).toEqual([
      { entry: 1, reason: 'is not a holding' },
      { entry: 2, reason: 'has no coin id' },
      { entry: 3, reason: 'has an amount that is not a number' },
      { entry: 4, reason: 'has an amount that is not above zero' },
      { entry: 5, reason: 'has a paid sum that is not a number' },
      { entry: 6, reason: 'has a paid sum below zero' },
      { entry: 8, reason: 'is not paid in USD, EUR, CZK' },
      { entry: 9, reason: 'has a coin id that is too long' },
      { entry: 10, reason: 'has a number too large or too small to work with' },
    ]);
  });

  it('accepts the least a person would write by hand, with a byte order mark', () => {
    const { holdings, exportedAt } = read(
      '\uFEFF' + file([{ coin: { id: 'bitcoin' }, amount: 1, paid: 5, currency: 'usd' }], { exportedAt: 'yesterday' }),
    );
    expect(holdings[0]).toMatchObject({ coin: { id: 'bitcoin', name: 'bitcoin', symbol: '', image: '' }, amount: 1 });
    expect(holdings[0].id).toBeTruthy();
    expect(exportedAt).toBeNull();
  });

  it('gives copied entries their own ids and shortens endless names', () => {
    const long = holding('a');
    long.coin.name = 'x'.repeat(5000);
    const { holdings } = read(file([long, long]));
    expect(new Set(holdings.map((h) => h.id)).size).toBe(2);
    expect(holdings[0].coin.name).toHaveLength(200);
  });

  it.each([
    'https://tracker.example/pixel.png',
    'http://assets.coingecko.com/a.png',
    'https://evilcoingecko.com/a.png',
    'https://assets.coingecko.com.evil.example/a.png',
    'https://assets.coingecko.com@evil.example/a.png',
    'javascript:alert(1)',
  ])('does not load a picture from %s', (image) => {
    const h = holding('a');
    expect(read(file([{ ...h, coin: { ...h.coin, image } }])).holdings[0].coin.image).toBe('');
  });
});

it.each(['__proto__', '\ud800', 'a\udc00b', 'two,ids', 'with space', '..'])('refuses the coin id %j', (id) => {
  const h = holding('a');
  const { skipped, holdings } = read(file([{ ...h, coin: { ...h.coin, id } }, h]));
  expect(skipped).toEqual([{ entry: 1, reason: 'has a coin id that CoinGecko could not have' }]);
  expect(holdings).toEqual([h]);
});

describe('planImport', () => {
  const effects = (current: Holding[], incoming: Holding[]) =>
    planImport(current, incoming, 'merge').entries.map((e) => e.effect);

  it('merges what is new and leaves the rest alone', () => {
    const mine = [holding('a'), holding('b', 'ethereum', 5)];
    const incoming = [holding('a'), holding('b', 'ethereum', 7), holding('c', 'solana')];
    const plan = planImport(mine, incoming, 'merge');
    expect(plan.entries.map((e) => e.effect)).toEqual(['same', 'kept', 'added']);
    expect(plan.result).toEqual([...mine, incoming[2]]);
    expect(plan).toMatchObject({ added: 1, lost: 0, tooMany: false });
  });

  it('adds nothing the second time', () => {
    const incoming = [holding('a'), holding('b')];
    const once = planImport([], incoming, 'merge').result;
    expect(planImport(once, incoming, 'merge')).toMatchObject({ added: 0, result: once });
  });

  it('recognises the same purchase under another id, once for each one here', () => {
    expect(effects([holding('mine')], [holding('x'), holding('y')])).toEqual(['same', 'added']);
    expect(effects([holding('a'), holding('b')], [holding('x'), holding('a')])).toEqual(['same', 'same']);
    expect(effects([holding('a', 'bitcoin', 1, 100, 'usd')], [holding('x', 'bitcoin', 1, 100, 'eur')])).toEqual(['added']);
  });

  it('replaces everything and counts what is missing or different in the file', () => {
    const incoming = [holding('a'), holding('z', 'solana'), holding('c', 'solana', 2)];
    const mine = [holding('a'), holding('b', 'ethereum'), holding('c', 'solana', 3)];
    expect(planImport(mine, incoming, 'replace')).toMatchObject({ added: 3, lost: 2, result: incoming });
  });

  it('notices when both together would not fit', () => {
    const many = (prefix: string, coin: string) => Array.from({ length: 60 }, (_, i) => holding(prefix + i, coin, i + 1));
    expect(planImport(many('a', 'bitcoin'), many('b', 'solana'), 'merge').tooMany).toBe(true);
    expect(planImport(many('a', 'bitcoin'), many('b', 'solana'), 'replace').tooMany).toBe(false);
  });
});
