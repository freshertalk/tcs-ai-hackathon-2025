"use strict";
// Chat Trade · the paper book (docs/architecture/28-chat-trade.md, section 8). While the Trading switch is OFF the same chat
// flow runs here: orders, fills, positions and margin are SIMULATED at live prices, and nothing reaches Zerodha.
//
// Fills: a MARKET order at the best offer (buy) or bid (sell), else the last price; a LIMIT order at once when the market is
// already at or through its price, otherwise when the last price reaches it; SL and SL-M when the last price crosses the
// trigger. Intraday rules: a new day starts flat (anything left open is closed at its last price first).
// The shapes match what the trading service returns, so the chat engine treats both books alike.

const IST = 5.5 * 3600000;
const DOC = "chattrade/paper.json";
const { istDate, round2: r2 } = require("../figures");
const OPEN = new Set(["OPEN", "TRIGGER PENDING"]);

class PaperError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "paper_refused", /** @type {number} */ status = 422) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

class PaperBook {
  /**
   * @param quotes    async (symbols) → { SYMBOL: { last, depth, upperCircuit, lowerCircuit } }
   * @param leverage  async (symbol) → the stock's MIS leverage (Zerodha's list), or null
   * @param capital   () → the paper account's margin in rupees
   * @param onUpdate  (update) → called on every order change, like Zerodha's order stream
   */
  constructor(/** @type {ConstructorArgs} */ { docs, quotes, leverage = async () => null, capital = () => 500000, now = () => Date.now(), onUpdate = () => {} }) {
    this.docs = docs;
    this.quotes = quotes;
    this.leverage = leverage;
    this.capital = capital;
    this.now = now;
    this.onUpdate = onUpdate;
    /** @type {Book | null} */ this.s = (docs && docs.read(DOC, null)) || null;
  }

  async _day() {
    const day = istDate(this.now());
    if (this.s && this.s.day === day) return this.s;
    // a new day: the intraday book of an earlier day is closed at its last price, then the day starts flat
    const prev = this.s;
    const carried = prev ? Object.values(prev.pos || {}).filter((p) => p.qty !== 0) : [];
    this.s = { day, seq: prev ? prev.seq : 0, orders: [], pos: {}, realised: 0, closedOvernight: carried.map((p) => ({ symbol: p.symbol, qty: p.qty, at: p.last || p.avg })) };
    this._save();
    return this.s;
  }

  _save() {
    if (this.docs) this.docs.write(DOC, this.s);
  }

  async _quote(/** @type {string} */ symbol) {
    const q = (await this.quotes([symbol]))[symbol];
    if (!q || !(q.last > 0)) throw new PaperError(`No live price for ${symbol} just now, so the simulated order cannot be filled. Try again in a moment.`, "no_price", 503);
    return q;
  }

  _shape(/** @type {PaperOrder} */ o) {
    return { id: o.id, parentId: null, status: o.status, message: o.message || "", variety: o.variety, exchange: "NSE", symbol: o.symbol, side: o.side, type: o.type, product: "MIS", validity: "DAY", quantity: o.quantity, pending: o.status === "COMPLETE" || o.status === "CANCELLED" || o.status === "REJECTED" ? 0 : o.quantity - o.filled, filled: o.filled, cancelled: o.status === "CANCELLED" ? o.quantity - o.filled : 0, price: o.price || 0, trigger: o.trigger || 0, average: o.average || 0, tag: o.tag || "", placedAt: o.placedAt, simulated: true };
  }

  _emit(/** @type {PaperOrder} */ o) {
    try {
      this.onUpdate({ at: new Date(this.now()).toISOString(), id: o.id, status: o.status, symbol: o.symbol, side: o.side, filled: o.filled, quantity: o.quantity, average: o.average || 0, message: o.message || "", simulated: true });
    } catch (_) {
      /* a listener never breaks the book */
    }
  }

  /** Apply a fill to the position (netting, as Zerodha shows an intraday position). */
  _fill(/** @type {PaperOrder} */ o, /** @type {number} */ qty, /** @type {number} */ px) {
    const s = /** @type {Book} */ (this.s); // read by _day before any order is touched
    const p = s.pos[o.symbol] || (s.pos[o.symbol] = { symbol: o.symbol, qty: 0, avg: 0, realised: 0, buyQty: 0, sellQty: 0, last: px });
    const signed = o.side === "BUY" ? qty : -qty;
    if (o.side === "BUY") p.buyQty += qty;
    else p.sellQty += qty;
    if (p.qty === 0 || Math.sign(p.qty) === Math.sign(signed)) {
      p.avg = r2((p.avg * Math.abs(p.qty) + px * qty) / (Math.abs(p.qty) + qty));
      p.qty += signed;
    } else {
      const closing = Math.min(Math.abs(p.qty), qty);
      const gain = (px - p.avg) * closing * Math.sign(p.qty);
      p.realised = r2(p.realised + gain);
      s.realised = r2(s.realised + gain);
      const rest = qty - closing;
      p.qty += Math.sign(signed) * closing;
      if (rest > 0) {
        p.qty = Math.sign(signed) * rest;
        p.avg = px;
      } else if (p.qty === 0) p.avg = 0;
    }
    p.last = px;
    this._trim(o.symbol, o);
    o.average = r2((o.average * o.filled + px * qty) / (o.filled + qty));
    o.filled += qty;
    if (o.filled >= o.quantity) o.status = "COMPLETE";
  }

  /**
   * 1 Jan 2027: as the trading service does at Zerodha: closing orders (stops, targets) that would now close more than is held are made
   * smaller or withdrawn, stops and targets each on their own, so a stop and a target can rest side by side and neither opens a
   * position the other way. An order that opens a position is never touched.
   */
  _trim(/** @type {string} */ symbol, /** @type {PaperOrder | null} */ filling = null) {
    const s = /** @type {Book} */ (this.s);
    const p = s.pos[symbol];
    const held = p ? p.qty : 0;
    const closers = s.orders.filter((/** @type {PaperOrder} */ x) => x !== filling && x.closes && x.symbol === symbol && OPEN.has(x.status));
    for (const stops of [true, false]) {
      let room = Math.abs(held);
      for (const x of closers.filter((/** @type {PaperOrder} */ y) => /^SL/.test(y.type) === stops)) {
        const pending = x.quantity - x.filled;
        const mine = held > 0 ? x.side === "SELL" : held < 0 ? x.side === "BUY" : false;
        const keep = mine ? Math.min(pending, room) : 0;
        room -= keep;
        if (keep === pending) continue;
        if (keep > 0) x.quantity = x.filled + keep;
        else {
          x.status = "CANCELLED";
          x.message = "Withdrawn: the position it closes is closed (simulated).";
        }
        const t = setImmediate(() => this._emit(x)); // after the fill that caused it has been told
        if (t.unref) t.unref();
      }
    }
  }

  _try(/** @type {PaperOrder} */ o, /** @type {Quote} */ q) {
    const bid = q.depth && q.depth.b && q.depth.b[0] && q.depth.b[0][0] > 0 ? q.depth.b[0][0] : q.last;
    const ask = q.depth && q.depth.a && q.depth.a[0] && q.depth.a[0][0] > 0 ? q.depth.a[0][0] : q.last;
    const buy = o.side === "BUY";
    if (o.status === "TRIGGER PENDING") {
      const hit = buy ? q.last >= o.trigger : q.last <= o.trigger;
      if (!hit) return false;
      o.status = "OPEN";
      o.triggered = true;
    }
    if (o.status !== "OPEN") return false;
    const marketLike = o.type === "MARKET" || o.type === "SL-M";
    if (marketLike) {
      this._fill(o, o.quantity - o.filled, buy ? ask : bid);
      return true;
    }
    if (buy ? ask <= o.price : bid >= o.price) {
      this._fill(o, o.quantity - o.filled, buy ? Math.min(ask, o.price) : Math.max(bid, o.price));
      return true;
    }
    return false;
  }

  /* ------------------------------------------------------------------ reads */

  async positions() {
    const s = await this._day();
    const syms = Object.keys(s.pos);
    /** @type {Record<string, Quote>} */ let qs = {};
    if (syms.length) {
      try {
        qs = await this.quotes(syms);
      } catch (_) {
        qs = {};
      }
    }
    return Object.values(s.pos).map((p) => {
      const last = qs[p.symbol] && qs[p.symbol].last > 0 ? qs[p.symbol].last : p.last;
      const unrealised = r2((last - p.avg) * p.qty);
      return { exchange: "NSE", symbol: p.symbol, product: "MIS", quantity: p.qty, average: p.avg, last, pnl: r2(p.realised + unrealised), realised: p.realised, unrealised, buyQty: p.buyQty, sellQty: p.sellQty, simulated: true };
    });
  }

  async orders() {
    const s = await this._day();
    return s.orders.map((/** @type {PaperOrder} */ o) => this._shape(o));
  }

  async funds() {
    const pos = await this.positions();
    let used = 0;
    for (const p of pos) {
      if (!p.quantity) continue;
      const lev = (await this.leverage(p.symbol)) || 5;
      used += (Math.abs(p.quantity) * p.last) / lev;
    }
    const pnl = pos.reduce((a, p) => a + p.pnl, 0);
    const cap = Number(this.capital()) || 0;
    const net = r2(cap + pnl - used);
    return { equity: { enabled: true, net, available: { cash: cap, live: net }, used: { exposure: r2(used), m2mRealised: r2(pos.reduce((a, p) => a + p.realised, 0)), m2mUnrealised: r2(pos.reduce((a, p) => a + p.unrealised, 0)) } }, simulated: true };
  }

  /* ------------------------------------------------------------------ writes */

  /** @param o - { symbol, side, type, quantity, price, trigger, variety, icebergLegs, tag, opening, reduceOnly } */
  async place(/** @type {Ask} */ o) {
    const s = await this._day();
    // 6 Dec 2026 (the in-depth review): as at Zerodha, a reduce-only order (a stop after a fill) goes only while it still closes
    // what is held — never into a position the other way
    if (o.reduceOnly === true) {
      const p = s.pos[o.symbol];
      const held = p ? p.qty : 0;
      // as at Zerodha, what other stops already cover is counted (1 Jan 2027)
      const covered = s.orders.filter((/** @type {PaperOrder} */ x) => x.symbol === o.symbol && x.side === o.side && OPEN.has(x.status) && /^SL/.test(x.type)).reduce((/** @type {number} */ n, /** @type {PaperOrder} */ x) => n + x.quantity - x.filled, 0);
      if (!((held > 0 && o.side === "SELL") || (held < 0 && o.side === "BUY")) || Number(o.quantity) + covered > Math.abs(held)) {
        throw new PaperError(`Not sent: this ${o.type} ${o.side} ${o.quantity} ${o.symbol} would no longer close anything — ${held ? `${Math.abs(held)} are held ${held > 0 ? "long" : "short"}` : "the position is closed"} (simulated).`, "would_open", 409);
      }
    }
    const q = await this._quote(o.symbol);
    s.seq += 1;
    const ord = { id: `P${String(s.seq).padStart(9, "0")}`, symbol: o.symbol, side: o.side, type: o.type, quantity: o.quantity, price: o.price || 0, trigger: o.trigger || 0, variety: o.variety || "regular", tag: o.tag || "", ...(o.closes || o.reduceOnly ? { closes: true } : {}), filled: 0, average: 0, status: o.type === "SL" || o.type === "SL-M" ? "TRIGGER PENDING" : "OPEN", message: "", placedAt: new Date(this.now()).toISOString() };
    const [low, high] = [q.lowerCircuit || 0, q.upperCircuit || 0];
    const band = low > 0 && high > 0 ? [low, high] : null;
    const px = ord.price || ord.trigger || q.last;
    if (band && ((ord.price && (ord.price < band[0] || ord.price > band[1])) || (ord.trigger && (ord.trigger < band[0] || ord.trigger > band[1])))) {
      ord.status = "REJECTED";
      ord.message = "Price is outside the circuit band (simulated).";
    } else if (o.opening) {
      const lev = (await this.leverage(o.symbol)) || 5;
      const need = (o.quantity * px) / lev;
      const f = await this.funds();
      if (need > f.equity.net) {
        ord.status = "REJECTED";
        ord.message = `Insufficient funds (simulated): ₹${Math.round(need).toLocaleString("en-IN")} needed, ₹${Math.round(f.equity.net).toLocaleString("en-IN")} available.`;
      }
    }
    s.orders.push(ord);
    if (ord.status !== "REJECTED") this._try(ord, q);
    this._save();
    this._emit(ord);
    return { orderId: ord.id, simulated: true };
  }

  async modify(/** @type {string} */ id, /** @type {{ type: string, quantity: number, price: number | null, trigger: number }} */ { type, quantity, price, trigger }) {
    const s = await this._day();
    const o = s.orders.find((/** @type {PaperOrder} */ x) => x.id === id);
    if (!o) throw new PaperError("There is no such simulated order.", "unknown_order", 404);
    if (!OPEN.has(o.status)) throw new PaperError(`The simulated order is ${o.status}; it cannot be changed.`, "not_pending", 409);
    if (type) o.type = type;
    if (quantity) o.quantity = quantity;
    if (price !== undefined && price !== null) o.price = price;
    if (trigger !== undefined && trigger !== null) o.trigger = trigger;
    if (o.status === "OPEN" && (o.type === "SL" || o.type === "SL-M") && !o.triggered) o.status = "TRIGGER PENDING";
    if (o.status === "TRIGGER PENDING" && (o.type === "LIMIT" || o.type === "MARKET")) o.status = "OPEN";
    try {
      this._try(o, await this._quote(o.symbol));
    } catch (_) {
      /* no price now: it waits for the next look */
    }
    this._save();
    this._emit(o);
    return { orderId: o.id, simulated: true };
  }

  async cancel(/** @type {string} */ id) {
    const s = await this._day();
    const o = s.orders.find((/** @type {PaperOrder} */ x) => x.id === id);
    if (!o) throw new PaperError("There is no such simulated order.", "unknown_order", 404);
    if (!OPEN.has(o.status)) throw new PaperError(`The simulated order is ${o.status}; there is nothing to cancel.`, "not_pending", 409);
    o.status = "CANCELLED";
    this._save();
    this._emit(o);
    return { orderId: o.id, simulated: true };
  }

  /** Close (part of) a simulated position at market or at a limit. */
  async exit(/** @type {{ symbol: string, quantity?: number, type?: string, price?: number | null, tag?: string }} */ { symbol, quantity, type = "MARKET", price = null, tag = "" }) {
    const s = await this._day();
    const p = s.pos[symbol];
    if (!p || p.qty === 0) throw new PaperError(`There is no open simulated position in ${symbol}.`, "no_position", 409);
    const want = quantity || Math.abs(p.qty);
    if (want > Math.abs(p.qty)) throw new PaperError(`Exit quantity must be from 1 to ${Math.abs(p.qty)}.`, "bad_quantity", 400);
    return this.place({ symbol, side: p.qty > 0 ? "SELL" : "BUY", type: type === "LIMIT" ? "LIMIT" : "MARKET", quantity: want, price: type === "LIMIT" ? price : 0, tag, closes: true });
  }

  /** One look at the market for every waiting simulated order. */
  async tick() {
    const s = await this._day();
    const waiting = s.orders.filter((/** @type {PaperOrder} */ o) => OPEN.has(o.status));
    if (!waiting.length) return 0;
    /** @type {Record<string, Quote>} */ let qs = {};
    try {
      qs = await this.quotes([...new Set(waiting.map((/** @type {PaperOrder} */ o) => o.symbol))]);
    } catch (_) {
      return 0;
    }
    let changed = 0;
    for (const o of waiting) {
      const q = qs[o.symbol];
      if (!q || !(q.last > 0)) continue;
      const before = o.status;
      if (this._try(o, q) || o.status !== before) {
        changed += 1;
        this._emit(o);
      }
    }
    if (changed) this._save();
    return changed;
  }

  /** Every waiting simulated order cancelled, every simulated position closed at market. */
  async flatten(/** @type {string} */ tag = "") {
    const s = await this._day();
    /** @type {OutRow[]} */ const out = [];
    for (const o of s.orders.filter((/** @type {PaperOrder} */ x) => OPEN.has(x.status))) {
      o.status = "CANCELLED";
      this._emit(o);
      out.push({ kind: "cancel", symbol: o.symbol, orderId: o.id, ok: true });
    }
    this._save();
    for (const p of Object.values(s.pos).filter((x) => x.qty !== 0)) {
      try {
        const r = await this.exit({ symbol: p.symbol, tag });
        out.push({ kind: "exit", symbol: p.symbol, orderId: r.orderId, ok: true });
      } catch (err) {
        out.push({ kind: "exit", symbol: p.symbol, ok: false, error: err.message });
      }
    }
    return out;
  }

  hasWaiting() {
    return Boolean(this.s && this.s.day === istDate(this.now()) && this.s.orders.some((/** @type {PaperOrder} */ o) => OPEN.has(o.status)));
  }
}

module.exports = { PaperBook, PaperError };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {NonNullable<ReturnType<PaperBook["_shape"]>> & { exchangeId?: null, token?: number, exchangeAt?: null, placedBy?: string }} ShapeOut */
/** @typedef {{ at: string, id: string, status: string, symbol: string, side: string, filled: number, quantity: number, average: number, message: string, simulated: boolean }} Update */
/** @typedef {{ docs: FileDocs, quotes: (symbols: string[]) => Promise<Record<string, Quote>>, leverage?: (symbol: string) => Promise<number | null>, capital?: () => number, now?: () => number, onUpdate?: (u: Update) => unknown }} ConstructorArgs */
/** @typedef {{ id: string, symbol: string, side: string, type: string, quantity: number, price: number, trigger: number, variety?: string, tag: string, filled: number, average: number, status: string, message?: string, placedAt?: string, closes?: boolean, triggered?: boolean, icebergLegs?: number | null, opening?: boolean, reduceOnly?: boolean }} PaperOrder */
/** @typedef {{ token?: number | null, last: number, prevClose?: number | null, change?: number | null, changePct?: number | null, open?: number | null, high?: number | null, low?: number | null, volume?: number | null, avgPrice?: number | null, buyQty?: number | null, sellQty?: number | null, upperCircuit?: number | null, lowerCircuit?: number | null, time?: string | null, oi?: number | null, oiHigh?: null, oiLow?: null, depth?: { b: number[][], a: number[][] }, asOf?: string }} Quote */
/** @typedef {NonNullable<Awaited<ReturnType<PaperBook["positions"]>>>[number] & { token?: number, overnight?: number, multiplier?: number, close?: number, m2m?: number, buyPrice?: number, buyValue?: number, sellPrice?: number, sellValue?: number, dayBuyQty?: number, daySellQty?: number }} Position */
/** @typedef {{ kind: string, symbol: string, orderId?: string, ok: boolean, error?: string }} OutRow */
/** @typedef {{ symbol: string, side: string, type: string, quantity: number, price?: number | null, trigger?: number | null, variety?: string, tag?: string, closes?: boolean, opening?: boolean, reduceOnly?: boolean, icebergLegs?: number | null }} Ask */
/** @typedef {{ day: string, seq: number, orders: PaperOrder[], pos: Record<string, PaperPosition>, realised: number, closedOvernight?: { symbol: string, qty: number, at: number }[] }} Book */
/** @typedef {{ symbol: string, qty: number, avg: number, last: number, realised: number, buyQty: number, sellQty: number }} PaperPosition */
