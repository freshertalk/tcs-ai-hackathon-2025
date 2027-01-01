"use strict";
// The live intraday call and the long-term view.

const test = require("node:test");
const assert = require("node:assert/strict");

const { liveCall, sessionAt, tradeTime, buildTape, fastRead, barStart } = require("../market/intraday");
const { longTermView, cagr } = require("../market/longterm");
const { analyze } = require("../market/analyze");
const { buildVerdict } = require("../market/verdict");
const I = require("../market/indicators");
const { surely } = require("./helpers/surely");

// Thursday 12 Nov 2026, at a given IST clock time
const at = (/** @type {string} */ hhmm) => Date.parse(`2026-11-12T${hhmm}:00+05:30`);

/**
 * 5-minute bars from 09:15, one per price.
 * @param {any[]} prices
 */
function tape(prices, { vol = 1000, spread = 0.3 } = {}) {
  return prices.map((/** @type {number} */ p, /** @type {number} */ i) => {
    const m = 9 * 60 + 15 + i * 5;
    const t = `2026-11-12T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+0530`;
    const o = i === 0 ? p : prices[i - 1];
    return { t, o, h: Math.max(o, p) + spread, l: Math.min(o, p) - spread, c: p, v: typeof vol === "function" ? /** @type {(i: number) => number} */ (vol)(i) : vol };
  });
}
const ramp = (/** @type {number} */ from, /** @type {number} */ step, /** @type {number} */ n) => Array.from({ length: n }, (_, i) => from + i * step);
const quoteFor = (/** @type {any[]} */ bars, /** @type {number} */ last, extra = {}) => ({
  last,
  open: bars[0].o,
  high: Math.max(last, ...bars.map((/** @type {{ h: any; }} */ b) => b.h)),
  low: Math.min(last, ...bars.map((/** @type {{ l: any; }} */ b) => b.l)),
  prevClose: bars[0].o,
  volume: bars.reduce((/** @type {any} */ s, /** @type {{ v: any; }} */ b) => s + b.v, 0),
  time: null,
  ...extra,
});
const done = { t: "2026-11-11", o: 99, h: 101, l: 98, c: 100, v: 500000 };
const call = (/** @type {any} */ bars, /** @type {number} */ last, /** @type {string} */ hhmm, /** @type {{ quote?: any }} */ extra = {}) =>
  liveCall({ bars, quote: quoteFor(bars, last, extra.quote), atr: 5, done, pivots: I.pivots(done), nowMs: at(hhmm), avgVolume: 500000, ...extra, ...(extra.quote ? { quote: quoteFor(bars, last, extra.quote) } : {}) });

/**
 * @param {unknown} obj
 */
function assertFinite(obj, path = "x") {
  if (obj === null || obj === undefined) return;
  if (typeof obj === "number") assert.ok(Number.isFinite(obj), `${path} is ${obj}`);
  else if (Array.isArray(obj)) obj.forEach((v, i) => assertFinite(v, `${path}[${i}]`));
  else if (typeof obj === "object") Object.entries(obj).forEach(([k, v]) => assertFinite(v, `${path}.${k}`));
}

/* ------------------------------------------------------------- the clock */

test("the session clock: each part of the NSE day, in IST", () => {
  const phase = (/** @type {string} */ t) => sessionAt(at(t)).phase;
  assert.equal(phase("09:05"), "preopen");
  assert.equal(phase("09:15"), "opening");
  assert.equal(phase("09:29"), "opening");
  assert.equal(phase("09:30"), "morning");
  assert.equal(phase("11:30"), "midday");
  assert.equal(phase("13:30"), "afternoon");
  assert.equal(phase("14:45"), "late");
  assert.equal(phase("15:15"), "squareoff");
  assert.equal(phase("15:30"), "closed");
  assert.equal(phase("08:00"), "closed");
  assert.equal(sessionAt(Date.parse("2026-11-14T10:30:00+05:30")).phase, "closed", "Saturday");

  const s = sessionAt(at("10:50"));
  assert.equal(s.ist, "10:50");
  assert.equal(s.open, true);
  assert.equal(s.entries, true);
  assert.equal(s.minutesToCutoff, 235);
  // counted to the broker's square-off for that date: 3:12 PM in a closing-auction stock (the default), 3:25 PM in the rest
  assert.equal(s.minutesToSquareOff, 262);
  assert.equal(s.squareOffClock, "3:12 PM");
  const other = sessionAt(at("10:50"), { cas: false });
  assert.deepEqual([other.minutesToSquareOff, other.squareOffClock], [275, "3:25 PM"]);
  assert.equal(sessionAt(at("15:13")).phase, "squareoff");
  assert.match(sessionAt(at("15:13")).note, /closes open intraday \(MIS\) positions automatically from 3:12 PM; continuous trading in this stock ends at 3:15 PM/);
  assert.equal(sessionAt(at("15:13"), { cas: false }).phase, "late", "a stock with no closing auction has until 3:25 PM");
  // before the closing auction existed the desk counted to 3:15 PM
  const old = sessionAt(Date.parse("2026-07-31T10:50:00+05:30"));
  assert.deepEqual([old.minutesToSquareOff, old.squareOffClock], [265, "3:15 PM"]);
  assert.equal(s.elapsedPct, 25);
  assert.equal(sessionAt(at("14:50")).entries, false);
  assert.equal(sessionAt(at("14:50")).minutesToCutoff, 0);
});

test("Kite trade times are read as IST", () => {
  assert.equal(tradeTime("2026-11-12 10:15:00"), Date.parse("2026-11-12T04:45:00Z"));
  assert.equal(tradeTime("2026-11-12T10:15:00+05:30"), Date.parse("2026-11-12T04:45:00Z"));
  assert.equal(tradeTime(null), null);
  assert.equal(tradeTime("rubbish"), null);
});

/* -------------------------------------------------------------- the call */

test("steady buying above VWAP and the opening range → Long in play, with a stop and targets", () => {
  const bars = tape(ramp(100, 0.12, 16)); // 09:15 → 10:30, 100 → 101.8
  const c = call(bars, 101.9, "10:32");
  assert.equal(c.available, true);
  assert.equal(c.state, "long");
  assert.equal(c.bias, "long");
  assert.ok(surely(c.score) >= 35);
  assert.match(surely(c.headline), /Long — in play/);
  assert.equal(surely(c.plan).side, "long");
  assert.equal(surely(c.plan).entry, 101.9);
  assert.ok(surely(surely(c.plan).stop) < surely(c.plan).entry);
  // 30 Dec 2026: one plan rule (market/planner.js): the stop outside the day's noise, the target worth more than the risk after costs
  assert.ok(surely(c.plan).entry - surely(surely(c.plan).stop) >= 0.35 * 5 - 0.03, "the stop is at least 0.35 of a normal day away");
  assert.deepEqual(surely(c.plan).targets.map((t) => t.label), ["1", "2"]);
  assert.ok(surely(surely(c.plan).targets[0].rr) > 1 && surely(c.plan).targets[1].price > surely(c.plan).targets[0].price);
  assert.equal(surely(c.plan).no, null);
  assert.ok(surely(surely(c.movement).vsVwapPct) > 0 && surely(surely(c.movement).fromOpenPct) > 0 && surely(surely(c.movement).m30Pct) > 0);
  assert.equal(c.session.phase, "morning");
});

test("steady selling below VWAP and the opening range → Short in play, mirrored", () => {
  const bars = tape(ramp(100, -0.12, 16));
  const c = call(bars, 98.1, "10:32");
  assert.equal(c.state, "short");
  assert.ok(surely(c.score) <= -35);
  assert.ok(surely(surely(c.plan).stop) > surely(c.plan).entry);
  assert.ok(surely(c.plan).targets.every((t) => t.price < surely(c.plan).entry && t.price > 0));
  assert.ok(surely(c.notes).some((n) => /intraday-only/.test(n)), "the cash-market short rule is stated");
});

test("leaning up but still under the opening-range high → wait for the trigger, do not anticipate", () => {
  // a first 15 minutes of 99.5 – 101.1, then a steady climb that has not cleared it yet
  const bars = tape([100, 101, 99.6, ...ramp(99.8, 0.09, 12)]);
  const c = call(bars, 101, "10:27", /** @type {any} */ ({ atr: 6 }));
  assert.equal(c.bias, "long");
  assert.equal(c.state, "wait-long");
  assert.match(surely(c.headline), /long only above/);
  assert.equal(surely(c.plan).entry, surely(c.triggers).long);
  assert.ok(surely(c.plan).entry > 101, "the entry is the trigger, not the current price");
  assert.equal(surely(c.plan).entryNote, "only if it trades there");
  // 30 Dec 2026: behind an opening range of 97.2 – 103.3 the stop is so far away that even a strong run pays less than it risks: said, not offered
  const wide = call(tape([100, 103, 97.5, ...ramp(98, 0.2, 24)]), 102.7, "11:25");
  assert.equal(wide.state, "no-trade");
  assert.equal(wide.plan, null);
  assert.match(surely(wide.headline), /the stop would be too far/);
});

test("a move that has run too far from its stop level → wait for a pullback instead of chasing", () => {
  const bars = tape(ramp(100, 0.5, 16)); // +7.5 in 75 minutes with ATR 4
  const c = call(bars, 108, "10:32");
  assert.equal(c.state, "wait-long");
  assert.match(surely(c.headline), /pullback/);
  assert.ok(surely(c.plan).entry < 108);
  assert.ok(surely(c.notes).some((n) => /range is already/.test(n)));
});

test("a flat, directionless tape → Wait, with both triggers and no plan", () => {
  const bars = tape([100, 100.1, 99.9, 100, 100.05, 99.95, 100, 100.1, 99.9, 100, 100, 100.05]);
  const c = call(bars, 100, "10:15");
  assert.equal(c.state, "wait");
  assert.equal(c.bias, "none");
  assert.equal(c.plan, null);
  assert.ok(surely(surely(c.triggers).long) > surely(surely(c.triggers).short));
  assert.ok(Math.abs(surely(c.score)) < 35);
});

test("31 Dec 2026: with too little of the day left no trigger is offered, by the same rule as every plan", () => {
  const prices = Array.from({ length: 51 }, (_, i) => 100 + (i % 2 ? 0.1 : -0.1));
  const c = call(tape(prices), 100, "13:31");
  assert.equal(c.state, "no-trade", c.headline);
  assert.ok(surely(c.triggers).shut, "the levels are kept for the chart, marked as no entry");
  const early = call(tape(prices.slice(0, 12)), 100, "10:15");
  assert.equal(early.state, "wait");
  assert.equal(surely(early.triggers).shut || null, null);
});

test("a gap up that is being sold: short bias, but no short until the opening-range low breaks", () => {
  // the shape of the user's screenshot: +6% gap, opens near the high, fades toward the low
  const prices = [464, 460, 455, ...ramp(456, -0.12, 17)];
  const bars = tape(prices, { spread: 1.5 });
  const orLow = Math.min(...bars.slice(0, 3).map((/** @type {{ l: any; }} */ b) => b.l));
  const last = orLow + 1.2;
  const c = liveCall(/** @type {any} */ ({
    bars,
    quote: { last, open: 464, high: 466.8, low: 450.1, prevClose: 436.35, volume: 14600000, time: "2026-11-12 10:50:40" },
    atr: 15,
    done: { t: "2026-11-11", o: 430, h: 440, l: 428, c: 436.35, v: 9000000 },
    pivots: I.pivots(/** @type {any} */ ({ h: 440, l: 428, c: 436.35 })),
    circuit: { upper: 523.6, lower: 349.1 },
    nowMs: at("10:50"),
    dailyDirection: "neutral",
    avgVolume: 9000000,
  }));
  assert.equal(c.bias, "short");
  assert.equal(c.state, "wait-short");
  assert.equal(surely(c.plan).entry, surely(c.triggers).short);
  assert.ok(surely(surely(c.plan).stop) > surely(c.plan).entry);
  assert.ok(surely(c.notes).some((n) => /gap/.test(n) && /giving it back/.test(n)));
  assert.equal(surely(c.movement).gapPct, 6.34);
  assert.ok(surely(surely(c.movement).volumePace) > 1, "heavy volume for the time of day");
});

/* ------------------------------------------------- reasons to stand down */

test("the first 15 minutes: no trade, whatever the tape says", () => {
  const c = call(tape([100, 100.8]), 101.2, "09:22");
  assert.equal(c.state, "no-trade");
  assert.match(surely(c.headline), /opening range is forming/);
  assert.equal(c.plan, null);
});

test("after 2:45 PM: no fresh entries; after 3:15 PM: square-off window", () => {
  const bars = tape(ramp(100, 0.04, 66));
  const late = call(bars, 102.9, "14:50");
  assert.equal(late.state, "no-trade");
  assert.match(surely(late.headline), /No fresh entries/);
  assert.equal(late.plan, null);
  assert.equal(late.bias, "long", "the reading is still shown, only the entry is refused");
  const sq = call(bars, 102.9, "15:17");
  assert.match(surely(sq.headline), /square-off/);
});

test("market closed, weekend, or no bars today → no live call, with the reason", () => {
  const bars = tape(ramp(100, 0.1, 10));
  assert.equal(call(bars, 101, "17:00").available, false);
  assert.match(surely(call(bars, 101, "17:00").reason), /closed/);
  assert.equal(call(bars, 101, "09:10").available, false);
  const holiday = liveCall(/** @type {any} */ ({ bars: [], quote: { last: 100 }, atr: 4, done, nowMs: at("11:00") }));
  assert.equal(holiday.available, false);
  assert.match(surely(holiday.reason), /No trades today/);
  assert.equal(liveCall({ bars, quote: null, atr: 4, done, nowMs: at("11:00") }).available, false);
  assert.equal(liveCall(/** @type {any} */ ({ bars, quote: { last: 100 }, atr: 4, done, nowMs: Date.parse("2026-11-14T11:00:00+05:30") })).available, false);
});

test("a stale last trade → no trade (thin stock or delayed feed)", () => {
  const bars = tape(ramp(100, 0.12, 16));
  const fresh = call(bars, 101.9, "10:32", { quote: { time: "2026-11-12 10:31:50" } });
  assert.equal(fresh.state, "long");
  assert.equal(surely(fresh.movement).quoteAgeSec, 10);
  const stale = call(bars, 101.9, "10:32", { quote: { time: "2026-11-12 10:20:00" } });
  assert.equal(stale.state, "no-trade");
  assert.match(surely(stale.headline), /last trade is old/);
});

test("circuit limits: no long close under the upper circuit, nothing at all when locked", () => {
  const bars = tape(ramp(100, 0.12, 16));
  const roomy = call(bars, 101.9, "10:32", /** @type {any} */ ({ circuit: { upper: 110, lower: 90 } }));
  assert.equal(roomy.state, "long");
  const tight = call(bars, 101.9, "10:32", /** @type {any} */ ({ circuit: { upper: 102.8, lower: 90 } }));
  assert.equal(tight.state, "no-trade");
  assert.match(surely(tight.headline), /too close to the upper circuit/);
  const locked = call(bars, 101.9, "10:32", /** @type {any} */ ({ circuit: { upper: 101.95, lower: 90 } }));
  assert.match(surely(locked.headline), /at the upper circuit/);

  // targets never go beyond the circuit
  const capped = call(bars, 101.9, "10:32", /** @type {any} */ ({ circuit: { upper: 104.5, lower: 90 } }));
  if (capped.plan) capped.plan.targets.forEach((t) => assert.ok(t.price < 104.5));
});

test("midday needs a stronger reading than the morning", () => {
  const bars = tape(ramp(100, 0.02, 40));
  assert.equal(call(bars.slice(0, 16), 100.4, "10:32").threshold, 35);
  assert.equal(call(bars, 100.9, "12:30").threshold, 45);
});

test("a day trade against the daily trend is flagged", () => {
  const bars = tape(ramp(100, 0.12, 16));
  const c = call(bars, 101.9, "10:32", /** @type {any} */ ({ dailyDirection: "bearish" }));
  assert.equal(c.withDaily, "against");
  assert.ok(surely(c.notes).some((n) => /against the daily trend/.test(n)));
  assert.equal(call(bars, 101.9, "10:32", /** @type {any} */ ({ dailyDirection: "bullish" })).withDaily, "with");
});

test("the score is the sum of its visible factors, each within its own weight", () => {
  const c = call(tape(ramp(100, 0.12, 16)), 101.9, "10:32");
  assert.equal(surely(c.factors).reduce((s, f) => s + f.max, 0), 100);
  surely(c.factors).forEach((f) => assert.ok(Math.abs(f.pts) <= f.max, `${f.name}: ${f.pts} within ±${f.max}`));
  assert.equal(Math.max(-100, Math.min(100, surely(c.factors).reduce((s, f) => s + f.pts, 0))), c.score);
});

test("FUZZ: 500 random tapes and clock times — every call is well-formed and every plan is coherent", () => {
  let s = 987654;
  const rnd = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  const states = /** @type {Record<string, number>} */ ({});
  for (let k = 0; k < 500; k += 1) {
    const n = 1 + Math.floor(rnd() * 74);
    const base = 5 + rnd() * 3000;
    const atr = base * (0.01 + rnd() * 0.04);
    const drift = (rnd() - 0.5) * atr * 0.08;
    let p = base;
    const prices = Array.from({ length: n }, () => (p = Math.max(1, p + drift + (rnd() - 0.5) * atr * 0.12)));
    const bars = tape(prices, /** @type {any} */ ({ spread: atr * 0.03, vol: () => 500 + Math.floor(rnd() * 5000) }));
    const last = Math.max(0.5, prices[n - 1] + (rnd() - 0.5) * atr * 0.1);
    const mins = 9 * 60 + Math.floor(rnd() * 420); // 09:00 – 16:00
    const hhmm = `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
    const band = [0.05, 0.1, 0.2][Math.floor(rnd() * 3)];
    const circuit = rnd() < 0.6 ? { upper: base * (1 + band), lower: base * (1 - band) } : null;
    const c = liveCall({
      bars,
      prior: rnd() < 0.5 ? tape(ramp(base, 0, 40)) : [],
      quote: { ...quoteFor(bars, last), prevClose: base * (1 + (rnd() - 0.5) * 0.06), avgPrice: surely(rnd() < 0.5 ? base : null) },
      atr,
      done: { t: "2026-11-11", o: base, h: base + atr / 2, l: base - atr / 2, c: base, v: 100000 },
      pivots: I.pivots(/** @type {any} */ ({ h: base + atr / 2, l: base - atr / 2, c: base })),
      circuit: /** @type {any} */ (circuit),
      nowMs: at(hhmm),
      dailyDirection: ["bullish", "bearish", "neutral"][Math.floor(rnd() * 3)],
      avgVolume: rnd() < 0.8 ? 200000 : null,
      market: rnd() < 0.5 ? { tide: { score: Math.round((rnd() - 0.5) * 200), label: "x", summary: "s." }, nifty: { fromOpenPct: (rnd() - 0.5) * 3 }, vix: { changePct: (rnd() - 0.5) * 30 }, world: rnd() < 0.3 ? { mood: rnd() < 0.5 ? "risk_off" : "risk_on", time: "08:55", headline: "h" } : null } : null,
    });
    assertFinite(c, `case ${k}`);
    if (!c.available) {
      assert.equal(typeof c.reason, "string");
      assert.equal(c.session.open, false, `case ${k}: with bars and a quote, only a closed session gives no call`);
      continue;
    }
    states[surely(c.state)] = (states[surely(c.state)] || 0) + 1;
    assert.ok(["long", "short", "wait-long", "wait-short", "wait", "no-trade"].includes(surely(c.state)), `case ${k}`);
    assert.ok(surely(c.score) >= -100 && surely(c.score) <= 100);
    assert.equal(typeof c.headline, "string");
    assert.ok(surely(surely(c.triggers).long) > surely(surely(c.triggers).short), `case ${k}`);
    if (!c.session.entries) assert.equal(c.state, "no-trade", `case ${k}: no entries in phase ${c.session.phase}`);
    if (c.state === "no-trade" || c.state === "wait") assert.equal(c.plan, null, `case ${k}`);
    else {
      const pl = c.plan;
      assert.equal(surely(pl).side, surely(c.state).replace("wait-", ""), `case ${k}`);
      if (surely(pl).side === "long") {
        assert.ok(surely(surely(pl).stop) < surely(pl).entry, `case ${k}: long stop ${surely(pl).stop} must be under entry ${surely(pl).entry}`);
        surely(pl).targets.forEach((t) => assert.ok(t.price > surely(pl).entry && (!circuit || t.price < circuit.upper), `case ${k}`));
        surely(pl).nextLevels.forEach((l) => assert.ok(surely(l.price) > surely(pl).entry, `case ${k}`));
      } else {
        assert.ok(surely(surely(pl).stop) > surely(pl).entry, `case ${k}: short stop ${surely(pl).stop} must be over entry ${surely(pl).entry}`);
        surely(pl).targets.forEach((t) => assert.ok(t.price < surely(pl).entry && t.price > 0 && (!circuit || t.price > circuit.lower), `case ${k}`));
        surely(pl).nextLevels.forEach((l) => assert.ok(surely(l.price) < surely(pl).entry, `case ${k}`));
      }
      assert.ok(surely(pl).riskPerShare > 0, `case ${k}`);
    }
    // an entry "at the current price" really is the current price
    if (c.state === "long" || c.state === "short") assert.equal(surely(c.plan).entry, surely(c.movement).last, `case ${k}`);
  }
  assert.ok(Object.keys(states).length >= 5, JSON.stringify(states));
});

/* -------------------------------------------------------------- long term */

const dayN = (/** @type {number} */ i) => new Date(Date.UTC(2020, 0, 6) + i * 86400000).toISOString().slice(0, 10);
/**
 * @param {number} n
 */
function walk(n, { start = 100, drift = 0.05, noise = 1, seed = 7 } = {}) {
  let s = seed;
  const rnd = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  const out = [];
  let p = start;
  for (let i = 0; i < n; i += 1) {
    const o = p;
    p = Math.max(1, p * (1 + (drift + (rnd() - 0.5) * 2 * noise) / 100));
    out.push({ t: dayN(i), o, h: Math.max(o, p) * 1.003, l: Math.min(o, p) * 0.997, c: p, v: 100000 });
  }
  return out;
}
const lt = (/** @type {import("../types/market").DayBar[]} */ c, /** @type {number | undefined} */ last = undefined) => longTermView(c, /** @type {any} */ (analyze(c, { chartBars: 1 })), surely(last));

test("compound annual growth: exact on a known series, null when history is too short", () => {
  const c = Array.from({ length: 732 }, (_, i) => ({ t: dayN(i), o: 100, h: 100, l: 100, c: 100, v: 1 }));
  c[c.length - 1].c = 200; // doubled over almost exactly two years
  assert.ok(Math.abs(surely(cagr(c, 2)) - 41.4) < 0.3, String(cagr(c, 2)));
  assert.equal(cagr(c, 5), null);
});

test("long-term view: a multi-year rise reads as an uptrend, with the line that would end it", () => {
  const v = lt(walk(1400, { drift: 0.12, noise: 0.8 }));
  assert.equal(v.available, true);
  assert.equal(v.trend, "up");
  assert.equal(v.stance, "Long-term uptrend");
  assert.ok(surely(v.met) >= 5 && surely(v.met) <= surely(v.total));
  assert.ok(surely(surely(v.checks).find((c) => /200-day average$/.test(c.name))).ok);
  assert.match(surely(v.rule), /40-week average/);
  assert.ok(surely(surely(v.levels).line) > 0 && surely(surely(v.levels).ema200) > 0 && surely(surely(v.levels).week30) > 0);
  assert.ok(surely(surely(v.returns).cagr3) > 0);
  assert.equal(surely(v.returns).cagr5, null, "under four years of history");
  assert.ok(surely(v.returns).years > 3.5);
  assert.match(surely(v.caveat), /Earnings, debt, valuation/);
});

test("long-term view: a multi-year fall reads as a downtrend and says it is not a hold", () => {
  const v = lt(walk(1400, { drift: -0.1, noise: 0.8 }));
  assert.equal(v.trend, "down");
  assert.match(surely(v.rule), /not a long-term hold/);
  assert.ok(surely(surely(v.risk).maxDrawdownPct) > 40);
  assert.ok(surely(v.notes).some((n) => /fallen as much as/.test(n)));
});

test("long-term view: needs about a year of history, and survives any random series", () => {
  assert.equal(lt(walk(120)).available, false);
  for (let k = 0; k < 60; k += 1) {
    const v = lt(walk(260 + k * 37, { drift: (k % 7) * 0.05 - 0.15, noise: 0.4 + (k % 5) * 0.7, seed: k + 1 }));
    assert.equal(v.available, true);
    assertFinite(v, `long-term ${k}`);
    assert.ok(["up", "down", "mixed"].includes(surely(v.trend)));
    if (v.trend === "up") assert.ok(surely(v.checks)[0].ok, "an uptrend is never called below the 200-day average");
    if (v.trend === "down") assert.ok(!surely(v.checks)[0].ok);
  }
});

/* ------------------------------------------------- inside the desk verdict */

test("the desk verdict carries all three horizons: live intraday, swing, long term", () => {
  const c = walk(900, { drift: 0.1, noise: 2.4 });
  const lc = c[c.length - 1].c;
  const bars = tape(ramp(lc, lc * 0.001, 16));
  const quote = { last: lc * 1.017, open: lc, high: lc * 1.018, low: lc * 0.999, prevClose: lc, volume: 400000, upperCircuit: lc * 1.1, lowerCircuit: lc * 0.9 };
  const a = analyze(c, { chartBars: 1 });
  const v = buildVerdict(/** @type {any} */ ({ analysis: a, candles: c, quote, intradayBars: bars, nowMs: at("10:32") }));
  assert.equal(surely(v.day).available, true);
  assert.ok(["long", "wait-long"].includes(surely(surely(v.day).state)), surely(v.day).state);
  assert.equal(surely(v.longTerm).available, true);
  assert.ok(["bullish", "bearish", "neutral"].includes(surely(v.direction)));
  assertFinite(v);

  // no clock → no live call, but the rest of the verdict is intact
  const noClock = buildVerdict(/** @type {any} */ ({ analysis: a, candles: c, quote, intradayBars: bars }));
  assert.equal(surely(noClock.day).available, false);
  assert.equal(surely(noClock.longTerm).available, true);

  // after the close the same inputs give no live call
  const evening = buildVerdict(/** @type {any} */ ({ analysis: a, candles: c, quote, intradayBars: bars, nowMs: at("18:00") }));
  assert.equal(surely(evening.day).available, false);
  assert.match(surely(surely(evening.day).reason), /closed/);
});

test("a breakout is not 'in play' until a 5-minute bar has CLOSED beyond the opening range", () => {
  // quiet for an hour, then the forming bar pokes through the opening-range high
  const quiet = [100, 100.2, 99.9, ...Array.from({ length: 12 }, (_, i) => 100.05 + (i % 2) * 0.05)];
  const bars = tape([...quiet, 100.3]); // the 16th bar began at 10:30 and is still forming
  const poke = liveCall({ bars, prior: tape(ramp(99, 0.02, 40)), quote: quoteFor(bars, 101.2), atr: 4, done, pivots: I.pivots(done), nowMs: at("10:32"), avgVolume: 500000 });
  assert.equal(surely(poke.triggers).closedAbove, false);
  if (poke.bias === "long") {
    assert.equal(poke.state, "wait-long");
    assert.match(surely(poke.headline), /not yet confirmed/);
    assert.equal(surely(poke.plan).entryNote, "after a 5-minute close above it");
  } else assert.equal(poke.state, "wait");

  // the same price once that bar has closed above the range
  const closedBars = tape([...quiet, 101.1, 101.2]);
  const confirmed = liveCall({ bars: closedBars, prior: tape(ramp(99, 0.02, 40)), quote: quoteFor(closedBars, 101.2), atr: 4, done, pivots: I.pivots(done), nowMs: at("10:37"), avgVolume: 500000 });
  assert.equal(surely(confirmed.triggers).closedAbove, true);
  assert.equal(confirmed.state, "long");
});

test("bar times with Kite's +0530 zone are read correctly", () => {
  assert.equal(barStart("2026-11-12T09:15:00+0530"), Date.parse("2026-11-12T03:45:00Z"));
  assert.equal(barStart("2026-11-12T09:15:00+05:30"), Date.parse("2026-11-12T03:45:00Z"));
  assert.equal(barStart("nonsense"), null);
});

test("the tape for the intraday chart: times, OHLC, running VWAP and the opening range", () => {
  const bars = tape([100, 101, 102, 103], { vol: 1000 });
  const t = buildTape(bars, { prevClose: 99.5 });
  assert.equal(surely(t).date, "2026-11-12");
  assert.deepEqual(surely(t).bars.map((b) => b.t), ["09:15", "09:20", "09:25", "09:30"]);
  assert.equal(surely(t).bars[3].c, 103);
  assert.ok(surely(surely(t).bars[3].w) > surely(surely(t).bars[0].w), "VWAP rises with price");
  assert.equal(surely(t).orHigh, 102.3);
  assert.equal(surely(t).orLow, 99.7);
  assert.equal(surely(t).prevClose, 99.5);
  assert.equal(buildTape([]), null);
  assert.equal(surely(buildTape(tape([100]))).orHigh, null, "no opening range from a single bar");
});

test("the market's tide moves the score, visibly: with it, against it, and not at all when unknown", () => {
  const bars = tape(ramp(100, 0.12, 16));
  const alone = call(bars, 101.9, "10:32");
  assert.equal(alone.marketAdj, 0);
  assert.deepEqual(alone.marketFactors, []);
  assert.equal(alone.score, alone.tapeScore);

  const tide = (/** @type {number} */ score, /** @type {number} */ fromOpenPct) => ({ tide: { score, label: score > 0 ? "Rising" : "Falling", summary: `${score > 0 ? "Rising" : "Falling"} tide (${score}).` }, nifty: { fromOpenPct }, vix: { changePct: 1 } });
  const withIt = call(bars, 101.9, "10:32", /** @type {any} */ ({ market: tide(80, 0.2) }));
  const against = call(bars, 101.9, "10:32", /** @type {any} */ ({ market: tide(-80, -0.9) }));
  assert.equal(withIt.tapeScore, alone.tapeScore, "the tape reading itself does not change");
  assert.deepEqual(withIt.factors, alone.factors);
  assert.equal(surely(withIt.marketFactors)[0].pts, 6);
  assert.equal(surely(against.marketFactors)[0].pts, -6);
  // the stock is +1.9% since its open: ahead of the index either way
  assert.equal(surely(withIt.marketFactors)[1].pts, 6);
  assert.equal(surely(against.marketFactors)[1].pts, 7);
  assert.match(surely(withIt.marketFactors)[1].reading, /stock \+1\.90% vs Nifty \+0\.20%/);
  assert.equal(withIt.score, Math.min(100, surely(alone.tapeScore) + 12));
  assert.equal(against.score, Math.min(100, surely(alone.tapeScore) + 1));
  assert.ok(surely(against.notes).some((n) => /market is falling/.test(n) && /swims against/.test(n)));
  assert.ok(!surely(withIt.notes).some((n) => /swims against/.test(n)));

  // a stock lagging a strongly rising index loses on both counts, and the bias follows the final score
  const lagging = call(tape(ramp(100, 0.03, 16)), 100.5, "10:32", /** @type {any} */ ({ atr: 4, market: tide(-100, 2.0) }));
  assert.equal(surely(lagging.marketFactors)[0].pts, -8);
  assert.equal(surely(lagging.marketFactors)[1].pts, -7);
  assert.equal(lagging.score, Math.max(-100, surely(lagging.tapeScore) - 15));
  assert.equal(lagging.bias, lagging.score >= 35 ? "long" : lagging.score <= -35 ? "short" : "none");
});

test("India VIX and a contrary world brief are mentioned — never scored", () => {
  const bars = tape(ramp(100, 0.12, 16));
  const m = { tide: { score: 0, label: "Slack", summary: "Slack tide (0)." }, nifty: { fromOpenPct: 1.9 }, vix: { changePct: 9.5 }, world: { mood: "risk_off", time: "08:55", headline: "US fell, crude up" } };
  const c = call(bars, 101.9, "10:32", /** @type {any} */ ({ market: m }));
  assert.equal(c.marketAdj, 0);
  assert.equal(c.score, c.tapeScore);
  assert.ok(surely(c.notes).some((n) => /India VIX is up 9\.5% today/.test(n)));
  const world = surely(c.notes).find((n) => /World cues at 08:55 read risk-off/.test(n));
  assert.match(surely(world), /US fell, crude up/);
  assert.match(surely(world), /web search/, "it says where it came from");
  const agree = call(bars, 101.9, "10:32", /** @type {any} */ ({ market: { ...m, world: { ...m.world, mood: "risk_on" } } }));
  assert.ok(!surely(agree.notes).some((n) => /World cues/.test(n)), "a brief that agrees with the trade needs no warning");
  const calm = call(bars, 101.9, "10:32", /** @type {any} */ ({ market: { ...m, vix: { changePct: 2 }, world: null } }));
  assert.ok(!surely(calm.notes).some((n) => /VIX/.test(n)));
});

/* ---------------------------------------------------------- early warnings */

const at5 = (/** @type {number} */ i) => {
  const m = 9 * 60 + 15 + i * 5;
  return `2026-11-12T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+0530`;
};
const ohlc = (/** @type {[any, any, any, any][] | number[][]} */ rows) => rows.map(([o, h, l, c], /** @type {any} */ i) => ({ t: at5(i), o, h, l, c, v: 1000 }));
const ids = (/** @type {{ available?: boolean; session?: import("../market/intraday").SessionAtOut; state?: string | undefined; side?: string | undefined; headline?: string | undefined; detail?: string | undefined; score?: number | undefined; tapeScore?: number | undefined; marketAdj?: number | undefined; marketFactors?: import("../market/intraday").Factor[] | undefined; threshold?: number | undefined; bias?: string | undefined; withDaily?: string | undefined; factors?: import("../market/intraday").Factor[] | undefined; early: any; weakening?: boolean | undefined; tapeSpeed?: { last30s: number | null; last60s: number | null; last3min: number | null; } | null | undefined; fast?: import("../market/intraday").FastReadResult | null | undefined; plan?: import("../market/intraday").Plan | null | undefined; triggers?: import("../market/intraday").Triggers | undefined; movement?: import("../market/intraday").Movement | undefined; notes?: string[] | undefined; reason?: string | undefined; }} */ c) => c.early.map((/** @type {{ id: any; }} */ e) => e.id);

test("a clean trend raises no early warning", () => {
  const c = call(tape(ramp(100, 0.12, 16)), 101.9, "10:32");
  assert.deepEqual(c.early, []);
  assert.equal(c.weakening, false);
  assert.ok(!/Early warning/.test(surely(c.detail)));
});

test("a breakout that falls back inside the opening range is flagged as failed", () => {
  // up through the range to 102, then all the way back under it and under VWAP
  const bars = tape([100, 100.2, 100.1, 100.6, 101.2, 101.8, 102.0, 101.6, 101.0, 100.5, 100.2, 100.0]);
  const c = call(bars, 99.9, "10:17");
  const w = surely(c.early).find((e) => e.id === "failed-breakout");
  assert.ok(w, JSON.stringify(ids(/** @type {any} */ (c))));
  assert.equal(w.against, "long");
  assert.match(w.text, /failed breakout/);
  assert.ok(!ids(/** @type {any} */ (c)).includes("failed-breakdown"));
  // the mirror image
  const down = tape([100, 99.8, 99.9, 99.4, 98.8, 98.2, 98.0, 98.4, 99.0, 99.5, 99.8, 100.0]);
  const d = call(down, 100.1, "10:17");
  assert.equal(surely(surely(d.early).find((e) => e.id === "failed-breakdown")).against, "short");
});

test("falling through the last swing low breaks the run of higher lows — the first sign an up-move is over", () => {
  // two rising swing lows (100.6 then 101.7), a new high at 103.1, then a drop through 101.7
  const bars = ohlc([
    [100.0, 100.5, 99.9, 100.4],
    [100.4, 101.2, 100.3, 101.1],
    [101.1, 101.9, 101.0, 101.8],
    [101.8, 101.85, 101.0, 101.1],
    [101.1, 101.2, 100.6, 100.8],
    [100.8, 101.6, 100.7, 101.5],
    [101.5, 101.9, 101.4, 102.3],
    [102.3, 103.0, 102.2, 102.9],
    [102.9, 102.95, 102.2, 102.3],
    [102.3, 101.9, 101.7, 101.9],
    [101.9, 102.6, 101.8, 102.5],
    [102.5, 103.1, 101.9, 103.0],
    [103.0, 103.05, 101.2, 101.3], // still forming
  ]);
  const before = call(bars.slice(0, 12), 103.0, "10:16");
  assert.ok(!ids(/** @type {any} */ (before)).includes("structure-down"), "while the lows keep rising there is nothing to warn about");
  const c = call(bars, 101.3, "10:17");
  const w = surely(c.early).find((e) => e.id === "structure-down");
  assert.ok(w, JSON.stringify(ids(/** @type {any} */ (c))));
  assert.match(w.text, /swing low \(₹101\.70\)/);
  assert.equal(w.against, "long");
});

test("tape speed: a rush in the last minute is a warning, and it marks an open trade as weakening", () => {
  const bars = tape(ramp(100, 0.12, 16));
  const calm = call(bars, 101.9, "10:32", /** @type {any} */ ({ micro: { d30: 0.05, d60: 0.1, d180: 0.2 } }));
  assert.deepEqual(calm.early, []);
  // ATR is 5: a 0.6 drop in sixty seconds is 12% of a normal day's range
  const rush = call(bars, 101.9, "10:32", /** @type {any} */ ({ micro: { d30: -0.4, d60: -0.6, d180: -0.5 } }));
  assert.equal(rush.state, "long", "an early warning never flips the call by itself…");
  assert.deepEqual(ids(/** @type {any} */ (rush)), ["tape-down"]);
  assert.equal(rush.weakening, true, "…but the open long is marked as weakening");
  assert.match(surely(rush.detail), /Early warning: Dropping fast: -0\.60 in the last minute — 12% of a normal day's range/);
  // the same rush is not a threat to a short, and a rush upward is
  const up = call(tape(ramp(100, -0.12, 16)), 98.1, "10:32", /** @type {any} */ ({ micro: { d60: 0.6 } }));
  assert.equal(up.state, "short");
  assert.equal(surely(up.early)[0].id, "tape-up");
  assert.equal(up.weakening, true);
  const withIt = call(tape(ramp(100, -0.12, 16)), 98.1, "10:32", /** @type {any} */ ({ micro: { d60: -0.6 } }));
  assert.equal(withIt.weakening, false, "selling that speeds up does not threaten a short");
});

test("price sitting on VWAP is called out as a test of the day's fair price", () => {
  const bars = tape([100, 100.1, 99.9, 100, 100.05, 99.95, 100, 100.1, 99.9, 100, 100, 100.05]);
  const c = call(bars, 100.01, "10:17");
  const w = surely(c.early).find((e) => e.id === "vwap-test");
  assert.ok(w, JSON.stringify(ids(/** @type {any} */ (c))));
  assert.equal(w.against, "either");
  assert.equal(c.weakening, false);
});

/* --------------------------------------------------------- 1-minute tape */

const at1 = (/** @type {number} */ i) => {
  const m = 9 * 60 + 15 + i;
  return `2026-11-12T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+0530`;
};
const minuteBars = (/** @type {any[]} */ closes, vol = 1000) => closes.map((/** @type {number} */ c, /** @type {number} */ i) => ({ t: at1(i), o: i ? closes[i - 1] : c, h: Math.max(c, i ? closes[i - 1] : c) + 0.05, l: Math.min(c, i ? closes[i - 1] : c) - 0.05, c, v: typeof vol === "function" ? /** @type {(i: number) => number} */ (vol)(i) : vol }));

test("1-minute tape: the opening range is every bar before 9:30, whatever the bar size", () => {
  const t1 = buildTape(minuteBars(ramp(100, 0.02, 40)));
  assert.equal(surely(t1).bars.length, 40);
  assert.equal(surely(t1).bars[14].t, "09:29");
  // fifteen bars: 100.00 → 100.28
  assert.equal(surely(t1).orHigh, 100.33);
  assert.equal(surely(t1).orLow, 99.95);
  assert.equal(surely(buildTape(minuteBars(ramp(100, 0.02, 10)))).orHigh, null, "until 9:30 the range is still forming");
});

test("the quick 1-minute read: trend, momentum and structure", () => {
  const up = fastRead(minuteBars(ramp(100, 0.05, 60)));
  assert.equal(up.available, true);
  assert.equal(up.trend, "up");
  assert.ok(surely(up.rsi) > 70);
  assert.ok(surely(up.m15Pct) > surely(up.m5Pct) && surely(up.m5Pct) > surely(up.m1Pct) && surely(up.m1Pct) > 0);
  assert.match(surely(up.summary), /^1-minute trend up; .*RSI \d+; \+0\.\d+% in five minutes\.$/);
  const down = fastRead(minuteBars(ramp(100, -0.05, 60)));
  assert.equal(down.trend, "down");
  assert.ok(surely(down.rsi) < 30 && surely(down.m5Pct) < 0);
  // the live price stands in for the bar still forming: a sharp dip turns an up-trend into a pause
  const dip = fastRead(minuteBars(ramp(100, 0.05, 60)), { last: 101.9 });
  assert.equal(dip.trend, "up, pausing");
  assert.ok(surely(dip.m1Pct) < 0);
  // a zigzag higher has higher highs and higher lows
  const zig = [];
  for (let i = 0; i < 60; i += 1) zig.push(100 + i * 0.03 + (i % 10 < 5 ? (i % 10) * 0.08 : (10 - (i % 10)) * 0.08));
  const zigBars = zig.map((c, i) => ({ t: at1(i), o: c, h: c + 0.05, l: c - 0.05, c, v: 1000 }));
  const z = fastRead(zigBars);
  assert.equal(z.structure, "higher highs and higher lows");
  assert.ok(surely(z.swingLow) < surely(z.swingHigh), "the last swing low and high are reported for the chart");
  assert.equal(fastRead(zigBars.map((b) => ({ ...b, h: 200 - b.l, l: 200 - b.h, c: 200 - b.c, o: 200 - b.o }))).structure, "lower highs and lower lows");
  // volume in the last five minutes against the session average
  const busy = fastRead(minuteBars(ramp(100, 0.01, 40), /** @type {any} */ ((/** @type {number} */ i) => (i >= 35 ? 5000 : 1000))));
  assert.ok(surely(busy.volumeSurge) > 3);
  // too little to read, and early in the session
  assert.equal(fastRead(minuteBars([100, 100.1, 100.2])).available, false);
  const early = fastRead(minuteBars(ramp(100, 0.05, 12)));
  assert.equal(early.trend, "warming up");
  assert.equal(early.rsi, null);
});

test("the order book joins the early warnings when it tilts hard against a trade", () => {
  const bars = tape(ramp(100, 0.12, 16));
  const against = call(bars, 101.9, "10:32", /** @type {any} */ ({ micro: { d60: 0.05, flow: { pressure: -64, label: "Sellers pressing" } } }));
  assert.equal(against.state, "long");
  assert.deepEqual(ids(/** @type {any} */ (against)), ["book-down"]);
  assert.equal(against.weakening, true);
  assert.match(surely(against.early)[0].text, /tilted to sellers \(pressure -64\)/);
  const withIt = call(bars, 101.9, "10:32", /** @type {any} */ ({ micro: { d60: 0.05, flow: { pressure: 64, label: "Buyers pressing" } } }));
  assert.deepEqual(ids(/** @type {any} */ (withIt)), ["book-up"]);
  assert.equal(withIt.weakening, false, "buyers pressing is no threat to a long");
  assert.deepEqual(withIt.tapeSpeed, { last30s: null, last60s: 0.05, last3min: null });
  assert.deepEqual(ids(/** @type {any} */ (call(bars, 101.9, "10:32", /** @type {any} */ ({ micro: { d60: 0.05, flow: { pressure: 20 } } })))), []);
});

test("the 1-minute tape warns only when its averages, its structure and the last five minutes all agree", () => {
  const bars = tape(ramp(100, 0.12, 16));
  const down = { available: true, trend: "down", structure: "lower highs and lower lows", m5Pct: -0.42, rsi: 31 };
  const c = call(bars, 101.9, "10:32", /** @type {any} */ ({ fast: down }));
  assert.equal(c.state, "long");
  assert.deepEqual(ids(/** @type {any} */ (c)), ["fast-down"]);
  assert.equal(c.weakening, true);
  assert.match(surely(c.early)[0].text, /1-minute tape has turned down: lower highs and lower lows, -0\.42% in five minutes/);
  assert.equal(surely(c.fast).trend, "down", "the read itself rides along with the call");
  // two out of three is not a turn
  assert.deepEqual(ids(/** @type {any} */ (call(bars, 101.9, "10:32", /** @type {any} */ ({ fast: { ...down, trend: "down, pausing" } })))), []);
  assert.deepEqual(ids(/** @type {any} */ (call(bars, 101.9, "10:32", /** @type {any} */ ({ fast: { ...down, structure: "no clear structure" } })))), []);
  assert.deepEqual(ids(/** @type {any} */ (call(bars, 101.9, "10:32", /** @type {any} */ ({ fast: { ...down, m5Pct: 0.1 } })))), []);
  // a turn in the trade's favour is listed, but it is no threat
  const up = call(bars, 101.9, "10:32", /** @type {any} */ ({ fast: { available: true, trend: "up", structure: "higher lows", m5Pct: 0.3 } }));
  assert.deepEqual(ids(/** @type {any} */ (up)), ["fast-up"]);
  assert.equal(up.weakening, false);
  assert.equal(call(bars, 101.9, "10:32", /** @type {any} */ ({ fast: { available: false, reason: "too few bars" } })).fast, null);
  assert.equal(call(bars, 101.9, "10:32").fast, null);
});

test("a 1-minute tape going nowhere is flat, not a trend", () => {
  const flat = fastRead(minuteBars(Array.from({ length: 40 }, () => 100)));
  assert.equal(flat.trend, "flat");
  assert.equal(flat.m5Pct, 0);
});

test("30 Dec 2026: the 15-minute volume surge counts completed bars, so it does not fall at every 5-minute boundary", () => {
  // 09:15–10:55: twenty-one bars of 1,000, the last three of them at 2,000 (10:45, 10:50, 10:55)
  const prices = ramp(100, 0.05, 21);
  const full = tape(prices, /** @type {any} */ ({ vol: (/** @type {number} */ i) => (i >= 18 ? 2000 : 1000) }));
  const atEnd = surely(call(full, prices[20], "10:59", {}).movement).volumeSurge;
  // ten seconds into the 11:00 bar: 60 shares so far in it
  const withNew = [...full, { t: "2026-11-12T11:00:00+0530", o: prices[20], h: prices[20] + 0.1, l: prices[20] - 0.1, c: prices[20], v: 60 }];
  const justAfter = surely(liveCall({ bars: withNew, quote: quoteFor(withNew, prices[20]), atr: 4, done, pivots: I.pivots(done), nowMs: at("11:00") + 10000, avgVolume: 500000 }).movement).volumeSurge;
  assert.ok(surely(justAfter) >= 1.9, `it read ${justAfter} (the same three bars at twice the rest)`);
  assert.ok(Math.abs(surely(justAfter) - 2) < 0.05);
  assert.ok(surely(atEnd) > 1.4, `${atEnd}`);
});

test("the session's phase goes by the exchange's calendar: closed on a holiday, open on a Sunday with trading (31 Dec 2026)", () => {
  const noon = (/** @type {string} */ date) => sessionAt(Date.parse(`${date}T12:00:00+05:30`));
  const holiday = noon("2026-01-26"); // Republic Day, a Monday
  assert.deepEqual([holiday.phase, holiday.open, holiday.entries], ["closed", false, false]);
  assert.equal(noon("2026-02-01").open, true, "the Budget Sunday traded");
  assert.equal(noon("2026-02-08").open, false);
});
