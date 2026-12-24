// The portfolio as a file: writing it, reading one that may have been edited by hand
// or be something else entirely, and working out what importing it would change.
// The format is described in docs/portfolio-file.md.
import { isUsableId } from './api';
import { buildLedger, dayNumber, type Trade } from './ledger';
import { entriesOf, newId, overLimit, sameTrade } from './portfolio';

export const FORMAT = 'market-pulse-portfolio';
/** The one written. Version 1, a list of holdings without dates, is still read. */
export const VERSION = 2;
/** A full portfolio takes about 200 kB. */
export const MAX_FILE_BYTES = 1_000_000;
const MAX_TEXT = 200;

export function writePortfolioFile(trades: Trade[], now: Date): string {
  return JSON.stringify({ format: FORMAT, version: VERSION, exportedAt: now.toISOString(), trades }, null, 2) + '\n';
}

export function fileName(now: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${FORMAT}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
}

export interface PortfolioFile {
  trades: Trade[];
  exportedAt: Date | null;
  /** Entries that could not be read, by their position in the file (from 1). */
  skipped: { entry: number; reason: string }[];
}

// The page loads a coin's picture from the address in the file, so only CoinGecko's own are let through.
function safeImage(address: string) {
  try {
    const { protocol, hostname } = new URL(address);
    return protocol === 'https:' && hostname.endsWith('.coingecko.com') ? address : '';
  } catch {
    return '';
  }
}

export function readPortfolioFile(text: string, now = Date.now()): PortfolioFile | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { error: 'It is not valid JSON. If it was edited by hand, look for a missing comma or quote.' };
  }
  const file = raw as { format?: unknown; version?: unknown; exportedAt?: unknown } | null;
  if (file?.format !== FORMAT) return { error: 'It is not a portfolio exported from Market Pulse.' };
  if (file.version !== 1 && file.version !== VERSION) {
    return typeof file.version === 'number' && file.version > VERSION
      ? { error: 'It comes from a newer version of Market Pulse. Reload the page and try again.' }
      : { error: 'Its format version is missing or unknown.' };
  }
  const entries = entriesOf(file);
  if (!entries) return { error: `It has no list of ${file.version === 1 ? 'holdings' : 'transactions'}.` };

  // It may already be tomorrow where the file was made.
  const lastDay = Math.floor(now / 86_400_000) + 1;
  const problemOf = (t: Trade) => {
    if (t.coin.id.length > MAX_TEXT) return 'has a coin id that is too long';
    if (!isUsableId(t.coin.id)) return 'has a coin id that CoinGecko could not have';
    if (t.date != null && dayNumber(t.date) > lastDay) return 'has a date in the future';
    return null;
  };
  const trades: Trade[] = [];
  const skipped: PortfolioFile['skipped'] = [];
  const ids = new Set<string>();
  entries.list.forEach((item, i) => {
    const t = entries.read(item);
    const reason = typeof t === 'string' ? t : problemOf(t);
    if (typeof t === 'string' || reason) {
      skipped.push({ entry: i + 1, reason: reason as string });
      return;
    }
    if (ids.has(t.id) || t.id.length > MAX_TEXT) t.id = newId();
    ids.add(t.id);
    t.coin.name = t.coin.name.slice(0, MAX_TEXT);
    t.coin.symbol = t.coin.symbol.slice(0, 20);
    t.coin.image = safeImage(t.coin.image);
    trades.push(t);
  });

  const over = overLimit(trades);
  if (over) return { error: `It is too big. ${over}` };
  if (!trades.length) {
    return {
      error: skipped.length
        ? `None of its entries can be read. Entry 1 ${skipped[0].reason}.`
        : 'It has nothing in it.',
    };
  }
  const exportedAt = new Date(typeof file.exportedAt === 'string' ? file.exportedAt : NaN);
  return { trades, skipped, exportedAt: Number.isNaN(exportedAt.getTime()) ? null : exportedAt };
}

export type Mode = 'merge' | 'replace';

/** What happens to an entry of the file: added, already here, or here with other numbers, which stay. */
export type Effect = 'added' | 'same' | 'kept';

export interface ImportPlan {
  entries: { trade: Trade; effect: Effect }[];
  added: number;
  /** Transactions the portfolio has now and would not have afterwards, at least not with the same numbers. */
  lost: number;
  result: Trade[];
  /** Why the result would not fit. */
  over: string | null;
  /** Sales in the result of more than was held, which would not count. */
  short: number;
}

/**
 * A transaction is recognised by its id, or else by its coin and numbers, so importing the
 * same file twice adds nothing. Each current one stands for one entry only: two equal
 * purchases in the file need two here.
 */
export function planImport(current: Trade[], incoming: Trade[], mode: Mode): ImportPlan {
  const unmatched = new Map(current.map((h) => [h.id, h]));
  const effects = new Map<Trade, Effect>();
  for (const h of incoming) {
    const mine = unmatched.get(h.id);
    if (!mine) continue;
    effects.set(h, sameTrade(mine, h) ? 'same' : 'kept');
    unmatched.delete(h.id);
  }
  for (const h of incoming) {
    if (effects.has(h)) continue;
    const mine = [...unmatched.values()].find((m) => sameTrade(m, h));
    effects.set(h, mine ? 'same' : 'added');
    if (mine) unmatched.delete(mine.id);
  }

  const replace = mode === 'replace';
  const entries = incoming.map((trade) => ({ trade, effect: replace ? 'added' : effects.get(trade)! }));
  const news = entries.filter((e) => e.effect === 'added').map((e) => e.trade);
  const result = replace ? incoming : [...current, ...news];
  return {
    entries,
    added: news.length,
    lost: replace ? unmatched.size + [...effects.values()].filter((e) => e === 'kept').length : 0,
    result,
    over: overLimit(result),
    short: buildLedger(result).short.size,
  };
}
