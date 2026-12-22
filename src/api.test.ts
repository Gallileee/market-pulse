import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The client caches in module scope, so every test gets a fresh copy of it.
let api: typeof import('./api');
const fetchMock = vi.fn<(url: string) => Promise<Response>>();

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('fetch', fetchMock);
  api = await import('./api');
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('fetchPrices', () => {
  it('asks once for all coins in all currencies', async () => {
    fetchMock.mockResolvedValue(json({ bitcoin: { usd: 1, eur: 2, czk: 3, last_updated_at: 5 } }));
    expect(await api.fetchPrices(['bitcoin'])).toEqual({ bitcoin: { usd: 1, eur: 2, czk: 3, at: 5000 } });
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.pathname).toBe('/api/v3/simple/price');
    expect(url.searchParams.get('vs_currencies')).toBe('usd,eur,czk');
  });

  it('answers for every coin asked about, with nulls where there is no price', async () => {
    fetchMock.mockResolvedValue(json({ odd: { usd: null, eur: 'x' }, empty: {} }));
    const none = { usd: null, eur: null, czk: null, at: null };
    expect(await api.fetchPrices(['odd', 'empty', 'absent'])).toEqual({ odd: none, empty: none, absent: none });
  });

  it('escapes ids', async () => {
    fetchMock.mockResolvedValue(json({}));
    await api.fetchPrices(['a&b=c', 'd']);
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get('ids')).toBe('a&b=c,d');
  });
});

describe('searchCoins', () => {
  it('keeps what the picker needs and skips malformed results', async () => {
    fetchMock.mockResolvedValue(
      json({
        coins: [
          { id: 'vertcoin', name: 'Vertcoin', symbol: 'VTC', market_cap_rank: 1500, large: 'https://x/y.png' },
          { id: 'new', name: 'New', symbol: 'NEW', market_cap_rank: null, large: 'missing_large.png' },
          { id: 7 },
        ],
      }),
    );
    expect(await api.searchCoins('vert & co')).toEqual([
      { id: 'vertcoin', name: 'Vertcoin', symbol: 'VTC', rank: 1500, image: 'https://x/y.png' },
      { id: 'new', name: 'New', symbol: 'NEW', rank: null, image: '' },
    ]);
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get('query')).toBe('vert & co');
  });
});

describe('failures', () => {
  it('explains a lost connection at once', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api.fetchPrices(['bitcoin'])).rejects.toThrow(/offline/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // CoinGecko's 429 often lacks CORS headers, and then the browser hides it behind a TypeError.
  it('retries a failed request while online, since it may be a hidden rate limit', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { onLine: true });
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(json({ a: { usd: 1 } }));
    const result = api.fetchPrices(['a']);
    await vi.advanceTimersByTimeAsync(4000);
    expect((await result).a.usd).toBe(1);
  });

  it('names both likely causes when a request keeps failing', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { onLine: true });
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const result = expect(api.fetchPrices(['a'])).rejects.toThrow(/rate limited.*connection/);
    await vi.advanceTimersByTimeAsync(24_000);
    await result;
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('passes an abort through untouched', async () => {
    const controller = new AbortController();
    controller.abort();
    fetchMock.mockRejectedValue(controller.signal.reason);
    await expect(api.fetchPrices(['bitcoin'], controller.signal)).rejects.toBe(controller.signal.reason);
  });

  it('retries when rate limited', async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(json({}, 429)).mockResolvedValueOnce(json({ a: { usd: 1 } }));
    const result = api.fetchPrices(['a']);
    await vi.advanceTimersByTimeAsync(4000);
    expect((await result).a.usd).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up on a rate limit after three retries', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async () => json({}, 429));
    const result = expect(api.fetchPrices(['a'])).rejects.toThrow(/rate limited/);
    await vi.advanceTimersByTimeAsync(24_000);
    await result;
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
