# 42. The overnight pair (28 December 2026)

The owner asked for a new intraday strategy, compared with the existing ones. Report 39 had already tried 22,680 combinations of breakouts, gaps,
levels and trends, and none beat costs. All of them read one stock at a time. This one compares stocks with each other.

## The idea and the rule

Some stocks keep rising between the close and the next open and give it back by day; others do the opposite (Lou, Polk & Skouras 2019, "A Tug of
War", from memory; not re-read here). One bought and one sold short takes the market's own direction out.

1. Each stock's overnight moves of the last 60 sessions, added up, against the other stocks' (NIFTY 100).
2. Of those that did it again this morning (a gap on the habit's side, 0.3% or more beyond the middle stock's): buy the weakest, sell short the strongest.
3. In at 9:20 AM, stop 1.5% on each, out at the square-off. Both or neither. Two of the day's three trades.

## How it was tested

Eight signals with one, three or ten stocks a side were tried on 2008 to 2025, then this rule against three close relatives over four entry and exit
times on 2024 to 2025. So the design figures flatter it. 2026 was kept closed until the rule was fixed, and then opened once. Prices are Yahoo's.
All figures are % per side.

| Before costs | Period | Per side | t |
|---|---|---|---|
| 9:15 open to 3:15, design | 2024 to 2025 | +0.27% against the average stock | 3.8 |
| **9:15 open to 3:15, kept aside** | Jan to Sep 2026 | **+0.26%** | 2.8 |
| 10:15 to 3:15, kept aside | Jan to Sep 2026 | +0.17% | 2.7 |
| 9:20 to 3:15, kept aside | Oct to Dec 2026 | +0.15% | 1.4 |
| With the 1.5% stop, from the open | 2026 | +0.23%, 56% of days won, worst day -1.6% | 3.4 |

**After costs the shipped code makes +0.05% a side** on the 59 newest sessions with real 9:20 prices (+0.17% before; t 0.5, 58% of days won).
Charges are 0.083% at ₹1 lakh a side, 0.059% at ₹2 lakh, 0.106% at ₹50,000 or less, and slippage is counted at 0.04%.

## Against the existing strategies

| | Before costs | After costs |
|---|---|---|
| The sniper's set-ups (report 39, 4a) | -0.11R to -0.17R | -0.53R to -0.56R |
| Best of the 22,680 combinations | no better than luck | none passed |
| The overnight pair, newest 59 sessions | +0.12R | +0.03R, not yet beyond luck |

The same 59 sessions (28 September to 24 December), the same prices, charges at ₹1 lakh and slippage for all, % of the order:

| | Trades | Before costs | After costs |
|---|---|---|---|
| **The overnight pair** | 118 | **+0.173%** | **+0.051%** |
| Gap fade, long (the best existing one) | 108 | +0.116% | -0.007% |
| Narrow pivot range break, short | 269 | +0.078% | -0.045% |
| Opening range break, long | 1,979 | +0.017% | -0.106% |
| VWAP pullback, long | 2,656 | -0.005% | -0.128% |
| Every existing set-up together | 40,085 | +0.011% | -0.112% |

None of the 27 existing set-ups and sides was above zero after costs. On 28 December to 2:38 PM their 644 signals made -0.03% before costs;
the pair would have been HINDALCO bought and LTM sold short, both about flat at 2:10 PM.

## Judgement

The first idea on this desk whose edge before costs held on sessions kept aside. The profit after costs is **not proven**, so it is on trial on
paper (`proof.js`, as one that had not passed): judged after 40, 80 and 160 days with a pair, dropped if it loses. With an edge this thin it
may well end as "no more than luck". It never sends an order.

## Weak points

- Most of the gain comes before 12:15, and the part between 9:15 and 9:20 cannot be had.
- The list is today's NIFTY 100, so stocks that fell out are missing. The early years look much better than the recent ones; do not read them as a promise.
- A dividend's ex-date looks like a fall overnight.
- Taking three stocks a side instead of one was weaker on the 2026 sessions (+0.07%, t 1.2), so part of the result may be good fortune.

## Where

`server/market/nightpair.js` (the rule), `server/factory-job.js` (the evening's replay on the server's own Zerodha bars), `server/setupfactory.js`
(trial and the 9:20 pick, record `market/night-pair.json`), `src/admin/sniper/Setups.jsx`. Tests: `server/test/nightpair.test.js`.
The first evening gives the replay on the server's own history, the first live pick is the next trading day at 9:20 AM.

## Version 2, the same day: ex-dividend days left out

A stock on its ex-date opens lower by the dividend (1.08% at the median): no overnight fall, but the rule read it as one and bought it.
Five years of daily bars with dividends (Yahoo, NIFTY 100, open to close, before costs): 12 of 1,074 buys were on the stock's own ex-date and lost 0.85% on
average (t -4.7), against +0.16% for the others. Without them 17 days change, by +0.83% a side (t 3.3), and the whole goes from +0.334% to +0.348%.
Rare, so the total hardly moves, but the reason is mechanical and the days were bad ones. The ex-dates come from NSE's own feed (`filings.exOn`) and
are kept in the pair's record, so the evening replays what the morning knew. Changed before the first day of the trial was recorded.
Taking the dividends out of the 60-day habit as well was measured (+0.354%, and lower in 2026): not done.

**Two or three pairs a day** instead of one (the same five years, a side, before costs): smoother, but each further pair earns less and pays the same costs (about 0.12%).
2025: 0.40, 0.34, 0.32%; 2026: 0.30, 0.20, 0.18%; worst day in 2026 −4.7, −3.3, −2.6% without stops. One pair stays.
These five years are of today's NIFTY 100 members, which flatters every such figure somewhat.

## A second form, 31 December 2026: only on wide mornings

"Wide" = the opening gaps of the NIFTY 100 lie at least 1.25 times as far apart as on the middle one of the 60 mornings before (`spreadOf`,
`wideOf`; a gap 8% or more from the middle one is news and left out). About one morning in four. The pair is the same one.

From the opening price to the close, before costs, on daily bars (today's NIFTY 100):

| Years | Wide mornings | t | Days | Ordinary or narrow | Days |
|---|---|---|---|---|---|
| 2016 to 2021 | +0.59% | 4.4 | 194 | +0.29% | 723 |
| 2022 to 2025 | +0.29% | 2.0 | 160 | +0.27% | 522 |
| 2026 | +0.40% | 2.0 | 51 | +0.21% | 119 |

At 9:20 prices there are only 60 sessions to look at: +0.20% on the 14 wide ones, +0.20% on all. **No difference there.** It was the best of
five conditions looked at, so some of it is choice. That is why it is a form of its own with the harder proof (`k: 2` in `proof.js`): paper from
its first evening, first judged after 40 wide mornings, which is most of a year. The first form's record is untouched.
