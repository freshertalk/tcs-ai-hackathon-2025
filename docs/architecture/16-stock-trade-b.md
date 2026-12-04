# 16 — Trade workspace, second half (`src/admin/stock/trade/`, files L–Z, the lower-case helpers, `__fixtures__`)

Reader 16. Scope: every `.jsx`/`.js` file in `src/admin/stock/trade/` whose name starts with an upper-case letter L to Z,
every lower-case `.js` file there, and the `__fixtures__` folder. All paths below are relative to the repository root
`d:\TCS_AI_Hackathon\tcs-ai-hackathon-2025`. "T/" is short for `src/admin/stock/trade/`.

## 1. Purpose

This half of the Trade workspace holds the browser code that lets the signed-in trader place orders and watch what the
account is doing. It also holds the research screens of the Stock Report: the single-stock research page, the Top 10 list
with the RSI watch, the live NIFTY 100 scanner, the set-up laboratory and the preparation report. Four further groups of
files belong here: the Journal's profit-and-loss screens (the Zerodha-style P&L figures, the day grid, the ledger of
"other credits and debits" and the Retrospective with its AI coach), the Positions page's panels and arithmetic, the
"collect your profit" rules, and the Console-file uploader. The centre of the area is `TradeContext.jsx`: one provider for
the whole Stock Report that owns the trading switch, the one shared order ticket and the server's trading event stream.
Almost every figure shown is computed on the server and only laid out here; the exceptions (position P&L, stop cover,
risk room, plan arithmetic) are listed in section 5, together with the server code that does the same sums.

## 2. File inventory

"T/" is `src/admin/stock/trade/`. Line counts from `wc -l`. "Importer" comes from Grep over `src` for
`from "./<name>"` and `trade/<name>`.

| File | Lines | Role | Key exports | Imported by |
| --- | --- | --- | --- | --- |
| T/TradeContext.jsx | 283 | Provider: status, switch, ticket host, trading SSE, live-book intake, follow-up stop bar, toast | `TradeContext`, `useTrade`, `TradeProvider`, `TradeButtons` | StockReport.jsx:35 (provider); `useTrade` in Advisor.jsx:20, EdgeCard.jsx:13, LiveBoard.jsx:14, Proposals.jsx:6, BottomNav.jsx:9, Palette.jsx:13, TopBar.jsx:15, Account.jsx; `TradeButtons` in StockView.jsx:22, Account.jsx, LiveScanner.jsx, PositionDesk.jsx |
| T/OrderTicket.jsx | 380 | The one order form, confirm step, pre-trade check, exit plan | default `OrderTicket` | TradeContext.jsx:13 only |
| T/liveBook.js | 57 | Module-level store of the streamed positions book | `bookStore`, `useLiveBook`, `pulseOf`, `withLivePnl`, `useLiveGoal` | StockReport.jsx:38, NowView.jsx:16, TopBar.jsx:22, Account.jsx:20, Journal.jsx:22, DailyGoal.jsx:13, CollectGuard.jsx:18, TradeContext.jsx:17 |
| T/tradeMath.js | 150 | Position, holding, total P&L; ticket validation; exit-plan numbers; stop ticket | `LIVE_STATUSES`, `CASH`, `positionPnl`, `positionDayChange`, `holdingNumbers`, `totals`, `newRef`, `ticketProblem`, `describe`, `planNumbers`, `sizeForRisk`, `stopTicket` | OrderTicket.jsx:18, TradeContext.jsx:16, Account.jsx:19, PositionDesk.jsx:20, positionMath.js:5, home/homeData.js:5 |
| T/tradeMath.test.js | 80 | Tests of the above | (tests) | jest |
| T/positionMath.js | 198 | Stop cover, book numbers, risk room, margin, order stats, holding insights, attention list | `posKey`, `openPnl`, `openPnlPct`, `protection`, `awayPct`, `orderAway`, `bookNumbers`, `roomToday`, `marginUse`, `minutesTo`, `orderStats`, `holdingInsights`, `attention` | Account.jsx:26, PositionDesk.jsx:21, home/homeData.js:6 |
| T/PositionDesk.jsx | 618 | Presentational panels of the Positions page | `useDayQuotes`, `useExitCoach`, `PositionGlance`, `Attention`, `PositionMonitor`, `OrderStats`, `HoldingGlance`, `MarginBar` | Account.jsx:25 only |
| T/PositionDesk.test.js | 84 | Tests of panels and positionMath | (tests) | jest |
| T/RiskGuard.jsx | 137 | Risk-guard card and rules form | default `RiskGuard` | Account.jsx:17 only |
| T/LiveScanner.jsx | 588 | Live NIFTY 100 scanner screen | `LiveScanner` | Research.jsx:18 |
| T/SetupLab.jsx | 147 | Set-up laboratory table and run button | `SetupLab` | Research.jsx:19 |
| T/TopPicks.jsx | 500 | Top 10 list and RSI watch | `TopPicks`, `RsiWatch` | Research.jsx:17 |
| T/TopPicks.test.js | 114 | Tests | (tests) | jest |
| T/Research.jsx | 555 | Research page shell, eight tabs, Preparation report | default `Research` | StockReport.jsx:29 |
| T/StockResearch.jsx | 1027 | One-stock research page, picker, chart, AI analyst | default `StockResearch`, `StockPicker`, `RecordDonut`, `Analyst` | Research.jsx:21; `Analyst` and `RecordDonut` also in review/DeskReview.jsx:9 |
| T/StockResearch.test.js | 82 | Test | (tests) | jest |
| T/Retrospective.jsx | 837 | Journal Retrospective: charts, AI coach, day table, print | default `Retrospective`, `OUTCOME_ORDER`, `RANGES`, `rangeOf` | Journal.jsx:26 |
| T/Retrospective.test.js | 103 | Tests (uses the fixture) | (tests) | jest |
| T/PnlReport.jsx | 246 | Zerodha-style P&L summary and per-symbol table | `kite`, `openPart`, `unrealisedOf`, `consoleView`, `PnlSummary`, `PnlBySymbol` | Journal.jsx:21 |
| T/PnlReport.test.js | 117 | Tests | (tests) | jest |
| T/PnlGrid.jsx | 461 | Year-of-days P&L grid | default `PnlGrid`, `longDay`, `monthBlocks`, `levelOf`, `scaleOf` | Journal.jsx:25 |
| T/PnlGrid.test.js | 117 | Tests | (tests) | jest |
| T/OtherLedger.jsx | 210 | Ledger of other credits and debits | default `OtherLedger`, `importSaid` | Journal.jsx:24, ConsoleMatch.jsx:14 (`importSaid`) |
| T/OtherLedger.test.js | 72 | Tests | (tests) | jest |
| T/collectRules.js | 50 | When to ask "collect your profit"; 24 sentences | `LINES`, `reasonOf`, `dueAgain` | CollectGuard.jsx:19, CollectGuard.test.js:5, home/RetroDays.jsx:13 (`LINES`) |
| T/consoleUpload.js | 19 | Chunked upload of a Console file | `CONSOLE_FILE`, `uploadConsoleFile` | OtherLedger.jsx:11, ConsoleMatch.jsx:13, ConsoleMatch.test.js:5 |
| T/__fixtures__/retro-sample.json | one line, 70 975 bytes | Made-up Retrospective answer for the test (the test's own comment says "made-up trades (scratch generator), not anyone's account", T/Retrospective.test.js:4) | (data) | T/Retrospective.test.js:4, :10 only |

The CSS files (`retrospective.css`, `pnl-report.css`, `pnl-grid.css`, `other-ledger.css`, `stock-research.css`, `trade.css`)
belong to reader 15.

## 3. How each feature works today

### 3.1 TradeContext.jsx — the shared trading state of the whole Stock Report

**Who gets it.** `TradeProvider` reads the signed-in user (`useAuth`). `owner` is true when `user.role === "superadmin"`;
`allowed` is true for the owner or for a user with `user.trader` set (a person the owner let use their own Zerodha account)
(T/TradeContext.jsx:27-29). When `allowed` is false the context value is `null` (T/TradeContext.jsx:186-204), so every
consumer must null-check, and `TradeButtons` draws nothing (T/TradeContext.jsx:268).

**What it holds** (T/TradeContext.jsx:30-37):

| State | Meaning |
| --- | --- |
| `status` | The answer of `GET /api/admin/trading/status` (switch, connection, limits). |
| `ticket` | The prefill of the one open order ticket, or `null`. |
| `version` | A counter that goes up whenever the account may have changed (an order was placed, an order update arrived). Consumers put it in effect dependency lists to re-read. |
| `toast` | `{ text, kind, at }`, cleared after 6000 ms (T/TradeContext.jsx:40-44). |
| `pulse` | `{ pnl, total, open, at, live }` from the live book. It is only replaced when the open-position count changes (T/TradeContext.jsx:74-78), so the context does not re-render on every price. |
| `follow` | An entry order placed with a planned stop: `{ orderId, entry, stop, target, filled }`. Drives the "Place the stop…" bar. |
| `goal`, `reloadGoal` | From `useDailyGoal` (DailyGoal.jsx, other reader), enabled when `allowed && connectedNow` (T/TradeContext.jsx:103). |

**The value handed to consumers** (T/TradeContext.jsx:189-203): `status`, `owner`, `enabled` (`status.enabled`),
`connected` (`status.connected`), `refresh`, `setSwitch`, `version`, `bump()`, `say(text, kind)`, `pulse`, `goal`,
`reloadGoal`, `openTicket(prefill)`.

**How it is refreshed.**

1. *Status poll.* `refresh()` calls `GET /api/admin/trading/status`; failures are swallowed and return `null`
   (T/TradeContext.jsx:47-55). It runs once on mount and then through `everyVisible(refresh, 20000, { topics: ["trading",
   "market"] })` (T/TradeContext.jsx:57-61). `everyVisible` (src/admin/visible.js:20-70) runs the function every `ms` while
   the tab is visible, runs it at once when the tab is shown again after a missed beat, and also runs it when the server
   publishes one of the named live topics over the shared SSE connection, at most once per 800 ms (src/admin/visible.js:13,
   39-53).
2. *Live book read.* When `allowed && status.connected`, `GET /api/admin/trading/live` is read at once (forced) on mount and
   whenever `version` changes, then every 15000 ms or on topics `trading`/`market` — but the timed read is skipped when a
   book arrived in the last 20000 ms (T/TradeContext.jsx:80-99). When not connected the pulse and the book store are set to
   `null` (T/TradeContext.jsx:81-85).
3. *The trading stream.* One `EventSource("/api/admin/trading/stream")` per provider (T/TradeContext.jsx:106-174) with six
   named events:
   - `book` → `takeBook` (stores the book in `bookStore`, T/TradeContext.jsx:110-116). The server pushes at most four a
     second (`EMIT_MS = 250`, server/trading/livebook.js:29).
   - `goal` → `pushGoal` (T/TradeContext.jsx:117-123).
   - `status` and `hello` → `setStatus(d.status)` (T/TradeContext.jsx:125-132, 151-158).
   - `notice` → a toast, and for `level === "danger"` a chime unless `localStorage["vpt.goal.mute"]` parses to true
     (T/TradeContext.jsx:134-149).
   - `order` → `version + 1`; the `follow` bar is marked filled on `COMPLETE` for the matching order id or dropped on
     `REJECTED`/`CANCELLED`; a toast for `COMPLETE` ("Filled: …"), `REJECTED` ("Rejected: … — message"), `CANCELLED`
     (T/TradeContext.jsx:159-172).
   Malformed JSON in any event is silently skipped. If `EventSource` is undefined the stream is not opened
   (T/TradeContext.jsx:107). Reconnection is the browser's built-in `EventSource` behaviour (inferred; no code here).

**The switch.** `setSwitch(on)` does `PUT /api/admin/trading/switch` with `{ on }`, stores the returned status and toasts
(T/TradeContext.jsx:176-184). It has no `try`; a failure rejects to the caller.

**The ticket and the follow-up stop.** `openTicket(prefill)` sets `ticket = { ...prefill, key: Date.now() }`
(T/TradeContext.jsx:202); the provider renders one `<OrderTicket key={ticket.key}>` with `enabled`, `connected` and
`limits = status.limits` (T/TradeContext.jsx:211-226). On `onPlaced(r, t, plan)` the ticket closes, `version` goes up, a
toast says "Order sent to Zerodha: … (order id). Check the Orders tab for its status.", and if the ticket carried a plan
with a stop, `follow` is set (T/TradeContext.jsx:219-224). The follow bar (T/TradeContext.jsx:227-257) shows "Entry sent."
or "Entry filled.", and a button "Place the stop…" that is disabled until `follow.filled`; pressing it opens a **new
ticket** built by `stopTicket(entry, stop)` (opposite side, same product and quantity, `SL-M`, trigger = stop,
T/tradeMath.js:139-150). A second button "It has filled" sets `filled` by hand (T/TradeContext.jsx:247-251). Nothing is
sent without the ticket's confirm step. The planned **target is only printed**; no target order is offered
(T/TradeContext.jsx:230-231). `follow` lives only in React state, so a page reload loses it (verified: no storage write in
the file).

**`TradeButtons`** (T/TradeContext.jsx:266-283): two buttons (Buy, Sell; "B"/"S" when `small`). Disabled when
`!t.enabled || !t.connected`, with the reason in the tooltip. A click calls `openTicket({ symbol, exchange, side, product,
quantity, price })`.

**Consumers** (Grep `useTrade\(|TradeProvider|TradeButtons` in `src`): `TradeProvider` wraps the Stock Report
(src/admin/stock/StockReport.jsx:376-380). `useTrade()` is read by StockReport.jsx:135,167; advisor/Advisor.jsx:65;
advisor/EdgeCard.jsx:58; analysis/LiveBoard.jsx:460; autopilot/Proposals.jsx:30; terminal/BottomNav.jsx:73;
terminal/Palette.jsx:18; terminal/TopBar.jsx:104,155; trade/Account.jsx:450. `TradeButtons` is drawn by
analyzer/StockView.jsx:257, trade/Account.jsx:717,782,807, trade/LiveScanner.jsx:189,574 and trade/PositionDesk.jsx:477.

### 3.2 liveBook.js — the streamed positions, kept outside the context

A module-level store: `current` plus a `Set` of subscribers (T/liveBook.js:10-24). `bookStore.set(next)` notifies all
subscribers unless `next === current`. Every pushed book is a fresh object from `JSON.parse`, so every push notifies
(inferred from T/TradeContext.jsx:112). `useLiveBook()` is `useSyncExternalStore` over it (T/liveBook.js:27-29).

- `pulseOf(book)` → `null` unless `book.available`; else `{ pnl: book.day, total: book.pnl, open: book.open,
  at: Date.parse(book.at) || Date.now(), live: Boolean(book.live && book.streaming) }` (T/liveBook.js:32-35). Note that
  "pnl" here is the day's mark-to-market (`book.day`), and `total` is the positions' whole P&L.
- `withLivePnl(goal, book)` → replaces the goal's `pnl` with `Math.round(book.day)`, `peak` with
  `max(goal.peak || 0, pnl)` and `progressPct` with `round(pnl / target × 100)` when `target > 0`
  (T/liveBook.js:42-52). `useLiveGoal(goal)` is the hook form (T/liveBook.js:55-57).

Subscribers (Grep `useLiveBook|useLiveGoal|bookStore`): StockReport.jsx:136; now/NowView.jsx:120; terminal/TopBar.jsx:157;
trade/Account.jsx:486; trade/Journal.jsx:514; trade/DailyGoal.jsx:88,160,302; trade/CollectGuard.jsx:83.

The module is a singleton per browser tab. `TradeProvider` is the only writer (T/TradeContext.jsx:71, 83).

### 3.3 OrderTicket.jsx — the one order form

**Fields** (state `t`, T/OrderTicket.jsx:29-41):

| Field | Control | Default |
| --- | --- | --- |
| `exchange` | Radio NSE/BSE for cash; fixed text for a derivative exchange (T/OrderTicket.jsx:152-162) | prefill or `"NSE"` |
| `symbol` | Text input, upper-cased and trimmed; shown **only when the prefill has no symbol** (T/OrderTicket.jsx:182-187) | prefill |
| `side` | A switch button in the header that flips BUY/SELL (T/OrderTicket.jsx:166-176) | prefill, else BUY |
| `product` | Radio: MIS + CNC for cash, MIS + NRML for derivatives (T/OrderTicket.jsx:188-195) | prefill, else NRML (derivative) or **MIS** (cash) |
| `quantity` | Number, min 1, step 1 | prefill or `"1"` |
| `price` | Number, step 0.05; disabled for MARKET and SL-M | prefill price |
| `trigger` | Number, step 0.05; enabled only for SL and SL-M | prefill trigger |
| `type` | Radio MARKET / LIMIT / SL / SL-M (T/OrderTicket.jsx:20-25, 210-217) | prefill type, else LIMIT when a price was prefilled, else MARKET |
| `validity` | Select DAY / IOC under "More options" | `"DAY"` |
| `protection` | "Market protection %", number step 0.5, enabled only for MARKET/SL-M | `""` (server default −1, server/trading/service.js:45, 628) |
| `variety` | Checkbox "After-market order (AMO)" → `"amo"` / `"regular"` | `"regular"` |

**The exit plan** (state `plan`, T/OrderTicket.jsx:42-48, 241-288): Stop, Target, Risk ₹. It is opened by the button "Plan
the exit: stop, target, size by risk" or when the prefill carries `plan`. It computes `planNumbers` and `sizeForRisk`
(section 5) and offers "Use N shares for ₹R" which writes the quantity (T/OrderTicket.jsx:279-283). The stop and target are
**not sent** with the order (T/OrderTicket.jsx:286); they travel to `onPlaced` as `planOut = { stop, target }` only when the
stop is positive and `planNumbers` reports no problem (T/OrderTicket.jsx:88, 128).

**Reads the ticket makes.**

- Last price: `GET /api/admin/market/quotes?symbols=<symbol>` once per symbol change, cash exchanges only, no refresh
  (T/OrderTicket.jsx:59-71). While typing a symbol by hand this fires on **every keystroke** (no debounce).
- Pre-trade check: `POST /api/admin/trading/preview` 350 ms after the ticket stops changing, with the order plus
  `refPrice` (the last price) (T/OrderTicket.jsx:91-116). It is skipped when the ticket has a local problem or Zerodha is
  not connected (T/OrderTicket.jsx:92). It shows margin needed, available, charges (T/OrderTicket.jsx:290-305), every failed
  check except the one with id `switch` (T/OrderTicket.jsx:117, 306-310) and the server's "nudges" (reminders that never
  block; built in server/trading/service.js:764-821).

**Validation in the browser** — `ticketProblem(t)` (T/tradeMath.js:64-81), checked in this order:

1. Symbol must match `/^[A-Z0-9][A-Z0-9&_.-]{0,39}$/` → "Enter a trading symbol."
2. Quantity must be an integer ≥ 1 → "Enter a whole number of shares (or units)."
3. CNC only on NSE/BSE; NRML never on NSE/BSE.
4. LIMIT and SL need `price > 0`; SL and SL-M need `trigger > 0`.
5. SL buy: trigger ≤ price. SL sell: trigger ≥ price.
6. MARKET / SL-M with a protection value: must be −1 or in (0, 100].

The same rules are repeated on the server in `TradingService._form` (server/trading/service.js:594-635), which also bounds
quantity at 1 000 000, checks the exchange list, the validity and the variety. The symbol regular expression is identical
(server/trading/service.js:39).

Other gates in the form: `blocked` when the switch is off or Zerodha is not connected (T/OrderTicket.jsx:84); the submit
button is disabled on `problem || blocked` (T/OrderTicket.jsx:364). A per-order limit warning (`value > limits.maxValue` or
`quantity > limits.maxQty`) is shown **only while there is no pre-trade check** and never disables the button
(T/OrderTicket.jsx:83, 318-321). A failed pre-trade check (for example not enough margin, or the risk guard would refuse)
is a warning only; it does **not** disable Buy/Sell or the confirm button (T/OrderTicket.jsx:306-310, 364, 368).

**What stands between a click and a real order** (in order):

1. A Buy/Sell button somewhere calls `openTicket` — it only opens the form (T/TradeContext.jsx:272). `TradeButtons` are
   inert while the switch is off or Zerodha is disconnected (T/TradeContext.jsx:269, 275-279).
2. Submit of the form (the Buy/Sell button, or Enter in a field) moves `step` from `"edit"` to `"confirm"` only when there
   is no `problem` and no `blocked` (T/OrderTicket.jsx:141-144).
3. The confirm step prints the order in words (`describe(t)`, T/tradeMath.js:84-88), the approximate value, margin,
   charges, failed checks, warn-level nudges, the plan, and "This sends a real order to your Zerodha account."
   (T/OrderTicket.jsx:325-357).
4. A click on "Yes, place buy/sell order" calls `send()` (T/OrderTicket.jsx:368-370). `send` sets `step = "sending"`,
   which disables that button and the Back button (T/OrderTicket.jsx:120, 368, 372).
5. `POST /api/admin/trading/orders` with body `{ ...t, quantity: Number, confirm: true, clientRef, refPrice }`; `price` is
   deleted unless LIMIT/SL, `trigger` unless SL/SL-M, `protection` when empty (T/OrderTicket.jsx:123-127).
6. On the server: the switch must be on (`_requireOn`, 423 `trading_off`), `confirm === true` or it is refused
   (`unconfirmed`), `_form` validates, `_once(clientRef)` de-duplicates, `_guard` applies the risk guard, `_limits` applies
   the per-order quantity/value limits (defaults 5000 shares, ₹500 000; server/trading/service.js:45), then Kite's place
   call (server/trading/service.js:823-833).

**Protection against a double click.** Two layers. (a) In the browser the button is disabled while `step === "sending"`
(T/OrderTicket.jsx:368). (b) Each ticket has one reference `ref = useRef(newRef())` (T/OrderTicket.jsx:54) — a
`crypto.randomUUID()` or the fallback `ref-<time base 36>-<8 random base-36 characters>` (T/tradeMath.js:54-58) — sent as
`clientRef`. The server runs one write once per reference and returns the first answer (with `repeated: true`) to a repeat
within two minutes (`REF_MS = 2 * 60000`, server/trading/service.js:44, 664-679); the reference must match
`/^[A-Za-z0-9_-]{8,64}$/` (server/trading/service.js:41). The ticket takes a **new** reference only after a refusal
(T/OrderTicket.jsx:131), mirroring the server, which forgets the reference of a failed write
(server/trading/service.js:676). Because each `openTicket` call remounts the ticket with a new `key`
(T/TradeContext.jsx:202, 213), every newly opened ticket also has a new reference. Note that `setStep("sending")` is a
React state update, so two click events dispatched within the same frame could both call `send()` before the re-render;
both would carry the same `clientRef`, so the server still places one order (inferred from the code paths above).

**How a broker error is shown.** There are two paths.

- *The request is refused* (validation, switch off, risk guard, per-order limit, Kite rejecting the call): `api()` throws,
  the ticket returns to the edit step and prints `e.message` in a red `role="alert"` paragraph at the bottom of the form
  (T/OrderTicket.jsx:129-134, 318-321). The text is the server's sentence unchanged.
- *The order is accepted by Zerodha and rejected later by the exchange or risk system*: the ticket has already closed. The
  rejection arrives as an `order` event on the trading stream and is shown as a toast "Rejected: SIDE QTY SYMBOL — message"
  for 6 seconds (T/TradeContext.jsx:165-168). After that it is visible only on the Orders tab (Account.jsx, other reader).

Escape closes the ticket (T/OrderTicket.jsx:75), as does a click on the backdrop (T/OrderTicket.jsx:138) — also during
`"sending"`, in which case the request continues and `onPlaced` still fires on success (inferred: `send` does not check
whether the component is still mounted).

### 3.4 tradeMath.js — arithmetic and checks

See section 5 for the formulas. Exports: `LIVE_STATUSES` (eight order states that count as "still working",
T/tradeMath.js:5; the identical set is `LIVE` in server/trading/service.js:42), `CASH` (`NSE`, `BSE`), `positionPnl`,
`positionDayChange`, `holdingNumbers`, `totals`, `newRef`, `ticketProblem`, `describe`, `planNumbers`, `sizeForRisk`,
`stopTicket`. All are pure except `newRef`.

### 3.5 positionMath.js — the Positions page's arithmetic

Pure functions over the positions, orders, trades, margins and risk rules the page already holds (T/positionMath.js:1-3).
Formulas are in section 5. Used by `Account.jsx` (T/Account.jsx:26), `PositionDesk.jsx` (T/PositionDesk.jsx:21) and the
home page (src/admin/home/homeData.js:6).

**How stops and targets are read.** `protection(p, orders)` (T/positionMath.js:32-44) looks **only at today's order book**:
orders whose status is in `LIVE_STATUSES`, with the same `symbol`, `exchange` and `product` as the position and on the
opposite side. A stop is such an order of type `SL` or `SL-M` with `trigger > 0`; a target is such an order of type
`LIMIT` with `price > 0`. The remaining quantity of each is `max(0, quantity − filled)`. Stops are sorted so the one the
price reaches first is first (highest trigger for a long, lowest for a short); targets likewise (lowest price for a long).
`state` is `"covered"` when the stops' remaining quantity ≥ the held quantity, `"partial"` when > 0, else `"none"`. Zerodha
GTT triggers are not in the order book and are **not** counted (T/positionMath.js:28, T/PositionDesk.jsx:135, 498). No
stop or target is stored by this application for a live position; when the order book has none, `PositionPanel` falls back
to the exit coach's `advice.stop` / `advice.target` and labels it "Coach stop · no order" (T/PositionDesk.jsx:419-420,
263-266).

### 3.6 PositionDesk.jsx — the Positions page's first-sight panels

The file exports presentational pieces that `Account.jsx` (other reader) composes (T/Account.jsx:25). It never posts.

- **`useDayQuotes(symbols, enabled)`** — `GET /api/admin/market/quotes?symbols=a,b,c`, at once and then every 10000 ms or
  on topic `market`; errors swallowed; result `d.quotes` keyed by symbol (T/PositionDesk.jsx:33-54).
- **`useExitCoach(enabled)`** — `GET /api/admin/flight`, at once and every 5000 ms or on topic `trading`; keeps the
  positions that have `advice`, keyed by `p.key` (`exchange:symbol:product`) (T/PositionDesk.jsx:57-77). The route is
  superadmin-only (server/app.js:1418).
- **`PositionGlance`** (T/PositionDesk.jsx:99-205) — six cells: Today's P&L (`dayPnl`, with Booked and Open from
  `bookNumbers`), Open positions (count, longs/shorts, winners/losers, long and short value, by product, closed today),
  Stop-loss cover (`covered of open`, names without a stop, "If the stops fill −₹giveBack"), Margin available (meter turns
  warn at ≥ 60 %, danger at ≥ 80 %), Today's limits (risk guard room; warn at ≥ 75 % of the loss limit used; the goal's
  target and progress), MIS square-off (the earliest square-off time among open MIS positions and the minutes left; red when
  ≤ 30 minutes). The component ticks its own clock with `useExchangeNow(15000)` (T/PositionDesk.jsx:100).
- **`Attention`** — the list from `attention()` (section 5), most urgent first, or "Nothing needs attention right now."
  when there are open positions and no items (T/PositionDesk.jsx:207-229).
- **`PositionMonitor` / `PositionPanel`** (T/PositionDesk.jsx:411-546) — one panel per open position, sorted by the absolute
  open P&L, largest first (T/PositionDesk.jsx:525). Each panel shows: side, symbol (a button that opens the Desk for NSE
  stocks), product, square-off clock for MIS, quantity @ average; LTP and the day's change; P&L (`positionPnl`), the
  percentage on entry (`openPnlPct`) and "booked" when `|pnl − open| ≥ 1`; an **Exit** button (calls `onExit(p, ltp)`,
  disabled when `!canTrade`) and `TradeButtons`. Under it: the exit coach strip (word, headline, reasons, exit pressure 0–100
  with warn ≥ 45 and danger ≥ 70, T/PositionDesk.jsx:328-346); the Protection box with a ladder (stop, entry, now, target
  on one line, padded 6 % of the span, T/PositionDesk.jsx:234-270) and the sentence "If the stop fills at X, this position's
  P&L would be …" computed with `positionPnl(p, stop.price)` (T/PositionDesk.jsx:493); a note when the coach's stop is
  tighter than the order's by more than 0.1 % of the stop price and still on the safe side of the price
  (T/PositionDesk.jsx:423, 503-507); and "Draft a stop order…" for the uncovered quantity, which opens an `SL-M` ticket with
  the coach's stop as trigger when there is one, else an empty trigger (T/PositionDesk.jsx:421-436, 508-512). Then "The
  stock today" (day range bar, VWAP and price against it, open, previous close, volume in Cr/L, waiting buy/sell share,
  circuit limits; T/PositionDesk.jsx:273-326) and "This trade · next 15 minutes" (the evidence reading for the position's
  side plus the coach's metrics: best so far, share given back with red at ≥ 40 %, minutes in the trade, RSI 1-minute, order
  book, Live Pulse; T/PositionDesk.jsx:348-409).
- **`OrderStats`, `HoldingGlance`, `MarginBar`** — one strip each for the Orders, Holdings and Funds tabs
  (T/PositionDesk.jsx:565-618). `HoldingGlance` flags the largest holding at ≥ 40 % of the portfolio's value.

**Where the live price comes from.** `priceOf(p)` and `quoteOf(symbol)` are passed in by `Account.jsx`
(T/PositionDesk.jsx:521); this file only applies the formulas. (How `Account.jsx` builds `priceOf` from the live book is in
the other reader's scope.)

### 3.7 RiskGuard.jsx — the risk guard card

Props: `trade` (the context value) and `version`. It reads `GET /api/admin/trading/risk` on mount, whenever `version`
changes, and every 15000 ms or on topic `trading` (T/RiskGuard.jsx:34-42). The answer has `config` (`enabled`, `dailyLoss`,
`profitLock`, `maxOrders`, `maxOpen`), `standing` (`dayPnl`, `ordersToday`, `openCount`, `room`, `locked`, `breach`) and
`lock` (`reason`, `at`, `kind`) (T/RiskGuard.jsx:61-63, 84, 95). All numbers on the gauges come from the server's
`standing()` (server/trading/risk.js:47-69): Daily loss (`max(0, −dayPnl)` of `dailyLoss`), Profit lock (`max(0, dayPnl)` of
`profitLock`), Orders today, Open positions. A gauge turns "warn" at ≥ 75 % (T/RiskGuard.jsx:14-16). The "Rules" button
opens a form (enabled, daily loss step 500, profit lock step 500, max orders, max open); Save does
`PUT /api/admin/trading/risk` with the form, then reloads, calls `trade.refresh()` and toasts "Risk rules saved."
(T/RiskGuard.jsx:44-58). A refusal (for example loosening while locked, HTTP 409 — server/test/trading.test.js:494-495)
shows the server's message in an `Alert`. When the guard is on but there is no `standing`, it says "Connect Zerodha to see
today's standing" (T/RiskGuard.jsx:105). Imported only by `Account.jsx` (T/Account.jsx:17).

### 3.8 Research.jsx — the Research workspace (page shell and the "Preparation" job)

**Tabs** (`PARTS`, T/Research.jsx:34-45), in this order, the first being the default: `stock` Stock research · `day` Stocks
of the Day · `prep` Preparation · `top` Top 10 & RSI watch · `scanner` Live scanner · `autopilot` Autopilot · `setups`
Set-ups · `records` How the forecasts did. The chosen tab is kept by `usePageTab("research", PART_IDS)`
(T/Research.jsx:278; storage key is in src/admin/ux/PageKit.jsx, other reader).

**Mounting.** `StockResearch` and `DayPicks` render only while their tab is selected (T/Research.jsx:374-375). Everything
else sits in one `<div hidden={part === "stock" || part === "day"}>` and each section in a `PagePart` (T/Research.jsx:377,
454-550). The file's own comment says these sections "stay mounted behind their tabs" (T/Research.jsx:31-33, 376), which
means `LiveScanner`, `TopPicks`, `RsiWatch`, `SetupLab`, `AutopilotPanel`, `IntradayResearch` and their timers run even
while the trader is on the Stock research tab (the `hidden` attribute hides, it does not unmount).

**The head bar** (T/Research.jsx:354-373): KPIs "Stocks of the day" (`n long · m short` from `useDayPicks`), "Calls (20
sessions)" (`record.total.winPct`% made money), "Watchlist" count, "Last report" time and phase, "Researching" (`done of
n`), "AI notes" ("on request" or "no key"). Refresh calls `load()`.

**The preparation job.**

- `GET /api/admin/ai/research` on mount → `{ configured, defaultPhase, watchlist, reports[], job }`; the newest report is
  then fetched with `GET /api/admin/ai/research/:id` (T/Research.jsx:282-308).
- "Research N stocks" → `POST /api/admin/ai/research` with `{ phase, symbols, news, world, useAi }` (T/Research.jsx:325-333).
  Options: phase Pre-market / Post-market; a checkbox per watchlist stock (all ticked at first); "AI notes" (on by default,
  disabled without a key); "Check company news" (a web search per company); "Refresh world brief". There is **no model
  picker**: the report prints `report.model` after the fact (T/Research.jsx:504).
- While `st.job` exists and has no `finishedAt`, the status is polled with `setInterval` every 2000 ms; on finish the
  report is opened and `job.error` shown (T/Research.jsx:311-323). This interval does not use `everyVisible`, so it also
  runs in a hidden tab.
- `useAiStatus()` overrides `configured` live (T/Research.jsx:269-270).
- The report view: the summary card (headline, market paragraph, "Clearest set-ups", "Leave alone", "First 30 minutes",
  caveat), failures, then one `StockNote` per stock (T/Research.jsx:498-549). A `StockNote` shows the bias and conviction,
  the `DirectionCard`, a collapsed "Next 5 and 15 minutes" block that mounts `ConsensusCard`, `HorizonCard`, `AheadCard`
  and `EvidenceCard` only when opened (the first stock's is open from the start, T/Research.jsx:98-109), a collapsed "AI
  Research — next trading day" block that mounts `AiBrain` with `only="research"` when opened (T/Research.jsx:246-254), key
  levels, if/then scenarios, the plan (long trigger, short trigger, invalidation, stand aside), a collapsed prose section
  and the data sheet (`Sheet`, T/Research.jsx:54-95).
- The text on the page says research "also runs by itself at 08:45 and 16:00 IST while Zerodha is connected"
  (T/Research.jsx:495); the schedule is server code (other reader) — unverified here.

Imported by src/admin/stock/StockReport.jsx:29.

### 3.9 LiveScanner.jsx — the live NIFTY 100 scanner

**Data.** Two sources merged by `newer(a, b)` on their `at` time (T/LiveScanner.jsx:51, 315): a pushed view from
`useScanFeed(true)` (src/admin/stock/analyzer/liveTicks, other reader) and a polled view from `GET /api/admin/scanner`. The
poll runs once on mount and then every 5000 ms or on topic `scanner`, but is skipped when a push arrived in the last
8000 ms (T/LiveScanner.jsx:318-336). The route is admin-level with a limit of 300 requests a minute (server/app.js:1610).

**What it shows.** A status pill (Live / Filling `seeded/size` / Closed / Off, T/LiveScanner.jsx:54-63); "N/size streaming
· read HH:MM"; the market tiles (market lean with score — the tooltip says NIFTY's own reading 60 % and breadth 40 %,
T/LiveScanner.jsx:405; SENSEX; NIFTY 50 last, change and next lean; breadth: advancing/declining, above VWAP, EMA up;
eligible count); the day's record line (calls, to target, to stop, hit %, average R, strong leans right %, last N sessions,
T/LiveScanner.jsx:286-303); the AI Engine's note when there is one; then:

- **Eligible picks** (`v.picks`) as cards: rank, symbol (opens the Desk), LONG/SHORT, last and change, the next-move lean
  with strength and horizon and usual range, a score bar (−100…+100) with "% agree", the plan (Entry, Stop with risk %,
  Target 1.5R, Target 2.5R), the next level against it with its distance in R, the set-ups that fired with their measured
  edge (a set-up with fewer than 30 trades is drawn neutral, T/LiveScanner.jsx:37-38), `KnowledgeChecks`, indicator chips,
  the AI's per-stock note (`keep === false` → "AI would skip"), the reasons for and against, and `TradeButtons` with product
  MIS (T/LiveScanner.jsx:106-193). A pick new to the list is highlighted for 6000 ms (T/LiveScanner.jsx:339-352).
- **Near misses** (`v.watch`): symbol, lean, score, first blocking rule (T/LiveScanner.jsx:460-477).
- **The board** (`v.board`, every stock): filter buttons Eligible / Leaning up / Leaning down / All with counts, a search
  box, and one row per stock — LTP, change, next lean, score, VWAP %, RSI, ADX, relative volume, status
  (T/LiveScanner.jsx:479-580). A row click opens `Detail`, which reads `GET /api/admin/scanner/stock/:symbol` at once and
  every 5000 ms or on topic `scanner` (T/LiveScanner.jsx:196-211) and shows 16 readings with each one's vote, the rules that
  block eligibility and today's calls for the stock.

**Chip colour thresholds in this file** (display only, T/LiveScanner.jsx:69-79): RSI ≥ 75 or ≤ 25 "warn", ≥ 55 up, ≤ 45
down; ADX ≥ 20 coloured by +DI vs −DI; relative volume ≥ 1.2 up, < 0.8 warn; book bids ≥ 55 % up, ≤ 45 % down; vote colour
> 0.1 up, < −0.1 down (T/LiveScanner.jsx:260). The eligibility rules themselves are the server's; the footer prints them
from `v.rules` with fallbacks 35 (minimum score), 65 % (agreement) and ADX 18 (T/LiveScanner.jsx:582).

**AI control.** "Ask the AI" (T/LiveScanner.jsx:394-398): shown only to the owner and only when `v.settings.aiReady`;
disabled while asking, while `v.aiBusy`, or with no picks. It does `POST /api/admin/scanner/ai` with **no body**
(T/LiveScanner.jsx:360-371); the server route is superadmin-only, limited to 10 per 10 minutes, and calls
`scanner.review("you asked")` (server/app.js:1612). No model choice is offered. The tooltip prints the day's automatic AI
count against its cap (`aiToday of aiDailyCap`).

**Failure and closed market.** With no view yet: "Connecting to the scanner…" or the error. When `v.state !== "live"` the
server's `reason` is printed (T/LiveScanner.jsx:400). A failed AI review prints "the desk's arithmetic stands"
(T/LiveScanner.jsx:447).

### 3.10 TopPicks.jsx — Top 10 and the RSI watch

**`TopPicks`** reads `GET /api/admin/picks` on mount and then through `everyVisible(load, ms, { topics: ["research",
"scanner"] })` with `ms` = 3000 while `v.running`, 60000 inside `marketHours()`, else 300000 (T/TopPicks.jsx:238-253).
`marketHours()` is Monday–Friday 08:30–15:50 IST by clock arithmetic, with no holiday check, and is evaluated only when the
effect re-runs (T/TopPicks.jsx:25-30, 250-253) — so a page opened before 08:30 keeps the 5-minute interval until `running`
flips (the live topics still wake it).

Between refreshes each row's price and change come from the tick stream: `useLivePrices(symbols)` and `liveRow(x, prices)`
(T/TopPicks.jsx:273-274; src/admin/live/prices, other reader).

Shown: the title ("for today's session" or "for the next session, <day>"), phase, time made, universe size; context chips
(world lean, NIFTY %, SENSEX %, tide, news mood, long/short counts); the AI's review paragraph with the model name `s.ai.by`
and what it left off; the table (#, rank move, stock, sector, side, score bar out of 99, last, plan sentence, why); a row
opens to reasons, what is against it, the AI's note, `KnowledgeChecks`, 18 data points (`DATA`, T/TopPicks.jsx:31-50), the
intraday plan with its rule's past record, and "Open on the desk"; "On deck" and "Left the list" chips; and the record of
the lists (sessions scored, hit rate open-to-close, average move, edge against the universe, longs/shorts, and which reasons
paid) (T/TopPicks.jsx:158-229, 276-401).

Owner controls (T/TopPicks.jsx:286-299): "↻ Refresh now" → `POST /api/admin/picks/refresh` (disabled while running or
disconnected; server limit 12 per 10 minutes, server/app.js:1588) and an **"AI review" select with two values, "On need" and
"Off"** → `PUT /api/admin/picks/settings` with `{ aiMode }`. This is an on/off mode, not a model picker.

**`RsiWatch`** reads `GET /api/admin/picks/rsi` at once and every 15000 ms while `r.preparing`, 60000 in market hours,
else 300000, or on topics `research`/`scanner` (T/TopPicks.jsx:407-419). Two tables, oversold (`RSI ≤ r.rule.low`) and
overbought (`RSI ≥ r.rule.high`): stock, last (live), today %, RSI with the previous value, average traded value in crore.
The header text states the rule as 14-day RSI ≤ 15 or ≥ 80 and ≥ ₹100 crore a day on a 20-day average, with "today's live
price as the newest bar" (T/TopPicks.jsx:476); the numbers in the table headings come from the server's `rule`. A row click
opens the stock on the Desk. Rows have `tabIndex` but no key handler (T/TopPicks.jsx:450).

### 3.11 SetupLab.jsx — set-ups measured on the desk's history

`GET /api/admin/setups` on mount, then every 3000 ms while `lab.running`, else every 300000 ms, or on topics
`scanner`/`research` (T/SetupLab.jsx:24-37). The answer is `{ lab, knowledge }` (server/app.js:2112). The table has one row
per set-up and side: trades, won %, average R after costs, cost in R, and the best time of day (the hour bucket with at
least 10 trades and the highest average R, T/SetupLab.jsx:114). A row with fewer than 30 trades is marked "too few" and its
average is not coloured (T/SetupLab.jsx:115-126). The owner's "Run now" does `POST /api/admin/setups/run` (no body;
server limit 4 per hour, server/app.js:2120) and follows `job.done/job.total`. A toggle shows `KnowledgeBase` (the desk's
knowledge base, src/admin/stock/engine, other reader). No AI call is made from this file.

### 3.12 PnlReport.jsx — the Journal's P&L in Zerodha's words

Pure helpers plus two components. All data arrive as props from `Journal.jsx` (other reader); this file makes no API call.

- `kite(x, {signed})` shortens a number the way Console does: ≥ 1e7 → `Cr`, ≥ 1e5 → `L`, ≥ 1e3 → `k`, two decimals with
  trailing zeros trimmed (T/PnlReport.jsx:22-31).
- `openPart(p)` — the unrealised part of one live position: the server's `unrealisedOpen` if present, else
  `quantity × (last − average) × multiplier` rounded to 2 decimals, else Kite's own `unrealised` (T/PnlReport.jsx:42-48).
  Closed positions give `null`. Reason (comment, T/PnlReport.jsx:59-62): Kite's `unrealised` field carries the whole P&L of
  an already-squared-off intraday position, so using it showed the day's booked profit as "Unrealised".
- `unrealisedOf({s, period, book, today})` — if the period reaches today (`period.toDay >= today`, today taken as IST by adding
  5.5 h to `Date.now()`, T/PnlReport.jsx:35) and the live book is `available`, sums `openPart` over the book's positions by
  symbol; "nothing is open" gives 0; otherwise 0 when the period's summary has no open count, else `null` with a reason
  (T/PnlReport.jsx:55-74).
- `consoleView(s, period)` — when the period includes today and today has closed trades, computes "as Console shows it until
  its overnight update" = the period minus today's trades, gross, charges and net (T/PnlReport.jsx:83-93). The page can toggle
  "Including today" / "As in Console" (T/PnlReport.jsx:145-152).
- `PnlSummary` draws five figures: Realised P&L (`gross`), Charges & taxes, Other credits & debits (`—` when none recorded),
  Net realised P&L (the server's `net`, which already includes other credits and debits), Unrealised P&L
  (T/PnlReport.jsx:115-128). The page does not add the figures itself; it prints `shown.net` (T/PnlReport.jsx:106).
- `PnlBySymbol` — sortable table (default Symbol ascending; numeric columns default to descending on first click), search box,
  "Download" button calling `onCsv(list)`; a symbol held open with nothing closed in the period still gets a row
  (T/PnlReport.jsx:171-246).

### 3.13 PnlGrid.jsx — a year of days at a glance

**Data.** `GET /api/admin/trading/journal/days?kind&side&setup&from&to` (T/PnlGrid.jsx:93-96), re-read on mount, when a filter or
range changes and whenever the parent's `refreshKey` changes (T/PnlGrid.jsx:106-108). The comment says the Journal's own read
runs every minute and whenever a trade is saved (T/PnlGrid.jsx:104-105); this file has no timer. A sequence counter drops
out-of-date answers (T/PnlGrid.jsx:94, 98). A failed read keeps the previous data and prints the message
(T/PnlGrid.jsx:100-102, 228).

**Layout.** `monthBlocks(from, to)` makes one block per month (guard of 48 months), each day placed by week column
`floor((day−1+lead)/7)` and weekday row (Sunday on top) (T/PnlGrid.jsx:36-61). The colour depth is `levelOf(v, scale)`:
ratio `|v|/scale` ≤ 0.25 → level 1, ≤ 0.5 → 2, ≤ 0.75 → 3, else 4; `scale` is the 95th percentile of the absolute non-zero
results (`abs[min(n−1, floor(n × 0.95))]`) so one huge day does not wash the rest out (T/PnlGrid.jsx:67-76). The user picks the
measure: "Realised" (before charges, Console's way) or "Net" (T/PnlGrid.jsx:205-212). Days entered by hand (`d.manual`) are
drawn apart and never mixed into Zerodha's totals. A click opens that day's trade table beneath (`sel.trips`), with Prev/Next
over days that have trades and an optional "Open this day" that calls `onOpenDay`. Keyboard: arrows move ±1 day (up/down) or
±7 days (left/right), Home/End jump to the range ends, Escape closes (T/PnlGrid.jsx:152-165). Times use `clock(ms)` = ms + 5.5 h
formatted `HH:MM` (T/PnlGrid.jsx:29). All dates are treated as UTC keys of calendar days, so there is no timezone drift.

### 3.14 OtherLedger.jsx — other credits and debits

Zerodha's API gives no ledger, so the panel takes entries from a Console ledger file or by hand (T/OtherLedger.jsx:1-5).
`other` (from the Journal's read) holds `entries`, `kinds`, `credits`, `debits`, `total`, `count`. The list is shown newest
first, 12 entries until "Show all" (T/OtherLedger.jsx:23, 41, 91).

- *Add by hand* → `POST /api/admin/trading/journal/other` with `{ date, kind, amount, note }`; a debit is sent as a negative
  number, a credit as positive; a non-positive or non-numeric amount is refused in the browser (T/OtherLedger.jsx:46-60). The
  date picker is capped at today (IST, T/OtherLedger.jsx:16, 177).
- *Remove* → a danger confirmation dialog first, then `DELETE /api/admin/trading/journal/other/:id` (T/OtherLedger.jsx:61-73).
- *Read Console ledger* → `uploadConsoleFile` (3.18); the server decides whether the file is a ledger or a tradebook and the
  panel says which (T/OtherLedger.jsx:74-88). `importSaid(r)` words the result, including what was left out as "not other"
  (T/OtherLedger.jsx:26-32).
- An entry flagged `covered` (a DP charge on a day whose trades already carry an estimated DP charge) is listed but not counted
  twice (T/OtherLedger.jsx:148, 154); the rule itself is on the server.
Each success calls `onChanged()` so the Journal re-reads.

### 3.15 Retrospective.jsx — the Journal's Retrospective and AI coach

**Data.** `GET /api/admin/analysis/retro?from&to` (superadmin route, limit 120 per minute, server/analysis/routes.js:45), read on
mount and whenever the range changes, then through `everyVisible(load, 60000, { topics: ["analysis", "trading"] })`
(T/Retrospective.jsx:506-518). While `ai.running` it also runs `setInterval(load, 8000)` (T/Retrospective.jsx:520-525; this
timer ignores tab visibility). Sequence counter `seq` drops stale answers.

**Range.** Chips Last 30 days / 90 days / This FY / All time / Custom; default 90 days; the choice is kept in
`localStorage["vpt.retro.range"]` (T/Retrospective.jsx:490-497, 530). `rangeOf`: 30 → today−30; 90 → today−90; `fy` → 1 April
of the current Indian financial year (T/Retrospective.jsx:26); `all` → no bounds; custom → picked dates. "Today" is
`istToday()` = Date.now() + 5.5 h (T/Retrospective.jsx:24), recomputed on each render.

**What it shows.** Six KPIs (days·trades, "on offer at the best", booked, left on the table, winners turned losers, repeated
mistakes); an SVG "on offer vs booked" bar chart of the last 40 days (T/Retrospective.jsx:72, bars 26 px apart); an outcome
donut (eight outcomes in a fixed order, `OUTCOME_ORDER`, T/Retrospective.jsx:31); bars for mistakes that repeat, by weekday,
event days vs plain days, and by hour of exit; the AI coach; and the "Day by day" table with filters (All, Repeated mistakes,
Red days, Kept under 40 %, Event days; the thresholds are `capture < 40`, T/Retrospective.jsx:544), pages of 10/20/50/100
(`localStorage["vpt.retro.perPage"]`), expandable day rows listing each trade's best moment, booked result and habit
("nth time"), and Print / Save PDF of exactly the page and filter shown (via `DayPrint`, other reader).
All the arithmetic (peak, capture %, left, least loss, habits) is the server's: `server/analysis/retro-days.js` (named in the
file header, T/Retrospective.jsx:6). The browser only draws.

**The AI coach** (`Coach`, T/Retrospective.jsx:218-364). The server sends `ai.choices` = `{ companies: [{ id, name, free,
model, models[] }], free, setup }`, the last review `ai.review`, `ai.by` (company, model, free, auto), `ai.running`,
`ai.current`, `ai.error`. Controls: a Company select (each option marked "(free)" or "(paid)"), a Model select, and one button.
The company defaults to the free one (`choices.free`), else the first; changing the company resets the model to that
company's default. The button reads "Review again (free)" for a free company and "Review with this model (paid)" otherwise,
and calls `POST /api/admin/analysis/retro/ai` with `{ from, to, provider, model }` (T/Retrospective.jsx:229-241;
server: superadmin, 20 per hour, server/analysis/routes.js:46). **There is no confirmation dialog before a paid press** — the
button label and the pill are the only warning. Without any configured company the text "Add your free NVIDIA key on the AI
page" is shown. A review written on earlier figures shows "a new free one is on its way" (`!ai.current`); the free review is
produced by the server by itself (the label "by itself", `ai.by.auto`).

### 3.16 StockResearch.jsx — research one stock

**Picking.** `StockPicker` searches Zerodha's NSE list: `GET /api/admin/market/search?q=` 180 ms after typing stops, with a
sequence counter; keyboard up/down/Enter/Escape; plus a watchlist select (T/StockResearch.jsx:50-135). The choice is saved in
`localStorage["vpt.research.symbol"]` and the eight latest in `localStorage["vpt.research.recent"]`
(T/StockResearch.jsx:31-32, 496-503).

**Reads once a symbol is chosen** (T/StockResearch.jsx:520-540):

| Call | When |
| --- | --- |
| `GET /api/admin/market/dossier/:symbol` | at once; then every 30 000 ms or topic `market` (`everyVisible`); also on the Refresh button |
| `GET /api/admin/research/stock/:symbol` (events, your record, AI review) | at once; every 60 000 ms or topics `research`/`expiry`; every 8000 ms while `ai.running` (a plain `setInterval`, T/StockResearch.jsx:543-547) |
| `GET /api/admin/market/candles/:symbol?interval=day&days=1900` | once per symbol |
| `GET /api/admin/market/edge/:symbol` | once per symbol |

Everything else is drawn from the dossier answer: head (price, change = last − previous close, day range, 52-week range,
circuit band, open, VWAP only if > 0, volume in Cr/L/K), six first-sight tiles (multi-timeframe verdict and conviction, live
call, daily reading and score, "Advisor odds" = best of the measured odds with grade and "not proven" for grade C, trend by
timeframe, news tone), intraday plan (entry, stop, targets for long and short), key-level ladder with touches, moving averages,
a daily price chart (spans 1M=22, 3M=66, 6M=130, 1Y=252, 5Y=1260 bars; default 1Y; SVG with crosshair, levels drawn as lines,
T/StockResearch.jsx:172-266), four meters (RSI 14 with zones 30/70, Stochastic %K 20/80, ADX scaled to 60 with a zone from 25,
Bollinger %B 0.05/0.95), returns against the NIFTY (1D, 1W, 1M, 3M, 6M, 1Y, YTD), order flow (buyers vs sellers waiting as a
donut), delivery and futures, patterns, "the market around it" (tide, India VIX, overseas cues), the AI analyst, "Your record on
<symbol>" (replayed trades, donut of outcomes, repeated habits, the latest 15 trades), news (8 items, links opened in a new tab
with `rel="noopener noreferrer"`, T/StockResearch.jsx:1000), and two collapsed `More` blocks that mount the forecast cards
(`ConsensusCard`, `HorizonCard`, `AheadCard`, `EvidenceCard`) and `AiBrain only="research"` only once opened
(T/StockResearch.jsx:475-483, 1012-1020). The indicator values themselves come from the server dossier
(`server/dossier.js`, other reader); none is calculated in this file.

**The AI analyst** (`Analyst`, T/StockResearch.jsx:328-472) is a copy of the Retrospective coach with the same company and
model selects and a button "Analyse again (free)" / "Analyse with this model (paid)", posting
`POST /api/admin/research/stock/:symbol/ai` with `{ provider, model }`. The server route is `requireAdmin` (not superadmin) with
a limit of 20 per hour (server/app.js:1971). The output is a stance (with conviction), summary, long/short/stand-aside plan,
levels, event days, "your record", risks and a checklist; it ends with "not financial advice and not a promise". No confirmation
before a paid press here either.

### 3.17 collectRules.js — "collect your profit" rules

`reasonOf(g)` takes the daily-goal object `g` and returns the reason to ask, or `null` (T/collectRules.js:31-39), tested in
this order: nothing if the goal is unavailable, disabled or `done`; `"pledge"` if `g.pledge` is set and `g.pnl <= g.pledge`;
`"red"` if `g.protecting` and `pnl <= 0`; `"giveback"` if `protecting`, `floor` set and `0 < pnl < floor`; `"target"` if
`pnl > 0` and `pnl >= g.target`; `"collect"` if `pnl > 0` and `pnl >= g.collectFrom`. `dueAgain(put, g, reason, now)` decides
whether a question the trader put aside is due again: true when there is no stored answer, it was for another day or reason,
its `until` time passed, profit has grown by at least `max(500, 0.5 × collectFrom)` since it was put aside, or the profit
has fallen to 75 % or less of the amount at that time (T/collectRules.js:45-50). `LINES` is an array of 24 fixed sentences
shown with the prompt. Used by `CollectGuard.jsx` (other reader). The profit-protection figures (`pledge`, `floor`, `target`,
`collectFrom`) are not computed here.

### 3.18 consoleUpload.js

`uploadConsoleFile(file, onPct)` first `POST /api/admin/trading/journal/upload` with `{ name, size }`, which returns an id and a
`partSize`; then `PUT /api/admin/trading/journal/upload/:id/:k` for each slice of `partSize` bytes with a raw `fetch`
(headers `X-Requested-With: vpt`, `Content-Type: application/octet-stream`, `credentials: "same-origin"`), reporting
percentage after each part; finally `POST …/:id/finish-console` with `{}` (T/consoleUpload.js:7-19). A failed part throws the
server's message or "The upload failed (status)". There is no retry and no resume. `CONSOLE_FILE` accepts `.csv`, `.xlsx`,
`.txt`.

### 3.19 Tests and fixture

Jest tests beside the components cover: tradeMath (P&L, holdings, totals, ticket problems, confirmation line, plan, sizing,
stop ticket; T/tradeMath.test.js:5-80); PositionDesk and positionMath (stop cover, headline numbers, limits, attention order,
a drafted stop never sent, buttons greyed when trading is off; T/PositionDesk.test.js:19-80); PnlReport (short figures, five
figures, unrealised rules, per-symbol columns, a squared-off position is not unrealised, "as in Console", other credits;
T/PnlReport.test.js:12-106); PnlGrid (month layout, colour levels, hover/click, keyboard, failure; T/PnlGrid.test.js:34-111);
OtherLedger (totals, entry signs, removal, import wording; T/OtherLedger.test.js:24-68); Retrospective (ranges, figures, "a
paid model runs only on a press", pages and print; T/Retrospective.test.js:21-65); StockResearch (nothing read until a stock is
picked; T/StockResearch.test.js:51); TopPicks (ranking, RSI watch rules; T/TopPicks.test.js:66-101). There are no tests in this
scope for `TradeContext.jsx`, `OrderTicket.jsx`, `liveBook.js`, `LiveScanner.jsx`, `Research.jsx`, `RiskGuard.jsx`,
`SetupLab.jsx`, `collectRules.js` (its test is `CollectGuard.test.js`, other reader) or `consoleUpload.js` (tested through
`ConsoleMatch.test.js`) — verified by listing the folder. The fixture is one JSON line of invented trades used only by the
Retrospective test.

## 4. Interfaces

### 4.1 Front-end routes, pages and tabs

This scope has no route of its own. Its screens are mounted inside the Stock Report (`src/admin/stock/StockReport.jsx`):
`TradeProvider` wraps the report (StockReport.jsx:376-380); `Research` is one of its workspaces (StockReport.jsx:29); the
Journal (`Journal.jsx:21-26`, other reader) hosts `PnlSummary`, `PnlBySymbol`, `PnlGrid`, `OtherLedger` and `Retrospective`;
`Account.jsx` (Positions & orders) hosts `PositionDesk` parts and `RiskGuard`. Research tabs, in order: Stock research, Stocks of
the Day, Preparation, Top 10 & RSI watch, Live scanner, Autopilot, Set-ups, How the forecasts did (T/Research.jsx:34-45).

### 4.2 Component tree (this scope)

`TradeProvider` → `OrderTicket` (one at a time), follow-up stop bar, `SoftToast`; consumers call `useTrade()` and render
`TradeButtons`. `Research` → `StockResearch` (→ `StockPicker`, `PriceChart`, `Analyst`, `RecordDonut`, `More` → forecast cards,
`AiBrain`) | `DayPicks` | Preparation (`StockNote` → cards) | `TopPicks`, `RsiWatch` | `LiveScanner` (→ `Detail`) |
`AutopilotPanel` | `SetupLab` (→ `KnowledgeBase`) | `IntradayResearch`. `Journal` → `PnlSummary`, `PnlBySymbol`, `PnlGrid`,
`OtherLedger`, `Retrospective` (→ `OfferChart`, `Donut`, `Bars`, `Coach`, `DayRow`, `DayPrint`). `Account` → `PositionGlance`,
`Attention`, `PositionMonitor` → `PositionPanel`, `OrderStats`, `HoldingGlance`, `MarginBar`, `RiskGuard`.

### 4.3 State: contexts, hooks, storage

- `TradeContext` value (3.1); `useTrade()`; module store `bookStore` (3.2).
- `localStorage`: `vpt.retro.range`, `vpt.retro.perPage` (Retrospective), `vpt.research.symbol`, `vpt.research.recent`
  (StockResearch), `vpt.goal.mute` (read only, TradeContext.jsx:141). The Research tab choice is kept by `usePageTab("research")`
  (key defined in `ux/PageKit.jsx`, other reader). No `sessionStorage` is used in this scope (Grep).

### 4.4 API calls, triggers and intervals (every poller)

| Call | Component | Trigger | Interval / topic |
| --- | --- | --- | --- |
| GET `/api/admin/trading/status` | TradeContext:47 | mount | 20 000 ms, topics `trading`,`market` |
| GET `/api/admin/trading/live` | TradeContext:89 | mount, `version` change | 15 000 ms, topics `trading`,`market`; timed read skipped if a book arrived < 20 000 ms ago |
| SSE `/api/admin/trading/stream` | TradeContext:108 | mount | events `book` (≤ 4/s server side), `goal`, `status`, `hello`, `notice`, `order` |
| PUT `/api/admin/trading/switch` | TradeContext:178 | switch toggled | once |
| GET `/api/admin/market/quotes?symbols=` | OrderTicket:62 | symbol change (every keystroke when typing a symbol) | once per symbol |
| POST `/api/admin/trading/preview` | OrderTicket:108 | 350 ms after ticket stops changing | debounced |
| POST `/api/admin/trading/orders` | OrderTicket:127 | "Yes, place … order" | once per click |
| GET `/api/admin/market/quotes` | PositionDesk:43 | mount | 10 000 ms, topic `market` |
| GET `/api/admin/flight` | PositionDesk:66 | mount | 5000 ms, topic `trading` |
| GET/PUT `/api/admin/trading/risk` | RiskGuard:35, 49 | mount, `version`; Save | 15 000 ms, topic `trading` |
| GET `/api/admin/scanner` | LiveScanner:326 | mount | 5000 ms, topic `scanner`; skipped within 8000 ms of a push |
| GET `/api/admin/scanner/stock/:symbol` | LiveScanner:202 | row opened | 5000 ms, topic `scanner` |
| POST `/api/admin/scanner/ai` | LiveScanner:364 | "Ask the AI" | once |
| GET `/api/admin/picks` | TopPicks:239 | mount | 3000 ms while running, 60 000 ms in `marketHours()`, else 300 000 ms; topics `research`,`scanner` |
| POST `/api/admin/picks/refresh`, PUT `/api/admin/picks/settings` | TopPicks:257, 265 | owner buttons | once |
| GET `/api/admin/picks/rsi` | TopPicks:410 | mount | 15 000 ms while preparing, 60 000 in hours, else 300 000 |
| GET `/api/admin/setups`, POST `…/setups/run` | SetupLab:27, 42 | mount; Run now | 3000 ms while running else 300 000 ms; topics `scanner`,`research` |
| GET `/api/admin/ai/research`, GET `…/:id`, POST | Research:284-333 | mount, press | `setInterval` 2000 ms while a job is unfinished |
| the five StockResearch calls | StockResearch | 3.16 | 30 000 / 60 000 / 8000 ms |
| GET `/api/admin/analysis/retro`, POST `…/retro/ai` | Retrospective | mount, range, press | 60 000 ms + topics `analysis`,`trading`; 8000 ms while the AI runs |
| GET `/api/admin/trading/journal/days` | PnlGrid:96 | mount, filter, `refreshKey` | none of its own |
| POST/DELETE `/api/admin/trading/journal/other…`, upload routes | OtherLedger, consoleUpload | user action | none |
| GET `/api/admin/market/search?q=` | StockPicker:64 | typing | 180 ms debounce |

`everyVisible(fn, ms, {topics})` (src/admin/visible.js:20-70) runs on a timer only while the tab is visible and also when a
live topic arrives (at most once per 800 ms). The `setInterval` pollers (Research 2000 ms, Retrospective 8000 ms,
StockResearch 8000 ms) do not use it.

### 4.5 Server-side interfaces

Not in scope. For orientation, the routes called from here are guarded as follows: scanner reads `requireAdmin`
(server/app.js:1610-1611), scanner AI and picks refresh/settings and setups run `requireSuper` with limits 10/10 min, 12/10 min,
30/10 min, 4/hour (app.js:1588-1592, 1612, 2120); `/api/admin/flight` `requireSuper` (app.js:1418); retro read and AI
`requireSuper` (server/analysis/routes.js:45-46); stock research and its AI `requireAdmin` (app.js:1970-1971).

## 5. Calculations, indicators, signals, scores and predictions

### 5.1 Formulae in the browser, and whether the server does the same

| Quantity | Browser formula | Server counterpart |
| --- | --- | --- |
| Position P&L at price `L` | `sellValue − buyValue + quantity × L × (multiplier or 1)`; if `L` is not finite, the position's `pnl` (T/tradeMath.js:14-17) | The same: `reprice` in `server/trading/livebook.js:43-57` (P&L = sell − buy + qty × price × mult; falls back to base `pnl` plus qty × mult × price move) |
| Day change of a position | `(L − close)/close × 100`, null if `close` is 0/missing (T/tradeMath.js:20-23) | not found |
| Open (unrealised) P&L of one position | `quantity × (L − average) × mult`; 0 if closed or no average (T/positionMath.js:15-18); `openPart` in T/PnlReport.jsx:42-48 is a third copy | `openUnrealised` in server/trading/livebook.js:68-76 (same formula; falls back to Kite's `unrealised`) |
| P&L on entry % | `(L − avg)/avg × 100 × sign(quantity)` (T/positionMath.js:21-24) | not found |
| Holding | `qty = quantity + t1`; `invested = qty × average`; `current = qty × price`; `pnl = current − invested`; `pnlPct = pnl/invested × 100`; `dayPct = (price − close)/close × 100` (T/tradeMath.js:25-31) | not found |
| Totals | sum of `positionPnl` over positions; open = count of non-zero quantities; holdings' invested, current, day = `qty × (price − close)` (T/tradeMath.js:34-51) | `totals(rows)` in livebook.js:76-95 sums `m2m` for the day figure and `pnl` for the total |
| Day's P&L shown in the top bar | not computed: `pulse.pnl = book.day` | `day` = sum of position `m2m` (mark-to-market) (livebook.js:82); `total` = sum of `pnl` (livebook.js:83). These two differ for positions carried from an earlier day |
| Goal progress | `pnl = round(book.day)`; `peak = max(goal.peak, pnl)`; `progressPct = round(pnl/target × 100)` (T/liveBook.js:42-52) | the goal object on the server (other reader); the browser overwrites its `pnl` with the book's |
| Ticket validity | six checks in 3.3 (T/tradeMath.js:64-81) | `TradingService._form` (server/trading/service.js:594-635), same rules, adds quantity ≤ 1 000 000 |
| Plan numbers | long: risk/share = `entry − stop`; short: `stop − entry`; `risk = round2(d × qty)`; reward = `round2(gain × qty)`; `rr = round2(gain/risk-per-share)`; a level on the wrong side gives a sentence (T/tradeMath.js:100-125) | none; the stop and target are never sent |
| Size for risk | `floor(risk/|entry − stop| + 1e-9)`, 0 if any input is non-positive (T/tradeMath.js:128-132) | none |
| Stop ticket | opposite side, same product and quantity, `SL-M`, trigger = stop, exchange default NSE (T/tradeMath.js:139-150) | the order goes through the normal order route |
| Stop cover | stops = live-status orders on the opposite side, same symbol/exchange/product, type SL/SL-M with `trigger > 0`; remaining = `max(0, quantity − filled)`; state covered if stops' remaining ≥ held, partial if > 0 (T/positionMath.js:32-44) | none (GTTs are not counted by either, T/positionMath.js:28) |
| "Give back if stops fill" | for each stop in order: `q = min(remaining, stopQty)`; `max(0, (last − stopPrice) × sign) × q × mult`, summed (T/positionMath.js:69-79) | none |
| Risk room today | loss room `max(0, dailyLoss + min(0, dayPnl))`; loss used % = `min(100, max(0,−dayPnl)/dailyLoss × 100)`; orders room = `maxOrders − count(COMPLETE orders in the page's order book)`; open room = `maxOpen − distinct open exchange:symbol` (T/positionMath.js:104-119); the profit lock is ignored | `standing()` in server/trading/risk.js:47-69: same loss room formula; adds a profit room `profitLock − max(0, dayPnl)`; counts `ordersToday` and `openSymbols` itself. The server value is what is enforced and what `RiskGuard.jsx` shows |
| Margin use | `used = max(0, equity.used.debits)`, `free = max(0, equity.net)`, `pct = used/(used+free) × 100` (T/positionMath.js:122-128) | none |
| Minutes to square-off | `min − (IST hour × 60 + minute)` of `now + 5.5 h`, null on Saturday/Sunday; no holiday calendar (T/positionMath.js:131-136) | session times table in server/market/session.js (other reader) |
| Order stats | counts by status; buy/sell values = Σ quantity × price over fills (T/positionMath.js:139-154) | none |
| Holding insights | best/worst by day and by total %, in profit/loss counts, biggest holding share (T/positionMath.js:157-174); the PositionDesk flag is share ≥ 40 % | none |
| Attention list | exit-coach "exit-now" → danger, "book-part" → warn; MIS with ≤ 30 minutes left → warn, ≤ 10 → danger; no stop → danger; partial stop → warn; locked → danger; loss used ≥ 75 % → warn; margin ≥ 80 % → warn; rejected orders → warn; sorted danger first (T/positionMath.js:181-198) | none |
| Exit pressure colours (display) | warn ≥ 45, danger ≥ 70; give-back red ≥ 40 % (T/PositionDesk.jsx:328-346, 348-409) | pressure is the server's (`/api/admin/flight`) |
| Day-colour depth, P&L grid | `levelOf`/`scaleOf` in 3.13 | none |
| Realised/charges/net | not computed; shown as sent. Net = Realised − Charges + Other credits/debits (comment, T/PnlReport.jsx:14) | server/trading/journal.js (applyOther) |

So the browser repeats three computations the server also performs: position P&L (tradeMath ↔ livebook `reprice`),
open P&L (three browser copies and one server copy) and risk room (positionMath `roomToday` ↔ risk.js `standing`). Where
they differ, the server's number is the enforced one.

### 5.2 Scores and predictions drawn here but not computed here

The scanner's score (−100…+100), "% agree", next-move lean, eligibility rules and plan levels; the Top 10 score out of 99; the
RSI watch (14-day RSI ≤ 15 or ≥ 80 with ≥ ₹100 crore a day over 20 days, as the screen's own text says, T/TopPicks.jsx:476);
the set-up edge in R after costs; the Retrospective's peak, capture and habit counts; the stock dossier's verdict, conviction,
daily score, indicators and the advisor odds. All are server outputs; accuracy and back-testing live in other readers' scopes.
The browser applies only display thresholds: set-ups with fewer than 30 trades drawn neutral (T/LiveScanner.jsx:37-38,
T/SetupLab.jsx:115); best hour needs ≥ 10 trades (T/SetupLab.jsx:114); LiveScanner chip colours (3.9).

### 5.3 Determinism, time zone, look-ahead and session handling

- `Date.now()` is used for: ticket key (`openTicket`), toast stamps, order references (fallback only: `Math.random` appears in
  `newRef` only when `crypto.randomUUID` is missing, T/tradeMath.js:57), "today" in IST (`+ 5.5 h`) in PnlReport, OtherLedger,
  Retrospective, and `marketHours()` in TopPicks. IST is applied by adding a fixed 5.5 hours to the browser clock and reading
  the UTC fields (T/positionMath.js:10, 133; T/TopPicks.jsx:26). This depends on the browser's clock being right; the app
  has an exchange clock (`useExchangeNow`, src/admin/clock) which only `PositionDesk.jsx:100` uses in this scope.
- `marketHours()` (Mon–Fri 08:30–15:50) has no holiday list and does not know the 15:12/15:15 MIS and closing-auction times
  (T/TopPicks.jsx:25-30). It only chooses a polling interval, so the effect of an error is a slower or faster poll.
- `minutesTo` has no holiday awareness: on an exchange holiday that falls on a weekday it will still count down to
  square-off (T/positionMath.js:131-136). The Attention list could then warn about a MIS square-off on a closed day only if
  a MIS position exists, which cannot be opened on a holiday, so the practical effect is small (inferred).
- Look-ahead and survivorship: nothing in this scope fits a model or back-tests. The Retrospective's "best moment" is, by
  design, hindsight (the maximum while held) and is labelled as such; the page says "not a forecast".
- Floating point: money is rounded to 2 decimals in `planNumbers` and `PnlReport.openPart`; `sizeForRisk` adds 1e-9 before
  `floor` to avoid 4.999999 → 4.
- Ordering: `PositionMonitor` sorts panels by absolute open P&L, ties in array order; `protection` sorts stops by trigger.

## 6. External dependencies

- npm packages imported directly in this scope: `react` only (`useSyncExternalStore`, hooks, `createContext`). Print and PDF
  (`jspdf`/`html2canvas`, if used) are inside `DayPrint.jsx`, which belongs to reader 15.
- Project modules: `../../api`, `../../auth`, `../../visible`, `../../live` (via `visible.js`), `../../ui` (`Alert`),
  `../../dialog/DialogProvider`, `../../DatePicker`, `../../SoftToast`, `../../ux/snack`, `../../ux/Skeleton`,
  `../../clock/exchangeClock`, `../analyzer/format`, `../analyzer/*Card`, `AiBrain`.
- Third-party endpoints: none called by the browser code in this scope. All traffic goes to this application's `/api/admin/…`
  routes. News links in StockResearch point to whatever source the server collected; they open in a new tab.
- Environment variables: none are read in this scope (a browser bundle; no `process.env` reference in these files — Grep).

## 7. Observations for later phases

Tags: verified = read in the code; suspected = inferred.

**(a) Dead or unused code, duplicated lists**

1. verified — `OUTCOME_ORDER` is exported from `T/Retrospective.jsx:31` but `StockResearch.jsx:295` defines the same eight ids
   again; the `RecordDonut` (T/StockResearch.jsx:296-325) and `Donut` (T/Retrospective.jsx:133-193) are near-copies.
2. verified — `RANGES` is exported (T/Retrospective.jsx:33) and used by `rangeOf` and the test only; no other importer
   (Grep `RANGES` in src).
3. suspected — `OtherLedger.jsx:76` repeats the regular expression `CONSOLE_FILE` from `consoleUpload.js:5` instead of importing it.

**(b) Duplicated logic**

1. verified — open (unrealised) P&L: T/positionMath.js:15-18, T/PnlReport.jsx:42-48 and server/trading/livebook.js:68-76.
2. verified — position P&L: T/tradeMath.js:14-17 and server/trading/livebook.js:43-57.
3. verified — risk room: T/positionMath.js:104-119 and server/trading/risk.js:47-69 (the browser omits the profit-lock room and counts
   orders from the page's order book rather than the server's `ordersToday`).
4. verified — ticket validation in `ticketProblem` (T/tradeMath.js:64-81) and server `_form` (service.js:594-635); drift would let the browser
   accept an order the server refuses (harmless) or the reverse (the server wins).
5. verified — small helpers copied into many files: `fin`, `tone`, `istToday`, `ordinal` (Retrospective.jsx:19 and StockResearch.jsx:24), `signed`/`rupees`.

**(c) Overlapping calls and polling**

1. verified — `GET /api/admin/trading/status` (20 s) and `GET /api/admin/trading/live` (15 s) plus the SSE `status` and `book`
   events carry overlapping data; the polls are fallbacks but still run while the stream is healthy (status poll is not skipped).
2. verified — `useDayQuotes` (10 s) and the `Account` live book both give prices; `useExitCoach` polls `/api/admin/flight` every 5 s
   in addition to the `trading` topic (T/PositionDesk.jsx:66-70).
3. verified — `Research.jsx:377` keeps `LiveScanner` (5 s), `TopPicks` (3–300 s), `RsiWatch`, `SetupLab` (3–300 s), the autopilot panel
   and intraday research mounted but hidden, so their pollers run while the trader looks at "Stock research" or "Stocks of the Day".
4. verified — `StockResearch` reads dossier every 30 s although the dossier answer contains live quote, forecast and news that the
   tick stream could drive; the AI progress loop (8 s) ignores tab visibility, as do Research (2 s) and Retrospective (8 s).
5. verified — `OrderTicket` fetches the quote on every keystroke while a symbol is typed by hand (T/OrderTicket.jsx:59-71); no debounce.

**(d) Correctness bugs and risks**

1. verified — a failed pre-trade check never blocks: insufficient margin or a risk-guard refusal only prints a warning and
   the Buy/Sell and confirm buttons stay enabled (T/OrderTicket.jsx:306-310, 364, 368). The server is the only gate. If the preview call fails the
   check silently disappears (`setCheck(null)`, T/OrderTicket.jsx:110) and the trader sees no warning at all.
2. verified — the per-order limit warning shows only while there is no pre-trade check (T/OrderTicket.jsx:83, 318); once a check arrives the
   limit is not mentioned in the browser.
3. verified — `follow` (the planned stop) is only in React state, so a reload between entry and stop loses the reminder; "Place the stop…" is
   disabled until the order event says COMPLETE, but "It has filled" lets the trader override (T/TradeContext.jsx:239-251). A partial fill is not
   distinguished: `filled` becomes true on `COMPLETE` only and the stop ticket uses the full entry quantity (T/TradeContext.jsx:223, 240).
4. verified — `protection()` ignores GTT orders and any stop stored elsewhere, so a position protected by a GTT shows "No stop-loss order" in
   danger colour (T/positionMath.js:28; the screen says so, T/PositionDesk.jsx:135, 498).
5. suspected — `refPrice` is sent by the browser (T/OrderTicket.jsx:123) and may be used by the server to value a market order against the
   per-order value limit (server/trading/service.js, not read here); a stale or altered `refPrice` would weaken that limit. The quantity
   limit does not depend on it.
6. verified — `setSwitch` has no `try` (T/TradeContext.jsx:176-184); a failed call is an unhandled rejection unless the caller catches it.
7. verified — `TopPicks` chooses its interval when the effect runs and only re-runs it when `running` changes, so a page opened at 08:00
   keeps the 5-minute poll after 08:30 (T/TopPicks.jsx:250-253); live topics partly compensate.
8. verified — the Retrospective's "today" is recomputed on every render but `load` depends on `range.from/to`, so the 90-day window does not
   move when midnight passes with the page open until something re-renders and changes the dates (T/Retrospective.jsx:489, 503, 513).
9. verified — `PnlReport.consoleView` and `unrealisedOf` take "today" from the browser clock + 5.5 h, not the exchange clock; a wrong device
   clock changes which day counts as "today" in the reconciliation line.
10. suspected — double click: two click events inside one frame could both enter `send()` before `step` re-renders, but share one `clientRef`,
    so the server's de-duplication holds (service.js:664-679).

**(e) Performance risks**

1. verified — `StockResearch` requests `days=1900` daily candles per stock (about 7.5 years) and draws up to 1260 bars as SVG (T/StockResearch.jsx:528, 172-177).
2. verified — `Retrospective` renders up to 100 day rows per page with nested trade tables, and the payload is the full range (all time); the
   fixture alone is 70 975 bytes for 90 days (T/__fixtures__/retro-sample.json).
3. verified — `LiveScanner` re-renders its full board on every 5 s read or push (about 100 rows).
4. verified — the `book` event arrives up to four times a second and every one notifies every `useLiveBook` subscriber
   (`bookStore.set` compares object identity and each push is a new object, T/liveBook.js:15-17).
5. verified — `Research.jsx` mounts all tabs except Stock research and Stocks of the Day at once (3.8).

**(f) Security concerns**

1. suspected, low — `n.link` from the server's news feed is used as an `href` without a scheme check (T/StockResearch.jsx:1000). `rel="noopener noreferrer"`
   is set. React's own handling of `javascript:` URLs is not verified here.
2. verified — `POST /api/admin/research/stock/:symbol/ai` is open to any admin (`requireAdmin`), not only the owner, with 20 per hour
   (server/app.js:1971). Whether a non-owner can choose a paid company depends on the `choices` the server returns (not read); the browser
   renders whatever it is sent.
3. verified — the order stream is an `EventSource` on the same origin with the session cookie; the order, switch and risk routes rely on the server's
   checks (`confirm: true`, switch, de-duplication). The browser sends `confirm: true` on every order (T/OrderTicket.jsx:123), so that flag only proves the
   ticket's confirm step was passed in this client, not that a person pressed it (a script calling the API can send it too).
4. verified — `consoleUpload.js` sends `X-Requested-With: vpt` on raw `fetch` calls; this looks like the app's CSRF marker (inferred; check `api.js`).

**(g) Every AI control, model picker and settings screen in scope**

| Where | Control | Model choice | Spend rule |
| --- | --- | --- | --- |
| T/Retrospective.jsx:254-285 | AI coach: Company select, Model select, "Review again (free)" / "Review with this model (paid)" | yes, any model of any configured company | free review also runs by itself on the server; a paid one only on this press; no confirmation dialog |
| T/StockResearch.jsx:363-393 | AI analyst: Company, Model, "Analyse again (free)" / "Analyse with this model (paid)" | yes | same; route open to admins |
| T/StockResearch.jsx:1018-1020 | "AI Research note for the next trading day" (`AiBrain only="research"`) | decided inside `AiBrain` (other reader) | nothing is read until the block is opened |
| T/Research.jsx:325-333 | Preparation: "AI notes" checkbox, "Check company news", "Refresh world brief", phase | no picker; `report.model` printed afterwards (T/Research.jsx:504) | runs on the press; the page also says it runs by itself at 08:45 and 16:00 IST (unverified here) |
| T/Research.jsx:246-254 | `AiBrain only="research"` per stock in the report | in `AiBrain` | opened by the trader |
| T/LiveScanner.jsx:394-398 | "Ask the AI" | none; `POST` with no body | owner only, shown when `settings.aiReady`; server limit 10 per 10 minutes; the server also reviews automatically, up to `aiDailyCap` a day |
| T/TopPicks.jsx:286-299 | "AI review: On need / Off" select; "↻ Refresh now" | no model; mode only | owner only |
| T/SetupLab.jsx | no AI control | — | — |
| T/RiskGuard.jsx | settings screen: risk rules (enabled, daily loss, profit lock, max orders, max open) | — | `PUT /api/admin/trading/risk` |
| T/TradeContext.jsx:176 | the trading switch (via `setSwitch`; the toggle itself is drawn in `Account.jsx`/`TopBar.jsx`) | — | `PUT /api/admin/trading/switch` |

**(h) Features of doubtful value to a trader**

1. The 24 fixed sentences in `collectRules.js` are repetitive in meaning (about six distinct ideas) and are shown to the trader repeatedly as
   the profit changes; their effect on behaviour is not measured anywhere in this scope. (suspected value judgement)
2. Two near-identical AI panels (Retrospective coach, Stock analyst) each with company and model selects: a trader rarely knows which model
   to choose, and the default already is the free one. A single "ask again" with an advanced option would be simpler.
3. The Positions page shows "If the stops fill −₹…", "Exit pressure" and "Coach stop" together for every open position; with several positions
   the page carries far more numbers than a trader acts on (the first-sight glance already summarises them).
4. The 8-tab Research page mounts everything at once; "Stocks of the Day", "Top 10" and the scanner overlap in purpose (ranked intraday ideas).
5. The 5-year chart range on a daily line adds data cost for a tool whose stated use is intraday decisions.
