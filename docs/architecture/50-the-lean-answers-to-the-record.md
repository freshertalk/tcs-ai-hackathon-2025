# 50. The lean answers to the record, and a bug hunt through the trading logic (30 December 2026)

The owner: "Improve intraday trading logics in backend. Identify bugs and fix."

Where to start was read off the live server, not guessed: `GET /api/ops/report` during the session of 30 December, an hour after the last deploy.

## 1. What the live record said

| Reading | Value | Meaning |
| --- | --- | --- |
| 15-minute forecast, stated leans | 49.5% right of 670 "slight", 35% of 71 "clear" | Worse than a coin, and the stronger the lean the worse |
| 5-minute forecast, stated leans | 44.8% right of 525 | The same |
| 5-minute forecast, share of its move kept | 0 | The record had already cut the price forecast down to "no change" |
| Opening forecast | missed 0.55% against 0.49% for "opens at the previous close"; direction right 66% of 107 | Right about which way, too large about how far |
| Health check | "ten groups did not finish 4 times in a row" | Four runs of 8 December; the job has not been due since |
| Error lines | "GET /api/admin/live took 3434.2 s" | An event stream that stayed open for as long as the page did |

## 2. The lean (`server/market/bestcast.js`)

The size of a forecast move was already calibrated on the record (15 December). The lean was not: the screen went on stating "rise more likely" beside a record that said such leans had been wrong more often than right.

| Was | Is |
| --- | --- |
| A lean is stated whenever the chance is 54% or more | A lean of a strength (slight, clear, strong) that has been right less than half the time lately is **held back**: the forecast says "no lean" and a chance of 50%, and says on what record |
| Only stated leans are judged | Every lean the arithmetic comes to is judged, stated or held back, on a record that fades (about 330 calls count) |
| — | A strength comes back once its record shows 53%. The gap between 50% and 53% stops a lean that is right half the time from flickering on and off |
| — | A strength with fewer than 60 judged calls of its own goes by every strength together |

The price forecast and its band are untouched. The record of stated leans (`leanCalls`, `leanRight`, and the proof a lean needs before it counts in a trade's grade) still counts stated leans only.

With the record as it stood on 30 December, every strength is held back at both horizons from the first forecast after the deploy.

Not done: the cause. The forecasts that are combined were read for a wrong sign or a wrong reference price (section 5); what the record shows is that the stronger opinions of the consensus have not been borne out over seven sessions, which is also what a week of noise can look like. The hold does not need to know which: it follows the record either way.

## 3. The opening forecast (`server/market/openfc.js`)

`learnFrom` now measures how much of the blended gap the opens have really followed: the real gap regressed on the blended gap, through the origin, each with the stock's own bias taken out, pulled toward 1 by thirty forecasts' worth, between 0 and 1.2. `forecastOpen` states that share of the blend (stocks only; the index keeps its own cue correction). The share is measured on the blend before it is cut (`blendPct`, kept with each forecast), so a forecast already cut does not cut itself again.

A forecast that told nothing ends at "opens at the previous close"; a right-sized one keeps all of it. The screen says the share when it is below 1.

## 4. Two warnings that were not true

| Warning | Fix |
| --- | --- |
| "automatic ten groups did not finish 4 times in a row", three weeks after the fact | `TrainGuard.troubles()` drops a run that never ended once its pause has been over for two days and nothing has started the job again. Dying again brings it back |
| "[slow] GET /api/admin/live took 3434.2 s" | An answer whose content type is an event stream is not timed as a slow answer |

Both sat in the health check and the error report, where they hid the lines that matter.

## 5. The bug hunt

Four read-only passes went through the trading logic, each on one part: the levels and plans, the intraday data, the picks and set-ups, the forecast chain. Every finding was reproduced before it was touched; each fix has a test that fails on the old code. No flipped sign and no look-ahead was found in the forecast chain itself.

Two rules ran through most of them: **what is offered live must be what was measured**, and **a price must be one the exchange accepts** (`server/market/ticks.js`: 1 paisa under ₹250, 5 paise to ₹1,000, 10 paise to ₹5,000, 50 paise to ₹10,000, ₹1 to ₹20,000, ₹5 above).

### Levels and plans

| Found | Fixed in |
| --- | --- |
| The intraday plan was built on yesterday's range all day, even after today's open was known | `market/intraplan.js`: today's real open once the session trades |
| The replay "bought" at the trigger after an open far beyond it | `market/intraplan.js` `play()`: no trade when the open is past the trigger by more than half the risk |
| On a weekend or holiday the level map's "last week" and "last month" were counted from the wrong day (week high empty on a Saturday) | `market/levelmap.js`: counted from the next session |
| A trade card kept grading against the first call of the day after that call had ended | `tradecore.js`: a follow-on record with its own prices |
| Autopilot sized, judged and graded a proposal at the trigger while the ticket was at the live price: the risk budget was overshot by up to half, "1.6×" was 1.36×, every grade was flattered by up to 0.5R | `autopilot.js` `_propose`: the entry is the price now; `trigger` is kept beside it |
| After 4 PM a copy of the daily bars saved at 2 PM was served as the finished day for three hours | `market/service.js`: read again once the day is over |
| Prices on a 5-paise grid for every stock | `intraplan`, `scenarios`, `pulse`, `flow`, `verdict` targets, the whole forecast chain |
| The F&O ban list of the last session was shown as today's until 8 AM, or all day when NSE's file could not be read | `setup.js` `_banToday()` |

### Intraday data

| Found | Fixed in |
| --- | --- |
| Yesterday's high, low, close, pivots and 20-day volume were read once for the life of the process: a day older each morning | `scanner.js`: read again on every new day |
| A stock whose ticks stopped kept its call, with the quote's age frozen | `scanner.js`, `sniper.js`: re-read after 90 s of silence; the age is counted from now |
| The pulse ignored circuits: a buy plan at the upper circuit, targets beyond it | `market/pulse.js`: gated at the circuit and with under 1.5% of room; targets beyond it left out and said so |
| The spread gate was a fixed number of 5-paise steps | `market/pulse.js`, `market/flow.js`: two of the stock's own steps, or 30% of a usual 5-minute move |
| The overnight gap counted as an intraday move in `ret30`, `roc3` and the 5-minute ATR | `market/scan.js`: inside today only; the ATR without the bar across the gap |
| The first bar's volume was the whole day's so far (or yesterday's total carried over) | `market/scan.js`: the session's first bar starts from nothing |
| The volume surge compared an unfinished bar with finished ones | `market/pulse.js`, `market/intraday.js`: completed bars |
| The open-interest change on screen was clipped | `market/tapeflow.js`: the real change, empty before 15 minutes |
| The scanner ran on weekday holidays | `scanner.js`: NSE's own list |
| RSI read 100 ("overbought") for a price that had not moved | `market/tape.js`: 50 |

### Picks and set-ups

| Found | Fixed in |
| --- | --- |
| A set-up that fired again the same day was offered with the odds of its first fire (the record holds one trade a set-up, side, stock and day) | `market/scan.js` marks it `again`; the sniper and the trade card show it and do not act on it |
| Live set-ups had eleven earlier sessions at most; their records are measured with up to 14 and 20 | `market/scan.js` `MAX_BARS = 1600`, `scanner.js` seeds 33 days |
| An early-exit rule was kept on a handful of trades it actually changed | `market/shotrules.js`: at least 30 changed, 10 in the latest part |
| The "extend" exit read the bar's own close and averages at the moment the target was touched | `market/shotrules.js`: the last completed bar |
| Picks compared the day's volume so far with a straight-line share of a usual day (1.87× for a usual morning at 9:45) | `market/picks.js`: the house curve `dayShare` (1.13×) |
| The set-up list's order ignored the date (a bracket) | `setupfactory.js` |

### The forecast chain

| Found | Fixed in |
| --- | --- |
| A stock's own correction was tested on checks, and again after every check. With no bias at all, one stock in five carried one within a day: about a third of a usual move, which is a stated lean by itself | `horizon.js` `_learnLive`: tested on sessions (eight at least, each with ten checks, 3.5 standard errors) |
| The news and AI tilt switched on at 60 checks with no test (three stock-days), and two readings that agree were each given the whole effect | `horizon.js`: tested over stock-days (30 over 5 sessions, 3 standard errors); the second is fitted on what the first leaves |
| When only the refiner's band led, the chance of a rise was recomputed from that band and lost the forecaster's calibration: 54% became 60% from the same centre | `consensus.js`: the leading forecast's own chance stands unless the centre leads |
| A band earned the lead by being "as honest and narrower" with a worse interval score | `market/refine.js`: the score may not be worse |
| A consensus view built at 10:34:58 was served at 10:35:04, anchored on the bar before | `consensus.js`: never across a bar's end |
| Live read yesterday's close from the daily candle (the exchange's official close); training used the last 5-minute bar | `horizon.js`: the last bar, as trained |
| For a stock outside the trained list the overnight gap counted as a 5-minute move: the usual move up to 3.6 times too large | `horizon.js` `_fallbackProfile` |

These are candidate causes of the leans in section 1, not a proven one. The hold of section 2 stays: it lifts by itself when the record does.

### Left as it is, and why

| Item | Why |
| --- | --- |
| Autopilot's proposals now often fall under the owner's 1.5× minimum (a break is proposed after it has held, so the price is past the trigger) | That is the truth of the trade. The reason is on the refused proposal; the minimum is the owner's setting |
| Forecasts made after 3:00 PM are never trained on | Their target bars fall outside the session; noted, not a fault |
| A set-up's trade with a very small risk after the next bar's open (bench and replay) | Rare, and it errs against the set-up |
| Stocks of the Day reads the last completed bar with the live price | The price is the honest one; the readings are at most one bar old |
| A shipped "hold" exit rule could not be followed live | None is shipped; to be done before one is |
| `chooseCore` demotes on the whole record as well as the recent one | On purpose; the comment said otherwise and was corrected |
| The volume curves (`dayShare`, `CUM_SHARE`) | Assumed shapes, not measured ones |

## 6. The same afternoon: two more

**How much of a move is shown (`server/market/bestcast.js` `betaOf`).** The shown price keeps the share of the forecast move that the outcomes have really followed. That share was read from a fading record worth about 500 checks: a third of one session, with thirty stocks checked at every bar and moving together. On the afternoon of 30 December it stood at 0 for 5 minutes (nothing of a move kept) and at its upper limit of 1.25 for 15 (every move stretched by a quarter).

It is now counted by session (20 kept, three at least), its error is measured from how the sessions differ, and it is pulled toward 1 by that much; a move is never stretched. Measured before it was changed, on made-up markets of 25 sessions and 30 stocks that move together:

| Outcomes follow the forecast by | 5 min: old | 5 min: new | 15 min: old | 15 min: new |
| --- | --- | --- | --- | --- |
| 0 | −0.140% | −0.005% | −0.120% | −0.008% |
| 0.5 | 0.010% | 0.107% | 0.068% | 0.116% |
| 1 | 0.352% | 0.468% | 0.373% | 0.477% |
| 1.5 | 0.888% | 0.934% | 0.892% | 0.948% |

(How much less the shown price misses than "no change".) The old share sat at one of its two limits between 43% and 65% of the time, whatever the truth was. The gain is small, as the moves themselves are; it is a made-up market, so the live record has the last word. A saved model counts its sessions once from the ten days of forecasts still kept.

**The command screen's board (`server/evidence.js` `nowBoard`).** After a restart it took 13.6 s, four times at once: every page built its own board, one stock after the other, and a slow board was out of date the moment it was ready because its ten seconds were counted from its start. Pages now share the board being built, four stocks are read at a time, and after 2.5 s the rows that are ready are shown; the rest fill in when the live hub says so. An open page keeps the readings it already shows until the new ones come.

**What the stricter tests of section 5 said on the first live day:** of 327 stocks none keeps a correction of its own, and the news mood, over 319 stock-days in 23 sessions, leans the wrong way if anything (t = −1.87). Both had been adding to the forecasts.

**The Screener's daily closes (`server/market/universe.js`).** On 30 December the Nifty 500's stored closes still ended on the 24th. The RSI search can use closes one session old at most (the live quote brings the last one) and refuses older ones, but the job that reads them again waited until they were more than four calendar days old. It is now due as soon as they do not end on the last finished session. Two faults sat beside it: a download made while the market traded stored today's unfinished bar and then skipped the stock for the rest of the day, and a run most stocks failed in was written down as a finished one. The health check now says how the last download went. Why the run of the evening before did not bring the closes forward was not recorded, so it is not known; the next one will say.

**A deploy is no fault of the job it cuts short (`server/supervisor.js`).** Every background job that was running when the server restarted was put down to memory, counted as failed and paused, longer each time. After a plain restart (asked for, with both the heap and the resident size below 72% of their limits: `plainStop` in `server/lifecycle.js`) it now starts again without a pause. A restart for memory, or a stop nobody asked for, is treated as before, so the training loop of November cannot come back. The training guard (`server/train-guard.js`: the bench, the forecaster, the early calls, the evidence desk and the others) kept its own record and still blamed memory; it now asks the same question. Both excuse a job at most twice in a row, and only when the stop on record is that of the very process the job ran in: a run lost to memory is not excused by a deploy that comes after it.

## 7. The nightly bench beside the server, not in it (30 December 2026)

The bench measures every engine on a hundred stocks for six minutes each evening. It ran inside the web server and gave way only between its steps. On made-up data of the real size (100 stocks, 270 sessions of 5-minute bars, ten years of daily bars, 400 more stocks) it held the server for more than 0.2 s over two hundred times, 2.7 s at worst; on the real server 5 s, and a page waited seven.

It now runs in a process of its own (`server/bench-job.js`). The server hands over the stored bars one stock at a time and writes the three records that come back; the very same `Bench` does the work there, at a lower priority, with its own 2 GB of memory.

| Same data, same code | Inside the server | Beside it |
|---|---|---|
| Longest the server was held | 2,720 ms | 91 ms |
| Times over 200 ms | more than 200 | 0 |
| Peak memory of the server's process | 2,059 MB | 543 MB |
| The three records | | identical |

NSE's own holiday list and expiry dates go along, so both read the same calendar. If the process runs out of memory, hangs (45 minutes) or cannot start, only that run fails and the supervisor tries again later; when the server stops, it stops too. The log and the health check now name the background job a blocked moment fell in. 
### Three evening learners as well

`server/learn-job.js` does the same for the morning call, the order book and open interest, and the live-price update. `server/apart.js` runs such a process for both files. The server hands over the packed bars, the forecaster's model and the recorded minutes; the learner's own code works on them there; the server alone writes what comes back.

Measured on made-up data (100 stocks, 270 sessions, two recorded days):

| Learner | Longest hold inside the server | Longest hold beside it |
|---|---|---|
| Morning call | 4,022 ms, in one piece | 6 ms |
| Order book and open interest | 37 ms at a time, for 7 s | 12 ms |
| Live-price update | 31 ms at a time, for 7 s | 4 ms |

What they learn is the same to the last digit. If the forecaster is trained again while one of the last two runs, nothing is kept and the sessions wait for the next run. The other evening jobs still work inside the server.

## 8. Lessons in force at once, waiting that is not failing, and what each engine is worth (30 December 2026, evening)

- **Opening forecast.** The share of the forecast gap (section 3) was only learned after the next scored open, so the first forecast after the deploy would still have been made without it. A stored lesson now carries the rules it was learned by (`LEARN_RULES` in `market/openfc.js`); one learned by older rules is read again before the next forecast.
- **"Not now" is not a failure.** A job that waits for the owner's download hours or the training guard is logged as put off and asked again after five minutes. It used to be an error with a pause of half an hour that doubled.
- **The report says what the advice has been worth** (`server/advice-report.js`): every engine after costs, on the stored year and on what it published live. It holds nothing of what the owner traded.

## 9. The Desk: first decide, then study (30 December 2026, evening)

The Desk of one stock was 6,439 px high on a laptop and 12,516 px on a phone, because the same figures stood on it two and three times. Now 3,850 and 8,148:

- **Phone.** The stock, its price, the call and the square-off time come right under the market's line (the call used to begin 572 px down). The row with the connection and the Watchlist button shows only when something is wrong; the bottom bar has the rest.
- **What such calls have been worth** (after charges, with the chance figure beside it) stands directly under what the call says, not at the foot of the panel.
- **Once each.** RSI, VWAP, ATR, the waiting orders and the circuits are in Key levels, so the day's figures no longer repeat them. The stock in charts with the AI analyst is the tab *At a glance*; the last 30 sessions and every daily bar are in the tab *History*.
- **News** with nothing to show takes one line, not two empty columns.

`useDeskReview` stays with the Desk, not with the tab: its first read is what starts the free analyst.

## 10. A stall gets a name, a refused build is seen (30 December 2026, evening)

- **Who held the server (`server/stall-watch.js`).** "The event loop was blocked for 3.4 s" said nothing about the cause when no background job ran. A second thread now sleeps until the main one misses its beat, asks it through Node's inspector which function it is in, and lets it go on at once: 18 ms on a small process, about a third of a second on one with the whole server loaded. At most one look in two minutes, none while all is well. The log line ends with `held by rebuild (market/x.js:12) < read (y.js:4)`. If the second thread dies in the middle, the main one runs on (tested). `STALL_WATCH=0` switches it off.
- **The deploy state is in the read-only report** (`deploy`: current, waiting, retrying, failed, and the line that names the cause), and `/api/ready` says two marks: `build`, the version this process started with, and `site`, the last deploy that finished. A change of the site's files alone does not restart the server, so `build` stayed old while the new pages were already served, and the deploy looked stuck when it was not.
- **500 lines of styles that could never be seen are gone.** `audit-tools/csscovered.js` proves for a declaration that another rule always sets the same property on the same elements and wins. The computed styles of 11,724 elements on 30 pages, at 1440 and 390 px, are the same before and after.
- **Home on a phone** is 5,600 px instead of 9,030: "Hide" stands in the heading's line, the day's profit or loss has a row of its own, the account in full and the analytics start folded (Trading now and the indices already say the main figures).

## 11. Stocks of the Day answer to their own record (30 December 2026, evening)

- **What the record says.** Replayed on 255 sessions the list's calls lost 0.18R each after costs (11,902 calls, t −11.8). Live over 16 sessions: longs −0.20R (222 calls), shorts +0.28R (98). The page said this on every card in the same words and in no place for the two sides apart.
- **Judged by sessions, not by calls** (`sideRecord`, `server/market/daypicks.js`): twenty calls of one morning share that morning's market, so the error is worked out with each session as one piece of evidence. "Loses" needs 60 calls over 12 sessions and twice the error; "earns" needs 20 sessions and three times.
- **A side that loses is to watch only.** Its picks stand after the other side's, marked "watch only", on the page, on Home and in the assistant's answers. Its calls are still recorded, so the mark goes when the record earns it.
- **The page**: one strip above the list says what such calls have been worth; a card shows the price, the plan with its odds, the lean, two reasons and what is against it, and the rest on a press. 11,517 → 5,601 px on a phone, 4,263 → 2,756 on a laptop.
- **Looked at and left alone.** The daily check's "opening price range held 64.4% of 70%" counts a day with one stock as much as a day with twenty: of the 141 opens themselves 74% fell inside.

## 12. Positions and Now: the trade first, the rest on a press (30 December 2026, evening)

- **Positions.** Order of the page: what needs attention, one panel per open position, the day in one block, the table, then the goal beside the Loss Shield, the two guards, the coach and the review. The day's figures stood on it three times; the third is gone. How the Loss Shield measures, the Exit Guard's settings (while it is on) and "The stock today" (on a phone) open on a press. Stop, entry, now and target are one row on a phone as well. Later the same evening the guards got their own tab (**Risk**), the coach, charts and log another (**Review**); both exist only on the full page, not in the Desk's dock, and the page never opens on them by itself.
- **The room left today** (`roomToday` in `positionMath.js`, also Home's tile) counts the Loss Shield as well as the risk guard and shows whichever leaves less. `status()` carries the shield's limits in rupees (`shieldDay`), so no screen asks for them separately. Before, both screens said "not set" while the shield was on.
- **Now.** The open positions stand above the market tiles. On a phone each stock of the board is two lines (price and VWAP; the next 15 and 5 minutes) with the early call under them when there is one, instead of a table to push sideways: 3,967 → 2,132 px with a full board. Of the automatic systems only those that need the owner are open, the others fold.

## 13. The holidays of 2027, and a calendar that opens on the coming days (30 December 2026, evening)

- **What was missing.** The server read NSE's list every weekday, and NSE's address still gave 2026 only. From 1 January every weekday of 2027 would have counted as a trading day: on 26 January the switch would have turned on, the learners would have waited for a session that never came, and the January expiry would have been a day out wherever the exchange's contract list was not at hand. The ten weekday closures of NSE's circular CMTR/78111 (22 December 2026) are in the table now; NSE's own list still replaces it when it comes.
- **A year nobody has listed** is no longer "no holidays at all": the four national days, Maharashtra Day, Christmas and Good Friday (worked out) are closed in every year, and the year is still said to be unlisted. The health check warns from 24 December when next year's list is not in.
- **Calendar** opens on the coming days (the next expiry of each exchange, the holidays ahead); expiries, holidays, clocks and the printed calendar are tabs, one press away: 6,426 → 1,126 px on a phone. A holiday is one line, those at weekends share one.
- **AI Engine** opens on what the engine does now; the long read is its last tab. Features not used today are one line instead of twenty rows of zeros.
- **One sign on a button.** Words that bring their own ("+ Add a brain", "Word ⤓") no longer get a second icon.

## 14. The setup's lean counted from the open, and every price on NSE's step (30 December 2026, night)

- **The lean of the Trade setup is judged from where it can be traded.** Its record compared the day's close with yesterday's close, so a gap that nobody could buy counted as a right call. It is now scored from NIFTY's **open** to its close, for the days already written down too (their opens are read back once); only a lean written before 9:15 counts; "proven" needs 40 days. The old way of counting is kept beside it (`fromClose`). The read-only report has it as `setupLean`.
- **Every price on the step NSE trades the stock in** (`server/market/ticks.js`, on the page `src/admin/stock/ticks.js`). The plans of the AI team, the outlook, the day picks, the morning calls, the exit coach, the AI's exit levels and the Advisor still rounded to 5 paise. From ₹1,000 that is often no price at all. An index keeps its 5 paise, and so does a future or an option.
- **An order is put on the step before it is sent** (`TradingService._onStep`). The exchange refuses a price between two steps: a stop-loss at ₹1,200.05 was never an order, and the position stayed open without one. A buy goes down to the step and a sell up, so a limit is never worse than asked and a stop never fires later. The step is Zerodha's own for that stock; when it is not at hand nothing is changed. The ticket says it before the press.
- **Trade setup** opens on an overview (the lean with its record, the stocks that stand out, the AI's review); levels, options, flows, build-ups and delivery each have a tab: 3,746 → 2,186 px on a phone.
- **Advisor**: the board first; a stock with nothing to act on is one line; of one grade the day trades stand before the swings; the records and the method are tabs. Four charts that drew the board a second time are gone: 3,309 → 1,027 px on a phone.
- **The open tab is always on the screen** of a phone (`PageKit`), and the glance charts are one small file for each page (`review/insights/`).

## 15. The Screener and the Desk, and two places where the server stood still (30 Dec 2026, evening)

- **Screener.** Price, change, side of VWAP, turnover against usual, day range and RSI are the first columns of the market board. A phone
  chooses the list from a menu and shows twelve stocks on two lines each; heatmap, 3D and charts are views of the board. 2,721 → 1,635 px.
- **Desk on a phone** (`src/admin/stock/analyzer/DeskParts.jsx`). The stock, its price and its call stay on top; the rest is six parts: Plan,
  Chart, Levels, News, Details, Market. A part is mounted when it is first opened and its readings wait while it is hidden. 8,358 → 2,259 px.
  On a phone the side that waits is one line that opens.
- **Desk on a wide screen.** The key levels stand under the chart, beside the plan (that room was empty). 3,989 → 3,555 px.
- **The event loop.** The live error log named the holders: `horizon._learnDays` unpacked every stock's year of bars in one go (3.4 s, each
  evening and after every start, even with nothing to learn), and `calibrate` graded thirty stocks in one go (2 s, after every start). Now the
  first skips stocks whose bars end before what is asked for, both take a breath after each stock, and a restart does not grade again what was
  graded within twelve hours.
- **The setup's record** takes no lean on a weekend or a holiday and drops the ones it took.
- **The home in parts** (`src/admin/home/HomeParts.jsx`). It opens on Today: the session, the money, the open positions, the indices, what is in
  play, with the next trading day last in trading hours and first outside them. Ideas, Account (with the trading days and exit timing), Market,
  Workspaces and Settings are tabs; a part asks the server for nothing until it is opened. The "Page order" switch went with it.
  Phone 5,592 → 2,350 px, wide 4,660 → 1,500 px.
