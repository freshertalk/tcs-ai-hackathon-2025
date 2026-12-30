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

const num = (x) => typeof x === "number" && Number.isFinite(x);
const r3 = (x) => (num(x) ? Math.round(x * 1000) / 1000 : null);

/** The charges of one intraday round trip on NSE, ₹. @param buy, sell turnovers in ₹ */
function chargesRs(buy, sell) {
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
let measured = null;
let from = "";
const useSlip = (pct, text = "") => {
  measured = num(pct) && pct >= 0 && pct <= 0.5 ? pct : null;
  from = num(measured) ? text || "measured on your own orders" : "";
  return slipPct();
};
const slipPct = () => (num(measured) ? measured : SLIP_PCT);
/** @returns { pct, measured, text } the figure in use and its source in words */
const slipSource = () => ({ pct: slipPct(), measured: num(measured), text: num(measured) ? from : "assumed" });

/** A round trip's cost, % of the price: charges at this order's size, and slippage on both legs. */
function roundTripPct({ value = VALUE, slip = slipPct() } = {}) {
  const v = num(value) && value >= 1000 ? value : VALUE;
  return r3((chargesRs(v, v) / v) * 100 + 2 * slip);
}
/** The same in rupees a share. */
const perShare = (price, opts) => (price * roundTripPct(opts)) / 100;

module.exports = { VALUE, SLIP_PCT, chargesRs, roundTripPct, perShare, useSlip, slipPct, slipSource };
