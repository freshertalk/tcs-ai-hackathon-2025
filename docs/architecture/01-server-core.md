# 01 — Server core platform

Reader 01, Phase 1 (second run, 3 Dec 2026). Scope: the core of `server/` — the entry point, `createApp`, record storage,
sign-in, sessions, the live channel, health and self-healing, the supervisor, backups, messaging and the market recorder.
All paths are under `d:\TCS_AI_Hackathon\tcs-ai-hackathon-2025\server\` unless written otherwise. Line numbers were read
from the files as they stand on 3 Dec 2026.

## 1. Purpose

This is the platform every other part of DrishtiAI stands on. `index.js` opens the record store (MongoDB or JSON files),
builds the Express application with `createApp` in `app.js`, starts the exchange-holiday and clock services, and installs
crash and shutdown handling. `app.js` is the wiring file: it builds about forty services (market, AI, trading, forecasters,
journal, social, learning and so on), mounts all their routes, starts their background timers, and owns the security layer
(headers, rate limits, CSRF rule, sessions, roles). Around it sit small platform modules: `docs.js` and `store.js` (records),
`crypto.js`, `passwords.js`, `google.js`, `email-auth.js` and `captcha.js` (sign-in), `accounts.js` (a person's own Zerodha
account), `prefs.js`, `live.js` (the push channel to open pages), `health.js`, `heal.js`, `lifecycle.js`, `memory.js` and
`supervisor.js` (staying up and catching up), `vault.js` and `restore.js` (backups), `notify.js`, `whatsapp.js` and `mailer.js`
(messages to the owner), `recorder.js` (a once-a-minute tape of the NIFTY 100) and a few helpers.
The server is one Node process: memory and the database never disagree because nothing else writes to them.

## 2. File inventory

Line counts are from `wc -l`. "Importers" were found with Grep over `server/` and `scripts/` for `require("./<name>")`.

| File | Lines | Role | Key exports | Imported / called by |
|---|---|---|---|---|
| `index.js` | 98 | Entry: loads `.env`, opens docs, `createApp`, listens, starts holiday/clock timers, shutdown | none (script) | run by `npm run server`, pm2 (`deploy/ecosystem.config.cjs`) |
| `app.js` | 2,760 | Builds and wires everything; security middleware; ~190 routes; supervisor duties; live watchers | `createApp`, `budget`, `logSafe`, `isLocalHost`, `SESSION_COOKIE` | `index.js`; server tests (`createApp` with injected fakes) |
| `docs.js` | 511 | Record store: `FileDocs`, `MongoDocs`, `openDocs`; lists of record names | `FileDocs`, `MongoDocs`, `openDocs`, `RECORDS`, `LOGS`, `COLLECTIONS`, `COLD` | `index.js`, `app.js`, `store.js`, `vault.js`, `restore.js` |
| `store.js` | 61 | The main record `db.json`: settings, admin list, users, audit, access requests | `Store` | `app.js` and services given `store` |
| `config.js` | 61 | `ADMIN_BASE="/vdesk"`, `isAdminPath`, owner address, regexes, `canonicalEmail` | constants | `index.js`, `app.js`, `email-auth.js` |
| `env.js` | 33 | Reads `server/.env` into `process.env` without overriding | `loadEnv` | `index.js` |
| `crypto.js` | 88 | Key file, AES-256-GCM, HMAC-signed tokens, constant-time compare | `loadKey`, `encrypt`, `decrypt`, `sign`, `verify`, `safeEqual`, `randomToken` | `app.js`, `captcha.js`, `email-auth.js` |
| `passwords.js` | 110 | scrypt password hashing and password policy | `hashPassword`, `verifyPassword`, `needsRehash`, `dummyHash`, `checkPassword` | `email-auth.js` |
| `google.js` | 47 | Google OAuth 2.0 code flow behind a two-method interface | default factory | `app.js` (`defaultGoogle`) |
| `email-auth.js` | 790 | Email sign-in (password, emailed code, link), sign-up requests, account security, owner mail settings | `mountEmailAuth`, `toggles`, `message`, `maskEmail` | `app.js` |
| `captcha.js` | 254 | Home-made picture CAPTCHA, proof of work, pass, flood guard | `Captcha`, constants | `email-auth.js` |
| `accounts.js` | 368 | A person's own Zerodha account: key, token, per-person `TradingService` | `Accounts`, `AccountError`, `AccountDocs` | `app.js` |
| `prefs.js` | 134 | Per-person look and arrangement preferences | `Prefs`, `DEFAULTS`, `OPTIONS` | `app.js` |
| `live.js` | 335 | SSE hub, route-to-topic map, record-save hook | `LiveHub`, `watchDocs`, `ROUTE_TOPICS`, `DOC_TOPICS` | `app.js` |
| `health.js` | 333 | Site health: about 30 independent checks | `buildHealth`, `ago` | `app.js` |
| `heal.js` | 57 | `deadline` and `guardedTick` helpers | `deadline`, `guardedTick` | `supervisor.js`, `flight.js`, `horizon.js`, `ahead.js`, `evidence.js`, `consensus.js`, `setup.js` |
| `supervisor.js` | 236 | Once-a-minute catch-up of "duties" that fell behind | `Supervisor` | `app.js` |
| `lifecycle.js` | 206 | Crash handlers, shutdown, stall watcher, pm2 facts | `installCrashHandlers`, `makeShutdown`, `watchStalls`, others | `index.js`, `health.js` |
| `memory.js` | 166 | Memory governor: shed caches, hold heavy jobs, planned restart | `MemoryGovernor` | `app.js`, `train-guard.js` (through `trainGuard.memory`) |
| `vault.js` | 723 | Dataset downloads, daily backup, backup files | `Vault` | `app.js`, `restore.js` |
| `restore.js` | 74 | Command-line restore (server stopped) | script | run by hand |
| `notify.js` | 135 | Telegram sender with per-kind switches | `Notifier`, `mountNotify` | `app.js` |
| `whatsapp.js` | 642 | WhatsApp Business bot: updates, commands, PIN-confirmed orders | `WhatsAppService`, `mountWhatsApp` | `app.js` |
| `mailer.js` | 129 | SMTP sender (nodemailer) | `Mailer`, `MailError` | `app.js`, `email-auth.js` |
| `clock.js` | 170 | Exchange clock from NTP servers | `ExchangeClock` | `app.js`, `index.js` |
| `previews.js` | 131 | Link-preview tags written into the private shell | `previewFor`, `previewTags`, `injectPreview` | `app.js` |
| `brand.js` | 11 | The product name | `BRAND` | `app.js`, `email-auth.js`, `whatsapp.js` |
| `train-guard.js` | 137 | Delay and loop-stop for automatic training | `TrainGuard` | `app.js` (passed to horizon, ahead, evidence, morning, daypicks) |
| `db-check.js` | 36 | Command-line MongoDB connection check | script | run by hand |
| `recorder.js` | 738 | Once-a-minute tape of NIFTY 100 stocks, futures, order book | `Recorder` | `app.js`, `vault.js` |

## 3. How each feature works today

Sections 3.1 to 3.3 cover the process, the boot order and every timer; 3.4 to 3.14 cover each module.

### 3.1 Process start (`index.js`)

1. `loadEnv()` reads `server/.env` (`KEY=VALUE`, optional quotes, `#` comments, an `export` prefix allowed) and never overrides a
   variable already set (`env.js:10-31`).
2. Crash handlers and the stall timer are installed first (`index.js:31-32`): an uncaught exception writes
   `data/last-crash.json`, flushes the database for at most 1.5 s and exits with code 1 so pm2 starts a clean process
   (`lifecycle.js:61-98`); an unhandled promise rejection is logged and counted, and only more than 20 in 60 s is fatal
   (`lifecycle.js:61,83-91`); a timer that fires 2 s or more late is logged as a blocked event loop (`lifecycle.js:182-197`).
3. `openDocs` picks MongoDB when `MONGO_URI` is set, otherwise files (`docs.js:504-509`). A failed MongoDB connection exits
   the process with code 1 (`index.js:38-43`).
4. `createApp({ docs })` builds everything (3.2) and returns `{ app, setupToken, holidays, nseHolidays, exchangeClock, recorder, ... }`.
5. The HTTP server listens on `PORT` (default 5000) and `HOST` (unset by default; production binds 127.0.0.1 per the comment at
   `index.js:21-23`). Only after listening does it start `holidays` (every 6 h), `nseHolidays` (unless `NSE_HOLIDAY_SYNC=off`) and
   `exchangeClock` (every 15 min) (`index.js:47-54`), then sends pm2 the "ready" message (`index.js:66`).
6. `SIGINT`, `SIGTERM` and a pm2 "shutdown" message run `makeShutdown` with closers `recorder.stop()` then `docs.close()`
   (`index.js:89-95`): new connections stop, idle ones close, all connections are cut after 3 s, the closers run, and after
   8 s the process leaves regardless (`lifecycle.js:137-174`, defaults `graceMs=3000`, `deadlineMs=8000`).

### 3.2 Boot order inside `createApp` (`app.js:223-2756`)

The order below is the order of construction in the file. Services that need others receive them by constructor argument or by a
property assigned later (a "late wire"); each `opts.*` argument lets a test replace a service, and most timers are skipped when
`opts.alertWatch === false` or under the test runner.

1. Options, `docs` (given, or `FileDocs`), `Store` over it (`app.js:224-231`).
2. `HolidayService` (NASDAQ/exchange holidays), `NseHolidayService` (NSE's own list; its `onChange` publishes live topic `holidays`)
   (`app.js:233-237`).
3. Two 32-byte keys: `settings.key` (encrypts stored secrets) and `session.key` (signs cookies and links), each from an
   environment value or created in `server/data/` on first run (`app.js:238-239`, `crypto.js:30-44`).
4. `MarketService` (Zerodha Kite, with the Nifty 500 screener index) (`app.js:243-259`); `GlobalFeed` for overseas indices
   (`app.js:263`).
5. `AiService`, and the AI credit guard switched on unless a test built its own AI (`app.js:267-281`).
6. `TradingService` for the owner's own Zerodha account (`app.js:285-295`); `Accounts` (people's own accounts) and `Prefs`
   (`app.js:300-313`). Read-only account door for the AI ensemble (`app.js:318-330`).
7. `DayAnalysis` (Trade Analysis; `analysis.start()` unless `opts.analysisAuto === false`) with a read-only `source` door
   (`app.js:335-398`); trading hooks `onJournalImport` and `onJournalMatch` (`app.js:400-407`).
8. Google credentials helpers, first-run `setupToken` (a random token printed on the console while Google is not set up),
   `identify`, `currentUser`, `audit`, `startSession`, `trustedOrigin`, `Mailer` (`app.js:415-529`).
9. The Express app: `x-powered-by` off; clock-stamp middleware; trust-proxy; baseline headers; rate limit; no-cache headers for
   the private area and the API; WhatsApp webhook routes (raw body, before the JSON parser); JSON body parsers; slow-request log;
   CSRF rule; the AI credit-guard wrapper; `LiveHub` and its middleware; `watchDocs`; role guards (`app.js:532-708`).
10. Public routes and Google sign-in (`app.js:714-807`), then `mountEmailAuth` (`app.js:811`), first-run setup, settings, holidays,
    clock, next-session, people (admins), per-person Zerodha accounts, preferences (`app.js:832-1131`).
11. `mountAi`, `mountAnalysis` (`app.js:1134-1135`); `Temple`, `Kundali`, `Expenses` (+`ExpenseReview`), `Loans` (+ `loans.start()`),
    `LoanIntake` (`app.js:1138-1152`).
12. `Notifier` and its routes; trading and Trade Analysis messages to Telegram; `AlertWatch` (start); `LiveBook` (start);
    `DisciplineWatch` (start); overseas market routes (`app.js:1155-1217`).
13. `SocialService` with two listeners, a server-sent stream and `SocialWatch` (`app.js:1223-1329`).
14. `FlightDeck` (start), `LearnWatch` (start), `OpenForecast` (start), `Autopilot` (start), AI-credit and Autopilot routes,
    flight routes and the Live-board SSE stream (`app.js:1334-1478`).
15. `ResearchAuto` (start), `PaperService` (start) and routes (`app.js:1481-1516`).
16. `JournalCapture` (start), `mountTrading` (`app.js:1520-1522`); `mountMarket` (`app.js:1525-1534`).
17. `WhatsAppService` (start) and `mountWhatsApp`; the notifier is told to copy alerts, risk and day-report messages to WhatsApp
    (`app.js:1537-1542`).
18. `IndexHistory` (start), `TopPicks` (start), `Scanner` (start only when `market.ticker` exists), `PaperRobot` (start with the ticker)
    (`app.js:1547-1643`).
19. `TrainGuard`, `Horizon`, `Ahead`, `Evidence`, `Consensus`, `DeliveryStore`, `TradeSetup`, `WatchBoard`, `DayPicks`, `Morning`
    (`app.js:1651-1813`).
20. `MemoryGovernor` with eight registered caches (`app.js:1816-1830`); dossier and consensus routes; `ExpiryCalendar`;
    `StockResearch`, `PageReview`; calendar routes; review routes (`app.js:1832-1976`).
21. `Recorder` (start with the ticker, not under test) and `Vault` and their routes (`app.js:1981-2096`).
22. `SetupLab` (start), set-up and knowledge routes; TradeAI readers and routes; `LearningService`; `AcademyService` (`app.js:2101-2235`).
23. `/api/live` liveness route; `Supervisor` with 16 duties (start, not under test); the automation roster; `/api/admin/automation`,
    `/api/admin/market/now`; live watchers (25 topics) and `live.start()`; `/api/admin/health`; `/api/admin/build`
    (`app.js:2240-2639`).
24. `/api` 404 catch-all (`app.js:2641`), static hosting of `build/` and the private shell, the JSON error handler
    (`app.js:2644-2720`), and the returned object (`app.js:2722-2755`).

Order matters in these places: the rate limiter, CSRF rule and credit-guard wrapper are registered before every route, so they
cover all of them. Routes registered before `express.json` are only the WhatsApp webhook pair. `emailAuth` is a `const` assigned at
`app.js:811` but read inside the `/api/auth/status` handler (`app.js:730-731`); that is safe because the handler runs after boot.

### 3.3 Background timers and schedulers started from `app.js`

"Hours" says whether the timer's own tick gates on market hours. "verified" = I read the gating code; "(inferred)" = I saw only the
period in the service file, the gating is that service's own logic (another reader's scope).

| Name | Started at | Period | Market hours only? |
|---|---|---|---|
| Live hub watchers tick | `live.start()` `app.js:2620`, `live.js:156-169` | 2.5 s (`WATCH_MS`) | No (always; compares 25 fingerprints) |
| Live hub heartbeat | same | 15 s (`BEAT_MS`) | No |
| Social stream ping | `app.js:1288` | 25 s | No (unref) |
| Live board stream push | `app.js:1467` | 15 s, only if a Live board is open | No |
| Exchange clock sync | `index.js:54`, `clock.js:23,159-162` | 15 min | No |
| NASDAQ/exchange holidays | `index.js:49`, `holidays/service.js:128` | 6 h | No |
| NSE holiday list | `index.js:52`, `holidays/nse-service.js:253-254` | looks once a minute, reads once a weekday after 3:30 PM; first read at start only if no copy | n/a |
| Trade Analysis tick | `analysis.start()` `app.js:398`, `analysis/service.js:624-626` | 60 s (saves the day at 3:45 PM per comment `app.js:332`) | tick decides (inferred) |
| Loans catch-up | `loans.start()` `app.js:1152`, `loans.js:505-517` | 1 h, plus once 5 s after start | No |
| Price alerts | `alertWatch.start()` `app.js:1169`, `alert-watch.js:14,39-43` | 15 s | Yes, Mon-Fri 9:15-15:30 IST, and only in Kite mode (`alert-watch.js:17-22,58`); holidays not checked (comment `alert-watch.js:16`) (verified) |
| Live book | `liveBook.start()` `app.js:1191`, `trading/livebook.js:26-30,160` | loop 2 s; base re-read 15 s in market hours, 60 s outside while a page is looking | partly (verified from constants) |
| Daily-goal watch | `disciplineWatch.start()` `app.js:1204`, `discipline-watch.js:16` (call passes `every: 5000`, `app.js:1203`) | 5 s | Yes, same `nseOpen` rule, needs a connected session and the goal enabled (`discipline-watch.js:47-55`) (verified) |
| Social watch | `socialWatch.start()` `app.js:1301`, `social-watch.js:14-15,31-37` | 30 s, first look at 5 s; news brief every 30 min | tick decides (inferred); never under the test runner (`app.js:1300-1301`) |
| Flight deck | `flight.start()` `app.js:1337`, `flight.js:887-890` | 2 s, guarded one-at-a-time, a stuck round is let go after 2 min | tick decides (inferred) |
| Level learner | `learn.start()` `app.js:1342`, `learn.js:261-263` | 60 s | after close (inferred) |
| Opening-price forecast | `openForecast.start()` `app.js:1347`, `open-forecast.js:522-524` | 60 s | from 8:30 AM, scored 9:16 (per `app.js:2496`) |
| Autopilot | `autopilot.start()` `app.js:1351`, `autopilot.js:613` | tick, period inside the file (not read) | (inferred) |
| Research auto | `researchAuto.start()` `app.js:1482`, `research-auto.js:95-103` | 60 s | runs 8:45 AM and 4:00 PM (per `app.js:2504`) |
| Paper trading | `paper.start()` `app.js:1486`, `paper/service.js:406` | 60 s | tick decides (inferred) |
| Journal capture | `journalCapture.start()` `app.js:1521`, `journal-capture.js:15,39-44` | 5 min, first look at 20 s | tick decides (inferred) |
| WhatsApp | `whatsapp.start()` `app.js:1540`, `whatsapp.js:590-596` | 60 s | weekdays only; morning note 9:20-9:35 (`mins` 560-575), closing note 15:35-16:00 (935-960), updates in 9:15-15:30 (555-930) (`whatsapp.js:49-52,598-623`) (verified) |
| Indices | `indices.start()` `app.js:1548`, `index-history.js:519-521` | 10 min | tick decides (inferred) |
| Top 10 picks | `picks.start()` `app.js:1578`, `picks.js:752-754` | 60 s | builds before open, every 5 min in session, after 15:45 (`picks.js:746-748`; `app.js:1575-1576`) |
| Live scanner | `scanner.start()` `app.js:1601`, `scanner.js:37,181` | 1 s loop (the comment at `app.js:1597` says two seconds) | needs `market.ticker`; reads the live stream |
| Paper robot | `robot.start()` `app.js:1642`, `robot/service.js:968-975` | 5 s | needs `market.ticker` |
| 15-minute forecaster | `horizon.start()` `app.js:1655`, `horizon.js:1517-1523` | 30 s, guarded, stuck 15 min let go | on each finished 5-minute bar; needs ticker |
| Early calls | `ahead.start()` `app.js:1683`, `ahead.js:797-803` | 30 s, same guard | needs ticker |
| Evidence desk | `evidence.start()` `app.js:1722`, `evidence.js:1213-1219` | 30 s, same guard | needs ticker |
| Consensus | `consensus.start()` `app.js:1729`, `consensus.js:545-547` | 30 s | needs ticker |
| Delivery data | `delivery.start()` `app.js:1735`, `market/delivery.js:26-27,312-314` | first read at 3 min, then every 2 h | No; never under test |
| Trade setup | `setup.start()` `app.js:1743`, `setup.js:386-388` | 30 s, first at 5 s | needs ticker |
| Stocks of the Day | `daypicks.start()` `app.js:1772`, `daypicks.js:880` | 15 s tick (the duty text says a scan every 3 min, `app.js:2385`) | needs ticker |
| Morning call | `morning.start()` `app.js:1801`, `morning.js:976-978` | 30 s | 8:30-9:45 window (per `app.js:1794-1796`) |
| Memory governor | `memory.start()` `app.js:1830`, `memory.js:28,151-157` | 15 s | No; not under test |
| Expiry calendar | `expiryCal.start()` `app.js:1893`, `expiry.js:238-240` | first read at 20 s, then every 10 min "is it due" look (reads morning and every 12 h per `app.js:2479`) | No; not under test |
| Market recorder | `recorder.start()` `app.js:1985`, `recorder.js:373-383` | 10 s tick, snapshot per minute slot | Yes: trading day and slot 9:15-15:30, with Kite connected (`recorder.js:352-354`) (verified) |
| Set-up lab | `setupLab.start()` `app.js:2103`, `setuplab.js:235` | 60 s | evening (per `app.js:2099`) |
| Vinaypedia updates | `learning.start()` `app.js:2161`, `learning/service.js:344-347` | at start, then every 6 h | No; not under test (needs `learningFetch`) |
| Academy resume | `app.js:2186-2189` | one 60 s timeout after boot, once | No |
| Supervisor | `supervisor.start()` `app.js:2442`, `supervisor.js:222-228` | 60 s, nothing in the first 5 min | duties flagged `quietOnly` run only outside 8:30-15:35 on a trading day (`supervisor.js:62-67`) |

Other timers with no `start()` in `app.js`: the lifecycle stall timer (1 s, `lifecycle.js:182-197`); the evidence desk and others have
internal timers inside `MarketService`, the Kite ticker and `AiService` (not read here: other readers' scope).

### 3.4 Records: `docs.js` and `store.js`

**What a "record" is.** Everything the server remembers goes through one small synchronous API (`docs.js:1-27`): `read(name, fallback)`,
`write(name, value)`, `append(name, entry)` and `tail(name, n)` for logs, `items/putItems/removeItems` for big lists kept one record
per item (each has an `id`), `coldPut/coldGet/coldList/coldRemove` for big records that are never held in memory, `dump(emit)` for
backups, `flush()` and `close()`. Two interchangeable stores implement it.

- **`FileDocs`** (default, and what tests use): a record is a file under `server/data/<name>` (JSON, or text for `*.md`)
  (`docs.js:48-85`). Writes go to `<file>.<pid>.tmp` with mode 0600 and are renamed over the target; on Windows a rename refused with
  `EPERM/EBUSY/EACCES` is retried up to 30 times with a growing wait (about 1.5 s) (`docs.js:81-98`). A file that fails to parse is
  copied to `<file>.corrupt-<time>` and the fallback is used (`docs.js:69-77`). Logs are `.jsonl` files (`docs.js:108-130`); lists
  are one file `collections/<name>.json` holding an object keyed by id (`docs.js:132-153`) — so every `putItems` call reads and
  rewrites the whole list file; cold records are files in `cold/<name>/<id>.json` (`docs.js:155-203`).
- **`MongoDocs`** (when `MONGO_URI` is set; database `MONGO_DB`, default `stock-trading`): at start it reads every record in the
  `docs` collection into a `Map`, every list in `COLLECTIONS` (25 names, `docs.js:37`) into memory, and the last 2,000 entries of each
  log in `LOGS` (only `trading/audit`) (`docs.js:293-308`). After that, reads are served from memory and every change is written
  through to the database (`docs.js:334-400`). Writes to one record are ordered by a per-name promise chain; a burst of saves of
  the same record collapses into one save of the newest value, retried up to twice on failure (`docs.js:338-382`). Lists are saved
  in bulk-write batches of 1,000 (`docs.js:409-427`). Cold records are not in memory: they sit in collection `cold_<name>`
  (`COLD = ["market_tape", "loan_docs"]`) and are read one at a time (`docs.js:436-465`). `flush()` waits for pending saves, gives up
  after 20 s and sets `lastError` (`docs.js:481-495`); `close()` flushes then closes the client. The client uses a 10 s selection
  and connect timeout and a 30 s socket timeout (`docs.js:286`).
- **The one-process constraint** is stated in the header (`docs.js:23-24`): memory and database agree only because exactly one
  server process writes. A second process (for example a second pm2 instance, or running `restore.js` while the server is up)
  would overwrite the other's records from stale memory. `restore.js:8-10` and `vault.js:12-13` say so and require a stopped server.
- **First start on MongoDB** imports only the 19 names in `RECORDS` (`docs.js:34`) and the `trading/audit` log from files
  (`docs.js:310-332`). Records created later than that list (`prefs/*`, `accounts/*`, `whatsapp/settings.json`, `notify/settings.json`,
  `automation/*`, `vault/settings.json`, `market/flow-model.json` and others) are not imported when a file deployment moves to
  MongoDB. They work in either mode afterwards because `MongoDocs.read/write` accept any name.
- **Never in a backup** (file store only): caches and working files matched by `NOT_RECORDS` (`docs.js:43`): `backups/`, `media/`,
  `cold/`, `collections/`, candles, screener files, delivery files, `health/`, `*.key`, `*.tmp`, `*.corrupt-*`, instrument lists,
  `holidays.json`, `last-crash.json`, `last-stop.json`.

**`Store` (`store.js`)** is the main record `db.json`: `settings` (Google client id and encrypted secret, analytics id, `signIn`
switches `{google, password, code}`, `publicUrl`, optional `smtp`), `admins` (`{email, addedBy, addedAt, role?}`), `users` (per
address: name, picture, `lastLogin`, `googleAt`, `passwordHash`, `sessionVer`, `fails`, `linkJti`, `code`), `audit` (capped at 300 by
`app.js:123,486`), `requests` (access requests, at most 50), `market` (watchlist, demo switch) and optionally `trading` (the owner's
trading switch and limits) (`store.js:8-52`). `update(fn)` edits `data` in place and rewrites the whole `db.json` through `docs.write`
(`store.js:55-58`). In file mode `db.json` is pretty-printed (`docs.js:85`).

### 3.5 Keys, encryption and secrets (`crypto.js`, `env.js`)

- Two 32-byte keys: `settings.key` encrypts stored secrets (Google client secret, SMTP password, Kite secrets, WhatsApp and Telegram
  tokens); `session.key` signs cookies and links. Each is taken from `SETTINGS_KEY` / `SESSION_SECRET` (64 hex characters or base64
  of at least 32 bytes; a shorter passphrase is stretched with scrypt and a fixed salt) or else read from, or created in,
  `server/data/settings.key` / `session.key` with mode 0600 (`crypto.js:30-44`, `app.js:238-239`). The keys are never in a backup
  (`vault.js:15-16`, `restore.js:14-15`), so after a restore on a new host every saved secret must be entered again.
- `encrypt` is AES-256-GCM with a fresh 12-byte IV, output `v1.<iv>.<tag>.<ciphertext>` (base64url) (`crypto.js:47-52`).
- `sign` writes `<base64url(JSON{...payload, exp})>.<HMAC-SHA256>`; `verify` recomputes the MAC, compares in constant time, and
  rejects an expired `exp` (`crypto.js:63-86`). `safeEqual` burns a comparison even when lengths differ (`crypto.js:13-22`).
- `env.js` parses `server/.env` itself (no dotenv) and never overrides a variable already in the environment.

### 3.6 Sign-in, sessions and roles

**Roles** (`app.js:5-11,447-455`): the owner (address `SUPERADMIN_EMAIL`, a hard-coded default address at `config.js:18-22`, matched on
every request and not stored in the admin list), superadmins (admins the owner promoted), admins (added by a superadmin). Nobody else
can sign in, whatever their Google account says. Two addresses that differ only by case, or for Gmail by dots, a `+tag` or
`googlemail.com`, are one person (`config.js:31-46`); `identify(email)` returns the address as it is listed.

**Session cookie** (`app.js:118-153,457-508`): `vpt_session`, `HttpOnly; SameSite=Lax; Path=/`, plus `Secure` when `req.protocol` is
`https` (which needs `TRUST_PROXY` behind nginx). The value is a signed payload `{email, name, picture, v, exp}`. With "keep me signed
in" the cookie lives 7 days (`Max-Age` 604,800 and `exp` the same); otherwise it has no `Max-Age` (gone when the browser closes) and
`exp` is 12 h. There is no sliding renewal. On every request `currentUser` verifies the MAC and expiry, looks the address up in the
live admin list (removing an admin takes effect at once), and requires `v` to equal that person's `sessionVer`; "sign out
everywhere", a password change or removal raise `sessionVer` (`app.js:457-472`, `email-auth.js:440,555,565,765`). A cookie name
`vpt_oauth` (10 minutes, path `/api/auth/google`) carries the Google `state` and `nonce`; `vpt_kite_acc` (10 minutes, path
`/api/admin/accounts/kite`) carries a person's Kite login `state`; `vdesk_build` (1 year, `HttpOnly`) records the build the browser has.

**Google** (`google.js`, `app.js:736-800`): `GET /api/auth/google/start` (30 per 15 min per address) sets the oauth cookie and redirects
to `accounts.google.com/o/oauth2/v2/auth` with scope `openid email profile` and `prompt=select_account`. The callback (30 per 15 min)
checks the cookie and `state` in constant time, exchanges the code, verifies the ID token's signature, issuer, expiry and audience through
`google-auth-library`, checks the `nonce` and `email_verified`, then `identify`; an unlisted address is audited as `signin_failed` and
redirected with `?error=unauthorized`. Credentials come from the database (secret encrypted) first, then `GOOGLE_CLIENT_ID` /
`GOOGLE_CLIENT_SECRET` (`app.js:416-432`). Until Google or mail is set up, a one-time `setupToken` (from `SETUP_TOKEN` or random) is
printed on the server console, and `POST /api/setup` (10 per 15 min) needs it (`app.js:440,832-853`; `index.js:57-63`).

**Email sign-in** (`email-auth.js`, 24 routes): three ways in for listed people only — password (scrypt), a 6-digit emailed code, or
a link to choose or reset a password. Every refusal of an unlisted address gets one message and nothing is sent or created; six refusals
from one visitor in 15 minutes shut that visitor out for 30 minutes and mail the owner (`email-auth.js:43-58,164-211`). Wrong tries are
counted per address and per visitor: five from one visitor lock that visitor out of that address for 15 minutes; the address as a whole
locks only after 30 wrong tries from everyone together in 15 minutes (`email-auth.js:48-55,114-156`). Mail is rate-limited per address
(one per 60 s, five per hour) (`email-auth.js:54-55,215-224`). Links are signed with a key derived from the session key, single use (the
SHA-256 of the link id is stored in the person's record and cleared on use), valid 1 hour, or 3 days for an invitation
(`email-auth.js:43-44,227-253,412-419`). A code is stored as an HMAC, valid 10 minutes, five tries (`email-auth.js:45-46,458-511`).
Passwords: scrypt N=32768, r=8, p=1, 64-byte output, a fresh 16-byte salt, NFKC-normalised; records made with weaker settings are
re-hashed at the next sign-in; an unknown address still pays for one dummy hash so timing does not reveal it (`passwords.js:14-53`,
`email-auth.js:329-345`). Policy: 10 to 128 characters; under 16 characters three of four character kinds; not in a list of common
passwords, not a repeated character or a straight run, and not containing the address's local part or any 4-letter part of the name
(`passwords.js:91-108`). Only the owner may change the mail server, the site address or the sign-in switches, and the settings refuse
to leave no working way in (`email-auth.js:588-626`).

**The security gate** (`captcha.js`, wired at `email-auth.js:258-300`): every email route except `token` and `password` first asks for a
15-minute "gate" pass tied to the visitor's address and good for 40 requests. A pass is earned by answering a picture and doing a proof
of work: `GET /api/auth/captcha` (20 per 10 min) returns an SVG drawn on the spot (five characters from a 31-letter alphabet without
look-alikes, or a small sum 30% of the time; each glyph drawn as stroked lines, nudged, rotated, skewed, warped by an SVG turbulence
filter, with seven noise curves and 46 dots), a signed token that holds the HMAC of the answer, a salt and the number of zero bits;
`POST /api/auth/gate` (30 per 10 min) checks the answer and that SHA-256(`salt:nonce`) starts with that many zero bits. Difficulty is
12 bits plus 2, 4 or 6 when more than 40, 150 or 500 challenges were issued in the last 60 s, plus up to 4 for a visitor who has been
refused, capped at 20 (`captcha.js:27-28,194-201`). A challenge is spent on its first answer. Over everything, 400 requests per 10 s
to `/api/auth/email`, `/api/auth/captcha` and `/api/auth/gate` together trigger `503 busy` (`captcha.js:29-30,246-251`;
`email-auth.js:264-269`).

**A person's own Zerodha account** (`accounts.js`, routes `app.js:1062-1126`): the owner switches it on per admin (not for superadmins,
`app.js:1019-1021,1075`); that person saves their own Kite API key and secret (letters and digits only; the secret encrypted with the
settings key), logs in through Zerodha's own page (state cookie, one-time `request_token` exchanged by `exchangeToken`), and gets a
private `TradingService` built from an `AccountDocs` view of the store (`accounts/<slug>/...`) and a stand-in market object that gives
their Kite session for the account and the site's data for prices (`accounts.js:287-351`). The account is taken from the session
and from nothing the page sends (`app.js:696-708`). The owner can switch it on or off and see "connected", never keys or positions
(`accounts.js:185-193`). Session length uses `tokenExpiry` from the market service (Zerodha tokens end each morning).

**Preferences** (`prefs.js`): one record per person (`prefs/<slug>.json`, slug = address letters plus an 8-hex SHA-1) holding theme,
accent, text size, density (compact by default since 24 Nov 2026), motion, a "hide amounts" switch, navigation order and hidden
workspaces, start view, desk options and which home blocks show. Everything is validated against fixed lists on the way in and on the
way out; two one-time migrations are keyed by a stored version (`DENSITY_V=2`, `NAV_V=3`) (`prefs.js:40-112`). The Desk workspace
cannot be hidden. Preferences change nothing about what a person may do.

### 3.7 Request pipeline and security middleware (order as registered)

1. `x-powered-by` off. A clock stamp for `/api/admin/clock` taken before anything else (`app.js:533-540`).
2. `TRUST_PROXY` (production sets `1`, `deploy/ecosystem.config.cjs:46`): `"true"` becomes 1, a number stays a number
   (`app.js:543-546`).
3. **Baseline headers on everything** (`app.js:549-560`): `X-Content-Type-Options: nosniff`, `Referrer-Policy:
   strict-origin-when-cross-origin`, `Permissions-Policy` denying geolocation, microphone, camera, payment and usb,
   `Cross-Origin-Opener-Policy: same-origin`, `X-DNS-Prefetch-Control: off`; `Strict-Transport-Security: max-age=31536000;
   includeSubDomains` only when the request is HTTPS.
4. **Flood control on `/api`** (`app.js:567-576`): a fixed-window counter per minute — signed-in people 3,000 per person
   (`RATE_USER_PER_MIN`), everyone else 90 per address (`RATE_ANON_PER_MIN`); the answer is `429` with `Retry-After`. Memory is bounded at
   20,000 windows (`app.js:201-214`). `opts.rateLimit === false` switches it off for tests. Separate per-route limiters (`limiter(max,
   windowMs)`, an in-memory sliding list per address, capped at 5,000 addresses, `app.js:173-194`) sit on sensitive routes.
5. **Private-area and API headers** (`app.js:579-593`) for `/vdesk...` and `/api/...`: `Cache-Control: no-store`, `Pragma: no-cache`,
   `Expires: 0`, `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet, noimageindex`, `X-Frame-Options: DENY`, and a **Content-Security-Policy
   of only `frame-ancestors 'none'; object-src 'none'; base-uri 'self'`**: there is no `script-src` or `default-src`, so it blocks framing, plugins
   and a foreign `<base>`, and nothing else. The public site (everything outside those paths) gets only the baseline headers and no CSP.
6. WhatsApp webhook pair, before any body parser (`app.js:599-616`), limited to 120 per minute per address, body limit 512 KB raw.
7. **Body limits** (`app.js:619-621`): JSON 96 KB for the loan "apply-all" review and a loan's `details`; 10 KB for every other JSON body;
   the TradeAI attachment route reads up to 8 MB raw (`app.js:2214`).
8. Slow-request log: anything over 3 s on `/api` except streams is logged with method and path, control characters stripped (`app.js:624-631`).
9. **CSRF rule** (`app.js:635-650`): every `POST/PUT/DELETE` under `/api` must carry `X-Requested-With: vpt`, and if the browser sent an
   `Origin`, its host must equal the request's `Host`. Otherwise `403 {error:"csrf"}`. (A request with no `Origin` and the header passes.)
   The front end's API wrapper sends that header (`src/admin/api.js:69`). Webhooks from Meta are exempt because they are registered earlier.
10. **AI credit guard wrapper** (`app.js:655-664`): each `/api` request runs inside `ai.guard.run(context, next)`. A signed-in,
    state-changing request counts as a person's click (`click: true`) unless it is the co-pilot's automatic reading (`/admin/ai/live/` with a
    reason other than `manual`); `POST /admin/market/evidence/:symbol/open` is its own kind (`opened: true`). GET requests are never clicks.
11. `LiveHub` middleware under `/api/admin` and the `watchDocs` hook (`app.js:668-672`).
12. Role guards `requireAdmin` (401 when not signed in), `requireSuper` (403 unless role superadmin), `requireOwner` (403 unless the owner),
    `requireTrader` (a superadmin gets the site's own `TradingService`; an admin gets their own account's, or 403 if the owner has not
    switched it on) (`app.js:674-708`).
13. Static files (when `build/index.html` exists): `/_headers`, `/_redirects` and `/admin.html` are 404 even URL-encoded; files under
    `static/` are `public, max-age=31536000, immutable`, others `public, max-age=3600`; the private shell is served only at `/vdesk...`
    with link-preview tags injected (`previews.js`); the first private page after a new build sends `Clear-Site-Data: "cache"` and sets
    the `vdesk_build` cookie (`app.js:2644-2707`). Error handler: 4xx messages are generic, 5xx are logged (`app.js:2716-2720`).

### 3.8 HTTP surface by path prefix

Counts are route registrations found by Grep/regex over each file and are approximate to one or two. "Guard" is `requireX` or "none".
The owner is a superadmin, so "Super" includes the owner; "Owner" is owner-only.

| Prefix | Routes | Guard | Handler |
|---|---|---|---|
| `/api/public-config`, `/api/auth/status`, `/api/auth/logout`, `/api/live` | 4 | none (logout needs the CSRF header) | `app.js:714,721,802,2240` |
| `/api/auth/google/start`, `/callback` | 2 | none, 30 per 15 min | `app.js:736,753` |
| `/api/setup` | 1 | one-time token, 10 per 15 min | `app.js:832` |
| `/api/auth/captcha`, `/gate`, `/email/*` | 10 public | gate pass + per-address limits | `email-auth.js:287-511` |
| `/api/auth/account`, `/password/change`, `/sessions/revoke` | 3 | Admin | `email-auth.js:514-569` |
| `/api/admin/settings/email*`, `/auth/audit`, `/requests*`, `/admins/:email/(link\|signout\|unlock)` | 11 | Super (mail server changes: owner only) | `email-auth.js:586-778` |
| `/api/whatsapp/webhook` | 2 | HMAC signature (POST) / verify token (GET) | `app.js:601-616` |
| `/api/admin/whatsapp*` | 4 | Super | `whatsapp.js:636-639` |
| `/api/admin/notify*` | 3 | Super | `notify.js:130-132` |
| `/api/admin/settings`, `/settings/google`, `/settings/analytics` | 3 | Admin (read) / Super | `app.js:867-891` |
| `/api/admin/admins*` | 4 | Super; role change Owner | `app.js:962-1037` |
| `/api/admin/accounts*` and `/accounts/kite/(login\|callback)` | 8 | Super (2), Admin (4), session cookie (2) | `app.js:1077-1126` |
| `/api/admin/prefs` | 3 | Admin | `app.js:1129-1131` |
| `/api/admin/stock/holidays*`, `/clock`, `/market/next-session` | 5 | Admin | `app.js:907-932` |
| `/api/admin/ai/*` (AI settings, models, live, research, strategy, brains, ensemble, skills …) | 42 | Admin / Super mixed | `ai/routes.js` (reader 06) |
| `/api/admin/ai/spend`, `/asks*`, `/shared` | 6 | Admin (reads) / Super | `app.js:1361-1377,1435` |
| `/api/admin/analysis/*` | 20 | Super | `analysis/routes.js` |
| `/api/admin/temple*` | 8 | Admin (play) / Super | `temple.js:312-344` |
| `/api/admin/kundali*`, `/expenses*`, `/loans*` (loans 12 + documents 14) | 8 + 6 + 26 | Super | their `mount*` |
| `/api/admin/social*` | 12 (+1 stream) | Admin reads / Super settings; stream max 60 clients | `app.js:1290-1328` |
| `/api/admin/autopilot*`, `/flight*`, `/learn*` | 7 / 9 / 2 | Admin reads, Super writes; flight all Super; flight stream max 30 | `app.js:1379-1478` |
| `/api/admin/paper*`, `/research/auto` | 6 + 2 | Admin (a play-money account) / Super | `app.js:1495-1516` |
| `/api/admin/trading/*` | about 69 | Trader / Super | `trading/routes.js` (reader 07) |
| `/api/admin/market/*` (Kite, quotes, charts, alerts, streams) | about 45 in `market/routes.js` + 40 in `app.js` | Admin / Super | `market/routes.js`, `app.js:1664-1894` |
| `/api/admin/robot*` | 14 | Super | `robot/routes.js` |
| `/api/admin/indices*`, `/picks*`, `/scanner*`, `/setups*`, `/daypicks*`, `/knowledge`, `/calendar/*`, `/review/*`, `/research/stock/*` | 5, 4, 4, 2, 3, 1, 2, 4, 2 | Admin reads; Super for AI/refresh/settings; Trader for positions review | `app.js:1558-1976` |
| `/api/admin/recorder*`, `/vault*` | 2 + 13 | Admin read of recorder status; vault all Super | `app.js:1986-2096` |
| `/api/admin/tradeai*` | 14 | Admin (chat); Super for activity and settings | `app.js:2204-2235` |
| `/api/admin/learning*`, `/academy*` | 7 + 23 | Admin / Super | `app.js:2172-2184`, `academy/routes.js` |
| `/api/admin/automation*`, `/market/now`, `/live`, `/live/status`, `/system/memory`, `/health`, `/build` | 2, 1, 2, 1, 1, 1 | Admin; `automation/run`, `live/status` and `system/memory` Super | `app.js:2526-2639` |
| everything else under `/api` | 404 JSON | none | `app.js:2641` |
| `GET *` | static site or private shell | none | `app.js:2691` |

### 3.9 The live channel (`live.js`)

One Server-Sent Events connection per browser, `GET /api/admin/live` (Admin, `app.js:2576`), at most 300 clients (`live.js:35,189`). It
carries only `{topic, at, via}` change events, never figures: the page re-reads through its normal, permission-checked API
(`live.js:1-9`). Each event has a number; the last 300 are kept so a reconnecting page that sends `Last-Event-ID` (or `?last=`) is sent
what it missed; if it missed more than the ring holds, or the server restarted (a new random `boot` id), it receives `resync` and re-reads
everything (`live.js:198-216`). A heartbeat comment goes out every 15 s (`live.js:159-167`).

**Who publishes** (four sources):

1. *Route middleware* (`live.js:224-234`): after any successful (status below 400) `POST/PUT/DELETE` under `/api/admin`, the topics
   for the longest-listed matching prefix in `ROUTE_TOPICS` (`live.js:38-83`, 44 prefixes) are published; no match gives `misc`.
2. *Watchers* (`live.js:128-154`, started `app.js:2620`): 25 cheap fingerprint functions compared every 2.5 s; a changed hash publishes its
   topic with `via:"watch"`. Topics: `market, trading, paper, research, alerts, robot, horizon, ahead, evidence, automation, data,
   accounts, open, expiry, autopilot, ai, social, learning, academy, daypicks, system, holidays, health, setup, morning`
   (`app.js:2578-2619,1793,1802`). The first look only sets the baseline.
3. *Every record save* (`watchDocs`, `live.js:287-333`): wraps `write`, `putItems`, `removeItems` and `append` of the shared store;
   the saved record's name is matched against `DOC_TOPICS` (`live.js:246-276`, 29 patterns) and the topic published after 400 ms of
   gathering (`via:"data"`). `coldPut` is not hooked, so the minute tape publishes nothing. Records not listed publish nothing.
4. *Direct*: `holidays` when NSE's list changes (`app.js:237`) and `ai-ask` when the AI credit guard has a new "allow once" request
   (`app.js:1365`).

Topics published but with no subscriber found in `src/` (Grep for `topics:`, `useTopics`, `onTopics`): `tradeai` and `misc`. Four other
long-lived SSE streams exist outside the hub: Social (`app.js:1290`), the flight deck's Live board (`app.js:1469`), the market price stream
(`market/routes.js:156`) and the trading stream (`trading/routes.js:386`).

### 3.10 Staying up: `lifecycle.js`, `heal.js`, `memory.js`, `train-guard.js`, `supervisor.js`, `health.js`

- **Crash handling and shutdown**: see 3.1. `watchStalls` logs when a 1 s timer is 2 s or more late and keeps a per-IST-day count and the
  worst delay (`lifecycle.js:182-197`). `recordStop` writes the signal, RSS and heap MB and uptime to `data/last-stop.json` so the next
  process can tell a pm2 memory restart from a deploy (`lifecycle.js:104-113`).
- **`heal.js`**: `deadline(job, ms)` races a job against a timer (the timer is unref'd and cleared); `guardedTick(name, run, {ms})` makes a
  tick one-at-a-time and abandons a run older than `ms` (default 4 min), counting abandonments (`heal.js:15-55`). Used by the flight deck,
  horizon, ahead, evidence, consensus and setup, and for each supervisor duty.
- **Memory governor** (`memory.js`): every 15 s it reads heap used against V8's heap limit and RSS against `MEMORY_LIMIT_MB` (default: pm2's own limit since 28 Dec 2026, else 1024;
  pm2's `max_memory_restart` is `2G`) and takes the larger share. At or above 72% ("tight") every registered cache is dropped (at most once
  every 2 minutes) and `pressure()` becomes true, which makes `TrainGuard.wait` refuse automatic training (`train-guard.js:78`). At or above
  88% ("critical") for two checks in a row: outside market hours it sends itself SIGTERM (a clean restart through the same path as a deploy);
  during the session it only keeps shedding (`memory.js:23-132`). The "session" it uses is a trading day between 9:00 and 15:45 IST
  (`app.js:1821-1825`). Eight caches are registered (`app.js:1828`).
- **Train guard** (`train-guard.js`): records in `automation/train-guard.json` when each automatic training began and ended. It says "wait"
  during the first 5 minutes after a start, while memory is tight, and after a run that began and never ended (the server died during it):
  30 minutes after the first such death, then 60, 120, 240 minutes and so on up to 24 hours (`train-guard.js:22-24,65-91`). A run the owner
  starts by hand (`"you asked"` or `"manual"`) is never refused. It exists because of the 502 loop of 21 Nov 2026 described at the top of the file.
- **Supervisor** (`supervisor.js`): every 60 s, after a 5-minute grace, it asks each of 16 duties whether it is behind (`due()` returns a reason
  or `""`) and runs the first that is, one at a time (`supervisor.js:125-148`). Duties flagged `quietOnly` run only when it is quiet: not a trading
  day, or before 8:30 or from 15:35 IST (`supervisor.js:62-67`). A duty that fails, or finishes still behind, waits `gap` before the next try, starting
  at its `every` (or 30 min) and doubling to at most 24 h (`supervisor.js:171-181`). A run in flight is marked in the record before it starts; if the
  process dies, the next process counts it as failed and doubles the gap (`supervisor.js:86-105`). Each run is limited to 30 minutes
  (`supervisor.js:163`). The 16 duties (`app.js:2266-2440`): history top-up (quiet only), forecaster training, forecaster evening learning (quiet),
  early-calls training and learning (quiet), evidence-desk training and learning (quiet), expiry calendar, opening-forecast scoring, set-up lab (quiet),
  level learner (quiet, every 6 h), Stocks of the Day training (every 6 h), Nifty 500 screener history (every 6 h), order-book learner (quiet),
  Vinaypedia updates (every 2 h), and the backup (quiet, every 2 h, deliberately last). Its record is `automation/supervisor.json` (60 events kept).
- **Health** (`health.js`): `GET /api/admin/health` (60 per minute) runs 28 independent checks, each in a try/catch so one failure cannot
  break the page, in groups Platform, Market data, AI, Automation brains, Trading, Messages and Mandir; each returns `ok`, `warn`, `error` or `off`; the
  overall status is the worst, with `off` counting as ok (`health.js:322-329`). The database check writes `health/probe.json` and reads it back on every
  call (`health.js:90-99`). The disk check uses `fs.statfsSync` (error under 0.2 GB free, warn under 1 GB).

### 3.11 Backups: `vault.js` and `restore.js`

- **Download pages** (`vault.js:531-678`, routes `app.js:2018-2096`): the recorded tape per session or all sessions as gzip CSV, the NIFTY 100
  5-minute history per stock or all, every list in `COLLECTIONS` as CSV or JSON, every non-private record as JSON or text, and the trading audit log
  as JSON lines. CSV cells starting with `=`, `+`, `-`, `@`, tab or return are prefixed with `'` so a spreadsheet does not run them (`vault.js:162-169`).
  Flattening goes at most 3 levels deep and 300 columns (`vault.js:172-197`).
- **Backups** (`vault.js:211-250,436-474`): one `drishtiai-backup-<IST date>-<hhmmss>.ndjson.gz` in `server/data/backups/`, written to `.tmp`
  then renamed, holding a `meta` line, every document, log entry, list item and cold record (`docs.dump`), and an `end` line with counts that the
  restore checks. Made by the supervisor's last duty whenever the newest is older than 20 hours (`vault.js:34,477-483`), or on a click
  (12 per hour). The newest 5 are kept (1 to 30 configurable) (`vault.js:33,361-379,424-433`).
- **Restore** is never from the browser: `node server/restore.js <file> --dry-run | --yes [--only=doc,item,cold,log]` with the server stopped
  (`restore.js`). It inspects the whole file first (an incomplete file changes nothing), then replaces documents, list items and cold records by name and
  restores a log only into an empty log (`vault.js:297-340`).

### 3.12 Messages to the owner: `notify.js`, `whatsapp.js`, `mailer.js`

- **Telegram** (`notify.js`): bot token (regex `digits:30-60 safe characters`) and chat id saved from the AI page's card, token encrypted. `send(text, kind)`
  first hands the text to `notifier.also` (which copies kinds `alerts`, `risk`, `dayReport` to WhatsApp, `app.js:1542`), then posts to
  `api.telegram.org/bot<token>/sendMessage` with a 10 s timeout, text cut to 3,900 characters. Three kinds can be switched off individually. Who calls it:
  price-alert watch, risk-guard lock, daily-goal reminders, Trade Analysis report, news alerts (at most one per stock per 30 min and 12 a day, only items
  under 2 hours old, only with "Alert me" on, `app.js:1246-1272`), the flight deck's exit coach, and the autopilot.
- **Email** (`mailer.js`): SMTP through nodemailer; settings from the database (password encrypted) or, only if the database has no host, from
  `SMTP_*` variables, never mixed field by field (`mailer.js:51-72`). TLS 1.2 minimum, 10 s connect and greeting timeouts, 20 s socket timeout
  (`mailer.js:80-93`). Errors shown to people are friendly sentences; the raw error goes to the log only.
- **WhatsApp** (`whatsapp.js`): see the next subsection.

#### 3.12.1 Can WhatsApp place an order? Yes, behind these checks

`whatsapp.js` can send a real order, an exit, an "exit all" and flip the site's trading switch ON, but only for the owner's own account and only after two
messages:

1. **The message must be the owner's.** The webhook POST is accepted only if `X-Hub-Signature-256` equals `sha256=` plus the HMAC-SHA256 of the raw body with the saved
   app secret, compared in constant time (`app.js:606-607`, `whatsapp.js:245-252`); otherwise `401`. Inside, only a message whose `from` equals the saved owner number is answered;
   others are ignored and logged (`whatsapp.js:263-266`). Each message id is handled once (the last 300 ids are remembered in memory, `whatsapp.js:261-262`).
2. **Trading from WhatsApp must have been allowed** on the `/vdesk` card: `allowTrading` can be switched on only if a PIN (4 to 8 digits) is set
   (`whatsapp.js:170-174,180-183`), and every trading command is refused with a plain message otherwise (`whatsapp.js:498`). After three wrong PINs trading is locked for 30 minutes
   (`whatsapp.js:499,552-556`).
3. **Parse and preview.** `BUY|SELL <qty> <SYMBOL> [@ price] [MIS|CNC]` becomes an NSE order (MARKET unless a price is given; product MIS by default) and is run through
   `trading.preview` (margin, charges and the desk's checks are shown, with failures and warnings) (`whatsapp.js:518-534`). `EXIT <SYMBOL>`, `EXIT ALL` and `TRADING ON` are parsed
   the same way (`whatsapp.js:502-517`). Nothing is sent yet: the reply states the action and a random 6-digit code, and a pending action is stored for 2 minutes
   (`whatsapp.js:35,537-539`).
4. **Confirm.** The owner must reply `YES <code> <PIN>` within 2 minutes; the code must match and the PIN is checked by comparing an scrypt hash (32 bytes, a random 12-byte salt)
   with `!==` (`whatsapp.js:542-557`). Only then does it call `trading.place({..., confirm: true, clientRef: <random>}, "whatsapp")`, `trading.exit(...)`,
   `trading.exitAll({confirm:"EXIT ALL", cancelOpen:true})` or `trading.setSwitch(true, "whatsapp")` (`whatsapp.js:563-582`).
5. **Then the trading service's own checks apply** (`trading/service.js`, read for this question only): the trading switch must be ON (`_requireOn`, `service.js:589-591,824`),
   `confirm` must be `true` (`service.js:825`), the order form is validated (`_form`), a duplicate guard on `clientRef` (`_once`), then `_guard` and `_limits` (quantity, value, risk guard) before
   the order is sent; the audit line carries `whatsapp` as the actor (`service.js:826-832`). The WhatsApp service is built with the owner's `trading` only (`app.js:1537`), never a person's own account.

Not guarded by PIN: `TRADING OFF` (turn the switch off) takes effect immediately on one message (`whatsapp.js:493-497`), which is the safe direction. `ALERT <sym> <price>` also acts at once (adds a price
alert, `whatsapp.js:300-305`). The free-form `ASK` command runs the AI inside `ai.guard.run({click:true})`, so a WhatsApp message from the owner counts as the click that permits AI spending (`whatsapp.js:271-272`).

Other WhatsApp behaviour: updates every `every` minutes (10 to 120, default 30) for open positions between 9:15 and 15:30 IST on weekdays (figures per position from quotes and the desk's verdict, plus the default AI
model's advice when available), a morning note 9:20-9:35 and a closing note 15:35-16:00 once a day (`whatsapp.js:598-623`). Meta only allows free-form messages within 24 hours of the owner's last inbound message; outside
it an approved template name is used, else the send fails with a recorded error (`whatsapp.js:190-205`).

### 3.13 Clock, link previews, brand

- **Exchange clock** (`clock.js`): asks `samay1.nic.in`, `samay2.nic.in`, `time.google.com`, `time.cloudflare.com`, `pool.ntp.org` over SNTP/UDP 123 (2.5 s timeout each), computes
  offset `((t1 − t0) + (t2 − t3)) / 2` and round trip `(t3 − t0) − (t2 − t1)`, drops answers with a round trip over 1 s, and uses the median offset of the rest; re-checked every 15 minutes; the last good offset
  is kept if all servers are silent, and with none ever the system clock is used and the status says `system` (`clock.js:20-23,98-143`). `GET /api/admin/clock` returns `t1` (stamped when the request
  arrived, before any other middleware) and `t2` so the page can do the same arithmetic (`app.js:537-540,911-915`). IST is treated as UTC+5:30 exactly.
- **Link previews** (`previews.js`): for `/vdesk` addresses the server writes title, description, canonical URL, Open Graph and Twitter-card tags into the private shell, between `<!--preview-->` markers,
  from a fixed table of 22 pages; the description names a page, never an account or price; the picture is `/img/og/<image>.png`. A chart address accepts a symbol only if it matches a strict pattern
  (`previews.js:51,64-69`).
- **Brand** (`brand.js`): `{name:"DrishtiAI", tagline, full}` used in messages.

### 3.14 The market recorder (`recorder.js`)

**Reads.** Every trading day from 9:15 to 15:30 IST with Kite connected, once per minute slot (`T.slotOf(now)`, in `market/tapeflow.js`; the 10-second timer takes one snapshot when the slot number changes, so a
reading can be up to 10 s into its minute, `recorder.js:353-360`), in chunks of 480 instrument keys: every NIFTY 100 stock plus the watchlist (at most 240 stocks, `MAX_STOCKS`), each stock's near-month future (price, volume, open interest, picked from the
contract list as the future with the earliest expiry on or after the date, `recorder.js:217-237`), and NIFTY 50, NIFTY BANK and INDIA VIX (`recorder.js:32,267-283`). `market._call(k => k.quotes(keys))` is used, so
it shares the Kite queue. The columns packed by `market/tapeflow.js` (reader 04) are kept per session as one cold record `market_tape/<date>` (about a megabyte), saved every 5 minutes and at the last slot
(`recorder.js:37,360`), plus a small index `market/tape-index.json`. A restart in the session reads the morning back (`recorder.js:243-247`). At most 500 sessions are kept (`recorder.js:38,322-330`).
A missed minute cannot be read later. On a failed request `stats.failed` rises and `lastError` is set.

**Learns** (`recorder.js:467-580`), once a session is over and the forecaster has the price history for it (`pendingDates`, `recorder.js:445-455`): for each unlearned recorded session with at least 60 minutes read,
`horizon.replay` gives the forecaster's own call and the outcome for each stock and 5-minute bar; the residual `y − p` at the horizons [1, 2, 3, 4, 6] bars is set against the order-book and open-interest features at that
bar's close (`T.featuresAt`). Before the session is learned, the weights as they stood are scored on it (`se0` = squared miss of the forecaster alone, `se1` = after the tilt), so the gain is out of sample;
then the session's rows are added to running sums that decay by 0.97 per session and the weights are refitted (`T.fitSums`). The readings are switched on only when at least 20,000 forecasts have been scored out of
sample and the 15-minute gain in squared miss is at least 0.2%; once on they stay on while the gain is not negative (`recorder.js:565-568`). A lesson record goes to `tape_learning` (400 kept) and a section in the
trading-skills file. The live forecaster asks `tiltFor(symbol, endMs)`, which returns the correction only when the model is on (`recorder.js:404-421`). The supervisor's "flow-learner" duty calls `recorder.learn`.

(The recorder asks no AI model and cannot place an order.)

## 4. Interfaces

### 4.1 HTTP routes

See table 3.8 for all prefixes with guards and counts. Response shapes are JSON `{...}` on success and `{error, message}` on failure. The ones defined in this scope:

- `GET /api/auth/status` → `{configured, needsSetup, user:{email,name,picture,role,owner,hasPassword,trader}|null, methods:{google,password,code}, captcha, emailReady}` (`app.js:721-734`). Public.
- `GET /api/public-config` → `{ga: measurementId|null}`; null on a local host or for a signed-in person (`app.js:714-719`).
- `GET /api/live` → `{ok:true, up:<seconds>, at}`; no sign-in, no database (`app.js:2240-2243`), asked by `deploy/watchdog.sh` every minute.
- `GET /api/admin/live` (SSE), `GET /api/admin/live/status` (Super; `{boot, seq, clients, watchers[], published, connected, replayed, resyncs}`).
- `GET /api/admin/health` → `{at, overall, counts, checks:[{id, group, name, status, detail, hint?}]}`.
- `GET /api/admin/automation` → supervisor status (`{at, quiet, lastSession, running, behind, duties[], events[]}`) plus `systems[]` (a roster of 26 automatic systems with state and detail, `app.js:2444-2525`);
  `POST /api/admin/automation/run` (Super, 20 per 10 min) runs one supervisor tick.
- `GET /api/admin/system/memory` (Super) → governor status.
- `GET /api/admin/vault`... (all Super): `status`, `settings`, `backup`, `backups/:file` (GET download, DELETE), `collection/:name`, `doc?name=`, `log?name=`, `tape.csv.gz`, `tape/:date`, `history.csv.gz`, `history/:symbol`.
- `GET /api/admin/recorder` (Admin) → recorder status; `POST /api/admin/recorder/learn` (Super).
- `GET/PUT/DELETE /api/admin/prefs` → `{prefs, stored, defaults, options}`.
- `GET /api/admin/build` → `{build: <mtime of build/admin.html>}` (the page reloads when it changes).
- `GET /api/admin/clock` → `{t1, t2, source, accuracyMs, offsetMs, syncedAt, zone}`.

### 4.2 Schedulers and timers

See table 3.3 (about 40 entries).

### 4.3 Collections and files read or written by this scope

- Records (docs): `db.json`; `accounts/secrets.json` (per person: Kite key, encrypted secret, encrypted day token, trading settings) and `accounts/<slug>/...` (their audit and journal); `prefs/<slug>.json`;
  `automation/supervisor.json`; `automation/train-guard.json`; `vault/settings.json`; `notify/settings.json`; `whatsapp/settings.json` (encrypted tokens, PIN hash and salt, pending confirmation, counters);
  `health/probe.json`; `market/tape-index.json`; `market/flow-model.json`; read-only here: `indices/candles-NIFTY.json` (`app.js:1563`).
- Lists: `tape_learning` (written); all 25 in `COLLECTIONS` are read by the vault for downloads and backups. Cold: `market_tape` (written by the recorder), `loan_docs`.
- Log: `trading/audit` (read for backups; `docs.js:35`).
- Files outside the record store: `server/data/settings.key`, `session.key` (0600); `last-crash.json`, `last-stop.json`; `backups/*.ndjson.gz` (0600); `.corrupt-*` copies; `build/admin.html` and `build/index.html` (read);
  `holidays.json` and other caches written by services.

### 4.4 Live topics

See 3.9: 25 watcher topics plus route and record-driven topics (`consensus, scanner, indices, expenses, kundali, loans, flight, tradeai, academy-me, prefs, misc, ai-ask`).

### 4.5 Environment variables read in this scope

`PORT` (default 5000), `HOST`, `MONGO_URI`, `MONGO_DB` (default `stock-trading`), `SETTINGS_KEY`, `SESSION_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SETUP_TOKEN`, `PUBLIC_ORIGIN`, `TRUST_PROXY`,
`RATE_ANON_PER_MIN` (90), `RATE_USER_PER_MIN` (3000), `SUPERADMIN_EMAIL` (a default owner address is hard-coded at `config.js:18-22`), `NSE_HOLIDAY_SYNC` (`off` stops automatic NSE list reads), `MEMORY_LIMIT_MB` (1024),
`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_FROM_NAME`, `NODE_TEST_CONTEXT` (set by `node --test`; disables several timers), and from pm2: `max_memory_restart`, `pm_id`, `restart_time`, `name`.

## 5. Calculations, indicators, signals, scores and predictions

This scope holds no trading indicator of its own. What it computes:

| Item | Formula and constants | Where |
|---|---|---|
| Proof-of-work difficulty | `bits = min(20, 12 + level + extra)`, level 0/2/4/6 when issued-in-last-60-s is under 40 / at least 40 / 150 / 500; `extra = min(4, refusals)` | `captcha.js:194-201`, `email-auth.js:276-279` |
| Rate budgets | per minute: 3,000 (person), 90 (address); fixed window | `app.js:567-568,201-214` |
| Wrong-password lock | 5 from one visitor lock it 15 min; 30 from all lock the address 15 min; window 15 min | `email-auth.js:47-55` |
| Unlisted-address shut-out | 6 refusals / 15 min → 30 min | `email-auth.js:57-59` |
| Session life | 7 days remembered; 12 h otherwise | `app.js:120-121` |
| Memory share | `max(heapUsed/heapLimit, rss/rssLimit)`; tight at 0.72, critical at 0.88 twice in a row | `memory.js:23-24,104-116` |
| Supervisor / train-guard pause | `gap = min(24 h, max(base, 2 × previous gap))`; train guard `min(24 h, 30 min × 2^(n−1))` | `supervisor.js:173,180`, `train-guard.js:65-67` |
| SNTP offset | `((t1 − t0) + (t2 − t3)) / 2`, round trip `(t3 − t0) − (t2 − t1)`, drop rtt over 1 s, median | `clock.js:79-80,124-128` |
| Order-book / open-interest tilt | residual `y_k − p_k` regressed on the flow features per horizon k ∈ {1,2,3,4,6 bars}; evidence decays 0.97 per session; used only if ≥ 20,000 out-of-sample forecasts and gain `(se0 − se1)/se0` at 15 min ≥ 0.002 | `recorder.js:36-43,495-580`; features in `market/tapeflow.js` (reader 04) |
| Backup age rule | a backup is due when the newest is older than 20 h | `vault.js:34,482` |
| News-alert limits | 30 min per stock, 12 per IST day, items under 2 h old | `app.js:1246-1263` |

**Determinism and time handling.** `Date.now()` is used throughout for scheduling; the exchange clock correction (`exchangeNow`) is used only by the pages and the next-session/calendar endpoints, not by the timers,
which run on the system clock (a VPS keeps it in step). `Math.random` is not used in this scope: the captcha, tokens and codes use `crypto.randomInt/randomBytes`. IST is computed as `ms + 5.5 h` read as UTC in
every file (no time-zone library); this is correct because India has no daylight saving. "Market hours" has four different definitions: 9:15 to 15:30 on a weekday with no holiday check (`alert-watch.js:17-22`,
`discipline-watch.js` via the same rule, `whatsapp.js:49-52`), a trading-day check plus slot test (recorder, `recorder.js:353`), 9:00 to 15:45 on a trading day (memory governor, `app.js:1821-1825`), and "quiet" outside
8:30 to 15:35 on a trading day (supervisor, `supervisor.js:62-67`). No pre-open (9:00-9:08) or closing-auction handling exists in this scope except that the morning-call window and the session table live in other files. Look-ahead:
the recorder's learner scores the weights as they stood before each session (`recorder.js:526-534`), so its reported gain is out of sample; the features for a bar use the tape at the bar's close (`row.t + 5 min`), the same
moment the forecast is made, so no future minute is used (inferred from `recorder.js:517`; `T.featuresAt` itself is in reader 04's scope).

## 6. External dependencies

- npm packages imported in this scope: `express` (app, routing, `express.json`, `express.raw`, static files), `nodemailer` (`mailer.js:10`), `google-auth-library` (`google.js:10`), `mongodb` (`docs.js:283`, `db-check.js:14`),
  `zlib`, `readline`, `events`, `dgram`, `dns`, `v8`, `crypto`, `fs`, `path` (Node built-ins). (`@anthropic-ai/sdk` and `ws` in `server/package.json` are used by other areas.)
- Third-party endpoints called from this scope: `accounts.google.com` (authorize) and Google's token and certificate endpoints through `google-auth-library`; `graph.facebook.com/v21.0/<phone-number-id>/messages` (WhatsApp send,
  `whatsapp.js:32,207`); `api.telegram.org` (`notify.js:92`); the owner's SMTP server; NTP/SNTP on UDP 123 to the five time servers above (`clock.js:20`); Zerodha Kite's login and token exchange through `market/kite.js`
  (called by `accounts.js:240-251`); the MongoDB server named by `MONGO_URI`.
- Environment variables: see 4.5.

## 7. Observations for later phases

Nothing here was acted on.

**(a) Dead or unused code**

1. *verified* — `ROUTE_TOPICS` has entries that match no route: `/api/admin/google`, `/api/admin/email`, `/api/admin/account` (`live.js:74-76`); the real routes are `/api/admin/settings/google`, `/api/admin/settings/email` and `/api/auth/account`. (The first two fall under
   `/api/admin/settings`, listed above them, so they are harmless but misleading.) Search: `grep -n "app\.\(put\|post\|get\)" app.js email-auth.js | grep -E "admin/(google|email|account)\b"` finds nothing.
2. *verified* — topics `tradeai` and `misc` have no subscriber in `src/` (Grep of `topics:`/`useTopics`/`onTopics`). `misc` is published for every state-changing `/api/admin` request that matches no prefix (for example `/api/admin/review`, `/api/admin/calendar`).
3. *verified* — `previews.js:85` still describes "the page name beside Vinay's portrait" in the picture alt text, and `PAGES.ai` (`previews.js:40`) says "Claude Sonnet 5.5 by default"; the private-area headers no longer show a portrait (per the project notes). Copy is stale, not code.
4. *verified* — `app.js:2064` calls `recorder._index()` (a private method) from a route; and `vault.js` imports `./robot/history` only for `unpack`.

**(b) Duplicated logic**

1. *verified* — about 17 near-identical route wrappers "try, `res.json(await fn(req))`, map an error class to a status": `accWrap` (`app.js:1064`), `gWrap` (1208), `sWrap` (1302), `aWrap` (1352), `oWrap` (1394), `fWrap` (1410), `paperWrap` (1487), `ixWrap` (1549), `pkWrap` (1579),
   `scWrap` (1602), `hWrap` (1656), `mWrap` (1803), `groupWrap` (1748), `dpWrap` (1773), `labWrap` (2104), `lWrap` (2162), `taWrap` (2196), and again inside each `mount*` file.
2. *verified* — four copies of "start a job, wait 120-150 ms to catch an immediate refusal, return the board": `startJob` (`app.js:1668`), `startAhead` (1684), `startEvidence` (1846), `dpStart` (1782).
3. *verified* — IST date helpers re-implemented in `app.js:334`, `supervisor.js:32-36`, `recorder.js:49-57`, `health.js:15`, `lifecycle.js:32`, `whatsapp.js:45-52`, and a weekday-only fallback in `supervisor.js:37` and `recorder.js:54`.
4. *verified* — the market-hours test exists three times with different edges (`alert-watch.js:17`, `whatsapp.js:49`, `app.js:1821`) plus the supervisor's own (`supervisor.js:62`).
5. *verified* — `slugOf(email)` is identical in `prefs.js:46` and `accounts.js:42`.
6. *verified* — SSE writing and client-set bookkeeping is written three times: Social (`app.js:1276-1297`), Live board (`app.js:1443-1478`) and the hub (`live.js`); plus the market and trading streams in other files.
7. *verified* — two rate limiters with different semantics side by side: `limiter` (sliding list, per route) and `budget` (fixed window, global) (`app.js:173-214`).

**(c) Redundant or overlapping calls and polling**

1. *verified* — `GET /api/admin/automation` and `GET /api/admin/market/now` both call `automationSystems()` and so read the state of about 26 services each time (`app.js:2526,2549`), and `buildHealth` reads many of the same objects again; the pages poll these on top of the live channel (`live.js:17-19` says pages keep slow polling as a safety net).
2. *verified* — `/api/admin/health` writes and reads a record on every request (`health.js:94-95`).
3. *suspected* — `watchDocs` makes every save of a hot record (for example `paper/*`, `scanner/*`) publish a topic every 400 ms, and the 25 watchers run every 2.5 s whether or not any page is connected (`live.js:156-169`): the watchers compute fingerprints for 25 services even with zero clients.
4. *verified* — the AI credit guard wraps every `/api` request (`app.js:655-664`), including cheap GETs, so each request allocates a guard context.

**(d) Correctness bugs and risks**

1. *verified* — Health check "Google sign-in" returns `status: "error"` with "nobody can sign in" whenever Google is not configured (`health.js:111`), even when email sign-in works, and the overall status becomes `error` (`health.js:322-327`): a false alarm for email-only deployments.
2. *verified* — WhatsApp sends its "Good morning" and "Market closed" notes on exchange holidays: `tick` checks only the weekday (`whatsapp.js:601-603`); `alert-watch.js:16` and `discipline-watch.js` use the same weekday-only rule. The recorder, picks and supervisor do use the trading-day calendar.
3. *verified* — The WhatsApp PIN is 4-8 digits (at most 10^8 values), hashed with scrypt at Node's default cost (`whatsapp.js:72,170-174`) and compared with `!==` (`whatsapp.js:552`), not in constant time. The guard against guessing is the 3-try lock over WhatsApp, which does not apply to an offline attack on a leaked record (see (f)1).
4. *verified* — The late-error swallowing in `startJob` and its three siblings: after the 120 ms window, a failed training is silent (`p.catch(() => {})`, `app.js:1672`); it shows only in the board's own job state.
5. *verified* — Rate limiting depends on `TRUST_PROXY`: without it, `req.ip` is nginx's address and all anonymous visitors share one 90-per-minute budget (and the email sign-in per-visitor limits, strike counts and gate pass all key on the same address). The health page warns (`health.js:106-110`); production sets it (`deploy/ecosystem.config.cjs:46`).
6. *verified* — `MongoDocs.load` reads every list in `COLLECTIONS` at start, but `putItems` on a name not in `COLLECTIONS` would keep items only in memory and the database but never reload them. No such name exists today (every `putItems` constant I traced is in the list); the constraint is a trap for new code (the project notes already say so).
7. *suspected* — `store.update` is synchronous and rewrites the whole `db.json` on every audit event and sign-in (`store.js:55-58`); in file mode that is a synchronous write (`docs.js:81-98`) on the event loop, with a retry loop that can block for up to 1.5 s on Windows (`Atomics.wait`). Rate limits bound how often an attacker can trigger it.
8. *verified* — The supervisor treats 8:30 to 15:35 as "not quiet" (`supervisor.js:62-67`) while the memory governor treats 9:00 to 15:45 as "in session" (`app.js:1821-1825`): the 15:35 to 15:45 window is quiet for the supervisor (heavy duties and the daily backup may start) but "in session" for the governor (no planned restart). Not a fault, but two clocks for one idea.
9. *verified* — The OAuth redirect URI and the Kite callback URL are built from `PUBLIC_ORIGIN` or else the request's `Host` header (`app.js:526-528,1073`). Behind nginx with `PUBLIC_ORIGIN` unset a forged `Host` could change the redirect URI sent to Google or Zerodha; both providers only accept pre-registered URIs, so impact is a failed login.

**(e) Performance risks**

1. *verified* — `MongoDocs.load` holds every document, every list in `COLLECTIONS` (including the year of 5-minute bars in `robot_history` and the call lists) and 2,000 audit entries in memory, cloned with `JSON.parse(JSON.stringify())` on read and write (`docs.js:46,293-308,334-336,353-360`). The 21 Nov 2026 memory incident is the recorded consequence (`train-guard.js:4-9`).
2. *verified* — `GET /api/admin/vault` builds the dataset list by calling `docs.dump(..., {light:true})` and `JSON.stringify(e.v).length` on every document, in memory mode every cached record, on each request (`vault.js:622-673`); limited to 60 per minute.
3. *verified* — `GET /api/admin/vault/collection/:name` without `format=csv` returns `JSON.stringify(items)` of the whole list in one string (`app.js:2039-2049`); for `robot_history` that is the full packed history.
4. *verified* — In file mode every `putItems` reads and rewrites the entire list file (`docs.js:141-146`); the journal and every call list grow without bound there (MongoDB mode writes per item).
5. *verified* — `health.js` and `automationSystems()` call `horizon.board()`, `ahead.board()`, `evidence.board()`, each of which builds large objects (`app.js:2456-2470`, `health.js:239-251`), on each request.
6. *suspected* — `currentUser` is called up to three times per request (rate limiter, credit-guard wrapper for writes, role guard); each does an HMAC and a linear scan of the admin list with `canonicalEmail` per entry (`app.js:451,457-472`). Cheap while the admin list is short.

**(f) Security concerns**

1. *verified* — Backups and downloads are open to every superadmin, not only the owner, although `vault.js:17` says "Owner only, every route": all `/api/admin/vault*` routes use `requireSuper` (`app.js:2018-2096`). A backup holds password hashes, the encrypted secrets, access requests and the audit trail (`db.json`) and `accounts/secrets.json`; the one-by-one
   `doc?name=` route hides only names matching `db.json`, `*.key`, "secret" or `accounts/` (`vault.js:158`), so `whatsapp/settings.json` (encrypted tokens, PIN hash and salt), `notify/settings.json` and other records are served. Combined with (d)3, a superadmin or a stolen superadmin session could recover the WhatsApp PIN offline. A superadmin is "full access" by design (`app.js:5-11`), so this widens only what the owner's comment promises.
2. *verified* — The Content-Security-Policy is `frame-ancestors 'none'; object-src 'none'; base-uri 'self'` only (`app.js:589`); no `script-src`, so an XSS bug in the single-page app would not be contained. The public site has no CSP at all.
3. *verified* — The owner's address is a hard-coded default at `config.js:18-22` and appears in the repository; the refusal message (`email-auth.js:60`) contains the owner's full name and is shown to anyone who types an unlisted address. `POST /api/auth/email/check` also tells an outsider whether an address is listed (by design, `email-auth.js:13-17`, chosen by the owner over hiding the list).
4. *verified* — Any admin (not only a superadmin) can spend AI credit through routes that accept a `provider` and `model` from the body: `POST /api/admin/research/stock/:symbol/ai` and `POST /api/admin/review/:page/ai` (`app.js:1967,1969,1971`; 20 per hour each) and `POST /api/admin/tradeai/ask` (30 per 10 minutes, model choice limited to superadmins at `app.js:2210`). The credit guard treats any signed-in click as permitted (`app.js:655-664`).
5. *verified* — Non-superadmin admins receive the names of live topics such as `loans`, `expenses`, `kundali` when a superadmin saves those records (`/api/admin/live` is `requireAdmin`, `app.js:2576`; topics in `live.js:77-78`,`DOC_TOPICS`): timing metadata only, no figures.
6. *verified* — `GET /api/admin/live`, the social stream and the others hold connections open with no per-user cap (300, 60, 30 global caps only), so one signed-in person with many tabs can take all 30 Live-board slots (`app.js:1470`).
7. *verified* — `Secure` on cookies and HSTS depend on `req.protocol`, which is correct only with `TRUST_PROXY` set (`app.js:529,558`).
8. *verified* — WhatsApp `TRADING ON` can switch the site's real-money trading switch ON from a phone message with a code and PIN (`whatsapp.js:502-505,563-565`); an attacker would need the owner's WhatsApp number (for example by SIM swap) and the PIN. Orders then still pass limits and the risk guard (see 3.12.1).
9. *suspected* — The webhook signature check is solid, but replay protection is only a 300-message in-memory list (`whatsapp.js:261-262`); a captured signed body replayed after a restart would be processed again (it would still need a live pending confirmation with the right code and PIN).

**(g) AI controls, model pickers and settings screens in this scope**

- AI credit guard wiring: `ai.guard.enforce` on unless a test supplies its own AI (`app.js:281`); `PUT /api/admin/ai/spend` (Super) lifts it (`app.js:1362`); the "allow once / not now" popup routes `GET /api/admin/ai/asks`, `POST .../:key/allow`, `.../dismiss` (`app.js:1366-1377`); `GET /api/admin/ai/spend` shows what the AI used and what was held back (`app.js:1361`). The automatic-research `withAi` switch is refused while the guard is on (`app.js:1512-1514`).
- A model picker exists on: TradeAI `POST /tradeai/ask` (`model`, `effort`, superadmin only, `app.js:2210`), stock research and page review AI buttons (`provider`, `model` from any admin, `app.js:1967-1971`), and the WhatsApp `ASK` command (default model). Evidence desk's AI mode `PUT /market/evidence/ai` (Super, `app.js:1876`).
- Settings screens whose server side lives here: Google sign-in and analytics (`/settings/google`, `/settings/analytics`), Email and sign-in (owner-only changes), People (admins, superadmin promotion), Zerodha accounts (per person and owner switches), Customize (prefs), Telegram (`notify`), WhatsApp, Data and backups (vault settings: automatic backup on/off, number kept), Automation (supervisor run-now), Autopilot, flight, picks, scanner and indices settings (routes in `app.js`, services elsewhere).

**(h) Features of doubtful value to a trader**

1. *suspected* — The elaborate home-made picture CAPTCHA with a stroke font and SVG warp (`captcha.js`, 254 lines) protects a login that only a handful of listed people can use and that is already limited by rate limits, lockouts and an allow-list; most of its weight is cost, not protection. A listed person pays a proof of work and a picture on every email sign-in.
2. *suspected* — The memory governor, train guard, supervisor back-off and heal helpers (about 600 lines) exist to survive an in-process training load that exceeded 1 GB; moving the heavy training into a separate worker process would remove the cause (inferred from `train-guard.js:4-9`).
3. *suspected* — Link-preview tags for 22 private pages (`previews.js`) matter only for sharing private addresses over chat apps; the project notes say these addresses are meant to stay private.
4. *verified* — The `automationSystems()` roster repeats, in prose strings, schedules that each service also states in its own file (`app.js:2455-2523`); the text can drift from the code (for example the scanner is said to read "every two seconds" at `app.js:1597` and `2503`, but the loop is 1 s, `scanner.js:37`).
