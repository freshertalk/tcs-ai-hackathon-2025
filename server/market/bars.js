"use strict";
// Are the candles right? (1 January 2027)
//
// Every level, plan, forecast and record here is worked out from Zerodha's candles, and they all enter at one door
// (market/kite.js). One candle with an impossible high used to go through: a ₹1,220 stock with one ₹12,212 print got a day's
// range from minus ₹1,210 to ₹3,649. So:
//   tidy     a candle's high is at least its open and close, its low at most; one candle a time, in the order of time
//   stripped of what cannot have traded: on NSE no share may move more than a fifth in a day, so a wick that stands a fifth
//            beyond its own candle AND both neighbours of that session is a bad print, and so is a lone candle that far away
//   compare  the candles built here from the live prices, set against Zerodha's own once those are read: how right the live data is
// A wide but possible candle is never touched: it may be what a stop really met.
//
// Pure: no I/O, no clock.

const WILD = 1.2; // a fifth: NSE's widest daily price band
const OFF = 0.0005; // a live candle's price may differ from Zerodha's by 0.05% before it is counted as off
const OFF_VOLUME = 0.1;

const dayOf = (/** @type {string | number} */ t) => (typeof t === "string" ? t.slice(0, 10) : Math.floor((t + 19800000) / 86400000));

/**
 * One candle a time, oldest first, each with a high and a low that hold its open and close. The same list when nothing is wrong.
 * @template {Candle} T
 * @param {T[]} rows
 * @returns {{ rows: T[], fixed: number }}
 */
function tidy(rows) {
  let fixed = 0;
  let out = rows;
  for (let i = 1; i < rows.length; i += 1) {
    if (rows[i].t > rows[i - 1].t) continue;
    out = [...new Map(rows.map((b) => [b.t, b])).values()].sort((a, b) => (a.t < b.t ? -1 : 1)); // the later word on a time stands
    fixed += 1;
    break;
  }
  for (const b of out) {
    const h = Math.max(b.o, b.h, b.l, b.c);
    const l = Math.min(b.o, b.h, b.l, b.c);
    if (h === b.h && l === b.l) continue;
    b.h = h;
    b.l = l;
    fixed += 1;
  }
  return { rows: out, fixed };
}

/**
 * Intraday candles of a share or an index without the prints that cannot have traded. Not for options and futures: an option does
 * move that far. The candle still forming (the last) has no later neighbour and is judged by its own body and the one before.
 * @template {Candle} T
 * @param {T[]} rows - tidy, oldest first
 * @returns {{ rows: T[], fixed: number }}
 */
function possible(rows) {
  let fixed = 0;
  /** @type {Set<number>} */ const gone = new Set();
  for (let i = 0; i < rows.length; i += 1) {
    const b = rows[i];
    const top = Math.max(b.o, b.c);
    const low = Math.min(b.o, b.c);
    const p = i && !gone.has(i - 1) && dayOf(rows[i - 1].t) === dayOf(b.t) ? rows[i - 1] : null;
    const n = i + 1 < rows.length && dayOf(rows[i + 1].t) === dayOf(b.t) ? rows[i + 1] : null;
    if (p && n && Math.max(p.c, n.o) < Math.min(p.c, n.o) * 1.05 && (low > Math.max(p.c, n.o) * WILD || top * WILD < Math.min(p.c, n.o))) {
      gone.add(i);
      continue;
    }
    if (b.h <= top * WILD && b.l * WILD >= low) continue;
    const hi = Math.max(top, p ? p.c : 0, n ? n.o : 0);
    const lo = Math.min(low, p ? p.c : Infinity, n ? n.o : Infinity);
    if (b.h > hi * WILD) {
      b.h = hi;
      fixed += 1;
    }
    if (b.l * WILD < lo) {
      b.l = lo;
      fixed += 1;
    }
  }
  return gone.size ? { rows: rows.filter((_, i) => !gone.has(i)), fixed: fixed + gone.size } : { rows, fixed };
}

/**
 * Candles built from the live prices against Zerodha's own of the same times: how many were compared, and how many were off by
 * more than 0.05% in the close, the high or the low, or by more than a tenth in volume.
 * @param {{ t: number, h: number, l: number, c: number, v?: number | null }[]} own
 * @param {{ t: string | number, h: number, l: number, c: number, v?: number | null }[]} theirs
 */
function compare(own, theirs) {
  const at = new Map(theirs.map((b) => [typeof b.t === "number" ? b.t : Date.parse(String(b.t).replace(/([+-]\d\d)(\d\d)$/, "$1:$2")), b]));
  const out = { n: 0, close: 0, high: 0, low: 0, volume: 0, missing: 0 };
  const off = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) > b * OFF;
  for (const b of own) {
    const z = at.get(b.t);
    if (!z) {
      out.missing += 1;
      continue;
    }
    out.n += 1;
    if (off(b.c, z.c)) out.close += 1;
    if (off(b.h, z.h)) out.high += 1;
    if (off(b.l, z.l)) out.low += 1;
    if (z.v && Math.abs((b.v || 0) - z.v) > z.v * OFF_VOLUME) out.volume += 1;
  }
  return out;
}

/**
 * Stored 5-minute candles against the same days' own daily candles: a day whose high or low differs by more than 0.3% and
 * 0.05 rupees, or that holds under three quarters of the day's volume, has a hole or a wrong print in it.
 * @param {{ t: number, h: number, l: number, c: number, v?: number | null }[]} bars - oldest first
 * @param {{ t: string, h: number, l: number, c: number, v?: number | null }[]} days - daily candles, oldest first
 * @param {{ from?: string, to?: string }} [range] - the first and the last day looked at
 */
function againstDays(bars, days, { from = "", to = "9999" } = {}) {
  const own = new Map(days.filter((d) => d.t >= from && d.t <= to).map((d) => [d.t, { d, h: -Infinity, l: Infinity, c: 0, v: 0, n: 0 }]));
  for (let i = bars.length - 1; i >= 0; i -= 1) {
    const b = bars[i];
    const date = new Date(b.t + 19800000).toISOString().slice(0, 10);
    if (date < from) break;
    const x = own.get(date);
    if (!x) continue;
    if (!x.n) x.c = b.c;
    x.h = Math.max(x.h, b.h);
    x.l = Math.min(x.l, b.l);
    x.v += b.v || 0;
    x.n += 1;
  }
  const far = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) > Math.max(0.05, b * 0.003);
  const seen = [...own].filter(([, x]) => x.n > 0);
  // the day's close is the average of its last half hour, the last candle's the last trade: they are not compared
  const off = seen.filter(([, x]) => far(x.h, x.d.h) || far(x.l, x.d.l) || (x.d.v && x.v < x.d.v * 0.75)).map(([date]) => date);
  return { days: seen.length, off };
}

module.exports = { tidy, possible, compare, againstDays, WILD };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ t: string | number, o: number, h: number, l: number, c: number }} Candle */
