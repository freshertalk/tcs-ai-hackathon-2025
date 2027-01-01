"use strict";
// Risk Guardian · one stock's own profile, measured from its own history (docs/architecture/26-risk-guardian.md, section 4).
//
// Pure. It answers three questions about ONE stock:
//   1. How deep is the deepest pullback a move that paid goes through before it is over?  → the noise band, in units of
//      its own ATR. It is the maximum adverse excursion of the whole move, one figure a move — not every small dip: a
//      trade has to live through ALL the dips of a move, so a band outside "80% of the dips" is hit long before the move
//      ends, while a band outside "the deepest dip of 80% of the moves" lets four moves in five run to their end.
//   2. How far does it usually move in one bar at this time of day, on this weekday?  → the expected move
//   3. How loud has it been lately compared with its own last 20 sessions?  → the volatility regime
// Nothing here is a forecast and nothing is tuned: these are counts and percentiles of what the stock has done.

const M = require("./math");

const VERSION = "rg-profile-2";
const QS = [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95];
// Used only for a stock with no history of its own, and always shown as "default profile". Deliberately on the wide side:
// a stop that is a little too far costs a little; a stop inside the noise costs the whole trade, again and again.
// (About three ATRs at the 80th percentile: what the measurement gives on many kinds of path, and what traders have long
// used by rule of thumb. A stock with history of its own never uses this row.)
const DEFAULT_NOISE = [2, 2.3, 2.7, 3, 3.3, 3.7, 4.2, 5];
const BUCKET_MIN = 30; // time-of-day buckets of 30 minutes from 9:15
const BUCKETS = 13;

/** ATR over many sessions of intraday bars without the overnight gap: the first bar of a day counts only its own range. */
function sessionAtr(/** @type {Bar[]} */ bars, /** @type {number} */ n = 14) {
  const out = new Array(bars.length).fill(null);
  let a = null;
  let seen = 0;
  let acc = 0;
  for (let i = 0; i < bars.length; i++) {
    const first = i === 0 || M.istDay(bars[i].t) !== M.istDay(bars[i - 1].t);
    const tr = first ? bars[i].h - bars[i].l : Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - bars[i - 1].c), Math.abs(bars[i].l - bars[i - 1].c));
    seen += 1;
    if (seen <= n) {
      acc += tr;
      a = acc / seen;
      if (seen === n) out[i] = a;
    } else {
      a = (Number(a) * (n - 1) + tr) / n;
      out[i] = a;
    }
  }
  return out;
}

/**
 * The pullbacks inside finished legs, each as a multiple of the ATR when the leg's running extreme was made.
 * A "leg" is a swing of at least `legAtr` ATRs (a move that paid); a pullback is the deepest dip between two new highs of
 * an up-leg (the mirror for a down-leg). By construction none of them ended the move: that is what "normal" means here.
 * @param bars  bars of one stretch that swings may cross (one session intraday, or the whole daily series)
 * @param atr   ATR per bar of that stretch (same length)
 */
function pullbacks(/** @type {Bar[]} */ bars, /** @type {(number | null)[]} */ atr, /** @type {{ legAtr?: number, minDepth?: number }} */ { legAtr = 3, minDepth = 0.1 } = {}) {
  /** @type {Out} */ const out = { up: [], down: [], deepUp: [], deepDown: [], legs: 0 };
  const pts = M.swings(bars, (i) => (atr[i] ? atr[i] * legAtr : null));
  for (let k = 1; k < pts.length; k++) {
    const from = pts[k - 1];
    const to = pts[k];
    if (to.open || to.i <= from.i) continue; // a leg still forming has not proved anything yet
    const up = from.kind === "low";
    out.legs += 1;
    let ext = up ? bars[from.i].h : bars[from.i].l;
    let extI = from.i;
    let worst = null;
    let deepest = 0;
    for (let i = from.i + 1; i <= to.i; i++) {
      const b = bars[i];
      const better = up ? b.h > ext : b.l < ext;
      if (better) {
        if (worst !== null) {
          // the bar that makes the new extreme may have dipped first: count its far side into the pullback it ends
          worst = up ? Math.min(worst, b.l) : Math.max(worst, b.h);
          const unit = atr[extI] || atr[i];
          const depth = Number(unit) > 0 ? Math.abs(ext - worst) / Number(unit) : null;
          if (depth !== null && depth >= minDepth) (up ? out.up : out.down).push(depth);
          if (depth !== null && depth > deepest) deepest = depth;
        }
        ext = up ? b.h : b.l;
        extI = i;
        worst = null;
      } else {
        const far = up ? b.l : b.h;
        worst = worst === null ? far : up ? Math.min(worst, far) : Math.max(worst, far);
      }
    }
    if (deepest >= minDepth) (up ? out.deepUp : out.deepDown).push(deepest); // the leg's own maximum adverse excursion
  }
  return out;
}

/**
 * The main move of one session in each direction, and the deepest pullback inside it. The up-move is the largest rise from
 * a low to a LATER high of the session; its pullback is the deepest fall from a running high on the way (the maximum adverse
 * excursion of somebody who rode the whole move), in ATRs at the high it fell from. The mirror for the down-move.
 * A move of less than `minAtr` ATRs is not a trend that paid, and teaches nothing.
 * Returns { up: depth | null, down: depth | null }
 */
function sessionMoves(/** @type {Bar[]} */ bars, /** @type {(number | null)[]} */ atr, /** @type {{ minAtr?: number, minDepth?: number }} */ { minAtr = 4, minDepth = 0.1 } = {}) {
  const one = (/** @type {boolean} */ up) => {
    let start = 0;
    let from = -1;
    let to = -1;
    let best = 0;
    for (let i = 1; i < bars.length; i++) {
      const gain = up ? bars[i].h - bars[start].l : bars[start].h - bars[i].l;
      if (gain > best) {
        best = gain;
        from = start;
        to = i;
      }
      if (up ? bars[i].l < bars[start].l : bars[i].h > bars[start].h) start = i;
    }
    if (from < 0) return null;
    const size = atr[to] || atr[from];
    if (!(Number(size) > 0) || best / Number(size) < minAtr) return null;
    let ext = up ? bars[from].h : bars[from].l;
    let extI = from;
    let deep = 0;
    for (let i = from + 1; i <= to; i++) {
      const b = bars[i];
      // a bar that makes the new extreme may have dipped first: its far side counts against the extreme before it
      const unit = atr[extI] || atr[i];
      if (Number(unit) > 0) deep = Math.max(deep, (up ? ext - b.l : b.h - ext) / Number(unit));
      if (up ? b.h > ext : b.l < ext) {
        ext = up ? b.h : b.l;
        extI = i;
      }
    }
    return deep >= minDepth ? deep : null;
  };
  return { up: one(true), down: one(false) };
}

const table = (/** @type {number[]} */ values) => ({ n: values.length, q: QS.map((p) => (values.length ? Math.round(Number(M.quantile(values, p)) * 1000) / 1000 : null)) });

/**
 * The profile of one stock on one timeframe.
 * @param bars     intraday bars (any whole-minute size that divides `minutes`), many sessions, oldest first; or daily bars with tf "day"
 * @param opts - { symbol, minutes = 5 | "day", legAtr, upTo (ms: use only bars before this moment — walk-forward) }
 */
function build(/** @type {Bar[]} */ bars, /** @type {{ symbol?: string, minutes?: number | string, legAtr?: number, moveAtr?: number, upTo?: number | null, minSessions?: number, minPullbacks?: number }} */ { symbol = "", minutes = 5, legAtr = 3, moveAtr = 4, upTo = null, minSessions = 20, minPullbacks = 30 } = {}) {
  const src = (bars || []).filter((b) => b && M.num(b.h) && M.num(b.l) && M.num(b.c) && b.h >= b.l && b.l > 0 && (upTo === null || b.t < upTo));
  const daily = minutes === "day";
  const tf = daily ? src : M.aggregate(src, /** @type {number} */ (minutes)).filter((b) => M.istMinute(b.t) >= M.OPEN_MIN);
  /** @type {Profile} */ const out = { v: VERSION, symbol, tf: daily ? "day" : minutes, asOf: tf.length ? tf[tf.length - 1].t : null, bars: tf.length, sessions: 0, noise: { up: table([]), down: table([]), all: table([]) }, ripple: table([]), tod: [], weekday: [1, 1, 1, 1, 1], trPct: null, trPct20: null, dayRange: { p50: null, p80: null }, legs: 0, quality: "none" };
  if (tf.length < 30) return out;

  // up/down: the deepest pullback of each move that paid (the band). ripple: every small dip (kept to be looked at; unused).
  /** @type {number[]} */ const up = [];
  /** @type {number[]} */ const down = [];
  /** @type {number[]} */ const ripple = [];
  if (daily) {
    const a = M.atrSeries(tf, 14);
    // daily bars: a move is a swing of at least `legAtr` daily ATRs, and its band is the swing's own deepest pullback
    const p = pullbacks(tf, a, { legAtr });
    up.push(...p.deepUp);
    down.push(...p.deepDown);
    ripple.push(...p.up, ...p.down);
    out.legs = p.legs;
    out.sessions = tf.length;
    const trp = tf.map((b, i) => (a[i] && b.c > 0 ? (a[i] / b.c) * 100 : null)).filter(M.num);
    out.trPct = trp.length ? Math.round(Number(M.quantile(trp, 0.5)) * 10000) / 10000 : null;
    out.trPct20 = trp.length ? Math.round(Number(M.quantile(trp.slice(-20), 0.5)) * 10000) / 10000 : null;
  } else {
    const a = sessionAtr(tf, 14);
    /** @type {number[][]} */ const days = [];
    let start = 0;
    for (let i = 1; i <= tf.length; i++) {
      if (i === tf.length || M.istDay(tf[i].t) !== M.istDay(tf[start].t)) {
        days.push([start, i]);
        start = i;
      }
    }
    const byBucket = Array.from({ length: BUCKETS }, () => /** @type {number[]} */ ([]));
    /** @type {number[]} */ const dayRanges = [];
    /** @type {number[]} */ const dayTr = []; // per session: the median true range of a bar, as % of price
    /** @type {number[][]} */ const wd = [[], [], [], [], []];
    for (const [lo, hi] of days) {
      if (hi - lo < 12) continue; // a broken or half-recorded session teaches nothing
      out.sessions += 1;
      const seg = tf.slice(lo, hi);
      const segAtr = a.slice(lo, hi);
      const mv = sessionMoves(seg, segAtr, { minAtr: moveAtr });
      if (mv.up !== null) up.push(mv.up);
      if (mv.down !== null) down.push(mv.down);
      const p = pullbacks(seg, segAtr, { legAtr });
      ripple.push(...p.up, ...p.down);
      out.legs += p.legs;
      /** @type {number[]} */ const trs = [];
      for (let i = 0; i < seg.length; i++) {
        const tr = i === 0 ? seg[i].h - seg[i].l : Math.max(seg[i].h - seg[i].l, Math.abs(seg[i].h - seg[i - 1].c), Math.abs(seg[i].l - seg[i - 1].c));
        const pct = (tr / seg[i].c) * 100;
        trs.push(pct);
        const bkt = Math.floor((M.istMinute(seg[i].t) - M.OPEN_MIN) / BUCKET_MIN);
        if (bkt >= 0 && bkt < BUCKETS) byBucket[bkt].push(pct);
      }
      dayTr.push(/** @type {number} */ (M.quantile(trs, 0.5)));
      const hiP = Math.max(...seg.map((b) => b.h));
      const loP = Math.min(...seg.map((b) => b.l));
      const rng = ((hiP - loP) / seg[0].o) * 100;
      dayRanges.push(rng);
      const dow = new Date(seg[0].t + M.IST_MS).getUTCDay(); // 1 = Monday
      if (dow >= 1 && dow <= 5) wd[dow - 1].push(rng);
    }
    out.tod = byBucket.map((v, b) => ({ b, n: v.length, tr50: v.length ? Math.round(Number(M.quantile(v, 0.5)) * 10000) / 10000 : null, tr80: v.length ? Math.round(Number(M.quantile(v, 0.8)) * 10000) / 10000 : null }));
    out.trPct = dayTr.length ? Math.round(Number(M.quantile(dayTr, 0.5)) * 10000) / 10000 : null;
    out.trPct20 = dayTr.length ? Math.round(Number(M.quantile(dayTr.slice(-20), 0.5)) * 10000) / 10000 : null;
    const mid = M.quantile(dayRanges, 0.5);
    out.dayRange = { p50: mid === null ? null : Math.round(mid * 1000) / 1000, p80: dayRanges.length ? Math.round(Number(M.quantile(dayRanges, 0.8)) * 1000) / 1000 : null };
    // a weekday's own factor only when it has been seen often enough; never more than a quarter either way
    out.weekday = wd.map((v) => (v.length >= 8 && Number(mid) > 0 ? Math.round(M.clamp(Number(M.quantile(v, 0.5)) / Number(mid), 0.8, 1.25) * 1000) / 1000 : 1));
  }
  out.noise = { up: table(up), down: table(down), all: table([...up, ...down]) };
  out.ripple = table(ripple);
  const n = up.length + down.length;
  out.quality = out.sessions >= minSessions && n >= minPullbacks ? "calibrated" : n >= 15 ? "thin" : "none";
  return out;
}

/**
 * The noise band of a profile at a percentile, in ATR units, for the side of the trade ("long" guards against pullbacks in an
 * up-move). A side with few samples of its own leans on both sides together; a stock with none uses the default, and says so.
 * Returns { q, source: "own" | "both sides" | "market" (borrowed from many stocks) | "default", n }
 */
function noiseAt(/** @type {Profile | null} */ profile, /** @type {string} */ side, /** @type {number} */ pct = 0.8) {
  const p = M.clamp(pct, QS[0], QS[QS.length - 1]);
  const pick = (/** @type {TableOut} */ t) => {
    if (!t || !t.n || !t.q || t.q.some((x) => !M.num(x))) return null;
    let k = 0;
    while (k < QS.length - 2 && QS[k + 1] < p) k++;
    const f = (p - QS[k]) / (QS[k + 1] - QS[k]);
    return Number(t.q[k]) + (Number(t.q[k + 1]) - Number(t.q[k])) * M.clamp(f, 0, 1);
  };
  const noise = profile && profile.noise;
  const own = noise && (side === "short" ? noise.down : noise.up);
  if (profile && profile.quality === "borrowed" && own && pick(own) !== null) return { q: pick(own), source: "market", n: own.n };
  if (own && own.n >= 40) return { q: pick(own), source: "own", n: own.n };
  if (noise && noise.all && noise.all.n >= 40) return { q: pick(noise.all), source: "both sides", n: noise.all.n };
  return { q: pick({ n: 1, q: DEFAULT_NOISE }), source: "default", n: noise && noise.all ? noise.all.n : 0 };
}

/** The usual one-bar move (% of price) at a moment of the day, with the weekday's factor: null when the profile cannot say. */
function usualMovePct(/** @type {Profile | null} */ profile, /** @type {number} */ t) {
  if (!profile || profile.tf === "day") return profile && M.num(profile.trPct) ? profile.trPct : null;
  const b = Math.floor((M.istMinute(t) - M.OPEN_MIN) / BUCKET_MIN);
  const row = profile.tod && profile.tod[b];
  const base = row && row.n >= 30 && M.num(row.tr50) ? row.tr50 : M.num(profile.trPct) ? profile.trPct : null;
  if (base === null) return null;
  const dow = new Date(t + M.IST_MS).getUTCDay();
  const f = dow >= 1 && dow <= 5 && profile.weekday ? profile.weekday[dow - 1] || 1 : 1;
  return base * f;
}

/**
 * A market-wide stand-in from many stocks' profiles (the median of each percentile): what a stock with no history borrows.
 * @returns {Profile | null}
 */
function blend(/** @type {Profile[]} */ profiles) {
  const good = (profiles || []).filter((p) => p && p.quality === "calibrated");
  if (good.length < 5) return null;
  const side = (/** @type {"up" | "down" | "all"} */ k) => ({ n: good.reduce((a, p) => a + p.noise[k].n, 0), q: QS.map((_, i) => Math.round(Number(M.quantile(/** @type {number[]} */ (good.map((p) => p.noise[k].q[i])), 0.5)) * 1000) / 1000) });
  return { v: VERSION, symbol: "*", tf: good[0].tf, asOf: Math.max(...good.map((p) => p.asOf || 0)), bars: 0, sessions: 0, noise: { up: side("up"), down: side("down"), all: side("all") }, tod: [], weekday: [1, 1, 1, 1, 1], trPct: null, trPct20: null, dayRange: { p50: null, p80: null }, legs: 0, quality: "borrowed", from: good.length };
}

module.exports = { VERSION, QS, DEFAULT_NOISE, BUCKETS, sessionAtr, pullbacks, sessionMoves, build, noiseAt, usualMovePct, blend };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<ReturnType<typeof noiseAt>>} NoiseAtOut */
/** @typedef {{ n: number, q: (number | null)[] }} TableOut */
/** @typedef {import("./math").Bar} Bar */
/** @typedef {{ v: string, symbol: string, tf: number | string, asOf: number | null, bars: number, sessions: number, noise: { up: TableOut, down: TableOut, all: TableOut }, ripple?: TableOut, tod: TodRow[], weekday: number[], trPct: number | null, trPct20: number | null, dayRange: { p50: number | null, p80: number | null }, legs: number, from?: number, quality: string }} Profile */
/** @typedef {{ b: number, n: number, tr50: number | null, tr80: number | null }} TodRow */
/** @typedef {{ up: TableOut, down: TableOut, all: TableOut }} Noise */
/** @typedef {{ up: number[], down: number[], deepUp: number[], deepDown: number[], legs: number }} Out */
