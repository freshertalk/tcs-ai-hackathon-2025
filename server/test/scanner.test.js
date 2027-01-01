"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validate, passes, describe } = require("../market/scanner");

const rising = (/** @type {number} */ n, from = 100, step = 0.5) => Array.from({ length: n }, (_, i) => from + i * step);

test("conditions are cleaned and bad ones refused", () => {
  assert.throws(() => validate([]), /at least one/);
  assert.throws(() => validate([/** @type {any} */ ({ type: "nope" })]), /Unknown/);
  assert.throws(() => validate([/** @type {any} */ ({ type: "rsi", a: 150 })]), /0 to 100/);
  const [c] = validate([/** @type {any} */ ({ type: "cross", fast: 250, slow: 10 })]);
  assert.deepEqual([c.fast, c.slow], [199, 200]);
  assert.equal(validate(Array(6).fill({ type: "streak" })).length, 6);
  assert.throws(() => validate(Array(7).fill({ type: "streak" })), /At most 6/);
});

test("a steady riser passes trend and momentum conditions, and fails the opposite ones", () => {
  const c = rising(260);
  const ok = (/** @type {any} */ list, today = 0.5) => passes(c, today, validate(list));
  assert.equal(ok([{ type: "ma", kind: "sma", period: 200, op: "above" }]), true);
  assert.equal(ok([{ type: "ma", kind: "ema", period: 20, op: "below" }]), false);
  assert.equal(ok([{ type: "rsi", period: 14, op: "above", a: 70 }]), true);
  assert.equal(ok([{ type: "high52", within: 1 }]), true);
  assert.equal(ok([{ type: "low52", within: 5 }]), false);
  assert.equal(ok([{ type: "streak", dir: "up", days: 5 }]), true);
  assert.equal(ok([{ type: "change", days: 20, op: "above", value: 4 }]), true);
  assert.equal(ok([{ type: "today", op: "above", value: 1 }]), false);
  // every condition must hold
  assert.equal(ok([{ type: "ma", period: 200, op: "above" }, { type: "today", op: "above", value: 1 }]), false);
});

test("a golden cross is found only within the window asked for", () => {
  // falling for 220 days, then rising fast: the 50-day crosses above the 200-day at some point
  const c = [...Array.from({ length: 220 }, (_, i) => 300 - i * 0.5), ...Array.from({ length: 120 }, (_, i) => 190 + i * 2)];
  const conds = (/** @type {number} */ within) => validate([/** @type {any} */ ({ type: "cross", kind: "sma", fast: 50, slow: 200, dir: "above", within })]);
  let crossAt = -1;
  for (let end = 201; end <= c.length; end += 1) {
    if (passes(c.slice(0, end), 0, conds(1))) {
      crossAt = end;
      break;
    }
  }
  assert.ok(crossAt > 0, "the cross happens");
  assert.equal(passes(c.slice(0, crossAt + 3), 0, conds(5)), true, "three sessions later, within 5");
  assert.equal(passes(c.slice(0, crossAt + 8), 0, conds(5)), false, "eight sessions later, not within 5");
  assert.match(describe(conds(5)[0]), /50-day SMA crossed above the 200-day in the last 5 sessions/);
});

test("1 Jan 2027: conditions on today's own session are read from the live quote; a stock without the figure does not pass", () => {
  const closes = Array.from({ length: 30 }, (_, i) => 100 + i);
  const conds = validate(/** @type {any} */ ([{ type: "vwap", op: "above" }, { type: "gap", op: "above", value: 0.5 }, { type: "dayhigh", within: 0.5 }, { type: "relvol", value: 1.5 }]));
  assert.deepEqual(conds, [{ type: "vwap", op: "above" }, { type: "gap", op: "above", value: 0.5 }, { type: "dayhigh", within: 0.5 }, { type: "relvol", value: 1.5 }]);
  assert.deepEqual(conds.map(describe), ["price above today's VWAP", "opened at least 0.5% from the previous close", "within 0.5% of today's high", "volume at least 1.5 times the usual by this time of day"]);
  const day = { last: 129, open: 128.8, high: 129.4, low: 127.9, prevClose: 128, vwap: 128.6, relVol: 2.1 };
  assert.equal(passes(closes, 0.8, conds, day), true);
  // each one alone decides
  assert.equal(passes(closes, 0.8, conds, { ...day, vwap: 129.5 }), false, "below the VWAP");
  assert.equal(passes(closes, 0.8, conds, { ...day, open: 128.2 }), false, "a gap of 0.16%");
  assert.equal(passes(closes, 0.8, conds, { ...day, high: 131 }), false, "1.5% under the high");
  assert.equal(passes(closes, 0.8, conds, { ...day, relVol: 1.2 }), false, "ordinary volume");
  // the other side of each
  const down = validate(/** @type {any} */ ([{ type: "vwap", op: "below" }, { type: "gap", op: "below", value: -0.5 }, { type: "daylow", within: 0.3 }]));
  assert.equal(passes(closes, -1, down, { last: 126.2, open: 127, high: 127.4, low: 126, prevClose: 128, vwap: 126.8, relVol: null }), true);
  assert.equal(passes(closes, -1, down, { last: 127.2, open: 127, high: 127.4, low: 126, prevClose: 128, vwap: 126.8 }), false);
  // no quote for the day, or a figure missing from it: never a pass, never a throw; the conditions on daily closes are untouched
  assert.equal(passes(closes, 0.8, conds), false);
  assert.equal(passes(closes, 0.8, conds, { ...day, vwap: null }), false);
  assert.equal(passes(closes, 0.8, validate(/** @type {any} */ ([{ type: "today", op: "above", value: 0.5 }]))), true);
  // refused when they make no sense
  assert.throws(() => validate(/** @type {any} */ ([{ type: "gap", value: "x" }])), /percentage/);
  assert.throws(() => validate(/** @type {any} */ ([{ type: "relvol", value: 0 }])), /number of times/);
  assert.throws(() => validate(/** @type {any} */ ([{ type: "dayhigh", within: -1 }])), /percentage/);
});

test("1 Jan 2027, the rest: the opening range, the average daily move, the futures' build-up and delivery", () => {
  const { avgMove } = require("../market/scanner");
  // closes that move 1% up and 1% down by turns: an average daily move of about 1%
  const closes = Array.from({ length: 30 }, (_, i) => (i % 2 ? 101 : 100));
  assert.ok(Math.abs(Number(avgMove(closes)) - 0.995) < 0.01);
  assert.equal(avgMove(closes.slice(0, 10)), null);
  const conds = validate(/** @type {any} */ ([{ type: "orb", dir: "above" }, { type: "move", op: "above", value: 0.8 }, { type: "range", value: 1.5 }, { type: "oi", kind: "long build-up" }, { type: "delivery", value: 1.3 }]));
  assert.deepEqual(conds.map(describe), [
    "price above the opening range (the first 15 minutes)",
    "average daily move at least 0.8%",
    "today's range at least 1.5 times its average daily move",
    "futures: long build-up",
    "delivery in the last session at least 1.3 times its own average",
  ]);
  const day = { last: 103, high: 103.2, low: 101.4, prevClose: 101, orHigh: 102.5, orLow: 101.4, avgMove: 1, build: "long build-up", delivery: 1.42 };
  assert.equal(passes(closes, 2, conds, day), true);
  assert.equal(passes(closes, 2, conds, { ...day, last: 102.5 }), false, "at the range's high is not above it");
  assert.equal(passes(closes, 2, conds, { ...day, orHigh: null }), false, "before 9:30 there is no opening range");
  assert.equal(passes(closes, 2, conds, { ...day, avgMove: 0.7 }), false, "a quiet stock");
  assert.equal(passes(closes, 2, conds, { ...day, high: 102.6 }), false, "a range of 1.2 times the usual");
  assert.equal(passes(closes, 2, conds, { ...day, build: "short covering" }), false);
  assert.equal(passes(closes, 2, conds, { ...day, build: null }), false, "not an F&O stock, or out of the session");
  assert.equal(passes(closes, 2, conds, { ...day, delivery: 1.1 }), false);
  assert.equal(passes(closes, 2, conds, { ...day, delivery: null }), false);
  // the other side
  const down = validate(/** @type {any} */ ([{ type: "orb", dir: "below" }, { type: "move", op: "below", value: 2 }]));
  assert.equal(passes(closes, -1, down, { last: 101.3, orHigh: 102.5, orLow: 101.4, avgMove: 1 }), true);
  assert.equal(passes(closes, -1, down, { last: 101.4, orHigh: 102.5, orLow: 101.4, avgMove: 1 }), false);
  assert.throws(() => validate(/** @type {any} */ ([{ type: "oi", kind: "anything" }])), /Choose the build-up/);
  assert.throws(() => validate(/** @type {any} */ ([{ type: "range", value: 0 }])), /number of times its usual/);
  assert.throws(() => validate(/** @type {any} */ ([{ type: "delivery" }])), /number of times its own average/);
  assert.throws(() => validate(/** @type {any} */ ([{ type: "move", value: 50 }])), /percentage/);
});
