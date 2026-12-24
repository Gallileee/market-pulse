import { useEffect, useMemo, useRef, useState } from 'react';
import { formatAmount, showDate, type Formatters } from '../format';
import type { Currency } from '../api';
import type { Trade } from '../ledger';
import { planImport, type Effect, type ImportPlan, type Mode, type PortfolioFile } from '../portfolioFile';

const EFFECTS: Record<Effect, string> = { added: 'Added', same: 'Already here', kept: 'Differs, yours stays' };
const SHOWN_PROBLEMS = 5;

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

interface Props {
  name: string;
  file: PortfolioFile;
  current: Trade[];
  formatters: Record<Currency, Formatters>;
  onImport: (plan: ImportPlan, mode: Mode) => void;
  onClose: () => void;
}

/** Says what importing the file would do; nothing changes until it is confirmed. */
export function ImportDialog({ name, file, current, formatters, onImport, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<Mode>('merge');
  const plans = useMemo(
    () => ({
      merge: planImport(current, file.trades, 'merge'),
      replace: planImport(current, file.trades, 'replace'),
    }),
    [current, file],
  );
  const plan = plans[mode];
  const { merge, replace } = plans;
  const blocked = plan.over != null || (mode === 'merge' && !plan.added);

  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal();
  }, []);

  // Closed before it is removed: until then the rest of the page cannot take the focus.
  const close = () => {
    dialog.current!.close();
    onClose();
  };

  const already = file.trades.length - merge.added;
  const total = count(file.trades.length, 'transaction');

  return (
    <dialog
      ref={dialog}
      className="card dialog"
      aria-labelledby="import-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (blocked) return;
          dialog.current!.close();
          onImport(plan, mode);
        }}
      >
        <h2 id="import-title">Import {total}</h2>
        <p className="muted dialog-file">
          From {name}
          {file.exportedAt && `, saved ${file.exportedAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`}
        </p>

        {file.skipped.length > 0 && (
          <div className="dialog-problems">
            <p>{count(file.skipped.length, 'entry', 'entries')} cannot be read and will be left out:</p>
            <ul>
              {file.skipped.slice(0, SHOWN_PROBLEMS).map((s) => (
                <li key={s.entry}>
                  Entry {s.entry} {s.reason}.
                </li>
              ))}
              {file.skipped.length > SHOWN_PROBLEMS && <li>And {file.skipped.length - SHOWN_PROBLEMS} more.</li>}
            </ul>
          </div>
        )}

        {current.length > 0 && (
          <fieldset className="choices">
            <legend className="sr-only">How to import</legend>
            <label>
              <input type="radio" name="mode" checked={mode === 'merge'} onChange={() => setMode('merge')} />
              <span>
                <strong>Add to my portfolio</strong>
                <span className="muted">
                  {merge.added ? `Adds ${merge.added}` : 'Adds nothing'}
                  {already > 0 && `; ${already} already here ${already === 1 ? 'stays' : 'stay'} as ${already === 1 ? 'it is' : 'they are'}`}.
                </span>
              </span>
            </label>
            <label>
              <input type="radio" name="mode" checked={mode === 'replace'} onChange={() => setMode('replace')} />
              <span>
                <strong>Replace my portfolio</strong>
                <span className="muted">
                  Removes your {count(current.length, 'transaction')} and puts {file.trades.length} from the file in
                  their place.
                  {replace.lost > 0 && ` ${replace.lost} of yours ${replace.lost === 1 ? 'is' : 'are'} not in the file or ${replace.lost === 1 ? 'has' : 'have'} other numbers there.`}
                </span>
              </span>
            </label>
          </fieldset>
        )}

        <div className="dialog-list" role="region" aria-label="Transactions in the file" tabIndex={0}>
          <ul>
            {plan.entries.map(({ trade: t, effect }) => (
              <li key={t.id} className={effect === 'added' ? undefined : 'muted'}>
                <span className="dialog-coin">{t.coin.name}</span>
                <span className="num">
                  {t.side === 'buy' ? 'Bought' : 'Sold'} {formatAmount(t.amount)} {t.coin.symbol.toUpperCase()} for {formatters[t.currency].money(t.total)}
                </span>
                <span className="dialog-effect">
                  {t.date ? showDate(t.date) : 'No date'}
                  {t.fee > 0 && `, fee ${formatters[t.currency].money(t.fee)}`}
                  {mode === 'merge' && current.length > 0 && `. ${EFFECTS[effect]}`}
                </span>
              </li>
            ))}
          </ul>
        </div>

        {plan.short > 0 && !blocked && (
          <p className="dialog-problems">
            {count(plan.short, 'sale')} would not be counted, because less than that was held on the day. You can correct{' '}
            {plan.short === 1 ? 'it' : 'them'} afterwards.
          </p>
        )}
        {plan.over && (
          <p className="field-error" role="alert">
            {plan.over}
          </p>
        )}
        <div className="form-actions">
          <button className="btn primary" disabled={blocked}>
            {mode === 'replace'
              ? `Replace with ${total}`
              : plan.added
                ? `Add ${count(plan.added, 'transaction')}`
                : 'Nothing to add'}
          </button>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
