# 26 · Risk Guardian: adaptive trailing stop and capital protection

Written 5 Dec 2026 from the owner's request. This is the specification the code was built from
(`server/riskguardian/`, `src/admin/riskguardian/`). Version `rg-1`. It ships in **Paper**.

## 1. The problem

Every position needs a stop that sits at the broker from the moment it fills, far enough away that ordinary
movement does not take it out and close enough that a real reversal does. A fixed number or a fixed percentage
cannot do that for a ₹60 stock and a ₹12,000 stock, in a quiet hour and a loud one. On top of the single trade,
the day's profit should not be handed back, and one bad day, week or month should not be able to hurt the
account beyond a limit set in a calm moment.

## 2. What it does, in one paragraph

A new, versioned module watches the account through the existing broker client. For every open position, also
one opened in Kite's own app, it works out a stop from how that stock is moving now and from that stock's own
measured history, places it at Zerodha, and from then on only ever moves it closer. Around the trades it keeps
the day's mark-to-market after every charge, a profit floor that only rises, a daily loss limit, weekly and
monthly limits, a capital floor, a pre-trade check and a Kill Switch. It has three modes. **Off** does
nothing. **Paper** works everything out, records it, and sends nothing. **Live** sends the protective orders
itself; only the owner can switch it on, with typed words, and only while the Trading switch is ON.

## 3. The rules of the broker and the exchanges (`venue.js`)

Read from Zerodha's documentation and the exchanges' circulars on 5 Dec 2026. They change; the date is shown on
the screen (`rulesAsOf`) and the list is in one file.

- Every order through the API is treated as an algo order. MARKET and SL-M orders need market protection.
- SL-M is not allowed for options on NSE or for anything at BSE/BFO: SL-limit is used there with a stated buffer.
- 10 order requests a second, 400 a minute, 5,000 a day, 25 modifications to one order. The engine keeps one
  token bucket for every order it sends, with its own ceiling of 5 a second, and near the minute or day limit
  only exits go out. Trail modifications are the first to wait.
- Order tags are at most 20 letters and digits. Every order of the engine carries its own tag (`RG…`), which is
  how an order is recognised after a crash and how a lost answer is recovered without a duplicate.
- Day orders die at the close. A position that may be carried (CNC, NRML) is protected by a single-leg GTT with
  a LIMIT leg; a GTT trigger must be at least 0.25% from the last price. An MIS position gets an exchange stop.
- Tick sizes differ by price band. The tick is read from the order book's own prices; without a book a grid one
  band coarser is used, which every real tick divides.
- Freeze quantities change, so none is hard-coded: when Zerodha refuses a quantity as above the freeze limit,
  the engine cuts its orders into slices from then on.
- Intraday square-off by Zerodha: 3:25 PM for stocks and 3:26 PM for F&O from 7 Dec 2026, charged per order.
  The engine closes intraday positions a set number of minutes earlier (default 5).

## 4. A stock's own profile: the noise band (`profile.js`)

The band answers one question: how deep is the deepest pullback a move that paid goes through before it is
over? It is measured per stock, per side, in units of the stock's own ATR at the time:

- **Intraday (5-minute bars).** For every stored session, the session's main up-move is the largest rise from a
  low to a later high; inside it, the deepest fall from a running high is taken. That is the maximum adverse
  excursion of someone who rode the whole move. The mirror gives the down-move. A move of less than 4 ATRs is
  ignored. One figure a session and side.
- **Daily bars (carried positions).** Swings of at least 3 daily ATRs; the deepest pullback inside each.

The trail sits just outside a percentile of those figures (default the 80th): four moves in five of that
stock's own history would have run to their end without touching it.

**Why the deepest pullback of a move and not every pullback.** The first version took the 80th percentile of
every dip between two new highs. A trade has to live through *all* the dips of a move, so that band was hit
long before the move ended: in replay on made-up paths 57% of its stop-outs were followed by the price passing
its earlier best. Measuring one figure per move fixed the measurement itself (the 80th percentile went from
about 1.7 to about 3.1 ATRs) instead of hiding it behind a multiplier. The dips are still kept in the profile
(`ripple`) to be looked at; nothing uses them.

The profile also holds the usual size of one bar by half-hour of the day and by weekday, and how loud the last
20 sessions were against the longer history. A stock with too little history borrows a market-wide profile (the
median of at least five calibrated stocks) and says so; with nothing at all a deliberately wide default row is
used and the screen never calls it calibrated.

## 5. The trailing stop (`trail.js`, `context.js`)

`distance = noise band (percentile of the profile) × expected move of one bar now × multiplier`, then:

1. **Expected move.** A blend of ATR(14) on the trade's timeframe and the next one up, the stock's usual bar at
   this hour and weekday, and, for F&O underlyings, the move implied by the ATM straddle scaled by India VIX
   against its own 20-day average. An input that is missing drops out. The blend is widened or narrowed by the
   stock's present loudness against its own last 20 sessions.
2. **Floors.** Never closer than a number of ticks (low-priced stocks), nor than a multiple of the live spread
   plus a slippage allowance. When the floor is wider than the band the position is marked illiquid.
3. **Structure.** A stop near a real level (swing low/high, VWAP, Supertrend, previous day's high/low, the
   opening range) is placed beyond it by a buffer, at most half its distance further out. A stop that would sit
   on a round number is moved clear of it. Rounded to the tick and held inside the circuit band.
4. **Size, not tightness.** If the loss at that stop is more than the risk per trade allows, the position is
   too large: the engine cuts the size (or only warns, by setting). The stop is never tightened into the band.
5. **Stages.** Full room at first. At +1R the stop goes to the entry plus estimated charges. From +2R the band
   is multiplied by a factor that falls to its lowest at +4R. Optional partial booking at a chosen R.
6. **Fading momentum** (falling ADX, shrinking volume, a reversal bar at a level, RSI or MACD divergence, price
   near a major level, the last 30 minutes) tightens further. Returning momentum changes nothing.
7. **Never backwards.** The stop is a ratchet. No input, setting or restart can move it away from the price.

Every level carries its reason in words, shown on the screen and written to the audit log.

## 6. The day's money: the profit floor and the loss limit (`limits.js`)

Day P&L is Zerodha's own m2m per position (realised and unrealised) minus an estimate of every charge so far
(brokerage, STT, exchange charges, SEBI fee, GST, stamp duty), minus what closing everything now would add.
Capital is the morning's available margin, read once a day, or a fixed figure.

- Profit floor: when day profit reaches 1% of capital, a floor is set at 50% of the day's best profit, 70% once
  the best passes 2%. It only rises.
- Daily loss limit: 2% of capital.
- When either is touched: every pending order is cancelled, every position is closed, and new entries are
  refused for the rest of the day. A locked day stays locked; a position opened afterwards (from Kite's own
  app, which the pre-trade check cannot reach) is closed again, with an alert that says why.
- Optional daily target: tighten every trail, or stop for the day.

## 7. Capital protection (`limits.js`, `engine.js`)

- **Pre-trade check** on every order placed through /vdesk: risk per trade at the adaptive first stop, open
  positions, exposure per stock and per sector, lots, margin. Live refuses a breach; Paper lets it through with
  a warning. An order that only closes or reduces is never refused. (An order placed in Kite's own app cannot
  be stopped before it fills; it is protected and, if oversize, cut after the fill.)
- **Weekly and monthly loss limits** block new entries until the period ends. **Capital floor:** below it new
  entries stay blocked until the owner resets it by hand.
- **Kill Switch:** cancels every pending order, closes every position, switches the engine Off.
- While the market is open a limit can be tightened but not loosened.

## 8. Keeping Zerodha in step (`plan.js`, `engine.js`)

Each look (every 2 seconds, at once on an order update, 0.7 seconds while something is unsettled) reads
positions and orders and compares what should be resting with what is. The planner is a pure function from
that comparison to a short list of actions: place, modify, cancel, exit, GTT place/modify/delete.

- Order of a look: positions and orders, then every position's stop, then the day's money, then the lock.
- One protective mechanism a position. The stop's quantity always equals the position (partial fills, adds,
  partial exits). A position that closes by any route has its stop cancelled in the same look; a stop is cut
  before the position is, so a leftover stop can never open a reverse position.
- A stop is changed at Zerodha only when the new level is better by at least 2 ticks or 0.05%, and not more
  often than every 1.5 seconds. Near the 25-change limit the order is replaced: new one first, old one after.
- A stop that cannot be placed is retried with back-off; after 5 seconds without one the position is closed
  and a critical alert raised. A stop that triggered and has not filled after 3 seconds is withdrawn and
  replaced by an exit. The price through the stop with no fill (a gap) is an exit.
- An exit is never sent while another closing order works for the same position.
- A position closed in full and opened again between two looks (same stock, same side) is a new trade: the
  day's cumulative sold (or bought-back) quantity shows that everything held at the last look has gone. The old
  stop is withdrawn, the old trade recorded, and a fresh stop is worked out from the new entry. Inheriting the
  old level could close a position taken a moment ago.
- Zerodha not answering: nothing is assumed. Stops already resting keep protecting; the screen says since when.
- Order updates are only a cue to look again: duplicates and missed ones change nothing.

## 9. What the engine is told (`feeds.js`)

Reads only: last price and book, tick, lot, circuit band, today's bars, the stock's profile and its
calibration. NSE stocks use stored 5-minute history and today's minute bars. Other instruments (F&O contracts,
BSE) have no stored history: the engine samples its own one-minute bars from the prices it reads and uses a
wide, flagged stand-in distance (2% of price) until bars exist. A price older than 15 seconds is stale: the
stop stays where it is. India VIX's usual level is the average of the engine's own last 20 daily readings.

## 10. Calibration (`replay.js`, `optimise.js`, `calibrate.js`)

- **Replay.** One trade through history bar by bar with the same trail code the engine runs, charges and
  slippage included, a gap through the stop filled at the gap. Figures: net result, profit factor, capture
  ratio (realised ÷ best available), average given back, drawdown, and stop-outs by noise (stopped, and the
  price then passed its earlier best). Win rate is shown and never optimised.
- **Walk-forward.** Dials are tuned on 120 sessions and run untouched on the next 20; the window slides. The
  profile for each window is built only from bars before the test sessions. The baseline is a fixed-percentage
  trail on the same entries, tuned the same way, so the adaptive trail is held against the best simple one.
- **The judge.** Tuned dials are accepted only out of sample: at least 100 trades, a paired gain per trade with
  t ≥ 2, no worse profit factor or capture ratio, and no loss beyond noise in any kind of session with enough
  trades (trending, range-bound, high VIX, low VIX, or loud/quiet days when there is no VIX history).
  Otherwise the default dials stay, with the stock's own measured band.
- **Weekly.** A quiet-hours duty calibrates what is due, one stock at a time, within a time budget.
- **Shadow models.** Beside the trail in use, a tighter one, a wider one and a fixed 0.5% trail are run on
  paper against every real trade. A model takes over only after 40 trades each with a higher capture ratio, a
  smaller drawdown and a higher net result.

## 11. Modes, recovery, the audit log, alerts (`engine.js`)

- Ships in Paper. Live: owner only, the typed words, Trading switch ON, Zerodha connected.
- Paper keeps a pretend order book per position and touches nothing at the broker.
- Leaving Live: stops already at Zerodha stay and are listed on the screen with one press to cancel them.
- Start-up or crash: the saved state is checked against Zerodha's positions and orders before anything is
  sent. Stops are recognised by tag; a ratchet level is never lost. With the state file gone the stop order
  itself is the memory.
- Audit log: append-only, one line for every stop placed, moved or cancelled, every exit and square-off, each
  with its reason. Each line carries the hash of the line before it; the screen says whether the chain holds.
- Alerts: on the card, and to Telegram or email when switched on.

## 12. Testing (`sim.js`, `server/test/riskguardian-*.test.js`)

No real order is ever sent in development or tests. `sim.js` is a stateful stand-in for the Kite API that
copies its documented behaviour (order types and refusals, triggers, partial fills, circuit locks, freeze
quantity, rate limits, modification limit, GTTs, duplicate and dropped order updates, outages). The engine
tests run the real path: engine → TradingService → KiteBroker → simulator. Unit tests cover every calculation;
replay tests the trailing behaviour on bars; chaos tests cover the broker down, lost answers, a crash mid-trade,
partial fills, gaps, refused stops, a stuck triggered stop and a burst of twelve positions against the limiter.

## 13. The screens (`src/admin/riskguardian/`)

One card on the Positions page, for superadmins: the mode switch and Kill Switch; the day's P&L on a track with
the loss limit, the floor and the best figure; each position with entry, stop, stage, rupees at risk and
locked in, the distance in rupees and percent, the reason, and the stock's profile; tabs for limits and
presets (with overrides per segment and per stock), the per-stock calibration, the record, the audit log and
"Before Live".

## 14. Where this differs from the request, and why

- **Live is the approval.** The owner earlier ruled that DrishtiAI places no order without his approval. Live
  mode places protective orders by itself; his own Live switch and typed words are that approval, stated in the
  dialog. The Exit Guard is unchanged and still asks each time.
- **The Kill Switch takes two presses**, not one: a single stray tap on a phone would flatten the account.
- **Overrides are per segment and per stock, not per strategy:** a Zerodha position carries no strategy label.
- **Protect first, then resize.** An oversize position gets its full stop on the first look and is cut on a
  later one.
- **The baseline is tuned too.** Beating an untuned fixed trail proves little.
- **Limits cannot be loosened during market hours.**

## 15. What cannot be measured here

Real per-stock figures need the stored history and live trades, which exist only on the server. Locally the
machinery was run on made-up price paths, labelled as such. Zerodha's real latency, real fills in a fast market
and the exact wording of its refusals are not known until Paper and then a small Live position show them.
