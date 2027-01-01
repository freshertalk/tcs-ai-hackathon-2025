"use strict";
// Made-up DAILY bars for the tests of the ten at 8 AM (inplay.js, morningten.js): a stock whose volatility comes in bursts,
// whose next open-to-close follows where it closed in the day's range, or follows its last hour — each on request, so that
// a test can plant exactly one effect and check that the bench finds that one and no other. Mechanics only: nothing here
// says anything about real prices.

const { rng, gauss } = require("./synthbars");

/**
 * Weekday dates from `start`, oldest first.
 * @param {number} n
 */
function weekdays(n, start = "2021-01-04") {
  const out = [];
  const d = new Date(`${start}T00:00:00Z`);
  while (out.length < n) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/**
 * One stock.
 * @param mode "none" | "vol" (volatility in bursts) | "dir" (the next open-to-close follows the close's place in
the range) | "shape" (it follows the last hour's move, which only the 5-minute shape knows)
 * @returns {days} : [{ date, o, h, l, c, v }], shapes: Map(date → [lastHour, vwap, late, first, eff]) }
 * @param {number} n
 * @param {number} seed
 */
function stock(n, seed, { mode = "none", base = null, price = null, volume = 2e6, shapesFor = 260, start = "2021-01-04" } = /** @type {any} */ ({})) {
  const r = rng(seed);
  const b = base === null ? 0.008 + 0.012 * r() : base;
  let c = price === null ? 200 + 800 * r() : price;
  let burst = 0;
  let clv = 0;
  let lastHour = 0;
  const days = [];
  const shapes = new Map();
  const dates = weekdays(n, start);
  for (let i = 0; i < n; i += 1) {
    if (mode === "vol") burst = burst ? (r() < 0.25 ? 0 : 1) : r() < 0.06 ? 1 : 0;
    const vol = b * (burst ? 3 : 1);
    const o = c * Math.exp(gauss(r) * vol * 0.3);
    let oc = gauss(r) * vol;
    if (mode === "dir") oc += 0.35 * vol * clv;
    if (mode === "shape") oc += 0.5 * vol * lastHour;
    const cl = o * Math.exp(oc);
    const h = Math.max(o, cl) * Math.exp(Math.abs(gauss(r)) * vol * 0.5);
    const l = Math.min(o, cl) * Math.exp(-Math.abs(gauss(r)) * vol * 0.5);
    days.push({ date: dates[i], o, h, l, c: cl, v: Math.round(volume * (burst ? 2.5 : 1) * (0.7 + 0.6 * r())) });
    clv = h > l ? (2 * cl - h - l) / (h - l) : 0;
    lastHour = gauss(r);
    if (mode === "shape" && i >= n - shapesFor) shapes.set(dates[i], [lastHour * vol, 0.2 * gauss(r) * vol, 0.16 + 0.05 * r(), 0.4 + 0.3 * r(), r()]);
    c = cl;
  }
  return { days, shapes };
}

module.exports = { weekdays, stock };
