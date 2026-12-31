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

module.exports = { num, r1, r2, r3, r4, z1, z2, z3, z4, round1, round2, round3, round4, clamp, pct, istDate };
