// The portfolio's logic, free of React and the DOM: reading typed numbers,
// valuing positions and keeping the transactions in browser storage.
import { CURRENCIES, type CoinRef, type Currency, type Prices } from './api';
import { isDate, type Position, type Trade } from './ledger';

export const STORAGE_KEY = 'mp:portfolio:v2';
/** Holdings saved before there were dates and sales. Read until there is something newer, never written. */
export const OLD_STORAGE_KEY = 'mp:portfolio';
/** Ids of the purchases in the old key that need no offer: known from before, added here or refused. */
export const ANSWERED_KEY = 'mp:portfolio:old-tab';
export const BACKUP_KEY = 'mp:portfolio:unreadable';
export const MAX_TRADES = 500;
/** Keeps the price request to one URL of a safe length. */
export const MAX_COINS = 100;
export const STALE_MS = 10 * 60_000;

const MAX_AMOUNT = 1e15;
const MIN_AMOUNT = 1e-18; // the smallest unit of an 18-decimal token

const inRange = (n: number) => n === 0 || (n >= MIN_AMOUNT && n <= MAX_AMOUNT);

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

/* ---------- numbers as people type them ---------- */

const PLAIN = /^(\d+[.,]?\d*|[.,]\d+)$/;
// Thousands split by spaces, commas or dots, then the other mark for decimals.
const GROUPED = [/^\d{1,3}( \d{3})+([.,]\d*)?$/, /^\d{1,3}(,\d{3})+(\.\d*)?$/, /^\d{1,3}(\.\d{3})+(,\d*)?$/];
const SEPARATORS = [' ', ',', '.'];

/**
 * Reads "0.5", "0,5", "1 234,50", "1,234.50" and "1.234,50". A comma followed by
 * exactly three digits is refused: "1,234" is 1.234 to some people and 1234 to
 * others, and guessing wrong would be off by a factor of a thousand.
 */
export function parseAmount(text: string): { value: number } | { error: string } {
  const s = text.trim().replace(/\s/g, ' ');
  if (!s) return { error: 'Enter a number.' };

  if (/^[1-9]\d{0,2},\d{3}$/.test(s)) {
    return { error: `Did you mean ${s.replace(',', '.')} or ${s.replace(',', '')}? Write it without the comma.` };
  }

  let plain: string;
  if (PLAIN.test(s)) {
    plain = s.replace(',', '.');
  } else {
    const kind = GROUPED.findIndex((pattern) => pattern.test(s));
    if (kind < 0) return { error: 'Use digits only, like 1234.5 or 0,5.' };
    plain = s.replaceAll(SEPARATORS[kind], '').replace(',', '.');
  }

  const value = Number(plain);
  if (!Number.isFinite(value) || !inRange(value) || (value === 0 && /[1-9]/.test(plain))) {
    return { error: value > 1 ? 'That number is too large.' : 'That number is too small.' };
  }
  return { value };
}

/** Plain digits (never "1e-8"), so the edit form can be filled and read back. */
export function toInputValue(n: number) {
  return n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 40 });
}

/* ---------- valuing ---------- */

export interface Row {
  position: Position;
  /** In the displayed currency; null when the price is unknown, or nothing is held. */
  price: number | null;
  value: number | null;
  share: number | null;
  /** On what is still held, in the currency it was paid in. */
  profit: number | null;
  profitPct: number | null;
  /** When the price was last updated at the source (ms). */
  priceAt: number | null;
  stale: boolean;
}

export interface Cost {
  currency: Currency;
  /** Of what is still held. */
  paid: number;
  /** Covers only the positions with a known price. */
  profit: number | null;
  profitPct: number | null;
  sales: number;
  realised: number;
  realisedPct: number | null;
}

export interface Valuation {
  rows: Row[];
  total: number | null;
  /** One entry per currency something was paid in, the displayed one first. */
  costs: Cost[];
}

function profitOf(value: number, paid: number) {
  const diff = value - paid;
  // 3 × 0.1 − 0.3 is 5.5e-17 in floating point, which is not a profit.
  const profit = Math.abs(diff) <= 1e-12 * Math.max(value, paid) ? 0 : diff;
  return { profit, profitPct: paid > 0 ? (profit / paid) * 100 : null };
}

const priceOf = (prices: Prices, id: string) => (Object.hasOwn(prices, id) ? prices[id] : undefined);

/**
 * Value and share are in the displayed currency. Profit stays in the currency that
 * was paid: restating the cost would need the exchange rate of the purchase day,
 * which nobody entered.
 */
export function valuePortfolio(positions: Position[], prices: Prices, display: Currency, now: number): Valuation {
  const rows = positions.map((position): Row => {
    if (!position.amount) {
      return { position, price: null, value: 0, share: null, profit: 0, profitPct: null, priceAt: null, stale: false };
    }
    const quote = priceOf(prices, position.coin.id);
    const price = quote?.[display] ?? null;
    const paidIn = quote?.[position.currency] ?? null;
    return {
      position,
      price,
      value: price == null ? null : price * position.amount,
      share: null,
      ...(paidIn == null ? { profit: null, profitPct: null } : profitOf(paidIn * position.amount, position.cost)),
      priceAt: quote?.at ?? null,
      stale: price != null && (quote?.at == null || now - quote.at > STALE_MS),
    };
  });

  // What was sold is worth nothing for certain, which says nothing about the rest.
  const known = rows.filter((r) => r.position.amount && r.value != null);
  const allSold = rows.length > 0 && rows.every((r) => !r.position.amount);
  const total = known.length ? known.reduce((sum, r) => sum + r.value!, 0) : allSold ? 0 : null;
  if (total) for (const r of known) r.share = (r.value! / total) * 100;
  // The most valuable first, then what has no price, and at the end what was sold.
  const rank = (r: Row) => (r.position.amount ? (r.value ?? -1) : -2);
  rows.sort((a, b) => rank(b) - rank(a));

  const costs = [display, ...CURRENCIES.filter((c) => c !== display)].flatMap((currency): Cost[] => {
    const group = rows.filter((r) => r.position.currency === currency);
    if (!group.length) return [];
    const held = group.filter((r) => r.position.amount);
    const priced = held.filter((r) => r.profit != null);
    const pricedCost = priced.reduce((sum, r) => sum + r.position.cost, 0);
    const soldCost = group.reduce((sum, r) => sum + r.position.soldCost, 0);
    const realised = group.reduce((sum, r) => sum + r.position.realised, 0);
    const pricedValue = priced.reduce((sum, r) => sum + r.position.cost + r.profit!, 0);
    return [
      {
        currency,
        paid: group.reduce((sum, r) => sum + r.position.cost, 0),
        ...(priced.length || !held.length ? profitOf(pricedValue, pricedCost) : { profit: null, profitPct: null }),
        sales: group.reduce((sum, r) => sum + r.position.sales, 0),
        realised,
        realisedPct: soldCost > 0 ? (realised / soldCost) * 100 : null,
      },
    ];
  });

  return { rows, total, costs };
}

/**
 * Adds newer prices; a coin the source has stopped pricing keeps its last price and time.
 * The answer can also be an older one, standing in for a failed request.
 */
export function mergePrices(old: Prices, latest: Prices): Prices {
  const merged = new Map(Object.entries(old));
  for (const [id, quote] of Object.entries(latest)) {
    const known = merged.get(id);
    const empty = CURRENCIES.every((c) => quote[c] == null);
    const older = known?.at != null && quote.at != null && quote.at < known.at;
    if (!known || (!empty && !older)) merged.set(id, quote);
  }
  return Object.fromEntries(merged);
}

/* ---------- comparing and restoring ---------- */

export const sameTrade = (a: Trade, b: Trade) =>
  a.side === b.side &&
  a.coin.id === b.coin.id &&
  a.amount === b.amount &&
  a.total === b.total &&
  a.fee === b.fee &&
  a.currency === b.currency &&
  a.date === b.date;

/** Puts a removed transaction back, unless another tab already did; ids stay unique either way. */
export function restoreTrade(all: Trade[], trade: Trade, index: number): Trade[] {
  const twin = all.find((t) => t.id === trade.id);
  if (twin && sameTrade(twin, trade)) return all;
  return all.toSpliced(index, 0, twin ? { ...trade, id: newId() } : trade);
}

/* ---------- storage ---------- */

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** The browser's storage. Where it is blocked, even reading `localStorage` throws, so that waits until it is used. */
export const browserStore: Store = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
};

/** Returns the transaction, or the reason why it is not one. */
export function readTrade(raw: unknown): Trade | string {
  const t = raw as Partial<Trade> | null;
  if (typeof t !== 'object' || !t) return 'is not a transaction';
  if (t.side !== 'buy' && t.side !== 'sell') return 'is neither a "buy" nor a "sell"';
  const coin = t.coin as Partial<CoinRef> | null | undefined;
  if (typeof coin?.id !== 'string' || !coin.id) return 'has no coin id';
  if (typeof t.amount !== 'number') return 'has an amount that is not a number';
  if (!(t.amount > 0)) return 'has an amount that is not above zero';
  if (typeof t.total !== 'number') return 'has a paid or received sum that is not a number';
  if (!(t.total >= 0)) return 'has a paid or received sum below zero';
  const fee = t.fee ?? 0;
  if (typeof fee !== 'number') return 'has a fee that is not a number';
  if (!(fee >= 0)) return 'has a fee below zero';
  if (![t.amount, t.total, fee].every(inRange)) return 'has a number too large or too small to work with';
  if (!CURRENCIES.includes(t.currency as Currency)) return `is not in ${CURRENCIES.join(', ').toUpperCase()}`;
  const date = t.date ?? null;
  if (date !== null && !isDate(date)) return 'has a date that is not a day like 2026-03-14';
  if (date === null && t.side === 'sell') return 'is a sale without a date';
  const text = (v: unknown, fallback: string) => (typeof v === 'string' && v ? v : fallback);
  return {
    id: text(t.id, newId()),
    side: t.side,
    coin: {
      id: coin.id,
      name: text(coin.name, coin.id),
      symbol: text(coin.symbol, ''),
      image: text(coin.image, '').startsWith('https://') ? coin.image! : '',
    },
    amount: t.amount,
    total: t.total,
    fee,
    currency: t.currency as Currency,
    date,
  };
}

/** A holding of version 1 (coin, amount, paid, currency) is a purchase on an unknown day. */
export function readHolding(raw: unknown): Trade | string {
  if (typeof raw !== 'object' || !raw) return 'is not a holding';
  return readTrade({ ...raw, side: 'buy', total: (raw as { paid?: unknown }).paid, fee: 0, date: null });
}

/** Finds the entries of either version, or null if there is no such list. */
export function entriesOf(saved: unknown): { list: unknown[]; read: (raw: unknown) => Trade | string } | null {
  const { version, holdings, trades } = (saved ?? {}) as { version?: unknown; holdings?: unknown; trades?: unknown };
  if (version === 1 && Array.isArray(holdings)) return { list: holdings, read: readHolding };
  if (version === 2 && Array.isArray(trades)) return { list: trades, read: readTrade };
  return null;
}

/**
 * Reads the saved transactions, or the holdings saved by the first version. Whatever cannot
 * be read is skipped and `problem` is set; the original text is first copied to BACKUP_KEY,
 * because the next save overwrites it.
 */
export function loadTrades(store: Store): { trades: Trade[]; problem: boolean } {
  let raw: string | null = null;
  try {
    raw = store.getItem(STORAGE_KEY) ?? store.getItem(OLD_STORAGE_KEY);
  } catch {
    /* storage is blocked; saving will report it */
  }
  if (raw == null) return { trades: [], problem: false };

  let entries: ReturnType<typeof entriesOf> = null;
  try {
    entries = entriesOf(JSON.parse(raw));
  } catch {
    /* not JSON */
  }

  const ids = new Set<string>();
  const trades = (entries?.list ?? []).flatMap((item) => {
    const t = entries!.read(item);
    if (typeof t === 'string') return [];
    if (ids.has(t.id)) t.id = newId();
    ids.add(t.id);
    return [t];
  });
  const problem = !entries || trades.length < entries.list.length;
  if (problem) {
    try {
      store.setItem(BACKUP_KEY, raw);
    } catch {
      /* no room for a copy */
    }
  }
  return { trades, problem };
}

/** The readable purchases in what a tab with the first version of the page saved. It goes on saving to the old key. */
export function readOldTab(raw: string | null): Trade[] {
  try {
    const entries = entriesOf(JSON.parse(raw ?? 'null'));
    return (entries?.list ?? []).map(entries!.read).filter((t) => typeof t !== 'string');
  } catch {
    return [];
  }
}

/** What to offer of an old tab's purchases. Without a list of answers no such tab has been noticed yet. */
export function offersOf(listed: Trade[], answered: string[] | null, trades: Trade[]): Trade[] {
  if (!answered) return [];
  const known = new Set([...answered, ...trades.map((t) => t.id)]);
  return listed.filter((t) => !known.has(t.id));
}

/** Null when nothing was saved. A damaged list counts as empty: offering something twice is better than losing it. */
export function readAnswered(raw: string | null): string[] | null {
  if (raw == null) return null;
  try {
    const ids: unknown = JSON.parse(raw);
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** The purchases of an old tab and the answers so far, as they were left by an earlier visit. */
export function loadOldTab(store: Store): { listed: Trade[]; answered: string[] | null } {
  try {
    const answered = readAnswered(store.getItem(ANSWERED_KEY));
    return { listed: answered ? readOldTab(store.getItem(OLD_STORAGE_KEY)) : [], answered };
  } catch {
    return { listed: [], answered: null };
  }
}

/** Returns false when the browser refused to store them. */
export function saveAnswered(ids: string[], store: Store): boolean {
  try {
    store.setItem(ANSWERED_KEY, JSON.stringify(ids));
    return true;
  } catch {
    return false;
  }
}

/** Returns false when the browser refused to store them. */
export function saveTrades(trades: Trade[], store: Store): boolean {
  try {
    store.setItem(STORAGE_KEY, JSON.stringify({ version: 2, trades }));
    return true;
  } catch {
    return false;
  }
}

/** The limits of a portfolio, as a sentence saying which one this list is over. */
export function overLimit(trades: Trade[]): string | null {
  if (trades.length > MAX_TRADES) return `That would be ${trades.length} transactions, and a portfolio takes up to ${MAX_TRADES}.`;
  const coins = new Set(trades.map((t) => t.coin.id)).size;
  return coins > MAX_COINS ? `That would be ${coins} coins, and a portfolio takes up to ${MAX_COINS}.` : null;
}
