import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { CURRENCIES, type Coin, type Currency, type Prices } from '../api';
import { formatAmount, formatShare, makeFormatters, trend, type Formatters } from '../format';
import { useNow, type PortfolioStore, type Theme } from '../hooks';
import { buildLedger, putTrade, type Trade } from '../ledger';
import { BACKUP_KEY, overLimit, restoreTrade, valuePortfolio, type Row } from '../portfolio';
import {
  fileName,
  MAX_FILE_BYTES,
  readPortfolioFile,
  writePortfolioFile,
  type ImportPlan,
  type Mode,
  type PortfolioFile,
} from '../portfolioFile';
import { CoinIcon } from './CoinPicker';
import { ImportDialog } from './ImportDialog';
import { TradeForm, type FormStart } from './TradeForm';
import { TradeList } from './TradeList';
import { ValueChart } from './ValueChart';
import { Wait } from './Wait';

const formatters = Object.fromEntries(CURRENCIES.map((c) => [c, makeFormatters(c)])) as Record<Currency, Formatters>;

interface Props {
  store: PortfolioStore;
  prices: Prices;
  /** The last price request failed. */
  failed: boolean;
  coins?: Coin[];
  currency: Currency;
  theme: Theme;
}

export function Portfolio({ store, prices, failed, coins, currency, theme }: Props) {
  const { trades, change, undo, offerUndo } = store;
  const now = useNow(30_000);
  const fmt = formatters[currency];
  const ledger = useMemo(() => buildLedger(trades), [trades]);
  const { rows, total, costs } = useMemo(
    () => valuePortfolio(ledger.positions, prices, currency, now),
    [ledger, prices, currency, now],
  );
  const held = rows.filter((r) => r.position.amount);
  const hasSales = costs.some((c) => c.sales > 0);
  const undated = trades.filter((t) => !t.date).length;
  const [start, setStart] = useState<FormStart>(null);
  const editing = start && 'editing' in start ? start.editing : null;
  const [formKey, setFormKey] = useState(0);
  const [incoming, setIncoming] = useState<{ name: string; file: PortfolioFile } | null>(null);
  const [fileError, setFileError] = useState('');
  const [message, setMessage] = useState('');
  const undoButton = useRef<HTMLButtonElement>(null);
  const importButton = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLElement>(null);

  // The button that was pressed is gone with its row or dialog; move the focus to Undo.
  const seenUndo = useRef(undo);
  useEffect(() => {
    if (undo && undo !== seenUndo.current) undoButton.current?.focus({ preventScroll: true });
    seenUndo.current = undo;
  }, [undo]);

  const isPending = (r: Row) => !failed && r.position.amount > 0 && !Object.hasOwn(prices, r.position.coin.id);
  const pending = rows.some(isPending);
  const unpriced = rows.filter((r) => r.value == null && !isPending(r)).length;
  const otherCurrency = costs.some((c) => c.currency !== currency);

  const open = (next: FormStart) => {
    setStart(next);
    setFormKey((k) => k + 1);
  };
  const save = (trade: Trade) => {
    change((all) => putTrade(all, trade));
    offerUndo(null);
    setMessage(`Saved the ${trade.side === 'buy' ? 'purchase' : 'sale'} of ${trade.coin.name}.`);
    open(null);
    list.current?.focus({ preventScroll: true });
  };
  const remove = (trade: Trade) => {
    const index = trades.findIndex((t) => t.id === trade.id);
    offerUndo({
      text: `Removed the ${trade.side === 'buy' ? 'purchase' : 'sale'} of ${trade.coin.name}`,
      revert: (all) => restoreTrade(all, trade, index),
    });
    change((all) => all.filter((t) => t.id !== trade.id));
    setMessage('');
    if (editing?.id === trade.id) open(null);
  };
  const closeUndo = () => {
    offerUndo(null);
    list.current?.focus({ preventScroll: true });
  };
  const restore = () => {
    if (undo) change(undo.revert, { offerAgain: undo.offerAgain });
    if (editing && undo?.onlyFor) open(null);
    setMessage('Restored.');
    closeUndo();
  };

  const exportFile = () => {
    const now = new Date();
    const url = URL.createObjectURL(new Blob([writePortfolioFile(trades, now)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName(now);
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setFileError('');
  };
  const pickFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    if (!picked) return;
    setFileError('');
    let file: PortfolioFile | { error: string };
    if (picked.size > MAX_FILE_BYTES) {
      file = { error: 'It is larger than 1 MB, far more than a portfolio takes.' };
    } else {
      const text = await picked.text().catch(() => null);
      file = text == null ? { error: 'The browser could not open it.' } : readPortfolioFile(text);
    }
    // Emptied, so that picking the same file again after correcting it is noticed.
    e.target.value = '';
    if ('error' in file) setFileError(`Nothing was imported from ${picked.name}. ${file.error}`);
    else setIncoming({ name: picked.name, file });
  };
  const closeImport = () => {
    setIncoming(null);
    importButton.current?.focus({ preventScroll: true });
  };
  const applyImport = (plan: ImportPlan, mode: Mode) => {
    const before = trades;
    change(() => plan.result);
    setIncoming(null);
    if (editing && !plan.result.includes(editing)) open(null);
    setMessage('');
    offerUndo({
      text:
        mode === 'replace' && before.length
          ? `Replaced your portfolio with ${plan.added} from the file`
          : `Added ${plan.added} from the file`,
      revert: () => before,
      onlyFor: plan.result,
    });
  };

  const { oldTab } = store;
  const elsewhere = oldTab?.offers ?? [];
  const withElsewhere = [...trades, ...elsewhere];
  const tooMany = elsewhere.length ? overLimit(withElsewhere) : null;
  const purchases = elsewhere.length === 1 ? 'purchase' : 'purchases';
  const addElsewhere = () => {
    change(() => withElsewhere, { added: elsewhere });
    setMessage('');
    offerUndo({
      text: `Added ${elsewhere.length} ${purchases} from the other tab`,
      revert: () => trades,
      onlyFor: withElsewhere,
      offerAgain: elsewhere,
    });
  };
  const closeOldTab = () => {
    store.closeOldTab();
    list.current?.focus({ preventScroll: true });
  };

  return (
    <>
      <h1 className="sr-only">Portfolio</h1>
      {oldTab && (
        <div className="notice old-tab" role="alert">
          <p>
            {oldTab.open
              ? 'Another tab still has an older version of this page, and what you change there does not appear here.'
              : 'A tab with an older version of this page has saved something that does not appear here.'}
            {elsewhere.length > 0 &&
              ` It has added ${elsewhere.length} ${purchases}: ${[...new Set(elsewhere.map((t) => t.coin.name))].join(', ')}.`}{' '}
            {tooMany} {oldTab.open ? 'Reload that tab' : 'If that tab is still open, reload it'} to go on with this version.
          </p>
          <div className="old-tab-actions">
            {elsewhere.length > 0 && !tooMany && (
              <button className="btn" onClick={addElsewhere}>
                Add {elsewhere.length === 1 ? 'it' : 'them'} here
              </button>
            )}
            <button className="btn" onClick={closeOldTab}>
              {elsewhere.length > 0 ? `Don’t add ${elsewhere.length === 1 ? 'it' : 'them'}` : 'Close'}
            </button>
          </div>
        </div>
      )}
      {store.problem && (
        <div className="notice" role="alert">
          Some saved transactions could not be read and are left out. The original data is kept in this browser&rsquo;s
          storage under &ldquo;{BACKUP_KEY}&rdquo;.
        </div>
      )}
      {!store.saved && (
        <div className="notice" role="alert">
          This browser refused to save the last change, so it will be gone when you close the page. Private browsing or
          full storage can cause this.
        </div>
      )}
      <div role="status">
        <span className="sr-only">{message}</span>
        {undo && (
          <div className="notice undo">
            <span>{undo.text}</span>
            <button ref={undoButton} className="btn" onClick={restore}>
              Undo
            </button>
            <button className="btn" onClick={closeUndo}>
              Close
            </button>
          </div>
        )}
      </div>

      {rows.length > 0 && (
        <section className={`tiles ${hasSales ? 'tiles-4' : 'tiles-3'}`} aria-label="Portfolio summary">
          <div className="tile">
            <h2 className="tile-label">Current value</h2>
            <div className="tile-value num">
              {total == null && pending ? <Wait>{fmt.money(10_000)}</Wait> : fmt.money(total)}
            </div>
            <div className="tile-foot muted">
              {unpriced > 0
                ? `Leaves out ${unpriced} ${unpriced === 1 ? 'holding' : 'holdings'} without a price`
                : `${held.length} ${held.length === 1 ? 'holding' : 'holdings'} in ${currency.toUpperCase()}`}
            </div>
          </div>
          <div className="tile">
            <h2 className="tile-label">Cost of what you hold</h2>
            {costs.map((c) => (
              <div key={c.currency} className="tile-value num">{formatters[c.currency].money(c.paid)}</div>
            ))}
          </div>
          <div className="tile">
            <h2 className="tile-label">{hasSales ? 'Unrealised profit or loss' : 'Profit or loss'}</h2>
            {costs.map((c) => (
              <Profit
                key={c.currency}
                fmt={formatters[c.currency]}
                value={c.profit}
                pct={c.profitPct}
                waiting={c.profit == null && pending}
              />
            ))}
          </div>
          {hasSales && (
            <div className="tile">
              <h2 className="tile-label">Realised by selling</h2>
              {costs.filter((c) => c.sales).map((c) => (
                <Profit key={c.currency} fmt={formatters[c.currency]} value={c.realised} pct={c.realisedPct} />
              ))}
            </div>
          )}
        </section>
      )}

      {rows.length > 0 && (
        <ValueChart
          ledger={ledger}
          byValue={held.map((r) => r.position.coin.id)}
          undated={undated}
          prices={prices}
          ready={!pending}
          currency={currency}
          fmt={fmt}
          theme={theme}
          now={now}
        />
      )}

      <div className={`layout portfolio ${trades.length ? '' : 'is-empty'}`}>
        <div className="layout-detail">
          <TradeForm
            key={formKey}
            coins={coins}
            currency={currency}
            start={start}
            trades={trades}
            now={now}
            onSave={save}
            onCancel={() => open(null)}
          />
        </div>
        <section ref={list} tabIndex={-1} className="layout-table card table-card" aria-label="Holdings">
          <div className="table-toolbar">
            <h2>Holdings</h2>
            <div className="toolbar-actions">
              <button className="btn" onClick={exportFile} disabled={!trades.length}>
                Export
              </button>
              <button ref={importButton} className="btn" onClick={() => fileInput.current?.click()}>
                Import
              </button>
              <input
                ref={fileInput}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={pickFile}
                aria-label="Portfolio file"
              />
            </div>
          </div>
          {fileError && (
            <p className="field-error file-error" role="alert">
              {fileError}
            </p>
          )}
          {trades.length === 0 ? (
            <div className="empty">
              <p className="empty-title">Nothing here yet</p>
              <p>Add what you bought and sold to see what you hold, what it is worth now and what the sales made.</p>
            </div>
          ) : (
            <div className="table-scroll">
              <table className="blocks holdings">
                <thead>
                  <tr>
                    <th>Coin</th>
                    <th className="right">Amount</th>
                    <th className="right">Price</th>
                    <th className="right">Value</th>
                    <th className="right">Cost</th>
                    <th className="right">Profit or loss</th>
                    {hasSales && <th className="right">Realised</th>}
                    <th className="right">Share</th>
                    <th><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <HoldingRow
                      key={r.position.key}
                      row={r}
                      fmt={fmt}
                      pending={isPending(r)}
                      now={now}
                      hasSales={hasSales}
                      onSell={() => open({ selling: r.position })}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="table-notes muted">
            {unpriced > 0 && <p>A holding without a price is left out of the value, the shares and the profit, not of the cost.</p>}
            {ledger.short.size > 0 && (
              <p>
                {ledger.short.size === 1 ? 'One sale is' : `${ledger.short.size} sales are`} not counted, because you held
                less than that on the day. {ledger.short.size === 1 ? 'It is' : 'They are'} marked in the transactions.
              </p>
            )}
            {hasSales && (
              <p>
                A sale takes out coins at their average cost. Within one day, purchases count before sales. Fees are part
                of the cost, or come off what a sale brought in.
              </p>
            )}
            {otherCurrency && (
              <p>
                Value and share are in {currency.toUpperCase()}. Profit or loss is in the currency you paid in, because
                converting what you paid would need the exchange rate of that day.
              </p>
            )}
            <p>
              Your transactions stay in this browser; only the names of the coins are sent to CoinGecko to get their prices.
              Export saves them as a file, for a backup or another browser. This is a record of what you typed in, not investment or tax advice.
            </p>
          </div>
        </section>
          {trades.length > 0 && (
            <TradeList
              trades={trades}
              ledger={ledger}
              formatters={formatters}
              editingId={editing?.id}
              onEdit={(trade) => open({ editing: trade })}
              onRemove={remove}
            />
          )}
      </div>
      {incoming && (
        <ImportDialog
          name={incoming.name}
          file={incoming.file}
          current={trades}
          formatters={formatters}
          onImport={applyImport}
          onClose={closeImport}
        />
      )}
    </>
  );
}

function priceTime(at: number | null, now: number) {
  if (at == null) return 'Price of unknown age';
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString();
  const when = new Date(at).toLocaleString(
    'en-GB',
    sameDay ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric' },
  );
  return `Old price, from ${when}`;
}

function Profit({ fmt, value, pct, waiting }: { fmt: Formatters; value: number | null; pct: number | null; waiting?: boolean }) {
  if (waiting) {
    return (
      <div className="tile-value num">
        <Wait>{fmt.signed(10_000)}</Wait> <small><Wait>+00.00%</Wait></small>
      </div>
    );
  }
  return (
    <div className={`tile-value num ${trend(pct ?? value)}`}>
      {fmt.signed(value)} {pct != null && <small>{fmt.pct(pct)}</small>}
    </div>
  );
}

interface RowProps {
  row: Row;
  fmt: Formatters;
  pending: boolean;
  now: number;
  hasSales: boolean;
  onSell: () => void;
}

function HoldingRow({ row, fmt, pending, now, hasSales, onSell }: RowProps) {
  const { position, price, value, profit, profitPct, share } = row;
  const { coin, amount } = position;
  const symbol = coin.symbol.toUpperCase();
  const paidFmt = formatters[position.currency];
  const wait = <span className="skeleton cell-wait" />;
  const realised = hasSales && (
    <td className={`right num ${trend(position.sales ? position.realised : null)}`} data-label="Realised">
      {position.sales ? paidFmt.signed(position.realised) : <span className="muted">None</span>}
    </td>
  );
  const name = (
    <td className="cell-coin">
      <span className="coin">
        <CoinIcon coin={coin} size={24} />
        <span className="coin-name" title={coin.name}>{coin.name}</span>
      </span>
    </td>
  );

  if (!amount) {
    return (
      <tr className="sold-out">
        {name}
        <td className="right muted" data-label="Amount">All sold</td>
        <td colSpan={4} className="cell-gap" />
        {realised}
        <td colSpan={2} className="cell-gap" />
      </tr>
    );
  }
  return (
    <tr>
      {name}
      <td className="right num" data-label="Amount" title={`${amount} ${symbol}`}>
        {formatAmount(amount)} <span className="coin-symbol">{symbol}</span>
      </td>
      <td className="right num" data-label="Price">
        {pending ? wait : price == null ? <span className="muted">No price</span> : fmt.price(price)}
        {row.stale && <span className="cell-note">{priceTime(row.priceAt, now)}</span>}
      </td>
      <td className="right num strong" data-label="Value">{pending ? wait : fmt.money(value)}</td>
      <td className="right num" data-label="Cost">{paidFmt.money(position.cost)}</td>
      <td className={`right num ${trend(profitPct ?? profit)}`} data-label="Profit or loss">
        {pending ? wait : paidFmt.signed(profit)}
        {pending ? <span className="cell-sub">&nbsp;</span> : profitPct != null && <span className="cell-sub">{fmt.pct(profitPct)}</span>}
      </td>
      {realised}
      <td className="right num cell-share" data-label="Share">
        {pending ? wait : formatShare(share)}
        <span className="mini-bar" aria-hidden="true">
          <span style={{ width: `${share ?? 0}%` }} />
        </span>
      </td>
      <td className="cell-actions">
        <button className="btn small" onClick={onSell} aria-label={`Sell ${coin.name} bought in ${position.currency.toUpperCase()}`}>
          Sell
        </button>
      </td>
    </tr>
  );
}
