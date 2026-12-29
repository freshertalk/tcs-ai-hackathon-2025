"use strict";
// One stock Zerodha has stopped streaming, on a stream that is otherwise live (29 Dec 2026): the newer polled price wins.
const test = require("node:test");
const assert = require("node:assert/strict");
const { bootDay, DAY } = require("../perf/day");

test("a streamed price older than the polled one does not hide it; a fresh one still wins", async () => {
  const d = await bootDay();
  try {
    const m = d.made.market;
    d.setTime("10:30");
    await m.instruments();
    const token = m._token("SBIN");
    const tick = (last) => ({ token, last, prevClose: 800, at: d.clock.t });
    m.ticker.state = "live";
    m.ticker.ticks.set(token, tick(805));
    assert.equal((await m.quotes(["SBIN"])).quotes.SBIN.last, 805, "the stream's price of this moment");
    const seen = [];
    m.ticker.on("tick", (t) => seen.push([t.last, t.polled]));
    // an hour on, not one tick more for this stock: its price has moved at Zerodha
    d.setTime("11:30");
    const truth = d.sim.inst.get ? [...d.sim.inst.values()].find((x) => x.symbol === "SBIN").last : null;
    const q = (await m.quotes(["SBIN"])).quotes.SBIN;
    assert.equal(q.last, truth);
    assert.ok(Math.abs(q.change - (q.last - q.prevClose)) < 0.011, "the change belongs to the same price");
    assert.equal(m._priceNow("SBIN"), truth);
    assert.deepEqual(seen, [[truth, true]], "the open pages and the positions are sent the newer price, once");
    await m.quotes(["SBIN"]);
    assert.equal(seen.length, 1);
    // the stream speaks again
    d.clock.t += 5000;
    m.ticker.ticks.set(token, tick(812));
    assert.equal((await m.quotes(["SBIN"])).quotes.SBIN.last, 812);
  } finally {
    await d.close();
  }
});
