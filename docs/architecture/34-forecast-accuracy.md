# 34 · The 5- and 15-minute forecast: more accurate between bars, honest about itself

8 December 2026. Nothing here is committed or deployed yet. No order was placed and no AI credit was spent: the forecaster
is arithmetic only.

Related: [15-minute forecaster](../../server/market/horizon.js) · [gradient-boosted trees](../../server/market/boost.js) ·
[market recorder](../../server/recorder.js).

> **About the numbers in this report.** Every figure below comes from a *synthetic* market made up inside a test script
> (30 made-up stocks, 170 made-up sessions, two different random seeds). Those figures show that the arithmetic works and in
> which direction each change moves. They are **not** a measure of how the forecaster does on real NSE stocks. Real figures
> exist only on the server, which measures them by itself (see §5). Nothing here promises accuracy or profit.

---

## 1. In short

| Asked | Found | Done |
|---|---|---|
| More accurate 5- and 15-minute forecasts | The forecast was made once per finished 5-minute bar and then left unchanged for up to five minutes while the price moved. In that time its "chance higher" still meant "higher than the bar's close", not "higher than now", and its "5 minutes ahead" quietly became 1–4 minutes. | A **live-price update** (§2) re-anchors every forecast to the live price between bars. It is on only after it has proved itself on recorded sessions it had not learned from. |
| A super reliable feature | The accuracy shown on screen was measured in a slightly flattering way (§3.1); one band width served all five horizons; the "chance higher" figures were never checked for over-confidence; the decision trees, once switched on, were never switched off again; and stale or missing data could still produce a forecast with nothing said. | **Honest training** (recipe 2, §3), **per-horizon bands and chances** (§3.3), a **nightly tree check** (§3.4) and **live safety checks** with plain notes on screen (§4). |

Nothing existing was removed. The bar forecast is still made, kept and graded exactly as before; consensus and the other
readers still get the same `horizons` and `anchor` fields. The new parts sit beside it and lead only when proven.

---

## 2. The live-price update (between bars)

### 2.1 What it does

Every 5-minute bar close produces a forecast for 5, 10, 15, 20 and 30 minutes ahead. Between bar closes, the server now takes
the stock's live price (from the quotes it already fetches, never older than 3 minutes) and updates each horizon:

- **Where the price is now** counts for part of the move: `move = a·(move since the bar) + b·(forecast move)`.
- **How much time is left** narrows the band: `spread = s·√(share of the time left)`.
- The starting point (`a = 1`, `b = v = share of the time left`) is the textbook *Brownian bridge*. The server then learns
  its own `a`, `b` and `s` for each horizon and each minute after the bar (1–5), held close to the textbook values until
  there is plenty of evidence (400 pseudo-rows of the prior).
- It learns from the **market recorder**: every stock, every minute, on the cold shelf. Each evening it replays recorded
  sessions it has not learned yet (at most 40 per run; a day needs at least 60 stocks recorded), scores each forecast
  **before** learning from it, and then folds it in.

### 2.2 When it leads

It replaces the headline on the Desk card **only** when, on recorded sessions it had not learned from:

- there are at least 20,000 scored forecasts in each group and at least 3 sessions, and
- it cut the miss by at least 0.2% against the bar forecast in **both** the short group (5 and 10 min) and the long group
  (15, 20, 30 min).

Once leading, it stays only while the gain stays above zero. The learned coefficients are used instead of the textbook ones
only when they beat the textbook by a further 0.1% in both groups. Its "chance higher" has its own calibration per group.

### 2.3 What changes on screen

- The header reads *"for 11:20 AM · updated with the live price ₹836.20 at 11:03:12 AM · 17 min ahead"* instead of
  *"from the bar that closed at 11:00 AM"*.
- The 5-minute line counts from now (*"at 11:10 AM (7 min ahead)"*), and the path starts at "now".
- Details shows "Move from now" and "Chance above now".
- The Accuracy list gains a **Live-price update** line: *in use*, or *being measured, not used yet*, with what it has
  measured so far and what it still needs.
- The card refreshes every 15 seconds instead of 30.

### 2.4 Synthetic check (not real data)

Each of the 50 unseen synthetic sessions was scored before it was learned:

| Seed | Miss cut, 5–10 min | Miss cut, 15–30 min | Direction against the price at that moment: updated vs bar forecast | Band held (target 70%) |
|---|---|---|---|---|
| 42 | 45.1% | 17.1% | 59.7% vs 44.5% (short) · 56.0% vs 46.1% (long) | 69.8% / 69.7% |
| 7 | 41.0% | 16.0% | 56.7% vs 48.1% (short) · 54.6% vs 47.4% (long) | 67.4% / 68.8% |

The striking part is the right-hand comparison: once the price has moved inside the bar, the old forecast's direction is
**worse than a coin** when judged from the current price, because it still points from the bar's close. That is a property
of the method, not of the made-up data, which is why this change is expected to help on real stocks too. How much it helps
is for the server's own replay to say.

---

## 3. Honest training (recipe 2)

### 3.1 What was flattering before

- The per-stock volatility profiles used to scale each forecast were built from **all** stored sessions, including the
  "unseen" ones later used to report accuracy. The validation sessions had therefore leaked a little into the model.
- The same unseen sessions were used both to **choose** settings (whether the trees were good enough, band width) and to
  **report** the accuracy shown on screen.

### 3.2 What recipe 2 does

- **Point-in-time profiles**: each session is scaled only by the 40 sessions before it (rebuilt every 5 sessions).
- **Unseen sessions alternate by date** between a *pick* set (used to choose settings) and a *judge* set (used only to
  report the figures shown). Training refuses to finish if either has fewer than 2,000 forecasts.
- A fair random sample of up to 160,000 unseen forecasts is kept, so long histories are not cut at the end.
- The Board says how it was tested: *"each session scaled only by the sessions before it, choices made on alternate unseen
  sessions and the numbers measured on the others."*

On synthetic data the two recipes are equal within noise, both in the walk-forward (direction 5 min: 58.6% vs 58.6%,
15 min: 55.8% vs 55.8%, on both seeds) and in how far the claimed figures sit from what then happened (a few tenths of a
point either way). That is expected: the made-up stocks keep a steady volatility, so there is little for the old way to leak.
Real stocks do not, and that is where recipe 2 matters. Its value is that **the figure on the screen can be believed**,
not a higher figure.

### 3.3 Per-horizon bands and chances

- Each horizon (5, 10, 15, 20, 30 min) now has its own band width, nudged every evening by that horizon's own coverage
  toward 70% (within 0.6–2× of the trained width). Before, one width served all five, so one horizon's band could hold too
  much while another held too little, and the evening nudge could only move them all together. In the synthetic
  walk-forward, learning one evening at a time, the 5- and 15-minute bands held 69–71% on both seeds.
- Each horizon's "chance higher" has a **temperature** chosen on the pick sessions: if the model says 70% and is right 62% of
  the time, the chance is softened until it matches. It is changed only when that improves the log loss by at least the
  usual margin on at least 2,000 forecasts; otherwise it stays at 1 (no change).
- A model trained by the old recipe keeps serving until the server retrains it **once, by itself** (no button needed).

### 3.4 The nightly tree check

The gradient-boosted trees were switched on per horizon once proven, and then never re-checked. Now each evening the server
measures, on the sessions it learns that evening (older evenings counting a little less), whether the trees still cut
the miss. A horizon's trees switch **off** when they
have added to the miss over at least 20,000 forecasts, and switch back **on** when the gain recovers to half the usual
margin. The Board says when this happened.

---

## 4. Live safety checks

A forecast is now withheld, or carries a plain note, when the data under it is not fit:

| Case | What happens |
|---|---|
| Zerodha's newest finished 5-minute bar is more than two bars (+1 min) late | **No forecast**: *"Zerodha's 5-minute bars for this stock are late: the newest finished one ended at HH:MM."* |
| No trades in the stock for the last three bars | **No forecast**: *"No trades in this stock for the last 15 minutes…"* |
| NIFTY 50's 5-minute bar missing | Forecast kept, note: the market's own move is left out. |
| The newest bar one bar late | Forecast kept, note: it starts from the bar before. |
| Live price older than 3 minutes | The live-price update is not applied; the bar forecast is shown. |
| Stock at its upper or lower circuit | Expected prices clamped to the band limit, with a note. |

The notes are listed under the "Why" line, in a box labelled for screen readers as *"What this forecast could not see"*.

---

## 5. What only the server can show

1. **On deploy**, the forecaster sees a recipe-1 model and retrains once with recipe 2 (training time on the server is not
   yet known; the old model keeps serving meanwhile).
2. **The live-price update starts "being measured"**. The supervisor duty *"Live-price update: evening learning"* replays the
   recorded sessions in quiet hours. A superadmin can also press **Replay recorded sessions** on Research → How the forecasts
   did → 15-minute forecaster (at most 12 times an hour). It needs at least 3 recorded sessions and 20,000 scored forecasts in
   each group before it can lead.
3. **The real figures** (miss cut, direction, band held, per-horizon temperatures and band widths) then appear on the Desk
   card's Accuracy list and on the Board. Those are the only figures that should be quoted.

---

## 6. Where it lives

| Part | File |
|---|---|
| Live-price update: arithmetic, evidence, decision | `server/market/nowcast.js` (new) |
| Live-price update: evening learner, status | `server/nowcast.js` (new) |
| Recipe 2, point-in-time profiles, temperatures, per-horizon bands | `server/market/horizon.js`, `server/horizon.js` |
| Nightly tree check | `server/market/boost.js`, `server/horizon.js` |
| Live safety checks, live-price view | `server/horizon.js` |
| Recorded dates for the learner | `server/recorder.js` |
| Routes `GET /api/admin/market/nowcast`, `POST /api/admin/market/nowcast/learn`; supervisor duty | `server/app.js` |
| Desk card and Board | `src/admin/stock/analyzer/HorizonCard.jsx`, `horizon.css` |
| Tests | `server/test/nowcast.test.js` (6), `server/test/horizon-recipe2.test.js` (9), `HorizonCard.test.js` (+3) |

## 7. Checked

- Server test suite: 1,558 tests, all passing. Client test suite: 133 suites, 738 tests, all passing.
- The Desk card in both modes (live-price update leading / not yet) and the Board, in a production build served with
  made-up forecasts: no overflow or cut-off text at 375, 768, 1024 and 1440 px (the Details table scrolls sideways inside its
  frame on phones, as it did before); all text in the card at 4.5:1 or better in both themes.
- **Not checked**: anything on real NSE data, real Zerodha bars, or the server's own recorded sessions.
