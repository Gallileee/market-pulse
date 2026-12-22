// What today's holdings would have been worth on past days: loading the coins' daily
// prices within the API's rate limit, and adding them up.
import { ApiError, fetchHistory, isUsableId, wait, type Currency, type Point, type Prices } from './api';
import type { Holding } from './portfolio';

export const DAY_MS = 86_400_000;
/** The free API goes back a year, and one request for the year answers every shorter range too. */
export const PERIODS = [
  { days: 30, label: '1M', long: '1 month' },
  { days: 90, label: '3M', long: '3 months' },
  { days: 365, label: '1Y', long: '1 year' },
] as const;

/** A price at 00:00 UTC of a day, counted in days since 1970; the first sample if there is none at midnight. */
export type DayPrice = [day: number, price: number];
export type Histories = Record<string, DayPrice[]>;

const dayOf = (ms: number) => Math.floor(ms / DAY_MS);

export function toDaily(points: Point[]): DayPrice[] {
  const out: DayPrice[] = [];
  for (const { time, value } of points) {
    if (typeof value !== 'number' || !(value >= 0)) continue;
    const day = dayOf(time * 1000);
    if (!out.length || day > out[out.length - 1][0]) out.push([day, value]);
  }
  return out;
}

/* ---------- loading ---------- */

// Kept for the UTC day it was loaded on, since a new price is added each midnight. The
// session storage has its own quota, so it cannot crowd out the saved holdings.
interface Kept {
  day: number;
  prices: DayPrice[];
}
const memory = new Map<string, Kept>();
const keyOf = (id: string, currency: Currency) => `mp:history:${currency}:${id}`;

function recall(key: string, today: number): DayPrice[] | undefined {
  let kept = memory.get(key);
  if (!kept) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Kept | null;
      const valid = Array.isArray(saved?.prices) && saved.prices.every((p) => p?.length === 2 && p.every(Number.isFinite));
      if (valid) kept = saved!;
    } catch {
      /* no storage, or something else in it */
    }
  }
  return kept?.day === today ? kept.prices : undefined;
}

function keep(key: string, kept: Kept) {
  memory.set(key, kept);
  try {
    sessionStorage.setItem(key, JSON.stringify(kept));
  } catch {
    /* kept in memory only */
  }
}

// Without a key CoinGecko answered five requests a minute when measured (December 2026) and
// then asked for a minute's rest. Three go to the history; the rest is for current prices.
export const PER_WINDOW = 3;
const WINDOW_MS = 65_000; // exactly a minute was refused at times
/** Together with the client's own retries this outlasts the minute. */
const REST_MS = 40_000;
let recent: number[] = [];

async function turn(signal: AbortSignal) {
  const over = recent.length >= PER_WINDOW ? recent[0] + WINDOW_MS - Date.now() : 0;
  if (over > 0) await wait(Math.min(over, WINDOW_MS), signal);
  recent = [...recent.slice(1 - PER_WINDOW), Date.now()];
}

export interface LoadOptions {
  /** The most important first. */
  ids: string[];
  currency: Currency;
  /** Only this many of `ids` may cost a request; the others are used if they are at hand. */
  limit: number;
  signal: AbortSignal;
  onLoaded: (loaded: Histories) => void;
}

/**
 * Loads one coin after another and hands each over as it comes. A coin that fails is
 * skipped. A rate limit gets one longer rest; a second one, a lost connection or two
 * failures in a row end the run, since asking on would only make it worse. Returns the last error.
 */
export async function loadHistories({ ids, currency, limit, signal, onLoaded }: LoadOptions): Promise<Error | undefined> {
  const today = dayOf(Date.now());
  const known = ids.flatMap((id) => {
    const prices = isUsableId(id) ? recall(keyOf(id, currency), today) : [];
    return prices ? [[id, prices] as const] : [];
  });
  if (known.length) onLoaded(Object.fromEntries(known));

  const have = new Set(known.map(([id]) => id));
  let lastError: Error | undefined;
  let failures = 0;
  let rested = false;
  const queue = ids.slice(0, limit).filter((id) => !have.has(id));
  while (queue.length) {
    const id = queue[0];
    await turn(signal);
    let error: Error | undefined;
    try {
      const loaded = await fetchHistory(id, currency, '365', signal);
      const prices = toDaily(loaded.data.prices);
      error = loaded.error;
      if (!error) keep(keyOf(id, currency), { day: dayOf(loaded.at), prices });
      onLoaded({ [id]: prices });
    } catch (e) {
      if (signal.aborted) throw e;
      if (e instanceof ApiError && e.status === 404) {
        // CoinGecko no longer lists the coin; asking again would not help.
        keep(keyOf(id, currency), { day: today, prices: [] });
        onLoaded({ [id]: [] });
      } else {
        error = e instanceof ApiError ? e : new Error('The price history could not be read.');
      }
    }
    // The browser often reports a rate limit as no answer at all, status 0.
    const status = error instanceof ApiError ? error.status : undefined;
    const limited = status === 429 || status === 0;
    if (limited && !rested && navigator.onLine) {
      rested = true;
      await wait(REST_MS, signal);
      continue;
    }
    queue.shift();
    rested = false;
    failures = error ? failures + 1 : 0;
    lastError = error ?? lastError;
    if (limited || failures === 2) break;
  }
  return lastError;
}

/* ---------- adding up ---------- */

export interface CoinDay {
  name: string;
  symbol: string;
  /** Midnight UTC in unix seconds. */
  time: number;
}

export interface ValueHistory {
  points: Point[];
  /** Set when prices begin later than the period does. */
  since: number | null;
  /** Coins whose prices begin after the line does, so it steps up there without any gain. */
  joined: CoinDay[];
  /** Coins whose prices end early; the last one is carried on. */
  ended: CoinDay[];
}

// The newest day or two can still be missing at the source.
const SLACK_DAYS = 2;

/**
 * Today's amounts at the prices of each day, ending with the current ones. Coins without
 * a history are left out; the caller names them.
 */
export function valueOverTime(
  holdings: Holding[],
  histories: Histories,
  quotes: Prices,
  currency: Currency,
  days: number,
  now: number,
): ValueHistory {
  const today = dayOf(now);
  const start = today - days;
  const coins = new Map<string, { name: string; symbol: string; amount: number; prices: DayPrice[] }>();
  for (const { coin, amount } of holdings) {
    const known = coins.get(coin.id);
    if (known) known.amount += amount;
    else if (Object.hasOwn(histories, coin.id)) {
      const prices = histories[coin.id].filter(([day]) => day <= today);
      if (prices.length) coins.set(coin.id, { name: coin.name, symbol: coin.symbol, amount, prices });
    }
  }
  const all = [...coins];
  if (!all.length) return { points: [], since: null, joined: [], ended: [] };

  const beginning = (prices: DayPrice[]) => Math.max(prices[0][0], start);
  const earliest = Math.min(...all.map(([, c]) => beginning(c.prices)));
  const isLate = (prices: DayPrice[]) => beginning(prices) > earliest + SLACK_DAYS;
  // A day or two of difference is settled by starting with the last of them.
  const first = Math.max(...all.filter(([, c]) => !isLate(c.prices)).map(([, c]) => beginning(c.prices)));

  const totals = new Array<number>(today - first + 1).fill(0);
  let current = 0;
  for (const [id, { amount, prices }] of all) {
    let next = 0;
    let price: number | null = null;
    for (let day = first; day <= today; day++) {
      while (next < prices.length && prices[next][0] <= day) price = prices[next++][1];
      if (price != null) totals[day - first] += price * amount;
    }
    const quote = Object.hasOwn(quotes, id) ? quotes[id][currency] : null;
    current += (quote ?? price ?? 0) * amount;
  }

  const seconds = (day: number) => (day * DAY_MS) / 1000;
  const points = totals.map((value, i) => ({ time: seconds(first + i), value }));
  const nowSeconds = Math.floor(now / 1000);
  if (nowSeconds > points[points.length - 1].time) points.push({ time: nowSeconds, value: current });

  const list = all.map(([, c]) => c);
  return {
    points,
    since: first > start + SLACK_DAYS ? seconds(first) : null,
    joined: list
      .filter((c) => isLate(c.prices))
      .map((c) => ({ name: c.name, symbol: c.symbol, time: seconds(c.prices[0][0]) })),
    ended: list
      .map((c) => ({ name: c.name, symbol: c.symbol, time: seconds(c.prices[c.prices.length - 1][0]) }))
      .filter((c) => c.time < seconds(today - SLACK_DAYS)),
  };
}
