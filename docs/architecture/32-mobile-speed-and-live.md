# 32 · /vdesk on phones and tablets, live data, and a quality sweep

6 December 2026. Nothing here is committed or deployed yet. No real order was placed: every check used the Zerodha simulator
(`server/perf/harness.js`). No paid AI credit was spent.

Related: [31 Real-time rebuild](31-realtime-rebuild.md) · deploy script `deploy/stock-deploy.sh` · memory "Mobile /vdesk speed v1".

---

## 1. In short

| Asked | Found | Done |
|---|---|---|
| `https://vinaytiwari.org/vdesk` opens on a laptop but not on phones and tablets | nginx compressed only HTML. The private area's scripts and styles (about 4.4 MB) arrived uncompressed. On a slower mobile line the browser's script loader gave up after its fixed two minutes ("ChunkLoadError … (timeout)"), and the page had no fallback, so it stayed blank. A laptop on a fast line finished in time. | Compression in nginx and in the build. Pages load on demand. A loading screen from the first byte. Automatic retries and a clear error screen. See §2. |
| All data live on every page | Most pages were already live (live channel topics, tick stream, live trading book). 19 places still read once, or polled where they could follow ticks or topics. Two saved records published no update. | All 19 fixed, plus the server topics. A few were left on purpose, each with its reason. See §3. |
| Most accurate, error-free, enterprise grade | Accuracy cannot be promised; it is measured, and real figures exist only on the VPS. "Error-free" was checked as far as a machine can check it. | Every page opened at 375/390/768/1024/1440 px in the simulator: no errors, no stuck loading, no sideways spill. Full test suites pass. See §4. |

---

## 2. Phones and tablets: why /vdesk stayed blank, and the fix

### 2.1 Evidence

- The browser console on the live site said: `Uncaught ChunkLoadError: Loading chunk 736 failed. (timeout: https://vinaytiwari.org/static/js/736.….chunk.js)`.
- `curl` against the live site returned `/static/js/*.js` and `/static/css/*.css` with no `Content-Encoding`. Ubuntu's default nginx
  `gzip on` covers `text/html` only. HTTP/2 was already on.
- What /vdesk needed first, in the old build: `main.js` 503 KB + the private area's chunk 2,826 KB + its stylesheet 979 KB + the main
  stylesheet 91 KB, all uncompressed: **about 4.4 MB**. webpack waits 120 s for a chunk. At 30 KB/s that is about 150 s, past the limit.
- `src/App.js` showed `fallback={null}` while the private area loaded, so the screen was blank meanwhile, and blank for good after
  the timeout.

### 2.2 What changed

| Piece | What it does | Where |
|---|---|---|
| nginx "speed v1" | `gzip on` for scripts, styles, JSON, SVG and text (never `text/event-stream`, so live streams are never held back), `gzip_static on` for the build's ready-compressed copies, and a year's browser cache for `/static/` only (names carry a content fingerprint). | `deploy/stock-deploy.sh` (rules + `conf.d/<app>-speed.conf`) |
| Brought in by the normal deploy | `nginx_slow()` notices rules without "# speed v1" and runs `--nginx-apply`. That writes, runs `nginx -t`, reloads, checks `/api` and puts every file back if any step fails. A setting the site's own file already has (a `gzip…` or `expires` line) is left to it. `gzip_static` is left out on an nginx built without it. | same |
| Ready-compressed copies | `npm run build` now ends with `node scripts/precompress.js`. It writes `.gz` (level 9) beside each file of `build/static` that is 1 KB or more. Only the fingerprinted files get copies, so a copy can never disagree with its file. | `scripts/precompress.js`, `package.json` |
| The app serves them too | When the app serves the site's files itself (option B in `deploy/nginx.conf.example`), a browser that accepts gzip gets the `.gz` copy. | `server/app.js` |
| Pages on demand | The settings pages, the trading terminal, the chart, TradeAI and Social load when opened. Inside the terminal, each of its 17 workspaces loads when shown. After the first screen they are fetched quietly in the background, one after another (not on 2G, not when the device asks to save data), so opening one later is instant. | `src/admin/AdminApp.jsx`, `src/admin/stock/StockReport.jsx`, `src/lazyPage.js` |
| The look unchanged | Stylesheets are layered: later files such as `kite.css`, `fit.css` and `ux/space.css` must come after every page's own. So the pages' stylesheets stay in the first download, in exactly their old order, through two generated files. `src/buildScripts.test.js` fails if a generated file is out of date. The built CSS was compared with the previous build: **byte-identical**, file by file. | `scripts/page-styles.js` → `src/admin/pageStyles.js`, `src/admin/stock/workspaceStyles.js` |
| Never blank | The page's own HTML carries a DrishtiAI loading screen, shown before any script runs. After 12 s it adds "Still loading — the connection looks slow". React keeps the same screen while the area loads. | `src/AdminBoot.jsx`, `scripts/prerender.js` |
| Failures handled | A failed download is retried after 1.5 s and 4 s. A page open across a deploy, whose old script is gone, reloads once (at most once in two minutes, so no loop). If it still fails: "The app could not finish downloading … Try again", or for one page "This page could not be downloaded" with Try again / Reload. Any other crash shows its message instead of a blank page. | `src/lazyPage.js`, `src/AdminBoot.jsx`, `src/admin/PageBoundary.jsx`, `src/admin/stock/analyzer/ErrorBoundary.jsx` |

### 2.3 Measured (same code, before and after)

| | Before | After |
|---|---|---|
| What /vdesk needs first, as sent | 4.4 MB, uncompressed | **≈ 490 KB**, compressed (main 157 KB + private area 154 KB + its CSS 159 KB + main CSS 17 KB) |
| Private area's own script | 2,826 KB in one file | 500 KB raw / 157 KB gz; the rest in 50 page files fetched later |
| 30 KB/s line (simulated in the preview) | about 150 s → timeout, blank | loading screen at once, home page at **≈ 16 s** |
| One script failing twice | blank | retried, page opens |
| Script failing every time | blank | reloads once, then the error screen with "Try again" |

These are figures from the simulator preview. The real phone timing depends on the line. After deploying, check that the response
headers of any `/static/js/*.js` show `content-encoding: gzip`.

---

## 3. Live data

Every page under `src/admin` was read for one question: can something shown go stale while the page stays open? There are three
ways a page stays current:
- the live channel's topics (`everyVisible(…, { topics })` / `useTopics`);
- Zerodha's tick stream (`useLivePrices`);
- the live trading book (`useLiveBook`).

Most pages already used them. Two server facts mattered:
- The `market` topic fires on Zerodha's connection, not on price moves. A price read through a poll tagged `market` is only as
  fresh as the poll.
- Two saved records published nothing: the AI research report (`ai/research.json`) and the page reviews (`review/pages`).

### 3.1 Changed (all additive: nothing existing was removed; a failed re-read keeps what is on screen)

| Where | Was | Now |
|---|---|---|
| `server/live.js` | Research report and page reviews published no topic. `/api/admin/review/*` fell into "misc". | `ai/research.json` → `research`; `review/…` → `review`; route `/api/admin/review` → `review`. Tested in `server/test/live.test.js`. |
| Order ticket (`trade/OrderTicket.jsx`) | Price read once when the ticket opened | Follows ticks for equity |
| Journal: Today/Week/Month/FY figures, FY chart, month heatmap (`trade/Journal.jsx`) | Read once; the trade list beside them was live | Same topics and minute as the trade list |
| Research: latest report and status (`trade/Research.jsx`) | Read once; followed only a job started in this tab | `research` topic + 1 min. A new report (08:45 / 16:00 runs, another tab) replaces the one on screen only if the newest was on screen. |
| Stock research: price, change, day's range (`trade/StockResearch.jsx`) | Dossier every 30 s | Ticks put in (last, high, low, open, previous close). The circuit band stays the dossier's. |
| Chart page (`chart/ChartPage.jsx`) | Zerodha status read once, so a chart opened before the morning login never got ticks | `market` topic + 1 min. It switches to ticks when the login happens. |
| Chart comparison line (`chart/ProChart.jsx`) | Read once | Re-read each minute on intraday charts, like the main series |
| /vdesk market read panel (`home/useHomeData.js`) | Trade setup read every 3 min on the `expiry` topic | Its own read: `setup` topic + 1 min |
| /vdesk Paper card (`Dashboard.jsx`) | Read once | `paper` topic + 1 min |
| /vdesk Pulse (`Dashboard.jsx`) | Advisor A/B counts missed their topic | `research` added |
| SENSEX beside NIFTY (`stock/SensexNow.jsx`) | Every 10 s, while the NIFTY beside it streamed | Ticks put in. The 10 s read stays the fallback. |
| Positions → Activity on this site (`trade/Account.jsx`) | Read when opened | Once opened, `trading` topic |
| Page AI reviews (`review/PageAi.jsx`) | 2-minute poll | `review` topic added |
| TradeAI chat list and ready-made prompts (`tradeai/TradeAI.jsx`) | Read once | `tradeai` topic for the list. `trading` topic (5 s apart) for prompts built from your positions. |
| Robot → flight recorder (`analysis/Robot.jsx`) | Read once | Today's day: 15 s + `robot` topic. Earlier days: read once. |
| Trade Analysis page bar and "A period" (`analysis/TradeAnalysis.jsx`) | Read once | `analysis` topic: the server's hourly replays show up |
| Outcomes, "Don't repeat" (`analysis/Snapshots.jsx`) | Read once | `analysis` topic. Not while your own save is on its way; what you type is never touched. |
| Desk odds chip (`analyzer/StockView.jsx`) | Read once per stock | `research` topic |
| Indices: a tab seen earlier (`indices/Indices.jsx`) | Showed its old view when you came back | Read again on return |
| Site health → Maintenance memory gauge (`MaintenanceCard.jsx`) | Read once | Every 30 s while in view |

### 3.2 Looked at and left as they are

| Where | Why left |
|---|---|
| /vdesk Pulse "Total P&L" | Shown only when the home account panel (already live) is switched off. The live book is fed by the trading terminal, which /vdesk home does not mount. It stays a 30 s read on the `trading` topic. |
| Advisor board loop | Not stale: re-read every 60 s (3 s while building). It also polls in a hidden tab. That is wasted work, not stale data. |
| Short "while a job runs" timers (Day picks, Ten at 8 AM, Retrospective, Exit insights, reviews: 2–8 s) | Live already. They run only during a job; same note on hidden tabs. |
| Readings learned once a night (behaviour, Learned panel, Level Book, bench) | Change once a day; read on opening |
| India VIX on the Day board and TradeAI's market line | 30 s / 5 s polls. VIX is not in the tick list the pages ask for. |
| AI answers on a press (AI panel, Copilot, coaches, Debrief AI, Knowledge base…) | Written when asked, by the credit rule; nothing to keep live |

---

## 4. Quality sweep

- Every private page and every terminal workspace was opened in the simulator preview at 375×812 (Android phone), 390, 768×1024
  (tablet), 1024 and 1440 px: 17 workspaces, TradeAI, Chart, Social, My profile, AI model, Admin users, Email, Google, Analytics
  and the home page. Result: no error screen, no stuck loading line, nothing wider than the screen, no console errors. The one
  thing flagged was the Social news ticker. It is a moving marquee by design: it pauses on hover, and stops in reduced-motion.
- Text cut off or ending in "…": none found by the automated check on the home page and the swept pages. Text hidden on purpose
  for screen readers was excluded.
- Tests, run after every change in this report: client **729/729** (132 suites, 15 new), server **1538/1538** (the new
  `static-gzip.test.js` included), plus the new topic checks in `live.test.js`. `node scripts/page-styles.js --check`: up to date.
- §3's changes were checked in the simulator preview. Each topic was announced on the live channel, and the page was watched for
  its re-read:
  - Journal → periods
  - Research → report
  - Trade Analysis, Outcomes, "Don't repeat", "A period" → their reads
  - Desk → odds
  - TradeAI → chats, prompts
  - Chart → status
  - /vdesk → paper, setup, review

  Each re-read happened, with no error screen. Stock research's price moved with every tick (112.90 → 113.25 in 9 s) while the
  dossier was read twice.

## 5. What is not verified yet, and what to check after deploying

- Nothing was tried on a real phone or on the VPS; all figures come from the simulator preview.
- After `stock-deploy`, it should report applying nginx "speed v1". Then any `/static/js/*.js` must answer with
  `content-encoding: gzip` (for example `curl -sI -H 'Accept-Encoding: gzip' https://vinaytiwari.org/static/js/main.<hash>.js`).
- Then open `/vdesk` on a phone on mobile data. The DrishtiAI loading screen should show at once, and the home page should follow.
- Live behaviour with real Zerodha ticks and the real 08:45 / 16:00 research runs can only be seen on the VPS on a trading day.
- Accuracy: no change in this report makes a forecast more or less accurate. Measured accuracy stays where it is shown (the bench,
  the ledgers), with real figures only on the VPS.

## 6. The first deploy stopped: "the rules this script prints look wrong" (fixed the same evening)

**What happened.** The first `stock-deploy` with speed v1 (commit fcd9433) said "nginx's rules predate the shield", then
stopped with "the rules this script prints look wrong, so nothing was changed". nginx kept its old rules and the site ran as before.

**Cause.**
- The script's checks looked for the text `# shield v1` and `# speed v1`. The rules it prints say `# ---- shield v1 (…)` and
  `# ---- speed v1 (…)`, which never contain those strings.
- So `nginx_unshielded()` was always true. That is why every deploy since 5 Dec said "predate the shield" and re-applied the
  rules (harmless until now).
- `--nginx-apply`'s own sanity check had just been given the speed mark, so it now refused the script's own rules.

**Fix.**
- One pattern per mark, `SHIELD_MARK` / `SPEED_MARK` (`^#( -+)? shield v1`), accepts both spellings.
- All three checks use it: the two "is this file old?" checks and the apply's sanity check.
- `server/test/shield.test.js` now checks that the marks find the lines the rules really print. It fails on the old script.

**Checked.** `--nginx-apply` was run in a pretend nginx folder (stand-in `sudo`, `nginx` and `systemctl`), starting from a rules
file with the shield and no speed:
- The rules file gained the speed block, and `conf.d/vinaytiwari-speed.conf` was written.
- The include line was found, and the run ended "nginx took the new files".
- The real `nginx -t` runs only on the VPS. If it refuses, the script puts every file back.
