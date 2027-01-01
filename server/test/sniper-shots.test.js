"use strict";
// The sniper's press (server/chattrade/shots.js) against the MOCK Zerodha server and the paper book: one press carries the entry
// and its stop, an unfilled entry is withdrawn, a refused stop is told loudly, a half moves the stop, a close leaves nothing
// behind. No network, no real order.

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
const { boot } = require("./chattrade-helpers");
const { SUPERADMIN_EMAIL: ME } = require("../config");
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);

const until = async (/** @type {any} */ fn, ms = 3000) => {
  const end = Date.now() + ms;
  while (!fn() && Date.now() < end) await new Promise((r) => setTimeout(r, 5));
};
const order = (o = {}) => ({ shotId: "s1", symbol: "SBIN", side: "BUY", quantity: 10, price: 800, stop: 792, touch: 800, mode: "live", ...o });
const legOf = (/** @type {any} */ s, /** @type {string} */ id) => s.ct._cards.get(id).legs[0];
const refused = async (/** @type {any} */ p, /** @type {RegExp} */ re) => {
  await assert.rejects(p, (/** @type {any} */ e) => (assert.match(e.message, re), true));
};

test("live: one press sends the entry, and the stop follows the fill and rests for the same quantity", async (t) => {
  const s = harness(await boot());
  t.after(s.close);
  await s.switchOn();
  const card = must(await s.ct.shot(order(), ME));
  await until(() => legOf(s, card.id).stop.orderId);
  const v = await s.ct.shotLook(card.id, /** @type {any} */ ({ read: true }));
  assert.equal(v.entry.status, "COMPLETE");
  assert.equal(v.entry.filled, 10);
  assert.equal(v.stop.state, "resting");
  const stop = s.sim.order(legOf(s, card.id).stop.orderId);
  assert.deepEqual([stop.order_type, stop.transaction_type, stop.quantity, stop.trigger_price, stop.status], ["SL-M", "SELL", 10, 792, "TRIGGER PENDING"]);
  assert.equal(s.placed().length, 2, "one entry, one stop, nothing else");
});

test("live: the same shot cannot be sent twice, not even by two presses at once", async (t) => {
  const s = harness(await boot());
  t.after(s.close);
  await s.switchOn();
  const r = await Promise.allSettled([s.ct.shot(order(), ME), s.ct.shot(order(), ME)]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  assert.match(must(r.find((x) => x.status === "rejected")).reason.message, /already sent|already hold/);
  assert.equal(s.sim.orders.filter((/** @type {any} */ o) => o.transaction_type === "BUY").length, 1);
});

test("the popup said LIVE and Trading is OFF now (or the other way): nothing is sent", async (t) => {
  const s = harness(await boot());
  t.after(s.close);
  await refused(s.ct.shot(order({ mode: "live" }), ME), /switch changed/);
  await s.switchOn();
  await refused(s.ct.shot(order({ mode: "paper" }), ME), /switch changed/);
  assert.equal(s.placed().length, 0);
});

test("live: an entry that does not fill in time is withdrawn, and no stop is placed", async (t) => {
  const s = harness(await boot());
  t.after(s.close);
  await s.switchOn();
  const card = must(await s.ct.shot(order({ price: 797, stop: 790 }), ME));
  assert.equal((await s.ct.shotLook(card.id, /** @type {any} */ ({ fillMs: 45000 }))).entry.status, "OPEN");
  s.later(46000);
  const v = await s.ct.shotLook(card.id, /** @type {any} */ ({ fillMs: 45000 }));
  assert.equal(v.entry.status, "CANCELLED");
  assert.equal(v.entry.withdrawn, true);
  assert.equal(v.entry.filled, 0);
  assert.equal(s.placed().length, 1);
});

test("live: Zerodha refuses the stop: it is told loudly, and one press closes the position", async (t) => {
  const s = harness(await boot());
  t.after(s.close);
  /**
   * @type {any}
   */
  const told = [];
  s.ct.onTrouble = (/** @type {any} */ x) => told.push(x);
  await s.switchOn();
  const place = s.sim.fetch;
  void place;
  const real = s.ct._liveBook();
  s.ct._liveBook = () => ({ ...real, place: (/** @type {{ role?: string }} */ leg, /** @type {any[]} */ ...a) => (leg.role === "stop" ? Promise.reject(Object.assign(new Error("Trigger price out of range"), { code: "kite_refused" })) : real.place(leg, ...a)) });
  const card = must(await s.ct.shot(order(), ME));
  await until(() => told.length);
  assert.equal(told.length, 1);
  assert.match(told[0].text, /no stop: close it/);
  assert.equal(told[0].symbol, "SBIN");
  let v = await s.ct.shotLook(card.id, /** @type {any} */ ({ read: true }));
  assert.equal(v.stop.state, "missing");
  await s.ct.shotClose(card.id, { price: 799.5, why: "no stop" }, ME);
  v = await s.ct.shotLook(card.id, /** @type {any} */ ({ read: true }));
  assert.equal(must(v.close).done, "closed");
  assert.equal(v.left, 0);
  await refused(s.ct.shotClose(card.id, /** @type {any} */ ({}), ME), /closed already/);
});

test("live: booking half moves the stop to the entry for the half that is left", async (t) => {
  const s = harness(await boot());
  t.after(s.close);
  await s.switchOn();
  const card = must(await s.ct.shot(order(), ME));
  await until(() => legOf(s, card.id).stop.status === "TRIGGER PENDING" || legOf(s, card.id).stop.orderId);
  await s.ct.shotLook(card.id, /** @type {any} */ ({ read: true }));
  s.sim.price("NSE", "SBIN", 808);
  s.later(3000); // a price is shared for 2.5 s
  await s.ct.shotHalf(card.id, { price: 807.5, stopTo: 800 }, ME);
  const v = await s.ct.shotLook(card.id, /** @type {any} */ ({ read: true }));
  assert.equal(must(v.half).done, "booked", JSON.stringify(v.half));
  assert.equal(v.left, 5);
  const stops = s.sim.orders.filter((/** @type {any} */ o) => o.order_type === "SL-M" && o.status === "TRIGGER PENDING");
  assert.equal(stops.length, 1);
  assert.deepEqual([stops[0].quantity, stops[0].trigger_price], [5, 800]);
  await refused(s.ct.shotHalf(card.id, { price: 807.5, stopTo: 800 }, ME), /booked already/);
});

test("SIMULATED: entry, stop, half and close all run on the paper book, and never reach Zerodha", async (t) => {
  const s = harness(await boot());
  t.after(s.close);
  const card = must(await s.ct.shot(order({ mode: "paper" }), ME));
  assert.equal(card.simulated, true);
  await until(() => legOf(s, card.id).stop.orderId);
  let v = await s.ct.shotLook(card.id, /** @type {any} */ ({ read: true }));
  assert.equal(v.stop.state, "resting");
  s.sim.price("NSE", "SBIN", 808);
  s.later(3000); // a price is shared for 2.5 s
  await s.ct.shotHalf(card.id, { price: 807.5, stopTo: 800 }, ME);
  await s.ct.shotLook(card.id, /** @type {any} */ ({ read: true }));
  v = await s.ct.shotLook(card.id, /** @type {any} */ ({ read: true }));
  assert.equal(must(v.half).done, "booked", JSON.stringify(v.half));
  const rest = must(s.ct.paper.s).orders.filter((/** @type {{ status: string }} */ o) => o.status === "TRIGGER PENDING");
  assert.deepEqual(rest.map((/** @type {{ quantity: number, trigger: number }} */ o) => [o.quantity, o.trigger]), [[5, 800]]);
  await s.ct.shotTrail(card.id, { trigger: 804 }, ME);
  await refused(s.ct.shotTrail(card.id, { trigger: 803 }, ME), /only ever moves closer/);
  await s.ct.shotClose(card.id, /** @type {any} */ ({ price: 807 }), ME);
  v = await s.ct.shotLook(card.id, /** @type {any} */ ({ read: true }));
  assert.equal(must(v.close).done, "closed");
  assert.equal(must(s.ct.paper.s).pos.SBIN.qty, 0);
  assert.equal(must(s.ct.paper.s).orders.filter((/** @type {{ status: string }} */ o) => ["OPEN", "TRIGGER PENDING"].includes(o.status)).length, 0, "nothing is left waiting");
  assert.equal(s.placed().length, 0);
});

test("SIMULATED: a close that does not fill in time is withdrawn and the stop goes back", async (t) => {
  const s = harness(await boot());
  t.after(s.close);
  const card = must(await s.ct.shot(order({ mode: "paper" }), ME));
  await until(() => legOf(s, card.id).stop.orderId);
  await s.ct.shotLook(card.id, /** @type {any} */ ({ read: true }));
  await s.ct.shotClose(card.id, /** @type {any} */ ({ price: 812 }), ME);
  assert.equal(must((await s.ct.shotLook(card.id, /** @type {any} */ ({}))).close).done, "");
  s.later(46000);
  await s.ct.shotLook(card.id, /** @type {any} */ ({}));
  const v = await s.ct.shotLook(card.id, /** @type {any} */ ({ read: true }));
  assert.equal(must(v.close).done, "unfilled");
  assert.equal(v.stop.state, "resting");
  assert.equal(must(s.ct.paper.s).orders.filter((/** @type {{ status: string }} */ o) => o.status === "TRIGGER PENDING").length, 1);
});

test("SIMULATED: a short shot is the mirror image", async (t) => {
  const s = harness(await boot());
  t.after(s.close);
  const card = must(await s.ct.shot(order({ mode: "paper", side: "SELL", price: 799.8, stop: 808 }), ME));
  await until(() => legOf(s, card.id).stop.orderId);
  let v = await s.ct.shotLook(card.id, /** @type {any} */ ({ read: true }));
  assert.equal(v.side, "short");
  assert.equal(v.stop.state, "resting");
  s.sim.price("NSE", "SBIN", 809);
  s.later(3000); // a price is shared for 2.5 s
  await s.ct.paperTick();
  v = await s.ct.shotLook(card.id, /** @type {any} */ ({ read: true }));
  assert.equal(v.stop.state, "hit");
  assert.equal(v.left, 0);
});

test("a stock already held is not a new shot", async (t) => {
  const s = harness(await boot());
  t.after(s.close);
  await s.ct.shot(order({ mode: "paper" }), ME);
  await refused(s.ct.shot(order({ mode: "paper", shotId: "s2" }), ME), /already hold/);
});
