"use strict";
// An error of this server's own is never told as "Could not reach Zerodha" (server/ownfault.js), and a day that is not one
// is a bad request, not a failure.

const test = require("node:test");
const assert = require("node:assert/strict");
const { isOwnFault, whereOf } = require("../ownfault");
const { mountTrading } = require("../trading/routes");

test("our own mistakes against the network's", () => {
  const own = (() => {
    try {
      return undefined.price;
    } catch (e) {
      return e;
    }
  })();
  assert.equal(isOwnFault(own), true);
  assert.equal(isOwnFault(new RangeError("Invalid time value")), true);
  assert.match(whereOf(own), /undefined.*ownfault\.test/);
  // Node's fetch reports a network failure as a TypeError
  assert.equal(isOwnFault(Object.assign(new TypeError("fetch failed"), { cause: new Error("ECONNRESET") })), false);
  assert.equal(isOwnFault(new TypeError("terminated")), false);
  assert.equal(isOwnFault(new Error("connect ETIMEDOUT")), false);
  assert.equal(isOwnFault(null), false);
});

test("the trading routes say which of the two it was, and to check the order book after an order", async () => {
  const routes = {};
  const app = new Proxy({}, { get: (_, m) => (p, ...h) => (routes[`${m} ${p}`] = h[h.length - 1]) });
  const pass = (req, res, next) => next();
  const trading = { status: () => null.x, summary: () => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: new Error("ECONNRESET") })), place: () => null.x, journal: { docs: null } };
  mountTrading(app, { trading, ai: null, requireSuper: pass, limiter: () => pass, requireTrader: pass });
  const ask = async (key, method) => {
    const out = {};
    const res = { status: (s) => ((out.status = s), res), json: (b) => ((out.body = b), res) };
    const keep = console.error;
    console.error = () => {};
    try {
      await routes[key]({ method, trading, user: { email: "owner@example.com" }, body: {}, query: {}, params: {} }, res);
    } finally {
      console.error = keep;
    }
    return out;
  };
  const mine = await ask("get /api/admin/trading/status", "GET");
  assert.equal(mine.status, 500);
  assert.match(mine.body.message, /error of its own; Zerodha is not the cause\.$/);
  const net = await ask("get /api/admin/trading/summary", "GET");
  assert.equal(net.status, 502);
  assert.equal(net.body.message, "Could not reach Zerodha.");
  const order = await ask("post /api/admin/trading/orders", "POST");
  assert.equal(order.status, 500);
  assert.match(order.body.message, /check the order book before trying again/);
});
