"use strict";
// Every level the Desk names, worked out a second time (28 December 2026, docs/architecture/39-sniper-desk.md).
//
// The second count is written here from the textbook definitions and shares no code with the desk: VWAP and RSI are summed the
// long way, the pivots come from the previous session's candle, the opening range from the clock. Two hundred made-up sessions.
const test = require("node:test");
const assert = require("node:assert/strict");
const I = require("../market/indicators");
const { openingRange } = require("../market/intraday");
const { pivots: floorPivots } = require("../market/setup");
const { parseTicks, encodeTicks } = require("../market/ticker");
const { tickQuote } = require("../market/service");
const { surely } = require("./helpers/surely");

let seed = 20261228;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const near = (/** @type {number | null} */ a, /** @type {number} */ b, /** @type {number} */ tol, /** @type {string} */ what) => assert.ok(Math.abs(surely(a) - b) <= tol, `${what}: ${a} against ${b}`);
const hhmm = (/** @type {number} */ m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/**
 * A session of `mins`-minute bars from 9:15; some bars are missing, as on a stock that does not trade every minute.
 * @param {number} mins
 * @param {boolean} gaps
 */
function session(mins, gaps) {
  const out = [];
  let c = 50 + rand() * 4000;
  for (let m = 555; m < 930; m += mins) {
    const o = c;
    c = Math.max(1, o * (1 + (rand() - 0.5) * 0.01));
    if (gaps && rand() < 0.15) continue;
    out.push({ m, t: `2026-12-24T${hhmm(m)}:00+05:30`, o, h: Math.max(o, c) * (1 + rand() * 0.002), l: Math.min(o, c) * (1 - rand() * 0.002), c, v: Math.floor(rand() * 90000) });
  }
  return out;
}

test("VWAP: the traded value over the volume, from the first bar of the day, at every bar", () => {
  for (let k = 0; k < 200; k += 1) {
    const bars = session(k % 2 ? 5 : 1, k % 3 === 0);
    const got = I.vwap(bars);
    for (const i of [0, 1, 7, bars.length - 1]) {
      const upTo = bars.slice(0, i + 1);
      const vol = upTo.reduce((a, b) => a + b.v, 0);
      if (!vol) assert.equal(got[i], null);
      else near(got[i], upTo.reduce((a, b) => a + (b.v * (b.h + b.l + b.c)) / 3, 0) / vol, 1e-6 * bars[0].o, "VWAP");
    }
  }
});

test("RSI 14: Wilder's own recipe, a plain average of the first 14 changes and then thirteen parts old to one part new", () => {
  for (let k = 0; k < 200; k += 1) {
    const x = session(5, false).map((b) => b.c);
    let up = 0;
    let down = 0;
    for (let i = 1; i <= 14; i += 1) {
      const d = x[i] - x[i - 1];
      up += Math.max(0, d) / 14;
      down += Math.max(0, -d) / 14;
    }
    const got = I.rsi(x, 14);
    assert.equal(got[13], null, "not before there are 14 changes");
    for (let i = 14; i < x.length; i += 1) {
      if (i > 14) {
        const d = x[i] - x[i - 1];
        up = (up * 13 + Math.max(0, d)) / 14;
        down = (down * 13 + Math.max(0, -d)) / 14;
      }
      near(got[i], (100 * up) / (up + down), 1e-6, "RSI");
    }
  }
  assert.equal(I.rsi(new Array(20).fill(100), 14)[19], 50, "a price that never moves is in the middle, not at an end");
});

test("pivots, CPR, yesterday's high and low: both places that work them out agree with the arithmetic", () => {
  for (let k = 0; k < 200; k += 1) {
    const bars = session(5, false);
    const h = Math.max(...bars.map((b) => b.h));
    const l = Math.min(...bars.map((b) => b.l));
    const c = bars[bars.length - 1].c;
    const P = (h + l + c) / 3;
    const want = { r1: P + (P - l), s1: P - (h - P), r2: P + h - l, s2: P - h + l, r3: h + 2 * P - 2 * l, s3: l - 2 * h + 2 * P };
    const a = I.pivots(/** @type {any} */ ({ h, l, c }));
    const b = floorPivots({ h, l, c });
    near(a.p, P, 1e-6, "pivot");
    near(surely(b).pivot, P, 0.0051, "pivot, setup");
    for (const [key, v] of Object.entries(want)) {
      near(a[/** @type {keyof typeof a} */ (key)], v, 1e-6, key);
      near(surely(b)[/** @type {keyof typeof b} */ (key)], v, 0.0051, `${key}, setup`);
    }
    near(surely(b).prevHigh, h, 0.0051, "yesterday's high");
    near(surely(b).prevLow, l, 0.0051, "yesterday's low");
    const mid = (h + l) / 2;
    near(a.cprTop, Math.max(mid, 2 * P - mid), 1e-6, "CPR top");
    near(a.cprBottom, Math.min(mid, 2 * P - mid), 1e-6, "CPR bottom");
    assert.ok(a.s3 <= a.s2 && a.s2 <= a.s1 && a.s1 <= a.p && a.p <= a.r1 && a.r1 <= a.r2 && a.r2 <= a.r3, "in order");
  }
});

test("the opening range: 9:15 to 9:30 by the clock, bars missing or not, and not a level until 9:30", () => {
  for (let k = 0; k < 200; k += 1) {
    const bars = session(k % 2 ? 5 : 1, true);
    const first = bars.filter((b) => b.m < 570);
    if (!first.length) continue;
    const got = openingRange(bars);
    assert.equal(got.high, Math.max(...first.map((b) => b.h)));
    assert.equal(got.low, Math.min(...first.map((b) => b.l)));
    assert.equal(got.set, true);
    assert.equal(openingRange(first).set, false, "still forming");
  }
});

test("the day's average price, high, low and yesterday's close arrive from Zerodha's stream as they were sent", () => {
  const sent = { token: 779521, mode: "full", last: 812.35, avgPrice: 809.15, volume: 1234567, open: 805.1, high: 815.4, low: 801.05, prevClose: 803.9, lastQty: 5, buyQty: 10, sellQty: 12 };
  const [t] = parseTicks(encodeTicks([sent]));
  const q = tickQuote(t);
  assert.deepEqual([q.last, q.avgPrice, q.high, q.low, q.prevClose, q.volume], [812.35, 809.15, 815.4, 801.05, 803.9, 1234567]);
});
