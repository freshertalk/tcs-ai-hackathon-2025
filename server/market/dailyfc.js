"use strict";
// Next day, week and month (4 December 2026): a NEW forecasting layer ("daily-v1") for 1, 5 and 21 sessions ahead, with a range
// at 68% and 90%, the chance of a rise, and the regime. Nothing existing is changed; the bench scores it against the plainest
// honest baseline, a random walk (no drift, the last 20 sessions' volatility, normal bands).
//
//   VOLATILITY   an exponentially weighted variance of daily log returns (λ 0.94, the RiskMetrics standard)
//   DRIFT        momentum continuation, shrunk: μ_h = k_h × (the last 20 sessions' log return / 20) × h, where k_h is fitted
//                on the EARLIER part of the history only (pooled over every stock) and clipped to [0, 1]; k = 0 means "no
//                drift" — the random walk's own answer — so the model can only add drift where the past shows it paid
//   REGIME       trending or ranging (20-session efficiency ratio) × high or normal volatility (σ against its 1-year median);
//                in a ranging market the drift is halved
//   BANDS        the empirical quantiles of standardized h-session returns from the earlier part (fat tails kept), not normal
//
// Scoring is walk-forward in the honest sense that matters: every parameter comes from the earlier 70% of sessions and every
// figure reported is from the latest 30%, which nothing was fitted on. Windows of h sessions overlap, so the t-statistic uses
// one observation every h sessions.

const VERSION = "daily-v1";
const { holm } = require("./bench");
/** @type {[number, string, string][]} */
const H = [
  [1, "day", "Next session"],
  [5, "week", "Next week (5 sessions)"],
  [21, "month", "Next month (21 sessions)"],
];
const LAMBDA = 0.94;
const IST = 5.5 * 3600 * 1000;
const { num, r2, r3, r1 } = require("../figures");

/** 5-minute bars → one bar per session { date, o, h, l, c, v }. */
function dailyOf(/** @type {Bar[]} */ bars) {
  /** @type {Map<string, Day>} */ const by = new Map();
  for (const x of bars || []) {
    if (!x || !num(x.t) || !num(x.c) || x.c <= 0) continue;
    const d = new Date(x.t + IST).toISOString().slice(0, 10);
    const y = by.get(d);
    if (!y) by.set(d, { date: d, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v || 0, t: x.t, last: x.t });
    else {
      y.h = Math.max(y.h, x.h);
      y.l = Math.min(y.l, x.l);
      if (x.t >= y.last) {
        y.c = x.c;
        y.last = x.t;
      }
      if (x.t < y.t) {
        y.o = x.o;
        y.t = x.t;
      }
      y.v += x.v || 0;
    }
  }
  return [...by.values()].sort((a, z) => (a.date < z.date ? -1 : 1));
}

/** Per session: σ (EWMA, known at that close), the 20-session momentum, the regime. Worked out once per list of days. */
const memo = new WeakMap();
function states(/** @type {Day[]} */ days) {
  if (memo.has(days)) return memo.get(days);
  const out = statesOf(days);
  memo.set(days, out);
  return out;
}
function statesOf(/** @type {Day[]} */ days) {
  const n = days.length;
  const lr = new Array(n).fill(0);
  for (let i = 1; i < n; i += 1) lr[i] = Math.log(days[i].c / days[i - 1].c);
  const out = new Array(n).fill(null);
  let v = null;
  /** @type {number[]} */ const sigs = []; // the last 250 σ in arrival order
  /** @type {number[]} */ const sorted = []; // the same values kept sorted (binary insert and remove instead of a sort each session: 4 Dec 2026)
  const at = (/** @type {number} */ x) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (sorted[m] < x) lo = m + 1;
      else hi = m;
    }
    return lo;
  };
  for (let i = 1; i < n; i += 1) {
    v = v === null ? lr[i] * lr[i] : LAMBDA * v + (1 - LAMBDA) * lr[i] * lr[i];
    if (i < 21) continue;
    const sigma = Math.sqrt(v);
    sigs.push(sigma);
    sorted.splice(at(sigma), 0, sigma);
    if (sigs.length > 250) sorted.splice(at(/** @type {number} */ (sigs.shift())), 1);
    const mom = Math.log(days[i].c / days[i - 20].c) / 20;
    let path = 0;
    for (let k = i - 19; k <= i; k += 1) path += Math.abs(lr[k]);
    const er = path > 0 ? Math.abs(Math.log(days[i].c / days[i - 20].c)) / path : 0;
    const med = sorted[Math.floor(sorted.length / 2)];
    out[i] = { sigma: Math.max(sigma, 1e-4), mom, trend: er >= 0.3 ? "trend" : "range", vol: sigma > 1.3 * med ? "high" : "normal" };
  }
  return out;
}

/** Empirical quantile of a sorted list. */
const quant = (/** @type {number[] | Float64Array} */ sorted, /** @type {number} */ q) => {
  if (!sorted.length) return null;
  const x = (sorted.length - 1) * q;
  const a = Math.floor(x);
  const z = Math.min(sorted.length - 1, a + 1);
  return sorted[a] + (sorted[z] - sorted[a]) * (x - a);
};
/** The share of a sorted list below x. */
const cdf = (/** @type {number[] | Float64Array} */ sorted, /** @type {number} */ x) => {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (sorted[m] < x) lo = m + 1;
    else hi = m;
  }
  return sorted.length ? lo / sorted.length : 0.5;
};

/**
 * Fit the model on sessions before `cutDate`, pooled over every stock.
 * @param stocks - [{ symbol, days }]
 * Returns { k: {h: number}, z: {h: sorted standardized residuals}, trainedTo }
 */
function fit(/** @type {{ symbol: string, days: Day[] }[]} */ stocks, /** @type {string} */ cutDate) {
  /** @type {Model} */ const model = { version: VERSION, k: {}, z: {}, trainedTo: cutDate };
  for (const [h] of H) {
    let sxy = 0;
    let sxx = 0;
    /** @type {number[][]} */ const pairs = [];
    for (const { days } of stocks) {
      const S = states(days);
      for (let i = 0; i + h < days.length; i += 1) {
        if (!S[i] || days[i + h].date >= cutDate) continue;
        const y = Math.log(days[i + h].c / days[i].c);
        const x = S[i].mom * h * (S[i].trend === "range" ? 0.5 : 1);
        sxy += x * y;
        sxx += x * x;
        pairs.push([x, y, S[i].sigma * Math.sqrt(h)]);
      }
    }
    const k = sxx > 0 ? Math.max(0, Math.min(1, sxy / sxx)) : 0;
    model.k[h] = r3(k);
    model.z[h] = pairs.map(([x, y, s]) => (y - k * x) / s).sort((a, z) => a - z);
  }
  return model;
}

/** One forecast from the state of session i. */
function forecastAt(/** @type {Day[]} */ days, /** @type {(SRow | null)[]} */ S, /** @type {number} */ i, /** @type {Model} */ model, /** @type {number} */ h) {
  const s = S[i];
  if (!s) return null;
  const k = model.k[h] || 0;
  const mu = k * s.mom * h * (s.trend === "range" ? 0.5 : 1);
  const sd = s.sigma * Math.sqrt(h);
  const Z = model.z[h] || [];
  const c = days[i].c;
  const at = (/** @type {number} */ q) => c * Math.exp(mu + (Z.length > 30 ? Number(quant(Z, q)) : normQ(q)) * sd);
  const pUp = Z.length > 30 ? 1 - cdf(Z, -mu / sd) : 0.5 + 0.5 * Math.sign(mu) * Math.min(1, Math.abs(mu / sd));
  return { h, from: c, mid: c * Math.exp(mu), low68: at(0.16), high68: at(0.84), low90: at(0.05), high90: at(0.95), pUp, predPct: (Math.exp(mu) - 1) * 100, regime: `${s.trend}·${s.vol}` };
}
/** Normal quantiles for the few levels used (the random walk, and a model with too little history). */
function normQ(/** @type {number} */ q) {
  return /** @type {Record<number, number>} */ ({ 0.05: -1.645, 0.16: -0.994, 0.5: 0, 0.84: 0.994, 0.95: 1.645 })[q] ?? 0;
}

/** The random walk's forecast: no drift, the last 20 sessions' standard deviation, normal bands. */
function walkAt(/** @type {Day[]} */ days, /** @type {number} */ i, /** @type {number} */ h) {
  if (i < 21) return null;
  /** @type {number[]} */ const r = [];
  for (let k = i - 19; k <= i; k += 1) r.push(Math.log(days[k].c / days[k - 1].c));
  const m = r.reduce((a, x) => a + x, 0) / r.length;
  const sd = Math.sqrt(r.reduce((a, x) => a + (x - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(h);
  const c = days[i].c;
  return { h, from: c, mid: c, low68: c * Math.exp(-0.994 * sd), high68: c * Math.exp(0.994 * sd), low90: c * Math.exp(-1.645 * sd), high90: c * Math.exp(1.645 * sd), pUp: 0.5, predPct: 0 };
}

const BINS = [0.5, 0.55, 0.6, 0.65, 0.7, 0.8, 1.01];
const emptyBox = () => ({ n: 0, lean: 0, flat: 0, hits: 0, eAbs: 0, eSq: 0, in68: 0, in90: 0, brier: 0, ups: 0, byDate: new Map(), bins: BINS.slice(0, -1).map(() => [0, 0]) });
function add(/** @type {EmptyBoxOut} */ box, /** @type {Shape} */ f, /** @type {number} */ actualC, /** @type {string} */ date) {
  const move = (actualC / f.from - 1) * 100;
  box.n += 1;
  const e = move - f.predPct;
  box.eAbs += Math.abs(e);
  box.eSq += e * e;
  if (actualC >= f.low68 && actualC <= f.high68) box.in68 += 1;
  if (actualC >= f.low90 && actualC <= f.high90) box.in90 += 1;
  const up = move > 0 ? 1 : 0;
  box.brier += (f.pUp - up) ** 2;
  box.ups += up;
  if (Math.abs(f.pUp - 0.5) >= 0.05) {
    if (Math.abs(move) < 0.05) box.flat += 1;
    else {
      box.lean += 1;
      const hit = (f.pUp > 0.5) === (up === 1);
      if (hit) box.hits += 1;
      const dd = box.byDate.get(date) || [0, 0];
      dd[0] += hit ? 1 : 0;
      dd[1] += 1;
      box.byDate.set(date, dd);
      const p = Math.max(f.pUp, 1 - f.pUp);
      const k = BINS.findIndex((a, j) => p >= a && p < BINS[j + 1]);
      if (k >= 0) {
        box.bins[k][0] += 1;
        if (hit) box.bins[k][1] += 1;
      }
    }
  }
}
/**
 * @param steps the dates one window apart (every h-th session of the latest part): the t-statistic counts each such DATE once,
 *   with that date's hit rate over every stock — stocks on one day move together, so 100 stocks on a day are not 100 tests
 *   (fixed 4 Dec 2026; the first version counted every stock separately and was too optimistic).
 * @returns {FiguresResult}
 */
function figures(/** @type {EmptyBoxOut} */ box, /** @type {EmptyBoxOut} */ rw, /** @type {Set<string> | null} */ steps = null) {
  if (!box.n) return /** @type {FiguresResult} */ ({ n: 0 }); // with no forecasts only n is there; readers check it first
  /** @type {number[]} */ const x = [];
  for (const [date, [hit, n]] of box.byDate) if (n && (!steps || steps.has(date))) x.push(hit / n);
  const mean = x.length ? x.reduce((a, v) => a + v, 0) / x.length : 0;
  const sd = x.length > 1 ? Math.sqrt(x.reduce((a, v) => a + (v - mean) ** 2, 0) / (x.length - 1)) : 0;
  const t = x.length > 1 && sd > 0 ? (mean - 0.5) / (sd / Math.sqrt(x.length)) : null;
  const rate = box.ups / box.n;
  return {
    n: box.n,
    leaning: box.lean,
    hitPct: box.lean ? r1((box.hits / box.lean) * 100) : null,
    t: r2(t),
    tSample: x.length,
    maePct: r3(box.eAbs / box.n),
    rmsePct: r3(Math.sqrt(box.eSq / box.n)),
    rmseSkill: rw && rw.eSq > 0 ? r3(1 - Math.sqrt(box.eSq / rw.eSq)) : null,
    band68Pct: r1((box.in68 / box.n) * 100),
    band90Pct: r1((box.in90 / box.n) * 100),
    brier: r3(box.brier / box.n),
    brierSkill: rate > 0 && rate < 1 ? r3(1 - box.brier / box.n / (rate * (1 - rate))) : null,
    calibration: box.bins.map(([n, hit], j) => ({ from: BINS[j], to: Math.min(1, BINS[j + 1]), n, hitPct: n ? r1((hit / n) * 100) : null })).filter((b) => b.n),
  };
}

/** The verdict in words, on the latest part: the model must beat the walk on the size of the miss and on direction. */
function verdictOf(/** @type {FiguresOut} */ m, /** @type {FiguresOut} */ w) {
  if (!m.n || /** @type {number} */ (m.tSample) < 30) return { verdict: "not proven", why: `Too few: ${m.tSample || 0} separate ${m.tSample === 1 ? "date" : "dates"} one window apart in the latest part (needs 30; a longer stored history gives more).` };
  const better = m.rmseSkill !== null && m.rmseSkill > 0;
  const dir = m.hitPct !== null && m.hitPct > 50 && m.t !== null && m.t >= 2;
  const bandOk = Number(m.band68Pct) >= 60 && Number(m.band68Pct) <= 76;
  if (better && dir) return { verdict: "beats the random walk", why: `${m.hitPct}% right on direction (t ${m.t}), a smaller miss than the random walk (skill ${m.rmseSkill}); the 68% band held ${m.band68Pct}%. A measured past, not a promise.` };
  if (m.rmseSkill !== null && m.rmseSkill < -0.02) return { verdict: "worse than the random walk", why: `It misses by more than saying "no move" (skill ${m.rmseSkill}).` };
  return { verdict: "not proven", why: `${m.hitPct ?? "—"}% on direction (t ${m.t ?? "—"}), miss skill ${m.rmseSkill ?? "—"}${bandOk ? "" : `, 68% band held ${m.band68Pct}%`}: no better than the random walk yet.` };
}

/**
 * Score the layer over every stock: fit on the earlier part, measure on the latest. @param stocks - [{ symbol, days }]
 * @returns {BenchResult}
 */
function bench(/** @type {{ symbol: string, days: Day[] }[]} */ stocks, /** @type {{ split?: number, cut?: string | null, fitOn?: { symbol: string, days: Day[] }[] | null }} */ { split = 0.7, cut: fixedCut = null, fitOn = null } = {}) {
  const dates = [...new Set(stocks.flatMap((s) => s.days.map((d) => d.date)))].sort();
  if (dates.length < 80) return { version: VERSION, available: false, reason: `Too little daily history: ${dates.length} sessions (needs 80).`, rows: [] };
  // 8 Dec 2026 (additive): `cut` scores on the same latest sessions as another run; `fitOn` fits on more stocks than are scored
  const cut = fixedCut || dates[Math.floor(dates.length * split)];
  const fitStocks = Array.isArray(fitOn) && fitOn.length ? fitOn : stocks;
  const model = fit(fitStocks, cut);
  const late = dates.filter((d) => d >= cut);
  /** @type {HolmRow[]} */ const rows = [];
  for (const [h, id, name] of H) {
    const box = emptyBox();
    const rw = emptyBox();
    for (const { days } of stocks) {
      const S = states(days);
      for (let i = 0; i + h < days.length; i += 1) {
        if (days[i].date < cut) continue;
        const f = forecastAt(days, S, i, model, h);
        const w = walkAt(days, i, h);
        if (!f || !w) continue;
        add(box, f, days[i + h].c, days[i].date);
        add(rw, w, days[i + h].c, days[i].date);
      }
    }
    const steps = new Set(late.filter((_, j) => j % h === 0));
    const m = figures(box, rw, steps);
    const w = figures(rw, rw, steps);
    rows.push({ id: `daily:${id}`, h, name, k: model.k[h], model: m, walk: w, ...verdictOf(m, w) });
  }
  // three horizons tried at once: the stricter reading counts that (bench.js holm), the plain verdict stays as it is
  holm(/** @type {Shape2[]} */ (/** @type {unknown} */ (rows)), { passWord: "beats the random walk", tOf: (/** @type {Shape2} */ r) => r.model.t, dfOf: (/** @type {Shape2} */ r) => (r.model.tSample || 0) - 1 });
  // the model used for today's forecasts is fitted on every session (the figures above are from the held-out part only)
  return { version: VERSION, available: true, sessions: dates.length, from: dates[0], to: dates[dates.length - 1], trainedTo: cut, stocks: stocks.length, ...(fitStocks !== stocks ? { fittedOn: fitStocks.length } : {}), rows, model: compact(fit(fitStocks, "9999-12-31")) };
}

/** A model small enough to keep in the bench record: k, and each residual list cut to 201 quantiles. */
function compact(/** @type {Model} */ model) {
  /** @type {Record<string, number[]>} */ const z = {};
  for (const [h] of H) {
    const all = (model.z && model.z[h]) || [];
    z[h] = all.length > 201 ? /** @type {number[]} */ (Array.from({ length: 201 }, (_, j) => r3(quant(all, j / 200)))) : /** @type {number[]} */ (all.map(r3));
  }
  return { version: VERSION, k: { ...model.k }, z, trainedTo: model.trainedTo === "9999-12-31" ? "every session" : model.trainedTo };
}

/** The forecasts for a stock now (from its daily bars and a fitted model). */
function forecastNow(/** @type {Day[]} */ days, /** @type {CompactOut} */ model) {
  if (!days || days.length < 25 || !model) return null;
  const S = states(days);
  const i = days.length - 1;
  return H.map(([h, id, name]) => {
    const f = forecastAt(days, S, i, model, h);
    if (!f) return null;
    return { id, h, name, from: r2(f.from), mid: r2(f.mid), low68: r2(f.low68), high68: r2(f.high68), low90: r2(f.low90), high90: r2(f.high90), pUp: r3(f.pUp), regime: f.regime };
  }).filter((x) => x !== null);
}

// quant, cdf, normQ, emptyBox, add, figures and verdictOf are shared with daily-v2 (market/dailyfc2.js)
module.exports = { VERSION, H, dailyOf, states, fit, compact, forecastAt, walkAt, bench, forecastNow, quant, cdf, normQ, emptyBox, add, figures, verdictOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("./bench").HolmRow} HolmRow */
/** @typedef {import("./dailyfc2").CompactBeta} CompactBeta */
/** @typedef {import("./dailyfc2").CompactLambda} CompactLambda */
/** @typedef {NonNullable<ReturnType<typeof bench>>} BenchOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof figures>>["calibration"]>[number]} FiguresCalibrationRow */
/** @typedef {NonNullable<ReturnType<typeof figures>>} FiguresOut */
/** @typedef {NonNullable<ReturnType<typeof compact>> & { beta?: CompactBeta, lambda?: CompactLambda, market?: ((string | number)[])[] }} CompactOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof compact>>["k"]>} CompactK */
/** @typedef {{ id: string, name: string, push: number, value?: number }} Pushe */
/** @typedef {NonNullable<ReturnType<typeof forecastNow>>[number] & { pushes?: Pushe[], kind?: string, trees?: number }} ForecastNowRow */
/** @typedef {{ date: string, o: number, h: number, l: number, c: number, v: number, t: number, last: number }} Day */
/** @typedef {{ sigma: number, mom: number, trend: string, vol: string }} SRow */
/** @typedef {{ version: string, k: Record<string, number>, z: Record<string, number[]>, trainedTo: string }} Model */
/** @typedef {NonNullable<ReturnType<typeof emptyBox>>} EmptyBoxOut */
/** @typedef {{ from: number, mid: number, low68: number, high68: number, low90: number, high90: number, pUp: number, predPct: number, h?: number, regime?: string, pushes?: Pushe[] }} Shape */
/** @typedef {{ id: string, h: number, name: string, k: number, model: FiguresOut, walk: FiguresOut, verdict: string, why: string }} Shape2 */
/** @typedef {{ n: number, leaning?: number, hitPct: number | null, t: number | null, tSample?: number, maePct: number, rmsePct: number, rmseSkill: number | null, band68Pct: number | null, band90Pct: number, brier?: number, brierSkill?: number | null, calibration?: CalibrationRow[] }} FiguresResult */
/** @typedef {{ from: number, to: number, n: number, hitPct: number | null }} CalibrationRow */
/** @typedef {Shape2 & { verdict: string, why: string }} DailyRow what a row of `bench` holds */
/** @typedef {{ version: string, available: boolean, sessions?: number, from?: string, to?: string, trainedTo?: string, stocks?: number, rows: HolmRow[], model?: CompactOut, fittedOn?: number, reason?: string }} BenchResult */
