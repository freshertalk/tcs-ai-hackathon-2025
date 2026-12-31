# Prediction layer: what was found, what was added, and how it is judged

Date: 4 December 2026. Nothing here is committed.

**Hard rule followed.** No existing prediction, indicator or signal was removed, overwritten or weakened. Every improvement is a new, versioned layer that runs beside the old engines:

| Layer | Version |
|---|---|
| Trader's edge | `edge-v1` |
| Regime ensemble | `stack` |
| Next day, week and month | `daily-v1` |
| Call card | `callcard-v1` |

Later rounds added, in the same way: `daily-v2` (round 3), `levels-v2` and `range-v1` (round 5), `trend-v1` (round 6), `inplay-v1` and the list `ten-v1` (round 7).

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

## Round 6 (4 December 2026, the owner: "use world's best proven prediction algorithms … trend predictions in advance … also suggest what else we need")

### A plain answer first

No algorithm is proven to predict share prices. What exists is a set of **published effects** that were found again on markets and years they were not discovered on. They are small (a few points on direction beyond what the usual drift already gives), they weaken once they are widely known (McLean & Pontiff, *Journal of Finance* 2016), and none of them works in every year.

So this round does not claim accuracy. It brings those methods in as **inputs**, lets the past decide how much each one counts, and gives the result a place on the call card only for a horizon where it measurably beat everything already there, on sessions it had never seen. Whether it does so on real NSE prices is not known yet (see "Real figures").

### What was found

| Question | Before this round |
|---|---|
| **How much history?** | daily-v1 and daily-v2 are fitted on the one stored year of 5-minute bars. A month ahead has about four separate windows in the part they are scored on. Nothing can be proven a month ahead from that. |
| **Was there more?** | Yes. `market.daily` already saves up to ten years of Zerodha's daily candles per stock. No forecaster was fitted on them, and nothing kept them filled for the whole NIFTY 100. |
| **How far ahead?** | Next session, week and month. Nothing beyond a month. |
| **A warning before a trend changes?** | None. |
| **The yardstick** | A random walk with no drift. Shares rise on average, so over a month "always up" is right more than half the time with no skill at all. A forecaster can look good against that walk by leaning up every time. |

Nothing above was changed or removed. daily-v1, daily-v2 and every earlier engine run exactly as before.

### What was added

**1. The long daily history, `server/longhistory.js` (new).** A supervisor duty, "Long daily history", runs once a day outside market hours while Zerodha is connected, just before the bench. It brings every NIFTY 100 stock's saved daily bars up to the last finished session: about one request per stock on a normal day. Only whole sessions are read (a bar that may still be forming is dropped). No AI, no order.

**2. The trend layer, `server/market/trendfc.js` (new, `trend-v1`).** Twenty-two readings per stock per session. Each is an input; none is trusted by itself.

| Group | Readings | Source |
|---|---|---|
| Trend and momentum | the last 3, 6 and 12-1 months' move, each divided by the stock's own volatility | time-series momentum: Moskowitz, Ooi & Pedersen (2012) |
| Against the other stocks | 12-month momentum, the last month's move and nearness to the 52-week high, each **ranked** among the stocks that day | Jegadeesh & Titman (1993) |
| Short-term reversal | the last session's, week's and month's move | Lehmann (1990), Jegadeesh (1990) |
| 52-week high | how near the price is to it | George & Hwang (2004) |
| Moving average | the price against its 200-session average | Brock, Lakonishok & LeBaron (1992) |
| Beyond the market | 6 months' move beyond the market's own | residual momentum: Blitz, Huij & Martens (2011) |
| A drift that changes | a Kalman filter for a slowly moving drift, at two speeds | the local-trend model: Harvey (1989) |
| **A change of behaviour** | the chance that the stock's daily moves stopped looking like the stretch before, within the last two weeks | Bayesian online change-point detection: Adams & MacKay (2007) |
| The market's state | its 1 and 6-month move; its volatility against its usual; the chance of the turbulent state of a two-state hidden Markov model, refitted on the past only | Cooper, Gutierrez & Hameed (2004), Daniel & Moskowitz (2016), Hamilton (1989) |
| Other known effects | volatility ranked among the stocks; the largest one-day rise of the month; the volume trend | Ang, Hodrick, Xing & Zhang (2006), Bali, Cakici & Whitelaw (2011), Lee & Swaminathan (2000) |

**How they are combined.**
- A **ridge regression**, shrunk towards "no effect".
- Then **gradient-boosted trees** on what the ridge still misses (`market/boost.js`, already in the project; Friedman 2001; the approach of Gu, Kelly & Xiu, *Review of Financial Studies* 2020). At most 40 small trees.
- At every refit the plainer answer is one of the choices: "no drift at all", "only the usual drift", or the ridge at five strengths. The last block of the training data chooses. The trees are kept only if they cut the squared miss by 0.2% on rows they were not grown on.
- So the layer can only add where the past shows it helped. On prices with nothing in them it falls back to the usual drift.

**How it is judged.**
- **Purged walk-forward** (López de Prado 2018). The model is refitted every 126 sessions on everything whose *outcome* was already known by then, and scored on the next 126 sessions. Every figure reported comes from those unseen sessions: about seven of the ten years.
- It needs 20 stocks and at least 882 sessions (about three and a half years) before the first score.
- **The yardstick is the usual drift**: always calling the direction that was usual in the training data. This is harder than a coin or a driftless walk.
- **Verdict words:** "beats the usual drift", "worse than the usual drift", "not proven". To beat it the layer needs at least 30 separate dates one window apart, a direction gain above zero with t ≥ 2 (paired date by date), and a smaller miss.
- Four horizons are tried, so each row also carries the stricter reading (Holm).
- daily-v1 and daily-v2 are refitted on the year before each block, as they run today, and **scored on the very same forecasts**. So is the plain trend rule.
- The layer **leads** a horizon only when it beats the drift, passes the strict reading, its 68% band held between 60% and 76% of the time, and it missed by less than both daily-v1 and daily-v2 with direction no worse. Otherwise the call card keeps daily-v2 (where that leads) or daily-v1, as before.

**Horizons.** Next session, week (5 sessions), month (21) and **two months (42)**, which is new. A quarter was left out: the scored years give about 27 separate 63-session windows, under the 30 a verdict needs.

**3. The trend as it stands, and the early warning.**
- **The trend as it stands** is a plain rule: five trend readings (the last 3 months, the last 6 months, the 12 months before the last one, the price against its 200-session average, the slow Kalman drift). Up or down needs four of the five to agree; otherwise sideways. It also says for how many sessions it has stood. It is a description of what the price has done, not a forecast.
- **The early warning** is the change-of-behaviour chance: "possible" from 20%, "likely" from 50%, with the market's state (calm or turbulent) beside it.
- The bench measures what the warning has meant: how often the trend rule's month call was right with the warning on, and with it off. Until that differs by 3 points over at least 300 calls each side, the card says the warning has not been shown to matter and should be read as a caution only.

**Why no deep network (LSTM, transformer).** The evidence that such models help comes from tens of thousands of stocks over decades. Here there are about 100 stocks and ten years of daily bars whose monthly outcomes overlap heavily, and a server with 1 GB of memory. On that much data a large network mostly memorises. A shrunk linear model with a few small trees is what the published comparisons favour at this size, and every extra thing tried makes a lucky pass more likely.

### Mechanics checks (made-up prices only; not accuracy)

| Check | Result |
|---|---|
| Random walks, nothing planted | Every horizon "not proven"; nothing leads; the 68% and 90% bands held about that often. |
| A planted drift that persists (24 stocks, 1,500 sessions) | Next session, week and month beat the usual drift and lead. Two months stays "not proven": only 17 separate windows. |
| No look-ahead | A session's readings do not change when that session's own outcome or any later bar is altered, including the ranks among stocks and the market's readings (tested). |
| Ridge chosen only when it helps | On noise the choice is "no drift" or "the usual drift" (tested). |
| Full size (100 stocks, about ten years) | About 11 s on this machine. About 50 MB held; completes with the heap capped at 300 MB (the VPS allows 800 MB). The longest stretch without yielding to other work is about a quarter of a second. |
| What is stored | The model is about 11 KB and the trend record about 17 KB. |

**Real figures do not exist yet.** They appear after a deploy and one evening with Zerodha connected: the long-history duty fills the daily bars, then the bench runs (a record without `trend` counts as stale, and the bench runs again once the bars arrive).

### What you see

- **Research → Stock research → Call card**, between the horizons and the levels: **"Trend ahead · a month and two months"**, four boxes.
  - **The trend as it stands**: up, down or sideways; how many of the five readings agree; for how many sessions it has stood; each reading.
  - **Next month** and **Next two months**: direction, the chance of a rise, the 68% and 90% price ranges, and what moved the forecast most. Marked "proven on the bench" only where it is; otherwise the verdict in words and "the chance is the layer's own estimate, not a measured record".
  - **Early warning**: the chance of a change in the last two weeks, when the present stretch began, the market's state, and what the warning has meant on the bench.
  - Below: how many unseen sessions it was measured on, with the dates.
- **The horizons above it** (next session, week, month): a horizon shows the trend layer's forecast only where the layer leads on the bench; otherwise it is unchanged.
- **The live record line** gains "Trend outlook so far": the month and two-month outlooks are kept when a card is viewed and scored when their time is up.
- **Home → Which engines are proven**: a new list, "The trend ahead, against the usual drift", with each horizon's verdict, the points gained on direction, the number of separate dates and whether it leads.
- **/vdesk → Automation**: "Long daily history" in the roster and the duties.

### Before and after

| | Before | After |
|---|---|---|
| History the daily forecasts are fitted on | 1 year (from 5-minute bars) | 1 year, unchanged, plus up to 10 years of daily bars for the trend layer |
| Separate month-long windows scored | about 4 | about 80 over seven scored years |
| Furthest horizon | a month | two months |
| Published methods as inputs | momentum in v1; six readings in v2 | those, unchanged, plus 22 readings in trend-v1 |
| Warning of a change | none | change-point chance and market state, with its bench record |
| Yardstick | driftless random walk | that, unchanged for v1 and v2; the usual drift for trend-v1 |
| Out-of-sample method | earlier 70% / latest 30% | that, unchanged; purged walk-forward, refitted every 126 sessions, for trend-v1 |
| v1 and v2 against each other | each against the walk | also on the very same forecasts as trend-v1 |
| Bench run | as before | about 11 s longer at full size |
| Server tests | 1,158 | 1,173 |

### Code changes

- **New:** `server/market/trendfc.js` (1,206 lines), `server/longhistory.js` (148); tests `server/test/trendfc.test.js` (10), `server/test/longhistory.test.js` (3), `src/admin/stock/trade/CallCard.trend.test.js` (2).
- **`server/market/service.js` (+10):** `dailyKept(symbol)` reads the saved daily candles without asking Zerodha.
- **`server/app.js` (+26):** the long-history service, its supervisor duty placed before the bench, and its roster line.
- **`server/bench.js` (+49):** runs `TF.bench` on the long bars and stores `trend`; a record without `trend` is stale; runs again when the bars arrive after a run that had none; a fault in the trend part never costs the rest of the record.
- **`server/market/callcard.js` (+76):** per horizon, trend-v1 where it leads, else daily-v2, else daily-v1; the new `trend` block; faults there never cost the card.
- **`server/callcard.js` (+55):** reads the long bars only when the bench has a trend model; keeps and scores the month and two-month outlooks; `live()` reports them apart from the other calls.
- **`server/market/forecastbench.js` (+1):** kept trend outlooks are not counted as call-card calls.
- **`src/admin/stock/trade/CallCard.jsx` (+133), `src/admin/home/BenchPanel.jsx` (+24):** the new section and list. No stylesheet was changed.
- **Tests changed:** `bench.test.js` (+1), `callcard.test.js` (+1), `BenchPanel.test.js` (+1), `helpers/synthbars.js` (made-up daily bars).

### Tests and checks

- Server: **1,173 of 1,173**. Browser: **621 of 621** (the whole suite, run alone). Lint clean on every changed file.
- Seen in a browser as a static page built from the real components and the app's real stylesheets, with made-up figures: no overflow and nothing cut off at 390, 768, 1024 and 1440 px; lowest text contrast 4.8:1 (light) and 4.9:1 (dark).
- **Not done:** seen inside the running app; run against live Zerodha; any figure from real prices.

### Limits, said plainly

- **Today's NIFTY 100 only.** Stocks that fell out of the index are not in the history, and the ones in it are there partly because they rose. This flatters momentum. Read a "beats" verdict with that in mind until the membership history is added (item 2 below).
- **Ten years is the most Zerodha gives.** Two months ahead has about 41 separate windows at best; newer listings have fewer.
- **The ranks and the market's readings on the card are as of the last bench run** (the evening before), not the present minute.
- **The warning may mean nothing.** It is shown with its own bench record so that this can be seen.
- **The trend outlook's live record starts empty** and grows only from cards that are viewed. A month's outlook is scored a month later.
- **A measured past is not a promise.** An effect that held for seven years can stop.

### What else is needed for the best predictions this can give

In order of what is likely to add most. None of it is built; each would come as its own versioned layer and earn its place on the bench.

**First, measure.**
1. **Deploy and read the real bench.** Until the VPS has run one evening, nothing in this round is known to help. Everything below should wait for that reading.

**Better data (this matters more than better arithmetic).**
2. **Index membership history.** Which stocks were in the NIFTY 100 on each past date (NSE publishes the changes). It removes the survivorship flattery above. Without it no long-horizon verdict is fully honest.
3. **A wider universe: NIFTY 500.** The "against the other stocks" readings are measured five times more sharply with five times the stocks. It needs a memory check on the VPS first.
4. **Results and corporate actions as dated events.** Result dates, dividends, splits, bonuses from NSE's public filings. The drift after results (Bernard & Thomas 1989) is among the most durable effects known, and a result day is exactly when a price range should be distrusted.
5. **India VIX history.** Public, daily, many years. Implied volatility is usually a better guide to the coming range than past moves alone. A cheap input for the market's state and for the day's high and low.
6. **Flows, stored by date.** FII and DII net buying, delivery percentage (already fetched, but only the last 20 sessions are kept), bulk and block deals, futures open interest by participant. All public from NSE; each must be stored with the time it became known.
7. **Overnight cues, stored each morning** (first named in round 3). GIFT Nifty, the US close, USD/INR, crude. The desk reads them live already; the next-session forecast cannot learn from them until their history is kept.
8. **Option history.** The option recorder started on 4 December 2026. After about three months, implied volatility, skew and put-call open interest per stock can enter the bench.
9. **More years.** NSE's public end-of-day files go back much further than ten years. The hard part is adjusting for splits and bonuses correctly. It would make two months and a quarter provable.
10. **Fundamentals.** Value, profitability and quality matter at a month and beyond. This needs a reliable source and is the largest piece of work in this list.

**Better use of what is already forecast.**
11. **Combine instead of choosing.** Today one layer leads a horizon. Weighting daily-v1, daily-v2 and trend-v1 by how each has done (Bates & Granger 1969) usually beats the best single one.
12. **Forecast what a trader needs.** Not "up or down in a month" but "is the target reached before the stop" (triple-barrier labels and meta-labelling, López de Prado 2018), after costs, with a "no trade" answer when the edge is smaller than the costs.
13. **Size by risk.** Smaller positions when volatility is high (Moreira & Muir 2017). This improves results even when direction calls do not improve at all.
14. **Sector readings.** A stock's sector against the market (Moskowitz & Grinblatt 1999). Cheap, since the sector map exists.

**Keeping it honest as it grows.**
15. **Count every attempt.** Each new input or rule tried makes a lucky pass more likely. Keep one latest year that no fit ever touches and consult it rarely.
16. **Watch the live record against the bench.** When a layer's live hit rate falls clearly below its benched one, demote it by itself, as the refiner's off-form alarm does.
17. **Score the range lines and the level holds live**, as the calls are.

**What will not help.** More indicators made from the same prices; a larger network on the same data; adjusting thresholds after seeing the results; asking an AI model for a price direction (it cannot be back-tested fairly, because the model has read about the past).

### What comes next

1. `stock-deploy`, keep Zerodha connected through one evening, then read **Home → Which engines are proven → The trend ahead, against the usual drift**.
2. Send the bench JSON, as for Phase 3. The next step depends on what it shows: if nothing beats the drift, items 2 to 5 above come before any more modelling.

## Round 7 (4 December 2026, the owner: "automatically download historical data of all NSE 500 stocks … learning … a nightly job … at 8 AM 10 stocks for the day, their levels, trends and reasons")

### A plain answer first

Four things were built, all beside what exists:

1. **The NIFTY 500's history is downloaded by itself** every evening while Zerodha is connected: daily bars and 5-minute bars.
2. **A new learner** (`inplay-v1`; since 31 Dec 2026 `inplay-v2`, see 60-the-night-and-the-day.md) is fitted on that history every night. It asks two questions about every liquid stock: how far will it move tomorrow against its usual, and which way from the open.
3. **A nightly job** scores the morning's list, learns again and prepares the next list.
4. **At 8:00 AM on every trading day** the list of ten is published with the morning's cues: each stock's expected move, lean, trend, every level and the reasons in words.

No accuracy is promised and none is known yet. Every figure in this round comes from made-up prices and checks the mechanics only. Real figures appear after a deploy and the first evenings with Zerodha connected (see "What you need to do").

No AI is used anywhere in this round, and nothing places an order.

### What was found

| Question | Before this round |
|---|---|
| **Which stocks have a stored history?** | The NIFTY 100 only: one year of 5-minute bars (the paper robot's store) and up to ten years of daily bars (round 6). The other 400 stocks of the NIFTY 500 had none. |
| **Is there a list before the open?** | No. Stocks of the Day names stocks from 9:30, live. The Top 10 is made on request. Nothing was ready at 8 AM. |
| **Open interest and the overnight cues** | Read live and shown, never kept by date. Nothing can learn from an input whose history was not stored. |
| **What can run at 8 AM?** | A Zerodha session ends early every morning and needs a login by hand. So at 8 AM nothing can be downloaded. Everything that needs Zerodha has to be done the evening before. |

Nothing above was changed or removed. Stocks of the Day, the Top 10, the morning call and every earlier engine run exactly as before.

### What was added

**1. The NIFTY 500's history, in two stores.**

| | Daily bars | 5-minute bars |
|---|---|---|
| Code | `server/longhistory.js`, a second instance named `daily-500` | `server/widehistory.js` (new) |
| Stocks | all 500 | the 400 the NIFTY 100 store does not keep (that store is unchanged and serves the other 100) |
| How much | all Zerodha gives (up to ten years); the learner uses the latest five | one year on the first download, growing to about two |
| **Where it is kept** | **in the market service's saved-candle files on the server's disk**, as the NIFTY 100's are; only a small index is in the database | **in the database**, one compressed record per stock, read only when needed (never held in memory) |
| First download | 2 to 3 requests a stock | 5 requests a stock, about half an hour in all |
| Every evening after | about 1 request a stock | 1 request a stock |
| If interrupted | carries on from where it stopped | carries on; a long absence is read again from two days before the last stored bar, so no hole is left |
| Without Zerodha | stops at the first stock and waits | the same; what is stored is untouched |

To be plain about the wording of the request: the 5-minute bars, the model, the lists and the saved inputs are in the website's database. The daily bars are in files on the same server, because that is where the market service already keeps every daily candle; moving them would have meant changing existing code.

The 5-minute store is left out of the nightly backup file on purpose. It is about 60 MB a year and can be downloaded again; the lists and the saved inputs are in the backup.

**2. The learner, `server/market/inplay.js` (new, `inplay-v1`).**

- **Will it move?** The next session's range (high to low, as a share of the open) against the stock's own 20-session usual. Ranges cluster: a stock that moved on volume after a quiet stretch tends to move again. This is the best-documented regularity in prices (Engle 1982; Corsi 2009; the narrowest-range-in-seven pattern, Crabel 1990) and it is the part of "which stocks today" that can honestly be learned.
- **Which way?** From the open to the close of the next session. A far weaker effect (Lehmann 1990; Jegadeesh 1990). A lean is named only for the third of stocks the model leans hardest on, and only when the model found something stock-specific at all.
- **Readings (18 per stock per session):** the last session's, week's and month's range and volume against their usual; the gap; the narrowest range in seven; an inside day; a close beyond the 20-session range; where it closed in the day's range; the last session's, week's and month's move; the place in the 20-session range; plus the market's own readings that day.
- **Model:** a ridge regression for each question, shrunk towards "no effect". At every refit "nothing but the usual" is one of the choices, so the model can only add where the past shows it helped.
- **The shape of the session, from the 5-minute bars:** the last hour's move, the close against the average price, the last hour's share of the volume, the first hour's share of the range, how directly the day moved. A second small model asks whether these explain what the first one missed. It is used only once it has cut the squared miss by 0.2% on at least 20,000 rows it was not fitted on, at t ≥ 2.
- **Liquid means:** ₹50 or more a share and a 20-session average turnover of ₹25 crore or more a day.

**How it is judged.**
- **Walk-forward.** Refitted every 21 sessions on every outcome already known, scored on the next 21. Every figure comes from sessions nothing was fitted on.
- **The yardsticks are what a trader would do anyway.** For the choice of stocks: the ten with the widest average range lately. For the lean: always calling the usual direction.
- **Verdict words:** "beats the average-range rule", "beats the usual drift", "cuts the miss", "not proven", "worse than …". A pass needs 60 scored sessions and t ≥ 2, date by date.
- Four things are tried, so each row also carries the stricter reading (Holm). **"Proven" on the page means the strict reading passed.**
- The lean also has to pay after an estimated round-trip cost of 0.08% before the page says it paid.

**Why no trees or network here.** Round 6 added trees where ten years of data could support them. Here the first job is a ranking that is honest and fast enough to refit every night on a small server. If the bench shows the ridge leaves something, trees can come as `inplay-v2`, beside this one.

**3. The nightly job and 8:00 AM, `server/morningten.js` (new, `ten-v1`).**

| When | What happens | Needs Zerodha? |
|---|---|---|
| Evening, after the close | The two downloads above (supervisor duties `daily-500`, then `wide-history`) | yes |
| Then (`ten-night`) | **Score** the list published that morning against every liquid stock. **Learn** again. **Prepare** the next list as a draft: rank every liquid stock by expected move, take the first ten with no more than three from one sector, keep the next five as reserves. Read the futures' open interest for the fifteen. | only for the open interest |
| 8:00 AM on a trading day (`ten-publish`, and the service's own minute clock) | Read the morning's cues and **publish** | no |
| 8:00 to 9:15 AM | If the 8 AM reading had no GIFT Nifty and Zerodha connects, the cues are read once more | optional |

- **The morning's cues** are the desk's existing market forecast: where the Nifty is expected to open and which way the day leans. GIFT Nifty is in it only when Zerodha is connected at that moment; otherwise the overseas closes stand in, and the page says which.
- **If the evening was missed**, the list is prepared at 8:00 AM from what is stored, and the page says the prices are old.
- **A run that cannot be measured never replaces a model that could.**

**What each of the ten carries.**

| | From |
|---|---|
| Expected move, its usual, and the band two sessions in three stay inside | `inplay-v1` |
| Lean up or down from the open, how often such leans were right, "proven" or "not proven" | `inplay-v1` and its bench row |
| The trend as it stands (up, down, sideways; how many of five readings; for how many sessions) | round 6's plain trend rule, on the long daily bars |
| "Up above" and "Down below" | the last session's high and low: reference levels, not signals |
| Pivot, R1, R2, S1, S2, the 20-session high and low | the daily bar |
| Resistance and support zones with their measured hold rates | the call card's level map (round 5), from the stored 5-minute bars |
| The day's likely high and low | the call card's range lines (round 5) |
| The call card's next-session reading | shown beside the list's own lean |
| Futures open interest against the price (long build-up, short covering and so on) | Zerodha, the evening before |
| Delivery share against its average | NSE's delivery file |
| Expected open | the Nifty's expected gap × the stock's usual move against the market |
| Events on the calendar that day | the autopilot's calendar |
| **The reasons, in words** | each from a reading with its number |

**4. Inputs kept for later learning.** Every session the open interest of every stock future and the morning's cues are saved by date (`day_inputs`, in the backup). The model does **not** use them yet: an input with no stored history cannot be tested, and an untested input is not allowed to move the list. They are shown as reasons. Once a few months are stored they can enter the bench.

### Mechanics checks (made-up prices only; not accuracy)

| Check | Result |
|---|---|
| Prices with nothing in them (40 stocks, 700 sessions) | Both rows "not proven"; nothing leads; no lean is invented. |
| Volatility planted in bursts | The model's ten moved more than the average-range rule's ten and more than every stock; strict pass. The direction row stays "not proven". |
| A planted direction | The lean beats the usual drift and pays after costs; it is named for a third of the stocks only. The range row stays "not proven". |
| A planted last-hour effect, 40 stocks | A clear effect but too few rows: "not proven", not used. With 120 stocks: "cuts the miss", used. |
| No look-ahead | A session's readings do not change when that session's outcome or any later bar is altered (tested). |
| Full size (500 stocks, 1,300 sessions) | About 2 s on this machine; the longest stretch without yielding about a quarter of a second; the stored model under 1 KB. |
| The clock | Nothing before 8:00 AM, once at 8:00, not twice, not on a weekend or holiday; a missed evening is caught up (tested). |

### What you see

- **Research → Ten at 8 AM** (a new tab after Stocks of the Day).
  - The top: the session it is for, "Draft" or "Published 8:00 AM", and a warning if the stored prices are old.
  - Five tiles: the ten's expected move, how many lean up and down, whether the choice of stocks and the lean are proven, and the live record.
  - **This morning's cues**: the headline, what it rests on, the overnight markets, the sectors with a tailwind or headwind, and whether GIFT Nifty was read.
  - **Ten cards.** Each: expected move with its band and a bar against its usual; lean, trend and the call card's reading; "Up above", "Down below", expected open, pivot; R1/R2, S1/S2, likely high and low, volume, week and month, open interest, delivery, its move against the market; **why it is on the list**; and **all levels on one ladder**, highest first, with the last close in its place.
  - After the session is scored, each card says what really happened.
  - The next five; **how the published lists have done**, day by day; and **how the list is made and measured**, with the model's four bench rows and what is stored.
  - Superadmins have "Run the evening job now" and "Read the cues again".
- **/vdesk home → Ten at 8 AM**: the ten in brief (expected move, lean, trend, the two levels, expected open), each opening on the Desk. Off with the picks under Customize; foldable like every section.
- **Research's top bar**: a "Ten at 8 AM" figure.
- **/vdesk → Automation**: four new duties and two new systems ("NIFTY 500 history", "Ten at 8 AM").

### Before and after

| | Before | After |
|---|---|---|
| Stocks with a stored history | 100 | 500 |
| 5-minute bars in the database | none (the NIFTY 100's are in the robot's store) | about 400 stocks, a year growing to two |
| A list before the open | none | ten stocks at 8:00 AM, prepared the evening before |
| Learning from the NIFTY 500 | none | refitted every night, scored walk-forward |
| Open interest and overnight cues kept by date | no | yes, every session |
| A live record of the morning list | none | every published list scored that evening |
| Stocks of the Day, Top 10, morning call | as they were | unchanged |
| Zerodha requests on a normal evening | about 200 | about 900 more |
| Server tests | 1,173 | 1,197 |
| Browser tests | 621 | 627 |

### Code changes

- **New (server):** `server/market/inplay.js` (875 lines), `server/morningten.js` (806), `server/widehistory.js` (266).
- **New (pages):** `src/admin/stock/ten/MorningTen.jsx` (561), `src/admin/stock/ten/morning-ten.css` (732), `src/admin/home/TenPanel.jsx` (93).
- **New (tests):** `server/test/inplay.test.js` (8 tests), `widehistory.test.js` (5), `morningten.test.js` (7), `ten-app.test.js` (3), `helpers/synthdaily.js`; `src/admin/stock/ten/MorningTen.test.js` (4), `src/admin/home/TenPanel.test.js` (2).
- **`server/longhistory.js` (+21):** the same class can now serve 500 stocks. With an index record it opens no file to know what is stored; the NIFTY 100 instance behaves as before (tested).
- **`server/app.js` (about +120):** the three services; routes `GET /api/admin/ten`, `GET /api/admin/ten/brief` (any signed-in admin), `POST /api/admin/ten/run` and `/cues` (superadmins); four supervisor duties placed before the backup; two roster lines; the live topic `ten`.
- **`server/docs.js` (+4):** `morning_ten` among the kept lists; `day_inputs` on the cold shelf and in the backup.
- **`src/admin/stock/trade/Research.jsx` (+20):** the tab, its count and the bar's figure.
- **`src/admin/home/FirstSight.jsx` (+6), `useHomeData.js` (+3), `home-desk.css` (+111):** the home panel.

### Tests and checks

- Server: **1,197 of 1,197**. Lint clean on every changed file (one older warning in `server/app.js`, not from this round).
- Browser: **627 of 627** (the whole suite, 120 files, run alone).
- Seen in a browser as static pages built from the real components and the app's real stylesheets, with made-up figures: the list, the "no list yet" state and the home panel, at 390, 768, 1024 and 1440 px in both themes. Nothing spills, nothing is cut, no text ends in dots; every text measured at 4.5:1 or better (1,163 pieces of text on the list page).
- **Not done:** seen inside the running app; run against live Zerodha; any download, any fit or any list from real prices.

### Limits, said plainly

- **Accuracy is not promised.** "Which stocks will move" is learnable in the published research; whether this model beats the simple average-range rule on NSE prices is not known until the bench has run on real bars. Until then the page says "Not proven", and the list is still a sensible ranking by expected range.
- **The lean is weak by nature.** Expect it to be "not proven" on real prices for a long time, perhaps always. It is shown with its record so that this can be seen.
- **Open interest and the cues do not move the list yet.** They are reasons and saved inputs only.
- **Today's NIFTY 500 only.** Stocks that left the index are not in the history.
- **"Up above" and "Down below" are reference levels**, the last session's high and low. They are not entries, stops or targets. Stocks of the Day remains the live plan from 9:30.
- **GIFT Nifty at 8 AM needs Zerodha connected by then.** Otherwise the overseas closes stand in.
- **An evening without Zerodha** means no new bars. The next morning's list is then prepared from older prices and says so.
- **The daily bars are in files, not in the database** (see above).
- **Memory.** The learner holds roughly 100 MB for a few seconds at full size on this machine. The VPS allows 800 MB and has restarted on memory before, so the first evening is worth watching on /vdesk → Automation.
- **Loading 400 stored records each night has not been timed on the VPS.**
- **A measured past is not a promise.**

### What you need to do

1. Commit, push and run `stock-deploy` (nothing is committed yet).
2. That evening, log in to Zerodha on the Desk after 3:35 PM and leave it connected. The downloads run by themselves (about half an hour the first time), then the nightly job. /vdesk → Automation shows each step.
3. The next trading day at 8:00 AM the first list is published. Log in to Zerodha before 8:00 if you want GIFT Nifty in the cues.
4. Each evening the list is scored. After about 60 scored sessions on the bench's own history the verdicts mean something; the live record needs months.

### What comes next

1. Read the real bench rows on **Research → Ten at 8 AM → How the list is made and measured** after the first evening, and send them with the bench JSON.
2. If the choice of stocks is "not proven" on real prices, the first things to try are from round 6's list: India VIX history and result dates as inputs (items 4 and 5), each tested before it counts.
3. After about three months of saved inputs, test open interest and the overnight cues on the bench, as `inplay-v2` beside this one.
