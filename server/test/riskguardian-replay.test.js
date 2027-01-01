"use strict";
// Risk Guardian · the replay harness and the walk-forward optimiser, on MADE-UP bars (riskguardian/synthetic.js).
// These tests prove the machinery is honest (no look-ahead, the worse fill is assumed, charges are paid). They say nothing
// about any real stock: no figure here is market data.

const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const present = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};

const M = require("../riskguardian/math");
const P = require("../riskguardian/profile");
const C = require("../riskguardian/context");
const T = require("../riskguardian/trail");
const R = require("../riskguardian/replay");
const O = require("../riskguardian/optimise");
const S = require("../riskguardian/synthetic");

const frameOf = (/** @type {any[]} */ closes, opts = {}) => C.build(S.fromCloses(closes, { wiggle: 0, ...opts }), { minutes: 5 });
const flat = (/** @type {number} */ n, px = 100) => new Array(n).fill(px);

test("a fixed 1% trail: entry at the next bar's open with slippage, stop one per cent under the best price, net of charges", () => {
  const f = frameOf([...flat(5), 100, 101, 102, 103, 104, 102.5, 102, 101]);
  const r = present(R.simulate(f, { i: 4, side: "long" }, R.fixed(1), { notional: 100000 }));
  assert.equal(r.entry, 100.05, "100 + 0.02% slippage, rounded up to the tick");
  assert.equal(r.qty, 999);
  assert.equal(r.firstStop, 99.0, "1% under the entry, rounded away from the price");
  assert.equal(r.how, "stop");
  // the best price was 104 → stop 102.96 → 102.95; the bar that fell to 102.5 opened at 104, above the stop: filled AT the stop
  assert.equal(r.exit, 102.9, "102.95 less slippage, rounded down");
  assert.equal(r.gap, false);
  assert.equal(r.gross, M.round2((102.9 - 100.05) * 999));
  assert.ok(r.charges > 0);
  assert.equal(r.net, M.round2(r.gross - r.charges));
  assert.equal(r.capturable, M.round2((104 - 100.05) * 999));
  assert.equal(r.gaveBack, M.round2((104 - 102.9) * 999));
});

test("the worse order is assumed: a bar that makes a new high AND touches the stop is a stop-out at the old stop", () => {
  const bars = S.fromCloses([...flat(5), 100, 101, 102, 103], { wiggle: 0 });
  bars.push({ t: bars[bars.length - 1].t + 300000, o: 103, h: 110, l: 101.5, c: 109, v: 1 }); // new high and a dip through 101.95
  bars.push({ t: bars[bars.length - 1].t + 300000, o: 109, h: 109, l: 109, c: 109, v: 1 });
  const r = present(R.simulate(C.build(bars, { minutes: 5 }), { i: 4, side: "long" }, R.fixed(1)));
  assert.equal(r.how, "stop");
  assert.ok(r.exit < 102, `filled near the stop set BEFORE the bar (got ${r.exit}), never from the bar's own high`);
  assert.equal(r.peak, 103);
});

test("a gap through the stop fills at the open, not at the stop", () => {
  const bars = S.fromCloses([...flat(5), 100, 101, 102], { wiggle: 0 });
  bars.push({ t: bars[bars.length - 1].t + 300000, o: 97, h: 97.5, l: 96, c: 96.5, v: 1 });
  bars.push({ t: bars[bars.length - 1].t + 300000, o: 96.5, h: 96.5, l: 96.5, c: 96.5, v: 1 });
  const r = present(R.simulate(C.build(bars, { minutes: 5 }), { i: 4, side: "long" }, R.fixed(1)));
  assert.equal(r.gap, true);
  assert.equal(r.exit, 96.95, "the open of 97 less slippage — four rupees below the stop of 100.95");
  assert.ok(r.net < 0);
});

test("a short mirrors a long; what is still open is closed at the exit minute, before the broker's square-off", () => {
  const down = [...flat(5), 100, 99, 98, 97, 96, 95.5, 95, 94.5];
  const r = present(R.simulate(frameOf(down), { i: 4, side: "short" }, R.fixed(1), { exitMin: M.OPEN_MIN + 13 * 5 }));
  assert.equal(r.side, "short");
  assert.equal(r.how, "time");
  assert.ok(r.gross > 0);
  assert.equal(R.simulate(frameOf(down), { i: down.length - 1, side: "short" }, R.fixed(1)), null, "no bar left to enter on");
  assert.equal(R.simulate(frameOf(down), { i: 4, side: "short" }, R.fixed(1), { exitMin: M.OPEN_MIN + 20 }), null, "past the exit minute: no trade");
});

test("no look-ahead: the exit and the P&L of a trade do not change when the bars AFTER its exit are rewritten", () => {
  const bars = S.sessions({ seed: 31, days: 4 });
  const f1 = C.build(bars, { minutes: 5, profile: P.build(bars, { minutes: 5 }) });
  const entries = R.breakouts(f1);
  assert.ok(entries.length >= 4);
  for (const model of [R.fixed(0.5), R.adaptive(T.DEFAULT_PARAMS)]) {
    for (const e of entries.slice(0, 6)) {
      const a = R.simulate(f1, e, model);
      if (!a || a.how !== "stop") continue;
      const changed = bars.map((b, i) => (i > a.exitI ? { ...b, o: b.o * 1.2, h: b.h * 1.3, l: b.l * 1.1, c: b.c * 1.2 } : b));
      const f2 = C.build(changed, { minutes: 5, profile: f1.profile });
      const b = present(R.simulate(f2, e, model));
      for (const k of ["entry", "exit", "exitI", "how", "net", "firstStop", "peak", "mfe"]) assert.equal(b[/** @type {keyof typeof b} */ (k)], a[/** @type {keyof typeof a} */ (k)], `${model.name} ${k}`);
    }
  }
});

test("the adaptive trail in a replay: its first stop is the stock's noise band, and the reason is the live one", () => {
  const bars = S.sessions({ seed: 8, days: 70 }); // one deepest pullback a session and side: 40 of its own need some weeks
  const f = C.build(bars, { minutes: 5, profile: P.build(bars, { minutes: 5 }) });
  const e = present(R.breakouts(f).find((x) => x.side === "long"));
  const r = present(R.simulate(f, /** @type {NonNullable<typeof e>} */ (e), R.adaptive(T.DEFAULT_PARAMS)));
  assert.ok(r.R > 0);
  assert.ok(r.firstStop < r.entry);
  const q = P.noiseAt(f.profile, "long", 0.8);
  assert.equal(q.source, "own");
  assert.ok(r.R >= /** @type {NonNullable<typeof q.q>} */ (q.q) * f.atr[e.i] * 0.4 && r.R <= /** @type {NonNullable<typeof q.q>} */ (q.q) * f.atr[e.i] * 2.5, "the first distance is of the order of the band (a level or a round number may move it)");
});

test("the figures: expectancy, profit factor, capture ratio, give-back, drawdown and noise stop-outs, by hand", () => {
  const t = (/** @type {number} */ net, /** @type {number} */ capturable, /** @type {number} */ gaveBack, how = "stop", noise = false) => ({ net, gross: net + 10, charges: 10, capturable, gaveBack, how, noise });
  const s = R.summarize([/** @type {any} */ (t(490, 800, 200)), t(-110, 50, 0, "stop", true), t(-210, 0, 0), t(990, 1200, 100, "time")]);
  assert.equal(s.n, 4);
  assert.equal(s.net, 1160);
  assert.equal(s.avg, 290);
  assert.equal(s.winRate, 50);
  assert.equal(s.profitFactor, Math.round((1480 / 320) * 100) / 100);
  assert.equal(s.capture, Math.round((1200 / 2050) * 1000) / 1000);
  assert.equal(s.gaveBack, 75);
  assert.equal(s.maxDrawdown, 320);
  assert.equal(s.stopOuts, 3);
  assert.equal(s.noiseRate, 25);
  assert.equal(R.summarize([]).n, 0);
});

test("entries: breakouts are spaced and capped; the owner's own trades land in the bar their time falls in", () => {
  const bars = S.sessions({ seed: 12, days: 10 });
  const f = C.build(bars, { minutes: 5 });
  const e = R.breakouts(f, { maxPerDay: 3 });
  const perDay = new Map();
  for (const x of e) perDay.set(f.day[x.i], (perDay.get(f.day[x.i]) || 0) + 1);
  assert.ok(Math.max(...perDay.values()) <= 3);
  assert.ok(e.every((x) => x.i - f.days[f.day[x.i]].lo >= 12));
  const trips = R.fromTrips(f, [{ side: "long", entryAt: bars[20].t + 90000, price: 1001, qty: 10 }, /** @type {any} */ ({ side: "short", entryAt: bars[0].t + 1000, price: 999 }), { entryAt: 0, price: 5 }]);
  assert.deepEqual(trips, [{ i: 19, side: "long", price: 1001, qty: 10 }], "the second came before the day's first finished bar");
  const r = present(R.simulate(f, trips[0], R.fixed(0.5)));
  assert.equal(r.entry, 1001);
  assert.equal(r.qty, 10);
});

/* ------------------------------------------------------------- optimiser */

test("the ranking is on expectancy, profit factor and capture together — a high win rate alone wins nothing", () => {
  const s = (/** @type {number} */ avg, /** @type {number} */ profitFactor, /** @type {number} */ capture, /** @type {number} */ winRate) => ({ n: 50, avg, profitFactor, capture, winRate });
  const pick = present(O.best([
    { g: "many small wins", s: /** @type {any} */ (s(10, 1.1, 0.1, 90)) },
    { g: "balanced", s: s(40, 1.8, 0.45, 45) },
    { g: "one metric", s: s(45, 1.2, 0.2, 40) },
  ]));
  assert.equal(pick.g, "balanced");
  assert.equal(O.best([{ g: 1, s: /** @type {any} */ ({ n: 0 }) }]), null);
});

test("the judge: accepted only with 100 paired out-of-sample trades, a real margin, and no regime where it loses", () => {
  const mk = (/** @type {number} */ n, /** @type {number} */ netA, /** @type {number} */ netB, day = (/** @type {number} */ i) => `2026-06-${String((i % 20) + 1).padStart(2, "0")}`) => {
    const a = [];
    const b = [];
    for (let i = 0; i < n; i++) {
      const wob = ((i * 37) % 11) - 5;
      a.push({ key: `k${i}`, day: day(i), net: netA + wob * 3, gross: netA + 20, charges: 20, capturable: 400, gaveBack: 50, how: "stop", noise: false });
      b.push({ key: `k${i}`, day: day(i), net: netB + wob * 2, gross: netB + 20, charges: 20, capturable: 400, gaveBack: 90, how: "stop", noise: i % 3 === 0 });
    }
    return { adaptive: a, adaptiveDefault: a, fixedTuned: b, fixedHalf: b };
  };
  const regimes = new Map(Array.from({ length: 20 }, (_, i) => [`2026-06-${String(i + 1).padStart(2, "0")}`, [i % 2 ? "trending" : "range-bound"]]));
  const good = O.judge(/** @type {any} */ (mk(150, 60, 20)), regimes);
  assert.equal(good.accepted, true);
  assert.equal(good.pair.n, 150);
  assert.ok(/** @type {NonNullable<typeof good.pair.t>} */ (good.pair.t) > 2);
  const few = O.judge(/** @type {any} */ (mk(60, 60, 20)), regimes);
  assert.equal(few.accepted, false);
  assert.match(few.reasons.join(" "), /only 60 out-of-sample trades/);
  const worse = O.judge(/** @type {any} */ (mk(150, 10, 20)), regimes);
  assert.equal(worse.accepted, false);
  assert.match(worse.reasons.join(" "), /no gain over/);
  // better on average, but only because of trending sessions: it loses on range-bound days → not accepted
  const split = mk(200, 0, 0);
  split.adaptive = split.adaptive.map((x, i) => ({ ...x, net: (i % 20) % 2 ? x.net + 200 : x.net - 60 }));
  const lop = O.judge(/** @type {any} */ (split), regimes);
  assert.equal(lop.accepted, false);
  assert.match(lop.reasons.join(" "), /loses to the baseline in range-bound sessions/);
  assert.equal(O.paired([], []).n, 0);
});

test("walk-forward on made-up bars: windows slide, every pick is made from the past only, and thin history is refused", async () => {
  const bars = S.sessions({ seed: 17, days: 90 });
  const small = { train: 40, test: 10, grid: O.GRID.slice(0, 4), fixedPcts: [0.3, 0.6] };
  const res = await O.walkForward(bars, { symbol: "MADEUP", ...small });
  assert.equal(res.sessions, 90);
  assert.equal(res.windows, 5);
  assert.equal(res.picks.length, 5);
  assert.ok(present(res.oos).adaptive.n > 0 && present(res.oos).fixedHalf.n === present(res.oos).adaptive.n, "every model is run on the same entries");
  assert.equal(typeof res.verdict.accepted, "boolean");
  assert.ok(res.verdict.accepted || res.verdict.reasons.length > 0);
  assert.equal(res.tuned, res.verdict.accepted);
  if (!res.verdict.accepted) assert.deepEqual(res.params, T.cleanParams(T.DEFAULT_PARAMS), "not accepted → the default dials, not the tuned ones");
  assert.equal(present(res.profile).quality, "calibrated");
  // the first window's choice must not change when everything after its test sessions is replaced
  const firstTwo = 50 * 75;
  const other = [...bars.slice(0, firstTwo), ...S.sessions({ seed: 999, days: 40, start: bars[firstTwo].t - (M.istMinute(bars[firstTwo].t) - M.OPEN_MIN) * 60000 })];
  const res2 = await O.walkForward(other, { symbol: "MADEUP", ...small });
  assert.deepEqual(res2.picks[0], res.picks[0]);
  const thin = await O.walkForward(S.sessions({ seed: 2, days: 30 }), { symbol: "THIN", ...small });
  assert.equal(thin.verdict.accepted, false);
  assert.match(thin.verdict.reasons[0], /30 sessions of history/);
  const rep = O.report([res, thin]);
  assert.equal(rep.stocks, 1);
  assert.equal(present(rep.overall.adaptive).n, present(res.oos).adaptive.n);
});

test("regimes are named from each session's own bars, and from India VIX when its history is given", () => {
  const bars = S.sessions({ seed: 6, days: 40 });
  const f = C.build(bars, { minutes: 5 });
  const plain = O.regimesOf(f);
  const tags = [...plain.values()].flat();
  assert.ok(tags.includes("trending") && tags.includes("range-bound"));
  assert.ok(tags.some((t) => /no VIX history/.test(t)));
  const vix = Object.fromEntries(f.days.map((d, i) => [d.day, 12 + (i % 9)]));
  const withVix = [...O.regimesOf(f, { vixByDay: vix }).values()].flat();
  assert.ok(withVix.includes("high VIX") && withVix.includes("low VIX"));
});
