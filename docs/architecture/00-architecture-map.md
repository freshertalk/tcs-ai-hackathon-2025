# DrishtiAI — Phase 1: architecture map

Written 3 December 2026. This is the deliverable for phase 1 of the review programme: a map of how DrishtiAI is
built and how each feature works today. Nothing in the application was changed. Phase 2 (the audit and removal
list) does not start until the owner approves this document.

## 1. How this was produced, and its limits

- **Method.** 24 readers each read one area of the code and wrote a report (`01` to `20` in this folder,
  about 270,000 words in all). Each report cites `file:line` for what it says. I then checked the most serious
  claims in the code myself. In section 6, "checked" means I read the lines; "reported" means a reader says so
  and I have not yet confirmed it.
- **Coverage.** Every source file in `server/` and `src/` was assigned. Most were read in full. Exceptions:
  CSS was measured by script, not read line by line; in some front-end folders the test files were listed by
  title only; one reader read 14 of 49 server test files in full and the rest in part; `README.md` was not read.
- **Not done.** No test, build or server was run for this phase. Nothing was tried against live Zerodha.
  Nothing under `server/data/` (your private records) and no `.env` file was opened, so I do not know your real
  accuracy figures, how much of the Academy is written, or what is in your journal.

## 2. The system at a glance

| Measure | Figure |
|---|---|
| Server code, without tests | 227 files, about 78,000 lines |
| Browser code, without tests | 301 files, about 80,000 lines |
| Style sheets | 107 files, about 65,000 lines, 11,500 rules |
| Tests | 110 server files (about 1,080 cases), 110 browser files (about 600 cases) |
| API routes | 468 |
| Server background timers | about 40 |
| Browser timed refreshers | 86, plus 26 other timers |
| AI features | 29 |
| Private routes | 18; one is the trading terminal, which holds 17 workspaces |

DrishtiAI is one Node.js program and one React application.

| Layer | What it is | Main files |
|---|---|---|
| Hosting | nginx in front of one Node process kept alive by pm2 (2 GB memory limit since 28 Dec 2026), a cron watchdog | `deploy/` |
| Server core | Express, sign-in, roles, record store, live channel, health, backups | `server/app.js`, `docs.js`, `live.js` |
| Market data | Zerodha Kite (REST and one WebSocket), NSE public files, overseas feed | `server/market/service.js`, `kite.js`, `ticker.js` |
| Engines | Pure arithmetic: indicators, scores, set-ups, forecasts. No network, no clock | `server/market/*.js` |
| Services | One per engine: a timer, a stored record and a view for the page | `server/horizon.js`, `evidence.js`, `picks.js` and others |
| AI | One service, six providers, 29 features, a spend guard | `server/ai/` |
| Trading | Orders, safety layers, live book, journal | `server/trading/` |
| Browser | Public site bundle; the whole private area as one further bundle | `src/App.js`, `src/admin/` |

## 3. Architecture map

### 3.1 The server process

- `server/index.js` calls `createApp` in `server/app.js`. That one function (2,500 lines) builds about 40
  services in a fixed order and mounts about 190 routes itself; other modules add about 280 more.
- **Records.** Everything is written through `server/docs.js`. With MongoDB, every record and collection is
  loaded into memory at start and each change is written through. This is correct only while exactly one
  process runs. Without MongoDB the same records are JSON files. Large tick recordings sit on a "cold" shelf
  that is read one piece at a time.
- **Security layer, in order.** Baseline headers; a rate budget (90 requests a minute for a visitor, 3,000 for a
  signed-in person); a cross-site check (the `X-Requested-With: vpt` header plus matching origin); body-size
  limits; a signed, HttpOnly session cookie.
- **Roles.** Member (admin), member with own Zerodha account ("trader"), superadmin, owner. Four guards:
  `requireAdmin`, `requireTrader`, `requireSuper`, `requireOwner`.
- **Timers.** About 40 schedulers run inside the same process (report `01`, section 3.3). Examples: the
  forecaster, early calls, evidence desk and consensus each look every 30 s; the flight recorder every 2 s; the
  live scanner every 1 s; the paper robot every 5 s; the market recorder every 10 s.

### 3.2 Data coming in

| Source | How | Limits set by the source |
|---|---|---|
| Zerodha quotes, candles, instruments, option quotes | REST through three serial queues: quotes 1,050 ms apart, history 350 ms, other 110 ms | Zerodha's rate limits; the daily token ends at 6 AM |
| Zerodha live ticks | One WebSocket in "full" mode (price, volume, five-level depth); reconnects with 1 to 30 s back-off | Zerodha's tick rate; no open interest on this stream |
| NSE public files | Index member lists (weekly), holiday list (daily), delivery file (evening), contract lists for expiries | Published once a day or less |
| Overseas indices, news, social | An overseas feed, RSS, and the Social aggregator | Each feed's own delay |
| AI providers | NVIDIA (free), Anthropic, OpenAI, Gemini, DeepSeek, Moonshot | Each provider's speed and limits |

Every chart and indicator bar is built from Zerodha's historical candles, polled. None is built from ticks.
Prices are not adjusted for splits or bonuses by this code; it relies on Zerodha's history and re-downloads when
it notices a mismatch.

### 3.3 Data going out to the browser

There is no WebSocket to the browser. Five server-sent event streams exist (a one-way stream over HTTP):

| Stream | Carries |
|---|---|
| Live hub, `/api/admin/live` | Only topic names ("market", "trading", …). Pages then re-read by ordinary requests |
| Market ticks, `/api/admin/market/stream` | Up to 80 symbols a page, at most 10 updates a second per symbol |
| Trading, `/api/admin/trading/stream` | Live book, daily goal, order updates |
| Live board (flight) | Exit-coach frames for open positions |
| Social | New posts |

Everything else is polling: 86 `everyVisible` refreshers. Each pauses only when the browser tab is hidden. It
does not pause for a workspace tab or a folded section that is merely hidden inside the page.

### 3.4 The browser application

- The public site (`/`) is one bundle of 499 KB (156 KB compressed).
- The whole private area is one more bundle: 2.85 MB of script (832 KB compressed) and 990 KB of CSS (167 KB
  compressed). It loads in full for every private page, including sign-in. Only the chart library and the PDF
  libraries load separately.
- `/vdesk` has 18 routes. The trading terminal is one of them, with 17 workspaces chosen by `?view=`:
  Watchlist, Desk, Positions, Screener, Trade setup, Advisor, Research, Indices, Trade Analysis, Journal,
  Calendar, Paper, Debrief, Now, and three opened from the home page (Vinaypedia, AI Engine, Document).
- Only the open workspace is mounted. Inside a workspace, most sub-tabs stay mounted and keep polling.

## 4. How each feature works today

Each row says where the numbers are worked out. "Server" means the browser only prints what the server sent.
The report number gives the full description.

### 4.1 Market views

| Feature | How it works | Refresh | Report |
|---|---|---|---|
| Watchlist | Server builds each row: quote, daily score, RSI, 52-week range, delivery, futures open interest. Groups: your lists, Indices, Top Gainers and Losers, NSE indices | 5 s in market hours plus ticks | 18 |
| Desk (one stock) | Server `analysis` and `verdict` for the stock; chart from candles; 21 chart studies computed in the browser | Verdict 2 s, quotes 5 to 60 s, ticks | 13, 14 |
| Order book | Streamed five-level depth; a server "pressure" figure from four weighted inputs | Ticks, no polling | 14 |
| Option chain | ±12 strikes from Zerodha quotes; put-call ratio, max pain and implied volatility computed on the server | 60 s; server cache 30 s | 14 |
| Market strip and board | Indices, India VIX, a "tide" score of six factors, advance and decline counts | 10 to 15 s | 14 |
| Screener | Any NSE index: movers, RSI, VWAP, volume | 15 s | 14 |
| Trade setup | Fifteen morning readings from Zerodha and NSE, no AI | 15 s | 02, 17 |
| Indices | NIFTY and SENSEX history, seasonal behaviour, projections kept in a ledger | On open and on change | 02b, 18 |
| Calendar | World clock, expiries from exchange contract lists, NSE holidays, a printable calendar | Daily | 02b, 18 |

### 4.2 The forecast stack

Four engines forecast the same next 5 to 30 minutes, each feeding the next:

1. **Forecaster** (`horizon`): ridge regression on about 42 inputs, with time-of-day experts and decision trees.
2. **Evidence desk** (`evidence`): 40 techniques and 20 live readings stacked on the forecaster's call.
3. **Consensus**: a weighted mix of the forecaster, evidence, early calls and order-book imbalance.
4. **Refiner**: a correction from micro-price, queue, volatility and build-up, with a statistical band.

Each later stage "leads" only after passing its own proof gate (for example 150 scored checks over 5 sessions and
a 2% gain over the stage before). Beside these: **early calls** (turn, carry-on, big move, quiet), the **live
intraday call**, the **morning call** (8:30 to 9:45), the **opening-price forecast**, and the **intraday plan**.
All are pure arithmetic in `server/market/`; the services in `server/` add the timer, the record and the scoring.
Reports `02` and `05`.

### 4.3 Picks, scanners and research

| Feature | Universe and method | Learns? | Report |
|---|---|---|---|
| Research Top 10 | NIFTY 100 plus watchlist; fixed point tables; optional AI review | No | 02 |
| Stocks of the Day | NIFTY 500; momentum, volume, range; a logistic model trained on NIFTY 100 bars | Nightly | 02 |
| Live scanner | Set-up rules on the tick stream; weights from the Set-up lab | Set-up lab, evenings | 02 |
| Advisor ("measured odds") | `edge.js`: what followed the most similar past days, with costs, walk-forward | Rebuilt in background | 05, 17 |
| Stock research | Dossier, events, your own record; AI analyst (free by itself, paid on a press) | No | 02b |
| Autopilot | Prepares order proposals through a risk gate. It cannot send an order | Grades itself | 02b |

### 4.4 Trading and its safety layers

- Only `KiteBroker` sends orders. Six service methods reach it, called only by six HTTP routes and by the
  WhatsApp command handler.
- Layers in front of an order: role; 60-a-minute limiter; the trading switch (off by default); an explicit
  confirmation; a two-minute duplicate guard; the risk guard and day lock; per-order quantity and value limits.
  The pre-trade preview is advice only.
- No timer, robot or AI feature can place an order. The AI can change advice, the skills file, paper-robot
  vetoes and exit-level suggestions, never an order.
- **Live book.** Positions are re-priced on each tick with Zerodha's own P&L formula and pushed at most four
  times a second. Charges are not in any live figure.
- **Daily goal, collect alert, exit coach, green days.** Reminders only.
- Reports `07`, `15`, `16`.

### 4.5 Journal and trade analysis

- Fills come from Zerodha each day and from Console files. Round trips, charges (hard-coded equity rates,
  corrected by Zerodha's calculator and by ledger or statement files), returns on principal, periods and
  financial years are all computed on the server.
- **Execution Lab.** Each intraday trade is replayed on 1-minute bars to find its best moment. This is a
  hindsight ceiling, and only possible while Zerodha still serves those bars (about 60 days, assumed).
- **Paper robot.** Play-money trades on the desk's calls every 5 s, with self-correction after six trades.
- Reports `07`, `17`.

### 4.6 AI

- Every request passes one door (`engine.js`): the owner's "brains" and a knowledge pack are added, then a
  15-minute cache, then the spend guard, then per-provider lanes.
- **Spend rule.** A free NVIDIA request may run by itself. A paid request needs a "click", the owner's switch,
  or the narrow "a stock was opened" case. The guard is checked twice, in the engine and in the network call.
- There is one AI service but no single AI screen: provider and model pickers exist in seven places on the
  server and four in the browser, and the same "try each model in turn" loop is written ten times. Report `06`.

### 4.7 Home, personal and learning

- `/vdesk` home: indices, account, before-you-trade, positions, AI briefing, picks, trading days, exit timing.
- Outside the trading platform, sharing only the store, the guards and (some) the AI service:

| Module | Server lines | Browser lines |
|---|---|---|
| Loans | 4,258 | 5,789 |
| Market Academy | 3,464 | 3,485 |
| Expenses | 364 | 4,232 |
| Kundali | 334 | 2,744 |
| Mandir | 347 | 1,623 |

- The Social aggregator is not purely personal: its news mood feeds the forecaster, picks and pre-market score.
- Reports `03`, `11`, `12`.

## 5. Calculations: what is sound and what is not yet proven

- **Indicators** follow the standard definitions (Wilder's RSI, ATR and ADX; EMA seeded by a simple average).
  The weakness is repetition, not formula: RSI, EMA, VWAP and Bollinger each exist in several files, with four
  definitions of ATR and five of the opening range. The chart computes its 21 studies again in the browser, so
  the chart and the server score can disagree.
- **One stock, many answers.** For the same stock and bar the code produces up to four up/down probabilities,
  three "expected range for the day" figures, seven different stops and seven volatility estimates
  (report `05`, section 7b).
- **Accuracy is measured, but the measurements are not comparable and some are optimistic.**
  - The forecaster's "correct" count mixes two tests: direction when it leans, "inside the band" when it does
    not (checked).
  - Its hold-out rows are split into "choose" and "judge" halves by alternating rows, not by session, so the
    two halves are not independent (checked).
  - The evidence desk's "unseen" test uses a forecaster already fitted on those sessions (reported).
  - Replays fill at different prices and charge different costs: 0.05% to 0.3% (reported).
  - Universes use today's index members, so past results ignore stocks that left the index (reported).
- No accuracy number is in the code. They are produced at run time on your server, which I did not open.

## 6. Findings from phase 1, most serious first

These are observations. Nothing has been changed.

### 6.1 Order safety and money

| # | Finding | Status |
|---|---|---|
| 1 | The per-order value limit is skipped for a MARKET order when the browser sends no reference price (`trading/service.js:653-661, 826`). The server should look the price up itself | Checked |
| 2 | Changing an order checks the quantity limit but, in the lines I read, not the value limit (`trading/service.js:838-858`) | Checked in part |
| 3 | A failed pre-trade check only warns; the buttons stay enabled, so the server is the only gate | Reported |
| 4 | F&O and commodity trades are costed at zero charges in the journal (`journal.js:657`) | Checked |
| 5 | WhatsApp can place real orders and turn trading on, after a six-digit code and a PIN; three wrong PINs lock it for 30 minutes (`whatsapp.js:546-580`). The PIN hash is in a record a superadmin can download | Checked; download reported |
| 6 | The AI ensemble's "agreement" is the share of the largest group of votes, not of the side it calls (`ai/ensemble.js:160-164`) | Checked |

### 6.2 Access and privacy

| # | Finding | Status |
|---|---|---|
| 7 | Any member, not only a superadmin, can start a paid AI request and choose the model on the page-review and stock-research routes (`app.js:1969, 1971`), and can press Test on the AI settings (`ai/routes.js:52`). The spend guard counts any signed-in button press as "a click" | Checked |
| 8 | Opening the Positions review sends your positions, holdings and funds to the free NVIDIA model without a press (`page-review.js:90-113, 157-165`). This follows your "free may run unasked" rule, but it is account data leaving the server | Checked |
| 9 | The text `/vdesk` is inside the public site's script (one occurrence in `build/static/js/main.*.js`), against your rule that it appears in no static file | Checked |
| 10 | Backups are open to every superadmin although the code comment says "owner only" (`app.js:2018-2091`) | Checked |
| 11 | The content security policy does not restrict scripts (`app.js:589`) | Checked |
| 12 | The owner's name is hard-coded in printed pages and PDF metadata | Reported |

### 6.3 Market-data correctness

| # | Finding | Status |
|---|---|---|
| 13 | Any HTTP 403 from Zerodha is treated as an expired login (`kite.js:26`), so a permission error would log the site out | Checked |
| 14 | The built-in NSE holiday table covers 2026 only (`nse-holidays.js:18-38`). 2027 depends on the daily read of NSE's list succeeding. Diwali Muhurat trading is not modelled | Checked |
| 15 | "Market hours" has at least four definitions on the server and more in the browser; alerts, the goal watch and WhatsApp ignore holidays | Reported |
| 16 | Entry cut-off and square-off times disagree between the live call, the plan and the screen (2:45, 3:00, 3:10, 3:12, 3:15 PM) | Reported |
| 17 | The closing-session rule that starts on 7 December 2026 is marked unconfirmed in the code (`session.js`): Zerodha's square-off times for it were not published when it was written. This needs checking before that date | Checked |
| 18 | Several screens show times in the viewer's time zone, not IST | Reported |
| 19 | "Volume surge" compares today's turnover so far with a full-day average | Reported |

### 6.4 Performance

| # | Finding | Status |
|---|---|---|
| 20 | The whole private area is one 2.85 MB script and one 990 KB style sheet | Checked (measured) |
| 21 | 86 pollers, many overlapping; hidden sub-tabs and folded sections keep polling; the same retrospective is read by two components | Checked for folds; rest reported |
| 22 | All records live in memory, and a backup turns every record to text at once, under a 1 GB limit | Reported |
| 23 | PDF and spreadsheet parsing runs on the main thread and can freeze the server for everyone | Reported |

### 6.5 Duplication and dead weight (input to phase 2)

- 12 packages in `package.json` are imported nowhere: both `@mui` packages, both `@emotion` packages,
  `@tanstack/react-query`, `axios`, `drizzle-orm`, `@google/generative-ai`, `rate-limiter-flexible`,
  `react-helmet`, `dompurify`, `web-vitals` (checked). Phase 2 must confirm that the PDF library does not need
  `dompurify` at run time before it goes on a removal list.
- Small helpers are re-declared file by file: `IST` about 109 times, `num` 104, `r2` 92, `tone` 47, `rs` 31
  (checked by search, tests included).
- Four generations of Desk style sheets are stacked; 124 class names look unused; 254 `!important`; 95 distinct
  breakpoints; colour tokens live in the Desk's sheet (reported, by measurement).
- A 3.5 MB logo file that nothing references; about 240 dead lines in `Watchlist.jsx`; an unused banner variant;
  the public "Ask AI" is a keyword matcher (reported).

## 7. Suggestions on the eight-phase plan

1. **Bring the safety and access fixes forward.** Findings 1, 2, 7 and 13 are small and should not wait for
   phase 8. I suggest a short "phase 2a" for them, with your sign-off on each.
2. **Build one measuring stick before changing any predictor.** Phase 3 asks for backtests with hit rate,
   drawdown and false-signal figures. Today each engine scores itself differently. First build one walk-forward
   harness with one fill rule, one cost and a by-session split, re-measure every engine on it, then decide which
   engines stay. Otherwise "better" cannot be shown.
3. **Fewer engines, not more.** Four probabilities for one bar confuse more than they help. Phase 3 should aim
   to keep the engines that prove themselves on the common harness and retire the rest.
4. **Redis, message queues and connection pooling: not yet.** The server is one process with records in
   memory. Redis would add a moving part without a second process to share it with. The larger wins are: split
   the 2.85 MB bundle, cut the polling, move training and file parsing to worker threads. Revisit Redis only if
   the server is split into several processes.
5. **A WebSocket to the browser is optional.** The existing event streams are one-way, which is all prices and
   P&L need. The real gap is that most pages still poll after a topic "poke" instead of receiving the data.
6. **The cockpit is mostly an arrangement task.** Breadth, VIX, option chain, put-call ratio, max pain, movers,
   news mood, positions and alerts already exist. To confirm in phase 2: where the FII and DII figures come from
   (they appear to come from the AI world brief, not from NSE's own file) and whether a sector heatmap exists.
7. **SEBI.** Disclaimers are sensible, but they do not by themselves make a tool compliant if people other than
   you act on its calls. Whether members beyond you use it for trading decisions is a question for a qualified
   adviser, not something code can settle.

## 8. Decisions needed before phase 2

1. Are the personal modules (Loans, Expenses, Kundali, Mandir, Market Academy) inside this programme, or left
   as they are? They are about 26,000 lines.
2. Is the public site (`/`) in scope, or only `/vdesk`?
3. May I open your server's stored accuracy records in phase 2, or should I work from the code alone?
4. Do you want the short "phase 2a" safety fixes first?
5. Do other people use DrishtiAI today, or only you? This sets how much the access findings matter.

## 9. Area reports

| Report | Area |
|---|---|
| `01-server-core.md` | Boot, routes, security, records, live channel, backups, WhatsApp |
| `02-server-desk-services.md` | Forecaster, evidence, consensus, early calls, morning, picks, scanner services |
| `02b-server-desk-support.md` | Autopilot, risk gate, flight recorder, watchers, holidays, social, paper |
| `03-server-personal.md` | Loans, expenses, Kundali, Mandir, Market Academy, parsers |
| `04-market-data.md` | Zerodha client, ticker, caches, indicators, market hub |
| `05-market-prediction.md` | Every scoring and prediction engine, with the overlap analysis |
| `06-server-ai.md` | AI service, providers, spend guard, all 29 features |
| `07-server-trading-robot-analysis.md` | Orders, safety layers, journal, paper robot, Execution Lab |
| `08`, `09` | Server tests: what is covered, pinned and flaky |
| `10`, `10b`, `11` | Private-area shell, settings screens, home page, shared building blocks, TradeAI |
| `12-admin-personal.md` | Personal and learning pages |
| `13`, `14` | Desk analyzer |
| `15`, `15b`, `16`, `16b` | Positions, daily goal, Journal, order ticket, Research, scanner, risk guard |
| `17-stock-analysis-advisor.md` | Trade Analysis, Advisor, Autopilot, Stocks of the Day, Trade setup, Now, Paper |
| `18-stock-terminal-workspaces.md` | Terminal shell, chart, Watchlist, Indices, AI Engine, Calendar |
| `19-public-site-assets-deps.md` | Public site, assets, dependencies, build and deployment |
| `20-css-architecture.md` | Style-sheet architecture, by measurement |

## 10. Phase 2a: safety fixes made on 3 December 2026

The owner chose "safety fixes first". Four findings from section 6 were fixed. Nothing was removed; each fix adds a
check. All 1,087 server tests pass. No browser code changed. Not tried against live Zerodha.

| Finding | What changed | Files |
|---|---|---|
| 1. Value limit skipped for a MARKET order with no reference price | The server now finds the price itself: a stop order's trigger, the streamed last price, else Zerodha's last price (`GET /quote/ltp`). The page's figure still counts and the highest known price is used. If no price can be found, a new position is refused with a clear message; an order that only closes a position still goes. WhatsApp orders are covered by the same check | `server/trading/service.js` (`_pxFor`, `_limits`), `server/trading/broker.js` (`ltp`) |
| 2. Changing an order skipped the value limit | The order as it stands at Zerodha is read and the change laid over it. A change that makes the order larger is checked like a new order; one that makes it smaller or cheaper is always allowed | `server/trading/service.js` (`_limitsOnChange`) |
| 7. Members could choose a paid AI model, and test the owner's AI key | On the page-review, Positions-review and stock-research routes only a superadmin may choose a paid company; members get the free review and are shown only the free choice. Testing a key and refreshing a model list are now superadmin-only | `server/page-review.js`, `server/stock-research.js`, `server/app.js`, `server/ai/routes.js` |
| 13. Any 403 from Zerodha logged the site out | A "PermissionException" (a segment or API not enabled) is no longer read as an expired login. Every other 403 is read as before | `server/market/kite.js` |

Costs and limits of these fixes:

- A MARKET order for a stock with no live tick on the server now makes one extra read at Zerodha before it is sent.
- Changing an order makes one extra read of the order book.
- Other AI buttons that use the owner's default model (strategist, co-pilot, decision, research and others) are still
  open to every member. Whether members may spend paid credit at all is the owner's decision (section 8, question 5).
- The AI settings page still shows Test and Refresh to a member; the server now refuses them.

New tests: `server/test/kite-errors.test.js`, and three cases in `server/test/trading.test.js`; the page-review and
stock-research tests now cover the member case.

## 11. Phase 2: audit and removal list (3 December 2026)

The audit is in `21-phase-2-audit.md`; every machine-made list behind it is in `21a-phase-2-evidence.md`; the scripts
that made the lists are in `audit-tools/`. Nothing was changed or deleted. In short: no file is unused, under 3% of
the styles and under 1% of the script code is dead, 27 routes have no caller, 13 packages are never imported, and the
real waste is repeated logic and repeated requests. The removal list (group A, group B) waits for the owner's
sign-off in section 9 of that document.

**Carried out the same evening** (owner: "Approve as recommended"):
- Group A was removed, plus B1, B2, B3 (19 of 20 routes; `market/scan` kept), B5, B7, B8, B9 (logo original now in `art/logo/`) and B10. B4 and B6 were kept; B11 is still open.
- Results, corrections and measurements are in section 10 of `21-phase-2-audit.md`.
- Server routes went from 476 to 455. 13 packages and 341 style rules were removed.
- Styles are 2.8% smaller and scripts 0.1% smaller. The build copies 3.7 MB less from `public/`.
- Tests: server 1,087 of 1,087; browser 596 of 598 (the two old `TradingDays` failures).
- One new finding: the once-a-day refresh of behaviour profiles had not run since 29 November, because no page calls `market/scan` any more. On 4 December the owner chose a server timer; it is now a supervisor duty ("behaviour"), with tests.
- Not committed.

## 12. Phase 3: stronger core logic (started 4 December 2026)

Report and plan: `docs/architecture/22-phase-3.md`.
- Step 3.1 done: **the bench** (`server/market/bench.js`, `server/bench.js`). Every engine that makes intraday trade calls is traded under one set of rules on the stored year of NIFTY 100 5-minute bars:
  - the next bar's open plus slippage, real charges, out before the broker's square-off;
  - each engine set beside a coin-flip copy of itself;
  - verdicts in words.
- It runs as supervisor duty "bench" and is served at `/api/admin/bench`.
- The 7 December 2026 session row now follows Zerodha's notice of 2 December: MIS square-off 3:25 PM in every stock, auction 3:31–3:40 PM.
- Step 3.2 done (the owner approved it): the forecast bench (`server/market/forecastbench.js`) re-scores every forecasting engine's kept live calls with one set of definitions. The consensus now keeps what its card showed.
- Steps 3.3–3.7 wait for approval. Server tests 1,099 of 1,099. Not committed.
