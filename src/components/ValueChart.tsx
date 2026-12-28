import { useMemo, useState } from 'react';
import type { Currency, Prices } from '../api';
import { trend, type Formatters } from '../format';
import { DAY_MS, heldWithin, PER_WINDOW, PERIODS, valueOverTime, type CoinDay, type TradeMark } from '../history';
import { useHistories, type Theme } from '../hooks';
import type { Ledger } from '../ledger';
import { PriceChart } from './LazyPriceChart';

/** Coins whose history is loaded without asking; at three a minute, a full portfolio would take half an hour. */
const AT_ONCE = 10;

const day = (unixSeconds: number) =>
  new Date(unixSeconds * 1000).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

function listed(names: string[]) {
  const shown = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0];
}
const withDays = (coins: CoinDay[]) => listed(coins.map((c) => `${c.name} (${day(c.time)})`));

/** With more days than this the words would run into each other, so only the dots stay. */
const MAX_LABELS = 6;
const MAX_LABELS_NARROW = 2;
const labelOf = ({ bought, sold }: TradeMark) =>
  [bought.length && `Bought ${listed(bought)}`, sold.length && `Sold ${listed(sold)}`].filter(Boolean).join(', ');

const YEAR = 365;

interface Props {
  ledger: Ledger;
  /** The coins held now, the most valuable first. */
  byValue: string[];
  /** How many purchases have no date. */
  undated: number;
  prices: Prices;
  /** True once the current prices are known or have failed; they decide what to load first. */
  ready: boolean;
  currency: Currency;
  fmt: Formatters;
  theme: Theme;
  now: number;
}

export function ValueChart({ ledger, byValue, undated, prices, ready: readyNow, currency, fmt, theme, now }: Props) {
  const [days, setDays] = useState<number>(90);
  const [limit, setLimit] = useState(AT_ONCE);
  // Later prices may fail or be on their way again, which is no reason to take the chart away.
  const [ready, setReady] = useState(readyNow);
  if (readyNow && !ready) setReady(true);
  const period = PERIODS.find((p) => p.days === days)!;
  const today = Math.floor(now / DAY_MS);
  // Coins sold within the year belong to the line too, after the ones still held.
  const coinIds = useMemo(
    () => [...new Set([...byValue, ...heldWithin(ledger, YEAR, today * DAY_MS)])],
    [byValue, ledger, today],
  );
  const inPeriod = useMemo(() => new Set(heldWithin(ledger, days, now)), [ledger, days, now]);
  const { loaded, loading, error, retry } = useHistories(coinIds, currency, limit, today, ready);

  const history = useMemo(
    () => valueOverTime(ledger, loaded, prices, currency, days, now),
    [ledger, loaded, prices, currency, days, now],
  );
  const { points, since, joined, ended, marks, gain } = history;
  const chart = useMemo(() => ({ prices: points, volumes: [] }), [points]);
  const labels = matchMedia('(max-width: 760px)').matches ? MAX_LABELS_NARROW : MAX_LABELS;
  const markers = useMemo(
    () => [
      ...joined.map((c) => ({ time: c.time, text: `+ ${c.symbol.toUpperCase() || c.name}` })),
      ...marks.map((m) => ({ time: m.time, text: marks.length <= labels ? labelOf(m) : '' })),
    ],
    [joined, marks, labels],
  );

  const nameOf = (id: string) => ledger.counted.find((t) => t.coin.id === id)!.coin.name;
  const missing = coinIds.filter((id) => !Object.hasOwn(loaded, id));
  const unlisted = coinIds.filter((id) => inPeriod.has(id) && Object.hasOwn(loaded, id) && !loaded[id].length);
  const done = coinIds.length - missing.length;
  const wanted = done + coinIds.slice(0, limit).filter((id) => missing.includes(id)).length;
  // A few coins load quickly, so wait for them rather than redraw the line for each.
  const early = loading && (!done || (done < PER_WINDOW && missing.length > 1));
  const progress = `Loading price history: ${done} of ${wanted} ${wanted === 1 ? 'coin' : 'coins'}${wanted > PER_WINDOW ? '. The free API allows only a few a minute.' : ''}`;
  const missingHere = missing.filter((id) => inPeriod.has(id));
  const over = since ? `since ${day(since)}` : `over ${period.long}`;
  const note = loading
    ? progress
    : joined.length
      ? 'The set of coins changes, see below'
      : marks.length && !gain
        ? `Purchases and sales in more than one currency move the line ${over}`
        : undefined;
  // With money coming in and going out, a change in percent would say nothing about prices.
  const change =
    marks.length && gain ? { text: fmt.signed(gain.value), tone: trend(gain.value), after: `profit or loss ${over}` } : undefined;

  return (
    <section className="card detail value-chart" aria-labelledby="value-chart-title">
      <header className="value-chart-head">
        <div>
          <h2 id="value-chart-title">Value over time</h2>
          <p className="muted">
            What you held at the end of each day, at the price of that midnight (UTC).
          </p>
        </div>
        <div className="segmented small" role="radiogroup" aria-label="Period">
          {PERIODS.map((p) => (
            <button key={p.days} role="radio" aria-checked={p.days === days} aria-label={p.long} onClick={() => setDays(p.days)}>
              {p.label}
            </button>
          ))}
        </div>
      </header>

      <div className="chart-wrap">
        {early || !ready ? (
          <div className="chart-placeholder skeleton">
            <p role="status">{ready ? progress : 'Waiting for current prices'}</p>
          </div>
        ) : points.length > 1 ? (
          <PriceChart
            history={chart}
            theme={theme}
            fmt={fmt}
            intraday={false}
            period={over}
            change={change}
            label="Value of the portfolio"
            note={note}
            markers={markers}
            formatTime={(t) => (t % (DAY_MS / 1000) ? 'Now' : day(t))}
          />
        ) : (
          <div className="chart-placeholder">
            <p>
              {missingHere.length
                ? (error?.message ?? 'No price history has been loaded.')
                : !inPeriod.size
                  ? `You held nothing over ${period.long}.`
                  : unlisted.length === inPeriod.size
                    ? 'CoinGecko has no price history for these coins.'
                    : 'The line begins at the first midnight (UTC) after your first purchase.'}
            </p>
            {missingHere.length > 0 && (
              <button className="btn" onClick={retry}>
                Try again
              </button>
            )}
          </div>
        )}
      </div>

      {points.length > 1 && !early && (
        <div className="value-chart-notes muted">
          {marks.length > 0 && gain && (
            <p>
              {gain.added === 0
                ? 'You put in as much as you took out'
                : `You ${gain.added > 0 ? 'put in' : 'took out'} ${fmt.money(Math.abs(gain.added))} more than you ${gain.added > 0 ? 'took out' : 'put in'}`}{' '}
              along this line, fees included. The profit or loss is the change in value without that money.
            </p>
          )}
          {marks.length > 0 && !gain && !joined.length && (
            <p>
              The profit or loss of this period is not given: some of the transactions were not in {currency.toUpperCase()},
              and the exchange rates of those days are not known.
            </p>
          )}
          {undated > 0 && (
            <p>
              {undated === 1 ? 'One purchase has' : `${undated} purchases have`} no date and {undated === 1 ? 'counts' : 'count'} as
              held all along. Edit {undated === 1 ? 'it' : 'them'} in the transactions to add the day.
            </p>
          )}
          {joined.length > 0 && (
            <p>
              Prices of {withDays(joined)} begin only on the day shown. The line steps up there because the coin joins
              in, not because of a gain, so no change in percent is given.
            </p>
          )}
          {ended.length > 0 && <p>There are no newer prices of {withDays(ended)}; the last one is carried on.</p>}
          {unlisted.length > 0 && <p>Left out, because CoinGecko has no price history: {listed(unlisted.map(nameOf))}.</p>}
          {!loading && missingHere.length > 0 && (
            <div className="value-chart-missing">
              <p>
                Not in the line, because the price history is not loaded: {listed(missingHere.map(nameOf))}.
                {error && ` ${error.message}`}
              </p>
              <button className="btn" onClick={() => (wanted > done ? retry() : setLimit((l) => l + AT_ONCE))}>
                {wanted > done ? 'Try again' : `Load ${Math.min(AT_ONCE, missing.length)} more`}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
