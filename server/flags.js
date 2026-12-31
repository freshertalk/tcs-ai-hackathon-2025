"use strict";
// Feature flags for the real-time rebuild (6 Dec 2026). Every new piece can be switched off at once, without a deploy:
//   · on the server's environment: FLAG_KITE_GOVERNOR=0 (or =1) in server/.env, read at start;
//   · by the owner, live: Site health → Real-time switches (PUT /api/admin/flags/:name), kept in the record system/flags.json.
// The owner's switch wins over the environment, which wins over the default. Switching a flag publishes on the live channel
// ("system"), so pages that read flags (the shared tab connection, desktop alerts) follow within a second.

const { peek } = require("./docs");

/** @type {Record<string, { default: boolean, label: string, tip: string }>} */ const FLAGS = {
  kiteGovernor: { default: true, label: "Zerodha budget and priorities", tip: "One shared budget per API key for every call to Zerodha (quotes 1/s, history 3/s, orders 10/s and 400/min, others 10/s), with orders and protection first, pages next, background jobs last; pauses on a rate-limit answer; a circuit breaker that never blocks orders or protective reads." },
  brokerCache: { default: true, label: "Shared account reads", tip: "Positions, orders, holdings, funds and GTTs read once for every page that asks within a second; any order update clears them. Protection logic always reads fresh." },
  warmup: { default: true, label: "Warm start and readiness", tip: "On every start, data for every feature is loaded before the server says it is ready; private pages wait (up to a few seconds) instead of being served cold." },
  streamCatchup: { default: true, label: "Exact catch-up after sleep", tip: "Order updates and trading notices are numbered; a tab that was asleep, frozen or offline is sent exactly what it missed when it reconnects (or told to read everything again when too much was missed)." },
  criticalAlerts: { default: true, label: "Critical alerts in every tab", tip: "Stop-loss hits, exits, rejected orders, loss limits, kill switch and signal matches reach you as a desktop notification and a queued popup, once, even when the tab is in the background." },
  idempotency: { default: true, label: "Once-only actions", tip: "The same order, approval or kill pressed in two tabs (or twice) is carried out once; the second press gets the first answer." },
  sharedWorker: { default: true, label: "One connection for all tabs", tip: "All open tabs share one live connection through a shared worker (or, where that is missing, one leader tab)." },
  tickPlanner: { default: true, label: "Live price slots by priority", tip: "Zerodha allows 3 connections of 3,000 instruments: open positions and pending orders first, then open pages, then watchlists, then the screener universe; each in the lightest mode it needs." },
  warmTier: { default: false, label: "Live screener over the NIFTY 500", tip: "Streams every stock of the screener universe (the NIFTY 500) in quote mode, at the lowest priority, and keeps its price, VWAP and RSI readings up to date within a second, computed step by step. Off by default until it is measured on the server at 9:15." },
};

const truthy = (/** @type {string} */ v) => /^(1|true|on|yes)$/i.test(String(v).trim());
const falsy = (/** @type {string} */ v) => /^(0|false|off|no)$/i.test(String(v).trim());
const envName = (/** @type {string} */ k) => `FLAG_${k.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`;

class Flags {
  constructor(/** @type {{ docs?: FileDocs | null, env?: Record<string, string | undefined>, onChange?: Listener | null }} */ { docs = null, env = process.env, onChange = null } = {}) {
    this.docs = docs;
    this.env = env || {};
    this.onChange = onChange;
    /** @type {Set<Listener>} */ this.listeners = new Set();
  }

  _saved() {
    if (!this.docs) return {};
    const v = peek(this.docs, "system/flags.json", {}); // asked for on every request and every streamed packet
    return v && typeof v === "object" ? v : {};
  }

  /** Is this piece on? Unknown names are off. */
  on(/** @type {string} */ name) {
    const f = FLAGS[name];
    if (!f) return false;
    const saved = this._saved();
    if (typeof saved[name] === "boolean") return saved[name];
    const e = this.env[envName(name)];
    if (e !== undefined && e !== "") {
      if (truthy(e)) return true;
      if (falsy(e)) return false;
    }
    return f.default;
  }

  list() {
    const saved = this._saved();
    return Object.entries(FLAGS).map(([name, f]) => {
      const e = this.env[envName(name)];
      const source = typeof saved[name] === "boolean" ? "owner" : e !== undefined && e !== "" && (truthy(e) || falsy(e)) ? "environment" : "default";
      return { name, label: f.label, tip: f.tip, on: this.on(name), default: f.default, source, env: envName(name) };
    });
  }

  /** The owner's switch. value null = back to the environment / default. */
  set(/** @type {string} */ name, /** @type {unknown} */ value, /** @type {string} */ by = "") {
    if (!FLAGS[name]) throw Object.assign(new Error("Unknown switch."), { status: 400, code: "invalid" });
    if (value !== null && typeof value !== "boolean") throw Object.assign(new Error("A switch is on, off or default."), { status: 400, code: "invalid" });
    const saved = { ...this._saved() };
    if (value === null) delete saved[name];
    else saved[name] = value;
    if (this.docs) this.docs.write("system/flags.json", saved);
    const on = this.on(name);
    for (const fn of this.listeners) {
      try {
        fn(name, on, by);
      } catch (_) {
        /* a listener's problem is its own */
      }
    }
    if (this.onChange) this.onChange(name, on, by);
    return this.list();
  }

  watch(/** @type {Listener} */ fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** What the browser needs: name → on. */
  client() {
    return Object.fromEntries(Object.keys(FLAGS).map((k) => [k, this.on(k)]));
  }
}

// a process-wide instance for modules built before createApp hands them the app's own (tests build their own)
let current = new Flags({ docs: null });
const setCurrent = (/** @type {Flags} */ f) => (current = f);
const getCurrent = () => current;

module.exports = { Flags, FLAGS, setCurrent, getCurrent };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {(name: string, on: boolean, by: string) => unknown} Listener */
