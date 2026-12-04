# Phase 2: audit and removal list (for sign-off)

Date: 3 December 2026. Nothing in the application was changed or deleted in this phase. This document asks for your sign-off; the removals happen only after it.

**Status (3 December 2026, evening):** signed off "as recommended" and carried out the same day. What was removed, what was kept and why, the measurements and the test results are in **section 10**. B11 is still open. Sections 1 to 9 are left as written for the sign-off. Where the work showed a number in them to be wrong, section 10.2 corrects it.

The full machine-made lists (every file, line and rule) are in `21a-phase-2-evidence.md`. The scripts that made them are in `docs/architecture/audit-tools/`, so every number here can be made again.

## 1. The short version

1. **Very little of the code is dead.** No whole file is unused and no stylesheet is unloaded. Unreachable script code is about 420 lines out of 158,500 (0.3%). Unused style rules are about 1,860 lines out of 65,400 (2.8%).
2. **Removing the dead code is right, but it will not make the site noticeably faster.** The weight is in live code: everything private loads as one bundle, and several engines answer the same question. Those are the subjects of phases 3, 4 and 7, not of a clean-up.
3. **The real waste is repetition.** The same small helper is written out up to 93 times, in up to 11 slightly different versions. Indicators, session times, trading costs and AI model handling each exist in several copies that have already drifted apart. This is where wrong or inconsistent numbers come from.
4. **27 server routes are called by no page**, one of them a route that places a real sell order.
5. **13 of the 27 declared packages are never imported.**
6. **Many screens ask the server for the same thing more than once**, and hidden tabs keep asking.

What I need from you is in section 9: one yes or no for group A, and a yes or no for each of the eleven lines in group B.

## 2. How the audit was done

| Question | Method | Covered |
|---|---|---|
| Is any file unused? | Followed every import from the nine entry files (site, server, build and deploy scripts) | 747 script files, 107 stylesheets |
| Is any code inside a file unreachable? | For each file, followed uses from what other files import | 525 production files |
| Is any export or method unused? | Import and name matching across production and test code | 1,735 class methods, every export |
| Does any page call each server route? | Compared all 483 routes with every address the browser code builds | 483 routes |
| Is any style rule unused? | Compared 4,698 class names with every script, template and test | 107 stylesheets |
| Is any picture, font or package unused? | Searched every file for each name; checked each package for an import | `public/`, both `package.json` files |
| Is logic repeated? | Compared every top-level function body after removing spaces and comments | all script files |
| Are requests repeated? | Listed every server address by the files that read it; added the timer findings from the 24 phase 1 reports | all browser code |

Every candidate in group A and group B below was then checked by hand (a second search, and reading the code around it). Section 8 lists what the scripts flagged wrongly, and what they cannot see.

Privacy: the scripts read source code only. They skip `server/data/` and never open an `.env` file.

## 3. Removal list

Each line has an ID so you can approve or refuse it by name.

### Group A: safe to remove (nothing a user sees or the server does will change)

| ID | What | Where | Why it is dead | Size |
|---|---|---|---|---|
| A1 | The old Desk watchlist: `WatchRow`, `ORDERS`, `Lists` and the default `Watchlist` component | `src/admin/stock/analyzer/Watchlist.jsx:116-236` and `:243-294` | The watchlist moved to its own page on 29 November. Only `SymbolSearch` and `notAutofill` from this file are still imported (`Analyzer.jsx:16`, `WatchlistPage.jsx:24`) | 166 lines |
| A2 | Styles of the old Desk watchlist (`wl__*` rules) | 9 stylesheets, mainly `analyzer/analyzer.css` (158 lines), `analyzer/desk4.css` (42), `analyzer/desk.css` (34), `ux/kite-standard.css` (23) | Only A1 uses these class names | 285 lines |
| A3 | The old full-width goal strip (`variant="strip"`) and its styles | `src/admin/stock/trade/DailyGoal.jsx:231-287`; `.dg-banner*` in `trade/goal.css` | The goal alert became a toast on 24 November. The only caller passes no variant (`StockReport.jsx:297`); only four tests still ask for the strip | 57 lines of script, 69 of styles, 4 tests |
| A4 | Two unused animation helpers on the public site: `ClipReveal`, `Tilt` | `src/components/ui/motion.jsx:120-175`, `:300-336` | No file imports them | 93 lines |
| A5 | Two unused icons: `IconGlobe`, `IconClock` | `src/admin/icons.jsx:31`, `:62` | No file imports them | 12 lines |
| A6 | 23 small leftovers on the server and 2 in the browser: unused copies of helpers (`dateOf` in five files, `r1` in three, `r2`, `num`, `istDate`, `list`, `ordinal`, `minOf`, `short`) and unused constants (`SQUARE`, `SQUARE_OFF`, `EXIT`, `HNAME`, `HEADINGS`, `IST`, `tIndex`, `seasonOf`, `COLOR`, `useFlights`) | Listed with file and line in the evidence file, section 1 | Defined, never used | 35 lines |
| A7 | Five imports or counters that are set and never read | `SoftToast.jsx:13`, `ux/SnackHost.jsx:27`, `server/ai/decision.js:18`, `server/ai/tradeai.js:36`, `server/horizon.js:26` | Written, never read | 5 lines |
| A8 | Four methods nothing calls: `Ensemble._lead`, `Ensemble.record`, `SpendGuard.ownerAuto`, `PaperService.isOn` | `server/ai/ensemble.js:330`, `:815`; `server/ai/spend.js:150`; `server/paper/service.js:161` | Nothing calls them (searched the code and the tests) | 14 lines |
| A9 | Two branches that can never show: the `legacyUser` header in the shell, and the `note` message in the AI-asks popup | `src/admin/Shell.jsx:55, 97-125`; `src/admin/AiAsks.jsx:19, 38, 51-59, 95-99` | No caller passes `legacyUser`; `note` is only ever set to an empty text | about 45 lines |
| A10 | Needless export lines: five duplicate default exports and four stray re-exports | `brand.js:14`, `KnowledgeBase.jsx:125`, `KnowledgeChecks.jsx:71`, `LiveScanner.jsx:588`, `SetupLab.jsx:147`, `AutopilotPanel.jsx:388`, `Playbook.jsx:228`, `Proposals.jsx:105`, `loans/Upload.jsx:24` | Every importer uses the other form | 9 lines |
| A11 | 275 style rules whose class names no script mentions | 31 stylesheets; the largest are `admin.css` (386 lines: the old home tiles, feature cards and sign-in card), `expenses/expenses.css` (179), `styles/site.css` (149), `home.css` (134), `analyzer/analyzer.css` (95), `terminal/terminal.css` (76). Every rule with its line numbers is in the evidence file, section 7 | Left behind by earlier redesigns | 1,503 lines, about 33 KB |
| A12 | 13 packages no file imports: `@emotion/react`, `@emotion/styled`, `@google/generative-ai`, `@mui/icons-material`, `@mui/material`, `@tanstack/react-query`, `axios`, `dompurify`, `drizzle-orm`, `rate-limiter-flexible`, `react-helmet`, `web-vitals`, `@testing-library/jest-dom` | root `package.json` | No import anywhere; the server's own packages are all used | about 41 MB on disk, more with what they pull in |
| A13 | One unused picture: `drishti-32.png` | `public/drishti-32.png` | Nothing refers to it (the 192, 512 and touch-icon sizes are the ones in use) | 2 KB |
| A14 | Three entries that match no route | `server/live.js:74-76` | The real routes are under `/api/admin/settings`, which is already listed | 3 lines |

Notes on group A:

- A11 touches two personal modules (Expenses, Loans) and the public site. These are leftover style rules, not features; nothing on those pages changes. Say so if you would rather I leave those three files alone.
- A6 includes one unused constant in the Loans server code (`server/loan-schedule.js:329`), and A10 one re-export line in `loans/Upload.jsx`. Same point: leftovers, not features.
- A12 does not change what a browser downloads, because these packages were never bundled. It shortens the install step of every deploy.
- A3 removes four tests that only test the strip. The two tests of the toast stay.

### Group B: needs your yes or no, line by line

These change something that exists today, even if nothing uses it.

| ID | What | Where | Why it is in question | My recommendation |
|---|---|---|---|---|
| B1 | A route that places a real sell order for a holding, with no button anywhere | `POST /api/admin/trading/sell-holding` (`server/trading/routes.js:70`), `TradingService.sellHolding` (`server/trading/service.js:985-1004`), three test cases | Holdings are sold through the ordinary ticket (the app's own manual says so). An order route no screen uses is one more way to send an order | **Remove** |
| B2 | The old one-request journal upload | `POST /api/admin/trading/journal/import` (`server/trading/routes.js:349`), two tests | Replaced by the chunked upload the Journal uses | **Remove** |
| B3 | 20 read-only routes no page calls | Evidence file, section 6. Examples: `market/strategies`, `market/scan`, `market/replay/:symbol`, `market/behaviour` (the list), `market/consensus`, `market/morning`, `market/open-forecast` (the three board forms), `market/delivery/:symbol`, `market/setup/stock/:symbol`, `social/symbol/:symbol`, `robot/history`, `analysis/snapshots`, `trading/funds`, `trading/holdings`, `trading/trades`, `trading/discipline/watch`, `tradeai/activity`, `flight/days`, `academy/links`, `temple/audio` | Each is a door that must be guarded, tested and kept in step, for no user. The services behind them stay, because pages reach them through other routes | **Remove**, together with the five thin methods only these routes use (`market.scan`, `market.strategies`, `flight.days`, `Temple.audioPath`, the Academy service's `links`). The last two routes sit in personal modules (Mandir, Academy): they are unused doors, not features |
| B4 | Five maintenance routes with no button | `PUT scanner/settings` (`app.js:1613`), `POST robot/reset-rules` (`robot/routes.js:43`), `POST market/delivery/refresh` (`app.js:1844`), `POST flight/sync` (`app.js:1419`), `GET system/memory` (`app.js:1831`) | They do useful things (the scanner's AI mode can only be changed through the first one) but nothing on screen reaches them | **Keep**, and give each a control in phase 6 |
| B5 | The empty "Personal Access" page | `src/admin/PersonalAccess.jsx`, route at `AdminApp.jsx:262` | A placeholder with no link to it and no content | **Remove**, unless you still plan to use it |
| B6 | The Analytics settings page has no tile or link | `src/admin/AnalyticsSettings.jsx`, `/vdesk/analytics` | It works, but can only be reached by typing the address | **Keep**, and link it in phase 6 |
| B7 | The "Value investor" row in the direction call | `server/market/direction.js:217` | Always shown as "n/a" with weight 0 (`trade/Direction.jsx:54-58`); it can never count | **Remove the row** until company financials exist |
| B8 | A setting that does nothing: Trade Analysis `auto` | `server/analysis/service.js:97, 102, 586` | The server still accepts and stores it; nothing reads it (the code comment says "the old switch is ignored") | **Remove the setting**. Behaviour stays as it is: every day is saved by itself |
| B9 | The original 3.5 MB logo artwork is published on every deploy | `public/logo/PanchmukhiHanuman_logo.png` | Only the 192-pixel copy is used (`temple/TempleCard.jsx`). The original is more than half of everything in `public/` (6.5 MB) | **Move it out of `public/`** into a folder the build does not publish. The artwork is kept |
| B10 | Hosting files for other kinds of host | `public/.htaccess`, `public/_headers`, `public/_redirects` | The site runs on nginx and Node, which ignore all three | **Remove** if the site stays on the VPS |
| B11 | Link-preview pictures for the private pages | `public/img/og/*.png` (22 pictures, 1.6 MB), `server/previews.js`, `scripts/og-images.js` | They make a shared `/vdesk` link look good in a chat app. The cost: 22 pictures named after the private pages sit in a public folder | **Your call.** Privacy says remove; convenience says keep |

### Group C: looked at, not proposed for removal

| What | Size (browser code and styles) | Why it stays |
|---|---|---|
| Loans | 3,842 + 1,667 lines | Personal module. Agreed at the start of phase 2: audit and report only |
| Expenses | 1,802 + 1,897 lines | Same |
| Market Academy | 2,083 + 1,192 lines | Same |
| Kundali | 1,285 + 1,082 lines | Same |
| Mandir | 829 + 682 lines | Same |
| The public site | not counted | Out of scope except where it shares code |

These five modules are about 9,800 lines of script and 6,500 lines of styles, and today every one of them is downloaded by anyone who opens any private page. My proposal is not to remove them but to load each only when it is opened. That belongs to phase 7 and gives the trading pages the benefit of a removal without losing anything.

## 4. Repeated logic (a merge list, not a removal list)

Nothing here is dead. Each row is the same job done in several places. I am not proposing to merge them in phase 2, for one reason: the copies are no longer identical, so merging them changes numbers on screen. That must be done in phase 3, with a test that shows the before and after.

| ID | What is repeated | Evidence | Why it matters |
|---|---|---|---|
| D1 | Small helpers | 71 helpers are identical in three or more files (497 spare copies). 57 helper names have several different bodies: `num` 93 copies in 8 versions, `r2` 82 in 6, `istDate` 42 in 4, `clamp` 35 in 7, `tone` 29 in 11 | Two screens can round, colour or date the same value differently |
| D2 | Indicators | RSI in five server files and one browser file; EMA in four and one; VWAP and floor pivots in at least four each. A flat price series gives RSI 50 in one copy and 100 in another | The chart, the scanner and the exit coach can disagree about the same stock |
| D3 | Session times | Market-hours tests in four server places and three browser places. "Last entry" is 14:30, 14:45 or 15:00 depending on the file. Square-off time is resolved in four places | With the closing-session rule of 7 December still unconfirmed, a time change has to be made in roughly ten places. This is the riskiest repeat |
| D4 | Forecast machinery | The equation solver in five files, the normal curve in three (two different approximations), the calibration curve in two, the nightly "forecast, then learn" routine in three, the five-minute sweep in four | A fix in one engine does not reach the others |
| D5 | Costs and wins | Six backtests use five different cost assumptions (from 0.05% a leg to 0.3% a trade). Three models of intraday charges. A "win" is counted before charges in one place and after in the others | Records from different pages cannot be compared |
| D6 | Trade plans | At least seven recipes give different stops for the same stock on the same day | A trader cannot tell which stop the system stands behind |
| D7 | AI plumbing | Seven lists of model choices, ten "try each model in turn" loops with different stopping rules, six caches, timeouts set in five places | Phase 5 (one AI engine) replaces all of these |
| D8 | Server plumbing | 17 near-identical route wrappers, four "start a job" copies, three event-stream writers, two rate limiters, two chunked-upload implementations, two holiday services | Size and drift |
| D9 | Browser arithmetic that the server also does | Open profit and loss (three places), risk room (browser and server give two numbers for the same limit), the collect-profit rule (browser and server differ), order-ticket checks | The server's answer is the true one; the browser's copy can show something else |
| D10 | Display pieces | Three chart kits with two `Donut` and two `Spark` components; two calendars of the same days on the Journal overview; five Desk stylesheets from five redesigns that override one another | Size, and a change that has to be made several times |

## 5. Repeated requests to the server

None of these is wrong; each costs requests to the server and, behind it, to Zerodha, which allows about three a second. The fixes belong to phase 7. Listed by how much they cost.

| ID | What happens | Evidence | Proposed fix |
|---|---|---|---|
| P1 | Hidden parts keep asking | The Research page keeps six sections mounted and polling while one is shown (`Research.jsx:377`); folded sections on `/vdesk` keep polling | A hidden or folded part stops asking |
| P2 | The Desk asks six times for one stock | Six forecast cards, each with its own address and a 20 to 60 second timer, plus live events; on the server the consensus recomputes the forecaster about three times per stock per bar | One combined read per stock, pushed when it changes |
| P3 | Prices arrive twice | `/vdesk` requests quotes for up to 90 symbols every 10 seconds while the tick stream delivers the same prices | Use the stream; poll only when it is down |
| P4 | The verdict is asked every 2 seconds | `useVerdict` during market hours | Push on change |
| P5 | The same address from several places | `/market/status` from six files (the Watchlist asks with every 5-second read), `/market/search` from five, `/market/context` and `/market/quotes` from four each | One shared reader per address |
| P6 | The same read twice | `/analysis/retro` with the same address by the exit table and by its insights, every 60 seconds each; `ai/spend` by two cards every 30 seconds; the daily goal by three readers | Share one read |
| P7 | The home page | About 20 reads a minute for a superadmin before the first-sight panel; four separate chart requests a minute for the small index charts | Batch, and stop when hidden (P1) |
| P8 | The account | The whole summary every 10 seconds although positions already stream; Zerodha's trades read on four different paths; placing an order makes up to five Zerodha reads first | Read only what the stream lacks; reuse one read |
| P9 | A request per keystroke | The order ticket's quote (`OrderTicket.jsx:59-71`), the robot's Level book search (`Robot.jsx:722`) | Wait until typing pauses |
| P10 | Asking faster than the answer changes | Trade setup every 15 seconds (the server updates every two minutes); the option chain every 60 seconds with the market shut (the server keeps it ten minutes) | Match the timer to the source |
| P11 | Work with nobody watching | The live watchers check 25 services every 2.5 seconds even when no page is connected (`server/live.js:156-169`) | Pause with zero listeners |
| P12 | A second stream | The Live board opens its own event stream beside the shared live channel (`LiveBoard.jsx:487`) | Use the shared one |

## 6. Features in question

You asked for features that add no value for a trader. I can only judge this from the code: I did not open the stored records, so I do not know which pages you actually use. Each line below is therefore a question for you, with my recommendation. **None of these is removed in phase 2.** Each goes to the phase named in the last column, where you decide with the evidence in front of you.

### Several answers to one question

| ID | Feature | The doubt | Recommendation | Phase |
|---|---|---|---|---|
| F1 | Up to seven direction calls for one stock (forecaster, evidence, consensus, refiner, live call, direction lenses, verdict) | They share the same bars and feed each other, so agreement between them is weaker evidence than it looks. A trader sees up to four up/down probabilities for the same bar | One headline call with its measured record; the rest become its inputs, shown on request | 3, 4 |
| F2 | Three to four "what to trade today" lists (Top 10, Stocks of the Day, live scanner, Advisor) | Different stock universes and scores; nothing says which has proved best | Score all on one basis, lead with the best, fold the others in | 3, 4 |
| F3 | Seven or more trade-plan recipes | A different stop from each, for the same stock and day | One plan, chosen by measured result | 3 |
| F4 | Five morning and opening calls | Chained and overlapping; the morning half hour is the noisiest of the day | One opening view | 3, 4 |

### A number with no measured record behind it

| ID | Feature | The doubt | Recommendation | Phase |
|---|---|---|---|---|
| F5 | Hand-weighted scores: journal health score, execution score, exit-coach points, Desk radar (40/35/25), direction confidence, the chart's "Strong buy" gauge | The weights were chosen by hand and never tested against outcomes, yet they read as precise | Measure each in the backtest harness; show the record or drop the number | 3 |
| F6 | The 40 techniques and 109 knowledge topics | Textbook rules. The code's own proof gates switch most of them off; a reader may assume each one works | Show only the ones that pass, with their record | 3 |
| F7 | Social mood as a forecast input | A keyword count that enters pre-market scoring with a fixed weight; nothing measures whether it has predicted a move | Measure; keep as news, drop the weight if unproven | 3 |
| F8 | "Graduation" of the robot's predictor and Level Book | Short test runs and many parameters; passing by luck is possible | Stricter test, honest wording | 3 |

### Statistics from too few examples

| ID | Feature | The doubt | Recommendation | Phase |
|---|---|---|---|---|
| F9 | Seasonality grids, election-year and day-of-week tables, monthly index projections | At most about 10 to 30 independent examples each | Keep as background on the Indices page with a plain warning; take them off decision screens | 4 |
| F10 | Sharpe, Sortino and Calmar on a few weeks of trading days | Very noisy below a year | Show only above a minimum history, with the range of doubt | 3 |
| F11 | Order-book lean for the next 30 seconds | The panel's own note says it is too short to trade after costs | Keep the pressure figure; drop the call | 4 |

### Builder's tools on a trader's page

| ID | Feature | The doubt | Recommendation | Phase |
|---|---|---|---|---|
| F12 | "How the forecasts did", the Autopilot panel, the knowledge-base toggle, model pickers on each AI panel | For tuning the system, not for choosing a trade; they load and poll with the page | Move behind one settings or diagnostics door | 5, 6 |
| F13 | The same figures three times on the Now page; the same destinations reachable four ways on `/vdesk`; the same data exported four ways from the Journal | Screen space and attention | One place each | 4 |

### Not about trading

| ID | Feature | The doubt | Recommendation | Phase |
|---|---|---|---|---|
| F14 | The Mandir player and the mantra line inside the trading terminal | A media player and a channel mounted on every private page | Your choice entirely. If kept, load it only where it is used | 7 |
| F15 | Six world clocks and a time-zone converter in the terminal; the printable calendar back to 2014 | Marginal for intraday trading | Keep, load on demand | 7 |
| F16 | The picture captcha with proof of work on e-mail sign-in | The door is already limited to listed people, with rate limits and lockouts | Keep until phase 8 reviews sign-in as a whole | 8 |
| F17 | Demo mode (five made-up stocks) | No use once Zerodha is connected, and made-up prices must never be mistaken for real ones | Keep for tests only; make sure it cannot show on the live site | 8 |
| F18 | 24 reminder sentences on the collect-profit card; the typed-out animation of TradeAI answers | Repetition wears off; the animation delays reading by up to 1.8 seconds | Fewer sentences; make the animation optional | 4 |

A better way to settle these than my judgement: count page and tab opens on the server for two weeks (a small counter, stored with your other records, sent nowhere). Then the decision rests on what is actually used. I can add this as the first step of phase 4 if you want it.

## 7. What changes if you approve, and how it will be checked

Expected effect of group A plus my recommendations in group B:

| Measure | Now | After | Note |
|---|---|---|---|
| Unreachable script code | about 420 lines | 0 | 0.3% of production script code |
| Unused style rules | about 1,860 lines (about 40 KB) | 0 | 2.8% of all styles; the stylesheet is 990 KB before compression |
| Server routes | 483 | 461 | 22 fewer doors, one of them an order route |
| Declared packages (root) | 27 | 14 | Install on each deploy gets shorter; browser download unchanged |
| `public/` folder | 6.5 MB | 3.0 MB | If B9 is approved |
| Private bundle (script) | 2.85 MB | expect about 2.84 MB | Dead code is a small share; I will report the measured figure, not this estimate |

So the honest expectation is: cleaner code, fewer doors, a faster install, and no visible speed change. The speed work is phase 7.

Order of work and checks, once you sign off:

1. Remove code first (A1, A3 to A10, A14, approved B lines), then run the style scan again. Some rules only become removable once the code using them is gone (A2 was found this way).
2. Remove styles (A2, A11) file by file.
3. Remove packages and files (A12, A13, approved B9 to B11).

After each step:

- Server tests: 1,087 pass today; the same must pass, less the tests removed with B1 and B2.
- Browser tests: at the last run all passed except two in `TradingDays.test.js`, which expect November dates and fail in December. That failure is older than this work; I can fix it separately if you want.
- A full production build, with bundle sizes before and after.
- The audit scripts again: the lists must shrink and no import may go missing.
- For style removals: a look at every page touched, at 390, 768, 1024 and 1440 pixels, in both themes. A scan cannot see a class name that a script builds from parts, so this check is by eye.

Nothing will be committed or pushed unless you ask.

## 8. Limits of this audit

What the scripts flagged and I ruled out by hand:

- 27 further routes (the Loans pages build their addresses from a shared constant; backup download links are made by the server).
- `server/vault.js` `restore` and `inspect`: used by the command-line restore tool.
- `ErrorBoundary` methods: called by React itself.
- Class names `l3` and `l4`, and 437 others that scripts build from parts: left alone.
- `@testing-library/dom` and `eslint-plugin-jest`: no direct import, but needed by the test library and the lint settings.
- All 22 preview pictures are in use (B11 is about whether you want them, not about dead files).

What the scripts cannot see:

- A method with a common name (such as `status`) that nothing calls. The method list under-reports.
- A route you may call by hand from the address bar or a saved link.
- Which features you use. Section 6 is judgement from code, not from usage.
- Style rules that are never needed because a later rule always overrides them. The five generations of Desk styles (D10) are the main case; the scan counts them as used.

## 9. Sign-off

Please answer these. Short answers are enough ("A yes; B1 yes; B11 keep").

| Decision | My recommendation |
|---|---|
| **Group A** (A1 to A14): remove all? | Yes |
| A11: also clean leftover styles in Expenses, Loans and the public site? | Yes |
| **B1** remove the unused sell-holding order route | Yes |
| **B2** remove the old journal upload route | Yes |
| **B3** remove 20 read-only routes no page calls | Yes |
| **B4** keep five maintenance routes for phase 6 | Keep |
| **B5** remove the empty Personal Access page | Yes |
| **B6** keep the Analytics settings page, link it in phase 6 | Keep |
| **B7** remove the "Value investor" row | Yes |
| **B8** remove the `auto` switch that does nothing | Yes |
| **B9** move the 3.5 MB logo original out of `public/` | Yes |
| **B10** remove the three hosting files for other hosts | Yes, if the site stays on the VPS |
| **B11** link-preview pictures for private pages | Your call |
| Sections 4, 5 and 6: carry to phases 3 to 7 as listed? | Yes |
| Count page opens for two weeks to settle section 6 with data? | Yes |

## 10. Results (carried out 3 December 2026)

You answered "Approve as recommended". So group A (A1 to A14, with A11 including Expenses, Loans and the public site), B1, B2, B3, B5, B7, B8, B9 and B10 were carried out. B4 and B6 were kept. B11 is unchanged and still open. Sections 4 to 6 are carried to phases 3 to 7. Counting page opens is the first step of phase 4. Nothing is committed.

The order was the one in section 7: code first, then a fresh style scan, then packages and files. A build and both test suites ran after each step.

### 10.1 What was removed

| Line | Done | Where |
|---|---|---|
| A1 | The old Desk watchlist component. `Watchlist.jsx` now holds only `SymbolSearch` and `notAutofill`, which other pages use | `src/admin/stock/analyzer/Watchlist.jsx` (−175 lines) |
| A2, A11 | 341 style rules that can never match, 13 comments that described only them, 13 `@media` blocks left empty, and 3 animations only they used (`dg-in`, `cupBobA`, `cupBobB`) | 28 stylesheets, −1,880 lines (list below) |
| A3 | The goal strip: script, styles and 3 tests (not 4) | `stock/trade/DailyGoal.jsx`, `DailyGoal.test.js`, `trade/goal.css` |
| A4, A5 | `ClipReveal`, `Tilt`, `IconGlobe`, `IconClock` | `components/ui/motion.jsx`, `admin/icons.jsx` |
| A6 | 25 leftover declarations | 21 server files, `LabExtras.jsx`, `analysis/charts.jsx` |
| A7 | 3 unused imports | `ai/decision.js`, `ai/tradeai.js`, `horizon.js` |
| A8 | `Ensemble._lead`, `SpendGuard.ownerAuto`, `PaperService.isOn` | `ai/ensemble.js`, `ai/spend.js`, `paper/service.js` |
| A9 | Dead state and props in the old shell and the AI-asks bar | `Shell.jsx`, `AiAsks.jsx` |
| A10 | 9 exports nothing imports | `brand.js`, `KnowledgeBase.jsx`, `KnowledgeChecks.jsx`, `LiveScanner.jsx`, `SetupLab.jsx`, `AutopilotPanel.jsx`, `Playbook.jsx`, `Proposals.jsx`, `loans/Upload.jsx` |
| A12 | 13 packages | `package.json`, `package-lock.json` (54 fewer entries; `node_modules` 1,231 MB → 1,104 MB) |
| A13 | `public/drishti-32.png` | also dropped from `BRAND.md` |
| A14 | 3 live-topic entries for routes that do not exist | `server/live.js` |
| B1 | The sell-holding order route and `sellHolding()` | `trading/routes.js`, `trading/service.js`; its test now checks exit, partial exit, modify and cancel |
| B2 | The old one-shot journal import route | `trading/routes.js`; the two journal tests now upload through the real upload routes |
| B3 | 19 of the 20 routes (see 10.2 for the one kept) | `app.js`, `market/routes.js`, `robot/routes.js`, `analysis/routes.js`, `trading/routes.js`, `academy/routes.js`, `temple.js`; `market.strategies()`, `academy.links()` and `temple.audioPath()` went with them |
| B5 | The empty Personal Access page, its route, its link preview and its preview picture | `PersonalAccess.jsx` (deleted), `AdminApp.jsx`, `server/previews.js`, `public/img/og/access.png` (deleted), the docs page `content/platform.js` |
| B7 | The "Value investor" row | `market/direction.js`, two test assertions, the docs page `content/live.js`, the glossary |
| B8 | The `auto` setting that did nothing | `analysis/service.js`, `DayBook.jsx`, the automation roster in `app.js`, `analysis.test.js` |
| B9 | The 3.5 MB logo original moved out of `public/` | now `art/logo/PanchmukhiHanuman_logo.png` (not published; `art/README.md` says so). The 192-pixel copy used by the Mandir card stays |
| B10 | `public/.htaccess`, `public/_headers`, `public/_redirects` | deleted. The Node server already sends the security headers itself (`server/app.js`); nginx never read these files |

Stylesheets changed (lines removed): `admin.css` 475, `analyzer/analyzer.css` 255, `expenses/expenses.css` 183, `styles/site.css` 181, `home.css` 138, `trade/goal.css` 95, `analyzer/desk.css` 78, `terminal/terminal.css` 76, `analyzer/desk3.css` 54, `analyzer/desk4.css` 53, `trade/trade.css` 48, `terminal/compact.css` 36, `engine/engine.css` 30, `trade/scanner.css` 28, `ux/kite-standard.css` 25, `social/social.css` 18, `terminal/brandmark.css` 15, `tradeai/tradeai.css` 13, `signin.css` 12, `loans/loans.css` 12, `ux/soft-buttons.css` 11, `now/now.css` 11, `ai-asks.css` 8, `analyzer/brain.css` 8, `watchlist/watchlist.css` 7, `prefs.css` 4, `analyzer/desk2.css` 3, `index.css` 3.

The README's route lists were brought up to date (morning board, flight days, TradeAI activity, journal import, one-stock replay, the logo paths).

### 10.2 Corrections: where doing the work showed the audit was wrong

1. **A11 and A2 were overstated in sections 1 and 3.** The style counter treated a class inside `:is(…)`, `:where(…)` or `:not(…)` as if the whole rule needed it. So `.adm :is(.ta-tabs, .ex-tabs, .eng-tabs)` counted as dead because `.eng-tabs` is unused, though `.ta-tabs` is live. The corrected rules: a selector needs a class only when the class is at its top level, or inside `:is`/`:where`/`:has` with every alternative unused; `:not(.x)` never makes it need `.x`. The counter is fixed in `audit-tools/cssdead.js`. The live rules it had wrongly listed (in `look.css`, `kite-pages.css`, `kite.css`, `polish.css`, `smooth.css`, `soft-popups.css`, `ux.css`) were kept. The 38 unused class names left appear only inside such live lists. They match nothing and harm nothing; trimming them can wait for phase 7.
2. **The goal strip's styles were missing from the scan.** A `dg-${id}` template in `DeskGlance.jsx` made every `dg-` class look dynamic. They were removed by name, as A3 says, after checking that no script, server file or built bundle mentions `dg-banner`.
3. **Two `seq` variables in A7 (`SoftToast`, `SnackHost`) are used.** False positives; kept.
4. **`Ensemble.record` (A8) is called by `server/test/ensemble.test.js`.** Kept.
5. **A10 left three imports unused** (`inr`, `isNum`, `when` in the autopilot files). They were imported only to be passed on by the removed export lines. Trimmed, so the build is warning-free again.
6. **B3: `GET /api/admin/market/scan` was kept.** It is the only caller of the once-a-day background refresh of the watchlist's behaviour profiles (`_learnStale`). See 10.3. `flight.days()` was also kept as a method (the deck still writes its index and a test reads it), and so was `TradeJournal.importCsv` (the journal tests use it; it is now test-only, like `Kundali.addFile`).
7. **`--dg-h` is never set any more.** Four live rules still read `var(--dg-h, 0px)` (`advisor.css`, `analysis.css`, `vinaypedia.css`, `journal-pro.css`). It always comes out as 0, so nothing changes. Left for phase 7, because those rules are live and were not on the list.
8. **`dompurify` is still in the lock file**, as an optional part of `jspdf`. It is no longer one of our own dependencies.
9. **B10:** `server/app.js` still answers 404 for `/_headers` and `/_redirects`, as a guard; kept. The old `/writings` and `/technical` redirects in `_redirects` never ran on the VPS, so nothing changes there.

### 10.3 Found while doing it: a daily refresh that stopped on 29 November (your decision)

Since the old Desk watchlist was replaced on 29 November (commit `7f3111a`), no page calls `GET /api/admin/market/scan`. That call was what started, once a day, a background refresh of every watchlist stock's behaviour profile. TradeAI's behaviour list and the research dossier read those profiles.

What still works:
- A stock's profile is rebuilt when its Behaviour panel is opened.
- The panel's learn-all button rebuilds them all.
- The measured odds (`_edgeStale`'s twin) still refresh by themselves, because the home page and the Advisor read `/api/admin/market/edge`.

So the profiles TradeAI reads can be days old for stocks nobody has opened. Nothing was changed here. Options:
- (a) Restore the daily refresh on a server timer, with no page needed.
- (b) Start it from the Watchlist page.
- (c) Leave it manual.

My recommendation is (a), as a small addition (no logic removed), with a test.

**Decided and done (4 December 2026):** you chose (a). Changes:
- The supervisor (`server/app.js`) has a new duty, "Watchlist behaviour profiles". It waits for quiet hours (outside 8:30 AM–3:35 PM on a trading day) and for a Zerodha session. It is behind when a watchlist stock has no profile from today.
- It calls the new `MarketService.refreshBehaviour()`, which shares `_learnStale()`'s lock, so the two never overlap. `behaviourStale()` lists the stocks it would rebuild.
- `/vdesk` → Automation lists it, with how many stocks were built today.
- Nothing was removed: `scan()` still starts its own refresh. No AI is called and no order can be sent.
- Tests: a unit test in `server/test/behaviour.test.js`. An end-to-end test in `server/test/market-service.test.js` uses a made-up Zerodha: the duty waits out the session, rebuilds both stocks after the close, is not behind afterwards, and does nothing the next morning until the Zerodha login. The automation listing test now expects the duty.

### 10.4 Measurements (production build, before and after)

| | Before | After | Change |
|---|---|---|---|
| All scripts, raw | 4,274,220 B | 4,269,948 B | −4.2 KB (−0.1%) |
| All scripts, gzip | 1,260,036 B | 1,258,873 B | −1.1 KB |
| All styles, raw | 1,054,904 B | 1,024,918 B | −29.3 KB (−2.8%) |
| All styles, gzip | 178,324 B | 173,280 B | −4.9 KB (−2.8%) |
| Private area styles (one file), raw / gzip | 967.0 / 162.1 KB | 940.7 / 157.7 KB | −26.3 / −4.4 KB |
| Public site styles, gzip | 12.38 KB | 11.79 KB | −0.6 KB |
| Private area scripts (one file), gzip | 809.5 KB | 808.4 KB | −1.1 KB |
| Files copied from `public/` into the build | 6,490 KB | 2,821 KB | −3,669 KB (−57%) |
| Server routes | 476 | 455 | −21 |
| Unused exports (scan) | 38 | 13 | the 13 left are server helpers used only inside their own files; not on the list |
| Unused style class names (scan) | 137 | 38 | the 38 left sit only inside live `:is`/`:where` lists (10.2, item 1) |
| Removable style rules (corrected scan) | 341 | 0 | |
| Unreachable declarations (scan) | 33 | 0 | A1, A4, A5 and A6 |
| Declarations kept alive only by tests (scan) | 18 | 19 | `TradeJournal.importCsv` joined them (10.2, item 6) |
| Declared packages (root) | 27 | 14 | |

As section 1 said: the clean-up barely changes how fast pages load (scripts −0.1%, styles −2.8%). The deploy copies 3.7 MB less on every run, and the code has less to read. The speed work is phases 4 and 7.

### 10.5 Tests and checks

- **Server tests:** 1,087 of 1,087 pass, the same count as before. The removed assertions sat inside tests that remain.
- **Browser tests:** 596 of 598 pass. The two failures are the old ones in `src/admin/home/TradingDays.test.js` and were failing before phase 2. The three goal-strip tests were removed with A3. One run had a `Retrospective.test.js` timeout under load; it passes alone and passed in the final run.
- **Builds:** "Compiled successfully", with no warnings, after the code step, the style step and the package step.
- **Safety checks before removing styles:** none of the 157 class names occurs in any server file, public file, script, deploy file, text file under `src/`, or the built bundle (library code included). Every changed stylesheet still parses. No file was left with mixed line endings. No `@keyframes` was left without a user.
- **Looked at in the browser:**
  - Public site at 1440 and 375 px: no console errors.
  - Private area against the final build, with made-up data and no real server or Zerodha: home (dark theme), the trading terminal's Desk, Watchlist and Journal, the account menu and Expenses at 1440 px. Home and Desk at 390 px, with no sideways overflow.
  - The sign-in page on your dev server.
  - Not looked at: the light theme, and pages with real data. Because the removed rules match nothing, they cannot change either.
- **`/vdesk`** still appears in no static file of the build.
- **Scripts:** the style removal is re-runnable. `audit-tools/cssremove.js` only reports unless given `--write`. `csssafe.js` looks for class names outside the scanned code, and `keyframes.js` lists animations nothing uses. Run them after `graph.js` and `more.js`, like the others.

### 10.6 Still open

- **B11:** your call, unchanged.
- **10.3:** done on 4 December 2026 (your choice: a server timer).
- Trimming the 38 dead names inside live `:is`/`:where` lists, and `--dg-h`: phase 7.
- Nothing is committed. Phase 2a's changes are in the same uncommitted files (`trading/service.js`, `trading/broker.js`, `ai/routes.js`, `market/kite.js`, `page-review.js`, `stock-research.js` and their tests).
- `21a-phase-2-evidence.md` is left as the record of the state *before* the removals. Run the scripts in `audit-tools/` for the state now.
