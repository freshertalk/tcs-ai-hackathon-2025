# 17 — Trade Analysis, Advisor, Autopilot, Stocks of the Day, Trade setup, Now and Paper workspaces (front end)

Reader 17. Scope: every file in `src/admin/stock/analysis/`, `advisor/`, `autopilot/`, `daypicks/`, `setup/`, `now/`
and `paper/`. All paths below are relative to `src/admin/stock/` unless they start with `src/` or `server/`.
Everything in this scope is browser code (React components, their style sheets and their jest tests). The numbers
these screens show are almost all worked out by the server; this document says, for each number, whether it is a
server field shown as it arrives or a browser calculation, and gives the formula for the latter.

## 1. Purpose

These seven folders hold the trading workspaces that sit around the Desk: the **Trade Analysis** workspace (called the
"Execution Lab": a live exit coach for open positions, a replay of every closed intraday trade, day snapshots, an
outcomes table, the "Don't repeat" register of habits, a paper-trading robot and a day-against-history coach), the
Journal's **Day book** (daily profit-and-loss reports and analytics), the **Advisor** (the watchlist ranked by
measured odds, with a sized plan), the **Autopilot** panel (playbooks, an event calendar, a risk gate and order
proposals that a person must confirm), **Stocks of the Day** (NIFTY 500 intraday long and short picks with their
record), **Trade setup** (fifteen morning readings from Kite and NSE), the **Now** command screen (one page of
everything live) and **Paper** (following the desk's call with play money). None of these files computes an
indicator or a prediction itself: they fetch JSON from `/api/admin/...`, draw it, and send the trader's few
settings, notes and clicks back. No file in scope can send an order by itself; every order path ends in the shared
order ticket (`trade.openTicket`) which another reader covers.

## 2. File inventory

Line counts from `wc -l` (16,734 lines in all; about 9,100 are script, the rest CSS). "Importer" comes from Grep over
`src/` for the import path.

| File | Lines | Role | Key exports | Imported by |
|---|---|---|---|---|
| `analysis/TradeAnalysis.jsx` | 553 | Execution Lab shell: 8 parts, page bar, "A day" and "A period" | default `TradeAnalysis` | `StockReport.jsx:21` |
| `analysis/LiveBoard.jsx` | 709 | Live exit-coach board (SSE + fallback poll), AI buttons, settings | default `LiveBoard` | `TradeAnalysis.jsx` |
| `analysis/LabExtras.jsx` | 423 | Exit-timing table, replay chart, AI levels, flights hook, Coach | `ExitTiming`, `TradeChart`, `CoachView`, `useFlightDay`, `aiLevelsOf` | `TradeAnalysis.jsx` |
| `analysis/Snapshots.jsx` | 641 | Day snapshot, Outcomes, "Don't repeat" register | `DaySnapshot`, `Outcomes`, `Learnings` | `TradeAnalysis.jsx` |
| `analysis/Robot.jsx` | 902 | Paper robot: Today, vs you, Day picks, Learning, Level book | default `Robot`, `Learning` | `TradeAnalysis.jsx` |
| `analysis/DayPicks.jsx` | 226 | Robot predictor ("Day picks"), history card | default, `HistoryCard` | `Robot.jsx:19` |
| `analysis/DayBook.jsx` | 946 | Journal Day book: dashboard, daily reports, one day, notes | default `DayBook` | `trade/Journal.jsx:20` |
| `analysis/charts.jsx` | 343 | Hand-drawn SVG chart kit + formatters | see 3.1.9 | many (see 3.1.9) |
| `analysis/TradeAnalysis.test.js` | 512 | 15 jest tests of the lab, board, robot, snapshots | none | jest |
| `analysis/analysis.css` | 1,048 | Lab and Day book styles (also loaded by `trade/JournalCharts.jsx:12`) | none | `TradeAnalysis.jsx:31`, `DayBook.jsx:17` |
| `analysis/flight.css` | 1,030 | Live board and replay chart styles | none | `LiveBoard.jsx:17`, `LabExtras.jsx:17` |
| `analysis/robot.css` | 258 | Robot styles | none | `Robot.jsx:20` |
| `analysis/snapshots.css` | 386 | Snapshot, outcomes, learnings styles | none | `Snapshots.jsx:16` |
| `advisor/Advisor.jsx` | 924 | Advisor board, top picks, pooled and forward records | default `Advisor` | `StockReport.jsx:31` |
| `advisor/EdgeCard.jsx` | 310 | One stock's measured odds (day and swing, long and short) | default `EdgeCard`, `Grade`, `OddsBar` | `Advisor.jsx:24`, `analyzer/Behaviour.jsx:10` |
| `advisor/advisorMath.js` | 123 | Pure arithmetic: rank, size, re-price, verdict, ticket | `headline`, `rankRows`, `qtyForRisk`, `planAt`, `driftR`, `dayStillOpen`, `verdictOf`, `ticketFor`, `tally`, `callLabel`, `signedR` | `Advisor.jsx`, `EdgeCard.jsx`, `analyzer/StockView.jsx:32` (`callLabel` only) |
| `advisor/useRisk.js` | 43 | Risk-per-trade in rupees, kept in `localStorage` | `useRisk` | `Advisor.jsx`, `EdgeCard.jsx` |
| `advisor/Advisor.test.js`, `advisorMath.test.js` | 83 + 83 | 3 page tests, 7 arithmetic tests | none | jest |
| `advisor/advisor.css`, `advisor-kite.css` | 1,103 + 496 | Board styles; Kite-layout overrides scoped to `.tm-page[data-view="advisor"]` | none | `Advisor.jsx:27-28`, `EdgeCard.jsx:17` |
| `autopilot/AutopilotPanel.jsx` | 388 | Research → Autopilot: proposals, scorecard, events, limits | default, stray `export { inr }` | `trade/Research.jsx:20` |
| `autopilot/Playbook.jsx` | 228 | Desk playbook chip and pane for one stock | `PlaybookChip`, `PlaybookPane`, stray `export { isNum }` | `analyzer/AiBrain.jsx:18` |
| `autopilot/Proposals.jsx` | 105 | Proposal cards with Review / Ignore | `ProposalCard`, `ProposalList`, `stateOf`, `outcomeText`, stray `export { when }` | `AutopilotPanel.jsx`, `Playbook.jsx` |
| `autopilot/useAutopilot.js` | 70 | Board and playbook readers | `useAutopilotBoard`, `usePlaybook` | `AutopilotPanel.jsx`, `analyzer/AiBrain.jsx:19` |
| `autopilot/Autopilot.test.js`, `autopilot.css` | 204, 354 | 8 tests; styles | none | jest; `*.jsx` |
| `daypicks/DayPicks.jsx` | 596 | Stocks of the Day page and its data hook | default, `useDayPicks` | `trade/Research.jsx:22` |
| `daypicks/DayPicks.test.js`, `day-picks.css` | 78, 599 | 2 tests; styles | none | jest; `DayPicks.jsx:14` |
| `setup/TradeSetup.jsx` | 549 | Trade setup: 15 readings, lean, tabs | default `TradeSetup` | `StockReport.jsx:33` |
| `setup/TradeSetup.test.js`, `setup.css` | 72, 634 | 1 test; styles | none | jest; `TradeSetup.jsx:11` |
| `now/NowView.jsx` | 372 | Now command screen | default `NowView` | `StockReport.jsx:32` |
| `now/NowView.test.js`, `now.css` | 138, 521 | 4 tests; styles | none | jest; `NowView.jsx:21` |
| `paper/Paper.jsx` | 478 | Paper trading page | default `Paper` | `StockReport.jsx:20` |
| `paper/paper.css` | 206 | Paper styles | none | `Paper.jsx:11` |

Searches run: Grep for `from "./(advisor|autopilot|daypicks|setup|now|paper|analysis)/…"` and
`from "../(…)/…"` over `src/`. `useRisk` and `advisorMath` have no importer outside `advisor/` apart from
`analyzer/StockView.jsx:32`. The Playbook is not a workspace of its own: it lives inside the Desk's AI brain
(`analyzer/AiBrain.jsx:520,594,608`). The re-exports at `AutopilotPanel.jsx:388`, `Playbook.jsx:228` and
`Proposals.jsx:105` have no importer found (search: `from "../autopilot/(Proposals|AutopilotPanel|Playbook)"` finds
only the component imports above).

CSS was read for its header comments, rule counts and `!important` counts, not rule by rule: analysis 209 rules,
flight 202, robot 51, snapshots 66, advisor 222 (11 `!important`), advisor-kite 104, autopilot 71, day-picks 117,
setup 129, now 103, paper 39. The Journal-anatomy classes (`wk-bar`, `tm-page`, `PageHead`) come from outside scope.

## 3. How each feature works today

Shared plumbing used throughout (outside this scope, read only to explain timing):

- `api(url, opts)` from `src/admin/api` is the JSON fetch helper used for every call.
- `everyVisible(fn, ms, { topics })` (`src/admin/visible.js:20-70`) calls `fn` every `ms` while the browser tab is
  visible, calls it at once when the tab is shown again after a missed beat, and — when `topics` is given — also
  calls it when the server publishes a change to one of those live (Server-Sent Events) topics, at most once every
  800 ms (`src/admin/visible.js:13`).
- `useTopics(topics, fn)` from `src/admin/live` runs `fn` when the server publishes one of the topics.

### 3.1 Trade Analysis — the Execution Lab (`analysis/TradeAnalysis.jsx`)

Mounted by `StockReport.jsx:343-344` as the "Trade Analysis" view (`StockReport.jsx:64`, flagged `superOnly`).

**Parts (tabs).** Eight parts, defined in `PARTS` at `analysis/TradeAnalysis.jsx:437-446`: Live board, A day,
Snapshots, Outcomes, Don't repeat, Robot, Coach, A period. They are drawn as the tabs of the shared `PageBar`
(`analysis/TradeAnalysis.jsx:516-531`). The file's header comment says "four parts" but lists eight
(`analysis/TradeAnalysis.jsx:1-14`).

**Which part opens first.** While NSE is open the page always opens on the Live board, whatever was last picked:
`marketOpenNow()` is true on Monday–Friday when the IST minute of the day is between 555 (09:15) and 930 (15:30)
inclusive (`analysis/TradeAnalysis.jsx:432-436`); the initial state uses it at `:449-453`. Otherwise the last part is
read from `localStorage` key `vpt.lab.mode` (`:41`, `:451`). The check does not know exchange holidays (it is a
weekday-and-clock test only) and it uses the browser clock (`Date.now()` + 5.5 h), not the server's exchange clock.

**Which day opens.** On mount it makes two calls in parallel: `GET /api/admin/analysis/lab?from=<today−59>&to=<today>`
and `GET /api/admin/analysis/days` (`:458-471`). The lab day is the later of (a) the last date in `lab.trend` and
(b) `days.days[0].date`, else `lastWeekday()` — today, or the Friday before a weekend (`:43-51`, `:463-465`). The
60-day lab answer is kept as `recent` and feeds the page bar; it is never refreshed after mount (`:466`).

**Page bar numbers** (`:519-525`), all server fields of the 60-day lab summary: "Lab day" (the chosen date),
"Score · 60 days" = `summary.score` with tone up at ≥ 75, warn at ≥ 50, else down (`:521`; the same thresholds at
`:81`), "Net · 60 days" = `summary.net`, "Exit efficiency" = `summary.efficiency`, "Days replayed" = `days`.

**Sticky layout.** The height of the page bar is measured and written to the CSS variable `--ta-head-h` on mount,
400 ms later, on a resize, and when the part or the figures change (`:479-493`); the part's own bar sticks under it
(`analysis/analysis.css`, `.lab-bar`).

#### 3.1.1 "A day" (`DayLab`, `analysis/TradeAnalysis.jsx:273-338`)

- Data: `GET /api/admin/analysis/lab/<date>`; the "↻ Replay again" button adds `?refresh=1` (`:278`, `:296`). Reloaded
  quietly on live topics `analysis` and `trading` (`:288`). The day's recorded flights come from
  `useFlightDay(date)` → `GET /api/admin/flight/day/<date>` (`analysis/LabExtras.jsx:240-260`), refreshed on topics
  `flight` and `analysis` (`LabExtras.jsx:254`).
- When `lab.available` is false the server's `reason` is shown (`:302`).
- KPI tiles (`:306-316`), every value a server field of `lab.summary`: execution score and label; net, trades,
  gross, charges; `capture` ("share of the move kept"); `ranOn` and `avoided`; best other exit (`lab.best.vsActual`
  and name); `efficiency`, `bestPossible`, `leftOnTable`; `late`, `onTime`, `avgGapMin`, `early`; `coachVsYours`.
  The score tooltip states the server's formula in words: "70 to start; the share of the move you kept adds or takes
  up to 20; each costly habit takes 8, each minor one 3; costs over 40% of the gross take 10" (`:82`) — this is the
  page's claim; the arithmetic is in `server/analysis/lab.js` (not in this scope).
- "The AI's exit levels" tile appears only when the day's flights carry AI level sets. It is a **browser count**:
  `aiLevelsOf(flights)` (`LabExtras.jsx:263-266`) takes every set that is not `failed` and has `outcome.t1`, and
  counts `sets`, `reached` (`outcome.t1 === "reached"`), `stopped` (`outcome.t1 === "stopped"`) and `given` (all
  sets, scored or not).
- `ExitTiming` table (`LabExtras.jsx:38-106`): one row per trade with `read.bestExit`; shows your exit, the best
  moment while in (`read.bestExit`, labelled "the least loss" when `kind === "least-loss"`), the gap
  (`read.timing.gapMin`; "late" when **> 2 minutes**, `LabExtras.jsx:90`), the best up to the square-off
  (`read.bestExitDay`), the replayed coach's exit (`read.coach.exit`, `read.coach.vsYours`) and
  `read.timing.efficiency`.
- `Rules` table (`TradeAnalysis.jsx:86-126`): the server's `rules[]` (your exits against stop 0.5% / target 1%,
  trailing 0.5%, break-even, hold to square-off, the coach — names at `:248`), with `net`, `trades`, `vsActual`.
- `Habits` list (`:128-152`): the server's `flags[]` (name, count, net, text, `major`).
- `Trades` table (`:172-271`): one row per trade; a click opens the detail row with `TradeChart`, the `whatIf`
  list and a best/worst line. Browser calculations here:
  - `RunBar` (`:155-168`): `span = max(0.5, mfePct, −maePct)`; `closePct = (exit − entry)/entry × 100` for a long,
    reversed for a short; a value x is placed at `50 + clamp(x, −span, span)/span × 50` percent.
  - "against yours" in the what-if list = `w.net − t.net` (`:249`).
- `TradeChart` (`LabExtras.jsx:109-203`): a hand-drawn SVG (640 × 180 view box) of `read.path` ([ms, price] pairs)
  with vertical marks for IN, YOU, BEST and COACH, a shaded held span, the entry line and — when a recording matches —
  the AI's first target as a horizontal line if it lies inside the price range (`:132-133`). A recording is matched to
  a journal trade by `flightOf`: same symbol and side, entries within **3 minutes** (`LabExtras.jsx:268`). The coach's
  signals shown under the chart are the recorded ones when a flight exists, else the replayed `read.coach.changes`;
  at most 14 are listed (`:134`, `:192`). `AiLevels` lists the last 6 sets with their outcome in words
  (`:205-237`); "N min after you left" = `round((ms − exitAt)/60000)` (`:209`).

#### 3.1.2 Live board with the exit coach (`analysis/LiveBoard.jsx`)

What it is: one "strip" per open cash position, each with a one-word signal from the server's exit coach (HOLD,
TIGHTEN, BOOK PART, EXIT NOW — `LiveBoard.jsx:22`), an exit pressure 0–100, the exit price, stop, next target,
reasons for and against, the order book, forecasts, exit levels, the AI's second opinion and the flight log.

- **Transport.** On mount: `GET /api/admin/flight` once, then an `EventSource` on `/api/admin/flight/stream` with two
  events — `board` (a whole board) and `pos` (a patch for one position, merged by `key`) (`:477-505`). If the stream
  errors the page marks itself not live and a fallback poll reads `/api/admin/flight` **every 2 seconds** (also on
  topics `trading` and `robot`) only while the stream is down (`:507`). The chip in the tower says "live stream" or
  "every 2 s" (`:594-596`). Note: this is a second SSE connection, separate from the shared live channel.
- **Tower chips** (`:590-622`): Market LIVE/closed (`b.marketOpen`), stream state, "Zerodha not connected",
  "quotes only" when connected but not streaming, minutes to square-off, market tide (`market.tide.score`, label),
  "NSE leans" (`market.forecast.word`), news mood, and "Open ₹…" — a **browser sum** of `advice.metrics.pnl` over the
  positions (`:577-583`). `totals.closed` is the sum of `landed[].pnl`; `totals.worst` (the highest pressure) is
  computed but never displayed (`:581`, no reader of `totals.worst` in the file).
- **Strip** (`:260-431`). Server fields shown as they arrive: `advice.state`, `advice.pressure`, `advice.headline`,
  `advice.exit {price, qty, how, limit, note}`, `advice.stop`, `advice.stopKind`, `advice.target`,
  `advice.reasons.exit[] / hold[]`, `advice.metrics` (last, pnl, gainPct, peak, givebackPct, minutesIn,
  minutesToSquareOff, vwap, vsVwapPct, rsi1, move3Pct, bid, ask, book {buyersPct, label, lean}, pulse
  {lean, score, low, high}), `p.news`, `p.ai`, `p.events`. The tooltip states the server's thresholds: "EXIT NOW
  from 70 in profit, from 55 at a loss" (`:307`). One browser calculation: "% away" of the next target =
  `(target − last)/last × 100 × (long ? 1 : −1)` (`:331`).
- **Path chart** (`Path`, `:43-84`): hand-drawn SVG (560 × 150). Points are `p.path` plus the last price at `p.at`.
  Horizontal lines: entry, stop, the coach's target (dropped when it equals an AI target within ₹0.011, `:28`, `:52`)
  and each open AI target. Vertical scale padded by 8% of the range (`:56`).
- **Pressure band** (`:87-97`): the last 120 frames `[time, pressure, stateIndex]`, each a bar of height
  `max(8, pressure)` percent, coloured by state index 0–3.
- **Exit levels** (`ExitLevels`, `:114-258`). The ladder is built in the browser from `p.map.anchors` (the desk's
  level map: price, label, touchPct, strength, held). For each anchor "% away" = `(price − last)/last × 100`
  (`:121`). The AI's chosen targets (`levels.targets`), its turn level (`levels.reversal`) and the stop
  (`levels.stop`) are tagged onto the matching rows (match within ₹0.011) or added as new rows (`:122-132`); a NOW
  row is added; rows sort by price, highest first (`:134`). A set with `failed: true` is not shown as levels
  (`liveSet`, `:30`) and a warning says the coach's own target and stop stand (`:157-162`). Rejected choices are
  listed in a fold (`:243-252`). The record line shows `levelsRecord.text` when `judged > 0` (`:253-255`).
- **Evidence chip.** `usePositionEvidence` (from `analyzer/EvidenceCard`, outside scope) is given every position's
  symbol and side and returns the evidence desk's 15-minute reading per position, drawn by `PositionEvidence` in the
  strip head (`:474`, `:281`, `:643`).
- **Sounds.** When a position's state changes to `exit-now` the page plays `chime("danger")`; to `book-part`,
  `chime("warning")`; when an AI target's status first becomes `reached`, `chime("success")` (`:516-535`). The first
  look at a position never sounds (it needs a previous state). Mute is kept in `localStorage` key `vpt.flight.mute`
  (`:21`, `:567-575`).
- **Exit button** (`:275`, `:289-291`): calls `trade.openTicket({symbol, exchange, side: opposite, product,
  quantity})` — the quantity is `advice.exit.qty` when the state is `book-part`, else the whole position. It is
  disabled unless `trade.connected && trade.enabled`. It opens the order ticket; it does not send an order.
- **Landed today** table (`:652-703`): server rows (`landed[]`): pnl, peak, givebackPct, `coachExit`, exit.
- **Derivatives** are listed as "Not coached" (`b.other`, `:646-650`).
- **Failure.** No board and an error → the error alert (`:585-586`); no positions → an explanatory card with a
  button to "A day" (`:626-641`); `b.watch.error` is shown when connected (`:624`).

#### 3.1.3 Snapshots, Outcomes and "Don't repeat" (`analysis/Snapshots.jsx`)

- **Snapshots** (`DaySnapshot`, `:201-265`): `GET /api/admin/analysis/snapshot/<date>` (`?refresh=1` from "↻ Build
  again"), reloaded quietly on topics `analysis` and `trading` (`:203-215`). Tiles are server fields of
  `s.summary`: `peak {pnl, clock, holding}`, `net`, `trades`, `givenBack`, `leftOnTable`, `booked`, `gaveBack`,
  `leftEarly`, `neverPaid` (`:233-239`). `DayCurve` (`:42-107`) is a hand-drawn SVG (640 × 190) of
  `s.day.curve` ([ms, pnl] pairs) with the peak and trough marked, hour grid lines at 10:00–15:00 IST (built with an
  explicit `+05:30` offset, `:58`) and a strip under the curve showing when each trade was open (rows cycle over
  three lanes, `:95`). `PeakTable` (`:109-172`) shows each trade's `peak`, exit, `leftOnTable`, `gapMin` ("at the
  peak" when ≤ 2 minutes, `:157`) and `outcome {name, tone, text}`. `Timeline` (`:174-199`) lists `s.moments`; the
  live-board kinds (`signal`, `level`, `alert`, `ai`, `:39`) are hidden behind a check box.
- **Outcomes** (`:283-434`): `GET /api/admin/analysis/outcomes?from=&to=` for 7, 30 or 90 days, or no range for
  "All" (`:269-297`); the period is kept in `localStorage` key `vpt.outcomes.period`. There is **no live refresh**
  on this part. Tiles are `r.summary` fields (`trades`, `net`, `peakOnOffer`, `took`, `leftOnTable`,
  `missedAfter`). Filtering by outcome and sorting (by date as sent, by net ascending, or by left-on-table
  descending) happen in the browser (`:300-306`). A row click opens that day's Snapshot (`:399`,
  `TradeAnalysis.jsx:495-498`).
- **Don't repeat** (`Learnings`, `:566-641`): `GET /api/admin/analysis/learnings` once on mount (no live refresh);
  `PUT /api/admin/analysis/learnings/<id>` with `{status}` or `{note}`; `POST /api/admin/analysis/learnings` with
  `{text, rule}` (text must be at least 4 characters, `:631`); `DELETE` for the trader's own lessons
  (`:589-597`). Each write returns the whole register, which replaces the state. The list is split in the browser
  into "avoid" and "keep" (`:599-600`); habits flagged `relapse` (back after being marked mastered) get a banner
  (`:601`, `:611-615`). Each row shows server fields: `count`, `days`, `wins`, `cost`, `state`
  (repeating/new/easing/quiet/strength/own, `:438`), `lastSeen`, `daysSince`, `status`
  (open/working/mastered/ignored, `:439`), `note`, `rule`, `recent[]`.

#### 3.1.4 Coach (`CoachView`, `analysis/LabExtras.jsx:273-423`)

`GET /api/admin/analysis/compare/<date>`, reloaded on topic `analysis` (`:278-289`). Everything is a server field:
`headline`, `enough`, `prevent[]` (habit, kind again/new/"keeps coming back", today's count and net, evidence,
action), `keep[]`, `versus[]` (today, usual, `better` true/false/null), `similarDays[]`, `similarTrades[]`,
`baseline.days`. The browser only formats: `fmt` rounds to one decimal or prints rupees (`:270`).

#### 3.1.5 A period (`PeriodLab`, `analysis/TradeAnalysis.jsx:340-429`)

`GET /api/admin/analysis/lab?from=&to=` for 7, 30 or 60 days (`:36-40`, `:343-352`); the period is kept in
`localStorage` key `vpt.lab.period`. No live refresh. Shows `summary` tiles, two `Spark` lines of
`trend[].score` and `trend[].efficiency`, `lessons[]`, the same `Rules` and `Habits` components, and two `HBars`
charts: net by entry hour (`byHour`) and net by entry context (`context`). The 60-day choice repeats the call the
page already made on mount (see 7c).

#### 3.1.6 Robot — the paper robot (`analysis/Robot.jsx`)

Five views kept in `localStorage` key `vpt.robot.view` (`:856-872`): Today, Robot vs you, Day picks, Learning,
Level book. The shared list of recorded days comes from `GET /api/admin/robot/days` every **30 s** (`:873`), filtered
in the browser to days with trades, open positions or a comparison (`:874`). The local `useLoad` hook polls with
`everyVisible` on topics `robot` and `paper` (`:28-42`).

- **Today** (`:175-344`): `GET /api/admin/robot` every **5 s** (`:176`). Shows `settings.on`, `settings.capital`,
  `settings.riskPct`, `b.live`; tiles `day.net`, `day.netPct`, `day.trades`, `day.winPct`, `day.wins`; open
  positions (`open[]`: pnl, `r`, stop, t1, t2, `t1Hit`, `peakR`, score, agree, level name, first reason); finished
  trades (`closed[]`: net, `netR`, `why`, `outcome`); the latest decisions; the newest log line. Two controls:
  "Switch on/off" → `PUT /api/admin/robot/settings {on}` and the check box "AI review after the close" →
  `PUT /api/admin/robot/settings {withAi}` (disabled without an AI key) (`:180-191`, `:207-212`).
- **Flight recorder** (`Flight`, `:88-173`): `GET /api/admin/robot/day/<date>` when a day is picked; each trade
  opens to `FrameChart` (hand-drawn SVG 640 × 170 of `frames` `[ms, price, …]` with entry, first stop and target 1
  lines, the peak and the exit), the events timeline and the decisions ("taken"/"skipped" with the reason).
- **Robot vs you** (`VersusYou`, `:348-516`): `GET /api/admin/robot/compare/<date>` (`?refresh=1` from "↻ Compare
  again"). Shows `you` and `robot` (net, trades, winPct, efficiency), `gap`, `lessons[]`, `pairs[]` (stocks both
  traded: `youLaterMin`, `entryEdgePct`, `exitEdgePct`, `better`), `robotOnly[]`, `youOnly[]` with the robot's
  reason, `habits[]` with the answering rule, and `sample`. The many-day line uses `days.summary`
  (`:375-379`). All arithmetic is the server's ("arithmetic on the two days — no AI", `:394`).
- **Learning** (`:544-716`): `GET /api/admin/robot/learning` every **8 s** (`:545`). Shows the graduation card
  (`skill.graduation`: studied, target, state, text), the history card, two buttons — "Study the NIFTY 100 now" →
  `POST /api/admin/robot/study`, and "Review <last day> again" → `POST /api/admin/robot/improve {date}`
  (`:573-580`) — a line chart of out-of-sample average R of suggested levels against the average level
  (`skill.series`, only rows with `evaluated` and a numeric `avgR`, `:566`), the robot's cumulative paper P&L and
  rolling share of mistakes (`curve[].cum`, `curve[].rollBad`), the mistakes table, the corrections list (status
  active/kept/reverted/vetoed, `:522-523`), the AI coach's latest note (`notes[0]`) and the rulebook table
  (`rules.rows`: param, value, start, changed).
- **Level book** (`:720-852`): `GET /api/admin/robot/levels[?symbol=]` (no polling; refetched on every keystroke in
  the stock box because the URL depends on `symbol`, `:722`, `:735`). Shows `rows[]` (symbol, kind, level, play
  bounce/break, side, entry, stop, target, riskPct, trigger, `ev` in R, `hit` %, own/pooled record), `kinds[]`,
  the stock's own `records` (first 12), and the gating message when `d.gated` (fewer than `minSessions`). The
  footnote states the server's test rule: first touch on 5-minute bars, break = a close 0.2 ATR beyond, stop
  0.6 ATR, target 1.5R, out after two hours or at the last bar before square-off (`:849`).

#### 3.1.7 Robot → Day picks, the "predictor" (`analysis/DayPicks.jsx`)

Not the same thing as Stocks of the Day (3.4). `GET /api/admin/robot/predictor` every **15 s**, also on topics
`robot` and `analysis` (`:21-35`, `:89`). Shows: the state chip (graduated / not-yet / learning), the definition of
a "clean directional day" (a move of 0.6 × the stock's average daily range from the 9:30 price before 0.3 × against
it, `:124`), tiles (`nextDate`, `summary.baseRate`, `summary.topRate`, `summary.dirHitPct`, `summary.dirCalls`,
`summary.evaluated`), the top **15** picks (`:158`) each with `p`, `base`, `stockRate`, `stockN`, side and
`pUp`, reasons, average range and the Level Book's levels, and "what it has learned" (`points[]` grouped by kind;
10 stock points, 8 of the others, `:205`). One browser calculation: `rolling(series)` — the mean of `top` and of
`base` over the trailing **20** sessions (fewer at the start), × 100 and rounded (`:77-83`). The side percentage is
`pUp` for a long lean and `1 − pUp` for a short lean (`:165`). "Check now" → `POST /api/admin/robot/learn`
(errors are swallowed, `:94-103`). `HistoryCard` (`:38-74`) shows the stored year of NIFTY 100 five-minute bars:
stocks, sessions, bars, size, how many are current, the running job.

#### 3.1.8 Day book (`analysis/DayBook.jsx`) — mounted by the Journal, not by Trade Analysis

Imported by `trade/Journal.jsx:20`. Three views (`:898`): Dashboard, Daily reports, and an opened day.

- **Calls.** `GET /api/admin/analysis/days` (list + `settings`), `GET /api/admin/analysis/analytics?from=&to=`
  (`:819-839`); both re-run on topics `analysis` and `trading` (`:841-844`) and after any change. A day:
  `GET /api/admin/analysis/day/<date>` (`:460`), `PUT …/day/<date>` with `{notes}` (`:388`), `POST …/day/<date>/ai`
  (the AI analysis button, `:510`), `DELETE …/day/<date>` after a confirm dialog (`:488-492`). Setting:
  `PUT /api/admin/analysis/settings {withAi}` (`:863-870`).
- **Ranges.** 7, 30, 90, 365 days, All, Custom (`:22-29`), kept in `localStorage` key `vpt.analysis.range`
  (`:30`); the custom range itself is not kept.
- **Dashboard** (`:59-215`): thirteen KPI tiles from `analytics.totals` (net, grossProfit, grossLoss, charges,
  winRatePct, trades, greenDaysPct, profitFactor, payoff, avgNetPerDay, expectancyPerTrade, bestDay, worstDay,
  maxDrawdown, worstStreak, avgScore). The change against the period before is a **browser calculation**
  (`delta`, `:36-43`): `d = cur − prev`; the percentage is `round(d/|prev| × 100)` when `prev ≠ 0`; "better" is up
  or down depending on the measure. Charts: cumulative net/gross line, daily bars, waterfall, charges donut,
  weekday and hour bars, rolling 10-day win rate and process score, a calendar heat map, the drawdown line, best and
  worst stocks, and the practices tables.
- **Daily reports** (`DaysTable`, `:289-372`): sortable in the browser; the total row is a browser sum of trades,
  wins, profit, loss, charges and net, and its win % = `wins/trades × 100` (`:302-313`, `:361`). The sort toggle's
  first click on any column sorts descending (`:322`, both branches of the ternary are −1).
- **A day** (`DayView`/`DayBody`, `:452-792`): tiles from `d.summary`, `d.margin`, `d.score`; "Why profit/loss
  today" from `d.ai` when present, else `d.why[]`; good and bad practices; advice; charges; by hour; by stock; every
  trade; then the notes editor (text ≤ 4000 characters, a 1–5 rating, a mood, up to 8 lessons of ≤ 300 characters,
  `:376-450`).
- The embedded `ConsoleMatch` panel (from `trade/`, outside scope) is shown above the tabs except on a day
  (`:894`).

#### 3.1.9 The charts (`analysis/charts.jsx`)

All charts are **hand-drawn SVG; no chart library is imported** (`analysis/charts.jsx:1-6`, the only import is
React). Exports: `rs`, `rsSigned` (rupee formatters with Indian digit grouping, `:11-12`), `short` (1.2K, 3.4L,
1.1Cr, `:14-21`), `dayLabel`, `dayLong`, `tone`, `niceScale`, `LineChart`, `DailyBars`, `HBars`, `Waterfall`,
`Donut`, `Calendar`, `Spark`, `COLOR`.

- `niceScale(min, max, n = 4)` (`:45-60`): `step0 = (max − min)/n`; `mag = 10^floor(log10(step0))`; the step is 1, 2,
  5 or 10 × `mag` chosen at the cut-offs 1.5, 3 and 7; the ends are floored and ceiled to the step.
- `Plot` (`:63-126`): margins 46/10/10/24; width from a `ResizeObserver` with a minimum of 240 px and a fallback of
  640 px when no observer exists (`:29-42`); hover picks the nearest index; arrow keys move it; an x label is drawn
  every `ceil(n / max(2, floor(width/70)))` points (`:80`).
- `LineChart` (`:131-157`), `DailyBars` (bar width `clamp(iw/n × 0.68, 2, 24)`, `:168`), `HBars` (bar length
  `|value|/max × 50%` from a centre line, `:197`), `Waterfall` (`:208-234`), `Donut` (stroke-dash segments with a
  2-unit gap, `:237-264`), `Calendar` (one 16 px square per weekday, opacity `0.28 + 0.72 × |net|/maxAbs`,
  `:267-325`), `Spark` (90 × 26 polyline, `:328-341`).
- Other hand-drawn SVGs in this folder that do not use `charts.jsx`: `Path` (LiveBoard), `TradeChart` (LabExtras),
  `DayCurve` (Snapshots), `FrameChart` (Robot).

**Where each `charts.jsx` component is used** (Grep over `src/`):

| Component | Used in |
|---|---|
| `LineChart` | `DayBook.jsx:115,169,184`; `DayPicks.jsx:139` (rolling clean-day %); `Robot.jsx:591,601,602`; `trade/Journal.jsx:707`; `trade/JournalCharts.jsx:489,492,541`; `trade/JournalPro.jsx:297` |
| `DailyBars` | `DayBook.jsx:124`; `trade/JournalCharts.jsx:500` |
| `HBars` | `TradeAnalysis.jsx:416,422`; `DayBook.jsx:156,162,193,199,732,736`; `trade/JournalCharts.jsx:526-562` |
| `Waterfall` | `DayBook.jsx:130,707`; `trade/JournalCharts.jsx:480` |
| `Donut` (this one) | `DayBook.jsx:132` only. The other `Donut` imports in `daypicks`, `home`, `review` come from other chart files (`review/charts`, `home`), not this one |
| `Calendar` | `DayBook.jsx:178`. (`trade/Journal.jsx:724` draws a `Calendar` that is not imported from here, inferred from its import line `Journal.jsx:18`, which takes only `LineChart`) |
| `Spark` | `DayBook.jsx:52`; `TradeAnalysis.jsx:387,391`. (`analyzer/OrderBook.jsx:212` has its own `Spark`) |
| `niceScale` | `stock/indices/IndexCharts.jsx:6` |
| `rs`, `rsSigned`, `tone`, `dayLong`, `short` | every file in `analysis/`, plus `JournalCharts.jsx` |

### 3.2 Advisor (`advisor/Advisor.jsx`, `EdgeCard.jsx`, `advisorMath.js`, `useRisk.js`)

Mounted by `StockReport.jsx:330` as the "Advisor" view. It is **not** `superOnly` (`StockReport.jsx:61`), so every
signed-in person with the Stock workspace sees it; "Trade Analysis", "Positions" and "Journal" are `superOnly`
(`:58,64,65`).

**First screen.** From the top: a head card with "Risk per trade" (a rupee box) and a radio group All / Favourable /
A and B only (`Advisor.jsx:777-792`); a sticky bar with five figures (`:795-808`); then, if the board has rows,
"Best readings today" (up to three cards), the charts panel `AdvisorInsights` and the AI review `PageAi` (`:814-818`);
a one-line tally of proven / promising / unproven / no-edge counts (`:820-841`); the board (table, or cards on a
phone or under 1,280 px, `:849-890`); on a wide monitor (`SPLIT`) a side panel with the picked stock's full reading
(`:893-912`); finally the pooled record, the forward record and a folded "How to read this" (`:914-920`).

**What it reads and how it refreshes.**

| API | Trigger | Refresh |
|---|---|---|
| `GET /api/admin/market/edge` (the board: rows, `proof`, `pooled`, `building`, `at`) | mount, then a self-timed loop | `setTimeout` loop: every **3 s** while `building > 0`, else every **60 s** (`:723-728`); also on live topics `market` and `research` (`:740`). First paint uses `peek(url, 10 min)` cached copy (`:691`) |
| `GET /api/admin/market/signals` (forward record) | after each board read where `building === 0` | same loop (`:726`) |
| `GET /api/admin/market/status` (`mode`) | mount and on topics | decides whether ticks stream: `useLiveTicks(symbols, mode === "kite")` (`:748`) |
| `GET /api/admin/market/edge/<symbol>[?refresh=1]` | only `EdgeCard` used standalone (the Desk's "Behaviour" tab) | once on mount; a "Refresh" button adds `?refresh=1` (`EdgeCard.jsx:179-195,303`) |
| `usePageReview("advisor", { symbols })` → `/api/admin/review/advisor` | mount | every 120 s and on topics `research`, `market` (`review/PageAi.jsx:57`) |

**Server fields vs browser calculations.** Everything statistical is a server field and is only formatted here: the
board's `best {kind, side, grade}`, `kinds.{day,swing}.{long,short}.{live, oos, grade, plan, why}`, `live.winPct`,
`live.n`, `live.winLoPct`, `live.expR`, `live.expRLo`, `oos.{trades, winPct, expR, t, pf, maxDdR, recent, base,
calibration}`, `forward.{d1,d3,d5,d10}.{avgPct, upPct}`, `proof.A/B {trades, t, expR}`, `pooled`, `warning`. The
browser calculations (all in `advisorMath.js` unless noted):

- `rankRows`: sort key `[grade rank A=3 B=2 C=1 none=0 unavailable=−1, live.expRLo]` descending, then symbol A–Z
  (`advisorMath.js:26-38`).
- `planAt(rules, side, ref, atr)`: `risk = rules.stopAtr × atr`; stop = `ref ∓ risk`; target = `ref ± targetAtr × atr`;
  every price rounded to the 5-paise tick (`onTick`); `riskPerShare = r2(risk)`; `rr = targetAtr / stopAtr`
  (`:50-62`). Used only for **swing** readings, so a swing plan follows the live price; a day plan is the server's plan
  measured from the open (`Advisor.jsx:71`).
- `qtyForRisk(risk, riskPerShare) = floor(risk / riskPerShare + 1e-9)`, 0 when either is not positive (`:41-44`).
- `driftR = (last − entryRef) / riskPerShare` for a long (reversed for a short), rounded to 2 places (`:68-71`).
  `dayStillOpen`: not usable when drift ≤ −1 ("past this plan's stop") or ≥ +0.5 ("already moved … R from the open")
  (`:74-80`).
- `verdictOf(rec, proof)`: "Held up" when trades ≥ `proof.A.trades`, t ≥ `proof.A.t` and expR > `proof.A.expR`;
  "Positive, not conclusive" when trades ≥ `proof.B.trades`, t ≥ `proof.B.t`, expR > 0; "Lost money after costs"
  when t ≤ −`proof.B.t` and expR < 0; else "No edge shown" (`:83-90`). The A and B numbers come from the server
  (`board.proof`), so the thresholds are not in this scope.
- `ticketFor`: side BUY for long, SELL for short; product `CNC` for a swing long, `MIS` otherwise; quantity
  `max(1, qtyForRisk)`; carries `plan {stop, target, risk, source}` (`:96-107`).
- `tally`: counts by grade; unavailable rows count as "pending" when `pending` or no reason, else "none"; warnings
  counted from `row.warning` (`:110-123`).
- Page maths: `moneyOf` = risk `qty × riskPerShare`, reward `qty × |target − entryRef|` (`Advisor.jsx:191-196`);
  the live "change %" = `(last − prevClose)/prevClose × 100` from the tick store (`:55`); `bestSideOf` picks for each
  of day and swing the side with the higher grade, tie broken by `live.winPct` (`:136-143`); `afterOf` shows the
  swing table's `d1` (next session) for a day call and `d10` for a swing call (`:170-176`).
- "Best readings today": rows with `best`, grade A or B, and not a swing short, first three of the ranked list
  (`:291-295`).

**Ticket button.** `TicketButton` calls `trade.openTicket(...)` (`:78`). It is enabled only when trading is switched on
and Zerodha connected, the grade is A or B, a plan exists, the side is tradeable (a swing short is a "warning, not a
trade", `:70`) and, for a day plan, `dayStillOpen` is ok (`:75`). It opens the ticket; it sends nothing.

**Standalone `EdgeCard`.** Renders Day and Swing, each as a long card and a short card (`Side`), the `After similar
days` table for 1, 3, 5, 10 sessions, the six "Most similar days" (`analogs`), a calibration table ("Were its
odds honest?") and `KnowledgeChecks` (from `../engine`, outside scope). The footnote states costs assumed: 0.25% a
swing trade and 0.1% a day trade (`EdgeCard.jsx:290`); these are the page's claim, the arithmetic is on the server.

**Risk setting.** `useRisk` keeps rupees in `localStorage` key `vpt.advisor.risk`, default 1000, clamped to
0–10,000,000 and rounded; an empty box is not saved; other tabs are told through a `vpt:risk` window event and the
`storage` event (`useRisk.js:6-43`).

**Failure and closed market.** A load error shows an `Alert` and keeps the old board (`Advisor.jsx:712-715`). Rows
with `available: false` show the server's `error`, "Measuring…" while `pending`, or its `reason`
(`:326-328`). Outside market hours nothing changes in the code: prices fall back to `row.last` or `row.close`
(`:68`). An empty watchlist shows "Your watchlist is empty" (`:848`).

### 3.3 Autopilot (`autopilot/*`)

The Autopilot is a server-side watcher (see the server reader). This folder only shows its board and one stock's
playbook; the file headers and the on-screen text say it never sends an order (`AutopilotPanel.jsx:1-3`,
`Proposals.jsx:1-2`).

**Two mount points.**

1. `AutopilotPanel` inside Research → "Autopilot" tab (`trade/Research.jsx:42,455`). First screen: a header (title,
   "Watching N stocks" / "Switched on, but not running on this server" / "Switched off", last pass time, holiday or
   closed-today note, a "N new proposals" badge, Hide/Show), an introduction paragraph, and four tabs:
   Proposals, Scorecard, Events, Limits (`AutopilotPanel.jsx:331-360`).
2. `PlaybookChip` + `PlaybookPane` inside the Desk's AI brain, only when `wantIntra` is true
   (`analyzer/AiBrain.jsx:594,608`).

**APIs and refresh.**

| API | Where | Refresh |
|---|---|---|
| `GET /api/admin/autopilot` (board: `on`, `watching`, `universe`, `lastTick`, `today`, `settings`, `proposals`, `events`, `custom`, `learned`, `calibration`, `lessons`, `error`) | `useAutopilotBoard` | on mount, every **30 s** while the tab is visible, and on live topic `autopilot` (`useAutopilot.js:11-30`) |
| `GET /api/admin/autopilot/playbook/<symbol>` | `usePlaybook` | on mount and symbol change; a 5 s ticker re-reads when 20 s have passed while the server says `open` is true, else when 300 s have passed; hidden tabs skip; and on topic `autopilot` (`:33-70`) |
| `PUT /api/admin/autopilot/settings` | Limits form (`AutopilotPanel.jsx:36`) | on save, then the board is re-read |
| `POST /api/admin/autopilot/events`, `DELETE /api/admin/autopilot/events/<id>` | Events tab (`:84,95`) | on action |
| `POST /api/admin/autopilot/recalibrate` | "Study now" (`:181`) | on press |
| `POST /api/admin/autopilot/proposals/<id>/opened` or `/ignored` | proposal buttons (`Proposals.jsx:39`) | on press |

**Roles.** The tab list is filtered in the browser: a person who is not `superadmin` sees only Events and Scorecard
(`AutopilotPanel.jsx:353`); Limits, Proposals, event add/remove and "Study now" are shown to `superadmin` only
(`:360,381`, `canEdit={owner}`). The server's own guard is outside this scope.

**Proposals.** `stateOf(p, now)` (browser, `Proposals.jsx:20-27`) turns a proposal into one word: `blocked` (status
`blocked`), `won`/`lost` (has `outcome`, sign of `outcome.r`), `ignored`, `stale` (`Date.parse(p.expiresAt) < now`;
the text says "Past its 30 minutes"), `opened`, else `new`. A card shows side, symbol, quantity, label, time, price,
stop, targets, risk, reward:risk and position value, then the reasons. "Review the order" calls
`trade.openTicket({...p.ticket, note})` and then posts `opened` (`:46-50`); it is disabled unless trading is on and
Zerodha is connected, or while busy. "Ignore" posts `ignored`. The panel groups proposals: **waiting** = `new` +
`opened`, **earlier** = the rest not blocked (first 15), **refused** = blocked (first 15, in a `details`)
(`AutopilotPanel.jsx:325-328,364-376`). Without capital set, an info note says every proposal is refused (`:362`).

**Scorecard.** "Its own proposals" line: `n` graded, `winRate`, `avgR`, `totalR`, `profitFactor`, how many ended at
target, stop or time, and a per-setup table whose status is "Paused: its last proposals lost" when `s.paused`,
"Running" when `s.n >= 12`, else "Too few to judge" (`:217`). Then "The research itself, graded on a year of history":
`cal.overall` (stocks, sessions, `called` with lean ±22 or more, `hitPct`, `baseUpPct`, `avgCalledPct`, `t`), a
bucket table, a "voices" table with verdict and "suggested weight ×multiplier", the server's `rule` text and the
list of `lessons` "written into the file every AI feature reads" (`:228-306`). All values are server fields.

**Events.** Lists the first 40 `board.events` with date, days away, title, symbols, impact badge (high = down tone,
medium = warn, low = flat), `size ×` factor and "no overnight". The add form (date, kind, stocks, IST time, title
≤ 100 chars, note ≤ 240 chars) is for superadmins; only events whose id is in `board.custom` can be removed
(`:101-123`). Kinds: Company results, RBI policy, US Fed, Budget, Policy / data release, Other (`:14`).

**Limits form** (`Settings`, `:26-73`): check boxes "Autopilot on" ("prepares from 8:45, watches 9:30–2:45, proposes
and grades" is the screen's wording) and "Tell me on Telegram"; numeric fields `capital` (step 1000), `riskPct`
(0.05), `maxPositionPct`, `maxSectorPct`, `maxGrossPct` (step 1), `minRR` (0.1), `maxProposals` (1); and a text box
of stocks never to propose (split on spaces and commas). Hints say risk is "never above 2" per cent; the validation
is on the server.

**Playbook pane** (`Playbook.jsx`). Server fields only: regime word and `er`, `atrPct`, `atrRank` ("higher than N% of
its last 120 days"), `bbRank`; the lean `call`, `score`, `agreement`, `reliability`; today's events; proposals;
`sizing` (the lean's setup run through the risk gate, with `reasons[]`); entry scenarios each with a status
(`waiting`, `armed`, `breaking`, `triggered`, `late`, `invalid`, `expired`, `Playbook.jsx:10-18`), plan (enter, stop,
two targets, risk per share, reward:risk, size factor) and a "what cancels it" fold; advice scenarios; a day script
table (When IST / What usually happens / What to do); upcoming events. The footer says the watch runs "every 30
seconds from 9:30 to 2:45 PM" (`:222`). The chip counts entry scenarios, those `armed` or `breaking`, and proposals
with status `new` (`:23-38`).

### 3.4 Stocks of the Day (`daypicks/DayPicks.jsx`)

Mounted as Research tab "Stocks of the Day" (`trade/Research.jsx:38,375`); the data hook `useDayPicks` is called by
`Research.jsx:280` and passed down as props, so the data is read even while another Research tab is showing (inferred
from the hook being in the parent).

**Data.** `GET /api/admin/daypicks` every **30 s** while visible and on topic `daypicks`
(`DayPicks.jsx:28-31`); while the response carries a `job` (a scan or learn run) it is also re-read every **4 s**
(`:32-37`). Actions (superadmin only, `:516`): `POST /api/admin/daypicks/refresh` ("Scan now" while the phase is
`open`, else "Read the morning data"; disabled without Zerodha) and `POST /api/admin/daypicks/learn` ("Check & learn
now") (`:484-496,518-525`). Live prices: `useLiveTicks(symbols, connected && phase === "open" && symbols.length)`
for at most 60 symbols (picks plus the day's calls) (`:479-481`).

**First screen.** Overview card (phase chip, "NIFTY 500 · … scanned HH:MM · N stocks → N liquid and active → N read →
N qualify", job progress bar, breadth bar of advancers and decliners of the Nifty 500 with NIFTY and SENSEX change);
six tiles; then one card per pick (long green, short red) (`:504-551`). With no list, a message explains the phase:
open ("scan runs every three minutes from 9:20"), pre ("first scan runs at 9:20 AM"), or after hours (`:553-562`).

**Which list is shown.** `shownSnap(d)` returns `d.snap` except when `d.stale` and the phase is `pre` or `open`: a
stale list is never shown during a session (`:231`).

**Browser calculations.** Almost all figures are server fields (`x.score`, `x.chance`, `x.plan`, `d.rsi`, `d.adx`,
`d.rvol`, `d.vsVwapPct`, `d.mom15Pct`, `d.fromOpenPct`, `d.rangeAtr`, `d.buyShare`, forecasts, `x.record`,
`d.record.*`). The browser works out:

- Provisional state of an unsettled call (`CallState`, `:51-72`): `risk = |entry − stop|` (1 if zero), `R = (price −
  entry) × side / risk` where `side = +1` long, −1 short; a settled call shows the server's `outcome.result` and
  `outcome.netR`. The word "(provisional)" marks the live case.
- Forecast percentage: `round(pUp × 100)` for a up lean or no lean, `round((1 − pUp) × 100)` for a down lean (`:78`).
- Tile "Long candidates" = count of `side === "long"` in the list; "Short" = the rest (`:235`).
- Breadth widths `adv/total` and `dec/total` with `total = adv + dec + flat || 1` (`:274,278-279`).
- Colour rules: RSI above 80 or below 20 is "warn"; otherwise sign of `(rsi − 50) × side`; MACD, VWAP and order-book
  colours by sign × side; volume green from 1.3× (`:164-173`).
- "Strength" meter width = `score %` (`:126`).

**Sections.** Close to qualifying (`s.watch`), To watch (`d.candidates`, from daily candles: "No call is made before
9:30"), Calls table of `d.callsDate` with +5 and +15 minute results and whether the 15-minute forecast was right,
`PageAi page="daypicks"`, four charts (long-vs-short donut, strength bars, last 12 days' net R, past-year strength
bands) built from `review/charts` (`Bars`, `Donut`), and a fold "How it learns" with the model's unseen-session test
(`m.evaluation.topModel`, `topRules`, `all`) and the learned factors (`d.learning.factors`, top 6 by distance from 1)
(`:290-470`). The footer states no order is placed.

**Not to be confused with** the Robot's "Day picks" (3.1.7): that is the robot's ranked next-session list from
`/api/admin/robot/predictor`; this is NIFTY 500 intraday long and short from `/api/admin/daypicks`.

### 3.5 Trade setup (`setup/TradeSetup.jsx`)

Mounted by `StockReport.jsx:332`. **API:** `GET /api/admin/market/setup`, first paint from `peek(url, 5 min)`, then on
mount and every **15 s** while visible, plus topic `setup` (`TradeSetup.jsx:291,296-308`). The server refreshes the
futures and option chains every two minutes in a session (page text, `:333`). A read error keeps the last good copy.
AI review: `usePageReview("setup")` and `PageAi page="setup"` (`:295,358`).

**Tabs** (`usePageTab("setup", …)`, `:19-27,293`): All 15, Levels, Options, Flows · PCR · VIX, Build-ups, Delivery
& ban. Each is a `PagePart`, kept mounted; "All 15" shows the glance, insights, AI review and the lean card, and the
other five parts carry `all="all"` so they show there too (`:354-542`).

**First screen ("All 15"):** a Glance row: setup lean (label, score, % agreeing, a meter), NIFTY 50 and NIFTY BANK
(price, above or below pivot, nearest support and resistance), SENSEX (`SensexNow`, outside scope), flows and mood
(FII, DII, PCR, VIX), F&O breadth, F&O ban count and names (`Glance`, `:192-250`).

**Server fields:** `lean {label, score, agreement, votes[], readings, of}`, `nifty`/`bank` `{available, spot, pivot,
r1-r3, s1-s3, prevHigh/Low/Close, basedOn, walls, read}`, `options.{niftyCalls, niftyPuts, bankCalls, bankPuts}
{maxOi, maxAdded, maxShed, changeKnown, expiry}`, `flows {fii, dii, date}`, `pcr`, `maxPain`, `vix`, `build`/`prevBuild
{counts, lists, all}`, `delivery[]`, `deliveryAsOf`, `ban {symbols, date}`, `record {called, right, hitRate, rule}`,
`errors`, `asOf`, `sessionOn`, `connected`.

**Browser calculations:**

- `leanCls`: green when `lean.score ≥ 12`, red when `≤ −12` (`:323`); the meter position is `clamp(50 + score/2, 0,
  100)` percent (`:206`).
- `nearest(x)`: the last of [S3, S2, S1, Pivot, R1, R2, R3] at or below spot is support; the first above spot is
  resistance (`:129-135`).
- `LevelBar`: position of a value v is `clamp((v − s3)/(r3 − s3) × 100, 0, 100)`; the fill runs between the pivot and
  spot; "below S3"/"above R3" noted for the screen reader (`:138-161`).
- Level row class: a level is "below" the price when `spot ≥ level` (`:46`).
- Breadth share: `round(count / sum of the four counts × 100)` (`:195`).
- VIX tone: red at 20 or more; the text says "high: wide swings" from 20, "low: calm" at 12 or less (`:218,457`).
- "Now" vs "Last session" build-ups: `which === "now" ? build || prevBuild : prevBuild` (`:325`); lists cut to 10 (`:109`).

The ban box prints the standing NSE rule (95% of market-wide position limit in, under 80% out; F&O reduce-only, cash
open) as static text (`:539`), and rows carry static text "F&O: reduce only · Cash: open" (`:282`).

### 3.6 Now (`now/NowView.jsx`)

Mounted by `StockReport.jsx:328`. **Reads:** `GET /api/admin/market/now`, first paint from `peek(url, 60 s)`; re-read
every **20 s** while visible and at once on topics `evidence, horizon, ahead, market, automation, trading, health`
(`:27-28,102-114`). Prices come from `useLiveTicks(symbols, true)` (tick stream); the user's positions from
`useLiveBook()` (outside scope); the evidence for each held position from `usePositionEvidence` (re-reads every 60 s
and on topics `evidence`, `horizon`, `analyzer/EvidenceCard.jsx:689`). Connection chip from `useLive()` (`:115,160`).

**First screen:** head card with the live-connection chip and "read HH:MM"; sticky bar of five figures (NIFTY tide,
Next 15 min up/down counts, open positions with P&L, checks at 15 min, systems on); a tile row (NIFTY tide, SENSEX,
India VIX, GIFT NIFTY, sectors, "The board, next 15 min", "Checked so far, 15 min", "AI reads today"); your open
positions; the board; the systems list (`:156-368`).

**Server fields:** `rows[]` (symbol, `available`, `reason`, `last`, `changePct`, `calls[5]`/`calls[15]` each `{lean,
p, pUp, pDown, usualUp, usualDown, tier, proven, at}`, `up`, `down`, `top[]`, `early {tone, read}`, `vsVwapPct`,
`volumeX`), `market` (`tide`, `nifty`, `sensex`, `vix`, `gift`, `sectors`, `breadth`), `liveCalls[3]`, `checks.
forecaster[3]`, `ai {usedToday, perDay, mode, record}`, `systems[] {id, name, state, detail}`, `trained`, `at`. The
indices 3 for the 15-minute counters are hard-coded (`:142-143`).

**Browser calculations:**

- Row order `weight(r)`: `-1` when unavailable; else `(call15.lean ≠ none ? (proven ? 2 : 1) : 0) + |p − usual| +
  (early tone warn ? 0.05 : 0)`, where `usual` is `usualUp` for an up lean, `usualDown` for a down lean (`:89-94`).
- Counts for the filter chips: up/down by `calls[15].lean`; "early calls" by `early.tone` of warn or alert (`:134-139`).
- Displayed price: tick `last` if numeric else the row's `last`; day % = `(last − prevClose)/prevClose × 100` from the
  tick, else the server's `changePct` (`:144-148`).
- Held positions: positions with `quantity ≠ 0` and `exchange === "NSE"`, side long when `quantity > 0`;
  open P&L = sum of `p.pnl` (`:121,151`).
- "Checked, 15 min" = `liveCalls[3].ok / .n` (`:172,229`); "Systems on" = count of systems with `state === "on"` (`:149`).
- GIFT vs NIFTY = `gift.changePct − nifty.changePct` (`:203`).
- `LivePrice`: flashes green when the value rose, red when it fell, compared with the previous render (`:39-50`).

States shown for systems: On, Learning, Standing by, Needs Zerodha, Needs you, Click only, Off, Unknown (`:35`). An
untrained evidence desk shows a note (`:287`); no followed stocks, a filter with no match, or a read error each have a
sentence (`:128,289-291,178`).

### 3.7 Paper (`paper/Paper.jsx`)

Mounted by `StockReport.jsx:342` ("Paper", not `superOnly`, `StockReport.jsx:67`). A play-money follower of the
desk's live call; the file header says no order can be sent and the real trading switch is not read.

**API:** `GET /api/admin/paper`; on mount, then every **30 s**, or every **1.5 s** while `s.job.running`, and on topic
`paper` (`Paper.jsx:158-176`). Writes (each returns the whole state and replaces it, `:178-189`):
`PUT /api/admin/paper/auto {on}` (the header switch), `POST /api/admin/paper/live` ("Paper-trade today now", needs
Zerodha), `POST /api/admin/paper/history` ("Test on the last N sessions", needs Zerodha), `POST /api/admin/paper/reset`
(after a danger confirm dialog), `PUT /api/admin/paper/settings` (the form).

**First screen:** head card with title and "Play money only" badge, explanation, Auto mode switch; flags (separate
from real trading, setup name, Zerodha connected, auto since); seven tiles (paper trades on this setup, live count,
live net, history count, history net R, all won %, all avg R); three action buttons; sticky bar (Auto mode, today's
net, today's trades, history net R, all won %); then tabs Live market, On history, What they show; an Activity fold
(`:203-293,464-475`).

**Settings form** (`:308-334`): paper capital (min 10,000, step 1,000), risk per trade % (0.1–5), cost per round trip %
(0–1, step 0.01), sessions to test on history (5–60), stocks (up to 15 symbols, empty means the first 15 of the
watchlist). The form's initial values are copied from the first answer only (`setForm((f) => f || …)`, `:164`).

**Browser calculations:**

- `markLive(t, prices)`: for an open trade with a live tick, `pnl = round((t.pnl + (last − t.exit) × qty × dir) ×
  100)/100`, `dir = +1` long, −1 short, where `t.exit` is the mark from the last 5-minute step; the exit shown becomes
  the live price (`:61-69`). Closed trades are untouched. Prices come from `useLivePrices` for open symbols.
- `DayBars`: bar height `max(3, |netR| / max |netR| × 100)` percent; running R is accumulated for the tooltip
  (`:129-147`).
- Tab counts: live = today's trade count, history = `history.summary.trades`, findings = findings length (`:285`).
- All other numbers (summaries, profit factor, deepest dip, findings slices, t statistics) are server fields; the
  page says a finding needs "30+ trades" and "|t| ≥ 2" by reading `findings.minTrades` and `findings.minT` (defaults
  30 and 2 are shown when no findings exist, `:407`).

Failure: a load error with no data shows an `Alert`; with data the error is silently kept (`:166`, no banner; the
`err` state is read only before the first answer).

## 4. Interfaces

This is front-end scope. All routes are mounted by `StockReport.jsx` (views) and `trade/Research.jsx` (tabs).

### 4.1 Routes, pages and tabs

| Where | View id | Component | Role gate in browser |
|---|---|---|---|
| Stock workspace row | `analysis` | `TradeAnalysis` (8 parts) | `superOnly` (`StockReport.jsx:64`) |
| | `advisor` | `Advisor` | none |
| | `setup` | `TradeSetup` (6 tabs) | none |
| | `now` | `NowView` | none |
| | `paper` | `Paper` (3 tabs) | none |
| Research → tab `day` | | `DayPicks` | actions superadmin only |
| Research → tab `autopilot` | | `AutopilotPanel` (4 tabs) | tabs filtered by superadmin |
| Journal | | `DayBook` (3 views) | follows Journal's gate |
| Desk → AI brain | | `PlaybookChip`/`PlaybookPane`, `EdgeCard` (Behaviour tab) | none |

Trade Analysis parts, in order: Live board, A day, Snapshots, Outcomes, Don't repeat, Robot, Coach, A period
(`TradeAnalysis.jsx:437-446`); Robot has five inner views.

### 4.2 Component tree (condensed)

`TradeAnalysis` → `PageHead`, `PageBar` → `LiveBoard` (`Strip` → `Path`, `PressureBand`, `Gauge`, `ExitLevels`,
`PositionEvidence`) | `DayLab` (`ExitTiming`, `Rules`, `Habits`, `Trades` → `RunBar`, `TradeChart`, `AiLevels`) |
`DaySnapshot` (`DayCurve`, `PeakTable`, `Timeline`) | `Outcomes` | `Learnings` | `Robot` (`Today`, `Flight` →
`FrameChart`, `VersusYou`, `Learning`, `LevelBook`, `DayPicks`) | `CoachView` | `PeriodLab` (`Spark`, `HBars`).
`Advisor` → `TickContext.Provider` → `PageHead`, `PageBar`, `TopPicks` → `TopPick`, `AdvisorInsights`, `PageAi`,
`BoardRow`/`BoardCard` → `EdgeCard`, `Pooled`, `Forward`, `Method`. `AutopilotPanel` → `ProposalList` →
`ProposalCard`; `Scorecard`; `Events`; `Settings`. `TradeSetup` → `Glance`, `SetupInsights`, `PageAi`, `Levels`,
`OptionSide`, `Builds`, `BanList`. `NowView` → `LivePrice`, `Lean`, `Split`. `Paper` → `Tiles`, `TradeTable`, `DayBars`.

### 4.3 State kept in the browser

| Key | Where | Holds |
|---|---|---|
| `localStorage vpt.lab.mode` | `TradeAnalysis.jsx:41` | last Trade Analysis part (ignored while NSE is open) |
| `vpt.lab.period` | `TradeAnalysis.jsx` | 7/30/60-day period of "A period" |
| `vpt.outcomes.period` | `Snapshots.jsx:320` | 7/30/90/All |
| `vpt.robot.view` | `Robot.jsx:867,878` | Robot inner view |
| `vpt.flight.mute` | `LiveBoard.jsx:21,571` | chime muted (`"1"`/`"0"`) |
| `vpt.analysis.range` | `DayBook.jsx:30,853` | Day book range id |
| `vpt.advisor.risk` | `useRisk.js:6` | risk per trade, rupees |
| page-tab keys from `usePageTab("setup")`, `usePageTab("paper")` | `TradeSetup.jsx:293`, `Paper.jsx:156` | last tab (key format in `ux/PageKit`, outside scope) |

`sessionStorage` is not used in scope (Grep). Window event `vpt:risk` syncs the risk box (`useRisk.js:7`).

### 4.4 Every API call (endpoint, trigger, refresh)

| Endpoint | Method | Trigger | Refresh |
|---|---|---|---|
| `/api/admin/analysis/lab?from&to` | GET | mount (60 days); "A period" | none after mount |
| `/api/admin/analysis/lab/<date>[?refresh=1]` | GET | "A day" | topics `analysis`, `trading` |
| `/api/admin/analysis/days` | GET | mount; Day book | Day book: topics `analysis`, `trading` |
| `/api/admin/analysis/snapshot/<date>[?refresh=1]` | GET | Snapshots | topics `analysis`, `trading` |
| `/api/admin/analysis/outcomes[?from&to]` | GET | Outcomes | none |
| `/api/admin/analysis/learnings` | GET, POST, PUT `/<id>`, DELETE `/<id>` | Don't repeat | none |
| `/api/admin/analysis/compare/<date>` | GET | Coach | topic `analysis` |
| `/api/admin/analysis/analytics?from&to` | GET | Day book | topics `analysis`, `trading` |
| `/api/admin/analysis/day/<date>` | GET, PUT `{notes}`, DELETE | Day view | topics `analysis`, `trading` |
| `/api/admin/analysis/day/<date>/ai` | POST | "AI analysis" button (`DayBook.jsx:510`) | on press |
| `/api/admin/analysis/settings` | PUT `{withAi}` | Day book switch | on change |
| `/api/admin/flight` | GET | Live board mount; fallback poll | 2 s only while the stream is down (topics `trading`, `robot`) |
| `/api/admin/flight/stream` | SSE `board`, `pos` | Live board | continuous |
| `/api/admin/flight/day/<date>` | GET | `useFlightDay` | topics `flight`, `analysis` |
| `/api/admin/flight/ai` | POST `{key}` | "Ask the AI" | on press |
| `/api/admin/flight/levels` | POST `{key}` | "Research levels (AI)" | on press |
| `/api/admin/flight/settings` | PUT | board settings | on change |
| `/api/admin/robot` | GET | Robot Today | 5 s; topics `robot`, `paper` |
| `/api/admin/robot/days` | GET | Robot | 30 s |
| `/api/admin/robot/day/<date>`, `/compare/<date>[?refresh=1]` | GET | Robot | topics |
| `/api/admin/robot/learning` | GET | Learning | 8 s |
| `/api/admin/robot/levels[?symbol]` | GET | Level book | none (per keystroke) |
| `/api/admin/robot/predictor` | GET | Day picks | 15 s; topics `robot`, `analysis` |
| `/api/admin/robot/settings` | PUT `{on}` / `{withAi}` | Today | on press |
| `/api/admin/robot/study`, `/improve {date}`, `/learn` | POST | buttons | on press |
| `/api/admin/market/edge`, `/signals`, `/status`, `/edge/<symbol>` | GET | Advisor, EdgeCard | see 3.2 |
| `/api/admin/review/<page>` and `/<page>/ai` | GET, POST | `PageAi` (advisor, setup, daypicks) | 120 s |
| `/api/admin/autopilot…` | see 3.3 | | 30 s; 20 s/300 s |
| `/api/admin/daypicks`, `/refresh`, `/learn` | GET, POST | Stocks of the Day | 30 s, 4 s with a job |
| `/api/admin/market/setup` | GET | Trade setup | 15 s |
| `/api/admin/market/now` | GET | Now | 20 s |
| `/api/admin/paper…` | see 3.7 | | 30 s / 1.5 s |

### 4.5 Every poller and timer in scope

| What | Interval | Location |
|---|---|---|
| Advisor board loop | 3 s while building, 60 s otherwise | `Advisor.jsx:727` |
| PageAi review reload | 120 s | `review/PageAi.jsx:57` |
| Live board fallback | 2 s (only without SSE) | `LiveBoard.jsx:507` |
| Robot Today / days / Learning / Day picks | 5 s / 30 s / 8 s / 15 s | `Robot.jsx:176,873,545`; `DayPicks.jsx:21-35` |
| Autopilot board | 30 s | `useAutopilot.js:11` |
| Playbook | 20 s market open, 300 s closed (5 s ticker) | `useAutopilot.js:49-55` |
| Stocks of the Day | 30 s; 4 s while a job runs | `DayPicks.jsx:30,35` |
| Trade setup | 15 s | `TradeSetup.jsx:303` |
| Now | 20 s | `NowView.jsx:109` |
| Position evidence (Now, Live board) | 60 s | `analyzer/EvidenceCard.jsx:689` |
| Paper | 30 s; 1.5 s while a test runs | `Paper.jsx:175` |
| Sticky head height | 400 ms one-shot + on resize | `TradeAnalysis.jsx:487` |
| `showRow` scroll delay | 60 ms one-shot | `Advisor.jsx:761` |

All `everyVisible` timers also run on their topics at most once per 800 ms (`visible.js:13`), pause when the tab is
hidden and fire when it returns.

### 4.6 Every settings form (and what it writes)

1. Advisor "Risk per trade" (browser only; `vpt.advisor.risk`).
2. Autopilot Limits (`PUT /api/admin/autopilot/settings`) and Add-event form (`POST …/events`).
3. Live board settings (`PUT /api/admin/flight/settings`): AI mode (By itself when needed / Only when I ask / Never),
   "AI requests a day, at most" (0–300, saved on blur), "Send EXIT NOW to Telegram / WhatsApp" check box
   (`LiveBoard.jsx:433-457`).
4. Robot: Switch on/off and "AI review after the close" (`PUT /api/admin/robot/settings`).
5. Day book: "AI" switch (`PUT /api/admin/analysis/settings {withAi}`) and the day notes editor (text ≤ 4000, rating
   1–5, mood, ≤ 8 lessons of ≤ 300 characters).
6. Learnings: status, note, own-lesson form (text ≥ 4 characters, rule).
7. Paper account form and Auto-mode switch (3.7).
8. Trade setup, Now, Stocks of the Day have no settings of their own (only the actions in 3.4).

## 5. Calculations, indicators, signals, scores and predictions

**Nothing in this scope computes an indicator, a prediction or a score from market data.** Every statistic (grades,
t statistics, expected R, exit pressure, lean, forecasts, execution score, strength, chance of profit, PCR, build-up
kinds) is produced by the server and shown as it arrives. The formulas the browser itself applies are listed per
workspace above; the complete set is:

| Calculation | Formula | Source |
|---|---|---|
| Lab "A day" bar position | `50 + clamp(x, −span, span)/span × 50` percent; `span = max(0.5, mfe, −mae)` | `TradeAnalysis.jsx:155-168` |
| What-if "against yours" | `w.net − t.net` | `:249` |
| Live board next-target distance | `(target − last)/last × 100 × (long ? 1 : −1)` | `LiveBoard.jsx:331` |
| Live board open total | sum of `advice.metrics.pnl` | `:577-583` |
| Exit ladder "% away" | `(price − last)/last × 100`; level matched within ₹0.011 | `:121-134` |
| AI-level counts | count of non-failed sets with `outcome.t1` | `LabExtras.jsx:263-266` |
| Flight match to a trade | same symbol and side, entries within 3 min | `LabExtras.jsx:268` |
| Day-book period change | `d = cur − prev`; `round(d/|prev| × 100)` | `DayBook.jsx:36-43` |
| Day-book total row | sums; win % = `wins/trades × 100` | `:302-313` |
| Robot rolling mean | trailing 20 sessions of `top` and `base`, × 100 | `DayPicks.jsx:77-83` |
| Advisor ranking, plan, size, drift, verdict, ticket | as in 3.2 | `advisorMath.js` |
| Stocks of the Day provisional R | `(px − entry) × side / |entry − stop|` | `daypicks/DayPicks.jsx:62-65` |
| Setup lean meter, nearest levels, level bar | as in 3.5 | `TradeSetup.jsx` |
| Now row weight, day %, GIFT gap | as in 3.6 | `NowView.jsx` |
| Paper live P&L | as in 3.7 | `Paper.jsx:61-69` |
| `niceScale` | as in 3.1.9 | `charts.jsx:45-60` |

**Scoring, calibration and backtests.** All of it is server-side and only displayed: the Advisor's forward test and
"Were its odds honest?" calibration table (`EdgeCard.jsx:258-286`), the Autopilot's graded proposals and a year-long
research calibration (`AutopilotPanel.jsx:228-306`), Stocks of the Day's held-back newest quarter of sessions
(`DayPicks.jsx:421`), Trade setup's 9:14 lean scored against NIFTY's close (`TradeSetup.jsx:386`), the Robot's
out-of-sample level test (`Robot.jsx:566-591`), the paper findings with `|t| ≥ 2` and 30+ trades (`Paper.jsx:407`).
I did not check the server arithmetic (another reader covers it).

**Determinism.** No `Math.random` anywhere in scope (Grep). `Date.now()` is used for: `marketOpenNow` and
`todayIst` (`TradeAnalysis.jsx:432,43`), `stateOf` expiry (`Proposals.jsx:20`), the `at` of the 60-day read
(`TradeAnalysis.jsx:466`) and the polling clocks in `useAutopilot.js:48-51`. Sorting is stable with a symbol
tie-break only in `rankRows`; `Now` sorts by `weight` with no tie-break, so equal weights keep the server order
(JS sort is stable, so this is still deterministic). Floating point: Advisor adds `1e-9` before `floor` to avoid a
quantity one share short (`advisorMath.js:43`); prices are rounded to the 0.05 tick for swing plans only.

**Time zones and sessions.** IST is handled by adding 5.5 h to `Date.now()` and reading UTC fields
(`TradeAnalysis.jsx:432-436`, `Snapshots.jsx:21-22`) or an explicit `Asia/Kolkata` zone (`daypicks/DayPicks.jsx:41`);
Snapshots builds hour lines with a `+05:30` suffix (`Snapshots.jsx:58`). Several places format time in the browser's
own zone instead: `Proposals.jsx:10`, `NowView.jsx:29`, `TradeSetup.jsx:34`. For a viewer outside IST these show
wrong clock times (see 7d). Session logic seen: `marketOpenNow` treats 09:15–15:30 inclusive, Monday–Friday, as open and
knows no holidays (`TradeAnalysis.jsx:435`); Autopilot's text says watching 9:30–2:45 and preparing from 8:45
(`AutopilotPanel.jsx:47`, `Playbook.jsx:222`); Stocks of the Day's first scan is stated as 9:20 and every three
minutes (`DayPicks.jsx:557-558`); Trade setup states the lean is written at 9:14 (`TradeSetup.jsx:386`) and bans are
read from NSE at 8 AM (`:246`). The new closing-auction square-off times (3:12/3:15 PM) are not hard-coded in this
scope; the board shows the server's `minutesToSquareOff`.

**Look-ahead and other biases visible from here.** (a) The Advisor's day reading is priced from the open
but the page shows it after the open at a live price; `dayStillOpen` drops it once drift is ≥ +0.5R or ≤ −1R, which
handles a late entry. (b) The Advisor re-prices a **swing** plan at the live price (`planAt(…, last, atr)`,
`Advisor.jsx:71`) although the odds were measured for an entry "at the next open" (`Advisor.jsx:657`), so the shown
odds and the shown plan describe slightly different entries; suspected, since the server arithmetic is unseen. (c)
"After similar days" shows close-to-close moves with no costs; the card says so (`:181`). (d) The page itself says the
pooled t "is somewhat flattering" because stocks move together (`Advisor.jsx:573`). (e) Survivorship: the Advisor
and Setup cover only the current watchlist and current F&O list, so a stock removed from the watchlist drops out
of the pooled record (inferred from "your watchlist" wording; the server keeps the log).

## 6. External dependencies

- npm packages imported in scope: `react` only. No chart library (`charts.jsx:1-6`). Tests import `@testing-library/react`
  and jest globals (inferred from the `*.test.js` files; not read line by line beyond their test names).
- Internal modules used heavily: `../../api` (`api`, `peek`), `../../visible` (`everyVisible`), `../../live`
  (`useTopics`, `onTopics`, `useLive`), `../analyzer/liveTicks` (`useLiveTicks`, `useTick`, `TickContext`),
  `../trade/TradeContext` (`useTrade`, `openTicket`), `../../ux/PageKit` (`PageHead`, `PageBar`, `PagePart`,
  `SectionHead`, `usePageTab`), `../review/PageAi`, `../review/Insights`, `../review/charts`, `../../DatePicker`,
  `../../dialog/DialogProvider`, `../../live/prices`.
- Browser APIs: `EventSource` (`LiveBoard.jsx:485-487`), `ResizeObserver` (`charts.jsx:36`), `localStorage`, `Audio`
  through `chime` (outside scope), `Intl` via `toLocaleString("en-IN")`.
- Third-party endpoints: none called from the browser in this scope; every call goes to this server's `/api/admin/…`.
- Environment variables: none read in scope.

## 7. Observations for later phases

None of these was acted on.

### (a) Dead or unused code

- **verified** `totals.worst` is computed and never read (`LiveBoard.jsx:581`; no other reference in the file).
- **verified** stray re-exports: `export { inr }` (`AutopilotPanel.jsx:388`), `export { isNum }` (`Playbook.jsx:228`),
  `export { when }` (`Proposals.jsx:105`). No importer found (search in 2).
- **verified** `advisorMath.js` exports `GRADE_WORD` is used only by `EdgeCard`; `driftR` is used only inside the same
  file and tests. Not dead, just narrow.
- **verified** the header of `TradeAnalysis.jsx:1-14` says "four parts" but eight exist (`:437-446`).
- **suspected** `Advisor.jsx:762` queries `.av-pick` for scrolling in split mode; `.av-pick` is the side card class
  (`:895`), so it works, but the non-split selector `.av-row.is-open, .av-cd.is-open` depends on a render that has
  not happened yet inside a 60 ms timeout.
- **verified** the Setup tooltip for the Trade setup tab still reads "No AI, no refresh" (`StockReport.jsx:60`) and
  the page head says "No AI" (`TradeSetup.jsx:334`), yet the page refreshes every 15 s (`:303`) and renders an AI
  review panel (`:358`). The wording is stale.

### (b) Duplicated logic

- **verified** the "plan, quantity, still-open, usable, ticket tooltip" logic is written twice: `Advisor.jsx:64-89`
  (`useReading`) and `EdgeCard.jsx:57-157` (`Side`), including the same tooltip strings.
- **verified** grade order: `GRADE_ORDER` (`Advisor.jsx:143`) and `GRADE_RANK` (`advisorMath.js:10`).
- **verified** small formatters repeated per file: `tone`, `pct`/`pc`, `sgn`, `px`/`inr`, `clock` appear in
  `Advisor.jsx:48`, `daypicks/DayPicks.jsx:45`, `NowView.jsx:29-34`, `TradeSetup.jsx:30-35`, `Paper.jsx:25-29`,
  `charts.jsx:8-27`.
- **verified** two files named `DayPicks.jsx` with different meanings (`analysis/DayPicks.jsx`,
  `daypicks/DayPicks.jsx`); and Stocks of the Day, Robot "Day picks" and the Research "Top 10" all rank stocks.
- **verified** three chart kits: `analysis/charts.jsx`, `review/charts` (used by `daypicks`), `expenses/charts`.
  Two different `Donut` and `Spark` components exist in the stock area.
- **verified** the Advisor's pooled/forward/method tables and the Pooled "verdict" duplicate the thresholds in
  words (`Advisor.jsx:41-47`, `:654-666`) that the server also holds in `proof`.

### (c) Redundant or overlapping calls and polling

- **verified** `TradeAnalysis` calls `/api/admin/analysis/lab?from&to` for 60 days on mount (`:461`) and "A period" calls
  the same for the 60-day choice (`:349`); the 60-day answer is never reused.
- **verified** the Live board opens its own `EventSource` besides the shared live channel (`LiveBoard.jsx:487`).
  Its fallback poll is also subscribed to topics `trading` and `robot` (`:507`), but is suppressed while the stream
  is up.
- **verified** `usePositionEvidence` is used by both Now and the Live board; each starts its own 60 s poller
  (`NowView.jsx:122`, `LiveBoard.jsx:474`) when both are mounted (they are not mounted together, so cost is
  per page).
- **verified** Now repeats the same figure three times: "Next 15 min" in the bar (`:170`), "The board, next 15 min" tile
  (`:218`) and the filter chip counts (`:276`); likewise "Checked, 15 min" bar and tile (`:172`, `:227`).
- **suspected** the Advisor re-reads the whole edge board on every `market` topic event (`Advisor.jsx:740`); `market` is
  a busy topic (inferred), and the visible-poll throttle of 800 ms (`visible.js:13`) does not apply because
  `useTopics` is used rather than `everyVisible`.
- **verified** Trade setup polls every 15 s while the server updates every two minutes (`TradeSetup.jsx:303,333`).
- **verified** Day book, Snapshots, "A day" and the flight hook each subscribe separately to topics `analysis` and
  `trading`, so one record save triggers several parallel reads.
- **verified** the Robot Level book re-fetches on every key typed in the stock box, with no debounce
  (`Robot.jsx:722,735`).

### (d) Correctness bugs and risks

- **verified** a person who is not superadmin opens the Autopilot panel on tab "proposals" (`AutopilotPanel.jsx:321`),
  which is hidden from them (`:353`) and renders nothing (`:360`): a blank panel until they press another tab.
- **verified** `ticketFor` sets quantity `Math.max(1, qty)` (`advisorMath.js:104`): when the chosen risk is smaller
  than one share's risk, the ticket opens with 1 share, which risks more than the chosen amount. The button is enabled
  in that case (`Advisor.jsx:75` does not test `qty`).
- **verified** wall-clock formatting in the browser's zone, not IST: `Proposals.jsx:10`, `NowView.jsx:29`,
  `TradeSetup.jsx:34`. `marketOpenNow` uses the browser clock plus 5.5 h and ignores holidays
  (`TradeAnalysis.jsx:432-436`) while the project has a server exchange clock (per the project notes).
- **verified** `stateOf` judges expiry with the browser clock (`Proposals.jsx:20,24`); a wrong PC clock shows a live
  proposal as stale or the reverse.
- **suspected** crash on a partial answer: `TradeSetup.jsx:217` guards `d.pcr` but `:450` reads `d.pcr.nifty` and `:421`
  reads `d.options.niftyCalls` unguarded, and `d.delivery.length` (`:492`) and `d.maxPain.nifty` (`:452`) too. The
  server may always send these (unseen).
- **verified** `Paper.jsx:164` copies the form only once; a settings change from another tab or device is not shown,
  and a Save from stale values would overwrite it. `s.recentLive.length`, `s.log.length`, `s.today.summary`
  (`:337,464,199`) are assumed present.
- **verified** Paper load failure after the first answer is swallowed: `err` is set (`:166`) but only read when `s` is
  null (`:191-192`).
- **verified** `DayBook` sort: both branches of the toggle's ternary are −1, so the first click on any column always
  sorts descending (`DayBook.jsx:322`, as found by the first draft; checked again by line only).
- **suspected** `CallState` treats `Math.abs(entry − stop) || 1` as risk (`daypicks/DayPicks.jsx:64`): a missing stop
  would give an R of rupees rather than a multiple.
- **verified** the Lab's page bar numbers never refresh after mount (`TradeAnalysis.jsx:466`), so "Score · 60 days"
  can be stale after a day is replayed.
- **verified** Advisor mixes two entries: the swing plan priced at the live price against odds measured at the next
  open (see section 5).

### (e) Performance risks

- `useTick(symbol)` per row and per card on the Advisor board (`Advisor.jsx:52,66`) and a `LivePrice` per row on Now:
  one subscription per stock, re-rendering on every tick (inferred from `useTick`).
- The Live board receives a whole `board` over SSE and re-renders every strip, including a path chart and a pressure
  band of 120 frames, for each event (`LiveBoard.jsx:488-495`); suspected heavy with many positions.
- `DayBook.jsx` is 946 lines in one file and draws thirteen KPI tiles plus about ten charts at once; the Dashboard and
  daily table recompute on each render (no `useMemo` seen in the parts read).
- `charts.jsx` re-creates a `ResizeObserver` per chart (`:29-42`); acceptable at about ten charts.
- CSS: 8,000+ lines across eleven sheets, 15 `!important`s in total; `analysis.css` is also pulled in by Journal
  (`JournalCharts.jsx:12`).

### (f) Security concerns

- **suspected** role gating on Autopilot, Stocks of the Day actions and Trade Analysis is a browser filter
  (`AutopilotPanel.jsx:319,353`, `daypicks/DayPicks.jsx:474,516`, `StockReport.jsx:172`). It must be enforced by the
  server routes; this scope cannot show that.
- **verified** no file here can send an order; all paths end in `trade.openTicket` (`Advisor.jsx:78`,
  `Proposals.jsx:48`, `LiveBoard.jsx:275`, `EdgeCard.jsx:147`). The ticket's own confirmation is outside scope.
- **verified** destructive actions are guarded by a confirm dialog on Paper reset (`Paper.jsx:252-265`) and Day book day
  delete (`DayBook.jsx:488-492`); Learnings DELETE and Autopilot event Remove have none (`Snapshots.jsx:589-597`,
  `AutopilotPanel.jsx:93-99`).
- **verified** no keys, tokens or personal data are written into the browser in this scope; only the risk amount,
  view choices and the mute flag.

### (g) Every AI control and every settings or configuration screen

AI controls in scope:

| Control | Where | Spends |
|---|---|---|
| "Ask the AI" (second opinion on one position) | `LiveBoard.jsx:286` → `POST /flight/ai` | one paid request, per the tooltip; disabled with no key |
| "Research levels (AI)" / "Research again" | `LiveBoard.jsx:150` → `POST /flight/levels` | one paid request; the desk checks every choice |
| Board AI mode select, daily cap, Telegram/WhatsApp check box | `LiveBoard.jsx:433-457` | mode "By itself, when it is needed (recommended)" lets the server ask unprompted within the cap; `aiDailyCap` 0–300 |
| Day book "AI analysis" button and "withAi" switch | `DayBook.jsx:510,863-870` | on press; switch lets the server write it after the close (inferred from the name) |
| Robot "AI review after the close" check box | `Robot.jsx:207-212` | automatic after the close; disabled with no key |
| `PageAi` on Advisor, Trade setup, Stocks of the Day | `Advisor.jsx:818`, `TradeSetup.jsx:358`, `daypicks/DayPicks.jsx:588` | free NVIDIA model by itself once per page, index and phase; a company/model picker and "Review with this model (paid)" is the only paid path (`review/PageAi.jsx:1-6,124,140`) |
| Autopilot: no AI button; "Study now" is arithmetic | `AutopilotPanel.jsx:290` | none |
| Now: shows "AI reads today N of M" only | `NowView.jsx:232-238` | none (read-only) |
| Paper: none (the findings go to the "trading-skills file") | `Paper.jsx:407-420` | none |
| Advisor/EdgeCard "KnowledgeChecks" | `EdgeCard.jsx:215` | none known (outside scope) |

Settings and configuration screens: Autopilot Limits and Events, Live board settings, Robot switches, Day book switch
and notes, Learnings, Paper account, Advisor risk box (section 4.6).

### (h) Features of doubtful value to a trader

- **suspected** Trade Analysis has eight parts and a Robot with five inner views; the Live board, "A day" and
  Outcomes carry the actionable content; "A period", "Coach" and Robot Learning overlap in message (habits and
  scores), and the execution score uses fixed weights (70 base, ±20, −8/−3/−10, `TradeAnalysis.jsx:82`) that are
  arbitrary rather than measured.
- **suspected** the chime on every state change (`LiveBoard.jsx:516-535`) can be noise for a trader with several
  positions; it is mutable.
- **suspected** Now repeats numbers three times and lists every followed stock with 5- and 15-minute leans that, per
  its own footnote, are "a few points over the usual rate" (`NowView.jsx:369`): little edge per row.
- **suspected** Stocks of the Day charts of "past year, unseen sessions" sit below the picks and the AI review; the
  record is real only once the model has history (empty states at `daypicks/DayPicks.jsx:312-316`).
- **suspected** the Advisor's swing "short" side is shown only as a warning (`Advisor.jsx:70`); with a cash-only account
  that is right, but then the "Day · Swing" short percentages (`Horizons`) show a side no one can take.
- **verified** the Trade setup lean is built from six readings out of fifteen (`TradeSetup.jsx:373`); nine of the fifteen
  are shown as facts only.

