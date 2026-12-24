import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Coin } from '../api';
import { addCoin, compareLines, removeCoin, SLOTS, ticks, valueAt, type Slots } from '../compare';
import { trend, type Formatters } from '../format';

const HEIGHT = 320;
const MARGIN = { top: 12, right: 8, bottom: 26, left: 52 };
const DAYS = 7;
const DAY_MS = 86_400_000;

interface Props {
  coins: Coin[];
  fmt: Formatters;
  slots: Slots;
  onChange: (slots: Slots) => void;
  /** When the prices arrived; the week ends there. */
  updatedAt: number;
}

/** Up to five coins on one chart, by their change over the week. It uses the prices the table already has. */
export function Compare({ coins, fmt, slots, onChange, updatedAt }: Props) {
  const plot = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const { lines, without } = useMemo(() => compareLines(slots, coins), [slots, coins]);
  const chosen = slots.filter((id) => id != null).length;
  const empty = lines.length === 0;

  useLayoutEffect(() => {
    if (!plot.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, [empty]);

  const all = lines.flatMap((l) => l.values);
  const scale = ticks(all.reduce((a, b) => Math.min(a, b), 0), all.reduce((a, b) => Math.max(a, b), 0));
  const [low, high] = [scale[0], scale[scale.length - 1]];
  const inner = Math.max(0, width - MARGIN.left - MARGIN.right);
  const x = (share: number) => MARGIN.left + share * inner;
  const y = (v: number) => MARGIN.top + ((high - v) / (high - low)) * (HEIGHT - MARGIN.top - MARGIN.bottom);
  const time = (share: number) => updatedAt - (1 - share) * DAYS * DAY_MS;

  const point = (e: PointerEvent<SVGSVGElement>) => {
    const left = e.clientX - e.currentTarget.getBoundingClientRect().left;
    if (inner) setHover(Math.min(1, Math.max(0, (left - MARGIN.left) / inner)));
  };
  // The same figures from the keyboard, six hours at a time.
  const step = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    setHover((h) => Math.min(1, Math.max(0, (h ?? 1) + by / (DAYS * 4))));
  };

  const remove = (id: string) => {
    onChange(removeCoin(slots, id));
    picker.current?.focus({ preventScroll: true });
  };
  const nameOf = (id: string) => coins.find((c) => c.id === id)?.name ?? id;
  const when =
    hover == null
      ? 'Change over 7 days'
      : new Date(time(hover)).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const summary = lines.map((l) => `${l.coin.name} ${fmt.pct(l.values[l.values.length - 1])}`).join(', ');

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
        <span className="muted num">{when}</span>
      </div>

      {chosen > 0 && (
        <ul className="compare-legend" aria-label="Compared coins">
          {lines.map(({ coin, slot, values }) => {
            const value = valueAt(values, hover ?? 1);
            return (
              <li key={coin.id}>
                <span className="swatch" style={{ background: `var(--compare-${slot + 1})` }} aria-hidden="true" />
                <span className="compare-name">{coin.name}</span>
                <span className={`num ${trend(value)}`}>{fmt.pct(value)}</span>
                <RemoveButton name={coin.name} onClick={() => remove(coin.id)} />
              </li>
            );
          })}
          {without.map((id) => (
            <li key={id}>
              <span className="compare-name">{nameOf(id)}</span>
              <span className="muted">{coins.some((c) => c.id === id) ? 'No prices' : 'Not in the top 50 now'}</span>
              <RemoveButton name={nameOf(id)} onClick={() => remove(id)} />
            </li>
          ))}
        </ul>
      )}

      {empty ? (
        <p className="empty">Add a few coins to see how they moved against each other this week.</p>
      ) : (
        <div ref={plot} className="compare-plot">
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            tabIndex={0}
            aria-label={`Change over 7 days in percent: ${summary}`}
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
                      {t > 0 ? '+' : ''}{t}%
                    </text>
                  </g>
                ))}
                {Array.from({ length: DAYS }, (_, i) => i + 0.5).map((d) => (
                  <text key={d} x={x(d / DAYS)} y={HEIGHT - 6} textAnchor="middle">
                    {new Date(time(d / DAYS)).toLocaleDateString('en-GB', inner < 480 ? { weekday: 'short' } : { weekday: 'short', day: 'numeric' })}
                  </text>
                ))}
                {lines.map(({ coin, slot, values }) => (
                  <polyline
                    key={coin.id}
                    stroke={`var(--compare-${slot + 1})`}
                    points={values.map((v, i) => `${x(i / (values.length - 1)).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}
                  />
                ))}
                {hover != null && (
                  <>
                    <line x1={x(hover)} x2={x(hover)} y1={MARGIN.top} y2={HEIGHT - MARGIN.bottom} className="cross" />
                    {lines.map(({ coin, slot, values }) => (
                      <circle key={coin.id} cx={x(hover)} cy={y(valueAt(values, hover))} r="4.5" fill={`var(--compare-${slot + 1})`} />
                    ))}
                  </>
                )}
              </>
            )}
          </svg>
        </div>
      )}
      <p className="compare-note muted">
        Every coin starts at 0% a week ago. CoinGecko gives these hourly prices in US dollars only, so the lines stay the
        same in other currencies and can differ a little from the 7d column.
      </p>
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
