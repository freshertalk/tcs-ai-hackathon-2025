"use strict";
// The 15-minute forecaster: the arithmetic learns a planted pattern and is honest about it, the service trains on a
// stored history, forecasts at least 15 minutes ahead, scores its own forecasts and learns each new day.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const H = require("../market/horizon");
const { Horizon } = require("../horizon");
const { FileDocs } = require("../docs");
const { pack } = require("../robot/history");
const { surely } = require("./helpers/surely");

const IST = 5.5 * 3600 * 1000;
const quiet = { log() {}, error() {} };
const mkdocs = () => new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-horizon-")));

// a small seeded random generator and normal draws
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
 * Sessions with a planted pattern: each 5-minute return follows the one before it (momentum, phi), plus a market
 * factor shared by all stocks, plus noise. Returns Map date → market factor array too.
 * @param {string[]} dates
 * @param {number} nStocks
 */
function world(dates, nStocks, { phi = 0.35, seed = 7, phiOf = null } = {}) {
  const R = rng(seed);
  const mkt = new Map();
  for (const d of dates) mkt.set(d, Array.from({ length: 75 }, () => 0.0006 * R.n()));
  const stocks = [];
  for (let s = 0; s < nStocks; s += 1) {
    const beta = 0.6 + 0.8 * R.u();
    const base = 100 + s * 37;
    let close = base;
    const days = /** @type {any} */ ([]);
    for (const d of dates) {
      const gap = 0.003 * R.n();
      let price = close * (1 + gap);
      let prev = 0;
      const bars = [];
      for (let i = 0; i < 75; i += 1) {
        const r = (phiOf ? /** @type {(i: number) => number} */ (phiOf)(i) : phi) * prev + beta * mkt.get(d)[i] + 0.0011 * R.n();
        prev = r;
        const o = price;
        price *= 1 + r;
        const hi = Math.max(o, price) * (1 + Math.abs(0.0004 * R.n()));
        const lo = Math.min(o, price) * (1 - Math.abs(0.0004 * R.n()));
        bars.push({ t: openMs(d) + i * 300000, o, h: hi, l: lo, c: price, v: Math.round(100000 * Math.exp(0.4 * R.n())) });
      }
      days.push([d, bars]);
      close = price;
    }
    stocks.push({ symbol: `T${String(s).padStart(2, "0")}`, days });
  }
  return { stocks, mkt };
}
const flat = (/** @type {[any, any][]} */ days) => days.flatMap(([, bars]) => bars);

/**
 * @param {any[]} stocks
 */
function fakeHistory(stocks) {
  const by = new Map(stocks.map((/** @type {{ symbol: any; days: any; }} */ s) => [s.symbol, flat(s.days)]));
  return /** @type {any} */ ({
    record: (/** @type {any} */ s) => (by.has(s) ? { id: s } : null),
    bars: (/** @type {any} */ s) => by.get(s) || [],
    status: () => ({ stocks: by.size, expected: by.size, sessions: Math.max(...stocks.map((/** @type {{ days: string | any[]; }} */ s) => s.days.length)), to: stocks[0].days[stocks[0].days.length - 1][0] }),
    needs: () => [],
    sync: async () => ({}),
    append: (/** @type {any} */ s, /** @type {any} */ bars) => by.set(s, surely(by.get(s)).concat(bars)),
  });
}

test("ridge sums add: fitting two halves together equals fitting all at once; the model finds a planted momentum", () => {
  const dates = weekdays("2026-01-05", 90);
  const w = world(dates, 12);
  const mk = H.marketFromStocks(w.stocks.map((s) => s.days));
  const all = new H.Stats();
  const a = new H.Stats();
  const b = new H.Stats();
  for (const s of w.stocks) {
    const prof = H.buildProfile(s.days, mk);
    assert.ok(prof && prof.sigma > 0.0008 && prof.sigma < 0.003, "its usual 5-minute move is measured");
    for (let d = 1; d < s.days.length; d += 1) {
      const ctx = /** @type {any} */ ({ sigma: prof.sigma, day: prof.day, beta: prof.beta, vol: prof.vol, prevClose: surely(H.cleanBars(s.days[d - 1][1]).pop()).c, prevDayRet: 0, trend: 0, mkt: mk.get(s.days[d][0]) });
      for (const row of H.dayRows(s.days[d][1], ctx, { stride: 2 })) {
        all.add(row.x, surely(row.y), 1);
        (d % 2 ? a : b).add(row.x, surely(row.y), 1);
      }
    }
  }
  const merged = new H.Stats().merge(a).merge(b);
  const Wa = H.fit(all);
  const Wm = H.fit(merged);
  assert.ok(Wa && Wm);
  for (let k = 0; k < H.T; k += 1) for (let j = 0; j < H.D; j += 1) assert.ok(Math.abs(Wa[k][j] - Wm[k][j]) < 1e-4, `the sums add up (${k},${j})`);
  const k3 = H.tIndex("r3");
  // momentum: the last bar's move (r1) pushes the next 15 minutes the same way
  assert.ok(Wa[k3][H.FEATURES.indexOf("r1")] > 0.2, `r1 weight ${Wa[k3][1]}`);
  // the sums survive saving and loading
  const back = H.Stats.from(JSON.parse(JSON.stringify(all.toJSON())));
  const Wb = H.fit(back);
  assert.ok(Math.abs(surely(Wb)[k3][1] - Wa[k3][1]) < 1e-4);
});

test("a model fitted on the older sessions beats 'no move' on newer ones, and its stated probabilities hold", () => {
  const dates = weekdays("2026-01-05", 130);
  const w = world(dates, 20);
  const mk = H.marketFromStocks(w.stocks.map((s) => s.days));
  const cut = dates[95];
  const train = new H.Stats();
  const val = [];
  for (const s of w.stocks) {
    const prof = H.buildProfile(s.days, mk);
    for (let d = 1; d < s.days.length; d += 1) {
      const date = s.days[d][0];
      const ctx = /** @type {any} */ ({ sigma: surely(prof).sigma, day: surely(prof).day, beta: surely(prof).beta, vol: surely(prof).vol, prevClose: surely(H.cleanBars(s.days[d - 1][1]).pop()).c, prevDayRet: 0, trend: 0, mkt: mk.get(date) });
      for (const row of H.dayRows(s.days[d][1], ctx, { stride: 2 })) (date <= cut ? train.add(row.x, surely(row.y), 1) : val.push(row));
    }
  }
  const W = H.fit(train);
  assert.ok(W, "enough examples");
  let ev = H.scoreRows(H.emptyEval(), W, val, { keepZ: false });
  const resSd = H.resSdOf(ev);
  ev = H.scoreRows(H.emptyEval(), W, val, { resSd, keepZ: true });
  const z70 = H.z70Of(ev);
  const fin = H.scoreRows(H.emptyEval(), W, val, { resSd, z70, keepZ: false });
  const sum = H.summariseEval(fin);
  const h3 = sum.find((x) => x.h === 3);
  assert.ok(surely(surely(h3).dirAcc) > 0.56, `direction ${surely(h3).dirAcc}`);
  assert.ok(surely(surely(h3).skill) > 0.01, `skill ${surely(h3).skill}`);
  assert.ok(surely(surely(h3).missPct) < surely(surely(h3).naivePct), "closer than 'no move'");
  assert.ok(surely(surely(h3).coverage) > 0.62 && surely(surely(h3).coverage) < 0.78, `the 70% band held ${surely(h3).coverage}`);
  // the stronger the stated lean, the more often it was right
  const bins = surely(h3).bins.filter((b) => b.calls >= 200);
  assert.ok(bins.length >= 2);
  assert.ok(surely(bins[bins.length - 1].acc) >= surely(bins[0].acc) - 0.01, "stronger calls are not less accurate");
  for (const b of bins) assert.ok(surely(b.acc) >= b.lo - 0.06, `a ${b.lo}+ call was right ${b.acc}`);
});

test("the service trains on the stored history, forecasts 15+ minutes ahead, scores itself and learns the next day", async () => {
  const dates = weekdays("2026-01-05", 120);
  const w = world(dates, 24, { seed: 11 });
  const history = fakeHistory(w.stocks);
  const docs = mkdocs();
  const todayDate = weekdays("2026-01-05", 124)[121]; // a session after the history
  const extra = world(weekdays("2026-01-05", 124), 24, { seed: 11 }); // same seed: the first 120 days repeat, then new ones
  const dayOf = (/** @type {string} */ s, /** @type {number} */ i) => surely(extra.stocks.find((x) => x.symbol === s)).days[i];
  let nowMs = openMs(todayDate) + (11 * 60 + 3 - (9 * 60 + 15)) * 60000 + 10000; // 11:03:10 on todayDate
  const today = new Map();
  const market = {
    mode: () => "kite",
    watchlist: () => ["T00", "T01"],
    daily: async (/** @type {string} */ s) => ({ candles: surely(extra.stocks.find((x) => x.symbol === s)).days.slice(0, 121).map((/** @type {[string, any]} */ [d, bars]) => ({ t: d, o: bars[0].o, h: Math.max(...bars.map((/** @type {{ h: any; }} */ b) => b.h)), l: Math.min(...bars.map((/** @type {{ l: any; }} */ b) => b.l)), c: bars[bars.length - 1].c })) }),
    _recentBars: async (/** @type {string} */ s) => {
      const days = s === "NIFTY 50" ? null : surely(extra.stocks.find((x) => x.symbol === s)).days;
      if (!days) {
        // the index: the average of the stocks' bars
        const d = extra.stocks.map((x) => x.days[121][1]);
        const bars = d[0].map((/** @type {{ t: any; }} */ b, /** @type {string | number} */ i) => ({ t: b.t, o: d.reduce((a, x) => a + x[i].o, 0) / d.length, h: d.reduce((a, x) => a + x[i].h, 0) / d.length, l: d.reduce((a, x) => a + x[i].l, 0) / d.length, c: d.reduce((a, x) => a + x[i].c, 0) / d.length, v: 1 }));
        return { today: bars.filter((/** @type {{ t: number; }} */ b) => b.t + 300000 <= nowMs + 300000), prior: [] };
      }
      const bars = days[121][1];
      return { today: bars.filter((/** @type {{ t: number; }} */ b) => b.t <= nowMs), prior: days[120][1] };
    },
  };
  const svc = new Horizon(/** @type {any} */ ({ market, docs, history: () => history, universe: () => w.stocks.map((s) => s.symbol), kindOf: (/** @type {string} */ x) => (x === "T00" ? "results" : ""), now: () => nowMs, log: quiet }));
  assert.equal((await svc.view("T00")).available, false, "untrained: it says so");
  const out = await svc.train({ trigger: "test" });
  assert.ok(/** @type {import("./helpers/surely").Having<typeof out, "rows">} */ (out).rows > 20000 && /** @type {import("./helpers/surely").Having<typeof out, "stocks">} */ (out).stocks === 24);
  const v = /** @type {import("./helpers/surely").Having<typeof out, "validation">} */ (out).validation.horizons.find((/** @type {{ h: number; }} */ x) => x.h === 3);
  assert.ok(surely(surely(v).dirAcc) > 0.55 && surely(surely(v).skill) > 0);

  const view = await svc.view("T00");
  assert.equal(view.available, true, view.reason);
  assert.match(surely(view.notes)[0], /results are due today.*not been measured on enough such days/, "the kind of day is said, with what is known of it");
  assert.equal(surely((await svc.view("T01")).notes).length, surely(view.notes).length - 1);
  assert.ok(surely(view.headline).minutesAhead >= 15, `${surely(view.headline).minutesAhead} minutes ahead`);
  assert.ok(surely(view.headline).low < surely(view.headline).price && surely(view.headline).price < surely(view.headline).high);
  assert.ok(["UP", "DOWN", "LEANS UP", "LEANS DOWN", "NO CLEAR LEAN"].includes(surely(view.headline).call.word));
  assert.ok(view.reach.length >= 2 && view.reach[0].up.price >= view.anchor.price - 1e-9 && view.reach[0].down.price <= view.anchor.price + 1e-9, "the forecast high and low bracket the price");
  // 1 Jan 2027: the next 60 minutes and the rest of the day, from the same price and the stock's usual 5-minute move
  const ahead = /** @type {any} */ (view).ahead;
  assert.ok(ahead && ahead.h60.up[0] > view.anchor.price && ahead.h60.down[0] < view.anchor.price && ahead.h60.up[1] > ahead.h60.up[0] && ahead.h60.down[1] < ahead.h60.down[0], "the 9-in-10 lines lie outside the 7-in-10 lines");
  assert.ok(ahead.h60.minutes >= 5 && ahead.h60.minutes <= 60 && (!ahead.rest || ahead.rest.up[0] >= ahead.h60.up[0]));
  assert.deepEqual(ahead.held, require("../market/aheadrange").HELD);
  // the range it keeps inside 95 times in 100, around the same price (market/sure.js)
  const { m5, m15, h60 } = ahead.stay;
  assert.ok(m5.low < view.anchor.price && m5.high > view.anchor.price && m5.pct < m15.pct && m15.pct <= h60.pct, JSON.stringify(ahead.stay));
  assert.ok(surely(view.levels).some((l) => l.name === "VWAP") && surely(view.levels).every((l) => l.p15 === undefined || (l.p15 >= 0 && l.p15 <= 1)));
  assert.ok(surely(view.why).length > 0 && surely(view.why).every((x) => x.text));
  assert.ok(surely(view.learning).trained && surely(surely(view.learning).examples) > 20000);
  // the decision trees were grown on what the model still misses, and are reported per target (used only where proven)
  const trees = surely(view.learning).trees;
  assert.ok(trees && trees.rows > 1000 && trees.targets.length === 11, JSON.stringify(trees && { rows: trees.rows, n: trees.targets.length }));
  assert.ok(trees.targets.every((x) => typeof x.on === "boolean" && x.trees >= 0 && (x.on ? x.cutPct > 0 : true)));
  // the 5-minute call beside it: for a bar end 2½ to 7½ minutes away, with its own band and chance
  assert.ok(view.headline5 && view.headline5.minutesAhead >= 2 && view.headline5.minutesAhead <= 8, `the 5-minute call is ${view.headline5 && view.headline5.minutesAhead} minutes ahead`);
  assert.ok(view.headline5.h <= 2 && view.headline5.low < view.headline5.price && view.headline5.price < view.headline5.high);
  assert.ok(Date.parse(view.headline5.at) < Date.parse(surely(view.headline).at), "it is for an earlier time than the 15-minute call");
  assert.ok(["UP", "DOWN", "LEANS UP", "LEANS DOWN", "NO CLEAR LEAN"].includes(view.headline5.call.word));
  assert.ok(Array.isArray(view.why5));
  assert.match(surely(view.checks).rule, /leans \(55% or more one way\) is RIGHT when the price ended that way; a call without a lean named no side/);
  assert.equal(surely(view.checks).h15.n, 0, "nothing has been checked yet");
  assert.equal(surely(view.checks).learned, null);

  // later: the forecast is scored against what really happened
  nowMs += 60 * 60000;
  const scored = await svc.score();
  assert.ok(scored >= 1, "a forecast was scored");
  const again = await svc.view("T00");
  assert.ok(surely(again.live).n >= 1 && surely(again.history).length >= 1);
  assert.ok(surely(again.history)[0].actual != null && surely(again.history)[0].forecast != null);
  // the check: every kept forecast is confirmed correct or not, at 5 and at 15 minutes, by the one stated rule
  for (const side of [surely(again.checks).h5, surely(again.checks).h15]) {
    assert.ok(side.band.n >= 1 && side.ok <= side.n && side.n <= side.band.n && side.last, JSON.stringify(side));
    assert.ok(["direction", "none"].includes(side.last.basis));
    assert.ok(Number.isFinite(side.last.forecast) && Number.isFinite(side.last.actual) && Number.isFinite(side.last.from));
    assert.equal(side.last.ok, side.last.basis === "direction" ? Boolean(side.last.right) : null, "the verdict follows the rule");
    assert.ok(side.all.n >= side.n, "and the count over every stock followed is kept too");
  }
  assert.equal(surely(again.checks).h5.minutes, 5);
  assert.equal(surely(again.checks).h15.minutes, 15);
  assert.ok(Date.parse(surely(surely(again.checks).h5.last).for) - Date.parse(surely(surely(again.checks).h5.last).made) === 5 * 60000);
  assert.deepEqual(surely(again.history)[0].v15, surely(again.checks).h15.last);
  // …and learned from, right or wrong: the stock's own correction for 5 minutes and for 15, each from its own checks
  const own = svc.model().live.bias.T00;
  assert.ok(own.n >= 1 && own.n1 >= 1 && Number.isFinite(own.bias) && Number.isFinite(own.b1) && Math.abs(own.b1) <= 0.4);
  assert.match(surely(surely(again.checks).learned).text, /Learned from the last check \(right or wrong, every check counts\): T00's own correction for 5 minutes/);
  // 30 Dec 2026: the status says how many stocks carry a correction and how each reading's tilt fared (one session: none can)
  const lv = surely(again.learning).live;
  assert.deepEqual([surely(lv).corrected.at15, surely(lv).corrected.at5], [0, 0], "one session is too few for any stock's own correction");
  assert.ok(surely(lv).corrected.stocks >= 1 && surely(lv).corrected.sessionsMost <= 1 && surely(lv).tiltTest && surely(surely(lv).tiltTest).news.on === false, JSON.stringify(lv));
  assert.deepEqual(surely(surely(again.checks).learned).b5[1], own.b1);
  assert.deepEqual(surely(surely(again.checks).learned).b15[1], own.bias);

  // the evening: a new session in the history is forecast with the old model, scored, then learned
  const before = svc.model();
  const lastBefore = before.lastDate;
  for (const s of w.stocks) history.append(s.symbol, dayOf(s.symbol, 120)[1]);
  const learned = await svc.learnDays({ trigger: "test" });
  assert.equal(/** @type {import("./helpers/surely").Having<typeof learned, "days">} */ (learned).days, 1);
  const after = svc.model();
  assert.ok(after.lastDate > lastBefore && after.rows > before.rows - 1 && after.learned.days === 1);
  const board = svc.board();
  assert.equal(board.days.length, 1);
  assert.ok(board.days[0].h15.n > 500 && board.days[0].h15.dirAcc > 0.5, `the day was tested out of sample on every stock: ${JSON.stringify(board.days[0].h15)}`);
  assert.equal(/** @type {{ days?: number }} */ (await svc.learnDays({ trigger: "test" })).days, 0, "nothing new: nothing to learn");
  // 30 Dec 2026: with the store saying how far each stock reaches, "nothing new" is known without unpacking a year of bars
  const [record, bars] = [history.record, history.bars];
  let unpacked = 0;
  history.record = (/** @type {any} */ x) => (/** @type {any} */ ({ ...record(x), to: after.lastDate }));
  history.bars = (/** @type {any} */ x) => ((unpacked += 1), bars(x));
  assert.deepEqual(await svc.storedDates(after.lastDate), []);
  assert.equal(unpacked, 0);
  history.record = record;
  assert.equal((await svc.storedDates()).pop(), after.lastDate);
  history.bars = bars;

  // for the market recorder: the newest stored session, and every stock's rows on a session with the model's own call beside each
  assert.equal(svc.storedTo(), lastBefore);
  /**
   * @type {{ sym: string; date: string; n: number; targets: any; ok: boolean; }[]}
   */
  const seen = [];
  const n = await svc.replay([after.lastDate], (sym, date, rows) => seen.push({ sym, date, n: rows.length, targets: /** @type {any} */ (rows[0]).p.length, ok: rows.every((r) => Number.isFinite(/** @type {any} */ (r).p[2]) && Number.isFinite(/** @type {any} */ (r).y[2])) }));
  assert.equal(seen.length, 24, "once per stock");
  assert.ok(n > 24 * 55 && seen.every((x) => x.date === after.lastDate && x.targets === H.T && x.ok));
  assert.equal(await svc.replay(["1999-01-04"], () => assert.fail("no such session is stored")), 0);
  assert.equal(svc.model().lastDate, after.lastDate, "a replay learns and saves nothing");

  // the recorder's readings in the live forecast: always shown; added to the forecast only while they are proven
  const read = { at: "12:00", buyShare: 0.7, imb: 0.4, oi15Pct: 1.2, position: "long build-up" };
  svc.flow = /** @type {any} */ ({ tiltFor: () => ({ read, on: false, tilts: null, gain: null, evidence: 120 }) });
  svc._cache.clear();
  const shown = await svc.view("T00");
  assert.equal(shown.available, true, shown.reason);
  assert.deepEqual({ inUse: surely(shown.flow).inUse, tilt: surely(shown.flow).tilt, buyShare: surely(shown.flow).buyShare, position: surely(shown.flow).position, scored: surely(shown.flow).scored }, { inUse: false, tilt: 0, buyShare: 0.7, position: "long build-up", scored: 120 });
  svc.flow = /** @type {any} */ (() => ({ tiltFor: () => ({ read, on: true, tilts: [0.3, 0.3, 0.3, 0.3, 0.3], gain: 0.012, evidence: 30000 }) }));
  svc._cache.clear();
  const used = await svc.view("T00");
  assert.equal(surely(used.flow).inUse, true);
  assert.equal(surely(used.flow).tilt, 0.3);
  assert.ok(surely(used.headline).pct > surely(shown.headline).pct, `the proven readings moved the forecast: ${surely(shown.headline).pct} → ${surely(used.headline).pct}`);
  svc.flow = { tiltFor: () => { throw new Error("the recorder is broken"); } };
  svc._cache.clear();
  const still = await svc.view("T00");
  assert.equal(still.available, true, "the forecast never fails with the recorder");
  assert.equal(still.flow, null);
});

test("the 15-minute headline always looks at least 15 minutes ahead, whatever the age of the last bar", () => {
  const model = { W: Array.from({ length: H.T }, () => new Array(H.D).fill(0)), resSd: Array.from({ length: H.T }, () => [1, 1, 1]), z70: new Array(H.T).fill(1.04) };
  const days = weekdays("2026-02-02", 1);
  const bars = Array.from({ length: 30 }, (_, i) => ({ t: openMs(days[0]) + i * 300000, o: 100, h: 100.2, l: 99.8, c: 100, v: 1000 }));
  const fc = H.forecastFrom(bars, { sigma: 0.001, day: 0.015, beta: 1, vol: /** @type {any} */ (null), prevClose: 100, prevDayRet: 0, trend: 0, mkt: null }, model);
  assert.ok(fc);
  const end = fc.anchor.end;
  for (const lag of [0, 60000, 120000, 240000, 299000]) {
    const h = H.headline(/** @type {any} */ (fc), end + lag);
    assert.ok(h && surely(h.at) - (end + lag) >= 15 * 60000 - 1000, `lag ${lag}: ${h && (surely(h.at) - end - lag) / 60000} minutes`);
  }
});

test("the time-of-day experts are adopted only when the parts of the day really differ — and then they beat the pooled model on unseen sessions", () => {
  const dates = weekdays("2026-01-05", 130);
  const run = (/** @type {{ phi?: number | undefined; seed?: number | undefined; phiOf?: null | undefined; } | undefined} */ opts) => {
    const w = world(dates, 24, opts);
    const mk = H.marketFromStocks(w.stocks.map((s) => s.days));
    const cut = dates[95];
    const train = new H.Stats();
    const seg = H.SEGMENTS.map(() => new H.Stats());
    const val = [];
    for (const s of w.stocks) {
      const prof = H.buildProfile(s.days, mk);
      for (let d = 1; d < s.days.length; d += 1) {
        const date = s.days[d][0];
        const ctx = /** @type {any} */ ({ sigma: surely(prof).sigma, day: surely(prof).day, beta: surely(prof).beta, vol: surely(prof).vol, prevClose: surely(H.cleanBars(s.days[d - 1][1]).pop()).c, prevDayRet: 0, trend: 0, mkt: mk.get(date) });
        for (const row of H.dayRows(s.days[d][1], ctx, { stride: 2 })) {
          if (date <= cut) {
            train.add(row.x, surely(row.y), 1);
            seg[H.segOf(row.s)].add(row.x, surely(row.y), 1);
          } else val.push(row);
        }
      }
    }
    const W = H.fit(train);
    const Wseg = seg.map((st) => H.fit(st, H.LAMBDA, H.SEG_MIN_ROWS));
    const alpha = H.chooseAlpha(H.alphaEvidence(null, surely(W), Wseg, val.filter((_, i) => i % 2 === 0)));
    // judged on the other half of the unseen rows, so the choice of alpha is not marking its own homework
    const judge = val.filter((_, i) => i % 2 === 1);
    const k3 = H.HORIZONS.indexOf(3);
    const pooled = H.summariseEval(H.scoreRows(H.emptyEval(), surely(W), judge, { keepZ: false }))[k3];
    const blended = H.summariseEval(H.scoreRows(H.emptyEval(), surely(W), judge, { keepZ: false, segs: { W: Wseg, alpha } }))[k3];
    return { alpha, pooled, blended, ready: Wseg.map(Boolean) };
  };
  // the open and the close trend, the middle of the day reverses: one pooled model cannot be right about all three
  const differs = run(/** @type {any} */ ({ seed: 5, phiOf: (/** @type {number} */ i) => (i < 12 || i >= 57 ? 0.45 : -0.35) }));
  assert.ok(differs.ready.every(Boolean), "each part of the day had enough examples for its own model");
  assert.ok(differs.alpha[H.tIndex("r1")] > 0, `the experts were adopted for the next bar (alpha ${differs.alpha[H.tIndex("r1")]})`);
  assert.ok(surely(differs.blended.skill) > surely(differs.pooled.skill) + 0.002, `blended ${differs.blended.skill} beats pooled ${differs.pooled.skill}`);
  // the same behaviour all day: the experts have nothing to add and are not used where they do not clearly help
  const same = run({ seed: 5, phi: 0.3 });
  assert.ok(surely(same.blended.skill) >= surely(same.pooled.skill) - 0.002, "never clearly worse than the pooled model");
  assert.ok(same.alpha.filter((a) => a > 0).length <= 2, `mostly left unused when the day is uniform (${same.alpha.join(",")})`);
});

test("the contest keeps its champion unless another model is clearly ahead; a smaller model is a corner of the larger one's sums", () => {
  const Ws = H.CANDIDATES.map(() => [[]]);
  const acc = (/** @type {number[]} */ ...v) => ({ n: 5000, se: H.CANDIDATES.map((_, i) => [v[i] === undefined ? 1e9 : v[i]]) }); // a candidate not named here is far behind
  assert.deepEqual(H.CANDIDATES.map((c) => `${c.id}:${c.dims}`), [`base:${H.BASE_D}`, `full:${H.V2_D}`, `full-shrunk:${H.V2_D}`, `setups:${H.D}`, `setups-shrunk:${H.D}`]);
  assert.equal(H.chooseChampion(acc(100, 99, 101, 96, 97), Ws, 1), 3, "the model with the researched set-ups takes over only by missing clearly less");
  assert.equal(H.chooseChampion(acc(100, 99, 101, 98.95, 99.5), Ws, 1), 1, "and not for a gain within the noise");
  assert.equal(H.chooseChampion(acc(100, 90, 95), Ws), 1, "the least error wins when there is no champion yet");
  assert.equal(H.chooseChampion(acc(100, 99.9, 101), Ws, 0), 0, "0.1% ahead is not enough to unseat the champion");
  assert.equal(H.chooseChampion(acc(100, 99, 101), Ws, 0), 1, "1% ahead is");
  assert.equal(H.chooseChampion(acc(100, 90, 95), [Ws[0], /** @type {any} */ (null), Ws[2]], 0), 2, "a candidate that could not be fitted is never chosen");
  // fitting with fewer inputs leaves the rest at exactly zero, and predicts like a model that never had them
  const dates = weekdays("2026-01-05", 60);
  const w = world(dates, 10);
  const mk = H.marketFromStocks(w.stocks.map((s) => s.days));
  const st = new H.Stats();
  const rows = [];
  for (const s of w.stocks) {
    const prof = H.buildProfile(s.days, mk);
    for (let d = 1; d < s.days.length; d += 1) {
      const ctx = /** @type {any} */ ({ sigma: surely(prof).sigma, day: surely(prof).day, beta: surely(prof).beta, vol: surely(prof).vol, prevClose: surely(H.cleanBars(s.days[d - 1][1]).pop()).c, prevDayRet: 0, trend: 0, mkt: mk.get(s.days[d][0]) });
      for (const row of H.dayRows(s.days[d][1], ctx, { stride: 2 })) {
        st.add(row.x, surely(row.y), 1);
        rows.push(row);
      }
    }
  }
  const [base, full, , setups] = H.fitCandidates(st, 1000);
  assert.ok(base && full && setups);
  assert.ok(base[0].slice(H.BASE_D).every((v) => v === 0), "the added inputs carry no weight in the base model");
  assert.ok(full[0].slice(H.BASE_D, H.V2_D).some((v) => v !== 0), "and do in the full one");
  assert.ok(full[0].slice(H.V2_D).every((v) => v === 0), "which in turn knows nothing of the researched set-ups");
  assert.ok(setups[0].slice(H.V2_D).some((v) => v !== 0), "the newest model weighs them");
  assert.ok(rows[0].x.slice(H.BASE_D).some((v) => v !== 0), "the added inputs are computed");
  assert.ok(rows.every((r) => Array.from(r.x).every(Number.isFinite)), "every input is a finite number");
  // a stock's scale: pulled towards 1 until its record is long, and never extreme
  assert.equal(H.stockScaleOf(/** @type {any} */ (null)), 1);
  assert.ok(Math.abs(H.stockScaleOf({ pp: 0.5, pa: 1.5 }) - 1.18) < 0.02, "a short record moves it only a little");
  assert.equal(H.stockScaleOf({ pp: 100, pa: 400 }), 1.6);
  assert.equal(H.stockScaleOf({ pp: 100, pa: -50 }), 0.4);
});

test("training and every evening leave a record in the database and write the findings into the AI's skills file; an old model retrains itself", async () => {
  const dates = weekdays("2026-01-05", 110);
  const all = world(weekdays("2026-01-05", 112), 24, { seed: 21 });
  const stocks = all.stocks.map((s) => ({ symbol: s.symbol, days: s.days.slice(0, 110) }));
  const history = fakeHistory(stocks);
  const docs = mkdocs();
  /**
   * @type {{ text: string; }[] | { title: any; text: any; }[]}
   */
  const written = /** @type {any} */ ([]);
  const playbook = { setSection: (/** @type {any} */ title, /** @type {any} */ text) => written.push({ title, text }) };
  const nowMs = openMs(dates[109]) + 8 * 3600000;
  const market = { mode: () => "kite", watchlist: () => [] };
  const svc = new Horizon(/** @type {any} */ ({ market, docs, history: () => history, universe: () => stocks.map((s) => s.symbol), playbook, now: () => nowMs, log: quiet }));
  await svc.train({ trigger: "test" });
  const m = svc.model();
  assert.equal(m.version, H.MODEL_VERSION);
  assert.ok(H.CANDIDATES.some((c) => c.id === m.champion), `a champion was chosen (${m.champion})`);
  assert.equal(m.Wall.length, H.CANDIDATES.length);
  assert.ok(m.arena.n > 1000 && m.stockCal && typeof m.stockCal.on === "boolean" && Object.keys(m.stockCal.recs).length === 24);
  // the findings: on the board, in the database, in the skills file
  const board = svc.board();
  assert.ok(surely(board.learning.lessons).length >= 4);
  assert.match(surely(board.learning.lessons)[0], /Tested on [\d,]+ examples from sessions it had not seen/);
  assert.ok(surely(board.learning.lessons).some((l) => /^Model in use:/.test(l)));
  assert.ok(surely(board.learning.lessons).some((l) => /What moved the next 15 minutes most/.test(l) && /the last 5 minutes rose/.test(l)), "the planted momentum is named as a driver");
  assert.ok(surely(board.learning.contest).candidates.filter((c) => c.inUse).length === 1);
  const { LEARNING, SECTION } = require("../horizon");
  assert.equal(docs.items(LEARNING).length, 1);
  assert.equal(docs.items(LEARNING)[0].kind, "training");
  assert.equal(written.length, 1);
  assert.equal(/** @type {import("./helpers/surely").With<typeof written[number], "title">} */ (written[0]).title, SECTION);
  assert.match(written[0].text, /^- Tested on/);
  assert.match(written[0].text, /not promises/);
  // the evening: the new session is learned, the contest and the scales are judged again, and a second record is kept
  for (const s of all.stocks) history.append(s.symbol, s.days[110][1]);
  const out = await svc.learnDays({ trigger: "test" });
  assert.equal(/** @type {import("./helpers/surely").Having<typeof out, "days">} */ (out).days, 1);
  const m2 = svc.model();
  assert.ok(m2.arena.n > m.arena.n * 0.97, "the evidence grew with the day");
  assert.ok(m2.slope.every((/** @type {number} */ v) => v >= 0.3 && v <= 1.5));
  assert.equal(docs.items(LEARNING).length, 2);
  assert.ok(docs.items(LEARNING).some((r) => r.kind === "evening" && r.days.length === 1 && r.lessons.length >= 4));
  assert.equal(written.length, 2);
  // a model made from another list of inputs is not used: the screen says it is learning again
  svc._model = { ...m2, version: 1 };
  svc._cache.clear();
  const view = await svc.view("T00");
  assert.equal(view.available, false);
  assert.match(view.reason, /learning again with its new inputs/);
});

test("the researched inputs: read from the sessions BEFORE a day only, and each says what it should", () => {
  const dates = weekdays("2026-03-02", 20);
  // every session: +0.4% in the bar at 10:05 (slot 10), a close 1% above the open by 11:00 (slot 21)
  const mkDay = (/** @type {string} */ d, lift = 0.004) => {
    const bars = [];
    let p = 100;
    for (let i = 0; i < 75; i += 1) {
      const r = i === 10 ? lift : i < 21 ? 0.0003 : 0;
      const o = p;
      p *= 1 + r;
      bars.push({ t: openMs(d) + i * 300000, o, h: Math.max(o, p) + 0.02, l: Math.min(o, p) - 0.02, c: p, v: 1000 });
    }
    return /** @type {any} */ ([d, bars]);
  };
  const days = dates.map((d) => mkDay(d));
  const st = H.dayStat(days[0][1]);
  assert.ok(Math.abs(surely(st).ret[10] - 0.004) < 1e-9 && surely(st).abs[21] > 0.009 && surely(st).high > surely(st).low && surely(st).close > 100);
  const pc = H.priorContext(/** @type {any} */ (days.slice(0, 14).map(([, b]) => H.dayStat(b))));
  assert.ok(Math.abs(surely(pc).tod[10] - 0.004) < 1e-9, "the same bar's average return over the last five sessions");
  assert.ok(Math.abs(surely(pc).noise[21] - surely(st).abs[21]) < 1e-9, "the usual distance from the open at that time");
  assert.equal(surely(pc).prevClose, surely(st).close);
  assert.equal(H.priorContext([]), null);
  assert.ok(Number.isNaN(surely(H.priorContext(/** @type {any} */ (days.slice(0, 2).map(([, b]) => H.dayStat(b))))).tod[10]), "two sessions are too few to call anything usual");

  // the service's context for day 15 does not change when day 15 and everything after it are replaced: no look-ahead
  const svc = new Horizon(/** @type {any} */ ({ market: {}, docs: mkdocs(), history: /** @type {any} */ (null), universe: () => [], log: quiet }));
  const prof = /** @type {any} */ ({ sigma: 0.001, day: 0.012, beta: 1, vol: new Array(75).fill(1000) });
  const a = svc._ctxFor(prof, days, 15, /** @type {any} */ (null));
  const other = days.map((x, i) => (i >= 15 ? mkDay(x[0], -0.02) : x));
  const b = svc._ctxFor(prof, other, 15, /** @type {any} */ (null));
  assert.deepEqual([Array.from(/** @type {Float64Array} */ (a.tod)), Array.from(/** @type {Float64Array} */ (a.noise)), a.prevHigh, a.prevLow, a.prevClose], [Array.from(/** @type {Float64Array} */ (b.tod)), Array.from(/** @type {Float64Array} */ (b.noise)), b.prevHigh, b.prevLow, b.prevClose]);
  assert.ok(Math.abs(surely(a.tod)[10] - 0.004) < 1e-9 && surely(a.prevHigh) > surely(a.prevLow));

  // one made-up morning: a first bar on three times its usual volume, then a run above it, above yesterday's high and out of its usual range
  /**
   * @type {import("../types/market").Bar[] | { t: number; o: any; h: any; l: any; c: any; v: any; }[]}
   */
  const day = [];
  const push = (/** @type {number} */ i, /** @type {number} */ o, /** @type {number} */ h, /** @type {number} */ l, /** @type {number} */ c, /** @type {number} */ v) => day.push({ t: openMs("2026-04-01") + i * 300000, o, h, l, c, v });
  push(0, 100, 101, 99.9, 100.8, 3000);
  let p = 100.8;
  for (let i = 1; i <= 30; i += 1) {
    push(i, p, p + 0.12, p - 0.02, p + 0.1, 1200);
    p += 0.1;
  }
  const noise = new Float64Array(75).fill(0.004);
  const tod = new Float64Array(75).fill(0);
  tod[12] = 0.002;
  tod[13] = 0.001;
  tod[14] = 0.001;
  const ctx = { sigma: 0.001, day: 0.012, beta: 1, vol: new Array(75).fill(1000), prevClose: 99.5, prevDayRet: 0, trend: 0, mkt: new Float64Array(75).fill(0.0001), prevHigh: 100.5, prevLow: 98.5, noise, tod };
  const rows = H.dayRows(day, ctx, { targets: false, needAll: false });
  const at = (/** @type {number} */ slot, /** @type {string} */ name) => surely(rows.find((r) => r.s === slot)).x[H.FEATURES.indexOf(name)];
  assert.equal(at(0, "orb5"), 0, "the first bar cannot be beyond itself");
  assert.ok(at(11, "orb5") > 1, "above the first bar, weighted up by its unusual volume");
  assert.equal(at(30, "orb5"), 0, "after two hours the opening bar is old news");
  assert.ok(at(11, "noise") > 0, "out of its usual range for the time of day");
  const roomy = H.dayRows(day, { ...ctx, noise: new Float64Array(75).fill(0.05) }, { targets: false, needAll: false });
  assert.equal(surely(roomy.find((r) => r.s === 11)).x[H.FEATURES.indexOf("noise")], 0, "inside a wider usual range there is nothing to say");
  assert.ok(at(11, "tod1") > 1 && at(11, "tod3") > 1, "it rose at this time on recent days");
  assert.equal(at(20, "tod1"), 0);
  assert.ok(at(11, "rs") > 0, "stronger than the market's own move explains");
  assert.ok(at(11, "ema") > 0 && at(11, "er") > 0.9, "a straight rise: the fast average over the slow, an efficient path");
  assert.ok(at(11, "pivot") > 0 && at(11, "pdx") > 0, "above yesterday's pivot and its high");
  assert.ok(at(11, "cpr") > 0, "yesterday closed at the middle of its range, and today is drifting up");
  assert.ok(at(11, "gapGo") > 0, "a gap up being extended");
  assert.equal(at(11, "vwSide"), 1, "every recent close above VWAP");
  assert.equal(at(11, "mom30"), 0, "the first half-hour counts only from 2:30 PM");
  // a late bar of a full session that opened strongly
  const full = mkDay("2026-04-02")[1];
  const late = H.dayRows(full, { ...ctx, prevClose: 99, noise: /** @type {any} */ (null), tod: /** @type {any} */ (null), prevHigh: /** @type {any} */ (null), prevLow: /** @type {any} */ (null) }, { targets: false, needAll: false });
  assert.ok(surely(late.find((r) => r.s === 70)).x[H.FEATURES.indexOf("mom30")] > 0 && surely(late.find((r) => r.s === 62)).x[H.FEATURES.indexOf("mom30")] === 0);
  // without the context the inputs stay silent rather than invent something
  const bare = H.dayRows(day, { sigma: 0.001, day: 0.012, beta: 1, vol: /** @type {any} */ (null), prevClose: 99.5, prevDayRet: 0, trend: 0, mkt: null }, { targets: false, needAll: false }).find((r) => r.s === 11);
  for (const f of ["noise", "tod1", "tod3", "rs", "pivot", "pdx", "cpr"]) assert.equal(surely(bare).x[H.FEATURES.indexOf(f)], 0, f);
  assert.ok(Array.from(surely(bare).x).every(Number.isFinite));
});

test("the 5-minute headline, the stock's own correction per horizon, and the one rule that says whether a forecast was correct", () => {
  const model = { W: Array.from({ length: H.T }, () => new Array(H.D).fill(0)), resSd: Array.from({ length: H.T }, () => [1, 1, 1]), z70: new Array(H.T).fill(1.04) };
  const days = weekdays("2026-02-02", 1);
  const bars = Array.from({ length: 30 }, (_, i) => ({ t: openMs(days[0]) + i * 300000, o: 100, h: 100.2, l: 99.8, c: 100, v: 1000 }));
  const ctx = /** @type {any} */ ({ sigma: 0.001, day: 0.015, beta: 1, vol: null, prevClose: 100, prevDayRet: 0, trend: 0, mkt: null });
  const fc = H.forecastFrom(bars, ctx, model);
  const end = surely(fc).anchor.end;
  for (const lag of [0, 60000, 149000, 152000, 240000, 299000]) {
    const h5 = H.headline(/** @type {any} */ (fc), end + lag, 2.5);
    const ahead = (surely(surely(h5).at) - end - lag) / 60000;
    assert.ok(ahead >= 2.5 - 0.02 && ahead <= 7.5, `lag ${lag}: ${ahead} minutes`);
    assert.equal(surely(h5).h, lag < 151000 ? 1 : 2, "the bar now forming, or the next one when this one is nearly over");
    assert.equal(surely(h5).reach, null, "the high and the low are forecast for 15 minutes and beyond");
  }
  assert.equal(surely(H.headline(/** @type {any} */ (fc), end, 15)).h, 3);
  assert.ok(surely(H.headline(/** @type {any} */ (fc), end, 15)).reach, "the 15-minute call keeps its high and low");
  // a correction per horizon moves only its own horizon
  const one = H.forecastFrom(bars, ctx, model, { bias: [0.5, 0, 0, 0, 0] });
  assert.ok(surely(one).horizons[1].pct > 0 && surely(one).horizons[3].pct === 0);
  const every = H.forecastFrom(bars, ctx, model, { bias: 0.5 });
  assert.ok(surely(every).horizons[1].pct > 0 && surely(every).horizons[3].pct > 0, "one number still corrects every horizon");

  const f = (/** @type {number} */ pUp) => ({ price: 100.2, low: 99.9, high: 100.5, pct: 0.2, pUp });
  const a = (/** @type {number} */ price, /** @type {boolean | null} */ right, /** @type {boolean} */ inBand) => (/** @type {any} */ ({ price, pct: price - 100, miss: 100.2 - price, right, inBand }));
  // a call that leans is judged on direction
  assert.deepEqual([surely(H.verdictOf(f(0.62), a(100.6, true, false))).ok, surely(H.verdictOf(f(0.62), a(100.6, true, false))).basis], [true, "direction"]);
  assert.equal(surely(H.verdictOf(f(0.62), a(99.95, false, true))).ok, false, "inside the band, but it said up and the price fell: wrong");
  assert.equal(surely(H.verdictOf(f(0.38), a(99.7, true, false))).side, "down");
  // 30 Dec 2026: a call with no lean named no side, so it is neither right nor wrong; its band is counted apart
  const none = H.verdictOf(f(0.52), a(100.1, true, true));
  assert.deepEqual([surely(none).ok, surely(none).basis, surely(none).side, surely(none).inBand], [null, "none", null, true]);
  assert.deepEqual([surely(H.verdictOf(f(0.52), a(101, true, false))).ok, surely(H.verdictOf(f(0.52), a(101, true, false))).inBand], [null, false]);
  // a price that ended exactly where it was did not go the way the call said
  assert.deepEqual([surely(H.verdictOf(f(0.7), a(100, null, true))).ok, surely(H.verdictOf(f(0.7), a(100, null, true))).basis], [false, "direction"]);
  assert.equal(H.verdictOf(f(0.7), /** @type {any} */ (null)), null, "not checked before its time");
  assert.equal(H.verdictOf(/** @type {any} */ (null), a(100, true, true)), null);
});

test("30 Dec 2026: a stock's own correction and a reading's tilt are used only once they stand out across sessions, not across the checks of a day", () => {
  // the learning step alone, on forecasts made up for it: what the model missed is `miss` usual moves at 5 and at 15 minutes
  const learn = (/** @type {{ id: string; symbol: any; date: any; settled: boolean; sigma: number; horizons: ({ pct: number; } | null)[]; actual: ({ pct: number; } | null)[]; bias: number; tilt: number; evidence: {}; }[]} */ recs) => {
    let saved = null;
    Horizon.prototype._learnLive.call({ _usable: () => ({ W: [[0]] }), _recs: () => new Map(recs.map((/** @type {{ id: any; }} */ r) => [r.id, r])), _saveModel: (/** @type {any} */ m) => (saved = m), now: () => Date.parse("2026-12-30T10:00:00Z") });
    return /** @type {any} */ (saved).live;
  };
  let seq = 0;
  const rec = (/** @type {string} */ symbol, /** @type {string} */ date, /** @type {number} */ miss, evidence = {}) => ({ id: `r${(seq += 1)}`, symbol, date, settled: true, sigma: 0.15, horizons: [null, { pct: 0 }, null, { pct: 0 }], actual: [null, { pct: miss * 0.15 }, null, { pct: miss * 0.15 }], bias: 0, tilt: 0, evidence });
  const dates = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
  const wob = (/** @type {number} */ i) => ((i * 7919) % 13) / 13 - 0.5; // a fixed wobble, mean about zero

  // one drifting day: seventy checks all missed the same way. It used to get a correction of 0.4 (a stated lean by itself)
  const oneDay = Array.from({ length: 70 }, (_, i) => rec("DRIFT", "2026-12-29", 0.8 + wob(i)));
  const a = learn(oneDay).bias.DRIFT;
  assert.ok(Math.abs(a.t) >= 2, `by the checks alone it passes (t ${a.t})`);
  assert.deepEqual([a.bias, a.b1, a.days], [0, 0, 1], "one session is one observation: no correction");
  // five such days are still too few
  assert.equal(learn(dates(5).flatMap((d) => Array.from({ length: 30 }, (_, i) => rec("FIVE", d, 0.6 + wob(i))))).bias.FIVE.bias, 0);
  // ten sessions that each lean the same way: a correction, shrunk and capped as before
  const steady = learn(dates(10).flatMap((d, k) => Array.from({ length: 30 }, (_, i) => rec("STEADY", d, 0.5 + 0.2 * wob(k) + wob(i))))).bias.STEADY;
  assert.ok(steady.bias > 0.2 && steady.bias <= 0.4 && steady.b1 > 0.2 && steady.days === 10 && steady.tDays >= 3.5, JSON.stringify(steady));
  // ten sessions that lean one way and then the other: the checks say "biased" on some days, the sessions do not
  const mixed = learn(dates(10).flatMap((d, k) => Array.from({ length: 30 }, (_, i) => rec("MIXED", d, (k % 2 ? 0.9 : -0.6) + wob(i))))).bias.MIXED;
  assert.equal(mixed.bias, 0);

  // the news tilt: three stocks with a good mood on one drifting day (210 checks) used to give every stock with that mood +0.2 to +0.4
  const fewDays = ["A", "B", "C"].flatMap((s) => Array.from({ length: 70 }, (_, i) => rec(s, "2026-12-29", 0.5 + wob(i), { news: 0.6 })));
  const few = learn(fewDays);
  assert.equal(few.tilt.news, 0);
  assert.deepEqual([few.tiltTest.news.checks, few.tiltTest.news.stockDays, few.tiltTest.news.sessions, few.tiltTest.news.on], [210, 3, 1, false]);
  // forty stock-days over eight sessions in which the mood really is worth 0.3 of a usual move: used
  const many = dates(8).flatMap((d, k) => ["A", "B", "C", "D", "E"].flatMap((s, j) => Array.from({ length: 12 }, (_, i) => rec(s, d, 0.3 * ((k + j) % 2 ? 0.8 : -0.8) + 0.6 * wob(i + j + k), { news: (k + j) % 2 ? 0.8 : -0.8 }))));
  const real = learn(many);
  assert.ok(real.tilt.news > 0.15 && real.tilt.news <= 0.5 && real.tiltTest.news.on && real.tiltTest.news.stockDays === 40, JSON.stringify([real.tilt, real.tiltTest.news]));
  // two readings that say the same thing share the effect: fitted apart, each was given all of it
  const both = learn(many.map((r) => ({ ...r, evidence: { news: /** @type {import("./helpers/surely").With<typeof r.evidence, "news">} */ (r.evidence).news, aiLive: /** @type {import("./helpers/surely").With<typeof r.evidence, "news">} */ (r.evidence).news } })));
  assert.ok(both.tilt.news > 0.15, JSON.stringify(both.tilt));
  assert.ok(Math.abs(both.tilt.aiLive) < 0.1, `the second reading explains only what the first left over (${both.tilt.aiLive})`);
  assert.ok(both.tilt.news + both.tilt.aiLive < 0.45, "together they are not twice the effect");
});

test("30 Dec 2026: forecast prices are on the stock's own price step, and an unstudied stock's usual move leaves the overnight gap out", () => {
  // a one-paisa stock (under ₹250): a forecast of a small fall is not shown ABOVE the close (it was 187.35 against 187.34)
  const modelWith = (/** @type {number} */ mu) => ({
    W: Array.from({ length: H.T }, (_, k) => {
      const w = new Array(H.D).fill(0);
      w[0] = k < 5 ? mu : k < 8 ? 2 : -2;
      return w;
    }),
    resSd: Array.from({ length: H.T }, (_, k) => [1, 1, 1].map((v) => v * (k < 5 ? Math.sqrt(H.HORIZONS[k]) : 2))),
    z70: new Array(H.T).fill(1.04),
    slope: null,
    bandScale: 1,
  });
  const day0 = Date.parse("2026-12-28T09:15:00+05:30");
  const fc = H.forecastFrom([{ t: day0, o: 187.3, h: 187.4, l: 187.2, c: 187.34, v: 1000 }], /** @type {any} */ ({ sigma: 0.0015, day: 0.02, beta: 1, vol: /** @type {any} */ (null), prevClose: 187, closeSlot: 75 }), modelWith(-0.02), {});
  const x = surely(fc).horizons[3];
  assert.ok(x.pct < 0 && x.pUp < 0.5);
  assert.ok(x.price <= 187.34, `the price shown (${x.price}) does not contradict its own direction`);
  assert.ok(x.low < x.price && x.price < x.high);
  // a ₹2,500 stock trades in 10-paise steps: no price ends in 5 paise
  const big = H.forecastFrom([{ t: day0, o: 2528, h: 2530, l: 2526, c: 2528.6, v: 1000 }], /** @type {any} */ ({ sigma: 0.0015, day: 0.02, beta: 1, vol: /** @type {any} */ (null), prevClose: 2520, closeSlot: 75 }), modelWith(0.3), {});
  for (const h of Object.values(surely(big).horizons)) for (const p of [h.price, h.low, h.high]) assert.ok(Math.abs(p * 10 - Math.round(p * 10)) < 1e-6, `${p}`);

  // a stock outside the NIFTY 100: two stored sessions of quiet bars (0.10% each) with a 4% gap between them
  const bars = [];
  let p = 1000;
  for (const d of ["2026-12-24", "2026-12-28"]) {
    if (d === "2026-12-28") p *= 1.04;
    for (let i = 0; i < 75; i += 1) {
      const o = p;
      const c = p * (1 + (i % 2 ? 0.001 : -0.001));
      bars.push({ t: Date.parse(`${d}T09:15:00+05:30`) + i * 300000, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 1000 });
      p = c;
    }
  }
  const prof = Horizon.prototype._fallbackProfile.call({}, bars, []);
  assert.ok(Math.abs(surely(prof).sigma - 0.001) < 0.00005, `the usual 5-minute move is 0.10%: it read ${(surely(prof).sigma * 100).toFixed(3)}% (0.34% with the gap counted as a bar)`);
});

test("1 Jan 2027: the studied stocks' usual volume by slot is handed to \"volume for this time of day\"; a new model replaces it", () => {
  const S = require("../market/session");
  const shares = /** @type {any} */ (Horizon.prototype)._shares;
  try {
    shares.call({}, { profiles: { AAA: { vol: new Array(75).fill(5) }, BBB: { vol: null }, CCC: {} } });
    assert.ok(Math.abs(S.dayShare(0.4, "AAA") - (S.dayShare(0.4) + 0.4) / 2) < 1e-12);
    assert.equal(S.dayShare(0.4, "BBB"), S.dayShare(0.4));
    shares.call({}, null);
    assert.equal(S.dayShare(0.4, "AAA"), S.dayShare(0.4), "no model, no curve of its own");
  } finally {
    S.useShares(null);
  }
});
