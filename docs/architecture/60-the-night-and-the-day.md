# 60. The night and the day (31 December 2026)

A stock's night (the close to the next open) and its day (the open to the close) behave like two different markets. On
19 years of daily bars of about 100 large NSE stocks the average stock fell from the open to the close, and three kinds of
stock fell more than the others in every period looked at: those that had risen the day before, those that usually open
higher than they closed, and those that swing the most. Lou, Polk and Skouras (2019) describe the same tug of war between the two.

## What was tried as a strategy, and dropped

"Sell short, at the open, the five stocks a yearly refitted model finds weakest, and buy back at the close."

| Check | Result after costs |
|---|---|
| Daily bars, 2012 to 2026, no future data | +0.112% a trade, t 4.5 |
| The same, stocks above ₹100 only | +0.062%, t 2.7 |
| The same, the entry only 0.1% worse than the official open | +0.012%, t 0.5 |
| First real trade of the day, from 5-minute bars, 60 sessions | +0.154%, t 0.8 |
| 2025 and 2026 alone | +0.035% and +0.052%, t under 1 |

The profit was in the official opening price, which an order cannot count on, and in a few cheap stocks. It is **not** in the
tool. It should not be tried again without real fills at the open.

## What was kept: Ten at 8 AM learns it (`inplay-v2`)

The direction model behind the ten (`server/market/inplay.js`) changed in three ways.

1. **It learns against the other stocks of the day.** Before, one market-wide fall taught every stock's weights. Now the
   average move of the day is taken out first, and only its long average (the usual drift) is added back.
2. **Six new readings:** how the stock usually opens, how it usually moves in the day, and its night, day, swing and week
   against the other stocks'.
3. **A lean is named only while the model picks.** Its past calls must have done better than the average stock of the
   same day over every session it was scored on (t of 2 or more, 60 sessions). On prices with nothing in them, 0 of 12 worlds
   got a lean.

How much better its calls did than the average stock of the same day, before costs, on sessions it was not fitted on:

| Five years to | Version 1 | Version 2 |
|---|---|---|
| Dec 2026 | +0.041% (t 3.7) | +0.082% (t 6.2) |
| Dec 2021 | +0.039% (t 2.8) | +0.058% (t 4.5) |
| May 2017 | −0.023% (t −1.5) | +0.042% (t 2.6) |
| Dec 2012 | +0.039% (t 2.0) | +0.124% (t 7.0) |

After costs the calls still come out near zero (+0.011% on the latest five years, t 0.3), and "always down" is right about as
often. So the page still says **not proven**: the lean says which stock is weaker than the others, not that a short pays.

A model kept by version 1 is not used: the evening run (or the 8 AM one) learns it again by itself.

### Counted at prices an order could have had

The test that sank the strategy now runs by itself every evening. The server keeps a year of 5-minute bars of the NIFTY 500,
so every lean of the walk-forward is also counted from 9:20 to 3:20 PM (`dayMove`), and so are the five stocks it finds
weakest, sold short. Both figures stand in the Method card of the Ten's page and in `advice.ten.model` of the live report
(`fill`, `weakest`). A direction that pays only open to close can no longer be called one that pays.
On the 60 sessions kept while this was written: the leans −0.06% a call after costs (t −0.6), the five weakest −0.16%
(t −1.0).

## "Leans right 64%" beside its yardstick

All 56 leans published so far said "down", on days on which 59% of all ten picks fell. The page, the home panel and the AI's
words now give both figures: how often the lean was right, and how often any of that day's ten went the same way
(`leanAnyPct`). Only the difference comes from the lean.

## The live scanner answers to its own record

- Its followed calls are now counted **after charges**, session by session, and also by side, hour, score and market.
- Until that record is proven (20 sessions, a profit after charges, t of 3 or more: `market/standing.js`) the list is headed
  "Clear every rule now: watch only" and a row says "LONG side", not "LONG eligible". The AI review is told the same.
- The NIFTY's own next move obeys the rule every stock's lean obeys: a strength that has been right less than half the
  time is not shown.
- The live report has it under `advice.scanner.trust` and `advice.scanner.by`.

## A stall says what it was made of (`stallCause` in `server/lifecycle.js`)

After the scanner was cut into slices of 15 ms two stalls remained that afternoon (1.8 s and 1.6 s). The functions they named
take a few milliseconds: 30,000 fills are paired into trades in 0.2 s. They only happened to run while the whole process stood
still. The line in the log now adds how much of the stall went to clearing memory, and how much processor time the process
was given; when that is little, something else on the machine had the processor.

### The first stall it explained (31 Dec 2026, 3:37 PM)

4.5 s, no cause in brackets, named `suggestAll` in `server/robot/levels.js`: the function itself was long. `skillSeries`
marks every studied session against the book of the 120 sessions before it, and built that book afresh for each one: 120
books of 120 sessions of a hundred stocks. The learning page, the Level Book and the robot's note for the AI each asked for
it again, at any hour. The book now rolls (one session added, the oldest taken out), which gives the same series in a
twelfth of the time (3.6 s to 0.3 s on the test machine), and `RobotService._skill` keeps the series until the next study.

## What to look at after the first evening

- `advice.ten.model` in the live report: `version` is `inplay-v2`; `fill` and `weakest` rest on about a year of sessions, not
  60. If `fill.netPct` is below zero there too, the lean stays a ranking of weakness and nothing more.
- `advice.scanner.trust`: the followed calls after charges, over finished sessions; `by` shows whether one side, hour or score
  carries the loss.
- A line "the event loop was blocked" now ends with its cause in brackets. Without brackets the named function itself was long.
