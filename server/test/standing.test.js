"use strict";
// The record decides the words (docs/architecture/51-the-record-decides.md). Pure functions and made-up figures: no network, no order.
const test = require("node:test");
const assert = require("node:assert/strict");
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
  assert.equal(ST.standOf(null), "not proven");
  assert.deepEqual(["long", "short", "wait-long", "wait", "x"].map((s) => ST.callWord(s, ST.standing(BUILT_IN))), ["LONG side, watch only", "SHORT side, watch only", "WAIT, long side", "WAIT, no edge", "Off"]);
  assert.equal(ST.callWord("long", ST.standing(good)), "LONG in play");
});

test("the live call keeps its state, plan and score; only its words follow the record", () => {
  const day = { available: true, state: "short", headline: "Short — in play", detail: "Below VWAP.", plan: { entry: 100 }, score: -60 };
  const w = ST.withStanding(day, BUILT_IN);
  assert.deepEqual([w.state, w.score, w.plan, w.headline], ["short", -60, day.plan, "Short side, watch only"]);
  assert.match(w.detail, /^Below VWAP\. Watch it, do not enter on this alone: such calls lost 0\.04% each after charges \(19,001 calls, 59 sessions\)\.$/);
  assert.equal(day.headline, "Short — in play", "the call itself is not changed");
  const sure = ST.withStanding(day, { sessions: 60, calls: 8000, net: 0.06, t: 3.2 });
  assert.deepEqual([sure.headline, sure.stand.act], ["Short — in play", true]);
  assert.equal(ST.withStanding({ ...day, state: "wait", headline: "Wait" }, BUILT_IN).headline, "Wait");
  assert.deepEqual(ST.withStanding({ available: false }, BUILT_IN), { available: false });
});

test("an unproven set-up earns no credit and never says enter", () => {
  const f = { state: "long", detail: "", tide: 30, withDaily: true, volumePace: 1.5, rangeUsedPct: 40, rr: 2.1, min: 615 };
  const named = T.gradeOf({ ...f, setup: { id: "orb", name: "Opening-range breakout", proof: "not proven" } });
  const bare = T.gradeOf(f);
  assert.equal(named.score, bare.score, "a name alone is worth nothing");
  assert.deepEqual([named.action, named.checks[0].ok], ["watch", false]);
  assert.match(named.headline, /Watch or paper only: nothing proven is behind it yet\.$/);
  const sure = T.gradeOf({ ...f, setup: { id: "orb", name: "Opening-range breakout", proof: "proven" } });
  assert.deepEqual([sure.action, sure.grade, sure.score], ["enter", "A", 100]);
  assert.equal(T.gradeOf({ ...f, stand: { act: true } }).action, "enter", "or the live call's own proven record");
});

test("a range that broke its promise is widened by what it fell short, never more than 1.6 times", () => {
  assert.ok(Math.abs(P.widthOf(70) - 1.036) < 0.005 && Math.abs(P.widthOf(99) - 2.576) < 0.01);
  assert.equal(P.stretchOf({ verdict: "kept", promise: 68, held: 60 }), 1);
  assert.equal(P.stretchOf({ verdict: "broken", promise: 68, held: 55 }), 1.32);
  assert.equal(P.stretchOf({ verdict: "broken", promise: 68, held: 10 }), 1.6);
  assert.equal(P.stretchOf(null), 1);
});
