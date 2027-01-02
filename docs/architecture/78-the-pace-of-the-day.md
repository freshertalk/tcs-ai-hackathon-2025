# 78. The pace of the day (2 January 2027)

Direction at 5 to 30 minutes is a coin (51 to 52 in 100 on the live record) and nothing measured here changed that. How FAR a price
goes can be said, and the Desk said it with a width that took too little notice of how fast today is running.

## The fault

On 5-minute bars of 396 NSE stocks, the calmest tenth of moments against the liveliest tenth:

| What the Desk says | should hold | calmest | liveliest |
| --- | --- | --- | --- |
| Band of the next 5 / 15 / 30 minutes | 70% | 78 / 78 / 78% | 62 / 61 / 59% |
| "7 in 10" line, next 60 minutes | 70% | 84% | 56% |
| "7 in 10" line, rest of the day | 70% | 81% | 57% |
| Call card, "Rest of today" at 68% | 68% | 67% | 84% (80% over all; 86 to 93% until 11 AM) |

So a band was too narrow exactly when a position was most at risk, and too wide on a quiet day.

## The reading

`server/market/pace.js`. Each finished 5-minute bar's squared move over the stock's usual one and the time of day's usual share;
averaged over the day, the last half hour and the last bar, each pulled toward "usual" while it holds few bars. NIFTY's own pace
was tried beside it and added nothing.

## What uses it

- `market/horizon.js`: the 5 to 30 minute bands, live, in training, in the evening's scoring and in the live-price update
  (`nowcast.js`). The model's own calm / usual / busy spreads and its nightly calibration stay as they are, and hold with it
  from the first day (checked with the calibration the old bands had learned). The stated chance of a rise is as good as before
  (log loss unchanged to the fourth decimal).
- `market/aheadrange.js`: the lines of the next 60 minutes and of the rest of the day.
- `market/callcard.js`: "Rest of today" is now a measured distance to the 3:25 PM square-off. A stock with too little history
  for it keeps the old ATR range.

## Measured

Each tested session by a fit on the others, the neighbouring days left out; the error is the quantile (pinball) loss.

| | error smaller by | t | sessions better |
| --- | --- | --- | --- |
| Band, 5 / 15 / 30 minutes | 2.9 / 2.7 / 2.3% | 32 / 21 / 21 | 40 of 40 |
| Next 60 minutes | 4.1% | 25 | 40 of 40 |
| Rest of the day | 2.5% | 13 | 39 of 40 |
| To the square-off, pace against none | 3.1% | 10 | 39 of 40 |

With the shipped code run over the same bars the bands hold 67 to 72% and the lines 67 to 71% at every pace. A single day can
still be off: by session the 70% lines held between 50% and 77%, because the whole market runs further on some days.

## Tried and not taken

- The chance of touching a level within 15 or 30 minutes, with the same factor: slightly worse (0.2%). With a table of its own it
  was 1.1% better on 14 sessions: under the 20 the desk's rule asks for.
- The chance of touching a level before the close (`market/wall.js`): it already follows the day's range, and what it says is
  what comes (said 26%, came 26%). A mixture was 0.9% better on 19 sessions: not enough either.

The Desk says the pace itself in "Intraday data" (`ahead.pace`, as the size of the moves: 1.3× means 5-minute moves 30% larger than usual at these hours).
