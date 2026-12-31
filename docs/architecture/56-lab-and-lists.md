# 56. The set-up lab, the next-session plan, the past's stocks and the three lists

30 December 2026. Four places where a result chosen by looking was said as if it had been proven. The bar is the one of 51: a profit after charges over 20 whole sessions or more, with a t of 3.

## The set-up lab (`market/labproof.js`, `setuplab.js`)
The lab chose the set-ups that had paid and showed the same days as their proof. Now the earlier 60% of the measured sessions choose, once. Only the later ones answer, with the number of set-ups tried counted against them (Benjamini–Hochberg at 5%), and they are asked again only after 20 new sessions, each asking adding to the tries.

In the live score a set-up that is not proven has the factor 1 and no vote. One proven to pay votes its own way. One proven to lose lowers its own side and never argues for the other.

Tried on 100 stocks and 59 sessions (25,518 trades): of 28 set-ups and sides **none is proven to pay and 6 are proven to lose** (the extreme-bar fade and the same half-hour, both sides; the trend pullback and the VWAP pullback, long). What looked best earlier often turned: the gap fade, long, made +0.335R a trade on the earlier sessions and −0.423R on the later ones.

The search over 22,680 combinations (`market/wideshots.js`) already chose on 70%, tested for luck over all tries, looked once at the rest and then proved on paper. Only its choice of stocks changed, so it searches once more by itself.

## The next-session plan (`market/intraplan.js`)
"Reliable" needs 30 days with a trade, +0.05R after costs, a t of 3, and more winning days than the same rules make with their levels at another day's distances (five fixed draws for each session). The words carry both: "made money on 17 of 39 days, a random level at this distance 16 of 39: no better than chance". On 100 stocks over 60 sessions no plan was proven; the opening-range break "did not pay" on 58 and was "no better than chance" on 42. Until its record is reliable a side is to watch only.

## Which stocks the past is measured on (`market/asof.js`, `members.js`, `market/indexlist.js`)
Every index list is kept with its date, now in the database too, so a backup holds it. A study asks, day by day, who was in. For a day before the first dated list it takes the 100 stocks that traded most in the 20 sessions before that month, ranked once and frozen. Of the 40 that traded most in July 2021, 15 are not among today's 40.

What this cannot mend: a stock that left the NIFTY 500 has no stored bars, and the five-minute bars are kept for today's members only. The past still looks better than it was, and each study says so. The level and forecast parts of the bench still read today's list; their pages say it.

Since 31 December 2026 Stocks of the Day learns from a stock only on the days it counted, those that have left since included (from the NIFTY 500 shelf), and the Ten at 8 AM scores past tens among the stocks that counted that day, as the real list picks them. Its model still learns the size of a move from all of today's NIFTY 500: no older list of the 500 exists.

## Two more things that had weight without proof (31 December 2026)
- **The knowledge base's vote in the live scanner** (weight 8 of about 130). Textbook rules, never measured. The vote is now written down at every 5-minute close, taken as a trade of fifteen minutes after costs, and counts in the score only after 20 sessions with a t of 3 (`knowledgeTrust` in `market/scan.js`). The rules are still shown beside the reading. The live report carries its record (`advice.knowledge`).
- **Slippage taken twice.** The nightly grade learner took 0.04% off trades that already had it off, so every idea looked worse than it was. One figure now serves every measurement (`market/costs.js`): the assumed 0.02% a side, or the one measured on the owner's orders. When that moves by 0.01% or more, the lab reads its year again rather than mixing two costs.

## Three lists, one answer (`market/onelist.js`, `onelist.js`)
Stocks of the Day, the Ten at 8 AM and the Top 10 keep their own rules and records. Each hands over its list for a session (`asList`), and every page gives a stock the same status: the same way on two or more, on one only, in play without a side, or "Lists disagree: leave it". The last has no rank and stands at the end. The stored lists and calls are not changed, so each list is still scored on what it said.

A list's own record decides its words. Nothing is added up across lists: three lists that lose money do not make a good one by agreeing. The shared shortlist orders by the number of lists, one that has lost money counting half.

A reason's learned weight in Stocks of the Day moves only after 20 sessions and three errors (it was 10 and two: one of some twenty reasons would have moved by luck).

## What this does not do
It finds no edge. It takes away weight and words from what has not shown one.
