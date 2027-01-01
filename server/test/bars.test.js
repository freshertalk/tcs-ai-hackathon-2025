"use strict";
// Are the candles right (1 January 2027, server/market/bars.js): what cannot have traded is put right at the one door candles
// enter by, what may have traded is left alone, and the live candles are measured against Zerodha's own.

const test = require("node:test");
const assert = require("node:assert/strict");
const { tidy, possible, compare, againstDays } = require("../market/bars");
const { KiteClient } = require("../market/kite");

const T0 = Date.parse("2026-12-07T09:15:00+05:30");
/** @param {[number, number, number, number][]} rows */
const five = (rows, from = T0) => rows.map(([o, h, l, c], i) => ({ t: from + i * 300000, o, h, l, c, v: 1000 }));

test("a high below its own close, a time said twice and a pair out of order are put right; a clean list comes back as it is", () => {
  const clean = five([[100, 102, 99, 101], [101, 103, 100, 102]]);
  const same = tidy(clean);
  assert.equal(same.rows, clean);
  assert.equal(same.fixed, 0);
  const a = tidy(five([[100, 100.5, 99, 101], [101, 103, 101.5, 102]]));
  assert.deepEqual(a.rows.map((b) => [b.h, b.l]), [[101, 99], [103, 101]]);
  const [x, y, z] = five([[100, 102, 99, 101], [101, 103, 100, 102], [102, 104, 101, 103]]);
  const b = tidy([x, z, y, { ...y, c: 102.5 }]);
  assert.deepEqual(b.rows.map((r) => r.t), [x.t, y.t, z.t]);
  assert.equal(b.rows[1].c, 102.5, "the later word on a time stands");
});

test("a wick no NSE price band allows is taken off, a wide one that may have traded stays", () => {
  const bad = possible(five([[100, 101, 99, 100], [100, 1001, 99, 100.5], [100.5, 101, 10, 100]]));
  assert.deepEqual(bad.rows.map((b) => [b.h, b.l]), [[101, 99], [100.5, 99], [101, 100]]);
  assert.equal(bad.fixed, 2);
  const wide = five([[100, 101, 99, 100], [100, 115, 88, 101], [101, 102, 100, 101]]);
  assert.deepEqual(possible(structuredClone(wide)).rows, wide);
  // a real jump: the next candle goes on from there
  const jump = five([[100, 101, 99, 100], [100, 124, 100, 123], [123, 126, 122, 125]]);
  assert.deepEqual(possible(structuredClone(jump)).rows, jump);
});

test("one candle far from both its neighbours is a bad print; an overnight change of price is not", () => {
  const r = possible(five([[100, 101, 99, 100], [1000, 1010, 990, 1000], [100.5, 101, 100, 100]]));
  assert.equal(r.rows.length, 2);
  const split = [...five([[1000, 1010, 990, 1000]]), ...five([[100, 101, 99, 100], [100, 101, 99, 100]], T0 + 86400000)];
  assert.equal(possible(split).rows.length, 3);
});

test("Zerodha's candles pass this door: intraday ones of a share; an option's and a day's are left as they came", async () => {
  const rows = [["2026-12-07T09:15:00+0530", 100, 101, 99, 100, 10], ["2026-12-07T09:20:00+0530", 100, 1001, 99, 100, 10], ["2026-12-07T09:25:00+0530", 100, 101, 99, 100, 10]];
  const fetchImpl = /** @type {any} */ (async () => new Response(JSON.stringify({ status: "success", data: { candles: rows } }), { status: 200 }));
  const k = new KiteClient(/** @type {any} */ ({ apiKey: "k", accessToken: "t", fetchImpl }));
  const at = new Date(T0);
  assert.deepEqual((await k._historical(1, "5minute", at, at)).map((b) => b.h), [101, 100, 101]);
  assert.deepEqual((await k._historical(1, "5minute", at, at, { oi: true })).map((b) => b.h), [101, 1001, 101]);
  assert.deepEqual((await k._historical(1, "day", at, at)).length, 1, "three rows of one day are one day");
});

test("live candles against Zerodha's own: compared by time, off by more than 0.05%, and those Zerodha does not have", () => {
  const own = five([[100, 101, 99, 100], [100, 101, 99, 100], [100, 101, 99, 100]]);
  const theirs = [
    { t: "2026-12-07T09:15:00+0530", h: 101.04, l: 99, c: 100, v: 1050 },
    { t: "2026-12-07T09:20:00+0530", h: 101.5, l: 99, c: 100.2, v: 2000 },
  ];
  assert.deepEqual(compare(own, theirs), { n: 2, close: 1, high: 1, low: 0, volume: 1, missing: 1 });
});

test("stored candles against the day's own candle: a hole and a wrong high are named, a day that agrees is not", () => {
  const day = (/** @type {number} */ k) => T0 + k * 86400000;
  const bars = [...five([[100, 103, 99, 101], [101, 102, 98, 100]], day(0)), ...five([[100, 104, 99, 101], [101, 102, 98, 100]], day(1)), ...five([[100, 103, 98, 101]], day(2))];
  const days = ["2026-12-07", "2026-12-08", "2026-12-09"].map((t) => ({ t, o: 100, h: 103, l: 98, c: 100, v: 2000 }));
  assert.deepEqual(againstDays(bars, days), { days: 3, off: ["2026-12-08", "2026-12-09"] });
  assert.deepEqual(againstDays(bars, days, { from: "2026-12-09" }), { days: 1, off: ["2026-12-09"] });
});

test("a long read of 5-minute candles has the candle at the edge of two parts", async () => {
  const { MarketService } = require("../market/service");
  const now = Date.parse("2026-12-07T11:02:30+05:30");
  /** @type {number[][]} */ const asked = [];
  const svc = /** @type {any} */ (Object.create(MarketService.prototype));
  Object.assign(svc, {
    now: () => now, mode: () => "kite", _instrument: async () => ({ t: 1 }),
    _call: (/** @type {any} */ fn) => fn({ historical: async (/** @type {number} */ _t, /** @type {string} */ _i, /** @type {Date} */ a, /** @type {Date} */ b) => (asked.push([+a, +b]), []) }),
  });
  await svc.candles("SBIN", "5minute", { days: 200 });
  assert.ok(asked.length >= 2);
  const s = asked.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < s.length; i += 1) assert.equal(s[i][0], s[i - 1][1], "no minute between two parts is left out");
});
