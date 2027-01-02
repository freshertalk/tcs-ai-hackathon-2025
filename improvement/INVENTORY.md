# Inventory

Every data point, level, forecast, score and advisory on the Desk, Advisor, Trade Setup, Research, Screener, TradeAI and news screens, with its source, formula,
inputs, refresh rate and file. Read from the code on 2 January 2027; line numbers drift as the code changes. An improvement run that changes a formula changes its row.

## Part 1 · Desk and Advisor
Paths are from the repository root. "2 s" = the verdict poll in market hours (5 min when closed).

### 1. Header (Ticker)

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Last price, change, day high/low | Zerodha quote/stream | last; last−prevClose; % | quote | stream ≤10/s, else 5–15 s; 60 s closed | src/admin/stock/analyzer/StockView.jsx:202; server/market/service.js:865 |
| Freshness line (live / not live / forming bar) | front-end | age of last trade; `inProgress` flag | quote time, daily bar | with quote | src/admin/stock/analyzer/StockView.jsx:531; server/market/service.js:2309 |
| Daily score (−100..100) | rule | round(points/max·100); trend 40, momentum 30, volume 15, rel. strength 15; labels ±20/±50 | daily bars + today's forming bar, Nifty | 60 s (one quote a minute) | server/market/analyze.js:31 |
| Live-call chip + trust word | rule + record | state of liveCall; word from standing() | liveCall, edge record | 2 s | server/market/intraday.js:256; server/market/standing.js:26 |
| Odds chip (grade, win %, n, exp. R) | measured | forward-tested outcomes of similar days | daily history | per stock, cached | src/admin/stock/analyzer/StockView.jsx:156; server/market/service.js:2623 |
| 5/15-min forecast chips | bestcast/horizon/ahead | lean, P(up) | see panel 5 | 10 s / 15 s | src/admin/stock/analyzer/HorizonCard.jsx:355 |
| MIS square-off chip | clock | regime time − now (15:25 since 7 Dec 2026) | session regime | 30 s | src/admin/stock/analyzer/MorningCall.jsx:32; server/market/session.js:82 |

### 2. Picture, call and live-call factors

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Live call score and state | rule | Σ factor points, clamp ±100; side at ±35 (±45 midday); trigger = 5-min close beyond OR ± 1 tick | 5-min tape, quote, ATR, Nifty, tide | 2 s | server/market/intraday.js:256 |
| Factor: price vs VWAP (25) | rule | clamp(dist%/0.25)·25 | quote avgPrice else bar VWAP | 2 s | server/market/intraday.js:337 |
| Factor: opening range (20) | rule | ±20 beyond OR high/low (9:15–9:45 by clock) | 5-min bars | 2 s | server/market/intraday.js:340; server/market/intraday.js:133 |
| Factor: 5-min trend (15) | rule | EMA9 vs EMA21: ±15 with price, else ±8 | 5-min closes + prior day | 2 s | server/market/intraday.js:351 |
| Factors: last 30 min (15), since open (10) | rule | clamp(move/(0.3·ATR))·15; clamp(move/(0.4·ATR))·10 | 5-min bars, ATR14 | 2 s | server/market/intraday.js:354; server/market/intraday.js:360 |
| Factors: place in range (10), volume surge (5), tide (8), vs Nifty (7) | rule | (pos−.5)·20; ≥1.3× → ±5; tide/100·8; rel. move ·7 | range, bars, context | 2 s | server/market/intraday.js:357 |
| Trigger, entry, stop idea, invalidation | rule | OR edge ± tick; stop min(VWAP, OR high)−0.1·ATR (mirror short); pullback 0.3·ATR | OR, VWAP, ATR | 2 s | server/market/intraday.js:424 |
| Early warnings and notes | rule | failed breakout, RSI divergence, tape ≥12% ATR/min, book ±50, range ≥150%, gap ≥2%, VIX +7% | tape, 1-min, flow | 2 s | server/market/intraday.js:631 |
| Circuit blocks | rule | no side if ≤0.15% from band or <1.5% room; targets cut at 0.998/1.002 of band | quote circuits | 2 s | server/market/intraday.js:393; server/market/intraday.js:527 |
| Picture: signs, buy side / sell side with entry, stop, targets, risk % | rule | call's plan, else planOf | liveCall, planner | 2 s | server/market/picture.js:28; server/market/picture.js:43 |
| Target-first / stop-first odds | model table | driftless race to target vs stop, time left | entry, stop, target, reach | 2 s | server/market/race.js:132 |
| Chance the trigger is touched | model | touch odds from usual remaining movement | distance, reach | 2 s | server/market/wall.js:140 |
| Expected range ahead (70% / 90%) | measured | ±k·remaining movement | ATR, pace of day | 2 s | server/market/aheadrange.js:59 |
| 95-in-100 level (surest price) | measured | price not passed in 95% of like moments | range ahead | 2 s | server/market/sure.js:42 |
| Live call's own record in words | record | n, net R, standing tiers | settled calls | with verdict | server/market/standing.js:19 |

### 3. Trade plan (order ticket)

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Grade A/B/C | rule + learned weights | Σ weight·share: setup 20, market 15, volume 15, daily/room/reward/time 10, spread/entry/book/forecast 5; A≥75, B≥55; caps | liveCall, tide, book, forecast, event, gate | 6 s / 60 s closed | server/tradecore.js:346; server/market/tradecore.js:288 |
| Entry, stop | planner | stop distance = max(own, 0.35·ATR, round trip/0.15, 2 ticks); on the price step | liveCall plan, ATR, tick | 6 s | server/market/planner.js:70; server/market/tradecore.js:183 |
| Target(s) | planner | 0.8 / 1.2 × reach (1.09·pace·ATR/entry); ok if rr ≥1.5 and net ≥1 | ATR, minute of day | 6 s | server/market/planner.js:43 |
| Size | risk gate | min(capital·risk%/risk per share, capital·25%/entry, sector 35%, gross 150%, 5-min volume) | capital, positions, settings | 6 s; account 15 s | server/risk-gate.js:74; server/market/tradecore.js:387 |
| Risk ₹, reward ₹, net RR, charges | arithmetic | qty·\|entry−stop\|; net at target / net loss at stop, after charges | plan, qty, charges | 6 s | server/market/tradecore.js:228; server/market/costs.js:18 |
| Margin needed | Zerodha calculator | as returned | ticket | 5 min | server/tradecore.js:141 |
| Odds of target / stop / neither; rate needed | model | RACE.odds; break-even win rate after costs | plan, reach | 6 s | server/market/tradecore.js:250 |
| Time limit, good until, square-off left | clock | setup holdMin; last entry 14:45; 15:25 − now | session | 6 s | server/market/planner.js:119; src/admin/stock/analyzer/TradePlan.jsx:204 |
| Checks, caps, gate notes | rule | per check share and text | grade inputs | 6 s | src/admin/stock/analyzer/TradePlan.jsx:77 |
| Grade / set-up record | record | net R, n, days; proven n≥30, days≥20, t≥3 | settled core calls | on settle | server/market/tradecore.js:118 |

### 4. Morning call, before you act, news

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Morning call: chance up 45 min / 15 min / day | ridge, calibrated | predict → bucket P(up) | 23 opening features in ATR units | each 5-min mark 9:15–9:40 | server/market/morning.js:500; server/market/morning.js:491 |
| Morning levels: 9:45 price, first 30 min, day range, close | ridge | median + band q15–q85 | same | same | server/morning.js:407; src/admin/stock/analyzer/MorningCall.jsx:142 |
| Morning recap | record | forecast vs actual | settled mornings | after 9:45 | src/admin/stock/analyzer/MorningCall.jsx:122 |
| Before-you-act checks | rule | call vs 5/15-min lean, price vs band, MIS ≤30 min | liveCall, bestcast, clock | 30 s clock | src/admin/stock/analyzer/intradayChecks.js:33 |
| News, filings, event-risk flag | feeds + AI tag | direction, novelty, time | headlines, NSE filings | 30 s / 2 min | src/admin/stock/analyzer/NewsEvents.jsx:65; server/desknews.js:401 |
| AI analyst line (bias, agrees, action, plan) | paid AI | model output | desk brief | on ask / need | src/admin/stock/analyzer/DeskAi.jsx:143 |

### 5. Short forecasts

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Next 5/10/15/20/30 min price, band, P(up), lean, tier | bestcast blend | weighted forecaster, nowcast, consensus, no-change; lean carries its own proven flag | 5-min bars, book, tape | 10 s (cache 8 s) | server/market/bestcast.js:504; src/admin/stock/analyzer/NextMoves.jsx:94 |
| Forecast record (hit %, n, leanProven) | record | ≥150 checks, 10 sessions, ≥2% gain | settled forecasts | on settle | server/market/bestcast.js:666 |
| Horizon path, 70% band, chance up, grade A/B/C | ridge ensemble | P ≥.70 A, ≥.62 B, ≥.55 C, else no edge | 5-min bars, 1–6 bars ahead | 15 s | server/market/horizon.js:1016; server/market/horizon.js:1130 |
| Touch levels p15 / p30 | model | P(high or low reaches level) | forecast volatility | 15 s | src/admin/stock/analyzer/HorizonCard.jsx:239 |
| Forecast accuracy and live checks | record | hits/n, band coverage | settled checks | 15 s | src/admin/stock/analyzer/HorizonCard.jsx:102; src/admin/stock/analyzer/HorizonCard.jsx:224 |
| Consensus price, band, lean | learned blend | ridge of bias, forecaster, evidence, early, book; conformal band | all short forecasts | 30 s | server/market/consensus.js:171; server/market/refine.js:173 |
| Evidence call, ladder, witnesses | counted evidence | P(up) + proven tilts; proven n≥1000 | techniques, live readings, chain, world | 30 s | server/market/evidence.js:928; server/evidence.js:646 |
| First hit: up or down barrier | counted | share reaching each first | history rows | 30 s | server/market/evidence.js:745 |
| Ahead: trend, reversal, carry-on, momentum | model | P vs base: raised ≥1.25×, low ≤0.75×, likely ≥.5; n≥5000 | 5-min features | 30 s | server/market/ahead.js:318; server/ahead.js:487 |

### 6. Intraday data and order book

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Moves: 1/5/15/30 min, since open, gap, day % | arithmetic | price/ref−1 | 1-min, 5-min bars, quote | 2 s | server/market/intraday.js:304; src/admin/stock/analyzer/IntradayData.jsx:42 |
| VWAP and distance | exchange / bars | quote.avgPrice else Σ(tp·v)/Σv | quote, bars | 2 s | server/market/intraday.js:278 |
| Day range place, range used % | arithmetic | (px−L)/(H−L); (H−L)/ATR14 | quote, daily ATR | 2 s | src/admin/stock/analyzer/IntradayData.jsx:56 |
| Volume pace | arithmetic | volume/(avgVol20·dayShare(elapsed)) | quote volume, 20 closed days | 2 s | server/market/intraday.js:312 |
| 1-min read: EMA9/21, RSI14, structure, 5-min volume surge | rule | mean(last 5)/mean(all) | 1-min bars | 2 s | server/market/intraday.js:173 |
| RSI 5-min | Wilder 14 | I.rsi(closes,14) | 5-min closes | 2 s | server/market/intraday.js:301 |
| Quarter-hour table: move, volume, against VWAP | arithmetic | steps of 15 min | 5-min tape | 2 s | src/admin/stock/analyzer/dayData.js:16; src/admin/stock/analyzer/IntradayData.jsx:143 |
| Volume by price, surest levels | arithmetic | bar volume spread over its range, 8 bands | 5-min tape | 2 s | src/admin/stock/analyzer/dayData.js:50; src/admin/stock/analyzer/IntradayData.jsx:78 |
| Order book: spread, imbalance, micro price, walls | arithmetic | weights 1/.8/.6/.4/.2; wall ≥3× rest | 5-level depth | stream / 2 s | server/market/flow.js:43 |
| Book pressure | blend | .35 imbalance+.25 micro edge+.25 60-s signed flow+.15 total, ×100; ±30 label | depth, trades | stream / 2 s | server/market/flow.js:237 |
| 30-second lean | online logistic | shown ≥60 samples and p ≥.55/≤.45 | flow features | stream | src/admin/stock/analyzer/OrderBook.jsx:88 |

### 7. Key levels and desk figures

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Level ladder (above / below, distance %) | rule | pivots, S/R touches, 52-week, MAs, VWAP, circuits, merged within 0.01% | analysis, verdict, quote | 2 s | src/admin/stock/analyzer/KeyLevels.jsx:26; server/market/verdict.js:418 |
| Chance today per level | model | touch odds to the close | distance, reach | 2 s | server/market/wall.js:140 |
| Held % per level kind | counted | turned back / n, own stock else all | level history | with verdict | src/admin/stock/analyzer/KeyLevels.jsx:93 |
| Pivots R1–R3, S1–S3, CPR | arithmetic | (H+L+C)/3 family, last completed day | daily bar | 60 s | server/market/analyze.js:186 |
| Support / resistance, touches | rule | clustered swing points | daily bars | 60 s | server/market/analyze.js:186 |
| 52-week high/low, 20/50/200 EMA, ATR, MACD, ADX, RSI daily | indicators | standard (Wilder / EMA) | daily bars + today | 60 s | server/market/indicators.js:58; src/admin/stock/analyzer/DeskGlance.jsx:158 |
| Expected range today | arithmetic | prevClose ± ATR14 | daily bars | 2 s | server/market/verdict.js:405 |
| vs Nifty 1M / 3M | arithmetic | stock return − index return | daily bars | 60 s | server/market/analyze.js:171 |

### 8. Verdict panel

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Composite verdict, conviction | rule | .5 daily + .3 weekly + .2 intraday; side at ±25 with daily ≥15 | daily, weekly, liveCall | 2 s | server/market/verdict.js:149 |
| Weekly / daily trend | rule | EMA position and slope | weekly, daily bars | 2 s | server/market/verdict.js:60; server/market/verdict.js:76 |
| Movement tiles, normal day, volume vs 20-day | arithmetic | see panels 6, 7; relVolume = today's volume/avg20 | quote, daily | 2 s | src/admin/stock/analyzer/VerdictPanel.jsx:264; server/market/verdict.js:411 |
| Swing plan (entry, stop, targets) | rule | triggered set-up, else above latest high; stop below support or 1.5 ATR; 1/2/3R | set-ups, levels | 2 s | src/admin/stock/analyzer/VerdictPanel.jsx:369 |
| Long-term view, CAGR | rule | (C/C₀)^(1/y)−1; trend, drawdown | daily history | 2 s | server/market/longterm.js:53; server/market/longterm.js:74 |
| Call log | record | calls, outcome R | settled calls | 2 s | src/admin/stock/analyzer/VerdictPanel.jsx:207 |

### 9. AI brain, open forecast, options, next-session plan

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| AI Live rule read (lean, agreement, gates) | rule | weighted votes, 10 readings; strong ≥28 and agreement ≥62 | tape, flow, fast read | 20 s | server/market/pulse.js:55 |
| AI Live / Research text, plan, analysts | paid AI | model output | desk brief | on run; floor 20 s / 5 min | src/admin/stock/analyzer/AiBrain.jsx:302 |
| Open forecast: price, gap %, 70% band | learned experts | weighted flat, index, pattern, signals; ex-dividend −0.85·payout | daily, Nifty, GIFT/US cue | on view | server/market/openfc.js:261; server/open-forecast.js:411 |
| Options: PCR, max pain, walls, straddle | arithmetic | OI and volume sums; min payout strike | NFO chain | 60 s | server/market/options.js:92; src/admin/stock/analyzer/OptionChain.jsx:64 |
| Options: ATM IV, expected day move, skew, futures build-up, bias | Black-76 | IV·spot·√(1/252); put 4% below − call 4% above | chain, futures | 60 s | server/market/options.js:40; server/market/options.js:92 |
| Next-session outlook: lean, gap habit, scenarios | rule | Σ weighted votes; lean ±22 | daily, edge, index | 15 min closed / 5 min open | server/market/outlook.js:36 |
| Intraday plan: long/short/ORB trigger, stop, target | rule | above max(prev high, pivot)+buffer; stop .35–.5 day range | daily, 150 d 5-min | same | server/market/intraplan.js:329; src/admin/stock/analyzer/IntradayPlan.jsx:110 |
| Plan record vs random level, habits | counted | mean R, t; reliable ≥30 days, t≥3 | 5-min history | same | server/market/intraplan.js:222; server/market/intraplan.js:263 |

### 10. More tabs

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Score factors, cautions | rule | points/max by factor | analysis | 60 s | src/admin/stock/analyzer/Panels.jsx:7; server/market/analyze.js:279 |
| Set-ups today, conditions, R targets; candle patterns | rule | seven rules; 1/2/3R | daily bars + today | 60 s | src/admin/stock/analyzer/Panels.jsx:84; server/market/analyze.js:229 |
| Position sizer | arithmetic | min(⌊cap·risk%/per share⌋, ⌊cap/entry⌋); stop seed px−1.5·ATR | user input, ATR | on input | src/admin/stock/analyzer/PositionSizer.jsx:17; src/admin/stock/analyzer/StockView.jsx:655 |
| Backtests: daily rules, intraday test, equity | counted | net R, win %, proof word | history | on view | src/admin/stock/analyzer/BacktestPanel.jsx:71; src/admin/stock/analyzer/BacktestPanel.jsx:33 |
| History: returns, years, drawdown, volatility, seasonality, sessions | arithmetic | C/C₀−1; peak−1; √252·σ(ln) | daily bars | 60 s | server/market/analyze.js:97; src/admin/stock/analyzer/SessionHistory.jsx:126; src/admin/stock/analyzer/Seasonality.jsx:18 |
| Behaviour: trend phases, swings, ATR %, drawdown, up days | counted | per label | one year daily | on view | src/admin/stock/analyzer/Behaviour.jsx:188 |

### 11. Near the Desk (Now, Watchlist, Trade pages)

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Market strip: tide score and label | rule | Nifty vs close 25, since open 25, range 15, trend 15, Bank Nifty 10, sectors 10; ±30 | index quotes, Nifty 5-min | 10 s / 60 s | server/market/context.js:101; src/admin/stock/analyzer/MarketStrip.jsx:202 |
| VIX level, breadth, GIFT, USDINR, crude, gold | quotes | VIX 12/16/22; sector ±0.1% | quotes | 10 s / 60 s | server/market/context.js:101 |
| Day board radar score | rule | rel/1·40 + vwap%/0.4·35 + pos·25 | scan quotes | 30 s / 2 min | src/admin/stock/analyzer/radar.js:17; src/admin/stock/analyzer/DayBoard.jsx:103 |
| Call card: entry zone, stop, targets, 68/90% ranges, level map | edge-v1 + range model | 1R and rr·R from the trigger bar | 5-min, daily bars | on view | server/market/callcard.js:107; server/market/callcard.js:190 |

## Part 2 · Trade Setup, lists, Research, Screener, records
Paths are relative to the repository; `m/` = `server/market/`, `s/` = `server/`, `t/` = `server/trading/`, `ui/` = `src/admin/`. R = result ÷ money risked. RT = round trip (charges + slippage, `m/costs.js`).

### Trade Setup

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Pivots P, R1–R3, S1–S3 | Kite daily | P=(H+L+C)/3; R1=2P−L; S1=2P−H; R2=P+(H−L); S2=P−(H−L); R3=H+2(P−L); S3=L−2(H−P) | last finished NIFTY 50 / BANK day | 5 min (60 off) | m/setup.js:31-35; s/setup.js:99-111 |
| Nearest supports / resistances, side of pivot | computed | nearest 3 each side of price from pivots + OI walls | price, pivots, walls | 5 min | m/setup.js:42-55 |
| Option walls: max OI, OI added, OI shed | Kite option chain | top 3 strikes by OI, +ΔOI, −ΔOI per side; total OI | ±20 strikes, NIFTY & BANK | 2 min (60 off) | m/setup.js:62-79; s/setup.js:113-118 |
| PCR (OI, volume), max pain | option chain | put÷call; strike of least writer payout | same chains | 2 min | s/setup.js:266-267; m/options.js |
| India VIX, change | Kite quote | last; last vs previous close | INDIA VIX | 1 min (30 off) | s/setup.js:120-128 |
| FII / DII net | NSE fiidiiTradeReact | buy − sell, ₹ cr | provisional cash flows | 120 min (30 off) | m/setup.js:108-120; s/setup.js:185-191 |
| Futures build-ups (long/short build-up, covering, unwinding) | Kite futures | sign(price chg) × sign(OI chg); top 15 by abs OI% | near-month stock futures | 2 min; hidden last 3 sessions to expiry | m/setup.js:85-105; s/setup.js:203-229 |
| Build-up breadth | computed | (bull−bear)/(bull+bear); bull=LB+0.5·SC, bear=SB+0.5·LU | build-up counts | 2 min | m/setup.js:85-105 |
| High delivery, F&O ban, surveillance (ASM/GSM); each stock's tag score | NSE files, build-ups | delivery% ≥1.3× own 20-session average; list membership; score sign·clamp(abs OI%/5, .2, 1) | bhavcopy, ban file, futures | 30 min; score 2 min | s/setup.js:170-198; m/setup.js:123-135, :183-193 |
| Setup lean (−100…100) | computed | Σ weighted votes ÷ max(Σw, 3.78)×100; pivot 1.2, bank .6, options 1.5, VIX .8, flows .9, breadth 1.3; labels ±12/±30; <3 votes = too few | all above | with inputs | m/setup.js:142-180 |
| Lean record (called, hit, avg %, t, proven) | own record | kept 9:10–9:15 if abs score ≥12; right = sign(close−open); proven n≥40, t≥3 (gross) | NIFTY day bar | daily | s/setup.js:334-399 |

### Now

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Counts up / down, calls right at 15 min | evidence desk | count of leans; right ÷ checked | followed stocks | 20 s + live topic | ui/stock/now/NowView.jsx:227 |
| Market strip: indices, VIX, GIFT, tide, sectors | Kite ticks | change vs previous close; tide = weighted context score | index quotes | ticks / context read | ui/stock/now/NowView.jsx:252; s/app.js:4417-4450 |
| Open positions, P&L, 15-min evidence | Kite positions + ticks | qty·(last−avg); evidence lean for or against the side | positions, ticks | tick | ui/stock/now/NowView.jsx:259 |
| Day board: session zone, radar | computed | radar = 40·unit(rel to NIFTY/1%) + 35·unit(vs VWAP/.4%) + 25·(2·place in range−1) | watchlist quotes | quotes | ui/stock/analyzer/radar.js:17-29; DayBoard.jsx |
| Board: 15- and 5-min forecast price, band, lean | consensus / evidence | forecast price & ~70% band; lean when P(up) clears its threshold | 5-min bars, ticks | each 5-min bar | ui/stock/now/NowView.jsx:284 |
| Board: early call, vs VWAP %, volume × usual, readings split | evidence desk | (last/VWAP−1)%; volume ÷ usual by this time; count of readings each way | 5-min bars | 20 s | ui/stock/now/NowView.jsx:351-361 |
| Live update of the forecast | nowcast | move = a·(move already made) + b·(forecaster's move); band = miss·√v; used after 20,000 forecasts, 3 sessions, ≥0.2% gain | forecast, tick | tick | m/nowcast.js:300, :325 |
| State of each automatic system | supervisor | running / behind / needs you | duties | 20 s | ui/stock/now/NowView.jsx:246 |

### Watchlist

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Groups: own lists, index tabs, top gainers / losers | Kite quotes | top 20 of NIFTY 100 by change % | quotes | 2.5 s | s/watchboard.js:43-48 |
| Daily score, label, RSI14, set-ups, warnings, 52-week high/low, avg volume 20 | Kite daily | indicator summary; max/min of 252 bars | daily bars | daily | s/watchboard.js:298-340 |
| View bullish / bearish / neutral | computed | score ±20, unless today contradicts beyond ±50 | daily score, today | quotes | ui/stock/watchlist/view.js:6-12 |
| Live call: state, score ÷ threshold, entry/stop/target or triggers, VWAP, 5-min RSI, 15-min move, why shut | live call engine | as on the Desk | 5-min bars | ≥60 s | s/watchboard.js:54-81 |
| Futures OI, high, low | Kite | as quoted | near-month future | 3 s | s/watchboard.js:345-365 |
| Delivery % and word; build-up | NSE, setup | vs own 20-session average; as in Trade Setup | bhavcopy, futures | daily; 2 min | s/watchboard.js:367-387 |
| Indices group: day, week/month/year move, 52-week, RSI, MA50/200, score; dollar, crude, gold, silver, GIFT | Kite daily + quotes | close ÷ close n bars back − 1; RSI14; mean of n closes | index & commodity bars | quotes; daily | s/watchindices.js:85-97 |

### Stocks of the Day

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Market since open, 15 min, advances / declines | Kite quotes | mean stock move from open / over 15 min | NIFTY 500 quotes | 60 s | s/daypicks.js:418-445 |
| Rule score 0–100 per side, margin | 5-min bars + quotes | weighted reads (trend, VWAP, volume, ORB, RSI, MACD, market, sector…) | 40 pre-scored + group extras | 3 min from 9:20 | m/daypicks.js:295-383 |
| Eligible | computed | price ≥50, turnover ≥₹50 cr, ATR ≥1.5%, rvol ≥1, off circuit | day stats | 3 min | m/daypicks.js:236-247 |
| Call / watch; bands 70 / 55 / 45 | computed | call if score ≥45, margin ≥12, 9:30–14:45, ≤20 a day | score | 3 min | m/daypicks.js:34-35, :745-752 |
| Levels | 5-min bars | day, previous day, OR, pivots, VWAP, swings; clustered at 0.15% | bars | 3 min | m/daypicks.js:393-434 |
| Entry, stop, target, target 2 | planner | risk = clamp(1.6·ATR5, .35%, 1.8%) or swing; PLAN.planOf | price, ATR5, levels | 3 min | m/daypicks.js:445-473 |
| Odds: target, stop, target 2 first | race table | share of no-edge paths reaching target before stop | usual range, time left | 3 min | s/daypicks.js:526-533 |
| Model chance; rank score | logistic, 26 features | σ(w·z); rank = .5·score + 50·p when proven | read features | 3 min; trained after 15:50 | m/daypicks.js:660; s/daypicks.js:547-548 |
| 5- and 15-min forecast | consensus | price, band, P(up), lean | top 8 picks | 3 min | s/daypicks.js:589-598 |
| Call now: R, provisional hit; outcome: net R, return at 5/15/30, MFE/MAE | 1-min bars | stop first; (exit−entry)·side/risk − RT | path from call time | 60 s; settled after 15:35 | s/daypicks.js:743-779; m/daypicks.js:481-527 |
| Record, by side, band, reason; beyond the market; forecast right % | own calls | mean net R & t by session; call move − market move | last 20 sessions | daily | m/daypicks.js:695-752, :822-844; s/daypicks.js:1090-1113 |
| Model evaluation | replay | top 3 by model vs by rules on unseen sessions; lead per day ÷ error | 5-min history | nightly | m/daypicks.js:755-803 |
| Candidates before the open | stored daily | pre-score on daily stats | daily bars | morning | s/daypicks.js:1140-1165 |
| "No trade" on the whole list | nightly replay | last 20 sessions below the ones before (Welch t ≤ −2) and below zero after charges | bench accuracy record | nightly | server/market/accuracy.js holdOf; s/daypicks.js view() |
| One list: agree / one / flat / disagree | all lists | Σ side·weight; proven 3, not proven 1, losing .5; 10 rows | the lists' own rows | 5 s cache | m/onelist.js; s/onelist.js |

### Ten at 8 AM

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Expected range %, usual range, × usual, 68% band | range model | ar20·exp(pa); ar20; exp(pa); ar20·exp(pa+q16/q84) | daily bars, NIFTY 500 | evening; published 8:00 | m/inplay.js:922-926 |
| Direction lean, P(up), lean hit % | ridge model | top third by abs pd, if the model's t ≥2; hit % from out-of-sample buckets | daily features | evening | m/inplay.js:959-972 |
| Reasons, pushes | model | top 3 w·z; facts (gap, NR7, inside, breakout, week/month %, volume) | daily bars | evening | m/inplay.js:863-870, :932-952; s/morningten.js:119-136 |
| Levels, beta, build-up, trend, delivery, events | computed | last high/low & swings; cov/var vs NIFTY | daily, futures, NSE | evening | s/morningten.js:77-116, :394-444 |
| Cues: NIFTY gap, lean, world markets | premarket forecast | forecast open vs close | GIFT, US, Asia, FX, crude | 8:00, again before 9:15 | s/morningten.js:802-824 |
| Expected open | computed | close·(1 + NIFTY gap%·beta) | cues, beta | 8:00, before 9:15 | s/morningten.js:827-839 |
| List record: range vs all, in band, leans right, net | daily + 5-min | (H−L)/O; sign(C−O); ±move 9:20–3:20 − RT | session bars | evening | s/morningten.js:664-730, :949-1002 |
| Bench rows: activity, direction (hit, net, over average, weakest five), shapes | walk-forward | per-date lead ÷ error; PASS 60 dates, t ≥2; Holm over 4 | daily history | nightly | m/inplay.js:747-820 |

### Screener

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Live score −100…100, agreement | ticks | Σ weight·vote ÷ Σ weight (VWAP 14, EMA 12, Supertrend 10, ORB 10, RS 10, MACD/RSI/ADX 8…) | NIFTY 100 ticks, 5-min bars | 2 s | m/scan.js:221-417 |
| Next move, plan, eligibility | computed | next level ahead; planner entry/stop/target; spread, liquidity, time gates | score, levels, ATR | 2 s | m/scan.js:420-501 |
| Market lean | computed | .6·NIFTY + .4·breadth | index, advances | 2 s | m/scan.js:557-572 |
| Followed calls; 15-min leans; net per call | own record | target/stop/time by plan; moveR; net = move − RT | ticks | live; kept 30 sessions | m/scan.js:591-755; s/scanner.js:760-818 |
| RSI search | stored closes + live price | Wilder RSI(period, default 14), live price as newest close; RSI before | chosen universe | on request, 20 s quotes | m/universe.js:128-135, :457-532 |
| Board: change, OHLV, VWAP, vs VWAP, RSI, turnover, relative turnover, 52-week distance, circuits, breadth | quotes + closes | turnover today ÷ 20-day average; last ÷ 250-close high/low − 1 | quotes, stored closes | 20 s | m/universe.js:356-450 |
| Custom scan (≤6 conditions) | quotes + closes | AND of RSI, MA side/cross, N-day move, near high/low, streak, VWAP side, gap, relative volume, ORB (40 most traded), range ÷ average, build-up, delivery | stored closes, quotes | on request | m/scanner.js:55-240; m/universe.js:538-625 |
| RSI watch | stored closes | RSI14 ≤15 or ≥80, turnover ≥₹100 cr | NIFTY 500 | 30 s | s/picks.js:587-626 |

### Research

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Top 10 score, side, margin | daily, quotes, news | first pass Σ points, best 20 read deeply (verdict, call, odds, plan, pulse); clamp(1.15·max(L,S)); margin ≥8; ≤3 a sector | NIFTY 100 + watchlist + news | 8:35, every 5 min, 15:45 | m/picks.js:152-357 |
| Plan: entry, stop, target, status | planner | waiting / triggered / target / stop | levels, last price | 5 min | s/picks.js:394-411 |
| Data columns: ATR%, returns 5/20/60, RSI14, vs EMA20/50/200, relative volume, buyers % | daily + quote | standard | daily bars, book | 5 min | s/picks.js:427-443 |
| Record: hit, avg move, edge, by reason | day bars | side·(C/O−1) gross; minus universe mean; reasons n≥20, 10 days, abs t ≥2 | past lists | daily | m/picks.js:363-444 |
| Measured odds (swing, day), grade A/B/C | 50 nearest past days | mean net R of neighbours; A 40 trades, t≥2.5; B 25, t≥1.5 | 13 daily numbers | daily | m/edge.js:47-66, :455-464 |
| AI thesis, risk, confidence; stock reading; dossier | AI on desk data | model text | dossier | on request, once a phase | s/picks.js:458-528; s/stock-research.js:144; s/dossier.js:50 |
| Event days | expiries + own events | days away | calendar | on request | s/stock-research.js:26 |

### Sniper, set-up lab, set-up factory

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Shot state: idle / forming / armed / ready | scanner reads | two good reads to ready, two bad to lose; 90 s countdown; 15 min before a second offer | ≤15 pinned stocks | 1.9 s / 15 s | m/sniper.js:202-255 |
| Checks | live | price ≤15 s old, 9:30–14:45, grade ≥A, chase ≤.25R, room to 90% of target, spread ≤.1R, depth, 3 shots a day, Loss Shield | ticks, book, sector | 1.9 s | m/sniper.js:150-198 |
| Limit price, plan, reward ÷ risk, nearest trigger | planner | entry ± chase·risk on tick; (target−limit)/(limit−stop) | plan, ticks | 1.9 s | m/sniper.js:70-121; s/sniper.js:353-359 |
| Shot odds, range, break-even, avg R, clears | nightly replay | shrunk hit rate side→setup→backdrop→time→band (borrow 25); Wilson; break-even ((1−x)(1+c)−x·timeR)/(rr+1); clears 60 shots, 20 days, Holm 5% | NIFTY 100 5-min bars | nightly | m/shotodds.js:182-341; s/shotbench.js:42-102 |
| Current R; proposals; shot record; slippage; stand-down | fills, 1-min bars | (last−entry)/risk; 1R half, trail; settled R after costs; fill − quote | own shots | live; after close | s/sniper.js:418-472, :648-808 |
| Set-up lab rows | backtest | next-bar-open, charges; earlier 60% choose, later answer, BH 5%; ≥20 sessions, 30 trades, t≥3 | 5-min history | evening | m/labproof.js:19-115; s/setuplab.js:161-170 |
| Factory search status | search | tried, fair, positive, best t, 95th % of sign-flip luck, passed | 5-min history | nightly | s/setupfactory.js:546-568; m/wideshots.js:437 |
| Factory stage: trial / proven / dropped / retired | forward days | one-sided p at looks 20/40/80 (passed, α .05) or 40/80/160 (watch); fall 8R retires | daily result after costs | daily | m/proof.js:18-80 |
| Factory live picks, overnight pair, opening trades, learned ranking | own rules | entry/stop/target of the entry; pair 9:20; opening 9:16–9:20; ranking 10:15 / 11:15 | ticks, prior days | at their minute | s/setupfactory.js:226-505 |

### Call cards and morning call

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Rest of today: direction, entry zone, stop, targets, set-up, probability | set-up + planner | 1R and rr targets; probability = bench hit % if proven | 5-min bars | on request | m/callcard.js:107-162 |
| Range to the exit 68 / 90% | measured table | usual 5-min move × table by half hour × pace | bars, time | on request | m/callcard.js:85-101; m/aheadrange.js |
| Next session / week / month: P(up), ranges, entry, stop, targets | daily models | entry half-way to 68% edge; targets 68/90 edges; tradeable if rr ≥1.5 | daily bars | on request | m/callcard.js:71-77, :190-239 |
| Morning call: +15 min, 9:45, close, high, low | ridge per checkpoint | w·z in ATR units; tested on newest fifth | pre-open auction, gap, cues | 9:08–9:40; scored 9:46, 15:40 | m/morning.js; s/morning.js |
| Opening price forecast | experts blend | weighted experts on GIFT, betas, auction | overnight cues | morning | m/openfc.js:261 |
| Pre-market lean record | own record | right = NIFTY close vs own open; proven 30 days, z ≥3 | lean kept 9:00–9:14 | daily | s/worldlean.js:16-25 |

### Calendar and indices

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Next session, holidays, clocks; expiries (weekly, monthly; changed dates) | NSE list; Kite contract file | next weekday not a holiday; expiry as listed, else weekday rule moved back over holidays | holiday list, NSE & BSE contracts | daily | ui/stock/CalendarView.jsx; m/nse-holidays.js; s/expiry.js:224; m/expiry.js:210 |
| Stock seasonality | daily bars | month % average, median, share up (running month out); weekday average, 3 years | daily bars | on request | m/seasonality.js:14-62 |
| Index history (months, years, weekday, turn of month, streaks, falls, elections); month / year projection, band, walk-forward score | Kite daily | close ÷ previous close − 1; group means; expected % ± σ·√days left | NIFTY, SENSEX | daily | m/indices.js:137-392, :443-667 |

### Record

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Trust board: each caller's calls, net, t, word | own records | standing rule: net >0, ≥20 sessions, t ≥3 | ≥100 judged calls | 30 min | m/trustboard.js:24-60; m/standing.js:9-16 |
| Engine bench: n, hit %, avg R, profit factor, drawdown, t, verdict | replay | next-bar-open, stop first, ₹1 lakh; 100 trades, 20 sessions, t≥3, both parts, ≥.05R over a coin; Holm | 5-min bars | daily, off hours | m/bench.js:42-61, :223-351 |
| Forecast bench: hit %, Brier skill, band held, verdict | each day's sums, 500 sessions (`market/forecast-days.json`) | 200 judged, 20 sessions, t≥3, both parts >50%; band target 70% | kept forecasts | daily | m/forecastbench.js:34-48, :205-228 |
| Live call's worth | replay | hit at 1R / 2R vs chance, net, t over 60 sessions; fixed figures under 20 days | 5-min bars | daily | m/callproof.js:54-168 |
| New information: 14 figures of the evening before, each alone and in the ranking | NSE's delivery and F&O files | three highest against three lowest, after charges and slippage; t ≥3 and beyond luck of all tried | evening files, 5-min bars | every 5 new sessions | server/market/newinfo.js; server/newinfo.js |
| Evening review: one word for each record, since when, and where its figure went | the whole report | 20 sessions, t ≥ 3, after charges; kept 120 sessions beside the code's version | every record, duty, health check, error | once an evening | server/market/findings.js; server/improver.js |
| News record: what came after each kind of news | headlines and filings | move after 15, 60 min and to 3:15 PM less NIFTY 50's, over the stock's usual move; 30 stories, 10 sessions | news hub, 5-min bars | daily | server/market/newsbook.js; server/newsbook.js |

### Journal

| Item | Source | Formula | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Round trips, charges, net | Kite fills + Console import | FIFO; published schedule or Kite's charges | fills | on fills | t/journal.js:677-880 |
| Statistics: win rate, payoff, profit factor, expectancy, drawdown, streaks, cuts | closed trips | net >0 ÷ trades; Σwins ÷ Σlosses; mean net; peak − trough | round trips | on fills | t/journal.js:924-997 |
| MAE, MFE, captured % | 1-min bars | worst / best move while open; exit move ÷ MFE | trips, bars | after close | t/journal.js:1006-1028 |
| Periods; returns, Sharpe, Sortino, Calmar | trips + principal ledger | net ÷ principal; mean/sd·√250; annual ÷ deepest fall | daily net | on fills | t/journal.js:1034-1092; t/returns.js:174-178 |
| Own record, own reach, warnings | closed trips | mean net % and t by stock, side, time; quartiles of MAE/MFE (≥12 trades) | trips | on fills | t/ownrecord.js:73-262 |

## Part 3 · TradeAI, news hub, risk, execution and self-monitoring
Read from the code on 2 January 2027; nothing was run except a read-only print of the action registry. Figures are the defaults in the code.

### 1. TradeAI chat

| Item | Source | Formula or rule | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Order of readers | rules, then AI, then analyst | rules (0 AI) → AI master ON: a model picks ONE registry action (kinds order, control, screen), same field checks → AI OFF and unread: one short question back → else the AI analyst | text ≤600, no attachment, body v=2 | each message, 600 per 10 min | server/app.js:2920 |
| Card for every change | brain | waits 5 min; re-read on the press and shown again if a figure moved; loosening a protection needs the word typed | action, input, live values | on press, 60/min | server/brain/service.js:290 |
| Read limits | brain | each internal call ≤9 s; what cannot be read is a reason, never a figure | the same routes the screens use, with the person's own session | each answer | server/brain/service.js:34, 102 |
| Logs | brain | log, audit (append only); misunderstood messages ≤500 | got, rule, tier, ms; card, rows, status | each message | server/brain/service.js:477, 499 |
| market.status, .holiday, .expiry | market/next-session, market/expiries | next session, holiday, expiry dates | exchange calendar | on question | server/brain/reads.js:33, 48, 60 |
| market.overview, .vix, .sectors | market/context | index levels, VIX, sector list | live context | on question | server/brain/reads.js:68, 81, 85 |
| market.movers, screener.run | market/screener/board | ranked rows of the board by the filter named | screener board | on question | server/brain/reads.js:94, 429 |
| market.global | market/global | overseas indices, GIFT Nifty | world feed | on question | server/brain/reads.js:105 |
| market.options, setup.market | market/options/X, market/setup | chain summary; the day's set-up lean | chain, VIX, flows | on question | server/brain/reads.js:113, 420 |
| stock.quote | market/quotes | last, change, range | live tick or quote | on question | server/brain/reads.js:125 |
| stock.levels | market/verdict/X, ai/outlook/X | supports and resistances | bars, outlook | on question | server/brain/reads.js:140 |
| stock.forecast | market/bestcast/X, ai/outlook/X, market/core/X | price, range and lean by horizon | forecaster consensus | on question | server/brain/reads.js:161 |
| stock.plan, stock.advice | market/core, market/verdict, trading/positions | entry, stop, targets; advice also weighs what is held | one plan (planner.js) | on question | server/brain/reads.js:178, 197 |
| stock.news, .delivery, .compare | market/news/X, market/dossier/X, quotes + core | headlines; delivery share; up to 4 stocks side by side | feeds, dossier | on question | server/brain/reads.js:213, 222, 231 |
| stock.history | market/behaviour/X | behaviour profile over the stored bars | daily candles | on question | server/brain/more.js:61 |
| account.positions, .orders, .pnl, .funds, .holdings, .trades, .charges | trading/positions, /orders, /summary | the books as Zerodha gives them | broker books | on question | server/brain/reads.js:243-310 |
| account.protection | positions + orders + controls | which open position has no resting stop | books | on question | server/brain/reads.js:319 |
| risk.show, controls.show, goal.show | trading/risk, /controls, /discipline | limits, switches, daily goal | settings | on question | server/brain/reads.js:335, 346, 355 |
| alert.list, watchlist.show | market/alerts, market/lists | lists | store | on question | server/brain/reads.js:365, 374 |
| picks.day, .ten, .top, scanner.calls | daypicks, ten, picks, scanner | each list with its own record's word | list engines | on question | server/brain/reads.js:384-410 |
| news.latest, .positions, .watchlist, .announcements, .results | social/feed (mine=held, mine=watch, type=filing), social/digest | stored feed, no AI | news hub | on question | server/brain/reads.js:452-479 |
| report.day, .journal, .accuracy | summary, journal/periods, scorecards | day, period and hit-rate figures (.journal: owner) | books, records | on question | server/brain/reads.js:489, 500, 509 |
| system.health, ai.usage, automation.show, warning.list, ai.asks | health, ai/need, ai/status, alerts/critical | status lists (health, automation, warnings: owner) | server state | on question | server/brain/reads.js:524, 533; more.js:72, 80, 87 |
| calendar.events, autopilot.show, exitguard.show, paper.show | calendar/year, autopilot, trading/exit-guard, paper | state of each (autopilot, exit guard: owner) | store | on question | server/brain/more.js:22, 32, 45, 53 |
| expense.show, loan.show | expenses, loans | totals, owner only | store | on question | server/brain/more.js:94, 104 |
| setting.show, setting.set | the route of each setting | shows or changes ~40 settings (schedule, shield, trail, desk, exit guard, autopilot, sniper, messages, vault, look), each in its range | name, new value | card | server/brain/more.js:114, 132; settings.js:22 |
| job.run | one POST per job | ~22 jobs (refreshes, learning runs, backup, test messages, resets); day.skip, paper.reset and halt.reset need the word typed | job name | card | server/brain/more.js:150; settings.js:80 |
| control.set | PUT trading/controls/:id | one switch or all; OFF of a protection, or ON of one-press, WhatsApp trading, autopilot: typed word | switch, state | card | server/brain/changes.js:41 |
| ai.switch, ai.limit | PUT ai/master, ai/need | AI on/off; spending limit (owner) | state, figure | card | server/brain/changes.js:64, 75 |
| kill | POST chattrade/kill | owner; the card says "no new positions"; the route also closes positions (defect 1) | none | card | server/brain/changes.js:81 |
| risk.set, limits.set, goal.set | PUT trading/risk, /limits, /discipline | day limits, one order's limits, daily goal; looser needs the figure typed | figures | card | server/brain/changes.js:87, 98, 107 |
| alert.add, alert.remove, watchlist.add, watchlist.remove | market/alerts, market/watchlist | same alert twice is refused by the market service | symbol, price, side | card | server/brain/changes.js:116-148 |
| notify.set, pref.set | PUT notify (owner), PUT prefs | messages by kind; risk a trade 0.1-2% | figures | card | server/brain/changes.js:158, 169 |
| order.place, .exit, .stop, .cancel, .modify, trail.adjust | order desk tools | words become an order-desk card; the brain itself sends no order; a target is never sent | side, quantity, symbol, type | order card, 60 s | server/brain/orders.js:50 |
| screen.open, chat.new, chat.search, chat.export, help | the page | opens, starts, finds, exports | words | at once | server/brain/chat.js:19-38 |
| schedule.list, schedule.add, prompt.save | the person's own store | ≤12 scheduled, ≤40 saved; asked once a trading day, ≤20 min late; an answer that needs a card is dropped | time, question | each minute | server/brain/chat.js:39-49; server/app.js:3653 |
| Sidebar groups | fixed list | Quick actions (owner), Market, Modules, Saved questions, Scheduled questions, Reports, Status, Preferences, Help; each line sends its words | role | on press | src/admin/tradeai/side-items.js |

### 2. News hub

| Item | Source | Formula or rule | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Poll loop | server | read what is due in 8 lanes → AI batch → brief when stale; one run at a time | sources | tick 10 s | server/social-watch.js |
| Sources | NSE, BSE, SEBI, RBI, ~20 press feeds, YouTube, X (own token), Google News | ≤80 sources; shortest interval: RSS 3, exchange 1, site 5, Google 5, YouTube 10, Reddit 5, X 15 min | address, interval | 1-60 min each | server/social/sources.js |
| Failed source | hub | retried after 1, 2, 4… min; after 5 in a row a 1 h rest | error, Retry-After | each read | server/social/service.js:353, 375 |
| Fetch | hub | 15 s timeout, ≤4 MB, ETag; robots.txt kept a day | url | each read | server/social/feeds.js; robots.js |
| What is kept | hub | ≤800 counted, ≤3,000 hub, ≤1,500 filings, ≤4 days; excerpt 280 characters | items | each arrival | server/social/service.js:108 |
| Categories and language | rules | word rules per category; script and words for the language | title, text | at arrival | server/social/tags.js:14 |
| Same story | rules | same canonical link, or 55% / 75% of the words shared with equal figures | titles | at arrival | server/social/tags.js:113 |
| Symbol, sector, event, tone | rules | names and aliases; 31 event rules; positive and negative word lists | instrument list | at arrival | server/social/extract.js:10-87 |
| AI reading | AI, smart mode | only relevance ≥45 (≥25 if held or watched), high impact or unclear; batches of 8; hourly budget 0-200 | item | tick | server/social/service.js `needsAi`, `process` |
| Explain a headline | AI, on a press | two lines, translation, tone, impact; kept on the item | headline, 12 related | press, 40 per 10 min | server/social/service.js:643 |
| Brief | AI | last 6 h, reused 20 min | ≤60 relevant items | ≥30 min and ≥5 new | server/social/service.js:681 |
| News mood for forecasts | rules | last 6 h, ≥3 items, only the counted sources: hub sources and filings never vote | items | on request | server/social/service.js `signal`, `_votes` |
| Tone of one stock | rules | last 24 h; tone beyond ±0.2 | items | on request | server/social/service.js `forSymbol` |
| Filings | NSE | announcements 1 min, other filings 5 min, deals 60 min; kept 10 days / 5,000 | NSE site | 1-60 min | server/filings.js:496 |
| Results ledger | filings + prices | the move after a result, measured after 6 PM | filings, bars | daily | server/filings.js |
| Desk news | AI + headlines | lean reused 15 min open / 60 min closed; scored against the price 30 min later (flat <0.05%); reaches the plan only as "caution" | headlines, price | on request | server/desknews.js:435, 600 |
| News on a held stock | rules | first report, <2 h old, relevant, not low impact: in-app warning | open positions | at arrival | server/app.js:1529 |
| Alert me | rules | relevant or macro news to the phone; one message a story | settings | at arrival | server/app.js:1513 |
| Live page | SSE | new items pushed; ≤60 streams; ping 25 s; falls back to asking | items | at arrival | server/app.js:1555; src/admin/social/Social.jsx:580 |
| Marks | person | ≤300 saved, ≤80 muted, ≤500 read | presses | at once | server/social/service.js `setMarks` |
| Feed filters | page | kind, source, category, stock, language, held, watched, time, unread, saved, search; 25 rows a step | feed | 120 s when live | src/admin/social/Feed.jsx:55 |
| Settings, sources, tokens | owner only | add, pause, remove; X token | form | press | server/app.js:1602-1607 |

### 3. Risk and execution

| Item | Source | Formula or rule | Inputs | Refresh | File |
|---|---|---|---|---|---|
| Trading switch | owner or schedule | OFF: every order from here refused (423), chat trades on paper; own stop of an entry still goes if the schedule turned it off | switch | each order | server/trading/service.js:673, `_requireOn` |
| Schedule | clock | ON 09:15, OFF 15:25; holidays OFF; a change by hand after that time stays | IST, NSE calendar | 20 s | server/trading/service.js:389 |
| One order's limits | setting | quantity ≤5,000, value ≤500,000; not for an order that reduces | order, price | each order | server/trading/service.js:78, 1641 |
| Risk guard (day) | setting, OFF by default | daily loss, profit lock, orders a day, open positions; each 0 = none; breach locks new positions for the day; tighten only while locked | day P&L, orders | each order | server/trading/risk.js:18, 85; service.js:470, 664 |
| Loss Shield: day, week | setting, ON | loss + what open stops risk ≤2% a day, ≤5% a week; after charges | capital, positions, stops | each entry | server/trading/lossshield.js:55 |
| Loss Shield: one trade | setting | risk to the stop ≤1%; no stop: 2% assumed; stop ≥0.1% away | entry, stop | each entry | server/trading/lossshield.js |
| Loss Shield: streak | setting | 3 losses in a row: 30 min pause | closed trades | each entry | server/trading/lossshield.js |
| Loss Shield: trades, sector, alike | setting | ≤3 trades a day; ≤2 in a sector and 1.5% loss there; correlation ≤0.7 over 60 sessions from the 3rd same-way | book, daily bars | each entry | server/trading/lossshield.js |
| Loss Shield: circuit, cost, adding | setting | ≥2% from a circuit; costs ≤25% of the target's gain; no adding to a position >0.1% against | quote, charges | each entry | server/trading/lossshield.js |
| Loss Shield unreadable | rule | an account that cannot be read: entry refused, exits never | books | each entry | server/trading/service.js:1104 |
| Order form checks | rule | confirm, tick step (buy down, sell up), one entry at a time, stop on its side | form | each order | server/trading/service.js:2210, 2353, 2374, 2305 |
| No second close | rule | a close larger than held minus waiting closes is refused; reduce-only orders must reduce | positions, book | each order | server/trading/service.js:2384, 2403 |
| No entry after the square-off; none at a circuit | rule | refused | clock, price band (1.5 s) | each entry | server/trading/service.js:2321, 2337 |
| Once per press | clientRef | same reference within 2 min: the same answer (memory) | reference | each order | server/trading/service.js:1667 |
| Once per key | Idempotency-Key | 24 h, 600 keys, only 2xx kept; same key with another body: 422 | header | each request | server/idempotency.js; server/app.js:852 |
| Auto stop at fill | automatic, reduce-only | SL-M for every share filled, NSE intraday; not with the Guardian Live, nor once the price is beyond the stop; one retry | fill, stop named | each fill | server/trading/service.js:1870, 1886, 1911 |
| Exit plan | rule | resting stops are cut first so exit + stops ≤ held; a far target is withdrawn for a market exit | positions, book | each exit | server/trading/service.js:2750, 2791, 2808 |
| Stop put back | automatic | exit refused or rejected: withdrawn stops placed again | order update | at once, sweep | server/trading/service.js:2877, 2952 |
| Closing rule (sweep) | automatic, cancels only | closing orders sent from here for more than is held are cancelled or cut | positions, book | 3 s, and 200 ms after an update | server/trading/service.js:3168, 3367 |
| Exit all | press | typed EXIT ALL; each position in its queue; optional cancel of waiting orders, never a guarding stop | books | press | server/trading/service.js:3058 |
| Orders of a closed trade | automatic, cancels only | position closed: its leftover orders are cancelled | fills | 150 ms, 1.2 s, then 3-9 s | server/trading/closedtrade.js |
| Lost answers | reconciliation | no answer = uncertain: searched in the book by tag for up to 2 min; given up for gone after 6 s in a readable book | order book | sweep | server/trading/service.js:2006, 3296, 3314 |
| Restart | reconciliation | stops still owed and orders followed are taken up again | store | start | server/trading/service.js:277, 303 |
| One automatic writer | lease file | beat 5 s, stale after 20 s; no lease: no automatic order; a person's press never asks it | file | each automatic order | server/trading/lease.js:54 |
| Circuit guard | automatic, reduce-only | out at 1.5% from the circuit (0.5-3), at most 30% of half the band; warning at twice that; trapped side: LIMIT at the circuit; resent after 0, 3, 3, 5, 10 s | price, band | 3 s | server/chattrade/circuit.js |
| End-of-day warning | message | 10 min before Zerodha's square-off; says when nothing will be closed here | positions | 15 s | server/chattrade/engine.js:2447, 2564 |
| End-of-day exit | automatic, reduce-only | each stock 5 min before its own Zerodha time, retried at each look; needs switch ON and the lease; left to the Guardian in Live | positions | 15 s | server/chattrade/engine.js:2417, 2249 |
| Entry cut-off in chat | rule | none from 15 min before the square-off | clock | each card | server/chattrade/clock.js:35 |
| Chat kill switch | press | locks chat entries until the next session, cancels every NSE intraday order, closes every NSE intraday position, 3 rounds | books | press | server/chattrade/engine.js:2354 |
| Chat order card | rule | 60 s; large orders need a full check | price, settings | each card | server/chattrade/validate.js:23 |
| Exit Guard, profit side | popup; the order goes only on Approve | three sensitivities: run 3/4/6 R, pullback 0.8/1/1.5 R, give-back 25/33/45%, 1-3 confirmations; never at a loss | price, run, book | ticks; expires 90 s | server/trading/exitguard-rules.js |
| Exit Guard, loss side | popup; only on Approve | near the stop, the cap or the day limit; asks again 3 → 30 min | price, stop | ticks | server/trading/exitguard.js |
| Exit Guard price | rule | price ≤3 s old, else read again; >10 s: refused; follows the price every 1.5 s, 4 times | quote | each approval | server/trading/exitguard.js:40 |
| Risk Guardian modes | owner | off, paper, trail, live; Live needs typed words and the switch ON | mode | 0.7-2 s, idle 60 s | server/riskguardian/engine.js:48, 330 |
| Guardian: unprotected position | automatic, reduce-only | no stop for 5 s: stop placed, or out at market | positions, book | tick | server/riskguardian/engine.js:76, 1699 |
| Guardian: trailing stop | automatic | only ever closer; move ≥2 ticks or 0.05%, ≥1.5 s apart; +1R: entry + charges; narrows +2R → +4R; distance = stock's own pullback noise | price, ATR, profile | tick | server/riskguardian/trail.js; engine.js:1546 |
| Guardian: stuck stop | automatic | triggered and unfilled for 3 s: out at market | order | tick | server/riskguardian/engine.js:1834 |
| Guardian: sizes | limits | 1% a trade, 5 open, symbol 200%, sector 300%, 10 lots; oversize is reduced | capital, positions | each entry, tick | server/riskguardian/limits.js:11; engine.js:2570 |
| Guardian: day, week, month | automatic in Live | loss 2% / 5% / 10%: close and lock; profit floor from +1% keeps 50%, from +2% keeps 70% | P&L | tick | server/riskguardian/limits.js:11; engine.js:2234, 2318 |
| Guardian: square-off | automatic | 5 min before Zerodha's own time | clock | tick | server/riskguardian/engine.js:1392 |
| Guardian: owner's cancel | rule | a stop the owner cancelled is not put back until asked | order update | tick | server/riskguardian/engine.js:1663 |
| Guardian kill switch | press | stops the look under way, cancels its orders, closes, sweeps, engine Off | books | press | server/riskguardian/engine.js:2350 |
| Guardian audit | log | each line carries the hash of the one before | events | each event | server/riskguardian/engine.js:490 |
| Crash rules | process | uncaught exception: exit and restart; >20 unhandled rejections in 60 s: the same | process | always | server/lifecycle.js:83 |

### 4. What the standing orders ask DrishtiAI to do by itself

| # | What exists (path:line) | What is missing |
|---|---|---|
| 1 Log everything with inputs, time, parameter version | Forecasts with inputs, time and model date: server/horizon.js:1678. Day picks with readings, plan and time: server/daypicks.js:195, 545-585. Live scanner calls by day: server/scanner.js:736. Levels by day: server/learn.js. AI calls by place, stock and model: server/ai/ledger.js:135. Hash-chained order audit: server/chattrade/engine.js:530, server/riskguardian/engine.js:503 | No one log. No parameter version on a suggestion: scanner call (server/market/scan.js:594) and day pick rows carry none; versions stand only on models and derived records (server/market/planner.js:28, server/market/callproof.js:35). Plans, verdicts and levels shown on a page or said in chat are not stored. Scanner days are deleted after 45 days, forecasts after 45 (server/scanner.js:725, server/horizon.js:46) |
| 2 Post-market labels, scorecard, recalibration | Supervisor duties run each evening and catch up: server/app.js:3641-4215. Scoring and learning: horizon 3703, early calls 3724, evidence 3745, call cards 3807, AI opinions 3820, levels 3841, day picks 3853. Confidence moved by the day's own misses: server/horizon.js:795-820, server/market/bestcast.js:609. One table of records: server/market/trustboard.js. Promised ranges checked at 7 PM: server/market/promises.js:12 | Level advice, exit advice, news-based cautions and chat answers get no outcome label. No single scorecard with metrics by parameter version |
| 3 Challengers in shadow, promotion | Forecaster: every candidate learns each day, the leader changes only when clearly ahead (server/market/horizon.js:649). Trail models in shadow, 40 trades each, better capture, drawdown and net (server/riskguardian/engine.js:74, 2124). Set-ups on paper trial at fixed looks of 20/40/80 days (server/market/proof.js:19). Grade weights: 40 days, t ≥ 2 (server/market/gradelearn.js:23). Robot rule changes: 20 trades, 8 sessions, then a trial, one bounded step (server/robot/trial.js:21, improve.js:140) | The trail promotion counts trades only: no minimum of sessions, no significance test. The forecaster's switch needs ≥500 rows of error, no count of sessions. No cap on how far a learned weight moves at a retrain (only the robot has steps). No common registry of champion, challenger and promotion |
| 4 Drift, roll-back, "no trade" | Page-Hinkley alarm on today's misses: no lean above "slight" (server/market/refine.js:102, 339; server/consensus.js:288). Trees switched off when they stop helping (server/horizon.js:840). Robot changes undone by themselves (server/robot/improve.js:278). Proven set-ups retired after 40 losing days (server/market/proof.js:73). Autopilot pauses a losing set-up (server/autopilot.js:477, 597). A clearly worse automatic retrain is refused (server/horizon.js:112, 630) | No earlier version of a model is kept: each save replaces the last (server/horizon.js:639, server/daypicks.js:957), so nothing rolls back by itself (only a whole backup restores an older one). A promoted trail model has no roll-back rule. A broken promise is only told (server/market/promises.js:28, server/dailycheck.js). Anything not proven is worded as not to act on (server/market/standing.js:26), but a drift alarm switches no set-up to "no trade": its calls go on being listed |
| 5 Self-healing data | Stream: silent, mute or dead is reconnected, one silent stock is re-read and corrected (server/market/ticker.js:401, 424; server/market/service.js:1034-1073). No stale tick is handed out when the stream is down (ticker.js:414). Stored bars: merged by time without duplicates, topped up, overlap re-checked (server/robot/history.js:74, 264, 350; server/widehistory.js:156). The scanner's live bars are rebuilt from Zerodha after a break of over a minute and re-read every 20 minutes; each live candle is compared with Zerodha's (server/scanner.js:48-50, 356, 430). Stored bars are held against the daily candles, which finds holes and wrong prints (server/market/bars.js:113). Recorder counts its gaps (server/market/tapeflow.js:217). Old price said on the position line (src/admin/stock/trade/HeldHere.jsx:68) | Ticks are stamped with the time of arrival, the exchange's own time is not compared, so an out-of-order or repeated tick is taken as new (ticker.js:566). Recorder gaps cannot be refilled. No common "data is bad" gate that withholds all advisories: each engine has its own or none (the scanner's is 3 min, server/scanner.js:40, 542) |
| 6 Health, alerts, restarts, nightly run | Health page (server/health.js); troubles told to the owner: feed, recorder, saves, disk, late duties (server/ops-watch.js:60-250); pm2 restarts, watchdog each minute (deploy/ecosystem.config.cjs, deploy/watchdog.sh); crash and rejection rules (server/lifecycle.js:83). Tests, types, pages and a browser run on each push (.github/workflows/checks.yml). Bench every evening (server/app.js:3798) | No error-rate figure or alert (server/metrics.js holds counters, none compared with a limit). No scheduled workflow: checks.yml has only push and pull_request. No npm audit or other dependency check anywhere (installs use --no-audit), no Dependabot file. The nightly bench stores its result; no comparison with the night before raises an alarm |
| 7 Walk-forward only, holdout, few parameters, no look-ahead | Trail tuning: 120 sessions to fit, 20 to test, ≥100 unseen trades, t ≥ 2 (server/riskguardian/optimise.js:24, 95). Forecasters keep the newest quarter back (server/horizon.js:465, server/ahead.js:182, server/evidence.js). Set-up search: 70/30 split, luck test, then live trial (server/market/wideshots.js:51, 440). Ideas judged only on later sessions (server/market/gradelearn.js:253) | No untouched holdout: the newest quarter is used again at every retrain, and for the forecaster chooses the champion too. No limit on the number of tuned parameters written down or tested. No automatic look-ahead test over all engines. improvement/BACKLOG.md and improvement/metrics-history.json, named in CLAUDE.md, do not exist |
