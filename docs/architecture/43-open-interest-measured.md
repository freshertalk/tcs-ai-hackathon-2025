# 43. Open interest and volume, measured (28 December 2026)

The owner asked for the forecasts and levels of single stocks to be as accurate as the Kite data allows, with open interest and volume.

## What was found on 20 years of daily prices (Yahoo, NIFTY 100)

- **Volume does not say which way.** After a rise on twice the usual volume the next session, open to close, made +0.06% against the other stocks in
  2016 to 2023 and -0.13% in 2024 to 2026: the sign flips.
- **Volume says how far.** After twice the usual volume the next day's range is 1.3 times the usual, after a quiet day 0.9 times, in both periods.
  But the day's own range already says it: volume adds 0.2% to a forecast that knows the past ranges. Not added.
- **The whole market's volatility yesterday** adds 1.5 to 1.8% (t 3.2 to 3.7), in 2024, 2025 and 2026 each. India VIX adds nothing beyond it.
  Added to the day's high and low forecast as two more estimators (`harm`, `hargapm` in `market/rangefc.js`). On hourly bars, 211 sessions kept aside, they
  score 1.0% better than the average-range rule against 0.9% for the best one so far. An estimator is used only from 2%, so nothing changes until one earns it.

## Open interest

Kite has it; the cloud session that wrote this has no Kite. So the server measures it (`market/oistudy.js`, `oistudy.js`), once a week outside
market hours, about 400 read-only requests:

| Question | Data | Used by |
|---|---|---|
| A label today, what about tomorrow? | daily candles with OI, expired months joined (`continuous=1`), up to five years | the Ten at 8 AM: the sentence beside the label |
| A label at 11:15, what about the rest of the day? | 5-minute candles with OI of the live contract, one month at a time, kept and added to | Stocks of the Day: the points |

Always against the middle stock, counted by day, the days before and at a contract change left out, at least 60 days, three times the error, and the newest
third must agree. On made-up noise at most 2 of 80 labels were called; a planted 0.8% lean was found.

**Changed for the user:** Stocks of the Day gave a futures build-up up to 8 points on the books' word. A label that has been measured and meant
nothing is named with "not counted". Until 60 sessions are measured for the same-day question (it starts with about 15) the old points stay.

**Not known yet:** what Kite returns for the joined months' open interest. If it sends none, Site health says so under "Open interest study".

## The overnight pair, tried again

Ten filters (volume, liquidity, gap size, volatility, a second habit) and 32 ways out and sizes were tried on 2024 to 2025. None was clearly
better than the plain rule; a wider or no stop earns 0.03 to 0.06% more with worst days of -2.5% to -6.7%. The rule stays as it is. Heavy volume
the day before was the only warning (+0.05%, t 0.6, against +0.20%), but leaving those days out did not raise the average.

## Lessons that waited for no proof

- **Exit rules against your own exits** (`analysis/lab.js`): a rule that could replay only some of the trades was set against your result on all of
  them, so trades it never touched counted as its gain. Now the same trades. "More than luck" needs 20 trades, 10 days and t 2.5, days counted whole.
- **Weakest hour**: from 3 trades to 10 trades on 5 days with t -2.
- **Higher grades pay more** (`market/tradecore.js`): any gap between ten calls each was enough. Now more than twice the joint error.
- **A stock's own breakouts** (`market/direction.js`): moved its direction score from 5 breakouts. Now only when further from 50% than luck takes them.

## The opening forecast on an ex-dividend morning

It knew nothing of dividends, so on an ex-date it was wrong by about the payout. 657 ex-dates of the NIFTY 100 since 2022 (Yahoo; the gap against the
middle stock's): the open falls by 0.84 of the dividend. The miss with 0.85 of it taken off, against without:

| | ex-dates | without | with |
|---|---|---|---|
| to 2024 | 370 | 1.05% | 0.47% |
| 2025 | 144 | 0.84% | 0.40% |
| 2026 | 143 | 0.76% | 0.46% |

The rupees are read from NSE's corporate action feed (`filings.dividendOn`); a notice without an amount, a split or a bonus changes nothing. The learning puts
the drop back on both sides, so it is never learned as the stock's habit. On all other mornings the forecast is what it was.

**A stock's habits in words** (`market/profile.js`; shown on the page and read by the AI): "after a big up day it was up 67% of the time" was said from six
cases, a breakout's record from five. Each now adds "no more than chance" when the share is within twice its error of a coin toss, and "moves tend to
continue / reverse" needs a correlation beyond twice its own error (about 0.13 over a year, before 0.08).
