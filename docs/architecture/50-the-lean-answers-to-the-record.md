# 50. The lean answers to the record, and a bug hunt through the trading logic (30 December 2026)

The owner: "Improve intraday trading logics in backend. Identify bugs and fix."

Where to start was read off the live server, not guessed: `GET /api/ops/report` during the session of 30 December, an hour after the last deploy.

## 1. What the live record said

| Reading | Value | Meaning |
| --- | --- | --- |
| 15-minute forecast, stated leans | 49.5% right of 670 "slight", 35% of 71 "clear" | Worse than a coin, and the stronger the lean the worse |
| 5-minute forecast, stated leans | 44.8% right of 525 | The same |
| 5-minute forecast, share of its move kept | 0 | The record had already cut the price forecast down to "no change" |
| Opening forecast | missed 0.55% against 0.49% for "opens at the previous close"; direction right 66% of 107 | Right about which way, too large about how far |
| Health check | "ten groups did not finish 4 times in a row" | Four runs of 8 December; the job has not been due since |
| Error lines | "GET /api/admin/live took 3434.2 s" | An event stream that stayed open for as long as the page did |

## 2. The lean (`server/market/bestcast.js`)

The size of a forecast move was already calibrated on the record (15 December). The lean was not: the screen went on stating "rise more likely" beside a record that said such leans had been wrong more often than right.

| Was | Is |
| --- | --- |
| A lean is stated whenever the chance is 54% or more | A lean of a strength (slight, clear, strong) that has been right less than half the time lately is **held back**: the forecast says "no lean" and a chance of 50%, and says on what record |
| Only stated leans are judged | Every lean the arithmetic comes to is judged, stated or held back, on a record that fades (about 330 calls count) |
| — | A strength comes back once its record shows 53%. The gap between 50% and 53% stops a lean that is right half the time from flickering on and off |
| — | A strength with fewer than 60 judged calls of its own goes by every strength together |

The price forecast and its band are untouched. The record of stated leans (`leanCalls`, `leanRight`, and the proof a lean needs before it counts in a trade's grade) still counts stated leans only.

With the record as it stood on 30 December, every strength is held back at both horizons from the first forecast after the deploy.

Not done: the cause. The forecasts that are combined were read for a wrong sign or a wrong reference price (section 5); what the record shows is that the stronger opinions of the consensus have not been borne out over seven sessions, which is also what a week of noise can look like. The hold does not need to know which: it follows the record either way.

## 3. The opening forecast (`server/market/openfc.js`)

`learnFrom` now measures how much of the blended gap the opens have really followed: the real gap regressed on the blended gap, through the origin, each with the stock's own bias taken out, pulled toward 1 by thirty forecasts' worth, between 0 and 1.2. `forecastOpen` states that share of the blend (stocks only; the index keeps its own cue correction). The share is measured on the blend before it is cut (`blendPct`, kept with each forecast), so a forecast already cut does not cut itself again.

A forecast that told nothing ends at "opens at the previous close"; a right-sized one keeps all of it. The screen says the share when it is below 1.

## 4. Two warnings that were not true

| Warning | Fix |
| --- | --- |
| "automatic ten groups did not finish 4 times in a row", three weeks after the fact | `TrainGuard.troubles()` drops a run that never ended once its pause has been over for two days and nothing has started the job again. Dying again brings it back |
| "[slow] GET /api/admin/live took 3434.2 s" | An answer whose content type is an event stream is not timed as a slow answer |

Both sat in the health check and the error report, where they hid the lines that matter.
