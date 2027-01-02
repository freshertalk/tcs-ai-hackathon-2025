"use strict";
// No engine may look ahead (2 January 2027, improvement/BACKLOG.md B7). The bars AFTER a moment are replaced by a wild market and every
// engine of the bench is asked again: each call made up to that moment must be the same call, the market's own figures included. An engine
// added later is covered by itself, because the test walks the bench's list (market/bench.js prepare).
const test = require("node:test");
const assert = require("node:assert/strict");
const B = require("../market/bench");
const DP = require("../market/daypicks");

/** @typedef {{ t: number, o: number, h: number, l: number, c: number, v: number }} Bar */
/** Weekday sessions of a seeded walk with quiet and busy spells, gaps and trends, so that most kinds of call come up. */
function walk(/** @type {number} */ seed, /** @type {number} */ days) {
  const r = B.rng(seed);
  /** @type {Bar[]} */ const out = [];
  let p = 500;
  let d = Date.UTC(2026, 5, 1);
  for (let k = 0; k < days; ) {
    d += 86400000;
    const wd = new Date(d).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    k += 1;
    p *= 1 + (r() - 0.5) * 0.03; // the gap
    const lean = (r() - 0.5) * 0.0022;
    for (let s = 0; s < 75; s += 1) {
      const busy = s < 12 || s > 62 || r() < 0.08 ? 3 : 1;
      const o = p;
      const c = o * (1 + (r() - 0.5) * 0.0035 * busy + lean * (s < 40 ? 1 : -0.7));
      out.push({ t: d + 3.75 * 3600000 + s * 300000, o, h: Math.max(o, c) * (1 + r() * 0.0012), l: Math.min(o, c) * (1 - r() * 0.0012), c, v: Math.round((40000 + r() * 90000) * busy) });
      p = c;
    }
  }
  return out;
}
/** The same bars up to `k`; after it a market that has nothing to do with the real one. */
function otherwise(/** @type {Bar[]} */ bars, /** @type {number} */ k, /** @type {number} */ seed) {
  const r = B.rng(seed);
  return bars.map((b, i) => {
    if (i <= k) return b;
    const f = 1 + (r() - 0.3) * 0.2;
    return { t: b.t, o: b.o * f, h: Math.max(b.o, b.c) * f * 1.02, l: Math.min(b.o, b.c) * f * 0.98, c: b.c * f, v: Math.round(b.v * (0.1 + r() * 12)) };
  });
}
/** Every call of every engine on the first stock, as text, up to bar k. */
function calls(/** @type {Bar[][]} */ stocks, /** @type {number} */ k) {
  const proxy = new Map();
  for (const b of stocks) DP.addToMarket(proxy, DP.analyse(b));
  const P = B.prepare(stocks[0], proxy);
  const lists = { setups: P.su, daypicks: P.dp || [], edge: P.ed, regimes: P.comp };
  return Object.fromEntries(Object.entries(lists).map(([id, list]) => [id, list.filter((s) => s.i <= k).map((s) => JSON.stringify(s))]));
}

test("no engine looks ahead: another future leaves every call made before it as it was", () => {
  const stocks = [3, 4, 5].map((s) => walk(s, 32));
  const last = stocks[0].length - 1;
  /** @type {Set<string>} */ const kinds = new Set();
  let n = 0;
  // the cut falls in the middle of a session, in its first hour, at its last bar but one, and a few days back
  for (const k of [last - 40, last - 68, last - 1, last - 75 * 3 - 33, last - 75 * 6 - 12]) {
    const was = calls(stocks, k);
    const now = calls(stocks.map((b, i) => otherwise(b, k, 100 + i)), k);
    for (const id of Object.keys(was)) {
      assert.deepEqual(now[id], was[id], `${id}: a call before bar ${k} changed with the bars after it`);
      n += was[id].length;
      for (const s of was[id]) kinds.add(`${id}:${JSON.parse(s).id || JSON.parse(s).engine || ""}`);
    }
  }
  assert.ok(n > 300, `only ${n} calls were compared`);
  for (const id of ["setups", "daypicks", "edge", "regimes"]) assert.ok([...kinds].some((x) => x.startsWith(`${id}:`)), `${id} made no call, so nothing was proved of it`);
  assert.ok([...kinds].filter((x) => x.startsWith("setups:")).length >= 8, `few kinds of set-up came up: ${[...kinds].join(", ")}`);
});

test("the test itself can see a peek: an engine that reads the next bar is caught", () => {
  const bars = walk(9, 4);
  const peek = (/** @type {Bar[]} */ b, /** @type {number} */ k) => b.slice(0, k + 1).map((_, i) => (b[i + 1] && b[i + 1].c > b[i].c ? "long" : "short"));
  const k = bars.length - 30;
  const was = peek(bars, k);
  assert.ok([1, 2, 3, 4, 5, 6].some((s) => JSON.stringify(peek(otherwise(bars, k, s), k)) !== JSON.stringify(was)));
});
