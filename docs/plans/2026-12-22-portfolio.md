# Personal portfolio

Goal: a visitor records what they hold and what they paid, and sees its current value, profit or
loss and each holding's share, without an account or a backend.

## Decisions

- **No exchange rates.** One `/simple/price` request returns every held coin priced in USD, EUR and
  CZK. Value and share use the displayed currency. Profit is counted in the currency that was paid,
  because the cost in any other currency would need the exchange rate of the purchase day. Totals
  are kept per purchase currency for the same reason.
- **Any coin.** The picker filters the top 50 already on the page; only an explicit "search all
  coins" spends a request. A holding stores the coin's name and symbol, so it does not depend on the
  top 50.
- **Unknown stays unknown.** A coin without a price is left out of the totals and the page says so.
  A price older than 10 minutes is marked with its time.
- **Saved data is the user's.** Entries that cannot be read are skipped, and the original text is
  copied to a backup key before anything is overwritten.
- **Ambiguous numbers are refused.** `0,5` and `1 234,50` work; `1,234` could be 1.234 or 1234, so
  the form asks.

## Acceptance criteria

- [x] Add, edit, remove (with undo) a holding; it survives a reload and follows other open tabs.
- [x] Value, profit and share are right for mixed purchase currencies, zero cost, tiny and huge amounts.
- [x] Missing and stale prices, a failed request, corrupted storage and full storage are all shown.
- [x] Works at 375 and 1440 px, in both themes, from the keyboard.
- [x] `npm test` covers the logic; pull requests run lint, typecheck, tests and build.
- [x] `deploy.yml` is unchanged.
