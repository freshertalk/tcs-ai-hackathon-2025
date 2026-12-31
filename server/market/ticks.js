"use strict";
// The price step an NSE stock trades in, by its price band (NSE's circular of 2025; revised monthly by the exchange). Since then a
// step of 5 paise is right only from 250 to 1,000 rupees: a trigger of 1,200.05 is not a price anyone can trade at. The
// instrument list's own step (market.tickOf) wins wherever it is at hand; this is for the arithmetic that has only a price.
function bandTick(/** @type {number} */ price) {
  const p = Number(price) || 0;
  if (p < 250) return 0.01;
  if (p < 1000) return 0.05;
  if (p < 5000) return 0.1;
  if (p < 10000) return 0.5;
  if (p < 20000) return 1;
  return 5;
}
/** A price put on its band's step (the nearest one), without floating dust. */
/**
 * @overload @param {number} x @returns {number}
 */
/**
 * @overload @param {unknown} x @returns {number | null}
 */
/** @param {unknown} x */
function onBand(x) {
  if (typeof x !== "number" || !Number.isFinite(x)) return null;
  const t = bandTick(x);
  return Math.round(Math.round(x / t) * t * 100) / 100;
}
/** The step of a price that may not be an NSE stock's: an index, a future and an option are quoted in 5 paise at any price. */
function stepOf(/** @type {number} */ price, /** @type {{ exchange?: string, index?: boolean }} */ { exchange = "NSE", index = false } = {}) {
  return index || !/^(NSE|BSE)$/i.test(exchange || "NSE") ? 0.05 : bandTick(price);
}
const onStep = /** @type {{ (x: number, what: What): number, (x: unknown, what: What): number | null }} */ ((/** @type {unknown} */ x, /** @type {What} */ what) => {
  if (typeof x !== "number" || !Number.isFinite(x)) return null;
  const t = stepOf(x, what);
  return Math.round(Math.round(x / t) * t * 100) / 100;
});
module.exports = { bandTick, onBand, stepOf, onStep };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ side?: string, avg?: number, entryAt?: number, symbol?: string, qty?: number, product?: string, index?: boolean, exchange?: string, quantity?: number, average?: number, pnl?: number, m2m?: number, multiplier?: number, last?: number }} What */
