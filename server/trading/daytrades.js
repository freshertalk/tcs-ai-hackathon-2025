"use strict";
// "Day's trades" (2 January 2027): the stocks traded on one day, each with what became of it — docs/architecture/84-days-trades.md.
//
//   ROW       one stock in one product. Worked out from the day's fills alone, in the order they happened
//   MIS       starts the day at nothing: a first sell is a short. Through nothing and on is the other side
//   CNC, MTF  a sell beyond what was bought that day is of shares already held. That is never a short
//   NO NAME   an old Console file does not say the product: bought and sold in full the same day is intraday, anything else delivery
//   CONVERTED a fill keeps the product it was made in. When Zerodha shows the same shares missing from one product and standing in the
//             other, they were converted
//
// Shares only (NSE and BSE). Pure: no clock, no network, no record, no order.

const { round2 } = require("../figures");

const CASH = new Set(["NSE", "BSE"]);
const INTRADAY = "MIS";
const keyOf = (/** @type {{ exchange: string, symbol: string, product: string }} */ f) => `${f.exchange}:${f.symbol}:${f.product}`;
const markOf = (/** @type {{ exchange: string, symbol: string }} */ f) => `${f.exchange}:${f.symbol}`;

/** A day's fills in the order they happened, each once. */
function inOrder(/** @type {DayFill[]} */ fills) {
  const seen = new Set();
  return fills
    .filter((f) => f && f.id && f.qty > 0 && f.price > 0 && Number.isFinite(f.at) && !seen.has(f.id) && Boolean(seen.add(f.id)))
    .map((f, i) => ({ f, i }))
    .sort((a, b) => a.f.at - b.f.at || a.i - b.i)
    .map((x) => x.f);
}

/** Quantity and average price of some fills, or null for none. */
function side(/** @type {DayFill[]} */ fills) {
  const qty = fills.reduce((a, f) => a + f.qty, 0);
  return qty ? { qty, avg: round2(fills.reduce((a, f) => a + f.qty * f.price, 0) / qty) } : null;
}

/** What one order filled, as one line: [{ at (the first fill's), side, qty, price (average), n (fills) }], oldest first. */
function byOrder(/** @type {DayFill[]} */ fills) {
  /** @type {Map<string, DayFill[]>} */ const by = new Map();
  for (const f of fills) {
    const k = `${f.orderId || f.id}|${f.side}`;
    by.set(k, [...(by.get(k) || []), f]);
  }
  return [...by.values()].map((l) => ({ at: l[0].at, side: l[0].side, ...(/** @type {{ qty: number, avg: number }} */ (side(l))), n: l.length }));
}

/** Follows one stock's fills: { open, closed (shares of a position given back), ways: in the order they came } */
function follow(/** @type {DayFill[]} */ fills, /** @type {boolean} */ intraday) {
  let pos = 0;
  let closed = 0;
  /** @type {string[]} */ const ways = [];
  const way = (/** @type {string} */ w) => ways.includes(w) || ways.push(w);
  for (const f of fills) {
    let left = f.qty;
    const sign = f.side === "SELL" ? -1 : 1;
    if (pos && Math.sign(pos) !== sign) {
      const back = Math.min(Math.abs(pos), left);
      pos += sign * back;
      closed += back;
      left -= back;
    }
    if (!left) continue;
    if (sign < 0 && !intraday) way("holdings");
    else {
      pos += sign * left;
      way(sign > 0 ? "long" : "short");
    }
  }
  return { open: Math.abs(pos), closed, ways };
}

/**
 * The day's list, the stock traded last first.
 * @param marks "NSE:SBIN" → { lower, upper, squareOff } as last seen that day
 * @param held  "NSE:SBIN:MIS" → the day's net quantity at Zerodha, for what was converted
 */
function rowsOf(/** @type {{ fills: DayFill[], marks?: Record<string, Mark>, held?: Record<string, number> }} */ { fills, marks = {}, held = {} }) {
  /** @type {Map<string, DayFill[]>} */ const by = new Map();
  for (const f of inOrder(fills)) if (CASH.has(f.exchange)) by.set(keyOf(f), [...(by.get(keyOf(f)) || []), f]);
  const net = (/** @type {string} */ k) => (by.get(k) || []).reduce((a, f) => a + (f.side === "SELL" ? -f.qty : f.qty), 0);
  return [...by.entries()]
    .map(([key, list]) => {
      const { exchange, symbol, product } = list[0];
      const buys = side(list.filter((f) => f.side !== "SELL"));
      const sells = side(list.filter((f) => f.side === "SELL"));
      const intraday = product ? product === INTRADAY : Boolean(buys && sells && buys.qty === sells.qty);
      const { open, closed, ways } = follow(list, intraday);
      // shares Zerodha no longer shows in this product and shows in the other one
      const other = product === INTRADAY ? "CNC" : product === "CNC" ? INTRADAY : "";
      const there = `${exchange}:${symbol}:${other}`;
      const gone = other && Number.isFinite(held[key]) && Number.isFinite(held[there]) ? net(key) - held[key] : 0;
      const moved = gone && open && held[there] - net(there) === gone ? { to: other, qty: Math.abs(gone) } : null;
      const mark = marks[markOf(list[0])] || null;
      const squared = moved && moved.qty === open ? moved.to === INTRADAY : intraday;
      return {
        key,
        symbol,
        exchange,
        product,
        intraday,
        status: open === 0 ? "closed" : closed > 0 ? "partly" : "open",
        ways,
        bought: buys,
        sold: sells,
        open,
        moved,
        lower: mark ? mark.lower : null,
        upper: mark ? mark.upper : null,
        squares: squared, // Zerodha squares it off the same day
        squareOff: squared && mark ? mark.squareOff : null,
        lastAt: list[list.length - 1].at,
        orders: byOrder(list),
      };
    })
    .sort((a, b) => b.lastAt - a.lastAt || a.key.localeCompare(b.key));
}

/** The line above the list. */
function countsOf(/** @type {DayRow[]} */ rows) {
  const open = new Set(rows.filter((r) => r.open > 0).map((r) => markOf(r)));
  const all = new Set(rows.map((r) => markOf(r)));
  return { stocks: all.size, open: open.size, closed: all.size - open.size };
}

/** Zerodha's trade → a fill as it is kept, or null for one that cannot be read. */
function fillOf(/** @type {import("../types/trading").Trade} */ t, /** @type {(t: import("../types/trading").Trade) => Journaled | null} */ read) {
  const f = read(t);
  return f ? { id: f.id, orderId: f.orderId, exchange: f.exchange, symbol: f.symbol, product: f.product, side: f.side, qty: f.qty, price: f.price, at: f.at } : null;
}

module.exports = { CASH, rowsOf, countsOf, fillOf, inOrder, keyOf, markOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ id: string, orderId: string, exchange: string, symbol: string, product: string, side: string, qty: number, price: number, at: number }} DayFill */
/** @typedef {DayFill & { source?: string }} Journaled */
/** @typedef {{ lower: number | null, upper: number | null, squareOff: string | null }} Mark */
/** @typedef {ReturnType<typeof rowsOf>[number]} DayRow */
