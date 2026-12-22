// The portfolio's logic, free of React and the DOM: reading typed numbers,
// valuing holdings and keeping them in browser storage.
import { CURRENCIES, type CoinRef, type Currency, type Prices } from './api';

export interface Holding {
  id: string;
  /** Copied from the API when added, so a coin outside the top 50 still has a name. */
  coin: CoinRef;
  amount: number;
  /** What the whole amount cost, in `currency`. */
  paid: number;
  currency: Currency;
}

export const STORAGE_KEY = 'mp:portfolio';
export const BACKUP_KEY = 'mp:portfolio:unreadable';
/** Keeps the price request to one URL of a safe length. */
export const MAX_HOLDINGS = 100;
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
  holding: Holding;
  /** In the displayed currency; null when the price is unknown. */
  price: number | null;
  value: number | null;
  share: number | null;
  /** In the currency the holding was paid in. */
  profit: number | null;
  profitPct: number | null;
  /** When the price was last updated at the source (ms). */
  priceAt: number | null;
  stale: boolean;
}

export interface Cost {
  currency: Currency;
  paid: number;
  /** Covers only the holdings with a known price. */
  profit: number | null;
  profitPct: number | null;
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
export function valuePortfolio(holdings: Holding[], prices: Prices, display: Currency, now: number): Valuation {
  const rows = holdings.map((holding): Row => {
    const quote = priceOf(prices, holding.coin.id);
    const price = quote?.[display] ?? null;
    const paidIn = quote?.[holding.currency] ?? null;
    return {
      holding,
      price,
      value: price == null ? null : price * holding.amount,
      share: null,
      ...(paidIn == null ? { profit: null, profitPct: null } : profitOf(paidIn * holding.amount, holding.paid)),
      priceAt: quote?.at ?? null,
      stale: price != null && (quote?.at == null || now - quote.at > STALE_MS),
    };
  });

  const known = rows.filter((r) => r.value != null);
  const total = known.length ? known.reduce((sum, r) => sum + r.value!, 0) : null;
  if (total) for (const r of known) r.share = (r.value! / total) * 100;
  rows.sort((a, b) => (b.value ?? -1) - (a.value ?? -1));

  const costs = [display, ...CURRENCIES.filter((c) => c !== display)].flatMap((currency): Cost[] => {
    const group = rows.filter((r) => r.holding.currency === currency);
    if (!group.length) return [];
    const priced = group.filter((r) => r.profit != null);
    const pricedCost = priced.reduce((sum, r) => sum + r.holding.paid, 0);
    const pricedValue = priced.reduce((sum, r) => sum + r.holding.paid + r.profit!, 0);
    return [
      {
        currency,
        paid: group.reduce((sum, r) => sum + r.holding.paid, 0),
        ...(priced.length ? profitOf(pricedValue, pricedCost) : { profit: null, profitPct: null }),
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

export const sameHolding = (a: Holding, b: Holding) =>
  a.coin.id === b.coin.id && a.amount === b.amount && a.paid === b.paid && a.currency === b.currency;

/** Puts a removed holding back, unless another tab already did; ids stay unique either way. */
export function restoreHolding(all: Holding[], holding: Holding, index: number): Holding[] {
  const twin = all.find((h) => h.id === holding.id);
  if (twin && sameHolding(twin, holding)) return all;
  return all.toSpliced(index, 0, twin ? { ...holding, id: newId() } : holding);
}

/* ---------- storage ---------- */

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Returns the holding, or the reason why it is not one. */
export function readHolding(raw: unknown): Holding | string {
  const h = raw as Partial<Holding> | null;
  if (typeof h !== 'object' || !h) return 'is not a holding';
  const coin = h.coin as Partial<CoinRef> | null | undefined;
  if (typeof coin?.id !== 'string' || !coin.id) return 'has no coin id';
  if (typeof h.amount !== 'number') return 'has an amount that is not a number';
  if (!(h.amount > 0)) return 'has an amount that is not above zero';
  if (typeof h.paid !== 'number') return 'has a paid sum that is not a number';
  if (!(h.paid >= 0)) return 'has a paid sum below zero';
  if (!inRange(h.amount) || !inRange(h.paid)) return 'has a number too large or too small to work with';
  if (!CURRENCIES.includes(h.currency as Currency)) return `is not paid in ${CURRENCIES.join(', ').toUpperCase()}`;
  const text = (v: unknown, fallback: string) => (typeof v === 'string' && v ? v : fallback);
  return {
    id: text(h.id, newId()),
    coin: {
      id: coin.id,
      name: text(coin.name, coin.id),
      symbol: text(coin.symbol, ''),
      image: text(coin.image, '').startsWith('https://') ? coin.image! : '',
    },
    amount: h.amount,
    paid: h.paid,
    currency: h.currency as Currency,
  };
}

/**
 * Reads the saved holdings. Whatever cannot be read is skipped and `problem` is
 * set; the original text is first copied to BACKUP_KEY, because the next save
 * overwrites it.
 */
export function loadHoldings(store: Store): { holdings: Holding[]; problem: boolean } {
  let raw: string | null = null;
  try {
    raw = store.getItem(STORAGE_KEY);
  } catch {
    /* storage is blocked; saving will report it */
  }
  if (raw == null) return { holdings: [], problem: false };

  let list: unknown[] | null = null;
  try {
    const saved = JSON.parse(raw) as { version?: unknown; holdings?: unknown } | null;
    if (saved?.version === 1 && Array.isArray(saved.holdings)) list = saved.holdings;
  } catch {
    /* not JSON */
  }

  const ids = new Set<string>();
  const holdings = (list ?? []).flatMap((item) => {
    const h = readHolding(item);
    if (typeof h === 'string') return [];
    if (ids.has(h.id)) h.id = newId();
    ids.add(h.id);
    return [h];
  });
  const problem = !list || holdings.length < list.length;
  if (problem) {
    try {
      store.setItem(BACKUP_KEY, raw);
    } catch {
      /* no room for a copy */
    }
  }
  return { holdings, problem };
}

/** Returns false when the browser refused to store them. */
export function saveHoldings(holdings: Holding[], store: Store): boolean {
  try {
    store.setItem(STORAGE_KEY, JSON.stringify({ version: 1, holdings }));
    return true;
  } catch {
    return false;
  }
}
