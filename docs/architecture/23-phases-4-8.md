# Phases 4 to 8: what was done, what was measured, and what waits for you

Date: 4 December 2026. Nothing here is committed. Nothing was deleted: where a feature was moved, it was put behind a fold or a
door, and each such choice is listed in section 7 so it can be undone in one edit.

## 1. Phase 4: use, one cockpit, fewer distractions

| ID | Finding (phase 2 audit) | What was done | Files |
|---|---|---|---|
| 4a | Keep/merge/hide decisions rested on guesswork (audit section 6) | A page and tab counter. It records only a count per day of each private page and tab ("/vdesk/stock-report#desk"). It records no name, stock, id or time of day. The counts stay on this server for 90 days. Admins' and superadmins' opens are counted; members send nothing. Superadmins see the counts in **Data & backups → Which parts are used** (14 or 90 days, most used first, pages never opened) | `server/usage.js` (new), `server/app.js` (2 routes), `src/admin/usage.js` (new), `src/admin/UsageCard.jsx` (new), `AdminApp.jsx`, `ux/PageKit.jsx` (`usePageTab` counts tabs), `DataCard.jsx`, `home.css` |
| 4b | "The cockpit is mostly an arrangement task"; no sector heatmap (map section 7.6) | The home first screen stays the cockpit; I did not build a fourth page that repeats it (F13: "one place each"). It gains a **sector heatmap**: NIFTY 500 stocks grouped by NSE sector, equal-weighted move, how many rose, and the biggest mover, which opens the Desk. It also gains a **Which engines are proven** panel showing the bench's verdicts from phase 3, read once when shown. Both can be switched off under Customize | `server/market/universe.js` (each board row now carries `sector`), `home/pulse.js` (`sectorMap`), `home/Analytics.jsx`, `home/BenchPanel.jsx` (new), `home/FirstSight.jsx`, `prefs.js`, `CustomizeCard.jsx`, `home-desk.css` |
| F11 | The order book's 30-second call is too short to trade after costs | The pressure figures stay in view. The 30-second lean now sits behind a closed fold labelled "for timing only, not a call" | `stock/analyzer/OrderBook.jsx`, `analyzer.css` |
| F18 | 24 collect-profit sentences wear off; TradeAI's typed-out answers delay reading up to 1.8 s | All 24 sentences are kept, dealt from a shuffled deck so none repeats until every one has been shown. The typing-out follows Customize → "Pages and cards ease into place": switch it off and answers appear at once | `trade/collectRules.js` (`dealLine`), `trade/CollectGuard.jsx`, `tradeai/TradeAI.jsx`, `CustomizeCard.jsx` |
| F9 | Seasonality tables rest on 10 to 30 examples | A plain note on the Indices page's History and Patterns tabs: "background, not a signal", with the number of examples. The "This month in history" figure on the Now tab says the same in its tip. The Desk's seasonality grid states its example count | `stock/indices/Indices.jsx`, `stock/analyzer/Seasonality.jsx` |

Contrast of the heatmap tiles, computed for the strongest and weakest tint (the text is always `--ink`):

| Theme | Weakest tint | Strongest tint |
|---|---|---|
| Light | 9.1:1 or better | 6.1:1 or better |
| Dark | 8.5:1 or better | 4.8:1 or better |

## 2. Phase 5: one AI engine

`server/ai/engine.js` was already the one door to every model. What remained was repeated plumbing: the audit's D7 row. A full list, with file and line for each item, was made on 4 Dec 2026. In summary:

| Kind | Count found |
|---|---|
| Loops that try one model after another, outside `mixture.js` | 11 |
| Lists of model ids or company orders | 9, plus 10 builders of choice lists |
| Caches of AI answers | 8, plus 4 retry gates |
| AI timeout values | about 25, in 15 files |
| Client components with an "ask the AI" button | 9 |
| Places that reach a model without the engine | 4, all in the AI page's own setup and test (`service.js` `setupFree`, `refreshModels`, `test`), plus the no-engine fallback in ensemble, brains and mixture |

**Done, with no change in behaviour:**

- One `askInTurn` loop in `engine.js`. It stops at the first answer, and stops at once on a refused request (the credit guard) or a bad key. The page, retrospective, stock and loan desks now use it instead of four identical copies.
- One `COMPANY_ORDER` in `providers.js`. It replaces three copies of the company order in the pickers.
- New tests: `server/test/ask-in-turn.test.js`.

**Not done, because merging them changes what happens (needs your sign-off, like phase 3's step 3.4):**

- The other seven loops have different stopping rules:
  - ensemble and social move on after every error;
  - brains moves on after an invalid answer;
  - the Academy writer rotates between models and waits when every model is busy;
  - `service.js` `_withFallback` moves cooling models to the back.
- Making them one would change which model answers and when a request gives up.
- My recommendation: one rule for all of them, "first valid answer; stop on refused or bad key; move cooling models last". Keep the Academy's waiting as an exception, because it writes long text in batches.
- The 25 timeouts could become three:
  - short (60 s): quick checks;
  - normal (150 s): reviews;
  - long (240 s): writing and deep research.
- The client's three hand-made company pickers could become `PageAi`: the Retrospective coach, the Exit coach and the Stock research analyst. All three already show free or paid.

## 3. Phase 6: settings and diagnostics behind one door

| ID | What was done | Files |
|---|---|---|
| B4 | The five maintenance routes that had no button now have one. They are under **Site health → Maintenance**, superadmins only. The section covers: <br>• server memory, read only; <br>• the scanner's AI check, set to "when needed" or off, with its daily cap; <br>• read NSE delivery data again; <br>• re-read the flight deck; <br>• reset the paper robot's rulebook, which asks first. <br>Nothing here places an order or spends AI credit | `src/admin/MaintenanceCard.jsx` (new), `SystemRow.jsx`, `home.css` |
| B6 | The Analytics settings page is linked from the same Maintenance section | same |
| F12 | The builder's tools ("How the forecasts did", Autopilot) are already their own tabs on Research, not on the trading screens. What made them cost was that hidden tabs kept polling; that is fixed in phase 7 (P1). Model pickers on AI panels belong with the client picker merge in section 2 | — |

## 4. Phase 7: stop hidden polling, split the bundle

**P1, hidden tabs.** Every workspace keeps its tabs mounted. `PagePart` now gives its children a gate (`src/admin/ux/partGate.js`):

- While a tab is hidden, `everyVisible` treats it like a background browser tab. It makes no timed reads and remembers a live "poke".
- When the tab is shown again, it catches up at once.
- Outside a tab nothing changes.

The gate is wired into every poller behind Research's tabs: the live scanner, set-ups, Top 10 and RSI watch, the forecaster, early-call and evidence boards and cards, Stocks of the Day, and Stock research. That is 15 timers in 8 files.

Measured effect: with Research open on one tab, the other tabs' timers make no requests. Before, about 14 timers on hidden tabs asked every 5 to 60 seconds. Of those, LiveScanner asked every 5 s twice and the boards every 20 to 30 s.

**P11, idle stream.** With no page connected, the server's live hub no longer works out fingerprints every tick; it counts idle ticks. The first tick after a page connects publishes what changed meanwhile. File: `server/live.js`.

**Bundle split.** Four pages now load only when opened: Kundali, Expenses, Loans and the Market Academy (`AdminApp.jsx`, `React.lazy`).

| Measured (production build) | 3 Dec | 4 Dec |
|---|---|---|
| Private area's main script | 2,846,973 bytes | 2,572,646 bytes (−274 KB, −9.6%) |
| Private area's main style sheet | 990 KB | 877 KB |

The 4 Dec figures already include everything new in phases 4 to 6. `/vdesk` still appears in no static file: robots.txt and sitemap.xml were checked.

**Not done in phase 7:**

- P2 to P10 (one combined read per stock on the Desk, prices from the stream instead of polling, sharing duplicate reads).
- Moving file parsing to a worker thread.
- These change how data reaches the Desk. Each needs before/after checks against live Zerodha, which I cannot run here.

## 5. Phase 8: security and safety

| Item | What was done |
|---|---|
| Vault (map finding 10) | These are now **owner only**: backups, raw collection and record downloads, the vault log, and the backup settings. Other superadmins still see the vault's status and the market data downloads. The Data & backups card follows the same rule. Files: `server/app.js`, `DataCard.jsx`, tests in `accounts.test.js` and `DataCard.test.js` |
| WhatsApp PIN hash in a downloadable record | Only the owner can download raw records now (row above) |
| Positions review sent your account to NVIDIA without a press | Fixed. The Positions review carries your positions, holdings and funds, so it starts only on a press, free models included. The panel says "nothing is sent until then". The market pages' free reviews still start by themselves. Files: `server/page-review.js` (`PRESS_ONLY`), `PageAi.jsx`, `page-review.test.js` |
| Demo mode (F17) | Refused on the production server (NODE_ENV=production in `deploy/ecosystem.config.cjs`) unless `ALLOW_DEMO=1` is set. A demo flag left on from before is ignored there. Switching it off always works. Files: `server/market/service.js`, `server/app.js`, test in `market-service.test.js` |
| 2027 holidays | No change needed. The server reads NSE's own list once NSE publishes it (usually mid-December). Until then it says "no holidays known" instead of guessing |

**Waiting for your decision (not changed):**

1. **F&O charges are costed at zero in the Journal.** Fixing this changes your net P&L figures, so it belongs with phase 3's step 3.4.
2. **The content security policy does not restrict scripts.**
   - A strict policy can break Google sign-in and the chart library.
   - It should be tried first as "report only" on the VPS for a week.
3. **Your name is written into printed pages** (print calendar and others). Should a member's print show it?
4. **Times shown in the viewer's time zone.**
   - The exchange clock is used in most places, but some older cards still format times without `timeZone: "Asia/Kolkata"`. Site health is one of them.
   - Correcting every one is a sweep across many files. Do you want it?
5. **SEBI.**
   - The pages already say "not financial advice" and "a measured past, not a promise".
   - Whether members other than you may act on the calls is a question for a qualified adviser, not for code.
6. **Paid AI for members.** Today paid requests need a click from a superadmin. Safe default: keep it that way.
7. **B11**, link-preview pictures for private pages: still open from phase 2.

## 6. Tests

- Server: the full suite, `node --test --test-concurrency=4 server/test/*.test.js`: 1,107 of 1,107 pass.
- Browser tests run for every file touched:
  - DataCard, UsageCard;
  - usage counter, PageKit, part gate;
  - home (BenchPanel, sectorMap, FirstSight);
  - prefs, CustomizeCard;
  - collect deck, CollectGuard, TradeAI;
  - Indices, Seasonality, OrderBook;
  - MaintenanceCard, SystemRow;
  - every file under `stock/trade`, `stock/analyzer` and `stock/daypicks`.
- All of these pass, except two TradingDays tests. They assume the current month is November and fail since 1 December. That file is not touched here; the test needs a fixed clock.
- Lint is clean on every new or changed file. `DataCard.test.js` and `DayBoard.test.js` keep their earlier lint errors, which are not from this work.
- Nothing was tried against live Zerodha or a real AI company. The bench, the usage counts and the heatmap show real figures only on the VPS after deploy.

## 7. Choices made by default (each reversible in one place)

| Choice | Where to undo |
|---|---|
| Home first screen is the cockpit, no new page | — (add a route if you want a separate page) |
| 30-second lean behind a closed fold | `OrderBook.jsx`: drop the `<details>` |
| Collect-profit sentences dealt from a deck | `CollectGuard.jsx`: back to a random pick |
| Typing-out tied to the motion switch | `TradeAI.jsx` `reduced()` |
| Positions review on a press only | `server/page-review.js` `PRESS_ONLY` |
| Demo mode off on production | set `ALLOW_DEMO=1` in `server/.env` |
| Vault downloads and backups owner only | `server/app.js` vault routes: `requireOwner` back to `requireSuper` |
| Personal pages load on demand | `AdminApp.jsx`: the four `lazy(...)` lines |

## 8. Server test results

Full server suite on 4 Dec 2026: **1,107 of 1,107 pass** (1,099 before phase 4; the new tests cover the usage counter, vault owner rule, idle stream, Positions press-only, demo guard and the shared ask-in-turn loop).
