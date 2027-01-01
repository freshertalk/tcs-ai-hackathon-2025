"use strict";
// The AI coach of the Journal's Retrospective (28 Nov 2026).
//
//   THE DEFAULT MODEL  (1 Jan 2027) the model chosen on the AI page answers; its fallbacks only when it fails and that switch is on.
//                Any other company with a saved key can be chosen on the page and is asked alone (ai/lead.js).
//   CREDIT       a review starts by itself only where the credit guard lets the default model run on its own; else on a press.
//   THE FIGURES ONLY  it is given the Retrospective's own figures (worked out by the desk) and nothing else: no trading brains,
//                no market pack. It must not invent or recalculate numbers.
//   NOT ADVICE   it coaches habits from the trader's own record; it never names a stock to buy or sell.

const { tag } = require("./engine");
const { choicesOf, askLead } = require("./lead");
const { fitText } = require("./grounded");
const { unitOf, masked, withRupees, unitNote, PRIVATE_NOTE } = require("./private");

const TIMEOUT = 150000;
const limitOf = (/** @type {AiService} */ ai) => Math.min(TIMEOUT, typeof ai.screenLimitMs === "function" ? ai.screenLimitMs() : TIMEOUT); // someone may be waiting for it on screen
const str = { type: "string" };
const obj = (/** @type {Record<string, object>} */ properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const list = (/** @type {object} */ items) => ({ type: "array", items });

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
  constructor(/** @type {{ ai: AiService | null }} */ { ai }) {
    // may be null: every use first asks _has
    this.ai = /** @type {AiService} */ (ai);
  }

  /** The companies that can be chosen, the default model first. */
  choices() {
    return choicesOf(this.ai);
  }

  /**
   * The review of the figures, by the default model (then its fallbacks), or by the company and model named.
   */
  async review(/** @type {RetroFiguresOut} */ figures, /** @type {{ provider?: string, model?: string }} */ { provider = "", model = "" } = {}) {
    // 30 Dec 2026: amounts go out in R, never in rupees; the page gets the rupees back beside them (private.js)
    const kpis = /** @type {{ avgLoss?: number, avgWin?: number }} */ ((figures.analytics && figures.analytics.kpis) || {});
    const unit = unitOf({ avgLoss: kpis.avgLoss, avgWin: kpis.avgWin });
    const sent = { moneyUnit: unit ? unit.what : "not known", ...masked(figures, { unit }) };
    const request = { system: SYSTEM, user: `THE RETROSPECTIVE'S FIGURES (worked out by the journal):\n${fitText(sent, 60000)}`, schema: SCHEMA, maxTokens: 4500, effort: "high" };
    const x = await askLead(this.ai, { provider, model, timeoutMs: limitOf(this.ai), feature: "retro", tail: "The figures above are the journal's own and still stand." }, request);
    const data = withRupees(x.r.data, unit);
    if (data && typeof data.summary === "string") data.summary = `${data.summary} ${unitNote(unit, data)}`.trim();
    return { data, provider: x.provider, company: x.company, model: x.r.servedBy || x.r.model || x.model, free: x.free };
  }
}

module.exports = { RetroDesk, SYSTEM, SCHEMA };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").AiService>} AiService */
/** @typedef {import("../analysis/service").RetroFiguresOut} RetroFiguresOut */
/** @typedef {NonNullable<Awaited<ReturnType<RetroDesk["review"]>>>} ReviewOut */
