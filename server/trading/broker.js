"use strict";
// Zerodha Kite Connect v3 — the account side: funds, holdings, positions, the order book,
// trades, and placing / modifying / cancelling orders.
//
// This is the only file in the project that can send an order to Zerodha. It is used by
// server/trading/service.js alone, which checks the trading switch, the limits and the
// inputs before anything gets here. The market-data client (server/market/kite.js) and the
// AI folder (server/ai) cannot reach it; tests enforce that.
//
// Docs: https://kite.trade/docs/connect/v3/orders/ · /portfolio/ · /user/
//   place     POST   /orders/:variety           (form-encoded)
//   modify    PUT    /orders/:variety/:order_id
//   cancel    DELETE /orders/:variety/:order_id
//   book      GET    /orders · GET /orders/:order_id (history) · GET /trades
//   portfolio GET    /portfolio/holdings · GET /portfolio/positions
//   funds     GET    /user/margins
//   pre-trade POST   /margins/orders            (JSON; a calculation — places nothing)
//   charges   POST   /charges/orders            (JSON; the virtual contract note: Zerodha's own charges for orders — a calculation only)
//   GTT       GET · POST /gtt/triggers · PUT · DELETE /gtt/triggers/:id   (a stop that survives the night; 5 Dec 2026, for the
//             Risk Guardian — docs/architecture/26-risk-guardian.md. A GTT places a LIMIT order when its trigger is hit.)
// Since 1 April 2026 Zerodha accepts API orders only from the static IP registered on the
// Kite Connect app (SEBI's retail-algo rules); reads work from anywhere.

const { KiteError, Throttle, API } = require("../market/kite");
const { governorFor, bucketFor } = require("../kite-governor");
const { getCurrent: currentFlags } = require("../flags");
const checks = require("./checks"); // each answer is looked at before it is used

async function parse(/** @type {JsonOut | TwiceOut | Response} */ res) {
  let body = null;
  try {
    body = await res.json();
  } catch (_) {
    /* not JSON */
  }
  // 31 Dec 2026: accepted (HTTP 200), but the answer was cut off on its way or is not Zerodha's. For an order that is not a refusal: it may be
  // at the exchange. It was told as "Zerodha refused it", and a second press would have doubled the position. As a network failure it is
  // "uncertain", and the order book is asked.
  if (res.ok && !(body && typeof body === "object" && body.status)) throw new KiteError("Zerodha's answer did not arrive whole", { type: "NetworkException", status: res.status });
  if (!res.ok || !body || body.status !== "success") {
    throw new KiteError((body && body.message) || `Kite answered HTTP ${res.status}`, { type: body && body.error_type, status: res.status });
  }
  return body.data;
}

const n = (/** @type {unknown} */ x) => (Number.isFinite(Number(x)) ? Number(x) : 0);

/** A position as the desk shows it. P&L follows Zerodha's own formula. */
/**
 * 31 Dec 2026: shares sold out of the HOLDINGS come from Zerodha as a negative CNC row whose P&L moves with the price, as a short's
 * would. Equity cannot be short in delivery: nothing is open and nothing is won or lost on it after the sale. "Exit all" and the Risk
 * Guardian bought such shares back at the market, and every daily limit counted a pretend profit or loss on them. So the row is
 * handed on closed: quantity 0, `soldHolding` the number sold, and only what was both bought and sold as its P&L.
 * @returns {Row}
 */
function ownSale(/** @type {Row} */ row) {
  if (!(row.product === "CNC" && row.quantity < 0 && (row.exchange === "NSE" || row.exchange === "BSE"))) return row;
  const both = Math.min(row.buyQty, row.sellQty);
  const pnl = both > 0 ? Math.round(both * (row.sellPrice - row.buyPrice) * 100) / 100 : 0;
  return { ...row, quantity: 0, soldHolding: -row.quantity, pnl, m2m: pnl, realised: pnl, unrealised: 0 };
}

function shapePosition(/** @type {KitePosition} */ p) {
  return ownSale({
    exchange: String(p.exchange),
    symbol: String(p.tradingsymbol),
    token: p.instrument_token,
    product: String(p.product), // the three are there: checks.positions left out any line without them
    quantity: n(p.quantity),
    overnight: n(p.overnight_quantity),
    multiplier: n(p.multiplier) || 1,
    average: n(p.average_price),
    last: n(p.last_price),
    close: n(p.close_price),
    pnl: n(p.pnl),
    m2m: n(p.m2m),
    realised: n(p.realised),
    unrealised: n(p.unrealised),
    buyQty: n(p.buy_quantity),
    buyPrice: n(p.buy_price),
    buyValue: n(p.buy_value),
    sellQty: n(p.sell_quantity),
    sellPrice: n(p.sell_price),
    sellValue: n(p.sell_value),
    dayBuyQty: n(p.day_buy_quantity),
    daySellQty: n(p.day_sell_quantity),
  });
}

function shapeHolding(/** @type {KiteHolding} */ h) {
  return {
    exchange: h.exchange,
    symbol: h.tradingsymbol,
    token: h.instrument_token,
    isin: h.isin || "",
    product: h.product || "CNC",
    quantity: n(h.quantity),
    t1: n(h.t1_quantity),
    used: n(h.used_quantity),
    collateral: n(h.collateral_quantity),
    average: n(h.average_price),
    last: n(h.last_price),
    close: n(h.close_price),
    pnl: n(h.pnl),
    dayChange: n(h.day_change),
    dayChangePct: n(h.day_change_percentage),
  };
}

/** The fields every order must carry are checked before this (checks.js). @returns {import("../types/trading").Order} */
function shapeOrder(/** @type {KiteOrder} */ o) {
  return {
    id: String(o.order_id || ""),
    parentId: o.parent_order_id || null,
    exchangeId: o.exchange_order_id || null,
    status: String(o.status || ""),
    message: o.status_message || o.status_message_raw || "",
    variety: o.variety || "regular",
    exchange: /** @type {string} */ (o.exchange),
    symbol: /** @type {string} */ (o.tradingsymbol),
    token: o.instrument_token,
    side: /** @type {import("../types/trading").Side} */ (o.transaction_type),
    type: /** @type {import("../types/trading").OrderType} */ (o.order_type),
    product: /** @type {string} */ (o.product),
    validity: o.validity,
    quantity: n(o.quantity),
    pending: n(o.pending_quantity),
    filled: n(o.filled_quantity),
    cancelled: n(o.cancelled_quantity),
    price: n(o.price),
    trigger: n(o.trigger_price),
    average: n(o.average_price),
    tag: o.tag || "",
    placedAt: o.order_timestamp || null,
    exchangeAt: o.exchange_update_timestamp || o.exchange_timestamp || null,
    placedBy: o.placed_by || "",
  };
}

/** @returns {import("../types/trading").Trade} */
function shapeTrade(/** @type {KiteTrade} */ t) {
  return {
    id: String(t.trade_id || ""),
    orderId: String(t.order_id || ""),
    exchange: /** @type {string} */ (t.exchange),
    symbol: /** @type {string} */ (t.tradingsymbol),
    side: /** @type {"BUY" | "SELL"} */ (t.transaction_type),
    product: /** @type {string} */ (t.product),
    quantity: n(t.quantity),
    price: n(t.average_price),
    at: t.fill_timestamp || t.exchange_timestamp || t.order_timestamp || null,
  };
}

function shapeSegment(/** @type {import("../types/kite").KiteSegment | null | undefined} */ sent) {
  const s = checks.segment(sent);
  if (!s) return null;
  /** @type {Partial<NonNullable<typeof s.available>>} */ const a = s.available || {};
  /** @type {Partial<NonNullable<typeof s.utilised>>} */ const u = s.utilised || {};
  return {
    enabled: Boolean(s.enabled),
    net: n(s.net),
    available: { cash: n(a.cash), opening: n(a.opening_balance), live: n(a.live_balance), payin: n(a.intraday_payin), collateral: n(a.collateral), adhoc: n(a.adhoc_margin) },
    used: {
      debits: n(u.debits),
      exposure: n(u.exposure),
      span: n(u.span),
      optionPremium: n(u.option_premium),
      holdingSales: n(u.holding_sales),
      delivery: n(u.delivery),
      m2mRealised: n(u.m2m_realised),
      m2mUnrealised: n(u.m2m_unrealised),
      payout: n(u.payout),
    },
  };
}

/** Zerodha's own figure for what an order needs and costs. */
function shapeMargin(/** @type {KiteMargin} */ m) {
  const c = (m && m.charges) || {};
  /** @type {Partial<NonNullable<typeof c.gst>>} */ const g = c.gst || {};
  return {
    exchange: m.exchange,
    symbol: m.tradingsymbol,
    required: checks.margin(m), // null: not known, never "nothing is needed"
    var: n(m.var),
    span: n(m.span),
    exposure: n(m.exposure),
    premium: n(m.option_premium),
    leverage: n(m.leverage) || 1,
    charges: { total: n(c.total), brokerage: n(c.brokerage), tax: n(c.transaction_tax), taxType: String(c.transaction_tax_type || ""), exchange: n(c.exchange_turnover_charge), sebi: n(c.sebi_turnover_charge), stampDuty: n(c.stamp_duty), gst: n(g.total) },
  };
}

/**
 * One row of the virtual contract note: Zerodha's own charges for one order, in the journal's heads. DP charges are not in it
 * (the depository bills them for a delivery sale); the journal keeps its estimate of those.
 */
function shapeCharges(/** @type {KiteMargin} */ r) {
  const c = (r && r.charges) || {};
  const g = c.gst || {};
  if (checks.charges(c) === null) throw new KiteError("Zerodha's charges could not be read", { type: "DataException", status: 200 });
  const parts = { brokerage: n(c.brokerage) || 0, stt: n(c.transaction_tax) || 0, exchange: n(c.exchange_turnover_charge) || 0, sebi: n(c.sebi_turnover_charge) || 0, gst: n(g.total) || 0, stamp: n(c.stamp_duty) || 0 };
  return { parts, total: n(c.total) || Object.values(parts).reduce((a, v) => a + v, 0), taxType: String(c.transaction_tax_type || "") };
}

/** A GTT as the desk reads it: one line per trigger, whatever its number of legs. */
function shapeGtt(/** @type {KiteGtt} */ g) {
  const c = (g && g.condition) || {};
  const orders = (g && Array.isArray(g.orders) && g.orders) || [];
  const o = orders[0] || {};
  return {
    id: Number(g.id) || 0,
    status: String(g.status || ""),
    type: String(g.type || ""),
    legs: orders.length,
    exchange: c.exchange || o.exchange || "",
    symbol: c.tradingsymbol || o.tradingsymbol || "",
    trigger: n((c.trigger_values || [])[0]),
    triggers: (c.trigger_values || []).map(n),
    last: n(c.last_price),
    side: o.transaction_type || "",
    quantity: n(o.quantity),
    price: n(o.price),
    product: o.product || "",
    createdAt: g.created_at || null,
    updatedAt: g.updated_at || null,
    expiresAt: g.expires_at || null,
  };
}

/** Kite's own parameters for a single-leg GTT (a stop that places one LIMIT order). */
function gttForm(/** @type {{ exchange: string, symbol: string, side: string, quantity: number, product: string, trigger: number, price: number, last: number }} */ { exchange, symbol, side, quantity, product, trigger, price, last }) {
  return {
    type: "single",
    condition: JSON.stringify({ exchange, tradingsymbol: symbol, trigger_values: [trigger], last_price: last }),
    orders: JSON.stringify([{ exchange, tradingsymbol: symbol, transaction_type: side, quantity, order_type: "LIMIT", product, price }]),
  };
}

const ASK_AGAIN = new Set(["/portfolio/positions", "/orders", "/user/margins"]);
const READ_MS = 9000; // the longest such a read may take in all

class KiteBroker {
  constructor(/** @type {{ apiKey: string, accessToken: string, fetchImpl?: (url: string, init?: any) => Promise<Res>, gapMs?: number, governor?: Governor | null }} */ { apiKey, accessToken, fetchImpl = globalThis.fetch, gapMs = 110, governor }) {
    this.apiKey = apiKey;
    this.accessToken = accessToken;
    this.fetch = fetchImpl;
    /** Told after every write, whatever came of it (the trading service drops what it had read). @type {(() => void) | null} */ this.onWrite = null;
    // one queue for reads and writes alike: Zerodha allows 10 requests a second
    this.throttle = new Throttle(gapMs);
    this.againMs = 3000;
    // 6 Dec 2026: the API key's shared budget (kite-governor.js) — the same one the market client uses — with its quote,
    // order and "other" buckets and priority lanes. The throttle above stays for when the "kiteGovernor" switch is off.
    // (gapMs 0 = a simulator or a test that asked for no spacing: no budget either)
    this.governor = governor !== undefined ? governor : gapMs === 0 ? null : governorFor(apiKey);
  }

  /**
   * 1 Jan 2027: what an exit waits for (positions, orders, funds) is asked again after three seconds without an answer, and the first
   * answer to come is used. One stuck connection kept "Exit all" waiting for 15 seconds, and then nothing could be prepared. Reads only:
   * an order, a change or a cancel is sent once, always.
   */
  async _twice(/** @type {(signal: AbortSignal) => Promise<Res>} */ ask) {
    const first = new AbortController();
    const second = new AbortController();
    const go = (/** @type {AbortController} */ c, /** @type {number} */ ms) => ask(AbortSignal.any([c.signal, AbortSignal.timeout(ms)]));
    const one = go(first, READ_MS);
    const late = new Promise((resolve) => AbortSignal.timeout(this.againMs).addEventListener("abort", () => resolve(null), { once: true }));
    const quick = await Promise.race([one, late]); // a refusal (a throw) is told at once: only silence is asked again
    if (quick) return quick;
    const two = go(second, READ_MS - this.againMs);
    const got = await Promise.any([one.then((r) => ({ r, other: second })), two.then((r) => ({ r, other: first }))]).catch((err) => {
      throw (err && err.errors && err.errors[0]) || err;
    });
    got.other.abort();
    return got.r;
  }

  /** What Zerodha answers, as sent: each reader checks what it uses. @param {string} method @param {string} p @param {Record<string, any> | null} [form] @param {object[]} [json] @returns {Promise<any>} */
  _req(method, p, form, json) {
    const again = method === "GET" && ASK_AGAIN.has(p);
    const ask = (/** @type {AbortSignal} */ signal) =>
      this.fetch(`${API}${p}`, {
        method,
        headers: {
          "X-Kite-Version": "3",
          Authorization: `token ${this.apiKey}:${this.accessToken}`,
          ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : json ? { "Content-Type": "application/json" } : {}),
        },
        body: form ? new URLSearchParams(form).toString() : json ? JSON.stringify(json) : undefined,
        signal,
      });
    const send = () => (again ? this._twice(ask) : ask(AbortSignal.timeout(15000)));
    // a write (order, change, cancel, GTT…) tells the owner's read cache that what it holds may be out of date — whatever the
    // answer, since even a failed or lost write may have reached Zerodha (6 Dec 2026)
    const tell = method !== "GET" && typeof this.onWrite === "function" && !/^\/(margins|charges)\//.test(p) ? this.onWrite : null;
    const done = (/** @type {any} */ x) => {
      if (tell) tell();
      return x;
    };
    const fail = (/** @type {KiteError2 | Error} */ err) => {
      if (tell) tell();
      if (again && err && (err.name === "TimeoutError" || err.name === "AbortError")) throw Object.assign(new Error("Zerodha did not answer in time"), { name: err.name });
      throw err;
    };
    if (this.governor && currentFlags().on("kiteGovernor")) return this.governor.run(bucketFor(method, p), send, { write: method !== "GET" }).then(parse).then(done, fail);
    return this.throttle.run(async () => parse(await send())).then(done, fail);
  }

  async funds() {
    const d = (await this._req("GET", "/user/margins")) || {};
    return { equity: shapeSegment(d.equity), commodity: shapeSegment(d.commodity) };
  }

  async holdings() {
    return checks.holdings(await this._req("GET", "/portfolio/holdings")).map(shapeHolding);
  }

  async positions() {
    const d = checks.positions((await this._req("GET", "/portfolio/positions")) || {});
    const shaped = { net: d.net.map(shapePosition), day: d.day.map(shapePosition) };
    // a line whose quantity cannot be said: it is not "closed", so the read has failed; an exit still gets the lines that were read
    if (d.lost.length) throw checks.unread("positions", { ...shaped, lost: d.lost });
    return d.whole ? shaped : { ...shaped, unsure: true };
  }

  async orders() {
    const { rows, whole } = checks.orders(await this._req("GET", "/orders"));
    const book = rows.map(shapeOrder);
    if (!whole) throw checks.unread("order book", book);
    return book;
  }

  async orderHistory(/** @type {string} */ id) {
    return ((await this._req("GET", `/orders/${encodeURIComponent(id)}`)) || []).map(shapeOrder);
  }

  async trades() {
    return checks.trades(await this._req("GET", "/trades")).map(shapeTrade);
  }

  /**
   * What these orders would need in margin and cost in charges, by Zerodha's own calculator.
   * A calculation only: nothing is placed, changed or reserved by this call.
   */
  async orderMargins(/** @type {JsonRow[]} */ legs) {
    return ((await this._req("POST", "/margins/orders", null, legs)) || []).map(shapeMargin);
  }

  /**
   * Zerodha's own charges (brokerage, STT, exchange and SEBI fees, GST, stamp duty) for executed orders — the virtual contract
   * note. A calculation only: nothing is placed. Each order: { order_id, exchange, tradingsymbol, transaction_type, variety,
   * product, order_type, quantity, average_price }; the answer comes back in the same order.
   */
  async orderCharges(/** @type {ChargeQueueRowOrder[]} */ orders) {
    const rows = (await this._req("POST", "/charges/orders", null, orders)) || [];
    return rows.map(shapeCharges);
  }

  /**
   * The last traded price of instruments, by Zerodha's own key ("NSE:INFY" → 1512.5). A read: nothing is placed. The trading
   * service uses it to judge the value of an order that carries no price of its own (3 Dec 2026).
   */
  async ltp(/** @type {string[]} */ keys) {
    const list = (Array.isArray(keys) ? keys : [keys]).slice(0, 50);
    const d = (await this._req("GET", `/quote/ltp?${list.map((k) => `i=${encodeURIComponent(k)}`).join("&")}`)) || {};
    /** @type {Record<string, number>} */ const out = {};
    for (const k of list) if (d[k] && Number(d[k].last_price) > 0) out[k] = Number(d[k].last_price);
    return out;
  }

  /** @param form  Kite's own parameter names, already checked by the trading service */
  async place(/** @type {string} */ variety, /** @type {FormForm} */ form) {
    const d = await this._req("POST", `/orders/${encodeURIComponent(variety)}`, form);
    if (!(d && d.order_id)) throw new KiteError("Zerodha's answer held no order number", { type: "NetworkException", status: 200 });
    return { orderId: String(d.order_id) };
  }

  async modify(/** @type {string} */ variety, /** @type {string} */ id, /** @type {Form} */ form) {
    const d = await this._req("PUT", `/orders/${encodeURIComponent(variety)}/${encodeURIComponent(id)}`, form);
    return { orderId: String((d && d.order_id) || id) };
  }

  async cancel(/** @type {string} */ variety, /** @type {string} */ id) {
    const d = await this._req("DELETE", `/orders/${encodeURIComponent(variety)}/${encodeURIComponent(id)}`);
    return { orderId: String((d && d.order_id) || id) };
  }

  /* ----- GTT: good-till-triggered stops (the trading service checks every one before it gets here) ----- */

  async gtts() {
    return ((await this._req("GET", "/gtt/triggers")) || []).map(shapeGtt);
  }

  /** @param g - { exchange, symbol, side, quantity, product, trigger, price, last } — already checked by the trading service */
  async placeGtt(/** @type {GttFormOut} */ g) {
    const d = await this._req("POST", "/gtt/triggers", gttForm(g));
    return { gttId: Number(d && d.trigger_id) || 0 };
  }

  async modifyGtt(/** @type {number} */ id, /** @type {GttFormOut} */ g) {
    const d = await this._req("PUT", `/gtt/triggers/${encodeURIComponent(id)}`, gttForm(g));
    return { gttId: Number((d && d.trigger_id) || id) || 0 };
  }

  async deleteGtt(/** @type {number} */ id) {
    const d = await this._req("DELETE", `/gtt/triggers/${encodeURIComponent(id)}`);
    return { gttId: Number((d && d.trigger_id) || id) || 0 };
  }
}

module.exports = { KiteBroker, shapePosition, shapeTrade };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../market/kite").KiteError>} KiteError2 */
/** @typedef {import("../types/kite").KitePosition} KitePosition */
/** @typedef {import("../types/kite").KiteHolding} KiteHolding */
/** @typedef {import("../types/kite").KiteOrder} KiteOrder */
/** @typedef {import("../types/kite").KiteTrade} KiteTrade */
/** @typedef {import("../types/kite").KiteMargin} KiteMargin */
/** @typedef {import("../types/kite").KiteGtt} KiteGtt */
/** @typedef {import("../riskguardian/sim").JsonOut} JsonOut */
/** @typedef {import("./journal").ChargeQueueRowOrder} ChargeQueueRowOrder */
/** @typedef {import("./service").FormForm} FormForm */
/** @typedef {import("./service").GttFormOut} GttFormOut */
/** @typedef {NonNullable<ReturnType<typeof shapeGtt>>} GttOut */
/** @typedef {NonNullable<Awaited<ReturnType<KiteBroker["_twice"]>>>} TwiceOut */
/** @typedef {{ exchange: string, symbol: string, token?: number, product: string, quantity: number, overnight: number, multiplier: number, average: number, last: number, close: number, pnl: number, m2m: number, realised: number, unrealised: number, buyQty: number, buyPrice: number, buyValue: number, sellQty: number, sellPrice: number, sellValue: number, dayBuyQty: number, daySellQty: number, soldHolding?: number, qty?: number }} Row */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<typeof parse>>>[number]["condition"]>} ParseRowCondition */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<typeof parse>>>[number]["orders"]>[number]} ParseRowOrder */
/** @typedef {{ exchange?: string, tradingsymbol?: string, transaction_type?: string, variety?: string, product?: string, order_type?: string, quantity?: number, price?: number, trigger_price?: number, order_id?: string, average_price?: number, parent_order_id?: null, status?: string, status_message?: string, instrument_token?: number, validity?: string, pending_quantity?: number, filled_quantity?: number, cancelled_quantity?: number, tag?: string, order_timestamp?: string, placed_by?: string, market_protection?: string, type?: string, span?: number, exposure?: number, option_premium?: number, additional?: number, bo?: number, cash?: number, var?: number, pnl?: { realised: number, unrealised: number }, leverage?: number, charges?: Charges, total?: number, trade_id?: string, fill_timestamp?: string, id?: number, condition?: ParseRowCondition, orders?: ParseRowOrder[], created_at?: string, updated_at?: string }} JsonRow */
/** @typedef {{ transaction_tax: number, transaction_tax_type: string, exchange_turnover_charge: number, sebi_turnover_charge: number, brokerage: number, stamp_duty: number, gst: Gst, total: number }} Charges */
/** @typedef {{ igst: number, cgst: number, sgst: number, total: number }} Gst */
/** @typedef {{ price?: string, quantity?: string, order_type?: string, trigger_price?: string }} Form */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof shapeCharges>>["parts"]>} ChargesParts */
/** @typedef {import("../market/kite").Res} Res */
/** @typedef {InstanceType<typeof import("../kite-governor").KiteGovernor>} Governor */
