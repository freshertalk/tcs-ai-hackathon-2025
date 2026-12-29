# 31 · Real-time rebuild of DrishtiAI (/vdesk)

6 December 2026. Nothing here is committed or deployed yet. Every new piece sits behind a switch that the owner can turn off
from Site health → Real-time, or with an environment variable. No real order was placed: every test used the Zerodha simulator.
No paid AI credit was spent.

Related: [the shared diff of existing files](31-realtime-existing-files.diff) · the measurements in [perf/](perf/) ·
the load-test harness `server/perf/` · earlier designs: live channel (memory "Live channel"), [26 Risk Guardian](26-risk-guardian.md),
[25 Exit Guard](25-exit-guard.md), [28 Chat Trade](28-chat-trade.md).

---

## 1. In short

The brief asked for an event-driven, real-time DrishtiAI with no loss of existing behaviour. This rebuild delivers:

| Brief | Done | Where |
|---|---|---|
| All trading and computation on the server, working with every tab closed | Already true for trading, guardians, learners and recorders. The new warm-up, warm tier, critical alerts and Zerodha budget are also server-only. The browser only shows. | `server/` |
| Warm start, plus a readiness probe | Data for every feature loads before the server says it is ready. Private pages wait up to 10 s instead of being served cold. `GET /api/ready`. pm2 is sent "ready" only after the warm-up. | `server/warmup.js`, `server/index.js` |
| Zerodha token missing or expired → alert, then resume on login | One alert a day ("kite-login"), shown in-app as a critical alert. The steps that need Zerodha run the moment the login completes. | `warmup.js` `_checkKite` / `_kiteChanged` |
| Pre-market warm-up before 9:15 | Once per trading day, between 08:45 and 09:10 IST; if the login is still missing, a "kite-login-premarket" alert. | `warmup.js` `_clock` |
| Freshness tiers | Hot: pushed and numbered. Warm: at most 1 s, coalesced. Forecast/AI: carry "as of" and a model version. Research: re-read on change. See §5. | §5 |
| Kite subscription manager | Priority (positions › orders › pages › watchlists › universe), a mode per need, 3,000 per connection × 3 connections, parks the lowest when full. | `server/market/ticker.js` |
| Queue and rate-limit every REST call | One budget per API key across the market client and the broker: quote 1/s, history 3/s, orders 10/s + 400/min + 5,000/day, others 10/s. Three lanes (trade › interactive › background). Pauses on HTTP 429. Circuit breaker. | `server/kite-governor.js` |
| Sequence numbers with gap detection | The live hub (5,000 kept), the trading stream (order updates and notices, 300 kept), the warm tier and critical alerts are all numbered. A reconnect sends exactly what was missed, or "resync" when too much was missed or the server restarted (boot id). | `server/live.js`, `server/trading/service.js`, `routes.js` |
| SharedWorker (BroadcastChannel fallback) | `public/live-worker.js` holds each stream once for all tabs and merges price streams. Fallbacks: no SharedWorker → the existing leader-tab election over BroadcastChannel. A worker that cannot reach the server → plain EventSources. | `public/live-worker.js`, `src/admin/transport.js`, `src/admin/live.js` |
| Event-driven state, never setInterval/rAF for state | The price snapshot (`liveTicks.js`) is driven by tick events (at most 1/s, paused when hidden) instead of a timer. Trading, the hub and alerts are pushed. | `src/admin/stock/analyzer/liveTicks.js` |
| Page Visibility and Lifecycle resync | `freeze`/`resume`/`pageshow` (back-forward cache) → resync. A shown tab re-reads alerts. | `src/admin/live.js`, `CriticalAlerts.jsx`, `transport.js` |
| Critical alerts in hidden tabs | Desktop notification (permission asked once, by a button), from exactly one tab (a Web Lock per alert). Optional sound (off by default). Flashing title with a count. Queued popups that stay until closed. Closing marks the alert seen and closes it in every tab. | `server/critical.js`, `src/admin/ux/CriticalAlerts.jsx` |
| Cross-tab actions, idempotency keys | A write with a `clientRef` carries an `Idempotency-Key`. The server answers a repeat with the first answer (`Idempotent-Replay: true`), makes a concurrent repeat wait, and refuses the same key with a different body (422). Only successful answers are kept, so a refused order can be corrected and sent again. | `server/idempotency.js`, `src/admin/api.js` |
| Backpressure, circuit breakers | A slow reader holding more than 1 MB of backlog is let go (its tab reconnects and catches up). The Zerodha breaker opens after 5 failures in a row for page and background reads only; orders and protective reads always go through. | `server/live.js`, `kite-governor.js` |
| LIVE / RECONNECTING / STALE badge | On every page strip clock: LIVE; CONNECTING or RECONNECTING for the first 30 s; then STALE. | `src/admin/ux/PageKit.jsx` |
| Monitoring panel | Site health → Real-time: warm start, Zerodha budget per bucket, breaker, shared reads, connections, live-price slots, alerts, memory, switches. | `src/admin/RealtimeCard.jsx`, `GET /api/admin/metrics` |
| Baseline first, tests, feature flags | Baseline measured before any change (`perf/baseline.json`). 9 switches. New tests on both sides. | §6–§11 |

---

## 2. Architecture

```mermaid
flowchart LR
  subgraph Z["Zerodha"]
    KWS["Kite WebSocket<br/>3 connections x 3,000 instruments"]
    KREST["Kite REST<br/>quote 1/s, history 3/s<br/>orders 10/s, 400/min, 5,000/day<br/>other 10/s"]
  end

  subgraph S["Node server: one process, works with every tab closed"]
    GOV["kite-governor<br/>one budget per API key<br/>lanes: trade, interactive, background<br/>429 pause, circuit breaker"]
    PLAN["ticker planner<br/>positions, orders, pages, watchlists, universe<br/>full / quote / ltp per need"]
    RC["read cache<br/>page views share a read up to 1 s old<br/>cleared by every order update"]
    TRD["trading service<br/>numbered order updates and notices"]
    GRD["Risk Guardian, Exit Guard,<br/>Chat Trade, sweeper<br/>trade lane, always fresh reads"]
    WT["warm tier: NIFTY 500 in quote mode<br/>step-by-step RSI and VWAP<br/>1 s numbered deltas, OFF by default"]
    CRIT["critical alerts<br/>numbered, kept, seen per person"]
    IDEM["once-only keys<br/>successful answers kept 24 h"]
    HUB["live hub: topics only, no data<br/>5,000 kept, 1 MB backpressure"]
    WU["warm-up and readiness<br/>gate, /api/ready, 08:45 pre-market<br/>Zerodha login alert"]
    MET["metrics and switches<br/>/api/admin/metrics, /api/admin/flags"]
  end

  subgraph B["Browser"]
    SW["SharedWorker live-worker.js<br/>one stream per URL for all tabs<br/>one merged price stream<br/>reconnects with the last id"]
    T1["tab: visible"]
    T2["tab: hidden<br/>desktop notification, title flash"]
    T3["tab: frozen, then thawed<br/>exact catch-up or resync"]
  end

  KREST <--> GOV
  KWS --> PLAN
  GOV --> RC
  RC --> TRD
  GRD --> GOV
  PLAN --> TRD
  PLAN --> WT
  TRD --> CRIT
  GRD --> CRIT
  WU --> GOV
  WU --> CRIT
  TRD -- "SSE with id" --> SW
  HUB -- "SSE with id" --> SW
  WT -- "SSE with id" --> SW
  SW --> T1
  SW --> T2
  SW --> T3
  T1 -- "REST + Idempotency-Key" --> IDEM
  IDEM --> TRD
```

How data flows: Zerodha's ticks and REST answers enter only through the planner and the governor. The server decides everything:
orders, guardians, learners, the warm tier, alerts. It pushes numbered events. The worker in the browser holds each stream once
and hands every tab its share. A tab that missed events asks with its last number and gets exactly those, or is told to read
everything again. A write from a tab carries a once-only key, so two tabs (or a double press) cause one action.

---

## 3. Decisions and the reasons for them

1. **One server process; no pm2 cluster or Redis now.** `docs.js` keeps every record in one process's memory and writes it from
   there. A second process would hold a second copy and lose writes (whichever saves last wins). Instead, the seams for a later
   split are built in:
   - the budget is per API key;
   - the hub carries topics only;
   - every event is numbered with a boot id.

   Redis pub/sub could later carry exactly these messages.
2. **Server-sent events stay; no Socket.IO.** The streams only need to go from server to page. Every action already goes through
   permission-checked REST, now with once-only keys. Server-sent events already reconnect on their own with `Last-Event-ID`, and
   they already pass nginx (`X-Accel-Buffering: no`). Socket.IO would add a dependency and a second protocol and solve nothing here.
3. **The hub stays data-free.** It says "positions changed", never what they are. Each tab re-reads through its own sign-in and
   role checks, so one person's data can never reach another person's tab through the shared channel or the shared worker. The
   worker also keeps no data beyond the last event of each kind for a late tab, and no price when the stream is not live.
4. **Pages keep Zerodha's full mode.** The page price code reads the exchange time and the order book from each tick.
   Lighter modes are used only by new needs that do not read those (the warm tier: quote mode).
5. **Correctness over speed.** Each rule below exists so that stale data is never shown as live:
   - a page view may share an account read at most 1 s old, and only if it was read after the last order update;
   - orders, approvals, the guardians and Chat Trade always read fresh;
   - a warm-tier row with no tick for 60 s in market hours is marked stale;
   - its RSI is left out when the stored closes do not reach the last session;
   - the worker drops cached ticks the moment the stream stops being live;
   - a page whose connection has been down for 30 s says STALE.
6. **The circuit breaker never blocks a protective action.** Orders and the protection logic's reads always go to Zerodha, even
   with the breaker open. Only page and background reads fail fast.
7. **Paid AI stays click-only.** No new piece asks any AI model.
8. **The warm tier ships switched off.** It streams about 500 more instruments and keeps a row for each. It should be switched
   on only after one measured session on the VPS at 9:15.

---

## 4. The pieces and their switches

| Switch (environment variable) | Default | What it does | When switched off |
|---|---|---|---|
| `kiteGovernor` (`FLAG_KITE_GOVERNOR`) | on | One shared Zerodha budget per API key with priority lanes, a 429 pause and a circuit breaker | the old per-client throttles, as before |
| `brokerCache` (`FLAG_BROKER_CACHE`) | on | Page views share account reads for up to 1 s; every order update or write clears them | every page read goes to Zerodha |
| `warmup` (`FLAG_WARMUP`) | on | Warm start before ready, request gate, `/api/ready` truthful, Zerodha login alert, 08:45 pre-market warm-up | ready at once, as before |
| `streamCatchup` (`FLAG_STREAM_CATCHUP`) | on | Numbered trading events; exact replay after a gap, or resync | no ids, as before |
| `criticalAlerts` (`FLAG_CRITICAL_ALERTS`) | on | The numbered alert list, popups, desktop notifications, title flash | nothing added to the list; pages show nothing new |
| `idempotency` (`FLAG_IDEMPOTENCY`) | on | Once-only actions keyed by `Idempotency-Key` | every request handled, as before (the trading service's own clientRef check stays) |
| `sharedWorker` (`FLAG_SHARED_WORKER`) | on | One connection per stream for all tabs (tabs remember the switch) | the leader-tab election and plain EventSources, as before |
| `tickPlanner` (`FLAG_TICK_PLANNER`) | on | Priority slots and per-need modes for Zerodha's ticker | the old subscribe path |
| `warmTier` (`FLAG_WARM_TIER`) | **off** | Live screener rows for the NIFTY 500, numbered deltas every second | not started |

Precedence: the owner's switch (kept in `system/flags.json`, changed only by the owner on Site health) wins over the environment,
and the environment wins over the default. A change is published on the live channel, so pages follow at once.

---

## 5. Freshness tiers

| Tier | What | How fresh | How it is marked |
|---|---|---|---|
| Hot (pushed as it happens) | ticks, order updates, trading notices, critical alerts | as Zerodha sends them; tick to tab p50 ≈ 110 ms in the simulator (most of it the stream's own 100 ms batching) | numbered events; LIVE badge; the worker drops ticks when not live |
| Warm (≤ 1 s, coalesced) | live-hub topics (pages re-read), warm-tier deltas, the price snapshot | at most one update a second per page or stream | `seq` + `at` on every delta; stale rows marked |
| Forecast / AI | horizon, evidence, consensus, call card, warm tier | when computed | `asOf` + model version: horizon/evidence/consensus `asOf`, call card `version`, warm tier `model: "warm-v1"`. These engines already carried both; the rebuild did not change them |
| Research | dossier, research, journals | on change | re-read when the hub names the topic; no timer |

---

## 6. Measurements: before and after

**Method.** `node server/perf/run.js` boots the **real** `createApp` on a harness:
- a Zerodha simulator (WebSocket + REST) that counts every call per bucket against Zerodha's limits;
- a temporary data folder and a made-up superadmin;
- a 600-instrument universe, 10 tabs with 3 streams each, a 30-second peak.

All runs used the same Windows laptop and Node version. This is **not the VPS**; absolute numbers will differ there. Files:
`docs/architecture/perf/baseline.json` (before any change), `after.json`, `peak-universe.json`.

| Measure | Before | After |
|---|---|---|
| Ready after start | no readiness: listening at 152 ms, first reads cold | ready 14 ms after listening (simulator), **5 of 5 warm-up steps**; `/api/ready` → 200 `{ready:true}` |
| Positions, a page read: p50 / p95 | 123.6 / 466.4 ms | 0.7 / 1.5 ms |
| Orders: p50 / p95 | 124.4 / 341.8 ms | 0.7 / 1.4 ms |
| Account summary: p50 / p95 | 594.4 / 846.4 ms | 1.5 / 3.0 ms |
| Journal: p50 / p95 | 115.5 / 461.6 ms | 3.1 / 5.3 ms |
| Market context, first read | 1,659 ms | 1.4 ms (loaded by the warm-up) |
| Site health: p50 / p95 | 53.4 / 138.3 ms | 11.7 / 16.1 ms |
| Tick to tab: p50 / p99 / max | 113.5 / 140.7 / 196.6 ms | 110.6 / 114.3 / 116.8 ms |
| Hub fan-out, 20 tabs × 100 events: p50 / p99 | 1.0 / 4.0 ms (2,000/2,000) | 0.7 / 1.9 ms (2,000/2,000) |
| CPU, share of one core, at peak | 15.9 % | 8.2 % |
| Event-loop delay: p99 / max | 30.7 / 150.9 ms | 24.1 / 42.8 ms |
| Peak memory (RSS) | 180 MB | 177 MB |
| Zerodha subscribe requests (instrument-mode requests) | 1,247 for 573 instruments | 573 for 573 instruments |
| Zerodha REST calls, whole run: other / quote / history | 209 / 11 / 180 | 72 / 8 / 128 |
| … positions / orders / margins / trades | 76 / 62 / 18 / 35 | 35 / 24 / 4 / 5 |
| Screener NIFTY 500: cold / warm | 1,148 / 27 ms | 1,077 / 7 ms |
| Private bundle chunk: raw / gzip -9 | 2,810,265 / 827,457 B | 2,825,114 / 828,361 B (+14.8 KB raw, +0.5 %) |
| Private CSS chunk: raw | 978,714 B | 979,392 B |

**Reading the page-read figures honestly.** The old 124–594 ms was mostly *waiting*: one first-come queue spaced calls 110 ms
apart, so a page waited behind the live book, the guardians and background jobs. Now page views share one fresh read per second.
The live book's own reads keep that shared answer fresh, which is why even the first page read was fast. The answer is never older
than 1 s, and never older than the last order update. Orders, approvals and the guardians do not use it at all. In the run, 62.9 %
of page reads were answered without another call to Zerodha.

---

## 7. Peak-hour load test with the full screener universe

`node server/perf/run.js --label peak-universe --universe 1 --size 2000`:
- the simulator holds 2,000 instruments;
- the warm tier is switched **on** and streams the whole NIFTY 500 universe (496 stocks with history) in quote mode;
- alongside it, the same 10 tabs × 3 streams and a warm-tier subscriber, for 30 s.

| Measure | Result |
|---|---|
| Instruments streamed at peak | 780 on **1** Zerodha connection (limit 3,000 × 3); none parked |
| Mode requests | full 697, quote 456 |
| At the end (tabs closed) | 497 wanted, 497 subscribed: full 101 (positions, watchlist), quote 396 (universe). A stock a page already carries in full is not subscribed again in quote |
| Warm tier | 496 rows, 30 deltas in 30 s (one a second), the subscriber received every one |
| Tick to tab: p50 / p99 / max | 110.2 / 114.3 / 115.7 ms |
| CPU, one core | 10.4 % |
| Event-loop delay: p99 / max | 23.1 / 34.1 ms |
| Memory | 245 MB after boot, 277 MB peak; pm2 restarts at 1 GB. The test process also holds the simulator with 2,000 instruments and 18 months of their candles, so the warm tier's own share is well under the 100 MB difference from the 600-instrument run |
| Streams dropped | 0 |
| Zerodha REST at peak | history 3/s (limit 3), other 5/s (limit 10), quote 0/s; **never over a limit, no 429** |
| Hub fan-out, 20 tabs × 100 events | p50 0.8 ms, p99 2.2 ms, 2,000/2,000 delivered |

What it does not show: Zerodha's real tick rate at 9:15 for 500 stocks, or the VPS's CPU and memory. That is why the warm tier
stays off until one measured session there.

---

## 8. Multi-tab results

| Case | How it was tested | Result |
|---|---|---|
| Three tabs on the hub; one frozen while events are published, then thawed | `server/test/realtime.test.js` end-to-end, on the real app over HTTP | the thawed tab got exactly the missed events, in order, no duplicates |
| A tab reconnecting after a server restart (another boot id) | same | told "resync"; it reads everything again |
| Trading stream after a gap: an order COMPLETE, an order REJECTED, a guardian notice | same | replayed with `replay: true`, in order |
| The same switch change sent twice from two tabs with one key | same | carried out once; the second got the first answer with `Idempotent-Replay: true` |
| A refused write corrected and sent again with the same key | `realtime.test.js` | handled (only successful answers are kept) |
| A slow reader on the hub | `realtime.test.js` | let go past 1 MB backlog; the others unaffected; 5,000 events kept |
| One stream for many tabs; a late tab gets the latest hello/status at once; reconnect with the last id | `src/admin/transport.test.js` (worker loaded in a fake scope) | pass |
| One merged price stream; each tab gets only its own symbols; a joining tab gets the latest ticks only while live | same | pass |
| The worker without EventSource, or the switch off | same | plain EventSources, as before |
| **A worker that cannot reach the server** | same, plus the browser check below | after three failures without ever opening, the tab moves to plain EventSources; remembered for a day once the plain one opens |
| Hidden tab: desktop notification, title flash, popups that stay | `src/admin/ux/CriticalAlerts.test.js` | one notification (only for alerts that ask), title "(2) ⚠ …", stops when shown |
| Closing an alert in one tab closes it in the others | same, and live in two browser tabs | pass in both |
| Alerts older than 12 h after a long absence | same | counted as seen, not popped up |

**Browser check** (the app's own Chromium-based browser pane, the real app on the harness behind a small proxy):

- **Found and fixed.** In this pane a SharedWorker cannot reach the network at all: even `fetch` from the worker fails at once,
  while the page's own requests work. Before the fix, such a tab showed "Reconnecting" for good and missed live updates. After
  it, the tab showed LIVE within about 3 s, and on later loads at once.
- Critical alerts arrived as queued popups (three shown, "2 more waiting"), in order. Closing three marked them seen on the
  server. A second tab opened later showed only the unseen ones. Closing one there closed it in the first tab.
- A new alert pushed while the page was open appeared within 4 s, with no page timer.
- Site health → Real-time showed real figures:
  - the warm start: 5 of 5 steps, each with its note;
  - the Zerodha budget per bucket and the breaker;
  - the live connections, the planner and the switches.
- **No overflow, no "…", contrast ≥ 4.5:1** at 390 / 768 / 1024 / 1440 px, in both the light and the dark theme.
- The LIVE / RECONNECTING / STALE words measured 6.53–10.75:1 in both themes. They fit at 768 px and are hidden below 768 px.
- Not testable in the pane: desktop notifications and the hidden-tab title flash (the pane reports the page as visible). These
  are covered by the unit test above.

---

## 9. Zerodha rate-limit usage

| Bucket (Zerodha's limit) | Before: peak/s | After: peak/s | Universe: peak/s | 429 answers | Over the limit |
|---|---|---|---|---|---|
| quote (1/s) | 1 | 0 | 0 | 0 | never |
| historical (3/s) | 3 | 3 | 3 | 0 | never |
| order (10/s, 400/min, 5,000/day) | 0 | 0 | 0 | 0 | never (no orders in the load test) |
| other (10/s) | 3 | 5 | 5 | 0 | never |

The history bucket runs at its limit during the screener's first download. That is the background lane: in the governor's snapshot
3 history jobs were waiting, all in the background lane, while page and trade lanes had none waiting. The governor's own counters
(last minute): quote 13.3 %, historical 71.1 %, other 11.8 %, order 0 % of the allowance; breaker closed, never opened.

---

## 10. Tests

| Suite | Result |
|---|---|
| Server, all (`cd server && node --test --test-concurrency=4 "test/*.test.js"`) | **1,536 of 1,536 pass** |
| Client, all (`CI=true npx react-scripts test --watchAll=false --maxWorkers=2`) | **714 of 714 pass** (129 suites) |
| Production build | compiles; the only warning is the existing unused `TempleButton` in `Shell.jsx` |

New tests:
- `server/test/realtime.test.js` (13): warm-up order, budget, gate, Zerodha login alert, pre-market run, switch off; critical
  alerts and `alertForOrder`; once-only (concurrency, correction, 429/503 not kept, switch off); hub backpressure and 5,000 kept;
  planner; end-to-end on the real app.
- `server/test/governor.test.js` (6): lanes in order and never over the limit; the market client and the broker share one budget;
  429 pauses and repeats a read, never a write; the breaker fails page/background reads fast while orders and protection go; the
  daily order cap; switch off.
- `server/test/readcache.test.js` (4): page views share a read; protection, approvals and writes read fresh; an order update or a
  write clears everything; a failed read is not stored.
- `server/test/warmtier.test.js` (3): step-by-step RSI/EMA/ATR/VWAP equal the batch readings at every step; quote mode at the
  lowest priority, one numbered delta a second; today's stored bar replaced by the live price, no RSI from a series behind the
  last session, nothing done when switched off.
- `src/admin/transport.test.js` (6), `src/admin/RealtimeCard.test.js` (2), `src/admin/ux/CriticalAlerts.test.js` (3).

---

## 11. Not verified, and steps for the owner

- **Real Zerodha at 9:15 on the VPS** is untried. Everything above ran against the simulator. After deploying, open Site health →
  Real-time during the first session and look at: the budget per bucket, 429 answers (should stay 0), the breaker, the planner's
  counts.
- **The warm tier** stays off until that session looks healthy. Then switch it on there (owner only) and watch memory on the
  same panel; pm2 restarts at 1 GB. Its own memory could not be separated here from the simulator's (§7).
- **Real browsers.** The shared worker was tested in unit tests and in the app's browser pane, where it is blocked (and now falls
  back). It has not been tried in the owner's own Chrome, Edge, Firefox or Safari, or on a phone. A browser without SharedWorker
  uses the leader-tab fallback; one whose worker cannot reach the server uses plain EventSources. Desktop notifications need the
  owner to press "Turn on desktop alerts" once in each browser.
- **The VPS's nginx** needs nothing new: every stream sends `X-Accel-Buffering: no`, and `/api/ready` is a plain GET.
- **No orders were placed**, real or simulated outside the simulator. The once-only keys apply to the trading and Chat Trade
  routes. The trading service's own clientRef duplicate check is unchanged.

---

## 12. Files

**New (18):**

| File | Lines | What |
|---|---|---|
| `server/kite-governor.js` | 307 | the per-key Zerodha budget, lanes, 429 pause, circuit breaker |
| `server/trading/readcache.js` | 84 | shared page reads (≤ 1 s, cleared by order updates) |
| `server/warmup.js` | 334 | warm start, gate, readiness, Zerodha login alert, pre-market |
| `server/warmtier.js` | 302 | NIFTY 500 live rows, step-by-step indicators, numbered deltas |
| `server/critical.js` | 142 | the numbered critical-alert list, seen per person |
| `server/idempotency.js` | 130 | once-only actions |
| `server/flags.js` | 97 | the 9 switches |
| `server/metrics.js` | 123 | counters, gauges, timing histograms, event-loop delay |
| `server/perf/run.js`, `harness.js`, `clients.js` | — | the load test (simulator, tabs, measurements) |
| `public/live-worker.js` | 271 | the SharedWorker |
| `src/admin/transport.js` | 238 | the tab side of the shared connection, with its fallbacks |
| `src/admin/ux/CriticalAlerts.jsx` | 223 | popups, desktop notification, title flash, cross-tab close |
| `src/admin/RealtimeCard.jsx` | 166 | Site health → Real-time |
| tests | — | `server/test/{realtime,governor,readcache,warmtier}.test.js`, `src/admin/{transport,RealtimeCard}.test.js`, `src/admin/ux/CriticalAlerts.test.js` |

**Changed (25 files, about 700 lines added and 70 removed; the full diff is in `31-realtime-existing-files.diff`):**
- `server/app.js`:
  - mounts the once-only keys on the trading and Chat Trade routes;
  - adds the warm-up gate, the warm-up steps, `/api/ready`, `/api/admin/metrics`, the flags routes, the critical-alert routes
    and the warm-tier routes;
  - the memory governor now treats 08:30 onward as the session.
- `server/index.js`: starts the warm-up before telling pm2 "ready"; stops the new pieces on shutdown.
- `server/live.js`: 5,000 events kept, 1 MB backpressure, two new route topics.
- `server/market/kite.js`, `server/trading/broker.js`:
  - send through the shared budget when the switch is on, and keep the old throttles otherwise;
  - every write clears the read cache, whatever its answer.
- `server/market/ticker.js`: the planner (priority, modes, cap); the old path when its switch is off.
- `server/market/service.js`, `server/market/routes.js`: positions subscribe with top priority; the merged stream from the worker
  may carry up to 240 symbols.
- `server/trading/service.js`, `server/trading/routes.js`: numbered order events and notices, catch-up and resync.
- Lane changes only (one line each), with no logic changed:
  - "trade" lane: `server/riskguardian/engine.js`, `server/trading/exitguard.js`, `server/chattrade/engine.js`;
  - "interactive" lane: `server/trading/livebook.js`, `server/flight.js`.
- `server/test/live.test.js`: one old test pinned to 300 kept events, the number it was written for.
- `src/admin/api.js` (the `Idempotency-Key` header), `src/admin/exitguard/ExitGuard.jsx` (a stable approval ref),
  `src/admin/live.js` (the worker, plus freeze/resume/pageshow resync), `src/admin/stock/analyzer/liveTicks.js` (event-driven
  snapshot), `src/admin/stock/trade/TradeContext.jsx` (the trading stream through the worker, resync), `src/admin/ux/PageKit.jsx`
  plus `kite-pages.css` (the LIVE/RECONNECTING/STALE word), `src/admin/AdminApp.jsx`, `src/admin/SystemRow.jsx` (mounting).

No existing logic was removed or weakened. Every change either adds a path behind a switch, with the old path still in place, or
only tags a loop with its lane.

---

## 13. Final test runs (6 Dec 2026, after the last change)

| Run | Result |
|---|---|
| Server suite | 1,536 tests, 1,536 pass, 0 fail (215 s) |
| Client suite | 129 suites, 714 tests, all pass |
| Production build | compiles; only the existing `TempleButton` warning; the private chunk is 2,825,114 B (828,361 B gzip -9) |
| Browser pane, after the last build | first load: RECONNECTING, then LIVE at about 3.7 s (the worker is blocked there, so the tab falls back); next load: LIVE at first paint |

**Does every feature still work?** As far as tests and the simulator can show, yes:
- all 1,536 server tests and 714 client tests pass, including every test that existed before this work;
- the pages, alerts and Site health panel work on the real app against the Zerodha simulator.

What tests cannot show is listed in §11: real Zerodha at 9:15, the VPS, and the owner's own browsers.

## 29 Dec 2026: nothing older than it looks

Measured on the simulator (`node server/perf/run.js`), ten tabs, 573 instruments:

| | before | after |
|---|---|---|
| A price, from Zerodha's packet to the page (middle / slowest 1 in 100) | 103 ms / 106 ms | 3 ms / 10–18 ms |
| The positions' profit or loss after a price moves | up to 250 ms | at once, then at most four times a second |

- `server/market/tickpipe.js`: a price waits only when the same stock sent one less than 100 ms ago.
- `sameBar` (`server/market/session.js`): kept candles, and readings made from them, end with the bar that was forming when they
  were read. Before, candles read at 10:29:50 were used until 10:30:10, and the 10:25 bar counted as finished without its last
  ten seconds; that forecast was also the one kept and scored.
- Callers asking for the same candles at the same moment share one request to Zerodha.
- `atPrice` (`server/market/edge.js`): the measured odds are kept for the session, but a plan from the latest price moves with it.
- `barTimer` (`server/heal.js`): the background forecasts start 10, 20 and 25 seconds after a bar ends, not up to 40.
- `ticker.correct`: a stock Zerodha has stopped streaming, on a stream that is otherwise live, no longer keeps its last streamed
  price. Zerodha's own quote (asked for at least every 30 seconds while a page needs the stock) shows the difference, and the newer
  price goes to the pages, the positions and the guards. In the test the old code still served an hour-old price as live.
- A forecast is kept for scoring only once its bar has settled for two seconds.
- `/api/ready` carries a version mark; `node server/build-mark.js` prints the same mark for a copy of the code.

### 29 Dec 2026: when Zerodha stops answering

- One lost candle request is tried once more; candles in hand serve only until the next bar ends. The live stream's prices carry the page when the quote service fails.
- With the market open and no live reading the Desk says so. It gives no buy or sell price, and it no longer says "Market closed".
- An old price is labelled with the time it was read, on the Desk, on the held position and on the Watchlist. A live call more than two minutes past its next reading is taken off the Watchlist with its entry, stop and target.
- An order book, holdings or trades Zerodha did not give are "not read", never "none"; no stop is offered while the order book is unread.
- Every order update is announced to the pages. Before, the count of the last 20 was compared, so after the day's 20th nothing was announced and pages waited for their timers.
- When your own connection drops, the page keeps the live call for one minute; then the call, its levels and the trade plan go, on the Desk and the Watchlist. A change that got no answer is said to have perhaps gone through, never to have failed.
- The top bar's Kite light is green only while Zerodha answers. Logged in but with several requests in a row unanswered, it turns amber and reads "Kite not answering" at every width (on a phone, under More); one answer turns it green again. Measured on a made-up day: amber in under 2 seconds, green again in about 2.
