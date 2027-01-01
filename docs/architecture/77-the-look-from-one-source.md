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
