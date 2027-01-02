"use strict";
// How far the high and the low are likely to reach in the next 60 minutes and in the rest of the session (1 January 2027,
// docs/architecture/76 point 2). The Desk had a band for 5 to 30 minutes and the day's range from the open, nothing between.
//
//   UNIT     the stock's usual 5-minute move (market/horizon.js buildProfile's sigma), so a stock of ₹50 and one of ₹5,000 share
//            one table
//   TABLE    for each half hour of the session, the distance (in that unit) that the high of the next 60 minutes, or of the rest
//            of the day, stayed under on 70% and on 90% of occasions. Up and down share one set of distances: the drift of the
//            months they were measured on is no forecast. The last hour's 60 minutes end at the close.
//   PACE     2 January 2027: the distance is widened on a fast day and narrowed on a slow one (market/pace.js). Without it the
//            70% line held 56% of the time in the liveliest tenth of moments and 82% in the calmest; with it, 69% to 71% in all.
//   MEASURED on 5-minute bars of 396 NSE stocks over 60 sessions, each tested session by a table fitted on the others (the
//            days next to it left out). Over 40 sessions the 70% lines held 70% of the time and the 90% lines 90%, for the
//            60 minutes and for the rest of the day; the error was 4% and 2.5% smaller than without the pace, on 40 and on 39 of
//            the 40 sessions. By session the 70% lines held between 50% and 77%: some days the whole market runs further.
//
// These are lines a price stays inside on most occasions, not targets and not a call of a side. Pure: no clock, no network.

const { onBand } = require("./ticks");
const { num } = require("../figures");

const BUCKET = 6; // 5-minute bars in half an hour
// [70%, 90%] by half hour from 9:15: the anchor is the close of a bar that began in that half hour
/** @type {Record<"h60" | "rest", [number, number][]>} */ const TABLE = {
  h60: [[3.63, 6.46], [2.86, 5.17], [2.49, 4.61], [2.37, 4.42], [2.27, 4.23], [2.16, 4.09], [2.06, 3.95], [2.04, 3.82], [2.06, 3.85], [2.16, 4.04], [2.54, 4.75], [2.19, 4.01], [1.43, 2.66]],
  // the last two half hours are never shown (an hour or less is left: the 60 minutes say it), and repeat the 60 minutes' own
  rest: [[6.7, 11.65], [6.02, 10.6], [5.6, 9.93], [5.24, 9.46], [4.87, 8.85], [4.52, 8.27], [4.14, 7.66], [3.79, 7.03], [3.44, 6.37], [3.09, 5.72], [2.79, 5.14], [2.19, 4.01], [1.43, 2.66]],
};
// where the price will stand at the 3:25 PM square-off: [68%, 90%] of moves, up or down, by half hour. Measured the same way: over 40
// sessions, each left out of its own fit, they held 68% and 90% in every half hour, and 65% to 69% at every pace (the call card's range
// before it, from the last 14 bars' ATR, held 80% where it said 68%, and 86% to 93% until 11 AM)
/** @type {[number, number][]} */ const EXIT = [[6.29, 11.48], [5.69, 10.4], [5.3, 9.71], [4.96, 9.31], [4.59, 8.67], [4.23, 8.1], [3.79, 7.34], [3.39, 6.62], [2.99, 5.91], [2.63, 5.17], [2.17, 4.35], [1.51, 3.13], [0.68, 1.37]];
const WIDER = { h60: { day: 0.293, recent: 0.166 }, rest: { day: 0.301, recent: 0.081 }, exit: { day: 0.3, recent: 0.08 } }; // how far a pace stretches the distance (exponents)
const HELD = { sessions: 40, stocks: 396, h60: [70, 90], rest: [70, 90] }; // on sessions the table was not fitted on
const LAST_SLOT = 73; // the bar that begins at 3:20 PM: after it there is one bar left, and no range worth stating

/** What the session's pace does to a distance. @param {keyof typeof WIDER} key @param {import("./pace").Pace | null} pace */
const wideOf = (key, pace) => (pace ? Math.exp(WIDER[key].day * pace.day + WIDER[key].recent * pace.recent) : 1);

/**
 * How far from here the price stands at the square-off on 68% and on 90% of occasions, % of the price; null when it cannot be said.
 * @param {{ sigmaPct: number, slot: number, pace?: import("./pace").Pace | null }} q
 * @returns {[number, number] | null}
 */
function exitPct({ sigmaPct, slot, pace = null }) {
  if (!(sigmaPct > 0) || !(slot >= 0) || slot > LAST_SLOT - 1) return null;
  const wide = wideOf("exit", pace) * sigmaPct;
  const [a, b] = EXIT[Math.min(EXIT.length - 1, Math.floor(slot / BUCKET))];
  return [a * wide, b * wide];
}

/**
 * @param price     the price the lines start from
 * @param sigmaPct  the stock's usual 5-minute move, % of the price
 * @param slot      which 5-minute bar of the session has just finished (0 = the one that began at 9:15)
 * @param pace      how fast the stock's session is running (market/pace.js); without it, as on a usual day
 * Returns { h60: { minutes, up: [p70, p90], down: [p70, p90], pct: [d70, d90] }, rest: the same, pace: { day, recent } | null, held } or null when it cannot be said
 */
function aheadOf(/** @type {{ price: number | null | undefined, sigmaPct: number | null | undefined, slot: number | null | undefined, pace?: import("./pace").Pace | null }} */ { price, sigmaPct, slot, pace = null }) {
  if (!num(price) || !(price > 0) || !num(sigmaPct) || !(sigmaPct > 0) || !num(slot) || slot < 0 || slot > LAST_SLOT) return null;
  const b = Math.min(TABLE.h60.length - 1, Math.floor(slot / BUCKET));
  const left = (74 - slot) * 5; // minutes of the session after this bar
  const lines = (/** @type {"h60" | "rest"} */ key, /** @type {number} */ minutes) => {
    const wide = wideOf(key, pace);
    const pct = /** @type {[number, number]} */ (TABLE[key][b].map((k) => Math.round(k * wide * sigmaPct * 100) / 100));
    return { minutes, pct, up: pct.map((d) => onBand(price * (1 + d / 100))), down: pct.map((d) => onBand(price * (1 - d / 100))) };
  };
  // the size of the moves against the stock's usual ones at these hours (1 = usual); the pace itself is in squared moves
  const size = (/** @type {number} */ x) => Math.round(Math.exp(x / 2) * 100) / 100;
  return { h60: lines("h60", Math.min(60, left)), rest: left > 60 ? lines("rest", left) : null, pace: pace ? { day: size(pace.day), recent: size(pace.recent) } : null, held: HELD };
}

module.exports = { TABLE, HELD, aheadOf, exitPct };
