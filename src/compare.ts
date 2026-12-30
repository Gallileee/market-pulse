// Several coins on one scale: how much each has changed since the start of the period.
import type { Coin } from './api';
import { SLACK_DAYS, type Histories } from './history';

/** One place for each colour, so removing a coin does not repaint the others. */
export const SLOTS = 5;
export type Slots = (string | null)[];

export const isSlots = (v: unknown) =>
  Array.isArray(v) && v.length === SLOTS && v.every((id) => id === null || typeof id === 'string') && new Set(v.filter(Boolean)).size === v.filter(Boolean).length;

export function addCoin(slots: Slots, id: string): Slots {
  const free = slots.indexOf(null);
  return free < 0 || slots.includes(id) ? slots : slots.with(free, id);
}
export const removeCoin = (slots: Slots, id: string): Slots => slots.map((s) => (s === id ? null : s));

export interface Line {
  coin: Coin;
  slot: number;
  /** Change in percent since the first price, evenly spread over the period; null where there is no price. */
  values: (number | null)[];
  /** The day its prices begin or end, if that is later or earlier than the chart does. */
  since: number | null;
  until: number | null;
}

/** Lines of the chosen coins; `without` are the chosen ones that cannot be drawn. */
export function compareLines(slots: Slots, coins: Coin[]): { lines: Line[]; without: string[] } {
  const lines: Line[] = [];
  const without: string[] = [];
  slots.forEach((id, slot) => {
    if (id == null) return;
    const coin = coins.find((c) => c.id === id);
    const prices = (coin?.sparkline_in_7d?.price ?? []).filter((p) => Number.isFinite(p));
    if (!coin || prices.length < 2 || !(prices[0] > 0)) without.push(id);
    else lines.push({ coin, slot, values: prices.map((p) => (p / prices[0] - 1) * 100), since: null, until: null });
  });
  return { lines, without };
}

/** The same from daily prices, one value a day from `start` to `end` (days since 1970). */
export function compareDaily(slots: Slots, coins: Coin[], histories: Histories, days: number, today: number) {
  const chosen = slots.flatMap((id, slot) => {
    if (id == null) return [];
    const coin = coins.find((c) => c.id === id);
    const all = coin && Object.hasOwn(histories, id) ? histories[id] : [];
    const prices = all.filter(([day]) => day >= today - days && day <= today);
    // A change cannot be counted from zero.
    const first = prices.findIndex(([, price]) => price > 0);
    return [{ id, coin, slot, prices: first < 0 ? [] : prices.slice(first) }];
  });
  const starts = chosen.filter((c) => c.prices.length > 1).map((c) => c.prices[0][0]);
  // A day or two of difference is settled by starting with the last of them, so that all count from one day.
  const start = Math.max(...starts.filter((day) => day <= Math.min(...starts) + SLACK_DAYS));
  const end = Math.max(...chosen.filter((c) => c.prices.length > 1).map((c) => c.prices.at(-1)![0]));

  const lines: Line[] = [];
  const without: string[] = [];
  for (const { id, coin, slot, prices } of chosen) {
    const own = prices.filter(([day]) => day >= start);
    if (!coin || own.length < 2 || !(own[0][1] > 0)) {
      without.push(id);
      continue;
    }
    const [[since, base]] = own;
    const [until] = own.at(-1)!;
    const values = new Array<number | null>(end - start + 1).fill(null);
    for (const [day, price] of own) values[day - start] = (price / base - 1) * 100;
    lines.push({ coin, slot, values, since: since > start ? since : null, until: until < end ? until : null });
  }
  return { lines, without, start, end };
}

/** The stretches of a line without a missing value in them, as [index, value]. */
export function segments(values: (number | null)[]): [index: number, value: number][][] {
  const out: [number, number][][] = [];
  values.forEach((v, i) => {
    if (v == null) return;
    if (i > 0 && values[i - 1] != null) out.at(-1)!.push([i, v]);
    else out.push([[i, v]]);
  });
  return out;
}

/** Heights of the labels beside the ends of the lines: as near to them as they can be, but `gap` apart. */
export function spread(wanted: number[], gap: number, low: number, high: number): number[] {
  const order = wanted.map((_, i) => i).sort((a, b) => wanted[a] - wanted[b]);
  const placed = [...wanted];
  let next = low;
  for (const i of order) next = (placed[i] = Math.max(wanted[i], next)) + gap;
  next = high;
  for (const i of order.reverse()) next = (placed[i] = Math.min(placed[i], next)) - gap;
  return placed;
}

/** The value at a share (0 to 1) of the period, whatever the number of samples. */
export const valueAt = (values: (number | null)[], share: number) => values[Math.round(share * (values.length - 1))];

/** Round steps for the axis that take in the whole range and zero; at most about six. */
export function ticks(low: number, high: number): number[] {
  const from = Math.min(0, low);
  const to = Math.max(0, high);
  const rough = (to - from || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((s) => s >= rough)!;
  const first = Math.floor(from / step + 1e-9);
  const last = Math.max(first + 1, Math.ceil(to / step - 1e-9));
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}
