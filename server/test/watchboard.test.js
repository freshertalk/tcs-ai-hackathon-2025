"use strict";
// The Watchlist page's feed (server/watchboard.js). Made-up figures only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { WatchBoard } = require("../watchboard");

const candles = (n) => Array.from({ length: n }, (_, i) => ({ t: new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10), o: 100 + i * 0.2, h: 101 + i * 0.2, l: 99 + i * 0.2, c: 100 + i * 0.2, v: 1000 }));
const market = (over = {}) => ({
  mode: () => "kite",
  watchlist: () => ["ALPHA", "BETA"],
  instruments: async () => [{ s: "ALPHA", n: "Alpha Ltd" }, { s: "BETA", n: "Beta Ltd" }],
  quotes: async () => ({ quotes: { ALPHA: { last: 181, prevClose: 179.6, open: 180, high: 182, low: 179, volume: 5000 } } }),
  index: async () => null,
  daily: async (s) => {
    if (s === "BETA") throw new Error("no history");
    return { candles: candles(400) };
  },
  derivatives: async () => [{ n: "ALPHA", y: "FUT", e: "2026-12-29", s: "ALPHA26DECFUT" }, { n: "ALPHA", y: "FUT", e: "2027-01-28", s: "ALPHA27JANFUT" }],
  _call: async (fn) => fn({ quotes: async (keys) => Object.fromEntries(keys.map((k) => [k, { oi: 42000 }])) }),
  ...over,
});
const delivery = { forSymbol: (s) => (s === "ALPHA" ? { available: true, last: { date: "2026-11-27", delivQty: 3000, delivPct: 60 }, avgDelivPct: 45, reading: { word: "accumulation" } } : { available: false }) };

test("each stock gets its name, quote, daily reading, delivery and nearest future; what cannot be read is null", async () => {
  const wb = new WatchBoard({ market: market(), delivery, now: () => Date.parse("2026-11-30T05:00:00Z") });
  const v = await wb.view({ setup: { forStock: () => ({ live: { kind: "long build-up", oiChangePct: 4 } }) } });
  const [a, b] = v.rows;
  assert.equal(a.name, "Alpha Ltd");
  assert.equal(a.quote.last, 181);
  assert.ok(a.daily.rsi > 50 && a.daily.high52 > a.daily.low52);
  assert.deepEqual([a.delivery.pct, a.delivery.qty, a.delivery.word], [60, 3000, "accumulation"]);
  assert.deepEqual([a.future.future, a.future.oi], ["ALPHA26DECFUT", 42000]);
  assert.equal(a.build.oiChangePct, 4);
  assert.deepEqual([b.daily, b.delivery, b.future, b.quote], [null, null, null, null]);
});

test("a failing read is named, not fatal; demo mode asks for no futures or delivery", async () => {
  const bad = new WatchBoard({ market: market({ derivatives: async () => { throw new Error("NFO list down"); } }), delivery });
  assert.equal((await bad.view()).failed.openInterest, "NFO list down");
  const demo = new WatchBoard({ market: market({ mode: () => "demo" }), delivery });
  const row = (await demo.view()).rows[0];
  assert.deepEqual([row.future, row.delivery], [null, null]);
});
