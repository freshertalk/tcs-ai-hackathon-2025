# 11 — Admin home screen and shared front-end building blocks

Scope: `src/admin/home/`, `ux/`, `help/`, `clock/`, `dialog/`, `live/`, `tradeai/` (read in full on 3 Dec 2026, scripts and tests; CSS read by header and by structure, not rule by rule). All paths below are relative to `src/admin/` unless they start with `server/`. In this document "the first screen" means the page at `/vdesk` (older comments say `/me`).

## 1. Purpose

`home/` draws the first screen of the private area: the index strip, the AI briefing next to "Stocks of the Day", the account panels (funds, positions, holdings), "Before you trade", open positions, market analytics charts, the trading-days calendar and the "Exit timing, day by day" table. It only reads; no order is sent from it. `Dashboard.jsx` (outside this scope) mounts `FirstSight`, `TradingDays`, `RetroDays` and wraps most of its own sections in `Fold` (`Dashboard.jsx:36-39, 626-725`).

`ux/` holds the shared page furniture used by almost every workspace: the snackbar (soft popup), `PageKit` (head card, sticky bar, tabs, figure band), skeletons, back-to-top, automatic button icons, and global CSS layers. `help/` is the hover-help layer with a 589-entry glossary. `clock/` keeps one exchange-time offset for the whole browser. `dialog/` is the site's own confirm dialog. `live/` swaps live ticks into list rows. `tradeai/` is the TradeAI chat page (route `${ADMIN_BASE}/tradeai`, `AdminApp.jsx:260`).

## 2. File inventory

Line counts from `wc -l`. "Importers" came from Grep over `src/` for the import path.

| File | Lines | Role | Key exports | Importers |
|---|---|---|---|---|
| home/FirstSight.jsx | 134 | Composes the first screen; merges live ticks over timed reads | default `FirstSight` | `Dashboard.jsx:36` |
| home/useHomeData.js | 84 | Polling hooks for every home read | `useMarketData`, `useDeskData`, `useAccountData` | FirstSight only |
| home/homeData.js | 133 | Pure arithmetic for indices, watchlist, account | `INDICES`, `QUOTES_URL`, `indexCells`, `watchSummary`, `accountNumbers`, formatters, `placeInRange` | FirstSight, panels, pulse |
| home/pulse.js | 117 | Pure arithmetic for the charts (sparkline series, breadth, movers, build-ups, news mix, picks) | `sparkOf`, `boardBreadth`, `movers`, `buildParts`, `newsMix`, `topPicks`, `sectorRows`, `worldRows` | FirstSight, Analytics |
| home/MarketPanels.jsx | 230 | Index strip and "Before you trade" | `IndexStrip`, `MarketRead`, `priceStamp`, `istTime`, `DayRange` | FirstSight; `istTime` also AccountPanels, PicksPanel |
| home/AccountPanels.jsx | 288 | Account box and open-positions table | `AccountPanel`, `PositionsNow`, `holdingMix` | FirstSight |
| home/Analytics.jsx | 209 | 10 chart cards | default `Analytics` | FirstSight |
| home/PicksPanel.jsx | 107 | Stocks of the Day card | default | FirstSight |
| home/HomeCharts.jsx | 76 | SVG `Sparkline`, `TideDial` | both | MarketPanels |
| home/Fold.jsx | 96 | Foldable section; saved in `localStorage` | default `Fold`, `useFold` | FirstSight, RetroDays, Dashboard (`Dashboard.jsx:39`); `PageJumps.jsx:184` reads its DOM |
| home/TradingDays.jsx | 426 | Month calendars of green/red days with counts | default; pure helpers `countDays`, `levelOf`, `monthsBetween`, `rangeOf`, `fyList`... | Dashboard; RetroDays imports `fyLabel`, `fyList` |
| home/RetroDays.jsx | 512 | Day-by-day exit-timing table with filters, paging, print | default; `rangeOf`, `monthList`, `totalsOf` | Dashboard |
| home/retroPrint.js | 96 | Builds a printable HTML page and prints it in a hidden iframe | `printHtml`, `printInFrame` | RetroDays |
| home/ExitInsights.jsx | 326 | Analytics and AI review under the table | default | RetroDays (`RetroDays.jsx:16`) |
| home/*.css (7 files) | 227 / 867 / 81 / 530 / 457 / 366 | Styles; each imported by its component | | |
| home/*.test.js (5) | 52 / 170 / 118 / 166 / 127 | Jest tests (see section 5) | | |
| ux/PageKit.jsx | 228 | `LiveClock`, `PageHead`, `PageBar`, `PagePart`, `SectionHead`, `FigureBand`, `usePageTab` | all | 24 files (Journal-style pages, Loans, Academy, Social, Paper, Screener, Indices ...) |
| ux/SnackHost.jsx | 185 | Renders the popup stack; watches online/offline | default, `SNACK_MS` | `AdminApp.jsx` mounts once |
| ux/snack.js | 29 | `snack()`, `closeSnack()` events | | 19 files |
| ux/Skeleton.jsx | 22 | Shimmering placeholder with sr-only label | default | 13 files |
| ux/BackToTop.jsx | 35 | Round "back to top" button | default | AdminApp |
| ux/ButtonIcons.jsx | 97 | Writes `data-ico` from button text | default, `RULES`, `iconFor` | AdminApp |
| ux/*.css (7) | 590 ux.css, 388 pagekit, 271 soft-buttons, 227 look, 224 kite-standard, 156 kite-pages, 139 soft-popups | Global layers imported in `AdminApp.jsx:70-74` | | |
| help/TipLayer.jsx | 258 | One hover bubble for the whole area | default, `tipsEnabled`, `setTipsEnabled`, `useTipsEnabled` | AdminApp, Shell, TopBar |
| help/glossary.js | 747 | 589 label-to-help entries plus regex patterns | `SELECTOR`, `keyOf`, `lookup`, `ALL` | TipLayer; `ALL` used by tests |
| help/tips.js | 45 | `norm`, `ownText`, `place`, `isInteractive` | | TipLayer, glossary |
| clock/exchangeClock.js | 176 | NTP-style offset against the server clock | `exchangeNow`, `useExchangeNow`, `syncClock`, `startExchangeClock`, `istParts`, `clockStatus`, `useClockStatus` | 14 files |
| dialog/DialogProvider.jsx | 140 | `DialogProvider`, `useDialog` | | 21 files |
| live/prices.jsx | 38 | `useLivePrices`, `liveRow`, `Flash` | | Screener, Paper, TopPicks |
| tradeai/TradeAI.jsx | 1428 | The chat page | default | `AdminApp.jsx:42` |
| tradeai/attach.js | 60 | Upload, shrink, delete attachments | `ACCEPT`, `MAX_FILES`, `MAX_BYTES`, `prepareImage`, `uploadFile`, `dropFile` ... | TradeAI |
| tradeai/markdown.jsx | 238 | Safe Markdown to React | `parseBlocks`, `inline`, default | TradeAI (`inline` also); no other importer found (search: `tradeai/markdown`) |
| tradeai/tradeai.css | 1991 | Chat styles | | TradeAI |

Searches with no hit: `help/glossary` and `help/tips` are not imported outside `help/` except through `TipLayer`; `home/ExitInsights` only by `RetroDays`. Unused exports (search `grep -rw <name>` over `src/`, non-test): `monthsOf` (TradingDays.jsx:87, only defined; tests may use it), `useClockStatus` (exchangeClock.js:160), `syncClock` is used only inside its own file.

## 3. How each feature works today

### 3.1 The first screen as a whole (`FirstSight.jsx`)

Props: `own` (may this person see an account), `show` (per-block switches from Customize), `statusLine` (the page's own status row, passed from Dashboard). Switches: `market`, `account`, `briefing`, `picks`, `analytics` (`FirstSight.jsx:45-50`); a block that is off reads nothing (the hooks receive `on=false` and an empty URL map, `useHomeData.js:39-47, 69-72`). If nothing is on and there is no status line it returns `null` (`FirstSight.jsx:91`).

Layout, in order (each wrapped in a `Fold`, section 3.9): Indices; the status line; "AI briefing & picks" (two columns); Account beside "Before you trade"; Open positions; Analytics (`FirstSight.jsx:94-131`).

Data merge. The page takes the timed quotes read, then overlays Zerodha tick-stream values from `useLiveTicks(tickSyms, enabled)` (`stock/analyzer/liveTicks.js`, other reader). `tickSyms` is the union of the four indices, open NSE position symbols, symbols shown in picks and in the gainer and loser bars, and the watchlist, cut to 80 (`FirstSight.jsx:58-63`). The overlay is enabled only when `status.mode === "kite"` and the market block is on (`:64`). Each tick with a numeric `last` replaces that symbol's quote fields (`:65-73`); the board rows' `last` and `changePct` are replaced the same way (`:78-83`). The tick stream is described as redrawn about once a second (comment `:55-57`; `liveTicks.js:244` uses a 1000 ms flush, other reader).

Customize switches also act as an on/off for reading: nothing is fetched for a hidden block, so hiding saves server load.

### 3.2 What each panel reads and how it refreshes

All reads use `api()` (`../api`, other reader) and `everyVisible(fn, ms, {topics})` (`visible.js:23-70`, other reader): a timer that does not fire in a hidden tab, and a live (SSE) topic that triggers an immediate run (at most one per 800 ms, `visible.js` `GAP`); a hidden tab catches up when shown. The timer remains the safety net. `useReads` (`useHomeData.js:11-35`) reads each URL at mount, then via `everyVisible`; each key keeps its last answer on failure and records `errors[key]` (`:21-22`). Failures never block other keys.

| Panel (in-scope component) | Endpoint | Server guard / handler | Interval | Live topic |
|---|---|---|---|---|
| Market status (drives everything) | `GET /api/admin/market/status` | requireAdmin, `market/routes.js:45` | 60 s | `market` |
| Indices strip, watchlist cell, quotes | `GET /api/admin/market/quotes?symbols=` (4 indices + up to 90 watchlist symbols; falls back to the 4 indices until the watchlist is known, `useHomeData.js:41-42`) | requireAdmin, `market/routes.js:123` | 10 s while `status.marketHours`, else 60 s (`:43`) | `market` |
| Tide, breadth, sectors, world cues, notes | `GET /api/admin/market/context` | requireAdmin, `market/routes.js:149` | 60 s | `market`, `alerts` |
| Price alerts line | `GET /api/admin/market/alerts` | requireAdmin, `market/routes.js:231` | 60 s | `market`, `alerts` |
| Morning lean, levels, PCR, max pain, flows, F&O ban, build-ups, option walls | `GET /api/admin/market/setup` | requireAdmin, 240 per min limiter, `app.js:1832` | 180 s | `expiry` |
| Next expiries | `GET /api/admin/market/expiries` | requireAdmin, `app.js:1894` | 180 s | `expiry` |
| Index sparklines (NIFTY 50, SENSEX, NIFTY BANK, INDIA VIX) | `GET /api/admin/market/candles/<symbol>?interval=5minute&days=5`, four separate requests | requireAdmin, `market/routes.js:253` | 60 s when market hours, else 600 s; only when Zerodha is connected (`useHomeData.js:69`) | `market` |
| Breadth, RSI spread, gainers, losers, unusual volume | `GET /api/admin/market/screener/board?index=nifty500` | requireAdmin, `market/routes.js:140` | 60 s market hours, else 300 s; needs Zerodha connected (`:70`) | `market` |
| News mood | `GET /api/admin/social/digest?hours=24` | requireAdmin, `app.js:1312` | 180 s | `social` |
| Stocks of the Day | `GET /api/admin/daypicks` | requireAdmin, `app.js:1789` | 30 s market hours, else 180 s | `daypicks` |
| AI briefing | `GET /api/admin/review/home` through `usePageReview("home")` (`stock/review/PageAi.jsx:42-50`, other reader); the free AI runs "by itself", a paid model on a press (header comment) | requireAdmin (assumed) | see PageAi (other reader) | see PageAi |
| Account status | `GET /api/admin/trading/status` | requireTrader, `trading/routes.js:46` | 60 s | `trading` |
| Funds, positions, holdings, orders, trades, square-off times | `GET /api/admin/trading/summary`, only when `status.connected` | requireTrader, `trading/routes.js:47` | 30 s | `trading` |
| Trading days | `GET /api/admin/trading/journal/days?from&to` (split in 3-year parts, `TradingDays.jsx:148-160`) and `GET /api/admin/market/sessions?from&to` | requireSuper, `trading/routes.js:137`; requireAdmin, `app.js:1561` | 120 s | `analysis`, `trading` |
| Exit timing table | `GET /api/admin/analysis/retro?from&to` | requireSuper, 120 per min, `analysis/routes.js:45` | 60 s | `analysis`, `trading` |
| Analysis and AI review | same URL plus `&only=` filter; `POST /api/admin/analysis/retro/ai` on a press | requireSuper, 20 per hour, `analysis/routes.js:46` | 60 s; 8 s while an AI job is `running` (`ExitInsights.jsx:255-260`) | `analysis`, `trading` |
| Reminder note | `GET /api/admin/trading/discipline` | requireTrader, `trading/routes.js:92` | 120 s | `trading` |

The account block is shown only if `own && show.account !== false` (`FirstSight.jsx:46`); a person without an account never requests it (test `FirstSight.test.js:155`). The summary read depends on `status.connected` (`useHomeData.js:81-82`). When Zerodha is not connected the account box says so and links to the Desk (`AccountPanels.jsx:149-155`); the price strip says "Zerodha is not connected" or "Demo prices" (`MarketPanels.jsx:47-54`).

### 3.3 Index strip (`MarketPanels.jsx` `IndexStrip`, `HomeCharts.jsx`)

Six cells: the four indices (`homeData.js:8-13`), "Market tide" and "Your watchlist". Each index shows last, change, a sparkline, a day-range bar with a marker, and open and previous close. For India VIX the server's `context.vix.level` is appended. The tide cell uses `context.tide` (score, label, summary) and `context.breadth` (up, down, total); the server computes both (`market.context()`, other reader). `priceStamp` chooses the status text: no status gives "Reading prices…"; `mode==="demo"` warns of made-up prices; `mode!=="kite"` warns "not connected"; otherwise "Live from Zerodha · hh:mm IST" if the session is open (`context.session.open`, else `status.marketHours`), or "Market closed: last prices ..." (`:47-54`).

### 3.4 Before you trade (`MarketRead`)

All figures come from `/market/setup` (lean, levels for NIFTY and Bank NIFTY, PCR, max pain, flows, ban), `/market/context` (tide), `/market/expiries` (next expiry for each exchange where `e.next` is set) and `/market/alerts` (waiting versus fired; the sub-line shows up to 3). The lean tile shows `score`, `agreement` percent, `readings of of`, and, when `record.called>0 && hitRate!=null`, "right N% of M days called" (`:185-186`). Missing data shows a dash with a reason; nothing is computed here besides formatting.

### 3.5 Account panels (`AccountPanels.jsx`, arithmetic in `homeData.accountNumbers`)

Inputs: the `/trading/summary` object (`positions.net`, `holdings`, `orders`, `trades`, `status`, `funds.equity`, `squareOff`, `at`, `errors`) and live quotes. Positions and holdings are valued at the live NSE quote when the page has one, else at the summary's `last` (`homeData.js:71-72`). The business arithmetic is delegated to `../stock/trade/positionMath` and `tradeMath` (other readers): `bookNumbers`, `marginUse`, `orderStats`, `roomToday`, `protection`, `openPnlPct`, `awayPct`, `minutesTo`, `attention`, `holdingNumbers`, `holdingInsights`, `positionPnl`, `totals`. Those are used by the Positions page too (`stock/trade/Account.jsx`, `PositionDesk.jsx`). The server has no equivalent of these sums: Grep for `giveBack|roomToday|marginUse|holdingInsights` finds server hits only in `server/robot/` (a different calculation, for paper trades).

Formulas defined in this scope:

- Open position row: `dayPct = (last − close) / close × 100` when `close` exists and is non-zero (`homeData.js:98, 18`); stop and target come from `protection(p, orders)`, i.e. orders waiting in today's order book (GTT triggers are not included, stated at `AccountPanels.jsx:285`); `away` is `awayPct(price, last)`.
- MIS square-off countdown `left = minutesTo(squareOff[symbol].min, now)`; the minute and clock are supplied by the server in `summary.squareOff`.
- Equity: `available = equity.net`, `used = equity.used.debits`, `opening = equity.available.opening`, `usedPct = marginUse(equity).pct`; the meter is `min(100, usedPct)` wide and turns "high" at `>= 80` (`AccountPanels.jsx:62-65`).
- Holdings considered: `quantity + t1 > 0` (`homeData.js:110`).
- Holdings mix (`holdingMix`, `AccountPanels.jsx:14-22`): rows with `current>0` sorted descending; top 5 by symbol plus "Others" for the rest; each share is `max(1, round(current / total × 100))`, so the displayed percentages can add to more than 100 (inferred from the formula).
- Open positions bar chart: top 8 by P&L descending after filtering to numeric P&L (`:26`). Note that the sort puts the best first; the 8 worst are not shown if more than 8 are open (inferred from `.slice(0, 8)` on a descending sort).

The Positions box shows total, booked, open P&L, "Given back if all stops fill" (`n.giveBack`), and "Loss room left today" (`room.loss`). "Needs a look now" lists `account.attention` items (`level` danger or other). These panels are in `MONEY_ZONES` so "Hide amounts" stars them (`privacy.jsx`, other reader; comment `AccountPanels.jsx:3-4`; test `FirstSight.test.js:126`).

### 3.6 Charts: `pulse.js` and `Analytics.jsx`

Cards (10): Market breadth, Momentum spread (RSI), Sectors today, Top gainers, Top losers, Unusual volume, Futures build-up, Option walls, World cues, News mood (`Analytics.jsx:90-205`).

- `sparkOf(candles, {last, today})` (`pulse.js:7-16`): keeps bars with numeric close `c` and a timestamp `t`; the day is the date part (`slice(0,10)`) of the last bar; points are that day's closes labelled `slice(11,16)`; `prev` is the last close of an earlier date. Only if the day equals `today` (IST date from the exchange clock, `FirstSight.jsx:84`) the final point is replaced by the live price. A line needs more than one point. It treats the candle timestamp text as already in IST (inferred: the server formats it; check `market.candles`, other reader).
- `boardBreadth(board)`: needs `board.ready`; rows with numeric `changePct`; advances `changePct>0`, declines `<0`, rest unchanged; VWAP split is `vsVwapPct>0` above, `<=0` below; RSI buckets are `<=30`, `30–40`, `40–60` (inclusive), `60–70`, `>=70` (`:18-24`). The boundaries 30 and 70 sit in the outer buckets and 40 and 60 in the middle one; `30<x<40` and `60<x<70` are the inner ones.
- `movers(board, 5)`: top 5 by `changePct` descending (only positives kept) and ascending (only negatives kept); "unusual" are the top 5 by `relTurnover`.
- `buildParts(setup)`: uses `setup.build` (now) or `setup.prevBuild`; four kinds (long build-up, short covering, long unwinding, short build-up); counts and the first 3 symbols of each list. The server provides the counts.
- `newsMix(social)`: positive if `sentiment > 0.15`, negative if `< -0.15`, otherwise neutral; radar top 6, alerts top 3.
- `topPicks(view, 3)`: the snapshot list is used unless `view.stale`; 3 longs and 3 shorts; if the list is empty, up to 6 `candidates` ("before the open"); the record is shown only if `record.total.n` is non-zero.
- Option walls bar (`Analytics.jsx:33-70`): positions are `(v − lo)/(hi − lo)`, where `lo` and `hi` are the min and max of put wall, call wall, spot and max pain.
- Sector and world rows are filters of `context.sectors` and `context.items` (`group==="world" && available`).
- `placeInRange(last, low, high)` (`homeData.js:30-33`): `(last − low)/(high − low) × 100` clamped to 0 to 100; 50 when `high===low`; null if `high<low`.
- Tide dial: arc from −100 to 100 split into down (−100 to −31), flat (−29 to 29) and up (31 to 100); needle angle `π × (1 − (s+100)/200)` (`HomeCharts.jsx:51-76`).
- Watchlist summary (`watchSummary`, `homeData.js:47-61`): excludes the four index symbols; `up` and `down` count `changePct` greater or less than zero; `aboveVwap` counts `last > avgPrice` among quotes with `avgPrice>0`; `average` is the mean of `changePct`.

The server also publishes the same breadth and tide in `context`; the browser computes only the NIFTY 500 breadth from the board (the server returns rows, not a count).

### 3.7 Stocks of the Day card (`PicksPanel.jsx`)

Shows up to three longs and three shorts with a strength bar (`score`, clipped to 4–100 % width), entry, stop, target and the 15-minute lean (`forecast.h15.lean`). The live price and change come from the tick overlay when present (`:11-13`). Before the open it lists candidates and says "No call is made before 9:30"; with no list it says "The list is read from 9:20 and refreshed every three minutes" (`:78, 91`); these numbers are hard-coded text, produced by the server's `daypicks` scheduler (other reader), and are not read from it. A 20-session record line (`record.n`, `winPct`, `avgR`) is shown if present. The "R" figure is in multiples of planned risk.

### 3.8 Trading days (`TradingDays.jsx`)

Data: the Journal's per-day results (`/trading/journal/days`) plus the NIFTY 50's traded dates (`/market/sessions`, used only when `source==="nifty"`). Range choices: this month, 3, 6, 12 months, any financial year back to FY 2014-15 (`FIRST_FY=2014`), or custom dates; the choice is stored in `localStorage["vpt.home.days"]` (`:161-171, 211`). The server answers three years at most per call, so a longer range is read in 3-year parts and merged by date (`readDays`, `:148-160`).

Calculations: NSE sessions = weekdays in range up to today that are not in the holiday map (`countDays`, `:55-75`); the holiday map joins the built-in table `indiaHolidays(year)` (kind "closed" on weekdays) with any weekday between the NIFTY's first and last traded date on which it did not trade (`:223-230`). Counts: traded days, green (`net>0`), red (`net<0`), flat, net sum, best and worst. Profit-day rate is `round(green / traded × 100)` (`:341`). A date's shade `levelOf(v, all)` (`:78-84`): scale is the 95th percentile (index `floor(0.95 × n)`, capped) of absolute non-zero day results in the range; ratio `r = |v|/scale`; level 1 if `r<=0.25`, 2 if `<=0.5`, 3 if `<=0.75`, otherwise 4. Hover or focus shows the day's net, realised result, charges and trade count; a tap toggles the card (450 ms guard, `:257-260`). On a phone the months are folded behind "Show the calendar".

### 3.9 Fold (`Fold.jsx`)

A thin bar above a section toggles it. State is `localStorage["vpt.home.fold"]`, a JSON object `{id: true}` for folded sections (`:10-20`); changes are broadcast with a `vpt-home-fold` window event and the browser `storage` event so other tabs follow (`:23-50`). A folded section stays mounted (it is only `hidden`), so its data keeps arriving and its polls keep running (header comment, `:91`). A section whose body has no child elements is hidden altogether (`MutationObserver` on the body, `:62-73`). The bar sets `data-jump` for the page's jump row unless `jump=""` (`:75`); `PageJumps.jsx:184` opens a folded section when its jump is pressed. Ids in use: `indices`, `ai-picks`, `account`, `before-you-trade`, `open-positions`, `analytics`, `exit-ai`, plus Dashboard's `days`, `day-by-day`, `market`, `today`, `workspaces`, `tools`, `learning`, `zerodha`, `customize`, `settings`, `personal` (`Dashboard.jsx:626-725`).

### 3.10 Exit timing table (`RetroDays.jsx`, `retroPrint.js`, `ExitInsights.jsx`)

Source: `GET /api/admin/analysis/retro` with `from` and `to`; the server (`server/analysis/retro-days.js`, other reader) works out each day's `peak` (best the trades were up while held), `booked`, `capture`, `left` (profit left = peak minus booked when the trade peaked above zero, `retro-days.js:89`), `leastLoss`, `bookedLoss` and `extraLoss`. The browser does no per-trade arithmetic except `totalsOf(days)` (`RetroDays.jsx:127-146`): sums of `trades`, `peak`, `booked`, `left`, `extraLoss`; `late = left + extra`; counts of days with a replayed `peak`; `leastLoss` and `bookedLoss` summed only over days that have `leastLoss`. These sums run over the days that match the filter, not only the page shown.

Ranges: 1W (7 days), 1M (30), 3M (91, default), 6M (182), 1Y (365) are `today − days` (`:30-60`); a month (from the 1st to the end of month or today), a financial year (1 April to 31 March or today), or custom dates. The choice is stored in `localStorage["vpt.home.retro"]` and followed across tabs by the `storage` event (`:328-332`). Filters: all, red days (`booked<0`), "Kept under 40%" (`capture<40`), event days. 10 days per page. A day opens to its trades; trades not replayed give a note that Zerodha keeps 1-minute prices for about 60 days (`:192`). `istToday()` uses `Date.now()+5.5 h`, i.e. the computer's clock, not the exchange clock (`:24-25`).

Print: `printHtml` builds an A4 landscape page (`@page` 10 mm) with all matching days and a totals row; `printInFrame` writes it into an off-screen iframe (1120x790) and calls `print()` after 150 ms (`retroPrint.js:76-96`). Text is HTML-escaped; "Hide amounts" stars rupees on paper too.

Reminder (`RetroDays.jsx:88-118`): one of the lines in `LINES` (from `stock/trade/collectRules`), chosen by `floor((now+IST)/86400000) mod LINES.length`, advanced on a press; plus the owner's own note from `/trading/discipline` `config.note`, re-read every 120 s.

ExitInsights (`ExitInsights.jsx`): renders `data.insights` produced by `server/analysis/insights.js` (other reader): eight KPI tiles (win rate, green days, net, profit factor, per trade, average win/loss, hold time, worst fall), two SVG charts (daily result columns scaled to the largest absolute day; running total line scaled between `min(0, ...)` and `max(0, ...)`), "continue" and "avoid" lists (a group needs `x.minTrades` trades), system suggestions, eight grouped bar charts, and the AI coach. Analysis never shows another range's figures under a new name: the stored `key` must equal `from|to|only` (`:262-263`).

### 3.11 Snackbar (`snack.js`, `SnackHost.jsx`)

`snack(text, {tone, action, actions, title, ms, key, onClose})` fires a `drishti:snack` window event; `SnackHost` (mounted once) shows at most 3 notes (`MAX=3`) and "N more waiting" for the rest. Same key, or same text with no key, renews the note instead of stacking and bumps a counter ("×N"). Default life is `SNACK_MS = 30000` ms (`SnackHost.jsx:17`); the header comments at `SnackHost.jsx:7-12` and `snack.js:4-7` still describe 5 s and 7 s in places and 30 s in others (see section 7d). A note is held (timer paused) while hovered, focused or pressed; a drag over 80 px closes it; at most two action buttons; an `error` tone uses `role="alert"`. The host also listens to `offline` and `online` and shows a sticky "You are offline" note and a 3 s "Back online" note (`:149-153`).

### 3.12 PageKit (`PageKit.jsx`)

`PageHead` (card with title, line, actions), `PageBar` (sticky strip with a label, KPI list, refresh button, `LiveClock`, last-read time, tabs; sets the CSS variable `--wk-bar-h` from its measured height plus 10 px, `:81-94`), `PagePart` (a tab section that is hidden but stays mounted), `SectionHead`, `FigureBand`, and `usePageTab(page, ids)` (open tab stored in `sessionStorage["wk-tab:<page>"]`; `?part=` in the address wins). `LiveClock` shows the exchange time ticking every second, how long ago the data was read, and a dot that is green when the live channel (`useLive()` from `../live`) reports `status==="live"`. It is used by every page that uses `PageBar`, and on TradeAI's top bar. Users of PageKit: 24 files (Academy, Expenses, Loans, Social, Advisor, Debrief, Screener, Paper, Indices, TradeSetup, CalendarView, TradeAnalysis, Document, AiEngine, NowView, Research ...; Grep `ux/PageKit`).

### 3.13 Other `ux/` pieces

- `Skeleton` (`label`, `lines`, `tiles`): sr-only label plus shimmer bars; 13 users.
- `BackToTop`: listens for scroll in capture phase on `document`; considers an element only if `scrollHeight − clientHeight >= 600` and, unless it is the page scroller, it is at least 60 % of the window height; shows when `scrollTop > 1.4 × innerHeight`; honours `prefers-reduced-motion`.
- `ButtonIcons`: a `MutationObserver` on `.adm` sets `data-ico` on `button.adm-btn, a.adm-btn, .hm .hm-btn:not(.hm-cta), .vd-actions button` from the button's text via 25 ordered regex `RULES` (first match wins; text length 2 to 48; symbols only gets none). It writes attributes only; flush is debounced 150 ms, and a batch over 60 elements re-tags the whole root. CSS draws the icon (`soft-buttons.css`).
- CSS layers: `ux.css` (spacing and motion scale, focus rings, tap targets), `look.css` (the Journal's look on every page), `kite-standard.css` (type ladder 14/13/12 px Open Sans, compact by default), `kite-pages.css` (Kite layout for every workspace), `soft-buttons.css`, `soft-popups.css`. Imported at `AdminApp.jsx:70-74` (the first two lines in the Grep output; `ux.css`, `soft-buttons.css`, `soft-popups.css` also in `AdminApp.jsx`).

### 3.14 Hover help (`help/`)

`TipLayer` mounts one bubble (`id="adm-tip"`). Two ways to get help: an explicit `data-tip` or `title` (a `title` is removed and moved to `data-tip` so the browser tooltip does not show); or a label text known to the glossary. `tag(root)` finds elements matching the glossary `SELECTOR` (dt, th, h3 to h5, label, button, tabs, many class names) and sets `data-tip` plus `data-tip-auto` using `lookup(ownText(el), el)`. A `MutationObserver` with `childList, subtree` handles added elements (not text changes, so ticking prices cost nothing). The bubble shows after 320 ms rest (`SHOW_AFTER`), 120 ms on keyboard focus-visible, instantly on a touch tap of a non-interactive label; Escape, any scroll, resize, pointer press or focus-out hides it. Placement (`tips.js place`): above and centred, below if no room, clamped by an 8 px margin. The help can be switched off (`localStorage["vpt.tips"]="0"`, event `vpt-tips-changed`); with "Hide amounts" on, the bubble text is star-masked (`TipLayer.jsx:255`).

Glossary (`glossary.js`): entries are `[labels, help, scope?]`; scoped entries apply only when the element is inside a CSS selector (so "Setups" or "Refresh" can mean different things); a global map is overwritten by later duplicates of the same global label (`GLOBAL.set`); 589 entries counted by a Grep of entry lines; 14 regex patterns (`PATTERNS`) cover labels with a changing part. `lookup` ignores keys longer than 60 characters. Tests (`tips.test.js:65, 92`) check that every help is a short finished sentence and none promises profit.

### 3.15 Exchange clock (`clock/exchangeClock.js`)

Goal: show exchange (NSE, IST) time with no gap against the server. The server keeps its own clock checked against India's time servers (`server/clock.js`, `app.js:911` `GET /api/admin/clock`, requireAdmin). The page samples up to `SAMPLES=4` times, NTP style: `offset = ((t1 − t0) + (t2 − t3)) / 2`, `rtt = (t3 − t0) − (t2 − t1)`; the lowest round trip wins; sampling stops at once if `rtt <= 40 ms` (`:53-94`). `accuracy = round(rtt/2 + server accuracyMs)`; `source` text is "exchange time (India's time servers)" when the server's source is `ntp`, else "the server's clock". `exchangeNow() = Date.now() + offset`.

Re-sync: at start; every 5 min (`RESYNC_MS`); on tab shown, window focus or network back if the last sync was over 20 s ago (`MIN_GAP_MS`); and when the computer's clock jumps: a 1 s watcher compares wall-clock progress against `performance.now()` and re-syncs when they differ by 1 s or more (`:110-118`). On failure, the last offset stays; with none the computer's clock is used and `state.error` is set. `startExchangeClock` is idempotent but its two `setInterval`s are never cleared (process-lifetime, by design). `useExchangeNow(every)` re-renders at the next multiple of `every` ms in exchange time plus 2 ms (`:131-157`). `istParts(ms)` returns IST date, hour, minute, second, minutes since midnight and day of week by adding a fixed 5.5 h to a UTC date (`:171-176`). Exchange time is used on FirstSight (`useExchangeNow(60000)`), Dashboard, NextSession, DayBoard, MorningCall, CalendarView, WorldClock, TimeConverter, VerdictPanel and the `LiveClock`.

Note: not everything uses it: `RetroDays` `istToday()` and `TradingDays` `istToday()` use `Date.now()` directly (`RetroDays.jsx:24-25`, `TradingDays.jsx:104`).

### 3.16 Dialog (`dialog/DialogProvider.jsx`)

`useDialog()` returns `ask(req)`, a promise that resolves true or false. `req`: `title`, `body` (text or JSX), `note`, `confirmText`, `cancelText`, `tone` (`danger`, `info`, `ok`), `kind` (`confirm` or `notice`). Queue: one dialog at a time, others wait (`:102-123`). Keyboard: Escape and a click outside mean "no"; Tab is trapped among the dialog's buttons; focus starts on Cancel for danger dialogs and on the main button otherwise; body scroll is locked and focus is restored on close. Outside a provider it falls back to `window.confirm` or `window.alert` (`:130-139`). A test (`DialogProvider.test.js:47`) checks that no browser popups are used anywhere in the site. 21 files use it.

### 3.17 Live prices helpers (`live/prices.jsx`)

`useLivePrices(symbols, enabled)` sorts and de-duplicates the symbols and uses `useLiveTicks`; it returns `{prices, state}`. `liveRow(row, prices, field)` replaces `last` and `changePct` from a tick (`changePct` rounded to 2 decimals; if the tick lacks `changePct`, it is derived as `(last − prevClose)/prevClose × 100`) and sets `live: true`. `Flash` flashes green or red when a number changes. Users: Screener, Paper, TopPicks (not the home screen, which has its own merge).

### 3.18 TradeAI (`tradeai/`)

Page: `Shell crumb="TradeAI" fluid` with a left list of saved chats, a centred conversation and a composer. Opens in a new tab from the `/vdesk` card (header comment). Route guard `<Gate>` at `AdminApp.jsx:260`; every API route below is `requireAdmin`, except `PUT settings` which is `requireSuper`.

Calls (`app.js:2204-2235`, all under `/api/admin/tradeai/`):

| Call | When | Limit | Notes |
|---|---|---|---|
| `GET settings` | on mount; again when the gear is opened | 120/min | `ai.tradeai.status()`: mode, effort, `usePaid`, `paidDailyCap`, `paidToday`, `lead` (default model), `choices.models`, `choices.efforts`, `models` (with measured seconds), `readers`, `today` |
| `PUT settings` | each change in the gear panel (owner only) | 30 per 10 min | body is a patch: `mode`, `effort`, `usePaid`, `paidDailyCap` |
| `GET convs?q=` | on mount; typing in the search box (250 ms debounce); after each answer | 240/min | list of chats |
| `GET convs/:id` | open a chat; after a job ends | 240/min | messages, and `job` if a job is running |
| `PUT convs/:id`, `PUT convs/:id/pin`, `DELETE convs/:id` | rename, pin, delete (delete asks via the dialog) | 60/min | each returns the new list |
| `GET suggest` | on mount and on the refresh icon | 60/min | suggestions from open positions and the market |
| `POST ask` | Enter or Send | 30 per 10 min | body `{conv, text, from, mode, attachments[ids], effort?, model?}`; returns `{conv, job}`. `effort` and `model` are sent only for superadmins (`isOwner`, `:1044`) |
| `GET job/:id` | polling while a job runs | 600/min | first six polls 350 ms apart, then 900 ms (`:925`) |
| `POST job/:id/stop` | Esc or the stop button | 60/min | |
| `POST attach?name=` (raw body, 8 MB server limit) and `DELETE attach/:id` | when a file is added or removed | 60 and 120 per 10 min | |
| `GET market/search?q=` | typing `@XYZ` (150 ms debounce) | | up to 6 stock results |
| `GET market/context` | every 5 s while visible, live topic `market` | | the top-bar market line: NIFTY 50, SENSEX, Bank Nifty, India VIX |

Flow of a question: the composer sends `ask`, shows the question at once, then `follow` polls the job until `finishedAt` or a stop, then re-reads the conversation and shows the final answer with a typed reveal (about `min(1800, 450 + 1.6 × length)` ms, off under reduced motion). The server runs the plan and the agent (`server/ai/tradeai.js`, `agent.js`, other readers). Server-side agent (summary read from `server/ai/agent.js:1-60` only): a seed step reads, with no model call, the position coach, the tape, the level map and the shared research for any stock the trader holds that the question names; then, up to a step count set by the thinking level, a model picks up to four "readers" per step. Reader ids visible in `agent.js:51-60`: `shared`, `position` (owner only), `tape`, `levels`, `learned`, `snapshot`, `outlook`, `plan`, `forecast`, and more beyond what was read. Paid readers (web search or another model) are limited to one per question. Readers return facts; none places an order. The page's own help text (`:1307`) says: Low thinking asks once, Medium lets it read once more, High up to three times.

Answer anatomy (`Answer`, `Process`): the "process" line says if it was Instant (desk data, no model), Reused (same question on the same data or within 3 minutes), engine-only, or answered by model names with fallback, thinking level, agent steps, and token counts; below it Markdown text, key numbers, a forecast box (lean, scenarios, a three-dot confidence), grouped actions (Fix now, Prepare, Watch), copy and retry, and related questions.

Composer: a textarea up to 4000 characters (`maxLength`), height fit to the text up to 40 % of the window (120 to 340 px); `@` plus up to 20 characters shows stock suggestions; voice input uses `SpeechRecognition` with `lang="en-IN"` when the browser has it; Enter sends, Shift+Enter breaks the line, Esc stops, Ctrl+Shift+O starts a new chat, `/` focuses the composer.

Attachments (`attach.js`): up to `MAX_FILES = 6` files, each up to `MAX_BYTES = 7 MB`; accepted extensions are images (png, jpg, webp, gif), docx, xlsx, pptx, csv, tsv, txt, md, json, xml, html, log, pdf, doc, xls, ppt. Choose with the paperclip, drop on the box, or paste (a pasted image is named by its time, `pasted-image-HHMMSS.ext`; a pasted text over `LONG_PASTE = 3500` characters becomes `pasted-text.txt`). Images above 700 KB or of unsupported type are redrawn on a canvas to at most 1600 px on the long side as JPEG quality 0.85 (white background) and kept only if smaller (`prepareImage`). Each file is uploaded at once as raw `application/octet-stream` with the `X-Requested-With: vpt` header; the server reads it (`server/ai/attach.js`, other reader) and returns `{id, kind, name, chars, truncated, bytes}`. The question carries only the ids. Send is blocked while a file is still reading. A file removed before sending is deleted on the server; the server forgets it after a few hours anyway (comment `attach.js:58`). The attach tooltip says a picture is read by a paid model that can see; the free ones read text.

Model choice: `tset.lead` is the default model (name shown in the first dropdown option, "Default — name"); for superadmins a second `select` lists `choices.models` (value `provider|model`) and a third lists thinking levels `choices.efforts`; the pick is stored in `localStorage` keys `tai.model` and `tai.effort` and sent with each question. Non-owners never see those controls and `mode` is the only choice sent. The three answer modes are Auto, Fast, Deep, stored at `localStorage["tai.mode"]`. If `usePaid` is false the badge says "desk's data only". Fallbacks: if the model fails the other saved companies are tried; if all fail, the desk's own arithmetic answers (page text `:1251`).

Markdown renderer (`markdown.jsx`): hand-written parser to React elements only (no HTML strings, links only `http` or `https` and opened with `noopener noreferrer`). Signed figures (`+1.2%`, `−₹300`, `▲0.8%`) are coloured green or red by a regex. No look-behind in the regex (older Safari).

Other state: `localStorage` `tai.side` (chat list open); chat id kept in the address `?c=` (must match `/^[a-f0-9]{6,32}$/`); chats are listed in groups Pinned, Today, Yesterday, Previous 7 days, Previous 30 days, Older; an exported chat is a Markdown download built in the browser.

## 4. Interfaces (front end)

Routes touched by this scope: `/vdesk` (home), `${ADMIN_BASE}/tradeai` (TradeAI). Everything else in `ux/`, `help/`, `clock/`, `dialog/`, `live/` is a library used on all pages.

Context and mounting: `DialogProvider`, `SnackHost`, `TipLayer`, `ButtonIcons`, `BackToTop` are mounted once in `AdminApp.jsx` (imports at the top of the file). `useAuth()` supplies `user.role` to TradeAI.

Browser storage keys (this scope):

| Key | Store | Owner | Meaning |
|---|---|---|---|
| `vpt.home.fold` | localStorage | Fold | JSON `{sectionId: true}` for folded sections |
| `vpt.home.days` | localStorage | TradingDays | range choice (also the old format, a number of months) |
| `vpt.home.retro` | localStorage | RetroDays | range choice (`last`, `fy`, `custom`, `month`) |
| `vpt.tips` | localStorage | TipLayer | `"0"` turns hover help off |
| `wk-tab:<page>` | sessionStorage | usePageTab | open tab of a page |
| `tai.side`, `tai.mode`, `tai.model`, `tai.effort` | localStorage | TradeAI | chat list open, answer mode, model, thinking |

Window events: `drishti:snack`, `drishti:snack-close`, `vpt-home-fold`, `vpt-tips-changed`.

Component tree of the first screen: `Dashboard` > `FirstSight` > [`Fold`>`IndexStrip`(`Sparkline`, `DayRange`, `TideDial`)] [`statusLine`] [`Fold`>(`Briefing`>`PageAi`, `PicksPanel`)] [`Fold`>`AccountPanel`(charts `Bars`, `Donut` from `stock/review/charts`)] [`Fold`>`MarketRead`] [`Fold`>`PositionsNow`] [`Fold`>`Analytics`]. `Dashboard` also holds `Fold`>`TradingDays` and `Fold`>`RetroDays`(`Reminder`, table, `Fold`>`ExitInsights`(`Coach`)).

## 5. Calculations, signals and determinism

Formulas are given in 3.5, 3.6, 3.8, 3.10, 3.15. The first-screen figures are descriptive (sums, counts, percent changes). The only "signal-like" items on the page (lean, tide, picks, build-ups, forecasts) come from the server unchanged; the browser does not rescore them. The `strength` bar of a pick is the server's `score` clamped for width.

Tests (what is covered): arithmetic of watchlist, account, breadth, movers, build-ups, mix and picks (`FirstSight.test.js`, `HomeDesk.test.js`); Customize switches read nothing; Hide amounts; Retro table columns, filters, paging, month and financial year, print page, escaping, fold behaviour (`RetroDays.test.js`); trading-day counts, FY and custom ranges, 3-year splitting, failed read (`TradingDays.test.js`); snack stacking and offline note; PageKit; the clock's NTP sample and edge ticks; the dialog; markdown; TradeAI attachments, search, mode, growth of the box; the glossary's sentences.

Determinism and time handling:

- `Date.now()` is used throughout; the exchange offset is applied only where `exchangeNow` or `useExchangeNow` is used (`FirstSight`'s `now`, the `LiveClock`). `RetroDays`, `TradingDays` (`istToday`), `Reminder` (`Date.now()+IST`) and TradeAI's greeting (`new Date().getHours()`, local time of the browser, not IST) use the computer's clock. With a wrong computer clock "today" for these ranges could be wrong by a day near midnight.
- IST conversion is a fixed `+5.5 h` offset (`FirstSight.jsx:28`, `exchangeClock.js:171`); India has no daylight saving, so this is correct. The display uses `toLocaleTimeString(..., {timeZone:"Asia/Kolkata"})` in places.
- `Math.random` appears once, for a file's local key (`TradeAI.jsx:1003`); no effect on results.
- Ordering: `boardBreadth` and `movers` sort copies; ties keep input order. `holdingMix` and the positions P&L bars sort descending without a tiebreaker; JavaScript's sort is stable in modern engines.
- Look-ahead and session handling: the sparkline shows the latest session in the candles with the live tick replacing the last point only on the IST "today". After the close, or on a holiday or weekend, the line is the last session's. The morning-before-9:15 case shows the previous session until a new candle exists. The "Before the open" text is hard-coded copy (see 3.7). There is no handling here for the pre-open session (9:00 to 9:08), the closing session or circuit limits; those are the server's. The NSE session list in `TradingDays` falls back to a calendar of weekdays minus the built-in holiday table when the NIFTY history is missing (`:398-401`).
- Survivorship: "Stocks of the Day" record shows only calls that were checked (`record.total.n`); the text says so.

## 6. External dependencies

npm packages imported in scope: `react` (hooks, `useId`, `useLayoutEffect`). No other third-party package is imported by these files (all other imports are in-repo; Grep of `from "` shows relative paths and `react`). Browser APIs: `fetch`, `localStorage`, `sessionStorage`, `MutationObserver`, `ResizeObserver`, `IntersectionObserver` is not used, `performance.now`, `SpeechRecognition` or `webkitSpeechRecognition`, `createImageBitmap`, canvas, `navigator.clipboard`, `window.print`. Endpoints: only same-origin `/api/admin/...` paths (section 3.2 and 3.18); nothing calls a third-party host. Environment variables: none read in this scope.

## 7. Observations for later phases

### (a) Dead or unused code
- verified: `monthsOf` (`TradingDays.jsx:87`) is exported but only referenced inside its own file's definition; the real code uses `monthsBetween`. Grep `-w monthsOf` over non-test files finds only that file.
- verified: `useClockStatus` (`exchangeClock.js:160`) has no non-test importer (`clockStatus` is used in `TopBar.jsx`).
- verified: in `monthsBetween` the last conditional branch `k >= from && k <= to ? k : k < from || k > to ? ... : k` (`TradingDays.jsx:136`) can never reach its final `: k`.
- verified: `isImage`, `prepareImage` are used; `dropFile` is used. `FigureBand` has two users only (`Account.jsx`, PageKit).
- suspected: unused CSS in the 1,991-line `tradeai.css` and the 867-line `first-sight.css` (not checked rule by rule).

### (b) Duplicated logic
- verified: `fin`, `inr`, `signed`, `tone` helpers are re-declared in `RetroDays.jsx:20-23`, `retroPrint.js:8-11`, `ExitInsights.jsx:16-19`, `TradingDays.jsx:29-32`, while `homeData.js:17-28` has another set with different digits (2 versus 0 decimals).
- verified: `istToday` exists in `RetroDays.jsx:25` and exported from `TradingDays.jsx:104`; `rangeOf` exists in both files with different shapes (`RetroDays.jsx:50`, `TradingDays.jsx:115`); month and FY lists duplicated (`monthList`, `fyList`).
- verified: the table's range filter and the retrospective's range are two separate stores (`vpt.home.retro`, `vpt.home.days`).
- verified: the same `GET /analysis/retro` is read by `RetroDays` and `ExitInsights` with the same URL when the filter is "all" (`RetroDays.jsx:318`, `ExitInsights.jsx:247`), every 60 s each.
- verified: three holiday/session sources (built-in table, NIFTY dates, `/market/sessions`).
- verified: TradeAI's `MarketLine` re-reads `/market/context` every 5 s (`TradeAI.jsx:44`) though the home screen reads it every 60 s; two pages open at once poll separately.

### (c) Redundant or heavy polling
- verified: the home screen at market hours makes about: status 60 s, quotes 10 s, context and alerts 60 s each, four candle requests 60 s, board 60 s, daypicks 30 s, summary 30 s, trading status 60 s, retro 60 s twice, discipline 120 s, journal days and sessions 120 s, setup and expiries 180 s each, social 180 s, plus the AI review read. Live topic pokes (max once per 800 ms) can add to this. Folded sections keep polling (`Fold.jsx:91` and header).
- verified: four separate candle requests per minute for the sparklines (`useHomeData.js:69`) rather than one batched call.
- verified: quotes for up to 90 watchlist symbols are requested every 10 s alongside the tick stream for up to 80 symbols (`useHomeData.js:41-43`, `FirstSight.jsx:63`), so the same prices arrive twice at market hours.
- verified: TradingDays refetches the whole range (up to 12 months or a financial year, or custom since 2014) every 120 s and on each topic poke (`TradingDays.jsx:185-204`); a custom range from 2014 reads 3-year chunks in parallel.

### (d) Correctness risks
- verified: `SNACK_MS = 30000` (`SnackHost.jsx:17`) contradicts the file's own header text "5 s by default, 7 s for an error" (`SnackHost.jsx:7-12`) and `snack.js:7` (30 s, errors too). Memory notes say 5 s; the code decides.
- verified: dismissal while the same text is re-sent: `findIndex` matching on `text` (`SnackHost.jsx:135`) compares React elements by reference when `text` is an element, so element notes without a `key` do not de-duplicate.
- verified: `holdingMix` rounds each share with `max(1, round(...))`, so shares can sum to over 100 (`AccountPanels.jsx:21`).
- verified: `AccountCharts` shows the 8 best P&L positions only (`:26`); with more than 8 open positions the worst losses are hidden.
- verified: greeting in TradeAI uses the browser's local hour (`TradeAI.jsx:87-90`), not IST.
- verified: `RetroDays`'s ranges use the computer's clock (`:24-26`), not the exchange clock.
- verified: `Reminder` initial state is `day % LINES.length`; if `LINES` is empty this gives NaN (inferred risk; `LINES` is in another file).
- suspected: `useReads` merges `errors` into state by spreading each time; a poll finishing after unmount is guarded by `alive`, fine. A changed `ms` (e.g. market hours switching from 60 s to 10 s) re-runs the effect and does a fresh read at once (`:33`); each switch causes a burst of re-reads (inferred).
- suspected: `useReads` uses `JSON.stringify(urls)` as a dependency, so the 80 to 90 symbol quote URL string is rebuilt and compared on every render; fine for correctness.
- verified: the picks text "The list is read from 9:20 and refreshed every three minutes" and "No call is made before 9:30" are fixed copy (`PicksPanel.jsx:78, 91`); if the server schedule changes the text will be wrong.
- verified: the TradeAI attach tooltip promises up to 7 MB per file (`MAX_BYTES`) but the server limit is `8mb` raw (`app.js:2214`); consistent (7 < 8), though base64 is not used so no inflation.

### (e) Performance
- verified: `TradeAI.jsx` is 1,428 lines in one file with a `setInterval` every 120 ms for up to 2.5 s after an answer to keep scroll at the bottom (`:1110-1119`).
- verified: `Fold` creates one `MutationObserver` per section; `TipLayer` and `ButtonIcons` each observe the whole `.adm` subtree (`TipLayer.jsx:134`, `ButtonIcons.jsx:90`); a burst of over 60 changed buttons causes a full rescan (`ButtonIcons.jsx:80`).
- verified: `exchangeClock.js` has two never-cleared `setInterval`s, 5 min and 1 s (`:101, 112`); the 1 s watcher runs even in hidden tabs.
- verified: `useExchangeNow(1000)` inside `LiveClock` re-renders the whole bar each second on every page with a `PageBar` (`PageKit.jsx:27`); `FirstSight` uses `useExchangeNow(60000)` and recomputes `accountNumbers` every minute and on every tick overlay.
- suspected: the NIFTY 500 board payload (all rows, `/market/screener/board`) is read every 60 s and mapped on each tick change (`FirstSight.jsx:78-83`).

### (f) Security
- verified: markdown rendering uses React elements only; links restricted to `http`/`https`; no `dangerouslySetInnerHTML` in `tradeai/` (Grep).
- verified: `retroPrint.js` builds an HTML string and writes it into an iframe with `document.write`; values pass through `esc()` (test `RetroDays.test.js:129`); `d.events[].label` is escaped; the `range`, `filter` and `at` strings are escaped. Safe as written.
- verified: attachment upload sends the file body with a custom header `X-Requested-With: vpt` as a CSRF marker (`attach.js:48`); server is `requireAdmin` with limiters (`app.js:2214`). The attachment file type is decided by the server.
- suspected: `TradeAI` sends `effort` and `model` only for superadmins (`TradeAI.jsx:1044`); whether the server re-checks the role for these fields was not read (`server/ai/tradeai.js` belongs to another reader).
- verified: the live "home" page reads account data only where the server guard `requireTrader` allows (`trading/routes.js:46-47`); the client check `own` is cosmetic.
- verified: no key or token appears in these files.

### (g) AI controls, model pickers and settings screens in scope
1. TradeAI answer mode buttons: Auto, Fast, Deep (`TradeAI.jsx:136-140, 418-426`), stored at `tai.mode`, sent in `ask.mode`; every user.
2. TradeAI model `select` ("AI model for this chat"): default or any `choices.models` entry; superadmin only (`:429-436`), stored at `tai.model`.
3. TradeAI thinking-level `select` ("Thinking: ..."), superadmin only (`:437-443`), stored at `tai.effort`.
4. TradeAI gear panel "How TradeAI answers" (superadmin only): default mode `select`, default thinking `select`, checkbox "Use the AI model" (`usePaid`), number "Model answers a day, at most" (0 to 2000, step 10, `paidDailyCap`, saved on blur), read-only list of models in order with measured seconds (`:1259-1321`); saves via `PUT /tradeai/settings`.
5. TradeAI attach button and drop zone: the paperclip (`:389-396`); a picture needs a paid model that can see.
6. TradeAI voice input (`SpeechRecognition`), "Instant" chips (desk data, no AI), suggestion chips, "Related" questions, Retry, edit-and-resend, Stop.
7. First-screen "AI market briefing" (`Briefing` in `FirstSight.jsx:31-38`): `PageAi page="home"` renders its own company and model pickers and a Run button (other reader, `stock/review/PageAi.jsx`); the free NVIDIA model runs by itself, a paid one on a press (header comment `FirstSight.jsx:5`).
8. Exit timing "AI review" (`ExitInsights.jsx` `Coach`): `select` Company (free or paid label), `select` Model, button "Review these days (free)" or "Review with this model (paid)"; posts to `POST /analysis/retro/ai` with `{from, to, only, provider, model}`; free runs by itself on the server, shown as running with an 8 s poll.
9. Settings-type screens in scope: Fold state, Trading days range, Exit timing range and filters, hover-help on or off (switch lives in `Shell.jsx` and `TopBar.jsx`, calls `setTipsEnabled`), Customize switches that feed `show.*` (the Customize card itself is outside scope).

### (h) Features of doubtful value to a trader
- verified: a 589-entry hover glossary and automatic button icons are large pieces of machinery (observers on the whole page) for help text; the benefit is real for a new user, but each is a global cost on every private page.
- verified: the Reminder line and the owner's note beside the exit table are motivational copy (`RetroDays.jsx:88-118`), not data.
- verified: the "Market tide" dial and the "tide score of ±100" are a server composite whose inputs are not shown on this screen; a trader cannot audit it from here (inferred from the display; the formula is in the server context).
- suspected: TradeAI's typed reveal animation (up to 1.8 s) delays reading a finished answer.
- suspected: five separate reads of nearly the same retrospective data (table, insights, the Journal's own page) duplicate server work for a figure that changes only when a trade is saved.

## Items not fully read
- CSS: read by header and structure only; the seven home CSS files, seven ux CSS files, `dialog.css` and `tradeai.css` (about 6,000 lines) were not read rule by rule. The glossary (`help/glossary.js`) was read for its header, selector list, helper functions and the last 110 lines; the middle 590 lines of entries were not read.
- Test files were read through their titles and key assertions via Grep of test names, not line by line.
