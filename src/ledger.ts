// The arithmetic of purchases and sales, free of React and the DOM: from the list of
// transactions to what is held, what it cost, and what the sales brought in.
import type { CoinRef, Currency } from './api';

export type Side = 'buy' | 'sell';

export interface Trade {
  id: string;
  side: Side;
  /** Copied from the API when added, so a coin outside the top 50 still has a name. */
  coin: CoinRef;
  amount: number;
  /** For the whole amount, without the fee, in `currency`. */
  total: number;
  /** Added to the cost of a purchase, taken off what a sale brought in. */
  fee: number;
  currency: Currency;
  /** YYYY-MM-DD. Null for a purchase whose day is not known; it counts as the oldest. */
  date: string | null;
}

/** One coin bought in one currency. */
export interface Position {
  key: string;
  coin: CoinRef;
  currency: Currency;
  /** Still held; 0 when everything was sold. */
  amount: number;
  /** What the amount still held cost, with fees. */
  cost: number;
  sales: number;
  /** What the sold coins had cost, and what selling them made beyond that. */
  soldCost: number;
  realised: number;
}

/** The amount of a coin held from the end of a day on; `day` counts days since 1970. */
export interface Step {
  day: number;
  amount: number;
}

export interface Ledger {
  positions: Position[];
  /** Transactions that count, in the order they count. */
  counted: Trade[];
  /** Ids of sales of more than was held on their day. They are left out of everything else here. */
  short: Set<string>;
  /** What each counted sale made, by its id. */
  realised: Map<string, number>;
  /** By coin id, whatever the currency it was bought in. */
  steps: Map<string, Step[]>;
}

/* ---------- exact decimals ---------- */

// Every number people type is a short decimal, which floating point cannot hold: 0.1 + 0.2
// − 0.3 leaves 5.5e-17 of a coin behind. So sums are done on integers, in units of 1e-40.
// The smallest number allowed is 1e-18, and a double has up to 17 digits.
const DECIMALS = 40;

export function toUnits(n: number): bigint {
  const [digits, exponent = '0'] = String(n).split('e');
  const [whole, fraction = ''] = digits.split('.');
  return BigInt(whole + fraction) * 10n ** BigInt(DECIMALS + Number(exponent) - fraction.length);
}

export const fromUnits = (units: bigint) => Number(`${units}e-${DECIMALS}`);

/* ---------- days ---------- */

const DAY_MS = 86_400_000;
const FIRST_YEAR = 2009; // Bitcoin's; an earlier one is a typing mistake

export const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;

export function isDate(text: unknown): text is string {
  if (typeof text !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(text) || Number(text.slice(0, 4)) < FIRST_YEAR) return false;
  const ms = Date.parse(`${text}T00:00:00Z`);
  // 30 February is read as 2 March.
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(text);
}

/** The day it is for the user, not in UTC. */
export function localDate(ms: number) {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/* ---------- the ledger ---------- */

export const positionKey = (coinId: string, currency: Currency) => `${currency}:${coinId}`;

/**
 * Oldest first, with undated purchases before everything. Only the day is known, so within
 * one the purchases go first; otherwise buying and selling on the same day would depend on
 * which was typed in first.
 */
export function inOrder(trades: Trade[]): Trade[] {
  const compare = (a: Trade, b: Trade) =>
    (a.date ?? '').localeCompare(b.date ?? '') || Number(a.side === 'sell') - Number(b.side === 'sell');
  return trades.toSorted(compare);
}

/**
 * Average cost: a sale takes out the same share of the cost as of the coins. Purchases in
 * another currency are a position of their own, since no exchange rate is known.
 */
export function buildLedger(trades: Trade[]): Ledger {
  interface Running {
    coin: CoinRef;
    currency: Currency;
    amount: bigint;
    cost: bigint;
    sales: number;
    soldCost: bigint;
    realised: bigint;
  }
  const running = new Map<string, Running>();
  const held = new Map<string, bigint>();
  const ledger: Ledger = { positions: [], counted: [], short: new Set(), realised: new Map(), steps: new Map() };

  for (const trade of inOrder(trades)) {
    const { coin, currency, date } = trade;
    const key = positionKey(coin.id, currency);
    let p = running.get(key);
    if (!p) running.set(key, (p = { coin, currency, amount: 0n, cost: 0n, sales: 0, soldCost: 0n, realised: 0n }));

    let amount = toUnits(trade.amount);
    const total = toUnits(trade.total);
    const fee = toUnits(trade.fee);
    if (trade.side === 'buy') {
      p.amount += amount;
      p.cost += total + fee;
    } else {
      // The sum of many purchases can have more digits than a typed number holds.
      if (amount !== p.amount && fromUnits(p.amount) === trade.amount) amount = p.amount;
      if (amount > p.amount) {
        ledger.short.add(trade.id);
        continue;
      }
      const cost = (p.cost * amount) / p.amount;
      const made = total - fee - cost;
      p.amount -= amount;
      p.cost -= cost;
      p.sales++;
      p.soldCost += cost;
      p.realised += made;
      ledger.realised.set(trade.id, fromUnits(made));
      amount = -amount;
    }

    ledger.counted.push(trade);
    const now = (held.get(coin.id) ?? 0n) + amount;
    held.set(coin.id, now);
    const day = date == null ? -Infinity : dayNumber(date);
    const steps = ledger.steps.get(coin.id) ?? [];
    if (steps.at(-1)?.day === day) steps.pop();
    steps.push({ day, amount: fromUnits(now) });
    ledger.steps.set(coin.id, steps);
  }

  for (const [key, p] of running) {
    if (!p.amount && !p.sales) continue; // nothing but sales that do not count
    ledger.positions.push({
      key,
      coin: p.coin,
      currency: p.currency,
      amount: fromUnits(p.amount),
      cost: fromUnits(p.cost),
      sales: p.sales,
      soldCost: fromUnits(p.soldCost),
      realised: fromUnits(p.realised),
    });
  }
  return ledger;
}

/** The most that can be sold on a day without taking coins from under a later sale. */
export function sellable(trades: Trade[], coinId: string, currency: Currency, date: string): number {
  const own = trades.filter((t) => t.coin.id === coinId && t.currency === currency);
  let amount = 0n;
  let least: bigint | null = null;
  for (const t of buildLedger(own).counted) {
    if (least == null && (t.date ?? '') > date) least = amount;
    amount += t.side === 'buy' ? toUnits(t.amount) : -toUnits(t.amount);
    if (least != null && amount < least) least = amount;
  }
  least ??= amount;
  if (least <= 0n) return 0;
  // The nearest number can be a hair above the exact amount; then the one below it is right.
  const most = fromUnits(least);
  const sale: Trade = { id: '', side: 'sell', coin: own[0].coin, amount: most, total: 0, fee: 0, currency, date };
  return brokenBy(own, sale).length ? below(most) : most;
}

/** The next smaller number that a double can hold, for one above zero. */
function below(n: number) {
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, n);
  bits.setBigUint64(0, bits.getBigUint64(0) - 1n);
  return bits.getFloat64(0);
}

export const putTrade = (trades: Trade[], trade: Trade) =>
  trades.some((t) => t.id === trade.id) ? trades.map((t) => (t.id === trade.id ? trade : t)) : [...trades, trade];

/**
 * The sales that saving `trade` would leave with too few coins: itself, or others that are fine now.
 * More coins, or the same earlier, are never at fault: they can make a sale count that did not,
 * and so leave a later one short, but it was one too many already.
 */
export function brokenBy(trades: Trade[], trade: Trade): Trade[] {
  if (trade.side === 'buy') {
    const old = trades.find((t) => t.id === trade.id);
    const takesNothing =
      !old ||
      (old.side === 'buy' &&
        old.coin.id === trade.coin.id &&
        old.currency === trade.currency &&
        old.amount <= trade.amount &&
        (old.date ?? '') >= (trade.date ?? ''));
    if (takesNothing) return [];
  }
  const before = buildLedger(trades).short;
  const after = buildLedger(putTrade(trades, trade)).short;
  return inOrder(putTrade(trades, trade)).filter((t) => after.has(t.id) && (t.id === trade.id || !before.has(t.id)));
}
