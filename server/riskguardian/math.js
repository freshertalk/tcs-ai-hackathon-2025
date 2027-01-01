"use strict";
// Risk Guardian · the arithmetic every other part leans on (docs/architecture/26-risk-guardian.md).
//
// Pure: no clock, no network, no broker, no AI. Bars are { t, o, h, l, c, v } with t in epoch milliseconds, oldest first.
// The module keeps its own copies of ATR, ADX and the rest on purpose: it is versioned, and a change to another engine's
// helper must never move a stop.

const IST_MS = 5.5 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;
const OPEN_MIN = 9 * 60 + 15; // 9:15 AM IST

const { num, round2 } = require("../figures");
const clamp = (/** @type {number} */ x, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, x));
const sum = (/** @type {number[]} */ a) => a.reduce((x, y) => x + y, 0);
const mean = (/** @type {number[]} */ a) => (a.length ? sum(a) / a.length : null);

/** The IST calendar day of a moment ("2026-12-07") and its minute of the day. */
const istDay = (/** @type {number} */ t) => new Date(t + IST_MS).toISOString().slice(0, 10);
const istMinute = (/** @type {number} */ t) => Math.floor((((t + IST_MS) % DAY_MS) + DAY_MS) % DAY_MS / 60000);

/* ------------------------------------------------------------------------------------------------ ticks */
// Prices are handled in whole paise so 1218.35 never becomes 1218.3500000001.
const paise = (/** @type {number} */ x) => Math.round(x * 100);

/** A price moved onto the tick grid: dir -1 = down, +1 = up, 0 = nearest. */
function toTick(/** @type {number} */ price, /** @type {number} */ tick, /** @type {number} */ dir = 0) {
  const t = Math.max(1, paise(num(tick) && tick > 0 ? tick : 0.05));
  const p = price * 100;
  const k = dir < 0 ? Math.floor(p / t + 1e-7) : dir > 0 ? Math.ceil(p / t - 1e-7) : Math.round(p / t);
  return (k * t) / 100;
}

/**
 * The tick to use when the instrument list does not give one: the largest step that every quoted price sits on.
 * A coarser grid than the real one is still a valid grid, so this can never produce a price the exchange rejects for its tick.
 */
function tickFromQuotes(/** @type {number[]} */ prices) {
  /** @type {(a: number, b: number) => number} */ const g = (a, b) => (b ? g(b, a % b) : a);
  const ps = (prices || []).filter((x) => num(x) && x > 0).map(paise);
  if (ps.length < 2) return null;
  const step = ps.reduce((a, b) => g(a, b));
  return step >= 1 ? Math.min(step, 500) / 100 : null;
}

/** The "obvious" round-number grid at a price: where resting stops gather. */
function roundGrid(/** @type {number} */ price) {
  if (price < 100) return 1;
  if (price < 500) return 5;
  if (price < 2000) return 10;
  if (price < 10000) return 50;
  return 100;
}

/* ------------------------------------------------------------------------------------------------ series */
function quantile(/** @type {number[]} */ values, /** @type {number} */ q) {
  const a = (values || []).filter(num).sort((x, y) => x - y);
  if (!a.length) return null;
  const pos = clamp(q, 0, 1) * (a.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

function ema(/** @type {number[]} */ values, /** @type {number} */ n) {
  /** @type {number[]} */ const out = [];
  const k = 2 / (n + 1);
  let e = null;
  for (const v of values) {
    e = e === null ? v : v * k + e * (1 - k);
    out.push(e);
  }
  return out;
}

/** Wilder's true range per bar (the first bar has only its own range). */
function trueRanges(/** @type {Bar[]} */ bars) {
  return bars.map((b, i) => (i === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c))));
}

/** ATR(n), Wilder's smoothing, one value per bar (null until n bars are in). */
function atrSeries(/** @type {Bar[]} */ bars, /** @type {number} */ n = 14) {
  const tr = trueRanges(bars);
  const out = new Array(bars.length).fill(null);
  if (bars.length < n) return out;
  let a = mean(tr.slice(0, n));
  out[n - 1] = a;
  for (let i = n; i < bars.length; i++) {
    a = (Number(a) * (n - 1) + tr[i]) / n;
    out[i] = a;
  }
  return out;
}
/** The latest ATR; with too few bars, the plain average range of what there is (and null with none). */
function atr(/** @type {Bar2[]} */ bars, /** @type {number} */ n = 14) {
  if (!bars || !bars.length) return null;
  if (bars.length >= n) return atrSeries(bars, n)[bars.length - 1];
  return mean(trueRanges(bars));
}

/** ADX(n) per bar (null until 2n bars are in). */
function adxSeries(/** @type {Bar[]} */ bars, /** @type {number} */ n = 14) {
  const out = new Array(bars.length).fill(null);
  if (bars.length < 2 * n + 1) return out;
  const tr = trueRanges(bars);
  const plus = [0];
  const minus = [0];
  for (let i = 1; i < bars.length; i++) {
    const up = bars[i].h - bars[i - 1].h;
    const dn = bars[i - 1].l - bars[i].l;
    plus.push(up > dn && up > 0 ? up : 0);
    minus.push(dn > up && dn > 0 ? dn : 0);
  }
  let trN = sum(tr.slice(1, n + 1));
  let pN = sum(plus.slice(1, n + 1));
  let mN = sum(minus.slice(1, n + 1));
  /** @type {number[]} */ const dx = [];
  for (let i = n; i < bars.length; i++) {
    if (i > n) {
      trN = trN - trN / n + tr[i];
      pN = pN - pN / n + plus[i];
      mN = mN - mN / n + minus[i];
    }
    const pdi = trN > 0 ? (100 * pN) / trN : 0;
    const mdi = trN > 0 ? (100 * mN) / trN : 0;
    dx.push(pdi + mdi > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0);
    if (dx.length === n) out[i] = mean(dx);
    else if (dx.length > n) out[i] = (out[i - 1] * (n - 1) + dx[dx.length - 1]) / n;
  }
  return out;
}

/** RSI(n) per close, Wilder (null until n+1 closes). */
function rsiSeries(/** @type {number[]} */ closes, /** @type {number} */ n = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length < n + 1) return out;
  let g = 0;
  let l = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) g += d;
    else l -= d;
  }
  g /= n;
  l /= n;
  out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    g = (g * (n - 1) + Math.max(0, d)) / n;
    l = (l * (n - 1) + Math.max(0, -d)) / n;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}

/** MACD histogram (12, 26, 9) per close. */
function macdHist(/** @type {number[]} */ closes) {
  const fast = ema(closes, 12);
  const slow = ema(closes, 26);
  const line = closes.map((_, i) => fast[i] - slow[i]);
  const signal = ema(line, 9);
  return line.map((v, i) => v - signal[i]);
}

/** Supertrend(n, mult): { line, up } per bar; the line is the level a trend-follower would trail at. */
function supertrend(/** @type {Bar[]} */ bars, /** @type {number} */ n = 10, /** @type {number} */ mult = 3) {
  const a = atrSeries(bars, n);
  /** @type {({ line: number, up: boolean } | null)[]} */ const out = [];
  let up = true;
  let line = null;
  for (let i = 0; i < bars.length; i++) {
    if (a[i] === null) {
      out.push(null);
      continue;
    }
    const mid = (bars[i].h + bars[i].l) / 2;
    const lower = mid - mult * a[i];
    const upper = mid + mult * a[i];
    if (line === null) {
      up = bars[i].c >= mid;
      line = up ? lower : upper;
    } else if (up) {
      line = Math.max(line, lower);
      if (bars[i].c < line) {
        up = false;
        line = upper;
      }
    } else {
      line = Math.min(line, upper);
      if (bars[i].c > line) {
        up = true;
        line = lower;
      }
    }
    out.push({ line, up });
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------ bars */
/** One-minute bars joined into N-minute bars that start at 9:15 IST, per day. A bar still forming is included, flagged `open`. */
function aggregate(/** @type {Bar[]} */ bars, /** @type {number} */ minutes) {
  /** @type {Bar[]} */ const out = [];
  /** @type {(Bar & { v: number, n: number }) | null} */ let cur = null;
  let key = "";
  for (const b of bars || []) {
    if (!b || !num(b.h) || !num(b.l) || !num(b.c)) continue;
    const k = `${istDay(b.t)}:${Math.floor((istMinute(b.t) - OPEN_MIN) / minutes)}`;
    if (k !== key) {
      if (cur) out.push(cur);
      key = k;
      const start = b.t - ((((istMinute(b.t) - OPEN_MIN) % minutes) + minutes) % minutes) * 60000;
      cur = { t: start, o: num(b.o) ? b.o : b.c, h: b.h, l: b.l, c: b.c, v: num(b.v) ? b.v : 0, n: 1 };
    } else {
      if (!cur) continue; // never: a key was set, so a bar is open
      cur.h = Math.max(cur.h, b.h);
      cur.l = Math.min(cur.l, b.l);
      cur.c = b.c;
      cur.v += num(b.v) ? b.v : 0;
      cur.n += 1;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** Bars split by IST day: [{ day, bars }], oldest first. */
function byDay(/** @type {Bar2[]} */ bars) {
  /** @type {{ day: string, bars: Bar2[] }[]} */ const out = [];
  for (const b of bars || []) {
    const d = istDay(b.t);
    if (!out.length || out[out.length - 1].day !== d) out.push({ day: d, bars: [] });
    out[out.length - 1].bars.push(b);
  }
  return out;
}

/** Volume-weighted average price of the bars given (one session). */
function vwap(/** @type {Bar[]} */ bars) {
  let pv = 0;
  let v = 0;
  for (const b of bars || []) {
    const vol = num(b.v) ? b.v : 0;
    pv += ((b.h + b.l + b.c) / 3) * vol;
    v += vol;
  }
  return v > 0 ? pv / v : null;
}

/**
 * Swings: the turning points of a series of bars. A swing is confirmed when price has come back from an extreme by at
 * least `threshold(i)` (a price distance, normally a multiple of the ATR at that bar).
 * Returns [{ i, t, price, kind: "high" | "low", seen }] in time order, alternating; `seen` is the bar at which the turn was
 *          confirmed (a replay may use a point only from that bar on); the last point may still be forming (`open`)
 */
function swings(/** @type {Bar[]} */ bars, /** @type {(j: number) => number | null} */ threshold) {
  /** @type {Pt[]} */ const pts = [];
  if (!bars || bars.length < 2) return pts;
  const th = (/** @type {number} */ i) => {
    const v = typeof threshold === "function" ? threshold(i) : threshold;
    return num(v) && v > 0 ? v : Infinity;
  };
  let dir = 0; // +1: looking for a high (in an up-swing), -1: looking for a low
  let hi = { i: 0, price: bars[0].h };
  let lo = { i: 0, price: bars[0].l };
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    if (dir >= 0 && b.h > hi.price) hi = { i, price: b.h };
    if (dir <= 0 && b.l < lo.price) lo = { i, price: b.l };
    if (dir === 0) {
      // the first turn: only the extreme the move started from is a point (nothing is invented before it)
      if (hi.price - b.l >= th(i)) {
        pts.push({ i: hi.i, t: bars[hi.i].t, price: hi.price, kind: "high", seen: i });
        dir = -1;
        lo = { i, price: b.l };
      } else if (b.h - lo.price >= th(i)) {
        pts.push({ i: lo.i, t: bars[lo.i].t, price: lo.price, kind: "low", seen: i });
        dir = 1;
        hi = { i, price: b.h };
      }
    } else if (dir > 0) {
      if (hi.price - b.l >= th(i)) {
        pts.push({ i: hi.i, t: bars[hi.i].t, price: hi.price, kind: "high", seen: i });
        dir = -1;
        lo = { i, price: b.l };
      }
    } else if (b.h - lo.price >= th(i)) {
      pts.push({ i: lo.i, t: bars[lo.i].t, price: lo.price, kind: "low", seen: i });
      dir = 1;
      hi = { i, price: b.h };
    }
  }
  if (dir > 0) pts.push({ i: hi.i, t: bars[hi.i].t, price: hi.price, kind: "high", open: true, seen: bars.length - 1 });
  else if (dir < 0) pts.push({ i: lo.i, t: bars[lo.i].t, price: lo.price, kind: "low", open: true, seen: bars.length - 1 });
  return pts;
}

/** A small deterministic random source (for bootstrap tests that must give the same answer every run). */
function rng(/** @type {number} */ seed = 1) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

module.exports = { IST_MS, OPEN_MIN, num, clamp, round2, sum, mean, istDay, istMinute, paise, toTick, tickFromQuotes, roundGrid, quantile, ema, atrSeries, atr, adxSeries, rsiSeries, macdHist, supertrend, aggregate, byDay, vwap, swings, rng };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar2 */
/** @typedef {NonNullable<ReturnType<typeof aggregate>>[number]} AggregateRow */
/** One bar; `n` counts the one-minute bars joined into it. @typedef {import("../types/market").Bar & { n?: number }} Bar */
/** @typedef {NonNullable<ReturnType<typeof supertrend>>[number]} SupertrendRow */
/** @typedef {{ i: number, t: number, price: number, kind: string, seen: number, open?: boolean }} Pt */
