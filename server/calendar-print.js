"use strict";
// The printable trading calendar (28 Nov 2026, the owner: "print a calendar, one page a month, and the whole year on one page, with
// the trading holidays, major events and expiries"). One year, day by day, from what the server already keeps — nothing is
// fetched for it and no AI is asked:
//   · NSE's closures and special sessions (market/nse-holidays.js, fed by NSE's own list where it has one)
//   · the session before each closure and the last session of each month
//   · every weekly and monthly NSE and BSE expiry (server/expiry.js): LISTED where the exchange lists it, otherwise worked out
//     from the exchange's rule (SCHEDULED)
//   · the owner's own events (Calendar → events on the Autopilot): results, RBI policy, the US Fed, the Budget, data releases
// Pure apart from the three sources handed in, so it can be tested with made-up ones.

const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const utc = (s) => Date.parse(`${s}T00:00:00Z`);
const CUSTOM = { results: "Results", rbi: "RBI policy", fed: "US Fed", budget: "Budget", policy: "Data release", other: "Event" };

/**
 * @param year      e.g. 2026
 * @param cal       { isTradingDay, holidayName, prevTradingDay, lastTradingDayOfMonth, known, SPECIAL }
 * @param expiries  [{ date, kind: "weekly"|"monthly", exchange, what, status }]
 * @param custom    the owner's events [{ date, kind, title, symbols, time }]
 * @param today     YYYY-MM-DD (IST)
 */
function calendarYear({ year, cal, expiries = [], custom = [], today, nseList = null }) {
  const from = `${year}-01-01`;
  const until = `${year}-12-31`;
  const days = {};
  const day = (d) => days[d] || (days[d] = { trading: false, holiday: "", special: "", events: [] });
  for (let ms = utc(from); ms <= utc(until); ms += DAY) {
    const d = iso(ms);
    const x = day(d);
    x.trading = Boolean(cal.isTradingDay(d));
    const wd = new Date(ms).getUTCDay();
    const name = cal.holidayName(d);
    if (name && wd !== 0 && wd !== 6) x.holiday = name;
    if (cal.SPECIAL && cal.SPECIAL[d]) x.special = cal.SPECIAL[d];
  }
  // the session before each weekday closure
  for (const [d, x] of Object.entries(days)) {
    if (!x.holiday) continue;
    const before = cal.prevTradingDay(d);
    if (before && days[before] && !days[before].events.some((e) => e.kind === "pre-holiday")) days[before].events.push({ kind: "pre-holiday", label: `Before ${x.holiday}` });
  }
  // the last session of each month
  for (let m = 1; m <= 12; m += 1) {
    const last = cal.lastTradingDayOfMonth(`${year}-${String(m).padStart(2, "0")}-15`);
    if (days[last]) days[last].events.push({ kind: "month-end", label: "Month-end session" });
  }
  // expiries, one line per exchange and kind
  for (const e of expiries) {
    if (!e || !days[e.date]) continue;
    const kind = e.kind === "monthly" ? "monthly" : "weekly";
    const label = `${e.exchange} ${kind}`;
    if (days[e.date].events.some((x) => x.label === label)) continue;
    days[e.date].events.push({ kind: `expiry-${kind}`, label, exchange: e.exchange, scheduled: e.status && e.status !== "listed", what: e.what || "" });
  }
  // the owner's events
  for (const c of custom) {
    if (!c || !days[c.date]) continue;
    const syms = Array.isArray(c.symbols) && c.symbols.length ? ` · ${c.symbols.slice(0, 3).join(", ")}` : "";
    days[c.date].events.push({ kind: CUSTOM[c.kind] ? c.kind : "other", label: `${String(c.title || CUSTOM[c.kind] || "Event").slice(0, 40)}${syms}`, time: c.time || "" });
  }
  const months = [];
  for (let m = 1; m <= 12; m += 1) {
    const p = `${year}-${String(m).padStart(2, "0")}`;
    const ds = Object.entries(days).filter(([d]) => d.startsWith(p));
    const evs = ds.flatMap(([, x]) => x.events);
    months.push({
      month: m,
      tradingDays: ds.filter(([, x]) => x.trading).length,
      holidays: ds.filter(([, x]) => x.holiday).length,
      weekly: evs.filter((e) => e.kind === "expiry-weekly").length,
      monthly: evs.filter((e) => e.kind === "expiry-monthly").length,
      events: evs.filter((e) => CUSTOM[e.kind]).length,
    });
  }
  const scheduled = expiries.some((e) => e && e.date >= from && e.date <= until && e.status && e.status !== "listed");
  return {
    year,
    today,
    days,
    months,
    totals: {
      tradingDays: months.reduce((a, m) => a + m.tradingDays, 0),
      holidays: months.reduce((a, m) => a + m.holidays, 0),
      weekly: months.reduce((a, m) => a + m.weekly, 0),
      monthly: months.reduce((a, m) => a + m.monthly, 0),
      events: months.reduce((a, m) => a + m.events, 0),
    },
    holidaysKnown: Boolean(cal.known ? cal.known(`${year}-06-15`) : true),
    // where this year's holidays come from (28 Nov 2026): "nse" — NSE's own published list; "table" — the list checked by hand;
    // "none" — not published yet (weekends only). With NSE's list, when the server first received it.
    holidaySource: cal.sourceOf ? cal.sourceOf(year) : "table",
    nseListSince: nseList && nseList.changedAt ? nseList.changedAt : null,
    notes: [
      cal.known && !cal.known(`${year}-06-15`) ? `NSE's holiday list for ${year} is not known here: only weekends are marked as closed.` : "",
      scheduled ? "Expiries the exchanges have not listed yet are worked out from their rule (marked ◦) and may move." : "",
    ].filter(Boolean),
  };
}

module.exports = { calendarYear };

/**
 * Which years the calendar can be made for (28 Nov 2026, the owner: "built by itself for every next year once NSE's holiday list is
 * available"). From 2014 to the latest of next year and every year NSE's own list carries — so the day NSE publishes a new year,
 * that year appears here and its pages can be printed, with no change to the code. `newest` is the latest year NSE has published.
 * @param nseYears  the NSE service's years: { "2027": { entries, fetchedAt, changedAt } }
 */
function calendarYears({ thisYear, nseYears = {}, sourceOf = () => "table" }) {
  const official = Object.entries(nseYears || {})
    .filter(([, v]) => v && Array.isArray(v.entries) && v.entries.length)
    .map(([y, v]) => ({ year: Number(y), since: v.changedAt || v.fetchedAt || null }))
    .filter((x) => Number.isInteger(x.year) && x.year >= 2014 && x.year <= thisYear + 5);
  const max = Math.max(thisYear + 1, ...official.map((x) => x.year));
  const years = [];
  for (let y = max; y >= 2014; y -= 1) {
    const o = official.find((x) => x.year === y);
    years.push({ year: y, source: sourceOf(y), nseListSince: o ? o.since : null });
  }
  const newest = official.length ? official.reduce((a, b) => (b.year > a.year ? b : a)) : null;
  return { thisYear, max, years, newest: newest ? { year: newest.year, since: newest.since } : null };
}

module.exports.calendarYears = calendarYears;
