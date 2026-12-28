# 41 · Working through a market day (28 December 2026)

Measured in the cloud on public NSE bars (Yahoo Finance; NIFTY 100 as of November 2026), with the desk's own code where named.
Not Zerodha's bars, and today's list looks back on its own winners, so the past looks a little better than it was.

## 1. What was measured

| Question | Data | Answer |
| --- | --- | --- |
| Does the last move say anything about the next? | 60 sessions, 5-minute bars, stock against market | A slight snap-back at 5 minutes (rank correlation −0.05), less at 15 (−0.02), none at 60 |
| Is the snap-back a trade? | the same; the 10 strongest each side | No: +0.007% a trade at the last price, +0.003% at the next open, +0.001% a bar later, against about 0.12% of costs |
| Do the morning's leaders carry on? | from 9:45, 10:15, 11:15, 1:00 to 3:15 PM | −0.01% to +0.05% before costs: nothing beyond luck |
| Does the first hour say how the index ends? | 725 sessions, Nifty and Bank Nifty | No (t 0.3 and 1.1) |
| Would holding for days or weeks work better? | 20 years of daily prices, eight ideas fixed beforehand, judged on 2007 to March 2021 | Costs matter far less, but none of the eight beat owning all the same stocks equally. The newest 30% was left unread |

**Plainly:** none of these is a reason to trade. The direction of the next minutes is close to a coin toss for any method tried here.

## 2. Two faults in the 5 to 30-minute forecaster

1. **A price that did not move counted as a wrong direction.** 2 to 4% of the examples. On the same 24,500 forecasts the 15-minute
   figure was 50.2%; of the times the price moved it is about 51.4%. The live record (`_liveStats`) already left such cases out;
   the training, evening and per-stock figures did not. Now they do.
2. **At least 30% of the fitted move was always stated**, evidence or not. The desk's own training, run on four periods:

| 15 minutes, periods ending | Skill with the 30% floor | Without it |
| --- | --- | --- |
| 24 December, 60 sessions | −0.0023 | 0.0000 |
| the 56th session | −0.0017 | 0.0000 |
| the 52nd session | −0.0029 | 0.0000 |
| the 46th session | −0.0003 | 0.0000 |

   Skill is against "no change"; below zero means worse than saying nothing. Now only what the unseen sessions support is stated
   (`MIN_SLOPE` 0.02). The forecaster retrains once by itself (recipe 3), after market hours. The bands are unchanged and held 68
   to 72% against the 70% they state: **the range is the useful part of this forecast, the arrow is not.**

Tried and not added: the market's last bar and the stock's own move beyond it as inputs. No gain at any horizon over 30 test days.

These four periods are short and overlap; the server trains on a year and may find a little more. Its own figures are the ones to read.

## 3. The opening forecast, on 116,000 real openings

NIFTY 100, 2022 to today, each opening forecast from the sessions before it with the desk's own functions. Looked at first on 2022 to
2024, then once on 2025 and 2026. The real overnight cue is not in public data: the index's real gap was used, once exact and once with a made-up error of 0.2%.

| 2025 and 2026 | Index gap known | Cue off by about 0.2% |
| --- | --- | --- |
| Miss of "opens at yesterday's close" | 0.53% | 0.53% |
| Miss of the desk's blend | 0.41% | 0.45% |
| Its best single part | 0.41% | 0.46% |
| The old "70%" band held | 82.9% | 79.5% |

- **The price it states is left as it was:** the blend is as good as or better than each of its parts.
- **The band was too wide.** It assumed bell-shaped misses; a few huge mornings stretched it. Now it is the size 70% of the stock's own
  misses stayed within, widened by the cue's usual error (0.2% until the record has 8 mornings of its own). The finished function on 2,599 openings of
  2025 and 2026: holds 70.3% with a cue and 72.6% without, and is about a quarter narrower.
- The learned band scale starts again: records made with the old band would have shrunk the new one twice.

Most of an opening gap stays unknown before the open: about three quarters of the plain miss remains.

## 4. The day's high and low

`server/market/rangefc.js` on three years of hourly bars (703 sessions, the newest 211 held out, 20,671 stock-days). The server's own bench uses 5-minute bars.

| Lines | Said | Held (high / low) |
| --- | --- | --- |
| Drawn at the open | 68% | 66.7% / 68.2% |
| | 90% | 89.6% / 90.3% |
| Drawn the evening before, until now | 68% | 63.0% / 64.2% |
| | 90% | 85.9% / 85.9% |
| Drawn the evening before, repaired | 68% | 66.8% / 64.0% |
| | 90% | 88.5% / 87.6% |

- **At the open they are right** and were left alone. The average daily range stays the leader; the best estimator is 0.9% better, below the 2% asked.
- **The evening before, the overnight gap was missing:** distances measured from the open were drawn from the last close. They now have their
  own, measured from the close. The server uses them after its next evening bench. The low is still held a little less often than said.

## 5. The read-only report

A cloud session reaches this server over HTTPS only, never SSH. `stock-deploy --report-key` makes a key for `GET /api/ops/report`
(`server/ops-report.js`): health, forecast accuracy, evening jobs, error log, cleaned of names, sums and secrets. It opens nothing
else, only its SHA-256 is stored, and `--report-key-off` withdraws it at once.

The budget of server routes went from 548 to 549 for it.

## 6. The day itself (public 5-minute bars)

**9:33 AM.** Nifty opened flat (0.00%) and stood at −0.37%; Bank Nifty −0.51%; India VIX +6.8% to 13.5. Of 100 stocks 15 were up and 83 down.
Pharma was the only sector up (+0.2%), metals the weakest (−0.9%). Largest falls: BOSCHLTD −2.9%, ADANIGREEN −2.7%; largest rise: DRREDDY +2.2%.

**11:28 AM.** The morning's fall was bought back: Nifty +0.29% (it stood at −0.37% at 9:33), Bank Nifty +0.25%, India VIX back to 13.0. Of the
100 stocks 50 were up and 50 down, against 15 and 83 at 9:33. Healthcare and pharma led (+1.0%, +0.9%), metals were weakest (−0.5%). Largest rise:
DRREDDY +2.6% (it had opened 1.2% down); largest fall: BOSCHLTD −4.1%. Breadth in the first quarter of an hour did not carry the day so far.

## 7. The 5 and 15-minute forecasts, scored on this morning

100 stocks, 9:20 to 11:35, replayed through the server's own forecast code (`Horizon._compute`) on public 5-minute bars, each forecast seeing
only finished bars. It is a replay, not the server's own record: that one also carries each stock's learned correction and the order book.

| | Forecasts | Direction right | Miss, against "no change" | 70% band held |
| --- | --- | --- | --- | --- |
| 5 minutes | 2,700 | 48.5% | 0.119% / 0.119% | 69.5% |
| 15 minutes | 2,500 | 46.5% | 0.217% / 0.217% | 66.0% |

- **Direction was a coin toss, and the forecaster said so:** not one forecast leaned 55% or more to a side, so it called no trade.
- **The weak spot was 9:50 to 10:15,** when the market turned up together: the 15-minute band held 44%.
- **The band was wrong by time of day.** On the nine sessions before, with a model trained only on the days before each, the band held 47% at
  9:20 and 74% in the afternoon. One width served the whole day.

**Changed:** the band has a width for each part of the day (`bandT`, recipe 4, `server/market/horizon.js`), learned from unseen sessions and
moved a little each evening. The stated chance uses the same spread. Forecast prices do not change. The same nine whole days, 64,800 to 66,600
forecasts each:

| Made at | 5 min, held before → now | 15 min, held before → now |
| --- | --- | --- |
| 9:20 | 46.6% → 66.9% | 48.8% → 66.1% |
| 9:25–9:30 | 56.6% → 66.2% | 57.2% → 66.9% |
| 9:35–9:45 | 64.6% → 64.6% | 63.3% → 67.6% |
| 9:50–10:15 | 62.0% → 67.9% | 66.2% → 70.7% |
| 10:20–12:15 | 68.3% → 70.1% | 69.1% → 70.6% |
| 12:20–2:30 | 73.8% → 70.7% | 74.6% → 71.0% |
| 2:35–close | 73.7% → 70.2% | 75.0% → 72.7% |

Width and misses together (the interval score) improved 0.6–0.7%, on 9 of 9 days at 5 minutes and 8 of 9 at 15. The server starts using it after it
retrains by itself, which it does outside market hours.

## 8. The Desk's own tuning was thrown about by one market move

The Desk's 5 and 15-minute forecast (`server/market/bestcast.js`) nudges the width of its band after every check so that it holds 70%. Thirty
stocks are checked at the same moment and miss together, so one market-wide swing counted as thirty separate lessons.

Replayed over ten real days (14 to 28 December, 90 stocks in three groups of 30, the forecaster's forecasts only; the server's consensus and
live prices are not in public data):

| Step per check | 15 min: width, times its proper size (middle 90%) | 15 min: interval score | 5 min: interval score | Held |
| --- | --- | --- | --- | --- |
| 0.04 (before) | 0.57–2.07 | 0.774 | 0.441 | 70% |
| **0.005 (now)** | 0.85–1.14 | **0.724** (6.5% better) | **0.436** (1.2% better) | 70% |

- A width learned with the old step starts again from the forecasts' own bands, once.
- A price that ends exactly where it was no longer counts as a wrong lean in the Desk's record.
- Looked at and left alone: the size-of-move setting (no measurable difference), and the refiner's band (it misses more than the forecaster's
  on these days, and its own proof rule keeps it from leading while that is so).

## 9. Early calls: proof by whole sessions, and which way

Two faults in how the early calls (`server/ahead.js`, `server/market/ahead.js`) judged themselves:

- **Neighbouring bars were counted as separate proof.** Rows for calibrating and rows for judging alternated within one day, and a hundred stocks
  moving together on one day counted as a hundred proofs. Now whole unseen sessions alternate, and a call is proven only when it beats the usual
  rate over at least 5 sessions by more than two standard errors between sessions.
- **A warned turn was read as a direction.** A busy hour makes a turn and a carry-on both likelier. A side is now named only when the warned
  outcome came more often than its opposite, session after session; otherwise the words are "a sharp move is more likely, but the record does not
  say which way", and that warning no longer counts as a reversal elsewhere on the Desk.

Measured on 60 stored sessions (7 judged, none of them used to fit or calibrate):

| Call | Usual | Came when warned | Proven | Names the side |
| --- | --- | --- | --- | --- |
| Turn, 5 min | 28.1% | 38.3% | yes | no |
| Turn, 10 min | 27.3% | 37.8% | yes | no |
| Turn, 15 min | 26.7% | 39.3% | yes | **yes** |
| Turn, 20 min | 26.6% | 41.0% | yes | **yes** |
| Carry on, 5 min | 26.2% | 35.2% | yes | no |
| Carry on, 10 min | 26.0% | 31.7% | yes | no |
| Carry on, 15 min | 26.1% | 33.1% | **no** (was yes) | no |
| Carry on, 20 min | 25.7% | 31.9% | **no** (was yes) | no |

Seven sessions is a small sample; each evening's session is added. A model kept from before serves until the server retrains it, outside market
hours. The evidence desk already judged by whole sessions; there, a price that ends exactly where it was no longer counts as a wrong lean.

## 10. Pop-ups: one per event, true while shown

- An order, a price alert, a coach's note and the daily goal each keep one key (`src/admin/ux/alertRules.js`, `ux/snack.js`). Before, the same event
  could stand two or three times: the trading stream's note, the critical alert and the goal's own popup.
- A ready shot and a proposed exit show only on their live cards, which know when they end. Their critical alert stayed after they had expired; it is
  now only a desktop notification for a tab out of sight, within 2 minutes.
- Advice leaves by itself and is not shown late: notes and daily-goal warnings after 15 minutes (a danger note after 60), price alerts after 60. Facts
  (a stop hit, a rejection, a lock, a loss limit, no stop-loss) stay until closed. Every critical popup says when it happened.
- "Order sent" is not written over a fill or a rejection that arrived first.
- The live call's sound comes only for a trade coming into play or ending, once it has stood 10 seconds. Desktop notifications come only while the tab
  is out of sight.
- A plain "Saved." leaves after 6 seconds; bookmarks and read marks show on their own button only.

## 11. False "EXIT NOW", and trades judged on minutes they did not live through

A one-minute bar holds the high and low of the whole minute, also what came before an entry and after an exit. Six places counted that as the trade's own.

- **The exit coach could say EXIT NOW seconds after buying.** Example: the minute runs to ₹1,009 and falls back, you buy at ₹1,003 in its last
  seconds, and the coach read ₹6 a share as "gained and given back". Now only the close of the entry's minute counts (`trading/exitcoach.js`).
- **"Break-even" was not.** The coach's break-even stop was a flat 0.06% beyond the entry. The real charges of an intraday round trip are about
  0.11% on ₹50,000, 0.085% on ₹1 lakh and 0.055% on ₹3 lakh. It is now worked out from the order itself.
- **The same minute** also entered the Journal's best and worst, the Lab's replays, the AI targets' record and the day picks' results (which teach
  the picks). All use `market/since.js` now; the Journal measures its trades of the last 58 days again when asked.
- A stop the price jumped past was recorded as filled at the stop in the Lab and the day picks. It is recorded at the open.

And in the daily goal (`trading/discipline.js`):

- After part of a position was booked, the price that keeps half its best gain was counted from the average, so it could name a price far above
  the market. It is counted from the P&L and price of now.
- Coming back from a target already reached said "Close to the target". It now says "Slipping back from the target", at once.

## 12. Stocks of the Day: "proven" means more than luck

- **The learned model** helped rank the list once its picks beat the rules by 0.03R on 100 unseen picks. Picks of one day share that day's market, so
  100 picks can be a handful of days. A model of random numbers passed that test 8–10% of the time, and the model is learned again every evening.
  It now needs 30 unseen sessions and a lead beyond twice its own error by whole sessions: random numbers pass 1–3% of the time
  (`leadOf` in `market/daypicks.js`). A stored model judged by the older rule counts as not proven until the next learning.
- **The weight of each reason** moves by the same rule: 30 calls, 10 sessions, and a difference beyond twice its own error.
- **The card** said only how many calls of that strength made money. It now also says what they earned or lost on average after costs, and says to skip
  a pick from a band that lost. That figure was in a hover tip, which a tablet cannot show. "Past year" was the newest quarter: it says "Past sessions".

## 13. Trade Core: grade A only for a set-up proven over 20 sessions

Grade A is kept for a proven set-up. A set-up could prove itself by its own record: 30 calls at t 2, counted call by call and looked at after
every call. Simulated over 120 sessions with calls that share their day's market, a set-up that **loses** 0.05R a call became "proven" 38% of the
time; with 14 set-ups that is near certain for some. By whole sessions, 20 of them, and a lead of three times its own error, it is 0.6%.
The price: a set-up that truly earns 0.2R proves itself this way in 28% of such periods instead of 93%. It still trades as grade B, and the bench can
also prove it. Demotion is unchanged and quick: 20 calls at −0.1R (`PROOF`, `stats`, `standingOf` in `market/tradecore.js`).

The Desk's 15-minute lean added to a grade once 55% of 100 calls were right. It now needs 10 sessions, and to be above half by twice its error by
whole sessions (`leanProvenOf` in `market/bestcast.js`). The count by session starts today.

## 14. The Intraday Plan waits unless a method really held up

The plan for one stock could say "trade the break, it has held up here" after 8 trades averaging +0.05R. A method that loses 0.1R a trade passes
that 15 to 31% of the time. It now needs 20 trades and a profit of one and a half times its own error (0 to 3%), else the plan says WAIT.
"Held up" as a verdict needs 20 trades too. A losing record still stops a plan after 8 trades (`RELIABLE` in `market/intraplan.js`).

## 15. The Sniper's open shots, and what the paper trades may say

- **An open shot** was read on the five-minute bar that held its fill, also on the part before the fill. A spike just before it counted as "1R
  reached", which arms the trailing stop and the leave rules. Only that bar's close counts now (`_manage` in `sniper.js`).
- **Paper-test findings** wrote "keep taking them at full planned size" into the skills file every AI answer follows, on 30 trades at t 2 over ten
  slices, however few the days. "Works" now needs 20 sessions and t 3, by whole sessions. "Loses" needs t −2 over 5 sessions, so a warning may come
  sooner than praise. The section is written again after the next paper test.

## 16. One square-off time: 3:25 PM

NSE's rules of 7 December 2026 were in the session table (`market/session.js`), so every countdown and simulation was right. Seven AI prompts, the
trading-skills file, a Desk note, the printed calendar and four manual pages still gave the times of before: 3:12 PM in F&O stocks, or "about
3:15 to 3:20". The AI planned 13 minutes short in those stocks. All say 3:25 PM now. In a kept skills file only the desk's own line is read with
the new time; the owner's own words stay. The Autopilot's grading fills a jumped stop at the open, like the rest.

## 17. Levels and habits: no advice from a handful

- **"This level has held N%"** switched to a stock's own record after 8 tests, where luck alone moves the share by 17 points. It now needs 30;
  until then the record of all stocks is shown, named as such (`OWN_TESTS` in `trading/levellearn.js`).
- **"What to continue"** on your own trades needed three trades. It needs 20 over 10 days and a profit of twice its own error; **"what to avoid"**
  10 over 5 days, because a warning only saves money (`analysis/insights.js`). The page says so.

## 18. The market at 1:48 PM, and the forecast ranges so far

Nifty 25,312 (+0.13%), Bank Nifty 63,182 (+0.33%), India VIX 13.18 (+4.1%); 45 of 100 stocks up, 55 down. Strongest: healthcare +0.7, pharma +0.6;
weakest: auto −0.6, metal −0.5, FMCG −0.4. Top: DRREDDY and CUMMINSIND +1.7. Bottom: BOSCHLTD −4.7, TATACONSUM −2.3, TMCV −2.1.

The forecaster, trained up to the session before and scored on today's bars to 1:45 PM (100 stocks). The ranges are meant to hold 70%:

| ahead | to 11:30 | 11:30 to 1:45 |
|---|---|---|
| 5 min | 72.5% | 70.9% |
| 10 min | 69.7% | 72.0% |
| 15 min | 68.9% | 74.0% |
| 30 min | 66.9% | 74.3% |

It called no direction in any of these, and its miss equals that of "no change": the ranges are useful, the direction is not there to be had.

## 19. The market at 2:10 PM; the Top 10's record and the AI's own

Nifty 25,305 (+0.10%), Bank Nifty 63,186 (+0.33%), VIX 13.10 (+3.5%); 46 up, 54 down. DRREDDY +1.9, ADANIPORTS +1.6; BOSCHLTD −4.8, TATACONSUM −2.1.
The ranges held more than the 70% they aim at since 1 PM (5 min 74%, 15 min 78%, 30 min 79%). Over the nine earlier sessions the same hours
(12:20 to 2:30) held 70.6 to 71.8%, so it is a calm afternoon, not a fault; nothing was changed.

- **Top 10 record:** last evening's list and the pre-open list of one day were counted as two sessions. They are one, and its edge is their average.
- **"Reasons that paid"**, given to the AI that reviews the list, were the eight most common reasons, paid or not. Now only those beyond luck
  (20 picks, 10 sessions, twice the error), and those that lost, by the same rule (`provenReasons`). The page adds a verdict to each reason.
- **"The AI has helped"** followed any gap above zero. It needs twice the gap's error (`se` in `tradecore.stats`). The pause when it has not helped
  stays quick, since that only stops spending.

## 20. The close: what the day did and what the desk would have said

Public 5-minute bars to 3:25 PM, 100 stocks. Nifty 25,349 (+0.27%), Bank Nifty 63,347 (+0.59%), India VIX 12.88 (+1.8%, from +4% at midday); 50 up, 50 down. The Nifty's
whole range was 0.83%. Healthcare +0.65, private banks +0.6, pharma +0.5; auto −0.5, metal −0.4. BAJAJHLDNG +3.3, CUMMINSIND +2.7, DRREDDY +2.0; BOSCHLTD −4.7, TATACONSUM −2.0.

| Forecast ranges, meant to hold 70% | to 11:30 | 11:30 to the close |
|---|---|---|
| 5 min | 72.5% | 74.0% |
| 10 min | 69.7% | 74.9% |
| 15 min | 68.9% | 76.4% |
| 30 min | 66.9% | 77.3% |

Right: the ranges in the morning. Too wide: the calm afternoon (nine earlier days held 71% at those hours, so nothing was changed). No direction was
called at any time, in 28,400 readings, and none was there to be had.

**The overnight pair**, had it been live at 9:20: HINDALCO bought 912.30, out 916.15 (+0.42%); LTM sold 4,106.30, out 4,105.80 (+0.01%); no stop touched (worst −0.66% and
−0.55%). +0.22% a side before costs, about +0.09% after. One day proves nothing; the trial starts tomorrow.

What the afternoon changed is in 42 (ex-dividend days) and 43 (open interest, lessons that wait for proof, the opening forecast's dividends).
These figures are from Yahoo and the cloud's own replay; what the server itself recorded was not read from here.

## 21. Looked at after the close and not built (28 December, evening)

**Joining a big first hour.** Stocks more than 2% up or down by 10:15 AM went on by 0.14% to 3:15 PM in 2024–25 and 0.18% in 2026, before costs of about 0.09% (hourly bars,
today's NIFTY 100). Split by side neither clears its costs with confidence: long +0.05% (t 0.6) and +0.12% (t 0.9), short +0.07% (t 0.8) and +0.23% (t 2.3). A 1% stop makes
all four worse. No set-up was added.

**More special days for the 99% range.** By weekday, after a big gap, heavy volume, a wide or a quiet day, a long break, at the year's high or low (274,000 stock-days since
2015, from the open): in 2026 it held 98.9 to 99.8% in each. Only the monthly expiry needed a correction (44).
