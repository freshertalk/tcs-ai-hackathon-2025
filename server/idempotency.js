"use strict";
// Once-only actions (6 Dec 2026, real-time rebuild; switch "idempotency").
//
// WHY    With several tabs open, the same order, Exit Guard approval, kill switch or Chat Trade confirmation can be pressed in
//        two of them, or twice in one (a double click, a retry after a slow answer). The trading service already refuses a
//        repeated clientRef for two minutes, in memory; this adds the standard HTTP way, kept for 24 hours and across a restart.
//
// HOW    A page sends `Idempotency-Key: <key>` with a state-changing request. The first request with that key (for that person,
//        method and address) runs; its answer (status and body) is kept. A second request with the same key gets the same
//        answer without running again (header `Idempotent-Replay: true`); one that arrives while the first is still running
//        waits for it and gets its answer. A request with the same key but a different body is refused (422): that is a bug,
//        never a repeat. Only SUCCESSFUL answers (2xx) are kept: a refused order can be corrected and sent again with the same
//        reference — exactly the trading service's own rule (its clientRef is forgotten when an order is refused), which the order
//        dialogs rely on. Requests without the header behave exactly as before.

const crypto = require("node:crypto");

const NAME = "system/idempotency.json";
const TTL_MS = 24 * 3600 * 1000;
const KEEP = 600;
const KEY_RE = /^[A-Za-z0-9._:-]{8,120}$/;

const hashOf = (/** @type {Shape} */ v) => crypto.createHash("sha256").update(JSON.stringify(v === undefined ? null : v)).digest("hex").slice(0, 32);

class Idempotency {
  constructor(/** @type {ConstructorArgs} */ { docs = null, now = () => Date.now(), flags = null, metrics = null, ttlMs = TTL_MS, userOf = (req) => req.user || null } = {}) {
    this.docs = docs;
    this.now = now;
    this.flags = flags;
    this.metrics = metrics;
    this.ttlMs = ttlMs;
    this.userOf = userOf;
    /** @type {Map<string, unknown>} */ this.inflight = new Map(); // full key → { hash, waiters: [] }
    this._s = null;
  }

  _on() {
    return !this.flags || this.flags.on("idempotency");
  }

  _state() {
    if (!this._s) {
      const saved = this.docs ? this.docs.read(NAME, null) : null;
      this._s = saved && typeof saved === "object" && saved.items ? saved : { items: {} };
    }
    return this._s;
  }

  _prune() {
    const s = this._state();
    const now = this.now();
    const keys = Object.keys(s.items);
    for (const k of keys) if (now - (s.items[k].at || 0) > this.ttlMs) delete s.items[k];
    const left = Object.entries(s.items);
    if (left.length > KEEP) {
      left.sort((a, b) => a[1].at - b[1].at);
      for (const [k] of left.slice(0, left.length - KEEP)) delete s.items[k];
    }
  }

  _keep(/** @type {string} */ full, /** @type {Rec} */ rec) {
    const s = this._state();
    s.items[full] = rec;
    this._prune();
    if (this.docs) this.docs.write(NAME, s);
  }

  middleware() {
    return (/** @type {Req} */ req, /** @type {Response2} */ res, /** @type {Function} */ next) => {
      if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS" || !this._on()) return next();
      const key = req.get("Idempotency-Key");
      if (!key) return next();
      if (!KEY_RE.test(key)) return res.status(400).json({ error: "bad_request", message: "That Idempotency-Key is not valid." });
      const u = this.userOf(req);
      if (!u || !u.email) return next(); // the route answers 401 itself; nothing is kept for a stranger
      const path = `${req.baseUrl || ""}${req.path || ""}`;
      const full = `${String(u.email).toLowerCase()}|${req.method}|${path}|${key}`;
      const hash = hashOf(req.body);
      const send = (/** @type {Rec} */ rec, /** @type {string} */ how) => {
        if (this.metrics) this.metrics.inc("idempotency.replay", 1, { how });
        res.set("Idempotent-Replay", "true");
        return res.status(rec.status).json(rec.body);
      };
      const done = this._state().items[full];
      if (done && this.now() - done.at <= this.ttlMs) {
        if (done.hash !== hash) return res.status(422).json({ error: "idempotency_mismatch", message: "This action was already sent with different details. Nothing was done this time." });
        return send(done, "stored");
      }
      const running = this.inflight.get(full);
      if (running) {
        if (running.hash !== hash) return res.status(422).json({ error: "idempotency_mismatch", message: "This action is already being sent with different details. Nothing was done this time." });
        running.waiters.push((/** @type {Rec} */ rec) => (rec ? send(rec, "waited") : res.status(409).json({ error: "in_progress", message: "The same action was sent from another tab and its answer cannot be repeated here. Look at the order book before trying again." })));
        return undefined;
      }
      /** @type {{ hash: string, waiters: ((rec: Rec) => Response2)[] }} */ const slot = { hash, waiters: [] };
      this.inflight.set(full, slot);
      const json = res.json.bind(res);
      /** @type {Body | null} */ let captured = null;
      res.json = (/** @type {Body} */ body) => {
        captured = body;
        return json(body);
      };
      const finish = () => {
        if (this.inflight.get(full) !== slot) return;
        this.inflight.delete(full);
        const status = res.statusCode;
        // only a success is kept: a refusal (4xx) can be corrected and sent again; a 5xx or a cut connection is left to the trading
        // service's own checks (its clientRef, the order book), never answered from here
        // 28 Dec 2026 (audit L7): "the price moved, nothing was sent" is not an answer to repeat — kept, it swallowed every later press
        // of Approve at that price
        const rec = captured !== null && status >= 200 && status < 300 && !(captured && captured.repriced === true) ? { status, body: captured, hash, at: this.now() } : null;
        if (rec) this._keep(full, rec);
        for (const w of slot.waiters) {
          try {
            w(rec);
          } catch (_) {
            /* that tab went away */
          }
        }
      };
      res.on("finish", finish);
      res.on("close", finish);
      return next();
    };
  }

  status() {
    return { on: this._on(), kept: Object.keys(this._state().items).length, running: this.inflight.size };
  }
}

module.exports = { Idempotency, hashOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./flags").Flags>} Flags */
/** @typedef {InstanceType<typeof import("./metrics").Metrics>} Metrics */
/** @typedef {import("./trading/exitguard").ViewApproval} ViewApproval */
/** @typedef {import("./trading/exitguard").ViewEvent} ViewEvent */
/** @typedef {import("./trading/exitguard").ViewMoney} ViewMoney */
/** @typedef {import("./trading/exitguard").ViewOrder} ViewOrder */
/** @typedef {import("./trading/exitguard").ViewPrice} ViewPrice */
/** @typedef {import("./trading/exitguard").ViewSending} ViewSending */
/** @typedef {import("./trading/exitguard").ViewTrigger} ViewTrigger */
/** @typedef {import("./trading/exitguard-rules").PlanForOut} PlanForOut */
/** @typedef {import("./trading/lossshield").CleanOut} CleanOut */
/** @typedef {import("./trading/risk").CleanConfigOut} CleanConfigOut */
/** @typedef {import("./trading/service").AutoSwitchOut} AutoSwitchOut */
/** @typedef {import("./trading/service").ShieldLimitsOut} ShieldLimitsOut */
/** @typedef {import("./trading/service").StatusLimits} StatusLimits */
/** @typedef {import("./trading/service").StatusUpdate} StatusUpdate */
/** @typedef {import("./types/http").Req} Req */
/** @typedef {import("express").Response} Response2 */
/** @typedef {{ clientRef?: string, seen?: number, confirm?: boolean, quantity?: number, on?: boolean }} Shape */
/** @typedef {{ email: string, name: string, picture: string, role: string, owner: boolean }} UserOf */
/** @typedef {{ docs?: FileDocs | null, now?: () => number, flags?: Flags | null, metrics?: Metrics | null, ttlMs?: number, userOf?: (req: Req) => UserOf }} ConstructorArgs */
/** @typedef {{ status: number, body: Body, hash: string, at: number }} Rec */
/** @typedef {{ id?: string, key?: string, symbol?: string, exchange?: string, product?: string, side?: string, action?: string, qty?: number, avg?: number, overnight?: number, entryAt?: number, state?: string, kind?: string, protect?: Protect | null, createdAt?: number, expiresAt?: number, endAt?: number | null, mode?: string, sensitivity?: string, trigger?: ViewTrigger, reasons?: string[], price?: ViewPrice, money?: ViewMoney, plan?: PlanForOut, result?: null, outcome?: null, why?: string, alert?: string, events?: ViewEvent[], sending?: ViewSending, word?: string, secondsLeft?: number, approval?: ViewApproval | null, order?: ViewOrder | null, closed?: number, run?: number, orderId?: string, ok?: boolean, enabled?: boolean, changedAt?: string, changedBy?: string, limits?: StatusLimits, protection?: number, connected?: boolean, user?: string, updates?: StatusUpdate[], streaming?: boolean, risk?: CleanConfigOut, riskLock?: null, shield?: CleanOut, shieldLock?: null, shieldDay?: ShieldLimitsOut, auto?: AutoSwitchOut, repriced?: boolean, error?: string, message?: string }} Body */
/** @typedef {{ rule: string, loss: number, cap: number, stop: number | null }} Protect */
