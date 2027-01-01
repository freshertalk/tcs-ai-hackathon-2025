"use strict";
// The day's high and low (range-v1) and the shared scoring rules (fcstats): the published estimators on known values, no
// look-ahead, and the lead given only to an estimator that measurably beats the average-range rule. Made-up prices check
// the mechanics only.

const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const must = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};
const ST = require("../market/fcstats");
const LM = require("../market/levelmap");
const RF = require("../market/rangefc");
const { rng, gauss, bars5 } = require("./helpers/synthbars");

const near = (/** @type {number | null} */ a, /** @type {number} */ b, tol = 1e-9) => Math.abs(/** @type {NonNullable<typeof a>} */ (a) - b) <= tol;
const istDate = (/** @type {number} */ ms) => new Date(ms + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

test("the range estimators on known values", () => {
  // every session: open 100, high 102, low 99, close 100, no gap
  const same = Array.from({ length: 25 }, () => ({ o: 100, h: 102, l: 99, c: 100 }));
  const hl = Math.log(102 / 99);
  assert.ok(near(ST.parkinson(/** @type {any} */ (same), 20), (hl * hl) / (4 * Math.log(2))));
  assert.ok(near(ST.garmanKlass(/** @type {any} */ (same), 20), 0.5 * hl * hl)); // the close equals the open
  // Yang-Zhang with no gaps and no open-to-close move is the Rogers-Satchell term alone
  const rs = Math.log(102 / 100) * Math.log(102 / 100) + Math.log(99 / 100) * Math.log(99 / 100);
  const k = 0.34 / (1.34 + 21 / 19);
  assert.ok(near(ST.yangZhang(/** @type {any} */ (same), 20), (1 - k) * rs));
  assert.equal(ST.yangZhang(/** @type {any} */ (same.slice(0, 20)), 20), null); // needs the close before the window
  assert.equal(ST.parkinson(/** @type {any} */ (same.slice(0, 4))), null);
  // a pure overnight gap of ±1% each session shows up in Yang-Zhang and in neither range estimator
  let c = 100;
  const gappy = Array.from({ length: 25 }, (_, j) => {
    const o = c * (j % 2 ? 1.01 : 0.99);
    c = o;
    return { o, h: o, l: o, c: o };
  });
  assert.equal(ST.parkinson(/** @type {any} */ (gappy), 20), 0);
  assert.ok(must(ST.yangZhang(/** @type {any} */ (gappy), 20)) > 0.00009);
});

test("the scoring rules: pinball loss, interval score, Wilson range, per-date t, least squares, quantiles", () => {
  assert.ok(near(ST.pinball(10, 8, 0.9), 1.8));
  assert.ok(near(ST.pinball(8, 10, 0.9), 0.2));
  // the pinball loss is least at the true quantile
  const r = rng(5);
  const ys = Array.from({ length: 4000 }, () => gauss(r)).sort((a, z) => a - z);
  const loss = (/** @type {number | null} */ f) => ys.reduce((s, y) => s + ST.pinball(y, /** @type {NonNullable<typeof f>} */ (f), 0.9), 0);
  const q90 = must(ST.quantile(ys, 0.9));
  assert.ok(loss(q90) < loss(q90 + 0.3) && loss(q90) < loss(q90 - 0.3));
  assert.ok(near(ST.interval(5, 4, 6, 0.1), 2));
  assert.ok(near(ST.interval(7, 4, 6, 0.1), 2 + 20));
  assert.deepEqual(ST.wilson(50, 100), [40.4, 59.6]);
  assert.equal(ST.wilson(0, 0), null);
  const c = ST.clustered([1, 2, 3]);
  assert.ok(near(c.mean, 2) && near(c.se, 1 / Math.sqrt(3)) && near(c.t, 2 * Math.sqrt(3)));
  assert.equal(ST.clustered([4]).t, null);
  const rows = Array.from({ length: 50 }, (_, j) => [[1, j, j * j], 3 - 2 * j + 0.5 * j * j]);
  const b = must(ST.solve(/** @type {any} */ (rows)));
  assert.ok(near(b[0], 3, 1e-6) && near(b[1], -2, 1e-6) && near(b[2], 0.5, 1e-6));
  assert.equal(ST.solve([[[1, 1], 2], [[2, 2], 4]]), null); // no unique answer
  assert.equal(ST.quantile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(ST.quantile([1, 2], 0.75), 1.75);
});

test("realized variance is the sum of squared 5-minute returns; a session's volatility uses nothing from that session on", () => {
  const bars = bars5(40, 21);
  const S = LM.sessionsOf(bars);
  const D = RF.seriesOf(S);
  const s = S[10];
  let rv = Math.log(s.bars[0].c / s.o) ** 2;
  for (let i = 1; i < s.bars.length; i += 1) rv += Math.log(s.bars[i].c / s.bars[i - 1].c) ** 2;
  assert.ok(near(D[10].rv, rv, 1e-15));
  assert.equal(D[10].date, s.date);
  const k = 30;
  const har = { har: [-1, 0.5, 0.3, 0.1], hargap: [-1, 0.5, 0.3, 0.1, 0.4], harm: [-1, 0.5, 0.3, 0.1, 0.2, 0.1], hargapm: [-1, 0.5, 0.3, 0.1, 0.4, 0.2, 0.1] };
  const mkt = new Map(D.map((d, j) => [d.date, -9 + (j % 5) / 10]));
  const before = must(RF.sigmasAt(D, k, RF.ewmaOf(D), har, D[k].o, mkt));
  assert.ok(Object.values(before).every((x) => /** @type {NonNullable<typeof x>} */ (x) > 0));
  const changed = D.map((d, j) => (j >= k ? { ...d, h: d.h * 2, l: d.l / 2, c: d.c * 1.5, rv: d.rv * 50 } : d));
  assert.deepEqual(RF.sigmasAt(changed, k, RF.ewmaOf(changed), har, changed[k].o, new Map([...mkt].map(([d, m]) => [d, d >= D[k].date ? 5 : m]))), before, "the market's own later days are not read either");
  const blind = must(RF.sigmasAt(D, k, RF.ewmaOf(D), har, D[k].o));
  assert.deepEqual([blind.harm, blind.hargapm, blind.hargap], [null, null, before.hargap], "without the market's days only its own estimators fall away");
  assert.equal(RF.sigmasAt(D, 21, RF.ewmaOf(D)), null); // needs 22 earlier sessions
  // before the open there is no gap to read
  assert.equal(must(RF.sigmasAt(D, k, RF.ewmaOf(D), har, null)).hargap, null);
});

test("steady volatility: nothing beats the average-range rule by enough, so it keeps the lines", () => {
  const stocks = Array.from({ length: 16 }, (_, j) => ({ symbol: `S${j}`, days: RF.seriesOf(LM.sessionsOf(bars5(200, 700 + j))) }));
  const rep = RF.bench(stocks);
  assert.equal(rep.available, true);
  assert.equal(rep.leader, "adr");
  assert.equal(must(rep.model).leader, "adr");
  assert.equal(rep.rows[0].verdict, "the yardstick");
  assert.match(must(rep.rows[0].lead), /nothing beats it by enough/);
  assert.ok(rep.rows.every((r) => !r.leads));
  // the lines were drawn on the earlier part and hold about as often as they say on the part never seen
  const adr = rep.rows[0];
  assert.ok(Math.abs(adr.cover.high[0] - 50) < 8 && Math.abs(adr.cover.high[1] - 68) < 8 && Math.abs(adr.cover.high[2] - 90) < 6, JSON.stringify(adr.cover));
  assert.ok(Math.abs(adr.cover.low[1] - 68) < 8 && Math.abs(adr.cover.low[2] - 90) < 6);
  assert.ok(must(rep.heldOut).sessions >= 30 && /** @type {NonNullable<typeof rep.cut>} */ (rep.cut) > /** @type {NonNullable<typeof rep.from>} */ (rep.from) && /** @type {NonNullable<typeof rep.cut>} */ (rep.cut) <= /** @type {NonNullable<typeof rep.to>} */ (rep.to));
});

test("volatility that follows yesterday's: HAR-RV beats the rule, leads, and draws the lines", () => {
  const all = Array.from({ length: 16 }, (_, j) => bars5(200, 900 + j, { volMode: "cluster" }));
  const rep = RF.bench(all.map((b, j) => ({ symbol: `S${j}`, days: RF.seriesOf(LM.sessionsOf(b)) })));
  const har = must(rep.rows.find((r) => r.key === "har"));
  assert.equal(har.verdict, RF.BEATS, har.why);
  assert.ok(har.skillPct > 5 && /** @type {NonNullable<typeof har.t>} */ (har.t) > 3 && must(har.strict).pass && har.calibrated, JSON.stringify(har));
  assert.match(must(har.strict).why, /estimators tried/);
  assert.ok(["har", "hargap"].includes(/** @type {NonNullable<typeof rep.leader>} */ (rep.leader)), rep.leader);
  assert.equal(rep.rows.filter((r) => r.lead === "leads").length, 1);
  assert.ok(must(must(rep.model).har.har).length === 4 && must(must(rep.model).har.har)[1] > 0.3); // yesterday's variance carries the weight
  assert.ok(JSON.stringify(rep.model).length < 2000); // a small model in the record

  // the lines now: a live session, from today's open
  const bars = all[0];
  const today = istDate(bars[bars.length - 1].t);
  const live = RF.forecastNow(bars.slice(0, bars.length - 40), rep.model, { today });
  assert.equal(live.available, true);
  assert.equal(live.forSession, "today");
  assert.equal(live.fromWhat, "today's open");
  assert.equal(live.methodId, rep.leader);
  assert.equal(live.proven, true);
  assert.ok(/** @type {NonNullable<typeof live.from>} */ (live.from) < must(live.high).half && must(live.high).half < must(live.high).p68 && must(live.high).p68 < must(live.high).p90);
  assert.ok(/** @type {NonNullable<typeof live.from>} */ (live.from) > must(live.low).half && must(live.low).half > must(live.low).p68 && must(live.low).p68 > must(live.low).p90);
  assert.ok(must(live.soFar).high >= must(live.soFar).low && /** @type {NonNullable<typeof live.sigmaPct>} */ (live.sigmaPct) > 0);
  // after the close: for the next session, from the last close, and never the version that needs the open's gap
  const next = RF.forecastNow(bars, rep.model, { today: "2099-01-01" });
  assert.equal(next.forSession, "the next session");
  assert.match(/** @type {NonNullable<typeof next.fromWhat>} */ (next.fromWhat), /last close/);
  assert.equal(next.methodId, "har");
  assert.equal(next.soFar, null);
  assert.equal(next.from, Math.round(bars[bars.length - 1].c * 100) / 100);
});

test("no model yet, or too little history, says so", () => {
  assert.equal(RF.forecastNow(bars5(40, 2), null).available, false);
  assert.match(must(RF.forecastNow(bars5(40, 2), null).reason), /Not measured yet/);
  assert.equal(RF.bench([{ symbol: "S", days: RF.seriesOf(LM.sessionsOf(bars5(50, 2))) }]).available, false);
  const model = { leader: "adr", lines: { adr: { up: [0.4, 0.6, 1], down: [0.4, 0.6, 1] } }, har: { har: null, hargap: null } };
  assert.equal(RF.forecastNow(bars5(10, 2), model).available, false);
  const ok = RF.forecastNow(bars5(40, 2), model, { today: "2099-01-01" });
  assert.equal(ok.methodId, "adr");
  assert.equal(ok.proven, false);
  assert.match(/** @type {NonNullable<typeof ok.note>} */ (ok.note), /average daily range/);
});

test("before the open the lines have distances of their own, measured from the last close with the gap in them (28 Dec 2026)", () => {
  // steady days, and a jump overnight as large as half a day's range
  const gap = rng(5);
  const days = (/** @type {number} */ seed) => {
    let shift = 1;
    return RF.seriesOf(LM.sessionsOf(bars5(200, seed))).map((d) => {
      shift *= Math.exp(0.006 * gauss(gap));
      return { ...d, o: d.o * shift, h: d.h * shift, l: d.l * shift, c: d.c * shift };
    });
  };
  const rep = RF.bench(Array.from({ length: 16 }, (_, j) => ({ symbol: `S${j}`, days: days(1700 + j) })));
  const L = must(rep.model).lines.adr;
  assert.equal(must(L.fromClose).length, 3);
  assert.ok(must(L.fromClose)[1] > L.up[1] * 1.05 && must(L.fromClose)[2] > L.up[2] * 1.05, JSON.stringify(L));
  assert.equal(must(rep.model).lines.hargap.fromClose, undefined, "it needs the gap: no lines the evening before");
  const bars = bars5(40, 2);
  const at = (/** @type {RF.Model | null} */ model, /** @type {string} */ today) => RF.forecastNow(bars, model, { today });
  const { fromClose, ...older } = L;
  const now = { leader: "adr", lines: { adr: L }, har: { har: null, hargap: null } };
  const then = { ...now, lines: { adr: older } };
  assert.ok(must(at(now, "2099-01-01").high).p90 > must(at(then, "2099-01-01").high).p90, "an older model still draws, with the open's distances");
  const today = istDate(bars[bars.length - 1].t);
  assert.deepEqual(at(now, today).high, at(then, today).high, "from the open nothing changes");
});
