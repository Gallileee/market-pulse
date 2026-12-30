# Comparing coins over a month, three months and a year

## Problem

The comparison covers only the week the table already has prices for. The portfolio already loads a year of
daily prices per coin, within the free API's five requests a minute; the comparison can use the same ones.

## Decisions

- **7D stays the default and costs nothing.** 1M, 3M and 1Y load on a click: one request per coin for the
  whole year, shared with the portfolio in USD and kept until midnight UTC.
- **US dollars in every period**, as in the week, so switching the currency neither changes nor reloads the lines.
- **Loading counts every request of the page**, not only its own, because opening the page has used three of
  the five already.
- **A coin whose prices begin later** starts at 0% on its own first day, and is marked and named. A day
  without a price is a gap in the line, not a guess.
- **More than colour.** Each place has its own dash pattern, and each line is named at its end.

## Acceptance criteria

1. The week needs no request; a longer period one per coin; changing between the longer ones none.
2. Coins that have loaded show while others wait or fail; what is missing is named and can be tried again.
3. The chart, the legend and the controls don't move while prices load. Nothing overflows at 375 px.
4. The legend follows the pointer and the arrow keys in every period; days are UTC days.
