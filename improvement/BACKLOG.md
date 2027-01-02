# Backlog

Start from the evening review: `improve` in the live report (`list`, and `changes` since the last run). This page holds what was tried and why.

Ranked: what loses or misleads most comes first. Each line says what is wrong, by how much, and the change to try. An item is parked after two
failed attempts. An accuracy change is kept only when it is better after charges on sessions it has not seen (20 sessions or more, t ≥ 3)
and no other measure gets worse. Order-path items go behind a flag and run in shadow for five sessions first.

## A. Accuracy: the worst first

| # | What is wrong, measured | The change to try |
|---|---|---|
| A1 | Set-ups all together lose 0.119R a trade (71,282 trades, t −13.7). Before the charges, slippage taken off, they make −0.031R: the signal is worth nothing and the charges (0.088R) make the loss. Stocks of the Day: −0.013R before, −0.098R after | Tried: a stop further from the entry. No better: −0.112R at 5 to 10 times the charges, −0.121R at 10 to 20, −0.104R over 20. Dropped. No filter by time, market, sector or liquidity is above zero either. Since the third run the exchange's delivery, futures and options files of every stored session are read and fourteen figures of the evening before were measured on them (docs/architecture/82): none paid after costs, delivery came nearest (+0.087% before, −0.036% after); three forms of the learned ranking with them are on paper, judged after 40 new sessions; results and filings and the order book have no readable past and go on being recorded |
| A2 | `value-revert` −0.532R, `vwap-reclaim` −0.144R, `shock-fade` −0.135R (t −20), `slot-repeat` −0.123R (t −28) | The scanner says "no trade" for a set-up whose record is losing. Next: the same words in the replay table of the Record page |
| A3 | Opening forecast misses by 0.54% where "no gap change" misses by 0.48% (162 calls, 21 days); its direction is right 64% of the time | A learned share (0.54 of the forecast gap) is applied since the turn of the year. Judge it by the calls made since (`sinceShare`) after 20 sessions; if it is still behind, show the direction and the range without a price |
| A4 | Stocks of the Day, live: longs −0.17R (246), shorts +0.255R (114, t 2.3) | Score longs and shorts by separate weights, walk-forward; not a rule yet, 114 shorts are too few |
| A5 | Desk 5-minute forecast equals "no change" (0.099% both); direction 48 to 50% at 5 and 15 minutes | Show only the range at 5 minutes until a lean is proven (the "clear" tier was right 35% of the time and is held back) |
| A6 | `gap-go` +0.241R over 111 trades (t 1.67), latest part −0.08R | Leave it on trial; look again after 40 more trades |
| A7 | The 2 January fixes changed inputs of the live call (30-minute move, early volume, circuit) and of Stocks of the Day (market measure) | Compare 20 sessions before and after on the Health and accuracy page |
| A8 | Levels hold no better than any price: 49.3% of 374,926 tests against 49.4% for the mirror price; of 55 kinds 1 is better and 2 worse than chance, as many as luck gives | Each level already shows its record beside chance. The words "strong level" are gone since the third run. Never count a level as a reason to enter |
| A9 | Stocks of the Day fell: −0.255R a call over the last 20 sessions against −0.098R over all 254 (t −2.34) | The list says "No trade" since the second run, by itself and only while it lasts. The fall is in the signal (−0.165R before charges over the last 20 sessions, −0.013R over all), not in the costs. Look at the days it lost on after 20 more sessions |

## B. Self-improvement still missing

| # | Gap | The change |
|---|---|---|
| B1 | Going back to an earlier model is by hand. Drift needs 40 sessions: since the third run each forecast's sums of a day are kept for good, and one version of each model a month beside the last five, so both will be there | When a forecast has 40 sessions: if `drift.down` holds on two evenings, put the version from before the fall back and say so |
| B2 | Since 2 January the server writes down which version of the code ran from when (`champions/code.json`), so each call's moment names its rules; the scorecard does not split by it yet | Split the Health and accuracy page by version once a version has 20 sessions |
| B3 | Done in the third run for the whole forecast (`market/forecast-days.json`, 500 sessions); by kind of stock it is still only the calls of the last 10 to 45 days | Sums by sector and by how much a stock trades, once the whole has 40 sessions |
| B4 | A trail model takes over by itself on 40 trades since the third run only when they lie on 20 days and its lead has t ≥ 2; the one it replaced can come back by the same rule | Nothing open; look at it when 40 trades are on record |
| B7 | No untouched holdout for the forecasters (the look-ahead test over all engines of the bench is there: `server/test/lookahead.test.js`) | Keep the newest 20 sessions out of every retrain |
| B8 | News has an outcome since 2 January (`server/newsbook.js`): what came after each kind of news. Level and exit advice still get none | Label levels and exits in the evening as calls are; once a kind of news has 30 stories over 10 sessions, read `advice.news` |

## C. TradeAI and news

| # | What | The change |
|---|---|---|
| C1 | 14 of 586 holdout messages lead to a card with a wrong detail (2.4%; the goal is none) | General rules only: ask back when two readings of a number or a name are both possible. The holdout is never opened |
| C3 | Reddit sources answer 404 or 429, YouTube 503 on and off | The owner's own older sources: they rest by themselves; offer to remove them on the page |

## D. Execution and risk (flag and shadow)

| # | What | The change |
|---|---|---|
| D1 | "Exit all" leaves a position open when a far target holds its quantity (now said plainly) | Withdraw the target first, as a single exit does |
| D2 | The trading lease can be taken by two servers in the same instant | An atomic take in the database. One server runs today |
| D3 | The chat's kill switch closes NSE only (now said on the card) | Include BSE intraday, as the end-of-day exit does |
| D4 | Points 26 of the owner's list: a stop on BSE inside the circuit band, intraday to delivery in part, trailing stops for delivery and members' accounts | Scheduled for Monday 4 January 2027, flag and shadow |

## E. Engineering

| # | What | The change |
|---|---|---|
| E1 | Slow answers on a first opening: `ai/forecast` 3.6 s, `watchboard` 3.7 s, `morning/<stock>` 3.0 s, scorecard 4.3 s | Looked at in the second run: the scorecard reads 15 stocks one after the other at Zerodha's 3 a second, so it can not be quicker on a first opening; the others were seen once each that morning. Look at `kite.wait_ms` in a live session before changing anything |
| E2 | Memory 0.9 GB half a minute after start, 1.39 GB after the evening's learning | Scheduled for Monday 4 January 2027 |
| E3 | Logs are never trimmed (`server/docs.js`) | Move lines older than a year to the backup, never the order audit |
| E5 | An evening (Muhurat) session is read as closed | `sessionAt` should ask the calendar for the day's hours. Next needed in autumn 2027 |
| E6 | The warning "too late for a new trade" goes away at 3:25 PM, five minutes before the close (`src/admin/stock/analyzer/intradayChecks.js`) | Kept: a test expects it, since new intraday entries are refused by then. Say "closing" in its place |
