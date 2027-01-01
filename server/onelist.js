"use strict";
// The one list (30 December 2026): Stocks of the Day, the Ten at 8 AM and the Top 10 read together for a session, so that every page
// that shows one of them says the same about a stock (market/onelist.js has the rules). It holds nothing and asks nobody anything:
// each service hands over its list and its record as they stand, and a page's answer is at most five seconds old.

const O = require("./market/onelist");

const FRESH_MS = 5000;

class OneList {
  /** @param sources - [{ asList(session) → { id, name, rows, record } or null }]   @param session () → the session the lists before the open are for */
  constructor(/** @type {ConstructorArgs} */ { sources, session, now = () => Date.now(), log = console }) {
    this.sources = sources.filter((s) => s && typeof s.asList === "function");
    this.session = session;
    this.now = now;
    this.log = log;
    /** @type {Map<string, { at: number, one: One }>} */ this._kept = new Map(); // session → { at, one }
  }

  read(/** @type {string} */ session = this.session()) {
    const now = this.now();
    const kept = this._kept.get(session);
    if (kept && now - kept.at < FRESH_MS && now >= kept.at) return kept.one;
    /** @type {List[]} */ const lists = [];
    for (const s of this.sources) {
      try {
        const l = s.asList(session);
        if (l && l.rows.length) lists.push(l);
      } catch (err) {
        this.log.error(`[onelist] ${err && err.message ? err.message : err}`); // the other lists still have their say
      }
    }
    const one = { session, ...O.merge(lists) };
    this._kept = new Map([...[...this._kept].filter(([, x]) => now - x.at < FRESH_MS), [session, { at: now, one }]]);
    return one;
  }

  /** A list's rows with each stock's status, ranked again. Returns { rows, one } — one: what the page shows above them */
  /**
   * @param {Row[]} rows
   * @param {string} [session]
   */
  mark(rows, session) {
    const { stocks, ...one } = this.read(session);
    return { rows: O.mark({ stocks }, rows), one };
  }
}

/** For a service without it (a test, a list on its own): the rows as they are. */
const markWith = /** @param {OneList | null} oneList @param {Row[]} rows @param {string | null} [session] */ (oneList, rows, session) => (oneList ? oneList.mark(rows, /** @type {string} */ (session)) : { rows, one: null });

module.exports = { OneList, markWith };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ asList: (session: string) => List | null }} ListSource */
/** @typedef {{ sources: ListSource[], session: () => string, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {Parameters<typeof O.merge>[0][number]} List */
/** @typedef {Parameters<typeof O.mark>[1][number]} Row */
/** @typedef {{ session: string } & ReturnType<typeof O.merge>} One */
