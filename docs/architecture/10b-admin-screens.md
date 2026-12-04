# 10b — Private-area screens and cards (`src/admin/*.jsx` top level, and every `*.test.js` there)

Scope: the 33 screen and card files named in the brief, plus the 23 `*.test.js` files that sit directly in `src/admin/`. Reader 10 (`10-admin-shell.md`) covered the plumbing (`AdminApp`, `api`, `live`, `visible`, `prefs`, `privacy`, `Shell`, `paths`, `auth`, `workspaces`) and gave a short table of the settings screens. This document does not repeat the plumbing. It reads every file in scope in full and adds what reader 10 left: the home page section by section, each settings screen with its routes and who may use it, the AI screens in detail, the sign-in screens, and a check of two claims reader 10 marked uncertain (answered in sections 3.14 and 3.15). Line numbers are the files' own. Server citations (`server/...`) were found by grep only, to learn the guard on each route; the server code itself belongs to other readers. Nothing here was run.

## 1. Purpose

These files are the screens a signed-in person actually uses before opening the trading terminal. `Login`, `Captcha`, `Setup` and `ResetPassword` are the door: Google, e-mail and password, an e-mailed code, an access request, and the picture-plus-proof-of-work check. `Dashboard` is the `/vdesk` home page: a greeting, three ways into the terminal, a live status row, a few "today" cards, a list of workspaces, and a long "Settings and system" area. The settings and configuration screens (`AiSettings` with `AiSpend`, `EmailSettings`, `GoogleSettings`, `AnalyticsSettings`, `AdminUsers`, `ZerodhaAccounts`, `CustomizeCard`, and the system tiles `DataCard`, `NotifyCard`, `WhatsAppCard`, `AutomationCard`, `HealthCard`) are where the owner switches features on and off, stores secrets (AI keys, mail password, Google secret, Telegram token, WhatsApp tokens, Kite keys) and chooses who may enter. `AiAsks` is a pop-up that lets the owner allow or refuse an automatic AI request. `DatePicker`, `ui`, `icons`, the brand files and `SoftToast` are small shared parts.

## 2. File inventory

"Importers" come from Grep over `src/` (`import` lines). Lines are from `wc -l`.

| File | Lines | Role | Key exports | Importers |
|---|---|---|---|---|
| `Login.jsx` | 505 | the sign-in door | `Login` (default), `PasswordInput`, `GateFoot` | `AdminApp`; `PasswordInput` also `Account`, `ResetPassword`; `GateFoot` also `ResetPassword` |
| `Captcha.jsx` | 148 | `useGate` hook and `Captcha` picture box; proof of work | `zeroBits`, `solvePow`, `useGate`, `Captcha` | `Login` only |
| `Setup.jsx` | 98 | first-run Google credentials form | `Setup` | `AdminApp` (line 30, shown by `Gate` when `needsSetup`, line 184) |
| `ResetPassword.jsx` | 154 | page behind the e-mailed link | `ResetPassword`, `Rules`, `passwordRules` | `AdminApp`, `Account` (`Rules`) |
| `Account.jsx` | 246 | "My profile": password, devices, activity | `Account` | `AdminApp` |
| `AccountMenu.jsx` | 169 | photo-only header menu | `AccountMenu`, `Avatar`, `roleLabel` | `Shell`, `Account`, `stock/terminal/TopBar.jsx` |
| `Dashboard.jsx` | 788 | `/vdesk` home | `Dashboard` | `AdminApp` |
| `NextSession.jsx` | 269 | next-trading-day strip and hook | `NextSession`, `useNextSession`, `sessionCard`, `todayNow`, `countdown` | `Dashboard`, `stock/CalendarView.jsx` |
| `FreshBuild.jsx` | 54 | "new version ready" watcher | `FreshBuild` | `AdminApp` |
| `AiSettings.jsx` | 536 | `/vdesk/ai` page | `AiSettings` | `AdminApp` |
| `AiSpend.jsx` | 142 | AI credit-protection card | `AiSpend` | `AiSettings` |
| `AiAsks.jsx` | 104 | "Allow once / Not now" pop-up | `AiAsks` | `AdminApp` (superadmin only, line 240) |
| `EmailSettings.jsx` | 263 | `/vdesk/email` | `EmailSettings` | `AdminApp` |
| `GoogleSettings.jsx` | 104 | `/vdesk/google` | `GoogleSettings` | `AdminApp` |
| `AnalyticsSettings.jsx` | 115 | `/vdesk/analytics` | `AnalyticsSettings` | `AdminApp` |
| `AdminUsers.jsx` | 350 | `/vdesk/admins` | `AdminUsers` | `AdminApp` |
| `ZerodhaAccounts.jsx` | 293 | Dashboard card for per-person Kite accounts | `ZerodhaAccounts` | `Dashboard` |
| `CustomizeCard.jsx` | 225 | Dashboard card for preferences | `CustomizeCard` | `Dashboard` |
| `SystemRow.jsx` | 163 | tile row that opens six cards | `SystemRow` | `Dashboard` |
| `DataCard.jsx` | 324 | recorder, learner, downloads, backups | `DataCard` | `SystemRow` |
| `NotifyCard.jsx` | 108 | Telegram alert settings | `NotifyCard` | `SystemRow` |
| `WhatsAppCard.jsx` | 185 | WhatsApp trading settings | `WhatsAppCard` | `SystemRow` |
| `AutomationCard.jsx` | 117 | roster of automatic systems | `AutomationCard` | `SystemRow` |
| `HealthCard.jsx` | 89 | site health report | `HealthCard` | `SystemRow` |
| `LearningCard.jsx` | 133 | links to learning pages | `LearningCard`, `LEARNING` | `Dashboard` |
| `PersonalAccess.jsx` | 30 | empty placeholder page | `PersonalAccess` | `AdminApp` (route line 262) |
| `DatePicker.jsx` | 461 | shared date, range and time fields | `DateField` (default), `DateRangeField`, `TimeField`, `fmtDate` | 15 files: Expenses, loans (5), `home/RetroDays`, `home/TradingDays`, `stock/analysis/*`, `stock/trade/*`, `stock/TimeConverter` |
| `SoftToast.jsx` | 64 | toast that forwards to the shared snack stack | `SoftToast` (default), `useExit` | `stock/terminal/AlertsContext.jsx`, `stock/trade/TradeContext.jsx` (`useExit` has no importer outside the file) |
| `LiveBadge.jsx` | 23 | header "Live" chip | `LiveBadge` | `Shell` |
| `BrandMark.jsx` | 23 | logo + "DrishtiAI" word | `BrandMark` | `Shell`, `stock/terminal/TopBar.jsx` |
| `DrishtiLogo.jsx` | 14 | one `<img>` of `/drishti-logo.svg?v=3` | `DrishtiLogo`, `LOGO_SRC` | `BrandMark`, `Dashboard`, `Login`, `ResetPassword`, `tradeai/TradeAI.jsx` |
| `icons.jsx` | 67 | nine inline SVG icons | `IconKey`, `IconUsers`, `IconChart`, `IconGlobe`, `IconArrow`, `IconShield`, `IconMail`, `IconGoogle`, `IconClock` | `Dashboard`, `Login`, `PersonalAccess`; `IconGlobe` and `IconClock` have no importer (grep `IconGlobe\|IconClock` outside `icons.jsx` finds nothing) |
| `ui.jsx` | 68 | `Alert`, `Field`, `CopyBox`, `Loading`, `GearButton` | those five | about 60 files (grep of `ui"` imports); `GearButton` used only by `social/Social.jsx` and `stock/analysis/LiveBoard.jsx` |
| 23 `*.test.js` | about 3,400 | jest tests | none | jest (see section 3.16) |

Reader 10 counted 21 test files; there are 23 (`ls *.test.js | wc -l`).

## 3. How each feature works today

### 3.1 The sign-in door: `Login.jsx`

Where the data comes from: `useAuth()` supplies `auth.methods` (`{google, password, code}`, default `{google:true, password:true, code:false}` at Login.jsx:83), `auth.emailReady`, `auth.captcha`, `auth.reload`. These come from `GET /api/auth/status` (`server/app.js:721-733`: `configured`, `needsSetup`, `user`, `methods`, `captcha`, `emailReady`).

What the person sees (Login.jsx:251-503):
- A card titled "Private Room (not for public use)" with a fixed notice naming the owner, a "← Home" link, the logo, and below the card "Authorised accounts only." and a link to the public site. The owner's full name and a refusal sentence (`NOT_AUTHORIZED`, line 21) are hard-coded in the file, and the footer line "Privately owned by ... For personal use only." is in `GateFoot` (lines 68-78).
- One button "Sign in with Google": a plain `<a href="/api/auth/google/start">` (line 319), not a `fetch`, because the browser must follow Google's redirects. It is hidden when `methods.google` is false or while the "Create account" tab is showing. The server half is `server/app.js:736` (rate limit 30 per 15 minutes; redirects to `/vdesk?error=not-configured` or `?error=google-off` when needed). Errors come back in the query string and `Login` maps them (lines 23-30, plus `unauthorized` at line 85): `denied`, `state`, `google`, `unverified`, `not-configured`, `google-off`, `unauthorized`.
- One button "Sign in with Email" (shown if `methods.password || methods.code`) that folds out the e-mail panel (lines 331-492). Nothing e-mail related is loaded or fetched until it is pressed (`useGate(Boolean(auth.captcha) && emailShown)`, line 125; confirmed by `Captcha.test.js`).

The e-mail flow is "identifier first" (comment lines 100-101):
1. Mode `password`, no `known` person: only an address box, the picture check if `auth.captcha`, and "Continue". `POST /api/auth/email/check {email}` (line 181). The server answers `{email, hasPassword, can:{password,code,link}}` only for an address on the owner's list; otherwise it throws with `code "not_authorized"`.
2. If the person has no password but a link can be sent, the form jumps to mode `link`; if passwords are off for them but a code is allowed it jumps to `code` (lines 187-188).
3. Mode `password` and `known`: password field with eye toggle and Caps Lock warning (`PasswordInput`, lines 46-65), "Keep me signed in on this device" (default true), `POST /api/auth/email/login {email, password, remember}` then `auth.reload()` (lines 196-203). Links: "Forgot your password, or first time here?" and "Email me a sign-in code instead", each shown only if the check said it is allowed.
4. Mode `code`: ask `POST /api/auth/email/code {email}`, then enter a 6-digit code (input keeps digits and spaces, at most 7 characters, line 410) and `POST /api/auth/email/code/verify {email, code (spaces removed), remember}` (line 223).
5. Mode `link`: `POST /api/auth/email/link {email}`. The page text says the link works once for an hour.
6. Mode `signup` (tab "Create account", shown only when `emailReady`): `POST /api/auth/email/signup {name, email, note}` (name at most 80, note at most 240 characters). The text says an address that already has access gets a link, otherwise the request goes to the owner, who must approve it in `AdminUsers`.

Every one of those POSTs goes through `post()` (lines 126-129), which first calls `gate.obtain()` and adds `gate: <pass>` to the body when a pass exists.

Failure handling (`run`, lines 142-176): `not_authorized` shows a red "Access denied" box, clears the person and the password field, and starts a visible countdown if the server sent `data.retryAfter` seconds (lines 151-162, 106-120; the timer ticks every second via `Date.now()`, so it is a device-clock countdown). Tests say a listed address is never held by the pause: a successful check clears it (lines 182-183). `gate_required` forgets the pass and asks for a new picture. `bad_login`, `bad_code` or `locked` set `wrong`, which offers "Forgot your password?", "Create an account" and "Email me a code" beside the message (lines 288-307).

### 3.2 The security check: `Captcha.jsx`

`useGate(on)` (lines 42-115) holds a challenge, the typed answer, and a pass kept in a ref (`{token, until}`).
- When `on` becomes true it calls `refresh()` which does `GET /api/auth/captcha`. The server may answer `{off:true}` (the gate is then off) or a challenge `{token, image (data URI), kind "text" or "sum", pow:{salt,bits}, expiresIn}` (shape from the tests, `Captcha.test.js:46`).
- `start(challenge)` immediately begins the proof of work in the background: `solvePow` hashes `salt:n` with `crypto.subtle.digest("SHA-256")` for `n = 0, 1, 2, ...` in batches of 256 run in parallel (`Promise.all`), up to `n < 1e12`, and stops on the first digest with at least `bits` leading zero bits (`zeroBits`, lines 13-23). It checks `isCancelled` before each batch, so a replaced picture stops the old work. `bits` is chosen by the server (the tests use 8 and 12; the real number is in `server/captcha.js`, not read here).
- `obtain()` (lines 85-106) returns the cached pass if it has more than 15 seconds left; otherwise it requires a typed answer ("Type the characters shown in the picture first." is raised in the page, with no server call), awaits the proof of work, and `POST /api/auth/gate {token, answer, nonce}`. The reply `{gate, expiresIn}` (default 900 seconds) becomes the pass. If the server refuses and sends a new challenge in `err.data.challenge`, the answer is cleared and the new picture starts.
- `Captcha` (lines 117-147) draws the picture (230 by 84 pixels), a refresh button, the answer box (at most 8 characters, `inputMode` numeric for a "sum"), and a status line ("Securing this sign-in...", "Ready — a human check, made on this server."). Once a pass exists it shows "Security check passed" instead.
- When it runs: only while the e-mail panel is open and `auth.captcha` is true. A pass is valid for 15 minutes (comment lines 3-4; `expiresIn` from the server), so one picture covers check, login, code and link steps.

### 3.3 First-run setup: `Setup.jsx`

`Gate` shows it when `auth.needsSetup` (no Google credentials and no working mail server: `server/app.js:722-727`). The form has a one-time setup token (printed in the server console), Google client id, client secret (password field) and an optional GA4 measurement id, and posts `POST /api/setup {token, googleClientId, googleClientSecret, gaMeasurementId}` (Setup.jsx:18-26; server `app.js:832`, limited to 10 per 15 minutes), then reloads the page. It prints the redirect URI to register with Google as `window.location.origin + "/api/auth/google/callback"` with a copy button. It is the only place a secret is typed before any account exists. If a person only configures e-mail (SMTP from the environment), `needsSetup` is false and this page is never shown.

### 3.4 The e-mailed link page: `ResetPassword.jsx`

Route `/vdesk/reset?token=...`, outside the gate (AdminApp.jsx:254). On mount `POST /api/auth/email/token {token}` (line 53) validates the link and returns `{email (masked in the tests), hasPassword, name}`; an invalid link shows "This link has expired or has already been used." and a link back to sign-in. The form asks for a new password twice (the client only checks they match), shows two live rules (`passwordRules`, lines 14-21: at least 10 characters; and either 16 characters or three of four classes lower, upper, digit, symbol; the comment says the server enforces the same rules and has the last word), and, for a first-time person (`!hasPassword`), a name field. `POST /api/auth/email/password {token, password, name?}` (line 75). The page warns that every other signed-in device will be signed out. An `expired` error flips the page back to the "bad link" state.

### 3.5 "My profile": `Account.jsx`

`GET /api/auth/account` once on mount (line 50); there is no polling and no live topic. It shows a band (photo or initial, name, e-mail, role label, last sign-in, Sign out), then cards:
- "How you sign in": three rows Google (linked), Password (set, with change date, or "Turned off by the owner" when `methods.password` is false), Email (verified).
- Password: if the person has none and may not set one directly (`canSetPasswordDirectly` false) the only option is "Email me the link" (`POST /api/auth/email/link`, lines 81-85); otherwise a form with current (only if one exists), new, again and the same live rules, `POST /api/auth/password/change {current, next}` (line 72). After saving it reloads the profile and `auth.reload()`.
- Devices: "Sign out of every device" asks through the dialog provider, then `POST /api/auth/sessions/revoke` (line 96); the page says this device stays signed in.
- Recent activity: a timeline from `a.activity` with a fixed mapping of event types to words and tones (lines 22-37), showing time, method and IP.
- Sign out: `POST /api/auth/logout`, then `window.location.assign("/vdesk")` (lines 102-108).

### 3.6 The account menu: `AccountMenu.jsx`

A button with only the photo or initial; hover (on a fine pointer) opens it, leaving closes it after 220 ms, touch devices use a tap, a press elsewhere or Escape closes it, and ArrowUp, ArrowDown, Home, End move between items (lines 58-113). Contents: name, e-mail, role chip, "My profile" (`/vdesk/account`), anything the page passes in `extra`, the hide-amounts item (`PrivacyToggle variant="item"`) and Sign out (`POST /api/auth/logout`, then reload to `/vdesk`). `roleLabel` returns Owner, Superadmin or Admin (line 18). The avatar uses the Google picture URL with `referrerPolicy="no-referrer"`.

### 3.7 The home page: `Dashboard.jsx` (`/vdesk`), every section in order

The page is `Shell wide shubh` (the `shubh` flag shows the header mantra) containing `div.hm.hm--kite`. In order of drawing:

1. **Open header** (lines 560-616): the logo, a greeting plus date, "Namaste, <first name>", a role line (Owner, Superadmin, "Member · own Zerodha account", or Member; line 568), the hide-amounts switch (`PrivacyToggle`), and three buttons that all open in a new tab: "Open the terminal" (to `/vdesk/stock-report`, with `?view=` set to the workspace chosen under Customize if the person may open it and has not hidden it, lines 552-553), "Research and forecasts" (`?view=research`) and "Ask TradeAI" (`/vdesk/tradeai`). Greeting and date use the exchange clock (`useExchangeNow(60000)`, line 549) and `Asia/Kolkata`; the greeting hour is derived at lines 103-107 by shifting the epoch by 5.5 hours and reading UTC hours: before 5 "Working late", before 12 "Good morning", before 17 afternoon, before 22 evening, else "Good night".
2. **Section tabs** (line 618): `PageJumps` (from `stock/terminal`) builds a sticky row of underline tabs from every element with `data-jump` inside `.hm`; it needs at least 2. The test expects "Overview" first and "Personal" last for a superadmin.
3. **Next trading day** (lines 622-635): `NextSession` fed by `useNextSession()` (line 555). Its children, for superadmins only, are two folds: "Trading days" (`home/TradingDays`) and "Exit timing" (`home/RetroDays`) (other readers). See 3.8.
4. **First sight** (lines 639-654): `home/FirstSight` (another reader: indices, account, before-you-trade, positions, AI briefing, picks, market charts). The Dashboard hands it `own` (superadmin or a person with their own Zerodha account), the `home` preference flags and, as `statusLine`, the "Market and desk" fold if `prefs.home.status` is on.
5. **Market and desk** (inside item 4): the `Pulse` row (3.7.1).
6. **Today at a glance** (lines 656-660, when `prefs.home.today`): `TodayCard` (3.7.2). Superadmins only (`if (!isSuper) return null`, line 264).
7. **Workspaces** (lines 662-666, when `prefs.home.workspaces`): `Workspaces` (3.7.3).
8. **TradeAI, Paper and Social Media** (lines 668-674): three feature tiles (3.7.4).
9. **Learning** (lines 677-679): `LearningCard` (3.7.5).
10. **Zerodha accounts** (681-683): `ZerodhaAccounts` (3.10).
11. **Customize** (685-687): `CustomizeCard` (3.11).
12. **Settings and system** (689-720): six settings links and the `SystemRow` tile row (3.7.6).
13. **Personal** (724-783, superadmin only): three tiles that open in a new tab: a Hindi birth-chart page (`/vdesk/kundali`), Expenses (`/vdesk/expenses`), Loans (`/vdesk/loans`). Pure links, no reads.

Every section is wrapped in `home/Fold` (another reader) which remembers its open or closed state by `id`. Whether a closed fold still mounts its children, and so keeps polling, is a `Fold` question (not read).

The page reads these things itself: `GET /api/admin/settings` once (line 544) for the Google status badge; `useAiStatus()` (the shared `GET /api/admin/ai/status`) for the AI model tile; `useNextSession()`; and the sub-components below.

**3.7.1 `Pulse` (lines 163-242), the status row.** On mount and every 30 seconds while the tab is visible (`everyVisible(load, 30000, {topics: ["market","trading","horizon","ai","health","open"]})`, line 189) it calls `GET /api/admin/market/status`, `.../market/edge`, `.../market/horizon`, `.../ai/spend`, and for a superadmin `.../trading/status`, then, if connected and `withPnl`, `.../trading/positions` (summing `pnl` over `net`, lines 175-186). Failures are swallowed (`.catch(() => {})`), so a card keeps its old value. `withPnl` is true only when the "Your account" panel is hidden (`prefs.home.account === false`, line 649), to avoid two P&L figures a moment apart. Cards, in order: NSE session; Zerodha (Connected, Demo data, Not connected; opens the Desk); Trading switch (superadmin; ON or OFF; links to Positions); Positions total P&L (superadmin and `withPnl`); Advisor odds (counts of grade A and B in `board.rows[].best.grade`); 15-min forecast (the direction accuracy of the horizon whose `h === 3`, shown as a percentage with one decimal, else "Learned" or "Learning..." or "Not trained"); AI credit ("Click only" or "Runs by itself", with the held-back count `spend.blockedToday`; links to `/vdesk/ai`). The NSE card uses `sessionCard(ns, nowMs)` and, until the server answers, the fallback `nseState` (lines 117-127), which works from the device clock: weekdays only, 9:00 to 9:15 "Pre-open" (minutes 540 to 555), 9:15 to 15:30 "Open" (555 to 930). It knows nothing of holidays or the closing auction; it is only a fallback.

**3.7.2 `TodayCard` (lines 245-318).** For superadmins, `GET /api/admin/robot`, `.../trading/journal/periods`, `.../robot/predictor`, `.../autopilot` on mount and every 60 seconds (topics `robot, paper, trading, autopilot, analysis`, lines 251-258). Four rows, each a link to a terminal workspace in a new tab: Paper robot (today's play-money net, open count, trades, on or off), This month (the `month` row of the journal periods: net, percent on principal, trades, win rate), Autopilot (number of proposals with `status === "new"`; the text says it never sends an order), and "Next session's likely trenders" (top four of `pred.picks` with the probability `p`, only if `pred.available`; labelled "ranking with evidence" if `summary.state === "graduated"`, else "still learning"). Missing data shows an em dash.

**3.7.3 `Workspaces` (lines 479-537).** A static list `WORKSPACES` of 17 entries (lines 41-60) with view key, label, description and the `superOnly` and `traderOk` flags; the keys must match the terminal's views. It is filtered by `mayOpen(w, user)` (`workspaces.js`) and by `prefs.nav.hidden`, grouped into Trade (8), Analyse (5) and Learn (3) by label (`GROUPS`, lines 83-87), with leftovers under "More". A finder box filters by label and description; pressing "/" outside a text field focuses it. Each tile is an `<a target="_blank">` to `/vdesk/stock-report?view=<key>`. There is no network call.

**3.7.4 Feature tiles (lines 343-476).** `TradeAiFeat` is static. `PaperFeat` reads `GET /api/admin/paper` once (line 368) and shows Auto ON or OFF, total paper trades, net P&L and history win percent (only if `d.tested`). `SocialFeat` reads `GET /api/admin/social/digest?hours=24` every 60 seconds (topic `social`) and shows the mood label (up if score is at least +20, down if at most -20), item count and top four radar symbols. Both read for every role, including a plain admin.

**3.7.5 `LearningCard`.** Static data (`LEARNING`, lines 8-41): 11 outside links in three groups, plus two internal tiles at the top: Market Academy (`/vdesk/academy`) and Vinaypedia (`/vdesk/stock-report?view=learning`). Nothing is fetched; outside links open in a new tab with `rel="noopener noreferrer"`. One link carries a referral-style query string (`?r=n`, line 38).

**3.7.6 Settings and system (lines 689-720).** Five `Setting` link tiles: Google sign-in (to every role; badge "Connected" if `s.googleSecretSet`, line 704), Your account (badge from `user.hasPassword`), Email and sign-in (superadmin), Admin users (superadmin), AI model (every role; badge On or Off from `ai.configured`; text shows the provider and model name). Below, `SystemRow` (3.12). The analytics page has no tile (reachable by typing `/vdesk/analytics`, or from a link nowhere in this scope).

### 3.8 Next trading day: `NextSession.jsx`

`useNextSession()` (lines 26-72) calls `GET /api/admin/market/next-session` once on mount, again on the live topic `holidays`, at the next midnight IST (a single `setTimeout` computed from `istParts(exchangeNow())`, capped to what a timer can wait, lines 54-58) and when the tab or window returns after midnight (lines 59-64). The comment records the owner's rule "don't check multiple times". The answer holds `today`, `next`, `skipped`, `upcoming`, `calendar`, `verify`. `todayNow()` (lines 75-81) recomputes today's state on the client each second from `preOpenAt`, `opensAt`, `closesAt` (epoch milliseconds from the server) against `exchangeNow`: before pre-open, pre-open, open, or closed for the day, so no new server call is needed. `NextSession` shows the next date, pre-open, open and close clock texts, a countdown to open (`countdown`: under a minute, minutes, hours, days), skipped holidays and weekends (weekend runs merged into one line), the next later holiday, whether the server's calendar matches NSE's official list, and a "Holiday list" link to the Calendar. The strip returns `null` on error. `sessionCard` feeds the NSE card in `Pulse` ("Holiday" if today's status is `holiday`, otherwise "Closed"; "tomorrow" if `next.daysAway === 1`). The close time shown is 3:30 PM (from the server); the closing-auction detail is shown only as a tooltip and a small line (`next.closingAuction.text`).

### 3.9 The version watcher: `FreshBuild.jsx`

Every 3 minutes (`EVERY_MS`, line 11) and on focus or tab show it calls `GET /api/admin/build` (guard `requireAdmin`, `server/app.js:2639`). The first answer is remembered; a different build string sets `stale`. If the tab is visible it raises a snack with a "Reload" button that never closes by itself (`ms: 0`); if hidden, the page reloads the next time the tab becomes visible (lines 34-40). A signed-out or offline call is ignored.

### 3.10 AI screens in detail

**`AiSettings.jsx` (`/vdesk/ai`).** Open to every signed-in role (route not `superOnly`, AdminApp.jsx:257), but most writes need the superadmin (see the guard table in 4.4). Data: the shared copy of `GET /api/admin/ai/status` through `useAiStatus()` and `loadAiStatus(true)` (a forced read on mount, lines 37-45), so a change made in another tab appears here. The status holds: `configured`, `provider`, `providerName`, `model`, `modelName`, `providers[]` (each: `id`, `name`, `family`, `free`, `configured`, `keyHint`, `model`, `models[]`, `listedAt`, `lastTest`, `console`, `consoleUrl`, `steps`, `keyExample`), `defaultModel`, `recommended`, `fallback`, `chain[]`, `searchBy`, `live`, `setup`. Every action calls `run(name, fn, okText)`, which sets `busy`, replaces the status with the server's reply (`apply` also republishes it to the shared copy and, if present, the live-limits form) and shows the message.

The page has five blocks:

1. **"Free models first, paid only for the rest"** (lines 190-302), the one-time setup. Until `setup.done`, a form takes one NVIDIA key (password field, placeholder `nvapi-...`) and a paid fallback company and calls `POST /api/admin/ai/setup-free {apiKey?, fallbackProvider}` (line 144; server `ai/routes.js:44`, superadmin, 10 per 10 minutes). The server reads the models the key can use, tests the strongest, makes the best one the default and a second its stand-in (page text, lines 268, 211). The button is disabled with no typed key and no saved NVIDIA key. After setup the card shows the route as an ordered list: first free model, second free model, paid fallback ("web search, and when both free models fail"), with "key not saved yet" if missing. Controls: paid fallback company select (`PUT {fallbackProvider}`), second free model select (`PUT {freeBackup}`), a checkbox "Let the free models work on their own" (`PUT {freeAuto}`) which lets automatic reviews and digests run without a click because they cost no credit, "Choose the best again" (calls setup-free again) and "Replace the NVIDIA key". Text claims a rate-limited model steps back for a few minutes (line 211); that logic is on the server.
2. **"Default model"** (lines 304-433). A banner names the default model and says whether it is ready ("no <company> key saved yet - the AI is off; <first fallback> stands in") with a "Back to <recommended>" button (`PUT {provider, model}` using `status.recommended`; Claude Sonnet 5.5 per the tests). Company select lists all providers (the tests show NVIDIA, Anthropic, OpenAI, DeepSeek; the page text elsewhere names Gemini and Moonshot Kimi). Picking a company that has a saved key switches to it at once (`PUT {provider}`); one without a key shows the key form. Model select: saves at once when the key is saved (`PUT {provider, model}`), otherwise keeps the model without using it (`use: false`). "Refresh models" calls `POST /api/admin/ai/models {provider}` (reads the company's model list; no tokens are spent per the tooltip, server guard `requireAdmin`). Chips show which companies have keys (and a "default" tag). The key area: if a key is saved it shows only a hint, last test result and date and buttons Use, Test (`POST /api/admin/ai/test {provider}`, guard `requireAdmin`; this spends a minimal request), Replace and Remove (`PUT {provider, clear: true, use: false}`). A new key is saved (`PUT {provider, apiKey, model}`), then tested, and if the test passes its model list is read and the company becomes the default (`saveKey`, lines 96-108). The key box is `type="password"`, cleared after saving; the text says keys are stored encrypted on the server and never sent to a browser. A "Fallback" checkbox (`PUT {fallback}`) lets the server try the other companies whose keys are saved, in turn; the line below prints the current order (`chain`).
3. **Side column**: `AiSpend` (below), a "Web search" paragraph (which company searches the web for the world brief and news check, from `searchBy`; Anthropic, OpenAI and Gemini can, DeepSeek and Kimi cannot), and the **Live co-pilot** form: model (same as default or a listed one), gap 30 to 900 seconds (input min and max, lines 468-471), per-day cap 1 to 500, quiet minutes 0 to 60; `PUT {live:{model, minGapSec, dailyCap, refreshMin}}`; a line shows today's use (`usage.used/cap`, tokens) and the all-time right, wrong, flat record. The "Save limits" button is disabled until a value differs.
4. Two folded explanations: "Getting a ... key" (steps from the status) and "What it does, and what it does not" (lines 508-530): mostly on request; two automatic users, the live co-pilot (only for the stock open, while its switch is on) and the Social Media digest; what is sent to the AI company (market data for the stock, the rule engine's reading, the trading-skills file, never name or e-mail; some analysts add the position in that stock and available cash); every plan is checked by arithmetic; it cannot trade. These are claims about server behaviour; they were not verified here.

Because the route is open to every admin, a non-superadmin sees the page, the key hints and the Test and Refresh buttons that the server allows (`requireAdmin`), and gets a 403 message ("Only the superadmin can do this.") from each `PUT`. There is no disabled state for them.

**`AiSpend.jsx` (the spend rule).** Reads `GET /api/admin/ai/spend` on mount, every 30 seconds and on topic `ai` (lines 24-27; guard `requireAdmin`, `server/app.js:1361`). The reply carries `enforced`, `auto`, `by`, `at`, `blockedToday`, `blocked[]`, `today.features[]` (calls, input and output tokens), `saved.calls`, and `open` (the evidence desk's AI read). The text of the card states the rule: when `enforced && !auto`, "the AI company is asked only when you press an AI button"; nothing runs on a timer or by a page opening. When the owner lifts it (`auto`), the card says "Lifted by the owner (who, when)" and that each automatic feature still obeys its own switch and daily limit, and every call is paid. It lists what was held back today (feature, count, last time), what was used today, and how many repeat questions were answered from memory. Controls, only for `role === "superadmin"` (line 16; the owner flag is not checked): the checkbox "Let the AI run on its own (spends credit without a click)" (`PUT /api/admin/ai/spend {auto}`, `requireSuper`, `server/app.js:1362`); shown only if `d.enforced`. A second block, "AI read when you open a stock", describes the one exception (a stock opened on the Desk during market hours is read once by the AI when its readings are undecided or in conflict, or every time, or never), with its daily cap and per-stock gap, shown to everyone. A superadmin can change it: a select (`need`, `always`, `off`), "Most reads a day" (0 to 300), "Minutes between reads of one stock" (5 to 120; both saved on blur), and "Also for stocks other people open" (all four via `PUT /api/admin/market/evidence/ai`, `requireSuper`, `server/app.js:1876`). The card shows today's use and a record ("Checked 15 minutes later, its reads were right x% of n times") from `open.record` (the formula is on the server).

**`AiAsks.jsx` (the "allow once" asks).** Mounted for superadmins on every private page (AdminApp.jsx:240). `GET /api/admin/ai/asks` (`requireSuper`, `server/app.js:1366`) on mount, every 60 seconds and on topics `ai-ask` and `ai`. When the server's guard would run an automatic AI feature but is not allowed to spend credit, it keeps an "ask" `{key, feature, why, first, last, n}`. The pop-up (non-modal `role="dialog"`, foldable) lists each ask: the feature, why, and "asked n times since <first>" (times in the device's time zone). "Allow once" posts `POST /api/admin/ai/asks/<key>/allow` (30 per 15 minutes) which runs the feature now as the owner's press, and a snack says it started; "Not now" posts `.../dismiss`, which the tooltip says keeps that ask quiet for two hours. Both replies carry the remaining asks. A failure raises an error snack and re-reads. The `note` state (lines 19, 38, 51-59, 95-99) is never set, so those branches cannot show (reader 10's finding, confirmed).

Summary of AI cost controls in scope (also in 7g): click-only default; the owner's lift; the two free-run exceptions (free NVIDIA models by themselves, and the opened-stock read); and the asks.

### 3.11 Settings screens

**`EmailSettings.jsx` (`/vdesk/email`, superadmin).** `GET /api/admin/settings/email` once, then `GET /api/admin/auth/audit?limit=40` for the trail (`email-auth.js:586,688`, both `requireSuper`). Sections: status chips (Google ready, Email ready with source, number of people with a password); "Ways to sign in" (checkboxes `signIn.google`, `signIn.password`, `signIn.code`; the text says five wrong tries lock an address for 15 minutes and a code is valid for 10 minutes and used once, which are server rules not verified here); the SMTP server (host, port, security `starttls`, `ssl` or `none`, user, password, From address, sender name, with four presets Gmail, Outlook, Amazon SES, Zoho, whose hosts are hard-coded at lines 11-16); "Site address used in emailed links" (`publicUrl`); and the trail table. Save sends `PUT /api/admin/settings/email {signIn, publicUrl, smtp?}`; the password is sent only if typed (blank keeps the saved one, shown as "saved"); the SMTP block is sent only if a host is filled. Extra buttons: "Check connection" (`POST .../email/verify`), "Send me a test email" (`.../email/test`), "Remove saved mail server" (`PUT {clearSmtp:true, signIn}`; only shown when the source is the database). If the settings come from environment variables the page says saving overrides them. Test and verify are limited to 8 per 10 minutes on the server.

**`GoogleSettings.jsx` (`/vdesk/google`).** `GET /api/admin/settings` (`requireAdmin`, `server/app.js:867`) returns `googleClientId`, `googleSecretSet` (never the secret), `googleSource`, `gaMeasurementId`. The form takes the client id and a secret (blank keeps the saved one) and sends `PUT /api/admin/settings/google {googleClientId, googleClientSecret}` (`requireSuper`, `app.js:877`). It shows the redirect URI to register with Google (`origin + /api/auth/google/callback`). See 3.14.

**`AnalyticsSettings.jsx` (`/vdesk/analytics`).** Same pattern: `GET /api/admin/settings`, then `PUT /api/admin/settings/analytics {gaMeasurementId}` (`requireSuper`, `app.js:891`; the server uppercases and validates `G-XXXXXXXXXX`). "Switch off" sends an empty id. The "What is never counted" list names `/me` (line 102) which is stale (the area is `/vdesk`).

**`AdminUsers.jsx` (`/vdesk/admins`, `superOnly` route).** On mount and on live topic `system` it reads `GET /api/admin/admins` (`requireSuper`, `app.js:962`; returns `admins[]`, `canManageSupers`, `emailReady`) and `GET /api/admin/requests`. The owner (server flag `canManageSupers`) can add a person as admin or superadmin (`POST /api/admin/admins {email, invite, role?}`, optionally e-mailing an invitation), change an admin to superadmin and back (`PUT /api/admin/admins/<email> {role}`, `requireOwner`, `app.js:1008`, 30 per 10 minutes), and remove (`DELETE`, `requireSuper`). Per row, for rows the viewer manages: Unlock (if locked out), Send sign-in link, Sign out everywhere (`POST .../<email>/unlock|link|signout`, `email-auth.js:749-771`). Access requests from the "Create account" form show with Approve (adds the person and tries to e-mail an invitation; the message says if the invitation failed) and Decline ("They are not told"). A confirm dialog, in plain words, precedes making someone superadmin, demoting, and removing. A superadmin who is not the owner manages admins and their own row only; the owner's row and other superadmins are "Managed by the owner" (line 199).

**`ZerodhaAccounts.jsx` (Dashboard fold).** The component chooses by `user.role === "superadmin"` (line 262; not by the owner flag) between `People` and `Mine`.
- `People` (superadmin): `GET /api/admin/accounts` (`requireSuper`, `app.js:1077`) on mount, every 60 seconds and on topics `accounts`, `system`. One row per person who can sign in, with a switch "Own Zerodha account" (`PUT /api/admin/accounts/people/<email> {allowed}`, 60 per 10 minutes). Switching on asks first in plain words. The owner sees only whether the person's account is connected and the Kite user id, never keys, positions or orders.
- `Mine` (everyone else): `GET /api/admin/accounts/me` (`requireAdmin`), every 60 seconds, topics `accounts`, `trading`. If not allowed it says so. If allowed: a form for the person's own Kite Connect API key and secret (`PUT /api/admin/accounts/me/kite`, secret stored encrypted and never shown), a "Log in to Kite" link to `/api/admin/accounts/kite/login` (the password and 2FA are typed on Zerodha's page), "Open Positions", "Log out of Kite here" (`POST .../me/disconnect`), "Change the key", "Remove my key" (`DELETE .../me/kite`, after a confirm). The text says Zerodha ends every session at 6 AM, so a daily login is needed. The login round trip returns as `?account=connected` or `?account=error&reason=...`, which is read once into a flash message and removed from the address (lines 261-274).

**`CustomizeCard.jsx` (Dashboard fold).** No network call of its own; it calls `save`, `reset` from `usePrefs` (reader 10: `PUT` or `DELETE /api/admin/prefs`). Choices: theme, accent (six colours), text size (four), spacing (comfortable or compact), movement; workspaces (tick to show, arrows to reorder, the Desk is always shown), "Opens on" select; the Desk's start (day board open, positions dock auto, open or closed, starting chart pro, 1 minute, 5 minutes or daily); and "This page" check boxes (status row, market now, your account, AI briefing, Stocks of the Day, market charts, today, workspaces). "Put everything back" asks, then resets all of these. Hiding the workspace the terminal opens on resets `start` to the Desk (line 97).

### 3.12 System tiles: `SystemRow.jsx` and the six cards

`SystemRow` reads, on mount, every 60 seconds and on topics `health, system, automation, data` (line 74): `/api/admin/health`, `/temple`, `/automation`, `/recorder` and, for superadmins, `/whatsapp`, `/notify`, `/vault/status`. It turns each answer into a tile (tone, value, one line) and shows six tiles to a superadmin (Site health, Automation, Data and backups, WhatsApp Trading, Alerts on your phone, Mandir) and four to others (`data-n`, line 148). Pressing a tile opens that card below the row, one at a time. Each opened card then makes its own reads again (duplicate polling, see 7c). The Mandir card (`temple/TempleCard`) is outside this reader's scope.

- **`HealthCard`**: `GET /api/admin/health` (`requireAdmin`, limit 60 per minute, `app.js:2622`) on mount, every 60 seconds, topics `health`, `system`. Lists problems (status warn or error) or all checks by group, with a "Check now" button. Read-only. The card returns `null` until the first answer.
- **`AutomationCard`**: `GET /api/admin/automation` (`requireAdmin`, `app.js:2526`) every 30 seconds, topics `automation, market, horizon, open, health`. Lists systems (state words On, Off, Waits for Zerodha, Needs you, Learning, Standing by, Click only), catch-up duties (Up to date, Behind, Waits for the close, Last try failed, Running now), and the supervisor's last ten events. A superadmin's "Look now" posts `POST /api/admin/automation/run` (`requireSuper`, 20 per 10 minutes) which the tooltip says runs the first duty that is behind. The footer states nothing here places an order or spends AI credit.
- **`DataCard`**: a superadmin reads `GET /api/admin/vault` (`requireSuper`, 60 per minute; datasets, backups, settings and recorder); others read `GET /api/admin/recorder` (`requireAdmin`), every 60 seconds, topics `data`, `market`. Shows the market recorder (what is read each minute, state, today's minutes and stock and futures counts, stored sessions and size), what was learned from the order book and open interest (sessions learned, forecasts scored out of the number needed, gain per horizon, whether it is "In use" only once proven), a superadmin's "Learn now" (`POST /api/admin/recorder/learn`, 12 per hour), download links for each dataset (all are plain `<a download>` links to `/api/admin/vault/...`, with one session or one stock selectable), and Backups: checkbox "Back up by itself once a day (after the market closes)", "Keep the newest" (1, 2, 3, 5, 7, 10, 14 or 30; `PUT /api/admin/vault/settings {auto|keep}`), "Back up now" (`POST /api/admin/vault/backup`, 12 per hour), download and delete per backup (`DELETE /api/admin/vault/backups/<file>` after a confirm). The restore command is shown as text from the server.
- **`NotifyCard`** (Telegram): superadmin tile. `GET /api/admin/notify` and `GET /api/admin/market/alerts/watch` once on mount (no polling). Fields: bot token (password; blank keeps), chat id, checkboxes for three message kinds (price alerts, risk guard locks the day, 3:45 PM day report). `PUT /api/admin/notify {token, chatId, kinds}`, `POST .../notify/test`, `PUT {remove:true}`. The text claims the server checks price alerts every 15 seconds in market hours with no page open (line 58); that is a server claim.
- **`WhatsAppCard`**: superadmin tile. `GET /api/admin/whatsapp` once. Fields: phone number id, access token, app secret, verify token, the owner's number, a trading PIN (4 to 8 digits), update interval (10 to 120 minutes, default 30), template name. Switches: "WhatsApp service on" (`PUT {enabled}`) and "Allow trading from WhatsApp" (`PUT {allowTrading}`, disabled until a PIN is set). Buttons: Save (`PUT /api/admin/whatsapp {...}`), "Send a test", "Preview an update" (`POST .../whatsapp/preview`; the server builds a message with the default AI model, so this spends AI credit when a model is paid), Remove (`PUT {remove:true}`, deletes every secret). It prints the Meta webhook URL (`origin + /api/whatsapp/webhook`), a setup walk-through and a table of the commands the bot answers (STATUS, POS, PNL, QUOTE, CALL, ASK, ALERT, UPDATES, TRADING ON/OFF, BUY, SELL, EXIT, NO). Text states that anything that moves money needs YES, a six-digit code and the PIN within 2 minutes and that three wrong PINs lock WhatsApp trading for 30 minutes (lines 181); these are server rules, not verified here. Trading by chat is the one place in this scope that can place a real order (when allowed); see 7f.

### 3.13 `DatePicker.jsx`, `ui.jsx`, `icons.jsx`, brand files, `SoftToast.jsx`

`DatePicker` offers `DateField` (one date, value `YYYY-MM-DD`), `DateRangeField` (`{from, to}`; two months on screens at least 720 px wide, one below; first click starts, second ends, in either order) and `TimeField` (two selects, default `09:15`). Dates are plain strings; arithmetic goes through `Date.UTC` (lines 26-37) so the device's time zone cannot shift a day. Keyboard: arrows move a day or a week, PageUp and PageDown a month (Shift: a year), Home and End the week; Escape closes. On a phone (max width 599) the calendar is a bottom sheet portal into `.adm`; on a wider screen without room it opens in the middle of the screen (lines 332-363). Year grid runs from `max` year (default this year plus 5) down to `min` year (default this year minus 30). "Today" is `todayIso()`, see 3.15. `ui.jsx` supplies the small form parts. `icons.jsx` draws inline SVGs. `DrishtiLogo` is one `<img src="/drishti-logo.svg?v=3">`; `BrandMark` adds the "DrishtiAI" word and a kicker line from `brand.js`. `LiveBadge` shows `useLive().status`. `SoftToast` forwards a message to the shared snack stack (`ux/snack`, 30 seconds) when a host (`.ux-snacks`) exists, else draws an older floating note; only `AlertsContext` and `TradeContext` use it. `PersonalAccess` is an empty page with a back link; no link to it exists (grep `personal-access` in `src/` finds only the route).

### 3.14 Check: are `GoogleSettings` and `AnalyticsSettings` reachable by admins who cannot save them?

Verified yes, for both.
- Routes: `/vdesk/google` and `/vdesk/analytics` are wrapped in a plain `<Gate>` with no `superOnly` (AdminApp.jsx:250-251), unlike `/vdesk/email` and `/vdesk/admins` (lines 252, 256). Any signed-in person reaches them.
- Links: the Dashboard's "Google sign-in" tile is shown to every role (Dashboard.jsx:698-705; only the Email and Admin users tiles sit behind `isSuper`, lines 707-708). Its badge uses `GET /api/admin/settings`, which is `requireAdmin`. There is no link to Analytics anywhere in this scope, so that page is reachable only by typing the address.
- What a plain admin sees: `GET /api/admin/settings` (`requireAdmin`, `server/app.js:867-875`) returns the Google client id (not a secret), whether a secret is saved, its source, and the GA id. The forms render fully editable with a Save button.
- What happens on Save: `PUT /api/admin/settings/google` and `.../analytics` are `requireSuper` (`app.js:877, 891`). The server answers 403 `{error:"forbidden", message:"Only the superadmin can do this."}` (`app.js:681-686`) and the page shows that text in a red box after the person has typed. Nothing is saved. There is no pre-check and no disabled state, so the page invites an edit that cannot succeed. Not a data leak, but a mismatch between what the UI offers and what the server allows. (Note the server also treats a non-owner superadmin as a superadmin, so this pair is open to every superadmin, not only the owner.)
- Conclusion: reader 10's claim is correct.

### 3.15 Check: is `DatePicker.jsx`'s "today" (now plus 5.5 hours) correct?

Verified: it is correct, not a bug, for the India date. `todayIso()` is `new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10)` (line 25). `Date.now()` is milliseconds since the Unix epoch, which does not depend on the browser's time zone. Adding 5 h 30 min and then reading the date through `toISOString()` (always UTC) yields the calendar date as it is in India (UTC+5:30), whatever time zone the device is set to. A device already set to India time gives the same result; the offset is not applied twice, because the zone setting is never consulted. India has no daylight saving, so a fixed offset is right all year. Reader 10's suspicion ("a browser in IST would show a date 5.5 hours ahead") does not hold: that would only happen if the code read local getters (`getDate`, `getHours`) after adding the offset; it does not.

What is true:
- It uses the device clock (`Date.now()`), not the exchange clock used elsewhere on the Dashboard (`exchangeNow` through `useExchangeNow`). A device whose clock is minutes or hours wrong shows the wrong "today" ring and opens on the wrong month. The effect is cosmetic (the ring and the starting month), since a chosen day is a plain string.
- "Today" is calculated on each render of every `Month` (line 91); trivial cost.
- Dashboard's separate `nseState` (lines 117-127) uses a different method (`getTimezoneOffset`), which is also correct for IST except in the hour of a local daylight-saving switch (not applicable in India, possible on a foreign device).

### 3.16 Tests in `src/admin/*.test.js`

All use jest and Testing Library, mocking `./api`, usually `./visible` and `./auth`. By file: `Login.test.js` (378 lines: the door's one-button-per-method layout, refusal states and the timed pause, e-mail check first, password, code, link, signup, `ResetPassword` rules and page); `Captcha.test.js` (proof of work is solved and cancellable, picture then pass flow, wrong answer gets a new picture, sum kind, check off); `AiSettings.test.js` (default model, recommended, fallback, setup form disabled without a key, route list, fallback company, free-auto, missing paid key); `AiSpend.test.js` (rule text, held-back list, owner-only switch, the opened-stock block); `AiAsks.test.js`; `AdminUsers.test.js` (roles, confirmations, owner versus non-owner superadmin); `Account.test.js`, `AccountMenu.test.js`; `Dashboard.test.js` (header, links, role differences, Personal tiles, tab order); `NextSession.test.js` (countdown, clock flips); `DataCard.test.js`, `SystemRow.test.js`, `AutomationCard.test.js`, `LearningCard.test.js`, `CustomizeCard.test.js`, `ZerodhaAccounts.test.js`, `FreshBuild.test.js`; `DatePicker.test.js`; and the plumbing tests `api.test.js`, `live.test.js`, `prefs.test.js`, `prefs-live.test.js`, `privacy.test.js` (reader 10's files). No test exists for `EmailSettings`, `GoogleSettings`, `AnalyticsSettings`, `NotifyCard`, `WhatsAppCard`, `HealthCard`, `Setup`, `PersonalAccess`, or the `Pulse`, `TodayCard` and `Workspaces` internals beyond what `Dashboard.test.js` touches (grep of test file names). The DatePicker tests do not test `todayIso()` against a time zone. The Dashboard test mocks `api` to `{}` for every call, so it cannot catch a wrong response shape.

## 4. Interfaces

### 4.1 Routes and pages in scope

Reader 10 lists all 18 routes. Of these, this scope renders: `/vdesk` (`Dashboard`), `/vdesk/google`, `/vdesk/analytics`, `/vdesk/admins`, `/vdesk/reset`, `/vdesk/account`, `/vdesk/email`, `/vdesk/ai`, `/vdesk/personal-access`; plus `Login` and `Setup` rendered by `Gate` in place of any protected page. Dashboard tab "pages" are the `data-jump` sections (3.7).

### 4.2 State and storage

No `localStorage`, `sessionStorage` or cookie access in any file of this scope (grep returned nothing). In-memory component state only, plus the `Captcha` pass held in a `useRef` (cleared by `forget` or expiry, never persisted). Shared state reaches these files through `useAuth`, `usePrefs`, `useAiStatus`, `useNextSession` (per-Dashboard instance), `useExchangeNow`, and the dialog provider's `useDialog` (confirmations in `Account`, `AdminUsers`, `CustomizeCard`, `DataCard`, `ZerodhaAccounts`).

### 4.3 Every API call in scope

| Call | File:line | Trigger | Refresh |
|---|---|---|---|
| `GET /api/auth/status` | via `AdminApp` (reader 10) | mount | once |
| `GET /api/auth/captcha`, `POST /api/auth/gate` | `Captcha.jsx:68,94` | e-mail panel opened; first protected step | per challenge |
| `POST /api/auth/email/check\|login\|code\|code/verify\|link\|signup` | `Login.jsx:181-223` | form submits | none |
| `POST /api/auth/email/token`, `/email/password` | `ResetPassword.jsx:53,75` | page open; submit | none |
| `POST /api/setup` | `Setup.jsx:18` | submit | none |
| `GET /api/auth/account`, `POST /api/auth/password/change`, `/email/link`, `/sessions/revoke`, `/logout` | `Account.jsx:50,72,83,96,104` | mount; buttons | once |
| `POST /api/auth/logout` | `AccountMenu.jsx:117` | Sign out | none |
| `GET /api/admin/market/status`, `/edge`, `/horizon`, `/ai/spend`, `/trading/status`, `/trading/positions` | `Dashboard.jsx:171-182` | Pulse | 30 s + topics `market,trading,horizon,ai,health,open` |
| `GET /api/admin/robot`, `/trading/journal/periods`, `/robot/predictor`, `/autopilot` | `Dashboard.jsx:252-255` | TodayCard (superadmin) | 60 s + topics `robot,paper,trading,autopilot,analysis` |
| `GET /api/admin/paper` | `Dashboard.jsx:368` | mount | once |
| `GET /api/admin/social/digest?hours=24` | `Dashboard.jsx:431` | SocialFeat | 60 s + topic `social` |
| `GET /api/admin/settings` | `Dashboard.jsx:544`, `GoogleSettings.jsx:15`, `AnalyticsSettings.jsx:14` | mount | once each |
| `GET /api/admin/market/next-session` | `NextSession.jsx:30` | mount; midnight IST; topic `holidays`; tab return after midnight | event-driven |
| `GET /api/admin/build` | `FreshBuild.jsx:23` | mount; focus; show | 180 s |
| `GET /api/admin/ai/status` | `aiStatus.js` via `AiSettings`, `Dashboard` | mount | 15 s freshness (reader 10) |
| `PUT /api/admin/ai/settings`, `POST /ai/setup-free`, `/ai/test`, `/ai/models` | `AiSettings.jsx:74,103,112,118,144` | buttons | none |
| `GET/PUT /api/admin/ai/spend`, `PUT /api/admin/market/evidence/ai` | `AiSpend.jsx:21,32,43` | mount; owner changes | 30 s + topic `ai` |
| `GET /api/admin/ai/asks`, `POST .../asks/<key>/allow\|dismiss` | `AiAsks.jsx:23,40` | mount; buttons | 60 s + topics `ai-ask,ai` |
| `GET/PUT /api/admin/settings/email`, `POST .../email/test`, `.../email/verify`, `GET /api/admin/auth/audit?limit=40` | `EmailSettings.jsx:57-106` | mount; buttons | once; trail on Save and Refresh |
| `PUT /api/admin/settings/google`, `.../analytics` | `GoogleSettings.jsx:28`, `AnalyticsSettings.jsx:27` | Save | none |
| `GET/POST/PUT/DELETE /api/admin/admins...`, `GET /api/admin/requests`, `POST .../requests/<id>/approve\|decline` | `AdminUsers.jsx:50-189` | mount; buttons | topic `system` |
| `GET /api/admin/accounts`, `PUT .../accounts/people/<email>`; `GET .../accounts/me`, `PUT\|DELETE .../me/kite`, `POST .../me/disconnect` | `ZerodhaAccounts.jsx` | mount; buttons | 60 s + topics |
| `GET /api/admin/health`, `/temple`, `/automation`, `/recorder`, `/whatsapp`, `/notify`, `/vault/status` | `SystemRow.jsx:63-70` | mount | 60 s + topics `health,system,automation,data` |
| `GET /api/admin/health` | `HealthCard.jsx:18` | mount | 60 s + topics `health,system` |
| `GET /api/admin/automation`, `POST .../automation/run` | `AutomationCard.jsx:24,41` | mount; button | 30 s + 5 topics |
| `GET /api/admin/vault` or `/recorder`, `POST /recorder/learn`, `PUT /vault/settings`, `POST /vault/backup`, `DELETE /vault/backups/<file>` | `DataCard.jsx` | mount; buttons | 60 s + topics `data,market` |
| `GET/PUT /api/admin/notify`, `POST .../notify/test`, `GET /api/admin/market/alerts/watch` | `NotifyCard.jsx` | mount; buttons | once |
| `GET/PUT /api/admin/whatsapp`, `POST .../test`, `.../preview` | `WhatsAppCard.jsx` | mount; buttons | once |

### 4.4 Who may use each settings screen: route guard versus server guard

| Screen | UI guard | Server guard on the writes | Mismatch |
|---|---|---|---|
| AI model page | any signed-in | `PUT ai/settings`, `setup-free`: `requireSuper`; `ai/test`, `ai/models`: `requireAdmin` (`ai/routes.js:34,44,52,55`) | Admin sees keys' hints and can press Test (spends a request) and Refresh; Saves fail with 403 |
| AI credit protection | any signed-in sees it; switches shown only for `role === "superadmin"` | `requireSuper` | none |
| AI asks | superadmin only (mount) | `requireSuper` | none |
| E-mail and sign-in | `superOnly` | `requireSuper` | none |
| Google sign-in | any signed-in | `PUT` `requireSuper` | yes, see 3.14 |
| Analytics | any signed-in (no link) | `PUT` `requireSuper` | yes, see 3.14 |
| Admin users | `superOnly` | list `requireSuper`; role change `requireOwner`; delete `requireSuper` | none (UI mirrors `canManageSupers`) |
| Zerodha accounts | any signed-in; owner view if `role === "superadmin"` | `/accounts` and `/people` `requireSuper`; `/me` `requireAdmin` | A non-owner superadmin can switch people's own-account right on or off (the comment says "the owner") |
| Customize | any signed-in | `requireAdmin` (own preferences) | none |
| Data and backups | any signed-in sees the recorder; downloads and backups for superadmin | vault routes `requireSuper`; `recorder` read `requireAdmin` | none |
| Notifications, WhatsApp | tiles only for `isSuper` | `requireSuper` | none |
| Automation, Health | all | read `requireAdmin`; run `requireSuper` | none |
| Mandir | all (card in another scope) | write `requireSuper` (`temple.js:324`) | none |

## 5. Calculations, indicators, signals, scores and predictions

This scope makes no trading calculation. The small computations are:
- Greeting hour by IST: epoch plus 5.5 h, read as UTC hours; thresholds 5, 12, 17, 22 (Dashboard.jsx:95-107).
- `nseState` fallback: minutes since midnight IST; pre-open 540 to 554, open 555 to 929, weekdays only (lines 117-127).
- Pulse: A and B counts of grades from `board.rows[].best.grade`; the 15-minute forecast accuracy is read from `horizon.validation.horizons` where `h === 3` (3 bars of 5 minutes) as `dirAcc * 100` with one decimal; no calculation of its own.
- Today card: month percent and win rate are taken from the server (`Math.round(winRate)` only).
- Social mood: `score >= 20` up, `<= -20` down (line 441).
- Proof of work: first `n` with at least `bits` leading zero bits of SHA-256(`salt:n`), batches of 256 up to 1e12.
- Countdown text breakpoints: under 1 minute, under 60 minutes, under 24 hours, then days (NextSession.jsx:84-94).
- Clock and dates: the Dashboard and NextSession use the exchange clock (`exchangeNow`, offset-corrected). `DatePicker` and `Login`'s pause timer use the device clock. `DataCard`, `AutomationCard`, `Account` etc. print times with `toLocaleString(undefined, ...)`, i.e. in the device's own time zone, not IST; so a person abroad sees backup and recorder times in local time. `AiSpend.when` and `AiAsks.clock` do the same.
- Session handling: no pre-open, circuit or closing-auction logic of its own; it displays the server's `preOpenAt`, `opensAt`, `closesAt`. The fallback `nseState` treats 15:30 as the close for all stocks and shows "Open" through the closing session; it knows no holiday. It is used only until the server answers.
- No look-ahead or survivorship issue applies; the accuracy figures are the server's.

## 6. External dependencies

- npm packages imported by this scope: `react`, `react-dom` (`createPortal` in `DatePicker`), `react-router-dom` (`Link`, `useSearchParams`). Test files add `@testing-library/react`, `@testing-library/user-event`, and node's `crypto` and `util`. No other third-party package.
- Browser APIs: `fetch` via `api`, `crypto.subtle.digest`, `TextEncoder`, `matchMedia`, `navigator.clipboard`, `window.location.assign`.
- Endpoints outside the app's own server: none are called by code. Links that open third-party sites: the 11 learning links (`LearningCard.jsx:8-41`), the Google Cloud, NVIDIA (`build.nvidia.com`), `developers.facebook.com` and `developers.kite.trade` mentions and AI company consoles (`co.consoleUrl` from the server), and the Google sign-in redirect (`/api/auth/google/start`, followed by the browser).
- Environment variables: none read by this scope (the pages mention the server's `SMTP_HOST` in a hint, `EmailSettings.jsx:158`). Static files: `/drishti-logo.svg`.

## 7. Observations for later phases

**(a) Dead or unused code**
- verified: `PersonalAccess.jsx` is an empty placeholder with a live route (AdminApp.jsx:262); `grep personal-access src` shows no link.
- verified: `IconGlobe` and `IconClock` (icons.jsx:31,62) have no importer.
- verified: `useExit` (SoftToast.jsx:17) is exported but used only inside the file.
- verified: `AiAsks` `note` state and the `aiask--note` branch (AiAsks.jsx:19,38,51-59,95-99) can never show.
- verified: `AnalyticsSettings` has no tile or link (Dashboard.jsx:698-716).
- verified: `LearningCard` is static; one entry carries `?r=n` (a referral-style parameter, line 38).
- verified: the `Dashboard` `WORKSPACES` list (lines 41-60) duplicates the terminal's workspace list in `workspaces.js` (reader 10) and the terminal's own tab list; a new workspace needs adding in each place.

**(b) Duplicated logic**
- verified: `GoogleSettings` and `AnalyticsSettings` both `GET /api/admin/settings` and are near copies (reader 10); `Setup.jsx` is a third copy of the credentials form (Google plus GA).
- verified: `when()` time formatters are repeated in `Account`, `AdminUsers`, `EmailSettings`, `DataCard`, `AutomationCard`, `AiSpend`, `AiAsks`, `ZerodhaAccounts`, each slightly different.
- verified: `terminal(view)` URL builder is defined in `Dashboard.jsx:93` and `ZerodhaAccounts.jsx:22`.
- verified: the "Setting key with 'blank keeps it'" secret form pattern is written separately in `AiSettings`, `EmailSettings`, `GoogleSettings`, `NotifyCard`, `WhatsAppCard`, `ZerodhaAccounts`, `Setup`.
- verified: the 11 near-identical `PUT ... {..} then apply reply` handlers in `AiSettings` (run wrapper) versus plain try or catch in every other settings file.
- verified: `AiSpend` and `Pulse` both read `/api/admin/ai/spend` every 30 seconds.

**(c) Redundant or overlapping calls and polling**
- verified: `SystemRow` reads up to seven endpoints every 60 seconds and on four topics, and each opened card re-reads its own (`HealthCard` 60 s, `AutomationCard` 30 s, `DataCard` 60 s) (SystemRow.jsx:63-74).
- verified: `Pulse` (6 reads, 30 s, topics including the busy `market`), `TodayCard` (4 reads, 60 s), `SocialFeat` (60 s), `SystemRow` (7 reads, 60 s), `AiAsks` (60 s), `FreshBuild` (180 s) all run at the same time on the home page for a superadmin: about 20 reads per minute, before `FirstSight` (not read). Live topics can multiply this (each event re-runs a poller, at most once per 800 ms).
- verified: `GET /api/admin/settings` read three times in different places.
- suspected: `Pulse` still calls `market/status`, `market/edge`, `market/horizon` which the status row, `FirstSight` and `NextSession` may overlap with; not checked.

**(d) Correctness bugs and risks**
- verified: Google and Analytics pages are open to every admin while their writes need superadmin (3.14).
- verified: the AI page shows Test and Refresh models to every admin; `ai/test` spends a small request on the owner's key (`ai/routes.js:52`, `requireAdmin`). Limited to 10 per 10 minutes. Cosmetic but real cost exposure.
- verified: `ZerodhaAccounts` and `AiSpend` decide "owner" by `role === "superadmin"` (ZerodhaAccounts.jsx:262, AiSpend.jsx:16, DataCard.jsx:268), while comments say "the owner"; a superadmin who is not the owner has these powers. Matches `requireSuper` on the server, so it is consistent, but different from `AdminUsers`, which checks the owner flag.
- verified: stale `/me` text in `AnalyticsSettings.jsx:102` (reader 10 also noted AdminApp.jsx:151).
- verified: `Login` copy states the owner's name and refuses in a hard-coded sentence (`Login.jsx:21`, `GateFoot`); not a defect, but a hard-coded identity string for any white-label use.
- verified: `DatePicker.todayIso` is correct for the India date (3.15); reader 10's suspected bug is not a bug. It does use the device clock, not `exchangeNow`.
- verified: times in `DataCard`, `AutomationCard`, `AiAsks`, `AiSpend` and others are shown in the device's time zone (`toLocaleString(undefined, ...)`), while the Dashboard strip says IST; mixed zones on one page for a traveller.
- verified: the fallback `nseState` has no holiday or closing-session knowledge (Dashboard.jsx:117-127); shown only before the server answers or when it fails.
- suspected: `Setup.jsx` stores nothing client side but sends the setup token and Google secret in a plain JSON body; fine over HTTPS (not checked what protects the endpoint beyond the 10 per 15 minutes limiter at `app.js:832`).
- suspected: `Login` shows the "Create account" tab to anyone when `emailReady`; the request goes to the owner, and the server limits are in `email-auth.js` (other reader).

**(e) Performance risks**
- verified: see (c): a large number of simultaneous pollers on the home page, plus the two heaviest components `Dashboard.jsx` (788 lines) and the card files, all statically imported into the one private chunk (reader 10).
- verified: `Captcha` runs 256 SHA-256 digests per round in parallel on the main thread's promise queue (Captcha.jsx:33-37); with a high `bits` setting this could occupy the page. Not measured.
- verified: `DataCard` `Downloads` renders every dataset with its links; for the owner the `/api/admin/vault` reply includes `datasets` (counts and sizes) on every 60-second read (DataCard.jsx:274-286); the server work per read is `vault.datasets()` (`app.js:2018`, limit 60 per minute), possibly heavy (not read).

**(f) Security concerns**
- verified: secrets typed in this scope and sent in request bodies: AI keys (`AiSettings.jsx:100`), NVIDIA key (144), SMTP password (`EmailSettings.jsx:87`), Google secret (`GoogleSettings.jsx:30`, `Setup.jsx:23`), Telegram token (`NotifyCard.jsx:93`), WhatsApp access token, app secret, verify token and PIN (`WhatsAppCard.jsx:61`), Kite key and secret (`ZerodhaAccounts.jsx:162`). All are `type="password"` inputs except the Kite API key and Meta phone id, and the UI never gets them back (only hints). Hard-coded secret values: none found in scope.
- verified: the WhatsApp PIN, which gates real orders by chat, is typed in the browser and stored by the server; the text says three wrong PINs lock it for 30 minutes (server rule).
- verified: the `ai/test` and `ai/models` routes accept any admin (see d), meaning a non-owner admin can use the owner's AI key quota in small amounts.
- verified: the "Not authorized" text on the door confirms nothing about which addresses exist, since the check call returns the same refusal text for every unlisted address (test `Login.test.js:70`); but a listed address returns different data (`hasPassword`, `can`), so the check step reveals whether an address is on the list, behind the picture check and rate limits (`email-auth.js:264`, other reader).
- verified: `GET /api/admin/settings` shows the Google client id to any admin (not secret).
- suspected: the avatar loads the Google picture URL directly from `lh3.googleusercontent.com`-type hosts (`AccountMenu.jsx:23`, `referrerPolicy="no-referrer"`), a third-party image request on every private page; harmless but a tracking surface.

**(g) Every AI control, AI button and model picker in scope, and every settings or configuration screen** (this list feeds the plan to centralise settings)

AI controls:
1. `AiSettings` company select `#ai-company`, model select `#ai-model`, company chips, "Use <company>", "Back to <recommended>", "Refresh models", Test, Replace, Remove, "Save and use" key form, Fallback checkbox.
2. `AiSettings` free setup: NVIDIA key form `#nv-key`, `#nv-fallback`, `#ai-fallback-co`, `#ai-free-backup`, "Let the free models work on their own", "Choose the best again", "Replace the NVIDIA key".
3. `AiSettings` Live co-pilot: `#cp-model`, `#cp-gap`, `#cp-cap`, `#cp-refresh`, Save limits.
4. `AiSpend`: "Let the AI run on its own", opened-stock mode select, daily maximum, per-stock gap, "Also for stocks other people open".
5. `AiAsks`: "Allow once", "Not now" (superadmin).
6. `WhatsAppCard`: "Preview an update" (AI), AI advice inside updates.
7. Dashboard: AI credit tile in `Pulse` (links to the AI page), AI model tile (links to the AI page), `CustomizeCard` "AI briefing" check.
8. `ai/test` and `ai/models` are callable by any admin.

Settings and configuration screens (route or location; what it configures; who):
- `/vdesk/ai` AI model: default company and model, keys, fallback chain, free models, live co-pilot limits (view any admin, write superadmin).
- AI credit protection (inside the AI page): click-only rule and opened-stock read (view any, write superadmin).
- `/vdesk/email` E-mail and sign-in: SMTP, sign-in methods, public URL (superadmin).
- `/vdesk/google` Google OAuth id and secret (view any admin, write superadmin).
- `/vdesk/analytics` GA id (view any admin, write superadmin, no link).
- Setup (first run): Google credentials and GA id plus setup token.
- `/vdesk/admins` allow-list, roles, requests, unlock, force sign-out (superadmin; role changes owner).
- `/vdesk/account` own password, devices, activity (self).
- Dashboard: Zerodha accounts (superadmin per-person switch; others own Kite keys), Customize (own look, workspaces, Desk start, home sections), Settings and system tiles: Site health (read), Automation (read; "Look now"), Data and backups (recorder read; vault and backups superadmin), WhatsApp Trading, Telegram alerts (superadmin), Mandir (other scope).
- Header and menu: theme switch, hide-amounts switch, hover help (reader 10).
- Settings spread across at least eight screens with four different save patterns (instant save per control in `AiSettings` and `CustomizeCard`; one Save button in `EmailSettings`, `NotifyCard`, `WhatsAppCard`; blur-save inputs in `AiSpend`; confirm-first switches in `ZerodhaAccounts` and `AdminUsers`). A centralised screen will need to unify those save and error states and keep the owner, superadmin and admin guards from 4.4.

**(h) Features of doubtful value to a trader**
- `PersonalAccess` (empty), the three "Personal" tiles (Kundali, Expenses, Loans) on a trading dashboard, the Mandir tile and card, `LearningCard` outside links, the `shubh` header mantra: not trading tools.
- WhatsApp and Telegram cards are useful only if configured; WhatsApp trading by chat is a high-risk surface for little gain over the terminal (the PIN-and-code controls are on the server).
- Three entry buttons ("Open the terminal", "Research and forecasts", "Ask TradeAI") plus a tile for each (`TradeAiFeat`) and a Workspaces list: the same destinations are reachable four ways on one page.
- "Paper robot", "Autopilot proposals" and "likely trenders" cards show unproven model output with percentages; the page does say "learned" and "still learning" but shows a probability next to each name without its measured hit rate here.

## Could not read or did not fully read

All 33 named source files and all 23 test files were read in full. Not read: `home/Fold.jsx`, `home/FirstSight.jsx`, `home/TradingDays.jsx`, `home/RetroDays.jsx`, `stock/terminal/PageJumps.jsx`, `temple/TempleCard.jsx`, `clock/exchangeClock.js` (other readers); so I cannot say whether a closed `Fold` keeps its children mounted and polling. Server behaviour (lock rules, PIN rules, proof-of-work difficulty, AI ordering, what each reply contains) is stated only as the page text claims it; I read only the route guards by grep. No CSS was read.
