import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { CURRENCIES, type Coin, type Currency, type Prices } from '../api';
import { formatAmount, formatShare, makeFormatters, trend, type Formatters } from '../format';
import { useNow, type PortfolioStore, type Theme } from '../hooks';
import { BACKUP_KEY, MAX_HOLDINGS, valuePortfolio, type Holding, type Row } from '../portfolio';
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
import { HoldingForm } from './HoldingForm';
import { ImportDialog } from './ImportDialog';
import { ValueChart } from './ValueChart';

const formatters = Object.fromEntries(CURRENCIES.map((c) => [c, makeFormatters(c)])) as Record<Currency, Formatters>;

/** An offer to take the last removal or import back. */
interface Undo {
  text: string;
  revert: (holdings: Holding[]) => Holding[];
  /** Set when `revert` is right only for exactly this list, not for one changed since. */
  onlyFor?: Holding[];
}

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
  const { holdings, change } = store;
  const now = useNow(30_000);
  const fmt = formatters[currency];
  const { rows, total, costs } = useMemo(
    () => valuePortfolio(holdings, prices, currency, now),
    [holdings, prices, currency, now],
  );
  const [editing, setEditing] = useState<Holding | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [lastUndo, setUndo] = useState<Undo | null>(null);
  const undo = lastUndo && (!lastUndo.onlyFor || lastUndo.onlyFor === holdings) ? lastUndo : null;
  const [incoming, setIncoming] = useState<{ name: string; file: PortfolioFile } | null>(null);
  const [fileError, setFileError] = useState('');
  const [message, setMessage] = useState('');
  const undoButton = useRef<HTMLButtonElement>(null);
  const importButton = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLElement>(null);

  // The button that was pressed is gone with its row or dialog; move the focus to Undo.
  useEffect(() => {
    if (lastUndo) undoButton.current?.focus({ preventScroll: true });
  }, [lastUndo]);

  const isPending = (r: Row) => !failed && !Object.hasOwn(prices, r.holding.coin.id);
  const pending = rows.some(isPending);
  const unpriced = rows.filter((r) => r.value == null && !isPending(r)).length;
  const otherCurrency = costs.some((c) => c.currency !== currency);

  const edit = (holding: Holding | null) => {
    setEditing(holding);
    setFormKey((k) => k + 1);
  };
  const save = (holding: Holding) => {
    change((all) =>
      all.some((h) => h.id === holding.id)
        ? all.map((h) => (h.id === holding.id ? holding : h))
        : [...all, holding],
    );
    setUndo(null);
    setMessage(`Saved ${holding.coin.name}.`);
    edit(null);
    list.current?.focus({ preventScroll: true });
  };
  const remove = (holding: Holding) => {
    const index = holdings.findIndex((h) => h.id === holding.id);
    setUndo({ text: `Removed ${holding.coin.name}`, revert: (all) => all.toSpliced(index, 0, holding) });
    change((all) => all.filter((h) => h.id !== holding.id));
    setMessage('');
    if (editing?.id === holding.id) edit(null);
  };
  const closeUndo = () => {
    setUndo(null);
    list.current?.focus({ preventScroll: true });
  };
  const restore = () => {
    if (undo) change(undo.revert);
    if (undo?.onlyFor) edit(null);
    setMessage('Restored.');
    closeUndo();
  };

  const exportFile = () => {
    const now = new Date();
    const url = URL.createObjectURL(new Blob([writePortfolioFile(holdings, now)], { type: 'application/json' }));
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
    const before = holdings;
    change(() => plan.result);
    setIncoming(null);
    edit(null);
    setMessage('');
    setUndo({
      text:
        mode === 'replace' && before.length
          ? `Replaced your portfolio with ${plan.added} from the file`
          : `Added ${plan.added} from the file`,
      revert: () => before,
      onlyFor: plan.result,
    });
  };

  return (
    <>
      <h1 className="sr-only">Portfolio</h1>
      {store.problem && (
        <div className="notice" role="alert">
          Some saved holdings could not be read and are left out. The original data is kept in this browser&rsquo;s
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
        <section className="tiles tiles-3" aria-label="Portfolio summary">
          <div className="tile">
            <h2 className="tile-label">Current value</h2>
            <div className="tile-value num">
              {total == null && pending ? <span className="skeleton tile-wait" /> : fmt.money(total)}
            </div>
            <div className="tile-foot muted">
              {unpriced > 0
                ? `Leaves out ${unpriced} ${unpriced === 1 ? 'holding' : 'holdings'} without a price`
                : `${rows.length} ${rows.length === 1 ? 'holding' : 'holdings'} in ${currency.toUpperCase()}`}
            </div>
          </div>
          <div className="tile">
            <h2 className="tile-label">Paid</h2>
            {costs.map((c) => (
              <div key={c.currency} className="tile-value num">{formatters[c.currency].money(c.paid)}</div>
            ))}
          </div>
          <div className="tile">
            <h2 className="tile-label">Profit or loss</h2>
            {costs.map((c) => (
              <div key={c.currency} className={`tile-value num ${trend(c.profitPct ?? c.profit)}`}>
                {c.profit == null && pending ? (
                  <span className="skeleton tile-wait" />
                ) : (
                  <>
                    {formatters[c.currency].signed(c.profit)}{' '}
                    {c.profitPct != null && <small>{fmt.pct(c.profitPct)}</small>}
                  </>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {rows.length > 0 && (
        <ValueChart
          holdings={holdings}
          coinIds={[...new Set(rows.map((r) => r.holding.coin.id))]}
          prices={prices}
          ready={!pending}
          currency={currency}
          fmt={fmt}
          theme={theme}
          now={now}
        />
      )}

      <div className={`layout portfolio ${rows.length ? '' : 'is-empty'}`}>
        <div className="layout-detail">
          <HoldingForm
            key={formKey}
            coins={coins}
            currency={currency}
            editing={editing}
            full={holdings.length >= MAX_HOLDINGS}
            onSave={save}
            onCancel={() => edit(null)}
          />
        </div>
        <section ref={list} tabIndex={-1} className="layout-table card table-card" aria-label="Holdings">
          <div className="table-toolbar">
            <h2>Holdings</h2>
            <div className="toolbar-actions">
              <button className="btn" onClick={exportFile} disabled={!rows.length}>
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
          {rows.length === 0 ? (
            <div className="empty">
              <p className="empty-title">Nothing here yet</p>
              <p>Add a coin you hold and what you paid for it to see what it is worth now.</p>
            </div>
          ) : (
            <div className="table-scroll">
              <table className="holdings">
                <thead>
                  <tr>
                    <th>Coin</th>
                    <th className="right">Amount</th>
                    <th className="right">Price</th>
                    <th className="right">Value</th>
                    <th className="right">Paid</th>
                    <th className="right">Profit or loss</th>
                    <th className="right">Share</th>
                    <th><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <HoldingRow
                      key={r.holding.id}
                      row={r}
                      fmt={fmt}
                      pending={isPending(r)}
                      now={now}
                      editing={r.holding.id === editing?.id}
                      onEdit={edit}
                      onRemove={remove}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="table-notes muted">
            {unpriced > 0 && <p>A holding without a price is left out of the value, the shares and the profit, not of what you paid.</p>}
            {otherCurrency && (
              <p>
                Value and share are in {currency.toUpperCase()}. Profit or loss is in the currency you paid in, because
                converting what you paid would need the exchange rate of that day.
              </p>
            )}
            <p>
              Your holdings stay in this browser; only the names of the coins are sent to CoinGecko to get their prices.
              Export saves them as a file, for a backup or another browser. This is a record of what you typed in, not investment or tax advice.
            </p>
          </div>
        </section>
      </div>
      {incoming && (
        <ImportDialog
          name={incoming.name}
          file={incoming.file}
          current={holdings}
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

interface RowProps {
  row: Row;
  fmt: Formatters;
  pending: boolean;
  now: number;
  editing: boolean;
  onEdit: (h: Holding) => void;
  onRemove: (h: Holding) => void;
}

function HoldingRow({ row, fmt, pending, now, editing, onEdit, onRemove }: RowProps) {
  const { holding, price, value, profit, profitPct, share } = row;
  const { coin } = holding;
  const symbol = coin.symbol.toUpperCase();
  const paidFmt = formatters[holding.currency];
  const wait = <span className="skeleton cell-wait" />;

  return (
    <tr className={editing ? 'selected' : undefined}>
      <td className="cell-coin">
        <span className="coin">
          <CoinIcon coin={coin} size={24} />
          <span className="coin-name" title={coin.name}>{coin.name}</span>
        </span>
      </td>
      <td className="right num" data-label="Amount" title={`${holding.amount} ${symbol}`}>
        {formatAmount(holding.amount)} <span className="coin-symbol">{symbol}</span>
      </td>
      <td className="right num" data-label="Price">
        {pending ? wait : price == null ? <span className="muted">No price</span> : fmt.price(price)}
        {row.stale && <span className="cell-note">{priceTime(row.priceAt, now)}</span>}
      </td>
      <td className="right num strong" data-label="Value">{pending ? wait : fmt.money(value)}</td>
      <td className="right num" data-label="Paid">{paidFmt.money(holding.paid)}</td>
      <td className={`right num ${trend(profitPct ?? profit)}`} data-label="Profit or loss">
        {pending ? wait : paidFmt.signed(profit)}
        {profitPct != null && <span className="cell-sub">{fmt.pct(profitPct)}</span>}
      </td>
      <td className="right num cell-share" data-label="Share">
        {pending ? wait : formatShare(share)}
        <span className="mini-bar" aria-hidden="true">
          <span style={{ width: `${share ?? 0}%` }} />
        </span>
      </td>
      <td className="cell-actions">
        <button className="icon-btn" onClick={() => onEdit(holding)} aria-label={`Edit ${coin.name}`} title="Edit">
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M4 16v-3l8.5-8.5 3 3L7 16Z" fill="none" strokeWidth="1.5" strokeLinejoin="round" />
          </svg>
        </button>
        <button className="icon-btn" onClick={() => onRemove(holding)} aria-label={`Remove ${coin.name}`} title="Remove">
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M4 6h12M8 6V4h4v2M5.5 6l.7 10h7.6l.7-10" fill="none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </td>
    </tr>
  );
}
