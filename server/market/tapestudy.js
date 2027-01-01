"use strict";
// What the recorded tape says beside the forecaster's lesson (31 December 2026) — docs/architecture/61-what-the-tape-adds.md
//
// The recorder has read, since 30 December, three things nothing learned from:
//
//   the bid-ask spread of every stock every minute   → what a market order really gives away on THAT stock at THAT hour. Every cost on
//                                                      the desk was one figure for every stock (0.02% a side).
//   the pre-open auction (9:01 to 9:08)              → whether the stocks the auction's book leaned to buy do better in the first minutes
//                                                      than those it leaned to sell.
//
// Each evening, as the recorder learns a session (server/recorder.js _work), that session is added here: a spread for every stock in
// three parts of the day, and one pair of numbers for the auction. Nothing is used before it is measured: a spread needs three sessions,
// and the auction's lean is only reported until twenty sessions put it three of its own errors clear of nothing (market/standing.js RULE).
// Pure: no clock, no network, no files. The study is plain JSON, kept in the recorder's own record.

const T = require("./tapeflow");
const { partOf } = require("./costs");
const { RULE, splitOf } = require("./standing");

const VERSION = 1;
const PARTS = ["the first half hour", "the day", "the last hour"]; // costs.js partOf: before 9:45, 9:45 to 2:30, from 2:30
const FADE = 0.97; // a session a month old counts for 40%
const MIN_DAYS = 3; // sessions before a stock's spread is used
const MIN_READ = 5; // readings in a part of the day before that part has a figure for the session
const CAP_BPS = 200; // a reading wider than 2% of the price is a broken book, not a spread
const PRE_LAST = 547; // 9:07: the last minute the auction's book is still open
const ENTRY = 1; // 9:16: the first minute a trader who has seen the auction can be in
const AFTER = [15, 45]; // minutes the stocks are followed for
const MIN_STOCKS = 30; // stocks with an auction reading before a session counts
const KEEP = 250; // sessions of the auction kept

const { num, round1: r1, round3: r3 } = require("../figures");
const median = (/** @type {number[]} */ list) => {
  const a = [...list].sort((x, y) => x - y);
  return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
};

const empty = () => ({ v: VERSION, spread: {}, spreadDays: 0, pre: [] });

/** One session's usual spread for every stock that has one: { SYM: [first half hour, the day, the last hour] } in basis points, null where too few readings. */
function spreadsOf(/** @type {Day} */ day) {
  /** @type {Record<string, (number | null)[]>} */ const out = {};
  for (const [sym, col] of Object.entries((day && day.cols) || {})) {
    if (!col.sp) continue;
    /** @type {number[][]} */ const parts = [[], [], []];
    for (let slot = 0; slot < T.SLOTS; slot += 1) {
      const bps = T.bookAt(/** @type {Parameters<typeof T.bookAt>[0]} */ (/** @type {unknown} */ (col)), slot, 0).spreadBps;
      if (num(bps) && bps > 0 && bps <= CAP_BPS) parts[partOf(T.OPEN_MIN + slot)].push(bps);
    }
    const got = parts.map((p) => (p.length >= MIN_READ ? median(p) : null));
    if (got.some(num)) out[sym] = got;
  }
  return out;
}

/**
 * One session of the auction: the stocks in thirds by the book's lean at 9:07, and what each third did from 9:16, less what all of them did.
 * Returns { n, k, lean: [bottom third's average lean, top third's], after: [[bottom, top] in % for each of AFTER] } or null when too few stocks
 */
function preOf(/** @type {Day} */ day) {
  /** @type {{ lean: number, r: number[] }[]} */ const rows = [];
  for (const sym of (day && day.symbols) || []) {
    const book = T.auctionOf(day, sym, "pre")
      .filter((x) => x.min <= PRE_LAST && num(x.b) && num(x.s) && x.b + x.s > 0)
      .pop();
    const col = day.cols[sym];
    if (!book || !col) continue;
    const p0 = T.at(col.p, ENTRY, 1);
    const then = AFTER.map((m) => T.at(col.p, ENTRY + m, 2));
    if (!(Number(p0) > 0) || then.some((p) => !(Number(p) > 0))) continue;
    rows.push({ lean: (Number(book.b) - Number(book.s)) / (Number(book.b) + Number(book.s)), r: then.map((p) => (Number(p) / Number(p0) - 1) * 100) });
  }
  if (rows.length < MIN_STOCKS) return null;
  rows.sort((a, b) => a.lean - b.lean);
  const k = Math.floor(rows.length / 3);
  const avg = (/** @type {typeof rows} */ list, /** @type {(x: (typeof rows)[number]) => number} */ f) => list.reduce((/** @type {number} */ a, x) => a + f(x), 0) / list.length;
  const [lo, hi] = [rows.slice(0, k), rows.slice(-k)];
  return {
    n: rows.length,
    k,
    lean: [r3(avg(lo, (x) => x.lean)), r3(avg(hi, (x) => x.lean))],
    after: AFTER.map((_, i) => {
      const all = avg(rows, (x) => x.r[i]);
      return [r3(avg(lo, (x) => x.r[i]) - all), r3(avg(hi, (x) => x.r[i]) - all)];
    }),
  };
}

/** Add a recorded session to the study (in place; a session already in it is not counted twice). @returns the study */
function addDay(/** @type {Study} */ study, /** @type {Day} */ day) {
  const s = study && study.v === VERSION ? study : Object.assign(study || {}, empty());
  if (!day || !day.date || (s.last && day.date <= s.last)) return s;
  s.last = day.date;
  const sp = spreadsOf(day);
  if (Object.keys(sp).length) {
    s.spreadDays += 1;
    for (const [sym, got] of Object.entries(sp)) {
      const was = s.spread[sym] || [0, 1, 2].map(() => [0, 0, 0]); // for each part: [sum, weight, sessions]
      s.spread[sym] = was.map((/** @type {number[]} */ [sum, w, n], /** @type {number} */ i) => (num(got[i]) ? [r3(sum * FADE + Number(got[i])), r3(w * FADE + 1), n + 1] : [sum, w, n]));
    }
  }
  const pre = preOf(day);
  if (pre) s.pre = [...s.pre, { date: day.date, ...pre }].slice(-KEEP);
  return s;
}

/**
 * For market/costs.js useSpreads: { SYM: [first half hour, the day, the last hour] } in basis points, only what three sessions back.
 * @param {EmptyOut | AddDayOut} [study]
 */
function spreadBook(study) {
  /** @type {Record<string, (number | null)[]>} */ const out = {};
  for (const [sym, parts] of Object.entries((study && study.spread) || {})) {
    const got = parts.map((/** @type {number[]} */ [sum, w, n]) => (n >= MIN_DAYS && w > 0 ? r1(sum / w) : null));
    if (got.some(num)) out[sym] = got;
  }
  return out;
}

/**
 * What the auction's lean has been worth over `minutes` (one of AFTER): splitOf's figures and { word, text }.
 * @param {EmptyOut | AddDayOut} [study]
 * @param {number} [minutes]
 * @returns {PreVerdictResult}
 */
function preVerdict(study, minutes = AFTER[0]) {
  const i = AFTER.indexOf(minutes);
  const pairs = ((study && study.pre) || []).map((d) => ({ hi: { n: d.k, net: d.after[i][1] }, lo: { n: d.k, net: d.after[i][0] } }));
  const s = splitOf(pairs);
  const need = `${s.sessions} of ${RULE.minDays} sessions`;
  if (s.sessions < RULE.minDays) return { ...s, minutes, word: "too early", text: `the pre-open auction's lean is being measured (${need}): nothing is said from it yet` };
  const f = (/** @type {number | null} */ x) => `${Number(x) > 0 ? "+" : Number(x) < 0 ? "−" : ""}${Math.abs(/** @type {number} */ (x)).toFixed(2)}%`;
  const said = `over the ${minutes} minutes from 9:16 the stocks the auction leaned to buy did ${f(s.hi)} against the rest and those it leaned to sell ${f(s.lo)} (${s.sessions} sessions)`;
  if (num(s.t) && s.t >= RULE.minT) return { ...s, minutes, word: "leads", text: `the auction's lean has carried on: ${said}` };
  if (num(s.t) && s.t <= -RULE.minT) return { ...s, minutes, word: "fades", text: `the auction's lean has been undone: ${said}` };
  return { ...s, minutes, word: "not shown", text: `the auction's lean has told nothing: ${said}` };
}

/**
 * For the screen, the system card and the report: figures only, no stock's name beyond the widest five.
 * @param {EmptyOut | AddDayOut} [study]
 */
function report(study) {
  const book = spreadBook(study);
  const syms = Object.keys(book);
  const col = (/** @type {number} */ i) => /** @type {number[]} */ (syms.map((s) => book[s][i]).filter(num));
  const mid = (/** @type {number} */ i) => (col(i).length ? r1(median(col(i))) : null);
  const wide = syms
    .filter((s) => num(book[s][1]))
    .sort((a, b) => Number(book[b][1]) - Number(book[a][1]))
    .slice(0, 5)
    .map((s) => ({ symbol: s, bps: book[s][1] }));
  return {
    spread: {
      sessions: (study && study.spreadDays) || 0,
      needed: MIN_DAYS,
      stocks: syms.length,
      medianBps: { open: mid(0), day: mid(1), close: mid(2) },
      over10: col(1).filter((x) => x > 10).length, // stocks whose usual spread costs more than 0.05% a side
      widest: wide,
    },
    preopen: { sessions: ((study && study.pre) || []).length, ...(/** @type {Record<string, PreVerdictResult>} */ (Object.fromEntries(AFTER.map((m) => [`m${m}`, preVerdict(study, m)])))) },
  };
}

/**
 * The study in sentences, for the lessons and the skills file.
 * @param {Study} [study]
 */
function lessons(study) {
  const r = report(study);
  /** @type {string[]} */ const out = [];
  const sp = r.spread;
  if (!sp.stocks) out.push(`Spreads: ${sp.sessions} of ${MIN_DAYS} recorded sessions carry the bid-ask spread; until then every stock is costed alike.`);
  else
    out.push(
      `Spreads (${sp.sessions} sessions, ${sp.stocks} stocks): the usual bid-ask spread is ${sp.medianBps.open ?? "—"} basis points in ${PARTS[0]}, ${sp.medianBps.day ?? "—"} through ${PARTS[1]} and ${sp.medianBps.close ?? "—"} in ${PARTS[2]}; ${sp.over10 === 1 ? "1 stock trades wider than 10 and is costed at half its own spread a side" : `${sp.over10} stocks trade wider than 10 and are costed at half their own spread a side`}.`
    );
  out.push(`Pre-open auction: ${/** @type {Record<string, PreVerdictResult>} */ (/** @type {unknown} */ (r.preopen)).m15.text}.`);
  return out;
}

module.exports = { VERSION, PARTS, MIN_DAYS, AFTER, empty, spreadsOf, preOf, addDay, spreadBook, preVerdict, report, lessons };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/records").Stored} ColdGetFut */
/** @typedef {import("./tapeflow").EmptyDayCols} EmptyDayCols */
/** @typedef {import("./tapeflow").EmptyDayFut} EmptyDayFut */
/** @typedef {import("./tapeflow").SteppedOut} SteppedOut */
/** @typedef {NonNullable<ReturnType<typeof spreadBook>> & { ALPHA?: number[] }} SpreadBookOut */
/** @typedef {import("./tapeflow").Day} Day */
/** @typedef {{ v: number, spread: Record<string, number[][]>, spreadDays: number, pre: PreSession[], last?: string }} Study */
/** @typedef {NonNullable<ReturnType<typeof empty>> & { last?: string }} EmptyOut */
/** @typedef {NonNullable<ReturnType<typeof addDay>>} AddDayOut */
/** @typedef {{ sessions: number, hi: number | null, lo: number | null, diff: number | null, t: number | null, minutes: number, word: string, text: string }} PreVerdictResult */
/** @typedef {{ date: string, n: number, k: number, lean: (number | null)[], after: number[][] }} PreSession  one session of the auction, as preOf measured it */
