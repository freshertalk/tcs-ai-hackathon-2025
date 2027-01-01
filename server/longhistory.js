"use strict";
// The long daily history (4 December 2026): up to ten years of daily bars for every NIFTY 100 stock, which the trend layer
// (market/trendfc.js, "trend-v1") is fitted and scored on. Nothing new is downloaded or stored in a new place: the market
// service already keeps each stock's daily candles from Zerodha in its own cache (market/service.js `daily`: a top-up of the
// last sessions on most days, a full rebuild once a week or when a split or bonus changed past prices). This only makes
// sure that cache is filled for the whole universe once a day, and hands the bench whole sessions from it.
//
//   WHEN    once a day outside market hours, as one of the automation supervisor's duties (app.js), while Zerodha is
//           connected. About one request per stock on a normal day; two or three for a first fill.
//   READS   the saved candles only (`market.dailyKept`), for the bench: no request to Zerodha there
//   NEVER   an order, the AI, or anything about the account
//
// A second copy of this class keeps the NIFTY 500's daily bars for the 8 AM list (server/morningten.js). With 500 stocks,
// asking "which are behind?" must not open 500 files every minute, so that copy is given `docs` and an `index` name: what
// each saved copy reaches is then remembered in one small record, and a file is opened only when a stock is filled or read.

const IST = 5.5 * 3600 * 1000;
const CLOSE_MIN = 15 * 60 + 35; // a daily bar fetched before this (IST) on its own date may still be forming
const { istDate, num } = require("./figures");
const istMin = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const pause = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** Saved candles → whole sessions, oldest first: [{ date, o, h, l, c, v }]. A bar that may still be forming is left out. */
function wholeDays(/** @type {ReadOut | null} */ rec, /** @type {number} */ now) {
  if (!rec || !Array.isArray(rec.candles)) return [];
  /** @type {OutRow[]} */ const out = [];
  let prev = "";
  for (const b of rec.candles) {
    const date = typeof b.t === "string" ? b.t.slice(0, 10) : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date <= prev || !num(b.c) || b.c <= 0) continue;
    out.push({ date, o: num(b.o) ? b.o : b.c, h: num(b.h) ? b.h : b.c, l: num(b.l) ? b.l : b.c, c: b.c, v: num(b.v) ? b.v : 0 });
    prev = date;
  }
  const fetched = Date.parse(rec.fetchedAt || "");
  const forming = (/** @type {number} */ ms) => num(ms) && out.length && out[out.length - 1].date === istDate(ms) && istMin(ms) < CLOSE_MIN;
  if (forming(fetched) || forming(now)) out.pop();
  return out;
}

class LongHistory {
  /**
   * @param market    the MarketService (daily(symbol) downloads and saves; dailyKept(symbol) reads the saved copy only)
   * @param universe  () → the symbols to keep (the NIFTY 100)
   */
  constructor(/** @type {ConstructorArgs} */ { market, universe, now = () => Date.now(), log = console, gapMs = 120, max = 120, docs = null, index = "", name = "long-history" }) {
    this.market = market;
    this.universe = universe;
    this.now = now;
    this.log = log;
    this.gapMs = gapMs;
    this.max = max;
    this.docs = docs;
    this.index = index; // with docs: the record that remembers what each saved copy reaches
    this.name = name;
    /** @type {Map<string, { to: string, sessions: number }>} */ this.last = new Map(); // symbol → { to, sessions } of the saved copy, as last read
    if (this.docs && this.index) {
      const saved = this.docs.read(this.index, null);
      for (const [s, k] of Object.entries((saved && saved.stocks) || {})) if (k && typeof k.to === "string") this.last.set(s, { to: k.to, sessions: k.sessions || 0 });
    }
    /** @type {{ at: string, trigger: string, total: number, done: number, failed: number, finishedAt: string | null, error: string } | null} */ this.job = null; // { at, trigger, total, done, failed, finishedAt, error }
    this.filledAt = null; // when the last fill that changed something finished (ms)
  }

  _symbols() {
    try {
      return (this.universe() || []).slice(0, this.max);
    } catch (_) {
      return [];
    }
  }

  _read(/** @type {string} */ symbol) {
    if (!this.market || typeof this.market.dailyKept !== "function") return null;
    try {
      return this.market.dailyKept(symbol);
    } catch (_) {
      return null;
    }
  }

  /** A stock's whole daily sessions from the saved copy (no request to Zerodha), or null. */
  days(/** @type {string} */ symbol) {
    const d = wholeDays(this._read(symbol), this.now());
    this.last.set(symbol, { to: d.length ? d[d.length - 1].date : "", sessions: d.length });
    return d.length ? d : null;
  }

  _known(/** @type {string} */ symbol) {
    if (!this.last.has(symbol)) {
      if (this.docs && this.index) return null; // remembered in the index or not filled yet: no file is opened to ask
      this.days(symbol);
    }
    return this.last.get(symbol);
  }

  _remember() {
    if (this.docs && this.index) this.docs.write(this.index, { at: new Date(this.now()).toISOString(), stocks: Object.fromEntries(this.last) });
  }

  running() {
    return Boolean(this.job && !this.job.finishedAt);
  }

  /** The universe's stocks whose saved bars do not reach `lastSession` (or that have none). */
  stale(/** @type {string} */ lastSession) {
    if (this.running()) return [];
    return this._symbols().filter((s) => {
      const k = this._known(s);
      return !k || !k.to || (lastSession && k.to < lastSession);
    });
  }

  status() {
    const syms = this._symbols();
    let kept = 0;
    let sessions = 0;
    let to = "";
    for (const s of syms) {
      const k = this.last.get(s);
      if (!k || !k.sessions) continue;
      kept += 1;
      sessions = Math.max(sessions, k.sessions);
      if (k.to > to) to = k.to;
    }
    return { stocks: syms.length, kept, sessions, to, membership: "today's list", running: this.running(), job: this.job ? { ...this.job } : null };
  }

  /** Fill, or top up, the saved daily bars of every stock that is behind. One stock at a time. */
  async fill(/** @type {{ trigger?: string, lastSession?: string }} */ { trigger = "itself", lastSession = "" } = {}) {
    if (this.running()) return this.status();
    const todo = this.stale(lastSession);
    this.job = { at: new Date(this.now()).toISOString(), trigger, total: todo.length, done: 0, failed: 0, finishedAt: null, error: "" };
    let changed = 0;
    try {
      for (const symbol of todo) {
        try {
          await this.market.daily(symbol);
          const before = this.last.get(symbol);
          this.days(symbol);
          const after = this.last.get(symbol);
          if (!before || !after || before.to !== after.to || before.sessions !== after.sessions) changed += 1;
        } catch (err) {
          this.job.failed += 1;
          if (err && err.code === "not_connected") {
            this.job.error = "Zerodha is not connected.";
            break;
          }
        }
        this.job.done += 1;
        if (this.job.done % 50 === 0) this._remember();
        if (this.gapMs) await pause(this.gapMs);
      }
    } finally {
      this.job.finishedAt = new Date(this.now()).toISOString();
      if (changed) this.filledAt = this.now();
      this._remember();
    }
    // stopped because Zerodha is not connected, or nothing at all could be read: a failure the supervisor shows and retries
    if (this.job.error || (this.job.failed && this.job.failed === this.job.total)) throw new Error(this.job.error || "No stock's daily history could be read from Zerodha.");
    this.log.log(`[${this.name}] ${this.job.done - this.job.failed} of ${this.job.total} stocks' daily bars brought up to date`);
    return this.status();
  }
}

module.exports = { LongHistory, wholeDays };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {NonNullable<ReturnType<LongHistory["_read"]>>} ReadOut */
/** @typedef {{ market: MarketService, universe: () => string[], now?: () => number, log?: Log, gapMs?: number, max?: number, docs?: FileDocs | null, index?: string, name?: string }} ConstructorArgs */
/** @typedef {NonNullable<ReturnType<LongHistory["status"]>>} StatusOut */
/** @typedef {{ date: string, o: number, h: number, l: number, c: number, v: number }} OutRow */
