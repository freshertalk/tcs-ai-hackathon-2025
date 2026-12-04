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
