import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Currency, Prices } from './api';
import { DAY_MS, toDaily, valueOverTime, type DayPrice, type Histories } from './history';
import type { Holding } from './portfolio';

const TODAY = 20_000;
const NOW = TODAY * DAY_MS + DAY_MS / 2;
const seconds = (day: number) => (day * DAY_MS) / 1000;

const holding = (coin: string, amount: number, currency: Currency = 'usd'): Holding => ({
  id: coin + amount,
  coin: { id: coin, name: coin.toUpperCase(), symbol: coin, image: '' },
  amount,
  paid: 1,
  currency,
});
/** The same price every day, from `first` to `last` days ago. */
const flat = (price: number, first: number, last = 0): DayPrice[] =>
  Array.from({ length: first - last + 1 }, (_, i) => [TODAY - first + i, price]);
const quote = (usd: number) => ({ usd, eur: usd / 2, czk: usd * 20, at: NOW });
const value = (holdings: Holding[], histories: Histories, quotes: Prices = {}, days = 30) =>
  valueOverTime(holdings, histories, quotes, 'usd', days, NOW);
const at = (result: ReturnType<typeof value>, daysAgo: number) =>
  result.points.find((p) => p.time === seconds(TODAY - daysAgo))?.value;

describe('toDaily', () => {
  it('takes the first sample of each UTC day and skips unusable ones', () => {
    const points = [
      { time: seconds(1), value: 1 },
      { time: seconds(1) + 60, value: 9 },
      { time: seconds(2), value: null as unknown as number },
      { time: seconds(2) + 60, value: 2 },
      { time: seconds(4), value: 0 },
    ];
    expect(toDaily(points)).toEqual([[1, 1], [2, 2], [4, 0]]);
  });
});

describe('valueOverTime', () => {
  it('multiplies past prices by the amounts of today and ends with the current value', () => {
    const result = value([holding('a', 2), holding('a', 1), holding('b', 10)], { a: flat(100, 364), b: flat(1, 364) }, { a: quote(120), b: quote(2) });
    expect(result.points).toHaveLength(32);
    expect(result.points[0]).toEqual({ time: seconds(TODAY - 30), value: 310 });
    expect(at(result, 0)).toBe(310);
    expect(result.points.at(-1)).toEqual({ time: NOW / 1000, value: 380 });
    expect(result).toMatchObject({ since: null, joined: [], ended: [] });
  });

  it('takes the year the API gives, one day short, as a full year', () => {
    const result = value([holding('a', 1)], { a: flat(1, 364) }, {}, 365);
    expect(result.points).toHaveLength(366);
    expect(result.since).toBeNull();
  });

  it('names a coin younger than the line and adds it from its first day', () => {
    const result = value([holding('old', 1), holding('new', 1)], { old: flat(100, 364), new: flat(50, 10) });
    expect([at(result, 30), at(result, 11), at(result, 10)]).toEqual([100, 100, 150]);
    expect(result.joined).toEqual([{ name: 'NEW', symbol: 'new', time: seconds(TODAY - 10) }]);
    expect(result.since).toBeNull();
  });

  it('starts with the prices when all of them are younger than the period', () => {
    const result = value([holding('a', 1), holding('b', 1)], { a: flat(1, 11), b: flat(1, 10) });
    expect(result.points[0]).toEqual({ time: seconds(TODAY - 10), value: 2 });
    expect(result).toMatchObject({ since: seconds(TODAY - 10), joined: [] });
  });

  it('carries the last price over a gap, and past an early end that it names', () => {
    const gap = flat(5, 364).filter(([day]) => day !== TODAY - 7);
    const result = value([holding('a', 1), holding('dead', 1)], { a: gap, dead: flat(3, 364, 20) });
    expect(at(result, 7)).toBe(8);
    expect(result.points.at(-1)!.value).toBe(8);
    expect(result.ended).toEqual([{ name: 'DEAD', symbol: 'dead', time: seconds(TODAY - 20) }]);
  });

  it('uses the price in force at the start when a coin was last priced before the period', () => {
    const result = value([holding('a', 1), holding('dead', 1)], { a: flat(5, 364), dead: flat(3, 364, 100) });
    expect(at(result, 30)).toBe(8);
  });

  it('leaves out coins without a history, and has nothing to draw without any', () => {
    expect(at(value([holding('a', 1), holding('x', 1), holding('y', 1)], { a: flat(1, 40), x: [] }), 5)).toBe(1);
    expect(value([holding('constructor', 1)], {}).points).toEqual([]);
  });
});

describe('loadHistories', () => {
  let load: typeof import('./history').loadHistories;
  const fetchMock = vi.fn<(url: string) => Promise<Response>>();
  const session = new Map<string, string>();
  const chart = () => new Response(JSON.stringify({ prices: [[NOW, 1]], total_volumes: [] }));
  const fail = (status: number) => new Response('{}', { status });
  const asked = () => fetchMock.mock.calls.map(([url]) => /coins\/([^/]+)/.exec(url)![1]);

  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => session.get(k) ?? null,
      setItem: (k: string, v: string) => void session.set(k, v),
    });
    session.clear();
    vi.resetModules();
    load = (await import('./history')).loadHistories;
    fetchMock.mockImplementation(async () => chart());
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function run(ids: string[], options: { currency?: Currency; limit?: number; signal?: AbortSignal } = {}) {
    const loaded: Histories = {};
    const done = load({
      ids,
      currency: 'usd',
      limit: 20,
      signal: new AbortController().signal,
      onLoaded: (more) => void Object.assign(loaded, more),
      ...options,
    });
    return { loaded, done };
  }

  it('asks for one coin after another and waits out the minute after three', async () => {
    let open = 0;
    fetchMock.mockImplementation(async () => {
      expect(++open).toBe(1);
      await Promise.resolve();
      open--;
      return chart();
    });
    const { loaded, done } = run(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    await vi.advanceTimersByTimeAsync(64_000);
    expect(Object.keys(loaded)).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(Object.keys(loaded)).toHaveLength(6);
    await vi.advanceTimersByTimeAsync(65_000);
    expect(await done).toBeUndefined();
    expect(asked()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  });

  it('asks once a day per coin and currency, also after a reload', async () => {
    await run(['a']).done;
    vi.resetModules();
    load = (await import('./history')).loadHistories;
    const again = run(['a']);
    await again.done;
    expect(again.loaded).toEqual({ a: [[TODAY, 1]] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await run(['a'], { currency: 'czk' }).done;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.setSystemTime(NOW + DAY_MS);
    await run(['a']).done;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each(['{oops', '7', '{"day":20000,"prices":[[1]]}', '{"day":20000,"prices":[null]}'])('ignores a cache holding %s', async (text) => {
    session.set('mp:history:usd:a', text);
    const { loaded, done } = run(['a']);
    await done;
    expect(loaded).toEqual({ a: [[TODAY, 1]] });
  });

  it('spends requests only on the first ones, but shows all that are at hand', async () => {
    await run(['z']).done;
    const { loaded, done } = run(['a', 'b', 'z'], { limit: 1 });
    await done;
    expect(Object.keys(loaded).sort()).toEqual(['a', 'z']);
  });

  it('skips a coin that fails and goes on', async () => {
    fetchMock.mockResolvedValueOnce(fail(500));
    const { loaded, done } = run(['a', 'b']);
    expect((await done)?.message).toMatch(/500/);
    expect(Object.keys(loaded)).toEqual(['b']);
  });

  it('gives up after two failures in a row', async () => {
    fetchMock.mockImplementation(async () => fail(500));
    await run(['a', 'b', 'c', 'd']).done;
    expect(asked()).toEqual(['a', 'b']);
  });

  it('rests once and carries on when the rate limit has passed', async () => {
    const free = NOW + 60_000;
    fetchMock.mockImplementation(async () => (Date.now() < free ? fail(429) : chart()));
    const { loaded, done } = run(['a', 'b']);
    await vi.advanceTimersByTimeAsync(130_000);
    expect(await done).toBeUndefined();
    expect(Object.keys(loaded)).toEqual(['a', 'b']);
  });

  it('does not rest when there is no connection', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    expect((await run(['a', 'b']).done)?.message).toMatch(/offline/);
    expect(asked()).toEqual(['a']);
  });

  it('stops at a rate limit that outlasts the rest', async () => {
    fetchMock.mockImplementation(async (url) => (url.includes('/a/') ? chart() : fail(429)));
    const { loaded, done } = run(['a', 'b', 'c']);
    await vi.advanceTimersByTimeAsync(180_000);
    expect((await done)?.message).toMatch(/rate limited/);
    expect(Object.keys(loaded)).toEqual(['a']);
    expect(asked()).not.toContain('c');
  });

  it('remembers that a coin is no longer listed', async () => {
    fetchMock.mockResolvedValue(fail(404));
    const { loaded, done } = run(['gone']);
    expect(await done).toBeUndefined();
    expect(loaded).toEqual({ gone: [] });
    await run(['gone']).done;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports an answer without prices instead of crashing', async () => {
    fetchMock.mockResolvedValue(new Response('{}'));
    expect((await run(['a']).done)?.message).toBe('The price history could not be read.');
  });

  it('stops asking when it is no longer needed', async () => {
    const controller = new AbortController();
    const { done } = run(['a', 'b', 'c', 'd'], { signal: controller.signal });
    const end = expect(done).rejects.toBeDefined();
    await vi.advanceTimersByTimeAsync(1_000);
    controller.abort();
    await end;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
