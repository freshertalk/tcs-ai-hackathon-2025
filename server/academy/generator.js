"use strict";
// The Academy's writing job: the course, unit by unit and in order, until it is written — however long that takes on a free tier.
//
//   RESUMABLE   each unit is saved the moment it passes; the job only ever asks for what is missing. Pausing, a restart or a
//               crash loses at most the one request in flight. A free job that was running when the server stopped carries on
//               by itself when it starts again (free requests cost nothing); a paid job never restarts by itself.
//   FREE TIER   one request at a time with a gap between them. A rate limit or an outage moves to the next free model; when
//               all of them are busy the job waits (longer each time) and tries again, and after enough of that it pauses with
//               the reason. It never turns to a paid company (writer.js has none in the free list).
//   QUALITY     a rejected answer is asked again, of the next model, told what was wrong; after MAX_TRIES the unit is listed
//               as failed, with why, and the job goes on. Several failures in a row pause the job: something is wrong.
//   SAFE        a unit that already has saved text is left alone unless the person asked to rewrite it, and even then the old
//               text stays until the new one passes (store.js keeps it afterwards too).
//
// One job at a time. State: the record "academy/job.json".

const { unitsIn, unitOf } = require("./units");
const { writeUnit, freeModels, paidChoices } = require("./writer");

const NAME = "academy/job.json";
const MAX_TRIES = 3; // quality tries for one unit in one run
const PAID_TRIES = 2; // a paid company is asked at most twice for a unit
const GAP_MS = 4000; // between requests: well under a free tier's rate
const WAITS_MS = [30000, 60000, 120000, 300000, 600000, 900000, 900000, 900000]; // when every free model is busy
const FAILED_IN_A_ROW = 5;
const KEEP_LOG = 30;
const TRANSIENT = new Set(["rate_limited", "timeout", "upstream", "unreachable", "search_failed"]);
const FATAL = new Set(["bad_key", "not_configured", "not_asked", "no_credit"]);
const DROP_MODEL = new Set(["bad_model", "forbidden"]);

const fail = (/** @type {string} */ message, /** @type {number} */ status = 400, /** @type {string} */ code = "invalid") => Object.assign(new Error(message), { status, code });

class Generator {
  /**
   * @param context  (unit) => the prompt's context (continuity), from the service
   * @param sleep    for tests; the default can be cut short by pause()
   */
  constructor(/** @type {ConstructorArgs} */ { ai, docs, content, context = () => ({}), now = () => Date.now(), log = console, gapMs = GAP_MS, sleep = null, onChange = null }) {
    this.ai = ai;
    this.docs = docs;
    this.content = content;
    this.context = context;
    this.now = now;
    this.log = log;
    this.gapMs = gapMs;
    this.onChange = onChange;
    this._sleep = sleep;
    this._wake = null;
    this._running = null; // the loop's promise while one is going
    this._stop = false;
    this._saved = null;
  }

  /* ------------------------------------------------------------------------------------------------ state */
  state() {
    if (!this._saved) {
      const s = this.docs.read(NAME, null);
      this._saved = s && typeof s === "object" ? s : { status: "idle", failed: {}, log: [] };
      if (!this._saved.failed) this._saved.failed = {};
      if (!this._saved.log) this._saved.log = [];
    }
    return this._saved;
  }
  _save(/** @type {Patch} */ patch = {}) {
    this._saved = { ...this.state(), ...patch, updatedAt: new Date(this.now()).toISOString() };
    this.docs.write(NAME, this._saved);
    if (this.onChange) this.onChange();
  }
  _note(/** @type {string} */ text, /** @type {string} */ tone = "") {
    this._save({ log: [{ at: new Date(this.now()).toISOString(), text: String(text).slice(0, 400), tone }, ...this.state().log].slice(0, KEEP_LOG) });
  }

  busy() {
    return Boolean(this._running);
  }

  /** What the page shows. */
  status() {
    const s = this.state();
    const queue = s.scope ? this._queue(s) : [];
    const alive = this.busy();
    return {
      status: alive ? s.status : s.status === "running" || s.status === "waiting" ? "stopped" : s.status,
      scope: s.scope || null,
      mode: s.mode || "free",
      company: s.company || "",
      rewrite: Boolean(s.rewrite),
      startedAt: s.startedAt || null,
      updatedAt: s.updatedAt || null,
      written: s.written || 0,
      current: alive ? s.current || null : null,
      waitUntil: alive && s.status === "waiting" ? s.waitUntil : null,
      why: s.why || "",
      remaining: queue.length,
      failed: Object.entries(s.failed)
        .filter(([id]) => unitOf(id))
        .map(([id, f]) => ({ id, label: unitOf(id).label, ...f })),
      log: s.log,
    };
  }

  /** The units still to write for a job, in course order. A rewrite is done once this job has written (or failed) them. */
  _queue(/** @type {Patch} */ s) {
    const done = new Set(s.done || []);
    return unitsIn(s.scope).filter((u) => {
      if (done.has(u.id)) return false;
      if (s.rewrite) return true;
      return !this.content.has(u.id);
    });
  }

  /* ------------------------------------------------------------------------------------------------ control */
  /** @param {string} mode @param {string} [provider] */
  _plan(mode, provider) {
    if (mode === "paid") {
      const choice = paidChoices(this.ai).find((c) => !provider || c.provider === provider);
      if (!choice) throw fail("No paid company with a saved key was found. Add a key on the AI page.", 409, "not_configured");
      return [choice];
    }
    const models = freeModels(this.ai);
    if (!models.length) throw fail("The free NVIDIA models are not set up. Add your free NVIDIA key on the AI page (build.nvidia.com).", 409, "not_configured");
    return models;
  }

  /**
   * Begin writing. @param scope - { type, id }  mode "free" | "paid"
   * Paid writing is bounded: one chapter, one module test or one unit at a time — never a whole module or the course.
   */
  start(/** @type {{ scope?: { type: string, id: string }, mode?: string, provider?: string, rewrite?: boolean, by?: string }} */ { scope = { type: "all" }, mode = "free", provider = "", rewrite = false, by = "" } = {}) {
    if (this.busy()) throw fail("The writer is already working. Pause it first.", 409, "busy");
    if (!["free", "paid"].includes(mode)) throw fail("Unknown way of writing.");
    const units = unitsIn(scope);
    if (!units.length) throw fail("There is nothing to write there.");
    if (mode === "paid" && !["chapter", "quiz", "unit"].includes(scope.type)) throw fail("Paid writing is one chapter or one module test at a time.", 400, "paid_scope");
    if (rewrite && scope.type === "all") throw fail("The whole course is never rewritten at once. Rewrite a module, a chapter or one part.", 400, "rewrite_scope");
    const specs = this._plan(mode, provider);
    const failed = { ...this.state().failed };
    for (const u of units) delete failed[u.id];
    this._stop = false;
    this._save({ status: "running", scope: { type: scope.type, id: scope.id === undefined ? "" : scope.id }, mode, provider: mode === "paid" ? specs[0].provider : "", company: specs[0].company, rewrite: Boolean(rewrite), by, startedAt: new Date(this.now()).toISOString(), written: 0, done: [], failed, current: null, why: "" });
    if (!this._queue(this.state()).length) {
      this._save({ status: "done", why: "Everything there is already written." });
      return this.status();
    }
    this._note(`Started: ${this._queue(this.state()).length} part(s) to write with ${mode === "paid" ? `${specs[0].company} ${specs[0].name} (paid)` : "the free NVIDIA models"}.`);
    this._launch();
    return this.status();
  }

  pause(/** @type {string} */ why = "Paused by you.") {
    const s = this.state();
    this._stop = true;
    if (this._wake) this._wake();
    if (s.status === "running" || s.status === "waiting") {
      this._save({ status: "paused", why, current: null });
      this._note(why);
    }
    return this.status();
  }

  /** Carry on with the same job: what is missing, and (after a pause) what failed, once more. */
  resume(/** @type {{ by?: string }} */ { by = "" } = {}) {
    if (this.busy()) throw fail("The writer is still finishing a request. Try again in a moment.", 409, "busy");
    const s = this.state();
    if (!s.scope) return this.start({ by });
    const specs = this._plan(s.mode, s.provider);
    this._stop = false;
    this._save({ status: "running", failed: {}, done: (s.done || []).filter((/** @type {string} */ id) => !s.failed[id]), why: "", company: specs[0].company });
    if (!this._queue(this.state()).length) {
      this._save({ status: "done", why: "Everything there is already written." });
      return this.status();
    }
    this._note("Resumed.");
    this._launch();
    return this.status();
  }

  /** After a server start: a FREE job that was in progress carries on. A paid one is left paused for a person to decide. */
  resumeIfWanted() {
    const s = this.state();
    if (this.busy() || !["running", "waiting"].includes(s.status) || !s.scope) return false;
    if (s.mode !== "free") {
      this._save({ status: "paused", why: "The server restarted. Paid writing does not restart by itself.", current: null });
      return false;
    }
    if (!freeModels(this.ai).length || (this.ai.freeAutoOn && !this.ai.freeAutoOn())) {
      this._save({ status: "paused", why: "The server restarted. Press Resume to carry on.", current: null });
      return false;
    }
    this._stop = false;
    this._note("The server restarted: free writing carries on where it stopped.");
    this._save({ status: "running" });
    this._launch();
    return true;
  }

  /** Resolves when the running job has stopped (for tests and shutdown). */
  idle() {
    return this._running || Promise.resolve();
  }

  _launch() {
    const run = () => this._loop();
    // A free job runs as "not a click" whenever the owner lets free requests run on their own: even a mistake here could then
    // never spend paid credit (the guard refuses it). A paid job keeps the click that asked for it.
    const guard = this.ai.guard;
    const asNobody = this.state().mode === "free" && guard && guard.freeOk && guard.freeOk();
    const p = (asNobody ? guard.run({ click: false, route: "market academy writer" }, run) : run())
      .catch((err) => {
        this.log.error(`[academy] the writer stopped: ${err && err.message}`);
        this._save({ status: "paused", why: `The writer stopped on an error: ${err && err.message}`, current: null });
      })
      .finally(() => {
        this._running = null;
        if (this.onChange) this.onChange();
      });
    this._running = p;
  }

  _wait(/** @type {number} */ ms) {
    if (this._sleep) return this._sleep(ms);
    return new Promise((resolve) => {
      const t = setTimeout(done, ms);
      if (t.unref) t.unref();
      const self = this;
      function done() {
        clearTimeout(t);
        self._wake = null;
        resolve();
      }
      this._wake = done;
    });
  }

  /* ------------------------------------------------------------------------------------------------ the loop */
  async _loop() {
    await null; // the caller has the job's first status before anything is asked
    let turn = 0; // which model leads: it stays with the one that is working
    let waits = 0;
    let failedInARow = 0;
    /** @type {Set<string>} */ const dropped = new Set();
    while (!this._stop) {
      const s = this.state();
      const unit = this._queue(s)[0];
      if (!unit) break;
      const paid = s.mode === "paid";
      const specs = this._plan(s.mode, s.provider).filter((m) => !dropped.has(m.model));
      if (!specs.length) return this._halt("None of the free models can be used with this key. Refresh the model list on the AI page.");
      const tries = paid ? PAID_TRIES : MAX_TRIES;
      let attempt = 0;
      let busyModels = 0;
      let feedback = [];
      let saved = false;
      let lastWhy = "";
      while (attempt < tries && !saved && !this._stop) {
        const spec = specs[turn % specs.length];
        this._save({ status: "running", waitUntil: null, current: { id: unit.id, label: unit.label, model: spec.name, company: spec.company, free: spec.free, attempt: attempt + 1 } });
        try {
          const r = await writeUnit(this.ai, unit, { spec, ctx: this.context(unit), feedback, by: s.by, now: this.now() });
          busyModels = 0;
          waits = 0;
          if (r.ok) {
            // a paused job still keeps what has already been written and paid for
            this.content.save(unit.id, r.version);
            saved = true;
          } else {
            attempt += 1;
            feedback = r.problems;
            lastWhy = `Rejected by the quality check: ${r.problems.slice(0, 3).join("; ")}`;
            this._note(`${unit.label}: ${spec.name} was rejected (${r.problems[0]}).`, "warn");
            turn += 1;
          }
        } catch (err) {
          const code = (err && err.code) || "error";
          lastWhy = (err && err.message) || "The request failed.";
          if (FATAL.has(code)) return this._halt(lastWhy);
          if (paid && TRANSIENT.has(code)) return this._halt(`${lastWhy} Paid writing stops here so no more is spent; press Resume to try again.`);
          if (DROP_MODEL.has(code)) {
            dropped.add(spec.model);
            this._note(`${spec.name} cannot be used (${lastWhy}); leaving it out.`, "warn");
            if (specs.length <= 1) return this._halt(lastWhy);
            specs.splice(specs.indexOf(spec), 1);
          } else if (TRANSIENT.has(code)) {
            if (this.ai.noteFailure) this.ai.noteFailure(spec, err);
            turn += 1;
            busyModels += 1;
            if (busyModels >= specs.length) {
              if (waits >= WAITS_MS.length) return this._halt(`The free NVIDIA models have not answered for a long while (${lastWhy}). Press Resume later.`);
              const ms = WAITS_MS[waits];
              waits += 1;
              busyModels = 0;
              this._save({ status: "waiting", waitUntil: new Date(this.now() + ms).toISOString(), why: `All free models are busy or unreachable (${lastWhy}). Waiting before the next try.`, current: null });
              await this._wait(ms);
              if (!this._stop) this._save({ status: "running", why: "" });
              continue;
            }
          } else {
            // an unreadable, cut-off, refused or malformed answer: a quality try
            attempt += 1;
            feedback = [lastWhy];
            this._note(`${unit.label}: ${spec.name} failed (${lastWhy})`, "warn");
            turn += 1;
          }
        }
        if (!saved && !this._stop) await this._wait(this.gapMs);
      }
      if (!saved && attempt < tries) break; // paused in the middle of this unit: it stays in the queue
      const now = this.state();
      if (saved) {
        failedInARow = 0;
        const failed = { ...now.failed };
        delete failed[unit.id];
        this._save({ done: [...(now.done || []), unit.id], written: (now.written || 0) + 1, failed, current: null });
      } else {
        failedInARow += 1;
        this._save({ done: [...(now.done || []), unit.id], failed: { ...now.failed, [unit.id]: { why: lastWhy.slice(0, 500), at: new Date(this.now()).toISOString(), kept: this.content.has(unit.id) } }, current: null });
        this._note(`${unit.label}: not written after ${tries} tries${this.content.has(unit.id) ? "; the saved text is unchanged" : ""}.`, "bad");
        if (failedInARow >= FAILED_IN_A_ROW) return this._halt(`${FAILED_IN_A_ROW} parts in a row failed (${lastWhy}). The writer paused so you can look.`);
      }
      if (!this._stop && this._queue(this.state()).length) await this._wait(this.gapMs);
    }
    if (!this._stop) {
      const end = this.state();
      const n = Object.keys(end.failed).length;
      this._save({ status: "done", current: null, why: n ? `${n} part${n === 1 ? "" : "s"} could not be written; press Resume to try ${n === 1 ? "it" : "them"} again.` : "" });
      this._note(`Finished: ${end.written || 0} part(s) written${n ? `, ${n} failed` : ""}.`, n ? "warn" : "good");
    }
    return undefined;
  }

  _halt(/** @type {string} */ why) {
    this._save({ status: "paused", why, current: null, waitUntil: null });
    this._note(why, "bad");
  }
}

module.exports = { Generator, NAME, MAX_TRIES, WAITS_MS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./store").ContentStore>} ContentStore */
/** @typedef {import("../market/indices").SeasonalPathCurrentPathRow} SeasonalPathCurrentPathRow */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("./service").ContextForOut} ContextForOut */
/** @typedef {import("./units").UnitsOfChapterRow} UnitsOfChapterRow */
/** @typedef {{ ai: AiService, docs: FileDocs, content: ContentStore, context?: (u: UnitsOfChapterRow) => ContextForOut, now?: () => number, log?: Log, gapMs?: number, sleep?: ((ms: number) => Promise<unknown>) | null, onChange?: ((name: string) => unknown) | null }} ConstructorArgs */
/** @typedef {{ status?: string, scope?: { type: string, id: string | number }, mode?: string, provider?: string, company?: string, rewrite?: boolean, by?: string, startedAt?: string, written?: number, done?: string[], failed?: Record<string, { why: string, at: string, kept: boolean }>, current?: Current | null, why?: string, log?: { at: string, text: string, tone: string }[], waitUntil?: string | null, updatedAt?: string }} Patch */
/** @typedef {{ id?: string, label?: string, model?: string, company?: string, free?: boolean, attempt?: number, at?: string, provider?: string, by?: string, data?: Data, note?: string, verified?: { by: string, disputed: number }, y?: number, path?: SeasonalPathCurrentPathRow[] }} Current */
/** @typedef {{ introduction?: string, basics?: string[], sections?: Section[], examples?: { title: string, story: string, takeaway: string }[], summary?: string[], terms?: Term[], tables?: { title: string, columns: string[], rows: unknown[][] }[], bullish?: string[], bearish?: string[], limitations?: string[], facts?: string[], interpretations?: string[], assumptions?: string[], applications?: string[], misconceptions?: { myth: string, truth: string }[], questions?: Question[], scenarios?: Scenario[], remember?: { term: string, why: string }[] }} Data */
/** @typedef {{ number: string, title: string, explanation: string, comparison: string, why: string, example: string }} Section */
/** @typedef {{ term: string, slug: string, full_form: string, simple_meaning: string, how_it_works: string, example: string, how_to_interpret: string, bullish_bearish: string, common_mistakes: string, related: string[] }} Term */
/** @typedef {{ question: string, answer: string | number, options?: string[], explanation?: string, chapter?: string }} Question */
/** @typedef {{ title: string, situation: string, question: string, answer: string, explanation: string, chapter: string }} Scenario */
