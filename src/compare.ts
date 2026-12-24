// Several coins on one scale: how much each has changed since the start of the week.
import type { Coin } from './api';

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
  /** Change in percent since the first price, from 0 at the start of the week. */
  values: number[];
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
    else lines.push({ coin, slot, values: prices.map((p) => (p / prices[0] - 1) * 100) });
  });
  return { lines, without };
}

/** The value at a share (0 to 1) of the week, whatever the number of samples. */
export const valueAt = (values: number[], share: number) => values[Math.round(share * (values.length - 1))];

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
