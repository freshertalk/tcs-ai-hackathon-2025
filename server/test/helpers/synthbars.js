"use strict";
const { surely } = require("./surely");
// Made-up 5-minute sessions for the level map's and the range forecast's tests. They check mechanics only: no accuracy
// figure from these prices means anything.

/**
 * @param {number} seed
 */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const gauss = (/** @type {(...args: any[]) => any} */ r) => {
  let u = 0;
  for (let i = 0; i < 6; i += 1) u += r();
  return (u - 3) / Math.sqrt(0.5);
};

/**
 * n weekday sessions of 75 five-minute bars from 9:15 IST.
 * @param volMode "flat": one volatility every day; "cluster": the day's volatility follows yesterday's (an AR(1) in logs)
 * @param sticky true: a move that would cross yesterday's high or low is turned back 6 times in 10
 * @param {number} n
 * @param {number} seed
 */
function bars5(n, seed, { volMode = "flat", sticky = false, start = "2025-11-03" } = /** @type {any} */ ({})) {
  const r = rng(seed);
  const out = [];
  let c = 500 + (seed % 50) * 7;
  const d = new Date(`${start}T00:00:00Z`);
  let made = 0;
  let lv = 0;
  let pdh = null;
  let pdl = null;
  while (made < n) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) {
      const t0 = Date.parse(`${d.toISOString().slice(0, 10)}T09:15:00+05:30`);
      if (volMode === "cluster") lv = 0.9 * lv + 0.35 * gauss(r);
      const sd = 0.0012 * Math.exp(lv);
      c *= 1 + gauss(r) * sd * 3; // the overnight gap
      let hi = -Infinity;
      let lo = Infinity;
      for (let k = 0; k < 75; k += 1) {
        const o = c;
        let nx = c * (1 + gauss(r) * sd);
        if (sticky && pdh && k >= 3) {
          if (o < pdh && nx >= pdh && r() < 0.6) nx = pdh * (1 - 0.0015 * (0.5 + r()));
          else if (o > surely(pdl) && nx <= surely(pdl) && r() < 0.6) nx = surely(pdl) * (1 + 0.0015 * (0.5 + r()));
          if (o > pdh && nx <= pdh && r() < 0.6) nx = pdh * (1 + 0.0015 * (0.5 + r()));
          else if (o < surely(pdl) && nx >= surely(pdl) && r() < 0.6) nx = surely(pdl) * (1 - 0.0015 * (0.5 + r()));
        }
        c = Math.max(1, nx);
        let h = Math.max(o, c) * (1 + Math.abs(gauss(r)) * sd * 0.3);
        let l = Math.min(o, c) * (1 - Math.abs(gauss(r)) * sd * 0.3);
        // a wick may tag the level the close was turned back from
        if (sticky && pdh && o < pdh && c < pdh && h > pdh * 0.9995) h = Math.max(h, pdh);
        if (sticky && pdl && o > pdl && c > pdl && l < pdl * 1.0005) l = Math.min(l, pdl);
        out.push({ t: t0 + k * 300000, o, h, l, c, v: 1000 + Math.round(r() * 500) });
        hi = Math.max(hi, h);
        lo = Math.min(lo, l);
      }
      pdh = hi;
      pdl = lo;
      made += 1;
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/**
 * n weekday DAILY bars (for the trend layer's tests). Every stock made with the same `start` shares one calendar.
 * @param drift "none": a random walk; "regime": the drift keeps one sign for about `hold` sessions, `size` usual moves a day
 * @param common the market's own daily moves (a list of n log returns) added to every stock, or null
 * @param jumpAt from this session on, the volatility is `jump` times larger (−1: never)
 * @param {number} n
 * @param {number} seed
 */
function days(n, seed, { drift = "none", hold = 150, size = 0.08, sd = 0.015, start = "2016-01-04", common = null, jumpAt = -1, jump = 3 } = {}) {
  const r = rng(seed);
  const out = [];
  let c = 300 + (seed % 70) * 11;
  let dir = r() < 0.5 ? 1 : -1;
  const d = new Date(`${start}T00:00:00Z`);
  while (out.length < n) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) {
      /** @type {number} */ const k = out.length;
      if (drift === "regime" && r() < 1 / hold) dir = -dir;
      const s = sd * (jumpAt >= 0 && k >= jumpAt ? jump : 1);
      const move = (drift === "regime" ? dir * size * s : 0) + gauss(r) * s + (common ? common[k] : 0);
      const o = c * (1 + gauss(r) * s * 0.2);
      c = Math.max(1, c * Math.exp(move));
      const h = Math.max(o, c) * (1 + Math.abs(gauss(r)) * s * 0.3);
      const l = Math.min(o, c) * (1 - Math.abs(gauss(r)) * s * 0.3);
      out.push({ date: d.toISOString().slice(0, 10), o, h, l, c, v: 100000 + Math.round(r() * 50000) });
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

module.exports = { rng, gauss, bars5, days };
