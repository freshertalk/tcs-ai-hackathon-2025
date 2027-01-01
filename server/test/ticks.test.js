"use strict";
// NSE's price steps by band (market/ticks.js) and the readings that quote a price: each one names a price the exchange takes.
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
const { bandTick, onBand, onStep, stepOf } = require("../market/ticks");
const { coach, newMemory } = require("../trading/exitcoach");
const { buildOutlook } = require("../market/outlook");

const onIts = (/** @type {number} */ p) => Math.abs(p / bandTick(p) - Math.round(p / bandTick(p))) < 1e-6;

test("the step follows the price band; an index, a future and an option keep their 5 paise", () => {
  assert.deepEqual([249.99, 250, 999.95, 1000, 4999.9, 5000, 10000, 20000].map(bandTick), [0.01, 0.05, 0.05, 0.1, 0.1, 0.5, 1, 5]);
  assert.equal(onBand(1200.07), 1200.1);
  assert.equal(onBand(null), null);
  assert.equal(onStep(24013.37, { index: true }), 24013.35);
  assert.equal(onStep(24013.37, {}), 24015);
  assert.equal(stepOf(87.4, { exchange: "NFO" }), 0.05);
  assert.equal(stepOf(87.4, { exchange: "NSE" }), 0.01);
});

test("the exit coach's stop and target for a dear stock are prices of its band", () => {
  const entryAt = Date.parse("2026-11-12T04:30:00Z");
  const bars = Array.from({ length: 30 }, (_, i) => ({ t: entryAt + i * 60000, o: 1240 + i * 0.37, h: 1241.13 + i * 0.37, l: 1239.21 + i * 0.37, c: 1240.31 + i * 0.37, v: 1000 }));
  const pos = { symbol: "DEAR", exchange: "NSE", product: "MIS", side: "long", qty: 20, avg: 1240.3, entryAt };
  const r = coach(pos, bars, { last: 1251.2, bid: 1251.1, ask: 1251.2 }, { now: entryAt + 30 * 60000, memory: newMemory(pos) });
  assert.ok(onIts(r.stop), `the stop ${r.stop}`);
  assert.ok(onIts(r.target), `the target ${r.target}`);
  assert.equal(r.exit.how, "limit", "still holding: the next target");
});

test("the outlook's plan and pivots stand on the stock's step, an index's on 5 paise", () => {
  const candles = Array.from({ length: 80 }, (_, i) => ({ t: new Date(Date.UTC(2026, 6, 1) + i * 86400000).toISOString().slice(0, 10), o: 1500 + i * 3.17, h: 1512.33 + i * 3.17, l: 1493.21 + i * 3.17, c: 1506.77 + i * 3.17, v: 1e6 }));
  const o = buildOutlook({ candles, direction: /** @type {any} */ ("up") });
  const prices = [must(o.range).low, must(o.range).high, ...Object.values(/** @type {NonNullable<typeof o.pivots>} */ (o.pivots)), ...Object.values(/** @type {NonNullable<typeof o.plans>} */ (o.plans)).flatMap((p) => (p ? [p.entry, p.stop, ...p.targets] : []))].filter((x) => typeof x === "number");
  assert.ok(prices.length > 8);
  assert.deepEqual(prices.filter((p) => !onIts(p)), []);
  const ix = buildOutlook({ candles, index: true });
  assert.ok(Object.values(/** @type {NonNullable<typeof ix.pivots>} */ (ix.pivots)).some((p) => !onIts(p)), "an index level is not forced onto a stock's step");
});
