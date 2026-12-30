// A stand-in for CoinGecko. Every request the page makes is answered here; one to
// any other host fails the test, so the suite never depends on the network.
import { test as base, expect, type Page } from '@playwright/test';

type Currency = 'usd' | 'eur' | 'czk';

export const RATES: Record<Currency, number> = { usd: 1, eur: 0.9, czk: 20 };
export const NOW = new Date('2026-12-22T12:00:00Z');

interface FakeCoin {
  id: string;
  name: string;
  symbol: string;
  usd: number;
  change: number;
}

const COINS: FakeCoin[] = [
  { id: 'bitcoin', name: 'Bitcoin', symbol: 'btc', usd: 100_000, change: 2 },
  { id: 'ethereum', name: 'Ethereum', symbol: 'eth', usd: 4_000, change: -3 },
  { id: 'solana', name: 'Solana', symbol: 'sol', usd: 200, change: 8 },
  { id: 'dogecoin', name: 'Dogecoin', symbol: 'doge', usd: 0.4, change: -1 },
];
/** Not in the top list; only the search finds it. */
const VERTCOIN: FakeCoin = { id: 'vertcoin', name: 'Vertcoin', symbol: 'vtc', usd: 0.05, change: 0 };

const image = (id: string) => `https://coin-images.coingecko.com/coins/images/1/large/${id}.png?1696501400`;

type Endpoint = 'markets' | 'global' | 'history' | 'prices' | 'search';

export class FakeApi {
  /** Status to answer with instead of data. */
  broken: Partial<Record<Endpoint, number>> = {};
  prices: Record<string, number> = Object.fromEntries([...COINS, VERTCOIN].map((c) => [c.id, c.usd]));
  /** Coins whose prices begin only this many days ago. */
  youngerThan: Record<string, number> = {};
  /** The price a year ago as a share of the one now, if not 0.8. */
  yearAgo: Record<string, number> = {};
  /** Status to answer with to a history request of one coin. */
  brokenCoins: Record<string, number> = {};
  requests: { endpoint: Endpoint; url: URL }[] = [];
  images: string[] = [];
  unexpected: string[] = [];

  count(endpoint: Endpoint) {
    return this.requests.filter((r) => r.endpoint === endpoint).length;
  }

  answer(url: URL): { endpoint: Endpoint; body: unknown } | null {
    const path = url.pathname.replace('/api/v3', '');
    const query = url.searchParams;
    const rate = RATES[(query.get('vs_currency') ?? 'usd') as Currency];

    if (path === '/coins/markets') return { endpoint: 'markets', body: COINS.map((c, i) => this.market(c, i, rate)) };
    if (path === '/global') return { endpoint: 'global', body: { data: GLOBAL } };
    if (path === '/search') {
      const q = query.get('query')!.toLowerCase();
      const coins = [...COINS, VERTCOIN].filter((c) => c.name.toLowerCase().includes(q));
      return {
        endpoint: 'search',
        body: { coins: coins.map((c) => ({ id: c.id, name: c.name, symbol: c.symbol, market_cap_rank: 900, large: image(c.id) })) },
      };
    }
    if (path === '/simple/price') {
      const quotes = query.get('ids')!.split(',').flatMap((id) => {
        const usd = this.prices[id];
        if (usd == null) return [];
        const perCurrency = Object.entries(RATES).map(([c, r]) => [c, usd * r]);
        return [[id, { ...Object.fromEntries(perCurrency), last_updated_at: NOW.getTime() / 1000 }]];
      });
      return { endpoint: 'prices', body: Object.fromEntries(quotes) };
    }
    const chart = /^\/coins\/([^/]+)\/market_chart$/.exec(path);
    if (chart) return { endpoint: 'history', body: this.history(chart[1], rate, Number(query.get('days'))) };
    return null;
  }

  history(id: string, rate: number, days: number) {
    const from = this.yearAgo[id] ?? 0.8;
    const price = (share: number) => this.prices[id] * rate * (from + (1 - from) * share);
    if (days > 90) {
      // Like CoinGecko: one price at each midnight UTC, the first one short of a year ago, and the current one.
      const midnight = Math.floor(NOW.getTime() / 86_400_000) * 86_400_000;
      const first = Math.min(days - 1, this.youngerThan[id] ?? days);
      const daily = Array.from({ length: first + 1 }, (_, i) => [midnight - (first - i) * 86_400_000, price(1 - (first - i) / days)]);
      return { prices: [...daily, [NOW.getTime(), price(1)]], total_volumes: daily };
    }
    const step = (days * 86_400_000) / 60;
    const prices = Array.from({ length: 61 }, (_, i) => [
      NOW.getTime() - (60 - i) * step,
      price(i / 60),
    ]);
    return { prices, total_volumes: prices.map(([t]) => [t, 1e9]) };
  }

  market(c: FakeCoin, i: number, rate: number) {
    const price = this.prices[c.id] * rate;
    return {
      id: c.id,
      symbol: c.symbol,
      name: c.name,
      image: image(c.id),
      current_price: price,
      market_cap: price * 1e7,
      market_cap_rank: i + 1,
      total_volume: price * 1e5,
      high_24h: price * 1.05,
      low_24h: price * 0.95,
      price_change_percentage_1h_in_currency: 0.1,
      price_change_percentage_24h_in_currency: c.change,
      price_change_percentage_7d_in_currency: c.change * 2,
      circulating_supply: 1e7,
      max_supply: null,
      ath: price * 2,
      ath_change_percentage: -50,
      sparkline_in_7d: { price: [1, 1 + c.change / 200, 1 + c.change / 50].map((n) => n * price) },
    };
  }
}

const GLOBAL = {
  total_market_cap: { usd: 3e12, eur: 2.7e12, czk: 6e13 },
  total_volume: { usd: 1e11, eur: 9e10, czk: 2e12 },
  market_cap_percentage: { btc: 55, eth: 12 },
  market_cap_change_percentage_24h_usd: 1.5,
  active_cryptocurrencies: 17_000,
};

const PIXEL = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="#888"/></svg>';

export const test = base.extend<{ api: FakeApi }>({
  api: [
    async ({ page }, run) => {
      const api = new FakeApi();
      const crashes: string[] = [];
      page.on('pageerror', (error) => crashes.push(String(error)));
      await page.route(
        (url) => url.hostname !== 'localhost',
        async (route) => {
          const url = new URL(route.request().url());
          if (url.hostname === 'coin-images.coingecko.com') {
            api.images.push(url.pathname);
            return route.fulfill({ contentType: 'image/svg+xml', body: PIXEL });
          }
          const answer = url.hostname === 'api.coingecko.com' ? api.answer(url) : null;
          if (!answer) {
            api.unexpected.push(url.href);
            return route.abort();
          }
          api.requests.push({ endpoint: answer.endpoint, url });
          const coin = /coins\/([^/]+)\/market_chart/.exec(url.pathname)?.[1];
          const broken = (coin && api.brokenCoins[coin]) || api.broken[answer.endpoint];
          return route.fulfill({ status: broken ?? 200, json: broken ? {} : answer.body });
        },
      );
      await run(api);
      expect(api.unexpected, 'requests to unknown addresses').toEqual([]);
      expect(crashes, 'uncaught errors').toEqual([]);
    },
    { auto: true },
  ],
  // Tests decide when time passes, so refreshes and retries don't have to be waited for.
  page: async ({ page }, run) => {
    await page.clock.install({ time: NOW });
    await run(page);
  },
});

export { expect };

export const holding = (id: string, amount: number, paid: number, currency: Currency = 'usd') => {
  const coin = [...COINS, VERTCOIN].find((c) => c.id === id)!;
  return { id: `h-${id}`, coin: { id, name: coin.name, symbol: coin.symbol, image: image(id) }, amount, paid, currency };
};

/** Opens the portfolio with holdings as the first version saved them, without dates. */
export async function openPortfolio(page: Page, holdings: ReturnType<typeof holding>[] = []) {
  if (holdings.length) {
    await page.addInitScript((saved) => {
      if (!localStorage.getItem('mp:portfolio')) localStorage.setItem('mp:portfolio', saved);
    }, JSON.stringify({ version: 1, holdings }));
  }
  await page.goto('./#portfolio');
}

export function trade(side: 'buy' | 'sell', id: string, date: string | null, amount: number, total: number, more: object = {}) {
  const { coin, currency } = holding(id, amount, total);
  return { id: `${side}-${id}-${date}`, side, coin, amount, total, fee: 0, currency, date, ...more };
}

/** Opens the portfolio with transactions saved by an earlier visit. */
export async function openTrades(page: Page, trades: ReturnType<typeof trade>[]) {
  await page.addInitScript((saved) => {
    if (!localStorage.getItem('mp:portfolio:v2')) localStorage.setItem('mp:portfolio:v2', saved);
  }, JSON.stringify({ version: 2, trades }));
  await page.goto('./#portfolio');
}

/** Another tab saves something else. */
export const saveElsewhere = (page: Page, trades: ReturnType<typeof trade>[]) =>
  page.evaluate((saved) => {
    localStorage.setItem('mp:portfolio:v2', saved);
    dispatchEvent(new StorageEvent('storage', { key: 'mp:portfolio:v2' }));
  }, JSON.stringify({ version: 2, trades }));

/** The figures of one holding, by the coin's name. */
export const row = (page: Page, coin: string) => page.locator('.holdings tbody tr').filter({ hasText: coin });

export async function expectNoSidewaysScroll(page: Page) {
  const spill = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(spill).toBe(0);
}
