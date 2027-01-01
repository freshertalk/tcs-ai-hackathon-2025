"use strict";
// Real fills come back to the desk (30 December 2026) — docs/architecture/55-real-feedback.md
//
//   KEEPS     every order the owner sent from the desk with the price known at that moment (trading/service.js onSent), and the grade and
//             set-up of the desk's plan for the stock then. One small record an order, collection "own_orders".
//   MEASURES  after each read of Zerodha's trades into the journal (journal-capture.js, every five minutes): what the fills gave away
//             against those prices, and what the closed trades made after charges (trading/ownrecord.js holds the rules).
//   GIVES     the measured slippage to every cost on the desk (market/costs.js useSlip) once there are enough orders, and to the work done
//             outside this process ("trading/slippage.json"); the owner's own record beside the desk's, never added to it.
//
// The owner's account only. Paper fills never come here. It reads and counts: it cannot place, change or stop an order.

const O = require("./trading/ownrecord");
const COSTS = require("./market/costs");

const COLLECTION = "own_orders";
const DOC = "trading/real-feedback.json"; // the small summary
const SLIP = "trading/slippage.json"; // sniper.js keeps its shots' fills here; the figure in use is written by this file alone
const KEEP_MS = O.RULE.days * 86400000;
const PLAN_AGE = 10 * 60000; // a plan older than this was not what the order was sent on

class RealFeedback {
  /**
   * @param journal the owner's trade journal   @param planOf (symbol, maxAgeMs) → the desk's newest trade plan card, or null
   */
  constructor(/** @type {ConstructorArgs} */ { docs, journal, planOf = () => null, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.journal = journal;
    this.planOf = planOf;
    this.now = now;
    this.log = log;
    this._map = null;
    this._key = "";
    this._own = null;
    this._slip = null;
    this.apply(docs.read(DOC, null)?.slip);
  }

  _sent() {
    if (!this._map) this._map = new Map(this.docs.items(COLLECTION).map((/** @type {Shape} */ r) => [String(r.id), r]));
    return this._map;
  }
  _save(/** @type {Shape} */ r) {
    this._sent().set(String(r.id), r);
    this.docs.putItems(COLLECTION, [r]);
    this._key = "";
  }

  /**
   * The figure every cost uses from now on: the measured one, or the assumed one again when there is none.
   * @param {SlippageOut | ReadSlip} [slip]
   */
  apply(slip) {
    this._slip = slip || null;
    COSTS.useSlip(slip ? slip.usedPct : null, slip ? slip.text : "");
  }

  /**
   * An order went to Zerodha, or a waiting one was changed (the same id again: only its prices are new).
   * @param o - { id, at, exchange, symbol, side, product, type, qty, limit, trigger, shown, last, opens }
   */
  sent(/** @type {Shape} */ o) {
    if (!o || !o.id) return;
    const was = this._sent().get(String(o.id));
    let plan = null;
    if (!was && o.opens) {
      const c = this.planOf(o.symbol, PLAN_AGE);
      if (c && c.plan && c.grade && c.grade !== "none" && c.plan.side === (o.side === "BUY" ? "long" : "short")) plan = { grade: c.grade, setup: c.setup ? c.setup.id : "level", setupName: c.setup ? c.setup.name : "Level break" };
    }
    this._save({ ...(was || {}), ...o, id: String(o.id), ...(plan || {}) });
  }

  /** A stop-loss placed in Kite itself has its price too: its trigger. So has one moved there. @param o Zerodha's own order update */
  noteOrder(/** @type {Shape2} */ o) {
    if (!o || String(o.status).toUpperCase() !== "COMPLETE" || !/^SL/.test(String(o.order_type || "")) || !(Number(o.trigger_price) > 0)) return;
    const id = String(o.order_id || "");
    const was = this._sent().get(id);
    const trigger = Number(o.trigger_price);
    if (!id || (was && was.type === o.order_type && was.trigger === trigger)) return;
    this._save({ at: this.now(), exchange: String(o.exchange || "NSE"), symbol: String(o.tradingsymbol || ""), side: o.transaction_type === "BUY" ? "BUY" : "SELL", product: String(o.product || ""), qty: Number(o.quantity) || 0, ...(was || {}), id, type: String(o.order_type), trigger });
  }

  /** Measure again when there is a new fill or order. @returns the summary */
  refresh() {
    const fills = this.journal._fillsList();
    const from = this.now() - KEEP_MS;
    const keyNow = () => `${new Date(this.now()).toISOString().slice(0, 10)}|${fills.length}|${this._sent().size}`; // a new day too: old orders leave
    if (keyNow() === this._key && this._own) return this.view();
    const old = [...this._sent().values()].filter((r) => r.at < from).map((r) => r.id);
    if (old.length && typeof this.docs.removeItems === "function") this.docs.removeItems(COLLECTION, old);
    for (const id of old) this._sent().delete(String(id));
    const by = O.fillsByOrder(fills.filter((/** @type {import("./trading/journal").Fill} */ f) => f.at >= from));
    const rows = [...this._sent().values()].map((s) => O.rowOf(/** @type {import("./trading/ownrecord").SentOrder} */ (s), by.get(`${s.side}:${s.id}`))).filter(Boolean);
    const slip = O.slippage(/** @type {Parameters<typeof O.slippage>[0]} */ (rows));
    this._own = this._trades(from);
    this._key = keyNow();
    const was = COSTS.slipPct();
    this.apply(slip);
    if (COSTS.slipPct() !== was) this.log.log(`[costs] slippage ${was}% a side is now ${COSTS.slipPct()}% (${slip.text})`);
    const at = new Date(this.now()).toISOString();
    this.docs.write(DOC, { at, slip, trades: this._own.all });
    const kept = this.docs.read(SLIP, null) || { rows: [], n: 0 };
    if (kept.slipPct !== slip.usedPct || kept.from !== slip.text) this.docs.write(SLIP, { ...kept, slipPct: slip.usedPct, from: slip.text, at });
    return this.view();
  }

  _trades(/** @type {number} */ from) {
    return O.ownTrades(
      /** @type {Parameters<typeof O.ownTrades>[0]} */ (this.journal
        .trips({ from })
        .map((t) => O.tradeOf(/** @type {Closed} */ (t), /** @type {Parameters<typeof O.tradeOf>[1]} */ (this._sent())))
        .filter(Boolean))
    );
  }

  own() {
    if (!this._own) this._own = this._trades(this.now() - KEEP_MS);
    return this._own;
  }

  /** The owner's own trades beside the desk's record of a kind of call, or "" while there are none. */
  line(/** @type {{ grade: string, setup: string }} */ kind) {
    try {
      return O.ownLine(this.own(), kind);
    } catch (err) {
      this.log.error(`[real feedback] ${err && err.message ? err.message : err}`);
      return ""; // the journal could not be read: nothing is said
    }
  }

  /** The owner's own losing record that fits an entry being written (this stock, this side, this time of day), or "". */
  warn(/** @type {{ symbol: string, side: string, min: number }} */ order) {
    try {
      return O.ownWarn(this.own(), order);
    } catch (err) {
      this.log.error(`[real feedback] ${err && err.message ? err.message : err}`);
      return ""; // the journal could not be read: nothing is said
    }
  }

  /** For the record page: { trades, slippage: { usedPct, text, … }, days, rule }. */
  view() {
    const src = COSTS.slipSource();
    return {
      days: O.RULE.days,
      trades: this.own(),
      slippage: { ...(this._slip || O.slippage([])), inUsePct: src.pct, measured: src.measured },
      rule: "Your real intraday trades at Zerodha, after its charges. Kept apart from the desk's own plans above, which are followed on 1-minute bars whether or not you took them. Paper trades are in neither.",
    };
  }
}

module.exports = { RealFeedback, COLLECTION, DOC, SLIP };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./trading/journal").TradeJournal>} TradeJournal */
/** @typedef {import("./types/records").Stored} ReadSlip */
/** @typedef {import("./trading/journal").Trip} Trip */
/** @typedef {import("./trading/ownrecord").SlippageOut} SlippageOut */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ docs: FileDocs, journal: TradeJournal, planOf?: (s: string, ms: number) => PlanSeen | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {Omit<import("./trading/ownrecord").SentOrder, "limit" | "shown"> & { limit?: number | null, shown?: number | null }} Shape */
/** @typedef {{ order_id: string, parent_order_id?: null, status: string, status_message?: string, variety?: string, exchange?: string, tradingsymbol: string, instrument_token?: number, transaction_type: string, order_type?: string, product?: string, validity?: string, quantity: number, pending_quantity?: number, filled_quantity?: number, cancelled_quantity?: number, price?: number, trigger_price?: number, average_price?: number, tag?: string, order_timestamp?: string, placed_by?: string, market_protection?: string }} Shape2 */
/** @typedef {{ grade?: string, plan?: { side?: string } | null, setup?: { id: string, name: string } | null }} PlanSeen the plan the desk had for a stock */
/** @typedef {import("./trading/journal").ClosedTrip} Closed */
