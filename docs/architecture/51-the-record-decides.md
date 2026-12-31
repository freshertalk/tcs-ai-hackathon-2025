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
- **The colour and the buttons too (31 Dec 2026).** The words said "watch" while the chip was filled green, the plan card had a green edge, and the filled buttons
  were Buy and Sell. Now one rule draws them all (`src/admin/stock/analyzer/useVerdict.js` `callTone`, `leanOf`, `relyWord`; `reading.js` `liveWords`):

  | Where | Call in play, not proven | Call in play, proven |
  | --- | --- | --- |
  | The chip in the Desk's head, the Watchlist and Home | amber | green or red, filled |
  | Under the chip | "not proven · score +94" (the record is in the tip) | "proven record · score +94" |
  | Buy and Sell in the Desk's head | both outlined (they still open the ticket) | the call's side filled, the other outlined |
  | The side's box in "One clear picture" | amber top edge | green or red |
  | The trade plan | amber edge and grade; "Take on paper" is the filled button, "Review order" the quiet one | its side's colour; "Review buy order" filled |
  | The live call in the Desk verdict | plain frame and badge; "Size this trade" is an ordinary button | its colour; the button filled |

  The call's score is said once, in the head, and no longer under the picture. Eight main buttons asked for a kind of button that had no style
  (`adm-btn--primary`), so they looked like plain ones; they are filled now, and `src/buildScripts.test.js` fails when a page asks for a kind with no style.

## A lean and a score answer to the record too (31 Dec 2026, evening)

Two things on the screens still spoke without a record behind them.

**The live scanner's lean.** It was held back only while its strength had been wrong more often than right. Over 150,000 leans every strength
has been right 49 to 50% of the time, so a strength at 50.1% would have named sides again the next morning. Once a strength has a record to
judge by (300 leans that moved, over ten sessions), it now names a side only while that record shows it right **53% or more, and two of its own
errors clear of a half** (`market/scan.js` `shownLean`). The line says "No lean is stated: weak leans here have been right 52.6% of the last
34,048. A side is named from 53%." The forecaster's own call was already silent under a stated 55%, and the Desk's 5 and 15-minute forecast
holds each strength on its record (docs/architecture/50).

**The scores.** Every score on the desk is a sum made by hand. 315 of 320 Stocks of the Day scored 70 or more and made what the rest made, so
"score +94" read as a strength it had never shown. A score is now asked for its own record, as a call is (`market/standing.js` `sortsOf`): each
session gives one pair, what its higher-scored calls made a call after charges and what the others made; with twenty sessions, the difference
must be three of its own errors clear of nothing.

| Where | The two parts | What the screen does |
| --- | --- | --- |
| The Desk's live call (`market/callproof.js`) | calls scoring 70 or more against the others (a call comes in play from 35; 45 at midday) | "sorts" or not counted yet: "not proven · score +94". "not shown" or "backwards": the number leaves the line; the tip keeps it with the sentence |
| The live scanner (`server/scanner.js` `_history`) | calls of 75 and more against the others | the sentence stands beside the record and in the score's tip |

The evening replay keeps each day's calls in the two parts from now on. The days counted before are replayed again, eight an evening, so the
Desk's sentence has its twenty sessions within three evenings; the scanner's count starts with its new record (docs/architecture/52).

## What this does not do

It makes nothing more accurate. It stops the desk from sounding surer than its record. When a call or a set-up earns its proof, the stronger words come back by themselves.
