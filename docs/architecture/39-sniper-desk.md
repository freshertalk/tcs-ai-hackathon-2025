# 39 · The sniper desk

**Status, 28 December 2026: built and tested against a simulated Zerodha; pushed. Measured on the VPS's real history the same day: no kind of shot makes money (section 4a), so the sniper offers no real order.**

Started 28 December 2026 from `docs/prompts/drishtiai-sniper-desk.md`. Each section says what is built, what is measured and what is not.

Nothing here promises profit. Every figure says where it was measured. Real figures exist only on the VPS.

## 1. Gaps named in the brief

| Gap | Confirmed? | What was done |
| --- | --- | --- |
| The ticket's stop is not sent with the entry | Yes. `TradeContext.jsx` keeps an offer ("Place the stop…") in the page's memory only. Page closed or offer missed: no stop at Zerodha | Done for the sniper: one press sends the entry, and the server sends the stop for what fills, page open or not. The ordinary ticket offered it after the fill until 31 Dec 2026; since then the server sends it at the fill for the ticket too, unless the owner unticks that (55-real-feedback.md, "The stop goes by itself at the fill") |
| Loss popups need an open page and the live stream; the phone gets nothing for them | Yes. `critical` alerts reach open pages; `notifier` (Telegram, WhatsApp) is used for locks and reports, not for exit proposals | Done: a loss proposal and a ready shot go to the phone too, when Telegram or WhatsApp is set up |
| Entry with no stop measured at 2%; day's loss before charges | Yes | The day's loss is now counted after charges, on the page and the server. The assumed 2% stays: a setting, and said in the refusal |
| `trading/risk.js` overlaps the Loss Shield | Yes | Both kept. The Loss Shield owns the loss limits; the risk guard is an optional extra (orders a day, open positions, profit lock, a rupee limit). Whichever is reached first acts, and the page says so |
| VPS bench results not in the repository | Yes; only the owner can bring them | command prepared (section 4) |
| Chat Trade never evaluated against a real model | Yes; needs a paid key, owner's step | listed in section 12 |
| Weight budgets at their limits | Yes | section 10 |
| Order ticket header under 4.5:1 | Yes: white on `rgb(91,156,245)` 2.79 dark, on `rgb(61,127,224)` 3.95 light | Fixed: 4.5:1 or better in both themes |

## 2. Design

- `server/market/shotodds.js` (pure): the measured odds. Buckets are side → set-up → backdrop (market and sector) → time of day → quality band. The detector's own quality band stands in for the plan's grade, because the grade reads the order book and history holds none.
- `server/market/shotrules.js` (pure): ways of leaving a trade, replayed on the same shots.
- `server/shotbench.js`: runs both over the stored year at night, writes `market/shots.json`. `server/measure-shots.js`: the same from the command line, writes one file to bring back.
- `server/market/sniper.js` (pure): states, checklist, hysteresis. `server/sniper.js`: the service, driven by the scanner's own loop (no new timer).
- The press goes through Chat Trade's engine, which already sends an entry with its stop, follows partial fills, and retries an owed stop after a restart.
- Early exits for a real position are Exit Guard proposals; for a simulated shot, the same popup over the paper book.

## 3. The sniper states and the ready checklist

**Built: yes. Tested: rules, service, a whole made-up day, four widths, both themes. Live session: no.**

Per stock and side: **waiting** (nothing builds) → **forming** (a lean or a set-up, ground not ready) → **armed** (ground ready, waits for the trigger or the price) → **ready** (every check on two readings in a row). Two bad readings take *ready* back; a check marked "at once" takes it back immediately. The same shot is not offered twice within 15 minutes.

| Check | Needs | Kind |
| --- | --- | --- |
| Live price | under 15 s old | ground, at once |
| Time | 9:30 AM to 2:45 PM (9:20 AM for opening set-ups), 45 minutes left to the square-off | ground, at once |
| Market and sector | both lean the shot's way from today's open | ground |
| News and events | no results, corporate action, F&O ban or adverse news | ground, at once |
| Shots left | 3 a day; none in a stock stopped out today or already held | ground, at once |
| Set-up | one has fired on this side | trigger |
| Grade | the trade plan is A (B can be chosen) | trigger |
| Price at entry | at most 0.25R past the entry, at most 0.5R against | trigger |
| Room | no level before 90% of the way to the target | trigger |
| Spread and size | spread at most 0.1R; the book holds the size | trigger |
| Loss Shield | allows the order at this size | at once |
| Measured odds | clears the bar in section 4, else practice only | trigger |

Other defaults: 15 stocks at most, countdown 90 s, entry withdrawn after 45 s, practice on, phone on, half at 1R on. **None of these is measured: they are cautious first values**, all changeable under Limits (`DEFAULTS` in `server/market/sniper.js`).

Decisions:
- **The limit price is the chase line itself**, so size and risk are worked out at the worst price the shot may pay; it fills there or better.
- **Practice shots are simulated only.** With Trading ON, a shot whose odds are not measured is recorded and never offered as a real order.
- **No way of leaving is offered on a real position** unless it passed the replay (section 5). A losing real position goes through the Exit Guard's popup.
- **A shot under way is finished** (withdraw, stop, exit) even if Trading is switched OFF in the middle; only new entries stop.
- **The room rule is not part of the measured odds.** It is an extra filter from the brief and makes shots rarer.

What the made-up day found in the sniper itself, all fixed in `5fd13d6`: a break was refused by the day's high it had just made; a shot closed by the day-end square-off lost its result; a simulated shot looked closed when Trading was switched ON under it.

## 4. The measured odds

**Built: yes. Measured on real history: yes, 28 December 2026 (section 4a).**

The rules (`shotodds.js`): entry at the next bar's open with slippage; stop first when one bar holds both; charges as on Zerodha; the low end of a 95% range must beat break-even for the plan's reward, risk and costs; the kind of shot (set-up, side, backdrop) must have made money after Holm's correction for the number of kinds tried; at least 60 shots over 20 days. Stocks move together, so counts are cut by the design effect their day-to-day scatter shows.

Checked on made-up data with a known truth: a real 62% edge clears; 560 break-even kinds of shot let at most 3 through; predictions use earlier days only.

## 4a. What the real history said

Measured on the VPS: 193,056 shots, 100 stocks, 270 sessions (21 November 2025 to 24 December 2026), ₹1 lakh a trade, slippage 0.02% a side. "Before charges" still includes slippage.

| | Shots | Hit | Charges | Before charges | After charges |
| --- | --- | --- | --- | --- | --- |
| Short | 97,617 | 31.7% | 0.41R | −0.11R | −0.53R |
| Long | 95,439 | 30.3% | 0.39R | −0.17R | −0.56R |
| Market and sector with it | 81,140 | 31.0% | 0.38R | −0.13R | −0.51R |
| Market or sector against it | 83,378 | 31.0% | 0.43R | −0.15R | −0.57R |
| Strong quality | 125,880 | 31.9% | 0.36R | −0.12R | −0.48R |
| Usual quality | 67,176 | 29.3% | 0.48R | −0.17R | −0.65R |
| Gap set-ups | 1,133 | 29.7% | 0.14R | −0.01R | −0.16R |
| All other set-ups | 191,923 | 31.0% | 0.40R | −0.14R | −0.54R |

- **0 of 74 kinds passed.** Only 4 of the 74 were above zero before charges, and one after (short gap fade on a flat market, 109 shots, +0.09R, t 0.6: within luck).
- **The stops are too close for the costs.** A stop is held between 0.4 and 1.6 five-minute ATRs, typically about 0.2% from the price. Charges are 0.083% of ₹1 lakh for the round trip, so they take about 0.4R of every trade. A larger order pays less (0.045% at ₹5 lakh), but the trades lose before charges too, so size does not rescue them.
- **The filters hardly help.** The market and the sector agreeing changes the hit rate by nothing. Strength adds 2.6 points.
- **The higher the promised odds, the more wrong they were:** said 46.5%, happened 35.7%.
- **Ways out:** none passed over all set-ups together. "Half at 1R, stop to entry" costs 0.05R a trade. Five set-up and rule pairs passed on their own (trend-pullback and vwap-reclaim with a VWAP trail, vwap-reclaim and pd-break with an ATR trail, noise-break with the target extended): each loses less, and each still loses.
- **Not covered:** the order book, news and the trade plan's grade have no history. They would have to add more than half an R a trade; nothing here suggests they can.

**Judgement:** do not loosen any limit. These set-ups at these stop distances should not be traded. A second measurement is worth making only with a few ideas fixed beforehand: stops wide enough that costs are at most about 0.1R (1% or more from the price), held to the square-off, few trades a day, gap set-ups first; chosen on the earlier sessions and judged once on the latest.

## 4b. Every combination, tried honestly

The owner asked for all permutations and combinations. `node server/measure-wide.js` (`server/market/wideshots.js`) tries 22,680: fourteen simple ideas (gap carries on or closes, unusually busy, yesterday's strong close, the morning's leader, an unusual move, the week's trend, most in both directions; and four about levels: yesterday's high or low broken, broken and lost again, the opening range broken, the highest or lowest of two weeks broken) × two levels × five times of day × three market filters × longs, shorts or both × one or three trades a day × three wider stops (0.75% to 4%) × three ways out (square-off, twice the risk, trailing). Charges on ₹1 lakh and slippage are taken off every trade.

- **The danger is luck.** Among thousands of combinations some look brilliant and mean nothing. So each day's results get a random sign, a thousand times over, all combinations together; the best combination of each made-up history shows what luck reaches. A real one must beat 97.5% of those.
- **Two parts.** Chosen on the older 70% of the sessions; at most three finalists are then judged once on the newest 30%. If none passes the first part, the newest sessions are not read.
- **Tested on made-up markets first:** in 60 random markets without charges 5 reached the last check and none passed it; an edge of 1.2% a day on gap days was found in 20 of 20; an edge that died before the newest sessions was refused; nothing after the deciding time changes what was known.
- **Result: see section 4c.**

## 4c. What the search found

Run on the live server on 28 December at 4:30 AM: 100 stocks, 256 sessions (11 December 2025 to 24 December 2026), chosen on the sessions before 2 September 2026.

| | |
| --- | --- |
| Combinations tried | 22,680 |
| With enough trades to judge | 16,668 |
| Above zero after costs on the older sessions | 2,617 (16%) |
| Best score (t) | 2.63 |
| What luck alone reaches among so many | 3.62 usually, 4.49 in 1 of 20 tries |
| Passed | **none** |

**Plainly: not one combination of these fourteen ideas is shown to make money.** The best looking one, a gap carrying on at 9:30 AM with the market, one trade a day, made +0.40R a trade on 71 trades. Searching pure noise this widely gives a better looking one every time, so it is not a reason to trade it. The newest sessions stay unopened, so they remain a fair test for later.

What can be learned: in their plain form the ideas made between −0.07R and +0.09R before costs, and costs took about 0.1R a trade. Wider stops cut the cost of a trade from 0.4R (section 4a) to 0.1R, which is a real improvement, but there was little underneath to keep. The two best plain ideas, the gap and the leader carrying on, are close to nothing after costs. Trading against the move lost clearly.

These forms go on trial on paper every evening (4d). Until one proves itself there, none of them should be traded with real money.

## 4d. Set-ups that prove themselves, every evening

The owner asked for a tool that becomes better day by day, by itself. "By itself" means the research: finding, testing, choosing, promoting and dropping. An order still needs the owner's press, and every other check stays in front of it.

| Part | What it does | Where |
| --- | --- | --- |
| Older history | 5-minute bars of the NIFTY 100 back to five years, downloaded once from the owner's Zerodha in quiet hours, about 20 requests a stock, carried on where it stopped. Kept on the cold shelf, out of the backups (it can be downloaded again) | `server/deephistory.js` |
| Evening search | Every combination of 4b again: the first time, after 20 new sessions, when the stored history has grown by a quarter, or when the search changed. In a process of its own with its own memory | `server/factory-job.js` |
| Trial | What passed the search goes on trial, then the best of the rest, one an idea, eight places. Every evening the finished session is added on paper, after costs | `server/market/proof.js` |
| Judgement | Only after 20, 40 or 80 trading days (40, 80 or 160 for one that had not passed), on exactly those days. It must pay after costs, also with worse slippage, and beyond luck. The ones that had not passed share one 5% chance of a false alarm between all of them, however many are tried; one that had passed may use 5% at each look, on top of the search it already survived | `proof.js` |
| Dropped, retired | It lost at a look, fell 8R from its best point, or never proved itself: dropped, and never tried again. A proven one whose newest 40 trading days lost: retired | `proof.js` |
| Live | At 9:30, 9:45, 10:15, 11:15 and 1:00 PM the living set-ups read the scanner's bars with the search's own arithmetic. On trial: listed as paper. Proven: an alert and a button that opens the order ticket | `server/setupfactory.js` |

Tests on made-up markets: with a real edge planted, it is found, proves itself on later sessions and is announced once; with none, nothing is ever called proven; 3,000 worthless set-ups followed to their end gave fewer than 2% false proofs; the live picks equal the evening's own for the same day.

**Known limits.** Today's NIFTY 100 is not the list of five years ago, so stocks that fell out are missing and the past looks a little better than it was. Entry is taken at the price of the deciding minute plus slippage. Nothing can be called proven before 20 trading days have passed. Being proven is not a promise: it means luck is an unlikely explanation so far.

## 4e. The opening forecast

Before the open the desk reads GIFT Nifty. It was measured against the close of the nearest NSE Nifty future, and GIFT may already follow the next month's contract, whose premium is about 0.4% larger. Close to expiry that premium was shown as a gap up: on 28 December at 3:48 AM the Desk said +0.48% while GIFT itself was down 0.19%.

- In the last ten minutes of every session GIFT and the Nifty are now noted together. Only what GIFT does after that moment counts as the overnight move, whatever contract it follows.
- Without that note (the first night, or the desk was not connected at the close), within four days of an expiry both contracts are weighed by how usual such a gap is.
- The index's cue is corrected by its own record: its average error as before, and now also its size, once 10 mornings are scored.
- A stock's own pattern may use the Nasdaq's move since the last Indian close, and only for a stock whose newest 60 openings it would have forecast better. It needs the overseas data key.

How much better the openings become is measured by the existing 9:16 AM scoring, on the server. It is not known yet.

## 4f. Why the live server kept stopping its evening work

Read from the server's own log on 28 December:

| Found | Effect | Repair |
| --- | --- | --- |
| Every headline was tested against about 9,000 company names one by one | Seconds of the processor at every reading of the news | Names are looked up by the words of the headline: 120 headlines went from 1,936 ms to 78 ms on the same computer |
| Four services check their old calls every five minutes, and each opened a stock's whole year to read one day, for every waiting stock in one piece. The forecaster never set aside a call that could not be checked, so it asked again for ever | The whole site froze 9 to 14 seconds every five minutes, market hours included | A stored day is read once and remembered, with a pause after each stock; a call that can never be checked is set aside |
| 160,000 rows handed to one call in the forecaster's training | "Maximum call stack size exceeded": the 5 and 15-minute forecast had stopped learning | Added one by one |
| The Risk Guardian's weekly calibration never paused | Freezes of 48 to 60 seconds, then a restart by the watchdog; it never finished | A pause after every 40 trades |
| The memory limit (1 GB) was smaller than the evening's work needs | 46 planned restarts in 8 days; several evening jobs never finished | 2 GB, heap 1.5 GB, and the server reads the same number as pm2 |

## 5. Early exits, replayed

**Built: yes. Replayed on real history: yes; none is kept.** Change per trade over all set-ups, earlier part and latest part:

Each rule changes one thing against the plan as sent, reads a bar only once it has closed, and acts at the next bar's open with slippage. Kept only if it helped in the earlier part of the history **and** in the latest part, over at least 100 trades on 30 days, t at least 2.5.

| Rule | Reads | Replay |
| --- | --- | --- |
| The level is lost | a close back beyond the far end of the bar that made the shot | −0.007R, −0.009R: dropped |
| VWAP crossed back | a close on the wrong side by a tenth of an ATR | −0.002R, −0.004R: dropped |
| The market turned | the average move 0.25% against since the entry | −0.001R, +0.001R: dropped |
| No follow-through | under 0.3R at best in 20, 30, 45 or 60 minutes, and losing | −0.001R, 0: dropped |
| Too far against it, too soon | 0.4R to 0.8R against in the first half hour | −0.004R, −0.004R: dropped |
| Order flow flipped | not in 5-minute history | **not shipped as a reason** |
| News against the position | no history by the minute | shipped as a warning to look, labelled not measured |

## 6. Keeping a winner, replayed

**Built: yes. Replayed on real history: yes; none is kept over all set-ups (section 4a).** The best way per set-up is picked on the earlier part and used only if it also beats the plan in the latest part (t at least 2).

Tried: half at 1R with the stop to the entry; an ATR trail; a VWAP trail; higher lows; the target extended while strong; out 30 minutes before the square-off; giving back at most 25, 40 or 60% (the Exit Guard's idea).

- **The Exit Guard's thresholds were not tuned.** The give-back rule at 25, 40 and 60% made results worse on real history (−0.008R and −0.014R at its best setting), on these set-ups' trades.
- **Share of each winner kept:** the Journal shows it per trade and the Retrospective per day. No figure is given here: this computer holds none of your trades that I may read.

## 7. Bugs found

Severity: **H** can lose money or show a wrong figure that decides a trade; **M** wrong, but limited; **L** small. "Reproduced" means I saw it happen in a test, not only in the audit.

### 7a. Orders, live streams (audit of 28 December)

| # | Sev | Finding | Status |
| --- | --- | --- | --- |
| L1 | H | An order with an uncertain answer (504) can be sent twice | Fixed, tested (`9f5d22d`) |
| L2 | H | Exit All with "cancel open orders": a refused position is left without its stop | Fixed, tested (`9f5d22d`) |
| L3 | H | An exit accepted, then REJECTED by the exchange, leaves the position without the stop it had | Fixed, tested (`9f5d22d`) |
| L4 | H | Enlarging a waiting entry by "modify" skips the Loss Shield and the Risk Guardian | Fixed, tested (`9f5d22d`) |
| L5 | H | A second close beside a waiting close can open a short | Fixed, tested (`9f5d22d`) |
| L6 | H | The shared price stream never recovers from an HTTP error (502 while the server restarts) | Fixed, tested (`9f5d22d`) |
| L7 | M | Exit Guard: Approve does nothing after a re-price at the same price | Fixed, tested (`9f5d22d`) |
| L8 | M | Loss Shield room is not reserved: three orders at once can pass where one is refused | Fixed, tested (`9f5d22d`) |
| L9 | M | Trading switched OFF during the checks still sends | Fixed, tested (`9f5d22d`) |
| L10 | M | The closing sweep can forget a stop placed while it was reading the book | Fixed, tested (`9f5d22d`) |
| L11 | M | A named stop outlives its trade | Fixed, tested (`9f5d22d`) |
| L12 | M | Exit All reports success while a cancel is pending | Fixed, tested (`9f5d22d`) |
| L13 | M | Stalled stream clients buffer without limit | Fixed, tested (`9f5d22d`) |
| L14 | M | A page restored from the back/forward cache gets no live events | Fixed, tested (`9f5d22d`) |
| L15 | L | SELL SL-M entry: the stop counts as unnamed | Fixed, tested (`9f5d22d`) |
| L16 | L | Moving the stop of a large position is refused when quantity is sent | Fixed, tested (`9f5d22d`) |
| L17 | L | Switching the Exit Guard off withdraws a live protect popup | Fixed, tested (`9f5d22d`) |
| L18 | L | A fill that arrives before the order's answer leaves the "place your stop" strip waiting | Fixed, tested (`3ac3181`) |

### 7b. Numbers and time

| # | Sev | Finding | Status |
| --- | --- | --- | --- |
| N1 | H | The Journal merges delivery and intraday trades in one stock; the Loss Shield's streak and week loss miss trades | Fixed, tested (`9602f17`) |
| N2 | H | `shock-fade` can never fire live (the scanner keeps too few sessions) though the bench measures it | Fixed, tested (`9602f17`) |
| N3 | M | Simulated time exits use prices after the square-off (`setups.js`, `robot/levels.js`) | Fixed, tested (`9602f17`) |
| N4 | M | Exit Guard's break-even is too low when the entry took several orders | Fixed, tested (`9602f17`) |
| N5 | M | Same-day delivery trades charged as delivery in the header | Fixed, tested (`9602f17`) |
| N6 | M | "Volume against usual" has two formulas; the plan grade's flatters the morning | Fixed, tested (`9602f17`) |
| N7 | M | Weekday-only "next session" lands on holidays in five modules | Fixed, tested (`9602f17`) |
| N8 | M | Market state ignores holidays and special sessions; pre-open branch unreachable | Fixed, tested (`9602f17`) |
| N9 | M | The opening range differs when bars are missing or a pre-open bar arrives | Fixed, tested (`9602f17`, finished in `3ac3181`) |
| N10 | M | A 5-paise tick assumed for every stock in three modules | Fixed, tested (`9602f17`) |
| N11 | L | Old square-off times in four places | Fixed, tested (`9602f17`) |
| N12 | L | One share short from floating point in the risk gate | Fixed, tested (`9602f17`) |
| N13 | L | The plan's risk uses unrounded prices | Fixed, tested (`9602f17`) |
| N14 | L | The desk-call record fills a gapped stop at the stop (flatters the record) | Fixed, tested (`9602f17`) |
| N15 | L | After 4 PM pivots differ between the Desk and the scanner | No code change: the Desk uses the session just finished and prints its date; the scanner keeps the day before until morning and acts only in market hours |
| N16 | L | "Loss this week" mixes before-charges and after-charges days | Fixed, tested (`9602f17`) |
| N17 | L | Replay needs a 3:25 PM bar, so closing-auction days never count as complete | Fixed, tested (`9602f17`, finished in `3ac3181`) |
| N18 | L | Some clocks use the browser's own time zone | Fixed, tested (`9602f17`) |

### 7c. Routes

All 542 routes are listed in [39-routes.csv](39-routes.csv): 25 without a guard (sign-in, callbacks, live checks: public by design), 208 for an admin, 26 for a trader, 272 for a superadmin, 11 for the owner. Every guarded route probed refused a plain admin where it should.

| # | Sev | Finding | Status |
| --- | --- | --- | --- |
| R1 | H | Anyone can crash the server without signing in (a crafted login body makes an async handler throw; 24 such requests end the process) | Fixed, tested (`9602f17`) |
| R2 | M | The owner's trading capital is shown to any plain admin, and sizes their ticket | Fixed, tested (`9602f17`) |
| R3 | M | The owner's taken trades are visible to, and changeable by, any admin | Fixed, tested (`9602f17`) |
| R4 | M | The AI read made with the owner's position is served to plain admins | Fixed, tested (`9602f17`) |
| R5 | M | The owner's rupee loss appears on the health page | Fixed, tested (`9602f17`) |
| R6 | M | A small attachment can exhaust memory (no total cap when unpacking) | Fixed, tested (`9602f17`) |
| R7 | M | A stalled reader can crash the process through the warm stream (switch off by default) | Fixed, tested (`9602f17`) |
| R8 | L | The trading stream has no backlog limit (same as L13) | Fixed, tested (`9602f17`) |
| R9 | L | `%25` in three routes answers 500; TradeAI's first name lost its regex backslashes; overload shedding can be bypassed by an Accept header | Fixed, tested (`9602f17`) |

### 7d. Pages

Every page's code was read; 18 findings were High, about 45 Medium, about 20 Low.

- **High, all 18 fixed with tests** (`1c794ad`): among them focus jumping while typing a price in the ticket, a second order after a lost answer, stop-market size measured from the last price instead of the trigger, an unreadable order book shown as "no stop-loss order", late answers for one stock drawn under another, a refused Chat Trade leg shown as "Sent", yesterday's daily candle absorbing today's prices.
- **Medium and Low** (`fc8f3fa`): fixed except the lists below.
- **Fixed without a new test** (read again, not proven by one): request races in Journal, Trading 2.0 and Trade Analysis; AI Brain; Market Board; Paper; Upload's hidden choice; hidden loan amounts; Glossary; Vinaypedia focus; Retrospective days; picks wording; the session-ended note.
- **Left:** Morning call and "Before you act" look at the weekday only, so they show on a holiday; an AI Engine error stays until the page is reloaded; the Journal opens on "Intraday", so a delivery-only day reads "no trades"; `server/daypicks.js` keeps its last error after a success. None touches an order.
- **Not confirmed, so not changed:** `ChatTrade.jsx:524`, `Proposals.jsx:84`, `AutopilotPanel.jsx:348`, `ProChart.jsx:471` and `:547`, `MarketBoard.jsx:248`, `VerdictPanel.jsx:669`.
- **Dead code** listed but not all removed: 46 JavaScript lines are never referenced; `framer-motion` was removed.

Found during the last checks: the Document's contents did not land on far chapters (`26000d9`); the Chat Trade evaluation carried one case's reserved risk into the next, and a clock set back could hold that room for good (`3ac3181`).

**Found after the measurement (28 December 2026), fixed with tests**

- **A losing set-up came back without its name.** The trade plan dropped a set-up the bench calls losing, but the same trade then came through as an unnamed level break, graded up to B, with a real order ready. It is now refused by name, with no order and no paper button, and followed in the background so that a set-up that recovers can return. Bare level breaks whose newest 20 calls lose are refused the same way.
- **New Loss Shield limits.** At most 3 new intraday trades a day (the owner's choice), counting closed, open and waiting ones; and no intraday share entry whose charges are 25% or more of what it risks at its named stop (my default, the same floor as the trade plan's). Exits are never refused. Both can be changed or set to 0 on Positions, but not loosened once the day's trades are used up.

## 8. What was examined, and what was not

**Examined:** all 542 routes for who may call them; the order path with lost, late, refused and partial answers; the live streams; the numbers (every level recounted by a second method in `levels-recount.test.js`: VWAP, RSI, pivots, CPR, yesterday's high and low, opening range); 24 pages read in code and, on the final build, opened in Chrome at 390, 768, 1024 and 1440 px in both themes (motion off at one width in each theme): nothing wider than the screen, no faded card, no console error; a whole made-up day (`sniper-day.test.js`); my own changes for security (new routes superadmin only and rate limited, the order on screen compared with the one ready, nothing sent twice).

**Not examined:** F&O and commodity orders and their multiplier; BSE quotes; iceberg and GTT orders; the real Zerodha; Safari, Firefox and a real phone (Chrome only, phone sizes emulated); a full-day soak; whether the social feeds could be made to fetch an inside address (begun, not finished); a systematic search for slow regular expressions; malformed input on every route (the riskiest were tried).

**Tests at the end:** 1,777 server tests in the quick set, the six slow learner files, and the 562 typed commands of Chat Trade; 991 page tests. No failures.

## 9. Motion, page by page

**Built: yes. Measured in headless Chrome with the processor slowed four times.**

The rule kept: the public site and the reading pages may tell a story while you scroll; the trading pages answer the hand at once, and motion there only shows what changed. A live figure is never eased.

What was done everywhere (`src/admin/ux/flow.css`, `src/admin/motion/flow.js`):
- One set of timings (120, 180, 240 ms) and one easing for presses, changes and pages, in place of 46 durations; spinners, pulses and a few longer pieces keep their own.
- The browser's own scroll-driven animations inside `@supports`, where there was a scroll script: the condensing head and the public site's reveals. Browsers without them show the finished page.
- One short rise per page, not a staircase; three overlapping "rise" systems became one.
- The line under a tab slides to the one pressed; the page itself changes at once.
- Far parts of long pages are not drawn until near (`content-visibility`), and a jump lands on its target.
- Meters move by transform, not width. Alert pulses run four times, not for ever; live dots breathe by opacity.
- "Motion off" and the device's "reduce motion" now stop scripted scrolls too (most of them ignored it).

Pictures from live data: the sectors in 3D on Now, the way the day's P&L went on Positions (one point every three minutes).

Decided against: scroll reveals on trading pages; the View Transition API between workspaces (the change is already immediate, and a cross-fade would hold the old prices on screen).

Browser support, as read on 28 December 2026: scroll-driven animations are in Chrome and Edge 115, Safari 26 and Firefox 159 ([web.dev](https://web.dev/blog/web-platform-10-2026), [InfoQ](https://infoq.com/news/2026/12/firefox-159-scroll-animations), [WebKit](https://www.webkit.org/blog/17101/a-guide-to-scroll-driven-animations-with-just-css/)); `@starting-style` is in Chrome 117 and Firefox 129 ([caniuse](https://caniuse.com/mdn-css_at-rules_starting-style)). Support for `linear()` and `content-visibility` was not confirmed, so both are extras: without them the page looks the same and only draws more at once.

What moved on each page before this work (the inventory it started from):

| Page | What moved |
| --- | --- |
| Every /vdesk page (shell) | Page children rise 10 px in a stagger (sm-rise 0.6 s, +40 ms each); theme change cross-fades; buttons scale to 0.97 on press; tiles lift 2 px; dialogs and menus soft-rise/soft-drop; toasts slide; snackbar in/out with a time bar; skeleton shimmer; live dot and price flash (lv-*); account menu, date picker, back-to-top |
| Sign-in, reset | Panel gate-in, e-mail panel gate-open, denied shake + ring, captcha spinner, floating label moves (top), password-eye roll and blink |
| Home /vdesk | Next-session strip ns-in, pulse, shimmer; folds hs-in; tiles and rows by transition; replay bar grows (width); Mandir ॐ glow class is unused (TempleButton is dead) |
| Trading terminal frame | Workspace tm-in 0.22 s on switch; LIVE pill blink; loading shimmer; menus tm-pop; goal pill dg-glow; collect-profit card cg-rise and cg-pulse |
| Watchlist | Last price flashes 0.7 s up/down; row and drag transitions; Skyline canvas (3D towers, trails) |
| Desk | Price tick flash; live dots an-pulse; tab panel dk-in; AI steps spinner; connection dot nudge; meters and order-book fills grow (width); Depth scene canvas; level rail and plan tracker trail (mo-streak); smooth scroll to sections ×6 |
| Positions & orders | Ticket and dialog rise; exit-plan and follow bar tr-reveal; Exit Guard popup xg-in, xg-pulse, xg-spin; bars grow (width) |
| Now | Live dot nw-beat (endless); price flash 0.7 s |
| Trade setup | Nothing of its own (shared layers) |
| Research (all tabs, Ten, Stocks of the Day, Stock research, Autopilot) | Scanner live dot sx-pulse, new pick sx-new; progress bars grow (width) |
| Screener | Nothing of its own: shared tab underline and card rise |
| Advisor | Pending shimmer; opened card av-open; bar grows (width); smooth scroll to a stock |
| Journal | Sticky bar slides (top); cards jc-in; gauge sweep; donut draw, waterfall grow, month slides left/right, day panel sheet; P&L grid tip and detail; upload bar pulse; column height |
| Debrief | Shared layers only (analyzer transitions) |
| Trade Analysis | EXIT NOW fb-pulse; pressure meter and book bar grow (width) |
| Paper | Nothing of its own |
| Indices | Nothing of its own (one transition family from look.css) |
| Calendar, Print calendar | Hover transitions only |
| Chart page | Toolbar hover; lightweight-charts canvas scroll and zoom |
| TradeAI, Chat Trade | Messages, cards and menus tai-rise/tai-pop; endless: logo spin, composer gradient flow, stop-button breathe, avatar halo, dots, voice wave (height); composer grows (height); side column (grid-template-columns); auto-scroll |
| Social | Endless ticker soc-scroll 90 s; pulses; new item soc-in; gauge needle (left); smooth scroll to top |
| Vinaypedia | Note vp-in, sheet vp-rise, veil vp-fade; smooth scroll |
| AI Engine | Endless ring, beat and dot while live; runs eng-in; bar (width); scroll to the editor |
| Document | Smooth scroll ×3 only |
| Academy | Smooth scroll on lesson change only |
| Expenses | Hover transitions; smooth scroll to the form |
| Loans | Nothing of its own |
| Kundali | Hover transitions; bar grows (width) |
| Automation, Data & backups, Site health, settings, account | Shared layers; captcha and loading spinners |
| Public site | framer-motion: Reveal, MaskLine, SplitWords, Stagger, Counter, Parallax, Magnetic, nav menu, marquee skew, cursor, preloader; inertial wheel scroll; CSS: rails, SAP picture, buttons |
| File | animations |
| --- | --: |
| src/admin/account-menu.css | 1 |
| src/admin/admin.css | 2 |
| src/admin/ai-asks.css | 1 |
| src/admin/buttons.css | 0 |
| src/admin/datepicker.css | 2 |
| src/admin/dialog/dialog.css | 4 |
| src/admin/exitguard/exitguard.css | 3 |
| src/admin/expenses/expenses.css | 0 |
| src/admin/gate-kite.css | 0 |
| src/admin/home/first-sight.css | 0 |
| src/admin/home/fold.css | 0 |
| src/admin/home/retro-days.css | 0 |
| src/admin/home-kite.css | 0 |
| src/admin/home-soft.css | 1 |
| src/admin/home.css | 0 |
| src/admin/hub.css | 5 |
| src/admin/kundali/kundali.css | 0 |
| src/admin/motion/motion.css | 1 |
| src/admin/next-session.css | 3 |
| src/admin/polish.css | 0 |
| src/admin/privacy.css | 0 |
| src/admin/signin.css | 2 |
| src/admin/smooth.css | 8 |
| src/admin/social/social.css | 4 |
| src/admin/stock/advisor/advisor.css | 2 |
| src/admin/stock/analysis/flight.css | 1 |
| src/admin/stock/analyzer/analyzer.css | 5 |
| src/admin/stock/analyzer/brain.css | 1 |
| src/admin/stock/analyzer/conn.css | 1 |
| src/admin/stock/analyzer/desk.css | 2 |
| src/admin/stock/calendar-print/print-calendar.css | 0 |
| src/admin/stock/chart/chart.css | 0 |
| src/admin/stock/engine/engine.css | 4 |
| src/admin/stock/learning/vinaypedia.css | 3 |
| src/admin/stock/now/now.css | 3 |
| src/admin/stock/review/review.css | 0 |
| src/admin/stock/terminal/compact.css | 0 |
| src/admin/stock/terminal/terminal.css | 8 |
| src/admin/stock/trade/collect.css | 2 |
| src/admin/stock/trade/console-match.css | 0 |
| src/admin/stock/trade/goal.css | 2 |
| src/admin/stock/trade/journal-charts.css | 6 |
| src/admin/stock/trade/journal-ledger.css | 5 |
| src/admin/stock/trade/journal-pro.css | 0 |
| src/admin/stock/trade/pnl-grid.css | 2 |
| src/admin/stock/trade/scanner.css | 2 |
| src/admin/stock/trade/trade.css | 3 |
| src/admin/stock/watchlist/watchlist.css | 2 |
| src/admin/temple/temple.css | 1 |
| src/admin/tradeai/tradeai-chat.css | 4 |
| src/admin/tradeai/tradeai.css | 23 |
| src/admin/ux/look.css | 4 |
| src/admin/ux/pagekit.css | 6 |
| src/admin/ux/soft-buttons.css | 0 |
| src/admin/ux/soft-popups.css | 5 |
| src/admin/ux/ux.css | 9 |
| src/styles/redesign.css | 0 |
| src/styles/site.css | 10 |

## 10. Weights and timings, before and after

**Weights** (gzip; budgets not raised)

| | Before | After | Budget |
| --- | --- | --- | --- |
| All JavaScript | 1,465.1 kB | 1,431.9 kB | 1,470 |
| All CSS | 202.7 kB | 204.5 kB | 205 |
| CSS files / lines | 122 / 75,118 | 121 / 74,983 | 122 / 75,200 |
| Largest JavaScript file | about 180 kB | 167.9 kB | 182 |

**From a tick to its figure on the Desk** (made-up Zerodha, same computer; about 100 ms of it is the server gathering ticks before it sends)

| | Before, median / slowest 5% | After |
| --- | --- | --- |
| Normal processor | 118.6 / 121.8 ms | 118.4 / 121.7 ms |
| Slowed four times | 193.4 / 377.7 ms | 143.3 / 168.6 ms |

**Loading and scrolling, processor slowed four times.** Shift = how much the page jumps while loading (under 0.1 is good). Late = frames over 33 ms while scrolling, and the longest. Long = tasks over 50 ms, and the longest.

| Page | Shift before → after | Late before → after | Long before → after |
| --- | --- | --- | --- |
| Public site | 0.012 → 0.023 | 41 (64 ms) → 5 (97 ms) | 15 (80 ms) → 0 |
| /vdesk | 0.21 → 0.0001 on a return visit, 0.213 on the very first | 4–7 (129) → 1 (174) | 3–4 (213) → 1 (104) |
| Desk | 0.48–0.51 → 0.033 | 23 (61) → 2 (162) | 8–14 (300) → 1 (208) |
| Calendar | 0.20 → 0.027 | 5 → 3 (149) | 4–5 (240–532) → 3 (198) |

After only: Positions shift 0.0275, one late frame (148 ms); Document 0.0055, 4 late (153 ms), 3 long tasks (151 ms); Watchlist 0.081, Journal 0.01, Now 0.0035, Research 0.012, Trade setup 0.006 (one long task, 62 ms), Screener 0.007, Advisor 0.026, Debrief 0.007, Trade Analysis 0.006, Paper 0.082, Indices 0.007, AI Engine 0.007, TradeAI 0: none or one or two late frames each. Expenses 0.162 → 0.0003, Academy 0.148 → 0.0005, Loans 0.060 → 0.0003, Social 0.063 → 0.0006, Vinaypedia 0.085 → 0.016.

**The gate "no long task over 50 ms" is not met everywhere on the slowed processor:** /vdesk, Desk, Calendar, Positions, Document and Trade setup still have one to three. They come from drawing the page's content, not from an animation. At normal speed the Desk, Document, Academy and Expenses have none.

## 11. Still unproven

- **Whether anything here makes money.** The set-ups measured so far do not (section 4a). The complete checklist has no history to be measured on.
- **How often a shot appears.** The checks together are strict; days without one are expected.
- **Everything against the real Zerodha.** All order tests ran against a simulator.
- **Slippage.** 0.02% a side is an estimate until 20 real fills are recorded.
- **Chat Trade with a real AI model.** 562 cases pass with the model's answers given; how often a real model gives them is unknown.
- **The forecasts at 5 and 15 minutes** were not changed by this work.

## 12. The owner's steps

1. **Push**, then on the VPS run `stock-deploy`.
2. **Measure the odds.** The server does it by itself each night. To have it now, on the VPS after 3:35 PM: `cd ~/tcs-ai-hackathon-2025 && node server/measure-shots.js`. It takes a few minutes, changes nothing, and writes `drishtiai-shots.json` (counts and averages only).
3. **Bring that file back** to the project folder, so the exits and thresholds can be judged on it.
4. **Pin your stocks** on the Watchlist's Sniper board and read its limits once, above all shots a day and grade.
5. Loss Shield capital: read from Zerodha each morning (the owner's choice, 28 December 2026).
6. **Watch it for some days with Trading OFF** (the shots run on paper) before taking a real one.
7. Optional: Risk Guardian Live, your switch, if you want stops that move by themselves. Optional: a paid run of the Chat Trade evaluation with a real model.

## 13. Questions for the owner

1. Any plain admin can reset the paper book and switch its automatic mode (`POST /api/admin/paper/reset`, `PUT /api/admin/paper/auto`). Should that be for superadmins only? Left as it was, because it takes a power from someone.
2. ~~Three shots a day?~~ Answered on 28 December 2026: 3 intraday trades a day, enforced on all real orders by the Loss Shield.
