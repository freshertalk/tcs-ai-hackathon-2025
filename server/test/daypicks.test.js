"use strict";
// Stocks of the Day (market/daypicks.js, daypicks.js). Made-up bars, quotes and history only: no broker, network, AI or timer.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const D = require("../market/daypicks");
const A = require("../market/asof");
const { DayPicks } = require("../daypicks");
const { FileDocs } = require("../docs");
const { surely } = require("./helpers/surely");

const IST = 5.5 * 3600000;
const at = (/** @type {string} */ date, /** @type {string | undefined} */ hm) => Date.parse(`${date}T${hm}:00+05:30`);

/**
 * The weekdays ending before `end`, oldest first.
 * @param {number} n
 * @param {string} end
 */
function weekdays(n, end) {
  const out = [];
  for (let t = Date.parse(`${end}T00:00:00Z`) - 86400000; out.length < n; t -= 86400000) if (![0, 6].includes(new Date(t).getUTCDay())) out.unshift(new Date(t).toISOString().slice(0, 10));
  return out;
}

/**
 * 5-minute bars of one session from `open`, drifting `drift`% a bar, with a little wobble.
 * @param {string} date
 * @param {number} open
 */
function session(date, open, { drift = 0, wobble = 0.15, vol = 50000, seed = 1, bars = 75 } = {}) {
  let s = seed * 7919;
  const rnd = () => ((s = (s * 16807) % 2147483647), s / 2147483647);
  const out = [];
  let p = open;
  for (let i = 0; i < bars; i += 1) {
    const o = p;
    p = p * (1 + (drift + (rnd() - 0.5) * wobble) / 100);
    out.push({ t: at(date, "09:15") + i * 300000, o, h: Math.max(o, p) * 1.001, l: Math.min(o, p) * 0.999, c: p, v: Math.round(vol * (0.6 + rnd())) });
  }
  return out;
}
const daily = (/** @type {any[]} */ bars) => {
  const m = new Map();
  for (const b of bars) {
    const d = D.dateOf(b.t);
    const x = m.get(d) || { t: d, o: b.o, h: b.h, l: b.l, c: b.c, v: 0 };
    x.h = Math.max(x.h, b.h);
    x.l = Math.min(x.l, b.l);
    x.c = b.c;
    x.v += b.v;
    m.set(d, x);
  }
  return [...m.values()];
};
/**
 * A stock's month of sessions: choppy, wide-ranged, liquid.
 * @param {any[]} days
 * @param {number} start
 * @param {number} seed
 */
function history(days, start, seed) {
  let p = start;
  /**
   * @type {any[]}
   */
  let out = [];
  days.forEach((/** @type {any} */ d, /** @type {number} */ i) => {
    const b = session(d, p, { drift: ((i % 3) - 1) * 0.02, wobble: 1, vol: 60000, seed: seed + i });
    out = out.concat(b);
    p = b[b.length - 1].c;
  });
  return out;
}

test("daily statistics, readings, a scored side with reasons, a plan and the level ladder — from 5-minute bars", () => {
  const days = weekdays(22, "2026-11-30");
  const past = history(days.slice(0, 21), 500, 3);
  const st = D.dayStats(daily(past));
  assert.ok(surely(st).atrPct > 1 && surely(st).turnoverCr > 50, `${surely(st).atrPct} ${surely(st).turnoverCr}`);
  // today: a strong, heavy rise from yesterday's close
  const today = session("2026-11-30", surely(st).prevClose * 1.008, { drift: 0.12, wobble: 0.08, vol: 200000, seed: 9, bars: 12 });
  const A = D.analyse(past.concat(today));
  const r = D.readAt(A, A.bars.length - 1, surely(st), { mkt: { r15: 0, fromOpen: 0 } });
  assert.ok(surely(r).mom15Pct > 0.2 && surely(surely(r).vsVwapPct) > 0 && surely(r).rsi > 55 && surely(surely(r).rvol) > 1.5);
  assert.equal(D.eligible(surely(r)).ok, true, D.eligible(surely(r)).why);
  const best = D.bestSide(surely(r), /** @type {any} */ ({ build: { kind: "long build-up", oiChangePct: 6 }, buyShare: 0.66 }));
  assert.equal(best.side, 1);
  assert.ok(best.score >= D.MIN_CALL && best.margin >= D.MIN_MARGIN, `${best.score} ${best.margin}`);
  assert.ok(best.reasons.some((x) => x.id === "openInterest") && best.reasons.some((x) => x.id === "volume"));
  // 28 Dec 2026: an open interest label that was measured and meant nothing is named and gets no points
  const luck = D.bestSide(surely(r), /** @type {any} */ ({ build: { kind: "long build-up", oiChangePct: 6, measured: { verdict: "luck", text: "No more than chance." } }, buyShare: 0.66 }));
  assert.ok(luck.score < best.score && !luck.reasons.some((x) => x.id === "openInterest"));
  assert.match(surely(luck.against.find((x) => x.id === "openInterest")).text, /not counted\. No more than chance/);
  const levels = D.levelsFor(surely(r));
  assert.ok(levels.below.length && levels.below.every((x) => x.price < surely(r).price));
  const plan = D.planFor(surely(r), best.side, levels);
  assert.ok(plan.stop < plan.entry && plan.target > plan.entry && plan.target2 > plan.target);
  assert.ok(plan.ok && plan.entry - plan.stop >= 0.34 * (surely(st).atrPct / 100) * plan.entry, "30 Dec 2026: the stop is outside the day's noise");
  assert.ok((plan.target - plan.entry) / (plan.entry - plan.stop) > 1.1, "and the target pays for the risk");
  // 1 Jan 2027: a stock whose bars all closed at one price has no usual move: a plan with the smallest stop, never a crash
  const still = D.planFor(/** @type {any} */ ({ ...surely(r), atr: 0, stats: { ...surely(st), atr: 0 }, swingLow: null, swingHigh: null }), 1, { above: [], below: [] });
  assert.ok(still.stop < still.entry && still.target > still.entry);
  assert.equal(D.vector(surely(r), best.side).length, D.FEATURES.length);
  // a quiet stock is left out, with why
  assert.match(D.eligible(/** @type {any} */ ({ ...r, stats: { ...st, atrPct: 0.5 } })).why, /quiet/);
});

test("what happened after a call: the stop first when a bar holds both, the 3:10 exit, costs, and 5 and 15 minutes later", () => {
  const t0 = at("2026-11-30", "10:00");
  const bar = (/** @type {number} */ i, /** @type {number} */ o, /** @type {number} */ h, /** @type {number} */ l, /** @type {number} */ c) => ({ t: t0 + i * 60000, o, h, l, c });
  const call = { side: 1, entry: 100, stop: 99, target: 101.5, at: t0 };
  let o = D.outcome([bar(0, 100, 100.4, 99.8, 100.2), bar(1, 100.2, 101.8, 98.9, 101), bar(5, 101, 101.2, 100.8, 101.1)], call, { len: 60000 });
  assert.equal(o.result, "stop");
  assert.ok(o.netR < -1, String(o.netR));
  o = D.outcome(Array.from({ length: 20 }, (_, i) => bar(i, 100 + i * 0.1, 100.15 + i * 0.1, 99.95 + i * 0.1, 100.1 + i * 0.1)), call, { len: 60000 });
  assert.equal(o.result, "target");
  assert.ok(o.netR > 1.3 && o.netR < 1.5, String(o.netR));
  assert.ok(surely(o.ret5) > 0 && surely(o.ret15) > 0);
  // a short that drifts until the exit time
  const late = at("2026-11-30", "15:05");
  o = D.outcome([{ t: late, o: 100, h: 100.2, l: 99.8, c: 99.9 }, { t: late + 300000, o: 99.9, h: 100, l: 99.7, c: 99.8 }], { side: -1, entry: 100, stop: 101, target: 98, at: late });
  assert.equal(o.result, "time");
  assert.ok(o.grossR > 0);
});

test("the learner: trains on replayed decisions, is measured on sessions it never saw, and only then may lead", () => {
  const days = weekdays(40, "2026-11-30");
  const proxy = new Map();
  const stocks = Array.from({ length: 8 }, (_, k) => history(days, 300 + 50 * k, 20 + k * 11));
  for (const bars of stocks) D.addToMarket(proxy, D.analyse(bars));
  /**
   * @type {any[]}
   */
  let samples = [];
  stocks.forEach((bars, k) => (samples = samples.concat(D.replayStock(`S${k}`, bars, proxy, { minScore: 0 }))));
  assert.ok(samples.length > 50, String(samples.length));
  assert.ok(samples.every((s) => s.x.length === D.FEATURES.length && (s.win === 0 || s.win === 1)));
  const st = D.fitStart(samples);
  for (let e = 0; e < 40; e += 1) D.fitEpoch(st);
  const model = D.fitModel(st);
  const p = D.predict(model, samples[0].x);
  assert.ok(surely(p) > 0 && surely(p) < 1);
  const ev = D.evaluate(model, samples);
  assert.ok(ev.all.n === samples.length && typeof ev.proven === "boolean" && ev.calibration.length > 0);
  assert.equal(D.byBand(samples).length, D.BANDS.length);
});

/* ----------------------------------------------------------------- the service, on a fake market */
function fake() {
  const today = "2026-11-30";
  const days = weekdays(22, today);
  const uni = ["ALPHA", "BETA", "GAMMA", "DELTA"];
  const hist = /** @type {Record<string, any>} */ ({});
  uni.forEach((s, k) => (hist[s] = history(days.slice(-21), 200 + k * 150, 5 + k * 13)));
  // today up to 10:30: ALPHA runs up on heavy volume, BETA runs down, the rest are quiet
  const todayBars = /** @type {Record<string, any>} */ ({});
  uni.forEach((s, k) => {
    const last = hist[s][hist[s].length - 1].c;
    const drift = s === "ALPHA" ? 0.14 : s === "BETA" ? -0.14 : 0;
    todayBars[s] = session(today, last * (s === "ALPHA" ? 1.006 : s === "BETA" ? 0.994 : 1), { drift, wobble: drift ? 0.08 : 0.04, vol: drift ? 220000 : 20000, seed: 40 + k, bars: 15 });
  });
  let clock = at(today, "10:30") + 30000;
  const quoteOf = (/** @type {string | number} */ s) => {
    const bars = todayBars[s].filter((/** @type {{ t: number; }} */ b) => b.t + 300000 <= clock);
    const last = bars[bars.length - 1];
    const prev = hist[s][hist[s].length - 1].c;
    return { last: last.c, open: bars[0].o, high: Math.max(...bars.map((/** @type {{ h: any; }} */ b) => b.h)), low: Math.min(...bars.map((/** @type {{ l: any; }} */ b) => b.l)), prevClose: prev, volume: bars.reduce((/** @type {any} */ a, /** @type {{ v: any; }} */ b) => a + b.v, 0), avgPrice: last.c, buyQty: 600, sellQty: 400, changePct: (last.c / prev - 1) * 100, upperCircuit: prev * 1.2, lowerCircuit: prev * 0.8 };
  };
  const market = {
    mode: () => "kite",
    _instrument: async (/** @type {any} */ s) => ({ t: s }),
    _call: async (/** @type {(arg0: { quotes: (keys: any) => Promise<{ [k: string]: any; }>; historical: (token: any, interval: any) => Promise<any>; }) => any} */ fn) =>
      fn({
        quotes: async (/** @type {string[]} */ keys) => Object.fromEntries(keys.filter((/** @type {string} */ k) => k !== "NSE:NIFTY 50" && k !== "BSE:SENSEX").map((/** @type {any} */ k) => [k, quoteOf(/** @type {any} */ (k.slice(4)))])),
        historical: async (/** @type {string | number} */ token, /** @type {string} */ interval) => (interval === "day" ? daily(hist[token]) : hist[token].concat(todayBars[token]).map((/** @type {{ t: number; }} */ b) => ({ ...b, t: new Date(b.t + IST).toISOString().slice(0, 19) + "+0530" }))),
      }),
    minuteBarsBetween: async (/** @type {string} */ s, /** @type {number} */ from, /** @type {number} */ to) => {
      // a made-up 1-minute path: ALPHA keeps rising, BETA keeps falling
      const out = [];
      let p = todayBars[s][14].c;
      const step = s === "BETA" ? -0.06 : 0.06;
      for (let t = at(today, "10:31"); t < to; t += 60000) {
        const o = p;
        p = o * (1 + step / 100);
        out.push({ t, o, h: Math.max(o, p), l: Math.min(o, p), c: p, v: 1000 });
      }
      return out.filter((b) => b.t >= from);
    },
  };
  return { market, uni, todayBars, set: (/** @type {any} */ hm) => (clock = at(today, hm)), now: () => clock };
}

test("the service: morning history, the minute tape, the scan's list with plans and forecasts, each call recorded once, then settled", async () => {
  const f = fake();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-"));
  const docs = new FileDocs(dir);
  const consensus = { view: async () => ({ horizons: [{ key: "5", minutesAhead: 5, price: 1, pUp: 0.6, lean: "up", tier: "clear" }, { key: "15", minutesAhead: 15, price: 1, pUp: 0.4, lean: "down", tier: "slight" }] }) };
  const setup = { forStock: (/** @type {string} */ s) => ({ live: s === "ALPHA" ? { kind: "long build-up", oiChangePct: 5 } : null, banned: s === "BETA", highDelivery: null }) };
  const svc = new DayPicks(/** @type {any} */ ({ market: f.market, docs, universe: () => f.uni, setup, consensus, now: f.now, gapMs: 0, log: { log() {}, error() {} } }));
  await svc.prepare();
  assert.equal(svc.statsReady(), true);
  await svc.sample();
  const snap = await svc.scan();
  assert.ok(surely(snap).list.length >= 2, JSON.stringify(surely(snap).watch));
  const alpha = surely(snap).list.find((/** @type {{ symbol: string; }} */ x) => x.symbol === "ALPHA");
  const beta = surely(snap).list.find((/** @type {{ symbol: string; }} */ x) => x.symbol === "BETA");
  assert.equal(surely(alpha).side, "long");
  assert.equal(surely(beta).side, "short");
  assert.equal(surely(surely(surely(alpha).forecast).h15).lean, "down");
  assert.equal(surely(alpha).data.build.kind, "long build-up");
  assert.ok(surely(surely(beta).against).some((/** @type {{ id: string; }} */ x) => x.id === "ban"));
  assert.equal(surely(snap).list.some((/** @type {{ symbol: string; }} */ x) => x.symbol === "GAMMA"), false, "a quiet stock is not listed");
  assert.equal("x" in surely(alpha), false, "the model's inputs stay on the server");
  // one call per stock and side, recorded once
  const n = svc.calls().length;
  assert.ok(n >= 2);
  svc.scanAt = 0;
  await svc.scan();
  assert.equal(svc.calls().length, n);
  // the price follows the open calls (provisional)
  f.set("10:40");
  await svc.sample();
  svc.track();
  assert.ok(svc.calls().every((c) => c.live && typeof c.live.r === "number"));
  // after the close: each call settled on 1-minute bars, the forecast checked
  f.set("15:40");
  // 1 Jan 2027: settled at the stock's own round trip, as it was planned: a wide spread is not judged at the usual one
  const COSTS = require("../market/costs");
  const real = D.outcome;
  const costs = /** @type {Record<string, any>} */ ({});
  D.outcome = (bars, call, opts) => ((costs[call.side] = surely(opts).costPct), real(bars, call, opts));
  COSTS.useSpreads({ ALPHA: [30, 12, 14] });
  try {
    assert.equal(await svc.settle(), n);
  } finally {
    D.outcome = real;
    COSTS.useSpreads(null);
  }
  assert.ok(costs[1] > costs[-1] && costs[-1] === COSTS.roundTripPct(), JSON.stringify(costs));
  const done = svc.calls();
  assert.ok(done.every((c) => c.outcome && ["target", "stop", "time"].includes(c.outcome.result)));
  const a = done.find((c) => c.symbol === "ALPHA");
  assert.equal(a.outcome.win, true);
  assert.equal(a.outcome.fc5, true, "the 5-minute forecast said up and it went up");
  assert.equal(a.outcome.fc15, false, "the 15-minute forecast said down and it went up");
  const v = svc.view();
  assert.equal(v.record.total.n, n);
  assert.equal(v.calls.length, n);
  assert.deepEqual([v.record.longs.word, v.record.shorts.word], ["early", "early"], "one session proves nothing");
  assert.ok(v.snap.list.every((/** @type {{ watch: boolean; }} */ x) => x.watch === false));
  // 30 Dec 2026: longs that have lost beyond chance stand after the shorts, to watch only; the calls go on being recorded
  svc._settled = () => weekdays(16, "2026-11-28").flatMap((date, i) => Array.from({ length: 6 }, (_, k) => ({ id: `${date}${k}`, date, symbol: "OLD", side: k < 4 ? 1 : -1, score: 80, outcome: { result: "stop", netR: k < 4 ? -0.4 - (i % 3) * 0.1 : i % 2 ? 0.6 : -0.5, win: false } })));
  const w = svc.view();
  assert.deepEqual([w.record.longs.word, w.record.longs.days, w.record.longs.n], ["loses", 16, 64]);
  // 2 Jan 2027: a side with a call on four days in five is judged on all its sessions; the last twenty hold sixteen of them
  const kept = svc._settled;
  svc._settled = () => weekdays(40, "2026-10-26").flatMap((date, i) => (i % 5 ? [{ id: `L${date}`, date, symbol: "OLD", side: 1, score: 80, outcome: { result: "stop", netR: -0.4 - (i % 3) * 0.1 } }] : [{ id: `S${date}`, date, symbol: "OLD", side: -1, score: 80, outcome: { result: "stop", netR: 0.2 } }]));
  assert.equal(svc.record().longs.days, 16);
  assert.deepEqual([svc.sides().long.days, svc.sides().long.proof, svc.sides().short.proof], [32, "losing", "not proven"]);
  svc._settled = kept;
  assert.deepEqual(w.snap.list.map((/** @type {{ side: any; watch: any; rank: any; }} */ x) => [x.side, x.watch, x.rank]), w.snap.list.map((/** @type {{ side: string; }} */ x, /** @type {number} */ i) => [i < w.snap.list.filter((/** @type {{ side: string; }} */ y) => y.side === "short").length ? "short" : "long", x.side === "long", i + 1]));
  assert.ok(svc.brief().picks.find((/** @type {{ symbol: string; }} */ x) => x.symbol === "ALPHA").watchOnly);
  assert.equal("watchOnly" in svc.brief().picks.find((/** @type {{ symbol: string; }} */ x) => x.symbol === "BETA"), false);
  assert.ok(v.snap.list.find((/** @type {{ symbol: string; }} */ x) => x.symbol === "ALPHA").record.n === 1);
  const b = svc.brief();
  assert.ok(b.picks.length >= 2 && b.callsToday.length === n);
  assert.equal("noTrade" in b, false);
  // 2 Jan 2027: while the evening's measure is falling the whole list is to watch, in words, and its calls go on being recorded
  svc.holdOf = () => ({ text: "No trade: it fell." });
  assert.equal(/** @type {{ text: string }} */ (svc.view().hold).text, "No trade: it fell.");
  assert.ok(svc.view().snap.list.every((/** @type {{ watch: boolean }} */ x) => x.watch));
  assert.equal(svc.view().calls.length, n);
  assert.equal(svc.brief().noTrade, "No trade: it fell.");
  svc.holdOf = () => null;
  assert.ok(svc.view().snap.list.some((/** @type {{ watch: boolean }} */ x) => !x.watch));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a stock under the exchange's surveillance is not listed; one with a call earlier today is still read (30 Dec 2026)", async () => {
  const f = fake();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-"));
  const svc = new DayPicks(/** @type {any} */ ({ market: f.market, docs: new FileDocs(dir), universe: () => f.uni, now: f.now, gapMs: 0, log: { log() {}, error() {} } }));
  svc.flagOf = (s) => (s === "ALPHA" ? { text: "On NSE's surveillance list ASM." } : null);
  await svc.prepare();
  await svc.sample();
  const snap = await svc.scan();
  assert.ok(surely(snap).list.some((/** @type {{ symbol: string; }} */ x) => x.symbol === "BETA"));
  assert.ok(![...surely(snap).list, ...surely(snap).watch].some((x) => x.symbol === "ALPHA"));
  // the list came out after its call was made
  svc.flagOf = null;
  await svc.scan();
  assert.ok(svc.calls().some((c) => c.symbol === "ALPHA"));
  svc.flagOf = (s) => (s === "ALPHA" ? { text: "On NSE's surveillance list ASM." } : null);
  const later = await svc.scan();
  assert.equal(surely(later).counts.read, surely(snap).counts.read + 1);
  assert.ok(!surely(later).list.some((/** @type {{ symbol: string; }} */ x) => x.symbol === "ALPHA"));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("without the stored history there is nothing to train on: a plain refusal", async () => {
  const svc = new DayPicks(/** @type {any} */ ({ market: { mode: () => "kite" }, docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-"))), universe: () => [], now: () => at("2026-11-30", "16:00") }));
  await assert.rejects(svc.train(), /no stored history/);
});

test("training through the service: the year is replayed, the newest quarter kept unseen, the model and its measured bands saved", async () => {
  const days = weekdays(60, "2026-11-30");
  const store = /** @type {Record<string, any>} */ ({});
  const symbols = Array.from({ length: 16 }, (_, k) => `T${k}`);
  symbols.forEach((s, k) => (store[s] = history(days, 120 + 40 * k, 100 + k * 7)));
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-")));
  const svc = new DayPicks(/** @type {any} */ ({ market: { mode: () => "kite" }, docs, history: () => ({ bars: (/** @type {string | number} */ s) => store[s], record: (/** @type {string | number} */ s) => (store[s] ? { id: s } : null) }), historySymbols: () => symbols, now: () => at("2026-11-30", "16:00"), log: { log() {}, error() {} } }));
  const out = await svc.train({ trigger: "you asked" });
  assert.ok(/** @type {import("./helpers/surely").Having<typeof out, "samples">} */ (out).samples >= 500, String(/** @type {import("./helpers/surely").Having<typeof out, "samples">} */ (out).samples));
  const m = svc.model();
  assert.equal(m.stocks, 16);
  assert.ok(m.testFrom > m.from && m.testFrom <= m.to);
  assert.equal(m.model.coef.length, D.FEATURES.length);
  assert.equal(typeof m.proven, "boolean");
  assert.equal(m.bands.length, D.BANDS.length);
  const v = svc.view();
  assert.equal(v.model.samples, m.samples);
  assert.equal("model" in v.model, false, "the weights stay on the server");
});

test("the AI review reads only the listed stocks; the route needs a signed-in admin", async (t) => {
  const { PageReview } = require("../page-review");
  const docs = { read: (/** @type {any} */ k, /** @type {any} */ d) => d, write() {} };
  let read = "";
  const ai = { _provider: () => "nvidia", _key: (/** @type {string} */ p) => (p === "nvidia" ? "k" : ""), modelsFor: () => [{ id: "nvidia-a" }], _modelOf: () => "nvidia-a", validModel: () => true, _settings: () => ({}), engine: { client: (/** @type {{ model: any; }} */ cfg, /** @type {{ feature: any; }} */ meta) => ({ ask: async (/** @type {{ user: string; }} */ req) => ((read = req.user), { data: { summary: meta.feature }, model: cfg.model }) }) } };
  const daypicks = { brief: () => ({ picks: [{ symbol: "ALPHA", side: "long" }], watchBeforeOpen: [] }) };
  const pr = new PageReview(/** @type {any} */ ({ docs, ai, market: {}, daypicks, now: () => at("2026-11-30", "10:00") }));
  const r = await pr.analyse("daypicks");
  assert.equal(surely(r.review).summary, "review-daypicks");
  assert.match(read, /ALPHA/);
  const empty = new PageReview(/** @type {any} */ ({ docs, ai, market: {}, daypicks: { brief: () => (/** @type {any} */ ({ picks: [] })) }, now: () => at("2026-11-30", "08:00") }));
  await assert.rejects(empty.analyse("daypicks"), /No stock is listed yet/);

  const http = require("node:http");
  const { createApp } = require("../app");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-app-"));
  const made = createApp({ dataDir: dir, buildDir: dir, env: {}, alertWatch: false, socialWatch: false, holidayFetch: async () => { throw new Error("no network in tests"); } });
  const server = await new Promise((res) => {
    const s = made.app.listen(0, "127.0.0.1", () => res(s));
  });
  t.after(() => new Promise((res) => server.close(res)));
  const status = await new Promise((res, rej) => http.get({ host: "127.0.0.1", port: server.address().port, path: "/api/admin/daypicks" }, (x) => (x.resume(), res(x.statusCode))).on("error", rej));
  assert.equal(status, 401);
});

test("an earlier session's list never passes as today's; the review is made afresh when today's list appears", async () => {
  const { PageReview } = require("../page-review");
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-")));
  let clock = at("2026-12-01", "09:16");
  const svc = new DayPicks(/** @type {any} */ ({ market: { mode: () => "kite" }, docs, universe: () => [], now: () => clock }));
  docs.write("daypicks/latest.json", { date: "2026-11-30", at: "2026-11-30T09:00:00Z", list: [{ symbol: "OLD", side: "long", data: {}, plan: {}, reasons: [], against: [] }], counts: {} });
  assert.equal(svc.view().stale, true);
  assert.deepEqual(svc.brief().picks, [], "yesterday's picks are not today's");
  assert.equal(svc.stage(), "watch");
  const pr = new PageReview(/** @type {any} */ ({ docs, ai: {}, market: {}, daypicks: svc, now: () => clock }));
  const before = pr._key("daypicks", "", "");
  docs.write("daypicks/latest.json", { date: "2026-12-01", at: "2026-12-01T04:00:00Z", list: [{ symbol: "NEW", side: "long", data: {}, plan: {}, reasons: [], against: [] }], counts: {} });
  assert.equal(svc.stage(), "list");
  assert.notEqual(pr._key("daypicks", "", ""), before);
  assert.deepEqual(svc.brief().picks.map((/** @type {{ symbol: any; }} */ x) => x.symbol), ["NEW"]);
});

test("8 Dec 2026: the NIFTY 500 challenger is learned beside the NIFTY 100 model and used only when it does at least as well", async (t) => {
  const days = weekdays(60, "2026-11-30");
  const store = /** @type {Record<string, any>} */ ({});
  const symbols = Array.from({ length: 16 }, (_, k) => `T${k}`);
  symbols.forEach((s, k) => (store[s] = history(days, 120 + 40 * k, 100 + k * 7)));
  const wideStore = /** @type {Record<string, any>} */ ({});
  const others = Array.from({ length: 18 }, (_, k) => `W${k}`);
  others.forEach((s, k) => (wideStore[s] = history(days, 300 + 25 * k, 400 + k * 11)));
  let reads = 0;
  const shelf = { own: () => [...others, "T0"], bars: async (/** @type {string | number} */ s) => (reads++, wideStore[s] || store[s] || []) };
  const make = (/** @type {(...args: any[]) => any | null} */ wide, extra = {}) =>
    new DayPicks(/** @type {any} */ ({ market: { mode: () => "kite" }, docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-"))), history: () => ({ bars: (/** @type {string | number} */ s) => store[s], record: (/** @type {string | number} */ s) => (store[s] ? { id: s } : null) }), historySymbols: () => symbols, wide, now: () => at("2026-11-30", "16:00"), log: { log() {}, error() {} }, ...extra }));

  // no shelf: exactly the model of before (no "wide" note)
  const plain = make(/** @type {any} */ (null));
  await plain.train({ trigger: "you asked" });
  assert.equal("wide" in plain.model(), false);
  assert.equal(plain.model().stocks, 16);

  // the challenger's verdict decides; the NIFTY 100's own stocks are not read twice
  const real = D.evaluate;
  t.after(() => (D.evaluate = real));
  const fixed = (/** @type {number} */ avgR) => ({ topModel: { n: 200, avgR }, topRules: { n: 200, avgR: 0 }, all: { n: 900 }, calibration: [], proven: avgR > 0.03 });
  let calls = 0;
  D.evaluate = /** @type {any} */ ((/** @type {any} */ m, /** @type {any} */ test) => (++calls === 1 ? real(m, test) : calls === 2 ? fixed(0.05) : fixed(0.02)));
  const worse = make(() => shelf);
  await worse.train({ trigger: "you asked" });
  const w = worse.model();
  assert.equal(w.wide.used, false);
  assert.match(w.wide.why, /did not do as well/);
  assert.equal(w.stocks, 16, "the NIFTY 100 model stays");
  assert.ok(w.wide.stocks === 18 && w.wide.samples >= 500, JSON.stringify(w.wide));
  assert.equal(reads, 18);

  calls = 0;
  D.evaluate = /** @type {any} */ ((/** @type {any} */ m, /** @type {any} */ test) => (++calls === 1 ? real(m, test) : calls === 2 ? fixed(0.02) : fixed(0.05)));
  const better = make(() => shelf);
  await better.train({ trigger: "you asked" });
  const b = better.model();
  assert.equal(b.wide.used, true);
  assert.match(b.wide.why, /at least as well/);
  assert.equal(b.stocks, 34);
  assert.equal(b.proven, true);
  assert.equal(b.evaluation.topModel.avgR, 0.05);
  assert.equal(b.model.coef.length, D.FEATURES.length);
  assert.equal(b.wide.narrow.topModel.avgR, 0.02);

  // too many decisions: thinned evenly, and the same way every time
  D.evaluate = real;
  const thin = make(() => shelf, { wideMax: 300 });
  await thin.train({ trigger: "you asked" });
  const th = thin.model();
  const n1 = th.wide.samples;
  assert.ok(th.wide.used ? th.wide.thin > 1 : true);
  const thin2 = make(() => shelf, { wideMax: 300 });
  await thin2.train({ trigger: "you asked" });
  assert.equal(thin2.model().wide.samples, n1);
  assert.ok(n1 < w.wide.samples, `${n1} < ${w.wide.samples}`);
});

test("31 Dec 2026: a past day teaches only through the stocks that counted that day, also those that have left the list since", async () => {
  const days = weekdays(60, "2026-11-30");
  const cut = days[40];
  const store = /** @type {Record<string, any>} */ ({});
  const symbols = Array.from({ length: 16 }, (_, k) => `T${k}`);
  symbols.forEach((s, k) => (store[s] = history(days, 120 + 40 * k, 100 + k * 7)));
  const gone = Object.fromEntries(["OLD1", "OLD2"].map((s, k) => [s, history(days, 300 + 25 * k, 400 + k * 11)]));
  // T0 joined on `cut`, when OLD1 left; OLD2 never counted
  const view = A.asOf({ dated: [{ from: days[0], symbols: [...symbols.slice(1), "OLD1"] }, { from: cut, symbols }] });
  /**
   * @type {any[]}
   */
  const learnt = [];
  const real = D.fitStart;
  D.fitStart = (rows, ...a) => (learnt.push(rows), real(rows, ...a));
  try {
    const svc = new DayPicks(/** @type {any} */ ({ market: { mode: () => "kite" }, docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-"))), history: () => ({ bars: (/** @type {string | number} */ s) => store[s], record: (/** @type {string | number} */ s) => (store[s] ? { id: s } : null) }), historySymbols: () => symbols, wide: () => ({ own: () => ["OLD1", "OLD2"], bars: async (/** @type {string | number} */ s) => gone[s] || [] }), now: () => at("2026-11-30", "16:00"), log: { log() {}, error() {} } }));
    svc.members = { ready: async () => view };
    await svc.train({ trigger: "you asked" });
    const all = learnt[1]; // the second fit is the one on every session
    const of = (/** @type {string} */ s) => all.filter((/** @type {{ symbol: any; }} */ x) => x.symbol === s).map((/** @type {{ date: any; }} */ x) => x.date);
    assert.ok(of("T0").length > 0 && of("T0").every((/** @type {string} */ d) => d >= cut), "a stock that joined later teaches nothing before");
    assert.ok(of("OLD1").length > 0 && of("OLD1").every((/** @type {string} */ d) => d < cut), "one that left still teaches from its own days");
    assert.equal(of("OLD2").length, 0);
    const m = svc.model();
    assert.equal(m.stocks, 17);
    assert.equal(m.peopled.past, 1);
    assert.match(svc.view().model.peopled.text, /in the index that day/);
  } finally {
    D.fitStart = real;
  }
});

test("8 Dec 2026: the scan's ranking cut to each stock group; the page and the brief show the chosen group", async () => {
  const f = fake();
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-")));
  const groups = () => [
    { id: "nifty500", name: "NIFTY 500", group: "Broad market indices", symbols: f.uni },
    { id: "grpbeta", name: "GROUP BETA", group: "Sectoral indices", symbols: ["BETA", "GAMMA", "DELTA"] },
    { id: "grpnone", name: "GROUP NONE", group: "Sectoral indices", symbols: ["GAMMA", "DELTA"] },
  ];
  const svc = new DayPicks(/** @type {any} */ ({ market: f.market, docs, universe: () => f.uni, now: f.now, gapMs: 0, groups, log: { log() {}, error() {} } }));
  await svc.prepare();
  await svc.sample();
  const snap = await svc.scan();
  assert.ok(/** @type {import("./helpers/surely").With<NonNullable<typeof snap>, "groups">} */ (surely(snap)).groups && /** @type {any} */ (snap).groups.grpbeta && /** @type {any} */ (snap).groups.grpnone);
  assert.deepEqual(/** @type {any} */ (snap).groups.grpbeta.list, ["BETA"]);
  assert.deepEqual(/** @type {any} */ (snap).groups.grpnone.list, [], "a group whose stocks are quiet has an empty list, honestly");
  const v = svc.view({ group: "grpbeta" });
  assert.equal(v.group.chosen, "grpbeta");
  assert.deepEqual(v.snap.list.map((/** @type {{ symbol: any; rank: any; }} */ x) => [x.symbol, x.rank]), [["BETA", 1]]);
  assert.equal(v.snap.group.name, "GROUP BETA");
  assert.ok(surely(v.group.choices.find((c) => c.id === "nifty500")).default);
  assert.ok(surely(v.group.choices.find((c) => c.id === "grpbeta")).ready);
  assert.ok(svc.view().snap.list.length >= 2, "no group: the full list as before");
  assert.ok(svc.view().snap.list.some((/** @type {{ symbol: string; }} */ x) => x.symbol === "ALPHA"));
  const b = svc.brief({ group: "grpbeta" });
  assert.deepEqual(b.picks.map((/** @type {{ symbol: any; }} */ p) => p.symbol), ["BETA"]);
  const odd = svc.view({ group: "nosuchgroup" });
  assert.equal(odd.group.chosen, "nifty500");
});

test("8 Dec 2026: the morning's daily statistics come from the stored daily bars, even before Zerodha connects", async () => {
  const f = fake();
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-")));
  let mode = "off";
  const market = { ...f.market, mode: () => mode };
  // the stored NIFTY 500 daily bars, as daily500.days(sym) gives them ({ date, o, h, l, c, v }), up to the session before
  const stored = {};
  let asked = 0;
  const realCall = f.market._call;
  market._call = async (fn) => (asked += 1, realCall(fn));
  for (const s of f.uni) {
    /**
     * @type {any[]}
     */
    let out = [];
    await realCall(async (/** @type {{ historical: (arg0: string, arg1: string) => any[] | PromiseLike<any[]>; }} */ k) => (out = await k.historical(s, "day")));
    stored[/** @type {keyof typeof stored} */ (s)] = out.map((d) => ({ date: String(d.t).slice(0, 10), o: d.o, h: d.h, l: d.l, c: d.c, v: d.v }));
  }
  stored.GAMMA = /** @type {any} */ (stored).GAMMA.slice(0, -3); // a stock whose stored bars stop short is asked of Zerodha
  const svc = new DayPicks(/** @type {any} */ ({ market, docs, universe: () => f.uni, now: f.now, gapMs: 0, storedDaily: (/** @type {string | number} */ s) => stored[/** @type {keyof typeof stored} */ (s)], log: { log() {}, error() {} } }));
  const doc = await svc.prepare();
  assert.equal(asked, 0, "nothing was asked of Zerodha");
  assert.equal(doc.fromStore, 3);
  assert.equal(doc.complete, false, "GAMMA still needs Zerodha");
  assert.ok(doc.map.ALPHA && doc.map.ALPHA.prevClose > 0);
  // the same statistics as from Zerodha's own daily bars
  const kiteSvc = new DayPicks(/** @type {any} */ ({ market: f.market, docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-"))), universe: () => f.uni, now: f.now, gapMs: 0, log: { log() {}, error() {} } }));
  const kd = await kiteSvc.prepare();
  assert.equal(doc.map.ALPHA.prevClose, kd.map.ALPHA.prevClose);
  assert.equal(doc.map.ALPHA.atrPct, kd.map.ALPHA.atrPct);
  // once Zerodha connects, the rest is asked
  mode = "kite";
  svc._busy.clear();
  const done = await svc.prepare();
  assert.equal(done.complete, true);
  assert.ok(done.map.GAMMA);
  // without stored bars and without Zerodha: the plain refusal as before
  const none = new DayPicks(/** @type {any} */ ({ market: { mode: () => "off" }, docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-"))), universe: () => f.uni, now: f.now, log: { log() {}, error() {} } }));
  await assert.rejects(none.prepare(), { code: "not_connected" });
});

test("28 Dec 2026: the model leads only when its lead is beyond luck over whole sessions; reasons are re-weighed by the same rule", () => {
  const d = D.FEATURES.length;
  const model = /** @type {any} */ ({ coef: Array.from({ length: d }, (_, j) => (j ? 0 : 1)), b0: 0, mean: Array(d).fill(0), sd: Array(d).fill(1) });
  // each day four picks: the model ranks by x[0], the rules by score; `edge(day)` is what the model's three earn over the rules' three
  const make = (/** @type {number} */ n, /** @type {(...args: any[]) => any} */ edge) => {
    const out = [];
    for (let day = 0; day < n; day += 1)
      for (let slot = 0; slot < 4; slot += 1)
        for (let k = 0; k < 6; k += 1) out.push({ date: `d${String(day).padStart(3, "0")}`, slot, side: 1, x: Array.from({ length: d }, (_, j) => (j ? 0 : k)), score: 80 - k, netR: k >= 3 ? edge(day) : 0, win: 1, ret5: 1, ret15: 1, result: "time" });
    return out;
  };
  const steady = D.evaluate(model, make(40, (/** @type {number} */ day) => 0.1 + (day % 2 ? 0.05 : -0.05)));
  assert.equal(steady.proven, true);
  assert.equal(steady.lead.days, 40);
  const oneDay = D.evaluate(model, make(40, (/** @type {number} */ day) => (day === 7 ? 4 : 0)));
  assert.ok(oneDay.topModel.n >= 100 && surely(oneDay.topModel.avgR) > surely(oneDay.topRules.avgR) + 0.03, "the old rule took one lucky day as proof");
  assert.equal(oneDay.proven, false);
  assert.equal(D.evaluate(model, make(20, () => 0.1)).proven, false, "twenty sessions are too few");

  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-")));
  const dp = new DayPicks(/** @type {any} */ ({ market: { mode: () => "kite" }, docs, history: () => null, historySymbols: () => [], now: () => at("2026-12-28", "16:00"), log: { log() {}, error() {} } }));
  docs.write("daypicks/model.json", { model, proven: true });
  assert.equal(dp.model().proven, false, "judged by the older rule: not proven until learned again");
  docs.write("daypicks/model.json", { model, proven: true, proof: D.PROOF });
  assert.equal(dp.model().proven, true);
  const call = (/** @type {string} */ date, /** @type {string[]} */ tags, /** @type {number} */ netR) => ({ date, tags, outcome: { netR } });
  const days = weekdays(20, "2026-12-28");
  dp._settled = () => days.flatMap((date, i) => [call(date, ["steady"], 0.5 + (i % 2) * 0.1), call(date, ["steady"], 0.5), call(date, ["plain"], 0), call(date, ["plain"], -0.1)]).concat(Array.from({ length: 30 }, () => call(days[0], ["lucky"], 1.5)));
  const f = dp._learnFactors();
  assert.equal("lucky" in f, false, "thirty calls of one day are one day");
  assert.ok(f.plain < 1);
});

test("30 Dec 2026: a side's record is judged by whole sessions: one bad day is not a habit, a small steady loss is", () => {
  const days = weekdays(16, "2026-12-28");
  const calls = (/** @type {(...args: any[]) => any} */ f) => days.flatMap((date, i) => Array.from({ length: 10 }, (_, k) => ({ date, netR: f(i, k), win: f(i, k) > 0, result: "time" })));
  const oneDay = D.sideRecord(/** @type {any} */ (calls((/** @type {number} */ i, /** @type {number} */ k) => (i === 3 ? -5 : k % 2 ? 0.2 : -0.1))));
  assert.ok(surely(oneDay.avgR) < -0.2);
  assert.equal(oneDay.word, "unproven", "ten calls of one morning are one piece of evidence");
  const steady = D.sideRecord(/** @type {any} */ (calls((/** @type {number} */ i, /** @type {number} */ k) => (k % 2 ? 0.8 : -1.1) + (i % 2 ? 0.05 : -0.05))));
  assert.equal(steady.word, "loses");
  assert.ok(surely(steady.t) < -2 && steady.days === 16);
  // earning needs more: twenty sessions, three times its own error
  assert.equal(D.sideRecord(/** @type {any} */ (calls(() => 0.3).map((c, i) => ({ ...c, netR: 0.3 + (i % 3) * 0.1 })))).word, "unproven");
  assert.equal(D.sideRecord([]).word, "early");
});

test("what the calls made beyond the market: NIFTY's own move over the same minutes is taken out, and whole sessions are counted", async () => {
  const t0 = Date.parse("2026-12-28T10:00:00+05:30");
  const bars = Array.from({ length: 12 }, (_, i) => ({ t: t0 + i * 300000, o: 100 + i, h: 101 + i, l: 100 + i, c: 101 + i, v: 0 }));
  assert.equal(D.marketOver(bars, t0, 30), 6, "six bars of one point from 100");
  assert.equal(D.marketOver(bars, t0 + 150000, 2), 0.498, "half a bar in");
  assert.equal(D.marketOver(bars, t0, 90), null, "the bars end before the call did");
  assert.equal(D.marketOver(bars, t0 - 86400000, 30), null);
  assert.equal(D.marketOver([], t0, 30), null);
  // a long that rose less than the market chose badly; a short in a rising market that lost less than it chose well
  const list = ["2026-12-28", "2026-12-29"].flatMap((date) => [{ date, side: 1, movePct: 0.4, market: 0.6 }, { date, side: -1, movePct: 0.2, market: 0.6 }, { date, side: 1, movePct: 1, market: undefined }]);
  assert.deepEqual(D.beyondMarket(/** @type {any} */ (list)), { n: 4, days: 2, avgPct: 0.1, beatPct: 50, t: null });
  assert.equal(D.beyondMarket([]).n, 0);
  // the service adds it once NIFTY's bars are stored, and looks again only a quarter of an hour later
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dpb-")));
  let clock = t0 + 6 * 3600000;
  let reads = 0;
  const svc = new DayPicks(/** @type {any} */ ({ market: {}, docs, now: () => clock, gapMs: 0, log: { log() {}, error() {} } }));
  docs.putItems("daypick_calls", [{ id: "a", date: "2026-12-28", symbol: "A", side: 1, at: t0, entry: 200, stop: 198, target: 210, score: 60, outcome: { result: "time", exit: 214, netR: 6, win: true, minutes: 30 } }]);
  svc.indexBars = async () => ((reads += 1), reads === 1 ? [] : bars);
  assert.equal(await svc.besideMarket(), 0);
  assert.equal(await svc.besideMarket(), 0);
  assert.equal(reads, 1);
  clock += 16 * 60000;
  assert.equal(await svc.besideMarket(), 1);
  assert.deepEqual(svc.record().beyond, { n: 1, days: 1, avgPct: 1, beatPct: 100, t: null });
});

test("31 Dec 2026: what to watch next session has the session just finished in it, or is not shown", async () => {
  const days = [];
  for (let t = Date.parse("2026-10-26T00:00:00Z"); t <= Date.parse("2026-12-18T00:00:00Z"); t += 864e5) if (![0, 6].includes(new Date(t).getUTCDay())) days.push(new Date(t).toISOString().slice(0, 10));
  let c = 1000;
  const bars = days.map((date) => {
    const o = c;
    c *= date === "2026-12-18" ? 0.88 : 1.004; // it climbs until Thursday and falls hard on Friday
    return { date, o, h: Math.max(o, c) * 1.012, l: Math.min(o, c) * 0.988, c, v: 5e6 };
  });
  let clock = at("2026-12-18", "08:20");
  let stored = "2026-12-17";
  const svc = new DayPicks(/** @type {any} */ ({ market: { mode: () => "kite" }, docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-"))), universe: () => ["AAA"], now: () => clock, gapMs: 0, storedDaily: () => bars.filter((b) => b.date <= stored), log: { log() {}, error() {} } }));
  await svc.prepare();
  assert.equal(svc.candidates()[0].side, "long", "before Friday's open");
  clock = at("2026-12-18", "15:40"); // the close is over, today's bar is not stored yet
  await svc.prepareNext();
  assert.deepEqual(svc.candidates(), []);
  assert.deepEqual(svc.asList("2026-12-21").rows, []);
  stored = "2026-12-18";
  clock = at("2026-12-18", "16:05");
  await svc.prepareNext();
  for (const when of [["2026-12-18", "16:05"], ["2026-12-20", "12:00"], ["2026-12-21", "08:05"]]) {
    clock = at(.../** @type {[string, string]} */ (when));
    const [x] = svc.candidates();
    assert.deepEqual([x.side, x.asOf], ["short", "2026-12-18"], when.join(" "));
  }
});

test("the morning's history: a stock whose first answer is lost is asked once more; when most fail, nothing is called complete (31 Dec 2026)", async () => {
  const run = async (/** @type {(...args: any[]) => any} */ fails) => {
    const f = fake();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dp-"));
    let clock = f.now();
    const svc = new DayPicks(/** @type {any} */ ({ market: f.market, docs: new FileDocs(dir), universe: () => ["ALPHA", "BETA", ...Array.from({ length: 20 }, (_, i) => `X${i}`)], now: () => clock, gapMs: 0, log: { log() {}, error() {} } }));
    const asked = /** @type {Record<string, any>} */ ({});
    const bars = Array.from({ length: 30 }, (_, i) => ({ t: new Date(Date.parse("2026-10-01T00:00:00Z") + i * 86400000).toISOString(), o: 100, h: 102, l: 98, c: 100 + (i % 3), v: 100000 }));
    svc._daily = async (s) => {
      asked[s] = (asked[s] || 0) + 1;
      if (fails(s, asked[s])) throw new Error("too many requests");
      return bars;
    };
    const doc = await svc.prepare();
    const before = Object.values(asked).reduce((a, n) => a + n, 0);
    await svc.prepare();
    const soon = Object.values(asked).reduce((a, n) => a + n, 0) - before;
    clock += 6 * 60000;
    fails = () => false;
    const later = await svc.prepare();
    fs.rmSync(dir, { recursive: true, force: true });
    return { doc, soon, later };
  };
  const once = await run((/** @type {string} */ s, /** @type {number} */ n) => s === "ALPHA" && n === 1);
  assert.equal(once.doc.complete, true);
  assert.ok(once.doc.map.ALPHA, "read at the second ask");
  const down = await run((/** @type {string} */ s) => s !== "BETA");
  assert.equal(down.doc.complete, false);
  assert.equal(down.soon, 0, "not asked again within five minutes");
  assert.ok(down.later.complete && down.later.map.ALPHA && down.later.map.X19);
});
