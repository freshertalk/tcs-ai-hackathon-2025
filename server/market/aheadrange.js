"use strict";
// How far the high and the low are likely to reach in the next 60 minutes and in the rest of the session (1 January 2027,
// docs/architecture/76 point 2). The Desk had a band for 5 to 30 minutes and the day's range from the open, nothing between.
//
//   UNIT     the stock's usual 5-minute move (market/horizon.js buildProfile's sigma), so a stock of ₹50 and one of ₹5,000 share
//            one table
//   TABLE    for each half hour of the session, the distance (in that unit) that the high of the next 60 minutes, or of the rest
//            of the day, stayed under on 70% and on 90% of occasions. Up and down share one set of distances: the drift of the
//            months they were measured on is no forecast. The last hour's 60 minutes end at the close.
//   MEASURED on 5-minute bars of 396 NSE stocks over 57 sessions: fitted on the earlier 39 sessions, counted on the latest 18,
//            which the fit never saw. There the 70% lines held 74% (60 minutes) and 75% (rest of the day) of the time, the 90%
//            lines 92% in both; by session the 70% lines held between 66% and 88%. A little wide in a calm month, and said so.
//
// These are lines a price stays inside on most occasions, not targets and not a call of a side. Pure: no clock, no network.

const { onBand } = require("./ticks");
const { num } = require("../figures");

const BUCKET = 6; // 5-minute bars in half an hour
// [70%, 90%] by half hour from 9:15: the anchor is the close of a bar that began in that half hour
/** @type {Record<"h60" | "rest", [number, number][]>} */ const TABLE = {
  h60: [[3.59, 6.71], [2.79, 5.1], [2.5, 4.54], [2.31, 4.32], [2.14, 4.06], [2.07, 3.89], [2.01, 3.8], [1.99, 3.77], [1.99, 3.81], [2.16, 4.07], [2.48, 4.58], [1.9, 3.61], [1.27, 2.48]],
  rest: [[6.83, 12.25], [6.06, 10.55], [5.57, 9.81], [5.16, 9.21], [4.73, 8.5], [4.4, 7.94], [4.05, 7.3], [3.72, 6.79], [3.35, 6.18], [3.0, 5.51], [2.57, 4.75], [1.9, 3.61], [1.27, 2.48]],
};
const HELD = { sessions: 18, stocks: 396, h60: [74, 92], rest: [75, 92] }; // on the sessions the table was not fitted on
const LAST_SLOT = 73; // the bar that begins at 3:20 PM: after it there is one bar left, and no range worth stating

/**
 * @param price     the price the lines start from
 * @param sigmaPct  the stock's usual 5-minute move, % of the price
 * @param slot      which 5-minute bar of the session has just finished (0 = the one that began at 9:15)
 * Returns { h60: { minutes, up: [p70, p90], down: [p70, p90], pct: [d70, d90] }, rest: the same, held } or null when it cannot be said
 */
function aheadOf(/** @type {{ price: number | null | undefined, sigmaPct: number | null | undefined, slot: number | null | undefined }} */ { price, sigmaPct, slot }) {
  if (!num(price) || !(price > 0) || !num(sigmaPct) || !(sigmaPct > 0) || !num(slot) || slot < 0 || slot > LAST_SLOT) return null;
  const b = Math.min(TABLE.h60.length - 1, Math.floor(slot / BUCKET));
  const left = (74 - slot) * 5; // minutes of the session after this bar
  const lines = (/** @type {[number, number]} */ q, /** @type {number} */ minutes) => {
    const pct = /** @type {[number, number]} */ (q.map((k) => Math.round(k * sigmaPct * 100) / 100));
    return { minutes, pct, up: pct.map((d) => onBand(price * (1 + d / 100))), down: pct.map((d) => onBand(price * (1 - d / 100))) };
  };
  return { h60: lines(TABLE.h60[b], Math.min(60, left)), rest: left > 60 ? lines(TABLE.rest[b], left) : null, held: HELD };
}

module.exports = { TABLE, HELD, aheadOf };
