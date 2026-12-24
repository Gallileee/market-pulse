import { useMemo, useRef, useState, type FormEvent } from 'react';
import { CURRENCIES, type Coin, type CoinRef, type Currency } from '../api';
import { formatAmount, showDate } from '../format';
import { brokenBy, isDate, localDate, putTrade, sellable, type Side, type Trade } from '../ledger';
import { newId, overLimit, parseAmount, toInputValue } from '../portfolio';
import { CoinPicker } from './CoinPicker';

/** What the form opens with: a transaction to change, a coin to sell, or nothing. */
export type FormStart = { editing: Trade } | { selling: { coin: CoinRef; currency: Currency } } | null;

interface Props {
  coins?: Coin[];
  /** The currency a new purchase starts with. */
  currency: Currency;
  start: FormStart;
  trades: Trade[];
  now: number;
  onSave: (trade: Trade) => void;
  onCancel: () => void;
}

type Field = 'coin' | 'date' | 'amount' | 'total' | 'fee';
type Errors = Partial<Record<Field, string>>;
const FIELDS: Field[] = ['coin', 'date', 'amount', 'total', 'fee'];

/** Mounted afresh (by key) for every transaction, so its fields begin from `start`. */
export function TradeForm({ coins, currency, start, trades, now, onSave, onCancel }: Props) {
  const editing = start && 'editing' in start ? start.editing : null;
  const selling = start && 'selling' in start ? start.selling : null;
  const today = localDate(now);
  // One id from opening to saving, so pressing Enter twice cannot add it twice.
  const [id] = useState(() => editing?.id ?? newId());
  const [side, setSide] = useState<Side>(editing?.side ?? (selling ? 'sell' : 'buy'));
  const [coin, setCoin] = useState<CoinRef | null>(editing?.coin ?? selling?.coin ?? null);
  const [date, setDate] = useState(editing ? (editing.date ?? '') : today);
  const [amount, setAmount] = useState(editing ? toInputValue(editing.amount) : '');
  const [total, setTotal] = useState(editing ? toInputValue(editing.total) : '');
  const [fee, setFee] = useState(editing?.fee ? toInputValue(editing.fee) : '');
  // Follows the page's currency until the user picks another one.
  const [ownCurrency, setOwnCurrency] = useState<Currency | null>(editing?.currency ?? selling?.currency ?? null);
  const paidIn = ownCurrency ?? currency;
  const [errors, setErrors] = useState<Errors>({});
  const form = useRef<HTMLFormElement>(null);
  const coinInput = useRef<HTMLInputElement>(null);
  const sale = side === 'sell';

  const others = useMemo(() => trades.filter((t) => t.id !== id), [trades, id]);
  const most = useMemo(
    () => (sale && coin && isDate(date) ? sellable(others, coin.id, paidIn, date) : null),
    [others, sale, coin, paidIn, date],
  );
  const symbol = coin?.symbol.toUpperCase() || coin?.name;

  const inputOf = (field: Field) => form.current?.querySelector<HTMLInputElement>(`#trade-${field}`);

  const check = (): Errors | Trade => {
    const a = parseAmount(amount);
    const t = parseAmount(total);
    const f = fee.trim() ? parseAmount(fee) : { value: 0 };
    const next: Errors = {};
    if (!coin) next.coin = 'Pick a coin from the list.';
    // A half-typed date is an empty value to the browser, which must not pass as "not known".
    if (inputOf('date')?.validity.badInput) next.date = 'Finish the date or clear it.';
    else if (!date) {
      if (sale) next.date = 'Enter the day you sold.';
    } else if (!isDate(date)) next.date = 'Enter a day from 2009 on.';
    else if (date > today) next.date = 'That day has not come yet.';
    if ('error' in a) next.amount = a.error;
    else if (a.value === 0) next.amount = 'Enter more than zero.';
    if ('error' in t) next.total = t.error;
    if ('error' in f) next.fee = f.error;
    if (Object.keys(next).length || !coin || 'error' in a || 'error' in t || 'error' in f) return next;

    const trade: Trade = { id, side, coin, amount: a.value, total: t.value, fee: f.value, currency: paidIn, date: date || null };
    const over = overLimit(putTrade(trades, trade));
    // An old portfolio over the limit can still be corrected.
    if (over && !editing) return { coin: over };
    const [broken] = brokenBy(trades, trade);
    if (!broken) return trade;
    if (sale) {
      return {
        amount: most
          ? `More than you can sell on that day. The most is ${toInputValue(most)} ${symbol}.`
          : `You had no ${coin.name} bought in ${paidIn.toUpperCase()} left to sell on that day.`,
      };
    }
    return {
      amount: `Your sale of ${formatAmount(broken.amount)} ${broken.coin.symbol.toUpperCase()} on ${showDate(broken.date!)} needs this purchase as it was. Change the sale first.`,
    };
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const result = check();
    if ('id' in result) return onSave(result);
    setErrors(result);
    const wrong = FIELDS.find((f) => result[f]);
    if (wrong) inputOf(wrong)?.focus();
  };

  const describe = (field: Field, hint?: string) => ({
    'aria-invalid': !!errors[field],
    'aria-describedby': errors[field] ? `trade-${field}-error` : hint,
  });

  return (
    <form ref={form} className="card trade-form" onSubmit={submit} noValidate aria-labelledby="trade-form-title">
      <h2 id="trade-form-title">
        {editing
          ? `Edit ${editing.side === 'buy' ? 'purchase' : 'sale'} of ${editing.coin.name}`
          : sale
            ? 'Add a sale'
            : 'Add a purchase'}
      </h2>

      <div className="segmented wide" role="radiogroup" aria-label="Kind of transaction">
        {(['buy', 'sell'] as const).map((s) => (
          <button key={s} type="button" role="radio" aria-checked={side === s} onClick={() => setSide(s)}>
            {s === 'buy' ? 'Bought' : 'Sold'}
          </button>
        ))}
      </div>

      <div className="field">
        <label htmlFor="trade-coin">Coin</label>
        <CoinPicker
          id="trade-coin"
          coins={coins}
          value={coin}
          onChange={setCoin}
          inputRef={coinInput}
          errorId={errors.coin && 'trade-coin-error'}
        />
        <FieldError field="coin" text={errors.coin} />
      </div>

      <div className="field">
        <label htmlFor="trade-date">Day</label>
        <input
          id="trade-date"
          type="date"
          min="2009-01-01"
          max={today}
          value={date}
          onChange={(e) => setDate(e.target.value)}
          {...describe('date', sale ? undefined : 'trade-date-hint')}
        />
        {errors.date ? (
          <FieldError field="date" text={errors.date} />
        ) : (
          !sale && (
            <p id="trade-date-hint" className="field-hint">
              Leave it empty if you don&rsquo;t know. It then counts as your oldest purchase.
            </p>
          )
        )}
      </div>

      <div className="field">
        <label htmlFor="trade-amount">{sale ? 'Amount you sold' : 'Amount you bought'}</label>
        <input
          id="trade-amount"
          autoFocus={!!start}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.25"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          {...describe('amount', most == null ? undefined : 'trade-amount-hint')}
        />
        <FieldError field="amount" text={errors.amount} />
        {most != null && (most > 0 || !errors.amount) && (
          <p id="trade-amount-hint" className="field-hint">
            {most > 0 ? (
              <>
                You can sell up to {formatAmount(most)} {symbol}.{' '}
                <button type="button" className="link-btn" onClick={() => setAmount(toInputValue(most))}>
                  Use all
                </button>
              </>
            ) : (
              `You had no ${coin!.name} bought in ${paidIn.toUpperCase()} on that day.`
            )}
          </p>
        )}
      </div>

      <div className="field">
        <label htmlFor="trade-total">{sale ? 'Total you got' : 'Total you paid'}</label>
        <div className="field-row">
          <input
            id="trade-total"
            inputMode="decimal"
            autoComplete="off"
            placeholder="1500"
            value={total}
            onChange={(e) => setTotal(e.target.value)}
            {...describe('total', 'trade-total-hint')}
          />
          <select value={paidIn} onChange={(e) => setOwnCurrency(e.target.value as Currency)} aria-label="Currency">
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c.toUpperCase()}
              </option>
            ))}
          </select>
        </div>
        {errors.total ? (
          <FieldError field="total" text={errors.total} />
        ) : (
          <p id="trade-total-hint" className="field-hint">
            {sale ? 'For the whole amount, before the fee.' : 'For the whole amount, without the fee. Enter 0 if it was free.'}
          </p>
        )}
      </div>

      <div className="field">
        <label htmlFor="trade-fee">Fee (optional)</label>
        <input
          id="trade-fee"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={fee}
          onChange={(e) => setFee(e.target.value)}
          {...describe('fee')}
        />
        <FieldError field="fee" text={errors.fee} />
      </div>

      <div className="form-actions">
        <button className="btn primary">{editing ? 'Save changes' : sale ? 'Add sale' : 'Add purchase'}</button>
        {start && (
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

function FieldError({ field, text }: { field: Field; text?: string }) {
  return text ? (
    <p id={`trade-${field}-error`} className="field-error">
      {text}
    </p>
  ) : null;
}
