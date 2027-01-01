"use strict";
// Is this day the month's F&O expiry, and how much further do prices still go on it? (28 December 2026) — docs/architecture/44
//
// Measured on hourly bars, 100 stocks. On the MONTHLY expiry the morning is like any other, but from midday the moves grow:
// x1.3 from 2:15 PM, on 23 expiries of 2024 and 2025 (t = 5.5) and x1.25 on 11 of 2026, kept aside. The NIFTY itself: x1.5 from 2:15 PM
// (t = 3.4), the BANK NIFTY x1.27. WEEKLY expiries: no difference for the stocks, at most x1.1 for the NIFTY, not proven.

const { isTradingDay, nextTradingDay } = require("./nse-holidays");

const REACH = [[555, 1], [615, 1.09], [675, 1.12], [735, 1.16], [795, 1.23], [855, 1.32], [915, 1.35]];
const NATIONAL = new Set(["01-26", "05-01", "08-15", "10-02", "12-25"]); // closed every year, also in a year whose holiday list is not out yet
/** @type {Map<string, string>} */ const listed = new Map(); // "YYYY-MM" → the date in the exchange's own contract list, when it is known (app.js)
/** @type {Map<string, string>} */ const cache = new Map();

/** The month's expiry by the rule: its last Tuesday (Thursday to August 2025), moved back over holidays. */
function byRule(/** @type {string} */ month) {
  const [y, m] = month.split("-").map(Number);
  const dow = month < "2025-09" ? 4 : 2;
  const d = new Date(Date.UTC(y, m, 0));
  const iso = () => d.toISOString().slice(0, 10);
  while (d.getUTCDay() !== dow) d.setUTCDate(d.getUTCDate() - 1);
  for (let i = 0; i < 6 && (NATIONAL.has(iso().slice(5)) || !isTradingDay(iso())); i += 1) d.setUTCDate(d.getUTCDate() - 1);
  return iso();
}
function isMonthlyExpiry(/** @type {string} */ date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return false;
  const month = date.slice(0, 7);
  if (listed.has(month)) return listed.get(month) === date;
  if (!cache.has(month)) cache.set(month, byRule(month));
  return cache.get(month) === date;
}
/** Are the futures' positions moving to the next contract that day? The last three sessions of the month's contract. */
function rolling(/** @type {string} */ date) {
  const next = nextTradingDay(date);
  return [date, next, nextTradingDay(next)].some(isMonthlyExpiry);
}
/** The exchange's own monthly dates take the place of the rule. */
function learn(/** @type {(string | null | undefined)[]} */ dates) {
  for (const d of dates || []) if (/^\d{4}-\d{2}-\d{2}$/.test(d || "")) listed.set(/** @type {string} */ (d).slice(0, 7), /** @type {string} */ (d));
}

/** The dates learned so far, for a process that works beside the server (bench-job.js). */
const learned = () => [...listed.values()];

/** What a trader needs to know on the monthly expiry, from the open to the close; "" on every other day. */
const NOTE = "Monthly expiry today: from 2:15 PM stocks have moved about 30% more than usual, the NIFTY about 50% more. Trade smaller, or be out before then.";
const IST = 5.5 * 3600000;
const noteAt = (/** @type {number} */ now) => {
  const min = Math.floor(((now + IST) % 86400000) / 60000);
  return min < 930 && isMonthlyExpiry(new Date(now + IST).toISOString().slice(0, 10)) ? NOTE : "";
};

module.exports = { NOTE, noteAt, REACH, byRule, isMonthlyExpiry, rolling, learn, learned };
