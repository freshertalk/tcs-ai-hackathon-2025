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
