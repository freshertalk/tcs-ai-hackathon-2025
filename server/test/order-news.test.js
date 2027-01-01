"use strict";
// Every order update reaches the pages, the day's 21st as much as its first (29 Dec 2026).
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
const { bootDay } = require("../perf/day");

test("the pages are told of every order update, past the 20 the server keeps", async () => {
  const d = await bootDay();
  try {
    const { live, market } = d.made;
    /**
     * @type {string[]}
     */
    const heard = [];
    const publish = live.publish.bind(live);
    live.publish = (topic, ...rest) => {
      heard.push(topic);
      return publish(topic, ...rest);
    };
    live.tick();
    for (let i = 1; i <= 30; i += 1) {
      must(market.ticker).emit("text", { type: "order", data: { order_id: String(i), status: "OPEN", tradingsymbol: "SBIN", transaction_type: "BUY", quantity: 1 } });
      heard.length = 0;
      live.tick();
      assert.ok(heard.includes("trading"), `update ${i} was not announced`);
    }
  } finally {
    await d.close();
  }
});
