# 37 · The intraday core

The living report of the run that carries out `docs/prompts/drishtiai-intraday-core.md` (started 27 December 2026).
It is updated as the work goes. Nothing here is pushed or deployed; every step is a local commit on `main`.

**Read this first.** No figure in this report is a figure about the real market. Everything was built and tested on this
PC with made-up prices, the Zerodha simulator and a made-up Kite. What the set-ups, the grades, the AI and the news are
worth can only be measured on your server, by the records this work now keeps. Nothing here promises a profit.

## 1. Status

| Step | State |
|---|---|
| 1. Map every page, engine and timer | done (section 2) |
| 2. Measure the starting weight | done (section 3) |
| 3. The trading core | built and tested (section 4) |
| 4. Need-based paid AI | in progress |
| 5. News & events on the Desk | pending |
| 6. Cut weight, remove what is not needed | pending |
| 7. Easy to use | pending |
| 8. Tests and a made-up trading day | pending |
| 9. README, notes, final message | pending |

## 2. Inventory

Built from the existing map (`00-architecture-map.md` to `23-phases-4-8.md`) and a check of the code as it stands today
(HEAD `202bb8f` at the start of the run).

Size at the start: client about 91,700 lines, server about 109,000 lines, 121 style sheets (74,813 lines),
533 routes, 35 kept collections and 4 cold ones, 60 `setInterval` timers on the server, 104 `everyVisible` pollers in
the pages.

### 2.1 Pages

Verdicts: **keep** · **merge** (into the named place) · **fold** (stays, but behind a fold or off the main row) ·
**switch off** (code stays, off by default) · **remove**.

| Page | What it is for in an intraday day | Verdict |
|---|---|---|
| `/vdesk` home | Before the open and at a glance during it: Zerodha bar, trading-now band, in play, ideas | keep |
| Watchlist | Choose the stock | keep |
| **Desk** | Decide and act on one stock | keep; the trade plan is added here (section 4) |
| Positions | Manage what is open: Risk Guardian, Exit Guard, the Trading switch | keep (never weakened) |
| Screener | Find movers in an index | keep |
| Trade setup | The morning's fifteen readings | keep (pre-market) |
| Advisor | Measured odds for the watchlist, day and swing | keep, off the trading path (planning, not execution) |
| Research | Stock research, Stocks of the Day, Ten at 8, Top 10, forecaster, set-ups, autopilot, live scanner | keep; its builder tabs stay where they are (they stopped polling while hidden on 4 Dec) |
| Now | Every followed stock with its calls | keep |
| Journal, Trade Analysis | The record and the review of real trades | keep (never removed) |
| Debrief | After the close: the live call replayed | keep; the core's own record is added here |
| Paper | The live call followed with play money | keep for now; overlaps the core's record (section 6) |
| Indices, Calendar | Background and dates | keep, off the trading path |
| TradeAI, Social, Chart | Chat, the feed the news panel reuses, the full chart | keep |
| Vinaypedia, AI Engine, Document | Learning and reference, already off the row | keep |
| Kundali, Expenses, Loans, Academy | Personal | keep; already loaded only when opened |
| Settings pages | Google, mail, AI, accounts, health, data | keep |

### 2.2 Engines

| Engine | Timer | Feeds | Verdict |
|---|---|---|---|
| Live intraday call (`market/intraday.js`) | on request | the Desk, Watchlist, Paper, Debrief | keep: it is the core's confirmation |
| Set-up detector and lab (`market/setups.js`, `setuplab.js`) | 60 s (lab) | scanner, bench | keep: the core's six set-ups come from it |
| Live scanner (`scanner.js`) | 1 s loop, NIFTY 100 on the stream | Research, home, the core (set-ups that fired) | keep |
| Bench (`bench.js`, `market/bench.js`) | nightly duty | "which engines are proven" | keep: it decides which set-ups may be graded A |
| Risk gate (`risk-gate.js`) | none | autopilot, the core | keep (never weakened); the core adds the clock and the day's room |
| Autopilot (`autopilot.js`) | 30 s | proposals, the event calendar, the risk settings | keep; its proposals overlap the core's calls (section 6) |
| Forecaster, evidence desk, early calls, consensus, combined forecast | 30 s each | the Desk's next 5 and 15 minutes | keep; enters the grade only once its own record proves it |
| Morning call, opening forecast, Ten at 8, Stocks of the Day, Top 10 | minutes | the morning | keep (pre-market) |
| Paper robot, market recorder, option recorder, flight recorder | 2 to 10 s | history the learners and the bench read | keep (records) |
| Risk Guardian, Exit Guard, Trading switch, order checks | — | every order | keep (never weakened) |
| Trade setup, delivery, expiry, holidays, exchange clock | minutes | context | keep |
| Social aggregator | 30 s | news mood, the news panel | keep |
| AI service, spend guard | none | every AI feature | keep (never bypassed); a named "need" context is added |
| Warm tier (NIFTY 500 stream) | — | screener | already off by default |

How "unproven engines are off the live path" is met: the core's grade takes an engine's word only when that engine has
proof. A set-up without a pass on the bench (or a proven record of its own calls) cannot be graded A. The 15-minute
forecast counts in the grade only when its own record shows 100 or more leaning calls at 55% or better. The AI can only
lower a grade. Nothing unproven can lift a call.

## 3. The starting weight (27 Dec 2026, this PC)

Production build, no source maps. Sizes are gzip.

| What | Size |
|---|---|
| All scripts | 1,432.7 KB (4,726 KB raw), 50 files |
| All style sheets | 201.7 KB (1,185 KB raw) |
| Public site's main script | 157.4 KB |
| Private area's script and its one style sheet | 165.1 KB + 166.9 KB |
| Trading workspace's shared script | 177.8 KB |
| Print and PDF library (loaded with the workspace) | 124.9 KB + 45.2 KB |

Server, on the Zerodha simulator (`server/perf/run.js`, 30 seconds, 10 tabs; file `perf/intraday-core-before.json`):

| What | Figure |
|---|---|
| Memory after start | 159 MB (heap 83 MB) |
| Peak memory under load | 183 MB (heap 108 MB) |
| Processor under load | 9.1% of one core |
| Event-loop delay under load | p50 15.6 ms, p99 26.2 ms |
| Tick delay to the pages | p50 110.5 ms, p95 113.4 ms |
| Zerodha requests, whole run | quotes 0.56 a second (limit 1), history 2.79 (limit 3), others 1.42 (limit 10) |

These show change between builds on this PC. They are not what the VPS does at 9:15 with real Kite.

## 4. The trading core (built)

One path, in the order a trader works. Files: `server/market/tradecore.js` (arithmetic only),
`server/tradecore.js` (the service), `src/admin/stock/analyzer/TradePlan.jsx` (the card on the Desk).

| Stage | What it is | Where it comes from |
|---|---|---|
| Universe | The stock on the Desk, the first 12 followed stocks (read every 5 minutes, 9:30 to 2:45 PM), NSE equities, intraday | new sweep, in the background lane of the Zerodha budget |
| Set-up | At most six, each long and short | the one detector the bench measures (`market/setups.js`) |
| Confirmation | The live call: a 5-minute close beyond the level | `market/intraday.js`, unchanged |
| Grade | A, B, C or no trade | new: `gradeOf` |
| Plan | Entry (a limit), stop, target, size, charges, R after charges, time to square-off | the set-up's own levels when it fired, else the live call's |
| Risk gate | Capital, risk per trade, position, sector, gross, correlation, the day lock | `risk-gate.js` with the autopilot's settings, plus the clock, the order room and the loss room |
| Your press | "Review order" opens the order ticket ready-filled; with Trading OFF or no account, "Take on paper" | the ticket keeps every check it has |
| Management | Risk Guardian and Exit Guard, as they are | unchanged |
| Review | Every graded call followed on 1-minute bars to stop, target or square-off, in R after Zerodha-style charges | new: collection `core_calls` |

**The six set-ups.** Chosen by evidence, not by me: a set-up that passes the bench (and survives its correction for luck)
takes a place; one the bench says loses money is never in the core; one whose own newest 20 calls lose 0.1R or more each
is dropped until it recovers. Until the bench has run on your server, a default six stand in, every one labelled
"not proven": 5-minute opening range (stock in play), opening-range breakout, out of the noise, VWAP pullback,
yesterday's high/low break, stretched fade to VWAP. The other six set-ups of the detector stay measured by the bench
and can earn a place.

**The grade.** A count of checks that line up behind the call: a named set-up (20), the market's lean (15), volume (15),
the daily trend (10), room in the day's range (10), reward after charges (10), time of day (10), the spread (5),
price at the entry (5), the 15-minute forecast (5, only when proven). 75% or more is A, 55% is B, else C.
- A is kept for a proven set-up. Without one the best grade is B, and the card says why.
- An event, a stale price, a wide spread, under 45 minutes to the square-off, or an AI "avoid" cap the grade at C.
- No trade: no confirmation, after 2:45 PM, an announcement window, the risk gate refuses, or the target pays less than
  the risk after charges.
- The weights are mine and have no record yet. The review therefore measures each grade's own calls and says plainly
  whether a higher grade has paid more than a lower one.

**Honest by construction.**
- The entry is a limit at the plan's price. A call whose price never came back to the entry is counted as missed, not as
  a win. The target is not counted in the minute of the fill. A minute that touches stop and target is a loss.
- A call is recorded once (stock, side, set-up, day), whether or not anyone had the stock open.
- The core cannot place, change or cancel an order. A test checks it.

Tests: `server/test/tradecore.test.js` (11) and `src/admin/stock/analyzer/TradePlan.test.js` (5).

## 5. Paid AI when needed

In progress.

## 6. Decisions left to you

To be completed. So far:
- **Autopilot's proposals and the core's calls overlap.** Both watch for a trigger, pass the risk gate and grade
  themselves. I kept both, because the Autopilot's record is on your server and I cannot see it. After about 20 sessions,
  compare the two records and keep the better one.
- **Paper and Debrief overlap the core's record.** The same reasoning.
