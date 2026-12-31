"use strict";
// What a round trip costs (30 December 2026) — docs/architecture/52-one-plan.md
//
// Every engine had its own figure: 0.08% in Stocks of the Day, 0.1% in the next-session plan, the replay and the autopilot, 0.11% on the
// exit levels, the exact charges in the evening lab. The same trade was "worth it" on one screen and not on another. This is the one
// figure: Zerodha's published intraday equity rates at the size of the order, and the slippage of two market orders.
//
//   At ₹1 lakh about 0.12% of the price, at ₹5 lakh 0.09%: the ₹20 brokerage a side weighs less on a larger order.
//
// The rates are those of trading/journal.js chargeParts (server/test/planner.test.js holds the two together). Pure arithmetic.

const VALUE = 100000; // the order a figure is worked out for when the real size is not known, ₹
const SLIP_PCT = 0.02; // what a market order gives away, % a side, until the desk has measured its own

const { num, r3 } = require("../figures");

/** The charges of one intraday round trip on NSE, ₹. @param buy, sell turnovers in ₹ */
function chargesRs(/** @type {number} */ buy, /** @type {number} */ sell) {
  const turnover = buy + sell;
  const brokerage = Math.min(20, buy * 0.0003) + Math.min(20, sell * 0.0003);
  const exchange = turnover * 0.0000307;
  const sebi = turnover * 0.000001;
  return brokerage + sell * 0.00025 + exchange + sebi + 0.18 * (brokerage + exchange + sebi) + buy * 0.00003;
}

/**
 * The slippage measured on the owner's own real orders, once there are enough of them (server/realfeedback.js sets it; the rule is in
 * trading/ownrecord.js); the allowance until then. `text` says in words where the figure comes from.
 */
/** @type {number | null} */ let measured = null;
let from = "";
const useSlip = (/** @type {number | null} */ pct, /** @type {string} */ text = "") => {
  measured = num(pct) && pct >= 0 && pct <= 0.5 ? pct : null;
  from = num(measured) ? text || "measured on your own orders" : "";
  return slipPct();
};
const slipPct = () => (num(measured) ? measured : SLIP_PCT);

/**
 * Each stock's usual bid-ask spread (31 Dec 2026), from the recorder's own minutes (market/tapestudy.js spreadBook):
 * { SYM: [the first half hour, the day, the last hour] } in basis points, null where it has not been recorded for three sessions.
 * A market order crosses half the spread on each leg. For most large stocks that is under the allowance above and changes nothing; a
 * stock that trades 12 basis points wide gives away 0.06% a side, three times the figure every stock was costed at.
 */
/** @type {Record<string, (number | null)[]>} */ let spreads = {};
const useSpreads = (/** @type {Record<string, (number | null)[]> | null} */ book) => {
  spreads = book && typeof book === "object" ? book : {};
  return Object.keys(spreads).length;
};
const spreadBook = () => spreads;
/** Which part of the day a minute lies in: 0 before 9:45, 2 from 2:30 PM, 1 between (and when no minute is given). */
const partOf = (/** @type {number | null} */ min) => (!num(min) ? 1 : min < 585 ? 0 : min >= 870 ? 2 : 1);
/** The stock's usual spread at that hour, % of the price; null when it has not been recorded. */
function spreadPct(/** @type {string | null} */ symbol, /** @type {number | null} */ min = null) {
  const s = symbol ? spreads[symbol] : null;
  if (!s) return null;
  const then = s[partOf(min)];
  const bps = num(then) ? then : s[1];
  return num(bps) && bps > 0 ? bps / 100 : null;
}
/** What a market order gives away on this stock, % a side: half its usual spread, never less than the desk's own figure, at most 0.5%. */
function slipFor(/** @type {string | null} */ symbol, /** @type {number | null} */ min = null) {
  const sp = spreadPct(symbol, min);
  return num(sp) ? Math.max(slipPct(), Math.min(sp / 2, 0.5)) : slipPct();
}
/** Returns { pct, measured, text } the figure in use and its source in words */
const slipSource = () => ({ pct: slipPct(), measured: num(measured), text: num(measured) ? from : "assumed" });

/**
 * A round trip's cost, % of the price: charges at this order's size, and slippage on both legs.
 * @param symbol, min  the stock and the minute of the day, where they are known: its own spread is then counted (slipFor)
 */
function roundTripPct(/** @type {{ value?: number, slip?: number | null, symbol?: string | null, min?: number | null }} */ { value = VALUE, slip = null, symbol = null, min = null } = {}) {
  const v = num(value) && value >= 1000 ? value : VALUE;
  return r3((chargesRs(v, v) / v) * 100 + 2 * (num(slip) ? slip : slipFor(symbol, min)));
}
/** The same in rupees a share. */
const perShare = /** @param {number} price @param {{ value: number, symbol?: string | null, min?: number }} [opts] */ (price, opts) => (price * roundTripPct(opts)) / 100;

module.exports = { VALUE, SLIP_PCT, chargesRs, roundTripPct, perShare, useSlip, slipPct, slipSource, useSpreads, spreadBook, partOf, spreadPct, slipFor };

// ---------------------------------------------------------------- shapes, for the type check only
