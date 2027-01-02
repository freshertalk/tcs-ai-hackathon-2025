# 02b: Server desk support services

Reader 02b, Phase 1. Scope: 18 top-level files in `server/` plus every file in `server/learning/`, `server/paper/`, `server/holidays/` and `server/social/` (6,955 lines, all read in full). Every behaviour claim cites `path:line`; paths are relative to `server/` unless they start with `src/`. "(inferred)" marks anything not read directly.

## 1. Purpose

These are the background services and read-only data builders that sit beside the main market engine. Some run on timers with no page open: the autopilot (playbooks and order proposals), the flight recorder and exit coach (live watch of open positions), the index history and ledger, the level learner, the expiry calendar, the price-alert, discipline, journal-capture and social-feed watchers, the paper trader, the Vinaypedia feed reader and the two holiday syncs. Others only build a view when a route asks: the Watchlist board, the research dossier, the one-stock research view, the per-page AI review and the home briefing.

The most important property for the lead: none of this scope can send, change or cancel a broker order. The autopilot, flight deck, paper trader and desk readers all state this in their headers and the code agrees (section 3.1 has the line proof). Everything that can spend AI credit is guarded either by `wantAi` (an "Allow once" ask), by `ai.guard.autoAllowed()`, or by being limited to the free NVIDIA models.

## 2. File inventory

| File | Lines | Role | Key exports | Imported / called by |
|---|---|---|---|---|
| `autopilot.js` | 633 | Playbooks, scenario watch, proposals, grading, calibration | `Autopilot`, `AutopilotError`, `SECTION`, `COLLECTION`, `sectorOf` | `app.js:106`; tests |
| `risk-gate.js` | 145 | Pure risk checks and position sizing | `gate`, `cleanSettings`, `correlation`, `DEFAULTS` | `autopilot.js:24` only (grep `risk-gate` in server, excluding tests) |
| `flight.js` | 903 | Flight recorder, exit coach host, AI exit opinions and levels | `FlightDeck`, `FlightError`, `COLS` | `app.js:84`; `learn.js` and `desk-readers.js` receive the instance |
| `index-history.js` | 531 | NIFTY/SENSEX history, projections ledger, AI projections | `IndexHistory`, `IndexError`, `INDICES`, `MODEL` | `app.js:109` |
| `watchboard.js` | 319 | Watchlist page figures, tabs, order | `WatchBoard`, `INDEX_TABS` | `app.js:59` |
| `watchindices.js` | 168 | The "Indices" watchlist group (index, world quotes) | `indicesView`, `dailyOf`, `worldKeys`, `INDEX_LIST` | `watchboard.js:15` |
| `learn.js` | 273 | After-close level-hold learner | `LearnWatch`, `SECTION` | `app.js:85` |
| `expiry.js` | 250 | Expiry calendar service (NSE/BSE contract lists) | `ExpiryCalendar`, `NAME`, `BASE` | `app.js:91` |
| `desk-readers.js` | 193 | Read-only functions for TradeAI's agent | `makeDeskReaders`, `readingOf`, `levelRow` | `app.js:108`, used at `app.js:2153` |
| `dossier.js` | 149 | One-stock research dossier | `dossier`, `ladder` | `app.js:100`, used at `app.js:1835` |
| `stock-research.js` | 145 | One-stock events + AI reading | `StockResearch`, `stockEvents`, `phaseOf`, `sig` | `app.js:53`; `page-review.js:8` |
| `page-review.js` | 197 | Per-page AI review (7 pages) | `PageReview`, `PAGES` | `app.js:57` |
| `home-brief.js` | 92 | Market-only briefing input for /vdesk home | `homeBrief`, `breadthOf`, `NOT_READY` | `app.js:58`, used at `app.js:1918` |
| `alert-watch.js` | 89 | Price-alert watcher; also the `nseOpen` clock | `AlertWatch`, `nseOpen` | `app.js:68`; `flight.js:37`; `discipline-watch.js:14`; `trading/livebook.js:24` |
| `social-watch.js` | 88 | Timer for the social feed | `SocialWatch`, `EVERY_MS` | `app.js:83` |
| `journal-capture.js` | 88 | Reads today's Kite trades into the journal | `JournalCapture`, `captureWindow` | `app.js:111` |
| `discipline-watch.js` | 70 | Timer that asks trading for the day's discipline standing | `DisciplineWatch` | `app.js:69` |
| `learning/service.js` | 457 | Vinaypedia: library, official RSS updates, notes, AI lessons | `LearningService`, `SOURCES`, `READING`, `AREA_READING`, `AREA_RULES`, `classify`, `KINDS`, `MY_OWN` | `app.js:76` |
| `paper/service.js` | 435 | Paper trading with play money | `PaperService`, `PaperError`, `sizeTrade`, `summarize`, `setupId`, `SECTION`, `DEFAULTS` | `app.js:50` |
| `paper/findings.js` | 72 | Slice statistics and "findings" text | `findingsOf`, `stats`, `windowOf`, `MIN_TRADES`, `MIN_T` | `paper/service.js:27` |
| `holidays/service.js` | 150 | Nasdaq Trader (US) holiday sync | `HolidayService`, `NASDAQ_URL` | `app.js:41`; started `index.js:48` |
| `holidays/nse-service.js` | 274 | NSE trading-holiday sync, feeds the one calendar | `NseHolidayService`, `NSE_API_URL`, `NSE_PAGE_URL` | `app.js:42`; started `index.js:52` |
| `holidays/nse.js` | 116 | Strict parser of NSE holiday JSON | `parseNseHolidayMaster`, `parseNseDate`, `cleanName`, `weekdayOf` | `nse-service.js:22` |
| `holidays/nasdaq.js` | 87 | Strict parser of the Nasdaq Trader page | `parseNasdaqTrader`, `parseUsDate` | `holidays/service.js:14` |
| `social/service.js` | 468 | Source list, polling, AI organising, brief, signal | `SocialService`, `PRESETS` | `app.js:80` |
| `social/feeds.js` | 216 | RSS/Atom, Google News, YouTube, Reddit, X readers with SSRF guard | `readSource`, `parseFeed`, `cleanValue`, `feedUrl`, `privateAddress`, ... | `social/service.js:25`; `learning/service.js:23` |
| `social/extract.js` | 347 | Rules-only reading of headlines: stocks, sectors, tone, impact; aggregate and brief | `enrich`, `aggregate`, `readingOf`, `deskBrief`, `toneOf`, `stories`, ... | `social/service.js:26`; `app.js:82` (`readingOf`) |

## 3. How each feature works today

### 3.1 Autopilot (`autopilot.js`) and the risk gate (`risk-gate.js`)

**Can it ever send an order? No. Proof from the code:**
- The only broker object it holds is `this.trading`, and the only two methods it calls on it are `trading.positions()` (`autopilot.js:205`) and `trading.riskStatus()` (`autopilot.js:211`). A grep of the file for `placeOrder`, `order(`, `modify`, `cancel` finds no call; the market object is used only for `intradayPlan`, `daily`, `quotes`, `minuteBarsBetween`, `derivatives`, `watchlist`, `mode`.
- The proposal record stores a `ticket` object (`autopilot.js:408`) with symbol, side, MIS product, quantity, price and plan. It is data only; it is written with `this._save(rec)` (`autopilot.js:411`). The page's Review button opens the order ticket pre-filled and the trader confirms (stated in the header, `autopilot.js:9-12`, and in the Telegram text, `autopilot.js:413`).
- `decide(id, action)` accepts only `"opened"` or `"ignored"` (`autopilot.js:194`) and refuses a blocked proposal (`autopilot.js:195`); it only stamps `response` on the record (`autopilot.js:196`).
- The route that calls it, `POST /api/admin/autopilot/proposals/:id/:action` (`app.js:1387`), is superadmin-only.

**Universe.** The followed stocks are the market watchlist, de-duplicated, filtered to a symbol pattern, minus `DEMO*` and the owner's exclude list, capped at `MAX_UNIVERSE = 20` (`autopilot.js:150-159`).

**Morning preparation (the "playbook").** From 8:45 AM until 3:00 PM IST, every 10 minutes (`autopilot.js:579`), `_prepare(symbol, true)` runs for each stock (`autopilot.js:237-260`): it asks `market.intradayPlan`, loads daily candles up to the plan's `nextSession`, classifies the regime (`regimeOf`), reads events for the date (automatic events plus the owner's custom ones, `autopilot.js:142-147`), computes the day-range in rupees, and builds scenarios (`buildScenarios`, in `market/scenarios.js`). A prepared record is reused for 10 minutes unless forced (`autopilot.js:241`). The scenario maths lives in `market/scenarios.js` (another reader).

**Watching.** `watch()` (`autopilot.js:327-371`) runs on every 30-second tick but only when: autopilot is on, today is a trading day per `market/nse-holidays`, the clock is 9:30 to before 3:20 PM, and the market is in Kite mode (`autopilot.js:332-333`). It reads live quotes for the universe, and for each entry scenario evaluates its trigger. One-minute bars are fetched only when some trigger level is within 1.2% of price, or at exactly 9:30 (`autopilot.js:345-349`). Bars are cached 45 seconds and the still-forming minute is dropped so a "hold" is judged on closed minutes (`autopilot.js:311, 320`). The opening range is computed once per symbol from the 9:30 bars and kept in the day's state (`autopilot.js:351-354`). A scenario that returns `triggered` for the first time that day is recorded in `state.fired` and turned into a proposal (`autopilot.js:361-365`).

**Proposing and gating.** `_propose` (`autopilot.js:373-417`) reads positions and the risk guard's standing, builds a correlation function from daily closes, calls `gate(...)`, then adds two more refusals: the setup is "paused" if its last proposals lost money (`autopilot.js:380`), or its size factor is zero (`autopilot.js:381`). The record has a 30-minute `expiresAt` (`autopilot.js:386`; nothing in this file enforces the expiry (verified by search for `expiresAt`: it is only written)), status `new` or `blocked`, the ticket (only when allowed), and `outcome: null`. A Telegram text is sent for allowed proposals when `notify` is on (`autopilot.js:412-415`).

**What the risk gate checks** (`risk-gate.js:71-143`). Pure function, order of checks:
1. Hard blocks (any one refuses, quantity 0): entry and stop not a valid trade (`:87`); capital not set (`:88`, capital default is 0, so until the owner enters capital every proposal is blocked); the risk guard has locked the day (`:89`); an announcement window `events.avoidNew` (`:90`); first target pays less than `minRR` (default 1.5, `:91`); `proposalsToday >= maxProposals` (default 6, `:92`); already holding the stock on that side (`:93-94`); the guard's open-position room is 0 and the stock is not already held (`:95`).
2. Size: risk budget = capital x riskPct% x sizeFactor (default risk 0.5%, `:99-101`). Cuts: position value capped at `maxPositionPct` of capital (25%, `:104-108`); sector value capped at `maxSectorPct` (35%, skipped when sector is "Other", `:110-114`); total gross exposure capped at `maxGrossPct` (150%, `:116-120`); halved when a held stock on the same side has 60-day return correlation >= 0.8 (`:122-134`). A warning (not a cut) for an opposite-side correlated holding, and for a losing day (`:132, :135`).
3. Result: if quantity is under 1 it blocks (`:136-139`). The gate can only reduce or refuse, never raise (header, `:14`).
The header advertises a "thin cushion to the loss limit" warning (`risk-gate.js:12`) but no such check exists in the function body (verified by reading `:71-143`).

`cleanSettings` clamps every setting to fixed limits (`risk-gate.js:26-40`): risk 0.05 to 2%, position 1 to 100%, sector 5 to 100%, gross 10 to 500%, minRR 1 to 5, proposals 1 to 30.

**Correlation** (`risk-gate.js:43-62`): Pearson on the last 60 daily simple returns, `null` with fewer than 20 pairs.

**Grading.** `grade()` (`autopilot.js:421-467`) takes every non-blocked proposal without an outcome and walks the 1-minute bars from the proposal's creation to the broker's square-off (`squareOffAt` with default `cas: true`, i.e. the earliest, closing-auction time of 3:12 PM per `market/session.js:72`). For each bar: stop if the low (long) or high (short) touches the stop, target 1 if touched; a bar that touches both counts as a stop (`autopilot.js:440-446`). Otherwise, after the square-off minute or on a later day, it closes "time" at the last bar's close (`autopilot.js:453-458`). Result in R = (gross move minus 0.1% of entry as cost) / risk per share (`autopilot.js:460-461`, `COST_PCT = 0.1` at `:40`). It grades every proposal whether or not the trader took it. Only target 1 is ever graded; targets 2+ are ignored.

**Learning and pausing.** `relearn()` (`autopilot.js:470-500`) recomputes win rate, average R, total R and profit factor overall and per scenario id, writes `autopilot/learn.json`, and marks a scenario paused when it has at least `PAUSE_AFTER = 12` settled proposals and the last 12 average below -0.15R (`autopilot.js:486`). When there are 8 or more graded proposals, a few lines are written into the shared trading-skills file under the section "What the autopilot has measured" (`autopilot.js:502-511`, `:492-497`), which every AI feature reads.

**Calibration.** `recalibrate()` (`autopilot.js:525-541`) loads daily candles for the universe plus NIFTY 50 (max 30), calls `calibrate(series)` from `market/calibrate.js` and stores `autopilot/calibration.json`; it runs after 3:45 PM or on non-trading days, at most every 12 hours (`autopilot.js:596-599`), and only in Kite mode.

**Clock** (`autopilot.js:569-609`, `start` `:611-625`): one `setInterval` of 30,000 ms, one tick at a time (`_busy`), `unref`ed. Per tick: prepare (every 10 min, 8:45 to 15:00), watch and grade (9:30 to 15:20), extra grade from the square-off minute to 17:00, recalibrate, and at exactly minute 20:00 delete proposals older than 200 days (`autopilot.js:601-608`; this only fires if a tick lands in that exact minute).

**Failure and closed market.** With Zerodha not in Kite mode, `watch()` returns early and `tick()` skips preparing. A failing prepare for one stock is swallowed ("no playbook today", `autopilot.js:584`). Errors in a tick land in `_lastError` (`autopilot.js:617`).

### 3.2 Flight recorder and exit coach (`flight.js`)

The class `FlightDeck` watches open cash-segment positions and records them. It never places orders: its own header says so (`flight.js:30-32`) and the code only calls `trading.status/positions/trades` and `trading.journal.*` (`flight.js:236, 246, 292-293`). Exit "buttons" on the board only open the ticket (stated, `flight.js:30`).

**What it stores and when.**
- **One record per IST day**, `flight/DATE.json`, with `flights` keyed `SYMBOL-PRODUCT-entryAt`. Each flight holds identity, `snaps` (CCTV frames), `events`, `ai` (AI opinions) and `levels` (AI level sets) (`flight.js:303`). Written via `docs.write` in `_save` (`flight.js:163-178`), at most every 60 s when dirty (`SAVE_MS`, `flight.js:875-878`), on landing (`flight.js:333`), on day roll (`:157`), after the close if dirty (`:845`) and on `stop()`.
- **Frames** (`snaps`): one row every 15 s per position (`SNAP_MS`, `flight.js:485-491`) with `[time, last, bid, ask, buyersPct, bookPressure, exitPressure, stateRank, pnl]` (column names `COLS`, `flight.js:62`); capped at 2,400 frames per flight (`MAX_SNAPS`, `:61`). 2,400 x 15 s = 10 hours, so effectively a full day.
- **Events**: entry, size change, each change of signal, level reached, alert sent, AI opinion, AI levels, exit; max 300 per flight (`flight.js:179-186`).
- **Index** `flight/index.json` lists days; only the last 180 days are kept and older day files deleted (`KEEP_DAYS`, `flight.js:168-173`).
- **Settings** `flight/settings.json`: `aiMode` (`change`, `ask`, `off`), `aiDailyCap` (default 30, max 300), `notify`, and today's AI count (`flight.js:116-143`).
- **AI level record** `flight/ai-levels.json`, last 400 scored rows (`flight.js:777`).

**Watch loop.** `start()` subscribes to the market's tick stream and sets `setInterval` every 2,000 ms wrapped in `guardedTick("flight", ..., { ms: 2 min })` so a stuck round is released (`flight.js:881-892`). Inside `tick()` (`flight.js:837-879`):
- Outside NSE hours (`nseOpen`: Monday to Friday, 9:15 to 15:30, no holiday check, `alert-watch.js:17-22`): positions are re-read every 30 s only while some slot remains, the file is saved, and after the close, every 10 min, the day's AI level sets are scored (`settleLevels`).
- During hours: positions are read every 10 s (`POS_MS`), market-wide inputs every 30 s (`MKT_MS`), per-position inputs every 25 s (`CTX_MS`): 1-minute bars since 9:15, the desk's verdict (levels ladder, live call), the Live Pulse, 30 daily candles, the news (`flight.js:338-383`). A look without the stream is made with a quote when the stream is down or silent for 4 s (`flight.js:866-872`).
- On each streamed tick, at most four looks a second per position (`LOOK_MS = 250`), `_look` runs `coach(...)` from `trading/exitcoach.js` and sets a signal HOLD, TIGHTEN, BOOK PART or EXIT NOW; each look is emitted as event `pos`, which `app.js:1453` pushes to the Live board over SSE (`/api/admin/flight/stream`, `app.js:1469`).
- A position that opens a flight gets `followBook` (the five-level order book) from the market (`flight.js:309`) and the entry time from the journal's first fill (`flight.js:291-298`).
- The exit price recorded on landing is an estimate: the day's average sell/buy price when within 3% of last, else last (`flight.js:323-327`). It is not the broker's realised figure and ignores charges.

**Alerts.** When the signal steps up, `_escalated` emits `escalated` (once a minute per position and state, `flight.js:521-525`), which `app.js:1456` turns into a popup notice. EXIT NOW also goes to Telegram/WhatsApp once per position per 10 minutes when `notify` is on (`flight.js:526-533`). Reaching an AI target sends a "reminder, nothing was traded" message (`flight.js:508-513`).

**AI use (guarded).** Two AI jobs, both on `ai.exitAdvisor`: `askAi` (second opinion) and `researchLevels` (exit levels chosen by id from the desk's level map, then verified by `verify` in `trading/exitlevels.js`). The automatic ones go through `wantAi(...)`, which turns the wish into an ask the owner can allow (`flight.js:535, 864`), and also require `ai.guard.autoAllowed()` (`flight.js:552, 672`). Limits: auto opinion once per position per 5 min, manual once per 30 s (`flight.js:554`); auto level research per position at most every 10 min, 3 min after an event, 60 s on request (`LVL_*`, `flight.js:55-58`), no research in the last 10 minutes to square-off (`flight.js:643`); one shared daily cap (default 30) for both (`flight.js:553, 673`). Cached answers do not count (`_countAi`, `flight.js:591-597`). Verified levels are published to the shared research store (`flight.js:730-736`).

**Scoring AI levels.** After 3:30 PM (`close = DATE 10:00Z`, `flight.js:751`), `settleLevels(date)` replays 1-minute bars from the first set's time and records for each set which came first, target 1, target 2 or stop (`settle` in `trading/exitlevels.js`), appending rows to `ai-levels.json` (`flight.js:759-775`).

**Board.** `board()` returns positions, derivatives positions not flown (`other`), landed flights, market inputs, settings, level record (`flight.js:806-833`).

### 3.3 Index history and ledger (`index-history.js`)

- **History**: daily candles for NIFTY 50 (NSE) and SENSEX (BSE) via `market.indexDaily`, stored as `indices/candles-ID.json` (`index-history.js:28-32, 133-165`). A copy is "fresh" for 20 minutes in market hours (weekday 9:15 to 15:35, no holiday check), or until the next close; a copy fetched before 3:35 PM today is stale after 3:35 PM (`:109-120`). A top-up re-reads from 10 days before the last saved day (`:152`). In demo mode two synthetic series stand in and are never put in the ledger (`:138-141, 191`). If Kite is down, the saved copy is returned marked stale (`:145-148, 162`).
- **Analysis**: `analyze(candles, {today})` from `market/indices.js` (not read here), cached while the series is unchanged (`:168-178`).
- **Ledger** `indices/ledger.json`, max 800 items (`:38, 185-187`): the desk's projection for the current month and year is frozen the first time `view()` is called for it, with the data it was made from `pj.base0` (`:190-227`); entries are never rewritten except to add the actual close and score (`_settle`, `:230-256`: `actual`, `actualPct`, `dirHit`, `signHit`, `in68`, `in90`, `errPct`, `naivePct`). `_ledgerView` aggregates with `scoreRows` (`:258-272`).
- **AI projections** (`askAi`, `:411-483`): needs `ai.indexAi`; manual calls limited to one per index and horizon per 3 hours (`:36, 428-429`), daily cap 12 (`:37, 417`). The answer is checked against the index's own volatility: refused if a close, low or high is not numeric, the range does not contain the close, or the close is outside the 98% volatility band (`_check`, `:389-405`); a wider range is clipped; a range under half the desk's 68% width is marked overconfident (`:401-402`). A refused answer is still stored with `status: "refused"` (`:474`).
- **Timer**: `setInterval` 10 min (`:517-523`). After 15:40 on weekdays, once per day, both indices are refreshed (`:492-495`). The month projection runs by itself only in the first 7 days of the month, the year projection only in January up to the 10th, from 8:45 AM, when `aiAuto` is on, through `wantAi` (`:496-513`).

### 3.4 Watchlist board (`watchboard.js`, `watchindices.js`)

`WatchBoard.view()` (`watchboard.js:261-316`) returns, for the chosen tab, one row per stock: Zerodha quote, the desk's daily reading (score, label, RSI, 52-week high/low, average volume, set-ups, warnings via `market/analyze.summarize`), NSE delivery (from the `delivery` store), near-month futures open interest, and the trade setup's build-up tag. Details:
- **Tabs** (`groups()`, `:68-88`): "Indices" first, then the owner's own Kite lists, then up to 26 NSE index tabs (`INDEX_TABS`, `:25-33`); "Top Gainers" and "Top Losers" of the NIFTY 100, 20 each, ranked on each read by change from previous close (`:34-38, 281-292`). Tab order and per-group stock order are saved in one global doc `market/watchgroups.json` (`:21, 91-102`), shared by every admin (verified: no per-user key).
- **Quotes**: groups over 100 stocks fetch quotes directly in batches of 400 through `market._call` (a private method) and are shared 3 s (`:132-145`).
- **Daily reading**: computed only for the 50 stocks on screen (or those named in `show`) (`PAGE = 50`, `:19, 294`); a year of candles (420 days via `historyLite`, or by futures token) is read in the background one after another on a single promise chain, and the response waits at most 2.5 s (`WAIT_MS`, `:20, 147-169, 298`); the result is cached 60 s per symbol (`SLOW_MS`, `:17, 179-211`); today's bar moves with the live quote (`:187-191`).
- **Open interest**: the near-month future of each on-screen stock is quoted, cached 3 s (`:214-238`).
- **Failures**: each part is wrapped; a failed part is named in `failed` and the cell is null (`:268-275`).
- **Indices group** (`watchindices.js:108-166`): 32 NSE/BSE index symbols and five world gauges (GIFT NIFTY, USDINR, crude, gold, silver), quoted in one call, with 1-week, 1-month, 1-year moves, 50/200-day averages, 52-week range, RSI and the desk's score, a year of history per row, 2.5 s wait. World contracts are the near-month futures; they get no 52-week or yearly figures (`dailyOf(..., full=false)`, `:96-97`).

### 3.5 Level learner (`learn.js`)

- **When**: weekdays from 3:40 PM IST, a tick every 60 s (`learn.js:259-265`), then at most one run per 10 minutes (`:251`) until the day is studied and nothing earlier is missing (`:253`). Requires Kite mode (`:254`). Weekday test ignores holidays (`:40-43`).
- **What**: for each of up to 30 symbols (stocks the flight recorder filmed, stocks in the journal for that day, the watchlist; `:110-130`), the day's 9:15 to 3:30 1-minute bars (needs at least 60 bars) and daily candles go to `studyDay` in `trading/levellearn.js`, which counts held-or-broke for each level kind. Per-day record `learn/levels/DATE.json`; index `learn/index.json`; run log `learn/runs.json` (30 runs) (`:26-29, 133-173, 238-241`).
- **Sum**: last 60 studied days are added up into `learn/levels-summary.json` (`:30, 176-195`) and its lessons are written into the trading-skills file section "What the desk has measured" (`:34, 186-189`). Old days beyond 120 are deleted (`:31, 165-170`).
- **Backfill**: up to 3 earlier unstudied days per run, looking back 21 days (`BACKFILL`, `_missing`, `:197-207, 234`).
- **Used by**: the flight deck's level map (`flight.js:400`), desk readers (`desk-readers.js:152, 188`), TradeAI via `ai.tradeai.desk`, and the page `ResearchPanel.jsx` through `GET /api/admin/learn`.
- **Cost**: arithmetic only, no AI (`learn.js:9-10`).
- **Definition of held** (`learn.js:96`): the price fell back one step (2.5 x the stock's average 1-minute range) before closing half a step beyond the level.

### 3.6 Expiry calendar (`expiry.js`)

Reads two public CSV files, `https://api.kite.trade/instruments/NFO` and `.../BFO` (`expiry.js:23, 73-85`, 90 s timeout, parsed by `X.parseList` in `market/expiry.js`). Schedule: first read 20 s after start, then a check every 10 min whether a read is due (`:235-242`): due when the last attempt is at least 30 min ago and either nothing was ever read, the last good read is 12 h old, or it is past 8:00 AM IST and the last good read was before 8:00 AM that day (`:210-220`). After a read it recalculates the whole calendar, compares against the previous one and records changed dates and weekday changes (max 40 kept, `:121-148`); `fingerprint()` drives the live topic `expiry`. From 24 December the calendar runs to the end of next year (`X.horizon`, noted `:15`). If a read fails the last good list stays (`:111-115`). With no `fetchImpl` (tests, previews) nothing is fetched (`:90`).

### 3.7 Desk readers, dossier, one-stock research, page review, home brief

- **Desk readers** (`desk-readers.js:95-191`): five read-only functions for TradeAI: `reading` (calls `flight.sync()` then formats the board's positions, `:97-103`), `tape`, `levels`, `lab`, `learned`. Not exposed to any page directly.
- **Dossier** (`dossier.js:50-147`): fans out to the quote (5 s deadline), consensus (12 s), horizon forecaster (10 s), evidence desk (14 s), early calls (10 s), live verdict (10 s), daily analysis (12 s) and market context (8 s) in parallel, each through `within()` which turns a timeout or error into a named "missing" entry (`:24-35, 54-63`). Then trade-setup tags, delivery (10 sessions), habits, news, and the world forecast (8 s) are added. No AI is called. No caching: every request recomputes. Route `GET /api/admin/market/dossier/:symbol` (60 per minute, `app.js:1845`).
- **Stock research** (`stock-research.js`): for one symbol it returns the stock's events (exchange expiries and the owner's custom events within 30 days, `:25-45`), the owner's own history (counts only to the AI, `:94-98`) and a stored AI reading. When no reading exists for the stock, day and session phase (`pre` before 9:15, `open` to 3:30, `post`; `:18-22`), and the free model choice is available, a reading starts automatically as a side effect of the GET (`:111-117`), with a 30-minute retry gap on failure (`:12, 110`). A paid or chosen model runs only on a press (`analyse`, `:136-142`). Stored in `research/stock-ai`, keeping 80 (`:10-11, 64-70`).
- **Page review** (`page-review.js`): same pattern for seven pages `advisor, screener, setup, positions, calendar, daypicks, home` (`:14`), stored in `review/pages` keeping 60 (`:10-11`). `_board(page)` builds what the AI reads: the advisor edge board, the screener's top 30 and bottom 30 of an index, the setup brief, the day-picks brief, calendar expiries/holidays/owner stats, or the signed-in person's own account (positions, holdings, order statuses, funds, risk rules, `:91-113`). The owner's own record per stock (counts and habits) is attached (`:132-139`).
- **Home brief** (`home-brief.js:48-90`): market-only inputs for the /vdesk home briefing: tide and sectors, NIFTY 500 breadth with top 8 gainers and losers, Stocks of the Day, the morning setup, news mood, next expiries. Fails with 409 if neither context nor breadth can be read (`:57`).

### 3.8 Watchers with no page open

- **Price alerts** (`alert-watch.js`): every 15 s (`:14, 40-42`), only 9:15 to 3:30 on weekdays and Kite mode; reads quotes for up to 100 symbols with waiting alerts, fires via `market.fireAlert` (idempotent: "a page saw it first" is skipped), sends a Telegram text (`:56-86`). Alerts are site-wide, not per user (`market.alerts()`).
- **Discipline watch** (`discipline-watch.js`): the header says every 15 s (`:4, 16`) but `app.js:1203` constructs it with `every: 5000`, so the real period is 5 s. It calls `trading.disciplineStatus()` and does nothing else itself (`:58`); reminders are sent from the trading service.
- **Journal capture** (`journal-capture.js`): every 5 min (plus a first read 20 s after start), Monday to Friday from 9:10 AM to midnight (`:14-22, 37-46`) when Kite is authenticated: reads today's trades, adds new fills to the journal, asks Zerodha for charges of up to 100 unpriced orders, marks the day captured, saves a P&L snapshot (`:58-85`). Exists because Kite exposes only the current day's trades (`:4-6`).
- **Social watch** (`social-watch.js`): every 30 s plus a first look at 5 s; calls `social.poll()` then `social.process()` then maybe a brief (`:29-69`). The AI brief is rewritten only if AI is on, `aiBriefAuto` is on, the last brief is at least 30 min old and at least 5 new AI-read items (3 for the first brief) have come (`:14-16, 71-85`).

### 3.9 Social service (`social/`)

**Since 2 January 2027 this is the news hub; `81-the-news-hub.md` describes it. What follows is the state before it.**

- **Sources** (`social/service.js`): up to 80 sources of kinds `rss`, `google`, `youtube`, `reddit`, `x`; minimum minutes between reads of one source: RSS 3, Google 5, YouTube 10, Reddit 5, X 15 (`MIN_EVERY`, `:35`). Fresh install default: the 6 presets marked `on` (3 Google News searches, Economic Times, Mint; `:40-61, 87`). Settings in `social/settings.json`; the X bearer token is stored encrypted via `secrets` and never returned (`:95-103, 154-167`).
- **Polling** (`:230-275`): due sources are read three at a time; items are de-duplicated by hash of type plus key and by normalized title per source within one day; anything older than 4 days is skipped; max 800 items kept for 4 days (`KEEP_ITEMS`, `KEEP_MS`, `:31-32`). Each new item gets the rules' reading (`enrich`). New items emit `items`, which `app.js:1288` pushes over `/api/admin/social/stream`.
- **Reading** (`social/extract.js`): symbols from company-name aliases, the NSE instrument list, `$SYM`/`#SYM`/`NSE:SYM` and upper-case tokens (common-word symbols only when followed by "shares/stock/ltd/qN", `:79-95`); sectors by keyword lists (16 sectors, `:10-27`); an event class by first matching keyword list (`:30-40, 110-116`); tone by weighted word counts with a 30-character negation look-back (`toneOf`, `:150-186`); relevance score and impact (`:119-134`). Aggregation weights each item by `0.5^(age/6h)` times impact weight 3/2/1, mood = weighted mean x 100, label Positive >= 20, Negative <= -20, else Mixed (`:210-264`). Same story across sources is merged when 60% of title words match (`stories`, `:275-297`).
- **AI use** (`process`, `:300-331`): `needsAi` selects items only if they matter (name a stock you hold or track, or high impact) and are unclear (`:283-293`). Hourly budget `aiPerHour` default 4 batches of 8 (`:87, 308-322`). Automatic AI reading is held unless `ai.guard.autoAllowed()` or a click happened (`:305`), so by default only the rules read. The AI brief is a button (`brief`, `:384-403`, kept 20 min) unless `aiBriefAuto`.
- **Output**: `signal()` (mood, radar, sectors, alerts; needs at least 3 items; `:409-428`) feeds TradeAI, the NSE forecast and flight context; `forSymbol` (`:431-449`) feeds flight and the dossier; `digest` feeds the home briefing and the Social page.
- **Feeds** (`social/feeds.js`): honest User-Agent (`UA`, `:11`), conditional GETs with ETag/Last-Modified (`:197-201`), 15 s timeout, SSRF guard that resolves the host and refuses private, loopback, link-local and CGNAT ranges on every redirect hop (`:119-154`); X through `api.x.com/2` with the owner's bearer token, 10 posts per read, retweets and replies excluded (`:172-193`).

### 3.10 Vinaypedia (`learning/service.js`)

- **Library**: the knowledge base's pages and areas from `market/knowledge` (`:204-209`), plus a hard-coded official reading list of 17 links (`READING`, `:49-67`) mapped to areas (`AREA_READING`, `:71-94`).
- **Official updates**: every 6 hours (and once at start), RSS from NSE circulars, SEBI, Zerodha Z-Connect, Zerodha Varsity and RBI press releases (`SOURCES`, `:40-46`; `start`, `:344-348`), at most 80 items per source, keeping 300 items not older than 120 days (`:33-35, 317-321`). Filing is by regex rules into 14 areas, with a separate "is this about intraday trading" flag (`AREA_RULES`, `:100-133`). All stored items are re-classified on every run (`:313-316`).
- **AI**: lessons per area (click) and a digest of intraday updates. When new NSE/SEBI circulars that matter arrive, at most once per day, an "Allow once" ask is raised through `wantAi` (`:324-338`). Notes: owner-written learnings, 2,000 max, each edited by its author or a superadmin (`:230-259`).
- **Collections**: `vinaypedia/notes.json`, `updates.json`, `lessons.json`, `digest.json` (`:26-29`).

### 3.11 Paper trading (`paper/`)

- A separate system: no broker or trading service is loaded (header `paper/service.js:18-20`; imports are `crypto`, `fs`, `path`, `./findings`).
- **Live**: in auto mode, every minute between 9:20 and 15:31 on weekdays (`isHoliday` is not supplied by `app.js:1485`, so holidays are not skipped, though a holiday yields no trades because the replay date will not equal today) it replays the live call on today's 5-minute bars for up to 15 symbols (`liveStep`, `:243-270`; `tick`, `:370-402`) and replaces the day's list each time (not incremental, `:267`). Each trade is sized: risk = capital x risk% (defaults capital 1,000,000, risk 1%, cost 0.1%), quantity = min(risk / risk-per-share, capital / entry), at least 1 (`sizeTrade`, `:62-71`, `DEFAULTS` `:33`). At 3:40 PM the day is finalised into the ledger (max 3,000 rows, `:32, 273-281`).
- **History**: after 3:40 PM (until 8 PM) once a day, a replay over the last N sessions (default 20, 5 to 60) per stock (`_runHistory`, `:300-341`).
- **Setup id**: a SHA-1 of the content of five market engine files plus the cost, so any deploy that changes `market/replay.js`, `verdict.js`, `intraday.js`, `analyze.js` or `indicators.js` starts a fresh count (`setupId`, `:48-59`).
- **Findings** (`paper/findings.js`): ten fixed slices (all, long, short, with or against daily trend, three entry windows, long-with, short-with). A slice becomes a finding when it has at least 30 trades and |t| >= 2 where t = mean/(sd/sqrt(n)) (`:10-11, 17-25, 52-70`). The text, including "keep taking them at full planned size" or "skip them or take them at half size", is rewritten into the shared trading-skills section "Paper-test findings" after each history run (`paper/service.js:351-365`).

### 3.12 Holiday services (`holidays/`)

- **NSE** (`nse-service.js`): fetches `https://www.nseindia.com/api/holiday-master?type=trading` with a browser-like User-Agent (`:25-27, 146-156`), 20 s timeout, 2 MB cap. The parser is strict: JSON object, segment `CM`, dates in `DD-Mon-YYYY` with matching weekday, ascending, 5 to 40 per year (`nse.js:44-67, 79-114`); a failure never overwrites the good copy (`:192-195`). Accepted lists are handed to `market/nse-holidays.setOfficial` (`:89-95`), which is the single trading-day calendar used across the site. A schedule: after 3:30 PM IST Monday to Friday, once per day, up to three tries an hour apart; at start it reads only when there is no copy (`dailyDue`/`tickDaily`/`start`, `:211-256`), look every 60 s. A date change is logged, kept (20), and published as live topic `holidays` (`app.js:237`). File `nse-holidays.json` in the data directory (written with `fs`, not through the docs store).
- **Nasdaq Trader** (`service.js`): the US calendar from `nasdaqtrader.com`, every 6 hours plus once at start (`:128-132`), parsed strictly (`nasdaq.js`); file `holidays.json`. Served together with NSE's list on `GET /api/admin/stock/holidays` (`app.js:907`).

## 4. Interfaces

### 4.1 HTTP routes served from `app.js` for these services

All handlers are in `server/app.js`. "Admin" is `requireAdmin`, "Super" is `requireSuper`, "Trader" is `requireTrader`.

| Method and path | Guard | Handler line | Response |
|---|---|---|---|
| GET `/api/admin/autopilot` | Admin | 1379 | `autopilot.board({withAccount: superadmin})`: on, watching, universe, settings, proposals (superadmin only), learned, calibration, events, custom events, lessons |
| GET `/api/admin/autopilot/playbook/:symbol` | Admin, 120/min | 1380 | playbook: regime, script, scenarios with status and learned record, events, sizing (superadmin) |
| PUT `/api/admin/autopilot/settings` | Super | 1381 | `{settings}` |
| POST `/api/admin/autopilot/events` and DELETE `.../events/:id` | Super | 1382-1384 | `{event}` / ok |
| POST `/api/admin/autopilot/proposals/:id/:action` | Super | 1387 | `{proposal}` (action opened or ignored) |
| POST `/api/admin/autopilot/recalibrate` | Super, 8 per 10 min | 1389 | board with account |
| GET `/api/admin/flight` | Super | 1418 | `flight.board()` |
| POST `/api/admin/flight/sync` | Super | 1419 | board |
| POST `/api/admin/flight/ai` | Super | 1420 | `{opinion, settings}` |
| GET and PUT `/api/admin/flight/settings` | Super | 1421-1422 | settings |
| GET `/api/admin/flight/days` | Super | 1423 | `{days}` |
| POST `/api/admin/flight/levels` | Super | 1425 | `{levels, settings, record}` |
| GET `/api/admin/flight/day/:date` | Super | 1426 | day record (after settling AI levels) |
| GET `/api/admin/flight/stream` | Super, max 30 streams | 1469 | SSE events `board` and `pos` |
| GET `/api/admin/learn` | Admin | 1431 | level table, findings, status |
| POST `/api/admin/learn/run` | Super | 1432 | run record |
| GET `/api/admin/indices` | Admin | 1558 | `indices.view(id)` |
| GET `/api/admin/indices/compare`, POST `.../refresh` | Admin | 1569-1570 | compare / refreshed view |
| POST `/api/admin/indices/ai`, PUT `.../settings` | Super | 1571-1572 | `{entry, settings}` / settings |
| GET `/api/admin/market/watchgroups`, PUT same | Admin | 1755-1756 | tabs / saved order |
| GET `/api/admin/market/watchboard` | Admin, 600/min | 1758 | rows for a group |
| GET `/api/admin/market/expiries`, POST `.../expiries/refresh` | Admin | 1894, 1973 | calendar view |
| GET `/api/admin/market/dossier/:symbol` | Admin, 60/min | 1845 | dossier |
| GET `/api/admin/research/stock/:symbol`, POST `.../ai` | Admin | 1970-1971 | events, history, AI reading |
| GET and POST `/api/admin/review/:page`, `/api/admin/review/positions` | Admin / Trader | 1966-1969 | review with AI |
| GET `/api/admin/paper`, PUT `.../settings`, PUT `.../auto`, POST `.../history`, `.../live`, `.../reset` | Admin | 1495-1506 | `paper.status()` |
| GET `/api/admin/social`, `/feed`, `/digest`, `/symbol/:symbol`, `/stream`; POST `/refresh`, `/brief`; PUT `/settings`, `/creds`; POST/PUT/DELETE `/sources` | Admin for reads, Super for settings, sources and creds | 1310-1330 | per name |
| GET `/api/admin/learning`; POST `/notes`, PUT and DELETE `/notes/:id`, POST `/refresh`, `/lessons`, `/digest` | Admin | 2172-2178 | per name |
| GET `/api/admin/stock/holidays`, POST `.../holidays/refresh`, `.../holidays/nse/refresh` | Admin, 6 per 10 min | 907, 925, 930 | both lists |
| GET `/api/admin/market/alerts/watch`, `/api/admin/trading/discipline/watch` | Admin | 1170, 1205 | watcher status |

### 4.2 Timers and schedulers

| Service | Period | Where |
|---|---|---|
| Autopilot tick | 30 s (prep every 10 min from 8:45, watch 9:30 to 15:20, calibrate after 15:45 every 12 h, purge at 20:00) | `autopilot.js:613-623`, `:569-609` |
| Flight tick | 2 s guarded (2 min heal); positions 10 s; context 25 s; market 30 s; frames 15 s; save 60 s; look 250 ms; SSE heartbeat 15 s in `app.js:1467` | `flight.js:49-54, 881-892` |
| Index history | 10 min | `index-history.js:517-523` |
| Level learner | 60 s (study retry 10 min) | `learn.js:259-265, 251` |
| Expiry calendar | 10 min; first at 20 s | `expiry.js:235-242` |
| Alert watch | 15 s | `alert-watch.js:14` |
| Discipline watch | 5 s (as built) | `app.js:1203` |
| Social watch | 30 s; first at 5 s | `social-watch.js:14, 36` |
| Journal capture | 5 min; first at 20 s | `journal-capture.js:15, 44` |
| Paper tick | 60 s | `paper/service.js:404-414` |
| Vinaypedia sources | 6 h and at start | `learning/service.js:36, 344-348` |
| Nasdaq holidays | 6 h and at start | `holidays/service.js:128-132` |
| NSE holidays | 60 s look; the check once per weekday after 15:30 | `nse-service.js:240-256` |
| Watchboard, dossier, desk readers, page review, stock research, home brief | no timer | read on request |

### 4.3 Collections and files (via `docs` unless noted)

- Autopilot: `autopilot/settings.json`, `events.json`, `state.json`, `calibration.json`, `learn.json`; collection `autopilot_proposals` (`autopilot.js:30-35`, `putItems` `:169`, `removeItems` `:606`). Trading-skills file section writes at `:494`.
- Flight: `flight/settings.json`, `flight/index.json`, `flight/ai-levels.json`, `flight/DATE.json`.
- Indices: `indices/candles-NIFTY.json`, `indices/candles-SENSEX.json`, `indices/ledger.json`, `indices/settings.json`. `app.js:1559` reads the NIFTY candles for the sessions route.
- Watchboard: `market/watchgroups.json`. Learn: `learn/index.json`, `learn/levels-summary.json`, `learn/runs.json`, `learn/levels/DATE.json`. Expiry: `market/expiry.json`.
- Research and review: `research/stock-ai`, `review/pages`. Vinaypedia: `vinaypedia/*.json` (4 files). Paper: `paper/state.json`. Social: `social/settings.json`, `social/feed.json`, `social/brief.json`.
- Direct `fs` in the data directory (not through the docs store): `holidays.json` and `nse-holidays.json` (`holidays/service.js:34`, `nse-service.js:56`, temp-file plus rename, `service.js:53-58`).
- Trading-skills file sections written: "What the autopilot has measured", "What the desk has measured", "Paper-test findings".

### 4.4 Live (SSE) topics

Through the hub: `expiry` (`app.js:2610`), `autopilot` (`:2611`), `learning` (`:2614`), `holidays` (`:2618`, also published by the NSE service on change, `:237`), `paper` (`:2586`), `social` (`:2613`, status only). Own SSE streams: `/api/admin/flight/stream` (events `board`, `pos`) and `/api/admin/social/stream` (events `hello`, `items`, `organised`, `ping`). Per-service fingerprints: autopilot `${_rev}|${on}` (`autopilot.js:172-174`), expiry (`expiry.js:67-70`), learning (`learning/service.js:420-426`), NSE holidays (`nse-service.js:141-144`).

### 4.5 Environment variables

None of the in-scope files read `process.env` (grep over every in-scope path returned no match). The related variable `NSE_HOLIDAY_SYNC=off` is read in `index.js:52`, outside scope.

### 4.6 Which front-end files consume each service

| Service | Consumers (`src/admin/...`) |
|---|---|
| Autopilot | `Dashboard.jsx:255`; `stock/autopilot/useAutopilot.js:15,41`, `AutopilotPanel.jsx`, `Proposals.jsx:39`, `Playbook.jsx` |
| Flight | `stock/analysis/LiveBoard.jsx:481,487,541,552,561`; `stock/trade/PositionDesk.jsx:66`; `stock/analysis/LabExtras.jsx:246,255` (`/flight/day/:date`) |
| Level learner | `stock/terminal/ResearchPanel.jsx:59,68` |
| Indices | `stock/indices/Indices.jsx:1061-1092`; stored NIFTY candles used by `home/TradingDays.jsx:192` through `/market/sessions` |
| Watchboard | `stock/watchlist/WatchlistPage.jsx:35-36` |
| Expiry | `stock/ExpiryCalendar.jsx:14,76`; `home/useHomeData.js:46` |
| Dossier | `stock/trade/StockResearch.jsx:509`; TradeAI agent |
| Stock research | `stock/trade/StockResearch.jsx:343,515`; `stock/review/DeskReview.jsx:17` |
| Page review | `stock/review/PageAi.jsx:50,87`, mounted in `home/FirstSight.jsx:35`, `advisor/Advisor.jsx:818`, `analyzer/MarketBoard.jsx:340`, `CalendarView.jsx:58`, `daypicks/DayPicks.jsx:588`, `setup/TradeSetup.jsx:358`, `trade/Account.jsx:625` |
| Paper | `stock/paper/Paper.jsx`; `Dashboard.jsx:368` |
| Social | `social/Social.jsx`; `home/useHomeData.js:71`; `Dashboard.jsx:431` |
| Vinaypedia | `stock/learning/Vinaypedia.jsx` |
| Holidays | `stock/useOfficialHolidays.js:10,51`; `home/TradingDays.jsx` |
| Alert watch status | `NotifyCard.jsx:34` |
| Desk readers | no page; used by TradeAI (`app.js:2153`) |
| Home brief | no page directly; feeds `review/home` |

Outputs that no page reads (searches in `src/` for the route path): `GET /api/admin/flight/days` and `POST /api/admin/flight/sync` (no `src` match; `sync` is used server-side), `GET /api/admin/social/symbol/:symbol` (no match), and `GET /api/admin/trading/discipline/watch` (no match in `src/`; the watcher's state is still used server-side as the flight deck's day-goal input, `app.js:1336`). `GET /api/admin/market/dossier` has only one page caller. `desk-readers.js` and `home-brief.js` are consumed server-side only.

## 5. Calculations, indicators, signals, scores and predictions

- **Autopilot R and cost**: R = (gross per share minus 0.1% x entry) / (entry minus stop distance), reached at stop, target 1, or last 1-minute close at the square-off (`autopilot.js:439-461`). Pause rule: at least 12 settled proposals in a scenario and recent-12 mean R < -0.15 (`:486`).
- **Risk gate**: formulas in 3.1. Sizing: `qty = floor(capital x riskPct/100 x f / risk)` (`risk-gate.js:99-101`), limits as listed, correlation threshold 0.8 (`:125`).
- **Trigger proximity**: bars fetched when `|price/level - 1| < 0.012` (`autopilot.js:347`).
- **Flight exit levels**: choice by id, checks and the settle function are in `trading/exitlevels.js` (not in scope). Frame cadence and AI limits in 3.2. Exit price estimate in 3.2.
- **Index ledger scoring**: `dirHit` = lean matches the sign of actual versus start (null if no lean); `signHit` = sign of `mid - start` matches sign of `actual - start`; `in68`, `in90` = actual within the stored band; `errPct` = actual vs mid; `naivePct` = actual vs the base (`index-history.js:240-251`). AI answer check: volatility 98% band, `index-history.js:393`.
- **Level learner**: held vs broke definition, 60-day window (`learn.js:30, 96`); the counting itself is in `trading/levellearn.js`.
- **Paper findings**: slice mean R and t statistic at `findings.js:17-25`, bar `n >= 30 and |t| >= 2`.
- **Social tone**: weights plain word 1, decisive phrase 2, stated percentage move weight `min(3, 1 + |move|/3)`; score = (pos - neg)/(pos + neg + 1); certainty = `min(1, |pos - neg|/3)` (`extract.js:150-186`). Mood from aggregate, thresholds +/-20 (`:264`).
- **Watchlist figures**: moves over 5, 21, 250 daily bars; 50/200-day mean closes; 52-week range over the last 252 candles (`watchindices.js:86-97`, `watchboard.js:192-193`); mover ranking by `last/prevClose - 1` (`watchboard.js:38`).
- **Page-review and home breadth**: overbought is RSI >= 70, oversold RSI <= 30 (`home-brief.js:36-37`).

**Determinism.** All services take an injected `now()` (default `Date.now`); none in scope uses `Math.random` (grep). Ids use `randomToken`/`crypto.randomBytes`. IST handling is manual (`+5.5 h` then `toISOString`) in every file, which is correct because IST has no daylight saving. Ordering of proposals and ledger rows depends on insertion and ISO string compare.

**Look-ahead and session issues seen:**
- Autopilot grading takes bars with `b.t >= createdAt`; a bar's `t` is its start, so the bar in which the proposal was created is excluded. This is conservative. A minute touching both stop and target counts as a loss (`autopilot.js:442`).
- The autopilot never grades targets 2 or 3, only target 1.
- Index ledger look-ahead protection depends on `a.projections[...].start` in `market/indices.js`, which was not read here. The claim "made from the data up to the end of the period before" is the code's, not verified by me. `madeAt` is the time it was first viewed, not the nominal start (`index-history.js:204`).
- The month AI projection is limited to the first 7 days "because later it would know too much" (`index-history.js:502`), yet the snapshot includes the level and month-to-date move (`:366-368`): the AI does see the first week's move.
- `nseOpen`, `captureWindow`, `weekday()` (learn), index `_fresh` and the flight watch use weekday/clock rules without the holiday calendar (`alert-watch.js:17-22`; `journal-capture.js:18-22`; `learn.js:40-43`; `index-history.js:48-51`). The autopilot and paper trader do use or accept a holiday check (`autopilot.js:332, 575`; `paper/service.js:374`, though the app does not supply one).
- Pre-open (9:00 to 9:08) is not used by any of these services. The autopilot's first trigger evaluation is 9:30, its preparation from 8:45.
- Closing session: autopilot and flight use `squareOffAt`/`sessionFor` with the closing-auction (earliest) square-off at 3:12 PM (`market/session.js:55-74`); flight uses a per-stock F&O test (`flight.js:207-221`). The autopilot stops watching at 3:20 PM (`autopilot.js:332`) and the scenario carries its own "before" time (`market/scenarios.js:257`).
- Circuit limits: the dossier passes the upper and lower circuit from the quote (`dossier.js:65`); the flight ladder excludes circuit levels (`flight.js:350`).

## 6. External dependencies

- npm packages imported by this scope: none. Only Node built-ins: `node:events`, `node:crypto`/`crypto`, `fs`, `path`, `node:dns` (inside `feeds.js:131`). `fetch` is the global one (injected).
- Third-party endpoints: Zerodha instrument files `https://api.kite.trade/instruments/NFO` and `/BFO` (`expiry.js:23`); NSE holiday API (`nse-service.js:25`); Nasdaq Trader calendar page (`holidays/service.js:16`); `api.x.com/2` (`feeds.js:12`); RSS from NSE archives, SEBI, Zerodha, Varsity, RBI (`learning/service.js:40-46`); the social presets (Google News, Economic Times, Mint, Business Standard, Moneycontrol, CNBC-TV18, BusinessLine, NSE announcements, Reddit, X; `social/service.js:40-61`); YouTube and Reddit RSS (`feeds.js:107-113`). Zerodha Kite API through the `market` and `trading` objects.
- Internal dependencies worth knowing: `market/scenarios`, `market/calibrate`, `market/session`, `market/nse-holidays`, `market/events`, `trading/exitcoach`, `trading/exitlevels`, `trading/levellearn`, `ai/spend` (`wantAi`), `ai/stockdesk`, `ai/pagedesk`, `ai/learnai`, `heal.js`, `brand.js`.
- Environment variables: none in scope (4.5).

## 7. Observations for later phases

Do not act on these.

**(a) Dead or unused code**
- verified: the "thin cushion to the loss limit" warning advertised in `risk-gate.js:12` is not implemented (`risk-gate.js:71-143`).
- verified: `expiresAt` on proposals is written (`autopilot.js:386`) but nothing in the file compares it (search `expiresAt` in `autopilot.js`).
- verified: the module export `sectorOf` of `autopilot.js:633` is re-exported from `market/sectors` only for callers; no importer reads it from here (search `require("./autopilot")` finds only `app.js:106`, destructuring `Autopilot`).
- verified: `sig` export in `stock-research.js:145` (SHA-1 helper) and the `crypto` import exist only for it; a grep for `.sig(` outside tests (not exhaustively run) finds no caller (suspected unused).
- suspected: `GET /api/admin/flight/days`, `POST /api/admin/flight/sync` and `GET /api/admin/social/symbol/:symbol` have no front-end caller (section 4.6).
- verified: the header of `nse-service.js:17-18` says "normally four times a day" but the schedule is once a day (`:12-15, 211-218`).

**(b) Duplicated logic**
- `istDate`, `minuteOf`, `r2`, `num` helpers are copied in nearly every file (`autopilot.js:41-48`, `flight.js:66-70`, `learn.js:35-43`, `index-history.js:40-52`, `watchboard.js:22,40-41`).
- NSE session clock exists in three forms: `nseOpen` in `alert-watch.js:17`, `captureWindow` in `journal-capture.js:18`, and `market/session.js`.
- `PageReview` and `StockResearch` repeat the same `_doc/_put/view/analyse` pattern (`page-review.js:37-48, 150-194`; `stock-research.js:59-70, 105-142`).
- Two holiday services differ only in source and are two copies of the fetch, refresh and snapshot code (`holidays/service.js`, `holidays/nse-service.js`).
- The "same story" word-overlap in `social/extract.js:275-297` repeats ideas also in `learning/service.js` filing.

**(c) Redundant calls and polling**
- verified: the autopilot saves its state document and increments `_rev` every watch pass (`autopilot.js:180-183, 369`) even when nothing changed, so the live fingerprint `autopilot` (`:172`) changes every 30 s during 9:30 to 15:20 and republishes to every open page.
- verified: the Live board gets a full `flight.board()` push every 15 s (`app.js:1467`) on top of per-look pushes, and `flight.board()` itself reads settings and the level record from the store each time (`flight.js:829-830`).
- suspected: `desk-readers.reading` calls `flight.sync()` (a Zerodha positions read) on each TradeAI call (`desk-readers.js:98`).
- verified: `discipline-watch` polls every 5 s (as built) while the header says 15 s.
- verified: `learn.tick` keeps retrying every 10 minutes after 3:40 PM while any day in the last 21 weekdays stays unmarked, including days Zerodha can no longer serve (`learn.js:197-207, 251-256, 160`).

**(d) Correctness bugs and risks**
- verified: `index-history.js:492-494` sets `_dayDone = today` before the refresh; a failure is logged and not retried that day.
- verified: `learn.js` treats a weekday holiday as a day to study; bars are empty, `symbols` is 0 and the day is marked 0 (`:160-163`). No harm, but not holiday-aware.
- verified: `discipline-watch.js:4` and `flight.js:56-58` comments disagree with the code in two places (15 s vs 5 s; see above).
- verified: the autopilot purge only runs when a tick falls inside the single minute `minute === 20 * 60` (`autopilot.js:601`) and only when the autopilot is on (`:576`).
- verified: `flight.js:323-327` records exit price and P&L as estimates (the day's average price when within 3% of last), not the broker's realised result, and does not subtract charges.
- verified: `paper/findings.js` tests ten overlapping slices at |t| >= 2 with no multiple-comparison correction and treats overlapping trades across stocks and days as independent (`findings.js:35-70`); its prose then instructs the AI to "keep taking them at full planned size" or "skip them" (`:66-67`). The resulting text enters the shared AI playbook (`paper/service.js:357-360`).
- verified: `sizeTrade` forces a minimum of one share, so risk can exceed the budget on a high-priced stock (`paper/service.js:67`).
- verified: `alert-watch.js:74-77` awaits the Telegram send inside the loop; a throw skips the remaining alerts until the next 15 s round.
- suspected: `learn.js:150` passes the full present-day `daily` candles into `studyDay` even for backfilled past dates; whether `levellearn.studyDay` cuts them at the date (look-ahead) was not verified here.
- suspected: the watchboard's `groups()` ordering code for movers tabs (`watchboard.js:80-86`) is hard to reason about when the saved order is partial.
- suspected: Reddit RSS and NSE's holiday API often refuse non-browser or datacenter clients; the code records the error and keeps the last good copy (`nse-service.js:192-195`).

**(e) Performance risks**
- verified: `watchboard` reads a year of candles for up to 50 stocks per view through one global serial promise chain (`:152-167`), and `indicesView` queues about 37 contracts on the same chain (`watchindices.js:153-157`).
- verified: `dossier` fans out to eight engines with no cache on every request (`dossier.js:54-63`), 60 per minute per the route.
- verified: `social/service.js` writes the full 800-item feed on every poll that adds items, and `process` re-reads it (`:271-272, 324-328`).
- verified: `learning/service.js` re-classifies every stored item on each 6-hour run (`:313-316`), small cost.
- verified: autopilot `_prepare` for 20 symbols every 10 minutes performs `daily`, `intradayPlan`, derivatives reads (`autopilot.js:579-587`).

**(f) Security and privacy**
- verified: `page-review.js:159-163` starts a free-model review automatically when `GET /api/admin/review/positions` is opened, and for the positions page the board is the signed-in person's own account: positions, holdings, order statuses, funds and risk rules (`page-review.js:91-113`). That personal data goes to an external AI provider without a click whenever a free NVIDIA key is saved. Per `choices.free`, the guard is "free", not "private".
- verified: `stock-research.js:111-117` and the dossier path send the owner's record counts (not amounts) to the AI automatically when the free option exists (`:94-98`).
- verified (good): `feeds.js:119-154` blocks private and loopback addresses on every redirect hop. The check resolves the name and then `fetch` resolves it again, so a DNS-rebinding race is theoretically possible (suspected).
- verified: the X token is encrypted at rest and never returned (`social/service.js:154-167`).
- verified: autopilot reads and exposes proposals only to superadmins (`autopilot.js:557-558`, `app.js:1379`); the playbook route for any admin can show `sizing` only for superadmin (`app.js:1380`).
- verified: `watchgroups.json` is one shared document for all admins (`watchboard.js:57-60`), so one admin's tab order changes everyone's.
- verified: the Nasdaq holiday fetch names itself `vinaytiwari.org-holiday-sync` (`holidays/service.js:17`), an older brand string.

**(g) AI controls, buttons, model pickers, settings screens in scope**
- Flight: `aiMode` `change|ask|off`, `aiDailyCap` 0 to 300, `notify` (`flight.js:63-64, 129-143`; UI `LiveBoard.jsx:561`); per-position "AI opinion" and "AI levels" buttons (`LiveBoard.jsx:541, 552`).
- Indices: `aiAuto` switch (`index-history.js:35, 86-90`); "ask AI" button per index and horizon (`Indices.jsx:1082`); fixed cap 12 a day (`:37`).
- Social: `aiMode` `smart|all|off`, `aiPerHour` 0 to 200, `aiBriefAuto`, `alertMe`, `watch` list, `keywords`, sectors (`social/service.js:133-152`); "Digest now" and "Brief" buttons (`Social.jsx:647, 660`); X token field (`Social.jsx:410`).
- Page review and stock research: provider and model pickers on every `PageAi` (`PageAi.jsx:87`) and in `StockResearch.jsx:343`, with a free auto-run when an NVIDIA key exists.
- Vinaypedia: per-area "write lesson" and "digest" buttons (`Vinaypedia.jsx:360-361`), plus the "Allow once" ask for new circulars (`learning/service.js:330-338`).
- Autopilot settings screen: capital, risk %, position %, sector %, gross %, min R:R, max proposals, exclude list, `on`, `notify` (`risk-gate.js:23-40`; `autopilot.js:95-109`; UI `AutopilotPanel.jsx:36`); custom events screen (`AutopilotPanel.jsx:84-95`); "Recalibrate" (`:181`).
- Paper: capital, risk %, cost %, sessions, symbols, auto on/off, run history, run live, reset (`Paper.jsx:196-265`).
- Level learner: "Study now" (`ResearchPanel.jsx:68`).
- Holidays and expiry: "Check now" buttons (`useOfficialHolidays.js:51`, `ExpiryCalendar.jsx:76`).
- The autopilot has no AI button; it makes no model request (verified by reading all 633 lines).

**(h) Features of doubtful value to a trader**
- The autopilot's capital default of 0 blocks every proposal until set (`risk-gate.js:88`); a silent default for a feature that looks live (suspected usability issue).
- Autopilot grades only target 1, so a scenario's measured edge excludes any runners, and paper findings promote slices on thin statistics (see (d)).
- The AI month projection after day 7 is disabled but the year-level ledger gathers only about one entry per year per index, so the "AI record" stays tiny for years (`index-history.js:502-503`).
- The Social "deskBrief" and sentiment are keyword counts; tone "buy"/"sell"/"order" words are common in unrelated text (`extract.js:41-42`), so alerts and mood can be noisy.
- `desk-readers.lab` and `dossier` duplicate content already on dedicated pages; their value is for TradeAI only.
- The Nasdaq Trader calendar has no effect on NSE trading logic (only shown with the holiday calendar page, `app.js:907`).
