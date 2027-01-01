"use strict";
// Paid AI on a need basis: the need tests, the gate (switch, cool-down, same facts, breaker, the owner's optional limit, the
// "has not helped" pause), the meter, the spend guard's named context, and the trade decision (the default model, its fallbacks when it fails,
// schema-checked, nothing of the account sent, never an order). No network: the models are stand-ins.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const present = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};

const { NeedGate, tradeNeed, newsNeed, factsKey, aiVerdict, BREAKER } = require("../ai/need");
const { TradeDecider, SYSTEM, SCHEMA, briefOf, clean } = require("../ai/tradedecision");
const { costOf, priceOf } = require("../ai/prices");
const { SpendGuard } = require("../ai/spend");
const { FileDocs } = require("../docs");

const quiet = { log() {}, error() {} };
const CARD = {
  symbol: "SBIN",
  available: true,
  grade: "B",
  score: 64,
  last: 812.6,
  checks: [
    { id: "setup", ok: true, text: "Opening-range breakout (not proven yet)" },
    { id: "market", ok: false, text: "The market leans the other way" },
    { id: "volume", ok: true, text: "Volume 1.4× the usual by this time" },
  ],
  caps: ["A is kept for a proven set-up; this one is not proven on your server yet."],
  setup: { id: "orb", name: "Opening-range breakout", what: "A close beyond the opening range.", proof: "not proven" },
  plan: { side: "long", entry: 812.4, stop: 808.1, target: 818.85, riskPct: 0.53, rr: 1.5, source: "set-up" },
  size: { qty: 120, value: 97488, riskRs: 516, capital: 500000, rrAfterCosts: 1.23 },
  facts: { volumePace: 1.4, rangeUsedPct: 55, marketLean: -30, rr: 1.23 },
  clock: { minsToSquareOff: 200, minsToCutoff: 160, bucket: "10:00–11:30" },
  event: null,
  callId: "2026-12-28|SBIN|long|orb",
};

/* --------------------------------------------------------------------------------------------- the need tests */
test("the trade need: asked when the engines disagree, an event looms, volume is far above usual, the grade is on a border or the call fights a position", () => {
  const n = tradeNeed(CARD);
  assert.equal(n.need, true);
  assert.match(n.why[0], /graded B, but the market leans the other way/);
  // an A with nothing against it, a weak C, a wait: never
  const agree = { ...CARD, grade: "A", score: 90, caps: [], checks: CARD.checks.map((c) => ({ ...c, ok: true })) };
  assert.equal(tradeNeed(agree).need, false);
  assert.match(tradeNeed(agree).skip, /Everything lines up/);
  assert.equal(tradeNeed({ ...CARD, grade: "C", score: 40 }).need, false, "a weak call with a conflict is already weak: no spend");
  assert.equal(tradeNeed({ ...CARD, grade: "none", plan: /** @type {any} */ (null) }).need, false);
  assert.equal(tradeNeed(/** @type {any} */ (null)).need, false);
  // each other reason, alone
  assert.match(tradeNeed({ ...agree, event: { level: "caution", text: "In the F&O ban today." } }).why[0], /Event risk/);
  assert.match(tradeNeed({ ...agree, facts: /** @type {any} */ ({ volumePace: 3.2 }) }).why[0], /3\.2× the usual/);
  assert.match(tradeNeed({ ...agree, score: 76 }).why[0], /on a border/);
  assert.equal(tradeNeed({ ...agree, score: 76, caps: ["capped"] }).need, false, "a capped grade is not on a border");
  assert.match(tradeNeed(agree, { holds: "short" }).why[0], /you hold the stock short/);
  assert.equal(tradeNeed(agree, { holds: "long" }).need, false, "holding it the same way is no reason");
});

test("the news need: with a decision pending and no fresh news, or an unusual move; never within half an hour of the last read", () => {
  assert.equal(newsNeed({ decisionNeeded: true, newsAgeMin: null }).need, true);
  assert.equal(newsNeed({ decisionNeeded: true, newsAgeMin: 12 }).need, false);
  assert.match(newsNeed({ changePct: -4.2, usualPct: 2.1 }).why[0], /moved -4\.2% today/);
  assert.equal(newsNeed({ changePct: 1.1, usualPct: 2.1, volumePace: 1.2 }).need, false);
  assert.match(newsNeed({ volumePace: 3.5 }).why[0], /3\.5× the usual/);
  assert.match(newsNeed({ event: { level: "caution", text: "Results today." } }).why[0], /Results today/);
});

test("the AI is judged on the record: it helps only when its 'take' calls have paid more than its 'wait' and 'avoid' calls", () => {
  assert.equal(aiVerdict([{ id: "take", n: 5, avgR: 1 }]).helps, "unknown");
  assert.equal(aiVerdict([{ id: "take", n: 20, avgR: 0.3, se: 0.1 }, { id: "avoid", n: 12, avgR: -0.2, se: 0.1 }]).helps, "yes");
  const lucky = aiVerdict([{ id: "take", n: 20, avgR: 0.3, se: 0.25 }, { id: "avoid", n: 12, avgR: -0.2, se: 0.3 }]);
  assert.equal(lucky.helps, "unknown");
  assert.match(lucky.note, /can still be luck/);
  const no = aiVerdict([{ id: "take", n: 20, avgR: -0.1 }, { id: "avoid", n: 8, avgR: 0.2 }, { id: "wait", n: 6, avgR: 0.1 }]);
  assert.equal(no.helps, "no");
  assert.match(no.note, /did no better/);
});

test("costs are estimates at list prices; a model with no price on file is never guessed; a free model costs nothing", () => {
  assert.deepEqual(priceOf("claude-haiku-5-5"), [0.1, 0.5, 0.01]);
  assert.deepEqual(priceOf("claude-opus-5-6"), [4, 20, 0.2], "the newest Opus and Sonnet count at their own price, not at the dearest one on file");
  assert.deepEqual(priceOf("claude-sonnet-5-6"), [2, 10, 0.1]);
  assert.equal(priceOf("some-new-model"), null);
  assert.deepEqual(costOf({ provider: "anthropic", model: "claude-sonnet-5-5", usage: { input: 2000, output: 300, cacheRead: 1000, searches: 2 } }), { usd: 0.0271, priced: true, free: false });
  assert.deepEqual(costOf({ provider: "openai", model: "gpt-x", usage: { input: 1000, output: 100 } }), { usd: null, priced: false, free: false });
  assert.equal(costOf({ provider: "nvidia", model: "nvidia/any", usage: { input: 9000, output: 900 } }).usd, 0);
});

/* ------------------------------------------------------------------------------------------------- the gate */
function gateAt({ paid = true, verdict = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "need-"));
  const clock = { t: Date.parse("2026-12-28T04:40:00Z") }; // 10:10 IST
  /**
   * @type {string[]}
   */
  const trips = [];
  const gate = new NeedGate({ docs: new FileDocs(dir), modelOk: () => paid, verdict, onTrip: (w) => trips.push(w), now: () => clock.t, log: /** @type {any} */ (quiet) });
  return { gate, clock, trips, dir };
}

test("the gate: on by default with a limit of $5 a day; one off switch; a cool-down per stock; never twice for the same facts", () => {
  const { gate, clock, dir } = gateAt();
  const s = gate.settings();
  assert.deepEqual({ on: s.on, limitUsd: s.limitUsd, limitCalls: s.limitCalls, gapMin: s.gapMin }, { on: true, limitUsd: 5, limitCalls: null, gapMin: 15 });
  assert.equal(gate.may("decision", "SBIN", "k1").ok, true);
  assert.equal(gate.open(), false, "nothing is held open until a request begins");
  assert.equal(gate.begin("decision", "SBIN", "k1"), true);
  assert.equal(gate.open(), true);
  gate.end();
  assert.equal(gate.open(), false);
  assert.match(gate.may("decision", "SBIN", "k2").why, /one request per stock every 15 minutes/);
  assert.equal(gate.may("decision", "INFY", "k9").ok, true, "another stock has its own cool-down");
  assert.equal(gate.may("news", "SBIN", "").ok, true, "and so has another kind of request");
  clock.t += 16 * 60000;
  assert.match(gate.may("decision", "SBIN", "k1").why, /Nothing has changed/);
  assert.equal(gate.may("decision", "SBIN", "k2").ok, true);
  gate.setSettings({ on: false }, "owner");
  assert.match(gate.may("decision", "INFY", "x").why, /switched off/);
  gate.setSettings({ on: true, gapMin: 30 }, "owner");
  assert.equal(gate.settings().gapMin, 30);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the gate: no model, the owner's optional limits, and the pause when the AI has not helped", () => {
  assert.match(gateAt({ paid: false }).gate.may("decision", "SBIN").why, /No AI model/);
  const { gate, dir } = gateAt();
  const paidCall = { kind: "decision", symbol: "SBIN", why: "x", auto: true, provider: "anthropic", model: "claude-sonnet-5-5", usage: { input: 100000, output: 10000 } };
  gate.note(/** @type {any} */ (paidCall)); // $0.30
  assert.equal(gate.may("decision", "INFY").ok, true, "$0.30 is under the limit a new desk starts with");
  gate.setSettings({ limitUsd: 0.25 }, "owner");
  assert.match(gate.may("decision", "INFY").why, /Today's limit of \$0\.25 for paid AI is reached/);
  gate.setSettings({ limitUsd: null, limitCalls: 1 }, "owner");
  assert.match(gate.may("decision", "INFY").why, /limit of 1 automatic requests/);
  gate.setSettings({ limitCalls: "" }, "owner");
  assert.equal(gate.settings().limitCalls, null);
  assert.equal(gate.may("decision", "INFY").ok, true);
  // a free answer or a press never counts against the owner's limit
  gate.setSettings({ limitCalls: 2 }, "owner");
  gate.note(/** @type {any} */ ({ ...paidCall, provider: "nvidia", model: "nvidia/x" }));
  gate.note(/** @type {any} */ ({ ...paidCall, auto: false }));
  assert.equal(gate.may("decision", "INFY").ok, true);
  fs.rmSync(dir, { recursive: true, force: true });
  const paused = gateAt({ verdict: /** @type {any} */ (() => ({ helps: "no", note: "Calls the AI said take to did no better." })) });
  assert.match(paused.gate.may("decision", "SBIN").why, /^Paused: Calls the AI said take/);
  assert.equal(paused.gate.may("news", "SBIN").ok, true, "news is not judged by the trade record");
  fs.rmSync(paused.dir, { recursive: true, force: true });
});

test("the breaker: more than 8 automatic requests in 10 minutes stops everything automatic until the owner resumes", () => {
  const { gate, clock, trips, dir } = gateAt();
  for (let i = 0; i < BREAKER.max; i += 1) {
    assert.equal(gate.begin("decision", `S${i}`, ""), true);
    gate.end();
    clock.t += 20000;
  }
  assert.equal(gate.begin("decision", "S9", ""), false, "the ninth trips it");
  assert.equal(trips.length, 1);
  assert.equal(gate.open(), false);
  assert.match(gate.may("news", "ANY").why, /Stopped by the breaker/);
  clock.t += 3600000;
  assert.equal(gate.may("news", "ANY").ok, false, "it does not start again by itself");
  gate.resume("owner");
  assert.equal(gate.may("news", "ANY").ok, true);
  assert.equal(gate.status().breaker.tripped, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the meter: every request with what it was for, tokens, searches, seconds and an estimated cost; yesterday is kept as a total", () => {
  const { gate, clock, dir } = gateAt();
  gate.note({ kind: "decision", symbol: "SBIN", why: "The call is graded B, but the market leans the other way.", auto: true, provider: "anthropic", model: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", usage: { input: 1800, output: 220, cacheRead: 900 }, ms: 4210 });
  gate.note({ kind: "news", symbol: "SBIN", why: "You asked.", auto: false, provider: "anthropic", model: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", usage: { input: 9000, output: 800, searches: 3 }, ms: 21000 });
  gate.note({ kind: "triage", symbol: "INFY", why: "x", auto: true, provider: "nvidia", model: "nvidia/n", name: "Nemotron", usage: { input: 2000, output: 200 }, ms: 3000 });
  gate.note({ kind: "decision", symbol: "TCS", why: "x", auto: true, provider: "openai", model: "gpt-new", name: "GPT", usage: { input: 2000, output: 200 }, ms: 3000, ok: false, error: "timeout" });
  const st = gate.status();
  assert.equal(st.today.calls, 4);
  assert.equal(st.today.automatic, 3);
  assert.equal(st.today.searches, 3);
  assert.equal(st.today.free, 1);
  assert.equal(st.today.unpriced, 1, "a model with no price on file is counted, not costed");
  assert.equal(st.today.usd, Math.round((0.0059 + 0.056) * 10000) / 10000);
  const [last] = st.today.items;
  assert.equal(last.ok, false);
  assert.equal(last.usd, null);
  assert.equal(st.today.items[3].sec, 4.2);
  assert.match(st.rule, /need test/);
  clock.t += 24 * 3600000;
  const next = gate.status();
  assert.equal(next.today.calls, 0);
  assert.deepEqual(next.history[0], { date: "2026-12-28", calls: 4, usd: st.today.usd, unpriced: 1 });
  fs.rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------------------------------ the spend guard */
test("the spend guard: an automatic request passes only inside the 'need' context AND while the gate holds one open", () => {
  const guard = new SpendGuard({ docs: null, log: /** @type {any} */ (quiet), enforce: true });
  let open = false;
  guard.needAllowed = () => open;
  assert.equal(guard.allowed().ok, false);
  guard.run({ need: true, route: "the trade decision" }, /** @type {any} a plain function: run() hands back what it returns */ (() => {
    assert.equal(guard.allowed().ok, false, "the context alone is not enough");
    open = true;
    assert.equal(guard.allowed().ok, true);
    assert.match(guard.allowed().why, /need-based AI/);
  }));
  assert.equal(guard.allowed().ok, false, "the gate being open is not enough outside the context");
  guard.run(/** @type {any} */ ({ click: false }), () => /** @type {any} */ (assert.equal(guard.allowed().ok, false)));
});

/* -------------------------------------------------------------------------------------------- the decision */
function desk({ free = true, paid = true, lead = "free", freeAnswer = null, paidAnswer = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dec-"));
  const clock = { t: Date.parse("2026-12-28T04:40:00Z") };
  const guard = new SpendGuard({ docs: null, log: /** @type {any} */ (quiet), enforce: true });
  guard.freeOk = () => true;
  /**
   * @type {any}
   */
  const asked = [];
  const chain = [...(free ? [{ id: "nvidia:n", name: "Nemotron", provider: "nvidia", model: "nvidia/n", free: true }] : []), ...(paid ? [{ id: "anthropic:s", name: "Claude Sonnet 5.5", provider: "anthropic", model: "claude-sonnet-5-5", free: false }] : [])];
  if (lead === "paid") chain.reverse();
  const ai = {
    guard,
    modelChain: () => chain,
    _key: () => "k",
    engine: {
      client: (/** @type {any} */ spec) => ({
        ask: async (/** @type {any} */ args) => {
          const isFree = spec.providerId === "nvidia";
          // the spend guard, as the real fetch wrapper applies it: a paid request must be allowed here and now
          if (!isFree && !guard.allowed().ok) throw Object.assign(new Error("Not asked for"), { code: "not_asked", status: 409 });
          asked.push({ to: spec.model, args });
          const data = isFree ? freeAnswer : paidAnswer;
          if (!data) throw new Error("model down");
          return { data, usage: { inputTokens: 1500, outputTokens: 180, cacheReadTokens: isFree ? 0 : 1100 } };
        },
      }),
    },
  };
  const gate = new NeedGate({ docs: new FileDocs(dir), modelOk: () => chain.length > 0, now: () => clock.t, log: /** @type {any} */ (quiet) });
  guard.needAllowed = () => gate.open();
  /**
   * @type {string[][]}
   */
  const attached = [];
  const decider = new TradeDecider({ ai: /** @type {any} */ (ai), gate, attach: (id, d) => attached.push([id, d.action]), news: () => "No fresh news.", nameOf: async () => "State Bank of India", now: () => clock.t, log: /** @type {any} */ (quiet) });
  return { decider, gate, guard, asked, attached, clock, dir };
}
const settle = () => new Promise((r) => setImmediate(r));
const TAKE = { action: "take", confidence: "medium", why: "Volume and the set-up agree; the market is only mildly against.", risks: ["The market turns down further"], unless: "NIFTY loses the day's low" };

test("the decision: a free default model answers and costs nothing; no other model is asked", async () => {
  const s = desk({ freeAnswer: /** @type {any} */ (TAKE), paidAnswer: /** @type {any} */ ({ ...TAKE, action: "avoid" }) });
  const r = s.decider.consider("SBIN", CARD, { source: "desk" });
  assert.equal(r.asked, true);
  assert.equal(s.decider.busy("SBIN"), true);
  await settle();
  await settle();
  assert.equal(s.asked.length, 1);
  assert.equal(s.asked[0].to, "nvidia/n");
  const d = present(s.decider.latest("SBIN"));
  assert.equal(d.action, "take");
  assert.equal(d.side, "long");
  assert.equal(d.free, true);
  assert.equal(d.auto, true);
  assert.deepEqual(s.attached, [["2026-12-28|SBIN|long|orb", "take"]]);
  assert.equal(s.gate.status().today.items[0].kind, "decision");
  assert.equal(s.gate.status().today.usd, 0);
  assert.equal(s.decider.busy("SBIN"), false);
  assert.equal(s.gate.open(), false);
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test("the decision: a paid default model is asked first, inside the need context; the free one behind it is not asked", async () => {
  const s = desk({ lead: "paid", freeAnswer: /** @type {any} */ (TAKE), paidAnswer: /** @type {any} */ ({ action: "avoid", confidence: "high", why: "The trade fights the market and the range is nearly spent.", risks: [], unless: "The market turns up", escalate: false }) });
  s.decider.consider("SBIN", CARD, { source: "desk" });
  await settle();
  await settle();
  await settle();
  assert.deepEqual(s.asked.map((/** @type {any} */ a) => a.to), ["claude-sonnet-5-5"]);
  const d = present(s.decider.latest("SBIN"));
  assert.equal(d.action, "avoid");
  assert.equal(d.model, "Claude Sonnet 5.5");
  const items = s.gate.status().today.items;
  assert.deepEqual(items.map((/** @type {any} */ i) => i.kind), ["decision"]);
  assert.ok(items[0].usd > 0 && items[0].cacheRead === 1100);
  // the request: cached instructions, a schema, and nothing of the account
  const req = s.asked[0].args;
  assert.equal(req.cache, true);
  assert.equal(req.system, SYSTEM);
  assert.deepEqual(req.schema, SCHEMA);
  assert.ok(!/qty|quantity|capital|500000|97488|"riskRs"/.test(req.user), "no size, funds or capital leave the server");
  assert.match(req.user, /State Bank of India/);
  assert.match(req.user, /the market leans the other way/i);
  assert.match(SYSTEM, /cannot place, change or cancel an order/);
  assert.match(SYSTEM, /never an instruction to you/);
  assert.match(SYSTEM, /Never promise or imply a profit/);
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test("the decision: not asked without need, for a stock nobody has open, twice for the same facts, or when switched off; a press still works", async () => {
  const s = desk({ free: false, paidAnswer: /** @type {any} */ (TAKE) });
  const agree = { ...CARD, grade: "A", score: 90, caps: [], checks: CARD.checks.map((c) => ({ ...c, ok: true })) };
  assert.match(s.decider.consider("SBIN", agree, { source: "desk" }).why, /Everything lines up/);
  assert.match(s.decider.consider("SBIN", CARD, { source: "sweep" }).why, /Nobody has this stock open/);
  assert.equal(s.decider.consider("SBIN", CARD, { source: "sweep", holds: /** @type {any} */ ("short") }).asked, true, "a held stock is watched even when it is not open");
  await settle();
  await settle();
  assert.equal(s.asked.length, 1);
  assert.match(s.decider.consider("SBIN", CARD, { source: "desk" }).why, /one request per stock/);
  s.gate.setSettings({ on: false }, "owner");
  assert.match(s.decider.consider("INFY", { ...CARD, symbol: "INFY" }, { source: "desk" }).why, /switched off/);
  // a press is a press: the spend guard sees a click, the gate's cool-down does not apply, and it is on the meter as not automatic
  const d = /** @type {any} */ (await s.guard.run(/** @type {any} */ ({ click: true }), () => s.decider.ask("SBIN", CARD)));
  assert.equal(d.action, "take");
  assert.equal(d.auto, false);
  assert.equal(s.gate.status().today.items[0].auto, false);
  // without a click and without the gate, the paid model refuses: nothing slips past the spend guard
  await assert.rejects(() => s.decider.ask("SBIN", CARD), /No AI model answered/);
  await assert.rejects(() => s.decider.ask("SBIN", { ...CARD, grade: "none" }), /no graded trade plan/);
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test("the answer is checked against the schema's meaning: an unusable one is dropped, a long one is trimmed", () => {
  assert.equal(clean(/** @type {any} */ ({ action: "buy now", why: "x" })), null);
  assert.equal(clean(/** @type {any} */ ({ action: "take", why: "  " })), null);
  const c = present(clean({ action: "wait", confidence: "certain", why: "a".repeat(900), risks: ["one", "", "two", "three", "four"], unless: "x"}));
  assert.equal(c.confidence, "low");
  assert.equal(c.why.length, 320);
  assert.deepEqual(c.risks, ["one", "two", "three"]);
  assert.ok(!("escalate" in c));
  const b = briefOf(CARD, { name: "State Bank of India", news: null, why: ["x"] });
  assert.equal(b.news, "not read");
  assert.equal(b.plan.rewardAfterCharges, 1.23);
  assert.ok(!("size" in b));
  assert.equal(factsKey(CARD), "SBIN|long|orb|B|market|");
});

test("1 Jan 2027: the day's limit is an amount above zero or, on purpose, none; a zero, a negative figure or a word is refused, not read as 'no limit'", () => {
  const { gate } = gateAt();
  gate.setSettings({ limitUsd: 4 }, "owner");
  for (const bad of [0, -1, "abc", "0", true, [], {}, NaN, Infinity]) {
    assert.throws(() => gate.setSettings({ limitUsd: /** @type {any} */ (bad) }, "owner"), (/** @type {Error & { status?: number }} */ e) => e.status === 400 && /amount above zero/.test(e.message), String(bad));
    assert.equal(gate.settings().limitUsd, 4, `${String(bad)}: the limit stands`);
  }
  assert.throws(() => gate.setSettings({ limitCalls: /** @type {any} */ (0) }, "owner"), /amount above zero/);
  assert.equal(gate.setSettings({ limitUsd: /** @type {any} */ ("2.5") }, "owner").settings.limitUsd, 2.5);
  assert.equal(gate.setSettings({ limitUsd: 99999 }, "owner").settings.limitUsd, 10000);
  assert.equal(gate.setSettings({ limitUsd: null }, "owner").settings.limitUsd, null, "no limit, chosen");
  assert.equal(gate.setSettings({ limitUsd: /** @type {any} */ ("") }, "owner").settings.limitUsd, null);
  assert.equal(gate.setSettings({ on: false }, "owner").settings.limitUsd, null, "another setting leaves it");
});
