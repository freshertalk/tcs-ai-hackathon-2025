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
