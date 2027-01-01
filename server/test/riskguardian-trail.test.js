"use strict";
// Risk Guardian · every calculation of the trail, on bars drawn by hand or made up by a fixed seed (no network, no broker).

const { surely } = require("./helpers/surely");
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

const M = require("../riskguardian/math");
const P = require("../riskguardian/profile");
const C = require("../riskguardian/context");
const T = require("../riskguardian/trail");
const S = require("../riskguardian/synthetic");

const near = (/** @type {number | null} */ a, /** @type {number} */ b, eps = 1e-6) => assert.ok(Math.abs(/** @type {NonNullable<typeof a>} */ (a) - b) <= eps, `${a} is not ${b}`);

/* ------------------------------------------------------------------ math */

test("prices land on the tick grid in the asked direction, without floating-point dust", () => {
  assert.equal(M.toTick(1218.37, 0.05, -1), 1218.35);
  assert.equal(M.toTick(1218.37, 0.05, 1), 1218.4);
  assert.equal(M.toTick(1218.35, 0.05, -1), 1218.35);
  assert.equal(M.toTick(1218.35, 0.05, 1), 1218.35);
  assert.equal(M.toTick(99.999, 0.01, 0), 100);
  assert.equal(M.toTick(7.23, 0.1, -1), 7.2);
  assert.equal(M.toTick(21504.5, 0.5, 1), 21504.5);
  assert.equal(M.toTick(12.345, 0, -1), 12.3, "a missing tick falls back to five paise");
});

test("the tick is read from quoted prices as the largest step they all sit on", () => {
  assert.equal(M.tickFromQuotes([100.05, 100.1, 100.2]), 0.05);
  assert.equal(M.tickFromQuotes([2500.1, 2500.3, 2500.6]), 0.1);
  assert.equal(M.tickFromQuotes([100.05]), null);
  assert.equal(M.tickFromQuotes([]), null);
});

test("ATR is Wilder's: the first value is the plain average of the first fourteen true ranges", () => {
  const bars = Array.from({ length: 20 }, (_, i) => ({ t: i, o: 100, h: 102, l: 98, c: 100, v: 1 }));
  const a = M.atrSeries(bars, 14);
  assert.equal(a[12], null);
  near(a[13], 4);
  near(a[19], 4);
  bars.push({ t: 20, o: 100, h: 110, l: 100, c: 110, v: 1 });
  near(M.atrSeries(bars, 14)[20], (4 * 13 + 10) / 14);
  near(M.atr(bars.slice(0, 5)), 4, 1e-9);
  assert.equal(M.atr([]), null);
});

test("percentiles interpolate; RSI of a steady climb is 100; MACD's histogram is zero on a flat line", () => {
  near(M.quantile([1, 2, 3, 4, 5], 0.5), 3);
  near(M.quantile([1, 2, 3, 4], 0.8), 3.4);
  assert.equal(M.quantile([], 0.5), null);
  const up = Array.from({ length: 30 }, (_, i) => 100 + i);
  assert.equal(M.rsiSeries(up)[29], 100);
  near(M.macdHist(new Array(60).fill(50))[59], 0);
});

test("bars join into larger bars that start at 9:15 and never straddle two days", () => {
  const one = S.fromCloses(Array.from({ length: 10 }, (_, i) => 100 + i), { minutes: 1, wiggle: 0.25 });
  const five = M.aggregate(one, 5);
  assert.equal(five.length, 2);
  assert.equal(five[0].o, 100);
  assert.equal(five[0].c, 104);
  assert.equal(five[0].h, 104.25);
  assert.equal(five[1].t - five[0].t, 5 * 60000);
  assert.equal(M.istMinute(five[0].t), 9 * 60 + 15);
  const two = S.sessions({ days: 2, minutes: 5, seed: 3 });
  assert.equal(M.byDay(two).length, 2);
  assert.equal(M.aggregate(two, 15).length, 50);
});

test("swings turn only after the price has come back by the threshold, and say when that became known", () => {
  // up to 110, back to 104 (a turn of 6), up to 120
  const closes = [100, 102, 104, 106, 108, 110, 108, 106, 104, 106, 110, 114, 118, 120, 119];
  const bars = S.fromCloses(closes, { wiggle: 0 });
  const pts = M.swings(bars, /** @type {any} */ (5));
  const high = must(pts.find((p) => p.kind === "high" && !p.open));
  assert.equal(high.price, 110);
  assert.equal(high.i, 5);
  assert.equal(high.seen, 8, "known only once the price had fallen five from the top");
  const low = must(pts.find((p) => p.kind === "low" && p.i > 5));
  assert.equal(low.price, 104);
  assert.ok(low.seen >= 10);
  assert.equal(M.swings(bars, /** @type {any} */ (50)).filter((p) => !p.open).length, 0, "a threshold never reached marks nothing");
});

/* --------------------------------------------------------------- profile */

test("the noise band counts only pullbacks that did NOT end the move, in units of the stock's own ATR", () => {
  // a leg from 100 to 130 with two dips: 3 points and 5 points; each bar's true range is 2, so the ATR is 2
  const closes = [100, 102, 104, 106, 108, 110, 109, 107, 109, 112, 115, 118, 120, 117, 115, 118, 122, 126, 130, 126, 120, 114, 110];
  const bars = S.fromCloses(closes, { wiggle: 0 });
  const atr = new Array(bars.length).fill(2);
  const p = P.pullbacks(bars, atr, { legAtr: 6 });
  assert.equal(p.legs, 1);
  assert.deepEqual(p.up.map((x) => Math.round(x * 100) / 100), [1.5, 2.5], "110 → 107 is 1.5 ATR, 120 → 115 is 2.5 ATR; the final fall is not a pullback");
  assert.equal(p.down.length, 0);
});

test("a profile measures the stock it is given: a jumpier stock gets a wider band and a larger usual move", () => {
  const calm = P.build(S.sessions({ seed: 11, days: 80, volPct: 0.1 }), { symbol: "CALM", minutes: 5 });
  const wild = P.build(S.sessions({ seed: 11, days: 80, volPct: 0.3 }), { symbol: "WILD", minutes: 5 });
  assert.equal(calm.quality, "calibrated");
  assert.equal(calm.sessions, 80);
  assert.ok(calm.noise.all.n >= 60);
  assert.ok(/** @type {NonNullable<typeof wild.trPct>} */ (wild.trPct) > 2.5 * /** @type {NonNullable<typeof calm.trPct>} */ (calm.trPct), "the usual bar is about three times as large");
  const q = calm.noise.all.q;
  for (let i = 1; i < q.length; i++) assert.ok(must(q[i]) >= must(q[i - 1]), "percentiles rise");
  assert.ok(must(q[4]) > 1.5 && must(q[4]) < 6, `the 80th percentile is a sensible number of ATRs (${q[4]})`);
  // the band is the deepest pullback of a whole move, so it is wider than "80% of every small dip" (which a trade that has
  // to live through all the dips of a move would be stopped inside)
  assert.ok(surely(calm.ripple).n > calm.noise.all.n, "many dips, one deepest a move");
  assert.ok(must(q[4]) > must(surely(calm.ripple).q[4]) * 1.3, `deepest of a move ${q[4]} against every dip ${surely(calm.ripple).q[4]}`);
  assert.equal(calm.tod.length, P.BUCKETS);
  assert.ok(must(calm.tod[0].tr50) > must(calm.tod[6].tr50), "the opening half hour moves more than lunch");
});

test("a session's main move and the deepest pullback inside it, by hand", () => {
  // up from 100 to 112 with two dips on the way (1 and then 3 below the running high), then down to 104
  const closes = [100, 102, 104, 103, 106, 108, 105, 109, 112, 110, 107, 104];
  const bars = closes.map((c, i) => ({ t: i, o: c, h: c, l: c, c }));
  const atr = closes.map(() => 1);
  const mv = P.sessionMoves(bars, atr, { minAtr: 4 });
  near(mv.up, 3, 1e-9); // 108 → 105 is the deepest fall from a running high between the low (100) and the high (112)
  // the down-move is 112 → 104, with no bounce on the way: nothing to measure
  assert.equal(mv.down, null);
  // a move too small to have paid teaches nothing
  assert.deepEqual(P.sessionMoves(bars.slice(0, 3), atr, { minAtr: 4 }), { up: null, down: null });
  // in ATRs at the high it fell from: the same path with bars twice as loud is half as deep
  near(P.sessionMoves(bars, closes.map(() => 2), { minAtr: 4 }).up, 1.5, 1e-9);
  // the leg's own deepest pullback is kept beside every dip (daily profiles use it)
  const legs = P.pullbacks(bars, atr, { legAtr: 6 });
  assert.equal(legs.deepUp.length, 1);
  near(legs.deepUp[0], 3, 1e-9);
  assert.equal(legs.up.length, 2);
});

test("walk-forward honesty: a profile built 'up to' a moment reads nothing after it", () => {
  const bars = S.sessions({ seed: 5, days: 60 });
  const cut = bars[Math.floor(bars.length / 2)].t;
  const early = P.build(bars, { upTo: cut });
  const same = P.build(bars.filter((b) => b.t < cut));
  assert.deepEqual(early.noise, same.noise);
  assert.equal(early.asOf, same.asOf);
  assert.ok(/** @type {NonNullable<typeof early.asOf>} */ (early.asOf) < cut);
});

test("a stock with no history borrows the default band and says so; a side with few samples leans on both", () => {
  const none = P.noiseAt(null, "long", 0.8);
  assert.equal(none.source, "default");
  assert.equal(none.q, P.DEFAULT_NOISE[P.QS.indexOf(0.8)]);
  const prof = { noise: { up: { n: 12, q: P.QS.map(() => 9) }, down: { n: 80, q: P.QS.map((_, i) => 1 + i * 0.1) }, all: { n: 92, q: P.QS.map((_, i) => 1.2 + i * 0.1) } } };
  assert.equal(P.noiseAt(/** @type {any} */ (prof), "long", 0.8).source, "both sides");
  near(P.noiseAt(/** @type {any} */ (prof), "long", 0.8).q, 1.6);
  assert.equal(P.noiseAt(/** @type {any} */ (prof), "short", 0.8).source, "own");
  near(P.noiseAt(/** @type {any} */ (prof), "short", 0.775).q, 1.35, 1e-9);
  assert.equal(P.blend([/** @type {any} */ (prof)]), null, "five calibrated stocks at least before a market-wide stand-in exists");
});

/* ----------------------------------------------------------------- trail */

const ctx0 = (over = {}) => {
  const c = harness({ t: S.FIRST, last: 1000, atr: 4, atrHigher: null, usualPct: null, regime: null, levels: [], fading: { on: false, why: [] }, profile: null, tick: 0.05, bid: 999.95, ask: 1000.05, costPerShare: 0.6, ...over });
  if (c.high === undefined) c.high = c.last;
  if (c.low === undefined) c.low = c.last;
  return c;
};

test("the first stop sits one noise band from the entry, on the tick, and is never a fixed percentage", () => {
  const q = must(P.noiseAt(null, "long", 0.8).q);
  const a = T.start(/** @type {any} */ ({ side: "long", entry: 1000, qty: 100 }), /** @type {any} */ (ctx0()), T.DEFAULT_PARAMS);
  near(a.R, q * 4, 0.05);
  assert.equal(a.stop, M.toTick(a.stop, 0.05));
  assert.equal(a.stage, "room");
  assert.match(/** @type {NonNullable<typeof a.reason>} */ (a.reason), /noise band 3\.30 × expected move ₹4\.00 = ₹13\.20/);
  // the same stock on a louder day: the distance follows the movement, not the price
  const b = T.start(/** @type {any} */ ({ side: "long", entry: 1000, qty: 100 }), /** @type {any} */ (ctx0({ atr: 9 })), T.DEFAULT_PARAMS);
  assert.ok(b.R > 2 * a.R);
  const short = T.start(/** @type {any} */ ({ side: "short", entry: 1000, qty: 100 }), /** @type {any} */ (ctx0()), T.DEFAULT_PARAMS);
  assert.ok(short.stop > 1000);
  near(short.R, a.R, 0.11);
});

test("the expected move blends what is known and drops what is not; a loud regime widens it, a quiet one narrows it", () => {
  near(must(T.unitOf(/** @type {any} */ ({ atr: 4 }))).unit, 4);
  const u = must(T.unitOf(/** @type {any} */ ({ atr: 4, atrHigher: 9, higherRatio: 3, usualPct: 0.3, last: 1000, implied: 5 })));
  near(u.unit, (4 * 0.45 + (9 / Math.sqrt(3)) * 0.2 + 3 * 0.2 + 5 * 0.15) / 1, 1e-9);
  near(must(T.unitOf(/** @type {any} */ ({ atr: 4, regime: 1.69 }))).unit, 4 * 1.3);
  near(must(T.unitOf(/** @type {any} */ ({ atr: 4, regime: 4 }))).unit, 4 * 1.35, 1e-9);
  near(must(T.unitOf(/** @type {any} */ ({ atr: 4, regime: 0.25 }))).unit, 4 * 0.85, 1e-9);
  assert.equal(T.unitOf(/** @type {any} */ ({})), null);
  near(T.impliedMove({ iv: 20, last: 1000, minutes: 5 }), 1.6 * 0.2 * 1000 * Math.sqrt(5 / (252 * 375)));
  assert.ok(must(T.impliedMove({ iv: 20, last: 1000, minutes: 5, vix: /** @type {any} */ (22), vixUsual: /** @type {any} */ (14) })) > must(T.impliedMove({ iv: 20, last: 1000, minutes: 5 })));
  assert.equal(T.impliedMove({ iv: 0, last: 1000, minutes: 5 }), null);
});

test("a low-priced or illiquid stock: the stop is never closer than the ticks and the live spread allow", () => {
  const cheap = T.start(/** @type {any} */ ({ side: "long", entry: 8, qty: 1000 }), /** @type {any} */ (ctx0({ last: 8, atr: 0.02, bid: 7.95, ask: 8, tick: 0.05 })), T.DEFAULT_PARAMS);
  assert.ok(8 - cheap.stop >= 4 * 0.05 - 1e-9, "four ticks at least");
  assert.equal(cheap.illiquid, true);
  assert.match(/** @type {NonNullable<typeof cheap.reason>} */ (cheap.reason), /never closer than/);
  const wide = T.start(/** @type {any} */ ({ side: "long", entry: 500, qty: 10 }), /** @type {any} */ (ctx0({ last: 500, atr: 0.5, bid: 499, ask: 501 })), T.DEFAULT_PARAMS);
  assert.ok(500 - wide.stop >= 3 * 2 + 2 * 0.05 - 1e-9, "three spreads plus slippage");
  assert.equal(T.floorOf(/** @type {any} */ ({ tick: 0.05 }), T.DEFAULT_PARAMS).why, "4 ticks");
});

test("the stop is placed just beyond a real level near it, and kept clear of round numbers", () => {
  const q = must(P.noiseAt(null, "long", 0.8).q); // 3.3 → raw stop 1024.6 − 13.2 = 1011.4
  const withVwap = T.start(/** @type {any} */ ({ side: "long", entry: 1024.6, qty: 10 }), /** @type {any} */ (ctx0({ last: 1024.6, levels: [{ price: 1010.5, name: "VWAP", major: true }] })), T.DEFAULT_PARAMS);
  // 0.8 below the VWAP (0.2 of the expected move) would be 1,009.70 — within 0.8 of the round 1,010, so it goes clear of that too
  assert.equal(withVwap.stop, 1009.2);
  assert.ok(must(withVwap.reason).includes("clear of the round 1,010.00"));
  const plain = T.start(/** @type {any} */ ({ side: "long", entry: 1020.6, qty: 10 }), /** @type {any} */ (ctx0({ last: 1020.6, levels: [{ price: 1006.5, name: "VWAP", major: true }] })), T.DEFAULT_PARAMS);
  assert.equal(plain.stop, 1005.7, "raw 1,007.40 → 0.8 below the VWAP at 1,006.50");
  assert.match(/** @type {NonNullable<typeof withVwap.reason>} */ (withVwap.reason), /beyond the VWAP \(1,010\.50\)/);
  const farLevel = T.start(/** @type {any} */ ({ side: "long", entry: 1017, qty: 10 }), /** @type {any} */ (ctx0({ last: 1017, levels: [{ price: 990, name: "swing low" }] })), T.DEFAULT_PARAMS);
  near(farLevel.stop, 1017 - q * 4, 0.05);
  // a raw stop of 1000.4 would sit on the round 1,000: it is taken below it by the buffer
  const round = T.start(/** @type {any} */ ({ side: "long", entry: 1013.6, qty: 10 }), /** @type {any} */ (ctx0({ last: 1013.6 })), T.DEFAULT_PARAMS);
  assert.equal(round.stop, 999.2);
  assert.match(/** @type {NonNullable<typeof round.reason>} */ (round.reason), /clear of the round 1,000\.00/);
  const roundShort = T.start(/** @type {any} */ ({ side: "short", entry: 986.4, qty: 10 }), /** @type {any} */ (ctx0({ last: 986.4 })), T.DEFAULT_PARAMS);
  assert.equal(roundShort.stop, 1000.8);
});

test("a stop is brought inside the circuit band, where an order can actually trade", () => {
  const a = T.start(/** @type {any} */ ({ side: "long", entry: 100, qty: 10 }), /** @type {any} */ (ctx0({ last: 100, atr: 3, lowerCircuit: 97, bid: 99.95, ask: 100 })), T.DEFAULT_PARAMS);
  assert.equal(a.stop, 97.1);
  assert.equal(a.clamped, true);
  const b = T.start(/** @type {any} */ ({ side: "short", entry: 100, qty: 10 }), /** @type {any} */ (ctx0({ last: 100, atr: 3, upperCircuit: 103, bid: 99.95, ask: 100 })), T.DEFAULT_PARAMS);
  assert.equal(b.stop, 102.9);
});

test("the trail follows the best price, never moves back, and widening volatility cannot push it away", () => {
  let s = T.start(/** @type {any} */ ({ side: "long", entry: 1000, qty: 100 }), /** @type {any} */ (ctx0()), T.DEFAULT_PARAMS);
  const first = s.stop;
  s = T.step(s, /** @type {any} */ (ctx0({ last: 1003, high: 1003.5 })), T.DEFAULT_PARAMS);
  assert.ok(s.stop > first);
  assert.equal(s.peak, 1003.5);
  const before = s.stop;
  s = T.step(s, /** @type {any} */ (ctx0({ last: 1001, high: 1001, low: 1000.5 })), T.DEFAULT_PARAMS);
  assert.equal(s.stop, before, "a dip does not lower it");
  assert.equal(s.held, true);
  s = T.step(s, /** @type {any} */ (ctx0({ last: 1003, atr: 12 })), T.DEFAULT_PARAMS);
  assert.equal(s.stop, before, "three times the volatility asks for a stop far below: the one in place stays");
  s = T.step(s, /** @type {any} */ (ctx0({ last: 1003, atr: null })), T.DEFAULT_PARAMS);
  assert.equal(s.stale, true);
  assert.equal(s.stop, before);
});

test("at +1R the stop goes to break-even after charges; from +2R the band tightens; the stages are named", () => {
  const p = T.DEFAULT_PARAMS;
  let s = T.start(/** @type {any} */ ({ side: "long", entry: 1000, qty: 100 }), /** @type {any} */ (ctx0()), p);
  const R = s.R;
  s = T.step(s, /** @type {any} */ (ctx0({ last: 1000 + R * 0.5 })), p);
  assert.equal(s.stage, "room");
  assert.ok(s.stop < 1000);
  s = T.step(s, /** @type {any} */ (ctx0({ last: 1000 + R * 1.02 })), p);
  assert.equal(s.stage, "breakeven");
  assert.equal(s.stop, 1000.6, "entry + ₹0.60 of charges a share, rounded up to the tick");
  assert.match(/** @type {NonNullable<typeof s.reason>} */ (s.reason), /break-even after charges/);
  s = T.step(s, /** @type {any} */ (ctx0({ last: 1000 + R * 3 })), p);
  assert.equal(s.stage, "locking");
  near(s.k, 0.8, 1e-9);
  assert.ok(s.peak - s.stop < R * 0.9, "tighter than the first distance");
  s = T.step(s, /** @type {any} */ (ctx0({ last: 1000 + R * 5 })), p);
  near(s.k, 0.6, 1e-9);
  const m = T.money(s, 0.6);
  assert.equal(m.atRisk, 0);
  assert.ok(m.locked > 0);
});

test("fading momentum and the last half hour tighten faster; momentum returning never hands the room back", () => {
  const p = T.DEFAULT_PARAMS;
  let s = T.start(/** @type {any} */ ({ side: "short", entry: 1000, qty: 50 }), /** @type {any} */ (ctx0()), p);
  s = T.step(s, /** @type {any} */ (ctx0({ last: 997, fading: { on: true, why: ["ADX falling", "volume shrinking"] } })), p);
  assert.equal(s.stage, "tight");
  near(s.k, 0.75, 1e-9);
  assert.match(/** @type {NonNullable<typeof s.reason>} */ (s.reason), /momentum fading: ADX falling, volume shrinking/);
  const tight = s.stop;
  s = T.step(s, /** @type {any} */ (ctx0({ last: 996.8, fading: { on: false, why: [] } })), p);
  near(s.k, 0.75, 1e-9);
  assert.ok(s.stop <= tight, "a short's stop only comes down");
  s = T.step(s, /** @type {any} */ (ctx0({ last: 996.5, minutesLeft: 20 })), p);
  near(s.k, 0.7, 1e-9);
  s = T.step(s, /** @type {any} */ (ctx0({ last: 996, minutesLeft: 10, fading: { on: true, why: ["reversal bar"] }, tightenAll: 0.6 })), p);
  near(s.k, p.minK, 1e-9);
});

test("a property: over a thousand random steps a long's stop never falls and a short's never rises", () => {
  const rnd = M.rng(99);
  for (const side of ["long", "short"]) {
    let px = 500;
    let s = T.start(/** @type {any} */ ({ side, entry: px, qty: 10 }), /** @type {any} */ (ctx0({ last: px, atr: 2, bid: px - 0.05, ask: px })), T.DEFAULT_PARAMS);
    for (let i = 0; i < 1000; i++) {
      px = Math.max(50, px + (rnd() - 0.5) * 6);
      const prev = s.stop;
      s = T.step(s, /** @type {any} */ (ctx0({ last: px, high: px + rnd(), low: px - rnd(), atr: 0.5 + rnd() * 6, regime: 0.3 + rnd() * 3, bid: px - 0.05 - rnd(), ask: px, minutesLeft: 400 - i / 3, fading: { on: rnd() < 0.2, why: ["x", "y"] }, levels: [{ price: px - (side === "long" ? 3 : -3), name: "swing", major: false }] })), T.DEFAULT_PARAMS);
      assert.ok(side === "long" ? s.stop >= prev : s.stop <= prev, `${side} step ${i}: ${prev} → ${s.stop}`);
      assert.equal(s.stop, M.toTick(s.stop, 0.05), "always on the tick");
    }
  }
});

test("no bars at all: a wide, flagged stand-in — and it gives way to the measured band only by tightening", () => {
  let s = T.start(/** @type {any} */ ({ side: "long", entry: 200, qty: 75 }), /** @type {any} */ (ctx0({ last: 200, atr: null, fallbackPct: 25 })), T.DEFAULT_PARAMS);
  assert.equal(s.fallback, true);
  assert.equal(s.stop, 150);
  assert.match(/** @type {NonNullable<typeof s.reason>} */ (s.reason), /wide stand-in of 25%/);
  s = T.step(s, /** @type {any} */ (ctx0({ last: 205, atr: 3 })), T.DEFAULT_PARAMS);
  assert.equal(s.fallback, false);
  assert.ok(s.stop > 150 && s.stop < 205);
});

test("the size gives way to the risk limit, in whole lots — the stop is not pulled in", () => {
  assert.equal(T.sizeFor({ entry: 1000, stop: 994.4, maxRisk: 1000, costPerShare: 0.6 }), 161);
  assert.equal(T.sizeFor({ entry: 200, stop: 150, maxRisk: 5000, costPerShare: 1, lot: 75 }), 75);
  assert.equal(T.sizeFor({ entry: 200, stop: 150, maxRisk: 3000, costPerShare: 1, lot: 75 }), 0, "not even one lot fits");
  assert.equal(T.sizeFor({ entry: 100, stop: 100, maxRisk: 100 }), 0);
});

test("optional partial booking asks once, at its level, for its share", () => {
  const p = T.cleanParams({ bookAt: 2, bookFraction: 0.5 });
  let s = T.start(/** @type {any} */ ({ side: "long", entry: 1000, qty: 100 }), /** @type {any} */ (ctx0()), p);
  s = T.step(s, /** @type {any} */ (ctx0({ last: 1000 + s.R * 1.5 })), p);
  assert.equal(s.book, undefined);
  s = T.step(s, /** @type {any} */ (ctx0({ last: 1000 + s.R * 2.1 })), p);
  assert.deepEqual(s.book, { qty: 50 });
  s = T.step(s, /** @type {any} */ (ctx0({ last: 1000 + s.R * 2.5 })), p);
  assert.equal(s.book, undefined, "once");
  assert.equal(T.cleanParams({ pct: 5, mult: /** @type {any} */ ("x"), tightenFrom: 4, tightenFull: 2 }).pct, 0.95);
  assert.equal(T.cleanParams({ tightenFrom: 4, tightenFull: 2 }).tightenFull, 5);
});

/* --------------------------------------------------------------- context */

test("the view at a bar uses nothing after that bar", () => {
  const bars = S.sessions({ seed: 21, days: 6 });
  const cut = 300;
  const whole = C.build(bars, { minutes: 5 });
  const part = C.build(bars.slice(0, cut + 1), { minutes: 5 });
  for (const side of ["long", "short"]) {
    const a = C.at(whole, cut, side);
    const b = C.at(part, cut, side);
    near(a.atr, b.atr, 1e-9);
    assert.equal(a.atrHigher, b.atrHigher);
    assert.deepEqual(a.levels, b.levels);
    assert.deepEqual(a.fading, b.fading);
  }
});

test("levels are real ones on the protective side only: supports below a long, resistances above a short", () => {
  const bars = S.sessions({ seed: 4, days: 3 });
  const f = C.build(bars, { minutes: 5 });
  const i = bars.length - 20;
  const last = bars[i].c;
  const sup = C.levels(f, i, "long");
  const res = C.levels(f, i, "short");
  assert.ok(sup.length > 0 && res.length > 0);
  assert.ok(sup.every((l) => l.price < last));
  assert.ok(res.every((l) => l.price > last));
  assert.ok([...sup, ...res].every((l) => typeof l.name === "string" && l.name.length > 2));
  assert.ok([...sup, ...res].some((l) => /previous/.test(l.name)), "yesterday's levels are among them");
});
