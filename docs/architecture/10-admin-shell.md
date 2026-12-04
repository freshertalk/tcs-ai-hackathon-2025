# 10 — Private-area shell (`src/index.js`, `src/App.js`, `src/admin/*` top level)

Scope: `src/index.js` (15 lines), `src/App.js` (152), and every file directly in `src/admin/` (about 8,000 lines of script and tests, about 9,000 of CSS). Sub-folders of `src/admin/` (stock, ux, help, home, dialog, temple, tradeai, social, kundali, expenses, loans, academy) belong to other readers. Line numbers below are the files' own line numbers. Statements marked "(inferred)" were not read directly. Part of the test files and some long presentational components (Dashboard cards, DatePicker, the CSS) were read for structure and every API call, not word by word.

## 1. Purpose

This area is the entry door and frame of DrishtiAI. `src/index.js` mounts React and the router. `src/App.js` decides whether a visitor sees the owner's public personal site or the private area, and loads the private area as a separate lazy bundle so public visitors never download it. `src/admin/AdminApp.jsx` is the private area's root: it asks the server who is signed in, shows the sign-in door, first-run setup or password-reset page when needed, supplies the contexts (auth, preferences, dialogs, the Mandir audio) and the route table, and loads the global style sheets. The remaining files are the shared plumbing every private page uses (the `api` fetch wrapper, the live channel, visibility-aware polling, preferences, "hide amounts") and the home screen `/vdesk` (`Dashboard.jsx`) with its settings and configuration screens (AI model, e-mail sign-in, Google sign-in, admin users, Zerodha accounts, notifications, WhatsApp, data vault, automation, health).

## 2. File inventory

Importer column comes from Grep over `src/` (imports by the files named). "Tests" are `*.test.js` beside the component.

| File | Lines | Role | Key exports | Imported by |
|---|---|---|---|---|
| `src/index.js` | 15 | React 19 root, `StrictMode`, `BrowserRouter`, `index.css` | none | `react-scripts` entry |
| `src/App.js` | 152 | public site vs private area; `/api/*` notice page | `App` | `index.js` |
| `admin/paths.js` | 6 | `ADMIN_BASE="/vdesk"`, `adminPath`, `isAdminPath` | those three | `App.js`, most admin files |
| `admin/AdminApp.jsx` | 281 | private root, gate, routes, global CSS | `AdminApp` (default) | `App.js` (lazy) |
| `admin/auth.js` | 5 | `AuthContext`, `useAuth` | both | AdminApp, Login, Shell, Dashboard, others |
| `admin/api.js` | 152 | fetch wrapper, queue, retries, cache | `api`, `peek`, `apiTuning`, `SIGNED_OUT_EVENT` | 30+ files in `admin/` and sub-folders |
| `admin/live.js` | 275 | SSE client, leader election, topics | `onTopics`, `announce`, `resync`, `isLive`, `useLive`, `useTopics`, `__reset` | `api.js`, `visible.js`, `prefs.js`, cards, `LiveBadge` |
| `admin/visible.js` | 70 | `everyVisible` | `everyVisible` | 95 files (grep `everyVisible`) |
| `admin/prefs.js` | 301 | preferences context | `PrefsProvider`, `usePrefs`, `DEFAULT_PREFS`, `fillPrefs`, `mergePrefs`, `arrangeViews`, `applyLook`, `applyDesk` | AdminApp, CustomizeCard, StockReport, privacy |
| `admin/privacy.jsx` | 235 | "hide amounts" masker and toggle | `PrivacyMasker`, `PrivacyToggle`, `isAmount`, `hideAmounts`, `privacyOn`, `MONEY_ZONES`, `markAmounts`, `onChanges`, `usePrivacy` | AdminApp, AccountMenu, help/TipLayer (inferred from comment, privacy.jsx:15) |
| `admin/Shell.jsx` | 147 | page frame: header, crumbs, footer, tips hint | `Shell` | Gate, Dashboard, settings pages, Account |
| `admin/Login.jsx` | 505 | sign-in door (Google, password, e-mail code/link) | `Login`, `PasswordInput` | AdminApp, Account |
| `admin/Captcha.jsx` | 148 | picture check plus SHA-256 proof of work | `useGate`, `Captcha`, `zeroBits`, `solvePow` | Login, ResetPassword |
| `admin/Setup.jsx` | 98 | first-run owner setup | `Setup` | AdminApp Gate |
| `admin/ResetPassword.jsx` | 154 | page behind an emailed link | `ResetPassword`, `Rules` | AdminApp, Account |
| `admin/Account.jsx` | 246 | "My profile": password, devices, activity | `Account` | AdminApp |
| `admin/AccountMenu.jsx` | 169 | photo-only header menu | `AccountMenu`, `Avatar`, `roleLabel` | Shell, Account |
| `admin/Dashboard.jsx` | 788 | `/vdesk` home | `Dashboard` | AdminApp |
| `admin/NextSession.jsx` | 269 | next-trading-day strip | `NextSession`, `sessionCard`, `useNextSession` | Dashboard |
| `admin/FreshBuild.jsx` | 54 | reload when a new build is deployed | `FreshBuild` | AdminApp |
| `admin/AiSettings.jsx` | 536 | AI model page | `AiSettings` | AdminApp |
| `admin/AiSpend.jsx` | 142 | AI credit protection card | `AiSpend` | AiSettings |
| `admin/AiAsks.jsx` | 104 | "Allow once / Not now" AI popup | `AiAsks` | AdminApp (superadmin only) |
| `admin/aiStatus.js` | 95 | shared AI-settings copy | `loadAiStatus`, `publishAiStatus`, `useAiStatus`, `modelName`, `keyWords` | AiSettings, many AI buttons elsewhere |
| `admin/EmailSettings.jsx` | 263 | SMTP and sign-in methods | `EmailSettings` | AdminApp |
| `admin/GoogleSettings.jsx` | 104 | Google OAuth secret | `GoogleSettings` | AdminApp |
| `admin/AnalyticsSettings.jsx` | 115 | analytics id for the public site | `AnalyticsSettings` | AdminApp |
| `admin/AdminUsers.jsx` | 350 | allow-list, requests, lock/unlock | `AdminUsers` | AdminApp |
| `admin/ZerodhaAccounts.jsx` | 293 | Zerodha per-person accounts | `ZerodhaAccounts` | Dashboard |
| `admin/CustomizeCard.jsx` | 225 | look, workspaces, start, home sections | `CustomizeCard` | Dashboard |
| `admin/SystemRow.jsx` | 163 | tiles that open the cards below | `SystemRow` | Dashboard |
| `admin/DataCard.jsx` | 324 | recorder, vault, backups | `DataCard` | SystemRow |
| `admin/NotifyCard.jsx` | 108 | alert notification settings | `NotifyCard` | SystemRow |
| `admin/WhatsAppCard.jsx` | 185 | WhatsApp settings | `WhatsAppCard` | SystemRow |
| `admin/AutomationCard.jsx` | 117 | roster of automatic duties | `AutomationCard` | SystemRow |
| `admin/HealthCard.jsx` | 89 | health report | `HealthCard` | SystemRow |
| `admin/LearningCard.jsx` | 133 | static links to learning pages | `LearningCard` | Dashboard |
| `admin/PersonalAccess.jsx` | 30 | empty placeholder for `/vdesk/personal-access` | `PersonalAccess` | AdminApp |
| `admin/DatePicker.jsx` | 461 | shared date field | `DatePicker` and helpers | journal, expenses, loans (inferred) |
| `admin/LiveBadge.jsx`, `BrandMark.jsx`, `DrishtiLogo.jsx`, `brand.js`, `SoftToast.jsx`, `icons.jsx`, `ui.jsx`, `workspaces.js` | 23, 23, 14, 14, 64, 67, 68, 31 | header badge, logo, brand names, toast wrapper, icons, `Alert/Loading/GearButton`, workspace list (`WORKSPACE_LIST`, `mayOpen`, `workspacesFor`, workspaces.js:7-31) | as named | Shell, Dashboard, StockReport |
| 21 `*.test.js` files (`api`, `live`, `prefs`, `prefs-live`, `privacy`, `Login`, `Captcha`, … ) | about 2,800 | jest tests for the files above | none | jest |
| 24 `.css` files | about 9,000 (largest: `home.css` 1,927, `admin.css` 1,578, `home-kite.css` 621, `hub.css` 620, `datepicker.css` 506, `signin.css` 475, `ai.css` 469, `gate-kite.css` 457) | see section 3.12 | none | imported as listed in 3.12 |

## 3. How each feature works today

### 3.1 Bundles: public site versus `/vdesk`

- `src/index.js:8-15` renders `<React.StrictMode><BrowserRouter><App/></BrowserRouter>` into `#root`; the only global style it loads is `./index.css`.
- `App.js:33` defines `AdminApp = lazy(() => import("./admin/AdminApp"))`. This is the single code-split point for the private area: Create React App turns the dynamic import into its own chunk (and the chunk's CSS), so a visitor to `/` never downloads it. The only admin code in the public bundle is `isAdminPath` from `admin/paths.js` (`App.js:26`), six lines.
- Inside that chunk nothing is lazy. `AdminApp.jsx:29-52` imports Login, Setup, Dashboard, every settings page, StockReport (the whole trading terminal), ChartPage, TradeAI, Social, Kundali, Expenses, Loans and Academy statically. So the first visit to any `/vdesk` URL loads all private pages and their style sheets at once (see 7e).
- `App.js:152-167` (function `App`): a path starting with `/api/` shows `ServerAddress` (App.js:132-150), an explanatory page for the case where the web server handed out the site's files for an API address; a path equal to `/vdesk` or under `/vdesk/` renders `<Suspense fallback={null}><AdminApp/></Suspense>` (a blank screen while the chunk loads); everything else is `PublicSite`.
- `PublicSite` (App.js:73-125) is only for the public side: preloader (Hindi name), custom cursor, smooth scroll (`useSmoothScroll`), a `grain` overlay, `loadAnalytics()` once (App.js:79-81), a Framer Motion fade per path, `ScrollTop` (App.js:45-70, which forces scroll to top on each path change with two animation frames and a 120 ms timer) and two routes: `/` is `Home`, `*` redirects to `/` (App.js:117-119). `/technical` and `/writings` are retired.
- The server uses the same string as `paths.js` (`server/config.js:7`, `isAdminPath` at line 13) with whole-segment matching.

### 3.2 Router and every route

All routes are in `AdminApp.jsx:249-272` under `ADMIN_BASE = "/vdesk"`. The router itself (`BrowserRouter`) is in `index.js`. Each protected route is wrapped in `<Gate>` (3.3).

| Path | Element | Guard in the UI | Notes |
|---|---|---|---|
| `/vdesk` | `Dashboard` | signed in | the home |
| `/vdesk/google` | `GoogleSettings` | signed in (any admin) | server write needs superadmin (7d) |
| `/vdesk/analytics` | `AnalyticsSettings` | signed in (any admin) | same; not linked from the Dashboard grid |
| `/vdesk/admins` | `AdminUsers` | `superOnly` | |
| `/vdesk/reset` | `ResetPassword` | none (public) | page behind the emailed link |
| `/vdesk/account` | `Account` | signed in | "My profile" |
| `/vdesk/email` | `EmailSettings` | `superOnly` | |
| `/vdesk/ai` | `AiSettings` | signed in (no `superOnly`) | server decides per call |
| `/vdesk/stock-report` | `StockReport` | signed in | the terminal; `?view=` picks the workspace |
| `/vdesk/chart/:symbol` | `ChartPage` | signed in | |
| `/vdesk/tradeai` | `TradeAI` | signed in | |
| `/vdesk/social` | `Social` | signed in | |
| `/vdesk/personal-access` | `PersonalAccess` | signed in | empty placeholder (PersonalAccess.jsx:7-9) |
| `/vdesk/kundali` | `Kundali` | `superOnly` | |
| `/vdesk/expenses` | `Expenses` | `superOnly` | |
| `/vdesk/loans` | `LoansPage` | `superOnly` | |
| `/vdesk/academy` | `Academy` | signed in | |
| `*` | redirect to `/vdesk` | none | `AdminApp.jsx:272` |

Outside the `Routes` but always mounted once signed in (AdminApp.jsx:240-247): `AiAsks` for `role === "superadmin"` only, then `SnackHost`, `PrivacyMasker`, `ButtonIcons`, `BackToTop`, `FreshBuild`. `TipLayer` (hover help) is mounted regardless of sign-in (AdminApp.jsx:278). Providers, outermost first: `AuthContext.Provider`, `PrefsProvider enabled={Boolean(user)}`, `DialogProvider`, `TempleProvider` (devotional audio).

Side effects of the root: `useQuietHead` (AdminApp.jsx:111-129) sets `document.title` to the brand name, sets `<meta name=robots content="noindex, nofollow, noarchive">`, restores title on leave (it restores robots only if there was a previous value, so a tag it created stays). `usePrivateFavicon` (AdminApp.jsx:84-107) removes the public site's icon links and adds the DrishtiAI SVG and three PNG icons (`?v=3`), putting the public ones back on leave. The root `<div data-theme="tech" className="adm">` is the element that preferences write `data-accent`, `data-density`, `data-motion`, `data-privacy` onto.

### 3.3 The sign-in gate

- Auth status: `AdminApp.reload` calls `GET /api/auth/status` (AdminApp.jsx:204-211) once on mount. The result is spread into state: `{loading:false, ...d}`, where the server sends `configured`, `needsSetup`, `user`, `methods {google,password,code}`, `emailReady` (shape documented in `auth.js:1`). On failure state becomes `{error:true, errorCode}`; `errorCode` is `"not_api"` when `api.js` saw an HTML page.
- `Gate` (AdminApp.jsx:132-197), in this order: loading shows "Checking your session…"; `auth.error` shows "Can't reach the server" with different advice for production (`process.env.NODE_ENV === "production"`: stock-deploy `--doctor`, `--nginx-apply`) and for development (`npm run dev`), plus "Try again" calling `reload`; `needsSetup` shows `Setup`; no `user` shows `Login`; `superOnly` and `user.role !== "superadmin"` shows a "Superadmin only" card inside `Shell`; otherwise the children render. The gate text still names `/me` (AdminApp.jsx:151) (stale).
- Session end while the page is open: `api.js:126-128` dispatches `SIGNED_OUT_EVENT` on any 401 whose path does not start `/api/auth/`. AdminApp listens (AdminApp.jsx:217-227): at most once per 10 s it calls `reload()` (which, now without a user, shows `Login`) and raises a warn snack for 30 s: "Your session has ended. Please sign in again."
- `Login.jsx` offers: Google (`<a href="/api/auth/google/start">`, Login.jsx:319), a password form and an e-mail "code" form (gated by `auth.methods`, Login.jsx:83,122,300-425), sign-up, and a link back to `/`. Its calls all go through a helper that adds the "gate pass" token when present (Login.jsx:128). `Captcha.jsx` supplies the pass: `GET /api/auth/captcha` returns a picture plus a proof-of-work puzzle (Captcha.jsx:68); the browser finds a number `n` such that SHA-256 of `salt:n` has at least `bits` leading zero bits, hashing 256 candidates in parallel per round up to 1e12 (Captcha.jsx:29-40); `POST /api/auth/gate {token, answer, nonce}` returns the pass (Captcha.jsx:94), which the comment says opens every e-mail step for 15 minutes (Captcha.jsx:3-4). The server half is `server/captcha.js` (other reader).
- `Setup.jsx` posts `POST /api/setup` (Setup.jsx:18). `ResetPassword.jsx` calls `POST /api/auth/email/token {token}` (line 53) then `POST /api/auth/email/password {token, password, name?}` (line 75).
- `Account.jsx` calls `GET /api/auth/account` (50), `POST /api/auth/password/change` (72), `POST /api/auth/email/link` (83), `POST /api/auth/sessions/revoke` (96), `POST /api/auth/logout` (104). `AccountMenu.jsx:117` also posts logout; `Shell.jsx:64-71` has a logout used only by the dead `legacyUser` branch.
- The UI gate only decides what to show; the server re-checks everything (AdminApp.jsx header comment, lines 6-11).

### 3.4 `api.js`: fetch wrapper, queue, retries, cache, `peek`

- Every call is `api(path, {method="GET", body})` (api.js:96). Headers: `Accept: application/json`, `X-Requested-With: vpt` (the server's CSRF check, api.js:69), `Content-Type: application/json` when there is a body; `credentials: "same-origin"`.
- Queue (api.js:28-47): `apiTuning = {maxActive 8, slowMs 4000, retries 2, waitMs 1200, readTimeoutMs 45000, writeTimeoutMs 300000}`. One tab keeps at most 8 requests in flight; the rest wait in a FIFO array. A request that is still running after 4 s gives its slot back (the `slow` timer calls `free`), so a long AI call never blocks the page. `free` is idempotent.
- Timeouts (api.js:57-86): an `AbortController` aborts a GET after 45 s and any other method after 5 minutes; the error has `status 504`, `code "timeout"`, with different wording for reads ("read again by itself") and changes ("may still finish").
- Retries (api.js:96-106): only GETs, and only on 429 or 503, at most 2 retries. The wait is the server's `Retry-After` (seconds, capped at 30) or `1200 × (attempt+1)` ms, plus a random 0 to 1200 ms (api.js:90-94). While a wait runs, `coolUntil` (api.js:34,104) makes this tab's other GETs sleep until it ends. Writes are never retried.
- Reading the answer (api.js:108-142): JSON parsed, empty or non-JSON tolerated. A 2xx with no JSON and `text/html` content type becomes error `status 502 code "not_api"`. A 401 outside `/api/auth/` fires the signed-out event. A non-2xx throws an `Error` whose message is `data.message`, else a stock sentence (429 busy, 404/502/504 "server is not reachable", else "Request failed (n)"); it carries `status`, `code` (`data.error` or `"rate_limited"`), and the whole body as `err.data`.
- Cache and `peek` (api.js:4-18,143-147): only successful GETs under `/api/admin/market/` and not containing `/search` are remembered, in a `Map` capped at 120 entries (oldest deleted first). `peek(path, maxAgeMs=5 min)` returns the stored data if younger than the limit, else `null`. The cache is never used by `api` itself: callers use `peek` to draw something at once, then fetch. Account and order data are not kept (comment lines 7-8).
- After any non-GET success, if the live connection is not up, `resync("local")` makes every live subscriber re-read (api.js:150).

### 3.5 Live channel: `live.js`

- One connection per browser (live.js:1-12). Tabs elect a leader with the Web Locks API (lock `vpt-live-leader`, taken in `navigator.locks.request`, live.js:167-172, never released until the tab closes); the leader opens an `EventSource` to `/api/admin/live` (live.js:16,77) and relays events to the other tabs over a `BroadcastChannel` named `vpt-live` (live.js:17,148). Without locks or BroadcastChannel each tab connects for itself (live.js:173-175).
- Events: `hello {boot, seq}` (live.js:78-92; stores `boot`, the first `seq`, resets backoff to 1 s and fails to 0, status "live"; if the boot id changed since the last hello, a "restarted" resync is relayed); `change {topic, via}` (93-102; saves `lastEventId` as `lastSeq`); `resync {reason}` (103-111). The URL on reconnect carries `last=<seq>` and `boot=<id>` so the server can replay what was missed (live.js:74-76). The payload is only a topic name, never data: a page re-reads through its normal API (live.js:7-8).
- Reconnect (live.js:113-120): on error the source is closed; status becomes "reconnecting" and, from the third consecutive failure, "offline"; retry after `backoff`, which starts at 1000 ms and doubles up to 15,000 ms.
- Other triggers (live.js:176-193): window `online` resets backoff, reconnects (leader) and resyncs every subscriber; `offline` sets status offline; when a tab becomes visible, a leader that is not live reconnects at once, and if no event arrived for more than 120 s (`state.last`) everything resyncs. Note `state.last` is updated by `dispatch` only, so a quiet but healthy connection with no changes for 2 minutes also causes a resync on the next tab show (inferred from live.js:38, 192).
- API for components: `onTopics(topics, fn)` (empty list means all topics; `"*"` is delivered to everyone), `announce(topic)` (local plus other tabs, live.js:64-67), `resync(reason)`, `isLive()`, `useLive()` (a `useSyncExternalStore` returning `{status, at, leader, last}`), and `useTopics(topics, fn, {gap=1000})` (live.js:217-258): runs `fn` at most once per `gap` ms, collapses bursts into one trailing run, and a hidden tab marks itself dirty and runs when shown again.
- Topics are free strings. This area subscribes to: `prefs` (prefs.js:269), `ai`, `ai-ask` (AiAsks, AiSpend), `system` (AdminUsers, SystemRow, HealthCard, DataCard), `accounts`, `trading` (ZerodhaAccounts), `data`, `market` (DataCard, AutomationCard), `automation`, `horizon`, `open`, `health` (AutomationCard, SystemRow, HealthCard), `holidays` (NextSession). The server's path-to-topic table is in `server/live.js` (another reader).

### 3.6 `visible.js`: `everyVisible`

`everyVisible(fn, ms, {catchUp=true, topics=null})` returns a stop function. It sets an interval that calls `fn` every `ms` only while the tab is visible (visible.js:29-31). When the tab is shown, the window gets focus, or the network returns (`visibilitychange`, `focus`, `online`, visible.js:55-59), it calls `fn` at once if an event came while hidden (`dirty`), or if `catchUp` and at least `min(ms, 5000)` ms passed since the last run (visible.js:33-37). With `topics`, a live event for those topics calls `fn` at once but no more than once per 800 ms (`GAP`, visible.js:13); a burst becomes one trailing call; a hidden tab marks dirty. The interval stays as the safety net. It does not run `fn` immediately on setup: callers call it themselves first. Used in 95 files (grep `everyVisible` over `src/`).

### 3.7 Preferences: `prefs.js`

- Defaults (prefs.js:20-31): `theme "dark"`, `accent "blue"`, `text "normal"`, `density "compact"`, `motion true`, `privacy false`, `nav {order:[], hidden:[]}`, `start "analyzer"`, `desk {board true, dock "auto", chart "pro"}`, `home` flags for `status, today, workspaces, market, account, briefing, picks, analytics` (all true). The server is the judge of validity (`server/prefs.js`); the client only fills gaps (`fillPrefs`, `mergePrefs`).
- Storage: `localStorage["vpt.prefs"]` caches the last known set so the page draws right before the server answers (prefs.js:32,120-126). Text size maps to root font size: small 93.75 %, large 106.25 %, larger 112.5 %, normal empty (prefs.js:33). Desk start values are written to the keys the Desk reads: `vpt.desk.board`, `vpt.terminal.dock`, `vpt.desk.chart` (prefs.js:35), forced when the person changes them, otherwise only where the device has no choice yet (prefs.js:102-107). Theme is also mirrored through `setDeskTheme` / `useDeskTheme` (`stock/analyzer/theme`, key `vpt.desk.theme` read at prefs.js:111).
- Endpoints: `GET /api/admin/prefs` once signed in (prefs.js:198), `PUT /api/admin/prefs` with the patch (162), `DELETE /api/admin/prefs` to reset (183). Server guards: admin; PUT limited to 240 per 10 minutes, DELETE to 60 (`server/app.js:1129-1131`). If `stored === false` (never saved), the device's own theme and Desk choices become the start and are PUT back (prefs.js:202-207).
- Save behaviour (prefs.js:151-178): the change is shown at once (`take`, `applyLook`), saved to the server; only the latest press's answer replaces state (`saveSeq`), so quick presses do not flip back; a live "prefs" announcement that arrives while a save is in flight is re-read afterwards (`rereadLater`).
- Live everywhere (prefs.js:225-269): the browser `storage` event adopts a change from another tab; the `prefs` live topic (gap 1 s) triggers a re-read from another device; a re-read that equals the current state is ignored.
- `ThemeSync` (prefs.js:295-301) saves the header's dark/light switch as the `theme` preference; it mounts only once signed in and ready.
- `arrangeViews` (prefs.js:75-85) orders workspaces by the person's `nav.order`, drops `nav.hidden` (the Desk, `analyzer`, can never be hidden), and puts `watchlist` just before `analyzer` for orders saved before it existed. It can only reorder and remove; role limits come from `workspaces.js:mayOpen` (superOnly entries need superadmin, or a trader for `traderOk`).
- `CustomizeCard` (Dashboard fold `customize`) edits accent, density, text size, motion, theme, workspace order and visibility, Desk start and home sections, calling only `save`/`reset`.

### 3.8 Hide amounts: `privacy.jsx`

The switch is `prefs.privacy`. While `PrivacyMasker` is mounted (always, once signed in) a `MutationObserver` on `.adm` (childList, characterData, and the `data-view` attribute only, privacy.jsx:193-194) marks amounts with `data-pv` attributes, whether the switch is on or off; `privacy.css` draws marked text as `*****` when `.adm[data-privacy="on"]`. Marking is restricted to `MONEY_ZONES` (privacy.jsx:20-43: Positions, Journal, Analysis, Paper and Loans pages, the dock, top P&L, goal pills, home "today" and "pulse", `.fs-acct`, `.fs-pos`, `.td`, `.ex`, `.rv-money`, `.cg`, `.rd`, `.xi`). Three rules: a short text is an amount if it has a rupee sign, a signed figure, or a figure with k/L/Cr suffix, at most 32 characters, not a percentage or a clock time (`isAmount`, 51-56); every figure in a table column whose heading matches `MONEY_WORDS` (profit, charges, margin, value, total, cash, …, privacy.jsx:45); and a `<dd>` under a `<dt>` that matches. `hideAmounts(text)` replaces rupee figures in plain strings (used for hover help). Cost: one full scan of the zones on mount and a scan per added DOM node (7e). New zones must be added by hand; anything outside them is not hidden (7d).

### 3.9 Shell, account menu and header

`Shell` (Shell.jsx:55-146) is the frame: optional `notice` strip, header with `BrandMark` link back to `/vdesk`, breadcrumb, optional `ShubhLabh` mantra, and for a signed-in user `LiveBadge`, `TempleButton`, a dark/light button, and `AccountMenu`; a one-time "Help is built in" bar (`localStorage["vpt.tips.hint"]`), the page, and a footer with a "Hover help: on/off" button (`setTipsEnabled`). The `legacyUser` branch (name link and Sign out button) has no caller passing it (Shell.jsx:55,97-125). `AccountMenu` shows the photo; hover or tap opens name, e-mail, role, My profile, the hide-amounts item (`PrivacyToggle variant="item"`) and Sign out.

### 3.10 Dashboard (`/vdesk`)

`Dashboard.jsx` (788 lines) is a column of foldable sections (`home/Fold`, each with an id used to remember its fold state): next-session strip (`NextSession`), trading days and "Exit timing" day-by-day tables, market and desk pulse, today at a glance, workspaces, tools (TradeAI, Paper, Social Media), Learning (`LearningCard`), Zerodha accounts (`ZerodhaAccounts`), Customize (`CustomizeCard`), Settings and system (a grid of links plus `SystemRow`), and Personal (superadmin: Kundali, Expenses, Loans). Data sources and timers: Pulse every 30 s calls `market/status`, `market/edge`, `market/horizon`, `ai/spend`, `trading/status`, `trading/positions` (Dashboard.jsx:171-189); TodayCard every 60 s calls `robot`, `trading/journal/periods`, `robot/predictor`, `autopilot` (252-258); PaperFeat `GET /api/admin/paper` once (368); SocialFeat `GET /api/admin/social/digest?hours=24` every 60 s (431-435); `GET /api/admin/settings` once for the status badges (544). Sections can be hidden through the `home` preference flags. Failures: each card keeps its previous data and shows a muted state (inferred from the `.catch` patterns).

`NextSession.jsx` reads `GET /api/admin/market/next-session` once, again on live topic `holidays`, and at midnight IST by timer (NextSession.jsx:30,46,57-58). `FreshBuild.jsx` polls `GET /api/admin/build` every 180 s and reloads the page to a new build (FreshBuild.jsx:11,23,43).

### 3.11 Settings and configuration screens

Each is listed with what it configures and its API. All writes go through `api`; the server enforces the role.

| Screen (route) | Configures | API |
|---|---|---|
| AI model (`/vdesk/ai`, `AiSettings.jsx`) | default AI company and model; key per company (save then test); free NVIDIA models plus paid fallback ("Free models first" setup); web search note (read-only); Live co-pilot limits; embeds credit protection | `GET /api/admin/ai/status` (via `aiStatus.js:49`, guard `requireAdmin`, `server/ai/routes.js:32`), `PUT /api/admin/ai/settings` (AiSettings.jsx:74, e.g. `{provider}`, `{provider, apiKey, model}`, `{fallbackProvider}`, `{live:{model, minGapSec, dailyCap, refreshMin}}`), `POST /api/admin/ai/test`, `POST /api/admin/ai/models`, `POST /api/admin/ai/setup-free` |
| Live co-pilot form | model ("same as default" or a listed one), gap 30–900 s, per-day cap 1–500, quiet 0–60 min (input limits AiSettings.jsx:461-475) | `PUT /api/admin/ai/settings` |
| AI credit protection (`AiSpend.jsx`) | "Click only" versus "Runs by itself" for AI credit, per-day limits; owner (superadmin) only; also a second switch for the evidence desk's AI read | `GET/PUT /api/admin/ai/spend` (AiSpend.jsx:21,32), `PUT /api/admin/market/evidence/ai` (43); refresh 30 s, topic `ai` |
| AI asks popup (`AiAsks.jsx`) | not a setting; the superadmin allows or dismisses an automatic feature's AI wish | `GET /api/admin/ai/asks`, `POST /api/admin/ai/asks/:key/allow|dismiss`; refresh 60 s, topics `ai-ask`, `ai` |
| E-mail and sign-in (`/vdesk/email`, super) | SMTP server (set, test, verify, clear), which sign-in methods are open, last 40 sign-in events | `GET/PUT /api/admin/settings/email`, `POST .../email/test`, `POST .../email/verify`, `GET /api/admin/auth/audit?limit=40` |
| Google sign-in (`/vdesk/google`) | Google OAuth client credentials | `GET /api/admin/settings`, `PUT /api/admin/settings/google` (server: `requireSuper`, `server/app.js:877`) |
| Analytics (`/vdesk/analytics`) | the analytics id the public site loads (`loadAnalytics`) | `PUT /api/admin/settings/analytics` (`requireSuper`, `server/app.js:891`) |
| Admin users (`/vdesk/admins`, super) | who may sign in; requests to join; lock, unlock, send link, force sign-out; remove | `GET/POST /api/admin/admins`, `PUT/DELETE /api/admin/admins/:email`, `POST .../unlock|link|signout`, `GET /api/admin/requests`, `POST .../approve|decline`; topic `system` |
| Zerodha accounts (Dashboard fold) | owner: which people may use their own Kite app; member: own Kite app credentials, connect, disconnect | `GET /api/admin/accounts`, `PUT .../accounts/people/:email`; member: `GET .../accounts/me`, `PUT/DELETE .../accounts/me/kite`, `POST .../accounts/me/disconnect`, link `/api/admin/accounts/kite/login`; 60 s, topics `accounts`, `system`/`trading` |
| Customize (Dashboard fold) | look, text, motion, workspace order and visibility, Desk start, home sections | `PUT/DELETE /api/admin/prefs` |
| Data and backups (`DataCard`) | market recorder status, learning run, vault settings, backups, downloads | owner: `GET /api/admin/vault`; others `GET /api/admin/recorder`; `POST /api/admin/recorder/learn`, `PUT /api/admin/vault/settings`, `POST /api/admin/vault/backup`, `DELETE /api/admin/vault/backups/:file`, download `/api/admin/vault/history/:stock`; 60 s, topics `data`, `market` |
| Notifications (`NotifyCard`, super tile) | alert delivery settings and a test | `GET/PUT /api/admin/notify`, `POST /api/admin/notify/test`, `GET /api/admin/market/alerts/watch` |
| WhatsApp (`WhatsAppCard`, super tile) | WhatsApp delivery, test, and an AI-written message preview | `GET/PUT /api/admin/whatsapp`, `POST .../whatsapp/test`, `POST .../whatsapp/preview` (uses AI) |
| Automation (`AutomationCard`) | read-only roster; owner button runs the catch-up | `GET /api/admin/automation` (30 s; topics `automation`, `market`, `horizon`, `open`, `health`), `POST /api/admin/automation/run` |
| Health (`HealthCard`) | read-only | `GET /api/admin/health` (60 s; topics `health`, `system`) |

`SystemRow.jsx` (163 lines) draws the tiles; it reads `health`, `temple`, `automation`, `recorder` and, for the superadmin, `whatsapp`, `notify`, `vault/status` (SystemRow.jsx:63-70) every 60 s on topics `health, system, automation, data` (74), duplicating the call that the opened card makes next.

### 3.12 Global style sheets and their order

Order of evaluation in the private chunk. ES imports run in source order, so the component imports at `AdminApp.jsx:29-52` run first and bring their own sheets before the explicit list: `Login` (`signin.css`, `gate-kite.css`), `Dashboard` (`home.css`, `home-kite.css`), `Shell` children (`brandmark.css` via `BrandMark`, `account-menu.css` via `AccountMenu`), `AiSettings` (`ai.css`), `AiAsks` (`ai-asks.css`), `prefs.js` (`prefs.css`), `privacy.jsx` (`privacy.css`), `NextSession` (`next-session.css`), `Account` (`signin.css`, `account-page.css`), `DatePicker` (`datepicker.css`), plus the sheets that stock/tradeai/etc. import. Then, explicitly (AdminApp.jsx:54-74), in this order: `admin.css`, `hub.css`, `buttons.css`, `signin.css` (already loaded, so no change in position), `smooth.css`, `polish.css`, `kite.css`, `fit.css`, `ux/ux.css`, `ux/look.css`, `ux/kite-standard.css`, `ux/soft-popups.css`, `ux/soft-buttons.css`, `ux/kite-pages.css`. Because the later sheets win at equal specificity, `kite-pages.css` has the last word, and the comments calling `buttons.css`, `smooth.css` and `kite.css` "loaded last" (AdminApp.jsx:57,61,63) are out of date. The public bundle loads `index.css` (`index.js:5`) and `styles/site.css` (`App.js:29`). Because both bundles live in one page when a visitor goes from `/` to `/vdesk` in the same session (client-side), whether the public sheets stay active in the private area depends on CRA's chunk CSS handling (not verified). No `@import` rule exists in the admin CSS (grep).

### 3.13 Other small modules

`aiStatus.js`: one shared copy of `GET /api/admin/ai/status` with a 15 s freshness window (47), one in-flight request, re-read when the tab is shown after 60 s (68), and a `BroadcastChannel "vpt-ai-status"` so other tabs re-read when the version changes (19-20,36-42). `LiveBadge` shows the `useLive` status. `SoftToast` wraps `ux/snack` (30 s). `DatePicker` computes "today" as now plus 5.5 hours, assuming the browser's UTC clock (DatePicker.jsx:25); a browser in IST would show a date 5.5 hours ahead (7d, suspected, not run).

## 4. Interfaces

### 4.1 Routes and pages

See 3.1 (public: `/`, redirects; `/api/*` notice) and 3.2 (the 18 private routes). Component tree: `index.js` → `BrowserRouter` → `App` → (`PublicSite` | `Suspense` → `AdminApp` → `AuthContext.Provider` → `PrefsProvider` → `DialogProvider` → `TempleProvider` → [`AiAsks`, `SnackHost`, `PrivacyMasker`, `ButtonIcons`, `BackToTop`, `FreshBuild`, `Routes` → `Gate` → page → `Shell`], `TipLayer`).

### 4.2 State and storage keys (in this scope)

- `localStorage`: `vpt.prefs` (the preference set), `vpt.desk.board`, `vpt.terminal.dock`, `vpt.desk.chart`, `vpt.desk.theme` (read and written by `prefs.js`), `vpt.tips.hint` (`Shell.jsx:15`). Other keys in the sub-folders belong to other readers. `sessionStorage`: none in the top-level files (grep).
- In-memory: `api.js` `seen` Map (max 120 entries), `active`, `queue`, `coolUntil`; `live.js` module state (`subs`, `state`, `backoff`, `fails`, `lastSeq`, `boot`); `aiStatus.js` `state`.
- Browser channels: `BroadcastChannel "vpt-live"`, `"vpt-ai-status"`; Web Lock `vpt-live-leader`.
- Contexts: `AuthContext` (`auth.js`), `PrefsContext` (`prefs.js:128`), plus Dialog and Temple (other readers).

### 4.3 API calls

Listed per feature in 3.3, 3.4 (wrapper), 3.7, 3.10 and 3.11 with endpoint, trigger and interval or topic. Summary of intervals: Pulse 30 s, TodayCard 60 s, Social digest 60 s, AiSpend 30 s, AiAsks 60 s, Automation 30 s, Health 60 s, Data 60 s, SystemRow 60 s, Zerodha accounts 60 s, FreshBuild 180 s; one-shot reads on mount for auth status, prefs, settings, paper, next-session.

## 5. Calculations, indicators, signals, scores and predictions

This area has no trading calculation; it only displays other areas' results. The arithmetic it does:

- Retry wait: `min(Retry-After, 30) × 1000` or `1200 × (attempt+1)` ms, plus random 0–1200 ms (api.js:90-94). Backoff for the live connection: 1000 × 2^n up to 15,000 ms (live.js:118-119).
- Proof of work: first `n` with at least `bits` leading zero bits in SHA-256(`salt:n`) (Captcha.jsx:29-40).
- Amount detection: regexes in privacy.jsx:45-48.
- Determinism and time: `Date.now()` and `Math.random()` are used for timers, retry jitter and cache age only. Time shown to users should come from the exchange clock (`useExchangeNow`, another reader); in this scope only `NextSession` (midnight IST timer, NextSession.jsx:57-58) and `DatePicker.jsx:25` do their own date arithmetic. `DatePicker` adds 5.5 h to `Date.now()` and then presumably formats in UTC (inferred), which is right only when the page's own clock is UTC-based and the device time zone is not applied twice. There is no NSE session logic in this scope.

## 6. External dependencies

- npm packages imported by this scope: `react`, `react-dom`, `react-router-dom`, `framer-motion` (public site only, `App.js:3`). No other third-party package is imported at the top level of `src/admin/` (grep of `^import .* from "[a-z@]` in the scope).
- Browser APIs: `fetch`, `AbortController`, `EventSource`, `BroadcastChannel`, Web Locks, `MutationObserver`, `localStorage`, Web Crypto (`crypto.subtle.digest`).
- Third-party endpoints called from this scope: none; the Google sign-in link is `/api/auth/google/start` on the app's own server.
- Environment: `process.env.NODE_ENV` only (AdminApp.jsx:135). No `REACT_APP_*` variable is read here.

## 7. Observations for later phases

**(a) Dead or unused code**
- verified: `Shell` `legacyUser` branch and its `logout` and `busy` state (Shell.jsx:55-71,97-125); search `legacyUser` shows no caller passing it.
- verified: `AiAsks` `note` state is never set to a non-empty string (AiAsks.jsx:19,38), so the `aiask--note` branch (51-59) cannot show.
- verified: `PersonalAccess` is an empty placeholder with a live route (PersonalAccess.jsx:7-9, AdminApp.jsx:261).
- verified: `AnalyticsSettings` (`/vdesk/analytics`) is not linked from the Dashboard settings grid (Dashboard.jsx:698-716); it is reachable only by typing the address.
- verified: `SoftToast.jsx` only delegates to `ux/snack`; `__reset` in `live.js:261` is test-only; `aiStatus._resetAiStatus` test-only.
- suspected: `peek` helper cache is used by few callers; `grep "peek(" src` would show.

**(b) Duplicated logic**
- verified: the "wait until visible, at most once per gap" logic exists twice, `visible.js:39-53` (800 ms) and `live.js:232-246` (1000 ms).
- verified: three separate "re-read on tab shown after a gap" mechanisms: `visible.js`, `live.js:185-193`, `aiStatus.js:67-70`.
- verified: Google and Analytics settings pages are near copies (GoogleSettings.jsx:15,28; AnalyticsSettings.jsx:14,27).
- verified: `SystemRow` and the card it opens read the same endpoints on their own timers (SystemRow.jsx:63-74 vs the cards).

**(c) Redundant or overlapping calls and polling**
- verified: `GET /api/admin/settings` is read by Dashboard once (Dashboard.jsx:544) and by Google and Analytics pages.
- verified: Dashboard Pulse (30 s) and `AiSpend` (30 s) both read `ai/spend`; `SystemRow`'s health, automation and recorder reads repeat `HealthCard`, `AutomationCard` and `DataCard` (60 s each).
- verified: every `everyVisible` or `useTopics` poller also re-runs on every live event of its topics, plus a `resync("local")` fires every subscriber after any successful write when the live link is down (api.js:150). With 95 `everyVisible` users that is a burst of reads; the queue (max 8) limits it.

**(d) Correctness bugs and risks**
- verified: UI shows `GoogleSettings` and `AnalyticsSettings` to any admin, but their saves need superadmin (`server/app.js:877,891`); a non-super admin gets a failure message after typing.
- verified: stale text mentions `/me` in `AdminApp.jsx:151` and `AnalyticsSettings.jsx:102`.
- suspected: `live.js:192` resyncs after 120 s without any event, which on a quiet system happens on every tab switch back, causing a full re-read of every page (a harmless but wasteful false alarm; `state.last` only moves on events).
- suspected: `api.js:57,86` frees a request's slot at 4 s but the fetch continues, so more than 8 requests can be truly open; intended, but it undercuts the "good neighbour" limit for slow calls.
- suspected: `DatePicker.jsx:25` uses now + 5.5 h as "today" (see 3.13): wrong by a day around midnight if the browser is already in IST.
- suspected: `api.js:119` treats any 2xx HTML answer as `not_api`, including an HTML answer from a page that legitimately returns HTML (no such API found in scope).
- verified: `useQuietHead` leaves a robots tag it created behind on unmount (AdminApp.jsx:122-126); on a client-side move back to `/` the public page would stay `noindex` until reload.
- verified: privacy masking covers only listed zones (privacy.jsx:20-43); an amount in a new component outside them is shown. Marking is text heuristics: a rupee figure outside a zone is never starred, and a non-money figure under a heading that matches words like "total", "value" or "cash" is.

**(e) Performance risks**
- verified: the whole private area is one chunk (AdminApp.jsx:29-52), including the terminal, Kundali, Expenses, Loans and Academy; first load of `/vdesk` pulls them all, and every sign-in screen load too.
- verified: `PrivacyMasker` observes the full `.adm` subtree with `childList` and `characterData`, and scans each added element's whole zone subtree (privacy.jsx:131-145,151-172). On a page with live-ticking prices inside a zone (Positions, dock) this runs on every tick.
- verified: `Captcha` hashing 256 candidates per round in `Promise.all` (Captcha.jsx:29-40), cancelled only when the picture is replaced.
- verified: `Dashboard.jsx` 788 lines with 6 + 4 + 2 polled endpoints; sections that are folded still mount (suspected: not checked whether `Fold` unmounts).
- verified: `index.css`, `home.css` (1,927 lines) and `admin.css` (1,578 lines) are loaded for all private routes.

**(f) Security concerns**
- verified: the client is not the guard: every role check in `AdminApp`, `Gate` and `workspaces.js` is cosmetic; the server must refuse (the header says so, AdminApp.jsx:6-11). Mismatches such as (d) above show where the UI is more open than the server.
- verified: CSRF defence relies on the custom header `X-Requested-With: vpt` (api.js:69) plus same-origin cookies; it is not a token.
- verified: API keys for AI, SMTP and Google are typed into forms in this area and sent over `PUT` bodies (AiSettings.jsx:41, EmailSettings.jsx:88, GoogleSettings.jsx:28); the UI shows only "saved" flags afterwards (inferred from the status fields). A hard-coded secret value: none found in scope.
- verified: the login page and `/vdesk/reset` are the only routes without a gate; the proof-of-work and picture check (Captcha.jsx) are client-side helpers whose strength is in `server/captcha.js`.
- verified: `ServerAddress` and `Gate` error text name the server's deploy commands (`stock-deploy --doctor`, `--nginx-apply`) to anyone who sees the error page, including a visitor to `/api/…` on the public site (App.js:141-144). It is not a secret but reveals the operating setup.

**(g) Every AI control and every settings or configuration screen in scope**
- AI controls: AiSettings default-model company select (`#ai-company`) and model select (`#ai-model`), company chips, "Use recommended", "Refresh models" (no tokens spent), "Test" (spends a minimal request, `POST /api/admin/ai/test`), save key, delete key, free-model setup buttons ("Free models first", NVIDIA key form, paid fallback company select `#ai-fallback-co`, `#nv-fallback`), Live co-pilot model select (`#cp-model`) and limits (`#cp-gap`, `#cp-cap`, `#cp-refresh`); `AiSpend` credit-protection switch and the evidence-desk AI switch; `AiAsks` "Allow once" and "Not now" (superadmin only, the only automatic path to paid AI that needs a click); the WhatsApp card's preview, which calls AI; AI status line on the Dashboard ("AI credit: Click only / Runs by itself" tile that links to `/vdesk/ai`, Dashboard.jsx:230-240); `aiStatus.js` supplies model names to AI buttons elsewhere.
- Settings screens: all rows of the table in 3.11, plus Customize, Account (password, e-mail link, sign out everywhere), Setup, hide amounts toggle and the theme, tips and Mandir buttons in the header and footer.

**(h) Features of doubtful value to a trader**
- `TempleProvider`/`TempleButton` devotional audio and `ShubhLabh` mantra on every page (other readers have the code): not a trading tool; costs a global provider and header space.
- `PersonalAccess` (empty route), `LearningCard` (static links), and the brand/logo layers have no trading value.
- The two settings pages (`google`, `analytics`) concern the public personal site and sign-in, not trading.
- Hide-amounts: useful for screen sharing, but heuristic masking can miss amounts (see d).

## Could not read or did not fully read

I read in full: `index.js`, `App.js`, `AdminApp.jsx`, `paths.js`, `auth.js`, `brand.js`, `workspaces.js`, `api.js`, `live.js`, `visible.js`, `prefs.js`, `privacy.jsx`, `Shell.jsx`, `aiStatus.js`, and the earlier reader's notes for every other `.jsx` and test file (re-checked by targeted greps of their API calls, routes and storage keys). I did not re-read in full Login, Dashboard, DatePicker, the card components, the test files or the CSS; statements about them rest on the earlier notes and on greps, and "(inferred)" marks the uncertain ones.
