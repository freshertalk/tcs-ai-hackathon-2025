"use strict";
// Chat Trade · the deterministic checks (docs/architecture/28-chat-trade.md, section 5).
//
// The model's write tools land here. Every function is PURE: it is handed the model's call (already held to its schema by
// tools.checkCall) and the facts the engine read a moment ago (the stock's entry in the master list, the quote, the open
// positions, today's orders, the clock, the settings), and it answers with exactly one of:
//   { type: "card", card }                         what would be sent, for the owner's press
//   { type: "question", about, text, options }     the server itself asks (the call contradicts the real positions)
//   { type: "refusal", code, text, candidates? }   nothing can be prepared; the reason goes back to the model
// Exchange is always NSE and product always MIS: they are written here, never read from the call.
// Money checks that need the broker (Zerodha's margin calculator, the desk's limits, the Risk Guardian) run afterwards in
// engine.js and can only add warnings or turn a card into a refusal.

const crypto = require("node:crypto");
const { bandTick } = require("./master");

const EXCHANGE = "NSE";
const PRODUCT = "MIS";
const PENDING = new Set(["OPEN", "TRIGGER PENDING", "OPEN PENDING", "VALIDATION PENDING", "PUT ORDER REQ RECEIVED", "MODIFY PENDING", "MODIFY VALIDATION PENDING", "AMO REQ RECEIVED"]);
const RG_TAG = /^RG[0-9A-Z]{7}$/; // the Risk Guardian's own orders (riskguardian/venue.js): never changed or cancelled from chat
const MAX_QTY = 1000000; // the most one order can carry (the trading service's own ceiling)

const DEFAULT_SETTINGS = {
  provider: "auto",
  model: "",
  effort: "medium",
  etfs: false,
  entryType: "MARKET",
  exitType: "MARKET",
  fastConfirm: true,
  fastMax: 25000,
  largeValue: 200000,
  largeTimesUsual: 5,
  limitFarPct: 3,
  entryCutoffMin: 15,
  warnMin: 10,
  squareOffMin: 5,
  autoSquareOff: true,
  paperCapital: 500000,
  cardSeconds: 60,
  modelTimeoutSec: 30,
};

const rs = (/** @type {number} */ x) => `₹${(Math.round(Number(x) * 100) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const rs0 = (/** @type {number} */ x) => `₹${Math.round(Number(x)).toLocaleString("en-IN")}`;
const sh = (/** @type {number} */ n) => `${n} share${n === 1 ? "" : "s"}`;
const { num: isNum } = require("../figures");
const paise = (/** @type {number} */ x) => Math.round(Number(x) * 100);

/** A price put on the tick. mode: "down" | "up" | "near". Worked in paise, so 0.05 steps do not drift. */
function onTick(/** @type {number} */ price, /** @type {number} */ tick, /** @type {string} */ mode = "near") {
  const p = paise(price);
  const t = Math.max(1, paise(tick));
  const k = mode === "down" ? Math.floor(p / t) : mode === "up" ? Math.ceil(p / t) : Math.round(p / t);
  return (k * t) / 100;
}

const tickOf = (/** @type {Entry | null} */ entry, /** @type {number} */ price) => (entry && Number(entry.z) > 0 ? { tick: Number(entry.z), assumed: false } : { tick: bandTick(price), assumed: true });

/** A short tag for every order of one card (Kite: letters and digits, 20 at most). Never the Risk Guardian's "RG" form. */
const newTag = () => `CT${crypto.randomBytes(5).toString("hex").toUpperCase().slice(0, 8)}`;
const newId = () => `c${crypto.randomBytes(6).toString("hex")}`;

const refusal = (/** @type {string} */ code, /** @type {string} */ text, /** @type {{ candidates?: Candidate[] }} */ extra = {}) => ({ type: "refusal", code, text, ...extra });
const question = (/** @type {string} */ about, /** @type {string} */ text, /** @type {string[]} */ options) => ({ type: "question", about, text, options: options.slice(0, 4) });

/** Open NSE intraday positions only. */
const misPositions = (/** @type {Position[]} */ positions) => (positions || []).filter((p) => p && p.exchange === EXCHANGE && p.product === PRODUCT && Number(p.quantity) !== 0);
const pendingMis = (/** @type {Order[]} */ orders) => (orders || []).filter((o) => o && PENDING.has(String(o.status)) && o.exchange === EXCHANGE && o.product === PRODUCT && !o.parentId);
const unrealised = (/** @type {MisPosition | CopyNetRow} */ p) => (Number(p.last) - Number(p.average)) * Number(p.quantity);

/* ============================================================================================ place_order */

/**
 * @param call  the place_order arguments
 * @param f - { resolved, quote, positions, orders, clock, settings, mode: "live"|"paper", rgLive, usualValue, message }
 */
function preparePlace(/** @type {Call} */ call, /** @type {Shape} */ f) {
  const s = { ...DEFAULT_SETTINGS, ...(f.settings || {}) };
  const symbol = String(call.symbol || "").trim().toUpperCase();
  const pos = misPositions(f.positions).find((p) => p.symbol === symbol) || null;
  const held = pos ? Number(pos.quantity) : 0;
  const resolved = f.resolved || { ok: false, code: "unknown_symbol", message: `"${symbol}" is not an NSE symbol.`, candidates: [] };

  // 1. which stock: an exact, tradable symbol, or an open intraday position in it (exits are allowed even when the stock left the list)
  let entry = resolved.ok ? resolved.entry : null;
  if (!entry && !pos) {
    const c = (resolved.candidates || []).slice(0, 4);
    return refusal(resolved.code || "unknown_symbol", `${resolved.message || `"${symbol}" cannot be traded here.`}${c.length ? ` Nearest: ${c.map((/** @type {Candidate} */ x) => `${x.symbol} (${x.name})`).join(", ")}. Ask the trader which one they mean.` : ""}`, { candidates: c });
  }
  if (!entry) entry = resolved.entry || { s: symbol, n: symbol, z: null, lev: null };

  // 2. what this order does to the real position
  const side = call.side;
  const wantsOpen = call.purpose === "open_or_add";
  let role; // "long" | "add_long" | "short" | "add_short" | "exit_long" | "cover"
  /** @type {{ level: string, text: string }[]} */ const flags = [];
  if (side === "BUY") {
    if (held < 0) {
      if (!wantsOpen) role = "cover";
      else return question("purpose", `You are short ${sh(-held)} of ${symbol}. A BUY covers that short first. Cover it?`, [`Cover my ${symbol} short (buy ${-held})`, "No, cancel"]);
    } else if (held > 0) {
      if (wantsOpen) role = "add_long";
      else return question("purpose", `You hold ${sh(held)} of ${symbol} long; buying adds to it, it does not close it. Did you mean to sell ${held} to exit?`, [`Sell ${held} ${symbol} (exit)`, `Buy more ${symbol}`, "No, cancel"]);
    } else if (wantsOpen) role = "long";
    else return question("purpose", `You have no open intraday short in ${symbol} to cover. Buy it as a new long position instead?`, [`Yes, buy ${symbol} as a new long`, "No, cancel"]);
  } else {
    if (held > 0) {
      if (!wantsOpen) role = "exit_long";
      else return question("purpose", `You hold ${sh(held)} of ${symbol} long. Do you want to exit (sell what you hold), or did you mean something else?`, [`Exit: sell my ${held} ${symbol}`, "No, cancel"]);
    } else if (held < 0) {
      if (wantsOpen) role = "add_short";
      else return question("purpose", `You are already short ${sh(-held)} of ${symbol}; selling adds to the short. Did you mean to buy ${-held} to cover it?`, [`Buy ${-held} ${symbol} (cover)`, `Sell more ${symbol} (add to the short)`, "No, cancel"]);
    } else {
      // The owner's rule: a SELL with no open intraday long is a NEW SHORT SELL, labelled and always fully confirmed.
      role = "short";
      if (!wantsOpen) flags.push({ level: "danger", text: `You have no open intraday position in ${symbol}, so this SELL opens a SHORT position. Shares in your demat account are never touched by an intraday order.` });
    }
  }
  const opening = role === "long" || role === "add_long" || role === "short" || role === "add_short";
  const short = role === "short" || role === "add_short";

  // 3. the clock
  if (opening && !f.clock.entriesOpen) return refusal("market_closed", f.clock.message);
  if (!opening && !f.clock.exitsOpen) return refusal("market_closed", f.clock.message);

  // 4. a new position needs a stock on today's intraday list
  if (opening && !resolved.ok) return refusal(resolved.code || "not_allowed_for_intraday", resolved.message || `${symbol} cannot be traded intraday here.`);

  // 5. order type and prices
  const q = f.quote || null;
  const last = q && q.last > 0 ? q.last : pos && pos.last > 0 ? pos.last : null;
  /** @type {string[]} */ const defaults = [];
  let type = call.order_type;
  if (!type) {
    type = opening ? s.entryType : s.exitType;
    defaults.push(`Order type ${type} (your default for ${opening ? "entries" : "exits"})`);
  }
  if (call.iceberg_legs !== null && call.iceberg_legs !== undefined && !(type === "LIMIT" || type === "SL")) {
    return refusal("iceberg_type", `An iceberg order must be LIMIT or SL (Zerodha does not take MARKET or SL-M icebergs). Ask the trader for a limit price.`);
  }
  const needPrice = type === "LIMIT" || type === "SL";
  const needTrigger = type === "SL" || type === "SL-M";
  if (needPrice && !(isNum(call.price) && call.price > 0)) return question("price", `At what price should the ${type} order to ${side === "BUY" ? "buy" : "sell"} ${symbol} be placed?${last ? ` (last price ${rs(last)})` : ""}`, last ? [`At ${rs(last)}`, "At market instead", "Cancel"] : ["At market instead", "Cancel"]);
  if (needTrigger && !(isNum(call.trigger_price) && call.trigger_price > 0)) return question("price", `At what trigger price should the ${type} order on ${symbol} fire?`, ["Cancel"]);
  if (!needPrice && isNum(call.price) && call.price > 0) return refusal("inconsistent", `A ${type} order takes no limit price, but ${call.price} was given. If the trader named a price, the order type is LIMIT (or SL with a trigger).`);
  if (!needTrigger && isNum(call.trigger_price) && call.trigger_price > 0) return refusal("inconsistent", `A ${type} order takes no trigger price, but ${call.trigger_price} was given. Use SL or SL-M for a stop order.`);
  if (!last && !needPrice) return refusal("no_price", `There is no live price for ${symbol} just now, so a ${type} order cannot be checked. Try again in a moment or give a limit price.`);

  const ref = last || call.price;
  const { tick, assumed } = tickOf(entry, ref);
  let price = null;
  let trigger = null;
  /** @type {string[]} */ const notes = [];
  if (needPrice) {
    price = onTick(call.price, tick, side === "BUY" ? "down" : "up");
    if (price !== call.price) notes.push(`Limit price put on the ${rs(tick)} tick: ${rs(call.price)} → ${rs(price)}.`);
  }
  if (needTrigger) {
    trigger = onTick(call.trigger_price, tick, "near");
    if (trigger !== call.trigger_price) notes.push(`Trigger put on the ${rs(tick)} tick: ${rs(call.trigger_price)} → ${rs(trigger)}.`);
  }
  if (assumed) notes.push(`Tick size ${rs(tick)} assumed from NSE's price bands (Kite's list gave none for this stock today).`);
  // 6 Dec 2026 (the in-depth review): a price under one tick was put on the tick as ₹0 and still got a card
  if (needPrice && !(price > 0)) return refusal("bad_price", `The limit price ${call.price} is below one tick (${rs(tick)}) of ${symbol}, so no order can carry it. Ask the trader for the price.`);
  if (needTrigger && !(trigger > 0)) return refusal("bad_price", `The trigger ${call.trigger_price} is below one tick (${rs(tick)}) of ${symbol}, so no order can carry it. Ask the trader for the trigger.`);
  const band = q && q.lowerCircuit > 0 && q.upperCircuit > 0 ? [q.lowerCircuit, q.upperCircuit] : null;
  for (const [label, v] of [["Limit price", price], ["Trigger", trigger]]) {
    if (v !== null && band && (v < band[0] || v > band[1])) return refusal("outside_circuit", `${label} ${rs(v)} is outside today's circuit band for ${symbol} (${rs(band[0])} – ${rs(band[1])}). Zerodha would reject it.`);
  }
  if (type === "SL") {
    if (side === "BUY" && trigger > price) return refusal("bad_stop", `For a stop-loss BUY the trigger (${rs(trigger)}) must be at or below the limit price (${rs(price)}).`);
    if (side === "SELL" && trigger < price) return refusal("bad_stop", `For a stop-loss SELL the trigger (${rs(trigger)}) must be at or above the limit price (${rs(price)}).`);
  }
  if (needTrigger && last) {
    if (side === "BUY" && !(trigger > last)) return refusal("bad_stop", `A stop BUY fires when the price RISES to its trigger, so the trigger must be above the last price (${rs(last)}); ${rs(trigger)} is not. For a buy below the market, use a LIMIT order.`);
    if (side === "SELL" && !(trigger < last)) return refusal("bad_stop", `A stop SELL fires when the price FALLS to its trigger, so the trigger must be below the last price (${rs(last)}); ${rs(trigger)} is not. For a sell above the market, use a LIMIT order.`);
  }
  if (type === "LIMIT" && last && (Math.abs(price - last) / last) * 100 > s.limitFarPct) flags.push({ level: "warn", text: `The limit ${rs(price)} is ${((Math.abs(price - last) / last) * 100).toFixed(1)}% from the last price (${rs(last)}). Check it is the price you meant.` });
  if (type === "LIMIT" && last && ((side === "BUY" && price > last * 1.005) || (side === "SELL" && price < last * 0.995))) flags.push({ level: "info", text: `A ${side === "BUY" ? "buy" : "sell"} limit on the far side of the market fills at once, like a market order.` });
  // 6 Dec 2026 (the in-depth review): with no live price, neither the circuit band nor the distance from the market could be
  // checked, and a limit ten times the price still got a one-press card. The full check now says so.
  if (opening && needPrice && !(q && q.last > 0)) flags.push({ level: "warn", text: `There is no live price for ${symbol} just now, so the ${type === "SL" ? "limit" : "limit"} ${rs(price)} could not be checked against the market or today's circuit band. Check it is the price you meant.` });

  // 6. quantity, in whole shares
  const basis = needPrice ? price : last;
  let qty;
  let how;
  const v = call.quantity_value;
  if (!(isNum(v) && v > 0)) return question("quantity", `How many shares of ${symbol}?`, ["Cancel"]);
  if (call.quantity_mode === "shares") {
    if (!Number.isInteger(v)) return refusal("whole_shares", `${v} is not a whole number of shares. Ask the trader how many shares.`);
    qty = v;
    how = `${sh(qty)}`;
  } else if (call.quantity_mode === "rupees") {
    qty = Math.floor(v / basis);
    how = `${rs0(v)} ÷ ${rs(basis)} = ${qty} (rounded down)`;
    if (qty < 1) return refusal("too_small", `${rs0(v)} does not buy one share of ${symbol} at ${rs(basis)}.`);
  } else if (call.quantity_mode === "margin_rupees") {
    if (!(entry.lev >= 1)) return refusal("no_leverage", `Zerodha's intraday leverage for ${symbol} is not known today, so a margin amount cannot be turned into shares. Ask for shares or an order value instead.`);
    qty = Math.floor((v * entry.lev) / basis);
    how = `${rs0(v)} margin × ${entry.lev}x intraday leverage ÷ ${rs(basis)} = ${qty} (rounded down)`;
    if (qty < 1) return refusal("too_small", `${rs0(v)} of margin does not cover one share of ${symbol}.`);
  } else {
    if (!held) return refusal("no_position", `There is no open intraday position in ${symbol} to take a percentage of.`);
    if (v > 100) return refusal("over_100", `${v}% is more than the whole position.`);
    qty = Math.max(1, Math.floor((Math.abs(held) * v) / 100));
    how = `${v}% of ${Math.abs(held)} = ${qty} (rounded down, at least 1)`;
  }
  // 6 Dec 2026 (the in-depth review): a size worked out from a price of ₹0 came to Infinity shares and still got a card
  if (!(Number.isSafeInteger(qty) && qty >= 1)) return refusal("bad_quantity", `The quantity of ${symbol} could not be worked out as a whole number of shares (${how}). Ask the trader how many shares.`);
  if (qty > MAX_QTY) return refusal("too_large", `${qty} shares is more than one order can carry (${MAX_QTY.toLocaleString("en-IN")} at most). Ask the trader again.`);

  // 7. an exit can close at most what is open, counting the exits already waiting
  if (!opening) {
    // 6 Dec 2026 (the in-depth test): the Risk Guardian's own resting stop is not an exit waiting to happen — it protects, and
    // the Guardian withdraws it itself once the position is closed (as on a square-off card). Counting it refused every chat
    // exit of a position the Guardian protects, and told the owner to cancel an order chat may not touch. Only while the
    // Guardian is LIVE: a stop it left behind when switched to Paper/Off is nobody's any more and still counts as waiting.
    const sameSide = pendingMis(f.orders).filter((o) => o.symbol === symbol && o.side === side);
    const guardStops = sameSide.filter((o) => f.rgLive === true && RG_TAG.test(String(o.tag || "")) && String(o.status) === "TRIGGER PENDING" && (o.type === "SL" || o.type === "SL-M"));
    if (guardStops.length) notes.push(`${symbol}: the Risk Guardian's stop is withdrawn by the Guardian itself once the position is closed.`);
    // 1 Jan 2027: a resting stop protects the shares, it does not sell them: a plain exit ("sell my SBIN") is not refused because
    // of one. The exit itself withdraws the stop, or makes it smaller, for the shares it closes (trading.exit; the paper book does
    // the same), and puts it back if it could not go. A market exit also takes the place of a target the price is not at.
    const isStop = (/** @type {Order} */ o) => String(o.status) === "TRIGGER PENDING" && (o.type === "SL" || o.type === "SL-M");
    const farTarget = (/** @type {Order} */ o) => type === "MARKET" && o.type === "LIMIT" && last > 0 && Number(o.price) > 0 && !(Number(o.filled) > 0) && (side === "SELL" ? o.price > last : o.price < last);
    // a limit that fills at once is such an exit too; a target further away is not: it would leave the shares with no stop while it waits
    const plain = type === "MARKET" || (type === "LIMIT" && last > 0 && (side === "SELL" ? price <= last : price >= last));
    const yields = plain ? sameSide.filter((o) => !guardStops.includes(o) && (isStop(o) || (!o.uncertain && farTarget(o)))) : [];
    const waiting = sameSide
      .filter((o) => !guardStops.includes(o) && !yields.includes(o))
      .reduce((a, o) => a + (Number(o.pending) || Math.max(0, Number(o.quantity) - Number(o.filled || 0))), 0);
    if (qty > Math.abs(held)) return question("quantity", `You hold only ${sh(Math.abs(held))} of ${symbol} (${held > 0 ? "long" : "short"}). ${side === "SELL" ? "Sell" : "Buy"} all ${Math.abs(held)} to close it?`, [`${side === "SELL" ? "Sell" : "Buy"} all ${Math.abs(held)} ${symbol}`, "No, cancel"]);
    // a stop the Guardian left behind (it is not Live) counts as waiting; say which one it is, since only a press on its own
    // cancel card ("cancel order …") takes it away
    const leftOver = f.rgLive === true ? [] : sameSide.filter((o) => RG_TAG.test(String(o.tag || "")));
    if (waiting && qty + waiting > Math.abs(held)) return refusal("over_exit", `Pending ${side} orders for ${sh(waiting)} of ${symbol} are already waiting; with this one the exits (${qty + waiting}) would be more than the ${Math.abs(held)} you hold and could open a reverse position. ${type === "LIMIT" && sameSide.some(isStop) ? "A target and a stop for the same shares cannot both rest at Zerodha: keep the stop and set a price alert at the target instead, or cancel the stop first. " : ""}Cancel the pending order first, or ${side === "SELL" ? "sell" : "buy"} at most ${Math.max(0, Math.abs(held) - waiting)}.${leftOver.length ? ` ${leftOver.length === 1 ? `Order ${leftOver[0].id} is a stop` : `Orders ${leftOver.map((o) => o.id).join(", ")} are stops`} the Risk Guardian left at Zerodha when it stopped being Live: nobody manages ${leftOver.length === 1 ? "it" : "them"} now.` : ""}`);
    const over = qty + yields.reduce((a, o) => a + (Number(o.pending) || Math.max(0, Number(o.quantity) - Number(o.filled || 0))), 0) > Math.abs(held);
    if (yields.length && over) notes.push(`${yields.every(isStop) ? (yields.length === 1 ? "Your resting stop gives" : "Your resting stops give") : "Your waiting orders give"} way to this exit: withdrawn, or made smaller, for the shares it closes.`);
  }

  // 1 Jan 2027: an order waiting on the other side of this stock (a stop-entry, a forgotten limit) would close the new position, or turn
  // it round, when it fills: said on the card
  if (opening) {
    const other = pendingMis(f.orders).filter((o) => o.symbol === symbol && o.side !== side && !RG_TAG.test(String(o.tag || "")));
    const n = other.reduce((a, o) => a + (Number(o.pending) || Math.max(0, Number(o.quantity) - Number(o.filled || 0))), 0);
    if (n > Math.abs(held)) flags.push({ level: "warn", text: `A ${other[0].side} of ${sh(n)} of ${symbol} is waiting already (order ${other.map((o) => o.id).join(", ")}). If it fills it closes this position${n > Math.abs(held) + qty ? " and opens one the other way" : ""}: cancel it first if you no longer want it.` });
  }

  // 8. iceberg
  let iceberg = null;
  if (call.iceberg_legs !== null && call.iceberg_legs !== undefined) {
    const legs = call.iceberg_legs;
    if (!(Number.isInteger(legs) && legs >= 2 && legs <= 50)) return refusal("iceberg_legs", "An iceberg order has 2 to 50 legs.");
    if (qty < legs) return refusal("iceberg_legs", `${sh(qty)} cannot be split into ${legs} legs.`);
    if (qty * price < 100000) return refusal("iceberg_value", `Zerodha takes iceberg orders worth ₹1,00,000 or more; this one is about ${rs0(qty * price)}.`);
    iceberg = { legs, legQty: Math.ceil(qty / legs) };
  }

  // 9. a stop given in the same sentence
  let stop = null;
  if (isNum(call.stop_loss_trigger) && call.stop_loss_trigger > 0) {
    if (!opening) return refusal("stop_on_exit", "A stop-loss goes with a new position, not with an exit.");
    const st = onTick(call.stop_loss_trigger, tick, "near");
    const longSide = !short;
    // 1 Jan 2027: where the position will really begin. A limit on the far side of the market fills at the market's price (short at 800
    // with SBIN at 810 fills at 810, and a stop at 806 was behind it from the first second); a stop-entry begins at its trigger
    const fill = needTrigger ? trigger : type === "LIMIT" && last ? (longSide ? Math.min(price, last) : Math.max(price, last)) : basis;
    const at = `${rs(fill)}${type === "LIMIT" && fill !== price ? ", the price now: this limit fills at once" : ""}`;
    if (longSide && !(st < fill)) return refusal("bad_stop", `The stop for a long position must be below the entry (${at}); ${rs(st)} is not.`);
    if (!longSide && !(st > fill)) return refusal("bad_stop", `The stop for a short position must be above the entry (${at}); ${rs(st)} is not.`);
    if (band && (st < band[0] || st > band[1])) return refusal("outside_circuit", `The stop ${rs(st)} is outside today's circuit band (${rs(band[0])} – ${rs(band[1])}).`);
    stop = f.rgLive
      ? { trigger: st, by: "guardian", text: `Your stop ${rs(st)} is NOT placed: the Risk Guardian is Live and places its own stop the moment the order fills (two stops could open a reverse position).` }
      : { trigger: st, by: "chat", text: `After the fill, a stop-loss (SL-M ${longSide ? "SELL" : "BUY"}, trigger ${rs(st)}) is placed for the filled quantity.` };
  }

  // 10. size against the owner's own usual
  const value = Math.round(qty * (basis || 0) * 100) / 100;
  if (!Number.isFinite(value) || !(value > 0)) return refusal("no_price", `The value of this order in ${symbol} could not be worked out (no usable price). Nothing was prepared; try again in a moment or give a limit price.`);
  if (opening) {
    if (value > s.largeValue) flags.push({ level: "warn", text: `Large order: about ${rs0(value)}, above your ${rs0(s.largeValue)} line for a full check.` });
    else if (f.usualValue > 0 && value > f.usualValue * s.largeTimesUsual) flags.push({ level: "warn", text: `About ${rs0(value)}: ${Math.round(value / f.usualValue)} times your usual chat order (${rs0(f.usualValue)}). Check the quantity.` });
    if (band && last) {
      if (side === "BUY" && (band[1] - last) / last < 0.005) flags.push({ level: "warn", text: `${symbol} is at its upper circuit (${rs(band[1])}): a buy may not fill, and an exit may be hard later.` });
      if (side === "SELL" && (last - band[0]) / last < 0.005) flags.push({ level: "warn", text: `${symbol} is at its lower circuit (${rs(band[0])}): a sell may not fill, and covering may be hard later.` });
    }
  }
  if (resolved.mis && resolved.mis.stale) flags.push({ level: "warn", text: `Zerodha's intraday list could not be read today; the list of ${resolved.mis.day} was used.` });

  /** @type {Record<string, string>} */ const roleWords = { long: "BUY (new long)", add_long: "BUY (add to long)", short: "SHORT SELL (new short)", add_short: "SHORT SELL (add to short)", exit_long: "SELL (exit long)", cover: "BUY (cover short)" };
  const leg = {
    n: 1,
    action: opening ? "place" : "exit",
    exchange: EXCHANGE,
    product: PRODUCT,
    symbol: entry.s || symbol,
    name: entry.n || "",
    side,
    role,
    roleText: roleWords[role],
    quantity: qty,
    how,
    type,
    price,
    trigger,
    variety: iceberg ? "iceberg" : "regular",
    iceberg,
    last,
    value,
    position: held,
    stop,
  };
  const inferred = (call.inferred_fields || []).filter((x, i, a) => a.indexOf(x) === i);
  return finish(
    {
      kind: opening ? "entry" : "exit",
      legs: [leg],
      short,
      flags,
      notes,
      defaults,
      inferred,
      leverage: entry.lev || null,
      title: `${roleWords[role]} ${qty} ${leg.symbol}${type === "MARKET" ? " at market" : type === "LIMIT" ? ` at ${rs(price)}` : type === "SL" ? ` · stop ${rs(trigger)} / limit ${rs(price)}` : ` · stop at market, trigger ${rs(trigger)}`}`,
    },
    f,
    s
  );
}

/* ============================================================================================ modify_order */

function prepareModify(/** @type {Call2} */ call, /** @type {Shape} */ f) {
  const s = { ...DEFAULT_SETTINGS, ...(f.settings || {}) };
  const id = String(call.order_id || "");
  const o = (f.orders || []).find((x) => x && x.id === id);
  if (!o) return refusal("unknown_order", `There is no order ${id.slice(0, 30)} today. Call get_orders and use an id from it.`);
  if (o.exchange !== EXCHANGE || o.product !== PRODUCT) return refusal("not_intraday", `Order ${id} is a ${o.exchange} ${o.product} order. Chat trading changes only NSE intraday (MIS) orders.`);
  if (!PENDING.has(String(o.status))) return refusal("not_pending", `Order ${id} (${o.side} ${o.quantity} ${o.symbol}) is ${o.status}, so it cannot be changed.`);
  if (RG_TAG.test(String(o.tag || ""))) return refusal("guardian_order", `Order ${id} belongs to the Risk Guardian, which moves its own stops. Change it on the Risk Guardian page if you must.`);
  if (!f.clock.exitsOpen) return refusal("market_closed", f.clock.message);
  const nothing = [call.new_price, call.new_trigger_price, call.new_quantity, call.new_order_type].every((x) => x === null || x === undefined);
  if (nothing) return refusal("nothing", "Nothing to change was given. Ask the trader what to change.");

  const type = call.new_order_type || o.type;
  const needPrice = type === "LIMIT" || type === "SL";
  const needTrigger = type === "SL" || type === "SL-M";
  const q = f.quote || null;
  const last = q && q.last > 0 ? q.last : null;
  const entry = f.resolved && f.resolved.entry ? f.resolved.entry : null;
  const { tick, assumed } = tickOf(entry, last || call.new_price || o.price || o.trigger);
  /** @type {string[]} */ const notes = [];
  let price = needPrice ? (isNum(call.new_price) ? call.new_price : o.price > 0 ? o.price : null) : null;
  let trigger = needTrigger ? (isNum(call.new_trigger_price) ? call.new_trigger_price : o.trigger > 0 ? o.trigger : null) : null;
  if (needPrice && !(price > 0)) return question("price", `A ${type} order needs a limit price. What price for order ${id} (${o.side} ${o.symbol})?`, ["Cancel"]);
  if (needTrigger && !(trigger > 0)) return question("price", `A ${type} order needs a trigger price. What trigger for order ${id} (${o.side} ${o.symbol})?`, ["Cancel"]);
  if (!needPrice && isNum(call.new_price)) return refusal("inconsistent", `A ${type} order takes no limit price.`);
  if (price !== null) {
    const p2 = onTick(price, tick, o.side === "BUY" ? "down" : "up");
    if (p2 !== price) notes.push(`Price put on the ${rs(tick)} tick: ${rs(price)} → ${rs(p2)}.`);
    price = p2;
  }
  if (trigger !== null) {
    const t2 = onTick(trigger, tick, "near");
    if (t2 !== trigger) notes.push(`Trigger put on the ${rs(tick)} tick: ${rs(trigger)} → ${rs(t2)}.`);
    trigger = t2;
  }
  if (assumed) notes.push(`Tick size ${rs(tick)} assumed from NSE's price bands.`);
  if (price !== null && !(price > 0)) return refusal("bad_price", `The new price is below one tick (${rs(tick)}) of ${o.symbol}, so no order can carry it.`);
  if (trigger !== null && !(trigger > 0)) return refusal("bad_price", `The new trigger is below one tick (${rs(tick)}) of ${o.symbol}, so no order can carry it.`);
  const band = q && q.lowerCircuit > 0 && q.upperCircuit > 0 ? [q.lowerCircuit, q.upperCircuit] : null;
  for (const [label, v] of [["Price", price], ["Trigger", trigger]]) if (v !== null && band && (v < band[0] || v > band[1])) return refusal("outside_circuit", `${label} ${rs(v)} is outside today's circuit band (${rs(band[0])} – ${rs(band[1])}).`);
  if (type === "SL" && ((o.side === "BUY" && trigger > price) || (o.side === "SELL" && trigger < price))) return refusal("bad_stop", `For a stop-loss ${o.side} the trigger must be ${o.side === "BUY" ? "at or below" : "at or above"} the limit price.`);
  if (needTrigger && last && ((o.side === "BUY" && !(trigger > last)) || (o.side === "SELL" && !(trigger < last)))) return refusal("bad_stop", `A stop ${o.side} needs its trigger ${o.side === "BUY" ? "above" : "below"} the last price (${rs(last)}).`);
  let quantity = o.quantity;
  if (call.new_quantity !== null && call.new_quantity !== undefined) {
    if (!(Number.isInteger(call.new_quantity) && call.new_quantity > Number(o.filled || 0))) return refusal("bad_quantity", `The new quantity must be a whole number above the ${o.filled || 0} already filled.`);
    if (call.new_quantity > MAX_QTY) return refusal("too_large", `${call.new_quantity} shares is more than one order can carry (${MAX_QTY.toLocaleString("en-IN")} at most).`);
    quantity = call.new_quantity;
  }
  // after the entry cut-off an order may only be changed in a way that does not add to what is opened
  const pos = misPositions(f.positions).find((p) => p.symbol === o.symbol);
  const reduces = pos && ((pos.quantity > 0 && o.side === "SELL") || (pos.quantity < 0 && o.side === "BUY"));
  if (!f.clock.entriesOpen && !reduces && quantity > o.quantity) return refusal("market_closed", `It is past ${f.clock.entryCutoff.clock}: an order that opens a position can no longer be made larger.`);
  // 6 Dec 2026 (the in-depth review): a waiting EXIT made larger than the position closed it and then opened a position the
  // other way (a short with one press, even after the entry cut-off). An exit may close at most what is held, counting the
  // other exits already waiting; anything more is refused here, like an exit card.
  if (reduces && quantity > o.quantity) {
    const held = Math.abs(Number(pos.quantity));
    const others = pendingMis(f.orders)
      .filter((x) => x.id !== o.id && x.symbol === o.symbol && x.side === o.side && !(f.rgLive === true && RG_TAG.test(String(x.tag || "")) && String(x.status) === "TRIGGER PENDING"))
      .reduce((a, x) => a + (Number(x.pending) || Math.max(0, Number(x.quantity) - Number(x.filled || 0))), 0);
    const left = quantity - Number(o.filled || 0);
    if (left + others > held) return refusal("over_exit", `Order ${id} closes your ${pos.quantity > 0 ? "long" : "short"} ${o.symbol} of ${held}${others ? ` (other exits for ${others} are waiting too)` : ""}. Making it ${quantity} would ${o.side === "SELL" ? "sell" : "buy"} more than is held and open a position the other way${o.side === "SELL" ? " (a SHORT)" : ""}. At most ${Math.max(0, held - others + Number(o.filled || 0))} in all.`);
  }
  const opens = !reduces && quantity > o.quantity; // makes larger an order that opens (or adds to) a position
  /** @type {FinishCardFlag[]} */ const flags = [];
  if (opens) flags.push({ level: "warn", text: `This makes larger (${o.quantity} → ${quantity}) an order that opens ${o.side === "SELL" ? "or adds to a SHORT position" : "or adds to a position"} in ${o.symbol}.` });
  if (type === "LIMIT" && last && (Math.abs(price - last) / last) * 100 > s.limitFarPct) flags.push({ level: "warn", text: `The new limit ${rs(price)} is ${((Math.abs(price - last) / last) * 100).toFixed(1)}% from the last price (${rs(last)}).` });
  const before = { type: o.type, quantity: o.quantity, price: o.price > 0 ? o.price : null, trigger: o.trigger > 0 ? o.trigger : null };
  const after = { type, quantity, price, trigger };
  if (JSON.stringify(before) === JSON.stringify(after)) return refusal("nothing", `Order ${id} already is ${o.type} ${o.quantity}${o.price ? ` at ${rs(o.price)}` : ""}${o.trigger ? `, trigger ${rs(o.trigger)}` : ""}: nothing would change.`);
  const leg = { n: 1, action: "modify", exchange: EXCHANGE, product: PRODUCT, orderId: id, variety: o.variety || "regular", symbol: o.symbol, name: entry ? entry.n : "", side: o.side, role: "modify", roleText: "CHANGE", before, after, quantity, type, price, trigger, last, value: Math.round(quantity * (price || trigger || last || 0) * 100) / 100, tag: o.tag || "" };
  const change = [before.type !== after.type ? `${before.type} → ${after.type}` : "", before.quantity !== after.quantity ? `qty ${before.quantity} → ${after.quantity}` : "", before.price !== after.price && after.price !== null ? `price ${before.price ? rs(before.price) : "—"} → ${rs(after.price)}` : "", before.trigger !== after.trigger && after.trigger !== null ? `trigger ${before.trigger ? rs(before.trigger) : "—"} → ${rs(after.trigger)}` : ""].filter(Boolean).join(", ");
  return finish({ kind: "modify", opens, legs: [leg], short: false, flags, notes, defaults: [], inferred: [], title: `CHANGE ${o.side} ${o.symbol} (order ${id}): ${change}` }, f, s);
}

/* ============================================================================================ cancel_orders */

function prepareCancel(/** @type {{ scope: string, order_id: string | null, symbol: string | null }} */ call, /** @type {Shape} */ f) {
  const s = { ...DEFAULT_SETTINGS, ...(f.settings || {}) };
  const pend = pendingMis(f.orders);
  let pick;
  if (call.scope === "one") {
    const id = String(call.order_id || "");
    const o = (f.orders || []).find((x) => x && x.id === id);
    if (!o) return refusal("unknown_order", `There is no order ${id.slice(0, 30)} today. Call get_orders and use an id from it.`);
    if (o.exchange !== EXCHANGE || o.product !== PRODUCT) return refusal("not_intraday", `Order ${id} is a ${o.exchange} ${o.product} order. Chat trading cancels only NSE intraday (MIS) orders.`);
    if (!PENDING.has(String(o.status))) return refusal("not_pending", `Order ${id} is ${o.status}: there is nothing to cancel.`);
    pick = [o];
  } else if (call.scope === "symbol") {
    const sym = String(call.symbol || "").toUpperCase();
    if (!sym) return refusal("no_symbol", "Which stock's orders should be cancelled?");
    pick = pend.filter((o) => o.symbol === sym);
    if (!pick.length) return refusal("nothing", `There is no pending NSE intraday order in ${sym}.`);
  } else {
    pick = pend;
    if (!pick.length) return refusal("nothing", "There is no pending NSE intraday order to cancel.");
  }
  // 6 Dec 2026 (the in-depth review): when the engine says the Guardian is NOT Live (f.rgUnmanaged), a stop it left at Zerodha is
  // managed by nobody — the Guardian itself tells the owner to cancel such stops. The owner may then cancel ONE of them by its
  // id, on a card that says so plainly; "cancel all" and "cancel in a stock" still leave them alone.
  const unmanagedOne = f.rgUnmanaged === true && f.rgLive !== true && call.scope === "one";
  const guarded = unmanagedOne ? [] : pick.filter((o) => RG_TAG.test(String(o.tag || "")));
  const mine = unmanagedOne ? pick : pick.filter((o) => !RG_TAG.test(String(o.tag || "")));
  if (!mine.length) return refusal("guardian_order", `${guarded.length === 1 ? "That order belongs" : "Those orders belong"} to the Risk Guardian, which manages its own stops. Nothing else is pending.${f.rgUnmanaged === true && f.rgLive !== true ? " The Guardian is not Live, so it no longer manages them: to cancel one, name it by its order id." : ""}`);
  const flags = guarded.length ? [{ level: "info", text: `${sh(guarded.length).replace("share", "order")} of the Risk Guardian left alone (it manages its own stops).${f.rgUnmanaged === true && f.rgLive !== true ? " The Guardian is not Live, so nobody manages them now: cancel one by its order id if you mean to." : ""}` }] : [];
  const leftOver = unmanagedOne ? mine.filter((o) => RG_TAG.test(String(o.tag || ""))) : [];
  if (leftOver.length) flags.push({ level: "danger", text: `Order ${leftOver[0].id} is a stop the Risk Guardian left at Zerodha when it stopped being Live; nobody manages it now. Cancelling it leaves its ${leftOver[0].symbol} position without that stop.` });
  const legs = mine.map((o, i) => ({ n: i + 1, action: "cancel", exchange: EXCHANGE, product: PRODUCT, orderId: o.id, variety: o.variety || "regular", symbol: o.symbol, side: o.side, role: "cancel", roleText: RG_TAG.test(String(o.tag || "")) ? "CANCEL (the Guardian's left-over stop)" : "CANCEL", quantity: Number(o.pending) || o.quantity, type: o.type, price: o.price > 0 ? o.price : null, trigger: o.trigger > 0 ? o.trigger : null, value: 0, tag: o.tag || "" }));
  return finish({ kind: "cancel", legs, short: false, flags, notes: [], defaults: [], inferred: [], title: legs.length === 1 ? `CANCEL ${legs[0].side} ${legs[0].quantity} ${legs[0].symbol} (order ${legs[0].orderId})` : `CANCEL ${legs.length} pending orders` }, f, s);
}

/* ============================================================================================ square_off */

function prepareSquareOff(/** @type {Call3} */ call, /** @type {Shape} */ f) {
  const s = { ...DEFAULT_SETTINGS, ...(f.settings || {}) };
  if (!f.clock.exitsOpen) return refusal("market_closed", f.clock.message);
  const open = misPositions(f.positions);
  let pick;
  if (call.scope === "symbol") {
    const sym = String(call.symbol || "").toUpperCase();
    pick = open.filter((p) => p.symbol === sym);
    if (!pick.length) return refusal("no_position", `There is no open NSE intraday position in ${sym || "that stock"}.`);
  } else if (call.scope === "losing") pick = open.filter((p) => unrealised(p) < 0);
  else if (call.scope === "winning") pick = open.filter((p) => unrealised(p) > 0);
  else pick = open;
  if (!pick.length) return refusal("no_position", call.scope === "losing" ? "No open intraday position is in loss right now." : call.scope === "winning" ? "No open intraday position is in profit right now." : "There is no open NSE intraday position.");
  const pct = call.percent === null || call.percent === undefined ? 100 : call.percent;
  if (!(pct > 0 && pct <= 100)) return refusal("bad_percent", "The share to close must be above 0% and at most 100%.");
  let type = call.order_type;
  /** @type {string[]} */ const defaults = [];
  if (!type) {
    type = s.exitType === "LIMIT" ? "MARKET" : s.exitType; // a LIMIT default needs a price per stock: square-offs go at market unless a price is given
    defaults.push(`Order type ${type} (your default for exits)`);
  }
  if (type === "LIMIT" && pick.length > 1) return refusal("limit_many", "A limit price can be given for one stock at a time. Square off several at market, or name one stock with its price.");
  if (type === "LIMIT" && !(isNum(call.price) && call.price > 0)) return question("price", `At what price should ${pick[0].symbol} be closed?`, ["At market", "Cancel"]);
  const pend = pendingMis(f.orders);
  /** @type {FinishCardFlag[]} */ const flags = [];
  /** @type {string[]} */ const notes = [];
  /** @type {FinishCardLeg[]} */ const legs = [];
  let n = 0;
  for (const p of pick) {
    const qty = pct === 100 ? Math.abs(p.quantity) : Math.max(1, Math.floor((Math.abs(p.quantity) * pct) / 100));
    const side = p.quantity > 0 ? "SELL" : "BUY";
    // orders waiting in this stock: those of the desk and of chat are withdrawn first (a stop left behind would fire after the
    // exit and open a reverse position); the Risk Guardian withdraws its own as soon as the position is gone
    const waiting = pend.filter((o) => o.symbol === p.symbol);
    const own = waiting.filter((o) => !RG_TAG.test(String(o.tag || "")));
    const rg = waiting.filter((o) => RG_TAG.test(String(o.tag || "")));
    // 1 Jan 2027: a resting stop goes with the exit, not before it (`guard`): withdrawn first, the shares stood open with no stop
    // when the exit was then refused or its answer lost. Closing a part leaves the stop for the rest: the exit makes it smaller.
    const guards = (/** @type {Order} */ o) => o.side === side && String(o.status) === "TRIGGER PENDING" && (o.type === "SL" || o.type === "SL-M");
    if (pct < 100 && own.some(guards)) notes.push(`${p.symbol}: your resting stop stays for the shares that are left (made smaller by this exit).`);
    for (const o of pct === 100 ? own : own.filter((x) => x.side === side && !guards(x))) {
      n += 1;
      legs.push({ n, action: "cancel", ...(guards(o) ? { guard: true } : {}), exchange: EXCHANGE, product: PRODUCT, orderId: o.id, variety: o.variety || "regular", symbol: o.symbol, side: o.side, role: "cancel", roleText: guards(o) ? "WITHDRAW with the exit" : "CANCEL first", quantity: Number(o.pending) || o.quantity, type: o.type, price: o.price > 0 ? o.price : null, trigger: o.trigger > 0 ? o.trigger : null, value: 0, tag: o.tag || "" });
    }
    // 6 Dec 2026 (the in-depth review): the Guardian withdraws its stop itself only while it is Live. When the engine says it is
    // not (f.rgUnmanaged), its stop stays at Zerodha after the exit and would fire into a position the other way: it is
    // cancelled first, on this card, with a danger line saying so.
    const unmanaged = f.rgUnmanaged === true && f.rgLive !== true ? (pct === 100 ? rg : rg.filter((x) => x.side === side)) : [];
    for (const o of unmanaged) {
      n += 1;
      legs.push({ n, action: "cancel", exchange: EXCHANGE, product: PRODUCT, orderId: o.id, variety: o.variety || "regular", symbol: o.symbol, side: o.side, role: "cancel", roleText: "CANCEL first (the Guardian's left-over stop)", quantity: Number(o.pending) || o.quantity, type: o.type, price: o.price > 0 ? o.price : null, trigger: o.trigger > 0 ? o.trigger : null, value: 0, tag: o.tag || "" });
    }
    if (unmanaged.length) flags.push({ level: "danger", text: `${p.symbol}: the Risk Guardian is not Live, so the stop it left at Zerodha (order ${unmanaged.map((o) => o.id).join(", ")}) is managed by nobody. Left in place it would fire after this exit and open a position the other way, so it is cancelled first, on this card.` });
    else if (rg.length) notes.push(`${p.symbol}: the Risk Guardian's stop is withdrawn by the Guardian itself once the position is closed.`);
    let price = null;
    if (type === "LIMIT") {
      const entry = f.entries && f.entries.get ? f.entries.get(p.symbol) : null;
      const { tick } = tickOf(entry, call.price);
      price = onTick(call.price, tick, side === "BUY" ? "down" : "up");
      if (!(price > 0)) return refusal("bad_price", `The limit price ${call.price} is below one tick (${rs(tick)}) of ${p.symbol}, so no order can carry it.`);
      if (price !== call.price) notes.push(`Limit price put on the ${rs(tick)} tick: ${rs(call.price)} → ${rs(price)}.`);
    }
    n += 1;
    legs.push({ n, action: "exit", exchange: EXCHANGE, product: PRODUCT, symbol: p.symbol, name: "", side, role: p.quantity > 0 ? "exit_long" : "cover", roleText: p.quantity > 0 ? "SELL (exit long)" : "BUY (cover short)", quantity: qty, how: pct === 100 ? `all ${Math.abs(p.quantity)}` : `${pct}% of ${Math.abs(p.quantity)} = ${qty}`, type, price, trigger: null, variety: "regular", last: p.last || null, value: Math.round(qty * (p.last || 0) * 100) / 100, position: p.quantity, pnl: Math.round(unrealised(p) * 100) / 100 });
  }
  const exits = legs.filter((l) => l.action === "exit");
  if (exits.length > 1) flags.push({ level: "warn", text: `${exits.length} positions will be closed.` });
  const label = call.scope === "all" ? "SQUARE OFF everything" : call.scope === "losing" ? "SQUARE OFF the losing positions" : call.scope === "winning" ? "SQUARE OFF the winning positions" : `SQUARE OFF ${pick[0].symbol}`;
  return finish({ kind: "square_off", scope: call.scope, legs, short: false, flags, notes, defaults, inferred: [], title: `${label}${pct < 100 ? ` (${pct}%)` : ""}: ${exits.map((l) => `${l.side} ${l.quantity} ${l.symbol}`).join(", ")}` }, f, s);
}

/* ============================================================================================ the card */

/** Fills in what every card has, and decides how it is confirmed. */
function finish(/** @type {Card} */ card, /** @type {Shape} */ f, /** @type {Settings} */ s) {
  const simulated = f.mode !== "live";
  const exits = card.legs.filter((l) => l.action === "exit" || l.action === "place");
  const value = exits.reduce((a, l) => a + (l.value || 0), 0);
  /** @type {string[]} */ const reasons = [];
  if (card.short) reasons.push("it is a SHORT SELL");
  if (card.kind === "square_off") reasons.push("it squares off positions");
  if (card.legs.filter((l) => l.action !== "cancel" || card.kind === "cancel").length > 1) reasons.push("it has more than one order");
  if (new Set(card.legs.map((l) => l.symbol)).size > 1) reasons.push("it covers several stocks");
  if (card.inferred && card.inferred.length) reasons.push(`the model filled in ${card.inferred.join(", ")} without your saying so`);
  if (card.flags.some((x) => x.level === "warn" || x.level === "danger")) reasons.push("it carries a warning");
  if (card.legs.some((l) => l.variety === "iceberg")) reasons.push("it is an iceberg order");
  if (card.kind === "entry" && value > s.fastMax) reasons.push(`it is above ${rs0(s.fastMax)}`);
  if (card.legs.some((l) => l.stop && l.stop.by === "chat")) reasons.push("a stop-loss follows the fill");
  const fast = s.fastConfirm && !reasons.length;
  const now = f.now || Date.now();
  const words = card.legs
    .filter((l) => l.action !== "cancel" || card.kind === "cancel")
    .map((l) => (l.action === "cancel" ? `cancel ${l.side} ${l.quantity} ${l.symbol}` : l.action === "modify" ? `change order ${l.orderId}` : `${l.roleText} ${l.quantity} ${l.symbol}${l.type === "MARKET" ? " at market" : l.price ? ` at ${rs(l.price)}` : ""}`))
    .join("; ");
  return {
    type: "card",
    card: {
      id: newId(),
      tag: newTag(),
      ...card,
      exchange: EXCHANGE,
      product: PRODUCT,
      simulated,
      value: Math.round(value * 100) / 100,
      confirm: fast ? "fast" : "full",
      confirmWhy: reasons,
      confirmText: `I confirm${simulated ? " (SIMULATED)" : ""}: ${words}, NSE intraday (MIS).`,
      checks: [],
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + (s.cardSeconds || 60) * 1000).toISOString(),
      status: "waiting",
    },
  };
}

/** The parts of a card that must not change between showing it and sending it. */
function essence(/** @type {FinishCard} */ card) {
  // 6 Dec 2026 (the in-depth review): the stop that follows the fill is part of it — who places it (chat, or the Guardian when it
  // is Live) and where. A Guardian switched to Live between the card and the press used to leave chat placing a second stop.
  return JSON.stringify((card.legs || []).map((l) => [l.action, l.symbol, l.side, l.quantity, l.type, l.price, l.trigger, l.orderId || "", l.variety || "", l.role || "", l.stop ? `${l.stop.by}@${l.stop.trigger}` : ""]).concat([card.short ? "short" : ""]));
}

module.exports = { preparePlace, prepareModify, prepareCancel, prepareSquareOff, essence, onTick, misPositions, pendingMis, unrealised, DEFAULT_SETTINGS, PENDING, RG_TAG, EXCHANGE, PRODUCT, MAX_QTY };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../trading/readcache").CopyNetRow} CopyNetRow */
/** @typedef {import("./clock").ClockForOut} ClockForOut */
/** @typedef {import("./engine").SettingsOut} SettingsOut */
/** @typedef {import("./tools").NullableOut} NullableOut */
/** @typedef {NonNullable<ReturnType<typeof misPositions>>[number]} MisPosition */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof finish>>["card"]>} FinishCard */
/** @typedef {{ orderId: string, quantity: number, rest?: number, held?: number, price: number, stopTo?: number, at: number, status: string, filled: number, average?: number, message?: string, done?: string, moved?: boolean, n?: number, why?: string }} Half */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<typeof finish>>["card"]>["legs"]>[number] & { trying?: boolean, ok?: boolean, status?: string, filled?: number, average?: number, note?: string, error?: string, uncertain?: boolean, uncertainSince?: string, lostAnswer?: string, half?: Half, close: Half, withdrawn?: string, message?: string }} FinishCardLeg */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<typeof finish>>["card"]>["flags"]>[number]} FinishCardFlag */
/** @typedef {{ symbol: string, name: string, leverage?: number, marginPct?: number, how?: string }} Candidate */
/** @typedef {NonNullable<ReturnType<typeof finish>> & { about?: string, text: string, options?: string[], code: string, candidates?: Candidate[] }} FinishOut */
/** @typedef {{ s: string, n: string, t?: number, z: number, lev: number, marginPct?: number, fund?: boolean, tradable?: boolean, reason?: string, why?: string }} Entry */
/** @typedef {{ exchange: string, symbol: string, token?: number, product: string, quantity: number, overnight?: number, multiplier?: number, average: number, last: number, close?: number, pnl?: number, m2m?: number, realised?: number, unrealised?: number, buyQty?: number, buyPrice?: number, buyValue?: number, sellQty?: number, sellPrice?: number, sellValue?: number, dayBuyQty?: number, daySellQty?: number, simulated?: boolean }} Position */
/** @typedef {{ id: string, parentId?: null, exchangeId?: null, status: string, message?: string, variety?: string, exchange: string, symbol: string, token?: number, side: string, type: string, product: string, validity?: string, quantity: number, pending?: number, filled: number, cancelled?: number, price: number | null, trigger: number | null, average?: number, tag: string, placedAt?: string | null, exchangeAt?: null, placedBy?: string, uncertain?: boolean, simulated?: boolean }} Order */
/** @typedef {{ symbol: string, side: string, purpose: string, quantity_mode: string, quantity_value: number, order_type: string | null, price: number | null, trigger_price: number | null, iceberg_legs: number | null, stop_loss_trigger: number | null, inferred_fields: string[] }} Call */
/** @typedef {{ positions: Position[], orders: Order[], clock: ClockForOut, settings: SettingsOut, mode: string, rgLive: boolean, rgUnmanaged?: boolean, usualValue: number, now: number, resolved?: Resolved, quote?: Quote | null, entries?: Map<string, Entry> }} Shape */
/** @typedef {{ ok: boolean, entry: Entry, mis?: Mis, code?: string, message?: string }} Resolved */
/** @typedef {{ day: string, stale: boolean, tooOld?: boolean, age?: number, count?: number }} Mis */
/** @typedef {{ token?: number, last: number, prevClose?: number, change?: number, changePct?: number, open?: number, high?: number, low?: number, volume?: number, avgPrice?: number, buyQty?: number, sellQty?: number, upperCircuit: number, lowerCircuit: number, time?: string, oi?: number | null, oiHigh?: null, oiLow?: null, depth?: { b: number[][], a: number[][] }, asOf?: string }} Quote */
/** @typedef {{ order_id: string, new_price: number | null, new_trigger_price: number | null, new_quantity: number | null, new_order_type: NullableOut | null }} Call2 */
/** @typedef {{ scope: string, symbol: string | null, percent: number | null, order_type: string | null, price: number | null }} Call3 */
/** @typedef {{ kind: string, legs: Leg[], short: boolean, flags: { level: string, text: string }[], notes: string[], defaults: string[], inferred: string[], leverage?: number, title: string, scope?: string, opens?: boolean }} Card */
/** @typedef {{ n: number, action: string, exchange: string, product: string, symbol: string, name?: string, side: string, role: string, roleText: string, quantity: number, how?: string, type: string, price: number | null, trigger: number | null, variety: string, iceberg?: { legs: number, legQty: number } | null, last?: number | null, value: number, position?: number, stop?: { trigger: number, by: string, text: string } | null, pnl?: number, orderId?: string, before?: Before, after?: Before, tag?: string, guard?: boolean }} Leg */
/** @typedef {{ type: string, quantity: number, price: number, trigger: number | null }} Before */
/** @typedef {{ provider?: string, model?: string, effort?: string, etfs?: boolean, entryType?: string, exitType?: string, fastConfirm?: boolean, fastMax: number, largeValue?: number, largeTimesUsual?: number, limitFarPct?: number, entryCutoffMin?: number, warnMin?: number, squareOffMin?: number, autoSquareOff?: boolean, paperCapital?: number, cardSeconds?: number, modelTimeoutSec?: number }} Settings */
