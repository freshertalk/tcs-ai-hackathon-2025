# 55. Real fills come back, and a rule needs evidence

30 December 2026. Four gaps between what the desk assumed and what the owner's trades and the levels really did.

## The owner's own orders and trades
Every order sent from the desk is kept with the price known at that moment (`realfeedback.js`, collection `own_orders`): the price the page showed at the press, else the stream's last. When Zerodha's trades are read into the journal, `trading/ownrecord.js` sets each fill against it, in percent, positive = worse. A stop-loss is held against its trigger. A limit left waiting is listed apart: it cannot fill worse than its own price and would hide what the others give away.

- From **30 orders over 5 sessions** the measured figure replaces the assumed one in `market/costs.js` (`useSlip`). A figure above the assumed one is used as it is. A lower one makes every plan look better, so it is used only as far as the orders prove it: the average plus twice its error, by whole sessions. Always between 0.01% and 0.25% a side.
- The source is always said: "measured on 42 of your own orders over 8 sessions", or "assumed". Work outside the main process gets the figure as `DESK_SLIP_PCT` (`apart.js`).
- Closed intraday trades, after charges, by grade, set-up, side and time of day are shown on a card and a line of their own ("your own trades"). They are never added to the desk's plans, which are followed on bars whether or not anybody took them.
- Paper fills cannot enter: the journal holds only Zerodha's trades.

Still on a constant of their own: `market/setups.js`, `ai/opinions.js`, `market/bench.js`, `market/gradelearn.js`.

## A correction of the paper robot
Three mistakes in fifteen sessions used to change a rule, and the change stayed unless the trades after it were clearly worse. `robot/trial.js` now measures what the change itself is worth, in R after charges: the results of the trades an entry rule keeps out, with the sign turned; for an exit rule, the same trades run again on their own 5-minute bars.

1. **Found:** 20 trades over 8 sessions, a gain over twice its error (errors by whole sessions).
2. **On trial:** not in use on the sessions that follow; 10 trades over 8 of them, a gain over 1.5 times its error.
3. **In use:** 10 more trades over 10 sessions must show a gain again, or it is undone by itself and left alone for 20 sessions.

Corrections made under the old rule are taken out at the first review.

## A level is good only on money
"Held" says where the price stopped. `trading/levellearn.js` now also trades every test: back from the level at the next minute's price, stop and target by `market/planner.js`, out by the square-off, after charges and slippage; the stop first inside a minute. By kind of level, all stocks together, by whole sessions, and judged by `market/standing.js` (20 sessions, three times its error). The words "worth a trade" rest on that alone; the share held stays as a description. Days already studied are studied again for as long as the three-week window reaches them.

## Positions that are one bet
The Loss Shield (`trading/lossshield.js`) refuses, as it does for its other limits: a third intraday position the same way in one sector (`sectorMax` 2); more than 1.5% of capital at the stops of one sector the same way (`sectorLossPct`, with the size that fits); a third position the same way in a stock whose daily returns match one already held by 0.7 or more over 60 sessions (`corrMax`). Each is a setting, 0 = off, and cannot be loosened while the shield holds. Adding to a held stock is not a new position; closing or reducing always passes. Unknown sector or unreadable prices: said, not guessed.

## The stop is the default
An intraday share entry in the ticket comes with a stop filled in (the desk's plan, else the shield's assumed distance); going without is a choice made by hand. The stop is still a second order, sent by the owner's press once the entry has filled, because a stop that rests before the fill can open a position the other way. One press on "Place the stop" sends an SL-M that can only reduce. An entry that fills without a stop raises a warning and a critical alert with the same press. No code places it by itself; the Risk Guardian's Live mode is unchanged.

## What this does not do
It proves nothing yet: there are too few real orders, and the levels' trades start from the last three weeks. Until the counts are there the screens say "assumed" and "not proven yet".
