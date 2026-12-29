# 48. One clear picture of a stock (29 December 2026)

The owner: "if I open any stock in the Desk, I should get a clear picture about it in terms of all levels and all details a day trader relies on."

The Desk had all of it, spread over a call strip, a verdict column, tabs and a ladder, and only for the side the call was on.

## 1. What leads the Desk now (`server/market/picture.js`, `src/admin/stock/analyzer/Picture.jsx`)

| Part | What it says |
| --- | --- |
| The sentence | What to do now: in play, wait for a price, no trade, too late, opening range still forming, session over |
| The readings | Which way each points: week, day, 5 minutes, VWAP, opening range, market; and the day's volume |
| The buy and the sell | Both, always: where in, the stop, two targets, how often each target comes before the stop, how often the trigger is reached at all |
| Likely low and high | Each end is passed about one time in ten |

It takes the place of the old call strip. It rides on the verdict the Desk already reads every five seconds: no new request, no AI. The prices are those of the trade plan under it, and
the odds come from the table that is measured again every night (doc 46), so both improve by themselves.

For a stock in the F&O list the readings also carry the future's build-up, the put-call ratio and the strikes with the most calls and puts open, and those two strikes stand in the ladder. They
are read behind the page, at most every two minutes and only for the stock you have open; a reading older than six minutes is left out. They are facts, not votes.

**Key levels** now show beside each level how often one that far is reached before the close.

## 2. What was measured

100 stocks, 60 sessions of 5-minute bars, five times a day, 415,300 levels:

- **Is the chance right?** Off by 3.6 to 4.7 points on average, the same for pivots, yesterday's high and low, today's high and low, the opening range, averages and round numbers. It ran a few points
  high in these 60 quiet sessions.
- **Does a level hold the price?** After the first touch, how often did the price turn back a quarter of the usual reach before going as far beyond? 46 to 50 times in 100 for every kind of level,
  and 49 for prices drawn at random. So no kind of level held better than chance. The Desk says so under the ladder: a level is a place to decide at, not a wall.

- **Do readings that agree say where the price goes?** The same six readings, rebuilt on those bars at six times of day (29,276 moments): with all six on one side the price ended the day that way 52.2
  times in 100 (give or take 4) and had moved 0.03%; with five, 53.6 and 0.10%; with four, 53.1 and 0.07%. A trade costs about 0.12%. So the card says that agreement is context, not a signal.

- **What is the live call itself worth?** Replayed bar by bar on the same 100 stocks (19,001 calls, in at the next bar's opening price, no slippage counted):

| | Target 1 first | By chance | Target 2 first | By chance | Net a trade, target 2 |
| --- | --- | --- | --- | --- | --- |
| All calls | 34.2 in 100 | 29.6 | 13.5 | 10.7 | -0.04% |
| Older 60% of the sessions | 35.6 | 29.2 | 14.6 | 10.6 | -0.01% |
| Newer 40% | 32.1 | 30.1 | 11.8 | 10.9 | -0.07% |

  A little better than chance and not enough for the costs. The card says so, and **counts it again every evening** (`server/market/callproof.js`): twenty sessions the first evening after the deploy,
  then up to eight more an evening until the newest sixty are in, on the server's own bars. Until twenty are in, the figures above stand.
- **Can a filter or another way out make it pay?** Four ways out and 28 filters (first call of the day, hour, volume, market, daily trend, stop size, range used) were tried. None paid in both parts
  beyond luck. The nearest: 1.5 times the usual volume with the market on its side, +0.08% then +0.04% on 1,005 calls (t about 1). Volume and the market already count in the grade.
- **A trap found on the way.** Calls against the market first looked two to three times worse. The stand-in for "the market" used calls made a few minutes later. With all 100 stocks as they
  stood at that minute it was mostly gone, so no rule was built on it.

## 3. The chance corrects itself (`server/market/wall.js` `fitTouch`)

Every evening the server's check of its own bars also finds which reach would have fitted the newest 20 sessions best (0.75 to 1.25 of the usual), and the next day's chances use it.

| Tested with only earlier sessions known | Points too high before | After |
| --- | --- | --- |
| 60 sessions of 5-minute bars, the kind the server stores | 5.2 | 0.8, and more accurate on 33 of 40 days |
| 700 sessions of hourly bars, 2024 to 2026 | 1.0 | 0.2, with no real change in accuracy |

So it matters when the market turns quieter or livelier than usual, and does no harm otherwise. The admin home says each night how far off it was and what is left. The odds of target against
stop have their own nightly table (doc 46) and are not touched by this.

## 4. What it does not do

The odds are those of a trade without an edge. A clear picture is not a forecast of which way the price goes, and nothing here is proven to make money.

## 29 Dec 2026: the picture by the clock

- With the market shut the two prices are the last session's high and low, and the sentence says so ("From the last session's high and low: a buy above … or a sell below …"), because the live call takes the opening range's from 9:30 AM. Before 9:15 AM on a trading day it opens with "The market opens at 9:15 AM"; it used to say "Market closed. For the next session".
- 9:15 to 9:30 AM: no buy or sell price is drawn, on the Desk or its chart, while the range they come from is still forming.
- After 2:45 PM and in the square-off window: no new trade is started, so the buy and the sell are not drawn at all, on the Desk, on its chart or in the Watchlist's "Act on" column ("No new trade · after 2:45 PM"). The sentence names the broker's square-off time. The likely range and the levels stay.
- 9:15 to 9:30 AM: the Watchlist says "No new trade · range sets at 9:30 AM" in place of two prices that still move.
