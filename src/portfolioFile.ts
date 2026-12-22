// The portfolio as a file: writing it, reading one that may have been edited by hand
// or be something else entirely, and working out what importing it would change.
// The format is described in docs/portfolio-file.md.
import { isUsableId } from './api';
import { MAX_HOLDINGS, newId, readHolding, sameHolding, type Holding } from './portfolio';

export const FORMAT = 'market-pulse-portfolio';
export const VERSION = 1;
/** A full portfolio takes about 30 kB. */
export const MAX_FILE_BYTES = 1_000_000;
const MAX_TEXT = 200;

export function writePortfolioFile(holdings: Holding[], now: Date): string {
  return JSON.stringify({ format: FORMAT, version: VERSION, exportedAt: now.toISOString(), holdings }, null, 2) + '\n';
}

export function fileName(now: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${FORMAT}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
}

export interface PortfolioFile {
  holdings: Holding[];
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

export function readPortfolioFile(text: string): PortfolioFile | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { error: 'It is not valid JSON. If it was edited by hand, look for a missing comma or quote.' };
  }
  const file = raw as { format?: unknown; version?: unknown; exportedAt?: unknown; holdings?: unknown } | null;
  if (file?.format !== FORMAT) return { error: 'It is not a portfolio exported from Market Pulse.' };
  if (file.version !== VERSION) {
    return typeof file.version === 'number' && file.version > VERSION
      ? { error: 'It comes from a newer version of Market Pulse. Reload the page and try again.' }
      : { error: 'Its format version is missing or unknown.' };
  }
  if (!Array.isArray(file.holdings)) return { error: 'It has no list of holdings.' };

  const holdings: Holding[] = [];
  const skipped: PortfolioFile['skipped'] = [];
  const ids = new Set<string>();
  file.holdings.forEach((item: unknown, i) => {
    const h = readHolding(item);
    const reason =
      typeof h === 'string'
        ? h
        : h.coin.id.length > MAX_TEXT
          ? 'has a coin id that is too long'
          : !isUsableId(h.coin.id) && 'has a coin id that CoinGecko could not have';
    if (typeof h === 'string' || reason) {
      skipped.push({ entry: i + 1, reason: reason as string });
      return;
    }
    if (ids.has(h.id) || h.id.length > MAX_TEXT) h.id = newId();
    ids.add(h.id);
    h.coin.name = h.coin.name.slice(0, MAX_TEXT);
    h.coin.symbol = h.coin.symbol.slice(0, 20);
    h.coin.image = safeImage(h.coin.image);
    holdings.push(h);
  });

  if (holdings.length > MAX_HOLDINGS) {
    return { error: `It has ${holdings.length} holdings and a portfolio takes up to ${MAX_HOLDINGS}.` };
  }
  if (!holdings.length) {
    return {
      error: skipped.length
        ? `None of its entries can be read. Entry 1 ${skipped[0].reason}.`
        : 'It has no holdings in it.',
    };
  }
  const exportedAt = new Date(typeof file.exportedAt === 'string' ? file.exportedAt : NaN);
  return { holdings, skipped, exportedAt: Number.isNaN(exportedAt.getTime()) ? null : exportedAt };
}

export type Mode = 'merge' | 'replace';

/** What happens to an entry of the file: added, already here, or here with other numbers, which stay. */
export type Effect = 'added' | 'same' | 'kept';

export interface ImportPlan {
  entries: { holding: Holding; effect: Effect }[];
  added: number;
  /** Holdings the portfolio has now and would not have afterwards, at least not with the same numbers. */
  lost: number;
  result: Holding[];
  tooMany: boolean;
}

/**
 * A holding is recognised by its id, or else by its coin and numbers, so importing the
 * same file twice adds nothing. Each current holding stands for one entry only: two equal
 * purchases in the file need two here.
 */
export function planImport(current: Holding[], incoming: Holding[], mode: Mode): ImportPlan {
  const unmatched = new Map(current.map((h) => [h.id, h]));
  const effects = new Map<Holding, Effect>();
  for (const h of incoming) {
    const mine = unmatched.get(h.id);
    if (!mine) continue;
    effects.set(h, sameHolding(mine, h) ? 'same' : 'kept');
    unmatched.delete(h.id);
  }
  for (const h of incoming) {
    if (effects.has(h)) continue;
    const mine = [...unmatched.values()].find((m) => sameHolding(m, h));
    effects.set(h, mine ? 'same' : 'added');
    if (mine) unmatched.delete(mine.id);
  }

  const replace = mode === 'replace';
  const entries = incoming.map((holding) => ({ holding, effect: replace ? 'added' : effects.get(holding)! }));
  const news = entries.filter((e) => e.effect === 'added').map((e) => e.holding);
  const result = replace ? incoming : [...current, ...news];
  return {
    entries,
    added: news.length,
    lost: replace ? unmatched.size + [...effects.values()].filter((e) => e === 'kept').length : 0,
    result,
    tooMany: result.length > MAX_HOLDINGS,
  };
}
