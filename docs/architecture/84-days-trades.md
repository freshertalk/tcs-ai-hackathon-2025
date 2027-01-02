# 84 · Day's trades (2 January 2027)

Positions & orders → **Day's trades**, after Risk (`/vdesk/stock-report?view=account&part=day`). The stocks traded on one day, each with what became
of it. It always opens on today; an earlier day is picked with the date. It shows; it sends, changes and cancels no order, and no AI takes part.

## What is where

| File | What it does |
|---|---|
| `server/trading/daytrades.js` | Pure: the day's fills → one row a stock and product |
| `server/daytrades.js` | The record of each account, the day asked for, and the duty that keeps the running day |
| `GET /api/admin/trading/day-trades?date=YYYY-MM-DD` | The list of whoever is signed in (`requireTrader`); today without a date |
| `src/admin/stock/trade/DayTrades.jsx`, `day-trades.css` | The tab: a table on a wide screen, one card a stock on a phone |

## How a row is read

- **Long or short** comes from the order of the fills. MIS starts the day at nothing, so a first sell is a short. A trade through nothing and on is
  "Long, then short".
- **Delivery** can only sell what is there: a sell beyond the day's own buys is "Sold from holdings", never a short.
- **Closed, partly closed, open** is about the position opened that day. "Still open" is what is left of it.
- **Averages** are weighted by quantity. The fills of one order are one line; a repeated fill counts once.
- **Converted shares** (intraday to delivery, or back): a fill keeps the product it was made in. When Zerodha shows the same number missing from one
  product and standing in the other, the row says so, and the square-off time follows the shares.
- **No product** (old Console files): bought and sold in full on the same day is intraday, anything else delivery.
- Shares only. Futures and options of the day are counted in one line under the list.

## The record

`trading/day-trades/<month>.json`, under each account's own names, holds a day's fills, both circuit levels, the square-off time and when it was
saved; `days.json` lists the days.

- **When.** Every five minutes while the market is open and once 15 minutes after it, by the duty `day-trades`, for the owner and for every member
  connected to Zerodha; and whenever the page reads today. A login later in the evening still saves the day.
- **Only ever added to.** A failed, empty or shorter answer takes nothing away. The last known circuit levels stay. Nothing new, nothing written.
- **Earlier days** are read from the Journal's fills. Their circuit levels and square-off time were never kept: "Not recorded", never a guess.
- **A gap filled later.** When the Journal (a Console file) holds more of a day than the record, its fills are shown with the levels of the record.

The supervisor has a new word for a duty like this, `often`: it is told of only when it fails, so that it does not fill the list of events.

## Limits

- Zerodha gives the trades of the running day only. A day on which nobody logged in, and that no Console file covers, has no list.
- Circuit levels are read for NSE; a trade on BSE shows none.
- The levels are the last seen that day: NSE can change a band during it.
- There is no profit or loss here; that is on Positions and in the Journal.

Tests: `server/test/daytrades.test.js`, `src/admin/stock/trade/DayTrades.test.js`, `Account.test.js`.
