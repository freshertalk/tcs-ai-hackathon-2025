# 80. One set of messages: phone at once, e-mail each hour, by name (2 January 2027)

**Asked by the owner.** Messages came without a name: they should speak to the signed-in owner, on Telegram, WhatsApp and e-mail alike.
Alerts, news and everything else go to the phone at once. E-mail brings it all together: every hour from 8 AM to 4 PM, after the market, and
whenever the server finds it worth it. An e-mail that cannot be sent is not lost: the next one holds everything.

## 1. The name

`notify.js name()`: what was typed on the card, else the first name on the owner's sign-in record. It is never written in this repository.
`messages.js address()` puts it into the first line at the moment of sending ("Asha, your position is closed · SBIN"), so the event still
stands on the lock screen. Without a known name a message stays as it was. The tone rules of document 70 hold: no praise, no feelings, no push.
Sign-in e-mails speak by name too. This replaces document 70's "no name", and only that.

## 2. What goes to the phone by itself (`server/pulse.js`)

| What | When |
| --- | --- |
| Brief before the open | 8:45 AM on a trading day |
| NIFTY 0.6% from where it was last told | at once, at most one in ten minutes |
| Open positions | every half hour, Telegram (WhatsApp Trading has its own, at the owner's interval) |
| News on held, Watchlist and tracked stocks; policy and macro news | when read; 15 minutes between stories on one stock |
| NSE filings of those stocks | within about five minutes; routine ones (trading window, newspaper copies, …) only in the e-mail |

Orders, stops, calls, price alerts, guards and the day report are as they were. WhatsApp now tries a dropped message again after 3 and 20
seconds, as Telegram does; not after a timeout, which may have arrived.

## 3. The e-mail (`server/mail-digest.js`, `mail-facts.js`, `mail-words.js`)

- **Trading day:** 8, 9, 10 … 4 PM and 7:30 PM (FII/DII, deals, results, the next session). **Other days:** 9 AM and 7:30 PM only when
  something came in, and always the evening before a session.
- **In between:** about 40 seconds after something urgent (a guard, a rejected exit, the desk needing its owner, bad news on an open position),
  at most one in five minutes; or when eight messages have waited twenty minutes.
- **In it:** urgent first, positions and the day's P&L, every message since the last e-mail, the market, sectors, breadth, levels, options,
  FII/DII, F&O ban, news, filings, results, large deals, Stocks of the Day with their honest label, what comes next. What could not be read is
  named. No AI writes it: it costs nothing and holds no figure nobody gave.
- **Nothing is lost:** a message leaves the list only after the mail server has taken the e-mail it is in. Tries again after 1, 2, 5, 10, then
  every 15 minutes and at each full hour, also through a restart. The list holds 500 messages of four days; if it ever overflows, the e-mail says so.
- **One e-mail, not two:** while it is on, the desk's trouble notices and the Risk Guardian's e-mails are in it instead of beside it.
- No new timer, route or style file: it is asked every 15 seconds on the price alerts' watch.

**Limits.** It needs the owner's mail server under Email & sign-in. An e-mail the server took but never confirmed (a timeout) is sent again, so
one can arrive twice. WhatsApp allows free text only within 24 hours of the owner's last message, or through an approved template. Tested on
the simulator and a stand-in mail server.
