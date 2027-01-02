"use strict";
// The forecast bench (phase 3 step 3.2, 4 Dec 2026): every engine's kept live calls scored with one set of definitions.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const FB = require("../market/forecastbench");
const B = require("../market/bench");
const { Bench } = require("../bench");
const { FileDocs } = require("../docs");
const { surely } = require("./helpers/surely");

const r1of = (/** @type {number} */ x) => Math.round(x * 1000) / 10;

/**
 * Weekday dates from a start.
 * @param {number} n
 */
function dates(n, from = "2026-08-03") {
  const out = [];
  let d = Date.parse(`${from}T00:00:00Z`);
  while (out.length < n) {
    const wd = new Date(d).getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(new Date(d).toISOString().slice(0, 10));
    d += 86400000;
  }
  return out;
}

test("one set of definitions: no lean is not judged, a flat move is not judged but counted, a hit is a move the called way", () => {
  const acc = FB.newAcc();
  const D = "2026-11-20";
  FB.addCall(acc, /** @type {any} */ ({ date: D, symbol: "A", lean: "up", pUp: 0.7, movePct: 0.2, inBand: true })); // hit
  FB.addCall(acc, /** @type {any} */ ({ date: D, symbol: "A", lean: "down", pUp: 0.3, movePct: 0.2, inBand: false })); // miss
  FB.addCall(acc, /** @type {any} */ ({ date: D, symbol: "B", lean: "up", pUp: 0.6, movePct: 0.01, inBand: true })); // flat: not judged
  FB.addCall(acc, /** @type {any} */ ({ date: D, symbol: "B", lean: null, pUp: 0.52, movePct: -0.3, inBand: true })); // no lean: not judged
  const c = FB.core(acc);
  assert.equal(c.n, 4);
  assert.equal(c.leaning, 3);
  assert.equal(c.flat, 1);
  assert.equal(c.judged, 2);
  assert.equal(c.hitPct, 50);
  assert.equal(c.bandN, 4);
  // 30 Dec 2026: every leaning call is charged a round trip, the flat one too
  const cost = require("../market/costs").roundTripPct();
  assert.ok(Math.abs(surely(c.netPct) - ((0.2 - 0.2 + 0.01) / 3 - cost)) < 0.0011, `after charges ${c.netPct}`);
  assert.equal(c.paidPct, r1of(0.2 > cost ? 1 / 3 : 0), "the share that made anything after charges");
  assert.equal(c.bandPct, 75);
  // the Brier score uses every stated chance on a move that was not flat (3 calls: 0.7→up, 0.3→up, 0.52→down)
  assert.equal(c.brierN, 3);
  const brier = ((0.7 - 1) ** 2 + (0.3 - 1) ** 2 + (0.52 - 0) ** 2) / 3;
  assert.equal(c.brier, Math.round(brier * 1000) / 1000);
  assert.ok(surely(c.brierSkill) < 0, "worse than saying the sample's own share of rises (2 in 3)");
  assert.deepEqual(c.calibration.map((b) => [b.from, b.n, b.hitPct]), [[0.7, 2, 50]], "both judged calls stated 70% for their side");
  assert.equal(FB.RULES.flatPct, 0.05);
});

/**
 * Calls over `days` sessions, `perDay` a day, right with probability `p` (deterministic).
 * @param {number} p
 */
function planted(p, days = 40, perDay = 10) {
  const acc = FB.newAcc();
  const next = B.rng(7);
  for (const d of dates(days)) {
    for (let k = 0; k < perDay; k += 1) {
      const lean = next() < 0.5 ? "up" : "down";
      const right = next() < p;
      const mv = (lean === "up") === right ? 0.3 : -0.3;
      FB.addCall(acc, /** @type {any} */ ({ date: d, symbol: `S${k}`, lean, pUp: lean === "up" ? 0.6 : 0.4, movePct: mv, inBand: next() < 0.7 }));
    }
  }
  return acc;
}

test("the verdict in words: a planted skill beats a coin, its opposite is worse than a coin, a coin is not proven, too few is too few", () => {
  const cut = (/** @type {{ days: any; stocks?: Set<any>; }} */ acc) => FB.cutOf([...acc.days.keys()]);
  const good = planted(0.62);
  const g = FB.judge(good, { cut: cut(good) });
  assert.equal(g.verdict, "beats a coin", g.why);
  assert.ok(surely(g.earlier.hitPct) > 50 && surely(g.latest.hitPct) > 50);
  assert.match(g.why, /not a promise/);
  assert.equal(g.band, "about as wide as it promises");
  const bad = planted(0.38);
  assert.equal(FB.judge(bad, { cut: cut(bad) }).verdict, "worse than a coin");
  const coin = planted(0.5);
  assert.equal(FB.judge(coin, { cut: cut(coin) }).verdict, "not proven");
  const few = planted(0.7, 5, 4);
  assert.match(FB.judge(few, { cut: cut(few) }).why, /^Too few/);
});

test("each engine's stored record is read back the same way", () => {
  // the forecaster: pUp 0.6 leans up at 55%; its actual is in %
  const hz = FB.fromHorizon({ settled: true, date: "2026-11-20", symbol: "A", price: 100, lp: 100, horizons: { 1: { pUp: 0.6 }, 3: { pUp: 0.52 } }, actual: { 1: { pct: 0.12, inBand: true }, 3: { pct: -0.2, inBand: false } } });
  assert.deepEqual(hz.map((c) => [c.engine, c.lean, Math.round(c.movePct * 1e6) / 1e6, c.inBand]), [["horizon:5", "up", 0.12, true], ["horizon:15", null, -0.2, false]]);
  assert.deepEqual(FB.fromHorizon({ settled: false, horizons: {}, actual: null }), []);
  // the evidence desk: the move in usual moves × sigma × √h; the gate's calls counted again on their own
  const ev = FB.fromEvidence({ settled: true, date: "2026-11-20", symbol: "A", price: 100, lp: 100, sigma: 0.002, c: { 1: [0.5, 0.2, 1, 0, 1], 3: [0.1, 0.3, -1, 2, 0] }, actual: { 1: 0.5, 3: -1 } });
  assert.deepEqual(ev.map((c) => c.engine), ["evidence:5", "evidence-on:5", "evidence:15"]);
  assert.ok(Math.abs(ev[0].movePct - 0.1) < 1e-9);
  assert.ok(Math.abs(surely(ev[0].pUp) - 0.5 / 0.7) < 1e-9);
  assert.equal(ev[2].lean, "down");
  // the consensus: only records with what the card showed
  const cs = FB.fromConsensus({ settled: true, date: "2026-11-20", symbol: "A", price: 100, lp: 100, sigma: 0.2, actual: { 3: 1 }, s: { 3: { pUp: 0.65, lean: "up", low: 99.8, high: 100.4 } } });
  assert.equal(cs.length, 1);
  assert.ok(Math.abs(cs[0].movePct - 0.2 * Math.sqrt(3)) < 1e-9);
  assert.equal(cs[0].inBand, true);
  assert.deepEqual(FB.fromConsensus({ settled: true, actual: { 3: 1 }, sigma: 0.2, price: 100 }), [], "older records without `s` are left out");
  // its 15-minute bar is mostly the fourth (the first one 15 minutes away or more), its late 5-minute bar the second
  const c4 = FB.fromConsensus({ settled: true, date: "2026-11-20", symbol: "A", price: 100, lp: 100, sigma: 0.2, actual: { 2: 1, 4: -1 }, s: { 2: { pUp: 0.6, lean: "up" }, 4: { pUp: 0.4, lean: "down" } } });
  assert.deepEqual(c4.map((c) => [c.engine, c.lean, Math.round(c.movePct * 1e6) / 1e6]), [["consensus:5", "up", 0.282843], ["consensus:15", "down", -0.4]]);
  // the morning call: ATR units against the reference price
  const mc = FB.fromMorning({ date: "2026-11-20", symbol: "A", stage: "o3", side: "down", p45: 0.4, L: 500, atr: 10, y45: { c45: -0.5 }, inBand45: true });
  assert.deepEqual(mc.map((c) => [c.engine, c.lean, c.movePct]), [["morning:opening", "down", -1]]);
  // Stocks of the Day: ret* is in the call's direction
  const dp = FB.fromDaypicks({ date: "2026-11-20", symbol: "A", side: -1, forecast: { h5: { lean: "down", pUp: 0.4 }, h15: { lean: "none" } }, outcome: { result: "stop", ret5: 0.3, ret15: -0.1 } });
  assert.deepEqual(dp.map((c) => [c.engine, c.lean, c.movePct]), [["daypicks:5", "down", -0.3], ["daypicks:15", null, 0.1]]);
  assert.deepEqual(FB.fromDaypicks({ side: 1, forecast: {}, outcome: { result: "unchecked" } }), []);
  // the opening forecast: a lean is 0.1% or more; indices are left out
  assert.deepEqual(FB.fromOpen({ date: "2026-11-20", symbol: "A", gapPct: -0.15, actual: { gapPct: -0.4 }, inBand: false }).map((c) => [c.lean, c.movePct, c.inBand]), [["down", -0.4, false]]);
  assert.deepEqual(FB.fromOpen({ isIndex: true, gapPct: 1, actual: { gapPct: 1 } }), []);
});

test("a lean is judged from the price at the moment of the call (31 Dec 2026), not from the close it was worked out from", () => {
  // the bar closed at 100 on a sale at the bid; the price on the screen was 100.2; it ended at 100.1: "up" was no use to anyone
  const rec = { settled: true, date: "2026-11-20", symbol: "A", price: 100, madeAt: "2026-11-20T05:00:20.000Z", horizons: { 1: { pUp: 0.6, pct: 0.2 } }, actual: { 1: { pct: 0.1, inBand: true } } };
  const [c] = FB.fromHorizon({ ...rec, lp: 100.2 });
  assert.equal(c.lean, "up");
  assert.ok(Math.abs(c.movePct - (100.1 / 100.2 - 1) * 100) < 1e-9, String(c.movePct));
  assert.ok(Math.abs(surely(c.predPct)) < 1e-9, "and its forecast of 100.2 said: no move from here");
  assert.equal(FB.core(FB.addCall(FB.newAcc(), c)).hitPct, 0);
  // no price kept: the band is judged, the side is not
  const [o] = FB.fromHorizon(rec);
  assert.deepEqual([o.lean, o.pUp, o.inBand], [null, null, true]);
  // another record's price of the same stock within 20 seconds stands in for it, a later one does not
  const near = (/** @type {number} */ sec) => FB.pricesKept((name) => (name === "evidence_calls" ? [{ symbol: "A", madeAt: new Date(Date.parse(rec.madeAt) + sec * 1000).toISOString(), lp: 100.2 }] : []));
  assert.equal(FB.fromHorizon(rec, near(15))[0].lean, "up");
  assert.equal(FB.fromHorizon(rec, near(-19))[0].lean, "up");
  assert.equal(FB.fromHorizon(rec, near(25))[0].lean, null);
  // the evidence desk without a price then is not judged for its side either
  const ev = FB.fromEvidence({ settled: true, date: "2026-11-20", symbol: "A", price: 100, lp: null, sigma: 0.002, c: { 1: [0.5, 0.2, 1, 0, 1] }, actual: { 1: 0.5 } });
  assert.deepEqual(ev.map((x) => x.lean), [null, null]);
  // the Desk's own forecast stands on the bench too, from the price on the screen, as it was stated
  const [b] = FB.fromBestcast({ settled: true, key: 5, date: "2026-11-20", symbol: "A", nowPrice: 200, actual: 201, shown: { price: 200.4, low: 199, high: 200.9, lean: "up", pUp: 0.58 } });
  assert.deepEqual([b.engine, b.lean, Math.round(b.movePct * 1e6) / 1e6, Math.round(surely(b.predPct) * 1e6) / 1e6, b.inBand], ["best:5", "up", 0.5, 0.2, false]);
  assert.deepEqual(FB.fromBestcast({ settled: true, key: 5, nowPrice: 200, actual: null, shown: {} }), []);
});

test("the runner scores the kept forecasts every night, and with no bar history it still runs the forecast bench", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-fb-"));
  const docs = new FileDocs(dir);
  const recs = [];
  for (const [k, d] of dates(25).entries()) {
    for (let j = 0; j < 12; j += 1) recs.push({ id: `${d}|S${j}|1`, settled: true, date: d, symbol: `S${j}`, price: 100, lp: 100, horizons: { 1: { pUp: 0.6 }, 3: { pUp: 0.4 } }, actual: { 1: { pct: (k + j) % 3 ? 0.1 : -0.1, inBand: true }, 3: { pct: -0.2, inBand: j % 2 === 0 } } });
  }
  docs.putItems("horizon_forecasts", recs);
  const bench = new Bench(/** @type {any} */ ({ docs, history: () => /** @type {any} */ (null), universe: () => [], now: () => Date.parse("2026-12-04T12:00:00Z"), log: { log() {}, error() {} } }));
  assert.equal(bench.hasForecasts(), true);
  assert.equal(bench.behind("2026-12-04"), true, "forecasts to score, though no bars are stored");
  const rec = await bench.run({ trigger: "test" });
  assert.deepEqual(rec.rows, [], "no trading engine without bars");
  const h15 = rec.forecasts.rows.find((/** @type {{ id: string; }} */ r) => r.id === "horizon:15");
  assert.equal(h15.judged, 300);
  assert.equal(h15.hitPct, 100, "every 15-minute call leaned down and the price fell");
  assert.equal(h15.verdict, "beats a coin", h15.why);
  assert.equal(h15.bandPct, 50);
  assert.equal(h15.band, "too narrow: fewer outcomes inside than the 70% it promises");
  assert.equal(bench.behind("2026-12-04"), false, "measured today");
  assert.equal(bench.view().forecasts.rules.flatPct, 0.05);
});

test("the size of the miss (4 Dec 2026): MAE and RMSE of the predicted move, against a random walk that predicts no move", () => {
  const acc = FB.newAcc();
  FB.addCall(acc, /** @type {any} */ ({ date: "2026-11-20", symbol: "A", lean: "up", pUp: 0.6, movePct: 0.4, predPct: 0.3 }));
  FB.addCall(acc, /** @type {any} */ ({ date: "2026-11-20", symbol: "B", lean: "down", pUp: 0.4, movePct: -0.2, predPct: 0 }));
  FB.addCall(acc, /** @type {any} */ ({ date: "2026-11-20", symbol: "C", lean: null, movePct: 0.1 })); // no predicted move: not in the error
  const c = FB.core(acc);
  assert.equal(c.errN, 2);
  assert.equal(c.maePct, 0.15); // (0.1 + 0.2) / 2
  assert.equal(c.rmsePct, Math.round(Math.sqrt((0.01 + 0.04) / 2) * 1000) / 1000);
  assert.equal(c.rwMaePct, 0.3); // (0.4 + 0.2) / 2
  assert.ok(surely(c.rmseSkill) > 0, "closer than saying no move");
  assert.equal(FB.fromOpen({ date: "2026-11-20", symbol: "A", gapPct: 0.2, actual: { gapPct: 0.5 } })[0].predPct, 0.2);
});

test("1 Jan 2027: the band's share inside is counted by kind of stock; a group is judged in words only on 200 checked bands", () => {
  const { groupsOf } = require("../bench");
  const acc = FB.newAcc();
  // AAA: 300 bands, 210 inside (70%); BBB: 250 bands, 125 inside (50%); CCC: 60, 57 inside; DDD: 20 (too few to list by itself)
  const fill = (/** @type {string} */ symbol, /** @type {number} */ n, /** @type {number} */ inside) => {
    for (let i = 0; i < n; i += 1) FB.addCall(acc, { engine: "x", date: `2026-12-${String(1 + (i % 20)).padStart(2, "0")}`, symbol, lean: null, pUp: null, movePct: 0.2, inBand: i < inside });
  };
  fill("AAA", 300, 210);
  fill("BBB", 250, 125);
  fill("CCC", 60, 57);
  fill("DDD", 20, 20);
  const kind = (/** @type {string} */ s) => [{ kind: "liquidity", id: s === "BBB" ? "Least traded third" : "Most traded third" }];
  assert.deepEqual(FB.bandBy(acc, kind), [
    { kind: "liquidity", id: "Least traded third", stocks: 1, n: 250, pct: 50, word: "too narrow" },
    { kind: "liquidity", id: "Most traded third", stocks: 3, n: 380, pct: 75.5, word: "as promised" },
  ]);
  const one = FB.bandBy(acc, (s) => [{ kind: "sector", id: s }]);
  assert.deepEqual(one.map((r) => [r.id, r.word]), [["BBB", "too narrow"], ["AAA", "as promised"], ["CCC", "too few to say"]], "DDD's 20 are not listed");
  // the report carries it only when groups are given, and the whole band's verdict is untouched
  const plain = FB.report({ "horizon:15": acc });
  const cut = FB.report({ "horizon:15": acc }, { groups: kind });
  assert.equal("bandBy" in plain.rows[0], false);
  assert.equal(/** @type {any} */ (cut.rows[0]).bandBy.length, 2);
  assert.equal(cut.rows[0].band, plain.rows[0].band);
  // the bench's groups: the sector always, the third by what the stock trades once nine stocks are known
  const few = groupsOf(new Map([["TCS", 5e9]]));
  assert.deepEqual(few("TCS").map((g) => g.kind), ["sector"]);
  const many = groupsOf(new Map(Array.from({ length: 9 }, (_, i) => [`S${i}`, (i + 1) * 1e8])));
  assert.deepEqual([many("S0")[1].id, many("S4")[1].id, many("S8")[1].id], ["Least traded third", "Middle third", "Most traded third"]);
  assert.deepEqual(many("UNKNOWN").map((g) => g.kind), ["sector"]);
});

test("a day's sums outlive its calls, so that a forecast kept for ten days can still be judged on twenty sessions", () => {
  const D = dates(45);
  const call = (/** @type {string} */ date, /** @type {number} */ i) => /** @type {any} */ ({ date, symbol: `S${i}`, lean: "up", pUp: 0.57, movePct: i < 12 + (D.indexOf(date) % 5) ? 0.31 : -0.27, predPct: 0.1, inBand: i % 4 > 0 });
  const of = (/** @type {string[]} */ days) => {
    const acc = FB.newAcc();
    for (const d of days) for (let i = 0; i < 20; i += 1) FB.addCall(acc, call(d, i));
    return { "best:15": acc };
  };
  let kept = null;
  let last;
  for (let i = 6; i < D.length; i += 5) kept = JSON.parse(JSON.stringify(FB.keepDays(kept, (last = of(D.slice(Math.max(0, i - 6), i + 1)))))); // seven sessions of calls each evening
  const all = of(D.slice(0, 42));
  const short = of(D.slice(35, 42));
  assert.equal(FB.judge(short["best:15"]).verdict, "not proven", "seven sessions can never say anything");
  const joined = { "best:15": of(D.slice(35, 42))["best:15"] };
  FB.keepDays(kept, joined);
  const { stocks: _a, ...x } = FB.judge(joined["best:15"], { cut: D[29] });
  const { stocks: _b, ...y } = FB.judge(all["best:15"], { cut: D[29] });
  assert.deepEqual(x, y, "the same judgement as from every call");
  assert.equal(x.verdict, "beats a coin");
  // a day whose calls are still there is counted from them; one with fewer of them left is not
  const part = of(D.slice(0, 2));
  part["best:15"].days.get(D[0]).n = 25;
  part["best:15"].days.get(D[1]).n = 3;
  const next = FB.keepDays(kept, part).engines["best:15"];
  assert.deepEqual([next[D[0]][0], next[D[1]][0]], [25, 20]);
  // other definitions, a broken row: left out, nothing thrown
  assert.deepEqual(Object.keys(FB.keepDays(/** @type {any} */ ({ version: 1, engines: { old: { [D[0]]: [1] } } }), {}).engines), []);
  assert.deepEqual(FB.keepDays({ version: FB.RULES.version, engines: { old: { [D[0]]: [1, 2] } } }, {}).engines.old, {});
});
