"use strict";
// The Watchlist page's figures (29 Nov 2026): for every stock on the open watchlist — its name, Zerodha's quote, the daily
// reading (the desk's own technical score, RSI, 52-week range), NSE's delivery figures and the near future's open interest.
// Reads only. Nothing is invented: a figure that cannot be read is null and the page shows a dash.
//
// The daily reading is kept 60 seconds a stock (it walks years of candles); the quote and the open interest are read each time
// (the quote is shared for 2.5 s inside the market service, the futures here for 3 s). Prices on the page move tick by tick on
// the live stream; this feed brings what the stream does not carry.

const { summarize } = require("./market/analyze");

const SLOW_MS = 60000;
const FUT_MS = 3000;
const num = (x) => typeof x === "number" && Number.isFinite(x);
const r2 = (x) => (num(x) ? Math.round(x * 100) / 100 : null);

class WatchBoard {
  constructor({ market, delivery = null, now = () => Date.now() }) {
    this.market = market;
    this.delivery = delivery;
    this.now = now;
    this._slow = new Map();
    this._fut = null;
  }

  async _names() {
    try {
      return new Map((await this.market.instruments()).map((x) => [x.s, x.n]));
    } catch (_) {
      return new Map();
    }
  }

  async _daily(symbol, index) {
    const hit = this._slow.get(symbol);
    const now = this.now();
    if (hit && now - hit.at < SLOW_MS) return hit.out;
    const d = await this.market.daily(symbol);
    const c = d.candles || [];
    const year = c.slice(-252);
    const before = c.slice(-21, -1).map((x) => x.v).filter(num);
    const s = summarize(c, { index });
    const out = {
      asOf: c.length ? String(c[c.length - 1].t).slice(0, 10) : null,
      lastClose: c.length ? c[c.length - 1].c : null,
      prevClose: c.length > 1 ? c[c.length - 2].c : null,
      high52: year.length ? r2(Math.max(...year.map((x) => x.h))) : null,
      low52: year.length ? r2(Math.min(...year.map((x) => x.l))) : null,
      avgVolume: before.length ? Math.round(before.reduce((a, b) => a + b, 0) / before.length) : null,
      score: s.enoughData ? s.score : null,
      label: s.enoughData ? s.label : null,
      rsi: s.enoughData ? r2(s.rsi14) : null,
      setups: s.enoughData ? s.triggered.map((t) => t.name) : [],
      warnings: s.enoughData ? s.bearishToday : [],
    };
    if (this._slow.size > 200) this._slow.clear();
    this._slow.set(symbol, { at: now, out });
    return out;
  }

  /** The near-month future of each stock that has one: open interest now, and the contract's name. */
  async _futures(symbols) {
    if (this.market.mode() !== "kite") return {};
    const now = this.now();
    const key = symbols.join(",");
    if (this._fut && this._fut.key === key && now - this._fut.at < FUT_MS) return this._fut.out;
    const today = new Date(now + 5.5 * 3600000).toISOString().slice(0, 10);
    const near = new Map();
    const wanted = new Set(symbols);
    for (const x of await this.market.derivatives()) {
      if (x.y !== "FUT" || x.e < today || !wanted.has(x.n)) continue;
      const cur = near.get(x.n);
      if (!cur || x.e < cur.e) near.set(x.n, x);
    }
    const list = [...near.values()];
    const out = {};
    if (list.length) {
      const raw = await this.market._call((k) => k.quotes(list.map((x) => `NFO:${x.s}`)));
      for (const x of list) {
        const q = raw[`NFO:${x.s}`];
        if (q && num(q.oi)) out[x.n] = { oi: q.oi, oiHigh: num(q.oiHigh) ? q.oiHigh : null, oiLow: num(q.oiLow) ? q.oiLow : null, future: x.s, expiry: x.e };
      }
    }
    this._fut = { key, at: now, out };
    return out;
  }

  _delivery(symbol) {
    if (!this.delivery || this.market.mode() !== "kite") return null;
    try {
      const d = this.delivery.forSymbol(symbol);
      if (!d || !d.available) return null;
      return { date: d.last.date, qty: d.last.delivQty, pct: d.last.delivPct, avgPct: d.avgDelivPct ?? null, word: d.reading ? d.reading.word : null };
    } catch (_) {
      return null;
    }
  }

  _build(symbol, setup) {
    try {
      const t = setup && setup.forStock(symbol);
      const b = t && (t.live || t.prev);
      return b ? { kind: b.kind, oiChangePct: b.oiChangePct ?? null, live: Boolean(t.live) } : null;
    } catch (_) {
      return null;
    }
  }

  async view({ setup = null } = {}) {
    const symbols = this.market.watchlist();
    const failed = {};
    const tried = async (part, read, fallback) => {
      try {
        return await read();
      } catch (err) {
        failed[part] = (err && err.message) || "could not be read";
        return fallback;
      }
    };
    const names = await this._names();
    const quotes = symbols.length ? (await tried("quotes", () => this.market.quotes(symbols), { quotes: {} })).quotes : {};
    const index = symbols.length ? await tried("index", () => this.market.index(), null) : null;
    const futures = symbols.length ? await tried("openInterest", () => this._futures(symbols), {}) : {};
    const rows = [];
    for (const symbol of symbols) {
      let daily = null;
      try {
        daily = await this._daily(symbol, index);
      } catch (_) {
        daily = null;
      }
      rows.push({ symbol, name: names.get(symbol) || "", quote: quotes[symbol] || null, daily, delivery: this._delivery(symbol), future: futures[symbol] || null, build: this._build(symbol, setup) });
    }
    return { at: new Date(this.now()).toISOString(), mode: this.market.mode(), rows, failed };
  }
}

module.exports = { WatchBoard };
