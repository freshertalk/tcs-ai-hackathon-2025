# 45. The daily check (28 December 2026)

The owner asked for automation that makes the desk more reliable and accurate for intraday trading. Nearly everything already ran by itself (downloads, learning,
scoring, backups); what was missing was a plain answer to two questions, without opening a page. `server/dailycheck.js` sends both to the phone (Telegram or
WhatsApp, the "day report" messages) and shows them under Settings → Site health. It reads only: no order, no AI.

## 8:50 AM on a trading day: ready to trade?

- the Zerodha login; last session's price history complete; the forecaster learned to last session; loss limits set and no halt; no forecast that broke its promise
- what is special today: an expiry (on the monthly one: moves from 2:15 PM are about 30% larger, doc 44), ex-dates and board meetings among the NIFTY 100, stocks in the F&O ban
- the answer is also one line on the Desk's morning strip until 9:45 (superadmins only: it speaks of the login and the limits)
- if something was missing, one second look between 9:05 and 9:20. A server started later than 9:20 sends nothing.

## 7 PM: did the forecasts keep their promises?

A range that says 70% must hold about 70 times in 100. `market/promises.js` counts the last 20 sessions, one figure a day, because stocks of one day move together:

| Range | Promise | Read from |
|---|---|---|
| 15 and 30 minutes | 70% | the forecaster's own evening scoring of the whole NIFTY 100 day (`horizon_days`) |
| Opening price | 70% | the forecasts scored after 9:16 (`open_forecasts`) |
| Next session (call card) | 68% | the kept calls (`callcard_calls`) |
| To the close (99% range) | 99% | the nightly bench: a replay on stored bars, not a record of what was shown |

- **broken**: under its promise by more than a tolerance (5 points at 70%, 0.7 at 99%) **and** by more than twice the days' own error. The message says not to lean on it.
- **too wide**: held far more than promised. **learning**: fewer than 8 sessions.
- It says so; it does not switch a forecast off. The ranges already widen themselves every evening from the same misses.

Both are `light` duties of the supervisor: they run even while a long download is running, which would otherwise hold them back past 9:20.
A missed evening is made up for at the next quiet hour. The verdicts of the last 250 sessions are kept in `automation/daily-check.json`.

This checks **ranges**, not direction. A direction call is still right only a little more often than a coin toss, and no automation changes that.
