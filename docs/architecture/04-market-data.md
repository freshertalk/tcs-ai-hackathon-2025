# 04 — Market data layer (`server/market/`, reader 04)

Scope: 30 files in `server/market/` (10,832 lines). All paths below are relative to the repository root `d:\TCS_AI_Hackathon\tcs-ai-hackathon-2025`; `server/market/x.js:N` is written `x.js:N` when the folder is obvious. The prediction engines in the same folder (evidence, horizon, ahead, verdict, setups, edge, situation, intraplan, morning, daypicks, picks and others) belong to reader 05 and are only named here where this scope calls them.

## 1. Purpose

This folder is how DrishtiAI gets, caches and first-processes everything the market tells it. It holds a read-only client for Zerodha Kite Connect (REST quotes, historical candles, instrument lists, the daily login) in `kite.js`, a WebSocket client for live ticks in `ticker.js`, and one hub class, `MarketService` (`service.js`), that owns the Kite session, the caches, the watchlists, price alerts and a long list of composite readings. Around the hub sit pure calculation modules: the indicator library (`indicators.js`), the daily reading (`analyze.js`), the live intraday call (`intraday.js`), the live scanner engine (`scan.js`), the order-flow engine (`flow.js`), the option-chain reader (`options.js`), the pre-market forecast (`premarket.js`), index history and projections (`indices.js`) and others. Public NSE and Zerodha files (holiday list, delivery file, index lists, contract lists) feed the calendar and screener modules. The Kite session is the single most important dependency: with no session the service drops to a synthetic demo mode or to nothing (`service.js:234-237`). Nothing in this folder places an order.

## 2. File inventory

Line counts from `wc -l`. "Importers" are from a search of `server/` for `require(".../<name>")` (tests excluded unless stated).

| File | Lines | Role | Key exports | Imported by |
|---|---|---|---|---|
| `service.js` | 2381 | The hub: Kite session, caches, watchlists, alerts, composite readings | `MarketService`, `MarketError`, `tokenExpiry`, `isMarketHours`, `tickQuote`, `SYMBOL_RE`, `INDEX_SYMBOL`, `sessionDay` | `app.js:45`, `routes.js:5`, `accounts.js:27`, `ai/routes.js:7` |
| `kite.js` | 280 | Kite REST client, request queue, login helpers | `KiteClient`, `KiteError`, `Throttle`, `loginUrl`, `exchangeToken`, `parseCsv`, `API` | `service.js:22`, `accounts.js:26`, `trading/broker.js:22` (reuses `Throttle`, `API`), `trading/routes.js:13`, `ai/routes.js:8` |
| `ticker.js` | 395 | Kite WebSocket client and binary-packet parser | `KiteTicker`, `parseTicks`, `encodeTicks` | `service.js:32`; test helper only otherwise |
| `routes.js` | 266 | HTTP routes under `/api/admin/market/…` incl. the SSE tick stream | `mountMarket` | `app.js:46` |
| `demo.js` | 114 | Deterministic synthetic prices for demo mode | `demoCandles`, `demoIndex`, `demoIndexHistory`, `demoInstruments`, `isDemoSymbol` | `service.js:27`, `index-history.js:24` |
| `session.js` | 126 | NSE day table: close times, square-off times, closing auction | `sessionFor`, `squareOffAt`, `closeAt`, `exitMinFor`, `exitHmFor`, `exitAt`, `liveCloseSlot`, `clockOf`, `REGIMES` | `intraday.js:14`, `next-session.js:16`, `autopilot.js:21`, `morning.js:26`, `flight.js:38`, `horizon.js:58`, `robot/*`, `trading/*`, `ai/service.js:21`, `analysis/lab.js:26`, `replay.js:30`, `intraplan.js:54`, `setups.js:41` |
| `nse-holidays.js` | 118 | Trading-day calendar (table for 2026 plus NSE's official list) | `isTradingDay`, `nextTradingDay`, `prevTradingDay`, `holidayName`, `setOfficial`, `known`, `closuresBetween` | `app.js:107`, `autopilot.js:25`, `events.js:16`, `next-session.js:15`, `holidays/nse-service.js:23` |
| `next-session.js` | 198 | "Today / next trading day" answer for the strip | `nextSession` | `app.js:43` |
| `indexlist.js` | 177 | NSE index membership lists, weekly re-read | `IndexList`, `parseIndexCsv`, `CATALOG`, `RSI_INDEX` | `service.js:34` |
| `sectors.js` | 57 | Sector of a stock: a hand table for the NIFTY 200, then NSE's own sector indices (`index-snapshots.json`) | `sectorOf`, `GROUPS` | `autopilot.js:26`, `evidence.js:25`, `risk-gate.js:17` |
| `universe.js` | 534 | Whole-market screener: stored closes, board, RSI scan, custom scan | `Universe`, `membersOf`, `calendarFrom`, `resolveSeries`, `rsiNow` | `service.js:33` |
| `delivery.js` | 326 | NSE delivery-percentage file reader and cache | `DeliveryStore`, `parse`, `readingOf` | `app.js:99` |
| `indicators.js` | 374 | Indicator library (section 5.1) | `sma ema wilder rsi macd bollinger atr adx stochastic supertrend obv roc vwap pivots swings supportResistance candlePatterns` | `analyze.js`, `service.js`, `universe.js`, `scan.js`, `intraday.js`, `pulse.js`, `profile.js`, `context.js` and eleven more files in `market/` |
| `analyze.js` | 418 | Daily-bar reading, score checklist, levels | `analyze`, `summarize`, `MIN_BARS` | `service.js:23`, `watchboard.js:14`, `watchindices.js:11` |
| `scan.js` | 591 | Live scanner engine (NIFTY 100 on 5-minute bars) | `newState seed addTick features votes score nextMove plan eligibility read marketLean …` | `server/scanner.js:30` |
| `scanner.js` | 158 | User-built condition scanner on daily closes | `validate`, `passes`, `describe`, `rsi`, `sma`, `ema` | `service.js:1682`, `universe.js:486` (lazy) |
| `context.js` | 194 | Market "tide", VIX, sectors, GIFT, rupee, crude, gold | `buildContext`, `contextKeys`, `front` | `service.js:56`, `watchindices.js:10` |
| `global.js` | 251 | Overseas indices from Financial Modeling Prep | `GlobalFeed`, `MARKETS`, `sessionOf` | `app.js:79` |
| `premarket.js` | 281 | NSE forecast from world cues | `buildMarketForecast`, `measureFollow`, `idOfCue` | `service.js:39` |
| `options.js` | 227 | Option chain: IV, delta, PCR, max pain, walls, bias | `buildOptionChain`, `impliedVol`, `black76`, `buildup`, `ncdf` | `service.js:38`, `setup.js:23` (uses `buildup`) |
| `expiry.js` | 219 | Weekly/monthly expiry calendar from contract lists | `build`, `parseList`, `horizon`, `changes` | `server/expiry.js:19` |
| `events.js` | 153 | Automatic and custom calendar events, size factors | `autoEvents`, `expiriesFrom`, `eventsOn`, `upcoming`, `cleanCustom`, `fromCustom` | `autopilot.js:22` |
| `flow.js` | 321 | Order-book statistics and the 30-second online lean | `FlowEngine`, `bookStats` | `service.js:30`, `evidence.js:35` |
| `tape.js` | 246 | Reading of today's 1-minute bars | `tapeRead`, `rsi`, `fold`, `bollinger`, `vwapBands`, `candleOf` | `desk-readers.js:20`, `trading/exitlevels.js:31`, `trading/levellearn.js:28` |
| `tapeflow.js` | 411 | Recorded per-minute tape format and flow-weight fitting | `emptyDay`, `putSnapshot`, `packDay`, `featuresAt`, `Sums`, `fitSums`, `tiltsOf` … | `recorder.js:24` |
| `tapestudy.js` | 170 | Each stock's usual spread and the pre-open auction's lean, from the recorded tape (docs 61) | `addDay`, `spreadBook`, `preVerdict`, `report`, `lessons` | `recorder.js:27` |
| `resultsbook.js` | 115 | Every results day seen, and that session against the stock's usual day (docs 61) | `note`, `sessionAt`, `measure` | `filings.js:19` |
| `pulse.js` | 307 | 15–30 minute "Live Pulse" lean and plans | `buildPulse`, `atr5`, `W` | `service.js:35`, test only otherwise |
| `indices.js` | 797 | NIFTY/SENSEX monthly and yearly history, projections, walk-forward score | `analyze`, `compare`, `walkForward`, `projectMonth`, `projectYear` … | `index-history.js:23` |
| `seasonality.js` | 65 | Per-stock month and weekday seasonality | `seasonality` | `routes.js:241` (lazy) |
| `profile.js` | 255 | Behaviour profile of one stock over a year | `buildProfile`, `stateAt` | `service.js:57` |
| `intraday.js` | 622 | Session phases, 5-minute tape, 1-minute fast read, live call | `liveCall`, `sessionAt`, `buildTape`, `fastRead`, `barStart`, `tradeTime` | `service.js:29`, `verdict.js:20`, `context.js:13`, `replay.js:26`, `ai/service.js:51`, `ai/ensemble.js:36` |
| `index-snapshots.json` | n/a | Bundled index-list copy of 14 Nov 2026 (required by `indexlist.js:17`; not one of the 30 files) | data | `indexlist.js:17` |

## 3. How each feature works today

### 3.1 The Kite REST client — `server/market/kite.js`

**What it is.** A read-only client for Zerodha Kite Connect v3 (`https://api.kite.trade`, `kite.js:16`). The file contains no order, GTT (good-till-triggered order), margin or funds call (`kite.js:4-6`).

**Endpoints called from this file**

| Call | HTTP | Path and parameters | Throttle bucket | Timeout | Code |
|---|---|---|---|---|---|
| Login page (browser redirect, not fetched) | GET | `https://kite.zerodha.com/connect/login?v=3&api_key=…[&redirect_params=state=<state>]` | none | n/a | `kite.js:70-75` |
| Token exchange | POST | `/session/token`, form body `api_key`, `request_token`, `checksum` = SHA-256(api_key + request_token + api_secret) | **none** (plain `fetch`) | 15 s | `kite.js:94-105` |
| Full quotes | GET | `/quote?i=NSE:INFY&i=…` — at most 500 keys, extra keys are silently cut (`keys.slice(0, 500)`) | `quote` | 15 s | `kite.js:172-206` |
| Historical candles | GET | `/instruments/historical/<token>/<interval>?from=yyyy-mm-dd hh:mm:ss&to=…[&oi=1]` (both stamps in IST) | `historical` | 25 s | `kite.js:212-228` |
| NSE instrument list (CSV) | GET | `/instruments/NSE` | `other` | 40 s | `kite.js:231-254` |
| NFO contract list (CSV) | GET | `/instruments/NFO` | `other` | 60 s | `kite.js:262-278` |

Every authenticated request carries `X-Kite-Version: 3` and `Authorization: token <api_key>:<access_token>` (`kite.js:158-160`).

**The request queue (`Throttle`, `kite.js:36-68`).** One promise chain per bucket; tasks run one at a time and at least `gapMs` apart. The gaps are 1050 ms for quotes (Kite allows 1 request per second), 350 ms for historical (3 per second) and 110 ms for everything else (10 per second) (`kite.js:12`, `kite.js:147`). Each queue is bounded: when 40 tasks are already waiting a new one is rejected at once with `code: "busy"` (`kite.js:48-51`), and a task that has waited more than 30 000 ms when its turn comes is rejected instead of being sent (`kite.js:56-59`). The gap is measured from the *start* of the previous request (`this.last = Date.now()` before `fn()`, `kite.js:62-63`), but because the chain awaits each `fn()` the requests are strictly serial: a slow historical answer (up to 25 s) blocks every other historical request behind it.

Important consequence: the throttles belong to one `KiteClient` object (`kite.js:151-155`). `MarketService._kite()` builds one client per api-key/token pair (`service.js:331-341`), so everything in `server/market/` shares one quote queue, one historical queue and one "other" queue. Whether other areas (`server/trading`, per-person accounts) create separate clients against the same Kite app — which would defeat the per-app rate limit — is outside this scope (suspected; see section 7).

**Retries.** There is none in `kite.js`: a failed fetch, a timeout or a non-success body throws. Retrying is left to each caller's next poll.

**Error handling (`parse`, `kite.js:77-91`).** Any answer that is not HTTP 2xx, is not JSON, or does not have `status: "success"` becomes a `KiteError` with Kite's `error_type` and the HTTP status. `tokenExpired` is true when `error_type === "TokenException"` **or the HTTP status is 403** (`kite.js:26`).

- **HTTP 429 (rate limited):** there is no special case. It becomes a `KiteError` with `status: 429`, `tokenExpired: false`, and is thrown to the caller; nothing backs off, nothing retries, and the throttle gap is not widened (`kite.js:84-89`).
- **Token expiry:** `MarketService._call` catches a `KiteError` with `tokenExpired`, calls `forgetSession()` (clears the stored token and login time, sets `kiteLastError`, drops the client, tells the ticker, emits the `kite` event) and throws `MarketError("The Kite session has expired…", "not_connected", 409)` (`service.js:354-376`). Because any 403 counts, a 403 that is really a permission error (for example an app without the historical-data add-on) also logs the whole site out of Kite (suspected risk, section 7d).
- The instrument-list calls do not go through `parse` (they are CSV); a non-2xx there raises `KiteError` with the status, so a 403 also counts as token expiry (`kite.js:233`, `kite.js:264`).

**Quote shape (`kite.js:176-205`).** Per key: `token`, `last`, `prevClose` (`ohlc.close`), `change`, `changePct` (computed here from `last` and `prevClose`), `open`, `high`, `low`, `volume`, `avgPrice` (the exchange's average traded price = the day's VWAP), `buyQty`, `sellQty`, `upperCircuit`, `lowerCircuit`, `time` (`last_trade_time`, else `timestamp`), `oi`, `oiHigh`, `oiLow`, and `depth` as `{ b: [[price, qty, orders]…], a: […] }`. Note the result is keyed by the full exchange key (`"NSE:INFY"`), despite the doc comment saying `"INFY"` (`kite.js:170` versus `kite.js:180`).

**Candle shape (`kite.js:216-227`).** Rows with fewer than 6 columns or any non-positive/non-finite OHLC value are dropped. Daily bars are keyed by date (`t = "YYYY-MM-DD"`, the first 10 characters of Kite's IST timestamp); intraday bars keep Kite's whole timestamp string (for example `2026-11-12T09:15:00+0530`). Volume defaults to 0 when missing; `oi` is added only when asked.

**Instrument lists.** `instruments("NSE")` keeps only rows whose `exchange` is NSE and that are either in segment `INDICES` or of type `EQ`, as `{ s, n, t, k: "INDEX"|"EQ" }` (`kite.js:246-253`). Series other than EQ (BE, SM, and so on) are dropped — a stock moved to trade-for-trade (BE) disappears from search and from every engine (verified by the filter; consequence inferred). `derivatives()` keeps `CE`, `PE`, `FUT` rows of NFO as `{ s, n, t, e, k, y, l }` (`kite.js:270-277`).

**IST handling.** `stamp()` shifts a `Date` by +5.5 h and formats from the UTC ISO string (`kite.js:140-144`): no use of the server's local time zone.

### 3.2 The Kite WebSocket ticker — `server/market/ticker.js`

**Connection.** `wss://ws.kite.trade?api_key=…&access_token=…` through the `ws` npm package, `handshakeTimeout: 15000` (`ticker.js:18`, `ticker.js:157`, `ticker.js:324`). There is exactly one socket per `KiteTicker`, and `MarketService` owns one `KiteTicker` (`service.js:179`).

**Mode.** Every subscribed token is put in **`full`** mode: `{a:"subscribe", v:tokens}` followed by `{a:"mode", v:["full", tokens]}` (`ticker.js:262-266`). There is no `ltp` or `quote` mode path, even for watchlist rows that only show a price.

**How many instruments.** The ticker itself has no cap (`refs` is an unbounded `Map`, `ticker.js:170`). Zerodha's documented limit is 3000 instruments per connection; nothing here enforces it. The per-page cap is 80 symbols per `MarketService.stream` call (`service.js:889`). Other subscribers (scanner, exit coach, recorder, via `followBook` or direct `ticker.subscribe`) add to the same socket; totals are outside this scope.

**Binary packet parsing (`parsePacket`, `ticker.js:28-86`; `parseTicks`, `ticker.js:89-103`).** A message is a big-endian int16 packet count, then for each packet an int16 length and the bytes. Per packet: bytes 0–3 token (uint32); the low byte of the token is the segment. Prices are int32 divided by 100, except currency (CDS, segment 3) divided by 10 000 000 and BSE currency (segment 6) divided by 10 000 (`ticker.js:23-26`).
- 8 bytes: LTP only → `{ token, last }`.
- Index (segment 9), ≥ 28 bytes: `last, high, low, open, prevClose`; ≥ 32 bytes adds `exchangeTime` (seconds × 1000) (`ticker.js:35-40`). The index packet's own "change" field (bytes 24–27) is ignored.
- Tradable, ≥ 44 bytes: `last, lastQty, avgPrice, volume, buyQty, sellQty, open, high, low, prevClose` (`ticker.js:43-55`). ≥ 64 bytes adds `lastTradeTime` (offset 44) and `exchangeTime` (offset 60). **Open interest (offsets 48, 52, 56: OI, OI day high, OI day low) is never read** (`ticker.js:56-59`), so the stream carries no OI even for futures and options.
- ≥ 184 bytes: five bids from byte 64 and five offers from byte 124, 12 bytes each (int32 quantity, int32 price, uint16 orders, 2 bytes padding) → `bid, bidQty, ask, askQty, depth {b, a}`; levels with price 0 are dropped (`ticker.js:60-84`).
- A 1-byte heartbeat or anything shorter than 4 bytes gives `[]` (`ticker.js:91`). Text frames are parsed as JSON and re-emitted as a `text` event when they have a string `type` (`ticker.js:347-357`).

**Merging and the trail.** Each tick is merged over the previous one for the token and stamped `at = now()` (server receive time) (`ticker.js:360-361`). A trail of `[ms, price]` keeps about one point per second, at most 360 points (about 6 minutes), per token (`ticker.js:363-368`). Ticks for tokens with no reference are ignored (`ticker.js:359`).

**States.** `off` (no session), `idle` (session, nobody listening), `connecting`, `live`, `down` (lost, retrying), `denied` (`ticker.js:148-152`).

**Reconnect logic.**
- Any close while there are credentials, subscribers and no denial → `_retry("the connection closed")` (`ticker.js:386-391`).
- Back-off: `min(30000, 1000 × 2^attempt)` ms: 1 s, 2 s, 4 s … capped at 30 s; `attempt` resets to 0 on a successful open (`ticker.js:285-295`, `ticker.js:333`). There is no jitter and no maximum number of attempts.
- Silent-connection watchdog: after open, a timer every `min(5000, staleMs/3)` = 5 s checks whether any message (tick or heartbeat) arrived in the last `staleMs` = 15 s; if not it reconnects (`ticker.js:338-341`, `ticker.js:154`).
- HTTP 401 or 403 on the upgrade → `denied`: no retry until `setCredentials` is called with a different session (`ticker.js:373-381`, `ticker.js:176-186`). Any other HTTP status retries.
- On every (re)open all tokens in `refs` are re-subscribed in full mode (`ticker.js:336`).
- `_drop()` clears `ticks` and `trail` (`ticker.js:268-283`), and `get()`/`recent()` return nothing unless the state is `live` (`ticker.js:231-238`): a price from before a disconnect is never served as current.
- When the last subscriber leaves, the socket is closed after a 30 s grace period (`idleMs`, `ticker.js:214-222`).
- A throwing tick listener is caught and logged at most once a minute (`ticker.js:302-315`).

**What "live" does not mean.** `live` only says the socket is open and something (possibly only heartbeats) arrived within 15 s. A token's last tick can be arbitrarily old — for an illiquid stock, or for every stock after 15:30 — and is still returned by `get()` while the socket stays up. Nothing compares `tick.at`, `exchangeTime` or `lastTradeTime` with the clock (verified: no such comparison in `ticker.js` or in `tickQuote`, `service.js:101-113`).

**How ticks reach the browser.**
1. `MarketService.stream(symbols, send, { focus })` (`service.js:879-935`) resolves up to 80 symbols to tokens, registers `tick` and `state` listeners on the ticker, subscribes, sends the current state and any tick already known, and returns `{ close() }`.
2. Each tick is reshaped by `tickQuote` (`service.js:101-113`) to the REST quote shape (`last, prevClose, change, changePct, open, high, low, avgPrice, bid, ask, volume, buyQty, sellQty, bidQty, askQty, time, streamed: true`). For the one `focus` symbol the tick also carries `depth` and the order-flow snapshot (`service.js:901-904`).
3. `GET /api/market/stream` (`routes.js`, see the route table) writes each message as a Server-Sent Event. (Details in 3.x routes.)
4. `MarketService.stream` itself forwards every tick of every subscribed token to the callback as it arrives (`service.js:897-906`), but the route in front of it coalesces to at most ten writes a second per symbol (section 3.8, `routes.js:185-195`), so the browser sees no more than 10 updates per second per symbol. How often Zerodha itself sends a tick is Zerodha's choice: `flow.js:19-20` describes it as "a few snapshots a second rather than every event".
5. A tick that arrives is stamped with the server's receive time, not the exchange time; the route sends `time` (from `lastTradeTime` or `exchangeTime`) only when the packet is the 64-byte or longer kind (`service.js:110-111`).

**Where the server uses REST polling instead of the ticker** (this scope; all verified):
- `quotes()` — REST `/quote` per symbol with a 2.5 s cache, widened to 30 s per symbol when a live tick exists for it; the tick is then overlaid on the polled quote (`service.js:746-791`). REST remains the only source of circuit limits, OI and (outside the focus symbol) depth.
- `context()` — one REST `/quote` for all context instruments every 6 s (15 s when the stream is live), with live ticks overlaid for the streamable ones (`service.js:1706-1766`).
- `optionChain()` — REST `/quote` on up to 51 NFO contracts, cached 30 s in market hours, 10 min outside (`service.js:1411-1492`).
- `futuresBoard()` — REST `/quote` on every stock's near-month future, in chunks of 450 (`service.js:1498-1518`).
- `_giftGap()` — REST `/quote` on the near-month Nifty future, uncached (`service.js:1356-1372`).
- All bars: `_recentBars` (5-minute, 20 s cache), `_minuteBars` (1-minute, 10 s cache), `candles()` (15 s cache), `_fetchDaily` (5 min cache in market hours) — every candle on every chart is polled from `/instruments/historical`; no candle is ever built from ticks in this scope (`service.js:1796-1808`, `service.js:962-981`, `service.js:1038-1073`, `service.js:610-647`).
- `universe.js`, `tape.js`, `pulse`, `premarket` REST use is described in their sections below.

### 3.3 `MarketService` — `server/market/service.js`

**Sources and modes.** `mode()` is `kite` when a Kite session is configured, has a stored token and is younger than its expiry; otherwise `demo` when the demo switch is on; otherwise `none` (`service.js:217-237`). The token expiry is computed, not asked of Zerodha: 06:00 IST on the day after login (`tokenExpiry`, `service.js:138-143`). The API secret and access token are stored encrypted in `store.data.settings` (`kiteApiSecretEnc`, `kiteAccessTokenEnc`, `service.js:207-215`, `service.js:291-297`).

**Login.** `loginUrl(state)` → Kite login page; `completeLogin(requestToken, { allowOtherUser })` validates the token against `/^[A-Za-z0-9]{6,64}$/`, exchanges it, refuses a different Zerodha user id when `allowOtherUser` is false (HTTP 403 `other_account`), stores the token, re-syncs the ticker and emits `kite` (`service.js:271-303`). `disconnect()`, `forgetSession()` and `setDemo()` also emit `kite` (`service.js:305-320`, `service.js:354-363`).

**Clock helpers (all IST by adding 5.5 h to epoch milliseconds and reading UTC fields — no use of the server's local zone):**
- `isMarketHours(ms)`: Monday–Friday, 09:00 to 16:00 IST inclusive. **Holidays are not known here** (`service.js:115-121`).
- `sessionPhase(ms)`: `<date>|closed` on Saturday/Sunday; `|pre` before 09:16; `|open` until 16:00; `|post` after (`service.js:127-135`). Again no holiday knowledge, and "open" runs to 16:00, not 15:30.
- `sessionDay(ms)`: the session a quote belongs to — the previous weekday before 09:15 (`mins < 555`) and at weekends (`service.js:46-55`). No holiday knowledge.

**Instrument list.** `instruments()` reads `server/data/market/instruments.json` (path `<dir>/market/instruments.json`), returns it when `fetchedOn` is today's IST date, else downloads `/instruments/NSE` once (concurrent callers share the one download), requires at least 100 rows, and falls back to yesterday's list on failure (`service.js:380-413`). `SENSEX` is hard-coded as BSE token 265 and quoted as `BSE:SENSEX` (`service.js:91-94`, `service.js:430`). `search(q)` is a prefix-then-substring match capped at 20 results, but the loop only stops when 20 *prefix* matches are found, so it scans the whole list otherwise (`service.js:415-427`).

**Watchlists.** One "open" list (`store.data.market.watchlist`, up to 40 symbols, `service.js:88`) that every engine reads, plus up to 30 named lists (`service.js:87`, `service.js:469-545`). Symbols must match `/^[A-Z0-9][A-Z0-9&._ -]{0,24}$/` (`service.js:86`).

**Daily candles (`daily`, `_daily`, `_fetchDaily`; `service.js:601-692`).**
- Stored one JSON file per symbol in `<dir>/market/candles/<SYMBOL>.json` as `{ symbol, fetchedAt, fullAt, candles }`, written atomically through a temp file and rename (`service.js:558-578`).
- TTL: 5 minutes during `isMarketHours`, 3 hours outside (`service.js:623`). A cache inside its TTL is returned without contacting Kite.
- Not connected: the cache is served with `stale: true` and a reason; no cache → `MarketError not_connected 409` (`service.js:627-630`).
- During market hours, with a cache written earlier the same (UTC) day and at least 30 bars, the refresh is raced against a 2.5 s timer (`DAILY_WAIT_MS`); if Kite is slower the saved copy is returned (not marked stale) and the refresh continues in the background (`service.js:635-645`).
- Top-up: when a full download is not due, it re-downloads from 10 calendar days before the last cached bar to now, and compares the overlapping closes (all but the newest shared bar) with the cache; if every one is within 0.5 % it merges, otherwise it rebuilds (`service.js:667-681`). This is the corporate-action detector: Kite's daily history is adjusted for splits and bonuses, so a re-adjustment changes old closes (inferred from the comment at `service.js:14-15`).
- Full rebuild: when there is no cache, `fullAt` is older than 7 days, the cache has fewer than 30 bars, or the top-up disagreed. It downloads 3650 days (`HISTORY_DAYS`) in chunks of 1800 days (`CHUNK_DAYS`) — three historical requests — and needs at least 2 bars (`service.js:580-590`, `service.js:682-684`).
- Any failure with a cache present → the cache with `stale: true` and "Showing data saved on <date>" (`service.js:685-691`).
- Concurrent callers for one symbol share one promise (`service.js:601-608`).
- The newest daily bar during market hours is today's forming bar (`_inProgress`, `service.js:1787-1790`): true when the last bar's date is today's IST date and `isMarketHours` is true. Because `isMarketHours` runs to 16:00, the finished bar is still labelled "in progress" from 15:30 to 16:00.

**Index history.** `indexDaily("NIFTY"|"SENSEX", { fromMs })` downloads from 1 January 1995 (default) in 1800-day chunks, uncached here (`service.js:699-714`). `index()` returns the NIFTY 50 daily candles as the benchmark, or `null` on any failure (`service.js:717-725`).

**Quotes (`quotes`, `service.js:729-792`).**
- At most 100 distinct valid symbols per call (extra symbols are silently dropped, `service.js:730`).
- Demo mode: built from the synthetic daily candles with a made-up ±10 % band, `live: false` (`service.js:732-743`).
- Kite mode: per-symbol cache `_quoteAt` for 2.5 s, or 30 s for a symbol that currently has a live tick (`service.js:749-753`). Symbols needing a refresh are asked in one REST call; concurrent callers share an in-flight request per symbol (`service.js:757-777`). A symbol Kite did not answer for is cached as `null` for the same period. The cache is cleared wholesale when it exceeds 500 entries (`service.js:748`).
- Result: `{ quotes, live: true, streaming, at }`. `live` is **always true in Kite mode**, at 3 a.m. and on holidays alike; `at` is the server clock when any symbol is streamed, else the oldest cache time (`service.js:791`). There is no check of the quote's own `time` against the clock: a stale or halted instrument's last price is returned with no staleness flag (verified).
- A REST failure throws to the caller (no fallback to the last cached quote) (`service.js:766-777`).
- Stale or missing quote handling by callers: `verdict()` records "The exchange returned no quote for this symbol." or "Live quote unavailable (…)" and goes on without a quote (`service.js:1834-1843`); `optionChain()` falls back to the last daily close as the spot (`service.js:1431-1441`); `tape()` draws from bars alone (`service.js:1015-1020`); `addAlert()` falls back to the cached last close (`service.js:2236-2246`).

**Intraday bars.**
- `_recentBars(symbol)`: 5-minute bars for the last 6 calendar days in one historical request, split into `today` (IST date equals today) and `prior` (earlier, last 150 bars = two sessions); cached 20 s in market hours, 10 min outside; cache cleared above 200 symbols (`service.js:1796-1808`).
- `_minuteBars(symbol)`: today's 1-minute bars; if there are none, a second request for 5 days and the last session in it; cached 10 s in market hours, 10 min outside; cleared above 60 symbols (`service.js:962-981`).
- `candles(symbol, interval, { days })`: the chart's bars. Intervals and limits (`CANDLE_INTERVALS`, `service.js:70-79`): minute (chunk 60 days, default 5, max 60), 3minute (100, 15, 100), 5minute (100, 30, 200), 10minute (100, 45, 200), 15minute (200, 60, 400), 30minute (200, 120, 400), 60minute (400, 250, 800), day (the daily cache). Cached per `symbol|interval|days` for 15 s in market hours, 10 min outside; cleared above 120 keys; concurrent callers share the job (`service.js:1038-1073`).
- `minuteBarsBetween` (uncached, for the journal), `intradayOn(symbol, date)` (one past session's 5-minute bars, uncached) and `historyLite` (420 days of daily bars in one request, nothing written) (`service.js:987-996`, `service.js:2367-2374`, `service.js:548-554`).
- `_forming(bars, stepMin)`: the newest bar is "forming" when it is market hours and bar start + step is in the future (`service.js:946-950`).
- `tape(symbol, 1|5)`: bars → `buildTape` (intraday.js) with `prevClose` from the quote only when the bars are today's; 1-minute also gets `fastRead` (`service.js:999-1027`).
- `intraday(symbol)`: today's 5-minute bars → last VWAP value (`indicators.vwap`), opening range = high/low of the first **three** 5-minute bars (15 minutes), day high/low, summed volume (`service.js:2343-2364`).

**Streaming helpers.** `_token(symbol)` maps a symbol to its token from the instrument list in memory (plus SENSEX and the four "world" aliases) (`service.js:804-815`). `_micro(symbol)` reads the ticker trail: price change over the last 30, 60 and 180 seconds (`service.js:818-834`). `followBook(token)` keeps one token subscribed and its order flow computed with no page open (used by the exit coach, outside this scope) (`service.js:840-857`). `flowSnapshot`, `_liveQuote`, `_tapeNow` (`service.js:860-873`, `service.js:938-943`). The `FlowEngine` is fed only for tokens in `_focus` (`service.js:185-189`).

**Derivatives.** `derivatives()`: the NFO list, once per IST day, saved in `<dir>/market/nfo.json`, at least 20 rows, yesterday's list on failure (`service.js:1375-1403`). `optionChain(symbol, { expiry, strikes = 12 })`: see 3.x options. `futuresBoard()`: nearest future per F&O stock (indices excluded), quoted in chunks of 450, uncached here (`service.js:1498-1518`). `futureDaily(token, { days = 10 })`: daily candles with OI (`service.js:1521-1526`). `_giftGap(gift)`: GIFT Nifty last ÷ NSE near-month Nifty future last − 1, in percent (`service.js:1356-1372`).

**Composite readings built here from other modules** (the modules themselves belong to other readers unless listed in this scope):
- `verdict(symbol)` (`service.js:1819-1908`): daily candles + `analyze` (cached per symbol on `fetchedAt|length|inProgress|indexLength`, cleared above 60 symbols) + quote + 5-minute bars (today's only in market hours) + market context + 1-minute `fastRead` + ticker micro-tape → `buildVerdict` (verdict.js, other reader). Returns `quoteLive`, `quoteNote`, `streaming`, `tape`, `marketHours`.
- `pulse(symbol, { account, riskPct })` (`service.js:1227-1266`): `verdict` + 5-minute tape + 1-minute tape + order flow → `buildPulse` (pulse.js). With fewer than four 5-minute bars it uses `this.openingPulse` when app.js wires one (morning.js, other reader).
- `intradayPlan` (`service.js:1275-1350`), cached per `symbol|phase` for 5 minutes in the session and 15 outside; `marketForecast` (`service.js:1535-1623`), cached 30 s in the session and 120 s outside on a key of phase, world-brief time, mode, overseas key time and social poll time.
- `context()` (`service.js:1706-1766`): see 3.x context.
- `analysis(symbol, { chartBars })` (`service.js:1770-1784`): `analyze` with the chart window clamped to 60–520 bars (default 260).
- `scan()` (`service.js:2323-2340`): for each watchlist symbol, sequentially, `daily` then `summarize`; one failing symbol gives `{ enoughData: false, error }`. It also starts the once-a-day behaviour learner and the once-per-phase edge learner in the background (`service.js:1992-2003`, `service.js:2314-2321`).
- `replay`, `replayHistory`, `scorecard` (`service.js:1081-1200`): the day's 5-minute bars replayed through the live call (replay.js, other reader). `scorecard` replays the first 15 watchlist stocks sequentially. `replayHistory` treats a session as finished when its date is before today, or the market is closed and its last bar is at or after 15:25 (`service.js:1149`) — a closing-auction stock whose last continuous bar is 15:10 would never count as finished on the same evening (suspected, section 7d).
- `backtest`, `backtestAll` (`service.js:1910-1936`): default cost 0.3 % per trade, clamped 0–5 %.
- `behaviour`, `behaviourList`, `learnWatchlist` (`service.js:1947-1989`): `buildProfile` over the last 520 daily bars, stored in `market/behaviour.json` (at most 80 symbols, 250 daily snapshots each).
- `edge`, `edgeBoard`, `signals`, `_trackSignals` (`service.js:2014-2210`): measured odds (edge.js, other reader) stored in `market/edge.json` (80 symbols) and the forward record `market/signals.json` (4000 rows).
- Price alerts (`service.js:2218-2287`): stored in `market/alerts.json`; at most 60 waiting and 40 fired kept. **The server never watches prices for alerts**: "the open page watches the price and reports the crossing here" (`service.js:2214-2216`); with no page open an alert never fires (verified).
- Screener wrappers `screenerBoard`, `screenerRsi`, `screenerCustom`, saved scans in `market/scans.json` (up to 20) (`service.js:1626-1701`).

### 3.4 Session table — `server/market/session.js`

Pure module (no clock, no network). IST is a fixed +5.5 h offset (`session.js:23`). The table (`REGIMES`, `session.js:28-32`), minutes after IST midnight:

| Regime id | From (IST date) | Continuous trading ends: F&O-list stock ("cas") | …other stock | Broker square-off: cas | …other | Closing auction |
|---|---|---|---|---|---|---|
| `vwap-close` | always before | 15:30 | 15:30 | 15:15 | 15:15 | none |
| `closing-auction-1` | 2026-08-03 | **15:15** | 15:30 | **15:12** | 15:25 | 15:15–15:35 |
| `closing-auction-2` | 2026-12-07 | 15:30 | 15:30 | 15:12 | 15:25 | 15:30–15:40, flagged `unconfirmed` |

- "cas" means the stock has a closing auction, which the code equates with "is in the F&O list"; when unknown the code assumes `cas = true`, the earlier time (`session.js:20`, `session.js:55`).
- The open is the single constant 09:15 (`OPEN_MIN`, `session.js:24`). **Pre-open (09:00–09:08), the 09:08–09:15 matching window, the post-close session (15:40–16:00), and special timings (Muhurat, Budget-day sessions) are not in this table.**
- `sessionFor(date, { cas })` returns `closeMin`, `closeSlot` (5-minute slots from 09:15: 75 = 15:30, 72 = 15:15), `squareOffMin`, clocks, `auction` (only for cas), `unconfirmed` (`session.js:55-69`).
- `squareOffAt(ms)`, `closeAt(ms)`, `exitAt(ms)` convert to a moment on the IST day of `ms` (`session.js:72-81`, `session.js:113-116`).
- `liveCloseSlot(priorSlot, priorDate, today)` infers today's last slot from where the previous session's bars ended, except on a regime-change day (`session.js:88-94`).
- `exitMinFor(date)` = the last 5-minute mark at or before the square-off: 15:15 (old), 15:10 (cas since 3 Aug 2026), 15:25 (others) (`session.js:103-106`).
- The third row is explicitly unconfirmed: Zerodha's square-off times for the 7 December 2026 regime were not published when written (`session.js:15-18`, `session.js:31`). Today is 3 December 2026, so this row takes effect in four days.
- This table is **not** used by `service.js`'s `isMarketHours`/`sessionPhase`, which have their own fixed 09:00–16:00 window (`service.js:116-135`): two definitions of the trading day live side by side (section 7b).

### 3.5 Holidays — `server/market/nse-holidays.js`

- Built-in table `CLOSED` for **2026 only**, 20 dates (`nse-holidays.js:17-40`), four of which fall on a weekend (15 Feb, 21 Mar, 15 Aug, 8 Nov 2026). `SPECIAL = { "2026-02-01": "Union Budget — special trading session" }` (`nse-holidays.js:41`). Diwali Laxmi Pujan (8 Nov 2026) is "Muhurat trading only" and is treated as closed (`nse-holidays.js:7`, `nse-holidays.js:35`).
- `setOfficial(years)` replaces a year with NSE's own list handed over by the holiday service (`holidays/nse-service.js`, outside this scope); `kind === "muhurat"` gets the "(Muhurat trading only)" suffix (`nse-holidays.js:58-71`). State is one module-level variable `OFFICIAL` (`nse-holidays.js:52`).
- `isTradingDay(date)`: true for a `SPECIAL` date; otherwise not a weekend and not a named holiday (`nse-holidays.js:85-88`). A year absent from both lists (for example **2027, four weeks away**) has no holidays: every weekday is a trading day, and `known(date)` is false (`nse-holidays.js:9-10`, `nse-holidays.js:81`).
- `nextTradingDay` / `prevTradingDay` step at most 20 days; `lastTradingDayOfMonth` at most 10 (`nse-holidays.js:89-116`). `closuresBetween(from, days)` lists closures and special sessions.
- All date arithmetic is on `YYYY-MM-DD` strings through UTC (`nse-holidays.js:44-48`): no local time zone.
- Special sessions carry no times: a special session is treated as a normal 09:15–15:30 day everywhere.

### 3.6 Next trading session — `server/market/next-session.js`

`nextSession({ now, official, calendar, upcomingCount = 3 })` (`next-session.js:109-196`) returns:
- `today`: date, weekday, labels, `trading`, `special`, `holiday`, and a status — `before-open` (before 09:00), `pre-open` (09:00 to 09:15), `open` (09:15 until `closesAt`), `closed-for-day`, `holiday`, `weekend` (`next-session.js:118-127`). Pre-open is treated as the whole 09:00–09:15 span (`PRE_OPEN_MIN = 540`, `OPEN_MIN = 555`, `next-session.js:20-21`); the 09:08 order-collection cut-off is not modelled.
- `closesAt` uses `sessionFor(date, { cas: false }).closeMin`, that is 15:30 in every regime (`next-session.js:48`, `next-session.js:56`); the F&O closing auction is described in `closingAuction { from, to, fnoContinuousTill, text }` (`next-session.js:50-52`).
- `next`: the next trading day after today (searching up to 30 days), `daysAway`, times, `special` (`next-session.js:130-146`); `skipped`: each shut day on the way and why.
- `session`: the running or coming session with `phase` `open` / `pre-open` / `upcoming` (`next-session.js:149-158`).
- `upcoming`: the next 3 weekday holidays within 400 days (`next-session.js:161-167`).
- `calendar`: source per year (`nse` / `table` / `none` / `mixed` / `partial`), last success and error of the NSE read; `verify`: whether NSE's list and the built-in table agree (`next-session.js:73-102`, `next-session.js:170-181`).
- `refreshAt`: the next boundary (pre-open, open, close, IST midnight) (`next-session.js:194`).
- IST handling is the fixed-offset pattern throughout (`next-session.js:25-34`); no local time zone.

### 3.7 Event calendar — `server/market/events.js`

Pure functions.
- `expiriesFrom(nfoList, { today, days = 45, symbols })`: distinct expiry dates per underlying for the five index names (`NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, NIFTYNXT50`, `events.js:23`) and the given stock symbols; "monthly" = the last expiry of that name in its calendar month *within the window*, the rest "weekly" (`events.js:30-52`). Because the window is cut at `today + days`, the last expiry inside a partly covered month can be labelled monthly when it is a weekly (suspected, section 7d).
- `autoEvents({ today, days = 30, expiries })`: holidays (impact medium), the last session before each (size factor 0.85), special sessions, index expiries (monthly: high impact, size ×0.75; weekly: medium, ×0.85; "avoid starting new trades after 2:45 PM" is advice text only), stock expiries (low, ×0.85), and the month's last session (`events.js:57-83`).
- `cleanCustom` / `fromCustom`: owner-entered events (`results`, `rbi`, `fed`, `budget`, `policy`, `other`). Results: size ×0.5 on or after the day, ×0.7 the day before, ×0.9 earlier; `noOvernight` on the day and the day before; `avoidNew` on the day. Other kinds: ×0.6 on the day, ×0.85 the day before (`events.js:85-122`).
- `eventsOn(events, date, symbol)`: the product of the day's size factors, floored at 0.25, plus flags (`events.js:127-142`). `upcoming(events, today, { symbol, days = 14 })` (`events.js:145-151`).
- Who stores custom events and serves them is outside this file (see section 2 importers).

### 3.8 HTTP layer and the tick stream — `server/market/routes.js`

`mountMarket(app, deps)` registers every route under `/api/admin/market/…` (full table in section 4). Common behaviour:
- `wrap` (`routes.js:21-36`) turns a `MarketError` into its own status with `{ error: code, message }`, a `KiteError` into **HTTP 502** `{ error: "kite_error", message: "Zerodha said: …" }` (so a Kite 429 reaches the browser as a 502), and anything else into 502 `{ error: "upstream" }` with a timeout-specific message for `TimeoutError` / `AbortError`.
- Symbols are upper-cased and checked against `SYMBOL_RE` (`routes.js:38-42`).
- The Kite login uses a signed state cookie `vpt_kite` (10 minutes, path `/api/admin/market/kite`) compared with `safeEqual` on the callback (`routes.js:65-101`). Only a superadmin or the owner may start or finish it (`mayLogin`, `routes.js:64`); only the owner may switch to a different Zerodha user (`routes.js:94`).

**`GET /api/admin/market/stream` (Server-Sent Events, `routes.js:153-216`).**
- Query: `symbols` (comma list, at most 80), `focus` (one symbol that also gets depth and order flow), `scan=1` (also push the live scanner).
- Headers: `text/event-stream`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`; first line `retry: 3000` (the browser reconnects after 3 s).
- **Coalescing:** ticks are held in a per-connection `Map` keyed by symbol and flushed by a 100 ms timer, so each symbol is written at most ten times a second and always with its newest tick (`routes.js:185-195`). (This corrects 3.2: the service forwards every tick, the route batches them.)
- **Back-pressure:** when more than 1 MB is waiting in the response buffer, tick events are dropped; above 4 MB the response is ended and the page reconnects (`routes.js:170-184`).
- A comment line `: keep-alive` every 15 s (`routes.js:196`).
- Events written: `tick` `{ s, …quote fields }`, `status` `{ state, reason }`, `alert` (price alert set, fired or removed, from `market.events`), `scan` (from `market.scanner.watch`, when asked) (`routes.js:187-201`).
- On close: timers cleared, listeners removed, ticker unsubscribed (`routes.js:202-209`).
- This is a second SSE channel, separate from the site-wide live hub (`server/live.js`, outside this scope).

### 3.9 Indicators — `server/market/indicators.js`

Pure functions over arrays; each returns an array as long as its input with `null` during warm-up (`indicators.js:4-11`). Formulas and how each compares with the standard definition are in section 5.1.

### 3.10 The daily reading — `server/market/analyze.js`

`analyze(candles, { index, inProgress, chartBars })` (`analyze.js:295-398`) needs at least 30 daily bars (`MIN_BARS`, `analyze.js:17`), builds the indicator context with `strategies.buildContext` (`server/market/strategies.js:19-59`, other reader's file: EMA 20/50/200, SMA 5/50/200, RSI 14 and 2, MACD 12-26-9, Bollinger 20-2, ATR 14, ADX 14, Supertrend 10-3, OBV, 20-day average volume, 20- and 55-day highs, 10- and 20-day lows, Stochastic 14-3) and returns: `price`, `score` (the checklist, section 5.2), `cautions`, `indicators`, `levels` (pivots, 52-week range, ATR band, supports and resistances, moving averages), `setups` (each strategy's conditions, with a plan at 1R/2R/3R when triggered), `bearish` events of the last five bars, candle `patterns` on the last bar, `returns`, `yearly`, `drawdown`, `volatilityPct`, `liquidity`, `relative` strength and a `chart` block of the last `chartBars` bars with overlays and setup markers. `summarize` is `analyze` with `chartBars: 1` reduced to a watchlist row (`analyze.js:401-416`).

It is pure: the caller says whether the newest bar is still forming. When it is, **only the pivots step back to the last completed bar** (`analyze.js:193-195`); every other number (RSI, MACD, ADX, the score, candle patterns, "today's volume vs 20-day average", 52-week position, setups) is computed on the forming bar as if it were complete (verified; see section 5.5).

### 3.11 The live intraday call — `server/market/intraday.js`

- `sessionAt(nowMs, { cas })` (`intraday.js:46-79`): the phase of the day from fixed clock constants (`T`, `intraday.js:27`): `preopen` 09:00–09:15, `opening` 09:15–09:30, `morning` 09:30–11:30, `midday` 11:30–13:30, `afternoon` 13:30–14:45, `late` 14:45 to the square-off, `squareoff` from the broker's square-off (from `session.js`) to 15:30, `closed` otherwise. Monday–Friday only: "Holidays are not known here — no bars means no call" (`intraday.js:42`). `open` is 09:15–15:30 for every stock, even one whose continuous trading ends at 15:15 (`intraday.js:63`).
- `tradeTime(s)` parses Kite's zone-less `"YYYY-MM-DD HH:MM:SS"` as IST (`intraday.js:82-87`); `barStart(t)` parses a bar timestamp with `+0530` (`intraday.js:90-93`). Both are explicit about the zone.
- `buildTape(bars, { prevClose })` (`intraday.js:99-112`): bars as `{ t: "HH:MM", o, h, l, c, v, w }` where `w` is the running VWAP; opening range = high/low of **every bar before 09:30**, set only once a bar at or after 09:30 exists.
- `fastRead(bars, { last })` (`intraday.js:120-176`): the 1-minute read (section 5.3).
- `liveCall({...})` (`intraday.js:194-620`): the score, the state (`long`, `short`, `wait-long`, `wait-short`, `wait`, `no-trade`), the plan, early warnings and notes (section 5.3). It is called from `verdict.js` (other reader); `liveCall` always calls `sessionAt(nowMs)` **without `cas`**, so every stock is treated as a closing-auction stock: square-off 15:12 since 3 August 2026 (`intraday.js:195`).
- Failure and closed market: returns `{ available: false, reason, session }` when the session is not open, there are no bars today ("a market holiday, a suspended stock, or the intraday feed is not available"), there is no quote, or the ATR is unknown (`intraday.js:196-201`).
- `liveCall` score and states, exactly: tape score is the sum of seven factors (price against VWAP ±25, opening range ±20, 5-minute 9/21 EMA trend ±15 or ±8, last 30 minutes ±15, place in day range ±10, move since open ±10, volume behind the move ±5), clamped to ±100 (`intraday.js:268-297`); a market adjustment of at most ±8 (Nifty tide × 0.08) and ±7 (stock against Nifty since open) is added (`intraday.js:302-318`). The bias is long or short when the score reaches ±35, or ±45 in the midday lull (`intraday.js:319-320`). Long triggers at opening-range high + 1 tick, short at low − 1 tick; stop between 0.2 and 0.8 daily ATR; targets 1R and 2R; a plan is clipped inside the circuit band (`intraday.js:323-369, 378-379`). A breakout counts as confirmed only when a full 5-minute bar has closed beyond the range (`intraday.js:223-230`). `no-trade` overrides: opening phase, fewer than three bars, last trade older than 300 s, price at either circuit (within 0.15%), less than 1.5% of room to a circuit in the trade's direction, or no entries allowed (last hour, square-off) (`intraday.js:456-476`).

### 3.12 The pre-market forecast and overseas feed — `premarket.js`, `global.js`, `context.js`

**`context.js` (market around a stock).** `contextKeys(now)` lists the Kite quote keys: `NSE:NIFTY 50`, `BSE:SENSEX`, `NSE:NIFTY BANK`, `NSE:INDIA VIX`, `NSEIX:GIFT NIFTY`, this and next month's USDINR (CDS), CRUDEOIL and GOLDM (MCX) futures, and ten NSE sector indices (`context.js:23-55`). Month codes are built from the IST month. `front()` picks whichever of this/next month's contract has more volume (`context.js:68-73`).
- *Tide* (`context.js:121-146`): a sum of five clamped factors: Nifty vs yesterday's close (change% ÷ 0.6, clamped ±1, × 25), Nifty since today's open (÷ 0.4, × 25), place in the day's range ((pos − 0.5) × 2 × 15), the 5-minute 9/21 EMA trend (±15 when price is on the trend side of the 9-EMA, else ±8; needs at least 22 closes and today's bars), Bank Nifty since open (÷ 0.5, × 10) and sector breadth ((up − down) / total × 10, a sector counts up above +0.1%). Score is clamped ±100; "Rising" at +30 or more, "Falling" at −30 or less, else "Slack".
- India VIX level labels: calm below 12, normal 12–16, elevated 16–22, high 22 and above (`context.js:158`).
- SENSEX is shown but never counted in the tide (`context.js:187-189`).
- With no Nifty quote the whole context is `{ available: false }` (`context.js:99-101`).

**`global.js` (overseas indices).** Reads 12 indices from Financial Modeling Prep (`https://financialmodelingprep.com/stable`, `global.js:15`) with an API key the owner pastes in; the key is stored encrypted (`secrets.encrypt`, `global.js:141`) and never returned. One batch call `/batch-index-quotes?symbols=…`; if the plan refuses it, three single `/quote` calls (S&P 500, Nikkei, DAX) (`global.js:199-203`). Cache `market/global-cache.json`: 10 minutes while any of the 12 exchanges is "live" (by fixed local hours per time zone, holidays unknown), 30 minutes otherwise; a failed read serves the last good one marked `stale` (`global.js:186-218`). A daily call counter caps use at 240 a day (`global.js:42,149-156`) and writes the state file on every call. `history()` reads about 400 days of daily closes for S&P 500, Nasdaq, DAX and Nikkei once per IST day, for the measured sensitivity (`global.js:227-248`). Timeouts 12 s (`global.js:163`).

**`premarket.js` (forecast).** Each cue gets a vote in [−1, +1] and a fixed weight; the lean is the weighted mean × 100; "firm" means |lean| at least 20 with at least 60% of the weight on the same side (`premarket.js:177-184`). Votes and weights (before the open / in session): GIFT Nifty 2.5 (before open only; change ÷ 0.6), US cash markets 1.5 / 0.8 (÷ 1.0), US futures 1.0 (÷ 0.5), Asia 1.2 / 0.8, Europe 0.8 / 1.0, US VIX 0.5 (inverse, ÷ 8), crude 0.6 (inverse, ÷ 2), rupee 0.6 (inverse, ÷ 0.4), India VIX 0.5 (inverse, ÷ 6), FII flow 0.8 / 0.4 (÷ ₹2,000 crore), option chain 1.0 / 1.2 (bias ÷ 50), Nifty tide 2.0 (in session only), world-news mood 0.8 / 0.5 (±0.7), social mood 0.7 / 0.5 (÷ 60) (`premarket.js:149-175`). The expected open (before the session only) is GIFT Nifty's move against the NSE near-month Nifty future's close when known (`service.js:1356-1372`); otherwise S&P 500 change × the Nifty's measured beta (default 0.3) + 0.15 × Europe + 0.25 × Asia. Band half-width is 0.6 × the standard deviation of the last 120 daily gaps (minimum 0.1, default 0.25) (`premarket.js:190-217`). `measureFollow` regresses the Nifty's opening gap on the previous overseas session's return over the last 250 aligned days, needing at least 60 daily bars on each side and 40 pairs, and reports beta, R², "followed %" on days with an overseas move of at least 0.5% (`premarket.js:69-99`). Inputs that come from a "world brief" (web-searched text parsed with regular expressions, `premarket.js:22-62`) fill only the gaps left by FMP and Zerodha. Failure: no votes gives `available: false` and a caution line.

### 3.13 Options and expiry — `options.js`, `expiry.js`, `events.js`

**Chain construction (`service.js:1411-1492`).** Source: the NFO contract list (cached per IST date in `market/nfo.json`) plus one REST `/quote` on up to 51 contracts: ATM ± 12 strikes of the chosen expiry, calls and puts (up to 50) and the matching future. The spot is the underlying's quote, falling back to the last daily close. The previous-session OI comes from `market/oi-snapshots.json`: the first reading of a new "session day" copies the old snapshot to `prev` and starts a new one, rewritten at most once a minute (`service.js:1454-1470`); Kite has no previous-day OI field, so "OI change" means "change since the last reading of the previous session day". Result cached 30 s in market hours, 10 minutes outside.

**`buildOptionChain` (`options.js:82-225`).**
- Black-76 on the future's price (or the spot if no future), rate 6.5% (`options.js:22`), time = years to 15:30 IST on expiry day with a one-hour floor, 365-day year (`options.js:59-63`). Implied volatility by bisection between 0.5% and 400% volatility, 70 steps; null when the price is not above intrinsic + ₹0.01 (`options.js:43-57`). The normal CDF is Abramowitz and Stegun 7.1.26. Delta is the Black-76 delta including the discount factor.
- PCR = Σ put OI ÷ Σ call OI over the strikes shown (a ±12-strike window, so it is not the exchange's full-chain PCR); volume PCR likewise.
- Max pain: for every shown strike P, the sum of call OI × max(0, P − K) plus put OI × max(0, K − P); the minimum wins (`options.js:113-126`).
- Walls: top three strikes by call and put OI; resistance is the highest-OI call wall at or above spot, support the highest-OI put wall at or below spot.
- Straddle = ATM call last + ATM put last; ATM IV = mean of the two IVs; one-day move = ATM IV × spot × √(1/252). Skew = IV of the put nearest 96% of spot minus IV of the call nearest 104%.
- Fresh writing: OI change summed over ATM ± 4 strikes, calls and puts.
- Bias: PCR 1.5 (vote (PCR−1)/0.45, clamped; PCR ≥ 1.7 → +0.3, ≤ 0.45 → −0.3), fresh writing 1.5, futures build-up 1.2 (long build-up +0.8, short covering +0.4, long unwinding −0.4, short build-up −0.8), room between walls 1, max pain pull 0.6 × (1 − days/6) within 5 days of expiry; label Bullish at +25, Mildly bullish at +10, mirror for bearish (`options.js:160-189`).
- Build-up classes: see section 5.4.

**`expiry.js` (pure calendar).** Reads each underlying's option and future dates from the NFO and BFO CSV files; the weekday weekly expiries fall on is the mode of the listed weekly dates (default Tuesday on NSE, Thursday on BSE, "in force since 1 September 2025", `expiry.js:31`); far weeks are filled by the rule, moved back to the previous trading day when the nominal day is a holiday (`tradingOnOrBefore`, `expiry.js:124-128`). A row is `uncertain` when it was computed for a year whose holiday list is not held. The calendar runs to year end, and from 24 December to the end of next year (`expiry.js:192-196`). `server/expiry.js` (outside this scope) fetches the files and stores changes.

**`events.js`:** described in 3.7. One detail: `expiriesFrom` labels the last expiry inside the window "monthly", which may be wrong when the window ends mid-month (`events.js:45-48`).

### 3.14 Order flow — `flow.js`

Fed only for tokens in `_focus` (a page's focus symbol or an exit-coach position) with every tick (`service.js:185-189`). Per token and per IST day it keeps state; a new day starts empty (`flow.js:136-145`).
- **Trade signing** (`flow.js:151-162`): each increase in the day's volume is signed +1 when the new last price is at or above the previous best ask, −1 when at or below the previous best bid, else by the price direction versus the last tick, else the previous sign. Windows of 30 s, 60 s and 5 minutes sum signed volume.
- **Book statistics** (`bookStats`, `flow.js:44-111`): spread, mid, size-weighted micro price (leans to the thinner side), weighted imbalance with level weights 1, 0.8, 0.6, 0.4, 0.2, imbalance of total buy and sell quantity, average resting order size, "wall" (one level at least 3× the mean of the others).
- **Order-flow imbalance** (`flow.js:186-224`): per tick, summed over five levels, after Cont, Kukanov and Stoikov (the code cites them): size added at or above the previous bid, minus size at or below it, minus size added at or below the previous ask, plus size at or above it; kept five minutes, divided by the average level size; reported over 60 s and 300 s when at least five samples exist.
- **Pressure** = round(100 × clamp(0.35 × weighted imbalance + 0.25 × micro-price edge + 0.25 × 60-second signed-volume ratio + 0.15 × total-quantity imbalance, ±1)); label "Buyers pressing" at +30, "Sellers pressing" at −30 (`flow.js:227,294`).
- **The lean:** an online logistic regression with 8 inputs (bias, imbalance, micro edge, 30-s and 60-s signed-volume ratios, total imbalance, 30-s momentum, size skew), learning rate 0.05, shrinkage 0.0005, one example per second, label = mid price 30 seconds later moved by at least max(1 tick, half the spread). Each example is scored before it is learned from. No lean is shown until 60 scored examples; direction "up" at probability 0.55 or more, "down" at 0.45 or less; "reliable" when the last 20 to 60 calls hit at least 55% (`flow.js:119, 231-271`). It resets with each new day and for each restart of the server.
- If there is no depth on the tick the snapshot is `{ available: false }` (`flow.js:181-184`). Quantities are the exchange's five levels only: resting orders can be placed and pulled (the file says so, `flow.js:18-20`).

### 3.15 The tape reader and the recorded tape — `tape.js`, `tapeflow.js`

**`tape.js`** (`tapeRead`, `tape.js:113-244`): needs at least five 1-minute bars with `t <= now`. Reads session open/high/low, an opening range (first 15 minutes after the *first bar present*, not necessarily 9:15), the VWAP with one volume-weighted standard deviation band, Wilder RSI(14) on the last 80 one-minute closes and on completed 5-minute closes (folded from the 1-minute bars), a divergence test (new 15-minute extreme with the RSI at least 3 points weaker than the RSI before it), Bollinger(20, 2) on 5-minute closes (%B, width, squeeze when width ≤ 1.05 × the minimum of the last 30 widths and at least six exist, "walk" when three completed bars all sit within half a deviation of a band), last-five-minutes volume against the day's usual five, momentum over 3/5/15/30 one-minute bars, swing high/low (two bars either side), and a four-bar structure label. Pure; no network.

**`tapeflow.js`** defines the recorder's day format: 376 one-minute slots 9:15 to 15:30 inclusive, 8 fields (price, day volume, average price, buy quantity waiting, sell quantity waiting, near-month future price, volume and open interest) (`tapeflow.js:35-36`). A day is gzip-compressed JSON in base64 (`packDay`). It builds thirteen flow readings per stock-minute (ten until 31 Dec 2026; the three from the five best prices are in docs 61) (order-book imbalance now, its 5-minute change, 15-minute average, against the whole market's, the market's own, OI 15-minute % change, OI change since the day's first reading ÷ 3, "build" and "cover" signed by the 15-minute price move, change in futures basis ÷ 0.05%, `tapeflow.js:19-30, 211-255`), and fits ridge-regression weights from the forecaster's misses (λ = 0.01 per row, at least 3,000 rows, Gauss-Jordan solve; the correction is capped at ±0.5) (`tapeflow.js:40-41, 359-382`). A missed minute borrows the value from up to two minutes before (`at()`, `tapeflow.js:174-177`). The recorder that writes days is `server/recorder.js` (outside scope).

### 3.16 Live Pulse — `pulse.js`

`buildPulse` combines nine components with fixed weights (engine live call 2, momentum 2, VWAP 1.5, structure 1, volume 1, RSI 1, candles 0.75, opening range 1, order flow 0.75; `pulse.js:35`). Needs at least four 5-minute bars; the yardstick `a5` is the simple mean of the true range over the last 12 five-minute bars (not Wilder) (`pulse.js:38-48`). Momentum = 0.6 × (15-minute move ÷ 1.7 a5) + 0.4 × (30-minute move ÷ 2.4 a5), halved when the two windows disagree. A call is "long" or "short" only when |score| ≥ 28, agreement ≥ 62% and no gate stands (gates: entries not allowed, volume pace under 0.5×, spread over 6 ticks, quote older than 90 s, or nearly as much weight against as for) (`pulse.js:190-202`). It also builds both-direction plans (stop beyond the last four bars and the 1-minute swing, clamped between max(0.12 daily ATR, 1.2 a5) and 0.8 daily ATR; targets 1R and 2R) and, if given the account, a position-sizing line (risk % of free cash ÷ risk per share, capped by cash, no leverage) (`pulse.js:209-272`).

### 3.17 The live scanner engine — `scan.js`

Used by `server/scanner.js` (outside this scope) for the NIFTY 100. Per stock it keeps up to 600 five-minute bars: Zerodha history for the last sessions, then bars built from streamed ticks (open/high/low/close of ticks; volume = the day's running total minus the total at the bar's start) (`scan.js:95-154`). Ticks outside 9:15 to 15:30 update the quote but build no bar. **Readings** (`features`, `scan.js:171-271`) need 30 bars: VWAP is the tick's exchange average price (fallback: computed from today's bars), VWAP distance in ATRs, EMA 9 and 21, Supertrend (10, 3), MACD histogram, RSI 14, ADX 14, ATR 14, Bollinger %B and a squeeze (width ≤ 1.15 × the minimum width of the last 60 and at least 20 widths), opening range of bars before 9:30 (set only at 9:30 or later), yesterday's high/low/close and floor pivots, relative volume, and the move against the Nifty.
- *Relative volume* here is `day volume ÷ (20-day average daily volume × (minutes since open ÷ 375)^0.8)` (`scan.js:205-207`), a front-loaded curve, different from the linear pace in `intraday.js:246-247`.
- **Votes** (`scan.js:278-334`): VWAP 14, EMA 12, Supertrend 10, opening-range break 10, relative strength vs Nifty 10, MACD 8, RSI 8, ADX 8, volume 6, previous-day levels 6, momentum 6, market 6, pivots 5, order book 5, Bollinger 4, daily trend 4, a detected classic set-up 6 or 12 (by measured edge), knowledge-base vote 8. The score is the weighted mean × 100; "agreement" is the share of |weight × vote| on the winning side.
- **Next move**: up/down at ±12; strength by score and agreement; a range of ATR × √6 × 0.6.
- **Eligibility** (`scan.js:410-438`): inside 9:30–14:45; |score| ≥ 35; agreement ≥ 65%; price on the right side of VWAP; ADX ≥ 18 or an opening-range break; relative volume ≥ 0.8; turnover ≥ ₹50 crore; RSI ≤ 78 for longs, ≥ 22 for shorts; within 2.5 ATR of VWAP; not against a market leaning ±40 unless |score| ≥ 55; at least 1R of room to the next level; first target at least 0.18% away; an extra 10 points in the midday lull; no tick for more than 90 s.
- **Plan**: stop behind the nearest of the last three closed bars' extreme, Supertrend, VWAP ∓ 0.15 ATR, kept between 0.4 and 1.6 ATR; targets at 1.5R and 2.5R (`scan.js:373-404`).
- **Record** (`scan.js:505-588`): every eligible call is followed by its plan: to target 1, the stop or the day's square-off (31 Dec 2026; 30 minutes until then); every lean is checked 15 minutes later (right if it moved at least 0.1 ATR the right way). Lean counts and call outcomes are stored by the scanner service.
- The scanner uses the *forming* bar in every indicator: the last EMA, MACD, RSI and Supertrend values move tick by tick.

### 3.18 The custom scanner and the screener — `scanner.js`, `universe.js`, `indexlist.js`

**Universe (`universe.js`).** A file `market/universe.json` of up to 260 daily closes per stock (plus a 20-day average turnover and a fund flag) for every symbol that is in any catalogued NSE index (about 25 indices, `indexlist.js:27-53`, `universe.js:189-192`). It is built by `start()` which downloads about 420 calendar days (`HISTORY_DAYS`) of daily bars per stock, one request each through the shared historical queue (so about 3 per second at best), and resumes after interruption because a stock downloaded today is skipped; 15 consecutive failures abort the run, a 429 is retried up to 3 times 2.5 s apart (`universe.js:164-175,212-254`). Between downloads the series rolls forward from quotes: the exchange's previous close is appended as the new last close (`resolveSeries`, `universe.js:75-104`). A stored series is declared stale ("rebased") when its last close differs from the exchange's previous close by more than 3%, or the roll-forward jump is more than 22% (a larger move than any price band): then it is left out of results and queued for re-download, 40 symbols per call (`universe.js:93,97,275-298`). **This is the only guard against splits and bonuses in the screener.**
- Quotes for the whole list come in batches of 400 keys (`BATCH`, `universe.js:28`), through the shared quote queue (1 per 1.05 s), shared for 20 seconds per list (`universe.js:257-272`).
- `calendarFrom` matches the Nifty quote's previous close to one of the last six daily bars (within 0.02%) to learn which session "yesterday" is and whether a new session has begun (`universe.js:53-67`).
- `board()`: price, change, range, VWAP (the exchange's average price), RSI (period 2–50), 52-week range (from the stored closes plus today's high/low), turnover and relative turnover against the 20-day average, for one index. `scan()`: stocks whose RSI is inside a range. `customScan()`: runs `scanner.js` conditions (max 6, types rsi, ma, cross, change, high52, low52, streak, today) on the closes with the live price as the newest bar. Results are cut at 600 rows.
- Funds and bonds are filtered by name patterns and series suffixes (`universe.js:35-36`).

**`scanner.js`** has its own `sma`, `ema` and `rsi` (section 5.5). "52-week" high/low there are taken from the last 250 *closes*, not highs and lows, and need at least 120 closes (`scanner.js:121-130`); the board uses closes plus the day's high and low.

**`indexlist.js`**: 25 catalogued indices plus one extra (Midcap 50) read from `https://nsearchives.nseindia.com/content/indices/ind_<name>list.csv`; each list is re-read at most weekly and only when used, with a retry gap of 6 hours; a read that returns fewer than 80% or more than 120% (+2) of the last known size is rejected; before the first successful read the bundled snapshot of 14 November 2026 is used (`indexlist.js:20-23, 64-82, 123-129`). Requests carry an honest user-agent naming the site.

### 3.19 Delivery data — `delivery.js`

Reads NSE's public daily file `sec_bhavdata_full_DDMMYYYY.csv` from `nsearchives.nseindia.com/products/content` (`delivery.js:22, 197`), equity series EQ, BE, BZ, SM, ST (EQ wins when a name appears in several). It keeps the last 20 sessions as one small JSON file per day in `server/data/market/delivery/` (`delivery.js:23,125`). The first read happens 3 minutes after start, then every 2 hours; each run reads at most 6 missing days, 2 seconds apart, 30-second timeout, and stops at the first failure (`delivery.js:24-27, 188-229, 309-316`). Today's file is expected only after 19:30 IST (`delivery.js:134`). A 404 is skipped silently. The user-agent sent is a desktop Chrome string (`delivery.js:30`), unlike `indexlist.js`. **Delivery percentage** is NSE's `DELIV_PER` column read as a number; this code never calculates it from quantities. `forSymbol` returns the sessions, the average delivery % and volume over all stored sessions, a trend (mean of the last 5 against the earlier 15: rising at ×1.1, falling at ×0.9), the delivered quantity share on up days versus down days over the last 10 sessions, and a reading (section 5.4). `highDelivery` lists stocks with at least 1.3× their own average (needs at least 5 earlier sessions) and turnover of at least ₹5 crore.

### 3.20 Index history and projections — `indices.js`, `seasonality.js`, `profile.js`

**`indices.js`** takes NIFTY 50 or SENSEX daily candles (the service downloads them from 1 January 1995, `service.js:699-714`) and builds month and year tables (open, high, low, close, points and percent from the previous close, extremes inside the period, range, mean daily range), seasonality by calendar month (win rate, mean, median, last-10-years), the average year path, day-of-week and turn-of-month statistics, what followed a big month, streaks, drawdowns of 10% or more, and general-election years (a hard-coded list 1996–2024, `indices.js:29`).
- **Projection** (`projectMonth`, `projectYear`, `indices.js:440-616`): expected move = long-run mean of monthly percent changes plus three shrunken adjustments, each `(conditional mean − overall mean) × n ÷ (n + k)`: the calendar month's own trimmed mean (k = 12), the trend regime (previous close above or below the mean of the last ten month closes, k = 40) and what followed an extreme month (1.5 standard deviations, k = 20); the sum is clamped to ±1 standard deviation. The band is log-normal: one-sigma = 0.5 × (63-session daily volatility × √weekdays in the month) + 0.5 × the standard deviation of all monthly changes; 68% and 90% (and 98%) bands. "Lean" is up when the probability of finishing up is at least 0.58 and the mid is not below the start, down at 0.42 mirrored, else none. Years need five complete years of history, months 24.
- **Walk-forward** (`walkForward`, `indices.js:660-683`): runs the same function on each past month and year using only data before it (hist = earlier completed periods, volatility from sessions before the period). I found no use of later data in the projection code. Scoring: lean hit rate, base rate of "it rises", 68% and 90% coverage, and mean absolute error against "no change" (`indices.js:619-654`). Trading days are counted as weekdays (holidays unknown), which overstates the day count by about 3%.
- Output of `analyze()` is large: every month and year of up to three decades plus a 60-row backtest.

**`seasonality.js`:** month returns from the last close of each calendar month (percent from the previous month's last close), weekday average of close-to-close changes over the last 3 years; the month still running is excluded from the monthly averages. Needs 60 daily bars.

**`profile.js`:** "behaviour profile" over the last 252 daily bars (min 120): trend state per day (price against EMA 50 and its 10-day slope of ±0.5%), regime phases (flickers under 5 days merged), swing structure (3 bars either side), ATR% against its own average, gaps of 0.75% or more and how often the same day fills them, what follows a day of ±2 standard deviations, lag-1 autocorrelation, 20-day breakout and breakdown follow-through after 5 days (first day of a run only), tests of the 50-day EMA in uptrends, support/resistance clusters (span 3, tolerance 1.2%), weekday averages, volume on up versus down days, drawdown, and a log of notable days. Facts with too few samples are not printed (thresholds 5 to 8 cases).

### 3.21 Demo mode and sectors — `demo.js`, `sectors.js`

`demo.js` produces deterministic series (an xorshift32 generator seeded from the symbol, `demo.js:20-38`) for five fake symbols `DEMO-UPTREND`, `DEMO-RANGE`, `DEMO-DOWNTREND`, `DEMO-VOLATILE`, `DEMO-CYCLES` from 1 January 2019 to today, weekdays only, plus a demo index and two long synthetic index histories from 2005. The names are not real tickers by design. The series grows by one bar per weekday so the demo "today" bar changes only at midnight UTC. `sectors.js` is a static map of about 110 symbols to 11 groups; anything else is "Other" (`sectors.js:25`). A stock appears in two groups only once (first wins, so COALINDIA is "Metals & mining").

## 4. Interfaces

### 4.1 HTTP routes (`routes.js`, mounted by `mountMarket(app, deps)`, `app.js:46`)

Every route uses `requireAdmin` (a signed-in admin) unless noted. All answers go through `wrap` (`routes.js:21-36`): success `res.json(result)`; `MarketError` → its status with `{ error, message }`; `KiteError` → HTTP 502 `{ error: "kite_error" }`; anything else → 502 `{ error: "upstream" }`.

| Method and path | Guard | Handler | Response |
|---|---|---|---|
| GET `/api/admin/market/status` | admin | `routes.js:45` | `{ mode, demo, kite: {configured, connected, apiKeyHint, user, loginAt, expiresAt, lastError}, marketHours, today, indexName, redirectUrl, watchlist }` |
| GET `/api/admin/market/strategies` | admin | `:51` | `{ strategies }` |
| PUT `/api/admin/market/kite` | owner (`requireSuper`, else admin) | `:54` | status; saves API key and secret (secret encrypted) |
| GET `/api/admin/market/kite/login` | signed-in superadmin or owner; rate limit 20 per 15 min | `:65` | redirect to Zerodha login, with a signed state cookie `vpt_kite` (10 min) |
| GET `/api/admin/market/kite/callback` | signed-in superadmin or owner | `:78` | completes login, redirects to `<adminBase>/stock-report?kite=connected` |
| POST `/api/admin/market/kite/disconnect` | owner | `:103` | status |
| PUT `/api/admin/market/demo` | admin | `:108` | status plus watchlist |
| GET `/search?q=` | admin | `:114` | `{ results: [{symbol,name,kind}] }` (max 20) |
| GET / PUT `/watchlist`, GET / POST `/lists` | admin | `:116-121` | watchlist and named lists |
| GET `/quotes?symbols=` | admin | `:123` | `{ quotes, live, streaming, at }` for watchlist plus extras (max 100) |
| GET `/scan` | admin | `:128` | one reading row per watchlist symbol |
| GET `/screener/status`; POST `/screener/sync` (20 per hour), `/screener/stop` | admin | `:133-137` | universe job status |
| GET `/screener/board` (240 per min), `/screener/rsi` (120 per min); POST `/screener/custom` (60 per min) | admin | `:140-147` | board, RSI scan, custom scan |
| GET / POST `/scans`, DELETE `/scans/:id` (POST 60 per 15 min) | admin | `:144-146` | saved scans (max 20) |
| GET `/context` | admin | `:149` | market context |
| GET `/stream?symbols=&focus=&scan=1` | admin; **no rate limit** | `:153` | Server-Sent Events: `tick`, `status`, `alert`, `scan` |
| GET `/behaviour`, POST `/behaviour/learn` (10 per 10 min), GET `/behaviour/:symbol` | admin | `:220-222` | behaviour profiles |
| GET `/edge`, `/edge/:symbol` (120 per min) | admin | `:226-227` | measured odds (engine is reader 05's) |
| GET `/options/:symbol?expiry=` (120 per min) | admin | `:229` | option chain |
| GET / POST `/alerts`, POST `/alerts/:id/fired`, DELETE `/alerts/:id` | admin (POST 60 per min) | `:231-234` | price alerts |
| GET `/signals` | admin | `:236` | forward record of edge calls |
| GET `/seasonality/:symbol`, `/analysis/:symbol?bars=`, `/verdict/:symbol` | admin | `:239-245` | seasonality, daily analysis, desk verdict |
| GET `/replay/:symbol`, `/scorecard` | admin | `:248-249` | day replay |
| GET `/candles/:symbol?interval=&days=` (240 per min) | admin | `:253` | chart candles |
| GET `/tape/:symbol?interval=`, `/intraday/:symbol` | admin | `:255-257` | tape and today's VWAP and range |
| GET `/backtest/:symbol?strategy=&cost=` (120 per min) | admin | `:259` | one or all strategies |

There is no route that places, changes or cancels an order (`routes.js:3`).

### 4.2 Timers and schedulers owned by this scope

| What | Interval | Code |
|---|---|---|
| Ticker silent-connection watchdog | every min(5 s, staleMs/3) = 5 s; reconnect after 15 s of silence | `ticker.js:338-341` |
| Ticker reconnect back-off | 1, 2, 4 … 30 s | `ticker.js:285-295` |
| Ticker idle hang-up | 30 s after last unsubscribe | `ticker.js:214-222` |
| SSE keep-alive and tick flush | 15 s and 100 ms per connection | `routes.js:185-196` |
| Delivery file reader | first after 3 min, then every 2 hours | `delivery.js:309-316` |
| Index lists | on use, at most weekly per list, retry gap 6 h | `indexlist.js:122-129` |
| Behaviour learner | once per IST day, triggered by `scan()` | `service.js:1991-2003` |
| Edge learner | once per `sessionPhase` (pre, open, post, closed), triggered by `scan()` and `edgeBoard()` | `service.js:2313-2321` |
| Universe download and heal | on demand (and heal behind a screener call) | `universe.js:195-298` |
| Everything else (scanner, recorder, robot, horizon …) | started in `server/app.js` (lines 1601–2103), outside this scope | n/a |

The market service has no `setInterval` of its own; it works on demand and from callers' polling. The "once a day" learners run only if someone calls `scan()` that day.

### 4.3 Collections and files read or written (all through `server/docs.js` or `fs`)

| Path (under the data folder) | Written by | Content |
|---|---|---|
| `market/instruments.json` | `service.js:407` | NSE instruments, `fetchedOn` date |
| `market/nfo.json` | `service.js:1393` | NFO contracts, `fetchedOn` date |
| `market/candles/<SYMBOL>.json` | `service.js:571-578` | daily candles, `fetchedAt`, `fullAt` |
| `market/universe.json` | `universe.js:139-143` | up to 260 closes per stock |
| `market/indices/<id>.json` | `indexlist.js:163-166` | index member lists |
| `market/delivery/<date>.json` | `delivery.js:171-185` | one NSE delivery day |
| `market/behaviour.json` (80 symbols) | `service.js:1964` | behaviour profiles with 250 daily snapshots |
| `market/edge.json` (80 symbols), `market/signals.json` (4000 rows) | `service.js:2060,2133` | measured odds, forward record |
| `market/alerts.json` (60 waiting, 40 fired) | `service.js:2261` | price alerts |
| `market/scans.json` (20) | `service.js:1694` | saved scans |
| `market/oi-snapshots.json` | `service.js:1469` | option and future OI readings |
| `market/global-feed.json`, `market/global-cache.json` | `global.js:135-209` | FMP key (encrypted), call counter, cached quotes and history |
| `store.data.market` (watchlist, lists, activeList, demo) and `store.data.settings` (Kite key, encrypted secret and token, login time, user) | `service.js:198, 256-297` | settings |

I did not open any file under `server/data/`.

### 4.4 Live topics

This scope publishes no topic on the site-wide hub (`server/live.js`). It has its own `EventEmitter` (`service.js:164`) with two kinds: `kite` (session started, ended or demo toggled) and `alerts` (alert added, fired, removed), which `app.js` forwards and the SSE route also writes as an `alert` event (`routes.js:198-199`). Ticks go only through the `/stream` route.

### 4.5 Environment variables

This scope reads **no** `process.env` variable. Credentials come from stored settings; `fetchImpl`, `now`, `gaps`, `wsImpl`, `tickerOptions`, `screenerIndex`, `indexFetch` are constructor arguments, mostly for tests (`service.js:158`). (I searched the 30 files for `process.env`: none.)

## 5. Calculations, indicators, signals, scores and predictions

### 5.1 `indicators.js`: every indicator as implemented

All functions return arrays as long as the input, `null` during warm-up (`indicators.js:4-11`). Daily candles are `{t,o,h,l,c,v}`.

| Indicator | Exact implementation | Standard? |
|---|---|---|
| SMA(n) | Rolling sum divided by n; first value at index n−1 (`:15-24`) | yes |
| EMA(n) | k = 2/(n+1); **seeded with the SMA of the first n values**, first output at index n−1 (`:27-40`) | Standard, but many charting packages seed with the first close, so the first ~3n values differ a little |
| Wilder smoothing | Seed = simple average of n values from `start`; then `prev = (prev × (n−1) + x) / n` (`:43-55`) | yes |
| RSI(n=14) | Gains and losses from close-to-close differences; each Wilder-smoothed starting at index 1 (so the first RSI is at index n); RSI = 100 − 100/(1 + avgGain/avgLoss); 100 when avgLoss is 0 and avgGain > 0, **50 when both are 0** (`:58-75`) | yes (matches Wilder) |
| MACD(12,26,9) | EMA12 − EMA26 (both SMA-seeded), signal = EMA9 of the MACD line starting at its first valid value, histogram = line − signal (`:77-91`) | yes |
| Bollinger(20, 2) | Mid = SMA20; **population** standard deviation (÷ n); upper/lower = mid ± 2 sd; width = (upper − lower)/mid; %B = (close − lower)/(upper − lower), 0.5 if bands coincide (`:93-109`) | yes (population sd as in most platforms) |
| True range | h − l for the first bar, else max(h − l, |h − prevClose|, |l − prevClose|) (`:111-117`) | yes |
| ATR(14) | Wilder smoothing of TR, **seed excludes the first bar's TR** (`start = 1`) (`:120-122`) | yes |
| ADX(14) with ±DI | +DM = up if up > down and up > 0; −DM likewise; each Wilder-smoothed (as averages, not sums, so the ratios equal the usual ones); DI = 100 × smoothed DM / smoothed TR; DX = 100 × |+DI − −DI| / (+DI + −DI); ADX = Wilder smoothing of DX, seeded with the mean of the first n DX values (`:125-152`) | yes; first ADX at about index 2n−1 |
| Stochastic(14,3) | Raw %K = 100 × (close − LL14)/(HH14 − LL14), 50 when flat; slow %K = SMA3 of raw; %D = SMA3 of slow %K (`:175-194`) | yes (slow stochastic) |
| Supertrend(10, 3) | ATR(10) Wilder; basic bands = (h+l)/2 ± 3 × ATR; final upper band moves down only unless the previous close was above it, final lower moves up only unless the previous close was below; direction **starts as bullish (+1)** at the first bar with an ATR and flips when the close crosses the current final band; line = lower band when bullish else upper (`:197-219`) | A common variant; the forced bullish start and the use of the current bar's band for the flip can differ from some platforms (inferred, not tested) |
| OBV | Cumulative volume signed by close-to-close direction, starting at 0 (`:222-233`) | yes |
| ROC(n) | 100 × (x − x[n back]) / x[n back] (`:236-238`) | yes |
| VWAP | **Cumulative** sum of ((h+l+c)/3 × volume) ÷ cumulative volume from the first candle passed in; null until the first volume (`:241-249`). The caller must pass one session only. | Standard bar approximation. The exchange's own average price is preferred where available (`intraday.js:216`, `scan.js:196`) |
| Pivots | P = (H+L+C)/3; R1 = 2P − L; S1 = 2P − H; R2 = P + (H−L); S2 = P − (H−L); R3 = H + 2(P − L); S3 = L − 2(H − P); BC = (H+L)/2; TC = 2P − BC; CPR top/bottom = max/min of TC, BC (`:252-267`) | yes (classic floor pivots and Central Pivot Range) |
| Swings | A bar whose high (low) is strictly the extreme of `span` bars either side; only confirmed ones (`:273-288`) | yes |
| Support / resistance | Swing prices (span 5, last 250 bars), sorted and clustered when within 1.2% of the running cluster mean; supports are clusters below the last close, resistances above; at most 4 each (`:294-318`) | home-made |
| Candle patterns | Doji (body < 10% of range), Hammer, Shooting star, Bullish/Bearish engulfing, Inside bar, Gap up/down (whole bar beyond the previous high/low) (`:321-350`) | home-made definitions, short list |

**Opening range** is computed five different ways: first three 5-minute bars (`service.js:2349`, `intraday.js:218`); every bar before 09:30 (`intraday.js:103`, `scan.js:200`, set only once a bar at or after 9:30 exists); the first 15 minutes after the first bar present in the data (`tape.js:121`); first two to three bars in `replay`/`morning` (other readers). For 5-minute bars these agree; for 1-minute bars `intraday.js:103` and `tape.js:121` agree only if the first bar is 09:15.

### 5.2 `analyze.js`: the daily checklist score

Needs 30 daily bars (`analyze.js:17`). The score is Σ points ÷ Σ maximum over the factors whose inputs exist, × 100, rounded (`analyze.js:94-97`): price vs EMA200 ±10, EMA50 vs EMA200 ±10, price vs EMA20 ±5, EMA20 vs EMA50 ±5, ADX (≥ 25: ±10 by DI side, else 0), RSI14 (≥ 60: +10, ≥ 50: +5, ≥ 40: −5, else −10), MACD histogram sign ±10, 20-day ROC sign ±5, Supertrend ±5, OBV 20-day slope ±5, up-volume ÷ down-volume over 20 days (≥ 1.2: +5; ≤ 0.83: −5), today's volume ÷ 20-day average of the previous 20 (≥ 1.5: ±5 by day direction), relative strength vs NIFTY over 3 months (clamp(round(1.5 × points of difference), ±15)). Labels: ≥ 50 strongly bullish, ≥ 20 bullish, > −20 neutral, > −50 bearish, else strongly bearish. Because a missing factor drops out of both numerator and denominator, the score is not comparable between stocks with different amounts of history (a stock under 200 bars loses the EMA200 factors).
- *Relative strength*: stock % change minus the index's % change over the same number of **bars** (21, 63, 126, 252), matched on dates; returns null if the last date is absent from the index (`analyze.js:170-183`).
- *Relative volume (daily)*: today's volume ÷ the 20-bar average ending **yesterday** (`volAvg20[i−1]`), applied to a forming bar as if it were complete (`analyze.js:81-84`). During the session this ratio is therefore always below the end-of-day value.
- Returns table: 1, 5, 21, 63, 126, 252 bars back and year-to-date (`analyze.js:100-115`). Volatility = standard deviation of log returns (sample, n−1) over the last 252 × √252. Liquidity = mean of close × volume over 20 bars ÷ 10⁷ (₹ crore) (`analyze.js:307-308`).
- 52-week high/low use the last 252 **bars' highs and lows** (`analyze.js:188-190`). Cautions: RSI ≥ 75 or ≤ 25, price more than 2.5 ATR above EMA20, ATR ≥ 5% of price, turnover under ₹5 crore, below EMA200, within 3% of the 52-week high, ADX < 18.

### 5.3 Intraday and live readings

All thresholds are in sections 3.11, 3.14, 3.16 and 3.17. Summary of the **different "ATR"s**: the daily Wilder ATR(14) (`indicators.js:120`); Wilder ATR(14) on 5-minute bars in `scan.js:186`; simple mean of true ranges of the last 12 five-minute bars in `pulse.js:38-48`; a simple tr/14 in `morning.js:121` and mean true range in `daypicks.js:68`, `picks.js:82` (other readers). Different code, different numbers, for the same word.

### 5.4 Volume ratios, delivery and open-interest classes

**Volume ratios** (all different):
- daily: today ÷ mean of the 20 previous days (`analyze.js:81`);
- live scanner: day volume ÷ (20-day average × (minutes in ÷ 375)^0.8) (`scan.js:205-207`);
- live call: day volume ÷ (20-day average × elapsed fraction of 375 minutes, floored at 2%) (`intraday.js:246-247`), the "pace";
- tape: last five minutes ÷ the day's earlier average five-minute volume (`tape.js:165-166`); live call surge: last three 5-minute bars ÷ mean of the earlier bars (`intraday.js:251-257`); pulse surge: last three bars ÷ the session's mean bar (`pulse.js:124-128`);
- board: today's value traded ÷ the 20-day average turnover (`universe.js:370`).

**Delivery.** `DELIV_PER` as published by NSE (delivered quantity ÷ traded quantity × 100). Reading (`delivery.js:88-101`): "high" delivery = at least 1.2 × the stock's average over stored sessions (or ≥ 55% when there is no average); "low" = at most 0.8 × (or ≤ 30%); a rise is a close-to-close change of at least +0.5%, a fall at most −0.5%; heavy volume = at least 1.5 × the average volume. Rise + high delivery = accumulation; fall + high = distribution; rise or fall + low = speculative; high alone = quiet accumulation. The "average" in `forSymbol` includes the newest session itself (`delivery.js:245-250`), which pulls the ratio toward 1; `highDelivery` excludes it.

**Open-interest build-up classes.** Two implementations:
1. `options.js:65-71` (`buildup(dPrice, dOi)`): price up and OI up = long build-up; price down and OI up = short build-up; price up and OI down = short covering; price down and OI down = long unwinding; null when either change is zero or missing. Used for futures and for each option leg. "Price change" is the day's change from the previous close; "OI change" is the change since the last reading of the previous session day (`service.js:1454-1475`), because Kite supplies no previous-day OI. If no snapshot exists yet the build-up is null and the chain says so.
2. `tapeflow.js:235-247, 268`: OI change over 15 minutes signed by the 15-minute price direction; "long build-up" etc. shown only when |OI change| ≥ 0.2%.
The live WebSocket carries **no** OI (section 3.2), so OI is only as fresh as the last REST poll.

**Relative strength (live).** Stock % change since the previous close minus the Nifty's, and the 30-minute (six-bar) return minus the Nifty's (`scan.js:256-257`); in `intraday.js:305-316` the stock's move since its open against the Nifty's since its open.

### 5.5 Same indicator, more than one implementation

- **RSI:** `indicators.js:58` (Wilder, 50 on a flat series); `scanner.js:25` (Wilder, 50 on flat, returns null if too short, seeds from the first n differences; numerically identical on the same series); `tape.js:26` (Wilder; **100** on a flat series because it tests only `dn === 0`; 1-minute RSI uses only the last 80 closes, so its seed differs from a full-day RSI); `picks.js:47` and `trading/exitcoach.js:50` (other readers).
- **EMA:** `indicators.js:27`; `scanner.js:17` (same SMA seed, recomputed from scratch for every query, O(n) per call); `picks.js:40`; `scenarios.js:29` (other readers).
- **Bollinger:** `indicators.js:93` (arrays) and `tape.js:63` (last n only); squeeze defined differently (`tape.js:156`: ≤ 1.05 × the min of the last 30 widths; `scan.js:246`: ≤ 1.15 × the min of the last 60).
- **VWAP:** `indicators.js:241` (typical price, zero-volume bars add nothing); `tape.js:72-86` (zero-volume bars counted with volume 1, so an index has a VWAP); `intraday.js:211-216` (exchange average price, else bars, else plain mean).
- **Floor pivots** are computed once (`indicators.pivots`) and reused.

### 5.6 Determinism, time and sessions

- **Clock:** every module that cares about time takes a `now` parameter or an `nowMs`; defaults are `Date.now()` (`service.js:158`, `scan.js:172`, `delivery.js:109`). `Math.random` appears once: in the price-alert id (`service.js:2252`). The demo series are seeded and deterministic. Sorting is by explicit keys. No unstable ordering was found in the calculation modules.
- **IST versus UTC:** all of it is done with a fixed +5.5-hour offset added to epoch milliseconds and read with the `getUTC*` methods; there is no use of the server's local zone and no daylight-saving issue (India has none). One mixed use: the daily top-up shortcut compares `fetchedAt`'s date with the **UTC** date of "now" (`service.js:635`), harmless because market hours (03:30–10:30 UTC) sit inside one UTC day.
- **Session definitions disagree.** `isMarketHours`/`sessionPhase`: Monday–Friday 09:00–16:00, "pre" until 09:16, "post" after 16:00 (`service.js:116-135`), no holidays. `intraday.sessionAt`: pre-open 09:00–09:15, open 09:15–15:30, Monday–Friday only. `session.js`: close time by date and stock. `next-session.js`: pre-open 09:00–09:15 (the 09:08 order-collection cut-off is not modelled). `liveCall` calls `sessionAt(nowMs)` with no `cas`, so every stock is treated as having a closing auction (square-off 15:12) (`intraday.js:195`). The 15:30–16:00 window is "market hours" for caching, labelling the final daily bar "in progress" and ticking the forming flag, though the exchange has closed (the closing auction ends 15:35 or 15:40; the post-close session is outside this code).
- **Pre-open 09:00–09:15 and the 09:08 matching:** not modelled anywhere in this scope. REST quotes during pre-open return the indicative price Zerodha reports; the code treats `last` as a price and `sessionPhase` calls 09:00–09:15 "pre". The Nifty "since today's open" factor uses `ohlc.open`, which Kite reports as 0 before the open (the code treats open ≤ 0 as unknown, `context.js:105`, `scan.js:193`).
- **Holidays:** known only for 2026 (table plus NSE's list) and any year NSE publishes; `isMarketHours`, `sessionAt`, `sessionPhase`, `sessionDay`, `weekdays()` (indices) and the demo generator ignore holidays. On a holiday weekday the services behave as if the market were open and report "no bars" rather than "holiday" (`intraday.js:42`), and `live: true` is returned by `quotes()` regardless.
- **Circuit limits:** read from the quote (`upper_circuit_limit`, `lower_circuit_limit`); used in `liveCall` (blocks near the band, clips targets) but not for index or for NIFTY 100 scanner decisions. A stock halted by a circuit has a stale last price with no staleness flag (verified, 3.3).
- **Expiry days:** only the calendar and size-factor advice (3.7, 3.13); the live call has no special expiry logic.
- **Look-ahead:** the daily analysis replays use `c.t < date` slices (`service.js:1108,1157`). The forming daily bar is used as complete in everything except pivots (3.10). The scanner and `fastRead` use the live price as the newest close, which is intended. `indices.js` walk-forward looks sound (5.2 above). The only look-ahead risk I can see in this scope is the `Universe` index list: today's membership is applied to histories (survivorship bias for any backtest over it; the backtests themselves are other readers').
- **Prices adjusted for splits and bonuses?** This code sends no adjustment option to Kite (none exists in `kite.js:212-228`) and does no adjusting of its own; it relies entirely on whatever Kite returns. The cache logic assumes Kite's daily history is re-adjusted after a corporate action, which is why a change in old closes is treated as a split or bonus (`service.js:14-15, 667-681`, tolerance 0.5% per overlapping close). Intraday bars are not adjusted by this code at all; the 150 prior five-minute bars used as warm-up can straddle an ex-date (small effect on the first few EMA and RSI values). The screener detects rebasing only through the 3% / 22% checks (3.18). Dividends are not adjusted (Kite's data is not dividend-adjusted, inferred from Zerodha's documentation, not verified here).

### 5.7 What is delayed by Zerodha or NSE, not by this code

- **Rate limits** are Zerodha's: quotes 1 request/s, historical 3/s, other 10/s (`kite.js:12`); this code obeys them with the queue in 3.1. A single quote request holds at most 500 instruments (code cap 500; the universe uses 400, the futures board 450, the context 21).
- **WebSocket:** Zerodha allows 3,000 instruments per connection (documented by Zerodha; not enforced here) and sends ticks at its own rate. `full` mode sends depth, last trade time and exchange time. Nothing here compares the tick's own time with the clock.
- **Instrument lists** (`/instruments/NSE`, `/NFO`) are regenerated by Zerodha once a day (early morning, per Zerodha's documentation; inferred). This code downloads once per IST date on first use (`service.js:392`, `service.js:1386`): a download made before Zerodha's refresh is kept for the rest of the day (suspected risk, section 7d).
- **Historical candles:** the current minute/5-minute/day bar is incomplete until the exchange closes it; Kite's history for "today" can lag the live tick by a few seconds (inferred). Zerodha keeps about 60 days of 1-minute data (stated in `service.js:984`) and limits the days per request per interval (`CANDLE_INTERVALS`, `service.js:70-79`).
- **Token expiry:** Zerodha's access token dies at about 06:00 IST; the code computes this itself (`service.js:138-143`) rather than asking.
- **NSE files:** the delivery file appears in the evening (the code waits until 19:30 IST); index lists change at NSE's index review dates; NSE's holiday list is published once a year (handled outside this scope).
- **FMP overseas indices:** freshness depends on the owner's FMP plan; this code caches 10 minutes (30 off-hours).
- **Closing auction and 7 December 2026 rules:** the table in `session.js` is explicitly unconfirmed for 7 December 2026 (3.4).

## 6. External dependencies

**npm packages imported by this scope:** `ws` (WebSocket, `ticker.js:157`, loaded lazily); Node built-ins `fs`, `path`, `events`, `crypto`, `zlib`, `node:fs`, `node:path`. Nothing else (no `node-fetch`; global `fetch` and `AbortSignal.timeout` are used).

**Third-party endpoints:**
| Endpoint | Used by | Notes |
|---|---|---|
| `https://api.kite.trade` (`/quote`, `/instruments/historical/<token>/<interval>`, `/instruments/NSE`, `/instruments/NFO`, `/session/token`); `/instruments/BFO` is read by `server/expiry.js` | `kite.js:16` | auth header `token <key>:<token>` |
| `https://kite.zerodha.com/connect/login` | browser redirect, `kite.js:17` | |
| `wss://ws.kite.trade` | `ticker.js:18` | key and token in the query string, as Zerodha's protocol requires |
| `https://financialmodelingprep.com/stable` | `global.js:15` | `batch-index-quotes`, `quote`, `historical-price-eod/light`; API key in the query string |
| `https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_DDMMYYYY.csv` | `delivery.js:22` | public; Chrome user-agent |
| `https://nsearchives.nseindia.com/content/indices/ind_*.csv` | `indexlist.js:19` | public; honest user-agent |

**Environment variables:** none read in this scope (4.5). **Secrets handled:** Kite API secret and access token (stored encrypted in settings, `service.js:207-215, 258-297`), FMP key (encrypted in `market/global-feed.json`). No key is hard-coded in these files.

## 7. Observations for later phases

Not acted on. "verified" = read in the code at the cited line; "suspected" = depends on something outside the files or on Zerodha's behaviour.

### (a) Dead or unused code
- **verified** `intraday.js:27` constant `T.squareOff` is defined but `sessionAt` uses the date table instead; the doc comment at `intraday.js:178-180` is duplicated (`/** @param bars … /**`).
- **verified** `kite.js:170` doc comment says quotes are keyed `"INFY"` but the code keys by `"NSE:INFY"` (`kite.js:180`): a misleading comment.
- **verified** `indices.js:271` `void closeOf;` — an unused variable kept alive; `service.js:66` `HOW` used only in the signal tracker.
- **suspected** `exitAt`, `closeAt`, `squareOffNote`, `liveCloseSlot` in `session.js` and `closuresBetween` variants: `grep` shows `closeAt`/`squareOffNote` are not imported in non-test code (search: `require("…/market/session")` importers listed in section 2 destructure only `sessionFor`, `squareOffAt`, `exitHmFor`, `exitMinFor`, `clockOf`, `clockAt`, `SESSION.*`), but `horizon.js`, `robot/engine.js` import the whole module so I could not confirm.
- **verified** `sectors.js` `GROUPS` export and `demo.INDEX_DEMOS`, `Universe.stop` are used; `scan.js` exports `ENTRY_FROM` etc. mostly for `server/scanner.js` (not checked).

### (b) Duplicated logic
- **verified** RSI in `indicators.js:58`, `scanner.js:25`, `tape.js:26`, plus `picks.js:47`, `trading/exitcoach.js:50`; EMA in `indicators.js:27`, `scanner.js:17`, `picks.js:40`, `scenarios.js:29`; the flat-series RSI differs (50 versus 100). See 5.5.
- **verified** Two trading-day definitions: `service.js:116-135` (09:00–16:00, no holidays, no stock-specific close) versus `session.js`/`next-session.js`/`intraday.sessionAt` (15:30 or 15:15 close). Opening-range five ways (5.1).
- **verified** `istDate`/`istMin`/`bucket` re-implemented in `service.js:96`, `scan.js:70-75`, `delivery.js:35-39`, `universe.js:32`, `flow.js:37`, `tapeflow.js:47-51`, `global.js:19`.
- **verified** Scanner/universe "52-week" definitions differ: closes only (`scanner.js:122-129`), closes plus day range (`universe.js:346-348`), bar highs/lows (`analyze.js:188-190`).
- **verified** Option expiry logic exists three times: `events.expiriesFrom`, `expiry.build` and `server/expiry.js`; the monthly/weekly labelling differs (`events.js:45-48` versus `expiry.js:78-84`).

### (c) Redundant or overlapping API calls and polling
- **verified** Every chart/analysis path re-polls `/instruments/historical`; no candle is built from ticks (3.2). The 5-minute bars exist in four caches: `_recentBars` (20 s, 6 days), `candles("5minute")` (15 s), the scanner's own buffer, and `intradayOn`. The 1-minute bars in `_minuteBars` (10 s) and `candles("minute")` (15 s). A page showing a stock can trigger several of these at once, all through the single historical queue (350 ms gap).
- **verified** `context()` quotes 21 instruments every 6 s (15 s when streaming) even though indices are streamed (`service.js:1712`), because the stream lacks circuit limits and the non-stream instruments.
- **verified** `marketForecast` calls `context()`, `optionChain(NIFTY)` (31+ REST quotes' worth), `_giftGap` (uncached `quotes`) and the FMP feed in one request; cached 30 s in session, 120 s outside.
- **suspected** `server/trading/broker.js:186` has its own `Throttle` and (per `accounts.js:25-27`) per-person Kite apps; if the trading client and this `KiteClient` share one API key, the two queues do not know about each other and together can exceed Zerodha's per-key limit.

### (d) Correctness bugs and risks
- **verified** No handling of HTTP 429 (3.1): no back-off, no widening of the gap; a burst of 429s simply fails each caller, and the route maps them to HTTP 502 (`routes.js:27`).
- **verified** Any HTTP 403 is read as "token expired" and logs the whole site out (`kite.js:26`, `service.js:370-373`). A 403 from a missing permission (historical-data add-on not subscribed, an app limit) would force a daily re-login loop. (suspected for the cause, verified for the code path.)
- **verified** `quotes()` returns `live: true` at any hour and for any stale instrument; a halted stock's old last price carries no staleness flag (`service.js:791`); `tape.at` and the ticker's `get()` never test age (3.2).
- **verified** The live call treats every stock as a closing-auction stock (`intraday.js:195`), so non-F&O stocks get a 15:12 square-off warning although Zerodha squares them off at 15:25 (`session.js:30`).
- **verified** `isMarketHours` runs to 16:00 and ignores holidays: the 15:30–16:00 window and holidays mark the last daily bar "in progress" and run caches at the short market-hours TTL; `replayHistory` requires the last bar at or after 15:25, which an F&O stock whose last continuous bar is 15:10 (closing-auction regime) never has on the same evening (`service.js:1149`) — it joins the next day. **suspected** consequence only.
- **verified** `instruments()` and `derivatives()` keep a list "for today" even if downloaded before Zerodha's early-morning refresh (`service.js:392, 1386`): new listings, symbol changes and new option expiries could be missing until tomorrow. **suspected** (depends on the time of Zerodha's daily regeneration).
- **verified** `kite.js:240-253` keeps only series `EQ`: a stock moved to a trade-for-trade series disappears from search and from every engine until it moves back (`kite.js:250`).
- **verified** Price alerts fire only if a page is open and reports the crossing (`service.js:2214-2216`); with no tab open an alert never fires.
- **verified** `nse-holidays.js` holds 2026 only; **2027 has no holidays**: `isTradingDay` returns true for every weekday and `known()` is false (`nse-holidays.js:81`). The built-in table needs a year added by hand each December, unless NSE's list is read (`setOfficial`). Four weeks away.
- **verified** The 2026 table lists 8 Nov 2026 (Diwali Laxmi Pujan) as a closed day although Muhurat trading takes place that evening; every engine treats it as shut (`nse-holidays.js:35`).
- **verified** `session.js` 7 December 2026 row is unconfirmed and takes effect in four days (`session.js:31`); `intraday.sessionAt` still ends the "open" phase at 15:30 for everyone.
- **verified** `analyze` computes RSI, MACD, ADX, the score and "relative volume" on the forming daily bar as if it were complete (only pivots step back) (`analyze.js:193-195`); relative volume is therefore structurally low during the session (5.2).
- **verified** Option PCR and walls are computed over only the shown ATM ± 12 strikes (`service.js:1411`, `options.js:105-111`), so the PCR is not the exchange-wide figure the word suggests; the label does not say so.
- **verified** Option OI change on a pre-open or holiday query: `sessionDay` before 09:15 returns the previous weekday, so an early-morning chain read overwrites that day's final snapshot with pre-open values (`service.js:1454-1470`). Small effect; **suspected** more serious around holidays since holidays are unknown to `sessionDay`.
- **verified** Delivery file download uses a faked desktop-Chrome user-agent against NSE (`delivery.js:30`) while the index lists use an honest one; the file may be taken down or blocked by NSE at any time (delivery, expiry and holidays are all optional inputs; failure is handled quietly).
- **verified** The throttle gap is measured from the start of the previous request and requests are serial, so one 25-second historical timeout blocks every other historical request for up to 25 s (`kite.js:62-63`), and a queue of more than 40 makes callers fail at once with `busy`.
- **verified** `_download` chunks of 1,800 days are used for index history from 1995 (up to 6 requests) with no caching (`service.js:699-714`): called again by the Indices page on every refresh unless cached upstream (not checked).
- **verified** `scan.js` `features` indicators include the forming bar; ticks are timestamped at receive time (`ticker.js:360`), not exchange time, and bar boundaries use receive time: a delayed tick is placed in the later bar.

### (e) Performance risks
- **verified** `Universe` file `universe.json` holds ~1,200 symbols × 260 closes and is rewritten whole every 150 symbols during sync and on every roll-forward (`universe.js:139-143, 243, 459`); `Universe._load` keeps it in memory. A full first download is ~1,200 to 2,000 historical requests (~7 to 12 minutes at 3/s).
- **verified** `universe.scan`/`customScan` re-run `scanner.js` indicator functions per stock per query (`ema` recomputes from the start per call, `scanner.js:17-23`; the `cross` check calls it up to 4 times per day of window) over ~500 stocks.
- **verified** `scorecard()` replays 15 stocks sequentially (`service.js:1170-1175`); `learnWatchlist` runs sequentially over up to 40 symbols each doing a history top-up; `behaviour` builds a profile with several O(n²)-ish loops per call.
- **verified** `indices.analyze` returns every month and year plus walk-forward rows on every call: large payload (`indices.js:769-794`); `walkForward` runs the projection for each past month (about 360) each call.
- **verified** `tape.js` Bollinger squeeze recomputes Bollinger for every prefix of the 5-minute closes (`tape.js:150-154`, O(n²) with n ≈ 75).
- **verified** The SSE route has no rate limit and no per-user limit on concurrent streams (`routes.js:153`); each stream registers listeners on a ticker with `setMaxListeners(500)` (`ticker.js:156`).
- **verified** Caches are cleared wholesale rather than evicted when full (`service.js:748, 1805, 1829`, etc.): a burst of distinct symbols empties the whole cache.
- **verified** `context()` and the live ticker both fan out ticks to every listener inside one try/catch loop on the main thread (`ticker.js:302-315`); `FlowEngine.update` runs on every tick for focused tokens.

### (f) Security concerns
- **verified** The Kite access token and API key travel in the WebSocket URL query string (`ticker.js:324`); the code says the URL is never logged. Kite's protocol requires it. The FMP key also travels in a query string (`global.js:164`); an FMP error message is stored and displayed (`global.js:173`, sliced to 200 characters) and could echo the URL in some failure modes (suspected).
- **verified** Kite login state is a signed, path-scoped, 10-minute cookie compared with a timing-safe compare (`routes.js:65-101`), limited to superadmin and owner; only the owner can switch to another Zerodha account (`routes.js:94`, `service.js:287-290`). `PUT /kite` is owner-only. The stream and data routes are admin-only, with no per-symbol authorization (any admin can read the site's Zerodha data).
- **verified** `completeLogin` logs the Zerodha user id (`service.js:300`) and `PUT /kite` logs the e-mail of the admin who changed credentials (`routes.js:57`): personal data in logs.
- **verified** The Kite API secret is accepted only as letters and digits 6–80 long and stored encrypted (`service.js:253-259`).
- **verified** `delivery.js` and `indexlist.js` write fetched data to disk after parsing only the expected columns; downloads are bounded by 30 s and 15 s timeouts and parsed defensively. No path is built from external text except the date (validated) and the symbol file name, which is sanitised (`service.js:559`).

### (g) AI controls, buttons, model pickers, settings screens in this scope
- None of the 30 files contains an AI call, model picker or AI button. Two inputs are AI-derived and flow in from other modules: the "world brief" (`this.worldProvider`, `service.js:195, 1759`, parsed in `premarket.js:36-62`) and `this.openHint`/`openingPulse` (`service.js:195, 1255, 1341`). `routes.js` exposes no AI route; the AI routes are `server/ai/routes.js` (another reader).
- Configuration screens fed by this scope: Kite credentials (`PUT /kite`), demo switch (`PUT /demo`), watchlist and named lists, saved scans, price alerts, the owner's FMP key (`GlobalFeed.setKey`, wired in `app.js`), screener sync and stop.

### (h) Features of doubtful value to a trader
- **suspected** The monthly/yearly index projections with "probability of finishing up" and 68%/90% bands (`indices.js`): the base rate of the walk-forward record is reported, which is honest, but a monthly lean built from about 30 years of one index has very few independent observations and the shrinkage constants (12, 40, 20, 8, 6) are chosen by hand.
- **suspected** Candle-pattern names (Doji, Hammer, …) and swing support/resistance clusters (`indicators.js:294-350`) have little proven predictive value on their own; they are displayed as readings.
- **suspected** The 30-second order-flow lean (`flow.js`) is trained on one stock's current day only with five levels of a 1-per-second sampled book; the code itself reports whether it is better than a coin and withholds a call until trained, so the value to a trader is the pressure number rather than the lean.
- **fixed 31 Dec 2026** The sector table (`sectors.js`) named about 120 stocks and 17 of the NIFTY 100 were not among them (new listings, and new symbols after a demerger or a change of name: ETERNAL, LTM, TMPV, TMCV), so the concentration checks counted nothing for those and their sector's index was not read. Every stock of the NIFTY 200 now has a sector (`sectors.test.js`): the hand table first, then NSE's own sector indices, the narrow ones before the wide. Of the NIFTY 500, 240 smaller stocks are still "Other" and do not count toward a concentration.
- **suspected** The demo mode (five synthetic stocks) has no use once Zerodha is connected.
