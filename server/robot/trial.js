"use strict";
// What a change to the paper robot's rulebook is worth, measured on trades (30 Dec 2026, docs/architecture/55-real-feedback.md).
//
// Until then a mistake seen three times changed a rule, and the change was "kept" when the trades after it were no worse: two to
// four trades became a rule, and nothing ever said it helped. Now a change is worth what it would have made or saved, trade by trade,
// in R after charges:
//
//   AN ENTRY RULE  (a higher score, an hour closed, a side held to a higher bar) is worth the results of the trades it keeps out,
//                  with the sign turned: keeping out a trade that lost 0.6R is worth +0.6R, keeping out a winner costs its gain.
//   AN EXIT RULE   (the stop to the entry sooner, the give-back, the share booked, the trail) is worth the same trade run twice over
//                  its own stored 5-minute bars, by the rules with and without the change, with the robot's own hands (engine.step).
//
// Trades of one session move together, so the error is worked out by whole sessions (trading/ownrecord.js meanOf). RULE holds what is
// needed at each of the three looks: to propose, to pass the trial on the sessions that follow, and to stay.
//
// Pure: no clock, no network, no database.

const E = require("./engine");
const { meanOf } = require("../trading/ownrecord");

const RULE = {
  window: 40, // sessions a proposal looks at
  found: { trades: 20, sessions: 8, times: 2 }, // the gain over twice its error: with nothing in it, one look in forty says so by luck
  trial: { trades: 10, sessions: 8, times: 1.5, max: 30 }, // many looks are taken, so it has to gain again on later sessions, not in use yet
  check: { trades: 10, sessions: 10, times: 1, max: 40 }, // in use: it must show a gain again, or it is taken out
  again: 20, // sessions before a change that failed is looked at again
};
const EXIT_PARTS = new Set(["beR", "giveBackPct", "t1Share", "trailR", "maxHoldMin"]);
const STEPS = 6; // looks along each leg of a bar: a stop is met near its own price, as the live robot's looks every few seconds would
const BAR = 5 * 60000;

const { num } = require("../figures");
const isExit = (/** @type {Change[]} */ changes) => changes.some((c) => EXIT_PARTS.has(c.param));

/** Would the rulebook's own bars let this trade in? Only the parts a correction can move (engine.gate checks the rest live). */
function allows(/** @type {Shape} */ t, /** @type {Rules} */ rules) {
  const need = rules.minScore + (t.midday ? rules.middayExtra : 0) + ((rules.sideBump || {})[t.side] || 0);
  if (num(t.score) && t.score < need) return false;
  if ((rules.blockHours || []).includes(t.hour)) return false;
  return !(rules.requireMarket && num(t.lean) && (t.side === "long" ? t.lean < -20 : t.lean > 20));
}

/**
 * The trade run again by `rules` over the 5-minute bars of its session. Inside a bar the worse end comes first: what is not known is
 * taken against the trade, the same in both runs. It starts with the bar after the entry. @returns its net R after charges, or null
 */
function replay(/** @type {Shape} */ t, /** @type {Rules} */ rules, /** @type {Bar[] | null} */ bars) {
  if (!t || !bars || !bars.length || ![t.entryAvg, t.stop0, t.t1, t.t2, t.risk, t.riskRs].every(num) || !(t.risk > 0) || !(t.riskRs > 0)) return null;
  const dir = t.side === "long" ? 1 : -1;
  const at = { price: t.entryAvg, at: t.entryAt, clock: E.clockOf(t.entryAt) };
  const pos = { ...t, qty: t.qty0, stop: t.stop0, realised: 0, exits: [], peak: at, trough: at, t1Hit: false, beDone: false, trailLogged: 0, events: [], status: "open", after: null, outcome: null };
  let last = null;
  for (const b of bars) {
    if (b.t < t.entryAt || pos.status !== "open") continue;
    if (!last && Math.abs(b.o / t.entryAvg - 1) > 0.03) return null; // another price scale (a split since), or bars missing after the entry
    const path = dir > 0 ? [b.o, b.l, b.h, b.c] : [b.o, b.h, b.l, b.c];
    for (let i = 1; i < path.length && pos.status === "open"; i += 1) {
      for (let k = i === 1 ? 0 : 1; k <= STEPS && pos.status === "open"; k += 1) {
        const now = b.t + Math.round(((i - 1 + k / STEPS) / 3) * (BAR - 1000));
        last = { price: path[i - 1] + ((path[i] - path[i - 1]) * k) / STEPS, now };
        E.step(pos, last.price, now, rules, { flip: t.why === "flip" && now >= t.exitAt });
      }
    }
  }
  if (pos.status === "open") {
    if (!last) return null;
    E.step(pos, last.price, last.now, { ...rules, maxHoldMin: 0 }); // the bars end here: out at the last price
  }
  return pos.status === "closed" ? E.finish(pos).netR : null;
}

/**
 * What going from the rulebook `from` to `to` is worth on each trade it touches.
 * @param barsOf (trade) → the bars of its session, or null
 * Returns { rows: [{ day, v }], blind } — blind: trades whose price history is not there, for an exit rule
 */
function effect(/** @type {{ trades: Shape[], changes: Change[], from: Rules, to: Rules, barsOf?: () => unknown }} */ { trades, changes, from, to, barsOf = () => null }) {
  /** @type {{ day: string, v: number }[]} */ const rows = [];
  let blind = 0;
  for (const t of trades) {
    if (!num(t.netR)) continue;
    if (!isExit(changes)) {
      if (allows(t, from) && !allows(t, to)) rows.push({ day: t.date, v: -t.netR });
      continue;
    }
    const bars = barsOf(t);
    const a = replay(t, from, bars);
    const b = a === null ? null : replay(t, to, bars);
    if (b === null) blind += 1;
    else if (Math.abs(b - a) >= 0.005) rows.push({ day: t.date, v: b - a });
  }
  return { rows, blind };
}

/** Is there enough of it, and is the gain at least `times` its error? Returns { n, sessions, avg, se, t, enough, gains } */
function weigh(/** @type {{ day: string, v: number }[]} */ rows, /** @type {{ trades: number, sessions: number, times: number }} */ { trades, sessions, times }) {
  const s = meanOf(rows);
  const enough = s.n >= trades && s.sessions >= sessions && s.se !== null;
  return { ...s, enough, gains: enough && s.avg > 0 && s.avg >= times * s.se };
}

/** Do these trades do worse than the others, by `times` the error of the difference? (else it is not this hour or side that loses) */
function worseThan(/** @type {Shape[]} */ list, /** @type {Shape[]} */ rest, /** @type {{ sessions: number, times: number }} */ { sessions, times }) {
  const a = meanOf(list.map((t) => ({ day: t.date, v: t.netR })));
  const b = meanOf(rest.map((t) => ({ day: t.date, v: t.netR })));
  if (a.se === null || b.se === null || b.sessions < sessions) return false;
  return b.avg > a.avg && b.avg - a.avg >= times * Math.hypot(a.se, b.se);
}

module.exports = { RULE, isExit, allows, replay, effect, weigh, worseThan };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {import("../market/situation").ForAiCheck} ForAiCheck */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {NonNullable<ReturnType<typeof weigh>>} WeighOut */
/** @typedef {{ op?: string, param: string, to: number, from?: number }} Change */
/** @typedef {{ id: string, date: string, symbol: string, side: string, qty0: number, entryAt: number, exitAt: number, entryAvg: number, exitAvg: number, pnl: number, net: number, netR: number, peakPnl: number, peakR: number, hour: number, score: number, midday: boolean, lean: number, why: string, outcome: Outcome, riskRs: number, outcomeId?: string, stop0?: number, t1?: number, t2?: number, risk: number, qty?: number, entryClock?: string, stop?: number, agree?: number, knowledge?: Knowledge | null, aiKept?: null, level?: Level, nextLevel?: { name: string, roomR: number }, realised?: number, exits?: Exit[], peak?: { price: number, at: number, clock: string }, trough?: { price: number, at: number, clock: string }, t1Hit?: boolean, beDone?: boolean, trailLogged?: number, events?: Exit[], status?: string, last?: number, dayPick?: null, frameAt?: number, exitClock?: string, charges?: number, peakPct?: number, holdMin?: number, after?: After }} Shape */
/** @typedef {{ id: string, name: string, tone: string, text?: string }} Outcome */
/** @typedef {{ vote?: number | null, cautions?: number, notes?: { id: string, topic: string, title: string, stance: string, side: string, text: string }[], TOPICS?: { id: string, title: string, tags: string[], rules: string[] }[], SETUP_NOTES?: Record<string, { name: string, rules: string, avoid: string }>, ALL?: ALLRow[], AREAS?: string[], PACKS?: PACKS, relevant?: (ctx?: Ctx, maxChars?: number) => string, all?: () => { topics: object[], setups: object[], areas: object[], count: number }, search?: (query: string, o1?: { limit: number }) => object[], searchText?: (query: string, o1?: { limit: number, maxChars: number }) => string, packFor?: (feature: string | null) => string, how?: string, checks?: ForAiCheck[], rules?: string[] }} Knowledge */
/** @typedef {{ id: string, title: string, tags?: string[], rules: string[], area: string, keys: string }} ALLRow */
/** @typedef {{ copilot: string[], "ensemble-live": string[], decision: string[], exit: string[], "exit-levels": string[], coach: string[], research: string[], "ensemble-research": string[], strategist: string[], picks: string[], review: string[], dayreview: string[], debrief: string[], learn: string[], indices: string[], social: string[], tradeai: string[], whatsapp: string[], robot: string[] }} PACKS */
/** @typedef {{ setups: string[], minute: number, market: MarketService }} Ctx */
/** @typedef {{ kind: string, name: string, play: string, level: number, ev: null, hit: null, n: number | null }} Level */
/** @typedef {{ at: number, clock: string, price: number, qty?: number, why?: string, kind?: string, text?: string }} Exit */
/** @typedef {{ until: number, best: { price: number, at: number } | null, worst: { price: number, at: number } | null, done?: boolean }} After */
/** @typedef {{ capital: number, riskPct: number, minScore: number, minAgree: number, maxOpen: number, maxTradesDay: number, entryFrom: number, entryTo: number, middayExtra: number, minRoomR: number, maxCostR: number, giveBackPct: number, t1Share: number, beR: number, trailR: number, maxHoldMin: number, slipPct: number, dayStopPct: number, cooldownMin: number, maxPositionPct: number, minLevelEdge: number, respectAi: boolean, requireMarket: boolean, sideBump: { long: number, short: number }, blockHours: number[], blockSymbols: Record<string, never> }} Rules */
