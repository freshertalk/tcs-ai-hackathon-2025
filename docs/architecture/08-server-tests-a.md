# 08 — Server tests, first half (`server/test`, files 1 to 58 of the sorted list)

Scope: lines 1 to 58 of `git ls-files server/test | sort` (116 files in all). That is 49 `*.test.js` files
(`academy.test.js` … `lab.test.js`), three helpers in `server/test/helpers/`, and six fixture files in
`server/test/fixtures/`. The tests were read, not run.

## 1. Purpose

These are the first 49 of the server's roughly 106 test files, from `academy.test.js` to `lab.test.js` in alphabetical
order. Together they hold about 519 top-level cases. They check the server as plain Node code, with no browser, no real
broker, no real AI company and no database server. Each file builds the module it tests (or the whole Express app through
`createApp`) with fakes passed in: a fake Zerodha, a fake `fetch` for the AI companies and NSE, an injected clock, an
in-memory MongoDB stand-in, a fake WebSocket. They are the only written specification of many calculations (R multiples,
risk-gate sizing, the 15-minute forecaster, discipline limits), so they are the best place to learn what a number is meant to be.
The suite is started with `npm test` in `server/`, which runs `node --test "test/*.test.js"` (`server/package.json:10`).
That pattern leaves out `helpers/` and `fixtures/`, and Node runs the test files as parallel child processes, which matters
for the timing-sensitive cases listed in section 7.

## 2. File inventory

"Cases" is the number of top-level `test(...)` calls (counted with
`grep -cE '^\s*(test|it)\('`; no file in scope uses `describe`, `it`, `.skip`, `.only` or `.todo`).
Many cases are long scenario tests that make dozens of assertions, so the case count understates what is checked.

| File | Lines | Module(s) under test (from `require`) | Cases | What the cases pin down |
|---|---|---|---|---|
| `server/test/academy.test.js` | 397 | `academy/curriculum`, `academy/units`, `academy/checks`, `academy/prompts`, `academy/writer`, `academy/generator`, `academy/service`, `academy/official`, `ai/service`, `docs`, `live` | 15 | The Market Academy course: the curriculum has 16 modules, at least 50 scenarios and a fixed list of 70-odd topics (`academy.test.js:51-87`); the "quality gate" (`checkUnit`) refuses cut-off text, placeholders, profit promises, dated price moves and "live data" (`:121-168`); writing uses only free NVIDIA models unless a paid company is named, backs off with `WAITS_MS`, is resumable across a restart, never destroys a saved version (`:180-305`); a second model checks the quiz answer key (`:307-325`); reading, quizzes, spaced revision, bookmarks and notes make no AI request (`:329-388`); the two collections and live topics are registered (`:390-397`). |
| `server/test/accounts.test.js` | 367 | `app` (createApp), `accounts`, `prefs`, `docs`, `config` | 3 | Per-person Zerodha accounts: grant/revoke by the owner, own API key, own login, own trading switch, own audit trail, keys encrypted at rest (`accounts.test.js:77-185`); the same over HTTP including forged-state refusal on the Kite callback and what stays owner-only (`:249-340`); per-person preferences are sanitised and cannot widen access (`:342-367`). |
| `server/test/ahead.test.js` | 401 | `market/ahead`, `market/horizon`, `horizon`, `ahead`, `docs` | 7 | The "early calls" (reversal, carry-on, momentum 5 and 15 minutes ahead): how a 5-minute bar is labelled in "usual moves" (`ahead.test.js:95-142`); additive sums, isotonic calibration, tiers and the "proven" rule (`:144-214`); reasons in words (`:216-229`); settling a kept call (`:231-246`); the service trains through the forecaster, keeps one call per bar, scores after 15 minutes, learns the next stored day (`:279-382`); with nothing planted nothing is "proven" (`:384-397`). |
| `server/test/ai-free.test.js` | 195 | `ai/service`, `ai/providers`, `ai/mixture` | 6 | NVIDIA free models as the lead: one-key setup picks the best listed model that answers plus a backup from another publisher (`ai-free.test.js:61-77`); automatic fallback free → free → paid and cooling of rate-limited models (`:92-130`); web search goes to a paid company (`:132-152`); the credit guard lets only free requests run without a click (`:154-184`). |
| `server/test/ai-providers.test.js` | 381 | `ai/service`, `ai/providers`, `ai/client`, `ai/contract` | 15 | The provider catalogue (six companies, NVIDIA first, default `claude-sonnet-5-5`) (`ai-providers.test.js:56-84`); key-format checks (`:86-96`); switching companies keeps keys (`:98-135`); the request body per API family: OpenAI `json_schema`, DeepSeek/Moonshot `json_object` with `max_tokens` capped at 8000, Gemini `generateContent` (`:151-229`); search borrowing (`:247-257`); live model lists (`:259-275`); one-time migration off old NVIDIA records (`:294-326`); the model chain order (`:328-359`); one schema-repair retry (`:361-381`). |
| `server/test/ai.test.js` | 1514 | `app`, `config`, `ai/service` (`checkPlan`, `AiService`, `SYSTEM`), `ai/journal`, `ai/playbook`, `ai/providers`, `docs`, `market/analyze`, `market/verdict`, `market/intraday`, `market/replay` | 31 | The AI strategist end to end against a fake Anthropic: plan outcome scoring in R multiples (`ai.test.js:31-86`); plan checks (`:93-135`); the skills file (`:139-160`); HTTP round trips for settings, strategy, review/learn, world brief, live co-pilot, company news, day debrief (`:336-1238`); same brief for every provider (`:1242-1305`); credit protection over HTTP (`:1307-1357`); plus unrelated HTTP smoke tests for the horizon forecast, health, live channel, automation supervisor and vault/backups (`:1359-1514`). |
| `server/test/alert-watch.test.js` | 121 | `alert-watch` (`AlertWatch`, `nseOpen`), `notify` (`Notifier`), `docs` | 5 | Price alerts fired on the server with no page open: `nseOpen` is true only on weekdays from 9:15 inclusive to 15:30 exclusive (`alert-watch.test.js:52-58`); a crossing fires once and sends exactly one Telegram message (`:60-82`); nothing is read outside hours, without Kite or with no alerts (`:84-94`); Telegram token validation, encryption, hint `1234…2345`, kinds switch (`:96-112`); a failing Telegram never throws and never leaks the token (`:114-121`). |
| `server/test/analysis.test.js` | 414 | `analysis/day` (`buildDay`, `analytics`, `chargeSet`), `analysis/service` (`DayAnalysis`), `trading/journal` (`chargeParts`, `charges`), `docs` | 19 | Trade Analysis: the charge breakdown adds up to the journal's total (`analysis.test.js:34-44`); a day's gross/net/profit factor/percentages (`:46-71`); each "bad practice" detector (overtrading, big loss, held losers, off-window entries, revenge, stop-rule, oversized, costs, left-open) (`:73-117`); range analytics with drawdown and previous period (`:140-182`); the service: capture, notes that change no figure, removal of hand-typed figures, the 15:45 auto-capture, hourly backfill, four retries at 11-minute steps, optional AI write-up (`:205-357`); a source scan that the folder has no broker code (`:359-368`); the Execution Lab replay cache (`:370-414`). |
| `server/test/app.test.js` | 964 | `app` (`createApp`, `isLocalHost`), `crypto`, `config` (`SUPERADMIN_EMAIL`, `isAdminPath`), `helpers/academy-fake` | 32 | The Express application over loopback HTTP: first-run setup with a single-use token, CSRF header and origin check (`app.test.js:137-172`); Google sign-in allow-list, state, nonce, unverified e-mail (`:176-215`); roles: admin, superadmin, owner (`:219-347`); settings never return secrets (`:351-406`); security headers, admin-shell routing on whole path segments (`:408-455`); US holiday fetch (Nasdaq Trader) with a 1-minute throttle (`:461-517`); `TRUST_PROXY` (`:519-533`); site health (`:535-555`, `:656-672`); WhatsApp webhook refusal (`:557-564`); Social Media routes and alert (`:566-643`); `/api/live` (`:645-654`); tradebook upload → Day book (`:674-705`); analysis memory, capital ledger, trade setup + AI asks, security review, manual days, P&L days grid, Vinaypedia, market sessions, Market Academy (`:707-964`). |
| `server/test/attach.test.js` | 206 | `ai/attach` (`readAttachment`, `AttachStore`, `promptBlock`), `ai/providers` (`canSee`), `ai/service`, `ai/mixture` (`askDefault`), `helpers/xlsx-maker` | 13 | TradeAI attachments: text/CSV/JSON reading with a 400-row CSV cut and a 40,000-character cut (`attach.test.js:20-33`); xlsx, docx, pptx read from generated ZIPs (`:35-53`); images checked by magic bytes (`:55-60`); refusals with reasons, 7 MB limit (`:62-70`); the store: owner-only, 16 files per person, 6-hour life (`:72-91`); the prompt fence (`:93-100`); which models see pictures (`:102-138`); the home-made PDF text reader: plain, Flate + ToUnicode, object streams, scans, encrypted (`:162-206`). |
| `server/test/autopilot.test.js` | 629 | `market/nse-holidays`, `market/events`, `market/scenarios`, `risk-gate`, `market/calibrate`, `market/sectors`, `autopilot`, `docs` | 21 | The autopilot (proposals, never orders): the trading calendar (`autopilot.test.js:58-74`); expiries and automatic events (`:89-146`); regime classification (`:150-169`); scenario building and live evaluation states waiting/armed/breaking/triggered/late/invalid/expired (`:191-266`); the risk gate's sizing and cuts (`:273-344`); outlook calibration (`:348-368`); the service: morning playbook, a held break becoming one proposal and one notice, refusals, grading in R, pausing a losing setup, settings and board (`:428-629`). |
| `server/test/behaviour.test.js` | 153 | `market/profile`, `market/service`, `ai/decision`, `ai/service` (`checkPlan`), `docs` | 6 | A steady climb reads as "uptrend" over 252 days, under 120 bars is `available: false` (`behaviour.test.js:36-46`); gap counts and same-day fill rate (`:48-56`); the behaviour profile is stored once a day with one history snapshot per day (`:58-77`); the AI decision's plan is checked, a long with a stop above entry is `rejected`, "wait" carries no plan (`:96-117`); a slow Zerodha must not hold `_daily` longer than 2.5 s, shown by a 20 s refresh and a `took < 4000` assertion (`:121-140`); the instrument list is downloaded once for four simultaneous callers (`:142-153`). |
| `server/test/boost.test.js` | 71 | `market/boost` | 3 | Gradient-boosted trees: learn a first-hour pull-back (`s < 12`) a straight line misses, with `gainJudge > 0.05`, and switch off on pure noise (`boost.test.js:28-45`); quantile bins, tree read, reservoir sample mean 3500-6500 (`:47-65`); fewer than the minimum rows gives `reason: "too few rows"` (`:67-71`). |
| `server/test/brains.test.js` | 155 | `ai/service`, `ai/brains` | 7 | The owner's standing "brains": registered per AI feature, composed into only the features in scope, history and revert, refine by the default model with a fallback company, daily cap shared with AI Live, nothing saved when all models fail (`brains.test.js:46-155`). |
| `server/test/calendar-print.test.js` | 56 | `calendar-print`, `market/nse-holidays` | 2 | One printed year day by day: Christmas closed, pre-holiday and month-end markers, duplicate expiry lines kept once, December has 22 trading days (`calendar-print.test.js:8-32`); a new year opens when NSE's own list carries it (`:34-56`). |
| `server/test/candles.test.js` | 51 | `market/service` | 2 | Chart candles: 150 days of 5-minute data are fetched as 100 + 50 days, cached 15 s in session, `minute` capped at 60 days (`candles.test.js:28-40`); unknown interval, bad symbol and demo mode refused (`:42-51`). |
| `server/test/captcha.test.js` | 112 | `captcha` | 4 | Home-made captcha: five characters or a sum drawn as stroked SVG, proof-of-work, one-shot challenges, passes tied to one visitor with `GATE_USES` requests, work bits rise with traffic (+2 after 45 issues, +4 after 165, +6 after 565, +1 for a refused visitor, ceiling 20), `FLOOD_MAX` ceiling (`captcha.test.js:17-112`). |
| `server/test/clock.test.js` | 98 | `clock` | 6 | Exchange time: NTP timestamp round trip, SNTP offset 92 ms and round trip 60 ms from a fake UDP socket, stratum 0 refused, the median of five servers (one wrong at 5000 ms) gives 92, last good offset kept when all silent, round trips over a second ignored (`clock.test.js:38-98`). |
| `server/test/consensus.test.js` | 247 | `market/consensus`, `consensus`, `docs` | 6 | The 5/15-minute consensus forecast: inputs `[1, 0.5, 0.5, 0.8, 0.4]`, the blend equals the forecaster until proven; after 6 days x 8 slots x 8 stocks of checks the blend `proven`, misses less than 0.9 x the forecaster's miss, evidence weight over 0.4; refiner, top of book micro price 100.03, multi-day volatility fit (`consensus.test.js:81-247`). |
| `server/test/daypicks.test.js` | 284 | `market/daypicks`, `daypicks`, `page-review`, `app`, `docs` | 8 | Stocks of the Day: daily stats, scored side with reasons, plan with reward 1.5 times risk, outcome rules (stop first when one bar holds both), the learner measured on unseen sessions, the service on a fake market, the AI review route needs sign-in (401), yesterday's list never passes as today's (`daypicks.test.js:62-284`). |
| `server/test/delivery.test.js` | 106 | `market/delivery` | 5 | NSE delivery bhavcopy CSV: parse (EQ series only), word readings (accumulation, distribution, speculative rise/fall), at most six files fetched per run, only missing days, high-delivery list (F&O names, thin days left out) (`delivery.test.js:23-106`). |
| `server/test/discipline.test.js` | 149 | `trading/discipline`, `discipline-watch` | 9 | Daily goal and profit protection: target 3 percent and stop 1.5 percent of the morning's margin, give-back at 50 percent after a 1 percent day, red-after-green, near-target, per-position give-back price, clamps (target 90 becomes 20, stop -3 becomes 0.25, keep 200 becomes 95); the watcher looks only in NSE hours and is handed no trading method (`discipline.test.js:27-149`). |
| `server/test/docs.test.js` | 199 | `docs`, `store`, `trading/service` | 6 | The record store: file store with corrupt-file quarantine, MongoDB store against an in-memory fake (import once, write through in order, failed write logged and kept, restart reads back), per-item collections (`docs.test.js:74-199`). |
| `server/test/dossier.test.js` | 58 | `dossier` | 2 | One stock's research dossier assembled from fakes; what cannot be read is listed in `missing`, a never-resolving forecaster part is cut off ("took too long") (`dossier.test.js:32-58`). |
| `server/test/edge.test.js` | 542 | `market/edge`, `market/service`, `docs`, `ai/decision`, `ai/service`, `market/profile` | 16 | Measured-odds engine: swing/day trade rules in R (1.5 ATR stop, 2.25 ATR target, costs 0.25 and 0.1 percent), a planted trend found and graded A, pure noise proves nothing (4 seeds), no look-ahead by rewriting the future, ten years learned in under 8 s without blocking, service storage and price alerts (`edge.test.js:88-542`). |
| `server/test/email-auth.test.js` | 849 | `app`, `config`, `passwords`, `mailer`, `captcha` | 26 | Email sign-in over loopback HTTP: scrypt hash `scrypt$32768$8$1$`, password policy, invitation links, codes (single use, 5 tries, 10 minutes), lock after 5 wrong passwords for 15 minutes, 6 refusals for unlisted visitors pause 30 minutes, mail throttled to once a minute, sign-up requests, captcha gate (`email-auth.test.js:137-849`). |
| `server/test/engine.test.js` | 120 | `ai/service`, `ai/engine`, `ai/tradeai` | 5 | The AI Engine door: brains added to registered features only, six calls in flight per key and the rest queue, NVIDIA lane limit 3, a failed call frees its slot, identical request within 15 minutes answered from cache (`engine.test.js:23-120`). |
| `server/test/ensemble.test.js` | 523 | `market/pulse`, `market/outlook`, `ai/service`, `ai/ensemble` | 24 | AI Live / Research: pulse and outlook floors, analyst weighing (weights 0.4 to 1.6, only after 10+ scored calls), plan checks, whole runs on fake companies, scoring after 30 minutes, the ensemble source holds no timer (`ensemble.test.js:65-523`). |
| `server/test/evidence.test.js` | 844 | `market/horizon`, `market/evidence`, `horizon`, `ahead`, `evidence`, `ai/spend`, `market/flow`, `docs` | 15 | Evidence desk: 40 techniques read from bars, "which comes first" call, records measured per session (verdicts works, backwards, none, thin), used only where they beat the forecaster on unseen rows, live-only evidence, AI only on an opened stock within limits and only while its switch is on (`evidence.test.js:49-844`). |
| `server/test/expense-review.test.js` | 70 | `expense-review`, `expenses` | 3 | Only monthly totals reach the AI (no description, note, entry or person); the free review starts by itself once a day, a paid model only on a press (`expense-review.test.js:21-70`). |
| `server/test/expenses.test.js` | 204 | `app`, `docs`, `expenses`, `config` | 4 | Expense categories and groups, entry validation, ledger add/change/remove, and `/api/admin/expenses` for superadmins only (`expenses.test.js:76-204`). |
| `server/test/expiry.test.js` | 326 | `market/expiry`, `market/nse-holidays`, `expiry`, `docs` | 11 | Expiry calendar: dates from the exchange's contract list, the weekday rule read from the list (Tuesday NSE, Thursday BSE), holiday shifts, change detection, polling schedule (at once, each morning, every 12 hours, half an hour after a failure) (`expiry.test.js:45-326`). |
| `server/test/flight.test.js` | 584 | `trading/exitcoach`, `flight`, `analysis/lab`, `analysis/compare`, `docs`, `trading/exitlevels` | 18 | Exit coach states (HOLD, TIGHTEN, EXIT NOW) with a pressure score, flight deck board, the AI's exit levels checked against the desk's level map, scoring of level sets after the close (`flight.test.js:34-584`). |
| `server/test/flow.test.js` | 164 | `market/flow` | 8 | Order flow: spread, weighted imbalance, micro price, wall detection, signed trade flow, the small model's lean and its out-of-sample score (`flow.test.js:19-164`). |
| `server/test/greendays.test.js` | 81 | `trading/greendays`, `trading/discipline`, `trading/service` | 5 | Green days that turned red: peak found in close order, kinds kept / half / red / never, "what if you had stopped" at a level, the "collect" ask, and "done for today" locking new orders until tomorrow (`greendays.test.js:12-81`). |
| `server/test/heal.test.js` | 79 | `heal`, `market/kite` (`Throttle`), `market/ticker` | 4 | `deadline` lets go of a hung job, `guardedTick` runs one at a time and counts abandoned runs, the Zerodha queue is bounded (`maxQueue 2`, `maxWaitMs 40`), a throwing tick listener is logged once a minute and skipped (`heal.test.js:7-79`). |
| `server/test/holidays-nse.test.js` | 316 | `holidays/nse`, `holidays/nse-service`, `market/nse-holidays`, `market/next-session` | 19 | NSE's real 2026 holiday list (20 days) parsed strictly, service keeps it in step, `nextSession` answers (23 Nov 2026 evening gives Wed 25 Nov; Budget Sunday counts), read once per weekday after 15:30, retried hourly up to 3 times (`holidays-nse.test.js:27-316`). |
| `server/test/holidays.test.js` | 209 | `holidays/nasdaq`, `holidays/service` | 15 | US exchange holiday sync from a real Nasdaq Trader page capture: parse, reject bad pages, keep last good copy, 1-minute throttle, shared in-flight request (`holidays.test.js:19-204`). |
| `server/test/home-brief.test.js` | 48 | `home-brief`, `page-review` | 3 | /vdesk market briefing figures (breadth, overbought/oversold counts), no briefing without Zerodha, free briefing once per phase (`home-brief.test.js:13-48`). |
| `server/test/horizon.test.js` | 534 | `market/horizon`, `horizon`, `docs`, `robot/history` | 9 | 15-minute forecaster: ridge sums add, planted momentum found (weight on `r1` over 0.2), direction accuracy over 0.56 and 70 percent band coverage 0.62-0.78 on unseen sessions, headline always at least 15 minutes ahead, champion contest, researched inputs from earlier sessions only (`horizon.test.js:87-534`). |
| `server/test/indexlist.test.js` | 77 | `market/indexlist` | 4 | NSE index constituent lists: catalogue, CSV parse (Symbol column, EQ only), weekly re-read, honest User-Agent, bundled lists when offline (`indexlist.test.js:14-77`). |
| `server/test/indices.test.js` | 321 | `market/indices`, `index-history`, `docs` | 10 | NIFTY/SENSEX months and years (point and percent moves, partial periods), drawdowns, month projection with 68 and 90 percent bands and no look-ahead, walk-forward record, the service ledger, the AI projection check (`indices.test.js:32-321`). |
| `server/test/insights.test.js` | 30 | `analysis/insights`, `analysis/retro-days` | 3 | Retrospective insights: KPIs from three days (net -300, win rate 50, profit factor 0.83, drawdown 1800), empty input invents nothing, range filter (`insights.test.js:10-30`). |
| `server/test/intraday.test.js` | 670 | `market/intraday`, `market/longterm`, `market/analyze`, `market/verdict`, `market/indicators` | 37 | The live intraday call: session clock in IST, Long/Short in play, wait rules, first 15 minutes no trade, after 14:45 no fresh entries, circuit limits, stale quotes, a 500-tape fuzz with a seeded generator, long-term view and CAGR, tide, VIX, 1-minute tape (`intraday.test.js:49-670`). |
| `server/test/intraplan.test.js` | 222 | `market/intraplan` | 11 | Tomorrow's intraday plan on synthetic sessions: LONG / SHORT / opening-range break / AVOID, replayed record, no look-ahead, expected open from GIFT Nifty (`intraplan.test.js:92-222`). |
| `server/test/journal.test.js` | 531 | `trading/journal`, `docs`, `trading/risk`, `journal-capture`, `trading/xlsx`, `helpers/xlsx-maker` | 22 | Round trips, charges, stats, Console tradebook import (csv, xlsx, UTF-16), MAE/MFE, risk rules, periods, P&L by period, hand-entered days, per-order intraday brokerage (rupees 20 or 0.03 percent) (`journal.test.js:18-531`). |
| `server/test/knowledge.test.js` | 150 | `market/knowledge`, `ai/service`, `ai/brains`, `ai/scanai`, `ai/coach`, `ai/copilot` | 7 | Knowledge base: 70+ complete topics, none promising a result, the `market/kb` folder cannot name a trading endpoint, search, packs per AI feature, TradeAI answers knowledge questions with no model (`knowledge.test.js:14-150`). |
| `server/test/kundali.test.js` | 253 | `app`, `docs`, `kundali`, `config` | 3 | Kundali store (file sniffing, chart shape) and its `/api/admin/kundali*` routes for superadmins only (`kundali.test.js:91-253`). |
| `server/test/lab.test.js` | 103 | `analysis/lab` | 4 | Execution Lab: VWAP and exit rules (fixed 1 percent target, close, trail) on 1-minute bars, a day replayed for MFE, capture, revenge flag, score 0-100 and its label, overtrading beyond the sixth trade, a period roll-up (`lab.test.js:23-103`). |

Fixtures in scope (all read-only inputs, none under `server/data/`):

| File | Size | Role | Used by |
|---|---|---|---|
| `server/test/fixtures/nasdaqtrader-2026.html` | 1,516 bytes | A table captured from the Nasdaq Trader holiday page on 2026-11-12 (`nasdaqtrader-2026.html:1`). | `holidays.test.js:14`, `app.test.js:459` |
| `server/test/fixtures/nse-holiday-master.json` | 35,739 bytes | A real NSE holiday-master capture of 23 Nov 2026 (`holidays-nse.test.js:4`). | `holidays-nse.test.js:17`, `next-session-app.test.js:18` |
| `server/test/fixtures/loans/loan-open.pdf`, `loan-rc4.pdf`, `loan-aes128.pdf`, `loan-aes256.pdf` | 13.8 to 16.5 KB each | Made-up loan PDFs, one unencrypted and three encrypted, made with PyMuPDF. A comment in the reading test names the password used (`loan-docs.test.js:5`). | `loan-docs.test.js:22` (second half of the suite, another reader) |

## 3. How the tests work

All 49 files use Node's built-in runner (`require("node:test")`) and `node:assert/strict`. No file in scope imports an
npm package: the only non-relative requires are Node built-ins (`node:fs`, `node:os`, `node:path`, `node:http`,
`node:crypto`, `node:zlib`, `node:events`). The tests rely on the global `Response` and `fetch` types of Node 20+
(`brains.test.js:16`, `engine.test.js:19`). Four patterns repeat:

1. **Injection instead of mocking.** Services take their collaborators in the constructor (`now`, `fetchImpl`, `market`,
   `docs`, `log`), and tests pass fakes. Nothing patches modules or timers, with one exception: `heal.test.js:63-73`
   swaps `console.error` for a collector and restores it in a `finally`.
2. **A temporary directory per test.** Most files make a fresh folder with `fs.mkdtempSync(os.tmpdir()...)` and a
   `FileDocs` on it, so the record store runs for real on files. Folders are rarely deleted afterwards (only
   `daypicks.test.js:216` removes one).
3. **Loopback HTTP for routes.** `accounts`, `ai`, `app`, `email-auth`, `expenses`, `kundali` and one case in `daypicks`
   start `createApp(...).app.listen(0, "127.0.0.1")` and send real HTTP requests with a hand-made cookie jar and the
   `x-requested-with: vpt` header the server requires on every change.
4. **Synthetic data with a known truth.** Forecasters and learners are tested on seeded random worlds in which a pattern is
   planted (a momentum, a first-hour pull-back, an evidence-desk edge) and on pure noise, then asserted to find the first
   and prove nothing on the second. The generators are seeded (`rng`, mulberry32, a linear congruential generator,
   `ahead.test.js:22`, `autopilot.test.js:22`, `edge.test.js:13`, `consensus.test.js:21`, `intraday.test.js:256`), so the
   runs repeat exactly. `captcha.test.js:10` uses `crypto.randomBytes` for its key and `makeText()` is random on purpose
   (`captcha.test.js:17-44`, 60 draws).

### 3.1 Helpers and fixtures in scope

- `server/test/helpers/academy-fake.js` (155 lines) exports `fakeCompanies`, `sample`, `spoil`, `NV_KEY`, `OA_KEY`
  (`academy-fake.js:155`). `fakeCompanies` is a fake `fetch` that answers both NVIDIA's and OpenAI's chat-completions
  addresses: it classifies the request by a phrase in the system prompt (`academy-fake.js:127`), records it in
  `calls`, and answers with sample JSON built by `sample()`; the test's `behave(call)` callback can return a status
  number (HTTP error), `"bad"` (a well-formed but incomplete answer made by `spoil`), or `"cut"` (a truncated answer
  with `finish_reason: "length"`) (`academy-fake.js:131-135`). Used only by `academy.test.js:23` in this scope
  (Grep `academy-fake` in `server/` for other users is left to the other reader).
- `server/test/helpers/fake-socket.js` (108 lines) exports `fakeSocket` (a WebSocket class that never opens a network
  connection; instances are collected in `.sockets`, opens on `setImmediate`, can refuse the handshake with
  `FakeWS.reject` or hang with `FakeWS.silent`, and `push(ticks)` delivers one binary frame made by
  `encodeTicks` from `server/market/ticker`) (`fake-socket.js:10-45`), `openStream` (a Server-Sent Events reader over
  real loopback HTTP with `next(predicate, ms = 3000)`) (`fake-socket.js:48-95`), `wait` and `until` (5 ms polling
  with a 3000 ms real-time deadline, `fake-socket.js:97-106`).
- `server/test/helpers/xlsx-maker.js` (71 lines) exports `makeXlsx` and `zip`: it writes a minimal real `.xlsx`
  (a ZIP with stored or deflated parts, CRC fields left at zero, `xlsx-maker.js:15-21`) so tradebook-upload tests
  need no binary fixture.
Other files do not use the helpers: `fake-socket.js` is required by `market-service.test.js` and `stream.test.js` (Grep
`fake-socket` in `server/test/*.test.js`), none in this half. `xlsx-maker` is used by `attach.test.js` and `journal.test.js`
here. The `fakeKite` of `accounts.test.js:33-70`, the fake `fetch` of `ai.test.js:237-259` and the `fakeGoogle` repeated in
`app`, `email-auth`, `expenses` and `kundali` are copied per file rather than shared (see section 7b).

### 3.2 Per-file notes: what is faked, how time and randomness are controlled

- `academy.test.js`: database is `FileDocs` on a fresh `os.tmpdir()` directory (`academy.test.js:30-32`); AI is the
  real `AiService` with `fetchImpl` = the fake companies (`:34`); clock is `clock.t` starting `2026-11-29T05:00:00Z`
  (`:30-31`); `sleep` is replaced so back-off waits are recorded, not slept (`:39`). Deterministic; no wall clock.
- `accounts.test.js`: a fake Zerodha (`fakeKite`, `:33-70`) answers `/session/token` (checksum verified with
  SHA-256, `:45`), margins, positions, holdings, orders, trades and order placement; clock fixed at
  `2026-11-12T04:45:00Z` (`:25`); the HTTP tests boot `createApp` on a loopback port with a fake Google login in
  which the `code` is the e-mail address (`:196-199`). A module-level counter `refN` makes order references unique
  across tests in the file (`:73-74`) — shared state, harmless.
- `ahead.test.js`: all market data is synthetic, from a linear congruential generator `rng(seed)`
  (`ahead.test.js:22-26`) and a `world()` of 24 stocks × 124 weekdays × 75 five-minute bars with a planted
  autocorrelation `phi` and time-of-day volatility (`:43-69`). Clock injected (`:258`). No wall clock. Heavy: two
  cases each train the forecaster and the early-call model on 120 sessions × 24 stocks (`:281`, `:385`).
- `ai-free.test.js`, `ai-providers.test.js`: `AiService` with a fake `fetch` that records each request and answers
  by URL (`ai-free.test.js:23-52`, `ai-providers.test.js:30-41`); secrets are a base64 stand-in (`:18`, `:43`).
  Neither injects `now`, so `AiService` uses the real clock for cooling timers and cache ages (suspected mild
  wall-clock dependence: `ai-free.test.js:57`, `ai-providers.test.js:49`).
- `ai.test.js`: `createApp` on loopback with a stub market service built from the real `analyze`, `buildVerdict`,
  `buildTape` (`ai.test.js:188-234`) over a seeded 700-day random walk (`:165-178`), a fake Anthropic Messages API
  with a response queue and a `gate` promise (`:237-259`), and `clock.ms` starting 10:32 IST on 2026-11-12
  (`:275`). One real-time wait: `setTimeout(res, 120)` to let two concurrent requests reach the fake before the
  gate opens (`:856`) and a 3000 ms polling `until` for SSE text (`:1409`, `:1419`) — both wall-clock dependent.
- `alert-watch.test.js`: fake market object and fake Telegram `fetch` (`alert-watch.test.js:19-48`); `now` injected
  into `AlertWatch` (`:70`). The `Notifier` gets no clock. Deterministic.
- `analysis.test.js`: `DayAnalysis` with a fake `source` (closed trips, funds, positions, market) and a `clock.ms`
  (`analysis.test.js:186-203`); AI is a two-method stub (`:334`). Trips are built with the real `chargeParts` and
  `charges` (`:26-27`), so charge figures are never independent of the implementation. Deterministic; no wall clock.
- `app.test.js`: `createApp` on loopback with a fake Google (`app.test.js:19-35`) and a `holidayFetch` that throws
  unless a test supplies one (`:40`). **No `now` is injected** (`:40`), so the whole app runs on the real clock. The
  app itself switches network users off when `process.env.NODE_TEST_CONTEXT` is set (`server/app.js:1300`,
  `:1651`, `:2159`, `:2186`, `:2264`) — that is how `/api/admin/learning/refresh` reports "no network"
  (`app.test.js:902-904`). Wall-clock and timing dependences: RSS items dated `new Date()` (`:567`, `:609`); a crash
  record dated `Date.now() - 3600000` matched as "60 min|1 h" (`:666-670`); fixed sleeps of 50 ms (`:638`, `:785`);
  a poll of at most 40 × 50 ms for the Day book to fill (`:697-700`); the journal-days test asserts the default
  window is 11 calendar months back from the real today and queries November 2026 by name (`:850-866`); manual
  day `2026-11-10` (`:831`, `:849`) is in the past only while the real date is later (suspected: the test would
  change behaviour if run with a clock before that date).
- `attach.test.js`: pure functions on buffers built in the test (xlsx/docx/pptx through `helpers/xlsx-maker`, PDFs
  through a local `makePdf`, `attach.test.js:143-152`); one `AiService` with a fake `fetch` (`:113-122`). The store's
  expiry is tested with an injected `now` (`:86-90`).
- `autopilot.test.js`: a seeded generator (mulberry32, `autopilot.test.js:22-31`) builds daily series; the market
  is a stand-in with scripted prices and 1-minute bars (`:375-422`); clock `clock.t` (`:382`); trading and notifier
  are stubs (`:402-404`). The calendar tests use the built-in 2026 holiday table of `market/nse-holidays`
  (`:58-74`), so they will need new dates when that table moves on. Deterministic.
- `behaviour.test.js`: bars are generated from a price function (`behaviour.test.js:19-34`); clock `now` is a closure
  (`:61`); `MarketService.prototype` methods are called on plain objects (`Object.create`, `:124`, `:146`) so no network
  is touched. **Real-time dependence**: the slow-Zerodha case really waits (`took < 4000` ms against a 20 s timer made with
  `.unref()`, `:127-134`) and needs a keep-alive `setInterval` because nothing else holds Node open (`:129`).
- `boost.test.js`, `flow.test.js`, `edge.test.js`, `horizon.test.js`, `evidence.test.js`, `intraplan.test.js`,
  `indices.test.js`, `consensus.test.js`, `daypicks.test.js`: seeded synthetic worlds, injected clocks (`clock.ms`,
  `w.setNow`, `f.set`), docs on temp folders. `edge.test.js:286-297` is a **speed test** (model for 2,500 bars in under
  8,000 ms and the 5 ms interval must tick at least 3 times meanwhile, proving the event loop is not blocked) and so
  depends on machine load.
- `consensus.test.js`: the forecaster, evidence desk, early calls and Zerodha quotes are in-test objects
  (`consensus.test.js:26-78`), the truth table is keyed by symbol and 5-minute anchor, and the clock is `w.now`.
  A model-fit case fits 12 stocks x 80 sessions x 75 bars (`:204-221`), which is CPU heavy.
- `dossier.test.js`: the "slow part" case passes a promise that never resolves (`dossier.test.js:50`), so it waits for
  the real timeout in `server/dossier.js:24-27` (`within`, a `Promise.race` against a `setTimeout`). The forecaster part is
  given 10,000 ms (`dossier.js:57`), so this one case **waits about 10 real seconds** (the other parts get 5, 12 and
  14 s, `dossier.js:55-58`). It is the slowest sleeping case in this half.
- `heal.test.js`: `deadline(..., 20)` and `Throttle` with `maxWaitMs: 40` and a 60 ms sleep (`heal.test.js:11`, `:50`) are
  real timers. `guardedTick` is driven by an injected `now` (`:24`).
- `docs.test.js`: a hand-made MongoDB stand-in with `find/sort/limit/toArray`, `updateOne`, `deleteOne`, `insertOne`,
  `insertMany`, `createIndex`, each write delayed 5 ms with `setTimeout` (`docs.test.js:15-70`) to prove ordering. This is
  the only database fake in scope.
- `captcha.test.js`: `Captcha` takes `now` and `key`; proof of work is solved by brute force in the test (`work()`,
  `:13-16`) at `BASE_BITS` difficulty, a small real CPU cost.
- `clock.test.js`: fake UDP socket factory and fake `lookup`; the NTP reply is built byte by byte (`clock.test.js:11-30`).
  Fully deterministic.
- `email-auth.test.js`: `createApp` with `authNow: () => clock.t` (`email-auth.test.js:44`), a recording `fakeMailer`, a
  `fakeGoogle`, `captcha: false` unless a case asks for the gate, `holidayFetch` rejecting. Time moves only when a case
  adds to `s.clock.t`. **Real CPU cost**: real scrypt with `N = 32768` runs in many cases (`:146`).
- `engine.test.js`, `brains.test.js`, `knowledge.test.js`: real `AiService` with a fake `fetchImpl` (`brains.test.js:21-40`:
  answers by URL, `api.anthropic.com` in Anthropic shape, `api.openai.com` in chat-completions shape) and `now` fixed at
  2026-11-15 10:00 IST (`brains.test.js:42`). `engine.test.js:19` and `knowledge.test.js:93` give `now: () => Date.now()`,
  so those two use the real clock for the engine's 15-minute cache (inferred: only matters if a test is held up that long).
  Three source-text assertions read other modules' files and match patterns (`engine.test.js:85-92`,
  `knowledge.test.js:32-39`): they pin architecture, not behaviour.
- `ensemble.test.js`: whole AI Live runs against fake companies (`ensemble.test.js:346-523`), `at(hhmm)` builds IST times
  with `+05:30` (`:18`); a 5 ms sleep loop at `:341`; the last cases grep the module source for `setInterval|setTimeout|cron`
  (`:497`).
- `evidence.test.js`: `idle()` polls `ev._aiBusy` up to 200 times at 5 ms (`evidence.test.js:526-528`), a real-time
  wait of up to one second for background AI work.
- `expense-review.test.js`, `home-brief.test.js`: after calling `view()` they sleep 10 real ms (`expense-review.test.js:45`,
  `:57`, `:68`; `home-brief.test.js:37`, `:42`) so that a background review promise can finish. If the review ever needs more
  than one event-loop turn of real work, these would fail on a slow machine (suspected).
- `flight.test.js`: the coach is called with an explicit `now` (`at("10:00", 30)`) and `D` a fixed date; the flight deck is
  driven with fake ticks and `now`. No timers.
- `holidays.test.js`, `holidays-nse.test.js`, `indexlist.test.js`, `expiry.test.js`, `delivery.test.js`: `fetch` is a
  scripted function returning the fixture or an error (`holidays-nse.test.js` helper `rig`), the clock is an explicit
  IST timestamp, and the polling schedules (every morning, every 12 hours, hourly retry) are tested by calling `tickDaily`
  and `dailyDue` with times, never by waiting. Two cases are date-bound: `holidays-nse.test.js:43` ("agree date for date,
  verified 23 Nov 2026") and the 2026 expiry dates of `expiry.test.js:61-135` use the 2026 table in `market/nse-holidays`.
- `journal.test.js`, `discipline.test.js`, `greendays.test.js`, `lab.test.js`, `insights.test.js`: pure functions or
  services with `now` or `at()` built with `Date.parse(...+05:30)` (`journal.test.js:14`), so the machine's time zone does
  not matter. `greendays.test.js:59-81` builds a real `TradingService` with a fake market and a fixed clock.
- `intraday.test.js`: a seeded fuzz of 500 tapes and clock times (`intraday.test.js:256-340`).
- `kundali.test.js`, `expenses.test.js`: `createApp` on loopback, the same fake Google login as `email-auth`, a first-run
  `/api/setup` with `SETUP_TOKEN` set in `env` (`kundali.test.js:44`). The kundali chart in the test is a made-up record
  with placeholder names (`kundali.test.js:20-29`); no real personal record is used.

## 4. Interfaces: HTTP routes exercised end to end

Routes below are called over real loopback HTTP against `createApp` (file:line is the first call found).

Route paths below were found by searching each file for `/api/...` strings (the number in brackets is how many times the
file mentions the path). Only the files that start `createApp` over HTTP are listed. All other files call the modules
directly, so no route is tested there.

| Test file | Paths exercised | What is pinned |
|---|---|---|
| `app.test.js` | `/api/setup`, `/api/public-config`, `/api/auth/status`, `/api/auth/google/start`, `/api/auth/google/callback`, `/api/me`, `/api/live`, `/api/whatsapp/webhook`, `/api/nope`; `/api/admin/admins` (+ per-person paths), `/api/admin/settings`, `/settings/google`, `/settings/email`, `/settings/analytics`, `/api/admin/auth/audit`, `/api/admin/health`; `/api/admin/social/*` (feed, digest, brief, refresh, sources, creds, settings, stream); `/api/admin/stock/holidays`, `/holidays/refresh`; `/api/admin/trading/journal` (`/upload`, `/days`, `/capital`, `/manual/<day>`); `/api/admin/analysis/*` (days, day, snapshot(s), outcomes, learnings); `/api/admin/learning/*`; `/api/admin/market/sessions`, `/market/setup`, `/market/kite/login`; `/api/admin/ai/asks`, `/ai/pulse/INFY`, `/ai/settings`; `/api/admin/academy/*` (chapter, me/read, write/start/pause/paid/restore, export) | First-run setup with a single-use token, CSRF header, roles (admin, superadmin, owner), settings never return secrets, security headers, US holiday sync throttle, Social Media routes, Day book upload, Market Academy writer controls. Unknown `/api/*` paths return JSON, not the page (`/api/nope`). |
| `accounts.test.js` | `/api/admin/accounts`, `/accounts/me`, `/accounts/me/kite`, `/accounts/people/<id>`, `/accounts/kite/login`, `/accounts/kite/callback`; `/api/admin/prefs`; `/api/admin/trading/status`, `/orders`, `/positions`, `/switch`, `/audit`, `/journal`, `/live`, `/coach`; `/api/admin/vault`, `/vault/doc`; `/api/admin/admins` | Per-person Zerodha accounts; the Kite callback refuses a forged state; orders go through the person's own trading switch; the audit trail is per person; vault documents are owner-guarded. |
| `ai.test.js` | `/api/admin/ai/settings`, `/ai/status`, `/ai/test`, `/ai/skills`, `/ai/skills/reset`, `/ai/spend`, `/ai/strategy/<SYM>`, `/ai/live/SBIN`, `/ai/world`, `/ai/news/<SYM>`, `/ai/journal`, `/ai/review`, `/ai/debrief`, `/ai/debrief/<id>/lesson`; `/api/admin/market/horizon`, `/horizon/<SYM>`, `/horizon/train`; `/api/admin/live`, `/health`, `/automation`, `/automation/run`, `/recorder`; `/api/admin/vault/*` (backup, backups, collection, doc, history, settings, tape) | The AI strategist against a fake Anthropic: the credit guard refuses paid spend without a click, every provider receives the same brief, the vault refuses `..` paths. |
| `email-auth.test.js` | `/api/auth/email/check`, `/email/link`, `/email/token`, `/email/code`, `/email/code/verify`, `/email/login`, `/email/password`, `/email/signup`; `/api/auth/password/change`, `/auth/captcha`, `/auth/gate`, `/auth/account`, `/auth/sessions/revoke`, `/auth/logout`, `/auth/status`; `/api/admin/settings/email` (+ `/test`, `/verify`); `/api/admin/admins` (+ unlock), `/api/admin/requests`, `/api/admin/auth/audit` | Every email sign-in route, with lock, pause, throttle and gate behaviour (section 5). |
| `expenses.test.js` | `/api/admin/expenses` (and `/<id>`), `/api/admin/admins` | Superadmins only; an ordinary admin is refused; a superadmin made by the owner sees the same ledger. |
| `kundali.test.js` | `/api/admin/kundali`, `/kundali/chart`, `/chart/export`, `/kundali/upload`, `/kundali/documents/<id>`; `/api/admin/admins`, `/api/admin/auth/audit` | Refused for admins and visitors on every route, allowed for a made superadmin; uploads sniffed by their first bytes. |
| `daypicks.test.js` | `/api/admin/daypicks` | Without a session the route answers 401 (`daypicks.test.js:265-266`). |
| `evidence.test.js` | `/api/admin/market/evidence/TCS/open` | A single mention in a string at `evidence.test.js:824`; this case is "AI credit: an opened stock may reach the AI only while its switch is on" and reads the route's code (inferred: no HTTP call is made). |

Handler locations are not given here because the tests do not cite them; the routes are defined in `server/app.js` and the
`server/*/routes.js` files, which other readers cover. No file in scope calls `POST /api/admin/trading/orders` with a real
broker: `accounts.test.js` uses `fakeKite` (`accounts.test.js:33-70`).

## 5. Calculations pinned by the tests

For each: the expected numbers, and whether they look independently derived (worked out by hand in the test or
its comment) or copied from the implementation's output.

- **Plan outcome scoring in R** (`ai/journal.scorePlan`), `ai.test.js:31-73`. Long plan entry 100, stop 98, target 104:
  target hit → `r = 2`; stop hit → `r = -1`; a bar touching both → `stop` with a "both touched" note; a gap open at
  96 → `r = -2` ("filled at the open, 4 below the entry, with a planned risk of 2", `:48`); drifting to 101 →
  `open`/`expired` with `r = 0.5` (`:58-59`). Independently derived: all follow from (exit − entry) ÷ (entry − stop).
- **Track record** (`ai/journal.summarize`), `ai.test.js:75-86`: outcomes 2, −1, 0.4 → `avgR = 0.47`,
  `winRatePct = 67`. Independently derived ((2 − 1 + 0.4) / 3 = 0.4667; 2 of 3).
- **Plan checks** (`ai/service.checkPlan`), `ai.test.js:93-102`: entry 100.52 rounds to the 0.05 tick 100.5; stop 98.5
  → `riskPerShare = 2`; target 103 → `rewardToRisk = 1.25`. Independently derived.
- **Live co-pilot scoring**, `ai.test.js:879-891`: a reading at 10:32 with bias "up" is scored at "10:42" as "right"
  with `movePct` between 0.2 and 0.35; rule text "10 minutes later … at least 0.05%". The bounds follow from the
  synthetic tape (each minute opens 0.01% of `last` higher, `:756`), so they are loosely independent.
- **Early calls, bar labelling** (`market/ahead.aheadRows`), `ahead.test.js:95-142`: with sigma 0.002, a move is "on"
  when the last 15 minutes covered 0.8 × √3 usual moves (comment `:96`); +0.30% in 5 minutes = 1.5 usual moves →
  carried on and large; −0.10% over 15 minutes = −0.5 ÷ √3 = −0.29 → neither, quiet; −0.40% over two bars =
  −2 ÷ √2 = −1.41 → turned and large; `nearX = 0.8` (`:126`). Independently derived in comments.
- **Early calls, tiers** (`market/ahead.tierOf`), `ahead.test.js:197-201`: (0.55, base 0.3) → "likely"; 0.4 →
  "raised"; 0.33 → "usual"; 0.2 → "low"; (0.12, base 0.1) → "usual". Hand-chosen examples; the thresholds
  themselves are not stated in the test.
- **Early calls, settle** (`market/ahead.settle`), `ahead.test.js:231-246`: closes 100 → 100.2 (5 min) is go + big;
  100.4 at 15 min "is 1.15 usual moves" (0.4% ÷ (0.2% × √3)); 100.0 → calm. Independently derived.
- **Early calls, statistical properties** (`ahead.test.js:144-214`, `:279-382`): tolerance-based assertions on a
  seeded synthetic world (for example planted weight `W[0][3] > 0.08`, base rate `0.4 ± 0.03`, `skill > 0.01`,
  `saidRate > usual + 0.05`). These are property checks, not copied outputs, but the thresholds were clearly tuned
  to the chosen seeds (3, 11, 23).
- **NSE open clock** (`alert-watch.nseOpen`), `alert-watch.test.js:52-58`: 09:14 closed, 09:15 open, 15:29 open,
  15:30 closed, Saturday closed. Independently derived. Holidays are not tested here.
- **Charges** (`trading/journal.chargeParts`, `charges`, `analysis/day.chargeSet`), `analysis.test.js:34-44`: no rupee
  figure is pinned. The test only checks that the seven parts (brokerage, STT, exchange, SEBI, GST, stamp, DP) sum
  to `charges(t)`, that four of them are positive and DP is 0 for intraday. The actual rates are **not** verified here.
- **A day's summary** (`analysis/day.buildDay`), `analysis.test.js:46-71`: four trades with P&L +1200, −300, +200, −600 →
  `grossProfit = 1400`, `grossLoss = 900`, `gross = 500`, `winRatePct = 50`, `profitFactor = round(1400/900, 2)`,
  `netPctOfMargin = net / 100000` (opening margin). Gross figures are independently derived; `net`,
  `chargesPctOfGross` and `netPctOfMargin` are computed in the test from the implementation's own `s.charges.total`
  (`:56-60`), so they check the formula's shape, not the charge amounts.
- **Practices** (`analysis.test.js:73-117`): "7 trades today against your usual 3", "TCS lost ₹5,000" (20 × (3500 − 3250)),
  "2 more trades after the second straight loss (at 10:30)", day score `< 50` on a bad day and `>= 76` on a good
  one. The texts are independently derived; the score bounds are loose.
- **Analytics** (`analysis/day.analytics`), `analysis.test.js:140-171`: nets 500, −300, 800, −900, −200, 600, 400, −100 →
  `grossProfit = 2300`, `grossLoss = 1500`, `gross = 800`, 4 green days (50%), best day 3, worst day 4,
  `maxDrawdown > 1000`, charge shares summing to 100. Independently derived (drawdown only bounded).
- **Risk gate sizing** (`risk-gate.gate`), `autopilot.test.js:273-332`: capital ₹1,000,000 × 0.5% = ₹5,000 budget ÷ ₹10
  risk per share → `qty = 500`, `riskRs = 5000`, `rr = 2`, `valueRs = 400000`; size factor 0.5 → 250; factor 7 read
  as 1; 25% position cap → 312 shares of ₹800 = ₹249,600; sector cap 35% with ₹300,000 of banks held → value
  ≤ ₹50,800; correlation 0.9 with a same-side holding halves the size to 250; target 805 "pays 0.5× the risk".
  All independently derived in comments.
- **Settings clamps** (`risk-gate.cleanSettings`), `autopilot.test.js:335-336`: riskPct 9 → 2; maxPositionPct 0 → 1;
  minRR 0.2 → 1; maxProposals 99 → 30; defaults maxSectorPct 35, maxGrossPct 150. Hand-written expectation.
- **Correlation** (`risk-gate.correlation`), `autopilot.test.js:339-343`: series with itself = 1; with its mirror
  `< -0.9`; two unrelated seeds `|r| < 0.4`; fewer than some minimum of pairs (10 given) → `null`. Property checks.
- **Event size factors** (`market/events`), `autopilot.test.js:95-129`: monthly expiry `sizeFactor = 0.75`; results today
  0.5 with `noOvernight` and `avoidNew`; results tomorrow 0.7; Fed day 0.6. Looks copied from the implementation's
  table (no derivation is possible; they are policy constants).
- **Scenario triggers** (`market/scenarios`), `autopilot.test.js:191-266`: break-long trigger
  `{level: 502, after: "09:30", before: "14:45", hold: 2}`; "late" when price is more than half the risk beyond the
  trigger (506 vs 502 with risk 5); opening range high 503 / low 498, stop on the other side, targets
  `[510.5, 515.5]` (entry 503 + 1.5 × 5 and + 2.5 × 5, inferred); a range of 12 is "wider than half a normal day"
  (day range 10). Independently derived.
- **Proposal grading** (`autopilot.grade`), `autopilot.test.js:540-578`: target hit at 510 from entry ≈ 502.5 with stop
  497 → `r` between 1.4 and 1.6 "after costs"; a minute touching both stop and target → "stop" with `r <= -1`;
  unresolved by 15:15 → "time". Bounds are loose; the cost assumption is not pinned.
- **Pausing a setup** (`autopilot.relearn`), `autopilot.test.js:580-605`: 14 graded proposals, 2 at +1.5 R and 12 at
  −1.1 R → `paused = true`, `avgR < -0.15`. Independently derived (average −0.73).
- **Calibration** (`market/calibrate`), `autopilot.test.js:348-368`: 7 buckets; `bucketOf(30) = "up"`,
  `bucketOf(-50) = "strong-down"`; voice multipliers within 0.5–1.5; sentence "lean was +22 to +40". Structural.
- **Swing and day trade rules** (`market/edge.outcome`), `edge.test.js:88-137`. ATR 2 on entry 100: swing risk is
  1.5 ATR = 3, stop 97, target 104.5, so a target hit is `r = 1.5 - cost` with cost 0.25 percent of 100 = 0.25 = 0.0833 R;
  a stop is `-1 - cost`; a bar that touches both counts as the stop; a gap open at 94 gives `-2 - cost`; ten sessions with
  no touch exits at the tenth close (`1.2/3 - cost`); nine sessions seen is `NaN` (not known yet). Day trade: stop 0.6 ATR
  (risk 1.2), cost 0.1 percent = 0.0833 R, out at the close otherwise. Independently derived in the comments.
- **Proof thresholds** (`market/edge.read`), `edge.test.js:141-195`: a planted trend must give out-of-sample `trades >= 80`,
  `t >= 3.5`, `expR > 0.25`, `winPct > 58` and grade "A"; pure noise (seeds 1 to 4) must give `t < E.PROOF.B.t`, `expR < 0.1`
  and grade `null` or "C". The test pins relations to `E.PROOF`, not the value of `PROOF` itself.
- **Brokerage per executed order** (`trading/journal.roundTrips`), `journal.test.js:512-531`: a Rs 1,00,000 buy costs the
  Rs 20 cap, Rs 50,500 costs Rs 15.15 (0.03 percent), Rs 50,600 costs Rs 15.18; three orders sum to 50.33; an order across
  two trips splits its Rs 20 in the ratio of quantities (33.33 and 21.67). Independently derived in comments.
- **Discipline limits** (`trading/discipline.assess`), `discipline.test.js:27-135`: margin base 120,000 (100,000 opening plus
  20,000 collateral) gives target 3,600 (3 percent) and stop 1,800 (1.5 percent), fixed for the day; best P&L 2,400, floor
  1,200, then 1,000 is "giveback" with `gaveBackPct = 58`; a position that peaked at 1,200 on 1,000 shares of average 150
  has `keepPrice = 150.6` (a short at 1300 keeps 1295); reminders repeat after ten minutes; clamps targetPct 90 to 20,
  stopPct -3 to 0.25, keepPct 200 to 95. Independently derived.
- **Green days** (`trading/greendays`), `greendays.test.js:12-57`: closes 3,000, 2,000, -4,000, -2,500 give peak 5,000, final
  -1,500, `afterNet -6,500`; with the minimum 500, summary green 4, red 1, half 2, kept 1, `atPeaks 18,000`, `ended 4,400`,
  `gaveBack 13,600`; "what if you stopped at 2,000" on five identical days gives total 9,500 against actual -5,500, a
  difference of 15,000. Independently derived.
- **Insights** (`analysis/insights`), `insights.test.js:11-19`: six trades, net -300, win rate 50, day win rate 33, profit
  factor 0.83 (1500 / 1800), best streak 1, worst streak 2, drawdown 1800, equity totals 1500, 300, -300. Hand-checkable.
- **Execution Lab** (`analysis/lab`), `lab.test.js:23-103`: 1 percent fixed target exit at `100.43 x 1.01` within 0.01;
  a revenge flag when a trade starts within 10 minutes of a loss; "overtrading" beyond the sixth trade; "afterStop" after
  two Rs 120 losses against a Rs 150 stop; score in 0 to 100 with labels Disciplined, Mixed, Leaky. Bounds, not exact scores.
- **Delivery reading** (`market/delivery.readingOf`), `delivery.test.js:37-45`: +2 percent with delivery 70 against an
  average 50 and double volume is "accumulation"; -1.5 percent with 65 percent is "distribution"; +3 percent at 20 percent
  is "speculative rise"; +0.1 percent at 70 percent is "quiet accumulation". High-delivery list: 70 against 35 is
  `vsAvg = 2`, a stock turning over Rs 0.01 crore is left out. Hand-chosen examples; the thresholds are in the module.
- **Order flow** (`market/flow.bookStats`), `flow.test.js:19-37`: weighted imbalance `(1100 - 300) / 1400`, micro-edge
  `(500 - 100) / 600`, `sizeSkew 0.5`. Independently derived in the comment. The lean must reach a 65 percent hit rate over
  more than 100 calls on an informative tape, and on noise be unreliable or under 62 percent recent (`:112-139`).
- **Captcha difficulty** (`captcha.bits`), `captcha.test.js:86-102`: base bits plus 2 at 45 recent issues, plus 4 at 165, plus
  6 at 565, plus 1 for a visitor refused once, never above 20; relaxes after 61 s. Pinned as increments of `BASE_BITS`.
- **Sign-in locks** (`email-auth.test.js`): five wrong passwords lock an address for 15 minutes (800 s or more of
  `Retry-After` on the fifth); six refusals for unlisted addresses pause the visitor 1,800 s; a code is six digits, 10
  minutes, a few tries; mail at most once a minute per address. Time values are policy constants, not derived.
- **Exchange clock** (`clock`), `clock.test.js:44-98`: a fake server 92 ms ahead with 30 ms each way gives offset 92 within
  1 ms and round trip 60 within 1.5 ms; the median of 90, 92, 95, 5000, 91 is 92; `accuracyMs 20`; a round trip of 1,800 ms
  is ignored. Independently derived (SNTP formula).
- **Consensus blend** (`market/consensus`), `consensus.test.js:81-92`: input vector `[1, 0.5, 0.5, 0.8, 0.4]` for the stated
  example; `volMultOf` 1.2 and 0.85; `solve([[2,0],[0,4]],[2,8]) = [1,2]`. After 6 days the blend must be `proven`, its mean
  miss under 0.9 times the forecaster's, evidence weight over 0.4. Derived from the planted truth (edge 0.8).
- **Consensus micro price** (`consensus.test.js:187`): bid 99.95 (3,000) and ask 100.05 (1,000) give microprice 100.03.
  Check: `(99.95 x 1000 + 100.05 x 3000) / 4000 = 100.025`, rounded 100.03. Independently derivable.
- **15-minute forecaster** (`market/horizon`), `horizon.test.js:87-153`: ridge sums add to within 1e-4; planted momentum
  gives weight on `r1` over 0.2; on unseen sessions direction accuracy over 0.56, skill over 0.01, the 70 percent band
  covers 0.62 to 0.78, and every bin with 200+ calls is right at least `lo - 0.06` of the time. Tuned to the seed.
- **Boosted trees** (`market/boost`), `boost.test.js:28-65`: edges of 0..999 in four bins are `[250, 500, 750]`; the booster on
  12,000 training rows gives `gainJudge > 0.05` and over 10 trees on the planted target, none on noise; a first-hour stretch
  adds under -0.4 and midday under 0.2 in size. Property checks tuned to seed 99.
- **Analyst weights** (`ai/ensemble.weightFromRecord`), `ensemble.test.js:249-257`: no record gives 1; ten calls are too few
  (still 1); 28 right and 2 wrong gives 1.6; 2 and 28 gives 0.4; flat calls do not count. Clamp 0.4 to 1.6; the minimum number of
  scored calls is above 10 (the test says "ten calls are too few"; the exact minimum is in the module). `consensusPlan` is the median of at least two analysts' prices (`:238-247`).
- **Exit coach** (`trading/exitcoach`), `flight.test.js:34-60`, `:318-356`: pressure under 25 is HOLD; 29 is TIGHTEN, the
  line being 25 (pulse against 10, book 14, tide 5 sum to 29); the word steps up at once and down only after a minute and when pressure
  is more than 8 below the line; a hit trailing stop is pressure 100 and EXIT NOW at the bid; five minutes before the
  square-off is EXIT NOW. Component sizes (10, 14, 5) are copied from the module's rules.
- **Expiry rules** (`market/expiry`), `expiry.test.js:61-135`: NSE weekly and monthly on Tuesday, BSE Thursday; 52 rows in a
  year, 12 monthly; when the exchange's own date lies on a holiday (24 Nov 2026) it moves back to Monday 23 Nov; 31 Mar 2026
  moved to the 30th. These are the 2026 dates, so they will need new fixtures in 2027 (see 7d).
- **Next session** (`market/next-session`), `holidays-nse.test.js:207-270`: 23 Nov 2026 19:35 IST gives next day 25 Nov
  (24 Nov is Prakash Gurpurb), pre-open 9:00, open 9:15, close 3:30 PM, F&O stocks stop at 3:15 PM with the auction until
  3:35 PM; 2026-02-01 (Budget Sunday) is a trading day. NSE is read once a weekday from 15:30, retried hourly up to 3 times.
- **Index periods** (`market/indices`), `indices.test.js:32-56`: months from a five-row series give January `chg 5`, `pct 5`,
  high 106, low 95, `rangePct 11`; February (partial) `chg -7`, `pct -6.67`; year 2025 `maxDdPct -10.38` (106 to 95 using the
  day's high and low, "the unkind reading"). Projection: `low90 < low68 < mid < high68 < high90`, 21 trading days, seasonal
  `n = 12`, no look-ahead (the start projection is unchanged when later days are added). Independently derived.
- **Daypicks** (`market/daypicks`), `daypicks.test.js:62-103`: plan reward is 1.5 times risk within 0.1; a stop first when one
  bar holds both (net R below -1); a target path gives net R between 1.3 and 1.5; the 15:10 time exit. Bounds, not exact.
- **Evidence record verdicts** (`market/evidence.recordOf`), `evidence.test.js:220-296`: 4,000 cases over 100 sessions with
  edge 0.25 are "works" with `right > 0.55`; the reversed one "backwards"; 40 cases or only five sessions are "thin" however
  good; 4,000 bars that all follow their session are "none" because each session is one trial. Verdicts are by construction.
- **Calendar print** (`calendar-print`), `calendar-print.test.js:29`: December 2026 has 22 trading days (23 weekdays less Christmas).
  Independently derived.
- **Engine lanes** (`ai/engine`), `engine.test.js:43-68`: at most 6 calls in flight per key, the rest wait; the free NVIDIA lane
  limit is 3; an identical request in 15 minutes is served from cache. Policy constants.

### 5.1 Determinism, time zones and look-ahead as the tests show them

- **Clock.** Where a clock is injected the cases are deterministic. Files with no injected `now`: `app.test.js`
  (whole app on the real clock, with the dependences in 3.2), `ai-free.test.js`, `ai-providers.test.js`, `engine.test.js`,
  `knowledge.test.js`. All other files use fixed times. IST is written as `+05:30` or as `UTC - 5.5 h` in every file read
  here, never through the machine's local time zone, so the suite should pass on a machine in any zone (checked by searching
  for `getHours`, `getMinutes`, `getDate`, `getMonth`, `getFullYear`, `getTimezoneOffset`, `toLocale` and `.getDay()` in the
  49 files: no hit; only `getUTCDay` is used).
- **Randomness.** Seeded everywhere except the captcha key and the picture text (`captcha.test.js:10`, `:17-44`).
  The captcha text test needs more than 40 distinct strings and more than 3 sums out of 60 draws, which fails with a tiny
  probability by design (suspected).
- **Look-ahead tests.** Three files assert that the future cannot leak: `edge.test.js:210-238` rewrites everything after day
  1,101 (`cut + 1`) and compares 2,000+ readings; `indices.test.js:117-120` removes the month's days and expects the same projection;
  `intraplan.test.js:183-195` and `horizon.test.js:424-498` check that researched inputs use earlier sessions only.
  `evidence.test.js` and `consensus.test.js` score with the checked outcome only after the horizon has passed.
- **NSE session handling pinned.** `intraday.test.js:49-83` (session clock), first 15 minutes no trade (`:180`), no fresh entries
  after 14:45 and square-off window after 15:15 (`:187`), circuit limits (`:220`), `alert-watch.nseOpen` from 9:15 to 15:30.
  Not tested in this half: pre-open 9:00 to 9:08 behaviour in the forecasters, and any expiry-day rule other than the
  calendar dates.

## 6. External dependencies used by the tests

- **npm packages**: none. The 49 test files and three helpers import only Node built-ins (`node:test`, `node:assert/strict`,
  `node:fs`, `node:os`, `node:path`, `node:http`, `node:crypto`, `node:zlib`, `node:events`). Found with
  `grep -ohE "require\((\"|')[^./]..."` over the files. The code under test brings `express`, `mongodb`, `ws`, `nodemailer`,
  `@anthropic-ai/sdk` and `google-auth-library` (`server/package.json`), but the tests replace each with a fake, a fake
  `fetchImpl`, or a stand-in object.
- **Runtime**: Node 20 or newer (`server/package.json` `engines`), for the global `Response`, `fetch` and `node:test`.
- **Network**: none is meant to be reached. Every `createApp` call in scope passes `holidayFetch` as a function that throws
  "no network in tests" (`app.test.js:40`, `email-auth.test.js:46-48`, `daypicks.test.js:260`, `ai.test.js:287`). Under
  the test runner `process.env.NODE_TEST_CONTEXT` is set by Node, and `server/app.js` then also disables the social feed read,
  the train guard, the learning fetch, the Academy auto-resume and the supervisor's start-up delay (`server/app.js:1300`,
  `:1651`, `:2159`, `:2186`, `:2264`). So a test that boots the whole app depends on that variable to stay offline.
- **Environment variables read by the tests**: `SETUP_TOKEN` and `PUBLIC_ORIGIN` are passed in the `env` option of
  `createApp`, not read from `process.env` (`email-auth.test.js:41`, `kundali.test.js:44`). No test reads a real `.env`.
- **Third-party endpoints named** (as URLs the fakes answer): `api.anthropic.com`, `api.openai.com`, NVIDIA's chat-completions
  address, Gemini `generateContent`, DeepSeek, Moonshot (`ai-providers.test.js`, `brains.test.js:25-33`); NSE's
  `sec_bhavdata_full_<DDMMYYYY>.csv` (`delivery.test.js:54`), NSE's holiday master (`holidays-nse.test.js`), NSE index CSVs
  (`indexlist.test.js`), the Nasdaq Trader calendar (`holidays.test.js`), NIC time servers `samay1.nic.in` (`clock.test.js:46`).
- **Test data**: the fixtures listed in section 2. No file under `server/data/` is opened by any test in scope (the
  Kundali, expenses and loan tests use made-up records and temporary folders).

## 7. Observations for later phases

### (a) Dead or unused code and missing coverage

- **Modules with no direct test anywhere.** I listed `git ls-files '*.js'` outside `server/test/` (227 files) and checked
  which are `require`d by any of the roughly 106 test files. Not required by any test: `academy/export.js`,
  `academy/progress.js`, `academy/routes.js`, `academy/store.js`, `ai/agent.js`, `ai/dayreview.js`, `ai/debrief.js`,
  `ai/exitadvisor.js`, `ai/indexai.js`, `ai/pagedesk.js`, `ai/picksai.js`, `ai/retrodesk.js`, `ai/review.js`,
  `ai/robotai.js`, `ai/routes.js`, `ai/social.js`, `ai/stockdesk.js`, `ai/whatsapp-ai.js`, `analysis/routes.js`, `brand.js`,
  `db-check.js`, `email-auth.js`, `env.js`, `google.js`, `index.js`, `market/demo.js`, `market/kb/craft.js`,
  `market/kb/market.js`, `market/kb/masters.js`, `market/kb/method.js`, `market/kb/technical.js`, `market/routes.js`,
  `pdf-crypt.js`, `robot/routes.js`, `trading/retro.js`, `trading/routes.js`, `trading/uploads.js`, `watchindices.js`,
  `xlsx-reader.js` (verified, 39 modules). Most are reached **indirectly** (verified by Grep for importers):
  the `*/routes.js` files and `email-auth.js`, `google.js`, `brand.js` through `createApp` in `app.test.js` and
  `email-auth.test.js`; the `ai/*.js` desks through `ai/service.js`; `academy/store|progress|export` through
  `academy/service.js`; the `market/kb/*` files through `market/knowledge` (`knowledge.test.js`); `pdf-crypt` through
  `pdf-text`; `xlsx-reader` through `trading/xlsx`; `trading/retro` through `trading/journal`; `market/demo` through
  `market/service`. So "indirect" means the code runs, but no assertion names it.
- **No coverage found at all (suspected, from importers only)**: `db-check.js` (a command-line script, `npm run db:check`,
  with no importer, `server/package.json:8`), `env.js` (imported only by `index.js`, `restore.js`, `db-check.js`),
  `index.js` (the entry), `watchindices.js` (only `watchboard.js` imports it, and `watchboard.test.js` is in the second
  half), `ai/whatsapp-ai.js`, `ai/stockdesk.js`, `ai/indexai.js`. Whether any second-half test drives them through their parent
  was not checked.
- **The live broker client has no test in this half.** `market/kite.js` appears only for its `Throttle` class
  (`heal.test.js:44`). The Kite HTTP calls, the login, and the instrument download are tested by `market-engine`,
  `market-service` or `stream` (other reader).
- **Tests that read source text instead of behaviour** (they will break on a refactor that is harmless):
  `engine.test.js:85-92`, `knowledge.test.js:32-39`, `analysis.test.js:359-368`, `ensemble.test.js:494-499`
  (`!/setInterval|setTimeout|cron/i.test(src)`), `discipline.test.js:148` (key names of the trading object).
  They exist to enforce the rule that the AI and knowledge code cannot trade.

### (b) Duplicated logic

- **`fakeGoogle()` is copied** in `app.test.js:19-35`, `email-auth.test.js:20-30`, `expenses.test.js`, `kundali.test.js:30-38`,
  `accounts.test.js:196-199` and others (verified: same shape, `exchange: async (code) => ({ email: code, ... })`).
  The same goes for the loopback `request()` helper with its cookie-jar logic (`email-auth.test.js:70-100`,
  `kundali.test.js:48-75`) and the `boot()` that makes a temp dir and `createApp`. A shared `helpers/app-boot.js` would remove
  roughly 40 lines from each of six files.
- **`at(...)`, `IST`, `quiet`, `mkdocs`, `weekdays` and several seeded random generators are re-declared** per file
  (`consensus.test.js:14-23`, `delivery.test.js:12-14`, `evidence.test.js:21-30`, `horizon.test.js:30`,
  `daypicks.test.js:14-22`). None is wrong, but a change of the 5-minute bar convention would need many edits.
- **Same-name behaviour tested twice**: the NSE session clock appears in `intraday.test.js:49-83` and `alert-watch.test.js:52-58`
  (two different implementations, `market/intraday.sessionAt` and `alert-watch.nseOpen`; see section 7d).

### (c) Redundant or heavy test work

- **Whole-app boots.** Seven files boot `createApp` and a real HTTP listener (`accounts`, `ai`, `app`, `daypicks`,
  `email-auth`, `expenses`, `kundali`), and `email-auth.test.js` does it in 26 cases, each with `N = 32768` scrypt
  hashes (`email-auth.test.js:146`). With the runner's parallel files that makes the suite CPU heavy (suspected cause of
  slowness; not measured, tests were not run).
- **Heavy training cases**: `ahead.test.js:281`, `:385` (120 sessions x 24 stocks, twice), `consensus.test.js:204-247`
  (12 x 80 x 75 bars), `horizon.test.js:154-278`, `evidence.test.js:530-750`, `daypicks.test.js:224-242` (16 stocks x 60
  days), `edge.test.js:286-297` (2,500 bars).
- **Temporary directories are never removed** in nearly all files (only `daypicks.test.js:216`); every run leaves
  `vpt-*` folders under the operating system's temp directory (verified: `mkdtempSync` calls without matching `rmSync`).

### (d) Correctness risks in the tests themselves

- **Tests that depend on the wall clock, the network or timing (possible flakiness):**
  1. `behaviour.test.js:121-140`: asserts a real elapsed time under 4,000 ms for a function whose own limit is 2.5 s
     (the comment says "after 2.5 s at most"). Under heavy parallel load the margin of 1.5 s can shrink. (suspected)
  2. `edge.test.js:286-297`: model built in under 8,000 ms **and** the 5 ms interval fires at least 3 times. Both
     fail first on a loaded machine. (suspected; the most likely candidate for a "full run only" failure in this half)
  3. `dossier.test.js:49-58`: a real 10 s wait (`dossier.js:57`). Not flaky, but slow, and it holds a whole
     test file for 10 s. (verified)
  4. `heal.test.js:43-56`: the Zerodha queue is given `maxWaitMs: 40` and the test sleeps 60 ms before releasing the first
     call, then expects the queued second call to be rejected as "waited too long". The 20 ms gap is small but errs on the
     safe side (a late timer only makes the wait longer). `heal.test.js:10-11` uses `deadline(..., 20)` on a never-ending
     promise, which is safe. Low risk. (suspected)
  5. `expense-review.test.js:45`, `:57`, `:68`, `home-brief.test.js:37`, `:42`, `evidence.test.js:526-528`: sleep a fixed
     5 to 10 ms (or poll up to 1 s) for background promises. (suspected)
  6. `app.test.js`: no injected clock (`app.test.js:40`); RSS items dated with `new Date()` (`:567`, `:609`), a crash file
     one hour old (`:666`), fixed 50 ms sleeps (`:638`, `:785`), a 40 x 50 ms poll (`:697-700`), and a journal-days
     test that assumes the real date is after 10 Nov 2026 and counts 11 months back from the real today (`:831`, `:850-866`).
     (verified for the dependences; failure on a date earlier than 2026-11-10 is inferred.)
  7. `ai.test.js:856`: `setTimeout(res, 120)` to let two requests reach the fake before a gate opens, and
     `until` with a 3 s real deadline (`:1409`, `:1419`). (verified)
  8. `ai-free.test.js:57`, `ai-providers.test.js:49`, `engine.test.js:19`, `knowledge.test.js:93`: `AiService` built with
     no injected `now`, so cooling timers and cache ages use the real clock. (suspected: harmless unless a test straddles a window)
  9. `analysis.test.js` and `flight.test.js` have no real waits; they are deterministic.
  The known flaky "day replay and scorecard" case lives in `market-service.test.js:1246` (second half); the same heavy
  parallel load, timers and fixed sleeps found above are the likely class of cause, but I did not read that file.
- **Date-bound fixtures that will go stale.** `holidays-nse.test.js:43` compares NSE's list with the built-in table "verified
  23 Nov 2026"; `expiry.test.js:61-135` and `calendar-print.test.js:20-29` use the 2026 holiday table; `autopilot.test.js:58-74`
  the same. When the table for 2027 is added these tests need new dates, and a mismatch of NSE's real list and the table
  will fail the first one, which is intended as an alarm, but fails the suite. (verified)
- **Expectations copied from the implementation.** `analysis.test.js:56-60` computes `net`, `chargesPctOfGross` and
  `netPctOfMargin` from the implementation's own `s.charges.total`, and builds trips with the real `chargeParts`. No rupee
  charge is pinned here, so a wrong STT or stamp-duty rate would not fail any test in this half. (verified; see section 5)
  Likewise the event size factors (`autopilot.test.js:95-129`) restate policy constants.
- **Loose bounds.** Many statistical cases use wide bounds (`expR < 0.1`, `coverage 0.62 to 0.78`, `skill > 0.01`) tuned
  to fixed seeds. They detect a broken learner but not a slight degradation; they would also fail if the generator
  code or seed handling changed. (verified)
- **Two NSE-open definitions.** `alert-watch.nseOpen` is open from 9:15 inclusive to 15:30 exclusive
  on weekdays (`alert-watch.test.js:52-58`) and has no holiday check. The module says so itself: "exchange holidays are
  not known here; a holiday simply has no moves" (`server/alert-watch.js:16`). `market/next-session` and
  `market/intraday.sessionAt` know holidays and the closing auction. On an NSE holiday the alert watcher still polls Kite
  every cycle (`alert-watch.js:58`) for nothing (verified). It also ignores the closing-auction rules.

### (e) Performance risks seen through the tests

- `ahead.test.js` and `consensus.test.js` build 120 sessions x 24 stocks or 12 x 80 x 75 bars of synthetic data in
  memory, which hints at the real services holding multi-day 5-minute history per stock in memory (inferred; the
  services are covered by other readers).
- `edge.test.js:286-297` asserts that ten years of one stock model in under 8 s without blocking the event loop. The test
  therefore documents a real concern that this work blocks the server's event loop (verified in the test title and
  assertion); 100 stocks would need cooperative yielding.

### (f) Security behaviour pinned (these tests are the best evidence of the intent)

- First-run setup works once with a token; CSRF header and origin check; Google state and nonce; unverified e-mail refused;
  allow-list only (`app.test.js:137-215`).
- Passwords: scrypt with the parameters in the stored string, policy (10 characters, three classes, no common or predictable
  patterns, no part of the e-mail or name), rehash when weaker (`email-auth.test.js:144-165`).
- Lock-outs, 30-minute pause for unlisted visitors, the owner told once by e-mail, a reset link never built from a forged
  `Host` header (`email-auth.test.js:318-432`), mail throttled once a minute, a removed person's links and sessions die.
- Captcha: the picture holds no readable text, challenges are single use and tied to one visitor, passes are limited to
  `GATE_USES` requests, a ceiling on all sign-in traffic (`captcha.test.js`).
- Secrets: the settings API never returns keys (`app.test.js:351-406`), the e-mail password is encrypted and not returned
  (`email-auth.test.js:534-592`), the Telegram token never appears in an error (`alert-watch.test.js:114-121`), Zerodha keys
  are encrypted at rest (`accounts.test.js`).
- The expense review sends only totals to the AI, never descriptions, notes or e-mail addresses
  (`expense-review.test.js:21-30`).
- Vault routes refuse `..` in collection and backup names (`ai.test.js`, paths `/vault/collection/..`, `/vault/backups/..`).
- **Privacy note on fixtures.** `loan-docs.test.js:5` (second half) states the password of the encrypted loan PDFs in a
  comment. The value looks like a date, so it may be a real personal date; it is a hard-coded test password in a comment, not
  copied here. Worth checking by the owner (suspected).

### (g) AI controls, buttons, model pickers and settings screens found through the tests

These tests do not render screens; they pin the server side of the controls:

- **Model and provider choice**: the six-company catalogue with NVIDIA first and `claude-sonnet-5-5` as the default
  (`ai-providers.test.js:56-84`); `/api/admin/ai/settings` (15 mentions in `ai.test.js`); one-key NVIDIA setup picks the best
  listed model that answers and a backup from another publisher (`ai-free.test.js:61-77`); automatic fallback free, free,
  paid with cooling of rate-limited models (`:92-130`).
- **Credit guard**: only free requests run without a click; paid requests need a press; `/api/admin/ai/spend`
  (`ai-free.test.js:154-184`, `ai.test.js:1307-1357`, `evidence.test.js:820-840`: an opened stock may reach the AI only while
  its switch is on; "a timer never can").
- **AI Engine**: lanes (6 per key, 3 for NVIDIA), 15-minute identical-request cache, `fresh: true` to bypass (`engine.test.js`).
- **Brains** (`brains.test.js`): save, scopes, enable switch, move, revert to history or original, refine on a press with the
  default model, daily cap shared with AI Live.
- **AI Live and Research** (`ensemble.test.js`): switch off, daily run cap, web search optional and paid.
- **Per-page reviews**: free by itself once a day, paid only on a press (`expense-review`, `home-brief`, `daypicks`); the
  daypicks review route needs a signed-in admin.
- **Allow-once asks**: `/api/admin/ai/asks`, `/asks/picks-review/allow`, `/asks/scanner-review/dismiss` (`app.test.js`).
- **Settings screens** exercised through routes: Google sign-in settings, e-mail and sign-in settings (superadmin only, never
  all ways off), analytics, social sources, Academy writer (`start`, `pause`, `paid`, `restore`).

### (h) Features of doubtful value, as the tests reveal them

- **The captcha with proof of work** protects only a private, allow-list-only sign-in where unlisted addresses are already
  refused and an owner is e-mailed after six refusals; the tests show a lot of machinery (SVG distortion, work bits, flood
  ceiling) for an area with a handful of users. (suspected; a value judgement for the owner)
- **Calendar print back to 2014** (`calendar-print.test.js:34-56`: the year list runs from next year back to 2014) offers printable pages for
  years whose holidays come from a built-in table of unknown reliability (suspected).
- **Statistically thin claims.** Tests such as the consensus "blend leads when proven" and the 15-minute forecaster prove
  the machinery only on synthetic data with a planted edge; they cannot say the live edge exists. The notes in the UI
  ("measured accuracy shown") depend on real histories only available on the VPS (verified by the tests' own comments).

## 8. Server module → test files that cover it (this half only)

Built by listing the `require("../…")` lines of each of the 49 files (verified). "Only" means no other file in this half;
second-half files may also cover a module. Modules covered by the second half only (not repeated here) include
`market/service` extras, `market/scan*`, `market/options`, `market/setup*`, `trading/broker`, `loans*`, `pdf-text`, `vault`,
`recorder`, `supervisor`, `social*`, `robot/*` and `paper/*`.

| Server module | Test files in this half |
|---|---|
| `academy/curriculum`, `units`, `checks`, `prompts`, `writer`, `generator`, `service`, `official` | `academy` (only) |
| `accounts`, `prefs` | `accounts` |
| `ahead`, `market/ahead` | `ahead`, `evidence` (service), `ahead` (market) |
| `ai/service` (`checkPlan`, `AiService`) | `academy`, `ai`, `ai-free`, `ai-providers`, `attach`, `behaviour`, `brains`, `edge`, `engine`, `ensemble`, `knowledge` |
| `ai/providers` | `ai`, `ai-free`, `ai-providers`, `attach` |
| `ai/client`, `ai/contract` | `ai-providers` |
| `ai/mixture` | `ai-free`, `attach` |
| `ai/brains` | `brains`, `knowledge` |
| `ai/engine`, `ai/tradeai` | `engine` |
| `ai/ensemble`, `market/pulse`, `market/outlook` | `ensemble` |
| `ai/decision` | `behaviour`, `edge` |
| `ai/journal`, `ai/playbook` | `ai` |
| `ai/attach` | `attach` |
| `ai/spend` | `evidence` |
| `ai/coach`, `ai/copilot`, `ai/scanai`, `market/knowledge` | `knowledge` |
| `alert-watch`, `notify` | `alert-watch` |
| `analysis/day`, `analysis/service` | `analysis` |
| `analysis/lab` | `lab`, `flight` (and `analysis` through the replay case) |
| `analysis/insights`, `analysis/retro-days` | `insights` |
| `analysis/compare` | `flight` |
| `app` (`createApp`) | `accounts`, `ai`, `app`, `daypicks`, `email-auth`, `expenses`, `kundali` (indirectly reaches every `*/routes.js`, `email-auth.js`, `google.js`, `brand.js`) |
| `autopilot`, `risk-gate`, `market/events`, `market/scenarios`, `market/calibrate`, `market/sectors` | `autopilot` |
| `calendar-print` | `calendar-print` |
| `captcha` | `captcha`, `email-auth` |
| `clock` | `clock` |
| `config`, `crypto` | `accounts`, `ai`, `app`, `email-auth`, `expenses`, `kundali` (config); `app` (crypto) |
| `consensus`, `market/consensus` | `consensus` |
| `daypicks`, `market/daypicks`, `page-review` | `daypicks`; `page-review` also `home-brief` |
| `discipline-watch`, `trading/discipline` | `discipline`; `trading/discipline` also `greendays` |
| `docs`, `store` | `docs`; `docs` also used as the store by 19 files in all in this half |
| `dossier` | `dossier` |
| `email-auth` (via app), `passwords`, `mailer` | `email-auth` |
| `evidence`, `market/evidence`, `market/flow` | `evidence`; `market/flow` also `flow` |
| `expense-review`, `expenses` | `expense-review`, `expenses` |
| `expiry`, `market/expiry`, `market/nse-holidays` | `expiry`; `market/nse-holidays` also `autopilot`, `calendar-print`, `holidays-nse` |
| `flight`, `trading/exitcoach`, `trading/exitlevels` | `flight` |
| `trading/greendays` | `greendays` |
| `trading/journal`, `trading/risk`, `trading/xlsx`, `journal-capture` | `journal`; `trading/journal` also `analysis` |
| `trading/service` | `docs`, `greendays` |
| `heal`, `market/kite` (`Throttle` only), `market/ticker` (listener safety only) | `heal` |
| `holidays/nasdaq`, `holidays/service` | `holidays` |
| `holidays/nse`, `holidays/nse-service`, `market/next-session` | `holidays-nse` |
| `home-brief` | `home-brief` |
| `horizon`, `market/horizon`, `robot/history` | `horizon`; `market/horizon` and `horizon` also `ahead`, `evidence` |
| `market/indexlist` | `indexlist` |
| `market/indices`, `index-history` | `indices` |
| `market/intraday`, `market/longterm`, `market/analyze`, `market/verdict`, `market/indicators`, `market/replay` | `intraday`; `market/analyze`, `market/verdict` also `ai`; `market/replay` only `ai` |
| `market/intraplan` | `intraplan` |
| `market/edge`, `market/profile`, `market/service` (candles, behaviour, daily, instruments) | `edge`, `behaviour`, `candles` |
| `market/boost` | `boost` |
| `market/delivery` | `delivery` |
| `kundali` | `kundali` |
| `live` | `academy` (topic registration only) |

**Modules with no test file at all** (searching all test files, not just this half): see 7a. In short, 39 modules are never
`require`d by a test; about 30 of them are covered through a parent, and the entry point `index.js`, `env.js`, `db-check.js`
and the demo data (`market/demo.js`) have no test of their own.
