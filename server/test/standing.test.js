"use strict";
// The record decides the words (docs/architecture/51-the-record-decides.md). Pure functions and made-up figures: no network, no order.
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
const ST = require("../market/standing");
const T = require("../market/tradecore");
const P = require("../market/promises");
const { BUILT_IN } = require("../market/callproof");

test("in play is said only for a record that made money after charges, clear of chance, over twenty sessions", () => {
  const good = { sessions: 60, calls: 8000, net: 0.06, t: 3.2 };
  assert.equal(ST.standOf(good), "proven");
  assert.equal(ST.standOf({ ...good, t: 2.9 }), "not proven");
  assert.equal(ST.standOf({ ...good, t: null }), "not proven", "no error measured is no proof");
  assert.equal(ST.standOf({ ...good, sessions: 19 }), "not proven");
  assert.equal(ST.standOf({ ...good, net: 0 }), "not proven");
  assert.equal(ST.standOf(BUILT_IN), "losing");
  assert.equal(ST.standOf(/** @type {any} */ (null)), "not proven");
  assert.deepEqual(["long", "short", "wait-long", "wait", "x"].map((s) => ST.callWord(s, ST.standing(BUILT_IN))), ["LONG side, watch only", "SHORT side, watch only", "WAIT, long side", "WAIT, no edge", "Off"]);
  assert.equal(ST.callWord("long", ST.standing(good)), "LONG in play");
});

test("the live call keeps its state, plan and score; only its words follow the record", () => {
  const day = { available: true, state: "short", headline: "Short — in play", detail: "Below VWAP.", plan: { entry: 100 }, score: -60 };
  const w = ST.withStanding(day, BUILT_IN);
  assert.deepEqual([w.state, w.score, w.plan, w.headline], ["short", -60, day.plan, "Short side, watch only"]);
  assert.match(/** @type {NonNullable<typeof w.detail>} */ (w.detail), /^Below VWAP\. Watch it, do not enter on this alone: such calls lost 0\.05% each after charges \(9,915 calls, 59 sessions\)\.$/);
  assert.equal(day.headline, "Short — in play", "the call itself is not changed");
  const sure = ST.withStanding(day, { sessions: 60, calls: 8000, net: 0.06, t: 3.2 });
  assert.deepEqual([sure.headline, must(sure.stand).act], ["Short — in play", true]);
  assert.equal(ST.withStanding({ ...day, state: "wait", headline: "Wait" }, BUILT_IN).headline, "Wait");
  assert.deepEqual(ST.withStanding(/** @type {any} */ ({ available: false }), BUILT_IN), { available: false });
});

test("31 Dec 2026: a score is asked for its own record: whether a higher one did better, a session at a time", () => {
  const days = (/** @type {number} */ n, /** @type {number} */ hi, /** @type {number} */ lo) => Array.from({ length: n }, (_, i) => ({ hi: { n: 10, net: hi + (i % 3) / 50 }, lo: { n: 30, net: lo + (i % 4) / 50 } }));
  const early = ST.sortsOf(days(12, 0.3, -0.1));
  assert.deepEqual([early.word, early.sessions, early.text], ["too early", 12, "too few sessions to say whether a higher score does better (12 of 20)"]);
  const yes = ST.sortsOf(days(24, 0.3, -0.1));
  assert.deepEqual([yes.word, yes.sessions], ["sorts", 24]);
  assert.match(yes.text, /^higher scores have done better: \+0\.32% a call against −0\.07% for the rest \(24 sessions\)$/);
  assert.equal(ST.sortsOf(days(24, -0.3, 0.1)).word, "backwards");
  // the same on average, with days that differ: not shown, and said in R where the record is kept in R
  const flat = ST.sortsOf(Array.from({ length: 30 }, (_, i) => ({ hi: { n: 5, net: i % 2 ? 0.4 : -0.5 }, lo: { n: 5, net: -0.04 } })), "R");
  assert.deepEqual([flat.word, flat.text], ["not shown", "a higher score has not done better: −0.05R a call against −0.04R for the rest (30 sessions)"]);
  // a session without both kinds of call is left out; nothing at all is "too early"
  assert.equal(ST.sortsOf([{ hi: { n: 3, net: 1 }, lo: /** @type {any} */ (null) }, { hi: { n: 0, net: null }, lo: { n: 4, net: 0 } }]).sessions, 0);
  assert.equal(ST.sortsOf(/** @type {any} */ (null)).word, "too early");
  // the call's standing carries it where its record keeps it
  assert.deepEqual(ST.standing({ ...BUILT_IN, score: yes }).score, { word: "sorts", text: yes.text });
  assert.equal(ST.standing(BUILT_IN).score, undefined);
});

test("an unproven set-up earns no credit and never says enter", () => {
  const f = { state: "long", detail: "", tide: 30, withDaily: true, volumePace: 1.5, rangeUsedPct: 40, rr: 2.1, min: 615 };
  const named = T.gradeOf(/** @type {any} */ ({ ...f, setup: { id: "orb", name: "Opening-range breakout", proof: "not proven" } }));
  const bare = T.gradeOf(/** @type {any} */ (f));
  assert.equal(named.score, bare.score, "a name alone is worth nothing");
  assert.deepEqual([named.action, named.checks[0].ok], ["watch", false]);
  assert.match(named.headline, /Watch or paper only: nothing proven is behind it yet\.$/);
  const sure = T.gradeOf(/** @type {any} */ ({ ...f, setup: { id: "orb", name: "Opening-range breakout", proof: "proven" } }));
  assert.deepEqual([sure.action, sure.grade, sure.score], ["enter", "A", 100]);
  assert.equal(T.gradeOf(/** @type {any} */ ({ ...f, stand: { act: true } })).action, "enter", "or the live call's own proven record");
});

test("a range that broke its promise is widened by what it fell short, never more than 1.6 times", () => {
  assert.ok(Math.abs(P.widthOf(70) - 1.036) < 0.005 && Math.abs(P.widthOf(99) - 2.576) < 0.01);
  assert.equal(P.stretchOf({ verdict: "kept", promise: 68, held: 60 }), 1);
  assert.equal(P.stretchOf({ verdict: "broken", promise: 68, held: 55 }), 1.32);
  assert.equal(P.stretchOf({ verdict: "broken", promise: 68, held: 10 }), 1.6);
  assert.equal(P.stretchOf(null), 1);
});
