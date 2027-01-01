"use strict";
// The bench (phase 3, 4 Dec 2026): one set of trading rules for every engine, its figures, its coin control and its verdict
// words — and that it finds no edge in a random walk but does find one that is planted.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const B = require("../market/bench");
const DP = require("../market/daypicks");
const { Bench } = require("../bench");
const { FileDocs } = require("../docs");
const { surely } = require("./helpers/surely");

const IST = 5.5 * 3600 * 1000;
const at = (/** @type {string} */ date, /** @type {string} */ hm) => Date.parse(`${date}T${hm}:00Z`) - IST;
/** One session of bars from [hm, o, h, l, c] rows. */
const day = (/** @type {string} */ date, /** @type {(string | number)[][] | [any, any, any, any, any][]} */ rows) => rows.map(([hm, o, h, l, c]) => ({ t: at(date, hm), o, h, l, c, v: 1000 }));
const flat = (/** @type {string} */ date, /** @type {number} */ from, /** @type {number} */ to, p = 100) => {
  const out = [];
  for (let m = from; m <= to; m += 5) out.push([`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, p, p, p, p]);
  return day(date, out);
};

test("the rules: the next bar's open with slippage, the stop first, a gap through the stop fills at the open, a limit target", () => {
  const D = "2026-11-20";
  // bar 0 makes the call at 100; bar 1 opens at 100 → entry 100.02 (0.02% against a long)
  const bars = day(D, [["10:00", 100, 100, 100, 100], ["10:05", 100, 100.5, 99.8, 100.2], ["10:10", 100.2, 101.6, 100.1, 101.5], ["10:15", 101.5, 101.5, 101.5, 101.5]]);
  const F = B.frame(bars);
  const win = B.simulate(F, [{ i: 0, side: "long", stop: 99, rr: 1.5 }], { symbol: "X", cost: () => 0 });
  assert.equal(win.trades.length, 1);
  const t = win.trades[0];
  assert.equal(t.how, "target");
  assert.ok(Math.abs(t.R - 1.5) < 0.002, `target = 1.5R, no slippage on a limit: ${t.R}`);
  assert.equal(t.at, at(D, "10:05"), "entered at the next bar");
  // a bar that holds both the stop and the target counts as the stop
  const both = day(D, [["10:00", 100, 100, 100, 100], ["10:05", 100, 100, 100, 100], ["10:10", 100, 102, 98, 100]]);
  assert.equal(B.simulate(B.frame(both), [{ i: 0, side: "long", stop: 99, rr: 1.5 }], { cost: () => 0 }).trades[0].how, "stop");
  // a gap through the stop fills at the open (worse than the stop), minus slippage
  const gap = day(D, [["10:00", 100, 100, 100, 100], ["10:05", 100, 100, 100, 100], ["10:10", 98, 98, 97.5, 97.8]]);
  const g = B.simulate(B.frame(gap), [{ i: 0, side: "long", stop: 99, rr: 1.5 }], { cost: () => 0 }).trades[0];
  assert.equal(g.how, "stop");
  assert.ok(g.R < -1.9, `the gap costs about 2R: ${g.R}`);
  assert.equal(g.mfeR, 0, "never in profit: a false signal");
  // a bar that opens through the stop is no trade
  const through = day(D, [["10:00", 100, 100, 100, 100], ["10:05", 98.9, 99, 98.5, 98.8]]);
  const s = B.simulate(B.frame(through), [{ i: 0, side: "long", stop: 99, rr: 1.5 }], { cost: () => 0 });
  assert.deepEqual([s.trades.length, s.skipped], [0, 1]);
  // a short mirrors it
  const sh = day(D, [["10:00", 100, 100, 100, 100], ["10:05", 100, 100.2, 99.5, 99.8], ["10:10", 99.8, 99.9, 98.4, 98.5]]);
  const st = B.simulate(B.frame(sh), [{ i: 0, side: "short", stop: 101, rr: 1.5 }], { cost: () => 0 }).trades[0];
  assert.equal(st.how, "target");
});

test("the square-off: out at the open of the last 5-minute mark before the broker's — 3:15 PM under the old rules, 3:10 PM since August 2026", () => {
  const old = "2026-03-02";
  const now = "2026-11-20";
  for (const [D, hm] of [[old, "15:15"], [now, "15:10"]]) {
    const bars = flat(D, 14 * 60, 15 * 60 + 25);
    const i = bars.findIndex((/** @type {{ t: number; }} */ b) => b.t === at(D, "14:00"));
    const t = B.simulate(B.frame(bars), [{ i, side: "long", stop: 99, rr: 1.5 }], { cost: () => 0 }).trades[0];
    assert.equal(t.how, "time");
    assert.equal(t.outMin, Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3)), `${D}: out at ${hm}`);
  }
  // a call whose next bar is already at the square-off is not traded
  const late = flat(now, 15 * 60, 15 * 60 + 25);
  const k = late.findIndex((/** @type {{ t: number; }} */ b) => b.t === at(now, "15:05"));
  assert.equal(B.simulate(B.frame(late), /** @type {any} */ ([{ i: k, side: "long", stop: 99 }]), { cost: () => 0 }).trades.length, 0);
  // one trade per key and day
  const two = flat(now, 10 * 60, 11 * 60);
  const tr = B.simulate(B.frame(two), /** @type {any} */ ([{ i: 0, side: "long", stop: 99, key: "a" }, { i: 2, side: "long", stop: 99, key: "a" }, { i: 3, side: "long", stop: 99, key: "b" }]), { cost: () => 0 }).trades;
  assert.equal(tr.length, 2);
});

test("the figures: hit rate with its range, R, profit factor, the deepest fall, false signals, months, and a t over sessions", () => {
  const T = (/** @type {string} */ date, /** @type {number} */ R, how = "time", mfeR = 0.2) => ({ symbol: "X", date, R, how, mfeR, at: 0 });
  const acc = B.accOf([T("2026-01-05", 1.5, "target", 1.5), T("2026-01-05", -1, "stop", 0.1), T("2026-01-06", -1, "stop", 0.7), T("2026-02-02", 0.5), T("2026-02-03", -0.25)]);
  const c = B.core(acc);
  assert.equal(c.n, 5);
  assert.equal(c.sessions, 4);
  assert.equal(c.hitPct, 40);
  assert.equal(c.avgR, -0.05);
  assert.equal(c.profitFactor, 0.89);
  assert.equal(c.falsePct, 20, "one stop never 0.5R in profit; the other was");
  assert.equal(c.maxDrawdownR, 1, "the day-end curve: +0.5, −0.5 → a fall of 1");
  assert.deepEqual(surely(c.months).map((m) => [m.month, m.totalR]), [["2026-01", -0.5], ["2026-02", 0.25]]);
  assert.equal(c.monthsUpPct, 50);
  assert.ok(Number.isFinite(c.t));
  const [lo, hi] = B.wilson(40, 100);
  assert.ok(surely(lo) > 30 && surely(lo) < 40 && surely(hi) > 40 && surely(hi) < 50);
  assert.equal(B.cutOf(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]), "h", "the latest 30% begins at the 8th of 10");
  // the parts: [from, to)
  assert.equal(B.core(acc, { to: "2026-02-01" }).n, 3);
  assert.equal(B.core(acc, { from: "2026-02-01" }).n, 2);
});

/**
 * Weekday sessions of a seeded random walk; `trend` makes each day go on the way its first half hour went.
 * @param {number} seed
 * @param {number} days
 */
function walk(seed, days, { trend = 0 } = {}) {
  const r = B.rng(seed);
  const out = [];
  let p = 500;
  let d = Date.UTC(2025, 10, 3);
  for (let k = 0; k < days; ) {
    d += 86400000;
    const wd = new Date(d).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    k += 1;
    const date = new Date(d).toISOString().slice(0, 10);
    const open = at(date, "09:15");
    let dir = 0;
    const o0 = p;
    for (let s = 0; s < 75; s += 1) {
      if (s === 6) dir = p > o0 ? 1 : -1;
      const o = p;
      const drift = s >= 6 ? dir * trend : 0;
      const c = o * (1 + (r() - 0.5) * 0.006 + drift);
      out.push({ t: open + s * 300000, o, h: Math.max(o, c) * (1 + r() * 0.0015), l: Math.min(o, c) * (1 - r() * 0.0015), c, v: Math.round(50000 + r() * 100000) });
      p = c;
    }
  }
  return out;
}

test("no edge in a random walk: no engine passes, and each is no better than its own coin", () => {
  const syms = ["AAA", "BBB", "CCC"];
  const data = syms.map((s, i) => walk(i + 11, 160));
  const proxy = new Map();
  for (const b of data) DP.addToMarket(proxy, DP.analyse(b));
  const accs = /** @type {any} */ ({});
  syms.forEach((s, i) => B.benchStock(accs, s, data[i], { proxy }));
  const rep = B.report(accs);
  assert.equal(rep.sessions, 160);
  assert.ok(surely(rep.cut) > surely(rep.from) && surely(rep.cut) <= surely(rep.to));
  assert.ok(rep.rows.length >= 4);
  assert.deepEqual(rep.rows.filter((r) => r.verdict === "passes the bench").map((r) => r.id), [], "nothing passes on noise");
  const naive = rep.rows.find((r) => r.id === "naive");
  assert.ok(surely(naive).n > 100 && surely(naive).coin.n > surely(naive).n, "the coin is traded several times over");
  assert.match(rep.rules.costs, /charges/);
});

test("a planted edge is found: days that go on the way their first half hour went make the yardstick pass, and its coin does not", () => {
  const syms = ["AAA", "BBB", "CCC"];
  const accs = /** @type {any} */ ({});
  syms.forEach((s, i) => B.benchStock(accs, s, walk(i + 21, 160, { trend: 0.0012 })));
  const rep = B.report(accs);
  const naive = rep.rows.find((r) => r.id === "naive");
  assert.equal(surely(naive).verdict, "passes the bench", surely(naive).why);
  assert.ok(surely(naive).avgR > surely(naive).coin.avgR + 0.05);
  assert.ok(surely(naive).earlier.avgR > 0 && surely(naive).latest.avgR > 0);
  assert.match(surely(naive).why, /not a promise/);
});

test("the runner: reads the stored year (whole sessions only), writes one record, and is due again after the next session", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-bench-"));
  const docs = new FileDocs(dir);
  let now = Date.parse("2026-12-04T12:00:00Z"); // 5:30 PM IST
  const data = { AAA: walk(31, 120), BBB: walk(32, 120) };
  // a session still being written today is left out
  data.AAA.push({ t: at("2026-12-04", "09:15"), o: 1, h: 1, l: 1, c: 1, v: 1 });
  const store = /** @type {any} */ ({ bars: (/** @type {string | number} */ s) => data[/** @type {keyof typeof data} */ (s)] || [], status: () => ({ stocks: 2, running: false }) });
  const bench = new Bench(/** @type {any} */ ({ docs, history: () => store, universe: () => ["AAA", "BBB", "ZZZ"], now: () => now, log: { log() {}, error() {} } }));
  assert.equal(bench.view().available, false);
  assert.equal(bench.behind("2026-12-04"), true, "never measured");
  const rec = await bench.run({ trigger: "test" });
  assert.equal(rec.stocks, 2, "ZZZ has no history");
  assert.equal(rec.sessions, 120);
  assert.ok(rec.to < "2026-12-04");
  assert.equal(bench.view().available, true);
  assert.equal(bench.behind("2026-12-04"), false, "measured today");
  now += 86400000;
  assert.equal(bench.behind("2026-12-05"), true, "a new session: due again");
  // never while the history is being downloaded, nor without one
  store.status = () => ({ stocks: 2, running: true });
  assert.equal(bench.behind("2026-12-05"), false);
  // with no history at all, only the forecast bench runs (server/test/forecastbench.test.js)
  const none = new Bench(/** @type {any} */ ({ docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-bench0-"))), history: () => /** @type {any} */ (null), universe: () => [], log: { log() {}, error() {} } }));
  assert.equal(none.behind("2026-12-05"), false, "nothing to measure: not due");
  assert.equal(rec.forecasts.rows.length, 0, "no forecasts kept in this test");
  // the level map and the day's range are measured in the same run (4 Dec 2026) and kept in the same record
  assert.equal(rec.levels.version, "levels-v2");
  assert.equal(rec.levels.available, true);
  assert.equal(rec.levels.stocks, 2);
  assert.ok(rec.levels.rows.length > 40 && rec.levels.zones.length >= 1);
  assert.ok(rec.levels.rows.every((/** @type {{ verdict: any; strict: { pass: any; }; }} */ r) => r.verdict && r.strict && typeof r.strict.pass === "boolean"));
  assert.equal(rec.range.version, "range-v1");
  assert.equal(rec.range.available, false, "two stocks are too few to draw the lines");
  assert.ok(JSON.stringify(rec.levels).length < 120000, "the level figures stay small in the record");
  // no long daily history was given: the trend layer says so, and the record still counts as complete
  assert.equal(rec.trend.version, "trend-v1");
  assert.equal(rec.trend.available, false);
  assert.match(rec.trend.reason, /No long daily history saved yet\. The long daily history fills itself from Zerodha/);
  // 29 Dec 2026: the Desk's own live call, replayed on the newest twenty sessions, then up to eight earlier ones an evening, each once
  const days = Object.keys(rec.calls.days);
  assert.equal(days.length, 20);
  assert.ok(rec.calls.trust.sessions > 0 && rec.calls.trust.calls > 0);
  store.status = () => ({ stocks: 2, running: false });
  const again = await bench.run({ trigger: "test" });
  assert.equal(Object.keys(again.calls.days).length, 28);
  for (const d of days) assert.deepEqual(again.calls.days[d], rec.calls.days[d], "counted once");
});

test("the trend layer is measured on the saved long daily bars, and again when they arrive after a run that had none", async () => {
  const { days: synthDays } = require("./helpers/synthbars");
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-bench-trend-")));
  const now = Date.parse("2026-12-04T12:00:00Z");
  const names = Array.from({ length: 22 }, (_, j) => `S${j}`);
  const kept = new Map();
  /**
   * @type {number | null}
   */
  let filledAt = null;
  const quiet = { log() {}, error() {} };
  const bench = new Bench(/** @type {any} */ ({ docs, history: () => /** @type {any} */ (null), universe: () => names, long: (/** @type {any} */ s) => kept.get(s) || null, longAt: () => filledAt, now: () => now, log: quiet }));
  const first = await bench.run({ trigger: "test" });
  assert.equal(first.trend.available, false);
  assert.equal(bench.behind("2026-12-04"), false, "measured today, and nothing new to read");
  // the long history arrives later the same evening
  names.forEach((s, j) => kept.set(s, synthDays(1010, 500 + j)));
  kept.set("S21", synthDays(100, 9)); // too short: left out
  filledAt = now + 60000;
  assert.equal(bench.behind("2026-12-04"), true, "the trend layer has bars to read now");
  const rec = await bench.run({ trigger: "test" });
  assert.equal(rec.trend.available, true);
  assert.equal(rec.trend.stocks, 21);
  assert.equal(rec.trend.sessions, 1010);
  assert.equal(rec.trend.folds, 2);
  assert.deepEqual(rec.trend.rows.map((/** @type {{ id: any; }} */ r) => r.id), ["trend:day", "trend:week", "trend:month", "trend:2month"]);
  assert.ok(rec.trend.rows.every((/** @type {{ verdict: any; strict: any; leads: boolean; }} */ r) => r.verdict && r.strict && r.leads === false));
  assert.ok(rec.trend.model && rec.trend.model.beta[21].length === 23);
  assert.equal(bench.behind("2026-12-04"), false);
  // a fault in the reader costs the trend layer only
  const broken = new Bench(/** @type {any} */ ({ docs, history: () => /** @type {any} */ (null), universe: () => names, long: () => { throw new Error("disk"); }, now: () => now, log: quiet }));
  assert.equal((await broken.run({ trigger: "test" })).trend.available, false);
});
