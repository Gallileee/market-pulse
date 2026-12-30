// Thin client for the public CoinGecko API (no key needed).
// Responses are cached in memory so switching back and forth between coins,
// ranges and currencies doesn't burn through the free rate limit.

export const CURRENCIES = ['usd', 'eur', 'czk'] as const;
export type Currency = (typeof CURRENCIES)[number];
export type Range = '1' | '7' | '30' | '90' | '365';

export interface Coin {
  id: string;
  symbol: string;
  name: string;
  image: string;
  current_price: number;
  market_cap: number;
  market_cap_rank: number;
  total_volume: number;
  high_24h: number | null;
  low_24h: number | null;
  price_change_percentage_1h_in_currency: number | null;
  price_change_percentage_24h_in_currency: number | null;
  price_change_percentage_7d_in_currency: number | null;
  circulating_supply: number;
  max_supply: number | null;
  ath: number;
  ath_change_percentage: number;
  sparkline_in_7d: { price: number[] };
}

/** The little that is needed to show and price a coin, whether or not it is in the top 50. */
export interface CoinRef {
  id: string;
  name: string;
  symbol: string;
  image: string;
}

export interface CoinMatch extends CoinRef {
  rank: number | null;
}

/** The API links 250 px logos; the same file in 50 px is about a seventh of the download, for a logo of up to 24 px. */
export const smallImage = (url: string | null | undefined) => url?.replace(/(\/coins\/images\/\d+)\/large\//, '$1/small/');

/** A coin's price in every currency; `at` is when the source last updated it (ms). */
export type Quote = Record<Currency, number | null> & { at: number | null };
export type Prices = Record<string, Quote>;

export interface GlobalData {
  total_market_cap: Record<string, number>;
  total_volume: Record<string, number>;
  market_cap_percentage: Record<string, number>;
  market_cap_change_percentage_24h_usd: number;
  active_cryptocurrencies: number;
}

export interface Point {
  time: number; // unix seconds
  value: number;
}

export interface History {
  prices: Point[];
  volumes: Point[];
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** An answer and when it really arrived; `error` is set when it is an older one standing in for a failed request. */
export interface Loaded<T> {
  data: T;
  at: number;
  error?: ApiError;
}

const BASE = 'https://api.coingecko.com/api/v3';
const cache = new Map<string, { at: number; data: unknown }>();

export function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const id = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(id);
      reject(signal.reason);
    });
  });
}

/** When the last requests were sent, without those that were refused or got no answer. */
let sent: { at: number }[] = [];

/** When fewer than `max` requests, of any kind, will have been sent within the last `windowMs`. */
export function roomAt(max: number, windowMs: number) {
  return sent.length < max ? 0 : sent[sent.length - max].at + windowMs;
}

/** Undefined means no readable answer: offline, blocked, or a rate limit in disguise (see `get`). */
async function request(url: string, signal?: AbortSignal) {
  const entry = { at: Date.now() };
  const forget = () => (sent = sent.filter((s) => s !== entry));
  sent = [...sent.slice(-9), entry];
  try {
    const res = await fetch(url, { signal });
    if (res.status === 429) forget();
    return res;
  } catch (error) {
    forget();
    if (signal?.aborted) throw error;
    return undefined;
  }
}

async function get<T>(path: string, ttlMs: number, signal?: AbortSignal): Promise<Loaded<T>> {
  const hit = cache.get(path) as Loaded<T> | undefined;
  if (hit && Date.now() - hit.at < ttlMs) return hit;

  // Older data beats an empty screen, as long as it comes with its age and the reason.
  const fail = (message: string, status: number) => {
    const error = new ApiError(message, status);
    if (hit) return { ...hit, error };
    throw error;
  };

  // The free tier answers 429 when it's busy; back off and try again a couple
  // of times before bothering the user with an error. That answer often lacks CORS
  // headers, so the browser reports it as a failed request instead of a status.
  let res = await request(BASE + path, signal);
  for (let attempt = 1; (res ? res.status === 429 : navigator.onLine) && attempt <= 3; attempt++) {
    await wait(attempt * 4000, signal);
    res = await request(BASE + path, signal);
  }

  if (!res) {
    return fail(
      navigator.onLine
        ? 'No answer from the data provider. The free API may be rate limited, or your connection may be down. Give it a moment and retry.'
        : 'You are offline. Prices will update when you are connected again.',
      0,
    );
  }
  if (!res.ok) {
    return fail(
      res.status === 429
        ? 'The free API is rate limited to a few requests a minute. Give it a minute and retry.'
        : `The data provider answered with an error (${res.status}).`,
      res.status,
    );
  }
  let data: T;
  try {
    data = (await res.json()) as T;
  } catch (error) {
    if (signal?.aborted) throw error;
    return fail('The data provider sent an answer that could not be read.', res.status);
  }
  const loaded = { at: Date.now(), data };
  cache.set(path, loaded);
  return loaded;
}

const map = <T, U>(loaded: Loaded<T>, change: (data: T) => U): Loaded<U> => ({ ...loaded, data: change(loaded.data) });

export function fetchMarkets(currency: Currency, signal?: AbortSignal) {
  return get<Coin[]>(
    `/coins/markets?vs_currency=${currency}&order=market_cap_desc&per_page=50&page=1` +
      '&sparkline=true&price_change_percentage=1h,24h,7d',
    30_000,
    signal,
  );
}

export async function fetchGlobal(signal?: AbortSignal) {
  const res = await get<{ data: GlobalData }>('/global', 60_000, signal);
  return map(res, (r) => r.data);
}

// The chart library needs strictly increasing timestamps; the API occasionally
// repeats the last sample, so drop anything that doesn't move time forward.
function toPoints(rows: [number, number][]): Point[] {
  const out: Point[] = [];
  for (const [ms, value] of rows) {
    const time = Math.floor(ms / 1000);
    if (out.length && time <= out[out.length - 1].time) continue;
    out.push({ time, value });
  }
  return out;
}

export async function fetchHistory(
  id: string,
  currency: Currency,
  days: Range,
  signal?: AbortSignal,
): Promise<Loaded<History>> {
  const res = await get<{ prices: [number, number][]; total_volumes: [number, number][] }>(
    `/coins/${encodeURIComponent(id)}/market_chart?vs_currency=${currency}&days=${days}`,
    5 * 60_000,
    signal,
  );
  return map(res, (r) => ({ prices: toPoints(r.prices), volumes: toPoints(r.total_volumes) }));
}

/** False for an id that would spoil a request: broken text, a list separator, or a path like "..". */
export function isUsableId(id: string) {
  // Not by trying encodeURIComponent: the minifier drops a call whose result is unused.
  return id !== '__proto__' && !/\p{Surrogate}|[\s,]|^\.*$/u.test(id);
}

/**
 * Current prices of the given coins, in all currencies at once, so nothing has to
 * be converted. Every id gets an entry; one the source doesn't price has nulls.
 */
export async function fetchPrices(ids: string[], signal?: AbortSignal): Promise<Loaded<Prices>> {
  const asked = ids.filter(isUsableId);
  const res: Loaded<Record<string, Record<string, unknown>>> = asked.length
    ? await get(
        `/simple/price?ids=${asked.map(encodeURIComponent).join(',')}&vs_currencies=${CURRENCIES.join(',')}` +
          '&include_last_updated_at=true&precision=full',
        30_000,
        signal,
      )
    : { data: {}, at: Date.now() };
  const num = (v: unknown) => (typeof v === 'number' && v >= 0 ? v : null);
  return map(res, (quotes) =>
    Object.fromEntries(
      ids.map((id) => {
        const quote = Object.hasOwn(quotes, id) ? quotes[id] : {};
        const at = num(quote.last_updated_at);
        return [id, { usd: num(quote.usd), eur: num(quote.eur), czk: num(quote.czk), at: at && at * 1000 }];
      }),
    ),
  );
}

/** Looks a coin up among everything CoinGecko lists, not just the top 50. */
export async function searchCoins(query: string, signal?: AbortSignal): Promise<CoinMatch[]> {
  const res = await get<{ coins?: Record<string, unknown>[] }>(
    `/search?query=${encodeURIComponent(query)}`,
    5 * 60_000,
    signal,
  );
  return (res.data.coins ?? []).flatMap((c) => {
    if (typeof c.id !== 'string' || typeof c.name !== 'string' || typeof c.symbol !== 'string') return [];
    const image = typeof c.large === 'string' && c.large.startsWith('https://') ? c.large : '';
    const rank = typeof c.market_cap_rank === 'number' ? c.market_cap_rank : null;
    return [{ id: c.id, name: c.name, symbol: c.symbol, rank, image }];
  });
}
