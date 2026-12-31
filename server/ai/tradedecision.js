"use strict";
// The trade decision (27 Dec 2026): when the need test says a second opinion is worth it (ai/need.js), a model is shown the
// trading core's plan for one stock and answers TAKE, WAIT or AVOID, with its reason. That is all it can do:
//
//   · it never places, changes or cancels an order, and cannot change the plan's prices or its size
//   · its answer can only LOWER the grade (avoid → C at most, wait → B at most); a "take" lifts nothing (market/tradecore.js)
//   · the engines' card is shown at once; the answer arrives after and the card is drawn again
//   · free models first: a free hosted model answers when one is set up, and passes the question on to the paid model only
//     when it judges the call finely balanced. With no free model, the owner's own paid model is asked
//   · the instructions are cached, the answer must fit a schema, no model is named in this file
//   · nothing of the account is sent: no funds, no positions, no quantity
//   · every answer is kept on the call it was about, so the review can say whether the AI helped (need.js aiVerdict)
//
// No timers. Automatic requests run inside the spend guard's "need" context and on the gate's terms; a press is a press.

const { askOne } = require("./mixture");
const { markOutside, OUTSIDE_RULE } = require("./contract");
const { tradeNeed, factsKey } = require("./need");
const { tag } = require("./engine");

const SYSTEM = `You are the second pair of eyes on an intraday trading desk for NSE (India) cash equities. The desk's own rule-based engines have already produced a trade plan for one stock: a side (long means buy first, short means sell first), a limit entry, a stop, a target, a grade (A, B or C) and the checks behind that grade. You are asked only when those checks disagree with each other, when an event raises the risk, or when the stock is moving unusually.

Your one job: say whether a careful, risk-first intraday trader should TAKE this plan as it stands, WAIT, or AVOID it.

What each answer means:
- take: the evidence in the brief, taken together, supports the plan as it stands and nothing in it argues for standing aside.
- wait: the plan may become good, but one named, observable condition is missing now (for example: the market turning with the trade, volume arriving, a level holding on a retest).
- avoid: the risk is not worth it today (for example: an announcement can move the stock by more than the stop; the trade fights both the market and the daily trend; the move is nearly spent).

Rules you must follow:
1. Use only what is in the brief. Never invent a price, a level, a news item, a date or a statistic. If the brief does not contain something, you do not know it.
2. You cannot change the plan. Do not suggest other prices, other stops, other targets or a size. You cannot place, change or cancel an order, and nothing you say is sent to a broker.
3. When the brief does not settle the question, answer wait. Prefer avoid when an event (results, a regulatory ban, fresh company news) could move the stock further than the distance to the stop.
4. A set-up marked "not proven" has no measured record on this desk. Do not treat its name as evidence; weigh the readings.
5. The trade is intraday: it is closed by the broker's automatic square-off whatever happens. Time left matters; a plan with little time left needs a nearer target to be worth taking.
6. Costs matter: "reward after charges" already includes brokerage and taxes. Below about 1.2 times the risk a plan seldom pays for its losers.
7. ${OUTSIDE_RULE}
8. Never promise or imply a profit. You are giving a reading of evidence, not advice.

How to write the answer:
- "why": at most two short plain-English sentences. The single most important reason first. No jargon the brief did not use.
- "risks": up to three short phrases, each one thing that could go wrong with this plan today.
- "unless": one observable thing that would change your answer (for a take: what would make you stand aside; for a wait or avoid: what would make the plan worth taking).
- "confidence": low, medium or high. Use high only when several independent readings in the brief agree.
- "escalate": true only when the evidence is so finely balanced, or an event so hard to weigh, that a stronger model's judgement is worth paying for. Otherwise false.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["action", "confidence", "why", "risks", "unless", "escalate"],
  properties: {
    action: { type: "string", enum: ["take", "wait", "avoid"] },
    confidence: { type: "string", enum: ["low", "medium", "high"] },
    why: { type: "string" },
    risks: { type: "array", items: { type: "string" } },
    unless: { type: "string" },
    escalate: { type: "boolean" },
  },
};
tag(SYSTEM, "tradedecision", "Trade decision (need basis)");
const KEEP = 80;
const str = (/** @type {string} */ x, /** @type {number} */ n) => String(x == null ? "" : x).replace(/\s+/g, " ").trim().slice(0, n);

/** The brief a model is shown: the plan and the readings, and nothing of the account. */
function briefOf(/** @type {Card} */ card, /** @type {{ name?: string, news?: string | null, why?: string[] }} */ { name = "", news = null, why = [] } = {}) {
  const p = card.plan;
  return {
    stock: card.symbol,
    company: name || undefined,
    exchange: "NSE",
    askedBecause: why,
    plan: { side: p.side, entry: p.entry, entryNote: p.entryNote || undefined, stop: p.stop, target: p.target, riskPerSharePct: p.riskPct, rewardToRisk: p.rr, rewardAfterCharges: card.size ? card.size.rrAfterCosts : card.facts ? card.facts.rr : undefined, from: p.source },
    grade: card.grade,
    score: card.score,
    setup: card.setup ? { name: card.setup.name, what: card.setup.what, proof: card.setup.proof, record: card.record && card.record.setup ? card.record.setup : "no settled calls yet" } : "none: a level break alone",
    checks: (card.checks || []).map((c) => ({ reading: c.text, verdict: c.ok === true ? "for" : c.ok === false ? "against" : "partly" })),
    caps: card.caps || [],
    priceNow: card.last,
    readings: card.facts || {},
    clock: card.clock ? { minutesToSquareOff: card.clock.minsToSquareOff, minutesToLastEntry: card.clock.minsToCutoff, partOfDay: card.clock.bucket } : undefined,
    event: card.event ? card.event.text : "none known",
    news: news || "not read",
  };
}

/** Keep only what the schema allows, trimmed. @returns null when the answer is not usable */
function clean(/** @type {Shape} */ d) {
  if (!d || !["take", "wait", "avoid"].includes(d.action)) return null;
  const why = str(d.why, 320);
  if (!why) return null;
  return {
    action: d.action,
    confidence: ["low", "medium", "high"].includes(d.confidence) ? d.confidence : "low",
    why,
    risks: (Array.isArray(d.risks) ? d.risks : []).map((/** @type {string} */ x) => str(x, 140)).filter(Boolean).slice(0, 3),
    unless: str(d.unless, 200),
    escalate: Boolean(d.escalate),
  };
}

class TradeDecider {
  /**
   * @param ai      the AiService (modelChain, guard)
   * @param gate    the NeedGate (ai/need.js)
   * @param attach  (callId, decision) => void — keep the answer on the call it was about (tradecore.js)
   * @param news    (symbol) => a short news summary for the brief, or null
   * @param nameOf  async (symbol) => the company's name
   */
  constructor(/** @type {ConstructorArgs} */ { ai, gate, attach = null, news = null, nameOf = null, now = () => Date.now(), log = console }) {
    this.ai = ai;
    this.gate = gate;
    this.attach = attach;
    this.news = news;
    this.nameOf = nameOf;
    this.now = now;
    this.log = log;
    /** @type {Map<string, RunOut>} */ this._latest = new Map(); // symbol -> decision
    /** @type {Set<string>} */ this._busy = new Set();
    this._rev = 0;
  }
  fingerprint() {
    return String(this._rev);
  }

  /** The newest answer for a stock (the trading core reads it into the grade for 15 minutes). */
  latest(/** @type {string} */ symbol) {
    return this._latest.get(symbol) || null;
  }
  busy(/** @type {string} */ symbol) {
    return this._busy.has(symbol);
  }

  _chain() {
    const chain = this.ai && typeof this.ai.modelChain === "function" ? this.ai.modelChain() : [];
    return { free: chain.filter((m) => m.free), paid: chain.filter((m) => !m.free) };
  }
  ready() {
    const c = this._chain();
    return c.free.length + c.paid.length > 0;
  }

  /**
   * The automatic path: the trading core calls this with every graded card of a stock a person has open (or holds).
   * It returns at once; when the need test and the gate both say yes, the answer arrives later.
   * Returns { asked, why }
   */
  consider(/** @type {string} */ symbol, /** @type {Card} */ card, /** @type {{ holds?: null, source?: string }} */ { holds = null, source = "desk" } = {}) {
    if (source !== "desk" && !holds) return { asked: false, why: "Nobody has this stock open." };
    if (this._busy.has(symbol)) return { asked: false, why: "The AI is already reading this stock." };
    const need = tradeNeed(card, { holds });
    if (!need.need) return { asked: false, why: need.skip };
    const key = factsKey(card);
    const may = this.gate.may("decision", symbol, key);
    if (!may.ok) return { asked: false, why: may.why };
    if (!this.gate.begin("decision", symbol, key)) return { asked: false, why: "Stopped by the breaker." };
    this._busy.add(symbol);
    this._rev += 1;
    this._run(symbol, card, need.why, true)
      .catch((err) => this.log.error(`[ai] trade decision for ${symbol}: ${err && err.message ? err.message : err}`))
      .finally(() => {
        this.gate.end();
        this._busy.delete(symbol);
        this._rev += 1;
      });
    return { asked: true, why: need.why.join(" ") };
  }

  /** A press: the person asked for the AI's decision on this card. Needs a graded plan; the cool-down does not apply. */
  async ask(/** @type {string} */ symbol, /** @type {Card} */ card) {
    if (!card || !card.available || !card.plan || card.grade === "none") {
      const e = new Error("There is no graded trade plan for this stock now.");
      e.status = 409;
      e.code = "no_plan";
      throw e;
    }
    if (this._busy.has(symbol)) {
      const e = new Error("The AI is already reading this stock.");
      e.status = 409;
      e.code = "busy";
      throw e;
    }
    this._busy.add(symbol);
    this._rev += 1;
    try {
      const need = tradeNeed(card);
      return await this._run(symbol, card, need.why.length ? need.why : ["You asked."], false);
    } finally {
      this._busy.delete(symbol);
      this._rev += 1;
    }
  }

  async _run(/** @type {string} */ symbol, /** @type {Card} */ card, /** @type {string[]} */ why, /** @type {boolean} */ auto) {
    const { free, paid } = this._chain();
    let name = "";
    try {
      name = typeof this.nameOf === "function" ? await this.nameOf(symbol) : "";
    } catch (_) {
      name = "";
    }
    let news = null;
    try {
      news = typeof this.news === "function" ? this.news(symbol) : null;
    } catch (_) {
      news = null;
    }
    const brief = briefOf(card, { name, news, why });
    const user = `The trade plan and its readings, as JSON:\n${JSON.stringify(markOutside(brief))}\n\nTake, wait or avoid?`;
    const request = { system: SYSTEM, user, schema: SCHEMA, maxTokens: 900, effort: "low", timeoutSec: 30, fresh: true, cache: true, subject: { symbol, last: card.last } };
    const noteOf = (/** @type {string} */ kind, /** @type {Shape2} */ r, /** @type {number} */ t0, /** @type {string} */ error = "") => {
      const spec = r && r.spec ? r.spec : null;
      this.gate.note({ kind, symbol, why: why[0] || "", auto, provider: spec ? spec.provider : "", model: spec ? spec.model : "", name: spec ? spec.name : "", usage: (r && r.usage) || {}, ms: this.now() - t0, ok: Boolean(r && r.data), error });
    };
    let d = null;
    let by = null;
    // 1. a free model, when one is set up and may run on its own (or on a press)
    const freeOk = free.length && (!auto || (this.ai.guard && typeof this.ai.guard.freeOk === "function" && this.ai.guard.freeOk()));
    if (freeOk) {
      const t0 = this.now();
      const r = await askOne(this.ai, free.slice(0, 2), request).catch(() => null);
      const c = r && r.data ? clean(r.data) : null;
      noteOf("triage", r, t0, c ? "" : "no usable answer");
      if (c && (!c.escalate || !paid.length)) {
        d = c;
        by = r.spec;
      }
    }
    // 2. the owner's paid model: when there is no free model, it failed, or it passed the question on
    if (!d && paid.length) {
      const t0 = this.now();
      const run = () => askOne(this.ai, paid.slice(0, 2), request);
      const r = await (auto && this.ai.guard ? this.ai.guard.run({ need: true, route: "the trade decision" }, run) : run()).catch(() => null);
      const c = r && r.data ? clean(r.data) : null;
      noteOf("decision", r, t0, c ? "" : (r && r.tried && r.tried.length && r.tried[r.tried.length - 1].error) || "no usable answer");
      if (c) {
        d = c;
        by = r.spec;
      }
    }
    if (!d) {
      const e = new Error("No AI model answered.");
      e.status = 502;
      e.code = "no_answer";
      throw e;
    }
    const decision = { symbol, side: card.plan.side, grade: card.grade, action: d.action, confidence: d.confidence, why: d.why, risks: d.risks, unless: d.unless, model: by ? by.name : "AI", free: Boolean(by && by.free), auto, askedBecause: why, at: new Date(this.now()).toISOString() };
    this._latest.set(symbol, decision);
    if (this._latest.size > KEEP) this._latest.delete(this._latest.keys().next().value);
    if (typeof this.attach === "function" && card.callId) {
      try {
        this.attach(card.callId, decision);
      } catch (_) {
        /* the answer still stands on the card */
      }
    }
    this.log.log(`[ai] trade decision for ${symbol} (${card.plan.side}, grade ${card.grade}): ${decision.action}, by ${decision.model}${auto ? ", by itself" : ", on a press"}`);
    return decision;
  }
}

module.exports = { TradeDecider, SYSTEM, SCHEMA, briefOf, clean };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./need").NeedGate>} NeedGate */
/** @typedef {InstanceType<typeof import("./service").AiService>} AiService */
/** @typedef {import("../market/standing").StandingOut} StandingOut */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {{ symbol: string, available: boolean, grade: string, score: number, last: number, checks: ({ id: string, ok: boolean | null, text: string })[], caps: string[], setup: Setup | null, plan: Plan, size: Size, facts: Facts, clock: Clock, event: string | null, callId: string, at?: string, reason?: string, core?: Setup[], rule?: string, action?: string, max?: number, headline?: string, state?: string, stand?: StandingOut, side?: string, losing?: null, alone?: boolean, setupsNote?: string, odds?: Odds, gate?: { allowed: boolean, reasons: { level: string, text: string }[] }, ai?: null, record?: RecordT, management?: { tradingOn: boolean, guardian: string, exitGuard: boolean }, ticket?: Ticket, margin?: null }} Card */
/** @typedef {{ id: string, name: string, what: string, proof: string, why?: string }} Setup */
/** @typedef {{ side: string, entry: number, stop: number, target: number, riskPct: number, rr: number, source: string }} Plan */
/** @typedef {{ qty: number, value: number, riskRs: number, capital: number, rrAfterCosts: number, charges?: number, atTarget?: number, atStop?: number, capitalFrom?: string, riskPct?: number }} Size */
/** @typedef {{ volumePace: number, rangeUsedPct: number, vsVwapPct: number, changePct: number, gapPct: number, usualPct: number, rsi5: number | null, marketLean: number, dailyTrend: string, rr: number, spreadR: number | null, chaseR: number }} Facts */
/** @typedef {{ minsToSquareOff: number, squareOffClock: string, minsToCutoff: number, bucket: string }} Clock */
/** @typedef {{ target: number, stop: number, neither: number, need: number, costRs: number, setup: string | null }} Odds */
/** @typedef {{ setup: string | null, grade: string | null, gradesNote: string, settled: number, own: string }} RecordT */
/** @typedef {{ symbol: string, exchange: string, side: string, product: string, type: string, quantity: number, price: number, tick: number, plan: Plan2, proven: boolean, note: string }} Ticket */
/** @typedef {{ stop: number, target: number, risk: number, source: string }} Plan2 */
/** @typedef {{ action: string, confidence: string, why: string, risks: string[], unless: string, escalate: boolean }} Shape */
/** @typedef {{ ai: AiService, gate: NeedGate, attach?: ((id: string, d: string) => unknown) | null, news?: ((symbol: string) => unknown) | null, nameOf?: ((symbol: string) => unknown) | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ data: Shape | null, by: string[], spec?: ChainPaidRow | ChainFreeRow, note?: string, mergedBy: string | null, answers: Answer[], tried: Answer[], fallback: boolean, usage: { input: number, output: number, cacheRead: number } }} Shape2 */
/** @typedef {NonNullable<NonNullable<ReturnType<TradeDecider["_chain"]>>["paid"]>[number]} ChainPaidRow */
/** @typedef {NonNullable<NonNullable<ReturnType<TradeDecider["_chain"]>>["free"]>[number]} ChainFreeRow */
/** @typedef {{ id: string, name: string, ok: boolean, ms: number, error?: string }} Answer */
/** @typedef {NonNullable<Awaited<ReturnType<TradeDecider["_run"]>>>} RunOut */
