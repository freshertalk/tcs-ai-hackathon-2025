# 54. The learned ranking

30 December 2026. One score that is learned from results after costs, beside the many that are sums of points chosen by hand.

## The question
At 10:15 and 11:15 AM: which NIFTY 100 stock will do best, and which worst, against the average stock until the square-off? Hours and not minutes, because a round trip costs about 0.12% and a 15-minute move is seldom that large.

## What it reads
Twenty-six figures of each stock, each as its place among all the stocks at that minute: the gap, the day so far, the last hour, volume against the stock's usual by that time, the distance from VWAP, its place in the day's range, how much of a usual day is used, the last 1, 5, 20 and 60 sessions, its size, its sector and its distance from the sector. Four figures of the market: its average move, the spread of the moves, the volume and the usual range.

## How it learns
Decision trees of three splits, sixty a set, three sets averaged (`market/boost.js` grows them), taught on the move beyond the average stock's, in usual daily ranges. In the evening's own process (`factory-job.js`), on the five years of 5-minute bars that only that process reads. Again after every 20 new sessions, or when its rule changes.

## How it is judged
1. **Walk-forward.** The first 250 sessions teach; the next 42 are ranked; they join the lesson; and so on. No session is ever ranked by trees that saw it. The first of the order is bought and the last sold short, with a stop three quarters of a usual day's range away, charges and slippage paid, out at the square-off time.
2. **Two forms, fixed before any result.** No search over settings. A form whose replay pays by more than luck allows (t of 2.3 or more, the newest third paying too) gets the shorter proof on new days; any other gets the longer.
3. **On paper** from the next session, by `market/proof.js`, like every other candidate. Until it is proven it changes no score, no list and no word anywhere else.

`ic` in its record says how far its order agrees with what followed (0 = not at all), costs aside.

## What the first measurement said
On three years of hourly bars of the same stocks (412 sessions ranked at 11:15, 275 at 10:15): +0.03% and +0.07% a trade before costs, −0.10% and −0.06% after them. The order holds a little information (0.012, t 1.9), too little to pay for a trade. An earlier trial of the same idea with other random draws showed +0.05% after costs: that was luck, and it is why the rule is fixed and the judging is left to new days.

## Broken bars (31 December 2026)
The first evening on the server (924 sessions) had one session of −51% in its record: a stored bar no one could have traded at. Such a bar was in every learner's data. Now a bar with a price of nothing is left out, and a session in which the price moves by a fifth between two five-minute prices is left out whole (`sound()` in `robot/rescale.js`): the exchange's price bands stop a stock long before that. A stock's real bad day is not touched. The evening's record lists what was left out (`odd`), and the ranking (VERSION 3) and the search (VERSION 4) learn again without it.

## The kind of day
The forecaster now knows two kinds of day it cannot read from a chart: a stock's results day (from the exchange's board-meeting list) and the monthly expiry. It says so on the card, and counts apart how its band held on them. On 46 sessions the band held 70% on expiry and 71% on days of high India VIX, against 73% on the rest: the difference is small, so the band itself was not changed.

## What was measured and not added
Sector strength, India VIX and the Bank Nifty were tried as inputs of the short forecaster too (99 stocks, 30 unseen sessions of 5-minute bars). At 15 minutes the squared miss against "no change" went from −0.05% to −0.05% with the sector and to −0.40% with VIX and the Bank Nifty; at 60 minutes from −0.03% to −0.05% and −0.48%. Inputs that make a forecast worse are not added because they sound right. The ranking above, which looks hours ahead and only at stocks against each other, does read the sector and the kind of day.
