# 69. Trailing stops on every position, orders cleared after a close, and one place for the switches (1 January 2027)

**Asked by the owner.** (1) Every intraday position gets a trailing stop, long or short, opened here or in Kite's own app. (2) Once a
position is closed, every order that belonged to it is cancelled. (3) A trailing stop the owner cancels, here or in Kite, is not put back.
(4) Every trading switch in one section at the top of `/vdesk`, obeyed everywhere at once, with no second copy on another page, and an
"i" beside each that explains it.

## 1. Trailing stops (`server/riskguardian/`, mode `trail`)

The Risk Guardian already worked out and moved stops, in Live mode only, together with limits that close positions. `trail` is its stops
alone: no size is cut, no entry refused, nothing squared off, no day limit. What ran in Paper, or stood Off, becomes `trail` once
(`trailAsAsked`); Live stays. Only the owner changes the mode, and an Off chosen after that stays Off.

**Corrected the same day.** The first version left Off alone. The live engine stood Off (an old choice, or an old Kill Switch, which used to
leave it so), and the owner's first limit entry filled with no stop and no word about it. Now: Off becomes `trail` once; while Off with
Trading ON, each position without a stop is said on every page (`_offLook`); Controls and the health page say that new positions get no
stop; and the live report counts stops placed and refused (`guardian.act`), so a missing stop can be explained from there.

- **Which orders:** whatever opens a position: market, limit, SL and SL-M entries, from Kite or from here, in full or in part. The stop
  follows the position, not the order, so nothing is placed while an entry waits, and selling some of it only cuts the stop to what is left.

- **Covered:** open MIS positions in shares on NSE and BSE, whoever opened them. Delivery, F&O and members' own Zerodha accounts are not.
- **The first stop** is the one that came with the trade (ticket, chat, Sniper, Kite). Without one: the stock's own noise band times its
  expected move, beyond the nearest real level and off round numbers (`trail.js`). It is left alone until one risk (R) in front.
- **Then** entry plus charges at +1R, narrower from +2R, faster when momentum fades and in the last half hour. Only ever closer.
- **One stop per position.** A stop on its way from the ticket or chat is waited for (`_ownComing`), not doubled.
- **No order can rest** (Zerodha refuses it, or a target already holds all the shares): the server watches the price and closes the position
  when it passes the level. A refused stop by itself closes nothing in this mode.
- **A position found late**, its price already past the stop it would have begun with, is not closed at sight (`startLate`).

### A stop the owner cancels (`_ownerCancelled`, `waived`)

Zerodha's order book does not say who cancelled an order, so it is worked out the other way round: the trading service remembers the id of
every order DrishtiAI itself withdraws (`_withdrew` / `cancelledHere`, kept over a restart). Two cancels are marked as the owner's own press
(`asked: true`): the Orders route and a confirmed cancel card in Chat Trade. A stop that guarded the position, seen CANCELLED, not withdrawn
by DrishtiAI, and with no reason from Zerodha that points elsewhere, is the owner's wish.

- Nothing further is placed for that position, by the Guardian, the ticket's stop or chat's, and it is not closed at the old level.
- Another stop of ours that still rests is looked after for the shares it covers. The owner's own stops stay where they put them.
- It is said once, and shown on Positions as "Stop cancelled by you", with **Trail it again**.
- It lasts as long as the position, also over a restart. A new position, or one turned to the other side, is trailed as usual.
- The circuit exit, the square-off and the other exits act by their own switches as before.
- "Both places": the order list here is Zerodha's own book, so a cancel made in Kite shows here with the next order update, and one made
  here is a cancel at Zerodha.
- **Limits.** Delivery stops in Live mode (GTT) are not covered by this rule. A cancel made while the server is down and with the day's
  order book unreadable is seen when the book is read.

### An order that is accepted and then rejected (`_lateRefusals`)

Zerodha takes an order and may reject it a moment later, and then no call fails. Such a stop or exit counts as a refusal: it is told with
Zerodha's reason, tried again with growing gaps (a stop: about a minute of quick tries, then four a minute; an exit: 1, 2, 5, then 15 seconds)
and never shown as standing. "Closed by the engine" is said once the position is gone; until then, "an exit was sent".

A third look the same day (1 January 2027) corrected five things in this part:

- Each refusal is counted once by taking the order out of the engine's own. The list of those counted ran over after fifty, and from
  then on no stop was ever placed for that position.
- An order the exchange **cancels** with a reason and nothing filled is a refusal like a rejection. An exit or a stop cancelled by
  DrishtiAI, or a stop cancelled by the owner, is not.
- A stop seen on its way to the exchange does not set the tries back; only one that rests does.
- A cut to the risk limit, or a partial booking, that is rejected later is due again, with its own growing gaps. It never delays an exit.
- "Closed by the engine" is said only when an exit of the engine's filled, with the reason of that exit.

More rules of the same kind:

- A closing order that waits at the circuit limit of a locked stock is left in its place in the queue, the circuit guard's and the owner's own. When
  it is for a part only, the exit goes for the other shares.
- An order that only closes may be as large as the position, also above the limit of one order, when it is placed and when it is changed.
- A stop the owner cancelled stays cancelled over a change of the Guardian's mode and over the Kill Switch, for the same position.
- When the Guardian reduces or cancels a stop order of the owner's own, because the stops came to more than is held, it says so.

## 2. What is left after a close (`server/trading/closedtrade.js`)

On every fill, again 1.2 seconds later, and by the clock. A trade is over when both of Zerodha's books say nothing is held. Orders that waited
while it was open, or were placed before the closing fill, are cancelled, whoever placed them; one placed afterwards is a new trade. It only
cancels. Not while Trading is OFF by hand (looked at before every single cancel), nor with its own switch off. An exit the owner has asked for
is finished even when the switch goes OFF after its stop was withdrawn: stopping there would leave the position with neither.

## 3. Controls (`server/trading/controls.js`, `src/admin/controls/`)

`GET/PUT /api/admin/trading/controls[/:id]`. The list stores nothing: each entry reads its switch from the part that obeys it and writes it
through that part's own setter, one field at a time, so it cannot disagree with what is obeyed. Changes reach every open page by the live
stream. Other pages show the state and link to `/vdesk#controls`. Trading ON asks a second time; Live and the Kill Switch keep their
dialogs. The figures of a feature stay on its page.

**The "i"** (`InfoButton.jsx`, words in `about.js`): what the control is, why it is there, what ON and OFF do, how to use it. Hover, press or
keyboard. A server test fails when a control has no description, or a description no control.

**Turn all off / Turn back on** (`PUT …/controls/all { on }`, `src/admin/controls/AllOff.jsx`; asked for by the owner on 1 January 2027).

- OFF takes the schedule first (it must not turn Trading on again), then Trading, by hand even where the schedule had it off, then every other
  switch through its own setter. A switch that refuses does not stop the rest. The whole list is then read again: the answer (`all.missed`)
  names whatever still reads ON, with the reason, and the page keeps that on screen. A risk guard that locked the day stays ON.
- It cancels and closes nothing at Zerodha. The dialog counts the open positions first and says that nothing here looks after them any more,
  and names a stock with an order still waiting at Zerodha and no position: it can fill afterwards, and what it opens gets no stop from here.
- The ids it switched are kept with the account (`trading.allOff`); presses of one day add up, a press of another day begins the note
  afresh, and a switch that is locked is not noted. ON brings those back and no other, never Trading. What the schedule then does is said
  before the press and in the answer (`back.trading`, `all.trading`): pressed before 9:15 AM the schedule turns Trading ON at its time;
  pressed later, Trading is first set OFF by hand so that the restored schedule leaves it OFF for the day and starts from the next trading
  day. (Before, the schedule turned Trading ON within 20 seconds of the press, with the dialog saying it would not.) A Risk Guardian that was
  Live comes back as Trailing stops only, and that is said (`back.live`): going Live needs its own typed confirmation.
- What could not be turned back on stays in the note, so the button offers it again.
- While the switches are being switched the dialog cannot be left (`Dialog`'s `locked`), and the red button waits for the positions to be
  read, four seconds at most.
- Every single switch is read back as well: if it did not take, the answer is 409 `not_taken`, and the page shows how it stands.

## What is not claimed

Built and tested against the simulated Zerodha only. A stop cannot guarantee its price in a gap or a fast market. Trailing stops limit a loss;
it is not shown that they raise the profit.

Tests: `server/test/trailing-stops.test.js`, `server/test/trading-controls.test.js`, `server/test/controls-all-off.test.js`,
`src/admin/controls/Controls.test.js`.

## A position still open keeps its stop (1 Jan 2027, second review)

`test/stop-stays.test.js` holds each of these on the mock server.

- The chat kill switch and the square-off clean up what chat left behind, but never a resting stop on the closing side of a position that is
  still open. If the positions cannot be read, every resting stop stays.
- The Guardian's Kill Switch does the same after its sweep (`_stillGuarding`): with the engine Off nothing else would guard the shares.
- A resting stop may be moved while another closing order (the owner's target) waits for the same shares, as long as it gets no larger.
- While Zerodha refuses the Guardian's own exit, the stop it withdrew stands again between two tries (`_standIn`).
- An exit whose stop was withdrawn in the same look is not held back by the engine's own orders-per-second limit.
- An intraday trail ends with its day, in memory as on disk (`_rollDay`).
- A cancel of DrishtiAI's own stays marked as its own when Zerodha refuses the second cancel of an order already cancelled.
- What follows an order update runs in the trade lane, so it reads the account afresh.
