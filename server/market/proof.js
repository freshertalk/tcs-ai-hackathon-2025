"use strict";
// From "looked good in the past" to "may be offered with real money" (28 December 2026) — docs/architecture/39-sniper-desk.md, 4d.
//
// The search (wideshots.js) picks set-ups on history. This file decides what happens to them afterwards, on sessions that did
// not exist when they were picked. That is the only test nobody can fool, themselves included.
//
//   ENTRY     "passed" = it passed the search on both parts of the history. "watch" = the best of the rest: worth paper, no more
//   TRIAL     on paper, every evening's session added. Judged only after a FIXED number of trading days, on exactly those days:
//             looking every evening and stopping at a good moment would prove anything
//   PROVEN    it paid after costs, also with worse slippage, by more than luck allows at that look. The more set-ups are tried,
//             the harder it gets for the next "watch" one: all of them together share one 5% chance of a false alarm
//   DROPPED   it lost at a look, fell too far, or never proved itself. The same set-up never comes back
//   RETIRED   it was proven and its newest 40 trading days lost money: edges die, and this one is no longer offered
//
// Pure: no clock, no network, no record, no order.

const { pOfT } = require("./bench");

const RULE = {
  slots: 8, // set-ups on trial at once
  alphaPassed: 0.05, // at each look, for one that passed both parts of the history
  alphaWatch: 0.05, // shared by every "watch" set-up ever tried and all of its looks
  looksPassed: [20, 40, 80], // trading days
  looksWatch: [40, 80, 160],
  fall: 8, // R lost from the best point (a day's average trade = one step): out at once
  recent: 40, // trading days a proven one is checked on
  minT: 3, // the standing rule's
};

const { num, z3: r3 } = require("../figures");
const mean = (/** @type {number[]} */ a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

/** The figures of a list of day results [{ n, R, stress }]. */
function score(/** @type {Day[]} */ days) {
  const n = days.length;
  if (!n) return { days: 0, trades: 0, R: null, stress: null, t: null, p: null, fall: 0, total: 0 };
  const m = /** @type {number} */ (mean(days.map((d) => d.R)));
  const sd = n > 1 ? Math.sqrt(days.reduce((a, d) => a + (d.R - m) ** 2, 0) / (n - 1)) : 0;
  const t = sd > 1e-9 ? m / (sd / Math.sqrt(n)) : null;
  let run = 0;
  let top = 0;
  let fall = 0;
  for (const d of days) {
    run += d.R;
    top = Math.max(top, run);
    fall = Math.max(fall, top - run);
  }
  return { days: n, trades: days.reduce((a, d) => a + d.n, 0), R: r3(m), stress: r3(mean(days.map((d) => d.stress))), t: r3(t), p: t === null ? null : pOfT(t, n - 1), fall: r3(fall), total: r3(run) };
}

/** The chance of a false alarm this set-up may use at one look. @param k its number among the "watch" ones ever tried (1, 2, …) */
function allowed(/** @type {{ group: string, k: number, days: Day[] }} */ e) {
  if (e.group === "passed") return RULE.alphaPassed;
  return RULE.alphaWatch / (e.k * (e.k + 1)) / RULE.looksWatch.length;
}

/** Where a set-up stands now, from its day results alone. Returns { stage, why, at (days judged), next (days until the next look) } */
function judge(/** @type {Shape} */ e) {
  const looks = e.group === "passed" ? RULE.looksPassed : RULE.looksWatch;
  const days = e.days || [];
  let proven = null;
  for (let i = 0; i < days.length; i += 1) {
    const n = i + 1;
    if (!proven) {
      const upTo = days.slice(0, n);
      if (score(upTo).fall >= RULE.fall) return { stage: "dropped", why: `It fell ${RULE.fall}R from its best point after ${n} trading days on paper.`, at: n, next: null };
      if (!looks.includes(n)) continue;
      const s = score(upTo);
      if (!(Number(s.R) > 0)) return { stage: "dropped", why: `It lost ${Math.abs(/** @type {number} */ (s.R))}R a day on its first ${n} new trading days.`, at: n, next: null };
      // 2 Jan 2027: and the desk's one bar for the word "proven" (market/standing.js): three of its own errors. 20 days at t 1.7 had it
      if (Number(s.stress) > 0 && s.p !== null && s.p <= allowed(e) && Number(s.t) >= RULE.minT) proven = { n, s };
      else if (n === looks[looks.length - 1]) return { stage: "dropped", why: `${n} new trading days and still no more than luck could do.`, at: n, next: null };
    } else if (n - proven.n >= RULE.recent) {
      const last = score(days.slice(n - RULE.recent, n));
      if (!(Number(last.R) > 0)) return { stage: "retired", why: `It was proven, but lost ${Math.abs(/** @type {number} */ (last.R))}R a day over its newest ${RULE.recent} trading days.`, at: n, next: null };
    }
  }
  if (proven) return { stage: "proven", why: `It made ${proven.s.R}R a day after costs on ${proven.n} trading days it had never seen.`, at: proven.n, next: null };
  const next = looks.find((x) => x > days.length);
  return { stage: "trial", why: "", at: 0, next: /** @type {number} */ (next) - days.length };
}

/**
 * New set-ups for the free places. The ones that passed come first; then the best of the rest, one an idea.
 * @param state - { entries, tried (how many "watch" ones ever) }   @param search the search's record   @param newest the last session it saw
 */
function enrol(/** @type {StateOut} */ state, /** @type {import("../types/records").Stored} */ search, /** @type {unknown} */ newest, /** @type {unknown} */ at = null) {
  const entries = [...(state.entries || [])];
  let tried = state.tried || 0;
  const known = new Set(entries.map((/** @type {Shape} */ e) => e.id));
  const open = () => entries.filter((e) => e.stage === "trial").length;
  const ideas = () => new Set(entries.filter((e) => e.stage === "trial" || e.stage === "proven").map((e) => e.c.idea));
  const add = (/** @type {import("../types/records").Stored} */ r, /** @type {string} */ group) => {
    if (group === "watch") tried += 1;
    entries.push({ id: r.id, name: r.name, c: { idea: r.idea, level: r.level, ti: r.ti, market: r.market, side: r.side, top: r.top, stop: r.stop, exit: r.exit }, group, k: group === "watch" ? tried : 0, since: newest, at, past: { n: r.older.n, R: r.older.avgR, t: r.older.t }, days: [], stage: "trial", why: "" });
    known.add(r.id);
  };
  const rows = (search && search.rows) || [];
  for (const r of rows) if (r.pass && !known.has(r.id)) add(r, "passed"); // always taken in, even with every place full
  for (const r of rows) {
    if (open() >= RULE.slots) break;
    const f = r.older;
    if (known.has(r.id) || r.newest || !(f.avgR > 0 && f.stressR > 0 && f.firstHalf > 0 && f.secondHalf > 0) || ideas().has(r.idea)) continue;
    add(r, "watch");
  }
  return { ...state, entries, tried };
}

/** An evening's new day results put on record, and every set-up judged again. @param fresh - { [id]: [{ date, n, R, stress }] } */
function settle(/** @type {ReadOut | StateOut} */ state, /** @type {WorkFresh} */ fresh) {
  const entries = (state.entries || []).map((/** @type {any} */ e) => {
    if (e.stage === "dropped" || e.stage === "retired") return e;
    const have = new Set(e.days.map((/** @type {Day} */ d) => d.date));
    // a day once on record is never rewritten: a later correction of the bars must not change a judgement already made
    // (every day stays on it: the judgement always starts from the first one)
    const days = [...e.days, ...(/** @type {Day[]} */ (/** @type {unknown} */ (fresh[e.id] || []))).filter((d) => d.date > e.since && !have.has(d.date) && num(d.R))].sort((a, z) => (a.date < z.date ? -1 : 1));
    const v = judge({ ...e, days });
    return { ...e, days, stage: v.stage, why: v.why, next: v.next };
  });
  return { ...state, entries };
}

module.exports = { RULE, score, allowed, judge, enrol, settle };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/records").Stored} ReadOut */
/** @typedef {import("../factory-job").WorkFresh} WorkFresh */
/** @typedef {import("../setupfactory").StateOut} StateOut */
/** @typedef {{ date: string, n: number, R: number, stress: number, gross: number, net: number, long?: string, short?: string, wide?: number, worst?: number }} Day */
/** @typedef {{ group: string, k: number, days: Day[], id?: string, at?: string | number, since?: string, past?: Past, stage?: string, why?: string, next?: number }} Shape */
/** @typedef {{ days: number, from: string, to: string, gross: number, net: number, t: number, won: number, worst: number, stress: number }} Past */
/** @typedef {NonNullable<ReturnType<typeof settle>>} SettleOut */
