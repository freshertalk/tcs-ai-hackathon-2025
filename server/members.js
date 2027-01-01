"use strict";
// Who counts on which day (30 December 2026): the studies of past sessions ask here which stocks to measure on a day, so that none of
// them applies today's NIFTY 100 to last year. The rules are in market/asof.js; this keeps the record they need.
//
//   DATED   market/indexlist.js keeps every NIFTY 100 list with the date it was first read
//   LIQUID  for the months before that: the 100 most traded stocks, ranked on the 20 sessions before the month began, out of the
//           NIFTY 500's saved daily bars (longhistory.js; nothing new is downloaded). About five years; one record, some 70 KB.
//           A month is worked out once and kept: that is what was known then
//   WHEN    whoever starts an evening study calls refresh() first; it does nothing while the current month is there
//
// One stock's daily bars are open at a time, and other work gets its turn between two.

const A = require("./market/asof");

const DOC = "market/most-traded.json";
const YEARS = 5.5; // as far back as the longest store of 5-minute bars reaches
const pause = () => new Promise((r) => setImmediate(r));
const monthOf = (/** @type {number} */ ms) => new Date(ms + 19800000).toISOString().slice(0, 7);

class Members {
  /**
   * @param indexList  () → market/indexlist.js IndexList, or null    @param daily  (symbol) → its daily bars, or null
   * @param universe   () → the stocks that are ranked (the NIFTY 500)
   */
  constructor(/** @type {ConstructorArgs} */ { docs, indexList = () => null, daily = null, universe = () => [], now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.indexList = indexList;
    this.daily = daily;
    this.universe = universe;
    this.now = now;
    this.log = log;
    this.running = null;
  }

  _rec() {
    const d = this.docs ? this.docs.read(DOC, null) : null;
    return d && d.months ? d : { at: null, months: {}, ranked: {} };
  }

  /** Is the current month missing, or was the ranking made while half the daily bars were not there yet? */
  due() {
    if (typeof this.daily !== "function") return false;
    const d = this._rec();
    const month = monthOf(this.now());
    const stale = !d.at || this.now() - Date.parse(d.at) > 86400000;
    return stale && (!d.months[month] || d.ranked[month] < this.universe().length * 0.8);
  }

  refresh() {
    if (!this.running && this.due()) this.running = this._refresh().finally(() => (this.running = null));
    return this.running || Promise.resolve();
  }

  async _refresh() {
    const now = monthOf(this.now());
    const d = this._rec();
    /** @type {Record<string, TurnoverBeforeOut>} */ const by = {};
    for (const s of this.universe()) {
      try {
        const t = A.turnoverBefore(/** @type {NonNullable<Members["daily"]>} */ (this.daily)(s), monthOf(this.now() - YEARS * 365.25 * 86400000));
        for (const m of Object.keys(t)) if (m > now) delete t[m]; // next month is ranked when it comes
        by[s] = t;
      } catch (_) {
        /* that stock's bars could not be read: it is not ranked */
      }
      await pause();
    }
    /** @type {Record<string, number>} */ const ranked = {};
    for (const t of Object.values(by)) for (const m of Object.keys(t)) ranked[m] = (ranked[m] || 0) + 1;
    const months = { ...d.months };
    const had = { ...d.ranked };
    // a month once ranked stays as it is, unless it was ranked on far fewer stocks than are stored now
    for (const [m, list] of Object.entries(A.mostTraded(by)))
      if (!months[m] || ranked[m] > (had[m] || 0) * 1.1) {
        months[m] = list;
        had[m] = ranked[m];
      }
    this.docs.write(DOC, { at: new Date(this.now()).toISOString(), size: A.SIZE, months, ranked: had });
    this.log.log(`[members] the ${A.SIZE} most traded stocks ranked for ${Object.keys(months).length} months`);
  }

  /** What a job in its own process is handed: { dated, liquid }. */
  plain() {
    const list = this.indexList();
    return { dated: list && typeof list.dated === "function" ? list.dated("nifty100") : [], liquid: this._rec().months };
  }

  view() {
    return A.asOf(this.plain());
  }

  /** For an evening study: the view once the current month is there, or null (every stock on every day) when the record cannot be read. */
  async ready() {
    try {
      await this.refresh();
      return this.view();
    } catch (err) {
      this.log.error(`[members] the stocks of past months: ${err && err.message ? err.message : err}`);
      return null;
    }
  }
}

module.exports = { Members, DOC };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {import("./market/asof").TurnoverBeforeOut} TurnoverBeforeOut */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {Parameters<typeof import("./market/asof").turnoverBefore>[0]} Days  one stock's daily bars */
/** @typedef {Parameters<typeof import("./market/asof").asOf>[0]["dated"]} Dated */
/** @typedef {NonNullable<NonNullable<ReturnType<Members["_rec"]>>["months"]>} RecMonths */
/** @typedef {{ docs: FileDocs, indexList?: () => { dated?: (name: string) => Dated } | null, daily?: ((symbol: string) => Days) | null, universe?: () => string[], now?: () => number, log?: Log }} ConstructorArgs */
