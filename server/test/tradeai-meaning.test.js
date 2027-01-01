"use strict";
// 1 Jan 2027, the owner: no special words. What a question means is read by a model (ai/understand.js) and checked by code; the words
// decide only when they settle it alone, or when the model does not answer. Fake company and market; no network.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { AiService } = require("../ai/service");
const R = require("../ai/route");
const { boot: desk } = require("./chattrade-helpers");
const { surely } = require("./helpers/surely");

const NOW = Date.parse("2026-12-09T11:00:00+05:30");
const FORM = { asks: "", kind: "question", stocks: [], ready: "", readers: [], depth: "normal" };

/** A company that never answers its reading, until the request is given up. */
const SLOW = Symbol("slow");

/** TradeAI with a made company: `read(message)` is the reading, or null for a company that fails. */
function boot(/** @type {(message: string, prompt: string) => any} */ read, /** @type {any} */ extra = {}) {
  /** @type {{ model: string, user: string, system: string }[]} */ const reads = [];
  /** @type {{ model: string, user: string }[]} */ const asks = [];
  const fetchImpl = async (/** @type {any} */ url, /** @type {any} */ init = {}) => {
    const body = init.body ? JSON.parse(init.body) : {};
    if (!String(url).includes("api.anthropic.com")) return new Response("{}", { status: 404 });
    const c = body.messages[0].content;
    const user = typeof c === "string" ? c : c.map((/** @type {any} */ x) => x.text || "").join("");
    let out;
    if (user.startsWith("READY ANSWERS:")) {
      reads.push({ model: body.model, user, system: JSON.stringify(body.system) });
      out = read(user.split("THE MESSAGE:\n")[1], user);
      if (out === SLOW) return new Promise((_, no) => init.signal.addEventListener("abort", () => no(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true }));
      if (!out) return new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "down" } }), { status: 400, headers: { "content-type": "application/json" } });
    } else {
      asks.push({ model: body.model, user });
      out = { answer: "An answer.", datapoints: [], actions: [], forecast: { lean: "n/a", horizon: "", scenarios: [] }, confidence: "medium", followups: [], needs: [] };
    }
    return new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(out) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 500, output_tokens: 100 } }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const list = ["SBIN", "INFY", "BHARTIARTL", "IDEA"];
  const market = { mode: () => "kite", now: () => NOW, watchlist: () => ["SBIN"], instruments: async () => list.map((symbol) => ({ symbol })), context: async () => ({ available: false }), quotes: async (/** @type {string[]} */ s) => ({ quotes: Object.fromEntries(s.map((x) => [x, { last: 800, changePct: 0.5, volume: 1000 }])) }), alerts: () => ({ alerts: [] }), verdict: async () => ({ available: false }), analysis: async () => ({ enoughData: false }) };
  const store = { data: { settings: {} }, update(/** @type {any} */ fn) { fn(this.data); } };
  const ai = new AiService(/** @type {any} */ ({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "vpt-mean-")), store, secrets: { encrypt: (/** @type {string} */ x) => `enc:${x}`, decrypt: (/** @type {string} */ x) => x.slice(4) }, market, fetchImpl, now: () => NOW, log: { log() {}, error() {} } }));
  ai.setSettings(/** @type {any} */ ({ provider: "anthropic", apiKey: "sk-ant-api03-TESTONLYtestonlyTESTONLY1234567890abcd" }));
  ai.tradeai.account = /** @type {any} */ ({ positions: async () => [{ symbol: "INFY", exchange: "NSE", product: "MIS", quantity: 37, average: 1500, last: 1510, pnl: 370 }], funds: async () => ({ equity: { net: 54321, used: 0 } }), history: async () => ({ last30: { days: 0 } }), goal: async () => ({ available: false }), orders: async () => [] });
  /** @type {string[]} */ const touched = [];
  const note = (/** @type {string} */ id) => (/** @type {any} */ x) => {
    touched.push(`${id}:${(x && x.symbol) || (typeof x === "string" ? x : "")}`);
    return { from: id };
  };
  ai.tradeai.desk = /** @type {any} */ ({ guards: note("guards"), trades: note("trades"), practice: note("practice"), history: note("history"), ...extra });
  ai.tradeai.reads = true;
  return { ai, reads, asks, touched };
}

test("the same need said five ways reads the same part of the desk; none of the words is one the code looks for", async () => {
  for (const said of ["am I close to being locked out for the day?", "how much rope do I have left", "aaj aur kitna doob sakta hai mera", "is the brake on", "can the desk still stop me"]) {
    const { ai, reads, asks, touched } = boot(() => ({ ...FORM, asks: "How much of today's loss limit is used, and are the guards locked?", readers: [{ tool: "guards", symbol: "", query: "" }], depth: "brief" }));
    const r = await ai.tradeai.answer(said, { owner: true });
    assert.deepEqual([reads.length, asks.length], [1, 1], said);
    assert.ok(touched.includes("guards:"), said);
    assert.ok(asks[0].user.includes('"guards":{"from":"guards"}'), said);
    assert.ok(asks[0].user.includes(`The trader asks: ${said}`), "the model that answers has their own words");
    assert.equal(surely(r.meta).tier, "fast");
  }
});

test("the reading goes to the quick model of the same company, and holds no amount, price or quantity of the trader's", async () => {
  const { ai, reads, asks } = boot(() => ({ ...FORM, asks: "What should I do with my Infosys short?" }));
  await ai.tradeai.answer("what do I do with this mess", { owner: true, history: /** @type {any} */ ([{ role: "user", text: "hello" }, { role: "assistant", text: "You are up ₹\u2060370 today." }]) });
  assert.match(reads[0].model, /haiku/);
  assert.doesNotMatch(asks[0].model, /haiku/, "the answer is the chosen model's");
  assert.match(reads[0].user, /Stocks the trader holds now: INFY/);
  for (const x of ["37", "370", "54321", "1500", "1510"]) assert.ok(!new RegExp(`\\b${x}\\b`).test(reads[0].user), `${x} was sent`);
});

test("a follow-up is understood from the conversation, a misspelt company is found, and a word that happens to be a symbol is not a stock", async () => {
  const { ai, asks } = boot((message) => (/other one/.test(message) ? { ...FORM, asks: "What is Bharti Airtel's price now?", stocks: ["AIRTEL"], ready: "quote" } : { ...FORM, asks: "Is my idea of waiting good?" }), { resolve: async (/** @type {string} */ n) => (n === "AIRTEL" ? "BHARTIARTL" : "") });
  const r = await ai.tradeai.answer("and the other one?", { owner: true });
  assert.equal(surely(r.meta).tier, "instant");
  assert.deepEqual(surely(r.meta).symbols, ["BHARTIARTL"]);
  assert.equal(asks.length, 0, "the desk's own table answers it");
  const i = await ai.tradeai.answer("IS MY IDEA OF WAITING GOOD", { owner: true });
  assert.ok(!(surely(i.meta).symbols || []).includes("IDEA"), JSON.stringify(surely(i.meta).symbols));
});

test("a company NSE does not have is said to be missing, never replaced by another", async () => {
  const { ai, asks } = boot(() => ({ ...FORM, asks: "How is Zzyzx doing?", stocks: ["ZZYZX"], ready: "quote" }));
  await ai.tradeai.answer("zzyzx kaisa chal raha", { owner: true });
  assert.match(asks[0].user, /no NSE stock was found for ZZYZX/);
});

test("two companies and the first is not on NSE: the second keeps its own symbol, and nothing is read for the first", async () => {
  const { ai, touched } = boot(() => ({ ...FORM, asks: "How have Zzyzx and Infosys done?", stocks: ["ZZYZX", "INFOSYS"], readers: [{ tool: "history", symbol: "ZZYZX", query: "" }, { tool: "history", symbol: "INFOSYS", query: "" }] }), { resolve: async (/** @type {string} */ n) => (n === "INFOSYS" ? "INFY" : "") });
  await ai.tradeai.answer("those two, over the last while?", { owner: true });
  assert.deepEqual(touched.filter((x) => x.startsWith("history")), ["history:INFY"]);
});

test("what the model makes up is not followed: an unknown reader, a ready answer without its stock, a reader that is the owner's", async () => {
  const { ai, asks, touched } = boot(() => ({ ...FORM, asks: "Levels?", ready: "levels", readers: [{ tool: "bank_account", symbol: "", query: "" }, { tool: "guards", symbol: "", query: "" }] }));
  const r = await ai.tradeai.answer("where might it turn around", { owner: false });
  assert.equal(surely(r.meta).tier, "advice");
  assert.equal(asks.length, 1);
  assert.deepEqual(touched, [], "nothing of the owner's is read for somebody else");
});

test("a plain request is answered at once and no model is asked to read it; when the reading fails the words decide as before", async () => {
  const plain = boot(() => assert.fail("not needed"));
  for (const q of ["my positions", "show me my open positions please", "What is the price of SBIN now?"]) {
    const r = await plain.ai.tradeai.answer(q, { owner: true });
    assert.equal(surely(r.meta).tier, "instant", q);
  }
  assert.equal(plain.reads.length + plain.asks.length, 0);
  const down = boot(() => null);
  /** @type {string[]} */ const went = [];
  down.ai.tradeai.onReading = (how) => went.push(how);
  const r = await down.ai.tradeai.answer("what did my positions cost me in charges", { owner: true });
  assert.equal(down.reads.length, 1);
  assert.deepEqual(went, ["failed"], "and the live report counts it");
  assert.equal(surely(r.meta).intent, "positions", "the router's own choice, as it was");
});

test("a reading that is too slow is given up at its limit, and the model is not put behind the others for it", async () => {
  const { ai, asks } = boot(() => SLOW);
  ai.tradeai.readLimitMs = 150;
  const before = ai.tradeai._models(null).map((m) => m.id);
  const t0 = Date.now();
  assert.equal(await ai.tradeai.understand("how much rope do I have left", { owner: true }), null);
  assert.ok(Date.now() - t0 < 1500, `${Date.now() - t0} ms`);
  await new Promise((r) => setTimeout(r, 1200)); // the company's own second try has ended too
  assert.equal(ai._cool.size, 0);
  assert.deepEqual(ai.tradeai._models(null).map((m) => m.id), before);
  await ai.tradeai.answer("how much rope do I have left", { owner: true });
  assert.equal(asks.length, 1, "and the question is answered all the same");
});

test("plainly: only when nothing but small words and the stock is left beside the phrase that matched", () => {
  const ok = (/** @type {string} */ q, /** @type {string[]} */ symbols = []) => R.plainly(q, R.classify(q, { symbols }).intent, symbols);
  assert.equal(ok("my positions"), true);
  assert.equal(ok("SBIN price now", ["SBIN"]), true);
  assert.equal(ok("my positions and what yesterday cost me"), false);
  assert.equal(ok("SBIN price when it last crossed 900", ["SBIN"]), false);
});

test("an instruction in unusual words reaches the order desk in the trader's own words; a question does not; nothing is sent", async () => {
  const s = await desk();
  try {
    /** @type {any[]} */ const given = [];
    let kind = "order";
    s.made.ai.tradeai.understand = async (/** @type {string} */ text, /** @type {any} */ o) => {
      given.push([text, o.owner, o.waiting]);
      return { ...FORM, asks: text, kind, unknown: [] };
    };
    const ask = (/** @type {any} */ body) => s.request("POST", "/api/admin/tradeai/ask", { cookie: s.admin, body });
    const text = "lighten the bank one by about a third for me";
    const r = await ask({ text });
    assert.deepEqual([r.json.handoff, r.json.kind], ["trade", "order"]);
    assert.deepEqual(given, [[text, true, false]]);
    assert.equal(s.placed().length, 0);
    // handed back by the order desk, or chosen by the owner: the analyst answers, whatever the reading says
    assert.equal((await ask({ text, as: "ask" })).json.handoff, undefined);
    kind = "question";
    assert.equal((await ask({ text: "is the bank one too heavy for me" })).json.handoff, undefined);
  } finally {
    await s.close();
  }
});
