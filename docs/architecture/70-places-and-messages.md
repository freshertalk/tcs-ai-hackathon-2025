# 70. Each thing where it is used, and the messages on the phone (1 January 2027)

**Asked by the owner.** A list of 22 things that stood on the wrong page or on two pages was approved whole ("all the points"), and the
WhatsApp and Telegram messages were to be short, exact, warm and fitting for what happened. No trading rule, limit or label changed.

## 1. Where things stand now

| Page | What came | What left |
| --- | --- | --- |
| Home (`/vdesk`) | in market hours "Trading now" first, then Controls, which fold into one line | panels of ideas, account and market: one line and links each (`home/Summary.jsx`) |
| Watchlist | Sniper above the table, one line until opened | the set-ups' records |
| Desk | one Trade plan with entry, stop, target and size; News & events by it; Swing & long term in a tab of its own | the day board, every followed stock's calls, the market card |
| Positions | the live board; the AI position coach; P&L and margin in the bar and one card | |
| Now | the market strip, the board of followed stocks, "Automatic systems" with Autopilot | big cards for VIX, GIFT Nifty and sectors |
| Research | Advisor and Set-ups as tabs | |
| Screener | Live scanner and RSI search | |
| Calendar & indices | both on one page | |
| Journal | trading days, exit timing, the coach, "don't repeat", the AI review (Retrospective) | |
| Paper | the robot | |
| Record (new, under Review) | "how far to rely on it": every engine's record (`stock/record/RecordView.jsx`) | other pages keep one line and a link (`TrustLine`) |

- **Old addresses keep working.** `stock/moved.js` sends an old `view`/`part` to where the thing stands now; `server/prefs.js` does the same
  for tabs the owner had arranged or hidden.
- **Long introductions** are behind the "i" beside a page's title (`PageHead`'s `text`).
- On a phone the News stands directly under the Trade plan; on a wide screen, under the plan and the chart.

## 2. The phone messages

`server/messages.js` holds every word; `server/trade-notes.js` sees what the orders did; `server/notify.js` sends. No AI writes here: a
message is never late, costs nothing and never holds a number nobody gave.

- **Order of a message:** what happened and to which stock, the figures, the one thing to do if anything is to be done, and a last line with
  the time and, for an alert, "alert only, no order sent". At most six lines.
- **Tone** (the owner, later the same day: "must be more professional. No personal"): a broker's contract note. No greeting, no praise, no
  comfort, nothing about feelings (since 2 January the owner's name is in the first line: document 80), no words of the owner's own quoted back. The first version of that morning had all of these.
- **An action only where there is one** (`ACTION`), chosen by the size of a result (`feel`: against the trade's own first risk, else the
  capital, else the price's move): review the trade after a plain loss, hold new entries after a large one, keep the usual size after a large
  gain. A small result asks for nothing.
- **Never:** a promise, hurry, "win it back" or a push to trade. `test/messages.test.js` reads one of every kind of message for such words
  and for personal ones.
- **Found on a second look and fixed:** an exit filled in pieces was told with the shares of its last piece; an entry and its exit within three
  seconds were told at their mixed price; a stop order that OPENS a position was taken for its stop-loss; a cancelled stop was still counted in
  a later message, and a stop for a part of the shares as if it covered them all; the refused exit of a position opened before the server
  started was told as harmless. Each has a test.
- **Your own orders** (Kite's and DrishtiAI's): bought or sold short, added, partly closed, closed with its result after charges, the stop
  that rests, the trailing stop, a cancelled stop, a refusal. Figures come from Zerodha's list of the day's trades, read once the fills have been
  quiet for three seconds; when they are not there yet the message waits. A trailing stop is told when it first stands past the entry and then
  at most every 15 minutes.
- **Harmless to orders:** it listens after the fill and sends nothing to Zerodha. Off or on: the phone-alert card, "Your own trades".

**Limits.** Tested on made-up order updates, not yet on a real fill. What a delivery holding cost is not in the day's trades: its result is
left to the Positions page. WhatsApp delivers free text only within 24 hours of the owner's last message to it; Telegram has no such limit.

## 3. What it costs to load

Home no longer carries the trading days, and with them the calendar, print and AI cards it used to bring down for every page: its largest file is
about 40 KB smaller (compressed, 183 to 144 KB). Each page that needs them now brings its own copy, when it is opened, so the sum of all files rose from about
1,492 to 1,543 KB and the budget `jsAllKb` with it. What a visit downloads is less, not more.
