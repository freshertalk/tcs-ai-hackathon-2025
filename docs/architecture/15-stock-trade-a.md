# 15 — Trade workspace, first half (`src/admin/stock/trade/`, files A–J and all CSS)

Reader 15, second run (3 Dec 2026). Scope: the 13 `.jsx` files of `src/admin/stock/trade/` whose names start with A–J, their
tests, and all 16 `.css` files of the folder. Paths are relative to the repository root; `T/` is `src/admin/stock/trade/`.
Server files are named only where a browser figure is a server field; I did not deep-read them.

## 1. Purpose

This part of the Trade workspace is the trader's own-money area of DrishtiAI. It holds the **Positions & orders** page
(the Zerodha account on this site, with the master "trading switch" and every order form), the **daily goal** (target, stop
and profit protection, drawn in the top bar, as popups and as a card), the **"collect your profit" alert**, and the
**Journal** (round trips, profit and loss for any period, charges, returns on a principal, calendars, the green-days history,
the Console match, tags, an AI review, printing and CSV/JSON downloads). It also holds two Research helpers (the
direction card with automatic-research switches, and the intraday-plan table) and the print sheet used by the Retrospective.
Almost every money figure is made on the server from Zerodha's fills; the browser mostly formats, filters, pages and draws.
Where the browser does its own arithmetic this document gives the formula (sections 3 and 5). The AI controls in scope are
few, all on a click, and listed in section 7(g).

## 2. File inventory

Line counts from `wc -l`. "Importers" come from `grep -rnE "from ['\"]\./Name['\"]"` over `src/`.

| File | Lines | Role | Key exports | Importers |
|---|---|---|---|---|
| `T/Account.jsx` | 1059 | Positions & orders page and the Desk dock (`compact`) | default `Account` | `src/admin/stock/StockReport.jsx:28`; (`src/admin/AdminApp.jsx:36` imports a different `./Account`, the profile page) |
| `T/CollectGuard.jsx` | 406 | "Collect your profit" top-bar button + card | default `CollectGuard` | `StockReport.jsx:37` |
| `T/ConsoleMatch.jsx` | 472 | Match the journal with Zerodha Console files | default, `STATUS`, `resultSaid` | `src/admin/stock/analysis/DayBook.jsx:16` |
| `T/DailyGoal.jsx` | 463 | Daily-goal hook, chime, pill, bar, banner, card, chip | `useDailyGoal`, `chime`, `GoalPill`, `GoalBanner`, `DailyGoalCard`, `GoalChip` | `TradeContext.jsx:15`, `TopBar.jsx:21`, `StockReport.jsx:36`, `Account.jsx:18`, `LiveBoard.jsx:15`, `TradeAI.jsx:19` |
| `T/DayPrint.jsx` | 326 | A4-landscape print/PDF sheets for the Retrospective day table | default, `printSheets`, `pdfSheets` | `T/Retrospective.jsx:12` |
| `T/Direction.jsx` | 115 | Research direction card, automatic-research switches | `DirectionCard`, `AutoResearch` | `T/Research.jsx:10` |
| `T/GreenDays.jsx` | 200 | Journal → Green days | default | `T/Journal.jsx:27` |
| `T/IntradayResearch.jsx` | 243 | Research → Intraday research table | default | `T/Research.jsx:16` |
| `T/Journal.jsx` | 1069 | Journal shell (4 parts) and the Trades & analytics workspace (6 tabs) | default `Journal` | `StockReport.jsx:30` |
| `T/JournalCharts.jsx` | 567 | Hero, health gauge/rings, dashboard, Retrospective card, `useRetro` | `Hero`, `Dashboard`, `Retro`, `useRetro`, `Card`, `sPct` | `Journal.jsx:16` (`Card` and `sPct` have no other importer) |
| `T/JournalLedger.jsx` | 568 | Charges & taxes breakdown, month calendar, day panel, hand-entry form | `ChargesBreakdown`, `MonthCalendar`, `PARTS` | `Journal.jsx:23` |
| `T/JournalPeriods.jsx` | 856 | Period picker + saved views, period/FY/month tables, tradebook upload, history sources | `PeriodBar`, `PeriodTable`, `FyChart`, `MonthHeatmap`, `MonthTable`, `DayTable`, `UploadPanel`, `Sources`, `downloadCsv`, helpers | `Journal.jsx:15`, `JournalPro.jsx:11` |
| `T/JournalPro.jsx` | 511 | Sticky command bar, tab list, Returns tab + capital ledger, printable report | `CommandBar`, `TABS`, `ReturnsTab`, `PrintReport`, `downloadJson`, `principalNote`, formatters | `Journal.jsx:17`, `JournalCharts.jsx:9` |
| `T/CollectGuard.test.js` | 122 | 7 tests: rules, no auto-open, Esc/outside press, slot, carry-on wait, done, green-days text | | jest |
| `T/ConsoleMatch.test.js` | 173 | 9 tests (status list, correct, undo, upload order, statements, hide, charges refresh) | | jest |
| `T/DailyGoal.test.js` | 96 | 6 tests (pill, banner, snooze, card, strip height, soft popup 30 s) | | jest |
| `T/Journal.test.js` | 189 | 6 tests (periods table, period buttons, Day book, command bar/tabs/keys, capital ledger, trades list) | | jest |
| `T/JournalCharts.test.js` | 55 | 3 tests (hero, dashboard, retrospective sections) | | jest |
| `T/JournalLedger.test.js` | 89 | 3 tests (charges, calendar, hand-entered day) | | jest |
| 16 `.css` files | 10 925 lines in all (218 415 bytes) | see 3.14 | | see 3.14 |

No test exists for `Account.jsx`, `DayPrint.jsx`, `Direction.jsx`, `GreenDays.jsx`, `IntradayResearch.jsx`, `JournalPeriods.jsx` or
`JournalPro.jsx` under its own name (`Journal.test.js` exercises the last two through `Journal`). Search: `ls T/*.test.js`.

## 3. How each feature works today

Paths are relative to the repository root. `T/` is short for `src/admin/stock/trade/`.

### 3.1 Account.jsx — "Positions & orders" (the Zerodha account on this site)

**What it is.** One component, `Account({ compact, onOpen })` (`T/Account.jsx:449`), used in two shapes: the full page
(head card, sticky bar, switch bar, first-sight panels, four tabs, coach, goal card, risk guard, activity log) and
`compact` (the Desk's dock: tables only, own tab row, `T/Account.jsx:630-644`). When there is no trading context
(`useTrade()` returns nothing) it prints "Positions and orders are shown to the account owner (the superadmin) only"
(`T/Account.jsx:551`).

**Tabs** (`T/Account.jsx:36-41`): Positions, Holdings, Orders, Funds. The chosen tab is kept in `localStorage` key
`vpt.trade.tab` (`T/Account.jsx:42-52`, `457-464`). Only one tab's tables are rendered at a time (`T/Account.jsx:648`, `740`,
`803`, `966`).

**Data sources and refresh.**

| What | Endpoint / source | When | Cite |
|---|---|---|---|
| Whole account (positions.net, holdings, orders, trades, funds, squareOff, status, errors, at) | `GET /api/admin/trading/summary` | on mount; whenever `trade.version` changes; every 10 000 ms while the page is visible and on live topics `trading` and `market` (`everyVisible`) | `T/Account.jsx:467-480` |
| Positions at streamed prices | the live book store (`useLiveBook`, pushed by the server over the trading stream; `T/liveBook.js:27`) — replaces the summary's positions as soon as `book.available` and `book.positions` exist | every push ("four pushes a second" per `T/liveBook.js:4-6`) | `T/Account.jsx:486-488` |
| Live last prices for held/open NSE symbols and symbols with open orders (max 60 symbols, sorted) | `useLiveTicks(symbols, connected)` (analyzer) | stream | `T/Account.jsx:496-502` |
| 15-minute evidence reading per open NSE position | `usePositionEvidence(evList)` (analyzer/EvidenceCard) | hook-internal (other reader) | `T/Account.jsx:504-505` |
| Day quotes for stocks with a position or waiting order (max 40) | `useDayQuotes` (PositionDesk.jsx) | hook-internal | `T/Account.jsx:515-516` |
| Owner's exit coach rows | `useExitCoach(owner && connected && !compact)` | hook-internal | `T/Account.jsx:517` |
| NSE clock for the MIS square-off countdown | `useExchangeNow(15000)` — re-renders every 15 s | 15 s | `T/Account.jsx:518` |
| AI review of the book | `usePageReview("positions", { symbols })`, full page + connected only | hook-internal (review/PageAi) | `T/Account.jsx:511`, `625` |
| AI position coach readings | `GET /api/admin/trading/coach` once on mount of `CoachPanel`; `POST /api/admin/trading/coach` body `{ holdings: true }` on the "Ask the coach" press | click | `T/Account.jsx:359-372` |
| Activity log | `GET /api/admin/trading/audit` when the `<details>` is opened (every time it is toggled open) | toggle | `T/Account.jsx:1022` |

**Writes (all need the trading switch ON and Zerodha connected; `canTrade`, `T/Account.jsx:509`).**

- Switch: `trade.setSwitch(next)` (TradeContext, other reader). Turning ON asks in an inline `alertdialog`; turning OFF is
  immediate (`T/Account.jsx:65-75`, `98`, `122-136`).
- Order limits: `PUT /api/admin/trading/limits` with `{ maxQty, maxValue }`; the form's placeholders default to 5000 qty and
  ₹500 000 when status is missing (`T/Account.jsx:76-87`, `114`). The values are sent as strings from the inputs (`141`, `145`).
- Exit one position: `POST /api/admin/trading/exit` body `{ exchange, symbol, product, quantity, type, price?, confirm: true,
  clientRef }`; MARKET (with protection) or LIMIT; quantity must be 1…|position| (`T/Account.jsx:174-229`). `clientRef` is a
  UUID made once per dialog (`T/tradeMath.js:54-58`) so a double click cannot place twice.
- Modify an order: `PUT /api/admin/trading/orders/:variety/:id` body `{ type, quantity, price?, trigger?, confirm, clientRef }`
  (`T/Account.jsx:231-249`).
- Cancel an order: two presses; the first arms the button for 4000 ms, the second sends
  `DELETE /api/admin/trading/orders/:variety/:id` with `{ clientRef }` (`T/Account.jsx:535-549`).
- Exit all: `POST /api/admin/trading/exit-all` body `{ confirm: "EXIT ALL", cancelOpen, clientRef }`; the button is enabled only
  after the words EXIT ALL are typed; results are listed per order with "Sent is not filled" (`T/Account.jsx:287-350`).

**Arithmetic done in the browser** (formulas in section 5.1). In short: position P&L, day change %, holding value/P&L,
totals, the first-sight "book numbers", margin use, room against the risk guard, order statistics, order distance from
LTP, MIS minutes left. The headline "Total P&L" is NOT computed in the browser when the live book is on: it is `book.day`
(Zerodha's day M2M as the server computed it); otherwise it is the browser's `tot.posPnl` (`T/Account.jsx:507-508`).

**Failure / missing data.** A failed summary keeps the last data unless the error code is `not_connected`, in which case
data is cleared and the user is told to log in to Kite on the Trading desk (`T/Account.jsx:472`, `606-611`). Partial
failures arrive as `d.errors` and are printed as "Some parts could not be read" (`T/Account.jsx:646`). The "liveNote" says
which price source is in use: "P&L live with every price", "P&L as Zerodha reported at HH:MM", "prices streaming" or
"prices every 10 s" (`T/Account.jsx:568`). Nothing in this file checks whether the market is open; a closed market simply
shows the last figures.

**Tables.** Positions (Kite's columns: Product, Instrument, Qty, Avg, LTP, P&L, Chg, actions; `T/Account.jsx:671-730`),
Holdings (`749-797`), Open orders (`812-875`, with a "From LTP" column on the full page), Executed orders (`885-919`),
Trades (`929-958`), Funds as a definition list of 12 rows per enabled segment, equity and commodity (`968-998`).

### 3.2 DailyGoal.jsx — the daily goal on screen

**Where the numbers come from.** The server works out the standing (`server/trading/discipline.js:84-238`, `assess`) and the
browser only draws it. The file's header says the server checks every 15 seconds with no page open
(`T/DailyGoal.jsx:5-7`) and pushes each standing over the trading stream "every 5 seconds in market hours"
(`T/DailyGoal.jsx:70-71`) — both intervals are comments here, not code in my scope (inferred from comments).

**`useDailyGoal(enabled, onEvent, every = 60000)`** (`T/DailyGoal.jsx:76-126`): reads `GET /api/admin/trading/discipline`
on mount, then every `every` ms while visible and on topic `trading` (`123`). It also returns `push` so the trading context
can feed it stream pushes. A new standing that differs only in `pnl`, `progressPct`, `peak`, `at` keeps the old object when
the live book is available, to avoid redraws (`66-67`, `87-90`). Reminder events (`g.events`) seen at the first read are
not re-told; each later new event id triggers once: a Web Audio chime unless `vpt.goal.mute` is true (`99`), a desktop
`Notification` when permission is granted and the tab is hidden (`101`), and the caller's `onEvent` (`105`).

**Chime** (`T/DailyGoal.jsx:41-64`): sine tones 0.18 s apart, gain peak 0.16; danger = 660, 440, 660, 440 Hz;
success = 523, 659, 784 Hz; otherwise 880, 660 Hz; the audio context is closed after 1500 ms.

**Pieces.**
- `GoalPill` (`159-175`): top-bar pill "signed P&L / target" with a progress bar `clamp(progressPct, 0, 100)`. Uses
  `useLiveGoal` so the P&L follows the live book between server readings (`T/liveBook.js:42-52`: `pnl = round(book.day)`,
  `peak = max(goal.peak, pnl)`, `progressPct = round(pnl / target × 100)`).
- `GoalBar` (`129-154`): a line from −stop to +target; position of x is `clamp((x − lo)/(hi − lo) × 100, 0, 100)%`, with
  markers for zero, the floor and the day's best.
- `GoalBanner` (`185-287`): default variant `toast` raises one snack (key `daily-goal`, 30 000 ms, with "Open positions"
  and "Got it") when `show` is true and the alert key is not snoozed; it then writes a snooze of `repeatMin` minutes
  (default 10) to `localStorage` `vpt.goal.snooze` (`202`, `222-224`); a 30 s interval re-checks (`208`). `show` is true for
  states `giveback`, `red-after-green`, `stop-hit`, for `target-hit` while positions are open, for `near-target`, or when
  any position alert exists (`22`, `194`). With "Hide amounts" on, rupee figures in the popup are starred (`203`, `215-217`).
  Variant `strip` is the older full-width banner (sets CSS variable `--dg-h`, `240-258`); no caller passes
  `variant="strip"` outside the tests (see 7a).
- `DailyGoalCard` (`301-449`): the full card on the Positions page, with state badge, four figures, the bar, position
  alerts, today's reminders log, and the settings form (section 4.5). Saved with `PUT /api/admin/trading/discipline`
  (`318`).
- `GoalChip` (`452-463`): self-reading chip for pages outside the terminal; polls every 15 000 ms.

**Rules and numbers (server, shown here because the lead asked).** Defaults `server/trading/discipline.js:26-37`:
target 3 % of the morning's available margin, stop 1.5 %, protect profits from 1 %, keep at least 50 % of the day's best,
position giveback 50 %, position gain worth guarding ₹500, repeat 10 min, collect from 1 %. The base is opening balance +
collateral, else live net (`discipline.js:67-74`). States in priority order (`discipline.js:111-147`):
`stop-hit` (pnl ≤ −stop), `target-hit` (pnl ≥ target), `red-after-green` (protecting and pnl ≤ 0), `giveback` (protecting
and pnl < floor), `near-target` (pnl ≥ 0.8 × target), `protect`, else `ok`. `protecting = peak ≥ protectFrom`;
`floor = peak × keepPct/100` (`discipline.js:102-103`). Position alert: peak gain ≥ max(posMinGain, 0.1 × target) and gain ≤
peak × (1 − posGivebackPct/100); the suggested stop price keeps half the best gain, rounded to ₹0.05
(`discipline.js:161-172`). The settings form's min/max/step match the server's clamps (`T/DailyGoal.jsx:289-298` vs
`discipline.js:49-58`).

### 3.3 CollectGuard.jsx + collectRules.js — the "collect your profit" alert

**What it shows.** A small button drawn (by React portal) into the top bar's element `#cg-slot` (`T/CollectGuard.jsx:104-107`,
`195`), and — only after the button is pressed — a card (`<aside>`, not a dialog) portalled into the nearest `.adm` root
(`399-404`). Since 3 Dec 2026 it never opens by itself (`T/CollectGuard.jsx:1-7`; test `T/CollectGuard.test.js:48-62`).

**When the button exists** — `reasonOf(goal)` (`T/collectRules.js:31-39`), first match wins; null when the goal is
unavailable, disabled or `done`:
1. `pledge`: a pledge exists and `pnl ≤ pledge`.
2. `red`: `protecting` and `pnl ≤ 0`.
3. `giveback`: `protecting`, floor set, `0 < pnl < floor`.
4. `target`: `pnl > 0`, target set, `pnl ≥ target`.
5. `collect`: `pnl > 0` and `pnl ≥ collectFrom`.

`collectFrom`, `floor`, `target`, `protecting` come from the server standing (`discipline.js:99-103`, `150`, `218-222`);
`pledge` and `done` are added in `server/trading/service.js:219`. The goal passed in is refreshed with the live book P&L
(`useLiveGoal`, `T/CollectGuard.jsx:83`), so the reason can change on every tick. Note the browser rule for `collect` does
not require open positions, while the server's own `collect` reminder does (`discipline.js:151`).

**When the button pulses (`is-due`)** — `dueAgain(put, goal, reason, now)` (`T/collectRules.js:45-50`): true when nothing
was put aside, the day or the reason changed, the quiet time is over, the profit grew by at least
`max(500, 0.5 × collectFrom)` since it was put aside, or a quarter of the then-profit is gone (`pnl ≤ put.pnl × 0.75`).
The "put aside" record `{ day, reason, pnl, until }` lives in `localStorage` `vpt.collect.put` (`T/CollectGuard.jsx:22`,
`137-148`). Opening the card counts as "seen" for `repeatMin` minutes (default 10) (`187`); "Quiet for N min" does the same
(`391`). `dueAgain` is evaluated with `Date.now()` during render; a 5 s interval tick (`100-103`) forces the re-render.

**The card.** Today's P&L, the day's best with its IST clock, "₹X gone · Y % of the best left"
(`gone = max(0, peak − pnl)`, `goneShare = round(gone/peak × 100)`, `203-204`), a meter (section 5.3), one line picked at
random from 24 desk-written lines (`T/collectRules.js:3-28`, `Math.random` at `T/CollectGuard.jsx:183`), the owner's own note
(`goal.config.note`), and a folded "Think it through" block fed by `GET /api/admin/trading/greendays` (fetched once, the
first time the card opens; `119-128`): green-day counts, usual peak clock, trades after the best, carried-on record and up
to three example red days.

**Choices.**
- "Show my positions…" only navigates (`onPositions`), sends nothing (`347`).
- "I'm done for today" → `POST /api/admin/trading/collect` `{ choice: "done" }` (`351`); the server sets a risk-guard lock
  (`service.js:286`); the card then says the lock cannot stop orders placed in Zerodha's own app (`268`).
- "Carry on…" → a 10-second countdown (`WAIT_S = 10`, `23`, `130-134`) and, when in profit, a pledge prefilled with
  `floor(pnl × 0.7 / 100) × 100` (`220`), valid only if `0 < pledge < pnl` (`225`); then
  `POST …/collect` `{ choice: "continue", pledge }` (`374`). Test: pnl 4200 → pledge 2900 (`T/CollectGuard.test.js:99`).

It never places an order (`T/CollectGuard.jsx:13`, test `T/CollectGuard.test.js:114`).

### 3.4 GreenDays.jsx — Journal → Green days

Reads `GET /api/admin/trading/greendays` on mount and every 120 000 ms while visible / on topic `trading`
(`T/GreenDays.jsx:28-41`). Everything is computed on the server (`server/trading/greendays.js:55-137`); the browser only
filters and pages: filters "Given back" (kind red or half, the default), "Turned red", "Kept", "Every day"
(`T/GreenDays.jsx:16-21`); 40 rows per "Show more" page (`14`, `188-192`); the bar widths are scaled to the largest
`max(peak, |final|)` among the rows shown (`48`, `174-175`); shares are `round(n / green × 100)` (`47`). Only the newest 20
"when you were asked to collect" choices are listed (`130`).

Server rules (for the lead): a day is `never` if its best < min, `red` if it ended ≤ 0, `half` if it ended below half the
best, else `kept` (`greendays.js:40-44`); `min = max(100, posMinGain)` (`service.js:266`); the best is the running sum of
closed trades' net in exit order, or the daily goal's live peak when higher (`greendays.js:21-37`, `65-71`); the what-if
levels are the 25th/50th/75th percentile of green-day peaks rounded to ₹100, shown only with ≥ 5 green days
(`greendays.js:110-125`); today is excluded (`greendays.js:60`, `66`).

### 3.5 ConsoleMatch.jsx — "Match with Zerodha Console" (on the Day book)

**Data.** On mount and on every live `trading` topic it calls three endpoints in parallel
(`T/ConsoleMatch.jsx:206-220`): `GET /api/admin/trading/journal/reconcile` (ledger settlement per day vs the journal),
`GET /api/admin/trading/journal/pnl` (Console P&L statements vs the journal), and
`GET /api/admin/trading/journal/charges` (how many closed trades use Kite's own per-order charges; failure tolerated).

**Uploads.** Files are filtered by `CONSOLE_FILE` (from `consoleUpload.js`), sorted so names containing "ledger" go last
("a tradebook first, then a ledger", `229`), and uploaded one at a time with `uploadConsoleFile` (chunked upload, other
reader). The queue shows the newest 12 (`233`). `resultSaid` (`44-50`) turns each answer into a sentence.

**Actions.** `POST …/journal/reconcile/apply` with `{ days }` or `{}` for all fixable days (`246-257`);
`DELETE …/journal/reconcile/:date` to undo one day, after a confirm dialog (`299-311`);
`POST …/journal/pnl/:key/apply` and `DELETE …/journal/pnl/:key/apply` to take or undo Console's charges for a statement
(`272-298`); `POST …/journal/charges/refresh` to price pending orders through Kite's charge calculator (`258-271`).

**What the browser decides.** Only presentation: statuses and their words (`34-41`: match within ₹1, "differs a little"
within ₹50, "check the trades" above ₹50 — the thresholds are in the tooltips; the classification itself is done on the
server and arrives as `x.status`), the headline chip (`318`), newest-first order (`313`), 10 days shown until "Show all"
(`24`, `315`), the first 3 statements (`388`), and one sum: "Total compared" = Σ|ledger| over matched and corrected days
(`465`). Collapsed state is remembered in `localStorage` `vpt.consolematch.hidden` (`25-32`, `196-204`).

### 3.6 DayPrint.jsx — printing the Retrospective's "Day by day" table

Used by `Retrospective.jsx` (other reader). `DayPrint({ days, open, meta, onReady })` renders, in a portal on
`document.body`, an off-screen A4-landscape sheet 1123 × 794 px (`T/DayPrint.jsx:16-17`), measures every day unit
(`<tbody class="dp-unit">`) with `getBoundingClientRect`, and packs units onto sheets so none is split: room =
794 − header bottom − footer height − 22 px (`231-256`). 250 ms after packing it calls `onReady(root)` (`258-262`).
`printSheets(done)` adds class `dp-printing` to `<html>`, calls `window.print()` after 50 ms, and cleans up on
`afterprint` or after 1500 ms (`291-307`). `pdfSheets(root, fileName)` lazily imports `html2canvas` and `jspdf`,
photographs each sheet at scale 2 and adds it as a JPEG (quality 0.93) to an A4 landscape PDF; a sheet taller than A4 is
scaled down, never cut (`310-326`). With "Hide amounts" on, rupee figures are starred (`27-32`, `228`). The owner's name is
hard-coded in the sheet header and the PDF metadata (`200`, `323`). No network call; the figures come from the caller.

### 3.7 Direction.jsx — the research report's direction card and automatic-research switches

- `DirectionCard({ d })` (`T/Direction.jsx:13-77`): pure display of a server-made object `d` (call label, confidence 0–100
  meter, "% of lenses agree", why, a plan with entry/stop/targets/reward:risk and invalidation, the lenses each with a
  bullish/bearish/neutral view and evidence lines, conflicts). No fetch, no arithmetic. The tooltip states the confidence
  is "not a probability of profit" (`20`).
- `AutoResearch({ canChange })` (`80-115`): reads `GET /api/admin/research/auto` on mount and on live topic `research`;
  two checkboxes write `PUT /api/admin/research/auto` with `{ enabled }` or `{ withAi }`. It shows the run times
  `s.times.pre` / `s.times.post` (IST, weekdays), whether AI notes are held back by AI credit protection (`s.aiHeld`), and
  the last automatic run.

### 3.8 IntradayResearch.jsx — Research → Intraday research

Shows next-session intraday plans for up to 20 picked symbols (`MAX = 20`, `T/IntradayResearch.jsx:16`): the watchlist
plus any typed symbol matching `^[A-Z0-9][A-Z0-9&._-]{0,24}$` (`15`, `55-71`). "Plan N stocks" calls
`GET /api/admin/ai/intraday/:symbol` once per stock, sequentially ("each plan reads months of 5-minute bars, and Zerodha
limits how fast", `73-93`). Despite the `/ai/` path the header says the plan is arithmetic only
(`server/market/intraplan.js`, no AI, no tokens; `1-4`). The world-markets line comes from `useForecast(true)` (analyzer;
`44`, `191-198`). Rows are ranked in the browser: long/short first (rank 0), opening-range break (1), wait (2), avoid (3),
unavailable (9), then by `decision.strength` descending (`17`, `95-100`). The "Levels" text is built by `trigger(p)`
(`19-29`). The "Record" column shows `winRate % of trades · avgR R` of the plan's replayed record (`137`, `164`). A row
opens the full `IntradayPlan` (analyzer). Results can be portalled into a `slot` node (`228-240`). Nothing is cached in the
browser: leaving the page loses the plans; a failed stock shows its error text in the row (`87-89`, `126-134`).

### 3.9 Journal.jsx — the shell, the four parts and the Trades & analytics workspace

**Shell.** `Journal` (`T/Journal.jsx:367-403`) is a four-button tab row, the choice kept in `localStorage` `vpt.journal.part`
(`361`, `368-383`): **Trades & analytics** (`TradesJournal`, default), **Day book** (`../analysis/DayBook`, other reader),
**Green days** (3.4) and **Retrospective** (`./Retrospective`, other reader). Only the chosen part is mounted (`400`).

**Data load.** `TradesJournal` calls `GET /api/admin/trading/journal?period=…[&from&to][&kind][&side][&setup]` (`431-440`) and
`GET /api/admin/trading/journal/periods` (`441-445`). The defaults are period `fy` (this financial year), kind `intraday`
("an intraday desk: intraday trades first", `406-407`), no side, no setup. It reloads when any of them changes, every 60 000 ms
while visible and on live topics `trading` and `analysis` (`449`, `catchUp: true`). A failed reload keeps the old data and shows
the error (`439`). The response is the server's `view` object: `stats`, `analytics`, `returns`, `capital`, `trips` (closed and open
round trips, capped at 500 newest per the heading at `864`), `other` (other credits and debits), `chargeParts`, `manualDays`,
`setups`, `mistakes`, `fills`, `period`, `ignoredManual` (fields read at `503-512`, `649-661`).

**Period bar** (`JournalPeriods.jsx:67-198`): ten quick periods (`QUICK`, `54-65`: today, yesterday, this week, month, quarter,
6, 9, 12 months, this FY, all time), a "Past FYs" select fed by `per.fys`, a custom range (`DateRangeField`, max today in IST,
`73`), and saved views. Filters in `Journal.jsx` (`592-618`): Kind (All / Intraday / Delivery), Side (Both / Long / Short), Setup
(select, only when setups exist). A saved view brings its kind, side and setup with it (`471-476`). Keys `1`-`6` switch tabs
unless a text field has focus or Ctrl/Meta/Alt is held (`459-469`, `TABS` at `JournalPro.jsx:54-61`); the tab is kept in
`vpt.journal.tab` (`39`, `450-457`).

**The six tabs** (one at a time; `Journal.jsx:653-1066`):

| Tab | What is on it | Source of the figures |
|---|---|---|
| Overview (`653-747`) | Hero ("You made / lost"), Retrospective button, P&L day grid (`PnlGrid`), `PnlSummary`, `ChargesBreakdown`, `OtherLedger`, six tiles, equity line, `MonthCalendar`, a second "Every day on a calendar" heat calendar, `PnlBySymbol` | server `stats`/`analytics`, see table below |
| Returns (`749`) | tiles, risk ratios, running-return line, month table on the principal, the capital ledger form | server `returns` (3.10) |
| Performance (`751-857`) | `Dashboard` (3.11) and a folded "All the numbers" with 11 tiles and seven breakdown tables | server `stats`/`analytics` |
| Trades (`859-1009`) | the round-trip table with search, result filter, sort, paging, tag editor, CSV | server `trips`, browser filter/sort |
| Calendar (`1011-1029`) | `PnlGrid`, month table, day table, "P&L by period" table, FY bar chart, month heat map | server `periods` + `stats.calendar`, `returns` |
| Reports (`1031-1066`) | print/CSV/JSON buttons, `PrintReport`, `Sources` (history, uploads), the AI review | see 3.12 |

**Which figures are server fields and which are browser calculations.**

| Figure | Where it appears | Server field or browser formula |
|---|---|---|
| Net realised P&L, gross, charges, brokerage, taxes, trades, wins, win rate, avg win/loss, payoff, profit factor, expectancy, largest win/loss, max drawdown, streaks, trading/green days, hold, `invested`, `netPct`, `grossPct`, `curve`, `calendar`, `by.*` | CommandBar, Hero, tiles, Performance | server fields, `server/trading/journal.js:694-709, 756-766, 865-871` (`netPct = pctOf(net, invested)`, `invested = Σ entryValue` of closed trips, `profitFactor = grossWin / grossLoss`, `null` when no loss and a win, `expectancy = Σ net / n`, `payoff = avg win ÷ avg loss`) |
| Net realised P&L headline | CommandBar `JournalPro.jsx:74-77` | `netAll = s.net` (`Journal.jsx:509`); the server already folds the period's other credits and debits in (`Journal.jsx:509` comment; `JournalLedger.jsx:112-113`) |
| Return % on principal, month `pct`, daily `pct`, Sharpe, Sortino, volatility, Calmar, running return | Returns tab, CommandBar, Hero | server `returns` (`server/trading/returns.js:100-175`); browser only formats (`pctText`, `JournalPro.jsx:22`) |
| Month and day "Return" columns | MonthTable, DayTable | server `rt.months[].pct`, `rt.daily[].pct`, joined to the analytics rows by key in the browser (`Journal.jsx:523-532`) |
| Period table rows, FY chart, month heat map, gaps, sources | Calendar, Reports | server `periods` (`Journal.jsx:441-445`); FY bars and heat-map shading are browser geometry (3.12) |
| Health score and its six parts | Performance | server `retro.health` (`server/trading/retro.js:128-146`) via `analytics.health` |
| Cost shares in the Waterfall and "Costs took N %" | Performance | browser: `profit = Σ days.grossProfit`, `loss = Σ days.grossLoss`, `round(s.charges ÷ profit × 100)` (`JournalCharts.jsx:422-423`, `482`) |
| Charges & taxes statement | Overview | browser: `gross = s.gross + hand-entered gross`, each part rounded to 2 dp, `total = Σ parts`, `net = gross − total + other`, `taxes = Σ (STT, GST, stamp)`, `fees = total − taxes` (`JournalLedger.jsx:106-117`) |
| Round-trips list result/sort/search | Trades | browser (`Journal.jsx:534-548`); `shownNet = Σ net of the shown closed trips` |
| Top 8 and bottom 4 stocks | Performance breakdown | browser slice of `s.by.symbol` (`Journal.jsx:522`) |
| Best 6 / worst 6 stocks | Dashboard | browser filter of `s.by.symbol` (`JournalCharts.jsx:428-430`) |
| Hero "▲ ₹X better than the N days before" | Overview | browser: `s.net − a.prev.net`, `N = round((prevTo − prevFrom) ÷ 86 400 000) + 1` (`JournalCharts.jsx:182-183`, `222`) |
| Principal balance column in the capital ledger | Returns | browser running sum of `amount` (`JournalPro.jsx:175-179`) |
| Unrealised P&L in the Zerodha-style summary | Overview | `unrealisedOf` in `PnlReport.jsx` (other reader), fed by the live book when the period reaches today (`Journal.jsx:513-515`) |

**Trade table.** Columns Date (exit day and time in IST, or entry for open trips), Instrument (+ "Console" chip when the trip is
only from an import), Side, Qty, Entry→exit, Hold, Net realised P&L, MAE / MFE (+ "captured" %), Tags (`Journal.jsx:889-958`).
Hold is formatted by `hold()` (`34`). Pages of 25 / 50 / 100 / 250 (`38`, `994-1000`). The CSV (`tripsCsv`, `550-556`) has 18
columns (`TRIP_HEAD`, `358`) and only closed trips.

**Buttons that write.**
- "Tag" opens `TagEditor` (`207-260`): setup (free text with a datalist), mistake checkboxes, one-line note, 1-5 star execution
  rating; `PUT /api/admin/trading/journal/tags { key, setup, mistakes, note, rating }`. Tags never change a figure (tooltip, `954`).
- "Measure MAE / MFE" (`489-500`, `586`): `POST /api/admin/trading/journal/excursions { limit: 25 }`; the server reads 1-minute bars
  for up to 25 recent trades ("Zerodha keeps about 60 days of them", tooltip `586`); the message says how many are left.
- Save / delete a view, uploads and the rest: 3.12.

**Empty and failure states.** No fills: "The journal is empty…" (`649`); fills but no closed trade in the period: "No closed
trades…" (`650`); on Overview with no trades, the grid and the month calendar still render so a day can be entered by hand
(`732-747`). Performance with no trades prints "Nothing to analyse" (`857`). The Journal does not look at whether the market is open.

### 3.10 JournalPro.jsx — command bar, Returns tab, capital ledger, printable report

- **CommandBar** (`JournalPro.jsx:64-129`): sticky region with the period label (a button that scrolls to the filters), six KPIs
  (Net realised P&L, Return, Win rate, then Profit factor, Max drawdown, Trades which hide on small screens through class
  `jr-cmd__more`), a "N gaps in the history" chip (opens Reports) when `per.gaps.length > 0`, a refresh button, the last
  refresh time (browser clock, `116`) and the tab list (counts only for Trades: `counts={{ trades: d.trips.length }}`, `Journal.jsx:637`).
  When no capital is recorded the Return cell is a link "add capital" to the Returns tab (`84-86`).
- **Returns tab** (`255-358`): without capital, an info line; with capital, seven tiles (Total return, Average a month, Principal
  now, best/worst month, best/worst day), the "Risk and consistency" card (Sharpe, Sortino, Volatility, Deepest fall, Annualised,
  Calmar, each from `rt.risk`, with the note "Fewer than 20 days…" when `risk.enough` is false), a running-return line chart from
  `rt.curve`, and the month table with a CSV. All numbers are server fields. Tooltips: Sharpe is "average daily return over its
  standard deviation, times the square root of 250. No risk-free rate is taken off" (`282`).
- **Capital ledger** (`141-253`): the only thing the trader types in the Journal (header comment `4`). Form fields Day (date, max
  today in IST), What happened (First capital / Money added / Money taken out), Amount (₹, commas stripped, sign applied from
  the choice, `149-153`), Note (120 characters). `POST /api/admin/trading/journal/capital { date, amount, note }`; remove with
  `DELETE …/capital/:id`. After a save "Every percentage has been worked out again" and the parent reloads.
- **PrintReport** (`363-511`): a hidden-on-screen `<section class="jr-report">` that prints through `window.print()` from the
  Reports tab button (`Journal.jsx:1039`). It shows a summary table, months on the principal, five best/worst stocks, and the
  latest 100 trades of `trips.slice(0, 100)` (`493`), which are the newest only if the server sends newest first (sort is not
  done here; inferred from the heading "latest").
- `downloadJson` (`26-37`) saves `{ period, filters, summary, returns, capital, trades }` as JSON.

### 3.11 JournalCharts.jsx — the hero, the dashboard and the Retrospective card

Pure drawing of server fields, with these small browser sums: `Hero` (3.9 table) and `Dashboard` (`418-567`).
- **Trading health** card: semicircle `Gauge` (zones 0-49.5 red, 50.5-69.5 amber, 70.5-100 green, `64-66`; class by score
  `>= 70` good, `>= 50` mid, `61`), six part bars with value text, a "read this score lightly" note when `!h.enough`
  (server: `trades >= 10`). Server formula in section 5.2.
- **How often you win** ring, **Where your money went** `Waterfall` (profit, loss, charges, other, net), **Your money over time** and
  **Falls from your best point** line charts (`a.curve`, `equity`, `drawdown`), **Each day's result** `DailyBars`, three donuts
  (costs by kind with six colours c1-c6, kinds of trade, buy-first vs sell-first), two column charts (holding time, size of result),
  **Win rate over time** (the rolling last 20 trades, `a.rolling`, info text `540`), best weekday, best hour (`HOURS()` formats
  `09`→"9am–10am", `412-417`), best/worst stocks, and a mistakes chart only when tags exist. Charts come from `../analysis/charts`
  (another reader).
- **Retrospective** is NOT AI. The "Retrospective analysis" button in the Hero calls `POST /api/admin/trading/journal/retro
  { period, from, to, kind, side, setup }` (`useRetro.run`, `JournalCharts.jsx:381-392`). The server header says "Arithmetic on the
  trader's own closed trades only: no AI" (`server/trading/retro.js:1-5`). The card has five lists (went well, wrong, keep, stop, try
  next), a health ring, "Before this period" comparison, a drop-down of earlier retros (`GET …/retros`, `GET …/retros/:id`), "Copy as text"
  (`navigator.clipboard`, snack on success, `291-301`) and Close. The result is cleared whenever the period or a filter changes (`378-380`).

### 3.12 JournalPeriods.jsx — tables, charts, uploads and "where the history comes from"

- **PeriodTable** (`201-279`): every period, past FY and "all" as rows (Trades, Win %, Realised P&L, Charges & taxes, Net, Return, PF,
  Drawdown, best/worst day in `compact()` ₹k/L/Cr form `23-31`); a row is a keyboard button that opens the period; CSV with 23
  columns (`PERIOD_HEAD`, `50`).
- **FyChart** (`282-347`): needs ≥ 2 bars and one with trades. Bars: past FYs oldest first plus the current FY labelled "so far".
  Geometry: 800×230 viewBox, padding l70 r12 t22 b40; `lo = min(0, nets)`, `hi = max(0, nets)`, 16 % head-room for labels; bar width
  `min(56, slot × 0.6)`; minimum 2 px when a bar has trades (`287-322`).
- **MonthHeatmap** (`351-426`): one row per financial year, months April…March (`FY_MONTHS`, `350`), at most 30 years, starting at
  the account-since date or the first trade day; shade `--a = 0.15 + 0.85 × min(1, |net| / max |net|)` (`406`); future months blank.
- **MonthTable** (≥ 2 months) and **DayTable** (newest first, 20 rows until "Show all", `501`): CSV each.
- **UploadPanel** (`571-754`): the only tradebook importer in this file. Files are chosen or dropped; names not matching
  `/\.(csv|xlsx|txt)$/i` are refused (`596`). Flow: `POST journal/upload { name, size }` → server returns `{ id, partSize }`; the file is
  sliced and sent with `fetch PUT journal/upload/:id/:k` (raw bytes, header `X-Requested-With: vpt`, `610`); then `POST …/finish`.
  Each file shows state Waiting → Uploading (percent) → Reading → Done / Not imported, and "N new of M trades · … skipped"
  (`688-696`). The queue keeps 40 items (`601`). Kept files are listed (`GET journal/files`, refreshed on topic `trading`, `592`)
  with Download (an `<a download>` GET), "Read again" (`POST files/:id/reimport`) and "Delete copy" (confirm dialog, `DELETE files/:id`).
  Text states a limit of 15 MB per file (`670`); the limit itself is enforced by the server (not read).
- **Sources** (`757-856`): three columns. (1) "Every day, by itself, from Kite": says the server reads today's trades every
  `cap.everyMin` (default 5) minutes on weekdays from 9:10 AM to midnight while Zerodha is connected (text at `789`, a claim made in
  the UI; the schedule is in the server), with a "Read today's trades now" button (`POST journal/capture`). (2) Instructions for
  Console tradebook export. (3) "Since when": `PUT journal/account-since { date }`, and a link that downloads every saved P&L snapshot
  as CSV (`GET journal/snapshots`, `774-781`). Below: totals by source (Kite vs files), gaps (weekdays with nothing on record) and the
  note about fills typed in by hand in an earlier version being kept but no longer counted (`852`).
- **Saved views**: `POST journal/views { name, period, from, to, kind, side, setup }` (name ≤ 60 characters), `DELETE journal/views/:id`
  (`75-89`).

### 3.13 JournalLedger.jsx — charges and the month calendar; the AI review panel; Calendar and Breakdown helpers

- **ChargesBreakdown** (`92-235`): KPIs (Realised P&L, Charges & taxes, Net, Taxes · fees), a donut and legend with eight parts
  (brokerage, STT, exchange, GST, SEBI, stamp, DP, other; the "what" tooltips quote Zerodha's rates, `34-43`: brokerage ₹20 or 0.03 %
  per executed intraday order whichever is lower, STT 0.025 % sell side intraday and 0.1 % both sides delivery, exchange 0.00307 % NSE
  / 0.00375 % BSE, GST 18 %, SEBI ₹10 a crore, stamp 0.003 % intraday / 0.015 % delivery) and a waterfall from realised P&L to net.
  A checkbox "Include N days entered by hand" (default on, `93`) adds those days.
- **MonthCalendar** (`479-568`): a Google-Calendar-style month, Monday first, newest month with data first, `‹ ›` and Today buttons.
  Each cell shows the day's net (`compact`, `24-29`), trade count, and "by hand" for hand-entered days; a month line shows the sum, and
  green/red day counts (`500-504`). A press opens `DayPanel` (`316-463`): a modal `role="dialog"` with figures, charge parts, the day's
  trades (from the `trips` list, so only the latest 500, with a note when older, `429`), Escape closes. A day with Zerodha trades is
  read-only ("These figures come from Zerodha's own record"); a past day without them can be entered (`ManualForm`, 10 numeric fields
  plus a 300-character note, `238-314`; `PUT journal/manual/:date`) or corrected, or removed (`DELETE`, confirm dialog).
  The form shows `charges = Σ the eight cost fields`, `net = gross − charges` as you type (`264-265`).
- **ReviewPanel** (`Journal.jsx:263-355`): see section 7(g). It lists the newest stored review (`GET journal/reviews` on mount), runs
  `POST journal/review { period, from, to, range }` only on the button press, and "Add to skills" posts
  `POST journal/review/:id/rule { index }` so the rule is added to the trading-skills file. The server refuses with fewer than 5 closed
  trades in the range and allows 20 runs an hour (`server/trading/routes.js:372-376`).
- **Calendar + DayFigures** (`Journal.jsx:52-162`): the second, heat-map calendar on Overview. Up to 12 months ending at the period's
  last day (browser `Date.now()` in IST when `toDay` is missing, `97`); opacity `0.18 + 0.82 × min(1, |net| / max |net|)` (`132`);
  hover/focus shows figures, a click pins a day. On a phone it scrolls to the newest month (`91-93`).
- **Breakdown** (`164-204`): a table with trades, win %, net and a bar scaled to the largest |net|; groups under 8 trades get class
  `is-thin` ("too few to trust", note `844`); shows at most `limit` rows (12).

### 3.14 CSS files

All 16 files are plain CSS imported by one or two components. Each is a presentation layer; I read their headers and sampled rules
(`wc -l`, `grep`). Nothing in CSS fetches data.

| File | Lines | Used by (importer) | Note |
|---|---|---|---|
| `trade.css` | 2800 | `Account.jsx:27`, `Journal.jsx:28`, `Research.jsx:29`, `TradeContext.jsx:19` | the large shared sheet: positions, order ticket, Buy/Sell buttons, research view, and the Journal shell (`.jr-wrap` at `2376`, `.jr-cal` at `1165`, `.jr-eq__*` used by `FyChart`); 5 `!important` |
| `stock-research.css` | 1187 | `StockResearch.jsx:16` | other reader's component |
| `retrospective.css` | 901 | `Retrospective.jsx:11` | other reader's component |
| `journal-charts.css` | 841 | `JournalCharts.jsx:13` | six categorical colours c1-c6, colour-blind checked (header) |
| `journal-ledger.css` | 811 | `JournalLedger.jsx:16` | charge colours `jl-c--*`, calendar, panel |
| `scanner.css` | 811 | `LiveScanner.jsx:18`, `SetupLab.jsx:11` | other reader |
| `positions-kite.css` | 785 | `PositionDesk.jsx:22` | every class starts `pd-` |
| `collect.css` | 571 | `CollectGuard.jsx:20`, `GreenDays.jsx:8` | `.cg` card `position: fixed; z-index: 1000` ("under dialogs 2000 and the snack stack 1900", `collect.css:5-6`); pulse animation 1.8 s (`364`); reduced-motion rules at `44`, `379`; `.cg-slot` at `327` |
| `goal.css` | 492 | `DailyGoal.jsx:16` | pill, banner, card, chip; no rule for the `strip` variant's own class was found by `grep "dg-banner--strip|dg-strip"`, but `--dg-h` is read by `src/admin/stock/advisor/advisor.css:1094-1101` |
| `pnl-grid.css` | 408 | `PnlGrid.jsx:13` | other reader |
| `journal-pro.css` | 397 | `JournalPro.jsx:12` | command bar, tabs, Returns, print |
| `day-print.css` | 310 | `DayPrint.jsx:14` | fixed light colours; "No box-shadow, outline or color-mix()… html2canvas draws the PDF" (header) |
| `pnl-report.css` | 195 | `PnlReport.jsx:19` | other reader |
| `other-ledger.css` | 163 | `OtherLedger.jsx:13` | other reader |
| `console-match.css` | 227 | `ConsoleMatch.jsx:15` | |
| `account-page.css` | 26 | `Account.jsx:28` (and `src/admin/Account.jsx:18`, the profile page) | frame measures only |

## 4. Interfaces

### 4.1 Routes, pages and tabs

No file in scope declares a route. `StockReport.jsx` (other reader) mounts them: `Account` for its `account` view
(`StockReport.jsx:28`, and `GoalBanner` / `CollectGuard` at `297-299`), `Journal` at `StockReport.jsx:30`. `Research.jsx` mounts
`DirectionCard`, `AutoResearch` and `IntradayResearch`. `DayBook.jsx` mounts `ConsoleMatch`. The top bar (`terminal/TopBar.jsx:21`, `241-242`)
mounts `GoalPill` and the empty `<span id="cg-slot">` that `CollectGuard` draws into.

Tabs: Positions page: Positions, Holdings, Orders, Funds. Journal parts: Trades & analytics, Day book, Green days, Retrospective.
Journal tabs: Overview, Returns, Performance, Trades, Calendar, Reports. Green-days filters: Given back, Turned red, Kept, Every day.

### 4.2 Component tree (outline)

`Account` → `PageHead`, `PageBar`, `SwitchBar`, `PositionGlance`, `Attention`, `PositionsInsights`, `PageAi`, `PositionMonitor`,
positions/holdings/orders/funds tables with `TradeButtons`, `CoachPanel`, `FigureBand`, activity `<details>`, `DailyGoalCard`, `RiskGuard`,
dialogs `ExitDialog`, `ModifyDialog`, `ExitAllDialog`. `Journal` → `DayBook` | `Retrospective` | `GreenDays` | `TradesJournal` →
`PeriodBar`, filter chips, `CommandBar`, then per tab: `Hero`, `Retro`, `PnlGrid`, `PnlSummary`, `ChargesBreakdown`, `OtherLedger`, `LineChart`,
`MonthCalendar` (+ `DayPanel`, `ManualForm`), `Calendar`, `PnlBySymbol` | `ReturnsTab` (+ `Ledger`) | `Dashboard` + `Breakdown` | trips table + `TagEditor` |
`MonthTable`, `DayTable`, `PeriodTable`, `FyChart`, `MonthHeatmap` | `PrintReport`, `Sources` (+ `UploadPanel`), `ReviewPanel`.

### 4.3 State: contexts, hooks, storage

- Contexts/hooks read: `useTrade()` (TradeContext: `status`, `version`, `goal`, `owner`, `setSwitch`, `refresh`, `say`, `reloadGoal`),
  `useLiveBook()` and `useLiveGoal()` (`T/liveBook.js`), `useLiveTicks`, `usePositionEvidence`, `useDayQuotes`, `useExitCoach`,
  `useExchangeNow`, `usePageReview`, `useAiStatus`, `useTopics`, `useDialog`, `snack`, `useDailyGoal`.
- `localStorage` keys in scope: `vpt.trade.tab` (`Account.jsx:42`), `vpt.journal.part` (`Journal.jsx:361`), `vpt.journal.tab` (`39`),
  `vpt.goal.mute` and `vpt.goal.snooze` (`DailyGoal.jsx:20-21`), `vpt.collect.put` (`CollectGuard.jsx:22`), `vpt.consolematch.hidden`
  (`ConsoleMatch.jsx:25`). `sessionStorage`: none in scope (`grep sessionStorage`). Every write is in a try/catch; failure means "remembered for this visit only".

### 4.4 Every API call

| Endpoint | Method | Trigger | File:line |
|---|---|---|---|
| `/api/admin/trading/summary` | GET | mount, `trade.version`, 10 s visible, topics `trading`,`market` | `Account.jsx:470, 480` |
| `/api/admin/trading/limits` | PUT | "Save limits" | `Account.jsx:80` |
| `/api/admin/trading/exit` | POST | exit dialog | `Account.jsx:187` |
| `/api/admin/trading/orders/:variety/:id` | PUT / DELETE | modify / cancel (2 presses) | `Account.jsx:243, 543` |
| `/api/admin/trading/exit-all` | POST | EXIT ALL typed | `Account.jsx:298` |
| `/api/admin/trading/coach` | GET once, POST `{holdings:true}` | mount / button | `Account.jsx:360, 366` |
| `/api/admin/trading/audit` | GET | open the activity `<details>` | `Account.jsx:1022` |
| `/api/admin/trading/discipline` | GET / PUT | goal hook / settings save | `DailyGoal.jsx:111, 318` |
| `/api/admin/trading/collect` | POST | "I'm done" / "I accept the risk" | `CollectGuard.jsx:211` |
| `/api/admin/trading/greendays` | GET | card first opens; GreenDays mount + 120 s | `CollectGuard.jsx:122`, `GreenDays.jsx:30` |
| `…/journal/reconcile`, `…/journal/pnl`, `…/journal/charges` | GET ×3 | mount + topic `trading` | `ConsoleMatch.jsx:208` |
| `…/journal/reconcile/apply` (POST), `…/reconcile/:date` (DELETE), `…/pnl/:key/apply` (POST, DELETE), `…/charges/refresh` (POST) | | buttons | `ConsoleMatch.jsx:250-304` |
| `/api/admin/research/auto` | GET (mount + topic `research`), PUT `{enabled}` / `{withAi}` | | `Direction.jsx:84-93` |
| `/api/admin/ai/intraday/:symbol` | GET, one per stock, sequential | "Plan N stocks" | `IntradayResearch.jsx:85` |
| `/api/admin/trading/journal?…` | GET | mount, filter change, 60 s, topics `trading`,`analysis`, refresh button | `Journal.jsx:434, 449` |
| `…/journal/periods` | GET | mount and after changes | `Journal.jsx:442` |
| `…/journal/tags` | PUT | tag Save | `Journal.jsx:213` |
| `…/journal/excursions` | POST `{limit:25}` | "Measure MAE / MFE" | `Journal.jsx:493` |
| `…/journal/reviews`, `…/journal/review`, `…/journal/review/:id/rule` | GET, POST, POST | mount / "Review …" / "Add to skills" | `Journal.jsx:270, 276, 285` |
| `…/journal/retro`, `…/retros`, `…/retros/:id` | POST, GET, GET | Hero button / after run / pick earlier | `JournalCharts.jsx:375-395` |
| `…/journal/manual/:date` | PUT, DELETE | hand-entry save / remove | `JournalLedger.jsx:273, 348` |
| `…/journal/views`, `…/views/:id` | POST, DELETE | save / delete a view | `JournalPeriods.jsx:78, 87` |
| `…/journal/files`, `…/files/:id`, `…/files/:id/reimport` | GET, DELETE, POST | uploads panel | `JournalPeriods.jsx:581, 631, 642` |
| `…/journal/upload`, `…/upload/:id/:k` (raw `fetch` PUT), `…/upload/:id/finish` | POST, PUT, POST | a file chosen | `JournalPeriods.jsx:607-618` |
| `…/journal/snapshots`, `…/journal/capture`, `…/journal/account-since` | GET, POST, PUT | Sources buttons | `JournalPeriods.jsx:775, 798, 818` |
| `…/journal/capital`, `…/capital/:id` | POST, DELETE | capital ledger | `JournalPro.jsx:153, 166` |

(`…` = `/api/admin/trading`.) `ConsoleMatch` also calls `uploadConsoleFile` from `consoleUpload.js` (reader 16).

### 4.5 Every settings or configuration form

1. **Trading switch** `SwitchBar` (`Account.jsx:58-155`): the switch (ON asks in an `alertdialog`, OFF is immediate) and
   **Order limits** (max quantity per order, default 5000; max value per order, ₹500 000; `min 1`/`1000`, `Account.jsx:76-87, 114, 141-145`).
2. **Daily goal settings** `DailyGoalCard` (`DailyGoal.jsx:289-445`), saved by one `PUT discipline` with the whole form:

   | Field (key) | Unit | min – max, step |
   |---|---|---|
   | Daily target (`targetPct`) | % of margin | 0.25 – 20, 0.25 |
   | Daily stop (`stopPct`) | % of margin | 0.25 – 20, 0.25 |
   | Ask me to collect from (`collectPct`) | % of margin | 0.05 – 20, 0.05 |
   | Protect profits from (`protectFromPct`) | % of margin | 0.1 – 20, 0.1 |
   | Keep at least (`keepPct`) | % of day's best | 10 – 95, 5 |
   | Position giveback (`posGivebackPct`) | % of its best gain | 10 – 95, 5 |
   | Position gain worth guarding (`posMinGain`) | ₹ | 0 – 10 000 000, 100 |
   | Repeat a reminder after (`repeatMin`) | minutes | 2 – 120, 1 |

   plus a note (240 characters, "My words to myself", shown in the collect card), three checkboxes (Daily goal on; Remind me on my phone
   by Telegram/WhatsApp; Lock new trades at the target and the stop, which copies target and stop into the risk guard) and two
   per-device settings kept in the browser: "Sound on this device" (`vpt.goal.mute`) and the desktop-notification permission button.
3. **Collect card "Carry on"** pledge field (`CollectGuard.jsx:361-369`): number 1 … current profit; sent as `{ choice:"continue", pledge }`.
4. **Capital ledger** (3.10), **hand-entered day** (3.13), **tag editor** (3.9), **saved-view name** (3.12), **account-since date** (3.12),
   **tradebook upload** (3.12) and **Console match uploads / apply / undo** (3.5).
5. **Automatic research** (`Direction.jsx:80-115`): two checkboxes, "enabled" and "with AI notes".
6. **Period, kind, side and setup filters** are view settings, not saved except as named views.
7. **Compact/cards, hide amounts**: the file reads the global "Hide amounts" preference (`privacy`) for stars in `DailyGoal.jsx:203` and `DayPrint.jsx:27-32`; it has no form of its own.

### 4.6 Every poller, timer and live subscription

| What | Interval / topic | File:line |
|---|---|---|
| Account summary | 10 000 ms visible; topics `trading`, `market` | `Account.jsx:480` |
| Live book (positions and day P&L) | pushed by the server, at most four a second (`EMIT_MS = 250`, `server/trading/livebook.js:29`) | `liveBook.js` (reader 16) |
| NSE clock for the MIS countdown | 15 000 ms | `Account.jsx:518` |
| Position evidence, day quotes, exit coach | inside their hooks | `Account.jsx:505, 516, 517` |
| Cancel-arm timeout | 4000 ms | `Account.jsx:538` |
| Daily goal read (`useDailyGoal`) | default 60 000 ms visible + topic `trading`; also fed by stream pushes | `DailyGoal.jsx:76, 123` |
| `GoalChip` | 15 000 ms | `DailyGoal.jsx:454` |
| `GoalBanner` re-check | 30 000 ms | `DailyGoal.jsx:208` |
| Goal popup lifetime / snooze | 30 000 ms / `repeatMin` (default 10 min) | `DailyGoal.jsx:222-224` (per section 3.2) |
| `CollectGuard` re-render tick | 5000 ms | `CollectGuard.jsx:100-103` |
| `CollectGuard` think-for countdown | 1000 ms steps from 10 s | `CollectGuard.jsx:23, 130-134` |
| `GreenDays` | 120 000 ms visible + topic `trading` | `GreenDays.jsx:40` |
| `ConsoleMatch` | mount + topic `trading` (no interval) | `ConsoleMatch.jsx:220` |
| `AutoResearch` | mount + topic `research` | `Direction.jsx:89` |
| `TradesJournal` | 60 000 ms visible, `catchUp`, topics `trading`, `analysis` | `Journal.jsx:449` |
| `UploadPanel` file list | topic `trading` | `JournalPeriods.jsx:592` |
| `Calendar` scroll | on `days.length` change | `Journal.jsx:91-93` |
| `DayPrint` | 250 ms after packing; 50 ms before print; 1500 ms print clean-up | `DayPrint.jsx:260, 303-305` |

The Journal's 60 s read is not the only trigger: any `trading` or `analysis` live push re-reads the whole journal (up to 500 trips
plus analytics) because `everyVisible` runs `load` on those topics.

## 5. Calculations, indicators, signals, scores and predictions

None of this area predicts price. It computes account figures and risk ratios from fills.

### 5.1 Positions page arithmetic

`positionPnl`, `positionDayChange`, `holdingNumbers`, `totals`, `bookNumbers`, `marginUse`, `roomToday`, `orderStats`, `orderAway`,
`minutesTo` live in `T/tradeMath.js` and `T/positionMath.js` (reader 16; I did not read their bodies). What this file does with them:
live price per position is the book's `last` when the live book is on, else the streamed tick `live.slow[symbol].last` for NSE and
cash-segment exchanges, else null (`Account.jsx:499-502`); the displayed price is that or `p.last` (`520`). The headline "Total P&L"
is `book.day` when the book is on, else `tot.posPnl` (`508`). "Since entry" is shown only if `|book.pnl − book.day| >= 1` (`1012`).
Order distance: `orderAway(o, ltp)` with the LTP from the day quote for NSE or from the matching position for other exchanges (`521-528`).
Square-off countdown: for each non-zero MIS position that has a `squareOff[symbol]` row from the server, `left = minutesTo(row.min,
nseNow)` (`560-564`); the times themselves come from the server's session table (memory: closing auction, F&O stocks stop 3:15 PM, MIS 3:12 PM).

### 5.2 Daily goal and collect rules (server-made; rules in 3.2 and 3.3)

Browser formulas: pill progress `clamp(progressPct, 0, 100)` and, with the live book, `pnl = round(book.day)`, `peak = max(goal.peak, pnl)`,
`progressPct = round(pnl / target × 100)` (`liveBook.js:42-52`); `GoalBar` position `clamp((x − lo)/(hi − lo) × 100, 0, 100)` with
`lo = −stop`, `hi = target` (`DailyGoal.jsx:129-154`). Collect meter (`CollectGuard.jsx:58-80`): `top = max(target, peak, pnl, 1)`,
`low = min(0, pnl)`, position `(x − low)/(top − low)`. Pledge default `floor(pnl × 0.7 / 100) × 100`; valid only when `0 < pledge < pnl` (`220, 225`).
`dueAgain` thresholds: profit growth `>= max(500, 0.5 × collectFrom)`, or `pnl <= put.pnl × 0.75` (`collectRules.js:45-50`).

### 5.3 Returns on principal (server, `server/trading/returns.js`)

- Principal on day `d` = running sum of ledger entries up to `d` (`principalOn`). Profit is not added.
- Month base = mean of the principal on each weekday of the month where principal > 0 (`returns.js:102-103`); month `pct = net / base × 100`
  (`109`); `cumPct` = running sum of monthly pct (not compounded, `112-115`); period `totalPct` = Σ monthly pct (`142-143`),
  `avgMonthPct = total / scored months`.
- Day `pct = net / principal on the day × 100`; days without trades inside the range count as 0 in the risk sample (`pcts` built from all days with principal > 0, `116-130`, weekdays only, `returns.js:93`).
- Volatility `s` = standard deviation of daily pct; `Sharpe = (mean / s) × √250`; downside `dd = √(Σ negative² / N)`; `Sortino = (mean / dd) × √250`;
  `annual = mean × 250`; `maxDd` = largest fall of the running sum of daily pct; `Calmar = annual / maxDd`. All need ≥ 20 days (`enough`, `143`);
  no risk-free rate (`returns.js:16`, `31`, `169-174`).

### 5.4 Trading health (server, `server/trading/retro.js:128-146`)

Six parts, each clamped 0-100: wins `(winRate − 30) / 30`; size `(avgWin/|avgLoss| − 0.5) / 1.5`; profit factor `(PF − 0.6) / 1.4`
(100 when no losses); risk `((1 − maxDD / grossWon) / 0.8)`; costs `((0.5 − charges / grossWon) / 0.4)` (a different rule when gross ≤ 0);
good days `((greenDays / days − 0.3) / 0.4)`. Total = weighted mean with weights wins 1, size 1.2, PF 1.4, risk 1, costs 0.8, days 0.8; label
Strong ≥ 70, Mixed ≥ 50, else Needs work; `enough` = ≥ 10 trades. The cut-offs are hand-set constants; no backtest or calibration exists.

### 5.5 Charge model shown in the UI

The UI quotes Zerodha's rates in tooltips (`JournalLedger.jsx:34-43`). The figures themselves are the server's estimate, replaced by Kite's
own per-order charges where read, and by Console's where a P&L statement was applied (ConsoleMatch). The note under the trades table says
"F&O charges are not estimated" (`Journal.jsx:1004`).

### 5.6 Determinism, time zones and session handling

- Browser clock: `Date.now()` is used for "today" in the Journal calendars (`Journal.jsx:97, 133`, `JournalLedger.jsx:21, 490`,
  `JournalPro.jsx:15`, `JournalPeriods.jsx:73`), for `CollectGuard`'s `dueAgain` (`CollectGuard.jsx:175`) and for snooze checks. IST is made by
  adding a fixed 5.5-hour offset and reading UTC fields, which is correct for India (no DST). Account and Retrospective use the exchange
  clock (`useExchangeNow`); the Journal and the collect card do not, so a wrong PC clock shifts "today", the future-day greying and the
  "put aside" timer.
- `Math.random`: only for the collect card's line of the day (`CollectGuard.jsx:183`).
- Ordering: Journal rows are sorted in the browser with `Array.sort` (stable); ties keep server order. Day tables sort by key string.
- Floating point: money is displayed through `num()`/`toLocaleString`; sums over trips (`shownNet`, month totals) are plain floating sums with
  no rounding until display.
- Look-ahead and survivorship: none, nothing here forecasts. Two caveats: the Journal's month "Return" in the Calendar tab is joined by key from
  `returns` and shows "—" before the first capital entry; best-of-day in Green days uses closed trades in exit order plus the daily goal's own
  live peak, so a day's "best" can be missing intraday swings of open positions when the goal was not running (server, `greendays.js:21-37`).
- Session: nothing in scope checks pre-open, the closing session or holidays. The Journal's history capture is described as weekdays 9:10 AM to
  midnight (UI text, `JournalPeriods.jsx:789`), so a holiday weekday simply has no trades and may appear in "gaps" (suspected: gaps are weekdays with
  nothing on record, so NSE holidays look like gaps; the text says "if you did not trade, there is nothing to do", `849`).

## 6. External dependencies

- npm packages imported: `react`, `react-dom` (`createPortal`). `DayPrint.jsx` lazily imports `html2canvas` and `jspdf` (`326`, section 3.6). No other
  third-party package in scope.
- Browser APIs: `localStorage`, Web Audio (`DailyGoal.jsx:41-64`), `Notification`, `navigator.clipboard`, `window.print`, `Blob`/`URL.createObjectURL`, `fetch`,
  `File.slice`, drag and drop, `getBoundingClientRect`.
- Internal modules: `../../api`, `../../ui`, `../../live`, `../../visible`, `../../clock/exchangeClock`, `../../DatePicker`, `../../dialog/DialogProvider`,
  `../../ux/snack`, `../../ux/PageKit`, `../analyzer/*`, `../analysis/charts`, `../analysis/DayBook`, `../review/PageAi`, `../review/Insights`,
  and the sibling files `TradeContext`, `RiskGuard`, `PositionDesk`, `liveBook`, `tradeMath`, `positionMath`, `collectRules`, `PnlReport`, `PnlGrid`, `OtherLedger`, `Retrospective`, `consoleUpload`.
- Third-party endpoints called from the browser: none. Everything goes to this site's own `/api/admin/...`.
- Environment variables: none read in the browser files.

## 7. Observations for later phases

Do not act on these. "verified" = read in the code; "suspected" = inferred.

### (a) Dead or unused code
- verified: `GoalBanner` `variant="strip"` is unused: callers pass no variant (`StockReport.jsx:297`); only tests use it (`DailyGoal.test.js:48`). About 40 lines at `DailyGoal.jsx:231-287` plus its CSS variable.
- verified: exports with no other importer: `periodCsvRow`, `PERIOD_HEAD`, `QUICK`, `UploadPanel` (`JournalPeriods.jsx`), `Card`, `sPct` (`JournalCharts.jsx`), `PARTS` (`JournalLedger.jsx`), `monthName`, `dayName`, `rupees`, `pctText`, `toneOf`, `principalNote` outside `Journal*` (`JournalPro.jsx`). Search: `grep -rnw <name> src` found only own-file use.
- verified: a stale heading comment "equity curve" with no code under it (`Journal.jsx:36`); blank-line leftovers (`651-652`, `1061-1062`) and odd indentation at `859-1029` suggest tab blocks were wrapped by hand.
- suspected: `.jr-cal*` and the second heat calendar replace nothing: `MonthCalendar` already shows every day (see b).

### (b) Duplicated logic
- verified: two calendars of the same days on Overview: `Calendar` (`Journal.jsx:86-162`, class `jr-cal`) and `MonthCalendar` (`JournalLedger.jsx:479-568`, class `jl-cal`).
- verified: money formatters `sMoney` defined five times (`Journal.jsx:32`, `JournalPro.jsx:19`, `JournalPeriods.jsx:16`, `JournalLedger.jsx:23`, `ConsoleMatch.jsx:17`), `tone` / `toneOf` four times, month/day label helpers three times (`JournalPeriods.jsx:19-20`, `JournalPro.jsx:17-18`, `JournalCharts.jsx:21`), `compact()` twice with different rounding (`JournalPeriods.jsx:23`, `JournalLedger.jsx:24`), `rs`/`signed`/`dayLabel` again in `CollectGuard.jsx:24-27` and `GreenDays.jsx:10-13`.
- verified: Net realised P&L is shown in the command bar, the Hero, `PnlSummary`, `ChargesBreakdown`, the tiles and "All the numbers"; profit factor and expectancy appear in two places on Performance/Overview (`Journal.jsx:663-700` and `782-793`).
- verified: the collect rule lives twice, in the browser (`collectRules.js:31-39`) and in the server (`discipline.js:151`), and they differ (the browser's `collect` does not need open positions).
- verified: `greendays` is fetched by both `CollectGuard` (on open) and `GreenDays` (120 s) with the same URL.

### (c) Redundant or overlapping calls and polling
- verified: `Account` re-reads the whole summary every 10 s and on the `market` topic (`Account.jsx:480`) even though positions come from the live book; orders, holdings and funds are the only parts that need it. If `market` pushes often this is heavy (suspected rate).
- verified: the `Journal` reload on every `trading` or `analysis` push (`Journal.jsx:449`) re-requests up to 500 trips and the analytics; `PnlGrid` is told to refresh through `refreshKey={updatedAt}` (`567`) so it re-fetches as well.
- verified: three hooks poll for the same daily goal: `useDailyGoal` (60 s + topic), stream pushes via `push`, and `GoalChip` (15 s) on TradeAI.
- suspected: `DayBook`'s `ConsoleMatch` reloads three endpoints on every `trading` push (`ConsoleMatch.jsx:220`).

### (d) Correctness bugs and risks
- verified: the collect button can appear with no open position (`collectRules.js:35-39` has no open-positions test) while the card text says "Show my positions to exit" only when `goal.open > 0` (`CollectGuard.jsx:348`); minor wording issue rather than a loss risk.
- verified: opening the card calls `seen(...)` at once (`CollectGuard.jsx:187`), so merely looking silences the pulse for `repeatMin` minutes even if the trader does nothing.
- verified: "Today" in the Journal calendars, the ledger form's max date, the hand-entry future check and the collect "put aside" timer all use the PC clock (`Date.now()`), not the exchange clock the rest of the private area uses.
- verified: `UploadPanel` accepts `.txt` (`JournalPeriods.jsx:596`) while the label, the file picker `accept` and the error message say only `.csv` and `.xlsx` (`664`, `597`).
- verified: the trips list is capped at 500 (`Journal.jsx:864`) and so are the CSV, the print report and the day panel's trade list (`JournalLedger.jsx:429`); a long period exports a partial CSV without a warning in the CSV itself.
- verified: Returns sums monthly percentages (`returns.js:142`) instead of compounding, and annualises as `mean daily × 250`; both are labelled in the tooltips but a trader may read "Annualised" as a compound figure.
- suspected: `Account.jsx:55` formats an order time with `String(s).slice(11, 19)`, which only works when Kite sends `YYYY-MM-DD HH:MM:SS` strings; a different shape would print garbage.
- suspected: "Cancel" arming uses a 4 s `setTimeout` that is not cleared on unmount (`Account.jsx:538`), a harmless state update after unmount warning at worst.
- suspected: `ExitAllDialog`'s `onDone` only reloads (`Account.jsx:1056`), it does not close; correct by design (the results list is shown), but the list vanishes if the page re-renders without the dialog state (it does not).

### (e) Performance risks
- verified: `Journal.jsx` is one 660-line component (`TradesJournal`, `405-1069`) holding about 17 state hooks; every keystroke in the search box re-runs the sort and re-renders all tabs' JSX that is mounted (only the open tab renders, so moderate).
- verified: `Calendar` filters all days once per month cell group (`117`) and `MonthCalendar` rebuilds Maps per render only when props change; both are small (≤ 500 days).
- verified: the 218 KB of CSS is loaded for the whole private bundle (CRA bundles CSS imports); `trade.css` alone is 2800 lines. No CSS splitting.
- suspected: `html2canvas` and `jspdf` are lazily imported (good) but `DayPrint` renders every sheet off-screen at once, which can be heavy for a year of days.
- verified: `PrintReport` is always rendered on the Reports tab for the print path, including 100 trade rows, even when not printing.

### (f) Security concerns
- verified: all state-changing calls go through the shared `api()` helper which carries the CSRF-style header, except the raw `fetch` for chunk upload that sets `X-Requested-With: vpt` by hand (`JournalPeriods.jsx:610`); the download links are plain GETs (`735`). Authorisation is the server's (routes use `requireSuper`, e.g. `routes.js:204, 371`).
- verified: the owner's personal name is hard-coded in `DayPrint.jsx:200, 323` (sheet header and PDF metadata); not a secret, but personal data in a front-end bundle.
- verified: `CoachPanel` and the Journal AI review send the trader's positions and journal statistics to the chosen AI company (the descriptions say so, `Account.jsx:379`, `Journal.jsx:297`).
- suspected: the trading switch, limits and exit paths enforce on the server (header comment `Account.jsx:5-8`); the UI greying is cosmetic. Not verified in this scope.
- verified: the idempotency `clientRef` is minted once per dialog (`Account.jsx:181`), so a double click does not place two orders; the cancel call also mints a fresh ref per press (`543`).

### (g) Every AI control, AI button and model picker; every settings or configuration screen
AI controls in scope:
1. **"Ask the coach"** (`Account.jsx:381`): owner only (`trade.owner`, `735`), enabled when an AI key is configured (`useAiStatus`); click-only (tooltip says so); `POST trading/coach { holdings: true }`; shows advice and an "Open exit form" shortcut, never places an order. No model picker here.
2. **"AI review of your book"** (`PageAi page="positions"`, `Account.jsx:625`; `usePageReview`, `511`): other reader owns the component (memory: NVIDIA free models by themselves, paid models on a press); wired only on the full page and only while Zerodha is connected.
3. **"Review <period>"** (`Journal.jsx:299`): AI review of the journal; click-only; disabled without a configured key; server needs ≥ 5 closed trades and limits 20 runs an hour (`routes.js:372-376`); "Add to skills" writes a suggested rule into the trading-skills file that "every AI request reads" (tooltip `337`), so one click changes later AI prompts.
4. **Automatic research "with AI notes"** checkbox (`Direction.jsx:80-115`): a persistent setting that lets scheduled research runs add AI notes; the card says when AI credit protection holds them back (`aiHeld`).
5. **NOT AI despite the wording**: the Journal's "Retrospective analysis" button (server header: no AI, `retro.js:1-5`), the intraday plans at `/api/admin/ai/intraday/:symbol` (arithmetic, `IntradayResearch.jsx:1-4`), and the direction card's "lenses" (server-made).
No model picker exists in any file of this scope.

Settings screens: the trading switch and order limits; daily goal settings; capital ledger; saved views; hand-entered days; account-since date; automatic research switches; sound and desktop alerts (all 4.5).

### (h) Features of doubtful value to a trader
- 24 motivational lines in the collect card, picked at random (`collectRules.js:3-28`); a trader who sees the same alert daily will tune them out. verified.
- A 10-second forced wait before "I accept the risk" (`CollectGuard.jsx:23`): a deliberate friction feature; its value depends on whether it changes behaviour (the card does record carry-on outcomes for the owner's history, `past.carriedOn`). The measure is shown, not tested.
- The health score's weights and cut-offs are arbitrary constants (5.4). It is presented as 0-100 with a label "Strong / Mixed / Needs work".
- Sharpe, Sortino and Calmar on a discretionary day trader's daily returns, with a 20-day minimum; annualised at ×250 from a short window, are noisy.
- Two calendars, two sets of tiles and a Performance tab that repeats Overview figures; the six-tab Journal is large for a single reader.
- Print/PDF/CSV/JSON of the same data in four ways (Reports tab, Calendar tables, Returns tab, Day print).
- `IntradayResearch`: up to 20 sequential plan requests, each reading months of 5-minute bars; slow and rate-limited by Zerodha, and nothing is saved (leaving the page loses the plans).

