import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchPrices, type Loaded, type Prices } from './api';
import { loadHoldings, mergePrices, saveHoldings, STORAGE_KEY, type Holding } from './portfolio';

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
 * current data on screen until the new response arrives. While `enabled` is false
 * nothing is requested and the data stays as it is.
 */
export function useAsync<T>(
  load: (signal: AbortSignal) => Promise<Loaded<T>>,
  deps: readonly unknown[],
  refreshMs?: number,
  enabled = true,
): AsyncState<T> {
  const [state, setState] = useState<Omit<AsyncState<T>, 'reload'>>({ loading: true });
  const [tick, setTick] = useState(0);
  const key = JSON.stringify(deps);
  const lastKey = useRef(key);
  const loadRef = useRef(load);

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
    setState((s) => (depsChanged ? { loading: true } : { ...s, loading: true, error: undefined }));

    loadRef
      .current(controller.signal)
      .then(({ data, at, error }) => setState({ data, error, loading: false, updatedAt: at }))
      .catch((error: Error) => {
        if (controller.signal.aborted) return;
        setState((s) => ({ ...s, error, loading: false }));
      });
    return () => controller.abort();
  }, [key, tick, enabled]);

  useEffect(() => {
    if (!refreshMs) return;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') setTick((t) => t + 1);
    }, refreshMs);
    return () => clearInterval(id);
  }, [refreshMs]);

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
  useEffect(() => {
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

export interface PortfolioStore {
  holdings: Holding[];
  /** Part of the saved data could not be read. */
  problem: boolean;
  /** The last change was written to the browser's storage. */
  saved: boolean;
  change: (edit: (holdings: Holding[]) => Holding[]) => void;
}

/** The holdings, saved on every change and kept in step with other open tabs. */
export function usePortfolio(): PortfolioStore {
  const [state, setState] = useState(() => ({ ...loadHoldings(localStorage), saved: true }));

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      // A null key means the whole storage was cleared.
      if (e.key === STORAGE_KEY || e.key === null) setState({ ...loadHoldings(localStorage), saved: true });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const change = (edit: (holdings: Holding[]) => Holding[]) => {
    const holdings = edit(state.holdings);
    setState({ ...state, holdings, saved: saveHoldings(holdings, localStorage) });
  };
  return { ...state, change };
}

/** Prices of the given coins; ones already known stay while others are loading. */
export function usePrices(ids: string[], refreshMs: number) {
  const unique = [...new Set(ids)].sort();
  const [prices, setPrices] = useState<Prices>({});
  const state = useAsync(
    async (signal) => {
      if (!unique.length) return { data: undefined, at: Date.now() };
      const { data, ...rest } = await fetchPrices(unique, signal);
      setPrices((known) => mergePrices(known, data));
      return { data: undefined, ...rest };
    },
    unique,
    refreshMs,
  );
  return { ...state, prices };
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
