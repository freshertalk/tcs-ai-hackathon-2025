"use strict";
// The record of what the AI used (1 Jan 2027, ai/ledger.js): every request on its day, by place, stock, model and hour; kept in the store.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Ledger, groupOf } = require("../ai/ledger");
const { Engine } = require("../ai/engine");
const { FileDocs, COLLECTIONS } = require("../docs");
const { costOf } = require("../ai/prices");

const store = () => new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-")));
const at = (/** @type {string} */ iso) => Date.parse(`${iso}+05:30`);
const near = (/** @type {number} */ a, /** @type {number} */ b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const opus = { provider: "anthropic", model: "claude-opus-5-6", ok: true };

test("a day divides by place, stock, model and hour, and each division adds up to the whole", () => {
  let now = at("2027-01-01T10:15:00");
  const docs = store();
  const l = new Ledger({ docs, now: () => now, nameOf: (f) => (f === "copilot" ? "Desk AI" : f), trading: (f) => f !== "kundali-reading" });
  l.add({ ...opus, feature: "copilot", symbol: "HINDCOPPER", usage: { inputTokens: 100000, outputTokens: 5000, cacheReadTokens: 0 } }); // 0.40 + 0.10
  l.add({ ...opus, feature: "copilot", symbol: "SBIN", usage: { inputTokens: 50000, outputTokens: 1000, cacheReadTokens: 0 } }); // 0.20 + 0.02
  now = at("2027-01-01T14:30:00");
  l.add({ ...opus, feature: "tradeai", symbol: "SBIN", usage: { inputTokens: 10000, outputTokens: 500, cacheReadTokens: 0 } }); // 0.04 + 0.01
  l.add({ ...opus, feature: "tradeai", ok: false });
  l.add({ provider: "nvidia", model: "google/gemma-4-31b-it", feature: "social", ok: true, usage: { inputTokens: 9000, outputTokens: 100 } });
  l.add({ ...opus, feature: "kundali-reading", usage: { inputTokens: 0, outputTokens: 10000 } }); // 0.20, not trading
  l.reused();
  const r = l.report({ days: 30, limit: 5 });
  near(r.today.usd, 0.97);
  near(r.today.trading, 0.77);
  assert.deepEqual([r.today.calls, r.today.failed, r.today.saved, r.today.free, r.today.limit], [6, 1, 1, 1, 5]);
  for (const list of [r.places, r.models]) near(list.reduce((/** @type {number} */ a, /** @type {{ usd: number }} */ x) => a + x.usd, 0), 0.97);
  near(r.hours[10].usd, 0.72);
  near(r.hours[14].usd, 0.25);
  const stocks = /** @type {any[]} */ (r.stocks);
  assert.deepEqual(stocks.map((s) => s.symbol), ["HINDCOPPER", "SBIN"]);
  near(stocks[1].usd, 0.27);
  assert.deepEqual(stocks[1].places.map((/** @type {{ name: string }} */ p) => p.name), ["Desk AI", "tradeai"]);
  assert.equal(r.line.length, 7, "past a week, no empty days before the record began");
  near(r.line[6].groups.desk.usd, 0.72);
  // the free request is counted, but only paid ones are listed one by one
  assert.equal(/** @type {any[]} */ (r.requests).length, 5);
  assert.equal(/** @type {any[]} */ (r.requests)[0].at, new Date(now).toISOString());

  // a restart reads the same days back; another person sees no stock and no single request
  const again = new Ledger({ docs, now: () => now });
  assert.deepEqual(again.report({ days: 30 }).total, r.total);
  const member = again.report({ days: 30, full: false });
  assert.deepEqual([member.stocks, member.requests, member.requestCount], [null, null, 0]);
});

test("one day can be looked at alone, and the time before is compared only when it was recorded", () => {
  let now = at("2026-12-28T11:00:00");
  const l = new Ledger({ docs: store(), now: () => now });
  const one = { ...opus, feature: "copilot", symbol: "M&M", usage: { inputTokens: 250000, outputTokens: 0 } };
  l.add(one);
  now = at("2027-01-04T11:00:00");
  l.add(one);
  l.add(one);
  const week = l.report({ days: 7, day: "2027-01-04" });
  near(week.total.usd, 2);
  near(week.chosen.usd, 2);
  near(/** @type {any} */ (week.before).usd, 1);
  near(week.month.usd, 2);
  assert.equal(week.line.length, 7);
  const all = l.report({ days: 30, day: "2026-12-28" });
  near(all.chosen.usd, 1);
  assert.equal(all.before, null);
  assert.equal(/** @type {any[]} */ (all.requests).length, 1);
  assert.equal(l.report({ days: 30, day: "2020-01-01" }).day, "", "a day outside the time shown is no day");
});

test("single requests are kept for sixty days, the days for good", () => {
  let now = at("2026-10-01T11:00:00");
  const docs = store();
  const l = new Ledger({ docs, now: () => now });
  const one = { ...opus, feature: "copilot", usage: { inputTokens: 1000, outputTokens: 10 } };
  l.add(one);
  now = at("2027-01-04T11:00:00");
  l.add(one);
  assert.equal(docs.items("ai_requests").length, 1);
  assert.equal(docs.items("ai_usage").length, 2);
  for (const c of ["ai_usage", "ai_requests"]) assert.ok(COLLECTIONS.includes(c), `${c} is saved in the database and the backup`);
});

test("the first day takes in what the engine's board had counted, Desk AI by its stocks, and its money stands", () => {
  const now = at("2027-01-01T15:36:00");
  const l = new Ledger({ docs: store(), now: () => now, trading: (f) => f !== "academy" });
  const board = {
    date: "2027-01-01",
    by: { copilot: { calls: 3, ok: 2, failed: 1, input: 60000, output: 3000, models: { "claude-opus-5-6": 3 } }, desknews: { calls: 2, ok: 2, failed: 0, input: 5000, output: 300, models: { "google/gemma-4-31b-it": 2 } } },
    paid: { usd: 0.25 },
  };
  const reads = [
    { at: "2027-01-01T09:00:00.000Z", symbol: "HINDCOPPER", usage: { inputTokens: 40000, outputTokens: 2000 } },
    { at: "2026-12-31T09:00:00.000Z", symbol: "OLD", usage: { inputTokens: 40000, outputTokens: 2000 } },
  ];
  assert.equal(l.seed(board, reads), true);
  assert.equal(l.seed(board, reads), false, "only once");
  const r = l.report({ days: 7 });
  near(r.today.trading, 0.25);
  assert.deepEqual([r.today.calls, r.today.failed, r.today.free], [5, 1, 2]);
  assert.deepEqual(/** @type {any[]} */ (r.stocks).map((s) => [s.symbol, s.calls]), [["HINDCOPPER", 1]]);
  assert.equal(r.hours[14].calls, 1);
  assert.equal(r.line[6].seeded, true);
});

test("the engine puts every request on the record with its stock, and never sends the stock's name along", async () => {
  /** @type {any[]} */ const sent = [];
  const docs = store();
  const ai = /** @type {any} */ ({ docs, now: () => at("2027-01-01T11:00:00") });
  const engine = new Engine(ai);
  const client = engine.wrap(/** @type {any} */ ({ provider: "anthropic", model: "claude-opus-5-6", ask: async (/** @type {any} */ a) => (sent.push(a), { data: {}, usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 10, cacheWriteTokens: 400 } }), search: async (/** @type {any} */ a) => (sent.push(a), { text: "x", sources: [], usage: { inputTokens: 10, outputTokens: 10, searches: 2 } }) }), { feature: "stock-research" });
  await client.ask({ system: "s", user: "u", schema: {}, about: "SBIN" });
  await client.ask({ system: "s", user: "u", schema: {}, about: "SBIN" }); // the same question: the answer held
  await client.ask({ system: "s", user: "v", schema: {}, subject: { symbol: "TCS" } });
  await /** @type {any} */ (client).search({ system: "s", user: "w", about: "TCS" });
  assert.ok(sent.every((a) => !("about" in a) && !("subject" in a)));
  const r = engine.ledger.report({ days: 7 });
  assert.deepEqual([r.today.calls, r.today.saved, r.today.searches, r.today.cache], [3, 1, 2, 820]);
  assert.deepEqual(/** @type {any[]} */ (r.stocks).map((s) => [s.symbol, s.calls]), [["TCS", 2], ["SBIN", 1]]);
  near(r.today.trading, engine.paidToday().usd);
});

test("writing the company's cache is paid for, a quarter above the input price", () => {
  near(Number(costOf({ provider: "anthropic", model: "claude-opus-5-6", usage: { cacheWrite: 1e6 } }).usd), 5);
});

test("every place has its group", () => {
  assert.deepEqual(["copilot", "tradeai", "desknews", "naam", "review-advisor", "chattrade", "something-new"].map(groupOf), ["desk", "tradeai", "news", "kundali", "review", "position", "learning"]);
});
