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
An intraday share entry in the ticket comes with a stop filled in (the desk's plan, else the shield's assumed distance); going without is a choice made by hand. The stop is still a second order, sent by the owner's press once the entry has filled, because a stop that rests before the fill can open a position the other way. One press on "Place the stop" sends an SL-M that can only reduce. An entry that fills without a stop raises a warning and a critical alert with the same press. The Risk Guardian's Live mode is unchanged.

### The stop goes by itself at the fill (31 Dec 2026)
Until now no code placed it: the stop waited for a second press, and a fast fall between the fill and that press met no stop at all. The ticket now has a choice, ticked unless the owner unticks it (remembered in the browser as `vpt.ticket.autostop`): "Place this stop at the exchange as soon as the entry fills". The one press then approves both orders, and the confirmation says so. The entry goes with `autoStop: true`; nothing else about it changes.

On the server (`trading/service.js`): `_noteOpened` keeps `auto` and who pressed, only for a named stop on the losing side of the price. At every fill `_tellOpened` calls `_autoStop`, and `_sendStop` places the very order the press would have sent: an SL-M for the shares that filled, `reduceOnly`, through `place()` and so through every check an order passes. It can never be for more than is held. Shares that fill later get their own stop; those that fill while one is being sent share the next one.

What stops it, and what is said:

| Case | What happens |
|---|---|
| Risk Guardian in Live | Left to the Guardian, said as a note (two stops could both fire) |
| The price has already passed the stop | Not sent; a warning says so |
| Trading switch off, Zerodha refuses, or any other refusal | A warning with the reason |
| The answer never came back | A warning: it may be there, look in the Orders tab |
| The exchange rejects it after accepting it | A warning with Zerodha's words (`_stopRejected`, also read from the order book by the sweep) |
| A stop placed by hand already covers the shares, or the position is closed | No second stop, a note, no warning |

**A fill that is never heard.** Zerodha's stream normally says the fill at once. If that word is lost, the order book says it: while such an entry waits, the sweeper reads the book every 3 s in its first half minute and every 9 s after (`_stopWaits`), where it otherwise looks every 30 s. The note that the stop was placed carries `placed: { orderId, entryId, quantity }`, so a page takes its strip away even when the stop's own update never reaches it, and counts it once when it does.

Every warning has kind `stop-due`, stays as a critical alert, and keeps "Place the stop" one press away on the strip, which shows the reason. Nothing is tried a second time by itself, except one more look at Zerodha's books after 1.2 s when they do not show the fill yet. While the server is placing the stop the strip's button is held back; after 8 seconds of silence it is offered again in any case. A stop that rests is counted by the strip as before and takes it away.

Unticked, or with a stop on the wrong side of the price: exactly as before.

### What the ticket says and refuses about the day (31 Dec 2026)
Four things stood only on the Desk's plan or nowhere, and a press on the ticket went straight past them.

| What | Before | Now |
|---|---|---|
| A new intraday (MIS) entry from the broker's square-off time | A warning line | **Refused** (`_notAfterSquareOff`, code `square_off`): Zerodha closes it again at once and charges for the order. The pre-trade check shows it as a failed check `clock` |
| The stock is on NSE's surveillance list (ASM, GSM) | On the Desk only | A warning on the ticket |
| A board meeting or an ex-date today | On the Desk only | A warning on the ticket (`filings.forSymbol().flag`, level caution) |
| The spread of this moment is 0.15% of the price or more | Nowhere | A warning with rupees a share, and what a market order gives away |

The refusal is for entries only: an order that closes or reduces what is held never reaches it, and neither does a delivery (CNC) or an after-market order. The time is the stock's own (3:12 PM with a closing auction, on the days NSE runs one, else 3:25 PM); where the list of such stocks is not at hand the later time is taken, so nothing is refused that the broker would have carried. The three warnings come from `trading.dayFlags` (hung in `app.js`) and the live order book; a list that cannot be read costs the ticket nothing.

**One stop on the board.** The exit coach (`trading/exitcoach.js`) kept a first stop of its own, about 0.5% from the entry, whatever stop the owner had named. With a wider stop resting at the exchange the board said EXIT NOW where nothing had fired; with a nearer one it said HOLD past the owner's own stop. The coach now starts from the stop named with the entry (`trading.namedStop`, handed over by `flight.js` as `ownStop`, for a position on that stop's side only) and calls it "your stop". Break-even, the trail and TIGHTEN move it towards the price as before, as advice: the order at the exchange is only ever moved by the owner.

Left as warnings on purpose: the first fifteen minutes, the last hour, a results day and a wide spread. The owner may have a reason the desk cannot see, and the Loss Shield already limits what such an order can lose.

## What this does not do
It proves nothing yet: there are too few real orders, and the levels' trades start from the last three weeks. Until the counts are there the screens say "assumed" and "not proven yet".
