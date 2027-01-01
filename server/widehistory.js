"use strict";
// The NIFTY 500 history (4 December 2026, the owner: "automatically download historical data of all NSE 500 stocks over the
// period of time and save in the website database … DrishtiAI learns from it"). The one-year store (robot/history.js) holds
// the NIFTY 100 only, and holds it in memory. This is a NEW store beside it, which leaves that one exactly as it is:
//
//   WHAT     the 5-minute bars of every NIFTY 500 stock that the NIFTY 100 store does not already keep (about 400 stocks),
//            a year on the first download and growing from there to about two years.
//   WHERE    in the DATABASE, on the "cold" shelf (docs.coldPut: one compressed record per stock, read one at a time when
//            something needs it and never held in memory). A small index (market/wide-history.json) says what is stored
//            and how far it reaches, so that asking "what is missing?" reads no bars.
//   WHEN     by itself, every evening outside market hours, as one of the automation supervisor's duties (app.js), while
//            Zerodha is connected: one request a stock on a normal day. The first download is about five requests a stock
//            and takes roughly half an hour; a stock is saved as soon as it is read, so a download that is interrupted
//            (a restart, Zerodha not reachable) carries on where it stopped.
//   READ     `bars(symbol)` answers for all 500: from the NIFTY 100 store for its stocks, from this shelf for the rest.
//   GAPS     a stock that was away for a while (the server was off, Zerodha was not connected) is read again from two days
//            before its last stored bar, not only the last ten days, so no hole is left behind.
//   SPLITS   after a split or a bonus the older bars are put on the new scale, and the stock is read from the start again, a few a
//            day (30 Dec 2026, robot/rescale.js).
//
// The bars come from the owner's own Zerodha connection; nothing is scraped. It reads the market only: no order, no AI.

const H = require("./robot/history");
const { align, noteOf, jumpsOf } = require("./robot/rescale");

const SHELF = "wide_history";
const INDEX = "market/wide-history.json";
const DAY = 86400000;
const KEEP_DAYS = 800; // about two years: the store grows to this from the first year
const YEAR_DAYS = H.YEAR_DAYS; // how far back the first download reaches
const WINDOW_DAYS = 90; // bars read per request (Zerodha allows 100 days of 5-minute bars)
const TOPUP_DAYS = 10;
const SAVE_EVERY = 20; // the index is written after this many stocks, and at the end
const { num } = require("./figures");
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** A stock's record id on the shelf: letters, digits, ".", "_" and "-" only ("M&M" → "M_26M"). */
function idOf(/** @type {string} */ symbol) {
  const s = String(symbol || "").replace(/[^A-Za-z0-9.-]/g, (c) => `_${c.charCodeAt(0).toString(16)}`);
  return (/^[A-Za-z0-9]/.test(s) ? s : `x${s}`).slice(0, 60);
}

class WideHistory {
  /**
   * @param docs      the store: read / write (the index) and coldPut / coldGet (the bars)
   * @param market    the MarketService: instruments(), _instrument(symbol), _call(fn) — reads only
   * @param universe  () → the NIFTY 500's symbols
   * @param base      () → the NIFTY 100 store (robot/history.js HistoryStore) or null
   * @param baseSymbols () → the symbols that store keeps
   */
  constructor(/** @type {ConstructorArgs} */ { docs, market, universe, base = () => null, baseSymbols = () => [], now = () => Date.now(), log = console, gapMs = 450, isTradingDay = null, shelf = SHELF, index = INDEX, name = "wide-history", splits = true }) {
    this.shelf = shelf;
    this.index = index;
    this.name = name;
    this.splits = splits; // 30 Dec 2026: the indices' bars are a second copy of this store (index-history.js)
    this.isTradingDay = isTradingDay; // 30 Dec 2026: the exchange calendar (app.js sets it), as the NIFTY 100 store has: a holiday is no session to read 400 stocks for
    this.docs = docs;
    this.market = market;
    this.universe = universe;
    this.base = base;
    this.baseSymbols = baseSymbols;
    this.now = now;
    this.log = log;
    this.gapMs = gapMs;
    /** @type {Job | null} */ this.job = null;
    this.lastError = "";
    this.filledAt = null; // when the last run that saved something finished (ms)
    /** @type {Map<string, { n: number, at: number }>} */ this._tries = new Map(); // symbol → { n, at }
    /** @type {Map<string, unknown>} */ this._unknown = new Map(); // symbol → the date Zerodha's list did not have it: not asked again that day
    this._idx = null;
  }

  _index() {
    if (!this._idx) {
      const saved = this.docs && typeof this.docs.read === "function" ? this.docs.read(this.index, null) : null;
      this._idx = saved && saved.stocks && typeof saved.stocks === "object" ? saved : { stocks: {} };
    }
    return this._idx;
  }

  _saveIndex() {
    if (this.docs && typeof this.docs.write === "function") this.docs.write(this.index, this._index());
  }

  _all() {
    try {
      return [...new Set((this.universe() || []).map((s) => String(s || "").toUpperCase()).filter(Boolean))];
    } catch (_) {
      return [];
    }
  }

  _baseSet() {
    try {
      return new Set(this.baseSymbols() || []);
    } catch (_) {
      return new Set();
    }
  }

  /** The stocks this store keeps itself: the NIFTY 500 without those the NIFTY 100 store already has. */
  own() {
    const base = this._baseSet();
    return this._all().filter((s) => !base.has(s));
  }

  /** A stock's 5-minute bars, oldest first: from the NIFTY 100 store for its stocks, from the shelf for the rest. */
  async bars(/** @type {string} */ symbol) {
    const sym = String(symbol || "").toUpperCase();
    if (this._baseSet().has(sym)) {
      const b = this.base();
      return b && typeof b.bars === "function" ? b.bars(sym) : [];
    }
    if (!this.docs || typeof this.docs.coldGet !== "function") return [];
    const rec = await this.docs.coldGet(this.shelf, idOf(sym));
    return rec && rec.symbol === sym ? H.unpack(rec) : [];
  }

  /** Nights with a move over 25% that no split or bonus explains: [{ date, pct }]. A learner leaves these sessions out. */
  async breaks(/** @type {string} */ symbol) {
    const sym = String(symbol || "").toUpperCase();
    if (this._baseSet().has(sym)) {
      const b = this.base();
      return b && typeof b.breaks === "function" ? b.breaks(sym) : [];
    }
    const e = this.entry(sym);
    if (!e) return [];
    return (e.jumps || jumpsOf(await this.bars(sym))).map((/** @type {Jump} */ j) => ({ date: j.date, pct: j.pct }));
  }

  /** What the index says about one stock: { from, to, n, sessions, asOf } or null. */
  entry(/** @type {string} */ symbol) {
    return this._index().stocks[String(symbol || "").toUpperCase()] || null;
  }

  _deepEdge() {
    return H.dateOf(Date.parse(`${H.dateOf(this.now() - YEAR_DAYS * DAY)}T00:00:00Z`) + 20 * DAY);
  }

  /** The stocks that still need reading, with how (a year, or a top-up). Reads the index only. */
  needs() {
    const idx = this._index().stocks;
    const expected = H.expectedSession(this.now(), this.isTradingDay);
    const deepEdge = this._deepEdge();
    /** @type {{ symbol: string, mode: string }[]} */ const out = [];
    const own = this.own();
    const again = new Set(H.againNow(own.filter((s) => idx[s]).map((s) => ({ symbol: s, ...idx[s] })), H.dateOf(this.now())).map((r) => r.symbol));
    for (const s of own) {
      const r = idx[s];
      if (this._unknown.get(s) === H.dateOf(this.now())) continue;
      const t = this._tries.get(s);
      if (t && t.n >= 3 && this.now() - t.at < 60 * 60000) continue;
      if (t && this.now() - t.at < 10 * 60000) continue;
      if (!r) out.push({ symbol: s, mode: "year" });
      else if (r.from > deepEdge && !r.shallow) out.push({ symbol: s, mode: "year" });
      else if (!r.asOf || r.asOf < expected) out.push({ symbol: s, mode: "topup" });
      else if (again.has(s)) out.push({ symbol: s, mode: "again" });
    }
    return out;
  }

  running() {
    return Boolean(this.job && !this.job.finishedAt);
  }

  /** What is stored and how far it reaches (from the index; no bars are read). */
  status() {
    const idx = this._index().stocks;
    const own = this.own();
    const expected = H.expectedSession(this.now(), this.isTradingDay);
    const rows = own.map((s) => idx[s]).filter(Boolean);
    const current = rows.filter((r) => r.asOf && r.asOf >= expected).length;
    let base = 0;
    try {
      const b = this.base();
      base = b && typeof b.status === "function" ? b.status().stocks || 0 : 0;
    } catch (_) {
      base = 0;
    }
    return {
      universe: this._all().length,
      own: own.length,
      stocks: rows.length,
      base, // kept by the NIFTY 100 store
      current,
      sessions: rows.length ? Math.max(...rows.map((r) => r.sessions || 0)) : 0,
      bars: rows.reduce((a, r) => a + (r.n || 0), 0),
      kb: rows.reduce((a, r) => a + (r.kb || 0), 0),
      from: rows.length ? rows.map((r) => r.from).filter(Boolean).sort()[0] : null,
      to: rows.length ? rows.map((r) => r.to).filter(Boolean).sort().pop() : null,
      asOf: expected,
      complete: own.length > 0 && rows.length === own.length && current === own.length,
      membership: "today's list", // the learners measure every past day on the stocks that are in the index now (market/indexlist.js membersOn)
      again: rows.filter((r) => r.again).length, // waiting to be read from the start again (a split, a bonus, a jump)
      jumps: rows.reduce((a, r) => a + (r.jumps ? r.jumps.length : 0), 0),
      running: this.running(),
      job: this.job ? { ...this.job } : null,
      error: this.lastError,
    };
  }

  async _read(/** @type {string} */ symbol, /** @type {number} */ from, /** @type {number} */ to) {
    const it = await this.market._instrument(symbol);
    /** @type {Bar[]} */ const out = [];
    for (let end = to; end > from; end -= WINDOW_DAYS * DAY) {
      const start = Math.max(from, end - WINDOW_DAYS * DAY);
      const raw = await this.market._call((k) => k.historical(it.t, "5minute", new Date(start), new Date(end)));
      for (const b of raw || []) {
        const t = H.msOf(b.t);
        if (num(t) && [b.o, b.h, b.l, b.c].every((x) => num(x) && x > 0)) out.push({ t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
      }
      if (this.gapMs && end - WINDOW_DAYS * DAY > from) await sleep(this.gapMs);
    }
    return out;
  }

  /**
   * Read what is missing for every stock that needs it and save each stock as soon as it is read. One run at a time.
   * Resolves with { stocks, failed } when done; rejects when Zerodha is not connected or nothing at all could be read.
   */
  sync(/** @type {{ trigger?: string, max?: number }} */ { trigger = "itself", max = Infinity } = {}) {
    if (!this.market) return Promise.reject(new Error("The history needs the market connection."));
    if (this.running()) return Promise.resolve({ busy: true });
    const todo = this.needs().slice(0, max);
    this.job = { trigger, total: todo.length, done: 0, current: "", error: "", startedAt: new Date(this.now()).toISOString(), finishedAt: null, failed: 0 };
    return this._sync(todo).finally(() => {
      /** @type {Job} */ (this.job).finishedAt = new Date(this.now()).toISOString();
      /** @type {Job} */ (this.job).current = "";
    });
  }

  async _sync(/** @type {Need[]} */ todo) {
    if (typeof this.market.instruments === "function") await this.market.instruments();
    const now = this.now();
    const expected = H.expectedSession(now, this.isTradingDay);
    const deepEdge = this._deepEdge();
    const idx = this._index().stocks;
    /** @type {{ symbol: string, error: string }[]} */ const failed = [];
    let saved = 0;
    let unsaved = 0;
    for (const x of todo) {
      /** @type {Job} */ (this.job).current = x.symbol;
      try {
        const id = idOf(x.symbol);
        const kept = await this.docs.coldGet(this.shelf, id);
        const old = kept && kept.symbol === x.symbol ? H.unpack(kept) : [];
        // a record the index had lost (a restart before the index was saved) is topped up, not downloaded again
        const deep = old.length > 0 && (kept.from <= deepEdge || kept.shallow);
        const year = x.mode === "again" || (x.mode === "year" && !deep);
        const lastT = old.length ? old[old.length - 1].t : 0;
        const from = year || !lastT ? now - YEAR_DAYS * DAY : Math.max(now - YEAR_DAYS * DAY, Math.min(now - TOPUP_DAYS * DAY, lastT - 2 * DAY));
        const fresh = await this._read(x.symbol, from, now);
        if (!fresh.length && x.mode === "again") throw new Error("Zerodha gave no bars");
        // an index has no split, and India VIX does move by a quarter in a night
        const same = !this.splits ? { bars: old, ratio: 1, again: "" } : await align(old, fresh, { dayClose: (/** @type {string} */ date) => H.dayClose(this.market, x.symbol, date) });
        if (same.ratio !== 1) this.log.log(`[${this.name}] ${x.symbol} is on a new scale (× ${Math.round(same.ratio * 1e4) / 1e4}): the older bars follow`);
        const bars = H.merge(same.bars, fresh, { keepDays: KEEP_DAYS, now });
        const note = !this.splits ? {} : noteOf(kept && kept.symbol === x.symbol ? kept : null, bars, { again: same.again, ratio: same.ratio, full: year || !lastT, today: H.dateOf(now) });
        const sess = H.sessions(bars);
        const p = H.pack(bars);
        // a stock that only has a short history (a recent listing) is not asked for a year again
        const shallow = Boolean((kept && kept.shallow) || (year && fresh.length > 0 && /** @type {string} */ (p.from) > deepEdge));
        const at = new Date(now).toISOString();
        await this.docs.coldPut(this.shelf, id, { symbol: x.symbol, ...p, sessions: sess.size, asOf: expected, shallow, at, ...note });
        idx[x.symbol] = { from: p.from, to: p.to, n: p.n, sessions: sess.size, asOf: expected, shallow, kb: Math.round((p.z.length * 0.75) / 1024), at, ...note };
        this._tries.delete(x.symbol);
        saved += 1;
        unsaved += 1;
        if (unsaved >= SAVE_EVERY) {
          this._saveIndex();
          unsaved = 0;
        }
      } catch (err) {
        const t = this._tries.get(x.symbol) || { n: 0, at: 0 };
        this._tries.set(x.symbol, { n: t.n + 1, at: this.now() });
        if (err && err.code === "unknown_symbol") this._unknown.set(x.symbol, H.dateOf(this.now()));
        const msg = String(err && err.message ? err.message : err).slice(0, 80);
        failed.push({ symbol: x.symbol, error: msg });
        /** @type {Job} */ (this.job).failed += 1;
        this.lastError = `${x.symbol}: ${msg}`;
        if (err && err.code === "not_connected") {
          /** @type {Job} */ (this.job).error = "Zerodha is not connected.";
          break;
        }
      }
      /** @type {Job} */ (this.job).done += 1;
      if (this.gapMs) await sleep(this.gapMs);
    }
    if (unsaved) this._saveIndex();
    if (!failed.length) this.lastError = "";
    if (saved) {
      this.filledAt = this.now();
      this.log.log(`[${this.name}] ${saved} stock${saved === 1 ? "" : "s"} saved${failed.length ? `, ${failed.length} failed` : ""}`);
    }
    if (/** @type {Job} */ (this.job).error || (todo.length && saved === 0)) throw new Error(/** @type {Job} */ (this.job).error || "No stock's 5-minute history could be read from Zerodha.");
    return { stocks: saved, failed };
  }
}

module.exports = { WideHistory, idOf, SHELF, INDEX, KEEP_DAYS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {{ docs: FileDocs, market: MarketService, universe: () => string[], base?: () => BaseStore | null, baseSymbols?: () => string[], now?: () => number, log?: Log, gapMs?: number, isTradingDay?: ((date: string) => boolean) | null, shelf?: string, index?: string, name?: string, splits?: boolean }} ConstructorArgs */
/** @typedef {NonNullable<ReturnType<WideHistory["needs"]>>[number]} Need */
/** @typedef {{ bars?: (symbol: string) => Bar[] | Promise<Bar[]>, breaks?: (symbol: string) => Jump[] | Promise<Jump[]>, status?: () => { stocks?: number } }} BaseStore what is read of the NIFTY 100 store */
/** @typedef {{ date: string, pct: number }} Jump */
/** @typedef {{ trigger: string, total: number, done: number, current: string, error: string, startedAt: string, finishedAt: string | null, failed: number }} Job */
