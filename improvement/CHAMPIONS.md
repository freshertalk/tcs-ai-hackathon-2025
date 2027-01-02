# Champion versions

The rules and models in use. The trained models themselves live in the database; `server/champions.js` keeps the last five of each, and the
page Record → Health and accuracy lists them. This file records the versions of the rules in the code.

| Part | Version in use | Since | Where |
|---|---|---|---|
| Plan of a trade (stop, targets, cost) | see `VERSION` | 30 Dec 2026 | `server/market/planner.js` |
| Bench | 3 | 30 Dec 2026 | `server/market/bench.js` |
| Level map | levels-v2 | | `server/market/levelmap.js` |
| Range wall | wall-v3 | | `server/market/wall.js` |
| Race to target or stop | race-v2 | 29 Dec 2026 | `server/market/race.js` |
| Daily forecast | daily-v1 | 4 Dec 2026 | `server/market/dailyfc.js` |
| Trend forecast | trend-v1 | 4 Dec 2026 | `server/market/trendfc.js` |
| Ten at 8 AM | ten-v1 | | `server/morningten.js` |
| Call card | callcard-v1 | 4 Dec 2026 | `server/market/callcard.js` |
| Trailing stop | rg-trail-1 | | `server/riskguardian/trail.js` |

Challengers are shown by the parts themselves: the forecaster's candidates, the trail models in shadow, the set-up factory's trials.
