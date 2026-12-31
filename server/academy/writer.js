"use strict";
// Who writes the Academy, and the one request that writes one unit.
//
// FREE STAYS FREE, by construction. The AI service's usual client (AiService._client) moves on to a PAID company when the free
// models fail — and inside a person's click the credit guard would let that through. So the Academy never uses it. For free writing
// it builds a client for each NVIDIA model itself, and there is no other company in the list: when all of them fail, the unit
// fails. A paid company writes only when mode "paid" is asked for by name, which only the paid button's route does.
//
// No timers here: waiting and retrying belong to generator.js.

const { AiError } = require("../ai/client");
const { PROVIDERS, FREE_PREFERENCE, isFree, providerOf } = require("../ai/providers");
const { SYSTEMS, SOLVE_SYSTEM, SCHEMAS, MAX_TOKENS, userFor } = require("./prompts");
const { checkUnit } = require("./checks");

const FREE = "nvidia";
const FREE_TIMEOUT_MS = 240000; // a long chapter from a large free model takes minutes
const MAX_FREE_MODELS = 4;

/** The schema without "no other keys": free models add the odd extra key, which the quality gate simply ignores.
 * @param {any} schema @returns {any} */
function loose(schema) {
  if (Array.isArray(schema)) return schema.map(loose);
  if (!schema || typeof schema !== "object") return schema;
  /** @type {Record<string, unknown>} */ const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === "additionalProperties") continue;
    out[k] = k === "properties" ? Object.fromEntries(Object.entries(/** @type {Record<string, unknown>} */ (v)).map(([p, s]) => [p, loose(s)])) : loose(v);
  }
  return out;
}

/** The NVIDIA models to write with, best first: the chosen one, its stand-in, then others the key can use. [] without a key. */
function freeModels(/** @type {AiService | null} */ ai) {
  if (!ai || typeof ai._key !== "function" || !ai._key(FREE)) return [];
  const settings = ai._settings();
  const live = ((settings.aiModelLists || {})[FREE]?.models || []).map((/** @type {{ id: string }} */ m) => m.id);
  const wanted = [ai._modelOf(FREE), settings.aiFreeBackup, ...FREE_PREFERENCE.filter((id) => !live.length || live.includes(id))];
  const names = new Map(ai.modelsFor(FREE).map((m) => [m.id, m.name]));
  return [...new Set(wanted.filter((id) => id && ai.validModel(FREE, id)))].slice(0, MAX_FREE_MODELS).map((model) => ({ provider: FREE, model, name: names.get(model) || model, company: "NVIDIA", free: true }));
}

/** The paid companies a person can pick for the paid button (those with a saved key), the AI page's fallback first. */
function paidChoices(/** @type {AiService | null} */ ai) {
  if (!ai || typeof ai._key !== "function") return [];
  const first = ai.paidFallbackId();
  return [...new Set([first, ...PROVIDERS.map((p) => p.id)])]
    .filter((id) => !isFree(id) && ai._key(id))
    .map((id) => {
      const model = ai._modelOf(id);
      const m = ai.modelsFor(id).find((x) => x.id === model);
      return { provider: id, model, name: (m && m.name) || model, company: /** @type {NonNullable<ReturnType<typeof providerOf>>} */ (providerOf(id)).name, free: false };
    });
}

function clientFor(/** @type {AiService} */ ai, /** @type {FreeModel} */ spec) {
  const apiKey = ai._key(spec.provider);
  if (!apiKey) throw new AiError(`No ${spec.company} API key is saved. Add it on the AI page.`, "not_configured", 409);
  return ai.engine.client({ providerId: spec.provider, apiKey, model: spec.model, ...(spec.free ? { timeoutMs: FREE_TIMEOUT_MS } : {}) });
}

/** A deterministic shuffle of each question's options, so the right one is not always in the same place. */
/** @returns {Question[]} */
function shuffleOptions(/** @type {Question[]} */ questions) {
  return questions.map((q) => {
    let seed = 2166136261;
    for (const ch of q.question) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0;
    const order = [0, 1, 2, 3];
    for (let i = 3; i > 0; i -= 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const j = (seed >>> 16) % (i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    return { ...q, options: order.map((i) => q.options[i]), answer: order.indexOf(q.answer) };
  });
}

const DISPUTES_TOO_MANY = 4;

/**
 * The module test's answer key, put to a second FREE model that is not told the answers. Where it disagrees the question is
 * marked; when it disagrees often the test is rejected. With no second free model free of charge, the test says it was not checked.
 * @returns {Promise<VerifyKeyResult>}
 */
async function verifyKey(/** @type {AiService} */ ai, /** @type {{ questions: Question[] }} */ data, /** @type {FreeModel} */ writerSpec) {
  const others = freeModels(ai);
  const checker = others.find((m) => m.model !== writerSpec.model) || others[0];
  if (!checker) return { data, verified: null, note: "The answer key was not checked by a second model (no free model is set up)." };
  /** @type {Map<number, number> | undefined} */ let answers;
  try {
    const r = await clientFor(ai, checker).ask({
      system: SOLVE_SYSTEM,
      user: data.questions.map((q, i) => `Question ${i}: ${q.question}\n${q.options.map((/** @type {string} */ o, /** @type {number} */ k) => `  ${k}) ${o}`).join("\n")}`).join("\n\n"),
      schema: loose(SCHEMAS.solve),
      effort: "medium",
      maxTokens: MAX_TOKENS.solve,
      fresh: true,
    });
    answers = new Map((r.data.answers || []).map((/** @type {{ index: unknown, choice: unknown }} */ a) => [Number(a.index), Number(a.choice)]));
  } catch (err) {
    if (err && (err.code === "bad_key" || err.code === "not_asked")) throw err;
    return { data, verified: null, note: "The answer key could not be checked by a second model this time." };
  }
  if (answers.size < data.questions.length - 2) return { data, verified: null, note: "The second model did not answer enough of the questions to check the key." };
  const disputed = data.questions.map((q, i) => answers.has(i) && answers.get(i) !== q.answer);
  const n = disputed.filter(Boolean).length;
  if (n >= DISPUTES_TOO_MANY) return { reject: `a second model disagreed with the answer key on ${n} of 10 questions; recheck every correct answer` };
  return {
    data: { ...data, questions: data.questions.map((q, i) => (disputed[i] ? { ...q, disputed: q.options[/** @type {number} */ (/** @type {Map<number, number>} */ (answers).get(i))] || true } : q)) },
    verified: { by: checker.model, disputed: n },
    note: n ? `A second free model disagreed on ${n} question${n === 1 ? "" : "s"}; each is marked.` : "A second free model, not told the answers, agreed with the whole answer key.",
  };
}

/**
 * Ask one model for one unit and put the answer through the quality gate.
 * @param spec - { provider, model, company, free } from freeModels() or paidChoices()
 * @param ctx       prompts.js userFor's context
 * @param feedback  what was wrong with the last try (strings)
 * Returns { ok: true, version } or { ok: false, problems }   — a request that fails throws (AiError)
 * @returns {Promise<WriteUnitResult>}
 */
async function writeUnit(/** @type {AiService} */ ai, /** @type {UnitsOfChapterRow} */ unit, /** @type {{ spec: FreeModel, ctx: ContextForOut, feedback?: string[], by?: string, now?: number }} */ { spec, ctx, feedback = [], by = "", now = Date.now() }) {
  const client = clientFor(ai, spec);
  const redo = feedback.length ? `\n\nA previous attempt at this part was rejected. Avoid these faults:\n- ${feedback.slice(0, 8).join("\n- ")}` : "";
  const kind = /** @type {keyof typeof SCHEMAS} */ (unit.kind);
  const schema = spec.free ? loose(SCHEMAS[kind]) : SCHEMAS[kind];
  const answer = await client.ask({ system: SYSTEMS[kind], user: userFor(unit, ctx) + redo, schema, maxTokens: MAX_TOKENS[kind], effort: "medium", fresh: true });
  const checked = checkUnit(unit, answer.data);
  if (!checked.ok) return { ok: false, problems: checked.problems };
  let data = checked.data;
  /** @type {VerifyKeyVerified | null | undefined} */ let verified;
  /** @type {string | undefined} */ let note = "";
  if (unit.kind === "mcq") {
    data = { questions: shuffleOptions(data.questions) };
    const v = await verifyKey(ai, data, spec);
    if (v.reject) return { ok: false, problems: [v.reject] };
    data = v.data;
    verified = v.verified;
    note = v.note;
  }
  return {
    ok: true,
    version: { at: new Date(now).toISOString(), provider: spec.provider, company: spec.company, model: spec.model, free: Boolean(spec.free), by, data, ...(note ? { note } : {}), ...(verified !== undefined ? { verified } : {}) },
    usage: answer.usage,
  };
}

module.exports = { writeUnit, freeModels, paidChoices, shuffleOptions, loose, FREE };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../ai/service").AiService>} AiService */
/** @typedef {import("../ai/client").Usage} Usage */
/** @typedef {import("./service").ContextForOut} ContextForOut */
/** @typedef {import("./units").UnitsOfChapterRow} UnitsOfChapterRow */
/** @typedef {NonNullable<ReturnType<typeof shuffleOptions>>[number]} ShuffleOption */
/** @typedef {{ by: string, disputed: number }} VerifyKeyVerified */
/** A model that may write a unit. @typedef {{ provider: string, model: string, name: string, company: string, free: boolean }} FreeModel */
/** @typedef {{ question: string, options: string[], answer: number, explanation: string, chapter: string, disputed?: string | boolean }} Question */
/** @typedef {{ data?: { questions: Question[] }, verified?: VerifyKeyVerified | null, note?: string, reject?: string }} VerifyKeyResult */
/** @typedef {{ ok: boolean, version?: Version, usage?: Usage, problems?: string[] }} WriteUnitResult */
/** One written version of a unit. `data` is what passed checks.js, per kind of unit, and comes back off the disk. @typedef {{ at: string, provider: string, company: string, model: string, free: boolean, by: string, data: any, note?: string, verified?: VerifyKeyVerified | null }} Version */
/** @typedef {Version} WriteUnitVersion */
