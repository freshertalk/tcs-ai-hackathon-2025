"use strict";
// How fast a session is running (server/market/pace.js), and that the forecaster's bands follow it. Pure arithmetic.

const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../market/pace");
const H = require("../market/horizon");

const usualMove = (/** @type {number} */ slot, /** @type {number} */ sigma) => sigma * Math.sqrt(slot <= 0 ? P.SEASON[0] : P.SEASON[1 + Math.floor(slot / 6)]);

test("a session that moves as it usually does at each time of day reads 0; twice as lively reads above it, half below", () => {
  const run = (/** @type {number} */ times) => {
    const read = P.reader(0.001);
    let p = { day: 0, recent: 0, last: 0 };
    for (let s = 0; s < 40; s += 1) p = read(usualMove(s, 0.001) * times * (s % 2 ? 1 : -1), s);
    return p;
  };
  for (const v of Object.values(run(1))) assert.ok(Math.abs(v) < 1e-9);
  const [fast, slow] = [run(2), run(0.5)];
  assert.ok(fast.day > 0.8 && fast.recent > 0.8 && fast.last > 0.5);
  assert.ok(slow.day < -0.3 && slow.recent < -0.3 && slow.last < -0.3);
});

test("one shock is capped, leaves the last half hour after six bars, and stays in the day; a missing figure is a usual bar", () => {
  const read = P.reader(0.001);
  for (let s = 0; s < 12; s += 1) read(usualMove(s, 0.001), s);
  const shock = read(0.5, 12);
  assert.ok(shock.last <= Math.log(13) + 1e-9);
  let p = shock;
  for (let s = 13; s < 19; s += 1) p = read(usualMove(s, 0.001), s);
  assert.ok(Math.abs(p.recent) < 1e-9 && p.day > 0.4);
  assert.ok(Math.abs(P.reader(0.001)(NaN, 0).day) < 1e-9);
});

test("the band's factor: the same for an unknown pace as before, wider when faster, and nothing for a typical bar of each kind", () => {
  assert.equal(P.bandFactor(null, 1), 1);
  assert.equal(P.bandFactor(undefined, 2), 1);
  const f = (/** @type {number} */ x) => P.bandFactor({ day: x, recent: x, last: x }, 1);
  assert.ok(f(1) > f(0) && f(0) > f(-1) && Math.abs(f(0) - 1) < 0.05);
});

test("the forecaster's live band and the band it is scored by are the same, and both follow the pace", () => {
  const IST = 5.5 * 3600000;
  const open = Date.parse("2026-12-16T09:15:00Z") - IST;
  const day = (/** @type {number} */ k) => {
    let c = 500;
    return Array.from({ length: 30 }, (_, i) => {
      const o = c;
      c *= 1 + usualMove(i, 0.001) * k * (i % 2 ? 1 : -1);
      return { t: open + i * 300000, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 1000 };
    });
  };
  const resSd = Array.from({ length: H.T }, () => [1, 1, 1]);
  const W = Array.from({ length: H.T }, () => new Array(H.D).fill(0));
  const ctx = /** @type {any} */ ({ sigma: 0.001, day: 0.01, beta: 1, vol: null, prevClose: 500 });
  const model = /** @type {any} */ ({ W, resSd, z70: H.HORIZONS.map(() => 1), bandScale: 1 });
  const wide = (/** @type {number} */ k) => {
    const f = /** @type {any} */ (H.forecastFrom(day(k), ctx, model, {}));
    const row = H.dayRows(day(k), ctx, { targets: false, last: true, stride: 1000 }).pop();
    assert.ok(Math.abs(f.horizons[3].sd / f.sigma - P.bandFactor(/** @type {any} */ (row).pace, /** @type {any} */ (row).bucket)) < 1e-3);
    assert.deepEqual(f.pace, /** @type {any} */ (row).pace);
    return f.horizons[3].sd;
  };
  // the same kind of bar (the third regime) on both: only the pace differs
  assert.ok(wide(4) > wide(2.5));
});
