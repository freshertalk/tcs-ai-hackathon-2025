"use strict";
// Asking the default model, with fallback — so an answer always comes back.
//
//   1. The default model answers (Claude Sonnet 5.5 unless the owner picked another on the AI page).
//   2. Fallback, one by one: if it fails and the AI page's fallback switch is on, each other company
//      whose key is saved is tried in turn, on its own chosen model.
//   3. If every model fails, the caller gets { data: null } and shows the desk's own arithmetic.
//
// Used by TradeAI, the social digest and the WhatsApp updates. Every client comes from the AI Engine
// (engine.js), so it carries the owner's AI brains for its feature and shares its company's lane with
// every other feature. No timers, no broker.

const { makeClient, canSee } = require("./providers");

/** The models to ask, in order: the default model first, then the fallbacks (ai.modelChain()). */
function team(/** @type {AiService} */ ai) {
  const models = typeof ai.modelChain === "function" ? ai.modelChain() : [];
  const settings = ai.ensemble && typeof ai.ensemble.settings === "function" ? ai.ensemble.settings() : {};
  return { models, lead: models[0] || null, settings };
}

function clientFor(/** @type {AiService} */ ai, /** @type {Shape} */ a, /** @type {number} */ timeoutMs) {
  const spec = { providerId: a.provider, apiKey: ai._key(a.provider), model: a.model, timeoutMs, repair: false };
  if (ai.engine) return ai.engine.client(spec); // the AI Engine: brains, the shared lane, the live board
  const raw = makeClient({ ...spec, fetchImpl: ai.fetch });
  return ai.brains ? ai.brains.wrap(raw) : raw;
}

/**
 * ONE model at a time: the candidates are asked in order and the first answer is used; the next is
 * asked only when one fails.
 * @param candidates - [{ id, name, provider, model }] in the order to try
 * @param opts - { system, user, schema, maxTokens, effort = "low", timeoutSec = 60, onStep(label),
 *               read(data) — the answer put in shape, or an error when it is none,
 *               subject: { symbol, last } — what the request is about, for the shared research }
 * Returns { data, by, mergedBy: null, answers, tried, fallback, usage }
 * @returns {Promise<AskOneResult>}
 */
async function askOne(/** @type {AiService} */ ai, /** @type {Shape[]} */ candidates, /** @type {Opts} */ opts) {
  const { system, user, schema, maxTokens = 2500, effort = "low", onStep = () => {}, images = null } = opts;
  const sec = opts.timeoutSec || 60;
  /** @type {TriedRow[]} */ const tried = [];
  const usage = { input: 0, output: 0, cacheRead: 0 };
  for (let i = 0; i < candidates.length; i += 1) {
    const a = candidates[i];
    onStep(i === 0 ? `${a.name} is answering` : `Falling back to ${a.name}…`);
    const t0 = Date.now();
    try {
      const r = await clientFor(ai, a, sec * 1000).ask({ system, user, schema, maxTokens, effort, fresh: Boolean(opts.fresh), ...(opts.cache ? { cache: true } : {}), ...(images && images.length && canSee(a.provider, a.model) ? { images } : {}), ...(opts.subject ? { subject: { ...opts.subject, by: a.name } } : {}) });
      /** @type {Partial<NonNullable<typeof r.usage>>} */ const u = r.usage || {};
      usage.input += u.input_tokens || u.inputTokens || u.prompt_tokens || 0;
      usage.output += u.output_tokens || u.outputTokens || u.completion_tokens || 0;
      usage.cacheRead += u.cacheReadTokens || u.cache_read_input_tokens || 0;
      // 1 Jan 2027: an answer of the wrong shape (no text, a list that is a sentence) counts as no answer, and the next model is asked
      const data = opts.read ? opts.read(r.data) : r.data;
      if (typeof ai.noteOk === "function") ai.noteOk(a);
      tried.push({ id: a.id, name: a.name, ok: true, ms: Date.now() - t0, ...(r.cached ? { cached: true } : {}) });
      return { data, by: [a.name], spec: a, note: typeof ai.whoAnswered === "function" ? ai.whoAnswered(a.provider) : "", mergedBy: null, answers: tried, tried, fallback: i > 0, usage };
    } catch (err) {
      if (typeof ai.noteFailure === "function") ai.noteFailure(a, err);
      tried.push({ id: a.id, name: a.name, ok: false, ms: Date.now() - t0, error: err && err.message ? err.message.slice(0, 160) : "failed" });
    }
  }
  return { data: null, by: [], mergedBy: null, answers: tried, tried, fallback: candidates.length > 1, usage };
}

/**
 * The default model, then the fallbacks: the one way every AI feature without its own client asks.
 * @param opts - { system, user, schema, maxTokens = 3000, effort, timeoutSec, onStep }
 * @returns as askOne, plus `all: [{ name, data }]` (the one answer, when there is one)
 */
async function askDefault(/** @type {Ai} */ ai, /** @type {Opts} */ opts) {
  const t = team(ai);
  const sec = opts.timeoutSec || t.settings.deadlineSec || 60;
  const r = await askOne(ai, t.models, { maxTokens: 3000, ...opts, timeoutSec: sec });
  return { ...r, all: r.data ? [{ name: r.by[0], data: r.data }] : [] };
}

module.exports = { askDefault, askOne, team, clientFor };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").AiService>} AiService */
/** @typedef {{ modelChain: () => object[], _key: () => string, engine: { client: () => { ask: Function } } }} Ai */
/** @typedef {{ id: string, provider: string, model: string, name: string, company?: string, lead?: boolean, search?: boolean, free?: boolean }} Shape */
/** @typedef {{ maxTokens: number, system: string, user: string, schema: Schema, timeoutSec: number, images?: { mediaType: string, data: string }[], fresh?: boolean, effort?: string, cache?: boolean, subject?: { symbol: string, last: number } }} Opts */
/** @typedef {{ type: string, additionalProperties: boolean, required: string[], properties: Properties }} Schema */
/** @typedef {{ mood?: string | { type: string }, summary?: string | { type: string }, nothing_found?: boolean | { type: string }, event_risk?: string | { type: string, enum: string[] }, event_risk_why?: string | { type: string }, items?: Properties2[] | { type: string, items: Schema }, upcoming?: string[] | { type: string, items: { type: string }, description: string }, caveats?: string[] | { type: string, items: { type: string }, description: string }, action?: string | { type: string, enum: string[] }, exit_price?: number | { type: string }, stop?: number | { type: string }, confidence?: string | { type: string, enum: string[] }, reason?: string | { type: string }, watch?: string | { type: string }, why?: string | { type: string }, risks?: string[] | { type: string, items: { type: string } }, unless?: string | { type: string }, escalate?: boolean | { type: string } }} Properties */
/** @typedef {{ headline: string | object, source: number | object, when: string | object, why: string | object, direction: string | object, strength: string | object, novelty: string | object, confidence: string | object }} Properties2 */
/** @typedef {{ id: string, name: string, ok: boolean, ms: number, error?: string }} TriedRow */
/** @typedef {{ data: Properties | null, by: string[], spec?: Shape, note?: string, mergedBy: string | null, answers: TriedRow[], tried: TriedRow[], fallback: boolean, usage: { input: number, output: number, cacheRead: number } }} AskOneResult */
