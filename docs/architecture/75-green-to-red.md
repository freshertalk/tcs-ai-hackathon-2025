# 75. Green to Red (1 January 2027)

Journal → **Green to Red**: every day of the chosen period and filters that stood in profit and ended at or below zero. The owner asked for
the list with all its details, in a form to print on A4 and study.

| Part | File |
| --- | --- |
| The arithmetic, pure | `server/trading/greentored.js` |
| Which days, which records | `TradingService.greenToRed()` |
| Address | `GET /api/admin/trading/greendays?red=1&min=…` with the Journal's `period`, `from`, `to`, `kind`, `side`, `setup` |
| Screen and paper | `src/admin/stock/trade/GreenToRed.jsx`, `greentored.css` |

## What a figure means

- **Best**: the highest running total of the day's closed trades, in the order they were closed, after charges. Profit on a position still
  open at that time is not on record for older days, so the real best was the same or higher; the page says so. From 1 December 2026 the
  daily goal records the best live, open positions included. Where that, less the day's charges, is higher, it is used and marked "live".
  It belongs to the whole day, so it is not used when a filter leaves out some of the day's trades.
- **Ended** is the day's net after charges; **given back** is the best less the end; **red from** is the close after which the total never
  came back above zero.
- **What took it down**, the first that fits: charges (the trades made money before them), open profit not booked (under half of the best was
  closed), one big loss (one trade is 60% or more of what was given back), loss after loss (three or more), a few losses. These are measured
  facts about the day, not a reading of why it was traded that way.
- Today counts from 3:30 PM. A losing day entered by hand has no trade times: it is counted in a note, never guessed at. A day the goal
  recorded without trades in the journal is named in a note and left out of the totals.

"New trades opened after the best" lose more often than others by the way these days are picked, so the page shows them as they were and
does not compare them with other days.

## Print

The sheet is a copy drawn under `<body>` (`.jr-print-root`, as the Journal's report) on the part A4 and Letter share (`src/admin/ux/print.js`),
with every trade of every day or one line a day. The file name carries the period and its dates.

Tests: `server/test/greentored.test.js`, `src/admin/stock/trade/GreenToRed.test.js`.
