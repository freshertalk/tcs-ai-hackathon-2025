"use strict";
// The automation supervisor: makes sure nothing that should run by itself is left behind.
const { deadline } = require("./heal");
//
//   WHY      Every learner and forecaster has its own clock (the forecaster learns at 3:40 PM, the set-up lab runs in the
//            evening, the level learner after the close…). A clock only fires if the server is up AND Zerodha is connected
//            at that moment. If either was missing — a restart, a login made late, a weekend deploy — the work was simply
//            skipped until the next day, and one download (the screener's Nifty 500 history) started only when someone
//            opened its page. The supervisor closes those gaps: every minute it asks each DUTY "are you behind?", and runs
//            the first one that is.
//   HOW      A duty is { id, name, what, due(), run() }. `due()` returns a plain reason ("3 sessions not learned yet") or "".
//            One duty runs at a time. Heavy duties wait for quiet hours (outside 8:30–15:35 on a trading day) so they never
//            compete with the live desk for Zerodha's request limits. A duty that fails, or that runs without clearing its
//            own reason (nothing more can be done right now), is tried again later with growing pauses (30 min … 24 h),
//            never in a tight loop.
//   LIGHT    (28 Dec 2026) A duty marked `light` takes a moment and only reads: it runs even while a heavy one is running.
//   RECORD   what ran, when, why and how it ended is kept (automation/supervisor.json) and shown on /vdesk → Automation.
//
// It only calls the services' own methods: it cannot place an order, and it asks no AI model (the AI stays click-only).
//
// SURVIVING A STOP (21 Nov 2026)  A duty that is running is marked so in the record before it starts. If the server stops
//            while it runs (pm2's memory limit, a crash, a deploy), the next process finds the mark: that run is counted as
//            failed ("the server stopped while this was running") and the duty waits its growing pause before it is tried
//            again — before, it was started again at once, and a duty too big for the memory limit restarted the server
//            every few minutes. And with `graceMs` (the app passes 5 minutes) nothing runs in the first minutes after a start.
//   OFTEN    (2 Jan 2027) A duty marked `often` (every few minutes all day) is told of only when it fails.

const IST = 5.5 * 3600 * 1000;
const NAME = "automation/supervisor.json";
const KEEP_EVENTS = 60;
const MIN_GAP = 30 * 60000;
const PUT_OFF_GAP = 5 * 60000; // a job that said "not now" is asked again soon: what it waits for is usually minutes away
const MAX_GAP = 24 * 3600000;

const { istDate } = require("./figures");
const minuteOfDay = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const weekdayOf = (/** @type {string} */ date) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d !== 0 && d !== 6;
};

class Supervisor {
  /**
   * @param duties - [{ id, name, what, due: () => string, run: async () => any, quietOnly?: boolean, every?: ms }]
   * @param isTradingDay  (YYYY-MM-DD) => boolean (the exchange calendar); weekdays when not given
   */
  constructor(/** @type {ConstructorArgs} */ { docs = null, duties = [], isTradingDay = weekdayOf, now = () => Date.now(), log = console, graceMs = 0, startedAt = null, quietFrom = 8 * 60 + 30, quietTo = 15 * 60 + 35, stoppedPlainly = null } = {}) {
    this.stoppedPlainly = stoppedPlainly; // (since ms) => true when the last process was asked to stop after that (a deploy), not lost
    // 8 Dec 2026 (additive): the hours heavy duties wait for (the app passes the owner's 7:45 AM; 8:30 AM stays the default)
    this.quietFrom = quietFrom;
    this.quietTo = quietTo;
    this.graceMs = graceMs; // nothing runs in the first minutes after the server starts (0: no wait)
    /** @type {number} */ this.startedAt = typeof startedAt === "number" && Number.isFinite(startedAt) ? startedAt : now();
    this.docs = docs;
    this.duties = duties;
    this.isTradingDay = isTradingDay;
    this.now = now;
    this.log = log;
    this.timer = null;
    this.running = null; // { id, since }
    this._s = null;
  }

  /* --------------------------------------------------------------------------- the calendar */
  /** Outside the session (and the half hour before it) on a trading day, and all day otherwise. */
  quiet(/** @type {number} */ now = this.now()) {
    if (!this.isTradingDay(istDate(now))) return true;
    const m = minuteOfDay(now);
    return m < this.quietFrom || m >= this.quietTo;
  }

  /** The date of the last session that is over: today after 3:35 PM on a trading day, else the trading day before. */
  lastSession(/** @type {number} */ now = this.now()) {
    let t = now;
    if (!(this.isTradingDay(istDate(t)) && minuteOfDay(t) >= 15 * 60 + 35)) t -= 86400000;
    for (let i = 0; i < 20 && !this.isTradingDay(istDate(t)); i += 1) t -= 86400000;
    return istDate(t);
  }

  /* --------------------------------------------------------------------------- the record */
  _state() {
    if (!this._s) {
      this._s = (this.docs && this.docs.read(NAME, null)) || { duties: {}, events: [] };
      this._reap();
    }
    return this._s;
  }

  /** A duty still marked as running when this process first reads the record did not finish: the server stopped during it. */
  _reap() {
    const s = this._s;
    if (!s || !s.duties) return;
    let found = false;
    for (const [id, rec] of Object.entries(s.duties)) {
      if (!rec || !rec.inFlight) continue;
      found = true;
      /** @type {{ id: string, name: string, every?: number }} */ const d = this.duties.find((x) => x.id === id) || { id, name: id };
      // 30 Dec 2026: a deploy or a restart by hand is no fault of the duty: it runs again at once, and nothing is held against it.
      // (Every one was put down to memory, with a pause that doubled.) At most twice in a row, so this can never become a loop.
      let plain = false;
      try {
        plain = Boolean((rec.cut || 0) < 2 && this.stoppedPlainly && this.stoppedPlainly(Date.parse(rec.inFlight)));
      } catch (_) {
        plain = false;
      }
      if (plain) {
        rec.cut = (rec.cut || 0) + 1;
        rec.lastRunAt = null;
        rec.gap = 0;
        rec.lastError = "";
        rec.inFlight = null;
        this._event({ id, name: d.name, kind: "interrupted", reason: rec.lastReason || "", error: "The server was restarted while this ran (a new version, or a restart by hand); it starts again by itself." });
        this.log.log(`[supervisor] ${d.name}: a restart cut it short; it starts again`);
        continue;
      }
      const base = d.every || MIN_GAP;
      rec.failed = (rec.failed || 0) + 1;
      rec.died = (rec.died || 0) + 1;
      rec.lastError = "The server stopped while this was running (most likely it ran out of memory), so it did not finish. It is tried again later, after a longer pause each time this happens.";
      rec.gap = Math.min(MAX_GAP, Math.max(base, (rec.gap || base / 2) * 2));
      rec.lastRunAt = rec.inFlight; // the pause counts from when that run began
      rec.inFlight = null;
      this._event({ id, name: d.name, kind: "failed", reason: rec.lastReason || "", error: rec.lastError });
      this.log.error(`[supervisor] ${d.name}: the server stopped while it was running; next try after a pause of ${Math.round(rec.gap / 60000)} min`);
    }
    if (found) this._save();
  }
  _save() {
    if (this.docs) this.docs.write(NAME, this._s);
  }
  _event(/** @type {Shape} */ e) {
    const s = this._state();
    s.events.unshift({ at: new Date(this.now()).toISOString(), ...e });
    s.events = s.events.slice(0, KEEP_EVENTS);
  }

  /* --------------------------------------------------------------------------- one look */
  _reason(/** @type {Duty} */ d) {
    try {
      return String(d.due() || "");
    } catch (err) {
      return "";
    }
  }

  /** 8 Dec 2026 (optional duty hooks): what this duty waits for before it may run ("" = nothing). */
  _waitFor(/** @type {Duty} */ d) {
    if (typeof d.waitFor !== "function") return "";
    try {
      return String(d.waitFor() || "");
    } catch (_) {
      return "";
    }
  }

  /** 8 Dec 2026: work this duty would do but cannot start (most often: Zerodha is not logged in) — "" when nothing waits. */
  _blocked(/** @type {Duty} */ d) {
    if (typeof d.blocked !== "function") return "";
    try {
      return String(d.blocked() || "");
    } catch (_) {
      return "";
    }
  }

  /** Ask every duty whether it is behind; run the first that is and may run now. @returns the id started, or null */
  async tick() {
    const busy = Boolean(this.running); // then only a light duty may run: a long download never holds the morning check back
    if (this.graceMs && this.now() - this.startedAt < this.graceMs) return null; // just started: let the start-up settle
    const now = this.now();
    const s = this._state();
    const quiet = this.quiet(now);
    for (const d of this.duties) {
      const reason = this._reason(d);
      const rec = s.duties[d.id] || (s.duties[d.id] = { runs: 0, ok: 0, failed: 0, gap: 0 });
      if (!reason) {
        if (rec.gap) {
          rec.gap = 0; // caught up: the next time it falls behind it is tried at once
          rec.lastReason = "";
        }
        continue;
      }
      if (busy && !d.light) continue;
      if (d.quietOnly && !quiet) continue;
      // 8 Dec 2026: a learner waits while the download it learns from is still running (it used to learn a half-filled evening)
      if (this._waitFor(d)) continue;
      const wait = Math.max(rec.gap || 0, 0);
      if (rec.lastRunAt && now - Date.parse(rec.lastRunAt) < wait) continue;
      await this._run(d, reason, rec);
      return d.id;
    }
    return null;
  }

  async _run(/** @type {Duty} */ d, /** @type {string} */ reason, /** @type {Rec} */ rec) {
    const started = this.now();
    if (!d.light) this.running = { id: d.id, since: new Date(started).toISOString(), reason };
    rec.runs += 1;
    rec.lastRunAt = new Date(started).toISOString();
    rec.lastReason = reason;
    rec.inFlight = rec.lastRunAt; // cleared when it ends; found by the next process if the server stops during it
    let error = "";
    let put = ""; // "not now", said by the job itself (the training guard, the owner's download hours): waiting, not a failure
    try {
      if (!d.often) this._event({ id: d.id, name: d.name, kind: "started", reason });
      this._save();
      // a duty that hangs is let go after its limit (30 minutes unless it says otherwise), so one stuck duty can never stop all
      // catch-up work for ever (robustness review, 23 Nov 2026)
      await deadline(Promise.resolve().then(() => d.run()), d.maxMs || 30 * 60000, `the duty "${d.name}"`);
    } catch (err) {
      const text = String(err && err.message ? err.message : err).slice(0, 200);
      if (err && err.code === "deferred") put = text;
      else error = text;
    }
    try {
    const s = this._state();
    const still = error ? reason : this._reason(d);
    const base = d.every || MIN_GAP;
    if (put) {
      rec.runs -= 1; // it did not run
      rec.lastRunAt = new Date(this.now()).toISOString();
      rec.gap = PUT_OFF_GAP;
      this.log.log(`[supervisor] ${d.name}: ${put}`);
    } else if (error) {
      rec.failed += 1;
      rec.lastError = error;
      rec.gap = Math.min(MAX_GAP, Math.max(base, (rec.gap || base / 2) * 2));
      this.log.error(`[supervisor] ${d.name}: ${error}`);
    } else {
      rec.ok += 1;
      rec.lastOkAt = new Date(this.now()).toISOString();
      rec.lastError = "";
      // it ran but is still behind for the same reason: nothing more can be done right now — wait longer each time
      rec.gap = still ? Math.min(MAX_GAP, Math.max(base, (rec.gap || base / 2) * 2)) : 0;
      if (!d.often) this.log.log(`[supervisor] ${d.name}: done (${reason})${still ? "; still behind, will look again later" : ""}`);
    }
    rec.lastMs = this.now() - started;
    rec.inFlight = null;
    if (!error && !put) rec.died = 0;
    rec.cut = 0; // it ended: well or not, no restart cut it short
    if (put) {
      // one line for the whole wait: neither its start nor an earlier "not now" of the same job stays above it
      for (const kind of ["started", "waits"]) {
        const i = s.events.findIndex((/** @type {Shape} */ e) => e.id === d.id);
        if (i >= 0 && s.events[i].kind === kind) s.events.splice(i, 1);
      }
    }
    if (!d.often || error) this._event({ id: d.id, name: d.name, kind: put ? "waits" : error ? "failed" : still ? "partial" : "done", reason, error: put || error, ms: rec.lastMs });
    } finally {
      // whatever happened above, the supervisor is free for the next duty
      if (!d.light) this.running = null;
      try {
        this._save();
      } catch (err) {
        this.log.error(`[supervisor] could not save its record: ${err && err.message ? err.message : err}`);
      }
    }
  }

  /** Is any of the night's heavy work, other than this duty, running or still to be done? */
  pending(/** @type {string} */ except) {
    return Boolean(this.running) || this.duties.some((d) => d.id !== except && d.quietOnly && !d.light && Boolean(this._reason(d)));
  }

  /* --------------------------------------------------------------------------- for the screen */
  status() {
    const now = this.now();
    const s = this._state();
    const quiet = this.quiet(now);
    const duties = this.duties.map((d) => {
      const rec = s.duties[d.id] || {};
      const due = this._reason(d);
      const running = Boolean(this.running && this.running.id === d.id);
      // 8 Dec 2026: a duty with nothing to do only because Zerodha is not logged in is shown "blocked", not "ok"; one held back
      // until a download ends is shown "waiting" with what it waits for
      const blocked = !running && !due ? this._blocked(d) : "";
      const holds = !running && due ? this._waitFor(d) : "";
      const reason = due || blocked;
      const state = running ? "running" : blocked ? "blocked" : !due ? "ok" : rec.lastError ? "failed" : holds || (d.quietOnly && !quiet) ? "waiting" : "behind";
      const nextAt = due && !running && rec.lastRunAt && rec.gap ? new Date(Date.parse(rec.lastRunAt) + rec.gap).toISOString() : null;
      return { id: d.id, name: d.name, what: d.what, state, reason, ...(holds ? { waitsFor: holds } : {}), quietOnly: Boolean(d.quietOnly), runs: rec.runs || 0, lastRunAt: rec.lastRunAt || null, lastOkAt: rec.lastOkAt || null, lastError: rec.lastError || "", nextAt };
    });
    return {
      at: new Date(now).toISOString(),
      quiet,
      lastSession: this.lastSession(now),
      running: this.running,
      behind: duties.filter((d) => d.state !== "ok").length,
      duties,
      events: s.events.slice(0, 25),
    };
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((err) => this.log.error(`[supervisor] ${err.message}`));
    }, 60000);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { Supervisor, NAME };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {NonNullable<NonNullable<ReturnType<Supervisor["status"]>>["duties"]>[number]} StatusDuty */
/** @typedef {NonNullable<ReturnType<Supervisor["status"]>>} StatusOut */
/** @typedef {{ id: string, name: string, what: string, quietOnly?: boolean, due: () => string, run: () => Promise<unknown>, every?: number, maxMs?: number, light?: boolean, often?: boolean, blocked?: () => string, waitFor?: () => string, hoursHeld?: boolean, patched?: boolean, guarded?: string }} Duty */
/** @typedef {{ docs?: FileDocs | null, duties?: Duty[], isTradingDay?: (d: string) => boolean, now?: () => number, log?: Log, graceMs?: number, startedAt?: number | null, quietFrom?: number, quietTo?: number, stoppedPlainly?: ((since: unknown) => unknown) | null }} ConstructorArgs */
/** @typedef {{ id: string, name: string, kind: string, reason: string, error?: string, ms?: number, at?: string }} Shape */
/** @typedef {{ runs: number, ok: number, failed: number, gap: number, lastRunAt?: string | null, lastReason?: string, inFlight?: string | null, lastOkAt?: string, lastError?: string, lastMs?: number, died?: number, cut?: number }} Rec */
