# 16b — Trade workspace screens: Live scanner, Positions panels, Research, Top 10, Set-up lab, Risk guard (+ eight test files)

Scope: `src/admin/stock/trade/` — `LiveScanner.jsx`, `PositionDesk.jsx`, `Research.jsx`, `TopPicks.jsx`, `SetupLab.jsx`, `RiskGuard.jsx`, and the tests `PositionDesk.test.js`, `TopPicks.test.js`, `OtherLedger.test.js`, `PnlGrid.test.js`, `PnlReport.test.js`, `Retrospective.test.js`, `StockResearch.test.js`, `tradeMath.test.js`. Reader 16 already described these screens in `docs/architecture/16-stock-trade-b.md` (sections 3.6 to 3.11, which I checked against the code and found correct). This file adds what that document left: a per-screen view of what the trader sees first, every API with trigger and interval, which numbers are server fields and which the browser computes, every AI and settings control, hidden-tab behaviour, the Research tab's request cost, and what the tests prove. Paths are written `T/` for `src/admin/stock/trade/`. All line numbers were read in this session. Statements marked "(inferred)" were not read directly.

## 1. Purpose

These six files are the "screens" of the Stock Report's Research and Positions pages. Four of them live on the Research page (`Research.jsx` is the shell; `LiveScanner`, `TopPicks` with `RsiWatch`, and `SetupLab` are panes inside it). Two belong to the Positions page (`Account.jsx`, another reader's file, composes `PositionDesk` pieces and `RiskGuard`: T/Account.jsx:17, 25, 1045).

None of them places an order. The buttons that lead to an order open the same order ticket or exit form the trader confirms (T/PositionDesk.jsx:10-11; T/LiveScanner.jsx:6-7). Almost every number on these screens is computed on the server and only formatted in the browser; the browser's own arithmetic is limited to position profit and loss at the live price, the protection ladder, the day-range bar and a few chip colours (section 5). The AI is involved in only four places: the scanner's "Ask the AI" button, the Top 10's "AI review" mode, the Research page's "AI notes" job and the lazily mounted "AI Research" block of each report card.

The six screens differ greatly in how much they poll. The Research page keeps six of its sections mounted and polling behind its tabs (section 3.3), so the trader who is on "Stock research" is still paying for the scanner, the Top 10 and the RSI watch.

## 2. File inventory

| File | Lines | Role | Key exports | Imported by |
|---|---|---|---|---|
| `T/LiveScanner.jsx` | 588 | NIFTY 100 live scanner pane: eligible picks, near misses, board of all stocks, stock detail, owner's AI button | `LiveScanner`, `SETUP_SHORT`, default `LiveScanner` | `Research.jsx:18`. `SETUP_SHORT` has no other importer (grep of `T/*.jsx` excluding this file found none) |
| `T/PositionDesk.jsx` | 618 | First-sight panels for Positions, Orders, Holdings and Funds tabs; two polling hooks | `useDayQuotes`, `useExitCoach`, `PositionGlance`, `Attention`, `PositionMonitor`, `OrderStats`, `HoldingGlance`, `MarginBar` | `Account.jsx:25` (only) |
| `T/Research.jsx` | 555 | Research page shell: head, sticky bar, 8 tabs, the "Preparation" job and report view | default `Research` | `src/admin/stock/StockReport.jsx:29` (per reader 16) |
| `T/TopPicks.jsx` | 500 | Top 10 table and the NIFTY 500 RSI watch | `TopPicks`, `RsiWatch` | `Research.jsx:17` |
| `T/SetupLab.jsx` | 147 | Table of set-ups measured on the desk's history, "Run now", knowledge-base toggle | `SetupLab`, default | `Research.jsx:19` |
| `T/RiskGuard.jsx` | 137 | Risk-guard card: gauges, lock banner, rules form | default `RiskGuard` | `Account.jsx:17` (rendered at 1045 when not `compact`) |
| `PositionDesk.test.js` | 84 | Tests `positionMath` plus `Attention` and `PositionMonitor` rendering | none | jest |
| `TopPicks.test.js` | 114 | Tests `TopPicks` and `RsiWatch` against a mocked API | none | jest |
| `OtherLedger.test.js` | 72 | Tests `OtherLedger.jsx` (Journal) | none | jest |
| `PnlGrid.test.js` | 117 | Tests `PnlGrid.jsx` (Journal) | none | jest |
| `PnlReport.test.js` | 117 | Tests `PnlReport.jsx` (Journal) | none | jest |
| `Retrospective.test.js` | 103 | Tests `Retrospective.jsx` (Journal) | none | jest |
| `StockResearch.test.js` | 82 | Tests `StockResearch.jsx` | none | jest |
| `tradeMath.test.js` | 80 | Tests `tradeMath.js` | none | jest |

There is no test file for `LiveScanner`, `Research`, `SetupLab` or `RiskGuard` in the directory (listing of `T/`; verified). The server side of the risk guard is tested in `server/test/trading.test.js` (quoted by reader 16).

## 3. How each feature works today

### 3.1 Live scanner (`LiveScanner.jsx`)

**What a trader sees first.** A card titled "Live scanner · NIFTY 100" with a status pill (Live, Filling `seeded/size`, Closed or Off: T/LiveScanner.jsx:54-63) and the line "N/size streaming · read HH:MM" (line 391). If the state is not live, the server's `reason` appears in an alert (line 400). Under that comes a row of market tiles: market lean with score, SENSEX (a separate `SensexNow` component), NIFTY 50 last, change and next lean, breadth (advancing and declining counts, number above VWAP, number with EMA 9 over EMA 21), and the count "Eligible now" (lines 403-437). Then the one-line "Record today" (lines 286-303), the AI Engine box if the server has one, and then the cards of eligible stocks. Before the first view arrives it says "Connecting to the scanner…" (line 377).

**Data sources and intervals.**

| Read | Trigger | Interval | Source |
|---|---|---|---|
| Pushed view `useScanFeed(true)` | opens the page's one live-stream connection with the `scan` flag (`hub.want(id, [], "", { scan: true })`, `analyzer/liveTicks.js:267, 277-279`) | server pushes; cadence set by the server (not read here) | SSE event type `scan` |
| `GET /api/admin/scanner` | once on mount with `force`, then `everyVisible(read, 5000, {topics:["scanner"]})` (T/LiveScanner.jsx:322-336) | every 5000 ms, **skipped** when a push arrived in the last 8000 ms (line 325); also woken by live topic `scanner` (at most about once per 800 ms, `visible.js:13`) | `scanner.view()`, admin role, 300 requests per minute (server/app.js:1610) |
| `GET /api/admin/scanner/stock/:symbol` | one board row opened (`Detail`), once, then `everyVisible(read, 5000, {topics:["scanner"]})` (lines 196-211) | 5000 ms or topic `scanner`; not suppressed by pushes | `scanner.detail`, 240 per minute (app.js:1611) |
| `POST /api/admin/scanner/ai` | the "Ask the AI" button (line 360-371) | on click only | superadmin only, 10 per 10 minutes (app.js:1612) |

The page shows whichever of the pushed and polled views is newer, compared by their `at` timestamps (`newer`, line 51, used at line 315). So with the stream healthy, the page makes one `GET /api/admin/scanner` at mount and then no more; with the stream down it makes up to 12 reads a minute plus one per `scanner` topic event.

**Server fields versus browser calculations.**

- Server fields (displayed as sent): `v.state`, `v.reason`, `v.universe.{size,ticking,seeded,ready}`, `v.readAt`, `v.market.{dir,score,nifty,breadth}`, `v.eligibleCount`, `v.record`, `v.history`, `v.ai`, `v.picks[]` (rank, side, score, agree, `next` lean, `plan` with entry, stop, `riskPct`, `t1`, `t2`, `level`, `setups` with their measured `edge`, `knowledge`, `reasons`, `against`, `f` readings), `v.watch[]`, `v.board[]` (`s`, `el`, `side`, `dir`, `str`, `sc`, `last`, `chg`, `vw`, `rsi`, `adx`, `rv`, `su`, `why`, `wait`), `v.rules`, `v.settings`, `v.aiBusy`.
- Browser calculations: the four filter counts (`eligible` = rows with `el`, `long` = `dir === "up"`, `short` = `dir === "down"`, `all` = length: line 382); the board filter and search (symbol substring, upper-cased: lines 354-358); the score bar width `min(100, |score|)` per cent (line 128); "% agree" = `round(agree × 100)` (lines 126, 131); the "new pick" highlight for 6000 ms when a symbol appears that was not in the previous list (lines 339-352); a set-up is drawn neutral when its measured `n < 30`, otherwise up or down by the sign of `avgR` (lines 37-38).
- Display-only colour thresholds (the server decides eligibility): RSI at least 75 or at most 25 is "warn", at least 55 up, at most 45 down; ADX at least 20 coloured by +DI against −DI; relative volume at least 1.2 up and under 0.8 warn; bids share at least 55 up and at most 45 down; vote shown up above +0.1 and down below −0.1 (lines 69-79, 260). The footer prints the server's eligibility rules with fallbacks of 35 (minimum score), 65 per cent (agreement) and ADX 18 (line 582); the time window it prints, "9:30 AM – 2:45 PM", is typed into the string, not read from the server (line 582).

**AI controls.** One: "Ask the AI" (lines 394-398). It is shown only when the user's role is `superadmin` and `v.settings.aiReady` is true; disabled while asking, while `v.aiBusy`, or when there are no picks. It sends `POST /api/admin/scanner/ai` with no body and no model choice. Its tooltip says that by itself the AI "asks only on need" and shows `aiToday of aiDailyCap`. The page has no control to change that automatic behaviour (the server has `PUT /api/admin/scanner/settings`, app.js:1613, but nothing in this scope calls it).

**Settings controls.** None. The filter buttons and the search box are view state only (`useState`, not persisted).

**Hidden tab.** `everyVisible` stops its timer while the browser tab is hidden (`document.visibilityState === "hidden"`, `visible.js:12, 29-31`), marks itself dirty if a live topic arrives meanwhile, and re-reads the moment the tab is shown (`visible.js:33-37`). It does not know about the in-app Research tab: the scanner sits inside a `PagePart`, which only sets the HTML `hidden` attribute (`PageKit.jsx:149-156`), so **its poll and the SSE subscription keep running while the trader looks at another Research tab**. The push connection is not paused by a hidden browser tab at all (the live stream "still arrives", `visible.js:2`).

**Failure and closed market.** A failed poll sets `err`, printed in an alert above the market tiles (line 401); the old view stays on screen. State `closed` or `filling` shows the server's reason; with no picks the text is "No stock clears every rule right now…" while live, else "The list appears once the buffer is read." (line 451). A failed AI review prints "the desk's arithmetic stands" (line 447).

### 3.2 Positions panels (`PositionDesk.jsx`)

**What a trader sees first.** On the Positions tab: a six-cell strip (`PositionGlance`) of Today's P&L (with Booked and Open split), Open positions (count, long and short, winners and losers, long and short value, by product, closed today), Stop-loss cover (`covered of open`, names with no stop, "If the stops fill −₹X"), Margin available (meter), Today's limits (risk-guard room or "Guard off", the day's goal) and MIS square-off (earliest square-off clock and minutes left) (T/PositionDesk.jsx:99-205). Below it, either "Needs attention N" with the most urgent first, or "Nothing needs attention right now." (lines 207-229), then one panel per open position, biggest absolute open profit or loss first (lines 521-546).

**APIs.**

| Read | Trigger | Interval | Notes |
|---|---|---|---|
| `GET /api/admin/market/quotes?symbols=a,b,c` (`useDayQuotes`) | symbols present and `enabled` | at once, then every 10000 ms or topic `market`; errors swallowed (lines 33-54) | `enabled` = Zerodha connected (Account.jsx:516) |
| `GET /api/admin/flight` (`useExitCoach`) | `enabled` = not compact, user is owner, Zerodha connected (Account.jsx:517) | at once, then every 5000 ms or topic `trading` (lines 57-77) | superadmin route (server/app.js:1418, per reader 16) |

No other request is made by this file. Prices for the panels come from `priceOf(p)` and `quoteOf(symbol)` that `Account.jsx` passes in (line 521; how it builds them is outside this scope). `PositionGlance` also ticks its own clock with `useExchangeNow(15000)` to refresh the square-off countdown (line 100).

**Server fields versus browser calculations.**

- Server fields: the quote for each NSE stock (`low`, `high`, `avgPrice` (VWAP), `open`, `prevClose`, `volume`, `buyQty`, `sellQty`, `upperCircuit`, `lowerCircuit`); the exit coach's `advice` (`state`, `word`, `headline`, `reasons.{hold,exit}`, `pressure`, `stop`, `target`, `metrics.{peak,givebackPct,minutesIn,rsi1,book,pulse}`); the evidence "reading" per `symbol|side`; the positions and orders themselves (Zerodha).
- Browser formulae in this file:
  - Position P&L at the live price: `positionPnl(p, ltp)` (from `tradeMath.js`). The test fixes it: `sellValue − buyValue + quantity × ltp × multiplier`, for example a long of 10 bought for 39,500 at 3,970 gives +200, and a closed position keeps `sellValue − buyValue` whatever the price (T/tradeMath.test.js:5-12; formula inferred from those cases).
  - "If the stop fills at X" = `positionPnl(p, stop.price)` (line 493); at the coach's stop, `positionPnl(p, advice.stop)` (lines 499, 505).
  - Ladder: the points are the stop, average, last and target; `pad = (hi − lo) × 0.06`, or `hi × 0.002`, or 1; position of a value = `(v − (lo − pad)) / (hi − lo + 2·pad) × 100` per cent (lines 235-239). "Above/below" text uses `awayPct(v, ltp)`.
  - Day-range bar: `(v − low)/(high − low) × 100` clamped to 0–100; waiting buyers share = `buyQty / (buyQty + sellQty) × 100`; price against VWAP = `awayPct(ltp, avgPrice)` (lines 275-279).
  - Volume text: at least 1e7 as "x.xx Cr", at least 1e5 as "x.xx L" (line 306).
  - Uncovered quantity = `max(0, |quantity| − guard.stopQty)`; coach-tighter note when `(advice.stop − guard.stop.price) × sign(quantity) > guard.stop.price × 0.001` and the price is still on the safe side of the coach's stop (lines 421-423).
  - Colour and meter levels: margin meter warn at 60 and danger at 80 per cent (line 149); loss-limit meter danger at 75 (line 171) and the value turns warn at 75 (line 162); exit pressure warn at 45, danger at 70 (line 342); "given back" red at 40 per cent (line 373); MIS countdown red when 30 minutes or fewer remain (line 190); a holding is flagged at 40 per cent of portfolio value (line 598).
  - The headline numbers (`bookNumbers`, `roomToday`, `marginUse`, `attention`, `orderStats`, `holdingInsights`, `protection`, `openPnl`, `openPnlPct`, `minutesTo`) live in `positionMath.js`, which reader 16 covers; the test shows their results, for example booked 60, unrealised 200, give-back 150 (T/PositionDesk.test.js:33), margin used per cent `used / (net + used)` (inferred from `marginUse({net:60, used:{debits:40}}).pct === 40`, line 41), and short open percentage `(average − ltp)/average × 100` (inferred from line 35).
  - "Today's limits" cell: the room numbers are computed in the browser from the rules by `roomToday` (server `standing()` is used by the Risk guard card instead); both exist, so the two cards could disagree for a moment (suspected, section 7).

**AI controls.** None. The "exit coach" is arithmetic computed on the server (the strip is labelled "A reading, not advice; nothing is ever traded by itself", line 340). The evidence reading comes from `PositionEvidence` (analyzer, other reader).

**Settings controls.** None on this file. Compact vs full layout is decided by `Account.jsx`.

**Order-related buttons.** Exit (calls `onExit(p, ltp)`, disabled when trading is off, lines 474-476), `TradeButtons`, and "Draft a stop order…" which calls `trade.openTicket({..., type: "SL-M", quantity: uncovered, trigger: coach stop or "" ...})`: it only opens the ticket; nothing is sent until the trader confirms (lines 425-436, tests 61-78).

**Hidden tab.** The two hooks use `everyVisible`, so they pause while the browser tab is hidden and catch up on show. The hooks are called at the top of `Account.jsx` (lines 516-517), so, as far as the call sites show, they keep polling while another sub-tab of the Positions page (Orders, Holdings, Funds) is selected (inferred; Account's mounting was not read).

**Failure and closed market.** Both hooks swallow errors: a failed read leaves the old values and shows nothing. With no quote the "stock today" box is absent (`Tape` returns null); with no coach row the strip is absent; with no stop and no coach stop the ladder says "no stop order". Outside market hours the quotes are Zerodha's last values (inferred).

### 3.3 Research page shell (`Research.jsx`)

**What a trader sees first.** A page head "Research", a sticky bar with six figures (Stocks of the day `n long · m short` or "from 9:20" or "none listed"; Calls (20 sessions) "n% made money"; Watchlist count; Last report; Researching `done of n` or "idle"; AI notes "on request" or "no key": lines 354-373, 257-262), and eight tabs. The default tab is "Stock research" unless the session's saved choice or a `?part=` URL parameter says otherwise (`usePageTab`, `PageKit.jsx:194-208`; key `wk-tab:research` in `sessionStorage`).

**Tabs and what stays mounted.**

| Tab id | Label | Mounted when not selected? | What is in it |
|---|---|---|---|
| `stock` | Stock research | **No** (rendered only when selected: line 374) | `StockResearch` (one stock, full dossier) |
| `day` | Stocks of the Day | **No** (line 375), but its data hook `useDayPicks()` lives in `Research` itself (line 280), so it always runs | `DayPicks` |
| `prep` | Preparation | **Yes**, hidden | `IntradayResearch` (above the tabs' wide-pane area, in `rs-side`), the research-run controls, the report |
| `top` | Top 10 & RSI watch | **Yes**, hidden | `TopPicks`, `RsiWatch` |
| `scanner` | Live scanner | **Yes**, hidden | `LiveScanner` |
| `autopilot` | Autopilot | **Yes**, hidden | `AutopilotPanel` |
| `setups` | Set-ups | **Yes**, hidden | `SetupLab` |
| `records` | How the forecasts did | **Yes**, hidden | three `<details>` with `HorizonBoard`, `AheadBoard`, `EvidenceBoard` |

The six "yes" tabs live inside `<div className="rs rs--panes" hidden={part === "stock" || part === "day"}>` (line 377), and each pane sits in a `PagePart` that sets `hidden` when its id is not the selected tab (`PageKit.jsx:149-156`). The `rs-side` column with `IntradayResearch` and the research controls is inside that outer div but **outside** any `PagePart`, so it is visible on whichever of the six tabs is selected (lines 380-450). Nothing here unmounts, so all those components' effects and timers run from the moment the Research page opens until it closes. Whether the contents of the closed `<details>` blocks on "How the forecasts did" mount their boards while closed was not checked (the boards are rendered as children of `<details>`; React mounts them regardless of the open state) so I treat them as mounted (inferred).

**Requests per minute by tab.** Counts are for a trader sitting on the browser tab in market hours, with the stream healthy. "Always" means it runs whichever Research tab is selected.

| Component | Request | Rate | When |
|---|---|---|---|
| `Research` itself | `GET /api/admin/ai/research` | once on mount; 30 a minute while a job is running (2000 ms `setInterval`, not `everyVisible`: lines 310-323) | always |
| `Research` | `GET /api/admin/ai/research/:id` | once on mount for the newest report, once on job finish, once per choice in "Earlier reports" | always |
| `useDayPicks` | `GET /api/admin/daypicks` | 2 a minute (30 s), plus topic `daypicks`; 15 a minute while a job is running (4 s) (`daypicks/DayPicks.jsx:30-37`) | always |
| `TopPicks` | `GET /api/admin/picks` | 1 a minute in "market hours" (T/TopPicks.jsx:251); 0.2 a minute outside; 20 a minute while `running` (3000 ms) | always |
| `RsiWatch` | `GET /api/admin/picks/rsi` | 1 a minute in market hours; 0.2 outside; 4 a minute while `preparing` (15 s) | always |
| `SetupLab` | `GET /api/admin/setups` | 0.2 a minute (5 min); 20 a minute while a run is going (3 s) | always |
| `AutopilotPanel` | `GET /api/admin/autopilot` (`useAutopilotBoard`, 30 s) | 2 a minute plus topic `autopilot` (`autopilot/useAutopilot.js:10-27`) | always |
| `AutoResearch` (in `Direction.jsx`) | `GET /api/admin/research/auto` | on mount plus every `research` topic event (`Direction.jsx:84-89`) | always |
| `LiveScanner` | `GET /api/admin/scanner` | 0 with a healthy stream (after the first read); up to 12 a minute without one | always |
| `LiveScanner` `Detail` | `GET /api/admin/scanner/stock/:symbol` | 12 a minute per opened row | while a row is open |
| `IntradayResearch` | `GET /api/admin/ai/intraday/:symbol` (`IntradayResearch.jsx:85`) | a request per watchlist stock when its plans are made; trigger and rate not read here | see that reader |
| `StockResearch` (selected tab only) | `GET /api/admin/market/dossier/:symbol` | 2 a minute (30 s) plus topic `market` | only when the tab is selected and a stock is chosen |
| `StockResearch` | `GET /api/admin/research/stock/:symbol` | 1 a minute (60 s) plus topics `research`, `expiry`; 7.5 a minute while its free AI reading runs (8 s) | same |
| `StockResearch` | candles (`interval=day&days=1900`) and `market/edge/:symbol` | once per stock picked | same |

Adding the unconditional ones in market hours, with a healthy stream and nothing running: day picks 2, Top 10 1, RSI watch 1, set-up lab 0.2, autopilot 2, plus the unconditional first reads, which is about **6 requests a minute** from the Research page before any tab is opened, plus the stock tab's 3 a minute once a stock is picked, plus **topic bursts**: one `scanner` or `research` event wakes the Top 10, RSI watch, set-up lab and (if the stream is down) the scanner together, each at most once per 800 ms (`visible.js:13, 39-53`), so a busy scanner topic can multiply those four readers' rate far above the table's timer numbers. How often the server publishes `scanner` and `research` is not in this scope.

**The preparation job.** As in doc 16 section 3.8: "Research N stocks" does `POST /api/admin/ai/research` with `{ phase, symbols, news, world, useAi }`. Phases: Pre-market and Post-market (the default comes from the server's `defaultPhase`). `symbols` is the set of ticked watchlist stocks (all ticked at first, line 273-274, 287). There is **no model picker** anywhere on the page; the report prints `report.model` afterwards (line 504).

**AI controls on this page.**

1. "AI notes" checkbox, on by default, disabled without a configured key (line 413). The button's tooltip says it costs "about one request per stock, plus one for the summary" (line 421).
2. "Check company news" (a web search per company; tooltip "uses more tokens") and "Refresh world brief", both disabled unless AI notes is on (lines 415-420).
3. `AutoResearch` toggle, shown with `canChange` for superadmins (line 386; the component and its server route `PUT /api/admin/research/auto` are in `Direction.jsx:84-93`, other reader).
4. "AI Research — next trading day" block on each report card: mounts `AiBrain symbol live={false} marketHours={false} only="research"` only when the `<details>` is opened (lines 246-254). Whether opening it spends AI credit is decided inside `AiBrain` (not read).
5. The bar's "AI notes" figure ("on request" or "no key") has the tooltip "AI credit is used only when you press Research with AI notes ticked" (line 364). That sentence does not mention controls 3 and 4, nor the automatic 08:45 and 16:00 runs it announces elsewhere (line 495); the automatic runs are server code and I could not verify them.

**Settings controls on this page.** The phase buttons, the watchlist checkboxes, the three option checkboxes and the "Earlier reports" select are per-visit state (nothing is saved). The only saved things are the selected tab (`sessionStorage`, key `wk-tab:research`) and the Autopilot and AutoResearch controls inside their components.

**Hidden tab.** The job poll (`setInterval` 2000 ms, lines 312-322) does not check the browser tab's visibility, so it runs in a hidden browser tab. Everything built on `everyVisible` pauses in a hidden browser tab and catches up on return. As explained above, none of it pauses for hidden in-app tabs.

**Failure.** `load()` and `show()` write the message into the `error` state shown as an `Alert` in the controls card (line 436); the first load failure with no data shows only the alert (line 335). A job's own error is shown the same way (line 319).

### 3.4 Top 10 and RSI watch (`TopPicks.jsx`)

**What a trader sees first.** The Top 10 card: title "Top 10 · for today's session" or "for the next session, <day>", the phase ("Before the open", "In the session", "After the close"), "made HH:MM", "re-ranked every 5 minutes" when live, and the universe size (T/TopPicks.jsx:279-284); context chips (world lean, NIFTY and SENSEX change, tide, news mood, long and short counts); the AI's review paragraph if present; then the table of ten with rank move, stock, sector, side, score bar, live last price, plan and why (lines 319-370). Below the card sits the RSI watch with two tables.

**How picks are requested.** The browser never computes the ranking. It reads `GET /api/admin/picks` on mount (line 246-248) and then through `everyVisible(load, ms, {topics:["research","scanner"]})` where `ms` is 3000 when `v.running`, 60000 when `marketHours()` is true, else 300000 (lines 250-253). The server builds the list itself (the file comment says before the open, every five minutes in the session and after the close: lines 3-5; the server file `server/picks.js` is another reader's). The owner can force one with "↻ Refresh now" = `POST /api/admin/picks/refresh` with body `{}` (lines 254-262), disabled while `busy`, `running` or not `v.connected`; the server limits it to 12 per 10 minutes (server/app.js:1588) and starts the build in the background, returning the current view (app.js:1589-1590). The `running` flag then drives the 3-second poll and a progress bar (`v.progress.step`, `done`, `of`, lines 303-310).

**The market-hours check.** `marketHours()` (lines 25-30): add 5.5 hours to the clock, read the UTC fields (so IST), true when the weekday is Monday to Friday and the minute of day is from 08:30 to 15:50 inclusive. No holiday calendar. It runs only when the effect re-runs, that is, when `running` flips or `load` changes (line 253); so a page opened at 08:00 keeps the 5-minute timer until something flips `running`; the `research` and `scanner` topics still call `load` at once. `RsiWatch` has its own copy of the same call inside its effect, keyed on `r.preparing` only (line 414, 419).

**"AI review: On need / Off".** A `<select>` visible only to the owner (`user.role === "superadmin"`) and only after the view has loaded (lines 286-299). It has two values, `need` and `off`, sent as `PUT /api/admin/picks/settings` with `{ aiMode }` (lines 263-270); the server route is `requireSuper`, 30 per 10 minutes (app.js:1592). The response replaces `v.settings` in state. `aiMode` is a switch, not a model choice: the page has no model picker. "On need" means the server's own rule decides when to ask the AI (the exact rule is in `server/picks.js`, not in this scope; the refresh tooltip says "The AI reviews the list when its key is saved and the mode is on need", line 288). The view also carries `settings.aiDailyCap`, `aiToday`, `aiReady` (visible in the test fixture, T/TopPicks.test.js:43) but this component displays none of them. The AI's output appears as `s.ai` (summary, market view, dropped stocks, model name `s.ai.by`, clock) and per-row `x.ai` (thesis, risk, confidence; `carried` marks an earlier review).

**Browser calculations.** Almost none: score bar width = `x.score` per cent (line 86); long and short counts (line 336); the live price merge `liveRow(x, prices)` from the tick stream (lines 273-274; `src/admin/live/prices`, other reader); "above the stop" wording for a short whose status is `stop` (line 62); `Math.round(x.avgTurnoverCr)`. Everything else (score out of 99, margin, plan, record, hit rate, edge against the universe, rank move, "which reasons paid") is from the server.

**RSI watch.** `GET /api/admin/picks/rsi`, at once, then every 15000 ms while `r.preparing`, 60000 in market hours, else 300000, or on topics `research` and `scanner` (lines 407-419). Rows are `oversold` and `overbought` lists; the numbers `r.rule.low` and `r.rule.high` come from the server, but the explanatory sentence is typed: "14-day RSI of 15 or less, or 80 or more · traded ₹100 crore a day or more (20-day average)" (line 476). If the server's rule changed, the sentence would be wrong while the table headings would be right (suspected). A row click opens the stock on the Desk; rows have `tabIndex` but no key handler, so the keyboard cannot open one (line 450; the Top 10 rows do have one, line 71).

**Hidden tab.** Same as the scanner: both pollers sit in the `top` `PagePart`, always mounted, paused only by a hidden browser tab. `useLivePrices` subscribes to the symbols' ticks as long as the component is mounted.

**Failure and closed market.** No list yet: "No list yet: the first one is made by itself before the open (from 8:35 AM)…" if connected, else "The Top 10 needs the Zerodha connection" (line 314). `v.demo` shows a demo banner; `v.stale` says the list was made earlier for another session. A failed read shows `err` in an alert and keeps the old data.

### 3.5 Set-up lab (`SetupLab.jsx`)

**What a trader sees first.** "Set-ups measured on this desk", when it was measured and "N sessions · N stocks · N trades" (T/SetupLab.jsx:56-62), then a table with one row per set-up and side: Trades, Won %, Avg after costs (in R), Costs (in R), Best time. A row with fewer than 30 trades is marked "too few" and its average is not coloured (lines 115-126).

**APIs.** `GET /api/admin/setups` at once, then `everyVisible(read, running ? 3000 : 5 * 60000, {topics:["scanner","research"]})` (lines 24-37); `POST /api/admin/setups/run` with no body on "Run now" (lines 39-47; superadmin, 4 per hour, server/app.js:2120 per reader 16). The response is `{ lab, knowledge }`; `lab.running`, `lab.job.{done,total,current,error}`, `lab.summary.rows`, `lab.basis`, `lab.available`, `lab.reason`.

**Browser calculations.** Only the "Best time" cell: among a row's hour buckets with at least 10 trades, the one with the highest `avgR` (line 114), and the 30-trade "too few" rule (line 115). All results (`n`, `winPct`, `avgR`, `avgCostR`) are server numbers. The lab's method, quoted from the tooltip, is the NIFTY 100's last about 30 sessions after intraday charges (line 64).

**AI control.** None. The lab makes no AI call. "The desk's knowledge base — what the AI is taught (N topics)" toggles the `KnowledgeBase` component (lines 139-142), which only shows text (not read here; other reader).

**Settings control.** "Run now" (owner only) is the only control; it has no parameters.

**Hidden tab.** Same: mounted inside the `setups` `PagePart`, timer paused only by a hidden browser tab; 5-minute timer when idle, but the `scanner` topic can wake it far more often (suspected cost, section 7).

**Failure.** Error alert; a failed run prints "The last run stopped: …" from `job.error` (line 87); `lab.available === false` prints `lab.reason`.

### 3.6 Risk guard (`RiskGuard.jsx`)

**What a trader sees first.** A card titled "Risk guard" with one sentence ("Your own prop-desk limits, enforced by the server…" or, when off, "Off. Set a daily loss limit…"), a "Rules" button, a red banner if the day is locked, and up to four gauges (T/RiskGuard.jsx:66-105). It sits at the bottom of the Positions page (T/Account.jsx:1045, not in compact layout).

**API and interval.** `GET /api/admin/trading/risk` on mount, again when the `version` prop changes, then `everyVisible(load, 15000, {topics:["trading"]})` (lines 34-42). The route needs the "trader" role (`requireTrader`, server/trading/routes.js:83). A save is `PUT /api/admin/trading/risk` with the form plus `enabled` forced to a boolean (line 49; routes.js:89), after which the card reloads, calls `trade.refresh()` and says "Risk rules saved." (lines 50-53).

**Every limit a trader can set** (form lines 107-133; server `cleanConfig`, `server/trading/risk.js:20-32`):

| Setting | Form field | Step | Server clean-up | Meaning |
|---|---|---|---|---|
| Risk guard on | checkbox `enabled` | — | boolean | Master switch; with it off nothing is enforced |
| Daily loss limit (₹) | `dailyLoss` | 500 | floor, must be above 0, capped at 1,000,000,000; else 0 | Locks the day when today's mark-to-market loss reaches it (`dayPnl <= −dailyLoss`: risk.js:49) |
| Profit lock (₹, optional) | `profitLock` | 500 | same cap | Locks the day when today's gain reaches it (`dayPnl >= profitLock`: risk.js:50) |
| Max orders a day | `maxOrders` | 1 | floor, capped at 10,000 | At the cap no new orders (executed orders today, from any app) |
| Max open positions | `maxOpen` | 1 | floor, capped at 1,000 | At the cap no position in a new symbol; adding to an existing symbol is allowed (risk.js:80) |

Empty or 0 means no limit (line 131). While the day is locked, limits can be tightened but not loosened: `loosens()` (risk.js:35-39) treats turning the guard off, raising a limit, or setting a limit to 0 as loosening; the server refuses with an HTTP 409 and the card prints the message in an `Alert` (line 134; test reference in doc 16). An exit, a cancel and a stop change are never blocked (risk.js:6-9).

**How a locked day is shown.** `locked = Boolean(d.lock || (s && s.locked))` (line 63). The whole card gets class `is-locked`; a banner reads "Locked for today." followed by the lock's reason (or the breach's reason), "Since <time>." when a stored lock exists, and "New trades are refused until tomorrow; you can still exit and cancel." (lines 82-86). The Daily loss gauge turns "danger" only when the lock's `kind === "loss"` (line 95); a profit-lock lock gives no danger styling (the Profit lock gauge has no `danger` prop, line 100). On the Positions glance strip the same state appears as the value "Locked" with "new trades refused; exits work" (PositionDesk.jsx:161, 166). The lock lasts until the end of the IST day (`standing` ignores a lock whose `day` is not today: risk.js:46-47); the card has no unlock control.

**Browser calculations.** Each gauge's fill is `min(100, max(0, used / limit × 100))` per cent; the gauge turns "warn" at 75 per cent or more (lines 13-16). Inputs are server numbers from `standing()`: Daily loss used = `max(0, −dayPnl)`, Profit lock used = `max(0, dayPnl)`, Orders today, Open positions (lines 91-102). The text "−₹x of −₹limit" is built in the browser.

**AI control.** None. **Settings control:** the Rules form above, nothing else. **Hidden tab:** `everyVisible` pauses in a hidden browser tab; the card's mount depends on `Account.jsx` (not read).

**Failure.** With no data yet, an error alert or nothing at all (line 60). If a later poll fails, `setErr` is not reached by a success (see section 7): the old numbers stay with no hint that they are stale. With the guard on but no `standing`: "Connect Zerodha to see today's standing against these limits." (line 105).

### 3.7 What the eight test files prove

| Test file | What it covers | Notable assumption |
|---|---|---|
| `PositionDesk.test.js` (4 tests) | `protection` (only the opposite side, same product, covers by quantity; the nearest stop leads: higher for a long, lower for a short), `bookNumbers`, `roomToday`, `marginUse`, `orderAway`, `orderStats`, `holdingInsights`, `minutesTo` (Friday 14:50 to 15:12 is 22 minutes; the Saturday returns null), `attention` ordering, the monitor panel text, the draft-stop ticket (called with SL-M, opposite side, product, quantity, trigger 196) and buttons disabled when trading is off | `everyVisible`, `api`, `TradeButtons` and `PositionEvidence` are mocked, so no polling is exercised |
| `TopPicks.test.js` (2 tests) | Header text, chips, AI paragraph, rank-move chips (NEW, ▲2), plan sentence, row detail, record, owner buttons (`POST …/picks/refresh`, `PUT …/picks/settings`); RSI watch tables and row click | The fixture's `aiMode` is "need"; the test changes it to "off" and only checks that the PUT was made, not that the state changed. `marketHours` is not tested |
| `OtherLedger.test.js` | Totals, newest-first rows, DP charge "already in charges", sign of entries (debit sent negative), remove asks first, import summary text | Journal; see doc 16 section 3.14 |
| `PnlGrid.test.js` | Month layout as on Console (Sunday on top), colour scale (95th-percentile), a year of squares, tooltip, day detail, keyboard, failed read | Journal; doc 16 section 3.13 |
| `PnlReport.test.js` | Zerodha's short figures (k, L, Cr), five summary figures, unrealised P&L rules, per-symbol table, "As in Console" toggle, other credits in the net | Journal; doc 16 section 3.12 |
| `Retrospective.test.js` | Ranges, charts, day table, pages of 10, filters, print output, paid model only on a press | Journal; doc 16 section 3.15 |
| `StockResearch.test.js` | Nothing read before a stock is picked; one dossier call; paid model only on a press, body `{provider, model}` | Stock research; doc 16 section 3.16 |
| `tradeMath.test.js` | Position P&L, holding numbers, totals, ticket checks, confirmation line, plan numbers (risk, reward, R), size for risk (rounded down), protecting stop ticket | Pure maths; doc 16 section 3.4 |

There is no automated test of the scanner, the Research shell, the set-up lab or the risk guard card, so their hidden-tab behaviour, topic wake-ups and lock display are untested.

## 4. Interfaces

### 4.1 Front end: routes, pages, tabs

- The Research page is `Research.jsx`, mounted by `StockReport.jsx:29` (other reader). Tab ids: `stock`, `day`, `prep`, `top`, `scanner`, `autopilot`, `setups`, `records` (T/Research.jsx:34-45). Selected tab: `sessionStorage` key `wk-tab:research`, or URL `?part=<id>` (`PageKit.jsx:194-208`).
- The RSI watch's link "Other RSI searches" goes to `<admin path>/stock-report?view=screener` (T/TopPicks.jsx:481).
- Positions: composed by `Account.jsx` (other reader); this scope supplies the glance, attention list, per-position panels, the three strips and the risk guard card.

### 4.2 Component tree

`Research` → `PageHead`, `PageBar` (tabs), `StockResearch` | `DayPicks` | (hidden panes) `IntradayResearch`, `AutoResearch`, research controls, `PagePart[autopilot]` → `AutopilotPanel`; `PagePart[scanner]` → `LiveScanner` → `Pick` (→ `Setups`, `KnowledgeChecks`, `Chips`, `Lean`, `TradeButtons`), `Detail`; `PagePart[setups]` → `SetupLab` → `KnowledgeBase`; `PagePart[top]` → `TopPicks` → `Row`, `Record`, and `RsiWatch`; `PagePart[records]` → `HorizonBoard`, `AheadBoard`, `EvidenceBoard`; `PagePart[prep]` → report summary and `StockNote` → `DirectionCard`, `ResearchHorizon` (→ `ConsensusCard`, `HorizonCard`, `AheadCard`, `EvidenceCard`), `ResearchAi` (→ `AiBrain`), `Sheet`.

Positions: `PositionGlance`, `Attention`, `PositionMonitor` → `PositionPanel` → `CoachStrip`, `Ladder`, `Tape`, `Trade` (→ `PositionEvidence`); `OrderStats`, `HoldingGlance`, `MarginBar`; `RiskGuard` → `Gauge`.

### 4.3 State, storage

- `sessionStorage`: `wk-tab:research` (selected tab).
- `localStorage`: none in these six files. (`StockResearch` keeps `vpt.research.recent`; test line 81.)
- Context: `useAuth()` for the role in `LiveScanner`, `TopPicks`, `SetupLab` (owner = `role === "superadmin"`), `useAiStatus()` in `Research`, `useExchangeNow` in `PositionGlance`.
- Local state only otherwise; the pushed scanner view and the tick prices live in shared hubs (`analyzer/liveTicks`, `live/prices`).

### 4.4 Every API call in this scope

| Method and path | File:line | Trigger | Interval or topic |
|---|---|---|---|
| GET `/api/admin/scanner` | LiveScanner.jsx:326 | mount, poll | 5 s unless pushed in last 8 s; topic `scanner` |
| GET `/api/admin/scanner/stock/:symbol` | LiveScanner.jsx:202 | row opened | 5 s; topic `scanner` |
| POST `/api/admin/scanner/ai` | LiveScanner.jsx:364 | button | click |
| GET `/api/admin/market/quotes?symbols=` | PositionDesk.jsx:43 | mount, poll | 10 s; topic `market` |
| GET `/api/admin/flight` | PositionDesk.jsx:66 | mount, poll (owner) | 5 s; topic `trading` |
| GET `/api/admin/ai/research` | Research.jsx:284 | mount, job poll, Refresh | 2 s while a job runs |
| GET `/api/admin/ai/research/:id` | Research.jsx:298 | newest report, finish, select | — |
| POST `/api/admin/ai/research` | Research.jsx:328 | "Research N stocks" | click |
| GET `/api/admin/picks` | TopPicks.jsx:239 | mount, poll | 3 s / 60 s / 300 s; topics `research`, `scanner` |
| POST `/api/admin/picks/refresh` | TopPicks.jsx:257 | "↻ Refresh now" | click |
| PUT `/api/admin/picks/settings` | TopPicks.jsx:265 | AI review select | click |
| GET `/api/admin/picks/rsi` | TopPicks.jsx:410 | mount, poll | 15 s / 60 s / 300 s; topics `research`, `scanner` |
| GET `/api/admin/setups` | SetupLab.jsx:27 | mount, poll | 3 s while running, else 5 min; topics `scanner`, `research` |
| POST `/api/admin/setups/run` | SetupLab.jsx:42 | "Run now" | click |
| GET `/api/admin/trading/risk` | RiskGuard.jsx:35 | mount, `version` change, poll | 15 s; topic `trading` |
| PUT `/api/admin/trading/risk` | RiskGuard.jsx:49 | Save rules | click |

Live (SSE) subscription: `scan` event type (LiveScanner.jsx:308), tick prices via `useLivePrices` (TopPicks.jsx:273, 420).

### 4.5 Server side

Out of scope; the routes above are in `server/app.js` (scanner 1610-1613, picks 1587-1592, setups ~2112-2120) and `server/trading/routes.js` (risk 83, 89). The risk guard arithmetic is `server/trading/risk.js`, read for section 3.6.

## 5. Calculations, indicators, signals, scores and predictions

**In the browser (all of it):** the formulae listed per screen in section 3: position P&L at the live price; protection ladder positions; day range and VWAP gap; waiting buy share; the stop-fill P&L sentence; coach-tighter test; gauge fills; filter counts and search; the "best hour" of a set-up (at least 10 trades, highest `avgR`); colour thresholds. No indicator (RSI, ADX, VWAP) is computed in these files; they are server numbers.

**Scores computed elsewhere but shown here:** scanner score on −100 to +100 with "% agree" and eligibility rules (minimum score 35, 65 per cent agreement, ADX 18 are only fallbacks in the footer: LiveScanner.jsx:582); Top 10 score out of 99 with `margin`; RSI(14) on daily bars with today's live price as the newest bar (TopPicks.jsx:476, text only); set-up edge in R after intraday charges. Their scoring, calibration and backtests belong to the server readers. The scanner footer states the record is "what this scanner has actually done" and "a lean is not a forecast"; the record line in the browser is the server's `v.record` (calls, to target, to stop, hit per cent, average R, strong leans right) and `v.history` over the last N sessions.

**Determinism and time.**

- `marketHours()` uses `Date.now()` plus a fixed 5.5-hour offset and reads UTC fields: correct for IST (no daylight saving in India) and independent of the machine's time zone (TopPicks.jsx:25-30). It uses the browser clock, not the exchange clock that the rest of the app uses (`useExchangeNow`), and has no holiday list; the window 08:30 to 15:50 does not follow the NSE closing-session times kept in `server/market/session.js` (per project notes; not read here).
- `PositionGlance` uses `useExchangeNow(15000)`, the app's exchange clock, for the square-off countdown (PositionDesk.jsx:100). `minutesTo` returns null on a non-trading day (test line 48).
- `dayLong()` builds a date from `${iso}T12:00:00Z` and formats it with the browser's locale; it does not force a time zone (TopPicks.jsx:23), safe because 12:00 UTC is the same calendar day in IST and in nearly every zone.
- No `Math.random` in these files. Ordering: positions sorted by absolute open P&L, ties in input order (PositionDesk.jsx:525); Top 10 order is the server's.
- Look-ahead and survivorship: nothing is computed here that could look ahead. A caution about the displayed records: the Top 10 record scores each pick "from the open to the close in its direction" for lists made before the open, and for lists made after the close "for the next session" (TopPicks.jsx:159); a list re-ranked every five minutes in the session is therefore not what the record scores (the record scores the pre-open or post-close list, per that sentence), so a live re-ranked pick has no record of its own (suspected reading of the text; the scoring code is server-side).

## 6. External dependencies

- npm packages imported by these six files: `react` only (hooks and `React.Fragment`). The tests use `@testing-library/react` and jest (through react-scripts).
- Internal modules: `../../api`, `../../auth`, `../../visible`, `../../ui`, `../../aiStatus`, `../../ux/PageKit`, `../../clock/exchangeClock`, `../../live/prices`, `../../paths`, `../analyzer/*` (format, liveTicks, AiBrain, EvidenceCard, HorizonCard, ConsensusCard, AheadCard), `../engine/KnowledgeChecks`, `../engine/KnowledgeBase`, `../autopilot/AutopilotPanel`, `../daypicks/DayPicks`, `./TradeContext` (for `TradeButtons`), `./tradeMath`, `./positionMath`, stylesheets `scanner.css`, `positions-kite.css`, `trade.css`.
- No third-party endpoints are called from these files; all requests go to this app's own `/api/admin/*`. Environment variables: none read in the browser code of this scope.

## 7. Observations for later phases

(a) Dead or unused code
- Suspected: `SETUP_SHORT` is exported from `LiveScanner.jsx:29` but a search of `T/*.jsx` (excluding that file) found no user; other folders were not searched, so the export may be unused. The file is also exported as both a named and a default export; `Research.jsx:18` uses the named one.
- Verified: the Top 10 settings returned by the server include `aiDailyCap`, `aiToday` and `aiReady` (T/TopPicks.test.js:43) but `TopPicks.jsx` never shows them (the scanner shows its equivalents in a tooltip).

(b) Duplicated logic
- Verified: `marketHours()` is one browser-side function (TopPicks.jsx:25) called by both `TopPicks` (line 251) and `RsiWatch` (line 414), and it is separate from the server's session table; `tone()` (TopPicks.jsx:24) and `cls()` (PositionDesk.jsx:28) both map a number to up/down class names; the progress bar markup in `SetupLab.jsx:70-80` repeats `Research.jsx:425-435`.
- Verified: today's loss room is computed twice: in the browser by `roomToday` for the glance strip (PositionDesk.jsx:159-185; test line 39) and on the server by `standing()` for the Risk guard card (RiskGuard.jsx:91-102). Two numbers for the same limit.

(c) Redundant or overlapping calls
- Verified: the Research page keeps six sections mounted and polling while the trader looks at one of them (Research.jsx:377 with `PageKit.jsx:153`). About 6 requests a minute are unconditional in market hours (section 3.3) and the `scanner`/`research` topics wake four pollers at once.
- Verified: the 5000 ms `Detail` poll of the opened scanner row is not suppressed by the pushed view (LiveScanner.jsx:206) although the push already carries the board; the row detail is a separate route.
- Verified: `LiveScanner` and `TopPicks` and `SetupLab` all listen to topic `scanner`, so a scanner event triggers `/scanner` (when no push), `/picks`, `/picks/rsi`, `/setups` together, although `/setups` changes once a day.
- Suspected: `useDayPicks()` runs and polls whichever tab is selected, including when the Stocks of the Day tab was never opened (Research.jsx:280), to feed two bar figures.

(d) Correctness bugs and risks
- Verified: in `RiskGuard` the polled `load` never clears `err` and never reports a failure once data exists (RiskGuard.jsx:34-38): an old error stays visible after recovery (`<Alert>{err}</Alert>`, line 134) until the next save, and a failed poll leaves the previous gauges on screen as if current. For a limit that locks the trading day, stale numbers matter.
- Verified: the Rules form's initial `enabled` expression `c.enabled || !c.dailyLoss ? true : c.enabled` (RiskGuard.jsx:77) parses as `(c.enabled || !c.dailyLoss) ? true : c.enabled`: opening Rules on an off guard that still has a saved loss limit shows the box unticked, and on an off guard with no limit it shows it ticked. Saving then switches the guard on only in the second case. Confusing but not unsafe.
- Verified: a profit-lock lock gets no "danger" styling or banner distinction beyond the reason text (RiskGuard.jsx:95, 100).
- Suspected: `LiveScanner` reads `v.board.filter(...)` (line 382) and `v.picks.length` (line 395, 450) without a guard, while the `useMemo` above guards `v.board` (line 355). If the server or the pushed event ever sends a view without `board` or `picks` (the code treats it as possible at line 355), the page would throw and blank. The server's `view()` shape was not read.
- Verified: the Research job poll (`setInterval`, 2 s) ignores browser-tab visibility and has no error back-off: `load()` swallows errors into the `error` state and the loop continues (Research.jsx:312-322).
- Verified: the scanner footer hard-codes the eligibility window "9:30 AM – 2:45 PM" (LiveScanner.jsx:582) while its other numbers come from `v.rules`; it would go wrong if the server's window changed. The Top 10 empty-state hard-codes "from 8:35 AM" (TopPicks.jsx:314) and `marketHours` hard-codes 08:30 to 15:50; the Research page hard-codes "08:45 and 16:00 IST" (Research.jsx:495). None of these four times has a single source of truth.
- Verified: `marketHours()` has no holiday check, so on an NSE holiday the Top 10 polls once a minute from 08:30 to 15:50 (TopPicks.jsx:25-30, 251).
- Verified: RSI watch rows are clickable but not keyboard operable (TopPicks.jsx:450), unlike the Top 10 rows (line 71).

(e) Performance risks
- Verified: see (c). Also each `Pick` card renders 16-plus chips and nested lists for every eligible stock on every pushed update (`v.picks` re-render each push; no memoisation: LiveScanner.jsx:454-456); the board renders one button row per stock (100 rows) and re-renders on each push (lines 523-579). Fine at 100 rows, worth a profile if pushes arrive every two seconds (cadence not read).
- Verified: only one `Detail` can be open at a time (`open` holds a single symbol: LiveScanner.jsx:313, 466, 525), so the row-detail poll costs at most 12 requests a minute.

(f) Security
- Verified: owner-only buttons are hidden by `role === "superadmin"` in the browser, but each is also guarded on the server: scanner AI `requireSuper` (app.js:1612), picks refresh and settings `requireSuper` (1588, 1592), set-up run (per reader 16, app.js:2120). The exit coach route is superadmin-only (app.js:1418, per reader 16). The risk guard uses `requireTrader` (trading/routes.js:83, 89), so a trader, not only an owner, may change or loosen limits when the day is not locked; whether that is intended is a policy question.
- Verified: no secrets or personal data appear in these files.

(g) Every AI control, AI button, model picker and settings or configuration screen in this scope
- AI buttons and modes: scanner "Ask the AI" (owner, `aiReady`); Top 10 "AI review" select (`need` or `off`, owner); Research "AI notes", "Check company news", "Refresh world brief" checkboxes and the "Research N stocks" button; `AutoResearch` toggle (in `Direction.jsx`, owner); per-stock "AI Research — next trading day" block (opens `AiBrain`). Position panels and the Risk guard have none; the set-up lab has none.
- Model pickers: **none** in these six files; the model is shown after the fact (`report.model`, `s.ai.by`, `v.ai.by`). The model pickers in `StockResearch` and `Retrospective` (company and model selects; tests `StockResearch.test.js:75-80`, `Retrospective.test.js:57-62`) are in other files.
- Settings and configuration screens: the Risk guard "Rules" form (five fields, section 3.6); the Top 10 "AI review" select; the Research page's run options (not saved); "Run now" in the set-up lab (an action, not a setting). The scanner's server settings route exists (`PUT /api/admin/scanner/settings`, app.js:1613) but no UI in this scope uses it.

(h) Features of doubtful value to a trader
- Suspected: three separate "which stocks to trade today" lists sit on one page (Stocks of the Day for the NIFTY 500, Top 10, and the scanner's eligible list for the NIFTY 100), each with its own ranking and record. A trader sees three answers; nothing on the page says how they differ or which has proved best.
- Suspected: the "How the forecasts did" tab, the Autopilot and the knowledge-base toggle are tools for the system's builder rather than for choosing a trade; they keep polling and mounting even when unused.
- Suspected: the Top 10's displayed "record of the lists" scores pre-open and post-close lists, while the live list re-ranks every five minutes; a trader may take the record as describing the live list.
