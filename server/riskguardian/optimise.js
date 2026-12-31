"use strict";
// Risk Guardian · the walk-forward optimiser and its judge (docs/architecture/26-risk-guardian.md, section 10).
//
// For one stock: the trail's dials are tuned on a window of past sessions and then run, untouched, on the sessions that
// follow; the window slides forward and the out-of-sample results are joined. Only those joined results are judged.
//   · the stock's profile (its noise band) is rebuilt for every window from bars BEFORE the test sessions — nothing looks ahead;
//   · the dials are ranked on net-of-charges expectancy, profit factor and capture ratio together — never on win rate;
//   · the baseline is a plain fixed-percentage trail on the very same entries, and it is given the same tuning (its
//     percentage is chosen walk-forward too), so the adaptive trail has to beat the BEST simple trail, not a weak one;
//   · a result is accepted only out of sample, on at least 100 trades, with a paired t of 2 or more, without a worse
//     profit factor or capture ratio, and without losing by more than noise in any market regime that has enough trades.
// A stock that does not pass keeps the default dials with its own measured profile, and the screen says so.

const M = require("./math");
const C = require("./context");
const P = require("./profile");
const T = require("./trail");
const R = require("./replay");

const VERSION = "rg-opt-2";
/** @type {Shape[]} */ const GRID = [];
for (const mult of [0.8, 1, 1.3, 1.6]) for (const pct of [0.8, 0.9]) for (const tightenTo of [0.5, 0.7]) for (const beAt of [1, 1.5]) GRID.push({ mult, pct, tightenTo, beAt });
const FIXED = [0.3, 0.5, 0.75, 1];
/** @type {Record<string, number>} */ const RULES = { minTrades: 100, minT: 2, regimeMin: 25, train: 120, test: 20 };

/** Rank by expectancy, profit factor and capture ratio together (the sum of the three ranks; expectancy breaks a tie). */
function best(/** @type {({ g: number | Shape, s: SummarizeOut })[]} */ rows) {
  const ok = rows.filter((r) => r.s.n > 0);
  if (!ok.length) return null;
  const rank = (/** @type {(r: { g: string | number | object, s: SummarizeOut }) => number} */ get) => {
    const order = [...ok].sort((a, b) => get(b) - get(a));
    return new Map(order.map((r, i) => [r, i]));
  };
  const a = rank((r) => r.s.avg);
  const b = rank((r) => (r.s.profitFactor === null ? -1 : r.s.profitFactor));
  const c = rank((r) => (r.s.capture === null ? -9 : r.s.capture));
  return [...ok].sort((x, y) => a.get(x) + b.get(x) + c.get(x) - (a.get(y) + b.get(y) + c.get(y)) || y.s.avg - x.s.avg)[0];
}

/** What kind of session it was, from its own bars and (when given) India VIX: the regimes a result must hold up in. */
function regimesOf(/** @type {Frame} */ frame, /** @type {{ vixByDay?: null }} */ { vixByDay = null } = {}) {
  /** @type {Map<string, string[]>} */ const out = new Map();
  /** @type {number[]} */ const ranges = [];
  /** @type {number[]} */ const vixes = [];
  frame.days.forEach((/** @type {Day} */ d) => {
    const o = frame.bars[d.lo].o;
    const range = d.h - d.l;
    const tags = [range > 0 && Math.abs(d.c - o) >= 0.5 * range ? "trending" : "range-bound"];
    const pct = (range / o) * 100;
    const usual = ranges.length >= 20 ? M.quantile(ranges.slice(-60), 0.5) : null;
    const vix = vixByDay && M.num(vixByDay[d.day]) ? vixByDay[d.day] : null;
    const vixUsual = vixes.length >= 20 ? M.quantile(vixes.slice(-60), 0.5) : null;
    if (vix !== null && vixUsual !== null) tags.push(vix >= vixUsual ? "high VIX" : "low VIX");
    else if (usual !== null) tags.push(pct >= usual ? "loud day (no VIX history)" : "quiet day (no VIX history)");
    ranges.push(pct);
    if (vix !== null) vixes.push(vix);
    out.set(d.day, tags);
  });
  return out;
}

/** The paired comparison of two result lists on the SAME entries: mean difference, its standard error and t. */
function paired(/** @type {ARow[]} */ a, /** @type {ARow[]} */ b) {
  const byKey = new Map(b.filter(Boolean).map((x) => [x.key, x]));
  /** @type {{ key: string, day: string, diff: number }[]} */ const d = [];
  for (const x of a.filter(Boolean)) {
    const y = byKey.get(x.key);
    if (y) d.push({ key: x.key, day: x.day, diff: x.net - y.net });
  }
  const n = d.length;
  if (!n) return { n: 0, mean: 0, se: null, t: null, rows: d };
  const mean = M.sum(d.map((x) => x.diff)) / n;
  const sd = n > 1 ? Math.sqrt(M.sum(d.map((x) => (x.diff - mean) ** 2)) / (n - 1)) : 0;
  const se = n > 1 ? sd / Math.sqrt(n) : null;
  return { n, mean: M.round2(mean), se: se === null ? null : M.round2(se), t: se > 0 ? Math.round((mean / se) * 100) / 100 : null, rows: d };
}

/** ₹ with a proper minus sign, for the reasons a person reads. */
const money = (/** @type {number} */ x) => `${x < 0 ? "−" : ""}₹${Math.abs(M.round2(x))}`;

/**
 * The verdict on out-of-sample results.
 * Returns { accepted, reasons: [why not], versus (the baseline it was held against), pair, regimes: [{ name, n, mean, ok }] }
 */
function judge(/** @type {Oos} */ oos, /** @type {Map<string, string[]>} */ regimes, /** @type {Rules} */ rules = RULES) {
  const A = R.summarize(oos.adaptive);
  const candidates = [
    { name: "fixed % (tuned walk-forward)", trades: oos.fixedTuned },
    { name: "fixed 0.5%", trades: oos.fixedHalf },
  ].map((c) => ({ ...c, s: R.summarize(c.trades) }));
  const B = candidates.sort((x, y) => y.s.avg - x.s.avg)[0]; // the stronger of the two simple trails
  const pair = paired(oos.adaptive, B.trades);
  /** @type {string[]} */ const reasons = [];
  if (pair.n < rules.minTrades) reasons.push(`only ${pair.n} out-of-sample trades (at least ${rules.minTrades} are needed)`);
  if (!(pair.mean > 0)) reasons.push(`no gain over ${B.name} per trade (${money(pair.mean)})`);
  else if (!(pair.t >= rules.minT)) reasons.push(`the gain over ${B.name} is within noise (t = ${pair.t === null ? "n/a" : pair.t}, ${rules.minT} is needed)`);
  if (A.profitFactor !== null && B.s.profitFactor !== null && A.profitFactor < B.s.profitFactor) reasons.push(`profit factor ${A.profitFactor} is below the baseline's ${B.s.profitFactor}`);
  if (A.capture !== null && B.s.capture !== null && A.capture < B.s.capture) reasons.push(`capture ratio ${A.capture} is below the baseline's ${B.s.capture}`);
  /** @type {Map<string, number[]>} */ const groups = new Map();
  for (const r of pair.rows) for (const tag of regimes.get(r.day) || []) groups.set(tag, [...(groups.get(tag) || []), r.diff]);
  const reg = [...groups.entries()].map(([name, v]) => {
    const mean = M.sum(v) / v.length;
    const sd = v.length > 1 ? Math.sqrt(M.sum(v.map((x) => (x - mean) ** 2)) / (v.length - 1)) : 0;
    const se = v.length > 1 ? sd / Math.sqrt(v.length) : 0;
    const enough = v.length >= rules.regimeMin;
    const ok = !enough || mean >= -se;
    if (!ok) reasons.push(`it loses to the baseline in ${name} sessions (${money(mean)} a trade over ${v.length})`);
    return { name, n: v.length, mean: M.round2(mean), se: M.round2(se), enough, ok };
  });
  return { accepted: reasons.length === 0, reasons, versus: B.name, pair: { n: pair.n, mean: pair.mean, se: pair.se, t: pair.t }, regimes: reg.sort((a, b) => a.name.localeCompare(b.name)) };
}

/**
 * Walk-forward calibration of ONE stock.
 * @param bars  intraday bars (1-minute or 5-minute), many sessions, oldest first
 * @param o - { symbol, minutes = 5, train, test, grid, fixedPcts, entries (frame → [{ i, side }]), sim (replay options),
 *                vixByDay, pause: async () => {} (called between windows so a server can breathe), rules }
 * Returns { symbol, v, sessions, windows, params (the dials to use from now: tuned on the latest window), profile (the
 *            latest), oos: { adaptive, adaptiveDefault, fixedTuned, fixedHalf } (summaries), verdict, picks }
 */
async function walkForward(/** @type {Bar2[]} */ bars, /** @type {Shape2} */ o = {}) {
  const minutes = o.minutes || 5;
  const rules = { ...RULES, ...(o.rules || {}) };
  const train = o.train || rules.train;
  const test = o.test || rules.test;
  const grid = o.grid || GRID;
  const fixedPcts = o.fixedPcts || FIXED;
  const tf = M.aggregate(bars, minutes).filter((b) => M.istMinute(b.t) >= M.OPEN_MIN);
  const frame = C.build(tf, { minutes });
  /** @type {Out} */ const out = { v: VERSION, symbol: o.symbol || "", minutes, sessions: frame.days.length, windows: 0, at: null, params: null, tuned: false, profile: null, oos: null, verdict: { accepted: false, reasons: ["not enough history to test anything"], versus: "", pair: { n: 0, mean: 0, se: null, t: null }, regimes: [] }, picks: [] };
  if (frame.days.length < train + test) {
    out.verdict.reasons = [`${frame.days.length} sessions of history (at least ${train + test} are needed for one walk-forward window)`];
    out.profile = P.build(tf, { symbol: out.symbol, minutes });
    return out;
  }
  const all = (o.entries || R.breakouts)(frame);
  /** @type {Map<string, { i: number, side: string }[]>} */ const byDay = new Map();
  for (const e of all) {
    const day = frame.days[frame.day[e.i]].day;
    byDay.set(day, [...(byDay.get(day) || []), e]);
  }
  const entriesIn = (/** @type {number} */ a, /** @type {number} */ b) => frame.days.slice(a, b).flatMap((/** @type {Day} */ d) => byDay.get(d.day) || []);
  const run = (/** @type {{ i: number, side: string }[]} */ entries, /** @type {AdaptiveOut | FixedOut} */ model) => entries.map((e) => R.simulate(frame, e, model, o.sim)).filter(Boolean);
  // every set of dials on the same entries, with a breath after each (28 Dec 2026): a whole window without one stopped the server
  // for up to 60 seconds, the watchdog took it for dead and restarted it, and the calibration never finished
  const ranked = async (/** @type {{ i: number, side: string }[]} */ entries) => {
    /** @type {{ g: Shape, s: SummarizeOut }[]} */ const rows = [];
    for (const g of grid) {
      const model = R.adaptive({ ...T.DEFAULT_PARAMS, ...(o.base || {}), ...g });
      /** @type {SimulateOut[]} */ const done = [];
      for (let i = 0; i < entries.length; i += 40) {
        done.push(...run(entries.slice(i, i + 40), model));
        if (o.pause) await o.pause();
      }
      rows.push({ g, s: R.summarize(done) });
    }
    return rows;
  };
  /** @type {Oos} */ const oos = { adaptive: [], adaptiveDefault: [], fixedTuned: [], fixedHalf: [] };
  let pick = null;
  for (let a = train; a < frame.days.length; a += test) {
    const cut = tf[frame.days[a].lo].t;
    // the profile and the dials see only what came before the test sessions
    frame.profile = P.build(tf, { symbol: out.symbol, minutes, upTo: cut });
    const tr = entriesIn(a - train, a);
    const te = entriesIn(a, Math.min(a + test, frame.days.length));
    pick = best(await ranked(tr));
    const fx = best(fixedPcts.map((g) => ({ g, s: R.summarize(run(tr, R.fixed(g))) })));
    const params = T.cleanParams({ ...T.DEFAULT_PARAMS, ...(o.base || {}), ...(pick ? pick.g : {}) });
    oos.adaptive.push(...run(te, R.adaptive(params)));
    oos.adaptiveDefault.push(...run(te, R.adaptive({ ...T.DEFAULT_PARAMS, ...(o.base || {}) })));
    oos.fixedTuned.push(...run(te, R.fixed(fx ? fx.g : 0.5)));
    oos.fixedHalf.push(...run(te, R.fixed(0.5)));
    out.picks.push({ from: frame.days[a].day, dials: pick ? pick.g : null, fixedPct: fx ? fx.g : null, trainTrades: tr.length, testTrades: te.length });
    out.windows += 1;
    if (o.pause) await o.pause();
  }
  // the dials to use from now on: tuned on the latest window of sessions, with the latest profile
  const n = frame.days.length;
  frame.profile = P.build(tf, { symbol: out.symbol, minutes });
  const latest = best(await ranked(entriesIn(Math.max(0, n - train), n)));
  out.profile = frame.profile;
  out.verdict = judge(oos, regimesOf(frame, { vixByDay: o.vixByDay }), rules);
  out.tuned = out.verdict.accepted;
  out.params = out.verdict.accepted && latest ? T.cleanParams({ ...T.DEFAULT_PARAMS, ...(o.base || {}), ...latest.g }) : T.cleanParams({ ...T.DEFAULT_PARAMS, ...(o.base || {}) });
  out.oos = { adaptive: R.summarize(oos.adaptive), adaptiveDefault: R.summarize(oos.adaptiveDefault), fixedTuned: R.summarize(oos.fixedTuned), fixedHalf: R.summarize(oos.fixedHalf) };
  out.defaultVsBaseline = (() => {
    const p = paired(oos.adaptiveDefault, oos.fixedHalf);
    return { n: p.n, mean: p.mean, se: p.se, t: p.t };
  })();
  out.at = tf[tf.length - 1].t;
  return out;
}

/** Many stocks' calibrations as one table: per stock and overall, the adaptive trail beside the simple one. */
function report(/** @type {unknown[]} */ results) {
  const rows = (results || []).filter((r) => r && r.oos).map((r) => ({ symbol: r.symbol, sessions: r.sessions, windows: r.windows, accepted: r.verdict.accepted, reasons: r.verdict.reasons, versus: r.verdict.versus, pair: r.verdict.pair, regimes: r.verdict.regimes, adaptive: r.oos.adaptive, adaptiveDefault: r.oos.adaptiveDefault, fixedTuned: r.oos.fixedTuned, fixedHalf: r.oos.fixedHalf, profile: r.profile ? { quality: r.profile.quality, q80: r.profile.noise.all.q[4], n: r.profile.noise.all.n } : null, params: r.params }));
  const total = (/** @type {string} */ k) => {
    const s = rows.map((r) => r[k]).filter((x) => x && x.n);
    const n = M.sum(s.map((x) => x.n));
    if (!n) return null;
    const net = M.sum(s.map((x) => x.net));
    return { n, net: M.round2(net), avg: M.round2(net / n), gaveBack: M.round2(M.sum(s.map((x) => x.gaveBack * x.n)) / n), noiseRate: Math.round((M.sum(s.map((x) => x.noiseStops)) / n) * 1000) / 10, stopOuts: M.sum(s.map((x) => x.stopOuts)), worstDrawdown: Math.max(...s.map((x) => x.maxDrawdown)) };
  };
  return { v: VERSION, stocks: rows.length, accepted: rows.filter((r) => r.accepted).length, rows, overall: { adaptive: total("adaptive"), adaptiveDefault: total("adaptiveDefault"), fixedTuned: total("fixedTuned"), fixedHalf: total("fixedHalf") } };
}

module.exports = { VERSION, GRID, FIXED, RULES, best, regimesOf, paired, judge, walkForward, report };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar2 */
/** @typedef {import("./profile").TableOut} TableOut */
/** @typedef {import("./replay").AdaptiveOut} AdaptiveOut */
/** @typedef {import("./replay").FixedOut} FixedOut */
/** @typedef {import("./replay").SimulateOut} SimulateOut */
/** @typedef {import("./replay").SummarizeOut} SummarizeOut */
/** @typedef {import("./trail").CleanParamsOut} CleanParamsOut */
/** @typedef {{ mult: number, pct: number, tightenTo: number, beAt: number }} Shape */
/** @typedef {{ bars: Bar[], n: number, minutes: number, daily: boolean, profile: Profile, atr: number[], atrH: (number | null)[], vwap: number[], adx: (number | null)[], rsi: (number | null)[], hist: number[], st: ({ line: number, up: boolean } | null)[], day: number[], days: Day[], _fade: Map<string, { on: boolean, why: string[] }>, _lev: Map<string, { price: number, name: string, major: boolean }[]> }} Frame */
/** @typedef {{ t: number, o: number, h: number, l: number, c: number, v: number, n: number }} Bar */
/** @typedef {{ v: string, symbol: string, tf: number, asOf: number, bars: number, sessions: number, noise: Noise, ripple: TableOut, tod: TodRow[], weekday: number[], trPct: number, trPct20: number, dayRange: { p50: number, p80: number }, legs: number, quality: string }} Profile */
/** @typedef {{ up: TableOut, down: TableOut, all: TableOut }} Noise */
/** @typedef {{ b: number, n: number, tr50: number, tr80: number }} TodRow */
/** @typedef {{ lo: number, hi: number, day: string, orHi: number, orLo: number, orEnd: number, h: number, l: number, c: number, prior: { h: number, l: number, c: number } | null, swings: Swing[] }} Day */
/** @typedef {{ i: number, seen: number, price: number, kind: string }} Swing */
/** @typedef {{ key: string, day: string, side?: string, model?: string, entryI?: number, exitI?: number, entry?: number, exit?: number, qty?: number, how: string, gap?: boolean, stage?: string, firstStop?: number, R?: number, gross: number, charges: number, net: number, peak?: number, mfe?: number, capturable: number, gaveBack: number, noise: boolean, bars?: number }} ARow */
/** @typedef {{ adaptive: ARow[] | Adaptive, adaptiveDefault: ARow[] | Adaptive, fixedTuned: ARow[] | Adaptive, fixedHalf: ARow[] | Adaptive }} Oos */
/** @typedef {{ n: number, net: number, gross: number, charges: number, avg: number, winRate: number, profitFactor: number, capture: number, gaveBack: number, maxDrawdown: number, stopOuts: number, noiseStops: number, noiseRate: number, se: number }} Adaptive */
/** @typedef {{ minTrades: number, minT: number, regimeMin: number, train: number, test: number }} Rules */
/** @typedef {{ symbol: string, train: number, test: number, pause?: () => Promise<void>, grid?: Shape[], fixedPcts?: number[] }} Shape2 */
/** @typedef {{ v: string, symbol: string, minutes: number, sessions: number, windows: number, at: number | null, params: CleanParamsOut | null, tuned: boolean, profile: Profile | null, oos: Oos | null, verdict: Verdict, picks: PickT[], defaultVsBaseline?: Pair }} Out */
/** @typedef {{ accepted: boolean, reasons: string[], versus: string, pair: Pair, regimes: JudgeRegime[] }} Verdict */
/** @typedef {{ n: number, mean: number, se: number | null, t: number | null }} Pair */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof judge>>["regimes"]>[number]} JudgeRegime */
/** @typedef {{ from: string, dials: BestG, fixedPct: number, trainTrades: number, testTrades: number }} PickT */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof best>>["g"]>} BestG */
