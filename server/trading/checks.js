"use strict";
// What Zerodha answered, looked at before it is used (1 January 2027).
//
// A figure the money depends on that is missing or is not a number was read as 0, and 0 means something: a position with quantity 0 is
// closed (its stop-loss was then withdrawn as left over), a margin of 0 is always enough, an order filled 0 is still waiting. Here such
// a figure is worked out from the others where Zerodha's own formula allows it, and is otherwise "not known": the read counts as failed,
// which every reader already handles (a new entry waits, nothing is cut blind). An exit is never held up by it: the failed read carries
// what WAS readable (`known`), and the exits use that.
//
// Each kind of bad field is written to the log once, without its value and without the account's figures.

const { KiteError } = require("../market/kite");

/** A number Zerodha sent, as a number or as text; null when it is neither. */
const read = (/** @type {unknown} */ x) => {
  if (typeof x === "number") return Number.isFinite(x) ? x : null;
  if (typeof x !== "string" || !x.trim()) return null;
  const v = Number(x);
  return Number.isFinite(v) ? v : null;
};
const text = (/** @type {unknown} */ x) => typeof x === "string" && x.trim() !== "";
const kindOf = (/** @type {unknown} */ x) => (x === undefined ? "missing" : x === null ? "empty" : typeof x === "number" ? "not a finite number" : typeof x === "string" ? "text that is not a number" : Array.isArray(x) ? "a list" : `a ${typeof x}`);

const told = new Set();
let log = console;
/** Said once for each field and kind of trouble while this process runs. */
function tell(/** @type {string} */ what, /** @type {string} */ field, /** @type {unknown} */ value) {
  const line = `${what}: ${field} is ${kindOf(value)}`;
  if (told.has(line)) return;
  told.add(line);
  log.warn(`[zerodha] an answer could not be read whole. ${line}. It is treated as not known.`);
}

/** The read failed in part: `known` is what could be read. A NetworkException is a passing fault to every reader. */
const unread = (/** @type {string} */ what, /** @type {any} */ known) => Object.assign(new KiteError(`Zerodha's ${what} could not be read whole just now`, { type: "DataException", status: 200 }), { known });

/** Is it a list? Zerodha sends null for an empty one. @returns {any[]} */
function listOf(/** @type {unknown} */ x, /** @type {string} */ what) {
  if (x === null || x === undefined) return [];
  if (Array.isArray(x)) return x;
  tell(what, "the list", x);
  throw unread(what, null);
}

/**
 * One position with its figures made whole, or null when what is held cannot be said.
 * quantity = bought − sold; P&L = (sold value − bought value) + quantity × last price × multiplier (Kite Connect docs, Positions).
 * `whole`: every figure the day's result needs is known.
 * @returns {{ row: KitePosition, whole: boolean } | null}
 */
function wholePosition(/** @type {any} */ p) {
  if (!p || typeof p !== "object" || !text(p.exchange) || !text(p.tradingsymbol) || !text(p.product)) {
    tell("positions", "a line", p && typeof p === "object" ? undefined : p);
    return null;
  }
  let row = p;
  const put = (/** @type {string} */ k, /** @type {number} */ v) => {
    row = { ...row, [k]: v };
  };
  if (read(p.quantity) === null) {
    tell("positions", "quantity", p.quantity);
    const [b, s] = [read(p.buy_quantity), read(p.sell_quantity)];
    if (b === null || s === null) return null;
    put("quantity", b - s);
  }
  const quantity = read(row.quantity);
  let whole = true;
  if (read(p.pnl) === null && p.pnl !== undefined) {
    tell("positions", "pnl", p.pnl);
    const [bv, sv, last] = [read(p.buy_value), read(p.sell_value), read(p.last_price)];
    if (bv === null || sv === null || (quantity !== 0 && last === null)) whole = false;
    else put("pnl", sv - bv + (quantity || 0) * (last || 0) * (read(p.multiplier) || 1));
  }
  for (const k of ["average_price", "last_price", "m2m"]) {
    if (p[k] === undefined || read(p[k]) !== null || (quantity === 0 && k !== "m2m")) continue;
    tell("positions", k, p[k]);
    whole = false;
  }
  return { row, whole };
}

/** The positions as Zerodha sent them, each line whole. Throws (with `known`) when one of them cannot be read. */
function positions(/** @type {any} */ d) {
  /** @type {{ net: KitePosition[], day: KitePosition[], lost: string[] }} */ const out = { net: [], day: [], lost: [] };
  let whole = true;
  for (const part of /** @type {const} */ (["net", "day"])) {
    for (const p of listOf(d && d[part], "positions")) {
      const got = wholePosition(p);
      if (got) out[part].push(got.row);
      else if (part === "net") out.lost.push(p && typeof p === "object" ? `${p.exchange}:${p.tradingsymbol}:${p.product}` : "");
      if (part === "net" && !(got && got.whole)) whole = false; // the day view is only shown
    }
  }
  return { ...out, whole };
}

const ORDER_COUNTS = ["quantity", "filled_quantity", "pending_quantity"];

/** The order book as Zerodha sent it. An order without a number, a state or a readable count makes the book unread. */
function orders(/** @type {unknown} */ d) {
  /** @type {KiteOrder[]} */ const rows = [];
  let whole = true;
  for (const o of listOf(d, "orders")) {
    if (!o || typeof o !== "object" || !(text(o.order_id) || read(o.order_id)) || !text(o.status)) {
      tell("orders", !o || typeof o !== "object" ? "a line" : text(o.status) ? "order_id" : "status", !o || typeof o !== "object" ? o : text(o.status) ? o.order_id : o.status);
      whole = false;
      continue;
    }
    // sent but not a number (a field left out is Zerodha saying "none": an order just received has no counts yet)
    const bad = ORDER_COUNTS.find((k) => o[k] !== undefined && o[k] !== null && read(o[k]) === null);
    if (bad) {
      tell("orders", bad, o[bad]);
      whole = false;
      continue;
    }
    rows.push(o);
  }
  return { rows, whole };
}

/**
 * One order update from the stream: how many are filled, or null when that cannot be said. The other counts give it where they are there
 * (filled = ordered − still waiting − cancelled), and a complete order is filled whole.
 * @returns {number | null}
 */
function filledOf(/** @type {any} */ o) {
  const v = read(o.filled_quantity);
  if (v !== null) return v;
  const of = read(o.quantity);
  if (o.status === "COMPLETE" && of !== null) return of;
  const waiting = read(o.pending_quantity);
  const cancelled = read(o.cancelled_quantity);
  if (of !== null && waiting !== null && cancelled !== null) return Math.max(0, of - waiting - cancelled);
  // left out while the order only waits: nothing is filled yet
  if ((o.filled_quantity === undefined || o.filled_quantity === null) && o.status !== "CANCELLED" && o.status !== "UPDATE") return 0;
  tell("order update", "filled_quantity", o.filled_quantity);
  return null;
}

/** The day's fills. A fill whose number or price cannot be read would go into the journal wrong for good: it waits for a later read. @returns {KiteTrade[]} */
function trades(/** @type {unknown} */ d) {
  return listOf(d, "trades").filter((t) => {
    if (!t || typeof t !== "object") return tell("trades", "a line", t), false;
    for (const k of ["quantity", "average_price"]) if (!(Number(read(t[k])) > 0)) return tell("trades", k, t[k]), false;
    return true;
  });
}

/** The holdings, those whose quantity can be read. @returns {KiteHolding[]} */
function holdings(/** @type {unknown} */ d) {
  return listOf(d, "holdings").filter((h) => {
    if (h && typeof h === "object" && read(h.quantity) !== null) return true;
    tell("holdings", h && typeof h === "object" ? "quantity" : "a line", h && typeof h === "object" ? h.quantity : h);
    return false;
  });
}

/** One segment of the account's money, or null when the money in it cannot be read. */
function segment(/** @type {KiteSegment | null | undefined} */ s) {
  if (!s) return null;
  if (read(s.net) !== null) return s;
  tell("funds", "net", s.net);
  return null;
}

/** What an order needs, in rupees; null when the answer does not say. */
function margin(/** @type {KiteMargin | null | undefined} */ m) {
  const v = m && read(m.total);
  if (v === null || v === undefined) {
    tell("margins", "total", m ? m.total : m);
    return null;
  }
  return v;
}

/** The charges of one order; null when the answer does not say. */
function charges(/** @type {KiteCharges | null | undefined} */ c) {
  const v = c && read(c.total);
  if (v !== null && v !== undefined) return v;
  tell("charges", "total", c ? c.total : c);
  return null;
}

/** For the tests: another log, and nothing said yet. */
function _reset(to = console) {
  told.clear();
  log = to;
}

module.exports = { read, positions, orders, filledOf, trades, holdings, segment, margin, charges, unread, _reset };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/kite").KitePosition} KitePosition */
/** @typedef {import("../types/kite").KiteOrder} KiteOrder */
/** @typedef {import("../types/kite").KiteTrade} KiteTrade */
/** @typedef {import("../types/kite").KiteHolding} KiteHolding */
/** @typedef {import("../types/kite").KiteSegment} KiteSegment */
/** @typedef {import("../types/kite").KiteMargin} KiteMargin */
/** @typedef {import("../types/kite").KiteCharges} KiteCharges */
