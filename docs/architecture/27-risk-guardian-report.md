# Risk Guardian: handover report

5 December 2026. The design is in `26-risk-guardian.md`; this is what was built, how it was tested, what the
figures say and what is still open.

## 1. Where it stands

- The Risk Guardian is built as a new module (`server/riskguardian/`, `src/admin/riskguardian/`). Nothing older
  was removed or weakened. The Exit Guard still asks before each exit.
- It ships in **Paper**. Live needs you: owner only, a tick box, the typed words `GO LIVE`, Trading switch ON.
- **No real order was placed at any point.** Everything ran against a simulator of the Kite API
  (`server/riskguardian/sim.js`). Its behaviour at the real Zerodha is therefore unverified.
- Tests: server 1,352 of 1,352 pass (86 of them are the Risk Guardian's), client 675 of 675 (19 are its).
- The before/after figures below come from **made-up price paths**. Real per-stock figures need your stored
  history and exist only on the VPS, where the weekly calibration fills the Per stock tab.

## 2. What was asked and what was built

| Asked | Built | Where |
|---|---|---|
| A stop at the broker on every fill, within about a second, also for orders from Kite's own app | Order updates from the Kite ticker are a cue to look at once; a reconciliation look runs every 2 s (0.7 s while anything is unsettled). The stop is placed on the first look. | `engine.js`, `plan.js` |
| SL-M where allowed, SL-limit elsewhere, a triggered stop that did not fill replaced | SL-M for NSE cash and futures; SL-limit with a buffer for options and BSE; a stop that triggered and has not filled after 3 s is withdrawn and replaced by an exit | `venue.js`, `plan.js` |
| Retry, then exit and alert if still unprotected after 5 s | Back-off retries; after the deadline the position is closed with a critical alert | `plan.js`, `engine.js` |
| Never tighten into the noise; cut size instead | The stop is placed in full first; a position larger than the per-trade limit allows is then cut (or only warned about, your choice) | `engine.js`, `limits.js` |
| Trail distance per stock, price and moment | Expected move (ATR on two timeframes, the stock's own range by time of day and weekday, straddle and VIX for F&O, realised against usual volatility) × the stock's own noise band | `context.js`, `profile.js`, `trail.js` |
| Tick, spread, circuit band, round numbers, levels | Minimum distance in ticks and in spreads plus slippage; rounded to tick; held inside the band; snapped just beyond swing, VWAP, Supertrend, previous day, opening range, never on a round number | `trail.js` |
| Break-even at +1R, tighter from +2R, fading momentum, last 30 minutes, optional partial booking, never loosened | All of these; the stop only ratchets | `trail.js` |
| Throttling, 25 changes an order, 10 orders a second | A change goes out only for 2 ticks or 0.05%, not more often than every 1.5 s; one limiter for every order at 5 a second; near 400 a minute or 5,000 a day only exits go out | `plan.js`, `venue.js`, `engine.js` |
| Walk-forward calibration per stock, accepted only out of sample, weekly, shadow models | Tuned on 120 sessions, tested on the next 20, sliding; judged on paired net result per trade, profit factor, capture ratio and every kind of session; a weekly quiet-hours duty; three shadow models on your own trades | `replay.js`, `optimise.js`, `calibrate.js` |
| Daily profit lock | Floor at 50% of the best profit from +1% of capital, 70% above +2%, only rising; at the floor everything is cancelled and closed and entries are blocked | `limits.js`, `engine.js` |
| Capital protection | Pre-trade check (risk a trade, open positions, exposure per stock and sector, lots, margin); daily loss limit; weekly and monthly limits; capital floor with a manual reset; Kill Switch | `limits.js`, `engine.js` |
| Lifecycle and edge cases | Stop cancelled when the position closes by any route; own square-off before Zerodha's; GTT for CNC and carried F&O; gaps, circuit locks, freeze-quantity slices, stale prices, refusals, duplicate updates, idempotent tags; state rebuilt from the broker after a start | `plan.js`, `engine.js`, `venue.js` |
| Screens | One card on the Positions page: mode switch, Kill Switch, day meter, each position with its stop, stage, rupees at risk and locked in, distance and its reason, the stock's profile; tabs Limits, Per stock, Record, Audit log, Before Live | `src/admin/riskguardian/` |
| Audit log, alerts | Append-only log, each line chained to the one before by a hash; alerts on the card, Telegram and email optional | `engine.js` |
| Compliance | Zerodha, NSE and SEBI rules as read on 5 December 2026 are in one table, with what is yours to set up | `venue.js`, Before Live tab |
| Tests | Unit tests for every calculation, a replay harness, chaos tests, the paper checklist | section 5 and 9 |

## 3. Where I chose differently, and why

1. **The noise band is the deepest pullback of each move, not every pullback.** The first version took the
   80th percentile of every dip between two new highs (about 1.7 ATRs). A trade has to survive all the dips of
   a move, so that band sat inside the noise: on made-up paths 57% of its stop-outs were followed by the price
   passing its earlier best, and it lost money. The measurement itself was corrected: one figure per session
   and side, the deepest pullback inside the main move (about 3.1 ATRs at the 80th percentile). That is close
   to the 3 × ATR many traders use, but here it comes from each stock's own history.
2. **Your Live switch is the approval.** You ruled earlier that DrishtiAI places no order without your
   approval. Live sends protective orders by itself. The Live dialog lists every kind of order it will send
   and says that the switch and the typed words are your approval for all of them. Nothing else in DrishtiAI
   gains this right.
3. **The Kill Switch takes two presses.** One stray tap on a phone should not flatten the account. It sends
   real orders in every mode, Paper too, and says so.
4. **Overrides are per segment and per stock, not per strategy.** A Zerodha position carries no strategy label.
5. **Protect first, then resize.** An oversize position gets its full stop on the first look and is cut on a
   later one, so it is never unprotected while being cut.
6. **The fixed-percentage baseline is tuned too**, walk-forward, per stock. Beating an untuned trail proves
   little. Acceptance also needs a paired gain per trade with t of 2 or more and no loss in any kind of session.
7. **Limits can be tightened but not loosened while the market is open.**
8. **A single-leg GTT, not OCO, for delivery and carried F&O.** The engine trails and has no fixed target, so
   a second leg would only be something else to keep in step.
9. **A stop that triggers can still fail to fill.** Zerodha turns SL-M into a limit near the trigger (market
   protection). A gap through the stop leaves an open limit order, so the engine withdraws it and exits.
10. **Closed and bought again between two looks is a new trade.** Found in testing: the new position would
    have inherited the old stop, which could stand above the new price and close it at once. The day's
    cumulative sold quantity now shows it, the old stop is withdrawn and a fresh one placed.
11. **Leaving Live leaves the stops at Zerodha**, listed on the card with one press to cancel them. Removing
    protection silently would be the worse default.

## 4. Code changes

New, Risk Guardian only (about 9,000 lines with tests):

| File | Lines | What it is |
|---|---|---|
| `server/riskguardian/engine.js` | 1,476 | The engine: looks, trackers, orders, day's money, locks, modes, recovery, audit, alerts, state for the screens |
| `server/riskguardian/plan.js` | 216 | Pure planner: what should rest at Zerodha against what does |
| `server/riskguardian/trail.js` | 266 | The trailing stop |
| `server/riskguardian/context.js` | 221 | Expected move and market context at a moment |
| `server/riskguardian/profile.js` | 263 | A stock's noise band from its own history |
| `server/riskguardian/limits.js` | 246 | Charges, day P&L, floor, loss limits, pre-trade check |
| `server/riskguardian/venue.js` | 99 | Broker and exchange rules in one table |
| `server/riskguardian/feeds.js` | 272 | Prices, bars, profile and VIX for the engine (reads only) |
| `server/riskguardian/replay.js`, `optimise.js`, `calibrate.js` | 550 | Replay, walk-forward and the judge, the weekly duty |
| `server/riskguardian/sim.js`, `synthetic.js`, `math.js` | 768 | The Kite simulator, made-up price paths, shared arithmetic |
| `server/test/riskguardian-*.test.js` (4 files) | 1,795 | 86 tests |
| `src/admin/riskguardian/` (6 files + test) | 2,685 | The card, its tabs, its styles, 19 tests |
| `docs/architecture/26-risk-guardian.md` | 213 | The specification |

Changed (additions only; these files also carry the Exit Guard's uncommitted additions):

| File | Change for the Risk Guardian |
|---|---|
| `server/app.js` | The engine, its feeds and its ten routes under `/api/admin/trading/risk-guardian`; the pre-trade hook |
| `server/trading/broker.js` | GTT read, place, change and delete (still the only file that can send an order) |
| `server/trading/service.js` | GTT calls, checked so that one can only close something already held; an own tag for orders placed from inside the server; the `preTrade` hook |
| `server/docs.js`, `server/vault.js`, `server/live.js` | The new collections, their backups, the live topic |
| `src/admin/stock/trade/Account.jsx` | Shows the card above the Exit Guard card |
| `src/admin/stock/docs/content/trading.js` | A guide chapter |

Nothing is committed. The house rules still hold and are tested: `broker.js` is the only file that sends an
order, and the module makes no AI call.

## 5. Test results

| Suite | Result |
|---|---|
| Server, all | 1,352 of 1,352 pass |
| of which `riskguardian-rules` (limits, charges, venue rules, planner) | 20 |
| of which `riskguardian-trail` (profile, context, trail) | 25 |
| of which `riskguardian-replay` (replay, walk-forward, judge) | 12 |
| of which `riskguardian-engine` (the real path: engine → TradingService → KiteBroker → simulator) | 29 |
| Client, all | 675 of 675 pass in 123 suites (19 for the card) |

Chaos cases covered: the stop refused (retry, then exit with a critical alert); the refusal clearing; the order
landing with its answer lost (found by tag, no second order); a stop that triggers and does not fill; Zerodha
not answering; the server dying mid-trade (rebuilt from the broker, no second stop); twelve positions at once
against the limiter; partial fills, an add, a partial exit; a gap through the stop; duplicate order updates.

Checked by eye in a preview of the real app against the simulator: Paper, the Live switch, trailing, the profit
floor, the daily loss lock and the Kill Switch, at 390, 768, 1024 and 1440 px, and both themes. No text is cut
or spills, and every text on the card's six tabs measured 4.5:1 or better. Eight things found there were
corrected (cut-off dropdown text, a
squeezed checkbox, a stock name broken across lines, a sign separated from its amount, the wording of a paper
exit and of a short's trail, a missing alert for a position opened on a locked day, and item 10 above).

Not tested, because it cannot be here: the real Zerodha (latency, exact refusal wording, GTT behaviour, the
6 AM logout), and real history.

## 6. Before and after, on made-up price paths

Read this as a test of the machinery, not as a forecast. Six made-up stocks, 220 sessions each, walk-forward
(tuned on 120 sessions, tested on the next 20, five windows), 2,059 out-of-sample trades, the same entries for
every trail, charges and slippage included. "Stopped by noise" is the share of trades that were stopped and
then saw the price pass its earlier best.

### All six together, out of sample

| Trail | Net result | A trade | Given back a trade | Stopped by noise | Deepest drawdown |
|---|---|---|---|---|---|
| Adaptive, tuned walk-forward | +₹3,35,213 | +₹162.80 | ₹664 | 5.1% | ₹51,135 |
| Adaptive, default dials | +₹1,23,159 | +₹59.81 | ₹592 | 29.7% | ₹49,546 |
| Fixed %, tuned walk-forward per stock | +₹2,73,262 | +₹132.72 | ₹624 | 10.8% | ₹54,865 |
| Fixed 0.5% | −₹62,727 | −₹30.46 | ₹474 | 36.9% | ₹72,363 |

### Each stock

| Made-up stock | Trail | Trades | Net result | Capture ratio | Given back a trade | Deepest drawdown | Stopped by noise |
|---|---|---|---|---|---|---|---|
| Trendy | Adaptive, tuned | 354 | +₹62,112 | 0.30 | ₹585 | ₹19,037 | 5.1% |
| | Adaptive, default | | +₹33,332 | 0.21 | ₹524 | ₹13,031 | 28.5% |
| | Fixed %, tuned | | +₹68,037 | 0.32 | ₹573 | ₹19,345 | 3.4% |
| | Fixed 0.5% | | +₹19,791 | 0.16 | ₹481 | ₹16,111 | 33.6% |
| Choppy | Adaptive, tuned | 358 | −₹12,837 | 0.06 | ₹708 | ₹51,135 | 7.8% |
| | Adaptive, default | | −₹19,353 | 0.04 | ₹587 | ₹49,546 | 31.0% |
| | Fixed %, tuned | | −₹15,418 | 0.05 | ₹704 | ₹54,865 | 9.5% |
| | Fixed 0.5% | | −₹30,292 | 0.00 | ₹498 | ₹43,528 | 41.6% |
| Quiet | Adaptive, tuned | 379 | +₹9,632 | 0.23 | ₹347 | ₹10,600 | 6.1% |
| | Adaptive, default | | −₹6,652 | 0.14 | ₹305 | ₹13,600 | 28.8% |
| | Fixed %, tuned | | +₹15,320 | 0.26 | ₹304 | ₹10,426 | 12.4% |
| | Fixed 0.5% | | +₹18,746 | 0.28 | ₹326 | ₹8,074 | 5.3% |
| Loud | Adaptive, tuned | 359 | +₹1,66,861 | 0.34 | ₹1,053 | ₹16,557 | 3.9% |
| | Adaptive, default | | +₹1,18,629 | 0.25 | ₹929 | ₹14,585 | 27.9% |
| | Fixed %, tuned | | +₹1,22,496 | 0.26 | ₹906 | ₹13,769 | 24.2% |
| | Fixed 0.5% | | −₹23,061 | 0.01 | ₹540 | ₹31,415 | 67.1% |
| Low-priced | Adaptive, tuned | 249 | +₹66,705 | 0.27 | ₹927 | ₹11,397 | 4.0% |
| | Adaptive, default | | −₹10,737 | 0.03 | ₹918 | ₹27,231 | 34.1% |
| | Fixed %, tuned | | +₹38,283 | 0.18 | ₹888 | ₹16,092 | 14.5% |
| | Fixed 0.5% | | −₹72,363 | −0.16 | ₹663 | ₹72,363 | 61.8% |
| High-priced | Adaptive, tuned | 360 | +₹42,740 | 0.29 | ₹463 | ₹7,593 | 3.3% |
| | Adaptive, default | | +₹7,939 | 0.15 | ₹405 | ₹8,302 | 29.4% |
| | Fixed %, tuned | | +₹44,545 | 0.30 | ₹469 | ₹7,757 | 1.9% |
| | Fixed 0.5% | | +₹24,451 | 0.22 | ₹402 | ₹7,334 | 21.1% |

### The judge's verdict on each

| Made-up stock | Tuned adaptive against the better plain trail, a trade | t | Verdict |
|---|---|---|---|
| Trendy | −₹16.74 | −1.47 | Not accepted: no gain |
| Choppy | +₹7.21 | 0.39 | Not accepted: the gain is within noise |
| Quiet | −₹24.05 | −3.21 | Not accepted: a plain 0.5% trail was better |
| Loud | +₹123.58 | 2.25 | Not accepted: it lost in range-bound and quiet sessions |
| Low-priced | +₹114.15 | 2.55 | Not accepted: it lost in quiet sessions |
| High-priced | −₹5.01 | −0.41 | Not accepted: no gain |

### What these figures do and do not say

- The gate does its job: none of the six tuned sets was adopted, including two that beat the baseline by a
  clear margin overall but lost in one kind of session. With a rejected set the engine keeps the default dials.
- Tuned walk-forward, the adaptive trail made more than the tuned fixed trail over all six together
  (+₹3.35 lakh against +₹2.73 lakh), with fewer noise stop-outs and a slightly smaller worst drawdown. Stock by
  stock it won clearly on two, lost clearly on one and was level on three.
- On default dials it beat a plain 0.5% trail by a wide margin, and it did not beat a fixed trail tuned per
  stock. Its noise stop-outs are still near 30%.
- One adaptive setting was usable on six very different made-up stocks, where one fixed percentage was good
  on two and ruinous on two (67% and 62% noise stop-outs).
- These paths drift for a whole session and have no real intraday reversals, news or gaps. That favours wide
  trails. Real history can give a different answer for every line above.

## 7. Open risks

1. **Never run at the real Zerodha.** Fill latency, the exact text of refusals, freeze-quantity messages and
   GTT behaviour were copied from documentation into the simulator. "Within a second" was measured in process
   and leaves out Zerodha's own latency.
2. **Zerodha's terms.** Kite Connect's terms, clause 2(e), say the API is not meant for fully automated
   trading without manual intervention. NSE's circular (NSE/INSP/77559) has a "tech-savvy retail client"
   category with an undertaking. Whether automatic protective stops and square-offs on your own account need
   anything from you is a question for Zerodha, in writing, before Live.
3. **The stop is not a guarantee.** A gap through it fills at the gap. A circuit-locked stock cannot be exited
   until it unlocks; the engine keeps trying and alerts.
4. **Between the 6 AM logout and your login nothing can be placed or moved.** Carried positions are covered
   by GTTs, which work without a login. A GTT that sells delivery shares needs DDPI on the account.
5. **An order placed in Kite's own app cannot be refused before it fills.** It is protected after the fill
   and, if oversize, cut. On a locked day it is closed again, with an alert.
6. **The daily limits act on the next look, not at the exact rupee.** In a fast market the day can end below
   the floor or the loss limit. The exit charges of a very large F&O position alone can pass the daily limit.
7. **F&O contracts and BSE stocks have no stored history.** They use bars the engine samples itself and a
   flagged stand-in distance of 2% until bars exist. They are never called calibrated.
8. **Default dials are unproven on real data.** On made-up paths they were stopped by noise in about 30% of
   trades. Paper for at least two weeks is how you see the real figure before any order is sent.
9. **Calibration takes time.** About 2 to 3 minutes a stock on this machine. The weekly duty works within a
   20-minute budget every six quiet hours, so a long watchlist takes several nights.
10. **Charges are an estimate** from the published rates. Compare with the contract note in Paper.
11. **Telegram and email alerts** use the channels already set up on /vdesk; they were not sent in testing.

## 8. To set up before switching to Live

1. Deploy to the VPS and leave it in Paper. Run **Per stock → Calibrate now** and let the weekly duty finish
   your watchlist. Read which stocks have accepted dials and why the others do not.
2. **Static IP:** whitelist the VPS's IP in the Kite developer console. Orders from any other address are
   refused.
3. **Daily login** with 2FA from /vdesk each morning.
4. **Ask Zerodha in writing** about clause 2(e) and the tech-savvy undertaking (risk 2).
5. **DDPI** active if you carry CNC positions.
6. **Limits tab:** read every figure. The defaults are 1% of capital a trade, 2% daily loss, 5 open positions,
   floor from +1% keeping 50% (70% above +2%), weekly 5% and monthly 10%, no capital floor, no daily target.
   Choose the capital source (the morning's margin, or a fixed figure).
7. Decide **partial booking** (off by default), the **oversize** behaviour (cut, or only warn) and the
   **square-off lead** (5 minutes before Zerodha's 3:25 PM for stocks and 3:26 PM for F&O from 7 December 2026).
8. Switch on **Telegram or email** alerts if you want them, and check one arrives.
9. Remember that Zerodha's own Kill Switch (Console) is a different thing and cannot be pressed through the
   API.
10. Start Live with **one small intraday position** and watch the stop appear in Kite.

## 9. Paper checklist: at least two weeks of trading days

1. Every position you open, also from Kite's own app, appears on the Now tab within a few seconds with a stop.
2. The first stop is outside the stock's ordinary wiggles. Count how often the paper stop is hit and the price
   then carries on your way (the Record tab compares each paper stop with your real exit).
3. The stop only ever moves closer. Follow the audit log's "Trail moved" lines for one trade from start to end.
4. At +1R the stop is at your entry plus charges; from +2R it keeps more of the gain.
5. A partial fill, an add and a partial exit each change the quantity the stop covers.
6. A delivery (CNC) position shows a GTT, an intraday one a stop order, an option an SL-limit.
7. The day meter matches your own reading: compare Day P&L after charges with Kite's P&L minus the charges on
   the contract note, for three days.
8. On a day profit passes the switch-on level, the floor appears and only rises. On a losing day, note where
   the loss limit would have closed everything.
9. An order that breaks a limit shows a warning with the reason (in Live it would be refused).
10. Restart the server once during market hours: positions and stops are picked up without a gap in the audit
    log.
11. Leave it running across the 6 AM logout: after your morning login it carries on by itself.
12. The audit log says the chain is intact every day.
13. After the first weekly calibration, read the Per stock tab.
14. Count noise stop-outs over the two weeks. If the paper stop is hit and the price then passes its earlier
    best in more than about one trade in four, raise the band multiplier on the Limits tab (or for that stock,
    under Overrides per stock) before going Live.

The same list is on the card's Before Live tab.
