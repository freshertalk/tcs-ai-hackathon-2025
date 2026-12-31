# 58. What an evening learns from, and four hunts for bugs

31 December 2026. Four searches through the code, each finding shown by a small program before it was changed. The tests named here hold them.

## The evening learned a session late (`server/test/session-behind.test.js`)
A session counts as over at 3:35 PM. Its 5-minute bars are downloaded from 3:45 PM. What started in between measured up to yesterday and counted as done.
- **The bench** ran at 3:35. It is now due again when the store holds a newer session than it had at its start (`held` on its record).
- **The 5/15-minute forecaster's lesson** read NIFTY 50's bars before they were there, and used the average of the stocks instead: another series than the live forecast reads. It fetches them first.
- **The multi-day volatility** was fitted at 3:45 on yesterday. It is fitted once per stored session.
- **Stocks of the Day** trains when the session's bars are in, or at 9 PM whatever came.
- **The set-up factory** scored a session that only some stocks had. It stops at the last one that nine in ten hold.
- **The opening call** learned gaps from the last 5-minute close and measured the live gap from the official close, 0.1 to 0.2% away. Both use the first now.
- **The learners of the forecaster's misses** replayed it without its trees, so they learned another forecaster's misses.
- A forecast carried onto the price now could show a lean its own record holds back, or one against the price shown.

## Set-ups offered when none could pay
- The opening-range set-up, the Desk's and the Watchlist's "long above, short below" went on for hours after the plan rule (`planner.js`) had stopped taking such an entry. They end with it.
- A candidate for the next session was ranked without the session just finished.
- The first list's plan stayed long after the live engines had turned the call short.
- The chart's call card used a bar still forming, and an entry at a price already gone.
- The default group of the Ten at 8 AM showed nine names when one had been a reserve.

## Orders (`order-safety.test.js`, `stopsDue.test.js`, `TradeContext.test.js`)
Eight faults around the ticket, the exit window and the stop that follows an entry.

## Whose reading it is (`server/test/owner-only.test.js`)
Readings are made once and shown to every admin. The owner's own trades could stand in them: a stock reading's record in rupees (also sent to a free AI company), a page review's repeated mistakes, the graded calls' rupees, the findings of AI Live started with the account. Free companies now get counts and never an amount; other admins get the reading without the owner's part.

## AI and records
- An answer cut off, refused or unreadable was paid for and not counted, so the daily limit could be passed for as long as answers were bad.
- The skills file was full, and the engines' findings no longer reached the AI. It holds more, and a request takes the newest lines of each part.
- A lesson added wiped what the owner had written below the lessons.
- A big record given up was reported as "waiting to be saved" for ever, and a refused list item was forgotten as soon as another one was saved.

## What this does not say
These are faults removed, not an edge found. No set-up or forecast is proven profitable. The figures of the first weeks after this day are not to be compared line by line with the ones before.

## What to look at on its first evening
- The bench's record carries `held`, the day's own date, and the bench runs once for it, not again and again.
- The log says from what share of stocks NIFTY 50's own bars were read in the 5/15-minute lesson: 100%.
- "The skills file was not updated" no longer appears in the live report's errors.
- The overnight pair shows "Only on wide mornings: On trial (paper)" with its replay.
