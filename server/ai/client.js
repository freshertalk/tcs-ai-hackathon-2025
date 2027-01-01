"use strict";
// A thin wrapper around the official Anthropic SDK for the strategist.
//
//   • one structured-output call per question (JSON that matches a schema)
//   • every failure becomes an AiError with a plain-English message
//   • nothing here runs on a timer: a call happens only when an admin presses a button
//
// The API key is passed in per call and never logged.

const sdk = require("@anthropic-ai/sdk");

const Anthropic = sdk.default || sdk.Anthropic || sdk;

// The models an admin can choose. The first is the default (Sonnet 5.5); the AI page can make any
// other the default. Prices are Anthropic's list prices per million input / output tokens.
const MODELS = [
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", note: "Default — fast and strong; $2 / $10 per million tokens (in / out)" },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", note: "Deeper reasoning; $4 / $20 per million tokens" },
  { id: "claude-fable-5-2", name: "Claude Fable 5.2", note: "Most capable; $8 / $40 per million tokens" },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", note: "Fastest and cheapest, least depth; $0.10 / $0.50 per million tokens" },
];
const DEFAULT_MODEL = MODELS[0].id;
// If a safety classifier declines a request, these models can hand it to a fallback model server-side.
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
const WITH_FALLBACK = new Set(["claude-opus-5-5", "claude-fable-5-2", "claude-sonnet-5-5"]);

class AiError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "ai_error", /** @type {number} */ status = 502) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** Turn an SDK exception into something a person can act on. Most specific first. */
function explain(/** @type {any} */ err) {
  if (err instanceof AiError) return err;
  // AI credit protection (ai/spend.js) refused the request inside fetch: the SDK wraps that as a connection error, but it was no outage
  if (err && err.cause instanceof AiError) return err.cause;
  if (err instanceof sdk.AuthenticationError) return new AiError("Anthropic rejected the API key. Check it in the AI settings.", "bad_key", 401);
  if (err instanceof sdk.PermissionDeniedError) return new AiError("This API key is not allowed to use the selected model. Pick another model or check the key's workspace.", "forbidden", 403);
  if (err instanceof sdk.NotFoundError) return new AiError("Anthropic does not know the selected model. Pick another one in the AI settings.", "bad_model", 400);
  if (err instanceof sdk.RateLimitError) return new AiError("Anthropic's rate limit was reached. Wait a minute and try again.", "rate_limited", 429);
  // an account with no credit answers 400 (there is no class of its own for it): said as what it is, so the page can say what to do
  if (err instanceof sdk.BadRequestError && /credit balance/i.test(String(err.message || ""))) return new AiError("Anthropic says the account has no credit left. Add credit in console.anthropic.com (Billing).", "no_credit", 402);
  if (err instanceof sdk.BadRequestError) return new AiError(`Anthropic did not accept the request: ${err.message}`, "bad_request", 400);
  // the caller's own time limit on a streamed answer (ask({ limitMs }))
  if (err instanceof sdk.APIUserAbortError) return new AiError("Anthropic did not finish the answer in time. Try again.", "timeout", 504);
  if (err instanceof sdk.APIConnectionTimeoutError) return new AiError("Anthropic did not answer in time. Try again.", "timeout", 504);
  if (err instanceof sdk.APIConnectionError) return new AiError("Could not reach Anthropic. Check the server's internet connection.", "unreachable", 502);
  if (err instanceof sdk.APIError) return new AiError(`Anthropic returned an error (${err.status || "unknown"}). Try again shortly.`, "upstream", 502);
  return new AiError(err && err.message ? err.message : "The AI request failed.", "ai_error", 502);
}

const usageOf = (/** @type {Message} */ m) => {
  /** @type {Partial<SdkUsage>} */ const u = (m && m.usage) || {};
  const written = u.cache_creation_input_tokens || 0; // writing the cache is paid for too, above the input price (1 Jan 2027: it went uncounted)
  return { inputTokens: u.input_tokens || 0, outputTokens: u.output_tokens || 0, cacheReadTokens: u.cache_read_input_tokens || 0, ...(written ? { cacheWriteTokens: written } : {}) };
};
/**
 * These models always think, and what they think counts against the same limit as the answer: a limit sized for the answer
 * alone cut it off before its first word (1 Jan 2027). It is a ceiling, not a price: only what is written is paid for.
 */
const THINKING = /** @type {Record<string, number>} */ ({ low: 3000, medium: 6000, high: 10000 });
const ALWAYS_THINKS = /^claude-(fable|mythos|opus-5-[56]|sonnet-5-6)/;
const roomFor = (/** @type {string} */ model, /** @type {number} */ maxTokens, /** @type {string} */ effort) => (maxTokens >= 16000 || !ALWAYS_THINKS.test(model) ? maxTokens : Math.min(16000, maxTokens + (THINKING[effort] || THINKING.high)));
/** An answer that cannot be used was still paid for: its usage goes with the error, so that the day's limit counts it (31 Dec 2026). */
const paid = (/** @type {Usage} */ usage, /** @type {[message: string, code?: string, status?: number]} */ ...a) => Object.assign(new AiError(...a), { usage });

/**
 * A request that ran out of time was still worked on, and is booked: what the stream had counted when it was cut, else the prompt by its
 * length (four characters a token; an estimate, marked so). It counted as nothing, so the day's limit never saw it and Desk AI asked the
 * same model again (1 Jan 2027). What earlier rounds of the same request cost is kept beside it.
 */
function late(/** @type {unknown} */ err, /** @type {string} */ sent, /** @type {{ currentMessage?: unknown } | null} */ live = null, /** @type {Usage | null} */ before = null) {
  const e = /** @type {AiError & { usage?: Usage }} */ (explain(err));
  const had = Boolean(before && (before.inputTokens || 0) + (before.outputTokens || 0) + (before.cacheReadTokens || 0) > 0);
  if (e.usage) return e;
  if (e.code !== "timeout") return had ? Object.assign(e, { usage: /** @type {Usage} */ (before) }) : e;
  const m = /** @type {Message | undefined} */ (live ? live.currentMessage : undefined);
  const seen = m && m.usage ? usageOf(m) : null;
  const now = seen && seen.inputTokens + seen.cacheReadTokens + (seen.cacheWriteTokens || 0) > 0 ? seen : { inputTokens: Math.ceil(String(sent || "").length / 4), outputTokens: 0, cacheReadTokens: 0, estimated: true };
  return Object.assign(e, { usage: had && before ? { ...before, inputTokens: (before.inputTokens || 0) + now.inputTokens, outputTokens: (before.outputTokens || 0) + now.outputTokens, cacheReadTokens: (before.cacheReadTokens || 0) + now.cacheReadTokens } : now });
}

// Preserved thinking (turn() below): an old thinking block whose conversation prefix no longer matches is dropped, not refused.
const BINDING_BETA = "thinking-binding-controls-2026-08-01";

/**
 * A provider-neutral transcript (see turn()) in the Messages API's shape. An assistant entry goes back exactly as Anthropic
 * sent it when its own content was kept; otherwise (a conversation begun with another company) it is rebuilt from its text
 * and calls. All the answers to one round's calls travel in one user message, as the API asks.
 */
function toAnthropic(/** @type {TranscriptRow[]} */ transcript) {
  /** @type {{ role: string, content: unknown[] }[]} */ const out = [];
  for (const e of transcript || []) {
    if (!e) continue;
    if (e.role === "user") out.push({ role: "user", content: [{ type: "text", text: String(e.text || "") }] });
    else if (e.role === "assistant") {
      const own = Array.isArray(e.raw) && e.provider === "anthropic" ? e.raw : null;
      const content = own || [...(e.text ? [{ type: "text", text: String(e.text) }] : []), ...(e.calls || []).map((c) => ({ type: "tool_use", id: c.id, name: c.name, input: c.input }))];
      out.push({ role: "assistant", content: content.length ? content : [{ type: "text", text: "…" }] });
    } else if (e.role === "tool") {
      out.push({ role: "user", content: (e.results || []).map((r) => ({ type: "tool_result", tool_use_id: r.id, content: String(r.content || ""), ...(r.isError ? { is_error: true } : {}) })) });
    }
  }
  return out;
}

class AiClient {
  constructor(/** @type {{ apiKey: string, model?: string, fetchImpl?: FetchImpl, timeoutMs?: number }} */ { apiKey, model = DEFAULT_MODEL, fetchImpl, timeoutMs }) {
    if (!apiKey) throw new AiError("No Anthropic API key is set.", "not_configured", 409);
    // the service checks the model against the list (the catalogue, or the live one read from Anthropic)
    this.model = typeof model === "string" && model ? model : DEFAULT_MODEL;
    // maxRetries: the SDK retries 429 / 5xx / network errors itself; timeout is in milliseconds
    this.limitMs = timeoutMs || 240000;
    this.client = new Anthropic({ apiKey, maxRetries: 1, timeout: this.limitMs, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
  }

  /**
   * One question, one JSON answer that matches `schema`.
   * @param stream    read the answer as it is written (a long answer by a large model is then never lost to an HTTP timeout);
   *                  what comes back is still the whole message. `limitMs` bounds the whole answer.
   * @param fallback  false: only this model may answer. A request it declines is reported as declined, never handed to
   *                  another model (the Kundali: the model the owner picked writes it, or nothing does).
   * @param loose     true: the schema goes in words, not as the company's own enforced format (Desk AI's second try, when that format was
   *                  refused or could not be met). The caller checks the shape.
   * Returns { data, usage, model, servedBy }
   */
  /** @returns {Promise<Answer>} */
  async ask(/** @type {AskArgs} */ { system, user, schema, maxTokens = 16000, effort = "high", images, cache = false, stream = false, limitMs = 0, fallback: mayHand = true, loose = false }) {
    const pics = Array.isArray(images) ? images.filter((i) => i && i.data && i.mediaType) : [];
    const fallback = mayHand && WITH_FALLBACK.has(this.model);
    const asked = loose ? `${user}\n\nAnswer with one JSON object and nothing else, in this shape:\n${JSON.stringify(schema)}` : user;
    /** @type {Message} */ let message;
    /** @type {{ currentMessage?: unknown, finalMessage: () => Promise<unknown> } | null} */ let live = null;
    try {
      // Thinking is adaptive by default on every model offered here; effort sets its depth.
      // create() rather than parse(): a refusal or a cut-off answer is not valid JSON, and the
      // stop reason has to be read BEFORE anything tries to parse the text.
      /** @type {any} */ const body = {
        model: this.model,
        max_tokens: roomFor(this.model, maxTokens, effort),
        // `cache`: the instructions are the same on every request of the feature, so one cache breakpoint after them lets each
        // later request read them at a tenth of the price (27 Dec 2026, the need-based trade decision and the news read)
        system: cache ? [{ type: "text", text: String(system || ""), cache_control: { type: "ephemeral" } }] : system,
        messages: [{ role: "user", content: pics.length ? [...pics.map((i) => ({ type: "image", source: { type: "base64", media_type: i.mediaType, data: i.data } })), { type: "text", text: asked }] : asked }],
        output_config: { effort, ...(loose ? {} : { format: { type: "json_schema", schema } }) },
        ...(fallback ? { betas: [FALLBACK_BETA], fallbacks: "default" } : {}),
      };
      // the SDK gathers a stream's events into the same message create() returns
      message = /** @type {Message} */ (/** @type {unknown} */ (stream ? await (live = this.client.beta.messages.stream(body, limitMs > 0 ? { signal: AbortSignal.timeout(limitMs) } : undefined)).finalMessage() : await this.client.beta.messages.create(body, { signal: AbortSignal.timeout(this.limitMs) }))); // the limit is for the whole wait: the SDK tries a timed-out request again, which doubled it
    } catch (err) {
      throw late(err, `${system || ""}${asked}`, live);
    }
    // always look at the stop reason before trusting the content
    if (message.stop_reason === "refusal") {
      const why = message.stop_details && message.stop_details.explanation ? ` (${message.stop_details.explanation})` : "";
      throw paid(usageOf(message), `The model declined this request${why}. Nothing was produced.`, "refused", 422);
    }
    if (message.stop_reason === "max_tokens") throw paid(usageOf(message), "The answer was cut off before it finished. Try again.", "truncated", 502);
    // the answer never came to match the schema: nothing in it is to be used
    if (message.stop_reason === "schema_enforcement_failed") throw paid(usageOf(message), "The model's answer was not in the expected format. Try again.", "bad_output", 502);
    // content is a list of blocks (thinking, text, …): the JSON is in the text blocks
    const text = (message.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    let data = null;
    try {
      data = JSON.parse(loose ? text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1) : text);
    } catch (_) {
      data = null;
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) throw paid(usageOf(message), "The model's answer was not in the expected format. Try again.", "bad_output", 502);
    return { data, usage: usageOf(message), model: this.model, servedBy: message.model || this.model };
  }

  /**
   * A question answered with Anthropic's web search tool: prose, plus the pages it drew on.
   * Search failures arrive inside a normal response, so they are looked for explicitly.
   */
  async search(/** @type {{ system: string, user: string, maxUses?: number, maxTokens?: number, effort?: string }} */ { system, user, maxUses = 6, maxTokens = 8000, effort = "medium" }) {
    // the current tool version filters results before the model reads them; Haiku uses the basic one
    const tool = {
      type: /haiku|claude-3|-4-[0-5]\b/.test(this.model) ? "web_search_20250305" : "web_search_20260209",
      name: "web_search",
      max_uses: maxUses,
      user_location: { type: "approximate", country: "IN", timezone: "Asia/Kolkata" },
    };
    const messages = [{ role: "user", content: user }];
    /** @type {{ inputTokens: number, outputTokens: number, cacheReadTokens: number, searches: number, cacheWriteTokens?: number }} */ const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, searches: 0 };
    /** @type {ContentRow[]} */ const blocks = [];
    /** @type {Message | undefined} */ let message;
    try {
      // a long search turn can pause; sending the assistant turn back lets the server resume it
      for (let turn = 0; turn < 4; turn += 1) {
        message = /** @type {Message} */ (/** @type {unknown} */ (await this.client.messages.create(/** @type {any} */ ({ model: this.model, max_tokens: maxTokens, system, messages, tools: [tool], output_config: { effort } }))));
        const u = usageOf(message);
        usage.inputTokens += u.inputTokens;
        usage.outputTokens += u.outputTokens;
        usage.cacheReadTokens += u.cacheReadTokens;
        if (u.cacheWriteTokens) usage.cacheWriteTokens = (usage.cacheWriteTokens || 0) + u.cacheWriteTokens;
        usage.searches += (message.usage && message.usage.server_tool_use && message.usage.server_tool_use.web_search_requests) || 0;
        blocks.push(...(message.content || []));
        if (message.stop_reason !== "pause_turn") break;
        messages.push({ role: "assistant", content: /** @type {any} */ (message.content) });
      }
    } catch (err) {
      throw late(err, `${system || ""}${user}`, null, usage); // the rounds already answered were paid for, whatever became of this one
    }
    if (/** @type {Message} */ (message).stop_reason === "refusal") throw paid(usage, "The model declined this request. Nothing was produced.", "refused", 422);
    if (/** @type {Message} */ (message).stop_reason === "pause_turn") throw paid(usage, "The search did not finish in time. Try again.", "truncated", 504);

    const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    /** @type {Map<string, Source>} */ const sources = new Map();
    /** @type {string[]} */ const errors = [];
    for (const b of blocks) {
      if (b.type === "text") {
        for (const c of b.citations || []) if (c.type === "web_search_result_location" && c.url) sources.set(c.url, { ...(sources.get(c.url) || {}), url: c.url, title: c.title || c.url, cited: true }); // keeps the page's age when the search result came first
      } else if (b.type === "web_search_tool_result") {
        // a successful search is a list of results; a failed one is a single error object
        if (Array.isArray(b.content)) {
          for (const r of b.content) if (r && r.url && !sources.has(r.url)) sources.set(r.url, { url: r.url, title: r.title || r.url, age: r.page_age || null, cited: false });
        } else if (b.content && /** @type {SearchFailure} */ (b.content).error_code) errors.push(/** @type {SearchFailure} */ (b.content).error_code);
      }
    }
    if (!text) {
      throw new AiError(errors.length ? `Web search failed (${errors[0]}). Check that web search is switched on for this key's organisation in the Anthropic Console.` : "The model returned no answer.", "search_failed", 502);
    }
    const list = [...sources.values()].sort((a, b) => Number(b.cited) - Number(a.cited)).slice(0, 12);
    return { text, sources: list, searchErrors: errors, usage, model: this.model };
  }

  /**
   * One round of a conversation in which the model may call tools (added 5 Dec 2026 for Chat Trade,
   * docs/architecture/28-chat-trade.md). The caller keeps the transcript and answers the tools; this sends the transcript as
   * it stands and reads the answer. Nothing here knows what the tools do.
   *
   * - Tools are strict (the provider holds every call to its schema) and tool choice is automatic: the current models refuse a
   *   forced tool choice when thinking is on.
   * - Thinking is adaptive. The conversation is append-only and its system prompt never changes, so earlier thinking stays
   *   valid; should a prefix differ anyway, the API drops that old thinking instead of refusing (block_binding drop_block).
   * - No server-side fallback here: a declined round is reported as declined, never answered by another model.
   *
   * @param transcript  provider-neutral entries: { role: "user", text } · { role: "assistant", text, calls: [{ id, name, input }],
   *                    raw } · { role: "tool", results: [{ id, content, isError }] }. `raw` is this provider's own content for
   *                    an assistant entry (thinking blocks included) and is sent back exactly as it came.
   * @param tools - [{ name, description, schema }]
   * Returns { stop: "tools" | "text", text, calls: [{ id, name, input }], raw, usage, model, servedBy }
   */
  async turn(/** @type {TurnArgs} */ { system, transcript, tools, maxTokens = 4000, effort = "medium" }) {
    const messages = toAnthropic(transcript);
    const body = {
      model: this.model,
      max_tokens: maxTokens,
      // the tool list and the instructions are the same in every round of every chat: one cache breakpoint after them makes
      // each later round read them from the cache (a tenth of the price) instead of paying for them again
      system: [{ type: "text", text: String(system || ""), cache_control: { type: "ephemeral" } }],
      messages,
      tools: (tools || []).map((t) => ({ name: t.name, description: t.description, input_schema: t.schema, strict: true })),
      tool_choice: { type: "auto" },
      output_config: { effort },
    };
    /** @type {Message} */ let message;
    try {
      message = /** @type {Message} */ (/** @type {unknown} */ (await this.client.beta.messages.create(/** @type {any} */ ({ ...body, thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } }, betas: [BINDING_BETA] }))));
    } catch (err) {
      // a model or account without the binding control: the same round with plain adaptive thinking
      if (!(err instanceof sdk.BadRequestError) || !/block_binding|binding|beta/i.test(String(err.message || ""))) throw late(err, `${system || ""}${JSON.stringify(messages)}`);
      try {
        message = /** @type {Message} */ (/** @type {unknown} */ (await this.client.messages.create(/** @type {any} */ ({ ...body, thinking: { type: "adaptive" } }))));
      } catch (err2) {
        throw late(err2, `${system || ""}${JSON.stringify(messages)}`);
      }
    }
    if (message.stop_reason === "refusal") {
      const why = message.stop_details && message.stop_details.explanation ? ` (${message.stop_details.explanation})` : "";
      throw paid(usageOf(message), `The model declined this request${why}. Nothing was done.`, "refused", 422);
    }
    if (message.stop_reason === "max_tokens") throw paid(usageOf(message), "The model's answer was cut off before it finished. Nothing was done.", "truncated", 502);
    const content = message.content || [];
    const calls = content.filter((b) => b.type === "tool_use").map((b) => ({ id: String(b.id || ""), name: String(b.name || ""), input: b.input }));
    const text = content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    return { stop: calls.length ? "tools" : "text", text, calls, raw: content, provider: "anthropic", usage: usageOf(message), model: this.model, servedBy: message.model || this.model };
  }

  /** The cheapest possible request, to prove the key and the model work. */
  async ping() {
    try {
      const m = await this.client.messages.create(/** @type {any} */ ({
        model: this.model,
        max_tokens: 16,
        output_config: { effort: "low" },
        messages: [{ role: "user", content: "Reply with the single word: ok" }],
      }));
      const said = /** @type {Message} */ (/** @type {unknown} */ (m));
      return { ok: true, model: said.model || this.model, usage: usageOf(said) };
    } catch (err) {
      throw explain(err);
    }
  }
}

module.exports = { AiClient, AiError, MODELS, DEFAULT_MODEL, explain };

// ---------------------------------------------------------------- shapes, for the type check only
/** A JSON schema, as sent to the companies (and checked by contract.js). @typedef {{ type?: any, additionalProperties?: boolean | object, required?: string[], properties?: Record<string, any>, items?: any, enum?: unknown[], anyOf?: any[], description?: string }} Schema */
/** @typedef {{ mediaType: string, data: string }} Image */
/** What one request to a model carries, whichever company answers. @typedef {{ system: string, user: string, schema: Schema, maxTokens?: number, loose?: boolean, effort?: string, images?: Image[] | null, maxUses?: number, temperature?: number, cache?: boolean, stream?: boolean, limitMs?: number, fallback?: boolean, fresh?: boolean, subject?: any, about?: string }} AskRequest */
/** @typedef {AskRequest} AskArgs */
/** Tokens as this desk counts them. A company's own names are read where an older answer still has them. @typedef {{ inputTokens?: number, outputTokens?: number, cacheReadTokens?: number, cacheWriteTokens?: number, searches?: number, input_tokens?: number, output_tokens?: number, prompt_tokens?: number, completion_tokens?: number }} Usage */
/** A model's answer. `data` is the JSON the model wrote: parsed text of an outside service. @typedef {{ data: any, usage?: Usage, model?: string, servedBy?: string, provider?: string, askedOf?: string, contract?: string, cached?: boolean, cachedAt?: string }} Answer */
/** @typedef {{ url: string, title: string, age?: string | null, cited: boolean }} Source */
/** @typedef {{ text: string, sources: Source[], searchErrors: string[], usage?: Usage, model?: string, provider?: string, askedOf?: string, cached?: boolean, cachedAt?: string }} SearchAnswer */
/** @typedef {{ id: string, name: string, input: any }} ToolCall */
/** @typedef {{ stop: string, text: string, calls: ToolCall[], raw: any, provider: string, usage?: Usage, model?: string, servedBy?: string }} TurnAnswer */
/** Any company's client, as the features use it. @typedef {{ ask: (a: AskRequest) => Promise<Answer>, search?: (a: any) => Promise<SearchAnswer>, turn?: (a: TurnArgs) => Promise<TurnAnswer>, ping?: () => Promise<{ ok: boolean, model: string, usage?: Usage }>, listModels?: () => Promise<{ id: string, name: string }[]>, provider?: string, model?: string, client?: any, __engine?: boolean, __brains?: boolean }} Client */
/** How a request leaves the server: fetch, or a test's stand-in. @typedef {(url: any, init?: any) => Promise<any>} FetchImpl */
/** @typedef {{ input_tokens: number, output_tokens: number, cache_read_input_tokens?: number, cache_creation_input_tokens?: number, server_tool_use?: { web_search_requests: number, web_fetch_requests: number } }} SdkUsage */
/** The part of Anthropic's answer that is read. @typedef {{ model: string, content: ContentRow[], stop_reason: string, usage: SdkUsage, stop_details?: { explanation?: string } }} Message */
/** @typedef {{ type: string, error_code: string }} SearchFailure */
/** @typedef {{ type: string, text?: string, id?: string, name?: string, input?: any, tool_use_id?: string, content?: string | ContentRow2[] | SearchFailure, citations?: Citation[], thinking?: string, signature?: string, is_error?: boolean }} ContentRow */
/** @typedef {{ type: string, url: string, title: string, encrypted_content: string, page_age: string | null }} ContentRow2 */
/** @typedef {{ type: string, url: string, title: string, cited_text: string, encrypted_index: string }} Citation */
/** @typedef {{ role: string, text?: string, provider?: string, calls?: ToolCall[], raw?: any, results?: { id: string, content: string, isError?: boolean }[] }} TranscriptRow */
/** @typedef {{ system: string, transcript: TranscriptRow[], tools: { name: string, description: string, schema: Schema }[], maxTokens?: number, effort?: string }} TurnArgs */
