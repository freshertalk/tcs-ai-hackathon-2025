"use strict";
// The pre-market lean and its record (server/worldlean.js, 30 Dec 2026): kept before the open, checked against the day's own open and
// close, and without weight anywhere until it has beaten chance.

const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const must = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};
const { WorldLean, recordOf, DOC, NEED } = require("../worldlean");
const { buildMarketForecast } = require("../market/premarket");
const P = require("../market/picks");

const at = (/** @type {string} */ date, /** @type {string} */ hm) => Date.parse(`${date}T${hm}:00+05:30`);
const quiet = { log() {}, error() {} };
function memDocs() {
  const m = new Map();
  return { read: (/** @type {any} */ n, f = null) => (m.has(n) ? JSON.parse(m.get(n)) : f), write: (/** @type {any} */ n, /** @type {any} */ v) => m.set(n, JSON.stringify(v)) };
}

test("the lean is kept once, between 9:00 and 9:14 on a trading day, and checked against the day's open and close", async () => {
  const w = { now: at("2026-12-29", "08:55"), asked: 0, candles: /** @type {any[]} */ ([]) };
  const docs = memDocs();
  const s = new WorldLean({
    forecast: async () => ({ available: true, lean: { score: 34, agreement: 71 }, open: { gapPct: 0.412 }, n: (w.asked += 1) }),
    daily: async () => w.candles,
    docs: /** @type {any} */ (docs),
    isTradingDay: (d) => d !== "2026-12-31",
    now: () => w.now,
    log: /** @type {any} */ (quiet),
  });
  await s.look();
  assert.equal(w.asked, 0, "too early");
  for (w.now = at("2026-12-29", "09:00"); w.now < at("2026-12-29", "09:20"); w.now += 15000) await s.look();
  assert.equal(w.asked, 1, "read once");
  assert.deepEqual(docs.read(DOC).days.map((/** @type {any} */ d) => [d.date, d.score, d.agreement, d.gapPct, d.dayPct]), [["2026-12-29", 34, 71, 0.41, undefined]]);
  assert.equal(s.record().n, 0);
  // the day opened up and fell from there: the gap is not the lean's to claim
  w.candles = [{ t: "2026-12-29", o: 25100, h: 25150, l: 24900, c: 24950 }];
  w.now = at("2026-12-29", "15:39");
  await s.look();
  assert.equal(docs.read(DOC).days[0].dayPct, undefined, "not before the day is over");
  w.now = at("2026-12-29", "15:45");
  await s.look();
  assert.equal(docs.read(DOC).days[0].dayPct, -0.6);
  assert.deepEqual([s.record().n, s.record().right, s.record().proven], [1, 0, false]);
  assert.match(s.record().text, /On 1 day with a lean the NIFTY closed on its side of the open 0 times \(30 days are needed to judge it\)/);
  // a holiday keeps nothing
  w.now = at("2026-12-31", "09:05");
  await s.look();
  assert.equal(docs.read(DOC).days.length, 1);
});

test("proven only when it is right on more days than chance explains; a day that went nowhere is not right; a small score names no side", () => {
  const days = (/** @type {number} */ n, /** @type {number} */ right, score = 40) => /** @type {any[]} */ (Array.from({ length: n }, (_, i) => ({ date: `d${i}`, score, dayPct: i < right ? 0.4 : -0.4 })));
  assert.equal(recordOf(days(NEED.days - 1, NEED.days - 1)).proven, false, "too few days");
  assert.equal(recordOf(days(40, 22)).proven, false, "55% of forty days is chance");
  assert.equal(recordOf(days(40, 27)).proven, false, "1 Jan 2027: looked at every day, a coin gets there one time in four");
  assert.equal(recordOf(days(40, 30)).proven, true);
  assert.equal(recordOf([...days(39, 26), /** @type {any} */ ({ date: "x", score: 40, dayPct: 0 })]).right, 26);
  assert.equal(recordOf(days(40, 40, 5)).n, 0);
});

test("an unproven lean is not firm, says so in the headline, and adds no points to the day's list", () => {
  const cues = { phase: "pre", nifty: { prevClose: 25000 }, kite: { gift: { id: "gift", available: true, last: 25200, changePct: 0.9 } } };
  const free = buildMarketForecast(/** @type {any} */ (cues));
  assert.equal(free.lean.firm, true);
  const held = buildMarketForecast(/** @type {any} */ ({ ...cues, record: { proven: false, text: "No." } }));
  assert.deepEqual([held.lean.firm, held.lean.score, must(held.lean.record).proven], [false, free.lean.score, false]);
  assert.match(held.headline, /the cues for the day lean UP \(\d+% agree\), a lean not proven yet$/);
  assert.equal(buildMarketForecast(/** @type {any} */ ({ ...cues, record: { proven: true, text: "Yes." } })).headline, free.headline);
  const df = { close: 100, atrPct: 2, ret20: 1 };
  const pts = (/** @type {any} */ world) => JSON.stringify(P.score(/** @type {any} */ (df), null, /** @type {any} */ ({ world })));
  assert.equal(pts({ score: 60, word: "up", firm: false, proven: false }), pts(null));
  assert.notEqual(pts({ score: 60, word: "up", firm: true, proven: true }), pts(null));
});
