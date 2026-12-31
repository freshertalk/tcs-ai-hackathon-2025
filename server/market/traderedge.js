"use strict";
// The trader's edge, layer v1 (4 December 2026). A NEW layer on top of the desk's engines: nothing existing is changed.
//
// What profitable NSE intraday traders read, computed from 5-minute bars with no look-ahead (every figure at bar i uses
// bars 0..i only, and the previous sessions):
//
//   STRUCTURE    swing highs and lows (a pivot is confirmed only 3 bars later), higher highs / higher lows
//   TIMEFRAMES   the daily trend (prior sessions' closes against their 20-day average), the intraday trend (EMA 20 / 60 of
//                5-minute closes ≈ the 15-minute and hourly trend), and the bar's own close: "confluence" when all agree
//   VOLUME       session VWAP; the previous session's volume profile (point of control, value area high and low, 70%)
//   ZONES        demand and supply zones: the base bar before an impulsive bar (range > 2 ATR, body > 60%), kept until a close
//                goes through it
//   SESSION      the opening range (9:15–9:30)
//   REGIME       trending or ranging (efficiency ratio of the last 24 bars) × high, normal or low volatility (yesterday's
//                range against the median of the last 20 sessions)
//
// Three set-ups come out of it, each with a stop, a reward-to-risk and the reasons, and the bench (market/bench.js) trades
// them under exactly the same fill, cost and square-off rules as every other engine, against a coin, on an earlier and a later
// part. A set-up counts only if it passes there; until then it is shown as "not proven".

const VERSION = "edge-v1";
const { num, r2 } = require("../figures");
const { istDate: dateOf, istMin: minOf } = require("./istclock");

const RULES = {
  version: VERSION,
  atrN: 14,
  emaFast: 20,
  emaSlow: 60,
  dailyN: 20,
  erN: 24,
  erTrend: 0.35,
  erRange: 0.2,
  volHi: 1.3,
  volLo: 0.75,
  pivotK: 3,
  impulseAtr: 2,
  impulseBody: 0.6,
  zonesKept: 6,
  valueArea: 0.7,
  bins: 40,
  orEnd: 9 * 60 + 30,
  orbLast: 11 * 60,
  revertFrom: 10 * 60,
  revertLast: 14 * 60,
  lastEntry: 14 * 60 + 45,
};

/** @type {Record<string, string>} */ const SETUPS = {
  "orb-confluence": "Opening-range break with every timeframe agreeing",
  "value-revert": "Back inside yesterday's value area, in a ranging market",
  "zone-trend": "Pull-back to a demand or supply zone, in a trending market",
};

/** The previous session's volume profile: point of control and the 70% value area. */
function profile(/** @type {Bar[]} */ bars, /** @type {number} */ bins = RULES.bins, /** @type {number} */ share = RULES.valueArea) {
  if (!bars || !bars.length) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of bars) {
    lo = Math.min(lo, b.l);
    hi = Math.max(hi, b.h);
  }
  if (!(hi > lo)) return { poc: hi, vah: hi, val: lo };
  const step = (hi - lo) / bins;
  const vol = new Array(bins).fill(0);
  let total = 0;
  for (const b of bars) {
    const v = num(b.v) && b.v > 0 ? b.v : 1;
    const a = Math.min(bins - 1, Math.floor((b.l - lo) / step));
    const z = Math.min(bins - 1, Math.floor((b.h - lo) / step));
    const each = v / (z - a + 1);
    for (let k = a; k <= z; k += 1) vol[k] += each;
    total += v;
  }
  let p = 0;
  for (let k = 1; k < bins; k += 1) if (vol[k] > vol[p]) p = k;
  let a = p;
  let z = p;
  let got = vol[p];
  while (got < share * total && (a > 0 || z < bins - 1)) {
    const down = a > 0 ? vol[a - 1] : -1;
    const up = z < bins - 1 ? vol[z + 1] : -1;
    if (up >= down) got += vol[(z += 1)];
    else got += vol[(a -= 1)];
  }
  return { poc: lo + (p + 0.5) * step, vah: lo + (z + 1) * step, val: lo + a * step };
}

/**
 * Every reading, bar by bar. @returns arrays the length of the bars, plus per-bar objects for the set-ups.
 * Each value at index i is known at the close of bar i.
 */
function readings(/** @type {Bar[] | null} */ rawBars) {
  const b = (rawBars || []).filter((x) => x && num(x.t) && num(x.o) && num(x.h) && num(x.l) && num(x.c) && x.c > 0).sort((p, q) => p.t - q.t);
  const n = b.length;
  const R = RULES;
  const day = new Array(n);
  const min = new Array(n);
  const atr = new Array(n).fill(null);
  const vwap = new Array(n).fill(null);
  const emaF = new Array(n).fill(null);
  const emaS = new Array(n).fill(null);
  const regime = new Array(n).fill("none");
  const vol = new Array(n).fill("normal");
  const dTrend = new Array(n).fill(0);
  const structure = new Array(n).fill(0);
  const orHi = new Array(n).fill(null);
  const orLo = new Array(n).fill(null);
  const prof = new Array(n).fill(null);
  const zones = new Array(n).fill(null);
  const kF = 2 / (R.emaFast + 1);
  const kS = 2 / (R.emaSlow + 1);
  let tr = null;
  let pvSum = 0;
  let vSum = 0;
  let start = 0;
  /** @type {number[]} */ const closes = []; // previous sessions' closes
  /** @type {number[]} */ const ranges = []; // previous sessions' high-low as % of close
  /** @type {Bar[]} */ let prevSession = [];
  let curProf = null;
  let dTrendNow = 0;
  let volNow = "normal";
  /** @type {number[]} */ const highs = []; // confirmed swing highs (values)
  /** @type {number[]} */ const lows = [];
  /** @type {Shape[]} */ let live = []; // zones: { kind: "demand"|"supply", lo, hi, at }
  let oh = -Infinity;
  let ol = Infinity;
  for (let i = 0; i < n; i += 1) {
    const x = b[i];
    day[i] = dateOf(x.t);
    min[i] = minOf(x.t);
    const newDay = i === 0 || day[i] !== day[i - 1];
    if (newDay) {
      if (i > 0) {
        // the session that just ended: its profile, close, range; the daily trend and volatility for the new one
        const sess = b.slice(start, i);
        prevSession = sess;
        curProf = profile(sess);
        let h = -Infinity;
        let l = Infinity;
        for (const s of sess) {
          h = Math.max(h, s.h);
          l = Math.min(l, s.l);
        }
        const c = sess[sess.length - 1].c;
        closes.push(c);
        ranges.push((h - l) / c);
        if (closes.length > R.dailyN + 5) closes.shift();
        if (ranges.length > R.dailyN + 1) ranges.shift();
        if (closes.length >= R.dailyN) {
          const last = closes.slice(-R.dailyN);
          const avg = last.reduce((a, v) => a + v, 0) / last.length;
          const before = closes.length > R.dailyN ? closes.slice(-R.dailyN - 1, -1).reduce((a, v) => a + v, 0) / R.dailyN : avg;
          dTrendNow = c > avg && avg >= before ? 1 : c < avg && avg <= before ? -1 : 0;
        }
        if (ranges.length > 5) {
          const prior = ranges.slice(0, -1).sort((p, q) => p - q);
          const med = prior[Math.floor(prior.length / 2)];
          const y = ranges[ranges.length - 1];
          volNow = y > R.volHi * med ? "high" : y < R.volLo * med ? "low" : "normal";
        }
      }
      start = i;
      pvSum = 0;
      vSum = 0;
      oh = -Infinity;
      ol = Infinity;
    }
    // ATR (Wilder) across sessions
    const prevC = i > 0 ? b[i - 1].c : x.c;
    const t = Math.max(x.h - x.l, Math.abs(x.h - prevC), Math.abs(x.l - prevC));
    tr = tr === null ? t : tr + (t - tr) / R.atrN;
    atr[i] = tr;
    // VWAP of the session
    const v = num(x.v) && x.v > 0 ? x.v : 1;
    pvSum += ((x.h + x.l + x.c) / 3) * v;
    vSum += v;
    vwap[i] = pvSum / vSum;
    emaF[i] = i === 0 ? x.c : emaF[i - 1] + kF * (x.c - emaF[i - 1]);
    emaS[i] = i === 0 ? x.c : emaS[i - 1] + kS * (x.c - emaS[i - 1]);
    // the opening range, once complete
    if (min[i] < R.orEnd) {
      oh = Math.max(oh, x.h);
      ol = Math.min(ol, x.l);
    }
    if (min[i] >= R.orEnd - 5 && oh > -Infinity) {
      orHi[i] = oh;
      orLo[i] = ol;
    }
    // efficiency ratio: trending or ranging
    if (i >= R.erN) {
      let path = 0;
      for (let k = i - R.erN + 1; k <= i; k += 1) path += Math.abs(b[k].c - b[k - 1].c);
      const er = path > 0 ? Math.abs(x.c - b[i - R.erN].c) / path : 0;
      regime[i] = er >= R.erTrend ? "trend" : er <= R.erRange ? "range" : "mixed";
    }
    vol[i] = volNow;
    dTrend[i] = dTrendNow;
    prof[i] = curProf;
    // swing pivots, confirmed K bars later (no look-ahead)
    const K = R.pivotK;
    const p = i - K;
    if (p >= K) {
      let isH = true;
      let isL = true;
      for (let k = p - K; k <= p + K; k += 1) {
        if (k === p) continue;
        if (b[k].h >= b[p].h) isH = false;
        if (b[k].l <= b[p].l) isL = false;
      }
      if (isH) highs.push(b[p].h);
      if (isL) lows.push(b[p].l);
      if (highs.length > 4) highs.shift();
      if (lows.length > 4) lows.shift();
    }
    if (highs.length >= 2 && lows.length >= 2) {
      const hh = highs[highs.length - 1] > highs[highs.length - 2];
      const hl = lows[lows.length - 1] > lows[lows.length - 2];
      structure[i] = hh && hl ? 1 : !hh && !hl ? -1 : 0;
    }
    // zones: a close through a zone ends it; an impulsive bar makes the bar before it a zone
    live = live.filter((zn) => (zn.kind === "demand" ? x.c >= zn.lo : x.c <= zn.hi));
    if (i > 0 && tr > 0) {
      const range = x.h - x.l;
      const body = Math.abs(x.c - x.o);
      if (range > R.impulseAtr * (atr[i - 1] || tr) && body > R.impulseBody * range) {
        const base = b[i - 1];
        live.push({ kind: x.c > x.o ? "demand" : "supply", lo: Math.min(base.o, base.c, base.l), hi: Math.max(base.o, base.c, base.h), at: i });
        if (live.length > R.zonesKept) live.shift();
      }
    }
    zones[i] = live.length ? live.slice() : null;
  }
  return { b, n, day, min, atr, vwap, emaF, emaS, regime, vol, dTrend, structure, orHi, orLo, prof, zones, prevSession };
}

/** The regime of bar i in words used everywhere: "trend·normal", "range·high"… */
const regimeOf = (/** @type {ReadingsOut} */ X, /** @type {number} */ i) => `${X.regime[i]}·${X.vol[i]}`;

/** The three set-ups, as bench signals: [{ i, side, stop, rr, key, id, tag, why }]. */
function signals(/** @type {Bar[] | null} */ rawBars, /** @type {{ only?: null, X?: ReadingsOut | null }} */ { only = null, X: given = null } = {}) {
  const X = given || readings(rawBars);
  const R = RULES;
  /** @type {OutRow[]} */ const out = [];
  /** @type {Set<string>} */ const done = new Set();
  const push = (/** @type {string} */ id, /** @type {number} */ i, /** @type {string} */ side, /** @type {number} */ stop, /** @type {number} */ rr, /** @type {string[]} */ why) => {
    if (only && only !== id) return;
    const k = `${X.day[i]}|${id}`;
    if (done.has(k)) return;
    done.add(k);
    out.push({ i, side, stop: r2(stop), rr: r2(rr), key: id, id, tag: regimeOf(X, i), why });
  };
  for (let i = 1; i < X.n; i += 1) {
    if (X.day[i] !== X.day[i - 1] && X.min[i] < R.orEnd) continue;
    const m = X.min[i];
    if (m >= R.lastEntry) continue;
    const c = X.b[i].c;
    const a = X.atr[i];
    if (!(a > 0)) continue;
    const intraUp = c > X.emaF[i] && X.emaF[i] > X.emaS[i];
    const intraDn = c < X.emaF[i] && X.emaF[i] < X.emaS[i];
    const P = X.prof[i];
    // 1. opening-range break, every timeframe agreeing, not in a ranging market
    if (m >= R.orEnd && m <= R.orbLast && X.orHi[i] !== null && X.regime[i] !== "range") {
      const prevC = X.b[i - 1].c;
      if (c > X.orHi[i] && prevC <= X.orHi[i] && X.dTrend[i] === 1 && intraUp && c > X.vwap[i] && (!P || c > P.vah)) {
        const stop = Math.max(X.orLo[i], c - 1.5 * a);
        if (c - stop >= 0.6 * a) push("orb-confluence", i, "long", stop, 2, ["Broke above the opening range", "Daily, hourly and 15-minute trends all up", "Above VWAP", P ? "Above yesterday's value area" : ""].filter(Boolean));
      }
      if (c < X.orLo[i] && prevC >= X.orLo[i] && X.dTrend[i] === -1 && intraDn && c < X.vwap[i] && (!P || c < P.val)) {
        const stop = Math.min(X.orHi[i], c + 1.5 * a);
        if (stop - c >= 0.6 * a) push("orb-confluence", i, "short", stop, 2, ["Broke below the opening range", "Daily, hourly and 15-minute trends all down", "Below VWAP", P ? "Below yesterday's value area" : ""].filter(Boolean));
      }
    }
    // 2. back inside yesterday's value area in a ranging, not wild, market: aim for the point of control
    if (P && m >= R.revertFrom && m <= R.revertLast && X.regime[i] === "range" && X.vol[i] !== "high") {
      const prevC = X.b[i - 1].c;
      const lo3 = Math.min(X.b[i].l, X.b[i - 1].l, i > 1 ? X.b[i - 2].l : Infinity);
      const hi3 = Math.max(X.b[i].h, X.b[i - 1].h, i > 1 ? X.b[i - 2].h : -Infinity);
      if (prevC < P.val && c > P.val && P.poc > c) {
        const stop = lo3 - 0.1 * a;
        const rr = (P.poc - c) / (c - stop);
        if (c > stop && rr >= 1.2) push("value-revert", i, "long", stop, Math.min(rr, 3), ["Came back inside yesterday's value area from below", "Market ranging, volatility not high", `Aims for yesterday's point of control (${r2(P.poc)})`]);
      }
      if (prevC > P.vah && c < P.vah && P.poc < c) {
        const stop = hi3 + 0.1 * a;
        const rr = (c - P.poc) / (stop - c);
        if (stop > c && rr >= 1.2) push("value-revert", i, "short", stop, Math.min(rr, 3), ["Came back inside yesterday's value area from above", "Market ranging, volatility not high", `Aims for yesterday's point of control (${r2(P.poc)})`]);
      }
    }
    // 3. a pull-back to a fresh zone in the direction of a trending market and of the daily trend
    const Z = X.zones[i];
    if (Z && X.regime[i - 1] === "trend") {
      const bar = X.b[i];
      for (const z of Z) {
        if (z.at >= i - 1) continue;
        if (z.kind === "demand" && X.structure[i] === 1 && X.dTrend[i] === 1 && bar.l <= z.hi && c > z.hi) {
          push("zone-trend", i, "long", z.lo - 0.2 * a, 2, ["Pulled back into a demand zone and held", "Higher highs and higher lows", "Daily trend up"]);
          break;
        }
        if (z.kind === "supply" && X.structure[i] === -1 && X.dTrend[i] === -1 && bar.h >= z.lo && c < z.lo) {
          push("zone-trend", i, "short", z.hi + 0.2 * a, 2, ["Rallied into a supply zone and was rejected", "Lower highs and lower lows", "Daily trend down"]);
          break;
        }
      }
    }
  }
  return out;
}

/** What the layer reads about a stock right now (the last bar), in words a trader checks. */
function snapshot(/** @type {Bar[] | null} */ rawBars, /** @type {{ X?: ReadingsOut | null }} */ { X: given = null } = {}) {
  const X = given || readings(rawBars);
  if (X.n < 80) return null;
  const i = X.n - 1;
  const c = X.b[i].c;
  const P = X.prof[i];
  const Z = (X.zones[i] || []).map((/** @type {Shape} */ z) => ({ kind: z.kind, lo: r2(z.lo), hi: r2(z.hi) }));
  const intra = c > X.emaF[i] && X.emaF[i] > X.emaS[i] ? 1 : c < X.emaF[i] && X.emaF[i] < X.emaS[i] ? -1 : 0;
  return {
    version: VERSION,
    at: X.b[i].t,
    price: r2(c),
    atr: r2(X.atr[i]),
    vwap: r2(X.vwap[i]),
    regime: X.regime[i],
    volatility: X.vol[i],
    trends: { daily: X.dTrend[i], intraday: intra, structure: X.structure[i] },
    confluence: X.dTrend[i] !== 0 && X.dTrend[i] === intra && intra === X.structure[i] ? X.dTrend[i] : 0,
    openingRange: X.orHi[i] !== null ? { high: r2(X.orHi[i]), low: r2(X.orLo[i]) } : null,
    profile: P ? { poc: r2(P.poc), vah: r2(P.vah), val: r2(P.val) } : null,
    zones: Z,
  };
}

module.exports = { VERSION, RULES, SETUPS, profile, readings, regimeOf, signals, snapshot };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {NonNullable<ReturnType<typeof readings>>} ReadingsOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof snapshot>>["zones"]>[number]} SnapshotZone */
/** @typedef {{ kind: string, lo: number, hi: number, at: number }} Shape */
/** @typedef {{ i: number, side: string, stop: number, rr: number, key: string, id: string, tag: string, why: string[] }} OutRow */
