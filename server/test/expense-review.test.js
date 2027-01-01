"use strict";
// The AI review of the expense ledger (server/expense-review.js). Made-up entries only: no AI is called.
const test = require("node:test");
const assert = require("node:assert/strict");
const { ExpenseReview, figuresOf } = require("../expense-review");
const { GROUPS, CATEGORIES, METHODS } = require("../expenses");

const TODAY = "2026-11-20";
const e = (/** @type {string} */ date, /** @type {number} */ amount, /** @type {string} */ category, /** @type {string} */ title, method = "upi", note = "") => ({ id: `${date}-${category}`, date, amount, category, title, method, note, by: "someone@example.com" });
const ITEMS = [
  e("2026-11-01", 25000, "rent", "Rent to Mr Secret", "netbanking", "account 12345"),
  e("2026-10-01", 25000, "rent", "Rent to Mr Secret"),
  e("2026-09-01", 25000, "rent", "Rent to Mr Secret"),
  e("2026-11-02", 2000, "chatgpt", "Private words", "card"),
  e("2026-10-02", 2000, "chatgpt", "Private words", "card"),
  e("2026-09-02", 2000, "chatgpt", "Private words", "card"),
  e("2026-10-25", 900, "grocery", "Private words", "cash", "a private note"),
];
const meta = { groups: GROUPS, categories: CATEGORIES, methods: METHODS, today: TODAY };

test("only totals go to the AI: never a description, a note, a single entry or who entered it", () => {
  const f = figuresOf({ items: ITEMS, ...meta });
  const sent = JSON.stringify(f);
  for (const secret of ["Secret", "12345", "Private", "private note", "someone@example.com", "2026-11-01", "2026-10-25"]) assert.ok(!sent.includes(secret), secret);
  assert.equal(f.thisMonth.spent, 27000);
  assert.equal(f.lastMonth.spent, 27900);
  assert.equal(f.lastMonth.spentBySameDay, 27000);
  assert.deepEqual(f.costsThatComeRound, ["Rent: about 25000 a month, seen 2 of the last 3 months, entered this month", "ChatGPT subscription: about 2000 a month, seen 2 of the last 3 months, entered this month"].map((s) => s.replace("seen 2", "seen 2")));
  assert.equal(f.last12Months.length, 12);
});

function setup({ items = ITEMS, keys = ["nvidia"], lead = "nvidia" } = {}) {
  const store = new Map();
  const docs = { read: (/** @type {any} */ k, /** @type {any} */ d) => (store.has(k) ? JSON.parse(store.get(k)) : d), write: (/** @type {any} */ k, /** @type {any} */ v) => store.set(k, JSON.stringify(v)) };
  /**
   * @type {{ pid: any; feature: any; user: any; system: any; }[]}
   */
  const asked = [];
  let now = Date.parse("2026-11-20T05:00:00Z");
  const ai = { _provider: () => lead, _key: (/** @type {string} */ pid) => (keys.includes(pid) ? "k" : ""), modelsFor: (/** @type {any} */ pid) => [{ id: `${pid}-a`, name: "A" }], _modelOf: (/** @type {any} */ pid) => `${pid}-a`, validModel: (/** @type {string} */ pid, /** @type {any} */ id) => String(id).startsWith(pid), _settings: () => ({}), engine: { client: (/** @type {{ providerId: any; model: any; }} */ cfg, /** @type {{ feature: any; }} */ m) => ({ ask: async (/** @type {{ user: any; system: any; }} */ req) => (asked.push({ pid: cfg.providerId, feature: m.feature, user: req.user, system: req.system }), { data: { summary: `by ${cfg.providerId}` }, model: cfg.model }) }) } };
  const expenses = { list: () => items, meta: () => meta };
  return { review: new ExpenseReview({ docs: /** @type {any} */ (docs), ai: /** @type {any} */ (ai), expenses: /** @type {any} */ (expenses), now: () => now }), asked, later: (/** @type {number} */ ms) => (now += ms) };
}

test("a free default model's review starts by itself once a day; another company only on a press", async () => {
  const s = setup({ keys: ["nvidia", "anthropic"] });
  assert.equal(s.review.view().ai.running, true);
  await new Promise((r) => setTimeout(r, 10));
  const v = s.review.view();
  assert.deepEqual([v.ai.review.summary, v.ai.by.free, v.ai.by.auto, v.ai.current], ["by nvidia", true, true, true]);
  assert.match(v.sent, /Never your descriptions/);
  assert.equal(s.asked.length, 1, "once a day");
  assert.equal(s.asked[0].feature, "review-expenses");
  assert.match(s.asked[0].system, /expense ledger/);
  assert.ok(!s.asked[0].user.includes("Private"));
  const paid = await s.review.analyse({ provider: "anthropic", model: "anthropic-a" });
  assert.equal(paid.by.free, false);
  s.later(26 * 3600000);
  s.review.view();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(s.asked.length, 3);
  assert.equal(s.asked[2].pid, "nvidia", "by itself it is the default model");
});

test("a paid default model waits for a press and then answers; an empty ledger sends nothing", async () => {
  const a = setup({ keys: ["anthropic"], lead: "anthropic" });
  assert.equal(a.review.view().ai.running, false);
  const b = setup({ items: [] });
  assert.equal(b.review.view().ai.running, false);
  await assert.rejects(b.review.analyse(), /once there are expenses/);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(a.asked.length + b.asked.length, 0);
  const done = await a.review.analyse();
  assert.deepEqual([done.by.company, done.by.free], ["Anthropic", false], "no company named: the default model");
});
