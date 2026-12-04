# Reader brief — Phase 1, complete codebase understanding

You are one of 20 parallel readers. Together you read every file of this repository so that the
programme lead can write an architecture map of DrishtiAI and explain how each feature works today.
Your prompt names your scope and your output file. This brief is the rest of your instructions.

## What this codebase is (verified)

- **DrishtiAI** is a private, login-protected stock-analysis and trading-advisory application for the
  Indian NSE market. It lives under the path `/vdesk`. Older comments that say `/me` or `/avp` mean `/vdesk`.
- Repository root: `d:\TCS_AI_Hackathon\tcs-ai-hackathon-2025` (Windows; use absolute paths with the tools).
- **Front end**: Create React App (react-scripts 5), React 19, react-router 7, in `src/`. `src/App.js` shows either
  the owner's public personal site (`/`) or the private area. The private area is `src/admin/`, routed in
  `src/admin/AdminApp.jsx`; the trading workspaces are under `src/admin/stock/`.
- **Server**: Node 20+, Express 4, in `server/`. Entry `server/index.js` calls `createApp` in `server/app.js`.
  Records live in MongoDB when `MONGO_URI` is set, otherwise in JSON files under `server/data/`
  (`server/docs.js`). Market data comes from Zerodha Kite (`server/market/`) and from NSE public files.
  AI calls go through `server/ai/`. Live updates reach the browser over Server-Sent Events
  (`server/live.js`, `src/admin/live.js`).
- **Tests**: server tests run with `node --test` from `server/test/`; front-end tests are `*.test.js` files
  beside the components (jest through react-scripts).
- `README.md` (260 KB) describes the features in prose. Treat it as claims to check. The code is the truth.

## Hard rules

1. **Read-only.** Create exactly one file: your output file. Do not edit, move, rename or delete anything else.
2. Do not run tests, builds, `npm`, the server, or any git command that changes state. A development server may
   be running on this machine: never stop, restart or signal any process. Make no network requests.
3. **Read every file in your scope in full**, top to bottom. Use Read with `offset` and `limit` for long files.
   File names and grep excerpts are not enough for files in your scope.
4. You may use Grep and Glob outside your scope to find who imports or calls your files. Do not deep-read other
   areas; another reader covers them.
5. Every statement about behaviour cites `path:line`. Give exact numbers: lookbacks, thresholds, weights,
   intervals, timeouts, limits. Mark anything you inferred instead of read as "(inferred)".
6. Write your output file in steps, after every few files, so nothing is lost if your context is compacted.
7. Plain English, full sentences. Explain a term the first time you use it.

## Your output file

Path: `docs/architecture/<the name given in your prompt>`. Use these sections, in this order. If a section does
not apply to your scope, write one line saying why.

1. **Purpose** — what this area is for, in three to six sentences.
2. **File inventory** — a table: file · lines · role · key exports · who imports or calls it. Use Grep for the
   last column. Where a search finds no importer, write "no importer found" and give the search you ran.
3. **How each feature works today** — for each feature or module: where the data comes from, the exact
   processing, where the result goes (API response, collection, live topic, screen), when it runs (schedule,
   interval, trigger), and what happens on failure, missing data, or a closed market.
4. **Interfaces**
   - Server scope: every HTTP route (method, path, guard or role, handler `path:line`, response shape); every
     scheduler and timer (what, how often); every collection or file read or written; every live (SSE) topic
     published; every environment variable read.
   - Front-end scope: every route, page and tab; the component tree; state (contexts, hooks, `localStorage` and
     `sessionStorage` keys); every API call (endpoint, what triggers it, polling interval or live topic).
5. **Calculations, indicators, signals, scores and predictions** — the exact formula, inputs, lookback,
   thresholds and weights; how it is scored, calibrated or backtested today. Then: determinism (`Date.now`,
   `Math.random`, ordering, floating point, IST versus UTC handling), and any look-ahead bias, survivorship
   bias or NSE session mishandling you can see (pre-open 9:00–9:08, open 9:15, close 15:30, the closing
   session, expiry days, holidays, circuit limits).
6. **External dependencies** — npm packages actually imported, third-party endpoints called, env vars.
7. **Observations for later phases** — do not act on any of these. Tag each one "verified" or "suspected" and
   cite `path:line`.
   - (a) dead or unused code, exports, files, images, fonts or styles, with the search that shows it
   - (b) duplicated logic: give both locations
   - (c) redundant or overlapping API calls and polling
   - (d) correctness bugs and risks
   - (e) performance risks: large payloads, repeated queries, unbounded memory, heavy renders, large bundles
   - (f) security concerns
   - (g) every AI control, AI button and model picker in your scope, and every settings or configuration screen
   - (h) features of doubtful value to a trader, and why

## Your final reply to the lead

At most 350 words: your output path; the eight most important facts about how this area works; the five
biggest defects or risks with `path:line`; and anything you could not read or did not understand. Do not paste
the document.

## Additions for the second run (3 Dec 2026)

8. **Privacy.** Never open anything under `server/data/` (the owner's private records) or any `.env` file. Never
   copy a key, token, password, e-mail address, phone number, account number or birth detail into your document.
   If code contains one, write "a hard-coded <kind of value> at `path:line`" without the value.
9. **Shell use** is limited to read-only commands that print to the screen (`wc`, `ls`, `git ls-files`,
   `git log`, `grep`). Run no script that writes a file.
10. **Continuing a draft.** If your output file already exists, an earlier reader on the same scope was stopped
    part-way. Read the draft first and keep what is correct in it. You still read every file in scope in full:
    you need that to finish the missing sections and to check the draft. Correct anything the code contradicts.
    Replace every placeholder (HTML comments such as `<!-- S1 -->`, "work in progress" and "draft" notes,
    working notes) with finished text, and leave the document with sections 1 to 7 in the order above.
11. **Finish.** A complete document with every section filled matters more than extra length in one section.
    Aim for 4,000 to 8,000 words in all. Save your file after every few source files.
