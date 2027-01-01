"use strict";
// The open interest study's own clock and record (28 December 2026; the arithmetic is market/oistudy.js). Once a week, outside
// market hours, it reads every stock future's candles WITH open interest from Kite: the front months joined, years of days (the
// first time), and the live contract's 5-minute candles. Only each day's averages are kept. About 400 read-only requests a week.
const S = require("./market/oistudy");

const DOC = "market/oi-study.json"; // { at, daily: { date: … }, intra: { date: … }, error, triedAt }
const WEEK = 7 * 86400000;
const YEARS_DAYS = 1900; // Kite answers at most 2,000 days of daily candles at once
const KEEP_DAILY = 1400;
const KEEP_INTRA = 500;
const newestOf = (/** @type {Record<string, Record<string, number[]>>} */ o, /** @type {number} */ n) => Object.fromEntries(Object.entries(o).sort((a, z) => (a[0] < z[0] ? 1 : -1)).slice(0, n));

class OiStudy {
  constructor(/** @type {ConstructorArgs} */ { market, docs, now = () => Date.now(), log = console }) {
    this.market = market;
    this.docs = docs;
    this.now = now;
    this.log = log;
    this._run = null;
    this._judged = null;
  }
  _rec() {
    return this.docs.read(DOC, null) || { at: null, daily: {}, intra: {} };
  }
  /** Why it should run now, or "". A failure is tried again after 20 hours, a good reading after a week. */
  due() {
    if (this._run || typeof this.market.mode !== "function" || this.market.mode() !== "kite") return "";
    const r = this._rec();
    if (r.triedAt && this.now() - Date.parse(r.triedAt) < 20 * 3600000) return "";
    if (!r.at) return "the futures' open interest has not been measured yet";
    return this.now() - Date.parse(r.at) >= WEEK ? "a week has passed since the open interest was measured" : "";
  }
  run() {
    if (!this._run) this._run = this._work().finally(() => (this._run = null));
    return this._run;
  }
  async _work() {
    const old = this._rec();
    const triedAt = new Date(this.now()).toISOString();
    try {
      const board = await this.market.futuresBoard();
      if (!board || !board.available) throw new Error((board && board.reason) || "The futures board could not be read.");
      /** @type {Record<string, Shape[]>} */ const daily = {};
      /** @type {Record<string, Record<string, { t: number, o: number, c: number, oi: number }[]>>} */ const intra = {}; // by expiry: every stock's live contract ends on the same day, but nothing depends on it
      let failed = 0;
      for (const r of board.rows) {
        try {
          const d = (await this.market.futureDaily(r.token, { days: old.at ? 60 : YEARS_DAYS, continuous: true })).filter((/** @type {Shape} */ b) => b.oi > 0);
          if (d.length > 2) daily[r.symbol] = d.map((/** @type {{ t: string, o: number, c: number, oi: number }} */ { t, o, c, oi }) => ({ t, o, c, oi }));
          const m = (await this.market.futureMinutes(r.token, { days: 30 })).filter((/** @type {Shape} */ b) => b.oi > 0);
          if (m.length) (intra[r.expiry] || (intra[r.expiry] = {}))[r.symbol] = m.map((/** @type {Shape} */ { t, o, c, oi }) => ({ t: Date.parse(t), o, c, oi }));
        } catch (err) {
          if (/session has expired|not connected/i.test(err.message || "")) throw err;
          failed += 1;
        }
        await new Promise((ok) => setImmediate(ok));
      }
      const today = new Date(this.now() + 5.5 * 3600000).toISOString().slice(0, 10);
      const next = S.nextDay(daily);
      const same = Object.assign({}, ...Object.entries(intra).map(([e, s]) => S.sameDay(s, e)));
      delete same[today]; // a session still running is not a result
      if (!Object.keys(next).length && !Object.keys(old.daily || {}).length) throw new Error(`Kite sent no daily open interest that could be used (${Object.keys(daily).length} of ${board.rows.length} futures answered).`);
      // a day on record is never rewritten
      const rec = { at: triedAt, triedAt, error: "", stocks: Object.keys(daily).length, failed, daily: newestOf({ ...next, ...old.daily }, KEEP_DAILY), intra: newestOf({ ...same, ...old.intra }, KEEP_INTRA) };
      this.docs.write(DOC, rec);
      this._judged = null;
      const v = this.view();
      this.log.log(`[oi-study] ${v.next.days} days and ${v.today.days} sessions measured: ${Object.entries(v.next.kinds).map(([k, x]) => `${k} ${x.verdict}`).join(", ")}`);
      return { days: v.next.days, sessions: v.today.days };
    } catch (err) {
      this.docs.write(DOC, { ...old, triedAt, error: err && err.message ? err.message : String(err) });
      throw err;
    }
  }
  view() {
    const r = this._rec();
    if (!this._judged || this._judged.at !== r.at) this._judged = { at: r.at, next: S.judge(r.daily || {}, "the next day"), today: S.judge(r.intra || {}, "in the rest of the day") };
    return { ...this._judged, error: r.error || "", stocks: r.stocks || 0 };
  }
  /** What a label was worth. @param when "next" | "today" Returns { verdict, text } or null */
  worth(/** @type {string} */ kind, /** @type {string} */ when = "next") {
    const x = this.view()[/** @type {"next" | "today"} */ (when)].kinds[kind];
    return x ? { verdict: x.verdict, text: x.text } : null;
  }
}

module.exports = { OiStudy, DOC };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ y1: number, cagr3: null, cagr5: null, cagrAll: number, years: number, since: string, vsIndex1y: null, indexName: null }} Returns */
/** @typedef {{ market: MarketService, docs: FileDocs, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ t: string, o: number, c: number, oi: number }} Shape */
