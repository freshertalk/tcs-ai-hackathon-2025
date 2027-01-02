"use strict";
// Accuracy, session by session (2 Jan 2027): excursions, splits without looking ahead, and a fall said only when it is more than chance.
const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("../market/accuracy");
const B = require("../market/bench");

const day = (/** @type {number} */ i) => new Date(Date.UTC(2026, 5, 1 + i)).toISOString().slice(0, 10);
const trade = (/** @type {any} */ x) => ({ date: day(0), min: 600, side: "long", how: "time", R: 0.1, mfeR: 0.5, maeR: 0.3, ...x });

test("the furthest a trade went against it is counted to its stop, and is never less than the loss", () => {
  const t0 = Date.parse("2026-12-07T03:45:00Z");
  const bars = [[100, 100.2, 99.9, 100], [100, 100.5, 99.5, 100.2], [100.2, 101.2, 99.2, 101], [101, 102.5, 100.8, 102]].map(([o, h, l, c], i) => ({ t: t0 + i * 300000, o, h, l, c, v: 1 }));
  const F = B.frame(/** @type {any} */ (bars));
  const [won] = B.simulate(F, /** @type {any} */ ([{ i: 0, side: "long", stop: 99, rr: 2 }]), { slipPct: 0 }).trades;
  assert.deepEqual([won.how, won.mfeR, won.maeR], ["target", 2, 0.8]);
  const [lost] = B.simulate(F, /** @type {any} */ ([{ i: 0, side: "short", stop: 101, rr: 3 }]), { slipPct: 0 }).trades;
  assert.equal(lost.how, "stop");
  assert.equal(lost.maeR, 1);
  assert.ok(lost.grossR === -1);
});

test("splits: time of day, the market at the call's own minute, liquidity, sector; a small one is not shown", () => {
  const acc = A.newAcc();
  /** @type {[string, number][]} */ const asked = [];
  const of = { sector: "Banks", liquidity: "Most traded third", marketAt: (/** @type {string} */ d, /** @type {number} */ m) => (asked.push([d, m]), 0.5) };
  A.add(acc, Array.from({ length: 40 }, (_, i) => trade({ date: day(i % 20), min: 570, side: i % 2 ? "long" : "short", R: i % 2 ? 1 : -1, how: i % 2 ? "target" : "stop" })), of);
  A.add(acc, [trade({ min: 850 })], of);
  const e = A.engineOf("setups", acc);
  assert.deepEqual(e.splits.time.map((x) => [x.id, x.n]), [["9:15 to 10:00", 40]], "one trade after 2:00 is no record");
  assert.ok(asked.every(([, m]) => m === 570 || m === 850), "asked at the call's minute only");
  assert.equal(e.all.n, 41);
  assert.equal(e.splits.market, undefined, "20 and 21: both too few");
  assert.equal(e.splits.sector[0].id, "Banks");
  assert.equal(A.marketOf(0.5, "short"), "Against the trade");
  assert.equal(A.marketOf(null, "short"), "Not known");
});

test("a fall is said only when the last twenty sessions are below the ones before by more than chance", () => {
  const wave = (/** @type {number} */ n, /** @type {number} */ m) => Array.from({ length: n }, (_, i) => m + (i % 2 ? 0.1 : -0.1));
  assert.equal(A.drift(wave(60, 0.05), wave(20, 0.04)).down, false);
  assert.equal(A.drift(wave(60, 0.05), wave(20, -0.3)).down, true);
  assert.equal(A.drift(wave(60, 0.05), wave(20, 0.4)).down, false, "better is no fall");
  assert.deepEqual(A.drift(wave(19, 0), wave(20, -1)), { known: false, t: null, down: false });
});

test("before charges, and the stop against the charges: both known at the entry", () => {
  assert.deepEqual([0.3, 0.15, 0.08, 0.02, 0, undefined].map((c) => A.roomOf(c)), ["Under 5 times", "5 to 10 times", "10 to 20 times", "Over 20 times", "Not known", "Not known"]);
  const acc = A.newAcc();
  const of = { sector: "Banks", liquidity: "Most traded third", marketAt: () => 0 };
  A.add(acc, Array.from({ length: 80 }, (_, i) => trade({ date: day(i % 20), R: -0.1, costR: i % 2 ? 0.25 : 0.04 })), of);
  const e = A.engineOf("setups", acc);
  assert.equal(e.all.avgR, -0.1);
  assert.equal(e.all.grossR, 0.045, "the charges put back");
  assert.deepEqual(e.splits.room.map((x) => [x.id, x.n, x.grossR]), [["Under 5 times", 40, 0.15], ["Over 20 times", 40, -0.06]], "in the order of the distance");
});

test("no trade: only for calls that fell beyond chance and lose now, and it ends with the fall", () => {
  const rep = (/** @type {boolean} */ down, /** @type {number} */ avgR) => /** @type {any} */ ({ engines: [{ id: "daypicks", all: { avgR: -0.1, sessions: 254 }, lately: { avgR, sessions: 20 }, drift: { known: true, t: -2.3, down } }] });
  assert.match(/** @type {{ text: string }} */ (A.holdOf(rep(true, -0.255), "daypicks")).text, /^No trade: .* −0\.2[56]R each over the last 20 sessions \(−0\.10R over all 254\)/);
  assert.equal(A.holdOf(rep(false, -0.255), "daypicks"), null);
  assert.equal(A.holdOf(rep(true, 0.05), "daypicks"), null, "still pays");
  assert.equal(A.holdOf(rep(true, -0.2), "setups"), null);
  for (const none of [null, undefined, {}]) assert.equal(A.holdOf(/** @type {any} */ (none), "daypicks"), null);
});

test("a forecast's miss stands beside no change, and as a share of a usual day's range", () => {
  const days = new Map([[day(0), { eN: 10, eAbs: 2, rwAbs: 3, bIn: 7, bN: 10, hits: 3, judged: 5 }], [day(1), { eN: 0, eAbs: 0, rwAbs: 0, bIn: 0, bN: 0, hits: 0, judged: 0 }]]);
  const f = A.forecastOf("best:15", "x", { days }, 2);
  assert.deepEqual(f && f.all, { n: 10, sessions: 1, missPct: 0.2, stillPct: 0.3, missOfRange: 10, bandPct: 70, rightPct: 60, judged: 5 });
  assert.equal(A.forecastOf("best:15", "x", undefined, 2), null);
  const r = A.report({}, [f, null], 2);
  assert.deepEqual([r.engines, r.forecasts.length, r.falling], [[], 1, []]);
});
