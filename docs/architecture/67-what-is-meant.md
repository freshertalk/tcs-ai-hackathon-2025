# 67. TradeAI reads what is meant (1 January 2027)

**What was wrong.** The words of a question chose what was read. "P&L" opened the journal and "margin" the funds; the same need said
another way was answered without the data, or with the table of whatever phrase matched. An order in unusual words was answered by
the analyst instead of reaching the order desk.

**What it does now** (`server/ai/understand.js`, `TradeAI.understand`). Before anything is read, the quick model of the company in use
turns the message into a form: the question in plain words that stand alone, its kind (question, order, control, screen, talk), the
stocks, the ready table that alone would answer it, up to five readers, and how deep to go. This is the usual way a tool-using
assistant routes a request: a language model reads intent and names into a fixed schema, and code checks every field.

- The form is checked. A reader must be in the list offered to this person, a stock must be on NSE (symbols, then company names, then
  the order desk's list), a ready table must have its stock. A company that is not found is said to be missing, never replaced.
- "The other one" and "same for Infosys" are resolved from the last turns of the chat.
- The answering model still gets the trader's own words, which decide where the reading differs.
- **Plain requests stay instant.** When nothing but small words is left beside the phrase that matched ("my positions", "SBIN price
  now", `plainly` in `route.js`), no model is asked.
- **When the reading fails or takes over seven seconds the words decide**, as before.

**Orders.** A clear command still goes to the order desk at once, by its words: nothing waits in front of an exit. What the words miss
and the reading takes for an instruction goes there too, in the trader's own words. The order desk reads them itself, and a card
needs the trader's confirmation as always. Nothing is prepared from the reading. The common ways of asking to close or cancel, misspelt
or with a question behind them ("exit sbin and tell me why it fell"), are known by their words and never wait.

**What leaves the server**: the message, the last four turns without amounts, the symbols held (and which are short), the list of
readers. No quantity, price or amount of the trader's account. Of an earlier answer that showed a table of the account, a model is told
only what the table was about (`saidBefore` in `ai/private.js`); an amount the desk wrote into a follow-up question is taken out.

Tests: `server/test/tradeai-meaning.test.js`. They use a made model: they prove the routing and the checks, not how well a real model
reads. `tradeai.reading` in the live report counts readings that came, failed, or were not needed, and their time.
