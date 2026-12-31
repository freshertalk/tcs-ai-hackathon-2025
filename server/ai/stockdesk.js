"use strict";
// The AI analyst of the Research page's one-stock view (28 Nov 2026, the owner: "implement the NVIDIA free AI to do the analysis
// by default automatically and suggest the best; also keep the option to choose paid models").
//
//   FREE FIRST   by default NVIDIA's free hosted models (the chosen one, then the free backup); a free request may run by itself
//                while the AI page's "free models may run on their own" is on (the spend guard decides).
//   PAID ON A PRESS  any company with a saved key, and any of its models, chosen on the page; that request is a press, so the AI
//                credit rule holds: paid credit only when the owner asks.
//   THE DESK'S FIGURES ONLY  it reads the desk's own research dossier for the stock (prices, levels, indicators, forecasts with
//                their records, the stock's events) and the trader's own record on it. No numbers of its own.
//   NOT ADVICE   a reading of the evidence with its risks; no promise of a result.

const { providerOf, isFree, COMPANY_ORDER } = require("./providers");
const { AiError } = require("./client");
const { tag, askInTurn } = require("./engine");
const G = require("./grounded");
const { markOutside } = require("./contract");
const { tell, trackOf } = require("./opinions");
const { onArrival, gone, goneNote } = require("./arrival");

const FREE = "nvidia";
const TIMEOUT = 150000;
const limitOf = (/** @type {Ai} */ ai) => Math.min(TIMEOUT, typeof ai.screenLimitMs === "function" ? ai.screenLimitMs() : TIMEOUT); // someone may be waiting for it on screen
const str = { type: "string" };
const obj = (/** @type {Properties} */ properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const list = (/** @type {ObjPropertiesPrice | ObjOut} */ items) => ({ type: "array", items });

const SYSTEM = `You are a careful equity research analyst for one Indian stock (NSE), writing for a private trading desk. You are given the desk's own research dossier for the stock — the live quote, the multi-timeframe verdict and intraday plan, daily indicators, moving averages, supports and resistances, returns against the NIFTY, delivery, futures build-ups, the measured forecasts with their records, the market's tide — the stock's event days (results, weekly or monthly expiry) and the trader's own record on this stock (outcomes and the mistakes that repeat). Use only these figures: never invent prices, levels or numbers, and say when something is missing.
Write plainly:
- "summary": three or four sentences: where the stock stands, what matters most now, and the single most useful thing to watch.
- "stance": one of "bullish", "bearish", "neutral", "avoid", and "conviction" (low, medium, high), from the evidence.
- "levels": the supports and resistances that matter, each with a one-line reason (from the dossier).
- "plan": for the next session: a long idea and a short idea (entry trigger, stop, targets — from the dossier's levels and plan, or "none"), and when to stand aside.
- "events": what the event days mean for a trade in this stock (expiry, results), or "none in view".
- "yourRecord": what the trader's own record on this stock says (the repeating mistakes with their counts) and what to do differently, or "no trades on record". Speak of the trader's own record here only, in no other field.
- "risks": up to five risks or things that would cancel the idea.
- "checklist": up to five checks before entering.
This is a reading of the evidence, not financial advice and not a promise; never tell the trader they must trade.`;
const SCHEMA = obj({
  summary: str,
  stance: { type: "string", enum: ["bullish", "bearish", "neutral", "avoid"] },
  conviction: { type: "string", enum: ["low", "medium", "high"] },
  levels: list(obj({ kind: { type: "string", enum: ["support", "resistance"] }, price: str, why: str })),
  plan: obj({ long: str, short: str, standAside: str }),
  events: str,
  yourRecord: str,
  risks: list(str),
  checklist: list(str),
});
tag(SYSTEM, "stock-research", "Research · one stock");

const MAX_DATA = 60000;
// what must reach the model when the dossier is too long: the price, the plan and the levels before the background
const ORDER = ["symbol", "asOf", "quote", "session", "daily", "consensus", "forecaster", "events", "yourRecord", "earlyCalls", "evidence", "market", "delivery", "setup", "news", "habits", "world"];

/** What the answer's prices are checked against (30 Dec 2026, server/ai/grounded.js). */
function checkedAgainst(/** @type {Sections} */ sections) {
  /** @type {Partial<NonNullable<typeof sections.quote>>} */ const q = sections.quote || {};
  const last = typeof q.last === "number" ? q.last : null;
  const atrPct = sections.daily && typeof sections.daily.atrPct === "number" ? sections.daily.atrPct : null;
  return G.contextOf(sections, { last, atr: last && atrPct ? (last * atrPct) / 100 : null, circuit: q.upperCircuit && q.lowerCircuit ? { upper: q.upperCircuit, lower: q.lowerCircuit } : null });
}
const planProblems = (/** @type {AskInTurnRData} */ d, /** @type {ContextOfOut} */ ctx) => (d && d.plan && ctx.last ? ["long", "short"].flatMap((side) => G.textPlanProblems(d.plan[side], ctx, { side })) : []);

/** The answer as it may be shown: no plan that failed, no level that was not sent, unknown figures marked. */
function shown(/** @type {AskInTurnRData} */ d, /** @type {ContextOfOut} */ ctx) {
  if (!d || typeof d !== "object") return d;
  const out = { ...d };
  if (d.plan && ctx.last) {
    const bad = ["long", "short"].filter((side) => G.textPlanProblems(d.plan[side], ctx, { side }).length);
    if (bad.length) {
      out.plan = { ...d.plan, ...Object.fromEntries(bad.map((side) => [side, "not shown"])) };
      out.planNote = G.PLAN_NOTE;
    }
  }
  if (Array.isArray(d.levels) && ctx.last) out.levels = d.levels.filter((/** @type {{ kind: string, price: string, why: string }} */ l) => l && G.plainNumbers(l.price).every((/** @type {{ v: number, i: number, end: number }} */ n) => G.wasSent(n.v, ctx)));
  return G.markAll(out, ctx, { skip: ["stance", "conviction", "kind", "price", "planNote"] }).answer;
}

/** A slow answer at the price now: how far it moved, and no plan whose entry is gone (server/ai/arrival.js). */
function arrived(/** @type {MarkAllAnswer} */ d, /** @type {number} */ was, /** @type {null} */ late) {
  if (!late || !d || !d.plan) return d;
  const out = { ...d, moved: late.note };
  for (const side of ["long", "short"]) {
    const p = G.planInText(d.plan[side]);
    const why = gone({ side, entry: p.entry, stop: p.stop }, was, late.last);
    if (why) Object.assign(out, { plan: { ...out.plan, [side]: "not shown" }, planNote: goneNote(why) });
  }
  return out;
}

class StockDesk {
  constructor(/** @type {{ ai: AiService }} */ { ai }) {
    this.ai = ai;
  }

  _has(/** @type {string} */ pid) {
    return Boolean(this.ai && typeof this.ai._key === "function" && providerOf(pid) && this.ai._key(pid));
  }

  /**
   * The companies that can be chosen: NVIDIA's free models first, then every company with a saved key.
   * @returns {ChoicesResult}
   */
  choices() {
    if (!this.ai || typeof this.ai.modelsFor !== "function") return { ready: false, free: null, companies: [] };
    /** @type {Shape[]} */ const companies = [];
    for (const pid of COMPANY_ORDER) {
      const p = providerOf(pid);
      if (!p || !this._has(pid)) continue;
      companies.push({ id: pid, name: p.name, free: Boolean(isFree(pid)), model: this.ai._modelOf(pid), models: this.ai.modelsFor(pid).map((m) => ({ id: m.id, name: m.name || m.id })) });
    }
    const free = companies.find((/** @type {Shape} */ c) => c.free) || null;
    return { ready: companies.length > 0, free: free ? { id: free.id, name: free.name, model: free.model } : null, companies, setup: "Add your free NVIDIA key on the AI page (one key from build.nvidia.com): the analysis then runs by itself on NVIDIA's free models. A paid company can be chosen once its key is saved there." };
  }

  /** Its stance as an opinion on the coming session, followed after costs every evening (server/ai/opinions.js). */
  _tell(/** @type {MarkAllAnswer} */ d, /** @type {Sections} */ sections, /** @type {string} */ by) {
    const side = d && { bullish: "long", bearish: "short", avoid: "avoid" }[d.stance];
    if (!side || !sections.symbol) return;
    const p = side === "avoid" || !d.plan ? { entry: null, stop: null, targets: [] } : G.planInText(d.plan[side]);
    tell(this.ai, { feature: "stock-research", by, symbol: sections.symbol, price: sections.quote && sections.quote.last, side, entry: p.entry, stop: p.stop, target: p.targets[0] });
  }

  /** The record beside a stored answer. */
  track(/** @type {string} */ by) {
    return trackOf(this.ai, "stock-research", by);
  }

  async review(/** @type {FiguresOut} */ figures, /** @type {{ provider?: string, model?: string }} */ { provider = "", model = "" } = {}) {
    const pid = provider || FREE;
    if (!this._has(pid)) throw new AiError(pid === FREE ? this.choices().setup : `${(providerOf(pid) || { name: pid }).name} has no key saved on the AI page.`, "not_configured", 409);
    /** @type {string[]} */ const models = [];
    if (model && this.ai.validModel(pid, model)) models.push(model);
    else {
      models.push(this.ai._modelOf(pid));
      const back = pid === FREE ? this.ai._settings().aiFreeBackup : null;
      if (back && this.ai.validModel(pid, back)) models.push(back);
    }
    // the dossier's own parts, the events and the record side by side, so that what does not fit is left out whole
    /** @type {Partial<NonNullable<typeof figures>>} */ const { dossier, ...rest } = figures || {};
    const sections = { ...(dossier && typeof dossier === "object" ? dossier : {}), ...rest };
    const ctx = checkedAgainst(sections);
    const request = { system: SYSTEM, user: `THE DESK'S RESEARCH ON THIS STOCK (data):\n${G.fitText(markOutside(sections), MAX_DATA, ORDER)}`, schema: SCHEMA, maxTokens: 4000, effort: "high" };
    // the company's models in turn, through the engine's one loop (phase 5)
    let last = null;
    const askedAt = typeof this.ai.now === "function" ? this.ai.now() : 0;
    try {
      let m = "";
      const { answer: r } = await G.askTwice(
        async (more) => {
          const x = await askInTurn(this.ai.engine, { providerId: pid, apiKey: this.ai._key(pid), timeoutMs: limitOf(this.ai) }, models, more ? { ...request, user: request.user + more } : request, { feature: "stock-research", brains: false });
          m = x.model;
          return x.r;
        },
        (x) => planProblems(x.data, ctx)
      );
      const by = r.askedOf || `${pid}|${m}`;
      const late = await onArrival(this.ai, { symbol: sections.symbol, askedAt, last: ctx.last });
      const data = arrived(shown(r.data, ctx), ctx.last, late);
      this._tell(data, sections, by);
      return { data, by, provider: pid, company: providerOf(pid).name, model: r.servedBy || r.model || m, free: Boolean(isFree(pid)) };
    } catch (err) {
      last = err;
    }
    throw new AiError(`${providerOf(pid).name} could not answer just now${last && last.message ? ` (${String(last.message).slice(0, 160)})` : ""}. The desk's own figures above still stand.`, (last && last.code) || "upstream", (last && last.status) || 502);
  }
}

module.exports = { StockDesk, SYSTEM, SCHEMA };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./service").AiService>} AiService */
/** @typedef {import("../stock-research").FiguresOut} FiguresOut */
/** @typedef {import("../stock-research").FiguresYourRecord} FiguresYourRecord */
/** @typedef {import("./engine").AskInTurnRData} AskInTurnRData */
/** @typedef {import("./grounded").ContextOfOut} ContextOfOut */
/** @typedef {import("./grounded").MarkAllAnswer} MarkAllAnswer */
/** @typedef {NonNullable<ReturnType<typeof obj>>} ObjOut */
/** @typedef {{ _key?: (pid: string) => string, _modelOf?: (pid: string) => string, _settings?: () => Record<string, never>, validModel?: (pid: string, id: string) => boolean, modelsFor?: (pid: string) => object[], engine?: { client: (cfg: Cfg) => { ask: Function } }, now?: () => number, docs?: FileDocs }} Ai */
/** @typedef {{ providerId: string, apiKey: string, timeoutMs: number, model: string }} Cfg */
/** @typedef {{ kind?: { type: string, enum: string[] }, price?: { type: string }, why?: { type: string }, long?: ObjPropertiesPrice, short?: ObjPropertiesPrice, standAside?: ObjPropertiesPrice, summary?: ObjPropertiesPrice, stance?: { type: string, enum: string[] }, conviction?: { type: string, enum: string[] }, levels?: ListOut, plan?: ObjOut, events?: ObjPropertiesPrice, yourRecord?: ObjPropertiesPrice, risks?: ListOut, checklist?: ListOut }} Properties */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof obj>>["properties"]>} ObjProperties */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<typeof obj>>["properties"]>["price"]> & { additionalProperties?: boolean, required?: string[], properties?: ObjProperties }} ObjPropertiesPrice */
/** @typedef {NonNullable<ReturnType<typeof list>>} ListOut */
/** @typedef {{ symbol: string, quote: Quote, daily?: { atrPct: number, supports: { price: number }[], resistances: { price: number }[] }, events?: string[], yourRecord?: FiguresYourRecord | null, news?: string[] }} Sections */
/** @typedef {{ last: number, high?: number, low?: number, vwap?: number, upperCircuit?: number, lowerCircuit?: number }} Quote */
/** @typedef {{ id: string, name: string, free: boolean, model: string, models: { id: string, name: string }[] }} Shape */
/** @typedef {{ ready: boolean, free: { id: string, name: string, model: string }, companies: Shape[], setup: string }} ChoicesResult */
