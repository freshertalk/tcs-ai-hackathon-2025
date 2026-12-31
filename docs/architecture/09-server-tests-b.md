# 09 — Server tests, second half (`server/test`, sorted lines 59–116)

Reader 09. Scope: the 58 files `server/test/learn.test.js` … `server/test/whatsapp.test.js` (the second half of
`git ls-files server/test | sort`, which lists 116 files). Every file was read in full. No test was run.

## 1. Purpose

These are the second half of the server's automated tests. They run with Node's built-in runner (`node --test`),
one file per process, and every one of them is a plain `test(...)` list: no file in this half uses `describe`, `.skip`,
`.only` or `.todo`. Between them they cover the market engine (indicators, setups, backtest, analysis), the live
scanner and its feed, the evening learners (level learner, robot history and predictor, morning call, opening-price
forecast, recorder, refiner, volatility model), the Research Top 10, the loan book and its document reader, the
trading journal (other credits and debits, returns, ledger and Console reconciliation), the live channel, process
lifecycle and memory, and a long list of HTTP routes exercised against a real `createApp` over loopback. The tests are
also the only written statement of many numbers (rates, thresholds, clamps), so section 5 lists the exact figures
they pin. No test in this half talks to the real internet, Zerodha, NSE or an AI company: every one injects a fake
`fetch`, fake market, fake ticker or fake AI (details in section 3). The half holds 58 test files, 14,415 lines and
564 `test(...)` cases (counted with `grep -cE '^\s*(test|it)\('`). The first half is described in
`docs/architecture/08-server-tests-a.md`.

## 2. File inventory

"Cases" is the number of top-level `test(...)` calls in the file (counted with
`grep -cE '^\s*(test|it)\('`; no file in this half uses `describe`). "Under test" is taken from the file's
`require` calls. Nothing imports a test file; `node --test "test/*.test.js"` loads each one as its own process
(`server/package.json:10`).

| File | Lines | Cases | Modules under test | What the cases pin down |
|---|---|---|---|---|
| `learn.test.js` | 331 | 9 | `market/tape`, `trading/levellearn`, `trading/exitlevels`, `learn`, `ai/shared`, `desk-readers`, `flight`, `docs` | The 1-minute "tape" reading (RSI, VWAP, Bollinger, volume, momentum) on a synthetic day (`learn.test.js:42-71`); the level learner writes down every test of a level as held or broke, without looking ahead (`:75-94`), sums days into hold rates and plain-word findings (`:96-117`); `LearnWatch` studies after the close, catches up 4 then 3 more days, waits 10 minutes between runs and retries failed days (`:141-191`); the level map carries the learner's record (`:195-206`); `SharedResearch` keeps one finding per feature and stock with freshness and a 0.6 % price-moved rule (`:210-243`); the TradeAI desk readers and the Live board's AI exit levels (`:284-331`). |
| `learning.test.js` | 295 | 11 | `robot/history`, `robot/predict`, `robot/service`, `docs` | Packing/unpacking/merging 5-minute bars (`learning.test.js:59-79`); the expected last stored session (`:81-86`); the year download in windows of at most 90 days, resumable, with a 10-minute retry rest (`:97-138`); the evening top-up (`:140-158`); the day-trading predictor's labels, out-of-sample skill, ranking, points and diff (`:169-217`); the robot learning by itself end to end (`:230-271`); learning not starting 9:20 or in demo mode (`:273-287`); a source-text check that `history.js`/`predict.js` cannot place orders (`:289-295`). |
| `lifecycle.test.js` | 111 | 7 | `lifecycle` | Crash handlers write `last-crash.json`, flush and exit 1 (`lifecycle.test.js:20-35`); a hanging flush is cut after `flushMs` (`:37-44`); one unhandled rejection is counted, a burst of more than 3 in 1 s exits (`:46-59`); graceful shutdown closes an HTTP server with a live stream and exits 0 (`:61-84`); a hanging closer exits 1 at the deadline (`:86-92`); event-loop stalls are noticed (`:94-106`); `pm2Facts` (`:108-111`). |
| `lists.test.js` | 49 | 3 | `market/service` (`MarketService.prototype.lists`, `listAction`, `setWatchlist`) | Named watchlists: the first list is "Main"; create/open/rename/delete; name is trimmed and de-spaced; duplicate and empty names refused; the last list cannot be deleted; at most 30 lists (`lists.test.js:16-49`). |
| `live.test.js` | 132 | 5 | `live` (`LiveHub`, `topicsForRoute`, `watchDocs`, `topicsForDoc`) | Route → topic mapping by longest whole-path prefix (`live.test.js:20-31`); numbered SSE events, replay after reconnect, `resync` after a restart or more than the 300 kept events (`:33-64`); watchers publish only on a changed fingerprint (`:66-81`); the middleware publishes only for successful non-GET requests (`:83-97`); `watchDocs` batches record saves into topics and never fails a save (`:99-132`). |
| `livebook.test.js` | 216 | 13 | `trading/livebook` (`LiveBook`, `reprice`, `totals`, `openUnrealised`) | Re-pricing a Kite position at a streamed price for long, short, closed, overnight and multiplier cases (`livebook.test.js:15-46`); day totals (`:48-56`); the book subscribes open positions' tokens, moves on ticks, drops stale ticks, falls back when the stream is down, holds NIFTY token 256265 in market hours, re-reads the base every 15 s only when needed (`:95-195`); "unrealised" counts open positions only (`:197-216`). |
| `livescanner.test.js` | 226 | 8 | `scanner` (`Scanner`), `market/scan` (only `S.RULES` keys) | The NIFTY 100 live scanner on a 3-stock universe: tokens held on the stream, one history read per instrument (`livescanner.test.js:111-121`); eligible picks with a plan, the flat stock not eligible (`:123-140`); the AI review can reorder and annotate but not add a stock or change eligibility, is not repeated within ten minutes and respects the daily cap (`:142-166`); sharing to the AI engine (`:168-173`); watch push (`:175-186`); off/closed states and the day record (`:188-201`); stock detail (`:203-212`); flicker counted as one call (`:214-226`). |
| `loan-batch.test.js` | 225 | 6 | `loans`, `loan-intake`, `loan-fields`, `loan-merge`, `loan-details`, `loan-files`, `pdf-pictures`, `docs` | Field extraction from a sanction letter and a statement (`loan-batch.test.js:51-63`); receipts → paid months, a bounced payment removed, duplicates counted once (`:65-75`); three papers merged into one review and one save, later papers fill gaps without overwriting typed values (`:77-126`); two different loans in one batch are warned, batch limit 12 (`:128-143`); a long document is sent to the free AI in parts of at most 22 000 characters (`:163-173`); a scanned PDF yields a page picture, read by the vision model (`:199-225`). |
| `loan-docs.test.js` | 289 | 13 | `loans` (`simulate`), `loan-intake`, `loan-schedule`, `loan-fields`, `loan-files`, `ai/loandesk`, `ai/client`, `pdf-text`, `docs` | Repayment-schedule parsing in six column layouts (`loan-docs.test.js:44-60`); bare instalments split from amount or rate (`:62-71`); field extraction and redaction of identity numbers (`:73-84`); password-protected PDFs (RC4, AES-128, AES-256) from fixtures (`:86-98`); review-then-save, ticking months (`:108-138`); applying a schedule to an existing loan (`:140-151`); cash loans (`:153-171`); the loan AI uses only NVIDIA free models (`:195-206`); AI output is redacted, checked against the document (`:208-223`); insights never name a person, `simulate` what-if (`:225-241`); a packed PDF stream ending in a line-end byte (`:243-260`); keeping and previewing uploaded files (`:262-282`); suggested loan names (`:284-289`). |
| `loans.test.js` | 217 | 9 | `loans`, `app` (`createApp`), `docs`, `config` | Input validation messages (`loans.test.js:24-40`); `dateIn` and `payoff` (`:42-47`); monthly rows made automatically up to the running month (`:49-68`); the whole-EMI and principal-only rules (`:70-101`); new terms apply from this month (`:103-118`); paid-up-to and totals (`:120-138`); soft removal and restore (`:140-150`); the HTTP routes are superadmin-only and need the `x-requested-with` header (`:152-217`). |
| `market-engine.test.js` | 553 | 34 | `market/indicators`, `market/strategies`, `market/backtest`, `market/analyze` | Indicator maths (SMA, EMA, RSI, MACD, Bollinger, ATR, ADX, Supertrend, OBV, ROC, VWAP, pivots, support/resistance, candle patterns) (`market-engine.test.js:43-177`); a no-look-ahead proof by truncating the series (`:181-200`); setups (`:204-274`); backtester fills, costs, stops, gaps, time stop, statistics (`:294-452`); the `analyze` reading: score limits, short history, returns, drawdown, relative strength, plan, chart series (`:456-553`). |
| `market-service.test.js` | 1456 | 46 | `app` (`createApp`), `market/service` (`tokenExpiry`, `isMarketHours`), `market/kite` (`parseCsv`, `loginUrl`), `market/indicators`, `market/longterm`, `config`, helper `helpers/fake-socket` | The largest end-to-end file: a full Express app against a fake Zerodha (`market-service.test.js:22-138`). Units: token expiry at 6 AM IST, IST market hours, CSV parsing, login URL (`:233-260`). Auth on every market route, Kite credentials encrypted at rest, the state-checked login round trip, session end at 6 AM (`:264-350`). Search, quotes with a 2.5 s cache, history download in 3 requests then top-up after 5 minutes, split re-download, stale data when Kite is down, token death, bad input, watchlist, scan, backtest, intraday levels (`:354-545`). Demo mode (`:549-574`). The read-only promise: only GETs to market-data paths plus a source scan of `server/market` (`:578-603`). Verdict routes (`:607-770`). The SSE price stream over a fake WebSocket (`:776-865`). Market context "tide" (`:867-942`). The screener universe download, RSI screen, board, roll-forward (`:960-1127`). The 1-minute tape, order flow, `_forming` (`:1131-1244`). Day replay and scorecard (`:1248-1322`). Weekly grouping (`:1324-1339`). Evidence-desk routes and the AI-credit "opened vs click" rule (`:1341-1418`). Expiry calendar routes (`:1420-1456`). |
| `memory.test.js` | 71 | 3 | `memory` (`MemoryGovernor`), `train-guard` (`TrainGuard`) | Memory levels: at 75 % of the heap limit caches are dropped, at most once every two minutes (`memory.test.js:12-41`); "critical" twice restarts only outside the session (`:43-59`); the train guard makes an automatic training wait while memory is tight but lets a hand-started one run (`:61-71`). |
| `morning.test.js` | 377 | 11 | `market/morning`, `morning` (`Morning`, `slotOfClock`), `robot/history` (`sessions`), `docs` | The morning-call arithmetic: targets measured from the call price in ATR units, a context needs 21 sessions, features before 9:15 are zero (`morning.test.js:70-99`); a model trained on a synthetic "gap and go" history finds the habit out of sample (`:101-131`); too little history is refused (`:133-137`); the live "soft" correction turns on only when both halves agree (`:139-160`); the rule lean (`:162-169`). The service: stages next / pre / preopen / auction / opening / handover, what is stored, scoring at 9:50 and after the close (`:240-323`); `pulseLike` before 9:35 (`:325-337`); training and evening retraining once a day (`:339-369`); square-off clocks 3:12 PM (F&O) and 3:25 PM (`:262`, `:371-377`). |
| `next-session-app.test.js` | 160 | 4 | `app` (`createApp`), `market/nse-holidays`, `config`; fixture `fixtures/nse-holiday-master.json` | The NSE holiday routes and `GET /api/admin/market/next-session` need a signed-in admin and the CSRF header (`next-session-app.test.js:84-91`); the built-in table answers and says "unverified" before NSE's list is read (`:93-116`); "check now" reads exactly one NSE URL and the calendar then says "nse" (`:118-144`); `GET /api/admin/clock` (`:146-160`). |
| `open-forecast.test.js` | 480 | 17 | `market/openfc`, `open-forecast` (`OpenForecast`, `targetOf`, `SECTION`), `market/intraplan`, `docs` | Opening-price forecast arithmetic: one row per session, the stock's beta to the index gap (falls back to 1 on thin history), the 5-paise tick, the band, the blend weights summing to 1, soft evidence as a tilt, a walk-forward backtest (`open-forecast.test.js:65-153`); learning from the scored record: expert weights, per-symbol bias, band scale, cue bias, tilt worth, plain-sentence lessons (`:159-252`); the service: target session, a morning from 8:40 to the scored open, the unattended sweep and 9:16 scoring over 12 sessions, late scoring from the day bar, void holidays, no-Zerodha and demo answers (`:306-469`); the intraday plan takes the forecast as its expected open (`:471-480`). |
| `options.test.js` | 110 | 4 | `market/options` (`buildOptionChain`, `impliedVol`, `black76`, `buildup`), `market/intraplan` | Implied volatility round trip through Black-76, the four build-up names (`options.test.js:30-41`); PCR, max pain, OI walls, ATM IV, expected move (`:43-58`); the bullish/bearish bias score (`:60-83`); options as one factor in the intraday plan (`:85-110`). |
| `otherbook.test.js` | 400 | 18 | `trading/journal` (`TradeJournal`, `csvRows`, `detectKind`), `trading/otherbook`, `trading/xlsx`, `trading/service`, `trading/broker` (`KiteBroker`), `analysis/day` (`buildDay`), `docs`; helper `helpers/xlsx-maker` | Reading a Zerodha Console ledger: only non-trade entries become "other credits & debits" (`otherbook.test.js:29-56`); totals and the DP-charge double-count rule (`:58-73`); hand entries (`:75-90`); idempotent import (`:92-106`); the Console `.xlsx` layout (`:109-132`); file-kind detection (`:140-145`); reconciling the ledger against the journal with statuses match/off/check/corrected, apply and undo (`:147-195`); the Console P&L statement and its per-head correction (`:223-283`); one "Net realised P&L" everywhere (`:288-319`); Kite's `/charges/orders` contract note replacing the estimate (`:348-400`). |
| `page-review.test.js` | 107 | 4 | `page-review` (`PageReview`), `analysis/retro-days` (`recordsBySymbol`, `dayTypeStats`) | The trader's own record per stock with habit counts (`page-review.test.js:15-21`); the free AI review of the Advisor and Screener pages starts by itself once per page, index and phase, a press may choose a paid model, records are owner-only (`:23-55`); Trade setup and Positions reviews are kept per person (`:57-87`); the Calendar's day-type statistics and review (`:89-107`). |
| `paper.test.js` | 205 | 7 | `paper/service` (`PaperService`, `sizeTrade`, `summarize`, `SECTION`), `paper/findings`, `ai/playbook`, `trading/service`, `docs` | Play-money sizing and summary totals (`paper.test.js:65-74`); a finding needs 30 or more trades and a clear edge (`:76-88`); paper auto mode never touches the real trading switch (`:90-110`); a source scan that `server/paper` cannot load the broker or trading (`:112-121`); live step and day rollover (`:123-144`); the history job writes one section into the skills file (`:146-184`); auto mode by clock (`:186-205`). |
| `picks.test.js` | 346 | 11 | `market/picks`, `picks` (`TopPicks`), `docs` | Research "Top 10": daily features (`picks.test.js:35-48`); two-sided scoring with reasons, exclusions "too thin", "too quiet", "two-sided" (`:50-79`); the second pass with verdict, edge and plan (`:81-98`); ranking with at most three per sector, list scoring and record (`:100-116`); the service after the close, in the session, before the open, with scoring and the ten-session lesson rule (`:173-245`); AI review on need (`:247-284`); RSI extremes rule 15/80 with turnover of ₹100 crore, kept 30 seconds (`:286-303`); the unattended schedule (`:305-330`); plan status (`:332-346`). |
| `prefs-compact.test.js` | 66 | 5 | `prefs` (`Prefs`, `clean`, `DEFAULTS`, `VIEWS`) | Density defaults to compact; a one-time migration of old records (version 2) and of the saved navigation order (version 3); `setup` and `learning` views can be hidden and ordered; `privacy` is a strict boolean (`prefs-compact.test.js:15-66`). |
| `premarket.test.js` | 185 | 7 | `market/premarket` (`buildMarketForecast`, `measureFollow`, `idOfCue`, `pctOf`, `crore`), `market/global` (`GlobalFeed`, `MARKETS`, `sessionOf`), `docs` | The "NSE forecast from the world": GIFT Nifty sets the expected gap before the open (`premarket.test.js:33-58`); in the session the Nifty's tide leads and GIFT is left out (`:60-73`); without GIFT the gap is the S&P 500 move times a measured beta (`:75-92`); the AI world brief's cues parsed into votes (`:94-112`); overseas exchange hours (`:114-121`); the Financial Modeling Prep feed with an encrypted key (`:123-162`); GIFT measured against the Nifty future's close (`:164-185`). |
| `previews.test.js` | 152 | 5 | `previews`, `app` (`createApp`) | Link-preview metadata for each `/vdesk` address (`previews.test.js:20-38`); the tag block with escaping and `noindex` (`:40-55`); injection into the HTML shell (`:57-66`); every page's 1200×630 PNG exists under `public/img/og` and is under 300 KB (`:68-79`); served HTML end to end, the `Clear-Site-Data` once-per-build cookie, and `/me` and `/avp` being ordinary public pages (`:81-152`). |
| `recorder.test.js` | 396 | 4 | `market/tapeflow`, `recorder` (`Recorder`, `MIN_EVIDENCE`), `docs` | The per-minute market recorder: imbalance and open-interest readings, pack/unpack, CSV, slot numbering 0…375 (`recorder.test.js:66-114`); one quote request a minute, restart mid-session, not-connected and weekend states, CSV download, index rebuild (`:116-194`); the evening learner goes into use only when out-of-sample gain is proven and fades when it stops helping (`:230-324`); too little data or no forecaster (`:326-396`). |
| `refine.test.js` | 133 | 6 | `market/refine` | The forecast refiner: volatility ratio and its 2.5 cap (`refine.test.js:14-31`); microprice and queue imbalance (`:33-44`); no record means no change (`:46-55`); the residual model leads only when proven (`:57-91`); the conformal band holds 70 % coverage (`:93-116`); the off-form alarm (`:118-133`). |
| `replay.test.js` | 256 | 10 | `market/replay`, `market/analyze` | The day replayed through the live call at every 5-minute close: no call in the first 15 minutes or after 2:45 PM (`replay.test.js:57-77`); one trade per fresh call, scored in R with costs (`:79-110`); a no-look-ahead proof by truncation (`:112-126`); open trades, stop-before-target, gaps, the 15:10 square-off (`:128-186`); cost setting, day numbers, async variant, `combine` (`:188-256`). |
| `research-auto.test.js` | 70 | 4 | `research-auto` (`ResearchAuto`, `dueRun`), `market/direction` (`buildDirection`), `docs` | Automatic research is due at 8:45 and after 16:00 on weekdays, once each (`research-auto.test.js:15-22`); it runs data-only unless AI notes are on (`:24-43`); it waits without live data or when busy (`:45-55`); `buildDirection` gives buy / watch / avoid (`:57-70`). |
| `retro-days.test.js` | 71 | 2 | `analysis/retro-days` (`retroDays`, `eventsByDate`, `repeatsOf`), `analysis/service` (`DayAnalysis`, `retroFigures`) | The Journal Retrospective: best moments against booked P&L, habit counts with "nth time" (`retro-days.test.js:16-43`); the free AI review starts by itself and is cached by its figures, a paid model on a press (`:45-71`). |
| `returns.test.js` | 95 | 5 | `trading/returns`, `trading/journal`, `docs` | Returns on principal: the capital ledger, the time-weighted monthly base, daily percentages, totals as the sum of months, no percentage without capital, risk ratios only with 20 or more days, and the ledger's validation (`returns.test.js:19-95`). |
| `robot.test.js` | 583 | 21 | `robot/levels`, `robot/engine`, `robot/improve`, `robot/compare`, `robot/service` (`PaperRobot`), `docs` | The paper robot: the Level Book (a tested level pays the bounce, a failed one pays the break, with costs) (`robot.test.js:39-55`); pooled record shrunk towards a stock's own (`:57-74`); out-of-sample skill and graduation at 15 sessions (`:76-94`); the entry gate, every check in order (`:108-133`); rulebook clamps (`:135-143`); position sizing, half booked at target 1, stops, trail, give-back, flip, 3:15 PM square-off (`:145-207`); outcome classes (`:209-237`); corrections proposed, undone, registered (`:252-331`); robot against the trader's day (`:335-366`); the service end to end, off, after 3:31 PM, restart, AI veto by id, the NIFTY 100 study (`:382-571`); a source scan that `server/robot` cannot place orders (`:573-583`). |
| `route.test.js` | 96 | 5 | `ai/route` (`classify`, `instantAnswer`) | TradeAI's router: which questions are answered instantly from desk data, which go to one model, which to the merged "deep" mixture; instant answers are tables built from data or `null` when data is missing (`route.test.js:9-96`). |
| `scan.test.js` | 200 | 9 | `market/scan` (`S.*`) | The live scanner's engine on synthetic bars: ticks build 5-minute bars (`scan.test.js:46-63`), history seeding (`:65-81`), a strong up lean and an eligible long with plan (`:83-107`), the 9:30 / 2:45 PM windows (`:109-117`), a short (`:119-129`), chop and a market-lean block (`:131-148`), RSI/VWAP stretch (`:150-156`), the call record and lean checks (`:158-184`), market lean (`:186-200`). |
| `scanner.test.js` | 48 | 3 | `market/scanner` (`validate`, `passes`, `describe`) | The user-built daily screen: condition validation (max 6, clamps), a steady riser against each condition type, a golden cross found only inside its window (`scanner.test.js:8-48`). (Not the same module as server-root `scanner.js`.) |
| `screener.test.js` | 100 | 5 | `market/universe`, `market/indicators` | The NSE-wide screener: which instruments belong (`membersOf`), which session a quote's previous close belongs to (`calendarFrom`), rolling a stored series forward or refusing it (`resolveSeries`), Wilder RSI with the live price as the last bar (`rsiNow`) (`screener.test.js:11-100`). |
| `seasonality.test.js` | 36 | 2 | `market/seasonality` | Month-by-month returns, "how often it rose", weekday table; too little history says so (`seasonality.test.js:19-36`). |
| `sensex.test.js` | 19 | 1 | `market/context` | SENSEX is asked from BSE, shown and never counted in the tide score (`sensex.test.js:7-19`). |
| `session.test.js` | 114 | 5 | `market/session`, `market/horizon`, `robot/engine`, `trading/exitcoach`, `trading/exitlevels` | The NSE day by date (old 3:30 PM close; closing auction from 3 Aug 2026; a 7 Dec 2026 row) and the broker square-off minute (3:12 PM F&O, 3:25 PM others), and that exit coach, level map, forecaster and simulations all count to the same minute (`session.test.js:15-114`). |
| `setup.test.js` | 233 | 7 | `market/setup`, `setup` (`TradeSetup`), `docs` | The "trade setup": floor-trader pivots, option OI walls, build-up classification, FII/DII and F&O-ban file parsers, the lean from the votes (`setup.test.js:18-102`); the service gathers all fifteen readings with a fake market and NSE and keeps its own schedule (`:145-205`); the lean is written at 9:14 and scored after the close (`:207-233`). |
| `setups.test.js` | 285 | 13 | `market/setups`, `market/knowledge`, `market/scan`, `setuplab` | Coded intraday set-ups (opening-range breakout, gap fade, orb5, noise-break, cpr-break), no look-ahead by truncation, backtest at the next bar's open with exact charges, edge factor shrinkage, knowledge-base packs, the evening set-up lab (`setups.test.js:43-285`). |
| `situation.test.js` | 224 | 15 | `market/situation`, `market/knowledge`, `market/scan`, `market/picks`, `market/direction` | The knowledge checks (rules of thumb applied to one stock's readings) and where they are used: scanner score and eligibility, Top 10, direction lens, AI pack text; the module has no clock, network or trading import (`situation.test.js:38-224`). |
| `snapshot.test.js` | 274 | 13 | `analysis/service` (`DayAnalysis`), `analysis/snapshot`, `docs` | Trade Analysis memory: what became of each trade's peak (six outcome classes), the day timeline, the day's profit curve, daily stop/target crossing, live-board signals joined to trades, snapshot kept and rebuilt only on change, outcomes table, learnings register with the trader's own status (`snapshot.test.js:75-274`). |
| `social.test.js` | 513 | 23 | `social/feeds`, `social/extract`, `social/service`, `social-watch`, `ai/route`, `market/premarket`, `app`, `docs` | Social Media: RSS/Atom/X parsing with a fake `fetch` (`social.test.js:86-143`), rule-based reading of items (`:147-180`), the service (presets, sources, poll, de-duplication, AI hourly budget and "only when needed" mode, brief, signal) (`:200-371`), the watcher (`:375-401`), tone, stories, desk brief, conditional GET (`:403-461`), the forecast's social vote and TradeAI instant answer (`:463-479`), route probes signed out (`:483-513`). |
| `spend.test.js` | 202 | 6 | `ai/spend` (`SpendGuard`, `wantAi`), `ai/service`, `ai/providers`, `research-auto`, `docs` | AI credit protection: a request to an AI company leaves only when a click began the work; the click follows async work but not start-up timers; every client the AI service builds is guarded; "asks" with Allow / Not now / expiry / cap of 12 (`spend.test.js:19-202`). |
| `squareoff-summary.test.js` | 32 | 2 | `trading/service` (`_squareOffs`) | The account summary names each open MIS stock's square-off time (3:12 PM until the F&O list is read, then per stock) (`squareoff-summary.test.js:16-32`). |
| `stock-research.test.js` | 53 | 3 | `stock-research`, `analysis/retro-days` | Research one stock: its events window (30 days), the trader's record with "nth time" habit counts, a free AI reading once per stock and phase, paid model on a press (`stock-research.test.js:16-53`). |
| `stream.test.js` | 339 | 17 | `market/ticker`, `market/service` (`tickQuote`), `market/context`, helper `fake-socket` | Kite's binary tick packet format at documented offsets, encode/parse round trip, ticker connect/subscribe/ref-count/reconnect/stale/refused/back-off with a fake WebSocket (`stream.test.js:18-224`); the market context's tide score, VIX, sectors, world instruments (`:226-322`); five-level market depth (`:324-339`). |
| `supervisor.test.js` | 98 | 3 | `supervisor`, `docs` | The automation supervisor: quiet hours and last finished session from the calendar; first behind duty runs, heavy duties wait for quiet hours; a failing duty is retried after 30 min, then 1 h and so on (`supervisor.test.js:22-98`). |
| `temple.test.js` | 167 | 11 | `temple`, `docs` | The "Mandir" media settings: YouTube-link ids, audio/video sniffed from first bytes, uploads in parts, list order, one-time volume migration 5 % to 1 % (`temple.test.js:26-167`). |
| `tradeai.test.js` | 606 | 20 | `ai/service`, `ai/tradeai`, `ai/chats`, `whatsapp` (`toWhatsApp`) | TradeAI against fake Anthropic and OpenAI endpoints: plan, router, brief/fuller/deep token and effort levels, fallback company one at a time, daily limit, chat jobs saved per owner, search/pin/edit/delete, stop, suggestions, MongoDB chat store, answer reuse, the planning agent and thinking levels, shared findings, deep research, attachments (`tradeai.test.js:83-606`). |
| `trading.test.js` | 794 | 26 | `app`, `trading/service`, `ai/coach`, `ai/research`, `store`, `config`, `docs`, helper `xlsx-maker` | The trading routes against a fake Zerodha: superadmin-only, switch OFF refuses every write with 423, order parameters, double click, validation, per-order limits, exits, exit-all, audit log, risk guard, journal import/upload/tags/retros, pre-trade check, alerts, flood control, live book, push channel (`trading.test.js:167-794`); plus source scans that only `trading/broker.js` can send an order (`:388-402`). |
| `train-guard.test.js` | 211 | 10 | `train-guard`, `supervisor`, `horizon`, `health`, `lifecycle`, `docs` | The restart loop of 21 Nov 2026 cannot return: automatic training waits 5 minutes after a start, a run the server did not live through is paused 30 min, 1 h, 2 h up to a day, the supervisor marks in-flight duties, health says when pm2 restarted for memory (`train-guard.test.js:23-211`). |
| `vault.test.js` | 341 | 4 | `vault`, `restore`, `docs` (`FileDocs`, `MongoDocs`), `robot/history` | Cold shelf and dump on files and a fake MongoDB, full backup, restore (dry run, cut-short file refused, nothing doubled), automatic backup rule (keep, once a day), the downloads catalogue and CSV (`vault.test.js:116-341`). |
| `verdict.test.js` | 360 | 20 | `market/analyze`, `market/verdict` | The desk verdict: weekly bars, time-frame agreement, stance, plans, circuits, ladder, a 300-market fuzz test of invariants, determinism, split detection (`verdict.test.js:47-360`). |
| `vinaypedia.test.js` | 248 | 12 | `learning/service`, `ai/learnai`, `market/knowledge`, `docs` | Vinaypedia: library by area, admins' own notes with role rules, keyword filing of official updates, feeds read with a fake `fetch`, AI lessons and a digest only on an "Allow once" ask, RBI/NSE intraday classification (`vinaypedia.test.js:50-248`). |
| `volmodel.test.js` | 114 | 3 | `market/volmodel`, `market/refine` | The HAR volatility model (beats "the usual" and "same as yesterday"), intraday seasonality, the day's scale from today's bars, the refiner's multi-day band leading only when as honest and narrower (`volmodel.test.js:35-114`). |
| `watchboard.test.js` | 128 | 6 | `watchboard`, `market/service` (`listAction`, `setListSymbols`) | The Watchlist page feed: one row per stock with quote, daily reading, delivery and nearest future; named groups and indices as tabs; Top Gainers/Losers of the NIFTY 100 (`watchboard.test.js:24-128`). |
| `whatsapp.test.js` | 217 | 8 | `whatsapp` (`WhatsAppService`, `HELP`), `docs` | WhatsApp: encrypted settings with the PIN stored as a hash, Meta's verify handshake and HMAC-signed bodies, owner-only replies once per message id, ask commands, the YES + code + PIN confirmation for trading, a 3-wrong-PIN lock for 30 minutes, the 24-hour template window, the timed update (`whatsapp.test.js:91-217`). |

Totals check: the table lists 58 files and 564 cases (the sum of the "Cases" column).

## 3. How the tests work

Common patterns, then per-file notes on what is faked and how time and randomness are controlled.

- **Runner.** `server/package.json:10` runs `node --test "test/*.test.js"`. Node runs each file in its own process, so
  files never share memory. `node --test` sets `NODE_TEST_CONTEXT` in the environment; `server/app.js` reads it at
  `app.js:1300` (social watcher off unless `socialFetch` is given), `:1651` (no train guard), `:2159` (no learning
  fetch) and two more places, so any `createApp` test automatically switches off several network users.
- **Storage.** Almost every stateful test builds `new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-…-")))`,
  a throw-away directory, or a hand-written Map-backed `docs` object (`read`/`write` with JSON round trip) in
  `page-review`, `stock-research`, `retro-days`, `scanner`, `watchboard`, `social`. The MongoDB paths are tested with a
  hand-written fake collection (`vault.test.js:21-67`, `tradeai.test.js:286-325`). Nothing under `server/data/`
  is touched.
- **Time.** Nearly all service tests inject a clock (`now: () => clock.ms`) and build timestamps with
  `Date.parse("…+05:30")`. Dates are fixed in November 2026 (a Thursday 12, Friday 13, Monday 16 and so on), so the
  tests do not depend on today's date, with the exceptions listed in section 7(d).
- **Network.** Zerodha is a fake `fetch` (`marketFetch`) that answers by URL and records every call
  (`market-service.test.js:22-138`, `trading.test.js:25-82`). WebSockets use `helpers/fake-socket`. News, X, NSE, FMP,
  Anthropic and OpenAI are `fetchImpl` stubs that return `{ ok, status, text, json }` objects.
- **HTTP.** Route tests call `createApp({ dataDir, buildDir, env: { SETUP_TOKEN }, google, holidayFetch, … })`, listen
  on port 0 of 127.0.0.1, run first-run setup through `POST /api/setup`, sign in through the fake Google flow (the
  OAuth `code` is the e-mail address, so the test chooses who signs in) and use a hand-written `request()` helper that
  adds the `x-requested-with` header on non-GET calls. The helper is copied into five files (section 7(b)).
- **Source scans.** Seven tests read server source files as text and assert the absence of patterns: `market-service`
  (`:596-603`: no `orders|gtt|portfolio|margins|positions|holdings` word under `server/market`), `learning` (`:289-295`),
  `paper` (`:112-121`), `robot` (`:573-583`), `snapshot` (`:269-274`), `situation` (`:206-210`) and `trading`
  (`:388-402`: only `trading/broker.js` may name an order endpoint). These pin the "read-only analysis, orders only through
  the broker" architecture.
- **Fixtures and helpers.** `helpers/fake-socket.js` (market-service, stream), `helpers/xlsx-maker.js` (otherbook,
  trading), `fixtures/nse-holiday-master.json` (next-session-app `:18`), four PDF fixtures under `fixtures/loans/`
  (loan-docs `:22`, `:87`). The fixture PDFs are encrypted; the test file holds a hard-coded fixture password at
  `loan-docs.test.js:5` and `:93-96` (not repeated here).

### 3.1 Per-file notes: what is faked, time and randomness

- `learn.test.js`: `FileDocs` on tmpdir; fake market with `minuteBarsBetween`, `daily`; fake `playbook` and `flight`;
  clock `clock.ms` (`:121`); no timers. A hand-built 375-minute synthetic day (`:24-34`). Deterministic.
- `learning.test.js`: fake Zerodha history call (`fakeMarket`, `:47-55`) over 5-minute bars from a linear congruential
  generator seeded by a string hash (`:27-45`); clock `clock.ms`; **real timers**: `until()` polls every 25 ms for
  up to 90,000 ms (`:221-228`) and negative checks use fixed sleeps of 100 ms (`:262`) and 80 ms (`:280`, `:285`).
- `lifecycle.test.js`: injected `proc` (an `EventEmitter`), `exit` and `crashFile`; **real waits** of 20, 80, 1,600 ms
  (`:28`, `:42`, `:57`) and a deliberate 250 ms busy loop to block the event loop (`:97-101`).
- `lists.test.js`: `Object.create(MarketService.prototype)` with a fake store; `now` counter. Deterministic.
- `live.test.js`: fake `res`/`req`; `watchDocs` uses real `setTimeout` of 40 and 20 ms (`:118`, `:131`).
- `livebook.test.js`: fake trading service and `EventEmitter` ticker; clock variable (`:66`); `wait()` of 5 and 20 ms
  (`:93`, `:134`).
- `livescanner.test.js`: fake market, ticker, docs and AI; clock `clock`; **real waits** of 10 ms and 250 ms for
  fire-and-forget AI reviews and watch pushes (`:145`, `:160`, `:181`).
- `loan-batch.test.js`, `loan-docs.test.js`, `loans.test.js`: `now` fixed at 2026-11-28 10:00 IST (`:21`); AI is a fake
  desk or fake engine client; PDFs are built in memory (`loan-batch.test.js:176-197`) or read from fixtures. `loans.test.js`
  boots the real app (`:155`) with `loanWatch: false`, `liveBook: false`, `flightWatch: false`, `now` fixed.
- `market-engine.test.js`: pure maths; seeded LCG `walk()` (`:23-39`). Deterministic.
- `market-service.test.js`: full app against the fake Zerodha, clock `clock.ms` (Thu 12 Nov 2026 10:15 IST) shared by
  the app and the fake (`:144`, `:168`); pollers that would read Zerodha's positions are switched off (`flightWatch: false`,
  `liveBook: false`, `:166`); `marketGaps` set to 0. Real timers: the screener sync polls up to 600 × 10 ms (`:951-956`);
  SSE tests use `until` with a 3,000 ms deadline.
- `memory.test.js`: injected `read`, `now`, `restart`. Deterministic.
- `morning.test.js`: made-up 140-day, 12-stock history with a planted "gap and go" habit (`:32-60`), seeded LCG
  (`:17`); fake market whose quotes depend on the test's clock (`:174-225`). Deterministic.
- `next-session-app.test.js`: real app, `holidayFetch` fake; **no `now` is injected** and the pollers are not switched
  off, so the real clock decides "today" (`:103-108`, `:138-143`); `/api/admin/clock` assertions compare with `Date.now()`
  (`:151`, `:157`).
- `open-forecast.test.js`: seeded generator (mulberry-style, `:18-27`) with `history()` of 320 days; clock `clock.t`.
  Deterministic; asserts are tolerance bands.
- `options.test.js`: `NOW` constant (`:11`), Black-76 prices built in the test (`:19-21`). Deterministic.
- `otherbook.test.js`: tmpdir journals; `fl()` builds fills with a module counter `nf` (`:136`); fake Kite contract-note
  `fetch` (`:341-346`); `.xlsx` built by `makeXlsx`. Deterministic.
- `page-review.test.js`, `retro-days.test.js`, `stock-research.test.js`: Map-backed docs, fake `ai` with
  `engine.client`; **10 ms real sleeps** to let a free review "start by itself" finish (`page-review.test.js:45`, `:50`,
  `:75`, `:85`; `retro-days.test.js:63`; `stock-research.test.js:47`).
- `paper.test.js`: stub market, `waitFor` polling every 5 ms up to 200 times (`:57-63`). Clock `clock.ms`.
- `picks.test.js`: stub market with `shapes` of seven made-up stocks (`:125`) and LCG candles; clock `clock.ms`;
  `setImmediate` yields for AI reviews (`:272`, `:276`).
- `prefs-compact.test.js`, `route.test.js`, `scanner.test.js`, `screener.test.js`, `seasonality.test.js`,
  `sensex.test.js`, `squareoff-summary.test.js`, `watchboard.test.js` (except where noted), `volmodel.test.js`,
  `refine.test.js`, `options.test.js`, `replay.test.js`, `scan.test.js`, `setups.test.js`, `situation.test.js`,
  `verdict.test.js`: pure functions or injected clocks, seeded generators; deterministic.
- `premarket.test.js`: fake FMP `fetch` returning `Response` objects (`:123-162`); one literal wall clock: the world
  brief is stamped `new Date().toISOString()` (`:101`).
- `previews.test.js`: real app on a temp `build/` with two hand-written HTML shells; **no `now`**; checks real PNG files in
  `public/img/og` (`:68-79`).
- `recorder.test.js`: fake market answering `quotes` by key (`:22-64`); clock `now` variable; synthetic sessions written
  straight to the cold shelf (`:197-228`); a fake forecaster that generates 2,760 rows per stock-session (40 repeats × 69 bars), about 132,000 rows over 12 stocks and 4
  sessions (`:253-262`).
- `research-auto.test.js`, `supervisor.test.js`, `train-guard.test.js`: injected clocks; train-guard's last test reads
  `Date.now()` for a health-check fixture (`:196`) and writes `last-stop.json` into a temp dir.
- `robot.test.js`: stub feed with a settable price `px`; 20-second steps of the injected clock; fake Zerodha history of 24
  weekdays × 75 bars from a seeded generator (`:506-528`). One 80 ms sleep (`:450`).
- `setup.test.js`: world fake with a settable clock (`:105-143`), `isTradingDay: () => true`.
- `snapshot.test.js`: scripted price path (`:20-35`), clock `clock.ms`. Deterministic.
- `social.test.js`: `NOW` constant (9:00 IST Mon 16 Nov 2026), fake `fetch` with route table (`:36-52`); the route
  test uses `createApp` with `socialFetch`, `socialWatch: false`, `alertWatch: false`; one 250 ms sleep (`:181`).
- `spend.test.js`: asserts that the "click" context follows async work, timers made by the request and a job that
  outlives it, using real timers of 2 to 10 ms (`:51-78`); the mechanism is probably Node's `AsyncLocalStorage`
  (inferred; not checked in `ai/spend.js`).
- `stream.test.js`: all connection tests use real timers with tiny intervals (`retryMs: 5`, `idleMs: 25`, `staleMs: 10000`
  or 60, `:102`, `:181`) and `until(…)` deadlines of 2,000-3,000 ms.
- `temple.test.js`: tmpdir; upload ids from a counter (`:22-23`). Deterministic.
- `tradeai.test.js`: fake Anthropic/OpenAI endpoints by URL (`:19-52`); `AiService` gets `now: () => Date.now()` (`:73`),
  so the clock is real. Polling loops of 10 ms up to 3 s (`:191-199`) and a fixed 600 ms wait to prove a stopped answer is
  not saved (`:253`).
- `trading.test.js`: real app with `now` fixed (Thu 12 Nov 2026 10:15 IST, `:105`); `clientRef` made from `Date.now()` plus a
  counter (`:159`); the flood-control test depends on the real-time window of the rate limiter (`:611-625`).
- `vault.test.js`: fake MongoDB (`:21-67`); backups use an injected `now` (`:187`). Deterministic. The restore CLI test
  replaces `console.log` temporarily (`:259-266`).
- `vinaypedia.test.js`: feed bodies built in the test; `fetchImpl` answers by publisher URL (`:37-43`); clock `clock`.
- `whatsapp.test.js`: fake Graph API `fetch`; message ids from `String(Math.random())` (`:85`), so ids are random but
  unique; confirmation codes are read back from the reply, never predicted; the `at()` clock is injected.

## 4. Interfaces: HTTP routes exercised end to end

Only six files in this half drive real HTTP: `market-service`, `trading`, `loans`, `next-session-app`, `previews` and
`social`. Everything else calls module methods directly. Each line gives the first call found; status codes are the
ones the test asserts.

| Method and path | What the test asserts | Where |
|---|---|---|
| `POST /api/setup`, `GET /api/auth/google/start`, `GET /api/auth/google/callback` | First-run setup with a token, then the fake sign-in used by every route test | `market-service.test.js:206-210`, `loans.test.js:186-191`, `trading.test.js:140-146` |
| `GET /api/auth/status` | Anonymous flood: refused with 429, `Retry-After` header, `{error:"rate_limited"}`; the signed-in owner is not affected | `trading.test.js:611-625` |
| `PUT /api/admin/market/kite`, `GET …/kite/login`, `GET …/kite/callback` | Credentials validated (400), stored encrypted, never echoed (hint `abc…78`); forged or missing state refused with `kite=error`; checksum-signed exchange; token encrypted at rest; wrong secret reported in Zerodha's words | `market-service.test.js:270-336` |
| `GET /api/admin/market/status` | `mode` is `kite` until 6 AM IST next day, then `none`, with `configured` kept | `market-service.test.js:318-349` |
| `GET …/market/search?q=`, `GET …/market/quotes[?symbols=]`, `GET/PUT …/market/watchlist` | Search of equities and indices; quote mapping and the 2.5 s cache; per-symbol cache; watchlist cleaned, de-duplicated, capped at 40 (400 at 41) | `:358-391`, `:495-505`, `:693-704` |
| `GET …/market/analysis/:symbol`, `…/backtest/:symbol?strategy&cost`, `…/intraday/:symbol`, `…/scan` | History downloaded in 3 requests then topped up after 5 minutes; split re-download; stale data when Kite is down (200 `stale:true`, or 502); 404 unknown, 400 bad symbol; backtest returns 7 rows | `:393-545` |
| `PUT …/market/demo` | Demo mode: only `DEMO-` symbols, zero Zerodha calls | `:549-574` |
| `GET …/market/verdict/:symbol` | Live quote, circuits, today's 5-minute bars, long-term view; refuses a quote far from history ("corporate action"); degrades to saved data | `:607-770` |
| `GET …/market/stream?symbols=&focus=` (SSE) | `status`/`tick` events; 401 anonymous; order book and flow only for the focus stock; subscription released when the page leaves | `:776-865`, `:1174-1211` |
| `GET …/market/context` | Tide 76 "Rising", breadth, world instruments; 502 after the stale window (3 minutes beyond 20 s) | `:867-942` |
| `POST …/market/screener/sync`, `GET …/screener/status`, `…/screener/rsi`, `…/screener/board` | Background universe download (124 stocks in the fake), resume, rate-limit retry; RSI search filters and 400 messages; board with breadth | `:949-1127` |
| `GET …/market/tape/:symbol?interval=1|5`, `GET …/market/scorecard`, `GET …/market/replay/:symbol?cost=` | 1-minute tape with opening range and quick read; day replay and watchlist scorecard; cost clamped to 1 and defaulted to 0.1 | `:1131-1322` |
| `GET …/market/evidence`, `…/evidence/:symbol`, `…/evidence/positions?list=`, `PUT …/evidence/ai`, `POST …/evidence/:symbol/open`, `POST …/evidence/:symbol/ai`, `GET /api/admin/ai/spend` | Board has 40 techniques and 20 live readings; opening a stock reaches the AI guard as "opened", never as a click, and the board button is a click; missing CSRF header gives 403 | `:1341-1418` |
| `GET …/market/expiries`, `POST …/market/expiries/refresh` | NSE Tuesday / BSE Thursday expiry tables (52 rows); refresh needs the header; with a fake fetch it makes two GETs to `api.kite.trade/instruments/NFO` and `/BFO` | `:1420-1456` |
| `GET /api/admin/market/next-session`, `GET /api/admin/stock/holidays`, `POST …/stock/holidays/nse/refresh`, `GET /api/admin/clock` | Signed-in and header needed; built-in table "unverified" before NSE's list; check-now reads exactly one URL `https://www.nseindia.com/api/holiday-master?type=trading`; clock route is `no-store` with `t1 <= t2` | `next-session-app.test.js:84-160` |
| `GET/POST /api/admin/loans`, `PUT …/loans/:id`, `PUT …/loans/:id/months/:month`, `POST …/loans/:id/paid-upto`, `DELETE …/loans/:id`, `POST …/loans/:id/restore` | 401 signed out, 403 for an admin, 403 without the header, 200/201 for the owner; unknown month 404 "There is no row for that month."; bad rate 400 | `loans.test.js:196-212` |
| `GET /vdesk…`, `/vdesk/stock-report?view=`, `/vdesk/social`, `/me`, `/avp…`, `/` | Per-page link preview tags, `X-Robots-Tag` and `Cache-Control: no-store` on `/vdesk`; `Clear-Site-Data: "cache"` once per build via `vdesk_build` cookie; `/me` and `/avp` are ordinary public pages with no redirect | `previews.test.js:81-152` |
| `GET /api/admin/social`, `…/social/feed`, `POST …/social/refresh`, `PUT …/social/creds`, `POST …/social/sources` | Signed out only: 401 or 403. The test title promises more (see 7(d)) | `social.test.js:506-509` |
| `GET …/trading/summary|status|audit|risk|live|discipline`, `PUT …/trading/switch|limits|risk`, `POST …/trading/orders|exit|exit-all|sell-holding|preview`, `PUT/DELETE …/trading/orders/:variety/:id` | Superadmin only (403 for an admin); account readable while the switch is OFF (409 until connected); with the switch OFF every write is 423 `trading_off` and nothing reaches Zerodha; orders carry `tag: vptdesk`, price rounded to the tick, market orders carry `market_protection: -1`; a repeated `clientRef` replays the first answer; limits stop opening orders (422) but never an exit; exit-all needs the words "EXIT ALL"; risk lock returns 423 `risk_locked` for new risk while exits pass | `trading.test.js:167-499`, `:526-582` |
| `GET/PUT/POST/DELETE …/trading/journal…` (`import` CSV, `upload` in parts, `upload/:id/:part`, `upload/:id/finish`, `files`, `files/:id`, `files/:id/reimport`, `tags`, `retro`, `retros`, `retros/:id`) | CSV and `.xlsx` tradebooks read into the journal, the original bytes kept, duplicates detected, bad type/size/order refused, a retrospective saved and listed | `trading.test.js:501-524`, `:649-735` |
| `GET/POST …/market/alerts`, `POST …/alerts/:id/fired`, `DELETE …/alerts/:id`, `GET …/market/edge`, `…/edge/:symbol`, `…/market/signals` | Behind the sign-in; alert symbol upper-cased; firing returns `first:true`; none reaches an order endpoint | `trading.test.js:584-609` |

Schedulers, timers and live topics inside this half are exercised by calling `tick()` or the loop method directly
with an injected clock (for example `LearnWatch.tick` `learn.test.js:145`, `Morning.tick` `morning.test.js:363`,
`TopPicks.tick` `picks.test.js:307`, `Recorder.tickOnce` `recorder.test.js:130`, `Supervisor.tick`
`supervisor.test.js:44`, `WhatsAppService.tick` `whatsapp.test.js:209`). Only `live.test.js` tests the topic mechanism
itself (`topicsForRoute`, `LiveHub.publish`, `watchDocs`). Environment variables: tests pass `env: { SETUP_TOKEN: "…" }`
to `createApp` and never read real variables, except that `NODE_TEST_CONTEXT` set by the runner changes `app.js` behaviour.

## 5. Calculations pinned by the tests

For each group: the exact expected numbers, and whether they look independently derived (worked out by hand in the
test or its comment) or copied from what the implementation outputs. "Tolerance" means the test accepts a band, not an
exact number.

### 5.1 Indicators, setups, backtest, analysis (`market-engine.test.js`, `replay.test.js`, `verdict.test.js`)

- **EMA seed.** `ema([1..6], 3)` is `[null, null, 2, 3, 4, 5]`: the first value is the mean of the first three, the
  smoothing factor is 0.5 (`market-engine.test.js:46`). Hand-derived. A series shorter than the period gives all `null`
  (`:48`).
- **RSI.** Wilder's 14-period worked example, 19 published values checked to ±0.1 (`:51-58`); a steady rise gives 100,
  a steady fall 0, no movement 50 (`:60-66`). Published values: independent. `screener.test.js:79-100` repeats the
  extremes for the live-price version.
- **Bollinger.** `[2,4,4,4,5,5,7,9]`, period 8, 2 deviations: mid 5, upper 9, lower 1, %B 1 (population standard
  deviation 2) (`:81-88`). Hand-derived. `learn.test.js:68-69` gives 100.5 / 101.5 / 99.5 for an alternating 100/101 series.
- **ATR, true range, ADX, Supertrend, OBV, VWAP, pivots.** Flat bars with range 1 give ATR 1 from bar 14
  (`:90-95`); a 10-point gap gives true range 10.5 (`:97-101`); a steady uptrend gives ADX above 40 and +DI above
  −DI, flat gives 0 (`:103-110`); OBV `[0, 50, 20, 20]` (`:129`); VWAP of two bars 17.5 (`:133-138`); pivots from
  H110 L100 C105: P105, R1 110, S1 100, R2 115, S2 95, R3 120, S3 90 (`:141-153`). Hand-derived.
- **Backtester.** A signal on bar i fills at bar i+1's open: entry 102 (not 100.5), exit at the open after the exit
  signal, 110 (`:294-312`); default cost 0.3 % per round trip, `returnPct` −0.3 for a flat trade (`:314-326`); a stop
  fills at the stop (exit 95, R = −1) but a gap through it fills at the open (90, R = −2) (`:328-349`); stop and exit
  rule on the same bar: stop wins (`:351-362`); a trade is skipped when the open already gaps below the stop
  (`:364-373`); a 3-bar time stop sells after 4 bars (`:386`); statistics for +10 %, −5 %, +10 %: win rate 66.7, average win
  10, average loss −5, payoff 2, profit factor 4, expectancy 5, total return (1.1 × 0.95 × 1.1 − 1) × 100,
  "too few trades to trust" (`:394-427`). Hand-derived.
- **Analysis.** Fewer than 30 bars is refused (`:456-460`); max drawdown 25 % with the peak on bar 399 (`:486-503`);
  score bounded to ±100 with each factor within its own maximum and the total equal to the factor sum (`:462-475`);
  chart series trimmed to 120 bars (`:545-553`).
- **No look-ahead.** Every indicator (22 keys plus Bollinger and stochastic) and every setup decision on bar i is
  unchanged when bars after i are removed, at cut points 230, 300 and 377 of a 420-bar series (`:181-200`); the same
  idea for 5-minute set-ups (`setups.test.js:59-66`, every third bar from 300) and the day replay (`replay.test.js:112-126`).
- **Replay.** No call in the first 15 minutes (steps at 09:20 and 09:25 are `no-trade`); no new call at or after 14:45;
  the last step at 15:30 is `closed` with no score (`replay.test.js:62-67`); entry at the close where the call appears;
  target 1R away; a bar touching both stop and target counts as a stop; a gap of three risks beyond the stop loses about
  −4R (`:153-167`); "no stop and no target" exits at 15:10 after 3 Aug 2026 (`:176-186`); cost in R is
  `costPct/100 × entry ÷ |entry − stop|` (`:99`); default cost 0.1 % (`market-service.test.js:1273`). Most checks are
  identities of the implementation's own formulas, so they pin consistency rather than an independent value.
- **Verdict.** Targets at 1R, 2R, 3R (`verdict.test.js:104-106`); a direction is never called unless the daily score is
  at least +15 (bullish) or at most −15 (bearish) (`:298-299`); composite within ±100, conviction 0 to 100 (`:293-294`);
  ladder sorted with exactly one "you are here" row (`:322-323`); a live price half the saved close (a split) gives no
  verdict (`:334-340`).

### 5.2 Live scanner and set-ups (`scan.test.js`, `livescanner.test.js`, `setups.test.js`, `situation.test.js`)

- **Bars from ticks.** A 5-minute bar's volume is the difference of the day's running volume totals: 6,100 − 5,000 gives
  1,100, then 6,500 − 6,100 gives 400 for the next bar (`scan.test.js:46-63`). Independent.
- **Plan.** Stop 0.4 to 1.6 ATR from the entry; first target at 1.5R (`:105-106`). Strong up lean needs score ≥ 50 and
  agreement ≥ 0.75 in the fixture (`:90-91`, tolerance).
- **Eligibility windows.** Not before 9:30, not after 2:45 PM (`:109-117`); an RSI of 84 and a price 4 ATR from VWAP
  block a long (`:150-156`); a first target too close to clear charges and slippage blocks, and a "midday lull" needs a
  higher score (the fixture uses 40 vs 50) (`situation.test.js:150-167`). The exact thresholds live in `S.RULES`;
  `livescanner.test.js:211` only checks that the keys of the view's `rules` equal `Object.keys(S.RULES)`.
- **Call record.** A call is followed to its target, its stop or the day's square-off (`scan.test.js`; 30 minutes until 31 Dec 2026); a lean is settled 15
  minutes later (`:180-182`); a stock flickering at a rule's edge counts as one call (`livescanner.test.js:214-226`).
- **Set-up edge.** Nothing is counted below 30 trades; above, the mean R is shrunk: 40 trades at +1.4 / −1.1 give
  `avgR` 0.15 and an edge factor between 0 and 0.6; 600 trades at −0.3 R give a factor below −0.8 (`setups.test.js:96-109`).
  A set-up with no record votes with weight 6, with a measured record weight 12, and a losing record argues against its
  own side (`:127-139`). Set-up rewards: ORB 1.5R (`:52`), orb5 and noise-break 3R (`:202`, `:239`), orb5 needs 3 times
  the usual opening volume (`:205`).
- **Charges.** `costOf(1000, 1000, 100, true)` (₹1 lakh in, ₹1 lakh out) must fall between ₹70 and ₹90 (`:183-189`,
  tolerance).
- **Knowledge checks.** At least 20 checks, unique ids, each tied to an existing topic (`situation.test.js:38-46`); a
  knowledge vote has scanner weight 8 (`:136-146`); a round number within 0.12 % is "info" and moves no vote (`:215`); a
  volume climax is relative volume 4.2 with VWAP stretch 3 ATR (`:218-223`).

### 5.3 The learners (`learn`, `learning`, `morning`, `open-forecast`, `recorder`, `refine`, `volmodel`, `robot`)

- **Level learner.** On the synthetic day the previous day's high 102.6 is tested twice: first from below in the first
  45 minutes on high volume with sellers holding the book, outcome "held"; second later, outcome "broke"
  (`learn.test.js:80-90`). Ten identical days give 20 held, 20 broke, 40 tests, 50 %; the first-45-minutes bucket 100 % of
  20; the lesson text "held on 50% of 40 tests" (`:96-117`). A record is quoted only with enough tests (one day: none).
  Hand-derived from the construction of the day.
- **LearnWatch.** Studies today and the three trading days before it (4 days × 2 stocks = 8 reads), then 3 more days ten
  minutes later (total 7), nothing within the next 5 minutes (`:141-177`). A failed read marks nothing as done (`:186-190`).
- **Shared research.** A finding is fresh for a time that fits its kind: after 15 minutes an "exit" opinion is stale
  while "exit-levels" and "ensemble-live" are fresh; a finding made at 806.5 is reused at 806.5 but not at 812 because the
  price moved more than 0.6 % (812 / 806.5 = +0.68 %) (`:235-239`).
- **History download.** Windows of at most 90 days (limit 100) (`learning.test.js:103`), four to five windows per stock-year,
  "about a year" is 245 to 265 sessions (`:107`), stored size under 1,200 KB for three stocks (`:112`); a stock that just
  failed is left for 10 minutes (`:130-132`); a top-up is one window per stock (`:153`); the last stored session is today
  only after 3:35 PM on a weekday (`:81-86`).
- **Day-trading predictor.** Out of sample at least 120 sessions, top-ten rate above the base rate by more than 0.1, state
  "graduated"; with all stocks alike, mean lift under 0.05 and not graduated (`:179-217`). Tolerance bands on seeded data.
- **Morning call.** A context needs 21 earlier sessions (`morning.test.js:86-92`); features before 9:15 carry zero
  session-so-far inputs (`:93-94`); trained on the planted habit, direction to 9:45 right on more than 0.7 of unseen
  calls, skill above 0.2, at least 20 test sessions (`:111-114`); the live "soft" correction needs both halves of the
  sessions to agree and at least 10 sessions of evidence (`:139-160`); calls are stored for stages `pre` (08:45), `preopen`
  (09:05), `auction` (09:10), `o2` (09:27, the 9:25 bar), scored at 09:50 and 15:45 (`:240-323`); square-off 3:12 PM for
  an F&O stock, 3:25 PM otherwise (`:262`, `:371-377`). Statistical tolerance, no copied output.
- **Opening-price forecast.** Prediction sits on the 5-paise tick (`open-forecast.test.js:101`); blend weights sum to 1
  (`:105`); thin history (20 sessions) falls back to beta 1 (`:89-91`); a gap of 40 % is dropped from learning (`:78-80`);
  walk-forward on 320 days: at least 100 sessions, mean error under 0.6 of "flat", inside-band 55 to 85 %, direction at
  least 70 % (`:145-153`); with a record: index weight above 0.6, six forecasts do not move the weights more than 0.2 from the
  prior (`:159-177`), a stock that opens 0.3 % above its forecast every time gets a bias between 0.2 and 0.3 (`:179-200`),
  band scale above 1.4 when misses are twice the band (`:202-218`), cue bias 0.07 to 0.1 for a cue reading 0.1 high
  (`:213`), the sweep yields 24 scored forecasts over 12 sessions and 12 cue checks (`:384-421`). Re-forecast throttle
  is 3 minutes (`:326`); the 9:00 freeze (`:336-345`); void holiday (`:438-451`).
- **Recorder and tape.** Slot 0 is 09:15, slot 375 is 15:30, 15:31 is −1 (`recorder.test.js:111-113`); market imbalance is the
  average over the stocks read (0.5 ÷ 13) (`:90`); one quote request a minute covering 16 NSE keys plus the nearest-month
  futures only (`:139-140`); the evening learner needs at least `MIN_EVIDENCE` out-of-sample forecasts and a gain above
  0.01 to go "in use", and the gain falls below 0.01 when readings stop helping (`:286-323`). A tilt is a small
  correction: `up[2] > 0.05`, `up[2] <= 0.5` (`:299`).
- **Refiner.** Volatility ratio capped at 2.5 (`refine.test.js:30`); microprice 100.09 for bid 100/ask 100.1 with 9,000
  vs 1,000 queued, queue imbalance 0.8 (`:34-37`); conformal band holds 70 % (±0.04) where the old band holds under 55 %,
  then the half-width is 1.4 to 2.1 (`:104-111`); a wild session's band is more than 1.8 times wider (`:113-114`); the
  off-form alarm needs far more than ten checks and misses about three times the usual (`:118-133`); the multi-day band
  needs a better interval score than the today-only band by at least 2 % (`volmodel.test.js:105`). Tolerance bands.
- **HAR volatility.** HAR error under 0.9 × "the usual" and under "yesterday", skill above 0.1, past-day weights sum above
  0.4, intraday pattern: open above 2, midday below 0.9, close above 1.3 (`volmodel.test.js:44-49`); a history forecast is
  used only for the session after it was made and not after 15 days (`:81-85`).
- **Robot rulebook.** Minimum score 45, midday lull 53, trade limit 8, three open, day loss limit −1.6 %, "closed it a moment
  ago" block (`robot.test.js:108-133`); clamps: min score 35, give-back 60, risk 1, side bump 15, capital 10,000
  (`:135-143`); position size `min(floor(10,00,000 × 0.5 % ÷ risk), floor(25 % of capital ÷ price))` (`:150`); half booked at
  target 1 and the stop moved to the entry or better (`:152-157`); a break-even-exit proposal moves `beR` from 1 to 0.85
  (`:262-268`); at most two proposals a day (`:296`); a correction is judged five sessions later (`:303-315`); graduation
  at 15 sessions, 13 evaluated of 18 (`:76-94`); the Level Book needs at least 8 sessions to be consulted (`:550`).
  Hand-derived from the construction in most cases.
- **Square-off minute.** F&O stocks: 3:12 PM (minute 912); others 3:25 PM (925); before 3 Aug 2026 3:15 PM; the
  backtest's last bar is 15:10; forecaster `MODEL_VERSION` is pinned to 4 (`session.test.js:96`).

### 5.4 Journal, returns, other credits, loans, charges

- **Returns on principal.** Principal 1,00,000 from 1 Oct and 50,000 more from 16 Oct: the October base is 1,25,000 (11
  weekdays on each), net 2,000 gives 1.6 %; daily 3,000 on 1,00,000 is 3 % and −1,000 on 1,50,000 is −0.67 %; two months on
  their own principal add to 7 %; risk ratios need at least 20 days (`returns.test.js:28-69`). Hand-derived.
- **Other credits and debits.** A Console ledger gives four entries (−15.34 DP, −354 AMC, +1,200.50 dividend, −22.10
  interest) (`otherbook.test.js:33-38`); totals credits 1,200.50, debits −369.34, total 831.16 with one DP charge "covered"
  by the day's estimated charges (`:71`). "Net realised P&L = realised − charges + other credits and debits" is checked to
  agree in the period, calendar, days, Day-book record and returns (`:288-319`). Hand-derived.
- **Contract note.** Fake contract note: BUY order 29.5, SELL order 36.5, total 66, heads brokerage 40, STT 10, stamp 3,
  GST 8 (`:375-377`, built from the fake's own formula, so it pins the plumbing). Console P&L head mapping
  (`:224-233`).
- **Live book.** `pnl = sellValue − buyValue + quantity × price`: 0 − 49,500 + 50 × 1,010 = 1,000; short 26,000 −
  20 × 1,295 = 100; overnight M2M 400; multiplier 1,000 for a currency future gives 400; day total 1,280; a squared-off
  intraday position's P&L 1,627.85 counts as "booked", unrealised 0 (`livebook.test.js:15-56`, `:197-216`). Hand-derived.
- **Loans.** EMI for ₹3,00,000 at 12 % over 24 months computed in the test (`loan-batch.test.js:31`); first interest row 3,000;
  closing 0; 120,000 at 12 % over 12 months gives first interest 1,200 (`loan-docs.test.js:95`); "whole EMI" rule takes
  12,000 off 5,00,000 (488,000); "principal only" takes 12,000 − 3,750 (`loans.test.js:76`, `:93`); a month's total EMI due 17,000 for
  two loans (`:136`). Hand-derived. `simulate()` what-if: a lump sum shortens months and interest, or lowers the EMI
  (`loan-docs.test.js:236-240`, inequalities).
- **Trading routes.** Per-order limits `maxQty 1000`, `maxValue 200000` (`trading.test.js:279`); a risk lock at daily loss
  5,000 with M2M −6,000 (`:476-482`); pre-trade check: margin 15,000 for 10 × 1,500, charges 25.36, breakeven ₹2.54 a share
  (25.36 ÷ 10) (`:536-538`, `:643`). The fake margin calculator returns `quantity × price × (0.2 for MIS)` so the margin figure
  is defined by the test fixture, not by Zerodha.

### 5.5 Market data, feeds, context

- **Kite token.** Expires at 06:00 IST on the day after login, or the same day when logged in before 06:00
  (`market-service.test.js:233-241`). Hand-derived.
- **Tick packets.** Prices are integers in paise (`152050` is 1520.50); equity full packet 184 bytes with the fields at
  offsets 0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 60, 64, 68, 124, 128; index packet 32 bytes; quote 44; last price 8;
  currency prices carry seven implied decimals (`884025000` is 88.4025) (`stream.test.js:18-67`). Independent of the
  implementation (documented layout).
- **Tide.** Factor maxima add to 100; a falling market scores −60 or lower, a rising one 90 or more with the 5-minute trend worth
  15; the fixture in `market-service.test.js:884` gives exactly 76 "Rising" (`:889`), which is copied from the implementation.
- **Screener.** RSI with live price as the last bar equals `rsi([...closes, last])`; 124 stocks in the fake; RSI window
  limits "between 2 and 50" (`market-service.test.js:1059`); quote batch shared 20 s (`:1054`); a stock's series one session
  behind rolls forward from the quote's previous close with no download (`:1101-1127`); a 1:1 bonus (history halved) is
  refused as "rebased" (`screener.test.js:68`). Hand-derived.
- **Options.** IV read back from a Black-76 price within 0.002; ATM IV 25 ± 1.5; PCR above 1; max pain between the walls;
  bias score at least +25 bullish and at most −25 bearish (`options.test.js:30-83`). Tolerance.
- **Premarket.** GIFT +0.6 % on a 24,000 close gives gap 0.6 % and expected 24,144 (`premarket.test.js:47-49`); without GIFT
  a measured beta of 0.4 (±0.08) and `r2 > 0.5`, and a −2 % S&P gives a gap between −1 % and −0.6 %
  (`:86-91`); a settled GIFT 0.00 % is not read as a flat open and shows "+0.47 % above the Nifty's close" (`:176`).
- **Setup readings.** Pivots from H110 L90 C100: 100, 110, 90, 120, 80, 130, 70 (`setup.test.js:19-20`); 2,500,000 OI ÷ 75 = 33,333
  lots (`:43`); build-up breadth (2 + 0.5 − 1 − 0.5) ÷ (2 + 0.5 + 1 + 0.5) = 0.25 (`:68`); the lean is scored when
  `|score| >= 12` (`:221`); board read every 2 minutes, flows every 30 minutes, ban list once a day (`:193-198`, `:229`).
- **Top 10.** Rank keeps at most three names per sector (`picks.test.js:100-104`); `scoreList` gives moves +2 % and +3 %,
  universe average −0.25 %, edge 2.5 %; the record of two sessions gives hit rate 50 %, average 0.75 % (`:104-115`);
  RSI extremes at 15 and 80 with ₹100 crore turnover, cached 30 seconds (`:286-303`); the skills file is written after
  10 sessions (`:238-244`); times 8:35 pre-market, re-rank every 5 minutes, evening list after 3:45 PM (`:305-330`).
- **Seasonality.** January returns +1 % a trading day for two years: January average above 20 %, "rose" 100 %
  (`seasonality.test.js:19-32`).

### 5.6 Operations (lifecycle, memory, guards, spend, backup)

- **Crash handling.** More than 3 unhandled rejections inside 1 second exit with code 1 (`lifecycle.test.js:50-58`); a hung
  flush is cut after `flushMs` (30 ms in the test); graceful shutdown deadline test 60 ms; stall warn at 100 ms (`:96`).
- **Memory.** 600 MB of an 800 MB heap limit (75 %) is "tight"; caches are dropped at most every 2 minutes; 950 of 1,000 MB
  RSS (95 %) is "critical", and a restart happens only outside the session after repeated critical readings
  (`memory.test.js:12-59`).
- **Train guard.** Automatic training waits 5 minutes after a start; the pause after n dead runs is 30, 60, 120, 240, 480,
  960, 1,440, 1,440 minutes (`train-guard.test.js:83`); a click is never held back.
- **Supervisor.** Failed duty retried after 30 minutes, then 60 (`supervisor.test.js:74-80`); quiet hours are outside the
  session and all day on holidays (`:22-32`).
- **AI spend.** At most 12 asks kept; "Not now" snoozes 2 hours; an ask expires after 3 hours (`spend.test.js:186-201`).
- **WhatsApp.** A wrong PIN three times locks trading for 30 minutes; the confirmation code is 6 digits; the unconfirmed order
  is gone after 3 minutes; plain text only inside 24 hours of the owner's last message; the timed update is not repeated
  inside its interval and goes again after 31 minutes (`whatsapp.test.js:171-217`).
- **Backups.** File name `drishtiai-backup-2026-11-19-163000.ndjson.gz` (`vault.test.js:192`); counts 3 documents, 2 log
  entries, 3 list items, 1 cold record (`:193`); one automatic backup a day (due after 21 hours in the test, `:273-274`);
  `keep` 1 trims older backups at once, 99 is ignored (`:275-281`).
- **Live channel.** At most 300 events are kept; a client reconnecting with an older boot id or a gap beyond 300 gets
  `resync` (`live.test.js:49-57`).

### 5.7 Determinism, IST handling, look-ahead and NSE session handling

- **Randomness.** Generators are all seeded: LCG `1103515245 / 12345` (`market-engine`, `picks`, `verdict`, `replay`),
  `1664525 / 1013904223` (`learning.test.js:27`, `morning.test.js:17`, `scan`), `16807` (`refine`, `volmodel`) and a
  mulberry-style generator (`open-forecast.test.js:18`). `Math.random` appears only for WhatsApp message ids
  (`whatsapp.test.js:85`).
- **Wall clock.** Six places read the real clock: `tradeai.test.js:73` (the service clock), `next-session-app.test.js`
  (the app's "today"), `premarket.test.js:101`, `train-guard.test.js:196`, `trading.test.js:159` (unique references only) and
  the lifecycle timers.
- **IST versus UTC.** Every timestamp is written with an explicit `+05:30`, or as UTC minus `5.5 h`
  (`setup.test.js:16`, `supervisor.test.js:14`, `research-auto.test.js:13`). No test runs under a non-UTC machine time zone
  setting; none asserts that the code ignores the machine's local zone (suspected gap).
- **Look-ahead.** Truncation proofs exist for indicators, setups and replay (5.1). The learners are judged "out of sample"
  (skill series where the first five sessions have no earlier book, `robot.test.js:82`; test sessions after a train split,
  `morning.test.js:110`). The level learner test claims "nothing looks ahead" in its title (`learn.test.js:75`) but asserts only
  the classifications.
- **NSE session.** Pre-open and auction: the morning call's `preopen` at 09:05 and `auction` at 09:10 (`morning.test.js:266-282`);
  open forecast frozen at 09:00 and scored 09:16; closing auction since 3 Aug 2026, 72 slots to 3:15 PM, and the 7 Dec 2026
  row marked unconfirmed (`session.test.js:15-25`); square-off 3:12 / 3:25; holidays: the supervisor test treats 20 Nov 2026 as a
  holiday through an injected calendar, the open-forecast test marks a forecast void when no bar appears (`:438-451`).
  Circuit limits: verdict tests keep targets inside the circuit band (`verdict.test.js:186-199`, `:317-319`). Expiry days:
  the expiry calendar rows (`market-service.test.js:1420-1456`). No test covers an NSE special session (Muhurat) or a
  trading-day half session in this half (`open-forecast.test.js` only a "half session is not a new closing time" for
  `closeOf`, `session.test.js:95`).

## 6. External dependencies used by the tests

- **npm packages.** None. Every `require` is a relative project module or a Node built-in: `node:test`, `node:assert/strict`,
  `node:fs`, `node:os`, `node:path`, `node:http`, `node:crypto`, `node:zlib`, `node:events` (and the same without the `node:`
  prefix in older files). `fetch` and `Response` are Node globals used by the fakes.
- **Third-party endpoints.** None is called. URLs appear only as strings that fakes recognise or tests assert on:
  `https://api.kite.trade/…`, `https://kite.zerodha.com/connect/login`, `wss://ws.kite.trade`,
  `https://www.nseindia.com/api/holiday-master?type=trading`, `https://news.google.com/rss/search`,
  `https://www.reddit.com/r/…/new/.rss`, X's `users/by/username` and `users/:id/tweets`, Financial Modeling Prep, the
  Anthropic Messages and OpenAI chat-completions endpoints, the NVIDIA-hosted model API (`loan-docs.test.js:174-206`), WhatsApp's
  Graph API, and the publishers' feeds listed in `learning/service` (`vinaypedia.test.js:59`).
- **Environment variables.** Tests pass a literal `env` object to `createApp`. `NODE_TEST_CONTEXT` is set by the runner and
  read by `server/app.js`. The loan fixtures carry a password (see section 3).
- **Files outside the test folder.** `public/img/og/*.png` (`previews.test.js:68`), the source files under `server/market`,
  `server/robot`, `server/paper`, `server/analysis`, `server/trading`, `server/ai` and `server/market/situation.js` (source
  scans), `server/ai/robotai.js` (`robot.test.js:580`), `server/test/fixtures/**`.
- **Hard-coded secrets.** The tests contain fake credentials only: a Kite key and secret in the market and trading
  harnesses (`market-service.test.js:17-18`, `trading.test.js:21-22`), a made-up X bearer token, an FMP key
  (`premarket.test.js:15`), Anthropic/OpenAI style keys (`spend.test.js:97`, `tradeai.test.js:15`), a WhatsApp token,
  app secret, PIN and owner number (`whatsapp.test.js:16-18`, `:81`). All look like placeholders ("TESTONLY…"); values are not
  repeated here.

## 7. Observations for later phases

(a) **Dead or unused code**

1. verified: `MongoDocs` is imported but never used in `trading.test.js:19` (`grep -c MongoDocs` gives 1, the import line).
2. verified: 39 server modules are required by no test file in either half (list below). Most are reached only through
   `createApp` or through a parent module (so they run indirectly in some tests), but a handful have no test path at all.
3. suspected: the `verdict.test.js:122-130` "neutral" test returns early with no assertion when seed 21 does not give a neutral
   verdict (`if (v.direction !== "neutral") return;`), so it may assert nothing. The comment says another test covers it.

Server modules with **no direct `require` from any test** (computed by comparing `git ls-files "*.js"` outside `test/` with the
`require("../…")` strings of all 107 test files; "indirect" is inferred by reading who imports the module):

| Module | Likely indirect coverage (inferred) |
|---|---|
| `academy/export.js`, `academy/progress.js`, `academy/routes.js`, `academy/store.js` | via the Academy service and the app's Academy routes in the first half (`app.test.js`, `academy.test.js`) |
| `ai/agent.js` | loaded by `ai/tradeai.js`; exercised by `tradeai.test.js:383-455` with scripted planner answers |
| `ai/exitadvisor.js` | replaced by a fake in `learn.test.js:256-265`; the real prompt and schema code has no test in this half (suspected none) |
| `ai/review.js`, `ai/social.js`, `ai/dayreview.js`, `ai/debrief.js`, `ai/indexai.js`, `ai/picksai.js`, `ai/robotai.js`, `ai/whatsapp-ai.js` | loaded by `ai/service.js`; this half replaces them with fakes (`picks.test.js:247-265`, `social.test.js:57-75`, `robot.test.js:469`), so the real prompts are untested here; some are reached by `ai.test.js` (first half) |
| `ai/pagedesk.js`, `ai/stockdesk.js`, `ai/retrodesk.js` | used by `page-review`, `stock-research`, `analysis/service` and so run for real inside `page-review.test.js`, `stock-research.test.js`, `retro-days.test.js` |
| `analysis/routes.js`, `market/routes.js`, `robot/routes.js`, `trading/routes.js` | HTTP routes inside `createApp`: `market-service.test.js`, `trading.test.js` (market and trading); robot and analysis routes have no route test in this half (suspected none) |
| `trading/retro.js`, `trading/uploads.js` | through `trading/journal.js` and the upload routes (`trading.test.js:649-735`) |
| `market/demo.js`, `watchindices.js`, `xlsx-reader.js`, `pdf-crypt.js` | through `market/index-history.js`/demo mode (`market-service.test.js:549`), `watchboard.js` (`watchboard.test.js:84`), `trading/xlsx.js`/`loan-files.js`, `pdf-text.js` with the encrypted fixtures (`loan-docs.test.js:86-98`) |
| `market/kb/craft.js`, `market.js`, `masters.js`, `method.js`, `technical.js` | text modules behind `market/knowledge.js`, tested through it (`setups.test.js:111-125`, `vinaypedia.test.js:50-62`) |
| `email-auth.js`, `google.js`, `brand.js` | imported by `app.js`; first half `email-auth.test.js`, `app.test.js` use fakes for the Google part |
| `env.js`, `index.js`, `db-check.js` | process entry, environment loading and a database check: no test found (suspected none) |

Modules covered only by the first half are listed in `08-server-tests-a.md` section 8; modules covered by this half are in
section 8 below.

(b) **Duplicated logic in the tests**

1. verified: the HTTP `request()` helper (build headers, JSON body, parse, cookie jar) is copy-pasted into
   `market-service.test.js:176-204`, `trading.test.js:111-139`, `next-session-app.test.js:45-73`, `loans.test.js:159-185` and
   `social.test.js:489-500` (and `app.test.js` in the first half). The Google fake and setup/login sequence repeat with it.
2. verified: the fake Kite exists three times with different answers: `market-service.test.js:22-138`, `trading.test.js:25-82`
   and `accounts.test.js` (first half). They share the checksum check and the `/session/token` route.
3. verified: `weekStart` and `toWeekly` are tested twice: through `market/longterm` in `market-service.test.js:1324-1339`
   and through `market/verdict` in `verdict.test.js:47-63`. This is one implementation, not two: `market/verdict.js:21`
   imports both from `market/longterm.js` (defined at `market/longterm.js:22`) and re-exports them.
4. verified: seeded generators and `weekdays()`/`at()` helpers are re-declared in about twenty files (for example
   `learning.test.js:17-28`, `morning.test.js:16-26`, `recorder.test.js:17-18`). A shared helper would remove them.
5. verified: the Map-backed `docs` stand-in is re-declared in `page-review.test.js`, `stock-research.test.js`,
   `retro-days.test.js`, `watchboard.test.js`, `scanner`-adjacent tests.

(c) **Redundant or overlapping tests and calls**

1. verified: `lists.test.js` and `watchboard.test.js:71-82` test the same `MarketService` list methods (`create` vs `add` action
   names: both are accepted by `listAction`, a naming overlap in production code).
2. suspected: the "no order endpoint in this folder" source scan is written five times with different regexes
   (`market-service.test.js:596`, `learning.test.js:291`, `paper.test.js:112`, `robot.test.js:573`, `trading.test.js:388`); a
   single scan helper would keep the rule consistent.

(d) **Correctness bugs and risks (in the tests, flaky or weak)**

Wall clock, network or timing dependence, and tests that can pass without asserting. "Flaky" means it can fail or pass wrongly on
a slow machine, not that it is known to.

1. verified: `trading.test.js:611-625` (flood control) depends on a real-time rate-limit window and on how many anonymous requests
   boot already spent; it loops up to 120 requests and expects a 429. It can fail if the limit or window is changed, and it
   consumes real time.
2. verified: `lifecycle.test.js:46-59` waits 1,600 ms of real time and `:94-106` blocks the loop for 250 ms and expects the stall
   counter to rise, so it is sensitive to machine load.
3. verified: `learning.test.js:262`, `:280-286` prove "nothing happened" by sleeping 80 to 100 ms and then asserting nothing
   happened, so they pass vacuously on a slow machine; the positive path uses a 90 s deadline (`:221`).
4. verified: `tradeai.test.js:246-256` (Stop) waits 600 ms to show an answer is not saved; `:191-199` polls up to 3 s.
5. verified: `stream.test.js` and `market-service.test.js:776-865`, `:1174-1211` run real timers with 5 to 60 ms intervals and
   2 to 3 s `until` deadlines (`helpers/fake-socket.js:97-106`); heavy load can time out.
6. verified: `next-session-app.test.js` injects no clock: `GET /api/admin/market/next-session` answers for the machine's real
   today (`:103-110`, `:138-143`); the final assertions are guarded by `if (r.json.today.date.startsWith("2026"))` and
   `if (!r.json.next.date.startsWith("2027"))`, so after 2026 they assert less; the `/clock` assertions compare with `Date.now()`
   within 5 s (`:151-157`).
7. verified: `premarket.test.js:101` stamps the world brief with the real clock, while `buildMarketForecast` for that case reads
   no clock input; if the forecast ever applies an age limit to the brief it will start to depend on the date the test is run.
8. verified: `setup.test.js:221-224` is conditional (`if (Math.abs(d.score) >= 12) … else …`) so one of two outcomes is asserted,
   not both.
9. verified: `social.test.js:483-513` is titled "only the superadmin changes sources and the X token" but only probes signed-out
   calls (401 or 403); the role split between an admin and the superadmin is not tested in this file.
10. suspected: `retro-days.test.js:67` asserts `!/ALPHA.*1523|apiKey/.test(asked[0].user)`, a pattern that cannot occur in the made-up
    data, so the check is vacuous.
11. verified: brittle pins on constants rather than behaviour: `H.MODEL_VERSION === 4` (`session.test.js:96`), the NSE expiry table
    with 52 rows and next date 2026-11-17 (`market-service.test.js:1427`), 124 stocks in the screener fake, `READING` URL
    allow-list (`vinaypedia.test.js:59`).
12. verified: `previews.test.js:68-79` requires binary assets `public/img/og/*.png` of exactly 1200 × 630 and under 300 KB, so it
    depends on the working tree, not only code.
13. suspected: the route tests in `trading.test.js`, `next-session-app.test.js` and `previews.test.js` do not pass `flightWatch: false`
    or `liveBook: false`, which `market-service.test.js:163-166` and `loans.test.js:155` do because, per the comment at
    `market-service.test.js:163-165`, those pollers read Zerodha every two seconds once connected. `trading.test.js` counts only
    non-GET calls, so it is safe; `previews.test.js:87` switches `alertWatch` and `socialWatch` off but not the other two;
    `next-session-app.test.js:32-40` switches no watcher off.
14. verified: the level-learner test title promises "nothing looks ahead" (`learn.test.js:75`) but no truncation proof is made for it,
    unlike the indicators and set-ups.
15. verified: no test in this half changes the machine's time zone; code that uses local time would pass on a developer machine set to
    IST and fail elsewhere only if no test runs in both zones (suspected gap).

(e) **Performance risks (test suite)**

1. verified: `market-service.test.js` boots a full `createApp` 40 times in 1,456 lines; `trading.test.js` 20 times. Each boot builds the
   whole server (`app.js` is a very large file) and a tmp data directory.
2. verified: heavy data builders: `learning.test.js:167-181` (230 days × 30 stocks × 75 bars), `recorder.test.js:253-262` (40 repeats × 69
   bars × 12 stocks × 4 sessions, about 132,000 forecast rows), `verdict.test.js:269-327` (300 markets of up to 800 bars),
   `open-forecast.test.js:36` (320 days) and `ahead`-style tests in the first half.
3. suspected: because each file runs in its own process and `node --test` runs files concurrently, memory and CPU peaks can make the
   real-timer tests in (d) flaky; the suite runs without a global timeout setting (`server/package.json:10`).

(f) **Security (what the tests check, and gaps)**

1. verified: tested controls: every market and trading route 401 when signed out (`market-service.test.js:264-274`,
   `trading.test.js:167-177`), superadmin-only (`loans.test.js:200-205`, `trading.test.js:173-176`, `:754-756`), CSRF header
   required (`loans.test.js:206`, `market-service.test.js:1365`, `next-session-app.test.js:90`), forged OAuth-style state refused
   (`market-service.test.js:306-312`), secrets encrypted at rest and never echoed (`:276-326`, `social.test.js:212-216`,
   `premarket.test.js:139-147`, `whatsapp.test.js:91-103`), PIN stored as a hash, log-line injection (`trading.test.js:627-631`), no secret
   in the audit log (`:357`), link-preview values escaped and Host header cannot write into the page (`previews.test.js:40-55`,
   `:119-121`), uploads refuse non-audio (`temple.test.js:126-133`) and path traversal ids (`vault.test.js:133-134`).
2. suspected: gaps: no route-level test of the robot, analysis and Social role split in this half; the `/api/admin/clock` route is
   covered only for the owner; there is no test of `google.js` or `env.js` themselves.
3. verified: the test files hold fake credentials of realistic shape (see section 6); none appears to be real, but a secret
   scanner may flag them.

(g) **AI controls, AI buttons, model pickers and settings screens exercised by these tests**

- **Credit guard** (`ai/spend.js`): a request to an AI company is refused unless a click began the work (`spend.test.js:19-49`);
  owner "lift" switch `setAuto`; "Allow once / Not now" asks, 12 at most, 2 h snooze, 3 h expiry (`:155-202`); automatic research writes no
  AI notes while protection is on (`:131-153`); open stock reads the AI only through the evidence gate with mode `need` (default), `always`
  or `off` and `perDay` (`market-service.test.js:1341-1418`).
- **Free-first, paid on press.** Page reviews (Advisor, Screener, Trade setup, Positions, Calendar), the Journal Retrospective and
  Research-one-stock start a free NVIDIA review by themselves once per page, phase and index, and a press may choose a paid company and
  model (`page-review.test.js:23-107`, `retro-days.test.js:45-71`, `stock-research.test.js:30-53`); the loan reader uses NVIDIA free
  models only, even when they fail (`loan-docs.test.js:195-206`).
- **TradeAI.** Settings `effort` (`auto|low|medium|high`), `mode` (`auto|fast|deep`), `paidDailyCap`, `usePaid`, `fallback`; model picker
  `model: { provider, model }` that falls back to the default if the company has no key; chats saved per owner; WhatsApp copy
  (`tradeai.test.js:94-455`).
- **Other AI settings.** Scanner `aiDailyCap` (`livescanner.test.js:163`); Top 10 `aiMode` `need|off` (`picks.test.js:279-283`); Social `aiMode`
  `off|smart|all`, `aiPerHour` 0 to 200, `aiBriefAuto`, `aiOn` (`social.test.js:200-239`); research-auto `withAi`; Vinaypedia lesson and digest on
  press or Allow once (`vinaypedia.test.js:176-216`); robot `robotCoach` veto by id (`robot.test.js:466-503`).
- **Non-AI settings and configuration screens with tests:** preferences (density, theme, accent, navigation order and hidden items, start view,
  hide amounts) (`prefs-compact.test.js`); vault (`auto`, `keep`) (`vault.test.js:271-282`); WhatsApp (`phoneNumberId`, token, app secret, verify token,
  owner, PIN, `allowTrading`, template, interval) (`whatsapp.test.js`); Temple (link, volume, autoplay, auto, list order) (`temple.test.js`); Paper
  (`sessions`, auto mode) (`paper.test.js:90-205`); Robot (`on`, `capital`, `riskPct`) (`robot.test.js:421-438`); trading switch, limits and risk
  (`trading.test.js`); Kite credentials; Global feed key (`premarket.test.js:123-162`); X token and sources (`social.test.js`).

(h) **Features of doubtful value to a trader, as seen from the tests**

1. suspected: the Mandir/Temple media player (`temple.test.js`, 167 lines, 11 cases) is a devotional audio and video player with uploads;
   it has no link to trading decisions.
2. suspected: link-preview metadata for each private page (`previews.test.js`, `public/img/og`) serves a private area that is `noindex`; it
   helps only when the owner shares links in chat.
3. suspected: the weekday and month seasonality (`seasonality.test.js`) is a descriptive table with no tested forward value.
4. suspected: `scanner.test.js` (the user-built daily screen) overlaps `market/universe` RSI screening and the Top 10 RSI extremes.

## 8. Server module → test files that cover it (this half only)

"Direct" means the test file `require`s the module. A module may also be reached indirectly through `app.js` or a parent module;
that is noted in section 7(a). Modules whose only tests are in the first half are listed in `08-server-tests-a.md`.

| Server module | Test files in this half that require it |
|---|---|
| `app.js` | `loans`, `market-service`, `next-session-app`, `previews`, `social`, `trading` |
| `config.js` | `loans`, `market-service`, `next-session-app`, `trading` |
| `docs.js` | `learn`, `learning`, `loan-batch`, `loan-docs`, `loans`, `morning`, `open-forecast`, `otherbook`, `paper`, `picks`, `premarket`, `recorder`, `research-auto`, `returns`, `robot`, `setup`, `snapshot`, `social`, `spend`, `supervisor`, `temple`, `trading`, `train-guard`, `vault`, `vinaypedia`, `whatsapp` |
| `store.js` | `trading` |
| `live.js` | `live` |
| `lifecycle.js` | `lifecycle`, `train-guard` |
| `memory.js` | `memory` |
| `train-guard.js` | `memory`, `train-guard` |
| `health.js` | `train-guard` |
| `supervisor.js` | `supervisor`, `train-guard` |
| `vault.js`, `restore.js` | `vault` |
| `prefs.js` | `prefs-compact` |
| `previews.js` | `previews` |
| `temple.js` | `temple` |
| `whatsapp.js` | `tradeai` (`toWhatsApp` only), `whatsapp` |
| `scanner.js` | `livescanner` |
| `learn.js`, `desk-readers.js`, `flight.js` | `learn` |
| `morning.js` | `morning` |
| `open-forecast.js` | `open-forecast` |
| `picks.js` | `picks` |
| `recorder.js` | `recorder` |
| `research-auto.js` | `research-auto`, `spend` |
| `page-review.js` | `page-review` |
| `stock-research.js` | `stock-research` |
| `setup.js` | `setup` |
| `setuplab.js` | `setups` |
| `social-watch.js`, `social/extract.js`, `social/feeds.js`, `social/service.js` | `social` |
| `watchboard.js` | `watchboard` |
| `learning/service.js` | `vinaypedia` |
| `loans.js` | `loan-batch`, `loan-docs`, `loans` |
| `loan-intake.js`, `loan-fields.js`, `loan-files.js` | `loan-batch`, `loan-docs` |
| `loan-details.js`, `loan-merge.js`, `pdf-pictures.js` | `loan-batch` |
| `loan-schedule.js`, `pdf-text.js` | `loan-docs` |
| `ai/service.js` | `spend`, `tradeai` |
| `ai/providers.js` | `spend` |
| `ai/spend.js` | `spend` |
| `ai/tradeai.js`, `ai/chats.js` | `tradeai` |
| `ai/route.js` | `route`, `social` |
| `ai/shared.js` | `learn` |
| `ai/client.js`, `ai/loandesk.js` | `loan-docs` |
| `ai/coach.js`, `ai/research.js` | `trading` |
| `ai/learnai.js` | `vinaypedia` |
| `ai/playbook.js` | `paper` |
| `analysis/day.js` | `otherbook` |
| `analysis/retro-days.js` | `page-review`, `retro-days`, `stock-research` |
| `analysis/service.js` | `retro-days`, `snapshot` |
| `analysis/snapshot.js` | `snapshot` |
| `trading/service.js` | `otherbook`, `paper`, `squareoff-summary`, `trading` |
| `trading/journal.js` | `otherbook`, `returns` |
| `trading/otherbook.js`, `trading/xlsx.js`, `trading/broker.js` | `otherbook` |
| `trading/returns.js` | `returns` |
| `trading/livebook.js` | `livebook` |
| `trading/levellearn.js` | `learn` |
| `trading/exitlevels.js` | `learn`, `session` |
| `trading/exitcoach.js` | `session` |
| `paper/service.js`, `paper/findings.js` | `paper` |
| `robot/service.js` | `learning`, `robot` |
| `robot/history.js` | `learning`, `morning`, `vault` |
| `robot/predict.js` | `learning` |
| `robot/engine.js` | `robot`, `session` |
| `robot/levels.js`, `robot/improve.js`, `robot/compare.js` | `robot` |
| `market/service.js` | `lists`, `market-service`, `stream`, `watchboard` |
| `market/kite.js`, `market/longterm.js` | `market-service` |
| `market/ticker.js` | `stream` |
| `market/context.js` | `sensex`, `stream` |
| `market/indicators.js` | `market-engine`, `market-service`, `screener` |
| `market/strategies.js`, `market/backtest.js` | `market-engine` |
| `market/analyze.js` | `market-engine`, `replay`, `verdict` |
| `market/verdict.js` | `verdict` |
| `market/replay.js` | `replay` |
| `market/scan.js` | `livescanner`, `scan`, `setups`, `situation` |
| `market/scanner.js` | `scanner` |
| `market/universe.js` | `screener` |
| `market/seasonality.js` | `seasonality` |
| `market/session.js`, `market/horizon.js` | `session` (`train-guard` also requires root `horizon.js`) |
| `market/setup.js` | `setup` |
| `market/setups.js` | `setups` |
| `market/situation.js` | `situation` |
| `market/knowledge.js` | `setups`, `situation`, `vinaypedia` |
| `market/picks.js` | `picks`, `situation` |
| `market/direction.js` | `research-auto`, `situation` |
| `market/morning.js` | `morning` |
| `market/openfc.js` | `open-forecast` |
| `market/intraplan.js` | `open-forecast`, `options` |
| `market/options.js` | `options` |
| `market/premarket.js` | `premarket`, `social` |
| `market/global.js` | `premarket` |
| `market/refine.js` | `refine`, `volmodel` |
| `market/volmodel.js` | `volmodel` |
| `market/tape.js` | `learn` |
| `market/tapeflow.js` | `recorder` |
| `market/nse-holidays.js` | `next-session-app` |
| `horizon.js` (root) | `train-guard` |

Modules in the whole server tree with no direct test: see the table in section 7(a). Their number is 39 of 227 non-test
`.js` files (227 files from `git ls-files "*.js"` outside `test/`, matched by a read-only script against the `require("../…")`
strings of all 107 test files).
