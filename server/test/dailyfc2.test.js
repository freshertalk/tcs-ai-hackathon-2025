"use strict";
// daily-v2: six readings, ridge shrinkage chosen on held-out sessions, scored beside v1 and the random walk on the same
// forecasts. Made-up prices check the mechanics only.

const test = require("node:test");
const assert = require("node:assert/strict");
const DF = require("../market/dailyfc");
const D2 = require("../market/dailyfc2");
const { surely } = require("./helpers/surely");

/**
 * @param {number} seed
 */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const gauss = (/** @type {(...args: any[]) => any} */ r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
/**
 * sessions with an optional push from the last returns
 * @param {number} n
 * @param {number} seed
 */
function days(n, seed, push = (/** @type {unknown[]} */ ..._args) => 0) {
  const r = rng(seed);
  const out = /** @type {any} */ ([]);
  const rets = /** @type {any} */ ([]);
  let c = 100;
  const d = new Date("2025-01-01T00:00:00Z");
  while (out.length < n) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const x = push(rets) + 0.015 * gauss(r);
    const prev = c;
    rets.push(x);
    c *= Math.exp(x);
    out.push({ date: d.toISOString().slice(0, 10), o: prev * (1 + 0.002 * gauss(r)), h: c * 1.01, l: c * 0.99, c, v: 1000 * (1 + r()) });
  }
  return out;
}

test("ridge recovers a planted weight and shrinks with a large penalty", () => {
  const r = rng(3);
  const rows = Array.from({ length: 3000 }, () => {
    const x = Array.from({ length: 6 }, () => gauss(r));
    return [x, 0.5 * x[1] + 0.1 * gauss(r)];
  });
  const b = D2.ridge(/** @type {any} */ (rows), 1);
  assert.ok(Math.abs(b[1] - 0.5) < 0.02, `b1 ${b[1]}`);
  assert.ok(b.every((w, j) => j === 1 || Math.abs(w) < 0.02));
  assert.ok(Math.abs(D2.ridge(/** @type {any} */ (rows), 1e7)[1]) < 0.05);
});

test("readings at a session use nothing after it", () => {
  const all = days(160, 4);
  const mkt = D2.marketOf(/** @type {any} */ ([{ days: all }]));
  const S = DF.states(all);
  const full = D2.featuresAt(all, S, 120, mkt);
  const cut = all.slice(0, 121);
  const part = D2.featuresAt(cut, DF.states(cut), 120, D2.marketOf(/** @type {any} */ ([{ days: cut }])));
  assert.deepEqual(full, part);
});

test("on random walks v2 finds nothing to lead with, and v1 keeps the card", () => {
  const stocks = Array.from({ length: 25 }, (_, j) => ({ symbol: `S${j}`, days: days(260, 200 + j) }));
  const rep = D2.bench(stocks);
  assert.equal(rep.available, true);
  for (const r of rep.rows) {
    assert.equal(r.leads, false, `${r.id}: ${r.why}`);
    assert.ok(r.v1 && "rmsePct" in /** @type {object} */ (r.v1));
    assert.ok(r.strict);
  }
  const now = D2.forecastNow(stocks[0].days, surely(rep.model));
  assert.equal(surely(now).length, 3);
  for (const f of surely(now)) assert.ok(f.low90 <= f.low68 && f.low68 <= f.mid * 1.0001 && f.mid <= f.high68 * 1.0001 && f.high68 <= f.high90);
  assert.ok(surely(rep.model).market.length <= 30);
});

test("where a short-term reversal is real, v2 finds it, weights it, and misses by less than v1", () => {
  // each session gives back 30% of the last five sessions' move (made up)
  const push = (/** @type {any[]} */ rets) => (rets.length >= 5 ? -0.3 * rets.slice(-5).reduce((/** @type {any} */ a, /** @type {any} */ x) => a + x, 0) : 0);
  const stocks = Array.from({ length: 40 }, (_, j) => ({ symbol: `R${j}`, days: days(300, 900 + j, /** @type {any} */ (push)) }));
  const rep = D2.bench(stocks);
  const day = /** @type {any} */ (rep.rows).find((/** @type {any} */ r) => r.h === 1);
  assert.ok(surely(surely(day).weights).rev < -0.05, `rev weight ${surely(surely(day).weights).rev}`);
  assert.ok(surely(surely(day).model).rmsePct < surely(surely(day).v1).rmsePct, `v2 ${surely(surely(day).model).rmsePct} vs v1 ${surely(surely(day).v1).rmsePct}`);
  assert.ok(surely(surely(day).model).hitPct > 52, `hit ${surely(surely(day).model).hitPct}`);
});
