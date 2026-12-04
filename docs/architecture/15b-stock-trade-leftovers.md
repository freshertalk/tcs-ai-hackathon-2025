# 15b — Trade workspace leftovers (`src/admin/stock/trade/`): ConsoleMatch, DayPrint, Direction, IntradayResearch, GreenDays, DailyGoal and five tests

Short prefix used below: `T/` = `src/admin/stock/trade/`. All eleven files were read in full, top to bottom. Reader 15 (`15-stock-trade-a.md`) already wrote summaries of the six components (its sections 3.2 and 3.4 to 3.8). I checked them against the code. They are correct on every point I tested. This document adds what they left out: the full API list per screen, the server-versus-browser split, every control, the tests, and the observations.

## 1. Purpose

This slice of the Trade workspace holds six components and the tests that cover them. Together they cover four jobs. (1) Show the **daily goal** (target, stop, profit protection) as a top-bar pill, a popup, a card and a chip. (2) Show **Green days** history, the days the owner was in profit and gave it back. (3) Let the owner **drop Zerodha Console files** (tradebook, ledger, P&L statement) and compare them with the journal. (4) Draw the **research report's "Direction" card** and the **Intraday research** table. A fifth job is to **print or save as PDF** the Retrospective's "Day by day" table. Almost every number is made on the server. The browser formats, filters, sorts and sums a few totals. Nothing in these files places an order.

## 2. File inventory

| File | Lines | Role | Key exports | Who imports it |
|---|---|---|---|---|
| `T/ConsoleMatch.jsx` | 472 | Upload Console files, compare ledger and P&L statements with the journal, correct charges | default `ConsoleMatch`, `STATUS`, `resultSaid` | `src/admin/stock/analysis/DayBook.jsx:16`; its test |
| `T/DayPrint.jsx` | 326 | Off-screen A4-landscape sheets for print and PDF | default `DayPrint`, `printSheets`, `pdfSheets`, `SHEET_W`, `SHEET_H` | `T/Retrospective.jsx:12`, used at `:576-579` |
| `T/Direction.jsx` | 115 | `DirectionCard` (display) and `AutoResearch` (two switches) | `DirectionCard`, `AutoResearch` | `T/Research.jsx:10`, used at `:126` and `:386` |
| `T/IntradayResearch.jsx` | 243 | Next-session intraday plans for up to 20 stocks | default `IntradayResearch` | `T/Research.jsx:16` |
| `T/GreenDays.jsx` | 200 | Journal → Green days history | default `GreenDays` | `T/Journal.jsx:27` |
| `T/DailyGoal.jsx` | 463 | Daily-goal hook, pill, bar, popup, card, chip, chime | `chime`, `useDailyGoal`, `GoalBar`, `GoalPill`, `GoalBanner`, `DailyGoalCard`, `GoalChip` | `TradeContext.jsx:15` (hook, chime), `terminal/TopBar.jsx:21,240` (pill), `StockReport.jsx:36,297` (banner), `Account.jsx:18,1044` (card), `analysis/LiveBoard.jsx:15` (chime), `tradeai/TradeAI.jsx:1250` (chip, owner only) |
| `T/ConsoleMatch.test.js` | 173 | 8 tests | none | jest |
| `T/DailyGoal.test.js` | 96 | 6 tests | none | jest |
| `T/CollectGuard.test.js` | 122 | 6 tests (also covers GreenDays) | none | jest |
| `T/JournalCharts.test.js` | 55 | 3 tests | none | jest |
| `T/JournalLedger.test.js` | 89 | 3 tests | none | jest |

Importers were found with a Grep of `from ".../<Name>"` and of each exported name across `src/`. The server routes these files call were checked with a Grep of `server/` (see 4.2).

## 3. How each feature works today

### 3.1 DailyGoal.jsx

Server fields and browser maths are split cleanly. The server (`server/trading/discipline.js`, covered by 15 §3.2) decides `state`, `level`, `title`, `text`, `action`, `target`, `stop`, `floor`, `peak`, `progressPct`, `positions[]`, `events[]`, `config`. The browser only draws them and adds one adjustment: `useLiveGoal` replaces `pnl`, `peak` and `progressPct` with the live book's figures between server readings (`T/liveBook.js`, other reader).

- **`useDailyGoal(enabled, onEvent, every = 60000)`** (`DailyGoal.jsx:76-126`). Trigger: on mount, then `everyVisible(load, every, { topics: ["trading"] })` (`:123`): every 60 s while the tab is visible, and at once on the live topic `trading`. API: `GET /api/admin/trading/discipline` (`:111`), failure swallowed (`:113`). It also returns `push`, which `TradeContext.jsx:103` wires to the trading stream. The first reading only records the ids of events already told (`:92-95`). Each later new event id gets, in this order: a chime unless `localStorage` `vpt.goal.mute` is true (`:99`), a desktop `Notification` if permission is granted and the tab is hidden (`:101`), then the caller's `onEvent` (`:105`). Avoid-redraw rule: a standing that equals the old one except `pnl`, `progressPct`, `peak`, `at` keeps the old object, but only when the live book is available (`:66-67`, `:87-90`).
- **`chime(level)`** (`:41-64`). Web Audio sine tones 0.18 s apart. Danger: 660, 440, 660, 440 Hz. Success: 523, 659, 784 Hz. Otherwise: 880, 660 Hz. Gain ramps to 0.16 in 20 ms and back to 0.0001 by 160 ms. The audio context is closed after 1500 ms.
- **`GoalBar`** (`:129-154`). Browser formula: `at(x) = clamp((x − lo)/(hi − lo) × 100, 0, 100)%` with `lo = −stop`, `hi = target`. The fill runs from zero to `clamp(pnl, lo, hi)`. Markers: zero, `floor` (if > 0), `peak` (clamped to `hi`).
- **`GoalPill`** (`:159-175`). Shows `signed pnl / target`, a progress bar of `clamp(progressPct, 0, 100)`, and an icon by state or level. Tooltip text comes from the server (`goal.title`, `goal.action`). Click goes to the Positions view (`TopBar.jsx:240`). Not shown when `!available` or `!enabled`.
- **`GoalBanner`** (`:185-287`). Default variant `toast`. It raises one snack (key `daily-goal`, 30 000 ms, tone from the goal level, actions "Open positions" and "Got it") when `show` is true and the alert key is not snoozed. `show` is true for states `giveback`, `red-after-green`, `stop-hit`, for `target-hit` with open positions, for `near-target`, or whenever any position alert exists (`:22`, `:194`). The alert key is `day:state:position-keys` (`:195`). After raising, it writes `{key: now + repeatMin × 60 000}` to `localStorage` `vpt.goal.snooze` (`:222-224`); only the current key is kept. A 30 s interval re-renders so the popup returns when the snooze ends (`:208`). If the alert stops holding, the popup is closed (`:227-229`). With "Hide amounts" on, the text is passed through `hideAmounts` (`:215-217`). The `strip` variant is the older full-width banner; it shrinks to one line when `scrollY > 24`, sets `--dg-h`, and "Got it" snoozes for `repeatMin`. The strip is used only by `DailyGoal.test.js` (verified: `StockReport.jsx:297` passes no variant).
- **`DailyGoalCard`** (`:301-449`), mounted on the Positions page when not compact (`Account.jsx:1044`). Shows a state badge, `g.title/text/action`, four server figures (Today, Best today, Keep at least = `floor` or "from +protectFrom", Of the target = `progressPct`), the bar, position alerts, and a folded "Today's reminders" list (times in `en-IN` locale). Settings controls are in 4.5.
- **`GoalChip`** (`:452-463`). Self-reading chip for TradeAI. It calls `useDailyGoal(true, undefined, 15000)`, so `GET …/discipline` every 15 s while visible plus the `trading` topic. It also runs the chime and notification logic, though TradeAI passes no `onEvent`. Note that the chime therefore sounds on TradeAI too (inferred from the shared hook, `:97-99`).
- **Failure and closed market.** A failed read keeps the old goal. If the server says `available: false`, the card shows `g.reason`, and the pill and chip render nothing. Nothing in this file checks market hours. The "every 5 s in market hours" and "every 15 s with no page open" statements are comments about the server (`:5-7`, `:70-71`), not checked by me.

### 3.2 GreenDays.jsx

- **Reads:** `GET /api/admin/trading/greendays` on mount, then every 120 000 ms while visible and on topic `trading` (`GreenDays.jsx:38-41`). Server route is `server/trading/routes.js:99` (trader role, rate limit 120 per minute). A failed reload shows an `Alert` but keeps the old data (`:32-35`).
- **Server fields:** `summary` (`green, red, half, kept, atPeaks, ended, gaveBack, redDays.{atPeaks,ended}, afterBest.{net,trades,days}, usualPeakClock, keptStreak, from, to`), `min`, `whatIf[]`, `days[]` (`date, kind, peak, peakClock, final, gaveBack, afterTrades, afterNet, source`), `choices[]` (`day, choice, pnl, pledge, ended, change, at`).
- **Browser calculations:** `lost = red + half` (`:45`); `share(n) = round(n / green × 100)%` (`:47`); filter lists "Given back" (kind red or half, default), "Turned red", "Kept", "Every day", each with a count (`:16-21`, `:159`); 40 rows per page, "Show N more" adds 40 (`:14`, `:189`); bar scale = `max(1, max over shown rows of max(peak, |final|))` (`:48`), so widths are `max(0,peak)/scale` and `|final|/scale` (`:174-175`); only the first 20 `choices` are listed (`:130`).
- **AI controls:** none. **Settings controls:** only the four filter buttons (`aria-pressed`) and "Show more". Nothing is persisted.
- **Wording that overclaims or is stale:** the caption says the best "was often higher" because open profit is invisible (`:195`). That is an honest caveat.

### 3.3 ConsoleMatch.jsx — what is matched against what

It lives on the Day book (`DayBook.jsx:16`) and is for superadmins (all its routes are `requireSuper`, `server/trading/routes.js:281-317`). Three comparisons are made, all on the server and only displayed here:

1. **Ledger against journal, per day** (`GET …/journal/reconcile`). Zerodha's Console **Ledger** (Funds → Statement) gives each day's net settlement. That is compared with the **journal's net for the same day** (`x.ledger` against `x.appNow`; `x.diff`, `x.fix`). The server returns `status` per day. The browser only labels it (`ConsoleMatch.jsx:34-41`): `match` (within ₹1, per tooltip), `corrected`, `off` ("within ₹50"), `check` ("more than ₹50 apart, or the ledger has a day with no trades here"), `later`, `skip` (delivery, F&O or open position). The thresholds are tooltip text; the real classification is in the server (not in my scope).
2. **Console P&L statement against journal, per period** (`GET …/journal/pnl`). `Statement` (`:56-182`) shows four figure rows (Realised P&L, Charges & taxes, Other credits & debits, Net realised P&L), a "Charges head by head" table (brokerage, STT/CTT, exchange, GST, SEBI, stamp, DP, other: Console, the estimate, DrishtiAI now), and realised P&L per symbol. A symbol difference is described as "a trade is missing or extra", and no correction is offered for it (`:178`). The chip reads "Every figure matches", "Charges differ" (charges differ but the first row, realised P&L, matches) or "N figures differ" (`:68`). `fixable = charges row not ok or any head not ok` (`:59`).
3. **Charges source status** (`GET …/journal/charges`, errors swallowed `:208`): how many closed trades use Kite's own per-order charge figures (`kc.kite` of `kc.trades`) and how many orders are `pending`.

**Uploads.** The drop zone and the hidden `<input type=file multiple accept=".xlsx,.csv,.txt">` both call `send` (`:222-245`). Files are filtered by `CONSOLE_FILE`, tradebooks sorted before ledgers by file name (`:229`), and uploaded one at a time by `uploadConsoleFile` (`consoleUpload.js`, another reader). A queue of the newest 12 files shows progress per file (`:233`). When all are done it reloads and calls `onChanged`. The accept attribute lists `.txt` while the on-screen error says "only .xlsx and .csv" (`:225` vs `:355`; the real filter is the `CONSOLE_FILE` regex).

**Triggers and polling.** `load` (three parallel GETs) runs on mount and on every live `trading` topic (`:217-220`). There is no timer.

**Browser calculations (all presentation):** newest-first order (`[...rec.days].reverse()`, `:313`); 10 days shown until "Show all N days" (`SHOWN = 10`, `:24`, `:315`); first 3 statements (`:388`); headline chip (`:318`): "No ledger read yet" / "N days to check" / "N days can be corrected" / "All compared days match Zerodha", or the P&L verdict if there is no ledger; "Total compared" = Σ |ledger| over days with status `match` or `corrected` (`:465`). The "Difference" column shows `−fix` for corrected days.

**Actions.** `POST …/reconcile/apply` with `{days:[date]}` or `{}` (all fixable) (`:246-257`); `DELETE …/reconcile/:date` after a confirm dialog (`:299-311`); `POST/DELETE …/pnl/:key/apply` (the DELETE is confirmed, `:272-298`); `POST …/charges/refresh` ("Read charges from Kite now", only when `pending > 0` and Zerodha is connected, `:258-271`, `:368`). A correction changes only the day's charges, shared among its trades; trades are never changed (`:465` text).

**Settings controls:** only the collapse toggle, remembered in `localStorage` `vpt.consolematch.hidden` (`:25-32`, `:196-204`). **AI controls:** none.

### 3.4 DayPrint.jsx — printing and PDF

- **Input:** `days` (the Retrospective's current page and filter), `open` (set of open dates, whose trades are also printed), `meta.line`, `onReady`. No network. Figures arrive in the day objects (`peak`, `booked`, `capture`, `left`, `leastLoss`, `bookedLoss`, `habits`, `tradesList`). `DayPrint.jsx` does no arithmetic except rounding for display (`inr`, `signed`: `maximumFractionDigits: 0`, `en-IN`).
- **Layout.** Portal on `document.body` (`:264-287`). Pass 1 renders every day as one `<tbody class="dp-unit">` on one measuring sheet. Pass 2 (`useLayoutEffect`, `:231-256`) measures each unit with `getBoundingClientRect`. Room per sheet = `794 − header-bottom − footer-height − 22` px. Units are packed in order and never split. `setGroups` then re-renders the packed sheets. 250 ms later `onReady(rootRef.current)` fires (`:258-262`). `SHEET_W = 1123`, `SHEET_H = 794` (A4 landscape at 96 dpi).
- **Print.** `printSheets(done)` adds class `dp-printing` to `<html>` (so `day-print.css` shows only the sheets), calls `window.print()` after 50 ms, and ends on `afterprint` or after 1500 ms (`:291-307`).
- **PDF.** `pdfSheets(root, fileName)` dynamically imports **`html2canvas`** and **`jspdf`** (`:311`, loaded only on use). For each sheet it runs html2canvas (`scale: 2`, white background, `useCORS`, width 1123, height `max(794, scrollHeight)`), and adds a JPEG (quality 0.93) to an A4 landscape `jsPDF` (compress on). Taller sheets are scaled to fit 210 mm, never cut (`:319-321`). It sets the PDF title, author, creator and saves with `doc.save` (`:323-324`). The author field and the sheet header (`:200`) hard-code a personal name (see 7f). The logo is `/drishti-512.png?v=3` with `crossOrigin="anonymous"` (`:18`, `:187`); the file exists in `public/`.
- **Privacy.** With "Hide amounts" on (`privacyOn()` read at render, `:228`), every rupee string passes `hideAmounts`. The peak, booked, capture percentage and counts are not rupee strings and are not masked.
- **Failure.** If `groups` ends up empty, one empty sheet is drawn (`:255`). `pdfSheets` has no catch: the caller (`Retrospective.jsx:579`) handles errors (other reader).

### 3.5 Direction.jsx

- **`DirectionCard({d})`** is pure display with no fetch and no arithmetic. `d` comes from the server's `buildDirection` (`server/market/direction.js`, called at `server/ai/research.js:230` and `server/ai/ensemble.js:406`), arriving as `row.direction` in the research report (`Research.jsx:126`). The server builds it from the stock's indicator sheet, the Advisor's measured odds, the stock's one-year profile and the Nifty's state. It weighs eight "lenses": long-term owner, trend follower, momentum, measured odds, habits, market, knowledge base, risk. A value-investor lens is shown as not available, because Zerodha supplies no financials (`direction.js` header). It is "pure arithmetic: no network, no clock, no order". Displayed server fields: `label`, `call` (maps to a tone: buy, watch, no-trade, caution, avoid), `confidence` (0 to 100 meter), `agreement` (% of lenses agreeing), `why`, `plan.{entry, how, stop, targets[], rewardToRisk, invalidation}`, `lenses[].{view, name, evidence[], available}`, `conflicts[]`. The tooltip states confidence is "not a probability of profit" (`Direction.jsx:20`). Only UI state: which lens's evidence is expanded.
- **`AutoResearch({canChange})`** reads `GET /api/admin/research/auto` on mount and again on live topic `research` (`:83-89`), and writes `PUT /api/admin/research/auto` with `{enabled}` or `{withAi}` (`:93`). The route is readable by any admin and writable only by superadmin (`server/app.js:1508-1509`); the UI disables the boxes for others (`Research.jsx:386`). It shows run times from the server (`s.times.pre`, `s.times.post`, "weekdays, while Zerodha is connected", `:101`), the AI-notes box (checked only if `s.withAi && s.aiConfigured`; disabled unless automatic is on and an AI is configured), a held-back note when `s.aiHeld` (AI credit protection), and the last run `s.history[0].at` with its phase.

### 3.6 IntradayResearch.jsx — what it plans and where the numbers come from

It plans **next-session intraday trades** per stock. The only API is `GET /api/admin/ai/intraday/:symbol` (`:85`), one call per picked stock, sequential, fired only when the owner presses "Plan N stocks for intraday" (`run`, `:73-93`). No poll, no live topic, no caching in the browser (rows reset at each run, `:77-78`). The route is `server/ai/routes.js:135` (admin, 120 per minute). Despite the `/ai/` path no AI is called: `ensemble.intraday` (`server/ai/ensemble.js:421-434`) builds the research "outlook" (swallowing failures to `null`) and hands it with the world summary to `market.intradayPlan` (`server/market/intraplan.js`, other reader). That returns, per stock, `decision.{kind, strength, why}` (kinds long, short, orb, wait, avoid), `plans.long/short.{entry, stop, targets[]}`, `open.{expected, gapPct}`, `range.{low, high}`, and `record.{lean.long, lean.short, orb}.{trades, winRate, avgR}` which is the replayed record of the same rules on that stock's past sessions. The expected open is "world markets times the stock's own measured sensitivity to the Nifty" (`:195`).

Browser work: ranking, trigger text, and picking. Rank: long and short 0, orb 1, wait 2, avoid 3, unavailable 9, ties by `decision.strength` descending (`:17`, `:95-100`). `trigger(p)` (`:19-29`) writes "above/below entry · stop · target[0]", the orb sentence, the avoid reason, a gap warning when `open.expected` lies outside `[short.entry, long.entry]`, else "watch long up / short down after 9:45". The Record cell shows `winRate% of trades · ±avgR R` (`:137`, `:164`); for wait and avoid it shows "—". Picking: starts from the first 20 watchlist symbols (`:36`); extra symbols are typed, upper-cased, split on whitespace, comma or semicolon, and validated by `^[A-Z0-9][A-Z0-9&._-]{0,24}$` (`:15`, `:55-71`); capped at `MAX = 20` (`:16`). `useForecast(true)` (`analyzer/GlobalMarkets`, other reader) supplies the world-markets chip and headline (`:44`, `:191-198`). A row opens the full `IntradayPlan` (`analyzer/IntradayPlan`). If a `slot` DOM node is given, the table is portalled there and `onResults(hasPlans)` reports (`:104-107`, `:228-240`). Failed stocks show their error text in the row (`:126-134`). AI controls: none; the button tooltip says "No AI is used". Settings: the pick checkboxes and the symbol box only (not persisted).

### 3.7 The tests (what each proves)

- **`ConsoleMatch.test.js`** (173 lines, 8 tests). Mocks `api`, `live`, the dialog and `consoleUpload`. Proves: days newest first, with the right label and action per status, header chip "1 day to check" and the "Correct 1 day to match" button (`:31-41`); Correct posts `{method:"POST", body:{}}` to `…/reconcile/apply` (`:49`); Undo asks, then DELETEs `…/reconcile/2026-11-23` (`:58`); uploads read tradebook first, ledger last, a bad file is reported, a `.png` is left out (`:61-82`); `resultSaid` strings for tradebook and P&L (`:84-86`, `:133-135`); P&L statement display, "Charges differ" chip, and Correct posts `…/pnl/<key>/apply` and the chip then reads "Every figure matches" (`:109-131`); Hide/Show and its `localStorage` memory (`:137-153`); the Kite charges line and "Read charges from Kite now" (`:155-173`). Not tested: the DELETE of a P&L correction, the symbol table, drag and drop, and the "Show all days" toggle. Uses made-up figures.
- **`DailyGoal.test.js`** (96 lines, 6 tests). Pill tone and text; the `strip` banner text and "Got it" slide-away; no banner on plan, a position alert raises one with the stop price; the card shows "GIVING BACK" and the lock-new-trades checkbox is **off by default** in the form; the strip's compact class on scroll; the toast variant: title, tone, 30 s auto-close (29 s still shown, 30.5 s gone), quiet on the next reading, back after 10 min 31 s, and "Open positions" fires. Does not cover `useDailyGoal`, `chime`, `GoalChip` or saving the settings.
- **`CollectGuard.test.js`** (122 lines, 6 tests; the file belongs to `CollectGuard.jsx` and `collectRules.js` which 15 §3.3 covers; the last test also exercises `GreenDays`). Covers `reasonOf`/`dueAgain` truth tables (pnl 4200 gives `collect`, 1000 gives `giveback`, −10 gives `red`, 9500 gives `target`, pledge gives `pledge`, done or not protecting gives null); the button pulses but nothing opens by itself and the card is not a dialog (`complementary` role); outside press and Esc close it and the button re-pulses when the situation changes ("SOS: stop"); drawn into `#cg-slot`; carry on waits 10 s and posts `{choice:"continue", pledge:2900}`; "I'm done" and no order or exit endpoint is ever called (`:114`); and GreenDays shows its counts, what-if and caveat.
- **`JournalCharts.test.js`** (55 lines, 3 tests) covers `Hero`, `Dashboard`, `Retro` from `JournalCharts.jsx` (15 §3.11): wording, accessible chart labels (health gauge 66, win ring, costs, trade kinds 88 %), the five retrospective parts, and an empty-part message. Pure rendering from supplied props.
- **`JournalLedger.test.js`** (89 lines, 3 tests) covers `ChargesBreakdown` and `MonthCalendar` from `JournalLedger.jsx` (15 §3.13): the statement maths (gross 10 000 + hand day 2 500 = 12 500; charges 1 000 + 60 = 1 060; net 11 440; taxes 470 against fees 590), toggling off hand-entered days (net 9 000), month sums ("+₹3,674.50 this month · 2 green · 0 red"), the read-only dialog for a Zerodha day, month navigation, and the hand-day flows: `PUT …/journal/manual/2026-11-18` with `gross: 2600` and a recomputed net, `DELETE`, and "Enter this day by hand". Mocks `api`, the dialog and `snack`.

## 4. Interfaces

### 4.1 Routes, pages, tabs

None of these files defines a route. Where they appear: `ConsoleMatch` on the Day book (Trading analysis); `GreenDays` under Journal → Green days (`Journal.jsx:27`); `DirectionCard` and `AutoResearch` on the Research report page (`Research.jsx:126`, `:386`); `IntradayResearch` on Research (`Research.jsx:16`); `DayPrint` inside Retrospective; `GoalPill` in the terminal top bar, `GoalBanner` in `StockReport`, `DailyGoalCard` on Positions, `GoalChip` in TradeAI's header.

### 4.2 Every API call

| Component | Call | Trigger / interval | Server guard (`path:line`) |
|---|---|---|---|
| `useDailyGoal` (also `GoalChip`) | `GET /api/admin/trading/discipline` | mount; 60 s visible (chip: 15 s); topic `trading`; pushes via `push` | `server/trading/routes.js:92` trader |
| `DailyGoalCard` | `PUT /api/admin/trading/discipline` (body = the form) | "Save the daily goal" | `routes.js:97` trader |
| `GreenDays` | `GET /api/admin/trading/greendays` | mount; 120 s visible; topic `trading` | `routes.js:99` trader, 120/min |
| `ConsoleMatch` | `GET …/journal/reconcile`, `GET …/journal/pnl`, `GET …/journal/charges` | mount; topic `trading` | `routes.js:309`, `:293`, `:281` all superadmin |
| `ConsoleMatch` | `POST …/journal/reconcile/apply`; `DELETE …/journal/reconcile/:date` | buttons | `routes.js:310`, `:317` superadmin, 60 per 10 min |
| `ConsoleMatch` | `POST` and `DELETE …/journal/pnl/:key/apply` | buttons | `routes.js:294`, `:301` superadmin |
| `ConsoleMatch` | `POST …/journal/charges/refresh` | button | `routes.js:282` superadmin, 20 per 10 min |
| `ConsoleMatch` | file upload (`uploadConsoleFile`) | drop or choose | other reader |
| `AutoResearch` | `GET /api/admin/research/auto`; `PUT` same | mount, topic `research`; two checkboxes | `server/app.js:1508` admin, `:1509` superadmin |
| `IntradayResearch` | `GET /api/admin/ai/intraday/:symbol` | button press, one by one | `server/ai/routes.js:135` admin, 120/min |
| `DayPrint` | none | none | none |

### 4.3 State and storage keys

`localStorage`: `vpt.goal.mute` (boolean), `vpt.goal.snooze` (`{alertKey: untilMs}`) in `DailyGoal.jsx:20-21`; `vpt.consolematch.hidden` (`"1"`/`"0"`, `ConsoleMatch.jsx:25`). No `sessionStorage`. Contexts: `usePrivacy`/`privacyOn` (hide amounts), `useDialog`, `bookStore`/`useLiveGoal` (`liveBook.js`). No contexts are defined here.

### 4.4 Every settings or configuration control

- **DailyGoalCard** (`DailyGoal.jsx:289-445`), saved by one `PUT`. Eight numeric fields with min, max, step: Daily target 0.25 to 20 step 0.25 (% of margin); Daily stop 0.25 to 20 step 0.25; Ask me to collect from 0.05 to 20 step 0.05; Protect profits from 0.1 to 20 step 0.1; Keep at least 10 to 95 step 5 (% of the day's best); Position giveback 10 to 95 step 5; Position gain worth guarding 0 to 10 000 000 step 100 (₹); Repeat a reminder after 2 to 120 step 1 (minutes). Text: "My words to myself" (max 240 chars). Checkboxes: Daily goal on; Remind me on my phone (Telegram and WhatsApp); **Lock new trades at the target and the stop** (`applyToGuard`: "NEW trades are refused until tomorrow. Exits always go through"); Sound on this device (`localStorage`, device only); button "Allow desktop alerts" (browser permission). The number inputs keep strings in form state and send them as typed (`:404`); the server clamps (15 §3.2).
- **AutoResearch**: "Automatic at pre and post times", "with AI notes and news".
- **ConsoleMatch**: Hide/Show only. **IntradayResearch**: pick boxes and symbol box. **GreenDays**: filter buttons. **DayPrint**: none (print is chosen in Retrospective).

### 4.5 Every AI control

None of the six components calls an AI model. The only AI-related control is `AutoResearch`'s "with AI notes and news" box (`Direction.jsx:104-106`): it changes whether the server's automatic runs use the owner's AI tokens twice a day, and it stays held back while AI credit protection is on. The intraday button states "No AI is used" and the `/ai/` route name is misleading.

## 5. Calculations, signals and predictions

Browser-side formulas in this slice (all display-level):

- Goal bar position: `clamp((x + stop) / (target + stop) × 100, 0, 100)` (`DailyGoal.jsx:132`). Pill bar width: `clamp(progressPct, 0, 100)` (`:171`).
- Green days: share `round(n / green × 100)`; bar width `value / max(1, max(peak, |final|))`.
- Console match: total compared `Σ|ledger|` over `match` and `corrected` days; `fixable` for a statement as above.
- Intraday: ranking and trigger text only. Predicted open, range, plan prices, strength and the record are server values; formulas live in `server/market/intraplan.js` (not in my scope).
- Direction: no formula in the browser. The confidence number is the server's weighted agreement of lenses, less trading-risk (tooltip, `Direction.jsx:20`).
- DayPrint: packing rule above. Capture classes `is-good` at 70 or more, `is-bad` below 30 (`DayPrint.jsx:60`).

**Determinism and time.** `Date.now()` is used for snoozing (`DailyGoal.jsx:197`, `:222`) and in ConsoleMatch queue keys (`:231`). `Math.random` is not used in these files (the random message line is in CollectGuard, 15 §3.3). `DayPrint` stamps "made" with `new Date().toLocaleString("en-IN")` in the browser's own time zone (`:211`), not exchange time; day labels use UTC arithmetic on `YYYY-MM-DD` keys, which is safe. `GreenDays.dayLabel` and `DayPrint.longDay` do the same. Event times in the reminders log use `toLocaleTimeString("en-IN")` in the browser time zone (`DailyGoal.jsx:384`), with no IST forcing (a user abroad would see local time; suspected minor). There are no price-based calculations here, so look-ahead and session issues do not arise in these files. The Green-days "what if you had stopped" figures are explicitly hindsight (`GreenDays.jsx:105`). The intraday trigger text hard-codes "9:15–9:30" and "after 9:45" (`IntradayResearch.jsx:25`, `:28`), which matches the NSE open of 9:15.

## 6. External dependencies

npm: `react`, `react-dom` (portals), `html2canvas` and `jspdf` (lazy, `DayPrint.jsx:311`), and jest with `@testing-library/react` for tests. Internal modules: `../../api`, `../../live` (`useTopics`), `../../visible` (`everyVisible`), `../../ui` (`Alert`, `Loading`, `GearButton`), `../../ux/snack`, `../../privacy`, `../../dialog/DialogProvider`, `../analyzer/format`, `../analyzer/IntradayPlan`, `../analyzer/GlobalMarkets`, `../holidays`, `./liveBook`, `./consoleUpload`, `./OtherLedger`. Browser APIs: Web Audio, `Notification`, `localStorage`, `window.print`. No third-party endpoints. No environment variables are read in these files.

## 7. Observations for later phases

**(a) Dead or unused code**
- Verified: `GoalBanner variant="strip"` (about 70 lines, `DailyGoal.jsx:231-286`, plus 4 of 6 tests) is unreachable in production; the only caller passes no variant (`StockReport.jsx:297`).
- Verified: `STATUS` is exported from `ConsoleMatch.jsx:34` but no other importer exists (Grep for `STATUS` with `ConsoleMatch`: only `DayBook.jsx` imports the default).
- Verified: `SHEET_W`, `SHEET_H` are exported from `DayPrint.jsx:16-17`, imported by no other file (Grep found none outside it).
- Verified: `GoalBar`'s `compact` prop and `GoalChip` are used only as shown; `GoalBar` is used only inside the card (and exported).

**(b) Duplicated logic**
- Verified: the formatters `rs`/`signed` are defined separately in `DailyGoal.jsx:18-19` and `GreenDays.jsx:10-11`; `sMoney`/`plain` in `ConsoleMatch.jsx:17-18` and `inr`/`signed` in `DayPrint.jsx:27-32` repeat the same job; `dayText`/`longDay`/`dayLabel` (`ConsoleMatch.jsx:20`, `DayPrint.jsx:25`, `GreenDays.jsx:13`) are three date formatters.
- Verified: the Positions card's field limits are copied from the server's clamps (`DailyGoal.jsx:289-298`, as 15 noted); any server change must be mirrored by hand.
- Verified: two chime paths for reminders (`useDailyGoal` and `LiveBoard.jsx:15` also imports `chime`).

**(c) Redundant or overlapping calls**
- Verified: `useDailyGoal` runs from both `TradeContext.jsx:103` (terminal) and `GoalChip` (TradeAI) with separate state, so a reminder could chime on each if both are mounted (suspected; they are on different pages).
- Verified: ConsoleMatch refetches all three endpoints on every `trading` topic event (`:217-220`). That topic fires for every trading update, so a busy day causes three requests per event, two of them superadmin file computations (`pnlCompare`, `reconcile`) (suspected cost; server cost not read).
- Verified: GreenDays polls every 120 s plus the topic, and each response recomputes the whole history server-side (rate limit 120/min, `routes.js:99`).

**(d) Correctness bugs and risks**
- Verified: the upload `accept` string includes `.txt` (`ConsoleMatch.jsx:355`) while the message says only `.xlsx` and `.csv` (`:225`); the truth is the `CONSOLE_FILE` regex, which the test mocks as `csv|xlsx|txt`.
- Verified: `DailyGoalCard` sends number inputs as strings (`:404`), relying on the server to coerce; an empty field would send `""` (suspected: server clamp handles it).
- Verified: file ordering uses the file **name** "ledger" (`ConsoleMatch.jsx:229`); a ledger named otherwise would run before the tradebook and be compared with missing trades (`:228` comment).
- Verified: `GoalChip` has no `onEvent`, yet the hook still plays a chime and a desktop notification on TradeAI (`:97-105`).
- Verified: the snooze store keeps only the latest alert key (`DailyGoal.jsx:222`), so two alternating alerts (state flips between `giveback` and `near-target`) each re-pop immediately once the key changes (inferred from the code; by design or not unknown).
- Verified: the print header's "made" time and the reminder times use the browser's time zone, not IST (`DayPrint.jsx:211`, `DailyGoal.jsx:384`).
- Verified: `DayPrint` masks rupee text but not `peak`/`capture`/`holdMin`; correct if only money is private.

**(e) Performance risks**
- Verified: `pdfSheets` renders each sheet with html2canvas at scale 2 sequentially, one JPEG per sheet; a page of many open days can be slow and memory-heavy, but is capped by the Retrospective page size (other reader).
- Verified: `IntradayResearch` runs up to 20 sequential server calls, each reading months of 5-minute bars (comment at `:80`); the page shows only progress, with no cancel button. Leaving the page does not stop the loop (no abort or unmount guard, `:81-90`), so state updates continue after unmount (React ignores them, but the requests go on).
- Verified: `DayPrint` forces a layout read of every unit, fine for page-sized input.

**(f) Security concerns**
- Verified: a hard-coded personal name at `T/DayPrint.jsx:200` (sheet header) and at `T/DayPrint.jsx:323` (PDF author). Every printed or PDF page carries it.
- Verified: all Console, reconcile and charge routes are `requireSuper` and rate-limited (`routes.js:281-317`). The research switches are `requireSuper` for writes. The goal routes are `requireTrader`. The front-end only hides controls (`Research.jsx:386`); the server enforces the rule.
- Suspected low: `IntradayResearch` URL-encodes the symbol (`:85`) and the server's symbol check is in `ai/routes.js` (`symbolOf`), not read here.

**(g) AI controls and settings screens**
- AI: only `AutoResearch`'s "with AI notes and news" checkbox (`Direction.jsx:104`). No model picker anywhere in this slice. See 4.4 and 4.5 for the full list of settings controls: the daily goal's settings form (8 numbers, one note, 4 switches, 1 permission button) is the main settings screen.

**(h) Features of doubtful value to a trader**
- Suspected: the removed-in-practice `strip` banner and its tests keep dead weight (see a).
- Suspected: the intraday table shows a "Record" (win rate and average R) from replayed rules on the same stock's past. With few trades it can look precise; the table shows the count but gives no confidence band (`IntradayResearch.jsx:164`).
- Suspected: the `DirectionCard` confidence number could be read as accuracy; the tooltip warns it is not a probability (`Direction.jsx:20`), but the meter looks like a score.
- Verified useful: ConsoleMatch's mismatch labels tell a trader exactly what to do (upload a missing tradebook), and the daily-goal popup's repeat interval is configurable.

## Gaps in my reading

I did not read `liveBook.js`, `consoleUpload.js`, `OtherLedger.js`, `server/trading/discipline.js`, `greendays.js`, the reconcile and P&L-compare code, `intraplan.js`, or `direction.js` beyond its header. The statements about their behaviour come from Reader 15's document, comments in these files, or route lines, and are tagged accordingly. I did not run any test.
