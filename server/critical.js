"use strict";
// Critical alerts (6 Dec 2026, real-time rebuild; switch "criticalAlerts").
//
// WHY    The events that matter most — a stop-loss hit, an exit, a rejected order, a loss limit, the day locked, the kill
//        switch, a Zerodha session that is missing before 9:15, a price alert — reached a page only as a popup on the trading
//        stream at that moment. A tab in the background showed it to nobody; with no tab open it was lost; with three tabs
//        open it rang three times.
//
// WHAT   One numbered, kept list (the record system/critical-alerts.json, the last 300). Each alert is added once (an `id`
//        makes a repeat a no-op), and the live hub is poked on the topic "critical" — the hub itself still carries no data:
//        a page reads GET /api/admin/alerts/critical?after=N through its normal sign-in and permission check (traders only).
//        Each person's "seen up to" number is kept too (system/critical-seen.json), so an alert pops up once across all their
//        tabs and devices, and a tab that wakes up after minutes asleep shows what it missed, in order.
//
// It only records and tells; it sends nothing to Zerodha and asks no AI model.

const crypto = require("node:crypto");

const NAME = "system/critical-alerts.json";
const SEEN = "system/critical-seen.json";
const KEEP = 300;

// what a page should do with each kind: a desktop notification (and the optional sound) for the ones that need eyes now
const NOTIFY_KINDS = new Set(["stop-hit", "exit", "rejected", "risk-lock", "loss-limit", "kill", "kite-login", "exit-proposal", "guardian", "price-alert", "fill", "sniper", "no-stop", "ops"]);

class CriticalAlerts {
  constructor(/** @type {ConstructorArgs} */ { docs = null, now = () => Date.now(), log = console, publish = () => {}, flags = null, metrics = null } = {}) {
    this.docs = docs;
    this.now = now;
    this.log = log;
    this.publish = publish;
    this.flags = flags;
    this.metrics = metrics;
    this._s = null;
  }

  _on() {
    return !this.flags || this.flags.on("criticalAlerts");
  }

  _state() {
    if (!this._s) {
      const saved = this.docs ? this.docs.read(NAME, null) : null;
      this._s = saved && Array.isArray(saved.items) ? { seq: Number(saved.seq) || 0, items: saved.items } : { seq: 0, items: [] };
    }
    return this._s;
  }

  _save() {
    if (this.docs) this.docs.write(NAME, this._s);
  }

  /**
   * Add an alert. Returns the alert, or null (switched off, empty, or already added under the same id).
   * @param a - { id?, kind, level: info|ok|warn|warning|danger, title, body, symbol?, at? }
   */
  add(/** @type {AlertIn} */ a = {}) {
    if (!this._on()) return null;
    const title = String(a.title || "").slice(0, 140);
    const body = String(a.body || a.text || "").slice(0, 600);
    if (!title && !body) return null;
    const s = this._state();
    const id = String(a.id || "").slice(0, 120) || crypto.randomBytes(6).toString("hex");
    if (s.items.some((/** @type {Alert} */ x) => x.id === id)) return null;
    const level = a.level === "warning" ? "warn" : ["info", "ok", "warn", "danger"].includes(/** @type {string} */ (a.level)) ? /** @type {string} */ (a.level) : "info";
    const kind = String(a.kind || "notice").slice(0, 40);
    const item = {
      seq: ++s.seq,
      id,
      at: a.at || new Date(this.now()).toISOString(),
      kind,
      level,
      title,
      body,
      symbol: a.symbol ? String(a.symbol).slice(0, 30) : "",
      notify: a.notify !== undefined ? Boolean(a.notify) : NOTIFY_KINDS.has(kind) || level === "danger",
      paper: Boolean(a.paper),
    };
    s.items.push(item);
    if (s.items.length > KEEP) s.items.splice(0, s.items.length - KEEP);
    this._save();
    if (this.metrics) this.metrics.inc("critical.added", 1, { kind });
    try {
      this.publish(item);
    } catch (_) {
      /* the pages also ask on their own when they wake */
    }
    return item;
  }

  /** Alerts after `seq` (oldest first), at most `limit`. `reset` true: the list started again (a fresh record) — re-read all. */
  since(/** @type {number} */ seq = 0, /** @type {number} */ limit = 100) {
    const s = this._state();
    const n = Number(seq) || 0;
    const items = s.items.filter((/** @type {Alert} */ x) => x.seq > n).slice(-Math.max(1, Math.min(300, limit)));
    return { seq: s.seq, items, reset: n > s.seq };
  }

  /** The person's "seen up to" number (an alert is popped up once across all their tabs and devices). */
  seen(/** @type {string} */ email) {
    if (!this.docs || !email) return 0;
    const m = this.docs.read(SEEN, {}) || {};
    return Number(m[String(email).toLowerCase()]) || 0;
  }

  markSeen(/** @type {string} */ email, /** @type {number} */ seq) {
    if (!this.docs || !email) return 0;
    const key = String(email).toLowerCase();
    const m = { ...(this.docs.read(SEEN, {}) || {}) };
    const n = Math.min(Number(seq) || 0, this._state().seq);
    if (n > (Number(m[key]) || 0)) {
      m[key] = n;
      this.docs.write(SEEN, m);
    }
    return Number(m[key]) || 0;
  }

  status() {
    const s = this._state();
    return { on: this._on(), seq: s.seq, kept: s.items.length, last: s.items.length ? s.items[s.items.length - 1].at : null };
  }
}

/**
 * An order update from Zerodha's stream → a critical alert, or null for the ones that are not (OPEN, TRIGGER PENDING…).
 * A stop order that completes AND closes what is held is a stop hit; a rejected order always tells; other fills are kept quieter.
 * @param held  "long" | "short" when a position in this stock was open when the order filled, else "" (30 Dec 2026: "buy above ₹812" is
 *              a stop order too, and its fill was announced as "stop-loss hit" the moment the trade began)
 * @returns {AlertIn | null}
 */
function alertForOrder(/** @type {OrderUpdate} */ o, /** @type {string} */ held = "") {
  if (!o || !o.order_id) return null;
  const st = String(o.status || "").toUpperCase();
  const sym = String(o.tradingsymbol || "");
  const side = String(o.transaction_type || "");
  const qty = Number(o.filled_quantity) || Number(o.quantity) || 0;
  const avg = Number(o.average_price) || 0;
  const type = String(o.order_type || "").toUpperCase();
  if (st === "REJECTED") return { id: `order:${o.order_id}:REJECTED`, kind: "rejected", level: "danger", symbol: sym, title: `${sym}: order rejected`, body: `${side} ${Number(o.quantity) || 0} ${sym} was rejected by Zerodha${o.status_message ? `: ${String(o.status_message).slice(0, 200)}` : "."}` };
  const stop = type === "SL" || type === "SL-M";
  const closes = (held === "long" && side === "SELL") || (held === "short" && side === "BUY");
  if (st === "COMPLETE" && stop && !closes) return { id: `order:${o.order_id}:COMPLETE`, kind: "fill", level: "warn", symbol: sym, title: `${sym}: stop order filled, ${side === "SELL" ? "sold" : "bought"} ${qty}`, body: `${side} ${qty} ${sym} filled at ₹${avg.toFixed(2)} when its trigger price was reached.`, notify: true };
  if (st === "COMPLETE" && stop) return { id: `order:${o.order_id}:COMPLETE`, kind: "stop-hit", level: "danger", symbol: sym, title: `${sym}: stop-loss hit`, body: `${side} ${qty} ${sym} filled at ₹${avg.toFixed(2)} (stop order).` };
  if (st === "COMPLETE") return { id: `order:${o.order_id}:COMPLETE`, kind: "fill", level: "ok", symbol: sym, title: `${sym}: ${side === "SELL" ? "sold" : "bought"} ${qty}`, body: `${side} ${qty} ${sym} filled at ₹${avg.toFixed(2)}.`, notify: false };
  return null;
}

module.exports = { CriticalAlerts, alertForOrder };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./flags").Flags>} Flags */
/** @typedef {InstanceType<typeof import("./metrics").Metrics>} Metrics */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ docs?: FileDocs | null, now?: () => number, log?: Log, publish?: (item: Alert) => unknown, flags?: Flags | null, metrics?: Metrics | null }} ConstructorArgs */
/** @typedef {{ id?: string, kind?: string, level?: string, symbol?: string, title?: string, body?: string, text?: string, at?: string, notify?: boolean, paper?: boolean }} AlertIn */
/** @typedef {{ seq: number, id: string, at: string, kind: string, level: string, title: string, body: string, symbol: string, notify: boolean, paper: boolean }} Alert */
/** @typedef {{ order_id: string, parent_order_id?: null, status: string, status_message?: string, variety?: string, exchange?: string, tradingsymbol: string, instrument_token?: number, transaction_type: string, order_type?: string, product?: string, validity?: string, quantity: number, pending_quantity?: number, filled_quantity?: number, cancelled_quantity?: number, price?: number, trigger_price?: number, average_price?: number, tag?: string, order_timestamp?: string, placed_by?: string, market_protection?: string }} OrderUpdate */
