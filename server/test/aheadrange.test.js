"use strict";
// The next 60 minutes and the rest of the day (server/market/aheadrange.js). Pure arithmetic.

const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("../market/aheadrange");

test("the lines: the stock's usual 5-minute move times the half hour's distance, on NSE's price step, up and down alike", () => {
  // 10:00 AM: the bar that began at 9:55 (slot 8) has finished; the second half hour
  const a = /** @type {NonNullable<ReturnType<typeof A.aheadOf>>} */ (A.aheadOf({ price: 1000, sigmaPct: 0.1, slot: 8 }));
  assert.deepEqual(a.h60.pct, [0.28, 0.51]);
  assert.deepEqual([a.h60.up, a.h60.down, a.h60.minutes], [[1002.8, 1005.1], [997.2, 994.9], 60]);
  assert.deepEqual(/** @type {NonNullable<typeof a.rest>} */ (a.rest).pct, [0.61, 1.06]);
  assert.equal(/** @type {NonNullable<typeof a.rest>} */ (a.rest).minutes, (74 - 8) * 5);
  assert.deepEqual(a.held, A.HELD);
  // a livelier stock has wider lines, in proportion
  const b = /** @type {NonNullable<ReturnType<typeof A.aheadOf>>} */ (A.aheadOf({ price: 1000, sigmaPct: 0.2, slot: 8 }));
  assert.deepEqual(b.h60.pct, [0.56, 1.02]);
  // a price under ₹250 is stated on its own step
  const c = /** @type {NonNullable<ReturnType<typeof A.aheadOf>>} */ (A.aheadOf({ price: 100, sigmaPct: 0.1, slot: 8 }));
  assert.ok(c.h60.up.every((p) => p !== null && Math.abs(p * 100 - Math.round(p * 100)) < 1e-6));
});

test("the day: widest at the open, the rest of the day shrinks to the close, the last hour's 60 minutes end with the session", () => {
  const at = (/** @type {number} */ slot) => /** @type {NonNullable<ReturnType<typeof A.aheadOf>>} */ (A.aheadOf({ price: 500, sigmaPct: 0.12, slot }));
  assert.ok(at(0).h60.pct[0] > at(12).h60.pct[0], "the first half hour moves most");
  for (let b = 1; b < A.TABLE.rest.length; b += 1) assert.ok(A.TABLE.rest[b][0] < A.TABLE.rest[b - 1][0] && A.TABLE.rest[b][1] < A.TABLE.rest[b - 1][1], `half hour ${b}`);
  for (const q of [...A.TABLE.h60, ...A.TABLE.rest]) assert.ok(q[0] > 0 && q[1] > q[0]);
  assert.equal(/** @type {any} */ (at(61).rest).minutes, 65);
  assert.equal(at(62).rest, null, "with an hour or less left the two are one");
  assert.equal(at(70).h60.minutes, 20);
  assert.equal(at(73).h60.minutes, 5);
});

test("nothing is said without a price, the stock's usual move or the time, or after the last bar worth a range", () => {
  for (const x of [{ price: null, sigmaPct: 0.1, slot: 3 }, { price: 100, sigmaPct: 0, slot: 3 }, { price: 100, sigmaPct: null, slot: 3 }, { price: 100, sigmaPct: 0.1, slot: null }, { price: 100, sigmaPct: 0.1, slot: -1 }, { price: 100, sigmaPct: 0.1, slot: 74 }, { price: -5, sigmaPct: 0.1, slot: 3 }]) assert.equal(A.aheadOf(x), null);
});
