# 25 · Exit Guard: book the profit when the price turns

Written 5 Dec 2026 from the owner's request. This is the specification the code was built from
(`server/trading/exitguard-rules.js`, `server/trading/exitguard.js`, `src/admin/exitguard/`).

## 1. The problem

"Exit timing, day by day" on /vdesk shows the same mistake many times: a position reaches a good profit, the
price turns, and the profit is booked late, small, or as a loss. The owner wants the desk to notice the turn
and close that position at the best price available, **after he approves it in a live popup**.

## 2. What it does, in one paragraph

While the trading switch is ON, the Exit Guard watches every open cash position (long or short) on every live
price reading. When a position that is in profit has run a meaningful distance and the price then turns back
against it, with enough evidence that the turn is real, the guard raises a popup on every open private page:
the price it would exit at, the quantity, the profit, every charge, and the reasons. Nothing is sent to
Zerodha until the owner presses **Approve**. On approval the server re-reads the position and the live price,
places one LIMIT order that closes that one position, follows the price inside a narrow stated band for a few
seconds if it is not filled, and reports what happened. Every step is written to the audit log and to a record
that is scored afterwards.

## 3. Hard rules (none of these can be switched off)

1. **No order without an approval.** A proposal is only words on a screen. The order is created inside the
   approve request and nowhere else. An approval is used once (`clientRef`), and cannot be replayed.
2. **Only while Trading is ON.** With the switch OFF the guard raises nothing and an approval is refused (423).
   The order goes through `TradingService`, so the switch, the audit and Zerodha's own checks all apply.
3. **Only an open position, only to close it.** Side and quantity are read from Zerodha at the moment of
   approval: SELL for a long, BUY for a short, never more than the position. It can never open a position.
4. **One position at a time.** Each position is judged on its own readings and gets its own popup. There is no
   bulk square-off anywhere in this module.
5. **LIMIT orders only.** Never a market order. Every price sent is a price actually quoted in the live order
   book (the best bid or offer, or one of the book's own levels), so each stock's own tick size is respected.
   The floor and the band are bounds that prices are compared with; no computed price is ever sent.
6. **Never at a loss.** The limit price never goes past the break-even-after-charges price of the position
   (the floor). If the exit would no longer leave a net profit, the proposal is withdrawn and approval refused.
7. **Never two closing orders.** If one closing order is already waiting for the full position (a stop-loss or
   a target), that same order is changed into the exit, and changed back if the exit is not filled. Two or
   more waiting closing orders, a different quantity, an after-market order or a cover-order leg: the guard
   does not act and says why.
8. **Fresh prices only.** A reading older than 3 seconds is read again before an approval is priced; one older
   than 10 seconds cannot price an order. An approval is also refused when the market is closed, Zerodha is
   not connected, the broker's own square-off is under 2 minutes away, or the spread is wide (the best bid
   further under the last traded price than three bands or 0.2%).
9. **No AI in the decision.** The detector is arithmetic on live readings: it costs no AI credit and answers in
   milliseconds.

## 4. Scope of this version

- The owner's (site's) Zerodha account: the account the flight deck follows.
- NSE and BSE cash positions: MIS long and short, CNC long. Futures, options and a CNC sale of holdings are
  left alone (their charges and risks differ).
- GTT triggers are not visible to the desk; they are not touched.

## 5. When does it speak? (the detector)

Words: **best** = the most favourable price since entry (the high for a long, the low for a short).
**run** = best minus average (for a short: average minus best). **pullback** = how far the price has come
back from the best. **R** = the stock's own average one-minute range over the last ten finished minutes.

A proposal is raised when all of these hold:

| Step | Rule (Balanced) |
|---|---|
| Worth protecting | run ≥ the larger of 4 × R and 0.40% of the average, and the exit would leave at least the minimum net profit (₹250 unless changed) |
| The price has turned | pullback ≥ the largest of 3 ticks, 1.0 × R and 7.5% of the run (after a sudden jump: 0.6 of that) |
| It is not one stray print | the pullback has held for three readings in a row and at least two seconds |
| The turn has evidence | at least 2 of the seven confirmations below |
| or it has gone far enough | one third of the run has been given back (no confirmations needed) |
| Still a profit | the exit at the live bid (long) or offer (short) leaves a net profit after all charges |

The seven confirmations: three readings in a row each further from the best · RSI (14, one-minute) was
stretched at the best (≥ 68 long, ≤ 32 short) and has turned by 4 points · the order book is pressing against
the position · the last minute's trades are net against it · the minute that made the best had double the
usual volume and closed back from its extreme · the price has broken the previous finished minute's low
(high for a short) · the exit coach already says tighten, book part or exit.

**Sudden jump (spike mode):** when the last leg into the best covered at least 3 × R (and 0.35% of the
average) within three minutes, the pullback needed is 0.6 of the usual, because spikes come back fastest.

**Sensitivity** (a setting): Early / Balanced / Patient change the figures only.

| | Early | Balanced | Patient |
|---|---|---|---|
| run to arm | 3 × R, 0.30% | 4 × R, 0.40% | 6 × R, 0.60% |
| pullback | 3 ticks, 0.8 × R, 5% of run | 3 ticks, 1.0 × R, 7.5% of run | 4 ticks, 1.5 × R, 12% of run |
| confirmations | 1 | 2 | 3 |
| given back, no confirmations needed | 25% | 33% | 45% |

A live proposal is **withdrawn** when the price makes a new best (the turn failed: wait for the next one),
when the exit would no longer be a profit, when the position is closed or its size changes, or when trading
is switched off. **Not now** silences that position for 3 minutes, or until it makes a new best and turns
again. An unanswered proposal expires after 90 seconds.

## 6. At what price? (the price rules)

- **Shown price** = the best bid (long) or best offer (short) right now, refreshed about once a second.
- **Floor** = the first tick at which the round trip leaves a net profit after brokerage, STT, exchange
  charges, SEBI fee, GST and stamp duty. The limit never crosses it.
- **Band** = how far the order may follow the price: a quarter of R, at least 2 ticks, at most 0.05% of the
  price.
- **On Approve**: the server reads the freshest bid/offer.
  - Moved in the owner's favour, or against him by no more than the **drift** (the larger of two bands and
    0.08% of the price): the order goes at the fresh best price. This is "the price moved slightly, adjust".
  - Moved against him by more than the drift: nothing is placed; the popup shows the new figures and asks again.
  - At or past the floor: refused.
- **The first order**: a LIMIT at the fresh best price. When the five-level order book is known and the top
  level is smaller than the quantity, the limit is the deepest level of the book that is still inside one band
  and above the floor (a level outside either is not taken). A limit sell fills at the best bids available, so the limit is the
  worst price, not the expected one.
- **Following**: every 1.5 seconds, up to four times, a still-unfilled order is moved to the new best price,
  inside the band and above the floor. If the price has left the band, the rest is cancelled (or the re-used
  stop is put back as it was) and the owner is told. A new proposal needs a new approval.
- **Rejections**: Zerodha may accept an order and reject it a moment later. The order's status is read back;
  a rejection is reported with Zerodha's own words.

## 7. The popup

A docked card (a bottom sheet on a phone) on every private page, for superadmins, that does not cover the
chart: symbol, long/short, quantity, average, the limit price, net profit after charges, the first reason,
best price reached and when, live price, best bid or offer, the worst price the order may follow to, gross
profit, how much of the best profit has been given back, each charge and the total, and a countdown. The
other reasons and the price rules (floor, drift) are one press away inside the same card. Two buttons:
**Approve exit** and **Not now**. A chime when it appears. Figures inside it follow the "hide amounts"
preference.

Three rules keep a press honest:

- **One card is open at a time.** A second position's proposal arrives as a chip above the open card
  (symbol, net profit, countdown) and opens on a press, folding the other. The open card never moves, the
  stack is never taller than the screen, and there is never more than one Approve button on screen.
- **A card that has just appeared cannot be pressed for 0.6 seconds** (1.2 seconds after a re-price), so a
  click already on its way, or the second half of a double-click, cannot become an approval.
- **Answering one proposal never opens another.** The next one is opened by the owner's own press.

## 8. Record and honesty

Every proposal, approval, order, change, cancel and outcome is kept (`exit_guard` collection; orders also in
`trading/audit`). Fifteen minutes after a proposal ends the guard reads what the price did next and writes
down whether exiting there was better or worse than waiting, for approved and refused proposals alike. The
page shows these counts; no accuracy is claimed before it is measured.

After a restart, a proposal the last run left unanswered is marked expired, and an order it was still
following is marked "not confirmed: check Kite" (the order itself stays at Zerodha as a limit order; only the
following stopped). Nothing from a previous run is ever offered for approval again.

## 9. Where the code is

| Part | File |
|---|---|
| Rules (pure arithmetic) | `server/trading/exitguard-rules.js` |
| Proposals, approval, the order's life, record | `server/trading/exitguard.js` |
| Wiring, routes `/api/admin/trading/exit-guard…` (superadmins), live topic `exitguard` | `server/app.js`, `server/live.js` |
| Popup on every private page | `src/admin/exitguard/ExitGuard.jsx` |
| Settings, "watching now", record (Positions page) | `src/admin/exitguard/ExitGuardCard.jsx` |
| Tests | `server/test/exitguard-rules.test.js`, `server/test/exitguard.test.js`, `src/admin/exitguard/ExitGuard.test.js` |

What it cannot promise: a limit order fixes the price, not the fill; a gap can jump the band; the detector
reads the past few minutes and will sometimes exit before a further run or miss a turn that comes with no
warning. It was built and tested against a fake Zerodha only. Its real behaviour is known only after sessions
on the VPS with the live account.
