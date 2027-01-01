"use strict";
// The stricter readings (4 Dec 2026): many engines tried at once (Holm), the daily t-statistic counting dates rather than
// stocks, the ship gate's drawdown and profit-factor checks, and the call card's "watch only" below 1.5× reward-to-risk.

const test = require("node:test");
const assert = require("node:assert/strict");
const B = require("../market/bench");
const DF = require("../market/dailyfc");
const CC = require("../market/callcard");
const { surely } = require("./helpers/surely");

test("a p-value from t matches the familiar values", () => {
  assert.ok(Math.abs(surely(B.pOfT(1.96, 5000)) - 0.025) < 0.001);
  assert.ok(Math.abs(surely(B.pOfT(2, 30)) - 0.0275) < 0.002);
  assert.ok(surely(B.pOfT(-3, 50)) > 0.99);
});

test("Holm: a lone t of 2.1 among twenty engines no longer counts; a t of 5 still does; plain verdicts are untouched", () => {
  const rows = Array.from({ length: 20 }, (_, j) => ({ id: `e${j}`, verdict: "not proven", t: 0.3 * (j % 5) - 0.5, sessions: 200 }));
  rows[3] = { id: "lucky", verdict: "passes the bench", t: 2.1, sessions: 200 };
  rows[7] = { id: "strong", verdict: "passes the bench", t: 5, sessions: 200 };
  B.holm(rows);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(by.lucky.verdict, "passes the bench");
  assert.equal(/** @type {any} */ (by.lucky).strict.pass, false);
  assert.match(/** @type {any} */ (by.lucky).strict.why, /luck/);
  assert.equal(/** @type {any} */ (by.strong).strict.pass, true);
  assert.equal(/** @type {any} */ (by.strong).strict.family, 20);
  assert.equal(/** @type {any} */ (by.e0).strict.pass, false);
});

test("the ship gate also needs the stricter pass, no deeper drawdown and no lower profit factor than the old engine", () => {
  const fakeAcc = () => ({ acc: { days: new Map(), stocks: new Set(), skipped: 0 }, coin: { days: new Map(), stocks: new Set(), skipped: 0 } });
  // build the report from a stub: only `versus` is examined, through the rows judge() would give
  const rep = B.report({ naive: fakeAcc() });
  assert.ok(Array.isArray(rep.versus));
  // the checks are named in each versus row when the new engines are present
  const accs = { naive: fakeAcc(), "edge:all": fakeAcc() };
  const r2 = B.report(accs);
  const v = r2.versus.find((x) => x.id === "edge:all");
  assert.ok(v && v.checks && "drawdown" in v.checks && "profitFactor" in v.checks && "strict" in v.checks);
  assert.equal(v.beats, false);
  assert.equal(v.ship, "kept running, given no weight");
});

test("daily: twenty identical stocks give the same t-sample as one — a day counts once, however many stocks moved", () => {
  /**
   * @type {{ date: string; o: number; h: number; l: number; c: number; v: number; }[]}
   */
  const days = [];
  let c = 100;
  const d = new Date("2025-01-01T00:00:00Z");
  let s = 9;
  while (days.length < 260) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    s = (s * 1664525 + 1013904223) >>> 0;
    c *= Math.exp(((s / 4294967296) - 0.5) * 0.03);
    days.push({ date: d.toISOString().slice(0, 10), o: c, h: c, l: c, c, v: 1 });
  }
  const one = DF.bench([{ symbol: "A", days: /** @type {any} */ (days) }]);
  const many = DF.bench(/** @type {any} */ (Array.from({ length: 20 }, (_, j) => ({ symbol: `S${j}`, days }))));
  for (const h of [1, 5]) {
    const a = surely(one.rows.find((r) => r.h === h)).model;
    const b = surely(many.rows.find((r) => r.h === h)).model;
    assert.equal(/** @type {import("./helpers/surely").With<NonNullable<typeof b>, "tSample">} */ (surely(b)).tSample, /** @type {import("./helpers/surely").With<NonNullable<typeof a>, "tSample">} */ (surely(a)).tSample, `h ${h}`);
  }
  for (const r of many.rows) assert.ok(r.strict && /** @type {{ family: number }} */ (r.strict).family >= 0);
});

test("the call card: below 1.5× reward-to-risk is watch only; the proven flag needs the stricter pass too", () => {
  assert.deepEqual(CC.worth([{ rr: 0.9 }, { rr: 1.4 }]).tradeable, false);
  assert.deepEqual(CC.worth([{ rr: 1 }, { rr: 2 }]).tradeable, true);
  const plain = { rows: [{ id: "edge:all", verdict: "passes the bench", why: "w", latest: { hitPct: 50 } }] };
  assert.equal(CC.benchSays(plain, "edge:all").proven, true); // an older record without `strict`
  const strict = { rows: [{ id: "edge:all", verdict: "passes the bench", why: "w", latest: { hitPct: 50 }, strict: { pass: false, why: "with 20 engines tried at once a result this strong can come by luck" } }] };
  const said = CC.benchSays(strict, "edge:all");
  assert.equal(said.proven, false);
  assert.match(said.why, /luck/);
});

test("speed: the signals worked out once give exactly the ensemble's list worked out the old way", () => {
  const DP = require("../market/daypicks");
  const bars = [];
  let c = 300;
  let s = 5;
  const d = new Date("2025-11-03T00:00:00Z");
  let made = 0;
  while (made < 60) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) {
      const t0 = Date.parse(`${d.toISOString().slice(0, 10)}T09:15:00+05:30`);
      for (let k = 0; k < 75; k += 1) {
        s = (s * 1664525 + 1013904223) >>> 0;
        const o = c;
        c *= 1 + (s / 4294967296 - 0.5) * 0.006;
        bars.push({ t: t0 + k * 300000, o, h: Math.max(o, c) * 1.001, l: Math.min(o, c) * 0.999, c, v: 1000 });
      }
      made += 1;
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  const proxy = new Map();
  DP.addToMarket(proxy, DP.analyse(bars));
  const P = B.prepare(bars, proxy);
  const TE = require("../market/traderedge");
  const old = B.componentSignals(P.F, TE.readings(P.F.b), proxy).map((x) => ({ i: x.i, side: x.side, stop: x.stop, target: x.target, rr: x.rr, hold: x.hold || null, key: x.key, engine: x.engine, tag: x.tag })); // hold: a short-lived set-up's time limit (27 Dec 2026)
  assert.deepEqual(P.comp, old);
  // and the bench's figures are the same with or without the shared work
  const a = B.benchStock({}, "X", bars, { proxy });
  const b = B.benchStock({}, "X", bars, { proxy, prep: P });
  assert.deepEqual(B.report(a), B.report(b));
});

test("ensemble v2: weights come from earlier months only, shrink small samples, and agreement lifts a call over the bar", () => {
  const tally = new Map([
    ["edge:zone-trend|trend·normal|2026-01", { n: 40, sum: 8 }], // +0.2R over 40 trades
    ["edge:zone-trend|trend·normal|2026-03", { n: 40, sum: -40 }], // a later bad month must not count for February
    ["setup:orb|trend·normal|2026-01", { n: 4, sum: 4 }], // +1R but only 4 trades
  ]);
  const score = B.stackScores(tally);
  assert.equal(score("edge:zone-trend", "trend·normal", "2026-01"), 0); // nothing before January
  assert.equal(score("edge:zone-trend", "trend·normal", "2026-02"), 0.1); // 8 / (40 + 40)
  assert.ok(Math.abs(surely(score("setup:orb", "trend·normal", "2026-02")) - 4 / 44) < 1e-9); // shrunk from 1R to about 0.09R
  assert.ok(surely(score("edge:zone-trend", "trend·normal", "2026-04")) < 0); // after the bad month
  assert.equal(B.STACK2.bar, 0.08);
});
