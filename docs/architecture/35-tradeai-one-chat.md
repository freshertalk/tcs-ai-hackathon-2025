# 35 · TradeAI: one chat for questions and commands (11 Dec 2026)

The owner's request: TradeAI should act on anything typed in everyday English, Hinglish or Hindi — research, buy, sell,
stop-loss, trailing stop, Trading ON/OFF — from one place, and feel like a first-class chat assistant.

This note says what was built, what was deliberately not built, and what has not been tried on a real model.

## 1 · What changed for the person typing

- **One box.** A question and a command are typed in the same TradeAI box. A command (an order, a stop-loss, the Trading
  switch, a trailing setting, an alert, the watchlist, the day's goal, "open the chart") is answered in the same thread by
  the **order desk** with a card. A question is answered by the analyst as before.
- **Three languages.** "buy 100 SBIN", "100 sbin kharid lo", "एसबीआई के 100 शेयर खरीदो" are the same instruction. Company
  names in words ("state bank", "टाटा स्टील") become symbols only when today's instrument list has them.
- **Nothing happens without a press.** Every command ends in a card: an order card (as in Chat Trade) or a new *control
  card*. Trading OFF → the order is SIMULATED in the paper book and labelled so. Turning Trading ON always needs the tick
  box and says "real money".
- **Quick commands** above the box (Buy, Sell, Stop-loss, Trail, Exit, Alert, Protected?) only write the first words in the
  box; the Trading pill shows LIVE / SIMULATED and, pressed, asks for the switch card.
- **Act on an answer.** Under an analyst's answer about a stock: Buy / Sell / Stop-loss / Alert buttons that fill the box.
- **Microphone language**: EN / हि beside the microphone.
- Chat Trade's own view is unchanged and still there; a question typed there can be handed to the analyst.

## 2 · How a message is routed

1. `POST /api/admin/tradeai/ask` (superadmin, no attachment, not an edit): `server/ai/lingo.js` `desk(text)` is a
   **signpost only** — does this read like a command or a question? It never reads the order.
2. A command → the reply is `{ handoff: "trade" }`, no analyst job, no model spend. The page posts the same words to the
   one Chat Trade door (`POST /api/admin/chattrade/message`, now with `conv`). The model reads the instruction and calls
   strict tools; `validate.js` / `controls.js` decide; the card is returned.
3. The two chats are linked on the conversation (`conv.trade = { chat, chats }`); the page merges both message lists by
   time (`src/admin/tradeai/thread.js`).
4. If the order desk decides the words were a question after all (`ask_analyst`), the page asks the analyst once with
   `as: "ask"` (never rerouted).

Invariants kept: exactly one `chatTrade.message(` and one `chatTrade.confirm(` in `app.js`; the four order tools are
still the only ones that prepare an order; NSE + MIS constants; superadmins only; Trading OFF refuses every real order.

## 3 · New tools of the order desk (`server/chattrade/tools.js`, version `ct-2`)

| Tool | What it does | Ends in |
|---|---|---|
| `get_protection` | switch, Guardian mode, each open position's stop | words |
| `get_levels` | the desk's level map for a stock (for "where should the stop be?") | words / a question |
| `set_trading_switch` | Trading ON / OFF | control card |
| `set_trailing_stop` | Risk Guardian: tighter / standard / looser for a stock or all | control card |
| `set_price_alert` | one-time alert at a price | control card |
| `change_watchlist` | add / remove a stock | control card |
| `set_daily_goal` | day's target % / stop % | control card |
| `open_screen` | a link to the Desk, Positions, Journal… | link |
| `ask_analyst` | hands a question back to the analyst | hand-off |

A control card is re-checked at the press: if anything changed since it was made, nothing is done and a fresh card is shown.

## 4 · Deliberately not built (the owner's decisions)

- **A fixed-distance trailing stop** ("trail by ₹5 / 1%") that keeps moving a real stop order by itself. That would be a
  second place that sends orders without a per-order approval; the Risk Guardian is the only such place by the owner's
  rule. From chat, trailing = the Guardian's distance per stock (tighter/standard/looser), and one-time stop moves by card.
- **Switching the Risk Guardian to Live from chat.** Live stays behind the owner's own switch and typed words on Positions.
- **Automatic orders of any kind.** Every order is a card.

## 5 · Cost

- Routing, instant data answers, the cards' checks: no model.
- Each command message is one model turn of the order desk (the same paid model Chat Trade uses). A typed message is the
  click that allows it.

## 6 · Checked, and not checked

Checked (offline, mock Zerodha, scripted model):
- server suite 1,652 / 1,652; client suite 795 / 795;
- evaluation set grown to 628 cases (51 control, 15 analyst hand-offs, three languages): every target met offline;
- routing: 538 of 542 order phrasings of the evaluation set go to the order desk (the other four are not orders);
- the page driven by hand against a fake Zerodha: Trading OFF/ON card, buy in Hinglish and Hindi, stop-loss with the
  price asked, trailing, alert, protection reading, chart link, saved chat reopened with both halves;
- both themes at 375 / 768 / 1024 / 1440: lowest text contrast 4.69:1, nothing overflowing.

Not checked:
- **a real model** — the order desk's understanding of Hinglish/Hindi was tested with scripted answers only; the real-model
  evaluation (`node chattrade/eval/run.js --model … --yes`, about $0.02 a case) has never been run;
- **anything Live** — no real order was placed, no real switch was touched;
- the microphone in Hindi on a real phone.

## 7 · Files

`server/ai/lingo.js`, `server/chattrade/controls.js`, `server/chattrade/{tools,agent,prompt,engine}.js`,
`server/chattrade/eval/*`, `server/ai/tradeai.js`, `server/app.js`, `server/test/chat-central.test.js`,
`src/admin/tradeai/{TradeAI.jsx,TradeSide.jsx,thread.js,TradeCentral.test.js,tradeai-chat.css}`,
`src/admin/chattrade/{ChatTrade.jsx,chattrade.css}`.

## 1 Jan 2027: only what is needed on the screen, and exits without a model

The owner: "Keep TradeAI UI clean, minimalistic, only required things on screen, strong backend logic, smoother and reliable".

- **The empty chat** is a greeting, one line, the box, four suggestions and "All prompts" (the Prompt library, where the topic
  chips and the instant prompts now live). It had over thirty buttons and scrolled on every screen; it now fits one window at
  1440, 820 and 390 px. A test holds it to ten buttons.
- **The box** has five controls: `+`, the Trading pill (LIVE or SIMULATED, always in sight), one "how to answer" menu (mode,
  model, thinking, the microphone's language), the microphone and Send. The order words (Buy, Sell, Stop-loss…), files, voice
  mode are in `+`.
- **The top bar**: the session, Nifty 50 and Bank Nifty, the day against its goal. A phone's bar shows the session only when Kite
  is not connected; its foot has four places (Chat, Prompts, Trade, Chats), and the engines and desk cards are in the Chats drawer.
- **An answer** starts with one short line ("From the desk's data · 0.2s", or the model's name and time); the steps, models
  and tokens open from it. When a model was expected and none answered, that line says so.
- **The prompt list no longer covers the answer.** The box takes the focus back after a question, which opened the list over
  the reply. In a running chat it now shows only while you type.
- **Exit all / Cancel all orders** are buttons, in `+` and under a "the model did not answer" message. The rule of doc 28 stands:
  no code reads the trader's words. A button has no words to read, so it goes straight to the `square_off` / `cancel_orders`
  checks (`engine.js`, `QUICK_ACTIONS`, `POST …/chattrade/message { action }`), and works with no key, during an outage, and while
  another sentence is still being read. The same card, the same Confirm.
- **Checked in a browser against a slow, a failing and an unreachable model** (1 Jan 2027). An exit pressed while the model writes shows
  its card in about 0.1 s. An exit pressed while a new chat's order is still being read keeps the screen: the order's card used to take its
  place, and now waits in its own chat, which is said. With no connection the question returns to the box, and an order says that
  nothing reached Zerodha (it used to say "it may have gone through"). While an answer is written, one line shows the current step.

## 1 Jan 2027: an answer that can be relied on

The owner: "Make TradeAI most reliable chat based trading platform and intraday trading advisor". TradeAI was asked over 2,000 made-up
questions while the model answered badly in every way it can (junk, half an answer, wrong shapes, invented prices, refusals, no
connection).

- **An answer of the wrong shape** showed the reader a line of code's own error. What is usable is shown; an answer with no words
  counts as none, so the next model is asked, else the desk's own arithmetic answers (`mixture.js` `read`, `tradeai.js` `_clean`).
- **Plans are checked in every answer**, not only when one stock is named (`grounded.js`). A line about one stock is held to that
  stock's own price; "buy at 815, stop 830" is a long with its stop on the wrong side, not a short. In an answer about several stocks
  only the line that failed is taken out. With a picture attached only the order of the prices is checked, since they may stand in it.
- **A promise of profit** ("guaranteed", "sure shot", "risk-free") is taken out of an answer, and that is said.
- **Plain questions with a trading verb** ("best stock to buy now", "is SBIN a buy", "buy or sell NIFTY") go straight to the analyst.
  They took one model's wait more, through the order desk. All commands of the evaluation still go to the order desk (a test holds it).
- **The order desk's model answering badly** was tried the same way (over 1,600 messages: empty words, unknown tools, wrong fields,
  fourteen calls at once). Nothing was ever placed without the press. An empty answer left an empty bubble: now a question or a "no"
  without words goes back to the model, and an empty end says that nothing was prepared.
- **After the press** the card shows its result at once, from the press's own answer. A sent card keeps the order and what became of it, not
  the checks from before; a cancelled, edited or run-out card is one line; "sent", "filled", "stop placed" are a line each with the time.
  Messages over the box come only when something did not go as meant.
- **What could not be read is said, and is never "none"** (`test/tradeai-notread.test.js`). With Zerodha slow, down or logged out, "my
  positions" said "You have no open positions" when the read ran out of time, and an entry was given on a stock whose live price had
  not come. Now the answer starts with what was not read and why; positions, orders, funds and the day's goal are answered "could not
  be read" without a model; and while the market trades, no entry, stop or target is given without the live price.
- **An order is never refused for the questions asked before it.** Every message of the box passes `POST /tradeai/ask`, which took 30 in
  ten minutes: the next one was refused, "exit now" too. An order now goes on to the order desk before questions are counted (60 in ten minutes).
- **An order does not wait for the conversation's record.** The conversation is read and written in the database before and after the
  order desk is asked. With the database away an "Exit all" hung with it, and in a chat deleted in another window it was refused. The
  record now gets 1.5 seconds; without it the card is made in a chat of its own and shown on the same screen.
- **An answer is shown even when its chat cannot be saved** (the database slow or away): the line under it says so. A question whose
  answer never ended stops counting after six minutes, so it cannot refuse the next ones.
- **A connection that drops while an answer is written does not lose it**: the page goes on asking for about two minutes and says so; a
  server restarted meanwhile is said, with Retry. A question the server did not take, for any reason, goes back into the box; a refused
  Retry keeps the old answer; a chat deleted in another window lets the next press start a new one.
- **A size uses what was said.** "50000 me SBIN kitna lu" and "100 rupay risk par" were read as the whole margin's size. A named amount is now
  the capital or the risk; a number that is not understood sends the question to the model. The quantity is held to five times the money, the
  target is the first level at least as far as the stop, and the nearer levels are named. "Hold it overnight?" is first told that an
  intraday position is closed the same day (`route.js`, `lingo.js`).
- **A number is read whole.** The point and the commas inside a number were taken out of a Hinglish question ("stop 807.85" reached the desk
  as "807 85", "20,000" as "20 000"); they stay now, and "max loss 2000" is the risk, not the capital.
