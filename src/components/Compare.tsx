import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Coin } from '../api';
import { addCoin, compareDaily, compareLines, removeCoin, segments, SLOTS, spread, ticks, valueAt, type Slots } from '../compare';
import { trend, type Formatters } from '../format';
import { DAY_MS, PERIODS, SLACK_DAYS } from '../history';
import { useHistories } from '../hooks';

const HEIGHT = 320;
const MARGIN = { top: 12, right: 58, bottom: 26, left: 52 };
const LABEL_GAP = 13;
const LABEL_CHARS = 6;
const WEEK = 7;
const CHOICES = [{ days: WEEK, label: '7D', long: '7 days' }, ...PERIODS];
/** Beside the colour, one for each place too. */
const DASHES = [undefined, '7 4', '1.5 4.5', '12 4 2 4', '3 3'];

const utcDay = (day: number, year = true) =>
  new Date(day * DAY_MS).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: year ? 'numeric' : undefined });
const percent = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 });
const bigPercent = new Intl.NumberFormat('en-US', { notation: 'compact' });
const axisLabel = (t: number) => `${t > 0 ? '+' : ''}${(Math.abs(t) < 10_000 ? percent : bigPercent).format(t)}%`;
const shortSymbol = (symbol: string) => {
  const s = symbol.toUpperCase();
  return s.length > LABEL_CHARS ? `${s.slice(0, LABEL_CHARS - 1)}…` : s;
};

interface Props {
  coins: Coin[];
  fmt: Formatters;
  slots: Slots;
  onChange: (slots: Slots) => void;
  days: number;
  onDays: (days: number) => void;
  /** When the prices arrived; the week ends there. */
  updatedAt: number;
}

/**
 * Up to five coins on one chart, by their change over a period. The week uses the prices the table
 * already has; a longer period loads a year of daily ones, once for each coin.
 */
export function Compare({ coins, fmt, slots, onChange, days, onDays, updatedAt }: Props) {
  const plot = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);

  const daily = days !== WEEK;
  const today = Math.floor(updatedAt / DAY_MS);
  const listed = slots.filter((id) => id != null && coins.some((c) => c.id === id)) as string[];
  const { loaded, loading: running, error, retry } = useHistories(listed, 'usd', SLOTS, today, daily);
  const missing = daily ? listed.filter((id) => !Object.hasOwn(loaded, id)) : [];
  const loading = running && missing.length > 0;

  const week = useMemo(() => compareLines(slots, coins), [slots, coins]);
  const longer = useMemo(() => (daily ? compareDaily(slots, coins, loaded, days, today) : null), [daily, slots, coins, loaded, days, today]);
  const { lines } = longer ?? week;
  const chosen = slots.filter((id) => id != null).length;
  const drawn = lines.length > 0;

  useLayoutEffect(() => {
    if (!plot.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, [drawn]);

  const all = lines.flatMap((l) => l.values).filter((v) => v != null);
  const scale = ticks(all.reduce((a, b) => Math.min(a, b), 0), all.reduce((a, b) => Math.max(a, b), 0));
  const [low, high] = [scale[0], scale[scale.length - 1]];
  const inner = Math.max(0, width - MARGIN.left - MARGIN.right);
  const x = (share: number) => MARGIN.left + share * inner;
  const y = (v: number) => MARGIN.top + ((high - v) / (high - low)) * (HEIGHT - MARGIN.top - MARGIN.bottom);
  const time = (share: number) => updatedAt - (1 - share) * WEEK * DAY_MS;

  // Daily prices belong to a midnight, so the pointer goes from one to the next.
  const steps = longer && drawn ? longer.end - longer.start : 0;
  const at = hover != null && steps ? Math.round(hover * steps) / steps : hover;
  const point = (e: PointerEvent<SVGSVGElement>) => {
    const left = e.clientX - e.currentTarget.getBoundingClientRect().left;
    if (inner) setHover(Math.min(1, Math.max(0, (left - MARGIN.left) / inner)));
  };
  // The same figures from the keyboard: six hours at a time, or days, up to a week of them in a year.
  const by = steps ? Math.ceil(steps / 60) / steps : 1 / (WEEK * 4);
  const step = (e: KeyboardEvent) => {
    const to = { ArrowLeft: (at ?? 1) - by, ArrowRight: (at ?? 1) + by, Home: 0, End: 1 }[e.key];
    if (to == null) return;
    e.preventDefault();
    setHover(Math.min(1, Math.max(0, to)));
  };

  const remove = (id: string) => {
    onChange(removeCoin(slots, id));
    picker.current?.focus({ preventScroll: true });
  };
  const nameOf = (id: string) => coins.find((c) => c.id === id)?.name ?? id;
  const period = CHOICES.find((c) => c.days === days)!.long;
  const over = longer && drawn && longer.start > today - days + SLACK_DAYS ? `since ${utcDay(longer.start)}` : `over ${period}`;
  const when =
    at == null
      ? `Change ${over}`
      : longer
        ? `${utcDay(longer.start + Math.round(at * steps))}, 00:00 UTC`
        : new Date(time(at)).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const lastOf = (values: (number | null)[]) => values.findLast((v) => v != null) ?? null;
  const summary = lines.map((l) => `${l.coin.name} ${fmt.pct(lastOf(l.values))}`).join(', ');
  const progress = loading ? `Loading prices: ${listed.length - missing.length} of ${listed.length} coins` : '';
  const statusOf = (id: string) =>
    !listed.includes(id) ? 'Not in the top 50 now' : !missing.includes(id) ? 'No prices' : loading ? 'Loading' : 'Not loaded';

  const ends = lines.map((l) => y(lastOf(l.values) ?? 0));
  const labels = spread(ends, LABEL_GAP, MARGIN.top, HEIGHT - MARGIN.bottom);
  const dates = longer ? Math.min(inner < 480 ? 4 : 6, steps) : WEEK;
  const dateShares = Array.from({ length: dates }, (_, i) => (i + 0.5) / dates).map((s) => (steps ? Math.round(s * steps) / steps : s));

  return (
    <div className="compare">
      <div className="compare-head">
        <select
          ref={picker}
          aria-label="Add a coin to compare"
          value=""
          // Not `disabled`: it takes the focus of a removed coin, also when the list was full.
          onChange={(e) => onChange(addCoin(slots, e.target.value))}
        >
          <option value="" disabled>
            {chosen < SLOTS ? 'Add a coin' : `${SLOTS} coins at most`}
          </option>
          {chosen < SLOTS &&
            coins
              .filter((c) => !slots.includes(c.id))
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.symbol.toUpperCase()})
                </option>
              ))}
        </select>
        <div className="segmented small" role="radiogroup" aria-label="Period to compare">
          {CHOICES.map((c) => (
            <button key={c.days} role="radio" aria-checked={c.days === days} aria-label={c.long} onClick={() => onDays(c.days)}>
              {c.label}
            </button>
          ))}
        </div>
      </div>
      <p className="compare-when muted num">
        <span role="status">{at == null && progress}</span>
        {(at != null || !progress) && when}
      </p>

      {chosen > 0 && (
        <ul className="compare-legend" aria-label="Compared coins">
          {slots.map((id, slot) => {
            if (id == null) return null;
            const line = lines.find((l) => l.slot === slot);
            const value = line && (at == null ? lastOf(line.values) : valueAt(line.values, at));
            return (
              <li key={id}>
                <svg className="swatch" viewBox="0 0 26 4" aria-hidden="true" style={{ stroke: `var(--compare-${slot + 1})` }}>
                  <path d="M1.5 2h23" strokeDasharray={DASHES[slot]} />
                </svg>
                <span className="compare-name">{nameOf(id)}</span>
                {line ? (
                  <span className={`compare-value num ${trend(value)}`}>
                    {fmt.pct(value)}
                    {(line.since != null || line.until != null) && '*'}
                  </span>
                ) : (
                  <span className="compare-value muted">{statusOf(id)}</span>
                )}
                <RemoveButton name={nameOf(id)} onClick={() => remove(id)} />
              </li>
            );
          })}
        </ul>
      )}

      {!chosen ? (
        <p className="empty">Add a few coins to see how they moved against each other.</p>
      ) : drawn ? (
        <div ref={plot} className="compare-plot">
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            tabIndex={0}
            aria-label={`Change ${over} in percent: ${summary}`}
            onPointerMove={point}
            onPointerDown={point}
            onPointerLeave={() => setHover(null)}
            onKeyDown={step}
            onBlur={() => setHover(null)}
          >
            {inner > 0 && (
              <>
                {scale.map((t) => (
                  <g key={t}>
                    <line x1={MARGIN.left} x2={MARGIN.left + inner} y1={y(t)} y2={y(t)} className={t === 0 ? 'zero' : 'grid'} />
                    <text x={MARGIN.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
                      {axisLabel(t)}
                    </text>
                  </g>
                ))}
                {dateShares.map((share) => (
                  <text key={share} x={x(share)} y={HEIGHT - 6} textAnchor="middle">
                    {longer
                      ? utcDay(longer.start + Math.round(share * steps), false)
                      : new Date(time(share)).toLocaleDateString('en-GB', inner < 480 ? { weekday: 'short' } : { weekday: 'short', day: 'numeric' })}
                  </text>
                ))}
                {lines.map(({ coin, slot, values }, n) => (
                  <g key={coin.id} style={{ stroke: `var(--compare-${slot + 1})` }}>
                    {segments(values).map((part) => (
                      <polyline
                        key={part[0][0]}
                        strokeDasharray={DASHES[slot]}
                        // A single price between two gaps needs a second point to be seen.
                        points={[...part, part.at(-1)!].map(([i, v]) => `${x(i / (values.length - 1)).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}
                      />
                    ))}
                    <path className="lead" d={`M${x(1) + 2} ${ends[n]}L${x(1) + 10} ${labels[n]}`} />
                    <text x={x(1) + 13} y={labels[n]} dy="0.32em">
                      {shortSymbol(coin.symbol)}
                    </text>
                  </g>
                ))}
                {at != null && (
                  <>
                    <line x1={x(at)} x2={x(at)} y1={MARGIN.top} y2={HEIGHT - MARGIN.bottom} className="cross" />
                    {lines.map(({ coin, slot, values }) => {
                      const value = valueAt(values, at);
                      return value != null && <circle key={coin.id} cx={x(at)} cy={y(value)} r="4.5" fill={`var(--compare-${slot + 1})`} />;
                    })}
                  </>
                )}
              </>
            )}
          </svg>
        </div>
      ) : loading ? (
        <div className="compare-plot chart-placeholder skeleton">
          <p>The free API gives only a few coins a minute, so this can take a moment.</p>
        </div>
      ) : (
        <div className="compare-plot chart-placeholder">
          <p>{missing.length ? (error?.message ?? 'The prices have not been loaded.') : 'There are no prices of these coins to compare.'}</p>
          {missing.length > 0 && (
            <button className="btn" onClick={retry}>
              Try again
            </button>
          )}
        </div>
      )}

      {drawn && !loading && missing.length > 0 && (
        <div className="compare-missing">
          <p>
            Not loaded: {missing.map(nameOf).join(', ')}. {error?.message}
          </p>
          <button className="btn" onClick={retry}>
            Try again
          </button>
        </div>
      )}
      <div className="compare-note muted">
        {lines.map(
          ({ coin, since, until }) =>
            (since != null || until != null) && (
              <p key={coin.id}>
                * {since != null && `The prices of ${coin.name} begin on ${utcDay(since)}; it starts at 0% there, later than the others.`}{' '}
                {until != null && `There are no prices of ${coin.name} after ${utcDay(until)}.`}
              </p>
            ),
        )}
        {longer && lines.some((l) => segments(l.values).length > 1) && <p>A gap in a line means days without a price.</p>}
        {longer ? (
          <p>
            {drawn ? `Every coin starts at 0% on ${utcDay(longer.start)}. ` : ''}Prices are those of each midnight (UTC) in US dollars, so
            today's move is not in the lines, and they stay the same in other currencies. The free API gives only a few coins a
            minute; after that they are kept until the next midnight.
          </p>
        ) : (
          <p>
            Every coin starts at 0% a week ago. CoinGecko gives these hourly prices in US dollars only, so the lines stay the
            same in other currencies and can differ a little from the 7d column.
          </p>
        )}
      </div>
    </div>
  );
}

function RemoveButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button className="compare-remove" onClick={onClick} aria-label={`Remove ${name} from the comparison`} title="Remove">
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="m6 6 8 8M14 6l-8 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    </button>
  );
}
