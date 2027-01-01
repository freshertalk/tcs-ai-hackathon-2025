"use strict";
// Who answers the review pages (1 Jan 2027, ai/lead.js): the default model of the AI page on every page, whatever it costs; its
// fallbacks only when it fails; a review starts by itself only where the credit guard lets that model run on its own.

const test = require("node:test");
const assert = require("node:assert/strict");
const { choicesOf, askLead, forMember, mayChoose, mayStart } = require("../ai/lead");
const { PageReview } = require("../page-review");
const { SpendGuard } = require("../ai/spend");

const quiet = /** @type {any} */ ({ log() {} });
const KEYS = ["nvidia", "openai", "anthropic"];

function world({ lead = "openai", fallback = true, auto = false, fails = /** @type {string[]} */ ([]), keys = KEYS } = {}) {
  const guard = new SpendGuard({ docs: null, log: quiet, enforce: true });
  guard.autoAllowed = () => auto;
  const w = { asked: /** @type {string[]} */ ([]), notAsked: false };
  const spec = (/** @type {string} */ p) => ({ provider: p, model: `${p}-a` });
  const ai = /** @type {any} */ ({
    guard,
    _provider: () => lead,
    _key: (/** @type {string} */ p) => (keys.includes(p) ? "k" : ""),
    _modelOf: (/** @type {string} */ p) => `${p}-a`,
    validModel: (/** @type {string} */ p, /** @type {string} */ m) => m.startsWith(p),
    modelsFor: (/** @type {string} */ p) => [{ id: `${p}-a`, name: "A" }, { id: `${p}-b`, name: "B" }],
    modelChain: () => (keys.includes(lead) ? [spec(lead), ...(fallback ? keys.filter((k) => k !== lead).map(spec) : [])] : []),
    _settings: () => ({}),
    engine: {
      client: (/** @type {any} */ c) => ({
        ask: async () => {
          w.asked.push(`${c.providerId}|${c.model}`);
          if (w.notAsked) throw Object.assign(new Error("this was not asked for; no credit was used"), { code: "not_asked", status: 409 });
          if (fails.includes(c.providerId)) throw Object.assign(new Error("busy"), { code: "upstream", status: 503 });
          return { data: { summary: `by ${c.providerId}` }, model: c.model };
        },
      }),
    },
  });
  return { ...w, w, ai };
}
const OPTS = { timeoutMs: 1000, feature: "review-x", tail: "The figures stand." };
const REQ = /** @type {any} */ ({ system: "s", user: "u", schema: {} });

test("the default model is offered first and asked first, though a free company has a key too", async () => {
  const { ai, w } = world();
  const c = choicesOf(ai);
  assert.deepEqual(c.lead, { id: "openai", name: "OpenAI", model: "openai-a", free: false });
  assert.equal(c.companies[0].id, "openai");
  assert.equal(c.companies.length, 3);
  const x = await askLead(ai, OPTS, REQ);
  assert.deepEqual([x.provider, x.company, x.free], ["openai", "OpenAI", false]);
  assert.deepEqual(w.asked, ["openai|openai-a"]);
});

test("the fallbacks only when it fails and the switch is on; a company named is asked alone", async () => {
  const on = world({ fails: ["openai"] });
  assert.equal((await askLead(on.ai, OPTS, REQ)).provider, "nvidia");
  assert.equal(on.w.asked[0], "openai|openai-a");
  const off = world({ fails: ["openai"], fallback: false });
  await assert.rejects(askLead(off.ai, OPTS, REQ), /OpenAI could not answer just now.*The figures stand\./);
  assert.deepEqual(off.w.asked, ["openai|openai-a"]);
  const named = world({ fails: ["anthropic"] });
  await assert.rejects(askLead(named.ai, { ...OPTS, provider: "anthropic", model: "anthropic-b" }, REQ), /Anthropic could not answer/);
  assert.deepEqual(named.w.asked, ["anthropic|anthropic-b"]);
  await assert.rejects(askLead(world({ keys: ["openai"] }).ai, { ...OPTS, provider: "anthropic" }, REQ), { code: "not_configured" });
  await assert.rejects(askLead(world({ keys: [] }).ai, OPTS, REQ), { code: "not_configured" });
});

test("a question the credit guard refuses does not slide to another company", async () => {
  const s = world();
  s.w.notAsked = true;
  await assert.rejects(askLead(s.ai, OPTS, REQ), { code: "not_asked" });
  assert.deepEqual(s.w.asked, ["openai|openai-a"]);
});

test("by itself: a free default model, or a paid one with the owner's switch on, and then not from a member's page", () => {
  const paid = choicesOf(world().ai);
  assert.equal(mayStart(paid, true), false);
  const paidAuto = choicesOf(world({ auto: true }).ai);
  assert.deepEqual([mayStart(paidAuto, true), mayStart(paidAuto, false)], [true, false]);
  const f = world({ lead: "nvidia" });
  f.ai.guard.freeOk = () => true;
  assert.deepEqual([mayStart(choicesOf(f.ai), true), mayStart(choicesOf(f.ai), false)], [true, true]);
  f.ai.guard.freeOk = () => false;
  assert.equal(mayStart(choicesOf(f.ai), true), false, "the owner's switch for the free models is off");
});

test("a member cannot spend the owner's credit through the default model either, and is told so", () => {
  const c = choicesOf(world().ai);
  assert.throws(() => mayChoose(c, "", false), (/** @type {any} */ e) => e.status === 403 && /superadmin/.test(e.message));
  assert.throws(() => mayChoose(c, "openai", false), { code: "forbidden" });
  mayChoose(c, "nvidia", false);
  mayChoose(c, "", true);
  const m = forMember(c);
  assert.equal(m.lead, null);
  assert.deepEqual(m.companies.map((x) => x.id), ["nvidia"]);
});

test("a member's review on a free default model never goes on to a paid fallback when it fails", async () => {
  const s = world({ lead: "nvidia", fails: ["nvidia"] });
  await assert.rejects(askLead(s.ai, { ...OPTS, freeOnly: true }, REQ), /NVIDIA could not answer/);
  assert.deepEqual(s.w.asked, ["nvidia|nvidia-a"]);
});

test("a page with a paid default model: opening it asks nothing; the press is answered by the default model", async () => {
  const s = world();
  const store = new Map();
  const docs = { read: (/** @type {string} */ k, /** @type {any} */ d) => (store.has(k) ? JSON.parse(store.get(k)) : d), write: (/** @type {string} */ k, /** @type {any} */ v) => store.set(k, JSON.stringify(v)) };
  const market = { screenerBoard: async () => ({ index: { name: "x" }, breadth: {}, rows: [{ symbol: "ALPHA", changePct: 2 }] }) };
  const pr = new PageReview({ docs: /** @type {any} */ (docs), ai: s.ai, market: /** @type {any} */ (market), now: () => Date.parse("2026-11-28T05:00:00Z") });
  const v = await pr.view("screener", { index: "nifty50", isOwner: true });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(v.ai.running, false);
  assert.equal(s.w.asked.length, 0);
  await assert.rejects(pr.analyse("screener", { index: "nifty50" }), (/** @type {any} */ e) => e.status === 403);
  const done = await pr.analyse("screener", { index: "nifty50", isOwner: true });
  assert.equal(done.by.company, "OpenAI");
  assert.deepEqual(s.w.asked, ["openai|openai-a"]);
});
