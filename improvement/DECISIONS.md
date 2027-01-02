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
