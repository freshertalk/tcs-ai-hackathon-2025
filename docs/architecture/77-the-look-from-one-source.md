# 77. One source for the look (1 Jan 2027, Phase 1 of the design plan)

The owner's plan asks for a foundation first: fonts, tokens, accessibility. Nothing here changes what a page does.

## Tokens

| What | Where | Names |
|---|---|---|
| Corners | `src/admin/admin.css`, `:root` | `--rd-1` 2, `--rd-2` 4, `--rd-3` 6, `--rd-4` 8, `--rd-5` 10, `--rd-6` 12, `--rd-7` 16, `--rd-8` 24 px, `--rd-full` |
| Type | `src/admin/admin.css`, `.adm` | `--t-tag` to `--t-xxlarge` |
| Movement | `src/admin/ux/flow.css`, `:root` | `--mo-1` 120, `--mo-2` 180, `--mo-3` 240 ms, `--mo-ease` |
| Spacing | `src/admin/ux/space.css` | `--sx-*` |
| Colours, light and dark | `src/admin/stock/analyzer/analyzer.css` | `--ink*`, `--surface*`, `--line*`, `--accent*`, `--up*`, `--down*`, `--warn*` |
| The public page | `src/styles/page.css`, `.rv` | its own: `--r`, `--r-s`, `--maroon`, `--calm` … |

There were 23 corner sizes; each went to the nearest step, so nothing moved by more than 4 px. Colours closer than the eye
can tell (CIE76 under 2) became one: 380 to 321. The rest are real differences (charts, the Kundali page, dark theme) and stay.
`src/admin/tokens.test.js` fails when a stylesheet brings a corner or a curve of its own.

## Fonts

Anek Devanagari was asked for with its width axis, which no rule used: 710 KB. Without it the file is 251 KB. Plus Jakarta Sans,
which no page showed, is no longer asked for.

## Accessibility

- A note under a figure in a `<dl>` is a `<dd class="dd-sub">` (`display: contents`), since a `<dl>` may hold only `<dt>` and `<dd>`.
- The Journal's month is a group of buttons. It said "grid" without rows or arrow keys, which a screen reader cannot walk.
- What is read out holds the words on the screen (brand, Trading pill, Watchlist group, towers), so voice control finds them.
- Every workspace of the terminal, and Loans, has one `<h1>`.
- Buttons are 24 px or more to press (the "i" keeps its 16 px circle); the daily squares of the Journal stay small, and the
  month above them gives the same days as large buttons.
- On the public page controls are 44 px high; the rows that slide on a phone are reached with Tab (`useSlide` in `hooks/useFeel.js`).

## Navigation and small movements (Phase 2)

- **The mark of a chosen tab slides** (`src/admin/motion/flow.js` `slideTabs`, one listener for every row). It did this for
  underlined tabs; it now does it for the phone's bottom bar and for segmented controls, where the fill travels behind the
  words. A row is one track when its other buttons have no ground of their own; loose chips light by themselves. 240 ms, by
  `transform`; a press on the way starts from where the mark is; off with "reduce motion" and with Customize's motion switch.
- **Arrow keys in a row of tabs** (`arrowTabs`): left, right, Home and End move the focus; Enter or Space opens. Moving past a tab
  reads nothing from the server.
- **The bar on a phone or tablet stands shorter as the page moves** (`stock/terminal/shubh.css`): the line शुभ लाभ goes with the page,
  and the brand, the Trading pill, the day's P&L, the alerts and your photo stay. It is a negative `top` on a sticky bar, so there is
  no script, nothing to time and nothing that jumps. `--tm-top` is what stays on screen; `--sl-band` is what goes.

## Loading and feedback (Phase 3)

- **A button at work** (`src/admin/ux/ButtonIcons.jsx`, drawn in `ux/flow.css`). A page already writes "Saving…" on its button while
  the request is on its way. Those words are the signal: the button gets `aria-busy`, a thin line moves along its foot, and it keeps
  the width it had. There is no timer, so the line ends exactly when the request does. With "reduce motion" the line stands still.
- **What is wrong is said under the field** (`src/admin/ui.jsx` `Checked`; `Field` is built on it). The rules are the input's own
  (`required`, `type`, `min`, `max`, `pattern` with its `title`). Words come when you leave a wrong field or send the form, never
  while you type; an empty field is named only on sending. They are tied to the field (`aria-invalid`, `aria-describedby`), the first
  wrong field gets the cursor, and a folded part that holds it opens. Words wait while a press is under way, or they would push the
  button away from under it. Use it for a new field; the order ticket and the trading controls keep their own checks.
- **Nothing jumps as a page opens.** Loans, Social Media and Kundali open with the outline of what is coming (`ux/Skeleton`), Loans with its
  real heading and tabs. `holdHeight` (`motion/flow.js`) keeps a part's place until its figures arrive: Controls and the Zerodha
  line on Home, the status line and the digest in Social Media. A button's icon is set before the button is painted.
- **Measure it with a slow server.** On a developer's machine answers arrive at once and hide the jump; add about 150 ms to each.

## Polish and performance (Phase 5)

- **A tab answers at once.** `PagePart` (`ux/PageKit.jsx`), the Desk's parts and Home's parts open their section from a deferred value
  (`useDeferredValue`): the tab lights in the first frame, the section is drawn in the next. Measured at phone width with the
  processor slowed four times: the Desk's Chart 624 to 120 ms, Home's Settings 336 to 80 ms. A new row of tabs should use `PagePart`.
- **Kundali waits for its letters**, 0.4 s at most and only while its reading is on its way; they used to arrive after the form
  and move it.
- **Nothing you press is under 24 px** (`ux/flow.css`), but for the chart library's own credit link, the field inside TradeAI's
  search (its whole row is the target) and the days of the journal's year, which are a picture of the year.
- **Checked on every page:** with "reduce motion" nothing moves; scrolling holds 60 frames a second on a wide screen.
