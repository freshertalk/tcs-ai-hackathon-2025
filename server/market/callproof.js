"use strict";
// What the Desk's own live call is worth, measured again every evening (29 December 2026) — docs/architecture/48-one-clear-picture.md.
//
// The live call (market/intraday.js) is replayed bar by bar on the server's stored 5-minute bars of the NIFTY 100: each time it comes "in
// play" the trade goes in at the next bar's opening price, with the call's own stop and its own two targets (market/planner.js), out by 3:25 PM.
// Counted beside the odds of a trade with no edge (market/race.js), after charges and the slippage of market orders. A bar that holds both
// counts as the stop, and a bar that opened beyond the stop fills at its open (30 Dec 2026).
// Rebuilt from the bars alone: the market's tide and the ticks' speed are not in it, and the daily direction is the 20 and 50-day averages'.
//
// Pure: no clock, no network, no record, no order.

const { liveCall } = require("./intraday");
const I = require("./indicators");
const WALL = require("./wall");
const RACE = require("./race");
const COSTS = require("./costs");
const PLAN = require("./planner");
const { sortsOf } = require("./standing");

const IST = 5.5 * 3600000;
const NEED = 60; // earlier sessions a stock must have
const KEEP = 60; // sessions the figure is made of
const MIN_DAYS = 20; // fewer than this and the built-in figure stands
// 31 Dec 2026: does a higher score do better? A call comes in play from a score of 35 (45 at midday); one of 70 or more has most of the
// seven readings behind it. Each day's calls are kept in those two parts as well, and the record answers (market/standing.js sortsOf).
const STRONG = 70;
const SUMS = 10; // a day's sums: the six of `add`, then [strong calls, their net, the other calls, their net]
/** Measured on 100 stocks, 59 sessions to 24 December 2026, with the plan's own stop and targets: shown until the server has its own. */
const BUILT_IN = { sessions: 59, calls: 9915, hit1: 11, chance1: 9, hit2: 3, chance2: 3, net: -0.05, t: -1.34, own: false };
const { num } = require("../figures");
const iso = (/** @type {number} */ ms) => `${new Date(ms + IST).toISOString().slice(0, 19)}+0530`;
const minOf = (/** @type {number} */ ms) => Math.floor(((ms + IST) % 86400000) / 60000);

/** The days measured under another plan are not counted with this one's. */
const RULE = PLAN.VERSION;

/** One stock's averages and usual range before each session: worked out once. @param S market/levelmap.js sessionsOf */
function baseOf(/** @type {SRow[]} */ S) {
  let a = S.length ? S[0].c : 0;
  let b = a;
  const ema = S.map((d) => ((a += ((d.c - a) * 2) / 21), (b += ((d.c - b) * 2) / 51), [a, b]));
  return (/** @type {number} */ k) => {
    const p = S[k - 1];
    const [e20, e50] = ema[k - 1];
    let atr = 0;
    for (let i = k - 14; i < k; i += 1) atr += Math.max(S[i].h, S[i - 1].c) - Math.min(S[i].l, S[i - 1].c);
    let vol = 0;
    for (let i = k - 20; i < k; i += 1) vol += S[i].v || 0;
    return { atr: atr / 14, vol: vol / 20, dir: e20 > e50 && p.c > e20 ? "bullish" : e20 < e50 && p.c < e20 ? "bearish" : "neutral" };
  };
}

/** Every call of one stock in session k. Returns [{ min, side, hit: [t1, t2], odds: [%, %], net }] — net: % of the price after charges and slippage, aiming at target 1 */
function callsOf(/** @type {SRow[]} */ S, /** @type {number} */ k, /** @type {{ cost: (entry: number, exit: number, qty: number, long: boolean) => number, base?: (k: number) => { atr: number, vol: number, dir: string }, table?: number[][][], symbol?: string | null }} */ { cost, base = baseOf(S), table = RACE.TABLE, symbol = null } = /** @type {{ cost: (entry: number, exit: number, qty: number, long: boolean) => number }} */ ({})) {
  const d = S[k];
  const done = S[k - 1];
  if (k < NEED || !d || d.bars.length < 55 || Math.abs(Math.log(d.o / done.c)) > 0.12) return [];
  const { atr, vol, dir } = base(k);
  if (!(atr > 0)) return [];
  const as = (/** @type {Bar} */ b) => ({ t: iso(b.t), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v || 1 });
  const bars = d.bars.map(as);
  const prior = done.bars.map(as);
  const pivots = I.pivots(done);
  /** @type {Call[]} */ const out = [];
  let was = "";
  let pv = 0;
  let v = 0;
  let high = 0;
  let low = Infinity;
  for (let j = 1; j < d.bars.length - 1; j += 1) {
    const z = bars[j - 1];
    pv += ((z.h + z.l + z.c) / 3) * z.v;
    v += z.v;
    high = Math.max(high, z.h);
    low = Math.min(low, z.l);
    const min = minOf(d.bars[j].t);
    if (min < 570 || min > 885) continue;
    const nowMs = d.bars[j].t + 1000;
    const reach = WALL.reachOf(S, k, d.o, min, { date: d.date, high, low });
    const c = liveCall({ reach, bars: bars.slice(0, j), prior, quote: { last: z.c, open: d.o, high, low, prevClose: done.c, avgPrice: pv / v, volume: v, time: iso(nowMs) }, atr, done, pivots, nowMs, dailyDirection: dir, avgVolume: vol });
    const state = c.available ? c.state : "";
    if ((state === "long" || state === "short") && state !== was && c.plan && c.plan.targets.length) {
      const s = state === "long" ? 1 : -1;
      const { plan } = c;
      const entry = d.bars[j].o;
      const stop = /** @type {number} */ (c.plan.stop);
      const risk = (entry - stop) * s;
      const aims = [0, 1].map((x) => /** @type {number} */ ((plan.targets[x] || plan.targets[0]).price));
      if (risk > 0 && /** @type {number} */ (reach) > 0 && (aims[0] - entry) * s > 0) {
        const res = aims.map((target) => {
          let hit = 0;
          let px = entry;
          for (let i = j; i < d.bars.length && minOf(d.bars[i].t) < 925; i += 1) {
            const b = d.bars[i];
            px = b.c;
            if (s > 0 ? b.l <= stop : b.h >= stop) {
              px = s > 0 ? Math.min(b.o, stop) : Math.max(b.o, stop); // opened beyond it: filled at the open
              break;
            }
            if (s > 0 ? b.h >= target : b.l <= target) {
              px = target;
              hit = 1;
              break;
            }
          }
          const o = RACE.odds({ entry, stop, target }, /** @type {number} */ (reach), table);
          // the entry, the stop and the clock are market orders; the target is a limit
          // 1 Jan 2027: a stock that trades wider than the desk's own figure pays its own half spread (costs.js slipFor); the part above
          // that figure is counted here, the figure itself in trustOf, as before
          const wide = symbol ? Math.max(0, COSTS.slipFor(symbol, min) - COSTS.slipPct()) : 0;
          return { hit, odds: o ? o.exact : 0, px, slip: (COSTS.SLIP_PCT + wide) * (hit ? 1 : 2) };
        });
        const qty = Math.max(1, Math.floor(1e5 / entry));
        const { px, slip } = res[0];
        out.push({ min, side: state, strong: Math.abs(/** @type {number} */ (c.score)) >= STRONG, hit: res.map((x) => x.hit), odds: res.map((x) => x.odds), net: (((px - entry) * s * qty - cost(entry, px, qty, s > 0)) / (entry * qty)) * 100 - slip });
      }
    }
    was = /** @type {string} */ (state);
  }
  return out;
}

/**
 * Add calls to a day's sums: [calls, target 1 first, its odds, target 2 first, its odds, net, strong calls, their net, other calls, their net].
 * @param {number[] | undefined} day
 * @param {Call[]} calls
 */
function add(day, calls) {
  const d = Array.from({ length: SUMS }, (_, i) => (day && num(day[i]) ? day[i] : 0));
  for (const c of calls) [1, c.hit[0], c.odds[0], c.hit[1], c.odds[1], c.net, c.strong ? 1 : 0, c.strong ? c.net : 0, c.strong ? 0 : 1, c.strong ? 0 : c.net].forEach((x, i) => (d[i] += x));
  return d;
}

/**
 * Which sessions tonight's run should replay: the newest ones not counted yet, and those counted before a day's calls were kept in two
 * parts by score (they are replayed again, a few an evening, and replace what was kept). @param days - { date: sums }
 */
const missing = (/** @type {Record<string, number[]>} */ days, /** @type {string[]} */ dates, /** @type {number} */ limit) => dates.slice(-KEEP).filter((d) => !days[d] || days[d].length < SUMS).slice(-limit);

/** What the stronger-scored calls made against the others, a session at a time. @param list the days' sums */
const scoreOf = (/** @type {number[][]} */ list) => sortsOf(list.filter((d) => d.length >= SUMS).map((d) => ({ hi: { n: d[6], net: d[6] ? d[7] / d[6] : null }, lo: { n: d[8], net: d[8] ? d[9] / d[8] : null } })));

/** The average over its own error, the calls of one day counted as one (they share that day's market). @param rows - [[calls, …, net sum]] */
function tOf(/** @type {number[][]} */ rows) {
  const n = rows.reduce((a, d) => a + d[0], 0);
  const mean = rows.reduce((a, d) => a + d[5], 0) / n;
  const g = rows.length;
  const e = g > 1 ? Math.sqrt((rows.reduce((a, d) => a + (d[5] - mean * d[0]) ** 2, 0) * g) / (g - 1)) / n : 0;
  return e > 1e-12 ? Math.round((mean / e) * 100) / 100 : null;
}

/**
 * The figure the Desk shows, and the words its calls may use (market/standing.js): the shape of BUILT_IN.
 * The days are kept with the assumed slippage in them. Once the desk has measured its own (costs.js useSlip), the difference is taken
 * off here, on the same legs as above: both of a call that ended at its stop or on the clock, the entry alone of one at its target.
 * @returns {TrustOfResult}
 */
function trustOf(/** @type {Record<string, number[]>} */ days) {
  const more = COSTS.slipPct() - COSTS.SLIP_PCT;
  const kept = Object.keys(days || {}).sort().slice(-KEEP).map((d) => days[d]).filter((d) => Array.isArray(d) && d[0] > 0);
  const rows = kept.map((d) => (more ? [d[0], d[1], d[2], d[3], d[4], d[5] - more * (2 * d[0] - d[1])] : d));
  if (rows.length < MIN_DAYS) return BUILT_IN;
  const t = rows.reduce((a, d) => a.map((x, i) => x + d[i]), [0, 0, 0, 0, 0, 0]);
  const pct = (/** @type {number} */ i, /** @type {number} */ by = 100) => Math.round((t[i] / t[0]) * by);
  if (!t.every(num)) return BUILT_IN;
  // `score`: whether a higher score did better. The two parts carry the same slippage, so the difference needs no correction
  return { sessions: rows.length, calls: t[0], hit1: pct(1), chance1: pct(2, 1), hit2: pct(3), chance2: pct(4, 1), net: Math.round((t[5] / t[0]) * 100) / 100 || 0, t: tOf(rows), own: true, score: scoreOf(kept) };
}

module.exports = { RULE, STRONG, baseOf, callsOf, add, missing, scoreOf, trustOf, BUILT_IN, KEEP, MIN_DAYS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("./standing").SortsOfOut} SortsOfOut */
/** @typedef {{ date: string, wk: string, mo: string, bars: Bar[], o: number, h: number, l: number, c: number, v: number }} SRow */
/** @typedef {{ min: number, side: string, strong: boolean, hit: number[], odds: number[], net: number }} Call */
/** @typedef {{ sessions: number, calls: number, hit1: number, chance1: number, hit2: number, chance2: number, net: number, t: number | null, own: boolean, score?: SortsOfOut }} TrustOfResult */
