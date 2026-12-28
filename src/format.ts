import type { Currency } from './api';

export interface Formatters {
  price(v: number | null | undefined): string;
  /** Shorter price for chart axes: no cents once the price is in the thousands. */
  axis(v: number): string;
  /** A sum of money: two decimals, "<$0.01" rather than a false zero, compact from a billion up. */
  money(v: number | null | undefined): string;
  /** Like `money`, with a plus sign on gains. */
  signed(v: number | null | undefined): string;
  compact(v: number | null | undefined): string;
  number(v: number | null | undefined): string;
  pct(v: number | null | undefined): string;
  date(unixSeconds: number, withTime: boolean): string;
  /** As long as the price of a bitcoin, the longest one there is; it keeps the room while prices load. */
  longPrice: string;
}

const DASH = '—';

export function makeFormatters(currency: Currency): Formatters {
  const base = {
    style: 'currency',
    currency: currency.toUpperCase(),
    currencyDisplay: 'narrowSymbol',
  } as const;
  const regular = new Intl.NumberFormat('en-US', { ...base, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // Sub-unit coins need significant digits, not two decimals (0.00 is useless).
  const tiny = new Intl.NumberFormat('en-US', { ...base, minimumSignificantDigits: 2, maximumSignificantDigits: 4 });
  // The minimum is spelled out because engines disagree on it ($2.5B or $2.50B).
  const compact = new Intl.NumberFormat('en-US', { ...base, notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const number = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
  const whole = new Intl.NumberFormat('en-US', { ...base, maximumFractionDigits: 0 });

  const price = (v: number | null | undefined) =>
    v == null ? DASH : Math.abs(v) >= 1 ? regular.format(v) : tiny.format(v);

  const money = (v: number | null | undefined) => {
    if (v == null) return DASH;
    const size = Math.abs(v);
    if (size >= 1e9) return compact.format(v);
    if (size > 0 && size < 0.01) return `${v < 0 ? '-' : ''}<${regular.format(0.01)}`;
    return regular.format(v);
  };

  return {
    price,
    longPrice: price(currency === 'czk' ? 1_000_000 : 50_000),
    money,
    signed: (v) => (v != null && v > 0 ? `+${money(v)}` : money(v)),
    axis: (v) => (Math.abs(v) >= 1000 ? whole.format(v) : price(v)),
    compact: (v) => (v == null ? DASH : compact.format(v)),
    number: (v) => (v == null ? DASH : number.format(v)),
    pct: (v) => {
      if (v == null || !Number.isFinite(v)) return DASH;
      const t = trend(v);
      return t === 'flat' ? '0.00%' : `${t === 'up' ? '+' : ''}${v.toFixed(2)}%`;
    },
    date: (s, withTime) =>
      new Date(s * 1000).toLocaleString(
        'en-GB',
        withTime
          ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
          : { day: 'numeric', month: 'short', year: 'numeric' },
      ),
  };
}

/** A day written YYYY-MM-DD, for people. */
export const showDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

/** How long ago something happened, in the largest unit that is still informative. */
export function formatAge(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} h ago`;
}

/** The smallest step of a chart's scale, fine enough for prices far below a cent. */
export function axisStep(highest: number) {
  if (!(highest > 0)) return 0.01;
  return Math.min(0.01, Math.max(1e-15, 10 ** (Math.floor(Math.log10(highest)) - 3)));
}

const coins = new Intl.NumberFormat('en-US', { maximumFractionDigits: 8 });
const fewCoins = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 });
const manyCoins = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });

export function formatAmount(v: number) {
  return (v >= 1e9 ? manyCoins : v < 1e-6 ? fewCoins : coins).format(v);
}

/** Never rounds a small share to 0% or an almost complete one to 100%. */
export function formatShare(v: number | null) {
  if (v == null) return DASH;
  if (v > 0 && v < 0.1) return '<0.1%';
  if (v < 100 && v > 99.9) return '>99.9%';
  return `${v.toFixed(1)}%`;
}

export type Trend = 'up' | 'down' | 'flat';

export function trend(v: number | null | undefined): Trend {
  // Anything that rounds to 0.00% is "flat"; avoids a red "-0.00%" on stablecoins.
  if (v == null || !Number.isFinite(v) || Math.abs(v) < 0.005) return 'flat';
  return v > 0 ? 'up' : 'down';
}
