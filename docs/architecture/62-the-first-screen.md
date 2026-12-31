# 62 · The first screen of a stock, in one request (31 December 2026)

Opening one stock on the Desk made some 46 requests. Each was quick by itself, but a browser sends only a few at a time, and a part of the
page asks only once its own script has arrived and been drawn: the call and the plan, which a trader looks at first, came last.

## What happens now

1. The address already says which stock it is. As soon as the sign-in is confirmed, while the page's scripts are still arriving,
   `src/admin/stock/deskReads.js` asks for the first screen's reads **in one request**: `GET /api/admin/reads?p=…&p=…`.
2. `server/reads.js` makes each of those reads for the person who asked, through the same address, the same sign-in and the same limits as
   if the browser had asked. It is not a second way in: a path is made only when it is on a short list, all of them reads.
3. It answers after **350 ms** with what is ready. What is not ready is left out, and the part that needs it asks as before, so one slow
   read never holds the others back.
4. `api()` (`src/admin/api.js`) hands each answer to the part that asks for it. An answer is used only for a moment (three seconds after it
   came, 0.8 seconds after its first use). **Any change sent to the server drops them all**, except the note that a stock was opened.
5. Two parts asking for the same thing at the same moment share one request.

Orders, positions, the trading switch and the clock are not on the list and are never shared or kept.

## Measured

A local server, 60 ms of network delay, SBIN: 30 requests in the first seven seconds instead of 46, and the call, the plan and the forecasts arrived 0.6 s after the page was opened instead of
1.0–1.5 s. The list of requests is made again with any browser's network panel.

## Prices on the lists

The Watchlist and the market board already move with Zerodha's ticks. Since the same day the custom scanner's matches do too (the first
eighty; the stream carries at most that many for one list). The other columns of a scan stay as they were when it ran, with its time.
