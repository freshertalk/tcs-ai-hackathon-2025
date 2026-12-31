"use strict";
// Scoring rules and estimators from the published literature (4 December 2026), in one place, so every new layer is judged the
// way forecasts are judged internationally. Pure arithmetic.
//
//   VOLATILITY FROM DAILY BARS (each returns a variance per session, in squared log-return units)
//     parkinson     Parkinson (1980, Journal of Business): from the high-low range
//     garmanKlass   Garman & Klass (1980, Journal of Business): range plus open-close
//     yangZhang     Yang & Zhang (2000, Journal of Business): overnight + open-to-close + Rogers-Satchell (1991), the
//                   standard drift-independent estimator that also handles opening gaps
//   SCORING
//     pinball       the quantile (pinball) loss, Koenker & Bassett (1978): the proper score for a forecast quantile
//     interval      the interval (Winkler) score, Gneiting & Raftery (2007, JASA)
//     wilson        the Wilson score interval for a proportion
//     clustered     mean, standard error and t of per-DATE values: stocks on one day move together, so a date is one
//                   observation. The same series gives the Diebold & Mariano (1995) test of two forecasts' losses.
//     solve         ridge least squares by Gaussian elimination (small systems)

const { num } = require("../figures");
const LN2 = Math.log(2);

/** @param days - [{ o, h, l, c }] oldest first; the estimate uses the last n sessions (and the close before them). */
function parkinson(/** @type {Day[]} */ days, /** @type {number} */ n = 20) {
  const d = days.slice(-n);
  if (d.length < 5) return null;
  let s = 0;
  for (const x of d) s += Math.log(x.h / x.l) ** 2;
  return s / (4 * LN2 * d.length);
}
function garmanKlass(/** @type {Day[]} */ days, /** @type {number} */ n = 20) {
  const d = days.slice(-n);
  if (d.length < 5) return null;
  let s = 0;
  for (const x of d) s += 0.5 * Math.log(x.h / x.l) ** 2 - (2 * LN2 - 1) * Math.log(x.c / x.o) ** 2;
  return Math.max(0, s / d.length);
}
function yangZhang(/** @type {Day[]} */ days, /** @type {number} */ n = 20) {
  if (days.length < n + 1 || n < 5) return null;
  const d = days.slice(-n);
  const before = days[days.length - n - 1];
  /** @type {number[]} */ const over = [];
  /** @type {number[]} */ const oc = [];
  let rs = 0;
  let prevC = before.c;
  for (const x of d) {
    over.push(Math.log(x.o / prevC));
    oc.push(Math.log(x.c / x.o));
    rs += Math.log(x.h / x.c) * Math.log(x.h / x.o) + Math.log(x.l / x.c) * Math.log(x.l / x.o);
    prevC = x.c;
  }
  const variance = (/** @type {number[]} */ xs) => {
    const m = xs.reduce((a, v) => a + v, 0) / xs.length;
    return xs.reduce((a, v) => a + (v - m) ** 2, 0) / (xs.length - 1);
  };
  const k = 0.34 / (1.34 + (n + 1) / (n - 1));
  const v = variance(over) + k * variance(oc) + (1 - k) * (rs / n);
  return v > 0 ? v : null;
}

/** The pinball loss of forecasting quantile q of y as f. */
const pinball = (/** @type {number} */ y, /** @type {number} */ f, /** @type {number} */ q) => (y >= f ? q * (y - f) : (1 - q) * (f - y));

/** The interval score of a central (1 − alpha) band [lo, hi] for an outcome y. Lower is better. */
function interval(/** @type {number} */ y, /** @type {number} */ lo, /** @type {number} */ hi, /** @type {number} */ alpha) {
  return hi - lo + (y < lo ? (2 / alpha) * (lo - y) : 0) + (y > hi ? (2 / alpha) * (y - hi) : 0);
}

/** The 95% Wilson range of k successes in n, in percent. */
function wilson(/** @type {number} */ k, /** @type {number} */ n) {
  if (!n) return null;
  const z = 1.96;
  const p = k / n;
  const den = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.round((mid - half) * 1000) / 10, Math.round((mid + half) * 1000) / 10];
}

/** Mean, standard error and t of a list of per-date values. */
function clustered(/** @type {number[]} */ values) {
  const x = values.filter(num);
  const n = x.length;
  if (n < 2) return { n, mean: n ? x[0] : null, se: null, t: null };
  const mean = x.reduce((a, v) => a + v, 0) / n;
  const sd = Math.sqrt(x.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1));
  const se = sd / Math.sqrt(n);
  return { n, mean, se, t: se > 0 ? mean / se : null };
}

/** Ridge least squares: rows [[x…], y] → weights. `free` leading weights (an intercept) are not shrunk. */
function solve(/** @type {((number | number[])[])[]} */ rows, /** @type {number} */ lambda = 0, /** @type {number} */ free = 0) {
  if (!rows.length) return null;
  const p = rows[0][0].length;
  const A = Array.from({ length: p }, () => new Array(p + 1).fill(0));
  for (const [x, y] of rows) {
    for (let a = 0; a < p; a += 1) {
      A[a][p] += x[a] * y;
      for (let b = 0; b < p; b += 1) A[a][b] += x[a] * x[b];
    }
  }
  for (let a = free; a < p; a += 1) A[a][a] += lambda;
  for (let c = 0; c < p; c += 1) {
    let piv = c;
    for (let r = c + 1; r < p; r += 1) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    if (Math.abs(A[c][c]) < 1e-12) return null;
    for (let r = 0; r < p; r += 1) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k <= p; k += 1) A[r][k] -= f * A[c][k];
    }
  }
  return A.map((row, a) => row[p] / A[a][a]);
}

/** Empirical quantile of a sorted list. */
function quantile(/** @type {number[]} */ sorted, /** @type {number} */ q) {
  if (!sorted.length) return null;
  const x = (sorted.length - 1) * q;
  const a = Math.floor(x);
  const z = Math.min(sorted.length - 1, a + 1);
  return sorted[a] + (sorted[z] - sorted[a]) * (x - a);
}

module.exports = { parkinson, garmanKlass, yangZhang, pinball, interval, wilson, clustered, solve, quantile };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ date: string, o: number, h: number, l: number, c: number, rv: number, n: number }} Day */
