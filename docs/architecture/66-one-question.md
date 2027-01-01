# 66. One question is enough (1 January 2027)

**What was wrong.** "My trade behaviour, area of improvement" was answered with "your journal statistics did not load". The journal
was there. TradeAI chose what to read by the words of the question, and this one had no "profit", "loss" or "journal" in it. In Auto
the model that wrote the answer had no way to ask for what it lacked.

**What it does now.**

1. **The trader's own file goes with every question a model answers**, whatever its words (`server/trader-file.js`): three months and
   since the first trade, by hour, weekday, side, stock and holding time, what follows a win or a loss, tagged mistakes, green days
   that turned red, learnings, slippage, today's trades. Beside a named stock the short one, with the trader's trades in it. Each part
   is read on its own: one that fails is named in `notRead`, and the rest stands.
2. **The model may ask once for what is missing** (`needs`). It is shown the readers not yet used; the desk reads up to five (one
   paid) and puts the question again at once. The second answer is the answer.
3. **The rest of DrishtiAI became readers** (`server/ai/agent.js`, PAGE): single trades, the guards, holdings, what each engine has
   been worth, the practice accounts, watchlists, the days ahead, a stock's past months and years, coming events.

**The trader's money stays here.** Amounts go out as "u", a hundredth of the trader's average losing trade, whose worth is never
told. The desk writes the rupees into the answer on its way to the page, with an unseen mark (U+2060) by which the amount is taken
out of the history sent with the next question. Quantities are left out, and the trader's typed notes go without their numbers.

**Not given to TradeAI**: expenses, loans, the vault and the Kundali pages. They are private and no part of trading. Readers marked
`owner` are neither offered to nor read for anyone else.

Tests: `server/test/tradeai-everything.test.js`.
