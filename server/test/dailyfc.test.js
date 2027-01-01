"use strict";
// Next day, week and month (dailyfc): the daily bars, no look-ahead, honest bands, and the verdict against a random walk.
// Synthetic prices only check the arithmetic; they say nothing about the real market.

const test = require("node:test");
const assert = require("node:assert/strict");
const DF = require("../market/dailyfc");
const { surely } = require("./helpers/surely");

const IST = 5.5 * 3600 * 1000;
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
 * Weekday sessions from 2025-01-01, one close each; `drift(i, prevReturns)` adds a push.
 * @param {number} n
 * @param {number} seed
 */
function days(n, seed, /** @type {(i: number, rets: number[]) => number} */ drift = () => 0) {
  const r = rng(seed);
  const out = /** @type {any} */ ([]);
  let c = 100;
  const rets = [];
  const d = new Date("2025-01-01T00:00:00Z");
  while (out.length < n) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    /** @type {number} */ const x = drift(out.length, rets) + 0.015 * gauss(r);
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
  const model = DF.fit(/** @type {any} */ ([{ days: all.slice(0, 120) }]), all[120].date);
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
  for (const row of /** @type {import("../market/dailyfc").DailyRow[]} */ (/** @type {unknown} */ (rep.rows))) {
    assert.ok(surely(row.k) <= 0.35, `k ${row.k} for h ${row.h}`);
    assert.notEqual(row.verdict, "beats the random walk", `${row.id}: ${row.why}`);
  }
  const day = /** @type {import("../market/dailyfc").DailyRow[]} */ (/** @type {unknown} */ (rep.rows)).find((r) => r.h === 1);
  assert.ok(surely(surely(surely(day).model).band68Pct) > 60 && surely(surely(surely(day).model).band68Pct) < 76, `68% band held ${surely(surely(day).model).band68Pct}%`);
  assert.ok(surely(surely(day).model).band90Pct > 84 && surely(surely(day).model).band90Pct < 95, `90% band held ${surely(surely(day).model).band90Pct}%`);
  assert.ok(surely(surely(day).walk).maePct > 0 && surely(surely(day).model).rmsePct > 0);
  // the record carries a small model for today's forecasts
  assert.equal(surely(rep.model).z[1].length, 201);
  const now = DF.forecastNow(stocks[0].days, surely(rep.model));
  assert.equal(surely(now).length, 3);
  for (const f of surely(now)) assert.ok(f.low90 <= f.low68 && f.low68 <= f.high68 && f.high68 <= f.high90 && f.pUp >= 0 && f.pUp <= 1);
});

test("where momentum really carries on, the model finds it and beats the random walk", () => {
  // each session's push follows the last 20 sessions' average return (a strong, made-up persistence)
  const push = (/** @type {number} */ i, /** @type {any[]} */ rets) => (rets.length >= 20 ? 0.9 * (rets.slice(-20).reduce((/** @type {any} */ a, /** @type {any} */ x) => a + x, 0) / 20) + 0.002 * Math.sin(i / 15) : 0);
  const stocks = Array.from({ length: 40 }, (_, j) => ({ symbol: `M${j}`, days: days(300, 500 + j, /** @type {any} */ (push)) }));
  const rep = DF.bench(stocks);
  const month = /** @type {import("../market/dailyfc").DailyRow[]} */ (/** @type {unknown} */ (rep.rows)).find((r) => r.h === 21);
  assert.ok(surely(surely(month).k) > 0.2, `k ${surely(month).k}`);
  assert.ok(surely(surely(surely(month).model).rmseSkill) > 0, `skill ${surely(surely(month).model).rmseSkill}`);
});

test("too little history says so", () => {
  const rep = DF.bench(/** @type {any} */ ([{ symbol: "X", days: days(50, 1) }]));
  assert.equal(rep.available, false);
  assert.match(surely(rep.reason), /Too little/);
});

test("8 Dec 2026: a fixed cut scores on the same sessions; fitOn fits on more stocks than are scored; the default is unchanged", () => {
  const stocks = Array.from({ length: 6 }, (_, j) => ({ symbol: `S${j}`, days: days(260, 70 + j) }));
  const more = Array.from({ length: 6 }, (_, j) => ({ symbol: `X${j}`, days: days(260, 170 + j) }));
  const plain = DF.bench(stocks);
  assert.deepEqual(DF.bench(stocks, { cut: null, fitOn: null }), plain);
  assert.equal("fittedOn" in plain, false);
  const cut = stocks[0].days[200].date;
  const fixed = DF.bench(stocks, { cut });
  assert.equal(fixed.trainedTo, cut);
  const wide = DF.bench(stocks, { cut, fitOn: stocks.concat(more) });
  assert.equal(wide.fittedOn, 12);
  assert.equal(wide.stocks, 6);
  assert.equal(surely(/** @type {import("../market/dailyfc").DailyRow} */ (/** @type {unknown} */ (wide.rows[0])).model).n, surely(/** @type {import("../market/dailyfc").DailyRow} */ (/** @type {unknown} */ (fixed.rows[0])).model).n, "scored on the same forecasts");
  const DF2 = require("../market/dailyfc2");
  const w2 = DF2.bench(stocks, { cut, fitOn: stocks.concat(more) });
  assert.equal(w2.trainedTo, cut);
  assert.equal(w2.fittedOn, 12);
  assert.deepEqual(DF2.bench(stocks, {}), DF2.bench(stocks));
});

test("8 Dec 2026: the bench publishes a longer-history daily model only when it is at least as good on every horizon", async () => {
  const { Bench, notAsGood } = require("../bench");
  const row = (/** @type {number} */ h, /** @type {number} */ skill, verdict = "not proven") => ({ h, name: `${h} d`, model: { rmseSkill: skill }, verdict });
  const year = { available: true, to: "2026-12-04", trainedTo: "2026-08-01", rows: [row(1, 0.01), row(5, 0.02, "beats the random walk")] };
  assert.equal(notAsGood({ available: true, to: "2026-12-04", rows: [row(1, 0.01), row(5, 0.03, "beats the random walk")] }, year), "");
  assert.match(notAsGood({ available: true, to: "2026-12-04", rows: [row(1, 0.0), row(5, 0.05, "beats the random walk")] }, year), /1 d: miss skill/);
  assert.equal(notAsGood({ available: true, to: "2026-12-04", rows: [row(1, 0.006), row(5, 0.05, "beats the random walk")] }, year), "", "rounding is not a loss");
  assert.match(notAsGood({ available: true, to: "2026-12-04", rows: [row(1, 0.007), row(5, 0.02, "beats the random walk")] }, year), /adds up to/);
  assert.match(notAsGood({ available: true, to: "2026-12-04", rows: [row(1, 0.02), row(5, 0.03)] }, year), /beats the random walk on 0/);
  assert.match(notAsGood({ available: true, to: "2026-12-01", rows: [row(1, 0.5), row(5, 0.5, "beats the random walk")] }, year), /reach 2026-12-01/);
  assert.match(notAsGood({ available: false, reason: "Too little" }, year), /Too little/);
  assert.equal(notAsGood({ available: true, to: "2026-12-04", rows: [] }, { available: false }), "");

  // a strong, made-up persistence over 4 years: the long history (and the extra stocks) can only help or tie
  const push = (/** @type {any} */ i, /** @type {any[]} */ rets) => (rets.length >= 20 ? 0.9 * (rets.slice(-20).reduce((/** @type {any} */ a, /** @type {any} */ x) => a + x, 0) / 20) : 0);
  const longs = Array.from({ length: 12 }, (_, j) => ({ symbol: `L${j}`, days: days(1000, 900 + j, /** @type {any} */ (push)) }));
  const extra = new Map(Array.from({ length: 8 }, (_, j) => [`E${j}`, days(600, 1900 + j, /** @type {any} */ (push))]));
  const shortOf = (/** @type {{ symbol: any; days: string | any[]; }} */ s) => ({ symbol: s.symbol, days: s.days.slice(-250) });
  const DF2 = require("../market/dailyfc2");
  const y1 = DF.bench(/** @type {any} */ (longs.map(shortOf)));
  const y2 = DF2.bench(/** @type {any} */ (longs.map(shortOf)));
  const bench = new Bench(/** @type {any} */ ({ docs: /** @type {any} */ (null), history: () => /** @type {any} */ (null), universe: () => [], wide: (/** @type {string} */ s) => extra.get(s) || null, wideSymbols: () => [...extra.keys(), "L0"], log: { log() {}, error() {} } }));
  const out = await /** @type {import("../bench").Later} */ (/** @type {unknown} */ (bench))._dailyLong(longs, y1, y2);
  // windows shortest first (5 years cannot be filled by this 4-year history), then the NIFTY 500's extra stocks once
  assert.deepEqual(out.pick.tried.map((/** @type {{ id: string; }} */ x) => x.id.replace(/^long-?\w*\+500$/, "+500")), ["long-2y", "long-3y", "long", "+500"]);
  assert.match(out.pick.tried[3].label, /8 more NIFTY 500 stocks/);
  assert.ok(out.pick.tried[0].from > out.pick.tried[1].from && out.pick.tried[1].from > out.pick.tried[2].from);
  for (const d of [out.daily, out.daily2].filter(Boolean)) {
    assert.equal(d.trainedTo, y1.trainedTo, "scored on the same latest sessions");
    assert.equal(d.source.cut, y1.trainedTo);
  }
  if (out.daily) assert.equal(notAsGood(out.daily, y1), "");
  if (out.daily2) assert.equal(notAsGood(out.daily2, y2), "");
  assert.match(out.pick.why, /same sessions/);
  // a weak one-year run (it missed by more than "no move" everywhere): the longer history is published, tagged with its source
  const weak = { ...y1, rows: y1.rows.map((r) => ({ ...r, verdict: "worse than the random walk", model: { ...surely(/** @type {import("../market/dailyfc").DailyRow} */ (/** @type {unknown} */ (r)).model), rmseSkill: -0.5 } })) };
  const won = await /** @type {import("../bench").Later} */ (/** @type {unknown} */ (bench))._dailyLong(longs, weak, y2);
  assert.ok(won.daily, JSON.stringify(won.pick.tried));
  assert.match(won.daily.source.id, /^long/);
  assert.ok(won.daily.source.window && won.daily.source.from, JSON.stringify(won.daily.source));
  // the shortest window that passes wins unless a longer one is better by more than rounding
  const passed = won.pick.tried.filter((/** @type {{ daily: string; }} */ x) => x.daily === "at least as good");
  const first = passed[0];
  const chosen = won.pick.tried.find((/** @type {{ id: any; }} */ x) => x.id === won.daily.source.id);
  assert.ok(chosen === first || surely(chosen).skill > first.skill + 0.005, JSON.stringify(won.pick.tried));
  assert.equal(won.daily.model.trainedTo, "every session");
  assert.match(won.pick.used, /daily-v1: long/);
  assert.match(won.pick.why, /at least as well/);

  // a one-year run that cannot be matched: the one-year models stay
  const strong = { ...y1, rows: y1.rows.map((r) => ({ ...r, model: { ...surely(/** @type {import("../market/dailyfc").DailyRow} */ (/** @type {unknown} */ (r)).model), rmseSkill: 0.99 } })) };
  const strong2 = { ...y2, rows: y2.rows.map((r) => ({ ...r, model: { ...surely(/** @type {import("../market/dailyfc").DailyRow} */ (/** @type {unknown} */ (r)).model), rmseSkill: 0.99 } })) };
  const kept = await /** @type {import("../bench").Later} */ (/** @type {unknown} */ (bench))._dailyLong(longs, strong, strong2);
  assert.equal(kept.daily, undefined);
  assert.equal(kept.daily2, undefined);
  assert.equal(kept.pick.used, "year");
  assert.match(kept.pick.why, /one-year models stay/);
  // nothing saved yet
  assert.match((await /** @type {import("../bench").Later} */ (/** @type {unknown} */ (bench))._dailyLong([], y1, y2)).pick.why, /no long daily history/);
});
