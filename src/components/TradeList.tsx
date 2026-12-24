import { useMemo, useState } from 'react';
import type { Currency } from '../api';
import { formatAmount, showDate, trend, type Formatters } from '../format';
import { inOrder, type Ledger, type Trade } from '../ledger';

const AT_ONCE = 25;

interface Props {
  trades: Trade[];
  ledger: Ledger;
  formatters: Record<Currency, Formatters>;
  editingId?: string;
  onEdit: (trade: Trade) => void;
  onRemove: (trade: Trade) => void;
}

/** Everything bought and sold, the newest first and purchases without a date at the end. */
export function TradeList({ trades, ledger, formatters, editingId, onEdit, onRemove }: Props) {
  const [limit, setLimit] = useState(AT_ONCE);
  const newestFirst = useMemo(() => inOrder(trades).toReversed(), [trades]);

  return (
    <section className="layout-trades card table-card" aria-labelledby="trades-title">
      <div className="table-toolbar">
        <h2 id="trades-title">Transactions</h2>
        <span className="muted num">{trades.length}</span>
      </div>
      <div className="table-scroll">
        <table className="blocks trades">
          <thead>
            <tr>
              <th>Coin</th>
              <th>Day</th>
              <th className="right">Amount</th>
              <th className="right">Paid or received</th>
              <th className="right">Fee</th>
              <th className="right">Profit or loss</th>
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {newestFirst.slice(0, limit).map((t) => {
              const fmt = formatters[t.currency];
              const kind = t.side === 'buy' ? 'purchase' : 'sale';
              const which = `${kind} of ${t.coin.name}, ${t.date ? showDate(t.date) : 'no date'}`;
              const made = ledger.realised.get(t.id);
              return (
                <tr key={t.id} className={t.id === editingId ? 'selected' : undefined}>
                  <td className="cell-coin">
                    <span className="coin">
                      <span className="chip">{t.side === 'buy' ? 'Bought' : 'Sold'}</span>
                      <span className="coin-name" title={t.coin.name}>{t.coin.name}</span>
                    </span>
                    {ledger.short.has(t.id) && (
                      <span className="cell-warning">Not counted: more than you held on that day</span>
                    )}
                  </td>
                  <td className="num" data-label="Day">{t.date ? showDate(t.date) : <span className="muted">No date</span>}</td>
                  <td className="right num" data-label="Amount" title={`${t.amount} ${t.coin.symbol.toUpperCase()}`}>
                    {formatAmount(t.amount)} <span className="coin-symbol">{t.coin.symbol.toUpperCase()}</span>
                  </td>
                  <td className="right num" data-label={t.side === 'buy' ? 'Paid' : 'Received'}>{fmt.money(t.total)}</td>
                  <td className="right num" data-label="Fee">{t.fee ? fmt.money(t.fee) : <span className="muted">None</span>}</td>
                  <td className={`right num ${trend(made)}`} data-label={made == null ? undefined : 'Profit or loss'}>
                    {made != null && fmt.signed(made)}
                  </td>
                  <td className="cell-actions">
                    <button className="icon-btn" onClick={() => onEdit(t)} aria-label={`Edit ${which}`} title="Edit">
                      <svg viewBox="0 0 20 20" aria-hidden="true">
                        <path d="M4 16v-3l8.5-8.5 3 3L7 16Z" fill="none" strokeWidth="1.5" strokeLinejoin="round" />
                      </svg>
                    </button>
                    <button className="icon-btn" onClick={() => onRemove(t)} aria-label={`Remove ${which}`} title="Remove">
                      <svg viewBox="0 0 20 20" aria-hidden="true">
                        <path d="M4 6h12M8 6V4h4v2M5.5 6l.7 10h7.6l.7-10" fill="none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {trades.length > limit && (
        <div className="table-more">
          <button className="btn" onClick={() => setLimit(trades.length)}>
            Show all {trades.length}
          </button>
        </div>
      )}
    </section>
  );
}
