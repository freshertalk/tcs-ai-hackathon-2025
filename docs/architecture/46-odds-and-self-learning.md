# 46. Honest odds, and a desk that learns every night (29 December 2026)

The owner asked for the practice of the best NSE day traders, forecasts and levels as realistic as possible, and a desk that improves by itself every day, with the
paid AI on need. Most of what a day trader does was already here (docs 37 to 45). Three things were missing: how often a target is really reached, proof
that the grade's checks deserve their weight, and a way for new ideas to prove themselves.

All figures: public bars (Yahoo), today's NIFTY 100, so the past looks a little better than it was. 5-minute bars: 28 September to 24 December 2026.

## 1. The odds on every plan (`market/race.js`)

Which comes first, the target or the stop? Both distances are measured in the stock's own usual reach for that time of day. Every stock, long and short from the same
moment, so the market's direction cancels out: it is what a trade gets with **no edge**.

- **Steady:** the table of the first 36 sessions met the 24 after them within 1 to 2 points in every cell, and hardly changed with the time of day.
- **Against 18,900 real set-up trades:**

| It said | It happened |
|---|---|
| 12% | 16% |
| 17% | 16% |
| 22% | 27% |
| 27% | 31% |
| 32% | 33% |
| 38% | 40% |
| 41% | 41% |
| 48% | 40% (very close stops: corrected the same afternoon, below) |

- **Shown:** on the Trade Plan and on Stocks of the Day, with what the set-up itself did in the replayed year. A target that comes first less than 10 times in
  100 earns the grade no credit for its reward. It is not refused: a wide stop held to the square-off costs less for what it risks.
- **What it means:** without an edge no choice of stop and target earns anything; the trade loses its costs.

## 2. Today's own pace (`market/wall.js`)

A stock livelier than usual by now stays livelier. Power 0.35, near the best of 2024 and 2025 (hourly bars), read on 2026, kept aside:

| Chance of a touch, 2026 | Said before | Says now | Happened |
|---|---|---|---|
| Quiet mornings | 21% | about 17% | 15% |
| Lively mornings | 17% | about 22% | 19% |

The average error fell 1%. It is used by the exit levels, the supports and resistances and the odds. The chances still read 2 to 3 points high in calm months.

**The 99% range was not 99% on lively days.** Where the stock had already moved twice its usual, it held 97.2% (2024 and 2025) and 97.4% (2026). Widened by today's pace, only
ever wider, it holds 99.1% and 98.9% there; the average width grows 6%.

**Tried and not built:** correcting the odds by the last 5 to 60 sessions' calm or storm. Worse on 2026 in every form.

## 3. What the grade's checks are worth (`market/gradelearn.js`)

27,914 set-up trades, 40 sessions, result after charges and slippage:

| Check | Difference a trade | t | |
|---|---|---|---|
| Volume above the usual | +0.029% | 3.5 | helps |
| Market on the trade's side | +0.004% | 0.3 | no difference shown |
| Outside the midday hours | +0.007% | 0.5 | no difference shown |
| With the daily trend | −0.001% | −0.1 | no difference shown |
| Room left in the day's range | −0.012% | −2.0 | the wrong way, if anywhere |

All these trades together still lose 0.116% each: costs are about 0.12% and nothing here covers them. No check makes a losing set-up a winning one.

"The market" is the average of the stocks since the open here; the live card uses the desk's own market score.

## 4. The night's learning (`server/gradelab.js`, inside the nightly bench)

1. **The odds table** is measured again on the server's own bars (newest 250 sessions, from 40).
2. **Weights.** Each check's weight is worked out again. The learned ones are tried on sessions they had not seen, ten at a time, against the hand-set ones, and grade trades only after
   40 such sessions with a lead of twice its error. When the lead is gone the hand-set ones return. Here they were ahead (0.016% against 0.008%) but not beyond luck (t 1.1): **not in use**.
3. **Ideas.** Up to four from the desk and three from the AI, each one rule on one of eight readings. Judged only on sessions **after** it was written down: 20 sessions, 200 trades and three
   times the error to be proven, dropped after 60 sessions or when it goes the other way. A proven one is one more check (5 points), and is dropped when its newest 40 sessions turn.
4. **The paid AI** is asked only when one of its places is free, not within seven days of the last question, and only when something new was measured. It goes through the need
   gate: the same off switch, limits, breaker and meter (kind "research"). It sees averages only, nothing of the account. Its answer must fit a fixed form and starts at zero.

On made-up trades with no edge the learned weights took over in at most 3 of 25 markets and at most 2 of 60 ideas were called proven; a planted edge was found.

What it can never do: place an order, raise a grade to A (kept for proven set-ups), or loosen a limit.

**Where to see it:** the home page's bench panel, "What the desk has learned by itself"; changes of the last night are in the 8:50 AM message. The first night after the deploy fills it.

## 5. Limits

- 40 sessions are few. The server's own year decides; its figures may differ from these.
- The odds are for a trade without an edge at the price now. They do not say which way a stock goes, and nothing here can.
- History holds no order book or news, so those checks keep their hand-set weights.

## 6. Corrected the same afternoon (29 December, 2 PM)

- **Very close stops** (nearer than the table's smallest step) were read at the table's edge: 697 trades were told 47 in 100 and 37 happened. They are now worked out from
  the two distances (32 said, 37 happened); the group told 48 is gone, and 40 said is 40 happened. Between half a step and one step it now errs low (37 said, 40 happened) instead of high (43).
- **Trade-to-trade shares** (-BE, -BZ, -ST, -SZ) are refused by the trade core: they cannot be sold the same day.
- **Order size against volume:** at most a tenth of the average five minutes traded today. A rule of practice, not something measured here.
- **Deploys:** a restart waited 3 seconds for the live streams, which never end by themselves. They now end at once; requests in flight still finish.
- **What it takes to pay:** the plan also says how often the target must come first for the trade to cover its costs. Trades that end at neither are counted as ending about where they began.
