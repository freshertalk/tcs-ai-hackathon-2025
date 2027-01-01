"use strict";
// One plan (30 December 2026) — docs/architecture/52-one-plan.md. Where the stop goes, where the target goes, and when there is no trade.
//
// Five engines each had their own stop and target. Most stops were a few 5-minute bars wide: on 39,870 set-ups of 100 stocks over 59 sessions
// the middle one sat 9% of a normal day's range from the entry. Ordinary noise hit it, and the charges alone were as large as the whole
// risk. This is the one rule, and every engine now asks it:
//
//   STOP     where the idea is wrong (VWAP, the opening range, the bar's other end), but never nearer than MIN_STOP of the stock's daily range
//            and never so near that a round trip costs more than COST_SHARE of the risk
//   TARGETS  where a strong run from here ends, at this time of this day (market/wall.js), not a multiple of the stop: 0.8 of the reach is
//            touched on about one day in seven, 1.2 of it on one in twenty. They are far on purpose: a nearer one lost more on the same
//            entries. Most trades end at the square-off, and every screen says so
//   NO PLAN  "late": even a strong run from here would pay less than the trade risks. "wide": the stop this idea needs is so far away that
//            the same is true. "quiet": the stock moves so little in a day that this was so at 9:30 already
//
//   MEASURED on the same entries, after charges and slippage. The live call's 19,001: a target at 1× the risk lost 0.093% a trade, at 2× 0.075%,
//   at 0.8 of the reach 0.066%, at 1.2 of it 0.061%. The set-ups lost 0.12R a trade with this stop in place of several R. And the reward
//   against the risk after costs sorted them: under 0.6 lost 0.106%, 0.6 to 1 0.082%, 1 to 1.6 0.065%, over 1.6 0.032%. A stricter least than
//   1.5 before costs was no better in the second half of those days: it is not tuned further
//   NO stop or target turned an entry without an edge into one with it: this makes a trade cheaper, not right
//
// Pure: no clock, no network, no record, no order.

const WALL = require("./wall");
const COSTS = require("./costs");
const { onBand, bandTick } = require("./ticks");

const VERSION = "plan-v1";
const MIN_STOP = 0.35; // of the daily range (ATR)
const COST_SHARE = 0.15; // a round trip may cost this much of the risk
const TARGETS = [0.8, 1.2]; // of the reach
const MIN_REWARD = 1; // the first target pays at least this many times the risk after costs, and
const MIN_RR = 1.5; // this many before them: the owner's own risk gate asks for as much (server/risk-gate.js), and two rules would argue
const REACH_ATR = 1.09; // 9:15's reach in daily ATRs: the middle of 100 stocks, 90 sessions (0.87 to 1.24 at 9:30)
const NEXT = 570; // a plan for a session that has not begun is one for 9:30

const LAST_ENTRY = 885; // 2:45 PM
const MORNING = 11 * 60; // until then a trade that does not pay is the stock's doing, not the hour's

const { num, r2 } = require("../figures");

/** One side's reach until the close, as a share of the price (wall.js: a move that far comes on about 9 days in 100), from the daily range alone. */
function reachFor(/** @type {{ entry: number, atr: number, min?: number, left?: number | null }} */ { entry, atr, min = NEXT, left = null }) {
  if (!(entry > 0) || !(atr > 0)) return null;
  const pace = WALL.paceAt(min);
  const whole = (REACH_ATR * pace * atr) / entry;
  return num(left) ? whole * Math.sqrt(Math.min(1, Math.max(0, left) / Math.max(1, 930 - Math.max(555, min)))) : whole;
}

/**
 * The nearest a stop may be, ₹.
 * @param value the order's size in ₹, for its charges
 */
function minRisk(/** @type {{ entry: number, atr: number, value?: number, symbol?: string | null, min?: number | null }} */ { entry, atr, value = COSTS.VALUE, symbol = null, min = null }) {
  return Math.max(MIN_STOP * (atr > 0 ? atr : 0), COSTS.perShare(entry, { value, symbol, min: /** @type {number} */ (min) }) / COST_SHARE, 2 * bandTick(entry));
}

/** Whether a target `goes` ₹ away pays for a risk of `risk` ₹. */
const enough = (/** @type {number} */ goes, /** @type {number} */ risk, /** @type {number} */ cost) => goes / risk >= MIN_RR - 0.005 && (goes - cost) / (risk + cost) >= MIN_REWARD - 0.005;

/**
 * A trade's levels, or why there is none.
 * @param side "long" | "short" @param entry the price it would be taken at
 * @param stop where the idea is wrong, or null (then the least distance is used) @param atr the stock's daily range, ₹
 * @param min the minute of the day (9:30 for a session to come) @param reach wall.js reachOf when it is known, else worked out from atr
 * @param left minutes the trade is given, when it is not held to the close @param natural a target of the idea's own (VWAP, yesterday's close)
 * @param symbol the stock, where the caller knows it: the cost then counts its own spread at that hour (market/costs.js slipFor)
 * Returns { ok, why: null | "late" | "wide" | "quiet", side, entry, stop, risk, riskPct, targets: [₹, ₹], rr, rrNet (after costs), costPct, costR, widened }
 */
function planOf(/** @type {PlanOfArgs} */ { side, entry, stop = null, atr, min = NEXT, reach = null, left = null, natural = null, value = COSTS.VALUE, symbol = null } = /** @type {PlanOfArgs} */ ({})) {
  const s = side === "long" ? 1 : side === "short" ? -1 : 0;
  if (!s || !(entry > 0) || !(atr > 0)) return null;
  const usual = /** @type {number} */ (num(reach) && reach > 0 ? reach : reachFor({ entry, atr, min, left }));
  if (!(usual > 0)) return null;
  const least = minRisk({ entry, atr, value, symbol, min });
  const own = num(stop) ? (entry - stop) * s : 0;
  const risk0 = Math.max(own, least);
  const stopAt = onBand(entry - s * risk0);
  const risk = Math.abs(entry - stopAt) || risk0;
  const far = TARGETS.map((x) => usual * x * entry);
  const costPct = COSTS.roundTripPct({ value, symbol, min });
  const cost = (costPct / 100) * entry;
  // the idea's own target, when it lies between the least reward and the second target
  const nat = num(natural) ? (natural - entry) * s : null;
  const first = num(nat) && enough(nat, risk, cost) && nat <= far[1] ? nat : far[0];
  const t1 = onBand(entry + s * first);
  // 1 Jan 2027: on a share of a few rupees the two fell on one price step, and a trade of minutes could be offered a target at its own entry
  const t2 = onBand(entry + s * Math.max(far[1], first * 1.25, Math.abs(t1 - entry) + bandTick(t1)));
  const targets = [t1, t2].filter((x) => x > 0 && (x - entry) * s > 0);
  const rr = targets.length ? Math.abs(targets[0] - entry) / risk : 0;
  const rrNet = (rr * risk - cost) / (risk + cost);
  // a trade held for minutes ends by its clock, not at its target: the reward rule is for one held to the close
  const ok = num(left) ? targets.length > 1 : enough(rr * risk, risk, cost);
  // what is to blame: the stock, when the nearest sound stop did not pay at 9:30 either; the hour, when it no longer does; else this stop
  const pays = (/** @type {number | null} */ goes) => enough(/** @type {number} */ (goes) * TARGETS[0] * entry, least, cost);
  // 1 Jan 2027: before 11:00 it is still the stock. One that paid at 9:30 and no longer at 9:40 was told "too little of the day is left"
  const why = () => (!pays(reachFor({ entry, atr })) || (!pays(usual) && min < MORNING) ? "quiet" : !pays(usual) ? "late" : "wide");
  return {
    ok,
    why: ok ? null : why(),
    side,
    entry: r2(entry),
    stop: r2(stopAt),
    risk: r2(risk),
    riskPct: r2((risk / entry) * 100),
    targets: /** @type {number[]} */ (targets.map(r2)),
    rr: r2(rr),
    rrNet: r2(rrNet),
    costPct,
    costR: r2(cost / risk),
    widened: own < least * 0.98,
  };
}

/**
 * The last minute at which a plan drawn for 9:30 may still be entered: until then a strong run still pays for the risk.
 * @param plan planOf's, or { entry, risk } @returns the minute of the day (570 to 885)
 */
function goodUntil(/** @type {{ entry: number, risk: number, atr: number, value?: number }} */ { entry, risk, atr, value = COSTS.VALUE }) {
  const cost = COSTS.perShare(entry, { value });
  let last = NEXT;
  for (let m = NEXT; m <= LAST_ENTRY; m += 5) {
    const goes = /** @type {number} */ (reachFor({ entry, atr, min: m })) * TARGETS[0] * entry;
    if (!enough(goes, risk, cost)) break;
    last = m;
  }
  return last;
}

/** Why there is no plan, in words. */
/** @type {Record<string, string>} */ const WHY = {
  wide: "The stop this idea needs is so far away that even a strong run from here would earn less than 1.5 times what it risks.",
  late: "Too little of the day is left: even a strong run from here would earn less than 1.5 times what the smallest sound stop risks.",
  quiet: "This stock moves too little in a day: even a strong run from here would earn less than 1.5 times what the smallest sound stop risks.",
};
const whyNot = (/** @type {Shape} */ p) => (!p || p.ok ? "" : WHY[/** @type {string} */ (p.why)] || WHY.late);

module.exports = { VERSION, MIN_STOP, TARGETS, MIN_REWARD, MIN_RR, REACH_ATR, NEXT, LAST_ENTRY, minRisk, planOf, goodUntil, whyNot };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ side: string, entry: number, stop?: number | null, atr: number, min?: number, reach?: number | null, left?: number | null, natural?: number | null, value?: number, symbol?: string | null }} PlanOfArgs */
/** @typedef {{ ok?: boolean, why: string | null, side?: string, entry?: number, stop?: number, risk?: number, riskPct?: number, targets?: number[], rr?: number, rrNet?: number, costPct?: number, costR?: number, widened?: boolean }} Shape */
