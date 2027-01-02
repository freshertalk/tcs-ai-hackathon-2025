# Backlog

Ranked: what loses or misleads most comes first. Each line says what is wrong, by how much, and the change to try. An item is parked after two
failed attempts. An accuracy change is kept only when it is better after charges on sessions it has not seen (20 sessions or more, t ≥ 3)
and no other measure gets worse. Order-path items go behind a flag and run in shadow for five sessions first.

## A. Accuracy: the worst first

| # | What is wrong, measured | The change to try |
|---|---|---|
| A1 | Set-ups all together lose 0.119R a trade (71,282 trades, t −13.7), hardly better than a coin (−0.122R) | Nothing may be acted on from them (already so). Try an entry only where the stop is at least 8× the round-trip cost, replayed by `server/bench.js` on the later sessions |
| A2 | `value-revert` −0.532R, `vwap-reclaim` −0.144R, `shock-fade` −0.135R (t −20), `slot-repeat` −0.123R (t −28) | Keep them in the replay, mark them "no trade" wherever they are listed while their record is clearly negative (t ≤ −3) |
| A3 | Opening forecast misses by 0.54% where "no gap change" misses by 0.48% (162 calls, 21 days); its direction is right 64% of the time | A learned share (0.54 of the forecast gap) is applied since the turn of the year. Judge it by the calls made since (`sinceShare`) after 20 sessions; if it is still behind, show the direction and the range without a price |
| A4 | Stocks of the Day, live: longs −0.17R (246), shorts +0.255R (114, t 2.3) | Score longs and shorts by separate weights, walk-forward; not a rule yet, 114 shorts are too few |
| A5 | Desk 5-minute forecast equals "no change" (0.099% both); direction 48 to 50% at 5 and 15 minutes | Show only the range at 5 minutes until a lean is proven (the "clear" tier was right 35% of the time and is held back) |
| A6 | `gap-go` +0.241R over 111 trades (t 1.67), latest part −0.08R | Leave it on trial; look again after 40 more trades |
| A7 | The 2 January fixes changed inputs of the live call (30-minute move, early volume, circuit) and of Stocks of the Day (market measure) | Compare 20 sessions before and after on the Health and accuracy page |

## B. Self-improvement still missing

| # | Gap | The change |
|---|---|---|
| B1 | The last five versions of each model are kept, but going back to one is by hand | After a promotion, if the forecast's `drift.down` holds on two evenings, put the earlier version back and say so |
| B2 | Since 2 January the server writes down which version of the code ran from when (`champions/code.json`), so each call's moment names its rules; the scorecard does not split by it yet | Split the Health and accuracy page by version once a version has 20 sessions |
| B3 | Scanner days and forecasts are deleted after 45 days | Keep a daily summary by set-up for good |
| B4 | A promoted trailing-stop model needs 40 trades but no number of sessions and no significance, and has no way back | Ask for 20 sessions and t ≥ 2, and undo by the same rule. Order path: flag and shadow |
| B5 | A drop is told, but no set-up is switched to "no trade" by it | With A2 |
| B6 | The exchange's own time on a tick is not compared, so a late or repeated tick counts as new | `server/market/ticker.js`: drop a tick older than the one held |
| B7 | No untouched holdout for the forecasters; no automatic look-ahead test over all engines | Keep the newest 20 sessions out of every retrain; a test that changes future bars and expects the same calls |
| B8 | Level, exit and news advice get no outcome | Label them in the evening as calls are |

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
| E1 | Slow answers: `ai/forecast` 3.6 s, `watchboard` 3.7 s, `morning/<stock>` 3.0 s, scorecard 4.3 s | Profile with `server/perf`, one at a time |
| E2 | Memory 0.9 GB half a minute after start, 1.39 GB after the evening's learning | Scheduled for Monday 4 January 2027 |
| E3 | Logs are never trimmed (`server/docs.js`) | Move lines older than a year to the backup, never the order audit |
| E4 | "Bar still forming" is said until 4:00 PM, trading ends at 3:30 | `isMarketHours` in `server/market/service.js` also rules caches: a separate test for the bar |
| E5 | An evening (Muhurat) session is read as closed | `sessionAt` should ask the calendar for the day's hours. Next needed in autumn 2027 |
| E6 | The warning "too late for a new trade" goes away at 3:25 PM, five minutes before the close (`src/admin/stock/analyzer/intradayChecks.js`) | Kept: a test expects it, since new intraday entries are refused by then. Say "closing" in its place |
