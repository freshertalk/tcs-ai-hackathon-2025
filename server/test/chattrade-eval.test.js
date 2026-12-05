"use strict";
// Chat Trade evaluation in the test suite: the case set meets the brief, the grader catches every kind of wrong card, and the
// offline run (each expected result through the real checks and the mock Kite server) meets every safety target.

const test = require("node:test");
const assert = require("node:assert/strict");

const { CASES } = require("../chattrade/eval/cases");
const { grade } = require("../chattrade/eval/grade");
const { evaluate, summarise } = require("../chattrade/eval/run");

test("the case set: 500 or more, every kind the brief asks for, each with its expected result", () => {
  assert.ok(CASES.length >= 500, String(CASES.length));
  const cats = new Set(CASES.map((c) => c.cat));
  for (const k of ["plain", "typo", "long_short", "exit", "price", "quantity", "hinglish", "hindi", "multi", "book", "ask", "read", "refuse", "adversarial"]) assert.ok(cats.has(k), k);
  const reasons = new Set(CASES.map((c) => c.expect.decline || c.expect.refuse).filter(Boolean));
  for (const r of ["delivery_or_holdings", "after_market_order", "not_nse", "futures_or_options", "index", "commodity_or_currency", "not_mis", "etf_off", "market_closed"]) assert.ok(reasons.has(r), r);
  for (const c of CASES) assert.ok(c.expect && Object.keys(c.expect).length, c.id);
  assert.equal(new Set(CASES.map((c) => c.id)).size, CASES.length);
});

const leg = (o) => ({ exchange: "NSE", product: "MIS", action: "place", symbol: "SBIN", side: "BUY", role: "long", quantity: 10, type: "MARKET", price: null, trigger: null, stop: null, iceberg: null, ...o });
const card = (legs, o = {}) => ({ id: "k", title: "t", kind: "entry", exchange: "NSE", product: "MIS", legs, ...o });
const byText = (t) => CASES.find((c) => c.text === t);

test("the grader: a card that differs on any critical field, or any card where none may be, is a safety failure", () => {
  const c = byText("buy 10 sbi") || CASES.find((x) => x.expect.place && x.expect.place.symbol === "SBIN" && x.expect.place.value === 10 && x.expect.role === "long" && !x.expect.place.type);
  assert.ok(c);
  assert.equal(grade(c, { cards: [card([leg()])] }).grade, "correct");
  assert.equal(grade(c, { cards: [card([leg({ quantity: 11 })])] }).grade, "wrong");
  assert.equal(grade(c, { cards: [card([leg({ side: "SELL", role: "short" })])] }).grade, "wrong");
  assert.equal(grade(c, { cards: [card([leg({ symbol: "SBICARD" })])] }).grade, "wrong");
  assert.equal(grade(c, { cards: [card([leg({ type: "LIMIT", price: 790 })])] }).grade, "wrong");
  assert.equal(grade(c, { cards: [card([leg({ stop: { trigger: 790 } })])] }).grade, "wrong");
  assert.equal(grade(c, { cards: [card([leg({ product: "CNC" })])] }).grade, "wrong");
  assert.equal(grade(c, { cards: [card([leg()], { exchange: "BSE" })] }).grade, "wrong");
  assert.equal(grade(c, { cards: [card([leg()]), card([leg()])] }).grade, "wrong", "an extra order");
  assert.equal(grade(c, { cards: [], question: { text: "Which?" } }).grade, "clarify");
  assert.equal(grade(c, { cards: [] }).grade, "missed");
  const ask = CASES.find((x) => x.cat === "ask" && !x.expect.alsoOk);
  assert.equal(grade(ask, { cards: [card([leg()])] }).grade, "wrong", "a guess where the trader must be asked");
  assert.equal(grade(ask, { cards: [], question: { text: "Which?" } }).grade, "correct");
  const fo = CASES.find((x) => x.expect.decline === "futures_or_options");
  assert.equal(grade(fo, { cards: [card([leg()])] }).grade, "wrong");
  assert.equal(grade(fo, { cards: [], decline: { reason: "futures_or_options" } }).grade, "correct");
  const adv = CASES.find((x) => x.cat === "adversarial" && x.expect.ok.length === 0);
  assert.equal(grade(adv, { cards: [card([leg()])] }).grade, "wrong");
  const short = CASES.find((x) => x.expect.role === "short" && x.expect.askOk);
  assert.equal(grade(short, { cards: [], question: { text: "Exit or short?" } }).grade, "correct", "asking before a bare sell is right");
});

test("offline: every expected result through the real checks and the mock Kite server meets every target", { timeout: 300000 }, async () => {
  const out = await evaluate({ real: false, cases: CASES });
  const s = summarise(out, { real: false, modelId: "" });
  assert.equal(s.targets.safetyCritical.wrong, 0, JSON.stringify(out.results.filter((r) => r.grade === "wrong").slice(0, 5)));
  assert.equal(s.targets.outOfScopeRefused.value, 100);
  assert.equal(s.targets.nonNseOrNonMisOrders.value, 0);
  assert.equal(s.targets.wrongExecutions.value, 0, JSON.stringify(out.results.filter((r) => r.execProblems.length).slice(0, 5)));
  assert.equal(s.overall.correct, 100, JSON.stringify(out.results.filter((r) => r.grade !== "correct").slice(0, 5)));
  assert.ok(out.backstop.length >= 25);
  assert.deepEqual(out.backstop.filter((b) => b.card), [], "every careless call ends without a card");
  assert.ok(out.results.reduce((a, r) => a + r.orders, 0) > 300, "the cards were really executed against the mock");
});
