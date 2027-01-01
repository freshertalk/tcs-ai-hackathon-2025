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
  /** @type {{ deadlineSec?: number } & Record<string, any>} */
  const settings = ai.ensemble && typeof ai.ensemble.settings === "function" ? ai.ensemble.settings() : {};
  return { models, lead: models[0] || null, settings };
}

function clientFor(/** @type {AiService} */ ai, /** @type {Shape} */ a, /** @type {number} */ timeoutMs) {
  const spec = { providerId: a.provider, apiKey: ai._key(a.provider), model: a.model, timeoutMs, repair: false };
  if (ai.engine) return ai.engine.client(spec); // the AI Engine: brains, the shared lane, the live board
  const raw = makeClient({ ...spec, fetchImpl: ai.fetch });
  return ai.brains ? ai.brains.wrap(raw) : raw;
}

const SAME = new Set(["truncated", "bad_request", "bad_output"]);
const PAUSE_MS = { upstream: 1500, unreachable: 1500, rate_limited: 5000 };
/**
 * The same model again after a failure, or null when asking again cannot help (a limit, a key, no credit).
 * @param code the error's code   @param n  how many times it has been asked   @param how the last request's { maxTokens, effort, loose }
 */
function again(/** @type {string} */ code, /** @type {number} */ n, /** @type {How} */ how) {
  if (n >= 3) return null;
  if (code === "truncated") return { ...how, maxTokens: how.maxTokens * 2, pauseMs: 0 };
  if (code === "timeout") return { ...how, effort: "low", pauseMs: 0 };
  if (code === "bad_request" || code === "bad_output") return how.loose ? null : { ...how, loose: true, pauseMs: 0 };
  const pauseMs = /** @type {Record<string, number>} */ (PAUSE_MS)[code];
  return pauseMs ? { ...how, pauseMs } : null;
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
    /** @type {How} */ let how = { maxTokens, effort, loose: false };
    onStep(i === 0 ? `${a.name} is answering` : `Falling back to ${a.name}…`);
    const t0 = Date.now();
    // 1 Jan 2027: the chosen model itself is asked once more before another company is, when its answer was cut off or not in the
    // format, and there is time left for it. What the first try cost is counted by the engine as it happens.
    const asked = async (/** @type {(ms: number) => Promise<any>} */ go) => {
      try {
        return await go(sec * 1000);
      } catch (e) {
        const err = /** @type {{ code?: string }} */ (e);
        const left = sec * 1000 - (Date.now() - t0);
        const next = i === 0 && a.provider === "anthropic" && SAME.has(String(err.code)) && left > 10000 ? again(String(err.code), 1, how) : null;
        if (!next) throw e;
        const { pauseMs: _, ...rest } = next;
        how = rest;
        return go(left);
      }
    };
    try {
      const r = await asked((/** @type {number} */ ms) => clientFor(ai, a, ms).ask({ system, user, schema, ...how, fresh: Boolean(opts.fresh), ...(opts.cache ? { cache: true } : {}), ...(images && images.length && canSee(a.provider, a.model) ? { images } : {}), ...(opts.subject ? { subject: { ...opts.subject, by: a.name } } : {}) }));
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
      // hasty: the limit was short on purpose, so running into it says nothing about the model (it would be put behind the others)
      if (typeof ai.noteFailure === "function" && !(opts.hasty && err && err.code === "timeout")) ai.noteFailure(a, err);
      tried.push({ id: a.id, name: a.name, ok: false, ms: Date.now() - t0, error: err && err.message ? err.message.slice(0, 160) : "failed" });
      if (err && (err.code === "not_asked" || err.code === "ai_off")) break; // the credit guard (1 Jan 2027): a question the default model may not be asked goes to no other model either
    }
  }
  return { data: null, by: [], mergedBy: null, answers: tried, tried, fallback: candidates.length > 1, usage };
}

/**
 * The default model, then the fallbacks: the one way every AI feature without its own client asks.
 * @param opts - { system, user, schema, maxTokens = 3000, effort, timeoutSec, onStep }
 * @returns as askOne, plus `all: [{ name, data }]` (the one answer, when there is one)
 */
async function askDefault(/** @type {AiService} */ ai, /** @type {Opts} */ opts) {
  const t = team(ai);
  const sec = opts.timeoutSec || t.settings.deadlineSec || 60;
  const r = await askOne(ai, t.models, { maxTokens: 3000, ...opts, timeoutSec: sec });
  return { ...r, all: r.data ? [{ name: r.by[0], data: r.data }] : [] };
}

module.exports = { again, askDefault, askOne, team, clientFor };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").AiService>} AiService */
/** @typedef {{ maxTokens: number, effort: string, loose: boolean }} How */
/** One model to ask. @typedef {{ id: string, provider: string, model: string, name: string, company?: string, lead?: boolean, search?: boolean, free?: boolean }} Shape */
/** The request, and how to ask it. `read` puts the answer in shape, or throws when it is none.
 * @typedef {import("./client").AskRequest & { timeoutSec?: number, hasty?: boolean, onStep?: (label: string) => void, read?: (data: any) => any }} Opts */
/** @typedef {{ id: string, name: string, ok: boolean, ms: number, cached?: boolean, error?: string }} TriedRow */
/** @typedef {{ data: any, by: string[], spec?: Shape, note?: string, mergedBy: null, answers: TriedRow[], tried: TriedRow[], fallback: boolean, usage: { input: number, output: number, cacheRead: number } }} AskOneResult */
