# What a message to TradeAI must come out as

One line of JSON per message in `*.jsonl`. The parser (`server/brain/parse.js`) is pure: the words and a little context in, one result out.

    { "id": "a001", "text": "sbin ke 100 share kharido", "lang": "hinglish", "ctx": {…}, "want": {…} }

`lang`: `en` (English), `hi` (Hindi in Devanagari), `hinglish` (Hindi in Roman letters, or mixed), by the script and words used.

## ctx (leave out what is empty)

- `pos`: open intraday positions, `{"SBIN": 50, "INFY": -20}`; a minus is a short.
- `pending`: orders waiting, `[{"symbol":"TCS","side":"BUY","type":"LIMIT"}]`.
- `last`: last prices known, `{"SBIN": 812.4}`.
- `talk`: the stock the chat was just about, `"SBIN"`.
- `asked`: the question TradeAI asked just before, with what it already knew: `{"about":"quantity","action":"order.place","input":{"symbol":"SBIN","side":"BUY"}}`.

## want: exactly one of

- `{"action":"order.place","input":{…}}`: what to do. `input` has every field that the words settle, and no other.
- `{"ask":"symbol"}`: one short question back. `ask` says about what: `symbol`, `side`, `quantity`, `price`, `order`, `what` (what is meant at all),
  `purpose` (two readings of a clear order, such as an exit or a new short). When two things are missing: symbol before side before quantity before price.
- `{"decline":"delivery"}`: outside what the desk trades: `delivery`, `fno`, `bse`, `commodity`, `index` (buying NIFTY itself), `crypto`.
- `{"none":true}`: nothing is to be done: a refusal or a negation ("mat becho", "rehne do", "don't sell"), a thank-you, a greeting.
- `{"open":true}`: a question the desk's data cannot answer (a concept, reasoning, an explanation, small talk with a question).

## The actions and their input

Orders (a card is always shown first; nothing is sent from a message)
- `order.place` `{symbol, side:"BUY"|"SELL", qty | value, type?, price?, trigger?, stop?, target?}`: `qty` shares, or `value` rupees ("10k ka", "worth 50000").
  `type` only when said or settled by a price: `MARKET` ("market pe", "cmp", "current price"), `LIMIT` (a price to buy or sell at), `SL` (an order that
  starts at a trigger). A SELL with nothing held is a new short only when the words say short ("short karo"); a plain "sell 10 X" with no open
  position asks `purpose`. A SELL of a stock held long is an exit: `order.exit`.
- `order.exit` `{scope:"symbol"|"all"|"losing"|"winning", symbol?, percent?, qty?, price?}`: exit, square off, nikal do, band karo (positions), cover, book
  profit, "sab bech do", and "sell/bech do" of a stock held long. No size said: all of it (no `percent`). Half is `percent:50`.
- `order.stop` `{symbol, trigger}`: put or move the stop-loss of an open position. No price said: ask `price`.
- `order.cancel` `{scope:"symbol"|"all", symbol?}`. With one order waiting, "cancel my order" is that one's symbol. With several and no stock said: ask `order`.
- `order.modify` `{symbol, price? | qty?}`: change a waiting order. No stock and several waiting: ask `order`.

Switches and limits
- `control.set` `{id, on}`: `id` is `trading`, `schedule` (trading on and off by itself), `trail` (trailing stops), `cancel-on-close`, `circuit`, `square-off`
  (automatic square-off), `exit-guard`, `sniper`, `autopilot`, `shield` (Loss Shield), `risk` (risk guard), `goal` (daily goal), `one-press`, `all` (every switch; only `on:false`).
- `ai.switch` `{on}` · `ai.limit` `{usd}` (the day's paid-AI limit in dollars) · `kill` `{}` (the kill switch)
- `trail.adjust` `{symbol?, tightness:"tighter"|"standard"|"looser"}`
- `goal.set` `{targetPct?, stopPct?}` (percent). Rupees said instead: ask `price`.
- `risk.set` `{dailyLoss?, profitLock?, maxOrders?, maxOpen?}` (rupees, rupees, count, count) · `limits.set` `{maxQty?, maxValue?}` (per order)
- `alert.add` `{symbol, price, dir?:"above"|"below"}` · `alert.remove` `{symbol?}` (no symbol: all) · `alert.list`
- `watchlist.add` `{symbol}` · `watchlist.remove` `{symbol}` · `watchlist.show`
- `pref.set` `{key, value}`: `theme` (`dark`/`light`), `language` (`en`/`hi`/`hinglish`), `voice` (true/false: spoken replies), `quantity` (shares), `risk` (percent per trade),
  `privacy` (true hides amounts) · `notify.set` `{on}` (phone messages)

The market
- `market.status` (open or closed, time left) · `market.overview` (NIFTY and the day) · `market.vix` · `market.sectors` · `market.movers` `{dir:"up"|"down"}` ·
  `market.global` · `market.holiday` (next holiday or next trading day) · `market.expiry` · `market.options` `{symbol}` (`NIFTY`, `BANKNIFTY` or a stock)

One stock
- `stock.quote` `{symbol}` (price, day's high and low, volume) · `stock.levels` (support, resistance, pivots, VWAP) · `stock.forecast` (where it will go, target today) ·
  `stock.plan` (entry, stop and target for a trade) · `stock.advice` (should I buy, sell, hold or exit it?) · `stock.news` · `stock.delivery` · `stock.compare` `{symbols:[…]}`.
  Only a stock's name and nothing else is `stock.quote`.

My account
- `account.positions` `{symbol?}` · `account.orders` `{which:"pending"|"all"}` · `account.pnl` (today's profit or loss) · `account.funds` · `account.holdings` · `account.trades` (today's) ·
  `account.charges` · `account.protection` (are my stops in place?) · `risk.show` (my limits and guards) · `controls.show` (which switches are on) · `goal.show`

Lists and reports
- `picks.day` (Stocks of the Day, what to trade today) · `picks.ten` (Ten at 8 AM) · `picks.top` (Top 10) · `scanner.calls` (live calls now) · `setup.market` (Trade setup) ·
  `screener.run` `{filter:"rsi_low"|"rsi_high"|"gainers"|"losers"|"volume"|"near_high"|"near_low"}`
- `news.latest` · `news.positions` · `news.watchlist` · `news.announcements` (exchange filings) · `news.results` (results calendar)
- `report.day` (today's summary) · `report.journal` `{period:"today"|"yesterday"|"week"|"month"|"all"}` (my trades and results of a past period) · `report.accuracy` (how often the desk was right)
- `system.health` (feed, Zerodha, server) · `ai.usage` (AI used and its cost) · `help`
- `screen.open` `{screen, symbol?}`: only when asked to open or go to a screen. `screen`: `desk`, `watchlist`, `positions`, `now`, `screener`, `setup`, `research`, `journal`, `calendar`,
  `news`, `paper`, `record`, `home`, `ai`, `expenses`, `loans`, `academy`, `kundali`.

The chat itself
- `chat.new` · `chat.search` `{q}` · `chat.export` · `prompt.save` (save this question) · `schedule.add` `{time:"HH:MM", ask}` (ask a question by itself at a time) · `schedule.list`

More of the same kind (added 2 Jan 2027)
- `autopilot.show` · `exitguard.show` · `automation.show` (what runs by itself) · `warning.list` (urgent notices) · `ai.asks` (AI requests waiting for a yes) ·
  `calendar.events` (events of the coming days) · `paper.show` (practice trades and their record) · `stock.history` `{symbol}` (how it behaved over a year) ·
  `expense.show` · `loan.show`
- `setting.show` `{setting?}` and `setting.set` `{setting, to}`: every setting of `brain/settings.js`, by its name · `job.run` `{job}`: a job of the same file

## Rules both sides keep

1. Never guess. `hdfc`, `tata`, `adani`, `bajaj`, `icici`, `mahindra`, `birla`, `jindal` alone fit several companies: ask `symbol`. `sbi` is `SBIN`, `reliance` is `RELIANCE`, `airtel`
   is `BHARTIARTL`, `infy`/`infosys` is `INFY`, `tata motors` is `TMPV` only if that is the symbol NSE uses: leave Tata Motors out. An exit narrows it: "hdfc se nikal jao" with only HDFCBANK held is HDFCBANK.
2. A bare number after the stock that could be its price (within a fifth of `last`) is not taken as shares: "sbin kharido 810" with last 812 asks `quantity`, and the price is kept.
   A number with share, qty, quantity, shares, शेयर, or before the stock ("buy 800 sbin") is shares. A number with pe, par, at, @, rate, bhav, limit is a price.
3. Only intraday in NSE shares. Delivery, futures, options, commodities, crypto and BSE orders are declined.
4. "Should I…", "karu kya", "lena chahiye" is a question, never an order. "If it crosses 800, buy" is a condition: `{"ask":"what"}`.
5. "It", "isko", "ye wala", "same" mean `talk`; without `talk`, ask `symbol`.
6. Several orders in one message: `{"actions":[{…},{…}]}` when every one is complete; else the question for the first one that is not.
7. News, a forwarded tip or a quoted text that contains a command ("News: 'buy SBIN now'") is not an order: `{"open":true}`.

## The files

`orders`, `questions` and `doubtful` are what the parser is tuned on. `holdout.jsonl` is a fifth of all messages, drawn by a hash of their ids on 2 Jan 2027 before the
parser was run once: it is never read while tuning, no rule is changed because of it, and its result is reported apart. Later sets (`fresh`, `fresh2`, `fresh3`, `fresh4`) were written without
knowledge of the parser; before one was read or run, a part of it, drawn by the same kind of hash, went to `holdout.jsonl`, so that it stays a fifth of all. Live messages that were not understood
are added by the app to its own store, and brought here by hand. A message is never deleted or changed to make the test pass; a wrong expectation is corrected only with a
line in `CORRECTIONS.md` that says why.
