# 03 — Server: personal modules and Market Academy

Reader 03. Scope: `server/loans.js`, `loan-intake.js`, `loan-schedule.js`, `loan-fields.js`, `loan-merge.js`, `loan-files.js`,
`loan-details.js`, `pdf-text.js`, `pdf-crypt.js`, `pdf-pictures.js`, `xlsx-reader.js`, `expenses.js`, `expense-review.js`,
`temple.js`, `kundali.js`, `calendar-print.js`, and every file in `server/academy/`. Expenses, temple, Kundali and all Academy files
were read in full by this pass. The loan, parser and calendar sections come from an earlier reader's draft; this pass re-checked their
routes, limits and flow against `loan-intake.js` (lines 120-160, 640-680, 760-835) and the importers, but did not re-read the
parser internals (`pdf-text.js`, `pdf-crypt.js`, `pdf-pictures.js`, `xlsx-reader.js`, `loan-schedule.js`, `loan-fields.js`,
`loan-merge.js`) line by line; treat their line citations as the earlier reader's.
Paths below are relative to the repository root. "(inferred)" marks a conclusion that was reasoned, not read.

## 1. Purpose

This area is everything on the server that is **not** the trading platform itself. It holds the owner's private records
(a loan book with a document reader, an expense ledger, a Kundali page, a devotional-audio player called the Mandir), one
general market-calendar builder, a set of hand-written file parsers that the loan book needs (PDF, password-protected PDF,
scanned-page pictures, XLSX/ZIP), and Market Academy, a 16-module course on the Indian stock market that is written once by
free AI models and then read from the database. The scope is about 8,900 lines in 29 files: 4,383 for loans, parsers and the
calendar; 1,045 for expenses, the temple and the Kundali; 3,464 for the Academy (`wc -l`, 2026-12-03).

In plain terms: the loan, expense, Kundali and Mandir code is personal software for the owner (superadmins only, except that
any signed-in person may play Mandir audio). It never touches an order, an account or a price. Market Academy is education
for any signed-in person. The only file here that is about the market is the print calendar (NSE holidays and expiries).
Every module reads and writes through the same record store (`server/docs.js`), the same Express app (`server/app.js`) and
the same live (SSE) channel as the trading features, and three of them (expense review, loan documents, Academy) call the
shared AI service; that is the whole of what they share. Section 3.9 sums this up per module.

## 2. File inventory

| File | Lines | Role | Key exports | Who imports or calls it |
|---|---|---|---|---|
| `server/loans.js` | 945 | The loan book: loan records, monthly EMI rows made automatically, outstanding worked out from the rows, cash loans, history, HTTP routes | `Loans`, `LoanError`, `mountLoans`, `simulate`, `cleanLoan`, `cleanCash`, `cleanPlan`, `planByMonth`, `usualEmi`, `schedule`, `payoff`, `viewOf`, `totalsOf`, `dateIn`, `nextMonth`, `KINDS`, `METHODS`, `NAME`, `INSIGHT`, `AUTO` (`server/loans.js:945`) | `server/app.js:64` (constructed `app.js:1147`, mounted `app.js:1148`, timer `app.js:1152`); `server/loan-intake.js:22`; tests `server/test/loans.test.js:14`, `loan-docs.test.js:13`, `loan-batch.test.js:13` |
| `server/loan-intake.js` | 837 | Uploading and reading loan documents, the review of several documents as one, saving, kept files, the loan AI (analysis and questions), HTTP routes | `LoanIntake`, `mountLoanIntake`, `inText`, `partsOf`, `STORE`, `MAX_BATCH` (`loan-intake.js:837`) | `server/app.js:65` (constructed `app.js:1150`, mounted `app.js:1151`); tests `loan-docs.test.js:14`, `loan-batch.test.js:14` |
| `server/loan-schedule.js` | 491 | Reads a lender's repayment schedule out of rows of cells by arithmetic (which column is EMI, principal, interest, balance); works the split out when the lender does not give it | `parseSchedule`, `findDate`, `numberOf`, `lineOf`, `fromSheet`, `rolesOf`, `rateFor`, `amountFor`, `splitByRate`, `MAX_ROWS` (`loan-schedule.js:491`) | `loan-intake.js:20`, `loan-fields.js:6`, `loan-files.js:9`; test `loan-docs.test.js:15` |
| `server/loan-fields.js` | 285 | Regular-expression reading of a loan document's words (lender, amount, rate, tenure, dates, charges), statement receipts, and the blanking ("redaction") of identity details before text goes to an AI | `fieldsOf`, `docTypeOf`, `redact`, `receiptsOf`, `LENDERS` (`loan-fields.js:285`) | `loan-intake.js:21`; tests `loan-docs.test.js:16`, `loan-batch.test.js:15` |
| `server/loan-merge.js` | 223 | Joins what several documents of one loan say: picks the best source per figure, flags papers of a different loan, matches statement receipts to instalments | `combine`, `choose`, `chooseSchedule`, `paidMonths`, `instalmentsOf`, `differentLoans`, `CORE`, `BY_KEY` (`loan-merge.js:223`) | `loan-intake.js:24`; test `loan-batch.test.js:16` |
| `server/loan-files.js` | 155 | Turns an uploaded file (PDF, XLSX, CSV, DOCX, text, image) into rows of cells and text; size and type checks | `readLoanFile`, `readOrKeep`, `csvRows`, `cleanName`, `LoanFileError`, `MAX_BYTES` (`loan-files.js:155`) | `loan-intake.js:19`; tests `loan-docs.test.js:17`, `loan-batch.test.js:18` |
| `server/loan-details.js` | 71 | The list of 31 "other details" a loan keeps (key, label, type, group) and the validator for one value | `DETAILS`, `GROUPS`, `BY_KEY`, `cleanValue` (`loan-details.js:71`) | `loans.js:27`, `loan-intake.js:23`, `loan-merge.js:15`, `server/ai/loandesk.js:18`; test `loan-batch.test.js:17` |
| `server/pdf-text.js` | 764 | Hand-written PDF reader: objects, page tree, fonts, text operators; plain text (`pdfText`) and positioned rows of cells (`pdfRows`) | `pdfText`, `pdfRows`, `PdfError`, `readCMap`, `readObjects`, `operations` (`pdf-text.js:764`) | `loan-files.js:6` (`pdfRows`), `server/ai/attach.js:17` (`pdfText`); test `loan-docs.test.js:245` |
| `server/pdf-crypt.js` | 214 | PDF "standard security handler": opens a password-protected PDF with its password (RC4 40/128, AES-128, AES-256) | `decryptorFor`, `PdfPasswordError`, `rc4`, `pdfBytes` (`pdf-crypt.js:214`) | `pdf-text.js:13` only |
| `server/pdf-pictures.js` | 146 | Takes the page-sized picture out of a scanned PDF page (JPEG as is; Flate bitmap wrapped as PNG) | `describe`, `pictureOf`, `crc32` (`pdf-pictures.js:146`) | `pdf-text.js:14` (`describe`), `loan-intake.js:25` (`pictureOf`); test `loan-batch.test.js:19` |
| `server/xlsx-reader.js` | 127 | Hand-written ZIP and XLSX reader: every sheet as rows of cell text | `readXlsx`, `unzip` (`xlsx-reader.js:127`) | `loan-files.js:7`, `server/ai/attach.js:16`, `server/trading/xlsx.js:3` (re-export) |
| `server/calendar-print.js` | 125 | Builds one year of the printable trading calendar, day by day, from sources handed in | `calendarYear` (`calendar-print.js:102`), `calendarYears` (`calendar-print.js:125`) | `server/app.js:55` (routes at `app.js:1940`, `app.js:1957`); test `server/test/calendar-print.test.js:5` |
| `server/expenses.js` | 218 | The owner's expense ledger: validation, 52 categories in 9 groups, 6 payment methods, add/update/remove, HTTP routes | `Expenses`, `ExpenseError`, `mountExpenses`, `clean`, `GROUPS`, `CATEGORIES`, `METHODS`, `NAME` (`expenses.js:218`) | `server/app.js:62` (constructed `app.js:1144`, mounted `app.js:1145`); `expense-review.js` (via `expenses.meta()`/`list()`); test `server/test/expenses.test.js` |
| `server/expense-review.js` | 146 | The AI's reading of expense totals (never single entries), kept as one record per day | `ExpenseReview`, `figuresOf`, `SENT`, `DOC` (`expense-review.js:146`) | `server/app.js:63` (constructed `app.js:1145`); test `server/test/expense-review.test.js` |
| `server/temple.js` | 347 | The Mandir: settings, an uploaded audio/video library on disk, YouTube or https link sources, chunked upload, media streaming | `Temple`, `TempleError`, `mountTemple`, `youtubeId`, `sniff`, `DEFAULT_VIDEO`, limits (`temple.js:347`) | `server/app.js:60` (constructed `app.js:1138`, mounted `app.js:1139`); `app.js:2617` (live watch), `app.js:2624` and `server/health.js:314` (`temple.settings()`); test `server/test/temple.test.js` |
| `server/kundali.js` | 334 | The owner's birth-chart record and its paper files (PDF or image), upload, view, download, audit marks | `Kundali`, `KundaliError`, `mountKundali`, `sniff`, `chartProblem`, limits (`kundali.js:334`) | `server/app.js:61` (constructed `app.js:1141`, mounted `app.js:1142`); test `server/test/kundali.test.js` |
| `server/academy/service.js` | 495 | Market Academy read side: overview, chapter, quiz, search, revision, practice, glossary, bookmarks and notes, studio, offline export | `AcademyService`, `snippet` | `server/app.js:77` (constructed `app.js:2183`); test `server/test/academy.test.js` |
| `server/academy/generator.js` | 336 | The resumable writing job (free or paid), retry and wait logic, job state | `Generator`, `NAME`, `MAX_TRIES`, `PAID_TRIES`, `FAILED_IN_A_ROW`, `WAITS_MS` | `academy/service.js:18`; `app.js:2187` (`resumeIfWanted`) |
| `server/academy/writer.js` | 144 | Which models write, the single request for one unit, answer-key check by a second model, option shuffle | `writeUnit`, `freeModels`, `paidChoices`, `shuffleOptions`, `verifyKey`, `loose`, `FREE` | `generator.js:18`, `service.js:19` |
| `server/academy/checks.js` | 267 | The quality gate: completeness, cut-off text, placeholders, honesty rules, cleaning | `checkUnit`, `cleanText`, `dishonest` | `writer.js:14` |
| `server/academy/prompts.js` | 179 | The teacher system prompt, one JSON schema per unit kind, the request builder, token limits | `TEACHER`, `SYSTEMS`, `SOLVE_SYSTEM`, `SCHEMAS`, `MAX_TOKENS`, `userFor` | `writer.js:13`; registers 7 prompts with `server/ai/brains.js` at load (`prompts.js:176-177`) |
| `server/academy/curriculum.js` | 418 | The fixed course: 16 modules, 105 chapters, 568 terms, 52 hand-written scenario setups, fixed tables | `MODULES`, `CHAPTERS`, `ALL_TERMS`, `SCENARIOS`, `SCENARIO_COUNT`, `moduleOf`, `chapterOf`, `slugOf` | `units.js`, `checks.js`, `prompts.js`, `service.js`, `export.js` |
| `server/academy/units.js` | 56 | Cuts the course into 407 "writing units" and answers "which units are in this scope" | `UNITS`, `unitOf`, `unitsIn`, `unitsOfChapter`, `TERMS_PER_UNIT` | `generator.js:17`, `service.js:14`, `export.js:6` |
| `server/academy/store.js` | 75 | The written course in the collection `academy_content`: current version plus up to 4 older ones per unit | `ContentStore`, `COLLECTION`, `KEEP_OLD` | `service.js:16` |
| `server/academy/progress.js` | 171 | One learner's progress: read chapters, bookmarks, notes, tests, spaced-repetition deck | `Progress`, `COLLECTION`, `DAYS`, `hash`, `userId` | `service.js:17` |
| `server/academy/official.js` | 98 | Hand-written "confirm at the official source" cards, 31 official links, the rule-sensitive text detector | `cardsFor`, `needsCheck`, `LINKS`, `RULES`, `AS_OF`, `link` | `service.js:15`, `export.js:7` |
| `server/academy/export.js` | 110 | The whole written course as one self-contained HTML file | `exportHtml` | `service.js:20` |
| `server/academy/routes.js` | 70 | The Academy's HTTP routes | `mountAcademy` | `server/app.js:78` (mounted `app.js:2184`) |

## 3. How each feature works today

### 3.1 Loan book (`server/loans.js`)

**What it is.** A personal ledger of the owner's loans. The file header states that nothing in it moves money, talks to a bank,
or is read by the trading desk or an AI model (`server/loans.js:23`). Two kinds of record exist: a "bank" loan with monthly
EMI rows (EMI = equated monthly instalment) and a "cash" loan from a person with hand-entered repayments (`loans.js:5-21`).

**Where the data lives.** Every loan is one item in the collection `loans` (`loans.js:29`, read with `docs.items("loans")`
at `loans.js:444`, written with `docs.putItems("loans", [loan])` at `loans.js:458`). `loans` is a registered collection
(`server/docs.js:37`). The AI's last analysis and questions are one record, `loans/insight.json` (`loans.js:30`,
`server/docs.js:34`). Each read deep-copies every loan through `JSON.parse(JSON.stringify(...))` (`loans.js:444`).

**Limits.** At most 100 loans that are not removed (`loans.js:32`, `loans.js:557`), 600 monthly rows (`loans.js:33`),
amounts up to 1e10 rupees (`loans.js:34`), 200 history entries per loan (`loans.js:35`, `loans.js:457`), 1,000 repayments on
a cash loan (`loans.js:53`, `loans.js:715`).

**Validation of a bank loan** (`cleanLoan`, `loans.js:110-134`): name up to 80 characters with control characters removed
(`loans.js:70-75`, `loans.js:113`); a real calendar date for the opening day, between 1970-01-01 and today + 366 days
(`loans.js:116-117`); total amount at least 1 (`loans.js:118`); yearly rate from 0 to 100, rounded to 3 decimals
(`loans.js:102-107`); EMI at least 1 and at most twice the total amount (`loans.js:120`); first EMI date not before the
opening date, not 600 or more months back, not more than 24 months ahead (`loans.js:123-125`); EMI day 1–31, defaulting to
the day of the first EMI (`loans.js:127-128`); starting outstanding optional, at most 1.5 × the total, defaulting to the
total (`loans.js:129`, `loans.js:133`); kind one of nine (`loans.js:37-47`) else "other" (`loans.js:130`); method one of
`principal`, `schedule`, `emi` (`loans.js:48-52`, `loans.js:131-132`), default `principal`.

**Monthly rows are made by themselves** (`_fill`, `loans.js:463-489`). From the month of the first EMI up to the running
month in IST (Indian Standard Time; `istDate` adds 5.5 hours, `loans.js:31`, `loans.js:64`, `loans.js:466`), a row is added
for every month that has none, unless nothing is owed by then (`loans.js:474-476`). A row carries the month, the EMI date
(the first EMI's own date in the first month, otherwise the EMI day clipped to the month's length, `loans.js:84-88`,
`loans.js:484`), the loan's current rate and EMI, and blank "paid", "extra", "bankBalance", "remarks" fields
(`loans.js:478`). With a lender's schedule ("plan") the row takes the lender's date, EMI, principal and interest for that
month and no row is made for a month the plan does not list (`loans.js:479-483`).

**When rows are made.** (1) A timer: `Loans.start()` runs `catchUp()` once 5 seconds after start and then every 60 minutes
(`loans.js:506-519`); the app starts it unless `opts.loanWatch === false` or `opts.alertWatch === false`
(`server/app.js:1152`). (2) Every read of the page: `view()` calls `catchUp()` first (`loans.js:527-528`). (3) Before most
writes (`loans.js:574`, `611`, `671`, `806`, `816`, `873`, `882`, `907`). `catchUp` saves only loans that gained a row and
writes a history line by "the desk (automatic)" (`loans.js:36`, `loans.js:492-503`). A failure in the timer is logged and
swallowed (`loans.js:509-513`).

**Outstanding is never typed; it is worked out** from the rows on every view (`schedule`, `loans.js:204-216`; formulas in
section 5.1). Three methods per loan: `schedule` (the lender's own split), `principal` (reducing balance worked out here),
`emi` (the whole EMI comes off, no split) (`loans.js:10-17`, `loans.js:193-198`).

**What the page gets** (`view`, `loans.js:527-554`): all loans not removed, sorted by opening date; totals across loans
(`totalsOf`, `loans.js:375-433`); the list of removed loans; the last save (by anyone, and by a person); the last 100
history entries; the kinds, methods and detail definitions; AI status and the kept AI insight. A removed loan is only
flagged `deletedAt` and can be restored (`loans.js:897-910`).

**Per-loan view** (`viewOf`, `loans.js:285-353`): each row gets a state — `paid`, `overdue` (date before today in IST),
`due-today`, or `due` (`loans.js:288`). The summary carries outstanding, interest still to pay, EMIs left, the month the
loan ends, the next instalment and the days until it, the overdue count and amount, and flags such as `coversInterest`
(false when the EMI does not cover a month's interest) and `scheduleOld` (true when a part-payment or a typed bank figure
makes the lender's schedule out of date) (`loans.js:327-351`).

**Editing.** `update` (`loans.js:761-810`): new terms apply to unpaid rows from the running month onwards; paid rows and
earlier months keep their figures (`loans.js:787-794`); rows before a moved first-EMI month are dropped, and the change is
refused if such a row is paid or carries a part-payment or bank figure (`loans.js:781`, `loans.js:786`). `setMonth`
(`loans.js:813-876`) changes one row: paid flag, EMI, date (must stay in that month, `loans.js:838`), rate, part-payment
(`extra`), the bank's own balance (`bankBalance`), remarks (300 characters). `paidUpTo` marks every unpaid row up to a month
as paid (`loans.js:879-894`). `markPaid` marks exactly the listed months (`loans.js:668-682`).

**Lender's schedule ("plan").** `cleanPlan` (`loans.js:180-190`) needs at least 2 and at most 600 rows, each with numeric,
non-negative principal and interest. `applyPlan` (`loans.js:590-614`) replaces the figures of every month the plan covers,
keeps each month's tick, remarks, part-payment and bank figure, and **drops months outside the plan**, returning the list of
dropped months that were ticked paid or had a part-payment (`loans.js:596-602`). It also resets the method to `schedule`,
the starting balance to the plan's amount, the first EMI date, the EMI day (from the second instalment, `loans.js:607`), the
EMI amount to the most frequent instalment (`usualEmi`, `loans.js:174-178`, `loans.js:608`), and raises the total amount
when the plan's amount is larger (`loans.js:610`).

**Cash loans.** Only who, when, how much and remarks (`cleanCash`, `loans.js:137-146`). Repayments are added, changed or
removed by hand (`loans.js:713-742`); the sum of repayments may not exceed the amount (0.005 tolerance, `loans.js:708-711`).
"Settle" adds one repayment for all that is left, dated today in IST, and "unsettle" removes the last settle entry
(`loans.js:745-755`).

**Failure handling.** Every route is wrapped: a `LoanError` answers with its status (400 by default, 404 for "not found")
and `{ error, message }`; anything else is logged and answers 500 `loans_failed` (`loans.js:915-923`). Every write answers
with the whole book again (`loans.js:926`).

**Market connection: none.** No market data, no session logic; the only clock use is the IST calendar date.

### 3.2 Loan documents (`server/loan-intake.js`, `loan-files.js`, `loan-fields.js`, `loan-schedule.js`, `loan-merge.js`, `loan-details.js`)

**Flow.** Read → (optional free AI) → Review → Save (`loan-intake.js:6-16`).

1. **Upload and read** (`LoanIntake.read`, `loan-intake.js:146-157`). The browser posts the file as raw bytes. The file is
   read by `readOrKeep` (`loan-files.js:141-153`), parsed (`_parse`, `loan-intake.js:160-184`), and held **in memory** in a
   `pending` map under a random 24-hex-character token (`loan-intake.js:128`, `loan-intake.js:153-154`). Nothing is saved.
   Pending uploads live 60 minutes (`loan-intake.js:29`, `loan-intake.js:133`), at most 24 at once and at most 80 MB of
   file bytes, the oldest dropped first (`loan-intake.js:30-31`, `loan-intake.js:134-135`). A token is only honoured for the
   email address that uploaded it (`loan-intake.js:141`).
2. **File reading** (`readLoanFile`, `loan-files.js:76-134`). Type is decided from the file's first bytes by `sniff`
   (`server/ai/attach.js:39-46`), not from the name. Empty file → 400; over 7 MB → 413 (`loan-files.js:11`,
   `loan-files.js:78-79`). An image (PNG, JPEG, GIF, WebP) up to 4 MB is kept as base64 with no text (`loan-files.js:12`,
   `loan-files.js:82-85`). A PDF goes through `pdfRows` with up to 120 pages and up to 40 scanned-page pictures
   (`loan-files.js:13-14`, `loan-files.js:89`); a PDF with no text raises code `scanned` carrying the page pictures
   (`loan-files.js:94-100`). An old Office file (OLE container: `.xls`, `.doc`) is refused with 415 (`loan-files.js:103`).
   A ZIP that holds `xl/workbook.xml` is read as XLSX: the first 8 sheets, 3,000 rows each, with Excel date serials turned
   into dates (`loan-files.js:104-120`, `loan-schedule.js:101-132`). Anything else (DOCX, CSV, text) goes to
   `readAttachment` with up to 400,000 characters and 5,000 rows (`loan-files.js:122-128`); CSV is parsed by a small
   quote-aware reader capped at 5,000 rows (`loan-files.js:25-56`). `readOrKeep` lets a scanned, unsupported, unreadable or
   (with `keep`) still-locked file be kept unread, but only if its bytes are an image, a PDF or an Office container with a
   matching extension (`loan-files.js:59-66`, `loan-files.js:141-153`).
3. **Words** (`fieldsOf`, `loan-fields.js:120-209`): the first 8,000 lines are matched against fixed patterns for loan
   amount, EMI, processing fee, outstanding (`loan-fields.js:21-26`), rate 0–60 % (`loan-fields.js:27`, `loan-fields.js:157`),
   APR, tenure 1–600 months (`loan-fields.js:29`, `loan-fields.js:181`), dates, EMI day, the account number's last four
   characters (`loan-fields.js:75`, `loan-fields.js:192-193`), a lender from a list of 55 names (`loan-fields.js:8`,
   `loan-fields.js:127`), the loan kind, and up to 14 quoted clauses (`loan-fields.js:196-207`). The first value found for a
   key wins (`loan-fields.js:123-125`). Every stored source line is blanked first (`loan-fields.js:124`).
4. **Table** (`parseSchedule`, `loan-schedule.js:339-357`): see section 5.2.
5. **Document type** (`docTypeOf`, `loan-fields.js:109-115`) from the first 4,000 characters: schedule, certificate,
   foreclosure, KFS (key facts statement), sanction, statement, agreement, NOC (no-dues letter), insurance, else "other".
   A statement's dated lines are never offered as a repayment schedule when the last line is not in the future
   (`loan-intake.js:182`); for a statement, receipt lines are collected instead (`receiptsOf`, `loan-fields.js:220-234`,
   up to 700 receipts).
6. **Hint** (`loan-intake.js:290-300`): the owner may type the loan amount or rate a bare schedule needs; the schedule is
   parsed again.
7. **Free AI on a press** (`readWithAi`, `loan-intake.js:335-385`): see "AI use" below.
8. **Scanned pages** (`pageImage` and `readPage`, `loan-intake.js:398-424`): the browser fetches one page's picture, shrinks
   it, and posts it back (JPEG, PNG or WebP by magic bytes, at most 220 KB, `loan-intake.js:37`, `loan-intake.js:413-415`);
   a free vision model reads it and the result joins what the file gave.
9. **Combine** (`LoanIntake.combine`, `loan-intake.js:443-513`; `loan-merge.js`): up to 12 pending documents
   (`loan-intake.js:32`, `loan-intake.js:435`) are reviewed as one. For each figure the best candidate wins by tier:
   schedule arithmetic 0, the document's own words 1, AI value found in the words 2, scan 3, other AI 4, suggested 5
   (`loan-merge.js:34`); ties go to the later "as on" date for the lender's latest figures and otherwise to a per-figure
   order of document types (`loan-merge.js:19-31`, `loan-merge.js:46-63`). The best schedule is scored: +1000 if the paper is
   a schedule, +300/200/100 for lender/balance/computed split, +50 if nothing is missing, plus up to 49 for length
   (`loan-merge.js:66-69`). Papers with a different account ending, or an amount more than 15 % away from what most papers
   say, raise a warning (`loan-merge.js:72-96`). Paid months: each statement receipt is matched to an instalment when an
   amount on the line is within max(₹2, 0.5 %) of the instalment (`loan-merge.js:128`), in its own month, else up to 62 days
   late, else up to 10 days early (`loan-merge.js:157`); a bounced or reversed line within 12 days takes the match out again
   (`loan-merge.js:147-153`); if no lines match, the statement's own "EMIs paid" count is used (`loan-merge.js:166-169`).
10. **Save** (`applyAll`, `loan-intake.js:557-632`): runs `combine` again, validates, then either applies the schedule to an
    existing loan (`loans.applyPlan`) or adds a new loan (`loan-intake.js:578-590`); each file is stored in the cold
    collection `loan_docs` as `{ loanId, name, mime, data (base64), text (blanked, first 200,000 characters) }`
    (`loan-intake.js:28`, `loan-intake.js:34`, `loan-intake.js:616`; `server/docs.js:39`); a metadata entry goes on the loan
    (`loan-intake.js:594-617`); details are saved (`loan-intake.js:620`); months are marked paid (`loan-intake.js:623-630`).
    At most 40 documents per loan (`loan-intake.js:33`, `loan-intake.js:573`).
11. **Kept files.** Download is always an attachment with `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`
    (`loan-intake.js:810-819`). Preview returns `show: "pdf" | "image" | "table" | "text" | "none"`; tables are capped at
    800 rows × 20 columns and text at 60,000 characters (`loan-intake.js:653-671`). Removing a document deletes the cold
    record (`loan-intake.js:673-677`).

**Password.** A PDF password travels in the request header `x-doc-password` (URL-decoded, at most 128 characters,
`loan-intake.js:782-788`), is used for that one read, and is not stored (`loan-intake.js:16`). The opened content (text,
rows, page pictures) stays in the pending entry, and the original locked bytes are what is saved (`loan-intake.js:616`).

**AI use (loans).** All calls go through `LoanDesk` (`server/ai/loandesk.js`, outside this scope), which states it uses only
NVIDIA's free hosted models with no paid fallback (`server/ai/loandesk.js:2-13`, `loandesk.js:20`). Calls made from this
scope: `desk.readDocument(part)` for each of up to 6 parts of 22,000 characters of **blanked** text
(`loan-intake.js:35-36`, `loan-intake.js:344-355`); `desk.readColumns(headings, sample)` when the arithmetic could not
decide the columns (`loan-intake.js:370-378`), whose answer is used only if the sums then check out on at least 90 % of
lines (`loan-intake.js:173-177`); `desk.readPicture(image)` for a photo or scanned page (`loan-intake.js:388-395`) — a
picture cannot be blanked; `desk.insights(figures)` (`loan-intake.js:715-733`) and `desk.answer(question, figures, docText)`
(`loan-intake.js:735-756`). The figures sent replace a cash lender's name with "Cash from person N" and blank loan names
(`loan-intake.js:681-708`). Every value the AI returns is checked against the file's own text (`inText`,
`loan-intake.js:46-65`, `loan-intake.js:215-221`) and marked `checked: true`, `false`, or `null` (a picture cannot be
checked). AI quotes are kept only if they appear in the text (`loan-intake.js:325`, `loan-intake.js:751`). All AI routes run
only on a press; when the free AI is not set up they answer 409 `no_free_ai` (`loan-intake.js:303-305`,
`loan-intake.js:826`, `loan-intake.js:831`).

**Blanking ("redaction")** (`redact`, `loan-fields.js:254-283`): values after labels such as name, address, date of birth,
mobile (`loan-fields.js:247`); "Dear Mr X," greetings; address continuation lines; then e-mail addresses, PAN, IFSC,
Aadhaar-shaped numbers, masked numbers, long reference codes and any run of 8 or more digits (`loan-fields.js:237-246`). The
file says names in running text can remain (`loan-fields.js:250-251`).

**Failure handling.** `LoanError`, `LoanFileError` and `AiError` answer with their own status and `{ error, message }`;
anything else is logged and answers 500 (`loan-intake.js:763-772`). An AI failure while reading leaves the desk's own
reading in place and stores the error text on the pending entry (`loan-intake.js:380-383`, `loan-intake.js:419-422`).

**Market connection: none.**

### 3.3 Hand-written parsers (`pdf-text.js`, `pdf-crypt.js`, `pdf-pictures.js`, `xlsx-reader.js`)

All four are synchronous, use only Node's `zlib` and `crypto`, write nothing to disk and execute nothing from the file.
Because they are synchronous, the whole server (including live updates to trading pages) waits while one file is parsed
(inferred from the absence of any `await`, worker or stream in these files).

**PDF text (`pdf-text.js`).**
- *What it supports.* Objects found by scanning for `N G obj`, so a damaged cross-reference table does not matter
  (`pdf-text.js:94-125`); objects packed in object streams (`pdf-text.js:130-145`); the page tree to depth 12 with a
  cycle guard (`pdf-text.js:560-580`); FlateDecode streams only (`pdf-text.js:150-160`); fonts through their ToUnicode
  map, else Windows-1252 for simple fonts, else nothing for composite fonts without a map (`pdf-text.js:164-194`,
  `pdf-text.js:281-295`); text operators `Tj`, `TJ`, `'`, `"`, positioning `Td`, `TD`, `Tm`, `T*`, and form XObjects
  (`Do`) to depth 2 (`pdf-text.js:445-495`).
- *Two entry points.* `pdfText(buf)` (`pdf-text.js:586-619`) returns flowing text page by page; it reads at most 60 pages
  and about 120,000 characters (`pdf-text.js:16-17`, `pdf-text.js:596`, `pdf-text.js:613`) and refuses an encrypted file
  (`pdf-text.js:590`). `pdfRows(buf, { password, maxPages, pictures })` (`pdf-text.js:720-762`) places every piece of
  text through the page's transforms (`pdf-text.js:628-691`), groups pieces on one baseline into a row and splits cells
  where the gap exceeds 0.85 × the text height (`pdf-text.js:694-713`); it stops after 12,000 rows (`pdf-text.js:757`) and
  60,000 text runs per page (`pdf-text.js:654`). A page with fewer than 60 characters and a picture at least 500 pixels
  wide and 350,000 pixels in area is reported as a scan (`pdf-text.js:553`, `pdf-text.js:753-756`).
- *Not supported.* Filters other than Flate (LZW, ASCII85, RunLength), predictors on content streams
  (`pdf-text.js:156`), fonts without a ToUnicode map in composite form, encrypted strings outside streams, vertical text.
- *Limits.* One inflated stream is capped at 25 MB (`pdf-text.js:18`, `pdf-text.js:27`). A CMap range is capped at 65,536
  codes (`pdf-text.js:183`); a width range at 70,000 codes (`pdf-text.js:247`).

**PDF decryption (`pdf-crypt.js`).** Implements the standard security handler: RC4 40-bit and 128-bit (revisions 2, 3, 4),
AES-128 (revision 4) and AES-256 (revisions 5, 6) (`pdf-crypt.js:2-6`, `pdf-crypt.js:166`). RC4 is written by hand
(`pdf-crypt.js:21-40`). Both the user and the owner password are tried (`pdf-crypt.js:92-108`, `pdf-crypt.js:131-138`,
`pdf-crypt.js:193`). An empty password is tried when none is given (`pdf-crypt.js:191`), so a PDF locked only against
editing opens. Only streams are decrypted (`pdf-text.js:128`). Other handlers or versions raise code `unsupported`
(`pdf-crypt.js:166`); a wrong or missing password raises code `password` (`pdf-crypt.js:194`). A stream that fails AES
unpadding becomes an empty buffer (`pdf-crypt.js:203-210`).

**PDF pictures (`pdf-pictures.js`).** `describe` (`pdf-pictures.js:86-118`) accepts a JPEG (DCTDecode, optionally inside
Flate) as it stands, or a single-filter Flate bitmap in grey, RGB, ICC 1- or 3-channel, or indexed colour, at 1, 2, 4 or 8
bits (`pdf-pictures.js:52-80`, `pdf-pictures.js:105-115`); it refuses pictures over 40 million pixels
(`pdf-pictures.js:9`, `pdf-pictures.js:95`), TIFF predictors (`pdf-pictures.js:112`), CMYK bitmaps, fax (CCITT), JBIG2 and
JPEG 2000 (`pdf-pictures.js:116-117`). `pictureOf` (`pdf-pictures.js:121-144`) inflates up to 25 MB
(`pdf-pictures.js:10`, `pdf-pictures.js:45`) and wraps the rows as a PNG with a hand-written CRC-32 and chunk writer
(`pdf-pictures.js:13-38`).

**XLSX and ZIP (`xlsx-reader.js`).** `unzip` (`xlsx-reader.js:12-46`) reads the central directory (found in the last
65,557 bytes, `xlsx-reader.js:16`), supports stored (method 0) and deflated (method 8) entries, and refuses any entry whose
declared or real unpacked size exceeds 120 MB (`xlsx-reader.js:9`, `xlsx-reader.js:38`, `xlsx-reader.js:42`). It does not
support ZIP64 or encrypted entries (inferred: 32-bit fields only, no flag check, `xlsx-reader.js:23-34`). `readXlsx`
(`xlsx-reader.js:65-125`) reads the workbook, relationships, shared strings and every worksheet by regular expression;
formulas give their saved results; styles are ignored, so dates come back as serial numbers (`xlsx-reader.js:4-5`).

The risk each parser carries on hostile input is listed in section 7 (f).

**Market connection.** These parsers are general. `pdfText` and `readXlsx` are also used by TradeAI attachments
(`server/ai/attach.js:16-17`) and `xlsx-reader` by the journal's tradebook import through `server/trading/xlsx.js:3`. They
contain no market logic themselves.

### 3.4 Printable trading calendar (`server/calendar-print.js`)

`calendarYear` (`calendar-print.js:24-100`) is a pure function. It is handed a year, the NSE calendar object, the list of
expiries, the owner's own events and today's date, and returns every day of that year with `{ trading, holiday, special,
events }` (`calendar-print.js:27-37`). It adds a "Before <holiday>" event to the trading session before each weekday
closure (`calendar-print.js:39-43`), a "Month-end session" event on the last trading day of each month
(`calendar-print.js:45-48`), one event per exchange and kind for each weekly or monthly expiry, flagged `scheduled` when
the exchange has not listed it yet (`calendar-print.js:50-56`), and the owner's events with up to 3 symbols and a 40-character
title (`calendar-print.js:58-62`). It returns per-month and yearly counts (`calendar-print.js:63-89`), whether the year's
holidays are known, where they came from (`nse`, `table` or `none`), and notes (`calendar-print.js:90-98`).
`calendarYears` (`calendar-print.js:110-123`) lists the years the calendar can be made for: from 2014 up to the later of
next year and the newest year NSE has published (at most this year + 5).

The routes are in `server/app.js`: `GET /api/admin/calendar/year` (`app.js:1940-1955`) and
`GET /api/admin/calendar/years` (`app.js:1957-1961`), both behind `requireAdmin` and limited to 60 requests a minute. No
network request and no AI call is made for it (`calendar-print.js:3-4`). It runs only on request.

**Market connection: yes.** This is the only root file in this scope that is about the market: NSE holidays, special
sessions and NSE/BSE expiries. It does no analysis.

### 3.5 Expense ledger (`server/expenses.js`, `server/expense-review.js`)

**What it is.** A personal ledger of money spent. One entry is a day, an amount in rupees, a category, a title, a payment
method and a note (`expenses.js:2-6`). Superadmins only (`expenses.js:188`, every route uses `requireSuper`).

**Where the data lives.** Collection `expenses`, one record per entry (`expenses.js:21`, `expenses.js:168`, `expenses.js:176`,
`expenses.js:183`; registered at `server/docs.js:37`). The AI review is one record, `expenses/review.json`
(`expense-review.js:13`). At most 50,000 entries (`expenses.js:22`, `expenses.js:165`). Entries get the id `e` plus 16 random
hex characters (`expenses.js:167`) and carry `createdAt`, `updatedAt` and the e-mail of whoever entered them.

**Validation (`clean`, `expenses.js:127-143`).** The date must be a real calendar day (`expenses.js:114-118`), not before
2000-01-01 and not more than 366 days after today in IST (`expenses.js:131-133`). The amount may be a number or a string with
`₹`, commas and spaces removed, is rounded to 2 decimals, must be above 0 and at most 1e9 (`expenses.js:134-137`). The category
must be one of 52 fixed ids in 9 groups (`expenses.js:28-93`); 21 of the 52 are in the group "Stock Market" (the costs of
running a trading desk, such as a broker's API subscription, AI subscriptions, hosting, hardware, demat charges)
(`expenses.js:41-61`). Method defaults to `upi` and must be one of six (`expenses.js:94-101`, `expenses.js:140-141`). Title is
cut to 120 characters (default: the category's label), note to 500, control characters removed (`expenses.js:119-124`,
`expenses.js:142`). Listing sorts newest day first, then newest creation time (`expenses.js:146`, `expenses.js:159-161`).

**What is not done here.** Searching, sorting and the month, year and category totals are worked out in the browser
(`src/admin/expenses/ledger.js`; the server hands over the whole ledger in one answer, `expenses.js:15-16`, `expenses.js:200`).

**AI review (`expense-review.js`).** `figuresOf` (`expense-review.js:26-82`) builds a small JSON of totals: this month and last
month (spent, entries, by group, top 10 categories, and last month's spend up to the same day-of-month), the last 12 months, the
last 12 months by group and by top-14 category, "costs that come round", the last 90 days by weekday and by way of paying. No
title, note, single entry or person is included (`expense-review.js:4-6`, `expense-review.js:25`). A cost "comes round" when a
category appears in at least 2 of the previous 3 calendar months, in none of those months with more than 2 entries, and the
largest monthly total is at most 1.35 times the smallest (`expense-review.js:61-68`). The figures are sent through `PageDesk.review("expenses", figures)`
(`server/ai/pagedesk.js:73`), which sends at most 60,000 characters (`pagedesk.js` request), 3,500 output tokens, effort "high".
Two ways in:
- **Automatic, free.** `GET /api/admin/expenses/review` calls `view()` (`expense-review.js:115-136`); if there is no review for
  today (IST), no failed attempt in the last 30 minutes (`RETRY_MS`, `expense-review.js:14`), the AI desk reports a free model
  ready, nothing is already running, and there is at least one expense, a review is started in the background
  (`expense-review.js:121-130`). So merely opening the page can start a free AI call. The result is stored with `auto: true`.
  On failure the error and its time are stored and shown (`expense-review.js:126`).
- **On a press.** `POST /api/admin/expenses/review/ai` with optional `provider` and `model` (`expenses.js:211`,
  `expense-review.js:139-143`): runs the review with the named company and model, free NVIDIA by default. A paid company is
  possible here, chosen by the person. Rate limit 20 an hour (`expenses.js:211`).
With no expenses the review answers 409 `not_ready` (`expense-review.js:104`).

**Failure handling.** `ExpenseError` answers its own status; anything else is logged and answers 500 `expenses_failed`
(`expenses.js:190-198`). Review errors answer the error's own status or 502 (`expenses.js:203-209`).

**Market connection: none.** The "Stock Market" category group is only a label for the owner's costs.

### 3.6 The Mandir (`server/temple.js`)

**What it is.** Background devotional audio for the private area. Three source kinds: an uploaded **library** of audio and
video files on this server's disk, a direct **https link** to an audio file, or a **YouTube** link kept as a link only (its
audio is never downloaded, `temple.js:11-13`). The browser decides when to play (`temple.js:14`).

**Where the data lives.** Settings are the record `temple/settings.json` (`temple.js:23`): source, volume, autoplay, auto, and
the library list. Files are in `<dataDir>/media/` as `temple-<12 hex>.<ext>` (`temple.js:100`, `temple.js:287`). Defaults:
YouTube video "Shri Hanuman Chalisa", volume 0.01 (1 %), autoplay on, auto on (`temple.js:24`, `temple.js:30-35`). A one-time
migration moves a single uploaded file from the first version of the feature into the library and the old 5 % default volume
to 1 % (`temple.js:105-119`).

**Upload.** Browser sends the file in parts of at most 2.5 MB to `POST /api/admin/temple/upload` with an upload id (16 hex), a
part number and a part count (`temple.js:246-267`). Part 0 is checked by its first bytes (`sniff`, `temple.js:71-92`: MP3, M4A,
OGG, WAV, WEBM, FLAC, MP4, MOV, MKV) and written to `upload-<id>.part`; later parts are appended; the total may not exceed
200 MB per file (`temple.js:25`, `temple.js:262-265`); the library is limited to 60 files and 2 GB (`temple.js:26-27`,
`temple.js:257`, `temple.js:281-285`). The last part re-checks the type from the first 64 bytes, renames the file into the
library and appends it to the list; uploading makes the library the source (`temple.js:268-293`). Part files abandoned for more
than a day are removed whenever a new upload starts (`temple.js:297-307`).

**Playing.** `GET /api/admin/temple/media/:id` and `/audio` (the first file) need only a signed-in person; the file is sent
with `res.sendFile` (byte ranges supported) and `Cache-Control: private, max-age=31536000, immutable` (or 3,600 s for `/audio`)
(`temple.js:337-344`). `ITEM_RE` limits ids to 12 hex (`temple.js:29`, `temple.js:153`) so no path can be injected.

**Who may do what.** Any signed-in person: read settings, stream media (`temple.js:323`, `temple.js:343-344`). Superadmins only:
change settings, upload, reorder, rename, delete (`temple.js:324-334`). Limiters: settings 60, upload 600 and reorder, rename and
delete 120 per 15 minutes.

**Link sources.** `youtubeId` accepts watch, youtu.be, embed, shorts, live and v URLs on youtube.com, youtube-nocookie.com
(`temple.js:46-64`). Any other link must be `https:` and at most 2,000 characters (`temple.js:179-195`).

**Failure handling.** `TempleError` answers its status; anything else is logged and answers 500 (`temple.js:313-321`). Files
missing from disk drop out of the list silently and the source falls back to the default video (`temple.js:132-148`).

**Market connection: none.** It shares the live topic `system` with notifier and WhatsApp status (`server/live.js:71`,
`live.js:270`) and its settings feed the health report (`server/health.js:314`, inferred from the grep only).

### 3.7 The Kundali page (`server/kundali.js`)

> **Since 29 Dec 2026** the page also makes Kundalis from birth details. `server/jyotish/` calculates (`astro.js` positions and
> ascendant, `varga.js`, `dasha.js`, `yogas.js`, `chart.js` the whole record, `places.js` the place search, `worker.js` runs a chart off
> the main thread); `reader.js` holds the facts sent to the AI, the six parts asked for and the checks on what comes back;
> `server/kundali-people.js` keeps the people (records `kundali_people`, in the daily backup) and runs the reading. The owner's own
> imported chart is still never shown to an AI. New routes, all `requireSuper` and limited: `GET /api/admin/kundali/places?q`,
> `POST /api/admin/kundali/people`, `PUT` and `DELETE /api/admin/kundali/people/:id`; `GET /api/admin/kundali` and `chart/export` take
> `?id=`. The line numbers below are those of 3 Dec 2026.


**What it is.** A private record of a birth chart and the papers it came from. The header states that it is for superadmins and
nobody else, is not part of the code or the front-end bundle, and that no AI model is ever shown it (`kundali.js:1-14`). This
document describes the code only; no birth detail is quoted here.

**The chart.** One record, `kundali/record.json` (`kundali.js:20`), holding `{ chart, chartAt, chartBy, documents }`
(`kundali.js:73-76`). `setChart` takes the bytes of a JSON file (at most 600 KB) or an object, strips a byte-order mark, parses
it and accepts it only if `chartProblem` finds no fault: an object with a `birth` object, a `lagna.sign` integer 1–12, at least
7 planets each with a string `id` and an integer `sign` 1–12 (`kundali.js:54-64`, `kundali.js:100-120`). It replaces the old
chart. `chartFile` returns the chart as pretty-printed JSON for export (`kundali.js:122-126`). The record is in the daily backup
because `kundali/record.json` is listed in `RECORDS` (`server/docs.js:34`).

**The papers.** A PDF, JPEG, PNG or WEBP, decided by first bytes only (`sniff`, `kundali.js:37-44`). Upload is chunked like the
Mandir's (parts of at most 2.5 MB, `kundali.js:148-171`); a paper may be 60 MB, at most 24 papers and 400 MB in all
(`kundali.js:22-24`, `kundali.js:194-198`). Files are stored in the same `<dataDir>/media/` folder as the Mandir's, named
`kundali-<12 hex>.<ext>` (`kundali.js:67-70`, `kundali.js:200`); a name check on every access prevents path tricks
(`kundali.js:77-81`). `addFile` copies an existing file on the machine into the library (`kundali.js:173-180`), used "to put the
first paper in place" (no caller found in the server: `grep -rn "addFile" server` is only in `kundali.js` and its test, so this is for
a script or the test (inferred)). Abandoned upload parts are swept after 24 hours (`kundali.js:230-241`).

**Serving.** A paper is sent inline or, with `?download=1`, as an attachment, with `Cache-Control: private, no-store`,
`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN` and a CSP `frame-ancestors 'self'; object-src 'none'`
(`kundali.js:315-331`). An audit line is written for chart saved, removed, exported, and paper added, removed, downloaded
(`kundali.js:257`, `269`, `278`, `286`, `298`, `309`, `319`); the `audit` function is passed in by `server/app.js:1142`.

**Failure handling.** `KundaliError` answers its status; anything else is logged and answers 500 `kundali_failed`
(`kundali.js:247-255`).

**Market connection: none.** It uses only the record store, the audit log and Express.

### 3.8 Market Academy (`server/academy/`)

**What it is.** A fixed 16-module course "from zero to professional: the Indian stock market" (`prompts.js:143`) whose text is
written by AI models once, stored in the database, and afterwards only read. The module header states the rule: reading
never asks an AI; only the generator does (`service.js:7-9`). Written 29 Nov 2026 at the owner's request: free NVIDIA models by
default, paid only when needed (`service.js:2-4`).

**The course is fixed in code.** `curriculum.js` lists 16 modules, 105 chapters (module 16 is built from 2 "relationship"
chapters and 7 scenario-group chapters, `curriculum.js:259-384`), 568 term names and 52 hand-written scenario setups
(`curriculum.js:275-363`); counted by running the module read-only: 568 terms, 52 scenarios. Chapters carry sub-headings
(about 4 to 6 each), optional "rules" topics, notes to the writer, figure ids (drawn by the front end) and hand-written fixed
tables such as the four price/open-interest cases (`curriculum.js:26-36`). The model can neither skip nor reorder anything.

**Writing units.** `units.js` cuts the course into **407 units**, counted by running it: 105 lessons, 105 "extras" (tables,
bullish/bearish readings, limitations, misconceptions, applications, knowledge check), 151 term-card units (5 terms each,
`units.js:16`), 14 scenario units (4 scenarios each, `curriculum.js:365`), and per module one 10-question multiple-choice test and
one set of 5 practical scenario questions (16 + 16). Each unit is saved on its own, so writing can stop anywhere.

**Which models write.**
- *Free (the only route the normal button can take).* `freeModels` (`writer.js:33-40`) returns at most 4 NVIDIA models: the one
  chosen on the AI page, the saved free backup, then the preference list in `server/ai/providers.js:27` (it begins with
  `nvidia/nemotron-3-ultra-550b-a55b`, `deepseek-ai/deepseek-v4-pro`, `moonshotai/kimi-k3`, `nvidia/nemotron-3-super-120b-a12b`,
  `qwen/qwen3-next-80b-a3b-instruct`, `openai/gpt-oss-120b`, `mistralai/mistral-large-4-1t-a52b`, `meta/llama-3.3-70b-instruct`; read to line 35 only),
  filtered by the key's live model list when it is known. Nothing is returned without an NVIDIA key. The Academy builds a client
  for each model itself (`writer.js:55-59`) and **does not use the AI service's usual client, because that one falls back to a
  paid company** when free models fail (`writer.js:4-9`). Each free request has a 240-second timeout (`writer.js:17`).
- *Paid.* `paidChoices` (`writer.js:43-53`) lists each non-free company with a saved key, the AI page's fallback first. Used only
  by `POST /api/admin/academy/write/paid`, which needs `confirm: true`, superadmin, 20 requests an hour
  (`routes.js:61-64`), and a scope of one chapter, one module test or one unit; a whole module or the whole course is refused
  (`generator.js:133`). A paid job asks a unit at most twice (`PAID_TRIES = 2`, `generator.js:22`) and stops, rather than
  waiting, on any transient error such as a rate limit (`generator.js:276`). A paid job never restarts by itself after a server
  restart (`generator.js:181-184`).

**The request for one unit** (`writeUnit`, `writer.js:119-142`). System text = a long "teacher" brief plus a task line
(`prompts.js:7-25`, `prompts.js:124-133`): extremely simple English, Indian examples in rupees, every priced or dated example
hypothetical, no current lot size/expiry/margin/charge/tax/session time/rate/index membership as fact, both bullish and bearish
readings, no guaranteed signals, no web addresses, no placeholders. User text = module goal and rules, chapter, sub-headings,
terms, what earlier chapters taught (continuity: up to the last 60 earlier term names and the previous chapter's summary, or
for tests the module's chapter summaries) (`service.js:60-76`, `prompts.js:140-171`). A JSON schema is attached per unit kind
(`prompts.js:32-122`); for free models the "no extra keys" rule is dropped (`writer.js:21-30`). Effort "medium", fresh request
(no cache) (`writer.js:123`). Output token limits: lesson 12,000, extras 7,000, terms 7,000, mcq 6,000, cases 6,000, scenario
8,000, answer-check 1,500 (`prompts.js:173`).

**Quality gate** (`checks.js`; nothing is saved unless it passes). It checks shape and honesty, not truth (`checks.js:7-8`).
Every text is first cleaned: control characters, HTML tags, web addresses (replaced by "(see the official links on this page)"),
bold/heading markdown removed, length capped at 6,000 (`checks.js:15-27`). Then, per piece of text: minimum character counts
(for example a lesson section explanation at least 420 characters, 250 for scenario chapters; term "simple meaning" at least 25),
"whole" prose must end like a sentence (catches cut-off output, only for text of 60+ characters, `checks.js:56`, `checks.js:73-74`),
no placeholder phrases such as "lorem ipsum", "TODO", "as an AI" (`checks.js:31`), no promise of a certain result unless the same
sentence is negated (`checks.js:33-34`, `checks.js:47-48`), no dated price move stated as history (a date with a year 20xx plus a
verb like "fell" or "closed at", `checks.js:36-38`, `checks.js:50`), no claim of live or current data (`checks.js:39`, `checks.js:51`).
Structure: every sub-heading has a section; 2 or more examples and at least one with a number; each extras unit needs a table
(2–6 columns, at least 2 rows, equal cells), at least 3 misconceptions and 5 knowledge questions, no repeated question; each term
card complete with 2–8 related terms and a bullish/bearish statement that mentions a direction; an MCQ unit needs exactly 10
questions, 4 distinct options each, a valid answer 0–3, an explanation that does not say "option B", no "all/none of the above";
a cases unit needs exactly 5 scenarios and at least 6 terms to remember (the error text says 8, `checks.js:226`); a scenario unit
must cover every scenario number, and the setup text is copied from the curriculum, never taken from the model (`checks.js:239-240`).
At most 14 problems are listed (`checks.js:62`).

**Answer-key check for module tests** (`writer.js:82-110`). After an MCQ passes the gate, its options are shuffled by a
deterministic generator seeded from the question text (a FNV-1a hash then a linear congruential step, `writer.js:62-74`) so the
right answer is not always in one place. A second free model **that is not told the answers** (a different one from the writer if
one exists) answers all ten. Where it disagrees the question gets a `disputed` mark; with 4 or more disagreements the test is
rejected and retried (`DISPUTES_TOO_MANY = 4`, `writer.js:76`, `writer.js:104`); if it answers fewer than 8 of 10, or fails, the test
is saved with a note that the key was not verified (`writer.js:97-101`). With only one free model available the checker is that
same model (`writer.js:84`, `others[0]` fallback).

**The job** (`generator.js`). One job at a time; state is the record `academy/job.json` (`generator.js:20`, `generator.js:56-67`).
- *Start.* `POST /write/start` (superadmin, 60 per 10 min) with a scope (`all`, `module`, `chapter`, `quiz`, `unit`) and an optional
  `rewrite`; the whole course may not be rewritten at once (`generator.js:128-147`, `routes.js:60`). It queues the units of that
  scope in course order that have no saved text yet (or all of them for a rewrite) (`generator.js:103-110`).
- *Loop* (`generator.js:235-328`). Takes the first queued unit and asks the leading free model; the lead moves on after any
  rejection or transient failure (`turn += 1`). A request that comes back but fails the gate is retried, told the problems,
  up to 3 tries (`MAX_TRIES = 3`, `generator.js:21`); the problems list (up to 8) is added to the next request (`writer.js:121`). A
  rate-limited, timed-out, upstream-error or unreachable answer counts as "model busy" (`TRANSIENT`, `generator.js:27`). When
  every free model has been busy in turn, the job **waits** 30 s, then 60 s, 120 s, 300 s, 600 s, then 900 s three more times
  (`WAITS_MS`, `generator.js:24`) and after eight waits pauses with the reason (`generator.js:287`). A bad key, missing
  configuration, "not asked" (the spend guard refused) or no credit halts at once (`FATAL`, `generator.js:28`, `275`). A model the
  key cannot use (`bad_model`, `forbidden`) is dropped for the run (`generator.js:29`, `277-281`). Between requests there is a
  4,000 ms gap (`GAP_MS`, `generator.js:23`). A unit that fails 3 tries is recorded as failed with the reason and the loop goes on;
  5 failures in a row pause the job (`FAILED_IN_A_ROW`, `generator.js:25`, `317`).
- *Saving.* A passing unit goes to `ContentStore.save` immediately; a rewrite keeps the old text until the new one passes and keeps
  up to 4 older versions for restore (`store.js:10`, `store.js:51-55`).
- *Resumable.* Pause (`generator.js:149-158`), Resume (`161-175`: clears failures and queues what is missing), and an automatic
  carry-on: 60 seconds after server start, `resumeIfWanted` restarts a job whose saved status was "running" or "waiting" **if it
  was a free job, an NVIDIA key exists, and the owner's switch for unattended free requests is on** (`generator.js:178-194`,
  `server/app.js:2186-2187`; the timer is not set under the Node test runner or when `alertWatch === false`). A paid job is
  paused instead (`generator.js:181-184`).
- *Cost control.* A free job runs inside `guard.run({ click: false, ... })` whenever the owner has let free requests run unattended
  (`generator.js:201-207`), so even a coding mistake could not turn it into paid spend (the guard refuses). Otherwise a free job
  keeps the click of the person who started it. Spend-guard logic is in `server/ai/spend.js` (outside scope).

**Where it is stored.** MongoDB (VPS) or JSON files (dev) via `server/docs.js`: collection `academy_content` (one record per unit,
`{ id, current, history[≤4] }`), collection `academy_progress` (one record per person, id `u_` + first 12 hex of the SHA-256 of the
lower-cased e-mail), record `academy/job.json` (state and the last 30 log lines). All three are registered
(`server/docs.js:37`); `job.json` is not in `RECORDS` (`docs.js:34`), which only matters for the one-time file-to-MongoDB import
(inferred). A version carries `{ at, provider, company, model, free, by, data, note?, verified? }` (`writer.js:139`). I did not read
`server/data/` (rule 8), so how much of the course is already written on this machine or on the VPS is unknown; `GET
/api/admin/academy` returns the counts (`service.js:126`).

**Size of the feature.** `server/academy/` is 3,464 lines in 11 files (curriculum 418, service 495, generator 336, checks 267,
prompts 179, progress 171, writer 144, export 110, official 98, store 75, routes 70, units 56). The front end under `src/admin/academy/`
is 3,485 lines in 14 files (`git ls-files`, line count).

**Reading side** (`service.js`). All read from the stored units; none asks an AI.
- *Overview* per person: modules with chapter lists, how many units are written, read flags, last test, "carry on" chapter, due
  revision count, weak chapters, AI status, job status (`service.js:92-134`).
- *Chapter*: lesson, extras, term cards, scenario readings, official-source cards, a list of "check this" blocks, per-unit author model
  and version history, previous and next chapter, the person's own read/bookmark/note state (`service.js:157-201`).
- *Needs-confirmation marking* (`official.js:90-96`, `service.js:148-155`): a sentence is flagged "confirm at the official source" when it
  matches a topic word (lot size, expiry, STT, stamp duty, brokerage, GST, margin requirement, price band, circuit limit, settlement
  cycle, repo rate, market hours, pre-open ...) **and** carries a figure (a clock time, a percentage, a weekday, "lot size is N", a rupee
  brokerage). The 20 hand-written rule cards and 31 official links carry an "as of" date, 2026-11-29 (`official.js:10-71`).
- *Module test*: `submitQuiz` marks the answers on the server against the saved key and records the score, the 12 most recent attempts
  per module, a tally of right and wrong per chapter, and puts missed questions in the revision deck (`service.js:221-230`,
  `progress.js:130-139`). Question keys are `mcq:m<id>:<12-hex hash of the question text>`, so a rewritten test invalidates old keys
  (`service.js:220-227`, answer "stale" 409).
- *Revision* is a Leitner deck (`progress.js:1-8`, `95-118`): a missed question enters box 0, due at once; a correct answer moves it up
  and it returns after 1, 3, 7 then 21 days (`DAYS = [0, 1, 3, 7, 21]`, `progress.js:12`); correct from the last box removes it; wrong
  returns it to box 0. At most 1,500 items (the item furthest along is dropped to make room, `progress.js:99-103`). Up to 40 due items are
  returned (`service.js:290`). A key resolves back to the saved text or an earlier version of it (`service.js:234-273`).
- *Weak chapters*: chapters with at least 2 recent answers and a score under 70 % of the last 12 (`progress.js:160-168`).
- *Practice*: the scenario bank (52) with readings, and flashcards of all written term cards (`service.js:302-314`).
- *Glossary and term pages* (`service.js:317-345`); *search* builds an in-memory index of titles and text, rebuilt when the content stamp
  changes, needs every word of the query (2 to 80 characters) in the text, scores weight + 40 for an exact title, +12 prefix, +10 contains,
  returns up to 40 hits with a snippet, and includes the person's own notes (`service.js:348-402`).
- *Bookmarks and notes*: an address must be a real chapter, term or scenario; the title comes from the server, never the request. Up to
  600 bookmarks, 600 notes of 4,000 characters (`progress.js:13-15`, `service.js:406-413`).
- *Offline export*: `GET /export` returns the entire written course as one self-contained HTML page, with no script, dark-mode aware,
  `noindex`, plus the person's own notes; it is never written to disk (`export.js:1-3`, `routes.js:45-49`).

**Failure handling.** Routes wrap errors: an error with `status` answers it with its message; others answer 500 with a generic text and
are logged. Every Academy answer is `Cache-Control: no-store` (`routes.js:8-20`).

**Market connection: none.** The Academy reads no market data, price or account. It is general education and its prompt forbids stating any
current market fact.

### 3.9 What is outside the trading platform: a plain statement per module

| Module | Lines (server) | Front end (lines, `src/admin/...`) | Shares with trading features | Does not share |
|---|---|---|---|---|
| Loan book + documents + parsers | 945 + 837 + 491 + 285 + 223 + 155 + 71 + 764 + 214 + 146 + 127 = 4,258 | `loans/` 5,789 (14 files) | the record store (`loans`, `loans/insight.json`, cold `loan_docs`), Express app and guards, live topic `loans`, the daily backup vault lists `loans` (`server/vault.js:42`), the NVIDIA free AI service through `server/ai/loandesk.js`, preference view list (`server/prefs.js:17`); `pdf-text.js` and `xlsx-reader.js` are also used by TradeAI attachments and the journal tradebook import | no market data, no Kite, no orders; trading code never reads loans (`grep` for `"loans"` finds only `ai/loandesk.js`, `app.js`, `docs.js`, `live.js`, `loan-intake.js`, `loans.js`, `prefs.js`) |
| Expense ledger + review | 218 + 146 = 364 | `expenses/` 4,232 (8 files) | record store (`expenses`, `expenses/review.json`), live topic `expenses`, the shared `PageDesk` AI review helper | no trading data in or out; the "Stock Market" group is a label for the owner's own costs |
| Mandir | 347 | `temple/` 1,623 (4 files) | record store, live topic `system`, health report reads its settings, media folder on the same disk | nothing financial |
| Kundali | 334 | `kundali/` 2,744 (6 files) | record store (`kundali/record.json`), audit log, same `media/` folder as the Mandir | no AI, no market data |
| Print calendar | 125 | (Calendar page, outside this reader's list) | NSE holiday calendar and expiry lists used by the trading Calendar page | it is a market-calendar view, not personal |
| Market Academy | 3,464 | `academy/` 3,485 (14 files) | AI service (key store, model list, spend guard), record store, live topics `academy` and `academy-me`, supervisor roster (`app.js:2518`) | no market data; content is general education |

So, stated plainly: about 5,300 lines of server code (loan group 4,258, expenses 364, Mandir 347, Kundali 334) and about 14,400 lines
of front-end code (loans 5,789, expenses 4,232, Kundali 2,744, Mandir 1,623) are personal software of the owner; Market Academy (about 3,500 + 3,500
lines) is education. None of it analyses the market, places an order or feeds a signal.

## 4. Interfaces

### 4.1 HTTP routes

Guards (defined in `server/app.js`): `requireAdmin` = any signed-in person (`app.js:674-679`); `requireSuper` = signed-in
with role `superadmin`, else 403 (`app.js:680-686`). Every state-changing request under `/api` must also carry the header
`x-requested-with: vpt` and a same-site origin (`app.js:635-650`). The default JSON body limit is 10 KB (`app.js:621`);
`/api/admin/loans/documents/apply-all` and `/api/admin/loans/:id/details` get 96 KB (`app.js:619`).

**Loan book** (`server/loans.js:914-943`). All `requireSuper`. Writes share one limiter of 900 requests per 15 minutes
(`loans.js:925`). Every answer is the whole book (`loans.view()`, shape at `loans.js:539-553`) plus the named extra field.

| Method | Path | Handler | Extra field |
|---|---|---|---|
| GET | `/api/admin/loans` | `loans.js:927` | — |
| POST | `/api/admin/loans` | `loans.js:928` (201) | `id` |
| PUT | `/api/admin/loans/:id` | `loans.js:929` | `id` |
| PUT | `/api/admin/loans/:id/months/:month` | `loans.js:930` | `id` |
| POST | `/api/admin/loans/:id/paid-upto` | `loans.js:931` | `marked` |
| PUT | `/api/admin/loans/:id/details` | `loans.js:932` | `id` |
| DELETE | `/api/admin/loans/:id` | `loans.js:933` | `id` |
| POST | `/api/admin/loans/:id/restore` | `loans.js:934` | `id` |
| POST | `/api/admin/loans/:id/payments` | `loans.js:936` (201) | `payment` |
| PUT | `/api/admin/loans/:id/payments/:pid` | `loans.js:937` | `payment` |
| DELETE | `/api/admin/loans/:id/payments/:pid` | `loans.js:938` | `payment` |
| POST | `/api/admin/loans/:id/settle` | `loans.js:939-942` | `id` |

**Loan documents** (`server/loan-intake.js:760-835`). All `requireSuper`. Limiters per 15 minutes: `writes` 300, `uploads`
150, `pages` 400 (`loan-intake.js:774-776`). Raw body limits: 8 MB for a file, 300 KB for a page picture
(`loan-intake.js:778-779`).

| Method | Path | Limiter | Handler | Response |
|---|---|---|---|---|
| POST | `/api/admin/loans/documents/read?name=&loanId=&keep=1` (raw bytes; header `x-doc-password`) | uploads | `loan-intake.js:781-790` | the pending view (`loan-intake.js:254-286`): `token`, `file`, `docType`, `schedule`, `values`, `terms`, `ai`, `scan` |
| POST | `/api/admin/loans/documents/combine` | writes | `loan-intake.js:791` | the joint review (`loan-intake.js:487-512`) |
| POST | `/api/admin/loans/documents/apply-all` | writes | `loan-intake.js:792` (201) | whole book + `applied: { id, docIds, dropped, marked, details }` |
| GET | `/api/admin/loans/documents/:token/page/:page` | pages | `loan-intake.js:793-801` | the page picture as an attachment |
| POST | `/api/admin/loans/documents/:token/page/:page` (raw picture) | pages | `loan-intake.js:802` | the pending view |
| POST | `/api/admin/loans/documents/:token/hint` | writes | `loan-intake.js:803` | the pending view |
| POST | `/api/admin/loans/documents/:token/ai` | uploads | `loan-intake.js:804` | the pending view |
| POST | `/api/admin/loans/documents/:token/apply` | writes | `loan-intake.js:805` (201) | whole book + `applied: { id, docId, dropped, marked }` |
| DELETE | `/api/admin/loans/documents/:token` | writes | `loan-intake.js:806-809` | `{ ok: true }` |
| GET | `/api/admin/loans/:id/documents/:docId` | none | `loan-intake.js:810-819` | the file as an attachment |
| GET | `/api/admin/loans/:id/documents/:docId/view` | none | `loan-intake.js:820` | preview object (`loan-intake.js:653-671`) |
| DELETE | `/api/admin/loans/:id/documents/:docId` | writes | `loan-intake.js:821-824` | whole book |
| POST | `/api/admin/loans/ai/insights` | uploads | `loan-intake.js:825-829` | whole book (insight inside) |
| POST | `/api/admin/loans/ai/ask` | uploads | `loan-intake.js:830-834` | whole book + `answered` |

**Printable calendar** (routes in `server/app.js`, logic in `calendar-print.js`).

| Method | Path | Guard | Handler | Response |
|---|---|---|---|---|
| GET | `/api/admin/calendar/year?year=` | `requireAdmin`, 60/min | `app.js:1940-1955` | `{ year, today, days, months, totals, holidaysKnown, holidaySource, nseListSince, notes }` (`calendar-print.js:78-99`) |
| GET | `/api/admin/calendar/years` | `requireAdmin`, 60/min | `app.js:1957-1961` | `{ thisYear, max, years, newest }` (`calendar-print.js:122`) |

**Expense ledger** (`server/expenses.js:200-215`). All `requireSuper`.

| Method | Path | Limiter | Handler | Response |
|---|---|---|---|---|
| GET | `/api/admin/expenses` | none | `expenses.js:200` | `{ items (all, newest first), groups, categories, methods, today, limits }` |
| POST | `/api/admin/expenses` | 600 / 15 min | `expenses.js:213` (201) | `{ item }` |
| PUT | `/api/admin/expenses/:id` | 600 / 15 min | `expenses.js:214` | `{ item }` |
| DELETE | `/api/admin/expenses/:id` | 600 / 15 min | `expenses.js:215` | `{ ok, removed }` |
| GET | `/api/admin/expenses/review` | 240 / 15 min | `expenses.js:210` | `{ page, sent, ai: { review, by, at, current, running, error, choices } }`; may start a free AI call |
| POST | `/api/admin/expenses/review/ai` (body `provider`, `model`) | 20 / hour | `expenses.js:211` | `{ review, by, at, current }` |

**Mandir** (`server/temple.js:323-344`).

| Method | Path | Guard | Limiter | Handler |
|---|---|---|---|---|
| GET | `/api/admin/temple` | `requireAdmin` | none | `temple.js:323` (settings) |
| PUT | `/api/admin/temple` | `requireSuper` | 60 / 15 min | `temple.js:324` (volume, autoplay, auto, link, label, reset, useLibrary) |
| POST | `/api/admin/temple/upload?id&part&of&name&type` (raw body, 3 MB cap) | `requireSuper` | 600 / 15 min | `temple.js:325-331` |
| PUT | `/api/admin/temple/library/order` | `requireSuper` | 120 / 15 min | `temple.js:332` |
| PUT | `/api/admin/temple/library/:id` (rename) | `requireSuper` | 120 / 15 min | `temple.js:333` |
| DELETE | `/api/admin/temple/library/:id` | `requireSuper` | 120 / 15 min | `temple.js:334` |
| GET | `/api/admin/temple/media/:id` | `requireAdmin` | none | `temple.js:343` (file, cached 1 year) |
| GET | `/api/admin/temple/audio` | `requireAdmin` | none | `temple.js:344` (first file, 1 hour) |

**Kundali** (`server/kundali.js:259-331`). All `requireSuper`.

| Method | Path | Limiter | Handler | Response |
|---|---|---|---|---|
| GET | `/api/admin/kundali` | none | `kundali.js:259` | `{ chart, chartAt, chartBy, documents[], limits }` |
| PUT | `/api/admin/kundali/chart` (raw body up to 700 KB) | 30 / 15 min | `kundali.js:262-272` | the view; audit `kundali_chart_saved` |
| DELETE | `/api/admin/kundali/chart` | 30 / 15 min | `kundali.js:273-282` | the view; audit `kundali_chart_removed` |
| GET | `/api/admin/kundali/chart/export` | 60 / 15 min | `kundali.js:283-289` | JSON file, `no-store`; audit `kundali_chart_exported` |
| POST | `/api/admin/kundali/upload?id&part&of&name` (raw, 3 MB cap) | 400 / 15 min | `kundali.js:291-301` | `{ received, of }` or `{ done, item, view }`; audit `kundali_paper_added` |
| PUT | `/api/admin/kundali/documents/:id` (rename) | 120 / 15 min | `kundali.js:302` | the view |
| DELETE | `/api/admin/kundali/documents/:id` | 120 / 15 min | `kundali.js:303-312` | the view; audit `kundali_paper_removed` |
| GET | `/api/admin/kundali/documents/:id[?download=1]` | 240 / 15 min | `kundali.js:315-331` | the file; audit `kundali_paper_downloaded` on download only |

**Market Academy** (`server/academy/routes.js:30-67`). "read" = `requireAdmin`, 600 / min; "own" = `requireAdmin`, 900 / 10 min;
"run" = `requireSuper`, 60 / 10 min. Every answer is `Cache-Control: no-store`.

| Method | Path | Class | Handler (service method) |
|---|---|---|---|
| GET | `/api/admin/academy` | read | `overview` |
| GET | `/api/admin/academy/chapter/:id` | read | `chapter` |
| GET | `/api/admin/academy/quiz/:module` | read | `quiz` |
| GET | `/api/admin/academy/glossary`, `/term/:slug`, `/search?q=`, `/practice`, `/revision`, `/saved`, `/links`, `/studio` | read | `glossary`, `term`, `search`, `practice`, `revision`, `saved`, `links`, `studio` |
| GET | `/api/admin/academy/export` | `requireAdmin`, 12 / 10 min | `exportHtml` (HTML download) |
| POST | `/api/admin/academy/me/visit`, `/me/read`, `/me/bookmark`, `/me/note`, `/me/mark`, `/me/quiz/:module` | own | a person's own progress |
| POST | `/api/admin/academy/write/start` | run | `generator.start` (free only) |
| POST | `/api/admin/academy/write/paid` | `requireSuper`, 20 / hour | `generator.start` in paid mode; needs `confirm: true` |
| POST | `/api/admin/academy/write/pause`, `/resume`, `/restore` | run | pause, resume, put an older version back (refused while the writer is busy, `service.js:460`) |

Body limit for these is the app default of 10 KB (`server/app.js:621`), which is why note text is capped at 4,001 characters
(`routes.js:55`). Any signed-in person (not only superadmins) can read the whole course and use their own progress.

### 4.2 Schedulers and timers

| What | How often | Where |
|---|---|---|
| Loan book `catchUp` (make the new month's rows) | 5 s after start, then every 60 min; timers are `unref`'d | `server/loans.js:506-519`, started at `server/app.js:1152` |
| Pending loan uploads sweep | no timer; runs on every `read` and every token lookup | `server/loan-intake.js:132-136`, `139`, `155` |
| Academy writing loop | runs only after a Start, Resume or an automatic carry-on; one request at a time, 4 s between requests, waits of 30 s up to 900 s when every free model is busy | `server/academy/generator.js:235-328`, `24` |
| Academy carry-on after a server start | one `setTimeout` of 60 s after start (`unref`'d in intent; not set under the Node test runner or with `alertWatch === false`) | `server/app.js:2186-2187`, `generator.js:178` |
| Expense review (free, automatic) | no timer: starts from a page request if today has no review and the last failure is older than 30 min | `server/expense-review.js:115-130` |
| Mandir abandoned upload parts | no timer: swept when a new upload starts (older than 24 h) | `server/temple.js:258`, `297-307` |
| Kundali abandoned upload parts | no timer: swept when a new upload starts (older than 24 h) | `server/kundali.js:159`, `230-241` |
| Calendar print | no timer; built on request | `server/app.js:1940-1961` |

### 4.3 Collections and files read or written

| Store | Kind | Written by | Read by |
|---|---|---|---|
| `loans` | collection (`server/docs.js:37`) | `loans.js:458` | `loans.js:444` |
| `loans/insight.json` | record (`server/docs.js:34`) | `loan-intake.js:731`, `loan-intake.js:754` | `loans.js:538`, `loan-intake.js:711` |
| `loan_docs` | cold collection (`server/docs.js:39`) | `loan-intake.js:616`; removed at `loan-intake.js:675` | `loan-intake.js:644`, `loan-intake.js:743` |
| `expenses` | collection (`server/docs.js:37`) | `expenses.js:168`, `176`, `183` | `expenses.js:159`, `164`, `173`, `181` |
| `expenses/review.json` | record | `expense-review.js:110`, `126` | `expense-review.js:97` |
| `temple/settings.json` | record | `temple.js:111`, `117`, `198`, `217`, `227`, `239`, `292` | `temple.js:106` |
| `<dataDir>/media/temple-*.{mp3,m4a,...}` and `upload-*.part` | files on disk (excluded from records and backups by `docs.js:43`, pattern `^media\/`) | `temple.js:259-288` | `temple.js:341` (`sendFile`) |
| `kundali/record.json` | record, in `RECORDS` (`docs.js:34`) | `kundali.js:118`, `132`, `204`, `215`, `226` | `kundali.js:74` |
| `<dataDir>/media/kundali-*.{pdf,jpg,png,webp}` and `kundali-upload-*.part` | files on disk (same exclusion) | `kundali.js:160-201` | `kundali.js:330` (`sendFile`) |
| `academy_content` | collection | `academy/store.js:44` | `store.js:20` |
| `academy_progress` | collection | `academy/progress.js:49` | `progress.js:36` |
| `academy/job.json` | record | `academy/generator.js:66` | `generator.js:57` |

### 4.4 Live (SSE) topics

No file in this scope publishes a topic itself. Topics are derived elsewhere: a successful write under a path prefix
publishes that prefix's topics, and a saved record publishes its store's topic (`server/app.js:668-672`).

| Trigger | Topic | Where the mapping is |
|---|---|---|
| Write under `/api/admin/loans` | `loans` | `server/live.js:40` |
| Save to a store matching `^loans(\/|$)` | `loans` | `server/live.js:272` |
| Write under `/api/admin/expenses` or a save to the `expenses` collection | `expenses` | `server/live.js:77`, `live.js:254` |
| Write under `/api/admin/kundali` or a save under `kundali/` | `kundali` | `server/live.js:78`, `live.js:255` |
| Write under `/api/admin/temple` or a save under `temple/` | `system` | `server/live.js:71`, `live.js:270` |
| Write under `/api/admin/academy/me`; a save to `academy_progress` | `academy-me` | `server/live.js:81`, `live.js:258` |
| Write under `/api/admin/academy`; a save under `academy/` or to `academy_content` | `academy` | `server/live.js:82`, `live.js:257` |
| The writing job changing state (`onChange`) | `academy` (through `live.watch("academy", () => academy.fingerprint())`) | `server/app.js:2615`, `academy/service.js:476-479` |

(The expense/kundali/temple/academy/loan mappings were read from `server/live.js` by grep only; that file belongs to another reader.)

### 4.5 Environment variables

No file in this scope reads an environment variable (`grep -n "process.env"` over every file in scope returned nothing). Everything
is passed in through constructors: `docs`, `dir` (the data directory), `ai`, `now`, `log`, `gapMs`, `sleep`. The only switches that
affect this scope sit elsewhere: `opts.loanWatch`, `opts.alertWatch`, `opts.academyResume`, `NODE_TEST_CONTEXT` and the options
`academyGapMs`, `academySleep` in `server/app.js:1152`, `2183-2187`, and the owner's setting for unattended free AI requests (stored in the
AI settings, read through `ai.freeAutoOn()`, `server/ai/service.js:478`), which decides whether Academy writing may carry on by itself.
The NVIDIA key and any paid-company key are stored in the AI page's settings, not in the environment (inferred from `ai._key`).

## 5. Calculations, indicators, signals, scores and predictions

Nothing in this scope computes a market indicator, signal, score or prediction. The calculations here are loan arithmetic,
expense arithmetic and course-progress arithmetic.

### 5.1 Loan arithmetic (`server/loans.js`)

**Rounding.** `r2(x) = Math.round(x * 100) / 100` — two decimals (paise), JavaScript half-up on the binary value
(`loans.js:63`). Rates are rounded to three decimals (`loans.js:106`).

**One month's split** (`splitOf`, `loans.js:193-198`), where `before` is the balance before the row:
- method `emi`: no split (principal and interest are null).
- method `schedule` and the row has a lender's principal: `principal = r2(min(before, row.principal))`,
  `interest = r2(row.interest or 0)`.
- otherwise (method `principal`, or a schedule row without a lender figure): `interest = r2(before × row.rate / 1200)`
  (the yearly percentage divided by 12 months and by 100); `principal = r2(min(before, max(0, row.emi − interest)))`; the
  interest shown is `r2(min(row.emi, interest))`.

**Running balance** (`schedule`, `loans.js:204-216`). Start at `loan.startBalance`. For each row in month order:
1. if the row is ticked paid: `balance = r2(balance − min(balance, X))` where X is the whole EMI for method `emi`, else the
   row's principal (`loans.js:211`);
2. if the row has a part-payment: `balance = r2(balance − min(balance, extra))` — applied whether or not the row is ticked
   paid (`loans.js:212`);
3. if the row has a typed bank balance: `balance = bankBalance`, replacing the sum (`loans.js:213`).
The row then reports `before`, `reduced = r2(before − balance)` and `outstanding = balance` (`loans.js:214`). An unpaid row
changes nothing: no interest is added to the balance for a missed month.

**Months still to come** (`upcomingOf`, `loans.js:219-235`). With a lender's schedule: the plan's months after the last
row. Otherwise projected from the outstanding for up to 600 months while the balance exceeds 0.005:
`interest = r2(bal × rate / 1200)` (0 for method `emi`); stop if the EMI does not exceed the interest;
`principal = r2(min(bal, emiAmount − interest))`; `bal = r2(bal − principal)`; the row's EMI is `r2(principal + interest)`,
so the last instalment is smaller.

**Payoff estimate** (`payoff`, `loans.js:241-253`). Up to 1,200 months: `i = left × rate / 1200` (not rounded); return null
if `emi <= i`; `interest += i`; `left = left + i − emi`; when `left <= 0.005` return `{ count: n, interest: r2(interest) }`.

**Prepayment simulation** (`simulate`, `loans.js:360-372`). `bal = max(0, r2(balance − lump))`. In mode `emi` with a lump
sum the EMI is recomputed over the original number of months n from `payoff`: with monthly rate `m = rate / 1200`,
`pay = r2(bal × m × (1 + m)^n / ((1 + m)^n − 1))`, or `r2(bal / n)` when the rate is 0 (`loans.js:366-367`). The result is
`payoff(bal, rate, pay + extra)` as `{ months, interest, emi }`. It is exported and used only to build the "if prepaid now"
figure given to the AI: a lump of `min(₹100,000, outstanding)` (`loan-intake.js:691-696`).

**Summary figures** (`viewOf`, `loans.js:285-353`).
- `interestRemaining`: null for method `emi`; 0 when closed; for `schedule` the sum of the interest of unpaid rows and
  upcoming months; otherwise `payoff(...).interest` (`loans.js:302`).
- `emisLeft`: `schedule` → unpaid rows + upcoming months; `principal` → `payoff(...).count`; `emi` →
  `ceil(outstanding / emiAmount)` (`loans.js:305-310`). `endMonth` is the next instalment's month advanced by
  `emisLeft − 1` months (`loans.js:311-314`).
- `paidPrincipal = Σ over paid rows of (reduced − extra)`; `paidInterest = Σ interest of paid rows` (`loans.js:333-334`).
- `repaidPct = clamp(0, 100, r2((totalAmount − outstanding) / totalAmount × 100))` (`loans.js:336`).
- `interestThisMonth`: the running month's row interest, else `r2(outstanding × rate / 1200)` (`loans.js:343`).
- `next.inDays`: whole days between today (IST) and the next EMI date (`loans.js:89`, `loans.js:342`).

**Totals** (`totalsOf`, `loans.js:375-433`). Sums across loans, each through `r2`. Average rate is weighted by what is
owed: `avgRate = r2(Σ(rate × outstanding) / bank outstanding)` over open bank loans (`loans.js:413`). `debtFree` is the
latest `endMonth`, or null if any open loan has none (`loans.js:430`).

**Cash loan** (`cashViewOf`, `loans.js:256-282`): `outstanding = max(0, r2(totalAmount − Σ payments))`; a running balance
is shown beside each payment in date order.

**How it is checked.** Tests exist (`server/test/loans.test.js`, `loan-docs.test.js`, `loan-batch.test.js`); they were not
run (brief rule 2). There is no reconciliation against a bank's figures except the `bankBalance` override.

### 5.2 Reading a repayment schedule (`server/loan-schedule.js`)

**Lines.** Each row of cells is joined; the first date on it is the instalment's date; up to 4 further dates are removed
(`loan-schedule.js:70-80`). Dates are read in five forms tried in order (ISO; "12 Jan 2026"; "Jan 12, 2026"; d/m/y falling
back to m/d/y; month and year only, taken as the 1st) (`loan-schedule.js:30-36`). Two-digit years below 70 are 20xx, others
19xx (`loan-schedule.js:21`); years must be 1980–2100 (`loan-schedule.js:23`). A number token matches Indian or western
grouping, an optional currency mark, brackets for negatives, `%`, `Cr`/`Dr` (`loan-schedule.js:54-64`). A line with no
number or more than 4 words of three or more letters is not an instalment line (`loan-schedule.js:93-95`). At most 4,000
lines are collected (`loan-schedule.js:344`).

**Family.** Lines are grouped by how many numbers they hold; the families are ranked by `count × min(numbers + 1, 4)` and
the best four are tried (`loan-schedule.js:348-355`). Dates must run forward and span at least 20 days
(`loan-schedule.js:361-369`).

**Columns that are not money** (`classify`, `loan-schedule.js:144-169`): a whole-number column rising by exactly 1 on at
least 85 % of lines and never above 1,000 is the instalment number; a column that is more than 80 % percentages, or more
than 95 % values between 0 and 50 with few distinct values, is the rate; a whole-number column within 0–95 is a day count
and is dropped.

**Tolerance.** Two amounts are "near" when they differ by at most `max(1.5, 0.05 % of the larger)` (`loan-schedule.js:140-141`).

**Roles** (`rolesOf`, `loan-schedule.js:201-280`), tried in order:
1. A column that equals two others added on at least 85 % of lines is the EMI; of the two parts the principal is the one a
   balance column falls by (at least 80 % of lines, `loan-schedule.js:172-188`), else the one that rises. Competing triples
   are ranked: `score + 2 if the total is level + (1 + balance score) if a balance fits` (`loan-schedule.js:218-224`).
2. A balance that falls by one column → that column is the principal.
3. Two columns, one rising and one falling, with a level sum → principal and interest.
3b. A level column with one part beside it → EMI and that part.
4. A level column and perhaps a falling balance → `how: "balance"` or `"computed"`.
"Level" (`steady`) means at least 75 % of values within `max(2, 1 %)` of the median (`loan-schedule.js:192-195`); "falling"
means at least 90 % of steps down; "rising" at least 85 % of steps up (`loan-schedule.js:190-191`).

**Working the split out.**
- From a balance: `principal = r2(max(0, min(emi, before − after)))`, `interest = r2(max(0, emi − principal))`
  (`loan-schedule.js:433-437`). When the opening balance is not given it is estimated as
  `r2((first balance + first EMI) / (1 + monthly rate))`, the monthly rate coming from the hint or from the second line's
  implied interest (`loan-schedule.js:423-430`).
- From the EMIs alone (`splitByRate`, `loan-schedule.js:316-326`): `interest = r2(min(emi, bal × annual / 1200))`;
  `principal = r2(min(bal, max(0, emi − interest)))`; on the last line, if what is left is positive and at most
  `max(₹50, 5 % of the EMI)`, the principal takes all of it; `bal = r2(bal − principal)`; interest is then restated as
  `r2(max(0, emi − principal))`.
- A missing rate (`rateFor`, `loan-schedule.js:287-304`): bisection between 0 % and 100 % for 60 iterations on the balance
  left after all instalments, with `b = b + b × annual / 1200 − e` per instalment; null if 0 % leaves more than
  `max(1, 0.2 % of the amount)` unpaid or 100 % over-repays; rounded to 2 decimals.
- A missing amount (`amountFor`, `loan-schedule.js:306-310`): the present value of the instalments,
  `v = (v + emi) / (1 + annual / 1200)` from the last line backwards, rounded to paise.
- If the rate is still unknown it is estimated as the second line's interest over the first closing balance × 1200 (or the
  first interest over the amount × 1200), accepted when between 0 and 60 (`loan-schedule.js:455-458`); with a balance, the
  median of the per-line implied rates (`loan-schedule.js:438-441`).

**Checks returned with every schedule** (`loan-schedule.js:463-484`): how many lines have EMI = principal + interest
(`addUp`), how many balances carry on (`carry`), whether the last balance is at most `max(₹5, 5 % of the first EMI)`
(`cleared`), gaps of more than 75 days, and other dated lines left out. At most 600 instalments are kept
(`loan-schedule.js:18`, `loan-schedule.js:460-461`).

**Excel dates** (`fromSheet`, `loan-schedule.js:101-132`): a column is a date column when at least 2 cells are 5-digit
serials between 29,221 and 73,051 (1980–2100), at least 80 % of steps are 1–95 days, and at least 90 % are whole; serials
are converted from the base 30 Dec 1899. Long decimals of 1 or more are rounded to paise.

### 5.3 Determinism, time handling and market-session notes (loans, parsers, calendar)

- **Clock.** `Loans` and `LoanIntake` take an injectable `now` (`loans.js:436`, `loan-intake.js:122`). All day and month
  decisions use the IST calendar date (`loans.js:64`); no UTC/IST mix-up was found in `loans.js`. `loan-intake.js:182`
  repeats the IST shift inline (`+ 5.5 * 3600000`).
- **Randomness.** `crypto.randomBytes` for loan ids (`loans.js:559`), payment ids (`loans.js:718`), upload tokens
  (`loan-intake.js:153`) and document ids (`loan-intake.js:567`). No `Math.random`.
- **Floating point.** Money is binary floating point rounded to two decimals at each step. `payoff` accumulates unrounded
  interest and rounds once (`loans.js:246-250`), while `upcomingOf` rounds every month (`loans.js:228-231`); the two can
  differ by paise for the same loan (inferred).
- **Ordering.** `usualEmi` breaks ties between equally frequent instalments by insertion order (`loans.js:174-178`).
  `planByMonth` and `schedule` sort by month string (`loans.js:171`, `loans.js:207`).
- **Day-count.** Interest is always one-twelfth of the yearly rate per month; the header says banks count by the day and
  that this is an estimate (`loans.js:14-15`).
- **Look-ahead, survivorship, NSE sessions.** Not applicable to loans or the parsers. For the calendar: the page is built
  from the calendar object handed in; the year's `holidaysKnown` is tested with one probe date, 15 June
  (`calendar-print.js:90`, `calendar-print.js:96`); expiries the exchange has not listed are flagged `scheduled` and a
  note says they may move (`calendar-print.js:55`, `calendar-print.js:97`). A weekend holiday name is not shown as a
  holiday (`calendar-print.js:35`). The calendar marks days only; it holds no session times.

### 5.4 Expense arithmetic (`server/expense-review.js`, `server/expenses.js`)

All sums are plain additions of the stored amounts, rounded once to whole rupees for the AI figures (`r0`, `expense-review.js:17`,
`31`). Month keys are the first 7 characters of the date string (`expense-review.js:18`), so "this month", "last month" and the
12-month window are string comparisons on the entry's own day; `addMonths` uses UTC dates for month arithmetic only (`expense-review.js:19`).
"Last 12 months" is the current month and the 11 before it (`expense-review.js:44`, `75`); "last 90 days" is the days after (today − 90) up
to today, computed by subtracting 90 × 86,400,000 ms from today's UTC midnight (`expense-review.js:45`), which is exact because IST has no
daylight saving. Weekday grouping uses the UTC weekday of the date string at midnight (`expense-review.js:79`), which is the correct weekday
of that calendar date. `median` of the monthly totals gives "about N a month" (`expense-review.js:20-23`, `66`). The ledger's
own totals are not computed on the server. Nothing is a score, prediction or signal.

### 5.5 Course progress arithmetic (`server/academy/progress.js`, `service.js`)

- Spaced repetition: boxes 0 to 4, due after `[0, 1, 3, 7, 21]` days from the moment of the answer (`progress.js:12`, `112`).
- Weak chapter: last 12 answers per chapter, at least 2 of them, share correct below 70 % (`progress.js:125`, `166`).
- Test score: number of correct answers out of the test's questions; best score and last attempt are reported (`service.js:108-116`,
  `229`). Marking is done on the server against the saved key; a client-supplied answer array is compared by position index
  (`service.js:226`).
- Search score: `weight + 40 (exact title) + 12 (title starts with the query after its number) + 10 (title contains the query)`; weights:
  module 6, chapter title 8, lesson text 3, section text 2, extras 1, scenario 3, term 7, note 5 (`service.js:353-389`).
- Question keys use the first 12 hex characters of SHA-256 of the lower-cased text (`progress.js:21`, `service.js:24`).
- Option shuffle: seed 2166136261; for each character `seed = imul(seed XOR charCode, 16777619)`; then a Fisher-Yates pass with
  `seed = imul(seed, 1664525) + 1013904223` and `j = (seed >>> 16) % (i + 1)` (`writer.js:62-74`). Deterministic per question text.

### 5.6 Determinism and time (expenses, temple, kundali, academy)

- **Clock.** Every class takes an injectable `now`. Expense dates use IST (+5.5 h added then `toISOString`), `expenses.js:25`, `113`;
  `expense-review.js:15-16`. Academy timestamps are UTC ISO strings, except the export's date, which adds 5.5 h (`service.js:468`).
  Revision due times are absolute UTC instants (`progress.js:112`), so "due" is exact, not "due on a calendar day".
- **Randomness.** `crypto.randomBytes` for expense ids (`expenses.js:167`) and Mandir/Kundali ids (`temple.js:109`, `286`; `kundali.js:176`,
  `199`). The Academy's only "random" is the seeded shuffle above. No `Math.random` in scope.
- **Model output.** Course text is whatever the models returned at the time; it is not reproducible. Different models may write
  neighbouring units, and `by`/`model` is stored per unit (`writer.js:139`).
- **Market sessions.** None of expenses, temple, kundali or academy handles sessions, holidays or circuits. The Academy's content discusses them
  but the prompts forbid stating current times and rules as fact (`prompts.js:19-21`).

## 6. External dependencies

**npm packages.** None outside Node's standard library and Express in the files of this scope: `crypto`, `zlib`, `fs`, `path`,
`node:crypto`, `node:fs`, `node:path` and `express` (`temple.js:18-21`, `kundali.js:16-18` and its in-function `require("express")`
at `kundali.js:246`, `loan-intake.js` for `express.raw`, `pdf-*.js`, `xlsx-reader.js` use `zlib` and `crypto`). `jszip`, `pdfjs`, `exceljs`
and similar libraries are **not** used: PDF, ZIP and XLSX are read by hand-written code.

**Internal dependencies.** `server/docs.js` (record store), `server/ai/pagedesk.js` (expense review), `server/ai/loandesk.js` (loan AI),
`server/ai/attach.js` (`sniff`, `readAttachment` used by `loan-files.js`), `server/ai/client.js` (`AiError`), `server/ai/providers.js`
(`PROVIDERS`, `FREE_PREFERENCE`, `isFree`, `providerOf`), `server/ai/brains.js` (prompt registry; the Academy registers 7 prompts at load,
`prompts.js:176-177`), `server/ai/spend.js` through `ai.guard` (Academy free job).

**Third-party endpoints called by this scope.**
- NVIDIA's hosted model API (free tier) through the AI service: for the Academy writer and checker (`writer.js:55-59`), the loan desk
  (`server/ai/loandesk.js`) and the expense review (`PageDesk`).
- Paid companies (Anthropic, OpenAI, Gemini, DeepSeek, Moonshot, per `pagedesk.js:choices`) only: Academy "paid" button, an expense review
  on a press with a chosen provider. The loan desk uses NVIDIA only (`server/ai/loandesk.js:2-13`).
- No call to Kite, NSE or any other market source from files in this scope. The print calendar receives its data as arguments; the app's
  NSE holiday sync is elsewhere.
- YouTube is only linked, never fetched by the server (`temple.js:11-13`). Official links in `academy/official.js` are plain
  addresses shown to the reader; the server never requests them. Their "checked" labels were set by hand on 2026-11-29 (`official.js:5-8`).

**Environment variables.** None read in scope (section 4.5).

## 7. Observations for later phases

Nothing below was acted on.

### (a) Dead or unused code

1. **verified** `Kundali.addFile` (`kundali.js:174-180`) is called only by its test (`server/test/kundali.test.js:143`); `grep -rn addFile server scripts` finds no other caller.
2. **verified** `GET /api/admin/temple/audio` and `Temple.audioPath` (`temple.js:159-163`, `344`) are kept for the first version's address; no file under `src/` mentions `temple/audio`.
3. **suspected** `GET /api/admin/academy/links` (`routes.js:43`, `service.js:471`) has no caller in `src/` by grep of the literal path (the front end may build the address another way).
4. **suspected** several loan and PDF exports (`rc4`, `pdfBytes`, `crc32`, `readCMap`, `operations`, `MAX_ROWS`) exist for tests only; not checked one by one.

### (b) Duplicated logic

1. **verified** The chunked-upload code (part 0 check, tmp file, append, size cap, last-part adoption, abandoned-part sweep, `cleanLabel`, `sniff`) is written twice: `temple.js:71-95`, `246-307` and `kundali.js:36-52`, `148-241`. Two `sniff` functions with different file types, two `MAX_PART`, two `_sweep`.
2. **verified** The same `wrap` error wrapper, `by(req)` helper and `*Error` class (message, code, status) appear in `expenses.js:105-111`, `190-199`, `temple.js:37-43`, `313-322`, `kundali.js:28-34`, `247-256`, `loans.js` and `academy/routes.js:8-21`.
3. **verified** IST shift is reimplemented in `expenses.js:25`, `113`, `expense-review.js:15-16`, `loans.js:31`, `64`, `loan-intake.js:182` (inline `5.5 * 3600000`), `service.js:468`.
4. **verified** Two hash helpers for 12-hex keys (`progress.js:21`, used by `service.js:24`).

### (c) Redundant or overlapping calls

1. **verified** The expense review's automatic start is triggered by `GET /api/admin/expenses/review` (`expense-review.js:121`). Every open of the page, from any tab, checks for a review for today; after a failure it retries every 30 minutes while someone keeps the page open. It is bounded (one in flight, `this.busy`) but it is an AI call started by a page view, not by a click or schedule.
2. **suspected** The loan page reads the entire loan book on every write (every route returns `loans.view()`, `loans.js:926`), including the history, and `view()` re-runs `catchUp` and deep-copies every loan (`loans.js:444`, `527-528`).

### (d) Correctness bugs and risks

1. **verified** An Academy MCQ test can be "verified" by the same model that wrote it. When only one free model is set up, `verifyKey` takes `others[0]`, which is the writer (`writer.js:84`). The note then says a second model agreed, but the check is not independent. The note text reads "A second free model ... agreed" (`writer.js:108`) regardless.
2. **verified** The gate's error text for the "terms to remember" check says "at least 8" but the code tests `< 6` (`checks.js:226`); the prompt also asks for 8 to 15 (`prompts.js:101`). A unit with 6 or 7 terms passes.
3. **verified** The quality gate does not check that an explanation is true; it checks shape and a set of phrases (`checks.js:7-8`). A confident wrong explanation passes. The only content verification is the second-model answer check for module tests. The honesty regexes are narrow (a dated move needs a month name and a year 20xx; `LIVE` is a fixed phrase list, `checks.js:36-39`).
4. **verified** The "confirm this" marker (`official.js:90-96`) flags only text with both a topic word and a figure of a few shapes; a stated STT rate such as "0.1 of the value" (no `%`) or a lot size written in words passes unflagged.
5. **verified** Loan balance never grows for a missed month: an unpaid row changes nothing, no interest is capitalised (`loans.js:204-216`). The summary is therefore only an estimate for overdue loans; `scheduleOld` and `coversInterest` flags warn partly. The header already says it is an estimate (`loans.js:14-15`).
6. **verified** `payoff` and `upcomingOf` round differently (`loans.js:241-253` against `219-235`), so "interest still to pay", "EMIs left" and the month the loan ends can differ by paise or a month for the same loan (inferred effect).
7. **suspected** Expense "last 12 months by category" takes only the top 14 (`expense-review.js:77`) and "costs that come round" ignores categories with more than 2 entries in any one month (`expense-review.js:65`); a regular cost paid weekly is never named.
8. **suspected** The Mandir's `settings()` calls `_load()`, which can write the record (migration) on a GET by any signed-in person (`temple.js:105-119`, `132-133`, `323`); the writes run only once (the `volume1pct` flag), so the risk is low.
9. **verified** `Temple.part` checks the whole library size only on the last part, after the full file has been written to disk (`temple.js:280-285`); a 200 MB upload can be accepted onto the disk and then refused. The temporary file is removed on refusal (`temple.js:283`).
10. **verified** Academy `search` and `cards()` rebuild whole indexes on every content change (`service.js:47-57`, `348-377`), and `ContentStore` keeps every unit, with up to 4 older versions each, in one in-memory `Map` loaded from `docs.items` (`store.js:19-21`). With 407 units of long text this is the Academy's memory footprint, held for the life of the process (see (e)).

### (e) Performance risks

1. **verified** The four parsers are synchronous (no `await`, worker or stream), so one 8 MB PDF (up to 120 pages, 12,000 rows, 60,000 runs per page, `pdf-text.js:654`, `757`; 25 MB per inflated stream, `pdf-text.js:18`) blocks the whole Node process, including live SSE pushes to the trading pages, for the duration of the parse. XLSX allows 120 MB unpacked per entry (`xlsx-reader.js:9`). Section 3.3.
2. **verified** `LoanIntake.preview` parses the kept file again on every preview request (`loan-intake.js:649-669`); same for `readOrKeep` on every upload.
3. **verified** Pending uploads hold up to 24 files and 80 MB of raw bytes plus parsed text and pictures in memory for 60 minutes (`loan-intake.js:29-31`, `132-136`).
4. **verified** The Academy's `overview` and `chapter` answers recompute everything from the store per call (`service.js:92-201`), including `_ready` over all units per chapter (105 chapters × a filter on units); bounded and cheap at current size (407 units), but each call also reads the person's whole progress record (`progress.js:41-44`, a deep copy).
5. **suspected** `ExpenseReview.view` and `Expenses.list` copy and sort the full ledger on every call (`expenses.js:159-161`); with the 50,000 cap that is a large per-request cost, but a personal ledger is far smaller.
6. **verified** `GET /api/admin/expenses` returns the whole ledger in one answer by design (`expenses.js:15-16`, `200`).

### (f) Security concerns

1. **verified** The Kundali papers and Mandir media are files under `<dataDir>/media/`. That path is excluded from "records" and from the daily backup (`docs.js:43`; `vault.js:16` says the temple's audio is left out). The Kundali header says the chart is backed up (true: `RECORDS`, `docs.js:34`), but a paper is not part of that record, only its metadata. If the disk is lost, the papers are lost (suspected: whether another backup, such as a server disk snapshot, covers `media/`).
2. **verified** The kept loan documents are stored as base64 in cold collection `loan_docs` with the original, possibly still password-protected, bytes (`loan-intake.js:616`), together with a blanked text copy. The blanking is pattern-based and the file says names in running text can remain (`loan-fields.js:250-251`), so identity data may stay in the stored text and in the original file. This is access-protected by `requireSuper` and `no-store` (`loan-intake.js:810-819`).
3. **verified** The PDF password travels in a request header, not the URL, and is not kept (`loan-intake.js:782-788`, `16`). It does pass through the app's server logs only if the logger prints headers (not checked).
4. **verified** The AI sees blanked loan text and numeric figures; a **photo or scanned page cannot be blanked**, so its full content, including identity details, goes to the free NVIDIA model when the owner presses read (`loan-intake.js:388-395`). The expense review sends totals only (`expense-review.js:4-6`). The Kundali is never sent to an AI (`kundali.js:13-14`; the module imports nothing from `ai/`).
5. **verified** Hand-written parsers run on uploaded bytes: inflate caps (25 MB per stream, `pdf-text.js:18`; 120 MB per ZIP entry, `xlsx-reader.js:9`; 40 million pixels, `pdf-pictures.js:9`) and loops capped, but the whole process is blocked while a hostile file is parsed (see (e)). Only superadmins can upload (`requireSuper`), which limits exposure. ZIP64 and encrypted ZIP entries are not supported (inferred).
6. **verified** Mandir `GET media/:id` and `audio` are open to any signed-in person (`requireAdmin`, `temple.js:343-344`); anyone signed in can stream the owner's uploaded files by id (12 hex, unguessable but not secret once shared). The files are devotional audio, so low impact.
7. **verified** `requireSuper` guards every loan, expense and Kundali route; the Academy's read routes are `requireAdmin` (`routes.js:30`), so any signed-in person can read the whole written course and every learner's own progress is keyed by a hash of their e-mail (`progress.js:22`).
8. **verified** Academy notes are stored per person, and the offline export includes only the caller's own notes (`service.js:466-469`).
9. **verified** The Kundali paper route sets `X-Frame-Options: SAMEORIGIN` and a `frame-ancestors 'self'` CSP and serves with `nosniff` and `no-store` (`kundali.js:321-328`); loan downloads are attachments only (`loan-intake.js:810-819`). Both are sound.
10. **suspected** Rate limits are per-route in-memory counters (`limiter(...)` from `app.js`); a restart resets them (not checked in this scope).

### (g) AI controls, buttons and settings screens in scope

| Place | What the control does | Free or paid | Automatic or click | Evidence |
|---|---|---|---|---|
| Academy "Write" (start, pause, resume) | Starts, pauses or resumes the free writing job for a scope | Free NVIDIA only | Click, but then runs unattended; carries on after restart if the owner's switch for unattended free requests is on | `routes.js:60`, `65-66`, `generator.js:178-194` |
| Academy "Write with a paid company" | Starts a paid job for one chapter, one module test or one unit; picks a company | Paid | Click with a confirm flag | `routes.js:61-64`, `generator.js:133` |
| Academy rewrite | Rewrites a module, chapter or unit; the old text is kept until the new passes | Free (or paid for chapter/unit) | Click | `generator.js:128-134` |
| Academy restore | Puts an earlier saved version back | none | Click | `routes.js:67`, `store.js:58-64` |
| Academy "studio" page | Shows which models wrote how many parts, the job log and the failed units | none | read | `service.js:441-456` |
| Expense review | Reads totals and gives a review; a model and company can be chosen on a press | Free NVIDIA by default; paid if chosen | Free: automatic once per day on page view; paid: click | `expense-review.js:115-143`, `expenses.js:210-211` |
| Loan documents "Read with AI" | Sends blanked text (or a picture) to the free model for figures | Free NVIDIA only (no paid fallback) | Click | `loan-intake.js:335-385`, `826`, `831` |
| Loan "insights" and "ask" | AI analysis of the loan book and a question about a loan | Free NVIDIA only | Click | `loan-intake.js:715-756`, `825-834` |
| Kundali | no AI control | n/a | n/a | `kundali.js:13-14` |
| Mandir settings | Volume, autoplay, Auto (play the list in order), source, library order | n/a | settings screen | `temple.js:165-200` |
| Expenses / loans pages | Entry forms and lists, no settings screen | n/a | n/a | n/a |

### (h) Features of doubtful value to a trader

1. **verified** The Mandir, the Kundali, the expense ledger and the loan book are not trading features. The Kundali holds a birth chart, the Mandir plays devotional audio and the loan book tracks personal debts. They are about 5,300 server lines and about 14,400 front-end lines (section 3.9) that a trader or an investor evaluating the trading platform does not use. They are maintained in the same repository, app and record store.
2. **verified** The expense ledger has 21 categories in a "Stock Market" group (`expenses.js:41-61`) for the owner's own desk costs (a broker API, AI subscriptions, a server, an office). It is bookkeeping, not a trading analysis; it is not connected to the trading journal's charges (`expenses.js:16-17`).
3. **verified** Market Academy is a full course with no connection to the platform's live data or signals; its writing consumes free-tier AI capacity and its text is AI-written and machine-checked for shape only (`checks.js:7-8`). Its value is education for the owner and any signed-in person, not a trading edge.
4. **suspected** Academy content depends on free models; quality varies by model and no human review step exists in code. A "disputed" flag on a test question is the only content-level signal (`writer.js:106`).
5. **verified** The print calendar (`calendar-print.js`) is the one item in scope with market value: holidays, expiries and special sessions on a printable year, no AI and no network.
