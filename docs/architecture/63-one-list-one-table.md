# One list, one table, six entries, and a phone a thumb can use

31 December 2026. The last of the thirty points: 24 (the app at its own ceilings), 28 (stocks in six places, fourteen workspaces),
29 (small controls and a plan below the first screen on a phone) and 30 (how far to rely on it was not said in one place).

## How far to rely on it

- `server/market/trustboard.js` puts every part of the desk that says buy, sell, up or down in one table: calls, sessions, what a call
  made or lost after charges, and one word by the rule of doc 51 (`standing.js`): proven, not proven, losing. It holds no record of its
  own. It reads the live call's (`market.callTrust`), Stocks of the Day by side, the Ten at 8 AM, the autopilot's triggers, the bench's
  set-ups and forecasts. A forecast with under 100 judged calls is "too few to judge" and stands under those with a record.
- `GET /api/admin/bench?part=trust` answers it (no new route). Home shows it on Today (`home/TrustBoard.jsx`); it follows the bench's
  switch under Customize. The bench's full account stays in the Market part.
- `src/admin/Trust.jsx` is the one chip for that word. It stands on the live call (Desk, Watchlist, home), the scanner's picks, the
  shortlist and the three lists, the set-ups, the plan record, the autopilot and the research panel. These had five wordings before
  ("Pays", "Loses", "Loses money", "Losing: off the list", "Not proven yet").

## Today's shortlist

Home → Ideas opens on it (`home/Shortlist.jsx`). It is `oneList.shortlist` (docs 56), which the page already read with Stocks of the Day:
the same side on more lists and the better record first, a stock the lists disagree on left out. The plan is shown only when it is of the
same side. The three lists keep their own tabs and pages. The live scanner is not merged in: its picks change through the day.

## Six entries

`terminal/groups.js`: Watchlist, Desk, Positions, Now, Prepare, Review. A group opens on the page used last and its pages follow in the
same row. Indices and Calendar moved from Reference to Prepare. Addresses, keys 1–9 (the place among all workspaces), order, hidden pages
and the palette are as they were. A tablet has the six and "More"; a phone has the first four and "More".

## The phone

- The docked bar carries the plan's entry, stop and target over Buy and Sell; "Watch" stands before them while the record is not proven.
- A small control keeps its look and answers in 44 pixels: an invisible `::after` round it (`ux/house.css`, coarse pointers under 760 px).

## Under the ceilings

- `src/admin/useRead.js` replaces some fifteen hand-written read-and-refresh loops: an answer for an address already left is never shown.
- Eight small stylesheets became three. Rules always overridden later by the same selector were removed: of 40,032 selector-and-property
  pairs in the built sheet, 40,027 end on the same value, and the other five are `grid-gap`, the old name of the `gap` that is still set.
- Ceilings lowered: pollers 109 → 96, client intervals 35 → 33, server intervals 60 → 59, stylesheets 123 → 118. Routes stay at 558:
  nearly every one is used.
