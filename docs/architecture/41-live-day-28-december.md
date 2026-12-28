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

## 3. The read-only report

A cloud session reaches this server over HTTPS only, never SSH. `stock-deploy --report-key` makes a key for `GET /api/ops/report`
(`server/ops-report.js`): health, forecast accuracy, evening jobs, error log, cleaned of names, sums and secrets. It opens nothing
else, only its SHA-256 is stored, and `--report-key-off` withdraws it at once.

The budget of server routes went from 548 to 549 for it.
