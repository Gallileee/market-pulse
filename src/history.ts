// What the portfolio was worth on past days: loading the coins' daily
// prices within the API's rate limit, and multiplying them by
// what was held on each day. The comparison of coins uses the same prices.
import { ApiError, fetchHistory, isUsableId, roomAt, wait, type Currency, type Point, type Prices } from './api';
import { dayNumber, type Ledger, type Step, type Trade } from './ledger';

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
// then asked for a minute's rest. Three go to the history; the rest is for current prices. If the page has
// just used more than its part, as it does when it opens, the history waits.
const ALL_PER_WINDOW = 5;
export const PER_WINDOW = 3;
const WINDOW_MS = 65_000; // exactly a minute was refused at times
/** Together with the client's own retries this outlasts the minute. */
const REST_MS = 40_000;
let recent: number[] = [];

async function turn(signal: AbortSignal) {
  const own = recent.length >= PER_WINDOW ? recent[0] + WINDOW_MS : 0;
  const over = Math.max(own, roomAt(ALL_PER_WINDOW, WINDOW_MS)) - Date.now();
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

/** Purchases and sales that take effect at one point of the line. */
export interface TradeMark {
  time: number;
  /** Symbols of the coins, or names where there is none. */
  bought: string[];
  sold: string[];
}

export interface ValueHistory {
  points: Point[];
  /** Set when the line begins later than the period does, for want of prices or of holdings. */
  since: number | null;
  /** Coins held before their prices begin, so the line steps up there without any gain. */
  joined: CoinDay[];
  /** Coins held after their prices end; the last one is carried on. */
  ended: CoinDay[];
  /** Purchases and sales along the line, of the coins that are in it. */
  marks: TradeMark[];
  /**
   * How much of the change along the line is not money put in or taken out, and the net sum
   * of that money. Null when it cannot be told: a coin has joined, or a transaction was in another currency.
   */
  gain: { value: number; added: number } | null;
}

/** The amount held at 00:00 UTC of a day, which a purchase on that day is not yet part of. */
export function heldAt(steps: Step[], day: number): number {
  let amount = 0;
  for (const step of steps) {
    if (step.day >= day) break;
    amount = step.amount;
  }
  return amount;
}

/** Ids of the coins held at any time in the last `days`. */
export function heldWithin(ledger: Ledger, days: number, now: number): string[] {
  const start = dayOf(now) - days;
  return [...ledger.steps]
    .filter(([, steps]) => heldAt(steps, start) > 0 || steps.some((s) => s.day >= start && s.amount > 0))
    .map(([id]) => id);
}

// The newest day or two can still be missing at the source.
export const SLACK_DAYS = 2;

/**
 * What was held at each midnight at the prices of that midnight, ending with everything held
 * now at the current prices. Coins without a history are left out; the caller names them.
 */
export function valueOverTime(
  ledger: Ledger,
  histories: Histories,
  quotes: Prices,
  currency: Currency,
  days: number,
  now: number,
): ValueHistory {
  const today = dayOf(now);
  const start = today - days;
  const refs = new Map(ledger.counted.map((t) => [t.coin.id, t.coin]));
  const coins = heldWithin(ledger, days, now).flatMap((id) => {
    const prices = Object.hasOwn(histories, id) ? histories[id].filter(([day]) => day <= today) : [];
    if (!prices.length) return [];
    const steps = ledger.steps.get(id)!;
    // The first midnight in the period with some of it held. Bought today: only the last point has it.
    const from = heldAt(steps, start) > 0 ? start : steps.find((s) => s.day >= start && s.amount > 0)!.day + 1;
    return [{ ...refs.get(id)!, steps, prices, from }];
  });
  const none: ValueHistory = { points: [], since: null, joined: [], ended: [], marks: [], gain: null };
  if (!coins.length) return none;

  type Held = (typeof coins)[number];
  const beginning = (c: Held) => Math.max(c.prices[0][0], c.from);
  const earliest = Math.min(...coins.map(beginning));
  // A day or two of difference at the start is settled by starting with the last of them.
  const isLate = (c: Held) => (c.from > earliest ? c.prices[0][0] > c.from : beginning(c) > earliest + SLACK_DAYS);
  const first = Math.max(...coins.filter((c) => c.from <= earliest && !isLate(c)).map(beginning), earliest);
  if (first > today) return none;

  const totals = new Array<number>(today - first + 1).fill(0);
  let current = 0;
  for (const { id, steps, prices } of coins) {
    let next = 0;
    let price: number | null = null;
    let step = 0;
    let amount = 0;
    for (let day = first; day <= today; day++) {
      while (next < prices.length && prices[next][0] <= day) price = prices[next++][1];
      while (step < steps.length && steps[step].day < day) amount = steps[step++].amount;
      if (price != null) totals[day - first] += price * amount;
    }
    const quote = Object.hasOwn(quotes, id) ? quotes[id][currency] : null;
    current += (quote ?? price ?? 0) * steps.at(-1)!.amount;
  }

  const seconds = (day: number) => (day * DAY_MS) / 1000;
  const points = totals.map((value, i) => ({ time: seconds(first + i), value }));
  const nowSeconds = Math.floor(now / 1000);
  if (nowSeconds > points[points.length - 1].time) points.push({ time: nowSeconds, value: current });

  const joined = coins
    .filter(isLate)
    .map((c) => ({ name: c.name, symbol: c.symbol, time: seconds(c.prices[0][0]) }));
  const inLine = new Set(coins.map((c) => c.id));
  const moves = ledger.counted.filter((t) => inLine.has(t.coin.id) && t.date != null && dayNumber(t.date) >= first);

  return {
    points,
    since: first > start + SLACK_DAYS ? seconds(first) : null,
    joined,
    ended: coins.flatMap((c) => {
      const last = c.prices[c.prices.length - 1][0];
      const stillHeld = c.steps.at(-1)!.amount > 0 || heldAt(c.steps, Math.max(last, first) + 1) > 0;
      return last < today - SLACK_DAYS && stillHeld ? [{ name: c.name, symbol: c.symbol, time: seconds(last) }] : [];
    }),
    marks: marksOf(moves, (day) => Math.min(seconds(day + 1), points[points.length - 1].time)),
    gain: joined.length ? null : gainOf(moves, points, currency),
  };
}

function marksOf(moves: Trade[], timeOf: (day: number) => number): TradeMark[] {
  const marks = new Map<number, TradeMark>();
  for (const { side, coin, date } of moves) {
    const time = timeOf(dayNumber(date!));
    const mark = marks.get(time) ?? { time, bought: [], sold: [] };
    const list = side === 'buy' ? mark.bought : mark.sold;
    const name = coin.symbol.toUpperCase() || coin.name;
    if (!list.includes(name)) list.push(name);
    marks.set(time, mark);
  }
  return [...marks.values()];
}

/** Fees count as a loss: they were paid, and are not in the value. */
function gainOf(moves: Trade[], points: Point[], currency: Currency): ValueHistory['gain'] {
  if (moves.some((t) => t.currency !== currency)) return null;
  const added = moves.reduce((sum, t) => sum + (t.side === 'buy' ? t.total + t.fee : t.fee - t.total), 0);
  return { value: points[points.length - 1].value - points[0].value - added, added };
}
