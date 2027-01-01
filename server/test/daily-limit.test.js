"use strict";
// The day's money limit for paid AI (server/ai/need.js settings, counted and held by server/ai/engine.js). A faked network, a fixed clock.
const test = require("node:test");
const assert = require("node:assert/strict");
const { AiService } = require("../ai/service");
const { NeedGate } = require("../ai/need");
const { countedCost } = require("../ai/prices");
const { DECISION_SYSTEM } = require("../ai/decision");

const quiet = { log() {}, error() {}, warn() {} };
const clone = (/** @type {any} */ x) => JSON.parse(JSON.stringify(x));
const schema = { type: "object", additionalProperties: false, required: ["a"], properties: { a: { type: "string" } } };

function boot({ stored = null } = {}) {
  const kept = stored ? { "ai/need.json": stored } : {};
  const docs = { read: (/** @type {string} */ k, /** @type {any} */ d) => (k in kept ? clone(kept[/** @type {keyof typeof kept} */ (k)]) : d), write: (/** @type {string | number} */ k, /** @type {any} */ v) => (kept[/** @type {keyof typeof kept} */ (k)] = clone(v)), remove: (/** @type {string | number} */ k) => delete kept[/** @type {keyof typeof kept} */ (k)] };
  const clock = { ms: Date.parse("2026-12-30T11:00:00+05:30") };
  const store = {
    data: { settings: /** @type {Record<string, any>} */ ({}) },
    /**
     * @param {(data: { settings: Record<string, any> }) => void} fn
     */
    update(fn) {
      fn(this.data);
    },
  };
  /**
   * @type {string[]}
   */
  const asked = [];
  const usage = { value: { input_tokens: 100000, output_tokens: 80000 } }; // $1.00 on the default model
  const fetchImpl = async (/** @type {any} */ url, /** @type {any} */ init) => {
    const host = new URL(String(url)).host;
    asked.push(host);
    const reply = (/** @type {{ id?: string; type?: string; role?: string; model?: string; stop_reason?: string; content?: { type: string; text: string; }[]; usage: { input_tokens: number; output_tokens: number; } | { prompt_tokens: number; completion_tokens: number; }; choices?: { message: { content: string; }; finish_reason: string; }[]; }} */ o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
    if (/anthropic/.test(host)) return reply({ id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: "end_turn", content: [{ type: "text", text: '{"a":"paid"}' }], usage: usage.value });
    return reply({ choices: [{ message: { content: '{"a":"free"}' }, finish_reason: "stop" }], usage: { prompt_tokens: 100000, completion_tokens: 80000 } });
  };
  const ai = new AiService(/** @type {any} */ ({ dir: "/nonexistent", store, docs, secrets: { encrypt: (/** @type {any} */ x) => `enc:${x}`, decrypt: (/** @type {string | any[]} */ x) => x.slice(4) }, market: {}, fetchImpl, now: () => clock.ms, log: quiet }));
  const gate = new NeedGate({ docs: /** @type {any} */ (docs), spent: () => ai.engine.paidToday(), now: () => clock.ms, log: quiet });
  ai.paidLimit = () => gate.settings().limitUsd;
  ai.setSettings({ provider: "anthropic", apiKey: `sk-ant-${"x".repeat(40)}` });
  asked.length = 0;
  const ask = (/** @type {any} */ feature, /** @type {any} */ user, system = "s") => ai.engine.client({ providerId: "anthropic", apiKey: "TESTONLY", model: "claude-sonnet-5-5" }, { feature }).ask({ system, user, schema, maxTokens: 100 });
  return { ai, gate, clock, asked, ask, usage };
}

test("the default is $5 a day; presses count too; when it is reached the request is refused with what still stands", async () => {
  const { ai, gate, clock, ask, asked } = boot();
  assert.equal(gate.status().limit.usd, 5);
  gate.setSettings({ limitUsd: 3 }, "owner");
  assert.equal(gate.status().limit.usd, 3, "one the owner sets is kept, the old default's figure too");
  await ask("decision", "one");
  await ask("tradeai", "two");
  assert.deepEqual(gate.status().limit, { usd: 3, used: 2, assumed: 0, reached: false });
  await ask("decision", "three");
  assert.equal(gate.status().limit.reached, true);
  await assert.rejects(ask("decision", "four"), (/** @type {Error & { code?: string, status?: number }} */ e) => e.code === "daily_limit" && e.status === 429 && /about \$3\.00 of \$3 used\. The desk's own reading needs no AI and still stands/.test(e.message));
  assert.equal(asked.length, 3, "nothing was sent for the fourth");
  assert.equal((await ask("decision", "one")).cached, true, "an answer already paid for is still served");
  assert.match(gate.may("decision", "SBIN").why, /Today's limit of \$3 for paid AI is reached/);
  // the Kundali page and the course writer are not trading: not stopped, not counted
  await ask("kundali-reading", "chart");
  await ask("academy", "unit");
  assert.equal(ai.engine.paidToday().usd, 3);
  // the owner may raise it, empty it, or wait for tomorrow
  gate.setSettings({ limitUsd: 5 }, "owner");
  await ask("decision", "five");
  gate.setSettings({ limitUsd: null }, "owner");
  assert.equal(gate.settings().limitUsd, null, "emptied by the owner: no limit");
  await ask("decision", "six");
  gate.setSettings({ limitUsd: 1 }, "owner");
  await assert.rejects(ask("decision", "seven"), { code: "daily_limit" });
  clock.ms += 86400000;
  await ask("decision", "seven");
});

test("a free model still answers when the limit is reached, and the answer says why", async () => {
  const { ai, gate, ask, asked } = boot();
  ai.setSettings({ provider: "nvidia", apiKey: `nvapi-${"y".repeat(40)}`, use: false });
  gate.setSettings({ limitUsd: 1 }, "owner");
  await ask("decision", "one");
  asked.length = 0;
  const r = await ai._client().ask({ system: DECISION_SYSTEM, user: "two", schema, maxTokens: 100 });
  assert.equal(r.data.a, "free");
  assert.ok(asked.length === 1 && !/anthropic/.test(asked[0]), asked.join());
  assert.equal(r.note, "Answered by NVIDIA: today's limit for paid AI is reached.");
});

test("a limit nobody chose becomes the new default; a model without a price is counted at the dearest price on file", () => {
  assert.equal(boot(/** @type {any} */ ({ stored: { settings: { on: true, gapMin: 15, limitUsd: null, limitCalls: null } } })).gate.settings().limitUsd, 5);
  assert.equal(boot(/** @type {any} */ ({ stored: { settings: { on: true, gapMin: 15, limitUsd: 3, limitCalls: null } } })).gate.settings().limitUsd, 5, "the old default, saved with the other settings");
  assert.equal(boot(/** @type {any} */ ({ stored: { settings: { on: true, gapMin: 15, limitUsd: 2, limitCalls: null } } })).gate.settings().limitUsd, 2, "one that was chosen stays");
  assert.deepEqual(countedCost({ provider: "openai", model: "unknown", usage: { input: 100000, output: 10000 } }), { usd: 1.5, assumed: true }); // the dearest on file is $10 and $50 a million since the older models got their rows (1 Jan 2027)
  assert.deepEqual(countedCost({ provider: "nvidia", model: "x", usage: { input: 1e6 } }), { usd: 0, assumed: false });
});

test("31 Dec 2026: an answer that was paid for and could not be used counts against the day's limit too", async () => {
  const { ai, gate, asked, usage } = boot();
  gate.setSettings({ limitUsd: 3 }, "owner");
  usage.value = { input_tokens: 100000, output_tokens: 80000 };
  const said = { stop_reason: "max_tokens", text: '{"a":' };
  ai.fetch = async (url) => {
    asked.push(new URL(String(url)).host);
    return new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: said.stop_reason, content: [{ type: "text", text: said.text }], usage: usage.value }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const ask = (/** @type {string} */ user) => ai.engine.client({ providerId: "anthropic", apiKey: "TESTONLY", model: "claude-sonnet-5-5" }, { feature: "decision" }).ask({ system: "s", user, schema, maxTokens: 100 }).then(() => "ok", (e) => e.code);
  assert.equal(await ask("one"), "truncated");
  assert.equal(ai.engine.paidToday().usd, 1);
  Object.assign(said, { stop_reason: "end_turn", text: "no json here" });
  assert.equal(await ask("two"), "bad_output");
  Object.assign(said, { stop_reason: "refusal", text: "" });
  assert.equal(await ask("three"), "refused");
  assert.equal(gate.status().limit.reached, true);
  const n = asked.length;
  assert.equal(await ask("four"), "daily_limit", "it went on for as long as the answers were bad");
  assert.equal(asked.length, n);
});

test("31 Dec 2026: an answer asked for twice and wrong twice carries what both cost", async () => {
  const { enforce } = require("../ai/contract");
  const { AiError } = require("../ai/client");
  const u = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 1 };
  const c = enforce({ ask: async () => ({ data: { b: 1 }, usage: u }) }, { AiError });
  await assert.rejects(c.ask({ system: "s", user: "u", schema }), (/** @type {Error & { code?: string, usage?: any }} */ e) => e.code === "bad_output" && e.usage.inputTokens === 20 && e.usage.outputTokens === 10);
  let n = 0;
  const d = enforce({ ask: async () => { if (n++) throw Object.assign(new AiError("cut", "truncated"), { usage: u }); return { data: { b: 1 }, usage: u }; } }, { AiError });
  await assert.rejects(d.ask({ system: "s", user: "u", schema }), (/** @type {Error & { code?: string, usage?: any }} */ e) => e.code === "truncated" && e.usage.inputTokens === 20);
});
