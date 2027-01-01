"use strict";
// The small helpers every calculation uses, once (1 January 2027). Until then most files had a copy of their own.

const IST = 5.5 * 3600 * 1000;

/** Takes a figure that may not be known; what goes in as a number comes out as one. @typedef {{ (x: number): number, (x: unknown): number | null }} Rounder */

/** A real number: not NaN, not infinite, not text. @param {unknown} x @returns {x is number} */
const num = (x) => typeof x === "number" && Number.isFinite(x);

const to = (/** @type {number} */ k) => /** @type {Rounder} */ ((/** @type {unknown} */ x) => (num(x) ? Math.round(x * k) / k : null));
// the same, where a small loss may not read "-0"
const noMinusZero = (/** @type {number} */ k) => /** @type {Rounder} */ ((/** @type {unknown} */ x) => (num(x) ? Math.round(x * k) / k || 0 : null));
/** One, two, three or four decimals, or null when there is no number. */
const [r1, r2, r3, r4] = [to(10), to(100), to(1000), to(10000)];
const [z1, z2, z3, z4] = [noMinusZero(10), noMinusZero(100), noMinusZero(1000), noMinusZero(10000)];

/** The same for what is known to be a number. */
const round1 = (/** @type {number} */ x) => Math.round(x * 10) / 10;
const round2 = (/** @type {number} */ x) => Math.round(x * 100) / 100;
const round3 = (/** @type {number} */ x) => Math.round(x * 1000) / 1000;
const round4 = (/** @type {number} */ x) => Math.round(x * 10000) / 10000;

/** `x`, but not under `lo` and not over `hi`. */
const clamp = (/** @type {number} */ x, /** @type {number} */ lo, /** @type {number} */ hi) => Math.max(lo, Math.min(hi, x));
/** How far `a` is from `b`, in percent of `b`; null when either is not known. */
const pct = /** @type {{ (a: number, b: number): number, (a: unknown, b: unknown): number | null }} */ ((/** @type {unknown} */ a, /** @type {unknown} */ b) => (num(a) && num(b) && b !== 0 ? ((a - b) / b) * 100 : null));
/** The date in India at this time, "YYYY-MM-DD". */
const istDate = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(0, 10);
// Money as it is written in India ("1,23,456.5"). The formatter is made once: toLocaleString with options makes a new one for every figure,
// 27 µs instead of half of one, and the scanner alone writes some two thousand every two seconds.
const two = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const twoAlways = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** With two decimals at the most: "1,23,456.5"; "—" when there is no number. */
const upTo2 = (/** @type {number | null | undefined} */ x) => (num(x) ? two.format(x) : "—");
/** With two decimals always: "1,23,456.50". */
const with2 = (/** @type {number | null | undefined} */ x) => (num(x) ? twoAlways.format(x) : "—");

/**
 * Is this quote of that day's trading? By its last trade's time; or by an open unlike the last session's, when its daily bar is given.
 * @param {{ time?: string | number | null, open?: number } | null | undefined} q @param {string} day @param {{ o?: number } | null} before
 */
function tradedOn(q, day, before) {
  if (!q) return false;
  if (!q.time || String(q.time).slice(0, 10) === day) return true;
  return Boolean(before && num(before.o) && num(q.open) && q.open > 0 && Math.abs(q.open - Number(before.o)) > 1e-9);
}

module.exports = { tradedOn, upTo2, with2, num, r1, r2, r3, r4, z1, z2, z3, z4, round1, round2, round3, round4, clamp, pct, istDate };
