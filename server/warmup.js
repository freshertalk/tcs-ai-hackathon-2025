"use strict";
// Warm start and readiness (6 Dec 2026, real-time rebuild; switch "warmup").
//
// WHY    Before, the server told pm2 it was ready the moment it listened. The first person to open a private page after a
//        restart paid for every cold cache: the instrument list (megabytes), the first quotes, the market context, the
//        account reads — one after another, behind Zerodha's limits. And after a reboot with no Kite login, nothing said so
//        until someone opened a page and saw "Zerodha is not connected".
//
// WHAT   `run()` loads what every page needs first, in order, each step with its own time limit and the whole within a budget
//        (12 s, below pm2's listen_timeout of 20 s): the Zerodha session check, the instrument list, the account (positions,
//        orders, funds — this also proves the broker session works), quotes for open positions + the watchlist + the indices,
//        and the market context. Steps marked `background` (the screener's daily candles…) run after the server is ready.
//        When the budget runs out the server is ready anyway, marked "partial", and the rest carries on: a page that asks for
//        something not loaded yet reads it itself, exactly as before — nothing is ever made up or shown as live when it isn't.
//
//        The gate (`gate()`, an Express middleware) holds private API requests while the first warm-up runs (up to 10 s), then
//        answers 503 with Retry-After, so no page is served from a half-filled cache. Sign-in, the Kite login and its return,
//        the health/ready probes and the live channel are never held.
//
// KITE   No (or an expired) Zerodha session after a start: the owner is told (Telegram/WhatsApp through the notifier, and the
//        in-app critical alerts) once per day, and the steps that need Zerodha run the moment the login completes (the market's
//        "kite" event). Before 9:15 on every trading day a pre-market warm-up runs between 8:45 and 9:10; if the session is
//        missing then, the owner is told again (Zerodha's tokens die at 6 AM).
//
// It reads only; it places nothing and asks no AI model.

const IST = 5.5 * 3600 * 1000;
const { istDate } = require("./figures");
const minuteOfDay = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

const PRE_FROM = 8 * 60 + 45;
const PRE_TO = 9 * 60 + 10;

const withLimit = (/** @type {Promise<unknown>} */ p, /** @type {number} */ ms, /** @type {string} */ what, /** @type {boolean} */ hold = true) =>
  new Promise((resolve, reject) => {
    // a foreground step's limit is kept "ref'd" on purpose (short, always cleared; a step that never answers must still end on
    // time); a background step's is not, so a long background job never keeps a stopping process alive
    const t = setTimeout(() => reject(Object.assign(new Error(`${what}: no answer within ${Math.round(ms / 1000)} s`), { code: "timeout" })), ms);
    if (!hold && t.unref) t.unref();
    Promise.resolve(p).then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });

class Warmup {
  /**
   * @param steps - [{ id, name, needsKite?: boolean, background?: boolean, limitMs?: number, run: async () => string|void }]
   * @param kite    () => { configured, connected } (market.kiteState)
   * @param events  an EventEmitter that emits "kite" when the Zerodha session changes (market.events)
   * @param alert   ({ id, level, title, body }) => void — the owner is told (notifier + in-app critical alerts)
   */
  constructor(/** @type {ConstructorArgs} */ { steps = [], kite = () => ({ configured: false, connected: false }), events = null, alert = () => {}, flags = null, metrics = null, isTradingDay = () => true, budgetMs = 12000, holdMs = 10000, now = () => Date.now(), log = console, publish = () => {} } = {}) {
    this.steps = steps;
    this.kite = kite;
    this.events = events;
    this.alert = alert;
    this.flags = flags;
    this.metrics = metrics;
    this.isTradingDay = isTradingDay;
    this.budgetMs = budgetMs;
    this.holdMs = holdMs;
    this.now = now;
    this.log = log;
    this.publish = publish;
    this.state = "idle"; // idle → warming → ready (or "waiting-login": ready, but Zerodha needs a login)
    this.ready = false;
    this.partial = false;
    this.startedAt = null;
    this.readyAt = null;
    /** @type {Run[]} */ this.runs = []; // the last few runs: { reason, at, ms, steps: [{ id, ok, ms, note }] }
    /** @type {string | null} */ this.lastPremarket = null;
    /** @type {Record<string, string>} */ this.alerted = {}; // alert id → date told
    /** @type {Set<() => void>} */ this._waiters = new Set();
    this._timer = null;
    this._running = null;
    this._onKite = () => this._kiteChanged();
  }

  _on() {
    return !this.flags || this.flags.on("warmup");
  }

  /** Start: the first warm-up (resolves when the server may say it is ready), then the pre-market clock. */
  start() {
    if (this.state !== "idle") return this._first;
    this.startedAt = this.now();
    if (this.events && typeof this.events.on === "function") this.events.on("kite", this._onKite);
    this._timer = setInterval(() => this._clock(), 30000);
    if (this._timer.unref) this._timer.unref();
    if (!this._on()) {
      this._markReady(false, "switched off");
      this._first = Promise.resolve(this.status());
      return this._first;
    }
    this.state = "warming";
    // resolves the moment the server may say it is ready (foreground steps done, or the budget spent) — not after the background
    this._first = new Promise((resolve) => this._waiters.add(() => resolve(this.status())));
    this.run({ reason: "start" }).catch((/** @type {Error} */ err) => {
      this.log.error(`[warmup] ${err && err.message ? err.message : err}`);
      if (!this.ready) this._markReady(true, "the warm-up failed");
    });
    return this._first;
  }

  stop() {
    this._stopped = true;
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
    if (this.events && typeof this.events.off === "function") this.events.off("kite", this._onKite);
    this._release();
  }

  /**
   * One warm-up. Foreground steps in order within the budget; the server is ready when they end or the budget does.
   * Background steps follow. Steps that need Zerodha are skipped (and noted) while there is no session.
   */
  /** @returns {Promise<unknown>} */
  run(/** @type {{ reason?: string, only?: ((s: Shape) => boolean | undefined) | null }} */ { reason = "manual", only = null } = {}) {
    // one at a time; a request that comes while one runs (a login during the start) runs right after it
    if (this._running) return this._running.then(() => this.run({ reason, only }));
    const t0 = this.now();
    /** @type {Run} */ const rec = { reason, at: new Date(t0).toISOString(), ms: 0, steps: [], partial: false, running: true };
    // filed at once, so the panel (and the readiness answer) shows the steps as they finish, not only after the background ones
    this.runs.unshift(rec);
    this.runs = this.runs.slice(0, 8);
    const kiteOn = () => {
      try {
        return Boolean(this.kite().connected);
      } catch (_) {
        return false;
      }
    };
    const runStep = async (/** @type {Shape} */ s) => {
      if (only && !only(s)) return;
      if (this._stopped) return;
      if (s.needsKite && !kiteOn()) {
        rec.steps.push({ id: s.id, name: s.name, ok: false, ms: 0, note: "waiting for the Zerodha login" });
        return;
      }
      const a = this.now();
      try {
        const note = await withLimit(Promise.resolve().then(() => s.run()), s.limitMs || 6000, s.name, !s.background);
        rec.steps.push({ id: s.id, name: s.name, ok: true, ms: this.now() - a, note: typeof note === "string" ? note : "" });
      } catch (err) {
        rec.steps.push({ id: s.id, name: s.name, ok: false, ms: this.now() - a, note: String((err && err.message) || err).slice(0, 200) });
      }
      if (this.metrics) this.metrics.observe("warmup.step_ms", this.now() - a, { step: s.id });
    };
    const fore = this.steps.filter((s) => !s.background);
    const back = this.steps.filter((s) => s.background);
    const foreground = (async () => {
      for (const s of fore) await runStep(s);
    })();
    /** @type {NodeJS.Timeout | null} */ let budgetTimer = null;
    const budget = new Promise((resolve) => {
      budgetTimer = setTimeout(() => resolve("budget"), this.budgetMs);
    });
    this._running = (async () => {
      const how = await Promise.race([foreground.then(() => "done"), budget]);
      clearTimeout(/** @type {NodeJS.Timeout} */ (/** @type {unknown} */ (budgetTimer)));
      if (how === "budget") {
        rec.partial = true;
        this.log.warn(`[warmup] ${reason}: the ${Math.round(this.budgetMs / 1000)} s budget ran out; ready anyway, the rest carries on`);
      }
      if (!this.ready) this._markReady(rec.partial);
      this.publish();
      // the rest (and whatever the budget cut short) carries on without holding anyone
      await foreground.catch(() => {});
      for (const s of back) await runStep(s);
      rec.ms = this.now() - t0;
      rec.running = false;
      if (this.metrics) this.metrics.observe("warmup.run_ms", rec.ms, { reason });
      const failed = rec.steps.filter((x) => !x.ok && x.note !== "waiting for the Zerodha login");
      this.log.log(`[warmup] ${reason}: ${rec.steps.filter((x) => x.ok).length} of ${rec.steps.length} steps loaded in ${(rec.ms / 1000).toFixed(1)} s${failed.length ? ` · not loaded: ${failed.map((x) => `${x.id} (${x.note})`).join("; ")}` : ""}`);
      this._checkKite(reason);
      this.publish();
      return rec;
    })().finally(() => {
      this._running = null;
    });
    return this._running;
  }

  _markReady(/** @type {boolean} */ partial, /** @type {string} */ note = "") {
    this.ready = true;
    this.partial = Boolean(partial);
    this.readyAt = this.now();
    this.state = this._kiteMissing() ? "waiting-login" : "ready";
    if (note) this.note = note;
    if (this.metrics && this.startedAt) this.metrics.observe("warmup.ready_ms", this.readyAt - this.startedAt);
    this._release();
  }

  _release() {
    for (const w of this._waiters) w();
    this._waiters.clear();
  }

  _kiteMissing() {
    try {
      const k = this.kite();
      return Boolean(k.configured && !k.connected);
    } catch (_) {
      return false;
    }
  }

  /** Zerodha configured but no live session: tell the owner, once per day per reason. */
  _checkKite(/** @type {string} */ reason) {
    if (!this._kiteMissing()) {
      if (this.state === "waiting-login") this.state = "ready";
      return;
    }
    this.state = "waiting-login";
    const day = istDate(this.now());
    const id = reason === "pre-market" ? "kite-login-premarket" : "kite-login";
    if (this.alerted[id] === day) return;
    this.alerted[id] = day;
    const pre = reason === "pre-market";
    this.alert({
      id: `${id}:${day}`,
      kind: "kite-login",
      level: pre ? "danger" : "warning",
      title: pre ? "Zerodha login needed before 9:15" : "Zerodha login needed",
      body: pre
        ? "The market opens soon and there is no Zerodha session (tokens end at 6 AM). Live prices, positions and every guard that reads Zerodha are waiting. Log in to Kite; everything loads the moment you do."
        : "The server started without a working Zerodha session. Live prices, positions and the guards that read Zerodha are waiting. Log in to Kite; everything loads the moment you do.",
    });
  }

  /** The Zerodha session changed (a login, a logout, an expiry): a new login warms everything that needed it. */
  _kiteChanged() {
    if (!this._on()) return;
    let k;
    try {
      k = this.kite();
    } catch (_) {
      return;
    }
    if (!k.connected) {
      if (k.configured && this.ready) this.state = "waiting-login";
      this.publish();
      return;
    }
    if (this.state === "waiting-login") this.state = "ready";
    this.publish();
    // the session object changes a moment after the event (the client is rebuilt on first use): start on the next turn
    setTimeout(() => {
      this.run({ reason: "kite-login", only: (/** @type {Shape} */ s) => s.needsKite }).catch(() => {});
    }, 50);
  }

  /** Every 30 s: the pre-market warm-up, once per trading day between 8:45 and 9:10. */
  _clock() {
    if (!this._on()) return;
    const now = this.now();
    const day = istDate(now);
    if (!this.isTradingDay(day) || this.lastPremarket === day) return;
    const m = minuteOfDay(now);
    if (m < PRE_FROM || m >= PRE_TO) return;
    this.lastPremarket = day;
    this.run({ reason: "pre-market" }).catch(() => {});
  }

  /**
   * Express middleware: while the first warm-up runs, hold a private API request (up to holdMs), then 503 + Retry-After.
   * @param skip (req) => boolean — requests that are never held (sign-in, Kite login, probes, the live channel)
   */
  gate(/** @type {(req: Req) => unknown} */ skip = () => false) {
    return (/** @type {Req} */ req, /** @type {Response2} */ res, /** @type {Function} */ next) => {
      if (this.ready || this.state === "idle" || !this._on() || skip(req)) return next();
      const t0 = this.now();
      let done = false;
      const go = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this._waiters.delete(go);
        if (this.metrics) this.metrics.observe("warmup.held_ms", this.now() - t0);
        next();
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        this._waiters.delete(go);
        if (this.metrics) this.metrics.inc("warmup.refused");
        res.set("Retry-After", "2");
        res.status(503).json({ error: "warming_up", message: "The server has just started and is loading live data. Try again in a moment." });
      }, this.holdMs);
      if (timer.unref) timer.unref();
      this._waiters.add(go);
      req.on("close", () => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          this._waiters.delete(go);
        }
      });
    };
  }

  /** For /api/ready: as little as a probe needs. */
  probe() {
    return { ready: this.ready || this.state === "idle", state: this.state, partial: this.partial };
  }

  /** For Site health: everything. */
  status() {
    return {
      on: this._on(),
      state: this.state,
      ready: this.ready,
      partial: this.partial,
      startedAt: this.startedAt ? new Date(this.startedAt).toISOString() : null,
      readyAt: this.readyAt ? new Date(this.readyAt).toISOString() : null,
      readyMs: this.readyAt && this.startedAt ? this.readyAt - this.startedAt : null,
      running: Boolean(this._running),
      lastPremarket: this.lastPremarket,
      runs: this.runs,
      note: this.note || "",
    };
  }
}

module.exports = { Warmup };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./metrics").Metrics>} Metrics */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/http").Req} Req */
/** @typedef {import("express").Response} Response2 */
/** @typedef {{ steps?: Shape[], kite?: () => { configured: boolean, connected: boolean }, events?: Emitter | null, alert?: (a: Told) => void, flags?: { on: (name: string) => boolean } | null, metrics?: Metrics | null, isTradingDay?: (day: string) => boolean, budgetMs?: number, holdMs?: number, now?: () => number, log?: Log, publish?: () => unknown }} ConstructorArgs */
/** @typedef {{ id: string, name: string, run: () => unknown, needsKite?: boolean, background?: boolean, limitMs?: number }} Shape */
/** @typedef {{ reason: string, at: string, ms: number, steps: Step[], partial: boolean, running: boolean }} Run */
/** @typedef {{ id: string, name: string, ok: boolean, ms: number, note: string }} Step */
/** @typedef {{ on?: (event: string, fn: () => void) => unknown, off?: (event: string, fn: () => void) => unknown }} Emitter */
/** @typedef {{ id: string, kind: string, level: string, title: string, body: string }} Told what the owner is told */
