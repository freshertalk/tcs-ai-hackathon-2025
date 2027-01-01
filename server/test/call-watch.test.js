"use strict";
// Calls and stops on the phone (server/call-watch.js): when a message goes out, and above all when none does.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { CallWatch } = require("../call-watch");
const { Notifier } = require("../notify");
const { plain } = require("../messages");
const { nseOpen } = require("../alert-watch");
const { FileDocs } = require("../docs");
const { bootDay } = require("../perf/day");

const at = (/** @type {string} */ hms, day = "2026-12-30") => Date.parse(`${day}T${hms}+05:30`);
const docsOf = () => new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-calls-")));
const call = (/** @type {string} */ state, more = {}) => ({ available: true, state, ...more });

function desk({ docs = docsOf(), kinds = ["calls", "stops"], t = at("10:00:00"), ...rest } = {}) {
  const x = /** @type {any} */ ({ t, calls: /** @type {any} */ ({}), px: {}, pos: [], sent: [], asked: 0 });
  x.make = () => new CallWatch({ docs, isOpen: nseOpen, now: () => x.t, wanted: (k) => kinds.includes(k), calls: async () => ((x.asked += 1), x.calls), prices: (s) => x.px[s] || null, positions: () => x.pos, send: async (m, k) => x.sent.push(/** @type {any} */ ([k, m])), ...rest });
  x.w = x.make();
  x.look = async (min = 0) => ((x.t += min * 60000), (await x.w.look()).map((/** @type {string} */ m) => plain(m.split("\n")[0])));
  return x;
}

test("a call that turns to a real side is told once, with its plan and its honest record; the first reading of the day is not a change", async () => {
  const d = desk();
  d.calls = { SBIN: call("wait-long"), INFY: call("long") };
  assert.deepEqual(await d.look(), []);
  d.calls = { SBIN: call("long", { plan: { entry: 801.2, stop: 797, target: 808 } }), INFY: call("wait") };
  assert.deepEqual(await d.look(1), ["▲ SBIN: the live call turned LONG"]);
  assert.match(d.sent[0][1], /\nEntry ₹801\.2, stop ₹797, target ₹808\.\nRecord of these calls: not proven after costs\.\n.+\n\(.* · 10:01 AM · nothing was traded\)$/);
  assert.equal(d.sent[0][0], "calls");
  assert.deepEqual(await d.look(1), [], "it stays long: nothing new");
  d.calls.SBIN = call("wait");
  await d.look(1);
  d.calls.SBIN = call("long");
  assert.deepEqual(await d.look(1), [], "again within 20 minutes");
  d.w = d.make(); // a restart in between
  d.calls.SBIN = call("short");
  assert.deepEqual(await d.look(20), ["▼ SBIN: the live call turned SHORT"]);
  d.calls.SBIN = { available: false, reason: "old" };
  assert.deepEqual(await d.look(30), []);
  const own = desk(/** @type {any} */ ({ callWord: () => "right 6 of 10, +0.1R after costs" }));
  own.calls = { A: call("wait") };
  await own.look();
  own.calls = { A: call("short") };
  await own.look(1);
  assert.match(own.sent[0][1], /Record of these calls: right 6 of 10, \+0\.1R after costs\./);
});

test("a waiting call's own trigger, touched between two looks, is told once a day and called no trade yet", async () => {
  const d = desk();
  d.calls = { SBIN: call("wait-long", { triggers: { long: 805, short: 790 } }) };
  d.px = { SBIN: { last: 789, high: 800, low: 788 } };
  assert.deepEqual(await d.look(), [], "the short trigger is not what it waits for");
  d.px = { SBIN: { last: 803, high: 805.5, low: 800 } };
  assert.deepEqual(await d.look(1), ["▲ SBIN touched its long trigger ₹805 (now ₹803)"]);
  assert.match(d.sent[0][1], /still waits: it is not a trade yet/);
  assert.deepEqual(await d.look(25), []);
});

test("a position near its stop: once on coming near, again only after it had room, also for a short and past the stop", async () => {
  const d = desk();
  const p = { key: "k1", symbol: "SBIN", side: "long", last: 797, stop: 796, risk: 4 };
  d.pos = /** @type {any} */ ([{ ...p, last: 797.5 }]);
  assert.deepEqual(await d.look(), []);
  d.pos = /** @type {any} */ ([p]);
  assert.deepEqual(await d.look(1), ["⚠️ SBIN (long) is ₹1 from its stop"]);
  assert.deepEqual(await d.look(30), [], "it stays there");
  d.pos = /** @type {any} */ ([{ ...p, last: 799 }]);
  await d.look(1);
  d.pos = /** @type {any} */ ([
    { ...p, last: 795.5 },
    { key: "k2", symbol: "TCS", side: "short", last: 3009.5, stop: 3010, risk: 10 },
  ]);
  assert.deepEqual(await d.look(1), ["⚠️ SBIN (long) is at or past its stop", "⚠️ TCS (short) is ₹0.5 from its stop"]);
});

test("twelve a day of each kind; calls never use up the messages about stops; nothing outside the session or when nobody is there", async () => {
  const d = desk();
  const all = Array.from({ length: 20 }, (_, i) => `S${i}`);
  d.calls = Object.fromEntries(all.map((s) => [s, call("wait")]));
  await d.look();
  d.calls = Object.fromEntries(all.map((s) => [s, call("long")]));
  assert.equal((await d.look(1)).length, 12);
  d.pos = /** @type {any} */ ([{ key: "k", symbol: "S1", side: "long", last: 100, stop: 99.9, risk: 1 }]);
  assert.equal((await d.look(1)).length, 1);
  d.t = at("10:00:00", "2026-12-31");
  d.pos = [];
  d.calls = Object.fromEntries(all.map((s) => [s, call("wait")]));
  await d.look();
  d.calls = { S1: call("short") };
  assert.equal((await d.look(1)).length, 1, "a new day");
  const asked = d.asked;
  d.t = at("15:31:00", "2026-12-31");
  await d.look();
  const off = desk({ kinds: ["stops"] });
  await off.look();
  assert.deepEqual([d.asked, off.asked], [asked, 0], "no call is asked for");
});

test("the switches: stops on, calls off until proven or switched on; WhatsApp follows them", async () => {
  const n = new Notifier(/** @type {any} */ ({ docs: docsOf(), secrets: { encrypt: (/** @type {any} */ x) => x, decrypt: (/** @type {any} */ x) => x }, log: { log() {} } }));
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const also = [];
  /** @type {any} */ (n).also = /** @type {any} */ ((/** @type {any} */ text, /** @type {any} */ kind) => also.push(kind));
  assert.deepEqual([n.on("stops"), n.on("calls")], [true, false]);
  assert.deepEqual(await n.send("x", "calls"), { sent: false, reason: "switched_off" });
  n.callsProven = () => true;
  assert.equal(n.on("calls"), true);
  n.set({ kinds: { calls: false } });
  assert.equal(n.on("calls"), false, "the owner's own choice stands");
  n.set({ kinds: { calls: true } });
  await n.send("x", "calls");
  await n.send("x", "stops");
  await new Promise(setImmediate);
  assert.deepEqual(also, ["calls", "stops"]);
});

test("wired into the app: the watchlist's own calls, the stream's prices and the open positions can be read", async () => {
  const d = await bootDay();
  try {
    const { callWatch, market, notifier } = d.made;
    d.setTime("10:30");
    await market.instruments();
    const calls = await callWatch.calls();
    assert.deepEqual(Object.keys(/** @type {object} */ (calls)), /** @type {any} */ (market.watchlist()));
    assert.ok(Array.isArray(callWatch.positions()));
    assert.equal(callWatch.prices("SBIN", 0), null, "no stream here");
    assert.equal(callWatch.wanted("calls"), false);
    assert.equal(callWatch.wanted("stops"), false, "no phone is set up");
    // the record in the message is the one every screen shows, and an unproven one keeps the switch off
    assert.match(callWatch.callWord(), /^(lost|made) \d.*% each after charges \([\d,]+ calls, \d+ sessions\)$/);
    assert.equal(notifier.callsProven(), false);
    market.callTrust = () => ({ sessions: 60, calls: 9000, net: 0.08, t: 4 });
    assert.equal(callWatch.callWord(), "made 0.08% each after charges (9,000 calls, 60 sessions)");
    assert.equal(notifier.callsProven(), true);
  } finally {
    await d.close();
  }
});

test("a touch never keeps back the turn that follows it, a turn never the opposite one, and a trigger the price stands past is not \"touched\"", async () => {
  const W = (/** @type {string} */ state) => call(state, { triggers: { long: 805, short: 790 } });
  const d = desk();
  d.calls = { SBIN: W("wait-long") };
  d.px = { SBIN: { last: 802, high: 802, low: 800 } };
  await d.look();
  d.px = { SBIN: { last: 805.2, high: 805.5, low: 803 } };
  assert.deepEqual(await d.look(2), ["▲ SBIN touched its long trigger ₹805 (now ₹805.2)"]);
  d.calls = { SBIN: W("long") };
  assert.deepEqual(await d.look(3), ["▲ SBIN: the live call turned LONG"], "the message that matters was swallowed by the touch");
  d.calls = { SBIN: W("short") };
  assert.deepEqual(await d.look(5), ["▼ SBIN: the live call turned SHORT"], "the phone still said LONG while the desk said SHORT");
  d.calls = { SBIN: W("wait") };
  await d.look(1);
  d.calls = { SBIN: W("short") };
  assert.deepEqual(await d.look(1), [], "the same turn again within 20 minutes");
  // "long, but only on a pullback toward ₹805": the price has stood at ₹840 all the while
  const far = desk();
  far.calls = { SBIN: W("wait-long") };
  far.px = { SBIN: { last: 839, high: 840, low: 838 } };
  assert.deepEqual([await far.look(), await far.look(1), await far.look(1)], [[], [], []]);
});
