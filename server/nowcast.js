"use strict";
// The live-price update's evening learner (8 Dec 2026). The arithmetic is in market/nowcast.js; this keeps its record.
//
//   READS    the market recorder's sessions (server/recorder.js: every stock's last price, once a minute) and the
//            forecaster's own call for every 5-minute bar of the same sessions (Horizon.replay, from the stored bars).
//   DOES     for every stock, every bar and every minute after the bar's close (1 to 5): the price at that minute, the
//            forecaster's call and the outcome at 5, 10, 15, 20 and 30 minutes. Each session is SCORED with the record as it
//            stood before it is LEARNED (out of sample), and the update leads the Desk only on proof (market/nowcast.js).
//   WHEN     after the close, by the Automation supervisor ("Live-price update: evening learning"), like the other learners.
//            At most 40 sessions a run, so a first run on a long shelf is spread over a few quiet moments.
//
// It reads stored records only: no Zerodha request, no AI model, no order.

const N = require("./market/nowcast");
const T = require("./market/tapeflow");
const H = require("./market/horizon");
const { bandFactor } = require("./market/pace");

const MODEL = "market/nowcast-model.json";
const MIN_TAKEN = 60; // a session with fewer minutes read than this is passed over
const MAX_PER_RUN = 40;
const IST = 5.5 * 3600 * 1000;

const { num } = require("./figures");
const iso = (/** @type {number} */ ms) => new Date(ms).toISOString();
const tick = () => new Promise((r) => setImmediate(r));

class Nowcast {
  /**
   * @param docs      the record store
   * @param recorder  the market recorder (recordedDates, openDate, dayOf) — or a function returning it
   * @param horizon   the forecaster (ready, storedTo, replay, model)
   */
  constructor(/** @type {ConstructorArgs} */ { docs, recorder, horizon, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.recorder = recorder;
    this.horizon = horizon;
    this.now = now;
    this.log = log;
    /** @type {((self: Nowcast, dates: string[]) => Promise<Replayed | null>) | null} */ this.apart = null; // server/learn-job.js live(): the learning in a process of its own (30 Dec 2026); null = here
    this._model = null;
    /** @type {Job | null} */ this._job = null;
    this._rev = 0;
    this.lastError = "";
  }

  _rec() {
    try {
      return typeof this.recorder === "function" ? this.recorder() : this.recorder;
    } catch (_) {
      return null;
    }
  }

  model() {
    if (!this._model) this._model = N.fromJSON(this.docs.read(MODEL, null));
    return this._model;
  }

  _save(/** @type {Shape} */ m) {
    this._model = m;
    this._rev += 1;
    this.docs.write(MODEL, m);
  }

  fingerprint() {
    const j = this._job;
    return `${this._rev}|${j ? `${j.phase}|${j.done}|${j.finishedAt || ""}` : ""}`;
  }

  summary() {
    return N.summary(this.model());
  }

  _ready() {
    try {
      return Boolean(this.horizon && typeof this.horizon.ready === "function" && this.horizon.ready());
    } catch (_) {
      return false;
    }
  }

  /** Recorded sessions the stored price history covers that the update has not learned yet, oldest first. */
  pendingDates() {
    const rec = this._rec();
    if (!rec || typeof rec.recordedDates !== "function" || !this._ready()) return [];
    let to = "";
    try {
      to = typeof this.horizon.storedTo === "function" ? this.horizon.storedTo() || "" : "";
    } catch (_) {
      to = "";
    }
    if (!to) return [];
    const open = typeof rec.openDate === "function" ? rec.openDate() : "";
    const last = this.model().lastDate || "";
    return rec
      .recordedDates()
      .filter((/** @type {{ date: string, taken: number }} */ d) => d.taken >= MIN_TAKEN && d.date > last && d.date <= to && d.date !== open)
      .map((/** @type {{ date: string, taken: number }} */ d) => d.date);
  }

  /** For the supervisor: how many recorded sessions wait (0 while a run is on). */
  behind() {
    if (this._job && !this._job.finishedAt) return 0;
    return this.pendingDates().length;
  }

  jobView() {
    return this._job ? { ...this._job } : null;
  }

  learn(/** @type {{ trigger?: string }} */ { trigger = "itself" } = {}) {
    if (this._job && !this._job.finishedAt) return Promise.resolve({ busy: true });
    const dates = this.pendingDates().slice(0, MAX_PER_RUN);
    if (!dates.length) return Promise.resolve({ days: 0 });
    this._job = { trigger, phase: "reading the recorded sessions", total: dates.length, done: 0, rows: 0, startedAt: iso(this.now()), finishedAt: null, error: "" };
    this._rev += 1;
    return this._learn(dates)
      .catch((err) => {
        const failed = /** @type {Job} */ (this._job);
        failed.error = err.message || String(err);
        this.lastError = failed.error;
        this.log.error(`[nowcast] learning failed: ${failed.error}`);
        throw err;
      })
      .finally(() => {
        /** @type {Job} */ (this._job).finishedAt = iso(this.now());
        this._rev += 1;
      });
  }

  /** The forecaster's usual miss and band multiplier for a target and regime, as the live forecast uses them. */
  _sdFn() {
    /** @type {Hm | null} */ let hm = null;
    try {
      hm = this.horizon && typeof this.horizon.model === "function" ? this.horizon.model() : null;
    } catch (_) {
      hm = null;
    }
    if (!hm || !Array.isArray(hm.resSd)) return () => null;
    return /** @param {number} k @param {number} bucket @param {number} [slot] @param {import("./market/pace").Pace} [pace] */ (k, bucket, slot, pace) => {
      const row = hm.resSd[k];
      if (!row || !num(row[bucket])) return null;
      const S = Array.isArray(hm.bandK) && num(hm.bandK[k]) ? hm.bandK[k] : num(hm.bandScale) ? hm.bandScale : 1;
      return { sd: row[bucket] * S * H.partScale(hm.bandT, k, slot) * bandFactor(pace, bucket), z: hm.z70 && num(hm.z70[k]) ? hm.z70[k] : 1.04 };
    };
  }

  /** @returns {Promise<LearnResult>} */
  async _learn(/** @type {string[]} */ dates) {
    const job = /** @type {Job} */ (this._job);
    const r = typeof this.apart === "function" ? await this.apart(this, dates) : await this._work(dates);
    if (!r) {
      job.phase = "put off: the forecaster was trained again meanwhile";
      return { days: 0, reason: job.phase };
    }
    if (r.done !== undefined) Object.assign(job, { done: r.done, rows: r.rows });
    const { m, learned } = r;
    this._save(m);
    job.phase = "done";
    const s = N.summary(m);
    const pct = (/** @type {number | null} */ x) => (x === null || x === undefined ? "—" : `${x.toFixed(1)}%`);
    this.log.log(`[nowcast] replayed ${learned} recorded session(s) to ${m.lastDate || "—"}: live-price update ${s.leads ? "LEADS" : "does not lead"} (${s.mode}); miss cut at 5–10 min ${pct(s.short.gainPct)}, at 15–30 min ${pct(s.long.gainPct)}, over ${s.short.n.toLocaleString("en-IN")} + ${s.long.n.toLocaleString("en-IN")} scored forecasts`);
    return { days: learned, to: m.lastDate, leads: s.leads };
  }

  /**
   * The arithmetic of a run: nothing is saved here. Returns { m: the new record, learned: sessions }
   * @returns {Promise<Replayed>}
   */
  async _work(/** @type {string[]} */ dates) {
    const job = /** @type {Job} */ (this._job);
    const rec = this._rec();
    let m = JSON.parse(JSON.stringify(this.model()));
    const sdOf = this._sdFn();
    let learned = 0;
    for (const date of dates) {
      if (!this._ready()) break; // the forecaster lost its model meanwhile (it is retraining): the rest waits
      job.phase = `replaying ${date}`;
      /** @type {Day | null} */ let day = null;
      try {
        day = /** @type {Day | null} */ (/** @type {unknown} */ (await /** @type {Recorder} */ (rec).dayOf(date)));
      } catch (_) {
        day = null;
      }
      const sess = N.newSession(m);
      if (day && day.cols) {
        // the minute's reading is taken a few seconds into the minute: its offset, from the first reading of the session
        const firstMs = day.first ? Date.parse(day.first) : NaN;
        const offset = num(firstMs) ? Math.max(0, Math.min(0.9, (((firstMs + IST) % 60000) / 60000))) : 0.1;
        await this.horizon.replay([date], (sym, d, rows) => {
          const col = day.cols[sym];
          if (!col || !Array.isArray(col.p)) return;
          for (const row of /** @type {BarRow[]} */ (rows)) {
            if (!row.p || !row.y || !num(row.price) || !num(row.sigma) || row.sigma <= 0) continue;
            const slotA = T.slotOf(row.t + 5 * 60000); // the minute of the bar's close
            if (slotA < 0) continue;
            for (const minute of N.MINUTES) {
              const p = col.p[slotA + minute];
              if (!num(p) || p <= 0) continue;
              const o = (p - row.price) / row.price / row.sigma;
              if (!num(o) || Math.abs(o) > 12) continue;
              for (let k = 0; k < row.y.length && k < 5; k += 1) {
                const band = sdOf(k, row.bucket, row.s, row.pace);
                N.observe(sess, k, minute + offset, { o, mu: row.p[k], y: row.y[k], sd: band ? band.sd : null, z: band ? band.z : null });
              }
            }
          }
        });
        await tick();
      }
      m = N.merge(m, sess, date);
      if (sess.rows) learned += 1;
      job.done += 1;
      job.rows += sess.rows;
      this._rev += 1;
    }
    return { m, learned };
  }

  status() {
    return { ...this.summary(), job: this.jobView(), pending: this.pendingDates().length, error: this.lastError };
  }
}

module.exports = { Nowcast, MODEL };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./horizon").Horizon>} Horizon2 */
/** @typedef {InstanceType<typeof import("./recorder").Recorder>} Recorder */
/** @typedef {import("./market/tapeflow").EmptyDayFut} EmptyDayFut */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ docs: FileDocs, recorder: Recorder | (() => Recorder), horizon: Horizon2, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ version: number, cells: CellRow[][], evidence: EvidenceRowRow[][], ll: { short: number[], long: number[] }, bins: { short: number[][], long: number[][] }, llN: { short: number, long: number }, mode: string, leads: boolean, days: number, rows: number, lastDate: string, history: HistoryRow[], changed: null }} Shape */
/** @typedef {{ n: number, fl: number, oo: number, om: number, mm: number, oy: number, my: number, yy: number }} CellRow */
/** @typedef {{ n: number, bar: number, bridge: number, fit: number, hitNow: number, hitBar: number, nd: number, coverBar: number, coverNow: number, nc: number }} EvidenceRowRow */
/** @typedef {{ date: string, rows: number, short: number, long: number }} HistoryRow */
/** @typedef {NonNullable<ReturnType<Nowcast["status"]>>} StatusOut */
/** @typedef {{ version?: number, champion?: string, Wall?: number[][][], arena?: { n: number, se: number[][] }, stockCal?: StockCal, trainedAt?: string, lastDate?: string, stats?: Stats, W?: number[][], resSd: number[][], z70: number[], slope?: number[], bandScale: number, recipe?: number, market?: string, bandT?: number[][], bandK?: number[], temp?: number[], tempEv?: { n: number, ll: number[][] }, profiles?: Record<string, Profile>, seg?: Seg, live?: { bias: Record<string, never>, tilt: Record<string, never>, n: number }, validation?: Validation, learned?: { days: number, lastAt: string | null }, touch?: number[][][][], rows?: number, boost?: Boost }} Hm */
/** @typedef {{ on: boolean, recs: Record<string, { pp: number, pa: number }>, se: number[], n: number }} StockCal */
/** @typedef {{ w: number, n: number, xtx: number[], xty: number[], yy: number[] }} Stats */
/** @typedef {{ sigma: number, day: number, beta: number, vol: number[], closes: ((string | number)[])[], n: number, lastDate: string }} Profile */
/** @typedef {{ stats: Stats[], W: (number[][] | null)[], alpha: number[], evidence: { n: number, se: number[][] } }} Seg */
/** @typedef {{ from: string, to: string, trainTo: string, sessions: number, stocks: number, examples: number, horizons: Horizon[], pooled: { h: number, skill: number, dirAcc: number }[], recipe: number, split: string, scales: string, choose: number, measure: number, chooseSessions: number, measureSessions: number }} Validation */
/** @typedef {{ h: number, minutes: number, n: number, dirAcc: number, skill: number, missPct: number, naivePct: number, coverage: number, bins: object[] }} Horizon */
/** @typedef {{ on: boolean[], trees: unknown[][], record: RecordRow[], trainedRows: number, features: number, trainedAt: string }} Boost */
/** @typedef {{ trees: number, gainPick: number, gainJudge: number, judged: number, on: boolean }} RecordRow */
/** @typedef {{ date: string, symbols?: string[], fut?: EmptyDayFut, cols: Record<string, Col>, taken: number, first: string, last?: string, slotsTaken?: number[], sec?: null[], failed?: number, extra?: number | null }} Day */
/** @typedef {{ p: number[], v?: number[], a?: number[], b?: number[], s?: number[], fp?: number[], fv?: number[], oi?: number[] }} Col */
/** @typedef {{ days: number, to?: string, leads?: boolean, reason?: string, ok?: boolean, trained?: boolean, trainedAt?: string, trainedTo?: string, sessions?: number, testSessions?: number, stocks?: number, rows?: number, busy?: boolean, error?: string, history?: { stocks: number, sessions: number, to: string }, calls?: number, on?: boolean }} LearnResult */
/** @typedef {{ trigger: string, phase: string, total: number, done: number, rows: number, startedAt: string, finishedAt: string | null, error: string }} Job */
/** @typedef {{ m: Shape, learned: number, done?: number, rows?: number }} Replayed what a run gives back */
/** @typedef {{ p: number[] | null, y: number[] | null, price: number, sigma: number, t: number, bucket: number, s: number, pace?: import("./market/pace").Pace }} BarRow one finished bar as horizon.replay gives it */
