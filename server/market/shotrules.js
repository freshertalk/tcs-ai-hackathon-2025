"use strict";
// Ways of leaving a trade, replayed (28 December 2026) — docs/architecture/39-sniper-desk.md, sections 5 and 6.
//
// The same shots as market/shotodds.js, on the same bars, under the same fills and costs. The base is the plan as it is sent:
// out at the stop, the target, the set-up's time limit or the square-off. Each rule below changes ONE thing, and is kept only if
// the change pays:
//
//   EARLY   get out of a trade that is not working before its stop. Kept when what it saves on losers is more than what it
//           takes from the winners it cuts short, in the earlier AND in the latest part of the history
//   HOLD    keep a winner better than a fixed target does. Per set-up, the way that kept most in the earlier part is shipped
//           only if it also beats the plan in the latest part
//
// A rule reads a bar only once it has closed, and acts at the next bar's open with slippage, as a person pressing a popup
// would at best. What 5-minute bars cannot show (order flow, news) is not measured here and is said so (UNMEASURED).
//
// Pure: no clock, no network, no record, no AI, no order.

const B = require("./bench");
const DP = require("./daypicks");
const { exitMinFor } = require("./session");

const VERSION = 1;
const { num, z2: r2, z3: r3 } = require("../figures");
// `changed` (30 Dec 2026): a rule is judged on the trades it CHANGES. The t is over day sums of (rule − plan), which are zero on
// most days, so nine trades changed by +0.10R each among 405 gave t 3.1 and the rule was kept; on a random walk, where no exit
// rule can help, six such rules were kept in six runs. At least thirty changed trades, ten of them in the latest part.
const SHIP = { trades: 100, days: 30, t: 2.5, tHold: 2, changed: 30, changedLate: 10 };

// every way tried. `family` groups the settings of one idea: the best setting is picked on the earlier part only
const VARIANTS = [
  { id: "level", family: "level", kind: "early", name: "The level is lost", text: "a 5-minute close back beyond the far end of the bar that made the shot" },
  { id: "vwap", family: "vwap", kind: "early", name: "VWAP crossed back", text: "a 5-minute close on the wrong side of VWAP by a tenth of an ATR, after an entry on the right side" },
  { id: "index", family: "index", kind: "early", name: "The market turned", text: "the NIFTY 100's average move has gone 0.25% against the trade since the entry" },
  ...[4, 6, 9, 12].map((bars) => ({ id: `still-${bars}`, family: "still", kind: "early", name: "No follow-through", bars, text: `not 0.3R in profit at any moment in the first ${bars * 5} minutes, and losing` })),
  ...[0.4, 0.5, 0.6, 0.7, 0.8].map((line) => ({ id: `pain-${line}`, family: "pain", kind: "early", name: "Too far against it, too soon", line, text: `a close ${line}R against the trade within its first half hour` })),
  { id: "half", family: "half", kind: "hold", name: "Half at 1R, stop to entry", text: "half is booked at 1R and the stop moves to the entry; the rest runs to the target" },
  { id: "trail-atr", family: "trail-atr", kind: "hold", name: "ATR trail", text: "from 1R on, the stop follows two 5-minute ATRs behind the best price; no fixed target" },
  { id: "trail-vwap", family: "trail-vwap", kind: "hold", name: "VWAP trail", text: "from 1R on, out at the first 5-minute close on the wrong side of VWAP; no fixed target" },
  { id: "trail-bars", family: "trail-bars", kind: "hold", name: "Higher lows", text: "from 1R on, the stop follows the low (for a short, the high) of the last three bars; no fixed target" },
  { id: "extend", family: "extend", kind: "hold", name: "Target extended while strong", text: "at the target, held on with the stop at 1R while EMA 9 is ahead of EMA 21 and the price is on VWAP's side, up to twice the target" },
  { id: "early-out", family: "early-out", kind: "hold", name: "Out 30 minutes before the square-off", text: "a trade still open half an hour before the broker's square-off is closed then" },
  ...[25, 40, 60].map((pct) => ({ id: `giveback-${pct}`, family: "giveback", kind: "hold", name: "Give back at most a share", pct, text: `once 1R in profit, out when a close has given back ${pct}% of the best (the Exit Guard's idea)` })),
];
const UNMEASURED = [
  { id: "flow", name: "Order flow flipped", why: "The stored history is 5-minute bars; it holds no order flow. Not shipped as a reason." },
  { id: "news", name: "News against the position", why: "There is no stored history of news by the minute. It is shipped as a warning to look, labelled not measured." },
];

/**
 * Does this way of managing say "leave", now that a bar has closed? The replay and the live desk (server/sniper.js) both ask
 * here, so a rule cannot mean one thing in the measurement and another on the screen.
 * @param c - { sg: +1 long | −1 short, now: R at the close, age: bars held, mfe: best R seen, armed: 1R has been seen, close,
 *            level, right: entered on VWAP's side, vwap, atr, m0, m: the market's move from the open at the entry and now }
 */
function says(/** @type {Shape} */ v, /** @type {Shape2} */ c) {
  const losing = c.now < 0;
  if (v.id === "level") return losing && num(c.level) && (c.close - c.level) * c.sg < 0;
  if (v.id === "vwap") return losing && Boolean(c.right) && num(c.vwap) && num(c.atr) && (c.close - c.vwap) * c.sg <= -0.1 * c.atr;
  if (v.id === "index") return losing && num(c.m0) && num(c.m) && (c.m - c.m0) * c.sg <= -0.25;
  if (v.family === "still") return losing && c.age >= /** @type {number} */ (v.bars) && c.mfe < 0.3;
  if (v.family === "pain") return c.age <= 6 && c.now <= -(/** @type {number} */ (v.line));
  if (v.family === "giveback") return Boolean(c.armed) && c.mfe > 0 && c.now <= c.mfe * (1 - /** @type {number} */ (v.pct) / 100);
  if (v.id === "trail-vwap") return Boolean(c.armed) && num(c.vwap) && (c.close - c.vwap) * c.sg < 0;
  return false;
}

/**
 * One shot managed one way.
 * @param F, P   bench.frame and setups.prep of the same bars
 * @param s - { i, side, stop, rr, hold }
 * @param v      one of VARIANTS, or null for the plan itself
 * @param marketOf (bar index) → the market's move from the open in %, or null
 * Returns { R, how, mfeR, bars } or null (no trade)
 */
function manage(/** @type {FrameOut} */ F, /** @type {PrepOut} */ P, /** @type {Shape3} */ s, /** @type {Shape | null} */ v, /** @type {{ cost?: (entry: number, exit: number, qty: number, long: boolean) => number, slipPct?: number, notional?: number, marketOf?: ((i: number) => number | null) | null }} */ { cost = B.roughCost, slipPct = B.RULES.slipPct, notional = B.RULES.notional, marketOf = null } = {}) {
  const j0 = s.i + 1;
  if (!(j0 < F.n) || F.day[j0] !== F.day[s.i]) return null;
  const date = F.day[s.i];
  const exitMin = exitMinFor(date);
  if (F.min[j0] >= exitMin) return null;
  const long = s.side === "long";
  const sg = long ? 1 : -1;
  const slip = slipPct / 100;
  const entry = F.b[j0].o * (1 + sg * slip);
  const risk = (entry - s.stop) * sg;
  if (!(risk > 0)) return null;
  const rOf = (/** @type {number} */ px) => ((px - entry) * sg) / risk;
  const id = v ? v.id : "";
  const trail = id === "trail-atr" || id === "trail-vwap" || id === "trail-bars";
  let stop = s.stop;
  let target = trail ? null : entry + sg * s.rr * risk;
  let open = 1; // share still held
  let R = 0;
  let mfe = 0;
  let armed = false; // 1R has been seen
  let how = "time";
  let leave = false; // decided at the last close
  const qty = Math.max(1, Math.floor(notional / entry));
  const book = (/** @type {number} */ share, /** @type {number} */ px) => {
    const q = Math.max(1, Math.round(qty * share));
    R += share * (rOf(px) - cost(entry, px, q, long) / q / risk);
    open -= share;
  };
  const m0 = marketOf ? marketOf(s.i) : null;
  const level = long ? F.b[s.i].l : F.b[s.i].h;
  const right = num(P.vwap[s.i]) && (F.b[s.i].c - P.vwap[s.i]) * sg >= 0; // entered on VWAP's side
  let j = j0;
  for (; j < F.n && F.day[j] === date; j += 1) {
    const z = F.b[j];
    if (leave || F.min[j] >= exitMin || (id === "early-out" && F.min[j] >= exitMin - 30)) {
      book(open, z.o * (1 - sg * slip));
      how = leave ? "rule" : "time";
      break;
    }
    if (long ? z.l <= stop : z.h >= stop) {
      book(open, (long ? Math.min(z.o, stop) : Math.max(z.o, stop)) * (1 - sg * slip));
      how = "stop";
      break;
    }
    const best = rOf(long ? z.h : z.l);
    if (id === "half" && !armed && best >= 1 && s.rr > 1) {
      book(0.5, entry + sg * risk);
      stop = entry;
    }
    if (target !== null && (long ? z.h >= target : z.l <= target)) {
      // decided at the touch, from what was known then: the last COMPLETED bar (30 Dec 2026: it read this bar's own close and
      // averages, which are known only once the bar has ended, minutes after the target was reached)
      const k = j - 1;
      const strong = id === "extend" && !s.stretched && num(P.ema9[k]) && num(P.ema21[k]) && num(P.vwap[k]) && (P.ema9[k] - P.ema21[k]) * sg > 0 && (F.b[k].c - P.vwap[k]) * sg > 0;
      if (strong) {
        s = { ...s, stretched: true };
        target = entry + sg * 2 * s.rr * risk;
        stop = entry + sg * Math.min(1, s.rr * 0.6) * risk;
      } else {
        book(open, target);
        how = "target";
        mfe = Math.max(mfe, best);
        break;
      }
    }
    mfe = Math.max(mfe, best);
    if (best >= 1) armed = true;
    if (num(s.hold) && s.hold > 0 && j - j0 + 1 >= s.hold) {
      book(open, z.c * (1 - sg * slip));
      how = "time";
      break;
    }
    if (!v) continue;
    // the bar has closed: what this way of managing says
    const now = rOf(z.c);
    const age = j - j0 + 1;
    const a = P.atr[j];
    leave = says(v, { sg, now, age, mfe, armed, close: z.c, level, right, vwap: P.vwap[j], atr: a, m0, m: id === "index" && marketOf ? marketOf(j) : null });
    if (armed && id === "trail-atr" && num(a)) {
      const to = entry + sg * (mfe * risk) - sg * 2 * a;
      stop = long ? Math.max(stop, to) : Math.min(stop, to);
    } else if (armed && id === "trail-bars" && j - 2 >= j0) {
      const three = [F.b[j], F.b[j - 1], F.b[j - 2]];
      const to = long ? Math.min(...three.map((x) => x.l)) : Math.max(...three.map((x) => x.h));
      stop = long ? Math.max(stop, to) : Math.min(stop, to);
    }
  }
  if (open > 1e-9) book(open, F.b[Math.min(j, F.n) - 1].c * (1 - sg * slip));
  return { R: r3(R), how, mfeR: r2(mfe), bars: j - j0 + 1 };
}

/* ------------------------------------------------------------------------------------------- summing up */

const newAcc = () => new Map(); // "variant|set-up" → { early: sums, late: sums }
const newSums = () => ({ n: 0, base: 0, rule: 0, saved: 0, cost: 0, changed: 0, lossN: 0, loss: 0, ruleLossN: 0, ruleLoss: 0, days: new Map() });
function put(/** @type {Map<string, { early: NewSumsOut, late: NewSumsOut }>} */ acc, /** @type {string} */ key, /** @type {boolean} */ late, /** @type {string} */ date, /** @type {number} */ base, /** @type {number} */ rule) {
  let x = acc.get(key);
  if (!x) acc.set(key, (x = { early: newSums(), late: newSums() }));
  const c = late ? x.late : x.early;
  const d = rule - base;
  c.n += 1;
  c.base += base;
  c.rule += rule;
  if (Math.abs(d) > 1e-9) c.changed += 1;
  if (d > 0) c.saved += d;
  else c.cost -= d;
  if (base < 0) {
    c.lossN += 1;
    c.loss += base;
  }
  if (rule < 0) {
    c.ruleLossN += 1;
    c.ruleLoss += rule;
  }
  c.days.set(date, (c.days.get(date) || 0) + d);
}

/**
 * Every way of leaving, for one stock's shots, added to `acc`.
 * @param cut  the date at which the latest part begins (nothing is chosen on or after it)
 */
function addStock(/** @type {Map<string, { early: NewSumsOut, late: NewSumsOut }>} */ acc, /** @type {Bar[]} */ bars, /** @type {AddStockArgs} */ { P, F = null, signals, groups = null, cut, cost = B.roughCost, slipPct = B.RULES.slipPct } = /** @type {AddStockArgs} */ ({})) {
  const frame = F || B.frame(bars);
  const marketOf = groups
    ? (/** @type {number} */ i) => {
        const x = DP.marketAt(groups.market, frame.day[i], DP.slotOf(frame.b[i].t));
        return x ? x.fromOpen : null;
      }
    : null;
  /** @type {Set<string>} */ const taken = new Set();
  const o = { cost, slipPct, marketOf };
  for (const s of [...signals].sort((a, z) => a.i - z.i)) {
    const key = `${frame.day[s.i]}|${s.key}`;
    if (taken.has(key)) continue;
    const base = manage(frame, P, s, null, o);
    if (!base) continue;
    taken.add(key);
    const date = frame.day[s.i];
    const late = Boolean(cut && date >= cut);
    for (const v of VARIANTS) {
      const r = manage(frame, P, s, v, o);
      if (!r) continue;
      put(acc, `${v.id}|${s.id}`, late, date, base.R, r.R);
      put(acc, `${v.id}|*`, late, date, base.R, r.R);
    }
  }
  return acc;
}

const tOfDays = (/** @type {Map<string, number>[]} */ maps) => {
  const xs = maps.flatMap((m) => [...m.values()]);
  if (xs.length < 3) return null;
  const mean = xs.reduce((a, x) => a + x, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (xs.length - 1));
  return sd > 0 ? r2(mean / (sd / Math.sqrt(xs.length))) : null;
};
const part = (/** @type {NewSumsOut} */ c) => (c.n ? { n: c.n, days: c.days.size, baseR: r3(c.base / c.n), ruleR: r3(c.rule / c.n), changed: c.changed, saved: r3(c.saved / c.n), cost: r3(c.cost / c.n), avgLoss: c.lossN ? r3(c.loss / c.lossN) : null, avgLossRule: c.ruleLossN ? r3(c.ruleLoss / c.ruleLossN) : null } : { n: 0 });

/** One rule's figures for one set-up ("*" = every set-up together), and whether it is kept. */
function judge(/** @type {{ early: NewSumsOut, late: NewSumsOut }} */ x, /** @type {Shape} */ v) {
  const e = part(x.early);
  const l = part(x.late);
  const t = tOfDays([x.early.days, x.late.days]);
  const n = e.n + l.n;
  const days = (e.days || 0) + (l.days || 0);
  let why = "";
  const gain = (/** @type {PartOut} */ p) => (p.n ? /** @type {number} */ (p.ruleR) - /** @type {number} */ (p.baseR) : 0);
  const need = v.kind === "early" ? SHIP.t : SHIP.tHold;
  const changed = (e.changed || 0) + (l.changed || 0);
  if (n < SHIP.trades || days < SHIP.days) why = `Too few: ${n} trades over ${days} days (needs ${SHIP.trades} over ${SHIP.days}).`;
  else if (changed < SHIP.changed || (l.changed || 0) < SHIP.changedLate) why = `It changed only ${changed} of ${n} trades (${l.changed || 0} in the latest part): too few to tell a rule from luck (needs ${SHIP.changed}, ${SHIP.changedLate} of them in the latest part).`;
  else if (!(gain(e) > 0 && gain(l) > 0)) why = `It does not pay in both parts: ${sgn(gain(e))}R a trade earlier, ${sgn(gain(l))}R in the latest part.`;
  else if (!(num(t) && t >= need)) why = `${sgn((x.early.rule + x.late.rule - x.early.base - x.late.base) / n)}R a trade, but its t (${t ?? "none"}) is within what luck explains.`;
  else if (v.kind === "early" && !(/** @type {number} */ (l.saved) > /** @type {number} */ (l.cost) && Math.abs(l.avgLossRule || 0) < Math.abs(l.avgLoss || 0))) why = "It does not make the average loss smaller by more than it takes from winners.";
  return { id: v.id, family: v.family, kind: v.kind, name: v.name, text: v.text, n, days, t, earlier: e, latest: l, keep: !why, why: why || `Kept: ${sgn(gain(e))}R a trade earlier and ${sgn(gain(l))}R in the latest part, t ${t}.` };
}
const sgn = (/** @type {number} */ x) => `${x >= 0 ? "+" : "−"}${Math.abs(r3(x))}`;

/**
 * The verdict: for each set-up (and "*"), the best setting of each family (picked on the EARLIER part alone) with its figures,
 * the early exits that are kept, and the one way of holding a winner that is shipped (null: the plan as it is).
 */
function report(/** @type {Map<string, { early: NewSumsOut, late: NewSumsOut }>} */ acc, /** @type {{ names?: Record<string, string>, cut?: string | null }} */ { names = {}, cut = null } = {}) {
  const setups = [...new Set([...acc.keys()].map((k) => k.slice(k.indexOf("|") + 1)))].sort();
  /** @type {Record<string, Row>} */ const rows = {};
  for (const su of setups) {
    /** @type {Map<string, { v: Shape, x: { early: NewSumsOut, late: NewSumsOut }, e: number }>} */ const best = new Map();
    for (const v of VARIANTS) {
      const x = acc.get(`${v.id}|${su}`);
      if (!x) continue;
      const e = x.early.n ? (x.early.rule - x.early.base) / x.early.n : -Infinity;
      if (!best.has(v.family) || e > /** @type {{ e: number }} */ (best.get(v.family)).e) best.set(v.family, { v, x, e });
    }
    const judged = [...best.values()].map(({ v, x }) => judge(x, v));
    const early = judged.filter((r) => r.kind === "early");
    const hold = judged.filter((r) => r.kind === "hold").sort((a, z) => (z.earlier.ruleR ?? -9) - (a.earlier.ruleR ?? -9));
    rows[su] = { id: su, name: su === "*" ? "Every set-up" : names[su] || su, early, hold, keepEarly: early.filter((r) => r.keep).map((r) => r.id), ship: hold[0] && hold[0].keep ? hold[0].id : null };
  }
  return { version: VERSION, cut, rule: SHIP, rows, unmeasured: UNMEASURED };
}

/**
 * What applies to one set-up now: its own kept rules, else those that hold over every set-up. @param rec report() or null
 * @returns {RulesForResult}
 */
function rulesFor(/** @type {ReportOut | null} */ rec, /** @type {string} */ setup) {
  /** @type {RulesForResult} */ const none = { measured: false, early: [], hold: null };
  if (!rec || !rec.rows) return none;
  const own = rec.rows[setup] || null;
  const all = rec.rows["*"] || null;
  const byId = (/** @type {string} */ id) => VARIANTS.find((v) => v.id === id) || null;
  const enough = own && own.early.length && own.early[0].n >= SHIP.trades;
  const src = enough ? own : all;
  if (!src) return none;
  return { measured: true, from: src.id, early: /** @type {Shape[]} */ (src.keepEarly.map(byId).filter(Boolean)), hold: own && own.ship ? byId(own.ship) : null };
}

module.exports = { VERSION, VARIANTS, SHIP, says, manage, newAcc, addStock, report, rulesFor, judge };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("./bench").FrameOut} FrameOut */
/** @typedef {import("./setups").PrepOut} PrepOut */
/** @typedef {import("./shotodds").NewGroupsOut} NewGroupsOut */
/** @typedef {{ id: string, family: string, kind: string, name: string, text: string, bars?: number, line?: number, pct?: number }} Shape */
/** @typedef {{ sg: number, now: number, age: number, mfe: number, armed: boolean, close: number, level: number, right: boolean, vwap: number, atr: number, m0: number | null, m: number | null }} Shape2 */
/** @typedef {{ i: number, side: string, stop: number, rr: number, hold: number | null, key: string, id: string, quality: number, stretched?: boolean }} Shape3 */
/** @typedef {NonNullable<ReturnType<typeof newSums>>} NewSumsOut */
/** @typedef {{ P: PrepOut, F?: FrameOut | null, signals: Shape3[], groups?: NewGroupsOut | null, cut: string, cost?: (entry: number, exit: number, qty: number, long: boolean) => number, slipPct?: number }} AddStockArgs */
/** @typedef {NonNullable<ReturnType<typeof part>>} PartOut */
/** @typedef {{ id: string, name: string, early: JudgeOut[], hold: JudgeOut[], keepEarly: string[], ship: string | null }} Row */
/** @typedef {NonNullable<ReturnType<typeof judge>>} JudgeOut */
/** @typedef {{ measured: boolean, early: Shape[], hold: Shape | null, from?: string }} RulesForResult */
/** @typedef {NonNullable<ReturnType<typeof report>>} ReportOut */
