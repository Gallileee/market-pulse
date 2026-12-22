import { useRef, useState, type FormEvent } from 'react';
import { CURRENCIES, type Coin, type CoinRef, type Currency } from '../api';
import { newId, parseAmount, toInputValue, type Holding } from '../portfolio';
import { CoinPicker } from './CoinPicker';

interface Props {
  coins?: Coin[];
  /** The currency a new purchase starts with. */
  currency: Currency;
  editing: Holding | null;
  full: boolean;
  onSave: (holding: Holding) => void;
  onCancel: () => void;
}

type Errors = { coin?: string; amount?: string; paid?: string };

/** Mounted afresh (by key) for every holding, so its fields start from `editing`. */
export function HoldingForm({ coins, currency, editing, full, onSave, onCancel }: Props) {
  const [coin, setCoin] = useState<CoinRef | null>(editing?.coin ?? null);
  const [amount, setAmount] = useState(editing ? toInputValue(editing.amount) : '');
  const [paid, setPaid] = useState(editing ? toInputValue(editing.paid) : '');
  // Follows the page's currency until the user picks another one.
  const [ownCurrency, setOwnCurrency] = useState<Currency | null>(editing?.currency ?? null);
  const paidIn = ownCurrency ?? currency;
  const [errors, setErrors] = useState<Errors>({});
  const coinInput = useRef<HTMLInputElement>(null);
  const amountInput = useRef<HTMLInputElement>(null);
  const paidInput = useRef<HTMLInputElement>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const a = parseAmount(amount);
    const p = parseAmount(paid);
    const next: Errors = {};
    if (!coin) next.coin = 'Pick a coin from the list.';
    if ('error' in a) next.amount = a.error;
    else if (a.value === 0) next.amount = 'Enter more than zero.';
    if ('error' in p) next.paid = p.error;
    setErrors(next);
    if (next.coin) return coinInput.current?.focus();
    if (next.amount) return amountInput.current?.focus();
    if (next.paid) return paidInput.current?.focus();
    if (coin && 'value' in a && 'value' in p) {
      onSave({ id: editing?.id ?? newId(), coin, amount: a.value, paid: p.value, currency: paidIn });
    }
  };

  const blocked = full && !editing;

  return (
    <form className="card holding-form" onSubmit={submit} noValidate aria-labelledby="holding-form-title">
      <h2 id="holding-form-title">{editing ? `Edit ${editing.coin.name}` : 'Add a holding'}</h2>

      <div className="field">
        <label htmlFor="holding-coin">Coin</label>
        <CoinPicker
          id="holding-coin"
          coins={coins}
          value={coin}
          onChange={setCoin}
          inputRef={coinInput}
          errorId={errors.coin && 'holding-coin-error'}
        />
        <FieldError id="holding-coin-error" text={errors.coin} />
      </div>

      <div className="field">
        <label htmlFor="holding-amount">Amount you hold</label>
        <input
          id="holding-amount"
          ref={amountInput}
          autoFocus={!!editing}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.25"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-invalid={!!errors.amount}
          aria-describedby={errors.amount && 'holding-amount-error'}
        />
        <FieldError id="holding-amount-error" text={errors.amount} />
      </div>

      <div className="field">
        <label htmlFor="holding-paid">Total you paid</label>
        <div className="field-row">
          <input
            id="holding-paid"
            ref={paidInput}
            inputMode="decimal"
            autoComplete="off"
            placeholder="1500"
            value={paid}
            onChange={(e) => setPaid(e.target.value)}
            aria-invalid={!!errors.paid}
            aria-describedby={errors.paid ? 'holding-paid-error' : 'holding-paid-hint'}
          />
          <select value={paidIn} onChange={(e) => setOwnCurrency(e.target.value as Currency)} aria-label="Currency you paid in">
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c.toUpperCase()}
              </option>
            ))}
          </select>
        </div>
        {errors.paid ? (
          <FieldError id="holding-paid-error" text={errors.paid} />
        ) : (
          <p id="holding-paid-hint" className="field-hint">For the whole amount, not per coin. Enter 0 if it was free.</p>
        )}
      </div>

      <div className="form-actions">
        <button className="btn primary" disabled={blocked}>
          {editing ? 'Save changes' : 'Add holding'}
        </button>
        {editing && (
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
      {blocked && <p className="field-hint">The portfolio is full. Remove a holding to add another.</p>}
    </form>
  );
}

function FieldError({ id, text }: { id: string; text?: string }) {
  return text ? (
    <p id={id} className="field-error">
      {text}
    </p>
  ) : null;
}
