# Prediction layer: what was found, what was added, and how it is judged

Date: 4 December 2026. Nothing here is committed.

**Hard rule followed.** No existing prediction, indicator or signal was removed, overwritten or weakened. Every improvement is a new, versioned layer that runs beside the old engines:

| Layer | Version |
|---|---|
| Trader's edge | `edge-v1` |
| Regime ensemble | `stack` |
| Next day, week and month | `daily-v1` |
| Call card | `callcard-v1` |

The bench scores the old and new engines on the same rules. A new layer is given weight only where it beats the best old engine on sessions it was never tuned on.

**About the numbers.** Every accuracy figure that means anything comes from the year of NIFTY 100 5-minute bars stored on the VPS. They appear in `/api/admin/bench` after you commit, run `stock-deploy`, and the bench runs once outside market hours. This machine only has made-up prices, which check the arithmetic and nothing else. So the "after" columns below are filled in by the VPS, not by me. No accuracy figure in this report is a market result.

## Phase 1: the baseline

**What exists (all kept, all still running).**

Trade-call engines, scored by the bench since phase 3:
- Stocks of the Day (`daypicks`);
- the live scanner's 13 set-ups (`setup:orb`, `vwap-pullback`, `vwap-reclaim`, `pd-break`, `gap-go`, `gap-fade`, `squeeze-break`, `trend-pullback`, `vwap-fade`, `orb5`, `noise-break`, `cpr-break`), plus all of them together (`setups`);
- a plain yardstick (`naive`).

Forecasting engines, scored by the forecast bench from their own kept live calls:
- the 15-minute forecaster (5 and 15 minutes ahead);
- the consensus card;
- the evidence desk (every call, and only gated calls);
- the morning call (pre-open, auction, opening);
- the forecasts beside Stocks of the Day;
- the opening-price forecast.

**Signals already present before this work.**
- Opening range, VWAP, CPR.
- Regime and trend structure.
- Order book, order-flow imbalance and futures OI.
- Option chain readings.
- Sector and market tide.
- GIFT Nifty, USD/INR and crude.
- India VIX.
- Event calendar, including expiries and rollover.
- NSE delivery data.
- Session times, including the closing auction.

**Gaps found.**

| Gap | Status |
|---|---|
| Volume profile (point of control, value area) | none before; added in phase 2 |
| Supply and demand zones | none before; added in phase 2 |
| Multi-timeframe confluence (daily trend + intraday trend + swing structure agreeing) as an explicit rule | added in phase 2 |
| A forecast for the next session, week or month with honest ranges | added in phase 3 |
| One output with direction, ranges, probability, entry, stop, targets, invalidation and reasons | added in phase 4 |
| Size of the miss (MAE, RMSE) in the forecast bench | added in phase 5 |
| Implied-volatility percentile, PCR and max pain as tested inputs | not added: see "Not done" |

**Baseline accuracy.** These are the bench's verdicts for the old engines on the VPS. I cannot read the VPS. The figures to compare against are the `rows` for the old ids in `/api/admin/bench`, read on its latest part (the 30% of sessions nothing was tuned on).

## Phase 2: the trader's edge, `server/market/traderedge.js` (new, `edge-v1`)

**Per-bar readings.** Each one uses only bars up to that point; a test proves there is no look-ahead.

| Reading | How it is measured |
|---|---|
| ATR | Wilder, 14 bars |
| Session VWAP | from 9:15 each session |
| Fast and slow EMA | 20 and 60 bars |
| Opening range | to 9:30 |
| Regime | efficiency ratio over 24 bars: trend at 0.35 or above, range at 0.2 or below, otherwise mixed |
| Volatility | high or normal or low: yesterday's range against the 20-session median |
| Daily trend | close against its 20-day average and that average's slope |
| Swing structure | higher highs and lows, or lower ones; pivots confirmed three bars later |
| Yesterday's volume profile | point of control, and the value area holding 70% of the volume |
| Supply and demand zones | the base bar before an impulse of more than 2 ATR with a body over 60% of its range. Up to six are kept; a zone is removed when a close goes through it |

**Three set-ups, each only in the regime it suits.** Entries stop at 14:45.

| Id | Set-up |
|---|---|
| `orb-confluence` | Opening-range break, only when the daily trend, intraday trend and structure all agree |
| `value-revert` | Back inside yesterday's value area, in a ranging market, aiming at the point of control |
| `zone-trend` | Pull-back to a demand or supply zone in the direction of a trending market |

Each signal carries:
- its stop and reward-to-risk;
- a regime tag such as `trend·hi`;
- its reasons in words.

**Measured.** About 56 ms for 18,750 bars, which is a year of one stock.

**On the bench.** The layer is scored as `edge:all` and as one row per set-up, under the same fill, cost and exit rules and beside the coin-flip control as every old engine.

## Phase 3: the ensemble and the horizons

### Regime ensemble, `stack`

Added to `server/market/bench.js` and run as a third pass in `server/bench.js`.

1. Pass 2 adds up every single engine's trades by **engine × regime × month**, pooled over every stock. This covers the 13 old set-ups, Stocks of the Day, and the 3 edge set-ups.
2. `stackWeights` decides whether an engine is followed in a regime during a month. It uses **only earlier months**: walk-forward, never the month being traded.
3. The rule: at least 40 earlier trades, with an average of at least +0.05 R after costs.
4. The ensemble takes a call only where that holds. So it gives weight to whichever engine has done better in that kind of market, and drops none of them.

The gate, in `report()`:

```js
const versus = ["edge:all", "stack"].map((id) => {
  const beats = best && mine.n && mine.avgR > best.latest.avgR && r.verdict === "passes the bench";
  return { id, latestAvgR, baseline: { id: best.id, latestAvgR }, beats, ship: beats ? "leads where it passes" : "kept running, given no weight" };
});
```

`best` is the best old engine (Stocks of the Day, the set-ups, one set-up, or the yardstick) on the latest part.

### Next session, week, month: `server/market/dailyfc.js` (new, `daily-v1`)

**How it works.**
- **Daily bars** are built from the stored 5-minute bars.
- **Volatility** is an exponentially weighted variance, λ 0.94.
- **Drift** is momentum carrying on, but shrunk. `k` is fitted on the earlier 70% of sessions only, pooled over stocks, and clipped to between 0 and 1. With k = 0 the model is exactly the random walk, so it can only add drift where the past showed drift paid. In a ranging market the drift is halved.
- **Bands** at 68% and 90% are the earlier part's own standardized errors, so fat tails are kept. They are not normal-curve bands.

**How it is judged.**
- It is scored on the latest 30% against a **random walk**: no drift, the last 20 sessions' volatility, normal bands.
- Figures reported:
  - hit rate, with a t-statistic that counts one window every h sessions, because windows overlap;
  - MAE and RMSE, and RMSE skill against the walk;
  - how often the 68% and 90% bands held;
  - Brier score and Brier skill;
  - calibration bins.
- Verdicts:
  - "beats the random walk" needs a smaller miss **and** a direction hit rate above 50% with t ≥ 2;
  - otherwise "not proven", or "worse than the random walk".
- The model kept for today's forecasts is refitted on every session and stored compactly in the bench record: `k`, plus 201 quantiles per horizon.

**Intraday.** The existing 5- and 15-minute forecasters, consensus, evidence desk and early calls are unchanged. The call card's "rest of today" uses the edge layer.

## Phase 4: the call card

**Pure composer: `server/market/callcard.js` (new).** Every horizon returns the same fields:
- `direction`;
- `probability`;
- `range68` and `range90`;
- `entry` zone;
- `stop` and `invalidation`;
- `targets` with reward-to-risk;
- `reasons`;
- `proven` and `verdict`, from the bench;
- `layer`.

The horizons:

| Horizon | Built from |
|---|---|
| Rest of today | The latest edge set-up of the session. Entry is the next bar's open, and the zone reaches back at most a quarter ATR, never more than half-way to the stop. The stop is the set-up's stop. Targets are 1R and the set-up's R. With no set-up there is no entry or stop, and the card says the layer is waiting rather than guessing |
| Next session, week, month | daily-v1. A lean needs a 55% chance either way. The entry zone runs from the price half-way to the 68% edge. The stop, and the invalidation, is the 90% edge on the wrong side. Targets are the 68% and 90% edges on the right side |

**Probability is shown only when it is measured.**
- For today: the bench's held-out hit rate of that set-up, and only if the set-up passed the bench.
- For the daily horizons: the model's own chance, labelled as unproven until the layer beats the random walk.

**Service: `server/callcard.js` (new).**
- **Bars:** stored history, plus the market's recent 5-minute candles. This is the same request the Desk already makes; there is no new kind of Zerodha call.
- **Cache:** one minute.
- **Route:** `GET /api/admin/market/callcard/:symbol`, admins only, rate-limited. A bad symbol gets 400.

**Screen: Research → Stock research.**
- A full-width **"Call card"** box comes first in the grid. The component is `src/admin/stock/trade/CallCard.jsx`.
- It has one box per horizon, using the page's existing long/short box styles: no new colours.
- It reads every 2 minutes. A hidden tab stops reading, through the part gate.
- Long text wraps, and there is no "…".

## Phase 5: validation and live tracking

**Rules the bench applies to the new layers.**
- **Walk-forward:** the ensemble's weights use only earlier months, and daily-v1's parameters use only the earlier 70%.
- **Out-of-sample:** every verdict is read on the latest 30%.
- **No look-ahead:** tests check that signals and forecasts are identical when later bars are cut off.
- **Costs:** Zerodha-style charges and slippage, the same `costOf` as every engine.
- **Survivorship:** the universe is today's NIFTY 100. Stocks that left the index are missing, and this is said in the record. It flatters every engine equally, the old ones included.

**Figures.**
- Trades: hit rate, average R, profit factor, maximum drawdown in R, the t-statistic per session, and the coin-flip control.
- Forecasts: hit rate, Brier, calibration, band coverage, and now MAE, RMSE and RMSE skill against "no move". This was added to the forecast bench for every engine that gives a size: the 15-minute forecaster and the opening-price forecast.

**Live tracking.**
- The **first** call card of each session is kept, per stock and per horizon (next session, week, month), in the new collection `callcard_calls`. Looking again cannot improve the record.
- A new supervisor duty, **"Call card: score the kept calls"**:
  - runs in quiet hours, at most every 6 hours;
  - scores each kept call on the close h sessions later;
  - records whether the 68% and 90% bands held, and whether the stop or the first target was touched on the way.
- The forecast bench reads these as `callcard:day`, `callcard:week` and `callcard:month`, which puts live accuracy beside the backtest. The card itself shows the live record so far.
- The collection is listed in `docs.js` COLLECTIONS, the vault catalogue and the live channel (topic `callcard`).

## Before and after

| Measure | Before (old engines) | After (new layers) | Where to read it |
|---|---|---|---|
| Hit rate, average R, profit factor, max drawdown, coin control | `rows` for `daypicks`, `setups`, `setup:*`, `naive` | `rows` for `edge:all`, `edge:*`, `stack` | `/api/admin/bench`, latest part |
| Does the new layer lead? | — | `versus[]`: `beats`, `ship` | same |
| Next session, week, month: hit, MAE, RMSE, RMSE skill, band 68/90, Brier, calibration | random walk (`walk`) | daily-v1 (`model`), verdict | `bench.daily.rows` |
| Size of the miss for intraday forecasts | not measured | `maePct`, `rmsePct`, `rmseSkill` per engine | `bench.forecasts.rows` |
| Live record of the call card | — | `callcard:*` rows | `bench.forecasts.rows`, and on the card |

**Measured here, mechanics only.**

| Check | Result |
|---|---|
| Bench run time, synthetic year | about 2 s per stock-year on this machine, all four passes. Roughly 3 to 4 minutes for the NIFTY 100 on the VPS in quiet hours, yielding between stocks |
| Made-up random walks | every new layer comes out "not proven", and `versus` gives it no weight. That is the right answer: there is nothing to find there |
| Made-up prices with real persistence built in | daily-v1 finds it (k > 0.2, positive RMSE skill). So the model can detect drift when drift exists |
| Bands on a random walk | the 68% band holds 60–76% and the 90% band holds 84–95% |

## Code changes

Full diff: `git diff`, plus the new files. Of the 14 lines git counts as removed, every one was extended with new fields, not deleted:
- a `tag` on trades;
- `versus` in the report;
- `predPct` in two readers;
- five new counters in `emptyDay`;
- the export lists;
- the COLLECTIONS list;
- two test expectations.

| File | Change |
|---|---|
| `server/market/traderedge.js` | new, 343 lines: edge-v1 readings, set-ups, snapshot |
| `server/market/dailyfc.js` | new, 284 lines: daily-v1 and its random-walk bench |
| `server/market/callcard.js` | new, 137 lines: the composer |
| `server/callcard.js` | new, 227 lines: card, keep, score, live record |
| `server/market/bench.js` | +113: edge engines, ensemble, `versus` gate, VERSION 2 so the VPS measures again |
| `server/bench.js` | +25: tally pass, ensemble pass, daily bench |
| `server/market/forecastbench.js` | +40: MAE, RMSE and skill; `fromCallcard`; 3 engine rows |
| `server/app.js` | +28: route and supervisor duty |
| `server/docs.js`, `vault.js`, `live.js` | the new collection registered |
| `src/admin/stock/trade/CallCard.jsx` | new, 114 lines, mounted first in Stock research's grid |
| `src/admin/stock/trade/stock-research.css` | +30: call card layout only, existing colour tokens |

## Tests

| What | Result |
|---|---|
| New: `traderedge.test.js` | 5 |
| New: `dailyfc.test.js` | 5 |
| New: `callcard.test.js` | 6 |
| New: `CallCard.test.js` (browser) | 1 |
| New: route test in `ai.test.js` | 1 |
| Server suite | **1,126 of 1,126 pass** |
| Browser: everything under `stock/trade`, plus BenchPanel | 75 of 75 pass |
| Lint | clean on every new or changed file |

Not seen in a browser: the dev server was not running, and the card needs real bars.

## Not done, and why

- **Implied-volatility percentile, PCR, max pain and option writing zones as tested inputs.** The option-chain readings are live only. No history of them is stored, so they cannot be backtested honestly. If you want them, the first step is to start recording the chain each minute beside the market recorder. After a few months they can join the bench.
- **Global, macro and event cues inside edge-v1.** The existing engines already use them live. Adding them to the bench needs their stored history aligned per bar: the same recording step.
- **Real accuracy figures.** These come only after deploy. Once a few nights of `/api/admin/bench` exist, send me the JSON. Phase 3's step 3.3, the decision table of which call leads, then covers the new rows too.
- **Survivorship.** This needs past index membership lists, which are not stored.

## Round 2 (4 December 2026, the owner: "Yes, do 1 and 3"): stricter verdicts and speed

### Group 1: making the verdicts trustworthy

| Change | What it does | Files |
|---|---|---|
| Many engines tried at once | Every bench row gains `strict`: its p-value, the size of the family tested, and whether it still passes under Holm's step-down rule (one-sided 2.5%). The plain verdict is kept exactly as it was. The home panel adds "· may be luck" where a row passes on its own but not once the 20-odd engines tried are counted. | `market/bench.js` (`pOfT`, `holm`), `home/BenchPanel.jsx` |
| Daily t-statistic | It now counts each **date** once, using that date's hit rate over every stock. The first version counted each stock separately, which overstated certainty because stocks move together. With one stored year this honestly means: the week horizon has about 15 separate dates in the latest part and the month about 4. **Neither can be proven until more history exists.** The three horizons are also judged as a Holm family. | `market/dailyfc.js` |
| Ship gate | A new layer leads only if all of these hold on the latest part: <br>• higher average R; <br>• passes the bench; <br>• passes the stricter reading; <br>• maximum drawdown no deeper than the best old engine's; <br>• profit factor no lower. <br>Each check is named in `versus[].checks`. | `market/bench.js` |
| Call card stop and reward-to-risk | The daily horizons' stop is now the recent swing low (high for a fall) just beyond it, when that lies between the 90% edge and the entry zone; otherwise it stays the 90% edge. When no target pays at least 1.5 times the risk, the card says **"watch only"**. "Proven" now also needs the stricter reading. | `market/callcard.js`, `callcard.js`, `CallCard.jsx` |

### Group 3: speed

| Change | Measured |
|---|---|
| Every engine's signals are worked out once per stock and shared by the bench's three passes. Before, the set-up detector alone took about 270 ms per stock-year and ran three times. Only the fields the simulator reads are kept between passes. A test proves the figures are identical. | Same synthetic timing script: about **2.0 s → 0.45 s per stock-year**, so the NIFTY 100 takes roughly 45 s instead of 3 to 4 minutes |
| Daily forecasts keep a sorted window for the volatility median instead of re-sorting it every session | small, same results |
| The call card keeps its saved call ids in memory, and the scoring duty's due list is worked out again only when something changed | a card view no longer scans the whole collection |

Tests: server **1,132 of 1,132**, browser 75 of 75 plus BenchPanel 2 of 2, lint clean. New file `server/test/bench-strict.test.js` (6 tests).

## Round 3 (4 December 2026, the owner: "enhance overall accuracy … best in industry")

No honest system can promise to be the best. What this round does is add the strongest ideas that can be measured with the stored data, each as a new layer, and let the bench decide. Nothing old was changed.

| Layer | What it reads | How it gets weight |
|---|---|---|
| **daily-v2** (`server/market/dailyfc2.js`, new) | Six readings, each divided by the stock's own volatility: <br>• 20-session momentum; <br>• the last 5 sessions (short-term reversal); <br>• strength against the market (the average of every stock); <br>• the opening gap; <br>• volume against its 20-session average; <br>• the market's own last 5 sessions. <br>A ridge regression is fitted on the earlier part, pooled over stocks. How hard it shrinks is chosen on a held-out slice of that earlier part, and "no effect" is always one of the choices. Bands come from its own past errors. | Scored on the latest part against the random walk **and against v1 on the very same forecasts**. It leads a horizon only if it beats the random walk (plain and strict), misses by less than v1, and is no worse on direction (`rows[].leads`). The call card then uses it for that horizon and names the readings that moved the forecast most. Otherwise v1 keeps the card. |
| **ensemble v2** (`stack2` in `market/bench.js`) | Every call gets its engine's average R in that regime over the earlier months, shrunk towards zero by 40 trades. The positive scores of other engines calling the same side on the same stock within the last 30 minutes are added. The call is taken when the total reaches +0.08R. | Same bench rules, coin control and stricter reading. It is in the `versus` gate with the drawdown and profit-factor checks. |

Checked on made-up prices (mechanics only):
- On pure noise, neither layer leads.
- With a planted 5-session reversal, daily-v2 finds a negative reversal weight and misses by less than v1.
- Ridge recovers a planted weight.
- The readings use nothing after their session.
- Ensemble v2's weights use only earlier months and shrink small samples.

The bench runner records `daily2` beside `daily`. The full synthetic timing script gives about 0.49 s per stock-year, all layers included.

Tests: server **1,138 of 1,138**. New: `dailyfc2.test.js` (4); 1 more in `bench-strict.test.js`; 1 more in `callcard.test.js`. Lint clean.

**What would move accuracy most from here.** These need data that is not stored yet:
1. Record the option chain each minute: OI, PCR, implied volatility and its percentile, max pain, writing zones. NSE derivatives positioning is the biggest known edge not yet testable here.
2. Store GIFT Nifty, USD/INR, crude and the US close per session, so overnight cues can join daily-v2.
3. Store NSE delivery percentage per session as a reading.
4. Keep more than one year of history. With one year the week and month horizons cannot reach 30 separate dates in the latest part, so they cannot be proven.

## Round 4 (4 December 2026, the owner: "Yes, record it"): the option recorder

Until now the option chain was read live only. Nothing that is not stored can be backtested, so the options market could never earn weight on the bench. It is now recorded.

| | What |
|---|---|
| **What is read** | **NIFTY and BANK NIFTY:** every minute, the nearest expiry, ATM ± 12 strikes, and the near future. <br>**Every F&O stock in the NIFTY 100 and the watchlist:** every 5 minutes, ATM ± 5 strikes, and its future. <br>Readings run from 9:15 to 15:30 on trading days, with the Zerodha session on. Strikes are re-centred when the price moves 3 strikes away. |
| **What is kept per reading** | Spot; future price and OI; for every strike, the call's and the put's last price, OI and volume. <br>Also the chain's summary, using the same arithmetic as the Desk's option panel (`market/options.js`): PCR, PCR by volume, max pain, ATM IV, skew, the ATM straddle, the put and call walls, and the options bias score. |
| **Where** | One compressed record per session on the cold shelf `option_tape`: in the database, not in memory. It is saved every 5 minutes, with compression off the main thread, and at the close. A restart reads the morning back. About two years are kept (`KEEP_SESSIONS` in `server/optrecorder.js`). Each session's closing summary per underlying goes into `market/option-days.json`. |
| **Load on Zerodha** | Quotes only: a price request, then the contracts in requests of at most 480 instruments. That is about 2 requests a minute, and about 6 on every fifth minute when the stocks are read, queued behind the desk's own requests. No order, no AI. |
| **Size** | Worst case measured with random prices: about **2.4 MB per session** on disk and about **17 MB held in memory** by the close. Real prices compress better. Two years is roughly 0.5–1.2 GB in the database. If that is too much, lower `KEEP_SESSIONS` or `MAX_STOCKS`. |
| **What you can see** | Site health → automatic systems: **"Option recorder"**. <br>Data & backups: **"Recorded option chains"**, a CSV of the chain summaries per session or all sessions compressed. The per-strike prices and OI stay in the database. <br>`GET /api/admin/option-recorder`: status. <br>`GET /api/admin/market/options-history/:symbol`: kept closes and the **IV percentile**, where today's ATM IV ranks among the past year's closes. It appears after 20 recorded sessions. |

**Files.**
- New: `server/optrecorder.js`, `server/market/optiontape.js`, `server/test/optrecorder.test.js` (4 tests).
- Changed: `app.js` (start, routes, downloads, status); `docs.js` (`option_tape` cold shelf, so it is in backups); `vault.js` (downloads list); `index.js` (saved on shutdown, like the market recorder); one HTTP test in `ai.test.js`.

**Tests:** server **1,143 of 1,143**; Data card 4 of 4; lint clean. Tried only against a fake Zerodha.

**What comes next.**
- After about 3 months of sessions, the recorded PCR, OI change, IV percentile, max-pain distance and writing walls can join daily-v2 and the edge layer as tested readings, like everything else on the bench.
- Until then they keep working live exactly as before.
- Caution: near expiry, ATM IV behaves differently, so the IV percentile should be read alongside the days to expiry.

## Round 5 (4 December 2026, the owner: "find out as per known international standards … predict levels more accurately")

### What was found

| Question | Before this round |
|---|---|
| **Which levels?** | The Level Book (`server/robot/levels.js`) knows eleven kinds: yesterday's high, low and close, the floor pivot with R1, S1, R2, S2, the opening range and VWAP. It paper-trades each one's first test as a bounce and as a break. |
| **Is a level better than no level?** | Never asked. A level's trades were compared with their own costs, not with a price where no level is. With many levels on a chart, the price is always near one of them, so "it bounced at a level" proves nothing by itself. |
| **How far can today go?** | Rule of thumb only. The call card's intraday range comes from the 5-minute ATR; nothing forecast the day's high and low as such. |
| **How were forecasts judged?** | The interval score (Gneiting & Raftery 2007) and HAR-RV (Corsi 2009) were already used in the refiner and the volatility model. The quantile (pinball) loss and a test of one forecast against another were not. |

Nothing above was changed or removed. The Level Book, the volatility model, the refiner and every range on the call card run exactly as before.

### What the standards say, and what was added

**1. The level map, `server/market/levelmap.js` (new, `levels-v2`).** It draws every family of level in common international use, 55 kinds in all:

| Family | Kinds | Source |
|---|---|---|
| Yesterday's range | high, low, close | yesterday |
| Floor pivots | P, R1–R3, S1–S3 | yesterday |
| Fibonacci pivots | P ± 38.2% and ± 61.8% of yesterday's range | yesterday |
| Camarilla | H3, H4, L3, L4 | yesterday |
| Woodie | pivot, R1, S1 | yesterday |
| DeMark | R1, S1 | yesterday |
| Central pivot range | the two edges | yesterday |
| Volume profile (Market Profile) | point of control, value-area high and low | yesterday |
| VWAP | yesterday's closing VWAP | yesterday |
| Last week | high, low, weekly pivot, R1, S1 | last week |
| Last month | high, low, monthly pivot | last month |
| Volume profile, 5 sessions | point of control, value-area high and low | several sessions |
| Daily swing points | the three latest confirmed swing highs and lows | several sessions |
| 20-session channel | high, low | several sessions |
| Round numbers | steps of 1, 5, 10, 50, 100 … (the largest not above 7% of the price) | round numbers |
| Average daily range | the open ± half and ± one average range | today |
| Opening range, initial balance | 9:15–9:30 range; first-hour range and its 50% extensions | today |

**2. The test: does a level hold more often than a price with no level?** This is the method of Osler, "Support for Resistance" (Federal Reserve Bank of New York, *Economic Policy Review*, 2000): published levels are compared with artificial ones.

- **First touch only.** From 9:30 (10:15 for the initial balance) to 2:30 PM. The level *holds* when a 5-minute close moves 0.15 of the average daily range back to the side the price came from before one closes that far through; it *breaks* in the opposite case; otherwise the test is undecided after two hours.
- **The control is the level's mirror price:** the same distance from the price when the test starts, on the other side. If levels mean nothing, a level and its mirror are the same thing to the market on any day, so they hold equally often.
- **Supports and resistances are allowed to differ.** A level's mirror is tested from the other side, so the edge is corrected by how all mirror prices held from above and from below.
- **Dates are the observations** (stocks on one day move together), the edge must be positive in both the earlier 70% and the latest 30% of sessions, and it needs 300 decided tests over 40 sessions with t ≥ 2.
- **58 things are tried at once** (55 kinds and 3 confluence rows), so each row also carries the stricter reading (Holm 1979). Only rows that pass the strict reading are shown as proven on the call card.
- **Verdict words:** "holds better than chance", "breaks more than chance", "not proven".

**3. Confluence is measured, not assumed.** Levels within 0.05 of the average daily range form one zone. Zones are counted by **independent sources** (yesterday, last week, last month, several sessions, round numbers, today), not by formulas: six formulas worked from the same yesterday's high, low and close are one source. The bench reports three rows: one source, two sources, three or more.

**4. The day's high and low, `server/market/rangefc.js` (new, `range-v1`).** Seven ways to estimate the session's volatility are scored against each other:

| Candidate | From |
|---|---|
| Average daily range, 20 sessions | the rule of thumb, and the yardstick |
| Parkinson | Parkinson (1980): the high-low range |
| Garman-Klass | Garman & Klass (1980): range plus open-to-close |
| Yang-Zhang | Yang & Zhang (2000): overnight + open-to-close + Rogers-Satchell (1991); built for markets that gap |
| EWMA of realized variance | RiskMetrics (1996), λ 0.94 |
| HAR-RV | Corsi (2009): yesterday's, the week's and the month's realized variance from 5-minute returns (Andersen & Bollerslev 1998), one fit pooled over every stock |
| HAR-RV plus the opening gap | the same, plus the size of today's gap (known at the open) |

- The up-move (open to high) and the down-move (open to low), each divided by the candidate's volatility, are measured on the **earlier 70%** of sessions. Their 50%, 68% and 90% points become three lines above the open and three below.
- On the **latest 30%**, never seen by the fit, each candidate is scored by the **pinball loss** (Koenker & Bassett 1978), the proper score for a quantile, and by how often each line actually held.
- Each candidate is set against the average-range rule with a **Diebold & Mariano (1995)** test, dates as the observations.
- A candidate **leads** only when it beats the rule at t ≥ 2 over at least 30 sessions, still passes with the number of candidates counted (Holm), scores at least 2% better, and its 68% and 90% lines held about that often (within 7 and 5 points). Otherwise the average-range rule's own measured lines are shown.

**5. Shared arithmetic, `server/market/fcstats.js` (new).** The three range estimators, the pinball loss, the interval score, the Wilson range, the per-date t-statistic and a small least-squares solver, each checked against values worked by hand.

### A finding on the way: the first control was wrong

The first version compared each level with random prices at a similar distance from the open. On made-up prices with **no levels at all**, but with volatility that changes from day to day (as real volatility does), that control called about **14% of kinds "proven"**, where about 2% is expected by luck. The cause: on a quiet day the real levels sit closer to the price than random ones, and near prices hold more often for that reason alone.

The mirror price removes this. With it, across 16 made-up worlds (928 tests of a kind): about 4–5% reach t ≥ 2 on either side, which is what chance gives, and **1 of 928 passed the strict reading**. These runs check the test itself. They say nothing about real markets.

### Mechanics checks (made-up prices only; not accuracy)

| Check | Result |
|---|---|
| Noise, steady volatility | No kind passes the strict reading; the average t is near 0. No range estimator leads (the best scored 0.5% better than the rule, under the 2% it needs). |
| Noise, volatility that follows yesterday's | No kind passes the strict reading. HAR-RV scores about 20% better than the average-range rule, and its version with the opening gap about 21% better; that one leads. |
| A planted effect: yesterday's high and low turn the price back 6 times in 10 | Both are found: an edge of about 22 points over their mirrors, t about 14, passing the strict reading. A kind nothing was planted for stays unproven. |
| No look-ahead | A session's levels and volatility do not change when that session's own bars, or any later ones, are altered (tested). |

**Real figures do not exist yet.** They appear after a deploy and one bench run on the VPS (`stock-deploy`; the bench then runs by itself once outside market hours, because a record without `levels` counts as stale).

### What you see

- **Research → Stock research → Call card**, under the horizons: "Levels around the price".
  - **Likely high and low**: three lines each way (half, 68% and 90% of sessions), what they are measured from, the day's high and low so far, and a plain line when the day has already gone past the 68% or 90% line.
  - **Resistance above** and **Support below**: the five nearest zones each, with the price, the distance, the names of the levels in the zone, and a hold rate **only** where the bench proved that kind of level: "held 58% · by chance 47%". Every other zone says "not proven" (or "breaks more than chance").
  - Before the open, both are drawn for the next session, from the last close, and redrawn at the open.
- **Home → Which engines are proven**: two new lists. "Support and resistance, against a price with no level" shows the kinds with a verdict either way and the three confluence rows; "The day's high and low, against the average-range rule" shows every estimator and which one leads.
- The horizons' entries, stops and targets are **unchanged** (tested: with and without the new sections they are identical).

### Before and after

| | Before | After |
|---|---|---|
| Kinds of level | 11 (Level Book) | 11 in the Level Book, unchanged, plus 55 in the level map |
| Compared with no level | no | yes: each kind against its mirror price |
| Confluence | counted by eye | three measured rows, by independent sources |
| Many kinds tried at once | not counted | strict reading (Holm) on all 58 |
| Day's high and low | rule of thumb | three measured lines each way; an estimator replaces the rule only where it wins on held-out sessions |
| Proper scores in use | interval score | interval score, pinball loss, Diebold-Mariano |
| Bench time, same machine and script | about 0.49 s per stock-year | about 0.51 s per stock-year |
| Bench record (10 made-up stocks) | about 44 KB | about 90 KB |

### Code changes

- **New:** `server/market/levelmap.js`, `server/market/rangefc.js`, `server/market/fcstats.js`; tests `server/test/levelmap.test.js` (8), `server/test/rangefc.test.js` (6); `server/test/helpers/synthbars.js` (made-up sessions for those tests).
- **`server/bench.js`:** pass 2 also feeds the level test and the range series (`LM.benchStock`, `RF.seriesOf`); the record gains `levels` and `range`; a record without `levels` is stale, so the first run after a deploy measures them.
- **`server/market/callcard.js`:** the card gains `levels` (`LM.mapNow`) and `range` (`RF.forecastNow`), each computed on its own so that a fault in one never costs the card.
- **`src/admin/stock/trade/CallCard.jsx`, `stock-research.css`:** the three new boxes.
- **`src/admin/home/BenchPanel.jsx`, `home-desk.css`:** the two new lists; verdict words that wrap.
- **Tests changed:** `bench.test.js` (the record carries both sections), `callcard.test.js` (+1), `CallCard.test.js` (+1), `BenchPanel.test.js` (+1).

### Tests and checks

- Server: **1,158 of 1,158**. Lint clean on every changed file.
- Browser tests: call card 2 of 2, bench panel 3 of 3.
- Seen in a browser as a static page built from the real components and the app's real stylesheets, with made-up figures: no overflow and nothing cut off at 390, 768, 1024 and 1440 px; lowest text contrast 4.8:1 (light) and 4.9:1 (dark).
- **Not done:** seen inside the running app, or against live Zerodha.

### Limits, said plainly

- **Holding more than chance is not the same as a profitable trade.** The test has no costs and no stop. The Level Book remains the place where a level's bounce and break are paper-traded after costs. A kind that passes here is a better place to *look*, not a signal.
- **The measured edge can only be too small, never too large.** A mirror price may land near some other real level; if that one matters, it takes part of the credit.
- **One year, today's NIFTY 100.** Stocks that left the index are not in the history. Monthly levels and R3/S3 are reached on few days and may stay "not proven" for lack of tests.
- **The hold rule is one definition** (0.15 of the average range, two hours). A different unit would give different rates; it was fixed before any real data was seen and should not be tuned afterwards.
- **The range lines are not yet kept and scored live.** They are scored on held-out history each night; a live record like the call card's would be the next step.

### What comes next

1. Deploy, let the bench run once, and read **Home → Which engines are proven**. The two new lists hold the first real figures.
2. If some kinds pass the strict reading: use them as the call card's stop and target anchors, as a new versioned option beside today's swing stop, and bench both.
3. Keep each session's range lines and score them live, as the call card's calls are.
4. Give the Level Book's paper trades the mirror test too, so its bounce and break results can be read against no-level prices.
