# 73. The record of AI use

1 January 2027. The owner asked for a dashboard of the AI credit used: each day's tokens and dollars, for which stock's desk, by which
model, how much in TradeAI and every other place, kept in the database.

## The record (`server/ai/ledger.js`)

- `ai_usage`: one record an IST day, kept for good. The day's total and the same figures by place, by stock (each with its places), by
  model and by hour: requests, answered, failed, tokens in, out and through the company's cache, web searches, estimated dollars, the
  part whose model has no price on file, and requests to a free model. `saved` counts answers given again without paying again.
- `ai_requests`: one record a paid request, kept for 60 days.
- Both are in `COLLECTIONS` (`server/docs.js`), so they are in MongoDB and in every backup.
- It is fed by `Engine._done`, the one place every request ends, so a failed answer that was paid for counts too. A failed write never
  fails a request.
- It holds tokens, models, places and stock names. It holds no question, answer, position, amount of money traded or person.

The stock of a request is its `subject.symbol`, or `about` for a caller that shares nothing with the other desks. The engine takes both
off before the request is sent. TradeAI's requests carry the stock asked about; Chat Trade's rounds carry none.

The day the record began, what the engine's own board had counted was taken in once (`seed`): its money total stands, Desk AI is divided
by stock and hour from its own readings, the rest could not be.

## Money

An estimate from `server/ai/prices.js`. Writing a prompt into Anthropic's cache was not counted before; it now is, at a quarter above the
input price, here and against the day's limit. The dashboard shows the whole cost and, beside the limit, the part that counts for trading.

The limit, as tightened on the evening of 1 January 2027 (`server/ai/engine.js`, `client.js`, `need.js`, `prices.js`):

- A request that waited for its turn is checked against the switch and the limit again when its turn comes, and the requests already on
  their way count at the day's average cost. Ten requests let in together just under the limit could all be sent.
- A request that ran out of time is booked with what Anthropic's stream had counted, or with an estimate from the length of what was sent;
  it used to be booked at nothing while the company charged for it.
- After a restart the day's spend is counted again from the usage records, and never put below what was priced from real token counts.
  A day that stood at the limit could be lowered by the recount and spend again.
- The limit is an amount above zero or, on purpose, none. Zero, a negative figure or a word is refused; it used to remove the limit.
- Every Anthropic model the desk can be set to has its own price row; a model not on file is priced as the dearest.

## The page

`GET /api/admin/ai/spend?days=30&day=2027-01-04` gives the report; without `days` the route answers as before. The stocks and the single
requests go to the owner only. `src/admin/AiUsage.jsx` draws it on the AI page's Usage tab: key figures, cost a day and tokens a day (two
charts, never two axes in one), then places, stocks, models and hours for the time or the day chosen, and two tables with a CSV file.
Places are in eight groups with fixed colours, checked for colour-blind readers on the light and the dark card.
