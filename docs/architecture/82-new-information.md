# 82. Information the price bars do not hold

2 January 2027. The owner: "start trying signals built on new information."

## Why
The record of the second improvement run was plain: before any charge, the set-ups made −0.031R a trade and Stocks of the Day −0.013R. What is
read from price bars alone carries nothing that can be traded. A better stop or a better filter cannot repair that. Other facts can be tried.

## What is read
NSE publishes two files every evening, free and without a login. Both are kept for every session the desk has 5-minute bars of.

| File | What is taken from it |
|---|---|
| `sec_bhavdata_full` | each stock's delivered share, volume, turnover, number of trades |
| F&O bhavcopy (two layouts, before and since 8 July 2024) | open interest of all months, the near future's close, what was traded in futures, calls and puts, calls and puts held, the price of the call and the put at the money |

Fourteen figures come out of them: the futures build-up (a day, five days, times the day's move), the future's premium, futures and option activity,
puts to calls and its change, calls traded against puts, the move the options expect, how much dearer the call is than the put, delivery (and times
the move) and the average size of a trade. Most are set against the stock's own last 20 sessions. All months' open interest is added up, so the
roll to the next month is no build-up.

**Every figure is of the session before the one that is traded.** A test spoils the day itself and all that follows and asks for the same figures.

## How it is judged (`server/market/newinfo.js`)
1. **Each figure by itself.** The three highest against the three lowest of the NIFTY 100 as it was then, in at 9:20 or 10:15 AM, out at the
   square-off, stop, charges and slippage paid. The older half of the sessions says which way the figure points; only the newer half is counted.
   28 are tried, so the best of them must beat what the luckiest of 28 worthless ones shows (each day's results turned round by a coin, 400
   times), and three of its own errors, and pay in its newest third and with more slippage.
2. **All together, in the learned ranking** (54). The same trees, the same walk forward, on the same sessions, once without the new figures and
   once with them. The difference, day by day, is what they add. One more form trades only on days the ranking expects more than the costs.
3. **On paper.** What paid in the past goes on trial the evening it was measured, and is judged on sessions after it by `market/proof.js`, like
   every other candidate. Nothing else on the desk reads any of this until a form is proven.

## How it runs
`server/newinfo.js` is the clock and the record; `server/newinfo-job.js` does the work in a process of its own. The duty "New information: the
exchange's evening files" reads 300 sessions a run, newest first, one file at a time and 1.5 seconds apart, outside the owner's hours. A file the
exchange does not have is asked for twice. "Is it worth anything?" measures once 95% of the files are read, and again after every five new
sessions. Kept: about 15 KB a session on the cold shelf `new_info` (not in the backups: it can be read again); `market/new-info.json`.

It is shown under Research → Set-ups ("New information") and in the live report (`advice.newInfo`).

## What cannot be measured yet
- **News and filings.** Nobody publishes their past either, so the desk makes its own record (`server/newsbook.js`, arithmetic in
  `server/market/newsbook.js`): one row a story about a stock, counted from the first 5-minute bar after the desk knew it, NIFTY 50's part taken off
  and set against the stock's usual move at that time of day. Kept for two years; nothing is said before 30 stories over 10 sessions. The
  live report shows it as `advice.news`.
- **Results and other filings before that.** The exchange's feeds carry only the newest; older ones are behind pages that refuse programs, and those are not
  worked around. The results book (61) collects from 27 December 2026.
- **The order book and the pre-open auction.** Nobody publishes their past. The recorder keeps them since December 2026 (61).

Tests: `server/test/newinfo.test.js`, `server/test/newsbook.test.js`, `src/admin/sniper/sniper.test.js`.
