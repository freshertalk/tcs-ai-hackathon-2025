# 64. The stop that goes by itself, read a third time

1 January 2027. Since 31 December the stop named with an intraday entry goes to the exchange at the fill, when the ticket asked for it
(`server/trading/service.js`, `_autoStop`). A second reading of that code, run against the simulated Zerodha, found the cases below.
None of them opens a position. Each left shares without a stop, or slowed or refused a way out.

| What happened | What happens now |
| --- | --- |
| Positions could not be read: a sale of what is held was judged as a new short, and refused | What was last seen held, with the fills heard since, decides (`_heldAsSeen`). More than that is still refused |
| An entry that first closes a position the other way asked for a stop for all its shares: refused, none placed | The stop goes for the shares that are open |
| A stop whose answer was lost was unknown here, so it was never withdrawn when its position was closed elsewhere | The sweeper looks for it in the order book, says it is there, and withdraws it like the others (`_findLostStops`) |
| A stop the exchange refused after accepting it stayed counted on the page: no "Place the stop" | It is counted back (`stopsDue.js`, `givenBack`) |
| The stop waited for a quote, up to 8 s | The price on the stream, else 0.7 s, in the "trade" lane |
| The schedule turned the switch off at 3:15 PM: an entry that filled later got no stop until the square-off | The stop its own press approved still goes, and is still looked after. Turned off by hand, nothing goes |
| The server stopped between the fill and the stop: nothing afterwards | What was not finished is kept and taken up again; the closing rule refuses a second one |
| An after-market entry promised a stop, and was forgotten overnight | No such promise for AMO or BSE orders; the entry is remembered for five days, and its fill is said |
| A protective stop could be refused for being worth more than one entry may be | An order that Zerodha's books show to close is not measured as new risk |

What has not changed: every order still passes `place()`. A closing order is still checked against the position just before it goes. A stop
that fails is said as a warning, and nothing is sent a second time without that check.

## Records that said too much

- **Results days**: the opening counted for results that came out after it. It now counts only when they were known before the bell.
- **Stocks of the Day** were planned at the stock's own cost and settled at the usual one. Both use its own now.
- **Set-up lab**: an evening without answers from Zerodha replaced the record with an empty one. The last good record stays, and it tries
  again after half an hour.
- **Pre-market lean**: "proven" needed 1.64 standard errors, looked at every day. A coin passes that at some point in 250 days about one
  time in four (24.5% in a simulation), and passes 3 about one time in seventy. It needs 3 now, as everything else on the desk.
- **Ten at 8 AM** in the one list was counted at the official open, a price no order can count on. It is counted from 9:20 to 3:20, as on
  Home's table; days without 5-minute bars are left out.
- **Call card**: a call is due once its own session has closed. Counted in calendar days it looked behind every weekend.

## The same night: the journal, and the days everyone waits for

- **Journal**: a new fill pairs its own stock's fills again, not every fill on record. The figures are compared with a journal worked out
  from the start, fill by fill, in `server/test/journal.test.js`.
- **Holidays on a weekend** close nothing. The Friday before one was sized down (×0.85) as the last session before a closure; it is an
  ordinary Friday now. Two holidays in a row count once.
- **Budget, RBI, US Fed** are known without being typed (`server/market/policydays.js`), and what each does was measured first on the
  Nifty's daily bars, each day against the 20 before it:

| Day | Days measured | Range, × the usual | What the desk does |
| --- | --- | --- | --- |
| Budget | 11, since 2015 | 2.5 (t 5.0); the net move from the open no larger | No new trades, size ×0.6 |
| RBI policy | 30, since 2022 | 0.93 (Bank Nifty 1.01) | Says so, changes nothing |
| The session after the US Fed | 40, since 2022 | 0.97 | Says so, for what is carried overnight |

  The same measure on the days that were already known (range against the 20 days before, 2022 to 2026, NIFTY 50 and 18 large stocks): the
  session before a holiday ×0.98 and ×1.00 (its volume ×1.02: "volumes tend to thin" was not so), the one after it ×1.10 and ×1.08, a weekly
  expiry ×1.02 and ×1.00, a monthly one ×1.14 and ×1.02. The words say so now. The sizes (×0.85, ×0.85, ×0.75) are caution and stay until
  the owner wants them otherwise.

  A date the owner types replaces the desk's own (the Budget's within a month, the others' within a day).
- **"Too little of the day is left"** was said at 9:40 AM of a stock that hardly moves. Before 11:00 it is the stock that is named.
- **A day with faults** (`server/test/dayfaults.test.js`): the made-up trading day run with Zerodha failing in eleven ways. No ticket is
  offered without a live price and fresh candles, a bad print changes nothing, and the desk goes on by itself afterwards. Two gaps were
  found and closed: a live price over candles that had stopped (15 minutes or more) was still called, and one candle reaching past the
  exchange's own high of the day moved the target by 1.5%.

## What the textbook says, measured

The desk repeated market lore as fact ("a narrow CPR: trend days are more likely"). It was measured on the daily bars of 52 large NSE stocks,
2019 to 2026 (about 100,000 stock-days), each day against the other stocks of the same day. Costs are about 0.12% a round trip.

| Claim | Measured | |
| --- | --- | --- |
| Narrow CPR (0.25% or less): a trend day | 19.6% of days against 19.8% (t −1.3) | No |
| Wide CPR (0.8% or more): a range day | As many trend days; the range 5% larger (t 8.9) | No |
| NR7: the range expands | 0.95 of the usual (t −11.7) | No, it stays small |
| Inside day: a break runs | The close 0.08% beyond the level, 0.04% on any day (t 6.3) | Yes, less than the costs |
| Bollinger squeeze: expansion | The range 5% larger (t 7.9) | A little |
| Gap of 1.5% or more, a wide day | The range ×1.3, ×1.2 | Yes |
| Close above the 20-day high on 1.5× volume, long | 0.11% worse than the others, open to close (t −2.3) | No |
| Within 2% of the 52-week high, long | 0.07% worse (t −2.6) | No |
| Above the 20, 50 and 200-day averages, long | 0.01% worse (t −0.5) | Nothing |

The words on the Desk, in the Top 10 and in the knowledge every AI feature reads now say this. No points were changed: the Top 10's first pass was
replayed over 1,714 sessions with its own code, and its direction is worth nothing (0.01% worse than the universe, t −0.6) with the points as they
are and with four other sets of them; the best of the four was no more proven. The list says "watch only" for that reason.

The charges of futures and options in the day's figures follow Budget 2026 (STT 0.05% and 0.15% on the sell side since 1 April 2026).

## Odd input, and answers cut off on the way

All 548 routes were asked on the made-up trading day with odd input (wrong kinds, empty, 40 digits, `__proto__`, impossible dates; about 6,700
requests). No crash and no hang. What was found:

- **An order Zerodha had taken, whose answer was cut off on its way** (HTTP 200, half a body, or no order number), was told as "Zerodha refused
  it": a second press would have doubled the position. It is "uncertain" now, like any other answer that never came: the order book is asked
  before the same order goes again (`trading/broker.js`, `order-safety.test.js`).
- **Our own mistakes were blamed on Zerodha.** Any unknown error in a trading or market route read "Could not reach Zerodha".
  `server/ownfault.js` tells the two apart; an error of this server's own says so (HTTP 500), names the place in the log and, for a change, says
  to check the order book.
- A day such as 2026-99-99 in the journal's ledger is a bad request (400) now, not a failure.

### Made-up sessions of random presses

`server/test/order-random.test.js` presses at random (entries, exits, stops, cancels, changes, "Exit all", two exits at once) while the price
moves, orders fill in parts and answers are lost before or after the order was carried out. Over 1,500 such sessions were run. Never was a
position turned the other way, and never did more wait to close than was held. Three gaps in the cover of the stop were found, all after a
lost answer, and closed in `trading/service.js`:

- **An entry whose answer was lost, but which had arrived,** was open with no stop, although the ticket had sent one with it, and nothing was
  said. The order book is read every 3 seconds now until it is found, and everything that follows a sent order happens then: its stop at the
  fill, the Loss Shield's count, a word to the owner. If the book does not show it after 6 seconds, that is said too.
- **An exit that never arrived** left the stop withdrawn for it withdrawn, with a line asking the owner to put it back. It goes back by itself
  now, where it does not close more than is held. An exit that did arrive is followed: a limit still waiting is withdrawn when the position is
  closed another way.
- **A stop whose withdrawal got no answer** was counted as still there, so the next stop was withdrawn as well and a part exit left shares with
  none.

More sessions: `ORDER_SEEDS=500 node --test server/test/order-random.test.js` (a seed that fails repeats itself).

### A target that waits, and the stop beside it

A limit exit at a target and a stop for the same shares cannot both rest: if both filled, the position would turn the other way. So while a
target waits for all the shares, no stop stands at the exchange. What was wrong around that, and is right now:

- **Risk Guardian (Live)** asked for a stop on the shares the target closes at every look (refused each time), so the stop of the rest was never
  moved up and shares that filled later got none. It now counts what the target closes and keeps a stop for the rest
  (`riskguardian/plan.js`, `cover.leaving`). When the price falls through the stop it withdraws the target and closes at that look; before, it
  gave the target the seconds an order at work is given, about 8 in all.
- **"Exit" at the market** was refused while a target waited, until it was cancelled by hand. The target is withdrawn (or cut)
  first now, as a stop-loss is, and put back if the exit is refused. Only a limit the price has not reached is withdrawn: one that can fill at
  this moment is still waited for (`trading/service.js`, `_targetsFor`).
- **"Too many requests" (429)** from Zerodha read as "may have reached the exchange". It never does: an exit is sent once more after a second,
  and any other order says that nothing was sent.
- With the Guardian in Live two notices contradicted each other after a fill. One remains.
