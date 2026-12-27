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
| 3. The trading core | done (section 4) |
| 4. Need-based paid AI | done (section 5) |
| 5. News & events on the Desk | done (section 6) |
| 6. Key levels in one view; the Kite API read whole | done (section 7) |
| 7. Research on NSE, and what was added from it | done (section 8) |
| 8. Cut weight, remove what is not needed | done (sections 9 and 10) |
| 9. Easy to use; tabs by use; the logo | done (section 11) |
| 10. Tests and a made-up trading day | done (sections 12 to 14) |
| 11. README, notes | done |

Steps 6, 7 and part of 9 were added by you during the run ("use the whole Kite API … levels upfront in one view",
"research what is proven on NSE and implement it", "tabs by usability", "a logo in the colours best for me").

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
| Paper | The live call followed with play money | keep for now; overlaps the core's record (section 15) |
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
| Autopilot (`autopilot.js`) | 30 s | proposals, the event calendar, the risk settings | keep; its proposals overlap the core's calls (section 15) |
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
| Largest single script (the Document page's text) | 177.8 KB |
| Print and PDF library (fetched only on a Print or PDF press) | 124.9 KB + 45.2 KB |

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
yesterday's high/low break, stretched fade to VWAP. The other eight set-ups of the detector (two of them added from
research, section 8) stay measured by the bench and can earn a place.

**The grade.** A count of checks that line up behind the call: a named set-up (20), the market's lean (15), volume (15),
the daily trend (10), room in the day's range (10), reward after charges (10), time of day (10), the spread (5),
price at the entry (5), the order book's pressure (5, only while it is under a minute old), the 15-minute forecast
(5, only when proven). 75% or more is A, 55% is B, else C.
- A is kept for a proven set-up. Without one the best grade is B, and the card says why.
- An event, a stale price, a wide spread, under 45 minutes to the square-off, or an AI "avoid" cap the grade at C.
- No trade: no confirmation, after 2:45 PM, an announcement window, the risk gate refuses, the target pays less than
  the risk after charges, or the charges alone are a quarter of what the trade risks.
- The plan's prices are on the stock's own price step (Zerodha's tick size), and a short-lived set-up's plan carries
  a time limit that its record honours.
- The weights are mine and have no record yet. The review therefore measures each grade's own calls and says plainly
  whether a higher grade has paid more than a lower one.

**Honest by construction.**
- The entry is a limit at the plan's price. A call whose price never came back to the entry is counted as missed, not as
  a win. The target is not counted in the minute of the fill. A minute that touches stop and target is a loss.
- A call is recorded once (stock, side, set-up, day), whether or not anyone had the stock open.
- The core cannot place, change or cancel an order. A test checks it.

Tests: `server/test/tradecore.test.js` (15), `src/admin/stock/analyzer/TradePlan.test.js` (7),
`src/admin/stock/trade/OrderTicket.test.js` (3).

## 5. Paid AI when needed (built)

`server/ai/need.js` (the need test and the gate), `server/ai/tradedecision.js` (the decision), `server/ai/prices.js`
(cost estimates), the card **AI page → Paid AI when it is needed** (`src/admin/AiNeed.jsx`).

- **The need test is plain, tested code.** A trade decision needs the AI when the engines disagree on a call that would
  otherwise be taken, an event raises the risk, volume is far above the usual, the grade sits on a border, or the call
  goes against a position you hold. An A with nothing against it, a weak C, or no call at all never asks. News needs
  it when a decision is needed and there is no fresh news, or the stock moves unusually with none.
- **There is no fixed daily cap**, as you asked. What keeps "need basis" from becoming a bill:
  one off switch; a cool-down per stock and kind (15 minutes unless you change it); never twice for the same facts; a
  breaker (more than 8 automatic requests in 10 minutes stops everything automatic until you press Resume); an optional
  limit in dollars or requests a day that only you can set (none by default); and a pause when the AI's answers have
  not separated winners from losers on the record (judged after 30 settled calls).
- **The meter** shows every request of today: what it was for, tokens, searches, time and estimated cost. Costs are
  estimates in US dollars at list prices, not your invoice.
- **One door.** An automatic request passes the spend guard (`server/ai/spend.js`) only inside the named context
  "need", and only while the gate has opened it. A press is still a press. Free models are tried first.
- **The engines' call shows at once; the AI's line arrives after it.** The AI answers take, wait or avoid with one
  reason. Its output is checked against a schema. It cannot place, change or cancel an order, and nothing reads its
  answer as an order.
- Only a superadmin's Desk view can trigger automatic spend. The background sweep never asks the AI. The older "AI read
  on opening a stock" does not also run by itself while this covers it.

Not done: no real model was called in this run. The need test, the gate and the meter are tested with a made-up model.

## 6. News & events on the Desk (built)

`server/filings.js`, `server/desknews.js`, `src/admin/stock/analyzer/NewsEvents.jsx`.

- **Free, at once:** NSE's own announcements, board meetings and corporate actions for the stock (official feeds, no
  login, no AI). A results day or a fresh announcement raises a caution on the trade plan.
- **Paid AI, on need or on a press ("Get AI news"):** a web search across credible sources. Each item has a headline in
  its own words, the source, the time in IST, the link, why it matters, direction and strength, whether it is new or
  priced in, and a confidence. A summary line and an event-risk flag lead. Every item must come from a page the search
  actually returned; when nothing credible is found the panel says so.
- **Credibility tiers:** exchange and regulator first, then established newspapers and wires, then company pages, then
  social posts. X is read only through pages the AI provider's search returns, or through the official X API if you add
  a key. Nothing is scraped against a site's terms. The panel lists which sources are connected.
- Fetched text is treated as untrusted data in the prompt. Only a headline, a link and an own-words summary are kept.
- Reads are kept about 15 minutes in market hours. The time and cost of each read are shown. AI news can only add a
  caution (it caps the grade at C); it can never lift a grade. Each read is graded later against what the price did.
- A press for a symbol that is not on Zerodha's instrument list is refused before anything is spent, and free text in
  the address never reaches a search or a prompt.

## 7. Key levels in one view, and the Kite API read whole (built)

You asked for supports, resistances, pivots, RSI, VWAP and circuit limits upfront in one view, and for the whole Kite
API to be used.

**The view** (`src/admin/stock/analyzer/KeyLevels.jsx`) sits right under the decision row, before the chart:

- six readings: RSI 5-minute, RSI daily, VWAP with the price's distance from it, the usual day's range (ATR) with how
  much of it today has used, the share of the order book waiting to buy, and the circuit limits with the distance to each;
- then every level above the price and below it, nearest first, each with its distance: pivots R1–R3, S1–S3, the pivot
  and the central pivot range, supports and resistances with their touches, yesterday's high, low and close, today's
  high and low, VWAP, the opening range, the 20/50/200-day averages, the 52-week high and low, the circuit limits.
  Six a side show; one press shows all. Levels at the same price share one line.

It makes no request of its own: it is built from what the Desk already holds. The figures after the chart no longer
repeat the levels.

**The audit.** Every Kite endpoint and field the server uses was listed. What it found and what was done:

| Finding | Done |
|---|---|
| Open interest and its day's high and low were skipped in the live stream's full packet | parsed and carried on the quote, with the last trade's size |
| The opening range was "the first three bars", whatever time they began, and showed while still forming | 9:15–9:30 by the clock; a level only after 9:30 |
| Two VWAPs could show at once (Zerodha's on the live call, a 5-minute estimate on the ladder) | Zerodha's average traded price everywhere; bars only when it is missing |
| The usual day's range (ATR) used today's unfinished bar | completed sessions only while today's bar forms |
| Chart pivots used "the bar before the last": one session too old before the open | the last session before today |
| The levels tab printed today's high/low/close beside yesterday's pivots | the pivot bar's own figures; the heading says today or next session |
| The order book panel was empty when the stream dropped | the five levels sent with the last quote stand in |
| Plan prices were rounded to 5 paise for every stock | the stock's own price step from Zerodha's instrument list |

**Kite endpoints in use:** session, quote (up to 500), quote/ltp, historical candles (day, minute, 5-minute, with open
interest for futures), instruments (NSE, NFO, BFO), the public margin list, margins, holdings, positions, orders,
trades, order margins, order charges, orders (regular, AMO, iceberg), GTT, and the WebSocket in full and quote modes
with order updates.

**Left unused on purpose:** `/quote/ohlc` (the stream covers it with less load), `/margins/basket` (a plan is one
order), position conversion and cover orders (they change positions; the core never does), holdings auctions and
mutual funds (not intraday), `/user/profile`, continuous futures history, BSE and commodity instruments. None would
improve an intraday decision here; each would add requests against Zerodha's limits.

Not checked against real Kite: the audit read the code; the fixes are tested with made-up packets and bars.

## 8. What research on NSE says, and what was added

A review of published evidence on Indian intraday trading (papers' abstracts, SEBI's studies and a few public backtests
on NSE data; full papers were not read). The honest picture:

- **Most rules do not survive costs on NSE.** Moving-average rules showed gross profits that costs removed (Mitra 2011).
  RSI lost even before costs on the Sensex (Muruganandan 2020). Public backtests of the opening-range breakout on NIFTY
  were weak to negative after charges. First-half-hour-predicts-last-half-hour has no peer-reviewed NSE support.
- **What has support:** the U-shape of volume and volatility through the day; price discovery in the first 15 minutes
  of continuous trading rather than in the pre-open auction; NIFTY futures leading spot at 5 minutes; order imbalance
  predicting about five minutes and nothing by thirty (195 NSE stocks, Tripathi, Dixit & Vipul 2021); reversal within
  minutes after extreme moves (Tripathi & Aggarwal 2015); the same half-hour repeating across days (Murphy & Thirumalai 2017).
- **The base rate:** SEBI's study of 24 July 2024 found 71% of individual intraday traders in cash equities lost money
  in 2022–23, and that costs were a large part of it.

That is why nothing here is assumed to work. What was added, each measured by the same bench as everything else:

| Added | From | How it is kept honest |
|---|---|---|
| **Extreme-bar fade** (`shock-fade`): a 5-minute bar three times this stock's usual bar at that minute, faded toward its open for half an hour | Tripathi & Aggarwal 2015 | not in the default core; long and short counted apart; a 30-minute time limit |
| **Same half-hour, again** (`slot-repeat`): the half-hour that went one way on 4 of the last 5 sessions, followed for that half-hour | Murphy & Thirumalai 2017 | not in the default core; a 30-minute time limit; the paper ranks stocks against each other, this reads one, which is weaker |
| **Time limit** on a plan (`hold`) | both papers are about minutes, not the day | the backtest, the bench and the live record all close the call when it runs out; the plan shows it |
| **Edge-to-cost floor**: no trade when charges are a quarter of what the trade risks | SEBI's cost findings | a hard "no trade", said in plain words |
| **Order book counted only while fresh** (under a minute old) | Tripathi, Dixit & Vipul 2021 | one small check in the grade; a stale reading is left out |
| **The base rate on the Desk guide** | SEBI 2024 | stated once, plainly |

Already in place before this run and consistent with the evidence: the time-of-day buckets, relative volume against
the same minutes of earlier sessions, the first 15 minutes read as price discovery, the day's order limit and loss limit.

Not added, and why: next-day overreaction (not intraday); FII/DII flows and bulk deals (they follow prices or are
known too late); a late-day index rule (the public NSE backtests are weak); cross-sectional ranking of the same-slot
effect (needs every stock's history at once: a job for the VPS bench, not the live path).

Sources (abstract read unless marked "summary only"; no full paper was read):
- Tripathi & Aggarwal 2015, intraday prior-return effect on NSE (summary only): https://publishingindia.com/archive/ijfm/prior-return-effect-in-indian-stock-market-an-intra-day-analysis
- Murphy & Thirumalai 2017, repeating half-hour returns: https://eprints.exchange.isb.edu/id/eprint/556/
- Tripathi, Dixit & Vipul 2021, order imbalance on 195 NSE stocks: https://ideas.repec.org/a/eee/finlet/v41y2021ics1544612320316779.html
- Sundararajan & Balasubramanian 2023, NIFTY futures lead spot: https://ideas.repec.org/a/eme/ijoemp/ijoem-07-2022-1097.html
- Agarwalla, Jacob & Pandey 2015, the pre-open auction: https://econpapers.repec.org/RePEc:eee:finana:v:39:y:2015:i:c:p:167-178
- Mitra 2011, moving-average rules after costs: https://ideas.repec.org/a/taf/quantf/v11y2011i2p287-297.html
- Muruganandan 2020, RSI and MACD on the Sensex: https://mgmt.cmb.ac.lk/cbj/index.php/testing-the-profitability-of-technical-trading-rules-across-market-cycles-evidence-from-india/
- SEBI, 24 July 2024, intraday traders in the cash segment: https://www.sebi.gov.in/media-and-notifications/press-releases/jul-2024/sebi-study-finds-that-7-out-of-10-individual-intraday-traders-in-equity-cash-segment-make-losses_84948.html

The same notes stand beside each rule in `server/market/knowledge.js`.

## 9. Lightweight: before and after

Production build, gzip, no source maps, this PC.

| What | Before (`202bb8f`) | After |
|---|---|---|
| First script of every page (`main`) | 157.4 KB | **87.8 KB** |
| First style sheet (`main`) | 16.9 KB | 16.9 KB |
| All scripts together | 1,432.7 KB | 1,450.8 KB |
| All style sheets together | 201.7 KB | 201.8 KB |
| Largest single script (the Document page's text) | 177.8 KB | 179.0 KB |
| Public site, scripts on first load | 157.4 KB (one file) | 163.8 KB (three files) |
| Fetched in the background after sign-in | every page | trading pages only (about 227 KB less) |
| Source maps in the build | 0 | 0 |

The whole build grew by 18.1 KB of script: the trade plan, the record, the AI card, the news panel, the key levels and
the guide weigh more than what was removed. What a person downloads to open a private page fell by 69.6 KB.

| Count in the source | Before | After | Budget |
|---|---|---|---|
| Server interval timers | 57 | 59 | 60 |
| Server timeouts | 70 | 71 | 73 |
| Routes | 533 | 542 | 548 |
| Page pollers | 104 | 108 | 109 |
| Page interval timers | 34 | 34 | 35 |
| Style sheets | 121 | 121 | 122 |
| Style lines | 74,934 | 74,991 | 75,200 |

The counts went up, not down: this run added features. The budgets now stop them drifting further without a reason.

| Server on the simulator (30 s, 10 tabs) | Before | After |
|---|---|---|
| Memory after start | 159 MB | 161 MB |
| Peak memory under load | 183 MB | 179 MB |
| Processor under load | 9.1% of one core | 7.4% |
| Event-loop delay p99 | 26.2 ms | 25.1 ms |
| Tick delay to the pages (p50 / p95) | 110.5 / 113.4 ms | 110.7 / 114.6 ms |
| Zerodha requests a second, whole run (quote / history / other) | 0.56 / 2.79 / 1.42 | 0.52 / 2.79 / 1.45 |

One run each: differences of this size are noise. The server is no heavier and no lighter than it was; the saving of
this run is in what the browser downloads. Files: `perf/intraday-core-before.json`, `perf/intraday-core-after.json`.

A check now fails the build when a budget is passed: `scripts/budget.js` with `scripts/budgets.json`
(`npm run build` ends with it; `npm run budget` checks the source counts alone; `server/test/budget.test.js`).

What made the difference:
- The public site moved into its own script, so every private page loads about 70 KB less. The public site itself
  loads about 6 KB more in three files.
- After sign-in the background fetch brings only the trading pages. The Document, AI Engine, Vinaypedia, Social, AI
  settings and My profile pages (about 227 KB together) are fetched when opened.
- The engines folded under "Behind the forecast" on the Desk are not mounted or polled until opened: about 10 requests
  a minute fewer per open Desk (worked out from the poll intervals, not measured in a browser).
- 130 dead style rules (702 lines) removed from 11 style sheets, after a check that no class is used anywhere.
- One news read instead of two (the old AI news check now shares the Desk panel's read).

Left as it is, measured: the personal pages' styles in the first download (about 35 KB; the style sheets are layered
and moving them changes the look) and the Mandir card's code (about 36 KB of source, loaded with the private area).

## 10. What was removed, merged or left

Nothing you listed as protected was touched: the Trading switch, Risk Guardian, Exit Guard, the closing rule, order
validation, the risk gate, the security shield, roles, backups, the journal and records, the live channel and the
exchange clock. No data was removed. Each removal is its own commit with a restore line.

| Change | Commit | Restore |
|---|---|---|
| Folded engines not mounted or polled | `fb3223d` | `git revert fb3223d` |
| One news read | `b6ae1c5` | `git revert b6ae1c5` |
| 130 dead style rules | `641ae8e` | `git revert 641ae8e` |
| Public site its own script | `cb2e1aa` | `git revert cb2e1aa` |
| Background fetch: trading pages only | `ec8b0e4` | `git revert ec8b0e4` |
| Workspace tabs in the order they are used | `8f6f2bb` | `git revert 8f6f2bb` |
| Logo: the sun in the eye | `7c5d07b` | `git revert 7c5d07b` |

Unproven engines were not deleted. They are off the decision path: nothing unproven can lift a grade, and on the Desk
they are folded and cost nothing until opened. The 42 routes for which the audit found no caller in the pages (vault
downloads, bench runs, warm start and others) were left: several are used from links, scripts or by hand.

## 11. Easy to use

- **Tabs in the order they are used:** Watchlist, Desk, Positions, Now, Trade setup, Research, Screener, Advisor,
  Journal, Debrief, Trade Analysis, Paper, Indices, Calendar. Your own order in Customize still wins; a saved order
  gives way to the new one once.
- **The logo**, redrawn as you asked, in the colours your notes record as the favourable ones (ruby, gold, saffron):
  seven gold rays over an eye whose iris is the sun, with a small price path rising inside it. The site itself keeps
  Zerodha's palette; only the mark changed. A logo cannot make a trade profitable, and nothing here says it can.
- **A first-visit guide on the Desk** in five steps, open until "Got it", then one line at the foot.
- **One main action per card:** the trade plan has one button; the news has one; the AI card has one switch.
- **Never a dead end:** every empty state says what is missing and what to do.

Presses for the everyday tasks. "After" was walked in a browser on the made-up trading day. "Before" is counted from
the code as it stood at `202bb8f`; it was not walked again.

| Task | Before | After |
|---|---|---|
| Open a stock | 1 (a watchlist row, or the search box and Enter) | 1, unchanged |
| Read the call | 0: the call strip, but no grade, no size and no charges | 0: grade, plan, size, risk, charges and margin on the first screen |
| A simulated order with its stop | 3 presses and 4 typed fields (quantity, price, stop, risk) | **3 presses, nothing typed**: Review buy order, Buy, Yes |
| See the news | 2 or more: Research, then the stock; or unfold AI Research and run it | 0 for NSE's filings and the headlines; 1 for the AI's read |
| Check the risk | 3 or more: open the ticket, type the stop, read the sizer | 0: risk in rupees and as a share of capital, and the gate's sentence, on the plan |
| Review the day | 1: Debrief, with no record of the plans | 2: Debrief, then Trade plans |

The stop is not sent with the entry order: when the entry fills, the terminal offers the stop-loss order to confirm
(one more press). That is unchanged and on purpose.

Confirmations on real-money actions are unchanged.

## 12. A made-up trading day, end to end

`server/perf/day.js` runs the whole server on a made-up Kite through one scripted session in paper mode
(`node server/perf/day.js`; `server/test/tradingday.test.js`). With prices made up to break out, the day went as the
rules say: no entry before 9:30; "long only above …" inside the opening range; a long and a short graded B from 10:20;
a C on a flat stock; "chasing" refused at noon; nothing new after 2:45 PM; closed at 3:35 PM. Three plans were taken
on paper and settled (+1.84R, +1.85R, −0.51R, by construction). **No order request reached the simulator.** No paid AI
call was made. A made-up board-meeting filing capped that stock's grade at C.

These figures say the plumbing works. They say nothing about the market.

### What the browser walk-through found

Walking the made-up day in a browser (not only in tests) found four faults. Each is fixed and has a test.

| Fault | Fix |
|---|---|
| The order ticket opened from the trade plan could not be submitted: the browser silently refused the form, because the plan's risk (₹779) was off the "Risk ₹" field's step of 100 | the risk field takes any amount; the four price fields step by the stock's own tick (`OrderTicket.test.js`) |
| The Desk's stock panel crashed when the live stream was down and the last quote stood in for the order book | the whole-book totals come from the same place as the levels shown (`OrderBook.test.js`) |
| At 1280 px and wider the key levels dropped into the narrow side column, its names broken letter by letter | the guide, the key levels and the news each have a row of their own in the Desk's grid |
| The AI settings page went down when the need-based AI card got an answer in another shape | the card says the meter could not be read (`AiNeed.test.js`) |

The second and fourth are faults of this run. The first was older and hidden: any plan whose risk was not a round
hundred hit it. In the browser, on the fixed build: three stocks opened at 10:30 were graded B, C and C; one ticket
went from the plan to the made-up Kite in three presses (one order, the only one of the session); at the close the
three plans settled by themselves (+1.59 R, +1.87 R, −0.48 R, by construction of the made-up prices) and
**Debrief → Trade plans** showed them by grade, set-up, side and time of day.

Both themes at 390, 768, 1024, 1280 and 1440 px: the trade plan, the key levels, the news, the guide, the stock head,
the side rail with the order book, the plan record and the AI card were checked by a script for text contrast (4.5:1,
3:1 for large text), for anything cut off, ending in "…", spilling out of its card or squeezed. Nothing failed after
the fixes above. The script cannot judge a chart drawn on a canvas, and the browser pane it ran in was hidden, where
the live stream does not connect: the streaming state of the Desk was not seen.

## 13. Security review of my own changes

- Links are rendered only when they begin with `http://` or `https://`, with `rel="noopener noreferrer"`. No HTML from
  outside is ever inserted into a page.
- Filings are read only from NSE's hosts over https, from fixed addresses, with a 4 MB cap on each answer.
- Every new route sits behind the admin check and a rate limit; settings sit behind the superadmin check.
- A symbol in an address is only a symbol (letters, digits, `&`, `-`, `_`, single spaces). A press that would spend AI
  credit is refused for a name Zerodha does not list. Tests cover both.
- Fetched text is marked untrusted in prompts and the AI's output is checked against a schema.
- No secret is logged. No new outside origin is called from the browser, so the content-security policy is unchanged.
  The build has no source maps (the budget check enforces zero).
- The made-up day's server listens on this PC only.

## 14. Measured, and not measured

**Measured on this PC:** the tests (server 1,708 of 1,708; pages 856 of 856 in 155 files; all passing on the last commit); the build's weight before and after; the server under the simulator
(memory, processor, event loop, Zerodha requests); a made-up trading day; the changed pages in both themes at four widths.

**Not measured, and only your server can:** whether any set-up, grade, AI answer or news read is worth anything on the
real market; the two new set-ups' figures on NSE history; Desk load time and request counts with real Kite at 9:15;
what the need-based AI costs in a real week; the corrected levels against real Kite data.

## 15. Decisions left to you

- **Autopilot's proposals and the core's calls overlap.** Both watch for a trigger, pass the risk gate and grade
  themselves. I kept both, because the Autopilot's record is on your server and I cannot see it. After about 20 sessions,
  compare the two records and keep the better one.
- **Paper and Debrief overlap the core's record.** The same reasoning.
- **Need-based AI is on by default with no cap.** One switch turns it off; a limit exists only if you set one.
- **The two new set-ups** join the core only if the bench proves them. If the bench shows nothing after a month, remove them.
- **The link previews** still sit on the terminal's dark blue; the logo on them is the new one.

## 16. Only you can do

1. Deploy: `stock-deploy` on the VPS.
2. Log in to Zerodha there as usual.
3. Run the bench on the VPS, so the set-ups (old and new) get their real figures.
4. Look at **AI page → Paid AI when it is needed** after a few sessions; set a limit there only if you want one.
5. Add an X or a news API key in the AI settings only if you want those sources.
6. Risk Guardian stays in Paper until you switch it to Live yourself.
