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

describe('smallImage', () => {
  it.each([
    ['https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png?1696501400', 'https://coin-images.coingecko.com/coins/images/1/small/bitcoin.png?1696501400'],
    ['https://assets.coingecko.com/coins/images/279/large/large/eth.png', 'https://assets.coingecko.com/coins/images/279/small/large/eth.png'],
    // Anything else stays as it is.
    ['https://coin-images.coingecko.com/coins/images/1/thumb/bitcoin.png', 'https://coin-images.coingecko.com/coins/images/1/thumb/bitcoin.png'],
    ['missing_large.png', 'missing_large.png'],
    ['', ''],
    // The answer isn't checked: a coin without a logo mustn't take the table down.
    [null, undefined],
    [undefined, undefined],
  ])('turns %s into %s', (url, small) => {
    expect(api.smallImage(url)).toBe(small);
  });
});

describe('fetchPrices', () => {
  it('asks once for all coins in all currencies', async () => {
    fetchMock.mockResolvedValue(json({ bitcoin: { usd: 1, eur: 2, czk: 3, last_updated_at: 5 } }));
    expect((await api.fetchPrices(['bitcoin'])).data).toEqual({ bitcoin: { usd: 1, eur: 2, czk: 3, at: 5000 } });
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.pathname).toBe('/api/v3/simple/price');
    expect(url.searchParams.get('vs_currencies')).toBe('usd,eur,czk');
  });

  it('answers for every coin asked about, with nulls where there is no price', async () => {
    fetchMock.mockResolvedValue(json({ odd: { usd: null, eur: 'x' }, empty: {} }));
    const none = { usd: null, eur: null, czk: null, at: null };
    expect((await api.fetchPrices(['odd', 'empty', 'absent'])).data).toEqual({ odd: none, empty: none, absent: none });
  });

  it('does not ask about ids that cannot be real, and still prices the others', async () => {
    fetchMock.mockImplementation(async () => json({ bitcoin: { usd: 1 } }));
    const { data } = await api.fetchPrices(['__proto__', '\ud800', 'bitcoin']);
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get('ids')).toBe('bitcoin');
    expect(Object.keys(data)).toEqual(['__proto__', '\ud800', 'bitcoin']);
    expect(data.bitcoin.usd).toBe(1);
    await api.fetchPrices(['__proto__']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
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
    expect((await result).data.a.usd).toBe(1);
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
    expect((await result).data.a.usd).toBe(1);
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

  describe('with an older answer at hand', () => {
    const START = 1_800_000_000_000;
    const old = json({ a: { usd: 1 } });

    beforeEach(async () => {
      vi.useFakeTimers({ now: START });
      vi.stubGlobal('navigator', { onLine: true });
      fetchMock.mockResolvedValueOnce(old.clone());
      expect(await api.fetchPrices(['a'])).toEqual({ at: START, data: expect.anything() });
      vi.setSystemTime(START + 60_000);
    });

    it.each([
      ['an error status', async () => json({}, 500), /error \(500\)/],
      ['a rate limit', async () => json({}, 429), /rate limited/],
      ['no answer', async () => Promise.reject(new TypeError('Failed to fetch')), /No answer/],
      ['an unreadable answer', async () => new Response('<html>'), /could not be read/],
    ])('returns it with its own time and the reason after %s', async (_, answer, reason) => {
      fetchMock.mockImplementation(answer);
      const result = api.fetchPrices(['a']);
      await vi.advanceTimersByTimeAsync(24_000);
      const { data, at, error } = await result;
      expect(data.a.usd).toBe(1);
      expect(at).toBe(START);
      expect(error?.message).toMatch(reason);
    });

    it('drops the error once a request succeeds again', async () => {
      fetchMock.mockResolvedValueOnce(json({}, 500)).mockResolvedValueOnce(json({ a: { usd: 2 } }));
      expect((await api.fetchPrices(['a'])).error).toBeDefined();
      const next = await api.fetchPrices(['a']);
      expect(next).toMatchObject({ at: START + 60_000, data: { a: { usd: 2 } } });
      expect(next.error).toBeUndefined();
    });
  });
});
