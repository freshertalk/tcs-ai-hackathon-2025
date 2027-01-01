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
- **11. The stock's own volume profile.** Measured again in the form the desk keeps it (the mean volume of each 5-minute slot over
  the stock's last 20 sessions, 15,825 stock-days each read only from the 20 sessions before it): "the day's volume from the volume
  so far" missed by 0.585 (log) at 9:35 AM on the one table, 0.567 on the stock's own curve and 0.556 on the average of the two; at
  11:20 AM 0.340, 0.345 and 0.328; at 2:20 PM 0.137, 0.146 and 0.136. The stock's own curve alone is worse than the table from
  11 AM on, the average is the best at every hour (on 40 of 40 sessions before 10 AM). So the scanner, the Desk live call and the
  Top 10 read the average for a stock the forecaster has studied and the table for any other (`market/session.js` `useShares`).
  The live call's stored record keeps the table: today's profile is not known for a past session. Stocks of the Day reads the
  stock's own usual volume alone, as before; by this measure the average would serve it better after 11 AM (open).
- **21. Sides kept apart**: looked at, already so. Stocks of the Day marks the side whose record loses as watch-only while the
  other stays on trial (`daypicks.js`), and the set-ups count a losing side against itself only.

Not done, and why (so that none is taken for done):

- **17 (set-ups that showed nothing leave the screen)** goes against the owner's own rule that no set-up is left out. It stays the
  owner's decision.
- **1, 15, 16, 18** need sessions the recorder has not yet kept (the order book and tape study, filings, results days): a measure
  cannot be taken on an empty book. **13, 27** need bars that were never stored (stocks outside today's NIFTY 100).
  **28** needs the owner's key for the overseas data. **30** waits for the next session's report (`kite.wait_ms`).
- **3, 4, 8, 9, 10, 12, 14, 20, 22, 23, 24, 26, 29, 31, 33** are open. Those that change a trading answer (8, 9, 10, 14,
  22, 23) must first pass the standing rule on stored sessions.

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
