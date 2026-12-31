"use strict";
// The hours of the trading day inside the AI's instructions (30 Dec 2026).
//
// WHY: the instructions typed the square-off time by hand. Some said 3:15 PM, others 3:25 PM, and none would have followed the
// next change of NSE's rules. An instruction now holds a mark, and the engine writes today's time in its place when the request
// leaves (ai/engine.js), from the one table of the desk (market/session.js).
//
//   {{square-off}}       "3:25 PM": the time by which an intraday position must be out (the earlier one when stocks differ)
//   {{square-off rule}}  "squared off by Zerodha at 3:25 PM in every stock; every stock trades to 3:30 PM and the closing auction
//                        starts at 3:31 PM"
//
// Pure: the moment is handed in.

const { sessionFor, clockOf } = require("../market/session");
const { isTradingDay, nextTradingDay } = require("../market/nse-holidays");

const IST = 5.5 * 3600000;

/** The day the next intraday trade belongs to: today until the close, then the next trading day. */
function tradingDate(/** @type {number} */ ms) {
  const d = new Date(ms + IST);
  const date = d.toISOString().slice(0, 10);
  const min = d.getUTCHours() * 60 + d.getUTCMinutes();
  return isTradingDay(date) && min < sessionFor(date, { cas: false }).closeMin ? date : nextTradingDay(date);
}

/** Where intraday positions are squared off on a date, in a few words: "3:25 PM in every stock". */
function squareOffWords(/** @type {string} */ date) {
  const a = sessionFor(date, { cas: true });
  const b = sessionFor(date, { cas: false });
  if (a.squareOffMin === b.squareOffMin) return `${a.squareOffClock} in every stock`;
  return `${a.squareOffClock} in a stock with a closing auction (every stock with futures and options), ${b.squareOffClock} in any other`;
}

function ruleWords(/** @type {string} */ date) {
  const a = sessionFor(date, { cas: true });
  const b = sessionFor(date, { cas: false });
  const trades = a.closeMin === b.closeMin ? `every stock trades to ${a.closeClock}` : `those stocks trade to ${a.closeClock} and the others to ${b.closeClock}`;
  return `squared off by Zerodha at ${squareOffWords(date)}; ${trades}${a.auction ? ` and the closing auction starts at ${clockOf(a.auction[0])}` : ""}`;
}

/**
 * An instruction with its marks filled in for the moment `ms`.
 * @template {string | undefined} T
 * @param {T} text
 * @param {number} ms
 * @returns {T}
 */
function withHours(text, ms) {
  if (typeof text !== "string" || !text.includes("{{square-off")) return text;
  const date = tradingDate(ms);
  return /** @type {T} */ (text.split("{{square-off rule}}").join(ruleWords(date)).split("{{square-off}}").join(sessionFor(date).squareOffClock));
}

module.exports = { withHours, squareOffWords, tradingDate };
