# 40 · Every page checked, and 3D where it helps (28 December 2026)

The owner asked for every page from `/vdesk` to the Personal section to be checked, repaired, given 3D where it is needed,
and kept fast and live. This is what was looked at, what was wrong, what was built and what was measured.

Everything here was measured on this computer with a made-up day (made-up prices, trades, expenses and loans, and a
made-up Zerodha that keeps Zerodha's own limits). None of it was measured on the live server.

## 1. What was looked at

31 pages and every tab on them, about 125 views, at 390, 768, 1024 and 1440 px, in the light and the dark theme: 8 passes,
about 1,000 views. Each view was read for script errors, failed requests, text cut off or running off the side, contrast
under 4.5:1, buttons without a name, empty pictures, parts that jump while loading, and long pauses.

## 2. What was wrong, and is put right

| Where | What | Now |
|---|---|---|
| Desk → History, Screener index row and chips, Scanner counts, My profile, home ॐ mark | text under 4.5:1 | over it |
| Trade Analysis and Day book, amber figures (light theme) | 2.29:1 | the darker amber |
| Positions bar, "Trading ON" (dark theme) | 3.17:1 | about 5:1 |
| Terminal search at 1024 to 1100 px | "Search or command" cut | "Search" |
| Screener | company names cut | they wrap |
| Home page | jumped on a first visit (layout shift 0.20 to 0.47) | 0.03 at 768 px |
| Calendar, market strip on a phone | the same (0.18 to 0.51) | the place is kept |
| Vinaypedia | the button showed "+" twice | once |
| Critical alerts question | stayed over every page until pressed | leaves after 20 s, at most once a day, never after an answer |
| Style sheets | 50 rules for class names no file uses any more | removed |

After the repairs the last four passes (one theme at each width) had no finding, and the pages that had one in the first four
were checked again in that theme. Two reports are false. The chart library keeps an empty layer over its chart, which
the "empty picture" test reports. Trade Analysis asks for today's date while the preview's clock stands on 7 December.

## 3. Opening a stock

Zerodha answers one price request and three candle requests a second. A stock's page asked for prices one by one, and it
waited at the background's pace whenever a background job had begun the same read.

- Prices waiting for the same turn go together, up to 500 instruments. A request led by the protection logic or an order
  takes at most 100 others. If Zerodha refuses a joined request, the others ask alone.
- The same candles asked for twice at once are fetched once.
- A page that joins a background read lifts it, and what it has waiting, to the page's place in the queue.
- What the verdict needs later is asked for at the start.

Nothing is answered from memory that was not before: a joined request leaves after everyone in it has asked.

| Simulated limits, 120 ms a call | Before | After |
|---|---|---|
| A stock never opened before | 5.7 s | 3.6 s |
| A known stock, background jobs running | 5.5 to 5.7 s | about 2.4 s |

On the live server it had been 14 to 22 s. It has not been measured there since.

## 4. The 3D

One new picture, `motion/City.jsx`: a table as a small city. Height is the size of a figure; colour is its side or its group.

| Page | Rows and columns |
|---|---|
| Journal → P&L by day | weekdays and weeks; "Its trades" opens the day |
| Indices → History | years and months |
| Expenses → Spending over time → In 3D | groups and days, months or years; opens that period |
| Loans → Analysis | interest and principal by financial year |
| Desk → Options | puts and calls by strike |

The Screener and the home page's "Sectors today" use the skyline that the Watchlist and Now already had.

Pages that stay flat, on purpose: settings, sign-in, the Document, AI Engine, Academy, Vinaypedia, Social, TradeAI, Kundali.
They hold words, not figures. Paper, Debrief, Advisor and Trade setup keep their flat charts, which read faster for what they
show.

Rules kept: no library, no new request, poller, timer or route; the picture uses what the page already holds and is redrawn
the moment that changes; a live figure is never eased; it is loaded after the page's own figures; it starts folded on a phone;
the exact figure is always text, and the arrow keys reach every tower. With Hide amounts on, the figure in words is starred
like any other; the heights stay, as the bars of the flat charts do.

## 5. Tests

Server 1,877 tests in 185 files, client 1,004 in 173, the Chat Trade evaluation included: all pass. One test failed whenever the
computer was busy (`sniper-day`, "read ECONNRESET"): its own client reused a connection the server had closed after five idle
seconds. It now opens one for each request, and 18 runs side by side pass.

## 6. Speed

| Check | Result |
|---|---|
| Time until a page shows its content (home, Desk, Calendar, Journal, Watchlist, Now, Expenses, Loans; 1440 px, second visit) | 0.35 to 0.44 s |
| One turn of a 3D picture, processor slowed 4 times | mostly 8 to 15 ms, the first up to 27 ms |
| JavaScript, all | 1,440 of 1,470 kB |
| Styles, all | 204 of 205 kB |

These come from a server on the same computer; over the internet the network's own time is added.
