"use strict";
// Risk Guardian · a broker SIMULATOR (docs/architecture/26-risk-guardian.md, section 12).
//
// A stand-in for Zerodha's Kite Connect API that keeps its own prices, order book, positions, trades and GTTs, and behaves
// the way the real one is documented to (rules as read on 5 Dec 2026, see venue.js). It is used by the tests and the chaos
// tests, and by nothing else: no production path can reach it, and it never talks to the network.
// What it copies:
//   · MARKET and SL-M without a price protection are refused; SL-M is refused on options and at BSE;
//   · a stop waits as TRIGGER PENDING, triggers when the last price crosses it, and then fills only as far as its limit (or
//     its protection) allows — otherwise it rests OPEN, unfilled;
//   · a stop on the wrong side of the last price, a price off the tick grid, a tag that is not 20 letters and digits: refused;
//   · 10 orders in one second, the 26th change to one order: refused; a trigger outside the circuit band: accepted, inert;
//   · partial fills, a stock locked at its circuit, an API that is down, an answer that is lost after the order landed;
//   · order updates as the websocket sends them (and duplicates of them, or none at all);
//   · GTTs: one trigger, a LIMIT order when it is hit, refused within 0.25% of the last price.

const IST = 5.5 * 3600 * 1000;
const LIVE = new Set(["OPEN", "TRIGGER PENDING"]);
const { round2: r2 } = require("../figures");
const json = (/** @type {number} */ status, /** @type {string | Body} */ body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
const ok = (/** @type {unknown} */ data) => json(200, { status: "success", data });
const bad = (/** @type {number} */ status, /** @type {string} */ message, /** @type {string} */ type = "InputException") => json(status, { status: "error", message, error_type: type });
const stampOf = (/** @type {number} */ ms) => `${new Date(ms + IST).toISOString().slice(0, 19).replace("T", " ")}`;

class BrokerSim {
  constructor(/** @type {{ now?: () => number }} */ { now = () => Date.now() } = {}) {
    this.now = now;
    /** @type {OrderRow[]} */ this.orders = [];
    /** @type {TradeRow[]} */ this.trades = [];
    /** @type {Map<string, DataRow2>} */ this.positions = new Map();
    /** @type {GttRow[]} */ this.gtt = [];
    /** @type {Map<string, It>} */ this.inst = new Map(); // "NSE:SBIN" → { exchange, symbol, token, last, close, tick, upper, lower, lot, spread, name }
    /** @type {Map<number, Bar[]>} */ this.bars = new Map(); // token → [{ t, o, h, l, c, v }]
    /** @type {LogRow[]} */ this.log = [];
    this.nextOrder = 2612070000;
    this.nextTrade = 9000;
    this.nextGtt = 500;
    this.nextToken = 100000;
    this.down = false;
    /** @type {Fault[]} */ this.faults = [];
    /** @type {Map<string, number>} */ this.liquidity = new Map(); // key → the most that trades per price event
    /** @type {Set<string>} */ this.locked = new Set(); // keys locked at a circuit
    /** @type {((update: { type: string, data: Record<string, unknown> }) => void) | null} */ this.onUpdate = null;
    this.dropUpdates = false;
    this.duplicateUpdates = false;
    this.shownAsLimit = true; // a triggered protected stop shows as a LIMIT order
    this.funds = { opening: 500000, collateral: 0 };
    this.perSecond = 10;
    /** @type {Map<string, number>} */ this.freeze = new Map(); // "NFO:NIFTY26DECFUT" → the largest quantity one order may carry
    /** @type {Map<number, number>} */ this._second = new Map();
    this.fetch = (/** @type {string} */ url, /** @type {Init} */ init) => this._fetch(url, init);
  }

  /* ---------------------------------------------------------------- controls */

  instrument(/** @type {string} */ exchange, /** @type {string} */ symbol, /** @type {{ last: number, close?: number, tick?: number, upper?: number, lower?: number, lot?: number, spread?: number, name?: string }} */ { last, close = last, tick = 0.05, upper = r2(close * 1.1), lower = r2(close * 0.9), lot = 1, spread = tick, name = symbol } = /** @type {{ last: number }} */ ({})) {
    const key = `${exchange}:${symbol}`;
    const have = this.inst.get(key);
    const row = { exchange, symbol, token: have ? have.token : (this.nextToken += 1), last, close, tick, upper, lower, lot, spread, name, high: last, low: last, open: last };
    this.inst.set(key, row);
    return row;
  }

  /** The market moves: stops trigger, limits fill, GTTs fire. */
  price(/** @type {string} */ exchange, /** @type {string} */ symbol, /** @type {number} */ last) {
    const key = `${exchange}:${symbol}`;
    const it = this.inst.get(key);
    if (!it) throw new Error(`sim: no instrument ${key}`);
    it.last = last;
    it.high = Math.max(it.high, last);
    it.low = Math.min(it.low, last);
    this._match(key);
    for (const g of this.gtt.filter((x) => x.status === "active" && `${x.condition.exchange}:${x.condition.tradingsymbol}` === key)) {
      const o = g.orders[0];
      const trig = g.condition.trigger_values[0];
      if (o.transaction_type === "SELL" ? last <= trig : last >= trig) {
        g.status = "triggered";
        this._place("regular", { exchange: o.exchange, tradingsymbol: o.tradingsymbol, transaction_type: o.transaction_type, order_type: "LIMIT", product: o.product, quantity: String(o.quantity), price: String(o.price), validity: "DAY" }, { by: "gtt" });
      }
    }
  }

  /** An order placed in Zerodha's own app: no tag of ours, and no word to the desk beforehand. */
  manual(/** @type {Shape} */ o) {
    const res = this._place("regular", { exchange: o.exchange || "NSE", tradingsymbol: o.symbol, transaction_type: o.side, order_type: o.type || "MARKET", product: o.product || "MIS", quantity: String(o.quantity), validity: "DAY", ...(o.price ? { price: String(o.price) } : {}), ...(o.trigger ? { trigger_price: String(o.trigger) } : {}), ...(o.type === "LIMIT" || o.type === "SL" ? {} : { market_protection: "-1" }) }, { by: "manual" });
    return res.id;
  }

  /** The owner cancels an order in Kite's own app; `reason` is what Zerodha says when it was not them. */
  cancelInKite(/** @type {string} */ id, reason = "") {
    const o = this.orders.find((x) => x.order_id === String(id));
    if (!o || !(Number(o.pending_quantity) > 0)) throw new Error(`no order ${id} waits`);
    Object.assign(o, { status: "CANCELLED", cancelled_quantity: o.pending_quantity, pending_quantity: 0, status_message: reason });
    this._emit(o);
  }

  /** The next matching request(s) fail. after: the request is carried out and THEN its answer is lost. */
  fail(/** @type {{ method?: string | null, path?: RegExp, times?: number, status?: number, message?: string, type?: string, after?: boolean, thrown?: boolean }} */ { method = null, path = /./, times = 1, status = 500, message = "Gateway timeout", type = "NetworkException", after = false, thrown = false } = {}) {
    this.faults.push({ method, path, left: times, status, message, type, after, thrown });
  }

  history(/** @type {string} */ exchange, /** @type {string} */ symbol, /** @type {Bar[]} */ bars) {
    const it = this.inst.get(`${exchange}:${symbol}`);
    this.bars.set(/** @type {It} */ (it).token, bars);
  }

  order(/** @type {string} */ id) {
    return this.orders.find((o) => o.order_id === String(id)) || null;
  }
  /** @param {string} [symbol] */
  live(symbol) {
    return this.orders.filter((o) => LIVE.has(o.status) && (!symbol || o.tradingsymbol === symbol));
  }
  position(/** @type {string} */ symbol, /** @type {string} */ product = "MIS", /** @type {string} */ exchange = "NSE") {
    return this.positions.get(`${exchange}:${symbol}:${product}`) || null;
  }
  writes() {
    return this.log.filter((l) => l.method !== "GET" && l.path !== "/session/token");
  }
  sent(/** @type {string} */ kind) {
    const w = this.writes();
    if (kind === "place") return w.filter((l) => l.method === "POST" && /^\/orders\//.test(l.path));
    if (kind === "modify") return w.filter((l) => l.method === "PUT" && /^\/orders\//.test(l.path));
    if (kind === "cancel") return w.filter((l) => l.method === "DELETE" && /^\/orders\//.test(l.path));
    if (kind === "gtt") return w.filter((l) => /^\/gtt\//.test(l.path));
    return w;
  }

  /* ------------------------------------------------------------------ engine */

  _emit(/** @type {OrderRow} */ o) {
    if (this.dropUpdates || !this.onUpdate) return;
    /** @type {Record<string, unknown>} */ const data = { ...o };
    delete data._mods;
    delete data._by;
    this.onUpdate({ type: "order", data });
    if (this.duplicateUpdates) this.onUpdate({ type: "order", data: { ...data } });
  }

  _protect(/** @type {OrderRow} */ o, /** @type {It} */ it) {
    const p = Number(o.market_protection);
    const option = /\d(CE|PE)$/.test(o.tradingsymbol);
    const auto = option ? (it.last < 10 ? 5 : it.last < 100 ? 3 : it.last < 500 ? 2 : 1) : it.last < 100 ? 2 : it.last < 500 ? 1 : 0.5;
    return (p > 0 ? p : auto) / 100;
  }

  _fill(/** @type {OrderRow} */ o, /** @type {number} */ qty, /** @type {number} */ price) {
    if (qty <= 0) return;
    o.average_price = r2((o.average_price * o.filled_quantity + price * qty) / (o.filled_quantity + qty));
    o.filled_quantity += qty;
    o.pending_quantity -= qty;
    if (o.pending_quantity === 0) o.status = "COMPLETE";
    const it = this.inst.get(`${o.exchange}:${o.tradingsymbol}`);
    this.trades.push({ trade_id: String((this.nextTrade += 1)), order_id: o.order_id, exchange: o.exchange, tradingsymbol: o.tradingsymbol, transaction_type: o.transaction_type, product: o.product, quantity: qty, average_price: price, fill_timestamp: stampOf(this.now()) });
    const key = `${o.exchange}:${o.tradingsymbol}:${o.product}`;
    const p = this.positions.get(key) || { tradingsymbol: o.tradingsymbol, exchange: o.exchange, instrument_token: it ? it.token : 0, product: o.product, quantity: 0, overnight_quantity: 0, multiplier: 1, average_price: 0, close_price: it ? it.close : 0, last_price: price, buy_quantity: 0, buy_value: 0, sell_quantity: 0, sell_value: 0, day_buy_quantity: 0, day_sell_quantity: 0 };
    const signed = o.transaction_type === "BUY" ? qty : -qty;
    const opening = p.quantity === 0 || Math.sign(p.quantity) === Math.sign(signed);
    if (opening) p.average_price = r2((p.average_price * Math.abs(p.quantity) + price * qty) / (Math.abs(p.quantity) + qty));
    else if (Math.abs(signed) > Math.abs(p.quantity)) p.average_price = price; // flipped through zero
    p.quantity += signed;
    if (p.quantity === 0) p.average_price = 0;
    if (o.transaction_type === "BUY") {
      p.buy_quantity += qty;
      p.buy_value += price * qty;
      p.day_buy_quantity += qty;
    } else {
      p.sell_quantity += qty;
      p.sell_value += price * qty;
      p.day_sell_quantity += qty;
    }
    this.positions.set(key, p);
    this._emit(o);
  }

  /** How much of an order can trade at this moment, at what price — or nothing. */
  _try(/** @type {OrderRow} */ o) {
    const key = `${o.exchange}:${o.tradingsymbol}`;
    const it = this.inst.get(key);
    if (!it || !LIVE.has(o.status)) return;
    const sell = o.transaction_type === "SELL";
    if (o.status === "TRIGGER PENDING") {
      const inert = sell ? o.trigger_price < it.lower : o.trigger_price > it.upper; // outside the band: never active
      if (inert || !(sell ? it.last <= o.trigger_price : it.last >= o.trigger_price)) return;
      o.status = "OPEN";
      if (o.order_type === "SL-M") {
        const prot = this._protect(o, it);
        o.price = r2(sell ? o.trigger_price * (1 - prot) : o.trigger_price * (1 + prot));
        if (this.shownAsLimit) o.order_type = "LIMIT";
      } else if (this.shownAsLimit) o.order_type = "LIMIT";
      this._emit(o);
    }
    if (this.locked.has(key)) return; // locked at a circuit: nobody on the other side
    let at = null;
    if (o.order_type === "MARKET") {
      const prot = this._protect(o, it);
      at = it.last;
      o.price = r2(sell ? it.last * (1 - prot) : it.last * (1 + prot));
    } else if (sell ? it.last >= o.price : it.last <= o.price) at = sell ? Math.max(it.last, o.price) : Math.min(it.last, o.price);
    if (at === null) return;
    const cap = this.liquidity.has(key) ? /** @type {number} */ (this.liquidity.get(key)) : Infinity;
    this._fill(o, Math.min(o.pending_quantity, cap), at);
  }

  _match(/** @type {string} */ key) {
    for (const o of this.orders.filter((x) => `${x.exchange}:${x.tradingsymbol}` === key && LIVE.has(x.status))) this._try(o);
  }

  _place(/** @type {string} */ variety, /** @type {Form} */ form, /** @type {{ by?: string }} */ { by = "api" } = {}) {
    const key = `${form.exchange}:${form.tradingsymbol}`;
    const it = this.inst.get(key);
    const type = form.order_type;
    const qty = Number(form.quantity);
    /** @type {OrderRow} */ const o = /** @type {OrderRow} */ ({ order_id: String((this.nextOrder += 1)), parent_order_id: null, status: "OPEN", status_message: "", variety, exchange: form.exchange, tradingsymbol: form.tradingsymbol, instrument_token: it ? it.token : 0, transaction_type: form.transaction_type, order_type: type, product: form.product, validity: form.validity || "DAY", quantity: qty, pending_quantity: qty, filled_quantity: 0, cancelled_quantity: 0, price: Number(form.price || 0), trigger_price: Number(form.trigger_price || 0), average_price: 0, tag: form.tag || "", order_timestamp: stampOf(this.now()), placed_by: by === "manual" ? "AB1234" : "API", market_protection: form.market_protection, _mods: 0, _by: by });
    this.orders.push(o);
    const reject = (/** @type {string} */ message) => {
      Object.assign(o, { status: "REJECTED", status_message: message, pending_quantity: 0 });
      this._emit(o);
      return { id: o.order_id };
    };
    if (!it) return reject("The instrument is not available for trading.");
    const onTick = (/** @type {number} */ x) => Math.abs(Math.round(x * 100) / Math.round(it.tick * 100) - Math.round(Math.round(x * 100) / Math.round(it.tick * 100))) < 1e-6;
    if ((type === "LIMIT" || type === "SL") && !onTick(o.price)) return reject(`The price is not a multiple of the tick size ${it.tick}.`);
    if ((type === "SL" || type === "SL-M") && !onTick(o.trigger_price)) return reject(`The trigger price is not a multiple of the tick size ${it.tick}.`);
    if (type === "LIMIT" && (o.price > it.upper || o.price < it.lower)) return reject("The price is outside the circuit limits.");
    const sell = o.transaction_type === "SELL";
    if (type === "SL" || type === "SL-M") {
      if (sell ? o.trigger_price >= it.last : o.trigger_price <= it.last) return reject(`Trigger price for stoploss ${sell ? "sell" : "buy"} orders should be ${sell ? "lower" : "higher"} than the last traded price.`);
      o.status = "TRIGGER PENDING";
      this._emit(o);
      return { id: o.order_id };
    }
    this._emit(o);
    this._try(o);
    return { id: o.order_id };
  }

  /* -------------------------------------------------------------------- HTTP */

  async _fetch(/** @type {string} */ url, /** @type {Init} */ init = {}) {
    const u = new URL(url);
    const method = init.method || "GET";
    const type = (init.headers && (init.headers["Content-Type"] || init.headers["content-type"])) || "";
    /** @type {Form | null} */ let form = null;
    if (init.body) form = /json/.test(type) ? JSON.parse(init.body) : Object.fromEntries(new URLSearchParams(init.body));
    const req = { method, path: u.pathname, form, at: this.now() };
    this.log.push(req);
    if (u.pathname === "/session/token") return ok({ access_token: "SIM-ACCESS-TOKEN", user_id: "AB1234", user_name: "Sim User" });
    if (this.down) throw new Error("fetch failed: the broker cannot be reached (simulated)");
    const fault = this.faults.find((f) => f.left > 0 && (!f.method || f.method === method) && f.path.test(u.pathname));
    if (fault) {
      fault.left -= 1;
      if (fault.after) await this._route(u, method, /** @type {Form} */ (form));
      if (fault.thrown) throw new Error(fault.message);
      return bad(fault.status, fault.message, fault.type);
    }
    return this._route(u, method, /** @type {Form} */ (form));
  }

  async _route(/** @type {URL} */ u, /** @type {string} */ method, /** @type {Form} */ form) {
    const p = u.pathname;
    const keys = u.searchParams.getAll("i");
    if (method === "GET" && p === "/user/margins") {
      const used = 0;
      return ok({ equity: { enabled: true, net: this.funds.opening - used, available: { cash: this.funds.opening, opening_balance: this.funds.opening, live_balance: this.funds.opening - used, collateral: this.funds.collateral, intraday_payin: 0, adhoc_margin: 0 }, utilised: { debits: used, exposure: 0, span: 0, option_premium: 0, holding_sales: 0, delivery: 0, m2m_realised: 0, m2m_unrealised: 0, payout: 0 } }, commodity: null });
    }
    if (method === "GET" && p === "/portfolio/positions") {
      const net = [...this.positions.values()].map((x) => {
        const it = this.inst.get(`${x.exchange}:${x.tradingsymbol}`);
        const last = it ? it.last : x.last_price;
        const pnl = r2(x.sell_value - x.buy_value + x.quantity * last * x.multiplier);
        return { ...x, last_price: last, buy_price: x.buy_quantity ? r2(x.buy_value / x.buy_quantity) : 0, sell_price: x.sell_quantity ? r2(x.sell_value / x.sell_quantity) : 0, pnl, m2m: pnl, unrealised: pnl, realised: 0 };
      });
      return ok({ net, day: net });
    }
    if (method === "GET" && p === "/portfolio/holdings") return ok([]);
    if (method === "GET" && p === "/orders") return ok(this.orders.map(({ _mods, _by, ...o }) => o));
    if (method === "GET" && p === "/trades") return ok(this.trades);
    if (method === "GET" && p === "/quote/ltp") return ok(Object.fromEntries(keys.filter((k) => this.inst.has(k)).map((k) => [k, { instrument_token: /** @type {It} */ (this.inst.get(k)).token, last_price: /** @type {It} */ (this.inst.get(k)).last }])));
    if (method === "GET" && p === "/quote") {
      /** @type {Record<string, Data>} */ const out = {};
      for (const k of keys.filter((x) => this.inst.has(x))) {
        const it = /** @type {It} */ (this.inst.get(k));
        const bid = r2(Math.floor((it.last - it.spread / 2) / it.tick + 1e-6) * it.tick);
        const ask = r2(bid + it.spread);
        const side = (/** @type {number} */ px, /** @type {number} */ dir) => [0, 1, 2, 3, 4].map((i) => ({ price: r2(px + dir * i * it.tick), quantity: 500 + i * 100, orders: 3 + i }));
        out[k] = { instrument_token: it.token, last_price: it.last, ohlc: { open: it.open, high: it.high, low: it.low, close: it.close }, volume: 100000, average_price: it.last, buy_quantity: 50000, sell_quantity: 50000, upper_circuit_limit: it.upper, lower_circuit_limit: it.lower, timestamp: stampOf(this.now()), depth: { buy: side(bid, -1), sell: side(ask, 1) } };
      }
      return ok(out);
    }
    let m = p.match(/^\/instruments\/(NSE|BSE|NFO)$/);
    if (method === "GET" && m) {
      const exch = m[1];
      const rows = [...this.inst.values()].filter((x) => x.exchange === exch);
      const kind = (/** @type {It} */ x) => (/\dCE$/.test(x.symbol) ? "CE" : /\dPE$/.test(x.symbol) ? "PE" : /FUT$/.test(x.symbol) ? "FUT" : "EQ");
      // the desk refuses an instrument list that looks cut short, so the made-up market is padded with names nobody trades
      const pad = Array.from({ length: 130 }, (_, i) => `${900000 + i},${i},${exch === "NFO" ? `ZZPAD${i}26DECFUT` : `ZZPAD${i}`},ZZPAD${i},1,${exch === "NFO" ? "2026-12-31" : ""},0,0.05,1,${exch === "NFO" ? "FUT" : "EQ"},${exch},${exch}`);
      const csv = ["instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange", ...rows.map((x) => `${x.token},${x.token % 100000},${x.symbol},${x.name},${x.last},${exch === "NFO" ? "2026-12-31" : ""},0,${x.tick},${x.lot},${kind(x)},${exch},${exch}`), ...pad].join("\n");
      return json(200, csv);
    }
    m = p.match(/^\/instruments\/historical\/(\d+)\/(\w+)$/);
    if (method === "GET" && m) {
      const from = Date.parse(`${/** @type {string} */ (u.searchParams.get("from")).replace(" ", "T")}+05:30`);
      const to = Date.parse(`${/** @type {string} */ (u.searchParams.get("to")).replace(" ", "T")}+05:30`);
      const rows = (this.bars.get(Number(m[1])) || []).filter((b) => b.t >= from && b.t <= to);
      return ok({ candles: rows.map((b) => [`${new Date(b.t + IST).toISOString().slice(0, 19)}+0530`, b.o, b.h, b.l, b.c, b.v]) });
    }
    m = p.match(/^\/orders\/(regular|amo)$/);
    if (method === "POST" && m) {
      const sec = Math.floor(this.now() / 1000);
      this._second.set(sec, (this._second.get(sec) || 0) + 1);
      if (Number(this._second.get(sec)) > this.perSecond) return bad(429, "Too many requests", "NetworkException");
      if (form.tag && !/^[A-Za-z0-9]{1,20}$/.test(form.tag)) return bad(400, "Invalid tag: alphanumeric, 20 characters at most.");
      const type = form.order_type;
      if ((type === "MARKET" || type === "SL-M") && !(Number(form.market_protection) === -1 || Number(form.market_protection) > 0)) return bad(400, "Market orders without market protection are not allowed via API. Please set market protection or use a Limit order.");
      if (type === "SL-M" && (/\d(CE|PE)$/.test(/** @type {string} */ (form.tradingsymbol)) || form.exchange === "BSE" || form.exchange === "BFO")) return bad(400, form.exchange === "NFO" ? "SL-M orders are blocked for options. Try placing an SL (limit) order." : "SL-M orders are discontinued by the exchange.", "OrderException");
      const fz = this.freeze.get(`${form.exchange}:${form.tradingsymbol}`);
      if (fz && Number(form.quantity) > fz) return bad(400, `Order quantity exceeds the freeze quantity limit of ${fz}. Place the order in slices.`, "OrderException");
      const res = this._place(m[1], form);
      return ok({ order_id: res.id });
    }
    m = p.match(/^\/orders\/(regular|amo)\/(\w+)$/);
    if (m && method === "PUT") {
      const o = this.order(m[2]);
      if (!o) return bad(400, "Order not found", "OrderException");
      if (!LIVE.has(o.status)) return bad(400, "Order cannot be modified as it is being processed or is already complete.", "OrderException");
      if (o._mods >= 25) return bad(400, "Maximum allowed order modifications exceeded.", "OrderException");
      const fzm = this.freeze.get(`${o.exchange}:${o.tradingsymbol}`);
      if (fzm && form.quantity !== undefined && Number(form.quantity) > fzm) return bad(400, `Order quantity exceeds the freeze quantity limit of ${fzm}. Place the order in slices.`, "OrderException");
      const it = this.inst.get(`${o.exchange}:${o.tradingsymbol}`);
      const sell = o.transaction_type === "SELL";
      const trig = form.trigger_price !== undefined ? Number(form.trigger_price) : o.trigger_price;
      const type = form.order_type || o.order_type;
      if (o.status === "TRIGGER PENDING" && (type === "SL" || type === "SL-M") && (sell ? trig >= /** @type {It} */ (it).last : trig <= /** @type {It} */ (it).last)) return bad(400, `Trigger price for stoploss ${sell ? "sell" : "buy"} orders should be ${sell ? "lower" : "higher"} than the last traded price.`, "OrderException");
      o._mods += 1;
      if (form.order_type) o.order_type = form.order_type;
      if (form.quantity !== undefined) {
        const q = Number(form.quantity);
        o.pending_quantity = Math.max(0, q - o.filled_quantity);
        o.quantity = q;
      }
      if (form.price !== undefined) o.price = Number(form.price);
      if (form.trigger_price !== undefined) o.trigger_price = trig;
      if (form.market_protection !== undefined) o.market_protection = form.market_protection;
      if (o.order_type === "LIMIT" || o.order_type === "MARKET") o.status = "OPEN";
      this._emit(o);
      this._try(o);
      return ok({ order_id: o.order_id });
    }
    if (m && method === "DELETE") {
      const o = this.order(m[2]);
      if (!o) return bad(400, "Order not found", "OrderException");
      if (LIVE.has(o.status)) {
        Object.assign(o, { status: "CANCELLED", cancelled_quantity: o.pending_quantity, pending_quantity: 0 });
        this._emit(o);
      }
      return ok({ order_id: o.order_id });
    }
    if (method === "GET" && p === "/gtt/triggers") return ok(this.gtt.map((g) => ({ ...g })));
    /** @returns {{ condition: ParseRowCondition, orders: ParseRowOrder[], error?: undefined } | { error: JsonOut, condition?: undefined, orders?: undefined }} */
    const gttIn = () => {
      const condition = JSON.parse(/** @type {string} */ (form.condition));
      const orders = JSON.parse(/** @type {string} */ (form.orders));
      const it = this.inst.get(`${condition.exchange}:${condition.tradingsymbol}`);
      const trig = condition.trigger_values[0];
      if (!it) return { error: bad(400, "Invalid trigger data") };
      if (orders.some((/** @type {Form} */ o) => o.order_type !== "LIMIT")) return { error: bad(400, "Invalid trigger data") };
      if (orders.some((/** @type {Form} */ o) => o.product === "MIS")) return { error: bad(400, "GTT is not available for MIS.") };
      const gap = Math.abs(trig - it.last);
      if (gap < (it.last < 50 ? Math.max(0.09, it.last * 0.0025) : it.last * 0.0025)) return { error: bad(400, "Trigger price was too close to the last price.") };
      return { condition, orders };
    };
    if (method === "POST" && p === "/gtt/triggers") {
      if (this.gtt.filter((g) => g.status === "active").length >= 500) return bad(400, "Maximum number of active GTTs reached.");
      const g = gttIn();
      if (g.error) return g.error;
      const row = { id: (this.nextGtt += 1), status: "active", type: /** @type {string} */ (form.type), condition: g.condition, orders: g.orders, created_at: stampOf(this.now()), updated_at: stampOf(this.now()) };
      this.gtt.push(row);
      return ok({ trigger_id: row.id });
    }
    m = p.match(/^\/gtt\/triggers\/(\d+)$/);
    if (m && (method === "PUT" || method === "DELETE")) {
      const row = this.gtt.find((g) => g.id === Number(m[1]));
      if (!row || row.status !== "active") return bad(400, "Trigger not found or no longer active.");
      if (method === "DELETE") row.status = "deleted";
      else {
        const g = gttIn();
        if (g.error) return g.error;
        Object.assign(row, { condition: g.condition, orders: g.orders, updated_at: stampOf(this.now()) });
      }
      return ok({ trigger_id: row.id });
    }
    return bad(400, "Route not found", "GeneralException");
  }
}

module.exports = { BrokerSim };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../trading/broker").ParseRowCondition} ParseRowCondition */
/** @typedef {import("../trading/broker").ParseRowOrder} ParseRowOrder */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {NonNullable<ReturnType<BrokerSim["writes"]>>[number]} Write */
/** @typedef {NonNullable<ReturnType<BrokerSim["live"]>>[number]} LiveRow */
/** @typedef {NonNullable<ReturnType<typeof json>> & { headers?: { get: () => unknown } }} JsonOut */
/** @typedef {{ status: string, data?: unknown, message?: string, error_type?: string }} Body */
/** @typedef {{ order_id: string, parent_order_id?: null, status: string, status_message?: string, variety?: string, exchange: string, tradingsymbol: string, instrument_token?: number, transaction_type: string, order_type?: string, product: string, validity?: string, quantity: number, pending_quantity?: number, filled_quantity?: number, cancelled_quantity?: number, price: number, trigger_price: number, average_price: number, tag?: string, order_timestamp?: string, placed_by?: string, market_protection?: string, trade_id?: string, fill_timestamp?: string, _mods?: number, _by?: string }} DataRow */
/** @typedef {{ tradingsymbol: string, exchange: string, instrument_token: number, product: string, quantity: number, overnight_quantity: number, multiplier: number, average_price: number, close_price: number, last_price: number, buy_quantity: number, buy_value: number, sell_quantity: number, sell_value: number, day_buy_quantity: number, day_sell_quantity: number, buy_price?: number, sell_price?: number, pnl?: number, m2m?: number, unrealised?: number, realised?: number }} DataRow2 */
/** @typedef {{ instrument_token?: number, last_price?: number, ohlc?: Ohlc, volume?: number, average_price?: number, buy_quantity?: number, sell_quantity?: number, upper_circuit_limit?: number, lower_circuit_limit?: number, timestamp?: string, depth?: Depth, enabled?: boolean, net?: number, available?: Available, utilised?: Utilised }} Data */
/** @typedef {{ open: number, high: number, low: number, close: number }} Ohlc */
/** @typedef {{ buy: { price: number, quantity: number, orders: number }[], sell: { price: number, quantity: number, orders: number }[] }} Depth */
/** @typedef {{ cash: number, opening_balance: number, live_balance: number, collateral: number, intraday_payin: number, adhoc_margin: number }} Available */
/** @typedef {{ debits: number, exposure: number, span: number, option_premium: number, holding_sales: number, delivery: number, m2m_realised: number, m2m_unrealised: number, payout: number }} Utilised */
/** @typedef {{ method?: string, headers?: Record<string, string>, body?: string, signal?: AbortSignal }} Init */
/** @typedef {{ exchange?: string, symbol: string, side: string, quantity: number, type?: string, price?: number, product?: string, trigger?: number }} Shape */
/** @typedef {{ exchange: string, symbol: string, token: number, last: number, close: number, tick: number, upper: number, lower: number, lot: number, spread: number, name: string, high: number, low: number, open: number }} It */
/** @typedef {{ exchange?: string, tradingsymbol?: string, transaction_type?: string, order_type?: string, product?: string, quantity?: string | number, validity?: string, market_protection?: string, tag?: string, price?: string | number, trigger_price?: string | number, iceberg_legs?: string, iceberg_quantity?: string, variety?: string, api_key?: string, request_token?: string, checksum?: string, type?: string, condition?: string, orders?: string }} Form */
/** @typedef {{ id: number, status: string, type: string, condition: ParseRowCondition, orders: ParseRowOrder[], created_at: string, updated_at: string }} GttRow */
/** @typedef {{ method: string, path: string, form: Form[] | Form | null, at: number }} LogRow */
/** @typedef {{ method: string | null, path: RegExp, left: number, status: number, message: string, type: string, after: boolean, thrown: boolean }} Fault */
/** @typedef {{ exchange: string, tradingsymbol: string, trigger_values: number[], last_price: number }} Condition */
/** @typedef {DataRow & { pending_quantity: number, filled_quantity: number, cancelled_quantity: number, _mods: number }} OrderRow */
/** @typedef {{ trade_id: string, order_id: string, exchange: string, tradingsymbol: string, transaction_type: string, product: string, quantity: number, average_price: number, fill_timestamp: string }} TradeRow */
