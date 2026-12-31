"use strict";
// The NSE/BSE equity trading calendar, for the server: which days the market is open.
//
// Source: the exchanges' published trading-holiday list for the equity and derivatives segments (the same table the
// Calendar workspace shows, src/admin/stock/holidays.js — keep the two in step when the next year's list comes out in
// December). Weekends are never trading days, except an announced special session (the Union Budget day when it falls
// on a weekend). A day the market is shut for everything but the Muhurat hour is treated as closed.
//
// A year nobody has listed yet (30 Dec 2026: 2027 was missing two days before it began, and 26 January would have been
// taken for a trading day) still has closures that never change: the four national days, Maharashtra Day, Christmas and
// Good Friday. Those are closed in every year; the rest of such a year's weekdays count as trading days, and `known`
// stays false, so a caller can be honest about it instead of confident.
//
// NSE's OWN LIST (23 Nov 2026): the holiday service (holidays/nse-service.js) reads NSE's official trading-holiday list
// every few hours and hands it here with setOfficial(). A year NSE has published is then read from NSE's list; the table
// below is the fallback for a year NSE's list does not carry (and the comparison that says whether the two agree). The
// special sessions stay here: NSE announces them by circular, not in the holiday list.

/** @type {Record<string, ClosedRow>} */ const CLOSED = {
  2026: {
    "2026-01-15": "Municipal Corporation elections (Maharashtra)",
    "2026-01-26": "Republic Day",
    "2026-02-15": "Mahashivratri",
    "2026-03-03": "Holi",
    "2026-03-21": "Id-Ul-Fitr (Ramadan Eid)",
    "2026-03-26": "Shri Ram Navami",
    "2026-03-31": "Shri Mahavir Jayanti",
    "2026-04-03": "Good Friday",
    "2026-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
    "2026-05-01": "Maharashtra Day",
    "2026-05-28": "Bakri Id",
    "2026-06-26": "Muharram",
    "2026-08-15": "Independence Day",
    "2026-09-14": "Ganesh Chaturthi",
    "2026-10-02": "Mahatma Gandhi Jayanti",
    "2026-10-20": "Dussehra",
    "2026-11-08": "Diwali Laxmi Pujan (Muhurat trading only)",
    "2026-11-10": "Diwali — Balipratipada",
    "2026-11-24": "Prakash Gurpurb Sri Guru Nanak Dev",
    "2026-12-25": "Christmas",
  },
  // NSE circular NSE/CMTR/78111 of 22 December 2026 (BSE notice 20261222-8 of the same day): ten weekdays, nine at weekends
  2027: {
    "2027-01-26": "Republic Day",
    "2027-03-06": "Mahashivratri",
    "2027-03-10": "Id-Ul-Fitr (Ramadan Eid)",
    "2027-03-22": "Holi",
    "2027-03-26": "Good Friday",
    "2027-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
    "2027-04-15": "Shri Ram Navami",
    "2027-04-19": "Shri Mahavir Jayanti",
    "2027-05-01": "Maharashtra Day",
    "2027-05-17": "Bakri Id",
    "2027-06-16": "Muharram",
    "2027-08-15": "Independence Day",
    "2027-09-04": "Ganesh Chaturthi",
    "2027-10-02": "Mahatma Gandhi Jayanti",
    "2027-10-09": "Dussehra",
    "2027-10-29": "Diwali Laxmi Pujan (Muhurat trading only)",
    "2027-10-30": "Diwali — Balipratipada",
    "2027-11-14": "Prakash Gurpurb Sri Guru Nanak Dev",
    "2027-12-25": "Christmas",
  },
};
/** @type {Record<string, string>} */ const SPECIAL = { "2026-02-01": "Union Budget — special trading session" };
// The hours of a session out of the ordinary, in minutes after midnight IST (30 Dec 2026). A Muhurat session has no usual hours:
// the exchange announces them by circular some weeks before, and they are entered here, with the broker's square-off:
//   "2027-10-29": { from: 18 * 60 + 15, to: 19 * 60 + 15, squareOff: 19 * 60 + 5 }   (an example, not the circular's)
// Until then the day counts as shut, and Site health says so a week ahead.
/** @type {Record<string, { from: number, to: number, squareOff?: number }>} */ const HOURS = {
  "2026-02-01": { from: 9 * 60 + 15, to: 15 * 60 + 30 },
};

const DAY = 86400000;
const utc = (/** @type {string} */ date) => Date.parse(`${date}T00:00:00Z`);
const iso = (/** @type {number} */ ms) => new Date(ms).toISOString().slice(0, 10);
const dow = (/** @type {string} */ date) => new Date(utc(date)).getUTCDay();
const isWeekend = (/** @type {string} */ date) => [0, 6].includes(dow(date));
const yearOf = (/** @type {string} */ date) => Number(String(date).slice(0, 4));

// NSE's official list, by year: { 2026: { "2026-11-24": "Prakash Gurpurb Sri Guru Nanak Dev", … } }. Empty until the service
// has read it (or loaded its last good copy from disk).
/** @type {Record<string, Record<string, string>>} */ let OFFICIAL = {};

/**
 * Take NSE's official list. `years` is { "2026": [{ date, name, kind }…] } (the holiday service's stored copy); a year
 * given here replaces the table's year. `setOfficial(null)` forgets it (tests). Returns the years now official.
 */
function setOfficial(/** @type {Record<string, YearRow[]>} */ years) {
  /** @type {Record<string, Record<string, string>>} */ const next = {};
  for (const [y, list] of Object.entries(years || {})) {
    if (!Array.isArray(list) || !list.length) continue;
    /** @type {Record<string, string>} */ const map = {};
    for (const e of list) {
      if (!e || !/^\d{4}-\d{2}-\d{2}$/.test(String(e.date)) || String(e.date).slice(0, 4) !== String(y)) continue;
      map[e.date] = e.kind === "muhurat" ? `${e.name} (Muhurat trading only)` : String(e.name || "Market holiday");
    }
    if (Object.keys(map).length) next[Number(y)] = map;
  }
  OFFICIAL = next;
  return Object.keys(OFFICIAL).map(Number);
}
/** NSE's lists now in use, as setOfficial() takes them: for a process that works beside the server (bench-job.js). */
const officialLists = () => Object.fromEntries(Object.entries(OFFICIAL).map(([y, map]) => [y, Object.entries(map).map(([date, name]) => ({ date, name }))]));
/** Is this year read from NSE's own list (true) or from the table (false)? */
const isOfficial = (/** @type {string} */ date) => Boolean(OFFICIAL[yearOf(date)]);
// Good Friday: two days before Easter Sunday (the Gregorian computus)
function goodFriday(/** @type {number} */ year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return iso(Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1) - 2 * DAY);
}
/** @type {Record<string, Record<string, string>>} */ const certain = {}; // by year, worked out once
/** The closures that need no list: the same every year. */
function certainClosures(/** @type {number} */ year) {
  if (!certain[year]) {
    certain[year] = {
      [`${year}-01-26`]: "Republic Day",
      [goodFriday(year)]: "Good Friday",
      [`${year}-05-01`]: "Maharashtra Day",
      [`${year}-08-15`]: "Independence Day",
      [`${year}-10-02`]: "Mahatma Gandhi Jayanti",
      [`${year}-12-25`]: "Christmas",
    };
  }
  return certain[year];
}
/** The closures in force for a year, and where they come from. */
const closedFor = (/** @type {number} */ year) => OFFICIAL[year] || CLOSED[year] || (year >= 1990 && year <= 2100 ? certainClosures(year) : null);
const sourceOf = (/** @type {number} */ year) => (OFFICIAL[year] ? "nse" : CLOSED[year] ? "table" : "none");
/** The table's own closures for a year (for the comparison with NSE's list). */
const localClosed = (/** @type {number} */ year) => ({ ...(CLOSED[year] || {}) });

/** True when this year's list is in the table (or NSE's official list carries it). */
const known = (/** @type {string} */ date) => Boolean(OFFICIAL[yearOf(date)] || CLOSED[yearOf(date)]);
/** The name of the holiday, or "" when the market is not closed for one. */
const holidayName = (/** @type {string} */ date) => ((closedFor(yearOf(date)) || {})[date]) || "";
/** Is the equity market open for a normal session on this date? */
function isTradingDay(/** @type {string} */ date) {
  if (SPECIAL[date]) return true;
  return !isWeekend(date) && !holidayName(date);
}
/** When stocks trade on this date: { from, to } in minutes after midnight IST, or null when they do not (or the hours are not known). */
function hoursOf(/** @type {string} */ date) {
  return HOURS[date] || (isTradingDay(date) ? { from: 9 * 60 + 15, to: 15 * 60 + 30 } : null);
}
/** Do stocks trade at this moment? */
function isOpenAt(/** @type {number} */ ms) {
  const t = ms + 5.5 * 3600000;
  const h = hoursOf(iso(t));
  const m = Math.floor((t % DAY) / 60000);
  return Boolean(h) && m >= h.from && m < h.to;
}
/** The next Muhurat day within `days` whose hours are not entered yet, or "". */
function muhuratWithoutHours(/** @type {string} */ from, /** @type {number} */ days = 7) {
  for (let i = 0; i <= days; i += 1) {
    const d = iso(utc(from) + i * DAY);
    if (/muhurat/i.test(holidayName(d)) && !HOURS[d]) return d;
  }
  return "";
}
function nextTradingDay(/** @type {string} */ date) {
  let t = utc(date) + DAY;
  for (let i = 0; i < 20 && !isTradingDay(iso(t)); i += 1) t += DAY;
  return iso(t);
}
function prevTradingDay(/** @type {string} */ date) {
  let t = utc(date) - DAY;
  for (let i = 0; i < 20 && !isTradingDay(iso(t)); i += 1) t -= DAY;
  return iso(t);
}
/** Closures (weekday holidays and the special sessions) from `from` for `days` days, oldest first. */
function closuresBetween(/** @type {string} */ from, /** @type {number} */ days) {
  /** @type {{ date: string, name: string, kind: string }[]} */ const out = [];
  for (let i = 0; i <= days; i += 1) {
    const d = iso(utc(from) + i * DAY);
    const name = holidayName(d);
    if (name) out.push({ date: d, name, kind: "closed" });
    else if (SPECIAL[d]) out.push({ date: d, name: SPECIAL[d], kind: "special" });
  }
  return out;
}
/** The last trading day of the month this date is in. */
function lastTradingDayOfMonth(/** @type {string} */ date) {
  const [y, m] = date.split("-").map(Number);
  let t = Date.UTC(y, m, 0); // day 0 of next month = last day of this one
  for (let i = 0; i < 10 && !isTradingDay(iso(t)); i += 1) t -= DAY;
  return iso(t);
}

module.exports = { HOURS, hoursOf, isOpenAt, muhuratWithoutHours, certainClosures, isTradingDay, nextTradingDay, prevTradingDay, holidayName, closuresBetween, lastTradingDayOfMonth, known, isWeekend, SPECIAL, setOfficial, officialLists, isOfficial, sourceOf, localClosed };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ date: string, weekday: string, name: string, kind: string, note: string }} YearRow */
/** @typedef {{ "2026-01-15"?: string, "2026-01-26"?: string, "2026-02-15"?: string, "2026-03-03"?: string, "2026-03-21"?: string, "2026-03-26"?: string, "2026-03-31"?: string, "2026-04-03"?: string, "2026-04-14"?: string, "2026-05-01"?: string, "2026-05-28"?: string, "2026-06-26"?: string, "2026-08-15"?: string, "2026-09-14"?: string, "2026-10-02"?: string, "2026-10-20"?: string, "2026-11-08"?: string, "2026-11-10"?: string, "2026-11-24"?: string, "2026-12-25"?: string, "2027-01-26"?: string, "2027-03-06"?: string, "2027-03-10"?: string, "2027-03-22"?: string, "2027-03-26"?: string, "2027-04-14"?: string, "2027-04-15"?: string, "2027-04-19"?: string, "2027-05-01"?: string, "2027-05-17"?: string, "2027-06-16"?: string, "2027-08-15"?: string, "2027-09-04"?: string, "2027-10-02"?: string, "2027-10-09"?: string, "2027-10-29"?: string, "2027-10-30"?: string, "2027-11-14"?: string, "2027-12-25"?: string }} ClosedRow */
