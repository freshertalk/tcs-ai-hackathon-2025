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

const { providerOf, isFree } = require("./providers");
const { AiError } = require("./client");
const { tag } = require("./engine");

const FREE = "nvidia";
const TIMEOUT = 150000;
const str = { type: "string" };
const obj = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const list = (items) => ({ type: "array", items });

const SYSTEM = `You are a careful equity research analyst for one Indian stock (NSE), writing for a private trading desk. You are given the desk's own research dossier for the stock — the live quote, the multi-timeframe verdict and intraday plan, daily indicators, moving averages, supports and resistances, returns against the NIFTY, delivery, futures build-ups, the measured forecasts with their records, the market's tide — the stock's event days (results, weekly or monthly expiry) and the trader's own record on this stock (outcomes and the mistakes that repeat). Use only these figures: never invent prices, levels or numbers, and say when something is missing.
Write plainly:
- "summary": three or four sentences: where the stock stands, what matters most now, and the single most useful thing to watch.
- "stance": one of "bullish", "bearish", "neutral", "avoid", and "conviction" (low, medium, high), from the evidence.
- "levels": the supports and resistances that matter, each with a one-line reason (from the dossier).
- "plan": for the next session: a long idea and a short idea (entry trigger, stop, targets — from the dossier's levels and plan, or "none"), and when to stand aside.
- "events": what the event days mean for a trade in this stock (expiry, results), or "none in view".
- "yourRecord": what the trader's own record on this stock says (the repeating mistakes with their counts) and what to do differently, or "no trades on record".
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

class StockDesk {
  constructor({ ai }) {
    this.ai = ai;
  }

  _has(pid) {
    return Boolean(this.ai && typeof this.ai._key === "function" && providerOf(pid) && this.ai._key(pid));
  }

  /** The companies that can be chosen: NVIDIA's free models first, then every company with a saved key. */
  choices() {
    if (!this.ai || typeof this.ai.modelsFor !== "function") return { ready: false, free: null, companies: [] };
    const companies = [];
    for (const pid of ["nvidia", "anthropic", "openai", "gemini", "deepseek", "moonshot"]) {
      const p = providerOf(pid);
      if (!p || !this._has(pid)) continue;
      companies.push({ id: pid, name: p.name, free: Boolean(isFree(pid)), model: this.ai._modelOf(pid), models: this.ai.modelsFor(pid).map((m) => ({ id: m.id, name: m.name || m.id })) });
    }
    const free = companies.find((c) => c.free) || null;
    return { ready: companies.length > 0, free: free ? { id: free.id, name: free.name, model: free.model } : null, companies, setup: "Add your free NVIDIA key on the AI page (one key from build.nvidia.com): the analysis then runs by itself on NVIDIA's free models. A paid company can be chosen once its key is saved there." };
  }

  async review(figures, { provider = "", model = "" } = {}) {
    const pid = provider || FREE;
    if (!this._has(pid)) throw new AiError(pid === FREE ? this.choices().setup : `${(providerOf(pid) || { name: pid }).name} has no key saved on the AI page.`, "not_configured", 409);
    const models = [];
    if (model && this.ai.validModel(pid, model)) models.push(model);
    else {
      models.push(this.ai._modelOf(pid));
      const back = pid === FREE ? this.ai._settings().aiFreeBackup : null;
      if (back && this.ai.validModel(pid, back)) models.push(back);
    }
    const request = { system: SYSTEM, user: `THE DESK'S RESEARCH ON THIS STOCK (data):\n${JSON.stringify(figures).slice(0, 60000)}`, schema: SCHEMA, maxTokens: 4000, effort: "high" };
    let last = null;
    for (const m of [...new Set(models)]) {
      const client = this.ai.engine.client({ providerId: pid, apiKey: this.ai._key(pid), model: m, timeoutMs: TIMEOUT }, { feature: "stock-research", brains: false });
      try {
        const r = await client.ask(request);
        return { data: r.data, provider: pid, company: providerOf(pid).name, model: r.servedBy || r.model || m, free: Boolean(isFree(pid)) };
      } catch (err) {
        last = err;
        if (err && (err.code === "not_asked" || err.code === "bad_key")) break;
      }
    }
    throw new AiError(`${providerOf(pid).name} could not answer just now${last && last.message ? ` (${String(last.message).slice(0, 160)})` : ""}. The desk's own figures above still stand.`, (last && last.code) || "upstream", (last && last.status) || 502);
  }
}

module.exports = { StockDesk, SYSTEM, SCHEMA };
