# DrishtiAI: rules for every session

- When the owner's message is the word "Improve" (in any capitalisation), load `improvement/STANDING_ORDERS.md` at once and carry out a full
  improvement run under it, without asking anything. With a module name after it ("Improve Screener"), start with that area, then go on
  with the rest.
- The state of the improvement work is in `improvement/`: read `BACKLOG.md`, `CHANGELOG.md`, `DECISIONS.md` and `metrics-history.json` first,
  and go on from where the last run stopped.
- The safety rules in `improvement/STANDING_ORDERS.md` stand above everything else there: no real order is ever placed, changed or cancelled
  by Claude; no credential is printed, logged or committed; no risk limit is loosened; a change to the live order path ships behind a flag and
  in shadow first.
- This repository is public: no personal detail, position, amount or account figure of the owner goes into it, `improvement/` included.
