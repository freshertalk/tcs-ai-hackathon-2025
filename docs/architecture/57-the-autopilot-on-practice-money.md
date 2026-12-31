# 57. The autopilot on practice money, and what its triggers have made

31 December 2026. The autopilot had been on for weeks with no trading capital set. The gate refused every proposal, a refused proposal was never graded, and so its page said "Nothing graded yet" and nobody knew what it was worth.

## Practice money (`settings.practice`, ₹20,000)
While the capital is 0, proposals are worked out on a practice amount: the same gate, limits and daily quota, with the practice trades still open standing in for the account. A practice proposal opens no order ticket and sends no message, and the real account is not read for it.

It is a setting of its own and not a made-up capital, because the capital also sizes the Desk's trade card (`tradecore.js`). That card still sees that none is set. Setting a real capital ends the practice.

## Every trigger is followed (`pilotrecord.js`)
- A refused trigger is graded after its session on that day's 1-minute bars, from the price it fired at, to its stop, first target or the square-off, after costs. Older refusals are graded too, twelve stock-days a pass.
- A refusal that says nothing about the trade (no capital, the quota, a price above the budget, a pause) counts in the record. One that rejects the trade (too little reward, an announcement, its own replay lost money, the same move twice) is graded and kept apart.
- The word comes from the desk's one rule (`market/standing.js`): proven needs 20 sessions and a t of 3.
- `practise()` trades the same triggers in the order they came with the practice amount: the gate's sizes, the quota, and the charges of orders that small (0.146% a round trip at ₹5,000, 0.123% at ₹1 lakh).

A set-up is paused for real money when its last twelve averaged under −0.15R, as before, or when it has lost over 20 sessions. A paused one used to stop being graded, so it could never recover; now its record goes on.

The live report carries the record without a stock, a price or an amount (`advice.autopilot`).

## What the first measurement said
The autopilot's own rules on 100 stocks and 40 sessions (28 October to 24 December 2026), on 5-minute bars, so a break is judged at the close of five minutes and not of one or two: 2,427 triggers passed the gate. They moved +0.002% their way before costs and −0.114% after them (t −4.2), 42% won, −0.12R each. All four set-ups lost, and so did every hour of the day. The triggers the gate refused did no better or worse, so the gate chooses no better trades; it only limits the size.

₹20,000 on 200 random watchlists of twenty stocks: −6.6% in the middle one, −9.5% and −3.8% at the edges of the middle 80%, and none in profit.

## What this does not do
It finds no edge. A break of yesterday's level or of the opening range, as the autopilot reads it, says nothing about what follows. Until a set-up earns its proof the autopilot is a watchman and a notebook, not a reason to enter.

## Practice money goes where the record is best (31 December 2026, evening)
The autopilot's own breaks lose, so practising them teaches nothing new. While the capital is 0 the practice amount is put only on the ideas nearest to an edge (`pilotrecord.js` `nearIdeas`): every set-up whose replay on the bench is above zero after costs over 40 trades or more, and the side of Stocks of the Day whose own calls are. None is named in the code; the evening's record picks them. On this day they were "gap and go" (+0.24R over 111, and −0.08R over its latest 29) and the shorts of Stocks of the Day (+0.23R over 108 calls in 17 sessions, t 2.05). Neither is proven, and both may be chance.

An idea is taken once a stock and side a day, at the price now, within three minutes of a day-pick call or on the bar the set-up fired, never after 2:45 PM. Its targets are the ones it was measured with, so the gate's 1.5× floor is 1× here. The autopilot's other triggers are followed and graded as before, without practice money. The live report carries it as `advice.autopilot.near`. Real capital is not touched: with a capital set nothing here runs.

## The kind of day
Choosing set-ups by the kind of day has been on the bench since 4 December ("Regime ensemble v1", walk-forward): −0.10R over 689 trades in 184 sessions, no better than random entries on the same stocks. So the kind of day chooses no trade, and the playbook now says so beside it, from the bench's figure of the evening. It still cuts the size on a volatile day.
