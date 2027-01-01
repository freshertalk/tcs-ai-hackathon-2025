"use strict";
// Next day, week and month, version 2 (4 December 2026): a NEW layer ("daily-v2") beside daily-v1, which keeps running
// unchanged. Where v1 reads only momentum, v2 reads six things a desk trader on NSE watches, each known at the session's close:
//
//   mom   the last 20 sessions' move                       rel   that move against the whole market's (relative strength)
//   rev   the last 5 sessions' move (short-term reversal)   gap   the session's opening gap
//   vol   volume against its 20-session average             mkt   the market's own last 5 sessions
//
// Every reading is divided by the stock's own volatility, so one rule fits a quiet and a wild stock alike. The target is the
// h-session move in the same units. A ridge regression (shrunk towards "no effect") is fitted on the EARLIER part only, pooled
// over every stock; how hard it shrinks is chosen on a later slice of that earlier part, and "no effect at all" (the random
// walk) is always one of the choices, so v2 can only add a lean where it helped on sessions it was not fitted on.
// The bands are the earlier part's own standardized errors (fat tails kept).
//
// The bench scores v2 on the latest part against the random walk AND against v1 on the very same forecasts. v2 leads a
// horizon only when it beats the random walk (plain and strict readings) and also misses by less than v1 without being
// worse on direction; otherwise v1 keeps the call card, and v2 keeps running and being measured.

const DF = require("./dailyfc");
const { holm } = require("./bench");

const VERSION = "daily-v2";
const FEATURES = [
  ["mom", "the last 20 sessions' move"],
  ["rev", "the last 5 sessions' move"],
  ["rel", "strength against the market over 20 sessions"],
  ["gap", "the opening gap"],
  ["vol", "volume against its 20-session average"],
  ["mkt", "the market's last 5 sessions"],
];
const LAMBDAS = [0.3, 3, 30, 300, 3000];
const { num, r2, r3, r4 } = require("../figures");
const clip = (/** @type {number} */ x, /** @type {number} */ a = 4) => (num(x) ? Math.max(-a, Math.min(a, x)) : 0);

/** The market: each date's average daily log return over every stock, summed into a running total. @returns sorted [[date, cum]] */
function marketOf(/** @type {{ symbol: string, days: Day[] }[]} */ stocks) {
  /** @type {Map<string, number[]>} */ const by = new Map();
  for (const { days } of stocks) {
    for (let i = 1; i < days.length; i += 1) {
      const r = Math.log(days[i].c / days[i - 1].c);
      if (!num(r)) continue;
      const x = by.get(days[i].date) || [0, 0];
      x[0] += r;
      x[1] += 1;
      by.set(days[i].date, x);
    }
  }
  let cum = 0;
  return [...by.keys()].sort().map((d) => {
    const [s, n] = /** @type {number[]} */ (by.get(d));
    cum += s / n;
    return /** @type {[string, number]} */ ([d, cum]);
  });
}
/** The market's running total at the latest date on or before d (null before the first). */
function mktAt(/** @type {[string, number][]} */ mkt, /** @type {string} */ d) {
  if (!mkt || !mkt.length) return null;
  let lo = 0;
  let hi = mkt.length - 1;
  if (mkt[0][0] > d) return null;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (mkt[m][0] <= d) lo = m;
    else hi = m - 1;
  }
  return mkt[lo][1];
}
function mktRet(/** @type {[string, number][]} */ mkt, /** @type {string} */ d1, /** @type {string} */ d2) {
  const a = mktAt(mkt, d1);
  const b = mktAt(mkt, d2);
  return a === null || b === null ? null : b - a;
}

/** The six readings at session i (all known at its close), or null. */
function featuresAt(/** @type {Day[]} */ days, /** @type {(SRow | null)[]} */ S, /** @type {number} */ i, /** @type {[string, number][]} */ mkt) {
  const s = S[i];
  if (!s || i < 21) return null;
  const sig = s.sigma;
  const lr = (/** @type {number} */ a, /** @type {number} */ b) => Math.log(days[a].c / days[b].c);
  const m20 = mktRet(mkt, days[i - 20].date, days[i].date);
  const m5 = mktRet(mkt, days[i - 5].date, days[i].date);
  let vs = 0;
  for (let k = i - 20; k < i; k += 1) vs += days[k].v || 0;
  const vAvg = vs / 20;
  return [
    clip(lr(i, i - 20) / (sig * Math.sqrt(20))),
    clip(lr(i, i - 5) / (sig * Math.sqrt(5))),
    m20 === null ? 0 : clip((lr(i, i - 20) - m20) / (sig * Math.sqrt(20))),
    num(days[i].o) && days[i].o > 0 ? clip(Math.log(days[i].o / days[i - 1].c) / sig) : 0,
    vAvg > 0 && days[i].v > 0 ? clip(Math.log(days[i].v / vAvg), 3) : 0,
    m5 === null ? 0 : clip(m5 / (sig * Math.sqrt(5))),
  ];
}

/** Solve (XᵀX + λI) β = Xᵀy for the six weights (Gaussian elimination). */
function ridge(/** @type {[number[], number, string][]} */ rows, /** @type {number} */ lambda) {
  const p = FEATURES.length;
  const A = Array.from({ length: p }, () => new Array(p + 1).fill(0));
  for (const [x, y] of rows) {
    for (let a = 0; a < p; a += 1) {
      A[a][p] += x[a] * y;
      for (let b = 0; b < p; b += 1) A[a][b] += x[a] * x[b];
    }
  }
  for (let a = 0; a < p; a += 1) A[a][a] += lambda;
  for (let c = 0; c < p; c += 1) {
    let piv = c;
    for (let r = c + 1; r < p; r += 1) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    if (Math.abs(A[c][c]) < 1e-12) return new Array(p).fill(0);
    for (let r = 0; r < p; r += 1) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k <= p; k += 1) A[r][k] -= f * A[c][k];
    }
  }
  return A.map((row, a) => row[p] / A[a][a]);
}
const dot = (/** @type {number[]} */ b, /** @type {number[]} */ x) => b.reduce((s, w, j) => s + w * x[j], 0);
const mse = (/** @type {[number[], number, string][]} */ rows, /** @type {number[]} */ b) => rows.reduce((s, [x, y]) => s + (y - dot(b, x)) ** 2, 0) / Math.max(1, rows.length);

/** Training rows for horizon h: [features, standardized move, date] for every session whose outcome is before `cutDate`. */
function rowsFor(/** @type {{ symbol: string, days: Day[] }[]} */ stocks, /** @type {[string, number][]} */ mkt, /** @type {number} */ h, /** @type {string} */ cutDate) {
  /** @type {[number[], number, string][]} */ const out = [];
  for (const { days } of stocks) {
    const S = DF.states(days);
    for (let i = 21; i + h < days.length; i += 1) {
      if (days[i + h].date >= cutDate) continue;
      const x = featuresAt(days, S, i, mkt);
      if (!x) continue;
      out.push([x, Math.log(days[i + h].c / days[i].c) / (/** @type {SRow} */ (S[i]).sigma * Math.sqrt(h)), days[i].date]);
    }
  }
  return out;
}

/** Fit v2 on sessions before cutDate. Shrinkage chosen on the last 20% of the training dates; "no effect" always a choice. */
function fit(/** @type {{ symbol: string, days: Day[] }[]} */ stocks, /** @type {string} */ cutDate, /** @type {[string, number][]} */ mkt = marketOf(stocks)) {
  /** @type {Model} */ const model = { version: VERSION, beta: {}, lambda: {}, z: {}, trainedTo: cutDate };
  for (const [h] of DF.H) {
    const rows = rowsFor(stocks, mkt, h, cutDate);
    const dates = [...new Set(rows.map((r) => r[2]))].sort();
    const inner = dates[Math.floor(dates.length * 0.8)] || "9999";
    const tr = rows.filter((r) => r[2] < inner);
    const va = rows.filter((r) => r[2] >= inner);
    /** @type {{ lambda: number | null, beta: number[], err: number }} */ let best = { lambda: null, beta: new Array(FEATURES.length).fill(0), err: mse(va, new Array(FEATURES.length).fill(0)) };
    if (tr.length > 200 && va.length > 50) {
      for (const l of LAMBDAS) {
        const b = ridge(tr, l * tr.length);
        const e = mse(va, b);
        if (e < best.err) best = { lambda: l, beta: b, err: e };
      }
    }
    const beta = best.lambda === null ? new Array(FEATURES.length).fill(0) : ridge(rows, best.lambda * rows.length);
    model.beta[h] = /** @type {number[]} */ (beta.map(r4));
    model.lambda[h] = best.lambda;
    model.z[h] = rows.map(([x, y]) => y - dot(beta, x)).sort((a, z) => a - z);
  }
  return model;
}

/** One v2 forecast from session i, plus the readings that pushed it most. */
function forecastAt(/** @type {Day[]} */ days, /** @type {(SRow | null)[]} */ S, /** @type {number} */ i, /** @type {Model} */ model, /** @type {number} */ h, /** @type {[string, number][]} */ mkt) {
  const x = featuresAt(days, S, i, mkt);
  if (!x) return null;
  const beta = model.beta[h] || [];
  const zhat = dot(beta, x);
  const sd = /** @type {SRow} */ (S[i]).sigma * Math.sqrt(h);
  const mu = zhat * sd;
  const Z = model.z[h] || [];
  const c = days[i].c;
  const q = (/** @type {number} */ p) => (Z.length > 30 ? DF.quant(Z, p) : DF.normQ(p));
  const at = (/** @type {number} */ p) => c * Math.exp(mu + Number(q(p)) * sd);
  const pUp = Z.length > 30 ? 1 - DF.cdf(Z, -zhat) : 0.5;
  const pushes = FEATURES.map(([id, name], j) => ({ id, name, push: (beta[j] || 0) * x[j], value: x[j] }))
    .filter((p) => Math.abs(p.push) >= 0.005)
    .sort((a, z) => Math.abs(z.push) - Math.abs(a.push));
  return { h, from: c, mid: c * Math.exp(mu), low68: at(0.16), high68: at(0.84), low90: at(0.05), high90: at(0.95), pUp, predPct: (Math.exp(mu) - 1) * 100, regime: `${/** @type {SRow} */ (S[i]).trend}·${/** @type {SRow} */ (S[i]).vol}`, pushes };
}

/**
 * Score v2 beside v1 and the random walk, on the same latest-part forecasts. @param stocks - [{ symbol, days }]
 * @returns {BenchResult}
 */
function bench(/** @type {{ symbol: string, days: Day[] }[]} */ stocks, /** @type {{ split?: number, cut?: string | null, fitOn?: { symbol: string, days: Day[] }[] | null }} */ { split = 0.7, cut: fixedCut = null, fitOn = null } = {}) {
  const dates = [...new Set(stocks.flatMap((s) => s.days.map((d) => d.date)))].sort();
  if (dates.length < 80) return { version: VERSION, available: false, reason: `Too little daily history: ${dates.length} sessions (needs 80).`, rows: [] };
  // 8 Dec 2026 (additive): `cut` scores on the same latest sessions as another run; `fitOn` fits on more stocks than are scored
  const cut = fixedCut || dates[Math.floor(dates.length * split)];
  const fitStocks = Array.isArray(fitOn) && fitOn.length ? fitOn : stocks;
  const late = dates.filter((d) => d >= cut);
  const mkt = marketOf(fitStocks);
  const m2 = fit(fitStocks, cut, mkt);
  const m1 = DF.fit(fitStocks, cut);
  /** @type {HolmRow[]} */ const rows = [];
  for (const [h, id, name] of DF.H) {
    const b2 = DF.emptyBox();
    const b1 = DF.emptyBox();
    const rw = DF.emptyBox();
    for (const { days } of stocks) {
      const S = DF.states(days);
      for (let i = 0; i + h < days.length; i += 1) {
        if (days[i].date < cut) continue;
        const f2 = forecastAt(days, S, i, m2, h, mkt);
        const f1 = DF.forecastAt(days, S, i, m1, h);
        const w = DF.walkAt(days, i, h);
        if (!f2 || !f1 || !w) continue;
        const end = days[i + h].c;
        DF.add(b2, f2, end, days[i].date);
        DF.add(b1, f1, end, days[i].date);
        DF.add(rw, w, end, days[i].date);
      }
    }
    const steps = new Set(late.filter((_, j) => j % h === 0));
    const m = DF.figures(b2, rw, steps);
    const v1 = DF.figures(b1, rw, steps);
    const w = DF.figures(rw, rw, steps);
    rows.push({ id: `daily2:${id}`, h, name, lambda: m2.lambda[h], weights: Object.fromEntries(FEATURES.map(([f], j) => [f, m2.beta[h][j]])), model: m, v1: { rmsePct: v1.rmsePct, hitPct: v1.hitPct, rmseSkill: v1.rmseSkill }, walk: w, ...DF.verdictOf(m, w) });
  }
  holm(/** @type {Shape[]} */ (/** @type {unknown} */ (rows)), { passWord: "beats the random walk", tOf: (/** @type {Shape} */ r) => r.model.t, dfOf: (/** @type {Shape} */ r) => (r.model.tSample || 0) - 1 });
  for (const r of /** @type {Shape[]} */ (/** @type {unknown} */ (rows))) {
    const m = r.model;
    const missLess = num(m.rmsePct) && num(r.v1.rmsePct) && m.rmsePct < r.v1.rmsePct;
    const dirOk = !num(r.v1.hitPct) || (num(m.hitPct) && m.hitPct >= r.v1.hitPct);
    r.leads = Boolean(r.verdict === "beats the random walk" && r.strict && r.strict.pass && missLess && dirOk);
    r.lead = r.leads ? "v2 leads this horizon" : "v1 keeps the call card; v2 kept running, given no weight";
  }
  const live = fit(fitStocks, "9999-12-31", mkt);
  return { version: VERSION, available: true, sessions: dates.length, from: dates[0], to: dates[dates.length - 1], trainedTo: cut, stocks: stocks.length, ...(fitStocks !== stocks ? { fittedOn: fitStocks.length } : {}), rows, model: compact(live, mkt) };
}

/** Small enough to keep in the bench record: weights, 201 residual quantiles per horizon, and the market's last 30 sessions. */
function compact(/** @type {Model} */ model, /** @type {[string, number][]} */ mkt) {
  /** @type {Record<string, number[]>} */ const z = {};
  for (const [h] of DF.H) {
    const all = model.z[h] || [];
    z[h] = /** @type {number[]} */ (all.length > 201 ? Array.from({ length: 201 }, (_, j) => r3(DF.quant(all, j / 200))) : all.map(r3));
  }
  return { version: VERSION, beta: { ...model.beta }, lambda: { ...model.lambda }, z, market: (mkt || []).slice(-30).map(([d, c]) => [d, r4(c)]), trainedTo: "every session" };
}

/** Today's v2 forecasts for one stock (its daily bars and the kept model). Market readings use the latest kept market day. */
function forecastNow(/** @type {Day[]} */ days, /** @type {CompactOut} */ model) {
  if (!days || days.length < 25 || !model || !model.beta) return null;
  const S = DF.states(days);
  const i = days.length - 1;
  return DF.H.map(([h, id, name]) => {
    const f = forecastAt(days, S, i, model, h, /** @type {[string, number][]} */ (model.market || []));
    if (!f) return null;
    return { id, h, name, from: r2(f.from), mid: r2(f.mid), low68: r2(f.low68), high68: r2(f.high68), low90: r2(f.low90), high90: r2(f.high90), pUp: r3(f.pUp), regime: f.regime, pushes: f.pushes.slice(0, 3).map((p) => ({ ...p, push: r3(p.push), value: r2(p.value) })) };
  }).filter((x) => x !== null);
}

module.exports = { VERSION, FEATURES, marketOf, featuresAt, ridge, fit, forecastAt, bench, compact, forecastNow };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./bench").HolmRow} HolmRow */
/** @typedef {import("./dailyfc").CompactK} CompactK */
/** @typedef {import("./dailyfc").FiguresOut} FiguresOut */
/** @typedef {{ id: string, label: string, cut: string, from: string, window: string }} Source */
/** @typedef {NonNullable<ReturnType<typeof bench>> & { source?: Source }} BenchOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof compact>>["beta"]>} CompactBeta */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof compact>>["lambda"]>} CompactLambda */
/** @typedef {NonNullable<ReturnType<typeof compact>> & { k?: CompactK }} CompactOut */
/** @typedef {import("./dailyfc").Day} Day */
/** @typedef {{ sigma: number, mom: number, trend: string, vol: string }} SRow */
/** @typedef {{ version: string, beta: Record<string, number[]>, lambda: Record<string, number | null>, z: Record<string, number[]>, trainedTo: string }} Model */
/** @typedef {{ id: string, h: number, name: string, lambda: number | null, weights: Weights, model: FiguresOut, v1: { rmsePct: number, hitPct: number | null, rmseSkill: number }, walk: FiguresOut, verdict: string, why: string, leads?: boolean, lead?: string, strict?: { pass: boolean } }} Shape */
/** @typedef {{ mom: number, rev: number, rel: number, gap: number, vol: number, mkt: number }} Weights */
/** @typedef {{ version: string, available: boolean, sessions?: number, from?: string, to?: string, trainedTo?: string, stocks?: number, rows: HolmRow[], model?: CompactOut, fittedOn?: number, reason?: string, source?: Source }} BenchResult */
