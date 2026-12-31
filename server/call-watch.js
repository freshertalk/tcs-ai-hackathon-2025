"use strict";
// Messages for the trader who is away from the screen (30 Dec 2026): a watchlist stock's live call turned to a real side, the
// trigger a waiting call named was touched, an open position's price came close to its stop. One look every 15 seconds in the
// session, on the price alerts' timer (alert-watch.js). It decides nothing and works no call out: the calls are the Watchlist's
// own (watchboard.js), the stops the Risk Guardian's.
//
//   TWO KINDS   "calls" and "stops", each with its switch (notify.js). "stops" is on. "calls" is off until the owner turns it on
//               or its record is proven, and every such message says in a few words what that record is.
//   HOW OFTEN   the same thing about a stock at most once in 20 minutes, and 12 a day, counted for each kind: calls never use up a
//               stop's message, and "touched its trigger" never keeps back "turned LONG" a few minutes later (31 Dec 2026)
//
// What was said is kept for the day, so a restart repeats nothing.

const { BRAND } = require("./brand");
const { clockAt } = require("./market/session");

const NAME = "market/call-watch.json"; // { day, state: { SBIN: "wait-long" }, touched: { "SBIN:long": true }, near: { key: true }, at: { "calls:SBIN": ms }, n: { calls: 3 } }
const IST = 5.5 * 3600000;
const GAP_MS = 20 * 60000;
const MAX_A_DAY = 12;
const NEAR_R = 0.25; // of the first risk: this close to the stop is told …
const CLEAR_R = 0.5; // … and may be told again once the price has been this far away from it
const { istDate, num } = require("./figures");
const rs = (/** @type {number} */ x) => `₹${Number(x).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

class CallWatch {
  /**
   * @param calls      async () → { SBIN: a live call as watchboard.js keeps it, … } for the watchlist
   * @param prices     (symbol, since ms) → { last, high, low } since then, or null
   * @param positions  () → [{ key, symbol, side, last, stop, risk }]: risk = the first distance from entry to stop, a share
   * @param wanted     (kind) → would anybody receive this kind now?
   * @param send       (text, kind) → a promise
   * @param callWord   () → the measured record of the calls, in a few words
   */
  constructor(/** @type {ConstructorArgs} */ { docs = null, calls = async () => ({}), prices = () => null, positions = () => [], wanted = () => false, send = async () => {}, callWord = null, isOpen = () => false, now = () => Date.now(), log = console } = {}) {
    this.docs = docs;
    this.calls = calls;
    this.prices = prices;
    this.positions = positions;
    this.wanted = wanted;
    this.send = send;
    this.isOpen = isOpen;
    this.now = now;
    this.log = log;
    this.callWord = callWord || (() => "not proven after costs");
    this.d = (docs && docs.read(NAME, null)) || {};
    this.lookedAt = 0;
    /** @type {Map<string, { at: number, last: number }>} */ this.lastPx = new Map(); // symbol → { at, last }: the price at the look before
    this.busy = false;
  }

  /** One look. @returns the messages sent */
  async look() {
    const now = this.now();
    if (this.busy || !this.isOpen(now)) return [];
    this.busy = true;
    /** @type {string[]} */
    this.out = [];
    const before = JSON.stringify(this.d);
    if (this.d.day !== istDate(now)) this.d = { day: istDate(now), state: {}, touched: {}, near: {}, at: {}, n: {} };
    try {
      if (this.wanted("stops")) for (const p of this.positions() || []) this._stop(p);
      if (this.wanted("calls")) {
        const since = Math.max(this.lookedAt, now - 60000);
        for (const [symbol, call] of Object.entries((await this.calls()) || {})) this._call(symbol, call, since);
      }
    } catch (err) {
      this.log.error(`[calls] ${err && err.message ? err.message : err}`);
    } finally {
      this.lookedAt = now;
      this.busy = false;
      if (this.docs && JSON.stringify(this.d) !== before) this.docs.write(NAME, this.d);
    }
    return this.out;
  }

  /** Close to the stop, or past it. Told on coming near, not while it stays there. */
  _stop(/** @type {Watched} */ { key, symbol, side, last, stop, risk: firstRisk }) {
    const risk = /** @type {number} */ (firstRisk);
    if (!num(last) || !num(stop) || !(risk > 0)) return;
    const room = side === "short" ? stop - last : last - stop;
    if (room > CLEAR_R * risk) delete this.d.near[key];
    if (room > NEAR_R * risk || this.d.near[key]) return;
    const where = room > 0 ? `is ${rs(room)} from its stop` : "is at or past its stop";
    if (this._say("stops", symbol, `⚠️ ${symbol} (${side}) ${where}\nNow ${rs(last)}, stop ${rs(stop)}. Check that the stop order stands at Zerodha.`)) this.d.near[key] = true;
  }

  _call(/** @type {string} */ symbol, /** @type {Call} */ call, /** @type {number} */ since) {
    if (!call || !call.available) return;
    const was = this.d.state[symbol];
    this.d.state[symbol] = call.state;
    const record = `Record of these calls: ${this.callWord()}.`;
    // the first reading of the day is only noted: it is no change
    if (was && was !== call.state && (call.state === "long" || call.state === "short")) {
      const p = call.plan;
      const plan = p ? `Entry ${rs(p.entry)}, stop ${rs(p.stop)}${num(p.target) ? `, target ${rs(p.target)}` : ""}.\n` : "";
      this._say("calls", symbol, `${call.state === "long" ? "▲" : "▼"} ${symbol}: the live call turned ${call.state.toUpperCase()}\n${plan}${record}`, call.state);
      return;
    }
    const side = call.state === "wait-long" ? "long" : call.state === "wait-short" ? "short" : "";
    const trigger = side && call.triggers ? call.triggers[side] : null;
    if (!num(trigger) || this.d.touched[`${symbol}:${side}`]) return;
    const px = this.prices(symbol, since);
    if (!px) return;
    // touched = reached from the other side: a call that waits for a pullback to ₹805 at ₹839 has not touched anything (31 Dec 2026)
    const before = this.lastPx.get(symbol);
    const now = this.now();
    this.lastPx.set(symbol, { at: now, last: px.last });
    const from = before && now - before.at <= 60000 ? before.last : side === "long" ? px.low : px.high;
    if (!(side === "long" ? px.high >= trigger && from <= trigger : px.low <= trigger && from >= trigger)) return;
    if (this._say("calls", symbol, `${side === "long" ? "▲" : "▼"} ${symbol} touched its ${side} trigger ${rs(trigger)} (now ${rs(px.last)})\nThe call still waits: it is not a trade yet.\n${record}`, "touch")) this.d.touched[`${symbol}:${side}`] = true;
  }

  /** @param what which thing about the stock it says @returns true when it was sent, false when that or the day has had its share */
  _say(/** @type {string} */ kind, /** @type {string} */ symbol, /** @type {string} */ text, /** @type {string} */ what = "") {
    const now = this.now();
    const id = `${kind}:${symbol}${what ? `:${what}` : ""}`;
    if (now - (this.d.at[id] || 0) < GAP_MS || (this.d.n[kind] || 0) >= MAX_A_DAY) return false;
    this.d.at[id] = now;
    this.d.n[kind] = (this.d.n[kind] || 0) + 1;
    const full = `${text}\n(${BRAND.name} · ${clockAt(now)} · nothing was traded)`;
    /** @type {string[]} */ (this.out).push(full);
    Promise.resolve()
      .then(() => this.send(full, kind))
      .catch((err) => this.log.error(`[calls] ${err && err.message ? err.message : err}`));
    return true;
  }
}

module.exports = { CallWatch };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ docs?: FileDocs | null, calls?: () => Promise<Record<string, Call> | null>, prices?: (s: string, since: number) => Px | null, positions?: () => Watched[], wanted?: (kind: string) => boolean, send?: (text: string, kind: string) => unknown, callWord?: (() => string) | null, isOpen?: (ms: number) => boolean, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ available: boolean, state?: string, plan?: { entry: number, stop: number, target: number }, reason?: string, triggers?: { long: number, short: number } }} Call */
/** @typedef {{ last: number, high: number, low: number }} Px */
/** @typedef {{ key: string, symbol: string, side: string, last?: number | null, stop?: number | null, risk?: number | null }} Watched */
