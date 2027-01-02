# Assumptions and decisions (newest first)

## 2 January 2027, the one-time build

1. **One branch per task, merged here.** Each task is done on its own local branch and merged into the session's branch, then `main`. Only those
   two are pushed.
2. **Chat reads typed words by rule first.** The earlier order (29 December 2026: no rule, list or grammar reads the trader's words, only the AI)
   is replaced by the owner's newer one: a fixed parser first, the AI only when it is unsure and switched on. What stays from before: nothing
   is guessed, every order is confirmed on screen, and a sell without an open long is shown as a new short sale.
3. **Order path.** A change to the live order path ships behind a flag and in shadow for five sessions, as the standing orders say, also where an
   earlier message asked for it to go live at once. The safety rule overrides.
4. **No account data here.** The repository is public, so `improvement/` holds rates, counts and percentages of the system, never the owner's
   positions, amounts or profit.
5. **Trading OFF and a typed order.** While Trading is OFF an order typed in the chat becomes a practice card (the simulated mode the order desk
   already had), marked as such. It never reaches the broker.
6. **The corpus and its holdout.** A fifth of all messages, drawn by a hash of their ids, went to the holdout before one of them was read or
   run. It is only ever counted, never opened. The later batches were first read out of sample, and only then tuned on.
7. **A looser protection needs its new value typed.** The card shows the old and the new value; Confirm stays shut until the new one is typed.
   Turning Trading or the AI on needs the word ON.
8. **What the chat does not do.** Passwords, keys, sign-in and other credentials are never taken in a chat; the parity test holds the list, with
   the reason for each. A long form (a tradebook upload, a Kundali) is opened on its own screen.
9. **Scheduled questions are own-data questions only.** They are answered without AI, so a schedule can never spend money or change a setting.
10. **The chat's preferences** (language, spoken replies, usual quantity, risk per trade) are stored only once the owner sets one.
11. **A card's time is counted by the server,** so a device with a wrong clock neither hides a good card nor shows an old one.
12. **AI OFF and an open question.** DrishtiAI's own rule-written answers (briefing, watchlist scan) are tried first; if none fits, the chat says so
    and offers the nearest things it can answer.

