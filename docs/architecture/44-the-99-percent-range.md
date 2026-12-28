# 44. The 99% range (28 December 2026)

The owner's target: "improve accuracy by 99%". A stock's direction cannot be called 99 times in 100 by anyone; on this desk's own measurements the short forecasts are
near a coin toss. **How far** a price can go can be bounded at 99%. That is what this layer does (`market/wall.js`, on the call card, in the verdict, and
for TradeAI): from the price now, the low and the high the rest of the session stays inside on 99% of stock-days. For limiting a loss, never a direction.

## The rule

Scale = the larger of the last 20 and the last 5 sessions' average range × the whole market's wildness yesterday (its range against its usual, at
least 1) + half of this morning's gap. Width = scale × a number for the time of day, equal up and down, both sides counted together.

## What it held

| Test | Held |
|---|---|
| From the open, number fixed on 2007 to 2019, 410,000 stock-days (NIFTY 100, daily) | 2020 98.9, 2021 99.1, 2022 99.2, 2023 98.8, 2024 98.8, 2025 99.2, 2026 99.2% |
| From the last close, the night included, fixed the same way with a margin (2.59) | 99.0 to 99.3% in each of 2020 to 2026 |
| From now to the close, numbers from 2024 and 2025, on 2026 (hourly bars, seven times of day) | 99.0 to 99.5% by hour, 99.3% overall |
| The finished code on 5-minute bars, 28 October to 28 December 2026 | 99.4%; by hour 99.0 to 99.7% |

The afternoon numbers (from 1:15 PM) were raised one step after 2026 showed 98.7 to 98.9% there, so for those hours 2026 is no longer unseen; the 5-minute row is a different
clock but overlaps the same months. The usual average range alone, without the market and the gap, held 98.4% in 2008 and 98.6% in 2020.

Typical width at the middle stock: ±6.2% at the open, ±4.3% at 11:15, ±3.5% at 1:15 PM, ±1.5% at 3:15 PM.

## Its limit, said on the page

Stocks break out together. On the worst day of 2026 only 72% stayed inside, on the worst of twenty years 36%. The 99% is over all days, not on a day of panic. So a stop
still belongs in every trade.

## Kept honest by itself

The nightly bench scores it on the server's own bars (`bench.wall`). If the last 60 sessions held less than 99%, every width is stretched until they
would have (at most 1.6 times). It is never narrowed.

## The chance of a touch, corrected

The exit levels showed "the odds of a touch before the square-off" from a textbook formula (a coin-toss walk with today's one-minute pace). Against real prices, 41
sessions of 100 stocks, levels 0.2 to 2% away, it said far too much:

| Asked at | formula said | was | now says |
|---|---|---|---|
| 9:45 AM | 70% | 47% | 52% |
| 11:15 AM | 53% | 39% | 42% |
| 1:15 PM | 38% | 27% | 32% |
| 2:45 PM | 19% | 14% | 18% |

Prices turn back more than a coin toss, and the morning's pace does not last. On real 1-minute bars, as the live desk uses, the formula was as wrong (71 for 44%).
Now the chance is read from what happened: hourly bars of 2024 and 2025 give how far one side still goes at each hour, in the stock's own scale (`PACE`), and how often it
goes a given distance (`TOUCH`). On 2026, kept aside, it is within a point at every hour to 2:15 PM (from 3:15 PM it reads up to 14 points high for near levels).
Single months swing by up to 5 points, once 8, with calm and storm; November and December 2026 were calm, which is the gap left in the table. The mean squared error fell from 0.169 to 0.147.

**What changes for the user:** a target must have a true 8% chance (it used to be about 4%), and "within reach" a true 25% (it used to be about 14%), so far targets are now
called what they are. The call card's supports and resistances show the chance too. The formula stays only for stocks with fewer than 20 earlier sessions.

## The monthly expiry (added the same day, `market/expiryday.js`)

Hourly bars, 100 stocks, February 2024 to December 2026: 34 monthly expiries against all other days.

| From | Usual reach, 2024–25 | t | 99% range held on 2026's expiries, before | after |
|---|---|---|---|---|
| 9:15 AM | ×1.04 | 1.3 | 99.4 | 99.4 |
| 12:15 PM | ×1.16 | 3.7 | 98.6 | 99.4 |
| 2:15 PM | ×1.32 | 5.5 | 98.2 | 99.3 |
| 3:15 PM | ×1.35 | 5.7 | 97.0 | 99.0 |

The factors come from 23 expiries of 2024 and 2025; the 11 of 2026 were kept aside. They widen the 99% range, raise the chance of a touch, and are part of the nightly check.
The indices from 2:15 PM: NIFTY ×1.52 (t 3.4), BANK NIFTY ×1.27 (t 2.6); on weekly expiries ×1.10 (t 1.5) and ×0.95. The trade plan and the autopilot carry a warning on the monthly expiry (`noteAt`); it changes no size.
The overnight pair was checked on 184 monthly expiries since 2010: +0.56% before costs against +0.43% on other days (t 1.1), and slightly less since 2019. Not proven either way, so its rule is unchanged.
Measured on the morning too (no difference) and on 116 weekly expiries (range from 2:15 PM −0.5%, t −0.2: no difference, so nothing is changed). It says how far, not which way.
The date is the exchange's own from the contract list; the rule (last Tuesday, moved back over holidays) stands in for it and matched all 34 real expiries.
