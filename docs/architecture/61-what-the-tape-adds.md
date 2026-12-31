# 61. What the tape and the filings add (31 December 2026)

The recorder reads every stock once a minute. Since 30 December it also keeps the five best bids and offers in short (the spread,
the lean of the best price and of the best five, the quantity-weighted middle) and the pre-open auction (9:01 to 9:08). Nothing
read those. Three things now do, each evening, in the pass that already learns the recorded sessions (`server/recorder.js _work`).
No new clock, no new route.

## 1. The order book's three new readings are learned from

`server/market/tapeflow.js FLOW` had ten readings; it has thirteen.

| Reading | What it is |
|---|---|
| `top` | the best bid's quantity against the best offer's, −1 to 1 |
| `five` | the same over the five best prices on each side |
| `lean` | the quantity-weighted middle price against the plain middle, in steps of 2 basis points |

The older `imb` counts every order waiting, however far from the price. These three are the orders that can trade next. They are
0 on a session recorded before 30 December, and they are judged like the rest: scored on sessions the weights had not seen, and
in the live forecast only while that cuts the miss at 15 minutes (20,000 forecasts scored, a gain of 0.5%).

The record's version went from 2 to 3: sums of ten readings cannot be carried into thirteen, so every recorded session is
learned again on the first evening.

## 2. Every stock is costed by its own spread

Every cost on the desk was one figure for every stock: the charges and 0.02% of slippage on each leg.

`server/market/tapestudy.js` keeps, for each stock, the median spread of each session in three parts of the day (before 9:45,
9:45 to 2:30, from 2:30), faded so that a session a month old counts for 40%. After three sessions the figure goes to
`server/market/costs.js useSpreads`, and from there:

- `slipFor(symbol, minute)` is half the stock's usual spread at that hour, never less than the desk's own figure (0.02%, or the
  slippage measured on real orders), never more than 0.5%.
- `roundTripPct({ symbol, min })` and `perShare` count it. Without a symbol, or for a stock not yet measured, nothing changes.
- The plan engine (`planner.js planOf`, `minRisk`) takes a `symbol`. The live scanner and Stocks of the Day pass it, so a wide
  stock needs a further stop and pays less after costs, and a scanner call is charged its own stock's cost at the hour it was
  made (`scan.js netOf`).
- The evening's own processes get the same figures (`apart.js`, `DESK_SPREADS`), as they get the measured slippage.

For most large stocks half the spread is under the allowance, so their cost is as it was. A stock that trades 12 basis points
wide gives away 0.06% a side: three times what it was costed at.

Not done: the Desk's live call, the bench's replay of Stocks of the Day and the set-up lab still use the one figure (the stock is
not at hand where they plan). The Desk's trade plan already grades the live spread against the risk (`spreadR`).

## 3. The pre-open auction's lean is measured

For each session with an auction reading: the stocks are put in thirds by the auction book's lean at 9:07 (quantity to buy
against quantity to sell, before the match at 9:08), and each third is followed from 9:16 for 15 and for 45 minutes, less what
all of them did. One pair of numbers a session.

Judged by the desk's one rule (`standing.js RULE`): twenty sessions, and the difference three of its own errors clear of
nothing. Until then the lesson reads "being measured (k of 20 sessions)". After that it says the lean carried on, was undone, or
told nothing. It is reported (the recorder's lessons, the skills file, the desk's report under `advice.tape`) and **not used in
any call**: a lean that carries on by less than a round trip costs is still not a trade.

## 4. Results days are kept, and measured

The exchange's filings are kept ten days (`server/filings.js`). The desk could say "results today" and never learn what such a
day is like. `server/market/resultsbook.js` keeps every results day the "Financial results" feed has shown: the stock, the day and
the minute of the first filing, for five years (`market/results-ledger.json`). It starts from the filings still kept.

Once an evening, from 6 PM, the session that first traded on each results day (that day when filed by 3:15 PM, else the next
session) is set against the same stock's twenty sessions before it, for the stocks the desk keeps daily bars of:

- how wide the day was against the usual day,
- how far it opened from the last close against the usual open,
- how often the day went on the way it opened.

Nothing is said before thirty such sessions. After that the calendar's advice for a stock with results today or tomorrow ends
with the measured sentence ("Measured here: on 41 results sessions here the day was 1.8 times as wide as the stock's usual …"),
and the desk's report carries the figures under `advice.results`. It sizes the day and makes no call: the open's own price is
not one an order can count on (docs 60).

## What to expect

- The spread: one session carries it on 31 December (the live record after the first evening: 22 sessions learned, 1 with the
  spread), so costs change from the evening of the third such session, 4 January 2027.
- The auction: one session so far. A verdict needs about four weeks.
- The three new readings: they count for nothing until enough sessions carry them. On the first evening the thirteen readings
  changed the forecaster's miss at 15 minutes by −0.1% out of sample: not in use, as before.
- Results days: the ledger starts with the last ten days' filings. The January results season should bring thirty sessions.

Tests: `server/test/tapestudy.test.js`, `server/test/recorder.test.js`, `server/test/resultsbook.test.js`.
