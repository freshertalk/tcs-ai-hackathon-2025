# 74. The AI switch (1 January 2027)

One switch at the top of `/vdesk/ai` stands over every AI feature of trading. The owner asked that AI credit be used only while they are
there, and never after 3:35 PM, on a holiday or with Zerodha disconnected.

| Part | File |
| --- | --- |
| The switch and the rules that end it | `server/ai/master.js`, kept in `ai/master.json` |
| Where a request meets it | `server/ai/engine.js` (`run`), before the credit guard and the day's limit |
| Automatic work that must not even start | `server/ai/spend.js` (`off`), `server/ai/need.js`, `server/ai/lead.js`, `server/morning-ai.js` |
| The press | `PUT /api/admin/ai/master { on }`, superadmin only; the state comes with `GET /api/admin/ai/status` as `master` |
| Screens | `src/admin/AiMaster.jsx`, `src/admin/stock/analyzer/useDeskAi.js`, TradeAI's line above its box |

## Rules

- It is off until it is pressed, and nothing but the owner's press turns it on.
- It ends at 3:35 PM of a trading day when it was turned on before that, when a new day begins, when Zerodha was connected and has been
  missing for five minutes, and after 30 minutes without activity. A press counts at any hour, so an evening's review can be asked for.
- There is no timer. The end is worked out from the time of the press and of the last activity at every read, so a restart or a missed tick
  cannot leave it on. The moment Zerodha went missing is kept in the record too, so a restart does not begin the five minutes again; a
  record that says ON without its times is read as OFF. A refused request has the code `ai_off`, and no other model is tried.
- Activity is a press, key, wheel, touch or a pointer that moved on the screen within the last minute (a page scrolling under a resting
  pointer is not): `src/admin/api.js` then sends `X-Active: 1` with its
  requests. A page that only reads by itself is not activity. A Desk AI reading of a stock the owner holds is, and so is the owner's message
  on WhatsApp.
- Exits, stops and trailing stops use no AI and do not look at the switch. Loans, the Academy, Vinaypedia and the Kundali pages are outside
  it (`forTrading` in `engine.js`).
- Tests of the AI features run without it; `aiMaster: true` puts it in force (`server/test/ai-master.test.js`).
