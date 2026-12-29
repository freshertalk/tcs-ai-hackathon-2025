# 49. One frame for every page, and the shortest way through a trade (29 December 2026)

The owner: "soft, smooth, compact, enterprise-grade … all the pages of /vdesk", and "the easiest way to use this from the user's point of view".

All 29 pages were photographed on the made-up day (`server/perf/day.js`) at 1440 and 390 px, before and after. The rules live in `src/admin/ux/house.css`, loaded last.

## 1. One frame

| Was | Is |
| --- | --- |
| Cream and brown outside the terminal, black and grey inside | One neutral canvas and card, light and dark; maroon (light) or gold (dark) for what is pressed outside; Zerodha's colours for prices, Buy and Sell inside |
| A page's purpose in a narrow three-line column | One line beside its name; on a phone behind an "i" |
| Figures wrapped raggedly on a phone, the refresh in their middle | Three even columns, the clock and refresh on a line of their own |
| Tabs and filter chips on two to five lines on a phone | One line that slides |
| Settings pages 760 px wide, each its own place | One width, 1080 px |
| Expenses' tiles in five colours | One |

## 2. The shortest way through a trade

| Step | Was | Is |
| --- | --- | --- |
| Find a stock | A glass sign and "Ctrl K" | "Find a stock", at every width |
| See the list | Third panel down the Watchlist | The first thing on it; the sniper, the set-ups and the towers follow |
| Open a stock | The Desk button | Its name too |
| Order it | Open the Desk, then Buy | **B** and **S** on the row open the order ticket. On the side of the Desk's live call it carries that call's stop and first target |
| Find a workspace | Fourteen names in a row | The same, in four groups: trade, prepare, review, reference |

The ticket is the same one, with the same checks, and nothing is sent until it is confirmed. B and S are greyed out while the trading switch is OFF.

## 3. The Desk on a phone

- The price, **Buy** and **Sell** are docked above the bottom bar, so they stay in reach however far down the page is read.
- The how-to guide is one folded line there, even on a first visit: the answer comes first (it stood 1,700 px tall in front of it).
- A label in the 5-minute chart's legend shared the class `kp` with the full-screen chart page once both stylesheets were loaded, and stood a whole screen tall and black. It is `kplan` now.
- The tall dark stretch in a full-page screenshot, before the last cards, is the session history: `content-visibility: auto` draws it only when it is on screen.
