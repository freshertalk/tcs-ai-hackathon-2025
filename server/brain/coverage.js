// server/brain/coverage.js
// 2 Jan 2027: every address of DrishtiAI's own API beside what TradeAI does for it, so that a feature cannot be added without the chat
// knowing of it (test/brain-coverage.test.js walks the running app's routes: one that is not here fails, and so does a line here
// whose route is gone). "METHOD path", with GET left out, under /api/admin/.
"use strict";

const list = (/** @type {string} */ s) => s.trim().split(/\s*\|\s*/);

/** The actions that do in the chat what the address does on its screen. */
/** @type {Record<string, string>} */
const DONE = {
  "market.status": "clock | market/status | market/sessions | market/context",
  "market.overview": "market/core | market/signals | indices | indices/compare | market/next-session | POST indices/refresh | ai/forecast",
  "market.movers": "market/scan",
  "market.global": "market/global | POST market/global/refresh",
  "market.holiday": "stock/holidays | POST stock/holidays/refresh | POST stock/holidays/nse/refresh",
  "market.expiry": "market/expiries | POST market/expiries/refresh",
  "market.options": "market/options/:symbol",
  "calendar.events": "calendar/year | calendar/years | POST calendar/fill | market/ahead",
  "stock.quote": "market/quotes | market/search | market/stream | market/candles/:symbol | market/tape/:symbol | market/watchboard",
  "stock.levels": "market/analysis/:symbol | market/intraday/:symbol | ai/intraday/:symbol",
  "stock.forecast": "market/core/:symbol | market/open-forecast/:symbol | market/bestcast | market/bestcast/:symbol | market/nowcast | market/horizon | market/horizon/:symbol | market/ahead/:symbol | market/morning/:symbol | market/edge | market/edge/:symbol | ai/pulse/:symbol | ai/outlook/:symbol",
  "stock.plan": "market/callcard/:symbol | market/dossier/:symbol | POST market/core/calls/:id/opened",
  "stock.advice": "market/verdict/:symbol | market/consensus/:symbol | market/evidence | market/evidence/:symbol | scanner/stock/:symbol",
  "stock.history": "market/behaviour/:symbol | market/seasonality/:symbol | market/backtest/:symbol | research/stock/:symbol",
  "stock.news": "market/news/:symbol",
  "stock.delivery": "POST market/delivery/refresh",
  "account.positions": "trading/positions | trading/live | trading/summary | flight | flight/day/:date | flight/stream | POST flight/sync | POST flight/levels | review/positions | market/evidence/positions",
  "account.orders": "trading/orders | trading/orders/:id/history",
  "account.pnl": "trading/status | trading/stream | live | live/status",
  "account.trades": "trading/journal/days | trading/day-trades",
  "account.charges": "trading/journal/charges | POST trading/journal/charges/refresh",
  "account.protection": "trading/risk-guardian/calibration | trading/risk-guardian/record",
  "order.place": "POST trading/orders | POST trading/preview | POST chattrade/message | POST chattrade/cards/:id/confirm | POST chattrade/cards/:id/cancel | POST chattrade/cards/:id/edit | POST chattrade/cards/:id/refresh | chattrade/chats | POST chattrade/chats | chattrade/chats/:id",
  "order.exit": "POST trading/exit | POST trading/exit-all | POST trading/collect | POST trading/exit-guard/:id/approve | POST trading/exit-guard/:id/not-now",
  "order.cancel": "DELETE trading/orders/:variety/:id",
  "order.modify": "PUT trading/orders/:variety/:id",
  "trail.adjust": "POST trading/risk-guardian/trail-again",
  "control.set": "PUT trading/switch | PUT trading/controls/:id | PUT trading/cancel-on-close | PUT trading/risk-guardian/mode",
  "controls.show": "trading/controls | trading/risk-guardian",
  kill: "POST chattrade/kill | POST trading/risk-guardian/kill",
  "ai.switch": "PUT ai/master",
  "ai.limit": "PUT ai/spend | PUT ai/need | POST ai/need/resume",
  "ai.usage": "ai/spend | ai/need | ai/status",
  "ai.asks": "ai/asks",
  "risk.set": "PUT trading/risk",
  "risk.show": "trading/risk",
  "limits.set": "PUT trading/limits",
  "goal.set": "PUT trading/discipline",
  "goal.show": "trading/discipline | trading/greendays",
  "setting.set": "PUT trading/auto-switch | PUT trading/shield | PUT trading/risk-guardian/settings | PUT chattrade/settings | PUT trading/exit-guard/settings | PUT autopilot/settings | PUT market/sniper/settings | PUT flight/settings | PUT research/auto | PUT robot/settings | PUT tradeai/settings | PUT vault/settings",
  "setting.show": "chattrade/status | flight/settings | research/auto | robot/settings | tradeai/settings | vault/status",
  "job.run": "POST social/refresh | POST picks/refresh | POST daypicks/refresh | POST market/screener/sync | POST trading/journal/capture | POST vault/backup | POST notify/test | POST warmup/run | POST chattrade/eod/skip | POST chattrade/unlock | POST trading/risk-guardian/left/cancel | POST trading/risk-guardian/halt/reset | POST learn/run | POST setups/run | POST bench/run | POST ten/run | POST paper/reset",
  "alert.list": "market/alerts | market/alerts/watch",
  "alert.add": "POST market/alerts | POST market/alerts/:id/fired",
  "alert.remove": "DELETE market/alerts/:id",
  "watchlist.show": "market/watchlist | market/watchgroups | market/lists",
  "watchlist.add": "PUT market/watchlist",
  "notify.set": "PUT notify",
  "pref.set": "prefs | PUT prefs | DELETE prefs",
  "picks.day": "daypicks",
  "picks.ten": "ten | ten/brief | POST ten/cues",
  "picks.top": "picks | picks/rsi",
  "scanner.calls": "scanner | market/watchboard/inplay | market/sniper | market/now",
  "setup.market": "market/setup | setups",
  "screener.run": "market/screener/board | market/screener/rsi | market/screener/status",
  "news.latest": "social | social/feed | social/stream",
  "news.results": "social/digest",
  "report.day": "analysis/day/:date | analysis/snapshot/:date",
  "report.journal": "trading/journal | trading/journal/periods",
  "report.accuracy": "market/scorecard | bench | analysis/outcomes | trading/exit-guard/record | autopilot/playbook/:symbol",
  "system.health": "health | reads | metrics | market/warm | market/warm/stream | system/memory | build | recorder | option-recorder",
  "automation.show": "automation | POST automation/run",
  "autopilot.show": "autopilot | POST autopilot/proposals/:id/:action",
  "exitguard.show": "trading/exit-guard",
  "paper.show": "paper | robot | robot/days | robot/day/:date",
  "warning.list": "alerts/critical | POST alerts/critical/seen",
  "expense.show": "expenses",
  "loan.show": "loans",
  "chat.new": "POST tradeai/ask | POST tradeai/confirm/:id | tradeai/cards | tradeai/job/:id | POST tradeai/job/:id/stop | tradeai/suggest | tradeai/prompts | DELETE tradeai/convs/:id | tradeai/convs/:id | PUT tradeai/convs/:id | PUT tradeai/convs/:id/pin",
  "chat.search": "tradeai/convs",
  "prompt.save": "tradeai/mine",
  "schedule.add": "PUT tradeai/mine",
};

/** The chat opens the screen; the work itself needs a form, a file or a page to read, which that screen has. */
/** @type {Record<string, string>} */
const OPENS = {
  "screen.open expenses": "POST expenses | PUT expenses/:id | DELETE expenses/:id | expenses/review | POST expenses/review/ai",
  "screen.open loans": "POST loans | PUT loans/:id | DELETE loans/:id | PUT loans/:id/details | loans/:id/documents/:docId | loans/:id/documents/:docId/view | DELETE loans/:id/documents/:docId | PUT loans/:id/months/:month | POST loans/:id/paid-upto | POST loans/:id/payments | PUT loans/:id/payments/:pid | DELETE loans/:id/payments/:pid | POST loans/:id/restore | POST loans/:id/settle | POST loans/ai/ask | POST loans/ai/insights | POST loans/documents/read | POST loans/documents/combine | POST loans/documents/apply-all | DELETE loans/documents/:token | POST loans/documents/:token/ai | POST loans/documents/:token/apply | POST loans/documents/:token/hint | loans/documents/:token/page/:page | POST loans/documents/:token/page/:page",
  "screen.open kundali": "kundali | POST kundali/people | PUT kundali/people/:id | DELETE kundali/people/:id | PUT kundali/chart | DELETE kundali/chart | POST kundali/upload | DELETE kundali/documents/:id | kundali/chart/export | kundali/documents/:id | PUT kundali/documents/:id | kundali/explain | kundali/match | kundali/places | POST naam/:kind",
  "screen.open academy": "academy | academy/chapter/:id | academy/export | academy/glossary | academy/practice | academy/quiz/:module | academy/revision | academy/saved | academy/search | academy/studio | academy/term/:slug | POST academy/me/bookmark | POST academy/me/mark | POST academy/me/note | POST academy/me/quiz/:module | POST academy/me/read | POST academy/me/visit | POST academy/write/paid | POST academy/write/pause | POST academy/write/restore | POST academy/write/resume | POST academy/write/start",
  "screen.open journal": "analysis/analytics | analysis/compare/:date | PUT analysis/day/:date | DELETE analysis/day/:date | POST analysis/day/:date/ai | analysis/days | analysis/lab | analysis/lab/:date | analysis/learnings | POST analysis/learnings | PUT analysis/learnings/:id | DELETE analysis/learnings/:id | analysis/retro | POST analysis/retro/ai | analysis/retro/replay | POST analysis/retro/replay | POST analysis/retro/replay/stop | analysis/settings | PUT analysis/settings | trading/coach | POST trading/coach | PUT trading/journal/account-since | trading/journal/capital | POST trading/journal/capital | DELETE trading/journal/capital/:id | trading/journal/eras | POST trading/journal/excursions | trading/journal/files | trading/journal/files/:id | DELETE trading/journal/files/:id | POST trading/journal/files/:id/reimport | PUT trading/journal/manual/:date | DELETE trading/journal/manual/:date | trading/journal/other | POST trading/journal/other | DELETE trading/journal/other/:id | trading/journal/pnl | POST trading/journal/pnl/:key/apply | DELETE trading/journal/pnl/:key/apply | trading/journal/reconcile | POST trading/journal/reconcile/apply | DELETE trading/journal/reconcile/:date | POST trading/journal/retro | trading/journal/retros | trading/journal/retros/:id | DELETE trading/journal/retros/:id | POST trading/journal/review | POST trading/journal/review/:id/rule | trading/journal/reviews | trading/journal/snapshots | PUT trading/journal/tags | POST trading/journal/upload | PUT trading/journal/upload/:id/:index | POST trading/journal/upload/:id/finish | POST trading/journal/upload/:id/finish-console | POST trading/journal/views | DELETE trading/journal/views/:id",
  "screen.open news": "POST social/brief | PUT social/settings | POST social/sources | PUT social/sources/:id | DELETE social/sources/:id | PUT social/marks | POST social/items/:id/ai",
  "screen.open screener": "POST market/screener/custom | POST market/screener/stop | market/scans | POST market/scans | DELETE market/scans/:id | POST market/lists | PUT market/watchgroups | PUT market/watchgroups/list",
  "screen.open paper": "PUT paper/auto | POST paper/history | POST paper/live | PUT paper/settings | robot/compare/:date | POST robot/improve | POST robot/learn | robot/learning | robot/levels | robot/predictor | POST robot/reset-rules | POST robot/study",
  "screen.open record": "learn | learning | knowledge | POST learning/digest | POST learning/lessons | POST learning/notes | PUT learning/notes/:id | DELETE learning/notes/:id | POST learning/refresh | usage | vault | vault/collection/:name | vault/doc | vault/history/:symbol | vault/log | vault/options/:date | vault/tape/:date | vault/backups/:file | vault/history.csv.gz | vault/options.csv.gz | vault/tape.csv.gz",
  "screen.open ai": "ai/brains | POST ai/brains | DELETE ai/brains/:id | PUT ai/brains/:id/enabled | POST ai/brains/:id/move | POST ai/brains/:id/revert | ai/engine | ai/engine/live | ai/ensemble/status | PUT ai/ensemble/settings | ai/journal | ai/shared | ai/skills | PUT ai/skills | POST ai/skills/reset | PUT ai/settings | POST ai/models | POST ai/test | POST ai/asks/:key/allow | POST ai/asks/:key/dismiss | morning-ai | POST morning-ai/run | PUT morning-ai/settings | PUT scanner/settings | PUT picks/settings | PUT indices/settings | PUT market/evidence/ai",
  "screen.open desk": "ai/debrief | POST ai/debrief | POST ai/debrief/:id/lesson | ai/decision/:symbol | POST ai/decision/:symbol | ai/ensemble/:kind/:symbol | POST ai/ensemble/:kind/:symbol | ai/ensemble/job/:id | ai/live/:symbol | POST ai/live/:symbol | ai/news/:symbol | POST ai/news/:symbol | ai/research | POST ai/research | ai/research/:id | POST ai/review | POST ai/strategy/:symbol | ai/world | POST ai/world | POST flight/ai | POST indices/ai | POST market/core/:symbol/ai | POST market/evidence/:symbol/ai | POST market/evidence/:symbol/open | POST market/news/:symbol/ai | POST research/stock/:symbol/ai | review/:page | POST review/:page/ai | POST review/positions/ai | POST scanner/ai | POST market/sniper/:id/:action | POST autopilot/events | DELETE autopilot/events/:id | POST autopilot/recalibrate",
};

/** Not in the chat, and why. */
/** @type {Record<string, string>} */
const NOT = {
  "a key, a password or a token is typed on its own screen, never in a chat": "PUT social/creds | PUT market/global/key | PUT market/kite | PUT settings/email | POST settings/email/test | POST settings/email/verify | PUT settings/google | PUT settings/analytics | settings | settings/email | whatsapp | PUT whatsapp | POST whatsapp/preview | POST whatsapp/test | notify | PUT accounts/me/kite | DELETE accounts/me/kite | accounts/me | POST accounts/me/disconnect | /api/public-config",
  "who may sign in is decided on the people's screen, never by a message": "accounts | PUT accounts/people/:email | admins | POST admins | PUT admins/:email | DELETE admins/:email | POST admins/:email/link | POST admins/:email/signout | POST admins/:email/unlock | requests | POST requests/:id/approve | POST requests/:id/decline | auth/audit",
  "the login to Zerodha is a page of Zerodha": "market/kite/login | market/kite/callback | POST market/kite/disconnect | accounts/kite/login | accounts/kite/callback",
  "the same learning runs every evening and with the job learn.run": "POST daypicks/learn | POST market/ahead/learn | POST market/ahead/train | POST market/behaviour/learn | POST market/evidence/learn | POST market/evidence/train | POST market/horizon/learn | POST market/horizon/train | POST market/morning/learn | POST market/nowcast/learn | POST market/open-forecast/learn | POST recorder/learn | POST trading/risk-guardian/calibration/run",
  "a record of what was done, for looking into a fault": "trading/audit | trading/risk-guardian/audit | chattrade/audit | chattrade/learning | DELETE chattrade/learning/:id | POST chattrade/learning/:id/promote | POST chattrade/remember | DELETE chattrade/remember/:id | POST usage/open",
  "it changes the program, not the trading": "flags | PUT flags/:name | system/deploy | POST system/deploy | PUT market/demo",
  "it cannot be undone, so only its own screen does it": "DELETE vault/backups/:file",
  "a file is added with the chat's own button": "POST tradeai/attach | DELETE tradeai/attach/:id",
};

/** @returns {{ done: Map<string, string>, opens: Map<string, string>, not: Map<string, string> }} route → action, screen or reason */
function coverage() {
  const map = (/** @type {Record<string, string>} */ o) => new Map(Object.entries(o).flatMap(([to, routes]) => list(routes).map((r) => /** @type {[string, string]} */ ([r, to]))));
  return { done: map(DONE), opens: map(OPENS), not: map(NOT) };
}
module.exports = { coverage, DONE, OPENS, NOT };
