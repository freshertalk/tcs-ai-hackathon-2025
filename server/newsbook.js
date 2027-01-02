"use strict";
// What came after the news (2 January 2027): the record and its evening run. The arithmetic, and why: market/newsbook.js.
//
// Once a day, light work: the headlines still kept become rows, and every row whose session's bars have come gets its outcome. It asks
// nobody anything (the headlines and the bars are here already), calls nothing and changes no score.

const B = require("./market/newsbook");
const { istDate } = require("./figures");

const DOC = "market/newsbook.json"; // { v, on: the day it last ran, months: [..], table }
const monthDoc = (/** @type {string} */ m) => `newsbook/${m}.json`;
const MONTHS = 24;
const GIVE_UP = 14 * 86400000; // a stock whose bars never came
const WINDOW = 45 * 75; // bars looked at: the session and the usual of the twenty before, with room for a stock that missed some
const pause = () => new Promise((r) => setImmediate(r));

class NewsBook {
  /**
   * @param items () → the news service's headlines   @param bars (symbol) → its stored 5-minute bars, or a promise of them   @param index async () → NIFTY 50's
   * @param newest () → the newest session the price store holds in full   @param isTradingDay (date) → boolean
   */
  constructor(/** @type {ConstructorArgs} */ { docs, items, bars, index, newest, isTradingDay, names = {}, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.items = items;
    this.bars = bars;
    this.index = index;
    this.newest = newest;
    this.isTradingDay = isTradingDay;
    this.names = names;
    this.now = now;
    this.log = log;
  }

  /** @returns {Head} */
  _head() {
    const h = this.docs.read(DOC, null);
    return h && h.v === B.VERSION ? h : { v: B.VERSION, on: "", months: [], table: [] };
  }

  /** Every calendar day, since headlines are gone after four; on a session's evening once its bars are in. */
  due() {
    const now = this.now();
    const today = istDate(now);
    const { on } = this._head();
    if (on === today) return "";
    // a headline is gone after four days: bars that do not come (no login) hold the rows up for one evening, never for longer
    const late = on && Date.parse(today) - Date.parse(on) > 86400000;
    if (!late && this.isTradingDay(today) && (this.newest() || "") < today) return "";
    return "the news since yesterday has no row yet";
  }

  /** The session of that day when `same` and there is one, else the next one. @returns {string | null} */
  _next(/** @type {string} */ date, /** @type {boolean} */ same) {
    if (same && this.isTradingDay(date)) return date;
    let t = Date.parse(`${date}T00:00:00Z`);
    for (let i = 0; i < 15; i += 1) {
      t += 86400000;
      const d = new Date(t).toISOString().slice(0, 10);
      if (this.isTradingDay(d)) return d;
    }
    return null;
  }

  async run() {
    const now = this.now();
    const head = this._head();
    /** @type {Map<string, Row[]>} */ const months = new Map(head.months.map((m) => [m, this.docs.read(monthDoc(m), []) || []]));
    const all = () => [...months.values()].flat();
    /** @type {Set<string>} */ const changed = new Set();
    const monthOf = (/** @type {Row} */ r) => istDate(r.t).slice(0, 7);
    const fresh = B.rowsFrom(this.items(), all().filter((r) => now - r.t < 6 * 86400000));
    for (const r of fresh) {
      const m = monthOf(r);
      if (!months.has(m)) months.set(m, []);
      /** @type {Row[]} */ (months.get(m)).push(r);
      changed.add(m);
    }
    const newest = this.newest() || "";
    /** @type {Map<string, { r: Row, at: { date: string, min: number } }[]>} */ const todo = new Map();
    for (const r of all()) {
      if (r.o !== undefined) continue;
      const at = B.startOf(r.t, (d, same) => this._next(d, same));
      if (at.date && at.date <= newest) (todo.get(r.s) || todo.set(r.s, []).get(r.s) || []).push({ r, at: { date: at.date, min: at.min } });
    }
    let done = 0;
    if (todo.size) {
      const index = B.byDay(((await this.index()) || []).slice(-WINDOW));
      for (const [s, list] of todo) {
        await pause();
        let stock = null;
        try {
          stock = B.byDay(((await this.bars(s)) || []).slice(-WINDOW));
        } catch (_) {
          stock = B.byDay([]); // asked again tomorrow, for a fortnight
        }
        for (const { r, at } of list) {
          const o = B.outcomeOf(at, stock, index);
          if (!o && now - r.t < GIVE_UP) continue;
          r.d = at.date;
          r.o = o || 0;
          done += o ? 1 : 0;
          changed.add(monthOf(r));
        }
      }
    }
    const keep = [...months.keys()].sort().slice(-MONTHS);
    for (const m of months.keys()) if (!keep.includes(m)) this.docs.remove(monthDoc(m));
    for (const m of changed) if (keep.includes(m)) this.docs.write(monthDoc(m), months.get(m));
    const rows = keep.flatMap((m) => months.get(m) || []);
    this.docs.write(DOC, { v: B.VERSION, on: istDate(now), months: keep, rows: rows.length, waiting: rows.filter((r) => r.o === undefined).length, table: B.table(rows, this.names) });
    this.log.log(`[newsbook] ${fresh.length} new, ${done} with their outcome, ${rows.length} in all`);
    return { added: fresh.length, done };
  }

  view() {
    const { on, rows = 0, waiting = 0, table } = this._head();
    return { on, rows, waiting, needs: { rows: B.MIN, sessions: B.MIN_DAYS }, table };
  }
}

module.exports = { NewsBook, DOC };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./market/newsbook").Row} Row */
/** @typedef {{ v: number, on: string, months: string[], rows?: number, waiting?: number, table: import("./market/newsbook").Line[] }} Head */
/** @typedef {{ docs: { read: (name: string, other: any) => any, write: (name: string, v: any) => unknown, remove: (name: string) => unknown }, items: () => import("./market/newsbook").Item[], bars: (symbol: string) => import("./market/newsbook").Bar[] | null | Promise<import("./market/newsbook").Bar[] | null>, index: () => Promise<import("./market/newsbook").Bar[] | null | undefined>, newest: () => string | null, isTradingDay: (date: string) => boolean, names?: Record<string, string>, now?: () => number, log?: Pick<Console, "log" | "error"> }} ConstructorArgs */
