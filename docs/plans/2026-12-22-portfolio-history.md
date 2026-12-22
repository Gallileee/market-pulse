# Browser tests, a portfolio file, and value over time

Three changes, one commit each.

## 1. Browser tests, and an honest "Updated" label

A failed refresh falls back to the last good response, but the page stamped that response with the
time of the failure and showed no error. The client now returns the time the data really arrived and
the error next to it.

- [x] A failed refresh keeps the old data, shows its true age and says what went wrong.
- [x] Playwright covers the main flows of both views against a stubbed API; no test reaches the network.
- [x] Pull requests run them in Chromium; locally they use the installed Edge.

## 2. Export and import as a file

- [x] Versioned JSON, documented in `docs/portfolio-file.md`.
- [x] Nothing changes before a preview says what merge or replace would do, entry by entry.
- [x] A wrong, huge, newer or hand-edited file gets a reason, not a crash; readable entries can still be imported.
- [x] Undo brings back the exact previous list, and is not offered once something else has changed.

## 3. Value over time

- [ ] Today's amounts at past prices, in the displayed currency, and the page says exactly that.
- [ ] One request per coin and currency serves every range, is kept for the day, and requests run one
      after another within a budget.
- [ ] Coins without prices, with a failed request, or younger than the range are named; a change in
      percent is shown only when every coin has prices from the start.

Out of scope: a purchase history, exchange-rate conversion, sync between devices.
