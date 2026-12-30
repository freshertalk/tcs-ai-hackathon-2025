# 51. The record decides the words (30 December 2026)

The Desk said **"Long — in play"** and offered *Review order* while the record of that very call was a loss: 19,001 such calls on 100 stocks over 59 sessions
lost 0.04% each after charges. The figure was printed a few lines below. A label that says "in play" is read as "take it".

## The rule

`server/market/standing.js` turns a record into one of three words, and every screen uses the word:

| Record | Word | What the screens say |
| --- | --- | --- |
| at least 20 sessions, a profit after charges, t ≥ 3 counted by day | proven | "LONG in play", *Review order* first |
| anything else | not proven | "LONG side, watch only", *Paper* first |
| a loss after charges over at least 20 sessions | losing | the same, and the loss is written beside it |

- **The call itself does not change.** Its state, score and levels are what they were; `withStanding()` adds `stand` and rewrites the headline and the detail.
- **Set-ups earn no credit without proof** (`server/market/tradecore.js`): an unproven set-up scored 20 of 20 points on "a set-up is there". Now 0, and the action is
  "enter" only when the set-up or the desk's own call is proven.
- **The order ticket says it too.** The nudges carry the desk's record for that side, and warn when the desk sees no entry there now. Nothing is blocked: every order is
  still the owner's own press.
- **The Watchlist's column is "Levels now"**, its chips "Long now" and "Short now", and a reading older than 90 seconds shows its age.
- **Promises rescale.** A range that said "80 in 100" and held 72 is drawn wider the next day (`server/market/promises.js` `widthOf`, at most 1.6 times), and the 15 and
  30-minute forecast carries a line when its own promise was broken last evening.

## What this does not do

It makes nothing more accurate. It stops the desk from sounding surer than its record. When a call or a set-up earns its proof, the stronger words come back by themselves.
