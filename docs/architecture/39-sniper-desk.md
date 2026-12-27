# 39 · The sniper desk

Started 28 December 2026 from `docs/prompts/drishtiai-sniper-desk.md`. A living report: findings, decisions and their reasons are written here as the work goes on. **Status at the top of each section says what is built, what is measured and what is not.**

Nothing here promises profit. Every figure says where it was measured. Real figures exist only on the VPS.

## 1. Gaps named in the brief

| Gap | Confirmed? | What was done |
| --- | --- | --- |
| The ticket's stop is not sent with the entry | Yes. `TradeContext.jsx` keeps an offer ("Place the stop…") in the page's memory only. Page closed or offer missed: no stop at Zerodha | in progress |
| Loss popups need an open page and the live stream; the phone gets nothing for them | Yes. `critical` alerts reach open pages; `notifier` (Telegram, WhatsApp) is used for locks and reports, not for exit proposals | in progress |
| Entry with no stop measured at 2%; day's loss before charges | Yes | to decide |
| `trading/risk.js` overlaps the Loss Shield | Yes | to decide |
| VPS bench results not in the repository | Yes; only the owner can bring them | command prepared (section 4) |
| Chat Trade never evaluated against a real model | Yes; needs a paid key, owner's step | listed in section 12 |
| Weight budgets at their limits | Yes | section 10 |
| Order ticket header under 4.5:1 | Yes: white on `rgb(91,156,245)` 2.79 dark, on `rgb(61,127,224)` 3.95 light | in progress |

## 2. Design

- `server/market/shotodds.js` (pure): the measured odds. Buckets are side → set-up → backdrop (market and sector) → time of day → quality band. The detector's own quality band stands in for the plan's grade, because the grade reads the order book and history holds none.
- `server/market/shotrules.js` (pure): ways of leaving a trade, replayed on the same shots.
- `server/shotbench.js`: runs both over the stored year at night, writes `market/shots.json`. `server/measure-shots.js`: the same from the command line, writes one file to bring back.
- `server/market/sniper.js` (pure): states, checklist, hysteresis. `server/sniper.js`: the service, driven by the scanner's own loop (no new timer).
- The press goes through Chat Trade's engine, which already sends an entry with its stop, follows partial fills, and retries an owed stop after a restart.
- Early exits for a real position are Exit Guard proposals; for a simulated shot, the same popup over the paper book.

## 3. The sniper states and the ready checklist

(to be written with the code)

## 4. The measured odds

**Built: yes. Measured on real history: no (only the VPS has it).**

The rules (`shotodds.js`): entry at the next bar's open with slippage; stop first when one bar holds both; charges as on Zerodha; the low end of a 95% range must beat break-even for the plan's reward, risk and costs; the kind of shot (set-up, side, backdrop) must have made money after Holm's correction for the number of kinds tried; at least 60 shots over 20 days. Stocks move together, so counts are cut by the design effect their day-to-day scatter shows.

Checked on made-up data with a known truth: a real 62% edge clears; 560 break-even kinds of shot let at most 3 through; predictions use earlier days only.

## 5. Early exits, replayed

## 6. Keeping a winner, replayed

## 7. Bugs found

Severity: **H** can lose money or show a wrong figure that decides a trade; **M** wrong, but limited; **L** small. "Reproduced" means I saw it happen in a test, not only in the audit.

### 7a. Orders, live streams (audit of 28 December)

| # | Sev | Finding | Status |
| --- | --- | --- | --- |
| L1 | H | An order with an uncertain answer (504) can be sent twice | open |
| L2 | H | Exit All with "cancel open orders": a refused position is left without its stop | open |
| L3 | H | An exit accepted, then REJECTED by the exchange, leaves the position without the stop it had | open |
| L4 | H | Enlarging a waiting entry by "modify" skips the Loss Shield and the Risk Guardian | open |
| L5 | H | A second close beside a waiting close can open a short | open |
| L6 | H | The shared price stream never recovers from an HTTP error (502 while the server restarts) | open |
| L7 | M | Exit Guard: Approve does nothing after a re-price at the same price | open |
| L8 | M | Loss Shield room is not reserved: three orders at once can pass where one is refused | open |
| L9 | M | Trading switched OFF during the checks still sends | open |
| L10 | M | The closing sweep can forget a stop placed while it was reading the book | open |
| L11 | M | A named stop outlives its trade | open |
| L12 | M | Exit All reports success while a cancel is pending | open |
| L13 | M | Stalled stream clients buffer without limit | open |
| L14 | M | A page restored from the back/forward cache gets no live events | open |
| L15 | L | SELL SL-M entry: the stop counts as unnamed | open |
| L16 | L | Moving the stop of a large position is refused when quantity is sent | open |
| L17 | L | Switching the Exit Guard off withdraws a live protect popup | open |
| L18 | L | A fill that arrives before the order's answer leaves the "place your stop" strip waiting | open |

### 7b. Numbers and time

| # | Sev | Finding | Status |
| --- | --- | --- | --- |
| N1 | H | The Journal merges delivery and intraday trades in one stock; the Loss Shield's streak and week loss miss trades | open |
| N2 | H | `shock-fade` can never fire live (the scanner keeps too few sessions) though the bench measures it | open |
| N3 | M | Simulated time exits use prices after the square-off (`setups.js`, `robot/levels.js`) | open |
| N4 | M | Exit Guard's break-even is too low when the entry took several orders | open |
| N5 | M | Same-day delivery trades charged as delivery in the header | open |
| N6 | M | "Volume against usual" has two formulas; the plan grade's flatters the morning | open |
| N7 | M | Weekday-only "next session" lands on holidays in five modules | open |
| N8 | M | Market state ignores holidays and special sessions; pre-open branch unreachable | open |
| N9 | M | The opening range differs when bars are missing or a pre-open bar arrives | open |
| N10 | M | A 5-paise tick assumed for every stock in three modules | open |
| N11 | L | Old square-off times in four places | open |
| N12 | L | One share short from floating point in the risk gate | open |
| N13 | L | The plan's risk uses unrounded prices | open |
| N14 | L | The desk-call record fills a gapped stop at the stop (flatters the record) | open |
| N15 | L | After 4 PM pivots differ between the Desk and the scanner | open |
| N16 | L | "Loss this week" mixes before-charges and after-charges days | open |
| N17 | L | Replay needs a 3:25 PM bar, so closing-auction days never count as complete | open |
| N18 | L | Some clocks use the browser's own time zone | open |

### 7c. Routes

All 542 routes are listed in [39-routes.csv](39-routes.csv): 25 without a guard (sign-in, callbacks, live checks: public by design), 208 for an admin, 26 for a trader, 272 for a superadmin, 11 for the owner. Every guarded route probed refused a plain admin where it should.

| # | Sev | Finding | Status |
| --- | --- | --- | --- |
| R1 | H | Anyone can crash the server without signing in (a crafted login body makes an async handler throw; 24 such requests end the process) | open |
| R2 | M | The owner's trading capital is shown to any plain admin, and sizes their ticket | open |
| R3 | M | The owner's taken trades are visible to, and changeable by, any admin | open |
| R4 | M | The AI read made with the owner's position is served to plain admins | open |
| R5 | M | The owner's rupee loss appears on the health page | open |
| R6 | M | A small attachment can exhaust memory (no total cap when unpacking) | open |
| R7 | M | A stalled reader can crash the process through the warm stream (switch off by default) | open |
| R8 | L | The trading stream has no backlog limit (same as L13) | open |
| R9 | L | `%25` in three routes answers 500; TradeAI's first name lost its regex backslashes; overload shedding can be bypassed by an Accept header | open |

### 7d. Pages

## 8. What was examined, and what was not

## 9. Motion, page by page

## 10. Weights and timings, before and after

Before (build of 27 December): JavaScript 1,465.1 of 1,470 kB gzip; CSS 202.7 of 205 kB, 122 of 122 files, 75,118 of 75,200 lines.

## 11. Still unproven

## 12. The owner's steps

## 13. Questions for the owner
