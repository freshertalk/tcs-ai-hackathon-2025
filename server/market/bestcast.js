"use strict";
// The Desk's forecast for the next 5 and 15 minutes (11 Dec 2026, the owner: "based on all available data in KITE API and
// algorithms written for this platform … provide most accurate predictions for next 5 minutes and 15 minutes for each stock in
// Desk screen"). Pure arithmetic; the service is server/bestcast.js.
//
// WHAT IT DOES. The desk already has several forecasts of the same price at the same moment: the 15-minute forecaster
// (market/horizon.js: ridge regression and boosted trees on a million NIFTY 100 examples), its live-price update
// (market/nowcast.js), the consensus blend with its refiner and conformal band (market/consensus.js, market/refine.js) and the
// consensus moved by the live update. And there is always the honest baseline that is hard to beat over a few minutes: "the
// price stays where it is now". No one of them is best on every stock, every hour and every horizon, so they are COMBINED:
//
//   - forecast combination by inverse mean squared error (Bates & Granger 1969; Stock & Watson 2004): each forecast's weight
//     grows as its recent misses shrink; old misses fade (half-life of about 350 checks);
//   - shrunk toward a prior (the "forecast combination puzzle": learned weights are noisy, so they are pulled toward a fixed
//     choice until the evidence is large — Smith & Wallis 2009; Diebold & Shin 2019). The prior is what the desk already trusts:
//     the consensus as shown (it already switches to its blend and refiner only once proven), moved by the live-price update
//     when that update has proved itself on the recorded sessions;
//   - the chance of a rise is the same weighted pool of the forecasts' own chances (a linear opinion pool; "no change" says
//     50%); the lean it states is judged on the record;
//   - the band is the forecasts' bands, weighted, re-centred and scaled by adaptive conformal calibration (Gibbs & Candès 2021)
//     so a 70% band holds about 70% of outcomes on this desk.
//
// HONESTY. The learned weights lead only after 150 checks over 3 sessions AND only while the learned combination misses at
// least 2% less than the prior combination on the same forecasts; until then the prior leads and both are scored. Every check
// is in the stock's usual moves (percent miss ÷ (σ · √bars)), pooled across stocks, so a quiet and a wild stock count alike.
// Nothing here promises accuracy: the screen shows how often the forecast has really been right.

const CANDS = ["still", "forecaster", "update", "consensus", "consensusUpdated"];
const NAMES = {
  still: "No change (the price now)",
  forecaster: "The 15-minute forecaster",
  update: "The forecaster updated with the live price",
  consensus: "The consensus blend (with its refiner)",
  consensusUpdated: "The consensus moved by the live price",
};
const KEYS = ["5", "15"];
const LEAD = { 5: 2.5, 15: 15 }; // the target: the first 5-minute bar end at least this many minutes away (as the forecaster's own headlines)
const FADE = 0.998; // each new check: older misses keep 99.8% of their weight (half-life ≈ 350 checks)
const PRIOR_N = 300; // how many checks the prior is worth when learned weights are mixed with it
const PROOF = { checks: 150, sessions: 3, gain: 0.02 };
const TARGET = 0.7; // the band aims to hold 70% of outcomes
const ACI_STEP = 0.04;
const FLOOR = 1e-4;

const num = (x) => typeof x === "number" && Number.isFinite(x);
const r4 = (x) => (num(x) ? Math.round(x * 10000) / 10000 : null);
const round05 = (p) => Math.round(p * 20) / 20;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

function emptyHorizon() {
  const z = () => Object.fromEntries(CANDS.map((k) => [k, 0]));
  return {
    sse: z(), // faded sum of squared misses (usual moves), per forecast
    w: z(), // faded count of checks, per forecast
    raw: z(), // plain counts, per forecast
    comb: { prior: { sse: 0, w: 0 }, learned: { sse: 0, w: 0 } },
    checks: 0,
    days: [],
    scale: 1, // the band's conformal scale
    band: { n: 0, inside: 0 },
    lean: { n: 0, right: 0 }, // stated leans judged on direction
    leanBy: { slight: [0, 0], clear: [0, 0], strong: [0, 0] },
    still: { n: 0, sse: 0 }, // "no change", the yardstick
    shown: { n: 0, sse: 0, abs: 0 },
  };
}
function emptyModel() {
  return { version: 1, h: Object.fromEntries(KEYS.map((k) => [k, emptyHorizon()])), updatedAt: null };
}

/** Read the candidate forecasts for one target from the views of the forecaster (`hv`) and the consensus (`cv`). */
function candidatesOf({ hv, cv, key, now }) {
  if (!hv || !hv.available || !Array.isArray(hv.horizons)) return null;
  const lead = LEAD[key];
  const pick = hv.horizons.find((x) => Date.parse(x.at) >= now + lead * 60000 - 1000);
  if (!pick || !num(pick.price)) return null;
  const at = pick.at;
  const anchor = hv.anchor && num(hv.anchor.price) ? hv.anchor.price : null;
  const lp = hv.livePrice && num(hv.livePrice.price) && !hv.livePrice.stale ? hv.livePrice.price : null;
  const nowPrice = lp || anchor;
  if (!num(nowPrice) || nowPrice <= 0) return null;
  const c = {};
  const take = (x) => (x && num(x.price) && x.price > 0 ? { price: x.price, low: num(x.low) ? x.low : null, high: num(x.high) ? x.high : null, pUp: num(x.pUp) ? clamp(x.pUp, 0.01, 0.99) : 0.5 } : null);
  c.still = { price: nowPrice, low: null, high: null, pUp: 0.5 };
  c.forecaster = take(pick);
  const up = hv.nowcast && hv.nowcast.available && Array.isArray(hv.nowcast.horizons) ? hv.nowcast.horizons.find((x) => x.at === at) : null;
  if (up) c.update = take(up);
  const cs = cv && cv.available && Array.isArray(cv.horizons) ? cv.horizons.find((x) => x.at === at) || cv.horizons.find((x) => x.key === key) : null;
  if (cs && cs.at === at) {
    c.consensus = take(cs);
    // the consensus moved by what the live price added to the forecaster since the bar closed
    if (c.update && c.forecaster && c.consensus) {
      const d = c.update.price - c.forecaster.price;
      const lo = num(c.consensus.low) ? c.consensus.low + d : null;
      const hi = num(c.consensus.high) ? c.consensus.high + d : null;
      c.consensusUpdated = { price: c.consensus.price + d, low: lo, high: hi, pUp: c.update.pUp !== 0.5 ? clamp(c.consensus.pUp + (c.update.pUp - (c.forecaster.pUp || 0.5)), 0.01, 0.99) : c.consensus.pUp };
    }
  }
  for (const k of Object.keys(c)) if (!c[k]) delete c[k];
  const h = Math.max(1, Math.round(pick.minutes / 5));
  return { key, at, minutes: pick.minutes, h, nowPrice, anchor, sigmaPct: num(hv.sigmaPct) && hv.sigmaPct > 0 ? hv.sigmaPct : null, cands: c, updateLeads: Boolean(hv.nowcast && hv.nowcast.leads) };
}

/** The prior: what the desk already trusts (the consensus, moved by the live update once that has proved itself). */
function priorOf(cands, updateLeads) {
  const w = {};
  if (updateLeads && cands.consensusUpdated) w.consensusUpdated = 1;
  else if (cands.consensus) w.consensus = 1;
  else if (updateLeads && cands.update) w.update = 1;
  else if (cands.forecaster) w.forecaster = 1;
  else w.still = 1;
  return w;
}

/** Inverse-MSE weights over the forecasts at hand, from the faded record; null while a forecast has too few checks. */
function learnedOf(hz, cands) {
  const inv = {};
  let sum = 0;
  for (const k of Object.keys(cands)) {
    if (!(hz.w[k] >= 30)) return null; // every forecast at hand needs a record before it is weighed
    const mse = hz.sse[k] / hz.w[k];
    const v = 1 / Math.max(mse, FLOOR);
    inv[k] = v;
    sum += v;
  }
  if (!(sum > 0)) return null;
  return Object.fromEntries(Object.entries(inv).map(([k, v]) => [k, v / sum]));
}

const sessionsOf = (hz) => (hz.days || []).length;

/** Do the learned weights lead? (enough checks, sessions, and they miss clearly less than the prior on the same forecasts) */
function provenOf(hz) {
  const p = hz.comb.prior;
  const l = hz.comb.learned;
  if (hz.checks < PROOF.checks || sessionsOf(hz) < PROOF.sessions || !(p.w > 0) || !(l.w > 0)) return false;
  return l.sse / l.w <= (1 - PROOF.gain) * (p.sse / p.w);
}

/** The weights of both combinations for these forecasts: the prior, the learned (shrunk toward the prior) and which leads. */
function weightsOf(model, key, cands, updateLeads) {
  const hz = model.h[key];
  const prior = priorOf(cands, updateLeads);
  const inv = learnedOf(hz, cands);
  let learned = null;
  if (inv) {
    // how far the evidence outweighs the prior: by the plain number of checks (the faded count stops near 500, which would keep
    // the prior's share above a third for ever, however badly it misses)
    const n = Math.min(...Object.keys(cands).map((k) => hz.raw[k]));
    const lam = n / (n + PRIOR_N);
    learned = {};
    for (const k of Object.keys(cands)) learned[k] = r4((1 - lam) * (prior[k] || 0) + lam * inv[k]);
  }
  const leads = Boolean(learned && provenOf(hz));
  return { prior, learned, leads, used: leads ? learned : prior };
}

/** One combined forecast from weighted forecasts: centre, band (conformally scaled), chance of a rise, lean. */
function combine(cands, w, { scale = 1, nowPrice, circuit = null } = {}) {
  let price = 0;
  let pUp = 0;
  let tw = 0;
  let half = 0;
  let hw = 0;
  for (const [k, wk] of Object.entries(w)) {
    const c = cands[k];
    if (!c || !(wk > 0)) continue;
    price += wk * c.price;
    pUp += wk * c.pUp;
    tw += wk;
    if (num(c.low) && num(c.high) && c.high > c.low) {
      half += wk * ((c.high - c.low) / 2);
      hw += wk;
    }
  }
  if (!(tw > 0)) return null;
  price /= tw;
  pUp /= tw;
  // a band from the forecasts that have one (the "no change" forecast has none: the forecaster's band stands in)
  let h = hw > 0 ? half / hw : null;
  if (!num(h)) {
    const f = cands.forecaster || cands.consensus;
    h = f && num(f.low) && num(f.high) ? (f.high - f.low) / 2 : null;
  }
  let low = num(h) ? price - h * scale : null;
  let high = num(h) ? price + h * scale : null;
  if (circuit) {
    if (num(circuit.upper)) {
      price = Math.min(price, circuit.upper);
      if (num(high)) high = Math.min(high, circuit.upper);
    }
    if (num(circuit.lower)) {
      price = Math.max(price, circuit.lower);
      if (num(low)) low = Math.max(low, circuit.lower);
    }
  }
  const pct = num(nowPrice) && nowPrice > 0 ? ((price - nowPrice) / nowPrice) * 100 : 0;
  const p = Math.max(pUp, 1 - pUp);
  const tier = p >= 0.7 ? "strong" : p >= 0.6 ? "clear" : p >= 0.54 ? "slight" : "none";
  return { price: round05(price), low: num(low) ? round05(low) : null, high: num(high) ? round05(high) : null, pct: r4(pct), pUp: r4(pUp), lean: tier === "none" ? "none" : pUp >= 0.5 ? "up" : "down", tier };
}

const missOf = (pred, actual, nowPrice, sigmaPct, h) => (((pred - actual) / nowPrice) * 100) / (sigmaPct * Math.sqrt(h));

/**
 * Learn from one checked forecast. `rec` is what was kept: { key, h, nowPrice, sigmaPct, preds: {k: price}, prior: price,
 * learned: price|null, shown: { price, low, high, lean, tier } }; `actual` is the bar's close at the target.
 */
function learn(model, rec, actual, date) {
  const hz = model.h[rec.key];
  if (!hz || !num(actual) || actual <= 0 || !num(rec.nowPrice) || !num(rec.sigmaPct) || rec.sigmaPct <= 0) return false;
  const h = rec.h || 1;
  const m = (p) => clamp(missOf(p, actual, rec.nowPrice, rec.sigmaPct, h), -8, 8); // one wild bar does not rule the record
  for (const k of CANDS) {
    const p = rec.preds && rec.preds[k];
    if (!num(p)) continue;
    const e = m(p);
    hz.sse[k] = hz.sse[k] * FADE + e * e;
    hz.w[k] = hz.w[k] * FADE + 1;
    hz.raw[k] += 1;
  }
  if (num(rec.prior)) {
    const e = m(rec.prior);
    hz.comb.prior.sse = hz.comb.prior.sse * FADE + e * e;
    hz.comb.prior.w = hz.comb.prior.w * FADE + 1;
  }
  if (num(rec.learned)) {
    const e = m(rec.learned);
    hz.comb.learned.sse = hz.comb.learned.sse * FADE + e * e;
    hz.comb.learned.w = hz.comb.learned.w * FADE + 1;
  }
  const s = rec.shown || {};
  if (num(s.price)) {
    const e = m(s.price);
    hz.shown.n += 1;
    hz.shown.sse += e * e;
    hz.shown.abs += Math.abs(e);
  }
  if (rec.preds && num(rec.preds.still)) {
    const e = m(rec.preds.still);
    hz.still.n += 1;
    hz.still.sse += e * e;
  }
  // the band: held or not, and its scale nudged toward holding 70% (adaptive conformal calibration)
  if (num(s.low) && num(s.high)) {
    const inside = actual >= s.low && actual <= s.high;
    hz.band.n += 1;
    if (inside) hz.band.inside += 1;
    hz.scale = clamp(hz.scale * Math.exp(ACI_STEP * ((inside ? 0 : 1) - (1 - TARGET))), 0.5, 3);
  }
  // a stated lean, judged on direction against the price at the moment of the call
  if (s.lean === "up" || s.lean === "down") {
    const right = s.lean === "up" ? actual > rec.nowPrice : actual < rec.nowPrice;
    hz.lean.n += 1;
    if (right) hz.lean.right += 1;
    if (hz.leanBy[s.tier]) {
      hz.leanBy[s.tier][0] += 1;
      if (right) hz.leanBy[s.tier][1] += 1;
    }
  }
  hz.checks += 1;
  if (date && !hz.days.includes(date)) hz.days = [...hz.days, date].slice(-60);
  model.updatedAt = new Date().toISOString();
  return true;
}

/** The record of one horizon, for the screen. */
function summaryOf(model, key) {
  const hz = model.h[key];
  if (!hz) return null;
  const rmse = (sse, n) => (n > 0 ? r4(Math.sqrt(sse / n)) : null);
  const shownMiss = rmse(hz.shown.sse, hz.shown.n);
  const stillMiss = rmse(hz.still.sse, hz.still.n);
  const each = CANDS.map((k) => ({ key: k, name: NAMES[k], checks: hz.raw[k], miss: hz.w[k] > 0 ? rmse(hz.sse[k], hz.w[k]) : null }));
  return {
    checks: hz.checks,
    sessions: sessionsOf(hz),
    learnedLeads: provenOf(hz),
    proof: PROOF,
    miss: shownMiss, // root mean squared miss of what the screen showed, in the stock's usual moves
    stillMiss,
    // how much less the shown forecast missed than "no change" on the same checks (positive = better than standing still)
    skill: num(shownMiss) && num(stillMiss) && stillMiss > 0 ? r4(1 - shownMiss / stillMiss) : null,
    leanCalls: hz.lean.n,
    leanRight: hz.lean.n ? r4(hz.lean.right / hz.lean.n) : null,
    byTier: Object.fromEntries(Object.entries(hz.leanBy).map(([t, [n, right]]) => [t, { calls: n, right: n ? r4(right / n) : null }])),
    bandChecks: hz.band.n,
    bandHeld: hz.band.n ? r4(hz.band.inside / hz.band.n) : null,
    bandScale: r4(hz.scale),
    each,
  };
}

module.exports = { CANDS, NAMES, KEYS, LEAD, FADE, PRIOR_N, PROOF, TARGET, emptyModel, emptyHorizon, candidatesOf, priorOf, learnedOf, provenOf, weightsOf, combine, learn, summaryOf, missOf };
