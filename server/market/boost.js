"use strict";
// Gradient-boosted decision trees (22 Nov 2026): the forecaster's NONLINEAR stage. Every other model on the desk is linear
// (ridge regression): it can say "a stretch from VWAP pulls the price back", but not "…only in the first hour, and only when
// volume is drying up". Trees can. They are the method that wins most tabular forecasting contests (Friedman, "Greedy
// function approximation: a gradient boosting machine", Annals of Statistics 2001; Chen & Guestrin, XGBoost 2016; Ke et al.,
// LightGBM 2017 — the histogram method used here), and the strongest machine-learning results on stock returns use them
// (Gu, Kelly & Xiu, "Empirical asset pricing via machine learning", RFS 2020).
//
//   WHAT     a RESIDUAL booster: the trees learn what the ridge forecaster still MISSES (y − ŷ) for each target (the move
//            at 5, 10, 15, 20, 30 minutes and how far the high and low reach), from the same inputs plus the time of day and
//            the volatility regime. So with no trees the forecaster is unchanged, and the trees only add.
//   HOW      LightGBM-style: each input cut into at most 32 bins by its quantiles; a tree of depth 3 grown greedily on the
//            histogram of the misses (squared loss, L2-shrunk leaves, at least MIN_LEAF rows per leaf); each tree sees half
//            the rows and ~70% of the inputs (stochastic boosting, Friedman 2002); a small learning rate (0.05).
//   HONEST   the number of trees for each target is chosen on unseen sessions (early stopping on the "choosing" half); the
//            trees are switched on for a target only if they cut the miss there by MIN_GAIN, and the cut is confirmed on the
//            other half, which chose nothing. The numbers shown come from that second half.
//
// Pure arithmetic: no clock, no network, no records. Deterministic (seeded).

const N_BINS = 32;
const DEPTH = 3;
const NODES = 2 ** (DEPTH + 1) - 1; // a complete tree of depth 3: 7 splits, 8 leaves (stored in one array, children 2i+1, 2i+2)
const MIN_LEAF = 150;
const L2 = 20;
const LR = 0.05;
const MAX_TREES = 150;
const ROW_FRAC = 0.5;
const COL_FRAC = 0.7;
const CLIP = 3; // a miss beyond 3 usual moves is clipped: the trees are not taught by a handful of shocks
const MIN_GAIN = 0.01;
const SAMPLE = 30000; // training rows kept for the trees (memory: the VPS process is capped)

const { num, round4: r4 } = require("../figures");

/** A small seeded generator (Park–Miller), so a training run is the same every time. */
function rng(/** @type {number} */ seed = 12345) {
  let s = seed % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** The inputs a tree sees for a row: the forecaster's inputs (without the constant), the time of day and the regime. */
function featuresOf(/** @type {Row} */ row) {
  const x = row.x;
  const out = new Float64Array(x.length + 1);
  for (let i = 1; i < x.length; i += 1) out[i - 1] = num(x[i]) ? x[i] : 0;
  out[x.length - 1] = num(row.s) ? row.s : 0;
  out[x.length] = num(row.bucket) ? row.bucket : 0;
  return out;
}

/** Reservoir sampling: keeps a fair sample of at most `cap` items from a stream (Vitter 1985). */
class Reservoir {
  constructor(/** @type {number} */ cap = SAMPLE, /** @type {number} */ seed = 7) {
    this.cap = cap;
    /** @type {(number | Row)[]} */ this.items = [];
    this.seen = 0;
    this.rand = rng(seed);
  }
  add(/** @type {number | Row} */ item) {
    this.seen += 1;
    if (this.items.length < this.cap) this.items.push(item);
    else {
      const j = Math.floor(this.rand() * this.seen);
      if (j < this.cap) this.items[j] = item;
    }
  }
}

/** Bin edges per input, from the quantiles of a sample of rows. */
function edgesOf(/** @type {Float64Array} */ F, /** @type {number} */ n, /** @type {number} */ f, /** @type {number} */ nBins = N_BINS) {
  /** @type {number[][]} */ const edges = [];
  for (let j = 0; j < f; j += 1) {
    const step = Math.max(1, Math.floor(n / 4000));
    /** @type {number[]} */ const vals = [];
    for (let i = 0; i < n; i += step) vals.push(F[i * f + j]);
    vals.sort((a, b) => a - b);
    /** @type {number[]} */ const e = [];
    for (let b = 1; b < nBins; b += 1) {
      const v = vals[Math.floor((b / nBins) * vals.length)];
      if (num(v) && (!e.length || v > e[e.length - 1])) e.push(v);
    }
    edges.push(e);
  }
  return edges;
}
/** The bin of a value: the number of edges it is above. */
function binOf(/** @type {number[]} */ e, /** @type {number} */ v) {
  let lo = 0;
  let hi = e.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (v > e[mid]) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** One tree's prediction for an input vector. */
function treeAt(/** @type {GrowTreeOut} */ t, /** @type {Float64Array} */ x) {
  let i = 0;
  for (let d = 0; d < DEPTH; d += 1) {
    const f = t.f[i];
    if (f < 0) break;
    i = x[f] <= t.t[i] ? 2 * i + 1 : 2 * i + 2;
  }
  return t.v[i];
}

/** The same, for a row stored at offset `o` of a flat array (no copy). */
function treeAtFlat(/** @type {GrowTreeOut} */ t, /** @type {Float64Array} */ F, /** @type {number} */ o) {
  let i = 0;
  for (let d = 0; d < DEPTH; d += 1) {
    const f = t.f[i];
    if (f < 0) break;
    i = F[o + f] <= t.t[i] ? 2 * i + 1 : 2 * i + 2;
  }
  return t.v[i];
}

/**
 * Grow one tree on the misses `g` of the rows `idx` (squared loss: the best leaf value is the shrunk mean of its misses).
 * Bins: `Bn` (n×f, Uint8). The last argument: another learner's own leaf size, shrinkage and rate (market/dayrank.js). Returns { f, t, v } with real-valued thresholds (so a live row needs no binning).
 */
function growTree(/** @type {Uint8Array} */ Bn, /** @type {number} */ f, /** @type {number[][]} */ edges, /** @type {Float64Array} */ g, /** @type {number[]} */ idx, /** @type {number[]} */ cols, /** @type {{ minLeaf?: number, l2?: number, lr?: number }} */ { minLeaf = MIN_LEAF, l2 = L2, lr = LR } = {}) {
  const tree = { f: new Array(NODES).fill(-1), t: new Array(NODES).fill(0), v: new Array(NODES).fill(0) };
  const nodes = [{ i: 0, rows: idx, depth: 0 }];
  const sumG = new Float64Array(N_BINS + 1);
  const cnt = new Float64Array(N_BINS + 1);
  while (nodes.length) {
    const node = /** @type {{ i: number, rows: number[], depth: number }} */ (nodes.shift());
    let G = 0;
    for (const r of node.rows) G += g[r];
    const n = node.rows.length;
    tree.v[node.i] = r4((lr * G) / (n + l2));
    if (node.depth >= DEPTH || n < 2 * minLeaf) continue;
    const parent = (G * G) / (n + l2);
    let best = { gain: 1e-9, f: -1, b: -1 };
    for (const j of cols) {
      const nb = edges[j].length + 1;
      if (nb < 2) continue;
      sumG.fill(0, 0, nb);
      cnt.fill(0, 0, nb);
      for (const r of node.rows) {
        const b = Bn[r * f + j];
        sumG[b] += g[r];
        cnt[b] += 1;
      }
      let gl = 0;
      let nl = 0;
      for (let b = 0; b < nb - 1; b += 1) {
        gl += sumG[b];
        nl += cnt[b];
        const nr = n - nl;
        if (nl < minLeaf) continue;
        if (nr < minLeaf) break;
        const gr = G - gl;
        const gain = (gl * gl) / (nl + l2) + (gr * gr) / (nr + l2) - parent;
        if (gain > best.gain) best = { gain, f: j, b };
      }
    }
    if (best.f < 0) continue;
    tree.f[node.i] = best.f;
    tree.t[node.i] = edges[best.f][best.b];
    /** @type {number[]} */ const left = [];
    /** @type {number[]} */ const right = [];
    for (const r of node.rows) (Bn[r * f + best.f] <= best.b ? left : right).push(r);
    nodes.push({ i: 2 * node.i + 1, rows: left, depth: node.depth + 1 }, { i: 2 * node.i + 2, rows: right, depth: node.depth + 1 });
  }
  return tree;
}

/**
 * Train the residual booster.
 * @param trainRows rows the ridge forecaster was fitted on (a sample): { x, y, s, bucket, sym }
 * @param pickRows  unseen rows that CHOOSE (how many trees, which targets)
 * @param judgeRows unseen rows that only MEASURE
 * @param predict   (row) → the forecaster's prediction for every target (σ units), as it is used
 * @param targets   how many targets
 * @param pause     an async pause between trees (so the server stays responsive)
 * Returns { on, trees, record, features, trainedRows }
 * @returns {Promise<Boost>}
 */
async function trainBooster(/** @type {TrainBoosterArgs} */ { trainRows, pickRows, judgeRows, predict, targets, pause = async () => {}, maxTrees = MAX_TREES, seed = 2026 }) {
  const n = trainRows.length;
  if (n < 4 * MIN_LEAF || !pickRows.length || !judgeRows.length) return { on: new Array(targets).fill(false), trees: new Array(targets).fill([]), record: null, trainedRows: n, reason: "too few rows" };
  const f = featuresOf(trainRows[0]).length;
  const F = new Float64Array(n * f);
  trainRows.forEach((row, i) => F.set(featuresOf(row), i * f));
  const edges = edgesOf(F, n, f);
  const Bn = new Uint8Array(n * f);
  for (let i = 0; i < n; i += 1) for (let j = 0; j < f; j += 1) Bn[i * f + j] = binOf(edges[j], F[i * f + j]);
  const feats = (/** @type {Row[]} */ rows) => rows.map((row) => featuresOf(row));
  const Fp = feats(pickRows);
  const Fj = feats(judgeRows);
  const base = (/** @type {Row[]} */ rows) => rows.map((row) => predict(row));
  const Pt = base(trainRows);
  const Pp = base(pickRows);
  const Pj = base(judgeRows);
  const rand = rng(seed);
  /** @type {GrowTreeOut[][]} */ const trees = [];
  /** @type {boolean[]} */ const on = [];
  /** @type {RecordRow[]} */ const record = [];
  for (let k = 0; k < targets; k += 1) {
    // the misses the trees learn from, clipped
    const res = new Float64Array(n);
    for (let i = 0; i < n; i += 1) res[i] = Math.max(-CLIP, Math.min(CLIP, trainRows[i].y[k] - Pt[i][k]));
    const g = Float64Array.from(res);
    const addP = new Float64Array(pickRows.length);
    let se0 = 0;
    pickRows.forEach((row, i) => {
      se0 += (/** @type {number[]} */ (row.y)[k] - Pp[i][k]) ** 2;
    });
    let bestSe = se0;
    let bestN = 0;
    /** @type {GrowTreeOut[]} */ const list = [];
    for (let t = 0; t < maxTrees; t += 1) {
      /** @type {number[]} */ const idx = [];
      for (let i = 0; i < n; i += 1) if (rand() < ROW_FRAC) idx.push(i);
      /** @type {number[]} */ const cols = [];
      for (let j = 0; j < f; j += 1) if (rand() < COL_FRAC) cols.push(j);
      const tree = growTree(Bn, f, edges, g, idx, cols);
      list.push(tree);
      for (let i = 0; i < n; i += 1) g[i] -= treeAtFlat(tree, F, i * f);
      let se = 0;
      for (let i = 0; i < pickRows.length; i += 1) {
        addP[i] += treeAt(tree, Fp[i]);
        se += (/** @type {number[]} */ (pickRows[i].y)[k] - Pp[i][k] - addP[i]) ** 2;
      }
      if (se < bestSe) {
        bestSe = se;
        bestN = t + 1;
      }
      if (t - bestN >= 30) break; // early stopping: thirty trees without a better choosing-half score
      await pause();
    }
    const kept = list.slice(0, bestN);
    // the measure: on the half that chose nothing
    let sj0 = 0;
    let sj1 = 0;
    judgeRows.forEach((row, i) => {
      const e0 = /** @type {number[]} */ (row.y)[k] - Pj[i][k];
      let add = 0;
      for (const tr of kept) add += treeAt(tr, Fj[i]);
      sj0 += e0 * e0;
      sj1 += (e0 - add) ** 2;
    });
    const gainPick = se0 > 0 ? (se0 - bestSe) / se0 : 0;
    const gainJudge = sj0 > 0 ? (sj0 - sj1) / sj0 : 0;
    const use = kept.length > 0 && gainPick >= MIN_GAIN && gainJudge > 0;
    on.push(use);
    trees.push(use ? kept : []);
    record.push({ trees: kept.length, gainPick: r4(gainPick), gainJudge: r4(gainJudge), judged: judgeRows.length, on: use });
  }
  return { on, trees, record, trainedRows: n, features: f };
}

/** Add the booster's correction to a prediction (σ units), for the targets where it is switched on. Mutates `p`. */
function addTo(/** @type {Float64Array} */ p, /** @type {Boost} */ boost, /** @type {Row} */ row) {
  if (!boost || !Array.isArray(boost.trees) || !boost.on || !boost.on.some(Boolean)) return p;
  const x = featuresOf(row);
  if (boost.features && x.length !== boost.features) return p; // trained on another list of inputs
  for (let k = 0; k < p.length && k < boost.trees.length; k += 1) {
    if (!boost.on[k]) continue;
    let add = 0;
    for (const t of boost.trees[k]) add += treeAt(t, x);
    p[k] += add;
  }
  return p;
}

/* ---- the nightly guard (8 Dec 2026) ----
   The trees are grown once, at training, on what the linear model of that day missed. The linear model then learns again
   every evening; the trees do not. So every evening the trees are also scored on the new sessions — which they never saw —
   with and without their correction, the evidence fading slowly. A target's trees stay on while they do no harm; when they
   start to add to the miss over at least GUARD_ROWS scored rows they are switched off, and they come back only when they cut
   the miss again by half of MIN_GAIN. Trees switched off at training (empty) never come back: they were never kept. */
const GUARD_ROWS = 20000;
const GUARD_FADE = 0.97;

/** Add one session's rows to the guard's evidence. `predict(row)` = the linear model's call as the live forecast makes it. */
function guardAdd(/** @type {{ n: number, se0: number[], se1: number[] } | null} */ acc, /** @type {Boost} */ boost, /** @type {Row[]} */ rows, /** @type {(row: Row) => Float64Array} */ predict) {
  const nT = boost && Array.isArray(boost.trees) ? boost.trees.length : 0;
  const a = acc || { n: 0, se0: new Array(nT).fill(0), se1: new Array(nT).fill(0) };
  if (!nT || !boost.trees.some((/** @type {{ f: number[], t: number[], v: number[] }[]} */ t) => Array.isArray(t) && t.length)) return a;
  for (const row of rows) {
    const x = featuresOf(row);
    if (boost.features && x.length !== boost.features) return a;
    const p = predict(row);
    let used = false;
    for (let k = 0; k < nT; k += 1) {
      const list = boost.trees[k];
      const y = row.y ? row.y[k] : NaN;
      if (!Array.isArray(list) || !list.length || !num(y) || !num(p[k])) continue;
      let add = 0;
      for (const t of list) add += treeAt(t, x);
      const e0 = y - p[k];
      a.se0[k] += e0 * e0;
      a.se1[k] += (e0 - add) ** 2;
      used = true;
    }
    if (used) a.n += 1;
  }
  return a;
}

/**
 * Fade the guard's old evidence (once per session learned).
 * @returns {{ n: number, se0: number[], se1: number[] } | null}
 */
function guardFade(/** @type {{ n: number, se0: number[], se1: number[] } | null} */ acc) {
  if (!acc) return acc;
  return { n: Math.round(acc.n * GUARD_FADE), se0: acc.se0.map((/** @type {number} */ v) => v * GUARD_FADE), se1: acc.se1.map((/** @type {number} */ v) => v * GUARD_FADE) };
}

/** Which targets' trees are on after the guard's evidence: `on` unchanged until there is enough of it. */
function guardDecide(/** @type {Boost} */ boost, /** @type {{ n: number, se0: number[], se1: number[] }} */ acc, /** @type {number} */ minRows = GUARD_ROWS) {
  if (!boost || !Array.isArray(boost.on)) return [];
  if (!acc || acc.n < minRows) return boost.on.slice();
  return boost.on.map((/** @type {boolean} */ was, /** @type {number} */ k) => {
    const list = boost.trees[k];
    if (!Array.isArray(list) || !list.length) return false;
    const s0 = acc.se0[k] || 0;
    const s1 = acc.se1[k] || 0;
    if (!(s0 > 0)) return was;
    const gain = (s0 - s1) / s0;
    return was ? gain >= 0 : gain >= MIN_GAIN / 2;
  });
}

/** The booster, for the screen: in use for which targets, and by how much it cut the miss on sessions it had not seen. */
function summaryOf(/** @type {Boost} */ boost, /** @type {string[]} */ names) {
  if (!boost || !boost.record) return null;
  return {
    trainedAt: boost.trainedAt || null,
    rows: boost.trainedRows,
    targets: boost.record.map((/** @type {RecordRow} */ r, /** @type {number} */ k) => ({
      target: names ? names[k] : k,
      on: Boolean(boost.on[k]),
      trees: r.trees,
      cutPct: r4(r.gainJudge * 100),
      // the nightly guard: the cut on the sessions learned since training (null until it has a record)
      sinceCutPct: boost.guard && boost.guard.se0 && boost.guard.se0[k] > 0 ? r4(((boost.guard.se0[k] - boost.guard.se1[k]) / boost.guard.se0[k]) * 100) : null,
      offByGuard: Boolean(r.on && !boost.on[k]),
    })),
    inUse: boost.on.filter(Boolean).length,
    guardRows: boost.guard ? boost.guard.n : 0,
  };
}

module.exports = { DEPTH, NODES, MIN_LEAF, MAX_TREES, SAMPLE, MIN_GAIN, rng, featuresOf, Reservoir, edgesOf, binOf, treeAt, treeAtFlat, growTree, trainBooster, addTo, summaryOf, guardAdd, guardFade, guardDecide };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<ReturnType<typeof growTree>>} GrowTreeOut */
/** @typedef {NonNullable<ReturnType<typeof summaryOf>>} SummaryOfOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof summaryOf>>["targets"]>[number]} SummaryOfTarget */
/** @typedef {{ x: number[] | Float64Array, y: number[] | Float64Array | null, s: number, bucket: number, sym?: string, t?: number, price?: number, sigma?: number, hi?: number, lo?: number, vwap?: number, date?: string, p?: Float64Array }} Row */
/** @typedef {{ x: Float64Array, y: Float64Array, s: number, bucket: number, sym: string }} TrainRow */
/** @typedef {{ trainRows: TrainRow[], pickRows: Row[], judgeRows: Row[], predict: (row: Row) => Float64Array, targets: number, pause?: () => Promise<unknown>, maxTrees?: number, seed?: number }} TrainBoosterArgs */
/** @typedef {{ on: boolean[], trees: GrowTreeOut[][], record: RecordRow[] | null, trainedRows: number, features?: number, trainedAt?: string, guard?: { n: number, se0: number[], se1: number[] }, reason?: string }} Boost */
/** @typedef {{ trees: number, gainPick?: number, gainJudge: number, judged?: number, on: boolean }} RecordRow */
