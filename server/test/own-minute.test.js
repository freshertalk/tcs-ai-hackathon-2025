"use strict";
// What belongs to a trade and what does not (1 January 2027): its own fills, its own minute, the day as it stood then, and the closest
// a stop may sit. Each of these failed before. No network.

const test = require("node:test");
const assert = require("node:assert/strict");
const { FlightDeck } = require("../flight");
const { roundTrips } = require("../trading/journal");
const { studyDay } = require("../trading/levellearn");
const { outcomeOf } = require("../trading/exitguard-rules");
const { follow } = require("../pilotrecord");
const { settle } = require("../market/tradecore");
const { summarize } = require("../market/setups");
const { preparePlace } = require("../chattrade/validate");
const TRAIL = require("../riskguardian/trail");

/** @typedef {any} Any */
const ms = (/** @type {string} */ hms, day = "2026-12-30") => Date.parse(`${day}T${hms}+05:30`);
const fill = (/** @type {number} */ id, /** @type {string} */ side, /** @type {number} */ qty, /** @type {number} */ price, /** @type {number} */ at) => ({ id: `k:NSE:${id}`, orderId: `o${id}`, at, symbol: "SBIN", exchange: "NSE", product: "MIS", side, qty, price, source: "kite" });

/** The flight record over a stand-in account whose fills are the real journal's. */
function deck() {
  const X = { now: ms("10:00:00"), net: /** @type {Any[]} */ ([]), fills: /** @type {Any[]} */ ([]), mem: /** @type {Record<string, Any>} */ ({}) };
  const none = async () => null;
  const docs = { read: (/** @type {string} */ k, /** @type {Any} */ d) => (X.mem[k] ? structuredClone(X.mem[k]) : d), write: (/** @type {string} */ k, /** @type {Any} */ v) => (X.mem[k] = structuredClone(v)), remove() {} };
  const market = { minuteBarsBetween: async () => [], verdict: none, pulse: none, daily: none, derivatives: async () => [], context: none, _token: () => 1, followBook: () => () => {} };
  const journal = { ingestKite() {}, trips: () => { const r = /** @type {Any} */ (roundTrips(/** @type {Any} */ (X.fills))); return r.trips || r; } };
  const trading = { status: () => ({ connected: true }), positions: async () => ({ net: X.net }), trades: async () => [], journal };
  const f = new FlightDeck(/** @type {Any} */ ({ trading, market, docs, now: () => X.now, log: { log() {}, error() {} } }));
  const row = (/** @type {Any} */ r) => ({ exchange: "NSE", symbol: "SBIN", product: "MIS", token: 1, multiplier: 1, pnl: 0, ...r });
  return { X, f, row };
}

test("the flight record: the second trade of the day in a stock, and one closed in parts, have their own exit and result", async () => {
  const { X, f, row } = deck();
  const step = async (/** @type {string} */ at, /** @type {Any} */ r, /** @type {Any[]} */ ...fills) => {
    X.now = ms(at);
    X.fills.push(...fills);
    X.net = [row(r)];
    await f.sync();
  };
  await step("10:00:05", { quantity: 100, average: 800, last: 800, buyPrice: 800, sellPrice: 0 }, fill(1, "BUY", 100, 800, ms("10:00:00")));
  await step("10:10:05", { quantity: 0, average: 0, last: 808, buyPrice: 800, sellPrice: 808 }, fill(2, "SELL", 100, 808, ms("10:10:00")));
  await step("10:20:05", { quantity: 100, average: 808, last: 808, buyPrice: 804, sellPrice: 808 }, fill(3, "BUY", 100, 808, ms("10:20:00")));
  await step("10:30:05", { quantity: 0, average: 0, last: 800, buyPrice: 804, sellPrice: 804 }, fill(4, "SELL", 100, 800, ms("10:30:00")));
  await step("10:40:05", { quantity: 100, average: 800, last: 800, buyPrice: 802.67, sellPrice: 804 }, fill(5, "BUY", 100, 800, ms("10:40:00")));
  await step("10:50:05", { quantity: 10, average: 800, last: 810, buyPrice: 802.67, sellPrice: 805.86 }, fill(6, "SELL", 90, 810, ms("10:50:00")));
  await step("10:51:05", { quantity: 0, average: 0, last: 811, buyPrice: 802.67, sellPrice: 806 }, fill(7, "SELL", 10, 811, ms("10:51:00")));
  const got = /** @type {Any[]} */ (Object.values(/** @type {Any} */ (f.rec).flights)).map((x) => [x.qty, x.exitAvg, x.pnl]);
  assert.deepEqual(got, [[100, 808, 800], [100, 800, -800], [100, 810.1, 1010]]);
});

test("the flight record: a position held overnight is closed in the new day's record", async () => {
  const { X, f, row } = deck();
  X.net = [row({ product: "NRML", quantity: 10, average: 800, last: 800, buyPrice: 800, sellPrice: 0 })];
  await f.sync();
  X.now = ms("10:00:00", "2026-12-31");
  await f.sync();
  f.board();
  X.net = [row({ product: "NRML", quantity: 0, average: 0, last: 810, buyPrice: 800, sellPrice: 810 })];
  await f.sync();
  const b = f.board();
  assert.equal(b.landed.length, 1);
  assert.equal(b.landed[0].pnl, 100);
  assert.equal(Object.keys(X.mem["flight/2026-12-31.json"].flights).length, 1);
});

test("the Risk Guardian's first stop is never closer than its own floor, whatever level lies there", () => {
  for (const side of ["long", "short"]) {
    const s = side === "long" ? 1 : -1;
    for (let g = 0; g <= 60; g += 1) {
      const ctx = { t: ms("10:30:00"), last: 107, high: 107, low: 107, atr: 0.1, atrHigher: null, tick: 0.05, bid: 106.9, ask: 107.1, levels: [{ price: 107 - s * (0.3 + g * 0.01), name: "swing low", major: false }], fading: { on: false, why: [] }, profile: null, regime: null, minutesLeft: 200, costPerShare: 0.1, fallbackPct: 2 };
      const st = /** @type {Any} */ (TRAIL.start(/** @type {Any} */ ({ side, entry: 107, qty: 10, entryAt: ctx.t }), /** @type {Any} */ (ctx), TRAIL.DEFAULT_PARAMS));
      assert.ok(Math.abs(107 - st.stop) >= st.floor.value - 1e-6, `${side} ${st.stop} with a level at ${ctx.levels[0].price}`);
    }
  }
});

test("the level record: what the afternoon did changes no test of the morning", () => {
  let x = 7;
  const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
  const daily = Array.from({ length: 25 }, (_, i) => ({ t: `2026-12-${String(i + 1).padStart(2, "0")}`, o: 1000, h: 1008, l: 992, c: 1000 }));
  /** @type {Any[]} */ const am = [];
  let p = 1000;
  for (let i = 0; i < 165; i += 1) {
    const o = p;
    p = 1000 + 6 * Math.sin(i / 9) + (rnd() - 0.5) * 1.5;
    am.push({ t: ms("09:15:00") + i * 60000, o, h: Math.max(o, p) + 0.3, l: Math.min(o, p) - 0.3, c: p, v: 1000 });
  }
  const day = (/** @type {number} */ amp) => [...am, ...Array.from({ length: 210 }, (_, k) => ({ t: ms("09:15:00") + (165 + k) * 60000, o: p, h: p + amp, l: p - amp, c: p, v: 1000 }))];
  const tests = (/** @type {number} */ amp) => /** @type {Any} */ (studyDay(day(amp), /** @type {Any} */ (daily), { date: "2026-12-30" })).touches.filter((/** @type {Any} */ t) => t.clock < "11:00");
  assert.ok(tests(0.2).length > 10);
  assert.deepEqual(tests(0.2), tests(6));
});

test("a stop order typed the right way round stays so on the tick, for closing a long and a short", () => {
  const facts = (/** @type {number} */ held) => /** @type {Any} */ ({ resolved: { ok: true, entry: { s: "SBIN", n: "SBI", z: 0.05, lev: 5 } }, quote: { last: 100, lowerCircuit: 80, upperCircuit: 120 }, positions: [{ exchange: "NSE", symbol: "SBIN", product: "MIS", quantity: held, average: 100, last: 100 }], orders: [], clock: { entriesOpen: true, exitsOpen: true, message: "" }, settings: {}, mode: "live", rgLive: false, usualValue: null, message: "" });
  const base = { symbol: "SBIN", exchange: "NSE", order_type: "SL", iceberg_legs: null, quantity_mode: "shares", quantity_value: 10, product: "MIS", purpose: "close_or_reduce" };
  const ask = (/** @type {string} */ side, /** @type {number} */ trigger, /** @type {number} */ price, /** @type {number} */ held) => /** @type {Any} */ (preparePlace(/** @type {Any} */ ({ ...base, side, price, trigger_price: trigger }), facts(held)));
  assert.equal(ask("BUY", 101.03, 101.03, -10).type, "card");
  assert.equal(ask("SELL", 99.02, 99.02, 10).type, "card");
  // typed the wrong way round it is refused as before
  assert.equal(ask("SELL", 98.5, 99, 10).code, "bad_stop");
});

test("the minute a trade ends in, or begins in, counts by its close: not by what came before", () => {
  const t = ms("10:30:00");
  const bars = [{ t, o: 105, h: 105, l: 103.9, c: 104 }];
  for (let i = 1; i <= 17; i += 1) bars.push({ t: t + i * 60000, o: 104.1 - i * 0.1, h: 104.1 - i * 0.1, l: 104 - i * 0.1, c: 104 - i * 0.1 });
  const o = /** @type {Any} */ (outcomeOf(/** @type {Any} */ ({ side: "long", qty: 100, avg: 100 }), 104, t + 50000, /** @type {Any} */ (bars)));
  assert.equal(o.missed, 0);
  assert.equal(o.bestAfter, 104);
  // the minute of the trigger closed through the stop; the price came back and reached the target later
  const way = [{ t, o: 500, h: 500.1, l: 497, c: 497.4 }, { t: t + 60000, o: 499, h: 499.5, l: 498.8, c: 499 }, { t: t + 120000, o: 499, h: 504.5, l: 499, c: 504.5 }];
  const r = follow(/** @type {Any} */ ({ side: "long", entry: 500, price: 500, stop: 498, targets: [504], createdAt: new Date(t + 20000).toISOString() }), /** @type {Any} */ (way));
  assert.equal(/** @type {Any} */ (r).how, "stop");
  assert.equal(/** @type {Any} */ (settle(/** @type {Any} */ ({ side: "long", entry: 500, stop: 498, target: 504, riskPerShare: 2, at: t + 20000 }), /** @type {Any} */ (way))).how, "stop");
});

test("two fills of one second are in the order of their numbers, 999 before 1000", () => {
  const at = ms("10:00:00");
  const r = /** @type {Any} */ (roundTrips(/** @type {Any} */ ([fill(1000, "SELL", 10, 101, at), fill(999, "BUY", 10, 100, at)])));
  assert.deepEqual((r.trips || r).map((/** @type {Any} */ t) => [t.side, t.pnl]), [["long", 10]]);
});

test("the set-ups' record by hour: every trade is in a row, those entered at 9:20 too", () => {
  const trades = [562, 566, 600].map((min) => ({ symbol: "A", id: "orb5", side: "long", date: "2026-12-30", min, how: "stop", rr: 2, R: -1, grossR: -0.9, costR: 0.1 }));
  const row = /** @type {Any} */ (summarize(/** @type {Any} */ (trades))).rows[0];
  const hours = Object.values(row.hours || row.byHour).reduce((/** @type {number} */ a, /** @type {Any} */ h) => a + h.n, 0);
  assert.equal(hours, 3);
});
