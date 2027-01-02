"use strict";
// The next 60 minutes and the rest of the day (server/market/aheadrange.js). Pure arithmetic.

const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("../market/aheadrange");

test("the lines: the stock's usual 5-minute move times the half hour's distance, on NSE's price step, up and down alike", () => {
  // 10:00 AM: the bar that began at 9:55 (slot 8) has finished; the second half hour
  const a = /** @type {NonNullable<ReturnType<typeof A.aheadOf>>} */ (A.aheadOf({ price: 1000, sigmaPct: 0.1, slot: 8 }));
  assert.deepEqual(a.h60.pct, [0.29, 0.52]);
  assert.deepEqual([a.h60.up, a.h60.down, a.h60.minutes], [[1002.9, 1005.2], [997.1, 994.8], 60]);
  assert.deepEqual(/** @type {NonNullable<typeof a.rest>} */ (a.rest).pct, [0.6, 1.06]);
  assert.equal(/** @type {NonNullable<typeof a.rest>} */ (a.rest).minutes, (74 - 8) * 5);
  assert.deepEqual(a.held, A.HELD);
  // a livelier stock has wider lines, in proportion
  const b = /** @type {NonNullable<ReturnType<typeof A.aheadOf>>} */ (A.aheadOf({ price: 1000, sigmaPct: 0.2, slot: 8 }));
  assert.deepEqual(b.h60.pct, [0.57, 1.03]);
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

test("2 Jan 2027: a fast day widens every line, a slow one narrows it, and a usual one leaves it alone", () => {
  const at = (/** @type {import("../market/pace").Pace | null} */ pace) => /** @type {NonNullable<ReturnType<typeof A.aheadOf>>} */ (A.aheadOf({ price: 1000, sigmaPct: 0.2, slot: 20, pace }));
  const usual = at({ day: 0, recent: 0, last: 0 });
  assert.deepEqual({ ...usual, pace: null }, at(null)); // the same lines; only the pace itself is said
  const fast = at({ day: 1, recent: 1, last: 3 });
  const slow = at({ day: -0.5, recent: -0.5, last: 0 });
  for (const k of /** @type {const} */ (["h60", "rest"])) {
    const [f, u, s] = [fast, usual, slow].map((x) => /** @type {NonNullable<typeof x.rest>} */ (x[k]).pct);
    assert.ok(f[0] > u[0] && u[0] > s[0] && f[1] > u[1] && u[1] > s[1], k);
  }
  assert.equal(fast.h60.pct[0], Math.round(2.37 * 0.2 * Math.exp(0.293 + 0.166) * 100) / 100);
});

test("2 Jan 2027: the distance to the square-off shrinks through the day and follows the pace", () => {
  const at = (/** @type {number} */ slot, /** @type {number} */ day = 0) => /** @type {[number, number]} */ (A.exitPct({ sigmaPct: 0.1, slot, pace: { day, recent: 0, last: 0 } }));
  for (let s = 6; s < 72; s += 6) assert.ok(at(s)[0] < at(s - 6)[0] && at(s)[1] > at(s)[0], `slot ${s}`);
  assert.ok(Math.abs(at(0)[0] - 0.629) < 1e-9 && at(20, 1)[0] > at(20)[0] && at(20, -1)[0] < at(20)[0]);
  assert.equal(A.exitPct({ sigmaPct: 0.1, slot: 73 }), null, "the last bar before the square-off");
  assert.equal(A.exitPct({ sigmaPct: 0, slot: 3 }), null);
});

test("the lines carry the pace as the size of the moves: 1 is usual, and unknown is said as unknown", () => {
  const q = { price: 100, sigmaPct: 0.1, slot: 20 };
  assert.deepEqual(/** @type {NonNullable<ReturnType<typeof A.aheadOf>>} */ (A.aheadOf({ ...q, pace: { day: 0, recent: Math.log(4), last: 0 } })).pace, { day: 1, recent: 2 });
  assert.equal(/** @type {NonNullable<ReturnType<typeof A.aheadOf>>} */ (A.aheadOf(q)).pace, null);
});
