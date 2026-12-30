# 36 · The Desk's forecast from the price now, and the Desk in intraday order (15 Dec 2026)

The owner's request: "the stock price predictions based on all data points are not working properly — identify the gaps
and fix them; the 5-minute and 15-minute predictions also; implement any better algorithm or logic that is needed; redesign
the Desk for intraday use."

This note says how the gaps were found, what each one was, what was changed, what the checks showed, and what is **not**
proven. No forecast here is a promise: the screen shows how often it has really been right, and the real figures exist
only on the VPS, where the market is.

## 1 · How the gaps were found

The whole chain — the 15-minute forecaster (`server/horizon.js`), the live-price update (`market/nowcast.js`), the
consensus with its refiner (`server/consensus.js`) and the Desk's combined "Next 5 & 15 minutes" (`server/bestcast.js`) —
was run, unchanged, through made-up sessions: 24 stocks, 120 sessions to learn from, one-minute prices with a market
factor, a U-shaped day and a 5-minute momentum that can be turned up (a market with something to forecast) or down (a
market that is close to random). The Desk's view of one stock was read every 30 seconds, as an open Desk reads it, and
each reading was scored against what the made-up market then did. A made-up market proves arithmetic, not profit.

## 2 · The gaps

| # | Gap | What was measured before |
|---|-----|--------------------------|
| 1 | **A stale anchor.** The forecaster and the consensus speak from the close of the last 5-minute bar; that is what led the shown forecast until the learned weights had proved themselves — while the screen measured it "from the price now". Four minutes into a bar the forecast was mostly an old price. | 5 minutes: missed **19–21% more** than "no change"; 15 minutes: 7–8% more. The miss grew through the bar (10% → 31% worse). |
| 2 | **A band that did not hold.** The 70% band was centred on the stale price. | Held 60–66% instead of 70%. |
| 3 | **Two leans.** The price was shown against the price now, the chance of a rise against the bar's close. | The lean pointed against the shown price in 21 of 104 leans. |
| 4 | **Checked only at its best moment.** One check per bar, a minute after the close; the weights and the record learned there were applied all bar long. | The record on screen read better than what an open Desk saw (leans right 64% recorded, 58% seen). |
| 5 | **The size of the move was never checked.** A forecast move that outcomes do not follow was shown at full size. | In a near-random market every forecast move added error. |
| 6 | **A per-stock correction from too few checks.** The forecaster's own per-stock bias was applied from a few dozen overlapping checks. | 15-minute leans that were noise. |
| 7 | **Tables up to five minutes old.** The Watchlist and the followed-stocks table showed the forecast as kept at the bar, against a price that had moved. | — |
| 8 | **Several different "next 5/15 minutes" on one screen.** Head chips (the forecaster at the bar's close), the combined panel, and four engine cards, each with its own figure. | — |

## 3 · The fixes (all beside the old engines; nothing removed)

1. **From the price now** (`market/bestcast.js` `carry`, `leadOf`). What leads is the same trusted forecast *carried onto
   the price now*: the share of its move that the time left stands for, from the live price — a Brownian bridge with
   drift, no learned number in it. When the forecaster's own update is not at hand, the same carry is worked out in place.
   **The record overrules the arithmetic**: a carried forecast measured to miss clearly more than its bar-close twin
   (60 checks each, squared miss more than 4% larger) gives way to the twin.
2. **One lean.** Every candidate's chance of a rise is re-expressed as the chance of ending above the price *now*; a lean
   that would point against the shown price is not stated.
3. **The size of the move is calibrated** (Mincer–Zarnowitz: outcomes regressed on forecast moves, through the origin;
   used from 30 checks, pulled toward 1 while checks are few — weight n ÷ (n + 100) — and kept between 0 and 1.25).
   Moves the outcomes do not follow shrink toward "no change"; the screen says how much of the move is shown.
4. **Checked across the bar.** A stock open on the Desk is checked in each third of the bar; the record is kept per third
   ("made early / in the middle / late in the bar") and the band has its own scale for each third.
5. **A significance gate on the per-stock bias** (`horizon.js` `_learnLive`): a bias is applied only when it is at least
   two standard errors from zero, counting overlapping 15-minute checks as one in three (at least 8 after that count).
6. **Tables carry the forecast onto the price now** (`bestcast.rows/board`, `watchboard.js`, `app.js castPrices`): one
   quotes call for the followed stocks, never more than 2.5 seconds, never fails the page.
7. **One number on the Desk** — see section 5.

What still decides who leads is unchanged: the learned weights lead only after 150 checks over 10 sessions and only while
they miss at least 2% less than what would lead otherwise (the baseline is now the better of the prior and the carried
forecast, so the bar is higher than before).

## 4 · What the same made-up sessions show after the fixes

Six live sessions, read every 30 seconds (4,212 readings of one stock, all of them answered):

| Market | Horizon | Miss vs "no change" before | after | Band held (aim 70%) before | after | Leans against the shown price |
|--------|---------|----------------------------|-------|----------------------------|-------|-------------------------------|
| With momentum | 5 min | 19% worse | **4% better** | 63% | 70% | 0 |
| With momentum | 15 min | 7% worse | **2% better** | 60% | 70% | 0 |
| Near random | 5 min | 21% worse | 1% worse | 66% | 69% | 0 |
| Near random | 15 min | 8% worse | level (0.3% worse) | 64% | 70% | 0 |

("Before" was measured over three sessions, "after" over six; the direction and size of the change are what matter.)

In the market with momentum the lean was right 64% (5 min) and 61% (15 min) of the times it was stated. In the
near-random market it was right about half the time — as it must be; there the forecast now stays next to "no change"
instead of adding error, and the record on the screen says so.

**What this does not show.** That the real market has momentum the forecaster can use. Only the record on the VPS can
say that, and it starts again for the new parts (per-third figures, the move calibration) from the first session after
the deploy; earlier checks stay in the record and fade (half-life about 350 checks).

## 5 · The Desk in intraday order

`StockView.jsx`, `NextMoves.jsx`, `BeforeYouAct.jsx`, `intradayChecks.js`, `intraday-now.css`.

1. **Head** — price, Buy / Sell, MIS square-off. Its two chips (5M, 15M) now show the *combined* forecast's lean from the
   price now, the same as the panel under it.
2. **The decision row** — the live call with its entry, stop and targets; **Next 5 min** and **Next 15 min**; and
   **Before you act**: the call's plan read against the forecast (do they point the same way; is the stop inside the
   likely 15-minute range; is the first target within it; how far is the entry; how long to the MIS square-off; has the
   forecast earned trust on this desk). What needs a second look comes first; three are shown, the rest on a press.
   No AI, no new data: arithmetic on what the page already holds. It is a reading, not advice.
3. **The chart**, with the verdict rail beside it on a wide screen.
4. **The day's figures** (day, trend, momentum, levels), the review, the AI strip, the tabs.
5. **Behind the forecast** — the four engine cards (consensus, 15-minute forecaster, early calls, evidence) folded under
   one bar. They stay mounted, so they keep reading and the evidence alerts keep coming; the choice is remembered.

On a phone the stock now comes before the table of followed stocks (it had stood above the stock), the two forecasts
stand side by side, and the checks run across the width. With no forecast (before 9:20, after the close) the row is the
call and one line saying why.

## 6 · Left as it is, and why

- **25 followed stocks, not 40.** The forecaster follows the watchlist and the stocks opened in the last three hours, up
  to 25. Raising it means more history calls to Zerodha every five minutes; that budget was not touched.
- **Leading with the carried forecast before it is proven** is a judgement: it is the trusted forecast moved by plain
  arithmetic, and the record can overrule it. The alternative — keep showing a bar-close forecast against a live price —
  was measured to be worse than no forecast.
- **No new learner.** The made-up sessions did not show a gap that a bigger model would close; the faults were in how
  good parts were joined and checked.

## 7 · Checks

- `server/test/bestcast.test.js`: two tests that had encoded the stale-anchor behaviour (a lean "up" with the forecast
  below the price now) were corrected and say why; three new tests (carry and overrule; move calibration; thirds of the
  bar and the carried table).
- Client: `intradayChecks.test.js`, and new tests in `NextMoves.test.js`, `DeskGlance.test.js`, `HorizonCard.test.js`.
- The Desk was looked at with a made-up Zerodha in both themes at 390, 768, 1024 and 1440 px: text at 4.5:1 or better,
  nothing cut off or spilling. (A red/green figure on a tinted tile was 4.43:1 in the light theme; it now wears the ink
  shade.)
- Not done: any run against the real market, and any real order — none is placed by anything here.
