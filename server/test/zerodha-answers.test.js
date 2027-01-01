"use strict";
// 1 January 2027: a figure in Zerodha's answer that is missing or is no number is "not known", never 0 (server/trading/checks.js).
// New entries wait for it; an exit, a stop and "Exit all" never do. On the simulated Zerodha: no real order, no network.

const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);
const { boot } = require("./chattrade-helpers");
const C = require("../trading/checks");
const { KiteBroker } = require("../trading/broker");

let n = 0;
const ref = () => `za-${process.pid}-${String(++n).padStart(6, "0")}`;
const quiet = () => {
  /**
   * @type {any[]}
   */
  const lines = [];
  C._reset(/** @type {any} */ ({ warn: (/** @type {any} */ x) => lines.push(x) }));
  return lines;
};
const answer = (/** @type {any} */ data) => ({ ok: true, status: 200, json: async () => ({ status: "success", data }), text: async () => "" });

/**
 * The desk with two positions open, and `spoil(path, data)` changing what Zerodha answers.
 * @param {test.TestContext} t
 */
async function desk(t) {
  const lines = quiet();
  const s = harness(await boot());
  t.after(() => {
    C._reset();
    return s.close();
  });
  s.lines = lines;
  s.t = s.made.trading;
  s.t.livePositions = () => s.t.positions(); // as twenty seconds later: the live book's own copy is no longer young enough
  await s.switchOn();
  s.place = (/** @type {any} */ x) => s.t.place({ confirm: true, exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", type: "MARKET", clientRef: ref(), ...x }, "o@t");
  s.exit = (/** @type {any} */ x) => s.t.exit({ confirm: true, exchange: "NSE", symbol: "SBIN", product: "MIS", clientRef: ref(), ...x }, "o@t");
  s.qty = (/** @type {any} */ y) => (s.sim.position(y) || { quantity: 0 }).quantity;
  s.spoil = (/** @type {any} */ path, /** @type {any} */ change) => {
    const route = s.sim._route.bind(s.sim);
    s.sim._route = async (/** @type {any} */ u, /** @type {string} */ m, /** @type {any} */ f) => {
      const r = await route(u, m, f);
      if (m !== "GET" || u.pathname !== path) return r;
      const { data } = await r.json();
      return answer(change(structuredClone(data)));
    };
    s.t.readCache && s.t.readCache.invalidate("test");
  };
  return s;
}
const spoilRow = (/** @type {string} */ symbol, /** @type {any} */ change) => (/** @type {any} */ d) => {
  for (const part of ["net", "day"]) for (const p of d[part] || []) if (p.tradingsymbol === symbol) change(p);
  return d;
};

test("a position whose quantity is missing is worked out from what was bought and sold", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 10 });
  s.spoil("/portfolio/positions", spoilRow("SBIN", (/** @type {any} */ p) => delete p.quantity));
  const { net } = await s.t.positions();
  assert.equal(net.find((/** @type {any} */ p) => p.symbol === "SBIN").quantity, 10);
  assert.equal(s.lines.length, 1, "said once");
  await s.t.positions();
  assert.equal(s.lines.length, 1);
  assert.match(s.lines[0], /positions: quantity is missing/);
  assert.doesNotMatch(s.lines[0], /10|SBIN/, "no figure and no holding in the log");
});

test("a position that cannot be read at all is not closed: its stop stays, a new entry waits, and the way out is open", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 10, stop: 780 });
  await s.place({ symbol: "INFY", quantity: 5 });
  await s.place({ side: "SELL", type: "SL-M", quantity: 10, trigger: 780, reduceOnly: true });
  await s.t.positions();
  s.spoil("/portfolio/positions", spoilRow("SBIN", (/** @type {any} */ p) => {
    p.quantity = "n/a";
    p.buy_quantity = null;
  }));
  await assert.rejects(() => s.t.positions(), /could not be read whole/);
  await s.t.sweep();
  assert.equal(s.sim.live("SBIN").length, 1, "the stop-loss still stands");
  await assert.rejects(() => s.place({ symbol: "TCS", quantity: 1, type: "LIMIT", price: 100 }), /could not be read/);
  // the page keeps the line that was read, with the reason
  const sum = await s.t.summary();
  assert.deepEqual(sum.positions.net.map((/** @type {any} */ p) => p.symbol), ["INFY"]);
  assert.match(sum.errors.positions, /could not be read/);
  // the other position closes, and so does this one: by what was last seen held
  await s.exit({ symbol: "INFY" });
  assert.equal(s.qty("INFY"), 0);
  await s.exit({});
  assert.equal(s.qty("SBIN"), 0);
  assert.equal(s.sim.live("SBIN").length, 0, "and its stop went with it");
});

test("Exit all: an order book or a position line that cannot be read holds up nothing else", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 10 });
  await s.place({ symbol: "INFY", quantity: 5 });
  await s.t.positions();
  s.sim.fail({ method: "GET", path: /^\/orders$/, status: 500 });
  const r = await s.t.exitAll({ confirm: "EXIT ALL", cancelOpen: true, clientRef: ref() }, "o@t");
  assert.equal(s.qty("SBIN"), 0, JSON.stringify(r.results));
  assert.equal(s.qty("INFY"), 0);
  assert.equal(r.ok, false, "and it says that the waiting orders were not looked at");
  assert.match(r.results.find((/** @type {any} */ x) => x.kind === "cancel").error, /look in Kite/);

  const u = await desk(t);
  await u.place({ quantity: 10 });
  await u.place({ symbol: "INFY", quantity: 5 });
  await u.t.positions();
  u.spoil("/portfolio/positions", spoilRow("SBIN", (/** @type {any} */ p) => {
    p.quantity = null;
    p.sell_quantity = "?";
  }));
  await u.t.exitAll({ confirm: "EXIT ALL", cancelOpen: true, clientRef: ref() }, "o@t");
  assert.equal(u.qty("INFY"), 0);
  assert.equal(u.qty("SBIN"), 0);
});

test("an order book with an unreadable count is unread, not \"nothing filled\": the exit goes by the positions", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 10 });
  s.spoil("/orders", (/** @type {any[]} */ d) => d.map((o) => ({ ...o, filled_quantity: "ten" })));
  await assert.rejects(() => s.t.orders(), /order book could not be read whole/);
  assert.equal((await s.t.sweep()).skipped.includes("could not be read"), true);
  await s.exit({});
  assert.equal(s.qty("SBIN"), 0);
});

test("a profit and loss that cannot be read: a new entry waits, a stop and an exit do not", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 10 });
  s.spoil("/portfolio/positions", spoilRow("SBIN", (/** @type {any} */ p) => {
    p.m2m = "—";
  }));
  assert.equal((await s.t.positions()).unsure, true);
  await assert.rejects(() => s.place({ symbol: "INFY", quantity: 1 }), /could not be read/);
  await s.place({ side: "SELL", type: "SL-M", quantity: 10, trigger: 780, reduceOnly: true });
  assert.equal(s.sim.live("SBIN").length, 1);
  await s.exit({});
  assert.equal(s.qty("SBIN"), 0);
});

test("a margin that is not in the answer is not \"enough\"", async (t) => {
  const s = await desk(t);
  const route = s.sim._route.bind(s.sim);
  s.sim._route = async (/** @type {any} */ u, /** @type {any} */ m, /** @type {any} */ f) => (u.pathname === "/margins/orders" ? answer([{ exchange: "NSE", tradingsymbol: "SBIN" }]) : route(u, m, f));
  const p = await s.t.preview({ exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", type: "MARKET", quantity: 10, refPrice: 800 });
  assert.equal(p.margin, null);
  assert.equal(p.checks.some((/** @type {any} */ c) => c.id === "funds"), false);
  assert.match(p.marginNote, /without the margin/);
});

test("funds, fills and holdings: what cannot be read is left out, not read as 0", async () => {
  quiet();
  const data = {
    "/user/margins": { equity: { enabled: true, net: "lots", available: {}, utilised: {} }, commodity: null },
    "/trades": [
      { trade_id: "1", order_id: "1", exchange: "NSE", tradingsymbol: "SBIN", transaction_type: "BUY", product: "MIS", quantity: 5, average_price: 800 },
      { trade_id: "2", order_id: "1", exchange: "NSE", tradingsymbol: "SBIN", transaction_type: "BUY", product: "MIS", quantity: 5, average_price: null },
    ],
    "/portfolio/holdings": [{ exchange: "NSE", tradingsymbol: "TCS", quantity: 3 }, { exchange: "NSE", tradingsymbol: "INFY" }],
    "/orders": null,
  };
  const b = new KiteBroker({ apiKey: "k", accessToken: "t", gapMs: 0, fetchImpl: async (u) => answer(/** @type {Record<string, any>} */ (data)[new URL(u).pathname]) });
  assert.deepEqual(await b.funds(), { equity: null, commodity: null });
  assert.deepEqual((await b.trades()).map((x) => x.id), ["1"]);
  assert.deepEqual((await b.holdings()).map((x) => x.symbol), ["TCS"]);
  assert.deepEqual(await b.orders(), [], "null is Zerodha's empty list");
  data["/orders"] = /** @type {any} */ ({ oops: true });
  await assert.rejects(() => b.orders(), /could not be read whole/);
  C._reset();
});

test("numbers sent as text are numbers", () => {
  quiet();
  const { net, whole } = C.positions({ net: [{ exchange: "NSE", tradingsymbol: "SBIN", product: "MIS", quantity: "-5", pnl: "12.5", m2m: 0, average_price: "800", last_price: 799 }] });
  assert.equal(net.length, 1);
  assert.equal(whole, true);
  C._reset();
});

test("an entry with its stop on the winning side is refused with the reason; a way out is not asked", async (t) => {
  const s = await desk(t);
  await assert.rejects(() => s.place({ quantity: 10, refPrice: 800, stop: 820 }), (/** @type {any} */ e) => e.code === "bad_stop" && /belongs below the price/.test(e.message));
  await assert.rejects(() => s.place({ side: "SELL", quantity: 10, refPrice: 800, stop: 790 }), (/** @type {any} */ e) => e.code === "bad_stop" && /belongs above/.test(e.message));
  await assert.rejects(() => s.place({ quantity: 10, refPrice: 800, stop: "low" }), (/** @type {any} */ e) => e.code === "bad_stop");
  assert.equal(s.qty("SBIN"), 0);
  await s.place({ quantity: 10, refPrice: 800, stop: 790 });
  await s.place({ side: "SELL", quantity: 10, refPrice: 800, stop: 790 }); // closes: whatever stop came along
  assert.equal(s.qty("SBIN"), 0);
});

test("limits that are no numbers in the stored settings do not let every order through", async (t) => {
  const s = await desk(t);
  s.t.store.update((/** @type {any} */ d) => {
    d.trading = { ...d.trading, maxQty: "many", maxValue: null, protection: "x" };
  });
  await assert.rejects(() => s.place({ quantity: 5001, type: "LIMIT", price: 800 }), (/** @type {any} */ e) => e.code === "over_limit");
  await s.place({ quantity: 1 });
  assert.equal(s.qty("SBIN"), 1);
});

test("a setting that is not what it should be is named at the start, never with its value", () => {
  const { badSettings } = require("../env");
  assert.deepEqual(badSettings({}), []);
  assert.deepEqual(badSettings({ PORT: "5000", MONGO_URI: "mongodb://127.0.0.1", SMTP_SECURITY: "starttls", SHIELD: "" }), []);
  const bad = badSettings({ PORT: "http", MONGO_URI: "my-secret-host", MEMORY_LIMIT_MB: "-1" });
  assert.deepEqual(bad.map((x) => x.name), ["PORT", "MEMORY_LIMIT_MB", "MONGO_URI"]);
  assert.doesNotMatch(JSON.stringify(bad), /my-secret-host/);
});
