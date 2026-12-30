# 53. A forecast is scored for what it claims

30 December 2026. What the short forecasts say, how they are learned, and how they are counted.

## One market series
The model's market inputs were learned from the average move of the stored stocks and then fed, live, with NIFTY 50's own moves. The two agree only 0.91 after 9:30 and 0.82 in the first quarter of an hour. Learning, the evening's lesson, the replays and the live forecast now read the same series: NIFTY 50's stored 5-minute bars (`index-history.js`, `Horizon._marketMoves`). The stocks' average stands in only for a session the index's store lacks. When the index's year has been downloaded, a model taught on the average is taught once more by itself.

## Two questions, two counts
A forecast claims a side only when it leans 55% or more, and claims a band always. They used to share one word: a call without a lean was "correct" whenever the price ended inside a band made to hold seven in ten outcomes. Most calls have no lean, so the card said "14 of 20 correct" of a forecaster that is right about the side one time in two.
- **The side** counts only calls that leaned. A price that ended exactly where it began is not a move the called way.
- **The band** is counted for every forecast, apart.
- A lean's grade comes from the calls shown live (300 calls of that strength over 5 sessions), and only before that from the test on past sessions, because only the live calls carry the stock's own correction, the news, the order book and the trees.

## After charges
Every headline says whether the move it expects covers a round trip (`market/costs.js`). A lean that does not is "too small to trade". The forecast bench charges every leaning call, flat moves included, and shows the result beside the share right.

## The chance of touching a level
It came from a formula and nothing compared it with what happened. Each learned row is now asked at five distances on each side; what was said is set against what came, on sessions that chose nothing, and the chance shown is what such a statement has been worth. The evening's lesson keeps the table current.

## Choosing and measuring
Of the unseen sessions the earlier half chooses and the later half measures. They used to alternate day by day, so what suited a few weeks was chosen and then confirmed by its neighbours. The early calls and the 5/15-minute combination need ten sessions before anything is called proven (it was five and three).

## The pre-market lean
`worldlean.js` keeps the lean as it stood between 9:00 and 9:14 AM and checks it against that day's NIFTY open and close. Until it has been right on more of at least 30 days than chance explains, it is not firm, adds no points to the day's list and is no reason to leave a trade.

## What this does not do
It makes no forecast better at guessing the side. It stops the screens from saying more than the record does.
