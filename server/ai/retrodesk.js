"use strict";
// The AI coach of the Journal's Retrospective (28 Nov 2026, the owner: "implement the NVIDIA free AI to do the analysis by default
// automatically and suggest the best; also keep the option to choose paid models").
//
//   FREE FIRST   by default the review goes to NVIDIA's free hosted models (the chosen one, then the free backup). A free request
//                may run by itself (the AI page's "free models may run on their own", on by default); the spend guard decides.
//   PAID ON A PRESS  any other company with a saved key and any of its models can be chosen on the page; that request is a press
//                (a POST from the page), so the AI credit rule is kept: paid credit is spent only when the owner asks.
//   THE FIGURES ONLY  it is given the Retrospective's own figures (worked out by the desk) and nothing else: no trading brains,
//                no market pack. It must not invent or recalculate numbers.
//   NOT ADVICE   it coaches habits from the trader's own record; it never names a stock to buy or sell.

const { providerOf, isFree, COMPANY_ORDER } = require("./providers");
const { AiError } = require("./client");
const { tag, askInTurn } = require("./engine");
const { fitText } = require("./grounded");
const { unitOf, masked, withRupees, unitNote, PRIVATE_NOTE } = require("./private");

const FREE = "nvidia";
const TIMEOUT = 150000;
const limitOf = (/** @type {Ai} */ ai) => Math.min(TIMEOUT, typeof ai.screenLimitMs === "function" ? ai.screenLimitMs() : TIMEOUT); // someone may be waiting for it on screen
const str = { type: "string" };
const obj = (/** @type {Properties} */ properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const list = (/** @type {ObjOut | ObjPropertiesWhat} */ items) => ({ type: "array", items });

const SYSTEM = `You are a trading coach doing a retrospective of one intraday trader's OWN record (Indian stock market, NSE), for a private journal. You are given figures the journal has already worked out: day by day, the best moment each trade reached while it was held (its peak profit, or its least loss when it never paid) with the time, against what was booked and when; the event of the day (weekly or monthly expiry, results, the trader's own events); the costly habits found on each trade and how many times each has happened in the whole record (a habit seen before is a REPEAT). Use only these figures: never invent or recalculate numbers, and quote the figures you rely on. ${PRIVATE_NOTE} "moneyUnit" says what the amounts are counted in.
The figures also carry "analytics" (win rate, results by entry time, side, holding time, trades a day and stock): use them.
Write for the trader, plainly and kindly but directly:
- "summary": three or four sentences: how much was on offer against how much was kept, the biggest leak, and the one change worth most.
- "repeating": the habits that keep coming back, the worst first: the habit, how many times (from the figures), what it cost, and why it probably happens.
- "behaviour": three to five sentences on how this trader behaves: when they enter and exit, how long they hold winners against losers, how often they trade, and what happens after a win or a loss, only as far as the figures show.
- "avoid": up to five things to stop doing, each with the figures that show it.
- "keep": what the trader does well and should keep doing, with the evidence.
- "rules": up to six concrete rules for the next sessions that answer the repeats (for example where to move the stop, when to book part, what to do on expiry days), each with the reason from the figures.
- "events": what the event days (expiries, results) show against plain days, if the figures say anything.
- "timing": what the times of the best moments and of the exits show (too early, too late, a time of day that goes wrong).
- "next": a short checklist for tomorrow, at most five items.
Never name a stock to buy or sell and never promise a result: this is a review of habits, not financial advice.`;
const SCHEMA = obj({
  summary: str,
  behaviour: str,
  avoid: list(obj({ what: str, why: str })),
  repeating: list(obj({ habit: str, times: str, cost: str, why: str })),
  keep: list(obj({ title: str, evidence: str })),
  rules: list(obj({ rule: str, why: str })),
  events: str,
  timing: str,
  next: list(str),
});
tag(SYSTEM, "retro", "Journal retrospective");

class RetroDesk {
  constructor(/** @type {{ ai: Ai | null }} */ { ai }) {
    this.ai = ai;
  }

  _has(/** @type {string} */ pid) {
    return Boolean(this.ai && typeof this.ai._key === "function" && providerOf(pid) && this.ai._key(pid));
  }

  /**
   * The models that can be chosen: NVIDIA's free ones first, then every company with a saved key.
   * @returns {ChoicesResult}
   */
  choices() {
    if (!this.ai || typeof this.ai.modelsFor !== "function") return { ready: false, free: null, companies: [] };
    /** @type {Shape[]} */ const companies = [];
    const ids = COMPANY_ORDER;
    for (const pid of ids) {
      const p = providerOf(pid);
      if (!p || !this._has(pid)) continue;
      companies.push({ id: pid, name: p.name, free: Boolean(isFree(pid)), model: this.ai._modelOf(pid), models: this.ai.modelsFor(pid).map((m) => ({ id: m.id, name: m.name || m.id })) });
    }
    const free = companies.find((/** @type {Shape} */ c) => c.free) || null;
    return {
      ready: companies.length > 0,
      free: free ? { id: free.id, name: free.name, model: free.model } : null,
      companies,
      setup: "Add your free NVIDIA key on the AI page (one key from build.nvidia.com): the review then runs by itself on NVIDIA's free models. A paid company can be chosen once its key is saved there.",
    };
  }

  /**
   * The review of the figures. With no provider: NVIDIA's free models (the chosen one, then the free backup), never a paid one.
   * With a provider and model: that one only.
   */
  async review(/** @type {RetroFiguresOut} */ figures, /** @type {{ provider?: string, model?: string }} */ { provider = "", model = "" } = {}) {
    const pid = provider || FREE;
    if (!this._has(pid)) throw new AiError(pid === FREE ? this.choices().setup : `${(providerOf(pid) || { name: pid }).name} has no key saved on the AI page.`, "not_configured", 409);
    /** @type {string[]} */ const models = [];
    if (model && this.ai.validModel(pid, model)) models.push(model);
    else {
      models.push(this.ai._modelOf(pid));
      const back = pid === FREE ? this.ai._settings().aiFreeBackup : null;
      if (back && this.ai.validModel(pid, back)) models.push(back);
    }
    // 30 Dec 2026: amounts go out in R, never in rupees; the page gets the rupees back beside them (private.js)
    const kpis = (figures.analytics && figures.analytics.kpis) || {};
    const unit = unitOf({ avgLoss: kpis.avgLoss, avgWin: kpis.avgWin });
    const sent = { moneyUnit: unit ? unit.what : "not known", ...masked(figures, { unit }) };
    const request = { system: SYSTEM, user: `THE RETROSPECTIVE'S FIGURES (worked out by the journal):\n${fitText(sent, 60000)}`, schema: SCHEMA, maxTokens: 4500, effort: "high" };
    // the company's models in turn, through the engine's one loop (phase 5)
    let last = null;
    try {
      const { r, model: m } = await askInTurn(this.ai.engine, { providerId: pid, apiKey: this.ai._key(pid), timeoutMs: limitOf(this.ai) }, models, request, { feature: "retro", brains: false });
      const data = withRupees(r.data, unit);
      if (data && typeof data.summary === "string") data.summary = `${data.summary} ${unitNote(unit, data)}`.trim();
      return { data, provider: pid, company: providerOf(pid).name, model: r.servedBy || r.model || m, free: Boolean(isFree(pid)) };
    } catch (err) {
      last = err;
    }
    throw new AiError(`${providerOf(pid).name} could not answer just now${last && last.message ? ` (${String(last.message).slice(0, 160)})` : ""}. The figures above are the journal's own and still stand.`, (last && last.code) || "upstream", (last && last.status) || 502);
  }
}

module.exports = { RetroDesk, SYSTEM, SCHEMA };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../analysis/service").RetroFiguresOut} RetroFiguresOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof obj>>["properties"]>} ObjProperties */
/** @typedef {{ _key: (pid: string) => string, modelsFor: (pid: string) => object[], _modelOf: (pid: string) => string, validModel: (pid: string, id: string) => boolean, _settings: () => { aiFreeBackup: string }, engine: { client: (cfg: Cfg) => { ask: Function } } }} Ai */
/** @typedef {{ providerId: string, apiKey: string, timeoutMs: number, model: string }} Cfg */
/** @typedef {{ what?: { type: string }, why?: { type: string }, habit?: ObjPropertiesWhat, times?: ObjPropertiesWhat, cost?: ObjPropertiesWhat, title?: ObjPropertiesWhat, evidence?: ObjPropertiesWhat, rule?: ObjPropertiesWhat, summary?: ObjPropertiesWhat, behaviour?: ObjPropertiesWhat, avoid?: ListOut, repeating?: ListOut, keep?: ListOut, rules?: ListOut, events?: ObjPropertiesWhat, timing?: ObjPropertiesWhat, next?: ListOut }} Properties */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<typeof obj>>["properties"]>["what"]>} ObjPropertiesWhat */
/** @typedef {NonNullable<ReturnType<typeof list>>} ListOut */
/** @typedef {NonNullable<ReturnType<typeof obj>>} ObjOut */
/** @typedef {{ id: string, name: string, free: boolean, model: string, models: { id: string, name: string }[] }} Shape */
/** @typedef {NonNullable<Awaited<ReturnType<RetroDesk["review"]>>>} ReviewOut */
/** @typedef {{ ready: boolean, free: { id: string, name: string, model: string } | null, companies: Shape[], setup?: string }} ChoicesResult */
