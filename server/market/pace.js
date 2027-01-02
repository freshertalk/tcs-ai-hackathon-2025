"use strict";
// How fast this session is running for this stock, against what is usual for the time of day (2 January 2027,
// docs/architecture/78). One reading, used wherever the desk says how far a price may go.
//
//   WHY      a day that has been wild stays wild for hours, and a quiet one stays quiet (volatility clusters: Engle 1982; within the
//            session: Andersen & Bollerslev 1997). The lines "the price stays inside on 7 of 10 occasions" took no notice of it:
//            on 396 NSE stocks they held 56% of the time in the wildest tenth of moments and 82% in the calmest.
//   READING  each finished 5-minute bar's squared move over the stock's usual one and the time of day's usual share of it (the first
//            bar moves far more than a midday one). Three averages of that, each pulled toward "usual" while it holds few bars:
//              day     every bar since 9:15      (starts with 12 bars' worth of "usual")
//              recent  the last half hour        (3 bars' worth)
//              last    the last bar              (1 bar's worth)
//            as logarithms: 0 = usual, above it livelier.
//
// Pure: no clock, no network, no records.

// the usual share of a bar's squared move by time of day: the first bar, then each half hour (mean 1 over the session)
const SEASON = [12.1, 2.59, 1.32, 0.91, 0.72, 0.65, 0.6, 0.55, 0.53, 0.54, 0.52, 0.58, 0.89, 1.02];
const FIRST = { day: 12, recent: 3, last: 1 }; // bars' worth of "usual" each average starts with
const WINDOW = 6; // the last half hour
const CAP = 25; // one shock counts as five usual moves at most

const { num } = require("../figures");
const shareOf = (/** @type {number} */ slot) => (slot <= 0 ? SEASON[0] : SEASON[Math.min(SEASON.length - 1, 1 + Math.floor(slot / 6))]);

/**
 * A reader for one stock's session: give it each finished bar in order, and it says the pace after that bar.
 * @param sigma the stock's usual 5-minute move, as a fraction
 * @returns {(ret: number, slot: number) => Pace}
 */
function reader(/** @type {number} */ sigma) {
  let sum = 0;
  let n = 0;
  /** @type {[number, number][]} */ const tail = []; // [slot, reading] of the last half hour
  const s2 = sigma * sigma;
  return (ret, slot) => {
    const q = num(ret) && s2 > 0 ? Math.min((ret * ret) / (s2 * shareOf(slot)), CAP) : 1;
    sum += q;
    n += 1;
    tail.push([slot, q]);
    while (tail.length && tail[0][0] <= slot - WINDOW) tail.shift();
    let r = 0;
    for (const x of tail) r += x[1];
    return {
      day: Math.log((FIRST.day + sum) / (FIRST.day + n)),
      recent: Math.log((FIRST.recent + r) / (FIRST.recent + tail.length)),
      last: Math.log((FIRST.last + q) / (FIRST.last + 1)),
    };
  };
}

// How much wider than usual the coming moves run at a pace: the exponents, fitted on the sessions before the ones they were judged on.
const BAND = { day: 0.29, recent: 0.1, last: 0.08 }; // the 5 to 30 minute bands (market/horizon.js)
// …and what is taken back out, because the forecaster keeps a spread of its own for calm, usual and busy bars (Row.bucket): this is
// the factor's usual size in each, so that the kept spreads keep their meaning and only the differences inside them are added
const WITHIN = [0.852, 1.027, 1.266];
/** @param {Pace | null | undefined} pace @param {number} bucket 0 calm, 1 usual, 2 busy. 1 when the pace is not known. */
const bandFactor = (pace, bucket) => (pace ? Math.exp(BAND.day * pace.day + BAND.recent * pace.recent + BAND.last * pace.last) / (WITHIN[bucket] || 1) : 1);

module.exports = { SEASON, reader, bandFactor };

/** @typedef {{ day: number, recent: number, last: number }} Pace */
