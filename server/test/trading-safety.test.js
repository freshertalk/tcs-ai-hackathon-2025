"use strict";
// The shared safety pieces of the trading layer added on 6 Dec 2026 (the in-depth test of the Risk Guardian, the Exit Guard
// and Chat Trade): the single-writer lease, reduce-only orders, and an unanswered order reported as "uncertain" rather than
// "refused". Every order goes to the MOCK Kite server (chattrade/mockkite.js); nothing reaches Zerodha.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { TradingLease } = require("../trading/lease");
const { boot } = require("./chattrade-helpers");
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);

let n = 0;
const ref = () => `safety-${Date.now().toString(36)}-${(n += 1)}`;
const quiet = () => {
  /**
   * @type {any[]}
   */
  const warned = [];
  return { warned, log() {}, error() {}, warn: (/** @type {any} */ m) => warned.push(m) };
};

/* ------------------------------------------------------------ the lease */

test("lease: one holder per data folder — the second stands by, says why, and takes over once the first goes silent", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-lease-"));
  const file = path.join(dir, "trading.lease");
  const clock = { t: Date.parse("2026-12-07T05:00:00Z") };
  const a = new TradingLease({ file, now: () => clock.t, id: "host-a:1:aa", log: quiet() });
  const b = new TradingLease({ file, now: () => clock.t, id: "host-b:2:bb", log: quiet() });
  assert.equal(a.held(), true, "the first to ask holds it");
  assert.equal(b.held(), false, "the second stands by");
  assert.match(b.why(), /Another DrishtiAI server is running on this account/);
  assert.match(b.why(), /within 20 seconds/);
  assert.equal(a.why(), "", "the holder has nothing to explain");
  // the holder keeps beating while it asks
  for (let i = 0; i < 10; i += 1) {
    clock.t += 6000;
    assert.equal(a.held(), true);
    assert.equal(b.held(), false, `still standing by at step ${i}`);
  }
  // the holder stops (a crash): after the time-out the other takes over by itself
  clock.t += 21000;
  assert.equal(b.held(), true, "taken over after the holder went silent");
  assert.equal(a.held(), false, "and the old holder, back again, now stands by");
});

test("lease: a clean shutdown lets go at once; no file means every caller holds it; an unwritable file never blocks protection", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-lease-"));
  const file = path.join(dir, "trading.lease");
  const clock = { t: 1_000_000 };
  const a = new TradingLease({ file, now: () => clock.t, id: "a", log: quiet() });
  const b = new TradingLease({ file, now: () => clock.t, id: "b", log: quiet() });
  assert.equal(a.held(), true);
  assert.equal(b.held(), false);
  a.release();
  assert.equal(fs.existsSync(file), false, "the file is removed by its holder");
  assert.equal(b.held(), true, "the next server takes it without waiting");
  a.release(); // not the holder: nothing happens
  assert.equal(fs.existsSync(file), true, "a non-holder's release leaves the holder's file alone");

  assert.equal(new TradingLease({ file: null }).held(), true, "no lease file (an engine built alone): always held");

  const log = quiet();
  const blocker = path.join(dir, "not-a-dir");
  fs.writeFileSync(blocker, "x"); // a file where the lease's folder should be: the write fails
  const c = new TradingLease({ file: path.join(blocker, "trading.lease"), now: () => clock.t, id: "c", log });
  assert.equal(c.held(), true, "a lease that cannot be written is no evidence of a second server");
  clock.t += 10000;
  assert.equal(c.held(), true);
  assert.equal(log.warned.length, 1, "said once in the log, not on every look");

  // a heartbeat far in the future (a broken clock) is not a live holder
  fs.writeFileSync(file, JSON.stringify({ id: "z", host: "h", pid: 9, since: "x", beat: clock.t + 10 * 60000 }));
  assert.equal(new TradingLease({ file, now: () => clock.t, id: "d", log: quiet() }).held(), true);
});

/* ------------------------------------------------------------ reduce-only */

test("reduce-only: a protective order goes only while it still closes what is held; otherwise it is refused before Zerodha", async () => {
  const s = harness(await boot());
  const trading = s.made.trading;
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100 });
    const base = { confirm: true, exchange: "NSE", symbol: "SBIN", product: "MIS", type: "SL-M", trigger: 780 };
    const before = s.placed().length;

    const ok = await trading.place({ ...base, side: "SELL", quantity: 100, reduceOnly: true, clientRef: ref() }, "test");
    assert.ok(ok.orderId || /** @type {{ order_id?: string, id?: string }} */ (ok).order_id || /** @type {{ id?: string }} */ (ok).id, `the closing stop went out: ${JSON.stringify(ok)}`);
    assert.equal(s.placed().length, before + 1);

    await assert.rejects(trading.place({ ...base, side: "SELL", quantity: 150, reduceOnly: true, clientRef: ref() }, "test"), (/** @type {any} */ e) => e.code === "would_open" && e.status === 409 && /100 are held long/.test(e.message));
    await assert.rejects(trading.place({ ...base, side: "BUY", type: "SL-M", trigger: 820, quantity: 10, reduceOnly: true, clientRef: ref() }, "test"), (/** @type {any} */ e) => e.code === "would_open", "a BUY against a long adds, never reduces");
    assert.equal(s.placed().length, before + 1, "nothing more reached the broker");

    // the position is closed (by hand, by an exit): the stop worked out a moment ago must not open a short
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 100 });
    await assert.rejects(trading.place({ ...base, side: "SELL", quantity: 100, reduceOnly: true, clientRef: ref() }, "test"), (/** @type {any} */ e) => e.code === "would_open" && /the position is closed/.test(e.message));
    assert.equal(s.placed().length, before + 1);

    // without the option the order desk behaves exactly as before
    const plain = await trading.place({ confirm: true, exchange: "NSE", symbol: "SBIN", product: "MIS", type: "MARKET", side: "SELL", quantity: 1, clientRef: ref() }, "test");
    assert.ok(plain);
    assert.equal(s.placed().length, before + 2);
  } finally {
    await s.close();
  }
});

/* ------------------------------------------------------------ uncertain */

test("uncertain: a timeout or a Zerodha 5xx after sending is reported as 'may have reached the exchange', a definite refusal still as refused", async () => {
  const s = harness(await boot());
  const trading = s.made.trading;
  try {
    await s.switchOn();
    const order = { confirm: true, exchange: "NSE", symbol: "INFY", product: "MIS", type: "LIMIT", price: 1490, side: "BUY", quantity: 5 };

    // the order is taken by the broker, then the answer is lost
    s.sim.fail({ method: "POST", path: /^\/orders\//, status: 504, message: "Gateway timeout", type: "NetworkException", after: true });
    await assert.rejects(trading.place({ ...order, clientRef: ref() }, "test"), (/** @type {any} */ e) => e.code === "uncertain" && e.uncertain === true && e.status === 504 && /may or may not have reached the exchange/.test(e.message));
    assert.equal(s.sim.live("INFY").length, 1, "it did reach the (mock) exchange — which is why 'refused' would have been wrong");

    // a connection that drops without any answer
    s.sim.fail({ method: "POST", path: /^\/orders\//, thrown: true });
    await assert.rejects(trading.place({ ...order, quantity: 6, clientRef: ref() }, "test"), (/** @type {any} */ e) => e.code === "uncertain");

    // a plain refusal (bad input) is definite: refused, as before
    s.sim.fail({ method: "POST", path: /^\/orders\//, status: 400, message: "Invalid price", type: "InputException" });
    await assert.rejects(trading.place({ ...order, quantity: 7, clientRef: ref() }, "test"), (/** @type {any} */ e) => e.code !== "uncertain" && !e.uncertain);
  } finally {
    await s.close();
  }
});
