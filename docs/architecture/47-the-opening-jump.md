# 47. The opening jump: selling what opened too high (29 December 2026)

DrishtiAI is for one thing: intraday trades in NSE shares that make money after costs. Every set-up replayed so far loses about its costs (46). This looked for trades with more behind them.

All figures: public bars (Yahoo), today's NIFTY 500 members, so firms that later grew are over-represented. That flatters buying and works against selling short.

## 1. What was tried

| Idea | 2024 and 2025 | 2026, kept aside | |
|---|---|---|---|
| NIFTY 100: join a big first-hour move, 64 forms (day's move or move from the open, against the market or not, 4 sizes, 4 volumes) | none beyond luck after 0.12% costs | not looked at | nothing |
| NIFTY 100: 13 readings weighed together, best 3 bought, worst 3 sold, 10:15 to the close | −0.08% | −0.02% | nothing |
| The next 400 stocks: the same 64 forms | −0.15 to −0.30%, every one | −0.13 to −0.27%, every one | **chasing loses** |
| The next 400: buy what opened too low | +0.33% against the others | +0.20% | gone by 9:20 in the last 50 sessions |
| The next 400: **sell what opened too high** | see below | | **on trial** |
| Both groups: the day's move, or the last hour's, at 11:15, 12:15, 1:15 and 2:15; follow or fade it for an hour or to 3:15 | at most 0.04% a side | no form as large in both periods | nothing: under half the costs |

After 11:15 AM what a share has done says nothing usable about what it does next.

## 2. The opening jump

NIFTY 500 outside the NIFTY 100. Opened at least 1.5% above the middle stock; the largest against its own usual day range first; ten at most.

| Sold at the opening price, bought back at 10:15, before costs | A day | t |
|---|---|---|
| 2024 and 2025 (465 days) | +0.40% | 6.4 |
| 2026, kept aside (236 days) | +0.26% | 3.1 |

It has shrunk each year. The opening price itself can seldom be had, so on 5-minute bars, sold at 9:20 with a 2.5% stop and the desk's own charges and slippage (0.18%):

- 40 days to 29 December: **+0.19% a trade after costs (t 1.8)**, 53% of days won, worst day −1.3%; with double slippage +0.09%. On 29 December it lost 0.35%.
- With 0.15% costs, 50 days: 9:20 +0.31% a day; 9:25 +0.11% and per trade almost nothing. **Five minutes late, it is gone.**
- In stocks trading ₹50 crore a day or more: nothing.

The rule (1.5%, ten, 10:15) was chosen with 2026 and these 5-minute bars already seen for neighbouring forms, so the figures are somewhat kind. That is why it is on paper.

## 3. In the desk (`server/market/openjump.js`, `server/setupfactory.js`)

It looks for more by itself, on both sides:

- **The search.** 36 forms: sell what opened high or buy what opened low; by the gap alone, or the gap with the first five minutes; 1, 1.5 or 2.5% from the middle stock; out at 10:15, 1:15 or
  3:10. On the server's own stored year of 5-minute bars, at 9:20 prices, first on the evening after the deploy and again after every 20 new sessions.
- **To go on trial** a form must pay after costs on the older 60% of the days beyond luck (t 2.5) and again on the newer 40% (t 1.5), and with double slippage, over 100 days or more. The form of
  section 2 goes on trial in any case. Three at most at once; another size of a form on trial is the same bet and is left out; one that was dropped never comes back.
- **On trial** only the days after it was chosen count. Judged at fixed days (39, 4d): proven, dropped, or retired when its newest 40 days lose. Nothing is announced before it is proven.
- **In the morning** the list is ready from 9:16 (forms that go by the gap alone), all of them priced at 9:20: two readings of the quotes. A share at its limit is left out.
- Seen on the Watchlist under "Set-ups that prove themselves". It never sends an order.

Checked: on made-up markets with no habit the search passed nothing; with a planted one it chose the right side. On the public bars (40 days, too few to pass) the 12 best forms were all on the
selling side, and the worst three all bought what had fallen. The evening's work for 396 stocks and a year took about 10 seconds.

**Looked at and not built:** a warning on *buying* such a stock. Bought at 9:20 it lost 0.28 to 0.44% by 10:15; bought at 9:30 or later nothing beyond luck, and the live call waits for the
9:15 to 9:30 range anyway.

## 4. Limits

- Zerodha does not allow intraday shorts in every share; the desk cannot see which. Some of the list may be refused.
- A short in a share that then locks at its upper limit cannot be bought back that day, and ends in the exchange's auction. The stop does not help there, and the replay does not show its full cost.
- 40 to 50 sessions at real entry prices are few. The server's own year will say more.

## 5. Other ways out of the present set-ups (tried the same afternoon, nothing built)

The fourteen set-ups' own entries before 2:45 PM (NIFTY 100, 40 sessions), with 8 ways out: the stop as it is, two or three times as wide, or none; the target as it is, three times as far, or
held to 3:15 PM. 112 combinations of set-up and exit. All trades together lose 0.07 to 0.13% each whatever the exit. Of the 20 combinations above zero in the first 24 sessions **none**
stayed above it in the 16 after. The exit is not what is missing.
