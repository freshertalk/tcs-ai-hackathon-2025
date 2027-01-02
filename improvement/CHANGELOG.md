# What changed, run by run (newest first)

## 2 January 2027 · Backup Database, Upload Database, a copy in Google Drive every night, and moving to another server

**Two buttons** on Data & backups, for the owner alone. Backup Database writes everything (records, learning, files, settings, keys) into one file locked with the
owner's passphrase. Upload Database brings such a file in: checked first, written beside the present data, every record compared, changed over while the app
starts, with a way back. **Test** does the whole import and removes it again.

**Every night at 11 PM** the same file is made and, once the owner has connected it, copied into Google Drive in a folder named after the day. Nothing in Drive
is deleted unless the owner sets a number of days.

**An imported copy is in standby:** no automatic order, stop, message, paid AI or Drive copy until the owner makes it live. Found while testing: a second server
signed in to the same account hears the first one's fills and would have placed a second stop; it no longer does.

**On the server:** `stock-deploy --import FILE [--check]` and `stock-deploy --new-server`. The guide: `docs/moving-to-another-server.md`.

| Measured on made-up data (1.24 million records, 860 MB) | |
|---|---|
| Backup | 36 s, 363 MB |
| Import, every record compared | 51 s |
| Change-over | 10 ms |

Two servers with a database each were run side by side: after the import the second answered ten pages exactly as the first, with the first one's sign-in.

**No change** to any model, call or limit. The order path changes only where the standby mark stands.

## 2 January 2027 · The daily backup closes its gaps (first step of Backup Database, which the owner asked for)

**Repaired: each restart lost the headlines.** They were saved in the database, but their list was missing from the ones read at the start (and from the
backup), so the news hub began empty after every deploy and filled up again. Found on a real MongoDB; a test now names any list that is missing.

**The daily backup** carries a checksum of all its lines, and the uploaded files and chats are counted against its last line too: a changed file, or one
that lost an upload, is refused. Older backups are read as before. The index of a shelf that is not in the backup is left out of a restore: it would
have said "already downloaded" of an empty shelf.

**No change** to any model, call, order or limit.

## 2 January 2027 · Loans as a list, by category (the owner asked for it)

**The Loans tab shows cards or a list,** remembered on the device. Loans stand under Bank, NBFC, Credit card, Friends & relatives or To check, sorted by
fixed rules on the server (no AI); category and type can be changed on the spot and the owner's choice stays. Fully paid loans wait below in Closed
loans, folded, with their count. The last EMI's heading and month are red. How: docs/architecture/86.

**Repaired on the way:** the loan buttons on Schedules stood one under another instead of in a row; four statements in the guide that were no longer true.

**No change** to any loan's figures, or to any model, call, order or limit.

## 2 January 2027 · The calendar fills itself (the owner asked for it)

**Every date now says what can move it:** results and board meetings, ex-dates, IPOs, data and policy in India, the US, Europe and Japan, US holidays,
expiries, and, on the day itself, the headlines that mattered, large deals, the F&O ban, FII/DII, NIFTY 50, VIX and GIFT Nifty. Read by the server at
8:30 AM and 8:30 PM every day; a missed reading is made up, a failed source is asked again and never empties a day. How: docs/architecture/85.

**A new first tab** on Calendar & indices: the month, filters by kind, and the pressed day beside it; on a phone a small month with the day below. The
printed months carry the data, results and ex-dates too.

**No change** to any model, call, order or limit.

## 2 January 2027 · Day's trades (the owner asked for it)

**A new tab on Positions & orders, after Risk:** the stocks traded on one day, each open, partly closed or closed, long or short, with quantity and
average of both sides, circuit levels and the square-off time. It opens on today; earlier days are picked by date. Each account's day is kept every five
minutes and after the close, without the page open. Days before today come from the Journal; their circuit levels and square-off time were never kept and
say "Not recorded". How: docs/architecture/84.

**No change** to any model, call, order or limit.

**Repaired on the way:** on a phone the open tab at the end of a row was cut off once the counts arrived; the row now follows.

## 2 January 2027 · The evening review (the owner asked for it)

**The desk now says by itself what needs work.** Once an evening, after the learning, it reads every record, duty, health check and error, gives each
one word (not working, falling, losing, paying, too early, steady), keeps how each figure went beside the version of the code, and lists what changed.
Improvement runs start from that list. How: docs/architecture/83.

**Its first list,** on the live report: Stocks of the Day is falling; the opening forecast misses by 11.5% more than "no change"; the set-ups and the
confluence engine lose after charges; 24 records are too young to judge.

**No change** to any model, call, order or limit. **Before and after:** no gain in accuracy is claimed.

**Repaired:** one spoiled file at NSE (the delivery file of 8 August 2022) also cost the day its good futures file, and was asked for again every
minute for ever. The readable file is now kept and the spoiled one is asked for twice, like one that is not there.

## 2 January 2027 · Third improvement run, and signals on new information

**New information (the owner asked for it).** NSE's two public evening files are read for every stored session: how much of each stock was
delivered, and the day's futures and options. Fourteen figures of the evening before are set against the next day, each by itself and inside the
learned ranking, after charges and slippage and against luck. Only what paid goes on paper; no list, call or order reads any of it until it is proven
there. How: docs/architecture/82.

**What it found (1,175 sessions, 28 March 2022 to 1 January 2027; return of a trade in %, costs 0.12):** none of the 28 readings (fourteen figures,
at 9:20 and 10:15) made money after costs; all 28 lost. The best was delivery at 9:20: +0.087 before costs, −0.036 after (t −1.4, 588 sessions).
A stock with more delivery than usual does lean up the next day (rank agreement 0.021, t 5.0), but by less than a trade costs.
In the learned ranking the figures help a little and prove nothing yet: 10:15 from −0.002 to +0.009 after costs (gain t 0.3), 11:15 from −0.067 to
−0.026 (gain t 1.5). Three forms of it went on trial on paper from 1 January; none is used in a list, call or order.

**Faults found in the learning itself, and fixed.**

- **The Desk's 5- and 15-minute forecasts could never be judged.** Their calls are deleted after 10 days (the evidence desk's after 20), while "better than
  a coin" and "worse than a coin" ask for 20 sessions and the alarm for a fall asks for 40. So neither word could ever be said of them. Each
  forecast's sums of a day are now kept for 500 sessions. The record starts with the sessions whose calls are still there.
- **One side of Stocks of the Day could hardly be judged.** The table of how far to rely on the desk looked at the last 20 sessions and asked for 20
  sessions with a call, so one day without a long left the longs without a verdict (they had 18). It now looks at the calls of four months.
- **The trailing stop's model could change on 40 trades of a few days.** It now also takes 20 days and a lead beyond chance (t ≥ 2, by whole days).
  This only makes a change harder. What is sent to the broker is as before.
- **Nothing old enough to go back to.** The last five versions of a model are five evenings, and a fall is known only after weeks. One version a month
  is now kept as well, the last three.
- **News left no record.** Headlines are kept four days, so what an order win or a downgrade does to a stock here could never be known. Each story
  about a stock now leaves one short row, and the evening's bars say what came after it: 15 minutes, an hour, the rest of the day, without NIFTY
  50's part. It measures and makes no call; nothing is said of a kind of news before 30 stories over 10 sessions.
- "Strong level" on Stocks of the Day is now "several levels": 374,926 tests say a level holds no better than any other price.

**Standing duties.** Logs: no error since the last run, five slow first openings (known, E1). Packages: no known weakness. Learning: every evening
duty ran for 1 January; one call card waits for its horizon.

**Reverted or parked:** nothing. **For a SEBI review:** no change to orders, limits or the kill switch; the rule for changing the trail model became stricter.

**Before and after.** No gain in accuracy is claimed.

## 2 January 2027 · Second improvement run

**What the new measure showed on its first evening.** Stocks of the Day has fallen: −0.255R a call after charges over the last 20 sessions, against
−0.098R over all 254 (t −2.34). The set-ups together lose 0.119R a trade, no better than a coin. Levels hold as often as any other price does (49.3% against
49.4%, 374,926 tests). The 95% ranges held 95.5 to 97.3% of the time.

**Logic changed.**

- **"No trade" by itself.** When the evening's replay shows that Stocks of the Day has fallen by more than chance and loses after charges, the list
  says "No trade" with the figures, every row is to watch only, and TradeAI and the AI's brief say the same. The calls go on being recorded, so it
  ends by itself. Nothing is hidden and nothing in the order path changed.
- **The scanner says "no trade"** beside a set-up whose own record has lost, where it said "loses".
- **The record also measures** the result before charges, and the calls by how many times the charges fit into the stop. That tells whether the
  loss is the charges or the signal. The bench makes the figures on its next run.

**Faults fixed.**

- The Health and accuracy page gave "direction right 60%" from 5 calls. Under 30 judged calls it now says "Too few".
- A price packet the exchange made before the one held was taken as new. It is left out, for three seconds at most, so a wrong stamp can never
  stop a price.
- The scanner's sums by set-up were lost after 30 sessions. They are now kept for good, a file a year.

- The check that failed on and off on GitHub is understood: the browser test took the line "Reading your question" for the answer, because it left out
  a class name that does not exist. It now waits for the real answer, so it asks more than before. TradeAI itself was right.

**Proved.** A new test replaces every bar after a moment by another market and asks all engines of the bench again: not one earlier call changes. No
engine looks ahead. An engine added later is covered by itself.

**Looked at and left.** "Bar still forming" until 4:00 PM is said of the day's candle only, whose close settles after 3:30. The five-minute bar goes by the clock.
The duty "a ten for each stock group" last failed on 8 December, but the list has carried its groups since, so there is nothing to run. Slow answers: see E1.

**What the new figures said (measured on the server the same afternoon).** Before the charges, slippage taken off, the set-ups make −0.031R a trade and
Stocks of the Day −0.013R a call: there is no signal to speak of, and the charges make the rest of the loss. A stop further from the entry does not help
(−0.112R, −0.121R and −0.104R for a stop of 5 to 10, 10 to 20 and over 20 times the charges), so that idea is dropped. No time of day, state of the market,
sector or liquidity brings a result clearly above zero.

**Parked or undone:** the idea of asking for a wider stop, before it was built into anything. **For a SEBI review:** nothing in the order path, the limits or the kill switch changed.

**Before and after.** No gain in accuracy is claimed: this run stops a falling list from being followed and measures more.

| | Before | After |
|---|---|---|
| Server tests | 2,863 | 2,869 |
| Client tests | 1,250 | 1,251 |

## 2 January 2027 · First improvement run

**Bootstrapped.** `INVENTORY.md` (283 rows: every figure on the screens, its formula, inputs, refresh and file), `BACKLOG.md`,
`metrics-history.json` (the baseline), `CHAMPIONS.md`. The replay the orders ask for existed (`server/bench.js`, 270 sessions of the NIFTY 100,
next bar's open, charges and slippage); it now also measures each trade's best and worst moment and splits by time of day, market, sector
and how much a stock trades.

**Bug sweep.** The live error log held only slow-answer lines; every evening's learning had run to 1 January. Reading the whole desk for the
inventory found 33 suspected faults. 26 were confirmed and fixed, each with a test, 7 are on the backlog with the reason.

*What misled most:*

- The picture of a stock offered targets beyond the day's price band, which can not be reached.
- The grade of a trade almost never got the 15-minute forecast: it looked for exactly 15 minutes left.
- "Last 30 minutes" counted bars, not time: a stock that trades rarely could show an hour-old rise as new and take full points for it.
- Volume against the usual read 0.14× in the first minute for a stock trading as usual.
- Stocks of the Day gave its model another measure of the market than it was taught with, and kept a call with the time and price of the scan's
  start, minutes before it existed.
- Trade Setup after the close showed the session before the last one as "the last finished session".
- A scanner call on a side without a record of its own borrowed the other side's proof.
- "Proven" was said at a softer bar, or before charges, in five places. All now ask for 20 sessions, t ≥ 3 and a result above charges.
- The chat's kill switch did not say that it closes open intraday positions, and could report a failure while it was still closing.
- A daily loss limit set in the chat while the Risk guard is OFF was not enforced, and nothing said so.
- "Exit all" answered "done" for a position that a far target kept open. It now says STILL OPEN. What is sent is unchanged.

*Also:* quarter-hour VWAP and its "running" mark, the minute still forming in the one-minute volume, part-day volume set against whole days in the
daily score, prices off the exchange's step on the call card and the position sizer, the scanner's "% to target" without timed-out calls,
the sniper's stand-down reset each night, sniper odds from before a stock joined the index, a saved headline's
AI explanation paid for at each press, a call waiting for ever for a close that never comes.

**Built into DrishtiAI.** The page Record → Health and accuracy; a message when the evening's measure has dropped by more than chance, and when the server
fails more than one request in twenty; the last five versions of every model; which version of the code ran from when, so
every call can be traced to its rules; the same checks on GitHub every night.

**Security.** The MongoDB driver is now 7.10.1: the old one had two published faults (a connection led to another host, a sign-in token sent to the
wrong one). The server's packages have no known vulnerability left, and GitHub looks every night.

**One check failed on GitHub after the first release:** the browser test read TradeAI's answer as "a closed market is not said" on one of five screens. It did
not happen again in eight tries here. Most likely the test counted the chat before it had come back after a reload; it now waits for that, and prints
what was answered if it fails again.

**Before and after.** The baseline is in `metrics-history.json`. These are corrections of inputs and labels: **no gain in accuracy is claimed**. Whether
the live calls get better shows only in the sessions to come.

| | Before | After |
|---|---|---|
| All JavaScript (KB, gzip; limit 1569) | 1566 | 1558 |
| Server tests | 2,833 | 2,863 |
| Screen tests | 1,247 | 1,250 |

**Nothing on this desk is proven yet.** After charges the set-ups lose 0.12R a trade, Stocks of the Day 0.10R, the Desk's live call 0.11%. The
opening forecast misses by more than "no change" does. These head the backlog.

**SEBI.** Nothing in this run places an order or changes one. The desk is the owner's own tool: giving its calls to others would need a look at the
rules for research analysts, and any order sent without the owner's press at the rules for algorithmic trading by retail investors.

## 2 January 2027 · The one-time build: summary

**Built.** TradeAI as one chat over one registry of actions, its sidebar, the live news hub, and the screens' parity test. **Removed.** The Mandir
(its data is archived, not destroyed).

**Measured.** See each task below. In one place: messages the rules were tuned on 100% right; the holdout 85.8% right, 14 of its 586 messages with a wrong
detail on the card (the goal was none, **not met**). Of 562 holdout questions and orders 94%
get their answer, card or question back from the rules, without AI; the live share is not known yet, it is being counted from now on. A
headline is on the screen 54 ms after its feed was read (95% within 76 ms, live server); how soon a feed carries a story is the publisher's pace.

**Assumptions** are in `DECISIONS.md`, 1 to 20.

**For the owner.** X accounts need the owner's own API token (paid by X). Reuters and eleven Indian sites are read through Google News: headline and link
only, as their terms allow. An open question costs AI money; figures, orders and news do not.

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
