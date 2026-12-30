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
