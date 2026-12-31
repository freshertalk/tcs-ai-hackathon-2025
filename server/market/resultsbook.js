"use strict";
// What a results day is like here (31 December 2026) — docs/architecture/61-what-the-tape-adds.md
//
// The exchange's filings are kept ten days (server/filings.js), so the desk could say "results today" and never learn what such a
// day does. This keeps every results day it has seen (the stock, the day, the minute the results were filed) for five years, and
// sets the session that first traded on them against the same stock's twenty sessions before it:
//
//   how wide the day was · how far it opened from the last close · how often the day went on the way it opened
//
// It sizes the day; it makes no call. Nothing is said before thirty such sessions, and the open's own price is not one an order
// can count on (docs 60), so "went on the way it opened" is a description, never a trade.
// Pure: no clock, no network, no files. The ledger is plain JSON: { v: 1, days: { SYM: { "YYYY-MM-DD": minute of the day } } }.

const VERSION = 1;
const IST = 5.5 * 3600000;
const KEEP_DAYS = 1900; // five years of results
const USUAL = 20; // the sessions a stock's usual day is taken from
const MIN_EVENTS = 30; // results sessions before anything is said
const LAST_MIN = 915; // 3:15 PM: results filed later are first traded on the next session
const MIN_GAP = 0.1; // % an open must be from the last close to count as having opened one way

const { num, round2: r2 } = require("../figures");
const median = (/** @type {number[]} */ list) => {
  const a = [...list].sort((x, y) => x - y);
  return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
};
const empty = () => ({ v: VERSION, days: {} });

/**
 * Add the exchange's "Financial results" filings to the ledger (in place).
 * @param items server/filings.js items: { kind, sym, at (ms) }   @param now ms, to drop what is older than five years
 * @returns how many results days are new
 */
function note(/** @type {EmptyOut} */ ledger, /** @type {Item[]} */ items, /** @type {number | null} */ now = null) {
  if (!ledger.days || ledger.v !== VERSION) Object.assign(ledger, empty());
  let added = 0;
  for (const i of items || []) {
    if (!i || i.kind !== "result" || !i.sym || !num(i.at)) continue;
    const t = new Date(i.at + IST);
    const day = t.toISOString().slice(0, 10);
    const min = t.getUTCHours() * 60 + t.getUTCMinutes();
    const mine = ledger.days[i.sym] || (ledger.days[i.sym] = {});
    if (!(day in mine)) added += 1;
    mine[day] = num(mine[day]) ? Math.min(mine[day], min) : min; // the first filing of the day is when the market learned it
  }
  if (num(now)) {
    const cut = new Date(now + IST - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
    for (const [sym, days] of Object.entries(ledger.days)) {
      for (const d of Object.keys(days)) if (d < cut) delete days[d];
      if (!Object.keys(days).length) delete ledger.days[sym];
    }
  }
  return added;
}

/** The index of the session that first traded on results filed on `day` at `min`: that day's when filed by 3:15 PM, else the next one's; −1 when it is not in `bars`. */
function sessionAt(/** @type {Bar[]} */ bars, /** @type {string} */ day, /** @type {number} */ min) {
  for (let i = 0; i < bars.length; i += 1) {
    if (bars[i].date < day) continue;
    if (bars[i].date === day && num(min) && min > LAST_MIN) continue;
    return i;
  }
  return -1;
}

/**
 * @param daysOf (symbol) => [{ date, o, h, l, c }] oldest first, or null when the desk keeps no daily bars of it
 * Returns { events, stocks, sessions, rangeX, gapX, withGap: { n, pct }, word: "too early" | "measured", text }
 * @returns {Measured}
 */
function measure(/** @type {EmptyOut} */ ledger, /** @type {() => unknown} */ daysOf) {
  /** @type {({ rangeX: number, gapX: number | null, with: boolean | null })[]} */ const rows = [];
  /** @type {Set<string>} */ const stocks = new Set();
  /** @type {Set<string>} */ const dates = new Set();
  for (const [sym, days] of Object.entries((ledger && ledger.days) || {})) {
    const bars = daysOf(sym);
    if (!Array.isArray(bars) || bars.length <= USUAL) continue;
    /** @type {Set<number>} */ const seen = new Set(); // results on a Saturday and a correction on the Monday are one session
    for (const [day, min] of Object.entries(days)) {
      const i = sessionAt(bars, day, min);
      if (i < USUAL + 1 || seen.has(i)) continue;
      const b = bars[i];
      const prev = bars[i - 1].c;
      if (!(prev > 0) || !(b.o > 0) || !(b.h >= b.l)) continue;
      let range = 0;
      let gap = 0;
      for (let j = i - USUAL; j < i; j += 1) {
        range += (bars[j].h - bars[j].l) / bars[j - 1].c;
        gap += Math.abs(bars[j].o - bars[j - 1].c) / bars[j - 1].c;
      }
      if (!(range > 0)) continue;
      seen.add(i);
      stocks.add(sym);
      dates.add(b.date);
      // 1 Jan 2027: results that came out after that morning's open cannot have moved it: the opening then says nothing of them
      const before = b.date > day || (num(min) && min < 555);
      const opened = ((b.o - prev) / prev) * 100;
      const went = ((b.c - b.o) / b.o) * 100;
      rows.push({ rangeX: (b.h - b.l) / prev / (range / USUAL), gapX: before && gap > 0 ? Math.abs(b.o - prev) / prev / (gap / USUAL) : null, with: before && Math.abs(opened) >= MIN_GAP && went !== 0 ? Math.sign(opened) === Math.sign(went) : null });
    }
  }
  const n = rows.length;
  const base = { events: n, needed: MIN_EVENTS, stocks: stocks.size, sessions: dates.size };
  if (n < MIN_EVENTS) return { ...base, rangeX: null, gapX: null, withGap: null, word: "too early", text: `results days are being measured (${n} of ${MIN_EVENTS} sessions): nothing is said from them yet` };
  const way = rows.filter((x) => x.with !== null);
  const withGap = way.length ? { n: way.length, pct: Math.round((way.filter((x) => x.with).length / way.length) * 100) } : null;
  const gaps = rows.map((x) => x.gapX).filter(num); // a stock that always opened at its last close has no usual gap to set this one against
  const out = { ...base, rangeX: r2(median(rows.map((x) => x.rangeX))), gapX: gaps.length ? r2(median(gaps)) : null, withGap, word: "measured" };
  const far = num(out.gapX) ? ` and opened ${out.gapX} times as far from the last close (middle values)` : " (the middle value)";
  const way2 = withGap ? `; the day went on the way it opened ${withGap.pct} times in 100` : "";
  return { ...out, text: `on ${n} results sessions here the day was ${out.rangeX} times as wide as the stock's usual${far}${way2}` };
}

module.exports = { VERSION, LAST_MIN, empty, note, sessionAt, measure };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<ReturnType<typeof measure>>} MeasureOut */
/** @typedef {{ events: number, needed: number, stocks: number, sessions: number, rangeX: number | null, gapX: number | null, withGap: { n: number, pct: number } | null, word: string, text: string }} Measured */
/** @typedef {NonNullable<ReturnType<typeof empty>> & { measured?: Measured, measuredOn?: string }} EmptyOut */
/** @typedef {{ key: string, kind: string, company: string, sym: string, title: string, text: string, link: string, at: number, day: string, seenAt: number, side?: string, value?: number }} Item */
/** @typedef {{ date: string, o: number, h: number, l: number, c: number }} Bar */
