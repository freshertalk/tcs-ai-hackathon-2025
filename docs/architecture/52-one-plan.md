# 52. One plan: where the stop goes, where the target goes, and when there is no trade (30 December 2026)

Five engines each had their own stop, their own target and their own cost. The same trade was "worth it" on one screen and not on another, and most stops were a few
5-minute bars wide: on 39,870 set-ups of 100 stocks over 59 sessions the middle one sat 9% of a normal day's range from the entry. Ordinary noise hit it, and the charges
alone were as large as the whole risk.

## The rule (`server/market/planner.js`)

| | |
| --- | --- |
| **Stop** | where the idea is wrong (VWAP, the opening range, the bar's other end), but never nearer than 0.35 of the stock's daily range, and never so near that a round trip costs more than 15% of the risk |
| **Targets** | where a strong run from here ends at this time of this day: 0.8 and 1.2 of the reach (`market/wall.js`). The first is touched on about one day in seven, the second on one in twenty. Most trades end at the square-off, and the screens say so |
| **Worth it** | the first target pays at least 1.5 times the risk (what the owner's risk gate has always asked), and at least the risk itself after costs |
| **No trade: wide** | the stop this idea needs is so far away that even a strong run earns less than 1.5 times what it risks; a pullback may still pay |
| **No trade: late** | with even the smallest sound stop, a strong run from here earns less than 1.5 times the risk |
| **No trade: quiet** | that was so at 9:30 already: the stock moves too little in a day |

The live call, the picture, the set-ups, the live scanner, the short-term call, Stocks of the Day, the next session's plan, the autopilot's opening-range scenario, the
morning's Ten and the trade card all ask it. The first target leads; the exchange stop moves to the entry when the trade has made what it risked (`protectAt`).

## One cost (`server/market/costs.js`)

Zerodha's published intraday equity charges at the size of the order (the journal's own rates) and 0.02% of slippage on each market order: 0.123% at ₹1 lakh, less on a larger
order. It was 0.08%, 0.1%, 0.11% or the exact charges, depending on the screen. `useSlip()` takes the desk's own measured slippage once there are enough real fills.
Since 31 December 2026 a stock whose own spread is wider than that pays half its spread on each leg (`useSpreads`, `slipFor`; docs 61).

## What was measured

The same entries, after charges and slippage, on 100 stocks and 59 sessions to 24 December 2026:

- The live call's 19,001 entries: a target at once the risk lost 0.093% a trade, at twice 0.075%, at 0.8 of the reach 0.066%, at 1.2 of it 0.061%. A nearer target lost more.
- The first target's reward against the risk, after costs, sorted them: under 0.6 lost 0.106%, 0.6 to 1 0.082%, 1 to 1.6 0.065%, over 1.6 0.032%. In the second half of those days a stricter least than 1.5 before costs was no better, so it is not tuned further.
- What remains, traded by the rule: 9,915 calls, about half, −0.05% each (t −1.3 by day). Target 1 first 11 times in 100 against 9 by chance. The 3,536 from 9:30 to 10:00 nearly broke even (−0.005%).

**No stop and no target turned an entry without an edge into one with it.** The rule makes a trade cheaper and refuses the worst ones. The Desk still says "watch only" on
the live call, because its record is still a loss (docs 51).

## What follows from it

- Afternoons have far fewer trades. On a stock with a normal day of 2%, the rule stops new entries about 10:30 AM; on one of 2.5% or more, about 11:30 AM; one of 1.5% or less offers no day trade.
- Records measured under the old plans are not mixed with the new ones: the evening lab, the call's own record, the bench and the robot's level study each carry the rule's
  version and start again when it changes.
- Two levels that a stock clears in one move (its opening range and yesterday's high) are one proposal in the autopilot, not two.

## Asked again on 31 December 2026: are the targets too far?

The autopilot's 72 graded triggers ended 10 at the target, 20 at the stop and 42 at the square-off, so the question came back. The answer is the measurement above: on
the same 19,001 entries a nearer target lost more (1× the risk −0.093%, 2× −0.075%, 0.8 of the reach −0.066%, 1.2 of it −0.061%). A trade that ends on the clock is what
this plan expects of most trades, and every screen says how many. The targets were not moved.

What was wrong was the yardstick in one place. The live scanner closed each followed call after **thirty minutes**, at a price its plan never names, while the plan it
showed had a target for the rest of the day; most of its calls ended on that half-hour clock. Since this day it follows a call by the plan (`server/market/scan.js`
`followCalls`, `FOLLOW`): the first target, the stop, or the day's square-off, the same as the Desk's call (`market/callproof.js`) and the autopilot. Its figures can now
be read beside theirs.

- A session's summary carries `rule`. `server/scanner.js` `_history` counts only the sessions followed by the plan; the earlier ones stay on file and are said beside
  the new count until it has a session of its own ("counted afresh by their own plan; by the earlier thirty-minute count they lost …"). No side acts on them.
- A call is followed only on a tick no older than three minutes, and one with no fresh price for ten minutes is dropped: what the price met first is not known.
- A stock still opens no second call on a side while its first is open, so a day now holds fewer calls, each one a whole trade.

## A proven set-up makes its own plan (31 December 2026)
The trade card took a set-up only on the live call's side, so with no call there was no card, although a set-up is measured alone. A set-up that is **proven** on this server now makes the card by itself while the live call takes no side (`server/tradecore.js`, `alone`). An unproven one still waits for the call, and a call on the other side still stands against it. On this day no set-up is proven, so nothing changes until one is.

## Zerodha's intraday list
A stock that is not on Zerodha's public list for MIS today is not suggested by the scanner, the trade card, Stocks of the Day or Ten at 8 AM, and the order ticket warns (`chattrade/master.js` `barred`). The list is read once a day from 8:30 AM. One that is missing, more than three days old, or holds fewer than 80% of the NIFTY 100 bars nothing.
