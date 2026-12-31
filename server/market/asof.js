"use strict";
// Which stocks a study of the past may look at on each day (30 December 2026) — docs/architecture/56-lab-and-lists.md.
//
//   WHY     today's NIFTY 100 applied to last year is a list of winners: a stock is in it because it grew. The ones that fell out are
//           missing, and every rule tried on the rest looks better than it was
//   DATED   from the first dated list on (market/indexlist.js), a day is measured on the stocks that were in the index that day
//   LIQUID  before that nobody kept the list. A month then takes the stocks that traded the most rupees in the 20 sessions BEFORE it
//           began: known at the time, and close to what NSE itself picks the NIFTY 100 from (size and turnover)
//   NOT     it does not bring back what is not stored. The candidates are today's NIFTY 500, so a company that has left even that is
//           still missing; `text` says so wherever a result is shown
//
// Pure: no clock, no network, no database.

const { TODAYS, EACH_DAY } = require("./indexlist");

const SIZE = 100;
const BACK = 20; // sessions of turnover behind a month's ranking
const LIQUID = "the most traded stocks of each month, as known then";
const { num } = require("../figures");
const dateOf = (/** @type {{ date?: string, t?: number, c: number, v: number }} */ b) => b.date || new Date((num(b.t) ? b.t : 0) + 19800000).toISOString().slice(0, 10);

/** The month after a date: "2026-11-20" → "2026-12". */
function monthAfter(/** @type {string} */ date) {
  const [y, m] = date.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/**
 * One stock's average daily turnover (₹ crore) over the 20 sessions before each month began.
 * @param days - [{ date | t, c, v }] oldest first   @param from the first month wanted ("2025-01")
 * Returns { "2025-01": 412.5, … }: a month is left out when fewer than 20 sessions came before it
 */
function turnoverBefore(/** @type {{ date?: string, t?: number, c: number, v: number }[] | null} */ days, /** @type {string} */ from = "") {
  /** @type {Record<string, number>} */ const out = {};
  /** @type {number[]} */ const last = []; // the turnover of the last 20 sessions
  let sum = 0;
  let was = "";
  for (const b of days || []) {
    const date = dateOf(b);
    const month = date.slice(0, 7);
    if (month !== was) {
      if (was && month >= from && last.length === BACK) out[month] = Math.round((sum / BACK) * 10) / 10;
      was = month;
    }
    const cr = num(b.c) && num(b.v) ? (b.c * b.v) / 1e7 : 0;
    last.push(cr);
    sum += cr;
    if (last.length > BACK) sum -= /** @type {number} */ (last.shift());
  }
  // the month after the newest bar: what is known today for it
  if (was && last.length === BACK) out[monthAfter(`${was}-01`)] = Math.round((sum / BACK) * 10) / 10;
  return out;
}

/**
 * Each month's most traded stocks. @param by - { SYMBOL: turnoverBefore() }
 * Returns { "2025-01": [symbols, most traded first] }: only months in which at least twice `size` stocks could be ranked, since a
 * ranking of a handful picks nothing
 */
function mostTraded(/** @type {Record<string, TurnoverBeforeOut>} */ by, /** @type {number} */ size = SIZE) {
  /** @type {Map<string, [string, number][]>} */ const months = new Map();
  for (const [symbol, m] of Object.entries(by)) for (const [month, cr] of Object.entries(m)) /** @type {[string, number][]} */ (months.get(month) || months.set(month, []).get(month)).push([symbol, cr]);
  /** @type {Record<string, string[]>} */ const out = {};
  for (const month of [...months.keys()].sort()) {
    const list = /** @type {[string, number][]} */ (months.get(month));
    if (list.length < size * 2) continue;
    out[month] = list
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, size)
      .map((x) => x[0]);
  }
  return out;
}

/**
 * The stocks of each day, from plain data (so that a job in its own process can be handed it).
 * @param plain - { dated: [{ from, symbols }], liquid: { month: [symbols] } }
 */
function asOf(/** @type {{ dated: { from: string, symbols: string[] }[], liquid?: RecMonths }} */ plain) {
  const dated = ((plain && plain.dated) || []).map((x) => ({ from: x.from, set: new Set(x.symbols) }));
  const liquid = new Map(Object.entries((plain && plain.liquid) || {}).map(([m, l]) => [m, new Set(l)]));
  /** Returns { basis: "dated" | "liquid" | "today", set } — set is null when nothing is known of that day */
  const on = (/** @type {string} */ date) => {
    let hit = null;
    for (const x of dated) if (x.from <= date) hit = x;
    if (hit) return { basis: "dated", set: hit.set };
    const set = liquid.get(date.slice(0, 7));
    return set ? { basis: "liquid", set } : { basis: "today", set: null };
  };
  const member = (/** @type {string} */ symbol, /** @type {string} */ date) => {
    const { set } = on(date);
    return !set || set.has(symbol);
  };
  /** Every stock that counts on some day between the two dates. */
  const since = (/** @type {string} */ from, /** @type {string} */ to = "9999-12-31") => {
    /** @type {Set<string>} */ const all = new Set();
    dated.forEach((x, i) => {
      if (x.from <= to && (!dated[i + 1] || dated[i + 1].from > from)) for (const s of x.set) all.add(s);
    });
    const first = dated.length ? dated[0].from : "9999-12-31";
    if (from < first) for (const [m, set] of liquid) if (m >= from.slice(0, 7) && m <= to.slice(0, 7) && `${m}-01` < first) for (const s of set) all.add(s);
    return [...all];
  };
  return { on, member, since, first: dated.length ? dated[0].from : null };
}

/**
 * How the sessions of a study were peopled, in numbers and in one plain sentence.
 * @param view asOf()   @param dates the sessions measured
 * Returns { membership, dated, liquid, today, text } — membership keeps the words older readers know
 */
function said(/** @type {AsOfOut | null} */ view, /** @type {string[]} */ dates) {
  /** @type {Record<string, number>} */ const n = { dated: 0, liquid: 0, today: 0 };
  for (const d of dates || []) n[view ? view.on(d).basis : "today"] += 1;
  const all = n.dated + n.liquid + n.today;
  const membership = !all || n.today ? TODAYS : n.liquid ? LIQUID : EACH_DAY;
  /** @type {string[]} */ const parts = [];
  if (n.dated) parts.push(`${n.dated} of ${all} sessions on the index's members of that day`);
  if (n.liquid) parts.push(`${n.liquid} on the ${SIZE} most traded stocks of that month, as known then`);
  if (n.today) parts.push(`${n.today} on today's list`);
  const text = !all ? "" : n.today + n.liquid === 0 ? "Every session is measured on the stocks that were in the index that day." : `${parts.join(", ")}. ${CAUTION}`;
  return { membership, ...n, text };
}

const CAUTION = "The index's lists are dated only since December 2026: before that, stocks that have since dropped out are missing, so the past looks better than it was.";

module.exports = { SIZE, BACK, LIQUID, turnoverBefore, mostTraded, asOf, said };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../members").RecMonths} RecMonths */
/** @typedef {NonNullable<ReturnType<typeof asOf>>} AsOfOut */
/** @typedef {NonNullable<ReturnType<typeof turnoverBefore>>} TurnoverBeforeOut */
