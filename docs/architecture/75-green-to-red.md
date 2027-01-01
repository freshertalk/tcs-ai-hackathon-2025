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
- **What took it down**, the first that fits: charges (the trades made money before them, and the charges are at least half of what was
  given back; a day that lost a large open profit and ended a little above zero before charges is not "charges"), best without a time (the
  live record has the best but not when: what came after it is not known, so nothing is said), open profit not booked (under half of the best
  was closed), one big loss (one trade is 60% or more of what was given back), loss after loss (three or more), a few losses. These are
  measured facts about the day, not a reading of why it was traded that way.
- Trades closed in the same second (a Kill Switch, the square-off) are one moment: the best is read after the last of them, never between two
  of them, where it depended on the order of their names.
- A day is classed on the unrounded figures and shown in whole rupees: best less end is the "given back" shown, and the day's figures add up
  to the totals above them. A day that ended 40 paise down is red, and a best of 49 paise is not shown as "₹0".
- A day's other credits and debits (a delayed payment charge, an account fee) are not counted; the Journal's net for the day includes them.
  The page says so.
- A special session on a Saturday or Sunday is shown under its own day when it was green.
- Today counts from 3:30 PM, and the day's trades are read from Zerodha first, so the last trades of the day are in it. A losing day entered by hand has no trade times: it is counted in a note, never guessed at. A day the goal
  recorded without trades in the journal is named in a note and left out of the totals.

"New trades opened after the best" lose more often than others by the way these days are picked, so the page shows them as they were and
does not compare them with other days.

## Print

The sheet is a copy drawn under `<body>` (`.jr-print-root`, as the Journal's report) on the part A4 and Letter share (`src/admin/ux/print.js`),
with every trade of every day or one line a day. The file name carries the period and its dates.

Tests: `server/test/greentored.test.js`, `src/admin/stock/trade/GreenToRed.test.js`.
