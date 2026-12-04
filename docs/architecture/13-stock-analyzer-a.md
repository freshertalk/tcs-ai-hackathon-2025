# 13 — Desk analyzer, first half (`src/admin/stock/analyzer/`, files A–H and the lower-case `.js` files)

Reader 13. Paths without a folder are in `src/admin/stock/analyzer/`. "Server field" means the browser only prints a
value the server sent; "browser calculation" means the number is worked out in the page.

## 1. Purpose

This half of the Desk analyzer holds the page behind the **Desk** tab (`Analyzer.jsx`) and the cards and helpers that sit under it whose names start
with A to H, plus every lower-case helper file. It is the browser side of the live trading desk: it keeps one live price stream open, polls the
server for the verdict, the forecasts, the tape and the AI readings, turns a few of those into alerts (tripwires, call-change beeps, the AI
co-pilot), and prints everything. Almost every number is computed on the server; the browser calculations are small (radar score, chart scales,
percent positions, the session clock) and are listed per card in section 3 and together in section 5. The AI controls here are buttons that call
server routes; none of these files lets the user pick a model (the model is chosen on the AI page). The second half (files I to Z and the CSS) belongs to
reader 14.

## 2. File inventory

Lines from `wc -l`. "Importers" come from `grep` of `from "…/<name>"` over `src/` (test files excluded).

| File | Lines | Role | Key exports | Imported by |
|---|---|---|---|---|
| `Analyzer.jsx` | 348 | The Desk page: status, watchlist, selection, quote poll, live stream | default `Analyzer` | `src/admin/stock/StockReport.jsx` |
| `AheadCard.jsx` | 467 | Early calls card, its poll hook, Research board | `useAhead`, default `AheadCard`, `AheadBoard` | `StockView.jsx`, `trade/Research.jsx`, `trade/StockResearch.jsx` |
| `AiBrain.jsx` | 627 | AI strip: AI Live, AI Research, pulse, outlook, plan, options, open forecast, playbook, settings | default `AiBrain` | `StockView.jsx`, `trade/Research.jsx`, `trade/StockResearch.jsx` |
| `AiPanel.jsx` | 648 | "AI strategist" tab: strategy, news, review, skills file | default `AiPanel` | `StockView.jsx` |
| `BacktestPanel.jsx` | 215 | "Backtest" tab | default | `StockView.jsx` |
| `Behaviour.jsx` | 337 | "Behaviour & AI" tab, AI decision card | default | `StockView.jsx` |
| `ConnectPanel.jsx` | 235 | Zerodha status button and dialog | default | `Analyzer.jsx` |
| `ConsensusCard.jsx` | 252 | Consensus level forecast | `useConsensus`, default | `StockView.jsx`, `trade/Research.jsx`, `trade/StockResearch.jsx` |
| `Copilot.jsx` | 182 | AI co-pilot card | default | `StockView.jsx` |
| `CustomScan.jsx` | 220 | NIFTY 500 custom scanner | `PRESETS`, default | `Screener.jsx` |
| `DayBoard.jsx` | 288 | Session, market, radar, checklist | `istParts`, `OPEN`, `CLOSE`, `ZONES`, `zoneAt`, `sessionNow`, `radarPicks`, default | `Analyzer.jsx` (and its own test) |
| `Debrief.jsx` | 588 | Day debrief page | default | `StockReport.jsx` |
| `DebriefCharts.jsx` | 267 | Three SVG charts | `RunningTotal`, `NetBar`, `ReplayStrip` | `Debrief.jsx` |
| `DebriefGuide.jsx` | 82 | Static explainer | default | `Debrief.jsx` |
| `DeskGlance.jsx` | 272 | First-sight panel | `nearestLevels`, default | `StockView.jsx` |
| `DeskTopVisuals.jsx` | 113 | Tide meter, move bar, sector ring, range map | `TideMeter`, `MoveBar`, `SectorRing`, `RangeMap` | `MarketStrip.jsx`, `MorningCall.jsx` |
| `ErrorBoundary.jsx` | 39 | Panel crash guard | default class | `Analyzer.jsx`, `StockReport.jsx` |
| `EvidenceCard.jsx` | 714 | Evidence desk card, board, position line | `useEvidence`, default, `EvidenceBoard`, `usePositionEvidence`, `PositionEvidence` | `StockView.jsx`, `analysis/LiveBoard.jsx`, `now/NowView.jsx`, `trade/Account.jsx`, `trade/PositionDesk.jsx`, `trade/Research.jsx` |
| `FastRead.jsx` | 55 | 1-minute read tiles | default | `StockView.jsx`, `VerdictPanel.jsx` |
| `GlobalMarkets.jsx` | 318 | World markets panel, forecast hook and chip | `useForecast`, `ForecastChip`, default | `MarketStrip.jsx`, `trade/IntradayResearch.jsx` |
| `HorizonCard.jsx` | 707 | 5/15-minute forecast card, chips, board | `useHorizon`, `ForecastChips`, default, `HorizonBoard` | `StockView.jsx`, `trade/Research.jsx`, `trade/StockResearch.jsx` |
| `copilotTriggers.js` | 56 | Pure rules for the co-pilot queue | `enqueue`, `pump`, `readAgeMs`, labels | `Copilot.jsx`, `useCopilot.js` |
| `debriefMath.js` | 97 | Chart arithmetic | `WHY`, `CALL`, `fmtR`, `rAxis`, `stepLine`, `lanes`, `nearest` | `Debrief.jsx`, `DebriefCharts.jsx` |
| `format.js` | 38 | Number/date formats | `num`, `inr`, `pct`, `signed`, `compact`, `tone`, `day`, `when`, `clock`, `isNum` | 40+ files (e.g. `Advisor.jsx`, `AheadCard.jsx`, `AiBrain.jsx`, `Analyzer.jsx`) |
| `liveTicks.js` | 279 | Live price hub, store, hooks | `createStore`, `createHub`, `TickContext`, `useTick`, `useLiveTicks`, `useStreamState`, `useHubEvent`, `useScanFeed` | 18 files (section 3.2) |
| `radar.js` | 47 | Strength score | `radarScore`, `radarLabel`, `radarOrder` | `DayBoard.jsx`, `Watchlist.jsx`, `watchlist/IndexRow.jsx`, `watchlist/WatchlistPage.jsx` |
| `sessionRows.js` | 105 | Daily-candle rows, summary, roll-up, CSV | `weekday`, `sessionRows`, `summary`, `rollUp`, `toCsv` | `SessionHistory.jsx` |
| `tapeAxis.js` | 65 | Intraday time axis | `OPEN_MIN`, `CLOSE_MIN`, `minOf`, `axisFor`, `timeLabels`, `clip` | `DebriefCharts.jsx`, `debriefMath.js`, `IntradayChart.jsx` |
| `theme.js` | 57 | Dark/light desk theme | `setDeskTheme`, `useDeskTheme` | `chart/ChartPage.jsx`, `StockReport.jsx` |
| `tripwires.js` | 98 | Level-cross rules | `wiresFrom`, `checkWires` | `useTripwires.js` |
| `useCopilot.js` | 197 | Co-pilot state machine | default hook | `StockView.jsx` |
| `useTabTitle.js` | 33 | Browser tab title | `tabTitle`, default | `Analyzer.jsx` |
| `useTape.js` | 45 | 1/5-minute tape poll | default hook | `StockView.jsx` |
| `useTripwires.js` | 52 | Tripwires on the tick store | default hook | `StockView.jsx` |
| `useVerdict.js` | 131 | Desk verdict poll, call log, alerts | `beep`, `notify`, `callLabel`, `callTone`, `callActive`, default hook | `StockView.jsx`, `useTripwires.js`, `terminal/AlertsContext.jsx` |
| Tests (all `*.test.js` listed in the brief) | 2–242 | Jest tests of the above | — | run by react-scripts; `AheadCard`, `AiBrain`, `ConnectPanel`, `ConsensusCard`, `DayBoard`, `DeskGlance`, `DeskTopVisuals`, `EvidenceCard`, `HorizonCard`, `copilotTriggers`, `debriefMath`, `liveTicks`, `radar`, `tapeAxis`, `tripwires`, `useTabTitle`, `notAutofill` |

Notes. `notAutofill.test.js` (9 lines) tests `notAutofill` imported from `./Watchlist` (reader 14's file; it drops a saved sign-in e-mail that a browser pours into the stock search). `DayBoard.test.js`
lines 90–131 contain tests of `ConnectPanel` (not of `DayBoard`), a second copy beside `ConnectPanel.test.js`. `Behaviour.jsx` imports `EdgeCard` from `../advisor/EdgeCard`.

## 3. How each feature works today

### 3.1 Analyzer.jsx — the Desk's top component

**What it is.** `Analyzer` (default export, `Analyzer.jsx:37`) is the page behind the "Desk" tab. It owns the Zerodha
connection status, the watchlist symbols, the selected stock, the polled quotes and the page's live price stream, and it
hands one stock to `StockView` (reader 14's file) which mounts every card.

**State (all `useState` unless noted).**

| State | Initial value | `path:line` |
|---|---|---|
| `status` (connection, mode, `marketHours`, `watchlist`, `kite.configured`) | `peek("/api/admin/market/status")` — the last answer kept in memory for 5 minutes | `Analyzer.jsx:53`, `src/admin/api.js:15` |
| `error` | `""` | `Analyzer.jsx:54` |
| `board` (day board open or folded) | `localStorage["vpt.desk.board"] !== "closed"` | `Analyzer.jsx:56-62` |
| `symbols` (watchlist) | `status.watchlist` from the peeked status, else `[]` | `Analyzer.jsx:72-75` |
| `selected` (open stock) | `?s=` from the URL if it matches `SYMBOL_RE` `/^[A-Z0-9][A-Z0-9&._ -]{0,24}$/` | `Analyzer.jsx:31`, `:46-50`, `:76` |
| `adhoc` (open stock that is not on the watchlist) | same URL symbol | `Analyzer.jsx:78` |
| `quotes` `{quotes, live, at}` | empty | `Analyzer.jsx:79` |
| `quoteError`, `listError` | `""` | `Analyzer.jsx:80-81` |
| `flash` (ref) — result of the Kite login round trip from `?kite=connected|error&reason=` | read once, then the params are removed from the URL | `Analyzer.jsx:84-96` |
| `fromUrl`, `lastMode` (refs) | — | `Analyzer.jsx:46`, `:126` |

URL parameters used: `s` (open stock, mirrored both ways, `Analyzer.jsx:141-149`, `:159-163`), `view=watchlist`
(set by the Watchlist button, `Analyzer.jsx:39-44`), `kite`, `reason`.

**Order in which data loads (page level).**

1. First render: `status` and `symbols` come from the in-memory `peek` cache if the status was read in the last 5 minutes
   (`Analyzer.jsx:53`, `:72-75`); otherwise the page shows "Loading the analyzer…" (`Analyzer.jsx:230`).
2. `GET /api/admin/market/status` on mount (`Analyzer.jsx:103-114`), then again every 5 minutes while the tab is visible and
   whenever the server publishes the live topic `market` (`Analyzer.jsx:117-119`). On failure with no status the page shows the
   error and a "Try again" button (`Analyzer.jsx:220-229`).
3. Once `status` exists: the selection is validated (`Analyzer.jsx:134-138`: if the selected symbol is neither on the watchlist
   nor the ad-hoc pick, the first watchlist symbol is selected) and mirrored into `?s=` (`Analyzer.jsx:141-149`).
4. The live stream is requested: `useLiveTicks(streamSymbols, mode === "kite", focus = selected)` (`Analyzer.jsx:168-171`).
   The stream carries the watchlist, the open stock and four indices: `NIFTY 50`, `SENSEX`, `NIFTY BANK`, `INDIA VIX`
   (`Analyzer.jsx:168`).
5. `GET /api/admin/market/quotes[?symbols=<open stock when not on the watchlist>]` at once (`Analyzer.jsx:181-193`); in Kite
   mode it repeats every **5 s** in market hours while the stream is not live, every **15 s** while the stream is live, every
   **60 s** when the market is closed, and at once on live topics `market` and `alerts` (`Analyzer.jsx:196`). In demo mode it is
   read once only (`Analyzer.jsx:194`). A `not_connected` error re-reads the status (`Analyzer.jsx:191`).
6. `merged` = polled quotes with the once-a-second stream snapshot (`live.slow`) laid over them (`Analyzer.jsx:205-209`); this
   object is rebuilt at most once a second and is what `StockView` (`quote={merged[selected]}`) and `DayBoard` receive.
7. `useTabTitle` writes `"<SYMBOL> (NSE) <price> - DrishtiAI"` into `document.title` on every tick (`Analyzer.jsx:212`,
   `useTabTitle.js:9-25`).
8. `StockView` mounts with `key={selected}` (`Analyzer.jsx:314-316`), so opening another stock unmounts and remounts the whole
   stock tree: every hook below starts again from nothing.

**Other requests made by Analyzer itself.** `PUT /api/admin/market/watchlist` with `{symbols}` when "+ Add to watchlist" is
pressed (`Analyzer.jsx:214-219`, wired at `:322`).

**Modes.** `mode = status.mode` is `none`, `demo` or `kite` (`Analyzer.jsx:121`). `none` shows a static feature list
(`Analyzer.jsx:279-308`); switching between `demo` and `kite` drops the ad-hoc pick (`Analyzer.jsx:126-131`). The market strip
(`MarketStrip`, reader 14) is drawn only in `kite` mode (`Analyzer.jsx:277`).

**Closed market / no stream.** The status line states which feed is in use (`Analyzer.jsx:232-236`); when the stream is not
live the polled quote time is printed (`Analyzer.jsx:257`).

### 3.2 liveTicks.js — how live prices reach the cards

- **One hub per page.** `createHub` is called once at module load (`liveTicks.js:191`) with `new EventSource(url)`; when the
  browser has no `EventSource` the hub stays `off`.
- **Who wants what.** Each caller of `useLiveTicks`/`useHubEvent` gets a numeric id (`liveTicks.js:179`, `:216-217`) and calls
  `hub.want(id, symbols, focus, extra)` (`liveTicks.js:172-178`). `want` starts a **60 ms** timer (`liveTicks.js:57`, `:177`)
  after which `sync` unions all symbols, takes the last non-empty `focus`, and ORs the `scan`/`events` flags
  (`liveTicks.js:138-149`).
- **One connection.** `sync` leaves an open stream alone when it already carries every wanted symbol, the same focus and the
  scan flag (`liveTicks.js:157`); otherwise it closes it and opens
  `GET /api/admin/market/stream?symbols=<comma list>[&focus=<symbol>][&scan=1]` (`liveTicks.js:96-98`). So **every change of the
  open stock (the focus) closes and reopens the SSE connection**.
- **Events on the stream.** `tick` → JSON `{s, last, change, changePct, high, low, avgPrice, bid, ask, time, depth, flow, …}`
  is stored under `d.s` (`liveTicks.js:109-117`); `status` → `{state, reason}`; any state other than `live` clears the store,
  and `off`/`denied` drops the connection (`liveTicks.js:118-129`); `alert` and `scan` are named events whose newest payload is
  kept for late listeners (`liveTicks.js:63-66`, `:84-94`). `onerror` clears the store and reports `connecting`
  (`liveTicks.js:130-135`); the browser reconnects by itself.
- **The store.** `createStore` keeps a `Map` symbol → newest tick, a per-symbol subscriber set and a version counter
  (`liveTicks.js:16-47`). `set` notifies only that symbol's subscribers (`liveTicks.js:25-29`).
- **Two speeds.** (1) `useTick(symbol)` subscribes one component to one symbol through `useSyncExternalStore`
  (`liveTicks.js:197-203`) — it re-renders on every tick of that symbol. The store is passed down by
  `TickContext.Provider value={live.store}` (`Analyzer.jsx:239`). (2) `useLiveTicks` returns `slow`, a full snapshot copied
  **once a second** when the version changed (`liveTicks.js:232-246`); `Analyzer` merges it over the polled quotes
  (`Analyzer.jsx:205-209`), so `Analyzer`, `StockView` and every non-memoised child re-render about once a second while ticks
  flow.
- **Failure.** When the stream is not live the store is empty, `useTick` returns `null`, and every label falls back to the
  polled quote (`liveTicks.js:122-123`, `StockView.jsx:210-213`).
- **Verified in this run (full read of `liveTicks.js`, its test, and the server route).**
  - *Who shares the hub.* `useLiveTicks` is called from `Analyzer.jsx:171`, `MarketStrip.jsx:209`, `MarketBoard.jsx:241`, `Advisor.jsx:748`, `FirstSight.jsx:64`,
    `live/prices.jsx:14`, `ChartPage.jsx:106`, `DayPicks.jsx:480`, `NowView.jsx:119`, `AlertsContext.jsx:63`, `Account.jsx:498`, `WatchlistPage.jsx:366`; `useHubEvent("alert", true)`
    in `AlertsContext.jsx:54` and `useScanFeed(true)` in `LiveScanner.jsx:308`. Because a page renders only some of these, the open stream carries the union of the
    symbols of the pages mounted now.
  - *Debounce.* `want` arms a **60 ms** timer only if none is armed (`liveTicks.js:177`); the timer is not restarted by later calls, so a burst of requests is
    answered by one `sync` at the first call plus 60 ms.
  - *Reconnect rule* (`sync`, `:150-158`): nothing wanted and no scan or events flag → close the stream, clear the store, state `off`. An open stream is kept when its
    focus equals the new focus, it already carries the scan flag when one is wanted, and it contains every wanted symbol; so **shrinking** the list never reconnects, but
    **adding a symbol, changing the focus (including focus becoming empty), or newly wanting the scan feed** does. Each reconnect closes the old `EventSource` and opens a
    new one; while the state is already `live` it does not say `connecting` and the store is not cleared, so prices stay on screen (`:107-108`, test lines 60-67). A
    late event from a closed stream is ignored by the `es !== source` guard (`:86`, `:110`, `:119`, `:131`).
  - *Focus.* `focus` is the last non-empty focus in the order the callers were first registered (`:146`), so with several pages mounted the one that registered **last** wins; the
    order book (`depth`) and order-flow (`flow`) fields only travel for that one focus symbol (comment `:208-209`).
  - *Server side, which sets the limits* (`server/market/routes.js:153-216`): the query list is upper-cased, filtered by `SYMBOL_RE` and **cut to the first 80 symbols**
    (`:154`) — a union larger than 80 silently loses the rest; the response sends `retry: 3000` (browser reconnects after 3 s, `:162`), a keep-alive comment every
    **15 s** (`:196`), ticks are **batched per symbol and flushed every 100 ms** (`:192-193`, so at most ten messages a second per symbol), ticks are dropped when more than
    1 MB is waiting to be written and the stream is ended past 4 MB (`:170-183`); the events `alert` (from `market.events`) and, with `scan=1`, `scan` use the same connection
    (`:197-201`). Route guard: `requireAdmin`. The route does not limit how many streams one user may open.
  - *Browser limit.* The header comment explains why there is one hub: a browser allows about six HTTP/1.1 connections per site and every stream used to hold one for ever
    (`liveTicks.js:8-12`).
  - *The "slow" snapshot.* Each `useLiveTicks` caller has its own 1 s `setInterval` (`:238-244`). It compares the store's version counter and, only if it changed, copies the
    whole map with `Object.fromEntries` (every symbol's full tick, including `depth`). When `enabled` is false `slow` is reset to `{}`. When the store is cleared the version
    changes, so `slow` becomes empty within a second. `Analyzer` is therefore re-rendered about once a second during the session.
  - *What is not in a tick.* The tick shape is whatever the server sends (`server/market` stream); this file reads only `d.s` (`:113`). The browser does not time-stamp ticks, so
    a tick that arrives late is shown as if fresh; only the `status` event (`live`, `down`, `off`, `denied`, `idle`, `connecting`) tells the page the feed is not healthy.

### 3.3 useVerdict.js — the desk verdict poll and the call-change alert

- `GET /api/admin/market/verdict/<symbol>` on mount (`useVerdict.js:75`, `:102`); the last answer from the `peek` cache (60 s) is
  shown at once (`useVerdict.js:73-74`).
- In Kite mode it repeats every **2 000 ms** while `status.marketHours` is true, every **5 minutes** otherwise, and at once on
  the live topic `market` (`useVerdict.js:104-108`). A poll is skipped while the previous one is still in flight
  (`useVerdict.js:69`). Note: `StockView.jsx:392` still says "every 5 s".
- **Call-change log and alert.** After every answer the hook compares `day.state` with the previous one; a change pushes
  `{at, from, to, state, side, headline, price}` to a log capped at 25 entries (`useVerdict.js:79-84`) and, if alerts are on,
  plays a two-beep 880 Hz tone (`useVerdict.js:25-46`) and shows a browser notification with tag `vpt-desk`
  (`useVerdict.js:48-54`, `:85-88`).
- The alert switch is `localStorage["vpt.desk.alerts"]` = `"1"`/`"0"` (`useVerdict.js:9`, `:17-23`, `:110-128`); switching it on
  beeps once and asks for notification permission.
- Labels: `callLabel`, `callTone`, `callActive` map `day.state` (`long`, `short`, `wait-long`, `wait-short`, `wait`,
  `no-trade`) to words and colours (`useVerdict.js:10-15`).
- Failure: a failed first read shows the error; a failed refresh keeps the old data and sets `refreshError`
  (`useVerdict.js:91`).

### 3.4 tripwires.js and useTripwires.js — level alerts on every tick

- `wiresFrom(verdict)` (`tripwires.js:12-30`) builds the list of levels ("wires") from the newest verdict: the plan's stop and
  each target (only while the call is `long` or `short`), the long and short triggers (only when `day.triggers.rangeSet` and the
  state is not `no-trade`; the trigger of the side already in play is left out), VWAP (`day.movement.vwap`) and the ladder rows
  labelled exactly "Previous day high" / "Previous day low". ATR comes from `v.movement.atr` (`tripwires.js:29`) — note this
  reads `v.movement`, not `v.day.movement` (see observation d-3).
- `useTripwires` subscribes to the open stock in the tick store (`useTripwires.js:23-49`). The first tick only stores the
  price and the day's high/low; each later tick calls `checkWires(cfg, prev, tick, memo, Date.now())`.
- `checkWires` (`tripwires.js:40-98`), for a move from `prev` to `last`:
  - crossing up = `prev < level && last >= level`; crossing down = `prev > level && last <= level` (`tripwires.js:56-57`);
  - VWAP uses the tick's own `avgPrice` when present instead of the polled VWAP (`tripwires.js:55`);
  - stop broken (long: down-cross; short: up-cross): urgent, asks for a verdict refresh, quiet for 60 s
    (`tripwires.js:59-62`);
  - target reached: urgent, no refresh, quiet for 300 s (`tripwires.js:63-66`);
  - trigger crossed: urgent, refresh, quiet 30 s; crossed back: not urgent, refresh, quiet 30 s (`tripwires.js:67-74`);
  - VWAP crossed: not urgent, refresh, quiet 20 s (`tripwires.js:75-76`);
  - previous-day high/low crossed: not urgent, no refresh, quiet 60 s (`tripwires.js:77-79`);
  - "closing in" warning for a stop or trigger when the distance ≤ `band`, where
    `band = max(0.05, atr × 0.08)` or, without ATR, `max(0.05, last × 0.001)` (`tripwires.js:51`); it re-arms once the distance
    exceeds `2 × band`; quiet 45 s (`tripwires.js:82-89`);
  - new day high / low when `tick.high`/`tick.low` passes the remembered value: quiet 60 s (`tripwires.js:93-96`).
- Events are kept newest first, capped at 40 (`useTripwires.js:41`). An urgent event beeps and notifies when alerts are on
  (`useTripwires.js:42-46`); any event with `refresh` calls `verdict.reload` at once (`useTripwires.js:47`), which adds a verdict
  request on top of the 2 s poll.

### 3.5 useCopilot.js, copilotTriggers.js, Copilot.jsx — the live AI co-pilot

- **Reading the view (free).** `GET /api/admin/ai/live/<symbol>` on mount / symbol change (`useCopilot.js:68-79`) and again
  whenever the shared AI status changes (version, provider, model, configured) (`useCopilot.js:50-65`).
- **Asking (spends AI).** `POST /api/admin/ai/live/<symbol>` with body `{reason, event}` (`useCopilot.js:81-110`). Reasons:
  `manual` ("Ask now"), `switched-on`, `call-change`, `tripwire`, `weakening`, `refresh` (`copilotTriggers.js:48-56`;
  `flow-flip` has a label but nothing in scope sends it).
- **Switch.** `sessionStorage["vpt.desk.copilot"]` = `"1"`/`"0"` (`useCopilot.js:15-24`, `:180-191`); off by default.
- **What proposes a reading while the switch is on** (`propose`, `useCopilot.js:112-116`, requires on + live + configured + not
  stopped):
  - a new entry in the verdict's call-change log → `call-change` with `"<from> → <to>"` (`useCopilot.js:119-122`);
  - a new **urgent** tripwire event → `tripwire` with its text (`useCopilot.js:124-127`);
  - `day.weakening` turning true → `weakening` with the first early-warning text against the side (`useCopilot.js:129-134`);
  - the switch going on (or the session coming alive) → one `switched-on` (`useCopilot.js:137-146`).
- **The single waiting slot.** `enqueue` (`copilotTriggers.js:13-16`): a real event replaces whatever waits; a timed `refresh`
  never replaces an event.
- **The pump.** Every **3 000 ms** while on (`useCopilot.js:149-172`), `pump` (`copilotTriggers.js:37-46`): drops everything
  when not live / stopped / not configured; discards a trigger older than `STALE_TRIGGER_MS = 120 000` ms
  (`copilotTriggers.js:5`, `:40`); creates a `refresh` when `settings.refreshMin > 0` and the newest reading is at least that
  many minutes old (`copilotTriggers.js:42`); asks only when something waits, nothing is in flight, the tab is not hidden and
  `now >= nextAt` (`copilotTriggers.js:44-45`).
- **Pacing.** After a successful reading `nextAt = now + settings.minGapSec × 1000` (`useCopilot.js:95`); after a `skipped`
  answer `nextAt = now + (waitSec || 5) × 1000` and a non-manual trigger is put back (`useCopilot.js:89-93`); after an error
  `nextAt = now + 30 000` and codes `cap_reached`, `not_configured`, `not_asked` stop the pump until the switch is toggled
  (`useCopilot.js:99-103`, `:188`). The server has the last word on gap and daily cap (comment `useCopilot.js:7`).
- **Age of the reading.** `readAgeMs` = (server `view.now` − newest read `at`) + (page clock now − page clock when the view
  arrived) (`copilotTriggers.js:25-30`); a 5 s interval redraws the "… ago" label (`useCopilot.js:175-178`).
- **Copilot.jsx** prints the server's view: bias (`up`/`down`/`unclear`), headline, confidence, agreement with the engine, time,
  price, reason, reading, what changed, watch list, caution, whether it saw the order book / 1-minute tape, the 10-minute
  score (`Copilot.jsx:85-123`), today's usage `used of cap` and tokens = `inputTokens + outputTokens` (browser sum,
  `Copilot.jsx:143`), the record (today and all-time counts, `Copilot.jsx:145-152`) and up to 8 earlier readings
  (`Copilot.jsx:64`, `:154-174`). The text "Too few to tell skill from luck" appears when `allTime.scored < 30`
  (`Copilot.jsx:151`). No model picker: the card links to the AI page when no key is set (`Copilot.jsx:48-58`).

### 3.6 useTape.js — the 1-minute / 5-minute tape

`GET /api/admin/market/tape/<symbol>?interval=<1|5>` (`useTape.js:29`), once when enabled, then every **10 000 ms** while
`polling` is true and on live topic `market` (`useTape.js:37`). A request in flight blocks the next (`useTape.js:26`). In
`StockView` it is enabled only for the 1-minute chart mode: `useTape(symbol, 1, live && chartMode === "m1", marketHours)`
(`StockView.jsx:290`). On error the old data is kept and the message shown (`useTape.js:31`).

### 3.7 useTabTitle.js, format.js, theme.js

- `tabTitle(symbol, last)` = `"<symbol> (NSE) <last to 2 decimals, trailing zeros dropped> - <BRAND.name>"`
  (`useTabTitle.js:9-12`); `useTabTitle` subscribes to the tick store and sets `document.title` on every tick, also in a
  background tab (`useTabTitle.js:15-25`); on unmount or symbol change the title returns to the brand name
  (`useTabTitle.js:27-32`).
- `format.js`: `num` (en-IN grouping, fixed decimals, "—" for non-numbers, `format.js:5-6`), `inr` (`:8`), `pct` (sign +
  `toFixed`, `:10`), `signed` (`:12`), `compact` (≥1e7 → "Cr", ≥1e5 → "L", ≥1e3 → "K", `:15-22`), `tone` (`:24`), `day`
  (date printed in UTC so the viewer's zone cannot shift it, `:27-31`), `when` and `clock` (**viewer's local time zone**, not
  IST, `:33-36`).
- `theme.js`: `useDeskTheme()` returns `[theme, toggle]`; the choice lives in `localStorage["vpt.desk.theme"]` (default
  `dark`, `theme.js:7-17`) and is written to the attribute `data-desk` on the `.adm` element while at least one user of the
  hook is mounted (`theme.js:23-28`, `:41-57`).

### 3.8 AheadCard.jsx — early calls (trend, reversal, carry-on, momentum)

- **Data.** `useAhead(symbol)` reads `GET /api/admin/market/ahead/<symbol>` on mount (peek cache 60 s), then every **30 s** while
  visible and on live topics `ahead` and `horizon` (`AheadCard.jsx:27-50`). `StockView` calls it once and passes the state to
  both the head chip and the card (`StockView.jsx:276`, `:621`), so the card itself does not fetch (`AheadCard.jsx:301`).
- **Shows.** Header chip "UP-MOVE ON / DOWN-MOVE ON / NO MOVE ON" with the last-15-minute change `move.pct15` and the usual
  15-minute move `move.usual15Pct` (`AheadCard.jsx:318-322`); the anchor bar time (`:325`); one column per horizon
  (`d.horizons`, 5 and 15 minutes) with Trend (`h.trend.word`, `h.trend.p`, `h.trend.pct`), Reversal and Carry-on
  (`h.reversal`, `h.follow`: tier, probability `p`, usual rate `usual`, `proven`), Momentum (`h.momentum.state`, `big`/`calm`),
  the sentence `h.read` and up to 4 reasons (`AheadCard.jsx:85-145`). All of these are server fields.
- **The check.** Per-stock and all-stock counts `said`/`came` per call kind and horizon (`AheadCard.jsx:147-199`); details
  show the learning table (`Proof`, `:202-255`) and the last checked calls (`Last`, `:257-298`).
- **Browser calculations.** (1) `rate = x.came / x.said` printed as a whole percent (`AheadCard.jsx:150`, `pc` at `:21`) — the
  server sends `saidRate` for the learning table (`:228`) but the live check line recomputes the ratio in the page. (2) Meter
  widths `at(x) = round(clamp(x×100, 0, 100) × 10) / 10`, minimum width 2% (`AheadCard.jsx:55-56`). (3) Percent formatting
  `Math.round(x × 100)` (`:21`). No other arithmetic.
- **`AheadBoard`** (used in Research, not on the Desk): `GET /api/admin/market/ahead` on mount, every **20 s** and on topic
  `ahead` (`AheadCard.jsx:371-379`); superadmin-only buttons `POST /api/admin/market/ahead/train` and
  `POST /api/admin/market/ahead/learn` (`AheadCard.jsx:408-417`; the role test is `user.role === "superadmin"` in the page,
  `:368`).
- **Times.** `clock` and `day` here format in the **viewer's local zone** (`AheadCard.jsx:19-20`), unlike `format.js` `day`.

### 3.9 AiBrain.jsx — the AI strip (AI Live, AI Research, intraday plan, options, predicted open, playbook)

- **Mounted** by `StockView.jsx:572` with `foldable`; the fold state is `localStorage["vpt.desk.brain"]` = `open`/`closed`,
  closed by default (`AiBrain.jsx:472-479`, `:491-501`). All hooks run whether the card is folded or not.
- **Requests on mount, per stock** (with `only = null`, the Desk case):
  1. `GET /api/admin/ai/ensemble/live/<symbol>` — last finished AI Live run (`AiBrain.jsx:45`, `:510`);
  2. `GET /api/admin/ai/ensemble/research/<symbol>` — last finished AI Research run (`:511`);
  3. `GET /api/admin/ai/pulse/<symbol>` — the desk's arithmetic for the next 30 minutes ("Live Pulse"); re-read every
     **20 s** only while `live && marketHours`, and on topics `ai`, `market` (`AiBrain.jsx:84-89`, `:512`). The timer runs even
     when inactive; it just does nothing (`:89`);
  4. `GET /api/admin/ai/outlook/<symbol>` — the next-session outlook; re-read every **300 s** and on topics `ai`, `market`
     (`:513`). Because the `market` topic is published often during the session (inferred; reader of `server/live.js` to
     confirm), both floors may be re-read far more often than their timers say, limited by the 800 ms gap in
     `src/admin/visible.js:13`;
  5. `useIntradayPlan`, `useOptionChain`, `useOpenForecast`, `usePlaybook` (`AiBrain.jsx:514-520`) — these hooks live in
     reader 14's files (`IntradayPlan.jsx`, `OptionChain.jsx`, `OpenForecast.jsx`) and in `../autopilot/useAutopilot`.
- **AI buttons.** "AI Live" (`AiBrain.jsx:550-553`) and "AI Research" (`:554-557`) call `press(kind)` → `useRun.start`:
  `POST /api/admin/ai/ensemble/<live|research>/<symbol>` with **no body** (`AiBrain.jsx:62-72`), then
  `GET /api/admin/ai/ensemble/job/<id>` after 700 ms and every **1 200 ms** until `finishedAt` (`AiBrain.jsx:53-61`, `:68`).
  "AI Live" is disabled without the Kite connection (`:550`).
- **What the pane shows** (`Pane`, `AiBrain.jsx:266-386`): the call word, headline, score bar, agreement %, gates, notes, the
  user's position and advice (`det.you`), long and short plans (entry/trigger, stop, two targets, risk per share and %,
  size by risk), the expected range (30 minutes or next session), pivots, gap note, scenarios, dissent, the list of analysts
  with each one's bias/confidence/time taken, the evidence list with weights, tokens used. All numbers are server fields.
  When no AI run exists the desk arithmetic is shown as `mode: "engine-only"` (`AiBrain.jsx:273`).
- **Browser calculations.** Score-bar position `at = clamp((score + 100) / 2, 0, 100)` % (`AiBrain.jsx:99`); evidence bar width
  `|vote| × 50` % (`:168`); "stale" flag when a live AI run is older than **30 minutes** by the page's clock
  (`Date.now() − Date.parse(r.at) > 30 × 60000`, `:272`); "ago" label (`:27-30`); token total `inputTokens + outputTokens`
  (`:31`); count of answered analysts (`:183`, `:298`); "median of n+1 reads" label (`:121`).
- **Settings panel (gear, `AiBrain.jsx:596-598`, `Settings` `:389-468`).** `GET /api/admin/ai/ensemble/status`;
  `PUT /api/admin/ai/ensemble/settings` on **every change event** with `{usePaid}`, `{paidDailyCap}` (0–500) or
  `{deadlineSec}` (20–180) (`:399-402`, `:416-428`) — typing a number sends one request per keystroke. It shows the lead model's
  name and company ("picked on the AI page"), the fallbacks, AI runs today, and each analyst's record (right / wrong / flat /
  accuracy / weight). **There is no model picker here**: the model is chosen on the AI page.

### 3.10 AiPanel.jsx — the "AI strategist" tab

Mounted only when the "AI strategist" tab is open (`StockView.jsx:610`).

- **On mount:** `loadAiStatus()` (shared AI status, in `src/admin/aiStatus.js`) and
  `GET /api/admin/ai/journal?symbol=<symbol>` (`AiPanel.jsx:407-425`); the `News` section reads
  `GET /api/admin/ai/news/<symbol>` (`AiPanel.jsx:269-283`).
- **AI controls:**
  - "Build strategy for <symbol>" (`AiPanel.jsx:522-524`) → `POST /api/admin/ai/strategy/<symbol>` body `{horizon}` where
    horizon is `intraday` (default), `swing` or `both` (`AiPanel.jsx:18-22`, `:398`, `:427-438`);
  - "Check the news on <symbol>" / "Check again" (`AiPanel.jsx:306-308`) → `POST /api/admin/ai/news/<symbol>` body
    `{refresh: <true when a note already exists>}` (`:285-292`);
  - "Score outcomes & learn" (`AiPanel.jsx:544-546`) → `POST /api/admin/ai/review` with no body (`:440-453`);
  - skills file: `GET /api/admin/ai/skills` when the details element is opened (`:455-463`, `:613`),
    `PUT /api/admin/ai/skills` body `{text}` (`:466`), `POST /api/admin/ai/skills/reset` (`:466`). The page prints a
    24 000-character limit (`:640`) but does not enforce it.
- **Model picker:** none. The heading prints `status.providerName · status.modelName` (`AiPanel.jsx:502`); with no key it links
  to the AI page (`:489-491`).
- **Shows:** stance, confidence, summary, per-horizon plans with entry type, entry, stop, targets, risk per share and %,
  reward-to-risk, the desk's mechanical checks with pass/fail, notes, the scored outcome in R (`AiPanel.jsx:28-104`),
  evidence, risks, "what would change its mind", skills applied, knowledge-base checks, model and token counts
  (`:106-172`); the record for this stock and for all stocks, the record by model, and the list of saved plans (`:535-610`).
  Every number is a server field; the page only formats (`rText`, `:26`).
- **Text that can disagree with the code:** the "off" card names "Claude Sonnet 5.5" as the default model (`AiPanel.jsx:494`)
  — a hard-coded name in the page.

### 3.11 BacktestPanel.jsx — the "Backtest" tab

- `GET /api/admin/market/backtest/<symbol>?cost=<0|0.15|0.3|0.5|1>` on mount and whenever the cost select changes
  (`BacktestPanel.jsx:32-43`, options at `:73-77`, default `0.3`); picking a row adds
  `GET /api/admin/market/backtest/<symbol>?strategy=<id>&cost=<cost>` (`:45-55`).
- **Shows** per setup: trades, win rate, average win / loss, expectancy per trade, profit factor, CAGR and whether it beat buy
  and hold, max drawdown, exposure, reliability (`BacktestPanel.jsx:114-141`); for the picked setup the equity curve, final
  equity, worst losing streak, average hold, an open position, and every trade newest first (`:150-200`).
- **Browser calculations.** Only the equity-curve drawing: `x(i) = i / max(1, n−1) × 1000`,
  `y(v) = 8 + (hi − v) / (hi − lo || 1) × 164` with `lo = min(values, 1)`, `hi = max(values, 1)` (`BacktestPanel.jsx:9-16`);
  the "beat hold / below hold" word compares `cagrPct > buyHoldCagrPct` (`:132`). `Math.min(...vals)` spreads the whole
  equity array into arguments (`:11-12`), which fails for very long arrays (over roughly 100 000 points; not reachable with
  ~10 years of daily bars).

### 3.12 Behaviour.jsx — the "Behaviour & AI" tab

- `GET /api/admin/market/behaviour/<symbol>` on mount (peek cache 30 minutes) and `?refresh=1` on the Refresh button
  (`Behaviour.jsx:185-196`, `:231`); "Learn whole watchlist" → `POST /api/admin/market/behaviour/learn` body `{}`
  (`:197-206`, `:234`).
- **Shows (all server fields):** trend now, sessions in it and the 50-day slope; swing pattern; 52-week position; ATR % against
  its one-year average and regime; current and worst drawdown; share of up days with average up and down day
  (`Behaviour.jsx:242-249`); changes over 1D/1W/1M/3M/6M/1Y (`:251-257`); trend phases bar; habit sentences; swing support
  and resistance with touch counts; weekday table; the 14 newest "notable days" (`:324-332`).
- **Browser calculation:** `total = Σ phases.days` (`Behaviour.jsx:30`); nothing else.
- **`DecisionCard` (AI control).** `GET /api/admin/ai/decision/<symbol>` on mount (`Behaviour.jsx:53-61`); button "Get AI
  decision" / "Decide again" (`:81-83`) → `POST /api/admin/ai/decision/<symbol>` body `{}` (`:62-72`). Disabled without an AI
  key. It prints the model name the server stored (`d.model`, `:95`). No model picker.
- It also mounts `EdgeCard` from `../advisor/EdgeCard` (measured odds; another reader) (`Behaviour.jsx:215`, `:270`).

### 3.13 ConnectPanel.jsx — the Zerodha connection button and dialog

- Props `status`, `flash`, `onStatus`, `startOpen` (`ConnectPanel.jsx:24`). It makes **no read of its own**; the status comes from `Analyzer`.
- Button label: `Live` (kite), `Demo data`, `Log in` (key saved, not logged in), `Connect` (`ConnectPanel.jsx:61-63`). The dialog opens by
  itself only when `startOpen` is set or the Kite login round trip ended in a failure (`flash.kind !== "ok"`, `:29`); a good login only shows a
  6 s snack (`:30-32`). The dialog is drawn into the `.adm` root with a portal (`:17-22`, `:36-38`).
- **Requests (all on a click):** `PUT /api/admin/market/kite` `{apiKey, apiSecret}` (save the Kite Connect key, `:58`); a plain link to
  `GET /api/admin/market/kite/login` (starts the Zerodha login, `:152`); `PUT /api/admin/market/demo` `{on}` (`:157`);
  `POST /api/admin/market/kite/disconnect` (`:162`). Each returns a new status that is passed to `onStatus`.
- The key and secret are typed into two `autoComplete="off"` / `new-password` inputs (`:215-220`); the secret field is cleared after the save
  (`:58`). Nothing is stored in the browser. Text on screen says a Kite session ends every morning at 6 AM and that the paid Connect plan costs
  "₹500 a month at the time of writing" (`:141`, `:191`) — a hard-coded price that can go stale.

### 3.14 DayBoard.jsx — the day board (session, market, radar, checklist)

Mounted from `Analyzer.jsx` (see 3.1) with `status`, merged `quotes`, `symbols`, and `onPick`. Four cards:

1. **Session card.** `sessionNow(p, marketHours)` (`DayBoard.jsx:49-61`) is a **browser calculation** from the exchange clock
   (`useExchangeNow(60000)`, `:257`, converted to IST by adding 5.5 h, `:17-23`). Zones are hard-coded minutes since midnight (`:28-35`):
   Opening noise 9:15–9:30, Prime 9:30–11:30, Midday lull 11:30–13:30, Afternoon 13:30–14:45, Wind-down 14:45–15:20, Square-off 15:20–15:30.
   `marketHours` from the server decides whether the day is "open"; before 9:15 on a weekday from 9:00 it says "Pre-open" (`:55`); otherwise
   "Market closed" with the next session "today", "tomorrow" or "Monday" computed from the weekday only — **exchange holidays are not
   considered** (the text says "holidays aside", `:60`). The static warning says Zerodha squares off at 3:12 PM for F&O stocks and 3:25 PM for the
   rest (`:89`) — fixed text, shown while `now.min < 15:00`.
2. **Market card.** `GET /api/admin/market/context` when `status.mode === "kite"`, every **30 s** in market hours and **120 s** otherwise, and on
   live topic `market` (`DayBoard.jsx:262-278`). Server fields: `tide.label/score/live`, `vix.last/changePct/level`, `breadth.up/down`. Browser
   rule: the tone is `up` when `tide.score >= 30`, `down` when `<= -30`, else flat (`:97`). A rising VIX is coloured as "down" (`:114`).
3. **Radar card.** `radarPicks(symbols, quotes, 3)` (`:136-143`) scores each watchlist symbol with `radarScore` (3.18) against `quotes["NIFTY 50"]`;
   "strong" = score ≥ 25 (top 3), "weak" = score ≤ −25 (bottom 3). Needs the Kite mode (`live`). It reads only the already-merged quotes: no request.
4. **Checklist card.** Five fixed questions ticked by hand (`CHECKS`, `:179-185`), stored in `localStorage["dkb-checks"]` as `{date, done[]}`; a
   new IST date starts clean (`:187-201`). A sixth, automatic line says whether now is a "Good time of day" (prime or afternoon zone), "Careful" (other
   open zones) or "The market is closed" (`:215-234`). It advises nothing; nothing is sent to the server.

### 3.15 Debrief.jsx, DebriefCharts.jsx, DebriefGuide.jsx, debriefMath.js — the Day debrief

- **Where it is mounted:** reader 14's `StockView`/the Debrief route (not in scope); the component takes an optional `onOpen(symbol)`.
- **Requests.** `GET /api/admin/market/scorecard?cost=<0|0.05|0.1|0.2>` on mount and on each cost change (`Debrief.jsx:298-309`, default cost
  `0.1`); `GET /api/admin/ai/debrief` once on mount (`:318-326`). Both are repeated on live topics `analysis`, `market`, `ai` with a minimum gap of
  **5 000 ms** (`:311-316`). There is no timer. The scorecard is **arithmetic on the server** (a replay of the engine's call over 5-minute bars, stop
  first, then 1R target, else square-off; the server code is another reader's). The page states these rules in its text (`:567-570`): a bar that
  touches both stop and target counts as a stop; a gap through the stop fills at the bar's open; one trade at a time per stock; only the first
  **15** watchlist stocks are replayed (text at `:410`, `data.skipped`).
- **AI controls.** (1) "Write the debrief" / "Write it again" → `POST /api/admin/ai/debrief` body `{refresh: <true when a debrief already exists for
  the shown day>, cost: <number>}` (`Debrief.jsx:338-349`, `:527-529`); the button is shown only when AI is configured (from `useAiStatus`), else a
  link to the AI page (`:530-534`). (2) "Add to the skills file" per lesson → `POST /api/admin/ai/debrief/<id>/lesson` body `{index}`
  (`:350-360`, `:264`). No model picker; the model name printed is the server-stored `d.model` through `modelName(aiNow, d.model)` (`:194`).
- **Server fields shown:** `totals` (calls, target, stop, squareOff, flip, open, grossR, costR, netR, deepestDipR), per-row `summary`, `day`, `trades`
  (entry, stop, target, exit, `r`, `costR`, `netR`, `why`, `phase`, `withDaily`, `score`), `steps` (the 5-minute closes with the engine state),
  `curve` (running total after each ended call). Every figure in the tiles comes from the server.
- **Browser calculations.** `max = max |summary.netR|` over available rows for the bar scale (`Debrief.jsx:330`); `fmtR(x) = sign + |x|.toFixed(2) + " R"`
  with a true minus sign, "—" when not a number (`debriefMath.js:29`); `rAxis(values, 4)` makes a y-axis that always contains 0: flat days get at least
  −0.5…+0.5, the step is the first of 1, 2, 2.5, 5, 10 × 10^floor(log10(range/4)) that is ≥ range/4, bounds rounded out to the step
  (`debriefMath.js:35-51`); `stepLine` (flat until a call ends, then a jump, from the open at 0, `:58-62`); `lanes` (long/short × play/wait stretches;
  what is said at one 5-minute close stands to the next, the last stands for 5 minutes, `:69-83`); `nearest` (pointer to the closest time, `:86-97`).
  `NetBar` bar width = `min(1, |value|/max) × 50` % either side of centre (`DebriefCharts.jsx:139-141`). `RunningTotal` x = time between 9:15 and 15:30
  (`OPEN_MIN`, `CLOSE_MIN` from `tapeAxis.js`) mapped to the plot width; `ReplayStrip` pads the price scale by 8 % of the range (`:177`). A stop or
  target mark is drawn 2.5 minutes after the bar's close time because the touch is inside the bar (`:193`).
- **Layout.** `useCols()` returns 6 / 4 / 3 table columns at the media widths 760 px and 560 px (`Debrief.jsx:47-61`); unused columns are not rendered.
  `usePageTab("debrief", ...)` keeps the active tab (`:296`); the cost choice is page state only. `localStorage["vpt.debrief.guide"]` holds the
  open/closed state of `DebriefGuide` (`DebriefGuide.jsx:6-24`). `DebriefGuide` is static text with a worked example (SBIN at ₹800, stop ₹796,
  0.1 % cost = 0.2 R).
- **Look-ahead note.** The page text says the replay "uses the daily picture as it stood at the previous close" (`Debrief.jsx:573`); whether the
  server really honours that is for the server reader.

### 3.16 DeskGlance.jsx and DeskTopVisuals.jsx — first-sight panel and small visuals

- `DeskGlance` asks the server for nothing: it receives the daily analysis `a`, the verdict `v`, the intraday read, the quote and prices from
  `StockView` (`DeskGlance.jsx:153`). A figure that is not known shows "—".
- Call strip (`CallStrip`, `:104-140`): `day.state` words `LONG/SHORT/WAIT/NO TRADE`; entry, stop, risk %, two targets from `day.plan`; when no call is
  live the triggers (`day.triggers`, or `v.intraday.long/short`); `Score` with "needs ±threshold". All server fields. Before 9:45 the morning call strip
  replaces it (`MorningStrip`, `MorningRecap` from `MorningCall.jsx`, reader 14).
- Each figure is `first(...)` of several sources (`:18`, `:166-182`): e.g. open = quote.open, else live-tape open, else daily bar; VWAP = tape VWAP,
  else intraday VWAP, else quote `avgPrice`; ATR and ATR % from the verdict's `movement`, else daily levels.
- **Browser calculations:** `away(level, price) = (level − price)/price × 100` (`:20`); `place(x, lo, hi)` = clamped `(x − lo)/(hi − lo) × 100` for the day-range and
  52-week bars (`:21`, `:185-186`); VWAP distance `(price − vwap)/vwap × 100` (`:169`); buy share `round(buyQty / (buyQty + sellQty) × 100)` from the
  quote's total pending quantities (`:181-183`); RSI words (≥70 overbought, ≤30 oversold, ≥55 firm, ≤45 soft, `:22`); "1 month vs Nifty" is
  `round(rel.m1 × 10)/10` points; `nearestLevels` picks the smallest swing level or 52-week extreme above and the largest below the price (`:28-43`).
  Everything else is a server field.
- Four groups: Price today, Trend, Momentum, Key levels; on a phone one group at a time behind four buttons (`seg` state, `:154`, `:200-206`).
  Buttons inside call `onTab("overview" | "setups" | "indicators" | "levels")` or `onVerdict`. No AI.
- `DeskTopVisuals.jsx`: `TideMeter` (dot position `clamp((score+100)/2, 0, 100)` %; tone at ±30, `:16-27`), `MoveBar` (width `clamp(|pct|/3 × 50, 2, 50)` %,
  full at ±3 %, `:29-37`), `SectorRing` (a ring of circumference 2π×13; up and down arc lengths proportional to counts, `:39-61`), `RangeMap` (the morning
  call's day range, first 30 minutes and 9:45 band on one price scale padded by 6 %; previous close back-derived as `open.price / (1 + gapPct/100)`, `:64-113`).
  All inputs are props from the market strip and the morning call.

### 3.17 ConsensusCard.jsx, HorizonCard.jsx, EvidenceCard.jsx — the three forecast cards

**Common pattern.** Each file exports a hook (`useConsensus`, `useHorizon`, `useEvidence`) that calls one GET on mount (answer from the `peek` cache if
less than 60 s old), then repeats it every **30 s** while the page is visible and on live topics (below). `StockView` normally calls the hook once and
passes it down as `state`, so the card does not fetch (`state` prop). Failures keep the old data and show the error. These cards print server fields
only; the arithmetic is on the server (`server/consensus.js`, `server/horizon.js`, `server/evidence.js`: other readers).

| Card | API read | Interval / topics | Browser arithmetic |
|---|---|---|---|
| Consensus (`ConsensusCard.jsx:22-45`) | `GET /api/admin/market/consensus/<symbol>` | 30 s; topics `horizon`, `evidence`, `consensus`, `setup` (`:38`) | band bar positions `(v − lo)/span × 100` % where `lo = min(h.low, anchor)`, `hi = max(h.high, anchor)` (`:48-53`); percent formatting (`:15-17`) |
| Horizon (`HorizonCard.jsx:24-47`) | `GET /api/admin/market/horizon/<symbol>` | 30 s; topic `horizon` (`:40`) | SVG path scale `x = pad + m/30 × (W − 2 pad)`, `y` from min/max of band and reach prices (`:50-62`); tone from sign; "strong" calls table sums `bins` with `lo ≥ 0.7` and divides `right / calls` (`:599-608`) |
| Evidence (`EvidenceCard.jsx:35-62`) | `GET /api/admin/market/evidence/<symbol>`; with `announce` also one `POST .../open` per stock opened | 30 s; topics `evidence`, `horizon` (`:55`) | meter width `clamp(p×100, 0, 100)` rounded to 0.1, minimum 2 % (`:67-73`); ladder bar width `qty/max × 100` % (`:178-182`) |

- **ConsensusCard** shows, for 5 and 15 minutes, price, 70 % likely band, "chance of a rise" `pUp`, lean tier, who leads (`blend` or `forecaster`),
  the four inputs (15-minute forecaster, evidence desk, early calls, order book), the refiner (microprice, today's volatility ratio, conformal band, "in
  use / in trial"), the off-form alarm, the record per horizon (`checks`, `days`, `dirAcc` for blend and forecaster) and the weights list
  (`contributions`). `compact` hides the parts. No button spends AI.
- **HorizonCard** shows the 5-minute and 15-minute forecast (price, move %, 70 % band, expected high and low from `head.reach`, chance higher, grade), up to 6
  levels with the chance of touching them within 15 minutes (`p15`) and 30 minutes (`p30`), "why", the order-book flow line (`flow.inUse` says whether it
  is counted), the check (last forecast judged correct/wrong, last-20 count, all-stocks count over 45 days), the accuracy block (live record,
  this stock, tested on history, learning) and a details table. `ForecastChips` (`:303-349`) puts two small chips and the check count in the price
  bar and adds an early-call chip: "turn?" with the reversal probability when its tier is `raised` or `likely`, else "momentum ▲ big.p" when momentum is
  `building`, "momentum ▽ calm.p" when `fading`. **`HorizonBoard`** (Research page, not the Desk): `GET /api/admin/market/horizon` on mount, every **20 s**
  and on topic `horizon`; owner-only buttons `POST /api/admin/market/horizon/train` and `.../learn` (role test `user.role === "superadmin"`, `:503`).
  The tooltip says learning also runs by itself at 3:40 PM (`:559`) — a claim the server reader can confirm.
- **EvidenceCard** shows two calls (5, 15 minutes: lean `UP/DOWN/NO CLEAR LEAN`, `proven` flag with `right`/`n`, rise and fall chance beside their usual
  rate, read sentence, the techniques that pushed it, live readings that moved it), "which comes first within 30 minutes" (a move of `f.movePct` either
  way), a count of leaning techniques, the **AI read**, techniques speaking now, the order book price by price (NSE and BSE, 5 levels), live readings by
  group (Order book, Futures & options, NSE market, BSE, World), indicators and levels, sources not read, and the rule text. `compact` (Research) shows
  only calls, count and AI read. **AI control:** "Ask the AI" → `POST /api/admin/market/evidence/<symbol>/ai` with no body (`EvidenceCard.jsx:225-234`);
  disabled when `!ai.ready`; it displays the server's mode (`off` / `always` / undecided-only), `usedToday` of `perDay` automatic reads, and the record. The
  automatic read is started server-side by the `POST .../open` that the Desk sends when a stock is opened (`announce`, `:51-54`). No model picker.
  **`EvidenceBoard`** (Research): `GET /api/admin/market/evidence` on mount, every **20 s**, topic `evidence`; owner-only `POST .../evidence/train` and
  `.../evidence/learn` (tooltip: also at 3:50 PM). **`usePositionEvidence(positions)`**: `GET /api/admin/market/evidence/positions?list=<SYM:side,...>` on
  mount, every **60 s**, topics `evidence`, `horizon` (`:674-696`) — used by Positions screens; `PositionEvidence` prints one line per position.

### 3.18 radar.js, sessionRows.js, tapeAxis.js — pure browser arithmetic

- **`radarScore(q, nifty)`** (`radar.js:17-30`) — a **browser calculation** from the streamed or polled quote; returns `null` unless `last`, `open` > 0.
  `fromOpen = (last − open)/open × 100`; `index` = the Nifty's own `(last − open)/open × 100` (0 when the Nifty quote is missing); `rel = fromOpen − index`;
  `vwap = (last − avgPrice)/avgPrice × 100` (0 without `avgPrice`); `pos = (last − low)/(high − low)` (0.5 when the range is zero). Score
  `= round( clamp(rel/1, ±1) × 40 + clamp(vwap/0.4, ±1) × 35 + clamp(2·pos − 1, ±1) × 25 )`, range −100…+100. So a stock 1 % better than the Nifty since the open
  earns the full 40 points, 0.4 % above VWAP the full 35, and the top of the day's range the full 25. Note the "since the open" is the exchange
  `open` (9:15 print), not the pre-open price. `radarLabel` says "strong" at ≥ 50 and "weak" at ≤ −50 (`:33`); `DayBoard` uses ±25 (`DayBoard.jsx:142`). `radarOrder` sorts
  symbols by score, unreadable ones last (`:36-47`).
- **`sessionRows(candles)`** (`sessionRows.js:11-41`): per-session change, gap, range % (against the low), where the close sat in the range, volume ÷ a **20-session
  trailing average** (average of the 20 prior sessions; with fewer than 20 prior but at least 5, the average of what exists; before 5 sessions: none), and an
  estimated traded value `volume × (high + low + close)/3`. `summary(rows, 30)` gives the last 30 rows' high, low, return from the first row's previous close,
  up/down days, mean volume and range, best and worst day. `rollUp(rows, "month"|"year")` groups by the first 7 or 4 characters of the date. `toCsv` writes the rows newest
  first. Callers: `SessionHistory.jsx` (reader 14). The "up" count uses `chg > 0`, so unchanged days count in neither up nor down.
- **`tapeAxis.js`**: `OPEN_MIN = 555` (9:15), `CLOSE_MIN = 930` (15:30); `axisFor` (a window of `span` minutes ending a little after the newest bar: lead = max(2 bars, 8 % of the span
  rounded to bars)); `timeLabels` (hour ticks for the full day: 9:15, 10, 11, 12, 1, 2, 3, 3:30, fewer on narrow charts) and `clip`. Note the 12-hour
  labels use no "AM/PM" and `h > 12 ? h − 12 : h` (so 12 stays 12).

### 3.19 GlobalMarkets.jsx — world markets and the NSE forecast

- `useForecast(enabled)` reads `GET /api/admin/ai/forecast` on mount and every **60 s** while visible and on topic `market` (`GlobalMarkets.jsx:22-37`). The
  comment above it ("every five minutes otherwise") does not match the code: there is one fixed 60 s interval. The server field is arithmetic ("no AI is called",
  `:5`).
- `ForecastChip` (`:40-52`): in the market strip, "NSE open" with the expected gap % before the session, "Rest of today" in the session, tone from `lean.word`
  only when `lean.firm`, plus `lean.agreement` % agree.
- `GlobalMarkets` panel: head badge (LEANS UP / DOWN / SIDEWAYS / NO FIRM LEAN, from `f.lean`), tiles (expected open with a low–high band, range for the
  day, measured beta of the Nifty to the S&P 500 with `r2` and `followedPct`, option chain label with PCR, max pain, walls), the cue list with a vote bar
  of width `|vote| × 50` % (`:221`), sectors, a world markets table and cautions. All server fields.
- **Requests / controls.** `GET /api/admin/market/global` once (feed state, `:134-143`). **AI control** (paid, on click): "Read world news" / "Refresh world
  news" → `POST /api/admin/ai/world` body `{refresh: true}` (`:145-156`, `:275`); its tooltip says it uses the paid AI company's tokens. Owner-only (role
  `superadmin`): `PUT /api/admin/market/global/key` `{key}` or `{remove: true}`, and `POST /api/admin/market/global/refresh` (`:61-85`) for the Financial Modeling
  Prep key that feeds overseas indices (a password-type field in its own `autoComplete="off"` form, `:98-106`). The key is never shown again.
- Failure: no forecast shows "Reading the world…" or the error.

### 3.20 FastRead.jsx, ErrorBoundary.jsx, CustomScan.jsx

- `FastRead` prints the server's 1-minute read (`fast`: trend, 9 and 21 EMA, 1/5/15-minute change, RSI, swing structure, volume surge) with words for RSI
  (≥70 overbought, ≤30 oversold, `FastRead.jsx:30`); no fetch, no arithmetic. Used by `VerdictPanel` (reader 14).
- `ErrorBoundary` catches a render error in one panel, logs `[desk] a panel failed to draw` and offers "Try again" (`ErrorBoundary.jsx:7-39`). Its text suggests
  restarting `npm run dev`, a developer hint shown to every user.
- `CustomScan` (Screener page): builds up to **6** conditions of 8 kinds (RSI, price vs SMA/EMA, average crossing, change over N days, near 52-week high or low,
  streak, today's change; `NEW` at `CustomScan.jsx:11-20`, limit at `:147`), 7 presets (`:23-31`), liquidity filter 0/1/5/25/100 Cr traded a day (default 5).
  Requests: `GET /api/admin/market/scans` on mount; `POST /api/admin/market/screener/custom` `{conditions, minTurnover}` on "Scan"; `POST /api/admin/market/scans`
  `{name, conditions}` to save; `DELETE /api/admin/market/scans/<id>`. The matching is on the server. No AI. A number box that is emptied sends `""`
  (`n`, `:33`) to the server.

## 4. Interfaces

Front-end scope only (no server code is in this half). "Visible" polling means `everyVisible(fn, ms, {topics})` from `src/admin/visible.js:20-70`: a timer that
runs only while the tab is visible, catches up at once when the tab is shown again if a beat was missed (`min(ms, 5000)`), and also runs on the named live topics, at most
once per **800 ms** (`GAP`, `visible.js:13`) — a burst of events becomes one call, a hidden tab marks itself "dirty" and refreshes when shown.

### 4.1 Routes, pages and tabs in this half

- No `<Route>` is declared in these files. `Analyzer` is mounted by `StockReport.jsx` (reader 14) for the Desk; `Debrief` by `StockReport.jsx` as the Debrief page; `CustomScan` by `Screener.jsx`;
  `AheadBoard`, `HorizonBoard`, `EvidenceBoard` by the Research pages; `ConsensusCard`, `HorizonCard`, `EvidenceCard`, `AheadCard`, `AiBrain` also by Research and Stock research.
- Desk tabs that mount files of this half (the tab list itself is in `StockView.jsx`): "AI strategist" → `AiPanel`; "Backtest" → `BacktestPanel`; "Behaviour & AI" → `Behaviour`.
  Always-on cards on the Desk: `DeskGlance`, `AiBrain` (foldable), `Copilot`, `ConsensusCard`, `HorizonCard`, `EvidenceCard`, `AheadCard`, `FastRead` (inside `VerdictPanel`), `DayBoard` (under the watchlist,
  fold in `localStorage["vpt.desk.board"]`).
- URL parameters read or written: `s`, `view`, `kite`, `reason` (see 3.1).

### 4.2 Component tree (this half)

`Analyzer` → `ErrorBoundary` → { `ConnectPanel` (portal dialog), `MarketStrip`*, `Watchlist`*, `DayBoard` → { `SessionCard`, `MarketCard`, `RadarCard`, `ChecklistCard` }, `StockView`* (key = symbol)
→ { `DeskGlance` → `MorningStrip`*/`CallStrip`; `AiBrain` → `Pane`, `Settings`; `Copilot`; `ConsensusCard`; `HorizonCard`/`ForecastChips`; `EvidenceCard` → `Call`, `First`, `Row`, `Ladder`, `AiRead`;
`AheadCard`; `AiPanel`; `BacktestPanel`; `Behaviour` → `DecisionCard`, `EdgeCard`*; `VerdictPanel`* → `FastRead` } }. (* = file belongs to reader 14.) `Debrief` → `PageHead`, `PageBar`, `DebriefGuide`,
`PagePart` ×3 → `RunningTotal`, `NetBar`, `ReplayStrip`, `Written`.

### 4.3 State: contexts, hooks and browser storage

| Key / context | Kind | Written by | Meaning |
|---|---|---|---|
| `TickContext` (`liveTicks.js:193`) | React context | provided by `Analyzer.jsx:239` with `live.store` | the tick store for `useTick`, `useTripwires`, `useTabTitle` |
| `vpt.desk.board` | `localStorage` | `Analyzer.jsx:58-66` | day board `closed`/`open` (default open) |
| `vpt.desk.alerts` | `localStorage` | `useVerdict.js:9`, `:114` | `1`/`0` sound + notification on call change and urgent tripwires |
| `vpt.desk.theme` | `localStorage` | `theme.js:7`, `:33` | `dark` (default) / `light`; attribute `data-desk` on `.adm` |
| `vpt.desk.brain` | `localStorage` | `AiBrain.jsx:472-501` | AI strip `open`/`closed` (default closed) |
| `vpt.desk.copilot` | `sessionStorage` | `useCopilot.js:15-24`, `:180-191` | co-pilot switch `1`/`0`; off by default, per browser tab session |
| `dkb-checks` | `localStorage` | `DayBoard.jsx:189`, `:206` | `{date, done[]}` checklist ticks for the IST date |
| `vpt.debrief.guide` | `localStorage` | `DebriefGuide.jsx:6-24` | guide `open`/`closed` |
| `peek(url, ttl)` | in-memory cache in `src/admin/api.js:15` | every hook that seeds state | last answers reused for 30 s to 30 min (status 5 min, verdict/forecasts 60 s, behaviour 30 min) |

### 4.4 Every API call (endpoint · trigger · refresh)

| Endpoint | Method | Made by | Trigger and interval | Live topics |
|---|---|---|---|---|
| `/api/admin/market/status` | GET | `Analyzer.jsx:104` | mount; **5 min** visible | `market` |
| `/api/admin/market/quotes[?symbols=]` | GET | `Analyzer.jsx:182` | mount; market hours **5 s** (no stream) / **15 s** (stream live); closed **60 s**; demo mode once | `market`, `alerts` |
| `/api/admin/market/watchlist` | PUT | `Analyzer.jsx:216` | "Add to watchlist" click | — |
| `/api/admin/market/stream` | SSE GET | `liveTicks.js:98` | whenever the wanted set or focus widens (3.2) | — (is the live channel) |
| `/api/admin/market/verdict/<s>` | GET | `useVerdict.js:75` | mount; **2 s** market hours, **5 min** otherwise; on tripwire refresh | `market` |
| `/api/admin/market/tape/<s>?interval=` | GET | `useTape.js:29` | enabled in 1-minute chart mode; **10 s** while `polling` | `market` |
| `/api/admin/market/ahead/<s>` | GET | `AheadCard.jsx:39` | mount; **30 s** | `ahead`, `horizon` |
| `/api/admin/market/ahead` (+ `/train`, `/learn` POST) | GET/POST | `AheadBoard` | **20 s**; buttons for superadmin | `ahead` |
| `/api/admin/market/consensus/<s>` | GET | `ConsensusCard.jsx:34` | **30 s** | `horizon`, `evidence`, `consensus`, `setup` |
| `/api/admin/market/horizon/<s>` | GET | `HorizonCard.jsx:36` | **30 s** | `horizon` |
| `/api/admin/market/horizon` (+ `/train`, `/learn` POST) | GET/POST | `HorizonBoard` | **20 s**; owner buttons | `horizon` |
| `/api/admin/market/evidence/<s>` | GET | `EvidenceCard.jsx:47` | **30 s** | `evidence`, `horizon` |
| `/api/admin/market/evidence/<s>/open` | POST | `EvidenceCard.jsx:52` | once per stock opened on the Desk (`announce`) | — |
| `/api/admin/market/evidence/<s>/ai` | POST | `EvidenceCard.jsx:229` | "Ask the AI" click | — |
| `/api/admin/market/evidence` (+ `/train`, `/learn`) | GET/POST | `EvidenceBoard` | **20 s**; owner buttons | `evidence` |
| `/api/admin/market/evidence/positions?list=` | GET | `usePositionEvidence` | mount; **60 s** | `evidence`, `horizon` |
| `/api/admin/market/context` | GET | `DayBoard.jsx:269` | **30 s** market hours / **120 s** | `market` |
| `/api/admin/ai/forecast` | GET | `GlobalMarkets.jsx:26` | **60 s** | `market` |
| `/api/admin/market/global` | GET | `GlobalMarkets.jsx:136` | once | — |
| `/api/admin/market/global/key`, `/global/refresh` | PUT / POST | `FeedSettings` | owner clicks | — |
| `/api/admin/ai/world` | POST `{refresh:true}` | `GlobalMarkets.jsx:149` | "Read/Refresh world news" click (paid) | — |
| `/api/admin/ai/live/<s>` | GET / POST `{reason,event}` | `useCopilot.js:62,73,86` | read on mount and AI-status change; POST by switch/pump/"Ask now" | — |
| `/api/admin/ai/ensemble/live|research/<s>` | GET | `AiBrain.jsx:45` | mount | — |
| same, POST (no body) + `/ensemble/job/<id>` GET | | `AiBrain.jsx:66,54` | "AI Live" / "AI Research" click; poll 700 ms then **1.2 s** | — |
| `/api/admin/ai/pulse/<s>` | GET | `AiBrain.jsx:84` | mount; **20 s** if `live && marketHours` | `ai`, `market` |
| `/api/admin/ai/outlook/<s>` | GET | `AiBrain.jsx:84` | mount; **300 s** | `ai`, `market` |
| `/api/admin/ai/ensemble/status` , `/ensemble/settings` | GET / PUT | `AiBrain.jsx:393,400` | gear panel; PUT on every change event | — |
| `/api/admin/ai/journal?symbol=`, `/ai/news/<s>`, `/ai/strategy/<s>`, `/ai/review`, `/ai/skills`(+`/reset`) | GET/POST/PUT | `AiPanel.jsx` | mount / clicks (3.10) | — |
| `/api/admin/market/backtest/<s>?cost=&strategy=` | GET | `BacktestPanel.jsx:37,49` | mount, cost change, row pick | — |
| `/api/admin/market/behaviour/<s>[?refresh=1]`, `/behaviour/learn` | GET / POST | `Behaviour.jsx:190,200` | mount; clicks | — |
| `/api/admin/ai/decision/<s>` | GET / POST `{}` | `Behaviour.jsx:55,66` | mount; click | — |
| `/api/admin/market/scorecard?cost=` | GET | `Debrief.jsx:302` | mount, cost change | `analysis`, `market`, `ai` (gap 5 s) |
| `/api/admin/ai/debrief` (+ `/<id>/lesson`) | GET / POST | `Debrief.jsx:313,320,342,354` | mount; clicks | `analysis`, `market`, `ai` |
| `/api/admin/market/kite` PUT, `/kite/login` link, `/kite/disconnect` POST, `/market/demo` PUT | | `ConnectPanel.jsx` | clicks only | — |
| `/api/admin/market/scans` GET/POST/DELETE, `/screener/custom` POST | | `CustomScan.jsx` | mount; clicks | — |

### 4.5 Every poller and timer (interval list)

| Interval | What | `path:line` |
|---|---|---|
| 60 ms (debounce, once) | hub `sync` after a `want` | `liveTicks.js:57,177` |
| **1 000 ms** | `slow` snapshot of the tick store, one interval per `useLiveTicks` caller | `liveTicks.js:238-244` |
| **2 000 ms** (market hours) / 5 min | verdict | `useVerdict.js:107` |
| 3 000 ms | co-pilot pump | `useCopilot.js:170` |
| 5 000 ms | co-pilot "ago" redraw | `useCopilot.js:176` |
| 5 s / 15 s / 60 s | quotes | `Analyzer.jsx:196` |
| 10 000 ms | 1-minute tape | `useTape.js:37` |
| 20 s | pulse (live, market hours), the Ahead, Horizon and Evidence boards on Research | `AiBrain.jsx:89`, `AheadCard.jsx:377`, `HorizonCard.jsx:512`, `EvidenceCard.jsx:471` |
| 30 s | ahead, consensus, horizon, evidence cards; DayBoard market context in market hours | `AheadCard.jsx:43`, `ConsensusCard.jsx:38`, `HorizonCard.jsx:40`, `EvidenceCard.jsx:55`, `DayBoard.jsx:273` |
| 60 s | forecast (GlobalMarkets), position evidence, DayBoard exchange-clock redraw (once per exchange minute) | `GlobalMarkets.jsx:34`, `EvidenceCard.jsx:689`, `DayBoard.jsx:257` |
| 120 s | DayBoard market context when the market is closed | `DayBoard.jsx:273` |
| 300 s | outlook (AI strip); status re-check | `AiBrain.jsx:89`, `Analyzer.jsx:118` |
| 700 ms then 1 200 ms | AI run job poll | `AiBrain.jsx:57,68` |
| 30 ms | focus the dialog | `ConnectPanel.jsx:92` |

(The two "20 s" and "30 s" rows overlap by design: they are separate hooks. An extra verdict request is added whenever a tripwire says `refresh`, `useTripwires.js:47`.)

## 5. Calculations, indicators, signals, scores and predictions

**What this half calculates itself.** Everything below is in the browser; every other number is a server field (section 3 says which per card).

| Calculation | Formula | Where |
|---|---|---|
| Radar score | `round(clamp(rel,±1)×40 + clamp(vwap/0.4,±1)×35 + clamp(2·pos−1,±1)×25)`; `rel` = % since open minus Nifty % since open; `vwap` = % from `avgPrice`; `pos` = place in the day range | `radar.js:17-30` |
| Radar picks | strong ≥ 25 top 3, weak ≤ −25 bottom 3 | `DayBoard.jsx:136-143` |
| Radar label (other pages) | strong ≥ 50, weak ≤ −50 | `radar.js:33` |
| Session zone | fixed minute table 9:15 / 9:30 / 11:30 / 13:30 / 14:45 / 15:20 / 15:30 | `DayBoard.jsx:28-35` |
| Tripwire levels and bands | cross tests, `band = max(0.05, 0.08·ATR)` or `max(0.05, 0.001·last)`, re-arm at 2·band, quiet times 20–300 s | `tripwires.js:40-98` |
| Co-pilot age | server `now − read.at + (page now − page now when the view arrived)` | `copilotTriggers.js:25-30` |
| Co-pilot pacing | trigger stale after 120 000 ms; gap `minGapSec`; skip wait `waitSec||5`; error 30 s | `copilotTriggers.js:5`, `useCopilot.js:89-103` |
| Day-range / 52-week place | `clamp((x−lo)/(hi−lo)×100, 0, 100)` | `DeskGlance.jsx:21` |
| Distance to level | `(level−price)/price×100` | `DeskGlance.jsx:20` |
| Buy share | `round(buyQty/(buyQty+sellQty)×100)` | `DeskGlance.jsx:183` |
| Score-bar position (AI strip) | `clamp((score+100)/2, 0, 100)` % | `AiBrain.jsx:99` |
| AI-run "stale" | newest live AI run older than 30 min on the page clock | `AiBrain.jsx:272` |
| Debrief axis and bars | `rAxis` (round-number step 1/2/2.5/5/10×10^k), `NetBar` width `min(1,|v|/max)×50` % | `debriefMath.js:35-51`, `DebriefCharts.jsx:139-141` |
| Daily rows | gap, range, close-in-range, volume ÷ 20-session trailing mean, value ≈ vol × (H+L+C)/3 | `sessionRows.js:11-41` |
| Early-call rate | `came / said` per kind and horizon | `AheadCard.jsx:150` |
| Backtest curve scale | `y = 8 + (hi − v)/(hi − lo || 1) × 164` | `BacktestPanel.jsx:9-16` |

**Scoring, calibration and backtesting.** None of the scoring is done here. The cards print records measured by the server: horizon forecast "check" (last 20 and 45-day counts,
`HorizonCard.jsx:149-176`), consensus record per horizon with "blend proven / in trial" (`ConsensusCard.jsx:78-86`), evidence "proven" per lean and per technique with a verdict word
(`EvidenceCard.jsx:27`, `:121-127`), early-call check counts, co-pilot record (needs ≥ 30 scored readings before it stops saying "too few to tell skill from luck", `Copilot.jsx:151`), AI strategist
outcomes in R and the analysts' record in the AI strip. The debrief replays the live call with the engine's own rules and costs `0 / 0.05 / 0.1 / 0.2` % of position value (`Debrief.jsx:34-39`); R is the distance entry to stop.

**Determinism and time handling.**
- `Date.now()` is used for: tripwire quiet times and event stamps (`useTripwires.js:38`), co-pilot pacing (`useCopilot.js`), verdict log, AI stale flag (`AiBrain.jsx:272`). It is not the exchange clock; the exchange clock
  (`exchangeNow`, `useExchangeNow`) is used only by `DayBoard` (`DayBoard.jsx:12,20,257`). No `Math.random` appears in this half (searched `Math.random` in the scope; none read).
- IST versus UTC: `DayBoard.istParts` adds 5.5 h and reads UTC fields (`DayBoard.jsx:17-23`), which is correct for India (no daylight saving). `format.day` prints a calendar date in UTC so the viewer's zone cannot shift it
  (`format.js:27-31`), but `format.when`, `format.clock`, and the local `clock` helpers in `AheadCard.jsx:19`, `ConsensusCard.jsx:15`, `HorizonCard.jsx:17`, `EvidenceCard.jsx:20` and `GlobalMarkets.jsx:168` format ISO times in the **viewer's
  zone** (the GlobalMarkets ones force `en-IN` but not `Asia/Kolkata`). For a viewer outside India, forecast times ("for 10:35") are shifted; `tapeAxis` times are strings "HH:MM" already in India time.
  `EvidenceCard.jsx:21`/`HorizonCard.jsx:18` build a Date from `T00:00:00` without Z and format it locally: fine for a date-only value.
- Floating point: positions use `toFixed` and `Math.round` for display only; the tripwire cross test uses exact comparison of two doubles (`prev < level && last >= level`), so a tick exactly on a level counts as a cross on the way up and not on the way down (`last <= level` is a down cross only when `prev > level`).
- Session handling: `DayBoard` treats only 9:00–9:15 on weekdays as pre-open and only a server `marketHours` flag as open; it has no holiday table and no knowledge of the closing session beyond a fixed text (3:12 PM F&O,
  3:25 PM others, F&O stop 3:15 PM, `DayBoard.jsx:89`; this matches the owner's note on NSE session times but is hard-coded text). The radar uses the day's own `open` as the base; at 9:15–9:16 before enough ticks it can
  swing; it has no pre-open handling beyond `open > 0`. Debrief's replay window runs 9:15–15:30 (`tapeAxis.js:4-5`); the wording says the square-off uses the last bar before the broker's square-off.
- Look-ahead and survivorship: none introduced here (no fitting in the browser). The debrief page states that the replay uses only data known at each bar and the previous close's daily picture
  (`Debrief.jsx:567-573`); that is a server property, not checkable in this half. `sessionRows` volume average uses only prior sessions (running sum before the current bar is added, `:19`, `:37-38`), so no look-ahead.

## 6. External dependencies

- npm packages imported in this half: `react`, `react-dom` (`createPortal`, `ConnectPanel.jsx:2`), `react-router` hooks in `Analyzer.jsx` (`useSearchParams`, per `params`/`setParams` use) and, in tests,
  `@testing-library/react`, `@testing-library/user-event`, jest (react-scripts). No chart library: every chart is hand-written SVG or CSS.
- Third-party endpoints: **none called from the browser directly**. The server route `/api/admin/market/global/key` stores a Financial Modeling Prep key (feed for overseas indices, `GlobalMarkets.jsx:89-92`); the call to FMP
  is made by the server. The Zerodha login is a link to the server (`/api/admin/market/kite/login`), and the developer page link `https://developers.kite.trade` is a plain anchor (`ConnectPanel.jsx:185`).
- Browser APIs: `EventSource`, `Notification` (+ `Notification.requestPermission`), `AudioContext` (`useVerdict.js:25-46`), `localStorage`, `sessionStorage`, `matchMedia`, `ResizeObserver`, `document.visibilityState`.
- Environment variables: none read in this half.

## 7. Observations for later phases

Nothing here was changed. "Verified" = read in the cited lines; "suspected" = inferred.

**(a) Dead or unused code**
- `copilotTriggers.js` has a label for the reason `flow-flip` but nothing in scope sends it (verified, `copilotTriggers.js:48-56`; grep of `flow-flip` over `src/admin/stock/analyzer` for other senders was not repeated outside the scope: suspected unused).
- `radar.js` `radarLabel` and `radarOrder` are used by `Watchlist.jsx`/`WatchlistPage.jsx`/`IndexRow.jsx`, not by the Desk; `DayBoard` uses the ±25 rule instead (verified imports above). Two thresholds for "strong".
- `DayBoard.test.js:90-131` tests `ConnectPanel`, duplicating `ConnectPanel.test.js` (verified).
- `useForecast` comment says "every five minutes otherwise" but there is one 60 s interval (verified, `GlobalMarkets.jsx:21`, `:34`).

**(b) Duplicated logic**
- Local `clock`/`day`/`pc`/`sgn` helpers are re-defined in `AheadCard.jsx:19-21`, `ConsensusCard.jsx:15-17`, `HorizonCard.jsx:17-21`, `EvidenceCard.jsx:20-25` instead of using `format.js` (verified); they disagree with `format.js` on time zone handling (section 5).
- The 30-second read-hook pattern (`peek` seed + `everyVisible` + topics) is copied in `useHorizon`, `useConsensus`, `useEvidence`, `useAhead` (verified).
- The Kite session-end rule and the F&O square-off times appear as text in `ConnectPanel.jsx:141` and `DayBoard.jsx:89`, and as the table in `server/market/session.js` (owner's note); three places to keep in step (suspected).
- `radarScore` weights are in the browser only; `server` has its own relative-strength logic elsewhere (suspected, not read).

**(c) Redundant or overlapping calls and polling**
- Evidence, horizon, consensus and ahead each poll every 30 s **and** on overlapping topics (`horizon` wakes all four; `market` wakes verdict, tape, quotes, status, context, pulse, outlook, forecast), limited only by the 800 ms gap per hook
  (verified, `visible.js:13`, the topic lists in 4.4). While the market is open, `market` topic traffic can make 10+ hooks refresh about once a second each (suspected, depends on server publish rate).
- Verdict polls every 2 s in session and a tripwire adds more (`useTripwires.js:47`); quotes poll every 5 s without a stream (verified).
- `AiBrain` re-reads pulse and outlook on `ai` and `market` topics although their own timers are 20 s and 300 s (verified `AiBrain.jsx:89`); the outlook is a next-session read that does not change intraday.
- `StockView` remounts everything with `key={selected}` (verified `Analyzer.jsx:314-316`) and the stream reconnects on every focus change; opening five stocks in a row makes five reconnects plus a full set of first reads each.
- Several `useLiveTicks` callers each run a 1 s interval and each copies the full store map (verified `liveTicks.js:238-244`).

**(d) Correctness bugs and risks**
- d-1 verified: `Debrief`/`GlobalMarkets`/`HorizonCard` etc. print times in the viewer's zone, not IST (section 5).
- d-2 verified: `DayBoard.sessionNow` has no exchange-holiday table, so on a holiday it says "Next session tomorrow at 9:15" and, if the server's `marketHours` is false, "Market closed" is right but the next-day text can be wrong (`DayBoard.jsx:58-60`).
- d-3 suspected: `tripwires.wiresFrom` takes ATR from `v.movement.atr` (`tripwires.js:29`) while the day plan's movement is `v.day.movement` (`:25`); `DeskGlance.jsx:158` also uses `v.movement` for "the day's normal measures", so both exist; if the server ever drops the top-level `movement`, the near-level band silently falls back to 0.1 % of price.
- d-4 verified: `AiBrain` Settings sends a `PUT` on every `change` event of the number boxes (one request per keystroke), `AiBrain.jsx:416-428`.
- d-5 verified: the verdict poll and the co-pilot treat `call-change` as a trigger only when the call state changes between two polls, but the first answer of a stock is never logged, so a change that happened while the stock was not open is invisible (`useVerdict.js:81`).
- d-6 verified: `liveTicks.sync` picks the last registered non-empty `focus`; with two pages mounted that both pass a focus, the Desk's order book can be dropped (`liveTicks.js:146`).
- d-7 verified: the server cuts the stream to the first 80 symbols (`routes.js:154`); a watchlist of 77+ plus indices and other pages' symbols can silently drop later symbols, and nothing in the page tells the user (suspected impact, cap verified).
- d-8 verified: `format.num` and others show "—" for `null`, but `EvidenceCard.px/num` and `HorizonCard` helpers show their own "—"; `ConsensusCard.Tile` calls `Math.min(h.low, anchor)` without null checks and would show `NaN` bars if the server sent a horizon without `low` (suspected, server contract not read).
- d-9 verified: `DeskGlance.jsx:237` reads `a.score.value` and `a.price.open` unguarded; a daily analysis without `score` would throw (caught by `ErrorBoundary` only if one wraps it).
- d-10 verified: `DayBoard.radarPicks` when `quotes["NIFTY 50"]` is absent uses index move 0, so the score becomes absolute not relative without telling the user (`radar.js:20`).
- d-11 verified: the Kite price in the setup text ("₹500 a month at the time of writing", `ConnectPanel.jsx:191`) and the Sonnet 5.5 default model name (`AiPanel.jsx:494`) are hard-coded and can go stale.
- d-12 verified: `CustomScan` number inputs send `""` when emptied; server validation is assumed (`CustomScan.jsx:33`).
- d-13 verified: `BacktestPanel.jsx:11-12` spreads the equity array into `Math.min`/`Math.max` (works for ~10 years of daily bars).

**(e) Performance risks**
- `Analyzer` re-renders about once a second during the session because `merged` depends on the `slow` snapshot; every non-memoised child re-renders (verified, 3.2).
- Whole-store `Object.fromEntries` copy once a second per caller; each tick carries `depth` (order book) for the focus stock (verified).
- Poll fan-out per open stock on the Desk: verdict (0.5 per s), plus ~8 hooks at 20–30 s plus topic wakes (section 4.5).
- `liveTicks` has no ceiling on the number of symbols in the URL (the URL length of 80 symbols is ~1 KB, fine).
- `Debrief` keeps three sections mounted (all three `PagePart`s) so the AI review and the guide render even when hidden (verified `Debrief.jsx:450-585`).

**(f) Security concerns**
- No secret is read or stored in the browser by this half. The Kite API key/secret and the FMP key are typed into password-type fields and posted to the server (`ConnectPanel.jsx:58`, `GlobalMarkets.jsx:106`); the secret input is cleared after save only for the Kite form.
- The "Log in to Kite" link is a normal GET (`ConnectPanel.jsx:152`); the server must tie the callback to the session (not checked here).
- The skills file editor lets the user type up to any length; the page prints a 24 000-character limit but does not enforce it (`AiPanel.jsx:640`, verified); the server limit is unchecked.
- `ErrorBoundary` prints the error message into the page (`ErrorBoundary.jsx:28`): it can show internal text to a user.
- `dangerouslySetInnerHTML` was not found in this half (grep not run against all files: suspected none).

**(g) AI controls, buttons, model pickers and settings screens in scope**
- Co-pilot: switch ("Co-pilot on/off", `sessionStorage`), "Ask now" (`POST /ai/live/<s>` reason `manual`), automatic asks while the switch is on (call change, tripwire, weakening, switched-on, timed refresh when `refreshMin > 0`); server enforces gap and daily cap. No model picker.
- AI strip (`AiBrain`): "AI Live", "AI Research" (`POST /ai/ensemble/<kind>/<s>`), gear panel with paid-AI switch `usePaid`, paid daily cap 0–500, deadline 20–180 s, analysts' records (`PUT /ai/ensemble/settings`). Model is named but chosen on the AI page.
- Evidence: "Ask the AI" (`POST /market/evidence/<s>/ai`) and the automatic read triggered by `POST .../open`; the mode (off / undecided / always) is set on the AI page.
- AI strategist (`AiPanel`): "Build strategy", "Check the news"/"Check again", "Score outcomes & learn", skills file edit/reset.
- Behaviour: "Get AI decision"/"Decide again" (`POST /ai/decision/<s>`).
- Debrief: "Write the debrief"/"Write it again", "Add to the skills file".
- GlobalMarkets: "Read/Refresh world news" (paid web search), FMP key form (owner).
- Settings or configuration screens: ConnectPanel dialog (Kite key, demo mode), AiBrain gear panel, FMP feed settings, theme (`useDeskTheme`), alert switch, DayBoard fold.
- Owner-only (`user.role === "superadmin"`) buttons: `AheadBoard` train/learn, `HorizonBoard` train/learn, `EvidenceBoard` train/learn, FMP key. The role is checked in the page only; the server must also check (not read here).

**(h) Features of doubtful value to a trader**
- The pre-trade checklist (`DayBoard.jsx:179-185`) is five manual ticks with no effect on any order; useful only as a habit prompt.
- The Session card's zone tips are generic (`DayBoard.jsx:29-34`) and the 3:12/3:25 PM text is fixed, not read from the broker.
- The radar's weights (40/35/25) were chosen by hand and are not validated against outcomes anywhere in the browser (verified, `radar.js:14-16`); the Day debrief and forecasts are validated server-side, the radar is not.
- `AiBrain` shows many panels (pulse, outlook, options, plan, playbook, AI Live, AI Research) behind one fold; the owner said the first sight should be upfront, so the strip is closed by default (`AiBrain.jsx:472-479`).
- The "check" and "proven" badges are only as meaningful as the server's counts; the page itself shows "too few" only for the co-pilot.

**Reading coverage note for the lead.** In this second run, `liveTicks.js` (and test), `ConnectPanel`, `ConsensusCard`, `CustomScan`, `DayBoard`, `Debrief`, `DebriefCharts`, `DebriefGuide`, `debriefMath`, `DeskGlance`, `DeskTopVisuals`, `ErrorBoundary`,
`EvidenceCard`, `FastRead`, `GlobalMarkets`, `HorizonCard`, `radar`, `sessionRows`, `tapeAxis`, `format`, `theme`, `tripwires`, `useTripwires`, `useTape` and `visible.js` were read in full. Sections 3.1 and 3.3–3.12
(`Analyzer`, `useVerdict`, `useCopilot`, `copilotTriggers`, `Copilot`, `AheadCard`, `AiBrain`, `AiPanel`, `BacktestPanel`, `Behaviour`, `useTabTitle`) come from the earlier reader's draft, cross-checked here by targeted reads
(`Analyzer.jsx:100-229`, `useVerdict.js:60-131`, `useCopilot.js:40-196`) and by a grep of every `api(`, `everyVisible(`, `setInterval`, `localStorage` and `sessionStorage` call in those files; the test files were checked by listing their test names, not read line by line.
