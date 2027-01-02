# 81. The news hub (2 January 2027)

`/vdesk/social` is one live feed of market news: exchanges, regulators, papers, channels and posts. Nothing in it needs AI.

## Path of a headline

1. `server/social-watch.js` ticks every 10 s. `SocialService.poll` reads the sources that are due in eight lanes, each source on its own: its
   interval, a 15 s timeout, ETag / Last-Modified, `Retry-After`, a pause of 1, 2, 4… minutes after a failure, one try an hour after five.
2. `social/feeds.js` reads RSS, Atom, YouTube, Reddit, X and `site` (the feed a site's page names, after `social/robots.js` says yes).
3. `_take` keeps the headline, source, time, a snippet of at most 280 letters and the link: one record each in `news_items`
   (indexes: time; stock and time; source and time). Four days; 3,000 from the hub, 1,500 filings, 800 from the counted sources.
4. `social/tags.js` adds categories, language and, for Hindi, the stocks by their Devanagari names. `Stories` finds the story it repeats:
   the same canonical link, or titles that share 55% of their words when the same stock is named (75% otherwise) and no figure that differs.
5. The event `items` goes out at once. `app.js` pushes the headlines themselves to open pages, raises the in-app alert for a held stock, and hands the
   counted ones to the Telegram / WhatsApp rules.

NSE's filings (`server/filings.js`, announcements every minute) enter by `SocialService.filed`.

## Two kinds of source

`hub: true` sources are shown, searched and alerted on. Only the older sources feed the mood, `forSymbol`, the briefs and so the forecasts.

## Each person's marks

`social/marks.json`: saved (the whole headline, so it outlives the feed), muted, read. `PUT /api/admin/social/marks`.

## AI

`POST /api/admin/social/items/:id/ai`, on a press, once a headline, kept as `more`. It may join stories the rules kept apart. Off: 409 in plain words.

## Chat

`news.latest`, `stock.news`, `news.positions`, `news.watchlist`, `news.announcements`, `news.results` in `server/brain/reads.js`.

## Checks

`server/test/newshub.test.js` and `scripts/e2e-news.js`, both on the made-up morning of `server/perf/newsday.js` (one source down, one hanging, one
sending a web page). The browser check measures a headline from the source's answer to the row on the screen: 34 to 62 ms on the build machine.
