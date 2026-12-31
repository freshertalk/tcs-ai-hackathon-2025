"use strict";
// The Exit Guard's rules (5 Dec 2026) — docs/architecture/25-exit-guard.md.
//
// PURE ARITHMETIC. Nothing here can reach Zerodha, a record, a clock or an AI model: every function takes plain values and
// returns plain values, so each rule can be tested with numbers. The guard itself (exitguard.js) feeds these with the live
// readings and is the only part that acts — and it acts only on the owner's approval.
//
//   money(pos, price)        what closing `pos` at `price` leaves: gross, every charge, net
//   floorOf(pos)             the first tick at which the round trip is a net profit (the limit never crosses it)
//   rangeOf(bars, now, …)    R: the stock's own average one-minute range (its noise)
//   bandOf(R, price)         how far an approved order may follow the price
//   driftOf(band, price)     how far the price may have moved by the time Approve is pressed before it is asked again
//   priceFor(pos, quote, …)  the LIMIT price: the best bid (long) / offer (short), inside the band, never past the floor
//   detect(pos, reading, memory, settings)   has the price turned? → { fire, reasons, … , memory }
//   outcomeOf(…)             afterwards: was exiting there better than waiting?

const { chargeParts } = require("./journal");

const TICK = 0.05;
const EPS = 1e-9;
const { num, r2 } = require("../figures");
const clamp = (/** @type {number} */ x, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, x));
/** To the exchange's tick: nearest, up, down (in whole ticks, so 1,218.90 never becomes 1,218.8999). */
const onTick = (/** @type {number} */ x) => r2(Math.round(x / TICK + EPS) * TICK);
const upTick = (/** @type {number} */ x) => r2(Math.ceil(x / TICK - 1e-6) * TICK);
const downTick = (/** @type {number} */ x) => r2(Math.floor(x / TICK + 1e-6) * TICK);
const rs = (/** @type {number} */ x) => `₹${Number(x).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const clock = (/** @type {number} */ ms) => new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", second: "2-digit" }).toUpperCase();

/** The three sensitivities. Only figures differ; the rules are the same. */
/** @type {Record<string, ProfilesRow>} */ const PROFILES = {
  early: { label: "Early", armR: 3, armPct: 0.3, ticks: 3, pullR: 0.8, pullRun: 0.05, confirm: 1, giveback: 0.25 },
  balanced: { label: "Balanced", armR: 4, armPct: 0.4, ticks: 3, pullR: 1.0, pullRun: 0.075, confirm: 2, giveback: 1 / 3 },
  patient: { label: "Patient", armR: 6, armPct: 0.6, ticks: 4, pullR: 1.5, pullRun: 0.12, confirm: 3, giveback: 0.45 },
};
/** @type {Record<string, boolean | string | number>} */ const DEFAULTS = { enabled: true, sensitivity: "balanced", minProfit: 250, approveSecs: 90, snoozeMins: 3, sound: true };
const SPIKE = { r: 3, pct: 0.35, windowMs: 180000, ease: 0.6 }; // a sudden jump: the last leg into the best, and how much tighter the pullback is
const HOLD = { looks: 3, ms: 2000 }; // a pullback counts once it has held this long (one stray print is not a turn)
const RSI = { hot: 68, cold: 32, turn: 4 };
const TAPE_MS = 5 * 60000;
const TAPE_MAX = 400;

/** Settings as they may be saved: unknown keys dropped, figures inside their limits. */
function cleanSettings(/** @type {Patch} */ patch = {}, /** @type {Patch} */ current = DEFAULTS) {
  const out = { ...DEFAULTS, ...current };
  if (typeof patch.enabled === "boolean") out.enabled = patch.enabled;
  if (typeof patch.sound === "boolean") out.sound = patch.sound;
  if (typeof patch.sensitivity === "string" && PROFILES[patch.sensitivity]) out.sensitivity = patch.sensitivity;
  const n = (/** @type {string | number} */ v, /** @type {number} */ lo, /** @type {number} */ hi, /** @type {number} */ was) => (num(Number(v)) && v !== "" && v !== null ? clamp(Math.round(Number(v)), lo, hi) : was);
  if (patch.minProfit !== undefined) out.minProfit = n(patch.minProfit, 0, 1000000, out.minProfit);
  if (patch.approveSecs !== undefined) out.approveSecs = n(patch.approveSecs, 30, 180, out.approveSecs);
  if (patch.snoozeMins !== undefined) out.snoozeMins = n(patch.snoozeMins, 1, 30, out.snoozeMins);
  return out;
}

/* ------------------------------------------------------------------------------------ money */

/**
 * What closing the whole position at `price` leaves. Charges are Zerodha's published rates for an NSE/BSE equity round trip
 * (the same estimator the Journal uses, corrected against the owner's own statements): the contract note is the truth.
 * @param pos - { side: "long"|"short", qty, avg, exchange, product, overnight? }
 */
function money(/** @type {Pos} */ pos, /** @type {number} */ price) {
  const long = pos.side !== "short";
  const qty = Math.abs(pos.qty);
  const buy = (long ? pos.avg : price) * qty;
  const sell = (long ? price : pos.avg) * qty;
  // bought and sold the same day is an intraday trade whatever the product; only shares carried overnight pay delivery rates
  const intraday = !(pos.product === "CNC" && Number(pos.overnight) > 0);
  // brokerage is per executed order: a position built in three orders has paid it three times (28 Dec 2026, finding N4)
  const orderBrokerage = num(pos.entryBrokerage) ? pos.entryBrokerage + Math.min(20, price * qty * 0.0003) : undefined;
  const p = chargeParts({ exchange: pos.exchange || "NSE", turnoverBuy: buy, turnoverSell: sell, intraday, orderBrokerage });
  const total = p.brokerage + p.stt + p.exchange + p.sebi + p.gst + p.stamp + p.dp;
  const gross = (long ? price - pos.avg : pos.avg - price) * qty;
  return {
    price: r2(price),
    qty,
    gross: r2(gross),
    charges: { brokerage: r2(p.brokerage), stt: r2(p.stt), exchange: r2(p.exchange), sebi: r2(p.sebi), gst: r2(p.gst), stamp: r2(p.stamp), dp: r2(p.dp), total: r2(total) },
    net: r2(gross - total),
    perShare: r2((gross - total) / Math.max(1, qty)),
  };
}

/** The first tick at which closing leaves a net profit after every charge: the lowest such price for a long, the highest for a short. */
function floorOf(/** @type {Pos} */ pos) {
  const long = pos.side !== "short";
  const qty = Math.max(1, Math.abs(pos.qty));
  const c = money(pos, pos.avg).charges.total / qty;
  let p = long ? upTick(pos.avg + c * 0.8) : downTick(pos.avg - c * 0.8);
  for (let i = 0; i < 4000; i += 1) {
    if (money(pos, p).net > 0) return p;
    p = r2(p + (long ? TICK : -TICK));
    if (p <= 0) break;
  }
  return null;
}

/** How far the price must move for the round trip to pay its own charges, in percent of the entry (0.11 on a small order, less on a large one). */
function breakEvenPct(/** @type {Pos} */ pos) {
  if (!num(pos.avg) || pos.avg <= 0) return 0.11;
  const f = floorOf(pos);
  return num(f) ? Math.abs(f / pos.avg - 1) * 100 : 0.11;
}

/* --------------------------------------------------------------------------------- the stock's own noise */

/** R: the average high-to-low of the last ten finished one-minute bars. Without bars: the coach's trail unit, else 0.1% of the price. */
function rangeOf(/** @type {Bar[]} */ bars, /** @type {number} */ now, /** @type {{ unit?: number | null, avg?: number | null }} */ { unit = null, avg = null } = {}) {
  const done = (bars || []).filter((b) => b && num(b.h) && num(b.l) && b.t + 60000 <= now).slice(-10);
  let R = done.length >= 3 ? done.reduce((a, b) => a + (b.h - b.l), 0) / done.length : num(unit) && unit > 0 ? unit / 2.5 : num(avg) ? avg * 0.001 : TICK * 4;
  if (num(avg) && avg > 0) R = Math.min(R, avg * 0.005); // one wild minute does not make the whole stock wild
  return Math.max(2 * TICK, R);
}

/** How far an approved order may follow the price: a quarter of R, at least 2 ticks, at most 0.05% of the price. */
function bandOf(/** @type {number} */ R, /** @type {number} */ price) {
  const lo = 2 * TICK;
  return onTick(clamp(0.25 * R, lo, Math.max(lo, price * 0.0005)));
}

/** How far the price may have moved against the owner between what he saw and his press before he is asked again. */
function driftOf(/** @type {number} */ band, /** @type {number} */ price) {
  return onTick(Math.max(2 * band, price * 0.0008));
}

/* -------------------------------------------------------------------------------------- the price */

/**
 * The LIMIT price for closing `pos` now.
 *
 * EVERY PRICE RETURNED AS `limit` IS A PRICE ACTUALLY QUOTED IN THE ORDER BOOK — the best bid / offer itself, or one of the
 * book's own levels. Nothing is computed and then sent, so the exchange's tick size for that stock (1 paisa, 5 paise, 10 paise…
 * it differs by price and is revised by the exchange) is always respected. The floor and the band are BOUNDS: prices are
 * compared with them, never set to them.
 * @param quote - { bid, ask } — the live touch
 * @param opts - { floor, band, anchor?, depth? }  anchor: the touch at the moment of approval (the band is measured from it;
 *               without one the band is measured from the touch itself); depth: { b: [[price, qty]…], a: [[price, qty]…] }
 * Returns { ok: true, limit, touch, anchor, worst, swept } | { ok: false, reason: "no_quote" | "below_floor" | "out_of_band" }
 * @returns {PriceForResult}
 */
function priceFor(/** @type {Pos} */ pos, /** @type {Quote} */ quote, /** @type {{ floor: number, band: number, anchor?: number | null, depth?: { b: number[][], a: number[][] } | null }} */ { floor, band, anchor = null, depth = null } = {}) {
  const long = pos.side !== "short";
  const s = long ? 1 : -1;
  const touch = quote ? (long ? quote.bid : quote.ask) : null;
  if (!num(touch) || touch <= 0) return { ok: false, reason: "no_quote" };
  if (!num(floor)) return { ok: false, reason: "below_floor" };
  if (s * (touch - floor) < -EPS) return { ok: false, reason: "below_floor", touch: r2(touch) };
  const a = num(anchor) ? anchor : touch;
  const worst = r2(a - s * band); // the furthest the order may ever go (a bound, never a price that is sent)
  if (s * (touch - worst) < -EPS) return { ok: false, reason: "out_of_band", touch: r2(touch), worst };
  let limit = touch;
  let swept = false;
  // the top level is smaller than the quantity: the limit is the level that completes it, so the order is not left half done
  const levels = depth && Array.isArray(long ? depth.b : depth.a) ? (long ? depth.b : depth.a).filter((/** @type {number[]} */ l) => Array.isArray(l) && l[0] > 0 && l[1] > 0) : [];
  if (levels.length) {
    let left = Math.abs(pos.qty);
    for (const [px, q] of levels) {
      if (s * (px - worst) < -EPS || s * (px - floor) < -EPS) break; // past the band or the floor: that level is not taken
      if (s * (px - limit) < 0) {
        limit = px;
        swept = true;
      }
      left -= q;
      if (left <= 0) break;
    }
  }
  return { ok: true, limit: r2(limit), touch: r2(touch), anchor: r2(a), worst: s * (worst - floor) < 0 ? floor : worst, swept: swept && Math.abs(limit - touch) > EPS };
}

/* ------------------------------------------------------------------------- the loss side (27 Dec 2026) */
// The Loss Shield's popups (trading/lossshield.js). The same proposal and the same single LIMIT order on the owner's press,
// but for a position that is LOSING: there is no break-even floor to hold, so the band the popup states is the only bound.

const PROTECT = { looks: 2, ms: 1500, evidenceShare: 0.25, evidenceMin: 250, clearLooks: 3, maxSnoozeMs: 30 * 60000, maxUnansweredMs: 15 * 60000, growShare: 0.5 };
/** In place of the break-even floor for a protective exit: no floor (the band alone holds the order). */
const protectFloor = (/** @type {Pos} */ pos) => (pos.side === "short" ? 1e9 : 0.01);
/** How far a protective exit may follow the price: three quarters of R, at least 4 ticks, at most 0.15% of the price. */
function protectBand(/** @type {number} */ R, /** @type {number} */ price) {
  const lo = 4 * TICK;
  return onTick(clamp(0.75 * (num(R) ? R : 0), lo, Math.max(lo, price * 0.0015)));
}
const newProtect = () => ({ rule: "", holdN: 0, holdSince: 0, mutedUntil: 0, okN: 0, nos: 0, unanswered: 0, lossAtMute: 0 });

/**
 * How long a losing position is left alone after a protective proposal ended, so one position cannot ring all day:
 * each "Not now" doubles the wait (3, 6, 12 … minutes, at most 30), each unanswered proposal too (1, 2, 4 … at most 15).
 * A loss that has grown by `protectStep` since then is asked about at once, whatever the wait (rules.protect).
 * @param mem     the position's protect memory, BEFORE this ending is counted
 * @param state   how the proposal ended: "dismissed" | "expired" | "withdrawn" | …
 * Returns { ms, nos, unanswered }
 */
function protectQuiet(/** @type {Mem} */ mem, /** @type {string} */ state, /** @type {number} */ snoozeMins) {
  const m = { ...newProtect(), ...(mem || {}) };
  if (state === "dismissed") return { ms: Math.min(PROTECT.maxSnoozeMs, Math.max(1, snoozeMins) * 60000 * 2 ** m.nos), nos: m.nos + 1, unanswered: m.unanswered };
  if (state === "expired") return { ms: Math.min(PROTECT.maxUnansweredMs, 60000 * 2 ** m.unanswered), nos: m.nos, unanswered: m.unanswered + 1 };
  return { ms: state === "withdrawn" ? 0 : 15000, nos: m.nos, unanswered: m.unanswered };
}
/** The further loss that ends a wait early: half of the limit for one trade, or half of the loss it was left at. */
const protectStep = (/** @type {number | null} */ tradeCap, /** @type {number} */ lossAtMute) => r2(PROTECT.growShare * (num(tradeCap) && tradeCap > 0 ? tradeCap : lossAtMute));

/**
 * Should the owner be asked to close this LOSING position?
 * @param pos - { side, qty, avg, exchange, product, overnight? }
 * @param reading - { now, last, bid, ask, coach: { state, reasons? } }
 * @param shield   TradingService.shieldFor(key): { on, tradeCap, lock, stop, stopSide }
 * @param memIn    the last answer's `memory`, or null
 * Returns { fire, breach, rule, loss, reasons, memory }
 *   rule  "stop"  the price reached the stop named with the entry
 *         "cap"   the loss after charges reached the limit for one trade
 *         "day"   the day's (or the week's) loss limit is reached and this position is losing
 *         "coach" the desk's own exit reading says exit now, and the loss is a real amount
 *   breach: a rule holds on this look · fire: it has held long enough and the position is not snoozed
 * @param {Pos} pos
 * @param {Reading} reading
 * @param {Shield | null} shield
 * @param {Mem} [memIn]
 * @returns {ProtectResult}
 */
function protect(pos, reading, shield, memIn) {
  const mem = { ...newProtect(), ...(memIn || {}) };
  const none = (/** @type {number} */ loss = 0) => {
    Object.assign(mem, { rule: "", holdN: 0, holdSince: 0 });
    return { fire: false, breach: false, rule: "", loss, reasons: [], memory: mem };
  };
  if (!shield || !shield.on || !num(pos.avg) || pos.avg <= 0) return none();
  const long = pos.side !== "short";
  const s = long ? 1 : -1;
  const touch = long ? reading.bid : reading.ask;
  const at = num(touch) && touch > 0 ? touch : reading.last;
  if (!num(at) || at <= 0) return none();
  const net = money(pos, at).net;
  const loss = net < 0 ? r2(-net) : 0;
  if (!(loss > 0)) return none();
  const named = num(shield.stop) && shield.stop > 0 && (shield.stopSide === "BUY") === long ? shield.stop : null;
  /** @type {Partial<NonNullable<typeof reading.coach>>} */ const coach = reading.coach || {};
  let rule = "";
  /** @type {string[]} */ const reasons = [];
  if (named !== null && num(reading.last) && s * (reading.last - named) <= EPS) {
    rule = "stop";
    reasons.push(`The price (${rs(reading.last)}) reached the stop you named with this trade: ${rs(named)}.`);
  } else if (num(shield.tradeCap) && shield.tradeCap > 0 && loss >= shield.tradeCap) {
    rule = "cap";
    reasons.push(`This position is down ${rs(loss)} after charges. Your limit for one trade is ${rs(shield.tradeCap)}.`);
  } else if (shield.lock) {
    rule = "day";
    reasons.push(`${shield.lock.reason} This position is losing ${rs(loss)}.`);
  } else if (coach.state === "exit-now" && loss >= Math.max(PROTECT.evidenceMin, num(shield.tradeCap) ? shield.tradeCap * PROTECT.evidenceShare : 0)) {
    rule = "coach";
    reasons.push(`The desk's exit reading says exit now, and the position is down ${rs(loss)} after charges.`);
    for (const t of (Array.isArray(coach.reasons) ? coach.reasons : []).slice(0, 2)) if (t) reasons.push(String(t));
  }
  // 28 Dec 2026: a sniper's shot that has stopped working, by a rule that proved itself in replay (market/shotrules.js)
  if (!rule && shield.leave && shield.leave.text) {
    rule = "shot";
    reasons.push(String(shield.leave.text));
  }
  if (!rule) return none(loss);
  // one stray print is not a breach: the same rule must hold on two looks, a second and a half apart
  if (mem.rule !== rule) Object.assign(mem, { rule, holdN: 0, holdSince: reading.now });
  mem.holdN += 1;
  const held = mem.holdN >= PROTECT.looks && reading.now - mem.holdSince >= PROTECT.ms;
  // left alone after "Not now" or no answer — unless the loss has grown materially since: that is asked about at once
  const muted = mem.mutedUntil > reading.now;
  const grown = muted && mem.lossAtMute > 0 && loss >= mem.lossAtMute + protectStep(shield.tradeCap, mem.lossAtMute);
  if (grown) reasons.push(`The loss has grown from ${rs(mem.lossAtMute)} to ${rs(loss)} since you were last asked.`);
  return { fire: held && (!muted || grown), breach: true, rule, loss, reasons, memory: mem };
}

/* ------------------------------------------------------------------------------------ the detector */

const newMemory = (/** @type {Pos} */ pos) => ({ best: pos.avg, bestAt: pos.entryAt || 0, rsiBest: null, rsiAt: 0, tape: [], holdN: 0, holdSince: 0, mutedUntil: 0, mutedBest: null, firedAt: 0 });

/** The last few DIFFERENT prices on the tape, oldest first. */
function prints(/** @type {number[][]} */ tape, /** @type {number} */ n) {
  /** @type {number[]} */ const out = [];
  for (let i = tape.length - 1; i >= 0 && out.length < n; i -= 1) if (!out.length || Math.abs(tape[i][1] - out[0]) > EPS) out.unshift(tape[i][1]);
  return out;
}

/**
 * One look at one position.
 * @param pos - { symbol, side, qty, avg, entryAt, exchange, product }
 * @param reading - { now, last, bid, ask, bars, unit, rsi, flow: { pressure, deltaRatio60Pct }, coach: { state, word, pressure }, peak: { price, at } }
 * @param memIn    the memory this function returned last time (null the first time)
 * @param settings - { sensitivity, minProfit }
 * Returns { memory, armed, fire, mode, best, bestAt, run, pull, need, R, spike, givebackPct, score, wanted, checks, hard, reasons, exit, blocked }
 */
function detect(/** @type {Pos} */ pos, /** @type {Reading} */ reading, /** @type {MemIn | null} */ memIn, /** @type {Patch} */ settings = DEFAULTS) {
  const P = PROFILES[settings.sensitivity] || PROFILES.balanced;
  const long = pos.side !== "short";
  const s = long ? 1 : -1;
  const now = reading.now;
  const last = reading.last;
  const mem = { ...newMemory(pos), ...(memIn || {}) };
  mem.tape = (mem.tape || []).slice();
  /** @type {Out} */ const out = { memory: mem, armed: false, fire: false, mode: "turn", best: mem.best, bestAt: mem.bestAt, run: 0, pull: 0, need: 0, R: 0, spike: false, givebackPct: 0, score: 0, wanted: P.confirm, checks: [], hard: false, reasons: [], exit: null, blocked: null };
  if (!num(last) || last <= 0 || !num(pos.avg) || pos.avg <= 0) {
    out.blocked = "no_price";
    return out;
  }

  /* ---- the tape: about one price a second, five minutes */
  const tail = mem.tape[mem.tape.length - 1];
  if (!tail || now - tail[0] >= 900 || Math.abs(tail[1] - last) > EPS) mem.tape.push([now, last]);
  while (mem.tape.length && (now - mem.tape[0][0] > TAPE_MS || mem.tape.length > TAPE_MAX)) mem.tape.shift();

  /* ---- the best price since entry: this guard's own, and the coach's (which was rebuilt from the minute bars) */
  let newBest = false;
  if (reading.peak && num(reading.peak.price) && s * (reading.peak.price - mem.best) > EPS) {
    mem.best = reading.peak.price;
    mem.bestAt = reading.peak.at || now;
    newBest = true;
  }
  if (s * (last - mem.best) > EPS) {
    mem.best = last;
    mem.bestAt = now;
    newBest = true;
  }
  const R = rangeOf(reading.bars, now, { unit: reading.unit, avg: pos.avg });
  // the most stretched RSI seen around the best (within three minutes of it)
  if (num(reading.rsi)) {
    const stale = now - (mem.rsiAt || 0) > SPIKE.windowMs;
    const nearBest = newBest || s * (mem.best - last) <= Math.max(2 * TICK, 0.5 * R);
    if (nearBest && (stale || !num(mem.rsiBest) || s * (reading.rsi - mem.rsiBest) > 0)) {
      mem.rsiBest = reading.rsi;
      mem.rsiAt = now;
    } else if (nearBest) mem.rsiAt = now;
  }
  // a new best after "Not now": the old refusal is spent, the next turn is a new question
  if (mem.mutedUntil && num(mem.mutedBest) && s * (mem.best - mem.mutedBest) >= 2 * TICK - EPS) mem.mutedUntil = 0;

  const run = s * (mem.best - pos.avg);
  const pull = s * (mem.best - last);
  Object.assign(out, { best: r2(mem.best), bestAt: mem.bestAt, run: r2(run), pull: r2(pull), R: r2(R) });

  /* ---- worth protecting? */
  const armRun = Math.max(P.armR * R, (P.armPct / 100) * pos.avg);
  out.armRun = r2(armRun);
  out.armed = run >= armRun - EPS;

  /* ---- was the last leg into the best a sudden jump? */
  const before = mem.bestAt - SPIKE.windowMs;
  let pxBefore = null;
  const t0 = mem.tape.find((/** @type {number[]} */ x) => x[0] >= before);
  if (t0 && mem.tape[0][0] <= mem.bestAt - 60000 && t0[0] < mem.bestAt) pxBefore = t0[1];
  if (pxBefore === null) {
    const bar = (reading.bars || []).filter((b) => b && b.t <= before).slice(-1)[0];
    if (bar && num(bar.c) && before - bar.t <= 5 * 60000) pxBefore = bar.c;
  }
  const leg = pxBefore === null ? null : s * (mem.best - pxBefore);
  out.spike = leg !== null && leg >= Math.max(SPIKE.r * R, (SPIKE.pct / 100) * pos.avg) - EPS;
  out.leg = r2(leg);

  /* ---- has it turned? */
  const floorNeed = P.ticks * TICK;
  let need = Math.max(floorNeed, P.pullR * R, P.pullRun * Math.max(0, run));
  if (out.spike) need = Math.max(floorNeed, need * SPIKE.ease);
  need = onTick(need);
  out.need = need;
  const giveback = run > 0 ? pull / run : 0;
  out.givebackPct = Math.round(clamp(giveback, 0, 9.99) * 100);
  if (pull >= need - EPS) {
    mem.holdN = (mem.holdN || 0) + 1;
    if (!mem.holdSince) mem.holdSince = now;
  } else {
    mem.holdN = 0;
    mem.holdSince = 0;
  }
  const held = mem.holdN >= HOLD.looks && now - mem.holdSince >= HOLD.ms;
  out.held = held;

  /* ---- the confirmations */
  /** @type {{ key: string, text: string }[]} */ const checks = [];
  const side = long ? "high" : "low";
  const p4 = prints(mem.tape, 4);
  if (p4.length === 4 && s * (p4[1] - p4[0]) < 0 && s * (p4[2] - p4[1]) < 0 && s * (p4[3] - p4[2]) < 0) checks.push({ key: "prints", text: `Three prices in a row, each ${long ? "lower" : "higher"}: ${p4.map((x) => rs(x)).join(" → ")}.` });
  if (num(reading.rsi) && num(mem.rsiBest)) {
    if (long && mem.rsiBest >= RSI.hot && reading.rsi <= mem.rsiBest - RSI.turn) checks.push({ key: "rsi", text: `RSI was stretched at ${Math.round(mem.rsiBest)} near the high and has turned down to ${Math.round(reading.rsi)}.` });
    if (!long && mem.rsiBest <= RSI.cold && reading.rsi >= mem.rsiBest + RSI.turn) checks.push({ key: "rsi", text: `RSI was stretched at ${Math.round(mem.rsiBest)} near the low and has turned up to ${Math.round(reading.rsi)}.` });
  }
  const f = reading.flow || null;
  if (f && num(f.pressure) && s * f.pressure <= -30) checks.push({ key: "book", text: `The order book is against the position: ${long ? "sellers" : "buyers"} pressing (${f.pressure > 0 ? "+" : ""}${Math.round(f.pressure)}).` });
  if (f && num(f.deltaRatio60Pct) && s * f.deltaRatio60Pct <= -20) checks.push({ key: "trades", text: `The last minute's trades are net ${long ? "selling" : "buying"} (${Math.abs(Math.round(f.deltaRatio60Pct))}% of the volume).` });
  const bars = (reading.bars || []).filter((b) => b && num(b.h) && num(b.l) && num(b.c));
  const peakBar = bars.find((b) => b.t <= mem.bestAt && mem.bestAt < b.t + 60000 && b.t + 60000 <= now);
  if (peakBar && num(peakBar.v)) {
    const prior = bars.filter((b) => b.t < peakBar.t && num(b.v)).slice(-20);
    const usual = prior.length >= 5 ? prior.reduce((a, b) => a + b.v, 0) / prior.length : null;
    const range = peakBar.h - peakBar.l;
    const back = long ? peakBar.h - peakBar.c : peakBar.c - peakBar.l;
    if (usual && peakBar.v >= 2 * usual && range > 0 && back >= 0.4 * range) checks.push({ key: "climax", text: `The minute that made the ${side} had ${(peakBar.v / usual).toFixed(1)} times the usual volume and closed well back from it.` });
  }
  const prev = bars.filter((b) => b.t + 60000 <= now).slice(-1)[0];
  if (prev && s * (last - (long ? prev.l : prev.h)) < -EPS) checks.push({ key: "break", text: `The price has broken the ${long ? "low" : "high"} of the last finished minute (${rs(long ? prev.l : prev.h)}).` });
  const c = reading.coach || null;
  if (c && (["tighten", "book-part", "exit-now"].includes(c.state) || (num(c.pressure) && c.pressure >= 60))) checks.push({ key: "coach", text: `The exit coach agrees: ${c.word || c.state}${num(c.pressure) ? ` (exit pressure ${Math.round(c.pressure)} of 100)` : ""}.` });
  out.checks = checks;
  out.score = checks.length;
  out.hard = giveback >= P.giveback - EPS;

  /* ---- the exit it would propose, and whether that is still a profit worth the popup */
  const touch = long ? reading.bid : reading.ask;
  const want = Math.max(0, Number(settings.minProfit) || 0);
  if (num(touch) && touch > 0) out.exit = money(pos, touch);

  const turned = out.armed && held && (out.score >= P.confirm || out.hard);
  out.mode = out.hard && out.score < P.confirm ? "giveback" : out.spike ? "spike" : "turn";
  if (!turned) return out;
  if (!out.exit) out.blocked = "no_quote";
  else if (out.exit.net <= 0) out.blocked = "not_a_profit";
  else if (out.exit.net < want) out.blocked = "too_small";
  else if (mem.mutedUntil && now < mem.mutedUntil) out.blocked = "muted";
  if (out.blocked) return out;

  out.fire = true;
  mem.firedAt = now;
  const lead = `It ran ${rs(run)} a share in your favour to ${rs(mem.best)}${mem.bestAt ? ` at ${clock(mem.bestAt)}` : ""} and has come back ${rs(pull)} to ${rs(last)}.`;
  out.reasons = [lead];
  if (out.spike) out.reasons.push(`The last leg was a sudden ${long ? "jump" : "fall"} (${rs(leg)} in under three minutes): moves like this come back fastest.`);
  if (out.hard) out.reasons.push(`${out.givebackPct}% of the best profit has been given back.`);
  for (const k of checks) out.reasons.push(k.text);
  return out;
}

/* ------------------------------------------------------------------------------------ orders already waiting */

/**
 * What is already waiting at Zerodha for this position, and what the exit may do about it. The guard never has two closing
 * orders in the market: with none waiting it places one; with exactly one for the whole position it changes THAT order into
 * the exit (and back, if it is not filled); anything else it leaves alone and says why.
 * @param orders  today's orders as the trading service shapes them
 * @param isLive  (status) => is this order still waiting?
 * Returns { reuse: order | null, blocked: string | null, notes: string[] }
 */
function planFor(/** @type {Pos} */ pos, /** @type {Order2[]} */ orders, /** @type {(s: string) => boolean} */ isLive) {
  const long = pos.side !== "short";
  const closeSide = long ? "SELL" : "BUY";
  const mine = (orders || []).filter((o) => o && isLive(o.status) && o.symbol === pos.symbol && o.exchange === pos.exchange && o.product === pos.product);
  const closing = mine.filter((o) => o.side === closeSide);
  const adding = mine.filter((o) => o.side !== closeSide);
  const word = (/** @type {Order2} */ o) => `${o.side} ${o.pending || o.quantity} ${o.type}${o.trigger > 0 ? `, trigger ${rs(o.trigger)}` : ""}${o.price > 0 ? `, price ${rs(o.price)}` : ""}`;
  const notes = adding.map((o) => `A ${o.side} order is also waiting in ${pos.symbol} (${word(o)}). The Exit Guard leaves it alone: cancel it yourself if you no longer want it.`);
  if (!closing.length) return { reuse: null, blocked: null, notes };
  if (closing.some((o) => o.variety !== "regular" || o.parentId)) return { reuse: null, blocked: `A cover or after-market order is waiting for this position (${word(closing[0])}). Close this one from Kite.`, notes };
  if (closing.length > 1) return { reuse: null, blocked: `${closing.length} closing orders are already waiting for this position. The Exit Guard never adds another: close this one from Kite or the Positions page.`, notes };
  const o = closing[0];
  const waiting = o.pending > 0 ? o.pending : o.quantity;
  if (waiting !== Math.abs(pos.qty)) return { reuse: null, blocked: `A closing order for a different quantity is waiting (${word(o)}; the position is ${Math.abs(pos.qty)}). The Exit Guard never adds a second one: close this from Kite or the Positions page.`, notes };
  const kind = o.type === "SL" || o.type === "SL-M" ? "stop-loss" : "closing order";
  notes.unshift(`Your waiting ${kind} (${word(o)}) will be changed into this exit, and changed back if the exit is not filled. There are never two closing orders.`);
  // tag (6 Dec 2026): whose order it is — a Risk Guardian stop (RG…) is only re-used through the Guardian's hand-over
  return { reuse: { id: o.id, variety: o.variety, type: o.type, price: o.price, trigger: o.trigger, quantity: waiting, kind, tag: o.tag || "" }, blocked: null, notes };
}

/* ------------------------------------------------------------------------------------ afterwards */

/**
 * Was exiting at `ref` better than waiting? `bars` are the one-minute bars after the proposal ended.
 * saved > 0: the price went on against the position, so the exit kept that much; saved < 0: it went on in favour.
 */
function outcomeOf(/** @type {ProposeOut} */ pos, /** @type {number} */ ref, /** @type {number} */ endAt, /** @type {Bar[]} */ bars) {
  const long = pos.side !== "short";
  const s = long ? 1 : -1;
  const qty = Math.abs(pos.qty);
  const after = (bars || []).filter((b) => b && num(b.c) && b.t >= endAt - 60000 && b.t <= endAt + 16 * 60000);
  if (!after.length || !num(ref)) return null;
  const at = (/** @type {number} */ mins) => {
    const b = after.filter((x) => x.t <= endAt + mins * 60000).slice(-1)[0];
    return b ? b.c : null;
  };
  const p5 = at(5);
  const p15 = at(15);
  const fav = after.reduce((m, b) => (s * ((long ? b.h : b.l) - m) > 0 ? (long ? b.h : b.l) : m), ref);
  const adv = after.reduce((m, b) => (s * ((long ? b.l : b.h) - m) < 0 ? (long ? b.l : b.h) : m), ref);
  const saved = p15 === null ? null : r2(s * (ref - p15) * qty);
  return { ref: r2(ref), after5: r2(p5), after15: r2(p15), bestAfter: r2(fav), worstAfter: r2(adv), saved, missed: r2(s * (fav - ref) * qty), verdict: saved === null ? "unknown" : saved > 0 ? "exit-better" : saved < 0 ? "wait-better" : "same" };
}

/** What is still waiting of an order (Zerodha's pending, else quantity − filled − cancelled). */
const pendingOf = (/** @type {Order2} */ o) => (!o ? 0 : Number(o.pending) > 0 ? Number(o.pending) : Math.max(0, (Number(o.quantity) || 0) - (Number(o.filled) || 0) - (Number(o.cancelled) || 0)));

/** The Risk Guardian's order tags (riskguardian/venue.js isOurs). */
const RG_TAG_RE = /^RG[0-9A-Z]{7}$/;

module.exports = { PROTECT, protect, protectFloor, protectBand, newProtect, protectQuiet, protectStep, pendingOf, RG_TAG_RE, TICK, PROFILES, DEFAULTS, HOLD, cleanSettings, money, floorOf, breakEvenPct, rangeOf, bandOf, driftOf, priceFor, planFor, detect, newMemory, outcomeOf, onTick, upTick, rs, clock };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../horizon").FlowForRead} FlowForRead */
/** @typedef {import("../market/flow").BookNowLean} BookNowLean */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("./exitguard").ProposeOut} ProposeOut */
/** @typedef {import("./exitguard").ViewEvent} ViewEvent */
/** @typedef {import("./exitguard").ViewPrice} ViewPrice */
/** @typedef {import("./exitguard").ViewSending} ViewSending */
/** @typedef {import("./exitguard").ViewTrigger} ViewTrigger */
/** @typedef {{ no: number, date: string, emi: number, principal: number, interest: number, closing: number, rate: null }} Row */
/** @typedef {NonNullable<ReturnType<typeof planFor>> & { rows?: Row[], how?: string, amount?: number, rate?: number, docId?: string, uploadedAt?: string }} PlanForOut */
/** @typedef {{ minProfit?: number, sensitivity?: string, approveSecs?: number, nonsense?: boolean, enabled?: boolean, snoozeMins?: number, sound?: boolean }} Patch */
/** @typedef {{ symbol?: string, side: string, qty: number, avg: number, entryAt?: number, product?: string, key?: string, exchange?: string, overnight?: number, id?: string, action?: string, state?: string, kind?: string, protect?: Protect | null, createdAt?: number, expiresAt?: number, endAt?: number | null, mode?: string, sensitivity?: string, trigger?: ViewTrigger, reasons?: string[], price?: ViewPrice, money?: Money, plan?: PlanForOut | null, approval?: Approval | null, order?: Order | null, result?: null, outcome?: null, why?: string, alert?: string, events?: ViewEvent[], entryBrokerage?: number, sending?: ViewSending, scoreTries?: number }} Pos */
/** @typedef {{ rule: string, loss: number, cap: number, stop: number | null }} Protect */
/** @typedef {{ price: number, qty: number, gross: number, charges: MoneyCharges, net: number, perShare: number, bestNet: number, givenBack: number }} Money */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof money>>["charges"]>} MoneyCharges */
/** @typedef {{ by: string, at: number, ref?: string, answer: string, seen?: number, touch?: number }} Approval */
/** @typedef {{ id: string, variety: string, reused: PlanForReuse | null, placedAt: number, price: number, anchor: number, worst: number, floor: number, qty: number, filled: number, average: number | null, status: string, message: string, moves: { at: number, from: number, to: number }[], steps: number, misses: number, nextAt: number, asked: string, unconfirmed?: boolean, checks?: number, limbo: number, blind: number, short: number }} Order */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof planFor>>["reuse"]>} PlanForReuse */
/** @typedef {{ last: number, bid: number, ask: number, at: number }} Quote */
/** @typedef {{ rule: string, holdN: number, holdSince: number, mutedUntil: number, okN: number, nos: number, unanswered: number, lossAtMute: number }} Mem */
/** @typedef {{ now: number, last: number, bid: number, ask: number, coach: { state: string, reasons?: string[], word?: string, pressure?: number }, bars: unknown[], unit?: number, rsi?: number, flow?: Flow | null, peak?: null }} Reading */
/** @typedef {{ read?: FlowForRead, on?: boolean, tilts?: number[] | null, gain?: number | null, evidence?: number, at?: string, buyShare?: number, imb?: number, oi15Pct?: number, position?: string, inUse?: boolean, tilt?: number, gain15?: number | null, scored?: number, available?: boolean, pressure?: number, label?: string, buyTotal?: number, sellTotal?: number, deltaRatio60Pct?: number, volume60?: number, lean?: BookNowLean, wall?: null, spread?: number, bid?: number, ask?: number, spreadTicks?: number, snapshot?: () => unknown }} Flow */
/** @typedef {{ on: boolean, tradeCap: number | null, lock: Lock | null, stop: number | null, stopSide: null, leave: null }} Shield */
/** @typedef {{ kind?: string, day?: string, week?: string, reason?: string, at?: string | number, net?: number, level?: number }} Lock */
/** @typedef {{ best: number, bestAt: number, rsiBest: number | null, rsiAt: number, tape: number[][], holdN: number, holdSince: number, mutedUntil: number, mutedBest: number | null, firedAt: number }} MemIn */
/** @typedef {{ id: string, status: string, variety: string, exchange: string, symbol: string, side: string, type: string, product: string, quantity: number, pending: number, filled: number, cancelled: number, price: number, trigger: number, average: number, tag: string, parentId?: null, exchangeId?: null, message?: string, token?: undefined, validity?: string, placedAt?: string | null, exchangeAt?: null, placedBy?: string }} Order2 */
/** @typedef {NonNullable<ReturnType<typeof money>>} MoneyOut */
/** @typedef {{ memory: MemIn, armed: boolean, fire: boolean, mode: string, best: number, bestAt: number, run: number, pull: number, need: number, R: number, spike: boolean, givebackPct: number, score: number, wanted: number, checks: { key: string, text: string }[], hard: boolean, reasons: string[], exit: MoneyOut | null, blocked: null, armRun?: number, leg?: number | null, held?: boolean }} Out */
/** @typedef {{ label: string, armR: number, armPct: number, ticks: number, pullR: number, pullRun: number, confirm: number, giveback: number }} ProfilesRow */
/** @typedef {{ ok: boolean, limit?: number, touch?: number, anchor?: number, worst?: number, swept?: boolean, reason?: string }} PriceForResult */
/** @typedef {{ fire: boolean, breach: boolean, rule: string, loss: number, reasons: string[], memory: Mem }} ProtectResult */
