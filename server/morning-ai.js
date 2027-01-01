"use strict";
// The 7:30 AM analysis (8 Dec 2026, the owner: "based on the data collected from KITE API, if required, run once paid AI in
// morning 7:30 AM IST to do proper AI analysis and display the results. But you can use FREE NVIDIA AI models multiple times").
//
//   WHEN     each NSE trading day from 7:30 AM (if the server was down then, as soon as it is up, until 9:15 AM), once a day,
//            with no page open: it runs on the server's own clock.
//   WHAT     the market briefing's figures (server/home-brief.js: the market's tide, sectors, world cues, the NIFTY 500's
//            breadth, the morning setup, Stocks of the Day's watch list, the news mood, the expiries), the Ten at 8 AM's
//            prepared list, and the owner's own record on those stocks — all from what the server stored from Zerodha and NSE.
//   HOW      ONE request a trading morning to the default model of the AI page (its fallbacks only when it fails; ai/lead.js),
//            by the owner's instruction: mode "paid" (the default) makes it, "off" never. It runs in the spend guard's "morning"
//            context (ai/spend.js), which allows that request and nothing else.
//   SHOWN    on /vdesk (the 7:30 AM analysis panel), with who wrote it; the owner can run it again by a press.
// The desk's own lists, levels and records never depend on this: the AI only reads them and comments. No order, ever.

const DOC = "ai/morning-ai.json";
const IST = 5.5 * 3600000;
const FROM = 7 * 60 + 30;
const UNTIL = 9 * 60 + 15;
const MODES = ["paid", "off"]; // the old "fallback" (paid only if the free answer failed) ended with the free models' lead: it counts as "paid"
const KEEP = 20;
const PAGES = [
  ["home", "nifty50"],
  ["daypicks", "nifty500"],
  ["ten", "nifty100"],
];

const { istDate } = require("./figures");
const istMin = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const weekday = (/** @type {string} */ date) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d >= 1 && d <= 5;
};
const msg = (/** @type {Error} */ err) => String((err && err.message) || err || "failed").slice(0, 240);

/** A run as the page reads it. One kept before 1 Jan 2027 had two answers, a free and a paid one: the paid one was the one shown. */
function shown(/** @type {ReadRun | null | undefined} */ r) {
  if (!r || (!r.free && !r.paid)) return r || null;
  const { free, paid, ...rest } = r;
  const best = paid && paid.review ? paid : free && free.review ? free : paid || free;
  return { ...rest, ...best };
}

class MorningAI {
  /**
   * @param review  the page reviewer (server/page-review.js): _figures("home") and its desk (ai/pagedesk.js)
   * @param ai      the AI service (keys, models, the spend guard)
   * @param ten     () → the Ten at 8 AM in brief, or null
   * @param kiteOn  () → is Zerodha connected?
   */
  constructor(/** @type {ConstructorArgs} */ { docs, review, ai, ten = null, kiteOn = () => false, isTradingDay = weekday, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.review = review;
    this.ai = ai;
    this.ten = ten;
    this.kiteOn = kiteOn;
    this.isTradingDay = isTradingDay;
    this.now = now;
    this.log = log;
    this.busy = null;
    this.timer = null;
    this._paidLeft = false; // set only while today's run is about to make its one paid request
    if (ai && ai.guard) ai.guard.morningAllowed = () => this._paidLeft;
  }

  _doc() {
    const d = this.docs ? this.docs.read(DOC, null) : null;
    return d && typeof d === "object" ? { mode: MODES.includes(d.mode) ? d.mode : "paid", runs: Array.isArray(d.runs) ? d.runs : [] } : { mode: "paid", runs: [] };
  }

  _save(/** @type {{ mode: string, runs: Run[] }} */ d) {
    if (this.docs) this.docs.write(DOC, { ...d, runs: d.runs.slice(-KEEP) });
  }

  settings() {
    const d = this._doc();
    return { mode: d.mode, modes: MODES };
  }

  /** The owner's choice: "paid" (the default model once each trading morning) or "off" (only on a press). */
  setSettings(/** @type {{ mode?: string }} */ { mode } = {}) {
    const d = this._doc();
    if (mode !== undefined) {
      if (!MODES.includes(mode)) throw Object.assign(new Error("Choose paid or off."), { status: 400, code: "invalid" });
      d.mode = mode;
    }
    this._save(d);
    return this.settings();
  }

  /** Today's run, or null. */
  today() {
    const date = istDate(this.now());
    return this._doc().runs.find((/** @type {ReadRun} */ r) => r.date === date) || null;
  }

  /** Should the clock run it now? */
  due(/** @type {number} */ now = this.now()) {
    const date = istDate(now);
    if (!this.isTradingDay(date) || this.busy) return false;
    const m = istMin(now);
    if (m < FROM || m >= UNTIL) return false;
    if (this.ai && this.ai.master && !this.ai.master.allows()) return false; // the owner's AI switch is off (ai/master.js)
    return this._doc().mode !== "off" && !this.today();
  }

  async _figures() {
    const f = await this.review._figures("home", "nifty50", {});
    let ten = null;
    try {
      ten = this.ten ? this.ten() : null;
    } catch (_) {
      ten = null;
    }
    return { ...f, tenAt8: ten && ten.picks && ten.picks.length ? ten : null, zerodha: this.kiteOn() ? "connected" : "not connected yet: everything here is from the stored data of the last session" };
  }

  /**
   * Run the analysis. @param trigger "the 7:30 AM clock" or "you asked"; @param press the owner's press
   * (a click context already allows paid credit).
   */
  run(/** @type {{ trigger?: string, press?: boolean }} */ { trigger = "the 7:30 AM clock", press = false } = {}) {
    if (this.busy) return this.busy;
    this.busy = (async () => {
      const date = istDate(this.now());
      /** @type {Run} */ const rec = { date, at: new Date(this.now()).toISOString(), trigger, zerodha: this.kiteOn() };
      /** @type {FiguresOut | undefined} */ let figures;
      try {
        figures = await this._figures();
      } catch (err) {
        rec.error = `The figures could not be read: ${msg(err)}`;
        this._keep(rec);
        return rec;
      }
      const desk = this.review.desk;
      try {
        const ask = () => desk.review("home", figures);
        let x;
        if (press) x = await ask();
        else {
          this._paidLeft = true;
          x = await this.ai.guard.run({ morning: true, route: "the 7:30 AM analysis" }, ask);
        }
        rec.review = /** @type {Answer} */ (x).data;
        rec.by = { company: /** @type {Answer} */ (x).company, model: /** @type {Answer} */ (x).model, free: Boolean(/** @type {Answer} */ (x).free) };
      } catch (err) {
        rec.error = msg(err);
      } finally {
        this._paidLeft = false;
      }
      this._keep(rec);
      this.log.log(`[morning-ai] ${date}: ${rec.review ? "done" : "failed"} (${trigger})`);
      return rec;
    })().finally(() => {
      this.busy = null;
    });
    return this.busy;
  }

  _keep(/** @type {Run} */ rec) {
    const fresh = this._doc(); // the owner may have changed the switch meanwhile
    fresh.runs = fresh.runs.filter((/** @type {ReadRun} */ r) => !(r.date === rec.date && r.trigger === rec.trigger && rec.trigger !== "you asked")).concat(rec);
    this._save(fresh);
  }

  view() {
    const runs = this._doc().runs;
    return { last: shown(runs[runs.length - 1]), today: shown(this.today()), running: Boolean(this.busy), settings: this.settings(), at: "7:30 AM", note: "Reads the stored data and the desk's own lists; the lists never depend on it. Not advice, never a promise." };
  }

  /**
   * 8 Dec 2026: the reviews of the briefing, Stocks of the Day and the Ten at 8 AM are made without any page open, once per market
   * phase each, checked every ten minutes from 7:30 AM to 4:30 PM on a trading day. page-review.js starts one only when none is in
   * for the phase and the default model may run on its own; on a paid model that is the owner's "let the AI run on its own" switch.
   */
  round(/** @type {number} */ now = this.now()) {
    if (!this.isTradingDay(istDate(now))) return 0;
    const m = istMin(now);
    if (m < FROM || m > 16 * 60 + 30 || (this._roundAt && now - this._roundAt < 10 * 60000)) return 0;
    this._roundAt = now;
    let n = 0;
    for (const [page, index] of PAGES) {
      Promise.resolve()
        .then(() => this.review.view(page, { index, isOwner: true }))
        .catch(() => {}); // a page with nothing to review yet says so; tried again next round
      n += 1;
    }
    return n;
  }

  async tick() {
    if (this.due()) await this.run();
    this.round();
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((err) => this.log.error(`[morning-ai] ${msg(err)}`));
    }, 60000);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { MorningAI, DOC, FROM, UNTIL, MODES };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./page-review").PageReview>} PageReview */
/** @typedef {import("./types/records").Stored} ReadRun */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ data: { summary: string }, company: string, model: string, free: boolean }} Answer  what the desk's review gives */
/** @typedef {{ docs: FileDocs, review: PageReview, ai: AiService, ten?: (() => ({ picks?: unknown[] } | null)) | null, kiteOn?: () => boolean, isTradingDay?: (d: string) => boolean, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ date: string, at: string, trigger: string, zerodha: boolean, review?: { summary: string }, by?: { company: string, model: string, free: boolean }, error?: string }} Run */
/** @typedef {NonNullable<Awaited<ReturnType<MorningAI["_figures"]>>>} FiguresOut */
