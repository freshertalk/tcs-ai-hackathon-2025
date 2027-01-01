"use strict";
// The warm tier (6 Dec 2026, real-time rebuild; switch "warmTier", OFF by default until it is measured on the server at 9:15).
//
// WHAT   Every stock of the screener universe (the NIFTY 500) streamed from Zerodha in "quote" mode at the lowest priority (the
//        planner parks it first if room is needed for positions, orders or pages), and for each one a row kept up to date tick by
//        tick: last price, change, the day's high/low, volume, Zerodha's own average traded price (the day's VWAP), the buy/sell
//        quantity balance, and the daily RSI(14) as it stands with the live price — computed STEP BY STEP (one subtraction and a
//        division per tick, from the last session's Wilder averages), never by re-reading history.
//        Rows that changed are gathered and sent once a second as one numbered "delta" (GET /api/admin/market/warm/stream); a
//        page that reconnects says its last number and gets what it missed, or a full snapshot. GET /api/admin/market/warm is
//        the snapshot. Every row carries the time of its last tick; a row with no tick in 60 s while the market is open is
//        marked stale and never shown as live.
//
// CORRECTNESS  The step-by-step readings equal the batch ones in market/indicators.js (test/warmtier.test.js checks it on random
//        series). The RSI is left out (null) when the stored closes do not reach the last session — a reading from an old series
//        would look right and be wrong. A bar for today stored while it was forming is dropped; the live price takes its place.
//
// It reads; it places nothing and asks no AI model.

const I = require("./market/indicators");

const IST = 5.5 * 3600 * 1000;
const { istDate, num, r2 } = require("./figures");
const MODEL = "warm-v1";

/* ------------------------------------------------------------------------------------------- step-by-step indicators */

/** Wilder RSI, one close at a time; `peek(price)` = the RSI if the next close were `price` (nothing kept). Equals I.rsi. */
class IncRsi {
  constructor(n = 14) {
    this.n = n;
    this.count = 0; // closes seen
    /** @type {number | null} */ this.prev = null;
    this.sumG = 0;
    this.sumL = 0;
    /** @type {number | null} */ this.ag = null;
    /** @type {number | null} */ this.al = null;
  }
  push(/** @type {number} */ close) {
    if (this.prev !== null) {
      const d = close - this.prev;
      const g = d > 0 ? d : 0;
      const l = d < 0 ? -d : 0;
      const k = this.count; // the change index (1-based)
      if (k <= this.n) {
        this.sumG += g;
        this.sumL += l;
        if (k === this.n) {
          this.ag = this.sumG / this.n;
          this.al = this.sumL / this.n;
        }
      } else {
        this.ag = (/** @type {number} */ (this.ag) * (this.n - 1) + g) / this.n;
        this.al = (/** @type {number} */ (this.al) * (this.n - 1) + l) / this.n;
      }
    }
    this.prev = close;
    this.count += 1;
    return this.value();
  }
  static _of(/** @type {number | null} */ ag, /** @type {number | null} */ al) {
    if (ag === null || al === null) return null;
    if (al === 0) return ag === 0 ? 50 : 100;
    return 100 - 100 / (1 + ag / al);
  }
  value() {
    return IncRsi._of(this.ag, this.al);
  }
  peek(/** @type {number} */ price) {
    if (this.prev === null) return null;
    const d = price - this.prev;
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    const k = this.count;
    if (k < this.n) return null;
    if (k === this.n) return IncRsi._of((this.sumG + g) / this.n, (this.sumL + l) / this.n);
    return IncRsi._of((/** @type {number} */ (this.ag) * (this.n - 1) + g) / this.n, (/** @type {number} */ (this.al) * (this.n - 1) + l) / this.n);
  }
}

/** EMA seeded by the simple average of the first n values, as I.ema. */
class IncEma {
  constructor(/** @type {number} */ n) {
    this.n = n;
    this.k = 2 / (n + 1);
    this.count = 0;
    this.sum = 0;
    /** @type {number | null} */ this.v = null;
  }
  push(/** @type {number} */ x) {
    this.count += 1;
    if (this.count < this.n) this.sum += x;
    else if (this.count === this.n) this.v = (this.sum + x) / this.n;
    else this.v = x * this.k + /** @type {number} */ (this.v) * (1 - this.k);
    return this.v;
  }
  peek(/** @type {number} */ x) {
    if (this.count + 1 < this.n) return null;
    if (this.count + 1 === this.n) return (this.sum + x) / this.n;
    return x * this.k + /** @type {number} */ (this.v) * (1 - this.k);
  }
}

/** ATR (Wilder over true ranges from the second candle), as I.atr. */
class IncAtr {
  constructor(n = 14) {
    this.n = n;
    this.count = 0;
    /** @type {number | null} */ this.prevClose = null;
    this.sum = 0;
    /** @type {number | null} */ this.v = null;
  }
  push(/** @type {{ h: number, l: number, c: number }} */ c) {
    const tr = this.prevClose === null ? c.h - c.l : Math.max(c.h - c.l, Math.abs(c.h - this.prevClose), Math.abs(c.l - this.prevClose));
    if (this.count >= 1) {
      const k = this.count; // index of this true range (from 1)
      if (k < this.n) this.sum += tr;
      else if (k === this.n) this.v = (this.sum + tr) / this.n;
      else this.v = (/** @type {number} */ (this.v) * (this.n - 1) + tr) / this.n;
    }
    this.prevClose = c.c;
    this.count += 1;
    return this.v;
  }
}

/** Running VWAP from candles (typical price × volume), as I.vwap. */
class IncVwap {
  constructor() {
    this.pv = 0;
    this.vol = 0;
  }
  push(/** @type {{ h: number, l: number, c: number, v: number }} */ c) {
    this.pv += ((c.h + c.l + c.c) / 3) * c.v;
    this.vol += c.v;
    return this.vol ? this.pv / this.vol : null;
  }
}

/* ------------------------------------------------------------------------------------------- the tier */

class WarmTier {
  constructor(/** @type {ConstructorArgs} */ { market, flags = null, metrics = null, now = () => Date.now(), log = console, isTradingDay = () => true, everyMs = 1000, staleMs = 60000, keep = 120 } = /** @type {ConstructorArgs} */ ({})) {
    this.market = market;
    this.flags = flags;
    this.metrics = metrics;
    this.now = now;
    this.log = log;
    this.isTradingDay = isTradingDay;
    this.everyMs = everyMs;
    this.staleMs = staleMs;
    this.keep = keep;
    /** @type {Map<string, WarmRow>} */ this.rows = new Map(); // symbol → row
    /** @type {Map<string, SeriesRsi>} */ this.rsi = new Map(); // symbol → IncRsi seeded to the last session
    /** @type {Map<number, string>} */ this.byToken = new Map(); // token → symbol
    /** @type {Set<string>} */ this.dirty = new Set();
    this.seq = 0;
    /** @type {Delta[]} */ this.ring = []; // [{ seq, at, rows }]
    /** @type {Set<(delta: Delta) => void>} */ this.clients = new Set(); // (delta) => void
    this.state = "off";
    this.note = "";
    /** @type {ReturnType<typeof setInterval> | null} */ this._timer = null;
    this._onTick = (/** @type {Tick} */ t) => this._tick(t);
  }

  _on() {
    return Boolean(this.flags && this.flags.on("warmTier"));
  }

  /** Subscribe the universe and start the once-a-second deltas. Returns a short status. */
  async start(/** @type {{ index?: string, period?: number }} */ { index = "nifty500", period = 14 } = {}) {
    if (this._timer) return this.status();
    if (!this._on()) {
      this.state = "off";
      this.note = "switched off";
      return this.status();
    }
    const m = this.market;
    if (!m || !m.ticker || m.mode() !== "kite") {
      this.state = "waiting";
      this.note = "needs the Zerodha connection";
      return this.status();
    }
    await m.instruments();
    const symbols = m.indexList && m.indexList.has(index) ? m.indexList.list(index) : Object.keys((m.universe && m.universe._load())?.symbols || {});
    const stored = (m.universe && m.universe._load && m.universe._load().symbols) || {};
    const today = istDate(this.now());
    // the last session before today: a stored series must reach it, or its RSI would look right and be wrong
    let lastSession = null;
    for (let i = 1, t = this.now() - 86400000; i <= 20; i += 1, t -= 86400000) {
      if (this.isTradingDay(istDate(t))) {
        lastSession = istDate(t);
        break;
      }
    }
    for (const s of symbols) {
      const t = m._token(s);
      if (!t) continue;
      this.byToken.set(t, s);
      // the RSI starts from the stored daily closes up to the last session (today's bar, if stored, is left for the live price)
      const rec = stored[s];
      if (rec && Array.isArray(rec.c) && rec.c.length > period + 1 && rec.d) {
        // today's bar, if stored while it was forming, is dropped: the live price takes its place
        const base = rec.d >= today ? rec.c.slice(0, -1) : rec.c;
        const inc = /** @type {SeriesRsi} */ (new IncRsi(period));
        for (const c of base) inc.push(c);
        inc.asOf = rec.d >= today ? lastSession : rec.d === lastSession ? rec.d : null; // null: the series is behind — no RSI
        this.rsi.set(s, inc);
      }
    }
    m.ticker.on("tick", this._onTick);
    m.ticker.subscribe([...this.byToken.keys()], { mode: "quote", priority: "universe" });
    this._timer = setInterval(() => this._flush(), this.everyMs);
    if (this._timer.unref) this._timer.unref();
    this.state = "on";
    this.note = `${this.byToken.size} stocks streamed`;
    this.log.log(`[warm tier] ${this.note}`);
    return this.status();
  }

  stop() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
    if (this.market && this.market.ticker && this.byToken.size) {
      this.market.ticker.off("tick", this._onTick);
      this.market.ticker.unsubscribe([...this.byToken.keys()], { mode: "quote", priority: "universe" });
    }
    this.byToken.clear();
    this.state = "off";
  }

  _tick(/** @type {Tick} */ t) {
    const s = this.byToken.get(t.token);
    if (!s || !num(t.last) || t.last <= 0) return;
    const a = this.now();
    /** @type {WarmRow} */ const row = this.rows.get(s) || { symbol: s };
    row.last = t.last;
    if (num(t.prevClose) && t.prevClose > 0) row.changePct = r2(((t.last - t.prevClose) / t.prevClose) * 100);
    if (num(t.high) && t.high > 0) row.high = t.high;
    if (num(t.low) && t.low > 0) row.low = t.low;
    if (num(t.volume)) row.volume = t.volume;
    if (num(t.avgPrice) && t.avgPrice > 0) {
      row.vwap = t.avgPrice;
      row.vsVwapPct = r2(((t.last - t.avgPrice) / t.avgPrice) * 100);
    }
    if (num(t.buyQty) && num(t.sellQty) && t.buyQty + t.sellQty > 0) row.buyShare = r2((t.buyQty / (t.buyQty + t.sellQty)) * 100);
    const inc = this.rsi.get(s);
    row.rsi = inc && inc.asOf ? r2(inc.peek(t.last)) : null;
    row.at = a;
    this.rows.set(s, row);
    this.dirty.add(s);
    if (this.metrics) this.metrics.inc("warm.ticks");
  }

  _flush() {
    if (!this.dirty.size) return null;
    const a = this.now();
    const rows = /** @type {WarmRow[]} */ ([...this.dirty].map((s) => ({ ...this.rows.get(s) })));
    this.dirty.clear();
    const delta = { seq: ++this.seq, at: a, model: MODEL, rows };
    this.ring.push(delta);
    if (this.ring.length > this.keep) this.ring.splice(0, this.ring.length - this.keep);
    for (const fn of this.clients) {
      try {
        fn(delta);
      } catch (_) {
        this.clients.delete(fn);
      }
    }
    if (this.metrics) this.metrics.observe("warm.delta_rows", rows.length);
    return delta;
  }

  /** The whole board now: every row with its own time; rows without a tick for `staleMs` are marked stale. */
  snapshot() {
    const a = this.now();
    const rows = [...this.rows.values()].map((r) => ({ ...r, stale: a - /** @type {number} */ (r.at) > this.staleMs }));
    return { seq: this.seq, asOf: a, model: MODEL, state: this.state, rows };
  }

  /** Deltas after `seq`, or null when they are no longer kept (send a snapshot instead). */
  since(/** @type {number} */ seq) {
    const n = Number(seq) || 0;
    if (n > this.seq) return null;
    const oldest = this.ring.length ? this.ring[0].seq : this.seq + 1;
    if (n + 1 < oldest) return null;
    return this.ring.filter((d) => d.seq > n);
  }

  watch(/** @type {(delta: Delta) => void} */ fn) {
    this.clients.add(fn);
    return () => this.clients.delete(fn);
  }

  status() {
    return { on: this._on(), state: this.state, note: this.note, stocks: this.byToken.size, rows: this.rows.size, seq: this.seq, clients: this.clients.size, model: MODEL };
  }
}

module.exports = { WarmTier, IncRsi, IncEma, IncAtr, IncVwap, MODEL, batch: I };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./flags").Flags>} Flags */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./metrics").Metrics>} Metrics */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ market: MarketService, flags?: Flags | null, metrics?: Metrics | null, now?: () => number, log?: Log, isTradingDay?: (d: string) => boolean, everyMs?: number, staleMs?: number, keep?: number }} ConstructorArgs */
/** @typedef {{ token: number, last?: number, prevClose?: number, high?: number, low?: number, volume?: number, avgPrice?: number, buyQty?: number, sellQty?: number }} Tick */
/** @typedef {{ symbol: string, last?: number, changePct?: number | null, high?: number, low?: number, volume?: number, vwap?: number, vsVwapPct?: number | null, buyShare?: number | null, rsi?: number | null, at?: number }} WarmRow */
/** @typedef {{ seq: number, at: number, model: string, rows: WarmRow[] }} Delta */
/** @typedef {IncRsi & { asOf?: string | null }} SeriesRsi an RSI and the day its series reaches */
