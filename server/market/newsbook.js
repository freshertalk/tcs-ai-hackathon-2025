"use strict";
// What came after the news (2 January 2027) — docs/architecture/82-new-information.md.
//
// Headlines are kept four days and filings ten, so the desk could never learn what an order win or a downgrade does to a stock. Nobody
// publishes that past either. This keeps one short row for each story about a stock, for two years: the stock, the moment the desk knew it,
// its kind and its tone. In the evening each row gets its outcome from the 5-minute bars:
//
//   FROM   the open of the first bar that starts after the desk knew it. A story known outside the session, or in its last half hour, counts
//          from 9:20 AM of the next one: the opening price is one nobody can count on
//   TO     15 minutes later, an hour later, and 3:15 PM
//   LESS   what NIFTY 50 did in the same minutes: the story's part, not the market's
//   USUAL  the middle size of the same stock's same move, over the same minutes of the twenty sessions before. A move is "twice the usual"
//          or not; how many per cent says little of a stock nobody knows
//
// One story told by ten sources is one row (the first to tell it); a kind of news of one stock counts once in twelve hours. Nothing is
// said of a kind before MIN rows over MIN_DAYS sessions. It measures; it makes no call and changes no score.
// Pure: no clock, no network, no files.

const { num, z2: r2, z3: r3 } = require("../figures");
const COSTS = require("./costs");
const { recordOf } = require("./onelist");

const VERSION = 1;
const IST = 5.5 * 3600000;
const BAR = 5 * 60000;
const DAY = 86400000;
const AGAIN = 12 * 3600000;
const LATE = 30 * 60000; // a story first read half an hour after it was published is old news
const FIRST = 560; // 9:20 AM
const LAST = 900; // 3:00 PM: what is known later is traded the next session
const OUT = 915;
const USUAL = 20;
const MIN_USUAL = 10;
const MIN = 30;
const MIN_DAYS = 10;
const MOST = 3; // stocks a headline may name: a round-up of ten is news of none
const TONE = 0.2; // as the news page's own words
const WAYS = [15, 60, 0]; // minutes after; 0: 3:15 PM

const minOf = (/** @type {number} */ t) => Math.floor(((t + IST) % DAY) / 60000);
const dateOf = (/** @type {number} */ t) => new Date(t + IST).toISOString().slice(0, 10);

/**
 * The new rows of some headlines. @param items the news service's own   @param kept the rows already there
 * @returns {Row[]}
 */
function rowsFrom(/** @type {Item[]} */ items, /** @type {Row[]} */ kept = []) {
  /** @type {Map<string, number[]>} */ const last = new Map();
  for (const r of kept) (last.get(`${r.s}|${r.c}`) || last.set(`${r.s}|${r.c}`, []).get(`${r.s}|${r.c}`) || []).push(r.t);
  /** @type {Row[]} */ const out = [];
  const known = (/** @type {Item} */ x) => Date.parse(x.seenAt || x.at || "");
  for (const it of [...items].sort((a, b) => known(a) - known(b))) {
    const c = (it.cats || [])[0];
    const syms = (it.rules && it.rules.symbols) || [];
    const t = known(it);
    if (it.dup || !c || c === "market" || !syms.length || syms.length > MOST || !num(t) || t - Date.parse(it.at || "") > LATE) continue;
    const tone = Number(it.rules && it.rules.sentiment) || 0;
    for (const s of syms) {
      const key = `${s}|${c}`;
      const before = last.get(key) || [];
      if (before.some((x) => Math.abs(x - t) < AGAIN)) continue;
      last.set(key, [...before, t]);
      out.push({ t, s, c, w: tone >= TONE ? 1 : tone <= -TONE ? -1 : 0, ...(it.type === "filing" ? { f: 1 } : {}) });
    }
  }
  return out;
}

/** The session and the minute a row is counted from. @param next (date, same) → the session of that day when `same` and there is one, else the one after it */
function startOf(/** @type {number} */ t, /** @type {(date: string, same: boolean) => string | null} */ next) {
  const day = dateOf(t);
  const min = minOf(t);
  const same = next(day, true);
  if (same !== day || min >= LAST) return { date: next(day, false), min: FIRST };
  return { date: day, min: Math.max(FIRST, Math.ceil((min + 1) / 5) * 5) };
}

/** A series of 5-minute bars by session: { date: Map(minute → bar) }. */
function byDay(/** @type {Bar[]} */ bars) {
  /** @type {Map<string, Map<number, Bar>>} */ const out = new Map();
  for (const b of bars) (out.get(dateOf(b.t)) || out.set(dateOf(b.t), new Map()).get(dateOf(b.t)) || new Map()).set(minOf(b.t), b);
  return out;
}

/** The moves from one minute to each way out, %, or null where a bar is missing. */
function moves(/** @type {Map<number, Bar> | undefined} */ day, /** @type {number} */ min) {
  const from = day && day.get(min);
  return WAYS.map((w) => {
    const end = w ? min + w : OUT;
    const b = from && end <= OUT && end > min ? /** @type {Map<number, Bar>} */ (day).get(end - BAR / 60000) : null;
    return from && b && from.o > 0 ? (b.c / from.o - 1) * 100 : null;
  });
}

/**
 * A row's outcome: [move after 15 minutes, 60 minutes, to 3:15 PM, then how many times the usual each is], NIFTY's part taken off.
 * @returns null while the session's bars are not there
 */
function outcomeOf(/** @type {{ date: string, min: number }} */ at, /** @type {ReturnType<typeof byDay>} */ stock, /** @type {ReturnType<typeof byDay>} */ index) {
  if (!stock.has(at.date) || !index.has(at.date)) return null;
  const own = (/** @type {string} */ d) => {
    const a = moves(stock.get(d), at.min);
    const b = moves(index.get(d), at.min);
    return a.map((x, i) => (num(x) && num(b[i]) ? x - Number(b[i]) : null));
  };
  const now = own(at.date);
  const before = [...stock.keys()].filter((d) => d < at.date).sort().slice(-USUAL).map(own);
  const times = now.map((x, i) => {
    const was = before.map((r) => r[i]).filter(num).map((v) => Math.abs(Number(v))).sort((a, b) => a - b);
    const mid = was.length >= MIN_USUAL ? was[Math.floor(was.length / 2)] : 0;
    return num(x) && mid > 0 ? Math.abs(Number(x)) / mid : null;
  });
  return [...now, ...times].map((x) => (num(x) ? r3(x) : null));
}

const middle = (/** @type {(number | null)[]} */ list) => {
  const a = list.filter(num).map(Number).sort((x, y) => x - y);
  return a.length ? r2(a[Math.floor(a.length / 2)]) : null;
};

/** What each kind of news was followed by. @param names kind → its words   @returns {Line[]} the kinds with the most rows first */
function table(/** @type {Row[]} */ rows, /** @type {Record<string, string>} */ names = {}) {
  const done = rows.filter((r) => Array.isArray(r.o));
  const line = (/** @type {string} */ id, /** @type {Row[]} */ list) => {
    const days = new Set(list.map((r) => r.d)).size;
    const enough = list.length >= MIN && days >= MIN_DAYS;
    const at = (/** @type {number} */ i) => list.map((r) => /** @type {(number | null)[]} */ (r.o)[i]);
    // a trade the story's own way, held to 3:15 PM, a round trip's charges paid
    const told = list.filter((r) => r.w && num(/** @type {(number | null)[]} */ (r.o)[2]));
    const way = recordOf(told.map((r) => ({ date: String(r.d), side: r.w > 0 ? "long" : "short", net: Number(/** @type {(number | null)[]} */ (r.o)[2]) * r.w - COSTS.roundTripPct() })), "%");
    return { id, name: names[id] || id, n: list.length, sessions: days, enough, times15: enough ? middle(at(3)) : null, times60: enough ? middle(at(4)) : null, timesDay: enough ? middle(at(5)) : null, told: told.length, way: enough && told.length >= MIN ? way : null };
  };
  const kinds = [...new Set(done.map((r) => r.c))].map((c) => line(c, done.filter((r) => r.c === c)));
  return done.length ? [line("all", done), ...kinds.sort((a, b) => b.n - a.n)] : [];
}

module.exports = { VERSION, MIN, MIN_DAYS, rowsFrom, startOf, byDay, outcomeOf, table };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ t: number, s: string, c: string, w: number, f?: number, d?: string, o?: (number | null)[] | 0 }} Row t: when the desk knew it, s: stock, c: kind, w: tone, f: a filing, d: the session it was traded in, o: outcomeOf, 0: never to be had */
/** @typedef {{ at?: string, seenAt?: string, type?: string, dup?: string, cats?: string[], rules?: { symbols?: string[], sentiment?: number } }} Item */
/** @typedef {{ t: number, o: number, c: number }} Bar */
/** @typedef {{ id: string, name: string, n: number, sessions: number, enough: boolean, times15: number | null, times60: number | null, timesDay: number | null, told: number, way: ReturnType<typeof recordOf> | null }} Line */
