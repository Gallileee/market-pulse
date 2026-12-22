# Market Pulse

[![status](https://img.shields.io/endpoint?url=https%3A%2F%2Fgallileee.github.io%2Fpulsewatch%2Fbadge%2Fmarket-pulse.json)](https://gallileee.github.io/pulsewatch/)

A live crypto market dashboard: the top 50 coins with prices, 1h / 24h / 7d moves and
7-day sparklines, a detailed price chart with volume, market-wide stats, a personal watchlist and a
portfolio that shows what your coins are worth now against what you paid.
Built with React, TypeScript and Vite on top of the free CoinGecko API, so it runs with no keys
and no backend.

**Live demo: https://gallileee.github.io/market-pulse/**. Its uptime is watched every 5 minutes by
[Pulsewatch](https://github.com/Gallileee/pulsewatch), on the
[status page](https://gallileee.github.io/pulsewatch/); the badge above follows it.

![The portfolio with example holdings: value, profit or loss and share of each coin](docs/portfolio.png)

## What's in it

- **Market overview tiles**: total market cap with its 24 h change, 24 h volume, BTC / ETH
  dominance as a stacked bar, and market breadth (how many of the top 50 are up vs. down).
- **Market table**: sortable by any column, searchable (press `/` to jump to search), with a
  starred watchlist kept in `localStorage`. Prices flash green or red when a refresh moves them.
- **Coin detail**: an interactive area chart with volume bars (24H / 7D / 1M / 3M / 1Y), a
  crosshair legend showing the price and time under the cursor, the 24 h low–high range with
  the current price marked, and key stats (market cap, volume, all-time high, supply).
- **Portfolio** (`#portfolio`): enter how much of a coin you hold and what you paid in total, and
  see its current value, profit or loss and share. Any coin CoinGecko lists works, not just the
  top 50. Holdings can be edited and removed (with undo), and stay in your browser's `localStorage`.
- **Today's holdings at past prices**: a chart of what the amounts you hold now would have been worth
  over 1 month, 3 months or a year, in the currency chosen at the top.
- **Export and import**: the portfolio as a readable JSON file ([format](docs/portfolio-file.md)), for a
  backup or another browser. Before an import changes anything, a dialog shows what adding or
  replacing would do to each entry and names the ones it can't read. It can be undone.
- **USD / EUR / CZK** switch, **light and dark theme** (follows the system, remembers your choice,
  no flash on load), and a layout that works from a phone up to a wide monitor.
- **Live data** refreshed every minute while the tab is visible, with an "updated Xs ago"
  indicator, a manual refresh button, skeleton loading states, and a readable error with a retry
  when a request fails. The last good data stays on screen with the age it really has.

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

The browser tests build the site, serve it on port 5231 and walk through both views at desktop and
phone size. CoinGecko is replaced by a stand-in (`e2e/fixtures.ts`), so they need no network and can
make it fail or run out of requests on purpose. Locally they use the installed Microsoft Edge; with
`CI=1` they use Playwright's Chromium (`npx playwright install chromium`).

Pull requests run all of these and the build in `.github/workflows/ci.yml`.

## How it's put together

| File | Role |
|---|---|
| `src/api.ts` | Typed CoinGecko client with a small in-memory cache, so switching coins, ranges and currencies doesn't burn the free rate limit. Every answer carries the time it arrived, and the error if it stands in for a failed request. |
| `src/hooks.ts` | `useAsync` (loading / error / auto-refresh, drops stale data when the currency changes), `useLocalStorage`, `useTheme`, `useFlash`. |
| `src/portfolio.ts` | The portfolio's logic without React: reading typed numbers, valuing holdings, loading and saving them. |
| `src/history.ts` | Loads the held coins' daily prices within the rate limit, keeps them for the day, and adds them up. |
| `src/portfolioFile.ts` | The export format: writing it, checking a file that may be anything, and planning a merge or replacement. |
| `src/format.ts` | Currency, percentage and compact-number formatting; sub-dollar coins get significant digits instead of `0.00`. |
| `src/components/PriceChart.tsx` | The chart of both views, built on TradingView's [Lightweight Charts](https://github.com/tradingview/lightweight-charts); colours come from the CSS theme tokens. |
| `src/components/Sparkline.tsx` | A dependency-free SVG sparkline for the table. |
| `src/components/MarketTable.tsx`, `CoinDetail.tsx`, `StatTiles.tsx` | The three main parts of the markets view. |
| `src/components/Portfolio.tsx`, `HoldingForm.tsx`, `CoinPicker.tsx`, `ImportDialog.tsx`, `ValueChart.tsx` | The portfolio view, its form, the coin search (a keyboard-operable combobox), the preview of an import, and the value over time. |

Some details worth pointing out:

- The theme is a set of CSS custom properties. The chart reads the same tokens, so it switches
  theme together with the rest of the page.
- Accessibility: sort state is announced with `aria-sort`, the watchlist stars are toggle buttons
  with `aria-pressed`, the charts have text alternatives, and everything works from the keyboard.
- Animations respect `prefers-reduced-motion`.

## How the portfolio counts

- **No exchange rates.** CoinGecko prices every held coin in USD, EUR and CZK in one request. Value
  and share use the currency chosen at the top. Profit or loss stays in the currency you paid in,
  with a separate total for each, because converting the cost would need the rate of the purchase day.
- **Missing and old prices are shown as such.** A coin without a price is left out of the value and
  profit, and the page says so. A price older than 10 minutes carries its time or date: CoinGecko
  still returns months-old prices for some coins that have stopped trading.
- **Numbers** can be typed as `0.5`, `0,5`, `1 234,50` or `1,234.50`. `1,234` is refused with a
  question, since it can mean 1.234 or 1234.
- **Damaged saved data** doesn't break the page: readable holdings are kept and the original text is
  copied to `mp:portfolio:unreadable`.

### The chart of past value

- **It is not the history of your portfolio.** It multiplies the amounts you hold today by each day's
  price at 00:00 UTC. The app doesn't know when you bought or sold, and the chart says so.
- **Few requests.** One request per coin and currency covers a year, so changing the period costs
  nothing. The answer is kept until midnight UTC, in the tab's `sessionStorage`. Coins load one after
  another, the most valuable first, at most three a minute, because the free API allows only about
  five in all. So four to six coins take a minute, and after ten the page waits for a click.
- **Partial data is named.** A coin whose history failed to load or doesn't exist is listed as left
  out. At a rate limit the loading rests once, then stops and keeps what has arrived.
- **Young coins.** A coin whose prices begin inside the period is marked where it joins the line, and no
  change in percent is shown, because the step isn't a gain. If a coin's prices end early, the last one
  is carried on and the page says since when.

Limits: up to 100 holdings, in one browser, with no sync, so clearing the site's data deletes them
unless you exported them. An import can be undone until you close the notice, change a holding,
or close or reload the page. Every purchase is its own row; sales, fees and tax are not tracked.

Next: dated purchases and sales, which would allow a chart of what the portfolio was really worth.

## Data

Market data comes from the public [CoinGecko API](https://www.coingecko.com/en/api). Without a key it
is tight: measured on 22 December 2026, it answered five requests and then refused more for a minute.
So answers are cached, each view asks only for what it shows, and the past prices of a portfolio are
spread out. Clicking through many coins quickly can still hit the limit. If the API does answer "too
many requests", the client backs off and retries, and then keeps showing
the last good data, with its age and the reason, instead of an empty screen.

Every push to `main` is built and published to GitHub Pages by `.github/workflows/deploy.yml`.
This is a demo project, not financial advice. The portfolio only adds up what you typed in.
