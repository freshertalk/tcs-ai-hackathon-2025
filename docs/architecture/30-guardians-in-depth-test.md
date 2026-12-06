# 30 · Risk Guardian, Exit Guard and Chat Trade: the in-depth test (6 Dec 2026)

The three features that send or change orders with little or no human in between were tested together, as one system,
against the simulator of the Kite API. Each defect found was reproduced first, then fixed (additively), and every fix has
a test that fails on the old code. This file says what was tested, what was found, what was fixed, what is still open,
and what to build next.

## 1. In one page

- **No real order was placed.** Everything ran against `server/riskguardian/sim.js` / `server/chattrade/mockkite.js`,
  which copy Zerodha's order behaviour (fills, partial fills, triggers, lag, refusals, lost answers). Behaviour at the
  real Zerodha is therefore still unverified.
- **42 defects reproduced, 42 fixed**: 5 across features and in the shared trading layer, 15 Risk Guardian (4 of them
  first only suspected), 11 Exit Guard, 11 Chat Trade. One suspected Exit Guard fault (two approvals at once) did not
  reproduce. Six smaller points are left open, each with its reason (section 6).
- The worst defects were all of one kind: **a closed position turning into one the other way** (a long becoming a short)
  when two engines, two servers, or a lost answer from Zerodha caused a second closing order. Every path found is now
  closed by three independent locks: per-position serialisation, reduce-only orders, and one server sending automatic
  orders (a lease).
- **Profit cannot be established here.** These changes stop losses that came from software faults; they do not add an
  edge. Whether the features make money is measured only on the VPS from real fills (section 7, items 12–14 propose how
  to measure it per feature).
- Tests: server 1,502 of 1,502 pass (97 new), client 687 of 687.

## 2. How it was tested

| Layer | What | Where |
|---|---|---|
| Feature reviews | One reviewer per feature read the code end to end and wrote a repro script for every suspected fault before calling it a defect | scratch `review-rg/`, `review-xg/`, `review-ct/` |
| Cross-feature | Two features closing one position at once, a Guardian stop beside a chat exit, the kill switch during a chat press, a restart mid-send, two servers on one data folder | `server/test/guardians-crossfeature.test.js` (11) |
| Soak | 12 positions, 150 looks of moving prices with the Guardian Live and partial exits by hand: every stop matches its position, no stop loosens, nothing turns short, p95 look time and heap growth bounded | same file |
| Fault injection | Gateway timeout after the order was taken, connection dropped, Kite 5xx, positions lagging the order book, an unreadable funds call, a lost Kite session, modification limit reached | the in-depth files below |
| Shared layer | lease, reduce-only, "uncertain" answers | `server/test/trading-safety.test.js` (4) |
| Per feature | each reproduced defect as a test | `riskguardian-indepth` (30), `exitguard-indepth` (19), `chattrade-indepth` (23) |

## 3. What was found and fixed

### 3.1 Across features and in the shared trading layer (`server/trading/`)

| Defect (reproduced) | Effect before | Fix |
|---|---|---|
| Two or three exits of one position at the same moment (a chat card + an Exit Guard approval) | each sold the full quantity: long 100 → short 100/200 | `exit()` and `exitAll()` run one at a time per position; they subtract exits already working or just filled but not yet shown; a second exit that would exceed what is held is refused (409 `exit_waiting`, naming the waiting order) |
| A chat exit of a position the Risk Guardian protects | refused: the Guardian's resting stop counted as an exit already waiting | the Guardian's own stop is not counted **while it is Live** (it withdraws it itself); a stop it left behind in Paper/Off still counts |
| Two servers on one data folder (overlapping pm2 restart, a second start by hand) | both Guardians sent the emergency exit on a gap: closed long → short 100 | `server/trading/lease.js`: only the lease holder sends automatic orders; the other stands by, says so once, takes over within 20 s of the holder stopping; released on clean shutdown (`index.js`) |
| A protective stop worked out a moment before the position was closed | it reached Zerodha afterwards and opened a position the other way when it fired | `trading.place({ reduceOnly: true })` re-reads the position and refuses (409 `would_open`) unless the order still closes what is held |
| Zerodha took the order, then the answer was lost (timeout, 5xx, dropped connection) | reported as "refused / not sent": an invitation to send it again | reported as `uncertain` (504): "may or may not have reached the exchange — check the order book"; every engine now looks for it by tag before anything is sent again |

### 3.2 Risk Guardian (`server/riskguardian/engine.js`, `plan.js`)

| # | Defect | Fix |
|---|---|---|
| r1 | A position that reverses kept its old stop, which was adopted for the new side | old-side stops cancelled first; a stop is adopted only on the closing side and on the right side of the price |
| r2 | A saved trail from an earlier trade restored onto a new one → immediate sell | restored only for the same day (or a carried product), the same entry and size; stale notes cleaned up |
| r3 | Kill Switch during a look in flight left a stop resting | the look stops sending at once; kill waits ≤ 3 s, then sweeps any engine order still resting |
| r4 | Mode change during a look in flight | the look stops first; cleared notes saved at once |
| r5 | Delivery shares moved to holdings next day → their GTT deleted | holdings checked; the GTT stays, cut to what is held, deleted only when nothing is held (also after a restart) |
| r6 | Exit decided on a positions row lagging a fill → reverse | nothing decided while the order book shows more fills than the row; danger alert after 10 s; cancels confirmed before any exit |
| r7 | Paper polled Zerodha every 0.7 s after a paper stop | urgency uses the paper quantity |
| r8 | A delivery sell of held shares refused on a locked day | counts as reducing |
| r9 | Daily loss limit / profit floor silently off when funds were unreadable | last capital read stands in (one warning a day); never read → danger alert, Live refuses new entries |
| r10 | Kite session lost mid-session without a word | one danger alert per spell (Telegram too), an "ok" when back |
| r11 | The owner's own GTT taken over and resized | adopted only on exact product and size; its size never changed |
| suspected | Modification limit lost after a restart; GTT id lost in the save throttle; a stop held back by the order budget not counted as failed; a holdings sale read as a short | all four reproduced and fixed |

Plus the four interfaces: lease (standby), reduce-only on every stop and exit, uncertain answers looked for by tag/order
id before resending, and `exitInProgress()` / `exitDone()` for the Exit Guard hand-over.

### 3.3 Exit Guard (`server/trading/exitguard.js`, `exitguard-rules.js`)

| Defect | Fix |
|---|---|
| The follow loop never re-read the position: closed elsewhere → LIMIT moved lower and filled → short; a re-used stop put back on a flat position | position read every round; flat → LIMIT withdrawn, stop not restored; shrunk → withdrawn / restored for what is held; unreadable → nothing moved blind |
| Timeout after Zerodha took the exit reported as "nothing sent", order not followed | send written down first; the order searched by its exact fields; followed if found, "Not confirmed — check Kite" if not; never sent twice |
| Exit Guard and Risk Guardian acting on the same stop | the Guardian is told before the stop is converted (hand-over) and released at the end; a Guardian stop with no hand-over is left alone and the owner told |
| Scoring an old proposal blocked following a live exit | not awaited inside the loop (≤ 250 ms) |
| Same size, new average (closed and re-bought) approved as the old proposal | approval sends nothing; the popup withdrawn |
| CNC carried overnight charged at intraday rates; minimum profit not re-checked at the press | delivery charges counted; re-checked at Approve |
| A re-used stop put back only once; a later approval could make its LIMIT permanent | putting it back is retried (with back-off, an alert and a cap) and outlives the proposal |
| BSE positions priced from the NSE quote; a re-emitted look counted as fresh | own tick only; the look keeps its age |
| Restart mid-send / with a converted stop; CANCEL PENDING read forever | recovered by fields (only while holding the lease); stuck status told after 20 reads |

### 3.4 Chat Trade (`server/chattrade/engine.js`, `validate.js`, `prompt.js`, `paper.js`)

| # | Defect | Fix |
|---|---|---|
| 1 | Gateway timeout after the order was taken said "Not sent" → a re-ask doubled it | leg marked UNCERTAIN, searched by tag (≈ 5 s, then every 15 s); "do NOT send it again"; a new card for the same stock carries a danger line |
| 2 | Kill switch / end of day left a fresh chat stop-loss → −30 | stop placed only if not locked, not squared off, Guardian not Live, position still open, reduce-only; flatten sweeps chat-tagged orders |
| 3 | Presses not serialised with each other or the kill switch (stop card + target card both filled → −100) | one per-account queue for confirm, kill, end of day and stops; lock re-checked before every opening leg |
| 4 | No restart recovery | card saved before and after each leg; `recover()` at start and every 15 s; untried parts never resent by themselves |
| 5 | Guardian stops left at Zerodha (Guardian not Live) treated as withdrawn → reverse | flagged with a danger line and full confirmation; cancelled first on a square-off; by id only when the Guardian is not Live |
| 6 | `modify_order` could make an exit larger than the position (one press, after the cut-off) | refused |
| 7 | Guardian turned Live between card and press → chat still placed its own stop | the stop decision is part of the card's essence: the press gets a replaced card |
| 8 | Edit and Confirm both sent | the card is held while busy; the second press gets "not waiting" |
| 9 | Prices rounding to ₹0, non-whole / infinite sizes, a far LIMIT with no quote as one press | refused or full confirmation |
| 10 | Saved names unescaped in the prompt; frame-tag variants | names one plain line, frame built from code points |
| 11 | Audit `kind` overwritten by a step's data; unbounded chats/cards | kept separately; gaps reported; cards > 30 days and chats idle > 90 days leave the store |

### 3.5 The closing rule (the owner's requirement, added the same day)

The owner's words: *if any position is already closed — by the auto trailing stop-loss or by an approved popup — the
system won't sell or buy again automatically; it always checks the open position(s) before acting.*

The audit found one gap left after sections 3.1–3.4: every route read Zerodha's **positions**, which lag a fill by a
moment. A trailing stop that had just filled still showed as 100 shares held, so an exit approved in that moment (popup,
chat card, the Guardian's own exit) was sent on the stale figure and turned the closed long into a short. The rule is now
kept in one place, `server/trading/service.js`, which every engine's orders pass through:

| Part | What it does |
|---|---|
| Both views of the position | "Held" is read on Zerodha's positions **and** its order book, which shows a fill the moment it happens. An exit uses only what both agree on; a protective stop uses the book-corrected figure (so a stop right after an entry fill is not refused). |
| One sum | The orders closing one position — exits, resting stops, a stop turned into an exit — never add up to more than is held. Checked on `exit()`, `exitAll()`, `place({ reduceOnly })` and every `modify()` of a closing order (moving a stop, turning it into a LIMIT, following an exit's price). A change that makes an order smaller is always allowed. |
| Stops withdrawn before an exit | An exit first cancels (or cuts) the position's resting stop-losses and reads the change back from the order book. A stop that filled meanwhile means the position is closed: nothing is sent and no stop is put back. An exit Zerodha then refuses puts the stop back as it was. |
| Sweep | Closing orders sent from here that close more than is held after the position was closed another way (by hand in Kite, Zerodha's square-off) are withdrawn a moment after the fill is reported and every few seconds. Orders placed elsewhere are never touched (a resting stop with no position may be the owner's entry). Only with Trading ON and on the lease holder. |
| One position at a time | Exits, reduce-only stops, changes to closing orders and the sweep of one position run one after another, so a stop cannot be weighed while an exit is withdrawing it. |

Tested end to end in `server/test/closing-rule.test.js` (10 tests), each with Zerodha's positions frozen behind the fill:
trailing stop filled → popup exit, chat card and the Guardian all send nothing; the stop fills while an exit withdraws it
→ nothing sent, nothing put back; approved exit → the Guardian's stop withdrawn first, none re-placed, a later fall sells
nothing; a waiting LIMIT exit → no second stop beside it; partial exit cuts the stop; refused exit restores it; closed by
hand → sweep withdraws only what was sent from here; a stop on a closed position cannot be moved or turned into an exit;
Exit All withdraws stops first; the sweeper runs by itself and not with Trading OFF.

The trade-off this rule makes: while a LIMIT exit waits unfilled, the position has no separate stop beside it (two
closing orders could both fill). The Exit Guard avoids that by turning the stop itself into its LIMIT and putting it back
if it does not fill.

## 4. Changes to existing files (all additive)

| File | Change |
|---|---|
| `server/trading/service.js` | per-position exit queue, working/just-sent exit accounting, `reduceOnly`, `uncertain` classification, the closing rule (section 3.5: both views of the position, one sum, stops withdrawn before an exit, sweep) |
| `server/trading/lease.js` | new |
| `server/app.js` | builds the lease; passes it to the Risk Guardian, the Exit Guard and Chat Trade; links the Exit Guard to the Guardian; returns `tradingLease`; starts the closing-rule sweeper (not under test) |
| `server/index.js` | releases the lease on shutdown |
| `server/riskguardian/*`, `server/trading/exitguard*.js`, `server/chattrade/*` | section 3 |
| `src/admin/riskguardian/guardianFormat.js` | wording for a position being closed by the Exit Guard |
| `src/admin/chattrade/ChatTrade.jsx` | an UNCERTAIN order shows in the warning colour; "Being edited…" |
| `server/test/chattrade-helpers.js` | `again` option (a restart on the same data and mock), lease released on close |

Where a line was rewritten, the old behaviour is kept inside the new condition (for example the Exit Guard's restart
alert keeps its old sentence word for word). No existing assertion was changed or removed.

## 5. Test results

| Suite | Before | After |
|---|---|---|
| Server (`node --test "test/*.test.js"`) | 1,405 / 1,405 | **1,502 / 1,502** (206 s) |
| Client (`react-scripts test`) | 687 / 687 | **687 / 687** in 124 suites (one assertion added to an existing test) |

New: 4 shared-layer, 11 cross-feature (incl. the soak), 30 Risk Guardian, 19 Exit Guard, 23 Chat Trade, 10 closing rule. Each
feature's new tests were checked to fail on the code as it was in HEAD.

## 6. Still open (and why)

1. **Live behaviour at Zerodha is unverified.** Statuses, GTT behaviour, the modification limit and timings come from the
   simulator. Run a week in Paper, then Live with one share, before trusting any of it.
2. **The Exit Guard does not pass `reduceOnly` and has no tag of its own**: existing tests pin its calls and its tag.
   It closes through `trading.exit()` and `trading.modify()`, which keep the closing rule (section 3.5) for it, and finds
   its orders by id and exact fields.
3. **During an Exit Guard hand-over the Guardian's own exits wait** (up to the hand-over's end, 32 s). The Exit Guard's
   closing order is in the market meanwhile; a gap in those seconds is met by that order, not by a market exit.
4. **The Guardian's stop is still replaced cancel-first after 24 changes**: placing first would double the cover for a
   moment, and on a gap both could fill.
5. **The lease is a file**: it protects one machine and one data folder (the VPS). Two machines on one Zerodha account
   need a database lease (section 7, item 6).
6. **Alerts other than the standby one can appear on both servers** while two run; Mongo audit gaps are reported, not
   prevented.

## 7. What to build next (backend), in order

**Safety first: these remove whole classes of the defects found.**

1. **One order manager (OMS) that owns each position.** Today three engines coordinate through hand-overs and checks.
   An OMS takes *intents* ("protect SBIN at 780", "close INFY") from every feature, nets them per position, enforces
   reduce-only and ownership, and is the only code that sends. The coordination bugs in section 3 cannot occur by design.
2. **A durable order outbox with reconciliation.** Every intent written with its idempotency key (the Kite tag) before
   sending; one reconciler at start and every few seconds compares outbox, order book and positions, for all features
   (today each feature has its own recovery).
3. **Kite postbacks as a second channel** beside the websocket, reconciled with it, so a missed order update is caught
   in seconds.
4. **A separate trading process.** Run the engines as their own pm2 app with its own memory budget, so a web-server
   restart (the 21 Nov 502 loop) never stops protection. The lease already makes the hand-over between them safe.
5. **An independent invariant watchdog.** Every few seconds, separate code checks: no position larger than intended, no
   closing orders beyond what is held, every MIS position stopped, nothing sent after the kill switch. Breach → alert,
   then a safe action.
6. **The lease in MongoDB** (when `MONGO_URI` is set), so it holds across machines.

**Enterprise grade.**

7. **Observability**: Prometheus-style metrics (order latency, refusals, uncertain answers, seconds unprotected, lease
   holder, Kite errors), structured logs with one correlation id per order, traces, and alerts on them.
8. **One rate limiter for every engine and every person's account**, with priority (exits > stops > entries).
9. **Secrets**: Kite tokens and keys encrypted with a key outside the data folder (environment or a key service), rotated.
10. **Audit**: the hash-chained log Chat Trade has, for every engine; a daily hash sent outside the server; backups that
    cannot be rewritten.
11. **Step-up authentication** (TOTP) for GO LIVE, the Trading switch, unlocks and the kill switch reset.
12. **Chaos and soak in CI**: the simulator's faults (timeouts, lag, partial fills, disconnects) run nightly with random
    seeds; mutation testing on the validators.

**Measuring profit (the only honest route to "most profitable").**

13. **Per-feature P&L attribution**: every order tagged with feature and version; the journal splits realised P&L,
    slippage against the decision price and charges by feature, so each one shows whether it makes or saves money.
14. **Shadow mode and replay**: record market and decisions; run a new engine version beside the live one without
    sending, compare, promote only on measured improvement (the bench already does this for forecasts).
15. **Execution quality**: slippage reports and smarter limit placement (at the touch with a timeout) instead of MARKET.
16. **Portfolio risk**: sector and correlation exposure, intraday value-at-risk, margin-aware sizing.
17. **A time-series store for ticks** for faster backtests and replays.
18. **Exchange and broker rules**: keep the algo/API requirements (registration, tagging, order-rate limits, static IP
    where required) current with Zerodha before turning anything Live (see `29-chat-trade-report.md` §8).
