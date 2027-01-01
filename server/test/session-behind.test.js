"use strict";
// 31 December 2026: what learns in the evening learns the session just finished, not the one before. A session counts as over at 3:35 PM,
// its bars are downloaded from 3:45 PM: whatever started in between measured up to yesterday and counted as done. Synthetic prices.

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
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);
const B = require("../market/bench");
const M = require("../market/morning");
const H = harness(require("../market/horizon"));
const BOOST = require("../market/boost");
const { Bench, DOC } = require("../bench");
const { Horizon } = require("../horizon");
const { Consensus } = require("../consensus");
const { Morning } = require("../morning");
const { sessions } = require("../robot/history");

const quiet = { log() {}, error() {}, warn() {} };
const at = (/** @type {string} */ d, /** @type {string} */ hms) => Date.parse(`${d}T${hms}+05:30`);
const mem = () => {
  /** @type {Record<string, any>} */ const m = {};
  return { read: (/** @type {string} */ k, /** @type {any} */ d) => (k in m ? m[k] : d), write: (/** @type {string | number} */ k, /** @type {any} */ v) => (m[k] = v), items: () => [], putItems() {}, removeItems() {} };
};
/**
 * @param {number} seed
 */
function rng(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647 - 0.5;
}
const weekdays = (/** @type {string} */ from, /** @type {string} */ to) => {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 864e5) if (![0, 6].includes(new Date(t).getUTCDay())) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
const day = (/** @type {string} */ date, /** @type {number} */ c0, /** @type {any} */ r, size = 0.002) => {
  let c = c0;
  return Array.from({ length: 75 }, (_, i) => {
    const o = c;
    c = o * (1 + size * r());
    return { t: at(date, "09:15:00") + i * 300000, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 1000 };
  });
};
const Y = "2026-12-29";
const D = "2026-12-30";

test("the bench is due again when the day's bars have come after it", async () => {
  let to = Y;
  let now = at(D, "15:36:00");
  const docs = mem();
  const bench = new Bench({ docs: /** @type {any} */ (docs), history: () => /** @type {any} */ (({ status: () => (({ stocks: 100, running: false, to, fullTo: to })), bars: () => [] })), universe: () => ["AAA"], now: () => now, log: quiet });
  const done = (/** @type {any} */ extra) => docs.write(DOC, { at: new Date(now).toISOString(), version: B.VERSION, forecasts: {}, levels: {}, trend: { available: true }, ...extra });
  done({ held: Y });
  assert.equal(bench.behind(D), false, "measured today, and nothing newer is stored");
  to = D;
  now = at(D, "15:50:00");
  assert.equal(bench.behind(D), true, "the day's bars are in: what it measured ends a session earlier");
  done({ held: D });
  assert.equal(bench.behind(D), false);
  done({ to: Y }); // a record from before this was kept: by the last session it measured
  assert.equal(bench.behind(D), true);
});

test("the evening's lesson has NIFTY 50's own bars of the day, whoever was to download them", async () => {
  const r = rng(5);
  const syms = Array.from({ length: 12 }, (_, i) => `S${i}`);
  const bars = new Map(syms.map((s) => [s, [...day(Y, 100, r), ...day(D, 100, r)]]));
  const index = day(Y, 25000, r);
  let synced = 0;
  const said = [];
  const h = new Horizon({
    market: /** @type {any} */ ({ mode: () => "kite" }),
    docs: /** @type {any} */ (mem()),
    history: () => /** @type {any} */ (({ record: (/** @type {any} */ s) => ({ id: s, to: D }), bars: (/** @type {any} */ s) => bars.get(s), needs: () => [], status: () => (({ stocks: 12, sessions: 2, to: D, fullTo: D, running: false })) })),
    universe: () => syms,
    index: { bars: () => /** @type {any} */ (index), sessions: () => 250, sync: async () => /** @type {any} */ ((synced += 1) && index.push(...day(D, 25000, r))) },
    isTradingDay: () => true,
    now: () => at(D, "15:46:00"),
    log: { ...quiet, log: (x) => said.push(x) },
  });
  let share = null;
  const real = h._marketMoves.bind(h);
  h._marketMoves = async (...a) => {
    const x = await real(...a);
    share = x.share;
    throw new Error("far enough");
  };
  h._job = /** @type {any} */ ({});
  await assert.rejects(h._learnDays({ lastDate: Y }, syms), /far enough/);
  assert.equal(synced, 1);
  assert.equal(share, 1, "it was the average of the stocks: another series than the one the live forecast reads");
});

test("the multi-day volatility is fitted again once the session is stored, not at a quarter to four", async () => {
  const r = rng(7);
  const dates = weekdays("2026-08-03", D);
  /** @type {Record<string, any>} */ const all = {};
  for (let s = 0; s < 12; s += 1) {
    let c = 100;
    all[`S${s}`] = dates.map((d) => {
      const bars = day(d, c, r, d === D ? 0.012 : 0.003);
      c = bars[74].c;
      return [d, bars];
    });
  }
  let upTo = Y;
  let now = 0;
  const horizon = { storedTo: () => upTo, storedSymbols: () => Object.keys(all), storedSessions: (/** @type {string | number} */ s) => all[s].filter((/** @type {any} */ [d]) => d <= upTo), view: async () => ({ available: false }), watching: () => [], barsFor: async () => [] };
  const cs = new Consensus({ horizon: /** @type {any} */ (horizon), market: /** @type {any} */ ({ mode: () => "kite" }), docs: /** @type {any} */ (mem()), now: () => now, log: quiet, isTradingDay: () => true });
  now = at(D, "15:45:20"); // there is no model yet: fitted at once, on what there is
  await cs.tickOnce();
  assert.equal(cs.volModel().to, Y);
  assert.equal(cs.volModel().forecasts.S1.after, Y);
  const wasOne = cs.volModel().forecasts.S1.ratio;
  upTo = D; // the wild session has come
  now = at(D, "15:52:00");
  await cs.tickOnce();
  assert.equal(cs.volModel().forecasts.S1.after, D);
  assert.ok(cs.volModel().forecasts.S1.ratio > wasOne * 1.3, "tomorrow is expected wilder after a wild day");
  const kept = cs.volModel();
  now = at(D, "20:00:00");
  await cs.tickOnce();
  assert.equal(cs.volModel(), kept, "once for a session");
});

test("the morning call measures the gap from the close it learned from, and shows the official one", async () => {
  const r = rng(9);
  const dates = weekdays("2026-11-02", "2026-12-28");
  const target = dates[40];
  let c = 1000;
  /**
   * @type {any}
   */
  const bars = [];
  /**
   * @type {any}
   */
  const daily = [];
  for (const d of dates.slice(0, 41)) {
    const s = day(d, c * (1 + 0.004 * r()), r, 0.003);
    c = s[74].c;
    bars.push(...s);
    daily.push({ t: d, o: s[0].o, h: Math.max(...s.map((b) => b.h)), l: Math.min(...s.map((b) => b.l)), c: c * 1.0015, v: 75000 });
  }
  const m = new Morning({ market: /** @type {any} */ ({ daily: async () => (({ candles: daily })) }), docs: /** @type {any} */ (mem()), history: /** @type {any} */ ({ record: () => ({}), bars: () => bars, status: () => ({}) }), now: () => at(target, "09:16:00"), log: quiet });
  const prior = await m._prior("AAA", target);
  const byDate = sessions(bars);
  const learned = must(M.contextOf(dates.slice(0, 40).map((d) => M.daySummary(d, must(byDate.get(d))))));
  const live = must(M.contextOf(/** @type {any} */ (prior)));
  assert.ok(Math.abs(live.prevClose / learned.prevClose - 1) < 1e-9);
  assert.ok(Math.abs(Number(/** @type {{ official?: number }} */ (prior[prior.length - 1]).official) / learned.prevClose - 1.0015) < 1e-9);
  // another scale (a split the stored bars have not followed yet) is left alone
  daily[39].c *= 0.5;
  const split = await m._prior("AAA", target);
  assert.equal(/** @type {{ official?: number }} */ (split[split.length - 1]).official, undefined);
});

test("what learns from the forecaster's misses sees the forecaster the screen shows, trees and all", async () => {
  const r = rng(11);
  const dates = weekdays("2026-12-01", D);
  let c = 100;
  const bars = dates.flatMap((d) => {
    const s = day(d, c, r, 0.004);
    c = s[74].c;
    return s;
  });
  const h = new Horizon({
    market: /** @type {any} */ ({ mode: () => "none" }),
    docs: /** @type {any} */ (mem()),
    history: () => /** @type {any} */ (({ record: () => ({ id: "AAA", to: D }), bars: () => bars, status: () => (({ stocks: 1, sessions: dates.length, to: D, fullTo: D, running: false })) })),
    universe: () => ["AAA"],
    now: () => at(D, "18:00:00"),
    log: quiet,
  });
  const W = Array.from({ length: H.T }, () => new Float64Array(H.F || 64));
  let model = { W, version: H.MODEL_VERSION };
  h._usable = () => model;
  const seen = async () => {
    /**
     * @type {any[][]}
     */
    const out = [];
    await h.replay([D], (s, date, rows) => out.push(...rows.map((x) => Array.from(/** @type {{ p: ArrayLike<number> }} */ (x).p))));
    return out;
  };
  const plain = await seen();
  assert.ok(plain.length > 30);
  const real = BOOST.addTo;
  const calls = [];
  model = /** @type {any} */ ({ ...model, boost: { on: [true], trees: [[]] } });
  BOOST.addTo = (p, boost, row) => {
    calls.push(boost);
    p[0] += 0.25;
    return real(p, /** @type {any} */ (null), row);
  };
  try {
    const with_ = await seen();
    assert.equal(calls.length, plain.length);
    assert.ok(Math.abs(with_[0][0] - plain[0][0] - 0.25) < 1e-9);
  } finally {
    BOOST.addTo = real;
  }
});

test("Stocks of the Day learns in the evening once the session's bars are in, and by nine whatever came", async () => {
  const { DayPicks } = require("../daypicks");
  let st = { fullTo: Y, running: false };
  let clock = at(D, "15:55:00");
  const svc = new DayPicks({ market: /** @type {any} */ ({ mode: () => "none" }), docs: /** @type {any} */ (mem()), universe: () => [], history: /** @type {any} */ (() => ({ bars: () => [], record: () => ({ id: "AAA" }), status: () => st })), historySymbols: () => ["AAA"], now: () => clock, log: quiet });
  let trained = 0;
  svc.train = /** @type {any} */ (async () => (trained += 1));
  svc.model = () => ({ trainedAt: new Date(at(Y, "16:00:00")).toISOString() });
  svc.phase = () => ({ id: "post", date: D, label: "" });
  await svc.tickOnce();
  assert.equal(trained, 0, "yesterday's bars only");
  st = { fullTo: D, running: true };
  await svc.tickOnce();
  assert.equal(trained, 0, "still coming");
  st = { fullTo: D, running: false };
  await svc.tickOnce();
  assert.equal(trained, 1);
  st = { fullTo: Y, running: false };
  clock = at(D, "21:05:00");
  await svc.tickOnce();
  assert.equal(trained, 2, "a day without its bars does not stop the learning for good");
});
