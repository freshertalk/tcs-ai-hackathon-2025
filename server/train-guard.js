"use strict";
// Automatic training that can never put the site in a restart loop.
//
//   WHY      On 21 Nov 2026 the site answered "502 Bad Gateway" once a minute. A change of the forecaster's model version
//            (20 Nov) made it retrain itself 30 seconds after every start. Training on the whole stored year, inside the
//            web server, took the process past pm2's memory limit; pm2 restarted it at its next check (59 s); the training
//            never finished, so no model was saved — and because "tried a moment ago" lived only in memory, the new process
//            started the same training again. Every minute, for ever, with a 502 each time.
//   HOW      This guard keeps, in the record store, when each automatic training (or evening learning) began and whether it
//            ended. It says "wait":
//              - in the first minutes after the server starts, so the start-up work settles before any heavy job;
//              - after an attempt that began and never ended (the server stopped during it — most likely for memory): for
//                30 minutes after the first such stop, then 1 h, 2 h, 4 h … up to a day, so a job that cannot fit is tried
//                now and then, never in a loop.
//            30 Dec 2026: unless that stop was a plain restart (a deploy, a restart by hand, with memory far from its limit): then
//            the run is closed as "cut short" and may start again after the grace. The process that starts next decides it, once,
//            and at most twice in a row for one job (server/lifecycle.js plainStop).
//            A training the owner starts by hand is never refused (he asked), but it is recorded the same way.
//   RECORD   automation/train-guard.json: { [id]: { startedAt, endedAt, trigger, ok, error, died, cut } } — `died` counts the
//            attempts in a row that never ended, `cut` those in a row a plain restart cut short. Shown on the site health check.
//
// It decides nothing else: the services keep their own rules for when to train; this only adds "not now".

const NAME = "automation/train-guard.json";
const GRACE_MS = 5 * 60000;
const BASE_MS = 30 * 60000;
const MAX_MS = 24 * 3600000;
const MAX_CUTS = 2; // plain restarts in a row a job is excused for
const MANUAL = new Set(["you asked", "manual"]);
// 30 Dec 2026: a run that never ended is a trouble while it waits and for two days after its pause is over. Past that, nothing
// has found the job due again (its work was done another way), and the warning only hides the ones that matter: on 30 Dec the
// health check still said "ten groups did not finish 4 times in a row" about four runs of 8 Dec.
const STALE_MS = 48 * 3600000;
// jobs that download history before they learn (the forecaster's evening learning tops the NIFTY 100 store up first)
const DOWNLOAD_IDS = ["horizon-learn"];

const iso = (/** @type {number} */ ms) => new Date(ms).toISOString();
const ended = (/** @type {Shape} */ r) => Boolean(r && r.endedAt && (!r.startedAt || Date.parse(r.endedAt) >= Date.parse(r.startedAt)));

class TrainGuard {
  /**
   * @param docs       the record store (read / write)
   * @param startedAt  when this server process started (ms); the grace counts from it
   * @param graceMs    how long after a start automatic training waits (5 minutes)
   * @param stoppedPlainly  (since ms) => true when the process that was running then was asked to stop with memory to spare
   */
  constructor(/** @type {ConstructorArgs} */ { docs, now = () => Date.now(), startedAt = null, graceMs = GRACE_MS, baseMs = BASE_MS, maxMs = MAX_MS, log = console, hold = null, downloadHold = null, downloadIds = DOWNLOAD_IDS, stoppedPlainly = null } = /** @type {ConstructorArgs} */ ({})) {
    // 8 Dec 2026 (additive): the owner's hours (market/hours.js). hold(now) → why heavy work waits now ("" = it may run);
    // downloadHold(now) the same for the jobs in downloadIds, which download history first. None by default (tests, tools).
    this.hold = hold;
    this.downloadHold = downloadHold;
    this.downloadIds = new Set(downloadIds || []);
    this.docs = docs;
    this.now = now;
    /** @type {number} */ this.startedAt = Number.isFinite(startedAt) ? /** @type {number} */ (startedAt) : now();
    this.graceMs = graceMs;
    this.baseMs = baseMs;
    this.maxMs = maxMs;
    this.log = log;
    /** @type {Set<string>} */ this._live = new Set(); // ids running in THIS process (an unended record of one of these did not die)
    /** @type {Set<string>} */ this._told = new Set(); // ids whose "never finished" has been logged by this process
    if (typeof stoppedPlainly === "function") this._excuse(stoppedPlainly);
  }

  /** At the start: a run the last process left unended because of a plain restart is closed as cut short, not taken for dead. */
  _excuse(/** @type {Stopped} */ stoppedPlainly) {
    try {
      for (const [id, r] of Object.entries(this._all())) {
        if (!r || !r.startedAt || ended(r) || (Number(r.cut) || 0) >= MAX_CUTS || !stoppedPlainly(Date.parse(r.startedAt))) continue;
        this._put(id, { ...r, endedAt: iso(this.now()), ok: false, error: "cut short by a restart of the server", cut: (Number(r.cut) || 0) + 1 });
        this.log.log(`[train-guard] ${id}: a restart of the server cut its run of ${r.startedAt} short; it may start again`);
      }
    } catch (err) {
      this.log.error(`[train-guard] could not look at the last stop: ${err && err.message ? err.message : err}`);
    }
  }

  _all() {
    const v = this.docs && typeof this.docs.read === "function" ? this.docs.read(NAME, null) : null;
    return v && typeof v === "object" ? v : {};
  }
  _put(/** @type {string} */ id, /** @type {Shape} */ rec) {
    if (!this.docs || typeof this.docs.write !== "function") return;
    const all = this._all();
    all[id] = rec;
    this.docs.write(NAME, all);
  }

  /** The record of one job, or null. */
  record(/** @type {string} */ id) {
    return this._all()[id] || null;
  }

  /** How long the pause is after `n` attempts in a row that never ended. */
  pauseAfter(/** @type {number} */ n) {
    return Math.min(this.maxMs, this.baseMs * 2 ** Math.max(0, n - 1));
  }

  /**
   * "" when `id` may start now; otherwise why not, in plain words.
   * @param trigger  who asks: "you asked" (the owner, by hand) is never refused
   */
  wait(/** @type {string} */ id, /** @type {string} */ trigger = "itself") {
    if (MANUAL.has(String(trigger))) return "";
    const now = this.now();
    // the owner's hours: market hours are kept for the trading desk (a press is never held back)
    const h = this.downloadIds.has(id) && typeof this.downloadHold === "function" ? this.downloadHold(now) : typeof this.hold === "function" ? this.hold(now) : "";
    if (h) return h;
    const up = now - this.startedAt;
    // memory is tight (server/memory.js): a heavy job now would push the process into pm2's limit
    if (/** @type {Watched} */ (this).memory && typeof /** @type {Pressed} */ (/** @type {unknown} */ (this)).memory.pressure === "function" && /** @type {Pressed} */ (/** @type {unknown} */ (this)).memory.pressure()) return "memory is tight right now (the server is dropping its caches); automatic training waits until it is back to normal";
    if (up < this.graceMs) return `the server started ${Math.max(0, Math.round(up / 1000))} s ago, and automatic training waits ${Math.round(this.graceMs / 60000)} minutes after a start`;
    const r = this.record(id);
    if (!r || !r.startedAt || ended(r) || this._live.has(id)) return "";
    // it began and never ended, and it is not running here: the server stopped while it ran
    const n = (Number(r.died) || 0) + 1;
    const until = Date.parse(r.startedAt) + this.pauseAfter(n);
    if (!Number.isFinite(until) || now >= until) return "";
    if (!this._told.has(id)) {
      this._told.add(id);
      this.log.error(`[train-guard] ${id}: the automatic run that began ${r.startedAt} never finished — the server stopped during it (most likely out of memory). Not tried again before ${iso(until)}.`);
    }
    return `its last automatic run (${r.startedAt}) never finished — the server stopped during it, most likely for lack of memory — so it is not tried again before ${iso(until)}`;
  }

  /** Record that `id` begins now. */
  begin(/** @type {string} */ id, /** @type {string} */ trigger = "itself") {
    const prev = this.record(id);
    // the one before began and never ended (and is not running here): one more stop in a row
    const lost = prev && prev.startedAt && !ended(prev) && !this._live.has(id);
    // a run that was cut short neither adds to the stops in a row nor clears them (only a run that ends does)
    const died = lost ? (Number(prev.died) || 0) + 1 : (prev && Number(prev.died)) || 0;
    const cut = lost ? 0 : (prev && Number(prev.cut)) || 0;
    this._live.add(id);
    this._put(id, { startedAt: iso(this.now()), endedAt: null, trigger: String(trigger), ok: null, error: "", died, cut });
  }

  /** Record that `id` ended (well or with an error: either way the process lived through it). */
  end(/** @type {string} */ id, /** @type {{ ok?: boolean, error?: string }} */ { ok = true, error = "" } = {}) {
    this._live.delete(id);
    const prev = this.record(id) || {};
    this._put(id, { ...prev, endedAt: iso(this.now()), ok: Boolean(ok), error: String(error || "").slice(0, 200), died: 0, cut: 0 });
  }

  /** Wrap a running job: begun now, ended when the promise settles. Returns the same promise. */
  track(/** @type {string} */ id, /** @type {string} */ trigger, /** @type {Promise<unknown>} */ promise) {
    this.begin(id, trigger);
    return Promise.resolve(promise).then(
      (v) => {
        this.end(id, { ok: true });
        return v;
      },
      (err) => {
        this.end(id, { ok: false, error: err && err.message ? err.message : String(err) });
        throw err;
      }
    );
  }

  /** The jobs whose last run never ended (for the health check): [{ id, startedAt, died, until }]. */
  troubles() {
    const now = this.now();
    return Object.entries(this._all())
      .filter(([id, r]) => r && r.startedAt && !ended(r) && !this._live.has(id))
      .map(([id, r]) => {
        const died = (Number(r.died) || 0) + 1;
        const until = Date.parse(r.startedAt) + this.pauseAfter(died);
        return { id, startedAt: r.startedAt, died, until: Number.isFinite(until) ? iso(until) : null, waiting: Number.isFinite(until) && now < until };
      })
      .filter((t) => t.waiting || !t.until || now - Date.parse(t.until) < STALE_MS);
  }
}

/**
 * 8 Dec 2026 (additive): put the supervisor's heavy jobs that had no guard under one. For each duty named in `kinds`
 * (duty id → guard id): its waitFor also says "waits because …" when the guard refuses an automatic start (memory tight,
 * just started, a run that never ended), so the supervisor holds it as "waiting" instead of starting it; and its run is
 * recorded begun/ended with track(). A duty already wrapped is left alone.
 */
const HEAVY = { bench: "bench-run", "flow-learner": "flow-learn", "nowcast-learner": "nowcast-learn", "ten-night": "ten-night", "ten-groups": "ten-groups" };
function guardHeavyDuties(/** @type {Duty[]} */ duties, /** @type {TrainGuard} */ guard, /** @type {Record<string, string>} */ kinds = HEAVY, /** @type {string} */ trigger = "the supervisor") {
  if (!guard || !Array.isArray(duties)) return 0;
  let n = 0;
  for (const d of duties) {
    const id = kinds[d && d.id];
    if (!id || d.guarded || typeof d.run !== "function") continue;
    const baseWait = typeof d.waitFor === "function" ? d.waitFor : null;
    d.waitFor = () => {
      const w = baseWait ? baseWait() : "";
      if (w) return w;
      const g = guard.wait(id, trigger);
      return g ? `waits because ${g}` : "";
    };
    const baseRun = d.run;
    d.run = () => guard.track(id, trigger, Promise.resolve().then(() => baseRun()));
    d.guarded = id;
    n++;
  }
  return n;
}

module.exports = { TrainGuard, NAME, BASE_MS, HEAVY, guardHeavyDuties };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ startedAt: string, endedAt: string | null, trigger?: string, ok?: boolean | null, error?: string, died?: number, cut?: number }} Shape */
/** @typedef {{ docs: FileDocs, now?: () => number, startedAt?: number | null, graceMs?: number, baseMs?: number, maxMs?: number, log?: Log, hold?: ((now?: number) => string) | null, downloadHold?: ((now?: number) => string) | null, downloadIds?: string[], stoppedPlainly?: Stopped | null }} ConstructorArgs */
/** @typedef {(since: number) => boolean} Stopped */
/** @typedef {TrainGuard & { memory?: { pressure?: () => boolean } }} Watched  app.js adds memory */
/** @typedef {{ id: string, run: () => Promise<unknown>, waitFor?: () => string, guarded?: string, name?: string, due?: () => unknown }} Duty */
/** @typedef {TrainGuard & { memory: { pressure: () => unknown } }} Pressed  the same, once memory is known to be there */
