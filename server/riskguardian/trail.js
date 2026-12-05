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
const LIMITS = { pct: [0.5, 0.95], mult: [0.5, 2.5], buffer: [0.05, 1], snap: [0, 1], beAt: [0.5, 3], tightenFrom: [1, 6], tightenFull: [1.5, 10], tightenTo: [0.35, 1], fade: [0.5, 1], lastMin: [0, 90], lastMult: [0.4, 1], minTicks: [2, 40], spreadMult: [1, 10], slipTicks: [0, 20], minK: [0.25, 1], bookAt: [0, 10], bookFraction: [0.1, 0.9] };
const FALLBACK_PCT = 2; // a stand-in distance (% of price) for an instrument with no bars at all; always flagged

function cleanParams(input, base = DEFAULT_PARAMS) {
  const out = {};
  for (const k of Object.keys(DEFAULT_PARAMS)) {
    const v = input && input[k] !== undefined && input[k] !== "" && input[k] !== null ? Number(input[k]) : NaN;
    out[k] = Number.isFinite(v) ? M.clamp(v, LIMITS[k][0], LIMITS[k][1]) : base[k];
  }
  if (out.tightenFull <= out.tightenFrom) out.tightenFull = out.tightenFrom + 1;
  return out;
}

const sgn = (side) => (side === "short" ? -1 : 1);
const money = (x) => (Math.round(x * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * The expected move of one bar, in rupees: a blend of what the stock is doing now (ATR on this timeframe and the next one
 * up), what it usually does at this hour on this weekday, and what its options imply, widened or narrowed by how loud it
 * is against its own last 20 sessions. An input that is missing simply drops out of the blend.
 */
function unitOf(ctx) {
  const parts = [];
  const add = (name, value, w) => {
    if (M.num(value) && value > 0) parts.push({ name, value, w });
  };
  add("ATR(14)", ctx.atr, 0.45);
  add("higher timeframe", M.num(ctx.atrHigher) ? ctx.atrHigher / Math.sqrt(ctx.higherRatio || 3) : null, 0.2);
  add("usual at this hour", M.num(ctx.usualPct) && M.num(ctx.last) ? (ctx.last * ctx.usualPct) / 100 : null, 0.2);
  add("options-implied", ctx.implied, 0.15);
  if (!parts.length) return null;
  const w = M.sum(parts.map((p) => p.w));
  const raw = M.sum(parts.map((p) => p.value * p.w)) / w;
  const regime = M.num(ctx.regime) && ctx.regime > 0 ? M.clamp(Math.sqrt(ctx.regime), 0.85, 1.35) : 1;
  return { unit: raw * regime, raw, regime, parts };
}

/**
 * What the options market implies for one bar, in rupees, as a range comparable with a true range: the at-the-money implied
 * volatility (annual %) brought down to the bar, × 1.6 (the expected range of a bar is about 1.6 standard deviations),
 * scaled by where India VIX stands against its own usual level.
 */
function impliedMove({ iv, last, minutes, vix = null, vixUsual = null }) {
  if (!(M.num(iv) && iv > 0 && M.num(last) && last > 0 && M.num(minutes) && minutes > 0)) return null;
  const perBar = (iv / 100) * last * Math.sqrt(minutes / (252 * 375));
  const scale = M.num(vix) && M.num(vixUsual) && vix > 0 && vixUsual > 0 ? M.clamp(vix / vixUsual, 0.8, 1.3) : 1;
  return 1.6 * perBar * scale;
}

/** The closest a stop may ever sit, whatever the band says: ticks, and the live spread plus slippage. */
function floorOf(ctx, p) {
  const tick = ctx.tick > 0 ? ctx.tick : 0.05;
  const spread = M.num(ctx.bid) && M.num(ctx.ask) && ctx.ask > ctx.bid && ctx.bid > 0 ? ctx.ask - ctx.bid : null;
  const byTicks = p.minTicks * tick;
  const bySpread = spread !== null ? p.spreadMult * spread + p.slipTicks * tick : 0;
  return bySpread > byTicks ? { value: bySpread, why: `${p.spreadMult}× the live spread + slippage`, spread } : { value: byTicks, why: `${p.minTicks} ticks`, spread };
}

/** Turns the price the arithmetic asks for into one worth resting an order at: beyond a real level, off round numbers, on the tick. */
function settle(raw, side, ctx, p, unit, dist) {
  const s = sgn(side);
  const tick = ctx.tick > 0 ? ctx.tick : 0.05;
  const buf = Math.max(p.buffer * unit, 2 * tick);
  let stop = raw;
  const notes = [];
  let best = null;
  for (const l of Array.isArray(ctx.levels) ? ctx.levels : []) {
    const target = l.price - s * buf; // just beyond the level
    const wider = (raw - target) * s; // above zero: further from the price than the arithmetic asked for
    if (wider > p.snap * dist || wider < -0.15 * dist) continue;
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
function inBand(stop, side, ctx, tick) {
  if (side !== "short" && M.num(ctx.lowerCircuit) && ctx.lowerCircuit > 0 && stop <= ctx.lowerCircuit) return { stop: M.toTick(ctx.lowerCircuit + 2 * tick, tick, 1), clamped: true };
  if (side === "short" && M.num(ctx.upperCircuit) && ctx.upperCircuit > 0 && stop >= ctx.upperCircuit) return { stop: M.toTick(ctx.upperCircuit - 2 * tick, tick, -1), clamped: true };
  return { stop, clamped: false };
}

function describe({ noise, p, unit, band, k, why, floor, dist, notes, clamped, be }) {
  const src = noise.source === "own" ? "this stock's own pullbacks" : noise.source === "both sides" ? "this stock's pullbacks, both directions" : noise.source === "market" ? "the market's pullbacks (this stock has too little history)" : "the default profile (no history yet)";
  const bits = [`noise band ${noise.q.toFixed(2)} × expected move ₹${money(unit)} = ₹${money(band)} (${Math.round(p.pct * 100)}th percentile of ${src})`];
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
 * @param pos  { side: "long" | "short", entry, qty, entryAt }
 * @param ctx  the view (context.at) + { profile, tick, bid, ask, costPerShare, upperCircuit, lowerCircuit, fallbackPct }
 */
function start(pos, ctx, params = DEFAULT_PARAMS) {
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
  const band = noise.q * u.unit * p.mult;
  const floor = floorOf(ctx, p);
  const dist = Math.max(band, floor.value);
  const st = settle(pos.entry - s * dist, side, ctx, p, u.unit, dist);
  const b = inBand(st.stop, side, ctx, tick);
  const R = Math.abs(pos.entry - b.stop);
  return { ...base, initialStop: b.stop, stop: b.stop, R, unit: u.unit, band, dist: R, floor, fallback: false, illiquid: floor.value > band, clamped: b.clamped, parts: u.parts, regime: u.regime, reason: describe({ noise, p, unit: u.unit, band, k: 1, why: [], floor, dist, notes: st.notes, clamped: b.clamped, be: false }) };
}

/**
 * One step: the state after this moment's reading. The stop in the answer is at least as protective as the one given.
 * @returns the next state; `book` = { qty } once, when partial booking is on and its level is reached
 */
function step(state, ctx, params = DEFAULT_PARAMS) {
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

  const why = [];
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
  const band = noise.q * u.unit * p.mult;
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
  const better = (b.stop - state.stop) * s > 0;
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
const hit = (state, price) => M.num(price) && (state.side === "short" ? price >= state.stop : price <= state.stop);

/** Rupees at risk at the stop and rupees locked in by it, after the round trip's charges. */
function money2(state, costPerShare = 0) {
  const s = sgn(state.side);
  const perShare = (state.stop - state.entry) * s - (M.num(costPerShare) ? costPerShare : 0);
  const total = perShare * state.qty;
  return { atRisk: total < 0 ? M.round2(-total) : 0, locked: total > 0 ? M.round2(total) : 0, perShare: M.round2(perShare) };
}

/**
 * The largest quantity whose loss at the stop, charges included, stays inside the rupee risk limit — in whole lots.
 * The stop is never pulled in to fit the limit: the size gives way instead.
 */
function sizeFor({ entry, stop, maxRisk, costPerShare = 0, lot = 1 }) {
  const per = Math.abs(entry - stop) + (M.num(costPerShare) ? costPerShare : 0);
  if (!(per > 0) || !(maxRisk > 0)) return 0;
  const l = lot > 1 ? Math.round(lot) : 1;
  return Math.floor(Math.floor(maxRisk / per + 1e-9) / l) * l;
}

module.exports = { VERSION, DEFAULT_PARAMS, LIMITS, FALLBACK_PCT, cleanParams, unitOf, impliedMove, floorOf, settle, inBand, start, step, hit, money: money2, sizeFor };
