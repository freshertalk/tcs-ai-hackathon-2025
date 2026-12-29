"use strict";
// Every order update reaches the pages, the day's 21st as much as its first (29 Dec 2026).
const test = require("node:test");
const assert = require("node:assert/strict");
const { bootDay } = require("../perf/day");

test("the pages are told of every order update, past the 20 the server keeps", async () => {
  const d = await bootDay();
  try {
    const { live, market } = d.made;
    const heard = [];
    const publish = live.publish.bind(live);
    live.publish = (topic, ...rest) => {
      heard.push(topic);
      return publish(topic, ...rest);
    };
    live.tick();
    for (let i = 1; i <= 30; i += 1) {
      market.ticker.emit("text", { type: "order", data: { order_id: String(i), status: "OPEN", tradingsymbol: "SBIN", transaction_type: "BUY", quantity: 1 } });
      heard.length = 0;
      live.tick();
      assert.ok(heard.includes("trading"), `update ${i} was not announced`);
    }
  } finally {
    await d.close();
  }
});
