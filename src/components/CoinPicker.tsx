import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { searchCoins, smallImage, type Coin, type CoinMatch, type CoinRef } from '../api';

interface Props {
  id: string;
  /** The top 50, searched as you type without spending a request. */
  coins?: Coin[];
  value: CoinRef | null;
  onChange: (coin: CoinRef | null) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  errorId?: string;
}

type Remote = { query: string; state: 'busy' } | { query: string; state: 'done'; coins: CoinMatch[] } | { query: string; state: 'failed'; message: string };

const label = (c: CoinRef) => (c.symbol ? `${c.name} (${c.symbol.toUpperCase()})` : c.name);

export function CoinPicker({ id, coins, value, onChange, inputRef, errorId }: Props) {
  const listId = useId();
  const [text, setText] = useState(value ? label(value) : '');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<Remote | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const query = text.trim();
  const found = remote?.query === query ? remote : null;

  const options = useMemo<CoinMatch[]>(() => {
    if (found?.state === 'done') return found.coins.slice(0, 20);
    const q = query.toLowerCase();
    return (coins ?? [])
      .filter((c) => c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q))
      .slice(0, 6)
      .map((c) => ({ id: c.id, name: c.name, symbol: c.symbol, image: c.image, rank: c.market_cap_rank }));
  }, [coins, query, found]);

  const canSearch = !!query && found?.state !== 'done' && found?.state !== 'busy';
  const count = options.length + (canSearch ? 1 : 0);
  const shown = open && !value;

  const pick = ({ id: coinId, name, symbol, image }: CoinMatch) => {
    onChange({ id: coinId, name, symbol, image });
    setText(label({ id: coinId, name, symbol, image }));
    setOpen(false);
  };

  const searchAll = async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setRemote({ query, state: 'busy' });
    try {
      const matches = await searchCoins(query, controller.signal);
      if (controller.signal.aborted) return;
      setRemote({ query, state: 'done', coins: matches });
      setActive(0);
    } catch (error) {
      if (!controller.signal.aborted) setRemote({ query, state: 'failed', message: (error as Error).message });
    }
  };

  const choose = (index: number) => (index < options.length ? pick(options[index]) : void searchAll());

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!shown) setOpen(true);
      else if (count) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : count - 1)) % count);
    } else if (e.key === 'Enter' && shown) {
      e.preventDefault();
      if (active < count) choose(active);
    } else if (e.key === 'Escape' && shown) {
      e.preventDefault();
      setOpen(false);
    }
  };

  const optionProps = (index: number) => ({
    id: `${listId}-${index}`,
    role: 'option',
    'aria-selected': index === active,
    // Keep the focus in the input, so blur doesn't close the list before the click lands.
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
    onClick: () => choose(index),
    onMouseMove: () => setActive(index),
  });

  return (
    <div className="picker">
      <input
        id={id}
        ref={inputRef}
        role="combobox"
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown && active < count ? `${listId}-${active}` : undefined}
        aria-invalid={!!errorId}
        aria-describedby={errorId}
        autoComplete="off"
        spellCheck={false}
        placeholder="Bitcoin, ETH…"
        value={text}
        onChange={(e) => {
          request.current?.abort();
          setText(e.target.value);
          setRemote(null);
          setActive(0);
          setOpen(true);
          if (value) onChange(null);
        }}
        onFocus={(e) => value && e.target.select()}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      <div className="picker-list" hidden={!shown}>
        <ul id={listId} role="listbox" aria-label="Coins">
          {options.map((c, i) => (
            <li key={c.id} {...optionProps(i)}>
              <CoinIcon coin={c} size={20} />
              <span className="picker-name">{c.name}</span>
              <span className="coin-symbol">{c.symbol.toUpperCase()}</span>
              <span className="picker-rank muted num">{c.rank ? `#${c.rank}` : 'unranked'}</span>
            </li>
          ))}
          {canSearch && (
            <li {...optionProps(options.length)} className="picker-more">
              {found?.state === 'failed' ? 'Try the search again' : `Search all coins for “${query}”`}
            </li>
          )}
        </ul>
        <p className="picker-note muted" role="status">
          {found?.state === 'busy' && 'Searching…'}
          {found?.state === 'failed' && found.message}
          {found?.state === 'done' && !found.coins.length && `CoinGecko lists no coin matching “${query}”.`}
        </p>
      </div>
    </div>
  );
}

export function CoinIcon({ coin, size }: { coin: CoinRef; size: number }) {
  return coin.image ? (
    <img src={smallImage(coin.image)} alt="" width={size} height={size} />
  ) : (
    <span className="coin-blank" style={{ width: size, height: size }} aria-hidden="true">
      {(coin.symbol || coin.name).slice(0, 1).toUpperCase()}
    </span>
  );
}
