import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fetchPrices, type Currency, type Loaded, type Prices } from './api';
import { loadHistories, type Histories } from './history';
import type { Trade } from './ledger';
import {
  ANSWERED_KEY,
  browserStore,
  loadOldTab,
  loadTrades,
  mergePrices,
  offersOf,
  OLD_STORAGE_KEY,
  readOldTab,
  saveAnswered,
  saveTrades,
  STORAGE_KEY,
} from './portfolio';

export interface AsyncState<T> {
  data?: T;
  error?: Error;
  loading: boolean;
  /** When `data` arrived, which is earlier than the last request if that one failed. */
  updatedAt?: number;
  reload: () => void;
}

/**
 * Runs an async loader, re-running it when `deps` change and, optionally,
 * every `refreshMs`. Data from a previous set of deps is dropped immediately
 * (no showing USD numbers under an EUR label), while a plain refresh keeps the
 * current data, or the current error, on screen until the new response arrives. While
 * `enabled` is false nothing is requested and the data stays as it is. With `once`,
 * refreshing ends with the first good answer.
 */
export function useAsync<T>(
  load: (signal: AbortSignal) => Promise<Loaded<T>>,
  deps: readonly unknown[],
  refreshMs?: number,
  enabled = true,
  once = false,
): AsyncState<T> {
  const [state, setState] = useState<Omit<AsyncState<T>, 'reload'>>({ loading: true });
  const [tick, setTick] = useState(0);
  const key = JSON.stringify(deps);
  const lastKey = useRef(key);
  const loadRef = useRef(load);
  const askedAt = useRef(0);

  // Keep the latest loader without making it a dependency (it is a new arrow
  // function on every render). Declared first so it runs before the fetch below.
  useEffect(() => {
    loadRef.current = load;
  });

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const depsChanged = lastKey.current !== key;
    lastKey.current = key;
    askedAt.current = Date.now();
    setState((s) => (depsChanged ? { loading: true } : { ...s, loading: true }));

    loadRef
      .current(controller.signal)
      .then(({ data, at, error }) => setState({ data, error, loading: false, updatedAt: at }))
      .catch((error: Error) => {
        if (controller.signal.aborted) return;
        setState((s) => ({ ...s, error, loading: false }));
      });
    return () => controller.abort();
  }, [key, tick, enabled]);

  const settled = once && state.data !== undefined && !state.error;
  useEffect(() => {
    if (!refreshMs || settled) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') setTick((t) => t + 1);
    };
    const id = setInterval(refresh, refreshMs);
    // Refreshing may have been off for a while; then the next one is already due.
    const overdue = askedAt.current > 0 && Date.now() - askedAt.current >= refreshMs;
    const due = overdue ? setTimeout(refresh) : undefined;
    return () => {
      clearInterval(id);
      clearTimeout(due);
    };
  }, [refreshMs, settled]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

/** `isValid` guards against a saved value the app could not work with. */
export function useLocalStorage<T>(key: string, fallback: T, isValid: (v: unknown) => boolean) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      const saved: unknown = raw == null ? undefined : JSON.parse(raw);
      return isValid(saved) ? (saved as T) : fallback;
    } catch {
      return fallback;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage unavailable (private mode); keep it in memory only */
    }
  }, [key, value]);
  return [value, setValue] as const;
}

export type Theme = 'light' | 'dark';

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => {
    const current = document.documentElement.dataset.theme;
    if (current === 'light' || current === 'dark') return current;
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  // Before any other effect: the charts read the colours of the page in theirs, which would run first.
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('mp:theme', theme);
    } catch {
      /* ignore */
    }
  }, [theme]);
  const toggle = useCallback(() => setTheme((t) => (t === 'dark' ? 'light' : 'dark')), []);
  return { theme, toggle };
}

/** Returns 'up' / 'down' for ~1s after `value` changes, to flash a cell. */
export function useFlash(value: number) {
  const prev = useRef(value);
  const [flash, setFlash] = useState<'' | 'up' | 'down'>('');
  useEffect(() => {
    if (value === prev.current) return;
    setFlash(value > prev.current ? 'up' : 'down');
    prev.current = value;
    const id = setTimeout(() => setFlash(''), 1200);
    return () => clearTimeout(id);
  }, [value]);
  return flash;
}

/** Re-renders every `ms` so relative times ("12 s ago") stay current. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** An offer to take the last removal or import back. */
export interface Undo {
  text: string;
  revert: (trades: Trade[]) => Trade[];
  /** Set when `revert` is right only for exactly this list, not for one changed since. */
  onlyFor?: Trade[];
  /** Purchases of an old tab that were added, and are to be offered again. */
  offerAgain?: Trade[];
}

export interface PortfolioStore {
  trades: Trade[];
  /** Part of the saved data could not be read. */
  problem: boolean;
  /** The last change was written to the browser's storage. */
  saved: boolean;
  change: (edit: (trades: Trade[]) => Trade[], oldTab?: { added?: Trade[]; offerAgain?: Trade[] }) => void;
  /** Kept here, so that it outlasts a visit to the other view. */
  undo: Undo | null;
  offerUndo: (undo: Undo | null) => void;
  /**
   * Set when a tab with the first version of the page has saved something: the purchases it added that
   * are neither here nor refused. `open` when it did so just now, not before this page was loaded.
   */
  oldTab: { offers: Trade[]; open: boolean } | null;
  /** Refuses what is offered, for good. */
  closeOldTab: () => void;
}

const idsOf = (trades: Trade[]) => trades.map((t) => t.id);

/** The transactions, saved on every change and kept in step with other open tabs. */
export function usePortfolio(): PortfolioStore {
  const [state, setState] = useState(() => ({
    ...loadTrades(browserStore),
    ...loadOldTab(browserStore),
    saved: true,
    oldTabOpen: false,
  }));
  const [undo, offerUndo] = useState<Undo | null>(null);

  useEffect(() => {
    // Kept for when it cannot be stored: what the old tab had before its first change seen here.
    let before: string[] | undefined;
    const onStorage = (e: StorageEvent) => {
      // This version never writes the old key, so only a tab with the first one can have done it.
      if (e.key === OLD_STORAGE_KEY && e.newValue != null && localStorage.getItem(STORAGE_KEY) != null) {
        const first = (before ??= idsOf(readOldTab(e.oldValue)));
        const { answered } = loadOldTab(browserStore);
        if (!answered) saveAnswered(first, browserStore);
        const listed = readOldTab(e.newValue);
        setState((s) => ({ ...s, listed, answered: s.answered ?? answered ?? first, oldTabOpen: true }));
        return;
      }
      if (e.key === ANSWERED_KEY && e.newValue != null) {
        setState((s) => ({ ...s, ...loadOldTab(browserStore) }));
        return;
      }
      // A null key means the whole storage was cleared.
      if (e.key === STORAGE_KEY || e.key === OLD_STORAGE_KEY || e.key === null) {
        const old = loadOldTab(browserStore);
        // Without stored answers there can still be some here, which the browser refused to store.
        setState((s) => ({ ...s, ...loadTrades(browserStore), ...(old.answered || e.key === null ? old : {}), saved: true }));
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const offers = offersOf(state.listed, state.answered, state.trades);

  const change: PortfolioStore['change'] = (edit, { added = [], offerAgain = [] } = {}) => {
    const trades = edit(state.trades);
    const again = new Set(idsOf(offerAgain));
    const answered = state.answered && [...new Set([...state.answered, ...idsOf(added)])].filter((id) => !again.has(id));
    const saved = saveTrades(trades, browserStore);
    // Only once the purchases themselves are safe. An answer that could not be stored gets another chance here.
    if (saved && answered) saveAnswered(answered, browserStore);
    setState({ ...state, trades, answered, saved });
  };
  const closeOldTab = () => {
    if (!offers.length) return setState({ ...state, oldTabOpen: false });
    const answered = [...new Set([...state.answered!, ...idsOf(offers)])];
    // While the transactions are not saved, neither may be the answers: they can name one that was added.
    setState({ ...state, answered, oldTabOpen: false, saved: state.saved && saveAnswered(answered, browserStore) });
  };
  return {
    ...state,
    change,
    undo: undo && (!undo.onlyFor || undo.onlyFor === state.trades) ? undo : null,
    offerUndo,
    oldTab: offers.length || state.oldTabOpen ? { offers, open: state.oldTabOpen } : null,
    closeOldTab,
  };
}

/** Prices of the given coins; ones already known stay, with their age, while others are loading or failing. */
export function usePrices(ids: string[], refreshMs: number) {
  const unique = [...new Set(ids)].sort();
  const [known, setKnown] = useState<{ prices: Prices; at?: number }>({ prices: {} });
  const state = useAsync(
    async (signal) => {
      if (!unique.length) return { data: undefined, at: Date.now() };
      const { data, ...rest } = await fetchPrices(unique, signal);
      setKnown((k) => ({ prices: mergePrices(k.prices, data), at: Math.max(k.at ?? 0, rest.at) }));
      return { data: undefined, ...rest };
    },
    unique,
    refreshMs,
  );
  return { ...state, prices: known.prices, updatedAt: known.at };
}

interface HistoriesState {
  currency: Currency;
  loaded: Histories;
  /** The last run that came to its end. */
  finished?: string;
  error?: Error;
}

const NOTHING: Histories = {};

/**
 * Daily prices of the given coins over the last year. What has arrived stays while more is
 * loading; `day` is part of the request, so an open page asks again after midnight.
 */
export function useHistories(ids: string[], currency: Currency, limit: number, day: number, enabled: boolean) {
  const [state, setState] = useState<HistoriesState>({ currency, loaded: NOTHING });
  const [attempt, setAttempt] = useState(0);
  const inOrder = useRef(ids);
  useEffect(() => {
    inOrder.current = ids;
  });

  // The order follows the prices, which move all the time; that alone is no reason to start over.
  const run = JSON.stringify([[...ids].sort(), currency, limit, day, attempt]);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const update = (more: Histories, end?: Pick<HistoriesState, 'finished' | 'error'>) => {
      if (controller.signal.aborted) return;
      setState((s) => ({ currency, loaded: { ...(s.currency === currency ? s.loaded : NOTHING), ...more }, ...end }));
    };
    loadHistories({ ids: inOrder.current, currency, limit, signal: controller.signal, onLoaded: update })
      .then((error) => update(NOTHING, { finished: run, error }))
      .catch(() => {
        /* no longer needed */
      });
    return () => controller.abort();
  }, [run, currency, limit, enabled]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return {
    loaded: state.currency === currency ? state.loaded : NOTHING,
    loading: state.finished !== run,
    error: state.error,
    retry,
  };
}

export type View = 'markets' | 'portfolio';

const viewFromHash = (): View => (location.hash === '#portfolio' ? 'portfolio' : 'markets');

/** The open view lives in the URL, so reload, Back and links work. */
export function useView() {
  const [view, setView] = useState(viewFromHash);
  useEffect(() => {
    const onHash = () => {
      setView(viewFromHash());
      scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return view;
}
