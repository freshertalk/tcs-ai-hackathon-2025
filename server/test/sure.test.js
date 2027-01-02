"use strict";
// What is said at 95 in 100 (market/sure.js, docs/architecture/79).
const test = require("node:test");
const assert = require("node:assert/strict");
const U = require("../market/sure");
const row = (/** @type {any} */ o, /** @type {string} */ id) => o.rows.find((/** @type {any} */ r) => r.id === id);

test("sure: a level far behind is settled, a near one is not, and never 100", () => {
  const far = U.sureOf({ price: 103, prevClose: 100, open: 102.9, high: 103.1, low: 99, reach: 0.01, min: 800 });
  assert.deepEqual([row(far, "close").side, row(far, "close").pct, row(far, "close").sure], ["above", 99, true]);
  assert.equal(row(far, "low").sure, true);
  assert.equal(row(far, "open").sure, false); // a tenth of the reach away
  assert.ok(row(far, "high").pct < 30);
  const down = U.sureOf({ price: 97, prevClose: 100, reach: 0.02, min: 800 });
  assert.deepEqual([row(down, "close").side, row(down, "close").sure], ["below", true]);
});

test("sure: last night's check can only make it stricter", () => {
  const q = { price: 101, prevClose: 100, reach: 0.01, min: 800 };
  const pct = (/** @type {number} */ scale) => row(U.sureOf({ ...q, scale }), "close").pct;
  assert.equal(pct(0.5), pct(1));
  assert.ok(pct(1.4) < pct(1));
});

test("sure: nothing is said without a reach, before 9:45, after the close or on the level itself", () => {
  const q = { price: 101, prevClose: 100, reach: 0.01, min: 800 };
  for (const bad of [{ reach: 0 }, { reach: null }, { min: 570 }, { min: 930 }, { price: NaN }, { prevClose: 101 }, { prevClose: null }]) assert.equal(U.sureOf({ ...q, ...bad }), null);
});

test("stay: wider for longer, for a livelier day and for a heavier bar; the 7 in 10 lies inside", () => {
  const q = { price: 1000, sigmaPct: 0.2, slot: 30 };
  const s = /** @type {any} */ (U.stayOf(q));
  assert.ok(s.m5.pct < s.m15.pct && s.m15.pct < s.h60.pct && s.h60.pct < s.rest.pct);
  for (const k of ["m5", "m15", "h60", "rest"]) assert.ok(s[k].low < s[k].low70 && s[k].low70 < 1000 && s[k].high70 > 1000 && s[k].high70 < s[k].high);
  const pace = { day: 1, recent: 1, last: 0.3 };
  assert.ok(/** @type {any} */ (U.stayOf({ ...q, pace })).m5.pct > s.m5.pct);
  assert.ok(/** @type {any} */ (U.stayOf({ ...q, volume: U.volumeOf(900, 100) })).m5.pct > s.m5.pct);
  assert.equal(/** @type {any} */ (U.stayOf({ ...q, scale: { m5: 0.5 } })).m5.pct, s.m5.pct); // never narrowed
  assert.ok(/** @type {any} */ (U.stayOf({ ...q, scale: { m5: 1.2 } })).m5.pct > s.m5.pct);
});

test("stay: the last hour has one line to the close; nothing without a price or after the last bar", () => {
  const late = /** @type {any} */ (U.stayOf({ price: 1000, sigmaPct: 0.2, slot: 66 }));
  assert.deepEqual([late.h60.minutes, late.rest], [40, null]);
  for (const bad of [{ price: 0 }, { price: null }, { sigmaPct: 0 }, { slot: 74 }, { slot: -1 }]) assert.equal(U.stayOf({ price: 1000, sigmaPct: 0.2, slot: 30, ...bad }), null);
  assert.deepEqual([U.volumeOf(100, 100), U.volumeOf(null, 100), U.volumeOf(5, 0)], [0, 0, 0]);
});

test("stay: moved to the price now with the same distances", () => {
  const s = U.stayOf({ price: 1000, sigmaPct: 0.2, slot: 30 });
  const m = /** @type {any} */ (U.around(s, 1100));
  assert.equal(m.h60.pct, /** @type {any} */ (s).h60.pct);
  assert.ok(Math.abs((m.h60.high / 1100 - 1) * 100 - m.h60.pct) < 0.02);
  assert.equal(U.around(null, 100), null);
});

test("the nightly check: too few sessions say nothing; what held less than 95% is stretched until it holds", () => {
  const key = (/** @type {number} */ i) => `2026-12-${String(i + 1).padStart(2, "0")}`;
  /** @returns {any} */ const day = (/** @type {number} */ right, /** @type {number} */ need) => ({
    sure: Array.from({ length: 200 }, (_, i) => (i < 100 ? [0.9, 0, i < right ? 1 : 0] : [1.4, 0, 1])),
    need: { m5: Array.from({ length: 100 }, (_, i) => (i < 90 ? 0.5 : need)), m15: [], h60: [], rest: [] },
  });
  const of = (/** @type {number} */ n, /** @type {number} */ right, /** @type {number} */ need) => /** @type {any} */ (U.score(new Map(Array.from({ length: n }, (_, i) => [key(i), day(right, need)]))));
  assert.equal(of(10, 100, 0.9).available, false);
  const good = of(20, 100, 0.9);
  assert.deepEqual([good.sure.right, good.model.sure, good.model.stay.m5, good.stay.m5], [100, 1, 1, 100]);
  const bad = of(20, 70, 1.2);
  assert.equal(bad.sure.right, 85);
  assert.ok(bad.model.sure > 1);
  assert.deepEqual([bad.stay.m5, bad.model.stay.m5], [90, 1.2]);
});

test("the nightly check counts real bars against what was known before them", () => {
  const S = require("../market/levelmap").sessionsOf;
  /** @type {any[]} */ const bars = [];
  let p = 1000;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  let day = Date.UTC(2026, 6, 1, 3, 45);
  for (let d = 0; d < 90; d += 1, day += 86400000) {
    if ([0, 6].includes(new Date(day).getUTCDay())) continue;
    for (let i = 0; i < 75; i += 1) {
      const o = p;
      p *= 1 + rnd() * 0.002;
      bars.push({ t: day + i * 300000, o, h: Math.max(o, p) * 1.0005, l: Math.min(o, p) * 0.9995, c: p, v: 1000 });
    }
  }
  /** @type {any} */ const acc = new Map();
  U.tally(acc, S(bars));
  assert.ok(acc.size > 0 && acc.size <= 20, String(acc.size));
  const first = [...acc.values()][0];
  assert.ok(first.sure.length > 5 && first.need.m5.length === 7 && first.need.rest.length === 6, JSON.stringify([first.sure.length, first.need.m5.length, first.need.rest.length]));
  assert.ok(first.need.m5.every((/** @type {number} */ x) => x > 0 && x < 5));
});
