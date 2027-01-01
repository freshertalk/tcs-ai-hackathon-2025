"use strict";
// Trend ahead, version 1 ("trend-v1", 4 December 2026): a NEW layer beside daily-v1 and daily-v2, which keep running
// unchanged. Those two are fitted on the one stored year of 5-minute bars: too short to prove anything a week or a month
// ahead (a month has about four separate windows in the part they are scored on). This layer reads the LONG daily history
// instead (up to ten years of Zerodha's daily candles per stock, market/service.js `daily`) and brings in the methods of the
// published research that have held up on markets they were not found on. Each one is an INPUT; none is trusted by itself.
//
//   TREND AND MOMENTUM   the last 3, 6 and 12-1 months' move, each divided by the stock's own volatility (time-series
//                        momentum: Moskowitz, Ooi & Pedersen, JFE 2012); the same moves RANKED against the other stocks
//                        that day (Jegadeesh & Titman, JF 1993); the last week's and month's move (short-term reversal:
//                        Lehmann 1990, Jegadeesh 1990); nearness to the 52-week high (George & Hwang, JF 2004); the price
//                        against its 200-session average (Brock, Lakonishok & LeBaron, JF 1992); 6 months' move beyond the
//                        market's (residual momentum: Blitz, Huij & Martens 2011)
//   A CHANGING DRIFT     a Kalman filter for a drift that moves slowly (the local-trend model: Harvey 1989), at two speeds
//   A CHANGE OF BEHAVIOUR  Bayesian online change-point detection (Adams & MacKay 2007): the chance that the stock's daily
//                        moves stopped looking like the stretch before, within the last two weeks. The early warning.
//   THE MARKET'S STATE   its own 1 and 6-month move (momentum pays differently after a falling market: Cooper, Gutierrez &
//                        Hameed 2004; Daniel & Moskowitz 2016), its volatility against its usual, and the chance of the
//                        turbulent state of a two-state hidden Markov model (Hamilton 1989), refitted on the past only
//   OTHER KNOWN EFFECTS  volatility ranked against the other stocks (Ang, Hodrick, Xing & Zhang 2006), the largest one-day
//                        rise of the month (Bali, Cakici & Whitelaw 2011), the volume trend (Lee & Swaminathan 2000)
//
// HOW THEY ARE COMBINED   a ridge regression (shrunk towards "no effect"), then gradient-boosted trees on what the ridge
//                        still misses (market/boost.js; Friedman 2001; the method of Gu, Kelly & Xiu, RFS 2020). At every
//                        step the plainer answer is one of the choices: "no drift at all", "only the usual drift", or the
//                        ridge at five strengths; and the trees are kept only if they cut the miss on sessions they were
//                        not grown on. So the layer can only add where the past shows it helped.
//
// HOW IT IS JUDGED        purged walk-forward (López de Prado 2018): the model is refitted every 126 sessions on everything
//                        whose OUTCOME was already known by then, and scored on the next 126 sessions, which nothing was
//                        fitted on. Every figure reported is from those unseen sessions, about seven of the ten years.
//                        The yardstick is harder than a random walk: shares rise on average, so "always up" is right more
//                        than half the time over a month without any skill. The layer must beat THE USUAL DRIFT, on
//                        direction (date by date, one window apart) and on the size of the miss. daily-v1 and daily-v2 are
//                        refitted and scored on the very same forecasts, and so is the plain trend rule (four of five
//                        trend readings agreeing). It leads a horizon on the call card only where it beats all of them.
//
// Pure arithmetic: no clock, no network, no records, no AI, no order. Deterministic (seeded).

const DF = require("./dailyfc");
const DF2 = require("./dailyfc2");
const ST = require("./fcstats");
const BO = require("./boost");
const { holm } = require("./bench");

const VERSION = "trend-v1";
/** @type {[number, string, string][]} */ const H = [
  [1, "day", "Next session"],
  [5, "week", "Next week (5 sessions)"],
  [21, "month", "Next month (21 sessions)"],
  [42, "2month", "Next two months (42 sessions)"],
];
const WARM = 252; // sessions of history every reading needs
const MIN_TRAIN = 504; // sessions fitted on before the first score
const FOLD = 126; // refitted, and scored, every 126 sessions
const MIN_STOCKS = 20;
const MAX_DAYS = 4000; // of one stock (a row is packed as stock × 4096 + session)
const PACK = 4096;
const LAMBDAS = [1000, 100, 10, 1, 0.1]; // from the hardest shrinkage down
const CLIP_Y = 5; // an outcome beyond 5 usual moves teaches as 5 (a handful of shocks must not set the weights)
const SAMPLE = 20000; // training rows kept for the trees and the bands
const MAX_TREES = 40;
const TREE_STOP = 12;
const TREE_GAIN = 0.002; // the trees must cut the squared miss by 0.2% on sessions they were not grown on
const TREE_CLIP = 3;
const HAZARD = 1 / 250; // a change of behaviour expected about once a year
const RECENT = 10; // "the last two weeks"
const CP_WARN = 0.2;
const BEATS = "beats the usual drift";
const WORSE = "worse than the usual drift";
const PASS = { windows: 30, t: 2 };
const COMPARE_WINDOW = 252; // sessions daily-v1 and daily-v2 are refitted on, beside this layer: the year before, as they run today
const PICK = 12000; // rows of the choosing block the trees are judged on

const FEATURES = [
  ["one", "the usual drift"],
  ["r1", "the last session's move"],
  ["r5", "the last week's move"],
  ["m1", "the last month's move"],
  ["m3", "the last 3 months' move"],
  ["m6", "the last 6 months' move"],
  ["m12", "the 12 months before the last one"],
  ["hi52", "nearness to the 52-week high"],
  ["ma200", "the price against its 200-session average"],
  ["kalF", "the Kalman drift (fast)"],
  ["kalS", "the Kalman drift (slow)"],
  ["xs12", "12-month momentum against the other stocks"],
  ["xs1", "the last month's move against the other stocks"],
  ["xsVol", "volatility against the other stocks"],
  ["xsHi", "nearness to the 52-week high against the other stocks"],
  ["res6", "6 months' move beyond the market's"],
  ["volT", "volume, the last month against the last 6"],
  ["max", "the largest one-day rise of the month"],
  ["cp", "a change of behaviour in the last two weeks"],
  ["mT", "the market's last 6 months"],
  ["mM", "the market's last month"],
  ["mVol", "the market's volatility against its usual"],
  ["hmm", "the market's turbulent state"],
];
const P = FEATURES.length;
const F = Object.fromEntries(FEATURES.map(([id], j) => [id, j]));
const SQ = (/** @type {number} */ h) => Math.sqrt(h);
const SQH = H.map(([h]) => Math.sqrt(h));

const { num, r1, r2, r3, r4 } = require("../figures");
const clip = (/** @type {number} */ x, /** @type {number} */ a = 4) => (x > a ? a : x < -a ? -a : x === x ? x : 0);
const sgn = (/** @type {number} */ x) => (x > 0 ? 1 : x < 0 ? -1 : 0);

/* ============================================================ the published pieces */

/** log Γ(z) (Lanczos), for the Student-t of the change detector. */
const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
/** @returns {number} */
function lgamma(/** @type {number} */ z) {
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  const y = z - 1;
  let x = LANCZOS[0];
  for (let i = 1; i < 9; i += 1) x += LANCZOS[i] / (y + i);
  const t = y + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(x);
}

// the change detector's prior for a new stretch: mean 0, variance about 1 (the moves are divided by a slow volatility first)
const CP = { mu0: 0, k0: 1, a0: 1, b0: 1, cap: 400, floor: 1e-7 };
let LG = new Float64Array(0);
function lgTable(/** @type {number} */ n) {
  if (LG.length >= n) return LG;
  const t = new Float64Array(n);
  for (let r = 0; r < n; r += 1) {
    const a = CP.a0 + r / 2;
    t[r] = lgamma(a + 0.5) - lgamma(a) - 0.5 * Math.log(2 * Math.PI * a);
  }
  LG = t;
  return t;
}

/**
 * Bayesian online change-point detection (Adams & MacKay 2007): after every observation, how long has the current stretch
 * (one mean, one variance, both unknown) been running? Each possible length keeps its own summary of the stretch; lengths
 * with almost no weight are dropped. A value that is not a number is skipped (the answer before it is repeated).
 * Returns { cp: the chance the stretch began within the last `recent` observations, run: the most likely length }
 */
function changePoints(/** @type {Float64Array} */ xs, /** @type {{ hazard?: number, recent?: number }} */ { hazard = HAZARD, recent = RECENT } = {}) {
  const n = xs.length;
  const lg = lgTable(n + 2);
  const cp = new Float32Array(n);
  const run = new Int32Array(n);
  const size = CP.cap + 2;
  let R = new Int32Array(size);
  let Pr = new Float64Array(size);
  let Mu = new Float64Array(size);
  let Be = new Float64Array(size);
  let R2 = new Int32Array(size);
  let P2 = new Float64Array(size);
  let Mu2 = new Float64Array(size);
  let Be2 = new Float64Array(size);
  let m = 1;
  Pr[0] = 1;
  Mu[0] = CP.mu0;
  Be[0] = CP.b0;
  let lastCp = 0;
  let lastRun = 0;
  for (let t = 0; t < n; t += 1) {
    const x = xs[t];
    if (!Number.isFinite(x)) {
      cp[t] = lastCp;
      run[t] = lastRun;
      continue;
    }
    let born = 0;
    let sum = 0;
    let k2 = 1;
    for (let k = 0; k < m; k += 1) {
      const r = R[k];
      const kap = CP.k0 + r;
      const al = CP.a0 + r / 2;
      const s2 = (Be[k] * (kap + 1)) / (al * kap);
      const d = x - Mu[k];
      const joint = Pr[k] * Math.exp(lg[r] - 0.5 * Math.log(s2) - (al + 0.5) * Math.log1p((d * d) / (2 * al * s2)));
      born += joint * hazard;
      const grow = joint * (1 - hazard);
      R2[k2] = r + 1;
      P2[k2] = grow;
      Mu2[k2] = (kap * Mu[k] + x) / (kap + 1);
      Be2[k2] = Be[k] + (kap * d * d) / (2 * (kap + 1));
      sum += grow;
      k2 += 1;
    }
    R2[0] = 0;
    P2[0] = born;
    Mu2[0] = CP.mu0;
    Be2[0] = CP.b0;
    sum += born;
    if (!(sum > 0)) {
      // every stretch found the value impossible: start again from a fresh one
      P2[0] = 1;
      sum = 1;
      k2 = 1;
    }
    let thr = CP.floor * sum;
    let keep = k2;
    while (keep > CP.cap + 1) {
      keep = 1;
      thr *= 10;
      for (let k = 1; k < k2; k += 1) if (P2[k] >= thr) keep += 1;
    }
    let w = 1;
    let kept = P2[0];
    for (let k = 1; k < k2; k += 1) {
      if (P2[k] < thr) continue;
      R2[w] = R2[k];
      P2[w] = P2[k];
      Mu2[w] = Mu2[k];
      Be2[w] = Be2[k];
      kept += P2[k];
      w += 1;
    }
    let c = 0;
    let best = 0;
    let bestP = -1;
    for (let k = 0; k < w; k += 1) {
      P2[k] /= kept;
      if (R2[k] <= recent) c += P2[k];
      if (P2[k] > bestP) {
        bestP = P2[k];
        best = R2[k];
      }
    }
    [R, R2] = [R2, R];
    [Pr, P2] = [P2, Pr];
    [Mu, Mu2] = [Mu2, Mu];
    [Be, Be2] = [Be2, Be];
    m = w;
    cp[t] = lastCp = c;
    run[t] = lastRun = best;
  }
  return { cp, run };
}

/**
 * A Kalman filter for a drift that moves slowly (Harvey 1989): each observation is the drift plus noise of variance 1, and
 * the drift itself takes a random step of variance q each session. @returns the drift divided by its own uncertainty
 */
function kalman(/** @type {Float64Array} */ xs, /** @type {number} */ q) {
  const n = xs.length;
  const out = new Float32Array(n);
  let b = 0;
  let Pv = 0.01;
  let last = 0;
  for (let t = 0; t < n; t += 1) {
    const x = xs[t];
    if (Number.isFinite(x)) {
      const Pm = Pv + q;
      const K = Pm / (Pm + 1);
      b += K * (x - b);
      Pv = (1 - K) * Pm;
      last = b / Math.sqrt(Pv);
    }
    out[t] = last;
  }
  return out;
}

/**
 * A two-state hidden Markov model with normal moves (Hamilton 1989), fitted by Baum-Welch. State 0 is the calmer one.
 * Returns { mu: [2], va: [2], A: [[2],[2]] } or null
 */
function hmmFit(/** @type {Float64Array} */ x, /** @type {number} */ iters = 20) {
  const n = x.length;
  if (n < 120) return null;
  let m = 0;
  for (let t = 0; t < n; t += 1) m += x[t];
  m /= n;
  let s2 = 0;
  for (let t = 0; t < n; t += 1) s2 += (x[t] - m) ** 2;
  s2 /= n;
  if (!(s2 > 0)) return null;
  let mu = [m, m];
  let va = [s2 * 0.5, s2 * 2.5];
  let A = [
    [0.98, 0.02],
    [0.05, 0.95],
  ];
  let pi = [0.75, 0.25];
  const al = new Float64Array(2 * n);
  const be = new Float64Array(2 * n);
  const sc = new Float64Array(n);
  const b0 = new Float64Array(n);
  const b1 = new Float64Array(n);
  for (let it = 0; it < iters; it += 1) {
    for (let t = 0; t < n; t += 1) {
      b0[t] = Math.exp((-0.5 * (x[t] - mu[0]) ** 2) / va[0]) / Math.sqrt(2 * Math.PI * va[0]);
      b1[t] = Math.exp((-0.5 * (x[t] - mu[1]) ** 2) / va[1]) / Math.sqrt(2 * Math.PI * va[1]);
    }
    let a0 = pi[0] * b0[0];
    let a1 = pi[1] * b1[0];
    let c = a0 + a1 || 1e-300;
    al[0] = a0 / c;
    al[1] = a1 / c;
    sc[0] = c;
    for (let t = 1; t < n; t += 1) {
      a0 = (al[2 * t - 2] * A[0][0] + al[2 * t - 1] * A[1][0]) * b0[t];
      a1 = (al[2 * t - 2] * A[0][1] + al[2 * t - 1] * A[1][1]) * b1[t];
      c = a0 + a1 || 1e-300;
      al[2 * t] = a0 / c;
      al[2 * t + 1] = a1 / c;
      sc[t] = c;
    }
    be[2 * n - 2] = 1;
    be[2 * n - 1] = 1;
    for (let t = n - 2; t >= 0; t -= 1) {
      const u0 = b0[t + 1] * be[2 * t + 2];
      const u1 = b1[t + 1] * be[2 * t + 3];
      be[2 * t] = (A[0][0] * u0 + A[0][1] * u1) / sc[t + 1];
      be[2 * t + 1] = (A[1][0] * u0 + A[1][1] * u1) / sc[t + 1];
    }
    const Gs = [0, 0];
    const GX = [0, 0];
    const GXX = [0, 0];
    const XI = [
      [0, 0],
      [0, 0],
    ];
    for (let t = 0; t < n; t += 1) {
      let g0 = al[2 * t] * be[2 * t];
      let g1 = al[2 * t + 1] * be[2 * t + 1];
      const z = g0 + g1 || 1e-300;
      g0 /= z;
      g1 /= z;
      if (t === 0) pi = [g0, g1];
      Gs[0] += g0;
      Gs[1] += g1;
      GX[0] += g0 * x[t];
      GX[1] += g1 * x[t];
      GXX[0] += g0 * x[t] * x[t];
      GXX[1] += g1 * x[t] * x[t];
      if (t < n - 1) {
        const u0 = (b0[t + 1] * be[2 * t + 2]) / sc[t + 1];
        const u1 = (b1[t + 1] * be[2 * t + 3]) / sc[t + 1];
        XI[0][0] += al[2 * t] * A[0][0] * u0;
        XI[0][1] += al[2 * t] * A[0][1] * u1;
        XI[1][0] += al[2 * t + 1] * A[1][0] * u0;
        XI[1][1] += al[2 * t + 1] * A[1][1] * u1;
      }
    }
    for (let i = 0; i < 2; i += 1) {
      const z = XI[i][0] + XI[i][1];
      if (z > 0) A[i] = [XI[i][0] / z, XI[i][1] / z];
      if (Gs[i] > 1e-9) {
        mu[i] = GX[i] / Gs[i];
        va[i] = Math.max(GXX[i] / Gs[i] - mu[i] * mu[i], s2 * 1e-3);
      }
    }
  }
  if (va[0] > va[1]) {
    mu = [mu[1], mu[0]];
    va = [va[1], va[0]];
    A = [
      [A[1][1], A[1][0]],
      [A[0][1], A[0][0]],
    ];
  }
  return { mu, va, A };
}
/** One step of the filter: yesterday's chances of each state, today's move → today's chances. Past moves only. */
function hmmStep(/** @type {HmmFitOut} */ par, /** @type {number[]} */ post, /** @type {number} */ x) {
  const p0 = post[0] * par.A[0][0] + post[1] * par.A[1][0];
  const p1 = post[0] * par.A[0][1] + post[1] * par.A[1][1];
  const l0 = (p0 * Math.exp((-0.5 * (x - par.mu[0]) ** 2) / par.va[0])) / Math.sqrt(par.va[0]);
  const l1 = (p1 * Math.exp((-0.5 * (x - par.mu[1]) ** 2) / par.va[1])) / Math.sqrt(par.va[1]);
  const z = l0 + l1;
  return z > 0 ? [l0 / z, l1 / z] : [p0, p1];
}

/* ============================================================ the readings */

/** Whole daily bars only, oldest first, at most MAX_DAYS. */
function clean(/** @type {Day[]} */ days) {
  const out = (days || []).filter((d) => d && typeof d.date === "string" && num(d.c) && d.c > 0);
  return out.length > MAX_DAYS ? out.slice(-MAX_DAYS) : out;
}

/**
 * One stock's own readings at every session (each known at that session's close). The columns that need the other stocks
 * (the ranks) and the market are left at 0 here and filled by `prepare` (or, for one stock now, by `forecastNow`).
 */
function readings(/** @type {Day[]} */ days) {
  const n = days.length;
  const S = DF.states(/** @type {Parameters<typeof DF.states>[0]} */ (/** @type {unknown} */ (days)));
  const lc = new Float64Array(n);
  const lr = new Float64Array(n);
  const sig = new Float64Array(n);
  const pc = new Float64Array(n + 1); // running totals of the closes and the volumes
  const pv = new Float64Array(n + 1);
  for (let i = 0; i < n; i += 1) {
    lc[i] = Math.log(days[i].c);
    if (i) lr[i] = lc[i] - lc[i - 1];
    sig[i] = S[i] ? S[i].sigma : 0;
    pc[i + 1] = pc[i] + days[i].c;
    pv[i + 1] = pv[i] + (num(days[i].v) && days[i].v > 0 ? days[i].v : 0);
  }
  // each session's move in units of the volatility known the session BEFORE: the fast one for the Kalman drift, a slow one
  // (about 70 sessions) for the change detector, so that a change of volatility is seen as a change and not smoothed away
  const xk = new Float64Array(n).fill(NaN);
  const xc = new Float64Array(n).fill(NaN);
  let slow = 0;
  for (let i = 1; i < n; i += 1) {
    if (sig[i - 1] > 0) xk[i] = clip(lr[i] / sig[i - 1], 6);
    if (i > 60 && slow > 0) xc[i] = clip(lr[i] / Math.sqrt(slow), 8);
    slow = i <= 60 ? slow + (lr[i] * lr[i] - slow) / i : 0.99 * slow + 0.01 * lr[i] * lr[i];
  }
  const kalF = kalman(xk, 1e-3);
  const kalS = kalman(xk, 1e-4);
  const { cp, run } = changePoints(xc);
  // the highest high of the last 252 sessions (a queue of the highs that can still be the highest)
  const top = (/** @type {number} */ k) => (num(days[k].h) && days[k].h >= days[k].c ? days[k].h : days[k].c);
  const hi = new Float64Array(n);
  const q = new Int32Array(n);
  let qa = 0;
  let qb = 0;
  for (let i = 0; i < n; i += 1) {
    const v = top(i);
    while (qb > qa && top(q[qb - 1]) <= v) qb -= 1;
    q[qb] = i;
    qb += 1;
    if (q[qa] <= i - WARM) qa += 1;
    hi[i] = top(q[qa]);
  }
  const X = new Float32Array(n * P);
  const ok = new Uint8Array(n);
  const raw12 = new Float64Array(n).fill(NaN);
  const raw1 = new Float64Array(n).fill(NaN);
  const rawHi = new Float64Array(n).fill(NaN);
  const state = new Int8Array(n);
  const votes = new Int8Array(n);
  const sides = new Int8Array(n * 5);
  for (let i = WARM; i < n; i += 1) {
    const s = sig[i];
    if (!(s > 0)) continue;
    const o = i * P;
    const c = days[i].c;
    const d1 = lc[i] - lc[i - 21];
    const d3 = lc[i] - lc[i - 63];
    const d6 = lc[i] - lc[i - 126];
    const d12 = lc[i - 21] - lc[i - 252];
    const sma = (pc[i + 1] - pc[i - 199]) / 200;
    const v21 = (pv[i + 1] - pv[i - 20]) / 21;
    const v126 = (pv[i + 1] - pv[i - 125]) / 126;
    let mx = -Infinity;
    for (let k = i - 20; k <= i; k += 1) if (lr[k] > mx) mx = lr[k];
    X[o + F.one] = 1;
    X[o + F.r1] = clip(lr[i] / s);
    X[o + F.r5] = clip((lc[i] - lc[i - 5]) / (s * SQ(5)));
    X[o + F.m1] = clip(d1 / (s * SQ(21)));
    X[o + F.m3] = clip(d3 / (s * SQ(63)));
    X[o + F.m6] = clip(d6 / (s * SQ(126)));
    X[o + F.m12] = clip(d12 / (s * SQ(231)));
    X[o + F.hi52] = clip(Math.log(c / hi[i]) / (s * SQ(63)));
    X[o + F.ma200] = clip(Math.log(c / sma) / (s * 10));
    X[o + F.kalF] = clip(kalF[i]);
    X[o + F.kalS] = clip(kalS[i]);
    X[o + F.volT] = v21 > 0 && v126 > 0 ? clip(Math.log(v21 / v126), 3) : 0;
    X[o + F.max] = clip(mx / s, 6);
    X[o + F.cp] = cp[i];
    raw12[i] = d12;
    raw1[i] = d1;
    rawHi[i] = Math.log(c / hi[i]);
    // the plain trend rule: five well-known trend readings, each a vote
    const five = [sgn(d3), sgn(d6), sgn(d12), sgn(c - sma), sgn(kalS[i])];
    let v = 0;
    for (let k = 0; k < 5; k += 1) {
      sides[i * 5 + k] = five[k];
      v += five[k];
    }
    votes[i] = v;
    state[i] = v >= 3 ? 1 : v <= -3 ? -1 : 0;
    ok[i] = 1;
  }
  return { n, lc, sig, X, ok, raw12, raw1, rawHi, state, votes, sides, cp, run, S };
}

/**
 * The market: each date's average move over every stock (the same definition daily-v2 uses), its volatility, and the
 * turbulent-state chance from a hidden Markov model refitted every FOLD sessions on the moves BEFORE that date.
 */
function marketSeries(/** @type {{ symbol: string, days: Day[] }[]} */ use, /** @type {Int32Array[]} */ gidx, /** @type {number} */ G) {
  const sum = new Float64Array(G);
  const cnt = new Int32Array(G);
  for (let s = 0; s < use.length; s += 1) {
    const d = use[s].days;
    for (let i = 1; i < d.length; i += 1) {
      const r = Math.log(d[i].c / d[i - 1].c);
      if (!num(r)) continue;
      sum[gidx[s][i]] += r;
      cnt[gidx[s][i]] += 1;
    }
  }
  const ret = new Float64Array(G);
  const cum = new Float64Array(G);
  const sig = new Float64Array(G);
  const f = new Float32Array(G * 4); // mT, mM, mVol, hmm
  const okM = new Uint8Array(G);
  const turb = new Float32Array(G).fill(0.5);
  /** @type {number[]} */ const sigs = [];
  /** @type {number[]} */ const sorted = [];
  const at = (/** @type {number} */ x) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (sorted[m] < x) lo = m + 1;
      else hi = m;
    }
    return lo;
  };
  let v = null;
  let par = null;
  let post = [0.5, 0.5];
  for (let g = 1; g < G; g += 1) {
    ret[g] = cnt[g] ? sum[g] / cnt[g] : 0;
    cum[g] = cum[g - 1] + ret[g];
    v = v === null ? ret[g] * ret[g] : 0.94 * v + 0.06 * ret[g] * ret[g];
    sig[g] = Math.sqrt(v);
    if (g >= WARM && g % FOLD === 0) par = hmmFit(ret.subarray(1, g)) || par;
    if (par) post = hmmStep(par, post, ret[g]);
    turb[g] = post[1];
    if (g < 21) continue;
    sigs.push(sig[g]);
    sorted.splice(at(sig[g]), 0, sig[g]);
    if (sigs.length > 250) sorted.splice(at(/** @type {number} */ (sigs.shift())), 1);
    if (g < WARM || !(sig[g] > 0)) continue;
    const med = sorted[Math.floor(sorted.length / 2)];
    f[g * 4] = clip((cum[g] - cum[g - 126]) / (sig[g] * SQ(126)));
    f[g * 4 + 1] = clip((cum[g] - cum[g - 21]) / (sig[g] * SQ(21)));
    f[g * 4 + 2] = med > 0 ? clip(Math.log(sig[g] / med), 2) : 0;
    f[g * 4 + 3] = turb[g];
    okM[g] = 1;
  }
  return { ret, cum, sig, f, okM, turb, par };
}

/**
 * Everything the fit and the scoring need, worked out once: the dates, the market, every stock's readings, the ranks.
 * A generator: it yields between the heavy steps, so the bench can let the server breathe; `prepare` runs it straight through.
 */
function* prepareSteps(/** @type {{ symbol: string, days: Day[] }[]} */ stocks) {
  const use = (stocks || []).map((s) => ({ symbol: s.symbol, days: clean(s.days) })).filter((s) => s.days.length >= WARM + FOLD);
  const dates = [...new Set(use.flatMap((s) => s.days.map((d) => d.date)))].sort();
  const need = WARM + MIN_TRAIN + FOLD;
  if (use.length < MIN_STOCKS) return { available: false, reason: `Too few stocks with a long daily history: ${use.length} (needs ${MIN_STOCKS}).` };
  if (dates.length < need) return { available: false, reason: `Too little daily history: ${dates.length} sessions (needs ${need}, about three and a half years).` };
  const gOf = new Map(dates.map((d, g) => [d, g]));
  const gidx = use.map((s) => Int32Array.from(s.days, (d) => /** @type {number} */ (gOf.get(d.date))));
  const mk = marketSeries(use, gidx, dates.length);
  /** @type {ReadingsOut[]} */ const R = [];
  for (const s of use) {
    R.push(readings(s.days));
    yield;
  }
  /** @type {number[][]} */ const lists = Array.from({ length: dates.length }, () => []);
  for (let s = 0; s < use.length; s += 1) {
    const rec = R[s];
    for (let i = WARM; i < rec.n; i += 1) {
      if (!rec.ok[i]) continue;
      const g = gidx[s][i];
      if (!mk.okM[g]) {
        rec.ok[i] = 0;
        continue;
      }
      const o = i * P;
      rec.X[o + F.mT] = mk.f[g * 4];
      rec.X[o + F.mM] = mk.f[g * 4 + 1];
      rec.X[o + F.mVol] = mk.f[g * 4 + 2];
      rec.X[o + F.hmm] = mk.f[g * 4 + 3];
      rec.X[o + F.res6] = clip((rec.lc[i] - rec.lc[i - 126] - (mk.cum[g] - mk.cum[gidx[s][i - 126]])) / (rec.sig[i] * SQ(126)));
      lists[g].push(s * PACK + i);
    }
  }
  // each stock's place among the others that day, from −√3 (the lowest) to +√3 (the highest): a unit-variance rank
  /** @type {[number, (rec: ReadingsOut, i: number) => number][]} */ const RANKS = [
    [F.xs12, (/** @type {ReadingsOut} */ rec, /** @type {number} */ i) => rec.raw12[i]],
    [F.xs1, (/** @type {ReadingsOut} */ rec, /** @type {number} */ i) => rec.raw1[i]],
    [F.xsVol, (/** @type {ReadingsOut} */ rec, /** @type {number} */ i) => rec.sig[i]],
    [F.xsHi, (/** @type {ReadingsOut} */ rec, /** @type {number} */ i) => rec.rawHi[i]],
  ];
  let done = 0;
  for (const L of lists) {
    done += 1;
    if (done % 250 === 0) yield;
    if (L.length < 10) continue;
    for (const [col, of] of RANKS) {
      const order = L.map((pk) => /** @type {[number, number]} */ ([of(R[Math.floor(pk / PACK)], pk % PACK), pk])).sort((a, z) => a[0] - z[0]);
      for (let k = 0; k < order.length; k += 1) {
        const pk = order[k][1];
        R[Math.floor(pk / PACK)].X[(pk % PACK) * P + col] = ((k + 0.5) / order.length - 0.5) * Math.sqrt(12);
      }
    }
  }
  return { available: true, use, dates, gidx, mk, R, lists };
}
function prepare(/** @type {{ symbol: string, days: Day[] }[]} */ stocks) {
  const it = prepareSteps(stocks);
  let x = it.next();
  while (!x.done) x = it.next();
  return x.value;
}

/** The `sessions` sessions of every stock before `cutDate` (and a little run-in): what daily-v1 and daily-v2 are refitted on. */
function windowBefore(/** @type {{ symbol: string, days: Day[] }[]} */ use, /** @type {string} */ cutDate, /** @type {number} */ sessions) {
  return use
    .map((s) => {
      let hi = s.days.length;
      while (hi > 0 && s.days[hi - 1].date >= cutDate) hi -= 1;
      return { symbol: s.symbol, days: s.days.slice(Math.max(0, hi - sessions - 30), hi) };
    })
    .filter((s) => s.days.length >= 60);
}

/* ============================================================ fitting */

const newStat = () => ({ A: new Float64Array(P * P), v: new Float64Array(P), yy: 0, n: 0 });
function addStat(/** @type {NewStatOut} */ into, /** @type {NewStatOut} */ s) {
  for (let k = 0; k < P * P; k += 1) into.A[k] += s.A[k];
  for (let k = 0; k < P; k += 1) into.v[k] += s.v[k];
  into.yy += s.yy;
  into.n += s.n;
  return into;
}
/** (XᵀX + λ·n on every weight but the constant) β = Xᵀy, from the sums alone (the upper triangle is kept). */
function solve(/** @type {NewStatOut} */ stat, /** @type {number} */ lambda) {
  const M = Array.from({ length: P }, () => new Array(P + 1).fill(0));
  for (let a = 0; a < P; a += 1) {
    for (let b = a; b < P; b += 1) {
      M[a][b] = stat.A[a * P + b];
      M[b][a] = stat.A[a * P + b];
    }
    M[a][P] = stat.v[a];
    if (a > 0) M[a][a] += lambda * stat.n;
  }
  for (let c = 0; c < P; c += 1) {
    let piv = c;
    for (let r = c + 1; r < P; r += 1) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    if (Math.abs(M[c][c]) < 1e-9) return null;
    for (let r = 0; r < P; r += 1) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (f === 0) continue;
      for (let k = c; k <= P; k += 1) M[r][k] -= f * M[c][k];
    }
  }
  return Float64Array.from(M, (row, a) => row[P] / M[a][a]);
}
/** The mean squared miss of weights β on a block, from its sums alone. */
function mseOf(/** @type {NewStatOut} */ stat, /** @type {Float64Array} */ beta) {
  if (!stat.n) return Infinity;
  let q = 0;
  let l = 0;
  for (let a = 0; a < P; a += 1) {
    if (beta[a] === 0) continue;
    l += beta[a] * stat.v[a];
    q += beta[a] * beta[a] * stat.A[a * P + a];
    for (let b = a + 1; b < P; b += 1) q += 2 * beta[a] * beta[b] * stat.A[a * P + b];
  }
  return (stat.yy - 2 * l + q) / stat.n;
}
const driftOnly = (/** @type {NewStatOut} */ stat) => {
  const b = new Float64Array(P);
  b[0] = stat.n ? stat.v[0] / stat.n : 0;
  return b;
};

/**
 * Choose and fit for one horizon. `inner` = the sums of every block but the last, `val` = the last block: the plainest
 * answer wins unless a richer one misses by less on `val`, which it was not fitted on. The chosen kind is then refitted
 * on both. Returns { kind: "none" | "drift" | "ridge", lambda, beta, base, mean, valGain }
 */
function chooseFit(/** @type {NewStatOut} */ inner, /** @type {NewStatOut} */ val) {
  const all = addStat(addStat(newStat(), inner), val);
  const base = all.n ? all.v[0] / all.n : 0;
  const mean = Array.from({ length: P }, (_, j) => (all.n ? all.A[j] / all.n : 0)); // row 0 of XᵀX: the sum of each input
  const zero = new Float64Array(P);
  const e0 = mseOf(val, zero);
  /** @type {{ kind: string, lambda: number | null, err: number }} */ let best = { kind: "none", lambda: null, err: e0 };
  if (inner.n >= 2000 && val.n >= 500) {
    const ed = mseOf(val, driftOnly(inner));
    if (ed < best.err) best = { kind: "drift", lambda: null, err: ed };
    for (const l of LAMBDAS) {
      const b = solve(inner, l);
      if (!b) continue;
      const e = mseOf(val, b);
      if (e < best.err) best = { kind: "ridge", lambda: l, err: e };
    }
  }
  const beta = best.kind === "none" ? zero : best.kind === "drift" ? driftOnly(all) : solve(all, /** @type {number} */ (best.lambda)) || driftOnly(all);
  return { kind: best.kind, lambda: best.lambda, beta, base, mean, valGain: e0 > 0 ? 1 - best.err / e0 : 0 };
}

const dotRow = (/** @type {number[] | Float64Array} */ beta, /** @type {Float32Array | Float64Array} */ X, /** @type {number} */ o) => {
  let z = 0;
  for (let j = 0; j < P; j += 1) z += beta[j] * X[o + j];
  return z;
};
/** One tree's answer for a row stored at offset `o` (the tree's inputs are the readings without the constant). */
function treeFlat(/** @type {GrowTreeOut} */ t, /** @type {Float64Array | Float32Array} */ Fm, /** @type {number} */ o) {
  let i = 0;
  for (let d = 0; d < BO.DEPTH; d += 1) {
    const f = t.f[i];
    if (f < 0) break;
    i = Fm[o + f] <= t.t[i] ? 2 * i + 1 : 2 * i + 2;
  }
  return t.v[i];
}
const treesAt = (/** @type {GrowTreeOut[]} */ trees, /** @type {Float32Array | Float64Array} */ X, /** @type {number} */ o) => {
  let z = 0;
  for (let k = 0; k < trees.length; k += 1) z += treeFlat(trees[k], X, o);
  return z;
};

/** The trees' working arrays, made once for a whole bench run (56 fits would otherwise each take their own). */
const scratch = () => ({ Fm: new Float64Array(SAMPLE * (P - 1)), g: new Float64Array(SAMPLE), Bn: new Uint8Array(SAMPLE * (P - 1)), Fp: new Float64Array((PICK + 1) * (P - 1)), e0: new Float64Array(PICK + 1), add: new Float64Array(PICK + 1) });

/**
 * Gradient-boosted trees on what the ridge misses (the tree grower of market/boost.js). Grown on `train`, the number kept
 * is the one that missed least on `pick` (rows the trees never saw), and none are kept unless they cut the squared miss
 * there by TREE_GAIN.
 * @param rows (packed) → rows; yOf(pk) → the outcome in volatility units
 */
function growTrees(/** @type {ReadingsOut[]} */ R, /** @type {(pk: number) => number} */ yOf, /** @type {Float64Array} */ beta, /** @type {number[]} */ train, /** @type {number[]} */ pick, /** @type {() => number} */ rand, /** @type {ScratchOut} */ mem = scratch()) {
  const f = P - 1;
  const n = Math.min(train.length, SAMPLE);
  const m = Math.min(pick.length, PICK + 1);
  if (n < 4 * BO.MIN_LEAF || m < 500) return { trees: [], gain: 0 };
  const { Fm, g, Bn, Fp, e0, add } = mem;
  for (let k = 0; k < n; k += 1) {
    const rec = R[Math.floor(train[k] / PACK)];
    const o = (train[k] % PACK) * P;
    for (let j = 0; j < f; j += 1) Fm[k * f + j] = rec.X[o + 1 + j];
    g[k] = clip(yOf(train[k]) - dotRow(beta, rec.X, o), TREE_CLIP);
  }
  const edges = BO.edgesOf(Fm, n, f);
  for (let k = 0; k < n; k += 1) for (let j = 0; j < f; j += 1) Bn[k * f + j] = BO.binOf(edges[j], Fm[k * f + j]);
  let se0 = 0;
  for (let k = 0; k < m; k += 1) {
    const rec = R[Math.floor(pick[k] / PACK)];
    const o = (pick[k] % PACK) * P;
    for (let j = 0; j < f; j += 1) Fp[k * f + j] = rec.X[o + 1 + j];
    e0[k] = yOf(pick[k]) - dotRow(beta, rec.X, o);
    se0 += e0[k] * e0[k];
    add[k] = 0;
  }
  /** @type {GrowTreeOut[]} */ const list = [];
  let bestSe = se0;
  let bestN = 0;
  for (let t = 0; t < MAX_TREES; t += 1) {
    /** @type {number[]} */ const idx = [];
    for (let k = 0; k < n; k += 1) if (rand() < 0.5) idx.push(k);
    /** @type {number[]} */ const cols = [];
    for (let j = 0; j < f; j += 1) if (rand() < 0.7) cols.push(j);
    if (!cols.length) cols.push(Math.floor(rand() * f));
    const tree = BO.growTree(Bn, f, edges, g, idx, cols);
    list.push(tree);
    for (let k = 0; k < n; k += 1) g[k] -= treeFlat(tree, Fm, k * f);
    let se = 0;
    for (let k = 0; k < m; k += 1) {
      add[k] += treeFlat(tree, Fp, k * f);
      se += (e0[k] - add[k]) ** 2;
    }
    if (se < bestSe) {
      bestSe = se;
      bestN = t + 1;
    }
    if (t + 1 - bestN >= TREE_STOP) break;
  }
  const gain = se0 > 0 ? (se0 - bestSe) / se0 : 0;
  return bestN > 0 && gain >= TREE_GAIN ? { trees: list.slice(0, bestN), gain } : { trees: [], gain };
}

/** A forecast in the same shape daily-v1 and daily-v2 make: z is the expected move in volatility units, Z the sorted misses. */
function fcAt(/** @type {number} */ c, /** @type {number} */ z, /** @type {number} */ sd, /** @type {number[] | Float64Array} */ Z) {
  const mu = z * sd;
  const emp = Z && Z.length > 30;
  const q = (/** @type {number} */ p) => (emp ? DF.quant(Z, p) : DF.normQ(p));
  const at = (/** @type {number} */ p) => c * Math.exp(mu + /** @type {number} */ (q(p)) * sd);
  return { from: c, mid: c * Math.exp(mu), low68: at(0.16), high68: at(0.84), low90: at(0.05), high90: at(0.95), pUp: emp ? 1 - DF.cdf(Z, -z) : 0.5, predPct: (Math.exp(mu) - 1) * 100 };
}

/* ============================================================ the bench */

function verdictOf(/** @type {Shape} */ e) {
  if (!e || (e.windows || 0) < PASS.windows) return { verdict: "not proven", why: `Too few: ${(e && e.windows) || 0} separate dates one window apart on the sessions never fitted on (needs ${PASS.windows}; a longer kept history gives more).` };
  const dir = e.dHitPct > 0 && e.t !== null && e.t >= PASS.t;
  const miss = e.missSkill !== null && e.missSkill > 0;
  if (dir && miss) return { verdict: BEATS, why: `Right on direction ${e.dHitPct} points more often than always calling the usual direction (t ${e.t} over ${e.windows} dates), and a smaller miss (skill ${e.missSkill}). A measured past, not a promise.` };
  if (e.missSkill !== null && e.missSkill < -0.02) return { verdict: WORSE, why: `It misses by more than assuming only the usual drift (skill ${e.missSkill}).` };
  return { verdict: "not proven", why: `${e.dHitPct >= 0 ? "+" : ""}${e.dHitPct} points on direction against the usual drift (t ${e.t ?? "—"}), miss skill ${e.missSkill ?? "—"}: no better than the usual drift yet.` };
}

/**
 * Fit and score the layer, walk-forward. @param stocks - [{ symbol, days: [{ date, o, h, l, c, v }] }] (long daily bars)
 * @param pause   an async pause between the heavy steps, so the server stays responsive
 * @param trees   false: the ridge alone        @param compare false: daily-v1 and daily-v2 are not refitted beside it
 * @returns {Promise<BenchResult>}
 */
async function bench(/** @type {{ symbol: string, days: Day[] }[]} */ stocks, /** @type {{ pause?: () => Promise<unknown>, trees?: boolean, compare?: boolean, seed?: number, lookback?: number | null }} */ { pause = async () => {}, trees = true, compare = true, seed = 2026, lookback = null } = {}) {
  // 8 Dec 2026 (additive): `lookback` (sessions) fits each step on only the latest blocks whose outcome was known, instead of
  // everything since the start; the scored sessions are exactly the same, so the two can be compared
  const it = prepareSteps(stocks);
  let step = it.next();
  while (!step.done) {
    await pause();
    step = it.next();
  }
  const pre = step.value;
  if (!pre.available) return { version: VERSION, available: false, reason: pre.reason, rows: [] };
  const { use, dates, gidx, R, lists } = /** @type {Pre} */ (/** @type {unknown} */ (pre));
  const G = dates.length;
  const t0 = WARM + MIN_TRAIN; // the first date ever scored
  const t0a = WARM + Math.floor(MIN_TRAIN * 0.8);
  const K = Math.max(1, Math.floor((G - t0) / FOLD)); // the last fold takes the remainder
  const nB = 2 + K;
  const blockOf = (/** @type {number} */ g) => (g < t0a ? 0 : g < t0 ? 1 : 2 + Math.min(K - 1, Math.floor((g - t0) / FOLD)));
  const yOfH = H.map(([h], hk) => (/** @type {number} */ pk) => {
    const rec = R[Math.floor(pk / PACK)];
    const i = pk % PACK;
    return clip((rec.lc[i + h] - rec.lc[i]) / (rec.sig[i] * SQH[hk]), CLIP_Y);
  });

  // 1. the sums a ridge needs, per horizon and block. A row belongs to the block its OUTCOME falls in, so "every block
  //    before the one being scored" holds only rows whose outcome was known by then (the purge).
  const stats = H.map(() => Array.from({ length: nB }, newStat));
  /** @type {number[][][]} */ const rowsOut = H.map(() => Array.from({ length: nB }, () => []));
  /** @type {number[][]} */ const rowsFc = Array.from({ length: nB }, () => []);
  for (let s = 0; s < use.length; s += 1) {
    const rec = R[s];
    for (let i = WARM; i < rec.n; i += 1) {
      if (!rec.ok[i]) continue;
      const pk = s * PACK + i;
      const bf = blockOf(gidx[s][i]);
      if (bf >= 2) rowsFc[bf].push(pk);
      const o = i * P;
      for (let hk = 0; hk < H.length; hk += 1) {
        const h = H[hk][0];
        if (i + h >= rec.n) continue;
        const b = blockOf(gidx[s][i + h]);
        const y = yOfH[hk](pk);
        const st = stats[hk][b];
        for (let a = 0; a < P; a += 1) {
          const xa = rec.X[o + a];
          if (xa === 0) continue;
          st.v[a] += xa * y;
          for (let c = a; c < P; c += 1) st.A[a * P + c] += xa * rec.X[o + c];
        }
        st.yy += y * y;
        st.n += 1;
        rowsOut[hk][b].push(pk);
      }
    }
    if (s % 10 === 9) await pause();
  }

  // 2. walk forward
  const rand = BO.rng(seed);
  const mem = trees ? scratch() : null;
  const pool = H.map((_, hk) => new BO.Reservoir(SAMPLE, seed + hk)); // training rows, fed block by block
  const fed = H.map(() => 0); // how many blocks each pool has taken
  const cum = H.map(() => newStat()); // the sums of blocks 0 … tb−2
  const cumTo = H.map(() => 0);
  /** The model that may be used from block `tb` on: fitted on blocks 0 … tb−1, the last of them doing the choosing. */
  const LB = Number.isFinite(lookback) && Number(lookback) > 0 ? Math.max(1, Math.round(Number(lookback) / FOLD)) : 0; // blocks
  /** The sums and training rows of blocks lo … tb−2 only (the rolling window), built afresh for this step. */
  const windowAt = (/** @type {number} */ hk, /** @type {number} */ tb) => {
    const lo = Math.max(0, tb - 1 - LB);
    const st = newStat();
    const res = new BO.Reservoir(SAMPLE, seed + hk + 97 * tb);
    for (let b = lo; b <= tb - 2; b += 1) {
      addStat(st, stats[hk][b]);
      for (const pk of rowsOut[hk][b]) res.add(pk);
    }
    return { st, items: res.items };
  };
  const fitAt = (/** @type {number} */ hk, /** @type {number} */ tb) => {
    let cumUse;
    let train;
    if (LB) {
      const w = windowAt(hk, tb);
      cumUse = w.st;
      train = w.items;
    } else {
      while (cumTo[hk] < tb - 1) {
        addStat(cum[hk], stats[hk][cumTo[hk]]);
        cumTo[hk] += 1;
      }
      while (fed[hk] < tb - 1) {
        for (const pk of rowsOut[hk][fed[hk]]) pool[hk].add(pk);
        fed[hk] += 1;
      }
      cumUse = cum[hk];
      train = pool[hk].items;
    }
    const val = stats[hk][tb - 1];
    const fit = chooseFit(cumUse, val);
    const yOf = yOfH[hk];
    const all = rowsOut[hk][tb - 1];
    const step = Math.max(1, Math.ceil(all.length / PICK));
    const pick = all.filter((_, k) => k % step === 0);
    const grown = trees && fit.kind === "ridge" ? growTrees(R, yOf, fit.beta, /** @type {number[]} */ (train), pick, rand, /** @type {ScratchOut} */ (mem)) : { trees: [], gain: 0 };
    // the bands: the misses of the model on the rows it was fitted on (the bench checks that they hold on unseen ones)
    /** @type {number[]} */ const zs = [];
    /** @type {number[]} */ const zl = [];
    /** @type {number[]} */ const zd = [];
    const miss = (/** @type {number} */ pk) => {
      const rec = R[Math.floor(pk / PACK)];
      const o = (pk % PACK) * P;
      const y = yOf(pk);
      const lin = dotRow(fit.beta, rec.X, o);
      zl.push(y - lin);
      zs.push(y - lin - (grown.trees.length ? treesAt(grown.trees, rec.X, o + 1) : 0));
      zd.push(y - fit.base);
    };
    for (const pk of /** @type {number[]} */ (train)) miss(pk);
    for (const pk of pick) miss(pk);
    const sort = (/** @type {number[]} */ a) => Float64Array.from(a).sort();
    const Zl = sort(zl);
    return { ...fit, trees: grown.trees, treeGain: grown.gain, Z: grown.trees.length ? sort(zs) : Zl, Zlin: Zl, Zd: sort(zd), rows: train.length + pick.length };
  };

  const boxes = H.map(() => ({ trend: DF.emptyBox(), lin: DF.emptyBox(), drift: DF.emptyBox(), walk: DF.emptyBox(), v1: DF.emptyBox(), v2: DF.emptyBox() }));
  const pairs = H.map(() => ({ hit: new Map(), sq: new Map(), rule: new Map(), ruleN: 0 }));
  /** @type {{ on: Map<string, number[]>, off: Map<string, number[]> }} */ const warn = { on: new Map(), off: new Map() }; // the month's trend-rule calls, with and without the change warning
  const chosen = H.map(() => ({ none: 0, drift: 0, ridge: 0, trees: 0 }));
  const bump = (/** @type {Map<string, number[]>} */ map, /** @type {string} */ date, /** @type {number} */ v) => {
    const x = map.get(date);
    if (x) {
      x[0] += v;
      x[1] += 1;
    } else map.set(date, [v, 1]);
  };
  const mktPairs = compare ? DF2.marketOf(/** @type {Parameters<typeof DF2.marketOf>[0]} */ (/** @type {unknown} */ (use))) : null;
  let m1 = null;
  let m2 = null;
  const HK_WARN = H.findIndex(([h]) => h === 21);
  for (let tb = 2; tb < nB; tb += 1) {
    /** @type {LiveRow[]} */ const models = [];
    for (let hk = 0; hk < H.length; hk += 1) {
      models.push(fitAt(hk, tb));
      await pause();
    }
    models.forEach((M, hk) => {
      /** @type {Record<string, number>} */ (chosen[hk])[M.kind] += 1;
      if (M.trees.length) chosen[hk].trees += 1;
    });
    if (compare && (tb - 2) % 2 === 0) {
      // daily-v1 and daily-v2 as they run today: fitted on the year whose outcome was known before this block, refitted
      // once a year (the whole history at once would hold far more rows in memory than the server allows)
      const cutDate = dates[t0 + (tb - 2) * FOLD];
      const recent = windowBefore(use, cutDate, COMPARE_WINDOW);
      m1 = DF.fit(/** @type {Parameters<typeof DF.fit>[0]} */ (/** @type {unknown} */ (recent)), cutDate);
      await pause();
      m2 = DF2.fit(/** @type {Parameters<typeof DF2.fit>[0]} */ (/** @type {unknown} */ (recent)), cutDate, /** @type {Parameters<typeof DF2.fit>[2]} */ (mktPairs));
      await pause();
    }
    let seen = 0;
    for (const pk of rowsFc[tb]) {
      const s = Math.floor(pk / PACK);
      const i = pk % PACK;
      const rec = R[s];
      const days = use[s].days;
      const date = days[i].date;
      const c = days[i].c;
      const o = i * P;
      for (let hk = 0; hk < H.length; hk += 1) {
        const h = H[hk][0];
        if (i + h >= rec.n) continue;
        const M = models[hk];
        const end = days[i + h].c;
        const sd = rec.sig[i] * SQH[hk];
        const zl = dotRow(M.beta, rec.X, o);
        const zt = M.trees.length ? zl + treesAt(M.trees, rec.X, o + 1) : zl;
        const f = fcAt(c, zt, sd, M.Z);
        const fd = fcAt(c, M.base, sd, M.Zd);
        const B = boxes[hk];
        DF.add(B.trend, f, end, date);
        DF.add(B.lin, M.trees.length ? fcAt(c, zl, sd, M.Zlin) : f, end, date);
        DF.add(B.drift, fd, end, date);
        const w = DF.walkAt(/** @type {Parameters<typeof DF.walkAt>[0]} */ (/** @type {unknown} */ (days)), i, h);
        if (w) DF.add(B.walk, w, end, date);
        if (m1 && h <= 21) {
          const f1 = DF.forecastAt(/** @type {Parameters<typeof DF.forecastAt>[0]} */ (/** @type {unknown} */ (days)), rec.S, i, m1, h);
          const f2 = DF2.forecastAt(/** @type {Parameters<typeof DF2.forecastAt>[0]} */ (/** @type {unknown} */ (days)), rec.S, i, /** @type {Parameters<typeof DF2.forecastAt>[3]} */ (m2), h, /** @type {Parameters<typeof DF2.forecastAt>[5]} */ (mktPairs));
          if (f1) DF.add(B.v1, f1, end, date);
          if (f2) DF.add(B.v2, f2, end, date);
        }
        // against the usual drift, forecast by forecast: was the direction right where the drift's was not, and by
        // how much less (in volatility units) did it miss
        const ys = Math.log(end / c) / sd;
        bump(pairs[hk].sq, date, (ys - M.base) ** 2 - (ys - zt) ** 2);
        if (Math.abs(end / c - 1) >= 0.0005) {
          const up = end > c;
          const usual = fd.pUp >= 0.5;
          bump(pairs[hk].hit, date, ((f.pUp >= 0.5) === up ? 1 : 0) - (usual === up ? 1 : 0));
          const st = rec.state[i];
          const call = st > 0 ? true : st < 0 ? false : usual;
          bump(pairs[hk].rule, date, (call === up ? 1 : 0) - (usual === up ? 1 : 0));
          if (st !== 0) {
            pairs[hk].ruleN += 1;
            if (hk === HK_WARN) bump(rec.cp[i] >= CP_WARN ? warn.on : warn.off, date, call === up ? 1 : 0);
          }
        }
      }
      seen += 1;
      if (seen % 4000 === 0) await pause();
    }
    await pause();
  }

  // 3. the figures, from the sessions never fitted on
  const late = dates.slice(t0);
  /** @type {Shape2[]} */ const rows = [];
  const share = (/** @type {Map<string, number[]>} */ map, /** @type {Set<string>} */ steps) => ST.clustered([...map].filter(([d]) => steps.has(d)).map(([, [s, n]]) => s / n));
  for (let hk = 0; hk < H.length; hk += 1) {
    const [h, id, name] = H[hk];
    const steps = new Set(late.filter((_, j) => j % h === 0));
    const B = boxes[hk];
    const m = DF.figures(B.trend, B.walk, steps);
    const small = (/** @type {EmptyBoxOut} */ box) => {
      const x = DF.figures(box, B.walk, steps);
      return x.n ? { n: x.n, rmsePct: x.rmsePct, hitPct: x.hitPct, t: x.t, rmseSkill: x.rmseSkill, band68Pct: x.band68Pct } : null;
    };
    const dh = share(pairs[hk].hit, steps);
    const dm = share(pairs[hk].sq, steps);
    const dr = share(pairs[hk].rule, steps);
    const edge = {
      windows: dh.n,
      dHitPct: r1((dh.mean || 0) * 100),
      t: r2(dh.t),
      missSkill: B.drift.eSq > 0 ? r3(1 - Math.sqrt(B.trend.eSq / B.drift.eSq)) : null,
      tMiss: r2(dm.t),
    };
    const fin = chosen[hk];
    rows.push({
      id: `trend:${id}`,
      h,
      name,
      model: m,
      edge,
      walk: DF.figures(B.walk, B.walk, steps),
      drift: /** @type {Drift} */ (small(B.drift)),
      lin: /** @type {Drift} */ (small(B.lin)),
      v1: /** @type {Drift | null} */ (small(B.v1)),
      v2: /** @type {Drift | null} */ (small(B.v2)),
      rule: { calls: pairs[hk].ruleN, dHitPct: r1((dr.mean || 0) * 100), t: r2(dr.t) },
      chosen: { folds: K, ...fin },
      trees: { folds: fin.trees, cutPct: B.lin.eSq > 0 ? r2((1 - B.trend.eSq / B.lin.eSq) * 100) : null },
      ...verdictOf(edge),
    });
  }
  holm(/** @type {Parameters<typeof holm>[0]} */ (/** @type {unknown} */ (rows)), /** @type {Parameters<typeof holm>[1]} */ (/** @type {unknown} */ ({ passWord: BEATS, tOf: (/** @type {Shape2} */ r) => r.edge.t, dfOf: (/** @type {Shape2} */ r) => (r.edge.windows || 0) - 1 })));
  for (const r of rows) {
    if (r.strict && r.strict.why) r.strict.why = r.strict.why.replace("Does not pass the plain bench.", "Does not beat the usual drift.").replace(/engines tried/, "horizons tried");
    const m = r.model;
    const calibrated = num(m.band68Pct) && m.band68Pct >= 60 && m.band68Pct <= 76;
    const beats = (/** @type {Drift | null} */ o) => !o || (num(m.rmsePct) && m.rmsePct < o.rmsePct && (!num(o.hitPct) || (num(m.hitPct) && m.hitPct >= o.hitPct)));
    r.calibrated = calibrated;
    r.leads = Boolean(r.verdict === BEATS && r.strict && r.strict.pass && calibrated && beats(r.v1) && beats(r.v2));
    r.lead = r.leads
      ? "leads this horizon"
      : r.verdict !== BEATS || !(r.strict && r.strict.pass)
        ? "given no weight: it has not beaten the usual drift; the earlier layers keep the call card"
        : !calibrated
          ? `given no weight: its 68% range held ${m.band68Pct}% (it should hold 60 to 76%)`
          : "given no weight: daily-v1 or daily-v2 did at least as well on the same forecasts";
  }
  const wOn = share(warn.on, new Set(late.filter((_, j) => j % 21 === 0)));
  const wOff = share(warn.off, new Set(late.filter((_, j) => j % 21 === 0)));
  const tot = (/** @type {Map<string, number[]>} */ map) => [...map.values()].reduce((a, [s, n]) => [a[0] + s, a[1] + n], [0, 0]);
  const [onHit, onN] = tot(warn.on);
  const [offHit, offN] = tot(warn.off);
  const warning = /** @type {Warning} */ ({
    threshold: CP_WARN,
    on: { calls: onN, hitPct: onN ? r1((onHit / onN) * 100) : null, dates: wOn.n },
    off: { calls: offN, hitPct: offN ? r1((offHit / offN) * 100) : null, dates: wOff.n },
  });
  warning.matters = Boolean(onN >= 300 && offN >= 300 && num(warning.on.hitPct) && num(warning.off.hitPct) && warning.off.hitPct - warning.on.hitPct >= 3);

  // 4. the model for today's forecasts: one more step of the same procedure, fitted on every session
  /** @type {LiveRow[]} */ const live = [];
  for (let hk = 0; hk < H.length; hk += 1) {
    await pause();
    live.push(fitAt(hk, nB));
  }
  const lastG = (() => {
    for (let g = G - 1; g >= 0; g -= 1) if (lists[g].length >= 10) return g;
    return -1;
  })();
  return {
    version: VERSION,
    available: true,
    sessions: G,
    from: dates[0],
    to: dates[G - 1],
    firstScored: dates[t0],
    scored: G - t0,
    folds: K,
    stocks: use.length,
    rules: { warm: WARM, minTrain: MIN_TRAIN, fold: FOLD, windows: PASS.windows, t: PASS.t, compareWindow: COMPARE_WINDOW, ...(LB ? { lookback: LB * FOLD } : {}) },
    rows,
    warning,
    model: compact(live, /** @type {Pre} */ (/** @type {unknown} */ (pre)), lastG),
  };
}

/** Small enough for the bench record: the weights, 201 points of each band, the trees, the market and the ranks' cut-offs. */
function compact(/** @type {LiveRow[]} */ live, /** @type {Pre} */ pre, /** @type {number} */ g) {
  const { mk, R, lists, dates } = pre;
  /** @type {Model} */ const out = { version: VERSION, features: FEATURES.map(([id]) => id), beta: {}, kind: {}, lambda: {}, base: {}, mean: {}, z: {}, trees: {}, trainedTo: "every session" };
  H.forEach(([h], hk) => {
    const M = live[hk];
    out.beta[h] = /** @type {number[]} */ (Array.from(M.beta, r4));
    out.kind[h] = M.kind;
    out.lambda[h] = M.lambda;
    out.base[h] = r4(M.base);
    out.mean[h] = /** @type {number[]} */ (M.mean.map(r3));
    out.z[h] = /** @type {number[]} */ (M.Z.length > 201 ? Array.from({ length: 201 }, (_, j) => r3(DF.quant(M.Z, j / 200))) : Array.from(M.Z, r3));
    out.trees[h] = M.trees.map((t) => ({ f: t.f, t: t.t, v: t.v }));
  });
  if (g >= 0) {
    out.market = { date: dates[g], mT: r3(mk.f[g * 4]), mM: r3(mk.f[g * 4 + 1]), mVol: r3(mk.f[g * 4 + 2]), hmm: r3(mk.turb[g]), raw6: g >= 126 ? r4(mk.cum[g] - mk.cum[g - 126]) : 0 };
    const cuts = (/** @type {(rec: ReadingsOut, i: number) => number} */ of) => {
      const v = lists[g].map((pk) => of(R[Math.floor(pk / PACK)], pk % PACK)).filter(num).sort((a, z) => a - z);
      return Array.from({ length: 41 }, (_, j) => Number(/** @type {number} */ (DF.quant(v, j / 40)).toPrecision(5)));
    };
    out.xs = { date: dates[g], stocks: lists[g].length, m12: cuts((rec, i) => rec.raw12[i]), m1: cuts((rec, i) => rec.raw1[i]), vol: cuts((rec, i) => rec.sig[i]), hi: cuts((rec, i) => rec.rawHi[i]) };
  }
  return out;
}

/* ============================================================ one stock, now */

/** Where a value stands among the kept cut-offs, on the ranks' scale (−√3 … +√3). */
function rankIn(/** @type {number[] | undefined} */ cuts, /** @type {number} */ v) {
  if (!Array.isArray(cuts) || cuts.length < 2 || !num(v)) return 0;
  const n = cuts.length;
  if (v <= cuts[0]) return -0.5 * Math.sqrt(12);
  if (v >= cuts[n - 1]) return 0.5 * Math.sqrt(12);
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (cuts[m] <= v) lo = m;
    else hi = m;
  }
  const span = cuts[hi] - cuts[lo];
  const pos = (lo + (span > 0 ? (v - cuts[lo]) / span : 0.5)) / (n - 1);
  return (pos - 0.5) * Math.sqrt(12);
}

const VOTES = [
  ["m3", "The last 3 months"],
  ["m6", "The last 6 months"],
  ["m12", "The 12 months before the last one"],
  ["ma200", "Price against its 200-session average"],
  ["kal", "The slow drift (Kalman)"],
];

/** The trend as it stands at the latest session: the plain rule's state, how long it has stood, and the change warning. */
function trendAt(/** @type {ReadingsOut} */ rec, /** @type {number} */ i, /** @type {Kept | null} */ market) {
  const st = rec.state[i];
  let age = 0;
  for (let k = i; k >= WARM && rec.ok[k] && rec.state[k] === st; k -= 1) age += 1;
  const cp = rec.cp[i];
  const turb = market && num(market.hmm) ? market.hmm : null;
  return {
    state: st > 0 ? "up" : st < 0 ? "down" : "sideways",
    agree: (5 + Math.abs(rec.votes[i])) / 2, // how many of the five readings side with the majority
    of: 5,
    votes: VOTES.map(([id, name], k) => ({ id, name, dir: rec.sides[i * 5 + k] > 0 ? "up" : rec.sides[i * 5 + k] < 0 ? "down" : "flat" })),
    age,
    change: { pct: Math.round(cp * 100), sessions: rec.run[i], level: cp >= 0.5 ? "likely" : cp >= CP_WARN ? "possible" : "none" },
    market: turb === null ? null : { state: turb >= 0.5 ? "turbulent" : "calm", turbulentPct: Math.round(turb * 100), asOf: /** @type {Kept} */ (market).date || null },
  };
}

/**
 * The layer's forecasts and trend reading for one stock now. @param days0 its long daily bars, oldest first (the last one
 * may be today's so far) @param model the model the bench kept
 * Returns { horizons: [{ id, h, name, from, mid, low68 … high90, pUp, pushes }], trend, asOf } or null
 */
function forecastNow(/** @type {Day[]} */ days0, /** @type {Model} */ model) {
  if (!model || !model.beta) return null;
  const days = clean(days0);
  if (days.length < WARM + 2) return null;
  const rec = readings(days);
  const i = rec.n - 1;
  if (!rec.ok[i]) return null;
  const x = Float64Array.from(rec.X.subarray(i * P, i * P + P));
  // the market, and where this stock stands among the others, as the latest bench run kept them
  /** @type {Partial<NonNullable<typeof model.market>>} */ const mk = model.market || {};
  x[F.mT] = mk.mT || 0;
  x[F.mM] = mk.mM || 0;
  x[F.mVol] = mk.mVol || 0;
  x[F.hmm] = num(mk.hmm) ? mk.hmm : 0.5;
  x[F.res6] = clip((rec.lc[i] - rec.lc[i - 126] - (mk.raw6 || 0)) / (rec.sig[i] * SQ(126)));
  /** @type {Partial<NonNullable<typeof model.xs>>} */ const xs = model.xs || {};
  x[F.xs12] = rankIn(xs.m12, rec.raw12[i]);
  x[F.xs1] = rankIn(xs.m1, rec.raw1[i]);
  x[F.xsVol] = rankIn(xs.vol, rec.sig[i]);
  x[F.xsHi] = rankIn(xs.hi, rec.rawHi[i]);
  const c = days[i].c;
  const horizons = H.map(([h, id, name]) => {
    const beta = model.beta[h];
    if (!Array.isArray(beta) || beta.length !== P) return null;
    const tr = (model.trees && model.trees[h]) || [];
    const z = dotRow(beta, x, 0) + treesAt(tr, x, 1);
    const f = fcAt(c, z, rec.sig[i] * SQ(h), model.z[h] || []);
    const mean = (model.mean && model.mean[h]) || [];
    const pushes = FEATURES.map(([fid, fname], j) => ({ id: fid, name: fname, push: j ? beta[j] * (x[j] - (mean[j] || 0)) : 0 }))
      .filter((p) => Math.abs(p.push) >= 0.005)
      .sort((a, b) => Math.abs(b.push) - Math.abs(a.push))
      .slice(0, 3)
      .map((p) => ({ ...p, push: r3(p.push) }));
    return { id, h, name, from: r2(f.from), mid: r2(f.mid), low68: r2(f.low68), high68: r2(f.high68), low90: r2(f.low90), high90: r2(f.high90), pUp: r3(f.pUp), kind: model.kind ? model.kind[h] : null, trees: tr.length, regime: rec.S[i] ? `${rec.S[i].trend}·${rec.S[i].vol}` : "range·normal", pushes };
  }).filter(Boolean);
  return { version: VERSION, horizons, trend: trendAt(rec, i, model.market || null), asOf: (model.market && model.market.date) || null, sessions: days.length };
}

module.exports = { VERSION, H, FEATURES, WARM, MIN_TRAIN, FOLD, MIN_STOCKS, BEATS, WORSE, PASS, lgamma, changePoints, kalman, hmmFit, hmmStep, clean, readings, prepare, chooseFit, verdictOf, bench, compact, forecastNow, rankIn, trendAt };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./boost").GrowTreeOut} GrowTreeOut */
/** @typedef {import("./dailyfc").EmptyBoxOut} EmptyBoxOut */
/** @typedef {import("./dailyfc").FiguresOut} FiguresOut */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<typeof bench>>>["warning"]>} BenchWarning */
/** @typedef {NonNullable<Awaited<ReturnType<typeof bench>>>} BenchOut */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<typeof bench>>>["rules"]>} BenchRules */
/** @typedef {NonNullable<ReturnType<typeof forecastNow>>} ForecastNowOut */
/** @typedef {NonNullable<ReturnType<typeof hmmFit>>} HmmFitOut */
/** @typedef {{ date: string, o: number, h: number, l: number, c: number, v: number }} Day */
/** @typedef {NonNullable<ReturnType<typeof readings>>} ReadingsOut */
/** @typedef {NonNullable<ReturnType<typeof newStat>>} NewStatOut */
/** @typedef {NonNullable<ReturnType<typeof scratch>>} ScratchOut */
/** @typedef {{ windows: number, dHitPct: number, t: number | null, missSkill: number | null, tMiss: number | null }} Shape */
/** @typedef {{ id: string, h: number, name: string, model: FiguresOut, edge: Shape, walk: FiguresOut, drift: Drift, lin: Drift, v1: Drift | null, v2: Drift | null, rule: { calls: number, dHitPct: number, t: number | null }, chosen: Chosen, trees: { folds: number, cutPct: number | null }, verdict: string, why: string, strict?: { pass: boolean, why: string }, calibrated?: boolean, leads?: boolean, lead?: string }} Shape2 */
/** @typedef {{ n: number, rmsePct: number, hitPct: number | null, t: number | null, rmseSkill: number | null, band68Pct: number | null }} Drift */
/** @typedef {{ folds: number, none: number, drift: number, ridge: number, trees: number }} Chosen */
/** @typedef {{ kind: string, lambda: number | null, beta: Float64Array, base: number, mean: number[], valGain: number, trees: GrowTreeOut[], treeGain: number, Z: Float64Array, Zlin: Float64Array, Zd: Float64Array, rows: number }} LiveRow */
/** @typedef {{ available: boolean, use: { symbol: string, days: Day[] }[], dates: string[], gidx: Int32Array[], mk: MarketSeriesOut, R: ReadingsOut[], lists: number[][] }} Pre */
/** @typedef {NonNullable<ReturnType<typeof marketSeries>>} MarketSeriesOut */
/** @typedef {{ version: string, features: string[], beta: Record<string, number[]>, kind: Record<string, string>, lambda: Record<string, number | null>, base: Record<string, number>, mean: Record<string, number[]>, z: Record<string, number[]>, trees: Record<string, { f: number[], t: number[], v: number[] }[]>, trainedTo: string, market?: Kept, xs?: Xs }} Model */
/** @typedef {{ date: string, mT: number | null, mM: number | null, mVol: number | null, hmm: number | null, raw6: number | null }} Kept  the market as the last bench run left it */
/** @typedef {{ date: string, stocks: number, m12: number[], m1: number[], vol: number[], hi: number[] }} Xs */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof trendAt>>["votes"]>[number]} TrendAtVote */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof trendAt>>["change"]>} TrendAtChange */
/** @typedef {{ version: string, available: boolean, sessions?: number, from?: string, to?: string, firstScored?: string, scored?: number, folds?: number, stocks?: number, rules?: Rules, rows: Shape2[], warning?: Warning, model?: Model, reason?: string }} BenchResult */
/** @typedef {{ warm: number, minTrain: number, fold: number, windows: number, t: number, compareWindow: number, lookback?: number }} Rules */
/** @typedef {{ threshold: number, on: { calls: number, hitPct: number | null, dates: number }, off: { calls: number, hitPct: number | null, dates: number }, matters: boolean }} Warning */
