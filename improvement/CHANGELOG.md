# What changed, run by run (newest first)

## 2 January 2027 · Build, task 3: the live news hub

**Built.** `/vdesk/social` is one live feed, one row a story, newest first: source, India time, stocks, categories, tone, Open. Filters by kind,
source, category, stock, language, positions, watchlist, time, unread and saved; search; saved headlines; muted sources; several articles opened at
once; an in-app alert for news on an open position; "All news on …" from the Desk's news panel; results days ahead; each source's health.
27 sources were added to the registry and can be paused, removed or extended from the settings. TradeAI answers the latest news on a stock,
news on the positions and the watchlist, today's filings and the results calendar from the stored feed, without AI.

**Rules, not AI,** do the collecting, tagging and joining. The AI adds two lines, a translation, tone and impact to one headline, on a press.

**Measured.** From a source's answer to the row on the screen: 34 to 62 ms in a real browser on the build machine, with one source down, one hanging and
one sending a web page in place of a feed. How soon a source's own feed carries its story is the publisher's pace plus the reading interval (1 to 15
minutes); the health panel shows the figure measured on the live server.

**Not proven.** The 27 sources are not counted in the news mood or in any forecast. The feed addresses could not be reached from the build machine, so
they are verified on the live server after the release.

**Tests.** 16 in `server/test/newshub.test.js`, 7 in `src/admin/social/Feed.test.js`, and `scripts/e2e-news.js` (22 checks on each of three
screens). Full suites: 2,833 server and 1,247 screen tests, 0 failed. All 14 size budgets hold.

**For the owner.** Reuters has no public feed: its headlines come through Google News. X accounts need the owner's own X API token. Bloomberg, the
Financial Times and The Economist show only what their public feeds give.

## 2 January 2027 · Build, tasks 1 and 2: TradeAI and its sidebar

**Built.** One calm chat screen: a sidebar, one column, one composer. Answers come from DrishtiAI's own data first ("From DrishtiAI data");
the AI ("With AI") is asked only when it is ON and the rules are unsure or the question is open. Figures, tables, lists, questions with
answers to tap, change cards and order cards are drawn in the conversation, in the language and script of the question; a reply can be read
aloud and a question spoken, where the browser can. The sidebar holds the chats by day (rename, pin, archive, export, delete), and folded
groups for quick actions, market, modules, saved and scheduled questions, reports, status, preferences and help. Every line of it is
words sent to the chat, and a test holds each of them to a registered action.

**One action registry** (`server/brain/`) over the same routes the screens use. A parity test fails the build when a route has no chat action
and no written reason. Every change is a card first and goes to the audit log.

**Measured (nobody claims perfect understanding):**

| Corpus | Messages | Right | Wrong action |
|---|---|---|---|
| Tuned on | 2,130 | 100% | 0 |
| The last batch before it was tuned on | 287 | 91.6% | |
| Holdout, never used for tuning | 586 | 85.8% | 14 cards with a wrong detail |

The holdout's required result, no wrong action, is **not met**: 14 of its 586 messages lead to a confirmation card with a wrong detail (the owner
still sees it and has to confirm). None came from a message that asked for nothing. The other misses are questions back or an unclear answer.
Live messages that were misunderstood are kept for the corpus by themselves.

**Found and fixed on the way:** a phone hid the sidebar's last lines behind the bar at the foot; a card looked expired on a device with a wrong clock;
the briefing was not answered with the AI off; the help offered two sentences the rules did not know.

**Tests.** `scripts/e2e-tradeai.js` opens the chat in a real browser on three sizes and both themes, goes through every state and fails on a
console error, an unhandled rejection, a 5xx answer or a broken layout. GitHub runs it on every push.

## 2 January 2027 · Build, task 4: the Mandir is gone

**Removed.** Screen: `src/admin/temple/` (the player, its provider, the card, the style sheet, the test), the ॐ button in both headers, the
Mandir tile on the home page, its glossary and help sections. Server: `server/temple.js`, its test, seven routes under
`/api/admin/temple*`, its entry in the health list, its live mapping, its line in the preview texts. Files: the Panchmukhi Hanuman picture
(192 px in `public/logo/`, the original in `art/`). Its words in README, BRAND and the in-app document. No package was used only by it.

**Kept, because it is not the Mandir's:** the "Puja & temple" expense category, the temple places in the Kundali's place list, and a name
in the baby-name list.

**Data.** `server/retired.js` moves the Mandir's settings record and its uploaded audio and video into
`server/data/retired/mandir-<day>/` with a manifest, once, at the first start without it. Nothing is destroyed. The Kundali's papers share
that media folder and are not touched. Way back: stop the server, `node server/retired.js --back`.

| | Before | After |
|---|---|---|
| All JavaScript (KB, gzip) | 1565.1 | 1555.9 |
| All CSS (KB, gzip) | 209.9 | 209.0 |
| Largest script (KB, gzip) | 148.4 | 140.5 |
| Server routes | 562 | 555 |

Gates: server suite, 1,233 client tests, build, lint, style check, 14 size budgets. The Settings page was opened in a browser at 1440 and
390 px with no console error.
