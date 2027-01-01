"use strict";
// The AI Engine: every feature's model client comes through one door — the owner's brains on the
// way out, a shared lane per key so features using the same models at once wait their turn, and a
// live board of what runs now and today's counts. Fake companies only.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { AiService } = require("../ai/service");
const { Engine } = require("../ai/engine");
const tradeai = require("../ai/tradeai");
const { surely } = require("./helpers/surely");

function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-eng-"));
  const store = { data: { settings: /** @type {Record<string, any>} */ ({}) }, /**
     * @param {(data: { settings: Record<string, any> }) => void} fn
     */
 /**
     * @param {(data: { settings: Record<string, any> }) => void} fn
     */
 update(fn) { fn(this.data); } };
  const ai = new AiService(/** @type {any} */ ({ dir, store, secrets: { encrypt: (/** @type {any} */ x) => `enc:${x}`, decrypt: (/** @type {string | any[]} */ x) => x.slice(4) }, market: { watchlist: () => [] }, fetchImpl: async () => new Response("{}"), now: () => Date.now(), log: { log() {}, error() {} } }));
  return ai;
}

test("one door: the brains of the feature go out with every request, and the board counts it", async () => {
  const ai = boot();
  await ai.brains.save({ title: "Midday", text: "Between 11:30 and 13:30 prefer no trade.", scopes: ["tradeai"] }, "owner");
  /**
   * @type {any[]}
   */
  const seen = [];
  const fake = { provider: "anthropic", model: "claude-sonnet-5-5", ask: async (/** @type {{ system: any; }} */ a) => (seen.push(a.system), { data: { ok: true }, usage: { prompt_tokens: 10, completion_tokens: 4 } }) };
  const c = ai.engine.wrap(fake, { providerId: "anthropic" });
  await c.ask(/** @type {any} */ ({ system: tradeai.SYSTEM, user: "u" }));
  await c.ask(/** @type {any} */ ({ system: "unregistered", user: "u" }));
  assert.match(seen[0], /THE OWNER'S AI BRAINS[\s\S]*Midday/);
  assert.equal(seen[1], "unregistered", "no brains for a request that is not a feature");
  const st = ai.engine.status();
  const row = st.today.features.find((f) => f.id === "tradeai");
  assert.equal(surely(row).calls, 1);
  assert.equal(surely(row).input, 10);
  assert.equal(surely(row).brains, 1);
  assert.equal(st.recent[0].feature, "other");
  assert.equal(st.running.length, 0);
  assert.equal(ai.engine.wrap(c), c, "never wrapped twice");
});

test("shared lanes: features using the same key at once queue instead of flooding the provider", async () => {
  const ai = boot();
  const eng = new Engine(ai);
  let inFlight = 0;
  let peak = 0;
  /**
   * @type {(...args: any[]) => any[]}
   */
  const release = /** @type {any} */ ([]);
  const fake = { provider: "anthropic", model: "claude-sonnet-5-5", ask: () => new Promise((r) => { inFlight += 1; peak = Math.max(peak, inFlight); /** @type {any} */ (release).push(() => { inFlight -= 1; r({ data: {} }); }); }) };
  const c = eng.wrap(fake, { providerId: "anthropic" });
  const all = Array.from({ length: 10 }, (_, i) => c.ask(/** @type {any} */ ({ system: "s", user: `question ${i}` })));
  await new Promise((r) => setImmediate(r));
  assert.equal(peak, 6, "six calls in flight on the default model's key");
  const st = eng.status();
  assert.equal(st.running.filter((x) => x.waiting).length, 4, "the rest wait their turn");
  assert.equal(st.lanes[0].lane, "anthropic");
  assert.equal(st.lanes[0].waiting, 4);
  while (release.length) {
    /** @type {any} */ (release).shift()();
    await new Promise((r) => setImmediate(r));
  }
  await Promise.all(all);
  assert.equal(peak, 6);
  assert.equal(eng.status().lanes[0].busy, 0);
  assert.equal(eng.laneOf("nv-mistral"), "anthropic", "a removed company has no lane of its own");
  assert.equal(eng.laneOf("nvidia"), "nvidia", "the free NVIDIA models have their own, smaller lane (their rate limit is low)");
  assert.equal(eng.limitOf("nvidia"), 3);
});

test("a failed request is counted and still frees its place in the lane", async () => {
  const ai = boot();
  const eng = new Engine(ai);
  const c = eng.wrap({ provider: "openai", model: "x", ask: async () => { throw new Error("down"); } }, { providerId: "openai" });
  await assert.rejects(c.ask(/** @type {any} */ ({ system: tradeai.SYSTEM })), /down/);
  const st = eng.status();
  assert.equal(surely(st.today.features.find((f) => f.id === "tradeai")).failed, 1);
  assert.equal(st.recent[0].error, "down");
  assert.equal(st.lanes[0].busy, 0);
});

test("every AI feature in the service gets its client from the engine", () => {
  const ai = boot();
  ai.setSettings({ provider: "anthropic", apiKey: "sk-ant-api03-TESTONLYtestonlyTESTONLY1234567890abcd" });
  assert.equal(ai._client().__engine, true, "the default model");
  const read = (/** @type {string} */ f) => fs.readFileSync(path.join(__dirname, "..", "ai", f), "utf8");
  // the files that build their own clients build them through the engine
  for (const f of ["ensemble.js", "mixture.js", "brains.js"]) assert.match(read(f), /ai\.engine\.client\(/, f);
  // the rest ask the default model through the mixture's door, never with a client of their own
  for (const f of ["tradeai.js", "social.js", "whatsapp-ai.js"]) {
    assert.match(read(f), /require\("\.\/mixture"\)/, f);
    assert.doesNotMatch(read(f), /makeClient\(/, f);
  }
});

test("no credit spent twice: the identical request within 15 minutes is answered from the cache; Retry (fresh) asks again; two at once share one call", async () => {
  const ai = boot();
  let calls = 0;
  const fake = { provider: "anthropic", model: "claude-sonnet-5-5", ask: async () => {
    calls += 1;
    await new Promise((r) => setImmediate(r));
    return { data: { n: calls }, usage: { input_tokens: 1000, output_tokens: 200 } };
  } };
  const c = ai.engine.wrap(fake, { providerId: "anthropic", model: "claude-sonnet-5-5" });
  const a = await c.ask({ system: "s", user: "the same data", schema: { type: "object" } });
  const b = await c.ask({ system: "s", user: "the same data", schema: { type: "object" } });
  assert.equal(calls, 1, "one paid call");
  assert.deepEqual(b.data, a.data);
  assert.equal(b.cached, true);
  await c.ask({ system: "s", user: "other data", schema: { type: "object" } });
  assert.equal(calls, 2, "different data is a new call");
  const f = await c.ask({ system: "s", user: "the same data", schema: { type: "object" }, fresh: true });
  assert.equal(calls, 3, "fresh asks again");
  assert.equal(f.cached, undefined);
  const [x, y] = await Promise.all([c.ask(/** @type {any} */ ({ system: "s", user: "at once" })), c.ask(/** @type {any} */ ({ system: "s", user: "at once" }))]);
  assert.equal(calls, 4, "two identical requests at the same moment share one call");
  assert.deepEqual(x.data, y.data);
  const st = ai.engine.status();
  assert.equal(st.saved.calls, 1);
  assert.equal(st.saved.input, 1000);
});

/* ---------------------------------------------------------------- 1 Jan 2027: the switch and the day's limit at the moment a request goes out */
test("1 Jan 2027: a request that waited for its turn is asked again about the switch and the day's limit before it goes out", async () => {
  const { Engine } = require("../ai/engine");
  const { AiError } = require("../ai/client");
  let on = true;
  let limit = 5;
  /** @type {any} */ const ai = { now: () => Date.parse("2027-01-04T05:00:00Z"), docs: null, master: { check: () => { if (!on) throw new AiError("The AI switch is OFF.", "ai_off", 409); } }, paidLimit: () => limit };
  const eng = new Engine(ai);
  /** @type {(() => void)[]} */ const gates = [];
  let sent = 0;
  const client = eng.wrap({ model: "claude-opus-5-6", provider: "anthropic", ask: () => new Promise((resolve) => { sent += 1; gates.push(() => resolve({ data: { ok: true }, usage: { inputTokens: 100000, outputTokens: 20000 } })); }) }, { feature: "tradeai", providerId: "anthropic", model: "claude-opus-5-6" });
  const lane = eng.limitOf(eng.laneOf("anthropic"));
  const all = Array.from({ length: lane + 3 }, (_, i) => client.ask({ system: `s${i}`, user: `u${i}`, schema: {}, fresh: true }).then(() => "answered", (/** @type {any} */ e) => e.code));
  await new Promise((r) => setImmediate(r));
  assert.equal(sent, lane, "the lane is full; three wait");
  on = false; // the owner presses OFF while they wait
  gates.splice(0).forEach((go) => go());
  const ended = await Promise.all(all);
  assert.deepEqual([ended.filter((x) => x === "answered").length, ended.filter((x) => x === "ai_off").length, sent], [lane, 3, lane], "none of the three reached the company");

  // eight at once just under the limit: what is being answered counts at the day's average, so they are not all let through
  on = true;
  const used = eng.paidToday();
  assert.ok(used.usd > 0 && used.calls === lane);
  limit = used.usd + 0.01;
  sent = 0;
  const burst = Array.from({ length: lane }, (_, i) => client.ask({ system: `b${i}`, user: `b${i}`, schema: {}, fresh: true }).then(() => "answered", (/** @type {any} */ e) => e.code));
  await new Promise((r) => setImmediate(r));
  assert.equal(sent, 1, "one goes out; the others are refused while it is being answered");
  gates.splice(0).forEach((go) => go());
  const out = await Promise.all(burst);
  assert.equal(out.filter((x) => x === "answered").length, 1);
  assert.ok(eng.paidToday().usd <= limit + used.usd / used.calls + 1e-9, "over by one request at most");
});
