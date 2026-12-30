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

const MODEL = "market/nowcast-model.json";
const MIN_TAKEN = 60; // a session with fewer minutes read than this is passed over
const MAX_PER_RUN = 40;
const IST = 5.5 * 3600 * 1000;

const num = (x) => typeof x === "number" && Number.isFinite(x);
const iso = (ms) => new Date(ms).toISOString();
const tick = () => new Promise((r) => setImmediate(r));

class Nowcast {
  /**
   * @param docs      the record store
   * @param recorder  the market recorder (recordedDates, openDate, dayOf) — or a function returning it
   * @param horizon   the forecaster (ready, storedTo, replay, model)
   */
  constructor({ docs, recorder, horizon, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.recorder = recorder;
    this.horizon = horizon;
    this.now = now;
    this.log = log;
    this.apart = null; // server/learn-job.js live(): the learning in a process of its own (30 Dec 2026); null = here
    this._model = null;
    this._job = null;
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

  _save(m) {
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
      .filter((d) => d.taken >= MIN_TAKEN && d.date > last && d.date <= to && d.date !== open)
      .map((d) => d.date);
  }

  /** For the supervisor: how many recorded sessions wait (0 while a run is on). */
  behind() {
    if (this._job && !this._job.finishedAt) return 0;
    return this.pendingDates().length;
  }

  jobView() {
    return this._job ? { ...this._job } : null;
  }

  learn({ trigger = "itself" } = {}) {
    if (this._job && !this._job.finishedAt) return Promise.resolve({ busy: true });
    const dates = this.pendingDates().slice(0, MAX_PER_RUN);
    if (!dates.length) return Promise.resolve({ days: 0 });
    this._job = { trigger, phase: "reading the recorded sessions", total: dates.length, done: 0, rows: 0, startedAt: iso(this.now()), finishedAt: null, error: "" };
    this._rev += 1;
    return this._learn(dates)
      .catch((err) => {
        this._job.error = err.message || String(err);
        this.lastError = this._job.error;
        this.log.error(`[nowcast] learning failed: ${this._job.error}`);
        throw err;
      })
      .finally(() => {
        this._job.finishedAt = iso(this.now());
        this._rev += 1;
      });
  }

  /** The forecaster's usual miss and band multiplier for a target and regime, as the live forecast uses them. */
  _sdFn() {
    let hm = null;
    try {
      hm = this.horizon && typeof this.horizon.model === "function" ? this.horizon.model() : null;
    } catch (_) {
      hm = null;
    }
    if (!hm || !Array.isArray(hm.resSd)) return () => null;
    return (k, bucket, slot) => {
      const row = hm.resSd[k];
      if (!row || !num(row[bucket])) return null;
      const S = Array.isArray(hm.bandK) && num(hm.bandK[k]) ? hm.bandK[k] : num(hm.bandScale) ? hm.bandScale : 1;
      return { sd: row[bucket] * S * H.partScale(hm.bandT, k, slot), z: hm.z70 && num(hm.z70[k]) ? hm.z70[k] : 1.04 };
    };
  }

  async _learn(dates) {
    const job = this._job;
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
    const pct = (x) => (x === null || x === undefined ? "—" : `${x.toFixed(1)}%`);
    this.log.log(`[nowcast] replayed ${learned} recorded session(s) to ${m.lastDate || "—"}: live-price update ${s.leads ? "LEADS" : "does not lead"} (${s.mode}); miss cut at 5–10 min ${pct(s.short.gainPct)}, at 15–30 min ${pct(s.long.gainPct)}, over ${s.short.n.toLocaleString("en-IN")} + ${s.long.n.toLocaleString("en-IN")} scored forecasts`);
    return { days: learned, to: m.lastDate, leads: s.leads };
  }

  /** The arithmetic of a run: nothing is saved here. @returns { m: the new record, learned: sessions } */
  async _work(dates) {
    const job = this._job;
    const rec = this._rec();
    let m = JSON.parse(JSON.stringify(this.model()));
    const sdOf = this._sdFn();
    let learned = 0;
    for (const date of dates) {
      if (!this._ready()) break; // the forecaster lost its model meanwhile (it is retraining): the rest waits
      job.phase = `replaying ${date}`;
      let day = null;
      try {
        day = await rec.dayOf(date);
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
          for (const row of rows) {
            if (!row.p || !row.y || !num(row.price) || !num(row.sigma) || row.sigma <= 0) continue;
            const slotA = T.slotOf(row.t + 5 * 60000); // the minute of the bar's close
            if (slotA < 0) continue;
            for (const minute of N.MINUTES) {
              const p = col.p[slotA + minute];
              if (!num(p) || p <= 0) continue;
              const o = (p - row.price) / row.price / row.sigma;
              if (!num(o) || Math.abs(o) > 12) continue;
              for (let k = 0; k < row.y.length && k < 5; k += 1) {
                const band = sdOf(k, row.bucket, row.s);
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
