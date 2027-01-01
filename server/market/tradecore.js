"use strict";
// The trading core (27 Dec 2026): ONE path from a stock to an order ticket, in the order a disciplined intraday trader
// works —
//
//   UNIVERSE      the stock on the Desk, the followed stocks and the open positions (NSE equities, intraday only)
//   SET-UP        at most six named set-ups, each with a long and a short form, from the ONE detector the bench measures
//                 (market/setups.js). Which six is decided by evidence: a set-up that passes the bench takes a place, a
//                 set-up that loses money is never in the core, and until the bench has spoken a default six stand in,
//                 each labelled "not proven"
//   CONFIRMATION  the Desk's live call: a 5-minute close beyond the level (market/intraday.js). No confirmation, no grade
//   GRADE         A, B, C or no trade — how many of the desk's checks line up behind the call. A is kept for a set-up
//                 that is PROVEN (the bench after costs, corrected for luck, or this core's own forward record)
//   PLAN          entry, stop, target, size from the risk budget, R after charges, the charges, time to square-off
//   RISK GATE     risk-gate.js with the settings that already exist, plus the day's loss room, order room and the clock
//   YOUR PRESS    the plan opens the order ticket ready-filled. Nothing here can place, change or cancel an order
//   REVIEW        every graded call is followed on 1-minute bars to its stop, its target or the square-off, in R after
//                 the real charges, whether or not it was taken: expectancy by set-up, side, grade and time of day.
//                 A set-up whose own calls lose money demotes itself
//
// Pure arithmetic: no clock (the time is passed in), no network, no records, no AI, no order. A grade is a count of
// evidence, not a promise and not advice; what it has been worth is shown beside it from its own record.

const COSTS = require("./costs");
const { barsSince } = require("./since");
const { num, z1: r1, z2: r2, clamp, with2 } = require("../figures");
const rs = (/** @type {number} */ x) => `₹${num(x) ? Math.round(x).toLocaleString("en-IN") : "—"}`;
const px = (/** @type {number} */ x) => `₹${num(x) ? with2(x) : "—"}`;
const TICK = 0.05;
/** A price put on the stock's own price step (Zerodha's tick size for it; 5 paise when the list does not say). */
const tick = (/** @type {number} */ x, /** @type {number} */ step = TICK) => {
  if (!num(x)) return null;
  const z = num(step) && step > 0 ? step : TICK;
  return Math.round(Math.round(x / z) * z * 100) / 100;
};

const MAX_CORE = 6;
const COST_FLOOR = 0.25; // charges as a share of the risk at which a trade is refused as too thin
const FAR_PCT = 10; // a target reached first less often than this earns no credit for its size
const BOOK_FRESH_SEC = 60; // an order-book reading older than this says nothing about now
/** The default six until the bench has spoken: four that go with the move, one pullback, one counter-trend. */
const DEFAULT_CORE = ["orb5", "orb", "noise-break", "vwap-pullback", "pd-break", "vwap-fade"];
/** @type {Record<string, string>} */ const WHAT = {
  orb5: "The first 5-minute bar of a stock with unusual opening volume, broken in its own direction before 10:30.",
  orb: "A 5-minute close beyond the 9:15–9:30 range, on volume, on VWAP's side.",
  "noise-break": "At a half-hour mark, the price further from its open than this stock usually is by then, on VWAP's side.",
  "vwap-pullback": "A dip to VWAP bought, or a rally to it sold, inside a trend.",
  "pd-break": "A close beyond yesterday's high or low, on volume, on VWAP's side.",
  "vwap-fade": "Counter-trend: 2.5 ATR from VWAP with RSI stretched and a reversal bar, back toward VWAP.",
  "vwap-reclaim": "VWAP taken back (or lost) after half an hour on the other side, on volume.",
  "gap-go": "A gap that holds through the opening range and breaks it before 10:30.",
  "gap-fade": "A gap of 1% or more that fails before 11:00, back toward yesterday's close.",
  "squeeze-break": "A close outside the Bollinger bands after they were at their narrowest, on volume.",
  "trend-pullback": "The first shallow pullback after a 2-ATR move, turning back the trend's way.",
  "cpr-break": "The first close beyond a narrow central pivot range and the opening range, on volume.",
  "shock-fade": "A 5-minute bar three times this stock's usual bar at that time of day, faded for the next half hour.",
  "slot-repeat": "The half-hour that went the same way on four of the last five sessions, followed for that half-hour.",
};

// minutes of the IST day
const OPEN = 9 * 60 + 15;
const BUCKETS = [
  { id: "open", label: "9:15–10:00", from: OPEN, to: 10 * 60 },
  { id: "morning", label: "10:00–11:30", from: 10 * 60, to: 11 * 60 + 30 },
  { id: "midday", label: "11:30–1:30", from: 11 * 60 + 30, to: 13 * 60 + 30 },
  { id: "afternoon", label: "1:30–2:45", from: 13 * 60 + 30, to: 14 * 60 + 45 },
  { id: "late", label: "after 2:45", from: 14 * 60 + 45, to: 24 * 60 },
];
const bucketOf = (/** @type {number} */ min) => (BUCKETS.find((b) => min >= b.from && min < b.to) || { id: "closed", label: "outside market hours" });
const LAST_ENTRY_MIN = 14 * 60 + 45;
const VOLUME_SHARE = 0.1; // of the average five minutes traded today: the most one order should be (a rule of practice, not measured)
const DELIVERY_ONLY = /-(BE|BZ|ST|SZ)$/; // NSE series settled trade by trade, as Zerodha writes them

// What a record must show before it counts as proof, and before it demotes.
// 28 Dec 2026: 30 calls at t 2, judged call by call and looked at after every call, let a set-up that LOSES 0.05R a call through as
// "proven" in 38 seasons of 100 (the calls of one day share that day's market). By whole sessions, 20 of them and three times
// the error, it is 0.6 in 100. Demotion stays quick: it only ever protects the money.
const PROOF = { minCalls: 30, minDays: 20, minT: 3, demoteAfter: 20, demoteAvgR: -0.1 };

/* ------------------------------------------------------------------------------------------------ figures */
/**
 * n, hit rate, average R, total R, profit factor and a t-statistic of a list of R results (after costs).
 * @param dates the session of each result, in the same order: `days` and `t` are then counted by whole sessions; without it
 *              days is null and t is counted result by result (good for a look, never for a proof)
 * @returns {StatsResult}
 */
function stats(/** @type {number[]} */ rsList, /** @type {string[] | null} */ dates = null) {
  const pairs = (rsList || []).map((r, i) => /** @type {[number, string | null]} */ ([r, dates ? dates[i] : null])).filter((p) => num(p[0]));
  const x = pairs.map((p) => p[0]);
  const n = x.length;
  if (!n) return { n: 0, days: dates ? 0 : null, hitPct: null, avgR: null, totalR: 0, profitFactor: null, t: null };
  const sum = x.reduce((s, v) => s + v, 0);
  const mean = sum / n;
  const wins = x.filter((v) => v > 0);
  const lossSum = -x.filter((v) => v < 0).reduce((s, v) => s + v, 0);
  /** @type {Map<string | number, number>} */ const byDay = new Map(); // session → the sum of its distances from the mean
  for (let i = 0; i < n; i += 1) {
    const k = dates ? String(pairs[i][1]) : i;
    byDay.set(k, (byDay.get(k) || 0) + (x[i] - mean));
  }
  const g = byDay.size;
  const error = g > 1 ? Math.sqrt(([...byDay.values()].reduce((s, v) => s + v * v, 0) * g) / (g - 1)) / n : 0;
  return {
    n,
    days: dates ? g : null,
    hitPct: r1((wins.length / n) * 100),
    avgR: r2(mean),
    totalR: r2(sum),
    profitFactor: lossSum > 0 ? r2(wins.reduce((s, v) => s + v, 0) / lossSum) : null,
    t: error > 1e-9 ? r2(mean / error) : null,
    se: error > 1e-9 ? Math.round(error * 10000) / 10000 : null, // the average's own error, days counted whole
  };
}

/**
 * A record's standing: "proven", "losing" (demoted), or "not proven" with the reason in words.
 * @param {StatsOut} [st]
 */
function standingOf(st) {
  if (!st || !st.n) return { proof: "not proven", why: "No settled calls yet." };
  if (st.n >= PROOF.minCalls && num(st.days) && st.days >= PROOF.minDays && Number(st.avgR) > 0 && num(st.t) && st.t >= PROOF.minT) return { proof: "proven", why: `${st.n} of its own calls over ${st.days} sessions: ${sg(st.avgR)}R each after costs.` };
  if (st.n >= PROOF.demoteAfter && Number(st.avgR) <= PROOF.demoteAvgR) return { proof: "losing", why: `Its last ${st.n} calls lost ${Math.abs(/** @type {number} */ (st.avgR))}R each after costs.` };
  return { proof: "not proven", why: st.n < PROOF.minCalls ? `${st.n} settled calls so far; ${PROOF.minCalls} are needed before a record counts.` : num(st.days) && st.days < PROOF.minDays ? `${st.n} calls over ${st.days} ${st.days === 1 ? "session" : "sessions"} so far; ${PROOF.minDays} sessions are needed before a record counts.` : `${st.n} calls at ${sg(st.avgR)}R each: not clear of chance yet.` };
}
const sg = (/** @type {unknown} */ x) => (num(x) ? `${x > 0 ? "+" : ""}${x}` : "—");

/* ------------------------------------------------------------------------------------------- the core six */
/**
 * Which set-ups are the core today.
 * @param names - { id: name } of every set-up the detector knows (setups.NAMES)
 * @param bench   the bench's rows ([{ id: "setup:<id>", verdict, avgR, n, strict }]) or [] when it has not run
 * @param record  this core's own settled calls per set-up, all of them: { id: stats } — what can prove a set-up
 * @param recent  the same for the newest PROOF.demoteAfter calls only: { id: stats } — what demotes one. (The whole record demotes too
 *                when it loses, PROOF.demoteAvgR a call: stricter than "the newest calls only", and kept so on purpose, 30 Dec 2026:
 *                a kind that lost over its whole record does not return on twenty better calls alone.)
 * Returns [{ id, name, what, proof: "proven"|"not proven", source, n, avgR, why }] — at most six, never a losing one;
 *          plus `.dropped` [{ id, name, why }]
 */
function chooseCore(/** @type {{ names?: Record<string, string>, bench?: BenchRow[], record?: ReviewRecord, recent?: ReviewRecent }} */ { names = {}, bench = [], record = {}, recent = {} } = {}) {
  const row = new Map((bench || []).filter((r) => r && typeof r.id === "string" && r.id.startsWith("setup:")).map((r) => [r.id.slice(6), r]));
  /** @type {{ id: string, name: string, why: string }[]} */ const dropped = [];
  /** @returns {InfoResult} */
  const info = (/** @type {string} */ id) => {
    const b = row.get(id) || null;
    const own = standingOf(record[id]);
    const late = standingOf(recent[id]);
    const benchPass = Boolean(b && b.verdict === "passes the bench" && (!b.strict || b.strict.pass !== false));
    const benchLoses = Boolean(b && b.verdict === "loses money");
    let proof = "not proven";
    let source = "default";
    let why = b ? `The bench says "${b.verdict}" (${b.n} trades, ${sg(b.avgR)}R each after costs).` : "The bench has not measured it on this server yet.";
    if (late.proof === "losing") return /** @type {InfoResult} */ ({ id, losing: true, why: late.why });
    if (own.proof === "losing") return /** @type {InfoResult} */ ({ id, losing: true, why: own.why });
    if (benchLoses && own.proof !== "proven") return /** @type {InfoResult} */ ({ id, losing: true, why });
    if (own.proof === "proven") {
      proof = "proven";
      source = "record";
      why = own.why;
    } else if (benchPass) {
      proof = "proven";
      source = "bench";
    }
    return { id, name: names[id] || id, what: WHAT[id] || "", proof, source, n: source === "record" ? record[id].n : b ? b.n : 0, avgR: source === "record" ? record[id].avgR : b ? b.avgR : null, why };
  };
  const all = Object.keys(names).length ? Object.keys(names) : DEFAULT_CORE;
  const seen = all.map(info);
  for (const s of seen) if (s.losing) dropped.push({ id: s.id, name: names[s.id] || s.id, why: s.why });
  const ok = seen.filter((s) => !s.losing);
  const proven = ok.filter((s) => s.proof === "proven").sort((a, b) => (b.avgR || 0) - (a.avgR || 0));
  const rest = DEFAULT_CORE.map((id) => ok.find((s) => s.id === id)).filter((s) => s && s.proof !== "proven");
  const core = [...proven, ...rest].slice(0, MAX_CORE);
  /** @type {typeof core & { dropped?: typeof dropped }} */ (core).dropped = dropped;
  return core;
}

/* -------------------------------------------------------------------------------------------------- the plan */
/**
 * One plan for the call: the set-up's own entry, stop and target when a core set-up has just fired on the call's side
 * (they are the ones that were measured), else the live call's.
 * @param day    the live call (market/intraday.js liveCall)
 * @param setup  a fired set-up ({ id, side, entry, stop, target }) or null
 * The entry is a LIMIT at the plan's own price: when the price has already run past it the order waits there, it is not chased.
 */
function planOf(/** @type {{ day: WithStandingOut, setup?: Setup | null, tickSize?: number }} */ { day, setup = null, tickSize = TICK } = /** @type {{ day: WithStandingOut }} */ ({})) {
  const onStep = (/** @type {number} */ x) => tick(x, tickSize);
  const side = day && (day.state === "long" || day.state === "short") ? day.state : null;
  if (!side) return null;
  const long = side === "long";
  let entry = null;
  let stop = null;
  let target = null;
  let source = "live call";
  let entryNote = "";
  // a short-lived set-up is measured over a fixed time (market/setups.js `hold`, in 5-minute bars): the plan says so
  const holdMin = setup && setup.side === side && num(setup.hold) && setup.hold > 0 ? setup.hold * 5 : null;
  if (setup && setup.side === side && num(setup.entry) && num(setup.stop) && num(setup.target)) {
    entry = setup.entry;
    stop = setup.stop;
    target = setup.target;
    source = "set-up";
    entryNote = "the close of the bar that made the set-up";
  } else if (day.plan && num(day.plan.entry) && num(day.plan.stop)) {
    entry = day.plan.entry;
    stop = day.plan.stop;
    entryNote = day.plan.entryNote || "";
    const ts = (day.plan.targets || []).map((/** @type {{ label?: string, price: number, rr?: number }} */ t) => (t && num(t.price) ? t.price : null)).filter(num);
    // 30 Dec 2026: the first target leads. The plan offers none that does not pay for the risk after costs (market/planner.js)
    target = ts[0] || null;
  }
  const risk = num(entry) && num(stop) ? (long ? entry - stop : stop - entry) : null;
  if (!(Number(risk) > 0)) return null;
  if (!num(target)) return null; // no target inside the circuit band: no plan
  const reward = long ? target - Number(entry) : Number(entry) - target;
  if (!(reward > 0)) return null;
  // the risk of the order as it is sent: between the prices on the stock's step, never less than it (28 Dec 2026, finding N13)
  const e = onStep(/** @type {number} */ (entry));
  const st = onStep(/** @type {number} */ (stop));
  const tg = onStep(target);
  const sent = long ? Number(e) - Number(st) : Number(st) - Number(e);
  const gain = long ? Number(tg) - Number(e) : Number(e) - Number(tg);
  if (!(sent > 0) || !(gain > 0)) return null;
  return { side, entry: onStep(/** @type {number} */ (entry)), stop: onStep(/** @type {number} */ (stop)), target: onStep(target), protectAt: gain > sent * 1.05 ? onStep(long ? Number(e) + sent : Number(e) - sent) : null, tickSize: num(tickSize) && tickSize > 0 ? tickSize : TICK, riskPerShare: r2(sent), riskPct: r2((sent / Number(e)) * 100), rr: r2(gain / sent), source, entryNote, holdMin };
}

/**
 * The plan in rupees for a size: charges, what the target and the stop are worth after them, and R after costs.
 * @param cost (entry, exit, qty, long) => rupees for the round trip (server/setuplab.js costOf); a rough 0.1% when none
 */
function money(/** @type {PlanAtOut | PlanOfOut} */ plan, /** @type {number} */ qty, /** @type {((entry: number, exit: number, qty: number, long: boolean) => number) | null} */ cost = null) {
  if (!plan || !(qty > 0)) return null;
  const long = plan.side === "long";
  const fee = (/** @type {number} */ exit) => (typeof cost === "function" ? cost(/** @type {number} */ (plan.entry), exit, qty, long) : (COSTS.roundTripPct({ slip: 0 }) / 100) * Number(plan.entry) * qty);
  const gross = (/** @type {number} */ exit) => (long ? exit - Number(plan.entry) : Number(plan.entry) - exit) * qty;
  const atTarget = gross(/** @type {number} */ (plan.target)) - fee(/** @type {number} */ (plan.target));
  const atStop = gross(/** @type {number} */ (plan.stop)) - fee(/** @type {number} */ (plan.stop));
  return {
    qty,
    value: Math.round(Number(plan.entry) * qty),
    riskRs: Math.round(plan.riskPerShare * qty),
    charges: r2(fee(/** @type {number} */ (plan.target))),
    atTarget: Math.round(atTarget),
    atStop: Math.round(atStop),
    rrAfterCosts: atStop < 0 ? r2(atTarget / -atStop) : null,
  };
}

/**
 * How often of 100 the target must come first for the trade to pay for its costs, when `neither` of 100 end at the square-off
 * about where they began. @param m money(): atTarget and atStop after charges  @returns whole number, or null; over 100 = it cannot pay
 */
function needOf(/** @type {Shape} */ m, /** @type {number} */ neither) {
  if (!m || !num(m.atTarget) || !num(m.atStop) || !num(m.charges) || !num(neither) || !(m.atTarget > 0) || !(m.atStop < 0)) return null;
  return Math.ceil(((100 - neither) * -m.atStop + neither * m.charges) / (m.atTarget - m.atStop));
}

/* ---------------------------------------------------------------------------------------------- the grade */
/**
 * The trade-quality grade.
 *
 * Facts (all optional except `state`; a check whose fact is missing is left out of the count):
 *   state        the live call's state ("long" | "short" | "wait-long" | "wait-short" | "wait" | "no-trade")
 *   detail       the live call's own sentence (shown when there is no confirmation)
 *   setup        the core set-up that fired on this side ({ id, name, proof }) or null
 *   stand        what the live call's own record allows ({ act }, market/standing.js)
 *   tide         the market's lean, −100…+100
 *   withDaily    the daily trend agrees with the side
 *   volumePace   volume so far against the usual by this time (1 = usual)
 *   rangeUsedPct today's range as a share of the usual day range
 *   rr           reward-to-risk of the plan after costs
 *   spreadR      the bid-ask spread as a share of the risk per share (0.05 = 5%)
 *   chaseR       how far the price now is past the entry, in R (0.5 = half the risk already gone by)
 *   min          minute of the IST day
 *   minsToSquareOff
 *   forecast     { lean: "up"|"down"|"none", proven } — the Desk's 15-minute forecast
 *   costR        the round trip's charges as a share of what the trade risks (0.1 = a tenth of 1R)
 *   book         { pressure (−100…+100, + is buying), ageSec } — the order book's pressure as last streamed. Order
 *                imbalance on NSE has been found to say something about the next five minutes and nothing about the next
 *                thirty (Tripathi, Dixit & Vipul, Finance Research Letters 2021): a reading older than a minute is left out
 *   odds         { target, stop, neither } in % — which comes first for a trade with no edge (market/race.js)
 *   weights      { id: multiple } — what the desk has learned each check is worth (server/gradelab.js), once that is proven
 *   learned      [{ id, share, text }] — ideas proven on later sessions, each one more check
 *   event        { level: "block"|"caution", text } — results, an F&O ban, a fresh announcement
 *   quoteAgeSec  seconds since the last price
 *   ai           { action: "take"|"wait"|"avoid", why } — the paid AI's answer, when one was needed and came
 *   gate         the risk gate's result ({ allowed, reasons })
 * Returns { grade: "A"|"B"|"C"|"none", action: "enter"|"watch"|"wait"|"stand-aside", score, max, headline, checks: [{ id, ok, text }], caps: [text] }
 * @returns {GradeOfResult}
 */
function gradeOf(/** @type {Shape2} */ f = /** @type {Shape2} */ ({})) {
  const side = f.state === "long" || f.state === "short" ? f.state : null;
  const long = side === "long";
  /** @type {({ id: string, ok: boolean | null, text: string })[]} */ const checks = [];
  /** @type {string[]} */ const caps = [];
  let got = 0;
  let max = 0;
  let read = 0; // the chosen weights that had a reading: learned ones must not make a full card look empty
  const add = (/** @type {string} */ id, /** @type {number} */ chosen, /** @type {number} */ share, /** @type {string} */ text) => {
    const weight = chosen * (f.weights && num(f.weights[id]) ? f.weights[id] : 1);
    read += chosen;
    max += weight;
    got += weight * clamp(share, 0, 1);
    checks.push({ id, ok: share >= 0.99 ? true : share <= 0.01 ? false : null, text });
  };
  const none = (/** @type {string} */ headline, /** @type {string} */ action = "stand-aside") => ({ grade: "none", action, score: 0, max: 0, headline, checks, caps });

  if (!side) {
    const waiting = f.state === "wait-long" || f.state === "wait-short";
    return none(f.detail || (waiting ? "The level is touched but no 5-minute bar has closed beyond it yet." : "No call on either side now."), waiting || f.state === "wait" ? "wait" : "stand-aside");
  }
  if (num(f.min) && f.min >= LAST_ENTRY_MIN) return none("No new intraday entry after 2:45 PM: too little time is left before the square-off.");
  if (f.event && f.event.level === "block") return none(f.event.text || "An announcement window: no new trade around it.");
  if (f.gate && f.gate.allowed === false) {
    const why = (f.gate.reasons || []).find((r) => r.level === "block");
    return none(why ? why.text : "The risk gate refuses this trade.");
  }
  if (num(f.rr) && f.rr < 1) return none(`After charges the target pays ${f.rr}× the risk: less than it costs to be wrong.`);
  // 28 Dec 2026: this very kind of trade is measured as losing. (Before, only its name was dropped and the same trade came
  // through as an unnamed level break, graded up to B, with an order ready)
  if (f.losing) return none(`${f.losing.name} has lost money here: ${f.losing.why} Leave it.`);
  // the edge-to-cost floor: a trade whose charges are a quarter of what it risks cannot pay for itself over many tries.
  // (SEBI's study of FY2023: 71% of individual intraday traders in cash equities lost money, and costs were a large part of it)
  if (num(f.costR) && f.costR >= COST_FLOOR) return none(`The charges alone are ${Math.round(f.costR * 100)}% of what this trade risks: the stop is too close for the trade to pay for itself.`);

  // the set-up
  // 30 Dec 2026: only a proven set-up earns the 20. An unproven one had them in full, a fifth of the grade for a name
  if (f.setup) add("setup", 20, f.setup.proof === "proven" ? 1 : 0, f.setup.proof === "proven" ? `${f.setup.name}: proven` : `${f.setup.name}: not proven yet, so it earns no credit`);
  else add("setup", 20, 0, "No named set-up behind the call: a level break alone");
  // the market
  if (num(f.tide)) {
    const withIt = long ? f.tide >= 15 : f.tide <= -15;
    const against = long ? f.tide <= -15 : f.tide >= 15;
    add("market", 15, withIt ? 1 : against ? 0 : 0.5, withIt ? "The market is on this side" : against ? "The market leans the other way" : "The market is flat");
  }
  if (typeof f.withDaily === "boolean") add("daily", 10, f.withDaily ? 1 : 0, f.withDaily ? "With the daily trend" : "Against the daily trend");
  if (num(f.volumePace)) add("volume", 15, f.volumePace >= 1.2 ? 1 : f.volumePace >= 0.9 ? 0.5 : 0, `Volume ${r1(f.volumePace)}× the usual by this time`);
  if (num(f.rangeUsedPct)) add("room", 10, f.rangeUsedPct < 70 ? 1 : f.rangeUsedPct < 90 ? 0.5 : 0, f.rangeUsedPct < 70 ? "Room left in the day's usual range" : `${Math.round(f.rangeUsedPct)}% of the usual day range is already used`);
  const far = Boolean(f.odds && num(f.odds.target) && f.odds.target < FAR_PCT);
  if (num(f.rr) && far) add("reward", 10, 0, `The target is far for the time left: it comes before the stop about ${/** @type {OddsOut} */ (f.odds).target} times in 100, so most such trades end at the square-off`);
  else if (num(f.rr)) add("reward", 10, f.rr >= 2 ? 1 : f.rr >= 1.5 ? 0.7 : f.rr >= 1.2 ? 0.3 : 0, `Pays ${f.rr}× the risk after charges`);
  if (num(f.spreadR)) add("spread", 5, f.spreadR <= 0.05 ? 1 : f.spreadR <= 0.1 ? 0.5 : 0, f.spreadR <= 0.1 ? "The spread is small against the risk" : `The spread alone is ${Math.round(f.spreadR * 100)}% of the risk`);
  if (num(f.chaseR)) add("entry", 5, f.chaseR <= 0.25 ? 1 : f.chaseR <= 0.5 ? 0.5 : 0, f.chaseR <= 0.25 ? "The price is at the entry" : `The price is ${r1(f.chaseR)}R past the entry: the limit waits there, do not chase`);
  if (num(f.min)) {
    const b = bucketOf(f.min);
    add("time", 10, b.id === "midday" ? 0.4 : 1, b.id === "midday" ? "The midday lull: breaks fail more often" : `A working part of the day (${b.label})`);
  }
  if (f.book && num(f.book.pressure) && num(f.book.ageSec) && f.book.ageSec <= BOOK_FRESH_SEC) {
    const withIt = long ? f.book.pressure >= 30 : f.book.pressure <= -30;
    const against = long ? f.book.pressure <= -30 : f.book.pressure >= 30;
    add("book", 5, withIt ? 1 : against ? 0 : 0.5, withIt ? "The order book is pressing this way now (good for the next few minutes only)" : against ? "The order book is pressing the other way now" : "The order book is balanced");
  }
  if (f.forecast && /** @type {{ proven?: boolean }} */ (f.forecast).proven && f.forecast.lean && f.forecast.lean !== "none") {
    const agrees = (f.forecast.lean === "up") === long;
    add("forecast", 5, agrees ? 1 : 0, agrees ? "The 15-minute forecast agrees" : "The 15-minute forecast points the other way");
  }

  for (const l of Array.isArray(f.learned) ? f.learned : []) add(l.id, 5, l.share, l.text);

  const score = max > 0 ? Math.round((got / max) * 100) : 0;
  let grade = score >= 75 ? "A" : score >= 55 ? "B" : "C";
  const cap = (/** @type {string} */ to, /** @type {string} */ text) => {
    const order = ["A", "B", "C"];
    if (order.indexOf(to) > order.indexOf(grade)) grade = to;
    caps.push(text);
  };
  if (read < 45) cap("C", "Too few readings are in to grade higher.");
  if (!f.setup || f.setup.proof !== "proven") {
    if (grade === "A") cap("B", f.setup ? "A is kept for a proven set-up; this one is not proven on your server yet." : "A is kept for a proven set-up; no set-up is behind this call.");
  }
  if (f.event && f.event.level === "caution") cap("C", f.event.text || "An event is near: smaller, or not at all.");
  if (num(f.spreadR) && f.spreadR > 0.25) cap("C", "The spread is more than a quarter of the risk.");
  if (num(f.quoteAgeSec) && f.quoteAgeSec > 20) cap("C", "The price is not live.");
  if (num(f.minsToSquareOff) && f.minsToSquareOff < 45) cap("C", `${Math.round(f.minsToSquareOff)} minutes to the square-off.`);
  if (f.ai && f.ai.action === "avoid") cap("C", `The AI says avoid${f.ai.why ? `: ${f.ai.why}` : "."}`);
  else if (f.ai && f.ai.action === "wait") cap("B", `The AI says wait${f.ai.why ? `: ${f.ai.why}` : "."}`);

  const word = { A: "everything lines up", B: "most checks agree", C: "weak: small size or pass" }[grade];
  // "enter" is said only for what has made money here after costs, clear of chance: a proven set-up, or the live call once its record is
  const act = Boolean((f.setup && f.setup.proof === "proven") || (f.stand && f.stand.act));
  return { grade, action: act ? "enter" : "watch", score, max, headline: `${long ? "Long" : "Short"}, grade ${grade}: ${word}.${act ? "" : " Watch or paper only: nothing proven is behind it yet."}`, checks, caps };
}

/* ------------------------------------------------------------------------------------- the gate's extras */
/**
 * What the risk gate (risk-gate.js) does not ask: the clock, the day's order room and loss room.
 * It can only refuse or reduce. Returns { allowed, qty, reasons }
 * @returns {Gate}
 */
function gateExtras(/** @type {{ gate: Gate, plan: PlanOfOut, standing?: RiskStatusOut | null, min?: number | null, symbol?: string, fiveMin?: number | null }} */ { gate, plan, standing = null, min = null, symbol = "", fiveMin = null } = /** @type {{ gate: Gate, plan: PlanOfOut }} */ ({})) {
  if (!gate || !plan) return gate;
  const reasons = [...(gate.reasons || [])].filter((r) => r.level !== "ok");
  let qty = gate.qty || 0;
  let allowed = Boolean(gate.allowed);
  const block = (/** @type {string} */ text) => {
    reasons.push({ level: "block", text });
    allowed = false;
    qty = 0;
  };
  if (allowed && DELIVERY_ONLY.test(symbol)) block("This share trades for delivery only (trade-to-trade): it cannot be bought and sold the same day.");
  if (allowed && num(min) && min >= LAST_ENTRY_MIN) block("No new intraday entry after 2:45 PM.");
  const room = standing && standing.room ? standing.room : null;
  if (allowed && room && room.orders === 0) block("The day's order limit of the risk guard is used up.");
  if (allowed && room && num(room.loss)) {
    const fits = Math.floor(room.loss / plan.riskPerShare);
    if (fits < 1) block(`A stop-out here would pass the daily loss limit (${rs(room.loss)} is left).`);
    else if (fits < qty) {
      qty = fits;
      reasons.push({ level: "cut", text: `${rs(room.loss)} is left before the daily loss limit: ${qty} shares keep a stop-out inside it.` });
    }
  }
  // an order that is a large part of what trades moves the price against itself (the replayed costs assume it does not)
  if (allowed && num(fiveMin) && fiveMin >= 0) {
    const fits = Math.floor(fiveMin * VOLUME_SHARE);
    if (fits < 1) block("Almost nothing trades in this stock today: getting out at the stop's price is not likely.");
    else if (fits < qty) {
      qty = fits;
      reasons.push({ level: "cut", text: `About ${Math.round(fiveMin).toLocaleString("en-IN")} shares trade in five minutes today: ${qty} shares keep the order to a tenth of that, so it can get in and out near the price.` });
    }
  }
  if (allowed && !reasons.length) reasons.push({ level: "ok", text: "Inside every limit." });
  const riskRs = Math.round(qty * plan.riskPerShare);
  return { ...gate, allowed, qty, riskRs, valueRs: Math.round(qty * Number(plan.entry)), reasons };
}

/* ------------------------------------------------------------------------------------------- settling a call */
/**
 * Follow a recorded call on 1-minute bars to its stop, its target or the square-off.
 * The entry is a limit: the call counts only from the minute the price trades at it; a call whose price never came back
 * to the entry is "missed" (no trade, no R). A minute that touches both the stop and the target counts as the stop, and the
 * target is not counted in the minute of the fill. The result is in R after the round trip's charges.
 * @param call - { side, entry, stop, target, riskPerShare, at (ms) }
 * @param bars  1-minute bars [{ t (ms), o, h, l, c }] from the call's minute on
 * @param done  true once the session's square-off has passed (an open call then exits at the last bar's close)
 * @param cost  (entry, exit, qty, long) => rupees; charges are counted on ₹1 lakh of the stock, as the bench does
 * @returns null while still open, else { how: "stop"|"target"|"time"|"missed", price, r, grossR, costR, mfeR, maeR, at }
 */
function settle(/** @type {Call} */ call, /** @type {Bar[]} */ bars, /** @type {{ done?: boolean, cost?: ((entry: number, exit: number, qty: number, long: boolean) => number) | null, notional?: number }} */ { done = false, cost = null, notional = 100000 } = {}) {
  if (!call || !(call.riskPerShare > 0)) return null;
  const long = call.side === "long";
  // the call's own minute counts by its close only (since.js): one that closed through the stop was left out (1 Jan 2027)
  const after = barsSince((bars || []).filter((b) => b && num(b.t) && num(b.h) && num(b.l)), call.at);
  let how = null;
  /** @type {number} */ let price = /** @type {any} */ (null);
  let at = null;
  let mfe = 0;
  let mae = 0;
  let filled = false;
  let fillAt = null;
  for (const b of after) {
    const fills = !filled && (long ? b.l <= call.entry : b.h >= call.entry);
    if (!filled && !fills) continue;
    if (!filled) fillAt = b.t;
    filled = true;
    const hitStop = long ? b.l <= call.stop : b.h >= call.stop;
    const hitTarget = !fills && (long ? b.h >= call.target : b.l <= call.target);
    if (hitStop) {
      how = "stop";
      // opened beyond the stop: a stop order fills at the open, not at its own price (28 Dec 2026, finding N14)
      price = !fills && num(b.o) ? (long ? Math.min(b.o, call.stop) : Math.max(b.o, call.stop)) : call.stop;
      at = b.t;
      mae = Math.max(mae, 1, (long ? call.entry - price : price - call.entry) / call.riskPerShare);
      break;
    }
    mfe = Math.max(mfe, (long ? b.h - call.entry : call.entry - b.l) / call.riskPerShare);
    mae = Math.max(mae, (long ? call.entry - b.l : b.h - call.entry) / call.riskPerShare);
    if (hitTarget) {
      how = "target";
      price = call.target;
      at = b.t;
      break;
    }
    // the set-up's own time limit: out at the close of the bar in which it runs out, as its backtest does
    if (num(call.holdMin) && call.holdMin > 0 && b.t + 60000 >= Number(fillAt) + call.holdMin * 60000) {
      how = "time";
      price = b.c;
      at = b.t;
      break;
    }
  }
  if (!filled) return done ? { how: "missed", price: null, r: null, grossR: null, costR: null, mfeR: null, maeR: null, at: after.length ? after[after.length - 1].t : call.at } : null;
  if (!how && done && after.length) {
    const lastBar = after[after.length - 1];
    how = "time";
    price = lastBar.c;
    at = lastBar.t;
  }
  if (!how) return null;
  // the stop and the clock are market orders: they give a little away (30 Dec 2026). The entry and the target are limits
  if (how !== "target") price *= 1 - ((long ? 1 : -1) * COSTS.slipPct()) / 100;
  const qty = Math.max(1, Math.floor(notional / call.entry));
  const fee = typeof cost === "function" ? cost(call.entry, /** @type {number} */ (price), qty, long) / qty : (COSTS.roundTripPct({ slip: 0 }) / 100) * call.entry;
  const gross = long ? Number(price) - call.entry : call.entry - Number(price);
  return { how, price: r2(price), r: r2((gross - fee) / call.riskPerShare), grossR: r2(gross / call.riskPerShare), costR: r2(fee / call.riskPerShare), mfeR: r2(mfe), maeR: r2(mae), at };
}

/* --------------------------------------------------------------------------------------------- the review */
/**
 * What the core's own calls have been worth: overall and by grade, set-up, side and time of day, after costs.
 * @param calls settled and open calls [{ grade, setup, side, bucket, took, outcome: { r, how } }]
 */
function review(/** @type {Call2[]} */ calls = [], /** @type {{ names?: Record<string, string> }} */ { names = {} } = {}) {
  // a call refused because its kind loses is still followed (grade "none"), so that a kind that recovers can return; it counts
  // for its kind only, never for the desk's grades and totals
  // a card taken after the day's first call of its kind had ended is kept as a call of its own (`again`, 30 Dec 2026): it counts
  // among the calls acted on, and nowhere else: a kind's record stays one call a day, as it is measured
  const acted = calls.filter((c) => c && c.again && c.took && c.grade !== "none" && c.outcome && num(c.outcome.r));
  calls = calls.filter((c) => c && !c.again);
  const every = calls.filter((c) => c && c.outcome && num(c.outcome.r));
  calls = calls.filter((c) => c && c.grade !== "none");
  const settled = every.filter((c) => c.grade !== "none");
  const statsOf = (/** @type {Call2[]} */ list) => stats(list.map((c) => c.outcome.r), list.map((c) => c.date || ""));
  const group = (/** @type {(c: Call2) => string} */ key, /** @type {(k: string) => string} */ label = (k) => k, /** @type {Call2[]} */ from = settled) => {
    /** @type {Map<string, Call2[]>} */ const m = new Map();
    for (const c of from) {
      const k = key(c);
      if (k === null || k === undefined || k === "") continue;
      if (!m.has(k)) m.set(k, []);
      /** @type {Call2[]} */ (m.get(k)).push(c);
    }
    return [...m.entries()].map(([k, v]) => ({ id: k, label: label(k), ...statsOf(v), ...standingOf(statsOf(v)) })).sort((a, b) => b.n - a.n);
  };
  const order = ["A", "B", "C"];
  const byGrade = group((c) => c.grade, (k) => `Grade ${k}`).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const bySetup = group((c) => c.setup || "level", (k) => (k === "level" ? "Level break, no set-up" : names[k] || k), every);
  // demotion reads the newest calls only, so a set-up that has stopped working is caught, and one that recovers returns
  /** @type {Record<string, StatsOut>} */ const recent = {};
  for (const s of bySetup) {
    const last = every.filter((c) => (c.setup || "level") === s.id).slice(-PROOF.demoteAfter);
    recent[s.id] = statsOf(last);
  }
  const a = byGrade.find((g) => g.id === "A");
  const c = byGrade.find((g) => g.id === "C");
  const b = byGrade.find((g) => g.id === "B");
  const lo = c && c.n >= 10 ? c : b && b.n >= 10 ? b : null;
  const hi = a && a.n >= 10 ? a : b && b.n >= 10 && lo !== b ? b : null;
  // said only when the two differ by more than twice their joint error (28 Dec 2026): ten calls each differ by luck alone
  const errOf = (/** @type {{ se?: number | null, days: number | null }} */ x) => (num(x.se) ? x.se : Number(x.days) > 1 ? 0 : null); // no error is stored for results that were all alike
  const apart = hi && lo && errOf(hi) !== null && errOf(lo) !== null ? 2 * Math.hypot(/** @type {number} */ (errOf(hi)), /** @type {number} */ (errOf(lo))) : null;
  const gradesWork = apart === null || Math.abs(Number(/** @type {NonNullable<typeof hi>} */ (hi).avgR) - Number(/** @type {NonNullable<typeof lo>} */ (lo).avgR)) <= apart ? "unknown" : Number(/** @type {NonNullable<typeof hi>} */ (hi).avgR) > Number(/** @type {NonNullable<typeof lo>} */ (lo).avgR) ? "yes" : "no";
  return {
    calls: calls.length,
    settled: settled.length,
    missed: calls.filter((c) => c && c.outcome && c.outcome.how === "missed").length,
    open: calls.filter((c) => c && !c.outcome).length,
    taken: stats([...settled.filter((x) => x.took), ...acted].map((x) => x.outcome.r)),
    all: { ...stats(settled.map((x) => x.outcome.r)) },
    byGrade,
    bySetup,
    bySide: group((x) => x.side, (k) => (k === "long" ? "Long (buy)" : "Short (sell)")),
    byTime: group((x) => x.bucket, (k) => (BUCKETS.find((q) => q.id === k) || { label: k }).label),
    // what followed the AI's word, when it was asked: "take", "wait" and "avoid" calls each settled like any other
    byAi: group((x) => x.ai || null, (k) => `AI said ${k}`),
    record: Object.fromEntries(bySetup.map((s) => [s.id, { n: s.n, days: s.days, hitPct: s.hitPct, avgR: s.avgR, totalR: s.totalR, profitFactor: s.profitFactor, t: s.t }])),
    demoted: bySetup.filter((s) => standingOf(recent[s.id]).proof === "losing").map((s) => s.id),
    recent,
    gradesWork,
    gradesNote:
      gradesWork === "yes"
        ? "Higher grades have paid more than lower ones so far."
        : gradesWork === "no"
          ? "Higher grades have NOT paid more than lower ones so far: treat the letter with care."
          : hi && lo
            ? `Not proven yet: ${hi.id} averaged ${hi.avgR}R (${hi.n} calls) and ${lo.id} ${lo.avgR}R (${lo.n}), a gap luck alone could make.`
            : "Too few settled calls to say whether a higher grade pays more.",
    rule: "Every graded call is followed on 1-minute bars from the minute its entry price trades to its stop, its target or the square-off, in R after Zerodha-style charges on ₹1 lakh, whether or not you took it. A call whose entry never traded is counted as missed, not as a win or a loss. A measured past, not a promise.",
  };
}

module.exports = { MAX_CORE, DEFAULT_CORE, WHAT, BUCKETS, PROOF, LAST_ENTRY_MIN, bucketOf, stats, standingOf, chooseCore, planOf, money, needOf, gradeOf, gateExtras, settle, review, px, rs };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../ai/route").ReplyForecast} ReplyForecast */
/** @typedef {import("../ai/verdict").DeskVerdictForecast} DeskVerdictForecast */
/** @typedef {import("../tradecore").Call} Call2 */
/** @typedef {import("../trading/service").RiskStatusOut} RiskStatusOut */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("./race").OddsOut} OddsOut */
/** @typedef {import("./sniper").PlanAtOut} PlanAtOut */
/** @typedef {import("./standing").StandingOut} StandingOut */
/** @typedef {import("./standing").WithStandingOut} WithStandingOut */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<typeof review>>["record"]>["level"]>} ReviewRecordLevel */
/** @typedef {NonNullable<ReturnType<typeof planOf>>} PlanOfOut */
/** @typedef {NonNullable<ReturnType<typeof stats>>} StatsOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof review>>["record"]>} ReviewRecord */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof review>>["recent"]>} ReviewRecent */
/** @typedef {{ id: string, name: string, what: string, proof: string, why: string, entry: number, stop: number, target: number, side: string, hold: null, quality: null }} Setup */
/** @typedef {{ qty: number, value: number, riskRs: number, charges: number, atTarget: number, atStop: number, rrAfterCosts: number, capital: number, capitalFrom: string, riskPct: number }} Shape */
/** @typedef {{ odds: OddsOut | null, weights: Record<string, number> | null, learned: { id: string, share: number, text: string }[], state: string, detail: string, setup: Setup | null, losing: { name: string, why: string } | null, stand?: StandingOut, tide: number, withDaily: boolean, volumePace: number, rangeUsedPct: number, rr: number | null, costR: number | null, book: { pressure: number, ageSec: number } | null, spreadR: number | null, chaseR: number | null, min: number, minsToSquareOff: number, forecast: ReplyForecast | DeskVerdictForecast | null, event: { level: string, text?: string } | null, quoteAgeSec: number, ai: { action: string, why?: string } | null, gate: GateExtrasOut | null }} Shape2 */
/** @typedef {NonNullable<ReturnType<typeof gateExtras>>} GateExtrasOut */
/** @typedef {{ allowed: boolean, qty: number, riskRs: number, riskOfCapitalPct?: number, valueRs: number, capitalPct?: number, rr?: number, sizeFactor?: number, reasons: { level: string, text: string }[], exposure?: Exposure }} Gate */
/** @typedef {{ grossRs: number, sector: string, sectorRs: number, open: number }} Exposure */
/** @typedef {{ id: string, date: string, at: number, until: number, symbol: string, side: string, setup: string, setupName: string, proof: string, why: string, grade: string, backdrop: string, bucket: string, band: string, practice: boolean, status: string, entry: number, planEntry: number, stop: number, target: number, riskPerShare: number, rr: number, tick: number, holdMin: number | null, touch: number, qty: number, riskRs: number, gainRs: number, charges: number, margin: null, odds: Odds, checks: { id: string, name: string, text: string }[], market: number, level: number, right: boolean, cancels: string, endedAt: number, endWhy: string }} Call */
/** @typedef {{ known: boolean, enough: boolean, clears: boolean, p: number, lo: number, hi: number, n: number, hits: number, days: number, independent: number, avgR: number, breakEven: number, family: Family, words: string, range: string, why: string }} Odds */
/** @typedef {{ key: string, n: number, days: number, avgR: number, t: number, tried: number, pass: boolean }} Family */
/** @typedef {NonNullable<ReturnType<typeof chooseCore>>[number]} ChooseCoreRow */
/** @typedef {{ n: number, days: number | null, hitPct: number | null, avgR: number | null, totalR: number, profitFactor: number | null, t: number | null, se?: number | null }} StatsResult */
/** @typedef {{ id: string, name: string, what: string, proof: string, source: string, n: number, avgR: number | null, why: string, losing?: boolean }} InfoResult */
/** @typedef {{ id: string, verdict: string, strict?: { pass?: boolean }, n: number, avgR: number }} BenchRow  one row of the bench record */
/** @typedef {{ grade: string, action: string, score: number, max: number, headline: string, checks: ({ id: string, ok: boolean | null, text: string })[], caps: string[] }} GradeOfResult */
