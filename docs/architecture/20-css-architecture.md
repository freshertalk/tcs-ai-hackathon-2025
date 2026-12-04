# 20 — Style-sheet architecture of the whole front end

Scope: all 107 `.css` files under `src/` (65,311 lines by `wc -l`, 1,416,849 bytes of source). Every number below was
measured by a read-only script (a small CSS tokenizer run through `node -` on standard input, plus `grep`, `wc`, `gzip -c | wc -c`).
Nothing was written except this file. I read the header comments and opening blocks of the layer sheets in full and
measured the rest; I did not read every one of the 65,000 lines. Where a statement comes from a header comment
and not from a measurement, I say so.

## 1. Purpose and method

**What the CSS is for.** The front end has two visual worlds in one repository. The public personal site (`/`) is
styled by one sheet, `src/styles/site.css` (3,438 lines, ruby/copper/ivory palette, two themes `tech` and `write`).
The private DrishtiAI area (`/vdesk`) is styled by 105 further sheets, all scoped under the root class `.adm`
(the element `<div data-theme="tech" className="adm">` at `src/admin/AdminApp.jsx:232`). The private area is
Zerodha-Kite-like: Open Sans, flat white panels, hairlines, small corners, a blue/orange/green/red token palette, and a dark
theme chosen by the attribute `data-desk="dark"` (`src/admin/stock/analyzer/theme.js:26`, dark is the default, `theme.js:16`).

**How it was measured.**

1. *Inventory*: `find src -name '*.css'` gave 107 files. A script searched every `.js`, `.jsx` and `.css` file for
   `import "x.css"`, `require("x.css")` and `@import "x.css"`, resolved each path, and listed `file:line` of each importer.
2. *Rules and declarations*: a character-level tokenizer (handles nested `@media`, `@supports`, `@container`, strings,
   parentheses) counted style rules (keyframe steps excluded) and declarations, and counted `!important` per declaration.
3. *Repeated selectors*: each comma-separated selector was whitespace-normalised and counted per file. A second
   measure counted, for each class name, in how many files it appears inside any selector.
4. *Breakpoints*: every `@media` prelude was scanned for `min/max-width/height` values.
5. *Hard-coded colours*: every `#hex`, `rgb()/rgba()`, `hsl()/hsla()` inside a declaration whose property is not a custom
   property (`--x`). Colour names such as `white` or `transparent` are not counted.
6. *Possibly dead classes*: every class name in a selector was looked up as a whole token in all `.js`/`.jsx` files under
   `src/` (tests included). A name whose prefix up to a trailing `-` or `--` appears before `${` or before `" +` anywhere in
   those scripts (190 such prefixes found) is "possibly dynamic", not dead. Names found only in `server/` or `public/` would
   have been "server-only"; none were. Everything in section 5 is **suspected**.
7. *Built size*: the existing production build in `build/static/css/` (dated 3 Dec 2026) was measured with `ls` and `gzip -c`.

## 2. Inventory

Lines are `wc -l`. "Importer" is the script (or sheet) that imports the file, as `path-under-src/admin:line` unless a
full `src/` path is shown. **No CSS file is unimported**: all 107 have at least one importer (search in section 1,
step 1). `src/admin/stock/terminal/brandmark.css` is imported but its one selector is dead (section 5). Roles marked (name)
are inferred from the file's name and selectors, not from a header comment.

### 2.1 Global layers, imported by the shell

| File | Lines | Importer | Role |
|---|---:|---|---|
| `src/styles/site.css` | 3438 | `src/App.js:14` | The public site's one sheet: tokens, themes `tech`/`write`, navbar, hero, sections, plus a "compact layer" near the end (`:2756`). Also reaches the private area through `:root` tokens and `html`/`body` rules |
| `src/index.css` | 11 | `src/index.js:5` | Two rules; a comment forbids `scroll-behavior: smooth` |
| `admin/admin.css` | 1578 | `AdminApp.jsx:54` | `.adm` root: font, type ladder `--t-*`, resets, page header, cards, alerts, old dashboard tiles |
| `admin/hub.css` | 620 | `AdminApp.jsx:55` | The original sign-in page `.gate` (header says the dashboard moved to home.css) |
| `admin/buttons.css` | 343 | `AdminApp.jsx:57` | The one button system `.adm-btn`, solid/outline/ghost/danger/small |
| `admin/signin.css` | 475 | `Account.jsx:17`, `AdminApp.jsx:59`, `AdminUsers.jsx:8`, `EmailSettings.jsx:9`, `Login.jsx:17`, `ResetPassword.jsx:10` | E-mail sign-in form, reset page, account and e-mail-settings pages |
| `admin/smooth.css` | 292 | `AdminApp.jsx:60` | Easing tokens, shadows, scrollbars, focus halo, toast motion |
| `admin/polish.css` | 204 | `AdminApp.jsx:62` | "The finish": glass headers, card family, quiet tables |
| `admin/kite.css` | 162 | `AdminApp.jsx:64` | The Zerodha look: flat surfaces, 3-4 px corners, orange tabs; sets `--r`/`--r-lg` |
| `admin/fit.css` | 65 | `AdminApp.jsx:66` | No text overflow fixes (owner's rule of 21 Nov 2026) |
| `admin/ux/ux.css` | 590 | `AdminApp.jsx:68` | Experience layer: spacing/motion scales, focus ring, tap targets, snackbar, skeletons |
| `admin/ux/look.css` | 227 | `AdminApp.jsx:70` | Journal's underline tabs and chips on every page |
| `admin/ux/kite-standard.css` | 224 | `AdminApp.jsx:71` | Type hierarchy (title 18, section 15, sub 13, label 12) and compact density |
| `admin/ux/soft-popups.css` | 139 | `AdminApp.jsx:72` | Dialogs, menus, help bubble, AI-ask card as one soft family |
| `admin/ux/soft-buttons.css` | 271 | `AdminApp.jsx:73` | Softer buttons and the mask icons drawn from `data-ico` |
| `admin/ux/kite-pages.css` | 156 | `AdminApp.jsx:74` | Kite layout for 15 workspaces chosen by `[data-view=…]` |
| `admin/prefs.css` | 102 | `admin/prefs.js:18` | Accent colours, compact density, motion-off, driven by `data-accent`, `data-density`, `data-motion` |
| `admin/privacy.css` | 115 | `admin/privacy.jsx:18` | "Hide amounts": paints `*****` over `[data-pv]` |
| `admin/ux/pagekit.css` | 388 | `ux/PageKit.jsx:16` | `wk-*` page head card, sticky KPI bar, tabs |

### 2.2 Terminal shell and the Desk generations

| File | Lines | Importer | Role |
|---|---:|---|---|
| `admin/stock/terminal/terminal.css` | 1325 | `stock/StockReport.jsx:49` | The terminal frame `.tm`: top bar, dock, panes; first sheet of the terminal |
| `admin/stock/terminal/compact.css` | 1402 | `stock/StockReport.jsx:50` | Compact every-screen layer: shell row, density, bottom nav on phones |
| `admin/stock/terminal/pages.css` | 183 | `academy/Academy.jsx:22`, `loans/LoansPage.jsx:7`, `stock/StockReport.jsx:51` | Sticky "row of jumps" under the top bar |
| `admin/stock/terminal/shubh.css` | 183 | `terminal/ShubhLabh.jsx:7` | The auspicious-symbols strip in the top bar (container queries) |
| `admin/stock/terminal/brandmark.css` | 16 | `terminal/TopBar.jsx:5` | Old Hanuman-logo mark `.tm-brand__mark--img`; its class is not used anywhere (dead file, suspected) |
| `admin/brandmark.css` | 110 | `admin/BrandMark.jsx:7` | The DrishtiAI logo `.vk-brand` |
| `admin/stock/analyzer/analyzer.css` | 4515 | `academy/Academy.jsx:21`, `analyzer/Analyzer.jsx:23`, `Debrief.jsx:18`, `Screener.jsx:11` | THE token file (Zerodha palette, light and dark) and the shared `an-*` card/table/chip vocabulary; largest sheet |
| `admin/stock/analyzer/desk.css` | 571 | `analyzer/Analyzer.jsx:24` | Desk generation 1 ("refined"), `.an.dk`, own `--dk-*` tokens |
| `admin/stock/analyzer/desk2.css` | 85 | `analyzer/Analyzer.jsx:25` | Desk generation 2 (search, day board fold) |
| `admin/stock/analyzer/desk3.css` | 442 | `analyzer/Analyzer.jsx:26` | Desk generation 3 (cockpit, sticky head, 1280 px and wider) |
| `admin/stock/analyzer/desk4.css` | 1149 | `analyzer/Analyzer.jsx:27` | Desk generation 4 (Kite layout, `.an.dk.dk4`); the live one |
| `admin/stock/analyzer/desk-one.css` | 12 | `analyzer/Analyzer.jsx:28` | Desk in one column |
| `admin/stock/analyzer/desk-top.css` | 237 | `analyzer/DeskTopVisuals.jsx:12` | Visual bands at the top of the Desk |
| `admin/stock/analyzer/deskhist.css` | 220 | `analyzer/SessionHistory.jsx:7` | Last-30-sessions tables |
| `admin/stock/analyzer/ahead.css` | 234 | `analyzer/AheadCard.jsx:16`, `EvidenceCard.jsx:16` | Early calls card |
| `admin/stock/analyzer/board.css` | 520 | `analyzer/MarketBoard.jsx:15`, `Seasonality.jsx:6` | Market board and seasonality |
| `admin/stock/analyzer/brain.css` | 738 | `analyzer/AiBrain.jsx:20` | AI Live / AI Research buttons and their output |
| `admin/stock/analyzer/conn.css` | 208 | `analyzer/ConnectPanel.jsx:3` | Market-data connection button and dialog |
| `admin/stock/analyzer/consensus.css` | 268 | `analyzer/ConsensusCard.jsx:11` | Consensus forecast card |
| `admin/stock/analyzer/dayboard.css` | 314 | `analyzer/DayBoard.jsx:15` | Day board cards |
| `admin/stock/analyzer/debrief-page.css` | 12 | `analyzer/Debrief.jsx:19` | Debrief in the Journal's anatomy |
| `admin/stock/analyzer/evidence.css` | 474 | `analyzer/EvidenceCard.jsx:17`, `stock/now/NowView.jsx:20` | Evidence desk |
| `admin/stock/analyzer/global.css` | 351 | `analyzer/GlobalMarkets.jsx:15` | World markets and NSE forecast |
| `admin/stock/analyzer/horizon.css` | 509 | `AheadCard.jsx:15`, `EvidenceCard.jsx:15`, `HorizonCard.jsx:11` (all `analyzer/`) | 15-minute forecast card and its record |
| `admin/stock/analyzer/intraplan.css` | 674 | `analyzer/IntradayPlan.jsx:14`, `stock/trade/IntradayResearch.jsx:13` | Intraday plan |
| `admin/stock/analyzer/openfc.css` | 146 | `analyzer/OpenForecast.jsx:8` | Opening-price forecast |
| `admin/stock/analyzer/optionchain.css` | 245 | `analyzer/OptionChain.jsx:12` | Option chain |

### 2.3 Home, shell pages and personal pages

| File | Lines | Importer | Role |
|---|---:|---|---|
| `admin/home.css` | 1927 | `admin/Dashboard.jsx:14` | `/vdesk` home, command-centre layout (old) |
| `admin/home-kite.css` | 621 | `admin/Dashboard.jsx:15` | `/vdesk` home in Kite layout, scoped `.hm.hm--kite` |
| `admin/home/first-sight.css` | 867 | `home/FirstSight.jsx:8` | First screen of home |
| `admin/home/home-desk.css` | 530 | `home/FirstSight.jsx:9` | Second half of first screen |
| `admin/home/fold.css` | 81 | `home/Fold.jsx:8` | Fold bar above each section |
| `admin/home/exit-insights.css` | 227 | `home/ExitInsights.jsx:14` | Exit-timing analysis cards |
| `admin/home/retro-days.css` | 457 | `home/RetroDays.jsx:18` | Day-by-day table |
| `admin/home/trading-days.css` | 366 | `home/TradingDays.jsx:15` | Next-trading-day strip, heat depths |
| `admin/next-session.css` | 395 | `admin/NextSession.jsx:14` | Next trading day panel |
| `admin/gate-kite.css` | 457 | `Login.jsx:18`, `ResetPassword.jsx:11` | Sign-in door in Kite style (over hub.css and signin.css) |
| `admin/account-menu.css` | 323 | `admin/AccountMenu.jsx:16` | Photo menu in headers |
| `admin/account-page.css` | 235 | `admin/Account.jsx:18` | My profile page |
| `admin/ai.css` | 469 | `admin/AiSettings.jsx:8` | AI strategist settings page |
| `admin/ai-asks.css` | 123 | `admin/AiAsks.jsx:11` | "Allow once" AI-ask popup |
| `admin/datepicker.css` | 506 | `admin/DatePicker.jsx:16` | Material-style date picker |
| `admin/dialog/dialog.css` | 209 | `dialog/DialogProvider.jsx:2` | Confirmation dialog `vd-*` |
| `admin/temple/temple.css` | 681 | `temple/Temple.jsx:22` | The Mandir button and cards |
| `admin/kundali/kundali.css` | 1081 | `kundali/Kundali.jsx:25` | Hindi Kundali page |
| `admin/expenses/expenses.css` | 1357 | `expenses/Expenses.jsx:32` | Expenses tracker |
| `admin/expenses/expenses-kite.css` | 538 | `expenses/Expenses.jsx:33` | Expenses in Kite layout |
| `admin/loans/loans.css` | 1666 | `loans/Loans.jsx:32` | Loans workspace |
| `admin/academy/academy.css` | 1191 | `academy/Academy.jsx:23` | Market Academy reading layout |
| `admin/social/social.css` | 966 | `social/Social.jsx:26` | Social media aggregator |
| `admin/tradeai/tradeai.css` | 1991 | `tradeai/TradeAI.jsx:21` | TradeAI chat layout |

### 2.4 Stock workspaces (other than the Desk)

| File | Lines | Importer | Role |
|---|---:|---|---|
| `admin/stock/trade/trade.css` | 2800 | `trade/Account.jsx:27`, `Journal.jsx:28`, `Research.jsx:29`, `TradeContext.jsx:19` | Positions, order ticket, Buy/Sell, research view, toasts |
| `admin/stock/trade/stock-research.css` | 1187 | `trade/StockResearch.jsx:16` | Research one stock |
| `admin/stock/trade/retrospective.css` | 901 | `trade/Retrospective.jsx:11` | Journal retrospective |
| `admin/stock/trade/journal-charts.css` | 841 | `trade/JournalCharts.jsx:13` | Journal analytics |
| `admin/stock/trade/journal-ledger.css` | 811 | `trade/JournalLedger.jsx:16` | Charges ledger and month calendar |
| `admin/stock/trade/journal-pro.css` | 397 | `trade/JournalPro.jsx:12` | Journal command bar and tabs |
| `admin/stock/trade/scanner.css` | 811 | `trade/LiveScanner.jsx:18`, `SetupLab.jsx:11` | Live scanner |
| `admin/stock/trade/positions-kite.css` | 785 | `trade/PositionDesk.jsx:22` | Positions first-sight panels |
| `admin/stock/trade/collect.css` | 571 | `trade/CollectGuard.jsx:20`, `GreenDays.jsx:8` | Collect-profit prompt, green days |
| `admin/stock/trade/goal.css` | 492 | `trade/DailyGoal.jsx:16` | Daily goal pill/banner |
| `admin/stock/trade/pnl-grid.css` | 408 | `trade/PnlGrid.jsx:13` | P&L day grid |
| `admin/stock/trade/pnl-report.css` | 195 | `trade/PnlReport.jsx:19` | P&L report band |
| `admin/stock/trade/day-print.css` | 310 | `trade/DayPrint.jsx:14` | Printable day-by-day (fixed light colours, for html2canvas) |
| `admin/stock/trade/console-match.css` | 227 | `trade/ConsoleMatch.jsx:15` | Match with Zerodha Console card |
| `admin/stock/trade/other-ledger.css` | 163 | `trade/OtherLedger.jsx:13` | Other credits and debits |
| `admin/stock/trade/account-page.css` | 26 | `trade/Account.jsx:28` | Positions page head frames |
| `admin/stock/analysis/analysis.css` | 1048 | `analysis/DayBook.jsx:17`, `TradeAnalysis.jsx:31`, `stock/trade/JournalCharts.jsx:12` | Trade Analysis |
| `admin/stock/analysis/flight.css` | 1030 | `analysis/LabExtras.jsx:17`, `LiveBoard.jsx:17` | Execution Lab live board |
| `admin/stock/analysis/robot.css` | 258 | `analysis/Robot.jsx:20` | Paper robot |
| `admin/stock/analysis/snapshots.css` | 386 | `analysis/Snapshots.jsx:16` | Snapshots and learnings |
| `admin/stock/advisor/advisor.css` | 1103 | `advisor/Advisor.jsx:27`, `EdgeCard.jsx:17` | Advisor board |
| `admin/stock/advisor/advisor-kite.css` | 496 | `advisor/Advisor.jsx:28` | Advisor in Kite layout |
| `admin/stock/review/review.css` | 569 | `expenses/insights.jsx:7`, `home/AccountPanels.jsx:9`, `home/Analytics.jsx:7`, `daypicks/DayPicks.jsx:13`, `review/DeskReview.jsx:11`, `Insights.jsx:5`, `PageAi.jsx:9` | Glance charts and AI review panels (shared by 7 importers) |
| `admin/stock/setup/setup.css` | 634 | `setup/TradeSetup.jsx:11` | Trade setup |
| `admin/stock/daypicks/day-picks.css` | 599 | `daypicks/DayPicks.jsx:14` | Stocks of the Day |
| `admin/stock/watchlist/watchlist.css` | 591 | `watchlist/WatchlistPage.jsx:33` | Watchlist table page |
| `admin/stock/indices/indices.css` | 668 | `indices/Indices.jsx:14` | Indices page |
| `admin/stock/now/now.css` | 521 | `now/NowView.jsx:21` | Now command screen |
| `admin/stock/paper/paper.css` | 206 | `paper/Paper.jsx:11` | Paper trading |
| `admin/stock/autopilot/autopilot.css` | 354 | `autopilot/AutopilotPanel.jsx:12`, `Playbook.jsx:8` | Autopilot and playbook |
| `admin/stock/chart/chart.css` | 585 | `chart/ChartPage.jsx:14`, `ProChart.jsx:27` | Full chart |
| `admin/stock/calendar-print/print-calendar.css` | 1203 | `calendar-print/PrintCalendar.jsx:14` | Printable calendar (paper colours) |
| `admin/stock/expiry.css` | 268 | `stock/ExpiryCalendar.jsx:12` | Expiry calendar |
| `admin/stock/learning/vinaypedia.css` | 759 | `learning/Vinaypedia.jsx:17` | Vinaypedia |
| `admin/stock/docs/document.css` | 574 | `docs/Document.jsx:13`, `engine/AiEngine.jsx:22` | Document reading page |
| `admin/stock/engine/engine.css` | 511 | `engine/AiEngine.jsx:23` | AI Engine |
| `admin/stock/engine/knowledge.css` | 218 | `engine/KnowledgeBase.jsx:10`, `KnowledgeChecks.jsx:10` | Knowledge base |

The four tables hold 19 + 27 + 24 + 37 = 107 rows, one per file found.

## 3. The layers

### 3.1 Actual load order

There is one entry for the public site and one lazy chunk for the private area.

- `src/index.js:5` imports `index.css`; `src/App.js:14` imports `styles/site.css`. Both are in the main bundle. The built
  main CSS is 64,645 bytes (`build/static/css/main.ebb7120b.css`; 12,317 bytes gzip).
- `src/App.js:18` loads `AdminApp` with `lazy()`, and it is the only `lazy()` call in `src/` (grep `lazy(`). Everything
  under `admin/` therefore ends up in one async chunk CSS: `build/static/css/771.c850c25d.chunk.css`, **990,259 bytes
  minified, 165,520 bytes gzip**. Source for the same files is 1,344,796 bytes unminified.

**ES import order decides CSS order.** In `AdminApp.jsx` the component imports (lines 14 to 52) come before the sheet imports
(lines 54 to 74), and every component carries its own sheet imports. So per-page sheets load first, and the global layers
at `AdminApp.jsx:54-74` load after them. The global layers are therefore written with a `.adm` prefix or `:where()`
to win or lose on purpose. In the order of `AdminApp.jsx`:

1. `admin.css` (54), 2. `hub.css` (55), 3. `buttons.css` (57), 4. `signin.css` (59), 5. `smooth.css` (60),
6. `polish.css` (62), 7. `kite.css` (64), 8. `fit.css` (66), 9. `ux/ux.css` (68), 10. `ux/look.css` (70),
11. `ux/kite-standard.css` (71), 12. `ux/soft-popups.css` (72), 13. `ux/soft-buttons.css` (73), 14. `ux/kite-pages.css` (74).

**Verified: the sheets disagree about which one is last.** Comments claiming "loaded last": `buttons.css:1` ("loaded last so it governs
them all"), `AdminApp.jsx:56` ("loaded last"), `smooth.css:2` ("loaded last"), `polish.css:2` ("loaded last"), `kite.css:2`
("loaded last of all"), `fit.css:3` ("loaded last of all"), `ux.css:2` ("after every other sheet"), `kite-pages.css:15`
("Loaded after every other layer"), `compact.css:2` ("Loaded last"). Only `kite-pages.css` actually is last among the global
layers. `kite.css:64` is loaded after `polish.css:62`; this matters (see 6.2).

Within one page, order is the page's import order, e.g. the Desk: `analyzer.css`, `desk.css`, `desk2.css`, `desk3.css`, `desk4.css`,
`desk-one.css` (`Analyzer.jsx:23-28`), and the terminal: `terminal.css`, `compact.css`, `pages.css` (`StockReport.jsx:49-51`).

### 3.2 What each layer is for

| Layer | What it does (from its header, checked against the code) |
|---|---|
| `site.css` (public) | Owner's palette from his birth chart (`site.css:12-17` header), tokens in `:root` at `:19`, themes at `:62` and `:83`; a second `:root` at `:2762` and a "compact layer" starting `:2756` that "wins on equal specificity" |
| `admin.css` | `.adm` root at `:8`: the **type ladder** `--t-tag` 11.5px, `--t-small` 12px, `--t-mid` 13px, `--t-base` 14px, `--t-lead` 16px, `--t-title` 17px, `--t-page` 18px, `--t-large` 22px, `--t-xlarge` 28px, `--t-xxlarge` 36px (`admin.css:19-28`), font `--f-ui` Open Sans (`:16`), body 14px/1.5, `overflow-x: clip` |
| `hub.css` | Original `.gate` sign-in page; replaced visually by `gate-kite.css` which overrides it |
| `buttons.css` | `.adm .adm-btn` family; pill radius `999px` (`:25`); solid, outline, ghost, danger, small, 44px touch targets (header) |
| `signin.css` | Sign-in form, also used by account and e-mail-settings pages |
| `smooth.css` | `--ease`, `--ease-io`, `--soft-shadow` (`:11-14`) and a dark variant; radius `max(var(--r,0px),10px)` on cards, buttons, fields (`:28-30`), thin scrollbars, 3px accent halo on focus (`:50-53`), toast motion |
| `polish.css` | Radial glow background `background-attachment: fixed` (`:15-22`), glass headers with `backdrop-filter: blur(16px)` (`:28-34`), card family, tab underline (`:50-77`) |
| `kite.css` | Flattens: `--r: 3px; --r-lg: 4px` (`:17-18`), `background-attachment: scroll` (`:23`), `backdrop-filter: none` on headers (`:31-32`), no card shadows (`:36-40`), orange selected tab (`:100-104`). Header says "Delete this file ... to bring back the softer look" (`:14-15`) |
| `fit.css` | Pins `.sr-only` boxes to corners, `overflow-wrap: break-word` on text, forces `.jr` one column, bottom-nav scrolls sideways, no `text-overflow: ellipsis` |
| `ux/ux.css` | `--sp-1`..`--sp-8` (4 to 32px), `--ux-ease`, `--ux-d1..d3`, `--ux-ring`, `--ux-head` (`:10-26`); `text-wrap: balance/pretty`; global focus ring 2px; `pointer: coarse` tap targets (`:73-93`); snackbar; skeletons |
| `ux/look.css` | One selector list `:is(.ta-tabs, .ex-tabs, .eng-tabs, .shr-tabs, .mb-tabs)` (`:21`) to give every tab family the Journal's underline style, chips, "rise" |
| `ux/kite-standard.css` | Title/section/sub-section/label hierarchy 18/15/13/12px, compact density rules keyed on `:not([data-density="comfortable"])` (`:101`, `:104`); a `--dk-r: 6px` override at `:158` |
| `ux/soft-popups.css` | A second `:root` token `--soft-spring`, `--soft-out` (`:17-19`); dialogs 16-18px corners, blurred backdrop |
| `ux/soft-buttons.css` | `.adm .adm-btn` radius 9px (`:12`), 28 custom properties, icon masks |
| `ux/kite-pages.css` | One 15-value `:is([data-view=…])` list (`:25`) repeated 12 times in this file (count of `[data-view="debrief"]`) to give 15 workspaces white page, hairline cards, 6px corners |
| `prefs.css` | Accent: 5 dark and 5 light values (`teal`, `green`, `amber`, `rose`, `violet`) each with `--accent`, `--accent-soft`, `--on-accent`; density `compact`; motion off with `animation: none !important` (`:99-101`) |
| `stock/terminal/terminal.css` | `.tm` frame; `--tm-top: 52px`, `--tm-dock` (`:9-10`); in dark `.tm` redefines `--paper: #0a0e13` (`:22-24`) |
| `stock/terminal/compact.css` | Redefines `--tm-top: 46px` and `--gap: 8px` (`:16-18`), again `42px` at `:1114`, `83px` at `:1371` |
| `stock/terminal/pages.css` | Sticky jump row `.pj` under the top bar |
| `desk.css` to `desk4.css` | Four generations of the same page: see 3.4 |
| `home.css` + `home-kite.css` | Old and new `/vdesk` home; `.hm.hm--kite` selectors raise specificity over the old file, as its header states |

### 3.3 Design tokens: where each family is defined

There are 697 custom-property declarations (256 distinct names) across the files; 259 distinct names are read through `var()`.

**Colour tokens (private area).** One home: `analyzer.css`.
- Light: `.adm[data-theme="tech"]` at `analyzer.css:19-33` sets `--paper #ffffff`, `--paper-2`, `--surface #ffffff`, `--surface-2 #fafafb`,
  `--ink #444444`, `--ink-2 #555555`, `--line #eeeeee`, `--line-2 #dddddd`, `--accent #0059c1` (Console blue), `--accent-soft`, `--on-accent`,
  `--shadow: none`, `--shadow-lg`. Then `.adm` at `:34-58` adds `--ink-3 #6b6b6b`, `--accent-2 #c73a0e` (darkened Kite orange),
  `--kite-orange`, `--kite-blue`, `--up #2c7f32`, `--up-ink`, `--up-bright #4caf50`, `--up-bg`, `--up-line`, `--down #c53f3a`, `--down-ink`,
  `--down-candle #df514c`, `--down-bg`, `--down-line`, `--warn #ff8f00`, `--warn-ink`, `--warn-bg`, `--warn-line`, `--neutral-bar`,
  `--c-ema20`, `--c-ema200`, `--on-solid`.
- Dark: `.adm[data-desk="dark"]` at `analyzer.css:59` onward: `--paper #111111`, `--surface #181818`, `--surface-2 #242424`,
  `--ink #bbbbbb`, `--line #232325`, `--accent #4f8cf0`, `--accent-2 #dc6a45`, and dark up/down families as translucent washes.
- Chart-mark colours: `--viz-line`, `--viz-pos`, `--viz-neg` at `analyzer.css:3953-3963`, with a dark variant.
- A person's accent: `prefs.css` `.adm[data-desk="dark"][data-accent="teal"]` etc. override `--accent`, `--accent-soft`, `--on-accent`.
- Per-page palettes: `--o-*` outcome colours and `--oc` in both `retrospective.css` and `stock-research.css` (identical names defined twice); `--c`/`--cc`/`--lc`/`--g`/`--w` local colour scratch variables in 10 files; `--hm-gold`, `--hm-saffron`, `--hm-violet` in `home.css`; `--tai-gold` in `tradeai.css` (used 36 times); `--gate-orange` in `gate-kite.css`.

**The same token defined in more than one place with different values (verified).** 40 names are defined in more than one file. The important ones:

| Token | Where and value | Consequence |
|---|---|---|
| `--paper`, `--paper-2`, `--surface`, `--surface-2`, `--ink`, `--ink-2`, `--ink-3`, `--line`, `--line-2`, `--accent`, `--accent-2`, `--accent-soft`, `--shadow`, `--shadow-lg` | `site.css:43-58` ivory/maroon (on `:root`) and `analyzer.css:19-37` white/blue (on `.adm[data-theme="tech"]`) | Not a bug: the `.adm` rule is more specific, so the private area wins. But any element of the private area rendered outside `.adm` (a portal) would take the public palette. The comment at `analyzer.css:15-17` acknowledges this ("Do not take a private colour from the public theme") |
| `--r`, `--r-lg` | `site.css:39-40` 18px / 26px (and 14/18 at `:2298`), `kite.css:17-18` 3px / 4px | Same name, public vs private, two sizes |
| `--ease`, `--ease-io` | `site.css:32-33` `cubic-bezier(0.16,1,0.3,1)`; `smooth.css:11-12` `cubic-bezier(0.22,1,0.36,1)` | Two easing curves under the same name; plus `--ux-ease` (`ux.css:17`), `--dk-ease`, `--soft-spring` |
| `--paper` in dark inside the terminal | `analyzer.css:61` `#111111` versus `terminal.css:23` `.adm[data-desk="dark"] .tm { --paper: #0a0e13 }` | Inside `.tm` the dark page colour differs from outside it. `kite.css:21-26` and `polish.css:15-25` then make `.tm` transparent so the visible page is `.adm`'s |
| `--dk-r` | `desk.css:11` 14px, `desk4.css:21` 6px (`.an.dk.dk4`), `kite-standard.css:158` 6px (`.adm .tm`) | Three generations |
| `--dk-r-sm`, `--dk-shadow`, `--dk-shadow-hi` | `desk.css` versus `desk4.css:22-24` (4px, `none`, `none`) | Desk 4 zeroes desk 1's values |
| `--gap` / `--dk-gap` | `compact.css:18` 8px, `prefs.css:70` 6px (compact density), `desk.css:13` 10px | Density switching works by redefining tokens |
| `--tm-top` | 4 files, 12 declarations: 52px (`terminal.css:9`), 46px (`compact.css:16`), 42px (`compact.css:1114`), 83px (`compact.css:1371`), `calc(46px + var(--sl-band))` (`shubh.css:81`), `96px` (`account-menu.css:278`, `shubh.css:116`), `0px` (`terminal.css:494`) | The sticky-header height is a number maintained by hand in several breakpoints; 62 `var(--tm-top)` uses depend on it |

**Type tokens.** The ladder `--t-*` is defined once (`admin.css:19-28`) and used 2,118 times as `font-size: var(--t-*)` in the 2,520 `font-size` declarations
(84%). 82 declarations still use a `px` literal (31 in `print-calendar.css`, 13 in `day-print.css`, both paper sheets that must not follow the theme) and 320 use
rem/em/%/clamp/inherit. There are **201 distinct `font-size` values** in total. `--t-body` is read with a fallback in `academy.css:29`, `:93`
and `ai-asks.css:39` and is **defined nowhere** (the fallback always applies). The families `--f-ui` (Open Sans), `--f-code`, and the public site's `--f-tech`, `--f-serif`, `--f-body`, `--f-hi`,
`--f-hi-body`, `--f-mono` (`site.css:21-26`) coexist.

**Spacing tokens.** `--sp-1` to `--sp-8` and `--ux-d3`, `--ux-ease-io` are defined at `ux.css:10-24` and **never read by any `var()`** in any CSS or JS file
(grep `var(--sp-`: no match; measured as "defined but never used" with `--soft-out`, `--gold`). Spacing everywhere else is literal pixels.
Border radius has 69 distinct values; 42 declarations use `var(--r…)`; the top literals are `99px` (183), `8px` (154), `10px` (153), `50%` (145), `6px` (142), `4px` (103), `12px` (103), `3px` (91).
`z-index` has 38 distinct values up to 20000.

**Tokens set only from scripts** (read in CSS, assigned by inline styles or JS): `--wk-bar-h`, `--tip-arrow`, `--sw`, `--soc-dur`, `--pj-h`, `--dg-h`, `--ta-head-h`, `--cg-top`, `--pg-cols`, `--a` (found in `.js`/`.jsx` by name; counts as used).

### 3.4 The Desk's four generations (verified from the headers)

The same Desk page is styled by `analyzer.css` plus five add-on sheets, imported in order at `Analyzer.jsx:23-28`:

- `desk.css` "refined", scoped `.an.dk`, own tokens (`--dk-r: 14px`, `--dk-shadow…`), comment at `desk.css:2-6` says it "settles the layout over analyzer.css, terminal.css and compact.css without !important".
- `desk2.css` second design (19 Nov), 85 lines.
- `desk3.css` third design "cockpit" (19 Nov), 442 lines, for 1280 px and wider.
- `desk4.css` fourth design, Kite layout (27 Nov), every rule starts `.an.dk.dk4`.
- `desk-one.css` one column (29 Nov), 12 lines.

Each generation was added over the previous one rather than replacing it. `desk.css` and `desk3.css` still define `.dk-range`, `.dk-range__bar`, `.dk-side` which no script uses (section 5); desk 4 does not remove them.

## 4. Measurements

### 4.1 Totals

| Measure | Value |
|---|---:|
| CSS files | 107 |
| Lines | 65,311 |
| Source bytes | 1,416,849 (admin 1,344,796; public + index 72,053) |
| Style rules (selector blocks, keyframe steps excluded) | 11,500 |
| Declarations | 36,069 |
| `!important` declarations | 254 (0.7% of declarations) |
| `@media` blocks | 528 |
| `@container` | 14 |
| `@keyframes` | 113 declarations, 112 distinct names; no name is defined in two files |
| `@supports`, `@page` | 2, 2 |
| `color-mix(` uses | 579 |
| `:has(` in selectors | 48 occurrences (44 selector groups) |
| Selector groups starting with `.adm` | 1,970 of 11,508 (17%) |
| Selector groups with an `#id` | 9 |
| Distinct class names appearing in selectors | 4,698 |
| Distinct custom properties declared | 256 (697 declarations) |
| Built admin chunk CSS | 990,259 B minified, 165,520 B gzip |
| Built main CSS | 64,645 B minified, 12,317 B gzip |

### 4.2 `!important`, top 15 files

| File | `!important` | declarations in file |
|---|---:|---:|
| `admin/stock/analyzer/analyzer.css` | 36 | 2525 |
| `admin/tradeai/tradeai.css` | 32 | 1169 |
| `admin/datepicker.css` | 28 | 285 |
| `admin/stock/trade/journal-charts.css` | 17 | 441 |
| `admin/stock/calendar-print/print-calendar.css` | 12 | 683 |
| `admin/stock/advisor/advisor.css` | 11 | 587 |
| `admin/dialog/dialog.css` | 10 | 103 |
| `admin/social/social.css` | 9 | 557 |
| `admin/stock/trade/day-print.css` | 9 | 187 |
| `admin/stock/chart/chart.css` | 7 | 357 |
| `styles/site.css` | 7 | 1855 |
| `admin/stock/analyzer/conn.css` | 6 | 106 |
| `admin/kundali/kundali.css` | 5 | 610 |
| `admin/stock/analyzer/board.css` | 5 | 324 |
| `admin/stock/trade/trade.css` | 5 | 1565 |

Reasonable uses exist: `prefs.css:99-101` (motion off must beat every animation), `privacy.css:7` (stars must hide text), print sheets. `datepicker.css`
(10% of its declarations) and `dialog.css` (10%) are the heavy proportional users: both fight with the global layers (the dialog is also restyled
in `soft-popups.css`).

### 4.3 The 40 most-repeated selectors (same text, different files)

Only 96 of 11,101 distinct selector texts occur in more than one file, and the highest is 7 files. So the layers do **not** mostly fight by repeating identical
selectors; they fight by *different selectors reaching the same element*, which exact-text counting cannot show (see 4.4 and 6.2). The top 40, as `files / total occurrences`:

| Files / total | Selector |
|---|---|
| 7 / 12 | `.adm` |
| 3 / 6 | `.adm .hm.hm--kite > .pj button` |
| 3 / 5 | `.adm .adm-btn` |
| 3 / 5 | `.adm .jp-chips > select` |
| 3 / 5 | `.adm .tm` |
| 3 / 4 | `.adm .adm-btn--sm` |
| 3 / 4 | `.adm .sv__ranges button` |
| 3 / 4 | `.adm .pc__toggles button` |
| 3 / 4 | `.adm .jp-chips > button` |
| 3 / 4 | `.tr-modal` |
| 3 / 4 | `.adm[data-desk="dark"]` |
| 3 / 3 | `.adm code` |
| 3 / 3 | `.adm .adm-user .adm-btn--ghost` |
| 3 / 3 | `.tr-toast` |
| 3 / 3 | `html` |
| 3 / 3 | `.jr` |
| 2 / 7 | `.adm .hm.hm--kite .hm-top` |
| 2 / 6 | `:root` |
| 2 / 5 | `.adm .hm.hm--kite .hm-cta` |
| 2 / 4 | `.tm` |
| 2 / 4 | `.tm .an-card` |
| 2 / 4 | `.tm .an__grid` |
| 2 / 4 | `.tm .sv--desk` |
| 2 / 3 | `.adm .adm-btn:hover:not(:disabled)` |
| 2 / 3 | `.adm .adm-btn:active:not(:disabled)` |
| 2 / 3 | `.adm .tm .adm-btn--sm` |
| 2 / 3 | `.adm .sr-views button` |
| 2 / 3 | `.adm .sv__tabs button` |
| 2 / 3 | `.adm .hm.hm--kite` |
| 2 / 3 | `.adm .hm.hm--kite .hm-cta__ico` |
| 2 / 3 | `.adm .tm .tm-tabs button::after` |
| 2 / 3 | `.an.dk .sv__ticker` |
| 2 / 3 | `.tm .an-card__head p` |
| 2 / 3 | `.tm .tr-tiles > div` |
| 2 / 3 | `.tm .bh-stats > div` |
| 2 / 3 | `.tm .an__disc` |
| 2 / 3 | `.tm .sv__ticker` |
| 2 / 3 | `.adm-people li` |
| 2 / 3 | `.adm-tip` |
| 2 / 3 | `.adm *` |

### 4.4 The 40 classes styled in the most files (the better measure of layers fighting)

Counting a class once per file in which it appears in any selector (state classes such as `.is-up` are shared on purpose):

`.adm` 62 files; `.is-down` 55; `.is-up` 55; `.is-on` 39; `.tm` 29; `.is-warn` 27; `.is-open` 25; `.adm-btn` 23; `.an-card` 22; `.is-num` 20; `.is-ok` 17;
`.is-bad` 15; `.wk-head` 13; `.wk-bar` 12; `.tm-page` 12; `.an` 11; `.is-short` 11; `.sv__ranges` 10; `.an-card__head` 10; `.is-long` 10; `.sv__ticker` 10; `.sv__tabs` 9; `.hm` 9;
`.ta-card` 9; `.is-now` 9; `.tm--bnav` 8; `.tm-top` 8; `.sr-card` 8; `.is-sel` 8; `.is-none` 8; `.wl` 8; `.dk` 7; `.sv__stats` 7; `.is-off` 7; `.is-good` 7; `.is-flat` 7; `.wl__list` 7;
`.an__grid` 7; `.wl__search` 7; `.sv__px` 7.

Reading it: `.adm-btn` is styled in 23 files and `.an-card` in 22. `.an-card` (the shared card) is defined in `analyzer.css:318` (`border-radius: var(--r-lg)`,
`padding: clamp(14px, 2.2vw, 22px)`) and then restyled by `kite.css:36` and `:81`, `polish.css:103` and `:110`, `smooth.css:22`, `:28`, `:129`, `:172`,
`kite-standard.css:101`, `:104`, `kite-pages.css:25`, `:31`, `:34`, `ux/look.css`, and in per-page files. 266 classes are styled in 3 or more files; 630 in 2 or more.

### 4.5 Media-query breakpoints

528 `@media` blocks. **95 distinct width/height expressions** are in use (`min-`/`max-` with `px`). The top by use:

`max-width 640px` 42; `max-width 760px` 42; `max-width 560px` 35; `max-width 900px` 20; `min-width 1280px` 18; `min-width 1100px` 11; `max-width 559.98px` 10;
`max-width 700px` 9; `max-width 420px` 9; `max-width 1100px` 9; `max-width 720px` 9; `max-width 1000px` 9; `max-width 860px` 8; `max-width 520px` 8;
`min-width 1101px` 8; `max-width 599px` 7; `min-width 760px` 7; `max-width 1099.98px` 7; `min-width 761px` 7; `min-width 1700px` 7.

Dropping the `.98px`/`+1px` boundary variants, the underlying breakpoint values are still roughly 45 distinct widths between 359 and 2400 px (for example 400, 420, 480, 520, 560, 600, 620, 640, 700, 720, 760, 820, 860, 880, 900, 940, 960, 980, 1000, 1080, 1100, 1180, 1200, 1280, 1360, 1500, 1600, 1700, 1760, 1900, 2000, 2200, 2300).
Heights: `max-height 700px` (3), `480px` (2), `640px`, `460px`, `520px`, `960px`, and `min-height 701px` (2). Non-size queries: `prefers-reduced-motion: reduce` 66,
`pointer: coarse` 19, `print` 7, `prefers-reduced-motion: no-preference` 4, `hover: none` 3 (+1 combined), one `max-height: 520px and orientation: landscape`.
No shared breakpoint token (CSS cannot read custom properties in `@media`, so there is no preprocessor or constants file either): the same 760 px edge is typed 42 times.

### 4.6 Hard-coded colours outside token definitions

637 colour literals in 231 distinct values sit in ordinary declarations (property not starting `--`); another 434 sit inside token definitions (where they belong). Top 15 files:

| File | Colour literals |
|---|---:|
| `admin/admin.css` | 65 |
| `admin/stock/calendar-print/print-calendar.css` | 63 (paper, intentional) |
| `admin/temple/temple.css` | 44 |
| `admin/stock/trade/day-print.css` | 28 (paper, intentional) |
| `admin/stock/trade/retrospective.css` | 20 |
| `admin/buttons.css` | 19 |
| `admin/hub.css` | 19 |
| `admin/stock/daypicks/day-picks.css` | 19 |
| `admin/stock/trade/trade.css` | 19 |
| `admin/stock/trade/stock-research.css` | 16 |
| `admin/smooth.css` | 15 |
| `admin/ux/soft-popups.css` | 14 |
| `styles/site.css` | 14 |
| `admin/ai.css` | 13 |
| `admin/stock/trade/journal-charts.css` | 13 |

The most repeated literals: `#fff` 83, `#000` 24, `#d9a93a` 18 (the gold of `home.css`), `#4caf50` 17 (Kite green, exactly `--up-bright`), `#387ed1` 15, `#df514c` 14 (Kite red, exactly `--down-candle`),
`rgba(0,0,0,.3)` 13, `#d99a00` 12, `#2e9e3a` 12, `rgba(0,0,0,.45)` 11. Many are shadows and backdrops (black alpha), but `#4caf50` and `#df514c` are already tokens and are re-typed 31 times,
and `#387ed1` (Kite's blue variant) and `#2e9e3a`, `#d2332d`, `#ef6c00`, `#b7791f`, `#d29922` are near-duplicates of `--up`, `--down`, `--warn`.

## 5. Possibly dead CSS (all suspected)

**Totals.** Of 4,698 distinct class names in selectors, 132 appear in no script (suspected dead) and 408 are possibly dynamic (prefix found in a template string). 4,158 appear as
whole tokens in scripts. 8 of the 132 are in fact dynamic: `.o-near-best`, `.o-never-paid`, `.o-gave-back`, `.o-loss-cut`, `.o-winner-to-loser`, `.o-kept-most`, `.o-scratch`,
`.o-unmeasured`, built by `` `o-${o.id}` `` at `stock/trade/Retrospective.jsx:151` and `:185`; they are false positives and are excluded below, leaving 124 real candidates (the 2-character prefix `o-` was not caught by my first filter).
Weaknesses of the method: class names composed by concatenation of more than one variable, class names set by the server in JSON, and names inside `classList`/`querySelector` strings assembled elsewhere would be missed in both directions.

Per-file totals (candidates / distinct classes / possibly-dynamic): `admin.css` 33/135/10; `site.css` 19/234/1; `expenses.css` 13/136/8; `analyzer.css` 11/434/41; `home.css` 9/143/5;
`kite-pages.css` 9/36/0; `stock-research.css` 0 real after excluding `.o-*` (8/122/5 before); `retrospective.css` 0 real (8/91/1 before); `trade.css` 7/304/40; `compact.css` 5/127/5;
`terminal.css` 5/112/3; `smooth.css` 4/41/2; `kite-standard.css` 4/69/0; `social.css` 3/96/5; `desk3.css` 3/40/1; `loans.css` 2/124/3; `desk.css` 2/46/0; `desk4.css` 2/97/0; `engine.css` 2/51/0;
`soft-buttons.css` 2/24/0; one each in `kite.css`, `polish.css`, `prefs.css`, `signin.css`, `brain.css`, `now.css`, `terminal/brandmark.css`, `scanner.css`, `tradeai.css`, `look.css`, `soft-popups.css`, `ux.css`, `index.css`. All other files: 0.

Candidates (file:line, first occurrence in a selector). Suspected, not verified by running the app:

**`admin/admin.css`** (33): `:106 .adm-notice`, `:111 .adm-notice__row`, `:117 .adm-notice__tag`, `:185 .adm-brand__logo`, `:193 .adm-brand__mid`, `:194 .adm-brand__short`, `:198 .adm-brand__full`,
`:353 .adm-card--login`, `:441 .adm-tile`, `:442 .adm-google`, `:647 .adm-sep`, `:665 .adm-tiles`, `:687 .adm-tile__body`, `:693 .adm-tile__t`, `:697 .adm-tile__d`, `:702 .adm-tile__s`,
`:718 .adm-tile__go`, `:748 .dash-hello`, `:756 .dash-hello__k`, `:764 .dash-hello__d`, `:769 .dash-chips`, `:810 .dash-quick`, `:825 .dash-feature`, `:853 .dash-feature--blue`,
`:857 .dash-feature--night`, `:868 .dash-feature__ico`, `:883 .dash-feature__body`, `:891 .dash-feature__k`, `:895 .dash-feature__t`, `:899 .dash-feature__d`, `:904 .dash-feature__go`,
`:922 .dash-cat`, `:955 .sr-jump`. Lines 441 to 955 are the previous dashboard (`adm-tile`, `dash-*`), replaced by `home.css`; roughly 500 lines.

**`styles/site.css`** (19): `:220 .shell--narrow`, `:228 .section--tight`, `:242 .hi-d`, `:306 .title-xl`, `:312 .title-md`, `:315 .title-sm`, `:1075 .hero__title--hi`, `:1083 .hero__sub`, `:1174 .whero`,
`:1178 .whero__row`, `:1189 .write-hero__cups`, `:1199 .write-hero__cup`, `:1203 .write-hero__cup--b`, `:1209 .write-hero__cup--a`, `:1504 .portrait__scrim`, `:1516 .portrait__name`,
`:1521 .portrait__role`, `:1529 .portrait__badge`, `:2388 .qband__q`.

**`admin/expenses/expenses.css`** (13): `:98 .ex-head`, `:156 .ex-split__row`, `:195 .ex-tiles`, `:200 .ex-tile`, `:232 .ex-tile--hero`, `:309 .ex-split__name`, `:344 .ex-chart__y`,
`:361 .ex-chart__grid`, `:473 .ex-split`, `:501 .ex-split__cats`, `:512 .ex-split__bar`, `:525 .ex-split__bar--thin`, `:747 .ex-head__acts`.

**`admin/stock/analyzer/analyzer.css`** (11): `:133 .sr-head`, `:204 .conn__row`, `:1535 .vd-hero`, `:1541 .vd-hero--bullish`, `:1545 .vd-hero--bearish`, `:1549 .vd-hero__row`,
`:1555 .vd-hero__stance`, `:1570 .vd-hero__score`, `:1580 .vd-hero__conv`, `:1608 .vd-calls`, `:2528 .an__theme`.

**`admin/home.css`** (9): `:29 .hm-hero`, `:58 .hm-hero__d`, `:65 .hm-hero__cta`, `:112 .hm-hero__art`, `:1263 .hm--panel`, `:1268 .hm-side`, `:1856 .hm-kundali--switch`, `:1865 .hm-switch`, `:1903 .hm-switch__err`.
(The token check found `hm-hero` in `Dashboard.jsx` as a different longer name; the exact tokens above are not in any script.)

**`admin/ux/kite-pages.css`** (9): `:25 .wk-card`, `.rs-card`, `.ix-card`, `.jr-card`, `.pp-card`, `.db-card`, `.st-card`, `.exp-card` (all on the one list at line 25), `:119 .kc-cal`.

**`admin/stock/trade/trade.css`** (7): `:444 .tr-card__head`, `:1086 .jr-file`, `:1125 .jr-two`, `:1130 .jr-eq`, `:1144 .jr-eq__line`, `:1155 .jr-eq__hit`, `:2209 .jp-imports`.

**`admin/stock/terminal/compact.css`** (5): `:32 .tm-brand__mark`, `:56 .tm-user__btn`, `:66 .tm-brand__name`, `:518 .jr-bdcard`, `:584 .conn__row`.

**`admin/stock/terminal/terminal.css`** (5): `:50 .tm-brand__mark`, `:215 .tm-user__btn`, `:235 .tm-menu`, `:248 .tm-menu__who`, `:467 .tm-brand__name`.

**`admin/smooth.css`** (4): `:245 .tm-menu`, `:245 .tm-palette`, `:248 .dlg__veil`, `:283 .jr-bar`.

**`admin/ux/kite-standard.css`** (4): `:25 .ta-card__head`, `:39 .nw-head`, `:78 .wk-cmd`, `:101 .wk-card`.

**`admin/social/social.css`** (3): `:23 .soc-head`, `:30 .soc-lead`, `:36 .soc-head__act`.

**`admin/stock/analyzer/desk3.css`** (3): `:152 .dk-side`, `:303 .dk-range`, `:313 .dk-range__bar`.

**Two each:** `admin/loans/loans.css` `:945 .lo-filebar`, `:968 .lo-summary`; `admin/stock/analyzer/desk.css` `:112 .dk-range`, `:142 .dk-range__bar`; `admin/stock/analyzer/desk4.css` `:814 .dk-towl`, `:841 .dk-side`;
`admin/stock/engine/engine.css` `:11 .eng-tabs`, `:38 .eng-grow`; `admin/ux/soft-buttons.css` `:178 .hm--panel`, `.hm-side`.

**One each:** `admin/kite.css:71 .tr-card__head`; `admin/polish.css:118 .tr-card__head`; `admin/prefs.css:90 .hm-box`; `admin/signin.css:235 .sg-wide`; `admin/stock/analyzer/brain.css:657 .ab-set__list`;
`admin/stock/now/now.css:24 .nw-head`; `admin/stock/terminal/brandmark.css:2 .tm-brand__mark--img` (the whole file is two rules and is imported at `terminal/TopBar.jsx:5`: dead file);
`admin/stock/trade/scanner.css:784 .sx-kb`; `admin/tradeai/tradeai.css:566 .tai-comp__hint`; `admin/ux/look.css:21 .eng-tabs`; `admin/ux/soft-popups.css:73 .tm-menu`; `admin/ux/ux.css:75 .tm-tab`; `src/index.css:10 .no-js`.

Cross-checked by hand (grep for the whole word in `*.js`/`*.jsx`): `tm-menu`, `tm-tab`, `dash-feature`, `adm-tile`, `wk-card`, `tr-card__head`, `dk-side`, `ex-tile`, `vd-hero`, `soc-head`, `eng-tabs` each appear only in CSS files.
`hm-hero` appears in `Dashboard.jsx`, so the hero family at `home.css:29-112` needs a second look (my token check found other `hm-hero…` names there, not `hm-hero__d`/`__cta`/`__art`).

## 6. Observations for later phases

### 6.1 Layers and order

1. **Verified. Fourteen global sheets all claim to be last.** See 3.1. Order is fixed only by the order of the import lines at `AdminApp.jsx:54-74`. A new person adding a sheet cannot tell where it must go. A reordering of two lines changes the look (for example `kite.css` before `polish.css` would bring the glass headers back).
2. **Verified. Later layers override earlier ones property by property, so the earlier rules are partly dead.** `polish.css:28-34` makes the header glass (`background: color-mix(...78%, transparent)`, `backdrop-filter: blur(16px) saturate(1.4)`); `kite.css:28-34` re-selects the identical selector `.adm .adm-head, .adm .tm .tm-top` and sets `backdrop-filter: none` and a solid surface. `polish.css:15-22` paints a fixed radial glow; `kite.css:20-24` resets the background and `background-attachment: scroll`. `smooth.css:28-30` sets card radius `max(var(--r,0px),10px)` and `buttons.css:25` sets `999px` pills; `soft-buttons.css:12` sets 9px, `kite-standard.css:101-104` 6px. The user-visible result is whatever the last matching rule says; the earlier values are shipped to every browser and then discarded.
3. **Verified. The Kite redesign was layered on top instead of replacing the older design.** `home.css` (1,927 lines) plus `home-kite.css` (621 lines, selectors begin `.adm .hm.hm--kite` "which also lifts it over the older layers", header lines 8-9); `desk.css`..`desk4.css`; `advisor.css` plus `advisor-kite.css`; `expenses.css` plus `expenses-kite.css`; `hub.css` plus `gate-kite.css`. About 3,000 lines of the older home, and about 500 lines in `admin.css:441-955` (old dashboard tiles), are suspected unreachable (section 5).
4. **Verified. The specificity race.** 1,970 selector groups begin `.adm`; 44 use `:has()`; the pages sheet `kite-pages.css:25` writes a 15-item `[data-view=…]` list 12 times (lines 25 to 156) because it has to beat each page's own sheet. A page added later must be added to each of those lists. The `:where()` trick (zero specificity) is used in `kite.css`, `polish.css`, `smooth.css`, `ux.css` and `fit.css` to let page sheets win again; both directions are used in the same layers.
5. **Suspected. The public site's sheet leaks into the private area.** `site.css` is in the main bundle and its `:root`, `html` (`site.css:110`), `body` (`:120`, `:135`) rules apply to `/vdesk` too (the private area is a child of the same document). `.adm` redefines the tokens but not `html`/`body` rules such as `scroll-behavior`, font smoothing, selection colour. `site.css:2756` onward is a "compact layer" with `:root { --nav-h: 64px; --gutter … }`. `ux.css:29-31` and `:32-36` add `html:has(.adm)` rules (scroll padding, smooth scrolling), so the private area also changes the shared `html` element (read, not run).

### 6.2 Tokens to unify

6. **Verified. One token source is needed, and the current split is: colours in `analyzer.css`, type in `admin.css`, spacing in `ux.css` (unused), radius in `kite.css`, easing in `smooth.css` and `ux.css` and `soft-popups.css`, accent in `prefs.css`.** The colour tokens of the whole private area live in the Desk's sheet (`analyzer.css:19-85`) which is imported by four unrelated pages, so the file is loaded because the Desk imports it, not because it is "the tokens file". A single `tokens.css` imported first from `AdminApp.jsx` would hold: palette (light, dark, up/down/warn families), the `--t-*` ladder, `--sp-*` (used for real this time), `--r-*`, one set of easing curves, z-index scale, breakpoints as documentation, and `--tm-top` as a single computed value.
7. **Verified. Duplicate and conflicting tokens.** Two easings named `--ease` (`site.css:32` and `smooth.css:11`), plus `--ux-ease`, `--dk-ease`, `--soft-spring`; two `--r` families (`site.css:39`, `kite.css:17`); three `--dk-r` values; `--paper` for dark in two values (`analyzer.css:61`, `terminal.css:23`); the outcome palette `--o-*`/`--oc` copied word for word in `retrospective.css` and `stock-research.css`; `--tm-top` hand-maintained in 12 declarations.
8. **Verified. Token that is read and not defined**: `--t-body` (`academy.css:29`, `:93`, `ai-asks.css:39`); **tokens defined and never used**: `--sp-1`..`--sp-8`, `--ux-ease-io`, `--ux-d3`, `--soft-out`, `--gold` (the last is the public site's).
9. **Verified. Re-typed token values.** `#4caf50` (= `--up-bright`) 17 times, `#df514c` (= `--down-candle`) 14 times, `#fff` 83 times; plus near-duplicates `#387ed1`, `#2e9e3a`, `#d2332d`, `#ef6c00`. Moving these to tokens makes a palette change one edit.
10. **Verified. 201 distinct `font-size` values and 69 distinct `border-radius` values.** The ladder exists (2,118 declarations use it) but 320 declarations use other relative units and 82 use px; a lint rule could enforce the ladder.
11. **Verified. 95 distinct width/height breakpoint expressions, about 45 truly different widths, with `.98px` vs `+1px` variants of the same boundary**. Standardise on four or five (for example 480, 760, 1100, 1280) and write one boundary style.

### 6.3 Bundle cost

12. **Verified. The private area's CSS is 990 KB minified (165 KB gzip), one chunk, loaded on first entry to `/vdesk`.** (`build/static/css/771.c850c25d.chunk.css`.) The only `lazy()` in `src/` is at `App.js:18`, so a user who only opens the login page still downloads every workspace's styles. Splitting by route (lazy-load the workspaces) would let each page's sheet load on demand, but order would then become part of the contract: the global layers would have to be in the first chunk and the page sheets after them, which reverses today's order (page sheets first, global layers after, section 3.1). That reversal changes which rule wins, so it needs a visual regression pass first.
13. **Suspected. Dead weight of roughly 1,000 to 1,500 lines.** The 124 dead class candidates cluster in `admin.css:441-955` (old dashboard, about 500 lines), `analyzer.css:1535-1620` (`vd-hero`), `expenses.css` (the `ex-tile`/`ex-split` family), `home.css` hero and switch blocks, and the Desk generations 1 to 3 (`.dk-range`, `.dk-side`). Page sheets 1 to 3 of the Desk (about 1,100 lines) are largely overridden by `desk4.css` (suspected; needs a rule-by-rule check against the `dk4` markup).
14. **Verified. `src/admin/stock/terminal/brandmark.css`** is imported (`terminal/TopBar.jsx:5`) but its only class `.tm-brand__mark--img` is used nowhere (grep of `src/` finds it only in this file). The brand memory says the Hanuman logo left the headers.
15. **Verified. Duplicated class definitions across layers** (examples with `path:line`): `.tm-brand__mark` at `compact.css:32` and `terminal.css:50`; `.tm-user__btn` at `compact.css:56` and `terminal.css:215`; `.dk-range` at `desk.css:112` and `desk3.css:303`; `.dk-side` at `desk3.css:152` and `desk4.css:841`; `.tr-toast` in `trade.css`, `smooth.css:55-109` and `ux.css`/`soft-popups.css`; the `adm-btn` hover and active rules at `buttons.css`, `smooth.css:189-195`, `soft-buttons.css`; `.tr-modal` in three files.

### 6.4 Quality and risk

16. **Verified. `!important` is used 254 times**, concentrated in `analyzer.css` (36), `tradeai.css` (32), `datepicker.css` (28 of 285 declarations). Most outside `prefs.css:99-101`/`privacy.css` are escape hatches from the layering problem in 6.1.
17. **Verified. Intended-colourless paper sheets** (`print-calendar.css`, `day-print.css`: 91 hard-coded colours) are correct to use literals (html2canvas draws them; headers say so at `day-print.css:2-3` and `print-calendar.css:2-4`). A token source should exclude them explicitly.
18. **Verified. `datepicker.css` header says "Colours come from the site's tokens"** (`datepicker.css:2-4`): in the private area the tokens are the `.adm` ones, but its ancestors depend on `.adm`; a picker mounted in a portal outside `.adm` would use the public ivory palette (suspected).
19. **Suspected. Dark mode relies on a single attribute `data-desk="dark"` set by `theme.js:26` only when users > 0 (the first subscriber).** Pages that call `useDeskTheme` set it; a page that never mounts such a hook would render the light theme even if the saved choice is dark (read from `theme.js:12-27`, not run).
20. **Verified. `[data-density="comfortable"]` is referenced in CSS** (`kite-standard.css:101`, `:104`, `kite-pages.css:34`) and is handled by the `:not(...)` form, while `prefs.js:24` defaults to `"compact"` and `prefs.css` has rules only for `compact`; the "comfortable" value is "no attribute match", i.e. the default for anyone who selects it (as `prefs.css` header lines 13-14 describes). This works, but density is encoded by negation in some files and by `[data-density="compact"]` in others.

### 6.5 What a single design-token source would need

- One file imported first (before page sheets, which ES order would give it) holding: the light and dark palettes (today `analyzer.css:19-85`), the accent overrides (today `prefs.css`), the `--t-*` ladder (`admin.css:19-28`), `--f-ui`, the radius scale (`--r-1..4`: 3, 4, 6, 8, 10, 12, 99), the spacing scale `--sp-*` actually used, one easing set and durations, a z-index scale (38 distinct values today), a semantic layer (`--surface-card`, `--text-muted`) that pages use instead of raw `--ink-3`, and tokens for the paper sheets.
- A rule that the public site's `:root` tokens and the private area's tokens never share a name (rename the public ones `--site-*`), or that public tokens live on `[data-theme]` wrappers only. Today the same names (`--paper`, `--ink`, `--accent`, `--r`, `--ease`) are redefined with different values.
- A build or lint step: forbid raw colour literals and px font sizes outside the paper sheets; unused-token and undefined-token check (finds `--sp-*`, `--t-body` today); duplicate-selector report by file.
- A decision about the layers: fold `polish.css`, `smooth.css`, `kite.css`, `look.css`, `kite-standard.css`, `soft-*.css`, `kite-pages.css` into the base sheets they override (`admin.css`, `buttons.css`, `analyzer.css`) and delete values that lose, so that the Kite look is the base and not an overlay. The header of `kite.css:14-15` ("Delete this file ... to bring back the softer look") describes it as removable, but nothing could be removed without bringing back the glass and glow of `polish.css` and `smooth.css`.
- Order inside the single admin chunk would need a documented contract, for example CSS `@layer reset, tokens, base, page, override` declared once at the top, which would remove the need for `:where()`, `.adm` prefix inflation and 15-value `[data-view]` lists. Only 2 `@supports` and no `@layer` exist today (counted `@layer`: 0).

### 6.6 AI controls and settings screens in this scope

(g) The CSS holds no behaviour. The settings-related sheets are `ai.css` (AI strategist settings page, `AiSettings.jsx`), `ai-asks.css` (the Allow-once AI popup), `prefs.css` (Customize: accent, density, motion), `privacy.css` (hide amounts), `engine.css` (AI Engine page), `brain.css` (AI Live and AI Research buttons), `review.css` (AI review panels), `tradeai.css` (chat). The controls themselves are covered by other readers.

### 6.7 What I could not do or did not understand

- I did not read all 65,000 lines; sections 3 and 6 rest on headers, opening blocks and measurements.
- The dead-class method cannot see class names assembled from two variables or sent by the server; 408 "possibly dynamic" classes were not checked one by one.
- I did not run the app, so statements about which rule visually wins (6.1 items 1, 2) come from import order and selector reading (specificity ties go to the later file); nothing was observed in a browser.
- I did not trace which `.adm` ancestors portalled components use (6.4 items 18, 19 are suspected).
