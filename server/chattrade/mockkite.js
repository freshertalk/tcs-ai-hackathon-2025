"use strict";
// Chat Trade · a MOCK Kite Connect server for the tests (docs/architecture/28-chat-trade.md, section 11).
//
// It extends the Risk Guardian's broker simulator (riskguardian/sim.js: prices, the order book, fills, stops, partial fills,
// faults, order updates as the websocket sends them) with what chat trading also meets at Zerodha:
//   · Zerodha's public intraday list (GET api.kite.trade/margins/equity): which stocks allow MIS, with leverage;
//   · the margin calculator (POST /margins/orders): what an order needs, at the stock's MIS leverage;
//   · an MIS order larger than the free margin is accepted and then REJECTED with Zerodha's "Insufficient funds" message;
//   · a stock not on the intraday list is REJECTED for MIS, as Zerodha's risk system does;
//   · iceberg orders (POST /orders/iceberg): LIMIT or SL only, 2 to 50 legs, ₹1,00,000 or more;
//   · an access token that expires mid-session (every call answers 403 TokenException).
// It is used by the tests only. It never talks to the network, and no production path can reach it.

const { BrokerSim } = require("../riskguardian/sim");

const { round2: r2 } = require("../figures");
const json = (/** @type {number} */ status, /** @type {BodyRow[] | Body} */ body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
const ok = (/** @type {DataRow[] | { order_id: string }} */ data) => json(200, { status: "success", data });
const bad = (/** @type {number} */ status, /** @type {string} */ message, /** @type {string} */ type = "InputException") => json(status, { status: "error", message, error_type: type });

class KiteMock extends BrokerSim {
  constructor(/** @type {{ now: () => number }} */ opts) {
    super(opts);
    /** @type {Map<string, number>} */ this.mis = new Map(); // SYMBOL → leverage
    this.expired = false;
    this.misDown = false;
    this.marginsDown = false;
  }

  /** A stock, with its intraday leverage (null: not on Zerodha's intraday list). */
  stock(/** @type {string} */ symbol, /** @type {number} */ last, /** @type {{ leverage?: number | null, tick?: number, name?: string, upper: unknown, lower: unknown }} */ { leverage = 5, tick = 0.05, name = symbol, upper, lower } = {}) {
    this.instrument("NSE", symbol, { last, close: last, tick, name, ...(upper ? { upper } : {}), ...(lower ? { lower } : {}) });
    if (leverage) this.mis.set(symbol, leverage);
    else this.mis.delete(symbol);
  }

  expireToken() {
    this.expired = true;
  }

  _usedMargin(/** @type {number | null} */ extra = null) {
    let used = 0;
    for (const p of this.positions.values()) {
      if (p.product !== "MIS" || !p.quantity) continue;
      const it = this.inst.get(`${p.exchange}:${p.tradingsymbol}`);
      used += (Math.abs(p.quantity) * (it ? it.last : p.average_price)) / (this.mis.get(p.tradingsymbol) || 1);
    }
    if (extra) used += extra;
    return r2(used);
  }

  /** @param {string} variety @param {Form} form @param {{ by: string }} [meta] */
  _place(variety, form, meta) {
    // Zerodha's risk system: an MIS order in a stock off the intraday list, or larger than the free margin, is rejected
    if (form.product === "MIS" && form.exchange === "NSE") {
      const it = this.inst.get(`NSE:${form.tradingsymbol}`);
      const lev = this.mis.get(form.tradingsymbol);
      const pos = this.position(form.tradingsymbol);
      const reduces = pos && ((pos.quantity > 0 && form.transaction_type === "SELL") || (pos.quantity < 0 && form.transaction_type === "BUY")) && Number(form.quantity) <= Math.abs(pos.quantity);
      if (it && !reduces) {
        const reject = (/** @type {string} */ message) => {
          /** @type {Shape} */ const o = { order_id: String((this.nextOrder += 1)), parent_order_id: null, status: "REJECTED", status_message: message, variety, exchange: "NSE", tradingsymbol: form.tradingsymbol, instrument_token: it.token, transaction_type: form.transaction_type, order_type: form.order_type, product: "MIS", validity: "DAY", quantity: Number(form.quantity), pending_quantity: 0, filled_quantity: 0, cancelled_quantity: 0, price: Number(form.price || 0), trigger_price: Number(form.trigger_price || 0), average_price: 0, tag: form.tag || "", order_timestamp: "", placed_by: "API", _mods: 0, _by: "api" };
          this.orders.push(o);
          this._emit(o);
          return { id: o.order_id };
        };
        if (!lev) return reject("MIS is not allowed for this instrument (RMS).");
        const px = Number(form.price) || Number(form.trigger_price) || it.last;
        const need = (Number(form.quantity) * px) / lev;
        const free = this.funds.opening - this._usedMargin();
        if (need > free) return reject(`Insufficient funds. Required margin is ${r2(need)} but available margin is ${r2(free)}.`);
      }
    }
    return super._place(variety, form, meta);
  }

  async _fetch(/** @type {string} */ url, /** @type {Init} */ init = {}) {
    const u = new URL(url);
    if (u.pathname === "/margins/equity") {
      this.log.push({ method: "GET", path: u.pathname, form: null, at: this.now() });
      if (this.misDown) throw new Error("fetch failed (simulated)");
      return json(200, [...this.mis.entries()].map(([s, lev]) => ({ margin: r2(100 / lev), co_lower: 2, mis_multiplier: lev, tradingsymbol: s, co_upper: 8, nrml_margin: 100, mis_margin: r2(100 / lev) })).concat(Array.from({ length: 60 }, (_, i) => ({ margin: 20, co_lower: 2, mis_multiplier: 5, tradingsymbol: `ZZPAD${i}`, co_upper: 8, nrml_margin: 100, mis_margin: 20 }))));
    }
    if (this.expired && u.pathname !== "/session/token") {
      this.log.push({ method: init.method || "GET", path: u.pathname, form: null, at: this.now() });
      return bad(403, "Incorrect `api_key` or `access_token`.", "TokenException");
    }
    return super._fetch(url, init);
  }

  async _route(/** @type {URL} */ u, /** @type {string} */ method, /** @type {Form[] | Form | null} */ form) {
    const p = u.pathname;
    if (method === "POST" && p === "/margins/orders") {
      if (this.marginsDown) return bad(503, "Margin calculator unavailable", "NetworkException");
      return ok(
        (form || []).map((/** @type {Form} */ l) => {
          const it = this.inst.get(`${l.exchange}:${l.tradingsymbol}`);
          const px = Number(l.price) || Number(l.trigger_price) || (it ? it.last : 0);
          const lev = l.product === "MIS" ? this.mis.get(l.tradingsymbol) || 1 : 1;
          const value = Number(l.quantity) * px;
          const charges = r2(Math.min(20, value * 0.0003) + value * 0.00025);
          return { type: "equity", tradingsymbol: l.tradingsymbol, exchange: l.exchange, span: 0, exposure: 0, option_premium: 0, additional: 0, bo: 0, cash: 0, var: r2(value / lev), pnl: { realised: 0, unrealised: 0 }, leverage: lev, charges: { transaction_tax: r2(value * 0.00025), transaction_tax_type: "stt", exchange_turnover_charge: 0, sebi_turnover_charge: 0, brokerage: r2(Math.min(20, value * 0.0003)), stamp_duty: 0, gst: { igst: 0, cgst: 0, sgst: 0, total: 0 }, total: charges }, total: r2(value / lev) };
        })
      );
    }
    let m = p.match(/^\/orders\/iceberg$/);
    if (method === "POST" && m) {
      const legs = Number(form.iceberg_legs);
      const legQty = Number(form.iceberg_quantity);
      const qty = Number(form.quantity);
      if (!(form.order_type === "LIMIT" || form.order_type === "SL")) return bad(400, "Iceberg orders are allowed only for LIMIT and SL order types.", "InputException");
      if (!(legs >= 2 && legs <= 50)) return bad(400, "Iceberg legs must be between 2 and 50.", "InputException");
      if (!(legQty > 0 && legQty * legs >= qty)) return bad(400, "Invalid iceberg quantity.", "InputException");
      if (qty * Number(form.price) < 100000) return bad(400, "Iceberg orders are allowed only for order value above ₹1,00,000.", "InputException");
      const res = this._place("iceberg", form);
      return ok({ order_id: res.id });
    }
    m = p.match(/^\/orders\/iceberg\/(\w+)$/);
    if (m && (method === "PUT" || method === "DELETE")) return super._route(new URL(`${u.origin}/orders/regular/${m[1]}`), method, form);
    return super._route(u, method, form);
  }
}

module.exports = { KiteMock };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ margin: number, co_lower: number, mis_multiplier: number, tradingsymbol: string, co_upper: number, nrml_margin: number, mis_margin: number }} BodyRow */
/** @typedef {{ status: string, data?: DataRow[] | { order_id: string }, message?: string, error_type?: string }} Body */
/** @typedef {{ type: string, tradingsymbol: string, exchange: string, span: number, exposure: number, option_premium: number, additional: number, bo: number, cash: number, var: number, pnl: { realised: number, unrealised: number }, leverage: number, charges: Charges, total: number }} DataRow */
/** @typedef {{ transaction_tax: number, transaction_tax_type: string, exchange_turnover_charge: number, sebi_turnover_charge: number, brokerage: number, stamp_duty: number, gst: Gst, total: number }} Charges */
/** @typedef {{ igst: number, cgst: number, sgst: number, total: number }} Gst */
/** @typedef {{ exchange?: string, tradingsymbol: string, transaction_type?: string, order_type?: string, product?: string, quantity?: string | number, validity?: string, market_protection?: string, tag?: string, price?: string | number, trigger_price?: string | number, iceberg_legs?: string, iceberg_quantity?: string, variety?: string }} Form */
/** @typedef {{ method?: string, headers: Record<string, string>, body?: string, signal: AbortSignal }} Init */
/** @typedef {{ order_id: string, parent_order_id: null, status: string, status_message: string, variety: string, exchange: string, tradingsymbol: string, instrument_token: number, transaction_type: string, order_type: string, product: string, validity: string, quantity: number, pending_quantity: number, filled_quantity: number, cancelled_quantity: number, price: number, trigger_price: number, average_price: number, tag: string, order_timestamp: string, placed_by: string, _mods: number, _by: string }} Shape */
