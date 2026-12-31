"use strict";
// Shared account reads (6 Dec 2026, real-time rebuild): positions, orders, holdings, funds and trades from Zerodha.
//
// Before, every caller read Zerodha on its own: the Positions page, the summary, the live book, the flight deck, the Risk
// Guardian and the closing-rule sweeper each sent their own request for the same positions every few seconds, and a page's read
// waited behind the others in one queue (the baseline: positions p50 124 ms, p95 466 ms).
//
// Rules, correctness first:
//   · only a plain page VIEW (a GET request, marked "display" by the request middleware) may share a read already on its
//     way, or take a stored answer up to `ttlMs` (1 s) old — and only if it was read after the last change (an order update
//     or one of our own writes bumps the version, and nothing older is handed out);
//   · everything else — the Risk Guardian, the sweeper, Chat Trade, the Exit Guard's approval, an order's own checks, any
//     request that changes something — ALWAYS gets a read sent after it asked (6 Dec 2026: the Exit Guard test showed why;
//     an approval must not decide on an order book a moment old). Page views may share that read while it is on its way;
//   · every caller gets its own copy, so no caller can change what another sees;
//   · switch "brokerCache" off and every read goes straight to Zerodha as before.

const { currentDisplay } = require("../kite-governor");
const { metrics: processMetrics } = require("../metrics");

/** @template T @param {T} v @returns {T} */
const copy = (v) => (v === undefined || v === null ? v : typeof structuredClone === "function" ? structuredClone(v) : JSON.parse(JSON.stringify(v)));

class ReadCache {
  constructor(/** @type {{ ttlMs?: number, now?: () => number, metrics?: Metrics, name?: string }} */ { ttlMs = 1000, now = () => Date.now(), metrics = processMetrics, name = "account" } = {}) {
    this.ttlMs = ttlMs;
    this.now = now;
    this.metrics = metrics;
    this.name = name;
    this.version = 0;
    /** @type {Map<string, Entry<any>>} */ this.entries = new Map(); // kind → { value, at, version, flight, flightVersion }
  }

  /**
   * @template T
   * @param {string} kind
   * @param {() => Promise<T>} load  a fresh answer from Zerodha
   * @param {{ fresh?: boolean }} [how]
   * @returns {Promise<T>}
   */
  get(kind, load, { fresh = false } = {}) {
    /** @type {Entry<T> | undefined} */ let had = this.entries.get(kind); // one kind is always read the same way
    if (!had) this.entries.set(kind, (had = { value: undefined, at: 0, version: -1, flight: null, flightVersion: -1 }));
    const e = had;
    const display = !fresh && currentDisplay();
    if (display && e.flight && e.flightVersion === this.version) {
      this._count("shared", kind);
      return e.flight.then(copy);
    }
    if (display && e.value !== undefined && e.version === this.version && this.now() - e.at <= this.ttlMs) {
      this._count("hit", kind);
      return Promise.resolve(copy(/** @type {T} */ (e.value)));
    }
    this._count("miss", kind);
    const v = this.version;
    const flight = Promise.resolve()
      .then(load)
      .then(
        (value) => {
          if (e.flight === flight) e.flight = null;
          if (this.version === v) {
            e.value = value;
            e.at = this.now();
            e.version = v;
          }
          return value;
        },
        (err) => {
          if (e.flight === flight) e.flight = null;
          throw err;
        },
      );
    e.flight = flight;
    e.flightVersion = v;
    return flight.then(copy);
  }

  /** Something changed at Zerodha (an order update, our own write, a new session): nothing older is handed out again. */
  invalidate(/** @type {string} */ reason = "") {
    this.version += 1;
    if (this.metrics) this.metrics.inc("cache.invalidate", 1, { cache: this.name, reason: reason || "change" });
  }

  _count(/** @type {string} */ what, /** @type {string} */ kind) {
    if (!this.metrics) return;
    // "shared" counts as a hit for the ratio: no extra request went to Zerodha
    this.metrics.inc(`cache.${this.name}.${what === "miss" ? "miss" : "hit"}`);
    this.metrics.inc("cache.reads", 1, { cache: this.name, kind, result: what });
  }
}

module.exports = { ReadCache };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../metrics").Metrics>} Metrics */
/** @template T @typedef {{ value: T | undefined, at: number, version: number, flight: Promise<T> | null, flightVersion: number }} Entry */
/** @typedef {import("../types/trading").Position} CopyNetRow */
/** @typedef {import("../types/trading").Order} CopyRow */
/** @typedef {import("../types/trading").Positions} CopyOut */
/** @typedef {import("../types/trading").Segment["used"]} CopyEquityUsed */
