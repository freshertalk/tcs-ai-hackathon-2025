# 85 · The calendar that fills itself (2 January 2027)

Calendar & indices → **Calendar** (`/vdesk/stock-report?view=calendar`, the first tab). Every date says what can move it; pressing a date opens all
of it. The server fills it at **8:30 AM and 8:30 PM IST, every day**, page or no page. It shows; no order, no AI, no model takes part.

## What is where

| File | What it does |
|---|---|
| `server/daycal/schedule.js` | The year's releases known in advance: published dates, then the offices' usual rules (marked ◦) |
| `server/daycal/sources.js` | Pure: each source's answer → entries. An answer in another form is an error, never "nothing that day" |
| `server/daycal/service.js` | When to read, what to keep, what a page is given |
| `GET /api/admin/calendar/year` | The year, each day with `more` (its lines, weight, NIFTY 50) and `filled` (when, next, every source's state) |
| `GET /api/admin/calendar/year?day=YYYY-MM-DD` | All of one day: groups and figures |
| `POST /api/admin/calendar/fill` | "Read all now" |
| `src/admin/stock/calendar-print/MonthBoard.jsx` | The page; the Print tab's pages carry the same data, results and ex-dates |

## Where it comes from

| What | Source | How far ahead |
|---|---|---|
| Results and board meetings | NSE's event calendar; NSE's filings already read for the news | as soon as the company files, about 1–4 weeks |
| Ex-dates | NSE's corporate actions, 60 days on | the same |
| IPOs | NSE's upcoming issues | the same |
| India, US, euro area, Japan data and decisions | the published 2027 schedules; afterwards the usual rule ◦ | the year |
| Expected and last figures | Forex Factory's public weekly file; FMP if the owner's plan has it | the week |
| US holidays; results of large US companies and Indian ADRs | Nasdaq's own list; FMP if the plan has it | the year; three weeks |
| Headlines that mattered, large deals, F&O ban, FII/DII | the news hub, NSE | the day itself |
| NIFTY 50, BANK NIFTY, India VIX, GIFT Nifty, crude, gold, USD/INR | Zerodha | the day itself |

## Rules it keeps

- **Nothing is emptied by a failure.** A source that refuses, times out or changes its form leaves what it gave before. So does an answer with less
  than half of what it gave last time.
- **A meeting that moves leaves its old date**, because each source replaces only its own rows from today on. Days that are over are only added to.
- **A failed source is asked again** after ten minutes, twice; then at the next hour. A missed hour (restart, server down) is made up at once.
- **One thing once:** the same result from two sources is one row; the published date and the live figures of one release are one row.
- **A time abroad is India's**, with summer time. What comes after midnight stands on the evening before and says "that night".
- **No login or bot protection is worked round.** A refusal is shown as one under "Filled …".
- Your own stocks (watchlists, positions) are marked when the page is asked for; they are never stored with the calendar.

Kept in `market/daycal/<YYYY-MM>.json` and `state.json`. The live report has `calendar`: times, counts and errors of the sources.

## What it cannot know

Surprises: an unscheduled announcement, a war, a raid, a rule changed overnight. They appear under News after they happen. India's CPI, IIP and WPI
after March 2027 are by rule until the ministry publishes its next calendar.

Dates were taken from: bls.gov/schedule/2027, bea.gov/news/schedule, ecb.europa.eu (Governing Council calendar), boj.or.jp (meeting dates),
mospi.gov.in (advance release calendar 2026-27), eaindustry.nic.in (WPI release rule). Update `schedule.js` when the 2028 ones are out.

Tests: `server/test/daycal.test.js`, `MonthBoard.test.js`.
