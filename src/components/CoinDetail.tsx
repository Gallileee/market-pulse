import type { Coin, History, Range } from '../api';
import { trend, type Formatters } from '../format';
import type { AsyncState, Theme } from '../hooks';
import { PriceChart } from './LazyPriceChart';
import { Wait } from './Wait';

const RANGES: { value: Range; label: string; long: string }[] = [
  { value: '1', label: '24H', long: '24 hours' },
  { value: '7', label: '7D', long: '7 days' },
  { value: '30', label: '1M', long: '1 month' },
  { value: '90', label: '3M', long: '3 months' },
  { value: '365', label: '1Y', long: '1 year' },
];

interface Props {
  coin?: Coin;
  history: AsyncState<History>;
  range: Range;
  onRange: (r: Range) => void;
  fmt: Formatters;
  theme: Theme;
}

export function CoinDetail({ coin, history, range, onRange, fmt, theme }: Props) {
  const current = RANGES.find((r) => r.value === range)!;

  const change24 = coin?.price_change_percentage_24h_in_currency;
  const price = coin?.current_price ?? 0;
  const low = coin?.low_24h ?? price;
  const high = coin?.high_24h ?? price;
  const dayPos = high > low ? ((price - low) / (high - low)) * 100 : 50;
  const supplyPct = coin?.max_supply ? (coin.circulating_supply / coin.max_supply) * 100 : null;

  return (
    <section className="card detail" aria-label={coin ? `${coin.name} details` : 'Coin details'} aria-busy={!coin}>
      <header className="detail-head">
        {coin ? <img src={coin.image} alt="" width={36} height={36} /> : <span className="skeleton icon-wait" />}
        <div>
          <h2>
            {coin ? coin.name : <Wait>Bitcoin</Wait>} <span className="coin-symbol">{coin?.symbol.toUpperCase()}</span>
          </h2>
          <span className="chip">{coin ? `Rank #${coin.market_cap_rank}` : <Wait>Rank #1</Wait>}</span>
        </div>
      </header>

      <div className="detail-price">
        <span className="big num">{coin ? fmt.price(price) : <Wait>{fmt.longPrice}</Wait>}</span>
        {coin ? (
          <span className={`pill ${trend(change24)}`}>{fmt.pct(change24)} 24h</span>
        ) : (
          <span className="pill flat"><Wait>-0.00% 24h</Wait></span>
        )}
      </div>

      <div className="segmented small" role="tablist" aria-label="Chart range">
        {RANGES.map((r) => (
          <button key={r.value} role="tab" aria-selected={r.value === range} onClick={() => onRange(r.value)}>
            {r.label}
          </button>
        ))}
      </div>

      <div className="chart-wrap">
        {history.data ? (
          <PriceChart
            history={history.data}
            theme={theme}
            fmt={fmt}
            intraday={range === '1' || range === '7'}
            period={`over ${current.long}`}
          />
        ) : history.error && !history.loading ? (
          <div className="chart-placeholder">
            <p>{history.error.message}</p>
            <button className="btn" onClick={history.reload}>Try again</button>
          </div>
        ) : (
          <div className="chart-placeholder skeleton" aria-label="Loading chart" />
        )}
        {history.data && history.error && history.updatedAt && (
          <p className="field-hint">
            The chart could not be refreshed; this one is from {fmt.date(history.updatedAt / 1000, true)}.
          </p>
        )}
      </div>

      <div className="range-bar">
        <div className="range-labels">
          <span className="muted">24h low</span>
          <span className="muted">24h high</span>
        </div>
        <div className="range-track" role="img" aria-label={coin ? `Current price is ${dayPos.toFixed(0)}% of the way from the 24 hour low to the high` : 'Loading prices'}>
          {coin && <span className="range-fill" style={{ width: `${dayPos}%` }} />}
          {coin && <span className="range-marker" style={{ left: `${dayPos}%` }} />}
        </div>
        <div className="range-labels num">
          <span>{coin ? fmt.price(low) : <Wait>{fmt.longPrice}</Wait>}</span>
          <span>{coin ? fmt.price(high) : <Wait>{fmt.longPrice}</Wait>}</span>
        </div>
      </div>

      <dl className="stats">
        <div>
          <dt>Market cap</dt>
          <dd className="num">{coin ? fmt.compact(coin.market_cap) : <Wait>$000.00B</Wait>}</dd>
        </div>
        <div>
          <dt>Volume 24h</dt>
          <dd className="num">{coin ? fmt.compact(coin.total_volume) : <Wait>$00.00B</Wait>}</dd>
        </div>
        <div>
          <dt>All-time high</dt>
          <dd className="num">
            {coin ? fmt.price(coin.ath) : <Wait>{fmt.longPrice}</Wait>}{' '}
            <small className={trend(coin?.ath_change_percentage)}>{coin ? fmt.pct(coin.ath_change_percentage) : <Wait>-00.00%</Wait>}</small>
          </dd>
        </div>
        <div>
          <dt>Circulating supply</dt>
          <dd className="num">
            {coin ? `${fmt.number(coin.circulating_supply)} ${coin.symbol.toUpperCase()}` : <Wait>00.00M BTC</Wait>}
            {/* Its room is there without a limit too: choosing another coin must not move the table below. */}
            <span
              className={`mini-bar ${supplyPct == null ? 'unlimited' : ''}`}
              title={supplyPct == null ? undefined : `${supplyPct.toFixed(1)}% of max supply`}
            >
              <span style={{ width: `${supplyPct ?? 0}%` }} />
            </span>
          </dd>
        </div>
      </dl>
    </section>
  );
}
