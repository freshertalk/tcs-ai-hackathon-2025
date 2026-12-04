# 05 — Market prediction engines (`server/market/` signal, scoring and prediction logic)

Reader 05. Scope: `evidence.js, horizon.js, ahead.js, boost.js, calibrate.js, consensus.js, refine.js, volmodel.js,
direction.js, edge.js, verdict.js, outlook.js, longterm.js, scenarios.js, situation.js, intraplan.js, setups.js, setup.js,
strategies.js, morning.js, openfc.js, picks.js, daypicks.js, backtest.js, replay.js, knowledge.js` and `kb/*.js`, all in
`server/market/`. All paths below are relative to the repository root. "(inferred)" marks a statement that was reasoned
out and not read directly.

## 1. Purpose

This folder is the arithmetic heart of DrishtiAI's market view. It holds about thirty pure-function modules that take bars
(5-minute or daily candles), quotes and context as arguments and return a forecast, a score, a plan or a record. The five-to-thirty
minute models (`horizon`, `boost`, `evidence`, `ahead`, `consensus`, `refine`, `volmodel`) learn from the NIFTY 100's stored 5-minute
history and from their own checked forecasts. The daily and next-session engines (`edge`, `direction`, `verdict`, `outlook`,
`longterm`, `strategies`, `backtest`, `calibrate`) turn daily candles into a call, a plan and, for `edge`, `backtest` and `calibrate`,
a walk-forward record. The morning and intraday engines (`openfc`, `morning`, `intraplan`, `scenarios`, `setups`, `setup`, `picks`,
`daypicks`, `replay`) forecast the open, plan the day, rank stocks and replay a session. `situation`, `knowledge` and `kb/` are a
rule-based "textbook" layer that is also handed to the AI features as text. None of these files reads Kite, a database, a clock or
an AI; the scheduling, storage and HTTP routes live in the same-named files one level up and in `server/market/service.js`
(other readers). Verified: no use of `Math.random`, `process.env`, `fetch`, timers or `fs` anywhere in scope; `Date.now()` appears
only as a default argument at `server/market/morning.js:411` and `server/market/openfc.js:299` (grep).

## 2. File inventory

Line counts are from `wc -l`. "Called by" is from a grep for `require(...)` of the module name across `server/` (tests excluded,
first matches only); it shows who imports the module, not every call site. Where the importer is the same-named file in
`server/`, that file holds the training, storage and schedule (not in this scope).

| File | Lines | Role | Key exports | Called by |
|---|---|---|---|---|
| `server/market/horizon.js` | 990 | 5/10/15/20/30-minute ridge forecaster, 42 inputs, bands, calls, scoring | `dayRows`, `buildProfile`, `fit`, `Stats`, `forecastFrom`, `headline`, `callOf`, `settle`, `verdictOf`, `CANDIDATES`, `phi`, `solve` | `server/horizon.js`, `ahead.js`, `consensus.js`, `evidence.js`, `app.js`, tests |
| `server/market/boost.js` | 283 | Residual gradient-boosted trees on the forecaster | `trainBooster`, `addTo`, `summaryOf`, `Reservoir` | `server/horizon.js`, `market/horizon.js:832`, `test/boost.test.js` |
| `server/market/evidence.js` | 1,325 | 40 bar witnesses + 20 live witnesses, stacked ridge call, proof and per-technique record | `witnessRows`, `fit`, `callOf`, `liveWitnesses`, `levelsOf`, `settle`, `provenOf`, `techniquesOn`, `recordOf` | `server/evidence.js`, `app.js`, `test/evidence.test.js` |
| `server/market/ahead.js` | 487 | Early calls: turn, carry-on, big move, quiet (5–20 min) | `aheadRows`, `fit`, `calCurve`, `probOf`, `tierOf`, `provenOf`, `whyOf`, `settle` | `server/ahead.js`, `app.js`, tests |
| `server/market/consensus.js` | 187 | Blend of forecaster, evidence, early calls and book at 5/15 min | `inputsOf`, `forecastOf`, `learn`, `provenOf`, `volMultOf` | `server/consensus.js`, `app.js`, `test/consensus.test.js` |
| `server/market/refine.js` | 370 | Residual model, conformal band, multi-day band, off-form alarm | `forecastOf`, `learn`, `volRatio`, `scaleOf`, `bandChoice`, `summaryOf` | `server/consensus.js`, `test/refine.test.js` |
| `server/market/volmodel.js` | 262 | HAR-RV day volatility and intraday seasonal pattern | `fitVolModel`, `scaleFor`, `priorFor`, `seasonOf` | `server/consensus.js`, `test/volmodel.test.js` |
| `server/market/calibrate.js` | 111 | Walk-forward grade of the next-session outlook | `calibrate`, `sentenceFor`, `bucketOf` | `server/autopilot.js`, `test/autopilot.test.js` |
| `server/market/direction.js` | 282 | Eight-lens call for one stock (buy / watch / no-trade / caution / avoid) | `buildDirection` | `server/ai/ensemble.js`, `ai/research.js`, tests |
| `server/market/edge.js` | 546 | Analog-day measured odds with a walk-forward record, grades A/B/C | `buildModel`, `buildModelAsync`, `read`, `outcome`, `nearest`, `odds`, `KINDS`, `PROOF` | `server/market/service.js:58`, `test/edge.test.js` |
| `server/market/verdict.js` | 450 | Desk verdict from weekly, daily and intraday frames; swing and intraday plans | `buildVerdict`, `weeklyTrend`, `intradayPicture` | `server/market/service.js`, `market/replay.js`, tests |
| `server/market/outlook.js` | 225 | Next-session lean, range, gap profile, two plans | `buildOutlook`, `W` | `server/market/service.js`, `market/intraplan.js`, `market/calibrate.js`, `open-forecast.js`, `ai/ensemble.js` |
| `server/market/longterm.js` | 187 | Seven-check long-term trend and CAGR | `longTermView`, `toWeekly`, `weekStart`, `cagr` | `market/verdict.js`, tests |
| `server/market/scenarios.js` | 292 | Regime, day script, if-then scenarios, live trigger state | `regimeOf`, `scriptFor`, `buildScenarios`, `evaluate`, `orbPlan`, `openingRange` | `server/autopilot.js`, `test/autopilot.test.js` |
| `server/market/situation.js` | 698 | 30 knowledge checks, vote, adapters, text for AI | `check`, `fromScan`, `fromPick`, `fromDaily`, `fromVerdict`, `forAi`, `forVerdict`, `brief` | `server/ai/coach.js`, `copilot.js`, `ensemble.js`, `service.js`, `tradeai.js`, `flight.js`, `market/direction.js`, `market/picks.js` |
| `server/market/intraplan.js` | 700 | Next-session intraday plan, habits, replayed record, decision | `buildIntradayPlan`, `plansFor`, `play`, `orbPlan`, `nextWeekday` | `server/market/service.js`, tests (`nextWeekday` also used by `server/picks.js`, `open-forecast.js`, `robot/*`) |
| `server/market/setups.js` | 454 | 12 intraday set-up detectors and their backtest | `prep`, `detect`, `backtest`, `summarize`, `edgeFactor` | `server/market/scan.js`, `setuplab.js`, `test/setups.test.js` |
| `server/market/setup.js` | 213 | Pivots, option sides, build-ups, FII/DII, ban list and the market setup lean | `setupLean`, `keyLevels`, `buildups`, `flowsOf`, `banOf`, `stockTags` | `server/setup.js`, `app.js`, `test/setup.test.js` |
| `server/market/strategies.js` | 292 | Seven long-only daily rule sets | `STRATEGIES`, `buildContext`, `triggered`, `bearishEvents` | `market/analyze.js`, `market/backtest.js`, `market/service.js` |
| `server/market/morning.js` | 702 | Morning call 9:15–9:45 and day, ridge per checkpoint | `rowsFrom`, `train`, `predict`, `softFrom`, `ruleLean`, `contextOf`, `featuresOf` | `server/morning.js`, `app.js`, `test/morning.test.js` |
| `server/market/openfc.js` | 411 | Opening-price forecast with four experts and learning | `forecastOpen`, `learnFrom`, `walkForward`, `lessonsOf` | `server/open-forecast.js`, `test/open-forecast.test.js` (`walkForward` name also in `market/indices.js`, different function) |
| `server/market/picks.js` | 452 | Top 10 points score, second pass, scoring of lists | `dailyFeatures`, `liveFeatures`, `score`, `deepen`, `rank`, `scoreList`, `record` | `server/picks.js`, `app.js`, `market/scan.js`, `market/service.js` |
| `server/market/daypicks.js` | 757 | Stocks of the Day: rules, plan, outcome, replay, logistic learner | `readAt`, `bestSide`, `planFor`, `outcome`, `replayStock`, `fitStart`, `fitEpoch`, `evaluate` | `server/daypicks.js`, `app.js`, `test/daypicks.test.js` |
| `server/market/backtest.js` | 188 | Daily long-only backtester | `runBacktest` | `server/market/service.js`, `test/market-engine.test.js` |
| `server/market/replay.js` | 284 | Day replay of the live call | `replayDay`, `replayDayAsync`, `combine` | `server/market/service.js`, tests |
| `server/market/knowledge.js` | 316 | Essentials, set-up notes, search, per-feature AI packs | `relevant`, `search`, `searchText`, `packFor`, `all`, `ALL` | `server/ai/brains.js`, `ai/tradeai.js`, `app.js`, `learning/service.js`, `scanner.js`, `market/situation.js` |
| `server/market/kb/market.js` | 235 | 18 topics, Indian market rules, costs, taxes | data array | `knowledge.js:192` |
| `server/market/kb/technical.js` | 310 | 25 topics, indicators, price action, volume | data array | `knowledge.js:192` |
| `server/market/kb/method.js` | 169 | 13 topics, strategies, risk, psychology, testing | data array | `knowledge.js:192` |
| `server/market/kb/masters.js` | 161 | 13 topics, documented methods of known traders | data array | `knowledge.js:192` |
| `server/market/kb/craft.js` | 422 | 30 topics, options, microstructure, hacks, quant, investing | data array | `knowledge.js:192` |

Total in scope: 12,761 lines (the brief said about 13,600). The "Called by" column comes from a loose regular expression; the rows for `edge`, `setup`,
`direction`, `outlook` and `longterm` were re-checked with exact `require` lines (`edge`: only `market/service.js:58`; `setup`: `server/setup.js:23`; `direction`:
`ai/ensemble.js:33`, `ai/research.js:17`; `outlook`: `ai/ensemble.js:34`, `calibrate.js:20`, `intraplan.js:27`, `service.js:36`, `open-forecast.js:25`; `longterm`: `verdict.js:21`).
Other rows may list a few extra files that only share part of a name.

## 3. How each feature works today

Every file in this scope is **pure arithmetic**: it takes bars and context as arguments and returns a result. None of
them reads the market, a file, the clock or an AI by itself (each file header says so, for example
`server/market/evidence.js:31`, `server/market/horizon.js:27`, `server/market/boost.js:19`). The orchestration (reading
Kite, storing models, schedules, HTTP routes) is in the files of the same name one level up (`server/horizon.js`,
`server/evidence.js`, `server/ahead.js`, `server/consensus.js` and others) and in `server/market/service.js`; those belong
to other readers. Where the exact training or validation procedure matters, the caller was followed and is cited.

Terms used throughout:

- **bar**: one 5-minute candle `{ t, o, h, l, c, v }` (start time in ms, open, high, low, close, volume).
- **slot**: the index of a bar inside the session, `0` at 9:15 to `74` at 15:25 (`server/market/horizon.js:88-89`); a session has
  `SESSION_BARS = 75` bars (`horizon.js:32`).
- **sigma**: the stock's "usual 5-minute move", a root-mean-square of its 5-minute returns (`horizon.js:137-139`). Almost every
  input and target is divided by it, so the models speak in "usual moves", not rupees.
- **ridge regression**: least squares with a penalty on large weights. Here it is fitted from sums (`x·xᵀ`, `x·y`) that add up,
  so a new day can be added without re-reading old days.
- **Brier score**: the squared difference between a stated probability and the 0/1 outcome; lower is better.

### 3.1 The horizon forecaster — `server/market/horizon.js` (990 lines)

**What it is.** One pooled linear model over many stocks that forecasts, from the last finished 5-minute bar, the close
5, 10, 15, 20 and 30 minutes ahead and, for 15, 20 and 30 minutes, how far the high and the low will reach
(`horizon.js:33-35`: `HORIZONS = [1,2,3,4,6]` bars, `REACH = [3,4,6]`, giving 11 targets `r1 r2 r3 r4 r6 u3 u4 u6 d3 d4 d6`).

**Constants** (`horizon.js:29-74`): `BAR = 5 min`, `OPEN_MIN = 9:15`, `SESSION_BARS = 75`, `BASE_D = 19`, `V2_D = 28`,
`D = 42` inputs, `MODEL_VERSION = 4`, `DECAY_DAY = 0.998` per calendar day (half-life about 346 days), `LAMBDA = 2e-3`,
`BUCKETS = 3`, `MIN_ROWS = 20000`, `NO_EDGE = 0.55`.

**Cleaning** (`cleanBars`, `horizon.js:101-112`): drops a bar whose time or any of o/h/l/c is not a finite number or whose close
is ≤ 0; drops a bar whose slot is < 0, ≥ 75, or not later than the previous kept slot. Volume defaults to 0. Times are turned
into IST by adding 5.5 hours and reading UTC fields (`horizon.js:83-89`), so the slot does not depend on the server's time zone.

**The stock's scale** (`buildProfile`, `horizon.js:122-180`), from the list of sessions it is handed:

| Output | Rule | Line |
|---|---|---|
| `sigma` | RMS of 5-minute returns of the last 40 sessions, with each squared return capped at `(5·s0)²` where `s0` is the uncapped RMS. The first bar's return is close against its own open. Needs ≥ 200 returns, else `null`. | 123-139 |
| `beta` | Regression through the origin of the stock's 5-minute return on the market's (`Σs·m / Σm²`), then shrunk halfway to 1: `0.5 + 0.5·ratio`, clamped to `[0.2, 2.5]`. Needs > 300 pairs, else 1. | 140-151 |
| `day` | Mean of `(high − low) / last close` over the last 20 sessions; fallback `sigma·√75·2`. | 152-173 |
| `vol[75]` | Mean volume in each slot over the last 20 sessions. | 154-175 |
| `closes` | Last close of each of the last 25 sessions. | 167-170 |

**The market series.** In training, "the market" is the equal-weighted average of all stocks' own 5-minute returns per slot,
used only where ≥ 10 stocks have that slot (`marketFromStocks`, `horizon.js:183-204`; the same loop is repeated inline in
`server/horizon.js:301-322`). Live, it is the NIFTY 50 index's own bars (`marketFromBars`, `horizon.js:207-215`, called at
`server/horizon.js:880-881`). These are two different definitions of the same input (see 7b).

**Context from earlier sessions** (`dayStat` 220-237, `priorContext` 245-274): yesterday's close/high/low from the last
session's 5-minute bars; `noise[slot]` = mean absolute distance of the close from the open at that slot over up to 14 prior
sessions (needs ≥ 4); `tod[slot]` = mean bar return at that slot over the last 5 prior sessions (needs ≥ 3). Only sessions
before the day are read (`server/horizon.js:226-229`).

**The 42 inputs** (`dayRows`, `horizon.js:286-483`). All are as of the close of bar `i`; `sigH = sigma·√12` (a usual hour),
`dayR = ctx.day || sigma·15`, `o0` = the session's first open, `ref` = yesterday's close or `o0`.

| # | Name | Exact rule | Clip | Line |
|---|---|---|---|---|
| 0 | bias | 1 | – | 392 |
| 1–4 | r1, r3, r6, r12 | `(c − close[i−n]) / close[i−n] / sigma`; before the session has `n` bars the base is the first open | ±6 | 387-396 |
| 5 | fromOpen | `(c − o0)/o0/sigH` | ±6 | 397 |
| 6 | gap | `(o0 − prevClose)/prevClose/dayR`, 0 without a previous close | ±4 | 295, 398 |
| 7 | vwap | `(c − vwap)/vwap/sigH`; VWAP uses typical price `(h+l+c)/3` × volume from the first bar | ±6 | 339-341, 399-400 |
| 8 | pos | `(c − dayLow)/(dayHigh − dayLow) − 0.5` | – | 401 |
| 9 | rsi | Wilder RSI(14) with a running mean for the first 14 bars, scaled `(RSI − 50)/50` | – | 345-354, 402 |
| 10 | vol | `ln((v+1)/(usual+1))`, `usual` = the profile's volume for this slot; 0 when unknown | ±2 | 403-404 |
| 11 | volDir | `vol · tanh(r1)` | – | 405 |
| 12 | vnow | `ln(mean |return| of the last min(6, i+1) bars / sigma)`; 0 on the first bar | ±1.5 | 406-409 |
| 13 | tOpen | `max(0, 1 − slot/12)` | – | 410 |
| 14 | tClose | `max(0, (slot − (closeSlot − 17))/16)` | – | 411 |
| 15–16 | m3, m6 | `beta · Σ market return over the last 3 (6) slots / sigma` (the current slot included) | ±8 | 412-424 |
| 17 | prevDay | yesterday's close-to-close return `/ dayR` | ±4 | 296, 425 |
| 18 | trend | supplied by the caller: `(prevClose/close 10 sessions earlier − 1)/(dayR·√10)` (`server/horizon.js:241`) | ±4 | 297, 426 |
| 19 | clv | close location in the bar: `(c − l − (h − c))/(h − l)` | – | 338, 428 |
| 20 | clv3 | mean of the last three `clv` | – | 429 |
| 21 | wick | `(upper wick − lower wick)/(h − l)` | – | 430 |
| 22 | z20 | `(c − mean)/sd` of the last min(20, i+1) closes, needs ≥ 5 | ±3 | 431-440 |
| 23 | orb | `(c − mid of first 3 bars' range)/max(range, c·sigma)`, from slot 3 | ±3 | 334-337, 441 |
| 24 | r1sq | `r1·|r1|/3` | ±6 | 442 |
| 25 | rsiX | `sign(rsi)·max(0, |rsi| − 0.4)` (RSI only beyond 70/30) | – | 443 |
| 26–27 | dHigh, dLow | `(dayHigh − c)/c/sigH`, `(c − dayLow)/c/sigH` | ±6 | 444-445 |
| 28 | orb5 | slots 1–24: distance beyond the first bar's high/low `/ sigma` × the first bar's relative volume clamped `[0.5, 2.5]` | ±6 | 317-318, 447 |
| 29 | noise | distance beyond `max(o0, ref)·(1+noise)` or below `min(o0, ref)·(1−noise)`, `/ sigH` | ±6 | 448-453 |
| 30 | mom30 | from `closeSlot − 12`: `clip(firstHalfHourMove/dayR, 4) · min(1, (slot − (closeSlot − 13))/7)`; first half-hour = close of the last bar with slot ≤ 5 against `ref` | ±4 | 328, 454 |
| 31 | tod1 | `tod[slot+1]/sigma` | ±3 | 456 |
| 32 | tod3 | `(tod[s+1]+tod[s+2]+tod[s+3])/sigma/√3` | ±3 | 457 |
| 33 | rs | `((c − o0)/o0 − beta·Σ market since open)/sigH` | ±6 | 329, 459 |
| 34 | ema | `(EMA9 − EMA21)/c/sigma`, both seeded at the first close (`k = 2/10`, `2/22`) | ±6 | 322-333, 460 |
| 35 | er | signed efficiency ratio over `min(12, i)` bars (needs ≥ 3): net return ÷ sum of absolute returns | ±1 | 461-466 |
| 36 | pivot | `(c − (pH + pL + ref)/3)/max(pH − pL, 4·c·sigma)` | ±3 | 470 |
| 37 | pdx | distance beyond yesterday's high or low `/ sigH` | ±6 | 471 |
| 38 | cpr | `max(0, 1 − |2·ref − pH − pL|/(pH − pL)) · tanh(fromOpen)` | – | 472 |
| 39 | gapGo | `gap · tanh(fromOpen)` | ±4 | 474 |
| 40 | vwSide | mean of the last min(6, i+1) values of sign(close − VWAP) | – | 475-478 |
| 41 | sqz | `max(0, −vnow) · r1` | ±4 | 479 |

The row also carries its **volatility regime** `bucket`: 0 calm when `vnow < −0.3`, 2 wide when `vnow > 0.3`, else 1
(`horizon.js:480`).

**The targets** (`horizon.js:362-385`), in units of `sigma` (not `sigma·√h`): `r_h = (close[i+h] − c)/c/sigma` clipped ±12;
`u_h = (max high of bars i+1…i+h − c)/c/sigma` and `d_h` the same with the minimum low, clipped ±14. A target exists only when
bar `i+h` is in the session and its slot is exactly `h` after bar `i` (no gap in the bars). With `needAll` (the default) a row
missing any target is skipped, which removes the last 6 bars of every session from training.

**The fit** (`Stats` 487-546, `solve` 549-572, `fit` 575-590): weighted sums `XᵀX` (upper triangle), `Xᵀy`, `yᵀy`; ridge
`A = XᵀX + λ·w·I` with the intercept unpenalised (`horizon.js:580`), solved by Gauss–Jordan with partial pivoting (a pivot
below `1e-12` returns `null`). Weights are rounded to 6 decimals (`horizon.js:586`). Stored sums are rounded to 6 decimals when
saved (`horizon.js:532`).

**The contest of candidate models** (`CANDIDATES`, `horizon.js:596-602`): five ridge models from the same sums —
`base` (first 19 inputs, λ = 0.002), `full` (28, λ = 0.002), `full-shrunk` (28, λ = 0.02), `setups` (42, λ = 0.002),
`setups-shrunk` (42, λ = 0.02). The champion is the one with the least total squared error over the five return horizons on
held-out rows (`arenaEvidence` 606-620, `chooseChampion` 623-632). Once a champion exists and ≥ 500 rows are counted, it is
replaced only when the best is ahead by `MIN_GAIN = 0.002` (0.2%) of the champion's error (`horizon.js:627-630`, `668`).

**Time-of-day experts** (`horizon.js:658-727`): three more ridge models on the rows of one part of the day —
`segOf`: slot < 12 "open", slot ≥ 57 (2:00 PM) "close", else "mid" (`horizon.js:670`), each needing `SEG_MIN_ROWS = 6000`.
The forecast is `pooled + alpha·(expert − pooled)`, alpha chosen per target from `[0, 0.25, 0.5, 0.75, 1]` as the one with the
least squared error on held-out rows; alpha stays 0 unless there are ≥ 2000 rows and the gain is ≥ 0.2% (`chooseAlpha`
720-727).

**Boldness and per-stock scale.** `slope[k]` multiplies each target's prediction (`predictRow`, `horizon.js:676-684`); it is
`Σ(pred·actual)/Σ(pred²)` on held-out rows clamped to `[0.3, 1.5]` (`server/horizon.js:390-391`). A per-stock multiplier for
the five return horizons is `(Σ pred·actual + 5)/(Σ pred² + 5)` clamped to `[0.4, 1.6]` (`stockScaleOf`, `horizon.js:691-692`),
used only while forecasts with the scales miss less (`server/horizon.js:404-407`, `642`).

**From prediction to probability and band** (`forecastFrom`, `horizon.js:821-900`):

1. The last finished bar's row is built (`dayRows(..., { targets:false, last:true })`), and the prediction `p` for all 11
   targets is taken from `predictRow`; the tree stage (3.2) adds its correction when a model carries one (`horizon.js:832`).
2. For each return horizon `h` not beyond the bars left in the session (`left = closeSlot − 1 − slot`, `horizon.js:835-839`):
   `mu = clip(p + per-stock bias + tilt + per-horizon tilt, ±2.5)` in sigma units (`horizon.js:842`);
   `sd = resSd[target][bucket] · bandScale`; **`pUp = Φ(mu/sd)`** with `Φ` the standard normal distribution (Abramowitz–Stegun
   approximation, `horizon.js:93-98`); the band is `mu ± z70·sd` where `z70` is the 70th percentile of `|residual|/sd` on
   held-out rows (default 1.04) (`horizon.js:840-856`). Prices are rounded to ₹0.05 (`Math.round(x·20)/20`).
3. Reach: `up = max(p_u, 0)`, `down = min(p_d, 0)`, as prices (`horizon.js:858-874`).
4. Touch chance for a named level within 15 and 30 minutes: with `z` = the level's distance in sigma, above the price
   `1 − Φ((z − up)/sd_up)`, below it `Φ((z − down)/sd_down)` (`horizon.js:876-889`).

Output: `{ anchor: { t, end, price, slot }, sigma (%), bucket, x: {named inputs}, horizons: { h: { h, minutes, at, pct, price,
low, high, pUp, sd } }, reach, levels, day: { high, low, vwap } }` (`horizon.js:890-899`).

**The word shown** (`callOf`, `horizon.js:923-930`): `p = max(pUp, 1 − pUp)`; grade A when `p ≥ 0.70`, B when `p ≥ 0.62`, C when
`p ≥ 0.55` (`NO_EDGE`), else "NO CLEAR LEAN". A/B read "UP"/"DOWN", C reads "LEANS UP"/"LEANS DOWN".

**The headline** (`headline`, `horizon.js:908-920`): the first horizon whose end time is at least `leadMinutes` (15, or 2.5
for the 5-minute headline) after `nowMs`.

**Scoring a stored forecast** (`settle` 935-963, `verdictOf` 971-979): the actual close of the bar ending at the target time;
`right` is `null` when the forecast move is exactly 0 or the price is unchanged; `inBand` when the close is inside
`[low, high]`. One rule: a call that leans (`p ≥ 0.55`) is correct when the direction was right; a call with no lean is correct
when the close ended inside its band.

**Validation metrics** (`scoreRows` 733-776, `summariseEval` 798-810): per horizon — direction hit rate (rows with `y = 0` are
counted in the denominator but can never be a hit, `horizon.js:748-753`), `skill = 1 − SE/SE0` against "no move", mean absolute
miss in percent, the naive miss, band coverage, and a table of hit rates by stated probability with bins
`[0.5, 0.55, 0.6, 0.7, 0.8, 1.01]` (`horizon.js:642`). `resSdOf` needs ≥ 200 rows in a (target, bucket) cell, else it falls back
to the prior or to 1 (`horizon.js:779-786`); `z70Of` keeps at most 40,000 sampled ratios per target (`horizon.js:757`,
`789-795`).

**How it is trained and validated** (caller: `server/horizon.js:298-466`).

1. Sessions are sorted by date; `cut = dates[floor(0.75·n)]`. Rows of dates ≤ `cut` train; newer dates are held out
   (`server/horizon.js:323-363`). At least 40 stored sessions are required (`:324`).
2. Rows are taken every `STRIDE = 2` bars (`server/horizon.js:42`, `:348`), each weighted `0.998^(days before the newest
   date)` (`:349`).
3. Held-out rows kept in memory are those with `(slot & 2) === 0`, capped at 160,000 (`:359`); they are split into `pick`
   (even index) and `judge` (odd index) (`:375-376`). Every choice (champion, alpha, slope, per-stock scale, residual spread,
   `z70`) is made on `pick`; the numbers shown come from `judge` (`:377-415`).
4. The tree stage is trained (3.2) on a reservoir sample of ≤ 30,000 training rows with even slots (`:336`, `:355`,
   `:421-423`).
5. The champion is refitted on train + held-out sums together and saved with `resSd`, `z70`, `slope`, `bandScale = 1`, the
   per-stock profiles and the validation table (`:430-459`).
6. Each evening `learnDays` (`server/horizon.js:494-657`) forecasts every new stored session with the model as it stood,
   scores it, then adds the session to the sums and refits. The band is nudged
   `bandScale ← clamp(bandScale·exp(1.2·(0.7 − coverage at 15 min)), 0.6, 2)`, `resSd² ← 0.9·old + 0.1·new` when a cell has
   ≥ 300 rows, and `slope ← slope·(0.9 + 0.1·clamp(ratio, 0, 2))` (`:612-631`). Contest and expert evidence fade by 0.97 per
   run (`:539-546`).

**Leakage and independence — what the code actually does** (details and tags in 5.3 and 7d):

- *Normalisation by a future statistic.* `H.buildProfile(days, mkt)` is called once per stock with **all** of its stored
  sessions (`server/horizon.js:340`) and that one profile (sigma from the newest 40 sessions, `day` and slot volumes from the
  newest 20, beta from the newest 40) scales the inputs **and the targets** of every historical session, including sessions a
  year older and the held-out sessions themselves (`:346-348`). The live forecast, by contrast, can only use a profile computed
  from the past. So the held-out score is measured with scale information that was not available at the time.
- *The "judge" half is not independent of the "pick" half.* Held-out rows are 20 minutes apart within a session
  (stride 2 and `(slot & 2) === 0` leave slots 0, 4, 8 …) and alternate rows go to `pick` and `judge`
  (`server/horizon.js:359`, `:375-376`). A 30-minute target of one row overlaps the next row's, and both halves contain the
  same stocks on the same sessions. Choices tuned on `pick` are therefore partly tuned on `judge`.
- *The 160,000-row cap is filled in stock order* (`server/horizon.js:338`, `:359`), so when the cap is hit the later stocks
  are not in the held-out sample at all.
- *Overlapping samples.* Training rows are 10 minutes apart with targets up to 30 minutes, so adjacent rows share most of
  their outcome; the ridge sums treat them as independent. This does not bias the weights but the model-choice thresholds
  (0.2%) have no standard error.
- *No feature reads a bar after the prediction bar.* Every input in `dayRows` is computed in one forward pass and the row for
  bar `i` is emitted before bar `i+1` is read (`horizon.js:325-481`); the next-slot inputs `tod1`/`tod3` come from earlier
  sessions only (`horizon.js:245-273`). Live, only finished bars are used (`server/horizon.js:858`).
- *Final model versus validated model.* The saved weights `W` are refitted on all data (`server/horizon.js:430-432`) but
  `slope`, `resSd`, `z70`, `alpha` and the trees were derived from the weights fitted without the held-out quarter.

### 3.2 The tree stage — `server/market/boost.js` (283 lines)

A **residual gradient-boosting** stage: for each of the 11 targets, trees learn `y − ŷ` of the ridge forecaster as it is used
(with slope, experts and stock scale; `server/horizon.js:421`).

- Inputs to a tree: the 41 forecaster inputs without the constant, plus the slot and the volatility bucket
  (`featuresOf`, `boost.js:44-51`) — 43 values.
- Constants (`boost.js:21-32`): 32 quantile bins per input (edges from at most ~4000 sampled rows, `boost.js:72-87`), depth 3
  (7 splits, 8 leaves), `MIN_LEAF = 150` rows, leaf L2 = 20, learning rate 0.05, at most 150 trees, each tree sees a random
  50% of rows and 70% of inputs, residuals clipped to ±3 sigma, `SAMPLE = 30000` training rows.
- Leaf value: `LR·ΣG/(n + L2)` rounded to 4 decimals (`boost.js:136`); split gain
  `GL²/(nL+L2) + GR²/(nR+L2) − G²/(n+L2)` (`boost.js:138-160`).
- Early stopping per target: the number of trees is the one with the least squared error on `pickRows`; growing stops after
  30 trees without improvement (`boost.js:217-236`).
- A target's trees are switched on only when the cut on `pickRows` is ≥ `MIN_GAIN = 1%` **and** the cut on `judgeRows` is
  greater than 0 (`boost.js:248-250`). The number shown is the `judgeRows` cut (`boost.js:278`).
- `addTo` (`boost.js:259-270`) adds the trees' sum to the prediction; it does nothing when the stored feature count differs.
- **Seeded**: a Park–Miller generator with seed 2026 for the row and column sampling (`boost.js:38-41`, `184`, `200`) and seed 7
  for the reservoir (`boost.js:55`). Given the same rows in the same order, a run repeats exactly.
- `pickRows` and `judgeRows` are the same interleaved halves described in 3.1, thinned to ≤ 20,000 each
  (`server/horizon.js:422-423`), so the "confirmed on the other half" test shares sessions and overlapping outcomes with the
  half that chose the number of trees.
- The trees were trained on the residuals of the weights fitted without the held-out quarter, then applied on top of weights
  refitted on everything (`server/horizon.js:430-432`, `457`). The evening learner refits the ridge weights daily
  (`server/horizon.js:607-611`, `636`) but does not retrain the trees (no call to `trainBooster` in `_learnDays`,
  `server/horizon.js:494-657`), so the trees correct a model that keeps moving until the next full training.

### 3.3 The evidence desk — `server/market/evidence.js` (1,325 lines)

**What it is.** 40 "bar witnesses" (day-trading techniques read from 5-minute bars, each saying +1 up, −1 down or 0) and
20 "live witnesses" (order book, futures open interest, option chain, indices, world markets). The **call** is a stacked
ridge model: the horizon forecaster's own call plus every bar witness, fitted on two 0/1 outcomes "it rose" and "it fell",
then calibrated.

**Constants** (`evidence.js:38-63`): horizons `HZ = [1, 3]` bars (5 and 15 minutes); three questions `KEYS = [1, 3, "tb"]`;
`TB_BARS = 6` (30 minutes), `TB_UNIT = √3`; `UP_MIN = 0.3`; `TREND_ER = 0.4`; `MODEL_VERSION = 2`; `LAMBDA = 6e-3`;
`MIN_ROWS = 15000`; `NB = 25` calibration bins; `CAL_PRIOR = 25`; `MIN_CAL = 1500`; `MIN_PROOF = 1000`; `MIN_ADD = 0.001`;
`LEDGER_MIN = 300`, `LEDGER_DAYS = 20`, `LEDGER_Z = 2.5`.

**Preparation** (`prep`, `evidence.js:94-224`), one forward pass over the session's bars so far:

- `sigma` from the context, default `0.0015` (`:98`); `u[i] = close·sigma` = a usual 5-minute move in rupees (`:100`).
- Session VWAP on typical price and its volume-weighted standard deviation `vsd` (`:128-133`).
- `rvol[i]` = the bar's volume ÷ the profile's usual volume for that slot; when the profile has none, ÷ the mean of this
  session's earlier bars once 3 exist; else 1 (`:134-135`).
- Running day high/low and highest/lowest close **before** bar `i`, with the bar index of each (`:122-146`).
- Opening range = bars with slot ≤ 2 (first 15 minutes); first hour ("initial balance") = slot ≤ 11; each is known only once a
  later bar exists (`rangeOf`, `:149-165`).
- Pivots from yesterday's high, low, close through `indicators.pivots`; the central pivot range top/bottom; Camarilla levels
  `H3/L3 = C ± 1.1·(H−L)/4`, `H4/L4 = C ± 1.1·(H−L)/2` (`:169-176`).
- The market's cumulative move since the open (`mk`), `null` when fewer than `min(3, n)` slots are known (`:178-192`).
- **Efficiency ratio** `er[i]` = |net move| ÷ path length over the last 12 bars (fewer early), from bar 3 (`:195-201`).
- **Local sigma** `sloc[i] = √(0.5·sigma² + 0.5·min(mean squared return of the last ≤ 6 bars, 25·sigma²))` (`:206-212`).
- Indicators from `server/market/indicators.js`: EMA 9 and 20 seeded at the first close (`emaSeed`, `:78-87`), RSI(14), RSI(2),
  Bollinger(20, 2), MACD(12, 26, 9), Supertrend(10, 3), ADX(14), ATR(14) (`:217-218`).
- `gap = (first open − prevClose)/prevClose` (`:221`); `closeSlot` from the context, valid 60–75, else 75 (`:213`).

**Regime**: a bar is "trending" when `er ≥ 0.4`, else "ranging" (`trendAt`, `evidence.js:685`; `TREND_ER`, `:50`).

**Holding**: a witness with `hold = n` keeps its last non-zero state for `n − 1` further bars
(`statesAll`, `evidence.js:692-714`: `i − last < hold`). An exception thrown by a rule counts as 0 (`:700-704`).

`crossed(P, i, level, margin, vol)` (`evidence.js:232-239`) is the shared "close crossed a level" test: `+1` when
`close > level + margin·u` and the previous close was not, `−1` for the mirror, and 0 when relative volume is below `vol`.

#### The 40 bar witnesses

**On the weights.** No technique has a hand-set numeric weight. Each technique occupies **two** inputs of the stacked model,
one used when the bar is trending and one when it is ranging (`D = 2 + 2·W = 82`, `evidence.js:683`; `inputsOf`, `:782-789`;
`weightAt`, `:791`). The trend weight and the range weight of each technique, for "rose" and for "fell", at 5 minutes,
15 minutes and "which comes first", are **fitted by ridge regression** from the stored history (`fit`, `:852-864`) and saved
in the model file by `server/evidence.js:326`. They are not in the source. What is hard-coded is each rule's thresholds and
its hold, listed here. `u` = one usual 5-minute move in rupees; "rvol" = volume against usual.

| # | id (family) | Rule for +1 (the mirror gives −1 unless stated) | Lookback / window | Hold | Line |
|---|---|---|---|---|---|
| 1 | orbBreak (Breakout) | After the opening range is complete: close crosses above the range high by 0.2·u with rvol ≥ 1.2 | first 3 bars | 3 | 247-252 |
| 2 | orbFail (Reversal) | In the last ≤ 4 bars a low went 0.3·u below the range low, and this close crosses back above `low + 0.2·u` | 4 bars | 3 | 253-270 |
| 3 | ibBreak (Breakout) | After the first hour: close crosses above the first-hour high by 0.2·u (no volume test) | first 12 bars | 3 | 271-276 |
| 4 | vwapTrend (Trend) | 8 closes in a row above VWAP and VWAP higher than 6 bars ago | 8 bars | 1 | 277-291 |
| 5 | vwapPull (Pullback) | ≥ 9 of the last 12 closes above VWAP, close above the close 12 bars ago, the low of this or the previous bar within 0.5·u of VWAP, close above VWAP, bar closes up. Mirror: ≤ 3 of 12 above | 12 bars | 2 | 292-306 |
| 6 | vwapCross (Trend) | From bar 3: close crosses VWAP by 0.3·u with rvol ≥ 1 | 1 bar | 2 | 307-312 |
| 7 | vwapBand (Reversal) | From bar 6, band width > 0.5·u: `z = (c − VWAP)/vsd ≤ −2` → +1; `z ≥ 2` → −1 | session | 1 | 313-322 |
| 8 | emaPull (Pullback) | From bar 10: EMA9 > EMA20, EMA20 above its value 3 bars ago, low of this or the previous bar ≤ EMA20 + 0.3·u, close > EMA9, bar closes up | 3 bars | 2 | 323-335 |
| 9 | emaCross (Trend) | From bar 6: EMA9 − EMA20 goes from ≤ 0 to > 0 | 1 bar | 3 | 336-346 |
| 10 | stFlip (Trend) | Supertrend(10, 3) direction changed on this bar; the new direction | 1 bar | 3 | 347-352 |
| 11 | macdCross (Trend) | MACD(12, 26, 9) histogram goes from ≤ 0 to > 0 | 1 bar | 2 | 353-362 |
| 12 | adxTrend (Trend) | ADX(14) ≥ 25 and above its value 3 bars ago; sign of (+DI − −DI) | 3 bars | 1 | 363-368 |
| 13 | pdBreak (Breakout) | Close above yesterday's high and crossing it by 0.2·u | 1 bar | 3 | 369-374 |
| 14 | pdReject (Reversal) | Low ≤ yesterday's low, close > low + 0.3·u, lower wick ≥ 40% of the bar's range → +1; mirror at yesterday's high → −1 | 1 bar | 2 | 375-388 |
| 15 | cprSide (Trend) | Close above the central pivot range top + 0.2·u (state, not event) | – | 1 | 389-394 |
| 16 | camFade (Reversal) | Low ≤ Camarilla L3, close > L3, bar closes up → +1; high ≥ H3, close < H3, bar closes down → −1 | 1 bar | 2 | 395-406 |
| 17 | camBreak (Breakout) | Close above Camarilla H4 and crossing it by 0.2·u | 1 bar | 3 | 407-412 |
| 18 | gapGo (Breakout) | Slots 3–24, `|gap| ≥ 0.3·dayR`: gap up and close above the opening-range high | – | 1 | 413-422 |
| 19 | gapFill (Reversal) | Slots 3–24, `|gap| ≥ 0.3·dayR`: gap up, close below the opening-range low and still above yesterday's close → −1; mirror → +1 | – | 1 | 423-432 |
| 20 | nr7Break (Breakout) | The previous bar has the narrowest range of the 7 bars before this one; close above its high | 7 bars | 2 | 433-443 |
| 21 | insideBreak (Breakout) | The previous bar is inside the bar before it; close above that mother bar's high | 2 bars | 2 | 444-455 |
| 22 | sqzBreak (Breakout) | From bar 12: the previous bar's Bollinger width ≤ 1.15 × the minimum of the last ≤ 20 widths (≥ 8 known) and %B > 1 | 20 bars | 3 | 456-474 |
| 23 | bbFade (Reversal) | ADX < 25 (or unknown): %B < −0.05 and RSI(14) ≤ 30 → +1; %B > 1.05 and RSI ≥ 70 → −1 | 20 / 14 bars | 1 | 475-485 |
| 24 | rsi2 (Reversal) | From bar 4: RSI(2) ≤ 5 → +1; ≥ 95 → −1 | 2 bars | 1 | 486-491 |
| 25 | rsiDiv (Reversal) | From bar 20: a new closing low for the day, the previous lowest close was ≥ 4 bars ago with RSI(14) ≤ 40 then, and RSI now is ≥ 3 points higher → +1; mirror with RSI ≥ 60 then and ≥ 3 lower now → −1 | session | 3 | 492-505 |
| 26 | climax (Reversal) | From bar 6: rvol ≥ 3, bar range ≥ 2.5·u, the bar's direction equals the 6-bar move, and that move ≥ 3·u → the **opposite** of the bar's direction | 6 bars | 2 | 506-517 |
| 27 | sweep (Reversal) | From bar 6, bar range ≥ u: low below the day's low before this bar, close back above it, lower wick ≥ 50% of range → +1; mirror → −1 | session | 2 | 518-531 |
| 28 | pinBar (Reversal) | Bar range ≥ 1.3·u: lower wick ≥ 60% of range → +1; upper wick ≥ 60% → −1 | 1 bar | 1 | 532-542 |
| 29 | engulf (Reversal) | The bar's body is larger than and covers the previous bar's opposite body, range ≥ 1.2·u, rvol ≥ 1.2; the bar's direction | 2 bars | 1 | 543-556 |
| 30 | threeBar (Trend) | Three bars each with a higher high, higher low and higher close than the one before | 4 bars | 1 | 557-573 |
| 31 | volPush (Volume) | Over the last 6 bars, (up-bar volume − down-bar volume)/total ≥ 0.5 | 6 bars | 1 | 574-589 |
| 32 | newHighVol (Volume) | From bar 6: rvol ≥ 1.8 and a new closing high for the day | session | 2 | 590-595 |
| 33 | thinHigh (Volume) | From bar 6: rvol ≤ 0.6 and a new closing high → **−1** (fade); new closing low → +1 | session | 2 | 596-601 |
| 34 | mktPush (Market) | `|market move over 3 bars|·beta ≥ 0.5·sigma·√3`; its sign | 3 bars | 1 | 602-611 |
| 35 | rsLead (Market) | `rel = c/first open − 1 − beta·market since open`; `|rel| ≥ 1.2·sigma·√(i+1)`; its sign | session | 1 | 612-621 |
| 36 | eodMkt (Time of day) | Slot ≥ `closeSlot − 6`: `|market since open|·beta ≥ 0.6·sigma·√(i+1)`; its sign | session | 1 | 623-631 |
| 37 | eodLoser (Time of day) | Last 6 slots: an hour before the close (`closeSlot − 13`) the stock was ≤ −0.8 usual moves behind what the market explains (from yesterday's close) → +1 only | session | 1 | 632-637, 657-680 |
| 38 | eodWinner (Time of day) | Same measure ≥ +0.8 → −1 only | session | 1 | 638-643 |
| 39 | jumpDown (Reversal) | From bar 3: one-bar return ≤ −3.5 × the local sigma of the bar before → +1 only | 6 bars | 2 | 644-649 |
| 40 | jumpUp (Reversal) | One-bar return ≥ +3.5 × local sigma → −1 only | 6 bars | 2 | 650-655 |

Families (`FAMILIES`, `evidence.js:686`): Breakout 8, Trend 9, Pullback 2, Reversal 14, Volume 3, Market 2, Time of day 3
(sum 41 counts jumpDown/jumpUp once each; the list above is exactly 40 entries, `W = WITS.length`, `:681`).

**Labels** (`witnessRows` 721-738, `firstBarrier` 746-761, `outcomesOf` 793):

- 5- and 15-minute outcome `y = (close[i+h] − c)/c/(sigma·√h)` clipped ±8, only with no gap between the bars. "Rose" is
  `y ≥ 0.3`, "fell" is `y ≤ −0.3`; a move inside ±0.3 is neither.
- "Which comes first" (triple barrier): barriers at `±local sigma·√3` from the bar's close, a clock of 6 bars. `[1,0]` up first,
  `[0,1]` down first, `[0,0]` neither in 30 minutes; `null` (row dropped) when a bar touches both, a bar is missing, or the
  session ends before 6 bars with neither touched.

**The stacked model.** Inputs for one bar and one question: `[1, forecaster's call, 40 witnesses in the trend slots or in the
range slots]` (`inputsOf`, `:782-789`). The forecaster's call is its 5- or 15-minute prediction divided by `√h`, clipped ±2.5
(`forecasterOf`, `:776-779`); the "which comes first" question uses the 15-minute call (`server/evidence.js:275`).
Two ridge fits per question (target "rose" 0/1 and "fell" 0/1), intercept unpenalised, λ = 0.006 × total weight
(`fit`, `:852-864`). The competitor is the same fit with the first 2 inputs only — the forecaster alone (`dims = 2`).

**Calibration** (`evidence.js:873-912`): the raw linear score is cut into 25 bins over 0…1; each bin's frequency is
`(hits + base·25)/(n + 25)` and the bins are made non-decreasing by pooling adjacent violators (isotonic regression). A curve
needs ≥ 1500 weighted rows; without one the probability is `0.5·clamp(raw, 0, 1) + 0.5·base`, clamped to `[0.03, 0.9]`
(`probOf`, `:911`).

**The lean and its firmness** (`leanOf`, `:919-926`): for each side, with `p` its probability, `base` its usual rate and
`other` the opposite probability — "strong" when `p ≥ 0.5`; "clear" when `p ≥ max(1.2·base, base + 0.05)`; "slight" when
`p ≥ base + 0.02` and `p − other ≥ 0.04`. The side with the larger probability wins when it has a tier and its excess over its
base is at least the other's.

**Proof** (`evidence.js:935-1026`), counted between sessions, not bars:

- `adds = 1 − Brier(full)/Brier(forecaster alone)` on held-out bars (`addsOf`, `:1001`).
- The techniques are "on" at a horizon only when held-out bars ≥ 5000, `adds ≥ 0.001`, and
  `(ΣBrier0 − ΣBrier)/√(Σ over sessions of the per-session difference²) > 2` (`techniquesOn`, `:1006`).
- A firmness tier is "proven" when it leaned ≥ 1000 times on held-out bars, was right more than half the time, and
  `(right − n/2)/√(Σ over sessions (right − n/2)²) > 2` (`provenOf`, `:1008-1011`). "Right" means the sign of the outcome
  equals the side called (`evAdd`, `:955-962`); for "which comes first" a result of "neither" counts as wrong.

**Each technique's own record** (`evidence.js:1028-1090`): per technique and horizon, how often it spoke, how often the price
ended its way, and the mean move its way in usual moves, with a between-session standard error. Verdict: "thin" when it spoke
< 300 times or on < 20 sessions; "works" when `mean − 2.5·se > 0`; "backwards" when `mean + 2.5·se < 0`; else "none"
(`recordOf`, `:1083-1090`). The caller also keeps each technique's record separately in trend bars (`id@t`) and range bars
(`id@r`) (`server/evidence.js:349-355`).

**Live witnesses** (`liveWitnesses`, `evidence.js:1200-1295`). These have no fitted weight in this file; each is a reading
with a lean and fixed thresholds:

| id | +1 when (−1 mirror) | Line |
|---|---|---|
| book5 | 5-level book imbalance ≥ 0.25 (≤ −0.25) | 1207-1210 |
| bookAll | total buy share of the whole book ≥ 0.58 (≤ 0.42) | 1211-1214 |
| micro | micro-price edge ≥ 0.5 (≤ −0.5) | 1215 |
| wall | a bid wall (an offer wall → −1), as found by `flow.bookStats` | 1216 |
| press | order-flow pressure ≥ 30 (≤ −30) on a −100…+100 scale | 1220 |
| ofi | 5-minute order-flow imbalance ≥ 1 (≤ −1) average price levels | 1221 |
| delta | last-minute aggressor delta ≥ 20% (≤ −20%) of volume | 1222 |
| oi15 | "long build-up" or "short covering" → +1; "short build-up" or "long unwinding" → −1 | 1225-1228 |
| optBias | option-chain bias score ≥ 10 (≤ −10) | 1231 |
| optWall | heaviest put strike within 0.5% below and no call wall within 0.5% above → +1; the reverse → −1 | 1232-1239 |
| pin | expiry day only (`daysToExpiry ≤ 0.3`), from 1:00 PM: the strike with the most call + put open interest within 1% is ≥ 0.1% above → +1, ≥ 0.1% below → −1 | 1242-1253 |
| tide | the market tide label is "Rising" ("Falling") | 1257 |
| sector | sector index change − NIFTY change ≥ 0.4 points (≤ −0.4) | 1258-1261 |
| breadth | ≥ 6 sectors known: (up − down)/total ≥ 0.5 (≤ −0.5) | 1262-1265 |
| vix | India VIX change ≤ −5% → +1; ≥ +5% → −1 | 1266 |
| gift | GIFT NIFTY change − NIFTY change ≥ 0.2 (≤ −0.2) | 1267-1271 |
| sensex | never leans (state 0); text only | 1272 |
| bseBook | BSE 5-level imbalance ≥ 0.3 (≤ −0.3) | 1274-1279 |
| us | S&P 500 last session ≥ +0.6% (≤ −0.6%), only before 10:15 IST; afterwards 0 | 1284-1288 |
| asia | mean of Nikkei, Hang Seng, KOSPI ≥ +0.6% (≤ −0.6%) | 1289-1293 |

When `L.minute` is missing it defaults to 12:00 (`evidence.js:1203`), which silently disables the `us` lean and the `pin`
witness.

**Other outputs**: `levelsOf` (`:1095-1127`) lists 23 chart levels with distance in percent and in usual moves;
`indicatorsOf` (`:1130-1143`) the indicator values; `readNow` (`:1148-1165`) the witnesses speaking on the newest bar in
words; `settle` (`:1300-1315`) scores a kept call 5 and 15 minutes later and its barrier outcome.

**How it is trained and validated** (caller: `server/evidence.js:241-346`): the same 75% / 25% split by date; of the held-out
sessions every second **whole session** sets the calibration and the others give the numbers shown (`:253-255`, `:298-318`) —
whole sessions are never shared between the two halves, which is stricter than the forecaster's split. Held-out rows are
thinned by a stride so that at most `HELD_MAX` are kept (`:256-257`, `:280`). After measuring, the model is refitted on all
sessions and calibrated on every held-out row (`:320-326`). Each evening the new sessions are called with the model as it
stood, scored, and then learned (`server/evidence.js:370-436`).

**Leakage in the evidence desk's training.** The forecaster's call that enters the stack as input 1 comes from
`horizon.replay`, which uses the **current, fully fitted** forecaster weights (`server/horizon.js:724`), and those weights
were fitted on all stored sessions including the evidence desk's held-out quarter (`server/horizon.js:430-432`). So in the
evidence desk's training the forecaster's input is in-sample on every row: its weight in the stack and the "forecaster
alone" baseline are both measured with a forecaster that had already seen the outcomes. The same profile scaling issue as in
3.1 applies, because the rows and contexts come from the same replay.

### 3.4 The outlook grader — `server/market/calibrate.js` (111 lines)

Despite its name this file does **not** calibrate the horizon forecaster (that is done in `server/horizon.js`, see 3.1). It
is a walk-forward grade of the **daily next-session outlook** (`outlook.js`, 3.x below).

- For each stock and each of the last `lookback = 220` sessions (after `minHistory = 80` bars), `buildOutlook` is rebuilt from
  `daily.slice(0, i + 1)` — only candles up to that evening — and set against the next session's close-to-close move
  (`calibrate.js:46-58`). No look-ahead in this loop.
- Fewer than 60 graded rows → `{ available: false }` (`:60`).
- **By score**: seven buckets with edges ±8, ±22, ±40; each reports the share of next sessions that closed higher and the
  mean move (`:30-38`, `:62-65`).
- **Overall**: a "call" is `|score| ≥ 22`; hit when the sign matches a non-zero move; base rate of up-closes; mean signed move;
  t-statistic `mean/(sd/√n)` when n > 5 (`:68-81`).
- **By voice**: a component is "active" at `|vote| ≥ 0.3`; its edge is the mean next-day move in the direction voted, with the
  same t-statistic; verdict "has paid" at `t ≥ 2`, "has been wrong" at `t ≤ −2`, "too few to judge" under 30, else "noise so
  far"; suggested multiplier `1 + (clamp(1 + 0.25·t, 0.5, 1.5) − 1)·n/(n + 60)` (`:84-96`). The multiplier is shown, not
  applied (`:14-16`).
- The t-statistics treat every (stock, day) row as independent although all stocks of one day move together, so they overstate
  certainty (see 7d).
- **What is graded is not the outlook the user sees.** The loop calls `buildOutlook({ candles, forming: false })` with no `direction` and no `edge` (`calibrate.js:52`), so the graded lean has only six components (trend 1.5, momentum 1, session 1, drift 0.75, candles 0.5, stretch 1) and none of the two heaviest ones in the screen's outlook (research direction 2, measured odds 1.5, `outlook.js:31`, `:54-56`). The record is attached by `sentenceFor` (`:104-109`) to a lean that includes those two. The target is the next close against this close in percent (`calibrate.js:55`), not open-to-close, so the overnight gap is part of it.

### 3.5 Early calls — `server/market/ahead.js` (487 lines)

**Output.** Four yes/no probabilities for each of 4 horizons (5, 10, 15, 20 minutes: `AHEAD = [1,2,3,4]`, `ahead.js:29`), in two families (`SETS`, `:37-40`):
`run` = {`turn`, `go`} asked only when "a move is on", and `all` = {`big`, `calm`} asked on every bar. Each is stored as a probability, the stock's
"usual rate" of that event, a tier word, and a "proven" flag.

**Definitions** (units are "usual moves for that time", `ret = (close[i+h] − close[i]) / close[i] / sigma / √h`, `ahead.js:146`):
a move is on when `|r3| ≥ 0.8·√3` (`RUN_MIN`, `hasRun`, `:79-81`); its direction `d` is the sign of r3, else of r1, else of fromOpen, else +1 (`:74-76`).
`turn` = `d·ret ≤ −0.5`; `go` = `d·ret ≥ +0.5`; `big` = `|ret| ≥ 1.0`; `calm` = `|ret| ≤ 0.4` (`:30-33`, `:148-152`).

**Inputs** (`FEATURES`, 1 + 35 signed + 4 plain + 14 own = 54 values, `:63-70`). The forecaster's 35 directional inputs are multiplied by `d` ("aligned" to the move);
`vol, vnow, tOpen, tClose` are taken as they are; 14 inputs are the calls' own (`inputsOf`, `:87-110`): room ahead and behind the day's extreme
(`dHigh`/`dLow` by side), `|r1|`, `|vwap|`, `|z20|`, `lunch` (slots 33–50, 12:00–1:30 PM, `:158`), run length `min(streak,6)/6`, deceleration
`clip(d·(r1 − r3/3), 4)`, stretch `max(0, d·z20 − 1.5)`, near-extreme `max(0, 1 − ahead)`, effort `clip(max(0,vol)·|r1|, 6)`, quiet `max(0,−vnow)`, wide `max(0,vnow)`, `|m3|`.

**Fit.** Pooled ridge on 0/1 outcomes by sums (`Sums`, `:166-225`; `fit`, `:228-240`): `LAMBDA = 4e-3` times total weight on all inputs except the constant, needs `MIN_ROWS = 15,000`,
one weight vector per outcome. Calibration: 25 bins of the raw score; bin rate `(hits + base·25)/(n + 25)` then pooling adjacent violators; needs ≥ 1,500 counted examples,
else `0.5·clamp(raw,0,1) + 0.5·base` clamped `[0.03, 0.9]` (`:279-308`). Tiers (`tierOf`, `:318-324`): "likely" `p ≥ 0.5`; "raised" `p ≥ max(1.25·base, base + 0.05)`; "low" `p ≤ min(0.75·base, base − 0.05)`; else "usual".
**Proven** (`provenOf`, `:372-374`): ≥ 5,000 unseen examples and Brier skill `1 − SE/SE0 ≥ 0.004` against "always say the usual rate". Evidence keeps, per outcome, how often the called
(likely or raised) events really happened (`saidRate`) and the same for "low" (`:336-359`). `whyOf` (`:447-459`) names the three inputs with `|weight·value| ≥ 0.008` that moved a call most. `settle` (`:467-478`)
scores a kept call from the bar that ends `h` bars later.

**Where the data are split.** Not in this file. The training caller (`server/ahead.js`, other reader) feeds "unseen" sessions to `calAdd` and `evAdd`; this file only guarantees
`calAdd`/`evAdd` take the weights "as they stood" (`:253`, `:330-336`). The 4-bar no-gap rule (`rows[j].s − row.s !== h`, `:142`) drops rows without all four outcomes, and a row without a "run"
has no `turn`/`go` label (`:136`, `:147`). Deterministic. The inputs are the forecaster's, so they inherit its profile-scaling leakage (3.1).

### 3.6 Consensus blend — `server/market/consensus.js` (187 lines)

**Output.** For 5 and 15 minutes (`HZ = [1,3]`, `consensus.js:22`) a second forecast `blend = { z, pct, price, low, high, pUp }` beside the forecaster's own `solo`, a list of
contributions per input and a `proven` flag (`forecastOf`, `:129-145`).

**Inputs** (`inputsOf`, `:84-97`; units are `σ·√h`): `[1, z, e, a, bq]` — `z = clip(forecaster pct/(σ%·√h), 4)`; `e = clip(evidence pUp − pDown, 1)`; `a` = on a move,
`clip(dir·((go − usual go) − (turn − usual turn))·4, 1)`; `bq = clip((buyQty − sellQty)/(buyQty + sellQty), 1)` from the live quote (total quantities, not the top of the book).
**Model.** `ŷ = w·x` clipped ±4. Each horizon holds a 5×5 ridge matrix that starts at the prior `W0 = [0,1,0,0,0]` (the forecaster alone) with `LAMBDA = 60` checks' worth (`:26-27`, `:49-51`).
Every checked forecast `learn`s (`:151-176`): matrix and vector fade by `FADE = 0.9995`, add `x·xᵀ` and `x·y` (`y` clipped ±8), the prior's faded part is put back, re-solve, weights clipped ±3.
**Band** (`:129-141`): half-width of the forecaster's band, times `clamp(√(blend SE / solo SE), 0.7, 1.3)` once ≥ 50 checks, times `clamp(volMult, 0.85, 1.2)` from the early calls' big/calm readings
(`volMultOf`, `:179-185`); `pUp = Φ(z / max(sd, 0.2))` with `sd = half/1.0364/s`.
**Proof** (`provenOf`, `:102-109`): ≥ 150 checks over ≥ 5 sessions, blend mean absolute miss ≤ forecaster's × 0.98 and blend direction rate ≥ forecaster's − 0.01 (a "direction" counts only when both
the call and the outcome are ≥ 0.1 usual moves, `DIR_MIN`, `:169`). Until proven the screen leads with the forecaster. Deterministic and in-memory; the stored model is written by the caller. Each check scores the blend and the forecaster on the same forecast, so
that comparison is out-of-sample by construction (the weight at forecast time is used, `server/consensus.js` is the caller, not read).

### 3.7 Refiner — `server/market/refine.js` (370 lines)

A second stage after the blend; with no record it changes nothing. Five parts, each with its own proof.

1. **Residual model** (`:35-37`, `:152-170`, `:270-295`): 7 inputs `[1, micro, queue, zl·spread, zl·ln(volRatio), buildup, setupLean]`; `micro = clip((microprice − mid)/price·100/s, 2)`, `queue = clip((bidQty − askQty)/(sum), 1)` (best level only),
   spread in usual moves clamped `[0,2]`, volatility ratio from an exponentially weighted mean of squared 5-minute log returns (`RV_LAMBDA = 0.85`, ratio clamped `[0.1,10]`, `volRatio` `:125-140`; needs ≥ 3 bars). Ridge `LAMBDA = 80` pulling toward zero weights, `FADE = 0.9995`, weights clipped ±2, correction `adds = clip(w·x, 1.5)`, `zr = clip(zl + adds, 4)`. Leads only when `meanProven` (`:181-188`): ≥ 150 checks, ≥ 5 sessions, abs miss ≤ 0.98 × the leader's, direction ≥ leader − 0.01.
2. **Conformal band** (`:172-178`, `:296-314`): the list of the last 500 misses (`KEEP_SCORES`) divided by the day's volatility scale `scaleOf = clamp(√ratio, 0.6, 2.5)`; the band half is the `⌈(n+1)q⌉`-th smallest where `q = 1 − alpha` (`alpha` starts at 0.3 and moves `α ← α + 0.005·(0.3 − missed)`, clamped `[0.03, 0.7]`; this is adaptive conformal inference). Needs ≥ 60 scores. `TARGET = 0.7`.
3. **Multi-day band** (`conf2`, `:315-332`): same with the miss divided by the multi-day volatility scale from `volmodel.scaleFor`.
4. **Choosing a band** (`confProven` `:191-200`, `bandChoice` `:207-222`): a band is proven when it has ≥ 150 checks, ≥ 5 sessions and either its coverage is at least 0.02 closer to 0.70 than the old band's, or both are close (new within 0.03, old within 0.05) and the new is ≥ 3% narrower, or its coverage is within 0.03 and its interval score (`2·half + (2/0.3)·max(0, miss − half)`) is ≤ 0.98 × the old. "multi" beats "today" only if its score is ≥ 2% better and its coverage is no more than 0.01 worse.
5. **Off-form alarm** (`:333-348`): Page-Hinkley on each check's miss: `S += miss − usual − 0.2·usual`, alarm when `n ≥ 20` and `S − min(S) > 15·usual`; `usual` follows slowly (`+0.002·(miss − usual)`). Resets at the start of each new date; per horizon, not across stocks (the header says "across every stock" but the state is stored per horizon, `:102`, `:335`; the caller feeds all stocks into the same model so in effect it is market-wide, inferred from `server/refine.js` not read).

Output (`forecastOf`, `:234-264`): `{ zr, zShown, half, pUp = Φ(zShown/max(half/1.0364, 0.2)), leads: { mean, band, bandBy }, offForm, adds, contributions }`. Deterministic.
`learn` mutates the model in place and is an online procedure: each check was made before its outcome, so the record is walk-forward.

### 3.8 Volatility model — `server/market/volmodel.js` (262 lines)

**Output.** Per stock a ratio of next-session variance to its usual (HAR-RV in logs), plus a 75-slot intraday pattern, and `scaleFor`, the volatility scale for the next `h` bars given today's bars.
**HAR inputs** (`harInputs`, `:116-125`): from day index ≥ 21, `u` = mean variance of the last 40 days; `[1, ln(v_t/u), ln(mean last 5/u), ln(mean last 22/u), market's ln(day/usual)]`, each clamped ±3; target `ln(v_{t+1}/u)` clamped ±4.
**Fit** (`fitVolModel`, `:132-221`): needs ≥ 3 stocks of ≥ 30 sessions; pooled ridge `LAMBDA = 10` on the four non-constant inputs; fitted on dates ≤ the 75th-percentile date, judged on later dates against "the stock's mean" and "same as yesterday" (`skill = 1 − SE_har/SE_usual`); then refitted on all rows. Forecast `ratio = clamp(exp(ly + resVar/2), 0.25, 6)`.
**Intraday pattern** (`seasonFrom`, `:94-111`): per slot mean of `min(r²/usual, 50)` over the last 120 sessions, slots with < 30 samples borrow a neighbour, 1-2-1 smoothing, normalised to mean 1, clamped `[0.3, 5]`.
**During the session** (`scaleFor`, `:231-252`): `day = (12·prior + Σ min(r²/(σ²·season), 25)) / (12 + n)`; `share` = mean season of the next `h` slots; `scale = clamp(√(day·share), 0.5, 3)`. `priorFor` accepts a stored forecast only when made from a session within 7 days (`:255-260`).
**Look-ahead check.** The held-out score is honest in time (fit on the older 75%). The day's `u` uses 40 days up to and including day t (known at the close), correct for a next-day forecast. The seasonal pattern and `forecasts` use all sessions, which is legal live. Deterministic.

### 3.9 Edge engine (the Advisor's "measured odds") — `server/market/edge.js` (546 lines)

**What it outputs.** For one stock, two kinds of paper trade — `swing` (hold up to 10 sessions, long and short) and `day` (open to close) — each with today's analog-day odds, a walk-forward record, a grade A/B/C and a plan in prices (`read`, `edge.js:460-544`). It is the only engine in this scope with a per-stock, costed, walk-forward trade record.

**Inputs.** The stock's daily bars and the NIFTY index's daily bars (`prepare`, `:95-179`). Per day i (from `WARMUP = 260` bars on) a 13-number state: 12 known at the close — `(close−EMA20)/ATR/1.5`, `(close−EMA50)/ATR/2.5`, 10-day slope of EMA50 `/ATR/1.5`, `(RSI14−50)/15`, 5-day move `/ATR/2`, place in the 20-day range, volume against the 20-day mean (`ln/0.5`), ATR% percentile over 252 days, close location in the day's bar, NIFTY trend `(idx−EMA20)/ATR/1.5`, 20-day relative strength against the index, place in the 52-week range — each clipped ±3; the 13th is the next open's gap in ATRs (`/0.5`), used only by the day kind (`:153-175`).

**Outcome by fixed rules, in R after costs** (`outcome`, `:63-91`, kinds `:44-47`). Swing: enter at the next open, stop 1.5 ATR away, target 2.25 ATR (1.5R), exit at the close of session 10; a gap through a level fills at the open; stop and target in one bar counts as the stop; cost 0.25% of entry. Day: enter at the open, stop 0.6 ATR, otherwise out at the close, cost 0.1%. The R is `(exit − entry)/risk − cost/risk`.

**Odds.** For today the nearest `K = 50` past days (squared Euclidean distance on the state, `POOL = 220` nearest candidates, then thinned to those at least `spread` sessions apart: 5 for swing, 2 for day, `:232-261`), counted only among days whose outcome was already known (`maxJ = t − horizon`, `:399`). At least 25 usable analogs (`MIN_ANALOGS`). It returns win share `p`, a Wilson lower bound at one standard error, mean R `e` and `eLo = e − sd/√n` (`odds`, `:264-285`). A reading "fires" when `eLo > 0` (`:405`, `:488`).

**Walk-forward record** (`modelSteps` `:385-414`, `record` `:308-379`). From day `WARMUP + 250 + horizon`, for every past day the same question is asked using only earlier days; each fire is traded on paper one at a time (a new trade only after the previous one's exit, `:337-339`). Reported per side: trades, win %, mean R, t-statistic `mean/(sd/√n)`, profit factor, maximum drawdown in R, the last 500 bars apart, a "take every day" baseline and a calibration table (4 buckets of predicted win share).
**Grade** (`gradeOf`, `:442-453`, `PROOF` `:42`): A = fires today, ≥ 40 trades, t ≥ 2.5, mean R > 0.05 and the recent 500 bars not negative (when ≥ 8 recent trades); B = ≥ 25 trades, t ≥ 1.5, mean R > 0; otherwise C. The comment at `:39-42` states the t of 2.5 was chosen because many stocks and four tests are run. The headline `best` is a graded day trade first, then swing long (a swing short is never the headline; a graded swing short only creates the `warning` text, `:528-542`).
**Honesty checks.** This is genuinely walk-forward on the prices, and the record is the out-of-sample record. Weaknesses: the 50 analogs and the proof thresholds are fixed by hand, not by held-out data; the grade thresholds are applied to the same record that is displayed; the day kind's costs are 0.1% flat with no slippage model; the record is per stock with no multiple-testing correction beyond the stricter t. Deterministic. `buildModelAsync` yields to the event loop every 120 test days (`:423-431`).

### 3.10 Direction lenses — `server/market/direction.js` (282 lines)

One call per stock from eight "lenses" over the research data sheet. Each lens scores −100…+100 (rounded and clamped, `settle`, `:35-39`) and is "bullish" at ≥ 20, "bearish" at ≤ −20. Weights (`:57-217`): long-term owner 1.2 (above/below 200-day ±35, long-term stance ±35, 52-week position ≥ 70% +15 / ≤ 25% −15, drawdown below −25% −15); trend follower 1.2 (swing stance ±45, EMA20 vs EMA50 ±20, then × 1.2 when ADX ≥ 25 and × 0.6 when < 18); momentum 0.9 (RSI bands ±30 / ±10, MACD histogram ±25, 20-day ROC beyond ±3% ±20); measured odds 1.5 (grade A ±70, B ±45 of the best edge reading's side; a downside edge warning −40); habits 0.7 (1-year trend ±30, breakout follow-through ≥ 60% +15 / ≤ 40% −15 with ≥ 5 breakouts); market 0.8 (tide score clamped ±60); knowledge base 0.6 when it has a vote (`situation.check` vote × 60, `:172-190`); risk and the value-investor lens weigh 0 (the value lens is permanently "not available").
**Score** = weighted mean over available lenses with weight > 0 (`:220-227`). Agreement = largest of bulls and bears over lenses used. Confidence `= clamp(|score|·(0.5 + agreement/2) − riskPenalty, 0, 100)` where the penalty adds 15 for ATR% > 4, 10 when resistance is within 0.6 ATR, 15 when turnover < ₹5 Cr (`:195-215`, `:228`).
**Call** (`:233-238`): `score ≥ 35 and confidence ≥ 35` → "buy" only if the measured-odds lens is bullish, else "watch"; `score ≥ 15` → watch; `≤ −35` avoid; `≤ −15` caution; else no-trade; a watch with score ≥ 35 caps confidence at 55. **Plan** for buy/watch (`:242-264`): entry, stop `min(support − 0.25 ATR, entry − 0.8 ATR)` or `entry − 1.5 ATR`, up to two resistance targets above `entry + 0.5·risk` else `entry + 2·risk`; a reward-to-risk below 1.5 caps confidence at 40 and turns a buy into a watch. Deterministic; no measured accuracy of its own (the odds lens carries the only forward-tested part). The `situation` import is inside a try block (`:173-189`), so a failure only marks the lens unavailable.

### 3.11 Desk verdict — `server/market/verdict.js` (450 lines)

**Output** (`buildVerdict`, `:128-448`): a swing plan (long-only), an intraday plan (long and short triggers), a price ladder, movement figures, the live "day" call from `intraday.liveCall` (another reader's file), and the long-term view.
**Score.** Composite = weighted mean of the daily technical score `a.score.value` (weight 0.5, from `analyze()`, other reader), the weekly trend (0.3, ±100 by 10/30-week EMA state, needs ≥ 32 weekly bars, `:44-58`) and the intraday picture (0.2, VWAP side + opening-range side + 9/21 EMA side, ≥ 2 points = up, `:72-111`) (`:157-160`). Direction: ≥ +25 bullish, ≤ −25 bearish (`:161`), but a bullish call needs a daily score ≥ +15 and a bearish one ≤ −15, else it is neutral with a "lean" note (`DAILY_MIN = 15`, `:32`, `:165-168`).
**Conviction** = |composite| + 15 when ≥ 2 frames all agree − 15 per opposing frame − 10 for ADX < 18 − 20 stale data − 15 for a previous close mismatch − 10 each when within 2% of a circuit; clamped 0–100; 0 when neutral; labels High ≥ 65, Medium ≥ 40, Low (`:173-229`).
**Guards.** No verdict when a live price is more than 30% from the last saved close (a split or bonus, `:143-148`), when ATR is missing, or when daily data are short.
**Plans.** Swing entry = active setup's entry, else `max(day high, last) + 0.05`; stop = setup's stop, or support − 0.25 ATR within 0.4–2.5 ATR below, else entry − 1.5 ATR; targets 1R, 2R, 3R (`:238-273`). Intraday: triggers at the opening-range high/low (first 3 bars) or the last session's high/low ± 0.05; stop = half an ATR; targets are pivot R1–R3 / S1–S3 beyond 0.2 ATR, else 0.5 and 1 ATR, with targets past the circuit (±0.2%) removed (`:297-349`). Pivots from the last completed session through `indicators.pivots` (`:232`).
Deterministic. It is a rules summary with no measured accuracy: "conviction" is described as agreement, not probability (`:9-12`).

### 3.12 Next-session outlook — `server/market/outlook.js` (225 lines)

**Output** (`buildOutlook`, `:39-223`): lean word up/down/sideways, score, confidence, agreement, a call "long-bias" / "short-bias" / "neutral", the day's expected range, the gap profile, pivots and two plans plus four or fewer if-then scenarios.
**Components** (`W`, `:31`; each votes −1…+1): direction 2 (the `direction.js` score / 100, only when passed in), trend 1.5 (close vs EMA20 ±0.35, EMA50 ±0.3, EMA20 vs EMA50 ±0.15, EMA200 ±0.2), odds 1.5 (the edge engine's swing forward-1-day up share: `clamp((upPct − 50)/25, ±1) × clamp(|avg%|/0.3 + 0.4, 0.4, 1)`), momentum 1 (RSI, its 3-day change, MACD histogram and its 2-day change), session 1 (close position and body, scaled by relative volume clamped 0.6–1.8 ÷ 1.2), drift 0.75 (3-day change ÷ (1.8·ATR)), candles 0.5, stretch 1 (mean-reversion: beyond ±2.5 ATR from EMA20 or RSI ≥ 80 / ≤ 20).
**Lean** = weighted mean × 100; `agreement` = share of weight voting the same side with |vote| ≥ 0.1; `confidence = clamp(agreement·(min(|score|,50)/50)·0.5 + agreement·0.5, 0, 100)`. A "strong" call needs |score| ≥ 22, agreement ≥ 60 and no "split" gate (opposing weight ≥ 80% of agreeing weight) (`:121-133`). Range = last close ± 0.6 ATR tilted by `score/100·0.12·ATR`. Gap profile uses the last 60 gaps (needs ≥ 20), a "big" gap is ≥ 0.5% and "filled" when the day's low/high reached the previous close.
Measured accuracy: graded by `calibrate.js` (3.4), see 5.4 for exactly how.

### 3.13 Long-term view — `server/market/longterm.js` (187 lines)

Needs ≥ 260 daily bars. Seven checks (`:102-108`): price above 200-day EMA; 50-day EMA above 200-day; 200-day EMA higher than 63 bars ago; 10-week EMA above the 30-week; price within 25% of the 52-week high; 12-month return positive; ahead of the index over 12 months. Trend is "up" when price is above the 200-day EMA and ≥ 70% of checks pass, "down" when below and ≤ 30%, else "mixed" (`:112`). Also CAGR for 3 and 5 years and since the start, the 40-week average line and zone. Deterministic, trend and price only; `toWeekly` and `weekStart` are shared with `verdict.js`. No accuracy measure.

### 3.14 Scenario playbook — `server/market/scenarios.js` (292 lines)

Not a predictor: it turns an intraday plan (`plan` from `intraplan.js`) into machine-checkable "if X then Y" scenarios and watches them live.
- **Regime** (`regimeOf`, `:48-82`; needs ≥ 60 daily bars): `er` = Kaufman efficiency ratio over 20 sessions; ATR% rank over 120 sessions; Bollinger-width rank over 120. `squeeze` when width rank ≤ 15; `volatile` when ATR rank ≥ 85; `trending-up`/`down` when `er ≥ 0.35` and close/EMA20/EMA50 are stacked (overrides the others); else `range`. Each kind carries three advice sentences.
- **Script** (`scriptFor`, `:87-102`): seven fixed time windows 08:45–15:30 with stock habits spliced in when present.
- **Scenarios** (`buildScenarios`, `:126-240`): `break-long`/`break-short` (trigger: level = plan entry, after 09:30, before 14:45, hold 2 minutes), `orb-up`/`orb-down` (opening-range break, after 09:30, before 14:30, hold 1 minute; made only when `dayRs` is known), advice cards for an expected gap (|gap| ≥ max(0.8%, 1.5 × the forecast open's half-band %)), squeeze, option call/put wall, events, and "Nifty turns against you". **Size factor** starts at the event factor, × 0.75 in a volatile regime, × 0.6 against the lean, × 0.6 against a trending regime, and is **0** when the side's replayed record has ≥ 8 sessions and negative average R (`:136-158`), never above 1.
- **Opening-range plan** (`orbPlan`, `:109-118`): stop = the far side of the range clamped to `[max(0.1, 0.15·dayRs), 0.5·dayRs]`, targets at 1.5× and 2.5× that distance.
- **Live state** (`evaluate`, `:250-281`): "waiting" before the window, "expired" after, "invalid" when price is through the stop or the opening range is wider than half a normal day, "armed", "late" when more than half a risk beyond the level, "breaking", "triggered" once the last `hold` completed 1-minute bars all closed beyond the level. `openingRange` (`:284-290`) = high/low of 1-minute bars 9:15 to 9:29, needs ≥ 10 bars.
Deterministic; the clock is a parameter. The stated "measured" numbers come from the caller's replayed record (`rec`), not computed here.

### 3.15 Knowledge checks — `server/market/situation.js` (698 lines)

Turns the knowledge base (3.31) into 30 rule checks on one stock's readings. Each check returns a note `{ stance: for | against | caution | info, side, text, weight, counts }` (`CHECKS`, `:58-386`; `check`, `:395-431`). Only checks flagged `counts` and directional move the **vote**; the rest are shown but never counted so that no reading already scored by an engine is counted twice. Counted checks (default weight 1 unless noted): `vwap-stretch` 1.5 (≥ 2 ATR or ≥ 2.5% from VWAP, "against" that side), `rsi-context` (RSI ≥ 70 with ADX ≥ 25 and +DI over −DI → "for" long at weight 0.5; RSI ≥ 70 with ADX < 20 → "against" long; mirror for ≤ 30), `break-volume` 1.5 (break of the opening range or the 20-day high/low on ≥ 1.5× volume "for", < 0.8× "against"), `gap` (|gap| ≥ 1.5%: after 30 minutes holds "for", fades "against"), `climax` (relative volume ≥ 3 and ≥ 2.5 ATR from VWAP → against the chase), `chase` (≥ +3% and at ≥ 85% of the day's range "against" long; mirror), `leader` (market ≤ −20 and stock +1 point ahead and up → "for" long), `price-band` 2 (within 2% of a circuit "against" the side that is capped). **Vote** `= clamp((Σ long weights − Σ short weights)/3, −1, 1)`, `null` when nothing counted (`:409-418`). Time constants are minutes after 9:15: midday 135–255, last entry 330 (`:41-43`). Non-voting checks include VWAP side (±0.15%), ADX regime (< 18 caution, ≥ 25 trend), opening range, time of day (first 15 minutes, 11:30–13:30, after 14:45), round numbers (within 0.12%), squeeze, NR7/inside day, CPR width (≤ 0.25% narrow, ≥ 0.8% wide), higher time frame, trend template, 52-week location, market tide (|score| ≥ 40), India VIX (≥ 20 caution, ≤ 11 calm), volatility, liquidity (< ₹50 Cr), costs (first target < 0.35% away), reward-to-risk (< 1.45), company events.
Adapters turn each producer's shape into the "facts" the checks read: `fromScan`, `fromPick`, `fromDaily`, `fromVerdict`, `fromBrief`, `marketOf`, `merge` (`:486-684`); `forAi` builds the text block given to AI requests with up to 2,400 characters of the full rules (`:461-482`; `forVerdict` uses 1,800); `forSide`, `brief` shape the output. Deterministic; each check is run inside try/catch (`:400-404`). The checks' texts are textbook rules; **none is validated here**. The file itself says measured records outrank them (`:23-24`).

### 3.16 Intraday plan — `server/market/intraplan.js` (700 lines)

**Output** (`buildIntradayPlan`, `:231-697`): for the next (or current) session, one decision `kind` = `long` | `short` | `orb` | `wait` | `avoid` with reasons for and against, a checklist and a strength 0–100, plus an expected open, an expected range, a level ladder, the stock's measured intraday habits and a replayed record of the plan's own rules.
**Inputs.** ≥ 60 daily bars; past 5-minute bars (sessions with ≥ 60 of 75 bars, the last 150 that also have a daily bar at index > 41, `:273-277`); the outlook (`outlook.js`, 3.12); NIFTY daily bars; GIFT NIFTY or the world forecast or the learned opening forecast (`openfc`, 3.26) as the overnight cue; the option chain; the Social Media news summary.
**The plan's rules** (`plansFor`, `:81-105`; the same function draws tomorrow's plan and replays every past one): normal day range = median of the last 20 daily ranges in percent (`dayRange`, `:62-70`); buffer `max(0.05, 0.03·range)`; long entry = `max(prev high, pivot) + buffer`; stop = entry minus `clamp(entry − max(pivot, prev low), 0.3·range, 0.5·range)`; target 1 = the first pivot resistance paying between 1.2× and 3× the risk, else 1.5×; target 2 = next resistance 0.5 risk beyond, else 2.5×. Short is the mirror. **Opening-range plan** (`orbPlan`, `:158-173`): trigger = 9:15–9:30 high/low ± `max(0.05, 0.02·range)`, stop distance = the range's height clamped `[0.15, 0.5]·range`, targets 1.5× and 2.5×.
**Replay of a session** (`play`, `:113-150`): entry only from 9:30 and before 15:00 (`LAST_ENTRY`), fill at `max(entry, bar open)` for a long; a bar that triggers and touches the stop is a loss; target counted only from the bar after the entry; out at the open of the bar at or after the broker's square-off (`session.exitHmFor`, 3:10 PM since 3 Aug 2026, else 3:15 PM) or the last close. Cost = `costPct%` of the fill (default 0.1) divided by the risk. The R is `(move − cost)/risk`. When both sides trigger on the same bar, the day is skipped (`firstOf`, `:176-182`).
**Record** (`:281-425`): for each session the plan is made from daily bars up to the evening before only (`dayRange(done, s.i − 1)`, `plansFor(done[s.i − 1], …)`), and the chart-only lean is `buildOutlook` on 260 daily bars up to that evening (`chartLean`, `:210-214`). Reported for "followed the lean" (long after an up chart, short after a down chart), "both" (whichever side triggers first), and the opening-range plan: trades, win rate, average R, t, profit factor, share by target/stop/time; verdict "too few to judge" (< 8), "held up" (avg > 0 and t ≥ 2), "positive, not proven", "did not pay" (`stats`, `:184-197`).
**Habits** (`:282-413`): median range and the 20th/80th percentile, opening-range break share and whether it held, share of days with the high or low in the first hour (before 10:15), trend days (close in the top or bottom fifth of the range), VWAP side at 10:15 equals side at close, gap fill (gaps ≥ 0.3%, need ≥ 5), open-drive share. Odds: after chart leans of ≥ +22, ≤ −22 or between (`LEAN_AT`), how often the next session closed up, over the last 250 sessions (`:247-262`).
**Opening estimate** (`:428-487`): beta of the stock's open gap on NIFTY's gap over 250 sessions (≥ 40 pairs, clamped 0–3), gap spread = residual standard deviation. Expected gap = the learned opening forecast when present, else `beta × cue` (cue = world forecast, else GIFT change, only when the market is shut), else 0. Band half-width `max(spread, 0.15)%`, or 0.5% without data.
**The decision** (`:588-619`): `avoid` when costs would take > 45% of the planned risk; `long`/`short` when the outlook gives a side, the chart does not disagree and the side's record is not poor (≥ 8 trades with negative average R); `orb` when that record is poor or there is no side but the opening-range record is reliable (≥ 8 trades, average ≥ 0.05R) and the first break held ≥ 55% of the time; else `wait`. If the expected open is already beyond the trigger by half the risk, the call downgrades to `orb` or `wait` when even the lower edge of the band is beyond it. Strength `= 0.5·outlook agreement + 0.5·recEff`, where `recEff = 50·(1−w) + clamp(50 + 120·avgR, 0, 100)·w`, `w = min(1, trades/20)`, minus 10 for gap risk plus an option tilt of ±8 (`:622-632`). Deterministic; the clock enters only through the `forming` flag and the caller's date.
**Look-ahead check.** The record is genuinely walk-forward in what the plan reads. The habits and the "odds" tables are computed over all of the 150 sessions including recent ones and are descriptive. The rules were fixed by hand, so the record is effectively out-of-sample for the rule choice (no tuning loop is visible in this file).

### 3.17 Intraday set-up detector and its backtest — `server/market/setups.js` (454 lines)

**Output.** `detect(P, i)` returns, for the 5-minute bar that just closed, a list of `{ id, side, entry (that close), stop, target, risk, rr, quality, why }`; `backtest(bars)` trades them by fixed rules and `summarize` groups the trades.
**Twelve set-ups** (`NAMES` `:59-72`; detectors `:244-353`), all after 9:30 (`FROM = 570`) and before 14:45 (`TO = 885`), except `orb5` which may fire from 9:20; every one needs the previous bar to be in the same session:
`orb` (close beyond the 9:15–9:30 range, prior close inside, on VWAP's side, relative volume ≥ 1.2, range not wider than 1.2 × the average of the last 10 session ranges), `vwap-pullback` (uptrend EMA9 > EMA21, ≥ 6 of the last 8 closes above VWAP, low within 0.25 ATR of VWAP, closes up above VWAP), `vwap-reclaim` (≥ 6 of 8 below and none above, then a close back above on volume ≥ 1.2), `pd-break` (close beyond yesterday's high/low, volume ≥ 1.2, VWAP side), `gap-go` (gap ≥ max(0.75%, half the daily range%), held, breaks the opening range before 10:30), `gap-fade` (gap ≥ max(1%, 0.6 of the daily range%) that falls back through the open and VWAP before 11:00; target = yesterday's close when 1R–3R away), `squeeze-break` (Bollinger width of the previous bar ≤ 1.1 × the minimum of the last 40 bars and a close outside the bands on volume ≥ 1.3), `trend-pullback` (a 2 ATR move then a 2–5 bar shallow pullback above EMA21 and a turn), `vwap-fade` (2.5 ATR from VWAP, RSI ≥ 78 or ≤ 22, reversal bar; target VWAP), and three added "from published research": `orb5` (first 5-minute bar on ≥ 1.5× usual volume broken in its own direction before 10:30, stop a tenth of the average daily range, target 3R), `noise-break` (at each half-hour mark, beyond the larger of open/yesterday's close by the stock's own average distance from the open at that minute over the prior ≤ 14 sessions, ≥ 4 needed; 3R), `cpr-break` (CPR narrower than 10% of yesterday's range and the first close beyond both CPR and opening range before noon, volume ≥ 1.2).
**Stop and target** (`add`, `:218-242`): the stop is kept between 0.25 and 1.6 ATR away (< 0.25 becomes 0.4 ATR); target 1.5R unless the set-up gives 3R or a natural level. **Quality** (0.35–1.0) = 0.35 + 0.15·clamp(relative volume − 1, 0, 2) + 0.15 with the trend + 0.15 in the morning window (9:20–11:30 or 13:30–14:30) + 0.1 on VWAP's side.
**Backtest rules** (`backtest`, `:366-414`): enter at the NEXT bar's open (so entering on the signal bar's close is not assumed); if the open is through the stop there is no trade; target recomputed as `entry ± rr·risk` from the actual fill; per bar the stop is tested first, then the target, then the session exit (`exitMinFor(date)`, 3:15 PM or 3:10 PM since August 2026, closing at that bar's close); one trade per (day, set-up, side); position = `floor(₹1 lakh/entry)` shares; costs from a function handed in by `server/setuplab.js` or a rough 0.05% of each leg's turnover. R = `(gross − cost)/(risk·qty)`. **Honesty:** the detectors read only bars up to i (volume baselines, noise and range baselines use earlier sessions only: `:141-146`, `:172-178`); the first session in the data is skipped (`P.sess[i] < 1`). The target's R is taken from the signal's `rr` but a natural fade target is computed against the signal-bar close, not the next open, so its realised R-multiple drifts slightly. The measured record is out-of-sample only in the sense that the rules were fixed by hand; any later choice to promote or demote a set-up from this record (`edgeFactor`, `:449-452`: `clamp(avgR/0.25, ±1) × n/(n+60)`, needs n ≥ 30) uses the same trades, so it is in-sample for that choice.

### 3.18 Trade setup (market-level readings and lean) — `server/market/setup.js` (213 lines)

Fifteen morning readings of the Indian market computed from Kite and NSE public data, plus a market lean. Pure functions: `pivots` (classic floor-trader pivots from one session's high/low/close, `:33-37`), `keyLevels` (index pivots, nearest supports/resistances, option walls), `optionSide` (most OI, OI added, OI shed per side), `buildups` (the four price-versus-open-interest quadrants over all F&O stocks; **breadth** = `(long build-up + 0.5·short covering − short build-up − 0.5·long unwinding)` over their sum, `:98-100`), `flowsOf` (FII/DII from the NSE report), `banOf` (the F&O ban list parsed from NSE's text), `stockTags` (per-stock build-up and the refiner's input `sign × clamp(|OI change%|/5, 0.2, 1)`), `linesOf`.
**The lean** (`setupLean`, `:139-177`): votes −1…+1 with weights: NIFTY against its pivot 1.2 (`(spot − pivot)/((R1 − S1)/2) × 0.8`), BANKNIFTY against its pivot 0.6, option chain 1.5 (`chain bias score/60`), India VIX 0.8 (`−change%/6`), funds flow 0.9 (`(FII + 0.5·DII)/4000` in ₹ crore), build-up breadth 1.3 (needs ≥ 20 stocks). The sum is divided by `max(Σ weights, 0.6 × 6.3)` so a few readings cannot give a strong lean. Label: ≥ 30 Bullish, ≥ 12 Mildly bullish, ≤ −30 Bearish, ≤ −12 Mildly bearish, else Neutral; "Too few readings yet" under 3 votes. Scored against NIFTY by the caller (`server/setup.js`, other reader). Deterministic.

### 3.19 Daily swing strategies — `server/market/strategies.js` (292 lines)

Seven long-only rule sets on daily bars (`STRATEGIES`, `:74-243`). A setup "triggers" on bar i only when every condition is true on that bar's close, and not before bar 200 (`WARMUP`, `:248-255`). Each has an initial stop and an exit rule used by `backtest.js` (3.23).

| id | Entry conditions (all true) | Stop | Exit |
|---|---|---|---|
| trend_pullback | close > EMA200; EMA50 > EMA200; low ≤ 1.005×EMA20 within the last 3 bars; close > EMA20; close > yesterday's high; RSI14 < 70 | lowest low of 3 bars − 0.5 ATR | close < EMA50 |
| breakout_55 | close > highest high of the previous 55 bars; volume ≥ 1.5× its 20-day mean; close > EMA200; close in the top half of the day's range | close − 2 ATR | close < previous 20-day low |
| momentum_macd | MACD histogram crosses from ≤ 0 to > 0; RSI14 > 50; close > EMA50; EMA50 > EMA200 | close − 2 ATR | histogram < 0 and close < EMA20 |
| supertrend_flip | Supertrend(10, 3) flips to bullish today; close > EMA200 | min(Supertrend line, close − 1.5 ATR) | Supertrend bearish |
| golden_cross | SMA50 crosses above SMA200 today; close > SMA200 | close − 3 ATR | SMA50 < SMA200 |
| rsi2_dip | close > SMA200; RSI(2) < 10; close < SMA5 (max hold 10 bars) | close − 3 ATR | close > SMA5 |
| squeeze_breakout | Bollinger width ≤ 1.1× its 120-bar minimum on any of the last 5 bars; close > upper band; volume > 20-day mean; close > EMA50 | min(middle band, close − 1.5 ATR) | close < middle band |

`bearishEvents` (`:261-290`) lists warning flags only (close below EMA200, death cross, Supertrend flip, MACD cross down, 20-day low break, RSI falling out of 70, a heavy-volume sell-off of ≥ 3% on ≥ 2× volume). The file asserts that none is a prediction (`:11-12`); there are no weights. Deterministic.

### 3.20 Morning call — `server/market/morning.js` (702 lines)

**Output** (`predict`, `:504-534`): for one stock at checkpoint k (0 = the open, 1–5 = after 5 to 25 minutes, so calls at 9:15, 9:20, 9:25, 9:30, 9:35, 9:40) seven numbers in units of the stock's daily range (ATR): `c15` (close 15 minutes later), `c45` (close at 9:45), `u45`/`d45` (high/low reached before 9:45), `cD` (close of the day), `uD`/`dD` (day's high/low from now), the 70% band of the 9:45 price, and the measured chance of a rise at 15 minutes, at 9:45 and at the day's close. Targets are defined in `targetsOf` (`:219-245`) and clipped ±8.
**Inputs** (23): 11 "daily" values from the previous sessions (`contextOf`, `:111-159`: ATR% from 14 days; last day's move; close location; range; 5-day and 20-day trend divided by √5 and √20; distance to the 20-day EMA, to the 20-day high and low; log of last volume over the mean of 20; the last hour's move), 4 "opening" values (gap in ATR, a squashed gap square, the market's gap in ATR, the stock's gap minus the market's) and 8 "session" values from the first k bars (move from the open, high, low, position in the range, volume against the first minutes' average, VWAP distance, market move since its open, move times the gap's sign) (`:36-41`, `featuresOf` `:171-212`). Each is clipped ±6 (ATR% ±12).
**Training** (`rowsFrom` `:264-318`, `fit` `:352-394`, `train` `:411-477`): rows from the robot's stored year of 5-minute bars for the NIFTY 100, one row per stock per session per checkpoint (needs ≥ 21 prior sessions and a full aligned opening half-hour, `alignedOpening`); ridge with `lambda = 30` on standardised inputs, one fit per checkpoint and target (Cholesky solve); `m < F·4` rows returns null. **"The market" in training** is the median over all stocks that morning of the gap and of the move since the open (pass 1, `:266-288`). **Validation:** dates are sorted, the oldest 80% fit and the newest 20% test (`valShare = 0.2`, `:411-415`); the test reports, per target, `mae`, the naive `base` (mean absolute deviation from the train mean), `skill = 1 − mae/base`, the 15th and 85th percentile of the residual (so the stated band is a 70% band), and for the three directional targets the direction hit rate when the call was at least 0.05 ATR (`dir.rate`; rows with y = 0 are skipped; `share` = fraction called) and a 6-bin calibration table of the share of rises (`calibrate`, `:483-492`; needs ≥ 180 pairs). The final fit then uses all sessions. `probUp` returns `(ups+5)/(n+10)` of the bin the prediction falls in.
**Soft correction** (`softFrom`, `:544-588`): five inputs with no stored history (futures OI build-up, pre-open order imbalance, setup lean, world lean, order book) are fitted by ridge (`lambda = 25`) to what the model missed on the desk's own scored calls; switched on only when a fit on even-numbered sessions improves the odd ones, and vice versa, by ≥ 2% of the mean absolute error each (`:580-584`); needs ≥ 100 scored calls over ≥ 10 sessions. The correction is added to `c45` and `cD` (and half to `c15`).
**Fallbacks.** `ruleLean` (`:613-634`) is a hand-weighted vote (market gap 1, trend 0.8, last close in range 0.5, futures build-up 1.2, setup lean 0.8, world lean 0.8, pre-open orders 1, move since open 1.5, VWAP side 1, market since open 1, order book 0.6; divided by `max(Σ weights, 4)`, side when |score| ≥ 0.2) for when no model exists, and carries no probability; `ownHabits` (`:596-607`) gives the stock's median first-45-minute and day excursions in ATR from ≥ 8 sessions.
**Look-ahead and consistency.** Context is built from sessions strictly before the day (`sums.slice(i−60, i)`, `:301`). The time split is honest. Three things to note: (1) the market's gap and move in training are medians over this universe (NIFTY 100 stocks), while live they are GIFT NIFTY's expected gap and then NIFTY's own auction price (header `:15-17`), so the live input has a different definition from the one it was trained on; (2) the calibration bins and the stated band are computed on the same newest-20% sessions that give the skill, so those two are not independent of the skill figure; (3) the median market series uses every stock's bars of the day including test-day outcomes only up to the checkpoint (`mk.mv[k − 1]`), which is causal. Deterministic.

### 3.21 Opening-price forecast — `server/market/openfc.js` (411 lines)

**Output** (`forecastOpen`, `:196-259`): the expected opening gap in percent from yesterday's close, the predicted price on the ₹0.05 tick, a band, four expert estimates, their blend weights, the stock's bias, a tilt from soft evidence, and `usualMissPct`. No input/output here; `server/open-forecast.js` (another reader) gathers cues and runs the schedule.
**The four experts** (`:206-219`): `flat` = 0 (opens at the previous close); `index` = `alpha + beta × cue`, a regression of the stock's open gap on NIFTY's open gap over its last ≤ 250 sessions, needs ≥ 30 pairs else alpha 0, beta 1 (`fitIndex`, `:98-111`; beta shrunk `(n·beta + 20)/(n + 20)`, clamped 0–3; alpha shrunk by `n/(n+60)`, clamped ±0.3); `pattern` = a ridge regression (`lambda = 6`, standardised) of the gap on [index gap, yesterday's return, yesterday's close location in range, yesterday's own gap, the index's yesterday return] over ≤ 250 sessions, needs ≥ 60 (`fitPattern`, `:142-157`); `signals` = the best of pattern or index plus `tiltK × tilt × ownSd` where the tilt is the weighted mean of chart 1, research 1.5, options 1, news 0.7 (each −100…+100 scaled to ±1) times `min(1, Σ weights/2.5)` (`tiltOf`, `:165-180`; `TILT_K = 0.25`). Sessions with a gap beyond ±8% are dropped from training (`GAP_CAP`, `:51`, `:66`).
**The blend** (`:221-233`): weights start at `PRIOR = {flat 0.06, index 0.34, pattern 0.4, signals 0.2}`, are floored at 0.02, renormalised over the experts that could speak, then the learned per-stock bias is added and the gap is clamped ±8%. The index cue is first debiased by the cue's own measured bias (`cueBias`, `:203`). The band half-width = `1.04 × sd × bandScale` where `sd` is the pattern fit's residual spread, else the index fit's, floored at 0.12%, and with no cue the stock's own gap spread if wider (`:235-239`).
**Learning** (`learnFrom`, `:299-395`), from scored past forecasts: cue bias = mean cue error of the last 30 index records × `n/(n+6)`, clamped ±0.4; expert weights = softmax of `−(mae − best)/0.12` over the last 200 stock records mixed with the prior as `(n·learned + 15·prior)/(n + 15)` (needs ≥ 5 records per expert and ≥ 2 experts); per-stock bias from the last 20 records `mean × n/(n+6)`, clamped ±0.6, measured before its own bias was added; `bandScale` = 70th percentile of `|miss|/halfRaw` shrunk `(n·q + 20)/(n + 20)`, clamped 0.6–2.5, needs ≥ 15; `tiltK` from the regression of the residual on the tilt, clamped 0–0.8. **Scores kept:** mean miss, the miss of "flat", `betterPct = 1 − mae/flatMae`, share inside the band, direction hit rate (forecast ≥ 0.1% and actual ≥ 0.05%), earlier-half versus later-half miss.
**`walkForward`** (`:265-291`): for each of the last 120 sessions refit on the 250 before it and score the open **given the index's real gap** (so it measures the stock's part only, as the header says); a fixed 55/45 mix of pattern and index. The record in `learnFrom` is the live record (the cue then is the real cue). Deterministic.

### 3.22 Top 10 picks — `server/market/picks.js` (452 lines)

**Output.** For each stock a long and a short score (points with reasons), a side (the larger), `score = clamp(round(1.15 × max side), 0, 99)`, `margin = |L − S|`, a "clear" flag (`margin ≥ MIN_MARGIN = 8`), reasons, counter-reasons, tags and, after the second pass, a plan (`score`, `finish`, `:151-338`).
**First pass points** (`score`, `:151-252`): trend +14 (above all three of EMA20/50/200; +7 above two including the 20) and the mirror short; 20-day EMA slope ±0.3% a week ±5; relative strength against NIFTY over 20 sessions ±3 points ±10 or ±1.5 ±5; close through the 20-day high on ≥ 1.5× volume +10, near the high (≤ 1%, above EMA20) +7, mirror short; within 2% of the 52-week high/low +5; NR7 +4 both sides, inside day +3; volume ≥ 1.8× closing in the top (bottom) 30% ±6; RSI ≥ 75 long −6, ≤ 25 short −6; daily range 1–4% +6 both, < 0.8% −10, > 5% −6; excluded outright when the range is < 0.6% or turnover < ₹20 Cr (−8 both when < ₹50 Cr). Live (only when the session is trading): move against NIFTY ≥ 1 point ±8, VWAP ±0.2% ±6, top/bottom quarter of the day's range ±4, volume so far ≥ 1.5× usual (time-scaled by minutes/375, floor 5%) +6 on the move's side, a gap ≥ 1.5% holding +5 / fading −5. Context: world forecast `clamp(|score| × (0.1 firm | 0.06), 0, 8)`, market tide (|score| ≥ 20) `× 0.06` up to 6, sector vs NIFTY ±0.8 ±5, news sentiment ±0.3 ±3 (6 when high impact). Knowledge-base notes that count are added as `±round(3 × weight)` (`:236-248`, which skips `gap` and a "for" break-volume to avoid double counting).
**Second pass** (`deepen`, `:256-314`; applied to the best 20): daily verdict direction `+round(4 + 6 × conviction)`; the live call +10; measured-odds grade A +12 / B +7 for a day trade; intraday plan +10 (4 each side for the opening-range break; "avoid" excludes the stock); Live Pulse ≥ 30 or ≤ −30 +8.
**Selection** (`rank`, `:341-354`): clear and not excluded, sorted by score then margin, at most 3 per sector, default 10.
**Measured accuracy** (`scoreList`, `:360-387`; `record`, `:390-419`): each pick from the OPEN to the CLOSE in its direction; hit = positive move; reported against the universe's average open-to-close move with the same side mix (`edgePct`); a hit rate by reason tag with ≥ 3 samples. These are the same-day picks scored the same session, so they are walk-forward (a list is stored before the session). Note a pick's entry in the score is the day's open, which is not a price a trader could always get; the score ignores costs.

### 3.23 Stocks of the Day — `server/market/daypicks.js` (757 lines)

**Output.** For a stock at a bar: a long or short call with a transparent rule score 0–100 (`rules`, `:308-390`), a plan (entry, stop, two targets at 1.5R and 2.5R, a "wall" level, exit by 3:10 PM), a level ladder, a measured outcome after the fact and, when a learned model is trusted, a probability the call makes money after costs. `server/daypicks.js` (other reader) runs it over the NIFTY 500.
**Same code live and in training.** `readAt` reads one bar of `analyse()`'s arrays (`:100-152`, `:179-245`) both live and in the replay, so a replayed decision uses exactly the readings a live one would (the header's "no train/serve skew", `:6-7`).
**Eligibility** (`eligible`, `:249-260`): price ≥ ₹50, 20-day average turnover ≥ ₹50 Cr, ATR ≥ 1.5% of price, some price action (|move from open| ≥ 0.3 ATR, or a 15-minute burst ≥ 1 five-minute-move × √3, or range ≥ 0.6 of a usual day, or a gap ≥ half an ATR), relative volume ≥ 1.0 when known, and not at a circuit. **Rule score** per side (`rules`): 15-minute momentum ≥ 1 usual move +14 (≥ 0.5 +8, ≤ −0.7 −10); day move ≥ 0.5 ATR +10 (≥ 0.25 +5); strength against the market ≥ 1% +8 (≥ 0.4% +4); VWAP side ±0.1% +8 / −10; relative volume ≥ 2 +12, ≥ 1.3 +7, < 0.8 −8; 15-minute volume surge ≥ 1.8× +6; range ≥ 0.8 of a usual day +6; opening-range break +8; yesterday's high/low +7; 20-day break +5; MACD above signal and widening +7 / against −5; RSI beyond 80/20 −8, ≥ 55 (≤ 45) +6; ADX ≥ 25 with ±DI +7; daily trend ±; stretched far from VWAP −8; live-only: futures build-up +8 (+4 for covering/unwinding) or −6, order book share ≥ 58% / ≤ 42% +4, news ±3 to 8, high delivery +3. A weight `factors[id]` from the learner may scale a positive item (`:317-318`). A call needs a rule score ≥ `MIN_CALL = 45` and a margin of ≥ `MIN_MARGIN = 12` over the other side (`:32-33`; the margin is applied by the caller).
**Plan** (`planFor`, `:447-472`): risk = `clamp(1.6 × the stock's own 5-minute ATR, 0.35%, 1.8% of price)`, replaced by the distance to the last 6-bar swing when that lies within 0.8–1.4 of the risk; targets 1.5R and 2.5R.
**Outcome** (`outcome`, `:480-526`): from the bars after the call; the stop first when one bar holds both; at 3:10 PM the call closes at that bar's close; `netR = grossR − (0.08% × entry)/risk` (`COST_PCT`). **The fill is assumed at the decision price (the decision bar's close), not at the next open** — the call is a snapshot of the latest tick live, so replay and live agree with each other but both are optimistic about the fill compared with `setups.js`, which enters at the next open.
**Replay** (`replayStock`, `:558-601`): for each stored session of a stock, at the 11 decision bars `DECIDE = [6, 9, 12, 18, 24, 30, 36, 42, 48, 54, 60]` (9:45 to 2:15 PM), read the stock with daily stats from **earlier sessions only** and the usual volume from the 10 earlier sessions; the session joins the history only after it is read (`:585-598`, "no peeking"); the market proxy at a decision is the average over all replayed stocks of the move at that date and slot (`addToMarket`, `marketAt`, `:530-552`). A sample is kept when the stock is eligible and the rule score ≥ `minScore` (30).
**Learner** (`fitStart`, `fitEpoch`, `fitModel`, `predict`, `:605-661`): a 26-input logistic regression of "win after costs", Adam (`lr 0.05`, L2 0.02), full batch, inputs standardised; `evaluate` (`:694-719`) on sessions the model never saw (the caller holds back the newest quarter): at each (date, slot) the model's top 3 against the rules' top 3 among stocks with rule score ≥ 35, plus a 7-bin calibration table; **proven** only if the model's top picks number ≥ 100 and their average net R beats the rules' by more than 0.03R and is above 0. Bands for display: Strong 70+, Clear 55–69, Fair 45–54, Weak.
**Honesty.** Walk-forward in time. The remaining optimism is in the assumptions: a fill at the decision price with a 0.08% cost, the stop/target ordering rule that is cautious, and the market proxy using only the NIFTY 100 stored stocks while live picks come from NIFTY 500 (the learned weights apply to a different universe than the one trained on, inferred from the caller not read). The model is only trusted on the test; the choice of `MIN_CALL`, `minScore` and the eligibility thresholds is hand-set. Deterministic.

### 3.24 Daily backtester — `server/market/backtest.js` (188 lines)

`runBacktest(candles, strategy, { costPct = 0.3 })` runs one `STRATEGIES` entry (3.19) over a stock's daily bars from bar 200 (`WARMUP`) on, one position at a time, fully invested, no leverage (`:30-115`). **Rules:** a signal on bar i's close becomes an order at bar i+1's open (a signal is dropped if the open is at or below the stop); the stop is tested against each bar's low and a gap through it fills at the open; the strategy's exit (or `maxHold`) is judged on the close and executed at the next open; if a bar could trigger both, the stop wins; the whole round trip pays `costPct` once as `(1 + gross)(1 − cost) − 1`. Statistics (`summarise`, `:117-186`): win rate, average win/loss, payoff, expectancy per trade, profit factor, worst losing streak, total return, CAGR, maximum drawdown of the marked-to-market equity, exposure, and **buy-and-hold over the same window** (not charged any cost although the comment says it pays one, `:142`). Reliability label: ≥ 30 trades "reasonable", ≥ 15 "thin", else "too few trades to trust". **Honesty:** no look-ahead in the loop (next-open execution is explicit); it is an in-sample description of how a fixed rule behaved on this stock's history. The rules were not tuned in this file, but a user may pick the best-looking of seven strategies on one stock, which is a selection effect not corrected for. Deterministic.

### 3.25 Day replay — `server/market/replay.js` (284 lines)

`replayDay` / `replayDayAsync` (`:220-241`) asks `verdict.buildVerdict` at the close of every 5-minute bar of a session, with only bars so far (`bars.slice(0, i + 1)`), a quote made from them and the daily analysis as at the previous close, and follows each fresh "LONG in play" or "SHORT in play" call (`call.state`) forward. **Trade rules** (`:101-150`): entry at **that bar's close**, stop = the call's stop, target = its first target; a trade already open lives through each bar first: square-off at the open of the bar at or after the day's broker exit (`exitHmFor`), then the stop (a gap fills at the open, a bar touching both counts as the stop), then the 1R target; the opposite call closes it at the close ("flip"); one trade at a time. Cost = `costPct` (default 0.1%) of the entry over the risk. `combine` (`:248-282`) merges many stocks into one running R curve and a "deepest dip". It is explicitly "not a record of anything traded" and omits the live tick stream and order book (header `:19-22`). **Honesty:** entering at the close of the bar that produced the call is optimistic; no per-bar volume or spread effects; daily context is as of the previous close (correct); the live call may use `market`, `micro`, `fast` inputs that the replay does not pass (`buildVerdict` is called without them, `:115`), so the replay is of the daily-and-5-minute part of the call only. Deterministic ("the same bars always give the same answer").

### 3.26 Knowledge base — `server/market/knowledge.js` (316 lines) and `server/market/kb/*.js` (1,297 lines in five files)

Static text, no computation. `knowledge.js` holds nine hand-written "essentials" topics (`TOPICS`, `:15-119`: honest odds, NSE session, costs, risk, time of day, regime, selection, execution, discipline) and `SETUP_NOTES` (`:122-135`, one paragraph per coded set-up in 3.17, with an "avoid" sentence). The five `kb/` files are arrays of topic objects `{ id, area, title, keys, rules[] }`: `market.js` 18 topics (Indian market structure, session, settlement, bands, segments, F&O rules, margin, orders, charges, tax, disclosures, corporate actions, indices, data, macro, sectors, fundamentals), `technical.js` 25 (indicators, price action, levels, pivots, candles, patterns, gaps, volume, open interest, profiles, order flow, timeframes), `method.js` 13 (styles, strategies, day types, news, sizing, expectancy, stops, pyramiding, psychology, routine, testing), `masters.js` 13 (documented methods of named traders and investors), `craft.js` 30 (options, futures, microstructure, calendar, hacks, quant and systems, investing, global links, India lists, other schools). With the essentials and one "coded set-ups" topic the encyclopedia has 109 topics (`ALL`, `knowledge.js:192-195`).
**Selectors.** `relevant(ctx, maxChars = 3500)` (`:146-185`) picks topics by tags and by words in the question (regular expressions on cost, risk, selection, execution, regime, structure), puts the set-ups in play first, then the honest odds and time, and drops whole topics when the length is used (a topic that does not fit keeps its first rule). `search(query, { limit = 5 })` (`:207-234`) scores topics: +8 for a two-word phrase found in keys or title, +4 per word in the title, +3 in the keys, +1 in the body; needs ≥ 3. `searchText` (`:237-250`) fits results into 5,000 characters. `packFor(feature)` (`:279-299`) builds, once per feature, a pack of at most 1,800 characters from the `PACKS` table (`:254-274`, 19 AI features, each with 3–5 topic ids, the first two rules of each); ten features also get a rule text about weighing knowledge checks (`CHECKS_FEATURES`, `:303`). `all()` feeds the knowledge page.
**Content check.** The text is the maintainers' summary of public practice, with dates ("at the time of writing", "late 2025"), and holds numbers that go stale: STT rates (October 2024), tax rates (July 2024 Budget), "about ₹80 per ₹1 lakh" intraday round trip, SEBI study figures (7 in 10 intraday traders lose; 9 in 10 F&O traders over three years), "MIS square-off 3:15–3:20 PM" (`knowledge.js:33`, `kb/market.js`), "Pre-open ... matched 9:08–9:12" and "closing price = VWAP of last 30 minutes" with a post-closing session at 3:40–4:00 PM. The code elsewhere uses 3:10/3:12 PM since 3 Aug 2026 (`market/session.js`), so these lines are partly out of date against the code's own session table (see 7d). None of this text is verified against an external source here.

## 4. Interfaces

**Not applicable in the usual sense.** Every file in this scope is a library of pure functions. Verified by grep over all 31 files:
no `app.get/post`, no `express`, no `setInterval`/`setTimeout`, no `fs`, no `process.env`, no collection name and no SSE topic.
What this area exposes is therefore its function API (the "Key exports" column in section 2). Where the callers (other readers' files) wire it up, as far as the
importer names show (inferred from the grep in section 2, not read):

| Engine | Driven by (schedule, storage and routes live there) |
|---|---|
| `horizon`, `boost` | `server/horizon.js` (training from stored sessions, evening `learnDays`, live forecast; STRIDE 2, 75/25 date split) |
| `evidence`, `ahead`, `consensus`, `refine`, `volmodel` | `server/evidence.js`, `server/ahead.js`, `server/consensus.js` (the last one runs `refine` and `volmodel`) |
| `morning`, `openfc` | `server/morning.js`, `server/open-forecast.js` |
| `edge`, `verdict`, `outlook`, `longterm`, `intraplan`, `replay`, `backtest`, `strategies` | `server/market/service.js` |
| `calibrate`, `scenarios` | `server/autopilot.js` |
| `setup`, `setups` | `server/setup.js`; `server/market/scan.js` and `server/setuplab.js` |
| `picks`, `daypicks` | `server/picks.js`, `server/daypicks.js` |
| `direction`, `situation`, `knowledge`, `kb/` | `server/ai/*` (ensemble, research, coach, copilot, brains, tradeai), `server/scanner.js`, `server/app.js` (search route) |

Environment variables read in scope: none. Files and collections read or written in scope: none. Live topics published in scope: none.

## 5. Calculations, indicators, signals, scores and predictions

### 5.1 Engine-by-engine summary: output, inputs, how the call is formed, determinism, and what measures its accuracy

"OOS" means out-of-sample (judged on data not used to fit that number). "Hit" is the definition used by the engine's own record.

| Engine | Output | Inputs | How the final call or score is formed | Deterministic | Measured accuracy and how |
|---|---|---|---|---|---|
| Horizon forecaster (3.1) | Close at 5/10/15/20/30 min; high/low reach at 15/20/30; `pUp`, band | 41 inputs + constant from the bar's price, volume, VWAP, RSI, market, prior days | Ridge champion of 5 candidates (+ time-of-day experts, + stock scale, + trees) → `mu`; `pUp = Φ(mu/sd)`; grade A ≥ 0.70, B ≥ 0.62, C ≥ 0.55 | Yes | Per horizon: direction hit rate (y = 0 counts as a miss), skill vs "no move", band coverage (70% target), hit rate by stated probability. 75/25 split by date; choices on `pick` half, numbers from `judge` half (3.1). Look-ahead: profile scale uses all sessions (7d). Plus a live record scored by `settle` and `verdictOf` |
| Boosted trees (3.2) | Additive correction on the 11 targets | Same inputs + slot + regime | Depth-3 trees on residuals; on only when cut ≥ 1% on pick half and > 0 on judge half | Yes (seeded 2026 / 7) | "cut %" on the judge half, same date split; not retrained nightly |
| Evidence desk (3.3) | P(rose), P(fell) at 5 and 15 min and "which first" (30 min); lean tier; per-technique record | Forecaster call + 40 witnesses in trend or range slots | Stacked ridge → isotonic calibration → `leanOf` tiers | Yes | Brier skill vs forecaster alone on held-out whole sessions; "adds ≥ 0.001 and session-clustered t > 2"; tiers proven at ≥ 1000 calls and clustered z > 2. Right = outcome sign equals side called (any non-zero move) |
| Early calls (3.5) | P(turn), P(go), P(big), P(calm) at 5–20 min | Forecaster inputs turned to the move's side + 14 own | Ridge on 0/1 → isotonic calibration → tier | Yes | Brier skill vs "always the usual rate" ≥ 0.004 on ≥ 5000 unseen examples ("proven"); what followed "raised/likely" calls |
| Consensus blend (3.6) | Blended 5/15-min level + band | z, evidence edge, early-call edge, book imbalance | `ŷ = w·x`, ridge pulled to forecaster-alone prior | Yes | Each check scores blend and forecaster on the same forecast: mean abs miss and direction rate; lead only after ≥ 150 checks, ≥ 5 sessions, ≥ 2% less miss |
| Refiner (3.7) | Corrected centre, conformal band, off-form flag | micro-price, queue, spread, vol ratio, build-up, setup lean | Residual ridge, conformal quantile band, Page-Hinkley | Yes | Same proof gates per part; band coverage against stated 70% and an interval score |
| Volatility model (3.8) | Next-session variance ratio, slot pattern, band scale | Daily variances, market's day | HAR-RV ridge in logs; seasonal; Bayesian blend with today's bars | Yes | Newest-quarter MSE vs "usual" and "yesterday" (`judge.skill`) |
| Edge (3.9) | Analog-day odds, grade, plan, headline | 13 daily state features, NIFTY | 50 nearest days → `eLo = mean − se`; fires when > 0; grade on walk-forward record | Yes | Daily walk-forward from day 510; trades one at a time; mean R after costs, t, win %, recent 500 bars, baseline |
| Direction (3.10) | buy / watch / no-trade / caution / avoid + plan | Research sheet, edge, profile, market tide, knowledge vote | Weighted mean of 8 lens scores; conditions on odds lens | Yes | None of its own |
| Verdict (3.11) | Bullish / bearish / neutral, conviction, plans, ladder | Daily analysis, weekly, intraday picture, quote | 0.5 daily score + 0.3 weekly + 0.2 intraday; neutral unless daily score ≥ ±15 | Yes | None of its own (`replay` can replay the live part) |
| Outlook (3.12) | Next-session lean, call, range, plans | Direction, edge odds, daily indicators | Weighted vote of 8 components; strong needs ±22, 60% agreement, no split | Yes | `calibrate` grades a six-component version (3.4) |
| Long-term (3.13) | Trend up/down/mixed, CAGR | 260+ daily bars | 7 yes/no checks, ≥ 70% / ≤ 30% | Yes | None |
| Scenarios (3.14) | Regime, scenarios, live trigger state | Intraday plan, regime, events | Rules; size factor | Yes | Uses plan's replayed record only |
| Knowledge checks (3.15) | Notes and a −1…+1 vote | Facts from scan/pick/daily/verdict | Counted notes only; `(Σlong − Σshort)/3` | Yes | None (textbook) |
| Intraday plan (3.16) | long / short / orb / wait / avoid + record | Outlook, 5-min history, cues | Rules on outlook side and replayed record | Yes | Walk-forward replay of its own rules on ≤ 150 sessions, R after 0.1% cost |
| Set-ups (3.17) | Signals; backtest trades | 5-min bars | Fixed conditions; next-open entry | Yes | Backtest R after costs, by set-up, side and time window |
| Trade setup (3.18) | Market lean −100…+100 | Pivots, option chain, VIX, flows, breadth | Weighted vote / max(Σw, 3.78) | Yes | Scored against NIFTY by the caller (not read) |
| Daily strategies + backtest (3.19, 3.24) | Trigger, stop, exit; equity stats | Daily bars | Rule conjunctions | Yes | Backtest with next-open fills, 0.3% cost, buy-and-hold comparison |
| Morning call (3.20) | Seven ATR-unit targets, band, P(up) | Prior sessions, gap, session so far | Ridge per checkpoint and target; soft correction | Yes (given `now`) | Newest 20% of sessions: MAE vs naive, skill, direction rate (≥ 0.05 ATR calls), calibration table |
| Open forecast (3.21) | Gap %, price, band | Index cue, own history, soft scores | Blend of 4 experts with learned weights | Yes (given `now`) | Live scored record: MAE vs "flat", band coverage, direction rate; `walkForward` with the real index gap |
| Top 10 (3.22) | Ranked picks with points | Daily and live features, context, engines | Max of long and short points × 1.15 | Yes | `scoreList`: open-to-close move in the pick's direction vs the universe; by reason |
| Stocks of the Day (3.23) | Calls with rule score and optional logistic probability | 5-min indicators, stats, context | Rule points; learner only if proven | Yes | Replay on stored year; newest quarter top-3 model vs rules (≥ 100, > 0.03R better, > 0) |
| Replay (3.25) | Call changes and simulated trades for one day | Day's bars, daily analysis | `buildVerdict` at each bar | Yes | One-day R; not a proof |

### 5.2 Weights and thresholds that are hand-set (a reader's quick reference)

Hand-set numbers decide: horizon grades 0.70/0.62/0.55 (`horizon.js:927`); evidence tiers and proof gates (`evidence.js:919-926`, `:1006-1011`); every lens weight in `direction.js`
(1.2, 1.2, 0.9, 1.5, 0.7, 0.8, 0.6); verdict 0.5/0.3/0.2 and ±25 and ±15 (`verdict.js:157-168`, `:32`); outlook weights 2, 1.5, 1.5, 1, 1, 0.75, 0.5, 1 and ±22 / 60% (`outlook.js:31`, `:131-133`); trade setup weights 1.2, 0.6, 1.5, 0.8, 0.9, 1.3 and divisor 3.78 (`setup.js:30`, `:171`); picks points (`picks.js:161-231`); daypicks points, `MIN_CALL 45`, `MIN_MARGIN 12` (`daypicks.js:32-33`, `:308-390`); intraplan thresholds (`:595-619`); setups conditions (`setups.js:244-353`). **Fitted by regression, not in source:** all horizon, evidence, ahead, consensus, refine, morning, volmodel weights, and the open forecast's expert weights.

### 5.3 Determinism, time handling and look-ahead

**Determinism.** Same inputs give the same output in all 31 files. No random numbers (the booster uses a seeded Park–Miller generator, `boost.js:38-41`). Floating-point sums are accumulated in a fixed order, but stored sufficient statistics are rounded to 5–6 decimals when saved (`horizon.js:532`, `ahead.js:212`), so a model rebuilt from saved sums can differ in the last digits from one built in one run. `Date.now()` is used only as an argument default (`morning.js:411`, `openfc.js:299`).
**IST versus UTC.** Bars carry millisecond times or ISO strings. IST is added as a fixed 5.5 h and UTC fields are read (`horizon.js:83-89`, `daypicks.js:42-47`, `morning.js:52-61`, `setups.js:52-56`), so results do not depend on the server's time zone; `intraplan.js` and `replay.js` read the `HH:MM` text of the bar's string (`intraplan.js:48-49`, `replay.js:47`), which assumes the string is already in IST (inferred: format `+0530`).
**Session handling.** 75 five-minute slots from 9:15 (`horizon.js:32`); closing slot configurable between 60 and 75 for the closing-auction rule (`horizon.js:78`); square-off minute read from `market/session.js` in `intraplan`, `setups`, `replay`; fixed `SQUARE_MIN = 15:10` in `daypicks.js:29`. Not handled in this folder: holidays (`intraplan.nextWeekday` skips only weekends, `intraplan.js:202-207`); expiry-day effects except the `pin` witness (`evidence.js:1242-1253`); circuit limits are used in `verdict` (targets removed beyond ±0.2% of the band) and `daypicks.eligible` but nothing models a locked stock's untradeable fill; the pre-open 9:00–9:08 session is outside these models except `morning.js` and `openfc.js` which forecast its price.
**Look-ahead and leakage found** (full list with `path:line` in 7d): profile scale from the whole history in horizon training; in-sample forecaster input to the evidence desk; different "market" definitions between training and live in `horizon` and `morning`; the outlook grader grades a different outlook than the one shown; fills assumed at the signal bar's close in `daypicks` and `replay`. Not found: any input read from a bar after the prediction bar in `horizon.dayRows`, `evidence.prep`, `ahead.aheadRows`, `setups.prep/detect`, `daypicks.readAt`, `morning.contextOf/featuresOf`; the backtests (`edge`, `backtest`, `setups`) all enter at a later open and settle ambiguity against the trade.
**Survivorship.** The training universe is the current NIFTY 100 stored history (inferred from `morning.js:11`, `horizon.js:3-4`): stocks that left the index are not in it, and stocks that joined carry only their stored sessions. Daily histories are as stored now, so a split or bonus can distort old bars; `verdict` refuses a live price more than 30% from the last close (`verdict.js:143`) but no other engine checks.

## 6. External dependencies

- **npm packages:** none are imported by any file in scope (verified: the only `require` targets are other repository files, `./indicators`, `./session`, `./options`, `./intraday`, `./knowledge`, `./situation`, `./boost`, `./horizon`).
- **Repository files outside scope that these modules require:** `server/market/indicators.js` (EMA, RSI, ATR, ADX, MACD, Bollinger, Supertrend, pivots, candle patterns), `server/market/session.js` (square-off minute per day), `server/market/options.js` (`buildup`), `server/market/intraday.js` (`liveCall`, `barStart`).
- **Third-party endpoints:** none called here.
- **Environment variables:** none read here.
- **Published research cited in comments** (implemented, not imported): Stoikov micro-price, Corsi HAR-RV, Andersen–Bollerslev intraday periodicity, Lei et al. split conformal, Gibbs–Candès adaptive conformal, Page–Hinkley, Gneiting–Raftery interval score, Zarattini–Barbon–Aziz opening-range and noise-area papers, Gao–Han–Li–Zhou intraday momentum, Heston–Korajczyk–Sadka time-of-day, Friedman and LightGBM boosting. These are claims in comments; the code measures each on NSE data before using it.

## 7. Observations for later phases

Nothing here was acted on. "verified" means I read the lines cited; "suspected" means inferred or not fully traced.

### (a) Dead or unused code

- `situation.forSide` is exported and defined (`situation.js:434`) but no file other than `situation.js` mentions it (grep of `server` and `src`). verified
- `replay.SQUARE_OFF = "15:15"` (`replay.js:31`) is exported "for whoever imports it" and nothing imports it (grep). verified
- `horizon.HNAME` (`horizon.js:814`) exported, not referenced elsewhere (grep). verified
- `edge.buildModel` (sync, `edge.js:416`) has no non-test caller in `server` (grep for `buildModel(` returns only `edge.js`; `buildModelAsync` is the live path). suspected (tests were excluded from the grep)
- `volmodel.dayVariance`, `longterm.cagr`, `refine.intervalScore` are exported but used only inside their own file (grep). verified
- `setups.EXIT = 915` (`setups.js:42`) is exported and described as the old square-off minute; the code uses `exitOf(date)` instead. verified
- `direction.js` always emits a "Value investor" lens with `available: false` and weight 0 (`direction.js:217`); it can never contribute. verified
- `evidence.js` witness `sensex` never leans (state 0, `:1272`); it adds text only. verified
- `calibrate.js` multipliers are computed and returned but "not applied" by design (`calibrate.js:14-16`). verified

### (b) Duplicated and overlapping logic

**Code duplicated verbatim or nearly:**

| What | Where |
|---|---|
| Normal CDF `phi` | `horizon.js:93`, `consensus.js:41`, `refine.js:62` (two different approximations: Abramowitz–Stegun 7.1.26 on erf vs the 26.2.17 polynomial) |
| Gaussian-elimination `solve` | `horizon.js:549`, `consensus.js:58`, `refine.js:69`, `volmodel.js:34`, `openfc.js:116`; `morning.js:323` uses Cholesky; `ahead.js` and `evidence.js` call `H.solve` |
| Pooled-adjacent-violators calibration curve `calCurve` | `evidence.js:887`, `ahead.js:279` (identical logic, 25 bins, prior 25) |
| Sufficient-statistics class `Sums`/`Stats` | `horizon.js:487`, `evidence.js:798`, `ahead.js:166` |
| Equal-weight "market" series from stocks | `horizon.js:183` and an inline copy at `server/horizon.js:301-322` (per the earlier draft) |
| Classic floor pivots | `indicators.pivots` (used by `verdict.js:232`, `intraplan.js:82`, `outlook.js:136`, `daypicks.js:406`) and `setup.js:33` |
| EMA / RSI | own copies in `picks.js:40-64` and `scenarios.js:29` beside `indicators.js` |
| Time-of-day gates | `LAST_ENTRY` 14:45 (`situation.js:43`, `setups.js:40`), 15:00 (`intraplan.js:53`), 14:30/14:45 (`scenarios.js:170,191`), decision bars to 2:15 PM (`daypicks.js:34`); knowledge text "after 2:45 PM" |
| Session minutes | `exitMinFor` from `session.js` in three files and a fixed `15:10` in `daypicks.js:29` |

**Engines that produce a similar thing (what differs):**

1. *A 5-to-15-minute direction call for one stock.*
   - `horizon.js`: a point forecast and `pUp = Φ(mu/sd)` for 5/10/15/20/30 min, ridge on 41 inputs, grade A/B/C by `max(pUp, 1−pUp)`; the word the screen shows.
   - `evidence.js`: probabilities of "rose by ≥ 0.3 usual moves" and "fell by ≥ 0.3" (a flat move is neither) at 5 and 15 min plus "which barrier first in 30 min"; stacked ridge on the forecaster's call and 40 technique states, isotonic-calibrated, tier strong/clear/slight, gated by proof.
   - `consensus.js`: a re-weighted mix of the forecaster, the evidence edge, the early-call edge and the book imbalance; leads only when proven.
   - `refine.js`: a correction of the consensus by micro-price, queue, volatility and build-up, plus its own `pUp` from a conformal band; leads only when proven.
   - `ahead.js`: not direction: turn, carry-on, big, quiet.
   - `intraday.liveCall` (not in scope) and the "Live Pulse" (referenced in `picks.js:305`) are further live calls.
   They differ in target definition (signed move vs thresholded move vs barrier), calibration method, and in what "proven" means; they share the same 5-minute bars and, for evidence, consensus and refine, the same forecaster as input, so they are not independent opinions. The user sees up to four "up/down probabilities" for the same bar.
2. *A forecast of price levels (high, low, close).*
   - `horizon.reach` (high/low at 15/20/30 min, price units), `consensus` and `refine` bands (70% band of the close), `morning.js` (`u45`, `d45`, `uD`, `dD` in ATR), `intraplan.range` and `.open.band` (next-session day range and open band from history), `openfc.js` band, `verdict.movement.expectedLow/High` (previous close ± 1 ATR, `verdict.js:357-358`), `outlook.range` (last close ± 0.6 ATR tilted), `daypicks.levelsFor` and `verdict.ladder` (chart levels, not forecasts), `evidence.levelsOf` (23 levels), `setup.keyLevels`. Three different "expected range for the day" figures exist for the same stock: `intraplan.range`, `outlook.range` and `verdict.movement`.
3. *A stock pick.*
   - `picks.js` Top 10 (NIFTY 100 + watchlist + news names; points from trend, strength, set-up, tradability, live, context; second pass adds verdict, odds, plan and pulse); `daypicks.js` Stocks of the Day (NIFTY 500 per the file header; momentum, volume, range; a learned logistic model); `setups.js` scan signals; `direction.js` "buy / watch"; `intraplan.decision` (long / short / orb); `edge.best` (A/B/C). The first two both output a ranked long/short list with a plan and a measured record, with different scoring tables, universes, hit definitions (open-to-close vs net R to stop/target), and fill assumptions.
4. *A morning or opening call.*
   - `openfc.js` (the opening price, from the index cue, own history and soft evidence, 4 experts); `morning.js` (the price at 9:15+15 minutes, 9:45 and the close, from the open on); `intraplan.open` (a third open estimate: `beta × cue`, used only when `openfc` gives none, `intraplan.js:463-470`); `setup.setupLean` (a market-level morning lean); `scenarios` gap card. `morning.js` is fed an expected open by the same source `openfc` produces (inferred from the header, `morning.js:6-7`), so the two are chained, but the third estimate in `intraplan` is a separate, simpler model of the same quantity.
5. *A daily or next-session score.*
   - `verdict.direction` (±25 composite; needs daily ±15), `direction.call` (8 lenses; buy ≥ 35 and odds; watch ≥ 15), `outlook.call` (±22 with 60% agreement), `edge.best.grade` (A/B/C), `longterm.trend`, `strategies` triggers, `intraplan.chartLean` (outlook without direction or odds, `intraplan.js:210-214`), the `analyze()` score used by `verdict` (other reader). Because `outlook` takes `direction` and `edge` as components, and `verdict` takes the daily score that `direction` also reads (swing stance, indicators), the same indicators are counted in several scores (RSI, MACD, EMA stack and ADX appear in `direction`, `outlook`, `verdict`, `strategies` and `picks`).
6. *A trade plan with entry, stop and targets.*
   - Seven recipes: `verdict.swing` and `verdict.intraday` (stop 1.5 ATR / ½ ATR), `direction.plan` (support − 0.25 ATR), `outlook.plans` (stop 0.3–1.2 ATR), `intraplan.plansFor` (0.3–0.5 of a normal day's range), `scenarios.orbPlan`, `setups.add` (0.25–1.6 ATR), `daypicks.planFor` (1.6 × 5-min ATR) and `edge.read` plans (1.5 or 0.6 ATR). For the same stock and day these give seven different stops.
7. *A backtest or measured record.*
   - `edge` (daily analogs, enters next open, one trade at a time), `backtest.runBacktest` (daily rules, next open, 0.3% cost), `setups.backtest` (5-min, next open, ₹1 lakh sizing), `intraplan.record` (the day plan replayed on 5-min history), `daypicks.replayStock` (fill at the decision bar's close, 0.08% cost), `replay.replayDay` (fill at the signal bar's close, 0.1% cost). Costs differ: 0.25% / 0.1% (edge), 0.3% (backtest), `roughCost` 0.05%/leg (setups), 0.1% (intraplan, replay), 0.08% (daypicks).
8. *Volatility.* `horizon.buildProfile.sigma` (40 sessions), `evidence.prep.sloc` (blend of sigma and last 6 bars), `refine.volRatio` (EWMA 0.85), `volmodel.scaleFor` (HAR + seasonal), `scenarios.regimeOf` (daily ATR and Bollinger ranks), `consensus.volMultOf` (early calls' big/calm). Seven estimators of the same quantity across the stack.

### (c) Redundant or overlapping calls

No network or polling in scope. The compute-side overlap: `intraplan.chartLean` calls `buildOutlook` once for each of up to 250 past sessions on every plan build (`intraplan.js:249-254`), and `calibrate` calls it for each of 220 sessions × every stock (`calibrate.js:51-53`); each call recomputes EMA(200), RSI, MACD and ATR over up to 260 bars. suspected cost (not measured). `verdict.buildVerdict` is called once per 5-minute bar in `replay.js:115`, each time recomputing weekly bars and the full ladder.

### (d) Correctness bugs and risks

1. **The outlook grader grades a different outlook than the one shown.** `calibrate.js:52` builds the outlook without `direction` and `edge`, so its record (and the "when the lean was X the next session closed higher Y%" sentence attached via `sentenceFor`) describes six components, not the eight the screen shows. The target is close-to-close including the gap. verified (`calibrate.js:52`, `outlook.js:31`, `:54-56`).
2. **Horizon held-out score is scaled by information from the future.** One profile from each stock's newest 40/20 sessions scales the inputs and targets of every historical and held-out session (`server/horizon.js:340-348`, per the earlier draft; the `buildProfile` side verified at `horizon.js:122-180`). suspected for size of effect; direction verified from the draft's citation.
3. **Evidence desk's forecaster input is in-sample.** `horizon.replay` uses the final weights fitted on all sessions (`server/horizon.js:430-432`, `:724`, per the earlier draft), so the stack's input and the "forecaster alone" baseline are better than a live forecaster would be. Probably flatters the stacked model's "adds" less than it flatters the baseline. suspected.
4. **Training "market" differs from the live "market".** `horizon`: equal-weight average of stocks in training, NIFTY 50 bars live (`horizon.js:183-215`, `server/horizon.js:880-881`). `morning`: median of the universe's gaps and moves in training, GIFT NIFTY then the NIFTY auction live (`morning.js:266-288`, header `:15-17`). Inputs `m3`, `m6`, `rs`, `mktGap`, `mktMv` therefore have a different scale/definition live than in training. verified for `morning` (code and header); `horizon` per the draft.
5. **Fill at the decision bar's close in replays.** `daypicks.outcome` and `replay.js:126-134` enter at the close of the bar that produced the call, while `setups.backtest`, `edge` and `backtest.js` enter at the next open. Net R from `daypicks` and `replay` is not comparable with the set-up lab and is optimistic. verified.
6. **Direction hit rates mix two definitions.** `horizon.verdictOf` calls a no-lean forecast "right" if the close is inside its band (`horizon.js:971-979`), and a lean "right" if the direction was right; an overall "% correct" over both is not a direction rate. `scoreRows` counts y = 0 as a miss for direction but excludes it from the probability bins (`horizon.js:748-753`, `:762`). verified.
7. **t-statistics ignore cross-sectional correlation** in `calibrate.js:80`, `:91` (all stocks of a day move together) and in `intraplan.stats` and `edge.record` (trades of one stock are sequential, but across the watchlist the grades are reused for ranking). `evidence.js` handles this by clustering by session. verified for `calibrate`.
8. **Relative volume in `picks.js` is time-linear.** `relVolNow = volume / (avgVol × minutes/375)` (`picks.js:137`, `:145`) overstates volume early in the day because the day's volume is front-loaded; `daypicks.js` uses a U-shaped `CUM_SHARE` for the same idea (`daypicks.js:51-57`). The two lists can disagree for the same stock early in the day. verified.
9. **`evidence.liveWitnesses` silently disables `us` and `pin` when `L.minute` is absent** (defaults to 12:00, `evidence.js:1203`). suspected, from the earlier draft.
10. **Page-Hinkley alarm** is documented as "across every stock" but its state is per horizon in the model (`refine.js:102`, `:335`); the market-wide behaviour depends on the caller feeding every stock's checks into one model. suspected.
11. **Knowledge text partly out of date with the code's own session table**: "squares off by about 3:15–3:20 PM" (`knowledge.js:33`), "3:15 PM exit" in the `orb5` note (`:131`), versus 3:10/3:12 PM since 3 Aug 2026 in `session.js`/`daypicks.js:29`. Tax and STT figures are dated 2024. verified for the strings.
12. **`intraplan.nextWeekday` ignores exchange holidays** (`intraplan.js:202-207`); the comment says "the page corrects for them". The plan's "next session" label can be wrong before holidays. verified.
13. **`setups.js` and `picks.js` take the previous session in the data as "yesterday"** (`setups.js:163-168`); a missing stored session shifts every level silently. suspected.
14. **`backtest.js` comment says buy-and-hold pays the cost once but the code does not subtract it** (`backtest.js:142-145`), so the comparison favours buy-and-hold slightly. verified.
15. **`direction.js` conviction can reach "buy" with `odds` lens bullish while the knowledge lens is the only forward-untested part; `confidence` mixes a penalty subtracted in points with an agreement multiplier** (`direction.js:228`): the result is not a probability. verified, a design note.
16. **Multiple-testing pressure.** `edge.js` grades each stock on its own record (t ≥ 2.5 for A) but the screen ranks many stocks and seven strategies per stock; the header justifies 2.5 but no correction is applied to the ranking (`edge.js:39-42`). `daypicks` and `picks` choose among hundreds of stocks per bar. suspected.
17. **Booster trained against in-sample residuals.** Trees are fitted to `y − ŷ` on training rows where `ŷ` comes from weights fitted on those same rows (`boost.js:197`, `:207`), then switched on by the judge half. Gains on the judge half are honest, but the trees may learn the ridge's in-sample shrinkage. Also the trees are not retrained nightly while the weights are, so they correct a moving base (3.2). suspected.

### (e) Performance risks

- `evidence.js` (1,325 lines) runs 40 witness functions per bar inside try/catch in `statesAll` (`:692-714`); a session of 75 bars × 40 witnesses × ~500 stocks × a year is the training cost; heavy but done on the server by the caller. suspected.
- `horizon.Stats` holds a 42×42 matrix per model and the stored model carries sums for every candidate; `boost` builds an `n × 43` Float64 array for 30,000 rows (≈ 10 MB) and bins in a `Uint8Array` (`boost.js:188-192`). The header says the VPS process is capped (`boost.js:32`). verified.
- `morning.rowsFrom` allocates six `Float32Array` blocks of `count × 23` and `count × 7` and reads every stock's stored bars twice (`morning.js:264-318`); memory scales with stocks × sessions. verified.
- `edge.nearest` scans every earlier day for each test day and each kind (O(n²) in bars; `edge.js:236-245`); the async builder yields every 120 days. verified.
- `intraplan.buildIntradayPlan` does the outlook rebuild 250 times and loops 150 sessions of 75 bars; `calibrate` does 220 outlooks per stock. suspected cost.
- `daypicks.readAt` calls `Math.min(...A.bars.slice(...))` on 6 bars (fine); `setups.detect` loops up to 10 + 40 bars per bar for the pullback and squeeze checks, called for every bar of every stock in the lab. suspected.
- `knowledge.search` compiles a regular expression per query word per topic (109 topics) on each call (`knowledge.js:221-227`). With a long query this is slow; whether the route caps query length is outside this scope. suspected.
- `consensus`, `refine` store a `scores` list of up to 500 numbers and per-horizon 5×5 or 7×7 matrices per stock: small. verified.

### (f) Security concerns

None found in this scope: no network, file, shell, or database access, no `eval`. User-supplied text reaches only `knowledge.search` and `searchText` (via `app.js` and `tradeai.js`); query words are escaped before being put in a `RegExp` (`knowledge.js:223`). Strings from scheduled events and news are placed into plan text and AI prompts (`intraplan.js:581`, `picks.js:229`, `daypicks.js:381`) after `slice` to 80–140 characters, with no escaping for the AI prompt (prompt-injection surface for headline text; the AI readers should treat it as data). suspected.

### (g) AI controls, model pickers, configuration screens

No AI call, button, model picker or settings screen is in this scope. What this scope does is prepare text for the AI features elsewhere: `knowledge.packFor(feature)` (`knowledge.js:279-299`) adds up to 1,800 characters of knowledge to each of 19 features' instructions (copilot, ensemble-live, decision, exit, exit-levels, coach, research, ensemble-research, strategist, picks, review, dayreview, debrief, learn, indices, social, tradeai, whatsapp, robot); `situation.forAi` (`situation.js:461-482`) adds the knowledge checks and up to 2,400 characters (1,800 via `forVerdict`) of the full rules; `knowledge.relevant` (3,500) and `searchText` (5,000). All thresholds in this folder are constants in source; there is no configuration screen and no environment switch.

### (h) Features of doubtful value to a trader

- Many parallel "direction" words for the same stock (7b, group 1 and 5) with different thresholds; a trader cannot tell which to trust, and the stack shares inputs, so agreement between them is weaker evidence than it looks.
- `direction.js` eight-lens call and `verdict` composite use hand-set weights with no record of their own; only the `edge` lens is tested forward. The labels "buy" and "bullish" read as stronger than the evidence.
- `situation.js` knowledge checks and the 109-topic knowledge base are textbook rules, explicitly unvalidated (`situation.js:23-24`); they feed the AI prompts and the picks scores (up to `3 × weight` points, `picks.js:243-247`).
- `evidence.js` 40 techniques: many are classic patterns with a fitted weight per regime; the file's own proof gates will switch most off at most horizons (techniques are used only when held-out Brier improves ≥ 0.1% and session-clustered t > 2, `evidence.js:1006`); the stack carries 82 inputs per question to learn that. A user who sees a technique list may assume each one works.
- `consensus` and `refine` need ≥ 150 checks over ≥ 5 sessions and a 2% gain to lead (`consensus.js:29-31`, `refine.js:42-44`); on a stock with few checks they will usually be "in trial", i.e. they add screen space but not the shown number. suspected.
- Strength, quality and confidence numbers (`picks.score × 1.15`, `setups.quality`, `direction.confidence`, `intraplan.strength`) are scaled scores, not probabilities, and are shown as numbers.
- Backtest and replay of one day or one stock (`replay.js`, `backtest.js`) are descriptive; the file headers say so, but a single-day R curve invites over-reading.
- Opening-range and `noise-break` set-ups come from US research and are used only if the lab's NSE record supports them (`setups.js:16-26`); until the lab has enough trades they have no record.

### Coverage note for this document

All 31 files were opened. Files read fully in this pass: `ahead`, `consensus`, `refine`, `volmodel`, `direction`, `edge`, `verdict`, `outlook`, `longterm`, `scenarios`, `situation`, `intraplan`, `setups`, `setup`, `strategies`, `morning`, `openfc`, `picks`, `daypicks`, `backtest`, `replay`, `calibrate`, `boost`, `knowledge` and all five `kb` files. For `horizon.js` I read lines 1–490, 590–730 and 730–990 in full and checked the earlier draft's table against them (no contradiction found); lines 490–590 (the `Stats` class, `solve`, `fit`) and, for `evidence.js`, lines 1–675 (preparation and the 40 witness rules) and 1035–1325 (ledger, level list, live witnesses, `settle`) were not re-read in this pass, so those statements in 3.1 and 3.3 are carried over from the earlier draft (which gave `path:line` for each) and spot-checked only where noted (`evidence.js:676-1035`).
