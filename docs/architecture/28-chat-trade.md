# 28 · Chat Trade: NSE intraday orders from plain words

Written 5 Dec 2026 from the owner's request. Version `ct-1`. Code: `server/chattrade/`, the tool-calling additions in
`server/ai/`, `src/admin/chattrade/`, and a **Trade** tab on the TradeAI page (`/vdesk/tradeai`).

## 1. What it does

The owner types an instruction in any wording, in English, Hindi or Hinglish. A frontier model (Claude or OpenAI, the
one chosen in the AI settings) reads it with native tool calling. Deterministic code checks what the model asked for
and shows a **confirmation card**. Nothing reaches Zerodha before the owner presses Confirm on that card. With the
Trading switch ON the order goes to Zerodha through the existing trading service; with it OFF the same flow runs on a
simulated book, and every card and message says **SIMULATED**.

Scope, enforced in code whatever the model says:

- Exchange is always NSE and product always MIS. Neither is a field the model can fill.
- Only NSE cash stocks that are on Zerodha's intraday (MIS) list today. ETFs only when switched on.
- No delivery, holdings, AMO, carry-forward, BSE, futures, options, indices, commodities or currency.

## 2. The rule that shapes everything: the model understands, the code decides

There is no regex, keyword list or command grammar for the trader's words anywhere in the module. The model has tools
(section 4). Its read tools return facts. Its write tools (`place_order`, `modify_order`, `cancel_orders`,
`square_off`) place nothing: each hands a request to `validate.js`, which answers with a card, a question or a refusal.
The model never sees an API key, a broker client or an order endpoint.

Four layers stand between a sentence and an order:

1. **The schema.** Strict tool definitions (`strict: true` on both providers). Exchange and product are not in them.
2. **The server's own schema check** (`tools.checkCall`): a call that does not fit is answered as an error and never acted on.
3. **The validation layer** (`validate.js`, pure functions): instrument, quantity, price, order type, time window,
   positions, margin, the trading service's own limits and the Risk Guardian's pre-trade check.
4. **The owner's press** on the card. A card is fresh for 60 seconds; on Confirm everything is checked again against new
   prices and positions, and a material change returns a new card instead of an order.

## 3. Instruments (`master.js`)

- Kite's NSE instrument list (already downloaded once a day by the market service), EQ rows only, indices removed.
  Tick size is now kept in that list (`z`); where it is missing the tick is read from the order book, or a safe coarser
  grid is used.
- Zerodha's public intraday list (`api.kite.trade/margins/equity`: symbol, MIS margin %, MIS multiplier), read once a day
  and saved. Only stocks on it can be traded here. Zerodha leaves trade-for-trade (BE/BZ) series and most stocks under
  surveillance (ASM/GSM) off this list, so they are refused as "not allowed for intraday". If today's list cannot be read,
  a list up to three days old is used with a warning on every card; with nothing newer new entries are refused (exits are
  always allowed).
- `search_instrument` is a lookup over that list (exact symbol, then name words, then near spellings). It is data search,
  not command parsing: it is given what the model chose to look up.

## 4. The tools

Read: `search_instrument`, `get_quote`, `get_positions`, `get_orders`, `get_margins`, `get_session`.
Write (each only prepares a card): `place_order`, `modify_order`, `cancel_orders`, `square_off`.
Conversation: `ask_user` (a short question with tappable answers), `decline` (out of scope), `remember` (offer to save
the trader's own name for a stock or a size).

`place_order` carries `purpose` (`open_or_add` or `close_or_reduce`) as well as `side`, so the model must say whether a
SELL is an exit or a new short, and `inferred_fields`, the fields the model filled in without the trader saying them.

## 5. The validation layer (`validate.js`)

For every leg:

- **Instrument:** the symbol must equal exactly one tradable entry. A near miss is answered with the nearest candidates.
- **Side and purpose against real positions:** a SELL with no open intraday long is a **SHORT SELL**, labelled as such and
  always fully confirmed (demat holdings are never touched by MIS orders). A SELL marked `close_or_reduce` with no long,
  or larger than the long, becomes a question. A SELL marked `open_or_add` while a long is open becomes the question
  "exit your long, or open a new short?". The same mirror for BUY and shorts.
- **Quantity:** whole shares. Rupees → shares rounded down at the live price; margin rupees → shares with the stock's MIS
  multiplier; percent of the open position → shares rounded down, at least one. The card shows how it was worked out.
- **Order type and prices:** LIMIT needs a price, SL a price and a trigger, SL-M a trigger. Prices are put on the tick
  (towards the trader's advantage) and the card says so. Prices outside today's circuit band are refused. A stop trigger
  on the wrong side of the last price is refused in plain words. A limit more than 3% from the last price is flagged.
  MARKET and SL-M go with Zerodha's automatic market protection.
- **Iceberg:** LIMIT or SL only, 2 to 50 legs dividing the quantity evenly, order value at least ₹1,00,000.
- **Time:** new entries from 9:15 AM until a cut-off before Zerodha's MIS square-off (default 15 minutes before 3:25 PM,
  so 3:10 PM). Exits, changes and cancels until Zerodha's square-off. Outside: "intraday chat trading is closed".
- **Money:** margin needed (Zerodha's own `/margins/orders` answer, or value ÷ MIS multiplier when that cannot be read)
  against margin available; the trading service's per-order quantity and value limits; the Risk Guardian's pre-trade
  check (risk at its adaptive first stop, open positions, exposure, the day's loss lock and profit lock).
- **Sanity:** order value far above the owner's own usual (five times the median of their last chat orders, or above
  ₹2,00,000 by default) → fully confirmed and flagged; a stock at its circuit with no one on the other side; an exit
  larger than the position; a stock that is an ETF while ETFs are off.

**Confirmation.** Fast (one press, or Enter) only for a single small order (default ≤ ₹25,000) with no flag, nothing
inferred, not a short and not an iceberg. Everything else is full: a tick box naming what will happen, then Confirm.
Square-off of everything, several stocks at once, short sells, large orders and anything inferred are always full.

## 6. Executing (`engine.js`)

- Entries go through `trading.place`, exits through `trading.exit`, changes through `trading.modify`, cancels through
  `trading.cancel`: every order keeps the trading service's switch, limits, risk guard, the Risk Guardian's pre-trade hook
  and its audit trail. Each leg carries the card's own tag (`CT` + 8 characters, never the Risk Guardian's `RG…` form) and
  a request reference derived from the card and leg, so a double press or a retry finds the first answer and never sends
  a second order. A confirm whose answer was lost is resolved by finding the tag in today's orders.
- Order updates from the Kite ticker (the trading service's stream) move each leg through placed, open, partly filled,
  filled, rejected (with Zerodha's own reason) or cancelled, and the chat updates at once. Without the ticker the engine
  reads the order book again after 1, 3 and 8 seconds.
- A filled entry is handed to the Risk Guardian at once (`cue()`); it finds the position and protects it. A stop given in
  the same sentence ("buy 100 SBIN with stop 795") is placed as an SL-M after the fill, unless the Risk Guardian is Live,
  which places its own (two stops could open a reverse position); the card says which.
- Orders that belong to the Risk Guardian (tag `RG…`) are never changed or cancelled from chat, and are left out of
  "cancel all", with a note.

**1 Jan 2027: what random sessions found.** The engine was played against the mock Zerodha with made-up sessions (entries, exits,
square-offs, edits, late and double presses, thin trade, lost answers, restarts); a small seeded set of them is
`server/test/chattrade-reliable.test.js`. What changed:

- An entry that fills in parts has its stop for every part as it fills (one more SL-M each time), not only once the whole order is
  done. Positions that lag behind a fill are read again before "already closed" is believed.
- A plain exit ("sell my SBIN") is not refused because a stop rests for the same shares, or, at the market, because a target waits:
  they give way, for the shares the exit closes. A *target* beside a stop for the same shares is still refused, in words that say why.
- On a square-off card a resting stop is withdrawn with the exit, not before it, and is back when the exit is refused. Closing a part
  keeps the stop for the rest.
- A cancel whose answer is lost is looked up in the order book and asked once more; it is not left "uncertain".
- The kill switch and the square-off here try what did not go up to three times (an account that cannot be read, a refusal).
- An exit card pressed after the position has closed says so. It is never replaced by a card that opens the other way.
- An exit cancelled after a part of it filled: the trading service puts the stop back for the shares still open, and says so.
- An entry with no stop says so on its card, with a stop to add in one press (`stopHint`, the order ticket's own figure). Edit has a
  stop box too.
- An expired card has "Make it again" for half an hour: the same ask, the figures of now, a new card. No model is asked. An exit whose
  position has closed meanwhile is refused, never made into an entry.
- Offline, a press says that nothing was sent. When the answer is lost after the press, it says that pressing again is safe: one card
  is sent only once.
- What an exit waits for (positions, orders, funds) is asked of Zerodha again after three seconds of silence and the first answer is used
  (`trading/broker.js`, `_twice`): one stuck connection kept "Exit all" waiting for 15 seconds and then refused it. Reads only; an order,
  a change or a cancel is sent once.
- When the model's own words say that an order is placed and none is (a card still waits, the server refused, nothing was prepared),
  the server writes what is true under them (`agent.js`, `truth`). It reads the model's words, never the trader's.
- The paper book makes closing orders smaller, or withdraws them, when what they close is closed.

## 7. Time rules and the end of the day

At a warning time (default 10 minutes before Zerodha's square-off, 3:15 PM) the chat says which positions and orders will
be closed and offers **Skip today**. At the square-off time (default 5 minutes before, 3:20 PM) every pending NSE MIS order
is cancelled and every open NSE MIS position is closed with a market order, so Zerodha's own square-off (charged per order)
never runs. The owner asked for this in their brief; it is a setting that can be switched off. If the Risk Guardian is Live
its own square-off does this job and the chat only reports, so two exits are never sent for one position.

Since 1 January 2027 (the owner: a position forgotten at the end of the day is closed here before that stock's own time):

- The Trading switch's schedule goes OFF at 3:25 PM, not 3:15, so the square-off here can run.
- Each stock is closed `squareOffMin` minutes before **its own** square-off time at Zerodha (`trading.squareOffMinOf`). Kite's API
  does not give that time: it comes from `market/session.js` and the F&O list. Since 7 December 2026 it is 3:25 PM for every stock;
  from August to then a stock with futures went at 3:12 PM. Should it differ by stock again, one line in that table is enough.
- Until Zerodha's minute it looks again every 15 seconds: an exit that was refused, or a position opened after 3:20 (in Kite, say),
  is closed then. The same refusal is said once. From Zerodha's minute nothing is sent.
- BSE intraday positions are closed too. Delivery (CNC) is never touched.
- From that time a new intraday entry in the stock is refused, with the reason; an exit never is.
- Ten minutes before the end, and when something was closed or could not be, every page says so (a critical alert).
- With the switch turned OFF by hand nothing is sent; the alert says that this server will not close it.
- Since the same day every open intraday position is also closed a little before a circuit limit: docs 68.

## 8. Safety on real money

- **Orders come only from the owner's typed message** in this chat (`POST /api/admin/chattrade/message`). Nothing else in
  DrishtiAI (news, AI analysis, web pages, other features) can start a turn. Tool results are data and the system prompt
  says so; even a model fooled by text inside one can only produce a card that the owner must confirm.
- **Paper when Trading is OFF.** The same flow on a simulated book: fills at the live best price (limits and stops when the
  price crosses), positions marked to the market, every message and card labelled SIMULATED.
- **Kill switch** on the chat (two presses): cancels every pending NSE MIS order, closes every NSE MIS position, and locks
  chat ordering until the next session.
- **Model down or slow** (no answer in 30 seconds, an outage, a rate limit, no credit, no key): nothing is placed, the chat
  says so with the reason and links the manual order panel, and nothing falls back to guessing.
- **Audit log** (`chattrade/audit`, append-only, each line chained to the one before by a hash): the exact message, the
  model's tool calls and words, every validation result, the card, the owner's press, the order requests and answers.

## 9. The model request

- Anthropic: Messages API with `tools` (strict), `tool_choice` auto (forced tool use is refused by the current models),
  adaptive thinking with `block_binding: drop_block`, effort from the settings (default medium). The conversation is
  append-only and its system prompt is frozen when it starts, so earlier thinking stays valid; server facts for each turn
  (clock, mode, saved names) go in a mid-conversation system message after the owner's words.
- OpenAI: Chat Completions with strict functions; the same transcript, rebuilt in OpenAI's shape.
- Through the AI service's engine: the credit guard (a message is a click), the lanes and the board. No server-side
  fallback inside the tool loop: a declined request places nothing and says so.
- At most six model rounds a message; the turn ends as soon as a card, a question or a refusal exists.

## 10. Learning the owner's words

- **Saved names:** "my bank stock" = HDFCBANK, "usual size" = 50 shares, saved only on the owner's press, sent with every
  turn.
- **Examples:** every edited card and every answered question is kept as a candidate (message → what it finally meant).
  The owner promotes candidates to examples on the Learning panel; examples go into the system prompt of new conversations.

## 11. Evaluation (`server/chattrade/eval/`)

- 500+ commands with the expected structured result, in categories: plain orders, rupee and margin sizing, percent of a
  position, conversation context, nicknames, typos, Hinglish, long/short ambiguity, exits, changes, cancels, queries,
  multi-step, adversarial, and requests that must be refused (delivery, holdings, AMO, BSE, F&O, index, commodity, non-MIS,
  after hours).
- **Locally, without a model:** the expected tool call of every command goes through the real validation layer and the
  engine against the simulator; adversarial wrong calls check that no wrong product, exchange or instrument can get out.
- **With the real model** (`node chattrade/eval/run.js --model … --yes` on the VPS with the owner's key; the cost estimate is
  printed first and nothing runs without `--yes`): the same cases through the real agent, scored per
  category on the safety-critical fields (side, stock, quantity, price, long or short), refusals, over-asking, and the
  time from message to card.

## 12. What is the owner's to set up

Static IP whitelisted in the Kite developer console; the daily Kite login (2FA); an Anthropic or OpenAI key in the AI
settings; Zerodha's written answer on Kite Connect terms clause 2(e) and NSE's undertaking for tech-savvy retail clients;
a week of paper trading with the checklist in `29-chat-trade-report.md` before using it with Trading ON.

**1 Jan 2027, the stop of a limit that fills at once.** A limit on the far side of the market fills at the market's price, so its stop is
judged from that price (a short at ₹800 with the stock at ₹810 and a stop at ₹806 was behind its stop from the first second; it is refused
before the press). A stop-entry's stop is judged from its trigger. A stop the exchange rejects after taking it says that the position has none.
