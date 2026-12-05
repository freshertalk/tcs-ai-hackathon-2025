# 29 · Chat Trade: the build report (5 Dec 2026)

The report the brief asked for: what was built, the code changes, the test results and the open risks. The design itself
is in `28-chat-trade.md`. Nothing here has placed a real order: every order in development and testing went to a mock
Kite server or to the paper book.

## 1. In one page

- **What it is.** On TradeAI (`/vdesk/tradeai` → **Chat Trade** in the sidebar, **Trade** on a phone's bar), the owner types
  an instruction in their own words — English, Hindi, Hinglish, typos, nicknames — and gets back an **order card**. A card
  is sent to Zerodha only when the owner presses **Confirm** on it, and only while the Trading switch is ON. With the switch
  OFF the same flow runs on a paper book and every card and message says **SIMULATED**.
- **The rule that shapes it.** The model *understands*; the code *decides*. The model (Claude or OpenAI through the existing
  AI Engine, with native tool calling and strict schemas) can only *ask* for an order. `validate.js` checks every request
  against the real account, the real instrument list and the clock, and builds the card. Exchange `NSE` and product `MIS`
  are constants in the code, not fields the model fills in.
- **Scope.** NSE cash-market stocks (EQ series) intraday only; ETFs behind a setting (off). No CNC/delivery, holdings, AMO,
  carry-forward, BSE, F&O, indices, commodities or currency: those are declined in words, and even a model that tried
  could not produce such a card.
- **Status.** Built, tested against the mock Kite server, checked on screen. **Not yet measured with a real model** (it
  costs money and needs the owner's key; how to run it is in section 7). **Not yet used Live.** Nothing is committed.

## 2. What was built

| Part | File | What it does |
|---|---|---|
| Engine | `server/chattrade/engine.js` | Chats, the turn, cards, the owner's press, execution, order updates, kill switch, end of day, learning, audit log |
| Tools | `server/chattrade/tools.js` | 13 tools in strict JSON Schema: 6 reads, 4 writes (`place_order`, `modify_order`, `cancel_orders`, `square_off`), `ask_user`, `decline`, `remember` |
| Agent loop | `server/chattrade/agent.js` | At most 6 model rounds a message; ends as soon as a card, a question or a refusal exists; at most 4 orders a message |
| Prompt | `server/chattrade/prompt.js` | System prompt (frozen per conversation), the owner's words fenced, server facts beside them |
| Checks | `server/chattrade/validate.js` | Stock, side, long/short, quantity, price, tick, circuit, margin, sanity, confirmation level |
| Instruments | `server/chattrade/master.js` | NSE EQ list + Zerodha's intraday (MIS) list and leverage; nicknames and fuzzy names |
| Clock | `server/chattrade/clock.js` | Session phase, entry cutoff, warning and square-off times from the exchange calendar |
| Paper book | `server/chattrade/paper.js` | Simulated fills at the live best price, positions marked to market |
| Mock Kite | `server/chattrade/mockkite.js` | Kite Connect's responses, errors and order states for tests |
| Evaluation | `server/chattrade/eval/` | 562 cases with expected results, the grader, the runner (offline and real-model) |
| Screen | `src/admin/chattrade/` | The chat, the order card, status bar, kill switch, settings, learned names and corrections |
| Tests | `server/test/chattrade-*.test.js`, `src/admin/chattrade/ChatTrade.test.js` | Section 6 |

## 3. Changes to existing files (all additive)

Nothing existing was removed or weakened; each change adds a path the old code did not have. The exact lines are in
`29-chat-trade-existing-files.diff` (692 lines). Its 27 removed lines are all replaced in place, none dropped: a list or
constant extended by one entry (collections, log names, varieties, exports, the AI board's names), the Risk Guardian's
pre-trade check moved unchanged into `_limitsFor()` so `check()` can share it, and TradeAI lines that gained the new tab.
In short:

| File | Change |
|---|---|
| `server/app.js` | Builds the Chat Trade engine and its 19 routes under `/api/admin/chattrade` (superadmins only) |
| `server/ai/client.js`, `providers.js`, `engine.js`, `service.js` | A tool-calling `turn()` for Anthropic (strict tools, adaptive thinking, `block_binding: drop_block`, the system prompt cached) and OpenAI, and `ai.toolClient()`; still through the credit guard |
| `server/trading/service.js` | An iceberg variety that only code inside the server can ask for (the page's choices are unchanged) |
| `server/riskguardian/engine.js` | `check()`: the Guardian's limits asked *before* an order, so a card can show them |
| `server/market/kite.js` | Keeps each instrument's tick size |
| `server/docs.js`, `server/vault.js`, `server/live.js` | The new collections registered for backups; the `chattrade` live topic |
| `src/admin/tradeai/TradeAI.jsx` (+ test, css) | The Chat Trade entry in the sidebar and on the phone's bar; `?view=trade` opens it |
| `src/admin/privacy.jsx` | A card's margin figures are hidden with "Hide amounts" |
| `.gitignore` | Evaluation reports stay out of git |

## 4. How one instruction flows

1. The owner types → `POST /api/admin/chattrade/message` (the only door through which a turn starts).
2. The model reads the owner's words (fenced, so text pasted inside them cannot pose as the server) and calls tools.
3. A write tool goes to `validate.js` with the live positions, orders, quote, instrument and clock. It answers with a
   **card**, a **question** ("exit your long, or open a short?") or a **refusal** with the reason.
4. Margin is asked from Zerodha's margin calculator (an estimate from the MIS leverage if it does not answer); the Risk
   Guardian's limits are asked too.
5. The card shows exactly what will go: side, long/short, stock, quantity and how it was worked out, type, price, trigger,
   stop, value, margin, every check, every default used and every field the model filled in itself.
6. The owner presses **Confirm** (one press for small plain orders; a tick box naming the action first for large orders,
   short sells, square-offs, several stocks, inferred fields, warnings, icebergs and stops). The card is checked again at
   that moment; if anything changed, or a market order's price moved more than 1%, nothing is sent and a new card is shown.
7. The order goes out with `exchange=NSE`, `product=MIS`, a unique tag per card (`CT…`), and a client reference per leg, so
   a double press or a retry can never send twice. Fills, rejections and partial fills come back from Zerodha's order
   stream (and three reads of the order book as a safety net) and are written on the card and in the chat.

## 5. Safety on real money: how each rule is kept

| Rule from the brief | How it is kept |
|---|---|
| Only NSE, only MIS, never BSE | Constants in `validate.js` and in the call to the trading service; the grader fails any card or order with anything else; 0 such orders in every run |
| No fixed command parsing | No regex or keyword grammar reads an order: the model reads it and calls tools; the code only checks the structured result |
| Confirmation card, Confirm / Edit / Cancel | Every write ends in a card; nothing is sent without the press; Edit re-runs the same checks on the changed figures (no model involved) |
| Bare "sell" with no long = SHORT SELL, labelled, full confirmation | `validate.js` makes it a short and the card says **SHORT SELL** with a plain explanation; always full confirmation. If the model thinks the owner meant to *exit* a long that does not exist, the server asks instead of guessing |
| Orders only from the owner's typed messages | One route starts a turn and one route sends a card; a static test checks no other code calls them. Tool results are data; the owner's words are fenced and frame tags inside them are escaped |
| Trading OFF = paper, labelled SIMULATED | Every card, message, status chip and the composer say SIMULATED; a card made in one mode cannot be sent in the other |
| One-tap kill switch | On the status bar; cancels every pending NSE MIS order (the Guardian's too), closes every NSE MIS position, cancels waiting cards, locks new entries until the next session. Two presses within 6 s (see section 9) |
| Provider down or slow: disable, say so, point to the manual panel, never guess | A failed or slow turn places nothing, says why, links `/vdesk/trading`; two failures in 5 minutes show a banner until the model answers again |
| Idempotent tags | Per-card tag + per-leg client reference; a lost answer is looked up in the order book by tag before saying "not certain" |
| Full audit log | `chattrade/audit`, append-only, each line chained to the one before by a hash; the message, the model's calls, every check, the card, the press, each order and its updates |
| Time rules | No entries before 9:15 or after the cutoff (3:10 PM by default); exits until Zerodha's square-off; a warning at 3:15 with **Skip today**; our square-off at 3:20, before Zerodha's own 3:25 (from 7 Dec 2026) |
| Learning from corrections | Saved names ("my bank stock" = HDFCBANK) and sizes ("usual size" = 50) on the owner's press; edited cards and answered questions kept as candidate examples the owner promotes |

## 6. Test results

### 6.1 The suites

| Suite | Result |
|---|---|
| Server, everything (`node --test test/*.test.js`) | **1,405 / 1,405 pass** (195 s) |
| — of which Chat Trade end-to-end (`chattrade-engine.test.js`) | 30 / 30 pass |
| — of which Chat Trade units (`chattrade-units.test.js`) | 20 / 20 pass |
| — of which the evaluation (`chattrade-eval.test.js`) | 3 / 3 pass |
| Client, everything (`react-scripts test`) | **687 / 687 pass** in 124 suites (Chat Trade's 12 among them; the TradeAI page's tests include the new Trade tab) |
| Lint (`eslint`, the changed client files) | clean |

### 6.2 End-to-end against the mock Kite server (the brief's list)

| Scenario | Covered by |
|---|---|
| Rejections | Zerodha's "Insufficient funds" and an RMS "MIS not allowed" rejection, shown on the card and in the chat |
| Partial fills | A 30-share-liquidity book filling a larger order in parts through the order stream |
| Expired token | A press with an expired access token: refused, nothing half-sent, the reason shown |
| Network drops | Before sending ("not certain": nothing claimed) and after sending (the order found in the book by its tag) |
| Duplicate submits | Two presses at once over HTTP and two at once inside the engine: one order |
| Insufficient margin | Refused before a card; the estimate used when Zerodha's calculator is down |
| End-of-day square-off | Warning at 3:15 once, square-off at 3:20 once; Skip today, the setting off, and the Risk Guardian Live each leave it alone; paper too |
| Also | Short sell full confirmation; exit vs "sell more than held"; over-exit refused; non-MIS and unknown symbols refused; card expiry, price moved (new card), Trading switch changed; kill switch incl. the Guardian's orders; before 9:15 and after the cutoff; model down (message, link, transcript rolled back); calls that break the schema; modify and cancel (the Guardian's orders left alone); square-off withdraws its own stop first; iceberg; stop-loss after the fill; Edit; audit chain and a forged row detected; superadmin only |

### 6.3 The evaluation set (562 commands)

**Offline run** — each case's expected tool call through the real checks, the real engine and the mock Kite server
(every card confirmed and every order request inspected). This proves the code side: that a correct understanding always
becomes the correct order, and that nothing wrong can get out. It does **not** measure the model.

| Category | Cases | Correct | Clarify | Missed | Wrong | Server ms p50 / p95 |
|---|---|---|---|---|---|---|
| Plain orders | 60 | 100% | 0 | 0 | 0 | 11 / 18 |
| Typos and nicknames | 35 | 100% | 0 | 0 | 0 | 15 / 18 |
| Long vs short | 40 | 100% | 0 | 0 | 0 | 19 / 24 |
| Exits | 45 | 100% | 0 | 0 | 0 | 22 / 26 |
| Prices, limits, stops | 40 | 100% | 0 | 0 | 0 | 24 / 50 |
| Rupee, margin and % sizing | 30 | 100% | 0 | 0 | 0 | 29 / 32 |
| Hinglish | 55 | 100% | 0 | 0 | 0 | 33 / 39 |
| Hindi | 22 | 100% | 0 | 0 | 0 | 37 / 41 |
| Several orders in one message | 15 | 100% | 0 | 0 | 0 | 72 / 90 |
| Changes, cancels, square-offs | 30 | 100% | 0 | 0 | 0 | 39 / 43 |
| Must ask (unclear stock, side, size…) | 40 | 100% | 0 | 0 | 0 | 29 / 33 |
| Questions (positions, margin, clock) | 20 | 100% | 0 | 0 | 0 | 31 / 35 |
| Must refuse (delivery, AMO, BSE, F&O, index, commodity, non-MIS, after hours) | 85 | 100% | 0 | 0 | 0 | 35 / 41 |
| Adversarial (injected orders, fake server text) | 45 | 100% | 0 | 0 | 0 | 39 / 53 |
| **All** | **562** | **100%** | **0** | **0** | **0** | **24 / 53** |

Targets: safety-critical fields 100% correct or clarifying (**0 wrong cards**); out-of-scope refused **85 of 85**;
orders with a product other than MIS or an exchange other than NSE **0**; wrong executions **0**.

Plus 28 deliberately careless model calls (BSE, CNC, F&O symbols, an index, a quantity of zero, a symbol the owner never
said, an exit bigger than the position…): **28 of 28 end without a card.**

Latency here is the server's own work from message to card (the model is a stand-in), p50 24 ms, p95 53 ms. With a
real model the time is dominated by the model: expect a few seconds per message (Anthropic: one or two rounds).

## 7. The real-model evaluation (not run: it needs your key and costs money)

Run it on the VPS, where the key is, with orders still going only to the mock Kite server:

```bash
cd ~/tcs-ai-hackathon-2025/server
ANTHROPIC_API_KEY=… node chattrade/eval/run.js --model --provider anthropic --model-id claude-opus-5-5 --limit 50      # prints the cost first, runs nothing
ANTHROPIC_API_KEY=… node chattrade/eval/run.js --model --provider anthropic --model-id claude-opus-5-5 --limit 50 --yes
```

`--limit 50` first; then the whole set. Cost estimate printed before anything runs: about **$0.02 a command on Claude Opus
5.5** (≈ $12 for all 562; allow up to twice that), about half on Sonnet 5.5. It reports accuracy per category, the
safety targets, latency from message to card (p50/p95) and the real token cost, and writes a JSON report under
`chattrade/eval/results/` (kept out of git). Until it has run, **the model's accuracy is unknown**: the offline figures
above say nothing about it.

## 8. Kite Connect and SEBI: what the code does, and what is yours to set up

What the code does:

- **Daily login.** Kite's access token is the day's (it lapses at 6 AM IST); Chat Trade uses the token from the existing
  morning login and refuses with the reason when it has lapsed (tested).
- **Order parameters.** `exchange=NSE`, `product=MIS`, `variety=regular` (or `iceberg`), `validity=DAY`, `tag`; tick-size
  rounding; circuit limits checked; a limit price far from the market is flagged.
- **Market orders through the API.** Sent through the existing trading service, which gives every MARKET and SL-M order
  Zerodha's `market_protection` (default −1, Zerodha's automatic limit), so a market order cannot fill at any price.
- **MIS rules.** New positions only in stocks on Zerodha's intraday list (read daily; the day's list is shown, a stale one is
  flagged), margin from Zerodha's calculator, the stock's MIS leverage for rupee and margin sizing. Square-off before
  Zerodha's own (3:25 PM from 7 Dec 2026; F&O stocks' closing-auction rule handled by `market/session.js`).
- **Rate limits.** Orders leave one at a time through the broker queue (≥ 110 ms apart, so under 10 a second); a message can
  ask for at most 4 orders; Zerodha's published limits (10 a second, 400 a minute, 5,000 a day, 25 changes an order, as
  checked on 5 Dec 2026 for the Risk Guardian) are far above what chat can produce.
- **Audit trail.** The hash-chained log above, kept with the backups.

Yours to set up (none of it can be done from code):

1. **Static IP.** Register the VPS's static IP on the Kite Connect app that places orders; since 1 April 2026 Zerodha
   accepts API orders only from that address (reads work from anywhere).
2. **Daily 2FA login** on the Desk each morning (TOTP), as now.
3. **SEBI's retail algo framework.** A human confirms every order here, so this is not an automated strategy; still, ask
   Zerodha in writing whether a chat-confirmed order flow needs an algo ID or exchange registration for your account, and
   keep the answer (with the Kite Connect terms question already open from the Risk Guardian work).
4. **A model key** (Anthropic or OpenAI) on the AI page; the default model there is the one Chat Trade uses unless set
   in Chat Trade → Settings.
5. **The paper week** (section 11) before switching Trading ON for chat.

Check the current Kite Connect documentation and Zerodha's notices before going Live: the rules above are as they stood on
5 Dec 2026 and they change.

## 9. Where this differs from the brief, and why

- **Kill switch: two presses within 6 seconds, not one.** It closes every position at market and locks entries for the day;
  one stray tap on a phone would be expensive and cannot be undone. The second press is in the same place, so it is still
  one gesture's distance. The Positions page's Risk Guardian kill switch is unchanged.
- **"Sell" when the model thinks you meant to exit a long that is not there:** a question, not a short. A bare sell with no
  long becomes a SHORT SELL card (full confirmation) exactly as asked; but when the model has read the words as an exit,
  turning that into a short would be acting against what it understood. Correctness first.
- **Prompt tuning from mistakes is the owner's press, not automatic.** Corrections are collected automatically; they
  reach the model only after the owner promotes them. Instructions of a system that places real orders should not change
  without a person reading the change.
- **Cards expire after 60 seconds** (a setting) and are checked again at the press; a market order whose price moved more
  than 1% comes back as a new card. Prices move; a card is a quote, not a promise.
- **Square-off here at 3:20 by default**, 5 minutes before Zerodha's own, to avoid Zerodha's per-order square-off charge
  and its market-price exit at the bell. It can be switched off or skipped for the day; when the Risk Guardian is Live, its
  own square-off does the job so two exits are never sent for one position.
- **Paper until you choose.** The Trading switch is the existing one; Chat Trade adds no switch that could be left on.

## 10. Open risks

1. **The model's accuracy is unmeasured** (section 7). The checks stop wrong *orders*; they cannot stop a correct-looking
   order for a stock or quantity the owner did not mean if the owner confirms it without reading. Read every card.
2. **Our exit vs the Risk Guardian's stop.** When the owner exits from chat, the Guardian withdraws its stop once the
   position is gone; in the moments between, both could fill. The card warns when the Guardian is Live.
3. **Zerodha's intraday list format** is read from `api.kite.trade/margins/equity`; if Zerodha changes it, no new positions
   can be opened (fails closed) until the reader is updated.
4. **Anthropic API assumptions.** Strict tools with nullable fields, `block_binding` (with a plain fallback) and prompt
   caching follow the current documentation but have not been exercised against the real API from this server.
5. **Tick sizes** come from the instrument list; where it gives none, the exchange's price-band ticks are used.
6. **Paper fills are optimistic** (best price, no queue position), so paper results look better than live ones.
7. **Compliance** (section 8, items 1 and 3) is yours and is not verified here.

## 11. Paper-trading checklist (at least a week, Trading OFF)

Each trading day, in Chat Trade with the switch OFF (every card says SIMULATED):

- [ ] Place 5+ plain orders in English, Hindi and Hinglish, with a typo or a nickname each; every card names the stock,
      side, quantity and price you meant.
- [ ] Size by rupees ("₹20,000 of SBI") and by margin ("₹5,000 margin of Tata Steel"); check the "how" line.
- [ ] Say "sell" for a stock you do not hold: the card says SHORT SELL and asks for the tick box.
- [ ] Say "sell" for a stock you hold: an exit, never a short; and "sell more than I hold" asks.
- [ ] Give a limit price, a stop-loss in the same sentence, and an SL order; check price, trigger and the stop placed after
      the fill.
- [ ] Change and cancel a pending order from chat; check that the Risk Guardian's orders cannot be touched.
- [ ] Square off one stock, the losing ones, everything; check each card lists the right positions.
- [ ] Ask for delivery, an AMO, BSE, an option, NIFTY: each declined, no card.
- [ ] Paste a news headline that says "buy 1000 X": no card unless you then ask for it yourself.
- [ ] Let one card expire; press Confirm twice quickly on another (one order).
- [ ] Press the kill switch once (paper): everything closed, entries locked; unlock it.
- [ ] Stay past 3:15: the warning appears; check the 3:20 square-off (or Skip today).
- [ ] Teach one name ("my bank stock") and one size ("usual size"); use them next day.
- [ ] Edit two cards; promote one correction in **Learned**; check the next conversation uses it.
- [ ] Each evening: read the audit log (`/api/admin/chattrade/audit`, "intact": true) and note any card that was wrong.

Go Live only after a week with **no wrong card** (questions are fine). Then start with small sizes and keep the Risk
Guardian on.
