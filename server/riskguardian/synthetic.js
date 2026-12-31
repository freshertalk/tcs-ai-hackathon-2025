"use strict";
// Risk Guardian · MADE-UP price bars, for tests and for proving that the machinery runs (docs/architecture/26-risk-guardian.md).
//
// Nothing produced here is market data and no figure worked out on it says anything about a real stock. It exists because
// the replay harness, the optimiser and the engine must be exercised without a broker and without the owner's records.
// The generator is deterministic: the same seed gives the same bars on every machine.

const M = require("./math");

const DAY = 24 * 3600 * 1000;
const FIRST = Date.parse("2026-06-01T03:45:00Z"); // Monday 9:15 AM IST

/**
 * Sessions of intraday bars with trending days, range days, pullbacks, an opening burst and a quiet middle.
 * @param o - { seed, days, minutes (bar size), price, volPct (one bar's usual move, % of price), trendShare (share of days that trend),
 *            gapPct (overnight gap size), tick, start (ms of the first session's 9:15) }
 * @returns bars { t, o, h, l, c, v } oldest first
 */
function sessions(/** @type {{ seed?: number, days?: number, minutes?: number, price?: number, volPct?: number, trendShare?: number, gapPct?: number, tick?: number, start?: number }} */ { seed = 7, days = 60, minutes = 5, price = 1000, volPct = 0.14, trendShare = 0.45, gapPct = 0.4, tick = 0.05, start = FIRST } = {}) {
  const rnd = M.rng(seed);
  const gauss = () => {
    let u = 0;
    for (let i = 0; i < 6; i++) u += rnd();
    return (u - 3) / Math.sqrt(0.5); // close enough to a bell curve, and repeatable
  };
  const perDay = Math.floor(375 / minutes);
  /** @type {Bar[]} */ const out = [];
  let px = price;
  let t0 = start;
  let made = 0;
  let loud = 1; // volatility clusters: a loud day tends to follow a loud day
  while (made < days) {
    const dow = new Date(t0 + M.IST_MS).getUTCDay();
    if (dow === 0 || dow === 6) {
      t0 += DAY;
      continue;
    }
    loud = M.clamp(0.7 * loud + 0.3 * (0.6 + rnd() * 0.9), 0.5, 1.8);
    const kind = rnd() < trendShare ? (rnd() < 0.5 ? 1 : -1) : 0;
    const drift = kind * volPct * (0.1 + rnd() * 0.12); // per bar, % of price
    px *= 1 + (gauss() * gapPct) / 100;
    let wave = 0;
    for (let i = 0; i < perDay; i++) {
      const pos = i / perDay;
      const shape = 1.6 - 1.9 * pos + 1.6 * pos * pos; // loud open, quiet lunch, busier close
      const sd = (volPct * loud * shape) / 100;
      // pullbacks: a slow wave against the drift every so often
      wave = 0.85 * wave + 0.15 * gauss();
      const r = drift / 100 + sd * (0.75 * gauss() + 0.45 * wave);
      const o = px;
      const c = Math.max(tick, o * (1 + r));
      const hi = Math.max(o, c) * (1 + Math.abs(gauss()) * sd * 0.45);
      const lo = Math.min(o, c) * (1 - Math.abs(gauss()) * sd * 0.45);
      const v = Math.round(20000 * shape * loud * (0.6 + rnd() * 0.8) * (1 + Math.abs(r) / (sd || 1e-6) / 3));
      out.push({ t: t0 + i * minutes * 60000, o: M.toTick(o, tick), h: M.toTick(Math.max(hi, o, c), tick, 1), l: M.toTick(Math.min(lo, o, c), tick, -1), c: M.toTick(c, tick), v });
      px = c;
    }
    made += 1;
    t0 += DAY;
  }
  return out;
}

/** One hand-drawn session from a list of closes (each bar's high/low a fixed step around it): for exact unit tests. */
function fromCloses(/** @type {number[]} */ closes, /** @type {{ minutes?: number, start?: number, wiggle?: number, volume?: number }} */ { minutes = 5, start = FIRST, wiggle = 0.5, volume = 10000 } = {}) {
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c;
    return { t: start + i * minutes * 60000, o, h: Math.max(o, c) + wiggle, l: Math.min(o, c) - wiggle, c, v: volume };
  });
}

module.exports = { sessions, fromCloses, FIRST };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
