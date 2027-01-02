# 79. What can be said 95 times in 100 (2 January 2027)

The owner asked for forecasts right more than 95% of the time, in range and in direction. This is what was measured, what was taken and
what was not.

## The direction of the next move: not possible, nothing shipped

A boosted-tree model on 43 readings (pace, trend, VWAP, gap, volume, the day's range, the market, yesterday), 396 NSE stocks, about 0.9
million moments, always judged on sessions it had not seen:

| Ahead | right |
| --- | --- |
| 5 minutes | 51.3% |
| 15 minutes | 51.5% |
| 60 minutes | 51.3% |
| to the close | 51.4% |
| 15 minutes, its surest 5% | 53.7%, worth 0.024% a trade against about 0.12% of charges and spread |

With the market's own move taken out the surest 1% is right 57.9%, worth at most 0.02%. Nothing survives the costs, so the Desk's
forecasts of direction stay as they are and no screen claims more.

## Where the day ends, and whether its high or low is in: 95 and more, when said

`server/market/sure.js`, `sureOf`. The distance to the level is divided by how far one side usually still goes from this minute
(`market/wall.js` `reachOf`), and a table gives how often such a level held. Tables from hourly bars of 375 stocks, 21 February 2024 to 4
November 2025; judged on the 282 sessions after:

| Said at 95 or more | moments | right | worst session |
| --- | --- | --- | --- |
| The day ends on this side of yesterday's close / today's open | 38% | 98.1% | 87% |
| The day's high / low is already made | 23% | 98.2% | 88% |

On 5-minute bars of 60 later sessions: 97.7% and 97.9%. Little is settled early (8% of moments at 10:15, 78% at 3:15 PM for the close).
It is a statement about a level already left behind, not about the next move, and the Desk says so beside it. It enters no score, no plan
and no order.

## The range: 95 in 100, both sides, for the whole period

`stayOf`, for 5, 15 and 60 minutes and to the close: a half-hour table times today's pace, the last half hour's, the last bar's, its
volume against the usual, and yesterday's pace. Each of 40 sessions judged by a fit on the others:

| | held | by session, worst | calm / lively | error against a table without them |
| --- | --- | --- | --- | --- |
| 5 minutes | 95.2% | 92% | 95.6 / 95.1% | 14% smaller |
| 15 minutes | 95.2% | 91% | 95.0 / 95.3% | 13% smaller |
| 60 minutes | 95.1% | 87% | 94.2 / 95.2% | 10% smaller |
| to the close | 95.1% | 80% | 94.0 / 94.6% | 8% smaller |

The server's own code on half of the stocks, 40 sessions: 95.7, 95.7, 95.9 and 95.8%. The 7 in 10 range is a fixed share of it. Both are
steady over many days, not on each one: on a wild day the whole market leaves the range together.

## Every night

The bench scores both on its own bars of the last 20 sessions. Where what was said at 95 held less often, the distances are stretched
until they would have held (at most 1.6 and 1.4 times). They are never narrowed. The report's `advice.bench.sure` shows it.

## Where it shows

The Desk's Intraday data: "How far it may go" (light bar 95 in 100, dark bar 7 in 10) and "What the day has settled". TradeAI and the
dossier read the same figures.
