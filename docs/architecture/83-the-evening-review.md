# 83. The evening review (2 January 2027)

The owner: "build some automation tool so that it will read all the data and it will keep improving, even if I give no instruction."

DrishtiAI already learns by itself every evening: the forecasters, the trail models, the set-up factory, the new information. What was missing
was somebody who reads all of their records together and says where to look first. That was done by hand, at the start of an improvement run.

## The circle
1. **The evening's learning** runs as before (the supervisor's duties).
2. **The review** (`server/improver.js`, duty "Evening review") then reads the whole report: every record, duty, health check and error
   (`ops-report.js`, the same parts). It runs when no other heavy evening work is left, from 6:30 PM, and at 10 PM with what there is.
3. **The improvement run** starts from its list: the report shows it as `improve`. The run tries one change at a time under the gates of
   `improvement/STANDING_ORDERS.md`.
4. **The next evenings say whether it helped:** each figure is kept session by session beside the version of the code that ran.

## One word for each record
`server/market/findings.js`, by the desk's own rule (`market/standing.js`: 20 sessions, t ≥ 3, after charges):

| Word | When |
|---|---|
| broken | a job that failed, a health check that does not pass, an error in the log, an answer over 6 seconds |
| falling | the last 20 sessions below the ones before by more than chance (`accuracy.js` drift) |
| losing | loses after charges with t ≤ −2; a forecast that misses by 2% more than "no change" does |
| paying | makes money after charges with t ≥ 3 |
| waiting | too few sessions; it says how many of how many |
| steady | measured, and none of these |

A set-up is a part of "all set-ups" (`of`), so that fifteen of them do not hide the rest.

## What it does not do
It changes no model, score, list, call or order, asks no AI and sends nothing out. A figure that looks good here is not a reason to trade: only
`standing.js` and `proof.js` say what is proven. Going back to an older model by itself is still open (backlog B1): no forecast has the 40
sessions that a fall is judged on.

Kept in `improve/ledger.json`: 120 sessions a figure, 200 changes. Shown on Record → Health and accuracy ("What needs work").

Tests: `server/test/evening-review.test.js`, `src/admin/stock/record/Accuracy.test.js`.
