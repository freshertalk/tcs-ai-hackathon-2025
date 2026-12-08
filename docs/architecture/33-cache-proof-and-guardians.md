# 33 · No cache clearing needed, the guardians end to end, and live data

7 December 2026. Nothing here is committed or deployed yet. **No real order was placed.** Every order check used the Zerodha
simulator (`server/perf/harness.js`, a made-up broker inside the test process). No paid AI credit was spent.

Related: [26 Risk Guardian](26-risk-guardian.md) · [30 Guardians in-depth test](30-guardians-in-depth-test.md) ·
[31 Real-time rebuild](31-realtime-rebuild.md) · [32 Mobile speed and live data](32-mobile-speed-and-live.md).

---

## 1. In short

| Asked | Found | Done |
|---|---|---|
| Risk Guardian and Exit Guard working perfectly, without errors | Both work end to end on the simulator, with **0 server errors or warnings** in every run. Testing turned up two wording faults (one in the exit coach, one in the Exit Guard) and a fault in the test tool. | The faults are fixed and covered by tests. See §3. |
| Kite market data, positions, orders and research all live without delay | Already live, measured: order update → open page **p50 6 ms**; positions book **p50 9 ms**; price tick → page **p50 111 ms** (most of it the stream's own 100 ms batching), with no dropped streams. These match the figures from just after the real-time rebuild. | Nothing to fix. See §4. |
| The site works perfectly even if nobody ever clears the browser cache | The site's files and answers were already kept fresh. Four gaps remained: the HTML start pages, the live worker, the app's saved browser state, and any stray service worker. | Five safeguards added. See §2. |

---

## 2. "Never clear the cache by hand"

### 2.1 What was already in place (kept as it is)

- Script and style names carry a fingerprint (`main.93341a73.js`), and they are kept for a year. A new build has new names.
- `/api/*` and the private pages: `Cache-Control: no-store` + `Pragma` + `Expires`.
- After a deploy, the first private page sends `Clear-Site-Data: "cache"` once per build.
- `FreshBuild`: every open page checks the build every 3 minutes, on focus and on return. A hidden page reloads by itself; a visible one offers a button.
- The live channel resyncs after the tab sleeps or the browser restores it from its back/forward memory.
- No service worker has ever existed in this site's history.

### 2.2 What is new

| # | Safeguard | Where | What it prevents |
|---|---|---|---|
| 1 | HTML pages, `live-worker.js` and `manifest.json` are always revalidated (`no-cache`), in Express and in nginx (map "fresh v1"). Hashed files stay `immutable`. | `server/app.js`, `deploy/stock-deploy.sh` | A browser keeping yesterday's start page, and so yesterday's scripts, until someone clears it by hand. |
| 2 | The live connection's shared worker has a new address and name with every build (`/live-worker.js?b=<build>`, `drishti-live-<build>`). | `src/buildId.js`, `src/admin/transport.js` | An old worker from the last build, still running in another tab, serving pages from the new build. |
| 3 | On every start, an app value in `localStorage` that should be JSON but cannot be read (half-written, from an old version) is removed. Only the app's own keys (`vpt.`, `drishti.`, `dkb-`, `tai.`) are ever touched. | `src/storageDoctor.js` → `src/index.js` | A page crashing on a bad saved value. |
| 4 | If a page crashes twice within two minutes in the same tab, the app's saved state is reset once, keeping theme and density, and the page reloads once. Never more than once per tab, so it cannot loop. A panel crash inside a page (a Desk card) does not trigger it. | `src/storageDoctor.js` → `AdminBoot.jsx`, `PageBoundary.jsx` | The "clear your browser data and try again" step, done for the user. Settings saved on the server come back by themselves. |
| 5 | After the page has loaded, any service worker or Cache Storage for this address is removed. Usually there is none, so this costs nothing. | `src/storageDoctor.js` → `src/index.js` | A stray copy (an old template, an extension) serving stale files that no header can reach. |

The sign-in cookie, the server, and other sites' data are never touched. Nothing is sent anywhere.

### 2.3 Checked

- Unit tests (`src/storageDoctor.test.js`, 6): healing, the reset that keeps the look, crash-heal once per tab and never in a loop, the build fingerprint, the per-build worker address, and retiring stray workers.
- Server tests: `static-gzip.test.js` (the four cache rules) and `shield.test.js` (the nginx "fresh v1" map: its default stays `off`, and `/api` and `/vdesk` are not in it, so the app's `no-store` is untouched).
- In the built site (preview on the simulator): a half-written `vpt.test.broken` value disappeared on reload while a good one stayed. The page was served `no-store` and the worker `no-cache`. No service worker and no Cache Storage.
- A fake nginx apply in the scratchpad: an old map gets the fresh lines, and `bash -n` is clean.

### 2.4 At the next deploy

`stock-deploy` will say *"browsers may keep old copies of the site's pages: updating nginx's keep-time map"*. It updates the map by itself, with `nginx -t` and rollback, as with the earlier shield and speed updates. The real `nginx -t` runs only on the VPS.

---

## 3. The guardians, end to end on the simulator

Every run: 0 server errors and 0 warnings logged. Prices were driven up about 3% and then turned back, the way a profit turns.

### 3.1 Exit Guard (Trading ON, simulator)

| Step | Result |
|---|---|
| A 2000-share long runs to ₹128.65 and turns back | Proposal after 12 s: four reasons (giveback 34%, three lower prices, the exit coach agrees), a limit at the best bid, net profit after itemised charges. |
| Approve | **One** `SELL 2000 LIMIT` at the simulator, then filled. Position 0. Record: approved 1, booked ₹3,962.92. |
| A second, different press | Refused (409): "This proposal is at Zerodha. Nothing more was sent." |
| After the close | No further order (the owner's closing rule). |
| Approve after the price had moved too far | Nothing sent. The popup asks again at the new price (`repriced`). |
| Order not filled in time | It followed the price within its floor, cancelled, reported "unfilled", and left the position open. Nothing else was sent. |
| Not now | Nothing sent. The stock is left alone for 3 minutes. Record: notNow 1. |
| In the browser (built site) | Popup, Approve, "at Zerodha: 0 of 2000 filled", then "Exit done … net profit ₹6,662.07 after ₹137.93 charges". The positions list updated live (4 → 3, booked +₹6,800). It also showed a one-tick move inside the allowed limit (₹128.40 → ₹128.45). |
| Widths 390 / 768 / 1024 / 1440 | Nothing spilled, cut off or shown with "…". The record table scrolls inside its own box at 390. |
| Trading OFF | Inactive and says why: "Trading is switched OFF: the Exit Guard only works while it is ON" (by design). |

### 3.2 Risk Guardian

| Step | Result |
|---|---|
| Paper | Tracks every open position with a stop. The capital-protection lock fired ("The day's profit fell back to its floor"). Paper only: nothing sent. |
| Live without the typed words | Refused: "Type GO LIVE to confirm…" |
| Live with "GO LIVE" (owner, Trading ON) | Placed one protective `SELL 2000 SL-M` (trigger ₹122.50) at the simulator by itself. |
| The price falls through the stop | Closed at ₹122.50. Position 0. No re-buy in the following 5 s. Recorded (mode live, net −₹5,135.90 after ₹135.90 charges). |
| Back to Paper | Done. |
| In the browser | The card shows its mode, positions, Kill Switch, today's limits and record at all four widths, with no spill. |

### 3.3 Chat Trade

Status: Paper, simulated (Trading OFF). A typed order returns "Chat trading needs an Anthropic (Claude) or OpenAI API key", which is expected: the simulator has no AI company. The offline evaluation (562 cases) and the Chat Trade, Risk Guardian and Exit Guard server suites pass. Chat Trade with a real model and Live use remain untried, as recorded on 5 Dec.

### 3.4 Faults found and fixed

| Fault | Fix | Test |
|---|---|---|
| The exit coach keeps a word for three minutes after it rises, so it doesn't flicker. While kept, with nothing currently arguing for it, the headline borrowed a reason to **stay**: "EXIT NOW — about ₹126.55. Holding near its best…" | It remembers why the word rose and says so: "EXIT NOW — about ₹100.50. Since 10:06: The break-even at ₹100.05 was hit. The word eases after a calm three minutes." The decision is unchanged. | `server/test/exitcoach-kept.test.js` (2) |
| An Exit Guard cancel read "the order was cancelled (It was not filled in time.)." | Two sentences: "Not filled: the order was cancelled. It was not filled in time. The position is still open." | `exitguard.test.js`: its existing check now expects the new words |
| Test tool: the simulator refused the harness's intraday buys ("MIS is not allowed"), so load runs had no open positions. | The harness allows MIS for its stocks. | Load and scenario runs now open positions |

---

## 4. Live data, measured (simulator, this machine)

| Path | Figure |
|---|---|
| Order update (a hand-placed order at the broker) → `/api/admin/trading/stream` | 8 of 8 seen; p50 **6.3 ms**, max 9.9 ms |
| The same update → the positions book on the stream | p50 **8.9 ms** |
| Price tick → open tab (10 tabs, 600 instruments, ~10,400 ticks sent) | p50 **110.7** / p95 114.4 / p99 125.9 / max 126.9 ms; 0 streams dropped |
| The same, just after the real-time rebuild | p50 110.6 / p95 113.2 / p99 114.3 / max 116.8 ms |
| Zerodha REST calls in the peak run | Every bucket under Zerodha's limits |

These figures show changes between builds, not what the VPS does at 9:15 with real Kite.

---

## 5. Test suites

- Server: **1543 of 1543** pass (`node --test --test-concurrency=4 "test/*.test.js"`).
- Client: **735 of 735** pass in 133 suites.
- `node scripts/page-styles.js --check`: up to date. ESLint on the changed client files: clean. `bash -n deploy/stock-deploy.sh`: clean.

## 6. Not verified

- Real Zerodha, a live market, real money: none was used.
- The real `nginx -t` with the "fresh v1" map: it runs only on the VPS, with rollback.
- Real phones and tablets: only browser emulation at 390/768/1024/1440.
- In this browser pane the live badge shows "Reconnecting" for a moment on first open. The pane blocks the shared worker's network; the page falls back to a direct connection and goes "Live" by itself. Normal browsers use the worker.
- In the preview tool the simulated broker did not follow the simulated feed until the tool was changed (my scratchpad only). That is why one approved exit went unfilled; the site handled it correctly.

---

## 7. Files

New: `src/buildId.js`, `src/storageDoctor.js`, `src/storageDoctor.test.js`, `server/test/exitcoach-kept.test.js`, this report.
Changed: `server/app.js`, `deploy/stock-deploy.sh`, `server/test/exitguard.test.js`, `src/admin/transport.js`, `src/index.js`, `src/AdminBoot.jsx`, `src/admin/PageBoundary.jsx`, `server/trading/exitcoach.js`, `server/trading/exitguard.js`, `server/perf/harness.js`, `server/test/static-gzip.test.js`, `server/test/shield.test.js`.
