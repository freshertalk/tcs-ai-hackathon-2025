"use strict";
// SENSEX beside the NIFTY: in the market's context, shown and never counted in the tide. Made-up quotes.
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
const { buildContext, contextKeys } = require("../market/context");

test("the context asks BSE for the SENSEX and reports it without changing the tide", () => {
  const now = Date.parse("2026-11-12T05:00:00Z");
  const plan = contextKeys(now);
  assert.ok(plan.keys.includes("BSE:SENSEX"));
  assert.ok(plan.streamable.some((x) => x.symbol === "SENSEX"));
  const nifty = { last: 25100, open: 25000, high: 25120, low: 24980, prevClose: 25000 };
  const without = buildContext({ quotes: /** @type {any} */ ({ [plan.nifty]: nifty }), plan, nowMs: now });
  const withIt = buildContext({ quotes: /** @type {any} */ ({ [plan.nifty]: nifty, "BSE:SENSEX": { last: 82000, prevClose: 81000 } }), plan, nowMs: now });
  assert.equal(without.sensex, null);
  assert.deepEqual(withIt.sensex, { last: 82000, prevClose: 81000, changePct: 1.23 });
  assert.equal(must(withIt.tide).score, must(without.tide).score);
  assert.equal(withIt.items[1].id, "sensex");
});
