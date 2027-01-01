# 68. Out before the circuit (1 January 2027)

**Asked by the owner.** Every open intraday position, long or short, is watched against the day's circuit limits. When the owner has not
closed it, this server does, 1 to 2% before a limit is reached. At the upper circuit nobody sells, so a short cannot be bought back; at
the lower one nobody buys, so a long cannot be sold.

**How** (`server/chattrade/circuit.js`, `CircuitGuard`; called every 3 seconds by `ChatTrade.start`).

- **What is watched:** open MIS positions on NSE and BSE, and the simulated ones in the paper book. Delivery (CNC) is never touched. With
  nothing open the positions are read every 9 seconds, and at once after an order update.
- **The price** is the stream's (at most 10 seconds old). **The limits** are Zerodha's own (`market.freshQuotes`), read every 15 seconds,
  and at every look once a limit is within four times the distance: a stock with futures gets its band widened during the day. An exit is
  decided on a quote read at that look. Only when Zerodha does not answer does the live stream with limits under 10 minutes old stand in.
  No price or no limits: nothing is guessed, and after 30 seconds every page says the position is not being watched.
- **The distance** is `circuitExitPct` (1.5%, settable 0.5 to 3), and never more than 30% of half the band: a 2% band is left at 0.6%.
  A position opened inside the distance, in Kite say, is closed at half of it, not at once.
- **Both limits** count by default, as asked. `circuitSides: "trap"` keeps only the one that locks the position in (a long at the lower,
  a short at the upper): a long at the upper circuit can still be sold.
- **Twice the distance** warns once on every page, with the price at which it will be closed.
- **The exit** goes through `_flattenLive` in the account's queue (it waits at most 5 seconds for a press in flight): the stock's waiting
  intraday orders are cancelled, then `trading.exit`, which only ever closes, withdraws the stop-loss first and puts it back if the exit could
  not go. On the trap side it is a LIMIT at the circuit price: as quick as a market order, never outside the band, and it keeps its place
  in the queue when the stock is locked. If a try does not close it the next one sends the other kind, after 3, 3, 5, then 10 seconds.
- **An exit already waiting at a price that can trade** is left alone, whoever sent it: a second one would lose the place in the queue.
- **When nothing is sent:** the Trading switch is OFF, another server holds the lease, or Zerodha's own square-off minute has come. The
  first two are said on every page.
- **With the Risk Guardian Live** the guard acts all the same: the Guardian does not look at circuits. Its stop is withdrawn by the exit
  like any other, and an exit of its own that is waiting is left to it.
- **A new intraday entry inside the distance is refused** (`trading._notAtCircuit`), also on the ticket's check: it would be closed again
  at once. An entry whose price cannot be read is not held up, and an exit is never asked.

**What it cannot do.** A price that jumps straight to the circuit (news, the first minute) passes the distance in one step. The exit then
waits at the circuit for the other side, and the alert says so.

**Seen in the live report:** `circuit.guard` by `what` (warned, sent, refused, waiting, simulated, entry_refused): counts only.

Tests: `server/test/circuit-guard.test.js`.
