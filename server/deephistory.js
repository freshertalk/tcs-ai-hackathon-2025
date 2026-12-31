"use strict";
// Older 5-minute bars of the NIFTY 100, for the set-up search only (28 December 2026) — docs/architecture/39-sniper-desk.md, 4d.
//
//   WHY    a small edge cannot be told from luck in one year. Five years hold five times the trading days, and more kinds of market
//   WHAT   for each stock of the one-year store (robot/history.js), its bars back to YEARS ago, one compressed record a stock on
//          the cold shelf. Never held in the server's memory: only the search, in its own process, reads them
//   HOW    from the owner's own Zerodha connection, 90 days a request, newest first; a stock is saved after every few requests, so
//          an interrupted download carries on where it stopped. Once a stock is complete it is only extended, from the one-year
//          store, without asking Zerodha again
//   LIMIT  today's NIFTY 100 is not the list of five years ago: stocks that fell out are missing, which flatters the past. Since
//          30 Dec 2026 the search reads a stock only on the days it was a member, or traded enough at that time (server/members.js),
//          which takes out today's members that were small then; it cannot bring back those that left. The forward test on paper
//          (market/proof.js) is there for that reason too
//
// It can be downloaded again, so it stays out of the backups. Reads the market only: no order, no AI.

const H = require("./robot/history");
const { idOf } = require("./widehistory");
const { onScaleOf } = require("./robot/rescale");

const SHELF = "deep_history";
const INDEX = "market/deep-history.json";
const DAY = 86400000;
const YEARS = 5;
const WINDOW_DAYS = 90;
const SAVE_WINDOWS = 5; // requests between two saves of one stock
const EXTEND_DAYS = 150; // the one-year store is copied over once this far behind it
const { num } = require("./figures");
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

class DeepHistory {
  /**
   * @param base     () → the one-year store (bars(symbol), record(symbol))     @param universe () → its symbols
   * @param hold     (now) → why a download must wait now, or ""
   */
  constructor(/** @type {ConstructorArgs} */ { docs, market, base, universe, hold = () => "", now = () => Date.now(), log = console, gapMs = 450 }) {
    this.docs = docs;
    this.market = market;
    this.base = base;
    this.universe = universe;
    this.hold = hold;
    this.now = now;
    this.log = log;
    this.gapMs = gapMs;
    /** @type {Job | null} */
    this.job = null;
    this.lastError = "";
    /** @type {Map<string, { n: number, at: number }>} */ this._tries = new Map();
  }

  _index() {
    if (!this._idx) /** @type {{ stocks: Record<string, Kept> }} */
      this._idx = this.docs.read(INDEX, null) || { stocks: {} };
    return this._idx;
  }
  running() {
    return Boolean(this.job && !this.job.finishedAt);
  }

  /** What is missing: older bars to download, or newer ones to copy from the one-year store. */
  needs() {
    const idx = this._index().stocks;
    const store = this.base();
    if (!store) return [];
    /** @type {{ symbol: string, mode: string }[]} */ const out = [];
    for (const s of this.universe()) {
      const r = store.record(s);
      if (!r || !r.from) continue; // the one-year store comes first
      const t = this._tries.get(s);
      if (t && this.now() - t.at < (t.n >= 3 ? 6 * 3600000 : 10 * 60000)) continue;
      const e = idx[s];
      if (!e || !e.done) out.push({ symbol: s, mode: "download" });
      else if (Date.parse(r.to) - Date.parse(e.to) > EXTEND_DAYS * DAY) out.push({ symbol: s, mode: "extend" });
    }
    return out;
  }

  status() {
    const idx = this._index().stocks;
    const rows = this.universe().map((/** @type {string} */ s) => idx[s]).filter(Boolean);
    return {
      wanted: this.universe().length,
      membership: "today's list", // LIMIT above
      stocks: rows.filter((r) => r.done).length,
      from: rows.map((r) => r.from).filter(Boolean).sort()[0] || null,
      sessions: rows.reduce((/** @type {number} */ a, r) => Math.max(a, r.sessions || 0), 0),
      kb: rows.reduce((/** @type {number} */ a, r) => a + (r.kb || 0), 0),
      running: this.running(),
      job: this.job ? { ...this.job } : null,
      error: this.lastError,
    };
  }

  /** Fill what is missing, one stock at a time; stops by itself when the owner's hours begin. Resolves with { stocks, left }. */
  sync(/** @type {{ trigger?: string }} */ { trigger = "itself" } = {}) {
    if (this.running()) return Promise.resolve({ busy: true });
    const todo = this.needs();
    this.job = { trigger, total: todo.length, done: 0, current: "", startedAt: new Date(this.now()).toISOString(), finishedAt: null, failed: 0 };
    return this._sync(todo).finally(() => {
      /** @type {Job} */ (this.job).finishedAt = new Date(this.now()).toISOString();
      /** @type {Job} */ (this.job).current = "";
    });
  }

  async _save(/** @type {string} */ symbol, /** @type {Bar[]} */ bars, /** @type {boolean} */ done) {
    const p = H.pack(bars);
    const sess = H.sessions(bars).size;
    await this.docs.coldPut(SHELF, idOf(symbol), { symbol, ...p, sessions: sess, done });
    this._index().stocks[symbol] = { from: p.from, to: p.to, sessions: sess, done, kb: Math.round((p.z.length * 0.75) / 1024) };
    this.docs.write(INDEX, this._index());
  }

  async _sync(/** @type {{ symbol: string, mode: string }[]} */ todo) {
    let saved = 0;
    for (const x of todo) {
      if (this.hold(this.now())) break;
      /** @type {Job} */ (this.job).current = x.symbol;
      try {
        const kept = await this.docs.coldGet(SHELF, idOf(x.symbol));
        // 30 Dec 2026: a split since the older bars were saved: they go on the scale of the one-year store first
        const recent = this.base().bars(x.symbol);
        let bars = H.merge(onScaleOf(kept && kept.symbol === x.symbol ? H.unpack(kept) : [], recent), recent, { keepDays: 0 });
        if (x.mode === "download") bars = await this._download(x.symbol, bars);
        else await this._save(x.symbol, bars, true);
        this._tries.delete(x.symbol);
        saved += 1;
      } catch (err) {
        this.lastError = `${x.symbol}: ${String(err && err.message ? err.message : err).slice(0, 80)}`;
        /** @type {Job} */ (this.job).failed += 1;
        const t = this._tries.get(x.symbol) || { n: 0 };
        this._tries.set(x.symbol, { n: t.n + 1, at: this.now() });
        if (err && (err.code === "not_connected" || err.code === "held")) break;
      }
      /** @type {Job} */ (this.job).done += 1;
    }
    if (saved) this.log.log(`[deep-history] ${saved} stock${saved === 1 ? "" : "s"} saved`);
    if (todo.length && !saved && /** @type {Job} */ (this.job).failed) throw new Error(`no stock could be read: ${this.lastError}`);
    return { stocks: saved, left: this.needs().length };
  }

  async _download(/** @type {string} */ symbol, /** @type {Bar[]} */ have) {
    const it = await this.market._instrument(symbol);
    const edge = this.now() - YEARS * 365.25 * DAY;
    let bars = have;
    let end = bars.length ? bars[0].t : this.now();
    let n = 0;
    while (end > edge) {
      const why = this.hold(this.now());
      if (why) {
        await this._save(symbol, bars, false);
        throw Object.assign(new Error(why), { code: "held" });
      }
      const start = Math.max(edge, end - WINDOW_DAYS * DAY);
      const raw = await this.market._call((k) => k.historical(it.t, "5minute", new Date(start), new Date(end)));
      /** @type {Bar[]} */ const got = [];
      for (const b of raw || []) {
        const t = H.msOf(b.t);
        if (num(t) && t < end && [b.o, b.h, b.l, b.c].every((x) => num(x) && x > 0)) got.push({ t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
      }
      if (!got.length) break; // before its listing
      bars = H.merge(got, bars, { keepDays: 0 });
      end = start;
      n += 1;
      if (n % SAVE_WINDOWS === 0) await this._save(symbol, bars, false);
      if (this.gapMs) await sleep(this.gapMs);
    }
    await this._save(symbol, bars, true);
    return bars;
  }
}

module.exports = { DeepHistory, SHELF, INDEX, YEARS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./robot/history").HistoryStore>} HistoryStore */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {{ docs: FileDocs, market: MarketService, base: () => HistoryStore, universe: () => string[], hold?: (t: number) => string, now?: () => number, log?: Log, gapMs?: number }} ConstructorArgs */
/** @typedef {NonNullable<ReturnType<DeepHistory["status"]>>} StatusOut */
/** @typedef {{ trigger: string, total: number, done: number, current: string, startedAt: string, finishedAt: string | null, failed: number }} Job */
/** @typedef {{ from: string, to: string, sessions: number, done: boolean, kb: number }} Kept */
