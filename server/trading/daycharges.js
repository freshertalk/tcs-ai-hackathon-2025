"use strict";
// The day's charges & taxes beside the day's P&L (8 Dec 2026, the owner: "In navbar where profit loss is displayed, below to
// that display the brokerage+taxes as well and net profit/loss as well … same should apply in Positions as well … check if
// you can do any other place as well").
//
//   ORDERS  today's executed orders (Zerodha's trades list): brokerage, STT/CTT, exchange and SEBI fees, GST, stamp duty and
//           the DP charge on a delivery sale, by Zerodha's published rates — the same estimate the Risk Guardian and the Exit
//           Guard already use (riskguardian/limits.js chargesOf; equity through the journal's chargeParts, F&O by its rates).
//   CLOSE   what closing every open position at its live price would add: one more order a position, worked out as the
//           difference the closing orders make to the whole day (so a delivery bought and sold the same day pays no DP, and
//           STT on a delivery is counted once a side).
//   NET     the day's P&L (Zerodha's M2M) minus both: what would be left if everything were closed now. With nothing open it is
//           simply the day's P&L after the day's charges.
//
// An ESTIMATE: Zerodha's contract note is the truth (the Journal takes Zerodha's own figures for each order in the evening).
// Pure arithmetic: it reads nothing, sends nothing and never places an order.

const L = require("../riskguardian/limits");

const HEADS = ["brokerage", "stt", "exchange", "sebi", "gst", "stamp", "dp"];
const { num, round2: r2 } = require("../figures");
const keyOf = (/** @type {{ exchange: string, symbol: string, product: string }} */ p) => `${p.exchange}:${p.symbol}:${p.product}`;

/** Today's trades, each with its position's multiplier (a commodity lot's, say; 1 for stocks and NSE F&O). */
function legsOf(/** @type {(Trade | null)[]} */ trades, /** @type {PricedRow[]} */ positions) {
  const mult = new Map((positions || []).map((p) => [keyOf(p), num(p.multiplier) && p.multiplier > 0 ? p.multiplier : 1]));
  return /** @type {Trade[]} */ ((trades || []).filter((t) => t && num(t.quantity) && t.quantity > 0 && num(t.price) && t.price > 0)).map((t) => ({ ...t, multiplier: mult.get(keyOf(t)) || 1 }));
}

/** The orders that would close every open position at its price now: one a position (as limits.exitChargesOf counts them). */
function closingLegs(/** @type {(CopyNetRow | PricedRow)[]} */ positions) {
  return (positions || [])
    .filter((p) => p && num(p.quantity) && p.quantity !== 0 && num(p.last) && p.last > 0)
    .map((p) => ({ exchange: p.exchange, symbol: p.symbol, product: p.product, side: p.quantity > 0 ? "SELL" : "BUY", quantity: Math.abs(p.quantity), price: p.last, multiplier: num(p.multiplier) && p.multiplier > 0 ? p.multiplier : 1, orderId: `close:${keyOf(p)}` }));
}

/** chargesOf's answer (its `stamp` holds the DP charge too) as separate heads: stamp duty and the DP charge apart. */
function heads(/** @type {ChargesOfOut} */ c) {
  const dp = c.dp || 0;
  /** @type {Record<string, number>} */ const apart = { brokerage: c.brokerage || 0, stt: c.stt || 0, exchange: c.exchange || 0, sebi: c.sebi || 0, gst: c.gst || 0, stamp: (c.stamp || 0) - dp, dp };
  return apart;
}

/** The heads in the shape the pages read: each head, the total, and brokerage apart from the taxes and fees. */
function shape(/** @type {Record<string, number>} */ c, /** @type {number} */ count) {
  /** @type {Record<string, number>} */ const out = {};
  for (const h of HEADS) out[h] = r2(Math.max(0, c[h] || 0));
  out.total = r2(HEADS.reduce((a, h) => a + out[h], 0));
  out.taxes = r2(out.total - out.brokerage);
  return /** @type {Heads & { total: number, taxes: number, count: number }} */ ({ ...out, count });
}

/**
 * The day's charges & taxes and the net P&L.
 * @param trades     Zerodha's trades for today (trading service trades(): { exchange, symbol, side, product, quantity, price, orderId })
 * @param positions  the day's positions at their live prices (the live book's rows: quantity, last, multiplier …)
 * @param day        the day's P&L (Zerodha's M2M over every position) or null
 * @returns null without a trades list; else { orders, close, total, brokerage, taxes, net, open, estimate }
 *          orders: the charges on today's executed orders · close: what closing the open positions now would add
 */
function dayCharges(/** @type {{ trades: Trade[] | null, positions: PricedRow[], day: number }} */ { trades, positions, day }) {
  if (!Array.isArray(trades)) return null;
  const legs = legsOf(trades, positions);
  const doneRaw = L.chargesOf(legs);
  const done = heads(doneRaw);
  const exits = closingLegs(positions);
  const all = exits.length ? heads(L.chargesOf([...legs, ...exits])) : { ...done };
  // delivery shares bought today and sold today become an intraday trade, whose rates are lower: what the buy has cost is then
  // counted at the rate it would really pay if everything were closed now (28 Dec 2026)
  for (const h of HEADS) done[h] = Math.min(done[h] || 0, all[h] || 0);
  const orders = shape(done, doneRaw.orders);
  /** @type {Record<string, number>} */ const diff = {};
  for (const h of HEADS) diff[h] = (all[h] || 0) - (done[h] || 0);
  const close = shape(diff, exits.length);
  const total = r2(orders.total + close.total);
  const brokerage = r2(orders.brokerage + close.brokerage);
  return {
    orders,
    close,
    total,
    brokerage,
    taxes: r2(total - brokerage),
    net: num(day) ? r2(day - total) : null,
    open: exits.length,
    estimate: true,
  };
}

/**
 * Whether the trades list has caught up with the positions: every position's bought and sold quantity today equals the sum of
 * today's trades for it. Zerodha's positions and its trades list catch up with a fill a moment apart; until they agree, the
 * charges are worked out again on the next read. Positions without the day's quantities (an older answer) are not judged.
 */
function tradesMatch(/** @type {Trade[]} */ trades, /** @type {CopyNetRow[]} */ positions) {
  /** @type {Map<string, number>} */ const sum = new Map();
  for (const t of trades || []) {
    if (!t || !num(t.quantity)) continue;
    const k = `${keyOf(t)}:${t.side === "BUY" ? "B" : "S"}`;
    sum.set(k, (sum.get(k) || 0) + t.quantity);
  }
  for (const p of positions || []) {
    if (!p || !num(p.dayBuyQty) || !num(p.daySellQty)) continue;
    // Kite reports the day's quantities and the trades in the same units
    if (Math.abs((sum.get(`${keyOf(p)}:B`) || 0) - p.dayBuyQty) > 1e-6) return false;
    if (Math.abs((sum.get(`${keyOf(p)}:S`) || 0) - p.daySellQty) > 1e-6) return false;
  }
  return true;
}

/** What changes when a fill lands: each position's bought and sold quantity today (a new read of the trades is due). */
function fillsSig(/** @type {CopyNetRow[]} */ positions) {
  return (positions || [])
    .map((p) => `${keyOf(p)}:${num(p.dayBuyQty) ? p.dayBuyQty : num(p.buyQty) ? p.buyQty : ""}:${num(p.daySellQty) ? p.daySellQty : num(p.sellQty) ? p.sellQty : ""}`)
    .sort()
    .join("|");
}

module.exports = { dayCharges, tradesMatch, fillsSig, closingLegs, legsOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../riskguardian/limits").ChargesOfOut} ChargesOfOut */
/** @typedef {import("./livebook").PricedRow} PricedRow */
/** @typedef {import("./readcache").CopyNetRow} CopyNetRow */
/** @typedef {import("../types/trading").Trade} Trade */
/** @typedef {NonNullable<ReturnType<typeof shape>>} ShapeOut */
/** @typedef {NonNullable<ReturnType<typeof dayCharges>>} DayChargesOut */
/** @typedef {{ brokerage: number, stt: number, exchange: number, sebi: number, gst: number, stamp: number, dp: number }} Heads */
