# 18 — Stock terminal shell and workspaces (`src/admin/stock/`, shell and eight sub-folders)

Reader 18. Scope: the files directly in `src/admin/stock/` plus the sub-folders `terminal/`, `chart/`, `watchlist/`, `review/`, `indices/`, `engine/`, `learning/`, `docs/`, `calendar-print/`. Paths below are relative to `src/admin/stock/` unless they start with `src/` or `server/`.

## 1. Purpose

This area is the front end of DrishtiAI's trading terminal. `StockReport.jsx` is the shell served at `/vdesk/stock-report` (`AdminApp.jsx:258`): a top bar that shows the state of everything, one workspace at a time beneath it, a positions dock on the Desk, a command palette, keyboard shortcuts, price alerts and a shared AI-research panel. The nine sub-folders in my scope hold the shell's parts and eight of its workspaces: the full chart (`chart/`), the Watchlist page (`watchlist/`), the shared "AI review" panel and the small charts used by many pages (`review/`), the Indices page (`indices/`), the AI Engine and knowledge-base screens (`engine/`), Vinaypedia (`learning/`), the plain-English manual (`docs/`), and the printable trading calendar (`calendar-print/`). The files directly in the folder make up the Calendar workspace: world clock, time-zone converter, expiry list, BSE/NSE and NASDAQ holiday lists. Almost all of it only displays what the server computes; the exceptions are the chart's indicators, the price-alert trigger test, the Watchlist's per-row figures, and the holiday rules, which are computed in the browser.

## 2. File inventory

Line counts are from `wc -l`. "Importer" lists come from `grep` over `src/` for the import path; for sub-files imported only inside their own folder I say so.

| file | lines | role | key exports | who imports it |
|---|---|---|---|---|
| `StockReport.jsx` | 382 | terminal shell: view list, providers, dock, shortcuts, palette wiring | default `StockReport` | `admin/AdminApp.jsx:40` (route `:258`) |
| `CalendarView.jsx` | 79 | Calendar workspace (tabs) | default | `StockReport.jsx:34` |
| `ExpiryCalendar.jsx` | 243 | weekly/monthly expiry list | default | `CalendarView.jsx:8` |
| `HolidayCalendar.jsx` | 367 | BSE/NSE and NASDAQ holiday cards | default | `CalendarView.jsx:9` |
| `holidays.js` | 309 | holiday rules and the hand-checked India 2026 table | `nasdaqHolidays`, `indiaHolidays`, `resolveIndia`, `resolveNasdaq`, `nextClosure`, `indiaFreshness`, date helpers | `HolidayCalendar.jsx`, `home/TradingDays.jsx:13`, `analyzer/IntradayPlan.jsx:12`, `analyzer/OptionChain.jsx:10`, `trade/IntradayResearch.jsx:12` |
| `useOfficialHolidays.js` | 61 | hook for `/api/admin/stock/holidays` | `useOfficialHolidays` | `HolidayCalendar.jsx:15` |
| `WorldClock.jsx` | 101 | six live clocks | default | `CalendarView.jsx:6` |
| `TimeConverter.jsx` | 102 | zone-to-zone converter | default | `CalendarView.jsx:7` |
| `timezones.js` | 155 | zone arithmetic over `Intl` | `ZONES`, `tzOffsetMinutes`, `isDst`, `wallTimeToDate`, `allZones` … | `WorldClock.jsx`, `TimeConverter.jsx` |
| `SensexNow.jsx` | 59 | shared SENSEX read and tile | `useSensex`, default | `analyzer/MarketBoard.jsx:18`, `setup/TradeSetup.jsx:14`, `trade/LiveScanner.jsx:19`, `trade/TopPicks.jsx:19` |
| `expiry.css` | 268 | style of the expiry card | – | `ExpiryCalendar.jsx:12` |
| 5 test files at top level (`ExpiryCalendar`, `HolidayCalendar`, `holidays`, `holidays-nse`, `timezones`) | 152, 65, 245, 54, 126 | jest | – | – |
| `terminal/TopBar.jsx` | 267 | top bar, `useClock`, `useKite` | default, `useClock`, `useKite` | `StockReport.jsx:41`; `BottomNav.jsx:10` (hooks) |
| `terminal/BottomNav.jsx` | 175 | phone/tablet bottom bar and "More" sheet | default | `StockReport.jsx:45` |
| `terminal/Palette.jsx` | 209 | command palette | default | `StockReport.jsx:43` |
| `terminal/paletteMath.js` | 65 | command/alert parsing, ranking | `parseCommand`, `parseAlert`, `rank`, `matchScore` | `Palette.jsx:15` |
| `terminal/shortcuts.js` | 46 | key to action | `SHORTCUTS`, `keyAction` | `StockReport.jsx:42` |
| `terminal/AlertsContext.jsx` | 147 | alerts provider, watcher | `AlertsProvider`, `useAlerts` | `StockReport.jsx:44`, `TopBar`, `Palette`, `AlertsPanel` |
| `terminal/AlertsPanel.jsx` | 131 | bell popover | default | `TopBar.jsx:19` |
| `terminal/alerts.js` | 22 | trigger arithmetic | `crossed`, `due`, `alertText`, `distancePct` | `AlertsContext.jsx:13`, `AlertsPanel.jsx:7` |
| `terminal/ResearchPanel.jsx` | 272 | AI-research bulb and panel | default `ResearchButton` | `TopBar.jsx:20` |
| `terminal/PageJumps.jsx` | 209 | sticky section-jump row | default, `SECTIONS`, `sectionName`, `readSections` | `StockReport.jsx:46`, `admin/Dashboard.jsx:28` |
| `terminal/useMedia.js` | 26 | media-query hook and three constants | `useMedia`, `PHONE`, `BOTTOM_NAV`, `SPLIT` | `StockReport.jsx:48`, `BottomNav.jsx:11`, `advisor/Advisor.jsx:21` |
| `terminal/ShubhLabh.jsx` | 67 | decorative Hindi blessing line | default, `Swastik` | `TopBar.jsx:11`, `admin/Shell.jsx:13` |
| `terminal/terminal.css`, `compact.css`, `pages.css`, `shubh.css`, `brandmark.css` | 1325, 1402, 183, 183, 16 | styles (not read line by line; see 7e) | – | `StockReport.jsx:49-51`, `TopBar.jsx:5`, `ShubhLabh.jsx:7` |
| `terminal/*.test.js` (8 files) | 97, 95, 18, 31, 44, 46, 50, 60 | jest | – | – |
| `chart/ProChart.jsx` | 696 | the chart component | default | `analyzer/StockView.jsx:24`, `chart/ChartPage.jsx:13` |
| `chart/ChartPage.jsx` | 160 | full-page chart `/vdesk/chart/:symbol` | default | `admin/AdminApp.jsx:41` (route `:259`) |
| `chart/studies.js` | 381 | bars, indicators, patterns, pivots, summary, tick folding | `S.*` (see 3.6) | `ProChart.jsx:25`, `TechSummary.jsx:7` |
| `chart/config.js` | 48 | chart types, 21 studies, tools, Fibonacci levels | `CHART_TYPES`, `STUDIES`, `TOOLS`, … | `ProChart.jsx:24` |
| `chart/TechSummary.jsx` | 82 | three-gauge summary | default | `ProChart.jsx:26` |
| `chart/chart.css`, `studies.test.js` | 585, 76 | style, jest | – | – |
| `watchlist/WatchlistPage.jsx` | 585 | Watchlist page | default | `StockReport.jsx:17` |
| `watchlist/IndexRow.jsx` | 169 | row of the Indices group | default, `INDEX_COLUMNS`, `indexFigures`, `fearWord` | `WatchlistPage.jsx:32` |
| `watchlist/GroupTabs.jsx` | 69 | group tabs | default | `WatchlistPage.jsx:25` |
| `watchlist/useDragSort.js` | 87 | pointer/keyboard reordering | `useDragSort`, `movedTo`, `nudged` | `WatchlistPage.jsx:26`, `GroupTabs.jsx:4` |
| `watchlist/view.js` | 12 | bullish/bearish/neutral word | `viewOf` | `WatchlistPage.jsx:31` |
| `watchlist/watchlist.css`, `WatchlistPage.test.js` | 591, 101 | style, jest | – | – |
| `review/PageAi.jsx` | 242 | shared AI-review panel and hook | default `PageAi`, `usePageReview` | 8 pages (see 3.8) |
| `review/Insights.jsx` | 425 | "at a glance" panels per page | `AdvisorInsights`, `ScreenerInsights`, `SetupInsights`, `PositionsInsights`, `CalendarInsights`, `StockInsights` | Advisor, MarketBoard, TradeSetup, Account, CalendarView, DeskReview |
| `review/charts.jsx` | 111 | `Donut`, `Bars`, `Histogram` | same | `Insights.jsx`; also `home/AccountPanels.jsx:8`, `home/Analytics.jsx:6`, `expenses/insights.jsx:6`, `daypicks/DayPicks.jsx:11` |
| `review/DeskReview.jsx` | 52 | AI analyst on the Desk | default | `analyzer/StockView.jsx:31` |
| `review/review.css`, `PageAi.test.js` | 569, 90 | style, jest | – | – |
| `indices/Indices.jsx` | 1197 | Indices workspace | default | `StockReport.jsx:22` |
| `indices/IndexCharts.jsx` | 463 | SVG charts (fan, bars, seasonal path) | `Fan`, `MonthBars`, `SeasonalPath`, `YearBars`, `PairBars`, `useWidth`, formatters | `Indices.jsx:12` |
| `indices/indices.css`, `Indices.test.js`, `indices.fixture.json` | 668, 122, one 19.5 KB line | style, jest, fixture | – | fixture: `Indices.test.js:4` only |
| `engine/AiEngine.jsx` | 680 | AI Engine page (6 tabs) | default | `StockReport.jsx:24` |
| `engine/KnowledgeBase.jsx` | 125 | readable, searchable knowledge base | `KnowledgeBase` | `AiEngine.jsx:26`, `trade/SetupLab.jsx:12` |
| `engine/KnowledgeChecks.jsx` | 71 | "what the knowledge base says" card | `KnowledgeChecks`, `groupChecks` | `advisor/EdgeCard.jsx:16`, `analyzer/AiPanel.jsx:15`, `analyzer/Behaviour.jsx:11`, `trade/LiveScanner.jsx:17`, `trade/TopPicks.jsx:16` |
| `engine/engine.css`, `knowledge.css` | 511, 218 | styles | – | – |
| `learning/Vinaypedia.jsx` | 653 | Vinaypedia workspace | default, `matches`, `KIND_LABEL` | `StockReport.jsx:26` |
| `learning/vinaypedia.css`, `Vinaypedia.test.js` | 759, 156 | style, jest | – | – |
| `docs/Document.jsx` | 417 | manual viewer `DocView` and `Document` | default, `DocView`, `blockText`, `matches` | `StockReport.jsx:23`; `engine/AiEngine.jsx:18` |
| `docs/chapters.js` | 35 | orders the chapters into 7 parts | `PARTS`, `CHAPTERS` | `Document.jsx:10` |
| `docs/docx.js` | 235 | in-browser .docx (ZIP, "stored", CRC-32) | `downloadDocx`, `docxBytes`, `zip`, `crc32` | `Document.jsx:11`, `AiEngine.jsx:19` |
| `docs/content/*.js` (8 files) | 393, 178, 425, 410, 243, 674, 273, 816 | the manual's text as data | `AI`, `ENGINE`, `LIVE`, `MARKET_DATA`, `MARKET_VIEWS`, `PLATFORM`, `START`, `TRADING` | `chapters.js:6-12`; `AiEngine.jsx:20-21` (AI, ENGINE) |
| `docs/document.css`, `Document.test.js` | 574, 158 | style, jest | – | – |
| `calendar-print/PrintCalendar.jsx` | 392 | Print tab | default | `CalendarView.jsx:15` |
| `calendar-print/Pages.jsx` | 372 | A4 month and year pages | `MonthPage`, `YearPage`, `MiniMonth`, `KINDS`, … | `PrintCalendar.jsx:13` |
| `calendar-print/quotes.js` | 18 | 12 monthly quotes and a year quote | `QUOTES`, `YEAR_QUOTE`, `quoteFor` | `Pages.jsx:11` |
| `calendar-print/print-calendar.css`, `PrintCalendar.test.js` | 1203, 77 | style, jest | – | – |

Reading coverage: every script file above was read in full except the second half of `indices/IndexCharts.jsx` (SVG drawing code after line 140: I read the exported signatures and the first 140 lines only) and the eight `docs/content/*.js` prose files, of which I read the `chart` chapter and the start of the `engine` chapters and the chapter lists of the rest. CSS files and tests were not read line by line; I listed the test names and checked class names only where they mattered.

## 3. How each feature works today

### 3.1 The terminal shell — `StockReport.jsx`

- **What it is.** `StockReport` (`StockReport.jsx:371-382`) wraps the whole terminal in two providers, `TradeProvider` (trade state: Zerodha connection, trading switch, pulse of P&L, goal) and `AlertsProvider` (price alerts), and renders `Terminal`. An old link `?view=loans` is redirected to `adminPath("/loans")` (`:374`).
- **Which workspace shows.** The URL query string `?view=<id>` selects the workspace; with no `view` (or an id the user may not open) the Desk (`analyzer`) shows (`:176-177`). `go(id)` rewrites the query with `replace: true` and scrolls to the top (`:189-198`); choosing `analyzer` deletes the parameter. `?s=<SYMBOL>` carries the open stock. `openStock(symbol)` (used by Screener, Research, Debrief, Advisor, Now, Setup, Positions) drops `view` and sets `s`, so the stock opens on the Desk (`:200-205`).
- **The 17 `view` ids** (`:53-73`), the component behind each (`:320-358`), and who may open them:

| id | label | component (import) | who may open |
|---|---|---|---|
| `watchlist` | Watchlist | `watchlist/WatchlistPage` | everyone signed in |
| `analyzer` | Desk | `analyzer/Analyzer` (default; rendered outside `.tm-page`, `:320-321`) | everyone |
| `account` | Positions | `trade/Account` | `superOnly` but `traderOk`: superadmin, or a person with their own Zerodha account (`user.trader`) |
| `screener` | Screener | `analyzer/Screener` | everyone |
| `setup` | Trade setup | `setup/TradeSetup` | everyone |
| `advisor` | Advisor | `advisor/Advisor` | everyone |
| `research` | Research | `trade/Research` | everyone |
| `indices` | Indices | `indices/Indices` | everyone |
| `analysis` | Trade Analysis | `analysis/TradeAnalysis` | superadmin only |
| `journal` | Journal | `trade/Journal` | superadmin only |
| `calendar` | Calendar | `CalendarView` (the fall-through `else`, `:356-357`) | everyone |
| `paper` | Paper | `paper/Paper` | everyone |
| `debrief` | Debrief | `analyzer/Debrief` | everyone |
| `now` | Now | `now/NowView` | everyone |
| `learning` | Vinaypedia (`offNav`) | `learning/Vinaypedia` | everyone |
| `engine` | AI Engine (`offNav`) | `engine/AiEngine` | everyone (screen shows more to superadmin) |
| `document` | Document (`offNav`) | `docs/Document` | everyone |

  "Everyone" means anyone who passed the private area's sign-in; the role test is only `superOnly || isSuper || (traderOk && isTrader)` (`:172`). The server must enforce the real role on each API (inferred; not this file's job). `offNav` workspaces are valid `view` values but are not in the top bar, the bottom bar or keys 1-9; they are opened from `/vdesk` tiles (`:174`).
- **User arrangement.** After the role filter, `arrangeViews(allowedViews, prefs)` (`../prefs`) applies the person's saved order and hidden workspaces (`:173`). A view hidden by the person is not in `views`, so `?view=<hidden>` falls back to the Desk (`:177`). Hidden workspaces are therefore not mounted at all.
- **Lazy or all at once?** All workspaces are imported statically at the top of the file (`:17-33`), so they are in one JavaScript bundle (no `React.lazy`, no `import()`: grep for `lazy(` in `StockReport.jsx` finds none). But only the **current** workspace is mounted: the render is a single if/else chain on `view` (`:320-358`). Switching workspace unmounts the previous one, so its state and its pollers stop (`ErrorBoundary key={view}`, `:319`, forces a fresh boundary per view). The only things that stay mounted across views are `TopBar`, `GoalBanner`, `CollectGuard`, `Dock` (Desk only), `BottomNav`, the providers, and the alerts poller.
- **Failure isolation.** `ErrorBoundary` (from `analyzer/ErrorBoundary`) wraps the workspace so a crash blanks only that workspace (`:318-319`).
- **Page jumps.** `PAGE_JUMPS` (`:76-95`) gives `PageJumps` (see 3.3) name overrides for research, advisor, screener and analysis. Other workspaces get no row (`:324`).
- **Dock** (`:134-162`, `:363`). A section along the bottom of the Desk that shows P&L, number of open positions and the Trading ON/OFF word, expanding to `<Account compact />`. It exists only when `view === "analyzer"`, trade state exists and the bottom navigation is not active (`showDock`, `:187`). Open/closed is remembered in `localStorage` key `vpt.terminal.dock` (`:96-105`, `:206-214`); until the person chooses, the dock opens by itself only while `trade.pulse.open > 0` (`:184`). P&L comes from `useLiveBook()` / `pulseOf(book)` (moves with streamed ticks), falling back to `trade.pulse` (`:136-138`).
- **Keyboard** (`:216-250`, `terminal/shortcuts.js`): see 3.3.
- **Click folding** (`:281-292`): one delegated click handler on the whole terminal toggles class `is-open` on card description paragraphs (selector list at `:284`) so notes are one line until tapped; on bottom-nav screens it also folds `.vd-block > h4` and `.ob__top` parents.
- **Goal banner and collect guard** (`:297-316`): if `trade.goal` exists, a `GoalBanner` and a `CollectGuard` show on every workspace; the guard can jump to Positions or (if the Journal is allowed) set `localStorage["vpt.journal.part"]="green"` and open the Journal.
- **Responsive switch.** `useMedia(BOTTOM_NAV)` where `BOTTOM_NAV = "(max-width: 1100px)"` (`terminal/useMedia.js:9`) swaps the top-bar tabs for `BottomNav` and removes the dock. `PHONE = "(max-width: 760px)"`, `SPLIT = "(min-width: 1600px)"` (`useMedia.js:7,11`); `PHONE` and `SPLIT` are used only by `advisor/Advisor.jsx:21,698,702`.

### 3.2 The top bar — `terminal/TopBar.jsx`

Left to right: brand mark linking to `adminPath()` (`:162-164`); workspace tabs, with the number key hint `1..n` (the shortcut is only honoured for the first 9, `:168`); a "Search or command" button opening the palette (`:175-181`); `ShubhLabh` decoration (`:184`); then the status cluster (`:187-264`). What each pill reads:

| pill | reads | source / interval |
|---|---|---|
| `LiveBadge` | live-stream state | `../../LiveBadge` (outside my scope) |
| NSE clock pill (`tm-pill--clock`) | `useClock()`: `open` 09:15 to before 15:30 Mon-Fri, `pre-open` 09:00 to before 09:15, else `closed`; holiday and special-session overrides | exchange time from `exchangeNow()` plus a fixed `+5.5 h` (`:28,48-65`); redraws on the exact second edge (`:79`); asks `GET /api/admin/market/next-session` once per IST day and at most once per minute (`:36-46`), and again at once on live topic `holidays` (`:86`) |
| Kite pill | `useKite()` → `GET /api/admin/market/status` (`mode`, `kite.user`, `kite.expiresAt`) | every 60 s while visible, also on topics `market`, `trading`, `health` and whenever stream state or `trade.connected` changes (`:101-120`). `connected` means `mode === "kite"`; `mode === "demo"` shows a warning "Demo data" |
| "Risk locked" | `trade.status.riskLock.reason` | trade context; shown only when set (`:220-225`) |
| Trading ON/OFF | `trade.enabled` | trade context; click opens Positions (`:226-232`) |
| P&L | `pulseOf(useLiveBook())` else `trade.pulse` (`pnl`, `open`, `live`) | live ticks via liveBook (`:156-158,233-239`) |
| goal pill | `GoalPill goal={trade.goal}` | `trade/DailyGoal` |
| `#cg-slot` | empty slot where `CollectGuard` portals its alert button (`:241-242`) | |
| bell | `useAlerts().waiting.length`, opens `AlertsPanel` | see 3.4 |
| research bulb | `ResearchButton symbol` | see 3.5 |
| `TempleButton`, theme toggle (☀/☾), `?` shortcuts, `UserMenu` (account menu plus Dashboard link and "Hover help" toggle) | `temple/Temple`, `useDeskTheme`, `AccountMenu`, `TipLayer` | |

Market-state logic detail: `istNow()` computes minutes of the IST day from `exchangeNow() + 19,800,000 ms` (`:48-51`). The base test is weekday and clock only (`:53-54`); if the server's calendar entry for today says `trading:false` the state is `closed` with the holiday name (`:58`); if it says `trading:true` with a `special` note (a special weekend session) the same 09:00/09:15/15:30 edges are used on any day (`:59-63`). The clock does not know the closing session (15:30 to 16:00 in the 2026-08-03 table in `server/market/session.js`, per the project notes; not checked here) nor the 09:08 pre-open auction end; the "pre-open" word covers 09:00-09:15 as one block. `calToday` is a module-level cache shared by every clock instance (`:33-35`).

### 3.3 Palette, shortcuts, PageJumps, bottom bar

- **Shortcuts** (`terminal/shortcuts.js:4-14`, resolver `:22-46`): `Ctrl/Cmd+K` palette (works even inside a text field, but not over another modal: `:26`); `/` focus the Desk search box (`#desk-q`, after a 50 ms delay and a jump to the Desk, `StockReport.jsx:231-236`); `B` / `S` open the order ticket for the open stock (`?s=`), or an empty ticket when not on the Desk; `D` dock; `T` theme; `1-9` workspace by position in the visible row (`navViews[n-1]`); `?` help; `Esc` closes. Keys are ignored while typing in INPUT/TEXTAREA/SELECT/contenteditable (`:30-33`) and while any `aria-modal="true"` dialog is open (`:35`). The help text of shortcut `1-9` (`:11`) lists a fixed order "Desk, Research, Advisor, Screener, Positions, Indices, Trade Analysis, Calendar, Journal", which no longer matches the real order (Watchlist is first, Desk second): see 7d.
- **Order tickets from keys.** `B`/`S` only call `trade.openTicket(...)`; if `!trade.enabled || !trade.connected` they show a notice instead (`StockReport.jsx:237-246`). Nothing is sent without the ticket's own confirm.
- **Palette** (`terminal/Palette.jsx`). One input. Typed text is first tested against `parseCommand` (regex `CMD`, `paletteMath.js:4`: `buy|sell|b|s <symbol> [qty] [@|at price]`) and `parseAlert` (regex `ALERT`, `:5`: `alert|al <symbol> [above|below|over|under|>|<] <price>`). A trade command produces one "Trade" row that calls `trade.openTicket` (disabled with a reason when trading is off, Zerodha is not connected, or the person has no trade context, `Palette.jsx:60-68`). An alert command produces an "Alert" row calling `alerts.add(al)` (`:70-79`). Otherwise the text is ranked against workspaces (label, tip as keywords, key number), actions and the cached watchlist (`peek("/api/admin/market/status", 60 min)` → `status.watchlist`, `:26-29`), using `rank(items, q, 10)`; scoring `matchScore` is exact 100, prefix 80, word-prefix 60, substring 40, in-order letters 10, keyword hits count half and only if ≥ 40 (`paletteMath.js:36-65`). Terms of 2 or more characters also call `GET /api/admin/market/search?q=` after a 160 ms debounce (`:40-55`); results not already shown are appended under group "NSE". The list is cut to 18 rows (`:90`). Actions from the shell: Price alerts, theme, shortcuts, dock toggle, and "Turn trading OFF" (when on) or "Open the trading switch" (when off): the palette can turn trading OFF in one step (`trade.setSwitch(false)`, `StockReport.jsx:273`) but never ON.
- **PageJumps** (`terminal/PageJumps.jsx`). A sticky chip row built by reading the page's DOM: `querySelectorAll("section.an-card, details.an-card, section.ta-card, details.rs-ai, [data-jump]")` (`:11`), ignoring cards inside cards, untitled cards, duplicates and cards not on screen (`readSections`, `:27-45`). Name = `data-jump`, else regex override, else the title text before the first " · ", " — ", ":" or "(", cut to 24 characters (`:12-21`). Rebuilt 200 ms after any DOM mutation under the page (including `hidden` attribute changes) and on resize (`:138-171`); scroll spy every 120 ms (`:152-158`). The row hides when fewer than `min = 3` sections exist (`:94,173`). It writes its own height to CSS variable `--pj-h` on `.tm`. Jumping scrolls instantly (`behavior:"instant"`, `:77`), opens a `<details>` and clicks closed "Fold" bars on `/vdesk` home (`:179-198`). Used by the shell for 4 workspaces (`StockReport.jsx:324`) and by `admin/Dashboard.jsx:28` (the `/vdesk` home; the header comment also names the Desk's verdict rail, which I did not find importing it).
- **BottomNav** (`terminal/BottomNav.jsx`). Below 1100 px: a bar along the bottom showing all workspaces when width ≥ 700 px, else the first four plus "More" (`:153-157`). "More" opens a sheet with the remaining workspaces, NSE clock, Zerodha state, trading switch state, risk lock, and buttons for alerts, theme and Dashboard (`:70-151`). It re-uses `useClock` and `useKite` from `TopBar`, so each mounted instance sets up its own timers (the sheet only mounts when opened).

### 3.4 Price alerts — `AlertsContext.jsx`, `AlertsPanel.jsx`, `alerts.js`

- **Storage.** Alerts live on the server (`GET/POST /api/admin/market/alerts`, `DELETE /api/admin/market/alerts/:id`, `POST .../alerts/:id/fired`). The context loads them on mount, every 15 s while visible and on topic `alerts` (`AlertsContext.jsx:47-52`), and immediately on the hub event `alert` (`:54-57`).
- **Watching.** Symbols of waiting alerts are subscribed with `useLiveTicks(symbols, symbols.length > 0)` (`:61-64`). When the stream state is `live`, `check()` runs on every update of `live.slow` (the once-a-second snapshot, `:99-103`). When there is no stream, a poll of `GET /api/admin/market/quotes?symbols=...` runs immediately and then every 15 000 ms, skipped while the tab is hidden (`:105-121`).
- **Trigger rule** (`alerts.js:6-9`): `above` fires when `last >= price`; otherwise (below) when `last <= price`. Both must be finite numbers; an already-fired alert never fires.
- **Firing.** A due alert is first reported with `POST .../fired {price}`; only if the server answers `first: true` does this tab beep, show a browser notification and a 15-second soft toast (`:78-97`). `firing` (a ref set) prevents double reports; on a failed POST the id is removed so it is retried on the next price (`:93`). Alerts fired by the server while the page was closed (`server/alert-watch.js`, named in the comment) are announced once if fired within the last 5 minutes (`:38`).
- **Panel** (`AlertsPanel.jsx`): form (symbol up to 25 characters, side "reaches"/"rises to"/"falls to", price step 0.05, note up to 120 characters); with side "reaches" the server picks the side from the current price (tooltip `:57`). Shows distance as `Math.round(|price-last|/price*1000)/10` percent (`alerts.js:19-22`), the last 8 fired alerts, and a notification-permission button. An alert never places an order (`AlertsContext.jsx:7`).
- **Limit.** "Checked while this terminal is open in a tab" (`AlertsPanel.jsx:121`) but the server also checks (alert-watch); I did not read the server side.

### 3.5 The research panel — `terminal/ResearchPanel.jsx`

A bulb button in the top bar plus a popover with three tabs: the open stock, All stocks, and Learned.
- **Findings tabs** read `GET /api/admin/ai/shared[?symbol=]` every 20 s while visible and on topics `research`, `horizon` (`:168-182`). They show findings other features already paid for (the comment names AI Live, AI Research, AI decision, position coach, Live board exit advisor, TradeAI; kept once in `server/ai/shared.js`). Nothing here asks a model. Empty text says "in the last 12 hours" (`:208`; the 12-hour window is a server rule I did not verify).
- **Button badge** counts findings with `fresh === true` for the open symbol (or all), refreshed every 60 s and on topic `research`, and each time the panel opens or closes (`:239-251`).
- **Learned tab** reads `GET /api/admin/learn[?symbol=]`: a table of how often each kind of level held when tested (counts, percent, and the stock's own numbers) — server-side arithmetic after each close, no AI. The superadmin gets a "Study now" button (`POST /api/admin/learn/run`), whose message says today is studied after 3:40 PM (`:64-76,139`).
- A link opens `adminPath("tradeai")` in a new tab (`:226`).

### 3.6 The full chart — `chart/`

**Entry points.** `ProChart` is embedded in the Desk's `StockView` (importer outside my scope) and used as the whole page in `ChartPage` (route `/vdesk/chart/:symbol`, link built with `adminPath("/chart/...")` in `ProChart.jsx:454`; the route declaration is in `AdminApp.jsx`, not read by me). `ChartPage` shows symbol, live price (tick or last quote), a stock search (250 ms debounce, 8 results), a state tag (Live / Zerodha / Demo / Offline), a theme toggle, and reads `GET /api/admin/market/quotes?symbols=SYM` every 30 s (`ChartPage.jsx:119-132`) and `GET /api/admin/market/status` once.

**Data.** `GET /api/admin/market/candles/<SYMBOL>?interval=<kite interval>` (`ProChart.jsx:120`). Intervals (`studies.js:11-22`): 1m, 3m, 5m, 10m, 15m, 30m, 1H, 1D map to the same Kite interval; **1W and 1M are built in the browser from daily bars** (`aggregate`, `studies.js:42-61`: week key = Monday of the week; month key = first of month; open = first bar's open, high = max, low = min, close = last, volume = sum). Without a live Zerodha connection, intraday intervals are disabled (`:479,486`). Intraday charts re-read history every 60 s while visible and on topic `market` (`:132-135`). Daily "YYYY-MM-DD" candles become 00:00 UTC; intraday candles are converted to **IST wall-clock written as if it were UTC** (`+19,800 s`, `studies.js:9,29-38`), so the axis shows 09:15 for the 09:15 IST bar in any browser time zone.

**Live bar.** `useTick(symbol)` gives the latest tick; `applyTick` (`studies.js:369-381`) updates the last bar's close/high/low, or opens a new bar when the tick's slot (`floor((tickMs/1000 + 19800)/interval)*interval`) is later than the last bar. For daily and longer intervals only the last bar is updated. Volume of a bar opened by a tick starts at 0 and the last bar's volume is never updated from ticks (`:378-380`), so live volume and OBV on the last bar lag until the next 60-second reload.

**Chart types** (`config.js:4-12`): candles, hollow candles, Heikin-Ashi, OHLC bars, line, area, baseline (base = first close). Heikin-Ashi: `close=(O+H+L+C)/4`, `open = (prevHAopen+prevHAclose)/2` (first bar `(O+C)/2`), `high=max(H,open,close)`, `low=min(L,open,close)` (`studies.js:63-71`).

**Indicators computed in the browser** (all in `chart/studies.js`; `ProChart.fill` calls them, `:262-350`). 21 entries in `STUDIES` (Volume plus 20 indicators; the header comment of `ProChart.jsx:3` says "twenty", the manual says "twenty-one"), `config.js:15-37`:

| study | formula as coded | lookbacks |
|---|---|---|
| Volume | histogram of bar volume, green if close ≥ open | – |
| SMA | rolling mean via running sum (`sma`, `:75-84`) | 20, 50, 200 |
| EMA | k = 2/(n+1); seeded with the SMA of the first n values (needs n non-null values), then `v*k + prev*(1-k)` (`:85-107`) | 9, 20, 50, 200 |
| WMA | weights n..1, divided by n(n+1)/2 (`:108-117`) | 20 |
| Bollinger | SMA20 ± 2 × population standard deviation (divide by n) (`:132-144`) | 20, 2 |
| VWAP | typical price `(H+L+C)/3` × volume cumulated; resets each IST calendar day on intraday charts, runs over the whole series on daily; if volume is 0 it shows the typical price (`:210-226`) | session |
| Supertrend | Wilder ATR(10); basic bands `(H+L)/2 ± 3×ATR`; final bands ratchet; flips direction when close crosses the opposite band (`:227-248`) | 10, 3 |
| RSI | Wilder smoothing of gains and losses, first average = simple mean of the first n changes; `100` when average loss is 0 (`:119-158`) | 14 |
| MACD | EMA12 − EMA26, signal EMA9 of the line, histogram = line − signal (`:159-166`) | 12, 26, 9 |
| Stochastic | %K = (close − lowestLow)/(highestHigh − lowestLow)×100 over n (50 if flat); %D = SMA3 of %K (with nulls treated as 0 then masked, `:171-185`) | 14, 3 |
| CCI | (TP − SMA(TP))/(0.015 × mean absolute deviation) (`:256-266`) | 20 |
| Williams %R | (HH − close)/(HH − LL) × −100 (`:267-278`) | 14 |
| ROC | (x − x[n])/x[n] × 100 (`:279`) | 12 |
| ADX/DMI | +DM/−DM, Wilder-smoothed TR/DM, DI, DX, then Wilder smoothing of DX (`:186-208`) | 14 |
| ATR | Wilder smoothing of true range (`:167-170`) | 14 |
| OBV | cumulative ±volume by close vs previous close (`:249-255`) | – |

Also: candlestick patterns (`patterns`, `:291-311`: bullish/bearish engulfing, morning/evening star using "body of middle < 0.3 × body of first", hammer, shooting star, doji = body/range < 0.08; only the first matching rule per bar; doji markers are not drawn and only the last 40 markers are, `ProChart.jsx:317-324`), classic floor pivots P, R1-R3, S1-S3 from the previous session (`pivots`, `:282-286`; on intraday charts the previous *calendar day present in the loaded bars* — a half-day or a holiday gap is not special-cased), drawings (horizontal line, trend line, Fibonacci levels 0, 0.236, 0.382, 0.5, 0.618, 0.786, 1 (`config.js:48`), measure) kept in `localStorage` per stock (`vpt.chart.draw.<SYMBOL>`), and chart preferences in `vpt.chart.prefs`. Default studies: Volume, EMA 20, EMA 50 (`config.js:39`). Defaults to interval `day`.

**Technical summary** (`TechSummary.jsx`, `technicalSummary`, `studies.js:319-360`): needs ≥ 30 bars. Votes: for each of SMA/EMA 5, 10, 20, 50, 100, 200 (skipping lengths longer than the series) buy if last > MA, sell if last < MA; oscillators RSI(14) (buy if 55 < RSI < 70; sell if 30 < RSI < 45), Stochastic %K (buy if < 20, sell if > 80), MACD histogram sign, ADX (only if ADX ≥ 20, buy if +DI > −DI), CCI (>100 buy, <−100 sell), Williams %R (< −80 buy, > −20 sell), ROC sign. Score = (buys − sells)/count; label Strong buy ≥ 0.5, Buy ≥ 0.15, Strong sell ≤ −0.5, Sell ≤ −0.15, else Neutral (`:351-357`). Three gauges (MAs, overall, oscillators) and a details table. Note the Stochastic and Williams %R votes are contrarian (oversold = buy) while RSI is trend-following in its 55-70 band: the mix is the coder's choice.

**Does the server compute the same indicators?** Yes in part: the Desk analysis (`server/market/analyze.js`, per the comment in `review/DeskReview.jsx:1-12` and `review/Insights.jsx:345`) returns `a.indicators.rsi14`, `adx`, `stochK` and a score. The browser chart does not use those; it recomputes from candles. Duplicated formulas: see 7b. I did not read the server file.

**Library.** `lightweight-charts` (TradingView, Apache-2.0) with the required attribution line (`ProChart.jsx:685-692`).

### 3.7 The Watchlist page — `watchlist/`

- **What it shows.** One table row per stock (a card on a phone), 13 columns (`WatchlistPage.jsx:52-66`): stock, LTP, change, open, day high/low, last close, 52W high/low with distance, circuit limits with distance, volume with × 20-day average, delivery (% and quantity), open interest with build-up, RSI, and "DrishtiAI" view. Each row has a "Desk" link opening `/vdesk/stock-report?s=SYM` in a new tab and a remove button for own groups.
- **Groups.** `GET /api/admin/market/watchgroups` returns the tab list (`id`, `name`, `kind`: `own`, `indices`, `movers`, index ids; `count`, `active`, `index`), refreshed every 60 s and on topic `market` (`:281-284`). Only shown when the Kite mode is `kite` (`list = kite && groups ? groups : []`, `:287`): with Zerodha disconnected the page has no groups. Selected group id is remembered in `localStorage["vpt.wl.group"]` (`:38-44,325`). Group ids: `list:<id>` for the person's own lists (`group.id.slice(5)` strips `list:`, `:354`). `GroupTabs.jsx` draws the tabs: drag or Alt+arrow to reorder (saved with `PUT watchgroups {tabs}`), "Move tabs" toggle for touch, "+ New group" (disabled when own count ≥ `max`), name up to 30 characters. Own-group actions: "Use across the desk" (makes it the list the Desk, Advisor, Research etc. follow, `action:"open"`), Rename, Delete (confirmation dialog, only if more than one own list). Calls: `POST /api/admin/market/lists {action: add|rename|delete|open}`, `PUT /watchgroups/list {id, symbols}` for an own group's order/members, `PUT /watchgroups {group, order}` for index groups.
- **Rows.** `GET /api/admin/market/watchboard?group=<id>&show=<comma list>` → `{rows, group, failed}`. Polled every 5 s when the market flag `status.marketHours` is true (10 s if the group has more than 120 rows), every 60 s otherwise, and on topic `market` (`:304-307`); rows with `pending` daily figures cause a re-fetch after 3 s (`:309-314`). `status` is refetched on every board load (`:293-295`), so `/status` is called as often as the board. Long groups show 50 rows per page (`PAGE = 50`, `:37`); the server is told which symbols are on the page through `show` so it computes their daily figures (`:389-392`).
- **Live prices.** `useLiveTicks` subscribes to the index row, the visible page (first 50) and `NIFTY 50`, capped at 70 symbols (`:366-369`). Every row also reads its own tick (`useTick`) and overlays it on the polled quote (`figuresOf`, `:73-116`).
- **Figures** (all in `figuresOf`): change = last − prevClose, percent over prevClose; 52-week high = max(daily high52, today's high), low52 = min with today's low; distance from high `(last − high52)/high52×100`, from low `(last − low52)/low52×100`; circuit distance `(upper − last)/last×100` and `(last − lower)/last×100`, "near" if under 2 %; relative volume = volume/20-day average volume (`d.avgVolume`); day range = `(high − low)/low×100`. RSI cell is "hot" at ≥ 70, "cold" at ≤ 30.
- **DrishtiAI view** (`view.js:6-12`): from the daily technical score `d.score` (−100..+100; `radarScore` from `analyzer/radar.js` is today's trading against NIFTY): `bullish` if score ≥ 20 and today's score > −50; `bearish` if score ≤ −20 and today's score < 50; else `neutral`; null when there is no score. Filter chips (All/Bullish/Bearish/Neutral) count rows on the current page only (`:437-441`).
- **Sorting** is client-side on the once-a-second snapshot; names and circuit distance sort ascending first, all else descending (`:69,447`). Dragging is allowed only with no sort, no search, filter "all", not a movers group (`canDrag`, `:396`). Drag logic (`useDragSort.js`): pointer events, 6 px threshold, page autoscroll within 90 px of the top or 60 px of the bottom, arrow keys.
- **Indices group** (`IndexRow.jsx`): own columns (LTP, change, open/last close, day range with a meter, 52-week range, 1-week/1-month/1-year return, 50/200-day averages with distance, RSI, view). India VIX shows a word: `< 13 Calm`, `< 18 Normal`, else `Nervous` (`:48`). USDINR is shown to 4 decimals. The "Desk" link appears only when `row.desk`.
- **Movers groups** ("Top Gainers", "Top Losers", the server ranks them from NIFTY 100, per the empty text `:530`) cannot be dragged.
- **Failure and empty states.** If the board request fails an `Alert` shows the error, "This group could not be read"; with Zerodha not connected the text says to connect it on the Desk; rows the server could not read are listed under the table (`:580`).

### 3.8 The shared page-review AI panel — `review/PageAi.jsx`

- **Hook** `usePageReview(page, {index, symbols, endpoint})` (`:42-66`): reads `GET /api/admin/review/<page>?index=&symbols=` (up to 600 symbols) — or the custom `endpoint` — every 120 s while visible and on topics `research`, `market`; while the server reports `ai.running` it also polls every 8 s. A falsy `page` reads nothing.
- **Component** `PageAi` (`:69-242`): header with a pill naming who wrote the review ("company · model · free/paid · by itself · time"); a bar with a Company select and a Model select built from `data.ai.choices.companies` (free NVIDIA models first; "paid" marked), and a button: "Review again (free)" for a free company or "Review with this model (paid)". The button calls `POST /api/admin/review/<page>/ai {index, provider, model}`. **That click is the only way to spend paid credit**; the free NVIDIA review "starts by itself once per page, index and session phase" on the server (`server/page-review.js`, per the file's own header; not read by me). Body: summary, "Worth attention" and "Leave alone today" lists (symbol + why), "Your mistakes that repeat" (symbol, habit, times, fix), numbered "Rules for today", "Before any entry" checklist, then (owner only) "Your record on these stocks" (trades, wins, net rupees, top habit with counts, "repeating" when seen more than once). `compact` folds rules and checks behind one `<details>`. Texts are replaceable via `labels` (Expenses passes its own).
- **How many pages use it.** `grep PageAi` over `src/` finds **8 mount points**: Advisor (`advisor/Advisor.jsx:818`, page `advisor`), Screener (`analyzer/MarketBoard.jsx:340`, `screener`, one review per index), Trade setup (`setup/TradeSetup.jsx:358`, `setup`), Positions (`trade/Account.jsx:625`, `positions`; no read when Zerodha not connected or in the dock), Calendar (`CalendarView.jsx:58`, `calendar`), Day picks (`daypicks/DayPicks.jsx:588`, `daypicks`), `/vdesk` home (`home/FirstSight.jsx:35`, `home`), and Expenses (`expenses/Expenses.jsx:557`, `expenses`, own endpoint). `DeskReview` (the Desk) uses a different path: `GET /api/admin/research/stock/<SYMBOL>` every 120 s (topic `research`, plus 8 s while running) and re-uses `Analyst` from `trade/StockResearch`.
- **Charts** (`review/charts.jsx`, `Insights.jsx`): `Donut`, `Bars`, `Histogram` in plain SVG/CSS, and per-page "at a glance" panels (`AdvisorInsights`, `ScreenerInsights`, `SetupInsights`, `PositionsInsights`, `CalendarInsights`, `StockInsights`) computed from data the page already holds, so they make no extra requests. Also imported by `home/`, `expenses/` and `daypicks/` (grep above).

### 3.9 The Indices workspace — `indices/Indices.jsx`

- **What it is.** NIFTY 50 and SENSEX year by year and month by month, with seasonality, patterns, a projection for this month and this year from "the desk" and from an AI model, and a backtest. The browser only displays; every table, statistic, projection and score arrives from `server/market/indices.js` and `server/index-history.js` (named in the header, `Indices.jsx:1-5`; I did not read them).
- **Calls.** `GET /api/admin/indices?index=NIFTY|SENSEX` (any admin; `app.js:1558`, 120 calls per minute limit), `GET /api/admin/indices/compare` (`:1569`), `POST /api/admin/indices/refresh {index}` (any admin, 20 per 10 min, `:1570`), `POST /api/admin/indices/ai {index, horizon}` (superadmin only, `:1571`, 12 per 10 min) and `PUT /api/admin/indices/settings {aiAuto}` (superadmin, `:1572`). Each tab is loaded once when first opened (`Indices.jsx:1072-1074`); **there is no timer**. It re-reads the open tab on live topic `indices` (`:1076`) and on the Refresh button ("read the latest daily candles from Zerodha now").
- **Tabs.** `NIFTY 50`, `SENSEX`, `Side by side` (remembered in `localStorage` key `vpt.ix.tab`), a unit switch `%` or `Points` (`vpt.ix.unit`), the backtest period `Months`/`Years` (`vpt.ix.bt`), and three sections per index (Now & projections, History, Patterns) chosen through `usePageTab("indices")` of `ux/PageKit` (key not read). All sections stay mounted behind their tabs (`PagePart`).
- **What each part shows.** Seven first-sight tiles (last close, month and year to date, distance from all-time high, how this calendar month has done in history, the desk's month-end level, the AI's); two projection cards ("This month", "This year") each with a "fan" chart, the expected close, 68 % and 90 % ranges, sessions left, "chance it ends up", reasons, and the AI's own projection beside it with the desk's check of it; the backtest (the desk's walk-forward score, and the live ledger where the desk and the AI are scored side by side: share of leans right against the base rate of "it rises", share inside the stated 68 % range, average error against "no change", skill); a heat-map table of every year against every month (green or red shade `10 + 38 × min(1, |x|/cap)` percent mixed into the surface, cap 8 for months, 30 for years, `Indices.jsx:47-51`); the average month and the average year against this year; per-month statistics; per-year table; patterns (day of week, turn of the month = last 3 plus first 3 sessions, what followed a big up or down month, streaks, falls of 10 % or more from the high, general-election years); and the side-by-side view (correlation of monthly moves, same-direction share, who did better, the largest gaps).
- **The fan** (`IndexCharts.jsx:52-88`). Drawn in the browser from the server's `live` object: with `base` (the level now), `mid` (expected close) and `sigmaPct`, for each of 28 steps `f = i/28` it plots `base × exp(c·f + z·s·√f)` where `c = ln(mid/base)`, `s = sigmaPct/100` and `z = ±1` for the 68 % band and `±1.645` for the 90 % band. So the drawn bands are a log-normal fan and agree with the numbers shown only if the server's `low68/high68/low90/high90` use the same rule (inferred; not checked).
- **AI use.** "Ask the AI for its projection" (superadmin only in the UI, `:168-172`) is one paid request; the checkbox "Ask the AI by itself: the month in its first week, the year in January" (`:230-234`) sets `aiAuto` on the server. The desk refuses an AI answer that fails its volatility check and the page says so (`:167`, `:1083`).
- **Demo and stale data.** A banner says when the series is synthetic ("demo data") and that demo projections are not recorded; `v.stale` shows the server's reason.

### 3.10 Calendar workspace — `CalendarView.jsx` and parts

- **Tabs** (`CalendarView.jsx:17-24`): Everything, Print calendar, Clocks and converter, Expiries, Holidays. The sticky bar shows the next trading day (`useNextSession` from `../NextSession`, outside my scope), NSE time with seconds (`useExchangeNow(1000)`: redraws every second), the opening time, the next holiday, and whether the holiday list is "NSE ✓" (`verify.status === "match"`), "NSE (differs)" or "built-in".
- **Everything tab** holds `CalendarInsights` and a `PageAi` panel for page `calendar` (see 3.8); the data for the charts comes from `GET /api/admin/review/calendar` (`calendar` field), not from the expiry endpoint.
- **WorldClock**: six cards (India, USA/New York, Singapore, UK/London, Japan/Tokyo, China/Shanghai: `timezones.js:6-13`) turning over each second from the exchange clock; click a card to make it the reference; 24 h or 12 h. Offsets use `Intl.DateTimeFormat` parts: `tzOffsetMinutes = (wall time read as UTC − real instant)/60000` (`timezones.js:36-43`); daylight saving is detected as "offset greater than the lower of the 1 January and 1 July offsets of the same year" (`:46-51`).
- **TimeConverter**: choose a date and time in one zone and see another zone's wall time; `wallTimeToDate` finds the instant by correcting twice for the zone offset (`:138-145`), which settles daylight-saving edges. All zones come from `Intl.supportedValuesOf("timeZone")` with old names mapped to new ones (`:113-131`). Starts with `exchangeNow()`.
- **ExpiryCalendar**: `GET /api/admin/market/expiries` every 10 minutes while visible and on topic `expiry`, first shown from a 10-minute cache (`peek`). Rows are `listed` (the exchange's own contract list, read by the server) or `scheduled` (worked out from the weekday of the listed contracts and the holiday calendar; "may move" if that year's holiday list is unknown). Filters: exchange (NSE/BSE), weekly/monthly, "Show passed". "Check now" posts `/market/expiries/refresh` (12 per hour) and explains the three outcomes (no network, changed N dates, failed: last good list kept). The footer says next year is added automatically on 24 December (text only; the logic is in `server/expiry.js`). The card says no AI is used.
- **HolidayCalendar** (`market="india"` and `"nasdaq"`): reads `GET /api/admin/stock/holidays` through `useOfficialHolidays` (one shared request per second; refreshed every 15 minutes and on topic `holidays`). For BSE/NSE: NSE's list from the server if it has the year (`resolveIndia`), merged with the hand table's special sessions (Budget Sunday, Muhurat), else the hand-checked table `INDIA[2026]` (21 entries, `holidays.js:147-189`, "verified" 2026-11-12). Differences between the two are listed and NSE wins. For NASDAQ: the server's Nasdaq Trader copy if present, else computed rules (`nasdaqHolidays`, `holidays.js:92-136`: New Year's (not observed on a preceding Friday when 1 January is a Saturday), MLK (3rd Monday of January), Washington's Birthday (3rd Monday of February), Good Friday (Easter minus 2 days, Easter by the anonymous Gregorian algorithm), Memorial Day (last Monday of May), Juneteenth from 2022, Independence Day, Labor Day (1st Monday of September), Thanksgiving (4th Thursday of November), Christmas; weekend holidays move to the nearest weekday; early closes at 1:00 pm ET on the day after Thanksgiving, 3 July and 24 December when those are trading days; one hard-coded one-off closure of 9 January 2025). "Check now" posts `/stock/holidays/refresh` (NASDAQ) or `/stock/holidays/nse/refresh` (NSE), each 6 per 10 minutes. Only years from the current one forward are offered; days already gone are hidden. The "today" used for hiding is `todayIn(tz)` from the browser's `new Date()`, not the exchange clock (`HolidayCalendar.jsx:217`).
- **Print tab**: see 3.11. **Hand table freshness**: from 1 December of a year with no next-year table `indiaFreshness` warns "may be out of date" (`holidays.js:258-269`); today (3 December 2026) the table has no 2027 and the warning shows whenever the server has no NSE 2027 list.
- **SensexNow** (`SensexNow.jsx`): one module-wide read of `GET /api/admin/market/context` (field `sensex`) every 10 seconds and on topic `market`, shared by all mounted tiles; the poll starts with the first listener and stops with the last. Draws nothing until the price is known.

### 3.11 Printable calendar — `calendar-print/`

`GET /api/admin/calendar/year?year=` (every 30 minutes while visible, and on topics `holidays` and `expiry`, `catchUp:false`) returns day-by-day holidays, special sessions, expiries (weekly, monthly), results/RBI/Fed/Budget events, pre-holiday and month-end markers, the user's own events, and month and year totals (`server/calendar-print.js`, named in the header; `app.js:1940`). `GET /api/admin/calendar/years` (30 minutes, topic `holidays`) lists the years that can be made and which one NSE has just published; a "The 2027 NSE trading calendar is ready" strip appears for a year newer than the current one until opened or dismissed (`localStorage` key `vpt.calendar.seenYear`, `PrintCalendar.jsx:66,163`). Scopes: this month, pick a month, whole year as 12 pages, year at a glance. Pages are drawn at 1123 × 794 CSS pixels (A4 landscape at 96 dpi, `Pages.jsx:13-14`) in fixed light colours with a seasonal tone per month (`MONTH_TONES`), a key-dates timeline, next month in miniature and one quote (`quotes.js`). Print uses the browser dialog with a CSS class on the root (`pc-printing`) and `afterprint`; PDF, PNG and JPG are made on the device with `html2canvas` (scale 2) and `jsPDF` loaded by dynamic `import()` only on press (`PrintCalendar.jsx:208`): PDF as JPEG quality 0.92 on A4 landscape; PNG/JPG at 0.95. The preview marks today; printed and saved pages never do. Nothing is uploaded. The footer text of every page is a fixed sentence about the 9:15-15:30 session and "F&O stocks stop at 3:15 PM in the closing auction" (`Pages.jsx:129`), the brand block names the owner as the maker (`Pages.jsx:95`) and the PDF metadata author is the owner's name (`PrintCalendar.jsx:222`): hard-coded personal text.

### 3.12 Vinaypedia — `learning/Vinaypedia.jsx`

One `GET /api/admin/learning` (any admin) returns `library` (knowledge-base pages by area), `areas`, `updates` (official NSE circulars, SEBI, Zerodha Z-Connect/Varsity, RBI releases read by the server every six hours from their feeds, "no AI"), `lessons` (AI-written per area), `notes` (people's own learnings), `digest`, `sources`, `reading`, `kinds`, `ai.configured`. Re-read every 120 s with catch-up and on topic `learning` (`:317-320`). The view filters by area, kind (All / Library / Official updates / AI lessons / My learnings) and a search where every word must appear somewhere (`matches`, `:32-37`). Writes: `POST/PUT/DELETE /api/admin/learning/notes[/:id]` (title ≤ 120, text ≤ 4,000 characters, tags, link, pin), `POST /learning/refresh` ("Check sources", 6 per 10 min, no AI), `POST /learning/lessons {area}` ("Write with AI", 20 per hour) and `POST /learning/digest` ("What do they mean? (AI)", 10 per hour). The lessons and digest buttons are enabled for any admin whenever `d.ai.configured` is true; the comment says the AI is "only when you press the button (or allow it on the popup when new circulars arrive)". Notes show Edit/Delete only when `n.mine`. A delete needs a second press ("Sure? Delete").

### 3.13 The AI Engine and the knowledge screens — `engine/`

- **Tabs** (`AiEngine.jsx:614-625`): `How the AI works` (default; the 10 chapters `AI` + `ENGINE` through `DocView`), `Live engine`, `Knowledge base` for every admin; `Brains`, `Real instructions`, `Skills file` only when `user.role === "superadmin"` (server routes `requireSuper`: `ai/routes.js:151-178`).
- **Live engine**: `GET /api/admin/ai/engine/live` (any admin) every 3 s while visible and on topic `ai` (`:415-433`): what is asking a model now and how long, the "lanes" (per key concurrency: the text says 6 for Anthropic and 6 for any other key, `:458`), today's calls, failures, average seconds, tokens and models per feature, last 20 calls, and how many identical calls were reused ("same model, instructions, data and schema within 15 minutes", tooltip `:463`). All server numbers; none verified.
- **Brains** (superadmin): `GET /api/admin/ai/brains`; `POST /api/admin/ai/brains` to add or edit (title, text, scopes `all` or feature ids, enabled, "let the AI team refine it", "keep my scopes"; refinement can take up to two minutes and "counts as one of today's AI runs"), `POST .../:id/revert`, `PUT .../:id/enabled`, `POST .../:id/move {dir}`, `DELETE`. After a refine the screen shows each model's version and the merging model. A brain is a standing instruction sent to every AI feature in its scope.
- **Real instructions** (superadmin): `GET /api/admin/ai/engine` shows each feature's actual prompts word for word, with the brains added. **Skills file** (superadmin): editable text, 24,000-character limit, `PUT /api/admin/ai/skills`, `POST .../skills/reset` (after a confirmation: "every lesson and the paper-test findings are cleared"). The caption says it is sent in full with every strategy/research/decision/coach/journal request and its first 6,000 characters with the day review (`:385`).
- **Word download** builds a .docx in the browser (`docs/docx.js`); for a superadmin it appends the brains, every feature's real instructions and the skills file as appendices (`:587-612`).
- **KnowledgeBase**: `GET /api/admin/knowledge` (all topics by area) and `?q=` after a 300 ms pause (the same search the AI uses). `KnowledgeChecks` is a card other pages embed: it groups server-supplied notes `{stance: for|against|caution|info, side}` into "Agrees", "Argues against", "Asks for care", "Context", flipping meaning for the chosen side (`KnowledgeChecks.jsx:15-25`).

### 3.14 The Document — `docs/`

A search-and-contents reader of plain data: 49 chapters in 7 parts (`START` 6, `MARKET_DATA` 3, `MARKET_VIEWS` 4, `LIVE` 6, `TRADING` 11, `AI` 6, `PLATFORM` 13, counted from the `id:` lines; ordered in `chapters.js:24-33`). Blocks are heading, paragraph, lists, definition list, table, note, warning and a "How it works" card with who/when/steps/limits. Search requires every word (more than 1 character) in a block or the chapter title; the current chapter is tracked with `IntersectionObserver` (`rootMargin "-72px 0px -60% 0px"`); a `#doc-<id>` hash opens a chapter; Print uses `window.print()`. `docx.js` writes a real `.docx`: XML for headings, lists, tables, notes, code blocks, plus a hand-written ZIP using method "stored" and a CRC-32 table (`docx.js:136-222`). It makes no network calls. The text is a manual written by hand and is a claim, not code: for example the chart chapter says twenty-one indicators and gives the same formulas as 3.6, the engine chapter describes the click-only AI-credit rule, lanes of 6 and a 15-minute reuse window; none of that is checked here.

### 3.15 Where the AI switches are in this scope

See 7g for the list of every AI button, model picker and settings screen.

## 4. Interfaces

### 4.1 Front-end routes, pages and tabs

| route | component | note |
|---|---|---|
| `/vdesk/stock-report` | `StockReport` | `?view=<id>` (17 ids, 3.1), `?s=<SYMBOL>` open stock; wrapped by `Gate` in `AdminApp.jsx:258` |
| `/vdesk/chart/:symbol` | `ChartPage` | `AdminApp.jsx:259`, also behind `Gate` |
| `?view=loans` | redirect | to `adminPath("/loans")`, `StockReport.jsx:374` |
| inside Calendar | tabs `all, print, clocks, expiry, holidays` | `usePageTab("calendar")` |
| inside Indices | tabs `NIFTY, SENSEX, compare`; sections `now, history, patterns` | |
| inside AI Engine | tabs `doc, live, kb, brains, ins, skills` | last three superadmin |
| inside Watchlist | group tabs from the server | |
| inside Vinaypedia | area rail, 5 filters | |

### 4.2 Component tree (terminal)

`StockReport` > `TradeProvider` > `AlertsProvider` > `Terminal` > [`TopBar` (> `ShubhLabh`, `LiveBadge`, `AlertsPanel`, `ResearchButton`, `TempleButton`, `UserMenu`), `GoalBanner`, `CollectGuard`, `main > ErrorBoundary > (Analyzer | .tm-page > (PageJumps?) + one workspace)`, `Dock > Account compact`, `BottomNav > MoreSheet`, `ShortcutsDialog`, `Palette`].

### 4.3 State, storage keys

| key | where | content |
|---|---|---|
| `vpt.terminal.dock` | `StockReport.jsx:96` | `"open"` or `"closed"` |
| `vpt.journal.part` | `StockReport.jsx:306` | set to `"green"` before opening the Journal |
| `vpt.chart.prefs` | `ProChart.jsx:30` | interval, type, studies, scale, patterns, pivots |
| `vpt.chart.draw.<SYMBOL>` | `ProChart.jsx:47` | drawings per stock (browser only) |
| `vpt.wl.group` | `WatchlistPage.jsx:40` | chosen Watchlist group id |
| `vpt.ix.tab`, `vpt.ix.unit`, `vpt.ix.bt` | `Indices.jsx:1039,1040,197` | Indices choices |
| `vpt.calendar.seenYear` | `PrintCalendar.jsx:66` | newest year the user has been told about |
| prefs via `usePrefs()` | `StockReport.jsx:170` | workspace order and hidden workspaces (server-side prefs, `../prefs`, not read) |

### 4.4 API calls

| endpoint | caller | trigger / interval | guard (server) |
|---|---|---|---|
| `GET /api/admin/market/next-session` | `TopBar.useClock` | at most 1/min; at IST day change; topic `holidays` | `requireAdmin` `app.js:919` |
| `GET /api/admin/market/status` | `TopBar.useKite`, `Palette` (cached `peek` 60 min), `WatchlistPage`, `ChartPage` | 60 s + topics `market`,`trading`,`health` ; Watchlist: with every board load | admin |
| `GET/POST/DELETE /api/admin/market/alerts[...]`, `POST .../:id/fired` | `AlertsContext` | 15 s + topic `alerts` + hub event | `requireAdmin` `market/routes.js:231-234` |
| `GET /api/admin/market/quotes?symbols=` | `AlertsContext` (no stream), `ChartPage` | 15 s; 30 s | admin |
| `GET /api/admin/market/search?q=` | `Palette`, `ChartPage` | 160 ms; 250 ms debounce | admin |
| `GET /api/admin/ai/shared[?symbol=]` | `ResearchPanel` | 20 s (open panel), 60 s (badge); topics `research`,`horizon` | admin `app.js:1435` |
| `GET /api/admin/learn[?symbol=]`, `POST /learn/run` | `ResearchPanel` | on open / press | admin; run: superadmin (`app.js:1431-1432`) |
| `GET /api/admin/market/candles/:sym?interval=` | `ProChart` | on load/interval change; 60 s intraday; compare once | admin (not read) |
| `GET /api/admin/market/watchgroups`, `PUT` it, `PUT .../list`, `POST /market/lists` | Watchlist | 60 s + `market`; on edits | admin `app.js:1755-1757` |
| `GET /api/admin/market/watchboard?group=&show=` | Watchlist | 5 s (market open) / 10 s (> 120 rows) / 60 s closed | admin `app.js:1758`, 600/min limit |
| `GET /api/admin/review/<page>?index=&symbols=`, `POST .../ai` | `PageAi` | 120 s (+8 s running); on press | `requireAdmin` (positions: `requireTrader`) `app.js:1966-1969` |
| `GET /api/admin/research/stock/:symbol`, `POST .../ai` | `DeskReview` / Analyst | 120 s | admin `app.js:1970-1971` |
| `GET /api/admin/indices`, `/compare`, `POST /refresh`, `/ai`, `PUT /settings` | `Indices` | see 3.9 | admin / super |
| `GET /api/admin/ai/engine/live` | `LiveEngine` | 3 s | admin `ai/routes.js:180` |
| `GET /api/admin/ai/engine`, `/brains`, brains writes, skills | `AiEngine` | on open and after each change | `requireSuper` |
| `GET /api/admin/knowledge[?q=]` | `KnowledgeBase` | on open; 300 ms debounce | admin `app.js:2114` |
| `/api/admin/learning*` | `Vinaypedia` | see 3.12 | admin `app.js:2172-2178` |
| `GET /api/admin/market/expiries`, `POST .../refresh` | `ExpiryCalendar` | 10 min + topic `expiry` | admin `app.js:1894,1973` |
| `GET /api/admin/stock/holidays`, `POST .../refresh`, `.../nse/refresh` | `useOfficialHolidays` | 15 min + topic `holidays` | admin `app.js:907-930` |
| `GET /api/admin/calendar/year`, `/years` | `PrintCalendar` | 30 min + topics | admin `app.js:1940,1957` |
| `GET /api/admin/market/context` | `SensexNow` | 10 s + topic `market` | admin (not read) |

### 4.5 Every poller and timer in scope

| poller | interval | stops when |
|---|---|---|
| exchange clock redraw (`TopBar.useClock`) | 1 s, aligned to the second edge (`TopBar.jsx:79`) | unmount |
| `WorldClock`, `CalendarView` (`useExchangeNow(1000)`) | 1 s | unmount |
| Zerodha status (`useKite`) | 60 s (+ topics) via `everyVisible` | tab hidden |
| alerts list | 15 s (+ topic) | hidden |
| alert price poll when no live stream | 15 s (`setInterval`, skips hidden tab) | stream live or no waiting alerts |
| research panel list / badge | 20 s / 60 s | hidden / closed |
| `ChartPage` quote | 30 s | hidden |
| intraday candles | 60 s | daily intervals |
| Watchlist board | 5 s open, 10 s big group, 60 s closed; pending retry 3 s | hidden |
| Watchlist groups | 60 s | hidden |
| `PageAi` review / Desk review | 120 s, plus 8 s while `ai.running` | hidden / finished |
| Live engine | 3 s | hidden or tab left |
| `SensexNow` | 10 s | last tile unmounted |
| Expiry | 10 min | hidden |
| Holidays | 15 min | hidden |
| Print calendar year / years | 30 min each | hidden |
| Vinaypedia | 120 s | hidden |
| `PageJumps` rebuild / scroll spy | 200 ms / 120 ms after a change or scroll | unmount |
| Alerts note toast | 15 s timeout (`AlertsContext.jsx:69`) | – |

`everyVisible` (`src/admin/visible.js`, outside my scope) is the shared helper: it runs the function on an interval only while the tab is visible and also when a named live topic fires. I did not read it, so "stops when hidden" is as the helper's name and its use at `AlertsContext.jsx:49-51` imply.

### 4.6 Live (SSE) topics listened for

`holidays`, `market`, `trading`, `health`, `alerts` (and hub event `alert`), `research`, `horizon`, `indices`, `ai`, `learning`, `expiry`. This scope publishes none.

## 5. Calculations, indicators, signals, scores and predictions

### 5.1 Browser-side calculations

- **Chart indicators, patterns, pivots, technical summary**: the formulas and thresholds are in the table in 3.6 (all in `chart/studies.js`). The technical summary needs 30 bars; its thresholds are RSI 55-70 buy and 30-45 sell, Stochastic 20/80, ADX at least 20, CCI ±100, Williams %R −80/−20, ROC sign, MACD histogram sign; labels at ±0.15 and ±0.5.
- **Heikin-Ashi, weekly/monthly aggregation, live-tick folding**: 3.6.
- **Price alert trigger**: `above`: `last ≥ price`; `below`: `last ≤ price` (`alerts.js:6-9`); distance `round(|price − last| / price × 1000)/10` percent.
- **Palette ranking**: exact 100, prefix 80, word-prefix 60, substring 40, in-order letters 10; `keywords` count half and only when they score at least 40.
- **Watchlist row figures** and **view word**: 3.7. The "today" part of the view, `radarScore` (`analyzer/radar.js`), is another reader's file. Thresholds: score at least +20 and today above −50 gives bullish; score at most −20 and today below +50 gives bearish.
- **Index figures**: 50/200-day distance `(last − avg)/avg × 100`; VIX words below 13, below 18, else.
- **Holiday rules**: US rules in 3.10; India uses data. `isDst` and `compareTo` as in 3.10.
- **Indices**: displayed projections are server-side; the fan is drawn with `base·exp(c·f ± z·s·√f)`, `z = 1, 1.645`; heat-map shading as in 3.9. The projection model in words (from `Indices.jsx:356`): the long-run drift, the calendar month's own record and the trend regime (above or below the 10-month average), each shrunk towards the long-run average by how few cases it rests on, and a range from the index's own volatility. The walk-forward backtest "projects each past month again with only the data that existed before it began" (`:222`); I could not verify that claim in the server code.
- **PageAi insight panels** (`Insights.jsx`): counts and sorts of the page's own rows. Grade donut counts A/B/C (grade comes from the Advisor); "favourable" = grade A or B; bars of win percentage; `R` units are the server's `expR`. Screener RSI buckets: below 30, 30-40, 40-50, 50-60, 60-70, 70 or more (`:71-78`); "near 52-week high" = within 2 % (`fromHigh52Pct > −2`), "near low" = below 2 %; Positions: orders waiting = status in a fixed list of six words (`:217`); Stock: nearest three resistances and three supports, ordered by distance (`:358-361`).

### 5.2 Determinism, time and session handling

- **Clock source.** Terminal clock, World clock, converter start and Calendar bar use `exchangeNow()` (server time-checked); `HolidayCalendar` (`todayIn(tz)`), `PrintCalendar` (`new Date()` for the current IST year and month, `:148-150`), print footers (`new Date()` for "made" date, `Pages.jsx:131`) and the chart's tick fallback (`Date.now()`, `studies.js:376`) use the browser clock. They agree unless the computer's clock is wrong.
- **IST handling.** `TopBar.istNow` adds a fixed 19,800,000 ms (India has no daylight saving, so this is safe); the chart shifts intraday bars by 19,800 s and writes them as UTC; `Vinaypedia` and `PageAi` format with `timeZone: "Asia/Kolkata"`. `ExpiryCalendar.at()` builds `new Date("YYYY-MM-DDT00:00:00")` which is local midnight and formats it with the local zone, so the date does not shift.
- **Randomness.** None found in scope.
- **NSE session.** The terminal's clock treats the session as 09:00-09:15 pre-open and 09:15-15:30 open on weekdays (`TopBar.jsx:53-54`) and knows nothing of the 09:08 end of order collection, the closing session after 15:30, or the 15:12/15:15 stops that other pages mention; a holiday answer from the server overrides it, and a "special" session is assumed to use the same 09:15-15:30 hours (`:59-63`), which would be wrong for a short Muhurat session if the server marks it `trading:true` with a special note (suspected; the server's flag was not read). `Pages.jsx:129` prints a fixed sentence about 3:15 PM for F&O stocks.
- **Look-ahead.** Chart indicators use only bars up to each bar, so they have no look-ahead; pivots use "the previous calendar day present in the loaded bars" for intraday, and `data[length − 2]` for daily, week and month charts, which after the close points at the day before the last session rather than the session just finished (suspected; one bar late for tomorrow's pivots). `applyTick` can create a new bar from a tick, so the last bar may be partial.
- **Survivorship.** Watchlist 52-week and RSI values are the server's; nothing to check here.

## 6. External dependencies

- **npm packages imported in scope**: `react`, `react-router-dom` (`StockReport`, `ChartPage`, `TopBar`, `BottomNav`, `ResearchPanel`), `react-dom` (`createPortal` in `PrintCalendar`), `lightweight-charts` 5.1.0 (`ProChart`), `html2canvas` 1.4.1 and `jspdf` 3.0.2 (dynamic import in `PrintCalendar`), and `package.json` pins them (`package.json:20-22`). Jest and testing-library in tests.
- **Third-party endpoints called by the browser**: none directly. External links only: NSE, BSE, Nasdaq Trader holiday pages and TradingView (`HolidayCalendar.jsx:21-42`, `ProChart.jsx:688`), and links Vinaypedia shows to NSE, SEBI, Zerodha and RBI pages. The Pages.jsx logo is a same-origin file `/drishti-512.png?v=3` loaded with `crossOrigin="anonymous"` (`Pages.jsx:17,79`).
- **Environment variables**: none read in this scope (front end). The server routes depend on others (not read).
- **Fonts**: the chart sets `Open Sans, system-ui` (`ProChart.jsx:196`).

## 7. Observations for later phases

### (a) Dead or unused code

- verified: `terminal/useMedia.js` exports `PHONE` and `SPLIT`, used only by `advisor/Advisor.jsx:21` (`grep -rn "SPLIT"` found only that file); not dead, but they are not used by the terminal itself.
- verified: `docs/docx.js` exports `docxBytes`, `zip` and `crc32`: only `Document.test.js` and `docx.js` itself use them (`crc32` is also copied in `loans/exports.js:41`).
- verified: `holidays.js` exports `US_SPECIAL_CLOSURES` and `weekdayOf`, `iso`; no importer other than the file itself and its test for the first (grep `US_SPECIAL_CLOSURES` found only `holidays.js`). `timezones.js` `formatGap` is used only inside the file and its test.
- verified: `calendar-print/Pages.jsx:372` re-exports `QUOTES`; only `quotes.js` and `Pages.jsx` mention it in this scope (other `QUOTES` hits are the unrelated `QUOTES_URL`).
- suspected: `PageJumps.readSections`, `sectionName` are exported mainly for the tests (importers are only the test file, grep `sectionName|readSections` found nothing outside `PageJumps.jsx` and its test by name).
- verified: `indices/indices.fixture.json` (one 19.5 KB line, last changed 16 Nov) is used only by `Indices.test.js:4`.
- suspected: `terminal/compact.css` (1,402 lines) and `terminal.css` (1,325 lines) are large and layered; I did not check which rules are unused.

### (b) Duplicated logic

- verified: indicators SMA, EMA, Wilder smoothing, RSI, MACD, Bollinger, ATR, ADX, Stochastic, Supertrend, VWAP exist in `chart/studies.js` and again in `server/market/indicators.js:15-241` (same names, same default periods), and further private copies of `ema`/`rsi` exist in `server/market/picks.js:40,47`, `scanner.js:11-25`, `tape.js:26,63`, `scenarios.js:29`. A change to a formula in one place would not reach the others, and the browser chart and the server's score can disagree.
- verified: `useClock`'s market-state logic (`TopBar.jsx:48-65`) repeats the session table that `server/market/session.js` owns (per the project's notes); two places must be edited when NSE changes times.
- verified: ZIP/CRC-32 writer in `docs/docx.js:136-222` and `loans/exports.js:41-71`.
- verified: the `Cell` helper and `isNum` are defined again in `WatchlistPage.jsx:45,119` and `IndexRow.jsx:27,50`; `num/fin/isNum` finite checks repeat in a dozen files.
- verified: two holiday sources in the browser (`holidays.js` table and the server's NSE copy) with a reconciliation function; plus the `/vdesk` strip and `home/TradingDays.jsx` read the same table (`home/TradingDays.jsx:13`).
- suspected: `Account compact` in the dock and the full `Account` page are the same component with a flag (`StockReport.jsx:157,333`); not read here.

### (c) Redundant or overlapping calls and polling

- verified: `WatchlistPage.load` fetches `/api/admin/market/status` on every board read (`WatchlistPage.jsx:293-295`), i.e. every 5 s while the market is open, while the top bar already reads the same endpoint every 60 s and on `market` topics.
- verified: `ResearchButton` reads `/api/admin/ai/shared` every 60 s for the badge, and `Panel` reads it every 20 s when open, and the effect depends on `open`, so it also re-reads on each open and close (`ResearchPanel.jsx:239-251`).
- verified: alerts: a 15 s list read plus a 15 s price poll (when no stream) plus `market/status` 60 s: three recurring calls per open tab. Every open tab also reports a fired alert to the server (first writer wins).
- suspected: `PageAi` (120 s) plus the page's own board polling means two refresh loops per page; the `usePageReview` key contains up to 600 symbols so a long list builds a long query string on every read.
- verified: `SensexNow` has one shared poll, good; `useOfficialHolidays` also shares within one second. `WorldClock` and `CalendarView` each run their own 1 s timer.
- suspected: the Watchlist polls `/watchboard` with a `show` parameter listing up to 50 symbols as a query string every 5 s.

### (d) Correctness bugs and risks

- verified: `terminal/shortcuts.js:11` documents `1-9` as "Desk, Research, Advisor, Screener, Positions, Indices, Trade Analysis, Calendar, Journal", but the real order is the list in `StockReport.jsx:53-73` (Watchlist is first, Desk second) and the user can reorder or hide workspaces; the help dialog is wrong.
- verified: `holidays.js:251` says the hand table is "20 entries, identical to this table" while the table holds 21 entries (`holidays.js:148-189`).
- verified: the hand-checked India table has no 2027 and `INDIA_META.verifiedOn` is 12 November 2026; the Calendar warns from 1 December. This matters only if the server has no NSE copy (then the next year is shown empty, `HolidayCalendar.jsx:30-31`).
- suspected: `studies.js:186-208` (ADX): the `+DM`, `−DM` arrays start with a dummy 0 at index 0 and `wilder` seeds on the sum of the first n values including it, so the seed is the sum of n − 1 real values divided by n; the effect fades but early ADX/DI values are slightly low.
- verified: `ProChart` never updates the last bar's volume from ticks (`studies.js:378-380`), so live Volume and OBV change only at the 60-second reload.
- suspected: pivots after the close point one session back (5.2).
- verified: Watchlist and its group tabs need Zerodha in `kite` mode: with Zerodha down `list` is empty and the page shows only a prompt (`WatchlistPage.jsx:287,465,530`), though daily data would still exist on the server.
- suspected: `TopBar.istNow` special sessions share the 09:15-15:30 hours (5.2).
- verified: the shortcut `B`/`S` acts on `params.get("s")` only when the Desk is open; otherwise it opens an empty ticket (`StockReport.jsx:244-245`), which a person might not expect.
- verified: `AlertsContext` alerts are checked only while a terminal tab is open and visible (`AlertsPanel.jsx:121`); server-side watching exists (`server/alert-watch.js`, `market/routes.js:1170`) but I did not read it.

### (e) Performance risks

- verified: all 17 workspaces, the chart library, the whole manual text (3,400 lines under `docs/content`) and every page's code are in one JavaScript chunk for the private area: `StockReport.jsx:17-33` imports them statically and `AdminApp.jsx` has no `lazy(` (`App.js:18` lazy-loads the whole private area once). Only `html2canvas` and `jspdf` are loaded on demand.
- verified: `ProChart` rebuilds the whole chart object (`createChart`) whenever chart type, studies, scale, theme, interval kind, compare symbol or pivots change (`buildKey`, `:188`), and recomputes every indicator over all bars on each tick (`fill`, `:262-350`; `applyTick` copies the whole array each tick, `studies.js:373-380`).
- verified: `WatchlistPage` re-sorts and recomputes `figuresOf` for every member each time the once-a-second snapshot changes (`:373-383`) and mounts one tick subscription per row.
- verified: `PageJumps` observes every DOM mutation under the page and re-queries sections 200 ms later (`:138-171`).
- suspected: `usePageReview` sends up to 600 symbols in the URL query on every read.
- verified: `LiveEngine` polls every 3 s and fetches the last 20 calls plus the whole per-feature day table each time.

### (f) Security concerns

- verified: `POST /api/admin/review/:page/ai`, `POST /api/admin/research/stock/:symbol/ai`, `POST /api/admin/learning/lessons` and `/digest` are `requireAdmin`, not superadmin-only (`app.js:1969,1971,2177,2178`). Any signed-in admin can start a paid AI request; the front end lets them choose the company and model (`PageAi.jsx:119-141`) and sends `provider` and `model` from the browser. Whether the server validates both against saved keys is not visible here (suspected: it must).
- verified: the AI Engine's real instructions, brains and skills file are served by `requireSuper` routes (`ai/routes.js:151-178`), and the screens hide them from other roles, so the front-end hiding is backed by server checks. The Word export includes them for a superadmin (`AiEngine.jsx:587-612`).
- verified: `GET /api/admin/ai/engine/live` and `/api/admin/ai/shared` are open to every admin: they show model names, call counts and findings about stocks.
- verified: the price alerts and the dock read the trading context; the `B`/`S` keys and palette only open the ticket, and the palette can switch trading OFF but not ON (`StockReport.jsx:273`).
- verified: hard-coded personal text: the owner's name in the printed brand block and the PDF author field (`Pages.jsx:95`, `PrintCalendar.jsx:222`); printed pages carry the owner's name on paper.
- verified: user-supplied text is rendered through React (no `dangerouslySetInnerHTML` in my scope: `grep dangerouslySetInnerHTML` over the folders found nothing in files I read), including Vinaypedia notes and links; note links open with `rel="noopener noreferrer"` (`Vinaypedia.jsx:167`). A note link is any URL typed by an admin (`type="url"` only checks the shape), so a `javascript:` URL is rejected by the browser input type but not necessarily by the server (suspected).

### (g) Every AI control, button, model picker and settings screen in scope

| where | control | spends credit? |
|---|---|---|
| `PageAi.jsx:116-141` (8 pages) | Company select, Model select, "Review again (free)" / "Review with this model (paid)" | free NVIDIA review also starts by itself on the server once per page, index and session phase; paid only on this press |
| `DeskReview.jsx` via `trade/StockResearch` `Analyst` | per-stock AI analyst: free by itself once per session phase, paid on a press (header comment) | as above |
| `ResearchPanel.jsx` | read-only panel; "Study now" (superadmin) runs arithmetic, "no AI" | no |
| `Indices.jsx:168-172, 230-234` | "Ask the AI for its projection" (superadmin), checkbox "Ask the AI by itself" (superadmin) | yes: one paid request each; auto-ask month first week, year in January |
| `Vinaypedia.jsx:360-361, 508-509, 540` | "Write with AI" / "Rewrite with AI", "What do they mean? (AI)" | yes (any admin) |
| `AiEngine.jsx` Brains tab | "Let the AI team refine it and decide where it belongs" (up to 2 minutes), "Keep my scopes" | yes: counts as one of today's AI runs |
| `AiEngine.jsx` Skills tab | text editor, Save, Reset (superadmin) | no |
| `AiEngine.jsx` Live engine tab | read-only monitor | no |
| `StockReport.jsx` `PageJumps`, `Dock`, `Palette` | none | no |
| settings-like screens | Customize (workspace order/hide) is read through `usePrefs`, edited elsewhere; AiEngine brains and skills; Indices `aiAuto`; Watchlist "Use across the desk" | – |

### (h) Features of doubtful value to a trader

- suspected: `ShubhLabh` decoration in the top bar (Hindi blessing line) takes bar space on every terminal screen and is also in `admin/Shell.jsx`; no trading function.
- suspected: the 21-study chart with seven chart types and a text-and-gauge "technical summary" duplicates what Kite and TradingView do; the summary mixes trend-following and contrarian votes (3.6) and reports a "Strong buy" from raw counts, which can be misread as advice (the page disclaims it).
- suspected: the technical summary's moving-average votes include 5, 10 and 20-period lines on daily and 1-month charts alike, so the "Moving averages" gauge is dominated by the shorter lines (6 of its 12 votes come from the 5, 10 and 20 lengths, and the 12 averages are 12 of the 19 votes in the overall tally, `studies.js:326-359`).
- suspected: Indices heat-maps, seasonality, election-year and day-of-week statistics rest on small samples (the page itself says "a curiosity, not a rule" for elections); the AI projection for an index month adds a paid request with a self-scored ledger; value to intraday trading is low.
- suspected: printable year calendar with quotes and seasonal colours: useful to some, but a large amount of code (1,203 lines CSS, 764 lines JSX) for a once-a-year print.
- suspected: Vinaypedia's AI lessons and digest and the 49-chapter Document duplicate the knowledge base; three places (Document, AI Engine docs, Knowledge base) hold overlapping text that can drift from the code.
- suspected: six world clocks and a full-zone converter on a trading terminal: marginal.
