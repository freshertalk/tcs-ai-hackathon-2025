"use strict";
// From what was understood to the order desk's own tools (2 January 2027). Nothing is sent from here: the order desk (chattrade/engine.js)
// checks the request against the live book and shows its card, and only the owner's press on that card sends it.
//
// calls(action, input, d) → { calls: [{ tool, input }] } or { ask, options }. d: { net, orders } as the app's own addresses give them.

const { PENDING, open } = require("./reads");

/** @typedef {any} Data */
/** @typedef {{ tool: string, input: Record<string, unknown> }} Call */
/** @typedef {{ calls: Call[], note?: string } | { ask: string, options?: string[], orders?: Data[] }} Out */

const order = (/** @type {Data} */ i, /** @type {Data} */ more) => ({
  symbol: i.symbol, side: i.side, purpose: "open_or_add", quantity_mode: i.qty !== undefined ? "shares" : "rupees", quantity_value: i.qty !== undefined ? i.qty : i.value,
  order_type: i.type || null, price: i.price ?? null, trigger_price: i.trigger ?? null, iceberg_legs: null, stop_loss_trigger: i.stop ?? null, inferred_fields: [], ...more,
});

/** @returns {Out} */
function calls(/** @type {string} */ action, /** @type {Data} */ i, /** @type {{ net?: Data[], orders?: Data[] }} */ d) {
  const held = open(d.net).find((/** @type {Data} */ p) => p.symbol === i.symbol);
  const waiting = (d.orders || []).filter((/** @type {Data} */ o) => PENDING.test(o.status));
  const mine = waiting.filter((/** @type {Data} */ o) => o.symbol === i.symbol);
  if (action === "order.place") {
    const closes = held && (held.quantity > 0) !== (i.side === "BUY");
    return { calls: [{ tool: "place_order", input: order(i, closes ? { purpose: "close_or_reduce", stop_loss_trigger: null } : {}) }], ...(i.target !== undefined ? { note: "target" } : {}) };
  }
  if (action === "order.exit") {
    if (i.qty !== undefined && held) return { calls: [{ tool: "place_order", input: order({ ...i, side: held.quantity > 0 ? "SELL" : "BUY", type: i.price !== undefined ? "LIMIT" : undefined }, { purpose: "close_or_reduce" }) }] };
    return { calls: [{ tool: "square_off", input: { scope: i.scope, symbol: i.symbol || null, percent: i.percent ?? null, order_type: i.price !== undefined ? "LIMIT" : null, price: i.price ?? null } }] };
  }
  if (action === "order.cancel") return { calls: [{ tool: "cancel_orders", input: { scope: i.scope === "all" ? "all_pending" : "symbol", order_id: null, symbol: i.symbol || null } }] };
  if (action === "order.modify") {
    if (mine.length !== 1) return { ask: "order", orders: mine };
    const sl = /^SL/.test(mine[0].type);
    return { calls: [{ tool: "modify_order", input: { order_id: String(mine[0].id), new_price: sl && mine[0].type === "SL-M" ? null : i.price ?? null, new_trigger_price: sl && mine[0].type === "SL-M" ? i.price ?? null : null, new_quantity: i.qty ?? null, new_order_type: null } }] };
  }
  if (action === "order.stop") {
    if (!held) return { ask: "position" };
    const side = held.quantity > 0 ? "SELL" : "BUY";
    const stops = mine.filter((/** @type {Data} */ o) => /^SL/.test(o.type) && o.side === side);
    if (stops.length > 1) return { ask: "order", orders: stops };
    if (stops.length === 1) return { calls: [{ tool: "modify_order", input: { order_id: String(stops[0].id), new_price: null, new_trigger_price: i.trigger, new_quantity: null, new_order_type: null } }] };
    return { calls: [{ tool: "place_order", input: order({ symbol: i.symbol, side, qty: Math.abs(held.quantity), type: "SL-M", trigger: i.trigger }, { purpose: "close_or_reduce" }) }] };
  }
  if (action === "trail.adjust") return { calls: [{ tool: "set_trailing_stop", input: { symbol: i.symbol || null, tightness: i.tightness } }] };
  return { ask: "what" };
}

const ORDERS = {
  "order.place": { title: "Buy, sell or go short", group: "orders", say: ["Buy 10 SBIN at market", "Buy 50 INFY at 1500 stop 1485"] },
  "order.exit": { title: "Exit positions", group: "orders", say: ["Exit SBIN", "Exit half of INFY", "Exit all positions"] },
  "order.stop": { title: "Put or move a stop", group: "orders", say: ["Stop-loss of SBIN at 795"] },
  "order.cancel": { title: "Cancel waiting orders", group: "orders", say: ["Cancel all pending orders"] },
  "order.modify": { title: "Change a waiting order", group: "orders", say: ["Change my TCS order to 3120"] },
  "trail.adjust": { title: "Trailing stop closer or wider", group: "orders", say: ["Make the trailing stop tighter on SBIN"] },
};

module.exports = { calls, ORDERS };
