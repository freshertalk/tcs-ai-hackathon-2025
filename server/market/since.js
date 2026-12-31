"use strict";
// The bars a trade really lived through (28 December 2026).
//
// A bar holds the high and low of its WHOLE minute. The minute of the entry also holds what happened before the entry, and the
// minute of the exit what happened after it. Counting those as the trade's own made gains "given back" that were never had, and
// stops and targets "reached" before the trade existed. So:
//   the entry's bar   only its close is certainly after the entry
//   the exit's bar    only its open and the exit itself are certainly before the exit
//
// Pure: plain bars in ({ t: ms, o, h, l, c, v }), plain bars out, oldest first.

/**
 * @param len   the bars' length in ms
 * @param to    when the trade ended (ms), or null
 * @param exit  the price it ended at (with `to`)
 */
function barsSince(/** @type {Bar[]} */ bars, /** @type {number} */ from, /** @type {{ len?: number, to?: number | null, exit?: number | null }} */ { len = 60000, to = null, exit = null } = {}) {
  /** @type {Bar[]} */ const out = [];
  for (const b of bars || []) {
    if (!b || b.t + len <= from || (to !== null && b.t > to)) continue;
    const enters = b.t < from;
    const leaves = to !== null && Number.isFinite(exit) && b.t + len > to;
    if (!enters && !leaves) {
      out.push(b);
      continue;
    }
    const px = /** @type {number[]} */ (leaves ? (enters || !Number.isFinite(b.o) ? [exit] : [b.o, exit]) : [b.c]);
    out.push({ ...b, o: px[0], h: Math.max(...px), l: Math.min(...px), c: px[px.length - 1] });
  }
  return out.sort((a, z) => a.t - z.t);
}

/** Where a stop is filled in this bar: at the stop, or at the open when the price jumped past it. `long`: the trade is a long. */
const stopFill = (/** @type {Bar} */ b, /** @type {number} */ stop, /** @type {boolean} */ long) => (Number.isFinite(b.o) ? (long ? Math.min(b.o, stop) : Math.max(b.o, stop)) : stop);

module.exports = { barsSince, stopFill };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {NonNullable<ReturnType<typeof barsSince>>[number]} BarsSinceRow */
