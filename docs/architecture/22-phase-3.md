# Phase 3: stronger core logic, proven by backtests

Status, 4 December 2026:
- Step 3.1 (one measuring stick for the engines that make trade calls) is built and tested.
- The 7 December session row is filled in from Zerodha's notice.
- Step 3.2 (the forecast bench) is built and tested; you approved it.
- Steps 3.3 to 3.7 are a plan, waiting for your approval.
- Nothing is committed.

## 1. The short version

- **You can't yet say which engine is best, because each one measures itself differently.** Six backtests use five cost
  assumptions, fill at different prices and count a "win" before or after charges. Until they are measured one way,
  "better" can't be shown, so I built that measuring stick first (step 3.1, done).
- **The bench**: every engine that makes intraday trade calls is traded under one set of rules, on the year of
  NIFTY 100 5-minute bars the server already stores. Each engine is set beside a coin-flip copy of itself. The verdict is
  given in words ("passes the bench", "loses money", "not proven"), never as an accuracy promise.
- **Real results exist only on your server.** I did not open your stored records. On made-up random prices every engine
  loses about the cost of trading and does no better than its coin, as it should. When a real pattern is planted in
  made-up prices, the bench finds it. Neither result says anything about the real market.
- **Urgent, done:** Zerodha published the new square-off times on 2 December. From Monday 7 December every stock trades to
  3:30 PM and intraday equity is squared off at **3:25 PM in all stocks**. The session table held 3:12 PM until today,
  marked "unconfirmed". It now follows the notice.

## 2. Findings

| # | Finding | Where | Effect |
|---|---|---|---|
| 1 | Up to seven direction calls for one stock, sharing the same bars and feeding each other | forecaster, evidence, consensus, refiner, live call, direction, verdict | Agreement between them is weaker evidence than it looks |
| 2 | Each backtest has its own fill and cost: next open (set-up lab, edge, daily backtest) or the signal bar's close (Stocks of the Day, day replay); 0.05% a leg to 0.3% a trade | `setups.js`, `edge.js`, `backtest.js`, `daypicks.js`, `replay.js`, `intraplan.js` | Records from different pages can't be compared; the close-fill ones look better than they are |
| 3 | The set-up lab closes a trade at the **close of the 3:10 PM bar**, which is 3:15 PM, three minutes after the 3:12 PM square-off | `setups.js:399` | A small mismatch with what the broker would allow; the bench exits at that bar's open |
| 4 | Stocks of the Day uses a fixed 3:10 PM exit for every day, including history from before August, when it was 3:15 PM | `daypicks.js:29` | Old sessions are replayed with the wrong exit |
| 5 | The forecaster's "% correct" mixes two tests: direction when it leans, "inside the band" when it does not | `market/horizon.js:968-976` | It is not a direction hit rate |
| 6 | The forecaster's hold-out rows are split into "choose" and "judge" halves by alternating rows, not by session | `server/horizon.js` | The two halves are not independent, so the hold-out figure is optimistic |
| 7 | The evidence desk's "unseen" test uses a forecaster already fitted on those sessions | `server/horizon.js` replay | Its baseline is better than a live forecaster would be |
| 8 | The outlook grader grades a six-part outlook; the screen shows an eight-part one | `calibrate.js:52` | The sentence "when the lean was X…" describes a different outlook |
| 9 | The daily backtest's buy-and-hold comparison pays no cost, although its comment says it does | `backtest.js:142` | The comparison slightly favours buy-and-hold |
| 10 | The consensus stores the move it forecast, but not the probability or the lean it showed | `consensus.js:361` | Its shown call can't be re-scored later |
| 11 | "Last new entry" is 14:30, 14:45 or 15:00 depending on the file | `situation.js`, `setups.js`, `scan.js`, `intraplan.js`, `scenarios.js` | Different screens stop entries at different times |
| 12 | The 7 December session row was unconfirmed (3:12 PM kept for closing-auction stocks) | `session.js` | **Fixed today** from Zerodha's notice: 3:25 PM in every stock |
| 13 | RSI, EMA, VWAP and pivots exist in several copies that differ at the edges (a flat series gives RSI 50 in one copy and 100 in another) | audit D2 | The chart, the scanner and the exit coach can disagree |
| 14 | Hand-weighted scores (journal health, execution score, the Desk radar, direction confidence, the "Strong buy" gauge) have no measured record | audit F5 | They read as precise but are not tested |

## 3. The plan, most valuable first

| Step | What | Changes numbers on screen? | Needs your approval |
|---|---|---|---|
| **3.1** | **The bench for trade calls** (done): Stocks of the Day, every set-up, a plain yardstick, each beside its coin | No: new, read-only | Done |
| **3.2** | **The forecast bench** (done, section 6): re-score the live records of the forecaster, evidence desk, morning call, Stocks of the Day's 5/15-minute forecasts and the opening forecast with one definition. Direction only on calls that lean, one "flat" threshold, band coverage, Brier score where a probability exists, ranges by session. The consensus starts storing what it shows (finding 10) | No: new, read-only | Done |
| 3.3 | **Your decision list**: after a few nights on your server, a table per question (direction call, pick list, trade plan, opening view): which engine leads on the bench and which become inputs only (audit F1–F4) | Yes, when you decide | Yes, per line |
| 3.4 | **Fixes that change numbers**, each shown before and after on the bench: findings 3, 4, 5 (a separate direction rate beside the old figure), 6 (split by session), 8 (label or fix), 9 | Yes | Yes |
| 3.5 | **One copy of the arithmetic**: one indicator module (RSI, EMA, VWAP, ATR, pivots), one equation solver, one normal curve, with a test that lists every number on screen that moves | Slightly, at the edges | Yes |
| 3.6 | **One "last new entry" rule** in the session table, read by every engine (finding 11) | Yes: entry cut-offs line up | Yes: which time (2:45 PM is the most common) |
| 3.7 | **Scores with no record** (finding 14, audit F5–F8, F10): measure each on the bench; show its record, or label it "not measured", or drop it | Yes | Yes, per score |

Rules that hold through every step: no real order is placed, no AI is used by the bench, no existing logic is removed
without your sign-off, and no accuracy figure is quoted unless it was measured on your server.

## 4. What was done today

### 4.1 The bench (step 3.1)

**New files**
- `server/market/bench.js`: the pure arithmetic: the rules, the simulator, the coin, the figures, the verdict, and the
  engines' calls bar by bar. It has no clock, network, records, AI or orders.
- `server/bench.js`: the runner. It reads the robot's stored year of bars (whole sessions only), runs two passes
  (the market's move, then every engine), yields between stocks and keeps one record, `market/bench.json`.
- `server/test/bench.test.js`: 6 tests.

**The rules** (stored with every result):
- The call is made at a 5-minute bar's close. Entry is at the next bar's open plus 0.02% slippage against the trade; a
  bar that opens through the stop is skipped and counted.
- Each bar, in order: square-off (the open of the last 5-minute mark before the broker's), then the stop (a gap fills at
  the open; a bar holding both the stop and the target counts as the stop), then the target (a limit order, so no slippage).
- Zerodha-style intraday charges on ₹1 lakh, from the journal's own calculation.
- One trade per engine, stock, key and day.

**The figures**:
- trades, sessions, hit rate after everything with a 95% range, average and total R, profit factor;
- the deepest fall of the day-end R curve, the false-signal rate (stopped out without ever being 0.5R in profit), and
  how trades ended;
- a t-statistic with one observation per session, and the share of months in profit;
- the same figures for the earlier 70% and the latest 30% of the sessions, and for the coin.

**The verdict**:
- "passes the bench" needs ≥ 100 trades over ≥ 20 sessions, average R after costs > 0 with t ≥ 3 (t ≥ 2 until 1 January 2027: one bar with the standing rule), a profit in both
  parts, and at least 0.05R a trade better than the coin;
- "loses money" is average R < 0 with t ≤ −2;
- anything else is "not proven".

**Engines on it now**:
- Stocks of the Day (its rules, eligibility and plan, every qualifying call; the live list also keeps only the top few);
- all set-ups together, and each of the 12 set-ups alone;
- a yardstick: go with the first half hour at 9:45.

**Wiring in `server/app.js`**:
- supervisor duty `bench` (quiet hours only; due once after each session);
- an entry on the Automation page (it doesn't wait for the Zerodha login, because it reads only stored bars);
- `GET /api/admin/bench` (admins) and `POST /api/admin/bench/run` (superadmins, four an hour).
- `server/test/ai.test.js` checks the duty, the system entry and the route.

**Limits**:
- The universe is today's NIFTY 100, so stocks that left the index are missing (survivorship).
- A year is about 250 sessions.
- Stocks of the Day is built for the NIFTY 500 but measured here on the NIFTY 100.
- The drawdown is measured at day ends, so a fall inside a day is not seen.
- There is no page for the bench yet. That belongs to phase 4; until then the result is at `/api/admin/bench`.

### 4.2 The 7 December session row (finding 12)

- `server/market/session.js`, the 7 December row: square-off **3:25 PM in all stocks** (was 3:12 PM for closing-auction
  stocks), auction 3:31–3:40 PM (was 3:30–3:40), and the "unconfirmed" note removed. The source is cited in the file.
- Everything on the server that counts to the square-off reads this table, so it all moves together from that date:
  the exit coach, positions, the morning call's note, replays, the paper robot and the bench.
- `src/admin/stock/analyzer/DayBoard.jsx`: the Desk's notice now depends on the date (`squareOffWords`).
- `src/admin/stock/analyzer/VerdictPanel.jsx`: the session bar's tooltip reads the server's square-off time.
- Tests: `server/test/session.test.js` checks the new row; `src/admin/stock/analyzer/DayBoard.test.js` has one new test.
- Not changed: the help pages under `src/admin/stock/docs/content/` and the knowledge text still describe the August
  times. They are background text, listed for a follow-up.

### 4.3 Results

| Check | Before | After |
|---|---|---|
| Server tests | 1,089 pass | **1,095 pass, 0 fail** (+6 bench tests; the session test and the automation test were extended) |
| Browser tests touched (`DayBoard`, `VerdictPanel`) | 10 | **11 pass** |
| Lint on the changed files | — | clean (3 older errors in `DayBoard.test.js` lines 108–126 were already there) |
| Bench on made-up random prices, 3–4 stocks, 160–250 sessions | — | every engine "loses money" or "not proven", none "passes", each within a few hundredths of R of its coin: the bench does not find an edge that isn't there |
| Bench on made-up prices with a planted trend | — | the yardstick "passes the bench" and beats its coin by more than 0.05R a trade: the bench finds an edge that is there |
| Bench speed | — | about 0.4 s a stock-year on this PC: roughly a minute for the NIFTY 100, yielding between stocks |
| Memory | — | trades are summed by day as they arrive and never kept |

None of these is a figure about the real market. The real bench appears on your server after its first quiet-hours run,
or when a superadmin presses run (`POST /api/admin/bench/run`).

## 5. Decisions for you

1. Approve step 3.2 (the forecast bench)?
2. Step 3.6: which "last new entry" time should every engine use: 2:45 PM (most files today), or tied to the square-off
   (for example 40 minutes before it, which is 2:45 PM from Monday)?
3. After a few nights of bench results on your server, the decision table of step 3.3.

## 6. Step 3.2: the forecast bench (done, 4 December 2026)

Every forecasting engine's **live** calls are scored again with one set of definitions. These are calls made at the
time, kept, and checked by the engine itself. The data is the engines' own records; nothing new is predicted.

**The definitions** (`server/market/forecastbench.js`, stored with every result):
- **Lean**: each engine's own lean, as its screen showed it. A call with no lean is not judged.
- **Flat**: a move under 0.05% of the price either way. It is not judged, but it is counted.
- **Hit rate**: hits ÷ judged calls, with a 95% range and a t-statistic over sessions.
- **Brier score**: where the engine stated a chance, compared with always saying that sample's own share of rises.
- **Band coverage**: the share of outcomes inside a band meant to hold 70% of them.
- **Parts**: the earlier 70% and the latest 30% of the days.
- **Verdict**:
  - "beats a coin" needs ≥ 200 judged calls over ≥ 20 sessions, a hit rate above 50% with t ≥ 3 (2 until 1 January 2027), and above 50% in both parts;
  - "worse than a coin" is t ≤ −2;
  - anything else is "not proven".
- **Band verdict**: "too narrow" below 60% inside, "too wide" above 80%.

**What it reads** (14 rows):

| Engine | Kept for | Lean, as shown | Probability | Band |
|---|---|---|---|---|
| 15-minute forecaster, 5 and 15 min (`horizon_forecasts`) | 45 days | 55% or more one way | pUp | its 70% band |
| Consensus, 5 and 15 min (`consensus_calls`) | 10 days | its tier's side | pUp | its shown band |
| Evidence desk, 5 and 15 min, every call and gate-on calls only (`evidence_calls`) | 20 days | its side | up ÷ (up + down) | none |
| Morning call to 9:45: before the open, auction, after the open (`morning_calls`) | 400 days | up or down | P(up by 9:45) | its 9:45 band |
| Stocks of the Day's forecast beside each call, 5 and 15 min (`daypick_calls`) | all | its lean | pUp | none |
| Opening-price forecast (`open_forecasts`, stocks only) | 400 days | a forecast gap of 0.1% or more | none | its 70% band |

**One change to an engine**:
- The consensus's records only held the move it forecast, so its shown call could not be re-scored (finding 10).
- From today each record also keeps what the card showed: `s[h] = { pUp, lean, tier, low, high }` in `server/consensus.js`
  `_keep`. This is added only; nothing is removed or changed.
- Older consensus records are left out of the bench.

**Wiring**:
- It runs inside the same nightly bench duty, after the trading engines, and lands in the same record under `forecasts`
  (`GET /api/admin/bench`).
- With no bar history stored, only the forecast bench runs.
- The duty is due when there are forecasts or bars to measure.
- The Automation page counts how many forecasts beat a coin.

**Tests**:
- `server/test/forecastbench.test.js`, 4 tests: the definitions, the verdict paths on planted calls, every reader against
  a record shaped like the real one, and the runner without bars.
- `server/test/consensus.test.js`: the kept shown call, and the bench reading real consensus records back.
- `server/test/bench.test.js`: adjusted for the forecast-only run.
- Server: **1,099 of 1,099**.

**Limits**:
- The records are only as long as each engine keeps them: the consensus 10 days, the evidence desk 20, the forecaster 45.
  A short record will mostly read "not proven", which is the honest reading.
- The engines share inputs, so two of them agreeing is not two independent proofs.
- The early calls (turn, carry-on, big move, quiet) are not direction calls and are not on this bench.
- The live scanner keeps its leans only as counts, so they can't be re-scored.

**Next (step 3.3)**: after some nights on your server, I'll put both benches side by side as a decision table: which
call leads, which become inputs only. That waits for your approval, line by line.
