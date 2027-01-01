"use strict";
// Risk Guardian · the broker's and the exchanges' rules, in one place (docs/architecture/26-risk-guardian.md, section 3).
//
// As read from Zerodha's Kite Connect documentation and support pages, and NSE/SEBI circulars, on 5 December 2026.
// Rules change: when one does, it is changed HERE and nowhere else. Pure: no network.
//   · every API order is an algo order; the exchange rejects algo MARKET orders, so MARKET and SL-M need a price protection
//     (the trading service always sends one);
//   · SL-M is not allowed on NSE options (since 27 Sep 2021) and on anything at BSE; there a stop is an SL with a limit;
//   · an order may be changed 25 times, then it must be cancelled and placed again;
//   · 10 orders a second, 400 a minute, 5,000 a day, per client;
//   · a day order (a stop-loss included) dies at the close: only a GTT survives the night;
//   · a GTT is for CNC and NRML, not MIS; it places a LIMIT order; its trigger must be at least 0.25% from the last price.

const M = require("./math");
const L = require("./limits");

const AS_OF = "2026-12-05";
const MAX_MODS = 25;
const PER_SECOND = 10;
const PER_MINUTE = 400;
const PER_DAY = 5000;
const GTT_GAP_PCT = 0.25;
const TAG_RE = /^[A-Za-z0-9]{1,20}$/;

/** May a stop-loss MARKET order (SL-M) be used for this instrument? Where it may not, or is not confirmed, a limit stop is used. */
function slmAllowed(/** @type {string} */ exchange, /** @type {string} */ symbol) {
  if (exchange === "NSE") return true; // equity cash
  if (exchange === "NFO") return L.isFuture(symbol); // futures yes; index and stock options no
  return false; // BSE and BFO: discontinued. MCX, CDS: not confirmed from a primary source — the safer order is used
}

/** CNC and NRML positions can be carried overnight: their stop must be a GTT, because a day order dies at the close. */
const carries = (/** @type {string} */ product) => product === "CNC" || product === "NRML";

/**
 * The order that expresses a stop for a position.
 * @param pos - { exchange, symbol, quantity (signed) }
 * @param stop  the trigger price (already on the tick)
 * @param o - { tick, limitBufferPct = 0.5, optionBufferPct = 5, bufferTicks = 5, upperCircuit, lowerCircuit }
 * Returns { side, type: "SL-M" | "SL", trigger, price (the limit of an SL, else null), why }
 */
function stopOrder(/** @type {Pos} */ pos, /** @type {number} */ stop, /** @type {Shape} */ o = /** @type {Shape} */ ({})) {
  const tick = o.tick > 0 ? o.tick : 0.05;
  const side = pos.quantity > 0 ? "SELL" : "BUY";
  if (slmAllowed(pos.exchange, pos.symbol)) return { side, type: "SL-M", trigger: stop, price: null, why: "stop-loss market (with Zerodha's price protection)" };
  const option = L.kindOf(pos.exchange, pos.symbol) === "option";
  const pct = option ? (o.optionBufferPct > 0 ? o.optionBufferPct : 5) : o.limitBufferPct > 0 ? o.limitBufferPct : 0.5;
  const buffer = Math.max((stop * pct) / 100, (Number(o.bufferTicks) > 0 ? Number(o.bufferTicks) : 5) * tick);
  let price = side === "SELL" ? M.toTick(stop - buffer, tick, -1) : M.toTick(stop + buffer, tick, 1);
  if (side === "SELL" && M.num(o.lowerCircuit) && o.lowerCircuit > 0) price = Math.max(price, o.lowerCircuit);
  if (side === "BUY" && M.num(o.upperCircuit) && o.upperCircuit > 0) price = Math.min(price, o.upperCircuit);
  if (!(price > 0)) price = tick;
  return { side, type: "SL", trigger: stop, price, why: `stop-loss limit, ${pct}% beyond the trigger (${pos.exchange === "NSE" || pos.exchange === "NFO" ? "SL-M is not allowed on options" : `SL-M is not available at ${pos.exchange}`})` };
}

/**
 * A single-leg GTT that expresses a stop for a position that may be carried.
 * Returns { side, trigger, price, ok, why } — ok false when Zerodha's own rule would refuse it (too close to the last price)
 */
function gttOrder(/** @type {Pos} */ pos, /** @type {number} */ stop, /** @type {number} */ last, /** @type {GttOpts} */ o = /** @type {GttOpts} */ ({})) {
  const tick = o.tick > 0 ? o.tick : 0.05;
  const side = pos.quantity > 0 ? "SELL" : "BUY";
  const option = L.kindOf(pos.exchange, pos.symbol) === "option";
  const pct = option ? (o.optionBufferPct > 0 ? o.optionBufferPct : 5) : o.gttBufferPct > 0 ? o.gttBufferPct : 1;
  const buffer = Math.max((stop * pct) / 100, 5 * tick);
  const price = Math.max(tick, side === "SELL" ? M.toTick(stop - buffer, tick, -1) : M.toTick(stop + buffer, tick, 1));
  const gap = Math.abs(last - stop);
  const need = last < 50 ? Math.max(0.09, (last * GTT_GAP_PCT) / 100) : (last * GTT_GAP_PCT) / 100;
  const ok = last > 0 && gap >= need;
  return { side, trigger: stop, price, ok, why: ok ? `GTT: a limit order ${pct}% beyond the trigger when it is hit` : `Zerodha refuses a GTT whose trigger is within ${GTT_GAP_PCT}% of the last price` };
}

/**
 * A price grid that is valid whatever the instrument's real tick is, for when the tick could not be read from live quotes.
 * NSE sets a stock's tick by its price band and reviews it monthly, so the tick is not a constant; every tick in use
 * (0.01, 0.05, 0.10, 0.50, 1.00, 5.00) divides the grid chosen here, which is one band coarser than the band's own tick. A
 * stop that sits a few paise further out is a small price; a stop refused for being off the grid is not.
 */
function safeTick(/** @type {number} */ price) {
  if (!(price > 0) || price < 250) return 0.05;
  if (price < 1000) return 0.1;
  if (price < 5000) return 0.5;
  if (price < 10000) return 1;
  return 5;
}

/** A tag that marks every order of one position as the Risk Guardian's: letters and digits only, 20 at most. */
function tagFor(/** @type {string} */ key, /** @type {string} */ day) {
  let h = 2166136261;
  for (const ch of `${key}|${day}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `RG${h.toString(36).toUpperCase().padStart(7, "0")}`;
}
const isOurs = (/** @type {string} */ tag) => /^RG[0-9A-Z]{7}$/.test(String(tag || ""));

module.exports = { AS_OF, MAX_MODS, PER_SECOND, PER_MINUTE, PER_DAY, TAG_RE, slmAllowed, carries, safeTick, stopOrder, gttOrder, tagFor, isOurs };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<ReturnType<typeof stopOrder>>} StopOrderOut */
/** @typedef {NonNullable<ReturnType<typeof gttOrder>>} GttOrderOut */
/** @typedef {{ exchange: string, symbol: string, product: string, quantity: number }} Pos */
/** @typedef {{ tick: number, limitBufferPct: number, optionBufferPct: number, upperCircuit: number | null, lowerCircuit: number | null, bufferTicks?: number }} Shape */
/** @typedef {{ tick: number, gttBufferPct: number, optionBufferPct: number }} GttOpts */
