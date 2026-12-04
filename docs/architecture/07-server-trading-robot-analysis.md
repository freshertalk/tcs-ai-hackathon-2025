# 07 — Server: trading, paper robot and trade analysis

Reader 07. Scope: `server/trading/` (16 files), `server/robot/` (8 files), `server/analysis/` (8 files).
Every file in scope was read in full. All paths are relative to the repository root.

## 1. Purpose

This area is the money side of DrishtiAI: the one door to the Zerodha account, the safety rules in front of it, the trade journal that turns raw fills into profit-and-loss figures, and two learning layers that watch the owner's trading.
`server/trading/` reads funds, positions, holdings, orders and trades from Zerodha, sends orders only on a signed-in person's request (behind a trading switch, limits, a risk guard and a daily goal), keeps the live book (positions re-priced on every price tick), and holds the journal (round trips, charges, returns, periods, retrospective), the exit coach and the exit-level checks.
`server/robot/` is a paper trader with play money that takes the scanner's calls, is compared with the owner's real day, corrects its own rules, and studies a year of NIFTY 100 five-minute bars to learn which price levels work. `server/analysis/` is Trade Analysis: the daily report, the Execution Lab that replays each closed trade on one-minute bars to measure how well it was exited, snapshots, outcomes, a register of repeated mistakes and the Retrospective.
Nothing in these folders places an order by itself; the paper robot, the coach and the AI are advisory.

## 2. File inventory

Importer column: found with Grep for `require("…/<folder>/<file>")` across `server/` (non-test files first; tests listed when they are the only importer).

### `server/trading/`

| File | Lines | Role | Key exports | Imported by |
|---|---|---|---|---|
| `service.js` | 960 | `TradingService`: account reads, switch, limits, risk and goal wiring, preview, place/modify/cancel/exit/exit-all/sell-holding, audit, journal helpers | `TradingService`, `TradingError`, `LIVE`, `TAG` | `app.js:115`, `accounts.js:25` |
| `routes.js` | 410 | all `/api/admin/trading/*` routes | `mountTrading` | `app.js:116` |
| `broker.js` | 267 | the only Kite order and portfolio client | `KiteBroker`, `shape*` | `trading/service.js:26` (tests: `otherbook.test.js`) |
| `risk.js` | 89 | risk guard rules, standing, refusal | `RISK_DEFAULTS`, `cleanConfig`, `loosens`, `standing`, `refusal`, `istDay` | `trading/service.js:27` (test: `journal.test.js`) |
| `discipline.js` | 240 | daily goal, protection, reminders | `DISCIPLINE_DEFAULTS`, `cleanDiscipline`, `baseOf`, `assess`, `istDay` | `trading/service.js:28` (tests) |
| `greendays.js` | 139 | green-day history and "what if" | `greenDays`, `pathOf`, `kindOf` | `trading/service.js:29` (test) |
| `livebook.js` | 360 | positions re-priced on ticks, pushed over SSE | `LiveBook`, `reprice`, `totals`, `keyOf`, `openUnrealised` | `app.js:70`, `accounts.js:28` |
| `journal.js` | 1773 | fills, round trips, charges, periods, returns, stats, store | `TradeJournal`, `roundTrips`, `charges`, `chargeParts`, `stats`, `summarize`, `periodRange`, `fyOf`, `excursion`, parsers | `trading/service.js:30`, `app.js:114`, `setuplab.js:22`, `robot/engine.js:20` |
| `returns.js` | 192 | returns on principal, risk ratios | `compute`, `periodPct`, `ledger`, `principalOn`, `overdrawn` | `journal.js:27` |
| `retro.js` | 401 | journal's deeper figures, health score, retrospective | `deeper`, `health`, `retrospective` | `journal.js:26` |
| `otherbook.js` | 243 | other credits/debits, Console ledger and P&L statement readers | `fromLedgerRows`, `fromPnlSheets`, `classify`, `counted`, `totals` | `journal.js:28` |
| `uploads.js` | 154 | chunked tradebook upload and kept files | `JournalFiles`, `UploadError` | `trading/routes.js:17` |
| `xlsx.js` | 3 | re-export of `server/xlsx-reader.js` | `readXlsx` | `journal.js:25` |
| `exitcoach.js` | 389 | HOLD/TIGHTEN/BOOK PART/EXIT NOW and its replay | `coach`, `replay`, `newMemory`, `rsi`, `vwapOf`, `squareOffOf` | `analysis/lab.js:25`, `flight.js:35` |
| `exitlevels.js` | 455 | level map, check of AI levels, tracking, settling | `levelMap`, `verify`, `track`, `settle`, `record`, `touchOdds` | `flight.js:36`, `desk-readers.js:21`, `trading/levellearn.js:29` |
| `levellearn.js` | 339 | measures how price levels held, nightly | `studyDay`, `summarize`, `holdOf`, `table`, `lessons` | `learn.js:23` |

### `server/robot/`

| File | Lines | Role | Key exports | Imported by |
|---|---|---|---|---|
| `service.js` | 986 | `PaperRobot`: session loop, records, after-close duties, learning, views | `PaperRobot`, `RobotError` | `app.js:73`, `robot/routes.js:6` |
| `engine.js` | 345 | rulebook, gate, sizing, position management, outcome | `DEFAULTS`, `BOUNDS`, `gate`, `openPosition`, `step`, `finish`, `costOf`, `squareOf` | `robot/service.js:37` |
| `levels.js` | 390 | Level Book study, book, suggestions, skill | `studySession`, `buildBook`, `suggestFor`, `skillSeries`, `graduation` | `robot/service.js:39` |
| `predict.js` | 350 | day-trading predictor | `buildSamples`, `train`, `predict`, `rank`, `points` | `robot/service.js:42` |
| `history.js` | 247 | one-year 5-minute history store | `HistoryStore`, `pack`, `unpack`, `merge`, `sessions`, `msOf` | `robot/service.js:43`, `daypicks.js:20`, `horizon.js:26`, `morning.js:25`, `vault.js:24` |
| `improve.js` | 258 | mistakes register, corrections, their check | `register`, `propose`, `evaluate`, `applyChanges`, `progress` | `robot/service.js:40` |
| `compare.js` | 170 | robot day versus trader's day | `compareDay`, `compareRange`, `ANSWER` | `robot/service.js:41` |
| `routes.js` | 46 | `/api/admin/robot/*` | `mountRobot` | `app.js:74` |

### `server/analysis/`

| File | Lines | Role | Key exports | Imported by |
|---|---|---|---|---|
| `service.js` | 772 | `DayAnalysis`: daily capture, lab, snapshots, learnings, retrospective AI | `DayAnalysis`, `AnalysisError`, `retroFigures` | `app.js:51` |
| `routes.js` | 55 | `/api/admin/analysis/*` | `mountAnalysis` | `app.js:52` |
| `day.js` | 486 | day report, practices, analytics | `buildDay`, `analytics`, `practices` | `analysis/service.js:20` |
| `lab.js` | 378 | Execution Lab replay and period sum | `labDay`, `labRange`, `simulate`, `readTrade`, `FLAGS`, `RULES` | `analysis/service.js:21`, `analysis/compare.js:20`, `analysis/snapshot.js:24`, `robot/compare.js:17` |
| `snapshot.js` | 428 | outcome classes, day curve, snapshot, learnings register | `classify`, `buildSnapshot`, `outcomeRows`, `learnings`, `OUTCOMES`, `PATTERNS` | `analysis/service.js:23`, `analysis/retro-days.js:19`, `robot/engine.js:19` |
| `compare.js` | 205 | today against own history | `compareDay`, `ACTION` | `analysis/service.js:22`, `analysis/snapshot.js:25` |
| `retro-days.js` | 350 | Retrospective days, repeats, stock history, record by symbol, day types | `retroDays`, `repeatsOf`, `eventsByDate`, `stockHistory`, `recordsBySymbol`, `dayTypeStats` | `app.js:54`, `analysis/service.js:25` |
| `insights.js` | 118 | behaviour figures, keep/avoid groups (new, 3 Dec 2026) | `insights` | `analysis/service.js:26` |

Total 11,998 lines read in full (every file above).

### 2.1 Flow at a glance (for orientation)

One order: browser → `POST /api/admin/trading/orders` → `requireTrader` → 60/min limiter → `TradingService.place` → switch → confirm → `_form` → `_once` (duplicate guard) → risk guard → limits → `KiteBroker.place` → audit line → reply. A fill reaches the journal when the account is next read or the capture timer runs; the live book re-prices the position on every tick and pushes the day's P&L to the open pages; the daily goal judges that P&L and raises reminders; the Day book captures the day at 15:45 and replays each trade on 1-minute bars; the paper robot compares its own day after 15:50.

## 3. How each feature works today

### 3.1 Order placement, modification and cancellation (`server/trading/service.js`, `server/trading/broker.js`)

**The only door to Zerodha.** `KiteBroker` in `server/trading/broker.js:180-265` is the only class in scope that sends
`POST /orders/:variety` (`place`, `broker.js:251-254`), `PUT /orders/:variety/:order_id` (`modify`, `broker.js:256-259`) and
`DELETE /orders/:variety/:order_id` (`cancel`, `broker.js:261-264`). Every request goes through one `Throttle` queue with a
110 ms gap (`broker.js:181-187`), carries the header `Authorization: token <apiKey>:<accessToken>` and has a 15-second
timeout (`broker.js:192-201`). A reply that is not HTTP-ok or whose body `status` is not `"success"` throws `KiteError`
(`broker.js:24-35`).

**Every path that can reach those three calls** (all in `TradingService`, `server/trading/service.js`):

| Method | Line | Kite call | Reached from route |
|---|---|---|---|
| `place` | `service.js:823-833` | `place` | `POST /api/admin/trading/orders` (`routes.js:65`) |
| `modify` | `service.js:835-868` | `modify` | `PUT /api/admin/trading/orders/:variety/:id` (`routes.js:66`) |
| `cancel` | `service.js:870-875` | `cancel` | `DELETE /api/admin/trading/orders/:variety/:id` (`routes.js:67`) |
| `exit` | `service.js:878-895` | `place` (opposite side) | `POST /api/admin/trading/exit` (`routes.js:68`) |
| `exitAll` | `service.js:898-926` | `cancel` for each pending order (optional), then `place` MARKET for each open position | `POST /api/admin/trading/exit-all` (`routes.js:69`) |
| `sellHolding` | `service.js:929-948` | `place` CNC SELL | `POST /api/admin/trading/sell-holding` (`routes.js:70`) |

No timer, scheduler, AI module, robot or analysis file in scope calls any of these six methods. In scope, the only callers
are the six HTTP routes above (Grep for `\.place\(|\.modify\(|\.cancel\(|\.exit\(|exitAll\(|sellHolding\(` across `server/`
is recorded in section 7(f)). **So within this scope nothing can place, change or cancel a real order without an HTTP
request from a signed-in person**; whether that request needs a human click depends on the page (another reader) — the
server asks for `confirm: true` but cannot tell a click from a script.

**The switch.** `store.data.trading.enabled`, created `false` on first run (`service.js:78`, defaults `maxQty 5000`,
`maxValue 500000`, `protection -1` at `service.js:45`). `_requireOn()` throws `TradingError("…switched OFF…", "trading_off", 423)`
while it is off (`service.js:589-591`) and is the first statement of all six write methods (`service.js:824, 836, 871, 879, 899, 930`).
`setSwitch(on, by)` stores `enabled`, `changedAt`, `changedBy`, writes an audit line and logs to the console
(`service.js:326-334`). The route is `PUT /api/admin/trading/switch` guarded by `requireTrader` (`routes.js:56`): the
comment in `service.js:8-9` says "only the superadmin can turn it on", but the route guard is `requireTrader`, which also
admits a person who has their own Zerodha account (`routes.js:5-10`) — each such person has their own `TradingService`
(`req.trading`) and so their own switch (inferred from `routes.js:28-29`; the per-person service is built outside this scope).

**Checks before `place` sends an order**, in the order they run (`service.js:823-833`):

1. Switch on (`service.js:824`).
2. `input.confirm === true`, else code `unconfirmed` (`service.js:825`).
3. `_form(input)` (`service.js:594-635`): exchange is one of NSE, BSE, NFO, BFO, MCX, CDS, BCD (`service.js:32, 604`); symbol
   matches `/^[A-Z0-9][A-Z0-9&_.-]{0,39}$/` (`service.js:39, 605`); side BUY or SELL; type MARKET, LIMIT, SL or SL-M; product
   CNC, MIS or NRML; CNC only on NSE/BSE and NRML never on NSE/BSE (`service.js:609-610`); validity DAY or IOC; quantity a
   whole number from 1 to 1,000,000 (`service.js:612`); LIMIT and SL need price > 0, SL and SL-M need trigger > 0, both rounded
   to 2 decimals (`service.js:614-621`); for SL a BUY trigger must be ≤ the limit price and a SELL trigger ≥ it
   (`service.js:622-626`); MARKET and SL-M always carry `market_protection`, either `-1` (Zerodha's automatic limit) or a
   percentage in (0, 100] (`service.js:627-631`); variety `regular` or `amo` (`service.js:632-633`). Every order is tagged
   `vptdesk` (`service.js:43, 613`).
4. Idempotency, `_once(clientRef, fn)` (`service.js:665-679`): `clientRef` must match `/^[A-Za-z0-9_-]{8,64}$/`
   (`service.js:41`); the promise of the first call is kept in an in-memory `Map` for 2 minutes (`REF_MS`, `service.js:44`);
   a repeat within that time gets the first answer plus `repeated: true`; a call that throws is removed so it can be
   corrected and re-sent (`service.js:675-677`). This is the duplicate-click protection.
5. Risk guard `_guard(order)` (`service.js:317-324`), see 3.3.
6. Per-order limits `_limits(order, refPrice)` (`service.js:653-662`): quantity above `maxQty`, or `quantity × (price or
   refPrice)` above `maxValue`, is refused with `over_limit` 422 unless `_reduces(order)` says the order only reduces an
   existing position or holding (`service.js:638-651`).
7. `_send` (`service.js:681-697`) calls the broker, writes the audit line (success or failure), logs
   `[trading] place by <email>: SIDE QTY SYMBOL → orderId`, turns an expired Kite token into `not_connected` 409 (and
   forgets the session) and any other Kite refusal into `kite_refused` 422.

There is **no role check inside the service** (the route guard does it), **no market-hours check** on `place` (an order sent
when the market is closed is left to Zerodha; `amo` is accepted), **no tick-size check** (prices are only rounded to 2
decimals, `service.js:616, 620`), and **no check against the last traded price or circuit limits** on the way out — those
exist only as non-blocking "nudges" in the preview (below).

**`modify`** (`service.js:835-868`): switch, variety, order id `/^[0-9A-Za-z]{4,40}$/` (`service.js:40`), `confirm === true`,
then optional type, quantity (1 … `maxQty`), price > 0, trigger > 0; MARKET/SL-M get the stored protection; at least one
field must change. On a risk-locked day the order may only be changed if it closes a position (`service.js:862-866`). Then
`_once` and `_send`. The value limit and the risk guard's order/open-position caps are **not** applied to a modification.

**`cancel`** (`service.js:870-875`): switch, variety, order id, `_once` (so a `clientRef` is required in the DELETE body),
`_send`. No `confirm` is required for a cancel.

**`exit`** (`service.js:878-895`): switch, `confirm === true`, `_once`; reads net positions from Zerodha, finds the one with
the same exchange, symbol and product and non-zero quantity (409 `no_position` otherwise); quantity defaults to the whole
position and must be 1 … |position|; type is MARKET unless `LIMIT` is sent; side is the opposite of the position. The risk
guard and the per-order limits are deliberately skipped.

**`exitAll`** (`service.js:898-926`): switch, `confirm === "EXIT ALL"` (the literal words), `_once`; when `cancelOpen` is
true it cancels every order whose status is in `LIVE` (`service.js:42`) and that has no `parentId`; then it reads net
positions and sends one MARKET order with variety `regular` per non-zero position. Failures are collected per item, the loop
continues, and the answer is `{ results, ok }`.

**`sellHolding`** (`service.js:929-948`): switch, `confirm === true`, `_once`; exchange NSE or BSE; finds the holding on
that exchange or, failing that, on any exchange; quantity defaults to `quantity + t1` and must be within it; CNC SELL,
MARKET unless LIMIT.

**Preview (places nothing)**, `preview(input)` (`service.js:705-756`), route `POST /api/admin/trading/preview` with a limit
of 120 requests a minute (`routes.js:61`). It runs `_form`, asks Zerodha's margin calculator (`POST /margins/orders`,
`broker.js:236-238`), reads funds, and reports four checks (`switch`, `funds`, `limits`, `risk`) plus `nudges`
(`service.js:764-821`), none of which block:
- breakeven per share = Zerodha's total charges ÷ quantity (`service.js:771-774`);
- within 2% of the upper or lower circuit limit from the quote (`service.js:785-786`);
- LIMIT price more than 3% from the last price (`service.js:788`);
- MIS on NSE/BSE between 09:15 and 09:30 IST (minutes 555–570) "opening range still forming"; between 14:45 and 15:30
  (minutes 885–930) "last hour"/"square-off window", using `sessionFor` from `server/market/session.js`
  (`service.js:789-799`);
- the Desk's live call (`market.verdict`) points the other way, awaited for at most 2.5 seconds (`service.js:800-809`);
- the same symbol was closed at a loss today less than 15 minutes ago ("revenge trade", `service.js:810-819`).
Nudges are skipped entirely when the order reduces a position (`service.js:770`).

**What is logged.** `_audit(by, action, input, result)` appends `{ at, by, action, input, result }` to the collection
`trading/audit` (`service.js:350-359`). Actions seen: `switch-on`, `switch-off`, `limits`, `risk-rules`, `risk-lock`,
`daily-goal`, `collect-continue`, `collect-done`, `place`, `modify`, `cancel`, `exit`, `sell holding`,
`cancel (exit all)`, `exit (exit all)` (`service.js:141, 159, 174, 294, 331, 344, 830, 867, 874, 892, 907, 918, 945`).
A broker refusal is audited with `ok: false` (`service.js:688`). **Refusals by the desk's own checks (switch off,
unconfirmed, bad input, over limit, risk guard) are thrown before `_send` and are not audited**, although the file header
says "every order — accepted or refused — is written to an audit log" (`service.js:17`). `GET /api/admin/trading/audit`
returns the last 150 lines, newest first (`routes.js:54`, `service.js:405-407`).

### 3.2 Positions, holdings, orders, funds and the live P&L (`broker.js`, `service.js`, `livebook.js`)

**Source.** Everything is read from Zerodha Kite Connect v3 on demand: `GET /user/margins`, `/portfolio/holdings`,
`/portfolio/positions`, `/orders`, `/orders/:id`, `/trades` (`broker.js:206-230`), reshaped by `shapeSegment`,
`shapeHolding`, `shapePosition`, `shapeOrder`, `shapeTrade` (`broker.js:40-150`). The P&L fields of a position (`pnl`, `m2m`,
`realised`, `unrealised`) are Zerodha's own numbers (`broker.js:52-55`). Nothing is cached by `TradingService`: each route
call is one or more Kite requests (`service.js:437-455`). `summary()` makes the five reads at once, reports a failed part in
`errors`, adds the square-off time of each open MIS stock position, and ingests today's trades into the journal as a side
effect (`service.js:458-484`).

**Square-off times.** `_squareOffs` (`service.js:492-516`) looks only at open MIS positions on NSE/BSE. Once per IST day it
reads `market.derivatives()` in the background and keeps the set of names that have a futures contract (`y === "FUT"`);
until that list arrives every stock is treated as an F&O stock (the earlier square-off). The clock comes from
`sessionFor(today, { cas })` in `server/market/session.js` (outside scope).

**The live book** (`server/trading/livebook.js`) is the single source of the day's P&L pushed to pages:
- Base read: `trading.positions()` (`livebook.js:270`). A 2-second loop (`LOOP_MS`, `livebook.js:30, 160`) refreshes the
  base when it is older than 15 s in market hours (`BASE_MS`) or 60 s outside them (`IDLE_MS`), but only while a page is
  watching or (market open and) `needed()` is true, i.e. the daily goal is on (`livebook.js:26-27, 191-207`).
- After any order update from Zerodha's socket the base is re-read at 0 ms, 1.5 s and 5 s (`AFTER_ORDER`,
  `livebook.js:31, 233-241`).
- Tick: every open position's instrument token is subscribed on the market ticker (`livebook.js:219-230, 276`); each tick
  re-prices the position with `reprice` (`livebook.js:43-57`): `pnl = sellValue − buyValue + quantity × last × multiplier`;
  `m2m` and `unrealised` move by `quantity × multiplier × (last − base last)`. A streamed price older than the base by more
  than 1.5 s is dropped (`livebook.js:275`); all streamed prices are dropped when the ticker leaves the `live` state
  (`livebook.js:125-133`).
- Totals (`livebook.js:76-96`): `day` = Σ m2m (falling back to pnl); `pnl` = Σ pnl; `unrealised` = Σ over open positions of
  `quantity × (last − average) × multiplier` (`openUnrealised`, `livebook.js:68-73`); `booked = pnl − unrealised`;
  `unrealisedKite` = Σ of Kite's own field. **Charges are not included in any live figure.**
- Push: event `book` on the trading SSE stream, at most once per 250 ms (`EMIT_MS`, `livebook.js:29, 328-342`).
- Keep-alive: while connected and `nseOpen(now)` (from `server/alert-watch.js`) the NIFTY 50 token 256265 stays subscribed
  so the socket — and order updates on it — stay up (`livebook.js:32, 209-216`).
- `fresh(maxAge = 20 s)` serves the daily goal: the live book if its base is younger than 20 s, else a new read
  (`livebook.js:301-308`).

**Order updates.** `TradingService` listens to the market ticker's `text` frames of type `order`, keeps the last 50 in
memory and forwards each to listeners (`service.js:80-89`). They are not written to any collection.

### 3.3 Risk guard (`server/trading/risk.js`, `service.js:117-161, 317-324`)

Config (`risk.js:19-33`): `enabled` (default false), `dailyLoss`, `profitLock` (₹, 0 = no limit, max 1e9), `maxOrders`
(max 10,000), `maxOpen` (max 1,000). All default to 0.

- Day P&L = Σ over net positions of `m2m` (or `pnl` when `m2m` is not finite) (`service.js:132`); charges are not counted.
- `ordersToday` = number of orders with status `COMPLETE` in today's Zerodha order book, from any app (`service.js:134`).
- Open symbols = `EXCHANGE:SYMBOL` of positions with non-zero quantity (`service.js:133`).
- Breach (`risk.js:51-52`): `dayPnl ≤ −dailyLoss` (kind `loss`) or `dayPnl ≥ profitLock` (kind `profit`). On a breach
  `riskStatus()` stores `riskLock = { day, kind, reason, at }`, audits `risk-lock`, logs, and calls `onLock` if the app set
  one (`service.js:136-146`). A lock is valid only for its IST day (`risk.js:49`, `service.js:123-126`).
- Refusal (`risk.js:78-87`), applied only to orders that do not reduce a position (`service.js:320`): locked day →
  `risk_locked`; `ordersToday ≥ maxOrders` → `risk_orders`; `openCount ≥ maxOpen` and the symbol is not already open →
  `risk_open`. All are HTTP 423 (`service.js:323`).
- While locked, limits may be tightened but not loosened or switched off (`risk.js:36-40`, `service.js:150-155`).
- **The lock is only evaluated when something asks**: `riskStatus()` runs on `GET /api/admin/trading/risk`
  (`routes.js:83-88`) and inside `_guard` for an opening order (`service.js:321`). There is no timer in scope that
  watches the loss limit; the breach is noticed at the next order attempt or page read.

### 3.4 Daily goal and profit protection (`server/trading/discipline.js`, `service.js:163-314`)

Defaults (`discipline.js:26-39`) and allowed ranges (`discipline.js:47-60`):

| Setting | Default | Range | Meaning |
|---|---|---|---|
| `enabled` | true | – | reminders on |
| `targetPct` | 3 | 0.25–20 | daily target, % of the morning margin |
| `stopPct` | 1.5 | 0.25–20 | daily stop, % of the morning margin |
| `protectFromPct` | 1 | 0.1–20 | protection starts once the day's best reaches this % |
| `keepPct` | 50 | 10–95 | share of the day's best to keep |
| `posGivebackPct` | 50 | 10–95 | a position that gave back this share of its best gain raises a reminder |
| `posMinGain` | ₹500 | 0–1e7 | smaller position gains are ignored |
| `repeatMin` | 10 | 2–120 | a reminder that still holds repeats after this many minutes |
| `notify` | true | – | send to phone when notifications exist |
| `applyToGuard` | false | – | copy target and stop into the risk guard |
| `collectPct` | 1 | 0.05–20 | ask "collect your profit" from this % of the margin |
| `note` | "" | 240 chars | the owner's note to self |

- Base (`baseOf`, `discipline.js:67-74`): equity `available.opening + available.collateral` when positive, else equity
  `net`. Read once per IST day and stored in `store.data.trading.disciplineDay.base` (`service.js:201-204`,
  `discipline.js:87`).
- Day P&L = Σ `m2m` (else `pnl`) over net positions (`discipline.js:77`); positions come from the live book when the app
  supplies `livePositions`, else a fresh Zerodha read (`service.js:207-208`).
- `target = base × targetPct/100`, `stop = base × stopPct/100`, `protectFrom = base × protectFromPct/100`,
  `floor = peak × keepPct/100` once `peak ≥ protectFrom` (`discipline.js:99-104`).
- States, first match wins (`discipline.js:106-147`): `stop-hit` (pnl ≤ −stop), `target-hit` (pnl ≥ target),
  `red-after-green` (protecting and pnl ≤ 0), `giveback` (protecting and pnl < floor), `near-target` (pnl ≥ 0.8 × target),
  `protect`, else `ok`.
- Collect prompt (`discipline.js:150-151`): open positions > 0, `pnl ≥ base × collectPct/100`, and state `ok` or `protect`.
- Per position (`discipline.js:154-175`): tracks each position's best `pnl`; alert when
  `peak ≥ max(posMinGain, 0.1 × target)` and `gain ≤ peak × (1 − posGivebackPct/100)`; the suggested "keep" price is
  `average ± (0.5 × peak) / (|quantity| × multiplier)` rounded to ₹0.05 — the 0.5 is fixed, it does not follow `keepPct` or
  `posGivebackPct` (`discipline.js:164, 171`).
- Reminders (`discipline.js:180-204`): raised when a state first appears and repeated every `repeatMin` minutes while it
  holds; `target-hit` and `near-target` repeat only while positions stay open; the last 30 events are kept, 12 are sent.
- `disciplineStatus()` (`service.js:184-197`) shares one in-flight read and reuses an answer for 5 seconds. Each run stores
  the day record if it changed, optionally copies stop and target into the risk guard (`_goalToGuard`, `service.js:306-314`),
  keeps the day's best in `dayHistory` (`_keepDay`, at once on a new best, otherwise at most once a minute,
  `service.js:251-259`; the list is capped at 1,500 days, `service.js:243`), logs each fresh reminder, calls `onDiscipline`
  when `notify` is on, and pushes the standing to `watchGoal` listeners (`service.js:220-225`).
- **It never trades.** The only effect on orders is indirect: with `applyToGuard` on, the risk guard refuses new opening
  orders once the stop or target is reached (`service.js:215, 306-314`).
- Who calls `disciplineStatus()` on a schedule is outside this scope (the comment at `service.js:180-182` mentions "the
  background watcher"); in scope it runs on `GET /api/admin/trading/discipline` (`routes.js:92-96`) and inside
  `collectChoice`.

### 3.5 Green days (`server/trading/greendays.js`, `service.js:229-296`)

- Data: the journal's days with their closed round trips (`journal.days({ fromDay: "2000-01-01", toDay: today })`) and the
  daily goal's `dayHistory` records `{ day, peak, peakAt, pnl, at, base, pledge, choices }` (`service.js:262-269`).
- A day counts as green when its best is at least `min = max(100, posMinGain)` rupees (`service.js:266`, `greendays.js:40-44`).
- Per day (`pathOf`, `greendays.js:21-37`): closed trips are sorted by exit time and their `net` is accumulated; `peak` is
  the highest running total, `final` the end, `afterTrades`/`afterNet` what happened after the best. If the live record's
  peak is higher, it replaces the trades' peak (`greendays.js:65-71`). Today is skipped (`greendays.js:60, 66`).
- Kind (`greendays.js:40-44`): `never` (peak < min), `red` (final ≤ 0), `half` (final < peak/2), `kept`.
- Summary (`greendays.js:92-107`): counts, Σ peaks, Σ finals, give-back, trades taken after the best on lost days, the
  median clock of the best on lost days, the current streak of kept days.
- "What if" (`greendays.js:110-125`): needs at least 5 green peaks; levels are the 25th, 50th and 75th percentile of those
  peaks rounded to ₹100 (minimum ₹100); for each level the day is cut at the first closed trade whose running total reached
  the level. It is hindsight over closed trades by exit time and does not model trades that were already open.
- `collectChoice` (`service.js:276-296`): `continue` (with an optional pledge, 0–1e9) or `done`. `done` sets
  `risk.enabled = true` and writes `riskLock = { day, kind: "done", … }` so opening orders from this app are refused until
  the next IST day. The choice is appended to the day's `choices` (last 40) and audited.

### 3.6 The journal: fills, round trips, charges, returns, periods (`server/trading/journal.js`, `returns.js`, `otherbook.js`, `retro.js`, `uploads.js`)

**Where fills come from.** Only from Zerodha: (a) Kite's `/trades` (today only), copied in by `TradingService.summary()`
(`service.js:476-482`) and `journalView()` (`service.js:549-560`) and by an automatic capture outside this scope (the route
file refers to `capture.tick`, `routes.js:197`); (b) Zerodha Console tradebook files (`.csv`/`.xlsx`) uploaded in 2 MB parts
(`uploads.js:19, 44-77`), at most 15 MB a file (`uploads.js:18`), six uploads open at once, parts kept in memory for 30 minutes
(`uploads.js:21, 51-52`). A fill is `{ id: "k:<exchange>:<tradeId>", orderId, exchange, symbol, side, qty, price, at, product, source }`
(`journal.js:49-53, 176`); the id makes a trade seen from Kite and again in a Console file one fill (`journal.js:951-958`). A
fill whose Console row has no trade id gets `<orderId>-<row index>` (`journal.js:175`). Hand-typed fills of an old version
(`source: "manual"`) are stored but never counted (`journal.js:1453`). Up to `MAX_FILLS = 300,000` fills (`journal.js:33, 959`).
Storage: one record per fill in the `journal_fills` collection when the store supports items (`journal.js:906-932`), else
inside `trading/journal.json`; a one-time `_migrate()` moves old inline fills out (`journal.js:912-922`).
A file is recognised by its headers, not its name (`detectKind`, `journal.js:383-400`): tradebook (symbol + trade type +
quantity), P&L statement (symbol + realised P&L, or buy and sell value), ledger (particulars + debit + credit), checked in
that order. Dates are read as IST; Excel serial numbers and day-first dates are accepted (`journal.js:99-124`).

**Round trips** (`roundTrips`, `journal.js:529-595`). Fills are sorted by time (ties by id), grouped per `exchange:symbol`
(so MIS and CNC of the same stock are one stream), and walked with a running position. A trip runs from flat to flat; a fill
that crosses zero is split into the part that closes one trip and the part that opens the next (`journal.js:582-588`). Per
trip: `qty` = total bought (long) or sold (short), `entryAvg` = value-weighted average of the opening side, `exitAvg` likewise,
`pnl = (exitAvg − entryAvg) × min(buyQty, sellQty)` for long (reverse for short) rounded to 2 decimals (`journal.js:612-646`).
A trip still open keeps `pnl` for the closed quantity only. `intraday` means entry and exit fall on the same IST calendar day
(`journal.js:622`) — it is derived from the dates, not from Zerodha's product field. `holdMin` = minutes from entry to the last fill.
Trip key: `exchange:symbol:entryAtMs`.

**The charges model** (`chargeParts`, `journal.js:655-677`; Zerodha's published equity rates, an estimate; F&O, currency and
commodity trips are **not estimated and cost 0**, `journal.js:657`). For an NSE/BSE trip with buy turnover `B`, sell turnover
`S`, turnover `T = B + S`:

| Head | Intraday trip (same IST day) | Delivery / overnight trip |
|---|---|---|
| Brokerage | per executed order `min(₹20, 0.03% of the order's whole value)`, an order shared by two trips split by value (`orderBrokerage`, `journal.js:602-610`); falls back to `min(20, 0.03%·B) + min(20, 0.03%·S)` when a fill has no order id | 0 |
| STT | 0.025% of `S` | 0.1% of `T` |
| Exchange transaction charge | `T × 0.0000307` on NSE, `T × 0.0000375` on BSE (the NSE rate was fitted on 24 Nov 2026 to the owner's own statement, comment `journal.js:665`) | same |
| SEBI fee | `T × 0.000001` (₹10 per crore) | same |
| GST | 18% × (brokerage + exchange + SEBI) | same |
| Stamp duty | 0.003% of `B` | 0.015% of `B` |
| DP charge | 0 | flat ₹15.34 when anything was sold |

These constants are hard-coded; nothing reads them from a setting. They are then improved in three layers, applied in this
order in `_baseTrips()` (`journal.js:1449-1465`), result memoised until the fill list or `_ver` changes:
1. **Zerodha's own charges** (`applyKiteCharges`, `journal.js:311-339`): for every order seen in the fills the server asks
   `POST /charges/orders` (the "virtual contract note", a calculation only, `broker.js:245-248`) in batches of 25, up to
   100 orders per refresh and up to 8 refreshes per request (`service.js:526-547`, `routes.js:282-292`). The answer is kept per order
   with a signature (`exchange|symbol|product|qty|avg price`, `journal.js:302`) and replaces the estimate only for trips whose
   orders **all** have a matching signature; each order's heads are split by the trip's share of that order; the DP charge stays
   the estimate (`journal.js:328`). The call sends `order_type: "MARKET"`, `variety: "regular"` and `product` default `MIS` for
   every order (`journal.js:1042`) whatever the real order was (inferred to affect little, since the rates do not depend on type).
2. **Ledger/P&L corrections** (`applyChargeFix`, `journal.js:228-284`): a per-day amount (from reconciliation against the Console
   ledger, or from a Console P&L statement head by head) is spread over that day's closed trips in proportion to their
   estimated charges; the last trip takes the rounding remainder.
3. **Other credits & debits** (`applyOther`, `journal.js:348-377`): ledger lines that are not trades (DP billed separately, AMC,
   interest, dividends, call-and-trade, penalties; classification by regular expressions, `otherbook.js:31-50`) are shared over the
   day's closed trips as `t.other`; a line on a day with no closed trade goes to the next day that has trades, else the last one
   before. A negative DP line on a day whose trips already carry an estimated DP charge is "covered" and counted as 0
   (`otherbook.js:221`).

Net per trip = `pnl − charges` (`journal.js:1457`); anything that adds `other` does so separately: period nets everywhere are
`Σ(net + other)` (`journal.js:753, 844, 1553`), which mirrors Console's "Net realised P&L".

**Reconciliation against Zerodha's ledger** (`reconcile`, `journal.js:1149-1194`): per day, `L` = ledger net settlement, `app` =
journal `pnl − estimated charges`. Status `match` (|diff| ≤ ₹1), `corrected` (a fix exists and now matches), `off` (₹1–50, can be
corrected), `check` (> ₹50 or the ledger has a day with no journal trades), `later`, `skip` (any trip that is not intraday NSE/BSE, or a
day with an open trade). `applyMatch` stores `chargeFix[day] = { amount: −diff }` only for `off` days (`journal.js:1201-1218`).
`applyPnlMatch` (`journal.js:1300-1342`) sets each charge head to the statement's figure, spread across the period's days by
estimated charges, then lets the ledger fix the remaining days. These routes are `requireSuper` writes.

**Returns on principal** (`returns.js`). The "principal" is a hand-kept capital ledger (`addCapital`, `journal.js:1005-1019`:
dated entries, positive = added, negative = withdrawn, ≤ 500 entries, may never go below zero, `returns.js:59-66`). Profit is not
added to the principal. `compute({trips, entries, fromDay, toDay})` (`returns.js:81-180`):
- Days = every weekday in the period plus any weekend day that has trades (`returns.js:93-96`); exchange holidays are not known,
  so a holiday counts as a zero-return day in the risk ratios.
- Month: base = the **mean over the month's weekdays of the principal on that day** (only days with principal > 0), so money added
  mid-month changes the base gradually (`returns.js:102-104`); `pct = net / base × 100` where `net` includes `other`.
- Period: **sum of the month returns** (not compounded), average month = total / months (`returns.js:141-157`).
- Day: `net / principal that day × 100`. Risk (`returns.js:130-176`): daily return list over all weekdays (zero when no trades), sample
  standard deviation; Sharpe = `mean/sd × √250`, Sortino = `mean / (√(Σ negative² / n)) × √250`; no risk-free rate; max drawdown
  of the running **sum** of daily percentages; annual % = `mean × 250`; Calmar = annual / drawdown. Shown only when ≥ 20 days
  (`returns.js:143`).
- `periodPct` (used by the period table) returns the same total and the last month's base (`returns.js:187-190`).

**Periods and financial years** (`periodRange`, `journal.js:477-521`). All dates are IST calendar days; a trade counts on the day it
**closed** (open trips count by entry day, `journal.js:1473-1476`). Ids: `today`; `yesterday` (previous Mon–Fri, holidays unknown);
`week` (Monday to today); `month`; `quarter` (calendar quarters starting Jan/Apr/Jul/Oct); `6m`, `9m`, `12m` (same date n months
back, day clamped); `fy` (this financial year); `fy-YYYY` (1 April YYYY to 31 March YYYY+1, clipped to today; years before 2000 or
after the current one are refused); `all` (from the first fill); `custom` (both dates valid, `to` clipped to today). Financial year =
April to March, labelled by starting year (`fyOf`, `journal.js:461-465`). `periods(now)` (`journal.js:1626-1679`) builds the table
(nine standard rows, up to 40 past financial years starting from `accountSince` or the first trade, and `all`), a month heat-map,
the sources, and "gaps" (runs of ≥ 10 weekdays with nothing on record). `snapshot()` writes the table to
`trading/pnl-snapshots.json` once per IST day when it changed, keeping 800 days (`journal.js:1750-1764`).

**Statistics** (`stats`, `journal.js:715-787`; `summarize`, `journal.js:822-878`): win = `net > 0`; profit factor = Σwin / Σloss (null when
no loss and some wins); payoff, expectancy = mean `net` (without `other`), drawdown in rupees on the equity curve in exit order
(`net + other`), streaks, grouped views by symbol, side, kind, weekday, entry hour, setup tag and mistake tag. `invested` per trade =
`entryAvg × maxQty`, `netPct` = net / Σ invested (`journal.js:684-687`).

**MAE / MFE** (`excursion`, `journal.js:795-813`; `TradingService.excursions`, `service.js:566-585`): see 3.14 for the data limit.

**Retrospective and health** (`retro.js`): arithmetic on closed trips, no AI. `deeper()` builds day tables, equity/drawdown,
costs by head (re-estimated by `chargeParts`, so they ignore Kite/ledger corrections, `retro.js:63-66`), hold-time buckets (<5, 5–15,
15–60 min, 1–3 h, >3 h, overnight), result-size buckets with a "nice" step (`niceStep`, 50 … 100,000, at the 60th percentile of |net|,
`retro.js:28-30, 81-82`), a rolling win rate over the last 20 trades, and trade mix. `health()` is a 0–100 score from six parts
(win rate `(w−30)/30`, win/loss size `(ratio−0.5)/1.5`, profit factor `(pf−0.6)/1.4`, drawdown control, costs, green days
`(share−0.3)/0.4`), weights 1, 1.2, 1.4, 1, 0.8, 0.8; labels Strong ≥ 70, Mixed ≥ 50, else Needs work (`retro.js:128-143`).
`retrospective()` (`retro.js:152-399`) applies about thirty fixed rules (for example: average win ≥ 1.3× average loss is good, < 0.8× bad; a
loss > 2.5× the average loss; 3+ trades per hour/weekday/stock; ≥ 6 trades or 2× the median day; re-entry in the same stock within 15 minutes
of a loss; trading on after two losses; costs ≥ 30% of winners' gross; green days ≥ 60% or < 35%). Verdict: good if net > 0 and
score ≥ 55, bad if net ≤ 0 and score < 45, else mixed. It is saved to the record (30 kept, `journal.js:1721-1725`).

**Manual days** (`setManualDay`, `journal.js:1502-1522`): a day with no Zerodha fill can be typed in (gross and each charge head); a
day that has Zerodha fills is refused (409). They are kept apart and not counted in stats unless a page adds them.

**Failure behaviour.** A malformed file returns `{ error }` and nothing is stored; a file whose rows cannot be read counts them as
`skipped`. Reading the journal never calls Zerodha except `journalView` (a `/trades` call, errors ignored, `service.js:549-558`).

### 3.7 Exit coach (`server/trading/exitcoach.js`)

Pure function `coach(pos, bars, tick, opts)` (`exitcoach.js:95-355`): for one open position it returns `hold`, `tighten`,
`book-part` or `exit-now`, an exit pressure 0–99 (100 on a hard exit), a price, a stop, a target and reasons. It places nothing.
- **Own stop** (`exitcoach.js:135-157`): `unit = clamp(2.5 × average 1-minute range of the last 20 completed bars, 0.25%…0.8% of entry)`;
  first stop = entry ∓ `max(1.6 × unit, 0.5% of entry)`; once the best price is ≥ +0.4% it moves to break-even (entry ± 0.06% costs,
  `costPct` default 0.06); once ≥ +0.7% it trails `unit` behind the best price; a stop only ever moves towards the price (the previous
  `mem.trail` is kept). Prices rounded to ₹0.05.
- **Hard exits**: stop hit by the low/high now; or an intraday position with ≤ 5 minutes to the broker's square-off
  (`squareOffAt` from `server/market/session.js`, 3:12 PM for closing-auction stocks since 3 Aug 2026, 3:25 PM otherwise; unknown → earlier
  time) and > −30 minutes (`exitcoach.js:164-167`).
- **Points added to the pressure** (`exitcoach.js:170-262`): give-back of the best gain ≥ 25% of a ≥ 0.4% peak (8/16/26 points at ≥ 25/40/60%);
  loss ≤ −0.5% (12) or ≤ −0.8% (22); a loser held ≥ 30 min and −1% (10); time to square-off ≤ 15 min (15) or ≤ 30 (6); three-minute move
  ≤ −0.25% (10); broke the five-minute low/high (12); three lower highs (6); 1-minute RSI (Wilder, 14) rolled from ≥ 75 to < 65 (8); lost VWAP
  (10 or 6); volume climax ≥ 3× the 20-bar average with rejection near the peak (10); order-book pressure against (14 or 10), trades
  hitting the bid (6), a trained 30-second lean against with hit rate ≥ 55% (6), a wall within 0.3% ahead (5); level within 0.15% while in profit (6);
  Live Pulse score ≤ −28 against (10); tide ≤ −40 (5); "world" forecast against (3); high-impact news against within 90 minutes (8);
  goal stop (12) or target in hand (6); desk's live call opposite (10).
- **The word**: with a hard exit → exit-now; at a loss: ≥ 55 exit-now, ≥ 25 tighten; in profit: ≥ 70 exit-now, ≥ 45 book-part, ≥ 25 tighten. It
  steps up at once and steps down only after 1 minute (3 after exit-now) and when the pressure is 8 points under the line it crossed
  (`exitcoach.js:272-276`). `book-part` = half the quantity.
- **`replay(trade, bars)`** (`exitcoach.js:362-387`) feeds each 1-minute bar of a finished trade to `coach` (no order book, no pulse) from the entry to the
  square-off and reports the state changes and the first exit-now; used by the Execution Lab (3.13).

### 3.8 Exit levels and level learner (`exitlevels.js`, `levellearn.js`)

**Level map** (`levelMap`, `exitlevels.js:125-262`): collects candidate prices within 3% of the last price (`MAX_AWAY`): today's high, low, open;
opening-range high/low (after 15 minutes); the last eight confirmed 5-minute swing highs/lows (bar higher than two bars each side); the 5-minute
Bollinger bands; the busiest price (volume per 0.1% bin, needs 20 bars); VWAP; previous day's high/low/close and floor pivots P, R1, S1, R2, S2;
5- and 20-day highs and lows; two round numbers (step = "nice" number nearest to 0.5% of price); an order-book wall; the Pulse window; the desk's
ladder; the entry and the best price since. Levels within `max(0.10, 0.08% of price)` of each other merge (heaviest source names the price; strength
= sum of source weights, capped at 9; weights 1–3 per source, `exitlevels.js:45`), up to 10 above (ids A1…) and 10 below (B1…). Each level carries
`touches` (separate times today's bars came within tolerance) and `touchPct`, the odds of touching it before the square-off for a trendless random walk
(reflection principle with the normal cumulative function, σ = standard deviation of the last 60 minute-to-minute changes, floor 0.03% of price,
`exitlevels.js:72-76, 101-114`).
**`verify`** (`exitlevels.js:272-380`) takes an AI answer apart: a level id not on the map is dropped; a quoted price more than 1% off the map's is
dropped; a stop must lie on the losing side and is never further from the price than the coach's stop; a target must be ahead by more than 0.05% of
price, farther than costs (`costPct + 0.04` percent), and have touch odds ≥ 8%; at most two targets are kept. The shown price is the desk's own, a
touch before the level (`front = max(0.05, min(0.1·unit, 0.04%·price))`).
**`track`/`settle`/`record`** (`exitlevels.js:387-453`): a level is "reached" when the bar's high/low (or last price) crosses it; a target reached after (or
in the same bar as) the stop is "after-stop"; `settle` replays the rest of the day's 1-minute bars; `record` counts how often the first target came before
the stop (needs ≥ 10 judged sets to say "enough").
**Level learner** (`levellearn.js`): `studyDay(bars, daily, {date, frames})` (`levellearn.js:74-233`) needs ≥ 60 one-minute bars. For each level kind it "arms"
a tracker when a close is ≥ 2 tolerances away (tolerance `max(0.10, 0.06%)`), a **test** is a later touch; the outcome is `held` if the price falls back one step
(`unit` = 2.5× average 1-minute range, 0.25%–0.8% of the open) before a close half a step beyond the level, `broke` if it closes half a step beyond first, else
`none` after a 30-minute horizon. Moving levels (VWAP from bar 20, day high/low from minute 30 using only bars at least 15 minutes old, Bollinger bands from completed 5-minute bars,
swings confirmed after two later bars) are read as they stood, so there is no look-ahead. Counts are added over days (`summarize`, expected to be the last 60 trading days,
caller outside this scope); `holdOf` quotes a stock's own rate once it has 8 resolved tests, else the all-stock rate once it has 20; `lessons()` writes plain sentences only when
≥ 20 tests exist.

### 3.9 Uploads and spreadsheet reading (`uploads.js`, `xlsx.js`)

`xlsx.js` is a three-line re-export of `server/xlsx-reader.js` (`xlsx.js:3`). `JournalFiles` (`uploads.js:34-152`) keeps each uploaded file once, keyed by the first 16 hex characters of its SHA-256,
in MongoDB collection `journal_files` (bytes inline) or in `data/journal-files/<id>` with mode 0600 plus an index record (up to 500). `start` accepts only names ending `.csv`, `.xlsx` or `.txt`;
parts must arrive in order. `take` removes the upload from memory. A kept file can be downloaded (`GET …/journal/files/:id`, `Content-Disposition: attachment`), re-read, or deleted.

### 3.10 The paper robot: trading rules, sizing, exits (`server/robot/engine.js`, `service.js`)

**What it is.** A mock trader with play money (default paper capital ₹10,00,000, `engine.js:39`). It cannot reach the broker: `engine.js` and
`service.js` import neither `broker.js` nor `trading/service.js` (the only trading import is `chargeParts` from the journal, `engine.js:20`, a pure function).
It is **on by default** (`service.js:127`, `"on" in d ? d.on : true`), so it starts trading on paper as soon as the server runs with Zerodha connected.

**When it runs.** A 5-second `setInterval` (`service.js:966-975`, unref'd) calls `tick()` (`service.js:247-266`). Every tick first calls `_learnAuto` (3.12). Then:
weekend or `isHoliday(date)` → nothing; 09:15–15:31 IST → `_session()` only if the scanner is live (`feed.live()`) and (robot on or a position is open);
after 15:31 → `_closeOut` (flat any position still open at the last price, at or after that day's square-off, `service.js:417-423`), `_watch`, `_after`.
The holiday check is whatever the app injects (`isHoliday` defaults to "never a holiday", `service.js:94`).

**Where its calls come from.** `feed.picks()` — the live scanner's "eligible" rows with `{symbol, side, eligible, score, agree, plan{entry, stop, t1, t2, level}, ai{keep}}`
(the scanner is outside this scope). At most one new entry per tick (`service.js:328`).

**The gate** (`gate`, `engine.js:112-143`), first failing check is written down as the reason; in order: eligible with a side; a priced plan; **entry window
09:30–14:30** (`entryFrom` 570, `entryTo` 870 minutes); blocked hours; day loss ≥ 1.5% of capital (`dayStopPct`); ≤ 8 trades a day; ≤ 3 open; not already held; not on
a symbol block date; 30-minute cool-down per stock; score ≥ `minScore` 45 (+8 between 11:30 and 13:30, + the side bump); ≥ 60% of the scanner's engines agree; the AI review did not
drop it (`respectAi`); the next level against the trade is ≥ 0.8R away; round-trip charges ≤ 0.35R of a stopped trade (at 25% of capital size); the Level Book's expected R ≥ −0.05; and,
only if `requireMarket` is on, not against the market's lean (±20). Defaults and bounds are in `DEFAULTS`/`BOUNDS` (`engine.js:38-84`); `clampRules` forces every number inside its bounds.

**Entry and size** (`openPosition`, `engine.js:146-192`): fill = pick's entry ± 0.03% slippage (`slipPct`); risk per share = |fill − stop|; quantity = `min(floor(capital × 0.5% / risk), floor(capital × 25% / fill))`;
refused if < 1 share or the stop is on the wrong side. Each position carries its stop, two targets, score, agreement, reasons, the Level Book's word on the nearest level (`L.nearestLevel` within 0.35 ATR, `levels.js:378-388`), and the predictor's rank for the stock.

**Managing a position** (`step`, `engine.js:219-290`) — the price comes from `feed.priceOf` every tick, "a tick every few seconds": stop hit → out at the worse of the price or the stop ∓ 0.03% (`engine.js:229-233`);
first target → book `t1Share` = 50% (all but one share) and move the stop to the entry; second target → the rest; at +1R (`beR`) stop to the entry; after target 1 a trailing stop `trailR` = 0.8R behind the best price;
once the best gain is ≥ 1R and ≥ 50% of it is given back → out; the scanner's eligible call flips to the other side with score ≥ minScore → out (`service.js:308`); the broker's square-off minute from `session.sessionFor` → out;
150 minutes held → out. All exits include 0.03% slippage. **Because it reads one price per tick, a bar that touches both stop and target is decided by whichever price the tick saw** (no intrabar high/low in the live robot).

**Result of a trade** (`finish`, `engine.js:293-315`): gross P&L = Σ exits; charges = the journal's intraday NSE estimate on the whole round trip (`costOf`, `engine.js:99-104`, so **the paper robot uses the journal's charge rates and no brokerage-per-order logic** because `chargeParts` is called without `orderBrokerage`, giving `min(20, 0.03%)` per side);
`netR = net / (qty × risk)`; `peakR`, `peakPnl` from the best price seen.

**Scoring a trade: the "outcome" class.** `outcomeOf` (`engine.js:318-333`) builds a "read" like the trader's Trade Analysis (best exit price/time, gap to best, left on the table, efficiency = pnl/peak, what the price did in the 45 minutes after the exit)
and calls `classify` from `server/analysis/snapshot.js` (3.13). After each exit the stock is followed for 45 minutes (`watchAfter`, `engine.js:336-343`; `service.js:399-414`) and the class is recomputed when the window ends or at 15:30.

**Records.** `robot/state.json` (settings, rulebook, corrections, open positions, notes, log), one `robot/day-DATE.json` per day with every decision, event and a frame per open position every 15 s
(`FRAME_MS`, up to 2,400 frames, 400 decisions; 90 day-files kept, `service.js:58-62`), table `robot_trades` (one record per finished trade), `robot_days`, `robot_study`, `robot_history`, `robot/predictor.json`.
State is saved at most every 30 s while the session runs (`SAVE_MS`) and at once on an entry or an exit.

### 3.11 Paper robot after the close: comparison, self-correction (`compare.js`, `improve.js`, `service.js`)

**After-close schedule** (`_after`, `service.js:439-472`; runs on every tick after 15:31 until all three flags are set): `close` marks the day; from 15:50 `compare(date)` (up to 4 tries, 10 minutes apart); from 15:55 `improveDay(date)`.
**Comparison** (`compareDay`, `compare.js:83-152`): pairs each of the trader's trades with a robot trade in the same stock and side whose time spans overlap (nearest entry wins); reports who entered earlier, entry edge % and exit edge %
(relative to the robot's entry), net difference; robot-only calls; the trader's trades the robot did not take with the reason the robot recorded; the trader's habit flags from the Execution Lab (`FLAGS` from `analysis/lab.js`) with the robot's answering rule (fixed text, `compare.js:26-38`); average share of best moments kept.
The trader's trades come from `actual(date)`, injected by the app (the Trade Analysis snapshot). One day is a small sample and the page says so (`compare.js:151`).

**Self-correction** (`improve.js`). Every finished trade is classed (winner-to-loser, gave-back, left-early, never-paid, plus habit buckets by hour, side, midday, thin score, against-market, a symbol that keeps stopping it out).
`propose()` (`improve.js:145-210`) looks at the last 15 sessions (`WINDOW`); a pattern qualifies with ≥ 3 occurrences and ≥ 20% of trades (`MIN_COUNT`, `MIN_SHARE`); each proposal changes ONE or two parameters by one fixed step inside `BOUNDS`
(winner-to-loser: `beR` −0.15; gave-back: `giveBackPct` −5 and `t1Share` +10; left-early: `t1Share` −10 and `trailR` +0.1; never-paid: `minScore` +3; a losing hour (≥ 4 trades, avg ≤ −0.25R): block the hour; a side (≥ 6 trades, ≤ −0.2R): side bump +5; midday: `middayExtra` +5; thin score; against-market: `requireMarket` on; a stock with ≥ 2 stop-outs: no entry for 5 days).
At most 2 corrections a day, none on a part corrected in the last 5 sessions (`COOLDOWN`), and "hold" patterns (winner-to-loser, gave-back) against "early" patterns (left-early) are chosen by which count is larger.
`evaluate()` (`improve.js:216-234`): after 5 sessions a correction is **undone** if at least 6 trades since it average more than 0.15R worse than the baseline taken when it was made (`a < b − 0.15`), otherwise "kept" (kept as is when fewer than 6 trades). The baseline is the average R of the recent window, an in-sample average over a small number of trades.
`improveDay` (`service.js:490-537`) applies the proposals and, if the robot's AI switch is on (`withAi`, default true), the AI guard allows and an AI model is configured, asks `ai.robotCoach.review` once; the AI may **veto** a proposal by id and cannot add one or move a number (`service.js:506-514`).
The robot writes a plain-language section into the shared "trading skills" file for the AI features (`_lessons`, `service.js:556-571`).
`resetRules()` returns the rulebook to defaults (capital kept) and marks active corrections reverted (`service.js:228-234`; `DEFAULT_RISK` is defined at the bottom of the file, `service.js:984`, and used at 229 only at run time, so there is no temporal-dead-zone error).

### 3.12 The paper robot's learning: one-year history, Level Book, day predictor (`history.js`, `levels.js`, `predict.js`, `service.js:573-845`)

**History store** (`history.js`). One record per NIFTY 100 stock in table `robot_history`: 5-minute bars (time, o, h, l, c, v) packed as columns, gzip + base64 (`history.js:45-56`), last 400 calendar days kept (`KEEP_DAYS`).
First download reads 370 days back in 90-day windows (Zerodha allows 100 days of 5-minute bars a request) one stock at a time with 450 ms gaps (`gapMs`, `history.js:33, 109, 192`); a top-up re-reads the last 10 days each evening and merges by time (the later bar wins).
A failed stock is retried at most 3 times, 10 minutes apart, then paused an hour (`history.js:173-174`). A session counts only with ≥ 60 five-minute bars (a full session has 75, `history.js:35`).
`expectedSession` = today after 15:35 on a weekday else the weekday before; **holidays are not known**, so after a holiday the store keeps looking for a session that never existed (inferred, `history.js:92-102`).

**Auto-learning** (`_learnAuto`, `service.js:728-749`): every 30 s, whenever Zerodha is connected: never 08:55–09:40 on a weekday; in the session (09:40–15:35) at most 25 stocks per run; reads what is missing, then `_relearn()` (study + predictor) once nothing is missing or the predictor is older than the newest stored session.
So, on a connected server with no human action, hundreds of Zerodha history calls and a CPU-heavy rebuild happen by themselves.

**Level Book** (`levels.js`; `_study`, `service.js:606-673`). For each stock and session after the first: previous-day high/low/close, pivots P, R1, S1, R2, S2, the opening range (first 3 five-minute bars) and VWAP; the first test of each level after 09:30 (a bar that spans the level, no test starts after 14:30)
is traded two ways on paper: **bounce** (entry at the level, stop 0.6 ATR beyond, target 1.5R, ATR = mean 5-minute range of the last 12 bars, floor 0.6 × the stock's usual and 0.04% of price) and **break** (entry on a 5-minute close 0.2 ATR beyond within 6 bars, stop 0.6 ATR back, target 1.5R);
out at the stop (stop wins a same-bar tie), the target, or the time exit (24 bars = two hours, or the broker's square-off minute via `exitMinFor`), costs 0.1% of entry deducted (`costPct: 0.1`). Result: R after cost. The book is the last 120 sessions' sums per (kind, play, side), pooled and per stock;
a stock's own record is shrunk to the pooled one with weight 8 (`K_SHRINK`); a kind needs ≥ 40 pooled tests (`MIN_POOLED`); the book is ignored under 8 sessions (`MIN_SESSIONS`). `suggestFor` ranks the pre-open levels by expected R (> 0.02). **Skill** (`skillSeries`, `levels.js:292-340`) is walk-forward: for each session the book built from earlier sessions only picks its top two levels per stock, and their actual results that day are compared with the average level; "graduated" needs ≥ 15 sessions studied, ≥ 60 marked tests over ≥ 5 of the last 10 sessions, a positive mean gap and a positive gap on more than half of those sessions (`graduation`, `levels.js:347-375`).
Costs are a flat 0.1%, not the journal model; slippage is not modelled in the study.

**Day predictor** (`predict.js`; `learnPredictor`, `service.js:763-795`). Per stock and session (from the 21st session on): features known before the open — previous day's return bucket (< −1.5, < −0.5, < 0.5, < 1.5, else), where it closed in its range (< 0.25 low, > 0.75 high), its range against the 20-session average (< 0.7 narrow, > 1.3 wide), distance from the 20-day average close (± 2%), and weekday.
Label: from the price at 09:30 (close of the third 5-minute bar) a move of 0.6 × the stock's 20-session average daily range one way before 0.3 × against it ("a clean directional day"). Model: counts per bucket and per stock, shrunk toward the universe base rate (bucket weight 30, stock weight 20), combined as a sum of log-odds differences clamped to 3–97%
(`predict`, `predict.js:185-210`; needs ≥ 300 base samples). Side: up-probability ≥ 0.58 → long, ≤ 0.42 → short, else either. **Skill** is walk-forward (`train`, `predict.js:216-238`): from the 61st date on, the ten highest-ranked stocks of each day are marked and the lift over the average stock is recorded; "graduated" needs ≥ 60 evaluated sessions, mean lift > 0, t ≥ 1.65 and ≥ 55% positive days (`skill`, `predict.js:252`).
The model is used live only as a tag on robot trades and a page; it does not gate entries. The whole predictor is rebuilt from scratch each time (`train` over every sample).

**Routes** (`robot/routes.js`): all `requireSuper`; see section 4.

### 3.13 Trade Analysis: Day book, Execution Lab replay, snapshots, comparison, Retrospective (`server/analysis/*`)

**Who runs it.** `DayAnalysis` (`analysis/service.js:68`) has one 60-second timer (`start`, `service.js:622-628`); the app builds it with a narrow read-only `source` (closed trips from the journal, funds, positions, Nifty move, 1-minute bars
`market.minuteBarsBetween`, the flight recorder's day, the journal's days and the event calendar; `app.js:337-362`). It cannot reach the broker.
`tick()` (`service.js:584-620`): once an hour (`SWEEP_MS`) it back-fills missed days (≤ 20 a sweep, looking back 400 days), computes missing labs (≤ 5, last 60 days) and snapshots (≤ 5); then, on weekdays between 15:45 and 23:30 IST,
captures today once (up to 4 tries 10 minutes apart). `isHoliday` defaults to "never" (`service.js:73`), so it also tries on exchange holidays and finds no trades.

**Day report** (`buildDay`, `day.js:190-313`): from the day's closed trips (trade counts on the day it closed): profit = sum of trips with `pnl > 0`, loss = sum with `pnl < 0` (both before charges), charges by head from each trip's `parts`, `net = gross − charges + other`;
win = `pnl > 0` (here **before** charges, unlike the journal's `net > 0`, `day.js:12-13` vs `journal.js:716`); margin base = Zerodha's opening balance else available margin; `netPctOfMargin`; payoff, profit factor, hold times.
**Practices** (rules of thumb from the desk's own skills file, `day.js:60-173`): overtrading (≥ 6 trades and > 1.5× the average of the previous 20 days, or > 12 with no history), winners vs losers, one oversized loss (> 2.5× average win), loser hold > 1.5× winner hold and ≥ 5 min, entries before 09:30 or at/after 14:45, revenge (within 10 minutes of a loss, same stock or ≥ 1.5× size), trading on after two straight losses, an oversized position (≥ 3× the median), costs (> 25% of gross), concentration (≥ 60% of ≥ 5 trades in a losing stock), win rate (≥ 55% good, ≤ 35% bad), a day losing > 2× the usual losing day, MIS positions left open. Process score `60 + 8×min(good,5) − 12×bad`, clamped 0–100 (`day.js:176`).
`analytics()` (`day.js:390-484`) adds series, weekday and hour groups, symbol best/worst, recurring practices and the previous period of the same length.
An optional AI write-up (`ai.dayReview.write`) is requested automatically only through `wantAi` (an "ask" the owner can allow, `service.js:185`) or by the route `POST …/day/:date/ai`.

**Execution Lab replay** (`lab.js`; `DayAnalysis.lab`, `service.js:338-357`). Input: the day's closed trips from the journal and, for each stock traded, that day's **1-minute bars** fetched one stock at a time by `market.minuteBars(symbol, 09:15 IST, 15:30 IST)`
(`service.js:360-374`; Kite `historical(..., "minute", from, to)`, `market/service.js:987-996`). Only trips that open and close on the same IST day and whose bars were returned are replayed (`lab.js:224-228`); the rest are counted without replay and a note is added (`lab.js:246-247`).
How the **best moment** of a trade is measured (`readTrade`, `lab.js:108-183`): take the bars from entry to exit (`held`); for a long, for each bar the value if sold at the **bar's high** = `(high − entryAvg) × qty` (for a short, the bar's low); the best moment is the bar with the largest value, reported with its clock time, the extreme price and P&L;
when no bar is in profit the label is "least-loss". `bestExitDay` does the same up to the square-off, so the trade's own exit can be compared with the best on offer later in the day. `timing.gapMin` = minutes from the best bar to the actual exit; `leftOnTable = best − pnl`; `efficiency = pnl / best × 100` (only when the best is positive, clamped to ±100).
MFE/MAE = best and worst bar extremes while held, × quantity and as % of entry; `capture = pnl / MFE`; `ranOn`/`avoided` use the bars after the exit to the square-off; context = VWAP at entry (cumulative typical price × volume from 09:15 up to the entry bar), position in the day's range so far, opening-range break (09:15–09:30), minutes since 09:15.
**Because the best moment uses bar highs and lows, it is an intrabar extreme that cannot necessarily be filled; the lab states hindsight's ceiling, not an achievable exit.** Quantity used is the trip's `maxQty` and the entry price is the trip's average, so partial scaling is flattened.
**What-if exits** on the same entry (`simulate`, `lab.js:81-105`, bars from entry − 1 minute to the square-off; the stop wins when a bar touches both): fixed stop 0.5% with 1% target; trailing stop 0.5%; stop 0.5% moved to break-even at +0.5%; hold to the square-off; plus the exit coach replayed (`coachReplay`, 3.7).
Charges for each what-if equal the real trade's charges (`lab.js:234`), a simplification. The square-off used is `squareOffAt(date 05:00Z)` with the default closing-auction assumption (3:12 PM since 3 Aug 2026, else 3:15 PM).
**Flags** (`lab.js:50-62`, `250-269`): revenge (entry within 10 minutes of the last loss exit), after the daily stop/target (limits derived from the discipline settings and that day's closing equity less the day's net, `service.js:317-332`, an approximation of the morning margin), over-trading (> 6 trades), held a loser (MAE ≤ −1%, held > 30 min, net < 0), cut a winner early (MFE ≥ 1% and capture < 30%), first five minutes (< 5 minutes after 09:15), last 30 minutes (> 330 minutes after 09:15, i.e. after 14:45), against VWAP, chased the move (≥ 90% of the day's range for longs, ≤ 10% for shorts), costs ate the profit (charges ≥ 50% of a positive gross).
Day score: `70 + clamp((capture − 40)/2, ±20) − 8 × major flags − 3 × minor flags − 10 (if gross > 0 and charges ≥ 40% of gross)`, clamped 0–100; labels Disciplined ≥ 75, Mixed ≥ 50, Leaky.
Each replay is cached in `analysis/lab` with a signature of the trades and `LAB_VER = 2`; a lab whose notes say bars "could not be read" is recomputed next time (`service.js:344`); the last 120 days are kept (`LAB_DAYS * 2`).

**Snapshot, outcomes, learnings** (`snapshot.js`; `service.js:402-532`). `classify` (`snapshot.js:69-93`) gives each trade one outcome from the Lab's read: not replayed → `unmeasured`; best move < 0.3% (`MATERIAL_PCT`): `loss-cut` (net < 0 and the price later went ≥ 2× the loss against it), `never-paid` (net < 0), else `scratch`; material but closed at a loss → `winner-to-loser`;
profit and the day offered > 1.2× more within 2–45 minutes after the exit → `left-early`; left within 2 minutes of the best or ≥ 85% efficiency → `near-best`; efficiency < 60% → `gave-back`; else `kept-most`. The day's profit curve is rebuilt minute by minute (closed trades at net, open ones at the bar close) with peak, trough, give-back and the minute the daily stop/target was reached (`snapshot.js:96-160`).
Snapshots (`analysis_snapshots`, 800 kept), one outcome row per trade (`analysis_outcomes`, never trimmed) and the learnings register (`analysis_learnings`) are written from the same replay. The register (`learnings`, `snapshot.js:373-426`) counts patterns (four outcomes, eleven flags, two strengths) with cost, first/last seen, "repeating" when seen on ≥ 2 distinct days with the last in the last three recorded days, and a relapse flag when something the owner marked "mastered" comes back.
**The snapshot is the only permanent record of the best moments**: the bars are not kept by the app, so a day whose bars Zerodha no longer serves can no longer be replayed (3.14).

**Comparison with own history** (`analysis/compare.js`): today's lab against the average of the earlier days (needs ≥ 3 days; "better" only when the gap exceeds a margin, e.g. 6 points of score, 8 of capture, 10 of win rate, `compare.js:105`); habits to prevent (a habit that cost net < 0 on ≥ 3 trades on ≥ 30% of the earlier days), things to keep, the three most similar earlier days (weighted Euclidean distance over six features, ≤ 1.1) and trades taken the same way (≥ 4 alike).
**Retrospective** (`retro-days.js`, `insights.js`, `service.js:636-770`): per day, each trade's best moment against what was booked (from outcome rows, so it works after the bars are gone), events (weekly/monthly expiries from the exchanges' lists and the owner's own events), and **repeat counting** across the whole record (`repeatsOf`: the nth time each costly habit occurred). `insights()` groups the days' trades by entry time (five buckets), side, hold time, weekday, symbol and trades per day and lists "keep" (net > 0 and win rate ≥ 50) and "avoid" (net < 0 and win rate < 50) groups with ≥ 3 trades.
An AI review runs **by itself** when no review exists for the exact figures and "NVIDIA's free AI is ready" (`choices.free`), retried after 30 minutes on error (`service.js:725-756`); a paid or chosen model only on a press (`retroAi`).

### 3.14 Limits of the replay and of the best-moment measure

- **Data source and depth**: 1-minute bars come from Zerodha's historical endpoint through `market.minuteBarsBetween`. The code assumes Zerodha keeps about 60 days of 1-minute bars (`analysis/service.js:40` `LAB_DAYS = 60`; `trading/service.js:567` `since = now − 58 days`; comment `market/service.js:984`). The 60 days is the code's own assumption (inferred; I have not verified Zerodha's retention rule). A trade older than that gets no replay; if its snapshot was not built while the bars existed, it is `unmeasured` forever (`snapshot.js:72`).
- **Intraday only**: trips entered and exited on different days are never replayed (`lab.js:224, 246`); the journal's `excursions` are further limited to closed NSE trips (`service.js:568`), at most 60 per call.
- **Equity only**: an F&O or other-segment symbol is looked up as an NSE instrument; if the symbol is not found the bars fail and the trade is "counted without the replay" (`service.js:371-373`, `580`). The charges model is also equity only (3.6).
- **Bars are 1-minute OHLC**: the best moment is the bar's high/low, within-minute order of high and low is unknown, and the stop-before-target tie rule is a cautious convention (`lab.js:78-79`). Bars are not adjusted for splits or bonus issues (inferred; nothing in scope adjusts).
- **Time labels**: a bar stamped 09:15 covers 09:15–09:16; the replay compares `b.t ≥ entryAt − 60 s` and `b.t ≤ exitAt`, so the bar that contained the entry is included, and the bar containing the exit is included only if it started before the exit (`lab.js:112`).
- **The "morning margin" for the daily limits** is reconstructed from the day's closing equity minus the net result (`service.js:327-330`), not read in the morning, so after-the-fact flags `afterStop` and `afterTarget` can differ slightly from what the goal showed live.
- **No look-ahead inside the coach replay**: each coach call receives only `day.slice(0, i + 1)` bars, but the memory seed and the "best price" are rebuilt from bars up to that point only (`exitcoach.js:375`).
- The Level Book, the predictor and the level learner use the stored 5-minute year (`robot_history`), not the 60-day 1-minute bars (3.12).

### 3.15 Proof: can any path place, change or cancel a real order without a person?

The three verbs reach Zerodha in one place, `KiteBroker` (`broker.js:251-264`), only from `TradingService` (`service.js:830, 867, 874, 892, 907, 918, 945`). Safety layers, in the order a request meets them:

| # | Layer | Where | What it does |
|---|---|---|---|
| 1 | Signed-in role | `requireTrader` (`routes.js:21-27`, per-person in `accounts.js`) | only the owner/superadmin or a person with their own Zerodha account |
| 2 | Rate limit | `limiter(60, 60 s)` on the six write routes (`routes.js:64-70`) | 60 writes a minute per limiter key |
| 3 | Trading switch | `_requireOn` (`service.js:589`) | off by default; every write refuses with 423 |
| 4 | Explicit confirm | `confirm === true` (`EXIT ALL` literal for exit-all), `clientRef` 8–64 chars, 2-minute idempotency (`service.js:665-679`) | cancel needs only `clientRef` |
| 5 | Form checks | `_form` (`service.js:594-635`) | exchange, product, type, tick-less price, market protection |
| 6 | Risk guard | `_guard` (`service.js:317-324`, `risk.js`) | refuses **opening** orders on a locked day, over the order cap, over the open-position cap; exits always pass |
| 7 | Per-order limits | `_limits` (`service.js:653-662`) | max quantity 5,000 and max value ₹5,00,000 by default; skipped for reducing orders |
| 8 | Daily goal | `discipline.js` | reminders only; with `applyToGuard` it feeds layer 6 (`service.js:306-314`) |
| 9 | Pre-trade preview | `preview` (`service.js:705-756`) | margin, charges, the four checks and nudges; **advisory: place does not require a preview first** |
| 10 | Audit | `_audit` (`service.js:350-359`) | successful and broker-refused orders are logged; desk refusals are not |

**Answer from the code.** Inside `server/trading`, `robot` and `analysis` there is **no timer, scheduler, AI call or listener that calls `place`, `modify`, `cancel`, `exit`, `exitAll` or `sellHolding`**: the only callers in these folders are the six HTTP handlers (`routes.js:65-70`). I searched the whole of `server/` (non-test) for those verbs on the trading service: the only other callers are in `server/whatsapp.js:568, 574, 580`.
That module (outside my scope; I read only the lines around the calls) lets the owner's own phone number send `BUY/SELL …`, `EXIT SYMBOL`, `EXIT ALL` and `TRADING ON`; each command is parked as a pending action with a random 6-digit code valid for 2 minutes and executes only after the sender replies `YES <code> <PIN>`; three wrong PINs lock it for 30 minutes (`whatsapp.js:538-558`); it is available only when "Allow trading from WhatsApp" is switched on (`whatsapp.js:498`), and a typed `TRADING ON` can turn the switch on (`whatsapp.js:564`). So this path needs a person with the phone and the PIN, but not the web page. The lead should have the WhatsApp reader confirm the sender-number check (`whatsapp.js:264`) and how the PIN is stored.
The paper robot, the exit coach, the exit-level AI check and the daily goal produce **advice, reminders and paper trades only**: `robot/engine.js` and `robot/service.js` do not import the broker or trading service, and `exitcoach.js` and `exitlevels.js` are pure functions. The AI folder reaches positions only as plain data (`routes.js:72-80`) and cannot reach `TradingService` (header of `service.js:19-20`, not independently verified by me beyond the grep above).
**Two things that act without a click on this page**, both limited to *state*, not orders: (a) `riskStatus()` can write a risk lock by itself when it is evaluated (on a page read of `GET …/risk` or while checking an opening order, `service.js:136-146`), and the discipline watcher can switch the guard on and write the day's stop/target into it when `applyToGuard` is on (`service.js:306-314`); (b) "I'm done for the day" (`collectChoice`) locks new orders until tomorrow. All of these can only make the account harder to trade, never place an order.
**Caveat**: the server cannot tell a click from a script. A signed-in session (or a stolen cookie) can call the six routes directly with `confirm: true`; the switch, limits and guard are the only barriers.

## 4. Interfaces

### 4.1 HTTP routes — trading (`server/trading/routes.js`, mounted by `app.js:116`)

Guards: `requireTrader` = signed in as the owner/superadmin on the site's Zerodha connection, or a person the owner enabled with their own Zerodha account (`req.trading` is their own `TradingService`, chosen from the session, `routes.js:5-10, 21-27`); `requireSuper` = superadmin only.
Every handler goes through `wrap` (`routes.js:30-43`): `TradingError`/`UploadError` → its status and `{ error: code, message }`; `AiError` → its status; `KiteError` → 502 `kite_error`; any error with a 4xx `status` is passed on; anything else → 502 `upstream`.

| Method · path | Guard | Handler | Response |
|---|---|---|---|
| GET `/api/admin/trading/status` | trader | `status()` `service.js:98` | `{ enabled, changedAt, changedBy, limits, protection, connected, user, updates[20], streaming, risk, riskLock }` |
| GET `…/summary` | trader | `summary()` `service.js:458` | `{ at, errors, funds, positions, holdings, orders, trades, status, squareOff }` (also ingests trades into the journal) |
| GET `…/funds`, `…/positions`, `…/holdings`, `…/orders`, `…/trades` | trader | `service.js:437-451` | one Zerodha read each |
| GET `…/orders/:id/history` | trader | `orderHistory` | `{ history }` |
| GET `…/audit` | trader | `audit(150)` | last 150 audit lines, newest first |
| PUT `…/switch` | trader | `setSwitch` | status |
| PUT `…/limits` | trader | `setLimits` (qty 1–1,000,000; value ₹1,000–₹10 crore) | status |
| POST `…/preview` | trader, 120/min | `preview` | `{ order, margin, charges, available, enough, value, reduces, checks[], ok, nudges[] }` |
| POST `…/orders` | trader, 60/min | `place` | `{ orderId, variety, repeated? }` |
| PUT `…/orders/:variety/:id` | trader, 60/min | `modify` | `{ orderId }` |
| DELETE `…/orders/:variety/:id` | trader, 60/min | `cancel` | `{ orderId }` |
| POST `…/exit`, `…/exit-all`, `…/sell-holding` | trader, 60/min | `exit`, `exitAll`, `sellHolding` | order id, or `{ results[], ok }` |
| GET/POST `…/coach` | super (POST 30/hour) | `ai.coach.list/read` with the owner's `trading.summary()` | AI reading of positions (AI) |
| GET/PUT `…/risk` | trader | `riskStatus` / `setRisk` | `{ config, lock, standing }` |
| GET/PUT `…/discipline` | trader | `disciplineStatus` / `setDiscipline` | goal standing / `{ config }` |
| GET `…/greendays` (120/min), POST `…/collect` (60/min) | trader | `greenDays` / `collectChoice` | history; `{ choice, pnl, pledge, locked }` |
| GET `…/stream` | trader | SSE (see 4.5) | event stream |
| GET `…/journal` | super | `journalView` + `analytics` + `returns` + `capital` | stats, trips (last 500), analytics, returns |
| GET `…/journal/days` | super | `journal.days` (≤ 3 years) | days with trades |
| GET/POST/DELETE `…/journal/capital[/:id]` | super (60/10 min) | capital ledger | `{ capital }` |
| PUT/DELETE `…/journal/manual/:date` | super (120/10 min) | `setManualDay` / `removeManualDay` | day record |
| GET/POST/DELETE `…/journal/other[/:id]` | super | other credits and debits | list |
| GET `…/journal/periods`; POST `…/journal/capture` (20/10 min); GET `…/journal/snapshots` | super | `periods`, `capture.tick({force})`, `snapshots` | period table; capture status |
| POST `…/journal/retro`; GET `…/journal/retros[/:id]`; DELETE `…/journal/retros/:id` | super | retrospective (saved, 30 kept) | record |
| PUT `…/journal/account-since`; POST/DELETE `…/journal/views[/:id]` | super | settings | value |
| POST `…/journal/upload`; PUT `…/journal/upload/:id/:index` (raw body ≤ 3 MB, 400/10 min); POST `…/journal/upload/:id/finish` and `/finish-console` | super | `JournalFiles` | import result (tradebook, ledger or P&L statement) |
| GET `…/journal/charges`; POST `…/journal/charges/refresh` (20/10 min) | super | `chargesStatus`, `refreshCharges` (up to 8 × 100 orders) | counts |
| GET `…/journal/pnl`; POST/DELETE `…/journal/pnl/:key/apply` | super | `pnlCompare`, `applyPnlMatch`, `removePnlMatch` | comparison |
| GET `…/journal/reconcile`; POST `…/journal/reconcile/apply`; DELETE `…/journal/reconcile/:date` | super | ledger reconciliation | rows |
| GET `…/journal/files[/:id]`; POST `…/journal/files/:id/reimport`; DELETE `…/journal/files/:id` | super | kept files (download is an attachment) | file / list |
| POST `…/journal/import` (text ≤ 8 MB) | super | `importCsv` | import result |
| PUT `…/journal/tags` | super | `setTags` (key must match `^[A-Z]{2,4}:[A-Z0-9&._-]{1,40}:\d{10,14}$`) | tags |
| POST `…/journal/excursions` (20/hour) | super | `excursions` (reads Zerodha 1-minute bars) | `{ done, failed, left }` |
| GET `…/journal/reviews`; POST `…/journal/review` (20/hour); POST `…/journal/review/:id/rule` | super | `ai.journalReview` (needs ≥ 5 closed trades) | AI review (AI) |

Also in `app.js` (outside this scope, noted for the lead): `GET /api/admin/trading/live` serves `liveBook.view()` (`app.js:1193-1197`).

### 4.2 HTTP routes — paper robot (`server/robot/routes.js`, all `requireSuper`)

`GET /api/admin/robot` (240/min) → `board()`; `GET/PUT …/robot/settings` (PUT 30/10 min: `on`, `withAi`, `capital` ₹10,000–₹100 crore, `riskPct` 0.1–1) ; `GET …/robot/days` → `{ days, summary }`; `GET …/robot/day/:date`; `GET …/robot/compare/:date[?refresh=1]`;
`GET …/robot/learning`; `GET …/robot/levels[?symbol=]`; `POST …/robot/improve` (10/hour, body `date`) → runs the corrections for a session; `GET …/robot/history`; `GET …/robot/predictor`; `POST …/robot/learn` (10/hour); `POST …/robot/study` (6/hour; starts a background job); `POST …/robot/reset-rules` (10/hour).

### 4.3 HTTP routes — Trade Analysis (`server/analysis/routes.js`, all `requireSuper`)

`GET/PUT …/analysis/settings`; `GET …/analysis/days[?from&to]`; `GET …/analysis/analytics`; `GET/PUT/DELETE …/analysis/day/:date`; `POST …/analysis/day/:date/ai` (20/hour); `GET …/analysis/lab/:date[?refresh=1]` (60/min); `GET …/analysis/lab` (period); `GET …/analysis/compare/:date`;
`GET …/analysis/snapshot/:date`, `GET …/analysis/snapshots`, `GET …/analysis/outcomes[?outcome&symbol&from&to]`; `GET/POST …/analysis/learnings`, `PUT/DELETE …/analysis/learnings/:id`; `GET …/analysis/retro[?from&to&only]`; `POST …/analysis/retro/ai` (20/hour; body may name `provider` and `model`).

### 4.4 Schedulers and timers in scope

| What | Where | Interval |
|---|---|---|
| Live book loop (base read, keep-alive subscription) | `livebook.js:160` | every 2 s; base read every 15 s in market hours / 60 s outside, only while a page watches or the goal is on; extra reads 0, 1.5, 5 s after an order update |
| Live book push | `livebook.js:328-342` | at most every 250 ms |
| Trading stream keep-alive comment | `routes.js:398` | 15 s |
| `disciplineStatus` cache | `service.js:187` | answer reused 5 s |
| Day-record writes of the daily goal | `service.js:251-259` | at once on a new best, else ≥ 60 s apart |
| Idempotency keys | `service.js:44` | forgotten after 2 min |
| Paper robot tick | `robot/service.js:966-975` | every 5 s (09:15–15:31 session, after-close duties, `_learnAuto` every call but throttled to once per 30 s) |
| Robot frames | `service.js:58` | every 15 s per open position; state saved ≤ every 30 s |
| History sync | `history.js:109` | 450 ms between Zerodha calls; failed stock retried ≤ 3× 10 min apart |
| Trade Analysis tick | `analysis/service.js:622-628` | every 60 s; sweep for missed days/labs/snapshots once an hour; capture 15:45–23:30 IST, 10 min retry, 4 tries |
| Upload parts waiting | `uploads.js:21` | dropped after 30 min |

Timers started by other modules that call into this scope (the discipline watcher `discipline-watch.js`, the journal capture `journal-capture.js`) are outside it.

### 4.5 Live (SSE) events and topics

None of these three folders publishes a `live.js` topic or reads an environment variable (searched `server/trading`, `robot`, `analysis` for `process.env` and `publish(`: no match). Saves to documents publish their topics through the app's `watchDocs` (`app.js:672`).
The trading stream `GET /api/admin/trading/stream` (`routes.js:386-407`) sends events: `hello` (status, once), `order` (an order update from Zerodha's socket), `book` (live book), `goal` (daily-goal standing), `status` and `notice` (`service.js:382-403`); it sends `retry: 3000` and a comment every 15 s.

### 4.6 Collections and files read or written

`store.data.trading` (the app store: switch, limits, protection, `risk`, `riskLock`, `discipline`, `disciplineDay`, `dayHistory` ≤ 1,500 days); `trading/audit` (append log); `trading/journal.json` (tags, excursions, imports, captured days, capital, manual days, other entries, ledger days, charge fixes, P&L references ≤ 24, Kite charges per order, views ≤ 40, retros ≤ 30); `journal_fills` (one record per fill ≤ 300,000);
`trading/pnl-snapshots.json` (800 days); `trading/journal-files.json` + `journal_files` (MongoDB) or `data/journal-files/<id>` (files); `robot/state.json`, `robot/index.json`, `robot/day-YYYY-MM-DD.json` (90 kept), `robot_trades`, `robot_days`, `robot_study` (120 kept), `robot_history`, `robot/predictor.json`; `analysis/days`, `analysis_snapshots` (800), `analysis_outcomes`, `analysis_learnings`, `analysis/lab` (120 days), `analysis/retro-ai` (24).
`market/index-snapshots.json` is read as a fallback NIFTY 100 list (`robot/service.js:44`).

### 4.7 Environment variables

None are read in these folders. Keys and access tokens arrive through `market.kiteAuth()` (`service.js:411-420`); the static-IP rule for API orders (since 1 April 2026) is stated in a comment (`broker.js:19-20`) and is not checked in code.

## 5. Calculations, indicators, signals, scores and predictions

All formulas, lookbacks, thresholds and weights are given inline in section 3 next to the code that uses them. The index:

| Item | Where | Section |
|---|---|---|
| Round trips, P&L, win/loss, profit factor, expectancy, drawdown, streaks | `journal.js:529-787` | 3.6 |
| Charges model (rates, three correction layers), reconciliation | `journal.js:655-677, 228-377, 1149-1342` | 3.6 |
| Returns on principal, Sharpe, Sortino, drawdown, Calmar, annualisation | `returns.js:81-180` | 3.6 |
| Periods, financial years | `journal.js:461-521, 1626-1679` | 3.6 |
| Health score, retrospective rules | `retro.js:128-399` | 3.6 |
| Live book re-pricing | `livebook.js:43-96` | 3.2 |
| Risk guard, daily goal, green days | `risk.js`, `discipline.js`, `greendays.js` | 3.3–3.5 |
| Exit coach pressure and stop | `exitcoach.js:95-355` | 3.7 |
| Level map, touch odds, AI check, level learner | `exitlevels.js`, `levellearn.js` | 3.8 |
| Paper robot gate, size, exits, outcome class | `engine.js` | 3.10 |
| Corrections and their check | `improve.js` | 3.11 |
| Level Book, predictor, their out-of-sample skill | `levels.js`, `predict.js` | 3.12 |
| Execution Lab, what-if exits, flags, score; snapshot classes; learnings | `lab.js`, `snapshot.js` | 3.13 |

**Determinism.** Most files are pure functions of their inputs. Clock use: services take an injected `now()` (default `Date.now`) everywhere. `Math.random` appears only for ids (`analysis/service.js:468`); `crypto.randomBytes` for record ids in the journal. Orderings: ties are broken by id (`journal.js:534`) or by insertion order; floating-point sums are rounded to two decimals at each trip (`r2`), so period totals are sums of rounded trip values (small drift versus Console is expected and handled by the corrections).
**Time zones.** Every calendar day is IST by adding 5.5 hours to the UTC millisecond and reading the UTC fields (`IST = 5.5 × 3600 × 1000`, repeated in at least eleven files). Zerodha timestamps without an offset are read as IST (`journal.js:43-46`, `history.js:38-42`). Pre-open (09:00–09:08) is not modelled in the lab (bars start 09:15) or the robot (entries from 09:30).
**Session handling.** The broker square-off comes from `market/session.js` (3:12 PM for closing-auction stocks since 3 Aug 2026, else 3:15 PM per the code comments), used by `exitcoach.js`, `exitlevels.js`, `lab.js`, `robot/engine.js` and `robot/levels.js`; the journal's intraday MIS flag is not tied to it. **Holidays:** the journal's "yesterday" and returns weekday list, `robot/history.js:92`, `predict.js:161` (`nextWeekday`), and the default `isHoliday` of the robot and the Day book all assume every weekday is a trading day; circuit limits appear only as a 2% nudge (`service.js:785-786`); expiry-day behaviour is not modelled in any rule here (expiry dates are only labels in the Retrospective).
**Look-ahead and survivorship.** No look-ahead found in the level learner (levels are read as they stood, `levellearn.js:115-162`), the Level Book (walk-forward, `levels.js:292-340`) or the predictor (counts updated after each session is predicted, `predict.js:222-236`). The Execution Lab is hindsight by design (3.13). **Survivorship bias, verified:** the Level Book and predictor study today's NIFTY 100 list over the whole stored year (`robot/service.js:575-583`, `history.js:170`), so stocks that left the index are absent and stocks that joined are included for periods before they qualified.
**Sample-size honesty.** The corrections' revert test uses ≥ 6 trades; the retrospective needs ≥ 3 trades per group; the predictor and Level Book state their sample sizes. None applies a multiple-comparison correction across the many patterns tested.

## 6. External dependencies

- **npm packages imported in scope:** none from `node_modules`. Only Node built-ins: `node:crypto` (`journal.js`, `uploads.js`, `analysis/service.js`), `node:fs` and `path` (`uploads.js`, `service.js`), `node:events` (`livebook.js`), `zlib` (`history.js`). `express` is imported in `trading/routes.js:15` (for `express.raw` and `express.text`). The `.xlsx` reader is the repository's own `server/xlsx-reader.js`.
- **Third-party endpoints (Zerodha Kite Connect v3, `API` from `market/kite.js`):** `GET /user/margins`, `/portfolio/holdings`, `/portfolio/positions`, `/orders`, `/orders/:id`, `/trades`; `POST /margins/orders`; `POST /charges/orders`; `POST|PUT|DELETE /orders/:variety[/:id]` (all in `broker.js`); `historical` candles (5-minute and 1-minute) through the market service (`history.js:187`, `robot/service.js:625`, `market/service.js:989`). Request header `Authorization: token <apiKey>:<accessToken>`, `X-Kite-Version: 3`, 15-second timeout, one queue with a 110 ms gap (`broker.js:185-201`).
- **Internal services used:** the market service (login state, quotes, derivatives list, ticker, historical bars, index list), `server/market/session.js`, `server/alert-watch.js` (`nseOpen`), `server/ai/*` (coach, journal review, day review, robot coach, retro desk, spend guard), `server/docs.js`.
- **Environment variables:** none read here (see 4.7).

## 7. Observations for later phases

Nothing below was acted on.

### (a) Dead or unused code

- verified: `SQUARE` constant exported from `robot/engine.js:31, 345`; no other file uses it (grep `\bSQUARE\b` outside `analysis/lab.js`, which has its own local function of the same name, `lab.js:35`).
- verified: `retro.retrospective` accepts a `deep` argument and returns `deepDays` (`retro.js:152, 397`); the only caller never passes it (`journal.js:1720`).
- verified: `server/trading/xlsx.js` is a three-line re-export kept for old imports (`xlsx.js:3`); only `journal.js` and tests use it.
- suspected: the legacy `OLD` ranges and the plain `POST …/journal/import` route (`routes.js:104, 349-362`) are superseded by the period ids and the chunked upload; whether any page still calls them was not checked (front-end reader).
- verified: `analysis/service.js` `settings().auto` is always `true` and `setSettings({ auto })` is stored but ignored (`service.js:97, 102, 586`).

### (b) Duplicated logic

- Two different functions both named `compareDay`: `robot/compare.js:83` (robot vs trader) and `analysis/compare.js:86` (today vs own history); two `ACTION` tables of habit rules (`robot/compare.js:26` `ANSWER`, `analysis/compare.js:36` `ACTION`).
- Previous-day levels and floor pivots are computed three times: `exitlevels.js:176-185`, `levellearn.js:91-96`, `robot/levels.js:78-82` (plus `robot/predict.js` feature buckets from the same day rows).
- VWAP is computed in `exitcoach.js:69-78` (`vwapOf`), `lab.js:65-75` (`vwapAt`), `robot/levels.js:133-138` and `levellearn.js:215-217`; RSI in `exitcoach.js:50-67` and in `market/tape` (imported by `levellearn.js:28`); 5-minute folding in `exitlevels.js:85-98` (`fiveMinute`) and `market/tape` `fold`.
- Square-off minute resolved in four places: `exitcoach.js:44`, `lab.js:35`, `robot/engine.js:33-36`, `robot/levels.js:61-69`.
- Day P&L from positions (Σ m2m else pnl) in `service.js:132`, `discipline.js:77`, `livebook.js:82`.
- The intraday brokerage rule is applied in `journal.js:602-610` but the paper robot's `costOf` bypasses it (`engine.js:99-104`), and the Level Book uses a flat 0.1% (`robot/service.js:642`): three cost models for "intraday charges".
- Definitions of a "win" differ: `net > 0` in `journal.js:716, 721`, `pnl > 0` (before charges) in `analysis/day.js:192`, `net > 0` in the lab and outcomes.
- The "no entry" windows differ: robot 09:30–14:30 (`engine.js:45-46`), Day book 09:30–14:45 (`day.js:97-98`), Lab flags before 09:20 and after 14:45 (`lab.js:263-264`), order-ticket nudge 09:15–09:30 and after 14:45 (`service.js:789-799`).

### (c) Redundant or overlapping calls and polling

- verified: `place` can make up to five Zerodha reads before the order (`_guard`→`_reduces` positions [+ holdings] → `riskStatus` positions + orders → `_limits` → `_reduces` again twice, `service.js:317-324, 638-662`), each through the 110 ms queue.
- verified: `journalView` reads Zerodha `/trades` on every `GET …/journal` (`service.js:549-560`); `summary()` ingests trades on every call (`service.js:476`); the Day book's `closedTrips` does the same on every lab, snapshot or compare request (`app.js:341-347`); and the capture timer ingests again: four paths for one read.
- suspected: the live book's 2 s loop plus the 15 s base read, the discipline watcher and `fresh()` can read positions three ways within seconds; they share one in-flight read only inside `LiveBook.refresh` (`livebook.js:253-258`) and `disciplineStatus` (`service.js:184-197`).
- suspected: `HistoryStore.record(symbol)` scans `docs.items(TABLE)` for each symbol (`history.js:121-127`); in `_study` it is called for every stock (`robot/service.js:620-622`), so each call may load all packed records (about 150 KB × 100 stocks) again.
- verified: `PaperRobot.learning()` and `levels()` rebuild the whole walk-forward skill series on every request (`service.js:922-923, 945`), each iteration rebuilding the book from all prior sessions (`levels.js:292-299`): quadratic in sessions, and the page polls them (limit 120/min).

### (d) Correctness bugs and risks

1. **Value limit can be skipped (verified).** For a MARKET or SL-M order the value limit is checked only when the client sends `refPrice`; without it only the quantity limit applies (`service.js:658-659, 829`).
2. **`modify` bypasses the value limit and the guard (verified).** It checks only `quantity ≤ maxQty` (`service.js:846-850`); the risk guard applies only on a locked day (`service.js:862-866`); a LIMIT can be turned into MARKET.
3. **Duplicate-click protection is memory-only (verified).** The `_refs` map is lost on restart; a retry after a restart can place a second order (`service.js:75, 665-679`). Cancel needs only a `clientRef`, no `confirm` (`service.js:870-875`).
4. **Desk refusals are not audited (verified)** although the header promises it (`service.js:17` vs `824-829`); only broker-level outcomes are logged.
5. **The risk guard sees only orders sent through this app (verified by design)**: it cannot stop orders placed in the Kite app; it counts executed orders from any app (`service.js:134`) but blocks only its own. The loss limit is evaluated only when something asks (`service.js:136-146`); there is no watcher in scope.
6. **Prices are not tick-checked (verified)**: only rounded to 2 decimals (`service.js:616, 620`), so a price off the tick fails at Zerodha, not at the desk. `exit` ignores `input.variety` and always sends `regular` (`service.js:891-892`), so closing a position with an AMO is not possible; `exitAll` sends one market order per position with no freeze-quantity slicing (`service.js:915-923`) and a position over 1,000,000 shares fails `_form`.
7. **Delivery trades from a Console file without a product column are priced as MIS (suspected).** `chargeQueue` sends `product: o.product || "MIS"` and `order_type: "MARKET"` to Zerodha's charge calculator (`journal.js:1042`), so STT and stamp duty for a delivery sale would be those of an intraday order; the signature (`journal.js:302`) does not catch the mismatch because it includes the same blank product.
8. **Intraday flag from dates, not product (verified).** `intraday` = entry day equals exit day (`journal.js:622`); a CNC buy and sell on the same day gets intraday STT and no DP charge, an MIS carried overnight (not squared off) gets delivery rates. MIS and CNC of one stock are merged into one stream of trips (`journal.js:535`).
9. **F&O, currency and commodity trades are costed at 0 (verified, `journal.js:657`)**, so the journal's net and returns are overstated for any such trade; the Kite-charges layer can fix them only after `refreshCharges` runs.
10. **Returns are not time-weighted or compounded (verified)**: a period's return is the sum of monthly percentages on a mean-principal base (`returns.js:101-104, 141-157`); holidays count as zero-return days in volatility and Sharpe (`returns.js:93`); the drawdown is on the sum of percentages. Fine as a summary, not comparable to a published return.
11. **Inconsistent curves (verified):** `retro.deeper` day nets and drawdown exclude `other` credits and debits and use re-estimated charges (`retro.js:49, 63-66`) while `stats()` includes them (`journal.js:731`), so the same period shows two different equity curves.
12. **Paper robot reads one price per tick (verified)**: stops and targets are tested only on the price seen every few seconds. A stop fills at the worse of the price seen and the stop less 0.03% (`engine.js:229-233`), which is sensible; but a spike through a target that reverses between two ticks is never seen (a missed win), and a target fills at the target price less 0.03% even if the price seen was already beyond it (`engine.js:239, 245`: `t1 × (1 − dir × slip)`), which is slightly conservative on a gap. The net effect on results is unclear (inferred). No queue position or partial fill is modelled (the file header says so).
13. **Self-correction can chase noise (suspected)**: a correction is judged on ≥ 6 trades against an in-sample average (`improve.js:226`); many hours, sides and symbols are tested daily (`improve.js:83-96`), so some "losing hours" will appear by chance. A change is undone after 5 sessions, and the same part is blocked for 5 sessions (`COOLDOWN`), so the rulebook can oscillate.
14. **Survivorship bias in the Level Book and the predictor (verified, see section 5).**
15. **Holiday blindness (verified):** `expectedSession` and `needs()` (`history.js:92-102, 164-180`) expect a session every weekday; on a holiday every stock stays "stale", so the learner and the 30-second `_learnAuto` loop repeat top-up reads (bounded by the 3-tries-an-hour rule, `history.js:173`).
16. **Green-days mixes bases (verified):** the live peak (open positions included, before charges) can replace the trade-based peak while the end of the day stays the trades' net after charges (`greendays.js:65-71`, `service.js:258`), so "gave back" can look larger than it was.
17. **"Collect → done" leaves the guard enabled (verified, `service.js:289-291`):** the lock ends with the IST day but `risk.enabled` stays true with whatever limits were there (possibly all zero, which is harmless).
18. **Day book tries on exchange holidays (verified)**: `isHoliday` defaults to never (`analysis/service.js:73`); the app may inject a real one (not checked).
19. **A signed-in person with their own Zerodha account may switch their own trading on** (`routes.js:56` uses `requireTrader`) although the header comment says "only the superadmin can turn it on" (`service.js:9`): the comment is outdated or the behaviour is a drift (verified mismatch; each person has their own service, inferred from `routes.js:28-29`).

### (e) Performance risks

- verified: every journal read walks all fills: `_fillsList()` returns every item (up to 300,000), `add()` builds a `Set` of all ids on each ingest (`journal.js:952`), `zerodhaDay` scans all fills (`journal.js:1499`), `periods()` calls `R.compute` for every month (`journal.js:1676`); the memo is keyed by `_ver` and fill count (`journal.js:1451`) but `_load()` reads the whole journal record on every call.
- verified: `levellearn.studyDay` slices the whole day for each bar (`levellearn.js:143-147`, `fold(day.slice(0, i), 5)`): quadratic per stock-day, repeated nightly across the NIFTY 100 and 60 days.
- verified: `predict.buildSamples` calls `featuresFrom(rows.slice(0, i))` for each session (`predict.js:141-142`): quadratic per stock; the whole predictor is rebuilt from scratch each time (`service.js:763-795`) on the main thread (the server comment says it yields only between stocks).
- suspected: `trading/audit` is an append-only log with `tail(…, 150)` on read; the file store reads the whole file for a tail (`docs.js:114`, not read in full), so the log can grow without bound.
- verified: robot day files hold up to 2,400 frames per trade and 400 decisions; 90 are kept (`service.js:58-62`); `robot_trades` records are never trimmed.
- verified: SSE `book` events carry every position at most four times a second per open page (`livebook.js:328-342`).

### (f) Security concerns

- verified: the three trading verbs are guarded by role + switch + confirm + guard + limits, but nothing outside the browser session proves a human intent (3.15); a stolen session cookie can place orders if the switch is on.
- verified: WhatsApp can turn the trading switch on and place orders with a typed code and a 4–8 digit PIN (`whatsapp.js:498, 538-565`); the strength of the PIN hash and the sender check are for the WhatsApp reader.
- verified: tradebook files are written to `data/journal-files` with mode 0600 or to MongoDB; the download sets `Content-Disposition: attachment` with a sanitised name (`routes.js:226, 330-333`); upload names must end in `.csv`, `.xlsx` or `.txt` (`uploads.js:48`).
- verified: the AI `coach` route sends account figures (symbols, quantities, prices) to an external model (`routes.js:75-80`); the Day book and Retrospective send only the desk's own aggregated figures (`service.js:643-670` comment: no prices, no account figures).
- suspected: the Idempotency key is global per service, not per user; a person with their own service has their own map (inferred).
- verified: the order's `tag` is a fixed `vptdesk` (`service.js:43`), so orders from this app are identifiable at Zerodha (not secret).

### (g) AI controls, buttons, model pickers and settings in scope

- **Trading coach** (`POST …/trading/coach`, `routes.js:75-80`): button-driven (30/hour); figures from the owner's account to `ai.coach.read`.
- **Journal review** (`POST …/journal/review`, `…/review/:id/rule`, `routes.js:372-383`): button-driven (20/hour); the AI proposes rules the owner can add.
- **Day book AI write-up**: `withAi` setting (default true, `analysis/service.js:88, 95-97`); automatic after 15:45 only through `wantAi` ("an ask the owner can allow", `service.js:185`); `POST …/day/:date/ai`.
- **Retrospective review**: starts **by itself** with NVIDIA's free models when none exists for the figures (`analysis/service.js:725-745`, retried after 30 min); `POST …/retro/ai` accepts `provider` and `model` (a model picker on the page; `service.js:759-769`).
- **Paper robot**: settings `on` (default **on**), `withAi` (default true); the AI review of the day may veto a proposed correction by id and cannot invent one (`service.js:506-514`); AI runs only when the AI guard allows automatic use (`autoAllowed()` or `clicked()`, `service.js:506`).
- **Settings and configuration screens served by these routes:** trading switch, per-order limits, market protection (stored, no route to change it in scope), risk guard rules, daily goal (twelve fields, `discipline.js:26-39`), robot settings and rulebook reset, Day book settings, capital ledger, account-opened date, saved journal views, manual days, other credits and debits, tradebook/ledger/P&L uploads, charge refresh, ledger reconciliation and P&L-statement correction, journal tags.

### (h) Features of doubtful value to a trader, and why

- Exit-coach points and the pressure bands are hand-set weights (3.7) with no calibration or record of hit rate in these files; the same is true of the health score's weights (`retro.js:140`) and the Day book's process score; they read as precise, but have no measured edge (suspected).
- Sharpe, Sortino and Calmar on fewer than a year of a discretionary trader's daily returns, annualised by 250 (`returns.js:143-176`), are noisy; the page warns only below 20 days.
- The robot's predictor and Level Book "graduate" on short out-of-sample runs (60 sessions, t ≥ 1.65; 15 sessions studied and 60 marked tests); with so many parameters and no correction for repeated looks, graduation can happen by luck.
- Green-days "what if you had stopped" is hindsight over closed trades and percentiles of the owner's own peaks (`greendays.js:110-125`); useful as a story, not as evidence of a rule.
- The touch-odds figure assumes a trendless random walk (`exitlevels.js:72-76`) on a day that already has a trend; it is used to throw out targets under 8% odds, which may remove the targets that matter on a trending day.
- The robot compares a one-day sample of its paper trades with the owner's real trades and prints "lessons"; the code says the sample is small (`compare.js:151`), but the lessons are still phrased per day.

---

Unread or not understood: the callers outside this scope that wire these classes (`app.js` sections, `accounts.js`, `journal-capture.js`, `discipline-watch.js`, `flight.js`, `learn.js`, `whatsapp.js` beyond the lines quoted) were looked at only through targeted searches. The scanner feed the robot depends on, Zerodha's 1-minute-bar retention rule, and the per-person service construction were inferred, not read.

