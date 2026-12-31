"use strict";
// The live-price update of the 5- and 15-minute forecast (8 Dec 2026): "the nowcast".
//
//   WHY      The forecaster (market/horizon.js) speaks from the close of the last finished 5-minute bar. Between two bar
//            closes the price keeps moving, and the forecast shown ignored it: at 10:33 the forecast for 10:40 still started
//            from the 10:30 close, though three of its ten minutes had already happened. What the price did in those minutes
//            is no longer a forecast. It is known.
//   HOW      The textbook answer for a price that wanders around a predictable drift (a Brownian bridge with drift). Once the
//            price at time t is known, the forecast for the target time T, as a move from the bar's close A, is
//               move  = a × (the move already made since A)  +  b × (the forecaster's own move)
//               miss  = the forecaster's usual miss × √v
//            with a = 1 and b = v = (T − t) ÷ (T − A), the share of the horizon still ahead. If the last price over-reacts
//            (a bounce between the buyers and the sellers) a comes out below 1; if the forecaster's move tends to come early
//            or late, b moves off the share left. Neither is assumed: both are measured, per horizon and per minute.
//   PROOF    Every evening the recorded sessions are replayed (server/recorder.js keeps every stock's price every minute):
//            for every stock, every 5-minute bar and every minute after its close, the forecaster's own call is set beside
//            the price at that minute and the price at the target. BEFORE a session is learned, three forecasts are scored
//            on it — the bar's own (what the screen showed until now), the plain bridge, and the bridge with the measured
//            a, b, v — so every gain is out of sample. The update leads the screen only once it has cut the miss at 5 AND
//            at 15 minutes by at least 0.2%, over at least 20,000 scored forecasts from at least 3 sessions; once leading it
//            stays while it does no harm. The stated chance of a rise gets its own calibration from the same replay.
//
// Pure arithmetic: no clock, no network, no records.

const H = require("./horizon");

const K = H.HORIZONS.length; // 5, 10, 15, 20, 30 minutes
const MINUTES = [1, 2, 3, 4, 5]; // minutes after the bar's close at which the price is read (the recorder reads once a minute)
const M = MINUTES.length;
const PRIOR = 400; // pseudo-rows pulling the measured a, b, v towards the bridge's until the record is long
const FADE = 0.97; // old sessions count a little less each session learned
const MIN_EVIDENCE = 20000;
const MIN_DAYS = 3;
const MIN_GAIN = 0.002;
const TEMPS = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.6, 1.8, 2];
const GROUPS = { short: [0, 1], long: [2, 3, 4] }; // the 5-minute headline reads 5 or 10 minutes ahead; the 15-minute one 15 or 20
const VERSION = 1;

const { num, r4 } = require("../figures");
const clip = (/** @type {number} */ x, /** @type {number} */ a) => (x > a ? a : x < -a ? -a : x);
const { onBand: tick } = require("./ticks"); // the stock's own price step (30 Dec 2026; it was 5 paise for every stock)
const groupOf = (/** @type {number} */ k) => (GROUPS.short.includes(k) ? "short" : "long");

/** The minute bucket of an elapsed time (minutes after the bar's close): 1…5, or 0 when it is outside what was measured. */
function bucketOf(/** @type {number} */ elapsedMin) {
  if (!num(elapsedMin) || elapsedMin < 0.25 || elapsedMin > 5.75) return 0;
  return Math.max(1, Math.min(5, Math.round(elapsedMin)));
}

/* ============================================================================ the record */

const emptyCell = () => ({ n: 0, fl: 0, oo: 0, om: 0, mm: 0, oy: 0, my: 0, yy: 0 });
const emptyEv = () => ({ n: 0, bar: 0, bridge: 0, fit: 0, hitNow: 0, hitBar: 0, nd: 0, coverBar: 0, coverNow: 0, nc: 0 });

function emptyModel() {
  return {
    version: VERSION,
    cells: Array.from({ length: K }, () => Array.from({ length: M }, emptyCell)),
    evidence: Array.from({ length: K }, () => Array.from({ length: M }, emptyEv)),
    // the stated chance of a rise, from the live price: log loss per temperature, and the calls by stated chance
    ll: { short: TEMPS.map(() => 0), long: TEMPS.map(() => 0) },
    bins: { short: H.BINS.slice(0, -1).map(() => [0, 0]), long: H.BINS.slice(0, -1).map(() => [0, 0]) },
    llN: { short: 0, long: 0 },
    mode: "bridge",
    leads: false,
    days: 0,
    rows: 0,
    lastDate: "",
    history: [],
    changed: null,
  };
}

/**
 * A stored record, made whole (a missing or older one starts empty).
 * @returns {Shape}
 */
function fromJSON(/** @type {Shape | null} */ o) {
  const m = emptyModel();
  if (!o || o.version !== VERSION || !Array.isArray(o.cells) || o.cells.length !== K) return m;
  return { ...m, ...o };
}

/* ============================================================================ the coefficients */

/** The bridge's own coefficients for a share of the horizon still ahead. */
const bridgeOf = (/** @type {number} */ fl) => ({ a: 1, b: fl, v: Math.max(0.02, fl) });

/** The measured coefficients of one cell (shrunk to the bridge's until the record is long), or the bridge's when too few rows. */
function fitCell(/** @type {CellRow | null} */ c) {
  if (!c || c.n < 50) return null;
  const fl = c.fl / c.n;
  const k0 = PRIOR;
  // min Σ (y − a·o − b·μ)² + k0·[(a − 1)² + (b − fl)²]
  const A11 = c.oo + k0;
  const A12 = c.om;
  const A22 = c.mm + k0;
  const r1 = c.oy + k0;
  const r2 = c.my + k0 * fl;
  const det = A11 * A22 - A12 * A12;
  if (!(Math.abs(det) > 1e-9)) return null;
  const a = Math.max(0.5, Math.min(1.2, (r1 * A22 - A12 * r2) / det));
  const b = Math.max(-0.5, Math.min(1.5, (A11 * r2 - A12 * r1) / det));
  return { a, b, v: varRatio(c, a, b, fl) };
}

/** The miss of  a·o + b·μ  as a share of the bar forecast's miss, shrunk towards the share left. */
function varRatio(/** @type {CellRow} */ c, /** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ fl) {
  const seNow = c.yy - 2 * a * c.oy - 2 * b * c.my + a * a * c.oo + 2 * a * b * c.om + b * b * c.mm;
  const seBar = c.yy - 2 * c.my + c.mm;
  const ratio = seBar > 0 ? Math.max(0, seNow) / seBar : fl;
  return Math.max(0.02, Math.min(1.2, (ratio * c.n + fl * PRIOR) / (c.n + PRIOR)));
}

/** The measured coefficients of a cell for a share left `fl` (whatever the mode), or null while the cell has too few rows. */
function fittedOf(/** @type {Shape} */ model, /** @type {number} */ k, /** @type {number} */ mi, /** @type {number} */ fl) {
  const c = model && model.cells && model.cells[k] ? model.cells[k][mi] : null;
  const f = fitCell(c);
  return f ? { ...f, b: f.b + (fl - /** @type {CellRow} */ (c).fl / /** @type {CellRow} */ (c).n) } : null; // the live share left differs a little from the cell's average
}

/** The coefficients to use in one cell for a share left `fl`: the measured ones in "fit" mode, else the bridge's (with a measured v). */
function coefOf(/** @type {Shape | null} */ model, /** @type {number} */ k, /** @type {number} */ mi, /** @type {number} */ fl) {
  const c = model && model.cells && model.cells[k] ? model.cells[k][mi] : null;
  if (model && model.mode === "fit") {
    const f = fittedOf(model, k, mi, fl);
    if (f) return f;
  }
  const br = bridgeOf(fl);
  if (c && c.n >= 50) br.v = varRatio(c, 1, br.b, fl);
  return br;
}

/** The probability temperature of a group: the best on the record, or 1 unless it clearly beats 1. */
function tempOf(/** @type {Shape | null} */ model, /** @type {string} */ group) {
  const ll = model && model.ll ? /** @type {Record<string, number[]>} */ (model.ll)[group] : null;
  if (!ll || (/** @type {Shape} */ (model).llN && /** @type {Record<string, number>} */ (/** @type {Shape} */ (model).llN)[group] < 2000)) return 1;
  let best = TEMPS.indexOf(1);
  const one = best;
  for (let i = 0; i < TEMPS.length; i += 1) if (ll[i] < ll[best]) best = i;
  return ll[one] > 0 && (ll[one] - ll[best]) / ll[one] >= MIN_GAIN ? TEMPS[best] : 1;
}

/* ============================================================================ learning from a replayed session */

/**
 * A session's accumulator. Every observation is first SCORED with `model` as it stood (out of sample), then added to the
 * session's own sums; merge() folds the session into the model afterwards.
 */
function newSession(/** @type {Shape} */ model) {
  return { model, cells: Array.from({ length: K }, () => Array.from({ length: M }, emptyCell)), ev: Array.from({ length: K }, () => Array.from({ length: M }, emptyEv)), ll: { short: TEMPS.map(() => 0), long: TEMPS.map(() => 0) }, llN: { short: 0, long: 0 }, bins: { short: H.BINS.slice(0, -1).map(() => [0, 0]), long: H.BINS.slice(0, -1).map(() => [0, 0]) }, rows: 0 };
}

/**
 * One observation: at `elapsed` minutes after a bar's close the price had moved `o` (the stock's usual 5-minute moves, from
 * the close); the forecaster had said `mu` for target k; the price at the target ended `y` from the close (same units).
 * `sd` (optional) is the forecaster's usual miss for that target and regime, `z` its 70% band multiplier.
 */
function observe(/** @type {Sess} */ sess, /** @type {number} */ k, /** @type {number} */ elapsed, /** @type {{ o: number, mu: number, y: number, sd?: number | null, z?: number | null }} */ { o, mu, y, sd = null, z = null }) {
  const mi = bucketOf(elapsed) - 1;
  if (mi < 0 || k < 0 || k >= K || ![o, mu, y].every(num)) return false;
  const span = H.HORIZONS[k] * 5;
  const left = span - elapsed;
  if (left < 0.5) return false; // the target time has (nearly) come: nothing left to forecast
  const fl = left / span;
  const cf = coefOf(sess.model, k, mi, fl); // as the screen would use it now (the mode as it stood)
  const br = bridgeOf(fl);
  const fitted = fittedOf(sess.model, k, mi, fl) || br; // the measured weights as they stood, scored whatever the mode
  const yBar = mu;
  const yBridge = o + br.b * mu;
  const yFit = fitted.a * o + fitted.b * mu;
  const yUse = cf.a * o + cf.b * mu;
  const e = sess.ev[k][mi];
  e.n += 1;
  e.bar += (y - yBar) ** 2;
  e.bridge += (y - yBridge) ** 2;
  e.fit += (y - yFit) ** 2;
  // direction from the price at that minute (what someone looking at the screen then would judge)
  if (y !== o) {
    e.nd += 1;
    if (Math.sign(yUse - o) === Math.sign(y - o)) e.hitNow += 1;
    if (Math.sign(yBar - o) === Math.sign(y - o)) e.hitBar += 1;
  }
  if (num(sd) && sd > 0 && num(z) && z > 0) {
    e.nc += 1;
    if (Math.abs(y - yBar) <= z * sd) e.coverBar += 1;
    const sNow = sd * Math.sqrt(cf.v);
    if (Math.abs(y - yUse) <= z * sNow) e.coverNow += 1;
    // the chance of a rise from the price at that minute, and how well each temperature would have stated it
    if (y !== o) {
      const g = groupOf(k);
      const up = y > o ? 1 : 0;
      const ratio = (yUse - o) / sNow;
      sess.llN[g] += 1;
      for (let i = 0; i < TEMPS.length; i += 1) {
        const p = Math.max(1e-6, Math.min(1 - 1e-6, H.phi(TEMPS[i] * ratio)));
        sess.ll[g][i] -= up ? Math.log(p) : Math.log(1 - p);
      }
      const pUp = H.phi(tempOf(sess.model, g) * ratio);
      const side = Math.max(pUp, 1 - pUp);
      const right = (pUp >= 0.5) === (up === 1) ? 1 : 0;
      for (let b = 0; b < H.BINS.length - 1; b += 1) {
        if (side >= H.BINS[b] && side < H.BINS[b + 1]) {
          sess.bins[g][b][0] += 1;
          sess.bins[g][b][1] += right;
          break;
        }
      }
    }
  }
  const c = sess.cells[k][mi];
  c.n += 1;
  c.fl += fl;
  c.oo += o * o;
  c.om += o * mu;
  c.mm += mu * mu;
  c.oy += o * y;
  c.my += mu * y;
  c.yy += y * y;
  sess.rows += 1;
  return true;
}

/** Fold a session into the model (old sessions fade), then decide the mode and whether the update leads. Returns the model. */
function merge(/** @type {Shape} */ model, /** @type {Sess} */ sess, /** @type {string} */ date) {
  const m = fromJSON(model);
  if (!sess.rows) {
    m.lastDate = date || m.lastDate;
    return m;
  }
  for (let k = 0; k < K; k += 1) {
    for (let i = 0; i < M; i += 1) {
      const c = m.cells[k][i];
      const s = sess.cells[k][i];
      for (const f of Object.keys(c)) /** @type {Record<string, number>} */ (c)[f] = /** @type {Record<string, number>} */ (c)[f] * FADE + /** @type {Record<string, number>} */ (s)[f];
      const e = m.evidence[k][i];
      const se = sess.ev[k][i];
      for (const f of Object.keys(e)) /** @type {Record<string, number>} */ (e)[f] = /** @type {Record<string, number>} */ (e)[f] * FADE + /** @type {Record<string, number>} */ (se)[f];
    }
  }
  for (const g of Object.keys(GROUPS)) {
    /** @type {Record<string, number[]>} */ (m.ll)[g] = /** @type {Record<string, number[]>} */ (m.ll)[g].map((/** @type {number} */ v, /** @type {number} */ i) => v * FADE + /** @type {Record<string, number[]>} */ (sess.ll)[g][i]);
    /** @type {Record<string, number>} */ (m.llN)[g] = /** @type {Record<string, number>} */ (m.llN)[g] * FADE + /** @type {Record<string, number>} */ (sess.llN)[g];
    /** @type {Record<string, number[][]>} */ (m.bins)[g] = /** @type {Record<string, number[][]>} */ (m.bins)[g].map((/** @type {number[]} */ [n, r], /** @type {number} */ b) => [n * FADE + /** @type {Record<string, number[][]>} */ (sess.bins)[g][b][0], r * FADE + /** @type {Record<string, number[][]>} */ (sess.bins)[g][b][1]]);
  }
  m.days += 1;
  m.rows += sess.rows;
  m.lastDate = date || m.lastDate;
  const day = gainsOf(sess.ev);
  m.history = [...(m.history || []), { date, rows: sess.rows, short: r4(day.short.gain), long: r4(day.long.gain) }].slice(-40);
  decide(m);
  return m;
}

/** The record's totals per group: rows, the miss of each forecast, and the gain of the update over the bar's forecast. */
function gainsOf(/** @type {EvidenceRowRow[][]} */ ev, /** @type {string} */ mode = "bridge") {
  /** @type {Record<string, Shape3>} */ const out = {};
  for (const [g, ks] of Object.entries(GROUPS)) {
    let n = 0;
    let bar = 0;
    let bridge = 0;
    let fit = 0;
    let hitNow = 0;
    let hitBar = 0;
    let nd = 0;
    let coverBar = 0;
    let coverNow = 0;
    let nc = 0;
    for (const k of ks) {
      for (const e of ev[k]) {
        n += e.n;
        bar += e.bar;
        bridge += e.bridge;
        fit += e.fit;
        hitNow += e.hitNow;
        hitBar += e.hitBar;
        nd += e.nd;
        coverBar += e.coverBar;
        coverNow += e.coverNow;
        nc += e.nc;
      }
    }
    const used = mode === "fit" ? fit : bridge;
    out[g] = {
      n: Math.round(n),
      gain: bar > 0 ? (bar - used) / bar : null,
      gainBridge: bar > 0 ? (bar - bridge) / bar : null,
      gainFit: bar > 0 ? (bar - fit) / bar : null,
      dirNow: nd > 0 ? hitNow / nd : null,
      dirBar: nd > 0 ? hitBar / nd : null,
      coverBar: nc > 0 ? coverBar / nc : null,
      coverNow: nc > 0 ? coverNow / nc : null,
    };
  }
  return out;
}
const gains = (/** @type {Shape} */ m) => gainsOf(m.evidence, m.mode);

/** The mode (measured coefficients only when they beat the plain bridge) and the lead (only on proof; kept while harmless). */
function decide(/** @type {Shape} */ m) {
  const b = gainsOf(m.evidence, "bridge");
  const fitBetter = ["short", "long"].every((k) => num(b[k].gainFit) && num(b[k].gainBridge) && b[k].gainFit - b[k].gainBridge >= MIN_GAIN / 2);
  m.mode = fitBetter ? "fit" : "bridge";
  const g = gainsOf(m.evidence, m.mode);
  const enough = g.short.n >= MIN_EVIDENCE && g.long.n >= MIN_EVIDENCE && m.days >= MIN_DAYS;
  const was = Boolean(m.leads);
  const need = was ? 0 : MIN_GAIN;
  const leads = enough && ["short", "long"].every((k) => num(g[k].gain) && g[k].gain >= need);
  if (leads !== was) m.changed = { to: leads ? "leads" : "does not lead", at: m.lastDate };
  m.leads = leads;
  return m;
}

/* ============================================================================ the forecast, updated with the price now */

/**
 * The forecaster's forecast (H.forecastFrom), updated with the live price.
 * @param fc     the bar's forecast: { anchor: { end, price }, sigma (%), horizons: { h: { at, pct, sd (%), z, … } }, reach }
 * @param live - { price, at (ms) } — the last traded price and when it was read
 * @param model  the stored record (coefficients, temperatures); null = the plain bridge
 * @param opts - { temp: [per horizon] the forecaster's own temperatures (used when the record has none), circuit: { upper, lower } }
 * Returns { at, price, elapsedMin, horizons: { h: … }, reach } or { reason }
 * @returns {UpdateResult}
 */
function update(/** @type {Fc} */ fc, /** @type {LivePriceOut} */ live, /** @type {Shape | null} */ model = null, /** @type {{ circuit?: { upper: number, lower: number } | null }} */ { circuit = null } = {}) {
  if (!fc || !fc.anchor || !fc.horizons) return { reason: "No forecast to update." };
  if (!live || !num(live.price) || live.price <= 0 || !num(live.at)) return { reason: "No live price for this stock just now." };
  const A = fc.anchor.end;
  const pA = fc.anchor.price;
  const sg = (fc.sigma || 0) / 100;
  if (!(sg > 0) || !(pA > 0)) return { reason: "No forecast to update." };
  const elapsed = (live.at - A) / 60000;
  const mi = bucketOf(elapsed) - 1;
  if (mi < 0) return { reason: elapsed < 0.25 ? "The bar has only just closed: the forecast already starts from the price now." : "The newest 5-minute bar is late, so the update waits for it." };
  const o = clip((live.price - pA) / pA / sg, 12);
  /** @type {Record<string, Horizon>} */ const horizons = {};
  for (const [hs, x] of Object.entries(fc.horizons)) {
    const h = Number(hs);
    const k = H.HORIZONS.indexOf(h);
    if (k < 0 || !num(x.at) || !num(x.pct)) continue;
    const span = (x.at - A) / 60000;
    const left = (x.at - live.at) / 60000;
    if (left < 0.5 || !(span > 0)) continue;
    const fl = left / span;
    const cf = coefOf(model, k, mi, fl);
    const mu = x.pct / 100 / sg;
    let y = cf.a * o + cf.b * mu;
    const s0 = num(x.sd) && x.sd > 0 ? x.sd / 100 / sg : 1;
    const s = s0 * Math.sqrt(cf.v);
    const z = num(x.z) && x.z > 0 ? x.z : 1.04;
    let price = pA * (1 + y * sg);
    let low = pA * (1 + (y - z * s) * sg);
    let high = pA * (1 + (y + z * s) * sg);
    /** @type {Note[]} */ const notes = [];
    if (circuit && num(circuit.upper) && circuit.upper > 0) {
      if (high > circuit.upper) high = circuit.upper;
      if (price > circuit.upper) price = circuit.upper;
    }
    if (circuit && num(circuit.lower) && circuit.lower > 0) {
      if (low < circuit.lower) low = circuit.lower;
      if (price < circuit.lower) price = circuit.lower;
    }
    y = (price / pA - 1) / sg;
    const temp = tempOf(model, groupOf(k));
    const pUp = H.phi((temp * (y - o)) / s);
    horizons[h] = {
      h,
      minutes: h * 5,
      at: x.at,
      price: tick(price),
      low: tick(Math.min(low, price)),
      high: tick(Math.max(high, price)),
      pct: r4(((price - live.price) / live.price) * 100), // from the price NOW
      fromClosePct: r4(y * sg * 100),
      pUp: r4(pUp), // the chance it ends above the price now
      sd: r4(s * sg * 100),
      z: r4(z),
      share: r4(fl),
      coef: { a: r4(cf.a), b: r4(cf.b), v: r4(cf.v) },
      notes,
    };
  }
  if (!Object.keys(horizons).length) return { reason: "The session is too close to its end for an update." };
  // the reach (the high and the low on the way): what is already traded since the close counts towards it
  /** @type {Record<string, Reach>} */ const reach = {};
  for (const [hs, r] of Object.entries(fc.reach || {})) {
    if (!r || !r.up || !r.down) continue;
    reach[hs] = { ...r, up: { ...r.up, price: tick(Math.max(r.up.price, live.price)) }, down: { ...r.down, price: tick(Math.min(r.down.price, live.price)) } };
  }
  return { at: live.at, price: live.price, anchorAt: A, anchorPrice: pA, elapsedMin: r4(elapsed), moveSincePct: r4(((live.price - pA) / pA) * 100), horizons, reach };
}

/** The record for a screen: whether the update leads, its gain at 5 and at 15 minutes, and the calls by stated chance. */
function summary(/** @type {Shape | null} */ model) {
  const m = fromJSON(model);
  const g = gains(m);
  const tidy = (/** @type {Shape3} */ x) => ({ n: x.n, gainPct: num(x.gain) ? r4(x.gain * 100) : null, dirNow: r4(x.dirNow), dirBar: r4(x.dirBar), coverBar: r4(x.coverBar), coverNow: r4(x.coverNow) });
  const binsOf = (/** @type {string} */ gname) => H.BINS.slice(0, -1).map((lo, b) => {
    const [n, r] = /** @type {Record<string, number[][]>} */ (m.bins)[gname][b];
    return { lo, hi: H.BINS[b + 1] > 1 ? 1 : H.BINS[b + 1], calls: Math.round(n), right: Math.round(r), acc: n >= 1 ? r4(r / n) : null };
  });
  return {
    leads: Boolean(m.leads),
    mode: m.mode,
    days: m.days,
    rows: m.rows,
    lastDate: m.lastDate || null,
    short: { ...tidy(g.short), temp: tempOf(m, "short"), bins: binsOf("short") },
    long: { ...tidy(g.long), temp: tempOf(m, "long"), bins: binsOf("long") },
    need: { rows: MIN_EVIDENCE, days: MIN_DAYS, gainPct: MIN_GAIN * 100 },
    history: (m.history || []).slice(-10),
    changed: m.changed || null,
  };
}

module.exports = { VERSION, MINUTES, PRIOR, FADE, MIN_EVIDENCE, MIN_DAYS, MIN_GAIN, TEMPS, GROUPS, bucketOf, emptyModel, fromJSON, fitCell, tempOf, newSession, observe, merge, gainsOf, decide, update, summary, groupOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../horizon").LivePriceOut} LivePriceOut */
/** @typedef {NonNullable<ReturnType<typeof summary>>} SummaryOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof summary>>["long"]>} SummaryLong */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof summary>>["short"]>} SummaryShort */
/** @typedef {NonNullable<ReturnType<typeof update>>} UpdateOut */
/** @typedef {{ version: number, cells: CellRow[][], evidence: EvidenceRowRow[][], ll: { short: number[], long: number[] }, bins: { short: number[][], long: number[][] }, llN: { short: number, long: number }, mode: string, leads: boolean, days: number, rows: number, lastDate: string, history: HistoryRow[], changed: { to: string, at: string } | null }} Shape */
/** @typedef {NonNullable<ReturnType<typeof emptyCell>>} EmptyCellOut */
/** @typedef {{ n: number, fl: number, oo: number, om: number, mm: number, oy: number, my: number, yy: number }} CellRow */
/** @typedef {NonNullable<ReturnType<typeof emptyEv>>} EmptyEvOut */
/** @typedef {{ n: number, bar: number, bridge: number, fit: number, hitNow: number, hitBar: number, nd: number, coverBar: number, coverNow: number, nc: number }} EvidenceRowRow */
/** @typedef {{ date: string, rows: number, short: number | null, long: number | null }} HistoryRow */
/** @typedef {{ model: Shape, cells: EmptyCellOut[][], ev: EmptyEvOut[][], ll: { short: number[], long: number[] }, llN: { short: number, long: number }, bins: { short: number[][], long: number[][] }, rows: number }} Sess */
/** @typedef {{ anchor: Anchor, sigma: number, bucket: number, x: Shape2, horizons: Record<string, Horizon>, reach: Record<string, Reach>, levels: Level[], day: { high: number, low: number, vwap: number } }} Fc */
/** @typedef {{ t: number, end: number, price: number, slot: number }} Anchor */
/** @typedef {{ r1: number, r3: number, r6: number, r12: number, fromOpen: number, gap: number, vwap: number, pos: number, rsi: number, vol: number, volDir: number, vnow: number, tOpen: number, tClose: number, m3: number, m6: number, prevDay: number, trend: number, clv: number, clv3: number, wick: number, z20: number, orb: number, r1sq: number, rsiX: number, dHigh: number, dLow: number, orb5: number, noise: number, mom30: number, tod1: number, tod3: number, rs: number, ema: number, er: number, pivot: number, pdx: number, cpr: number, gapGo: number, vwSide: number, sqz: number }} Shape2 */
/** @typedef {{ h: number, minutes: number, at: number, pct: number, price: number, low: number, high: number, pUp: number, sd: number, z: number, fromClosePct?: number, share?: number, coef?: { a: number, b: number, v: number }, notes?: Note[] }} Horizon */
/** @typedef {{ id: string, topic: string, title: string, stance: string, side: string, text: string, weight?: number, counts?: boolean }} Note */
/** @typedef {{ h: number, minutes: number, up: { pct?: number, price: number, sd?: number }, down: { pct?: number, price: number, sd?: number } }} Reach */
/** @typedef {{ name: string, price: number, side: string, distPct: number, p15: number, p30: number }} Level */
/** @typedef {{ n: number, gain: number | null, gainBridge: number | null, gainFit: number | null, dirNow: number | null, dirBar: number | null, coverBar: number | null, coverNow: number | null }} Shape3 */
/** @typedef {{ at?: number, price?: number, anchorAt?: number, anchorPrice?: number, elapsedMin?: number, moveSincePct?: number, horizons?: Record<string, Horizon>, reach?: Record<string, Reach>, reason?: string }} UpdateResult */
