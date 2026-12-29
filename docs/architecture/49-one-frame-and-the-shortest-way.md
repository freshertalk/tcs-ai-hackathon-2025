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

## 4. The picture and the chart on one screen (29 Dec 2026)

The chart stood a screen and a half down the Desk, under the plan and the levels, and opened on daily candles.

- **Side by side.** From 1280 px the clear picture and the plan stand on the left and the chart on the right, both on the first screen. The chart stays in view while the plan is read. Narrower, it follows the plan, ahead of the levels.
- **Opens on the day.** 5-minute candles with volume, VWAP and the 20 EMA (`startPrefs` in `chart/config.js`). The old default had saved "day" by itself, so a saved "day" from before is taken for no choice, once; every later choice is kept. Without Zerodha the chart shows daily candles and goes back to the chosen interval when it returns.
- **The call on the candles.** The side in play is drawn with its entry, stop and two targets; when neither is in play, the prices where each would begin (`callLines`). Lines near the candles are brought into the scale, far ones are not, so the candles are never flattened (`withLines`). View → "The live call" hides them.

## 5. While a trade is on (29 Dec 2026)

- **"You hold 50 long at ₹809.11"** stands under the price on the Desk for the stock on screen: the live P&L, whether a stop-loss order is in today's book, **Place stop** and **Exit** (`trade/HeldHere.jsx`). Both open the usual boxes; the exit box is one file now (`trade/ExitDialog.jsx`), used by the Positions page, the dock and the Desk. An order book that could not be read says so; it is never shown as "no stop".
- The Positions page puts the open positions right under what needs attention. The charts of the book and the AI's review follow them.
- The Desk's positions dock stays folded until you open it (D). It used to open by itself while a position was on, over the chart.
- With a position open, the Positions page shows it before the day's tiles as well; the bar above already has the P&L, the charges and the margin.
- The Watchlist says "You hold 50 long" under a stock you have a position in, with its live P&L.
- **What the page is for comes first**, the pictures of it after: the Screener opens on its table, Trade setup on its readings; the towers, rings and AI reviews follow.
- A P&L of nothing reads ₹0, in no colour (it was a green "+₹0" on Now).
- The Advisor's board follows its best readings; the charts of the board and the AI's review stand under it. Paper shows its figures once, in the bar (they stood in tiles above it as well).
