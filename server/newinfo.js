"use strict";
// Information the price bars do not hold (2 January 2027) — docs/architecture/82-new-information.md. The owner: "start trying signals built
// on new information". This is the clock and the record; the arithmetic is market/newinfo.js, the heavy half newinfo-job.js.
//
//   FILES    NSE's public files of every stored session, back to the first: deliveries, and the day's futures and options. Read once, the
//            newest first, seconds apart, never in the hours the owner keeps free of downloads. About 15 KB a session is kept, on the cold
//            shelf; it can be read again, so it stays out of the backups
//   STUDY    when enough of it is there, and again after every five new sessions: what each figure was worth, and what they add to the
//            learned ranking
//   TRIAL    what was measured on the past only earns a place on paper. From that evening on its new sessions are added and judged by
//            market/proof.js. Until one is proven nothing here changes a score, a list or a word anywhere else
//
// It reads public files and the store. No order, no AI.

const P = require("./market/proof");
const N = require("./market/newinfo");
const DR = require("./market/dayrank");
const { istDate } = require("./figures");

const SHELF = "new_info";
const INDEX = "market/new-info-files.json"; // { got: { date: "cf" }, tries: { date: n }, at, error }
const DOC = "market/new-info.json"; // the newest study without its days, and the forms on trial with theirs
const PER_RUN = 300; // sessions a run; the next run carries on
const TRIES = 2; // a file the exchange does not have is asked for twice
const ENOUGH = 0.95; // of the sessions read (or known not to be there) before the first study
const AGAIN = 5; // new sessions between two studies
const KEEP = 400; // days kept of a form on trial
const PUBLISHED = 20.5 * 60; // the day's files are expected from 8:30 PM India time

class NewInfo {
  /**
   * @param sessions () → the stored sessions' dates, oldest first   @param symbols () → the stocks whose deliveries are kept
   * @param newest () → the newest session the price store holds in full   @param who async () → which stocks count on which day
   * @param hold (now) → why a download must wait now, or ""   @param job (input, { file, heapMb, hear }) → the job's answer (setupfactory.js runJob)
   */
  constructor(/** @type {ConstructorArgs} */ { docs, sessions, symbols, newest, who = async () => null, hold = () => "", job, tell = () => {}, now = () => Date.now(), log = console }) {
    this.docs = docs;
    /** @type {{ at: number, list: string[] }} */ let held = { at: 0, list: [] };
    // the supervisor asks every minute: the saved bars are opened again at most every ten
    this.sessions = () => {
      if (!held.list.length || this.now() - held.at >= 600000) held = { at: this.now(), list: sessions() };
      return held.list;
    };
    this.symbols = symbols;
    this.newest = newest;
    this.who = who;
    this.hold = hold;
    this.job = job;
    this.tell = tell;
    this.now = now;
    this.log = log;
    /** @type {Promise<unknown> | null} */ this._files = null;
    /** @type {Promise<unknown> | null} */ this._study = null;
  }

  /* ------------------------------------------------------------------------------------------- the files */
  /** @returns {Index} */
  _index() {
    return this.docs.read(INDEX, null) || { got: {}, tries: {}, at: null, error: "" };
  }
  /** The sessions whose files are still to be read, newest first. */
  missing(/** @type {Index} */ idx = this._index()) {
    const now = this.now();
    const today = istDate(now);
    const late = ((now + 5.5 * 3600000) % 86400000) / 60000 >= PUBLISHED;
    return this.sessions()
      .filter((d) => (d < today || (d === today && late)) && idx.got[d] !== "cf" && (idx.tries[d] || 0) < TRIES)
      .reverse();
  }
  filesDue() {
    if (this._files || this.hold(this.now())) return "";
    const n = this.missing().length;
    return n ? `${n} session${n === 1 ? "" : "s"} without the exchange's delivery and futures files` : "";
  }
  files() {
    if (!this._files) this._files = this._read().finally(() => (this._files = null));
    return this._files;
  }
  async _read() {
    const dates = this.missing().slice(0, PER_RUN);
    if (!dates.length) return { done: 0 };
    let saved = 0;
    /** @type {Promise<unknown>} */ let last = Promise.resolve();
    const note = (/** @type {(idx: Index) => void} */ fn) => {
      const idx = this._index();
      fn(idx);
      this.docs.write(INDEX, { ...idx, at: new Date(this.now()).toISOString() });
    };
    const hear = (/** @type {{ day?: { date: string, got: string, z: string }, failed?: string, error?: string }} */ m) => {
      if (m && m.day) {
        const { date, got, z } = m.day;
        last = last.then(async () => {
          if (got) await this.docs.coldPut(SHELF, date, { v: 1, got, z });
          saved += 1;
          note((idx) => {
            idx.error = "";
            if (got) idx.got[date] = got;
            if (got !== "cf") idx.tries[date] = (idx.tries[date] || 0) + 1;
          });
        });
        last.catch((err) => this.log.error(`[new-info] ${date}: ${err && err.message ? err.message : err}`));
      } else if (m && m.error) note((idx) => (idx.error = String(m.error).slice(0, 200)));
      return !this.hold(this.now()); // the owner's hours began: the rest another time
    };
    let out = null;
    try {
      out = /** @type {{ done: number, error: string }} */ (await this.job({ work: "files", dates, symbols: this.symbols() }, { file: "newinfo-job.js", heapMb: 700, hear }));
    } catch (err) {
      await last;
      if (this.hold(this.now())) return { done: saved }; // stopped by the clock, not by a fault
      throw err;
    }
    await last;
    this.log.log(`[new-info] ${saved} of ${dates.length} sessions' files read${out.error ? `; stopped: ${out.error}` : ""}`);
    if (out.error && !saved) throw new Error(out.error);
    return { done: saved };
  }

  /* ------------------------------------------------------------------------------------------- the study */
  _rec() {
    return this.docs.read(DOC, null);
  }
  studyDue() {
    if (this._study || this._files) return "";
    const newest = this.newest();
    const idx = this._index();
    const all = this.sessions();
    const read = all.filter((d) => idx.got[d]);
    if (!newest || read.length < DR.RULE.first + 100) return "";
    const r = this._rec();
    if (!r || r.version !== N.RULE.version) return read.length + all.filter((d) => !idx.got[d] && (idx.tries[d] || 0) >= TRIES).length >= all.length * ENOUGH ? "the new information has not been measured yet" : "";
    const fresh = all.filter((d) => d > r.newest && d <= newest).length;
    return fresh >= AGAIN ? `${fresh} new sessions since it was measured` : "";
  }
  study() {
    if (!this._study) this._study = this._measure().finally(() => (this._study = null));
    return this._study;
  }
  async _measure() {
    const old = this._rec();
    const same = old && old.version === N.RULE.version;
    /** @type {OnTrial[]} */ const forms = same ? old.forms : [];
    const alive = forms.filter((f) => f.stage === "trial" || f.stage === "proven");
    const r = /** @type {any} */ (await this.job({ work: "study", who: await this.who(), to: this.newest() || "", forms: alive.filter((f) => f.name).map(({ id, name, at, way }) => ({ id, name, at, way })) }, { file: "newinfo-job.js", heapMb: 3072 }));
    if (!r || r.empty || !r.newest) throw new Error("there is no stored 5-minute history yet");
    const next = forms.map((f) => {
      if (!alive.includes(f)) return f;
      const have = new Set(f.days.map((d) => d.date));
      const days = [...f.days, .../** @type {OnTrial["days"]} */ (r.fresh[f.id] || []).filter((d) => d.date > f.since && !have.has(d.date))].slice(-KEEP);
      const v = P.judge(/** @type {any} */ ({ ...f, days }));
      if (f.stage !== v.stage) this.tell({ id: `new-info:${f.id}:${v.stage}`, kind: "factory", level: "info", title: v.stage === "proven" ? "A reading from new information has proved itself" : `A reading from new information is ${v.stage}`, text: `${sayForm(f)}. ${v.why}`, symbol: "", paper: v.stage !== "proven" });
      return { ...f, days, stage: v.stage, why: v.why, next: v.next };
    });
    const enrol = (/** @type {Omit<OnTrial, "group" | "k" | "since" | "days" | "stage" | "why" | "next">} */ f, /** @type {boolean} */ passed) => {
      if (next.some((x) => x.id === f.id)) return;
      const e = { ...f, group: passed ? "passed" : "watch", k: next.length + 1, since: r.newest, days: [] };
      const v = P.judge(/** @type {any} */ (e));
      next.push({ ...e, stage: v.stage, why: v.why, next: v.next });
    };
    for (const x of r.single.rows) if (x.pass) enrol({ id: `one-${N.NAMES.indexOf(x.name)}-${x.at}`, name: x.name, at: x.at, way: x.way }, true);
    // the ranking goes on paper only when its past made money after costs at all: a loser needs no trial
    for (const x of r.ranks) {
      if (x.more && x.more.net > 0) enrol({ id: `info-${x.at}`, name: "", at: x.at, way: "" }, x.pays);
      if (x.sure && x.sure.days >= 60 && x.sure.net > 0) enrol({ id: `info-${x.at}-sure`, name: "", at: x.at, way: "sure" }, x.surePays);
    }
    const { fresh, ...rec } = r; // the days themselves are not kept
    this.docs.write(DOC, { ...rec, forms: next });
    const passed = r.single.rows.filter((/** @type {{ pass: boolean }} */ x) => x.pass).length;
    this.log.log(`[new-info] measured on ${r.sessions} sessions: ${passed} of ${r.single.tried} figures paid after costs beyond luck; ${next.filter((f) => f.stage === "trial").length} on trial`);
    return { sessions: r.sessions, passed };
  }

  /* ------------------------------------------------------------------------------------------- reading */
  view() {
    const idx = this._index();
    const all = this.sessions();
    const got = all.filter((d) => idx.got[d]);
    const r = this._rec();
    const of = (/** @type {string} */ k) => got.filter((d) => idx.got[d].includes(k)).length;
    return {
      files: { wanted: all.length, read: got.length, delivery: of("c"), futures: of("f"), notThere: all.filter((d) => idx.got[d] !== "cf" && (idx.tries[d] || 0) >= TRIES).length, from: got[0] || null, to: got[got.length - 1] || null, running: Boolean(this._files), error: idx.error || "", at: idx.at },
      running: Boolean(this._study),
      study: r
        ? { at: r.at, sessions: r.sessions, from: r.from, to: r.to, tried: r.single.tried, luck95: r.single.luck95, passed: r.single.rows.filter((/** @type {{ pass: boolean }} */ x) => x.pass).length, rows: [...r.single.rows].sort((a, b) => Number(b.t ?? -99) - Number(a.t ?? -99)), ranks: r.ranks }
        : null,
      forms: ((r && r.forms) || []).map((/** @type {OnTrial} */ f) => ({ id: f.id, text: sayForm(f), stage: f.stage, why: f.why, next: f.next, since: f.since, now: scoreOf(f.days) })),
    };
  }
}
const scoreOf = (/** @type {OnTrial["days"]} */ days) => {
  const s = P.score(/** @type {any} */ (days));
  return { days: s.days, R: s.R, t: s.t };
};
const clock = (/** @type {number} */ m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} AM`;
/** A form on trial in words. */
function sayForm(/** @type {{ name: string, at: number, way: string }} */ f) {
  if (!f.name) return `The learned ranking with the new information, ${clock(f.at)}${f.way === "sure" ? ", only on days it expects more than the costs" : ""}`;
  return `Buy the three stocks with the ${f.way === "hi" ? "highest" : "lowest"} "${f.name}", sell short the three with the ${f.way === "hi" ? "lowest" : "highest"}, ${clock(f.at)}`;
}

module.exports = { NewInfo, SHELF, INDEX, DOC, sayForm };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ got: Record<string, string>, tries: Record<string, number>, at: string | null, error: string }} Index */
/** @typedef {{ id: string, name: string, at: number, way: string, group: string, k: number, since: string, days: { date: string, R: number, stress: number, n: number }[], stage: string, why: string, next: number | null }} OnTrial */
/** @typedef {{ docs: FileDocs, sessions: () => string[], symbols: () => string[], newest: () => string | null, who?: () => Promise<unknown>, hold?: (now: number) => unknown, job: (input: unknown, o?: { file?: string, heapMb?: number, hear?: ((m: any) => unknown) | null }) => Promise<unknown>, tell?: (a: { id: string, kind: string, level: string, title: string, text: string, symbol: string, paper: boolean }) => void, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {NonNullable<ReturnType<NewInfo["view"]>>} ViewOut */
