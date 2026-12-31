"use strict";
// The AI companies the strategist can use, and one client per kind of API.
//
//   • Anthropic          — the official SDK (client.js)
//   • OpenAI, DeepSeek, Moonshot (Kimi) — the OpenAI-style chat API, over plain HTTPS
//   • Google Gemini      — Gemini's own generateContent API, over plain HTTPS
//   • NVIDIA             — the models hosted free at build.nvidia.com, one API key (nvapi-…), the same OpenAI-style chat API.
//                          FREE: no credit is spent, so the AI credit guard lets the lead model run on its own (ai/spend.js);
//                          it has no web search, so searches and anything it cannot answer go to a paid company (service.js).
//
// Every client offers the same three calls — ask (one JSON answer), search (prose with the web
// pages it drew on, where the company has web search) and ping — plus listModels, which reads the
// models the key can use, so the model list stays current without editing this file.
//
// The model lists below are only a starting point. Model names change every few months; the
// settings page reads the live list from the company once a key is saved.
// Nothing here runs on a timer, and the API key is passed in per call and never logged.

const { AiClient, AiError, MODELS: ANTHROPIC_MODELS } = require("./client");
const { enforce } = require("./contract");

/**
 * The best free NVIDIA-hosted chat models, strongest first (26 Nov 2026, from build.nvidia.com / docs.api.nvidia.com). The one-time setup
 * reads the models the key can really use and takes the first of these that is there and answers; the AI page shows the live list too.
 * Thinking-only variants are left out (they spend the answer on reasoning and are slow).
 */
// The order companies are offered in on every AI panel's picker: the free one first (phase 5, 4 Dec 2026: one list, not three)
const COMPANY_ORDER = ["nvidia", "anthropic", "openai", "gemini", "deepseek", "moonshot"];

const FREE_PREFERENCE = [
  "nvidia/nemotron-3-ultra-550b-a55b",
  "deepseek-ai/deepseek-v4-pro",
  "moonshotai/kimi-k3",
  "nvidia/nemotron-3-super-120b-a12b",
  "qwen/qwen3-next-80b-a3b-instruct",
  "openai/gpt-oss-120b",
  "mistralai/mistral-large-4-1t-a52b",
  "meta/llama-3.3-70b-instruct",
  "nvidia/llama-3.3-nemotron-super-49b-v1.5",
  "deepseek-ai/deepseek-v4-flash",
  "nvidia/nemotron-3-nano-30b-a3b",
];

const PROVIDERS = [
  {
    id: "nvidia",
    name: "NVIDIA",
    family: "Nemotron · DeepSeek · Kimi · Qwen · Llama",
    kind: "compat",
    free: true, // free hosted models: no credit is spent
    temperature: true, // takes a sampling temperature (30 Dec 2026). Not set: Anthropic (its models refuse one), Gemini (Google advises its own for the current models) and Kimi (fixed)
    base: "https://integrate.api.nvidia.com/v1",
    json: "object",
    tokensField: "max_tokens",
    maxOut: 16384,
    search: false,
    keyPrefix: "nvapi-",
    keyExample: "nvapi-…",
    console: "build.nvidia.com",
    consoleUrl: "https://build.nvidia.com/settings/api-keys",
    steps: ["Sign in at build.nvidia.com with a free NVIDIA developer account.", "Open any model and choose Get API Key (or Settings → API Keys): one key works for every hosted model.", "Paste the key (it starts with nvapi-) here. The free models have a rate limit, so a busy moment falls back by itself."],
    models: [
      { id: "nvidia/nemotron-3-ultra-550b-a55b", name: "Nemotron 3 Ultra 550B", note: "NVIDIA's largest open model, 1M-token context — best free default" },
      { id: "deepseek-ai/deepseek-v4-pro", name: "DeepSeek V4 Pro", note: "Deep reasoning; strong second choice" },
      { id: "moonshotai/kimi-k3", name: "Kimi K3", note: "Moonshot's flagship, long context" },
      { id: "nvidia/nemotron-3-super-120b-a12b", name: "Nemotron 3 Super 120B", note: "Fast and strong" },
      { id: "qwen/qwen3-next-80b-a3b-instruct", name: "Qwen3 Next 80B", note: "Fast, good at structured answers" },
      { id: "openai/gpt-oss-120b", name: "GPT-OSS 120B", note: "OpenAI's open model" },
      { id: "mistralai/mistral-large-4-1t-a52b", name: "Mistral Large 4", note: "Reasoning, function calling and structured outputs" },
      { id: "meta/llama-3.3-70b-instruct", name: "Llama 3.3 70B", note: "Reliable all-rounder" },
    ],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    family: "Claude",
    kind: "anthropic",
    search: true,
    keyPrefix: "sk-ant-",
    keyExample: "sk-ant-…",
    console: "console.anthropic.com",
    consoleUrl: "https://console.anthropic.com/settings/keys",
    steps: ["Sign in at console.anthropic.com (separate from a claude.ai subscription).", "Add credits under Billing; consider a monthly spend limit.", "Create a key under API keys and paste it here."],
    models: ANTHROPIC_MODELS,
  },
  {
    id: "openai",
    name: "OpenAI",
    family: "GPT",
    kind: "compat",
    base: "https://api.openai.com/v1",
    json: "schema", // structured outputs: the answer is held to the schema
    temperature: true, // its older chat models; the reasoning ones refuse it (see _reasoning)
    tokensField: "max_completion_tokens",
    maxOut: 32000,
    search: true, // the Responses API's web search tool
    keyPrefix: "sk-",
    keyExample: "sk-…",
    console: "platform.openai.com",
    consoleUrl: "https://platform.openai.com/api-keys",
    steps: ["Sign in at platform.openai.com (separate from a ChatGPT subscription).", "Add credits under Billing and set a usage limit.", "Create a secret key under API keys and paste it here."],
    models: [
      { id: "gpt-5.6-sol", name: "GPT-5.6 Sol", note: "OpenAI's recommended production model" },
      { id: "gpt-5.6-terra", name: "GPT-5.6 Terra", note: "Balance of depth and price" },
      { id: "gpt-5.6-luna", name: "GPT-5.6 Luna", note: "Fast and cheap" },
    ],
  },
  {
    id: "gemini",
    name: "Google Gemini",
    family: "Gemini",
    kind: "gemini",
    base: "https://generativelanguage.googleapis.com/v1beta",
    maxOut: 65536,
    search: true, // grounding with Google Search
    keyPrefix: "",
    keyExample: "AIza…",
    console: "aistudio.google.com",
    consoleUrl: "https://aistudio.google.com/apikey",
    steps: ["Sign in at aistudio.google.com with a Google account.", "Choose Get API key and create one (a free tier exists, with low limits; paid use needs billing on the Google Cloud project).", "Paste the key here."],
    models: [
      { id: "gemini-pro-latest", name: "Gemini Pro (latest)", note: "Google's alias for the newest Pro model" },
      { id: "gemini-flash-latest", name: "Gemini Flash (latest)", note: "Fast; Google's alias for the newest Flash" },
      { id: "gemini-flash-lite-latest", name: "Gemini Flash-Lite (latest)", note: "Cheapest" },
    ],
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    family: "DeepSeek",
    kind: "compat",
    base: "https://api.deepseek.com",
    json: "object", // JSON mode: valid JSON, with the schema given in the prompt
    temperature: true,
    tokensField: "max_tokens",
    maxOut: 8000,
    search: false,
    keyPrefix: "sk-",
    keyExample: "sk-…",
    console: "platform.deepseek.com",
    consoleUrl: "https://platform.deepseek.com/api_keys",
    steps: ["Sign in at platform.deepseek.com.", "Top up the balance (pay-as-you-go).", "Create a key under API keys and paste it here."],
    models: [
      { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", note: "Deeper reasoning" },
      { id: "deepseek-v4-flash", name: "DeepSeek V4 Flash", note: "Fast and very cheap" },
    ],
  },
  {
    id: "moonshot",
    name: "Moonshot AI",
    family: "Kimi",
    kind: "compat",
    base: "https://api.moonshot.ai/v1",
    json: "object",
    tokensField: "max_tokens",
    maxOut: 16000,
    search: false,
    keyPrefix: "sk-",
    keyExample: "sk-…",
    console: "platform.kimi.ai",
    consoleUrl: "https://platform.kimi.ai/console/api-keys",
    steps: ["Sign in at platform.kimi.ai (Moonshot AI's developer platform).", "Recharge the balance.", "Create a key under API keys and paste it here."],
    models: [{ id: "kimi-k3", name: "Kimi K3", note: "Moonshot's flagship" }],
  },
];

const BY_ID = new Map(PROVIDERS.map((p) => [p.id, p]));
const providerOf = /** @param {string} [id] */ (id) => BY_ID.get(id) || null;
/** Can this model look at a picture? Claude, GPT and Gemini can; of NVIDIA's hosted models only the vision ones (by name). */
const VISION_NAME = /(vision|\bvl\b|-vl-|multimodal|pixtral|llava|vila|neva|paligemma|gemma-3|kosmos|fuyu|llama-3\.2-(11|90)b)/i;
const canSee = (/** @type {string} */ providerId, /** @type {string} */ model) => ["anthropic", "openai", "gemini"].includes(providerId) || (providerId === "nvidia" && VISION_NAME.test(String(model || "")));

/** A company whose models cost nothing to use (NVIDIA's hosted ones). */
const isFree = (/** @type {string} */ id) => Boolean(providerOf(id) && providerOf(id).free);
/** The hosts of the free companies: a request to one of them spends no credit. */
const FREE_HOSTS = new Set(PROVIDERS.filter((p) => p.free).map((p) => new URL(p.base).host));
const DEFAULT_PROVIDER = "anthropic";
const SEARCH_ORDER = ["anthropic", "openai", "gemini"];

/** Plain checks on a pasted key; the company is the real judge (Test). */
function checkKey(/** @type {string} */ providerId, /** @type {string} */ key) {
  const p = providerOf(providerId);
  if (!p) throw new AiError("Unknown AI company.", "invalid", 400);
  const an = (/** @type {string} */ name) => `${/^[AEIO]/.test(name) ? "an" : "a"} ${name}`; // "an OpenAI", "an Anthropic"
  if (!/^[A-Za-z0-9_\-.]{20,400}$/.test(key)) throw new AiError(`That does not look like ${an(p.name)} API key.`, "invalid", 400);
  const looks = key.startsWith("sk-ant-") ? "anthropic" : key.startsWith("AIza") ? "gemini" : key.startsWith("nvapi-") ? "nvidia" : null;
  if (looks && looks !== p.id) throw new AiError(`That looks like ${an(providerOf(looks).name)} key, not ${an(p.name)} one. Pick ${providerOf(looks).name} as the company, or paste the ${p.name} key.`, "invalid", 400);
  if (p.id === "anthropic") {
    if (key.startsWith("sk-ant-admin")) throw new AiError("That is an Admin API key. Create a normal API key in the Anthropic Console (API keys) and use that.", "invalid", 400);
    if (!/^sk-ant-[A-Za-z0-9_-]{16,300}$/.test(key)) throw new AiError("That does not look like an Anthropic API key. It should start with \"sk-ant-\".", "invalid", 400);
  }
  if (p.keyPrefix && !key.startsWith(p.keyPrefix)) throw new AiError(`That does not look like ${an(p.name)} API key. It should start with "${p.keyPrefix}".`, "invalid", 400);
  return key;
}

/* ------------------------------------------------------------ helpers */

const sleepless = (/** @type {number} */ ms) => (typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);

/** The JSON instruction for companies without schema-held answers. */
const schemaNote = (/** @type {Schema} */ schema) =>
  `\n\nAnswer with one JSON object and nothing else — no prose before or after it, no code fence. It must match this JSON Schema exactly (every required key present, no extra keys):\n${JSON.stringify(schema)}`;

/** Read a JSON object out of a model's text, forgiving thinking tags and code fences. */
function readJson(/** @type {string} */ text) {
  let t = String(text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    const d = JSON.parse(t.slice(a, b + 1));
    return d && typeof d === "object" && !Array.isArray(d) ? d : null;
  } catch (_) {
    return null;
  }
}

/** One HTTP failure, in words a person can act on. */
function httpError(/** @type {ProviderOfOut} */ p, /** @type {number} */ status, /** @type {string} */ detail) {
  const said = detail ? ` (${String(detail).slice(0, 200)})` : "";
  if (status === 401) return new AiError(`${p.name} rejected the API key. Check it in the AI settings.`, "bad_key", 401);
  if (status === 402) return new AiError(`${p.name} says the account has no credit left. Top it up in ${p.console}.`, "no_credit", 402);
  if (status === 403) return new AiError(`This ${p.name} key is not allowed to use the selected model${said}. Pick another model or check the key.`, "forbidden", 403);
  if (status === 404) return new AiError(`${p.name} does not know the selected model${said}. Press “Refresh models” and pick one from the list.`, "bad_model", 400);
  if (status === 429) return new AiError(`${p.name}'s rate limit or quota was reached${said}. Wait a minute and try again.`, "rate_limited", 429);
  if (status === 400 || status === 422) return new AiError(`${p.name} did not accept the request${said}.`, "bad_request", 400);
  return new AiError(`${p.name} returned an error (${status || "unknown"}). Try again shortly.`, "upstream", 502);
}

async function call(/** @type {ProviderOfOut} */ p, /** @type {(url: string, init: Init) => Promise<Promise<unknown>>} */ fetchImpl, /** @type {string} */ url, /** @type {{ method?: string, headers?: AuthOut, body?: Body, timeoutMs?: number }} */ { method = "POST", headers = {}, body, timeoutMs = 240000 } = {}) {
  let res;
  try {
    res = await (fetchImpl || globalThis.fetch)(url, {
      method,
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: sleepless(timeoutMs),
    });
  } catch (err) {
    if (err instanceof AiError) throw err; // AI credit protection's refusal is its own message, not "could not reach"
    if (err && (err.name === "TimeoutError" || err.name === "AbortError")) throw new AiError(`${p.name} did not answer in time. Try again.`, "timeout", 504);
    throw new AiError(`Could not reach ${p.name}. Check the server's internet connection.`, "unreachable", 502);
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (_) {
    json = null;
  }
  if (!res.ok) {
    const e = json && (json.error || json);
    const detail = e ? (typeof e === "string" ? e : e.message || e.detail || e.status || "") : "";
    throw httpError(p, res.status, detail);
  }
  if (!json) throw new AiError(`${p.name} sent an answer that could not be read.`, "bad_output", 502);
  return json;
}

// models that answered "temperature is not supported" (asked once each; a restart asks again)
/** @type {Set<string>} */ const FIXED_TEMPERATURE = new Set();
const effortOf = (/** @type {string} */ e) => (e === "low" ? "low" : e === "medium" ? "medium" : "high");

/* ------------------------------------------------ OpenAI-style chat APIs */

/** An answer that cannot be used was still paid for: its usage goes with the error, so that the day's limit counts it (31 Dec 2026). */
const paid = (/** @type {UsageOut} */ usage, /** @type {(string | number)[]} */ ...a) => Object.assign(new AiError(...a), { usage });

class CompatClient {
  constructor(/** @type {{ provider: ProviderOfOut, apiKey: string, model: string, fetchImpl: (url: string, init: Init) => Promise<Promise<unknown>>, timeoutMs?: number }} */ { provider, apiKey, model, fetchImpl, timeoutMs }) {
    this.p = provider;
    this.key = apiKey;
    this.model = model;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs; // undefined: the default (four minutes); a shorter deadline for the ensemble's analysts
  }

  _auth() {
    return { authorization: `Bearer ${this.key}` };
  }

  _reasoning() {
    // only OpenAI's reasoning models take an effort setting; others reject it
    return this.p.id === "openai" && /^(o\d|gpt-5|gpt-6)/.test(this.model);
  }

  async _chat(/** @type {ChatArgs} */ { system, user, maxTokens, effort, format, images, temperature }) {
    const pics = Array.isArray(images) ? images.filter((i) => i && i.data && i.mediaType) : [];
    const body = {
      model: this.model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: pics.length ? [{ type: "text", text: user }, ...pics.map((i) => ({ type: "image_url", image_url: { url: `data:${i.mediaType};base64,${i.data}` } }))] : user },
      ],
      [this.p.tokensField || "max_tokens"]: Math.min(maxTokens, this.p.maxOut || maxTokens),
    };
    if (format) body.response_format = format;
    if (effort && this._reasoning()) body.reasoning_effort = effortOf(effort);
    const send = () => call(this.p, this.fetch, `${this.p.base}/chat/completions`, { headers: this._auth(), body, timeoutMs: this.timeoutMs });
    if (typeof temperature !== "number" || !this.p.temperature || this._reasoning() || FIXED_TEMPERATURE.has(this.model)) return send();
    body.temperature = temperature;
    try {
      return await send();
    } catch (err) {
      // one of the hosted models that keeps its own: asked again without, and remembered
      if (err.code !== "bad_request" || !/temperature/i.test(err.message)) throw err;
      FIXED_TEMPERATURE.add(this.model);
      delete body.temperature;
      return send();
    }
  }

  async ask(/** @type {{ system: string, user: string, schema: Schema, maxTokens?: number, effort?: string, images?: { mediaType: string, data: string }[], temperature?: number }} */ { system, user, schema, maxTokens = 16000, effort = "high", images, temperature }) {
    let r;
    if (this.p.json === "schema") {
      try {
        r = await this._chat({ system, user, maxTokens, effort, images, temperature, format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema } } });
      } catch (err) {
        // an older model without schema-held answers: fall back to plain JSON mode
        if (err.code !== "bad_request") throw err;
        r = await this._chat({ system: system + schemaNote(schema), user, maxTokens, effort, images, temperature, format: { type: "json_object" } });
      }
    } else {
      try {
        r = await this._chat({ system: system + schemaNote(schema), user, maxTokens, effort, images, temperature, format: this.p.json === "object" ? { type: "json_object" } : undefined });
      } catch (err) {
        // a model that does not take JSON mode (some of the hosted ones): the schema is in the prompt, so ask again without it
        if (this.p.json !== "object" || err.code !== "bad_request") throw err;
        r = await this._chat({ system: system + schemaNote(schema), user, maxTokens, effort, images, temperature });
      }
    }
    const choice = (r.choices || [])[0] || {};
    /** @type {Partial<NonNullable<typeof choice.message>>} */ const msg = choice.message || {};
    if (msg.refusal) throw paid(this._usage(r.usage), `The model declined this request (${String(msg.refusal).slice(0, 160)}). Nothing was produced.`, "refused", 422);
    if (choice.finish_reason === "length") throw paid(this._usage(r.usage), "The answer was cut off before it finished. Try again, or pick a model with a longer answer limit.", "truncated", 502);
    if (choice.finish_reason === "content_filter") throw paid(this._usage(r.usage), "The company's content filter stopped this answer. Nothing was produced.", "refused", 422);
    const data = readJson(typeof msg.content === "string" ? msg.content : Array.isArray(msg.content) ? msg.content.map((c) => c.text || "").join("") : "");
    if (!data) throw paid(this._usage(r.usage), "The model's answer was not in the expected format. Try again, or pick a stronger model.", "bad_output", 502);
    return { data, usage: this._usage(r.usage), model: this.model, servedBy: r.model || this.model };
  }

  /**
   * One round of a tool-using conversation (Chat Trade, 5 Dec 2026): the same contract as AiClient.turn() in client.js, in the
   * Chat Completions shape with strict functions. One call per round (parallel calls are off, since strict schemas are not
   * promised for parallel calls). OpenAI only: the other companies on this API are not trusted with tool calls that end in a
   * card for real money.
   */
  async turn(/** @type {TurnArgs} */ { system, transcript, tools, maxTokens = 4000, effort = "medium" }) {
    if (this.p.id !== "openai") throw new AiError(`${this.p.name}'s models are not used for chat trading. Pick Anthropic or OpenAI for it.`, "no_tools", 409);
    const messages = [{ role: "system", content: system }];
    for (const e of transcript || []) {
      if (!e) continue;
      if (e.role === "user") messages.push({ role: "user", content: String(e.text || "") });
      else if (e.role === "assistant") {
        const calls = (e.calls || []).map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input === undefined ? {} : c.input) } }));
        messages.push({ role: "assistant", content: e.text ? String(e.text) : calls.length ? null : "…", ...(calls.length ? { tool_calls: calls } : {}) });
      } else if (e.role === "tool") {
        for (const r of e.results || []) messages.push({ role: "tool", tool_call_id: r.id, content: String(r.content || "") });
      }
    }
    const body = {
      model: this.model,
      messages,
      tools: (tools || []).map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.schema, strict: true } })),
      tool_choice: "auto",
      parallel_tool_calls: false,
      [this.p.tokensField || "max_tokens"]: Math.min(maxTokens, this.p.maxOut || maxTokens),
    };
    if (effort && this._reasoning()) body.reasoning_effort = effortOf(effort);
    const r = await call(this.p, this.fetch, `${this.p.base}/chat/completions`, { headers: this._auth(), body, timeoutMs: this.timeoutMs });
    const choice = (r.choices || [])[0] || {};
    /** @type {Partial<NonNullable<typeof choice.message>>} */ const msg = choice.message || {};
    if (msg.refusal) throw paid(this._usage(r.usage), `The model declined this request (${String(msg.refusal).slice(0, 160)}). Nothing was done.`, "refused", 422);
    if (choice.finish_reason === "length") throw paid(this._usage(r.usage), "The model's answer was cut off before it finished. Nothing was done.", "truncated", 502);
    if (choice.finish_reason === "content_filter") throw paid(this._usage(r.usage), "The company's content filter stopped this answer. Nothing was done.", "refused", 422);
    /** @type {{ id: string, name: string, input: Input }[]} */ const calls = [];
    for (const c of msg.tool_calls || []) {
      if (!c || c.type !== "function" || !c.function) continue;
      let input;
      try {
        input = JSON.parse(c.function.arguments || "{}");
      } catch (_) {
        input = { __unreadable: String(c.function.arguments || "").slice(0, 200) }; // answered as an error by the caller, never acted on
      }
      calls.push({ id: String(c.id || ""), name: String(c.function.name || ""), input });
    }
    const text = typeof msg.content === "string" ? msg.content.trim() : "";
    return { stop: calls.length ? "tools" : "text", text, calls, raw: null, provider: this.p.id, usage: this._usage(r.usage), model: this.model, servedBy: r.model || this.model };
  }

  _usage(/** @type {CallUsage} */ u = {}) {
    u = u || {};
    const cached = (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || u.prompt_cache_hit_tokens || 0;
    return { inputTokens: u.prompt_tokens || u.input_tokens || 0, outputTokens: u.completion_tokens || u.output_tokens || 0, cacheReadTokens: cached };
  }

  /** OpenAI only: the Responses API with its web search tool. */
  async search(/** @type {{ system: string, user: string, maxTokens?: number, effort?: string }} */ { system, user, maxTokens = 8000, effort = "medium" }) {
    if (!this.p.search) throw new AiError(`${this.p.name} has no web search in its API.`, "no_search", 409);
    const body = { model: this.model, instructions: system, input: user, tools: [{ type: "web_search" }], max_output_tokens: Math.min(maxTokens + 8000, this.p.maxOut || 32000) };
    if (this._reasoning()) body.reasoning = { effort: effortOf(effort) };
    const r = await call(this.p, this.fetch, `${this.p.base}/responses`, { headers: this._auth(), body, timeoutMs: this.timeoutMs });
    /** @type {Map<string, { url: string, title: string, cited: boolean }>} */ const sources = new Map();
    let text = "";
    let searches = 0;
    for (const item of r.output || []) {
      if (item.type === "web_search_call") searches += 1;
      if (item.type !== "message") continue;
      for (const c of item.content || []) {
        if (c.type === "refusal") throw paid(this._usage(r.usage), "The model declined this request. Nothing was produced.", "refused", 422);
        if (c.type !== "output_text") continue;
        text += c.text || "";
        for (const a of c.annotations || []) if (a.type === "url_citation" && a.url && !sources.has(a.url)) sources.set(a.url, { url: a.url, title: a.title || a.url, cited: true });
      }
    }
    text = text.trim();
    if (r.status === "incomplete" && !text) throw paid(this._usage(r.usage), "The search did not finish. Try again.", "truncated", 504);
    if (!text) throw paid(this._usage(r.usage), "The model returned no answer.", "search_failed", 502);
    const u = this._usage(r.usage);
    return { text, sources: [...sources.values()].slice(0, 12), searchErrors: [], usage: { ...u, searches }, model: this.model };
  }

  async ping() {
    const r = await this._chat({ system: "Reply with the single word: ok", user: "ok?", maxTokens: this._reasoning() ? 400 : 16, effort: "low" });
    return { ok: true, model: r.model || this.model, usage: this._usage(r.usage) };
  }

  async listModels() {
    const r = await call(this.p, this.fetch, `${this.p.base}/models`, { method: "GET", headers: this._auth(), timeoutMs: 30000 });
    const ids = (Array.isArray(r.data) ? r.data : []).map((/** @type {CallDataRow} */ m) => m && m.id).filter((/** @type {string} */ id) => typeof id === "string");
    return pickChatModels(this.p.id, ids).map((id) => ({ id, name: id }));
  }
}

/** Keep the models that can hold a conversation; drop speech, images, embeddings and the like. */
function pickChatModels(/** @type {string} */ providerId, /** @type {string[]} */ ids) {
  const drop =
    providerId === "openai"
      ? /(audio|realtime|tts|transcribe|whisper|dall-e|image|embedding|moderation|search-preview|davinci|babbage|instruct|sora|computer-use)/i
      : providerId === "nvidia"
      ? /(embed|vision|image|audio|tts|rerank|guard|safety|reward|retriev|parse|clip|riva|translate|pii|topic-control|-vl\b|vlm|video|speech|asr|diffusion|flux|stable|cosmos|bge|molmim|genmol|fuyu|neva|kosmos|paligemma|deplot|sdxl|thinking)/i
      : /(embed|vision|image|audio|tts)/i;
  const keep = providerId === "openai" ? /^(gpt|o\d|chatgpt)/i : /./;
  const out = [...new Set(ids)].filter((id) => keep.test(id) && !drop.test(id));
  // newest-looking names first
  return out.sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
}

/* ------------------------------------------------------- Google Gemini */

class GeminiClient {
  constructor(/** @type {{ provider: ProviderOfOut, apiKey: string, model: string, fetchImpl: (url: string, init: Init) => Promise<Promise<unknown>>, timeoutMs?: number }} */ { provider, apiKey, model, fetchImpl, timeoutMs }) {
    this.p = provider;
    this.key = apiKey;
    this.model = model;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs; // undefined: the default (four minutes); a shorter deadline for the ensemble's analysts
  }

  _url(/** @type {string} */ path) {
    return `${this.p.base}/${path}`;
  }

  async _generate(/** @type {Body2} */ body) {
    return call(this.p, this.fetch, this._url(`models/${encodeURIComponent(this.model)}:generateContent`), { headers: { "x-goog-api-key": this.key }, body, timeoutMs: this.timeoutMs });
  }

  _read(/** @type {CallOut} */ r) {
    if (r.promptFeedback && r.promptFeedback.blockReason) throw paid(this._usage(r.usageMetadata), `Gemini blocked this request (${r.promptFeedback.blockReason}). Nothing was produced.`, "refused", 422);
    const c = (r.candidates || [])[0] || {};
    if (c.finishReason === "SAFETY" || c.finishReason === "PROHIBITED_CONTENT" || c.finishReason === "BLOCKLIST") throw paid(this._usage(r.usageMetadata), "Gemini's safety filter stopped this answer. Nothing was produced.", "refused", 422);
    const text = ((c.content && c.content.parts) || [])
      .filter((/** @type {{ text: string, thought?: boolean }} */ x) => !x.thought && typeof x.text === "string")
      .map((/** @type {{ text: string }} */ x) => x.text)
      .join("");
    return { c, text };
  }

  _usage(/** @type {{ promptTokenCount?: number, candidatesTokenCount?: number, thoughtsTokenCount?: number }} */ u = {}) {
    u = u || {};
    return { inputTokens: u.promptTokenCount || 0, outputTokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0), cacheReadTokens: u.cachedContentTokenCount || 0 };
  }

  async ask(/** @type {{ system: string, user: string, schema: Schema, maxTokens?: number, images: unknown }} */ { system, user, schema, maxTokens = 16000, images }) {
    const pics = Array.isArray(images) ? images.filter((i) => i && i.data && i.mediaType) : [];
    const r = await this._generate({
      systemInstruction: { parts: [{ text: system + schemaNote(schema) }] },
      contents: [{ role: "user", parts: [{ text: user }, ...pics.map((i) => ({ inlineData: { mimeType: i.mediaType, data: i.data } }))] }],
      // thinking counts against the limit on current models, so leave it room
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: Math.min(this.p.maxOut, maxTokens + 8192) },
    });
    const { c, text } = this._read(r);
    if (c.finishReason === "MAX_TOKENS") throw paid(this._usage(r.usageMetadata), "The answer was cut off before it finished. Try again.", "truncated", 502);
    const data = readJson(text);
    if (!data) throw paid(this._usage(r.usageMetadata), "The model's answer was not in the expected format. Try again.", "bad_output", 502);
    return { data, usage: this._usage(r.usageMetadata), model: this.model, servedBy: r.modelVersion || this.model };
  }

  async search(/** @type {{ system: string, user: string, maxTokens?: number }} */ { system, user, maxTokens = 8000 }) {
    const r = await this._generate({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      tools: [{ google_search: {} }],
      generationConfig: { maxOutputTokens: Math.min(this.p.maxOut, maxTokens + 8192) },
    });
    const { c, text } = this._read(r);
    /** @type {Partial<NonNullable<typeof c.groundingMetadata>>} */ const g = c.groundingMetadata || {};
    /** @type {Map<string, { url: string, title: string, cited: boolean }>} */ const sources = new Map();
    for (const ch of g.groundingChunks || []) if (ch && ch.web && ch.web.uri && !sources.has(ch.web.uri)) sources.set(ch.web.uri, { url: ch.web.uri, title: ch.web.title || ch.web.uri, cited: true });
    if (!text.trim()) throw paid(this._usage(r.usageMetadata), "The model returned no answer.", "search_failed", 502);
    return { text: text.trim(), sources: [...sources.values()].slice(0, 12), searchErrors: [], usage: { ...this._usage(r.usageMetadata), searches: (g.webSearchQueries || []).length }, model: this.model };
  }

  async ping() {
    const r = await this._generate({ contents: [{ role: "user", parts: [{ text: "Reply with the single word: ok" }] }], generationConfig: { maxOutputTokens: 256 } });
    return { ok: true, model: r.modelVersion || this.model, usage: this._usage(r.usageMetadata) };
  }

  async listModels() {
    const r = await call(this.p, this.fetch, this._url("models?pageSize=1000"), { method: "GET", headers: { "x-goog-api-key": this.key }, timeoutMs: 30000 });
    return (Array.isArray(r.models) ? r.models : [])
      .filter((m) => m && typeof m.name === "string" && (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => ({ id: m.name.replace(/^models\//, ""), name: m.displayName || m.name.replace(/^models\//, "") }))
      .filter((m) => /^gemini/i.test(m.id) && !/(embedding|image|tts|audio|live|robotics|computer-use)/i.test(m.id))
      .sort((/** @type {number} */ a, b) => b.id.localeCompare(a.id, "en", { numeric: true }));
  }
}

/* ------------------------------------------------------- Anthropic list */

async function anthropicModels(/** @type {unknown} */ client) {
  const out = [];
  for await (const m of client.client.models.list({ limit: 100 })) {
    if (m && m.id) out.push({ id: m.id, name: m.display_name || m.id });
    if (out.length >= 200) break;
  }
  return out;
}

/** A client for one company, with one key and one model. */
function makeClient(/** @type {{ providerId: string, apiKey: string, model: string, fetchImpl: (url: string, init: Init) => Promise<Promise<unknown>>, timeoutMs?: number, repair?: boolean }} */ { providerId, apiKey, model, fetchImpl, timeoutMs, repair = true }) {
  const p = providerOf(providerId);
  if (!p) throw new AiError("Unknown AI company.", "invalid", 400);
  if (!apiKey) throw new AiError(`No ${p.name} API key is set.`, "not_configured", 409);
  if (p.kind === "anthropic") {
    const c = new AiClient({ apiKey, model, fetchImpl, timeoutMs });
    c.provider = p.id;
    c.listModels = () =>
      anthropicModels(c).catch((err) => {
        throw err instanceof AiError ? err : new AiError(`Could not read Anthropic's model list: ${err.message}`, "upstream", 502);
      });
    return c;
  }
  const c = p.kind === "gemini" ? new GeminiClient({ provider: p, apiKey, model, fetchImpl, timeoutMs }) : new CompatClient({ provider: p, apiKey, model, fetchImpl, timeoutMs });
  c.provider = p.id;
  // Anthropic holds answers to the schema itself; every other company's answer is checked against
  // the same schema here (contract.js), so all models meet one contract
  return enforce(c, { held: false, AiError, repair });
}

module.exports = { PROVIDERS, COMPANY_ORDER, FREE_PREFERENCE, FREE_HOSTS, isFree, canSee, providerOf, DEFAULT_PROVIDER, SEARCH_ORDER, checkKey, makeClient, readJson, pickChatModels };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../chattrade/tools").ObjOut} ObjOut */
/** @typedef {import("./ensemble").SideOut} SideOut */
/** @typedef {NonNullable<ReturnType<typeof readJson>>} ReadJsonOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof readJson>>["answers"]>[number]} ReadJsonAnswer */
/** @typedef {NonNullable<ReturnType<CompatClient["_usage"]>> & { searches?: number, prompt_tokens?: number, completion_tokens?: number, input_tokens?: number, output_tokens?: number }} UsageOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof readJson>>["plans"]>[number]} ReadJsonPlan */
/** @typedef {{ type: string, required?: string[], properties: Properties, additionalProperties?: boolean }} Schema */
/** @typedef {{ introduction?: { type: string, description: string }, basics?: { type: string, items: { type: string }, description: string }, sections?: Sections, examples?: { type: string, items: Items, description: string }, summary?: { type: string, items?: { type: string }, description: string }, terms?: Terms, tables?: { type: string, items: Items2, description: string }, bullish?: { type: string, items: { type: string }, description: string }, bearish?: { type: string, items: { type: string }, description: string }, limitations?: { type: string, items: { type: string }, description: string }, facts?: { type: string, items: { type: string }, description: string }, interpretations?: { type: string, items: { type: string }, description: string }, assumptions?: { type: string, items: { type: string }, description: string }, misconceptions?: Misconceptions, applications?: { type: string, items: { type: string }, description: string }, questions?: Questions, mood?: { type: string, enum?: string[] }, n?: { anyOf: { type: string }[] }, list?: { type: string, items: { type: string } }, stance?: { type: string, enum: string[], description: string }, confidence?: { type: string, enum: string[], description: string }, evidence?: { type: string, items: { type: string }, description: string }, plans?: { type: string, description: string, items: Schema }, risks?: { type: string, items: { type: string }, description: string }, would_change_my_mind?: { type: string, items: { type: string }, description: string }, skills_used?: { type: string, items: { type: string }, description: string }, a?: { type: string }, title?: { type: string, description: string }, text?: { type: string, description: string }, scopes?: { type: string, items: { type: string }, description: string }, conflicts?: { type: string, items: { type: string } }, rationale?: { type: string }, bias?: { type: string, enum: string[], description: string }, expected_low?: { type: string, description: string }, expected_high?: { type: string, description: string }, long?: SideOut, short?: SideOut, key_levels?: { type: string, items: { type: string }, description: string }, reasons?: { type: string, items: { type: string }, description: string }, change_my_mind?: { type: string, items: { type: string }, description: string } }} Properties */
/** @typedef {{ number: { type: string, description: string }, explanation: { type: string, description: string }, comparison: { type: string, description: string }, why: { type: string, description: string }, example: { type: string, description: string } }} Properties2 */
/** @typedef {{ type: string, items: { type: string, required: string[], properties: Properties2 }, description: string }} Sections */
/** @typedef {{ type: string, required: string[], properties: { title: object, story: object, takeaway: object } }} Items */
/** @typedef {{ term: { type: string, description: string }, full_form: { type: string, description: string }, simple_meaning: { type: string, description: string }, how_it_works: { type: string, description: string }, example: { type: string, description: string }, how_to_interpret: { type: string, description: string }, bullish_bearish: { type: string, description: string }, common_mistakes: { type: string, description: string }, related: { type: string, items: object, description: string } }} Properties3 */
/** @typedef {{ type: string, items: { type: string, required: string[], properties: Properties3 }, description: string }} Terms */
/** @typedef {{ type: string, required: string[], properties: { title: object, columns: object, rows: object } }} Items2 */
/** @typedef {{ type: string, items: { type: string, required: string[], properties: { myth: object, truth: object } }, description: string }} Misconceptions */
/** @typedef {{ question: { type: string, description: string }, answer: { type: string, description: string }, options?: { type: string, items: object, description: string }, explanation?: { type: string, description: string }, chapter?: { type: string, description: string } }} Properties4 */
/** @typedef {{ type: string, items: { type: string, required: string[], properties: Properties4 }, description: string }} Questions */
/** @typedef {NonNullable<ReturnType<typeof providerOf>>} ProviderOfOut */
/** @typedef {{ method: string, headers: Record<string, string> | Headers, body?: string, signal: AbortSignal }} Init */
/** @typedef {NonNullable<ReturnType<CompatClient["_auth"]>>} AuthOut */
/** @typedef {{ model?: string, messages?: Message[], max_tokens?: number, response_format?: { type: string, json_schema?: { name: string, strict: boolean, schema: Schema } }, max_completion_tokens?: number, reasoning_effort?: string, instructions?: string, input?: string, tools?: { type?: string, google_search?: Record<string, never>, function?: FunctionT }[], max_output_tokens?: number, reasoning?: { effort: string }, systemInstruction?: { parts: { text: string }[] }, contents?: { role: string, parts: object[] }[], generationConfig?: { responseMimeType?: string, maxOutputTokens: number }, temperature?: number, tool_choice?: string, parallel_tool_calls?: boolean }} Body */
/** @typedef {{ role: string, content: string | { type: string, text?: string, image_url?: object }[] | null, tool_calls?: { id: string, type: string, function: object }[], tool_call_id?: string }} Message */
/** @typedef {{ name: string, description: string, parameters: ObjOut, strict: boolean }} FunctionT */
/** @typedef {{ system: string, user: string, maxTokens: number, effort: string, format?: { type: string, json_schema?: { name: string, strict: boolean, schema: Schema } }, images?: { mediaType: string, data: string }[], temperature?: number }} ChatArgs */
/** @typedef {{ role: string, text?: string, provider?: string, calls?: { id: string, name: string, input: Record<string, never> }[], results?: { id: string, content: string }[] }} TranscriptRow */
/** @typedef {{ system: string, transcript: TranscriptRow[], tools: { name: string, description: string, schema: ObjOut }[], maxTokens?: number, effort?: string }} TurnArgs */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<typeof call>>>["usage"]>} CallUsage */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<typeof call>>>["data"]>[number]} CallDataRow */
/** @typedef {{ systemInstruction: { parts: { text: string }[] }, contents: { role: string, parts: object[] }[], generationConfig: { responseMimeType?: string, maxOutputTokens: number }, tools?: { google_search: Record<string, never> }[] }} Body2 */
/** @typedef {NonNullable<Awaited<ReturnType<typeof call>>>} CallOut */
/** @typedef {NonNullable<Awaited<ReturnType<CompatClient["listModels"]>>>[number]} ListModel */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof readJson>>["long"]>} ReadJsonLong */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof readJson>>["short"]>} ReadJsonShort */
/** @typedef {{ symbol?: string, side?: string, purpose?: string, quantity_mode?: string, quantity_value?: number, order_type?: string, price?: number | null, trigger_price?: null, iceberg_legs?: null, stop_loss_trigger?: number | null, inferred_fields?: string[], __unreadable?: string }} Input */
