"use strict";
// The 7:30 AM analysis (8 Dec 2026, the owner: "based on the data collected from KITE API, if required, run once paid AI in
// morning 7:30 AM IST to do proper AI analysis and display the results. But you can use FREE NVIDIA AI models multiple times").
//
//   WHEN     each NSE trading day from 7:30 AM (if the server was down then, as soon as it is up, until 9:15 AM), once a day,
//            with no page open: it runs on the server's own clock.
//   WHAT     the market briefing's figures (server/home-brief.js: the market's tide, sectors, world cues, the NIFTY 500's
//            breadth, the morning setup, Stocks of the Day's watch list, the news mood, the expiries), the Ten at 8 AM's
//            prepared list, and the owner's own record on those stocks — all from what the server stored from Zerodha and NSE.
//   HOW      1. NVIDIA's free models first (no credit; they may run by themselves).
//            2. ONE paid request, by the owner's instruction: mode "paid" (the default) always makes it; "fallback" only when the
//               free answer failed; "off" never. It runs in the spend guard's "morning" context (ai/spend.js), which allows that
//               one request a day and nothing else.
//   SHOWN    on /vdesk (the 7:30 AM analysis panel), both answers with who wrote them; the owner can run it again by a press.
// The desk's own lists, levels and records never depend on this: the AI only reads them and comments. No order, ever.

const { providerOf, isFree, COMPANY_ORDER } = require("./ai/providers");

const DOC = "ai/morning-ai.json";
const IST = 5.5 * 3600000;
const FROM = 7 * 60 + 30;
const UNTIL = 9 * 60 + 15;
const MODES = ["paid", "fallback", "off"];
const KEEP = 20;
const FREE_PAGES = [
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
    return d && typeof d === "object" ? { mode: MODES.includes(d.mode) ? d.mode : "paid", provider: d.provider || "", runs: Array.isArray(d.runs) ? d.runs : [] } : { mode: "paid", provider: "", runs: [] };
  }

  _save(/** @type {{ mode: string, provider: string, runs: Run[] }} */ d) {
    if (this.docs) this.docs.write(DOC, { ...d, runs: d.runs.slice(-KEEP) });
  }

  settings() {
    const d = this._doc();
    return { mode: d.mode, provider: d.provider, modes: MODES, paidCompanies: this._paidCompanies() };
  }

  /** The owner's choice: "paid" (one paid request each trading morning), "fallback" (only if the free answer failed), "off". */
  setSettings(/** @type {{ mode?: string, provider?: string }} */ { mode, provider } = {}) {
    const d = this._doc();
    if (mode !== undefined) {
      if (!MODES.includes(mode)) throw Object.assign(new Error("Choose paid, fallback or off."), { status: 400, code: "invalid" });
      d.mode = mode;
    }
    if (provider !== undefined) {
      const p = String(provider || "");
      if (p && !this._paidCompanies().some((c) => c.id === p)) throw Object.assign(new Error("That company has no key saved, or it is a free one."), { status: 400, code: "invalid" });
      d.provider = p;
    }
    this._save(d);
    return this.settings();
  }

  _has(/** @type {string} */ pid) {
    try {
      return Boolean(this.ai && typeof this.ai._key === "function" && providerOf(pid) && this.ai._key(pid));
    } catch (_) {
      return false;
    }
  }

  _paidCompanies() {
    return COMPANY_ORDER.filter((pid) => !isFree(pid) && this._has(pid)).map((pid) => ({ id: pid, name: /** @type {Provider} */ (providerOf(pid)).name }));
  }

  /** The paid company to ask: the owner's choice here, else the AI page's company when it is a paid one, else the first with a key. */
  _paidPick(/** @type {DocOut} */ d = this._doc()) {
    const list = this._paidCompanies();
    if (!list.length) return null;
    if (d.provider && list.some((c) => c.id === d.provider)) return d.provider;
    let main = "";
    try {
      main = typeof this.ai._provider === "function" ? this.ai._provider() : "";
    } catch (_) {
      main = "";
    }
    return list.some((c) => c.id === main) ? main : list[0].id;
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
    return !this.today();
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
   * Run the analysis. @param trigger "the 7:30 AM clock" or "you asked"; @param paidNow the owner's press (a click context
   * already allows paid credit) — a press always asks the paid company once when one has a key.
   */
  run(/** @type {{ trigger?: string, press?: boolean }} */ { trigger = "the 7:30 AM clock", press = false } = {}) {
    if (this.busy) return this.busy;
    this.busy = (async () => {
      const d = this._doc();
      const date = istDate(this.now());
      /** @type {Run} */ const rec = { date, at: new Date(this.now()).toISOString(), trigger, zerodha: this.kiteOn(), free: null, paid: null };
      /** @type {FiguresOut | undefined} */ let figures;
      try {
        figures = await this._figures();
      } catch (err) {
        rec.error = `The figures could not be read: ${msg(err)}`;
        this._keep(d, rec);
        return rec;
      }
      const desk = this.review.desk;
      // 1. NVIDIA's free models (no credit)
      try {
        const x = await desk.review("home", figures);
        rec.free = { review: /** @type {Answer} */ (x).data, by: { company: /** @type {Answer} */ (x).company, model: /** @type {Answer} */ (x).model, free: true } };
      } catch (err) {
        rec.free = { error: msg(err) };
      }
      // 2. one paid request: always ("paid"), only when the free answer failed ("fallback"), never ("off"); a press always
      const want = press || d.mode === "paid" || (d.mode === "fallback" && !(rec.free && rec.free.review));
      const pid = want ? this._paidPick(d) : null;
      if (want && !pid) rec.paid = { error: "No paid company has a key saved on the AI page, so only the free analysis ran." };
      if (pid) {
        const ask = () => desk.review("home", figures, { provider: pid });
        try {
          let x;
          if (press) x = await ask();
          else {
            this._paidLeft = true;
            x = await this.ai.guard.run({ morning: true, route: "the 7:30 AM analysis" }, ask);
          }
          rec.paid = { review: /** @type {Answer} */ (x).data, by: { company: /** @type {Answer} */ (x).company, model: /** @type {Answer} */ (x).model, free: false } };
        } catch (err) {
          rec.paid = { error: msg(err), company: /** @type {Provider} */ (providerOf(pid)).name };
        } finally {
          this._paidLeft = false;
        }
      }
      this._keep(d, rec);
      this.log.log(`[morning-ai] ${date}: free ${rec.free && rec.free.review ? "done" : "failed"}${rec.paid ? `, paid ${rec.paid.review ? "done" : "failed"}` : ""} (${trigger})`);
      return rec;
    })().finally(() => {
      this.busy = null;
    });
    return this.busy;
  }

  _keep(/** @type {DocOut} */ d, /** @type {Run} */ rec) {
    const fresh = this._doc(); // the owner may have changed the switch meanwhile
    fresh.runs = fresh.runs.filter((/** @type {ReadRun} */ r) => !(r.date === rec.date && r.trigger === rec.trigger && rec.trigger !== "you asked")).concat(rec);
    this._save({ ...fresh, mode: fresh.mode, provider: fresh.provider || d.provider || "" });
  }

  view() {
    const runs = this._doc().runs;
    const last = runs[runs.length - 1] || null;
    return { last, today: this.today(), running: Boolean(this.busy), settings: this.settings(), at: "7:30 AM", note: "Reads the stored data and the desk's own lists; the lists never depend on it. Not advice, never a promise." };
  }

  /**
   * 8 Dec 2026 ("use FREE NVIDIA AI models multiple times"): the free reviews of the briefing, Stocks of the Day and the Ten at
   * 8 AM are made without any page open — once per market phase each (page-review.js starts one only when none is in for the
   * phase), checked every ten minutes from 7:30 AM to 4:30 PM on a trading day. Free models only: no credit is used here.
   */
  freeRound(/** @type {number} */ now = this.now()) {
    if (!this.isTradingDay(istDate(now))) return 0;
    const m = istMin(now);
    if (m < FROM || m > 16 * 60 + 30 || (this._freeAt && now - this._freeAt < 10 * 60000)) return 0;
    this._freeAt = now;
    let n = 0;
    for (const [page, index] of FREE_PAGES) {
      Promise.resolve()
        .then(() => this.review.view(page, { index }))
        .catch(() => {}); // a page with nothing to review yet says so; tried again next round
      n += 1;
    }
    return n;
  }

  async tick() {
    if (this.due()) await this.run();
    this.freeRound();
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
/** @typedef {NonNullable<ReturnType<typeof providerOf>>} Provider */
/** @typedef {{ data: { summary: string }, company: string, model: string }} Answer  what the desk's review gives */
/** @typedef {{ docs: FileDocs, review: PageReview, ai: AiService, ten?: (() => ({ picks?: unknown[] } | null)) | null, kiteOn?: () => boolean, isTradingDay?: (d: string) => boolean, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ date: string, at: string, trigger: string, zerodha: boolean, free: Free | null, paid: Paid | null, error?: string }} Run */
/** @typedef {{ review?: { summary: string }, by?: { company: string, model: string, free: boolean }, error?: string }} Free */
/** @typedef {{ review?: { summary: string }, by?: { company: string, model: string, free: boolean }, error?: string, company?: string }} Paid */
/** @typedef {NonNullable<ReturnType<MorningAI["_doc"]>>} DocOut */
/** @typedef {NonNullable<Awaited<ReturnType<MorningAI["_figures"]>>>} FiguresOut */
