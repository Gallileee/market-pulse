# Market Pulse

[![status](https://img.shields.io/endpoint?url=https%3A%2F%2Fgallileee.github.io%2Fpulsewatch%2Fbadge%2Fmarket-pulse.json)](https://gallileee.github.io/pulsewatch/)

A live crypto market dashboard: the top 50 coins with prices, 1h / 24h / 7d moves and
7-day sparklines, a detailed price chart with volume, a comparison of coins on one scale, market-wide
stats, a personal watchlist and a portfolio that works out your profit from what you bought and sold.
Built with React, TypeScript and Vite on top of the free CoinGecko API, so it runs with no keys
and no backend.

**Live demo: https://gallileee.github.io/market-pulse/**. Its uptime is watched every 5 minutes by
[Pulsewatch](https://github.com/Gallileee/pulsewatch), on the
[status page](https://gallileee.github.io/pulsewatch/); the badge above follows it.

![The portfolio with example transactions: realised and unrealised profit, and the value over time with each purchase and sale marked](docs/portfolio.png)

## What's in it

- **Market overview tiles**: total market cap with its 24 h change, 24 h volume, BTC / ETH
  dominance as a stacked bar, and market breadth (how many of the top 50 are up vs. down).
- **Market table**: sortable by any column, searchable (press `/` to jump to search), with a
  starred watchlist kept in `localStorage`. Prices flash green or red when a refresh moves them.
- **Compare**: up to five of the top 50 coins on one chart, by their change over 7 days, a month, three months
  or a year. The legend follows the pointer or the arrow keys, and the lines differ in dash pattern and carry
  a name as well as a colour.
- **Coin detail**: an interactive area chart with volume bars (24H / 7D / 1M / 3M / 1Y), a
  crosshair legend showing the price and time under the cursor, the 24 h low–high range with
  the current price marked, and key stats (market cap, volume, all-time high, supply).
- **Portfolio** (`#portfolio`): record purchases and sales with their day and fee, and see what you hold,
  what it cost, its value and share, the profit or loss on it, and what each sale made. Any coin CoinGecko
  lists works, not just the top 50. Everything can be edited and removed (with undo), and stays in your
  browser's `localStorage`.
- **Value over time**: what the portfolio was worth on each day of 1 month, 3 months or a year, with the
  purchases and sales marked. Money put in or taken out is kept apart from the profit or loss.
- **Export and import**: the transactions as a readable JSON file ([format](docs/portfolio-file.md)), for a
  backup or another browser. Files of the first version still work. Before an import changes anything, a
  dialog shows what adding or replacing would do to each entry and names the ones it can't read. It can be undone.
- **USD / EUR / CZK** switch, **light and dark theme** (follows the system, remembers your choice,
  no flash on load), and a layout that works from a phone up to a wide monitor.
- **Live data** refreshed every minute while the tab is visible, with an "updated Xs ago"
  indicator, a manual refresh button, skeleton loading states, and a readable error with a retry
  when a request fails. The last good data stays on screen with the age it really has.

![Bitcoin, Ethereum and Solana compared by their change over a year](docs/compare.png)

## Running it

```bash
npm install
npm run dev
```

Then open the URL Vite prints (http://localhost:5173 by default). `npm run build` type-checks and
produces a static build in `dist/`, with paths set for GitHub Pages (`base` in `vite.config.ts`).

```bash
npm test           # unit tests (Vitest)
npm run lint
npm run typecheck
npm run test:e2e   # browser tests (Playwright)
```

The browser tests build the site, serve it on port 5231 (or `E2E_PORT`) and walk through both views at desktop and
phone size. CoinGecko is replaced by a stand-in (`e2e/fixtures.ts`), so they need no network and can
make it fail or run out of requests on purpose. Locally they use the installed Microsoft Edge; with
`CI=1` they use Playwright's Chromium (`npx playwright install chromium`).

Pull requests run all of these and the build in `.github/workflows/ci.yml`.

## How it's put together

| File | Role |
|---|---|
| `src/api.ts` | Typed CoinGecko client with a small in-memory cache, so switching coins, ranges and currencies doesn't burn the free rate limit. Every answer carries the time it arrived, and the error if it stands in for a failed request. |
| `src/hooks.ts` | `useAsync` (loading / error / auto-refresh, drops stale data when the currency changes), `useLocalStorage`, `useTheme`, `useFlash`. |
| `src/ledger.ts` | From purchases and sales to positions: average cost, fees, realised profit, and what was held on each day. |
| `src/portfolio.ts` | Reading typed numbers, valuing positions at current prices, loading and saving the transactions. |
| `src/history.ts` | Loads the coins' daily prices within the rate limit and keeps them for the day, for the portfolio and the comparison; works out the value over time. |
| `src/compare.ts` | Puts several coins on one scale, the change in percent, from the week's hourly prices or from daily ones. |
| `src/portfolioFile.ts` | The export format: writing it, checking a file that may be anything, and planning a merge or replacement. |
| `src/format.ts` | Currency, percentage and compact-number formatting; sub-dollar coins get significant digits instead of `0.00`. |
| `src/components/PriceChart.tsx` | The chart of both views, built on TradingView's [Lightweight Charts](https://github.com/tradingview/lightweight-charts); colours come from the CSS theme tokens. `LazyPriceChart.tsx` loads it, with the library, after the first paint. |
| `src/components/Sparkline.tsx` | A dependency-free SVG sparkline for the table. |
| `src/components/MarketTable.tsx`, `CoinDetail.tsx`, `StatTiles.tsx`, `Compare.tsx` | The parts of the markets view. |
| `src/components/Portfolio.tsx`, `TradeForm.tsx`, `TradeList.tsx`, `CoinPicker.tsx`, `ImportDialog.tsx`, `ValueChart.tsx` | The portfolio view, its form, the list of transactions, the coin search (a keyboard-operable combobox), the preview of an import, and the value over time. |

Some details worth pointing out:

- The theme is a set of CSS custom properties. The chart reads the same tokens, so it switches
  theme together with the rest of the page.
- Accessibility: sort state is announced with `aria-sort`, the watchlist stars are toggle buttons
  with `aria-pressed`, the charts have text alternatives, and everything works from the keyboard.
- Animations respect `prefers-reduced-motion`.

## How the comparison counts

- **The week is free.** It uses the hourly prices the table already has. A longer period is loaded when you
  choose it, with one request per coin for the whole year, so changing between the longer ones costs nothing.
- **US dollars throughout**, so switching the currency neither changes nor reloads the lines.
- **Days are midnights in UTC.** The lines of the longer periods end with the last midnight, not with the current price.
- **Young coins and gaps.** A coin whose prices begin later than the others' starts at 0% on its own first day; it
  gets an asterisk and a note with that day. Days without a price are a gap in the line.
- **Waiting for the API.** The loading counts every request of the page, refused ones too, because they use up the limit as well. Opening it takes three of about five a
  minute, so the third coin can take one to three minutes to appear; the others are drawn meanwhile. A coin that fails is named, with a button to try again.

## How the portfolio counts

- **Average cost.** The cost of a purchase includes its fee. A sale takes out the same share of the cost as
  of the coins, and what it brought in, less the fee and that cost, is the realised profit. Example: 1 BTC for
  $60,000 and a $100 fee costs $60,100. Selling 0.4 for $36,000 with a $40 fee makes
  36,000 − 40 − 24,040 = $11,920.
- **Days, not times.** Within one day, purchases count before sales. A purchase without a day counts as the oldest.
- **You can't sell what you didn't have.** The form refuses a sale of more than was held on its day, and a
  change that would leave a later sale short. If a purchase is removed afterwards, or a file has such a sale,
  the sale stays in the list, marked, and doesn't count.
- **Exact sums.** Amounts and money are added up as whole numbers of tiny units (`BigInt`), so after buying
  0.1 and 0.2 and selling 0.3 nothing is left.
- **No exchange rates.** CoinGecko prices every held coin in USD, EUR and CZK in one request. Value
  and share use the currency chosen at the top. Profit or loss stays in the currency you paid in,
  with a separate total for each, because converting the cost would need the rate of the purchase day.
  For the same reason a sale is set against purchases in its own currency only.
- **Missing and old prices are shown as such.** A coin without a price is left out of the value and
  profit, and the page says so. A price older than 10 minutes carries its time or date: CoinGecko
  still returns months-old prices for some coins that have stopped trading.
- **Numbers** can be typed as `0.5`, `0,5`, `1 234,50` or `1,234.50`. `1,234` is refused with a
  question, since it can mean 1.234 or 1234.
- **Data from the first version** is taken over: each holding becomes a purchase without a day, which you can
  fill in. The original stays under `mp:portfolio`; the new data is under `mp:portfolio:v2`.
- **A tab still running the first version** keeps saving to the old place. When it does so while this version is
  open, the page offers to add its new purchases. The offer stays, also after a reload, until you accept or refuse
  it; the answers are kept under `mp:portfolio:old-tab`. What such a tab saved before it was first noticed is not offered.
- **Damaged saved data** doesn't break the page: readable transactions are kept and the original text is
  copied to `mp:portfolio:unreadable`.

### The value over time

- **What was held on each day.** Each point is the amount held at 00:00 UTC times the price at that moment;
  the last one is now. A purchase therefore shows from the midnight after it. Purchases without a day count as
  held all along, and the page says how many there are.
- **Profit apart from deposits.** With purchases or sales along the line, the page gives the change in value
  less the money put in (fees included), as a sum. It gives none if one of them was in another currency. Without
  any, it gives the change in percent.
- **Few requests.** One request per coin and currency covers a year, so changing the period costs
  nothing. The answer is kept until midnight UTC, in the tab's `sessionStorage`. Coins load one after
  another, the most valuable first and sold ones last, at most three a minute, because the free API allows only about
  five in all. So four to six coins take a minute, and after ten the page waits for a click.
- **Partial data is named.** A coin whose history failed to load or doesn't exist is listed as left
  out. At a rate limit the loading rests once, then stops and keeps what has arrived.
- **Young coins.** A coin held before its prices begin is marked where it joins the line, and no
  change in percent is shown, because the step isn't a gain. If a coin's prices end early, the last one
  is carried on and the page says since when.

Limits: up to 500 transactions and 100 coins, in one browser, with no sync, so clearing the site's data
deletes them unless you exported them. An import can be undone until you close the notice, change a
transaction, or close or reload the page. Average cost is the only method (no FIFO), and moving coins
between currencies, swaps and tax are not covered. Prices go back a year.
A tab still open with the version from before transactions keeps saving to the old place. When it saves something
while this version is open too, the portfolio says so and offers to take over the purchases it added; what it saved
while this version was closed is not noticed.

## Data

Market data comes from the public [CoinGecko API](https://www.coingecko.com/en/api). Without a key it
is tight: measured on 22 December 2026, it answered five requests and then refused more for a minute.
So answers are cached, each view asks only for what it shows, and the past prices of a portfolio are
spread out. Clicking through many coins quickly can still hit the limit. If the API does answer "too
many requests", the client backs off and retries, and then keeps showing
the last good data, with its age and the reason, instead of an empty screen.

Every push to `main` is built and published to GitHub Pages by `.github/workflows/deploy.yml`.
This is a demo project, not financial advice. The portfolio only adds up what you typed in.
