# 59. What the screen may claim

31 December 2026, the afternoon. Five things found while checking the live report, and 31 faults from four searches through the code. Each was shown by a small program first; the tests named here hold them.

## A record starts at the price of the call (`forecastbench.js`, `bestcast.js`)
- Most forecast records were counted from the close of the last bar. The forecast is read a few seconds later, when part of the move is gone. On 60 sessions of the NIFTY 100, "the last bar's move is undone" was right 53.5% of the time from the close and 52.7% from the next price. That difference was never available to anyone.
- The bench now judges the 5/15-minute forecaster, the evidence desk and the consensus from the price at the call. The Desk's own forecast (`best:5`, `best:15`) is on the bench too, and the 15-minute consensus, of which nothing had been counted.
- **The evidence desk's opinion** reaches the Desk's forecast only while its own record, from the price at the call, proves it.

## A lean answers to its own record
- The morning call after the open leaned right 45% of 738 times over 16 sessions. It says "no lean" now while its record is under a half, and so does each strength of the live scanner's fifteen-minute lean once it has 300 moved calls over ten sessions. They go on being recorded, and come back by themselves when the record turns. (The Desk's own 5/15-minute leans have answered to theirs, 45% of 525 and 48% of 743, since the day before.)
- `advice.scanner` in the live report shows the scanner's three records.

## Money and safety (`money-afternoon.test.js`, `robot.test.js`)
- Shares sold out of the holdings came from Zerodha as a negative quantity. The Risk Guardian read a short with a loss, and "Exit all" would have bought them back. They arrive closed now, marked `soldHolding`.
- A holding of months sold this week counted in the Loss Shield's week and losing run, and the other way round its profit hid the week's intraday loss. Both look at the day trader's trades only.
- A tradebook without products mixed day trades into the holding.
- The Guardian's charges for closing a CNC share bought today were a delivery sale's.
- Paper trading bought ₹60 lakh of stock with ₹10 lakh; its deepest fall was not in time order; saving any setting froze the measured cost.
- The Level Book called itself ready without sessions, costs or significance. It answers to the same rule as all others (`standOf`).
- "Kept" in the Retrospective compared all profits with the best of some.
- The exit coach's replay left at the stop's price when the minute opened beyond it.

## Alerts and lists
- A reminder whose figure hovered at its line came 61 times in half an hour. It comes back no sooner than a repeat would.
- An alert that an open page saw first never reached the phone.
- One sniper shot could be offered, and counted, again and again; a restart offered it anew. Once in 15 minutes, whichever way it ended.
- "Touched its trigger" kept back "turned LONG", and was also said of a trigger the price had stood past for an hour.
- The AI's order of the scanner's list held all day, and for names that had changed sides. It holds half an hour.
- A Top 10 plan that had reached its target read "waiting for the entry" again.
- WhatsApp followed weekdays, not the exchange's calendar.
- Yesterday's last leans were marked on the next morning's opening gap.

## Market data (`market-mornings.test.js`)
- Yesterday's open interest was taken from a board of an older day, and compared across contracts.
- From 9:00 to 9:15 the market forecast measured from the close before the last one.
- The behaviour profile was read once with a bar still forming, and kept for the day.
- A close that was still forming could become the "previous close" of the index of all stocks.
- Volumes past 2.1 billion shares were negative.
- Chart candles of 10, 30 and 60 minutes did not start at 9:15; those formed between two reads of the history were flat lines.

## The screen says when it is not live
- Prices, forecasts, candles and the P&L stood still under "live" when the server was silent. Each says since when; a forecast a minute old is dimmed and leaves the head of the Desk.
- For some seconds after a change of interval the old candles, and their "Strong buy", stood under the new name.
- Prices with a step of 1 paisa or 10 paise were refused by some boxes.
- A near miss pressed in the scanner opened its details nowhere, and a scanner error stayed after the feed was back.

## Suspicions checked one by one, the same afternoon
Each was first shown by a small program, then fixed with a test. What could not be shown was left alone.
- A stock whose first answer was lost in the morning's reading was left out of Stocks of the Day for the whole day; with Zerodha not answering, all of them were, and the reading still called itself complete. Asked once more; an incomplete one goes on after five minutes.
- The Autopilot's "one bet, not two" compared two stocks' closes counted from the end. One copy a session behind made two stocks that move as one look unrelated. It is day against the same day now.
- The session's phase went by weekdays: "Midday" on a holiday, "closed" on the Budget Sunday.
- A second risk lock on the same day (after an unlock) rang nowhere.
- The Sniper went on proposing a trailing stop the owner had already moved past, or the price had passed.
- A scanner call without a price for an hour was settled at the first price after it. It is not counted.
- "Green days" compared the best before charges with the end after them: every day seemed to give its charges back.
- A position held over night kept its first day's "previous day" levels.
- An instruments list read just after midnight stood for the whole day.
- The daily backtest said buy and hold paid the same cost once; it paid none.
- On the screen: yesterday's high rang as "a new low for the day" at 9:15 on a page left open; an exit advice stayed on after the server stopped answering; a sniper row past its trigger read "0.40% to"; the shared connection was given up after three restarts of the server.

## What this does not say
No forecast or set-up is proven profitable. Several shown accuracies will be lower from this evening on, because they are now counted from a price one could have had. A lower honest number is the point.

## What to look at on its first evening
- `advice.bench.forecasts` has `best:5`, `best:15` and `consensus:15`; the evidence desk's share right may drop towards 50%.
- `advice.scanner` has its three records, and the scanner states no lean of a strength whose record is under a half.
- `bestForecast.record["5"].evidence` is there.
- The next morning: `daily-check-morning` finds the day's instruments list read after 8:30 AM, and Stocks of the Day read all its stocks (its stats have no more than a handful without history).
