"use strict";
// Risk Guardian · what the trail may know at one moment (docs/architecture/26-risk-guardian.md, section 5).
//
// A "frame" is every series the trail reads, worked out once over a run of bars; `at(frame, i)` is the view at bar i and
// uses NOTHING after bar i. The live engine and the replay harness read the very same view, so what is tested is what runs.
// Pure: no clock, no network.

const M = require("./math");
const P = require("./profile");

const HIGHER = 3; // the next higher timeframe: three bars of this one (5 min → 15 min)
const OR_MIN = 15; // the opening range: the first 15 minutes

/**
 * @param bars  bars of ONE timeframe, oldest first, any number of sessions (intraday), or daily bars with opts.daily
 * @param opts - { minutes (bar size), daily: false, profile, prior: { h, l, c } (the session before the first bar, when known) }
 */
function build(/** @type {AggregateRow[]} */ bars, /** @type {{ minutes?: number, daily?: boolean, profile?: Profile | null, prior?: null }} */ { minutes = 5, daily = false, profile = null, prior = null } = {}) {
  const n = bars.length;
  /** @type {Shape2} */ const f = { bars, n, minutes, daily, profile, atr: [], atrH: new Array(n).fill(null), vwap: new Array(n).fill(null), adx: [], rsi: [], hist: [], st: [], day: new Array(n).fill(0), days: [], _fade: new Map(), _lev: new Map() };
  if (!n) return f;
  f.atr = daily ? M.atrSeries(bars, 14) : P.sessionAtr(bars, 14);
  // before 14 bars exist the average range of what there is stands in (a first session must not run blind)
  let acc = 0;
  for (let i = 0; i < n && f.atr[i] === null; i++) {
    acc += bars[i].h - bars[i].l;
    f.atr[i] = acc / (i + 1);
  }
  const closes = bars.map((b) => b.c);
  f.adx = M.adxSeries(bars, 14);
  f.rsi = M.rsiSeries(closes, 14);
  f.hist = M.macdHist(closes);
  f.st = M.supertrend(bars, 10, 3);

  // sessions
  let start = 0;
  for (let i = 1; i <= n; i++) {
    if (i === n || (daily ? false : M.istDay(bars[i].t) !== M.istDay(bars[start].t))) {
      f.days.push({ lo: start, hi: i, day: M.istDay(bars[start].t) });
      start = i;
    }
  }
  if (daily) f.days = [{ lo: 0, hi: n, day: M.istDay(bars[0].t) }];
  f.days.forEach((/** @type {{ lo: number, hi: number, day: string }} */ d, /** @type {number} */ k) => {
    let pv = 0;
    let v = 0;
    let hi = -Infinity;
    let lo = Infinity;
    d.orHi = null;
    d.orLo = null;
    d.orEnd = d.lo;
    for (let i = d.lo; i < d.hi; i++) {
      f.day[i] = k;
      const b = bars[i];
      const vol = M.num(b.v) ? b.v : 0;
      pv += ((b.h + b.l + b.c) / 3) * vol;
      v += vol;
      f.vwap[i] = v > 0 ? pv / v : null;
      hi = Math.max(hi, b.h);
      lo = Math.min(lo, b.l);
      if (!daily && M.istMinute(b.t) < M.OPEN_MIN + OR_MIN) {
        d.orHi = d.orHi === null ? b.h : Math.max(d.orHi, b.h);
        d.orLo = d.orLo === null ? b.l : Math.min(d.orLo, b.l);
        d.orEnd = i + 1; // known from the bar after the range closes
      }
    }
    d.h = hi;
    d.l = lo;
    d.c = bars[d.hi - 1].c;
    const before = k > 0 ? f.days[k - 1] : null;
    d.prior = before ? { h: before.h, l: before.l, c: before.c } : prior;
    // the turning points of this stretch, each usable only from the bar that confirmed it
    const seg = bars.slice(d.lo, d.hi);
    d.swings = M.swings(seg, (j) => f.atr[d.lo + j] || null).filter((/** @type {Shape} */ p) => !p.open).map((/** @type {Shape} */ p) => ({ i: d.lo + p.i, seen: d.lo + p.seen, price: p.price, kind: p.kind }));
  });

  // the higher timeframe's ATR, as it stood at the last FINISHED higher bar (a forming bar would look ahead in a replay)
  if (!daily) {
    /** @type {Bar2[]} */ const hb = [];
    /** @type {number[]} */ const endOf = []; // index in `bars` of the last bar of each higher bar
    for (const d of f.days) {
      for (let i = d.lo; i < d.hi; i += HIGHER) {
        const seg = bars.slice(i, Math.min(i + HIGHER, d.hi));
        hb.push({ t: seg[0].t, o: seg[0].o, h: Math.max(...seg.map((b) => b.h)), l: Math.min(...seg.map((b) => b.l)), c: seg[seg.length - 1].c, v: 0 });
        endOf.push(i + seg.length - 1);
      }
    }
    const ah = P.sessionAtr(hb, 14);
    let k = -1;
    let last = null;
    for (let i = 0; i < n; i++) {
      while (k + 1 < hb.length && endOf[k + 1] < i) {
        k += 1;
        if (ah[k] !== null) last = ah[k];
      }
      f.atrH[i] = last;
    }
  }
  return f;
}

/** Signs that the move is tiring, for the side of the trade. Two signs, or a reversal bar at a key level, switch it on. */
function fading(/** @type {Shape2} */ f, /** @type {number} */ i, /** @type {string} */ side) {
  const key = `${i}:${side}`;
  if (f._fade.has(key)) return f._fade.get(key);
  const long = side !== "short";
  const b = f.bars;
  /** @type {string[]} */ const why = [];
  let strong = false;
  const d = f.days[f.day[i]];
  const unit = f.atr[i] || 0;
  // 1. trend strength falling
  if (i >= 3 && M.num(f.adx[i]) && M.num(f.adx[i - 3]) && f.adx[i] <= f.adx[i - 3] - 2 && f.adx[i] < f.adx[i - 1]) why.push("ADX falling");
  // 2. volume drying up (three bars against the ten before them, inside this session)
  if (i - d.lo >= 13) {
    const v = (/** @type {number} */ a, /** @type {number} */ z) => M.mean(b.slice(a, z).map((/** @type {Bar} */ x) => (M.num(x.v) ? x.v : 0)));
    const recent = v(i - 2, i + 1);
    const base = v(i - 12, i - 2);
    if (base > 0 && recent < 0.6 * base) why.push("volume shrinking");
  }
  // 3. the last swing extreme was made on weaker momentum than the one before (RSI or MACD divergence)
  const mine = d.swings.filter((/** @type {Shape} */ p) => p.seen <= i && p.kind === (long ? "high" : "low"));
  if (mine.length >= 2) {
    const a = mine[mine.length - 2];
    const z = mine[mine.length - 1];
    const further = long ? z.price > a.price : z.price < a.price;
    if (further && M.num(f.rsi[a.i]) && M.num(f.rsi[z.i]) && (long ? f.rsi[z.i] < f.rsi[a.i] - 3 : f.rsi[z.i] > f.rsi[a.i] + 3)) why.push("RSI divergence");
    else if (further && M.num(f.hist[a.i]) && M.num(f.hist[z.i]) && (long ? f.hist[z.i] < f.hist[a.i] && f.hist[a.i] > 0 : f.hist[z.i] > f.hist[a.i] && f.hist[a.i] < 0)) why.push("MACD divergence");
  }
  // 4. price pressing on a major level that stands in its way
  const ahead = levels(f, i, long ? "short" : "long").filter((/** @type {{ price: number, name: string, major: boolean }} */ l) => l.major);
  const wall = unit > 0 ? ahead.find((/** @type {{ price: number, name: string, major: boolean }} */ l) => Math.abs(l.price - b[i].c) <= 0.35 * unit || (long ? b[i].h >= l.price && b[i].c < l.price : b[i].l <= l.price && b[i].c > l.price)) : null;
  if (wall) why.push(`at ${wall.name}`);
  // 5. a reversal bar: a long wick against the trade, closing in the far third of the bar
  const rng = b[i].h - b[i].l;
  if (rng > 0 && unit > 0 && rng >= 0.8 * unit) {
    const body = Math.abs(b[i].c - b[i].o);
    const wick = long ? b[i].h - Math.max(b[i].c, b[i].o) : Math.min(b[i].c, b[i].o) - b[i].l;
    const closeAt = long ? (b[i].c - b[i].l) / rng : (b[i].h - b[i].c) / rng;
    const engulf = i > d.lo && (long ? b[i].c < b[i].o && b[i - 1].c > b[i - 1].o && b[i].c < b[i - 1].o && b[i].o >= b[i - 1].c : b[i].c > b[i].o && b[i - 1].c < b[i - 1].o && b[i].c > b[i - 1].o && b[i].o <= b[i - 1].c);
    if ((wick >= 2 * Math.max(body, rng * 0.1) && closeAt <= 0.34) || engulf) {
      why.push("reversal bar");
      const atExtreme = long ? b[i].h >= Math.max(...b.slice(d.lo, i + 1).map((/** @type {Bar} */ x) => x.h)) : b[i].l <= Math.min(...b.slice(d.lo, i + 1).map((/** @type {Bar} */ x) => x.l));
      if (wall || atExtreme) strong = true;
    }
  }
  const out = { on: strong || why.length >= 2, why };
  f._fade.set(key, out);
  return out;
}

/**
 * The real levels on the protective side of a trade at bar i: supports for a long, resistances for a short.
 * Returns [{ price, name, major }] — only levels on the far side of the last price
 */
function levels(/** @type {Shape2} */ f, /** @type {number} */ i, /** @type {string} */ side) {
  const long = side !== "short";
  const memo = `${i}:${long ? "l" : "s"}`;
  if (f._lev.has(memo)) return f._lev.get(memo);
  const b = f.bars;
  const d = f.days[f.day[i]];
  const last = b[i].c;
  /** @type {{ price: number, name: string, major: boolean }[]} */ const out = [];
  const add = (/** @type {number} */ price, /** @type {string} */ name, /** @type {boolean} */ major = false) => {
    if (!M.num(price) || price <= 0) return;
    if (long ? price < last : price > last) out.push({ price, name, major });
  };
  for (const p of d.swings.filter((/** @type {Shape} */ x) => x.seen <= i && x.kind === (long ? "low" : "high")).slice(-3)) add(p.price, long ? "swing low" : "swing high");
  if (!f.daily) add(f.vwap[i], "VWAP", true);
  const st = f.st[i];
  if (st && st.up === long) add(st.line, "Supertrend");
  if (d.prior) {
    add(long ? d.prior.l : d.prior.h, long ? "previous day's low" : "previous day's high", true);
    add(d.prior.c, "previous close", true);
  }
  if (!f.daily && d.orHi !== null && i >= d.orEnd) add(long ? d.orLo : d.orHi, long ? "opening-range low" : "opening-range high", true);
  // the day's own extreme, once it is at least six bars old (a fresh one is still being made)
  if (!f.daily) {
    let ext = null;
    let at = -1;
    for (let j = d.lo; j <= i; j++) {
      const v = long ? b[j].l : b[j].h;
      if (ext === null || (long ? v < ext : v > ext)) {
        ext = v;
        at = j;
      }
    }
    if (at >= 0 && i - at >= 6) add(ext, long ? "day's low" : "day's high", true);
  }
  f._lev.set(memo, out);
  return out;
}

/**
 * The view at bar i. `extra` carries what bars cannot tell: { tick, bid, ask, upperCircuit, lowerCircuit, costPerShare,
 * noise (profile.noiseAt), implied (₹ a bar, from options), minutesLeft, last (a live price newer than the bar), tightenAll }.
 */
function at(/** @type {Shape2} */ f, /** @type {number} */ i, /** @type {string} */ side, /** @type {Extra} */ extra = {}) {
  const b = f.bars[i];
  const last = M.num(extra.last) && extra.last > 0 ? extra.last : b.c;
  const atr = f.atr[i];
  const usualPct = P.usualMovePct(f.profile, b.t);
  const base = f.profile && M.num(f.profile.trPct20) && f.profile.trPct20 > 0 ? f.profile.trPct20 : null;
  return {
    t: b.t,
    high: Math.max(b.h, last),
    low: Math.min(b.l, last),
    atr,
    atrHigher: f.atrH[i],
    higherRatio: HIGHER,
    usualPct,
    regime: base && atr > 0 && last > 0 ? ((atr / last) * 100) / base : null,
    levels: levels(f, i, side),
    fading: fading(f, i, side),
    profile: f.profile,
    ...extra,
    last,
  };
}

module.exports = { build, at, levels, fading };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar2 */
/** @typedef {import("./math").AggregateRow} AggregateRow */
/** @typedef {import("./profile").TableOut} TableOut */
/** @typedef {{ quality: string, sessions: number | null, asOf: number | null, pullbacks?: null, v?: string, symbol?: string, tf?: number, bars?: number, noise?: Noise, ripple?: TableOut, tod?: TodRow[], weekday?: number[], trPct?: number, trPct20?: number, dayRange?: { p50: number, p80: number }, legs?: number }} Profile */
/** @typedef {{ up: TableOut, down: TableOut, all: TableOut }} Noise */
/** @typedef {{ b: number, n: number, tr50: number, tr80: number }} TodRow */
/** @typedef {{ i: number, t?: number, price: number, kind: string, seen: number, open?: boolean }} Shape */
/** @typedef {{ bars: Bar[], n: number, minutes: number, daily: boolean, profile: Profile | null, atr: number[], atrH: (number | null)[], vwap: number[], adx: (number | null)[], rsi: (number | null)[], hist: number[], st: ({ line: number, up: boolean } | null)[], day: number[], days: Day[], _fade: Map<string, { on: boolean, why: string[] }>, _lev: Map<string, { price: number, name: string, major: boolean }[]> }} Shape2 */
/** @typedef {{ t: number, o: number, h: number, l: number, c: number, v: number, n?: number }} Bar */
/** @typedef {{ lo: number, hi: number, day: string, orHi: number, orLo: number, orEnd: number, h: number, l: number, c: number, prior: { h: number, l: number, c: number } | null, swings: Shape[] }} Day */
/** @typedef {{ last?: number, high?: number, low?: number, tick: number, bid: number, ask: number, upperCircuit?: number, lowerCircuit?: number, implied?: null, minutesLeft: number | null, profile?: Profile | null, costPerShare: number, fallbackPct?: number, tightenAll?: number | null }} Extra */
/** @typedef {NonNullable<ReturnType<typeof at>>} AtOut */
