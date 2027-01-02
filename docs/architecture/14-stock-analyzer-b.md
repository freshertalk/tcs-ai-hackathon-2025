# 14 — Desk analyzer, second half (`src/admin/stock/analyzer/`, files I to Z, plus the folder's CSS)

Reader 14, Phase 1. Scope: the 17 components `IntradayChart.jsx` … `Watchlist.jsx` that start with an upper-case letter I to Z, their tests (`IntradayPlan.test.js`, `MarketStripPoints.test.js`, `MorningCall.test.js`, `OpenForecast.test.js`, `PositionSizer.test.js`, `SessionHistory.test.js`), and every `.css` file in the folder. Paths below are relative to `src/admin/stock/analyzer/` unless they start with `server/` or `src/`. Line numbers are those of the files as read on 3 Dec 2026.

Terms used once and then assumed: the **Desk** is the page that shows one stock in full (route `/vdesk/...`, component `Analyzer.jsx`). The **rail** is the narrow column on the right of the Desk that holds the "Desk verdict" panel. **Tick** means one price update pushed from Zerodha Kite over the live stream. **PCR** is the put-call ratio. **OI** is open interest, the number of option or futures contracts still open. **IST** is Indian Standard Time.

## 1. Purpose

This half of the analyzer folder draws everything on the Desk that sits around and under the stock's first screen. `StockView.jsx` is the layout of one stock: a sticky head with price, live call and forecast chips, a first-sight panel, the chart, the verdict rail, the AI strip and nine analysis tabs, then forecast cards and a session history table. The other components are its parts: the live order book, the option chain, the market strip (indices, tide, sectors, world brief), the morning call and opening-price forecast, the intraday plan, the position sizer, the daily and intraday SVG charts, the technical panels (score, setups, levels, indicators, history, seasonality), and the verdict panel. Two further components serve other pages: `MarketBoard.jsx` and `Screener.jsx` (the Screener page) and `Watchlist.jsx` (only its search box is still used).

Almost every number on screen is computed on the server and only formatted here. The browser calculates only small things: change in points, percent from previous close, sizing, a few tile colours, heat-map sizes, pressure sparkline history and the streamed overlays on board rows (formulas in section 5).

## 2. File inventory

| File | Lines | Role | Key exports | Imported by (search: `grep -rnE "from ['\"].*/Name['\"]" src`) |
|---|---|---|---|---|
| `StockView.jsx` | 632 | The Desk's layout for one stock; owns the analysis fetch, tabs, chart choice | default `StockView` | `Analyzer.jsx:17` |
| `VerdictPanel.jsx` | 794 | "Desk verdict" panel: live call, call log, movement, factors, swing, long term, circuits, ladder | default `VerdictPanel` | `StockView.jsx:12` |
| `OrderBook.jsx` | 267 | Live five-level depth, pressure gauge, trade flow tiles, 30-second lean | default `OrderBook` | `StockView.jsx:20` |
| `OptionChain.jsx` | 204 | Option chain table, PCR, max pain, walls, bias | default `OptionChain`, `useOptionChain`, `biasTone` | `AiBrain.jsx:16` (reader 13's file) |
| `MarketStrip.jsx` | 323 | Indices, tide, sector ring, world brief, forecast chip | default `MarketStrip` | `Analyzer.jsx:19` |
| `MarketBoard.jsx` | 483 | Any NSE index as a table or heat map, 11 tabs, AI one-by-one | default `MarketBoard` | `Screener.jsx:12` |
| `Screener.jsx` | 444 | Screener page: board, custom scanner, RSI search | default `Screener` | `src/admin/stock/StockReport.jsx:19` |
| `MorningCall.jsx` | 265 | Morning call strip (evening before to 9:45), MIS square-off chip, recap | default `MorningStrip`, `useMorning`, `MisChip`, `MorningRecap` | `DeskGlance.jsx:11`, `StockView.jsx:8` |
| `OpenForecast.jsx` | 275 | Predicted vs actual opening price chips and the working pane | `useOpenForecast`, `OpenChips`, `OpenForecastPane`, `verdictOf` | `AiBrain.jsx:17` |
| `IntradayPlan.jsx` | 439 | Next-session intraday plan card | default `IntradayPlan`, `useIntradayPlan`, `KIND`, `nextTradingDay`, `sessionOf` | `AiBrain.jsx:15`, `src/admin/stock/trade/IntradayResearch.jsx:9` |
| `IntradayChart.jsx` | 261 | 1- or 5-minute candle SVG with VWAP, opening range, plan levels | default `IntradayChart` | `StockView.jsx:13` |
| `PriceChart.jsx` | 288 | Daily candle SVG with EMAs, Bollinger, Supertrend, volume, RSI | default `PriceChart` | `StockView.jsx:6` |
| `Panels.jsx` | 452 | Tab bodies: `ScoreCard`, `Setups`, `Levels`, `Indicators`, `History` | those five | `StockView.jsx:9` |
| `Seasonality.jsx` | 109 | Month-by-year return grid and weekday table | default `Seasonality` | `Panels.jsx:3` |
| `SessionHistory.jsx` | 312 | Last 30 sessions and all daily bars as sessions, months, years; CSV | default `SessionHistory` | `StockView.jsx:26` |
| `PositionSizer.jsx` | 152 | Share count from capital and risk percent | default, `sizePosition` | `StockView.jsx:10` |
| `Watchlist.jsx` | 294 | `SymbolSearch`, `Lists`, `notAutofill`, default `Watchlist` aside | `SymbolSearch`, `Lists`, `notAutofill`, default | `Analyzer.jsx:16` and `src/admin/stock/watchlist/WatchlistPage.jsx:24` take only `SymbolSearch`; `notAutofill.test.js:1` takes `notAutofill`. **No importer of default `Watchlist` or `Lists`** (searched `import .*Watchlist"`, `<Watchlist`, `<Lists`). |
| `MarketStripPoints.test.js` | 30 | Checks the points-change figure beside each market chip | none | jest |
| `IntradayPlan.test.js` | 77 | Next trading day skip of weekends and holidays; plan render; tick-box checklist | none | jest |
| `MorningCall.test.js` | 101 | Morning strip, down-call chance, rules fallback, MIS chip countdown, recap, Desk glance handover | none | jest |
| `OpenForecast.test.js` | 178 | Chips before/after open, auction indicative, working pane, record | none | jest |
| `PositionSizer.test.js` | 66 | `sizePosition` rounding, cash cap, rejects bad input; also `format.js` helpers | none | jest |
| `SessionHistory.test.js` | 78 | Row maths in `sessionRows.js`, paging, month and year grouping | none | jest |

CSS files (all 22 in the folder): see section 3.13.

## 3. How each feature works today

### 3.1 `StockView.jsx` — the Desk's layout for one stock

**What it fetches.** On mount and whenever the symbol, the chart length or live mode changes, `load()` calls `GET /api/admin/market/analysis/:symbol?bars=N` (`StockView.jsx:314`) and, only when the connection mode is `kite`, `GET /api/admin/market/intraday/:symbol` (`:318`). A stock opened a moment ago is drawn at once from the cache (`peek`, `:312`). While the market is open and Zerodha is connected it re-reads both **every 60 seconds** without flicker, and also at once when the server publishes the live topic `market` (`everyVisible(..., 60000, { topics: ["market"] })`, `:334`). Other hooks it starts: `useVerdict` (polls `/api/admin/market/verdict/:symbol` every 2 seconds in market hours and every 5 minutes otherwise: `useVerdict.js:107`, reader 13), `useHorizon`, `useAhead`, `useMorning` (every 20 s), `useTripwires`, `useTape` (1-minute bars, fetched only while that chart is on screen, `:290`), `useCopilot` (asked only when something happens, never on a loop, `:291-297`), and `OddsChip`, which calls `GET /api/admin/market/edge/:symbol` once per symbol (`:170`).

**What is on the first screen, in order (top to bottom, wide screen of 1280 px or more).** The DOM order is in `StockView.jsx:425-630`; the CSS grid areas that place it are in `desk4.css:650-663`.
1. *The head* (`.sv__head`, sticky, `:429`). It holds the `Ticker` (`:207`): symbol, a "Odds" chip (best measured-odds call from the Advisor and its A/B/C grade), the live-call chip and score text, the MIS square-off notice (`MisChip`), the two forecast chips (`ForecastChips`, from `HorizonCard.jsx`), the live price with change and a streaming sub-line, and the order buttons (`TradeButtons`, drawn only for the account owner).
2. *Notes* (`.sv__notes`, `:466`): a red "Not live" alert if the analysis is stale, or an info line if a refresh failed.
3. *First-sight panel* `DeskGlance` (`:482`, reader 13's file): price today, trend, momentum and range, key levels; before 9:45 the morning call leads it.
4. *The verdict rail* (`VerdictPanel` with class `sv__rail`, `:497`) goes in the right column from the top of the "low" row down (`desk4.css:652-660`), sticky and scrolling on its own. Below 1280 px it is instead the first tab, "Verdict" (`:423`, `:594`).
5. *The chart* (`.sv__low > section.sv__chart`, `:500`). Four modes: "Chart" (the full `ProChart`, default when nothing is stored), "Intraday · 1 min", "Intraday · 5 min", "Daily" (`PriceChart`) with ranges 3M/6M/1Y/2Y = 66/130/260/520 bars (`:46-51`). The choice is stored in `localStorage` key `vpt.desk.chart` (`:56`). 1-minute needs the live mode; 5-minute needs the verdict's tape; otherwise it falls back to Daily (`:401`).
6. Under the chart, in the left column: `DeskReview` (charts and AI analyst for the stock, `:568`), then the "AI strip" `AiBrain` (`:572`), then the tab block (`:575`).
7. The tab block has nine tabs (`:35-45`): Reading (`ScoreCard`), Behaviour & AI, Setups, Levels, Indicators, AI strategist, Position size, Backtest, History. The first-shown tab is "Reading" on a wide screen.
8. The forecast cards (`ConsensusCard`, `HorizonCard`, `AheadCard`, `EvidenceCard announce`, `:617-625`).
9. Outside the grid: `SessionHistory` (`:629`). After the whole `StockView`, `Analyzer.jsx:334` places the foldable day board `DayBoard`, then a disclaimer footer.
On the page above the stock, `Analyzer.jsx:241-277` puts a toolbar (connect button, stock search, status line, Watchlist and Day-board buttons) and the `MarketStrip`.

**Since 2 Jan 2027** the chart is not on the Desk. The owner reads candles in Kite; an exact copy of Kite's chart is not possible here (Kite uses licensed chart libraries, the desk has TradingView's open-source Lightweight Charts). Its place holds `IntradayData.jsx`: the session clock, the move over 1 minute to 1 hour, the ranges for 5, 15 and 60 minutes and the close on one scale, pace, volume, trend, NIFTY, the order book in short (`OrderBook brief`), the volume by price and the day in quarter hours. The arithmetic is in `dayData.js`; nothing is fetched for it (`bestcast` carries `ahead`, with the pace). Links open this stock in Kite and on `/vdesk/chart/SYMBOL`, where `ProChart` now lives alone and draws the live call from the verdict. `PriceChart.jsx`, `IntradayChart.jsx`, `useTape.js`, the chart modes, `vpt.desk.chart` and the chart preference are gone, and the phone's part "Chart" is "Intraday". Where the text below speaks of the chart, its modes or its height, it describes the Desk before this.

**Since 30 Dec 2026** what stands under the chart on a wide screen is one part at a time (`DeskParts.jsx`, `DeskPartsBar low`): "Verdict & news" (the day's figures, the news, the verdict rail beside them), "AI" (`AiBrain`, open), "Technicals" (the tab block, "Behind the forecast", the guide) and "Market" (the followed stocks' next minutes and the day board). A part is made on its first opening and its readings wait while it is hidden. The Desk went from 3,555 px to about 2,100 px at 1440 px wide.

**Measurement.** `useCockpit` (`:94-161`) writes the head's height to the CSS variable `--dk-head`, the grid's top offset to `--dk-grid-top`, and sets the chart height as `clamp(380, window.innerHeight − dock height − plot top − 14, 640)` when the screen is at least 1101 px wide (`:70`, `:114-117`). It uses a 40 ms timer, not an animation frame (`:124`), plus a `ResizeObserver` on the head, the positions dock `.tm-dock`, `.an__desk`, `.mk` and `.dg`.

**Which price leads.** `px = streamed quote.last` if the quote came from the stream, else the verdict's live `last` if `quoteLive`, else the polled quote, else the last daily bar (`:387-396`). Change and percent are recomputed in the browser from `prevClose`: `px − pc` and `(px − pc)/pc × 100` (`:397-399`). The Ticker separately reads the tick directly and flashes for 700 ms on each change (`:207-226`).

**Failure paths.** Loading shows `Loading`; an error shows a card with "Try again"; fewer bars than the server needs shows its `message` (`:365-384`). Missing live data hides the 1-minute button (`disabled={!live}`, `:512`).

### 3.2 `VerdictPanel.jsx` — the "Desk verdict"

Pure display of the object returned by `/api/admin/market/verdict/:symbol` (`useVerdict`, reader 13). Sections in order (`:634-791`): header with an IST clock (from the NSE clock offset, `:39-43`) and Refresh; a row of jump buttons built by reading the panel's own headings from the DOM (`RailJumps`, `:555-592`, hidden when fewer than three sections exist); the **live intraday call** (`LiveCall`, `:78`): state long / short / wait / no trade, headline, score with the "tape" and "market" parts and the needed threshold, entry, stop, risk per share, targets, next levels, early warnings, a session bar with marks at 9:30, 11:30, 1:30, 2:45 and 3:15 on a scale of 375 minutes from 9:15 (`:48`); the co-pilot slot, the compact intraday chart (narrow screens only), the order book slot; the call log (last 40 call changes and tripwire events, `:184-227`); the three-horizon summary; the "as of" line; movement tiles (change, gap, since open, VWAP, 15 and 30 minutes, range used, volume pace, 5-minute RSI, opening range, and a day-range band, `:242-279`); the score "factor by factor" (`:282`); swing and long-term blocks (`:347`, `:462`); circuit limits (`:705`); "what argues against"; and the level ladder (`:757`). When the live call is off (market shut) it shows next-session long and short triggers instead (`:685-699`). Every figure is a server field (`v.day.*`, `v.swing.*`, `v.longTerm.*`, `v.circuit.*`, `v.ladder`); the browser only formats.

Text risks: the line "the call is recomputed every 2 seconds" (`:671`) matches the 2-second poll in `useVerdict.js:107`; the comment in `StockView.jsx:392` says "every 5 s" and is out of date.

### 3.3 `OrderBook.jsx` — order book panel

**Source.** The component reads the live tick for the symbol through `useTick` (`:127`). `tick.depth` holds up to five bids (`b`) and five asks (`a`) as `[price, quantity, orders]` (`:26-29`), `tick.buyQty` and `tick.sellQty` the whole-book totals (`:188`), and `tick.flow` the server's flow reading. The page opens the Kite stream for the open stock "in focus" (`Analyzer.jsx:171`), and only then do ticks carry depth and flow. There is no polling: it re-renders on each tick.

**Fresh-ness.** As fresh as the last tick, which Kite sends a few times a second; the footnote says "a few snapshots a second" (`:261-264`). The sparkline takes one pressure sample per second and keeps 180, three minutes (`HISTORY = 180`, `:13`, `:135-143`).

**What it shows.** Header with a green dot and the spread (`flow.spread`, ticks); the two ladders with orders, quantity and price and a bar scaled to the biggest level (`:173`); "5 best" totals computed in the browser by summing the visible levels (`:174`) and "whole book" totals from the tick; an alert when one side is empty ("what a stock locked at its circuit looks like", `:194`); the pressure number from −100 to +100 with label, gauge and sparkline; six tiles (near-the-price imbalance, whole-book imbalance, traded 30 s, 60 s, 5 min signed volume, average order size); a wall alert; the 30-second lean card.

**Server formulas (verified in `server/market/flow.js`).**
- Depth imbalance near the price: weights `[1, 0.8, 0.6, 0.4, 0.2]` by level (`flow.js:24`, `:51`), result −1…+1; shown as percent.
- Whole-book imbalance: `(buyQty − sellQty)/(buyQty + sellQty)` (`flow.js:79`, `:97`).
- Traded delta: each burst of volume is signed +1 if the last price is at or above the previous ask, −1 if at or below the previous bid, else by the price direction, else the previous sign (`flow.js:150-160`); summed over 30 s, 60 s and 300 s windows (`:170-180`).
- Pressure: `round(100 × clamp(0.35·imbalance + 0.25·microEdge + 0.25·ratio60 + 0.15·imbalanceTotal, −1, 1))` (`flow.js:227`). Label: ≥ 30 "Buyers pressing", ≤ −30 "Sellers pressing", else "Balanced" (`flow.js:294`). `microEdge` is the micro-price offset inside the spread (`flow.js:62-69`).
- Wall: the biggest level on a side if at least 3× the average of the others on that side (`flow.js:82-87`); `times` is that ratio.
- The 30-second lean: a small logistic model with eight features, trained online by one gradient step per scored example (`rate = 0.05`, `flow.js:119`, `:231-258`). An example is scored 30 seconds later: up if the mid price rose by at least `max(tick, spread/2)`, down if it fell by that much, otherwise discarded as flat. It offers no lean until `minTrain = 60` examples are scored (`:119`); the direction is "up" if p ≥ 0.55, "down" if p ≤ 0.45, otherwise "none" (`:271`); it is "reliable" only if the last at least 20 of the last 60 scored calls were right at least 55% of the time (`:269-270`). The browser shows `lean.hitRatePct`, `lean.recentRatePct` and the chip "No better than a coin today — ignore it" when 20 or more calls are scored and it is not reliable (`OrderBook.jsx:102-109`). The model is per symbol and lives in server memory (inferred from `st` state; not persisted in what I read).

**When closed or not streaming.** The panel shows an explanatory note, not zeros (`:158-171`). Indices have no book. The tooltip says "One tick is ₹0.05" (`:151`), a fixed assumption that is wrong for some instruments (ETFs trade in ₹0.01 ticks).

### 3.4 `OptionChain.jsx` — option chain

**Where it appears.** Not on the Desk's own tabs: it is imported only by `AiBrain.jsx:16` (the AI strip, reader 13), which renders it in an expandable pane, and `useOptionChain` is used there for the strip's bias chip. The component takes `data` from its caller or reads for itself.

**Source and freshness.** `GET /api/admin/market/options/:symbol[?expiry=YYYY-MM-DD]` (`OptionChain.jsx:28`; route `server/market/routes.js:229`, role `requireAdmin`, 120 requests per minute). The hook reads once and then every **60 seconds** (and on the `market` topic) regardless of whether the market is open (`:32`; the doc comment on `:20` says "every ten otherwise", which the code does not do). The server caches each chain per underlying and expiry for **30 seconds in market hours and 10 minutes otherwise** (`server/market/service.js:1419-1420`), so the real refresh is at most every 30 s while open. It builds the chain from Zerodha's quotes on the NFO contracts: the 12 strikes below and the 12 above the strike nearest the spot (`strikes = 12`, `service.js:1411`, `:1446`), plus the nearest future; the contract list is downloaded once a day (`derivatives()`, `service.js:1375-1400`). If Zerodha is not connected it returns `available:false` and a reason; a stock outside the F&O list says so. OI change is against the last reading saved during the previous session in a document (`OI_DOC`), written at most once a minute (`service.js:1455-1469`, `OI_DOC` = `market/oi-snapshots.json`, `service.js:44`). So the "OI chg" column is "change since yesterday's last saved snapshot" and the footer prints the snapshot time (`OptionChain.jsx:200`).

**What it shows.** Header badge with the bias label and score; expiry buttons (first four expiries); tiles for PCR by OI and by volume, max pain, resistance (call wall) and support (put wall) with their OI, ATM IV and skew, expected move per day and by expiry, spot and future with the futures build-up; the bias votes and cautions; the table (calls on the left: OI with a bar scaled to the largest OI on screen, OI change, volume, IV, last price; strike in the middle; puts mirrored).

**Server formulas (verified `server/market/options.js`).**
- PCR (OI) = total put OI ÷ total call OI over the strikes read; PCR (volume) likewise (`options.js:110-111`). Rounded to 2 decimals.
- Max pain: for each strike P, sum over all strikes of call OI × max(0, P − K) plus put OI × max(0, K − P); the strike with the smallest sum (`:114-126`).
- Walls: the top three strikes by OI on each side (`:128-135`); resistance and support are the largest.
- IV and delta by Black-76 on the future's price (`options.js:91-99`, `black76`/`impliedVol` calls; footer says so, `OptionChain.jsx:200`); `yearsTo` uses expiry at 15:30 IST.
- PCR vote: `clamp((pcr − 1)/0.45, −1, 1)`, replaced by ±0.3 at the extremes (PCR ≥ 1.7 or ≤ 0.45), weight 1.5 (`:163-168`).
- Build-up label from price change and OI change signs (`options.js:65-71`).
The bias score is "one factor, not a call" (`OptionChain.jsx:83`), also used by the Intraday Plan (`service.js:1315-1345`) and the open forecast tilt.

**Browser calculations.** Only the OI bar width (`oi / maxOi × 100`, min 2), the distance of max pain from spot `(maxPain − spot)/spot × 100` (`:107`), and the in-the-money shading by `strike < spot` (`:187`).

### 3.5 `MarketStrip.jsx` — the market around the stock

Mounted by `Analyzer.jsx:277` when connected to Kite. It calls `GET /api/admin/market/context` (route `server/market/routes.js:149`) at once and then every **10 s in market hours, every 60 s otherwise**, plus the `market` topic (`MarketStrip.jsx:188-204`). The server caches the context for 15 s when ticks are streaming and 6 s otherwise (`service.js:1712`), so polling is mostly cached. All chips whose symbol the server can stream (indices, GIFT Nifty, USD/INR, crude, gold) are subscribed on the live stream (`:206-209`), so each chip moves per tick.

What it shows: the **tide** (label, signed score, `TideMeter`), the **sector ring** (`SectorRing`: sectors up, down, flat), the chips (Nifty, Sensex, Bank Nifty, India VIX, GIFT Nifty, USD/INR, crude, gold, whatever the server returns as available), a "World" mood chip, the NSE forecast chip from the world (`ForecastChip`, `GlobalMarkets.jsx`), and a button that opens a panel with the tide's factor list, VIX level, sector bars, notes and the on-demand **World brief**.

**Server meaning (verified `server/market/context.js`).**
- "Breadth" here is *sector* breadth over ten sector and index quotes (IT, Auto, Pharma, Metals, FMCG, Energy, Realty, PSU banks, Financials, Midcaps; `context.js:23-34`), counting up if the change is above +0.1% and down if below −0.1% (`:116-118`). It is not an advance/decline count of stocks. The stock advance/decline count lives on the Market board (3.6).
- Tide score = sum of: Nifty vs yesterday's close `clamp(chg/0.6)·25`; Nifty since the open `clamp(fromOpen/0.4)·25`; Nifty place in the day's range `(pos − 0.5)·2·15`; 5-minute trend of 9 versus 21 EMA, ±15 (±8 if price is not beyond both); Bank Nifty since open `clamp(x/0.5)·10`; sectors `((up − down)/total)·10` (`:131-142`). Clamped to ±100; label "Rising" at ≥ 30, "Falling" at ≤ −30, else "Slack" (`context.js:145`). Max possible 25+25+15+15+10+10 = 100.
- VIX level: ≥ 22 high, ≥ 16 elevated, ≥ 12 normal, else calm (`:159-160`).
- The Sensex is displayed, never counted in the tide (`:187` comment).
Browser calculation (`Chip`, `:21-38`): change in points = last − prevClose, or when the previous close is missing, `last / (1 + pct/100)` worked back. The sector bar width is `min(50, |pct| × 20)` per cent (`:299`).

**World brief (`WorldBrief`, `:41-180`).** `GET /api/admin/ai/world` on mount reads the stored brief free. The button "Get the world brief" / "Refresh (new web search)" is a `POST /api/admin/ai/world` (`server/ai/routes.js:70`, limited to 12 an hour) that runs an AI web search ("about a minute", token counts shown). It is click-only and shown only when an AI key is configured; otherwise a link to the AI settings. External `http(s)` source links are filtered by `safeUrl` (`:19`) and open with `rel="noopener noreferrer"`.

Test `MarketStripPoints.test.js` checks the points-change figure for three cases (previous close sent, not sent, flat day).

### 3.6 `MarketBoard.jsx` — market board

**Source.** `GET /api/admin/market/screener/board?index=ID` (route `server/market/routes.js:140`, 240 per minute; `service.js:1626`; `server/market/universe.js:307-400`). The board loads at once and, if the response says `live`, refreshes **every 15 s** while the page is in front and on the `market` topic (`MarketBoard.jsx:178-181`). Closed market: no polling, "Last session — closing figures". The index choice is in `localStorage` `vpt.board.index`, the heat/table view in `vpt.board.view`, the tab in `sessionStorage` `vpt.board.tab`.

**Server fields (verified `universe.js:329-378`).** Each row: last, prevClose, change, changePct, open, high, low, volume, `vwap` (Zerodha's `avgPrice`), `vsVwapPct = (last − vwap)/vwap × 100`, `turnoverCr = volume × vwap / 1e7`, `relTurnover = turnoverCr ÷ the stock's stored 20-day average turnover` (field `rec.to`), 52-week high and low = max/min of the last 250 stored daily closes together with today's high, low and last, `fromHigh52Pct`, `fromLow52Pct`, daily RSI(period 14) with the live price as the newest bar and yesterday's RSI. `breadth` is advances, declines and unchanged counted over the rows (`:389-391`). RSI exists only for stocks whose stored history is not stale (after a split or bonus they get `null`).

**Tabs (browser filters, `:20-32`).** Top gainers (changePct > 0, sorted descending), losers, Most active (by turnover), Volume surge (`relTurnover ≥ 1.5`), RSI overbought (≥ 70), oversold (≤ 30), Above/Below VWAP, Near 52-week high (`fromHigh52Pct ≥ −3`), Near 52-week low (`fromLow52Pct ≤ 3`), All. Search by symbol or name; a click on a header re-sorts.

**Live overlay (browser calculation, `:226-253`).** The first 80 rows of the shown tab take Zerodha ticks between the 15-second reads (`useLiveTicks(liveSyms)`): `last`, `changePct` (rounded to 2 dp) and `vsVwapPct = (tick.last − r.vwap)/r.vwap × 10000/100` are replaced from the stream, redrawn once a second. RSI, turnover, 52-week values update only with the next read, so a row can show a live price with an RSI from up to 15 s earlier. The tab counts and filters use the overlaid rows.

**Display.** Header: index picker (grouped), live badge, source line ("x of y stocks priced · RSI for n"), the Nifty 50 figure, `SensexNow`, a green/red advance-decline bar, counts. Under it `ScreenerInsights` and `PageAi` (AI review, reader of `review/`), the tabs, and the table with 19 columns, the index's own row first, or the **heat map** (tile area is `sqrt(turnover/max)`; colour by `changePct` with intensity `min(1, |c|/max(2, max|c|))`, `:95-125`).

**AI controls.** The bar "AI, one by one" (`:358-386`): choose top 3, 5 or 10 shown; buttons "AI Live" and "AI Research" run `POST /api/admin/ai/ensemble/{live|research}/:symbol` for each stock one after another, polling `GET /api/admin/ai/ensemble/job/:id` every 1.5 s until done (`runAi`, `:193-214`). Each stock is one of the day's AI runs; nothing starts without a press; "Stop" ends the loop. After a rate error it waits 8 s. "AI Live" is disabled when the market is closed. Results appear as chips in the AI column.

### 3.7 `Screener.jsx` — the Screener page

Three tabs kept mounted behind `PagePart`: Market board, Custom scanner (`CustomScan`, reader 13), RSI search (`:21-25`). Head card, sticky bar with four figures (stock list size, daily closes to, last RSI search count, Zerodha state).

- `GET /api/admin/market/screener/status` once (`:103`), then every **2 s** while a history download is running (`:116-119`).
- Download buttons: `POST /api/admin/market/screener/sync` (with `force` for "Download again"), `/stop`. The first download pulls about a year of daily bars for about 500 stocks at three requests a second, "about three minutes" (`:247-249`).
- RSI search: `GET /api/admin/market/screener/rsi?min&max&period&minTurnover[&funds=1]` (`:143`; `service.js:1655`, `universe.scan`). Conditions: about (±2 clamped to 0–100), at most, at least, between. Period 14, 7, 21 or 2. Traded-value filter default ₹100 crore a day (the owner's choice of 16 Nov 2026, comment at `:93`). Results show up to 600 rows (`result.truncated`); the first 120 rows take live prices from `useLivePrices` and `liveRow` (`src/admin/live/prices`) while RSI stays as found (`:158-160`). Ordering by RSI, change today, turnover or name is done in the browser (`:161-163`).
- Colour: RSI ≥ 70 is red (`is-down`), ≤ 30 green (`:396`); the text says this describes how far price has run and is not a signal.

### 3.8 Morning call and opening-price forecast

**`MorningCall.jsx`.** `useMorning(symbol)` calls `GET /api/admin/market/morning/:symbol` (route `server/app.js:1812`, 240 a minute) now and **every 20 s** and on the live topic `morning` (`:26-45`). The strip shows only if `m.show` is true (from the evening before to 9:45 per the file header). Stages: next session, pre-market, pre-open 9:00, auction price set (9:08), opening (every 5 minutes from 9:15 to 9:45), handover to the live call (`STAGE`, `:15-22`). It shows the lean (side and, when the engine is a trained model, "n% of similar test sessions went that way by 9:45"; with the fixed-rules engine it says "no record yet", `:177-180`), figures for the open (or auction price or indicative price), the next 15 minutes, 9:45 with a band that held 70% of 9:45 prices in the test sessions, the first-30-minute range and the day range with the expected close, the `RangeMap` (reader 13's `DeskTopVisuals.jsx`), a plan sentence, and a "Why · record" fold: the model's drivers or the fixed-rule votes, the live readings (gap, market gap, futures build-up, pre-open order imbalance, order-book buy share, world lean, setup lean), the model's test record and the live record by stage, and today's calls. A superadmin sees a button "Learn from the stored history now" (`POST /api/admin/market/morning/learn`, role `requireSuper`, `app.js:1813`) only when no model is trained (`:113-120`).

`MisChip` shows "MIS auto square-off 3:12 PM" from the server's `squareOff` object, with a countdown in the last 60 minutes of a weekday and "done for today" after it until 15:30 (`:48-64`). Time is exchange time: `useExchangeNow(15000)` plus 5.5 h, read as UTC fields (`:51-52`). `MorningRecap` is one sentence after 9:45 giving the latest call's result.

**`OpenForecast.jsx`.** Hook `useOpenForecast` calls `GET /api/admin/market/open-forecast/:symbol` (`app.js:1403`, 180 a minute) every **60 s** and on topic `open` (`:22-40`). Two chips ("Predicted open", "Actual open") show the blended predicted price, gap from the last close, the 70% band, and from 9:16 the real opening price with "forecast ₹x high/low", "in band ✓". Phases: `next` (after close, day label), `pre` ("today · updating"), `auction`, final at 9:00. The working pane shows each estimate with its weight (four experts: flat = previous close, index gap × the stock's measured sensitivity, yesterday's behaviour plus the index gap, plus chart/AI research/options/news tilt), the blend with the stock's own bias, the cue, the stock's record, what has been learned and a backtest. All numbers are server fields; only `verdictOf` does arithmetic (`off = |errRs|`, direction label, `:43-48`). `AiBrain.jsx` places these chips in the AI strip.

### 3.9 `IntradayPlan.jsx`

`useIntradayPlan(symbol)` reads `GET /api/admin/ai/intraday/:symbol` (`server/ai/routes.js:135`, 120 a minute) at once and **every 15 minutes**, also on topics `open` and `market` (`:42-60`). Despite the route path the handler is arithmetic only: the file header says "No AI is called" (`:5-8`), and the footer repeats it (`:435`). It renders the decision (LONG / SHORT / RANGE BREAK / WAIT / AVOID, `KIND`, `:19-25`), "plan strength" 0–100 (server blend of outlook evidence and past record, tooltip says not a probability), expected open with the GIFT Nifty cue times the stock's beta, expected range, direction with "closed up x% of n sessions after days like this", the record of the plan, a range bar, long and short plan cards (trigger, stop, two targets, risk per share), the level ladder, "for" and "against" lists, a checkbox checklist (ticks are local state, `:218-237`), "how the stock trades inside a day" habits (median range, opening range, first break held, trend days, VWAP side held, gaps filled, open drive), and the plan's rules replayed on past sessions (with a cost percent) and the latest trades. `nextTradingDay` skips weekends and the holidays in `../holidays.js` (`:29-36`, loops at most 14 days); the test checks that 24 Nov 2026 is skipped. `sessionOf` returns `nextSession` while the market is open, else the next trading day after the last bar (`:39`). Also used by `trade/IntradayResearch.jsx`. Where the plan appears on the Desk: inside `AiBrain.jsx` (reader 13).

### 3.10 Charts

**`PriceChart.jsx`** (daily). Dependency-free SVG drawn at the container's pixel width (`ResizeObserver`, `:55-68`). Input `chart` arrays `t, o, h, l, c, v, ema20, ema50, ema200, bbUpper, bbLower, supertrend, supertrendDir, rsi, markers` and `levels` from the analysis; nothing is recomputed. Price pane height: width < 560 → 230, else `clamp(340, innerHeight − 500, 620)`. Overlay toggles: EMA 20/50/200 (on), Bollinger (off), Supertrend (off), setup markers (on). The y-range includes EMAs and Bollinger when shown plus 4% padding (`:73-92`). Support and resistance lines: two nearest of each (`:177-182`). Crosshair reads OHLC, volume, RSI. Candle body width `clamp(1, step × 0.7, 12)`.

**`IntradayChart.jsx`** (1-minute and 5-minute). Props `tape` (bars with `t`, `o,h,l,c,v`, `w` = VWAP), `call` (live plan or triggers), `last`, `fast`. The time axis is fixed from 9:15 to 15:30 so empty space on the right is the remaining time (`tapeAxis.js`); 1-minute view zooms to the last 60 or 120 minutes or the full day (`SPANS`, `:14-18`); default 60 on phones, else 120 (`:60`). The forming candle follows the live price: `c = last`, `h = max(h,last)`, `l = min(l,last)` (`:92-95`) — this is the one browser rewrite of a bar. Levels drawn: the live plan's entry, stop and targets, or the two triggers; on 1-minute the last swing high and low; the previous close; levels more than 0.7 × the visible range away are left off and counted in the legend (`:107-123`). Shaded "no fresh entries" zones: 9:15–9:30 and 14:45–15:30 (`:135`, `NO_ENTRY_AFTER = 14·60+45`, `:12`). **Inconsistency:** `IntradayPlan.jsx:332` says entries only "before 3:00 PM", `VerdictPanel.jsx:71` says "2:45 PM cut-off for new entries", the chart legend says "after 2:45" (`:254`). The server rule is the authority (not read here).

### 3.11 Technical panels, sizer, history, seasonality

**`Panels.jsx`** (all server fields from `/api/admin/market/analysis/:symbol`).
- `ScoreCard`: the −100…+100 technical score with factors grouped by `f.group`, sum of points per group; arrow position `(value + 100)/200`; green ≥ +20, red ≤ −20 (`:16-17`).
- `Setups`: seven rule-based setups (text at `:91`) sorted triggered first then by share of conditions met; long only; each with conditions ticked, plan with entry reference = last close, stop, R-targets, "Size this trade" which opens the sizer with a seed; warning signs from the last 5 sessions; "Setups need about 200 trading days of history".
- `Levels`: 52-week range, supports and resistances with touch counts, ATR(14), pivots R3…S3 and CPR for the next session, 20/50/200 EMAs and 50/200 SMAs with distance (computed in the browser as `(x − last)/last × 100`, `:213`), and today's VWAP and opening range when the intraday read exists.
- `Indicators`: a list of 19 values (RSI 14 and 2, MACD, ADX, ±DI, stochastic, Supertrend (10, 3), Bollinger, ATR, ROC20, volume vs 20-day average, turnover, 20-day and 55-day highs, annualised volatility) with how-to-read notes (`:322-342`).
- `History`: returns for 1 day to year-to-date, year by year bars, `Seasonality`, drawdown, and relative strength against the index.

**`Seasonality.jsx`**: one fetch `GET /api/admin/market/seasonality/:symbol` (`src/…/routes.js:239`), shows up to the last 10 years of monthly returns coloured by size, average, median-in-tooltip and "rose" percentage, plus weekday averages. Cell shade `color-mix` with strength `12 + 58·min(1,|x|/max)` percent (`:12-16`); max is at least 4%.

**`PositionSizer.jsx`**. Pure arithmetic in `sizePosition` (`:17-42`): `budget = capital × risk%/100`; `perShare = entry − stop`; `byRisk = floor(budget / perShare)`; `byCash = floor(capital / entry)`; `qty = max(0, min(byRisk, byCash))`; targets at 1R, 2R, 3R as `entry + r × perShare`. Long only (stop must be below entry). Capital default ₹5,00,000, risk 1%; remembered in `localStorage` key `vpt-sizer` (`:7`). Warns above 2% risk. No charges or slippage, stated in the page. It reseeds when `seed.at` changes (`:53-58`), by a setup's button, a live-call button or a new stock. Default seed in `StockView.jsx:601-606`: entry = price, stop = `price − 1.5 × ATR` rounded to paise. No intraday leverage or short sizing; the verdict panel tells shorts to divide risk money by risk per share (`VerdictPanel.jsx:153`).

**`SessionHistory.jsx`**. `GET /api/admin/market/candles/:symbol?interval=day` (route `routes.js:253`, 240 a minute). Cached view first (`peek` for 10 minutes), a read at once, and **every 60 s** only when live and market hours (`:146`). Rows built by `sessionRows.js` (reader 13): change vs previous close, gap %, range %, close-in-range %, volume vs the prior 20 sessions, value estimate. Two cards: last 30 sessions with a summary (return, high, low, up/down days, average volume and range, best and worst day), and all history (up to ten years) by sessions (100 rows a page with "Show more/all"), months or years; a year filter; "Download CSV" builds a Blob in the browser. Today's bar is marked "live" when `marketHours` and the last bar's date equals the IST date (`:11`, `:161`).

### 3.12 `Watchlist.jsx`

`SymbolSearch` is the live search box used by the Desk toolbar (`Analyzer.jsx:246`) and the Watchlist page: after two characters it waits 250 ms and calls `GET /api/admin/market/search?q=` (`:26`); Enter picks the first not-yet-added match; `notAutofill` drops a value with an "@" that appears in one jump of more than 3 characters (a password-manager fill, `:238-241`). The component `Watchlist` (an `aside` with order buttons My order, Strongest, Weakest from `radar.js`, rescan, list switcher `Lists`) and `Lists` have no importer: the watchlist has had its own page since 29 Nov 2026 (`Analyzer.jsx:266`, `desk-one.css:1`). So about 240 lines of that file and the `.wl` CSS rules are dead (see 7a).

### 3.13 CSS — how the layout generations relate

`Analyzer.jsx:23-28` imports, in this order: `analyzer.css` (base, 4,515 lines), `desk.css`, `desk2.css`, `desk3.css`, `desk4.css` ("loaded last, it settles the layout"), `desk-one.css`. `desk-top.css` is imported by `DeskTopVisuals.jsx:12`, not by the Desk file. The root is `<div class="an dk dk4">` (`Analyzer.jsx:240`) and, in the private area, ancestors `.adm .tm`. Specificity grows with each file, so a later file wins over an earlier one for the same property: `desk.css` selectors begin `.an.dk`, `desk2.css` `.an.dk`, `desk3.css` `.tm .an.dk`, `desk4.css` `.adm .tm .an.dk4` (five classes), `desk-one.css` `.adm .tm .an.dk4 .an__grid.an__grid--one`.

| File | Date in header | What it settles | Still in force? |
|---|---|---|---|
| `desk.css` (571) | design 1 (refined) | tokens `--dk-r`, `--dk-gap`, shadows (`:10-24`); surfaces; ticker row; AI strip (`.ab`) bar; segmented controls for `.sv__tabs`, `.sv__ranges`; fade-in; watchlist rows; verdict rail narrower (two-column `.sv--desk` grid at ≥ 1280 px: `grid-template-columns: minmax(0,1fr) clamp(360px,25vw,470px)`, `:395-408`); ticker wraps | Partly. Tokens, tab and chart switches, AI strip, ticker and the `.sv--desk` columns are in force (`desk4` re-uses `--dk-r`). Rules for `.sv__stats`, `.dk-range`, `.dk-range__bar` and the whole watchlist `.wl*` block (`:350-390`, `:533-571`) target markup that no longer exists. |
| `desk2.css` (85) | 2026-11-19, design 2 | "search → day board → stock" order, the day-board fold button `.dk-fold`, price bar sizes (`.sv__ticker`) | Only the `.dk-fold` rules (the button is rendered, `Analyzer.jsx:267,270`). The day board no longer sits above the stock. |
| `desk3.css` (442) | 2026-11-19, design 3 "cockpit" | `--dk-head`, `--dk-grid-top` (`:21-24`), the forecast chips in the head (`.sv__fc`, `.fc-chip*`: in force, `ForecastChips` still renders them), rail jumps `.vd-jumps` (in force), sticky head and grid areas `"head head" "top rail" "body rail" "low rail"` at ≥ 1280 px (`:190-195`), left column `.dk-side` | Chips and jumps: yes. The grid areas are overridden by desk4's eight-row areas. The `.sv__stats` figures line, `.dk-side` (the left watchlist column, `:150-188`, `:421-432`) and `.dk-range` target nothing now. The one-column rules `.an__grid > .an__main { order: 2 }` and `#dk-board { order: 3 }` still apply. |
| `desk4.css` (1,149) | 2026-11-27, design 4 "as Kite lays out its screens" | Page background white (`:16`); 6 px corners and no shadow tokens (`:20-26`); toolbar; the market strip's one-line look; the head (large light price 1.875 rem, `:250-257`); `DeskGlance` `.dg` as four columns at ≥ 1280 px (`:584-588`) and segmented groups on phones (`:595-647`); the cockpit's eight grid areas (`:650-663`); morning call `.mc` (`:927-`); one-column rules | **Yes, the governing file.** Dead pieces: `.dk-towl` (button no longer rendered, rules `:814-832`), `.dk-side` (`:841`), and the `.wl*` rules (`:137-183`, `:837-853`) — all verified by grep below. |
| `desk-one.css` (12) | 2026-11-29 | One column when the watchlist moved to its own page: `.an__grid--one { grid-template-columns: minmax(0,1fr) }`, `#dk-board { order: 3 }` | Yes (the grid in `Analyzer.jsx:310` carries that class). Its first-child rule applies to `.an__main`. |
| `desk-top.css` (237) | 2026-11-28 | `DeskTopVisuals.jsx` bars: `.mkv-tide`, `.mkv-move`, `.mkv-ring`, `.mcv*` (morning-call range map) with hard-coded hex colours | Yes. |

Verification of the dead names above: I took every class name in each desk file and searched for a word-boundary match across all `.jsx` and `.js` files under `src/`. The names with no match were: in `desk.css` `dk-range`, `dk-range__bar`, `sv__stats`; in `desk3.css` the same three plus `dk-side` and `is-accent`; in `desk4.css` `dk-side` and `dk-towl`; none in `desk2.css`, `desk-one.css`, `desk-top.css`. `is-accent` is not dead: `HorizonCard.jsx:342` builds `fc-chip is-${early.tone}` at run time, so a tone of "accent" produces it (inferred from the template; I did not check which tones the data carries). `sv__stats` and `dk-range` appear in `src/admin/help/glossary.js:88-92` and `src/admin/help/tips.test.js:122` only as tooltip anchors, so the help glossary points at an element that no longer exists. A search on the other 13 component CSS files (below) found no unmatched fixed class names; every unmatched name there ends in a modifier such as `--up`, `--down`, `--bid`, `--long`, built from template strings, so those are live. The classes `ab-set__list`, `is-running`, `is-skipped` (`brain.css`) and `conn-dlg--demo`, `conn-dlg--on` (`conn.css`) had no match either and may be dynamic or dead (suspected, not checked). `analyzer.css` (4,515 lines, base styles for the whole analyzer and the Debrief) was checked only by a background search, see 7a. Whole-block `.wl*` selectors are "live" only by a text match in the unused `Watchlist.jsx`; they are dead in effect (the string `className="wl"` occurs only inside the unrendered default component, `Watchlist.jsx:252`).

The page itself, wide screen, from `desk4.css:650-704`:

```
head ............................ head
notes ........................... notes
glance (DeskGlance) ............. glance
low (chart)          | rail (Desk verdict, sticky)
review (DeskReview)  | rail
top (AI strip)       | rail
body (tabs)          | rail
fc (forecast cards)  | rail
```
Under 1280 px the grid becomes one column in DOM order (`desk4.css:712-719`) and the verdict becomes the first tab.

Other CSS files in the folder, each scoped to one component and imported by it: `analyzer.css` (base; imported by `Analyzer.jsx`, `Screener.jsx`, `Debrief.jsx`, `Academy.jsx`), `optionchain.css`, `intraplan.css` (also imported by `trade/IntradayResearch.jsx:13`), `openfc.css`, `deskhist.css`, `board.css` (board and also `Seasonality.jsx:6`), `brain.css`, `conn.css`, `horizon.css`, `ahead.css`, `consensus.css`, `evidence.css` (also `now/NowView.jsx:20`), `global.css`, `dayboard.css`, `debrief-page.css` (12 lines; two small overrides).

## 4. Interfaces

Server scope does not apply (this is front-end code). Front-end scope:

### 4.1 Routes, pages and tabs

None of these files declares a route. They are mounted like this: the Desk (`Analyzer.jsx`, containing `MarketStrip` and `StockView`) and the Screener (`Screener.jsx`) are tabs of `src/admin/stock/StockReport.jsx` (`Analyzer` at `:321`, `Screener` at `:340`, tab id `screener` at `:59`). `OptionChain`, `OpenForecast` and `IntradayPlan` render inside `AiBrain.jsx` (reader 13), and `IntradayPlan` also inside Research → Intraday research. Tabs inside my scope: StockView's nine analysis tabs (plus "Verdict" below 1280 px), chart modes Chart / Intraday 1 min / Intraday 5 min / Daily, MarketBoard's 11 tabs and Table/Heatmap switch, Screener's three tabs (id kept by `usePageTab("screener")`), SessionHistory's Sessions/Months/Years switch.

### 4.2 Component tree (wide screen)

```
Analyzer (reader 13)
 ├─ SymbolSearch (Watchlist.jsx)           ├─ MarketStrip → Chip*, SectorRing, TideMeter, ForecastChip, GlobalMarkets, WorldBrief
 └─ StockView
     ├─ div.sv__head → Ticker (OddsChip, MisChip, ForecastChips, TradeButtons)
     ├─ DeskGlance → MorningStrip (MorningCall.jsx)
     ├─ VerdictPanel.sv__rail → LiveCall, Copilot, [IntradayChart compact], OrderBook, CallLog, Movement, Factors, Swing, LongTerm
     ├─ section.sv__chart → ProChart | IntradayChart (+FastRead) | PriceChart
     ├─ DeskReview, AiBrain (→ IntradayPlan, OptionChain, OpenChips/OpenForecastPane)
     ├─ tabs → ScoreCard | Behaviour | Setups | Levels | AiPanel | PositionSizer | BacktestPanel | History (→ Seasonality) | Indicators
     ├─ ConsensusCard, HorizonCard, AheadCard, EvidenceCard
     └─ SessionHistory   (DayBoard follows in Analyzer)
Screener → PageHead, PageBar, MarketBoard (→ ScreenerInsights, PageAi, SensexNow, Heatmap), CustomScan, RSI search form and table
```

### 4.3 State, contexts and browser storage

| Where | Key / context | Content |
|---|---|---|
| `StockView.jsx:56` | `localStorage` `vpt.desk.chart` | last chart mode (`pro`, `m1`, `m5`, `daily`) |
| `PositionSizer.jsx:7` | `localStorage` `vpt-sizer` | `{capital, riskPct}` as typed |
| `MarketBoard.jsx:58`, `:127` | `localStorage` `vpt.board.index`, `vpt.board.view` | chosen index id, `heat` or `table` |
| `MarketBoard.jsx:150` | `sessionStorage` `vpt.board.tab` | open tab |
| `Screener.jsx:99` | via `usePageTab("screener", …)` | open tool tab (storage key is inside `ux/PageKit`, not read) |
| `StockView.jsx` | `useState` | tab, bar count (130 on phones under 700 px else 260), seed for the sizer, chart mode, intraday read |
| `OrderBook.jsx:132` | `useRef` | 180 pressure samples per symbol |
| Contexts consumed | `useTick(symbol)`, `useLiveTicks`, `TickContext` (provided in `Analyzer.jsx:239`), `useAuth` (`MorningCall.jsx:151`), `useExchangeNow`, `useAiStatus` | live stream, user role, exchange time, AI key present |

### 4.4 Every API call and its rhythm

| Call | Made by | When | Interval / topic |
|---|---|---|---|
| `GET /api/admin/market/analysis/:symbol?bars=N` | `StockView.jsx:314` | open, symbol or range change | every 60 s in market hours, topic `market` |
| `GET /api/admin/market/intraday/:symbol` | `StockView.jsx:318` | with the line above, Kite mode only | same |
| `GET /api/admin/market/edge/:symbol` | `OddsChip` `StockView.jsx:175` | per symbol | once (10-min client cache) |
| `GET /api/admin/market/verdict/:symbol` | `useVerdict` (reader 13) | continuous | 2 s in market hours, 5 min otherwise, topic `market` |
| `GET /api/admin/market/morning/:symbol` | `MorningCall.jsx:34` | continuous | 20 s, topic `morning` |
| `POST /api/admin/market/morning/learn` | `MorningCall.jsx:158` | button, superadmin, no trained model | on press |
| `GET /api/admin/market/open-forecast/:symbol` | `OpenForecast.jsx:29` | continuous | 60 s, topic `open` |
| `GET /api/admin/ai/intraday/:symbol` | `IntradayPlan.jsx:49` | continuous | 15 min, topics `open`, `market` |
| `GET /api/admin/market/options/:symbol[?expiry]` | `OptionChain.jsx:28` | continuous | 60 s, topic `market` (server cache 30 s / 10 min) |
| `GET /api/admin/market/context` | `MarketStrip.jsx:191` | continuous | 10 s open, 60 s closed, topic `market` |
| `GET /api/admin/ai/world`, `POST …/world` | `WorldBrief` | mount, button | once; POST on press (12 an hour) |
| `GET /api/admin/market/screener/board?index=` | `MarketBoard.jsx:166` | open, index change | 15 s while `live`, topic `market` |
| `POST /api/admin/ai/ensemble/{live,research}/:symbol`, `GET …/ensemble/job/:id` | `MarketBoard.jsx:200-203` | button, per stock in turn | job poll every 1.5 s |
| `GET /api/admin/market/screener/status` | `Screener.jsx:103` | open, refresh button | 2 s while a download runs |
| `POST …/screener/sync`, `…/stop` | `Screener.jsx:121` | buttons | on press |
| `GET /api/admin/market/screener/rsi?…` | `Screener.jsx:143` | Search, presets | on press |
| `GET /api/admin/market/seasonality/:symbol` | `Seasonality.jsx:25` | History tab opened | once per symbol |
| `GET /api/admin/market/candles/:symbol?interval=day` | `SessionHistory.jsx:101` | open | 60 s while live and market hours |
| `GET /api/admin/market/search?q=` | `SymbolSearch` `Watchlist.jsx:26` | 250 ms after typing, 2+ characters | on typing |

Streams: `OrderBook` and `Ticker` read the in-memory tick store; `MarketStrip` subscribes the indices and world instruments (`:206-209`); `MarketBoard` subscribes up to 80 board symbols (`:241`); `Screener` up to 120 (`:159`). `everyVisible` (`src/admin/visible.js`) does not poll in a hidden tab and catches up when it is shown, and the `topics` make a refresh happen at most about once a second when the server announces a change (`visible.js:1-60`).

## 5. Calculations, indicators, signals, scores and predictions

**Server fields only (shown here, computed in `server/market/*`; other readers cover the internals).** The −100…+100 technical score and its groups; the seven setups and their plans; levels, pivots, ATR; all 19 indicators; the live-call score with `threshold`; the swing stance, conviction and plan; long-term checks; circuit limits; the call ladder; the tide; the morning call; the open forecast; the intraday plan; the option-chain bias; the board's RSI, VWAP, turnover, 52-week values; seasonality; edge/odds grade.

**Browser calculations (all of them in this scope, with formula).**
1. Price and change in the head: `px − prevClose`, `(px − prevClose)/prevClose × 100` (`StockView.jsx:397-399`).
2. Chart height: `clamp(380, innerHeight − dockHeight − plotTop − 14, 640)` (`:114-117`); applied only when width ≥ 1101 px.
3. Market chip points: `last − prevClose`, or `last − last/(1 + pct/100)` (`MarketStrip.jsx:27-28`); sector bar `min(50, |pct|·20)` %.
4. Board overlay on streamed ticks: `changePct = round(tick.changePct, 2)`, `vsVwapPct = round((tick.last − vwap)/vwap·100, 2)` (`MarketBoard.jsx:249-251`). Tab counts and sorting are done in the browser on those rows.
5. Heat map: tile `flexGrow = max(1, round(sqrt(turnover/top)·12))`, `flexBasis = 70 + sqrt(turnover/top)·150` px, colour intensity `18 + 62·min(1, |chg|/max(2, max|chg|))` %.
6. Order book: sum of five best levels; bar width `qty/maxQty·100` (min 2); gauge fill `|pressure|/2`; sparkline `y = 17 − (v/100)·15`.
7. Option chain: OI bar `oi/maxOi·100`; max pain distance from spot; ITM shading.
8. Intraday chart: forming candle patched with live price; label spacing nudge (≥ 15 px apart); levels hidden beyond `0.7 × range`.
9. Levels: distance of each pivot and average from the last price `(x − last)/last·100`.
10. Position sizing: as in 3.11. `Setups` sort: triggered first, then `met/total`.
11. Morning-call helpers: `moved = (at945 − from)/from·100`; MIS countdown `sq.min − (UTC minutes of now + 5.5 h)`.
12. Open forecast `verdictOf`: `off = |errRs|`, label "high" if `errRs > 0`.
13. Seasonality colour: `12 + 58·min(1, |x|/max)` %.
14. Screener "about" band: `value ± 2` clamped to 0–100 (`:68`); RSI trend "rising/falling" if `|rsi − rsiPrev| ≥ 0.1` (`:400`).

**How the predictions here are scored.** The morning call, open forecast, order-book lean and intraday plan are scored on the server and the scores are shown: the lean's hit rate today and last 60 calls (`OrderBook.jsx:84-109`), the open forecast's miss in percent, share inside the 70% band and "better than previous close by x%" (`OpenForecast.jsx:239`), the morning call's test record and live record by stage (`MorningCall.jsx:79-123`), and the intraday plan's rules replayed on past sessions after a cost (`IntradayPlan.jsx:385-429`). The texts say plainly where there is no record yet ("fixed rules: no record yet", "Too few scored calls to trust yet"). The board's AI chips show agreement percent, not accuracy.

**Determinism, time and sessions.**
- The browser uses `Date.now()` in `OrderBook.jsx:138` (one pressure sample a second), `StockView.jsx:360` (the sizer seed id), `SessionHistory.jsx:11` (`istToday()` as `Date.now() + 5.5 h`). The exchange-clock offset (`useExchangeNow`) is used for the IST clock in `VerdictPanel.jsx:41` and `MisChip` (`MorningCall.jsx:49`), but not by `SessionHistory`, so a computer with a wrong clock can mark the wrong day's bar "live" (suspected effect; the formula is verified).
- `OpenForecast.dayLabel` builds `new Date("YYYY-MM-DDT00:00:00")` in the viewer's local time zone and prints weekday and date with `toLocaleDateString(undefined, …)` (`:12-16`); fine for a date label.
- Look-ahead: all price arithmetic is on data to "now". The intraday plan states it was planned "with the daily bars up to the evening before only" (`server/market/intraplan.js:423`). The option chain's OI change is against the previous session's last saved snapshot, but if the server was not running at the previous close, the snapshot is the last write made before (the footer prints its time). I could not check survivorship in the board: its lists are NSE's current index lists (`universe.js:307-320`), so history shown beside a stock is for current members.
- Session handling visible here: the session bar assumes 9:15–15:30 (375 minutes, `VerdictPanel.jsx:48`); MIS square-off is a server field (3:12 PM text from `sq.clock`), the bar's last tick is drawn at 3:15, the chart's zones at 9:15–9:30 and 14:45–15:30. Pre-open 9:00–9:08 is handled only by the morning call and open forecast stages. The weekday test in `MisChip` (`getUTCDay` 1 to 5) knows nothing about exchange holidays. Expiry-day handling is in the server (`optionChain` includes today's expiry until 15:30, `service.js:1427-1428`, `OptionChain.jsx:79` prints "expires today").
- Circuit limits: shown by `VerdictPanel` from the live quote; the order book detects one-sided books (`oneSided`) and says "what a stock locked at its circuit limit looks like".

## 6. External dependencies

- npm packages imported in scope: `react` only (hooks), plus the test libraries `@testing-library/react` and `@testing-library/user-event` (`OpenForecast.test.js:2-3`) and jest through react-scripts. No chart library: all charts are hand-written SVG.
- Internal helpers: `../../api` (`api`, `peek`), `../../ui`, `../../visible`, `../../live`, `../../auth`, `../../aiStatus`, `../../clock/exchangeClock`, `../holidays`, `../../paths`, `../../ux/PageKit`, `../../live/prices`, `./format`, `./liveTicks`, `./tapeAxis`, `./sessionRows`, `./radar`.
- Third-party endpoints: none called from the browser directly. Links in the world brief open external sources chosen by an AI search (filtered to `http(s)` only, `MarketStrip.jsx:19`).
- Server-side sources behind these screens: Zerodha Kite quotes, depth and the NFO contract list; NSE index list files and holiday list; AI providers for the world brief and the board's ensemble.
- Environment variables: none read in these files (no `process.env` use in scope; checked by reading).

## 7. Observations for later phases

### (a) Dead or unused code

- **verified** `Watchlist.jsx` default component `Watchlist` (`:243-294`), `WatchRow` (`:116-176`), `ORDERS` and `Lists` (`:185-232`) have no importer (`grep -rn "import .*Watchlist\|<Watchlist\|<Lists" src` finds only `SymbolSearch` and `notAutofill` imports). Their CSS is dead too: the `.wl*` blocks in `analyzer.css:380-569`, `desk.css:350-390`, `desk.css:533-571`, `desk3.css:150-188`, `desk4.css:137-183`, `desk4.css:837-853`.
- **verified** `.sv__stats`, `.dk-range`, `.dk-range__bar` rules in `desk.css:80-168`, `desk3.css:251-315`; `.dk-side` in `desk3.css:150-188`, `desk3.css:421-432`, `desk4.css:841`; `.dk-towl` in `desk4.css:814-832`; no JSX uses these names. `StockView.jsx` has no `.sv__stats` element (the figures moved into `DeskGlance`).
- **suspected** (no literal class use found by search, dynamic building not excluded): `vd-hero`, `vd-hero__row`, `vd-hero__score`, `vd-hero__stance`, `vd-hero__conv`, `vd-calls`, `an__theme`, `conn__row`, `sr-head` in `analyzer.css`; `ab-set__list`, `is-running`, `is-skipped` in `brain.css`; `conn-dlg--demo`, `conn-dlg--on` in `conn.css`.
- **verified** `desk2.css` is nearly all superseded: only `.dk-fold` rules are still reached; the "search → day board → stock" order it describes no longer exists. `desk3.css` grid areas (`:190-195`) are overridden by `desk4.css:650-663`.
- **verified** `desk.css` and `desk2.css` set `.an.dk .sv__ticker` and `.sv__px` sizes that `desk4.css:186-297` overrides: three generations of the same ticker rule coexist; the live ones are in `desk4.css`.
- **verified** `export const biasTone` in `OptionChain.jsx:18` is used by `AiBrain.jsx:16`; `OpenForecast.jsx` `verdictOf` is exported but used in its own tests and file; fine. `KIND` in `IntradayPlan.jsx:19` is used by `trade/IntradayResearch.jsx:9`.

### (b) Duplicated logic

- **verified** `niceTicks` is the same function in `PriceChart.jsx:21-29` and `IntradayChart.jsx:20-28`.
- **verified** a local `tone()` helper is redefined in `VerdictPanel.jsx:25`, `MarketStrip.jsx:18`, `MarketBoard.jsx:68`, `OrderBook.jsx:16 (toneOf)`, although `format.js` exports `tone` (used by `Panels.jsx`, `SessionHistory.jsx`).
- **verified** the same chart plumbing (width by `ResizeObserver`, `vh` by resize event) is copied in `PriceChart.jsx:55-68` and `IntradayChart.jsx:62-75`.
- **verified** the entry cut-off and square-off times exist in several places: server `intraday.js:27` (2:45 entries, 3:15 square-off bar), `intraplan.js:79,423` (3:00 PM entries, 3:10 square-off), `VerdictPanel.jsx:48-62` (marks), `IntradayChart.jsx:12-13`, `IntradayPlan.jsx:332`, and MIS 3:12 in `MorningCall.jsx`. They disagree (see d).
- **verified** two sorts of the board rows: `liveSyms` (`MarketBoard.jsx:234-239`) and `rows` (`:258-271`) implement the same ordering twice with different null handling.
- **verified** `istToday()` in `SessionHistory.jsx:11` re-implements an IST date instead of using the exchange clock.

### (c) Redundant or overlapping calls

- **suspected** On the open stock the page polls the analysis (60 s), verdict (2 s), intraday read (60 s with the analysis), candles (60 s) and morning (20 s) while the same stock's ticks stream; the analysis, intraday and candles all contain daily bars and today's partial bar (`SessionHistory` says "the daily bars the analysis above is built on", `:121-123`) — two requests for overlapping bars every minute.
- **verified** `MarketStrip` polls `/context` every 10 s in market hours and streams the same instruments (`:206-209`); the server TTL is 15 s while streaming (`service.js:1712`), so many polls hit cache.
- **verified** `OptionChain` hook polls every 60 s even when the market is shut, where the server's cache is 10 minutes (`service.js:1419`): the comment (`OptionChain.jsx:20`) promises ten minutes.
- **suspected** `OddsChip` and `AiBrain`'s own readers each read their endpoints, so the same data can be requested by two components (not traced across `AiBrain`).

### (d) Correctness bugs and risks

- **verified** Inconsistent trading-session rules in the UI: "no new entries" at 2:45 PM (live call: `intraday.js:27,37`, `VerdictPanel.jsx:71`, `IntradayChart.jsx:12`) but "before 3:00 PM" in the next-session plan (`intraplan.js:79`, `IntradayPlan.jsx:332`); broker square-off "3:10 PM since August 2026" in the plan text (`intraplan.js:79`) against 3:12 PM in the MIS chip (`MorningCall.jsx:60`, server `sq.clock`) and 3:15 as the session bar's last mark (`VerdictPanel.jsx:54`). A trader can read three times for the same rule. The project memory says the closing-auction times are in `server/market/session.js` (one table); the plan text does not follow it.
- **verified** `relTurnover` ("× usual", tab "Volume surge") is today's turnover so far ÷ the stock's 20-day average full-day turnover (`universe.js:370`, `:181`). The tab tooltip says "at least 1.5× its usual value by now" (`MarketBoard.jsx:24`), but the figure is not scaled to the time of day: early in the session almost nothing qualifies, late it over-qualifies.
- **verified** `MarketBoard.jsx:237`: the sort comparator returns 1 when both values are non-numbers (should be 0), so the order of the 80 streamed symbols can be unstable with nulls. Impact is small (it only picks which rows stream).
- **verified** In the board, only `last`, `changePct` and `vsVwapPct` are streamed; high, low, volume, RSI and turnover stay up to 15 s old, so the "Day range" marker and tab membership such as "Above VWAP" mix live and 15-second-old inputs (`:242-253`). The "Day range" marker uses live `last` against board high/low, so the marker can sit outside 0–100 only by clamping (`:84`), hiding a new high or low until the next read.
- **verified** `StockView.jsx:392` comment says the verdict polls every 5 s; the code polls every 2 s (`useVerdict.js:107`); `VerdictPanel.jsx:671` says 2 s. Stale comment only.
- **suspected** `StockView.jsx:332-335`: polling begins only when `status.marketHours` is true, and `status` is re-read every 5 minutes (`Analyzer.jsx:117-119`) plus on the `market` topic; at 9:15 the 60-second refresh may start up to 5 minutes late if the topic does not fire (not traced).
- **verified** `OrderBook.jsx:133` assigns `hist.current` during render (a ref mutated in render); harmless today but unsafe under React strict/concurrent rendering. The sparkline stores `Date.now()` throttle state in the ref (`:138`).
- **verified** Tooltip "One tick is ₹0.05" (`OrderBook.jsx:151`) is hard-coded.
- **verified** `PositionSizer`: no short-side sizing and no charges or slippage; it caps the quantity by cash, so intraday leverage (MIS) is never reflected (`:28-29`). The verdict panel's short plan only says "divide by risk per share" (`VerdictPanel.jsx:153`).
- **verified** `MisChip` countdown ignores exchange holidays (`MorningCall.jsx:53`): on a closed weekday it will count down to 3:12 PM.
- **verified** `Screener` RSI search "Include ETFs and liquid funds" default is off, default traded-value ₹100 crore: about 500 stocks are cut down silently to the liquid ones; the line "Showing the first 600" (`:344`) refers to a cap that cannot be hit when the universe is about 500 (suspected: depends on server list size).
- **verified** The help glossary tooltips for Open/High/Low/Volume point to `.sv__stats` (`src/admin/help/glossary.js:88-92`), an element that no longer exists, so those hover tips may not show on the Desk (suspected effect; the selector mismatch is verified).

### (e) Performance risks

- **suspected** `MarketBoard` with "All" on NIFTY 500 renders 500 rows × 19 columns and recomputes `rowsAll`, `counts`, `rows` on every streamed second (`:229-271`); with the heat map, 500 buttons with inline `color-mix` styles.
- **verified** `SessionHistory` "Show all" mounts every session (up to roughly ten years, about 2,500 rows × 14 cells, `:299`).
- **verified** `PriceChart` makes one SVG group per bar and one volume rect per bar for up to 520 bars, redrawn on every hover pointer move through `setHover` (`:117-122`).
- **verified** `RailJumps` runs `querySelectorAll` over the panel on each render keyed by `sig` (`VerdictPanel.jsx:558-572`); small.
- **verified** `analyzer.css` is 4,515 lines plus 17 other stylesheets and every desk file loaded for every page that imports `analyzer.css` (Academy, Debrief, Screener) although the desk files are loaded only by `Analyzer.jsx`: the base file carries Desk, verdict, debrief and order-book rules for all.
- **verified** no code splitting inside these files: `StockView.jsx` imports 30 modules statically (`:1-33`).

### (f) Security concerns

- **verified** No `dangerouslySetInnerHTML` in the analyzer folder (grep). The only externally-sourced links (world brief sources) are filtered to `http(s)` and use `rel="noopener noreferrer"` (`MarketStrip.jsx:19,168`).
- **verified** The superadmin-only learning button on the morning call is enforced on the server by `requireSuper` (`server/app.js:1813`); the front-end hides it by role only.
- **verified** Role: the board's AI buttons call `/api/admin/ai/ensemble/...` with `requireAdmin` and a limit of 30 per 10 minutes (`server/ai/routes.js:145`), with a note in the UI that each stock is one of the day's AI runs.
- **verified** CSV download is built from numbers in the browser (`SessionHistory.jsx:163-172`), no injection risk beyond numbers and the symbol in the file name.
- **suspected** `SymbolSearch` sends the typed text to `/api/admin/market/search` with `encodeURIComponent` (`Watchlist.jsx:26`); the server slices it to 30 characters (`routes.js:114`).

### (g) AI controls, buttons, model pickers and settings screens

In this scope there is no model picker and no settings screen. AI-related controls:
1. `MarketBoard.jsx:358-386` — "AI, one by one": a count selector (3, 5, 10), buttons **AI Live** and **AI Research**, **Stop**. Uses the server's default model and the desk's arithmetic ("ensemble"). Click-only. Disabled while running; AI Live is disabled when the market is closed; research can run closed.
2. `MarketBoard.jsx:340` — `PageAi` AI review of the index (`review/PageAi`, another reader): "NVIDIA's free models by themselves, a paid model on a press" per the comment at `:338`.
3. `MarketStrip.jsx:76-83` — "Get the world brief" / "Refresh (new web search)": an AI web search, click-only, shown only when an AI key exists; otherwise a link to the AI settings page (`adminPath("/ai")`).
4. `StockView.jsx:568-572` — `DeskReview` (AI analyst, click-only for a paid model), `AiBrain` (AI Live / Research chips), tab "AI strategist" (`AiPanel`), `Copilot` (asked on events); all other readers' files.
5. `MorningCall.jsx:113-120` — "Learn from the stored history now": not AI; it trains the server's ridge-regression model (`MorningCall.test.js:41` rule text).
6. Not AI but settings-like: chart mode, board index and view, sizer capital and risk (stored in the browser), the Day-board fold and Watchlist buttons in `Analyzer.jsx`.

### (h) Features of doubtful value to a trader

- **Seasonality grid** (`Seasonality.jsx`): at most 10 observations per calendar month, no significance test; the text calls it "a past frequency, never a forecast", which is right, but the coloured grid invites over-reading.
- **30-second order-book lean**: the panel's own footnote says it is "too short to trade on once costs are counted" (`OrderBook.jsx:261-264`); it is shown only after 60 scored examples and flagged "No better than a coin" when it is. It is honest, but occupies prime rail space.
- **Max pain, PCR and the options bias** far from expiry: max-pain pull is weighted only within 5 days of expiry by the server (`options.js:182`), yet the tile is always shown in full.
- **Heat map by turnover** duplicates the table's information and the Insights charts above it.
- **RSI search periods 2, 7, 21** and "about ±2" bands: more controls than a daily-RSI screen usually needs; presets cover most use.
- **World brief**: AI summary of web search with the caveat "figures can be stale or wrong" (`MarketStrip.jsx:160-161`); never feeds a score, so it is background only.
- **Position sizer long-only** while the live call also gives shorts: a trader cannot size a short with it.
- **Test coverage gaps**: no tests for `StockView`, `VerdictPanel`, `OrderBook`, `OptionChain`, `MarketBoard`, `Screener`, `PriceChart`, `IntradayChart`, `Panels`, `Seasonality` (verified by listing the folder: only the six test files named in the scope exist beside them).
