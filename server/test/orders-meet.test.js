"use strict";
// Orders that meet (1 January 2027): an exit, a closing order typed on the ticket, a stop and a target for the same shares, a restart
// in between. Each test failed before. The simulated Zerodha; nothing reaches the exchange.

const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, placeCall, at } = require("./chattrade-helpers");

/** @typedef {any} Any */

let n = 0;
const ref = () => `meet-${process.pid}-${String((n += 1)).padStart(6, "0")}`;
const settle = async (k = 80) => {
  for (let i = 0; i < k; i += 1) await new Promise((r) => setImmediate(r));
};
/** @param {Any} s @returns {Any} */
function dress(s) {
  s.t = s.made.trading;
  s.place = (/** @type {Any} */ x) => s.t.place({ confirm: true, exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", type: "MARKET", clientRef: ref(), refPrice: 800, ...x }, "test");
  s.exit = (/** @type {Any} */ x = {}) => s.t.exit({ confirm: true, exchange: "NSE", symbol: "SBIN", product: "MIS", clientRef: ref(), ...x }, "test");
  s.qty = (/** @type {string} */ y = "SBIN") => (s.sim.position(y) || { quantity: 0 }).quantity;
  s.live = () => s.sim.live("SBIN").map((/** @type {Any} */ o) => `${o.transaction_type} ${o.order_type} ${o.pending_quantity}@${o.trigger_price || o.price}`);
  s.said = [];
  s.t.watchPush((/** @type {Any} */ ev) => ev.type === "notice" && s.said.push(ev.notice.title));
  return s;
}
/** @param {Any} t @param {Any} [o] @returns {Promise<Any>} */
async function desk(t, o) {
  const s = /** @type {Any} */ (await boot(o));
  t.after(() => s.close());
  await s.switchOn();
  return dress(s);
}
const codeOf = (/** @type {Promise<Any>} */ p) => p.then(() => "sent", (e) => e.code);

test("a SELL on the ticket and Exit pressed together, or one second apart: the long is closed once, never turned into a short", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 20 });
  await Promise.all([codeOf(s.exit()), codeOf(s.place({ side: "SELL", quantity: 20 }))]);
  assert.equal(s.qty(), 0);

  // Zerodha's positions still show the shares an exit has just sold
  await s.place({ quantity: 20 });
  const route = s.sim._route.bind(s.sim);
  const before = JSON.stringify(await (await route(new URL("http://x/portfolio/positions"), "GET")).json());
  s.sim._route = async (/** @type {URL} */ u, /** @type {string} */ m, /** @type {Any} */ f) => (m === "GET" && u.pathname === "/portfolio/positions" ? { ok: true, status: 200, json: async () => JSON.parse(before) } : route(u, m, f));
  s.clock.t += 11000;
  await s.exit();
  s.clock.t += 1000;
  assert.equal(await codeOf(s.place({ side: "SELL", quantity: 20 })), "would_open");
  assert.equal(s.qty(), 0);
});

test("a SELL with nothing held stays what the owner made it: a new short", async (t) => {
  const s = await desk(t);
  await s.place({ side: "SELL", quantity: 20 });
  assert.equal(s.qty(), -20);
});

test("a target typed beside the entry's own stop: the stop stays, the target goes and that is said", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 20, stop: 790, autoStop: true });
  await settle(200);
  assert.deepEqual(s.live(), ["SELL SL-M 20@790"]);
  s.said.length = 0;
  await s.place({ side: "SELL", type: "LIMIT", price: 810, quantity: 20 });
  s.clock.t += 3000;
  await s.t.sweep();
  assert.deepEqual(s.live(), ["SELL SL-M 20@790"]);
  assert.deepEqual(s.said, ["SBIN: your target was withdrawn"]);
  s.sim.price("NSE", "SBIN", 789);
  await settle();
  assert.equal(s.qty(), 0);
});

test("a stop and a target both typed by the owner rest side by side as before; once the position is closed both are withdrawn", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 20 });
  await s.place({ side: "SELL", type: "SL-M", trigger: 790, quantity: 20 });
  await s.place({ side: "SELL", type: "LIMIT", price: 810, quantity: 20 });
  s.clock.t += 3000;
  await s.t.sweep();
  assert.equal(s.live().length, 2);
  s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 20 });
  for (let i = 0; i < 3; i += 1) {
    s.clock.t += 3000;
    await s.t.sweep();
  }
  assert.deepEqual(s.live(), []);
  s.sim.price("NSE", "SBIN", 789);
  await settle();
  assert.equal(s.qty(), 0);
});

test("a limit exit cancelled after a restart: the stop withdrawn for it goes back", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 20, stop: 790, autoStop: true });
  await settle(200);
  await s.exit({ type: "LIMIT", price: 810 });
  if (s.made.tradingLease) s.made.tradingLease.release();
  const b = dress(await boot({ again: s }));
  t.after(() => b.close());
  await b.switchOn();
  await b.t.cancel("regular", b.sim.live("SBIN")[0].order_id, { clientRef: ref() }, "test");
  for (let i = 0; i < 4; i += 1) {
    b.clock.t += 3000;
    await b.t.sweep();
    await settle();
  }
  assert.deepEqual(b.live(), ["SELL SL-M 20@790"]);
});

test("closed and bought again within ten seconds: Exit still closes it", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 20 });
  await s.exit();
  s.clock.t += 3000;
  await s.place({ quantity: 20 });
  s.clock.t += 4000;
  await s.exit();
  assert.equal(s.qty(), 0);
});

test("Exit all: a position turned round by a stop meanwhile is closed, not made larger", async (t) => {
  const s = await desk(t);
  await s.place({ quantity: 20, symbol: "INFY", refPrice: 1500 });
  await s.place({ quantity: 20 });
  s.sim.manual({ symbol: "SBIN", side: "SELL", type: "SL-M", trigger: 795, quantity: 30 });
  const send = s.t._sendExit.bind(s.t);
  let k = 0;
  s.t._sendExit = async (/** @type {Any[]} */ ...a) => {
    const r = await send(...a);
    if (k === 0) s.sim.price("NSE", "SBIN", 794);
    k += 1;
    return r;
  };
  await s.t.exitAll({ confirm: "EXIT ALL", cancelOpen: false, clientRef: ref() }, "test");
  assert.equal(s.qty(), 0);
});

test("a Chat Trade entry waiting when the schedule turns Trading off at 3:15 (an OFF time of their own) and filled after it gets the stop on its card", async (t) => {
  const s = await desk(t, { clockAt: at("15:05") });
  s.t.setAutoSwitch({ off: "15:15" }, "owner@example.com"); // an OFF time of the owner's own, before the square-off
  s.t.autoSwitchTick();
  const r = await s.say("buy 20 sbin at 795 stop 785", { calls: [placeCall({ quantity_value: 20, order_type: "LIMIT", price: 795, stop_loss_trigger: 785 })] });
  await s.confirm(r.json.reply.cards[0].id, true);
  s.clock.t = at("15:16");
  s.t.autoSwitchTick();
  s.sim.price("NSE", "SBIN", 795);
  await settle(300);
  await new Promise((res) => setTimeout(res, 300));
  assert.equal(s.qty(), 20);
  assert.deepEqual(s.live(), ["SELL SL-M 20@785"]);
});
