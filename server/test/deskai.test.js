"use strict";
// Desk AI (server/ai/deskai.js, doc 72): ON for one stock by the owner's press. What it may ask, what it is told, what is shown of its
// answer, and what goes to the phone.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const D = require("../ai/deskai");
const spend = require("../ai/spend");

/** @typedef {any} Any */
const T0 = Date.parse("2026-11-12T05:00:00Z"); // 10:30 IST, a Thursday
const LAST = 800;
const position = (over = {}) => ({
  key: "long|150",
  snapshot: {
    position: { symbol: "SBIN", side: "long", quantity: 150, average: 805, product: "MIS", last: LAST, netPnl: -750, pnlPct: -0.62 },
    deskExitCoach: { signal: "PROTECT", stop: 796, target: 812, headline: "Losing ground" },
  },
  stop: { at: 795, covers: "the whole position", trailing: true },
  ...over,
});
const reply = (over = {}) => ({
  headline: "Selling has not stopped", bias: "down", confidence: "medium", agrees_with_engine: "partly", reading: "Below VWAP 802.", what_changed: "", watch: ["802"], caution: "The market is firm.",
  forecast: [{ horizon: "15 min", direction: "down", level: 796, why: "Below VWAP." }, { horizon: "5 min", direction: "down", level: 12345, why: "Momentum." }],
  levels: [{ price: 802, kind: "resistance", why: "VWAP" }, { price: 770.55, kind: "support", why: "Made up" }],
  plan: { side: "wait", entry: 0, stop: 0, target: 0, target2: 0, why: "Nothing clean." },
  news: "Nothing filed today.", hazards: [{ text: "The stop is close.", severity: "high" }],
  position: { action: "tighten", stop: 796, exit_price: 0, why: "The reason is weakening." },
  urgent: { now: false, text: "" }, ...over,
});
test("the plan, the levels and the stop for the position are checked against what was sent", () => {
  const sent = D.request({ symbol: "SBIN", at: T0, price: { last: LAST, vwap: 802, dayHigh: 812, dayLow: 795 }, session: { time: "10:30" } }, { full: true, dossier: { symbol: "SBIN", quote: { upperCircuit: 880, lowerCircuit: 720 }, session: { levels: [796, 790] } }, position: position().snapshot });
  assert.deepEqual(sent.clock, { time: "10:30" }, "the clock and the dossier's session stand side by side");
  assert.deepEqual(/** @type {any} */ (sent).session, { levels: [796, 790] });
  const ctx = D.contextOf(sent, { last: LAST, atr: 9 });
  assert.deepEqual(D.problems(reply(), sent, ctx), []);
  const bad = (/** @type {Any} */ over) => D.problems(reply(over), sent, ctx).join("; ");
  assert.match(bad({ position: { action: "hold", stop: 790, exit_price: 0, why: "" } }), /further away than the coach's stop 796/, "a stop is never loosened");
  assert.match(bad({ position: { action: "hold", stop: 802, exit_price: 0, why: "" } }), /wrong side/);
  assert.match(bad({ plan: { side: "short", entry: 796, stop: 802, target: 790, target2: 0, why: "" } }), /while the trader holds the stock long/);
  assert.match(bad({ plan: { side: "long", entry: 802, stop: 796, target: 803, target2: 0, why: "" } }), /nearer than the stop/);
  assert.match(bad({ plan: { side: "long", entry: 0, stop: 0, target: 0, target2: 0, why: "" } }), /needs an entry/);
  const near = { ...sent, position: { .../** @type {Any} */ (sent).position, deskExitCoach: null, restingStop: { at: 797 } } };
  assert.match(D.problems(reply(), near, ctx).join(), /further away than the stop that rests/, "nor further than the stop that rests");
  const s = D.shown(reply(), sent, ctx, []);
  assert.deepEqual(s.forecast.map((f) => [f.horizon, f.level]), [["5 min", null], ["15 min", 796]], "in order of time; a price nobody sent is left out");
  assert.deepEqual(s.levels.map((l) => l.price), [802]);
  assert.equal(/** @type {Any} */ (s.position).stop, 796);
  const loose = { position: { action: "hold", stop: 790, exit_price: 0, why: "x" } };
  assert.equal(/** @type {Any} */ (D.shown(reply(loose), sent, ctx, D.problems(reply(loose), sent, ctx)).position).stop, null, "a stop that failed twice is not shown");
  // without a position there is no advice on one, whatever the model says
  const flat = D.request({ symbol: "SBIN", at: T0, price: { last: LAST } }, { full: false });
  assert.equal(D.shown(reply(), flat, D.contextOf(flat, { last: LAST }), []).position, null);
});

test("the chart of a full look: where the price turned is a level, a single bar is not", () => {
  const bar = (/** @type {number} */ c, /** @type {number} */ i) => ({ t: `10:${10 + i}`, o: c, h: c + 1, l: c - 1, c, v: 10 });
  const five = [800, 803, 808, 804, 801, 797, 802, 805].map(bar);
  const c = /** @type {Any} */ (D.chart(five, []));
  assert.deepEqual(c.turningPoints.today, { highs: [809], lows: [796] });
  assert.equal(c.todayFiveMinuteBars.rows.length, 8);
  assert.deepEqual(D.chart([], []), {});
  const sent = { price: { last: 800 }, ...D.chart(five, [{ t: "d", o: 700, h: 705, l: 695, c: 700 }]) };
  const ctx = D.contextOf(sent, { last: 800 });
  const level = (/** @type {number} */ price) => D.shown(reply({ levels: [{ price, kind: "support", why: "" }] }), sent, ctx, []).levels.length;
  assert.equal(level(796), 1);
  assert.equal(level(705), 0, "a bar of the month is not by itself a level");
});

test("a full look on switching on, on a press, when the position changes and after half an hour; a short one in between", () => {
  const last = /** @type {Any} */ ({ at: new Date(T0).toISOString(), held: "" });
  assert.equal(D.fullDue("call-change", null, "", T0), true);
  assert.equal(D.fullDue("switched-on", last, "", T0 + 1000), true);
  assert.equal(D.fullDue("manual", last, "", T0 + 1000), true);
  assert.equal(D.fullDue("move", last, "", T0 + 60000), false);
  assert.equal(D.fullDue("position", last, "long|150", T0 + 60000), true);
  assert.equal(D.fullDue("refresh", last, "", T0 + 31 * 60000), true);
});

test("the phone: an exit or an urgent word, as an opinion, not the same advice again within half an hour", () => {
  const shown = (/** @type {Any} */ over) => /** @type {Any} */ ({ position: { side: "long", action: "exit-now", stop: null, exitPrice: 800, why: "The reason is gone." }, urgent: "", ...over });
  const a = /** @type {Any} */ (D.phoneNote("SBIN", shown({}), { last: LAST, now: T0 }));
  assert.match(a.title, /DESK AI · EXIT ADVISED · SBIN/);
  assert.match(a.text, /Open long · price ₹800.00/);
  assert.match(a.note, /no order sent/);
  assert.equal(D.phoneNote("SBIN", shown({}), { last: LAST, now: T0 + 20 * 60000, before: { at: T0, kind: "long exit-now" } }), null);
  assert.ok(D.phoneNote("SBIN", shown({}), { last: LAST, now: T0 + 60000, before: { at: T0, kind: "long tighten" } }), "an exit does not wait for a milder word");
  assert.ok(D.phoneNote("SBIN", shown({}), { last: LAST, now: T0 + 60000, before: { at: T0, kind: "short exit-now" } }), "a turned position is another one");
  assert.equal(D.phoneNote("SBIN", shown({ position: null, urgent: "Results are out." }), { last: LAST, now: T0 + 5 * 60000, before: { at: T0, kind: "long exit-now" } }), null);
  assert.equal(D.phoneNote("SBIN", shown({ position: null }), { last: LAST, now: T0 }), null, "nothing urgent, nothing sent");
});

test("spending: a page's own reading is allowed only in the desk context; every other automatic request is still refused", () => {
  const src = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8");
  assert.match(src, /auto && req\.body\.desk === true \? \{ desk: true \}/);
  const guard = /** @type {Any} */ (new spend.SpendGuard({ enforce: true }));
  assert.equal(guard.allowed().ok, false);
  guard.run({ click: false, desk: true, route: "POST /admin/ai/live/SBIN" }, () => assert.equal(guard.allowed().ok, true));
  guard.run({ click: false, route: "POST /admin/ai/live/SBIN" }, () => assert.equal(guard.allowed().ok, false));
});

test("the day's paid AI is counted again from its tokens once a model's price is on file, and never upwards", () => {
  const { Engine } = require("../ai/engine");
  const saved = (/** @type {Any} */ day) => /** @type {Any} */ ({ now: () => T0, docs: { read: () => ({ day, recent: [] }), write() {} } });
  const day = (/** @type {string} */ model, usd = 3.1) => ({ date: "2027-01-01", by: { tradeai: { calls: 4, input: 100000, output: 20000, models: { [model]: 3, "google/gemma": 1 } } }, paid: { usd, assumed: usd, calls: 4 } });
  assert.deepEqual(new Engine(saved(day("claude-opus-5-6"))).day.paid, { usd: 0.8, assumed: 0, calls: 4 });
  assert.equal(new Engine(saved(day("claude-opus-5-6", 0.5))).day.paid.usd, 0.5);
  assert.deepEqual(new Engine(saved(day("some-unknown-model"))).day.paid, { usd: 2, assumed: 2, calls: 4 }, "still no price: counted at the dearest on file, and said so");
  // 1 Jan 2027: never below what was priced from the requests' own usage. $3.97 of which $0.10 was assumed: the tokens by feature leave
  // out the cache and the searches, and a restart made it $0.80, under a limit of $5
  const mixed = { date: "2027-01-01", by: { tradeai: { calls: 70, input: 100000, output: 20000, models: { "claude-opus-5-6": 69, "some-unknown-model": 1 } } }, paid: { usd: 3.97, assumed: 0.1, calls: 70 } };
  assert.deepEqual(new Engine(saved(mixed)).day.paid, { usd: 3.97, assumed: 0.1, calls: 70 }, "it stands as it was counted");
  assert.equal(new Engine(saved(new Engine(saved(mixed)).day)).day.paid.usd, 3.97, "and at the next restart too");
});

test("1 Jan 2027: the models the owner can pick have their list price; a long prompt on the small one is billed at its other price", () => {
  const { costOf, countedCost, priceOf } = require("../ai/prices");
  const u = { input: 1e6, output: 1e6 };
  assert.deepEqual([costOf({ model: "claude-fable-5-1", usage: u }).usd, costOf({ model: "claude-fable-5", usage: u }).usd, costOf({ model: "claude-opus-5", usage: u }).usd], [60, 60, 30]);
  assert.deepEqual(countedCost({ model: "no-such-model", usage: u }), { usd: 60, assumed: true }, "never under the dearest list price");
  assert.deepEqual([priceOf("claude-haiku-5-5"), priceOf("claude-haiku-5-5", 100001)], [[0.1, 0.5, 0.01], [0.5, 2.5, 0.05]]);
  assert.equal(costOf({ model: "claude-haiku-5-5", usage: { input: 90000, cacheRead: 20000, output: 1000 } }).usd, 0.0485);
  assert.equal(costOf({ model: "claude-haiku-5-5", usage: { input: 90000, output: 1000 } }).usd, 0.0095);
});

test("a second request that no model answered leaves the first answer standing", async () => {
  const G = require("../ai/grounded");
  let n = 0;
  const r = await G.askTwice(async () => ((n += 1) === 1 ? { data: { x: 1 } } : { data: null }), () => ["a wrong price"]);
  assert.deepEqual(r, { answer: { data: { x: 1 } }, problems: ["a wrong price"], asked: 2 });
});
