# 12 — Private area: personal and learning pages

Scope: `src/admin/loans/` (14 files), `src/admin/expenses/` (8), `src/admin/kundali/` (6), `src/admin/temple/` (4),
`src/admin/academy/` (14), `src/admin/social/` (3): 49 files. Paths below are relative to the
repository root unless they start with a folder name inside `src/admin/`. The Loans sections come from the earlier
draft, which read that folder in full; this pass spot-checked its citations (imports, the 60 s refresh, the AI controls, the
dead re-export) and found them correct. Expenses, Kundali, Temple, Academy and Social were read in full by this pass.

## 1. Purpose

This scope is the "personal and learning" corner of the private area `/vdesk`. Six folders hold six pages, and five of
them have nothing to do with a trade: a loan book (`loans/`), an expense ledger (`expenses/`), a Hindi birth-chart page
(`kundali/`), a background audio player called the Mandir (`temple/`) and a self-paced course on the Indian stock market,
the Market Academy (`academy/`). The sixth, `social/`, is different: it is a news and social-media aggregator whose
organised output (a news mood, a stock radar, high-impact alerts) is read by the forecasting and pick engines on the
server and by the home page, so it does reach traders' screens.

Access is mixed. Loans, Expenses and Kundali are superadmin-only (`src/admin/AdminApp.jsx:264,266,268`, each wrapped in
`<Gate superOnly>`); Social and the Academy are open to any signed-in admin (`AdminApp.jsx:261,270`); the Mandir has no page
of its own, it is a provider mounted around every private route (`AdminApp.jsx:238-273`) with a header button and a card on
the home page. Every page reads its data from `/api/admin/...` and keeps almost all arithmetic on the server; the front end
formats, filters and re-totals. Privacy matters here: these pages display the owner's personal records, so this document
describes code only and quotes no value from any fixture, test or record.

Reading depth, stated honestly: every non-test script file in `expenses/`, `kundali/`, `temple/`, `academy/` and `social/`
was read top to bottom by this pass. Test files (`Expenses.test.js`, `ledger.test.js`, `Kundali.test.js`,
`jyotish.test.js`, `TempleCard.test.js`, `Academy.test.js`, `Social.test.js`) were read for their structure, mocks and test
titles only, on purpose, because their fixtures resemble personal records. The six CSS files (about 5,800 lines) were
surveyed by header comments, media queries and selector counts, not line by line.

## 2. File inventory

Sizes are `wc -l` lines and bytes on disk.

### 2.1 loans/ (14 files, 5,789 lines, 252,322 bytes; without the test 5,496 lines, 227,645 bytes)

| File | Lines | Bytes | Role | Key exports | Imported by |
|---|---|---|---|---|---|
| `loans/LoansPage.jsx` | 24 | 802 | The route's frame: sets the tab title "Loans", wraps the book in `Shell` and `.tm-page[data-view="loans"]` | default `LoansPage` | `src/admin/AdminApp.jsx:46` (static) |
| `loans/Loans.jsx` | 1,266 | 64,154 | The whole loan book page: glance, attention list, downloads, five tabs, month dialog, loan form | default `Loans` | `loans/LoansPage.jsx:6`, `loans/Loans.test.js:3` |
| `loans/loanData.js` | 335 | 21,894 | Pure functions: formatting, month register, attention list, form preview, export tables, payoff / prepayment sums, financial-year split | `monthName`, `shortMonth`, `dayName`, `shiftMonth`, `daysFrom`, `rupees`, `rateText`, `stateText`, `bankLoans`, `cashLoans`, `interestLeftAfter`, `registerFor`, `firstMonth`, `attentionOf`, `previewOf`, `summaryTable`, `cashTable`, `repaymentTable`, `detailTable`, `exportSet`, `stampLines`, `payoff`, `simulate`, `prepayRank`, `financialYear`, `byYear` | `Loans.jsx:24`, `Upload.jsx:18`, `Analysis.jsx:7`, `CashLoans.jsx:7`, `DetailsPanel.jsx:8`, `ReviewParts.jsx:4`, `Loans.test.js:5` |
| `loans/shared.jsx` | 97 | 3,475 | Small shared pieces: API base, IST time text, "hide amounts" helper, meter bar, split bar, auto-growing remarks box | `URL_`, `when`, `useHidden`, `Bar`, `SplitBar`, `RemarksBox` | `Loans.jsx:25`, `Upload.jsx:19`, `Analysis.jsx:8`, `CashLoans.jsx:8`, `DetailsPanel.jsx:9`, `DocViewer.jsx:7`, `ReviewParts.jsx:5`, `intake.js:3` |
| `loans/Upload.jsx` | 636 | 29,951 | Upload several loan papers, have the server (and the free AI) read them, review as one, save | default `Upload`; re-exports `ACCEPT`, `sendFile`, `shrinkPicture` (line 24) | `Loans.jsx:26` (default only) |
| `loans/intake.js` | 67 | 3,812 | Raw `fetch` calls for file bytes and scanned pages; shrinks pictures on a canvas | `ACCEPT`, `MAX_FILE`, `MAX_FILES`, `MAX_TOTAL`, `shrinkPicture`, `sendFile`, `asKept`, `readPage` | `Upload.jsx:20,24` |
| `loans/ReviewParts.jsx` | 288 | 14,247 | Parts of the upload review: file list, value source line, schedule card, paid-months chooser | `Source`, `ScheduleCard`, `FileList`, `PaidChoice` | `Upload.jsx:21` |
| `loans/DetailsPanel.jsx` | 182 | 7,189 | A loan's extra details (charges, dates, lender's latest figures): read view and edit form | default `LoanDetails`; `showDetail`, `GrowText`, `DetailBoxes` | `Loans.jsx:27`, `Upload.jsx:22` |
| `loans/CashLoans.jsx` | 183 | 9,285 | Table of money borrowed from people, with hand-typed repayments | default `CashLoans` | `Loans.jsx:28` |
| `loans/Analysis.jsx` | 317 | 14,061 | Analysis tab: principal versus interest, by financial year, prepayment what-if, free-AI reading and questions | default `Analysis` | `Loans.jsx:29` |
| `loans/DocViewer.jsx` | 117 | 4,878 | Modal that shows a stored document (PDF, image, sheet rows, text) | default `DocViewer` | `Loans.jsx:30` |
| `loans/exports.js` | 318 | 18,617 | Browser-side CSV, hand-written `.xlsx` (ZIP of XML, no library) and jsPDF drawing | `toCsv`, `toXlsx`, `pdfSafe`, `drawPdf`, `saveFile`, `download` | `Loans.jsx:31`, `Loans.test.js:6` |
| `loans/loans.css` | 1,666 | 35,280 | All `lo-` styles | — | `Loans.jsx:32` |
| `loans/Loans.test.js` | 293 | 24,677 | Jest tests (11 tests) for the page, the arithmetic and the downloads | — | jest only |

### 2.2 expenses/ (8 files, 4,232 lines, 167,504 bytes; scripts 2,337 lines, CSS 1,895)

| File | Lines | Bytes | Role | Key exports | Imported by |
|---|---|---|---|---|---|
| `expenses/Expenses.jsx` | 817 | 43,360 | The whole page: filters, five scorecards, trend, donut, AI review, entry form and list, analysis cards, history table | default `Expenses` | `AdminApp.jsx:45` (static) |
| `expenses/ledger.js` | 405 | 20,354 | Pure arithmetic: periods, filters, buckets, groups, pace, movers, recurring costs, heat calendar, CSV | `money`, `compact`, `periodRange`, `applyFilters`, `sortItems`, `total`, `bucketsFor`, `stack`, `niceScale`, `splitByGroup`, `breakdown`, `toCsv`, `byCategory`, `byWeekday`, `byMethod`, `groupTotal`, `alignPrev`, `pace`, `movers`, `recurring`, `heat`, `fixedSplit`, date helpers | `Expenses.jsx:28`, `charts.jsx:11`, `insights.jsx:9`, `ledger.test.js:1` |
| `expenses/charts.jsx` | 338 | 16,324 | Hand-made SVG/HTML charts | `Sparkline`, `TrendLine`, `StackBars`, `Donut`, `RankBars`, `Columns` | `Expenses.jsx:29`, `insights.jsx:8` (`TrendLine`) |
| `expenses/insights.jsx` | 238 | 10,169 | Analysis cards | `Card`, `PaceCard`, `HeatCard`, `MoversCard`, `RecurringCard`, `FixedCard`, `MethodPie` | `Expenses.jsx:30` |
| `expenses/expenses.css` | 1,357 | 26,861 | Base `.ex` styles and the eight group colours | — | `Expenses.jsx:32` |
| `expenses/expenses-kite.css` | 538 | 13,999 | Kite-style layer (`.ex.ex--kite`) | — | `Expenses.jsx:33` |
| `expenses/Expenses.test.js` | 327 | 21,934 | Jest page tests (10 tests) | — | jest only |
| `expenses/ledger.test.js` | 212 | 14,503 | Jest arithmetic tests (14 tests) | — | jest only |

### 2.3 kundali/ (6 files, 2,744 lines, 116,457 bytes; scripts 1,663 lines, CSS 1,081)

| File | Lines | Bytes | Role | Key exports | Imported by |
|---|---|---|---|---|---|
| `kundali/Kundali.jsx` | 1,072 | 49,953 | The Hindi page: 14 sections, dasha browser, papers panel | default `Kundali` | `AdminApp.jsx:44` (static) |
| `kundali/jyotish.js` | 125 | 6,863 | Sign and planet names, Vimshottari dasha arithmetic, India "today" | `SIGNS`, `signName`, `PLANETS`, `planetName`, `PLANET_ORDER`, `HOUSE_NAMES`, `ORDINALS`, `houseOf`, `DASHA_ORDER`, `DASHA_YEARS`, `realDate`, `cmpYmd`, `mahadashas`, `antardashas`, `pratyantars`, `runningOn`, `todayYmd`, `hindiDate`, `progress` | `Kundali.jsx:24`, `KundaliChart.jsx:5`, `jyotish.test.js:1` |
| `kundali/KundaliChart.jsx` | 85 | 3,981 | North-Indian chart as one SVG | default `KundaliChart` | `Kundali.jsx:23` |
| `kundali/kundali.css` | 1,081 | 22,402 | `.kd-` styles, print rules (`@media print` at line 1050) | — | `Kundali.jsx:25` |
| `kundali/Kundali.test.js` | 313 | 28,549 | Jest page tests (6 tests) | — | jest only |
| `kundali/jyotish.test.js` | 68 | 4,709 | Jest dasha tests (5 tests) | — | jest only |

### 2.4 temple/ (4 files, 1,623 lines, 55,742 bytes; scripts 942 lines, CSS 681)

| File | Lines | Bytes | Role | Key exports | Imported by |
|---|---|---|---|---|---|
| `temple/Temple.jsx` | 456 | 19,362 | `TempleProvider` (the one media element, playlist, volume, tab hand-off) and the header button | `TempleProvider`, `useTemple`, `TempleButton`, `VERSES`, `DEFAULT_VOLUME`, `pct`, `stateText` | `AdminApp.jsx:26`, `Shell.jsx:9`, `stock/terminal/TopBar.jsx:18`, `TempleCard.jsx:11` |
| `temple/TempleCard.jsx` | 371 | 18,590 | The Mandir card: controls, list, uploads, owner's settings | default `TempleCard` | `SystemRow.jsx:12` (mocked in `SystemRow.test.js:19`) |
| `temple/temple.css` | 681 | 13,161 | `.tp-btn`, `.mdr-` styles; its own header says it also styles the WhatsApp, Telegram and site-health cards | — | `Temple.jsx:22` |
| `temple/TempleCard.test.js` | 115 | 4,629 | Jest tests (4 tests) | — | jest only |

### 2.5 academy/ (14 files, 3,485 lines, 124,201 bytes; scripts 2,294 lines, CSS 1,191)

| File | Lines | Bytes | Role | Key exports | Imported by |
|---|---|---|---|---|---|
| `academy/Academy.jsx` | 185 | 7,128 | Page frame, URL-driven view switch, search box | default `Academy`, `AcademyView`, `SearchBox`, `TABS` | `AdminApp.jsx:47`; `AcademyView` also by `Academy.test.js:3` |
| `academy/Course.jsx` | 155 | 6,676 | Course map: next chapter, due revision, weak topics, 16 modules | default `Course`, `Meter` | `Academy.jsx:12`; `Meter` by `Studio.jsx:8` |
| `academy/Reader.jsx` | 467 | 16,904 | One chapter, reading order, term cards, scenarios, part versions | default `Reader`, `TermCard`, `ScenarioReading` | `Academy.jsx:13`; `TermCard` by `Glossary.jsx:7`; `ScenarioReading` by `Practice.jsx:6` |
| `academy/parts.jsx` | 322 | 12,284 | Shared pieces and the write buttons (`useWriter`) | `day`, `pct`, `Prose`, `Bullets`, `DataTable`, `Outside`, `OfficialCard`, `CheckTag`, `BookmarkButton`, `NoteBox`, `SelfMark`, `Reveal`, `WrittenBy`, `isWriting`, `useWriter`, `WriteButtons` | `Course`, `Reader`, `Quiz`, `Glossary`, `Practice`, `Revision`, `Saved`, `Studio` |
| `academy/Quiz.jsx` | 179 | 7,481 | Module test: 10 multiple choice, 5 scenarios, terms | default `Quiz` | `Academy.jsx:14` |
| `academy/Glossary.jsx` | 115 | 5,106 | Term list A–Z and one term page | default `Glossary`, `TermPage`, `letterOf` | `Academy.jsx:15` |
| `academy/Practice.jsx` | 139 | 5,666 | Scenario drill and flashcards, stable shuffle | default `Practice`, `order` | `Academy.jsx:16`; `order` also by `Academy.test.js` (inferred from the test title at line 208) |
| `academy/Revision.jsx` | 124 | 5,529 | Spaced-revision queue and weak chapters | default `Revision` | `Academy.jsx:17` |
| `academy/Saved.jsx` | 45 | 1,544 | Bookmarks and notes | default `Saved`, `openRef` | `Academy.jsx:18` |
| `academy/Studio.jsx` | 156 | 7,427 | "Writing" tab: AI course-writer job controls, offline copy | default `Studio` | `Academy.jsx:19` |
| `academy/figures.jsx` | 159 | 11,011 | Hand-drawn candle, pattern and payoff SVGs | default `Figures`, `FIGURE_IDS` | `Reader.jsx:9`; `FIGURE_IDS` only by `Academy.test.js:5` |
| `academy/useRead.js` | 25 | 1,159 | Fetch + live topic + 2-minute safety poll | default `useRead` | `Academy`, `Reader`, `Quiz`, `Glossary`, `Practice`, `Revision`, `Saved`, `Studio` |
| `academy/academy.css` | 1,191 | 23,486 | `.acd-` styles; tables turn into labelled blocks when narrow | — | `Academy.jsx:23` |
| `academy/Academy.test.js` | 223 | 12,800 | Jest tests (7 tests) | — | jest only |

### 2.6 social/ (3 files, 1,924 lines, 66,962 bytes; scripts 958 lines, CSS 966)

| File | Lines | Bytes | Role | Key exports | Imported by |
|---|---|---|---|---|---|
| `social/Social.jsx` | 808 | 39,060 | The aggregator page: ticker, live feed, brief, mood, radar, sectors, alerts, owner's settings | default `Social` | `AdminApp.jsx:43` (static) |
| `social/social.css` | 966 | 18,452 | `.soc-` styles | — | `Social.jsx:26` |
| `social/Social.test.js` | 150 | 9,450 | Jest tests (5 tests) | — | jest only |

### 2.7 Folder sizes at a glance

| Folder | Files | Script lines (with tests) | Script lines (no tests) | CSS lines | Total lines |
|---|---|---|---|---|---|
| `loans/` | 14 | 4,123 | 3,830 | 1,666 | 5,789 |
| `expenses/` | 8 | 2,337 | 1,798 | 1,895 | 4,232 |
| `kundali/` | 6 | 1,663 | 1,350 | 1,081 | 2,744 |
| `temple/` | 4 | 942 | 827 | 681 | 1,623 |
| `academy/` | 14 | 2,294 | 2,071 | 1,191 | 3,485 |
| `social/` | 3 | 958 | 808 | 966 | 1,924 |
| **All** | **49** | **12,317** | **10,684** | **7,480** | **19,797** |

All six page components are imported statically by `AdminApp.jsx` (lines 43-47; Temple at line 26), so nothing in this scope
is code-split. The only dynamic import is `jspdf` in Loans (`loans/exports.js:316`).

## 3. How each feature works today

### 3.1 Loans (`/vdesk/loans`)

**Route and access.** `src/admin/AdminApp.jsx:268` mounts `<Gate superOnly><LoansPage /></Gate>`; the gate shows
"Superadmin only" to anyone whose role is not `superadmin` (`AdminApp.jsx:186-195`). Every server route under
`/api/admin/loans` is guarded by `requireSuper` (`server/loans.js:927-939`, `server/loan-intake.js:781-830`). The old
address `/vdesk/stock-report?view=loans` redirects here (`src/admin/stock/StockReport.jsx:374`). The home page links to it
from the Personal section (`src/admin/Dashboard.jsx:765-775`).

**What it is.** A book of the owner's loans. A "bank" loan has one row per month (an EMI, equated monthly instalment),
each with principal, interest and an "Is paid?" tick; a "cash" loan is money from a person with hand-entered repayments.
The server works out every outstanding figure; the page says so itself (`loans/Loans.jsx:1-3`) and only formats and
re-totals what it is given.

**Data in.** One request, `GET /api/admin/loans`, returns the whole book: `loans[]` (each with `rows`, `upcoming`,
`summary`, `documents`, `details`, `payments`), `totals`, `today`, `at`, `saved`, `history`, `removed`, `kinds`,
`methods`, `detailDefs`, `detailGroups`, `ai`, `insight` (fields as used in `Loans.jsx:955-1261` and
`Analysis.jsx:198-200`). It is fetched on mount, then every 60,000 ms while the tab is visible and at once when the
live topic `loans` is published (`Loans.jsx:801-810`; `src/admin/visible.js:20-70`). The first paint may use a copy from
the `api` module's in-memory cache if it is no more than 60,000 ms old (`Loans.jsx:781`, `src/admin/api.js:15-18`).
Every mutation answers with the whole book again and the page replaces its state with that answer (`Loans.jsx:813-817`).

**Processing on the page.**
- First sight (`Glance`, `Loans.jsx:45-115`): six tiles from `data.totals` — principal remaining with a repaid bar,
  interest remaining, this month's EMIs still to pay, overdue, next EMI (red when `inDays < 0`, amber when `<= 7`,
  `Loans.jsx:95`), and the month the last loan ends.
- Needs attention (`attentionOf`, `loans/loanData.js:64-80`): for each open bank loan, a "danger" item for each row
  whose server-given `state` is `"overdue"`; a "warn" item for an unpaid row due in 0 to 7 days; a "warn" when
  `summary.scheduleOld`; a "danger" when `summary.coversInterest` is false. Danger sorts first, then by EMI date. The
  list shows 5 and a "Show all" link (`Loans.jsx:121,140`). Each row item has a "Mark paid" button.
- This month tab (`Loans.jsx:1035-1072`): `registerFor(data, month)` (`loanData.js:42-54`) picks each loan's row for
  the month, sorts by EMI date then name, and totals EMI, principal, interest, outstanding and interest left. The month
  picker lists months from the running month back to the first month with a row, capped at 600 entries
  (`Loans.jsx:1049`). Cash loans render under it only while the tab is the active one (`Loans.jsx:1071`).
- Schedules tab (`Schedule`, `Loans.jsx:665-735`): one loan's summary strip, the last 24 months (`SHOWN = 24`,
  `Loans.jsx:543`) with "Show all", a "Paid up to…" bulk tick, the months to come (rendered only once the `<details>` is
  opened, `Loans.jsx:630-634`), the loan's details panel and its stored documents.
- Loans tab (`Loans.jsx:1093-1236`): a card per loan with Schedule / Documents / Upload / Edit / Remove, and a
  "Removed loans" list with "Bring back".
- Analysis tab (`loans/Analysis.jsx`, mounted only while active, `Loans.jsx:1238`): see section 5.
- History tab (`Loans.jsx:1240-1259`): `data.history`, described as the last 100 changes (the cap is the server's).
- Foot (`SavedFoot`, `Loans.jsx:738-777`): last save, last change by a person, when the server last added monthly rows,
  when the figures were read, and the store (`"mongo"` shows "(MongoDB)").

**Writes.** Tick or untick a month: `PUT /api/admin/loans/:id/months/:month` with `{ paid }`, then a snack (a short
note at the bottom of the screen) with an Undo that sends the opposite value (`Loans.jsx:839-854`). Remarks save on
blur or Enter, only when changed (`loans/shared.jsx:85-93`). The month dialog sends EMI, date, rate, part-payment, the
bank's own outstanding and remarks; principal and interest parts go only when the loan is on a lender's schedule and
the field was changed (`Loans.jsx:333-337`). Add / change / remove / restore a loan, "paid up to", cash "settle",
cash repayments and document removal each call one route (listed in section 4). Removal asks first through the shared
dialog and offers Undo by restore (`Loans.jsx:875-885`).

**Upload and review (`loans/Upload.jsx`).** Up to 12 files (`MAX_FILES`), 7 MB each for non-images (`MAX_FILE`),
40 MB together (`MAX_TOTAL`) (`loans/intake.js:6-8`, enforced in `Upload.jsx:171-197`). A photo larger than 3.8 MB is
re-encoded as JPEG before it is sent (`intake.js:9,52`). Work is a single queue run one job at a time (`pump`,
`Upload.jsx:156-169`); "read" jobs always go before AI jobs (`Upload.jsx:160`).
1. Each file's bytes go to `POST /api/admin/loans/documents/read?name=…[&loanId=…][&keep=1]` as
   `application/octet-stream`; a PDF password travels in the `X-Doc-Password` header (`intake.js:45-49`). The answer
   (`info`) carries a `token`, the values found, any schedule, scan pages and the AI's readiness.
2. If the server says the free AI is ready, the page queues `POST …/documents/:token/ai` for the document's words
   (when "Also read them with NVIDIA's free AI" is ticked; it is ticked by default, `Upload.jsx:42`) and, for each
   scanned page not yet read, a GET of the page picture followed by a POST of a shrunk copy
   (`readPage`, `intake.js:55-67`; "Read scanned pages and photos too" is also ticked by default, `Upload.jsx:43`).
   Pictures are shrunk until they are at most 130 KB by stepping through seven size/quality pairs from 1600 px / 0.80
   down to 700 px / 0.50 (`intake.js:10,18`). Two scanned pages in a row that fail stop the rest of that file's pages
   (`Upload.jsx:144-145`).
3. After every step, `POST …/documents/combine` with all included tokens returns one merged review; only the newest
   answer is shown (a sequence counter, `Upload.jsx:86-105`). The review shows the schedule and its checks
   (`ReviewParts.jsx:55-156`), the loan's core fields with where each value came from and what other documents say
   (`Source`, `ReviewParts.jsx:18-53`), every extra detail, clauses and charges, and which months to tick paid.
   A cross-check compares the principal left after the chosen ticks with the lender's stated outstanding and passes
   when they differ by less than ₹5 (`Upload.jsx:305-313`).
4. "Save to the loan book" sends `POST …/documents/apply-all` (`Upload.jsx:322-344`); tokens not included are deleted
   with `DELETE …/documents/:token`. Closing or discarding deletes every token (`Upload.jsx:242-247`).
A schedule that lacks the loan amount or rate asks for one and calls `POST …/documents/:token/hint`
(`ReviewParts.jsx:89-110`, `Upload.jsx:229-240`).

**Stored documents.** `DocViewer` asks `GET …/:id/documents/:docId/view` how to show a file; for `pdf` or `image` it
fetches the bytes, wraps them in a Blob whose type is forced to PDF or to one of five image types, and shows them in
an `<iframe>` or `<img>`; sheets come back as rows and text as text (`loans/DocViewer.jsx:19-45,86-111`).

**Downloads (`loans/exports.js`).** Made in the browser from the figures on the page. CSV has a UTF-8 byte-order mark
and prefixes a quote to any text cell starting with `= + - @`, tab or carriage return so a spreadsheet does not run it
as a formula (`exports.js:11-29`). Excel is a real `.xlsx` written by hand: an uncompressed ZIP with CRC-32, inline
strings only, frozen headings, Indian digit grouping (`exports.js:32-177`). PDF is A4 landscape through jsPDF, which
is loaded only when the PDF button is pressed (`exports.js:316`); characters outside Latin-1 become "?" and "₹"
becomes "Rs " (`exports.js:181-189`), and the page warns when names or remarks would be affected (`Loans.jsx:152,190`).
Three scopes: the month's register, one loan's every month (plus months to come), or everything
(`exportSet`, `loanData.js:228-260`).

**Failure and missing data.** A failed read keeps the last good book and shows "Could not read the newest figures"
(`Loans.jsx:798,1007`); with no book at all it shows the error or a skeleton (`Loans.jsx:947-953`). A failed write
shows a red snack, or the error inside the dialog/form. With no free-AI key the upload panel and the AI card show the
server's `ai.setup` text and a link to `/vdesk/ai` (`Upload.jsx:429-433`, `Analysis.jsx:215-218`). Market hours do not
matter to this page.

**Connection to stocks or trading: none.** No market data, symbol or trade is read or written. It only borrows the
trading terminal's page stylesheet (`loans/LoansPage.jsx:7`) and the expiry calendar's `.xp-chip` class
(`Loans.jsx:1079`; defined in `src/admin/stock/expiry.css:102`).

**Bundle.** `LoansPage` is imported statically by `AdminApp.jsx:46`, so all of `loans/` (about 192 KB of JS/JSX source
and 35 KB of CSS) is in the main private-area bundle. Only `jspdf` is split out (`exports.js:316`).

### 3.2 Expenses (`/vdesk/expenses`)

**Route and access.** `AdminApp.jsx:266`, `<Gate superOnly>`; server routes use `requireSuper` (`server/expenses.js:200-215`).
The home page links to it from the Personal section (`Dashboard.jsx:749-760`).

**What it is.** The owner's expense ledger: one record per spend (day, amount, category, "paid by", title, optional note),
laid out like an analytics report (`Expenses.jsx:1-20`). The file header says "nothing here is read by the trading
desk" (`Expenses.jsx:813`, `server/expenses.js:16`); one thing does cross over: the "Stock Market" group of categories
(subscriptions, data, AI, office costs of running the desk) is shown as its own card and scorecard
(`Expenses.jsx:230-234,511,694-708`).

**Data in.** `GET /api/admin/expenses` once on mount returns `{ items, today, categories, groups, methods }`
(`Expenses.jsx:191-198`, `server/expenses.js:200`). There is no timer. The page refetches the whole list whenever the live
topic `expenses` fires (`Expenses.jsx:200-204`; `useTopics` has a default 1,000 ms gap, `src/admin/live.js:217`; the server
maps the route and the collection to that topic at `server/live.js:77,254`). A failed refetch is silent (`.catch(() => {})`).
`today` is the server's date, so the page never reads the browser clock for the period logic.

**Processing (all in `ledger.js`, all pure, dates kept as `YYYY-MM-DD` strings so no time zone can move a day,
`ledger.js:4-5`).**
- Period (`periodRange`, `ledger.js:51-76`): this month (default), last month, any month by the arrows, a year, the last
  12 months, all time (first to last entry), or picked dates. Month, year and last-12 each carry the period before for
  comparison; all-time and a date range have none.
- Filters (`applyFilters`, `ledger.js:88-98`): every typed word must appear in a haystack of title, note, category label,
  method, date, "18 Nov 2026" form and amount; a group and a way of paying narrow further.
- One slice (`slice`) feeds every figure, so the scorecards, chart, ranking and list agree (`Expenses.jsx:214`). Two
  exceptions keep every group in view: the donut and the Stock Market card use `sliceAllGroups`, which ignores the group
  filter (`Expenses.jsx:217-220`).
- Scorecards (`Expenses.jsx:508-512`): spent, per day (`spent / daysSoFar`), entries, Stock Market costs, biggest expense,
  each with its change against the period before and a sparkline.
- Trend (`bucketsFor`, `ledger.js:115-133`): bars are days when the period is up to 62 days, months when it spans at most
  36 months, otherwise years. `stack` fills each bar with its amount per group; `alignPrev` lays the period before bar for
  bar. The line stops at today (`charts.jsx:53`) so days to come are not drawn as zero.
- This month's pace (`pace`, `ledger.js:303-327`) and the other analysis cards are described in section 5.
- Add or change an entry: `POST /api/admin/expenses` or `PUT /api/admin/expenses/:id`, the answer's `item` is merged into
  local state; the form keeps its day, category and method for the next entry (`Expenses.jsx:292-314`). Remove asks first
  through the shared dialog and then calls `DELETE` (`Expenses.jsx:322-343`). The list shows 100 rows at first, then 200
  more per press (`Expenses.jsx:176,663`).
- Export: the filtered slice is written as CSV in the browser with a byte-order mark, and a cell beginning `= + - @` tab
  or CR gets a leading apostrophe (`ledger.js:210-228`, `Expenses.jsx:345-355`).

**AI review.** The "AI money review" card is the shared `PageAi` component from `stock/review/` with
`endpoint="/api/admin/expenses/review"` (`Expenses.jsx:38,206,557`). `usePageReview` reads the review at once and then every
120,000 ms while the tab is visible, also on the live topics `research` and `market` (`stock/review/PageAi.jsx:57`; the
topic list is not `expenses`, see 7(c)). The server starts a free NVIDIA review by itself and the owner may pick a company
and model and press to spend paid credit (`PageAi.jsx:2-6,69-140`). The page says only totals are sent, never descriptions
or notes (`Expenses.jsx:558,813`; the sending code is server-side in `server/expense-review.js`, not read here). A name in
the review that matches one of the page's own groups or categories becomes a link that applies it as a filter over all time
(`Expenses.jsx:273-281`).

**Failure and missing data.** A failed first read shows the message in an alert and nothing else (`Expenses.jsx:357-362`);
before the first answer a loading line shows (`:364-370`). An empty ledger says how to begin (`:593`). Server refusals show
in their own words under the form (`:310-312`). Market hours are irrelevant.

**Connection to trading.** Presentation only. It borrows the trading area's `PageAi`/`usePageReview`, the review charts'
`Donut` and `review.css` (`insights.jsx:6-7`), `PageHead`/`PageBar` from `ux/PageKit`, `DateField`/`DateRangeField`, the
shared dialog, `Alert`/`Loading` and `useTopics`. No market data is read.

### 3.3 Kundali (`/vdesk/kundali`)

> **Rewritten on 29 Dec 2026; the description below is of the page before that.** The page is now a shell (`Kundali.jsx`) with a
> people menu and tabs (`Tabs.jsx`), a form that makes a new Kundali (`BirthForm.jsx`), the state of the AI's reading
> (`ReadingBar.jsx`), the zodiac wheel and the ashtakavarga blocks drawn in perspective as SVG (`SkyWheel.jsx`), shared pieces
> (`parts.jsx`) and the papers (`Papers.jsx`, unchanged). It is held by `Kundali.test.js` and `making.test.js`. The server side is in
> `03-server-personal.md`, section 3.7.


**Route and access.** `AdminApp.jsx:264`, `<Gate superOnly>`. The server guards every route with `requireSuper`
(`server/kundali.js:259-315`). It does not use the shared `Shell`: it draws its own sticky header with a link back to the
private home, a print button and a light/dark toggle (`Kundali.jsx:513-540`), sets the document title and
`<html lang="hi">` while mounted and restores them on leave (`:458-467`).

**What it is.** A page in Hindi that displays a birth chart and its written reading. The file header says the page holds
nothing about a person: the chart, its reading and the papers come from the server and only to a superadmin's session
(`Kundali.jsx:3-5`, `jyotish.js:1-3`). What lives in the bundle is the same for every chart: sign and planet names, the
Vimshottari dasha arithmetic, the drawing of a chart and the page layout.

**Data in.** `GET /api/admin/kundali` returns `{ chart, documents, limits, chartAt }` once on mount, and again when the live
topic `kundali` fires (`Kundali.jsx:468-477`). No polling. If `chart` is missing the page shows an explanation and the
papers panel only (`:550-558,490`).

**Sections.** The jump bar lists up to 14 sections (`Kundali.jsx:46-61`): summary, birth details, the charts, planets,
houses, yogas, doshas, dasha, transits, analysis, auspicious colours, remedies, "things to check", papers. Doshas and
transits are listed only when the chart carries them (`:490`). Everything shown comes from fields of the server's chart
object; the page does no astrology except the dasha and the "which house is a sign" count (below). Folds ("read more")
are `<details>`; a `beforeprint` handler opens all of them and `afterprint` closes the ones it opened (`:492-508`).

**Charts.** `KundaliChart` draws a North-Indian square: the houses never move, house 1 is the top diamond, each house shows
its sign number and the planets in it as short Hindi marks, three to a line in the diamonds and two in the corner triangles
(`KundaliChart.jsx:11-26,34-83`). Retrograde and combust marks are added only on the first chart, and not for the two
nodes, which are always retrograde (`Kundali.jsx:479-488,612`).

**Dasha.** `Dasha` computes, in the browser, what runs today from the chart's `dasha` record (first lord, balance, birth
date). It lets the user open a great period for its sub-periods and one of those for its sub-sub-periods
(`Kundali.jsx:120-236`). The arithmetic is in `jyotish.js` (section 5). The "today" for it is taken once at mount
(`Kundali.jsx:121,509`).

**Papers panel (`Papers`, `Kundali.jsx:239-450`).** A superadmin can read a stored PDF or image inline (fetched with the
session and shown from a Blob URL that is revoked on close, `:251-273`), open it in a tab, download it, rename it, remove it
(asked first), and add one. Upload is in parts of 2 MB (`PART`, `:28`): one `POST /api/admin/kundali/upload?id&part&of&name`
per part with raw bytes (`:275-295`), restricted by file name to `.pdf .jpg .jpeg .png .webp` before sending (`:278`) and
by the server's `limits.maxFile`. The chart file itself can be exported (`GET /api/admin/kundali/chart/export`) and
imported (`PUT /api/admin/kundali/chart`, raw bytes), which is how it is carried to another server (`:335-351,417-437`).

**Connection to trading.** None in the data. The page text itself ties astrology to the site (an "auspicious colours and
this website's colours" section, `:885-937`; an analysis block whose id `trading` is styled as a key block, `:866`), but the
code only renders what the server sends. It borrows `useDeskTheme` from `stock/analyzer/theme` (`:20`), the dialog and `Loading`.

### 3.4 Mandir (`temple/`; no route of its own)

**Where it appears.** `TempleProvider` wraps every private route (`AdminApp.jsx:238-273`). `TempleButton` (an "ॐ" play/pause
button) sits in the header of `Shell` (`Shell.jsx:117`) and in the trading terminal's `TopBar` (`stock/terminal/TopBar.jsx:256`).
`TempleCard` is the full control panel, shown as the "mandir" panel of the home page's system row (`SystemRow.jsx:145`).

**What it does.** Plays background audio (a list of audio or video files the superadmin uploads, or one direct audio link)
softly on every private page, from a single `<video>` element created once, used for audio and video alike, and kept out of
the page unless a video's picture is shown inside the card (`Temple.jsx:183-239,416-434`). Behaviour, all from
`Temple.jsx`:
- Source and list come from `GET /api/admin/temple` on mount and whenever the user object changes (`:131-139`); no polling and
  no live-topic subscription (the server maps the route to topic `system`, `server/live.js:71`, but this code never subscribes,
  so another device's change is not seen until reload; after an upload or edit the answer is applied directly through `apply`).
- Volume: default 0.01 (1%) (`:29`), the owner's default from settings, overridden per device in `localStorage`
  `vpt.temple.vol`; steps of 1% below 10% and 5% above (`:77-81`).
- Auto: with more than one file, ON plays the next file when one ends and wraps to the first; OFF loops the file playing
  (`:125,203-212,266-269`). The owner's choice is saved on the server (`PUT /api/admin/temple {auto}`, `:368-385`); an
  admin's own choice is kept in `localStorage` `vpt.temple.auto` and never changes the server (`:94-97,370-374`).
- With Auto on, a file that errors is skipped, until every file has failed in a row (`:213-223`).
- The current file id is remembered in `localStorage` `vpt.temple.cur` (`:98,146-148`); "Stopped for this visit" is
  `sessionStorage` `vpt.temple.closed` (`:27,99,393-399`).
- Browsers refuse sound before a gesture: on `NotAllowedError` the state becomes "blocked" and a one-shot capture listener on
  the first `pointerdown`/`keydown` starts it (`:150-178`). With the owner's `autoplay` setting on, it tries to start by
  itself when a page opens (`:284-287`).
- One tab plays at a time: a `BroadcastChannel` named `vpt-temple`; a tab that starts announces `playing` and others pause
  into "other-tab"; a tab that closes announces `released` and a waiting tab takes over (`:295-321`). Each tab has a random id
  from `Math.random` (`:106`).
- YouTube links cannot play as background audio (the code and the card explain that YouTube's terms forbid it), so such a
  source is shown only as a link (`:11-13,73`, `TempleCard.jsx:350-358`). `kind` is `library`, `url` or `youtube`.

**Owner controls in the card (`TempleCard.jsx`).** Add several files at once, each uploaded in 2 MB parts one after another
(`POST /api/admin/temple/upload?id&part&of&name&type`, `:18-58`); the client-side limit comes from the server's
`limits.maxFile` with a fallback of 200 MB, and the card text says 200 MB each and 2 GB in all (`:39,364`). Move a file up or
down (`PUT /api/admin/temple/library/order`), remove it (`DELETE /api/admin/temple/library/:id`, asked first), use a link
instead, set the default volume and the "start by itself" flag, go back to the default, or play the uploaded list again
(`PUT /api/admin/temple`, `:207-280`). Files stream from `GET /api/admin/temple/media/:id`, guarded by `requireAdmin`
(`server/temple.js:343`). The card shows one fixed verse line from the Hanuman Chalisa (`VERSES[0]`, `:346`) and a 72 px
logo image `/logo/PanchmukhiHanuman_logo-192.png` (`:301`).

**Failure.** A play error shows "The audio could not be played" or "The file could not be loaded" and the state "error";
a missing server file is reported by `settings.missing` (`TempleCard.jsx:349`). Market hours do not matter.

**Connection to trading.** The only coupling is a button in the terminal's top bar and the home page's system row. It
plays no market sound and reads no market data.

### 3.5 Market Academy (`/vdesk/academy`)

**Route and access.** `AdminApp.jsx:270`, `<Gate>` only (any signed-in admin). Reading routes are open to admins; the
writing routes are superadmin-only on the client (`useWriter.can`, `parts.jsx:255`) and guarded on the server by
`...run` or `requireSuper` (`server/academy/routes.js:60-67`; the exact guard definitions were not read). The home page links to
it from the Learning card (`src/admin/LearningCard.jsx:69`, rendered at `Dashboard.jsx:678`).

**What it is.** A course on the Indian market in 16 modules, written once by AI and saved in the database, afterwards read,
tested and revised with no AI call (`Academy.jsx:1-3`). It is learning content, not a trading signal: the page says
"for learning only", all examples are hypothetical (`Academy.jsx:120`, `Reader.jsx:296,310`).

**Navigation.** Where you are is in the URL query string, so Back works and a link can point at a chapter: `?tab=` (course,
glossary, practice, revision, saved, writing), `?chapter=`, `?test=` (the module test), `?term=`, `?module=` (which module
to open on the map) (`Academy.jsx:82-103`). The header comment names `?module-test=`, but the code reads `?test=`.
Changing view calls `window.scrollTo(0, 0)` (`:93`).

**Data in and refresh.** Every view reads through `useRead(url, {topics})` (`useRead.js`): fetch at once, refetch whenever
the live topic fires (default `["academy"]`; the overview also listens to `academy-me`, one person's progress), and every
120,000 ms as a safety net, via `everyVisible` with `catchUp: true` (`useRead.js:8-25`). A failed refresh keeps what is on
screen. Endpoints (all GET): `/api/admin/academy` (overview), `/chapter/:id`, `/quiz/:module`, `/glossary`, `/term/:slug`,
`/practice`, `/revision`, `/saved`, `/studio`, `/search?q=` (debounced 250 ms, at least 2 characters, newest answer wins,
`Academy.jsx:28-45`), and `/export` (a download link). Server routes: `server/academy/routes.js:34-67`.

**Views.**
- Course map (`Course.jsx`): "Carry on / Start here", revision due, three weakest chapters, a banner while the course is
  being written, then 16 foldable module cards with chapter lists and a test row.
- Chapter (`Reader.jsx`): in fixed teaching order: official-source card, diagrams, fixed tables, introduction, basic concepts,
  numbered subchapters (each with a comparison, "why it matters" and a hypothetical example), worked scenarios, practical
  examples, term cards, comparison tables, bullish/bearish/limits, misconceptions, applications, summary, knowledge check, the
  reader's note, who wrote it, and (superadmin) the parts list with versions. Opening a chapter records one visit
  (`POST /me/visit`, `:174-178`); "Mark as read" posts `/me/read`.
- Module test (`Quiz.jsx`): 10 multiple-choice questions marked by the server (`POST /me/quiz/:module` with the answers),
  5 scenario questions with a write-first box and reveal, and terms to remember; a stale answer key reloads
  (`e.code === "stale"`, `:41`).
- Glossary (`Glossary.jsx`): all terms, searchable by words in term, full form and meaning, filtered by module; with no filter
  it shows one letter at a time because of nearly 600 terms (`:67`).
- Practice (`Practice.jsx`): scenario drill (by topic, only those with a written interpretation by default) and term
  flashcards (those from chapters read, if at least 10, else all, `:32-35`). Order is a deterministic shuffle seeded by a
  counter so a live refresh does not jump to another question (`order`, `:10-19`).
- Revision (`Revision.jsx`): the server's due queue, one card at a time; multiple-choice items are self-marked right or wrong,
  the rest by "I knew it / Partly / I missed it" (`POST /me/mark`). The comment gives the schedule (at once, then 1, 3, 7 and
  21 days) and the weak-chapter rule (fewer than 7 in 10 recent answers right, `:119`); both are server rules.
- My notes (`Saved.jsx`): bookmarks and notes, newest first.
- Writing (`Studio.jsx`): the AI course-writer's job state, failures, per-module write buttons, the offline copy download, and
  the writer's log (see the AI section below).

**Diagrams.** `figures.jsx` draws 12 candle formations, 14 chart patterns, 2 option payoffs and a candle anatomy as SVG from
numbers kept in code, so "a shape is never a model's guess" (`figures.jsx:1-3,8-47`). They are illustrations, not prices.

**AI writing.** Described in 4.5 and 7(g). The content is generated server-side, saved with its model, company and date,
earlier versions can be restored (`POST /write/restore`), and each reading page shows "Written by ... Checked automatically
for completeness, not proven correct" (`parts.jsx:239-244`).

**Failure.** Each view shows the server's error text in an alert or a skeleton while loading; an unwritten part says so
and links to the Writing tab (`Course.jsx:73-88`).

**Connection to trading.** None in data. It borrows the trading terminal's stylesheets `stock/analyzer/analyzer.css` and
`stock/terminal/pages.css` and the `an-card`/`tm-page` classes (`Academy.jsx:21-22,116`), plus `PageHead`/`PageBar`, `Shell`,
`snack`, `Skeleton`, `everyVisible`.

### 3.6 Social Media (`/vdesk/social`)

**Route and access.** `AdminApp.jsx:261`, `<Gate>` (any admin). Reading routes use `requireAdmin`; writes (settings, sources,
keys) use `requireSuper` (`server/app.js:1290-1325`). The home page opens it in a new tab (`Dashboard.jsx:472`).

**What it aggregates.** News and posts from sources the owner configures: RSS news sites, Google News searches, YouTube
channels, Reddit communities, X accounts and NSE announcements, kept by `SocialService` on the server and organised there by
rules and, when needed, an AI model (header `Social.jsx:1-17`; server `server/social/service.js`, `extract.js`, `feeds.js`, not
read by this pass). Source kinds on the page: `rss`, `google`, `youtube`, `reddit`, `x` (`Social.jsx:31`) and minimum
polling intervals 5, 10, 15, 10 and 15 minutes (`:40`). No login to any platform is used; X is read through its API with the
owner's bearer token, kept encrypted on the server (`:538-555`).

**Data in and refresh.** Three reads and one stream:
- `GET /api/admin/social` (settings, status, watch), `/feed?limit=150[&relevant=1]`, `/digest?hours=24`
  (`Social.jsx:581-600`).
- A raw `EventSource("/api/admin/social/stream")` (not the shared live hub): events `hello` (sets "live"), `items` and
  `organised` (each reloads the feed and the digest), `onerror` clears "live" (`:611-628`; server `app.js:1290`).
- Timers: the feed every 20,000 ms without the stream and every 120,000 ms with it; the digest and the settings every 60,000 ms;
  all skipped while the tab is hidden (`:29-30,630-641`).
- The feed re-reads whenever the "market-related only" switch changes (`:582-609`). Items that arrive since the last read are
  highlighted for 12 s (`:586-592`). "How long ago" uses the server's clock (`now` from `d.at`, `:596`).
- "Read now" `POST /refresh` makes the server read every source at once (limit 20 per 10 minutes server-side).

**What the page shows.** A scrolling ticker of the 14 newest market-related items (`:68-91,680`); a live feed with filters
(source kind, market-only, free-text search, a stock chosen from the radar, a sector chosen from the heat map); and the
"Organized for trading" column from the digest: the brief (desk's own rule-based brief, or the AI's), the 24-hour news mood
(score from -100 to +100; label tones at +/-0.2 of the scaled score, `:42`), the 12 top stocks named, sectors, and high-impact
alerts with event-type counts (`:139-366`). Each item shows tone in words and arrows, impact, event, symbols, sectors, and a
badge "AI" or "rules" saying who organised it (`:94-136`).

**Does it reach traders' screens? Yes, three ways (verified by search).**
1. The browser: the home page reads `/api/admin/social/digest?hours=24` (`Dashboard.jsx:431-435` every 60 s on topic `social`;
   `src/admin/home/useHomeData.js:71` every 180 s). Both show the mood and headlines in a strip and link here.
2. The server's forecasting engines read it per stock through `social.forSymbol(...)`: `server/daypicks.js:334`
   (18 h), `server/picks.js:282` (18 h), `server/horizon.js:815`, `server/open-forecast.js:160`, `server/flight.js:376` (6 h),
   `server/market/service.js:1335`; and the digest or the mood as a whole by `server/home-brief.js:60`,
   `server/market/premarket.js:172-174` (added to a pre-market score with weight 0.5 live, 0.7 otherwise, when at least 5
   items), `server/index-history.js:383`, `server/flight.js:625`. The page text says the same: "one input to the forecast and
   plans" (`Social.jsx:799`).
3. Alerts: with "alert me" on, a high-impact item on an open position or tracked stock goes to Telegram or WhatsApp, at most
   one per stock every 30 minutes and 12 a day (`:535`; implemented in `server/social-watch.js`, not read).

**Settings (superadmin, `SettingsPanel`, `:369-558`).** Sources on/off, add (kind, address, name, interval), remove (asked
first), one-click suggestions; sectors to track; keywords; stocks to track; the AI mode and hourly budget; "brief by itself";
alerts; the X token. Details in 4.6 and 7(g).

**Failure.** A failed read shows the error in an alert (`:732`); a failing source shows its error and counts as "down"; without
the stream the page polls (`live` false). Market hours do not stop it: news arrives around the clock.

## 4. Interfaces

Front-end scope: routes, component trees, state and API calls. (Server routes are cited only to show the guard.)

### 4.1 Loans

**Route.** `/vdesk/loans`, superadmins only (`AdminApp.jsx:268`). Tabs: This month, Schedules, Loans, Analysis, History
(`Loans.jsx:34-40`).

**Component tree.**
```
LoansPage (Shell crumb="Loans" wide; .tm-page[data-view=loans])
└─ Loans
   ├─ PageHead (Upload loan documents, Add a loan)
   ├─ PageBar (4 KPIs, tabs, refresh)
   ├─ LoanForm (add/change; cash or bank)            ← when form state is set
   ├─ Upload                                         ← when upload state is set
   │   ├─ FileList · ScheduleCard · Source · PaidChoice   (ReviewParts.jsx)
   │   └─ DetailBoxes → GrowText / DateField              (DetailsPanel.jsx)
   ├─ Glance · Attention · Downloads
   ├─ PagePart month:    Rows(mode=month) · CashLoans → PaymentForm
   ├─ PagePart schedule: loan chips · Schedule → Rows(mode=loan) · ComingMonths · LoanDetails · Documents → DocViewer
   ├─ PagePart loans:    loan cards · Removed loans
   ├─ PagePart analysis: Analysis → Where · Years · WhatIf · FreeAi
   ├─ PagePart history
   ├─ SavedFoot
   └─ MonthDialog (portal into .adm)
```

**State.** All local `useState` in `Loans` (`Loans.jsx:781-792`): `state {data,error}`, `tab`, `month`, `loanId`,
`form`, `editing`, `busy`, `scope`, `upload`. The active tab is kept in `sessionStorage` under `wk-tab:loans`
(`usePageTab`, `src/admin/ux/PageKit.jsx:194-217`). Contexts read: preferences for "Hide amounts"
(`loans/shared.jsx:11-15`) and the shared dialog (`Loans.jsx:790`). No `localStorage`.

**API calls.**

| Method and path | Trigger | Where |
|---|---|---|
| GET `/api/admin/loans` | mount; every 60 s while visible; live topic `loans`; Refresh button | `Loans.jsx:794-810,1004` |
| POST `/api/admin/loans` · PUT `/api/admin/loans/:id` | loan form submit; cash-loan remark | `Loans.jsx:861`, `CashLoans.jsx:61` |
| PUT `/api/admin/loans/:id/months/:month` | tick, remark, month dialog | `Loans.jsx:829,843` |
| POST `/api/admin/loans/:id/paid-upto` | "Paid up to… → Mark paid" | `Loans.jsx:892` |
| POST `/api/admin/loans/:id/settle` | cash loan "Is paid?" | `Loans.jsx:906` |
| DELETE `/api/admin/loans/:id` · POST `…/:id/restore` | Remove, Undo, Bring back | `Loans.jsx:880,881,1228` |
| POST/PUT/DELETE `/api/admin/loans/:id/payments[/:pid]` | cash repayments | `CashLoans.jsx:63,156` |
| PUT `/api/admin/loans/:id/details` | Save the details | `DetailsPanel.jsx:115` |
| POST `/api/admin/loans/documents/read?name=` (raw fetch) | each chosen file | `intake.js:45-49` |
| POST `/api/admin/loans/documents/combine` | after every read / AI step / include toggle | `Upload.jsx:94` |
| POST `/api/admin/loans/documents/:token/ai` | queued automatically when ticked; "Read them with free AI" | `Upload.jsx:141` |
| GET then POST `/api/admin/loans/documents/:token/page/:page` (raw fetch) | each scanned page | `intake.js:58,64` |
| POST `/api/admin/loans/documents/:token/hint` | "Work it out" | `Upload.jsx:233` |
| POST `/api/admin/loans/documents/apply-all` | Save to the loan book | `Upload.jsx:335` |
| DELETE `/api/admin/loans/documents/:token` | Take off, Close, Discard, left-out files | `Upload.jsx:125,207,244,336` |
| GET `/api/admin/loans/:id/documents/:docId` (raw fetch and plain link) | View, Download | `DocViewer.jsx:27,76`, `Loans.jsx:609` |
| GET `/api/admin/loans/:id/documents/:docId/view` | View | `DocViewer.jsx:24` |
| DELETE `/api/admin/loans/:id/documents/:docId` | Remove a document | `Loans.jsx:918` |
| POST `/api/admin/loans/ai/insights` | "Analyse with free AI" | `Analysis.jsx:233` |
| POST `/api/admin/loans/ai/ask` | "Ask" | `Analysis.jsx:267` |

### 4.2 Expenses

**Route.** `/vdesk/expenses`, superadmins only. One page, no URL state; the "part" (Overview, AI review, Add & entries,
Analysis, History) is local state that scrolls to a `data-part` section (`Expenses.jsx:51-57,182,255-258`).

**Component tree.**
```
Expenses (Shell crumb="Expenses" wide)
└─ .ex.ex--kite
   ├─ PageHead (New entry · Compare switch · Export CSV)
   ├─ PageBar (5 KPIs, 5 part tabs)
   ├─ filters: period chips · month arrows · DateRangeField · search · group · paid by
   ├─ Scorecard ×5 (Sparkline)
   ├─ TrendLine | StackBars   ·   Donut
   ├─ PageAi (AI money review)  ·  PaceCard (TrendLine)
   ├─ EntryForm (DateField)  ·  entries table (sort, month subtotals)
   ├─ HeatCard · MoversCard · RecurringCard · FixedCard (shared review Donut)
   ├─ RankBars (top categories) · RankBars (Stock Market costs) · Columns (weekday) · MethodPie + RankBars
   └─ every-month/year table with segment bar and legend
```

**State.** Local `useState`: `data`, `error`, `msg`, `busy`, `period` (null = this month), `q`, `group`, `method`, `sort`,
`form`, `shown`, `unit`, `view`, `compare`, `part` (`Expenses.jsx:166-182`). No `localStorage` or `sessionStorage`. Context
read: the dialog (`useDialog`). Derived values are `useMemo` chains over `items`.

**API calls.**

| Method and path | Trigger | Where |
|---|---|---|
| GET `/api/admin/expenses` | mount; live topic `expenses` (1 s gap) | `Expenses.jsx:191-204` |
| POST `/api/admin/expenses` | Add expense | `:303` |
| PUT `/api/admin/expenses/:id` | Save the change | `:298` |
| DELETE `/api/admin/expenses/:id` | Remove, after the dialog | `:336` |
| GET `/api/admin/expenses/review` | `usePageReview`: mount, every 120 s while visible, live topics `research`, `market` | `stock/review/PageAi.jsx:50-57` |
| POST `/api/admin/expenses/review/ai` | "Review again (free)" or "Review with this model (paid)" | `PageAi.jsx:87` |

### 4.3 Kundali

**Route.** `/vdesk/kundali`, superadmins only (own header, not `Shell`).

**Component tree.** `Kundali` → header (back link, Print, theme toggle, jump nav) → hero (name from the server's record,
tiles, today's dasha `Dasha brief`, key points) → `Section` blocks (birth tables; `KundaliChart` ×n; planets table; shadbala
bars; houses; yogas with `Fold`; doshas; `Dasha` with three cards; transits; analysis; colours; remedies; sadhana; checks) →
`Papers` (list, viewer iframe/img, add, chart-file export/import).

**State.** `view`, `error`; in `Papers`: `busy`, `msg`, `shown`, `naming`; in `Dasha`: `open`, `openAd`
(`Kundali.jsx:121-124,241-245,455-456`). Theme comes from `useDeskTheme` (shared with the trading desk; it persists its own
choice, defined in `stock/analyzer/theme`, not read). No storage keys of its own.

**API calls.**

| Method and path | Trigger | Where |
|---|---|---|
| GET `/api/admin/kundali` | mount; live topic `kundali` | `Kundali.jsx:468-477` |
| GET `/api/admin/kundali/documents/:id` (raw fetch; also plain links for open and download with `?download=1`) | "read here" | `:265,385,388` |
| POST `/api/admin/kundali/upload?id&part&of&name` (raw bytes, header `X-Requested-With: vpt`) | add a paper, once per 2 MB part | `:34-44,287` |
| PUT `/api/admin/kundali/documents/:id` `{label}` | rename | `:304` |
| DELETE `/api/admin/kundali/documents/:id` | remove, after the dialog | `:328` |
| PUT `/api/admin/kundali/chart` (raw bytes) | import the chart file | `:345` |
| GET `/api/admin/kundali/chart/export` (link, download) | export | `:425` |

### 4.4 Mandir

**Route.** None. Provider around all private routes; button in `Shell` and in the terminal `TopBar`; card in the home page's
system row.

**State.** In `TempleProvider`: `settings`, `state` (idle, playing, paused, blocked, other-tab, closed, error, youtube),
`error`, `volume`, `ownAuto`, `curId`, `closed`, plus refs for the media element, a "user paused" flag, a "switching" flag,
`errorsInRow`, the channel and a tab id (`Temple.jsx:86-108`). Storage: `localStorage` `vpt.temple.vol`, `vpt.temple.cur`,
`vpt.temple.auto`; `sessionStorage` `vpt.temple.closed` (`:24-27`). Cross-tab: `BroadcastChannel("vpt-temple")` (`:28,298`).
Context: `useAuth` (role) and the dialog in the card.

**API calls.**

| Method and path | Trigger | Where |
|---|---|---|
| GET `/api/admin/temple` | mount and when `user` changes | `Temple.jsx:131-139` |
| PUT `/api/admin/temple` `{auto}` | owner's Auto switch | `:377` |
| PUT `/api/admin/temple` `{link,label}`, `{volume,autoplay}`, `{useLibrary}`, `{reset}` | settings panel | `TempleCard.jsx:220` |
| POST `/api/admin/temple/upload?id&part&of&name&type` (raw bytes) | Add files, 2 MB parts | `TempleCard.jsx:26` |
| PUT `/api/admin/temple/library/order` `{ids}` | up/down arrows | `:107` |
| DELETE `/api/admin/temple/library/:id` | remove, after the dialog | `:111` |
| GET `/api/admin/temple/media/:id` | the media element's `src` | `Temple.jsx:120` |

### 4.5 Academy

**Route and tabs.** `/vdesk/academy` with `?tab=course|glossary|practice|revision|saved|writing`, plus `?chapter=`, `?test=`,
`?term=`, `?module=` (`Academy.jsx:25,82-88`). Tab bar is `PageBar` with a revision-due count badge (`:123-140`).

**Component tree.**
```
Academy (Shell crumb="Market Academy" wide)
└─ AcademyView (.tm-page.acd[data-view=academy])
   ├─ PageHead + SearchBox (when no chapter/test/term is open)  /  SearchBox under the bar (when one is)
   ├─ PageBar (4 KPIs: chapters read, parts written, revision due, term cards; 6 tabs)
   └─ one of: Reader | Quiz | TermPage | Glossary | Practice | Revision | Saved | Studio | Course
      Reader: OfficialCard · Figures · DataTable · Prose/Bullets · Reveal+SelfMark · TermCard · NoteBox · WrittenBy · Parts(Versions)
```

**State.** The view is in the URL (`useSearchParams`). Local state per view (answers and result in `Quiz`, shuffle seed and
position in `Practice`, queue and "sent" set in `Revision`, letter/query in `Glossary`, open modules in `Course`). A person's
progress, bookmarks and notes live on the server per user. No `localStorage` or `sessionStorage`.

**API calls.**

| Method and path | Trigger | Where |
|---|---|---|
| GET `/api/admin/academy` | `useRead`: mount, topics `academy` and `academy-me`, 120 s | `Academy.jsx:88` |
| GET `/api/admin/academy/chapter/:id`, `/quiz/:module`, `/term/:slug`, `/glossary`, `/practice`, `/revision`, `/saved`, `/studio` | each view's `useRead`; `/saved` listens to `academy-me` only | `Reader.jsx:168`, `Quiz.jsx:12`, `Glossary.jsx:13,56`, `Practice.jsx:23`, `Revision.jsx:15`, `Saved.jsx:15`, `Studio.jsx:15` |
| GET `/api/admin/academy/search?q=` | typing, 250 ms debounce, 2+ characters | `Academy.jsx:40` |
| GET `/api/admin/academy/export` (link, download) | "Download the offline copy" | `Studio.jsx:136` |
| POST `/api/admin/academy/me/visit` | a chapter opened | `Reader.jsx:177` |
| POST `/me/read`, `/me/bookmark`, `/me/note`, `/me/mark`, `/me/quiz/:module` | read tick, bookmark, note, self-rating, test answers | `Reader.jsx:209`, `parts.jsx:129,163,191`, `Revision.jsx:31`, `Quiz.jsx:36` |
| POST `/write/start`, `/write/paid`, `/write/pause`, `/write/resume`, `/write/restore` | AI writing controls (superadmin) | `parts.jsx:275,289`, `Studio.jsx:64,69`, `Reader.jsx:101` |

AI controls in this folder: see 7(g).

### 4.6 Social

**Route.** `/vdesk/social`; any admin reads, the superadmin sees the settings gear (`Social.jsx:562-563,702`).

**Component tree.** `Social` (Shell crumb="Social Media" wide) → `PageHead` (Read now, gear) → `PageBar` (5 KPIs, no tabs)
→ status line → `SettingsPanel` (owner, toggled) → `Ticker` → grid: live feed (`Item` list) and aside (`Brief`, `Mood`,
`Radar`, `Sectors`, `Alerts`).

**State.** Local: `cfg`, `feed`, `digest`, `err`, `msg`, `busy`, `group`, `onlyMarket` (default true), `sector`, `symbol`, `q`,
`showSet`, `fresh`, `now`, `live`, plus a ref of seen item ids (`Social.jsx:562-579`). No browser storage.

**API calls.**

| Method and path | Trigger | Where |
|---|---|---|
| GET `/api/admin/social` | mount; every 60 s while visible | `Social.jsx:581,602-605,632-636` |
| GET `/api/admin/social/feed?limit=150[&relevant=1]` | mount and filter change; stream events; 20 s (no stream) or 120 s (stream) | `:582-609,630` |
| GET `/api/admin/social/digest?hours=24` | mount; stream events; every 60 s | `:600,632-636` |
| SSE `/api/admin/social/stream` | page open | `:615` |
| POST `/api/admin/social/refresh` | "Read now" | `:647` |
| POST `/api/admin/social/brief` | "Ask the AI" / "Rewrite with AI" | `:660` |
| PUT `/api/admin/social/settings` | any setting | `:398` |
| POST `/api/admin/social/sources`, PUT/DELETE `.../sources/:id` | add, one-click suggestion, switch, remove | `:401,406,431,483` |
| PUT `/api/admin/social/creds` | X token save or remove | `:410,548` |

**Live topics and storage.** The page uses its own `EventSource`, not the shared hub in `src/admin/live.js`. The shared hub's
topic `social` (`server/live.js:68,269`) is used only by the home page (`Dashboard.jsx:435`).

### 4.7 What each page shares with the trading features

| Page | Shared with the trading area (imports, verified) | Own look |
|---|---|---|
| Loans | `Shell`, `PageKit` (`PageBar`, `PageHead`, `PagePart`, `SectionHead`, `usePageTab`), `DatePicker`, dialog, `snack`, `Skeleton`, `visible.everyVisible`, `prefs`, `privacy.hideAmounts`, `stock/terminal/pages.css`, `.xp-chip` from `stock/expiry.css` | `loans.css` |
| Expenses | `Shell`, `PageKit`, `DatePicker`, dialog, `live.useTopics`, `stock/review/PageAi` (+ `usePageReview`), `stock/review/charts` `Donut`, `stock/review/review.css` | `expenses.css`, `expenses-kite.css` |
| Kundali | `stock/analyzer/theme` `useDeskTheme`, dialog, `ui.Loading`, `live.useTopics`, `paths` | own header, `kundali.css` |
| Mandir | `auth`, `api`, dialog, `ui.Alert`; surfaces in `Shell` and the terminal `TopBar` | `temple.css` |
| Academy | `Shell`, `PageKit`, `Skeleton`, `snack`, `auth`, dialog, `visible`, `stock/analyzer/analyzer.css`, `stock/terminal/pages.css` | `academy.css` |
| Social | `Shell`, `PageKit`, `ui` (`Alert`, `GearButton`), `auth`, dialog; its data feeds the server's forecasting engines | `social.css` |

No page in this scope imports a trading chart component other than Expenses (`stock/review/charts` `Donut`); no page reads
Kite, quotes, positions or orders.

## 5. Calculations, indicators, signals, scores and predictions

None of the six areas computes a market indicator, trading signal or price prediction in the browser. The arithmetic
that does exist is listed here.

### 5.1 Loans (`loans/loanData.js`)

- **Days to an EMI**: `daysFrom(today, date)` = whole days between the two dates parsed as UTC midnights
  (`loanData.js:16`). `today` is the server's string, so the browser clock is not used.
- **Interest left after a month**: today's `summary.interestRemaining` plus the interest of every paid row later than
  that month (`loanData.js:35-39`).
- **Form preview** (`previewOf`, `loanData.js:83-101`): rows to be made = months from the first EMI to today inclusive,
  clamped to 0–600; one month's interest = `start × rate ÷ 1200`; principal = EMI − interest; `short` when that is ≤ 0.
- **Payoff** (`payoff`, `loanData.js:270-282`): month by month, interest = `left × rate ÷ 1200`; returns `null` when the
  EMI does not exceed the interest; stops when the balance is ≤ 0.005 or after 1,200 months.
- **Prepayment what-if** (`simulate`, `loanData.js:284-296`): subtract a lump sum; in "keep the months" mode the new
  EMI is the standard annuity `bal·m·(1+m)^n / ((1+m)^n − 1)` with `m = rate/1200` and `n` the months the untouched
  loan would take; otherwise the EMI stays and an optional monthly extra is added. The comment says it is "the same sum
  as the server's" (`loanData.js:283`).
- **Where prepaying saves most** (`prepayRank`, `loanData.js:299-311`): for each open loan with rate > 0, the interest
  saved by ₹1,00,000 paid now (or the outstanding if smaller), ranked by saving per rupee.
- **Financial year** (`financialYear`, `byYear`, `loanData.js:314-335`): April–March; principal (plus part-payments)
  and interest of all rows and months to come, and the ticked-paid part.
- **Statement cross-check**: passes within ₹5 (`Upload.jsx:311`).
- **Rounding**: `r2` rounds to paise with `Math.round(x*100)/100` (`loanData.js:5`); sums of floating-point amounts are
  rounded once at the end.
- **Determinism and time**: `Date.now()` is used only for the upload panel's React key (`Loans.jsx:927`) and the
  "Generated" stamp in downloads (`loanData.js:265`). Times are shown in `Asia/Kolkata` (`shared.jsx:7-8`); "ticked on"
  dates add 5.5 hours to the UTC stamp (`loanData.js:23,147`). No look-ahead or NSE session question arises.

### 5.2 Expenses (`expenses/ledger.js`)

- **Rounding.** Totals use `Math.round(sum * 100) / 100` (`ledger.js:109`); every bucket total is rounded the same way.
- **Per day** = period total ÷ `daysSoFar` (`ledger.js:81-84`): the days from the period's start to today (or its end, if it is
  over), at least 1. For an all-time period the end is the last entry's date, so "per day" is over the span of the ledger.
- **Change against the period before** (`Scorecard`, `Expenses.jsx:72`): `(now - before) / before` only when `before > 0`;
  shown with an arrow and a word, over 0.5% either way, and "more than 10 times" from a ratio of 10 (`:60`). Spending more is
  red, less is green, with the arrow so colour is not the only cue.
- **Chart axis** (`niceScale`, `ledger.js:151-157`): four steps, each step the first of 1, 2, 2.5, 5, 10 times a power of ten
  that is at least a quarter of the top value.
- **Pace** (`pace`, `ledger.js:303-327`): running total by day for this month and last month. The projection is today's
  total plus the average, over the last three months that have any entry, of what those months spent after this day of the
  month; it is `null` when no earlier month exists, "so a rent paid on the 1st is not multiplied by thirty" (`:299-302`).
  It always describes the calendar month of `today`, whatever period is selected (`PaceCard` sub-text, `insights.jsx:38`).
- **Movers** (`movers`, `ledger.js:330-342`): per category, delta of this slice against the period before; non-zero deltas,
  sorted by absolute change, top 6.
- **Costs that come round** (`recurring`, `ledger.js:349-378`): looks at the three whole months before today. A category
  qualifies when it appears in at least two of them, no more than twice in any of those months, and the largest month total
  is within 35% of the smallest (`max <= min × 1.35`). "Typical" is the median of the monthly totals; "day" is the median
  day of month; "entered" means the category already has an entry this month. Only the first 10 are shown
  (`insights.jsx:176`). These are heuristics, not scored or back-tested.
- **Fixed vs flexible** (`fixedSplit`, `ledger.js:400-404`): fixed = the period's entries in categories that `recurring`
  found; flexible = the rest.
- **Heat calendar** (`heat`, `ledger.js:381-397`): a day's level 1-4 is its rank among the days that have spending
  (`ceil(rank / count × 4)`), so a single large day does not wash out the others; days tied on the same total all take the
  level of the first of them because `indexOf` finds the first.
- **Sorting** (`sortItems`, `ledger.js:102-106`): by the chosen column, ties by day newest first, then by `createdAt`.
- **Time handling.** Dates are strings and weekday and month arithmetic is done on UTC midnights (`ledger.js:9,24`), so the
  browser's time zone cannot shift a day. `today` comes from the server.

### 5.3 Kundali (`kundali/jyotish.js`)

The only arithmetic in the folder is the Vimshottari dasha, a fixed cycle of nine planetary periods totalling 120 years
(`jyotish.js:35-36`: lords in the order Ketu, Venus, Sun, Moon, Mars, Rahu, Jupiter, Saturn, Mercury with years 7, 20, 6, 10,
7, 18, 16, 19, 17).
- Dates are held as `[year, month, day]` on the printed-table calendar where a year is 360 days and a month 30; a day that the
  real month lacks (a 30th of February) runs on into the next month when shown or compared (`:29-34,38-56`). The comment says
  this "reproduces the printed tables to the day".
- Great periods (`mahadashas`, `:63-76`): start of the first period = birth minus the part already elapsed
  (`full - balance` days); each next period lasts its planet's years × 360 days; the first row's displayed start is the birth
  date.
- Sub-periods (`parts`, `:79-89`): nine parts beginning with the period's own lord, each `days × planetYears / 120`; end dates
  are rounded up to a whole day (`Math.ceil(days - 1e-9)`, `:40`).
- Running on a day (`runningOn`, `:97-105`): a period holds the day when `from <= day < to`; progress is the share of the span
  elapsed, clamped to 0-1 (`:121-125`).
- `todayYmd` is India's day: UTC now plus 5.5 hours (`:108-111`). The page calls it once, at mount (`Kundali.jsx:121,509`), so a
  tab left open past midnight keeps yesterday's "running today" until reload.
- `houseOf(sign, lagna)` = `((sign - lagna) mod 12) + 1` (`:27`). `KundaliChart` places a house's sign as
  `((lagna - 1 + i) mod 12) + 1` (`KundaliChart.jsx:51`). Everything else on the page (positions, strengths, yogas, readings,
  transits) is data from the server, not computed here. The shadbala bar width is `min(100, ratio / 1.8 × 100)` and the
  marker sits at `1 / 1.8` (`Kundali.jsx:696-697`).

### 5.4 Temple, Academy, Social

- **Temple.** No calculation beyond volume steps (1% below 10%, else 5%, rounded to a hundredth, `Temple.jsx:77-81`).
- **Academy.** `Practice.order` is a seeded Fisher-Yates shuffle using the linear congruential generator
  `s = s × 1664525 + 1013904223 (mod 2^32)` and `j = (s >>> 16) mod (i + 1)` (`Practice.jsx:10-19`); the seed is 7 and
  "Shuffle" adds 11, so the same order is reproduced for the same pool. Percentages are `round(a / b × 100)` (`parts.jsx:12`).
  Test marking, the revision schedule, the weak-chapter rule and search ranking are all on the server.
- **Social.** The page computes only presentation: a tone is `up` at 0.2 or more, `down` at -0.2 or less, else flat
  (`Social.jsx:42`); the gauge position is `50 + clamp(score, -100, 100) / 2` per cent (`:141`); "ago" is whole minutes on the
  server's clock. The mood score, the radar and the sentiment of each item are computed on the server (`server/social/`, not
  read by this pass). Determinism: `Date.now()` seeds `now` until the first feed read (`:577`); `Math.random` is not used on
  the Social page.

No page here has an NSE session, pre-open, closing-auction, expiry-day or holiday question, and there is no look-ahead or
survivorship concern: none of it forecasts a price. The one place where trading time matters is the server's use of Social
output in forecasts (section 3.6), which belongs to other readers.

## 6. External dependencies

**npm packages actually imported in this scope.** `react`, `react-dom` (portal in Loans), `react-router-dom` (`Link` in
Kundali; `useSearchParams` in Academy), `jspdf` (Loans, loaded on demand, `loans/exports.js:316`). Tests import
`@testing-library/react` and jest through react-scripts. Everything else is the project's own code. No charting library:
all charts are hand-built SVG and HTML (`expenses/charts.jsx`, `academy/figures.jsx`, `kundali/KundaliChart.jsx`).

**Browser APIs.** `fetch`, `EventSource` (Social), `BroadcastChannel`, `HTMLMediaElement`, `localStorage` and
`sessionStorage` (Temple), `crypto.getRandomValues` (Kundali, Temple), `Blob` and `URL.createObjectURL` (Kundali, Loans,
Expenses CSV), `window.print` (Kundali), `matchMedia` for reduced motion (Social), `canvas` (Loans picture shrinking).

**Third-party endpoints called by this code.** None directly. Every request goes to this application's own `/api/admin/...`.
Behind them the server reads RSS feeds, Google News, YouTube, Reddit, NSE announcements and the X API (Social), and sends AI
requests to NVIDIA's free models or a paid company (Loans, Expenses, Academy, Social); those server paths belong to other
readers. The Mandir plays a direct audio URL the owner types, from the owner's browser, with no server proxy
(`Temple.jsx:121`).

**Environment variables.** None read in `src/admin/` for this scope.

**Static assets.** `/logo/PanchmukhiHanuman_logo-192.png` (`TempleCard.jsx:301`, file present at
`public/logo/PanchmukhiHanuman_logo-192.png`). Fonts named in Kundali CSS are Martel and Tiro Devanagari Hindi
(`kundali.css` header); where they are loaded from was not checked.

## 7. Observations for later phases

Nothing below was acted on.

### (a) Dead or unused code

- **verified** — `loans/Upload.jsx:24` re-exports `ACCEPT`, `sendFile`, `shrinkPicture`; nothing imports them from
  `Upload` (search: `from "\./Upload"` in `src/` finds only the default import at `loans/Loans.jsx:26`).
- **verified** — `loans/loans.css:945` `.lo-filebar` and `loans/loans.css:968` `.lo-summary` have no user (search:
  `lo-filebar|lo-summary\b` in `src/**/*.{js,jsx}` finds nothing).
- **verified** — `loans/Loans.test.js:16` has a ternary whose two branches are both `"overdue"`.
- **verified** — `expenses/ledger.js` exports `iso` (`:10`), `yearOf` (`:12`) and `monthShort` (`:20`) that no other file
  imports (search: `\biso\b|yearOf|monthShort` over `src/admin/expenses/*.jsx` and `*.test.js` finds only `ledger.js` itself;
  `lastDay` and `within` are imported only by `ledger.test.js:1`).
- **verified** — `academy/Academy.jsx:25,28` exports `TABS` and `SearchBox`, and `academy/figures.jsx:104` exports
  `FIGURE_IDS`, that only the same file or `Academy.test.js` use (search: `TABS|SearchBox|FIGURE_IDS` over `src/`).
- **verified** — the server route `GET /api/admin/academy/links` (`server/academy/routes.js:43`) has no caller in `src/`
  (search: `academy/links` over `src/` finds nothing).
- **verified** — `temple/temple.css` opens with a note that it also styles the WhatsApp, Telegram and Site-health cards
  (`temple.css:1-2`), so those cards' rules live in a file named for the Mandir.
- **verified** — the header comment of `academy/Academy.jsx:4` names the query key `?module-test=`; the code reads `?test=`
  (`Academy.jsx:84,99`).
- **suspected** — a class-level dead-CSS check was not done for the six stylesheets (about 7,500 lines); only `loans.css` has
  two confirmed dead rules (above).

### (b) Duplicated logic

- **suspected** — `loans/loanData.js:270-296` (`payoff`, `simulate`) repeats the server's prepayment sum; the comment
  at `loanData.js:283` says so. The server copy is in `server/loans.js` (not read by this reader).
- **verified** — the auto-growing textarea is written twice: `loans/shared.jsx:45-97` (`RemarksBox`) and
  `loans/DetailsPanel.jsx:21-43` (`GrowText`).
- **verified** — `loans/Analysis.jsx:80` finds the current financial year by calling `byYear` with a made-up loan
  instead of calling `financialYear(data.today.slice(0, 7))` directly (`loanData.js:314`).
- **verified** — the chunked raw-bytes upload loop (2 MB parts, random 16-hex id, `X-Requested-With: vpt`) is written twice:
  `kundali/Kundali.jsx:28,30,34-44,275-295` and `temple/TempleCard.jsx:13-14,18-33`; Loans has a third raw-bytes sender in
  `loans/intake.js:43-49`. `hex16` is copied verbatim in both.
- **verified** — the Indian-rupee formatter exists three times: `expenses/ledger.js:28-32` (`money`), `loans/loanData.js`
  (`rupees`) and, as the home and journal pages use their own, other readers will find more. Dates "18 Nov 2026" are also
  formatted in `expenses/ledger.js:22` and `loans/loanData.js` (`dayName`).
- **verified** — the Mandir card hard-codes "200 MB each and 2 GB in all" in its help text (`temple/TempleCard.jsx:364`) while
  the real limits come from `settings.limits` (`:39,152`), so the two can drift.
- **verified** — three nearly identical small "Meter/bar" widgets: `academy/Course.jsx:6-13`, `loans/shared.jsx` (`Bar`),
  `expenses/charts.jsx` (`RankBars` bar) and a `kd-bar` in `kundali/Kundali.jsx:113,695`; each has its own CSS.
- **verified** — Expenses' `Donut` (`expenses/charts.jsx:227`) and the review module's `Donut`
  (`stock/review/charts.jsx:10`, used by `expenses/insights.jsx:6`) are two different donut components in one page.

### (c) Redundant or overlapping API calls and polling

- **suspected** — every loan mutation answers with the whole book and the page stores it (`loans/Loans.jsx:813-817`);
  the same mutation also publishes the live topic `loans` (`server/live.js:40`), which makes `everyVisible` fetch
  `GET /api/admin/loans` again about 0.8 s later (`loans/Loans.jsx:805`, `src/admin/visible.js:13,39-53`). One write
  therefore costs two full-book transfers.
- **verified** — during an upload `POST …/documents/combine` runs after every single file read and every AI step
  (`loans/Upload.jsx:132,147`); with 12 files and scanned pages that is dozens of full merges.
- **suspected** — Expenses: a save merges the answer into local state and the server also publishes topic `expenses`
  (`server/live.js:254`), so `useTopics` refetches the whole ledger about 1 s later (`expenses/Expenses.jsx:200-204`,
  `live.js:217`); `GET /api/admin/expenses` returns every entry with no paging.
- **suspected** — Expenses' AI review listens to live topics `research` and `market` (`stock/review/PageAi.jsx:57`), not
  `expenses`, so a new entry does not refresh the review view; it relies on the 120 s timer.
- **verified** — Social polls on three overlapping paths while the stream is open: the stream's `items`/`organised` events,
  the 120 s feed timer, and a 60 s timer that re-reads the digest and the settings (`social/Social.jsx:611-641`). The home page
  separately reads the same digest every 60 s (`Dashboard.jsx:435`) and every 180 s (`home/useHomeData.js:71`), so two tabs
  fetch it independently.
- **verified** — the Social stream effect depends on `loadFeed`, which changes when "Market-related only" is toggled
  (`Social.jsx:582-598,611-628`), so toggling that box closes and reopens the `EventSource` and briefly shows "every 20 s".
- **verified** — Academy views each run their own `useRead` with a 120 s timer plus live topics (`academy/useRead.js:21`);
  the course overview, which carries all 16 modules and every chapter's state, is refetched on every `academy` or
  `academy-me` event, including each tick of "mark as read".
- **verified** — Temple: `GET /api/admin/temple` is read once per login; the server tags the route with topic `system`
  (`server/live.js:71`) but `Temple.jsx` subscribes to nothing, so a change made on another device (new list, owner's volume) is
  not seen until reload (`temple/Temple.jsx:131-139`).

### (d) Correctness bugs and risks

- **suspected** — `loans/loans.css:486-490` sets `.lo-pick` to a wrapping flex row (the loan chips on the Schedules
  tab, `Loans.jsx:1077`) and `loans/loans.css:1618-1621` later sets the same class to `display: grid` (meant for the
  "which schedule" fieldset, `Upload.jsx:478`). The later rule wins, so the loan chips stack one per row.
- **suspected** — `loans/Loans.jsx:1157-1160` scrolls to a loan's documents with a 60 ms timer and a query on the
  `aria-label` text; a slow render or a name containing a quote misses silently.
- **verified** — `loans/Loans.jsx:847`: the Undo action sends the opposite tick but its own success is silent and it
  does not clear `busy`; only its failure is reported.
- **suspected** — `loans/Loans.jsx:254-257` calls `interestLeftAfter` up to three times per row, each a filter over all
  the loan's rows (`loanData.js:38`); "Show all" on a 20-year loan does roughly 240 × 3 × 240 steps per render.
- **verified** — Kundali: "today" is read once at mount (`kundali/Kundali.jsx:121,509`), so the "running today" dasha and the
  "now" marks on transits do not move if the tab stays open across India's midnight.
- **verified** — `ledger.js:392` gives equal-total days the level of the first of them (`indexOf` returns the first index), so
  ties are coloured lighter than their rank would suggest; harmless but not what the comment says.
- **suspected** — `ledger.js:303-327` projection: "usual rest of the month" is the average of what the last three
  non-empty months spent after day N, which counts a single large late payment (for example an annual fee) as the usual
  pattern; `recurring` ignores any entry filter and any selected period (`Expenses.jsx:244`).
- **suspected** — `Expenses.jsx:266-268` ("Enter now" for a repeating cost) takes the first item with that category in the
  list as "the last" one for method and title; after `POST` the new item is put first regardless of its date
  (`:304`), so a back-dated entry can become "the last".
- **suspected** — Temple: after `removeAttribute("src")` (`temple/Temple.jsx:247-252`) some browsers fire an `error` event on
  the media element; the handler then shows "The file could not be loaded" (`:213-223`) although nothing was wrong.
- **verified** — Temple: every private page creates the provider's media element with `preload = "auto"` (`Temple.jsx:185`),
  so the first file is fetched in the background on every page load even when sound is off, and with the owner's `autoplay`
  setting it tries to play on each page open (`:284-287`).
- **verified** — Academy `Reader` records a visit only when the open chapter id differs from the last one recorded
  (`academy/Reader.jsx:174-178`), so returning to a chapter after an in-between chapter is recorded again, but re-opening the
  same chapter twice in a row is not.
- **verified** — Social: the state variable `fresh` is shadowed by a local function of the same name inside the stream effect
  (`social/Social.jsx:576,619`); harmless today, but it invites a bug. The 12 s highlight timer is never cleared on unmount
  (`:590`).

### (e) Performance risks

- **verified** — all of `loans/` is in the main private bundle because `AdminApp.jsx:46` imports it statically, though
  only superadmins can open it.
- **verified** — `GET /api/admin/loans` returns every loan, every monthly row, the months to come, document metadata
  and history in one payload, re-read every 60 s (`loans/Loans.jsx:805`).
- **verified** — all six pages are in the main private bundle (`AdminApp.jsx:26,43-47`); the largest are `Kundali.jsx`
  (1,072 lines, 50 KB), `Loans.jsx` (1,266 lines, 64 KB), `Expenses.jsx` (817 lines, 43 KB) and `Social.jsx` (808 lines, 39 KB).
  Kundali is Hindi text that is mostly data from the server, but its 50 KB of layout code ships to every admin.
- **suspected** — Expenses runs `applyFilters` six or seven times per render (slice, before, sliceAllGroups, beforeAllGroups,
  everything, pace input, heat input), each building a lower-cased haystack per entry when words are typed
  (`expenses/Expenses.jsx:214-246`, `ledger.js:88-98`); with a ledger of a few thousand entries a keystroke repeats that
  work, though `useMemo` limits it to changes in the inputs.
- **verified** — Social renders up to 150 feed items, each with several chips and buttons, in a plain list with no
  virtualisation (`social/Social.jsx:584,780`), and the page re-renders on every stream event. The ticker duplicates its 14
  items to loop (`:71-88`).
- **verified** — Academy's glossary lists up to nearly 600 terms at once when a filter is typed (`academy/Glossary.jsx:67-68`);
  with no filter it paginates by letter.
- **verified** — Kundali loads documents whole into memory as Blobs to show them inline (`kundali/Kundali.jsx:259-268`); the
  server limit shown is up to 60 MB by default text (`:414`).

### (f) Security and privacy

- **verified** — scanned pages and photos of loan papers are sent whole to NVIDIA's hosted model by default; the two
  consent boxes start ticked (`loans/Upload.jsx:42-43`) and the reading starts as soon as a file is read
  (`Upload.jsx:130`). The page states that a picture cannot be blanked (`Upload.jsx:424`).
- **suspected** — the file name travels in the query string of `POST …/documents/read?name=` (`loans/intake.js:46`), so
  names of loan documents can land in web-server access logs. The PDF password is in a header, not the URL.
- **verified** — `loans/intake.js` and `loans/DocViewer.jsx:27` use raw `fetch` rather than the shared `api()` wrapper,
  so they do not get its signed-out handling or request sharing; they do send `X-Requested-With: vpt`
  (`intake.js:43`).
- **verified (good)** — CSV and Excel exports neutralise formula injection (`loans/exports.js:13-14,138-139`); the
  document viewer forces the Blob type to PDF or a known image type (`loans/DocViewer.jsx:9,30`).
- **verified** — three of the six pages hold the owner's most personal records (Loans, Expenses, Kundali) and are guarded
  by `superOnly` on the client and `requireSuper` on the server (`AdminApp.jsx:264-268`, `server/expenses.js:200-215`,
  `server/kundali.js:259-315`, `server/loans.js:927-939`). The client gate is cosmetic; the server guard is what protects.
- **verified (good)** — Expenses sends the AI only totals: the page states it (`Expenses.jsx:558,813`) and the review request
  body carries only `provider` and `model` (`PageAi.jsx:87`); the totals are gathered server-side (not read).
- **verified (good)** — Kundali shows stored papers from a Blob URL created from a session-authenticated `fetch`, revoked on
  close, so the address cannot be shared (`kundali/Kundali.jsx:250-273`); it states "does not appear in search" in the footer
  (`:1069`) and its tab title never carries the person's name (`:459-466`).
- **suspected** — Kundali "open in a new tab" and "download" are plain links to `GET /api/admin/kundali/documents/:id`
  (`:385-388`); they rely on the session cookie and on the server's `requireSuper`. The chart export is also a plain GET link
  (`:425`) that returns the whole personal record as a file; the guard is `requireSuper` plus a 60-per-15-minute limiter
  (`server/kundali.js:283`).
- **verified (good)** — Social: links from outside feeds are rendered only if the server kept them as `http(s)` addresses
  (`server/social/feeds.js:53-59`, RSS path) and open with `rel="noopener noreferrer"` (`social/Social.jsx:73,107,286`). The X
  token is a password field, sent once and described as encrypted and never shown again (`:539-552`).
- **suspected** — Social's other parsers (YouTube, Reddit, X, NSE) were not read, so whether every kind sanitises `link` the
  same way is unconfirmed.
- **verified** — Temple accepts a direct audio URL typed by the owner and sets it as the media element's `src`
  (`temple/Temple.jsx:121,258`); the owner's browser then fetches it from that third party and discloses its IP address to it.
  Scheme checks are on the server (not read).
- **verified** — Academy shows an explicit warning that AI-written text can be wrong and is not advice (`Academy.jsx:120`) and
  tags text that states a changing figure with "confirm at the official source" (`parts.jsx:117-122`).

### (g) AI controls, model pickers and settings screens

- `loans/Upload.jsx:416` — checkbox "Also read them with NVIDIA's free AI" (default on).
- `loans/Upload.jsx:422` — checkbox "Read scanned pages and photos too" (default on).
- `loans/Upload.jsx:440` — button "Stop after this one"; `loans/Upload.jsx:447` — button "Read them with free AI".
- `loans/Analysis.jsx:224-231` — scope picker (all loans or one); `loans/Analysis.jsx:233` — button "Analyse with free
  AI" / "Analyse again"; `loans/Analysis.jsx:263-277` — question box and "Ask" button.
- No model picker: the model name shown is the server's `data.ai.model` (`Analysis.jsx:214`, `Upload.jsx:418`).
Expenses, Academy and Social (all new in this pass), with the model pickers called out. The two kinds of control are "free by
itself" (NVIDIA's free models, no credit) and "paid on a press".

**Expenses**
- `expenses/Expenses.jsx:557` — `PageAi` "AI money review" (compact), the shared review card. In `stock/review/PageAi.jsx`:
  a **company picker** (`aria-label="Company"`, free and paid companies marked, `:121-127`), a **model picker**
  (`aria-label="Model"`, `:131-137`), and one button, "Review again (free)" when a free company is chosen or "Review with this
  model (paid)" otherwise (`:140`). A review starts by itself on NVIDIA's free models once per page, index and session phase
  (server `page-review.js`, per the header `:2-6`). Posts to `/api/admin/expenses/review/ai` with `{ index, provider, model }`
  (`:87`); server limit 20 per hour (`server/expenses.js:211`).
- `expenses/Expenses.jsx:39-50` — the review's headings and notes (`AI_WORDS`), including "not financial advice".

**Academy** (all superadmin-only on the client, `parts.jsx:255`; server `requireSuper`, `server/academy/routes.js:31,60-67`)
- `academy/parts.jsx:269-278` — "Write (free)" / "Write again (free)": asks first when it is a rewrite
  (`:271-274`), then `POST /write/start` with `{ scope, rewrite }`. Scope types: `all`, `module`, `chapter`, `quiz`, `unit`
  (`routes.js:23-27`). The free path is NVIDIA's free models, tried in the order the server lists them
  (`Studio.jsx:48-49` prints the list); it "never moves to a paid company by itself".
- `academy/parts.jsx:279-292` — "Write with <company> (paid)…": a confirmation dialog in the danger tone names the company
  and model and states how many requests will be sent, then `POST /write/paid` with `confirm: true` (`:281-289`). The paid
  company is `ai.paid[0]`, the first one the server lists; there is **no model picker** in the Academy, the client takes
  the first paid company only (`Reader.jsx:126`, `Studio.jsx:20`, `parts.jsx:302`).
- Entry points: chapter header (`WriteButtons`, `Reader.jsx:240`), parts list "Write (free)", "Rewrite (free)", "Paid…"
  (`Reader.jsx:124-158`), test header (`Quiz.jsx:61`), a term page with no card (`Glossary.jsx:35`), and in the Writing tab:
  "Write the whole course (free)" or "Write all that is missing (free)" (`Studio.jsx:58-62`), per-module "Write (free)"
  (`:121-124`), "Try again (free)" and "Paid…" per failed part (`:93-100`), "Resume the last run" and "Pause"
  (`:63-73`). `w.paid` is not offered for the whole course or a module, only for one part, test or chapter
  (`Studio.jsx:1-2` comment and the call sites).
- When the free models have no key the buttons are replaced by a link "Set up the free NVIDIA models" to `/vdesk/ai`
  (`parts.jsx:309-313`, `Studio.jsx:51-53`).
- Restore: "Put this back" re-installs an earlier written version without spending credit (`Reader.jsx:96-122`).
- `Studio.jsx` is a settings-like screen: job status, failed parts, per-module progress, offline copy, writer's log.

**Social** (settings visible to the superadmin only, `Social.jsx:702,735`)
- `Social.jsx:163-171` — "Ask the AI" / "Rewrite with AI" for the brief; disabled when no AI key (`canRun`); tooltip says one
  paid request. `POST /api/admin/social/brief` (limit 10 per 10 min server-side). No model chosen here: the server uses the
  default model, shown as text (`:525`).
- `Social.jsx:512-519` — **AI mode select**: "Only when needed (recommended)" (`smart`), "Every market-related item"
  (`all`, "uses the most credits"), "Never — the rules only" (`off`).
- `Social.jsx:520-523` — "Batches an hour" number box (0-200), sent on blur. The text says a batch is up to eight items in
  one paid request and that only headline and a short excerpt are sent (`:526`).
- `Social.jsx:528-530` — checkbox "Let the AI rewrite the brief by itself (every half hour, when new items came in)"
  (`aiBriefAuto`).
- `Social.jsx:534-536` — checkbox for Telegram/WhatsApp alerts on high-impact news (not AI, but a standing configuration).
- `Social.jsx:538-552` — X API bearer-token field (save or remove).
- Sources and settings screen: source list with on/off switches, add form, suggestions, sectors, keywords, tracked stocks
  (`:426-508`). The `aiMode` and `aiBriefAuto` settings mean the Social page can spend paid credit without a press once the
  owner sets them, unlike the Loans and Expenses controls.

**Temple** — a settings-like screen (`TempleCard.jsx:207-280`: link, default volume, autoplay, back to default); no AI.
**Kundali** — no AI control and no settings screen; export/import of the chart file (`Kundali.jsx:417-437`).

### (h) Features of doubtful value to a trader

- **verified** — the whole Loans workspace is personal finance with no link to markets, positions or trading capital
  (`loans/Loans.jsx:1-12`), yet it ships in the trading application's main bundle.
- **verified** — Expenses is general household accounting (52 categories per the project notes, shown as groups here); only its
  "Stock Market costs" card (`expenses/Expenses.jsx:694-708`) relates to trading, as the running cost of the desk. A trader
  gets no link from it to capital or P&L.
- **verified** — Kundali is a Hindi astrological report (planets, doshas, remedies, mantras, gems) with its own header that
  does not use the app shell (`kundali/Kundali.jsx:513-540`); one analysis block has the id `trading` and is highlighted
  (`:866`), and a section recommends colours for the website from the chart (`:885-937`). Astrology is not evidence for
  a price move; it is a personal feature with no trader value and it shares the trading application's bundle and gate.
- **verified** — the Mandir plays devotional audio in the background on every private page, including inside the trading
  terminal (`stock/terminal/TopBar.jsx:256`); the 1% default volume, the one-tab-at-a-time rule and the per-device settings
  show it is meant to be unobtrusive, but it adds a permanently mounted media element and a `BroadcastChannel` to every page.
- **verified** — the Academy is a course for the owner and any admin, written by AI "and checked automatically for
  completeness, not proven correct" (`academy/parts.jsx:239-244`). Its value is educational; it has no tie to a signal. The
  chart-pattern diagrams carry the line "A shape alone never says what price will do next" (`figures.jsx:156`), and the
  "bullish"/"bearish" labels in lessons are labelled hypothetical.
- **verified** — Social is the one page here with trading value (stock radar, mood, alerts, input to the forecasts). Its
  doubtful part is the AI organising layer: the page itself says social posts are "unverified" and the mood score is "not a
  call" (`social/Social.jsx:244,799`), yet the mood feeds pre-market scoring with a fixed weight of 0.5 or 0.7
  (`server/market/premarket.js:172-174`). Nothing in this scope measures whether the mood has predicted a move.
- **verified** — Loans (above) is personal finance with no market link.
