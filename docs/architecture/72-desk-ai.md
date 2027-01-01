# 72. Desk AI: the AI on one stock, switched on by the owner (1 January 2027)

The owner's words: an ON button for AI on the Desk, and an "i" with the whole description; the AI set as default on the AI page; **without AI the
whole software must go on exactly as it does**; and ON, the AI must use everything the Kite data gives for that stock (levels, forecast, news,
hazards, stops), look after an open position that is in trouble, and send a Telegram message for what cannot wait.

## What it is

The live co-pilot (`server/ai/copilot.js`), grown up. Its clock, limits, store and ten-minute scoring are used as they were; `server/ai/deskai.js`
holds what is new: the instructions, the answer's shape, and the checks by arithmetic. A request without `desk: true` is the old co-pilot, unchanged.

| | Full look | Short look |
|---|---|---|
| When | switched on, "Look now", the position changed, the last is 30 minutes old | any other event, or the quiet timer |
| Sent | the whole dossier, filings and headlines, the live snapshot, the position | the live snapshot, the position, its own last full look |
| Model | the AI Engine's default and no other; a failure is asked again of the same model (`mixture.js again`), then its own reason is shown | the same |

## Rules

1. **OFF is today's Desk.** Nothing in the engines, the Guardian, the trailing stops or the exits reads Desk AI.
2. **It cannot trade.** Its steps are buttons that open the boxes the owner already uses (exit, change the stop, ticket). Nothing under
   `server/ai/` can reach an order.
3. **Spending.** A page's own readings are refused by the credit protection (`ai/spend.js`) except in a `desk` context, which only the request of a
   signed-in page whose button is ON creates. The gap, the readings in a day and the day's money limit hold. There is no timer on the server.
4. **Money stays private.** The position goes out as shares of price and R, never rupees or quantities (`ai/private.js`). A reading made with a
   position in it is shown to the owner alone.
5. **Prices are checked.** A level must be one that was sent; a plan must be in order, in reach and not against the position; a stop for the position may
   not be further away than the exit coach's. What fails twice is not shown.
6. **The phone** hears "exit advised" or what the model calls urgent, as an AI opinion, at most once in 10 minutes for a stock and the same advice once in 30.

Honest limits: it is an opinion with a record, not a guarantee. It looks only while the page is open.
