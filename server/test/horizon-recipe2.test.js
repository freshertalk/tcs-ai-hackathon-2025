"use strict";
// The forecaster's honest recipe and its reliability (8 Dec 2026): point-in-time scales, a split by session, per-horizon
// bands and calibrated chances, the nightly tree guard, the live safety checks, and the live-price update on the Desk.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const H = require("../market/horizon");
const B = require("../market/boost");
const N = require("../market/nowcast");
const { Horizon, MODEL } = require("../horizon");
const { FileDocs } = require("../docs");
const { surely } = require("./helpers/surely");

const IST = 5.5 * 3600 * 1000;
const quiet = { log() {}, error() {} };
const mkdocs = () => new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-horizon2-")));

/**
 * @param {number} seed
 */
function rng(seed) {
  let s = seed >>> 0;
  const u = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  return { u, n: () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u()) };
}
const weekdays = (/** @type {string} */ from, /** @type {number} */ n) => {
  const out = [];
  let t = Date.parse(`${from}T00:00:00Z`);
  while (out.length < n) {
    const d = new Date(t).getUTCDay();
    if (d !== 0 && d !== 6) out.push(new Date(t).toISOString().slice(0, 10));
    t += 86400000;
  }
  return out;
};
const openMs = (/** @type {string} */ date) => Date.parse(`${date}T09:15:00Z`) - IST;

/**
 * Sessions with planted momentum and a market factor; `volOf(dayIndex)` scales the noise (a volatility regime).
 * @param {any[]} dates
 * @param {number} nStocks
 */
function world(dates, nStocks, { phi = 0.35, seed = 7, volOf = (/** @type {unknown[]} */ ..._args) => 1 } = {}) {
  const R = rng(seed);
  const mkt = new Map();
  dates.forEach((/** @type {any} */ d, /** @type {any} */ di) => mkt.set(d, Array.from({ length: 75 }, () => 0.0006 * volOf(di) * R.n())));
  const stocks = [];
  for (let s = 0; s < nStocks; s += 1) {
    const beta = 0.6 + 0.8 * R.u();
    let close = 100 + s * 37;
    /**
     * @type {any[][]}
     */
    const days = /** @type {any} */ ([]);
    dates.forEach((/** @type {any} */ d, /** @type {any} */ di) => {
      let price = close * (1 + 0.003 * R.n());
      let prev = 0;
      const bars = [];
      for (let i = 0; i < 75; i += 1) {
        const r = phi * prev + beta * mkt.get(d)[i] + 0.0011 * volOf(di) * R.n();
        prev = r;
        const o = price;
        price *= 1 + r;
        bars.push({ t: openMs(d) + i * 300000, o, h: Math.max(o, price) * (1 + Math.abs(0.0004 * R.n())), l: Math.min(o, price) * (1 - Math.abs(0.0004 * R.n())), c: price, v: Math.round(100000 * Math.exp(0.4 * R.n())) });
      }
      days.push([d, bars]);
      close = price;
    });
    stocks.push({ symbol: `T${String(s).padStart(2, "0")}`, days });
  }
  return { stocks, mkt };
}
/**
 * @param {any[]} stocks
 */
function fakeHistory(stocks, { status = null } = {}) {
  const by = new Map(stocks.map((/** @type {{ symbol: any; days: [any, any][]; }} */ s) => [s.symbol, s.days.flatMap(([, bars]) => bars)]));
  return /** @type {any} */ ({
    record: (/** @type {any} */ s) => (by.has(s) ? { id: s } : null),
    bars: (/** @type {any} */ s) => by.get(s) || [],
    status: () => status || { stocks: by.size, expected: by.size, sessions: Math.max(...stocks.map((/** @type {{ days: string | any[]; }} */ s) => s.days.length)), to: stocks[0].days[stocks[0].days.length - 1][0] },
    needs: () => [],
    sync: async () => ({}),
  });
}

test("a point-in-time profile reads only the sessions before the day it scales, rebuilt every five sessions", () => {
  const dates = weekdays("2026-01-05", 30);
  const w = world(dates, 1);
  const days = w.stocks[0].days;
  assert.equal(H.profileAt(/** @type {any} */ (days), 3), null, "too little history before session 3");
  const cache = new Map();
  const p12 = H.profileAt(/** @type {any} */ (days), 12, null, cache);
  assert.ok(p12 && p12.lastDate === days[9][0], `built from the sessions before the 10th (${p12 && p12.lastDate})`);
  assert.equal(H.profileAt(/** @type {any} */ (days), 14, null, cache), p12, "the same profile until the next rebuild");
  assert.notEqual(H.profileAt(/** @type {any} */ (days), 15, null, cache), p12);
  // wreck every session from the 10th on: the profile used for sessions 10–14 does not move
  const wrecked = days.map(([d, bars], i) => [d, i >= 10 ? bars.map((/** @type {{ c: number; t: number; h: number; l: number; }} */ b) => ({ ...b, c: b.c * (1 + 0.05 * Math.sin(b.t)), h: b.h * 1.06, l: b.l * 0.94 })) : bars]);
  assert.deepEqual(H.profileAt(/** @type {any} */ (wrecked), 12), H.profileAt(/** @type {any} */ (days), 12), "nothing of the day itself, or of later days, reaches its own scale");
});

test("per-horizon band and calibrated chance: forecastFrom uses each horizon's own width and temperature; scoreRows can state chances exactly as the screen does", () => {
  const dates = weekdays("2026-01-05", 6);
  const w = world(dates, 1, { seed: 3 });
  const days = w.stocks[0].days;
  const prof = H.buildProfile(/** @type {any} */ (days.slice(0, 5)));
  const ctx = { sigma: surely(prof).sigma, day: surely(prof).day, beta: 1, vol: surely(prof).vol, prevClose: surely(H.cleanBars(days[4][1]).pop()).c, prevDayRet: 0, trend: 0, mkt: null };
  const W = H.TARGETS.map(() => {
    const row = new Array(H.D).fill(0);
    row[0] = 0.3; // a steady lean up
    return row;
  });
  const base = { W, resSd: H.TARGETS.map(() => [1, 1, 1]), z70: H.TARGETS.map(() => 1.04), slope: null, bandScale: 1 };
  const bars = days[5][1].slice(0, 30);
  const a = H.forecastFrom(bars, ctx, base);
  const b = H.forecastFrom(bars, ctx, { ...base, bandK: [2, 1, 1, 1, 1], temp: [1, 1, 0.5, 1, 1] });
  assert.equal(surely(a).horizons[1].z, 1.04, "the band multiplier travels with each horizon");
  assert.ok(Math.abs(surely(surely(b).horizons[1].sd) - 2 * surely(surely(a).horizons[1].sd)) < 1e-3, "the 5-minute band has its own width");
  assert.equal(surely(b).horizons[2].sd, surely(a).horizons[2].sd, "…the 10-minute one is untouched");
  assert.ok(surely(b).horizons[3].pUp < surely(a).horizons[3].pUp && surely(b).horizons[3].pUp > 0.5, "a temperature below 1 makes the 15-minute chance humbler");
  assert.equal(surely(b).horizons[3].price, surely(a).horizons[3].price, "…without moving the forecast itself");
  // scoreRows with liveP: the same arithmetic, so the table of stated chances is the screen's own
  const rows = H.dayRows(days[5][1], ctx, { stride: 3 });
  const plain = H.scoreRows(H.emptyEval(), W, rows, { resSd: base.resSd, z70: base.z70 });
  const live = H.scoreRows(H.emptyEval(), W, rows, { resSd: base.resSd, z70: base.z70, bandK: [3, 3, 3, 3, 3], temp: [1, 1, 1, 1, 1], liveP: true });
  assert.ok(live.cover[0] >= plain.cover[0], "a wider band holds more");
  const strong = (/** @type {{ n?: Float64Array<ArrayBuffer>; hit?: Float64Array<ArrayBuffer>; moved?: Float64Array<ArrayBuffer>; se?: Float64Array<ArrayBuffer>; se0?: Float64Array<ArrayBuffer>; ae?: Float64Array<ArrayBuffer>; ae0?: Float64Array<ArrayBuffer>; cover?: Float64Array<ArrayBuffer>; bin: any; res?: number[][][]; zs?: number[][]; zp?: number[][][]; held?: number[][][]; pp?: Float64Array<ArrayBuffer>; pa?: Float64Array<ArrayBuffer>; touch?: number[][][][]; }} */ ev) => ev.bin[0].slice(2).reduce((/** @type {any} */ x, /** @type {number[]} */ [n]) => x + n, 0);
  assert.ok(strong(live) <= strong(plain), "and a wider spread states fewer strong chances");
});

test("the temperature is chosen on the evidence: over-confident chances earn one below 1, honest ones keep 1", () => {
  // enough rows that the fitted model is not itself over-confident (on a few thousand rows a humbler temperature is right)
  const dates = weekdays("2026-01-05", 60);
  const w = world(dates, 12, { seed: 5 });
  const mk = H.marketFromStocks(/** @type {any} */ (w.stocks.map((s) => s.days)));
  const st = new H.Stats();
  const rows = [];
  for (const s of w.stocks) {
    for (let d = 5; d < s.days.length; d += 1) {
      const prof = H.profileAt(/** @type {any} */ (s.days), d, mk);
      if (!prof) continue;
      const ctx = /** @type {any} */ ({ sigma: prof.sigma, day: prof.day, beta: prof.beta, vol: prof.vol, prevClose: surely(H.cleanBars(s.days[d - 1][1]).pop()).c, prevDayRet: 0, trend: 0, mkt: mk.get(s.days[d][0]) });
      for (const row of H.dayRows(s.days[d][1], ctx, { stride: 2 })) (d < 36 ? st.add(row.x, surely(row.y), 1) : rows.push(row));
    }
  }
  const W = H.fit(st, H.LAMBDA, 1000);
  const resSd = H.resSdOf(H.scoreRows(H.emptyEval(), surely(W), rows, { keepZ: false }));
  assert.deepEqual(H.chooseTemp(H.tempEvidence(null, surely(W), rows, { resSd })), H.HORIZONS.map(() => 1), "honest spreads keep temperature 1");
  const tooNarrow = resSd.map((r) => r.map((v) => v / 2.5));
  const t = H.chooseTemp(H.tempEvidence(null, surely(W), rows, { resSd: tooNarrow }));
  assert.ok(t.every((x) => x < 1), `over-confident spreads are tempered (${t})`);
});

test("training with the honest recipe: split by session, a fair sample, per-horizon band and chance — the old recipe is still there to compare", async () => {
  const dates = weekdays("2026-01-05", 90);
  const w = world(dates, 16, { seed: 17 });
  const mkSvc = () => new Horizon(/** @type {any} */ ({ market: { mode: () => "off" }, docs: mkdocs(), history: () => fakeHistory(w.stocks), universe: () => w.stocks.map((s) => s.symbol), now: () => Date.parse("2026-06-01T12:00:00Z"), log: quiet }));
  const svc2 = mkSvc();
  const out2 = await svc2.train({ trigger: "test" });
  const m2 = svc2.model();
  assert.equal(m2.recipe, H.RECIPE);
  assert.equal(/** @type {import("./helpers/surely").Having<typeof out2, "validation">} */ (out2).validation.split, "by session, the earlier half chooses");
  assert.equal(/** @type {import("./helpers/surely").Having<typeof out2, "validation">} */ (out2).validation.scales, "point in time");
  assert.ok(surely(/** @type {import("./helpers/surely").Having<typeof out2, "validation">} */ (out2).validation.chooseSessions) > 0 && surely(/** @type {import("./helpers/surely").Having<typeof out2, "validation">} */ (out2).validation.measureSessions) > 0);
  assert.ok(Math.abs(surely(/** @type {import("./helpers/surely").Having<typeof out2, "validation">} */ (out2).validation.chooseSessions) - surely(/** @type {import("./helpers/surely").Having<typeof out2, "validation">} */ (out2).validation.measureSessions)) <= 1, "half of the unseen sessions choose, the later half measures");
  assert.ok(surely(/** @type {import("./helpers/surely").Having<typeof out2, "validation">} */ (out2).validation.choose) > 1000 && surely(/** @type {import("./helpers/surely").Having<typeof out2, "validation">} */ (out2).validation.measure) > 1000);
  assert.deepEqual(m2.bandK, [1, 1, 1, 1, 1]);
  assert.ok(m2.bandT.length === 5 && m2.bandT.every((/** @type {any[]} */ r) => r.length === H.PARTS.length && r.every((/** @type {number} */ v) => v >= 0.6 && v <= 2.2)), "a width for each part of the day");
  assert.ok(Array.isArray(m2.temp) && m2.temp.length === 5 && m2.temp.every((/** @type {number} */ x) => H.TEMPS.includes(x)));
  const h3 = /** @type {import("./helpers/surely").Having<typeof out2, "validation">} */ (out2).validation.horizons.find((/** @type {{ h: number; }} */ x) => x.h === 3);
  assert.ok(surely(surely(h3).dirAcc) > 0.55, `direction on sessions that chose nothing ${surely(h3).dirAcc}`);
  assert.ok(surely(surely(h3).coverage) > 0.6 && surely(surely(h3).coverage) < 0.8, `the 70% band, measured on sessions that chose nothing, held ${surely(h3).coverage}`);
  // the old recipe, kept to compare against
  const svc1 = mkSvc();
  const out1 = await svc1.train({ trigger: "test", recipe: 1 });
  assert.equal(svc1.model().recipe, 1);
  assert.equal(svc1.model().bandK, undefined);
  assert.equal(/** @type {import("./helpers/surely").Having<typeof out1, "validation">} */ (out1).validation.split, undefined);
});

test("a model of the old recipe keeps serving and retrains itself once; the honest recipe does not retrain again", async () => {
  const dates = weekdays("2026-01-05", 3);
  const w = world(dates, 2);
  const docs = mkdocs();
  const W = H.TARGETS.map(() => new Array(H.D).fill(0));
  docs.write(MODEL, { version: H.MODEL_VERSION, W, resSd: H.TARGETS.map(() => [1, 1, 1]), z70: H.TARGETS.map(() => 1.04), boost: null, trainedAt: "2026-12-07T10:00:00.000Z", lastDate: "2026-12-04", profiles: {} });
  const svc = new Horizon(/** @type {any} */ ({ market: { mode: () => "off" }, docs, history: () => fakeHistory(w.stocks, /** @type {any} */ ({ status: { stocks: 100, sessions: 250, to: "2026-12-04", running: false } })), universe: () => [], now: () => Date.parse("2026-12-08T12:00:00Z"), log: quiet }));
  assert.ok(svc._usable(), "the old model is still usable: forecasts go on while the new one trains");
  let asked = 0;
  svc.train = /** @type {any} */ (() => {
    asked += 1;
    return Promise.resolve({});
  });
  await svc.tickOnce();
  assert.equal(asked, 1, "recipe 1 → trained again, by itself");
  docs.write(MODEL, { ...docs.read(MODEL), recipe: H.RECIPE });
  svc._model = null;
  svc._tryAt = 0;
  await svc.tickOnce();
  assert.equal(asked, 1, "the honest recipe is not retrained again");
});

test("the nightly tree guard: trees that start adding to the miss are switched off, and come back only when they help again", () => {
  const constTree = (/** @type {number} */ c) => ({ f: new Array(B.NODES).fill(-1), t: new Array(B.NODES).fill(0), v: new Array(B.NODES).fill(c) });
  const boost = /** @type {any} */ ({ on: [true, false], trees: [[constTree(0.5)], []], features: undefined, record: [{ on: true, trees: 1, gainJudge: 0.02 }, { on: false, trees: 0, gainJudge: 0 }] });
  const row = (/** @type {number} */ y0) => ({ x: new Float64Array(H.D).fill(0), s: 10, bucket: 1, y: [y0, 0] });
  const predict = () => [0, 0];
  // the miss is −0.5: the +0.5 trees double it
  let acc = null;
  for (let i = 0; i < 25000; i += 1) acc = B.guardAdd(acc, boost, [row(-0.5 + 0.1 * Math.sin(i))], /** @type {any} */ (predict));
  assert.deepEqual(B.guardDecide(boost, surely(acc)), [false, false], "harmful trees go off");
  assert.deepEqual(B.guardDecide(boost, /** @type {any} */ ({ ...acc, n: 100 })), [true, false], "but not on a thin record");
  // later the miss is +0.5 again: the switched-off trees cut it, and come back
  const off = /** @type {any} */ ({ ...boost, on: [false, false] });
  let acc2 = null;
  for (let i = 0; i < 25000; i += 1) acc2 = B.guardAdd(acc2, off, [row(0.5 + 0.1 * Math.sin(i))], /** @type {any} */ (predict));
  assert.deepEqual(B.guardDecide(off, surely(acc2)), [true, false], "helpful again → back on; trees never kept stay off");
  const faded = B.guardFade(acc2);
  assert.ok(surely(faded).n < surely(acc2).n && surely(faded).se0[0] < surely(acc2).se0[0]);
  const sum = B.summaryOf({ ...boost, on: [false, false], guard: surely(acc) }, ["r1", "r2"]);
  assert.equal(surely(sum).targets[0].offByGuard, true);
  assert.ok(surely(surely(sum).targets[0].sinceCutPct) < 0);
});

test("evening learning with the honest recipe: each horizon's band moves with its own coverage; chances and trees are re-checked", async () => {
  const dates = weekdays("2026-01-05", 96);
  const w = world(dates, 16, { seed: 23 });
  let upTo = 90;
  const view = (/** @type {{ symbol: string; days: any[]; } | undefined} */ s) => ({ ...s, days: surely(s).days.slice(0, upTo) });
  const history = /** @type {any} */ ({
    record: (/** @type {string} */ s) => (w.stocks.some((x) => x.symbol === s) ? { id: s } : null),
    bars: (/** @type {string} */ s) => view(w.stocks.find((x) => x.symbol === s)).days.flatMap(([, b]) => b),
    status: () => ({ stocks: 16, expected: 16, sessions: upTo, to: dates[upTo - 1] }),
    needs: () => [],
    sync: async () => ({}),
  });
  const svc = new Horizon(/** @type {any} */ ({ market: { mode: () => "off" }, docs: mkdocs(), history: () => history, universe: () => w.stocks.map((s) => s.symbol), now: () => Date.parse("2026-06-01T12:00:00Z"), log: quiet }));
  await svc.train({ trigger: "test" });
  const m = svc.model();
  // make the 5-minute band far too narrow: the evening must widen it, and leave the others near where they were
  m.bandK = [0.4, 1, 1, 1, 1];
  svc._saveModel(m);
  const bandScaleBefore = m.bandScale;
  const tempN = m.tempEv.n;
  upTo = 96;
  const out = await svc.learnDays({ trigger: "test" });
  assert.equal(/** @type {import("./helpers/surely").Having<typeof out, "days">} */ (out).days, 6);
  const after = svc.model();
  assert.ok(after.bandK[0] > 0.6, `the 5-minute band widened (${after.bandK[0]})`);
  assert.ok(after.bandK.slice(1).every((/** @type {number} */ x) => x > 0.75 && x < 1.35), `the others stayed near 1 (${after.bandK})`);
  assert.ok(Number.isFinite(after.bandScale) && after.bandScale !== undefined && bandScaleBefore !== undefined, "the old single band scale is still kept");
  assert.ok(after.tempEv && after.tempEv.n > tempN * 0.97, "the chance's calibration learned the new sessions");
  assert.ok(after.temp.length === 5);
  if (after.boost && after.boost.trees.some((/** @type {string | any[]} */ t) => t.length)) assert.ok(after.boost.guard && after.boost.guard.n > 0, "the trees were scored on the new sessions");
  const day = svc.docs.items("horizon_days").find((d) => d.date === dates[95]);
  assert.ok(day && Array.isArray(day.bandK) && day.asShown.length === 5, "each day's record keeps the per-horizon bands and the chances as shown");
});

/* --------------------------------------------------------------------------- live: the safety checks and the update */

async function liveRig(/** @type {{ quote?: ((nowMs: number, bars: any[]) => unknown) | null, lagMin?: number, frozen?: boolean, noIndex?: boolean, nowcast?: object | null }} */ { quote = null, lagMin = 0, frozen = false, noIndex = false, nowcast = null } = {}) {
  const dates = weekdays("2026-01-05", 84);
  const w = world(dates, 12, { seed: 31 });
  const history = fakeHistory(w.stocks.map((s) => ({ ...s, days: s.days.slice(0, 82) })));
  const todayIdx = 82;
  const today = dates[todayIdx];
  let nowMs = openMs(today) + (11 * 60 + 3 - (9 * 60 + 15)) * 60000 + 10000; // 11:03:10
  const stock = w.stocks[0];
  const market = {
    mode: () => "kite",
    watchlist: () => [],
    daily: async () => ({ candles: stock.days.slice(0, todayIdx).map(([d, bars]) => ({ t: d, o: bars[0].o, h: Math.max(...bars.map((/** @type {{ h: any; }} */ b) => b.h)), l: Math.min(...bars.map((/** @type {{ l: any; }} */ b) => b.l)), c: bars[bars.length - 1].c })) }),
    _recentBars: async (/** @type {string} */ s) => {
      if (s === "NIFTY 50") {
        if (noIndex) return { today: [], prior: [] };
        const bars = w.stocks[1].days[todayIdx][1];
        return { today: bars.filter((/** @type {{ t: number; }} */ b) => b.t + 300000 <= nowMs), prior: [] };
      }
      let bars = stock.days[todayIdx][1].filter((/** @type {{ t: number; }} */ b) => b.t + 300000 <= nowMs - lagMin * 60000);
      if (frozen) bars = bars.map((/** @type {any} */ b, /** @type {number} */ i) => (i >= bars.length - 3 ? { ...b, o: bars[bars.length - 4].c, h: bars[bars.length - 4].c, l: bars[bars.length - 4].c, c: bars[bars.length - 4].c, v: 0 } : b));
      return { today: bars, prior: stock.days[todayIdx - 1][1] };
    },
    quotes: async () => (quote ? { quotes: { [stock.symbol]: quote(nowMs, stock.days[todayIdx][1]) }, live: true } : { quotes: {}, live: true }),
  };
  const svc = new Horizon(/** @type {any} */ ({ market, docs: mkdocs(), history: () => history, universe: () => w.stocks.map((s) => s.symbol), now: () => nowMs, log: quiet }));
  await svc.train({ trigger: "test" });
  if (nowcast) /** @type {import("./helpers/surely").With<typeof svc, "nowcast">} */ (svc).nowcast = /** @type {any} */ (nowcast);
  return { svc, symbol: stock.symbol, setNow: (/** @type {number} */ ms) => (nowMs = ms), now: () => nowMs, bars: stock.days[todayIdx][1] };
}

const istTime = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(0, 19).replace("T", " ");

test("live safety checks: late bars, no trades and a missing index are said plainly; a forecast is never made from bars that stopped coming", async () => {
  const late = await liveRig({ lagMin: 12 });
  const v1 = await late.svc.view(late.symbol);
  assert.equal(v1.available, false);
  assert.match(v1.reason, /bars for this stock are late: the newest finished one ended at \d\d:\d\d/);
  const oneLate = await liveRig({ lagMin: 4 });
  const v2 = await oneLate.svc.view(oneLate.symbol);
  assert.equal(v2.available, true, v2.reason);
  assert.ok(surely(v2.notes).some((n) => /newest 5-minute bar has not arrived/.test(n)), JSON.stringify(v2.notes));
  const frozen = await liveRig({ frozen: true });
  const v3 = await frozen.svc.view(frozen.symbol);
  assert.equal(v3.available, false);
  assert.match(v3.reason, /No trades in this stock for the last 15 minutes/);
  const noIx = await liveRig({ noIndex: true });
  const v4 = await noIx.svc.view(noIx.symbol);
  assert.equal(v4.available, true);
  assert.ok(surely(v4.notes).some((n) => /NIFTY 50's 5-minute bars were not available/.test(n)));
});

test("the live-price update on the Desk: shown beside the bar's forecast until proven; once proven it leads, and the bar's forecast stays beside it", async () => {
  // the price now: 3 minutes after the 11:00 close, half a percent above it
  const quote = (/** @type {number} */ nowMs, /** @type {any[]} */ bars) => {
    const done = bars.filter((/** @type {{ t: number; }} */ b) => b.t + 300000 <= nowMs);
    return { last: Math.round(done[done.length - 1].c * 1.005 * 20) / 20, time: istTime(nowMs - 4000), upperCircuit: 99999, lowerCircuit: 1 };
  };
  let leads = false;
  const svcStub = { model: () => ({ ...N.emptyModel(), leads }) };
  const rig = await liveRig(/** @type {any} */ ({ quote, nowcast: svcStub }));
  const v = await rig.svc.view(rig.symbol);
  assert.equal(v.available, true, v.reason);
  assert.equal(surely(v.nowcast).available, true, surely(v.nowcast).reason);
  assert.equal(surely(v.nowcast).leads, false);
  assert.equal(/** @type {import("./helpers/surely").With<NonNullable<typeof v.headline>, "basis">} */ (surely(v.headline)).basis, undefined, "until proven the bar's forecast leads");
  assert.ok(surely(v.nowcast).record && surely(v.nowcast).record.need.rows === N.MIN_EVIDENCE);
  assert.ok(/** @type {import("./helpers/surely").With<typeof v, "livePrice">} */ (v).livePrice && surely(v.livePrice).price > v.anchor.price);
  assert.ok(v.live && typeof v.live.n === "number", "the live record keeps its own name");
  // proven: the update leads the headline; the bar's forecasts stay beside it
  leads = true;
  rig.setNow(rig.now() + 16000); // past the view's 15-second cache: the update is worked out on every read anyway
  const u = await rig.svc.view(rig.symbol);
  assert.equal(surely(u.nowcast).leads, true);
  assert.equal(/** @type {import("./helpers/surely").With<NonNullable<typeof u.headline>, "basis">} */ (surely(u.headline)).basis, "live");
  assert.equal(/** @type {import("./helpers/surely").With<NonNullable<typeof u.headline5>, "basis">} */ (surely(u.headline5)).basis, "live");
  assert.equal(surely(surely(u.headline).from).price, surely(u.livePrice).price);
  assert.ok(u.barHeadline && u.barHeadline.basis === undefined && u.barHeadline5);
  assert.ok(surely(u.headline).minutesAhead >= 15 && surely(u.headline5).minutesAhead >= 2 && surely(u.headline5).minutesAhead <= 8);
  assert.ok(surely(u.headline).low <= surely(u.headline).price && surely(u.headline).price <= surely(u.headline).high);
  assert.ok(Math.abs(surely(u.headline5).price - surely(u.livePrice).price) < Math.abs(u.barHeadline5.price - surely(u.livePrice).price) + 1e-9, "the updated 5-minute forecast starts from where the price is");
  assert.ok(surely(u.headline).grade && /Updated with the live price/.test(surely(u.headline).grade.text));
  assert.deepEqual(u.horizons, v.horizons, "the bar's path is unchanged (the consensus blend reads it)");
  // a price with no trade for minutes is not used
  const stale = await liveRig(/** @type {any} */ ({ quote: (/** @type {number} */ nowMs, /** @type {any} */ bars) => ({ ...quote(nowMs, bars), time: istTime(nowMs - 5 * 60000) }), nowcast: svcStub }));
  const s = await stale.svc.view(stale.symbol);
  assert.equal(surely(s.nowcast).available, false);
  assert.match(surely(s.nowcast).reason, /No trade for 5 minutes/);
  assert.equal(/** @type {import("./helpers/surely").With<NonNullable<typeof s.headline>, "basis">} */ (surely(s.headline)).basis, undefined);
  // at the upper price band: said, and nothing forecast above it
  const band = await liveRig(/** @type {any} */ ({ quote: (/** @type {any} */ nowMs, /** @type {any} */ bars) => {
    const q = quote(nowMs, bars);
    return { ...q, upperCircuit: q.last };
  }, nowcast: svcStub }));
  const b = await band.svc.view(band.symbol);
  assert.ok(surely(b.notes).some((n) => /At its upper price band/.test(n)));
  assert.ok(surely(b.nowcast).horizons.every((/** @type {{ high: number; }} */ x) => x.high <= surely(b.livePrice).price + 1e-9));
});

test("a price that ended where it began is no direction: it is neither right nor wrong (28 Dec 2026)", () => {
  const W = Array.from({ length: H.T }, () => { const w = new Float64Array(H.D); w[0] = 1; return w; }); // always says up
  const row = (/** @type {number} */ y) => ({ x: Object.assign(new Float64Array(H.D), { 0: 1 }), y: new Float64Array(H.T).fill(y), s: 20, bucket: 1, sigma: 0.001 });
  const h = H.summariseEval(H.scoreRows(H.emptyEval(), /** @type {any} */ (W), /** @type {any} */ ([row(1), row(1), row(-1), row(0), row(0)])))[2];
  assert.equal(h.n, 5);
  assert.equal(h.dirAcc, 0.6667);
  assert.equal(H.summariseEval(H.scoreRows(H.emptyEval(), /** @type {any} */ (W), /** @type {any} */ ([row(0)])))[2].dirAcc, null);
});

test("with nothing to predict the forecast states almost no move, and never misses by more than 'no change' does (28 Dec 2026)", async () => {
  assert.equal(H.slopeOf(-4), H.MIN_SLOPE);
  assert.equal(H.slopeOf(0.4), 0.4);
  assert.equal(H.slopeOf(9), 1.5);
  const w = world(weekdays("2026-01-05", 60), 24, { phi: 0, seed: 5 });
  const svc = new Horizon(/** @type {any} */ ({ market: { mode: () => "off" }, docs: mkdocs(), history: () => fakeHistory(w.stocks), universe: () => w.stocks.map((s) => s.symbol), now: () => Date.parse("2026-06-01T12:00:00Z"), log: quiet }));
  const out = await svc.train({ trigger: "test" });
  for (const x of /** @type {import("./helpers/surely").Having<typeof out, "validation">} */ (out).validation.horizons) assert.ok(surely(x.skill) > -0.002, `${x.minutes} min: ${x.skill}`);
  assert.ok(Math.min(...svc.model().slope.slice(0, 5)) < 0.3, "the old floor is gone");
});

test("the band has its own width for each part of the day: learned from unseen rows, used live, stepped each evening", async () => {
  // misses twice as large in the first bar: the factor there is above 1, elsewhere 1 or a little under
  const ev = H.emptyEval();
  const z70 = H.TARGETS.map(() => 1.04);
  for (let i = 0; i < 1000; i += 1) {
    const z = Math.abs(((i % 100) + 0.5) / 100) * 1.5; // its 70th percentile is about 1.05
    for (let k = 0; k < H.HORIZONS.length; k += 1) {
      ev.zp[k][0].push(z * 2);
      ev.zp[k][4].push(z);
    }
  }
  const t = H.bandTOf(ev, z70);
  assert.ok(t[0][0] > 1.5 && t[0][0] < 1.9, `about double, drawn back to 1 (${t[0][0]})`);
  assert.ok(Math.abs(t[0][4] - 1) < 0.05);
  assert.equal(t[0][6], 1, "a part with too few rows keeps 1");
  assert.deepEqual([0, 1, 2, 3, 12, 74].map(H.partOf), [0, 1, 1, 2, 4, 6]);
  assert.equal(H.partScale(undefined, 0, 0), 1, "a model of an older recipe is read as before");

  // live: wider at 9:20, the forecast itself unmoved, the chance humbler
  const dates = weekdays("2026-01-05", 6);
  const days = world(dates, 1, { seed: 3 }).stocks[0].days;
  const prof = H.buildProfile(/** @type {any} */ (days.slice(0, 5)));
  const ctx = { sigma: surely(prof).sigma, day: surely(prof).day, beta: 1, vol: surely(prof).vol, prevClose: surely(H.cleanBars(days[4][1]).pop()).c, prevDayRet: 0, trend: 0, mkt: null };
  const W = H.TARGETS.map(() => [0.3, ...new Array(H.D - 1).fill(0)]);
  const base = { W, resSd: H.TARGETS.map(() => [1, 1, 1]), z70, slope: null, bandScale: 1 };
  const first = days[5][1].slice(0, 1);
  const a = surely(H.forecastFrom(first, ctx, base)).horizons[3];
  const b = surely(H.forecastFrom(first, ctx, { ...base, bandT: t })).horizons[3];
  assert.ok(b.high - b.low > 1.4 * (a.high - a.low));
  assert.equal(b.price, a.price);
  assert.ok(b.pUp > 0.5 && b.pUp < a.pUp);

  // the evening: a part that held too few is widened, one that held too many narrowed, a thin one left
  const day = H.emptyEval();
  day.n[0] = 1000;
  day.cover[0] = 700;
  day.held[0][0] = [100, 40];
  day.held[0][4] = [500, 400];
  day.held[0][5] = [20, 2];
  const n = H.bandTStep(H.HORIZONS.map(() => H.PARTS.map(() => 1)), day);
  assert.ok(n[0][0] > 1.1 && n[0][4] < 1 && n[0][5] === 1);
});

/* --------------------------------------------------------------------------- 30 Dec 2026: one market series, and what a stated chance is worth */
test("the market in learning is the index the live forecast reads: its stored sessions first, the stocks' average only for a session it lacks", async () => {
  const dates = weekdays("2026-01-05", 70);
  const w = world(dates, 14, { seed: 23 });
  /**
   * @type {import("../types/market").Bar[] | PromiseLike<import("../types/market").Bar[]>}
   */
  const index = [];
  for (const d of dates.slice(3)) {
    let p = 25000;
    for (let i = 0; i < 75; i += 1) {
      const o = p;
      p *= 1 + w.mkt.get(d)[i];
      index.push({ t: openMs(d) + i * 300000, o, h: Math.max(o, p), l: Math.min(o, p), c: p, v: 0 });
    }
  }
  const store = { on: false };
  const names = w.stocks.map((s) => s.symbol);
  const svc = new Horizon(/** @type {any} */ ({
    market: { mode: () => "off" },
    docs: mkdocs(),
    history: () => fakeHistory(w.stocks),
    universe: () => names,
    index: { bars: async () => (store.on ? index : []), sessions: () => (store.on ? dates.length - 3 : 0) },
    now: () => Date.parse("2026-06-01T12:00:00Z"),
    log: quiet,
  }));
  const before = await svc._marketMoves(names);
  assert.equal(before.share, 0);
  store.on = true;
  const after = await svc._marketMoves(names);
  assert.ok(Math.abs(after.share - 67 / 70) < 1e-9);
  assert.ok(Math.abs(surely(after.mkt.get(dates[10]))[20] - w.mkt.get(dates[10])[20]) < 1e-9, "the index's own move");
  assert.deepEqual(after.mkt.get(dates[0]), before.mkt.get(dates[0]), "a session the index lacks: the average");
  assert.notEqual(surely(before.mkt.get(dates[10]))[20], surely(after.mkt.get(dates[10]))[20]);
  // with every wanted session in the index no stock is opened at all
  const real = svc._days;
  let opened = 0;
  svc._days = (s) => ((opened += 1), real.call(svc, s));
  assert.equal((await svc._marketMoves(names, new Set([dates[20], dates[21]]))).share, 1);
  assert.equal(opened, 0);
  svc._days = real;
  // a model taught on the average is taught once more when the index's year has come, and not again after that
  await svc.train({ trigger: "test" });
  const m = svc.model();
  const h = fakeHistory(w.stocks);
  assert.equal(m.market, "NIFTY 50");
  assert.equal(svc._indexCame(m, h), false);
  assert.equal(svc._indexCame({ ...m, market: "average" }, h), true);
  store.on = false;
  assert.equal(svc._indexCame({ ...m, market: "average" }, h), false, "not before it is there");
  // the chance of touching a level was measured on the sessions that chose nothing
  const table = H.touchTable(m.touch);
  assert.ok(table[0].minutes === 15 && table[0].bins.length >= 4, JSON.stringify(table));
});

test("a stated chance of touching a level becomes what such a statement has been worth, and never falls as the stated chance grows", () => {
  const touch = H.emptyTouch();
  const bins = touch[0][0];
  // said 35%, came 20%; said 45%, came 18% (a wobble: the two are pooled); said 75%, came 60%; said 95%: too few to believe
  bins[3] = [1000, 350, 200];
  bins[4] = [1000, 450, 180];
  bins[7] = [1000, 750, 600];
  bins[9] = [50, 47, 1];
  const real = (/** @type {number} */ p) => H.touchReal(touch, 0, 0, p);
  assert.ok(Math.abs(real(0.4) - 0.19) < 0.001);
  assert.ok(Math.abs(real(0.75) - 0.6) < 0.001);
  assert.deepEqual([real(0), real(1)], [0, 1]);
  let last = -1;
  for (let p = 0; p <= 1.0001; p += 0.01) {
    const r = real(Math.min(1, p));
    assert.ok(r >= last - 1e-9, `${p}: ${r} after ${last}`);
    last = r;
  }
  assert.equal(H.touchReal(touch, 0, 1, 0.4), 0.4, "nothing measured on the other side: as stated");
  assert.equal(H.touchReal(/** @type {any} */ (null), 0, 0, 0.4), 0.4);
  // older evidence fades, the new is added
  assert.deepEqual(H.touchMerge(touch, touch)[0][0][3], [1970, 689.5, 394]);
});
