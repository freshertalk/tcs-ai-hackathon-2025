# 76. What the record asks for next (1 January 2027)

The owner asked for everything that could still make the desk a more reliable and accurate intraday advisor for NSE equity: logic,
strategies, set-ups, forecasts, levels, screening, the screens where they need it, and no bugs. This note is that list, made from
the live record of 1 January 2027 and from a reading of the code, and the first of it that was done the same day.

## Where the desk stands, measured

| What | Record | Reading |
| --- | --- | --- |
| Direction, 5 to 30 minutes (forecaster) | 52.3 to 51.6% right on 270 sessions held back; live 50.9% of 46,127 | a coin, and the desk says so: leans are held back |
| Stated leans, 5 and 15 minutes | 44.8% of 525 and 48.3% of 743 right | held back in every tier |
| Range band, 5 and 15 minutes | held 71.5% and 71.4% against the 70% it aims at | calibrated; this is the part to lean on |
| Opening price | misses 0.54% against 0.48% for "the previous close" (162 opens); direction 64% of 120 | right about the way, too large about how far; the share stated is being learned since 30 December |
| Set-ups | 22,680 forms searched, best t 3.59 against 4.39 for luck; 28 set-up sides: none proven, 6 proven to lose | none may be called an edge |
| Stocks of the Day | longs −0.17R (246), shorts +0.255R (114, t 2.3, 18 sessions) | not proven on either side |
| Ten at 8 AM | lean right 62% of 58 over 18 sessions; range 3.12% against 2.96% for all | promising, too few sessions |
| Learned ranking, 10:15 AM | ranks a little (t 5.5), loses 0.015% after costs | sorts, does not pay |
| Levels of every kind | turned the price 46 to 50 times in 100, a random price 49 (415,300 levels) | context, not edge |
| Autopilot on paper | −0.08R a trade over 77 | losing |

So the honest order of work is: say only what the record carries, measure what is said without a record, bring in information the
bars do not hold, and protect the account. No change of wording or weight can make a coin a forecast.

## Done on 1 January 2027

1. **One curve for "volume for this time of day".** The live call, the scanner and the Top 10 divided the day's volume by a smooth
   curve (the share of the session to the power 0.8); Stocks of the Day used the day's U-shape. The same stock at the same minute had
   two relative volumes. On 23,325 sessions of 396 stocks (5-minute bars, October to December 2026) the smooth curve expected 12 to
   19% more volume than had traded between 11:15 AM and 2:45 PM, so a usual afternoon read "below usual"; the U-shape is within 8%
   there (within 3% with the first five minutes, which those bars lack, put at 4% of the day). `market/session.js` now holds the one
   table (`CUM_SHARE`) and `dayShare` follows it. "Volume above the usual" is the one check of the grade that the record has shown to
   matter, so it is the one to measure right. Those bars lack the first five minutes; the three after them hold 3.1, 2.6 and 2.3% of the
   day, so the first holds 3% or more. On that, the smooth curve expected 8 to 28% too little before 10:00 AM (every stock read busier
   than usual) and the U-shape is within 12%. What changes on the desk: a morning reading is about a tenth lower than before and an
   afternoon reading about a tenth higher, so on the stored sessions some morning calls lose the volume check and a grade (B to C in the
   reference answers), and a usual afternoon no longer reads "thin". Whether that earns is for the scanner's record by hour to show.
2. **The owner's own losing habit on the ticket.** The journal knew how the owner's trades in this stock, on this side and at this
   time of day had ended; the ticket said none of it. `trading/ownrecord.js` `ownWarn` gives one line, the worst of the three, only
   where it is a loss after charges on five trades over three sessions, by one and a half of its own error with whole sessions
   counted, and worse than the owner's other trades. An exit, a delivery order and a record that cannot be read say nothing. The Record
   page shows the owner's trades by stock as well.
3. **The evening look of the robot** opened a year of bars of each stock in the middle of one pass over all trades: the server
   answered nobody for 2.9 s. The records are now opened beforehand, one stock at a time (`robot/service.js` `_barsReady`).

## Done the same night, from the list below (the owner: "do the remaining 31 points too, one by one")

The numbers are the list's own.

- **5. One bar for "proven".** The trade bench ("passes the bench"), the forecast bench ("beats a coin") and the morning lean's
  `proven` now need the standing rule's three errors, as every other page does. To be told "loses money" or "worse than a coin"
  still takes two: a warning may come sooner than a promise. On the live report of that evening no engine passed at either bar, so
  no word on a screen changed; the nineteen that lose still say so.
- **7 and 32. The hold rate on the Desk ladder.** Each rung the desk has a record for (pivots, yesterday's high, low and close,
  the day's high and low, VWAP, the opening range) says beside its name how often such a level has held, for this stock where it
  has enough tests of its own and for all stocks otherwise (`market/service.js` `LEVEL_SOURCE`, `trading/levellearn.js` `holdOf`).
  Nothing is said where there is no record.
- **19. Each stock's own spread, in the places that used one flat figure.** The Desk live call's record (`market/callproof.js`),
  the set-up lab and the replay of Stocks of the Day now charge half the stock's recorded spread on each market leg where that is
  more than the desk's own figure (`market/costs.js` `slipFor`). The robot keeps its 0.03% a side as its least and pays the wider
  figure too. The paper book already took the desk's figure. A stock with no recorded spread is costed as before, so the stored
  reference answers are unchanged.
- **25. The share of the day's best to keep, from the owner's own days.** Green to Red now says what every day that stood in
  profit would have ended at had trading stopped at the first close that left it at 25%, 50% or 75% of its best, against what it
  ended at as traded (`trading/greentored.js` `keepOf`). It is a measure beside the Daily goal's share, which stays the owner's to
  set: the desk changes no limit by itself. Closed trades in their order only; said so on the page.
- **34. The Record by stock and side.** The owner's trades are cut by stock and side together, on the Record page and in the
  ticket's own-record line: a stock traded both ways is judged on the side of this order once that side has six trades, so a
  side that pays is not warned with the other's losses.
- **2. A range for the next 60 minutes and for the rest of the day.** The forecast card says, under its 5 to 30 minute band, the
  lines the high and the low stay inside on 7 and on 9 of 10 occasions over the next 60 minutes and over the rest of the session
  (`market/aheadrange.js`): the stock's usual 5-minute move times a distance for the half hour of the day. Measured on 5-minute
  bars of 396 stocks over 57 sessions, fitted on the earlier 39 and counted on the latest 18: the 7-in-10 lines held 74% (60
  minutes) and 75% (rest of the day), the 9-in-10 lines 92%; by session between 66% and 88%. A little wide in a calm month, and
  the card says how often they held. Lines, not targets and not a side. Not yet counted evening by evening on the live desk.
  **Since 2 January 2027 they follow the day's own pace, and the counts above are replaced: see 78.**
- **11. The stock's own volume profile.** Measured again in the form the desk keeps it (the mean volume of each 5-minute slot over
  the stock's last 20 sessions, 15,825 stock-days each read only from the 20 sessions before it): "the day's volume from the volume
  so far" missed by 0.585 (log) at 9:35 AM on the one table, 0.567 on the stock's own curve and 0.556 on the average of the two; at
  11:20 AM 0.340, 0.345 and 0.328; at 2:20 PM 0.137, 0.146 and 0.136. The stock's own curve alone is worse than the table from
  11 AM on, the average is the best at every hour (on 40 of 40 sessions before 10 AM). So the scanner, the Desk live call and the
  Top 10 read the average for a stock the forecaster has studied and the table for any other (`market/session.js` `useShares`).
  The live call's stored record keeps the table: today's profile is not known for a past session. Stocks of the Day reads the
  stock's own usual volume alone, as before; by this measure the average would serve it better after 11 AM (open).
- **22. The next trade's stop and target from the owner's own trades.** The Record page says, from the price path of the owner's
  closed intraday trades: how far half of them went against the owner and how far their way before they ended, how far three in
  four of the winners ever went against, and how far half of the losers had been in profit (`trading/ownrecord.js` `ownReach`).
  Said from 12 trades with a price path; a measure to set a stop and a target by, no plan is changed by it. Until now the path
  was measured only when the Journal's button was pressed, so the supervisor now measures it by itself outside market hours
  (duty `own-paths`, 25 trades a run, from Zerodha's 1-minute bars).
- **3. Band by condition.** The forecast bench counts each engine's 70% band by kind of stock as well: by sector, and by the third
  of the studied stocks a stock falls in by what it trades in a day (`market/forecastbench.js` `bandBy`, `bench.js` `groupsOf`).
  A group is judged in words on 200 checked bands (too narrow under 60% inside, too wide over 80%), and the Bench panel says the
  groups where the band fails first. The first count comes with the next evening's bench. Nothing is widened yet: "widen only
  where it fails" waits for that count. The stocks outside the NIFTY 100 have no kept forecasts to count (point 13).
- **4. The opening price.** Since 30 December only the share of the blended gap that the opens have really followed is stated
  (the same cure in a smoother form: a blend that says nothing gets a share near nothing). The record's "12% worse than the
  previous close" is over 21 sessions of which all but two are from before that. The report now counts the two misses apart for
  the stocks' opens forecast since the share (`opening.stats.sinceShare`): 20 sessions of it decide whether the centre goes back
  to the previous close. Not changed before that, because the morning call and the pre-market plan read this centre.
- **8 and 10. Anchored VWAP, today's developing value area, unfilled gaps.** Seven kinds are on the level bench ON TRIAL
  (`market/levelmap.js` `TRIAL`): the close before a gap of 0.3 average daily ranges or more that no later session traded back
  to; the VWAP anchored at the bar of the 20-session high, of the 20-session low and at the open of the last gap session, each to
  yesterday's close; today's own point of control and value area after the first hour. They are tested against their mirror
  price like every kind, but apart: they join no zone, and the figures and the stricter reading of the 55 kinds already there do
  not move (tested to the last figure). The map draws one only once the bench says it holds, the stricter reading included,
  which counts them among everything tried. The Bench panel says which hold, which break and which say nothing. The VWAP
  anchored at a results day is not among them: the results book has no sessions yet.
- **14. The stock against its sector in the live call: measured, not added.** On 59 sessions of the 157 stored stocks that have a
  sector (its other stocks' average as the sector), taking the side of the stock's lead or lag over its sector since the open, at
  10:15, 11:15 and 1:15 PM, held to the close: 0.02% a trade before charges against 0.12% of charges, so it lost 0.10% a trade
  after them (t −4.7 by session; the same on the latest 17 sessions, and for a lead of 1% and of 1.5%). The other side loses
  too. By the standing rule it does not go into the live call's lean; the sniper and the lists keep it as the backdrop it is.
- **31. One line on the Desk cards: how far the record carries it.** The live call, the forecast card (5 and 15 minutes), the
  opening-price card and the morning call each end with "Its record.", the trust board's own row for that card: proven, not
  proven or losing, over how many calls and sessions, and what a call made or lost after charges (`home/TrustBoard.jsx`
  `CardRecord`). One read serves every card of a page; a card with no row on the board says nothing. The evidence desk, the
  consensus card and the levels keep their own record lines: they have no row on the trust board yet (point 6).
- **12 and 33. Intraday conditions in the custom scanner, with their forms.** Five conditions on today's own session, read from
  each stock's live quote (no bars are asked for, so the scan stays one read of the quotes): the side of today's VWAP, the gap at
  the open, within x% of today's high, of today's low, and the volume so far against the usual by this time of day (the stock's
  average daily turnover times the share of a day's volume usually done by now, the same curve the scanner reads). Each has its
  form on the Screener, two presets use them, and a saved scan keeps them. A stock whose quote lacks the figure does not pass.
  Not among them: the opening-range break and ATR (they need 5-minute bars of 500 stocks on every scan), open-interest build-up
  and delivery (not in the quote). They are conditions to look with, not calls: nothing here has a record.
- **24. Alerts on conditions, and what followed.** Three conditions of today's session beside the price: a break of the day's
  high, a break of the day's low (each becomes a price alert one price step beyond the high or low of the moment it is set, so
  the whole proven path carries it: stream, 15-second look, Telegram, retries), and a crossing of the day's VWAP, whose level
  moves: the server reads it against the VWAP of every look and the page never fires it. A fired alert gets one more line a
  quarter of an hour later: how far the price went on, or came back, in the alert's own direction; when that look was missed
  the line stays empty. Not among them: opening range, volume surge, open interest and RSI (no reading of them at each look).
- **9. The first stop from the stock's own excursions: measured, not adopted.** On the stored 5-minute sessions (396 stocks, 46
  sessions left after each stock's own history was built, 14,273 breaks of the first 15 minutes' range, both sides, target at
  2R, out at 3:15 PM, 0.123% charges) a stop at the 75th percentile of the heat the stock's own earlier winners took was set
  against a pooled stop of three and of four times the 5-minute ATR. Net a trade: -0.091% (own) against -0.089% and -0.092%
  (pooled); in units of risk -0.127R against -0.113R and -0.088R. No gain on unseen sessions, so the first stop stays as it
  is. The owner's own heat is shown on the ticket instead (point 22).
- **20. The live call tested on one stock from the Desk, intraday and on both sides.** The Desk's "Backtest on this stock" was
  daily and long only. It now also replays the live call on the stock's last forty sessions of 5-minute bars when asked
  (the engine of Paper trading on history: each session judged only on what was known before it), after charges, and sets
  every trade against its mirror: the same moment and price on the other side, the stop and the target as far away, the
  same rules (`market/replay.js` `mirrorR`). A call that knows something beats its mirror; one that only rides the day's
  drift does not. A session is one observation, and the word is that of the one rule (20 sessions, t of 3, a profit). The
  named set-ups of the lab are not among it: the lab tests them over the whole list, not one stock.
- **23. Size by the day's volatility: measured, nothing changed.** The size of a trade is already the money at risk divided by
  the distance to the stop, and the stop widens with the stock's own range, so a wilder stock is a smaller trade. The factors
  set by hand are the cuts on event days (`market/events.js`: 0.75 on a monthly expiry, 0.85 on a weekly one, and those for
  policy and results days). On the stored sessions the median stock's day range against its own usual was 0.97 on the 8
  weekly-expiry sessions and 0.97 on the 2 monthly ones, against 1.01 on the other 50: no wider day to justify the cut, on
  very few sessions. A cut only makes a trade smaller; taking it away would loosen a risk limit, which is the owner's
  decision and not made here. A cut by India VIX is not added: its history is not among the stored bars.
- **21. Sides kept apart**: looked at, already so. Stocks of the Day marks the side whose record loses as watch-only while the
  other stays on trial (`daypicks.js`), and the set-ups count a losing side against itself only.

Not done, and why (so that none is taken for done):

- **17 (set-ups that showed nothing leave the screen)** goes against the owner's own rule that no set-up is left out. It stays the
  owner's decision.
- **1, 15, 16, 18** need sessions the recorder has not yet kept (the order book and tape study, filings, results days): a measure
  cannot be taken on an empty book. **13, 27** need bars that were never stored (stocks outside today's NIFTY 100).
  **28** needs the owner's key for the overseas data. **30** waits for the next session's report (`kite.wait_ms`).
- **26, 29** are open. Point 26 is the order path and is not changed without a live session to prove it; point 29 needs the
  server's own memory profile.

**Done the next evening, the rest of 12 (1 Jan 2027).** Five more conditions in the custom scanner (`server/market/scanner.js`,
`universe.js`, `CustomScan.jsx`), each from what the server already holds, and a stock without the figure never passes:
- **Opening-range break** (above the first 15 minutes' high, or below its low). The range needs the stock's own 5-minute bars, so it
  is read last, and only for the 40 most traded of the stocks that passed every other condition; the answer says for how many it
  was read and for how many not. Before 9:30 there is no range.
- **Average daily move** and **today's range against it**: the mean size of the last 14 close-to-close changes, from the stored
  closes. The list keeps no highs and lows, so this is said as what it is and not called the ATR of a chart.
- **Futures build-up** (long build-up, short build-up, short covering, long unwinding): the trade setup's own reading of now
  (`setup._builds().live`), F&O stocks only, in market hours only, and not in the days positions roll over.
- **Delivery**: the delivered share of the last finished session against the stock's own average over the stored sessions
  (`DeliveryStore.vsAverage()`, NSE's file after the close; at least five earlier sessions).

## Faults found the same evening, and put right

Three reviews of the day's own work (the controls and Green to Red, the AI switch and limit, the screens) were read against the code and
each finding run before it was changed.

| Where | What was wrong | Now |
| --- | --- | --- |
| Turn back on | The restored schedule turned Trading ON within 20 seconds, during a session, while the dialog said it would not | Pressed after 9:15 AM, Trading stays OFF for the day; the dialog and the answer say which (doc 69) |
| Turn back on | A Guardian that was Live came back as trailing stops only, unsaid; a note of another day, or of a locked guard, was offered | Said; the note begins afresh each day and leaves locked switches out |
| Daily goal | A read of the account already on its way could turn the Risk guard ON again after "Turn all off" | The setting is read again after the wait |
| Green to Red | Trades closed in the same second gave a best that depended on their names; "charges" was said of days that lost open profit; rounding made the figures disagree by a rupee; today's last trades could be missing | One moment, one best; charges only when they are half of what was given back; classed unrounded; trades read first (doc 75) |
| AI limit | Requests that waited were not checked again; a timed-out request cost nothing on the books; a restart could lower the day's spend; a limit of 0 or a word removed the limit; six models had no price row | All five closed (doc 73) |
| AI switch | A restart began Zerodha's five minutes again; a damaged record could read as ON | The time is kept in the record; such a record is OFF |
| Dialogs | Escape or a press outside closed "Turn all off", the Kill Switch and Live while the request was on its way, so a failed order or a switch left ON was never shown; the red button could be pressed before the positions were read | Locked while busy; waits for the positions, four seconds at most; focus goes in and comes back |
| Journal | The digits 1 to 8 changed the tab and the terminal's workspace at once | They are the Journal's while it is on screen |
| Phone | The red clock from 3:10 PM was hidden | Shown on the bar from 3:10 PM |
| Print and files | A print that threw left the page white; the Green to Red sheet was cut in Safari; the AI usage file did not download in Safari; the report's "Generated" time was the device's | Each put right |
| AI usage | Cost marks below a cent read "<$0.01, $0.01, $0.01"; long periods drew bars with no width; a page scrolling under a resting pointer counted as the owner's activity | Marks with their decimals; a bar is never thinner than a pixel; only a pointer that moved counts |

Left as they are, for the owner to decide: another company answers when the default model fails (named on the answer); a Desk AI reading of
a held stock keeps the AI switch alive; several paid AI pages need an admin, not the owner; "Test key" is outside the switch and the limit;
a safety exit the owner cancels in Kite is sent again. The other companies' clients still book a timed-out request at nothing.

## The list

Each point says what is missing and what would show it is an improvement. "Standing rule" is `market/standing.js`: 20 sessions, the
average three times its own error with whole sessions counted, after charges.

### Forecasts
1. **Information the bars do not hold.** Three sources are recorded and not yet studied or used: the order-book and tape
   readings kept since 31 December (thirteen readings, one evening learned so far), the minute-by-minute option tape (never studied
   for the stock's next move), the pre-open auction book (measured, used nowhere). The 20-level book is not read at all. These are
   the only kind of input with a real chance of moving direction off a coin. Standing rule, out of sample.
2. **A range for the next 30 and 60 minutes**, and the high and low still to come today, from the volatility model the desk already
   has. There is a day range and a 5 to 30 minute band, nothing between. Judged by how often the band holds (70% and 90%).
3. **Band by condition.** The band holds 70% overall, on expiry days and in high VIX. It is not counted by liquidity, by sector or
   for the stocks outside the NIFTY 100. Count it; widen only where it fails.
4. **The opening price** states the previous close as its centre until the blend has beaten it over 20 sessions; the direction
   (64% of 120) stays as a lean with its own record.
5. **One bar for "proven".** The bench and the forecast bench pass at t 2 (with Holm), the standing rule at t 3. The same word
   should need the same proof on every page.
6. **Everything on a screen has a record, or says it has none.** Not graded today: the Desk verdict's conviction, the Live Pulse
   lean and confidence, the chart's "Strong buy" summary and candlestick patterns, the direction lenses, the count of touches beside
   a support or resistance, seasonality, max pain and the expected move. The trust board leaves out the Top 10, the Pulse, the
   verdict, the levels, the sniper, the option lean and the morning lean.

### Levels
7. **The hold rate on the Desk ladder.** The ladder shows the chance of a level being touched. How often this stock's levels of that
   kind held or broke (`trading/levellearn.js`) is shown only on the Live Board. Put it beside each level and sort by it where the
   stock has 30 tests of its own.
8. **Anchored VWAP** (from the day's high and low, from a gap, from a results day) and **today's developing value area**: missing.
   Kept only if their hold rate beats a mirror price on the level bench.
9. **Stop and target from the stock's own excursions.** The noise band measured per stock is used for the trailing stop only. The
   first stop and the targets still come from a pooled reach scaled by ATR. Replay after costs decides.
10. **Unfilled gaps** of earlier sessions as levels, on the same bench.

### Screening
11. **The stock's own volume profile** in the live call and the scanner. Against the one table it cut the error of "the day's volume
    from the volume so far" from 0.100 to 0.094 at 2:15 PM and from 0.53 to 0.48 at 9:30 AM: a small gain, after point 1 above.
12. **Intraday conditions in the custom scanner.** It knows daily closes only (RSI, averages, 52-week, streaks, turnover). Missing:
    side of VWAP, opening-range break, relative volume, gap, ATR, open-interest build-up, delivery, distance from the day's high
    and low.
13. **The stocks the owner really trades.** The scanner, the set-up lab, the sniper odds, the forecaster's training and the bench
    cover the NIFTY 100; the owner trades outside it too. Run them on the NIFTY 500's stored year of 5-minute bars for the stocks
    of the watchlist and of the owner's own trades, each judged on its own record.
14. **The stock against its sector** in the live call (the lists and the sniper have it).
15. **What a filing or a deal is worth.** Bulk and block deals and the kinds of announcement are shown and never scored. Measure
    the range and the move that followed each kind, as the results days are measured.
16. **The Ten at 8 AM** adds what happened overnight (filings, results, the US close of the sector) to "will it move".

### Set-ups and strategies
17. **Fewer set-ups, each with a reason to exist.** Of 28 set-up sides none is proven to pay and six are proven to lose (those
    already only count against their own side). A set-up that has had a year of sessions and shown nothing should leave the
    screen until the search finds a form of it worth a paper trial.
18. **Events as set-ups**: results days, expiry-day pinning, ex-dates, index changes. The results book has 0 of its 30 sessions.
19. **Measured spread in the three places that still assume one flat figure**: the Desk live call, the replay of Stocks of the Day,
    the set-up lab. The robot keeps its own 0.03% and the paper book leaves slippage out: one figure for all.
20. **A set-up tested on one stock from the Desk** on its own stored sessions, after costs, against random levels. Today the Desk's
    test is daily and long only.
21. **Sides kept apart.** Every list and set-up is recorded by side; the long side of Stocks of the Day is the losing one. A side
    that loses is not named while the other stays on trial.

### Risk, execution and the trader's own habits
22. **The next trade's stop and target from the owner's own trades**: how far trades like it went against and for the owner before
    they ended (the journal has both).
23. **Size by the day's volatility** (India VIX, the stock's own forecast range). The size factors are set by hand and not scored.
24. **Alerts on conditions**, not only on a price: VWAP crossed, opening range broken, volume surge, open interest, RSI; and a record
    of what followed each alert.
25. **After the day's best is given back.** Green to Red shows the days afterwards, and the discipline watch tells a give-back as
    it happens, at a share set by hand. Set that share from the owner's own days: the point after which such days did not recover.
26. Still open from before: a stop on BSE inside the circuit band; part conversion from intraday to delivery; trailing stops for
    delivery positions and for members' own accounts; whether a safety exit the owner cancels in Kite is sent again (the owner's call).

### Data and learning
27. **Stocks that left the index** have no stored bars, and the level and forecast parts of the bench read today's list: the past
    still looks a little better than it was.
28. **The overseas cues** need the owner's key for the data service; without it the morning lean reads fewer inputs.
29. **Memory**: 1.39 GB after the evening's learning on a server that also serves the site.
30. **A slow Desk while a position is open.** On 1 January the Desk's reads of the stock being traded took 3 to 4.5 s a few times
    (the three cards at the same second), with no stall of the server on record. Each card asks Zerodha for the stock's bars by
    itself, and they wait in one queue. The next session's report (`kite.wait_ms`, interactive) will say; if so, one read of the
    bars serves every card of a Desk.

### Screens
31. One line on every Desk card: how far its record carries it (from the trust board), in the same words everywhere.
32. The hold rate beside each level of the ladder (point 7).
33. The scanner's conditions and the alerts (points 12 and 24) need their forms, on a phone too.
34. The Record page: the owner's trades by stock (done), and by stock and side together.

## What this does not do
It finds no edge. The three things done today make a measure right, say a known habit at the moment it matters, and keep the server
answering. Every other point is either a measure still to be taken or a source of information still to be proven.
