"use strict";
// One stock Zerodha has stopped streaming, on a stream that is otherwise live (29 Dec 2026): the newer polled price wins.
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
const { bootDay, DAY } = require("../perf/day");

test("a streamed price older than the polled one does not hide it; a fresh one still wins", async () => {
  const d = await bootDay();
  try {
    const m = d.made.market;
    d.setTime("10:30");
    await m.instruments();
    const token = m._token("SBIN");
    const tick = (/** @type {number} */ last) => ({ token, last, prevClose: 800, at: d.clock.t });
    must(m.ticker).state = "live";
    must(m.ticker).ticks.set(/** @type {NonNullable<typeof token>} */ (token), /** @type {any} */ (tick(805)));
    assert.equal((await m.quotes(["SBIN"])).quotes.SBIN.last, 805, "the stream's price of this moment");
    /**
     * @type {any}
     */
    const seen = [];
    must(m.ticker).on("tick", (t) => seen.push([t.last, t.polled]));
    // an hour on, not one tick more for this stock: its price has moved at Zerodha
    d.setTime("11:30");
    // @ts-expect-error - always true: it asks whether the method is there
    const truth = d.sim.inst.get ? must([...d.sim.inst.values()].find((x) => x.symbol === "SBIN")).last : null;
    const q = (await m.quotes(["SBIN"])).quotes.SBIN;
    assert.equal(q.last, truth);
    assert.ok(Math.abs(q.change - (q.last - q.prevClose)) < 0.011, "the change belongs to the same price");
    assert.equal(m._priceNow("SBIN"), truth);
    assert.deepEqual(seen, [[truth, true]], "the open pages and the positions are sent the newer price, once");
    await m.quotes(["SBIN"]);
    assert.equal(seen.length, 1);
    // the stream speaks again
    d.clock.t += 5000;
    must(m.ticker).ticks.set(/** @type {NonNullable<typeof token>} */ (token), /** @type {any} */ (tick(812)));
    assert.equal((await m.quotes(["SBIN"])).quotes.SBIN.last, 812);
  } finally {
    await d.close();
  }
});
