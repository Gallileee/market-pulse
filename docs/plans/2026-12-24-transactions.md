# Dated purchases and sales, and comparing coins

## Problem

The portfolio stored one undated purchase per row. It could not record a sale, so the chart of past value
could only show today's amounts at old prices.

## Decisions

- **The list of transactions is the only thing stored.** Positions, profit and the chart are worked out from it
  (`src/ledger.ts`).
- **Average cost.** A sale takes out its share of what the coins held at that moment cost. It is one rule for
  dated and undated purchases. FIFO would need the date of every purchase.
- **One position per coin and currency.** There are no exchange rates, so a sale is set against purchases in the
  same currency.
- **Dates are days.** On one day purchases count before sales. An undated purchase counts as the oldest.
- **Exact decimals.** Amounts and costs are added up as integers (BigInt), so 0.1 + 0.2 − 0.3 is nothing.
- **A sale of more than was held** is refused by the form. If one gets in anyway (a removed purchase, an
  edited file), it is left out of the figures and marked.
- **New storage key.** `mp:portfolio:v2`; the old `mp:portfolio` is read when the new one is missing, and never
  written. A tab still running the old version therefore cannot overwrite the new data.

## Acceptance criteria

1. An old portfolio opens with the same amounts, costs and profit; its purchases have no date and can get one.
2. Partial sales, fees, same-day trades and a sale before the purchase behave as decided above, with tests.
3. The chart follows what was held on each day; money put in or taken out is not shown as a gain.
4. Version 1 files still import; exports are version 2; importing one file twice adds nothing.
5. Up to five of the top 50 coins can be compared by their change over 7 days, with no extra request.
