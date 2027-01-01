"use strict";
// Risk Guardian · the trailing stop itself (docs/architecture/26-risk-guardian.md, section 5).
//
// Pure arithmetic: a state goes in with what is known at this moment (context.js), a state comes out. No clock, no network,
// no order. Three promises hold on every path and are tested as properties:
//   1. the stop never moves back (a long's stop never falls, a short's never rises);
//   2. the distance is never a fixed number — it is this stock's own noise band × its expected move right now — and is never
//      closer than the live spread, the slippage allowance and a minimum number of ticks allow;
//   3. the stop is a tradable price: on the tick grid, inside the circuit band, and not on a round number.

const M = require("./math");
const P = require("./profile");
const { with2 } = require("../figures");

const VERSION = "rg-trail-1";

const DEFAULT_PARAMS = {
  pct: 0.8, // the percentile of the stock's normal pullbacks the trail sits outside
  mult: 1, // × the noise band (the optimiser's main dial)
  buffer: 0.2, // how far beyond a real level or a round number, in expected-move units
  snap: 0.5, // a stop may be moved out by at most this share of its distance to sit beyond a real level
  beAt: 1, // at +1R the stop goes to break-even after charges
  tightenFrom: 2, // from +2R the band is multiplied by a falling factor …
  tightenFull: 4, // … which reaches its lowest at +4R
  tightenTo: 0.6,
  fade: 0.75, // × when momentum fades
  lastMin: 30, // the last minutes before the intraday square-off
  lastMult: 0.7,
  minTicks: 4, // never closer than this many ticks (low-priced stocks: one tick is a large share of the price)
  spreadMult: 3, // never closer than this many live spreads …
  slipTicks: 2, // … plus this slippage allowance
  minK: 0.35, // all the tightening together never takes the band below this share of itself
  bookAt: 0, // optional partial booking: at this R (0 = off) …
  bookFraction: 0.5, // … this share of the position is booked and the rest trailed
};
/** @type {Record<string, number[]>} */ const LIMITS = { pct: [0.5, 0.95], mult: [0.5, 2.5], buffer: [0.05, 1], snap: [0, 1], beAt: [0.5, 3], tightenFrom: [1, 6], tightenFull: [1.5, 10], tightenTo: [0.35, 1], fade: [0.5, 1], lastMin: [0, 90], lastMult: [0.4, 1], minTicks: [2, 40], spreadMult: [1, 10], slipTicks: [0, 20], minK: [0.25, 1], bookAt: [0, 10], bookFraction: [0.1, 0.9] };
const FALLBACK_PCT = 2; // a stand-in distance (% of price) for an instrument with no bars at all; always flagged

function cleanParams(/** @type {Input} */ input, /** @type {Input} */ base = DEFAULT_PARAMS) {
  /** @type {Record<string, number>} */ const out = {};
  for (const k of Object.keys(DEFAULT_PARAMS)) {
    const given = /** @type {Record<string, unknown> | null | undefined} */ (input);
    const v = given && given[k] !== undefined && given[k] !== "" && given[k] !== null ? Number(given[k]) : NaN;
    out[k] = Number.isFinite(v) ? M.clamp(v, LIMITS[k][0], LIMITS[k][1]) : /** @type {Record<string, number>} */ (base)[k];
  }
  if (out.tightenFull <= out.tightenFrom) out.tightenFull = out.tightenFrom + 1;
  return /** @type {CleanParamsOut} */ (/** @type {unknown} */ (out));
}

const sgn = (/** @type {string} */ side) => (side === "short" ? -1 : 1);
const money = (/** @type {number} */ x) => with2(Math.round(x * 100) / 100);

/**
 * The expected move of one bar, in rupees: a blend of what the stock is doing now (ATR on this timeframe and the next one
 * up), what it usually does at this hour on this weekday, and what its options imply, widened or narrowed by how loud it
 * is against its own last 20 sessions. An input that is missing simply drops out of the blend.
 */
function unitOf(/** @type {Ctx} */ ctx) {
  /** @type {{ name: string, value: number, w: number }[]} */ const parts = [];
  const add = /** @param {string} name @param {number | null | undefined} value @param {number} w */ (name, value, w) => {
    if (M.num(value) && value > 0) parts.push({ name, value, w });
  };
  add("ATR(14)", ctx.atr, 0.45);
  add("higher timeframe", M.num(ctx.atrHigher) ? ctx.atrHigher / Math.sqrt(ctx.higherRatio || 3) : null, 0.2);
  add("usual at this hour", M.num(ctx.usualPct) && M.num(ctx.last) ? (ctx.last * ctx.usualPct) / 100 : null, 0.2);
  add("options-implied", ctx.implied, 0.15);
  if (!parts.length) return null;
  const w = M.sum(parts.map((/** @type {{ name: string, value: number, w: number }} */ p) => p.w));
  const raw = M.sum(parts.map((/** @type {{ name: string, value: number, w: number }} */ p) => p.value * p.w)) / w;
  const regime = M.num(ctx.regime) && ctx.regime > 0 ? M.clamp(Math.sqrt(ctx.regime), 0.85, 1.35) : 1;
  return { unit: raw * regime, raw, regime, parts };
}

/**
 * What the options market implies for one bar, in rupees, as a range comparable with a true range: the at-the-money implied
 * volatility (annual %) brought down to the bar, × 1.6 (the expected range of a bar is about 1.6 standard deviations),
 * scaled by where India VIX stands against its own usual level.
 */
function impliedMove(/** @type {{ iv: number | null, last: number, minutes: number, vix?: null, vixUsual?: null }} */ { iv, last, minutes, vix = null, vixUsual = null }) {
  if (!(M.num(iv) && iv > 0 && M.num(last) && last > 0 && M.num(minutes) && minutes > 0)) return null;
  const perBar = (iv / 100) * last * Math.sqrt(minutes / (252 * 375));
  const scale = M.num(vix) && M.num(vixUsual) && vix > 0 && vixUsual > 0 ? M.clamp(vix / vixUsual, 0.8, 1.3) : 1;
  return 1.6 * perBar * scale;
}

/** The closest a stop may ever sit, whatever the band says: ticks, and the live spread plus slippage. */
function floorOf(/** @type {Ctx} */ ctx, /** @type {CleanParamsOut} */ p) {
  const tick = ctx.tick > 0 ? ctx.tick : 0.05;
  const spread = M.num(ctx.bid) && M.num(ctx.ask) && ctx.ask > ctx.bid && ctx.bid > 0 ? ctx.ask - ctx.bid : null;
  const byTicks = p.minTicks * tick;
  const bySpread = spread !== null ? p.spreadMult * spread + p.slipTicks * tick : 0;
  return bySpread > byTicks ? { value: bySpread, why: `${p.spreadMult}× the live spread + slippage`, spread } : { value: byTicks, why: `${p.minTicks} ticks`, spread };
}

/** Turns the price the arithmetic asks for into one worth resting an order at: beyond a real level, off round numbers, on the tick. */
function settle(/** @type {number} */ raw, /** @type {string} */ side, /** @type {Ctx} */ ctx, /** @type {CleanParamsOut} */ p, /** @type {number} */ unit, /** @type {number} */ dist) {
  const s = sgn(side);
  const tick = ctx.tick > 0 ? ctx.tick : 0.05;
  const buf = Math.max(p.buffer * unit, 2 * tick);
  let stop = raw;
  /** @type {string[]} */ const notes = [];
  const least = floorOf(ctx, p).value;
  let best = null;
  for (const l of Array.isArray(ctx.levels) ? ctx.levels : []) {
    const target = l.price - s * buf; // just beyond the level
    const wider = (raw - target) * s; // above zero: further from the price than the arithmetic asked for
    if (wider > p.snap * dist || wider < -0.15 * dist) continue;
    if (wider < 0 && dist + wider < least) continue; // 1 Jan 2027: never nearer than the closest a stop may sit (floorOf), whatever level is there
    if (!best || Math.abs(wider) < Math.abs(best.wider)) best = { target, wider, l };
  }
  if (best) {
    stop = best.target;
    notes.push(`${money(buf)} beyond the ${best.l.name} (${money(best.l.price)})`);
  }
  const grid = M.roundGrid(M.num(ctx.last) && ctx.last > 0 ? ctx.last : raw);
  const near = Math.round(stop / grid) * grid;
  if (near > 0 && Math.abs(stop - near) < buf) {
    stop = near - s * buf;
    notes.push(`kept ${money(buf)} clear of the round ${money(near)}`);
  }
  return { stop: M.toTick(stop, tick, -s), notes, buf, tick };
}

/** A stop outside the day's circuit band is accepted by the exchange and protects nothing: it is brought just inside. */
function inBand(/** @type {number} */ stop, /** @type {string} */ side, /** @type {Ctx} */ ctx, /** @type {number} */ tick) {
  if (side !== "short" && M.num(ctx.lowerCircuit) && ctx.lowerCircuit > 0 && stop <= ctx.lowerCircuit) return { stop: M.toTick(ctx.lowerCircuit + 2 * tick, tick, 1), clamped: true };
  if (side === "short" && M.num(ctx.upperCircuit) && ctx.upperCircuit > 0 && stop >= ctx.upperCircuit) return { stop: M.toTick(ctx.upperCircuit - 2 * tick, tick, -1), clamped: true };
  return { stop, clamped: false };
}

function describe(/** @type {DescribeArgs} */ { noise, p, unit, band, k, why, floor, dist, notes, clamped, be }) {
  const src = noise.source === "own" ? "this stock's own pullbacks" : noise.source === "both sides" ? "this stock's pullbacks, both directions" : noise.source === "market" ? "the market's pullbacks (this stock has too little history)" : "the default profile (no history yet)";
  const bits = [`noise band ${/** @type {number} */ (noise.q).toFixed(2)} × expected move ₹${money(unit)} = ₹${money(band)} (${Math.round(p.pct * 100)}th percentile of ${src})`];
  if (p.mult !== 1) bits[0] = bits[0].replace(" = ₹", ` × ${p.mult} = ₹`);
  if (k < 1) bits.push(`× ${k.toFixed(2)}${why.length ? ` (${why.join("; ")})` : ""}`);
  if (dist > band * k + 1e-9) bits.push(`widened to ₹${money(dist)}: never closer than ${floor.why}`);
  if (be) bits.push("moved to break-even after charges");
  for (const n of notes) bits.push(n);
  if (clamped) bits.push("brought inside the circuit band");
  return bits.join(" · ");
}

/**
 * The first stop of a position, the moment it is seen.
 * @param pos - { side: "long" | "short", entry, qty, entryAt }
 * @param ctx  the view (context.at) + { profile, tick, bid, ask, costPerShare, upperCircuit, lowerCircuit, fallbackPct }
 * @returns {State}
 */
function start(/** @type {Pos} */ pos, /** @type {Ctx} */ ctx, /** @type {CleanParamsOut} */ params = DEFAULT_PARAMS) {
  const p = params;
  const side = pos.side === "short" ? "short" : "long";
  const s = sgn(side);
  const tick = ctx.tick > 0 ? ctx.tick : 0.05;
  const u = unitOf(ctx);
  const noise = P.noiseAt(ctx.profile, side, p.pct);
  const base = { v: VERSION, side, entry: pos.entry, qty: pos.qty, entryAt: pos.entryAt || ctx.t || null, peak: pos.entry, k: 1, gainR: 0, stage: "room", booked: false, at: ctx.t || null, noise, held: false, stale: false };
  if (!u) {
    const pct = M.num(ctx.fallbackPct) && ctx.fallbackPct > 0 ? ctx.fallbackPct : FALLBACK_PCT;
    const dist = Math.max((pos.entry * pct) / 100, floorOf(ctx, p).value);
    const b = inBand(M.toTick(pos.entry - s * dist, tick, -s), side, ctx, tick);
    return { ...base, initialStop: b.stop, stop: b.stop, R: Math.abs(pos.entry - b.stop), unit: null, band: null, dist: Math.abs(pos.entry - b.stop), floor: floorOf(ctx, p), fallback: true, illiquid: false, clamped: b.clamped, reason: `no price bars for this instrument yet: a wide stand-in of ${pct}% until its own movement can be measured` };
  }
  const band = Number(noise.q) * u.unit * p.mult;
  const floor = floorOf(ctx, p);
  const dist = Math.max(band, floor.value);
  const st = settle(pos.entry - s * dist, side, ctx, p, u.unit, dist);
  const b = inBand(st.stop, side, ctx, tick);
  const R = Math.abs(pos.entry - b.stop);
  return { ...base, initialStop: b.stop, stop: b.stop, R, unit: u.unit, band, dist: R, floor, fallback: false, illiquid: floor.value > band, clamped: b.clamped, parts: u.parts, regime: u.regime, reason: describe({ noise, p, unit: u.unit, band, k: 1, why: [], floor, dist, notes: st.notes, clamped: b.clamped, be: false }) };
}

/**
 * A position first seen with the price already past its first stop: the stop begins as far behind the price of now as it would have begun
 * behind the entry, and the trail counts from here.
 * @returns {State}
 */
function startLate(/** @type {State} */ state, /** @type {Ctx} */ ctx, /** @type {CleanParamsOut} */ params = DEFAULT_PARAMS) {
  const from = start({ side: state.side, entry: ctx.last, qty: state.qty, entryAt: Number(state.entryAt) }, ctx, params);
  return { ...from, entry: state.entry, entryAt: state.entryAt, peak: ctx.last, gainR: 0, R: Math.max(from.R, Math.abs(state.entry - from.stop)), reason: `the price was already beyond the first stop (₹${money(state.stop)}) when this position was first seen: the stop begins behind the price of now · ${from.reason}` };
}

/**
 * The owner's own first stop, in place of the one worked out. One risk (R), from which the trail takes over, is the distance to it, held
 * between this stock's own first distance and twice that: a stop a few ticks away must not pull the trade to break-even on noise, and one
 * placed very far must not keep the gain unprotected.
 * @returns {State | null} null when it is not on the losing side of the entry
 */
function withOwn(/** @type {State} */ state, /** @type {number} */ trigger) {
  const s = sgn(state.side);
  const away = (state.entry - trigger) * s;
  if (!(away > 0)) return null;
  const usual = state.usualR || state.R;
  return { ...state, own: trigger, usualR: usual, stop: trigger, initialStop: trigger, dist: away, R: M.clamp(away, usual, 2 * usual), stage: "room", reason: `the stop that came with the trade, ₹${money(trigger)}: it stays as it is until the trade is ₹${money(M.clamp(away, usual, 2 * usual))} a share in front, then it is trailed` };
}

/**
 * One step: the state after this moment's reading. The stop in the answer is at least as protective as the one given.
 * @returns {State} the next state; `book` = { qty } once, when partial booking is on and its level is reached
 */
function step(/** @type {State} */ state, /** @type {Ctx} */ ctx, /** @type {CleanParamsOut} */ params = DEFAULT_PARAMS) {
  const p = params;
  const side = state.side;
  const s = sgn(side);
  const tick = ctx.tick > 0 ? ctx.tick : 0.05;
  const seen = side === "long" ? Math.max(M.num(ctx.high) ? ctx.high : ctx.last, ctx.last) : Math.min(M.num(ctx.low) ? ctx.low : ctx.last, ctx.last);
  const peak = M.num(seen) ? (s > 0 ? Math.max(state.peak, seen) : Math.min(state.peak, seen)) : state.peak;
  const gainR = state.R > 0 ? ((peak - state.entry) * s) / state.R : 0;
  const next = { ...state, peak, gainR, at: ctx.t || state.at, held: false, stale: false };
  delete next.book;
  const u = unitOf(ctx);
  if (!u) return { ...next, stale: true, held: true };

  /** @type {string[]} */ const why = [];
  let k = 1;
  if (gainR >= p.tightenFrom) {
    k = 1 - (1 - p.tightenTo) * M.clamp((gainR - p.tightenFrom) / Math.max(0.01, p.tightenFull - p.tightenFrom), 0, 1);
    why.push(`+${gainR.toFixed(1)}R in hand`);
  }
  const faded = Boolean(ctx.fading && ctx.fading.on);
  if (faded) {
    k *= p.fade;
    why.push(`momentum fading: ${(ctx.fading.why || []).join(", ")}`);
  }
  const late = M.num(ctx.minutesLeft) && p.lastMin > 0 && ctx.minutesLeft <= p.lastMin;
  if (late) {
    k *= p.lastMult;
    why.push(`last ${p.lastMin} minutes of the session`);
  }
  if (M.num(ctx.tightenAll) && ctx.tightenAll > 0 && ctx.tightenAll < 1) {
    k *= ctx.tightenAll;
    why.push("the day's target is reached");
  }
  // momentum coming back does not hand the room back: the factor only ever falls
  if (state.k < k) {
    why.length = 0;
    why.push("kept as tight as it has already been");
  }
  k = Math.max(p.minK, Math.min(state.k, k));

  const noise = P.noiseAt(ctx.profile, side, p.pct);
  const band = Number(noise.q) * u.unit * p.mult;
  const floor = floorOf(ctx, p);
  const dist = Math.max(band * k, floor.value);
  const st = settle(peak - s * dist, side, ctx, p, u.unit, dist);
  let cand = st.stop;
  let notes = st.notes;
  let be = false;
  if (gainR >= p.beAt) {
    const cost = M.num(ctx.costPerShare) && ctx.costPerShare > 0 ? ctx.costPerShare : 0;
    const level = M.toTick(state.entry + s * cost, tick, s);
    if ((level - cand) * s > 0) {
      cand = level;
      be = true;
      notes = [];
    }
  }
  const b = inBand(cand, side, ctx, tick);
  const better = (b.stop - state.stop) * s > 0 && !(state.own && gainR < p.beAt); // the owner's own first stop is left where it is until +1R
  const stage = k < 1 && (faded || late) ? "tight" : gainR >= p.tightenFrom ? "locking" : gainR >= p.beAt ? "breakeven" : "room";
  Object.assign(next, { k, stage, unit: u.unit, band, floor, noise, parts: u.parts, regime: u.regime, illiquid: floor.value > band, fallback: false });
  if (better) Object.assign(next, { stop: b.stop, dist: Math.abs(peak - b.stop), clamped: b.clamped, reason: describe({ noise, p, unit: u.unit, band, k, why, floor, dist, notes, clamped: b.clamped, be }) });
  else next.held = true; // the new reading asks for a stop further away: the one in place stays
  if (p.bookAt > 0 && !state.booked && gainR >= p.bookAt && state.qty > 1) {
    const q = Math.max(1, Math.floor(state.qty * p.bookFraction));
    if (q < state.qty) {
      next.book = { qty: q };
      next.booked = true;
    }
  }
  return next;
}

/** Has the price reached the stop? */
const hit = (/** @type {State} */ state, /** @type {number} */ price) => M.num(price) && (state.side === "short" ? price >= state.stop : price <= state.stop);

/** Rupees at risk at the stop and rupees locked in by it, after the round trip's charges. */
function money2(/** @type {State} */ state, /** @type {number} */ costPerShare = 0) {
  const s = sgn(state.side);
  const perShare = (state.stop - state.entry) * s - (M.num(costPerShare) ? costPerShare : 0);
  const total = perShare * state.qty;
  return { atRisk: total < 0 ? M.round2(-total) : 0, locked: total > 0 ? M.round2(total) : 0, perShare: M.round2(perShare) };
}

/**
 * The largest quantity whose loss at the stop, charges included, stays inside the rupee risk limit — in whole lots.
 * The stop is never pulled in to fit the limit: the size gives way instead.
 */
function sizeFor(/** @type {{ entry: number, stop: number, maxRisk: number, costPerShare?: number, lot?: number }} */ { entry, stop, maxRisk, costPerShare = 0, lot = 1 }) {
  const per = Math.abs(entry - stop) + (M.num(costPerShare) ? costPerShare : 0);
  if (!(per > 0) || !(maxRisk > 0)) return 0;
  const l = lot > 1 ? Math.round(lot) : 1;
  return Math.floor(Math.floor(maxRisk / per + 1e-9) / l) * l;
}

module.exports = { VERSION, DEFAULT_PARAMS, LIMITS, cleanParams, unitOf, impliedMove, floorOf, settle, inBand, start, startLate, withOwn, step, hit, money: money2, sizeFor };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./profile").TableOut} TableOut */
/** @typedef {Required<Input>} CleanParamsOut the settings, every one present */
/** @typedef {NonNullable<ReturnType<typeof floorOf>>} FloorOfOut */
/** @typedef {{ pct?: number, mult?: number, buffer?: number, snap?: number, beAt?: number, tightenFrom?: number, tightenFull?: number, tightenTo?: number, fade?: number, lastMin?: number, lastMult?: number, minTicks?: number, spreadMult?: number, slipTicks?: number, minK?: number, bookAt?: number, bookFraction?: number }} Input */
/** @typedef {{ t: number, last: number, high: number, low: number, levels: { price: number, name: string, major?: boolean }[], fading: { on: boolean, why: string[] }, tick: number, bid: number | null, ask: number | null, upperCircuit?: number | null, lowerCircuit?: number | null, implied?: null, minutesLeft?: number | null, profile: Profile | null, costPerShare: number, fallbackPct?: number, atr?: number | null, atrHigher?: number | null, higherRatio?: number, usualPct?: number | null, regime?: number | null, tightenAll?: number | null }} Ctx */
/** @typedef {import("./profile").Profile} Profile */
/** @typedef {{ noise: { q: number | null, source: string, n: number }, p: CleanParamsOut, unit: number, band: number, k: number, why: string[], floor: { value: number, why: string, spread: number | null }, dist: number, notes: string[], clamped: boolean, be: boolean }} DescribeArgs */
/** @typedef {{ side: string, entry: number, qty: number, entryAt: number }} Pos */
/** @typedef {{ v?: string, side: string, entry: number, qty: number, entryAt?: number | null, peak: number, k: number, gainR?: number, stage?: string, booked?: boolean, at?: number | null, noise?: { q: number | null, source: string, n: number }, held?: boolean, stale?: boolean, initialStop?: number, stop: number, R: number, unit?: number | null, band?: number | null, dist?: number, floor?: { value: number, why: string, spread: number | null }, fallback?: boolean, illiquid?: boolean, clamped?: boolean, parts?: { name: string, value: number, w: number }[], regime?: number, reason?: string, book?: { qty: number }, own?: number, usualR?: number }} State */
