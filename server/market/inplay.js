"use strict";
// In play tomorrow, version 2 ("inplay-v2", 31 December 2026: the direction is learned against the other stocks of the day,
// see WHICH WAY below; version 1 was made on 4 December 2026, the owner: "learn from the NIFTY 500's history … a nightly job …
// at 8 AM ten stocks for the day, their levels, the trend and the reasons"). A NEW layer beside Stocks of the Day (which
// names stocks from 9:30, live, and is unchanged) and beside the Top 10: this one answers, BEFORE the open and from what
// was known at the last close, two questions an intraday trader asks about every NIFTY 500 stock:
//
//   WILL IT MOVE?     the next session's range (high to low, as a share of the open) against the stock's own usual range.
//                     Ranges cluster: a stock that moved, on volume, after a quiet stretch tends to move again. That is the
//                     best-documented regularity in market prices (the HAR family, Corsi 2009; NR7, Crabel 1990), and it
//                     is the part of "which stocks today" that can honestly be learned.
//   WHICH WAY?        from the open to the close of the next session. A far weaker effect (short-term reversal and
//                     continuation: Lehmann 1990, Jegadeesh 1990), so a lean is named only for the third of stocks where
//                     the model leans hardest, and it counts as proven only where the bench says so.
//                     Version 2 learns this in two parts. How every stock moves together on a day cannot be read from one
//                     stock's bars, so only its long average (the usual drift) is used; what is learned is which stocks do
//                     better or worse than the others that day. New readings: how a stock usually opens and how it usually
//                     moves from the open to the close (Lou, Polk and Skouras 2019: what earns at night gives back by day),
//                     and its swing, week, night and day against the other stocks'.
//
// HOW IT LEARNS       up to five years of daily bars of every NIFTY 500 stock, pooled. A ridge regression (shrunk towards
//                     "no effect") for each question; "nothing but the usual" is always one of the choices, so the model
//                     can only add where the past shows it helped. Then, on the year of 5-MINUTE bars (the NIFTY 500
//                     history, server/widehistory.js), a second small model looks at what the first still missed and asks
//                     whether the SHAPE of the session explains it (the last hour, the close against VWAP, late volume,
//                     how directly the day moved). That correction is used only once it has cut the miss on sessions it
//                     was not fitted on.
//
// HOW IT IS JUDGED    walk-forward: refitted every 21 sessions on every outcome already known, and scored on the next 21,
//                     which nothing was fitted on. The yardsticks are the plain rules a trader would use anyway:
//                       · for the ten:      the ten stocks with the largest average range lately (the ADR rule)
//                       · for the lean:     always calling the usual direction (the drift)
//                     Dates are the observations (stocks move together on a day). Four things are tried, so each row
//                     also carries the stricter reading (Holm). A measured past, never a promise.
//
// Pure arithmetic: no clock, no network, no records, no AI, no order.

const ST = require("./fcstats");
const { holm } = require("./bench");

const VERSION = "inplay-v2";
const WARM = 60; // sessions of history every reading needs
const MIN_TRAIN = 250; // sessions fitted on before the first score
const FOLD = 21; // refitted, and scored, every 21 sessions
const VAL = 63; // the latest sessions of the training data choose how hard to shrink
const MAX_SESSIONS = 1250; // the latest five years
const MIN_STOCKS = 30;
const TOP = 10;
const MIN_PRICE = 50; // rupees
const MIN_TURNOVER = 25e7; // rupees a day, the 20-session average (₹25 crore): liquid enough for an intraday order
const COSTS = require("./costs"); // roundTripPct(): a round trip, the figure every engine uses (0.08 before 30 Dec 2026)
const LAMBDAS = [1000, 100, 10, 1, 0.1];
const PASS = { dates: 60, t: 2 };
const WEAK = 5;
const LEAN_T = 2; // a lean is named only while its calls beat the average stock of the same day, over every scored session
const SHAPE_MIN_DATES = 60; // sessions of 5-minute shapes before the correction is first fitted
const SHAPE_MIN_ROWS = 20000; // rows scored out of sample before the correction may be used
const SHAPE_GAIN = 0.002; // it must cut the squared miss by 0.2%
const BEATS_RULE = "beats the average-range rule";
const WORSE_RULE = "worse than the average-range rule";
const BEATS_DRIFT = "beats the usual drift";
const WORSE_DRIFT = "worse than the usual drift";
const HELPS = "cuts the miss";
const SAMPLE = 40000;

// what each stock's own bars give (columns of its reading block)
const OWN = ["lr1", "lr5", "lr20", "lv1", "lv5", "ab1", "gp", "nr7", "ins", "brk", "r1", "clv", "gs", "r5", "m1", "d20", "tr", "rv", "on60", "oc60"];
const Q = OWN.length;
const O = Object.fromEntries(OWN.map((id, j) => [id, j]));
// the inputs of each question, in order ("one" is the constant; x* and m* come from all the stocks of that session)
const A_FEATURES = [
  ["one", "its usual range"],
  ["lr1", "the last session's range against its usual"],
  ["lr5", "the week's range against its usual"],
  ["lr20", "the month's range against the quarter's"],
  ["lv1", "the last session's volume against its usual"],
  ["lv5", "the week's volume against its usual"],
  ["ab1", "the size of the last session's move"],
  ["gp", "the size of the last session's gap"],
  ["nr7", "the narrowest range in seven sessions"],
  ["ins", "an inside day"],
  ["brk", "a close beyond the 20-session range"],
  ["xr", "its range against the other stocks'"],
  ["xv", "its volume against the other stocks'"],
  ["mk", "the whole market's range"],
  ["mka", "the size of the whole market's move"],
];
const D_FEATURES = [
  ["one", "the usual drift"],
  ["r1", "the last session's move"],
  ["clv", "where it closed in the session's range"],
  ["gs", "the last session's gap"],
  ["r5", "the last week's move"],
  ["m1", "the last month's move"],
  ["d20", "its place in the 20-session range"],
  ["tr", "the price against its 50-session average"],
  ["rv", "the last session's move on unusual volume"],
  ["lr1", "the last session's range against its usual"],
  ["lv1", "the last session's volume against its usual"],
  ["mr1", "the whole market's move"],
  ["xr1", "its move against the other stocks'"],
  // 31 Dec 2026 (docs/architecture/60-the-night-and-the-day.md): the night and the day are two different markets
  ["on60", "how it usually opens against the close before"],
  ["oc60", "how it usually moves from the open to the close"],
  ["xon", "its usual opening jump against the other stocks'"],
  ["xoc", "its usual move in the day against the other stocks'"],
  ["xs", "how much it swings against the other stocks"],
  ["x5", "its week against the other stocks'"],
];
const B_FEATURES = [
  ["one", "the usual"],
  ["lh", "the last hour's move"],
  ["lhA", "the size of the last hour's move"],
  ["vw", "the close against the session's average price"],
  ["vwA", "how far the close was from the average price"],
  ["late", "the share of volume in the last hour"],
  ["first", "the first hour's share of the range"],
  ["effS", "how directly the session moved, with its direction"],
  ["eff", "how directly the session moved"],
];
const PA = A_FEATURES.length;
const PD = D_FEATURES.length;
const PB = B_FEATURES.length;

const { num, r2, r3, r1 } = require("../figures");
const clip = (/** @type {number} */ x, /** @type {number} */ m = 6) => (x > m ? m : x < -m ? -m : x);
const sgn = (/** @type {number} */ x) => (x > 0 ? 1 : x < 0 ? -1 : 0);

/* ============================================================ the readings of one stock */

/** Valid daily bars, oldest first, one per date. */
function clean(/** @type {Day[]} */ days) {
  /** @type {Day[]} */ const out = [];
  let prev = "";
  for (const b of days || []) {
    if (!b || typeof b.date !== "string" || b.date <= prev) continue;
    if (!num(b.o) || !num(b.h) || !num(b.l) || !num(b.c) || b.o <= 0 || b.c <= 0 || b.h < b.l) continue;
    // a bar that is already whole is kept as it is (no second copy of five years of 500 stocks)
    const whole = b.h >= b.o && b.h >= b.c && b.l <= b.o && b.l <= b.c && num(b.v) && b.v >= 0;
    out.push(whole ? b : { date: b.date, o: b.o, h: Math.max(b.h, b.o, b.c), l: Math.min(b.l, b.o, b.c), c: b.c, v: num(b.v) && b.v > 0 ? b.v : 0 });
    prev = b.date;
  }
  return out;
}

/**
 * Every session's readings for one stock, each from that session and the ones before it only.
 * Returns { n, days, ok, elig, f (n × Q), ar20, sig, yA, yD, rpN, ocN }   y*, rpN, ocN: the NEXT session's outcome (NaN at the end)
 */
function readings(/** @type {Day[]} */ days0) {
  const days = clean(days0);
  const n = days.length;
  const R = { n, days, ok: new Uint8Array(n), elig: new Uint8Array(n), f: new Float32Array(n * Q), ar20: new Float32Array(n), sig: new Float32Array(n), yA: new Float32Array(n).fill(NaN), yD: new Float32Array(n).fill(NaN), rpN: new Float32Array(n).fill(NaN), ocN: new Float32Array(n).fill(NaN) };
  if (n < WARM + 1) return R;
  const rp = new Float64Array(n);
  const lc = new Float64Array(n);
  const sum = (/** @type {Float64Array} */ S, /** @type {number} */ a, /** @type {number} */ b) => S[b + 1] - S[a]; // the sum of [a..b]
  const Srp = new Float64Array(n + 1);
  const Sv = new Float64Array(n + 1);
  const Stv = new Float64Array(n + 1);
  const Slr = new Float64Array(n + 1);
  const Slr2 = new Float64Array(n + 1);
  const Sc = new Float64Array(n + 1);
  const Son = new Float64Array(n + 1); // the night: the close before to the open
  const Soc = new Float64Array(n + 1); // the day: the open to the close
  for (let i = 0; i < n; i += 1) {
    const d = days[i];
    Son[i + 1] = Son[i] + (i ? clip(Math.log(d.o / days[i - 1].c), 0.08) : 0);
    Soc[i + 1] = Soc[i] + clip(Math.log(d.c / d.o), 0.08);
    rp[i] = Math.max(1e-4, (d.h - d.l) / d.o);
    lc[i] = Math.log(d.c);
    const lr = i ? lc[i] - lc[i - 1] : 0;
    Srp[i + 1] = Srp[i] + rp[i];
    Sv[i + 1] = Sv[i] + d.v;
    Stv[i + 1] = Stv[i] + d.c * d.v;
    Slr[i + 1] = Slr[i] + lr;
    Slr2[i + 1] = Slr2[i] + lr * lr;
    Sc[i + 1] = Sc[i] + d.c;
  }
  for (let i = WARM; i < n; i += 1) {
    const d = days[i];
    const p = days[i - 1];
    const ar20 = sum(Srp, i - 19, i) / 20;
    const ar5 = sum(Srp, i - 4, i) / 5;
    const ar60 = sum(Srp, i - 59, i) / 60;
    const m = sum(Slr, i - 19, i) / 20;
    const s = Math.max(0.004, Math.sqrt(Math.max(0, sum(Slr2, i - 19, i) / 20 - m * m)));
    const v20 = sum(Sv, i - 19, i) / 20;
    const v5 = sum(Sv, i - 4, i) / 5;
    const lr = lc[i] - lc[i - 1];
    const gap = Math.log(d.o / p.c);
    let nr = 1;
    for (let k = i - 6; k < i; k += 1) if (rp[k] <= rp[i]) nr = 0;
    let hi = -Infinity;
    let lo = Infinity;
    for (let k = i - 20; k < i; k += 1) {
      if (days[k].h > hi) hi = days[k].h;
      if (days[k].l < lo) lo = days[k].l;
    }
    const brkS = d.c > hi ? 1 : d.c < lo ? -1 : 0;
    const top = Math.max(hi, d.h);
    const bot = Math.min(lo, d.l);
    const sma50 = sum(Sc, i - 49, i) / 50;
    const lv1 = d.v > 0 && v20 > 0 ? clip(Math.log(d.v / v20), 3) : 0;
    const rr = clip(lr / s);
    const o = i * Q;
    R.f[o + O.lr1] = clip(Math.log(rp[i] / ar20), 3);
    R.f[o + O.lr5] = clip(Math.log(ar5 / ar20), 3);
    R.f[o + O.lr20] = clip(Math.log(ar20 / ar60), 3);
    R.f[o + O.lv1] = lv1;
    R.f[o + O.lv5] = v5 > 0 && v20 > 0 ? clip(Math.log(v5 / v20), 3) : 0;
    R.f[o + O.ab1] = Math.min(6, Math.abs(lr) / s);
    R.f[o + O.gp] = Math.min(6, Math.abs(gap) / s);
    R.f[o + O.nr7] = nr;
    R.f[o + O.ins] = d.h <= p.h && d.l >= p.l ? 1 : 0;
    R.f[o + O.brk] = brkS ? 1 : 0;
    R.f[o + O.r1] = rr;
    R.f[o + O.clv] = d.h > d.l ? (2 * d.c - d.h - d.l) / (d.h - d.l) : 0;
    R.f[o + O.gs] = clip(gap / s);
    R.f[o + O.r5] = clip((lc[i] - lc[i - 5]) / (s * Math.sqrt(5)));
    R.f[o + O.m1] = clip((lc[i] - lc[i - 21]) / (s * Math.sqrt(21)));
    R.f[o + O.d20] = top > bot ? ((d.c - bot) / (top - bot)) * 2 - 1 : 0;
    R.f[o + O.tr] = clip(Math.log(d.c / sma50) / (s * Math.sqrt(50)));
    R.f[o + O.rv] = rr * Math.max(0, Math.min(2, lv1));
    R.f[o + O.on60] = clip(sum(Son, i - 59, i) / (s * Math.sqrt(60)));
    R.f[o + O.oc60] = clip(sum(Soc, i - 59, i) / (s * Math.sqrt(60)));
    R.ar20[i] = ar20;
    R.sig[i] = s;
    R.ok[i] = 1;
    R.elig[i] = d.c >= MIN_PRICE && sum(Stv, i - 19, i) / 20 >= MIN_TURNOVER ? 1 : 0;
    if (i + 1 < n) {
      const x = days[i + 1];
      R.rpN[i] = rp[i + 1];
      R.ocN[i] = x.c / x.o - 1;
      R.yA[i] = clip(Math.log(rp[i + 1] / ar20), 3);
      R.yD[i] = clip(Math.log(x.c / x.o) / s, 5);
    }
  }
  return R;
}

/**
 * The shape of one session from its 5-minute bars (oldest first): what the daily bar cannot say.
 * Returns [lastHour, vwap, late, first, eff] — the last hour's log move, the close against VWAP (log), the last hour's
 *          share of the volume, the first hour's share of the range, |close − open| over the path walked — or null
 */
function shapeOf(/** @type {Bar[]} */ bars) {
  const n = bars ? bars.length : 0;
  if (n < 60) return null;
  let hi = -Infinity;
  let lo = Infinity;
  let pv = 0;
  let vol = 0;
  let late = 0;
  let path = 0;
  let h1 = -Infinity;
  let l1 = Infinity;
  const cut = n - 12; // the last hour: twelve 5-minute bars
  for (let i = 0; i < n; i += 1) {
    const b = bars[i];
    if (b.h > hi) hi = b.h;
    if (b.l < lo) lo = b.l;
    const v = Number(b.v) > 0 ? /** @type {number} */ (b.v) : 0;
    pv += ((b.h + b.l + b.c) / 3) * v;
    vol += v;
    if (i >= cut) late += v;
    if (i < 12) {
      if (b.h > h1) h1 = b.h;
      if (b.l < l1) l1 = b.l;
    }
    path += Math.abs(b.c - (i ? bars[i - 1].c : b.o));
  }
  const c = bars[n - 1].c;
  const o = bars[0].o;
  if (!(c > 0) || !(o > 0) || !(hi > lo)) return null;
  const vwap = vol > 0 ? pv / vol : (hi + lo + c) / 3;
  return [Math.log(c / bars[cut - 1].c), Math.log(c / vwap), vol > 0 ? late / vol : 0.16, (h1 - l1) / (hi - lo), path > 0 ? Math.abs(c - o) / path : 0];
}

const FIRST_BAR = 9 * 60 + 15; // minutes of the day, India
const LAST_BAR = 15 * 60 + 15; // the 5-minute bar that ends at 3:20 PM
const minuteOf = (/** @type {number} */ t) => Math.floor(t / 60000 + 330) % 1440;
/**
 * What an order could have had that session: from the first price after the opening five minutes (9:20) to 3:20 PM, in
 * percent. The official open is not a price an order can count on, and a rule that looked good on it failed on this one
 * (docs/architecture/60). null for a session without its first or its late bars.
 */
function dayMove(/** @type {Bar[]} */ bars) {
  const n = bars ? bars.length : 0;
  if (n < 60 || minuteOf(bars[0].t) !== FIRST_BAR) return null;
  let k = n - 1;
  while (k > 0 && minuteOf(bars[k].t) > LAST_BAR) k -= 1;
  const from = bars[0].c;
  return k > 0 && minuteOf(bars[k].t) >= LAST_BAR - 15 && from > 0 && bars[k].c > 0 ? (bars[k].c / from - 1) * 100 : null;
}

/* ============================================================ fitting, from sums alone */

const newStat = (/** @type {number} */ P) => ({ P, A: new Float64Array(P * P), v: new Float64Array(P), yy: 0, n: 0 });
function addRow(/** @type {St} */ st, /** @type {number[] | Float64Array} */ x, /** @type {number} */ y) {
  const P = st.P;
  for (let a = 0; a < P; a += 1) {
    const xa = x[a];
    if (xa === 0) continue;
    st.v[a] += xa * y;
    const o = a * P;
    for (let b = a; b < P; b += 1) st.A[o + b] += xa * x[b];
  }
  st.yy += y * y;
  st.n += 1;
}
function addStat(/** @type {St} */ into, /** @type {St} */ s) {
  for (let k = 0; k < into.A.length; k += 1) into.A[k] += s.A[k];
  for (let k = 0; k < into.P; k += 1) into.v[k] += s.v[k];
  into.yy += s.yy;
  into.n += s.n;
  return into;
}
/** (XᵀX + λ·n on every weight but the constant) β = Xᵀy, from the sums alone (the upper triangle is kept). */
function solve(/** @type {St} */ st, /** @type {number} */ lambda) {
  const P = st.P;
  const M = Array.from({ length: P }, () => new Array(P + 1).fill(0));
  for (let a = 0; a < P; a += 1) {
    for (let b = a; b < P; b += 1) {
      M[a][b] = st.A[a * P + b];
      M[b][a] = st.A[a * P + b];
    }
    M[a][P] = st.v[a];
    if (a > 0) M[a][a] += lambda * st.n;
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
function mseOf(/** @type {St} */ st, /** @type {Float64Array} */ beta) {
  if (!st.n) return Infinity;
  const P = st.P;
  let q = 0;
  let l = 0;
  for (let a = 0; a < P; a += 1) {
    if (beta[a] === 0) continue;
    l += beta[a] * st.v[a];
    q += beta[a] * beta[a] * st.A[a * P + a];
    for (let b = a + 1; b < P; b += 1) q += 2 * beta[a] * beta[b] * st.A[a * P + b];
  }
  return (st.yy - 2 * l + q) / st.n;
}
const driftOnly = (/** @type {St} */ st) => {
  const b = new Float64Array(st.P);
  b[0] = st.n ? st.v[0] / st.n : 0;
  return b;
};
/**
 * Choose and fit. `inner` = the sums of the earlier sessions, `val` = the latest ones: the plainest answer wins unless a
 * richer one misses by less on `val`, which it was not fitted on. The chosen kind is then refitted on both.
 * Returns { kind: "none" | "drift" | "ridge", lambda, beta, base }
 */
function chooseFit(/** @type {St} */ inner, /** @type {St} */ val, /** @type {{ minInner?: number, minVal?: number }} */ { minInner = 5000, minVal = 1000 } = {}) {
  const P = inner.P;
  const all = addStat(addStat(newStat(P), inner), val);
  const base = all.n ? all.v[0] / all.n : 0;
  const zero = new Float64Array(P);
  /** @type {{ kind: string, lambda: number | null, err: number }} */ let best = { kind: "none", lambda: null, err: mseOf(val, zero) };
  if (inner.n >= minInner && val.n >= minVal) {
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
  return { kind: best.kind, lambda: best.lambda, beta, base };
}
const dot = (/** @type {number[] | Float64Array} */ beta, /** @type {number[] | Float64Array} */ x) => {
  let z = 0;
  for (let j = 0; j < beta.length; j += 1) z += beta[j] * x[j];
  return z;
};

/* ============================================================ one session, all the stocks together */

/** Ranks scaled to unit variance: the lowest −1.73, the highest +1.73 (ties share the average rank). */
function ranks(/** @type {Float64Array} */ vals) {
  const n = vals.length;
  const out = new Float64Array(n);
  if (n < 2) return out;
  const idx = Array.from({ length: n }, (_, j) => j).sort((a, b) => vals[a] - vals[b]);
  let a = 0;
  while (a < n) {
    let b = a;
    while (b + 1 < n && vals[idx[b + 1]] === vals[idx[a]]) b += 1;
    const rk = ((a + b) / 2 / (n - 1) - 0.5) * Math.sqrt(12);
    for (let k = a; k <= b; k += 1) out[idx[k]] = rk;
    a = b + 1;
  }
  return out;
}

/**
 * The two input rows of every stock present on one session. `at` = [{ R, i }]: each stock's readings and its own index.
 * Returns { xa: Float64Array(n × PA), xd: Float64Array(n × PD), market: { mk, mka, mr1 } }
 */
function crossSection(/** @type {AtRow[]} */ at) {
  const n = at.length;
  const lr1 = new Float64Array(n);
  const lv1 = new Float64Array(n);
  const rr = new Float64Array(n);
  const on = new Float64Array(n);
  const oc = new Float64Array(n);
  const sw = new Float64Array(n);
  const wk = new Float64Array(n);
  let mk = 0;
  let mka = 0;
  let mr1 = 0;
  for (let k = 0; k < n; k += 1) {
    const { R, i } = at[k];
    const o = i * Q;
    lr1[k] = R.f[o + O.lr1];
    lv1[k] = R.f[o + O.lv1];
    rr[k] = R.f[o + O.r1];
    on[k] = R.f[o + O.on60] * R.sig[i];
    oc[k] = R.f[o + O.oc60] * R.sig[i];
    sw[k] = R.sig[i];
    wk[k] = R.f[o + O.r5];
    mk += lr1[k];
    mka += R.f[o + O.ab1];
    mr1 += rr[k];
  }
  mk /= n || 1;
  mka /= n || 1;
  mr1 /= n || 1;
  const xr = ranks(lr1);
  const xv = ranks(lv1);
  const xr1 = ranks(rr);
  const night = [ranks(on), ranks(oc), ranks(sw), ranks(wk)];
  const xa = new Float64Array(n * PA);
  const xd = new Float64Array(n * PD);
  for (let k = 0; k < n; k += 1) {
    const { R, i } = at[k];
    const o = i * Q;
    const a = k * PA;
    xa[a] = 1;
    for (let j = 0; j < 10; j += 1) xa[a + 1 + j] = R.f[o + j]; // lr1 … brk: the first ten own readings, in A's order
    xa[a + 11] = xr[k];
    xa[a + 12] = xv[k];
    xa[a + 13] = mk;
    xa[a + 14] = mka;
    const d = k * PD;
    xd[d] = 1;
    for (let j = 0; j < 8; j += 1) xd[d + 1 + j] = R.f[o + 10 + j]; // r1 … rv
    xd[d + 9] = lr1[k];
    xd[d + 10] = lv1[k];
    xd[d + 11] = mr1;
    xd[d + 12] = xr1[k];
    xd[d + 13] = R.f[o + O.on60];
    xd[d + 14] = R.f[o + O.oc60];
    for (let j = 0; j < 4; j += 1) xd[d + 15 + j] = night[j][k];
  }
  return { xa, xd, market: { mk, mka, mr1 } };
}

/** The shape row of a stock's session, in the model's units. `s` = the stock's daily volatility that session. */
function shapeRow(/** @type {number[]} */ sh, /** @type {number} */ s) {
  const lh = clip(sh[0] / s, 4);
  const vw = clip(sh[1] / s, 4);
  const eff = Math.min(1, Math.max(0, sh[4]));
  return [1, lh, Math.abs(lh), vw, Math.abs(vw), clip(Math.log(Math.max(0.01, sh[2]) / 0.16), 3), Math.min(1, Math.max(0, sh[3])), eff * sgn(sh[0] + sh[1]), eff];
}

/* ============================================================ the bench */

function tOf(/** @type {number[]} */ xs) {
  const c = ST.clustered(xs);
  return { mean: c.mean, t: num(c.t) ? c.t : null, n: xs.length };
}

/** Keep at most SAMPLE values, evenly through the stream. */
function sampler(/** @type {number} */ cap = SAMPLE) {
  /** @type {(number | number[])[]} */ const kept = [];
  let seen = 0;
  let step = 1;
  return {
    add(/** @type {number | number[]} */ v) {
      if (seen % step === 0) {
        kept.push(v);
        if (kept.length >= cap * 2) {
          for (let k = 0; k < cap; k += 1) kept[k] = kept[k * 2];
          kept.length = cap;
          step *= 2;
        }
      }
      seen += 1;
    },
    values: () => kept,
  };
}

/**
 * Fit and score. @param stocks - [{ symbol, days: [{ date, o, h, l, c, v }], shapes?: Map(date → shapeOf(...)) }]
 *   moves?: Map(date → dayMove(...)): the leans are also counted at the prices an order could have had
 * @param opts.pause  awaited now and then, so a long run never holds the server
 * Returns { version, available, reason?, sessions, from, to, firstScored, scored, stocks, rules, rows, model }
 * @returns {Promise<BenchResult>}
 */
async function bench(/** @type {Stock[]} */ stocks, /** @type {{ pause?: () => Promise<unknown>, member?: ((symbol: string, date: string) => boolean | null) | null }} */ { pause = async () => {}, member = null } = {}) {
  /** @type {Shape[]} */ const use = [];
  for (const s of stocks || []) {
    const R = readings(s.days);
    if (R.n >= WARM + 30) use.push(/** @type {Shape} */ ({ symbol: s.symbol, R, shapes: s.shapes instanceof Map ? s.shapes : null, moves: s.moves instanceof Map ? s.moves : null })); // `at` is set below
    if (use.length % 25 === 0) await pause();
  }
  if (use.length < MIN_STOCKS) return { version: VERSION, available: false, reason: `It needs the daily history of at least ${MIN_STOCKS} stocks; ${use.length} could be read.`, rows: [], model: null };
  /** @type {Set<string>} */ const set = new Set();
  for (const u of use) for (const d of u.R.days) set.add(d.date);
  const dates = [...set].sort().slice(-(MAX_SESSIONS + 1));
  const G = dates.length;
  if (G < WARM + MIN_TRAIN + 2 * FOLD) return { version: VERSION, available: false, reason: `It needs about ${Math.round((WARM + MIN_TRAIN + 2 * FOLD) / 21)} months of daily history; ${G} sessions could be read.`, rows: [], model: null };
  const gOf = new Map(dates.map((d, g) => [d, g]));
  // each stock's own index on every session (−1: not traded, or before its history)
  for (const u of use) {
    u.at = new Int32Array(G).fill(-1);
    for (let i = 0; i < u.R.n; i += 1) {
      const g = gOf.get(u.R.days[i].date);
      if (g !== undefined) u.at[g] = i;
    }
  }
  await pause();

  // the sums of every session's rows, kept by the session their OUTCOME became known
  const sA = /** @type {(NewStatOut | null)[]} */ (Array.from({ length: G }, () => null));
  const sD = /** @type {(NewStatOut | null)[]} */ (Array.from({ length: G }, () => null));
  const sBa = /** @type {(NewStatOut | null)[]} */ (Array.from({ length: G }, () => null));
  const sBd = /** @type {(NewStatOut | null)[]} */ (Array.from({ length: G }, () => null));
  const sumOf = (/** @type {(NewStatOut | null)[]} */ list, /** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ P) => {
    const st = newStat(P);
    for (let g = Math.max(0, from); g < to; g += 1) if (list[g]) addStat(st, /** @type {NewStatOut} */ (list[g]));
    return st;
  };
  const fitAt = /** @param {(NewStatOut | null)[]} list @param {number} g @param {number} P @param {{ minInner: number, minVal: number }} [o] */ (list, g, P, o) => chooseFit(sumOf(list, 0, g - VAL, P), sumOf(list, g - VAL, g, P), o);

  /** @type {Fit | null} */ let mA = null;
  /** @type {(Fit & { drift: number }) | null} */ let mD = null;
  /** @type {Fit | null} */ let mBa = null;
  /** @type {Fit | null} */ let mBd = null;
  let firstScored = -1;
  let shapeDates = 0;
  // the whole market's average move from the open, one figure a session, kept by the session it became known
  const together = new Float64Array(G).fill(NaN);
  const driftTo = (/** @type {number} */ g) => {
    let a = 0;
    let n = 0;
    for (let k = 0; k < g; k += 1) if (num(together[k])) (a += together[k]), (n += 1);
    return n ? a / n : 0;
  };
  const first = WARM + MIN_TRAIN;
  /** @type {Seen} */ const seen = { tenR: [], ruleR: [], allR: [], dTen: [], dSe: [], dHit: [], dNet: [], dSel: [], fNet: [], fWeak: [], dBa: [], dBd: [] };
  const tot = { seA: 0, seA0: 0, rows: 0, calls: 0, hits: 0, driftHits: 0, tenCalls: 0, tenHits: 0, tenNet: 0, fCalls: 0, fHits: 0, wCalls: 0, wHits: 0, bRows: 0, baE0: 0, baE1: 0, bdE0: 0, bdE1: 0 };
  const resA = sampler();
  const conf = sampler(); // [|lean|, right 1/0]
  const chosen = { a: { none: 0, drift: 0, ridge: 0 }, d: { none: 0, drift: 0, ridge: 0 } };

  for (let g = WARM; g < G; g += 1) {
    if (g >= first && (g - first) % FOLD === 0) {
      mA = fitAt(sA, g, PA);
      mD = { ...fitAt(sD, g, PD), drift: driftTo(g) };
      /** @type {Record<string, number>} */ (chosen.a)[mA.kind] += 1;
      /** @type {Record<string, number>} */ (chosen.d)[mD.kind] += 1;
      mBa = shapeDates >= SHAPE_MIN_DATES ? fitAt(sBa, g, PB, { minInner: 3000, minVal: 800 }) : null;
      mBd = shapeDates >= SHAPE_MIN_DATES ? fitAt(sBd, g, PB, { minInner: 3000, minVal: 800 }) : null;
      await pause();
    }
    /** @type {{ u: Shape, R: ReadingsOut, i: number }[]} */ const at = [];
    for (const u of use) {
      const i = u.at[g];
      if (i >= 0 && u.R.ok[i]) at.push({ u, R: u.R, i });
    }
    if (at.length < MIN_STOCKS) continue;
    const cs = crossSection(at);
    const date = dates[g];
    const el = []; // the eligible rows with an outcome, for the scoring
    let shapesHere = 0;
    const accBa = { e0: 0, e1: 0, n: 0 };
    const accBd = { e0: 0, e1: 0, n: 0 };
    // what the day did to every stock alike (each against its own usual swing)
    let ySum = 0;
    let yN = 0;
    let gNext = -1;
    for (const { R, i } of at) {
      if (!num(R.yD[i])) continue;
      ySum += R.yD[i];
      yN += 1;
      const q = gOf.get(R.days[i + 1].date);
      if (q !== undefined && (gNext < 0 || q < gNext)) gNext = q;
    }
    const yDay = yN ? ySum / yN : 0;
    if (yN >= MIN_STOCKS && gNext >= 0) together[gNext] = yDay;
    for (let k = 0; k < at.length; k += 1) {
      const { u, R, i } = at[k];
      const yA = R.yA[i];
      if (!num(yA)) continue; // no next session yet
      const gOut = gOf.get(R.days[i + 1].date);
      if (gOut === undefined) continue;
      const xa = cs.xa.subarray(k * PA, k * PA + PA);
      const xd = cs.xd.subarray(k * PD, k * PD + PD);
      const yD = R.yD[i] - yDay; // against the other stocks of that day
      addRow(sA[gOut] || (sA[gOut] = newStat(PA)), xa, yA);
      addRow(sD[gOut] || (sD[gOut] = newStat(PD)), xd, yD);
      if (!mA) continue;
      const pa = dot(mA.beta, xa);
      const pd = dot(/** @type {Fit} */ (mD).beta, xd);
      // what the first model missed, against the shape of the session (out of sample: mA was fitted before this session)
      const sh = u.shapes ? u.shapes.get(date) : null;
      if (sh) {
        const xb = shapeRow(sh, R.sig[i]);
        const ra = yA - pa;
        const rd = yD - pd;
        addRow(sBa[gOut] || (sBa[gOut] = newStat(PB)), xb, ra);
        addRow(sBd[gOut] || (sBd[gOut] = newStat(PB)), xb, rd);
        shapesHere += 1;
        if (mBa && mBd) {
          const ba = dot(mBa.beta, xb);
          const bd = dot(mBd.beta, xb);
          accBa.e0 += ra * ra;
          accBa.e1 += (ra - ba) * (ra - ba);
          accBa.n += 1;
          accBd.e0 += rd * rd;
          accBd.e1 += (rd - bd) * (rd - bd);
          accBd.n += 1;
        }
      }
      // the scoring picks its ten where the real list does: among the stocks that counted that day (31 Dec 2026)
      if (R.elig[i] && (!member || member(u.symbol, R.days[i + 1].date))) el.push({ pa, pd: /** @type {Fit & { drift: number }} */ (mD).drift + pd, yA, ar: R.ar20[i], rpN: R.rpN[i], ocN: R.ocN[i], move: u.moves ? u.moves.get(R.days[i + 1].date) : null });
    }
    if (shapesHere >= MIN_STOCKS) shapeDates += 1;
    if (accBa.n >= MIN_STOCKS) {
      seen.dBa.push((accBa.e0 - accBa.e1) / accBa.n);
      seen.dBd.push((accBd.e0 - accBd.e1) / accBd.n);
      tot.bRows += accBa.n;
      tot.baE0 += accBa.e0;
      tot.baE1 += accBa.e1;
      tot.bdE0 += accBd.e0;
      tot.bdE1 += accBd.e1;
    }
    if (!mA || el.length < 3 * TOP) continue;
    if (firstScored < 0) firstScored = g;
    // ---- will it move: the model's ten against the ten with the largest average range
    const mean = (/** @type {Shape2[]} */ xs, /** @type {(x: Shape2) => number} */ f) => xs.reduce((a, x) => a + f(x), 0) / xs.length;
    const byModel = [...el].sort((a, b) => b.ar * Math.exp(b.pa) - a.ar * Math.exp(a.pa)).slice(0, TOP);
    const byRule = [...el].sort((a, b) => b.ar - a.ar).slice(0, TOP);
    const tenR = mean(byModel, (x) => x.rpN) * 100;
    const ruleR = mean(byRule, (x) => x.rpN) * 100;
    seen.tenR.push(tenR);
    seen.ruleR.push(ruleR);
    seen.allR.push(mean(el, (x) => x.rpN) * 100);
    seen.dTen.push(tenR - ruleR);
    let se = 0;
    let se0 = 0;
    for (const x of el) {
      se += (x.yA - x.pa) * (x.yA - x.pa);
      se0 += (x.yA - mA.base) * (x.yA - mA.base);
      resA.add(x.yA - x.pa);
    }
    tot.seA += se;
    tot.seA0 += se0;
    tot.rows += el.length;
    seen.dSe.push((se0 - se) / el.length);
    // ---- which way: the third the model leans hardest on, against always calling the usual direction
    if (/** @type {Fit} */ (mD).kind !== "ridge") continue; // it has found nothing about a single stock, so the list names no lean either
    const usual = /** @type {Fit & { drift: number }} */ (mD).drift >= 0 ? 1 : -1;
    const dayMean = mean(el, (x) => x.ocN);
    const lean = [...el].sort((a, b) => Math.abs(b.pd) - Math.abs(a.pd));
    const third = Math.ceil(lean.length / 3);
    let calls = 0;
    let hits = 0;
    let drift = 0;
    let net = 0;
    let over = 0; // its calls against the average stock of that day, so a day on which everything fell proves nothing
    /** @type {Set<Shape2>} */ const leaning = new Set();
    for (let k = 0; k < lean.length; k += 1) {
      const x = lean[k];
      const side = sgn(x.pd);
      const went = sgn(x.ocN);
      if (went !== 0 && side !== 0) conf.add([Math.abs(x.pd), side === went ? 1 : 0]);
      if (k >= third || side === 0) continue;
      leaning.add(x);
      if (went === 0) continue;
      calls += 1;
      if (side === went) hits += 1;
      if (usual === went) drift += 1;
      net += side * x.ocN * 100 - COSTS.roundTripPct();
      over += side * (x.ocN - dayMean) * 100;
    }
    if (calls >= 5) {
      seen.dHit.push(((hits - drift) / calls) * 100);
      seen.dNet.push(net / calls);
      seen.dSel.push(over / calls);
      tot.calls += calls;
      tot.hits += hits;
      tot.driftHits += drift;
    }
    // the same calls at the prices an order could have had, and the WEAK the model finds weakest, sold short
    const atFill = (/** @type {Shape2[]} */ rows, /** @type {(x: Shape2) => number} */ side) => {
      const got = rows.filter((x) => num(x.move) && side(x) !== 0).map((x) => side(x) * /** @type {number} */ (x.move) - COSTS.roundTripPct());
      return { n: got.length, hits: got.filter((v) => v > 0).length, mean: got.length ? got.reduce((a, v) => a + v, 0) / got.length : null };
    };
    const filled = atFill([...leaning], (x) => sgn(x.pd));
    if (filled.n >= 5) {
      seen.fNet.push(/** @type {number} */ (filled.mean));
      tot.fCalls += filled.n;
      tot.fHits += filled.hits;
    }
    const weak = atFill([...el].sort((a, b) => a.pd - b.pd).slice(0, WEAK), () => -1);
    if (weak.n >= WEAK - 1) {
      seen.fWeak.push(/** @type {number} */ (weak.mean));
      tot.wCalls += weak.n;
      tot.wHits += weak.hits;
    }
    for (const x of byModel) {
      if (!leaning.has(x) || sgn(x.ocN) === 0) continue;
      tot.tenCalls += 1;
      if (sgn(x.pd) === sgn(x.ocN)) tot.tenHits += 1;
      tot.tenNet += sgn(x.pd) * x.ocN * 100 - COSTS.roundTripPct();
    }
  }
  await pause();
  if (firstScored < 0 || seen.dTen.length < 10) return { version: VERSION, available: false, reason: "Too few sessions could be scored yet: too few liquid stocks had an outcome on the sessions after the first fit.", rows: [], model: null };

  /* ---- the verdicts */
  const scored = seen.dTen.length;
  const A = tOf(seen.dTen);
  const SE = tOf(seen.dSe);
  const avg = (/** @type {number[]} */ xs) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null);
  /** @type {Shape3} */ const rowA = {
    id: "inplay:activity",
    name: "Which stocks move: the ten's range on the day",
    dates: scored,
    t: r2(A.t),
    tenRangePct: r2(avg(seen.tenR)),
    ruleRangePct: r2(avg(seen.ruleR)),
    allRangePct: r2(avg(seen.allR)),
    gainPct: r2(A.mean),
    missSkillPct: tot.seA0 > 0 ? r1((1 - tot.seA / tot.seA0) * 100) : null,
    tMiss: r2(SE.t),
    rows: tot.rows,
    chosen: chosen.a,
  };
  rowA.verdict = scored >= PASS.dates && Number(A.t) >= PASS.t && Number(A.mean) > 0 ? BEATS_RULE : scored >= PASS.dates && Number(A.t) <= -PASS.t ? WORSE_RULE : "not proven";
  rowA.why =
    rowA.verdict === BEATS_RULE
      ? `Its ten moved ${rowA.tenRangePct}% on the day on average, the average-range rule's ten ${rowA.ruleRangePct}% and every liquid stock ${rowA.allRangePct}% (${scored} sessions it was not fitted on, t ${rowA.t}).`
      : scored < PASS.dates
        ? `Only ${scored} sessions could be scored; a verdict needs ${PASS.dates}.`
        : `Its ten moved ${rowA.tenRangePct}% on the day, the average-range rule's ten ${rowA.ruleRangePct}% (t ${rowA.t}): not a clear difference.`;
  const Dh = tOf(seen.dHit);
  const Dn = tOf(seen.dNet);
  const Ds = tOf(seen.dSel);
  const fillOf = (/** @type {number[]} */ xs, /** @type {number} */ n, /** @type {number} */ hits) => (xs.length ? { dates: xs.length, calls: n, wonPct: r1((hits / n) * 100), netPct: r3(tOf(xs).mean), t: r2(tOf(xs).t) } : null);
  const fill = fillOf(seen.fNet, tot.fCalls, tot.fHits);
  const weakest = fillOf(seen.fWeak, tot.wCalls, tot.wHits);
  /** @type {Shape3} */ const rowD = {
    id: "inplay:direction",
    name: "Which way from the open: the third it leans hardest on",
    dates: seen.dHit.length,
    t: r2(Dh.t),
    calls: tot.calls,
    hitPct: tot.calls ? r1((tot.hits / tot.calls) * 100) : null,
    driftHitPct: tot.calls ? r1((tot.driftHits / tot.calls) * 100) : null,
    dHitPct: r2(Dh.mean),
    netPct: r3(Dn.mean),
    tNet: r2(Dn.t),
    overPct: r3(Ds.mean),
    tOver: r2(Ds.t),
    picks: seen.dSel.length >= PASS.dates && num(Ds.t) && Ds.t >= LEAN_T,
    ten: { calls: tot.tenCalls, hitPct: tot.tenCalls ? r1((tot.tenHits / tot.tenCalls) * 100) : null, netPct: tot.tenCalls ? r3(tot.tenNet / tot.tenCalls) : null },
    fill, // the same calls from 9:20 to 3:20 PM on the sessions whose 5-minute bars are kept
    weakest, // the five it finds weakest, sold short over the same hours
    chosen: chosen.d,
  };
  rowD.verdict = rowD.dates >= PASS.dates && Number(Dh.t) >= PASS.t && Number(Dh.mean) > 0 ? BEATS_DRIFT : rowD.dates >= PASS.dates && Number(Dh.t) <= -PASS.t ? WORSE_DRIFT : "not proven";
  rowD.pays = rowD.verdict === BEATS_DRIFT && Number(Dn.mean) > 0 && Number(Dn.t) >= PASS.t && (!fill || fill.dates < PASS.dates || Number(fill.netPct) > 0); // after an estimated round-trip cost, open to close, and not lost again at real prices
  rowD.why =
    rowD.dates < PASS.dates
      ? `Only ${rowD.dates} sessions could be scored; a verdict needs ${PASS.dates}.`
      : `Right on ${rowD.hitPct}% of ${rowD.calls} calls; always calling the usual direction was right on ${rowD.driftHitPct}% of them (t ${rowD.t}). Its calls did ${rowD.overPct}% better than the average stock of the same day, before costs (t ${rowD.tOver}). Open to close after costs: ${rowD.netPct}% a call${rowD.pays ? "" : ", which is not a proven profit"}.${fill ? ` At prices an order could have had (9:20 to 3:20 PM, ${fill.dates} sessions): ${fill.netPct}% a call after costs (t ${fill.t}).` : ""}${weakest ? ` The five it finds weakest, sold short: ${weakest.netPct}% (t ${weakest.t}).` : ""}`;
  const shapeRowOf = (/** @type {string} */ id, /** @type {string} */ name, /** @type {number} */ e0, /** @type {number} */ e1, /** @type {number[]} */ ds) => {
    const T = tOf(ds);
    const cut = e0 > 0 ? 1 - e1 / e0 : null;
    /** @type {Shape3} */ const row = { id, name, dates: ds.length, t: r2(T.t), rows: tot.bRows, cutPct: num(cut) ? r2(cut * 100) : null };
    row.verdict = ds.length >= 30 && tot.bRows >= SHAPE_MIN_ROWS && num(cut) && cut >= SHAPE_GAIN && Number(T.t) >= PASS.t ? HELPS : "not proven";
    row.why = !ds.length ? "No session with 5-minute bars could be scored yet: the NIFTY 500 history fills itself in the evening." : row.verdict === HELPS ? `It cut the squared miss by ${row.cutPct}% on ${tot.bRows} rows it was not fitted on (t ${row.t}).` : `It cut the squared miss by ${row.cutPct ?? "—"}% on ${tot.bRows} rows (t ${row.t ?? "—"}); it needs ${SHAPE_GAIN * 100}% on ${SHAPE_MIN_ROWS} rows at t ${PASS.t}.`;
    return row;
  };
  const rowBa = shapeRowOf("inplay:shape-activity", "The session's shape, for the range", tot.baE0, tot.baE1, seen.dBa);
  const rowBd = shapeRowOf("inplay:shape-direction", "The session's shape, for the direction", tot.bdE0, tot.bdE1, seen.dBd);
  const rows = /** @type {Shape3[]} */ ([rowA, rowD, rowBa, rowBd]);
  const passWord = (/** @type {Shape3} */ r) => (r.id === "inplay:activity" ? BEATS_RULE : r.id === "inplay:direction" ? BEATS_DRIFT : HELPS);
  // one family of four: Holm's rule needs one pass word, so each row is marked with its own first
  for (const r of rows) r._pass = r.verdict === passWord(r) ? "pass" : "no";
  holm(rows.map((r) => Object.assign(r, { _v: r.verdict, verdict: r._pass })), { passWord: "pass", tOf: (/** @type {Shape3} */ r) => r.t, dfOf: (/** @type {Shape3} */ r) => (r.dates || 0) - 1 });
  for (const r of rows) {
    r.verdict = r._v;
    delete r._v;
    delete r._pass;
    if (r.strict && r.strict.why) r.strict.why = r.strict.why.replace(/engines tried/g, "things tried").replace("Does not pass the plain bench.", "Not proven on the plain reading.");
    r.leads = Boolean(r.strict && r.strict.pass);
  }

  /* ---- the model kept for the list: fitted on every session */
  const fA = fitAt(sA, G, PA);
  const fD = { ...fitAt(sD, G, PD), drift: driftTo(G) };
  const fBa = shapeDates >= SHAPE_MIN_DATES ? fitAt(sBa, G, PB, { minInner: 3000, minVal: 800 }) : null;
  const fBd = shapeDates >= SHAPE_MIN_DATES ? fitAt(sBd, G, PB, { minInner: 3000, minVal: 800 }) : null;
  const res = /** @type {number[]} */ (resA.values()).sort((a, b) => a - b);
  const cv = /** @type {[number, number][]} */ (conf.values()).sort((a, b) => a[0] - b[0]);
  /** @type {{ from: number, n: number, hitPct: number }[]} */ const buckets = [];
  for (let k = 0; k < 6 && cv.length >= 600; k += 1) {
    const part = cv.slice(Math.floor((k * cv.length) / 6), Math.floor(((k + 1) * cv.length) / 6));
    buckets.push({ from: /** @type {number} */ (r3(part[0][0])), n: part.length, hitPct: r1((part.reduce((a, x) => a + x[1], 0) / part.length) * 100) });
  }
  const arr = (/** @type {Float64Array} */ b) => Array.from(b, (x) => Math.round(x * 1e5) / 1e5);
  const model = {
    version: VERSION,
    trainedTo: dates[G - 1],
    a: { beta: arr(fA.beta), kind: fA.kind, lambda: fA.lambda, base: r3(fA.base), leads: rowA.leads },
    d: { beta: arr(fD.beta), kind: fD.kind, lambda: fD.lambda, drift: r3(fD.drift), picks: rowD.picks, leads: rowD.leads, pays: Boolean(rowD.pays && rowD.leads) },
    band: res.length >= 200 ? { q05: r3(ST.quantile(res, 0.05)), q16: r3(ST.quantile(res, 0.16)), q84: r3(ST.quantile(res, 0.84)), q95: r3(ST.quantile(res, 0.95)) } : null,
    conf: buckets,
    shape: { a: fBa ? { beta: arr(fBa.beta), on: rowBa.leads } : null, d: fBd ? { beta: arr(fBd.beta), on: rowBd.leads } : null },
  };
  return {
    version: VERSION,
    available: true,
    sessions: G,
    from: dates[0],
    to: dates[G - 1],
    firstScored: dates[firstScored],
    scored,
    stocks: use.length,
    shapeSessions: shapeDates,
    rules: { warm: WARM, minTrain: MIN_TRAIN, fold: FOLD, dates: PASS.dates, t: PASS.t, top: TOP, minPrice: MIN_PRICE, minTurnoverCr: MIN_TURNOVER / 1e7, costPct: COSTS.roundTripPct() },
    rows,
    model,
  };
}

/* ============================================================ the list for the next session */

/** The three inputs that moved a forecast most: [{ id, name, push }] (push > 0 raised it). */
function pushes(/** @type {string[][]} */ features, /** @type {number[]} */ beta, /** @type {Float64Array} */ x) {
  /** @type {{ id: string, name: string, push: number }[]} */ const out = [];
  for (let j = 1; j < beta.length; j += 1) {
    const p = beta[j] * x[j];
    if (Math.abs(p) > 1e-4) out.push({ id: features[j][0], name: features[j][1], push: Math.round(p * 1000) / 1000 });
  }
  return out.sort((a, b) => Math.abs(b.push) - Math.abs(a.push)).slice(0, 3);
}

/**
 * Every liquid stock ranked for the session after its last bar, from the model the bench kept.
 * @param stocks - [{ symbol, days, shape?: shapeOf(the last session's 5-minute bars) }]
 * Returns { available, date (the last session), stocks, eligible, market, list: [{ symbol, close, usualRangePct,
 *            expRangePct, low68Pct, high68Pct, rangeX, lean, pUp, leanHitPct, facts, pushesA, pushesD, shapeUsed }] }
 * @returns {RankNowResult}
 */
function rankNow(/** @type {{ symbol: string, days: Day[], shape: null }[]} */ stocks, /** @type {RecordModel} */ model) {
  if (!model || model.version !== VERSION || !model.a || !Array.isArray(model.a.beta) || model.a.beta.length !== PA || !Array.isArray(model.d.beta) || model.d.beta.length !== PD) return { available: false, reason: "Not learned yet: the nightly run fits the model once the daily history is in.", list: [] };
  /** @type {AtRow[]} */ const all = [];
  for (const s of stocks || []) {
    const R = readings(s.days);
    const i = R.n - 1;
    if (i >= WARM && R.ok[i]) all.push({ symbol: s.symbol, R, i, shape: Array.isArray(s.shape) ? s.shape : null });
  }
  if (all.length < MIN_STOCKS) return { available: false, reason: `It needs the daily history of at least ${MIN_STOCKS} stocks; ${all.length} could be read.`, list: [] };
  let date = "";
  for (const x of all) if (x.R.days[x.i].date > date) date = x.R.days[x.i].date;
  const at = all.filter((x) => x.R.days[x.i].date === date);
  if (at.length < MIN_STOCKS) return { available: false, reason: `Only ${at.length} stocks have a bar for ${date}: the daily history is still filling.`, list: [] };
  const cs = crossSection(at);
  /** @type {Partial<NonNullable<typeof model.shape>>} */ const sh = model.shape || {};
  /** @type {ListRow[]} */ const list = [];
  for (let k = 0; k < at.length; k += 1) {
    const { symbol, R, i, shape } = at[k];
    if (!R.elig[i]) continue;
    const xa = cs.xa.subarray(k * PA, k * PA + PA);
    const xd = cs.xd.subarray(k * PD, k * PD + PD);
    let pa = dot(model.a.beta, xa);
    let pd = (num(model.d.drift) ? model.d.drift : 0) + dot(model.d.beta, xd);
    let shapeUsed = false;
    if (shape) {
      const xb = shapeRow(shape, R.sig[i]);
      if (sh.a && sh.a.on) {
        pa += dot(sh.a.beta, xb);
        shapeUsed = true;
      }
      if (sh.d && sh.d.on) {
        pd += dot(sh.d.beta, xb);
        shapeUsed = true;
      }
    }
    const d = R.days[i];
    const p = R.days[i - 1];
    const o = i * Q;
    const ar = R.ar20[i];
    const band = model.band || { q16: -0.35, q84: 0.35 };
    list.push({
      symbol: /** @type {string} */ (symbol),
      close: r2(d.c),
      usualRangePct: r2(ar * 100),
      expRangePct: r2(ar * Math.exp(pa) * 100),
      low68Pct: r2(ar * Math.exp(pa + band.q16) * 100),
      high68Pct: r2(ar * Math.exp(pa + band.q84) * 100),
      rangeX: r2(Math.exp(pa)),
      _pd: pd,
      lean: null,
      pUp: null,
      leanHitPct: null,
      shapeUsed,
      facts: {
        date: d.date,
        open: r2(d.o),
        high: r2(d.h),
        low: r2(d.l),
        prevClose: r2(p.c),
        movePct: r2((d.c / p.c - 1) * 100),
        gapPct: r2((d.o / p.c - 1) * 100),
        rangePct: r2(((d.h - d.l) / d.o) * 100),
        rangeX: r2(Math.exp(R.f[o + O.lr1])),
        volumeX: d.v > 0 ? r2(Math.exp(R.f[o + O.lv1])) : null,
        closeAt: r2((R.f[o + O.clv] + 1) / 2), // 0: at the low, 1: at the high
        narrow7: R.f[o + O.nr7] === 1,
        inside: R.f[o + O.ins] === 1,
        breakout: R.f[o + O.brk] === 1 ? (d.c > p.c ? "up" : "down") : null,
        weekPct: r2((d.c / R.days[i - 5].c - 1) * 100),
        monthPct: r2((d.c / R.days[i - 21].c - 1) * 100),
        in20: r2((R.f[o + O.d20] + 1) / 2),
        above50: R.f[o + O.tr] > 0,
        volPct: r2(R.sig[i] * 100),
      },
      pushesA: pushes(A_FEATURES, model.a.beta, xa),
      pushesD: pushes(D_FEATURES, model.d.beta, xd),
    });
  }
  // a lean only for the third the model leans hardest on, as on the bench; and none at all while the model has found
  // nothing about a single stock: it chose "no effect", or its past calls did no better than the average stock of the day
  const byLean = [...list].sort((a, b) => Math.abs(/** @type {number} */ (b._pd)) - Math.abs(/** @type {number} */ (a._pd)));
  const third = model.d.kind === "ridge" && model.d.picks ? Math.ceil(byLean.length / 3) : 0;
  const conf = Array.isArray(model.conf) ? model.conf : [];
  byLean.forEach((x, k) => {
    const side = sgn(/** @type {number} */ (x._pd));
    if (k < third && side !== 0) {
      x.lean = side > 0 ? "up" : "down";
      let hit = null;
      for (const b of conf) if (Math.abs(/** @type {number} */ (x._pd)) >= b.from) hit = b.hitPct;
      x.leanHitPct = hit;
      x.pUp = num(hit) ? r2(side > 0 ? hit / 100 : 1 - hit / 100) : null;
    }
    x.leanStrength = r3(Math.abs(/** @type {number} */ (x._pd)));
    delete x._pd;
  });
  list.sort((a, b) => b.expRangePct - a.expRangePct);
  return { available: true, version: VERSION, date, stocks: at.length, eligible: list.length, market: { rangeX: r2(Math.exp(cs.market.mk)), move: r2(cs.market.mr1) }, list };
}

module.exports = { VERSION, WARM, MIN_TRAIN, FOLD, MAX_SESSIONS, MIN_STOCKS, TOP, MIN_PRICE, MIN_TURNOVER, PASS, BEATS_RULE, BEATS_DRIFT, HELPS, clean, readings, shapeOf, dayMove, ranks, chooseFit, bench, rankNow };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").MarketService>} MarketService */
/** @typedef {import("../morningten").RecordModel} RecordModel */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("./bench").HolmRow} HolmRow */
/** @typedef {{ date: string, o: number, h: number, l: number, c: number, v: number }} Day */
/** @typedef {{ P: number, A: Float64Array, v: Float64Array, yy: number, n: number }} St */
/** @typedef {NonNullable<ReturnType<typeof newStat>>} NewStatOut */
/** @typedef {{ u?: Shape, R: ReadingsOut, i: number, symbol?: string, shape?: number[] | null }} AtRow */
/** @typedef {{ symbol: string, R: ReadingsOut, shapes: Map<string, number[]> | null, moves: Map<string, number> | null, at: Int32Array }} Shape */
/** @typedef {NonNullable<ReturnType<typeof readings>>} ReadingsOut */
/** @typedef {{ symbol: string, days: Day[], shapes: Map<string, number[]> | null, lastShape: null, moves?: Map<string, number> }} Stock */
/** @typedef {{ pa: number, pd: number, yA: number, ar: number, rpN: number, ocN: number, move?: number | null }} Shape2 */
/** @typedef {{ id: string, name: string, dates: number, t: number | null, tenRangePct?: number | null, ruleRangePct?: number | null, allRangePct?: number | null, gainPct?: number | null, missSkillPct?: number | null, tMiss?: number | null, rows?: number, chosen?: { none: number, drift: number, ridge: number }, verdict?: string, why?: string, calls?: number, hitPct?: number | null, driftHitPct?: number | null, dHitPct?: number | null, netPct?: number | null, tNet?: number | null, overPct?: number | null, tOver?: number | null, picks?: boolean, ten?: { calls: number, hitPct: number | null, netPct: number | null }, fill?: Fill | null, weakest?: Fill | null, pays?: boolean, cutPct?: number | null, _pass?: string, _v?: string, strict?: { pass?: boolean, why?: string }, leads?: boolean }} Shape3 */
/** @typedef {{ dates: number, calls: number, wonPct: number | null, netPct: number | null, t: number | null }} Fill */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof rankNow>>["list"]>[number]} RankNowListRow */
/** @typedef {{ tenR: number[], ruleR: number[], allR: number[], dTen: number[], dSe: number[], dHit: number[], dNet: number[], dSel: number[], fNet: number[], fWeak: number[], dBa: number[], dBd: number[] }} Seen */
/** @typedef {{ symbol: string, close: number, usualRangePct: number, expRangePct: number, low68Pct: number, high68Pct: number, rangeX: number, lean: string | null, pUp: number | null, leanHitPct: number | null, shapeUsed: boolean, facts: Facts, pushesA: Pushe[], pushesD: Pushe[], leanStrength?: number, _pd?: number }} ListRow */
/** @typedef {{ date: string, open: number, high: number, low: number, prevClose: number, movePct: number, gapPct: number, rangePct: number, rangeX: number, volumeX: number | null, closeAt: number, narrow7: boolean, inside: boolean, breakout: string | null, weekPct: number, monthPct: number, in20: number, above50: boolean, volPct: number }} Facts */
/** @typedef {NonNullable<ReturnType<typeof pushes>>[number]} Pushe */
/** @typedef {{ version: string, available: boolean, sessions?: number, from?: string, to?: string, firstScored?: string, scored?: number, stocks?: number, shapeSessions?: number, rules?: Rules, rows: Shape3[], model: Model | null, reason?: string }} BenchResult */
/** @typedef {{ warm: number, minTrain: number, fold: number, dates: number, t: number, top: number, minPrice: number, minTurnoverCr: number, costPct: number }} Rules */
/** @typedef {{ version: string, trainedTo: string, a: Shape4, d: Shape4, band: Band | null, conf: { from: number, n: number, hitPct: number }[], shape: { a: { beta: number[], on?: boolean } | null, d: { beta: number[], on?: boolean } | null } }} Model */
/** @typedef {{ beta: number[], kind: string, lambda: number | null, base?: number, leads?: boolean, drift?: number, picks?: boolean, pays?: boolean }} Shape4 */
/** @typedef {{ q05: number | null, q16: number | null, q84: number | null, q95: number | null }} Band */
/** @typedef {{ available: boolean, version?: string, date?: string, stocks?: number, eligible?: number, market?: { rangeX: number | null, move: number | null }, list: ListRow[], reason?: string }} RankNowResult */
/** @typedef {{ kind: string, lambda: number | null, beta: Float64Array, base: number }} Fit */
