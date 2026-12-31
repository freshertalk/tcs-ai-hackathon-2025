"use strict";
// The Indian date and minute of a moment, for loops over thousands of bars (31 December 2026).
//
// `new Date(ms + IST).toISOString()` was asked for every bar of every stock: one read of the hundred stocks after a 5-minute close
// spent much of its time writing the same few dates out again. The date is worked out once a day and kept; the minute is arithmetic.
//
// Pure: no clock, no network, no database.

const IST = 5.5 * 3600 * 1000;
const DAY = 86400000;
const MOST = 5000; // days kept: far more than the longest history has
/** @type {Map<number, string>} */ const names = new Map(); // day number → "2026-12-31"

/** The date in India, "2026-12-31". Throws a RangeError on what is not a time, as Date itself does. */
function istDate(/** @type {number} */ ms) {
  const k = Math.floor((ms + IST) / DAY);
  let s = names.get(k);
  if (s === undefined) {
    s = new Date(ms + IST).toISOString().slice(0, 10);
    if (names.size >= MOST) names.clear();
    names.set(k, s);
  }
  return s;
}

/** Minutes since midnight in India: 9:15 AM is 555. */
function istMin(/** @type {number} */ ms) {
  const x = (ms + IST) % DAY;
  return Math.floor((x < 0 ? x + DAY : x) / 60000);
}

module.exports = { istDate, istMin };
