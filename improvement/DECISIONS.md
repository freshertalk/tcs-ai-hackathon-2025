# Assumptions and decisions (newest first)

## 2 January 2027, the whole backup

1. **The standby mark is the flag.** Standby only holds automatic orders back, and only on a server that was imported into or retired. No such server exists, so there
   is nothing to run in shadow; on the live one the code does not act.
2. **A stop that belongs to an entry is held back in standby too,** and that is said. Two servers hearing one fill would place two stops, and the second can open a position.
3. **Exits pressed by a person are never held back,** on any server.
4. **Both keys are in the file.** Without them nothing saved could be read elsewhere. So the file is always locked, and there is no unlocked kind.
5. **Google's small permission first.** The wide one is offered only after the small one has failed on the owner's folder.
6. **Going back leaves the server in standby.** It may be the new one or the old one; only the owner knows which is live, so the owner says it.
7. **The change-over is done by a start, not by the running app,** which holds its own copies of the records and would write them back.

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
13. **The hub's sources are shown, not counted.** The news mood and the forecasts keep the sources they were measured with. The 27 new ones would
    change their input, so they stay out until stored sessions prove that they help.
14. **Server-sent events carry the news.** The app has no WebSocket of its own to the pages; its live stream does the same job and is reused.
15. **Reuters through Google News.** Reuters offers no public feed. Google News' search restricted to reuters.com gives its headline and link only.
16. **No feed, no scraping of headlines.** For Zee Business and ET Now the site's front page is opened (robots.txt permitting) only to find the
    feed it names. A robots.txt that cannot be read counts as a no.
17. **Feeds are verified on the server.** The build machine may not reach the news sites, so each address is verified by the live server's
    anonymous health report after the release, and failing ones are replaced then.
18. **NSE's announcements are read every minute** instead of every five; the other filing lists stay at five minutes.
19. **The held-stock alert is inside the app** and ignores low-impact paperwork. Telegram and WhatsApp keep their own stricter rule (high impact,
    one a stock every 15 minutes), so a phone does not ring more often than before.
20. **A feed that gives only a date** (SEBI) is shown at the time it was first read, since midnight would bury it.
21. **Google News for feeds that refused us.** Eleven Indian sources whose own feeds answered with an error from the server are read through Google
    News' search for their site: headline, source, time and link only.
22. **The accuracy record is added without a new version of the bench.** A new version would have thrown away the year's measure for a night. The
    duty asks for the record separately (`lacks()`), so it is made with the next run.
23. **"Exit all" still sends what it sent.** Only the answer became honest. Withdrawing a far target first changes live orders, so it waits for a flag
    and five sessions in shadow.
24. **The word "proven" asks the same everywhere:** 20 sessions or more, t ≥ 3, above zero after charges. Five places used a softer bar. All
    moved up, none down.
25. **Models are copied, not rolled back.** The last five versions are kept from now on. Going back by itself waits until there is a record of what a
    normal evening's change looks like.
26. **A call that can never be scored is set aside** a fortnight after its horizon and counts neither way.
27. **The database driver went from 6.22.0 to 7.10.1 on its own,** after the live server's versions were read (MongoDB 8.0, Node 22.14) and the store was run
    against a real MongoDB 8.0: write, read back, remove, the chats, a wrong password, and a write made while the database was down. Version
    8.0.0 of the driver is newer and can wait.
28. **"No trade" asks for two things:** a fall larger than chance (20 sessions against the ones before, t ≤ −2) and a loss after charges now. A list that
    came down but still pays is not stopped. It is a word on the page and in the answers; the owner's own press still works.
29. **A late price packet is refused for three seconds only,** and never when the held stamp is more than a minute from this server's clock. Live
    prices guard open positions: an old price for a moment does less harm than none.
30. **The record's version went to 2, not the bench's,** so the year's figures stay on the page until the new ones are made.
31. **New information: dated public files only.** What the exchange publishes without a login is read, slowly and outside the owner's hours. NSE's filing
    history answers only a browser with a session, so it is left alone.
32. **New information is of the evening before,** never of the day that is traded, and what paid goes on paper first.
33. **Sums outlive the calls.** The calls themselves are not kept longer (they sit in memory); a day's sums are some 150 bytes a forecast.
34. **The stricter rule for the trail model needs no flag and no shadow:** it can only keep the model in use where the old rule would have changed it.
35. **News is measured from when the desk knew it,** not from the time printed on it, and a story first read half an hour late is left out.
36. **The review points, it does not act.** It changes no model by itself: a figure can look bad or good for twenty sessions by luck, and the learners
    that may change themselves already have their own rules for it.
