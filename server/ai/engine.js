"use strict";
// The AI Engine: the one door every AI feature goes through to reach a model.
//
//   - ONE DOOR. The strategist, co-pilot, decision, research, coach, reviews, debrief, AI Live /
//     AI Research analysts, the AI team that writes brains, TradeAI and the WhatsApp updates all get
//     their model client here (the default model, or a fallback when it fails).
//   - ONE SET OF BRAINS. On the way out, every request gets the owner's AI brains for the feature
//     its instructions belong to (brains.js) — the same brains, read at the moment of the request, so
//     an edit reaches every feature at once.
//   - SHARED LANES. Requests that use the same key share a fair number of calls in flight. When several features use the models at the same time —
//     TradeAI, AI Live, WhatsApp, the co-pilot — the extra requests wait their turn for a moment
//     instead of tripping the provider's rate limit. Waiting is a promise queue, not a timer.
//   - NO CREDIT SPENT TWICE. The very same request (same model, same instructions with their brains,
//     same data, same schema) within 15 minutes gets the answer already paid for; two identical
//     requests at the same moment share one call. The board counts the calls and tokens saved. A
//     caller that needs a new answer (Retry, Rewrite) passes { fresh: true }.
//   - ONE LIVE BOARD. What is running now (per feature and model, and what is waiting), today's
//     calls, failures, tokens and time per feature, and the last calls — shown on the AI Engine page.
//
// No timers and no broker here (a test checks the whole AI folder).

const crypto = require("node:crypto");
const { makeClient, providerOf, isFree } = require("./providers");
const { featureOf, FEATURES } = require("./brains");
const { withOutsideRule, WEB_RULE } = require("./contract");
const { withHours } = require("./hours");
const { AiError } = require("./client");
const { countedCost } = require("./prices");

const NAME = "ai/engine.json";
/** @type {Record<string, number>} */ const LANES = { anthropic: 6, nvidia: 3 }; // calls in flight per key; the free NVIDIA models have a low rate limit; every other key: DEFAULT_LANE
const DEFAULT_LANE = 6;
const RECENT = 40;
// 30 Dec 2026: the same figures should give the same reading. These features ask for a low temperature; each client sends it only
// where its company takes one (providers.js), and never to Claude, whose models refuse any but their own.
const STEADY = new Set(["strategist", "decision", "ensemble-live", "ensemble-research", "tradedecision", "exit", "exit-levels", "picks", "scanner", "coach", "copilot", "stock-research", "research"]);
const LOW = 0.1;
// 30 Dec 2026: the day's money limit (ai/need.js) covers every paid request for trading. These are not trading: they neither
// count towards it nor are stopped by it (the Kundali and name pages keep their own choice of company).
const NOT_TRADING = new Set(["academy", "vinaypedia", "loans", "brains-team"]);
const forTrading = (/** @type {string} */ feature) => !NOT_TRADING.has(feature) && !/^(kundali|naam|numerology)/.test(feature);
const CACHE_MS = 15 * 60000; // an identical request within this reuses the answer already paid for
const CACHE_MAX = 300;

// requests that are not one of the brains' features, but are still counted on the board
/** @type {Map<string, { id: string, name: string }>} */ const EXTRA = new Map(); // system prompt text → { id, name }
/** @type {Record<string, string>} */ const EXTRA_NAMES = { "brains-team": "AI refining a brain", chattrade: "Chat Trade", other: "Other requests" };
/** Give a system prompt a name on the board without giving it brains (the web searches, for instance). */
function tag(/** @type {string} */ system, /** @type {string} */ id, /** @type {string} */ name) {
  if (typeof system === "string" && id) {
    EXTRA.set(system, { id, name: name || id });
    EXTRA_NAMES[id] = name || id;
  }
}
const nameOf = (/** @type {string} */ id) => FEATURES.find((f) => f.id === id)?.name || EXTRA_NAMES[id] || id;
const { istDate } = require("../figures");

class Engine {
  constructor(/** @type {AiService} */ ai) {
    this.ai = ai;
    /** @type {Map<string, unknown>} */ this.running = new Map(); // id → { feature, model, provider, kind, queuedAt, startedAt }
    /** @type {Map<string, { busy: number, queue: AnswersForRow[] }>} */ this.lanes = new Map(); // key group → { busy, queue: [resolve] }
    this.seq = 0;
    const saved = ai.docs ? ai.docs.read(NAME, null) : null;
    this.day = saved && saved.day && saved.day.date ? saved.day : { date: "", by: {} };
    this.recent = Array.isArray(saved && saved.recent) ? saved.recent.slice(0, RECENT) : [];
    this.startedAt = new Date(ai.now ? ai.now() : Date.now()).toISOString();
    /** @type {Map<string, { at: number, r: Shape3 }>} */ this.cache = new Map(); // request key → { at, r }
    /** @type {Map<string, unknown>} */ this.inflight = new Map(); // request key → promise (identical requests at the same moment share one call)
  }

  _key(/** @type {(string | string[] | Part | null)[]} */ parts) {
    return crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  }

  /** An answer served from the cache: counted on the board as a call (and its tokens) saved. */
  _saved(/** @type {string} */ feature, /** @type {Usage} */ usage) {
    const now = this.ai.now ? this.ai.now() : Date.now();
    const date = istDate(now);
    if (this.day.date !== date) this.day = { date, by: {} };
    const sv = this.day.saved || { calls: 0, input: 0, output: 0, by: {} };
    sv.calls += 1;
    if (usage) {
      sv.input += usage.input_tokens || usage.inputTokens || usage.prompt_tokens || 0;
      sv.output += usage.output_tokens || usage.outputTokens || usage.completion_tokens || 0;
    }
    sv.by[feature] = (sv.by[feature] || 0) + 1;
    this.day.saved = sv;
    try {
      if (this.ai.docs) this.ai.docs.write(NAME, { day: this.day, recent: this.recent });
    } catch (_) {
      /* the board is a convenience */
    }
  }

  /* ------------------------------------------------------------------------------ lanes */
  laneOf(/** @type {string} */ providerId) {
    return providerOf(providerId) ? providerId : "anthropic";
  }
  limitOf(/** @type {string} */ lane) {
    return LANES[lane] || DEFAULT_LANE;
  }
  async _slot(/** @type {string} */ lane) {
    let l = this.lanes.get(lane);
    if (!l) {
      l = { busy: 0, queue: [] };
      this.lanes.set(lane, l);
    }
    if (l.busy < this.limitOf(lane)) l.busy += 1;
    else await new Promise((resolve) => l.queue.push(resolve)); // the slot is handed over when one frees
    return () => {
      const next = l.queue.shift();
      if (next) next();
      else l.busy -= 1;
    };
  }

  /* ---------------------------------------------------------------------------- clients */
  /**
   * A model client from the engine.
   * @param spec - { providerId, apiKey, model, timeoutMs, repair } (fetch comes from the AI service)
   * @param opts - { feature: the board's name for requests whose instructions are not registered,
   *                brains: false for the requests that write brains themselves }
   */
  client(/** @type {Spec} */ spec, /** @type {{ feature?: string, brains?: boolean }} */ opts = {}) {
    // no limit given: a minute on screen while the market trades, two otherwise (AiService.screenLimitMs)
    const limit = !spec.timeoutMs && typeof this.ai.screenLimitMs === "function" ? { timeoutMs: this.ai.screenLimitMs() } : {};
    const raw = makeClient({ fetchImpl: this.ai.fetch, ...spec, ...limit });
    return this.wrap(raw, { ...opts, providerId: spec.providerId, model: spec.model, apiKey: spec.apiKey });
  }

  /**
   * One company's models asked in turn (phase 5, 4 Dec 2026: the loop four desks each wrote out). The first answer wins; a
   * request that was not asked for (the credit guard) or a bad key stops at once, since another model of the same company
   * would meet the same refusal; any other failure moves to the next model. Duplicates are asked once.
   * @param spec - { providerId, apiKey, timeoutMs } shared by every model
   * @param models  model ids, in order
   * Returns {Promise<{ r, model }>} the answer and the model asked; throws the last failure when none answered
   */
  askInTurn(/** @type {unknown} */ spec, /** @type {unknown} */ models, /** @type {unknown} */ request, /** @type {unknown} */ opts = {}) {
    return askInTurn(this, spec, models, request, opts);
  }

  /** Any client, sent through the engine: brains on the way out, a lane, and the board. */
  wrap(/** @type {object | AiClient} */ client, /** @type {{ feature?: string | null, brains?: boolean, providerId?: string | null, model?: string | null, apiKey?: string | null }} */ { feature = null, brains = true, providerId = null, model = null, apiKey = null } = {}) {
    if (!client || client.__engine) return client;
    const w = Object.create(client);
    const compose = brains && !client.__brains;
    w.__engine = true;
    const clock = () => (typeof this.ai.now === "function" ? this.ai.now() : Date.now());
    w.__brains = Boolean(client.__brains || brains);
    const pid = providerId || client.provider || "anthropic";
    const run = async (/** @type {string} */ kind, /** @type {Args} */ args, /** @type {(a: Shape) => Promise<unknown>} */ fn) => {
      const system = (args && args.system) || "";
      const extra = EXTRA.get(system);
      const feat = featureOf(system) || (extra && extra.id) || feature || "other";
      // AI credit protection: a request nobody asked for goes no further (the answer already held, above, is still served)
      if (this.ai.guard) this.ai.guard.check(nameOf(feat), { free: isFree(pid) });
      if (!isFree(pid)) this._withinLimit(feat);
      const id = ++this.seq;
      /** @type {Entry} */ const entry = { id, feature: feat, model: model || client.model || "", provider: pid, kind, queuedAt: Date.now(), startedAt: null };
      this.running.set(id, entry);
      let release = null;
      try {
        release = await this._slot(this.laneOf(pid));
        entry.startedAt = Date.now();
        const r = await fn(args || {});
        this._done(entry, true, r && r.usage);
        if (apiKey && typeof this.ai.noteKey === "function") this.ai.noteKey({ provider: pid, model, apiKey });
        return r;
      } catch (err) {
        this._done(entry, false, err && err.usage, err); // paid for, whatever became of the answer
        if (apiKey && typeof this.ai.noteKey === "function") this.ai.noteKey({ provider: pid, model, apiKey }, err);
        throw err;
      } finally {
        if (release) release();
        this.running.delete(id);
      }
    };
    w.ask = async (/** @type {Args} */ args = {}) => {
      // subject: { symbol, last, by } — what the request is about, for the shared research (never sent to the model)
      /** @type {Partial<NonNullable<typeof args>>} */ const { fresh = false, subject = null, ...a } = args || {};
      // the owner's brains and the desk's knowledge base for this feature go with every request
      const sent = compose && this.ai.brains ? { ...a, system: this.ai.brains.compose(a.system || "") + (typeof this.ai.brains.knowledgeFor === "function" ? this.ai.brains.knowledgeFor(a.system || "") : "") } : { ...a };
      // text written by others is marked where the prompt is built; the sentence that says what it is goes with it from here
      sent.system = withOutsideRule(sent.system, sent.user);
      // the square-off time of the day, from the desk's table (ai/hours.js)
      sent.system = withHours(sent.system, clock());
      sent.user = withHours(sent.user, clock());
      const kind = featureOf(a.system || "") || EXTRA.get(a.system || "")?.id || feature;
      if (STEADY.has(kind) && sent.temperature === undefined) sent.temperature = LOW;
      const key = this._key([pid, model || client.model || "", sent.system || "", sent.user || "", sent.schema || null, (sent.images || []).map((i) => crypto.createHash("sha256").update(String(i.data || "")).digest("hex"))]);
      const now = Date.now();
      const hit = this.cache.get(key);
      if (!fresh && hit && now - hit.at < CACHE_MS) {
        const extra = EXTRA.get(a.system || "");
        this._saved(featureOf(a.system || "") || (extra && extra.id) || feature || "other", hit.r && hit.r.usage);
        return { ...hit.r, cached: true, cachedAt: new Date(hit.at).toISOString() };
      }
      if (!fresh && this.inflight.has(key)) return this.inflight.get(key);
      const p = run("ask", a, () => client.ask(sent)).then((x) => {
        // which company and model answered: kept beside the opinion it gave (ai/opinions.js) and named when it was not the first asked
        const r = { ...x, provider: pid, askedOf: `${pid}|${model || client.model || ""}` };
        // what was just paid for is kept where every other feature can read it (ai/shared.js)
        if (this.ai.shared) {
          try {
            const extra = EXTRA.get(a.system || "");
            this.ai.shared.capture(featureOf(a.system || "") || (extra && extra.id) || feature || "other", a, r, subject);
          } catch (_) {
            /* sharing never fails a request */
          }
        }
        this.cache.set(key, { at: Date.now(), r });
        if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value);
        return r;
      });
      this.inflight.set(key, p);
      try {
        return await p;
      } finally {
        this.inflight.delete(key);
      }
    };
    if (typeof client.search === "function") w.search = (/** @type {Shape} */ args = {}) => run("search", args, (/** @type {Shape} */ a) => client.search({ ...a, system: `${withHours(a.system || "", clock())}\n\n${WEB_RULE}` }));
    // 5 Dec 2026, Chat Trade: one round of a tool-using conversation. Through the same guard, lane and board as every request,
    // but never cached or shared (each round answers a live conversation) and never given brains (its instructions are frozen
    // for the whole conversation).
    if (typeof client.turn === "function") w.turn = (/** @type {unknown} */ args = {}) => run("turn", args, (/** @type {number} */ a) => client.turn(a));
    return w;
  }

  /* ------------------------------------------------------------------------------ the day's money */
  /** What paid AI for trading has cost today, in US dollars (an estimate; `assumed` is the part whose price is not on file). */
  paidToday() {
    const now = this.ai.now ? this.ai.now() : Date.now();
    const p = this.day.date === istDate(now) && this.day.paid ? this.day.paid : { usd: 0, assumed: 0, calls: 0 };
    return { ...p };
  }
  /** Throws when today's limit is reached. The answers already held are still served: they cost nothing. */
  _withinLimit(/** @type {string} */ feature) {
    const limit = typeof this.ai.paidLimit === "function" ? this.ai.paidLimit() : null;
    if (!(limit > 0) || !forTrading(feature)) return;
    const used = this.paidToday().usd;
    if (used < limit) return;
    throw new AiError(`Today's limit for paid AI is reached: about $${used.toFixed(2)} of $${limit} used. The desk's own reading needs no AI and still stands, and a free model can still be asked. The limit can be changed on the AI page.`, "daily_limit", 429);
  }

  /* ------------------------------------------------------------------------------ board */
  /** @param {Entry} entry @param {boolean} ok @param {Usage} [usage] @param {AiError2 | Error} [err] */
  _done(entry, ok, usage, err) {
    const now = this.ai.now ? this.ai.now() : Date.now();
    const date = istDate(now);
    if (this.day.date !== date) this.day = { date, by: {} };
    const ms = Date.now() - (entry.startedAt || entry.queuedAt);
    const waitMs = (entry.startedAt || Date.now()) - entry.queuedAt;
    const g = this.day.by[entry.feature] || { calls: 0, ok: 0, failed: 0, input: 0, output: 0, ms: 0, waitMs: 0, models: {}, last: null };
    g.calls += 1;
    g[ok ? "ok" : "failed"] += 1;
    if (usage) {
      g.input += usage.input_tokens || usage.inputTokens || usage.prompt_tokens || 0;
      g.output += usage.output_tokens || usage.outputTokens || usage.completion_tokens || 0;
      if (!isFree(entry.provider) && forTrading(entry.feature)) {
        const c = countedCost({ provider: entry.provider, model: entry.model, usage: { input: usage.inputTokens, output: usage.outputTokens, cacheRead: usage.cacheReadTokens, searches: usage.searches } });
        const p = this.day.paid || { usd: 0, assumed: 0, calls: 0 };
        const r4 = (/** @type {number} */ x) => Math.round(x * 10000) / 10000;
        this.day.paid = { usd: r4(p.usd + c.usd), assumed: r4(p.assumed + (c.assumed ? c.usd : 0)), calls: p.calls + 1 };
      }
    }
    g.ms += ms;
    g.waitMs += waitMs;
    const m = entry.model || entry.provider;
    g.models[m] = (g.models[m] || 0) + 1;
    g.last = new Date(now).toISOString();
    this.day.by[entry.feature] = g;
    this.recent.unshift({ at: g.last, feature: entry.feature, model: m, provider: entry.provider, kind: entry.kind, ok, ms, waitMs, error: ok ? undefined : String((err && err.message) || "failed").slice(0, 160) });
    this.recent = this.recent.slice(0, RECENT);
    try {
      if (this.ai.docs) this.ai.docs.write(NAME, { day: this.day, recent: this.recent });
    } catch (_) {
      /* the board is a convenience: a failed write never fails a request */
    }
  }

  /** What the AI Engine page shows: the live board. */
  status() {
    const now = Date.now();
    const brains = this.ai.brains ? this.ai.brains._load().brains : [];
    const ids = [...new Set([...FEATURES.map((f) => f.id), ...Object.keys(this.day.by)])];
    return {
      at: new Date(this.ai.now ? this.ai.now() : now).toISOString(),
      since: this.startedAt,
      running: [...this.running.values()].map((e) => ({ feature: e.feature, name: nameOf(e.feature), model: e.model || e.provider, provider: e.provider, kind: e.kind, waiting: !e.startedAt, sec: Math.round((now - (e.startedAt || e.queuedAt)) / 1000) })),
      lanes: [...this.lanes.entries()].map(([lane, l]) => ({ lane, busy: l.busy, waiting: l.queue.length, limit: this.limitOf(lane) })),
      today: {
        date: this.day.date,
        features: ids.map((id) => {
          const g = this.day.by[id];
          const f = FEATURES.find((x) => x.id === id);
          return { id, name: nameOf(id), trigger: f ? f.trigger : "", brains: brains.filter((/** @type {ReadBrain} */ b) => b.enabled !== false && (b.scopes.includes("all") || b.scopes.includes(id))).length, calls: g ? g.calls : 0, ok: g ? g.ok : 0, failed: g ? g.failed : 0, input: g ? g.input : 0, output: g ? g.output : 0, avgSec: g && g.calls ? Math.round(g.ms / g.calls / 100) / 10 : null, avgWaitSec: g && g.calls ? Math.round(g.waitMs / g.calls / 100) / 10 : null, models: g ? g.models : {}, last: g ? g.last : null };
        }),
      },
      recent: this.recent.map((/** @type {Shape2} */ r) => ({ ...r, name: nameOf(r.feature) })),
      // answers reused instead of paid for again today (identical requests within 15 minutes)
      saved: this.day.saved ? { calls: this.day.saved.calls, input: this.day.saved.input, output: this.day.saved.output, by: Object.entries(this.day.saved.by || {}).map(([id, n]) => ({ id, name: nameOf(id), calls: n })) } : { calls: 0, input: 0, output: 0, by: [] },
      core: { brainsOn: brains.filter((/** @type {ReadBrain} */ b) => b.enabled !== false).length, brains: brains.length, skillsChars: this.ai.playbook ? this.ai.playbook.read().length : 0, lanes: { anthropic: LANES.anthropic, other: DEFAULT_LANE } },
    };
  }
}

/** The ask-in-turn loop on any engine-like object with client() (Engine.askInTurn; tests may pass a stand-in). */
async function askInTurn(/** @type {{ client: (cfg: Spec, meta: { feature: string, brains: boolean }) => { ask: Function } }} */ engine, /** @type {{ providerId: string, apiKey: string, timeoutMs: number }} */ spec, /** @type {string[]} */ models, /** @type {RequestT} */ request, /** @type {{ feature: string, brains: boolean }} */ opts = {}) {
  let last = null;
  for (const m of [...new Set((models || []).filter(Boolean))]) {
    try {
      const r = await engine.client({ ...spec, model: m }, opts).ask(request);
      return { r, model: m };
    } catch (err) {
      last = err;
      if (err && (err.code === "not_asked" || err.code === "bad_key")) break;
    }
  }
  throw last || Object.assign(new Error("No model to ask."), { code: "not_configured", status: 409 });
}

module.exports = { Engine, tag, LANES, askInTurn };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./client").AiClient>} AiClient */
/** @typedef {InstanceType<typeof import("./client").AiError>} AiError2 */
/** @typedef {InstanceType<typeof import("./service").AiService>} AiService */
/** @typedef {import("../chattrade/eval/run").AnswersForRow} AnswersForRow */
/** @typedef {import("../types/records").Stored} ReadBrain */
/** @typedef {import("../types/records").Stored} ReadValidationTarget */
/** @typedef {import("../market/ahead").SummariseRow} SummariseRow */
/** @typedef {import("../market/bench").HolmRowChosen} HolmRowChosen */
/** @typedef {import("../market/bench").HolmRowDrift} HolmRowDrift */
/** @typedef {import("../market/bench").HolmRowLin} HolmRowLin */
/** @typedef {import("../market/bench").HolmRowRule} HolmRowRule */
/** @typedef {import("../market/bench").HolmRowStrict} HolmRowStrict */
/** @typedef {import("../market/bench").HolmRowTrees} HolmRowTrees */
/** @typedef {import("../market/bench").HolmRowV1} HolmRowV1 */
/** @typedef {import("../market/bench").HolmRowV2} HolmRowV2 */
/** @typedef {import("../market/dailyfc").FiguresOut} FiguresOut */
/** @typedef {import("./client").UsageOfOut} UsageOfOut */
/** @typedef {import("./providers").UsageOut} UsageOut */
/** @typedef {{ type?: string, required?: string[], properties?: Record<string, Part>, additionalProperties?: boolean, description?: string, items?: Part, enum?: string[], anyOf?: { type: string }[] }} Part */
/** @typedef {{ inputTokens?: number, outputTokens?: number, cacheReadTokens?: number, input_tokens?: number, output_tokens?: number, searches?: number, prompt_tokens?: number, completion_tokens?: number }} Usage */
/** @typedef {{ providerId: string, apiKey: string, model: string, timeoutMs: number, repair?: boolean }} Spec */
/** @typedef {{ system: string, user?: string, schema?: Part, maxTokens?: number, effort?: string, maxUses?: number, images?: { mediaType: string, data: string }[], fresh?: boolean, subject?: { symbol: string, last: number, own: boolean } }} Args */
/** @typedef {{ system: string, user: string, maxTokens?: number, maxUses?: number }} Shape */
/** @typedef {{ id: number, feature: string, model: string, provider: string, kind: string, queuedAt: number, startedAt: number | null }} Entry */
/** @typedef {{ at: string, feature: string, model: string, provider: string, kind: string, ok: boolean, ms: number, waitMs: number, error?: string }} Shape2 */
/** @typedef {{ system: string, user: string, schema: Part, maxTokens: number, effort: string, fresh?: boolean, fallback?: boolean, stream?: boolean, limitMs?: number, images?: { mediaType: string, data: string }[] }} RequestT */
/** @typedef {NonNullable<ReturnType<Engine["paidToday"]>>} PaidTodayOut */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<typeof askInTurn>>>["r"]>["data"]>} AskInTurnRData */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<typeof askInTurn>>>["r"]>["usage"]>} AskInTurnRUsage */
/** @typedef {{ data: Record<string, string | number | boolean | (string | number | Properties)[] | Data>, usage?: UsageOut | UsageOfOut, model?: string, servedBy?: string, contract?: string, provider: string, askedOf: string }} Shape3 */
/** @typedef {{ number?: string | object, explanation?: string | object, comparison?: string | object, why?: string | object, example?: string | object, title?: string | object, story?: string | object, takeaway?: string | object, term?: string | object, full_form?: string | object, simple_meaning?: string | object, how_it_works?: string | object, how_to_interpret?: string | object, bullish_bearish?: string | object, common_mistakes?: string | object, related?: string[] | object, columns?: unknown[] | object, rows?: (string[] | Row)[] | object, myth?: string | object, truth?: string | object, question?: string | object, answer?: string | object, options?: object, chapter?: object, horizon?: string | object, action?: string | object, entry_type?: string | object, entry?: number | object | null, stop?: number | object | null, targets?: (number | SummariseRow | ReadValidationTarget)[] | object, rationale?: string | object, invalidation?: string | object, name?: object, value?: object, change?: object, as_of?: object, read?: object, sector?: object, bias?: object, date?: object, what?: object, symbol?: object, note?: object }} Properties */
/** @typedef {{ id?: string, h: number, name: string, model?: FiguresOut, edge: { windows?: number, dHitPct?: number, t?: number, missSkill: number, tMiss?: number }, walk?: FiguresOut, drift?: HolmRowDrift, lin?: HolmRowLin, v1?: HolmRowV1 | null, v2?: HolmRowV2 | null, rule?: HolmRowRule, chosen?: HolmRowChosen, trees?: HolmRowTrees, verdict: string, why?: string, strict?: HolmRowStrict, calibrated?: boolean, leads: boolean, lead?: string }} Row */
/** @typedef {{ take: boolean, entry: number, stop: number, target: number }} Data */
