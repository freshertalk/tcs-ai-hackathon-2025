"use strict";
// The price when a slow answer arrives (server/ai/arrival.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { onArrival, gone } = require("../ai/arrival");
const { combine } = require("../ai/ensemble");
const { surely } = require("./helpers/surely");

const ai = (/** @type {number} */ ms, /** @type {number} */ last) => (/** @type {any} */ ({ now: () => ms, market: { quotes: async (/** @type {string[]} */ [s]) => ({ quotes: { [s]: { last } } }) } }));

test("an answer within twenty seconds is shown as it is; a slower one says how far the price moved", async () => {
  assert.equal(await onArrival(ai(20000, 1010), { symbol: "SBIN", askedAt: 0, last: 1000 }), null);
  assert.deepEqual(await onArrival(ai(35000, 1006), { symbol: "SBIN", askedAt: 0, last: 1000 }), { last: 1006, movedPct: 0.6, note: "The price has moved +0.60% since it was asked (₹1000 then, ₹1006 now)." });
  assert.match(surely((await onArrival(ai(35000, 1000), { symbol: "SBIN", askedAt: 0, last: 1000 }))).note, /has not moved/);
  const down = /** @type {any} */ ({
    now: () => 35000,
    market: {
      quotes: async () => {
        throw new Error("not connected");
      },
    },
  });
  assert.equal(await onArrival(down, { symbol: "SBIN", askedAt: 0, last: 1000 }), null);
});

test("a plan is gone when the price has run past its entry or reached its stop, on either side", () => {
  const long = { side: "long", entry: 1002, stop: 994 };
  assert.equal(gone(long, 1000, 1003), "", "at the entry");
  assert.match(gone(long, 1000, 1005), /already passed its entry of 1002/);
  assert.match(gone(long, 1000, 993), /beyond its stop of 994/);
  const short = { side: "short", entry: 998, stop: 1006 };
  assert.match(gone(short, 1000, 995), /already passed its entry of 998/);
  assert.match(gone(short, 1000, 1007), /beyond its stop/);
  assert.equal(gone({ side: "long", entry: 990, stop: 982 }, 1000, 1001), "", "a pullback still waits");
  assert.equal(gone(/** @type {any} */ (null), 1000, 1010), "");
});

test("AI Live does not call a side whose entry went by while the model was thinking", () => {
  const plan = { side: "long", entry: 1000, stop: 996, targets: [1006, 1010] };
  const det = { lean: "up", confidence: 90, gates: [], last: 1000, window: { low: 990, high: 1010 }, plans: { long: plan } };
  const checkPlan = () => ({ status: "passed", checks: [] });
  const run = (/** @type {number | null} */ now) => combine({ kind: "live", det: /** @type {any} */ (det), votes: [], ctx: /** @type {any} */ ({ last: 1000, atr: 20, checkPlan, now }) });
  assert.equal(run(null).call, "long");
  const late = run(1003);
  assert.equal(late.call, "wait");
  assert.match(surely(late.plans.long.checks)[0].detail, /already passed its entry/);
});
