"use strict";
// Next day, week and month (dailyfc): the daily bars, no look-ahead, honest bands, and the verdict against a random walk.
// Synthetic prices only check the arithmetic; they say nothing about the real market.

const test = require("node:test");
const assert = require("node:assert/strict");
const DF = require("../market/dailyfc");

const IST = 5.5 * 3600 * 1000;
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());

/** Weekday sessions from 2025-01-01, one close each; `drift(i, prevReturns)` adds a push. */
function days(n, seed, drift = () => 0) {
  const r = rng(seed);
  const out = [];
  let c = 100;
  const rets = [];
  const d = new Date("2025-01-01T00:00:00Z");
  while (out.length < n) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const x = drift(out.length, rets) + 0.015 * gauss(r);
    rets.push(x);
    c *= Math.exp(x);
    out.push({ date: d.toISOString().slice(0, 10), o: c, h: c * 1.005, l: c * 0.995, c, v: 1000 });
  }
  return out;
}

test("dailyOf: 5-minute bars become one bar per IST session", () => {
  const t0 = Date.parse("2026-12-01T09:15:00+05:30");
  const bars = [
    { t: t0, o: 10, h: 11, l: 9, c: 10.5, v: 5 },
    { t: t0 + 5 * 60000, o: 10.5, h: 12, l: 10, c: 11.5, v: 7 },
    { t: t0 + 86400000, o: 11, h: 11.2, l: 10.8, c: 11, v: 3 },
  ];
  const d = DF.dailyOf(bars);
  assert.equal(d.length, 2);
  assert.deepEqual([d[0].date, d[0].o, d[0].h, d[0].l, d[0].c, d[0].v], ["2026-12-01", 10, 12, 9, 11.5, 12]);
  assert.equal(new Date(d[0].t + IST).toISOString().slice(11, 16), "09:15");
});

test("a forecast made at a session uses nothing after it", () => {
  const all = days(200, 3);
  const model = DF.fit([{ days: all.slice(0, 120) }], all[120].date);
  const full = DF.forecastAt(all, DF.states(all), 150, model, 5);
  const cut = all.slice(0, 151);
  const part = DF.forecastAt(cut, DF.states(cut), 150, model, 5);
  assert.deepEqual(full, part);
});

test("on a random walk the drift is shrunk towards none, the bands hold, and nothing is proven", () => {
  const stocks = Array.from({ length: 30 }, (_, j) => ({ symbol: `S${j}`, days: days(260, 100 + j) }));
  const rep = DF.bench(stocks);
  assert.equal(rep.available, true);
  assert.equal(rep.rows.length, 3);
  for (const row of rep.rows) {
    assert.ok(row.k <= 0.35, `k ${row.k} for h ${row.h}`);
    assert.notEqual(row.verdict, "beats the random walk", `${row.id}: ${row.why}`);
  }
  const day = rep.rows.find((r) => r.h === 1);
  assert.ok(day.model.band68Pct > 60 && day.model.band68Pct < 76, `68% band held ${day.model.band68Pct}%`);
  assert.ok(day.model.band90Pct > 84 && day.model.band90Pct < 95, `90% band held ${day.model.band90Pct}%`);
  assert.ok(day.walk.maePct > 0 && day.model.rmsePct > 0);
  // the record carries a small model for today's forecasts
  assert.equal(rep.model.z[1].length, 201);
  const now = DF.forecastNow(stocks[0].days, rep.model);
  assert.equal(now.length, 3);
  for (const f of now) assert.ok(f.low90 <= f.low68 && f.low68 <= f.high68 && f.high68 <= f.high90 && f.pUp >= 0 && f.pUp <= 1);
});

test("where momentum really carries on, the model finds it and beats the random walk", () => {
  // each session's push follows the last 20 sessions' average return (a strong, made-up persistence)
  const push = (i, rets) => (rets.length >= 20 ? 0.9 * (rets.slice(-20).reduce((a, x) => a + x, 0) / 20) + 0.002 * Math.sin(i / 15) : 0);
  const stocks = Array.from({ length: 40 }, (_, j) => ({ symbol: `M${j}`, days: days(300, 500 + j, push) }));
  const rep = DF.bench(stocks);
  const month = rep.rows.find((r) => r.h === 21);
  assert.ok(month.k > 0.2, `k ${month.k}`);
  assert.ok(month.model.rmseSkill > 0, `skill ${month.model.rmseSkill}`);
});

test("too little history says so", () => {
  const rep = DF.bench([{ symbol: "X", days: days(50, 1) }]);
  assert.equal(rep.available, false);
  assert.match(rep.reason, /Too little/);
});
