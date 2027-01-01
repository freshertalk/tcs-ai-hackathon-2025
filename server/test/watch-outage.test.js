"use strict";
// Zerodha goes silent mid-session: the Watchlist does not keep showing a trade to take (29 Dec 2026).
const test = require("node:test");
const assert = require("node:assert/strict");
const { bootDay } = require("../perf/day");

test("a live call that cannot be read again is dropped, with its entry and stop, and the prices are named as not read", async () => {
  const d = await bootDay();
  try {
    await d.req("PUT", "/api/admin/market/watchlist", { cookie: d.admin, body: /** @type {any} */ ({ symbols: d.symbols }) });
    const board = async () => (await d.req("GET", "/api/admin/market/watchboard", { cookie: d.admin })).json;
    d.setTime("10:30");
    let b = await board();
    for (let i = 0; i < 20 && !b.rows.every((/** @type {any} */ r) => r.live && r.live.available); i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      b = await board();
    }
    assert.ok(b.rows.some((/** @type {any} */ r) => r.live.state === "long" || r.live.state === "short"), "a trade is in play");
    assert.equal(b.failed.quotes, undefined);
    d.made.market._kite().fetch = () => Promise.reject(new TypeError("fetch failed"));
    d.setTime("10:32");
    b = await board();
    assert.ok(b.failed.quotes, "said at once");
    d.setTime("10:36");
    b = await board();
    for (const r of b.rows) {
      assert.equal(r.live.available, false, r.symbol);
      assert.match(r.live.reason, /minutes old and could not be read again/);
      assert.equal(r.live.plan, undefined);
      assert.equal(r.live.state, undefined);
    }
  } finally {
    await d.close();
  }
});
