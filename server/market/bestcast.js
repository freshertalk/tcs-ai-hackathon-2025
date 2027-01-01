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
// HONESTY. The learned weights lead only after 150 checks over 10 sessions AND only while the learned combination misses at
// least 2% less than the prior combination on the same forecasts; until then the prior leads and both are scored. Every check
// is in the stock's usual moves (percent miss ÷ (σ · √bars)), pooled across stocks, so a quiet and a wild stock count alike.
// Nothing here promises accuracy: the screen shows how often the forecast has really been right.
//
// 15 Dec 2026 (the owner: "5 minutes and 15 minutes predictions also not working properly … fix the issue"). The whole chain
// was walked every 30 seconds through made-up sessions (docs/architecture/36-desk-forecast-from-now.md). Four faults, four fixes:
//
//   1. FROM THE PRICE NOW. The forecaster and the consensus speak from the close of the last 5-minute bar, and that was what
//      led until the learned weights had proved themselves — while the screen measured the forecast from the price NOW. Four
//      minutes into a bar the "forecast" was mostly a stale price: it missed about 20% MORE than "no change" at 5 minutes and
//      its band held 63% instead of 70%. Now what leads is the same trusted forecast CARRIED onto the price now: the share of
//      its move that the time left stands for, from the live price (the Brownian bridge with drift of market/nowcast.js, no
//      learned number in it). The record overrules the arithmetic: a carried forecast measured to miss clearly more than its
//      bar-close twin (60 checks each) gives way to it. When the forecaster's own update is not at hand (a late bar), the
//      same carry is worked out here.
//   2. ONE LEAN. Every forecast's chance of a rise is now the chance of ending above the price NOW (a bar-close chance is
//      moved by how far the price has run since the close), and a lean that points against the shown price is not stated.
//   3. THE SIZE OF THE MOVE is calibrated on the record (Mincer & Zarnowitz 1969: the outcome regressed on the forecast move,
//      through the origin, pulled toward 1 until there are checks). Forecast moves that the outcomes do not follow shrink
//      toward "no change"; so after its first hundred checks the shown forecast cannot stay worse than standing still.
//   4. CHECKED ACROSS THE BAR. A forecast was kept once per bar, about a minute after the close — its best moment. A stock
//      open on the Desk is now also checked in the middle and at the end of the bar, and the record says how each does.

const CANDS = ["still", "forecaster", "update", "consensus", "consensusUpdated"];
/** @type {Record<string, string>} */ const NAMES = {
  still: "No change (the price now)",
  forecaster: "The 15-minute forecaster",
  update: "The forecaster updated with the live price",
  consensus: "The consensus blend (with its refiner)",
  consensusUpdated: "The consensus moved by the live price",
};
const KEYS = ["5", "15"];
/** @type {Record<string, number>} */ const LEAD = { 5: 2.5, 15: 15 }; // the target: the first 5-minute bar end at least this many minutes away (as the forecaster's own headlines)
const FADE = 0.998; // each new check: older misses keep 99.8% of their weight (half-life ≈ 350 checks)
const PRIOR_N = 300; // how many checks the prior is worth when learned weights are mixed with it
const PROOF = { checks: 150, sessions: 10, gain: 0.02 }; // 10 sessions (30 Dec 2026; it was 3): thirty stocks checked together are one piece of evidence
const TARGET = 0.7; // the band aims to hold 70% of outcomes
// 28 Dec 2026: 0.04 → 0.005. Thirty stocks are checked at the same moment and miss together, so at 0.04 one market-wide swing moved the band
// by a third and the next quiet bars moved it back: over ten real days the 15-minute band ran between 0.57 and 2.07 times its proper width,
// and its interval score was 6.5% worse than with this step. Both hold 70%.
const ACI_STEP = 0.005;
const FLOOR = 1e-4;
// 15 Dec 2026
/** @type {Record<string, string>} */ const LIVE_OF = { forecaster: "update", consensus: "consensusUpdated" }; // a bar-close forecast and its twin from the price now
const HARM = { checks: 60, worse: 1.04 }; // the twin gives way only when measured to miss clearly more (2% in root mean square)
// 30 Dec 2026: how much of a forecast move the outcomes follow is judged on SESSIONS. It was a fading record of about 500 checks,
// a third of one session (thirty stocks are checked at every bar and move together), so it answered to the last market-wide swing:
// that afternoon it stood at 0 for 5 minutes (nothing kept) and at 1.25 for 15 (every move stretched by a quarter). On made-up
// markets it sat at one of its two limits half of the time whatever the truth was, and missed more than this in all eight.
const MZ_DAYS = 20; // sessions kept
const MZ_MIN_DAYS = 3; // until then a move is shown as forecast
const MZ_DAY_CHECKS = 30; // a session counts once it has this many checks
const MZ_PRIOR = 0.5; // how far from 1 the share may well be before anything is measured (one standard deviation)
const PHASES = ["early", "middle", "late"]; // thirds of the 5-minute bar in which a forecast was made
const Z70 = 1.04; // a 70% band is ±1.04 standard deviations
// 30 Dec 2026: THE LEAN ANSWERS TO THE RECORD TOO. After seven live sessions the stated leans had been right LESS often than a coin
// (15 minutes: 49.5% of 670 "slight" calls, 35% of 71 "clear" ones), and the screen went on stating them beside that record. The size
// of the move was already calibrated on the record (MZ above); now so is the lean: every lean the arithmetic comes to is judged,
// stated or not, on a record that fades (about 330 calls count), and while leans of that strength have been right less than half the
// time they are HELD BACK: the forecast says "no lean". They come back once the record shows 53% (the gap stops a lean that is right
// half the time from flickering on and off). A strength with fewer than 60 judged calls of its own goes by every strength together.
const TIERS = ["slight", "clear", "strong"];
const LEAN_FADE = 0.997;
const HOLD = { calls: 60, below: 0.5, release: 0.53 };

const { num, r4, clamp } = require("../figures");
const { onBand: round05 } = require("./ticks"); // the stock's own price step (30 Dec 2026; it was 5 paise for every stock)

/** The normal distribution's cumulative probability (Abramowitz & Stegun 26.2.17, error below 1e-7). */
function phi(/** @type {number} */ x) {
  if (!num(x)) return 0.5;
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
/** Its inverse (Acklam's rational approximation, error below 1.2e-9 in relative terms). */
function probit(/** @type {number} */ p) {
  if (!num(p)) return 0;
  const q = clamp(p, 1e-6, 1 - 1e-6);
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  if (q < 0.02425) {
    const u = Math.sqrt(-2 * Math.log(q));
    return (((((c[0] * u + c[1]) * u + c[2]) * u + c[3]) * u + c[4]) * u + c[5]) / ((((d[0] * u + d[1]) * u + d[2]) * u + d[3]) * u + 1);
  }
  if (q > 1 - 0.02425) {
    const u = Math.sqrt(-2 * Math.log(1 - q));
    return -(((((c[0] * u + c[1]) * u + c[2]) * u + c[3]) * u + c[4]) * u + c[5]) / ((((d[0] * u + d[1]) * u + d[2]) * u + d[3]) * u + 1);
  }
  const u = q - 0.5;
  const r = u * u;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * u) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** A new record; `help` and `scaleBy` are added by ensure(). @returns {EmptyHorizonOut} */
function emptyHorizon() {
  const z = () => Object.fromEntries(CANDS.map((k) => [k, 0]));
  return /** @type {EmptyHorizonOut} */ (/** @type {unknown} */ ({
    sse: z(), // faded sum of squared misses (usual moves), per forecast
    w: z(), // faded count of checks, per forecast
    raw: z(), // plain counts, per forecast
    comb: { prior: { sse: 0, w: 0 }, learned: { sse: 0, w: 0 }, lead: { sse: 0, w: 0 } }, // `lead`: what leads before the learned weights (15 Dec 2026)
    mz: { dd: 0, dy: 0, n: 0 }, // the forecast move against the outcome (faded sums): the size of the move, calibrated
    ph: PHASES.map(() => ({ n: 0, sse: 0, still: 0, band: 0, inside: 0 })), // what the screen showed, by third of the bar
    checks: 0,
    days: [],
    scale: 1, // the band's conformal scale
    step: ACI_STEP,
    band: { n: 0, inside: 0 },
    lean: { n: 0, right: 0 }, // stated leans judged on direction
    leanDays: {}, // 28 Dec 2026: the same by session, { date: [n, right] }, the last 60
    leanBy: { slight: [0, 0], clear: [0, 0], strong: [0, 0] },
    leanSh: { slight: [0, 0], clear: [0, 0], strong: [0, 0] }, // 30 Dec 2026: every lean the arithmetic came to, stated or held back, faded: [calls, right]
    leanHold: {}, // …and the strengths held back now
    still: { n: 0, sse: 0 }, // "no change", the yardstick
    shown: { n: 0, sse: 0, abs: 0 },
  }));
}
/** @returns {EmptyModelOut} */
function emptyModel() {
  return { version: 1, h: Object.fromEntries(KEYS.map((k) => [k, emptyHorizon()])), updatedAt: null };
}
/** A record kept before 15 Dec 2026 gets the new counters (its checks and weights stay). */
function ensure(/** @type {EmptyHorizonOut} */ hz) {
  if (!hz) return hz;
  if (!hz.comb.lead) hz.comb.lead = { sse: 0, w: 0 };
  if (!hz.mz) hz.mz = /** @type {EmptyHorizonOut['mz']} */ ({ n: 0 });
  if (!Array.isArray(hz.mz.days)) hz.mz = { n: hz.mz.n || 0, days: [] }; // [{ d: session, dd, dy, n }], oldest first
  if (!hz.leanDays) hz.leanDays = {};
  if (!hz.help) hz.help = { days: {}, on: false }; // 31 Dec 2026: the evidence desk's lean, { date: [calls, right] }
  if (!hz.leanSh) {
    // 30 Dec 2026: the fading record starts from the stated record so far (at most 300 calls of each strength)
    hz.leanSh = Object.fromEntries(
      TIERS.map((t) => {
        const [n, right] = (hz.leanBy && hz.leanBy[t]) || [0, 0];
        const m = Math.min(n, 300);
        return [t, [m, n > 0 ? (right / n) * m : 0]];
      })
    );
    hz.leanHold = {};
    refreshHold(hz);
  }
  if (!Array.isArray(hz.ph) || hz.ph.length !== PHASES.length) hz.ph = PHASES.map(() => ({ n: 0, sse: 0, still: 0, band: 0, inside: 0 }));
  // the band's scale per third of the bar (each starts from the scale learned so far)
  if (!Array.isArray(hz.scaleBy) || hz.scaleBy.length !== PHASES.length) hz.scaleBy = PHASES.map(() => (num(hz.scale) ? hz.scale : 1));
  // a scale thrown about by the old step starts again from the forecasts' own bands
  if (hz.step !== ACI_STEP) Object.assign(hz, { step: ACI_STEP, scale: 1, scaleBy: PHASES.map(() => 1) });
  return hz;
}

/**
 * A bar-close forecast carried onto the price now: the share of its move that the time left stands for (`fl`), from the live
 * price; its band narrows with the square root of that share, and so does its lean (less time, less drift, less doubt).
 */
function carry(/** @type {Horizon} */ base, /** @type {{ anchor: number, nowPrice: number, fl: number }} */ { anchor, nowPrice, fl }) {
  if (!base || !num(anchor) || !num(nowPrice) || !num(fl)) return null;
  const price = nowPrice + (base.price - anchor) * fl;
  if (!(price > 0)) return null;
  const half = num(base.low) && num(base.high) && base.high > base.low ? ((base.high - base.low) / 2) * Math.sqrt(fl) : null;
  return { price, low: half === null ? null : price - half, high: half === null ? null : price + half, pUp: clamp(phi(probit(base.pUp) * Math.sqrt(fl)), 0.01, 0.99), carried: true };
}

/** Read the candidate forecasts for one target from the views of the forecaster (`hv`) and the consensus (`cv`). */
function candidatesOf(/** @type {{ hv: Hv, cv: { available: boolean, horizons: Horizon[] }, key: string, now: number }} */ { hv, cv, key, now }) {
  if (!hv || !hv.available || !Array.isArray(hv.horizons)) return null;
  const lead = LEAD[key];
  const pick = hv.horizons.find((x) => Date.parse(/** @type {string} */ (x.at)) >= now + lead * 60000 - 1000);
  if (!pick || !num(pick.price)) return null;
  const at = pick.at;
  const anchor = hv.anchor && num(hv.anchor.price) ? hv.anchor.price : null;
  const lp = hv.livePrice && num(hv.livePrice.price) && !hv.livePrice.stale ? hv.livePrice.price : null;
  const nowPrice = lp || anchor;
  if (!num(nowPrice) || nowPrice <= 0) return null;
  /** @type {Record<string, Cand>} */ const c = {};
  const take = (/** @type {Horizon} */ x) => (x && num(x.price) && x.price > 0 ? { price: x.price, low: num(x.low) ? x.low : null, high: num(x.high) ? x.high : null, pUp: num(x.pUp) ? clamp(x.pUp, 0.01, 0.99) : 0.5 } : null);
  c.still = { price: nowPrice, low: null, high: null, pUp: 0.5 };
  c.forecaster = /** @type {Cand} */ (take(pick));
  const up = hv.nowcast && hv.nowcast.available && Array.isArray(hv.nowcast.horizons) ? hv.nowcast.horizons.find((x) => x.at === at) : null;
  if (up) c.update = /** @type {Cand} */ (take(up));
  // 15 Dec 2026: the share of the forecast's time still ahead (1 at the bar's close), for carrying a bar-close forecast onto
  // the price now when the forecaster's own update is not at hand (a late bar, the first seconds after a close)
  const atMs = Date.parse(/** @type {string} */ (at));
  const anchorAt = hv.anchor && hv.anchor.at ? Date.parse(hv.anchor.at) : NaN;
  const fl = num(anchorAt) && atMs > anchorAt && atMs > now ? clamp((atMs - now) / (atMs - anchorAt), 0.05, 1) : 1;
  const live = Boolean(lp && num(anchor));
  if (live && !c.update && c.forecaster) c.update = /** @type {Cand} */ (carry(/** @type {Horizon} */ (/** @type {unknown} */ (c.forecaster)), { anchor: /** @type {number} */ (anchor), nowPrice, fl }));
  const cs = cv && cv.available && Array.isArray(cv.horizons) ? cv.horizons.find((x) => x.at === at) || cv.horizons.find((x) => x.key === key) : null;
  if (cs && cs.at === at) {
    c.consensus = /** @type {Cand} */ (take(cs));
    // the consensus moved by what the live price added to the forecaster since the bar closed
    if (c.update && c.forecaster && c.consensus) {
      const d = c.update.price - c.forecaster.price;
      const lo = num(c.consensus.low) ? c.consensus.low + d : null;
      const hi = num(c.consensus.high) ? c.consensus.high + d : null;
      c.consensusUpdated = { price: c.consensus.price + d, low: lo, high: hi, pUp: c.update.pUp !== 0.5 ? clamp(c.consensus.pUp + (c.update.pUp - (c.forecaster.pUp || 0.5)), 0.01, 0.99) : c.consensus.pUp };
    }
  }
  for (const k of Object.keys(c)) if (!c[k]) delete c[k];
  const ev = cs && cs.at === at && cs.parts ? cs.parts.evidence : null;
  const help = ev && (ev.lean === "up" || ev.lean === "down") ? ev.lean : null; // 31 Dec 2026: which way the evidence desk leans
  const h = Math.max(1, Math.round(Number(pick.minutes) / 5));
  const sigmaPct = num(hv.sigmaPct) && hv.sigmaPct > 0 ? hv.sigmaPct : null;
  // ONE LEAN (15 Dec 2026): a bar-close forecast states the chance of ending above the bar's CLOSE; every chance here is the
  // chance of ending above the price NOW, so it is moved by how far the price has run since (in the forecast's own spread)
  if (live && nowPrice !== anchor) {
    for (const k of Object.keys(LIVE_OF)) {
      const x = c[k];
      if (!x) continue;
      const sd = num(x.low) && num(x.high) && x.high > x.low ? (x.high - x.low) / 2 / Z70 : sigmaPct ? ((nowPrice * sigmaPct) / 100) * Math.sqrt(h) : null;
      if (!(Number(sd) > 0)) continue;
      c[k] = { ...x, pUpBar: x.pUp, pUp: clamp(phi(probit(x.pUp) + (Number(anchor) - nowPrice) / Number(sd)), 0.01, 0.99) };
    }
  }
  return { key, at, minutes: pick.minutes, h, nowPrice, anchor, sigmaPct, cands: c, updateLeads: Boolean(hv.nowcast && hv.nowcast.leads), live, fl: r4(fl), help };
}

/** The prior: what the desk already trusts (the consensus, moved by the live update once that has proved itself). */
function priorOf(/** @type {CandidatesOfCands} */ cands, /** @type {boolean} */ updateLeads) {
  /** @type {Record<string, number>} */ const w = {};
  if (updateLeads && cands.consensusUpdated) w.consensusUpdated = 1;
  else if (cands.consensus) w.consensus = 1;
  else if (updateLeads && cands.update) w.update = 1;
  else if (cands.forecaster) w.forecaster = 1;
  else w.still = 1;
  return w;
}

const mseOf = (/** @type {EmptyHorizonOut} */ hz, /** @type {string} */ k) => (hz && hz.w[k] > 0 ? hz.sse[k] / hz.w[k] : null);

/** Has the record shown that a forecast from the price now misses clearly more than its bar-close twin? */
function twinHarms(/** @type {EmptyHorizonOut} */ hz, /** @type {string} */ base, /** @type {string} */ twin) {
  if (!hz || !(hz.raw[base] >= HARM.checks) || !(hz.raw[twin] >= HARM.checks)) return false;
  return Number(mseOf(hz, twin)) > HARM.worse * Number(mseOf(hz, base));
}

/**
 * What leads before the learned weights do (15 Dec 2026): the prior, CARRIED onto the price now — its twin made from the live
 * price — unless the record says the twin misses clearly more. `by` says which: "carried" or "prior".
 */
function leadOf(/** @type {EmptyHorizonOut} */ hz, /** @type {CandidatesOfCands} */ cands, /** @type {boolean} */ updateLeads) {
  const prior = priorOf(cands, updateLeads);
  const base = Object.keys(prior)[0];
  const twin = LIVE_OF[base];
  if (!twin || !cands[twin] || twinHarms(hz, base, twin)) return { w: prior, by: "prior" };
  return { w: { [twin]: 1 }, by: "carried" };
}

/** The forecasts that may be mixed: a bar-close forecast steps aside for its twin from the price now (unless the record says otherwise). */
function mixable(/** @type {EmptyHorizonOut} */ hz, /** @type {CandidatesOfCands} */ cands) {
  return Object.keys(cands).filter((k) => {
    const twin = LIVE_OF[k];
    return !(twin && cands[twin] && !twinHarms(hz, k, twin));
  });
}

/** Inverse-MSE weights over the forecasts at hand, from the faded record; null while a forecast has too few checks. */
function learnedOf(/** @type {EmptyHorizonOut} */ hz, /** @type {CandidatesOfCands} */ cands) {
  /** @type {Record<string, number>} */ const inv = {};
  let sum = 0;
  const keys = mixable(hz, cands);
  for (const k of keys) {
    if (!(hz.w[k] >= 30)) return null; // every forecast at hand needs a record before it is weighed
    const mse = hz.sse[k] / hz.w[k];
    const v = 1 / Math.max(mse, FLOOR);
    inv[k] = v;
    sum += v;
  }
  if (!(sum > 0)) return null;
  // a forecast that stepped aside keeps a place in the list, at nothing
  return Object.fromEntries(Object.keys(cands).map((k) => [k, k in inv ? inv[k] / sum : 0]));
}

/**
 * The size of the move, calibrated (Mincer & Zarnowitz 1969): how much of a forecast move the outcomes have really followed
 * (their regression on the forecast move, through the origin, over the kept sessions). Its error is measured from how the
 * sessions differ, and it is pulled toward 1 by that much. Between 0 (the forecast moves told nothing: "no change" is shown)
 * and 1 (a move is never stretched).
 */
function betaOf(/** @type {EmptyHorizonOut} */ hz) {
  const days = ((hz && hz.mz && hz.mz.days) || []).filter((/** @type {Shape} */ x) => x.n >= MZ_DAY_CHECKS && x.dd > 0);
  const k = days.length;
  if (k < MZ_MIN_DAYS) return 1;
  const dd = days.reduce((/** @type {number} */ a, /** @type {Shape} */ x) => a + x.dd, 0);
  const share = days.reduce((/** @type {number} */ a, /** @type {Shape} */ x) => a + x.dy, 0) / dd;
  const err = Math.sqrt((days.reduce((/** @type {number} */ a, /** @type {Shape} */ x) => a + (x.dy - share * x.dd) ** 2, 0) * k) / (k - 1)) / dd;
  const lam = MZ_PRIOR ** 2 / (MZ_PRIOR ** 2 + err ** 2);
  return r4(clamp(1 + lam * (share - 1), 0, 1));
}
/** One checked forecast into its session's sums: the move forecast from the price now, and the move that came (in usual moves). */
function intoShare(/** @type {EmptyHorizonOut} */ hz, /** @type {Rec} */ rec, /** @type {number} */ actual, /** @type {string} */ date) {
  if (!num(rec.raw) || !date) return false;
  const m = (/** @type {number} */ p) => clamp(missOf(p, actual, rec.nowPrice, rec.sigmaPct, rec.h || 1), -8, 8);
  const y = -m(rec.nowPrice);
  const d = m(rec.raw) + y;
  const days = hz.mz.days;
  let day = days.find((/** @type {Shape} */ x) => x.d === date);
  if (!day) {
    day = { d: date, dd: 0, dy: 0, n: 0 };
    days.push(day);
    days.sort((/** @type {Shape} */ a, /** @type {Shape} */ b) => (a.d < b.d ? -1 : 1));
    if (days.length > MZ_DAYS) days.splice(0, days.length - MZ_DAYS);
  }
  day.dd += d * d;
  day.dy += d * y;
  day.n += 1;
  hz.mz.n += 1;
  return true;
}
/** A model from before 30 Dec 2026 has no sessions: they are counted from the forecasts still kept, each with what came. */
function seedShares(/** @type {EmptyModelOut} */ model, /** @type {Rec[]} */ recs) {
  let n = 0;
  for (const key of KEYS) {
    const hz = ensure(model.h[key]);
    if (!hz || hz.mz.seeded) continue;
    hz.mz.seeded = true;
    if (hz.mz.days.length) continue;
    hz.mz.n = 0;
    for (const r of recs) if (r && r.key === key && r.settled && num(r.actual) && r.actual > 0 && num(r.nowPrice) && num(r.sigmaPct) && r.sigmaPct > 0 && intoShare(hz, r, r.actual, r.date)) n += 1;
  }
  return n;
}

const sessionsOf = (/** @type {EmptyHorizonOut} */ hz) => (hz.days || []).length;

/** How often leans of this strength have been right lately: the strength's own record, or every strength together until it has one. */
function leanRateOf(/** @type {EmptyHorizonOut} */ hz, /** @type {string} */ tier) {
  const sh = hz && hz.leanSh;
  if (!sh || !sh[tier]) return null;
  const own = sh[tier];
  if (own[0] >= HOLD.calls) return { calls: Math.round(own[0]), right: r4(own[1] / own[0]), of: tier };
  const n = TIERS.reduce((a, t) => a + sh[t][0], 0);
  const right = TIERS.reduce((a, t) => a + sh[t][1], 0);
  return n >= HOLD.calls ? { calls: Math.round(n), right: r4(right / n), of: "all" } : null;
}
/** Hold a strength back below half, let it out again at 53%; between the two it stays as it was. */
function refreshHold(/** @type {EmptyHorizonOut} */ hz) {
  for (const t of TIERS) {
    const r = leanRateOf(hz, t);
    if (!r) continue;
    if (r.right < HOLD.below) hz.leanHold[t] = true;
    else if (r.right >= HOLD.release) hz.leanHold[t] = false;
  }
}
/**
 * Is a lean of this strength held back now? null, or the record that holds it: { tier, calls, right, of }.
 * @returns {HeldOfResult | null}
 */
function heldOf(/** @type {EmptyModelOut} */ model, /** @type {string} */ key, /** @type {string} */ tier) {
  const hz = ensure(model.h[key]);
  if (!hz || !hz.leanHold[tier]) return null;
  const r = leanRateOf(hz, tier);
  return r ? { tier, ...r } : null;
}
/**
 * The forecast as it is stated (30 Dec 2026): its lean stands unless the record holds leans of that strength back, and then the
 * chance of a rise is the coin the record says it is. `would` keeps what the arithmetic came to, so it goes on being judged.
 * @returns {Base}
 */
function stated(/** @type {EmptyModelOut} */ model, /** @type {string} */ key, /** @type {Base} */ shown) {
  if (!shown) return shown;
  if (shown.lean !== "up" && shown.lean !== "down") return { ...shown, held: null };
  const held = heldOf(model, key, shown.tier);
  if (!held) return { ...shown, held: null };
  return { ...shown, lean: "none", tier: "none", pUp: 0.5, would: { lean: shown.lean, tier: shown.tier, pUp: shown.pUp }, held };
}

/**
 * THE EVIDENCE DESK'S LEAN (31 Dec 2026). The evidence desk reads the same stock at the same minute and says which side it leans to;
 * that never reached the Desk's own forecast, whose leans the record held back. It is now kept beside every forecast and judged
 * from the price on the screen, and it is stated where the forecast itself has no lean, but only while its own record carries it:
 * 200 calls over 10 sessions, 53% right, above half by more than three errors counted by session (stocks move together). It goes
 * out again by itself below 51.5% or under two errors. Its chance is what the record says, drawn half-way to a coin, never more.
 */
const HELP = { calls: 200, sessions: 10, right: 0.53, t: 3, out: 0.515, outT: 2, keep: 40, name: "the evidence desk" };
function helpRecord(/** @type {EmptyHorizonOut} */ hz) {
  const days = Object.values((hz.help && hz.help.days) || {});
  const calls = days.reduce((a, d) => a + d[0], 0);
  if (!calls) return { calls: 0, right: null, sessions: 0, t: null };
  const p = days.reduce((a, d) => a + d[1], 0) / calls;
  const err = Math.sqrt(days.reduce((a, d) => a + (d[1] - p * d[0]) ** 2, 0)) / calls;
  return { calls, right: r4(p), sessions: days.length, t: err > 0 ? r4((p - 0.5) / err) : null };
}
function intoHelp(/** @type {EmptyHorizonOut} */ hz, /** @type {string | null} */ side, /** @type {number} */ from, /** @type {number} */ actual, /** @type {string} */ date) {
  if ((side !== "up" && side !== "down") || !date || !(from > 0) || !(actual > 0) || Math.abs(actual / from - 1) < 1e-6) return false;
  const day = hz.help.days[date] || (hz.help.days[date] = [0, 0]);
  day[0] += 1;
  if ((side === "up") === (actual > from)) day[1] += 1;
  const kept = Object.keys(hz.help.days).sort();
  while (kept.length > HELP.keep) delete hz.help.days[/** @type {string} */ (kept.shift())];
  const r = helpRecord(hz);
  const t = r.t === null ? 0 : r.t;
  if (r.calls >= HELP.calls && r.sessions >= HELP.sessions && Number(r.right) >= HELP.right && t >= HELP.t) hz.help.on = true;
  else if (r.calls < HELP.calls || r.sessions < HELP.sessions || Number(r.right) < HELP.out || t < HELP.outT) hz.help.on = false;
  return true;
}
/** Once: the evidence desk's own kept calls of the sessions before today, each from the price it was read at. @param calls evidence_calls */
function seedHelp(/** @type {EmptyModelOut} */ model, /** @type {import("../types/records").Stored[]} */ calls, /** @type {string} */ today) {
  let n = 0;
  for (const [key, bars] of /** @type {[string, number][]} */ ([["5", 1], ["15", 3]])) {
    const hz = ensure(model.h[key]);
    if (!hz || hz.help.seeded) continue;
    hz.help.seeded = true;
    for (const r of [...calls].sort((a, b) => (a.date < b.date ? -1 : 1))) {
      const c = r && r.settled && !r.void && r.date < today && r.c && r.c[bars];
      const y = c && r.actual ? r.actual[bars] : null;
      // a price equal to the bar's close may have been the close itself, put there when no quote came
      if (!c || !num(y) || !(r.price > 0) || !(r.sigma > 0) || !(r.lp > 0) || r.lp === r.price) continue;
      if (intoHelp(hz, c[2] > 0 ? "up" : c[2] < 0 ? "down" : null, r.lp, r.price * (1 + y * r.sigma * Math.sqrt(bars)), r.date)) n += 1;
    }
  }
  return n;
}
/**
 * The stated forecast with the evidence desk's lean, where it has none of its own and that desk's record carries one.
 * @param {EmptyModelOut} model
 * @param {string} key
 * @param {StatedOut} shown
 * @param {string | null} [side]
 * @returns {Base}
 */
function withHelp(model, key, shown, side) {
  if (!shown || shown.lean === "up" || shown.lean === "down" || (side !== "up" && side !== "down")) return shown;
  const hz = ensure(model.h[key]);
  if (!hz || !hz.help.on) return shown;
  const s = side === "up" ? 1 : -1;
  if (num(shown.pct) && shown.pct * s < -0.02) return shown; // never against the price the forecast itself gives
  const r = helpRecord(hz);
  const p = 0.5 + Math.max(0, Number(r.right) - 0.5) / 2;
  return { ...shown, lean: side, tier: "slight", pUp: r4(s > 0 ? p : 1 - p), held: null, own: { lean: shown.lean, tier: shown.tier, pUp: shown.pUp }, helped: { by: HELP.name, ...r } };
}

/**
 * Is the stated lean right more often than a coin, beyond luck? (28 Dec 2026) The stocks move together, so the calls of one session
 * are one piece of evidence: 100 calls over 10 sessions, 55% right, and above half by more than twice the error by whole sessions.
 */
function leanProvenOf(/** @type {EmptyHorizonOut} */ hz) {
  const days = Object.values(hz.leanDays || {});
  const n = days.reduce((a, d) => a + d[0], 0);
  if (n < 100 || days.length < 10) return false;
  const p = days.reduce((a, d) => a + d[1], 0) / n;
  const error = Math.sqrt(days.reduce((a, d) => a + (d[1] - p * d[0]) ** 2, 0)) / n;
  return p >= 0.55 && p - 0.5 > 2 * error;
}

/** Do the learned weights lead? (enough checks, sessions, and they miss clearly less than the prior on the same forecasts) */
function provenOf(/** @type {EmptyHorizonOut} */ hz) {
  const p = hz.comb.prior;
  const l = hz.comb.learned;
  if (hz.checks < PROOF.checks || sessionsOf(hz) < PROOF.sessions || !(p.w > 0) || !(l.w > 0)) return false;
  // 15 Dec 2026: …and less than what really leads without them (the prior carried onto the price now), once that has a record
  const d = hz.comb.lead;
  const bar = d && d.w >= 30 ? Math.min(p.sse / p.w, d.sse / d.w) : p.sse / p.w;
  return l.sse / l.w <= (1 - PROOF.gain) * bar;
}

/** The weights of both combinations for these forecasts: the prior, the learned (shrunk toward the prior) and which leads. */
function weightsOf(/** @type {EmptyModelOut} */ model, /** @type {string} */ key, /** @type {CandidatesOfCands} */ cands, /** @type {boolean} */ updateLeads) {
  const hz = ensure(model.h[key]);
  const prior = priorOf(cands, updateLeads);
  // 15 Dec 2026: what leads before the learned weights is the prior carried onto the price now; the learned weights are
  // pulled toward THAT (it is what the desk shows until they have proved themselves)
  const lead = leadOf(hz, cands, updateLeads);
  const inv = learnedOf(hz, cands);
  /** @type {Record<string, number> | null} */ let learned = null;
  if (inv) {
    // how far the evidence outweighs the prior: by the plain number of checks (the faded count stops near 500, which would keep
    // the prior's share above a third for ever, however badly it misses)
    const n = Math.min(...mixable(hz, cands).map((k) => hz.raw[k]));
    const lam = n / (n + PRIOR_N);
    learned = {};
    for (const k of Object.keys(cands)) learned[k] = r4((1 - lam) * (lead.w[k] || 0) + lam * inv[k]);
  }
  const leads = Boolean(learned && provenOf(hz));
  return { prior, lead: lead.w, learned, leads, used: /** @type {Record<string, number>} */ (leads ? learned : lead.w), by: leads ? "learned" : lead.by, beta: betaOf(hz) };
}

/** One combined forecast from weighted forecasts: centre, band (conformally scaled), chance of a rise, lean. */
function combine(/** @type {CandidatesOfCands} */ cands, /** @type {LeadOfW | PriorOfOut} */ w, /** @type {{ scale?: number, nowPrice: number, circuit?: { upper?: number, lower?: number } | null, beta?: number }} */ { scale = 1, nowPrice, circuit = null, beta = 1 } = /** @type {{ nowPrice: number }} */ ({})) {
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
  // the size of the move, calibrated on the record (betaOf): the move from the price now, and the lean with it (never sharpened)
  if (num(beta) && beta !== 1 && num(nowPrice) && nowPrice > 0) {
    price = nowPrice + beta * (price - nowPrice);
    if (beta < 1) pUp = phi(beta * probit(pUp));
  }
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
  let tier = p >= 0.7 ? "strong" : p >= 0.6 ? "clear" : p >= 0.54 ? "slight" : "none";
  // a lean is never stated against the shown price (a rise "more likely" with the forecast below the price now says nothing)
  const shownAt = /** @type {number} */ (round05(price)); // price is a figure here (tw > 0)
  if (tier !== "none" && num(nowPrice) && nowPrice > 0 && ((pUp >= 0.5 && shownAt < nowPrice - 0.025) || (pUp < 0.5 && shownAt > nowPrice + 0.025))) tier = "none";
  return { price: shownAt, low: num(low) ? round05(low) : null, high: num(high) ? round05(high) : null, pct: r4(pct), pUp: r4(pUp), lean: tier === "none" ? "none" : pUp >= 0.5 ? "up" : "down", tier };
}

const missOf = (/** @type {number} */ pred, /** @type {number} */ actual, /** @type {number} */ nowPrice, /** @type {number} */ sigmaPct, /** @type {number} */ h) => (((pred - actual) / nowPrice) * 100) / (sigmaPct * Math.sqrt(h));

/**
 * Learn from one checked forecast. `rec` is what was kept: { key, h, nowPrice, sigmaPct, preds: {k: price}, prior: price,
 * learned: price|null, shown: { price, low, high, lean, tier } }; `actual` is the bar's close at the target.
 */
function learn(/** @type {EmptyModelOut} */ model, /** @type {Rec} */ rec, /** @type {number} */ actual, /** @type {string} */ date) {
  const hz = ensure(model.h[rec.key]);
  if (!hz || !num(actual) || actual <= 0 || !num(rec.nowPrice) || !num(rec.sigmaPct) || rec.sigmaPct <= 0) return false;
  const h = rec.h || 1;
  const m = (/** @type {number} */ p) => clamp(missOf(p, actual, rec.nowPrice, rec.sigmaPct, h), -8, 8); // one wild bar does not rule the record
  for (const k of CANDS) {
    const p = rec.preds && /** @type {Record<string, number | undefined>} */ (/** @type {unknown} */ (rec.preds))[k];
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
  // 15 Dec 2026: what led without the learned weights, the size of the move, and the third of the bar the forecast was made in
  if (num(rec.lead)) {
    const e = m(rec.lead);
    hz.comb.lead.sse = hz.comb.lead.sse * FADE + e * e;
    hz.comb.lead.w = hz.comb.lead.w * FADE + 1;
  }
  intoShare(hz, rec, actual, date);
  /** @type {Partial<NonNullable<typeof rec.shown>>} */ const s = rec.shown || {};
  const ph = hz.ph[rec.ph === 1 || rec.ph === 2 ? rec.ph : 0];
  if (num(s.price)) {
    const e = m(s.price);
    hz.shown.n += 1;
    hz.shown.sse += e * e;
    hz.shown.abs += Math.abs(e);
    const e0 = m(rec.nowPrice);
    ph.n += 1;
    ph.sse += e * e;
    ph.still += e0 * e0;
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
    ph.band += 1;
    if (inside) ph.inside += 1;
    // …and the same nudge for the third of the bar the forecast was made in (a band can be right on average and still too
    // narrow just after a close, too wide just before the next)
    const pi = rec.ph === 1 || rec.ph === 2 ? rec.ph : 0;
    hz.scaleBy[pi] = clamp(hz.scaleBy[pi] * Math.exp(ACI_STEP * ((inside ? 0 : 1) - (1 - TARGET))), 0.5, 3);
    hz.scale = clamp(hz.scale * Math.exp(ACI_STEP * ((inside ? 0 : 1) - (1 - TARGET))), 0.5, 3);
  }
  // a stated lean, judged on direction against the price at the moment of the call
  // (28 Dec 2026: a price that ends exactly where it was is no direction: neither right nor wrong)
  if ((s.lean === "up" || s.lean === "down") && actual !== rec.nowPrice) {
    const right = s.lean === "up" ? actual > rec.nowPrice : actual < rec.nowPrice;
    hz.lean.n += 1;
    if (date) {
      const day = hz.leanDays[date] || (hz.leanDays[date] = [0, 0]);
      day[0] += 1;
      if (right) day[1] += 1;
      const kept = Object.keys(hz.leanDays).sort();
      while (kept.length > 60) delete hz.leanDays[/** @type {string} */ (kept.shift())];
    }
    if (right) hz.lean.right += 1;
    if (!rec.helped && hz.leanBy[/** @type {string} */ (s.tier)]) {
      hz.leanBy[/** @type {string} */ (s.tier)][0] += 1;
      if (right) hz.leanBy[/** @type {string} */ (s.tier)][1] += 1;
    }
  }
  // 30 Dec 2026: …and every lean the arithmetic came to, stated or held back, on the fading record that decides whether leans of
  // that strength are stated at all
  // (a lean that was the evidence desk's is that desk's record, not the arithmetic's)
  const wl = rec.would && (rec.would.lean === "up" || rec.would.lean === "down") ? rec.would : rec.helped ? {} : s;
  if ((wl.lean === "up" || wl.lean === "down") && actual !== rec.nowPrice && hz.leanSh[/** @type {string} */ (/** @type {{ tier?: string }} */ (wl).tier)]) {
    const q = hz.leanSh[/** @type {string} */ (/** @type {{ tier?: string }} */ (wl).tier)];
    q[0] = q[0] * LEAN_FADE + 1;
    q[1] = q[1] * LEAN_FADE + ((wl.lean === "up" ? actual > rec.nowPrice : actual < rec.nowPrice) ? 1 : 0);
    refreshHold(hz);
  }
  if (rec.help) intoHelp(hz, rec.help, rec.nowPrice, actual, date);
  hz.checks += 1;
  if (date && !hz.days.includes(date)) hz.days = [...hz.days, date].slice(-60);
  model.updatedAt = new Date().toISOString();
  return true;
}

/** The band's scale for a forecast made in third `ph` of the bar (0, 1, 2). */
function scaleOf(/** @type {EmptyModelOut} */ model, /** @type {string} */ key, /** @type {number} */ ph = 0) {
  const hz = ensure(model.h[key]);
  if (!hz) return 1;
  const v = hz.scaleBy[ph === 1 || ph === 2 ? ph : 0];
  return num(v) ? v : hz.scale;
}

/** The record of one horizon, for the screen. */
function summaryOf(/** @type {EmptyModelOut} */ model, /** @type {string} */ key) {
  const hz = ensure(model.h[key]);
  if (!hz) return null;
  const rmse = (/** @type {number} */ sse, /** @type {number} */ n) => (n > 0 ? r4(Math.sqrt(sse / n)) : null);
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
    leanProven: leanProvenOf(hz),
    // 31 Dec 2026: the evidence desk's lean, judged from the price on the screen, and whether it is stated here
    evidence: { ...helpRecord(hz), stated: Boolean(hz.help.on), needs: { calls: HELP.calls, sessions: HELP.sessions, right: HELP.right } },
    // 30 Dec 2026: the strengths held back now, and how leans of each strength have done lately (stated or not)
    leanHeld: TIERS.filter((t) => hz.leanHold[t]),
    leanLately: Object.fromEntries(TIERS.map((t) => [t, { calls: Math.round(hz.leanSh[t][0]), right: hz.leanSh[t][0] >= 1 ? r4(hz.leanSh[t][1] / hz.leanSh[t][0]) : null }])),
    byTier: Object.fromEntries(Object.entries(hz.leanBy).map(([t, [n, right]]) => [t, { calls: n, right: n ? r4(right / n) : null }])),
    bandChecks: hz.band.n,
    bandHeld: hz.band.n ? r4(hz.band.inside / hz.band.n) : null,
    bandScale: r4(hz.scale),
    each,
    // 15 Dec 2026: how much of a forecast move is kept (1 = all of it; 0 = the moves told nothing, "no change" is shown), and
    // the record by third of the 5-minute bar the forecast was made in
    moveKept: betaOf(hz),
    moveChecks: hz.mz.n,
    moveSessions: hz.mz.days.filter((/** @type {Shape} */ x) => x.n >= MZ_DAY_CHECKS).length,
    byPhase: hz.ph.map((q, i) => ({ phase: PHASES[i], checks: q.n, skill: q.n >= 20 && q.still > 0 ? r4(1 - Math.sqrt(q.sse / q.still)) : null, bandHeld: q.band >= 20 ? r4(q.inside / q.band) : null })),
  };
}

module.exports = { CANDS, NAMES, KEYS, FADE, PROOF, TARGET, HARM, seedShares, PHASES, TIERS, HOLD, heldOf, stated, HELP, seedHelp, withHelp, emptyModel, emptyHorizon, ensure, candidatesOf, priorOf, leadOf, mixable, betaOf, provenOf, leanProvenOf, weightsOf, combine, carry, scaleOf, learn, summaryOf, phi, probit };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<ReturnType<typeof heldOf>>} HeldOfOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof stated>>["would"]>} StatedWould */
/** @typedef {NonNullable<ReturnType<typeof summaryOf>>} SummaryOfOut */
/** @typedef {NonNullable<ReturnType<typeof candidatesOf>>} CandidatesOfOut */
/** @typedef {{ by: string, calls: number, right: number | null, sessions: number, t: number | null }} Helped */
/** @typedef {NonNullable<ReturnType<typeof stated>> & { own?: { lean?: string, tier: string, pUp: number }, helped?: Helped }} StatedOut */
/** @typedef {NonNullable<ReturnType<typeof combine>>} CombineOut */
/** @typedef {{ sse: Record<string, number>, w: Record<string, number>, raw: Record<string, number>, comb: { prior: Faded, learned: Faded, lead: Faded }, mz: { n: number, days: Shape[], seeded?: boolean, dd?: number, dy?: number }, ph: Phase[], checks: number, days: string[], scale: number, step: number, band: { n: number, inside: number }, lean: { n: number, right: number }, leanDays: Record<string, number[]>, leanBy: Record<string, number[]>, leanSh: Record<string, number[]>, leanHold: Record<string, boolean>, still: { n: number, sse: number }, shown: { n: number, sse: number, abs: number }, help: { days: Record<string, number[]>, on: boolean, seeded?: boolean }, scaleBy: number[] }} EmptyHorizonOut */
/** @typedef {{ key?: string, at?: string, price: number, low: number | null, high: number | null, pUp: number, parts?: { evidence: Evidence }, minutes?: number }} Horizon */
/** @typedef {{ lean: string, tier: string, pUp: number, pDown: number }} Evidence */
/** @typedef {{ available: boolean, anchor: { at: string, price: number }, sigmaPct: number, livePrice: { price: number, stale: boolean }, horizons: Horizon[], nowcast: { available: boolean, leads: boolean, horizons: Horizon[] }, notes: Note[] }} Hv */
/** @typedef {{ id: string, topic: string, title: string, stance: string, side: string, text: string, weight?: number, counts?: boolean }} Note */
/** @typedef {Record<string, Cand>} CandidatesOfCands */
/** @typedef {{ d: string, dd: number, dy: number, n: number }} Shape */
/** @typedef {{ key: string, h: number, nowPrice: number, sigmaPct: number, preds: Preds, prior?: number, learned?: number | null, shown: Shown, raw?: number, would?: { lean: string, tier: string }, date: string, settled?: boolean, actual?: number, help: string, id?: string, symbol?: string, at: string, targetAt?: number, lead?: number, ph?: number, helped?: unknown }} Rec */
/** @typedef {{ still: number, forecaster?: number, update?: number, consensus?: number, consensusUpdated?: number }} Preds */
/** @typedef {{ price: number, low?: number | null, high?: number | null, lean?: string, tier: string, pUp: number, pUpBar?: number }} Shown */
/** @typedef {{ version: number, h: Record<string, EmptyHorizonOut>, updatedAt: string | null }} EmptyModelOut */
/** @typedef {{ price: number, low?: number, high?: number, pUp: number, minutes?: number, at: string, pct?: number, key?: string, parts?: { evidence?: Evidence, still?: Horizon, forecaster?: Horizon, update?: Horizon }, lean?: string, tier: string, minutesAhead?: number, h?: number, from?: number, help: null, weights?: { key: string, name: string, weight: number }[], learnedLeads?: boolean, basis?: string, by?: string, moveKept?: number, tierRecord?: null, record?: SummaryOfOut, carried?: boolean, held?: HeldOfResult | null, would?: { lean: string, tier: string, pUp: number }, own?: { lean?: string, tier: string, pUp: number }, helped?: Helped }} Base */
/** @typedef {{ tier: string, calls: number, right: number, of: string }} HeldOfResult */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof leadOf>>["w"]>} LeadOfW */
/** @typedef {NonNullable<ReturnType<typeof priorOf>>} PriorOfOut */
/** @typedef {{ sse: number, w: number }} Faded */
/** @typedef {{ n: number, sse: number, still: number, band: number, inside: number }} Phase */
/** @typedef {{ price: number, low: number | null, high: number | null, pUp: number, pUpBar?: number, carried?: boolean }} Cand */
