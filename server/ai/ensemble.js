"use strict";
// The ensemble: several independent analysts on one stock, weighed together with the desk's own
// arithmetic — started by a button, never by a timer.
//
//   AI Live      the next 15–30 minutes of the stock that is open
//   AI Research  the next trading session
//
// The desk's deterministic engines (market/pulse.js for the live window, market/outlook.js for the
// next session, on top of the existing live call, research direction and measured odds) answer
// FIRST and without any AI: they are the floor. If no AI key is saved, every model fails, or the
// network is down, the result is that engine's answer — same shape, same plans — and the page says
// so. AI is optional; it can only add to the arithmetic, never be required by it.
//
// The analyst: the DEFAULT MODEL (Claude Sonnet 5.5 unless the owner picked another on the AI page).
// It first does the web search when its company has one — company news and world markets, kept 30
// minutes so credits are not spent twice — and then reads the snapshot, with a little more say than
// one plain vote because it has read the news. If it fails, the AI page's fallback models (the other
// companies with a saved key) are tried in turn. Runs are limited per day (a setting).
//
// The combination is arithmetic too: each vote (the desk's own included) carries a weight, adjusted
// by how well that analyst's past calls scored against real prices; the lean is the weighted sum
// and the agreement is the share of weight on the winning side (not given when only the desk's own
// arithmetic spoke: one voice agrees with itself). A long or short is only called when
// the lean is clear, the agreement is high, the desk's engine does not oppose, no gate is shut, and
// the plan passes the same arithmetic checks as every other plan (checkPlan). Otherwise the call is
// "wait" — which is a position. Plans for BOTH sides are always shown.
//
// Nothing in this file can place an order, touches the broker, or runs on a timer. Agreement is
// not a probability of profit and nothing here can promise a winning trade.

const crypto = require("crypto");
const { makeClient, providerOf } = require("./providers");
const { AiError } = require("./client");
const { buildDirection } = require("../market/direction");
const { buildOutlook } = require("../market/outlook");
const { sheet } = require("./research");
const { barStart } = require("../market/intraday");
const G = require("./grounded");
const { markOutside } = require("./contract");
const { positionView } = require("./private");
const { tell, trackOf, planOf, costPct } = require("./opinions");
const { onArrival, gone } = require("./arrival");
const KC = require("../market/situation");
const { nextTradingDay } = require("../market/nse-holidays");

const SETTINGS_DEFAULT = { usePaid: true, paidDailyCap: 40, deadlineSec: 60 };
const NAME = "ai/ensemble.json";
const LAST = "ai/ensemble-last.json";
const MAX_PREDS = 400;
const MAX_JOBS = 40;
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&._-]{0,24}$/;
const IST = 5.5 * 3600 * 1000;
/** @type {Record<string, number>} */ const STILL = { live: 0, research: 0.25 }; // "sideways" is right up to this move (in %), or up to the round trip's cost when that is more
// 30 Dec 2026: the desk's engine had a fixed 3, whatever its calls had done. It and the analyst that read the news now start
// level, so neither calls a side the other does not see, and each one's say then moves with its own record.
const FULL_WEIGHT = 1.5;
const RECENT_DAYS = 60; // calls of the last 60 days count in full in a record, older ones half
const KEEP_DAYS = 250;
/** @type {Record<string, number>} */ const CONF = { low: 0.5, medium: 0.75, high: 1 };
const MIN_DECIDED = 20;
const WEIGHT_FLOOR = 0.4;

const { num, r2, clamp, istDate } = require("../figures");
const str = /** @param {string | undefined} x @param {number} n */ (x, n) => String(x == null ? "" : x).replace(/\s+/g, " ").trim().slice(0, n);
const list = /** @param {string | string[] | undefined} x @param {number} max @param {number} n */ (x, max, n) => (Array.isArray(x) ? x : []).map((v) => str(v, n)).filter(Boolean).slice(0, max);
const pos = /** @param {number} [x] */ (x) => (num(Number(x)) && Number(x) > 0 ? Number(x) : null);
const median = (/** @type {(number | null | undefined)[]} */ xs) => {
  const a = xs.filter(num).sort((p, q) => p - q);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const { onBand: onTick } = require("../market/ticks"); // the step of the stock's price band

/* --------------------------------------------------------------------------------- the questions */

const COMMON = `You are the AI analyst on a private trading desk for NSE (India) cash equities; your reading is weighed with the desk's own arithmetic. A single trader reads the combined result and decides for themselves; you never place orders and you cannot browse the internet.

How to work:
- Use only the numbers in the snapshot. Quote them. Never invent a price, a level, an event or a date. If something you need is missing, say so in "risks".
- The desk's own arithmetic read is in the snapshot (its lean, the evidence for and against it, its plans). You may disagree with it when the data supports it; say why. When you agree, add what its fixed rules cannot see.
- "Web context" (company news, world markets), when present, was gathered by a search model and can be stale, incomplete or wrong. Treat it as background, never as a trigger.
- "newsAndSocial", when present, is the desk's Social Media feed (news sites, X posts, Reddit, NSE announcements) about this stock and the market's news mood. Headlines can move a stock, but social posts are unverified: name the item you rely on, and never treat a single post as a trigger.
- Weigh evidence on BOTH sides: the case for a long and the case for a short. "sideways" is a respectable answer when the evidence is split — it is a position, not a failure.
- Every plan needs a numeric entry, a stop on the losing side and a target on the winning side; set "take" to false (and the prices to 0) for a side you would not trade. The first target must be at least as far as the stop. A short in the cash market is intraday-only.
- If the trader already holds this stock, say in "summary" what your read means for that position.
- Never promise or imply a profit, a win rate or a probability. Confidence is low, medium or high: how well the evidence agrees. Short, concrete sentences with the actual numbers.`;

const LIVE_SYSTEM = `${COMMON}

Task — LIVE: decide where this stock is more likely to go over the NEXT 15 TO 30 MINUTES, using the live snapshot: price against VWAP, the last 15 and 30 minutes, volume, RSI, structure, the opening range, candle patterns, the order book if present, and the desk's live call. Entries are valid only between 9:30 AM and 2:45 PM IST; everything is closed before the {{square-off}} square-off. Keep the stop between about 0.12 and 0.8 times the daily ATR from the entry. "expected_low" and "expected_high" are the range you expect over the next 30 minutes.`;

const RESEARCH_SYSTEM = `${COMMON}

Task — NEXT SESSION: using the data sheet (daily indicators, levels, backtests on this stock, the research direction, the measured odds and the desk's next-session outlook), decide where this stock is more likely to go in the NEXT TRADING SESSION and how to prepare for it. Prices in the plans are for the next session: "entry" is the trigger price. Keep the stop between about 0.3 and 1.2 times the daily ATR from the entry. "expected_low" and "expected_high" are the range you expect for the session. "gap_view" is how you expect it to open.`;

const side = (/** @type {string} */ what) => ({
  type: "object",
  additionalProperties: false,
  required: ["take", "entry", "stop", "target"],
  properties: {
    take: { type: "boolean", description: `Would you take a ${what} on this evidence?` },
    entry: { type: "number", description: "Entry price; 0 when take is false." },
    stop: { type: "number", description: "Stop-loss price on the losing side; 0 when take is false." },
    target: { type: "number", description: "First target price; 0 when take is false." },
  },
});
const VOTE_PROPS = {
  bias: { type: "string", enum: ["up", "down", "sideways"], description: "Where the price is more likely to go over the horizon asked." },
  confidence: { type: "string", enum: ["low", "medium", "high"], description: "How well the evidence agrees. Not a probability." },
  summary: { type: "string", description: "Two or three sentences: what the data says and what to do about it." },
  expected_low: { type: "number", description: "The low of the range you expect over the horizon asked." },
  expected_high: { type: "number", description: "The high of the range you expect over the horizon asked." },
  long: side("long"),
  short: side("short"),
  key_levels: { type: "array", items: { type: "number" }, description: "Up to four prices that matter most, from the snapshot." },
  reasons: { type: "array", items: { type: "string" }, description: "Two to four concrete reasons, each with its numbers." },
  risks: { type: "array", items: { type: "string" }, description: "What could make this wrong, including what the snapshot cannot show." },
  change_my_mind: { type: "array", items: { type: "string" }, description: "Specific prices or events that would flip the read." },
};
const LIVE_SCHEMA = { type: "object", additionalProperties: false, required: Object.keys(VOTE_PROPS), properties: VOTE_PROPS };
const RESEARCH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [...Object.keys(VOTE_PROPS), "gap_view"],
  properties: { ...VOTE_PROPS, gap_view: { type: "string", enum: ["gap-up", "gap-down", "flat"], description: "How you expect the next session to open." } },
};

/* ------------------------------------------------------------------------------ pure arithmetic */

/** A model's answer, cleaned into the fixed shape (and nothing it said is trusted blindly). */
function cleanVote(/** @type {AskData} */ d) {
  const b = ["up", "down", "sideways"].includes(d.bias) ? d.bias : "sideways";
  const plan = /** @param {any} [p] @returns {Shape} */ (p) => {
    p = p && typeof p === "object" ? p : {};
    const take = p.take === true && pos(p.entry) && pos(p.stop) && pos(p.target);
    return take ? { take: true, entry: onTick(Number(p.entry)), stop: onTick(Number(p.stop)), target: onTick(Number(p.target)) } : { take: false };
  };
  return {
    bias: b,
    confidence: ["low", "medium", "high"].includes(d.confidence) ? d.confidence : "low",
    summary: str(d.summary, 900),
    low: pos(d.expected_low),
    high: pos(d.expected_high),
    long: plan(d.long),
    short: plan(d.short),
    levels: (Array.isArray(d.key_levels) ? d.key_levels : []).map(Number).filter((/** @type {number} */ x) => x > 0).slice(0, 4),
    reasons: list(d.reasons, 4, 300),
    risks: list(d.risks, 4, 300),
    change: list(d.change_my_mind, 3, 240),
    gap: ["gap-up", "gap-down", "flat"].includes(d.gap_view) ? d.gap_view : null,
  };
}

const dirOf = (/** @type {string} */ bias) => (bias === "up" || bias === "long" || bias === "long-bias" ? 1 : bias === "down" || bias === "short" || bias === "short-bias" ? -1 : 0);

/**
 * Weigh the desk's own answer and the analysts' votes into one lean and one agreement.
 * @param det     the deterministic read: { lean, confidence, call }
 * @param votes - [{ id, bias, confidence, lead }]
 * @param weights - { [id]: multiplier } from each analyst's record
 */
function weigh(/** @type {{ det: Det, votes: Voted[], weights?: Weights, thresholds: { lean: number, call: number, agree: number } }} */ { det, votes, weights = {}, thresholds }) {
  const rows = [{ id: "engine", name: "The desk's engine", bias: det.lean === "up" ? "up" : det.lean === "down" ? "down" : "sideways", factor: clamp((det.confidence || 0) / 100, 0.3, 1), w: r2((weights.engine || 1) * FULL_WEIGHT) }];
  for (const v of votes) rows.push({ id: v.id, name: v.name, bias: v.bias, factor: CONF[/** @type {string} */ (v.confidence)] || 0.5, w: (weights[v.id] || 1) * (v.lead ? FULL_WEIGHT : 1) });
  const total = rows.reduce((s, r) => s + r.w, 0);
  const score = Math.round((rows.reduce((s, r) => s + dirOf(r.bias) * r.factor * r.w, 0) / total) * 100);
  /** @type {Record<string, number>} */ const by = { up: 0, down: 0, sideways: 0 };
  for (const r of rows) by[r.bias] += r.w;
  const top = Object.entries(by).sort((a, b) => b[1] - a[1])[0];
  const agreement = Math.round((top[1] / total) * 100);
  const lean = score >= thresholds.lean ? "up" : score <= -thresholds.lean ? "down" : "sideways";
  const confidence = clamp(Math.round(agreement * (Math.min(Math.abs(score), 60) / 60) * 0.5 + agreement * 0.5), 0, 100);
  return { rows, score, lean, agreement, confidence, shares: { up: Math.round((by.up / total) * 100), down: Math.round((by.down / total) * 100), sideways: Math.round((by.sideways / total) * 100) } };
}

/** The analyst's weight from its own record: 1 until MIN_DECIDED calls are scored, then 0.4–1.6. */
function weightFromRecord(/** @type {Tally} */ t) {
  if (!t) return 1;
  const decided = (t.right || 0) + (t.wrong || 0);
  if (decided < MIN_DECIDED) return 1;
  return clamp(1 + ((t.right || 0) / decided - 0.5) * 1.5, WEIGHT_FLOOR, 1.6);
}

/**
 * The plan of one side from the analysts that would take it, with the desk's plan as the base.
 * @returns {Long}
 */
function consensusPlan(/** @type {SideName} */ sideName, /** @type {Long} */ enginePlan, /** @type {Voted[]} */ votes) {
  const mine = votes.filter((v) => v[sideName] && v[sideName].take);
  const entries = [enginePlan && enginePlan.entry, ...mine.map((v) => v[sideName].entry)];
  const stops = [enginePlan && enginePlan.stop, ...mine.map((v) => v[sideName].stop)];
  const t1 = [enginePlan && (enginePlan.targets ? enginePlan.targets[0] : enginePlan.target), ...mine.map((v) => v[sideName].target)];
  if (!enginePlan || mine.length < 2) return /** @type {Long} */ ({ ...(enginePlan || {}), source: "engine", n: 0 });
  const entry = onTick(median(entries));
  const stop = onTick(median(stops));
  const tgt = onTick(median(t1));
  const risk = Math.abs(Number(entry) - Number(stop));
  const long = sideName === "long";
  return { side: sideName, entry, stop, targets: [tgt, onTick(long ? Number(entry) + 2 * risk : Number(entry) - 2 * risk)].sort((a, b) => (long ? Number(a) - Number(b) : Number(b) - Number(a))), riskPerShare: r2(risk), riskPct: r2((risk / Number(entry)) * 100), rewardToRisk: r2(Math.abs(Number(tgt) - Number(entry)) / risk), source: "consensus", n: mine.length };
}

/** What is wrong with the prices of a vote's plans, against what the analyst was sent. */
const sideProblems = (/** @type {CleanVoteOut} */ v, /** @type {SideName} */ side, /** @type {ContextOfOut} */ sent) => (v[side].take ? G.planProblems({ side, entry: /** @type {number | null} */ (v[side].entry), stop: /** @type {number | null} */ (v[side].stop), targets: [/** @type {number | null} */ (v[side].target)] }, sent) : []);
function voteProblems(/** @type {AskData} */ data, /** @type {ContextOfOut} */ sent) {
  const v = cleanVote(data);
  return /** @type {SideName[]} */ (["long", "short"]).flatMap((side) => sideProblems(v, side, sent));
}

/** A vote without the plans that failed, without levels that were not sent, and with unknown figures marked. */
function groundedVote(/** @type {CleanVoteOut} */ v, /** @type {unknown[]} */ problems, /** @type {ContextOfOut} */ sent) {
  const out = /** @type {CleanVoteOut & { planNote?: string }} */ ({ ...v, levels: v.levels.filter((/** @type {number} */ x) => G.wasSent(x, sent)) });
  if (problems.length) {
    for (const side of /** @type {SideName[]} */ (["long", "short"])) if (sideProblems(v, side, sent).length) out[side] = { take: false };
    out.planNote = G.PLAN_NOTE;
  }
  for (const k of ["summary", "reasons", "risks", "change"]) if (/** @type {any} */ (out)[k]) /** @type {any} */ (out)[k] = G.markAll(/** @type {any} */ (out)[k], sent).answer;
  return out;
}

/** Plain arithmetic for a next-session plan (checkPlan's clock rules belong to the live session only). */
function sanePlan(/** @type {Plan} */ plan, /** @type {number} */ last, /** @type {number | null} */ atr) {
  /** @type {{ name: string, ok: boolean, detail: string }[]} */ const checks = [];
  const add = (/** @type {string} */ name, /** @type {boolean} */ ok, /** @type {string} */ detail) => checks.push({ name, ok: Boolean(ok), detail });
  const long = plan.side === "long";
  const tg = (plan.targets || [])[0];
  add("Entry, stop and target are given", num(plan.entry) && num(plan.stop) && num(tg), `entry ${plan.entry}, stop ${plan.stop}, target ${tg}`);
  if (!checks[0].ok) return { ok: false, checks };
  const risk = Math.abs(Number(plan.entry) - Number(plan.stop));
  add("Stop is on the losing side", long ? Number(plan.stop) < Number(plan.entry) : Number(plan.stop) > Number(plan.entry), `a ${plan.side} needs its stop ${long ? "below" : "above"} ${plan.entry}`);
  add("Target is on the winning side", long ? Number(tg) > Number(plan.entry) : Number(tg) < Number(plan.entry), `target ${tg}`);
  if (num(atr) && atr > 0) {
    add("Stop distance is sensible", risk >= 0.2 * atr && risk <= 1.5 * atr, `${(risk / atr).toFixed(2)} × the daily ATR (allowed 0.2–1.5)`);
    if (num(last)) add("Entry is within reach of the last price", Math.abs(Number(plan.entry) - last) <= 1.5 * atr, `${(Math.abs(Number(plan.entry) - last) / atr).toFixed(2)} × ATR from ${last}`);
  }
  add("First target is at least as far as the stop", risk > 0 && Math.abs(Number(tg) - Number(plan.entry)) >= risk, `${risk > 0 ? r2(Math.abs(Number(tg) - Number(plan.entry)) / risk) : "—"} × the risk`);
  return { ok: checks.every((c) => c.ok), checks };
}

/**
 * The final call. Pure: the same inputs always give the same answer.
 * @param kind     "live" | "research"
 * @param det      pulse (live) or outlook (research), available
 * @param votes    cleaned analyst votes
 * @param ctx - { last, atr, circuit, session, checkPlan, now: the price when the answer landed, if that took long }
 */
function combine(/** @type {{ kind: string, det: Det, votes: Voted[], weights?: Weights, ctx: Ctx }} */ { kind, det, votes, weights = {}, ctx }) {
  const live = kind === "live";
  const th = live ? { lean: 25, call: 30, agree: 60 } : { lean: 22, call: 25, agree: 60 };
  const w = weigh({ det, votes, weights, thresholds: th });
  const mode = votes.length ? "ensemble" : "engine-only";
  /** @type {string[]} */ const notes = [];
  /** @type {Record<string, Long>} */ const plans = {};
  for (const sd of /** @type {SideName[]} */ (["long", "short"])) {
    const base = det.plans ? det.plans[sd] : null;
    if (!base) continue;
    const p = mode === "ensemble" ? consensusPlan(sd, base, votes) : { ...base, source: "engine", n: 0 };
    let verdict;
    if (live) {
      verdict = /** @type {NonNullable<Ctx["checkPlan"]>} */ (ctx.checkPlan)({ horizon: "intraday", action: sd, entry_type: "at_market", entry: p.entry, stop: p.stop, targets: p.targets, rationale: "", invalidation: "" }, { last: ctx.last, atr: ctx.atr, circuit: ctx.circuit, session: ctx.session });
      verdict = { ok: verdict.status === "passed", checks: verdict.checks };
    } else verdict = sanePlan({ ...p, side: sd }, ctx.last, ctx.atr);
    const why = live && ctx.now ? gone(/** @type {Parameters<typeof gone>[0]} */ ({ ...p, side: sd }), ctx.last, ctx.now) : "";
    if (why) verdict = { ok: false, checks: [...verdict.checks, { name: "Its entry is still ahead", ok: false, detail: why }] };
    plans[sd] = { ...p, side: sd, checks: verdict.checks, checkStatus: verdict.ok ? "passed" : "rejected" };
  }
  // the desk's own engine must not be on the other side of the call
  const engineSide = dirOf(det.lean);
  const opposed = (w.lean === "up" && engineSide < 0) || (w.lean === "down" && engineSide > 0);
  const dissent = votes.filter((v) => dirOf(v.bias) !== 0 && dirOf(v.bias) === -dirOf(w.lean)).map((v) => v.name);
  const gates = [...(det.gates || [])];
  if (opposed) gates.push("The desk's own engine reads the other way: two methods disagreeing is a reason to stand aside.");
  const strong = Math.abs(w.score) >= th.call && w.agreement >= th.agree && gates.length === 0;
  let call = live ? "wait" : "neutral";
  if (strong) {
    const sd = w.lean === "up" ? "long" : "short";
    if (plans[sd] && plans[sd].checkStatus === "passed") call = live ? sd : `${sd}-bias`;
    else notes.push(`The ${sd} plan did not pass the arithmetic checks, so the call stays at "${live ? "wait" : "neutral"}".`);
  }
  if (mode === "engine-only") notes.push("No AI analyst answered: this is the desk's own arithmetic read, in full.");
  const alone = mode === "engine-only"; // one voice: there is nothing for it to agree with
  const agreed = alone ? "the desk's own arithmetic, no AI" : `${w.agreement}% of the weight agrees`;
  const headline =
    call === "long" || call === "long-bias"
      ? `${live ? "LONG" : "Next session leans UP"} — ${agreed}`
      : call === "short" || call === "short-bias"
        ? `${live ? "SHORT" : "Next session leans DOWN"} — ${agreed}`
        : gates.length && w.lean !== "sideways"
          ? `Leans ${w.lean.toUpperCase()}, but stand aside: ${gates[0]}`
          : w.lean === "sideways"
            ? "No clear lean — standing aside is a position"
            : `Leans ${w.lean.toUpperCase()}, not strongly enough to call${alone ? "" : ` (${w.agreement}% agree)`}`;
  const lows = [det.window ? det.window.low : det.range ? det.range.low : null, ...votes.map((v) => v.low)];
  const highs = [det.window ? det.window.high : det.range ? det.range.high : null, ...votes.map((v) => v.high)];
  return {
    mode,
    call,
    lean: w.lean,
    score: w.score,
    agreement: alone ? null : w.agreement,
    confidence: alone ? det.confidence || 0 : w.confidence,
    shares: w.shares,
    headline,
    gates,
    dissent,
    plans,
    expected: { low: onTick(median(lows)), high: onTick(median(highs)), basis: votes.length ? "the median of the engine's volatility window and the analysts' own ranges" : "the engine's volatility window" },
    weights: w.rows.map((r) => ({ id: r.id, weight: r.w })),
    notes,
  };
}

/**
 * Right or wrong for one lean against what the price then did (move in %). 30 Dec 2026: "right" is a move in the called
 * direction that paid for the round trip (charges and slippage); before, 0.08% was enough, which a trade on it would have lost.
 */
function judge(/** @type {string} */ bias, /** @type {number} */ move, /** @type {string} */ kind, /** @type {number} */ cost) {
  const d = dirOf(bias);
  if (d === 0) return Math.abs(move) <= Math.max(cost, STILL[kind]) ? "right" : "wrong";
  return move * d > cost ? "right" : "wrong";
}

/** Everyone's calls added up: { [id]: { right, wrong, w: { right, wrong } } }, `w` with older days at half. Pure. */
function tallyOf(/** @type {StateDays} */ days, /** @type {number} */ now) {
  const from = istDate(now - RECENT_DAYS * 86400000);
  /** @type {Record<string, Tally & { w: Tally }>} */ const out = {};
  for (const [date, day] of Object.entries(days)) {
    for (const [id, x] of Object.entries(day)) {
      const t = out[id] || (out[id] = { right: 0, wrong: 0, w: { right: 0, wrong: 0 } });
      for (const k of /** @type {Outcome[]} */ (["right", "wrong"])) {
        t[k] += x[k] || 0;
        t.w[k] += (x[k] || 0) * (date >= from ? 1 : 0.5);
      }
    }
  }
  return out;
}

/** One scored call, added to its day. */
function book(/** @type {StateDays} */ days, /** @type {Record<string, string>} */ names, /** @type {Shape2} */ p) {
  const day = days[istDate(Date.parse(p.at))] || (days[istDate(Date.parse(p.at))] = {});
  for (const [id, res] of Object.entries(/** @type {Scored} */ (p.scored).results)) {
    const t = day[id] || (day[id] = { right: 0, wrong: 0 });
    t[res] = (t[res] || 0) + 1;
    if (id === "final") names.final = "The final call (when it was not 'wait')";
    else if (p.names && p.names[id]) names[id] = p.names[id];
  }
}

/** Every vote of a call, and the final call when it took a side, against the move. */
function resultsOf(/** @type {Shape2} */ p, /** @type {number} */ move, /** @type {number} */ cost) {
  /** @type {ResultsOfOut} */ const out = {};
  for (const [id, bias] of Object.entries(p.votes || {})) out[id] = judge(bias, move, p.kind, cost);
  const side = dirOf(p.call);
  if (side) out.final = judge(side > 0 ? "up" : "down", move, p.kind, cost);
  return out;
}

/** The trader's position and cash as an outside company sees them: shares and percentages (30 Dec 2026, server/ai/private.js). */
function traderView(/** @type {You | null} */ you) {
  if (!you) return "not available";
  const p = you.position;
  const worth = p && typeof p.last === "number" ? Math.abs(Number(p.quantity)) * p.last : 0;
  const capital = typeof you.cash === "number" ? you.cash + worth : null;
  const s = you.sizing;
  return {
    position: p ? { ...positionView(p, { capital }), deskNote: p.note } : "none in this stock",
    freeCash: capital ? `${Math.round((Number(you.cash) / capital) * 100)}% of capital` : null,
    ...(s ? { sizing: `the desk would risk ${s.riskPct}% of the cash at the plan's stop${s.qty > 0 ? "" : ": there is not enough cash for one share"}` } : {}),
  };
}

/* ------------------------------------------------------------------------------------ the class */

class Ensemble {
  /** @param ai  the AiService. `checkPlan` is passed in (it lives in service.js, which builds this). */
  constructor(/** @type {AiService} */ ai, /** @type {{ checkPlan: (raw: Raw, ctx: Ctx) => CheckPlan }} */ { checkPlan }) {
    this.ai = ai;
    this.checkPlan = checkPlan;
    /** @type {((symbol: string) => Promise<Account | null>) | null} */
    this.account = null; // set by the app: async (symbol) => { position, funds } | null — read-only
    /** @type {Map<string, Job>} */ this.jobs = new Map();
    /** @type {Map<string, { at: number, out: Det }>} */ this._cache = new Map(); // outlook, five minutes
  }

  /* ------------------------------------------------------------ settings and roster */

  settings() {
    /** @type {Saved} */ const s = /** @type {{ aiEnsemble?: Saved }} */ (/** @type {unknown} */ (this.ai.store.data.settings)).aiEnsemble || {};
    return {
      usePaid: s.usePaid !== false, // "use the AI model" (every model is paid now)
      paidDailyCap: Number.isFinite(Number(s.paidDailyCap)) && s.paidDailyCap !== null && s.paidDailyCap !== undefined ? clamp(Math.round(Number(s.paidDailyCap)), 0, 500) : SETTINGS_DEFAULT.paidDailyCap,
      // no choice saved: a minute while the market trades, two otherwise (AiService.screenLimitMs)
      deadlineSec: clamp(Math.round(Number(s.deadlineSec)) || (typeof this.ai.screenLimitMs === "function" ? Math.min(120, this.ai.screenLimitMs() / 1000) : SETTINGS_DEFAULT.deadlineSec), 20, 180),
    };
  }

  setSettings(/** @type {{ paidDailyCap?: number, deadlineSec?: number, usePaid?: boolean }} */ patch = {}) {
    /** @type {{ usePaid: boolean, paidDailyCap: number, deadlineSec?: number }} */ const next = { ...this.settings() };
    if (typeof patch.usePaid === "boolean") next.usePaid = patch.usePaid;
    for (const k of /** @type {("paidDailyCap" | "deadlineSec")[]} */ (["paidDailyCap", "deadlineSec"])) {
      if (patch[k] === undefined) continue;
      const v = Number(patch[k]);
      const [lo, hi] = k === "paidDailyCap" ? [0, 500] : [20, 180];
      if (!Number.isFinite(v) || v < lo || v > hi) throw new AiError(`"${k}" must be between ${lo} and ${hi}.`, "invalid", 400);
      next[k] = Math.round(v);
    }
    /** @type {Saved} */ const had = /** @type {{ aiEnsemble?: Saved }} */ (/** @type {unknown} */ (this.ai.store.data.settings)).aiEnsemble || {};
    if (patch.deadlineSec === undefined && !Number(had.deadlineSec)) delete next.deadlineSec; // the default moves with the clock: not saved as a choice
    this.ai.store.update((d) => {
      /** @type {{ aiEnsemble?: unknown }} */ (/** @type {unknown} */ (d.settings)).aiEnsemble = next;
    });
    return this.status();
  }

  roster() {
    const s = this.settings();
    const chain = s.usePaid && typeof this.ai.modelChain === "function" ? this.ai.modelChain() : [];
    /** @type {Model | null} */ const lead = /** @type {Model | null} */ (chain[0] || null);
    return { lead, analysts: lead ? [lead] : [], fallbacks: chain.slice(1), settings: s };
  }

  /* ----------------------------------------------------------------- stored state */

  _state() {
    const d = this.ai.docs.read(NAME, null);
    const st = { preds: Array.isArray(d && d.preds) ? d.preds : [], days: d && d.days && typeof d.days === "object" ? d.days : null, names: (d && d.names) || {}, day: d && d.day && d.day.date ? d.day : { date: null, paid: 0 } };
    if (!st.days) {
      // the record kept until 30 Dec 2026 was one running count without dates or costs: the stored calls are judged again
      st.days = {};
      for (const p of st.preds) {
        if (!p.scored || !num(p.scored.movePct) || !pos(p.price)) continue;
        p.scored.results = resultsOf(p, p.scored.movePct, this._cost(p.price));
        book(st.days, st.names, p);
      }
    }
    return st;
  }

  _save(/** @type {StateOut} */ s) {
    this.ai.docs.write(NAME, s);
  }

  _weights(/** @type {StateOut} */ state) {
    /** @type {Weights} */ const w = {};
    for (const [id, t] of Object.entries(tallyOf(state.days, this.ai.now()))) w[id] = weightFromRecord(t.w);
    // a model whose opinions, followed after costs, did worse than doing nothing counts at the floor (30 Dec 2026)
    for (const id of new Set([...Object.keys(w), ...this.roster().analysts.map((a) => a.id), ...this.roster().fallbacks.map((a) => a.id)])) {
      const t = trackOf(this.ai, null, id);
      if (id !== "engine" && t && t.helps === false) w[id] = WEIGHT_FLOOR;
    }
    return w;
  }

  status() {
    const r = this.roster();
    const st = this._state();
    const today = istDate(this.ai.now());
    return {
      settings: r.settings,
      roster: { lead: r.lead, fallbacks: r.fallbacks },
      ready: r.analysts.length > 0,
      paidRunsToday: st.day.date === today ? st.day.paid : 0,
      record: this._recordRows(st),
      // every AI opinion with a direction, followed after costs (30 Dec 2026, server/ai/opinions.js)
      opinions: this.ai.opinions ? this.ai.opinions.record((by) => this._nameOf(by)) : null,
    };
  }

  /** "company|model" as a reader knows it. */
  _nameOf(/** @type {string} */ by) {
    const cut = String(by).indexOf("|");
    const [pid, model] = [by.slice(0, cut), by.slice(cut + 1)];
    const known = typeof this.ai.modelsFor === "function" && providerOf(pid) ? this.ai.modelsFor(pid).find((m) => m.id === model) : null;
    return (known && known.name) || model;
  }

  _recordRows(/** @type {StateOut} */ st) {
    const weights = this._weights(st);
    const rows = Object.entries(tallyOf(st.days, this.ai.now())).map(([id, t]) => {
      const decided = t.right + t.wrong;
      return { id, name: st.names[id] || id, right: t.right, wrong: t.wrong, decided, accuracyPct: decided ? Math.round((t.right / decided) * 100) : null, weight: r2(weights[id] || 1), counted: t.w.right + t.w.wrong >= MIN_DECIDED || weights[id] === WEIGHT_FLOOR };
    });
    rows.sort((a, b) => Number(b.decided >= MIN_DECIDED) - Number(a.decided >= MIN_DECIDED) || (b.accuracyPct ?? -1) - (a.accuracyPct ?? -1) || b.decided - a.decided);
    return { rows, minDecided: MIN_DECIDED, recent: st.preds.slice(-12).reverse().map((/** @type {ReadPred} */ p) => ({ id: p.id, kind: p.kind, symbol: p.symbol, at: p.at, call: p.call, lean: p.lean, score: p.score, agreement: p.agreement, price: p.price, scored: p.scored })) };
  }

  /* ------------------------------------------------------ the deterministic floor (no AI) */

  /** @param withAccount the site's own account (cash, this stock's position) is read only for a superadmin (security review, 23 Nov 2026)
   * @returns {Promise<Det>}
   */
  async pulse(/** @type {string} */ symbol, /** @type {{ withAccount?: boolean }} */ { withAccount = true } = {}) {
    let account = null;
    try {
      account = withAccount && typeof this.account === "function" ? await this.account(symbol) : null;
    } catch (_) {
      account = null;
    }
    return /** @type {Promise<Det>} */ (/** @type {unknown} */ (this.ai.market.pulse(symbol, /** @type {Parameters<typeof this.ai.market.pulse>[1]} */ (/** @type {unknown} */ ({ account })))));
  }

  /** The next-session outlook: the research direction and measured odds enter it whole. Five minutes of memory. */
  /** @returns {Promise<Det>} */
  async outlook(/** @type {string} */ symbol) {
    const hit = this._cache.get(symbol);
    if (hit && this.ai.now() - hit.at < 5 * 60000) return hit.out;
    const { brief, verdict } = await this.ai.brief(symbol);
    const sh = sheet(brief, verdict);
    const market = this.ai.market;
    const [edge, profile, ctx] = await Promise.all([
      typeof market.edge === "function" ? market.edge(symbol).catch(() => null) : null,
      typeof market.behaviour === "function" ? market.behaviour(symbol).catch(() => null) : null,
      typeof market.context === "function" ? /** @type {Promise<Context | null>} */ (market.context().catch(() => null)) : null,
    ]);
    const direction = buildDirection(/** @type {Parameters<typeof buildDirection>[0]} */ (/** @type {unknown} */ ({ sheet: sh, edge, profile, market: ctx && ctx.available ? { tide: ctx.tide } : null })));
    const d = await market.daily(symbol);
    const forming = typeof market._inProgress === "function" ? market._inProgress(d) : false;
    const o = buildOutlook(/** @type {Parameters<typeof buildOutlook>[0]} */ (/** @type {unknown} */ ({ candles: d.candles, forming, direction, edge })));
    const out = { ...o, symbol, direction: direction.available ? { call: direction.call, label: direction.label, score: direction.score, confidence: direction.confidence, why: direction.why, conflicts: direction.conflicts } : null, source: d.source, stale: Boolean(d.stale), brief, verdict, sheet: sh };
    if (this._cache.size > 40) this._cache.clear();
    this._cache.set(symbol, { at: this.ai.now(), out: /** @type {Det} */ (/** @type {unknown} */ (out)) });
    return /** @type {Det} */ (/** @type {unknown} */ (out));
  }

  /**
   * The Intraday Plan for the next session: the outlook above (research direction and measured odds
   * included) enters whole; the market service adds the stock's intraday habits, the plan's replayed
   * record, the expected open and the decision. No AI.
   */
  async intraday(/** @type {string} */ symbol) {
    let outlook = null;
    try {
      const { brief, verdict, sheet, ...o } = await this.outlook(symbol);
      void brief;
      void verdict;
      void sheet;
      outlook = o;
    } catch (_) {
      outlook = null;
    }
    const world = this.ai.worldSummary && this.ai.worldSummary() ? this.ai.world() : null;
    return this.ai.market.intradayPlan(symbol, /** @type {Parameters<typeof this.ai.market.intradayPlan>[1]} */ (/** @type {unknown} */ ({ outlook, world })));
  }

  /** The NSE forecast from the world, with today's world brief (web search) when one is fresh. No AI is called. */
  async forecast() {
    const world = this.ai.worldSummary && this.ai.worldSummary() ? this.ai.world() : null;
    return this.ai.market.marketForecast({ world });
  }

  /* ------------------------------------------------------------------------- the briefs */

  _web(/** @type {string} */ symbol) {
    const w = this.ai.worldSummary() ? this.ai.world() : null;
    const n = this.ai.newsSummary(symbol) ? this.ai.newsFor(symbol) : null;
    return {
      companyNews: n ? { gatheredAt: n.at, tone: n.tone, headline: n.headline, explainsTodaysMove: n.explainsMove, items: n.items.slice(0, 4), scheduled: n.upcoming.slice(0, 3), caveats: n.caveats.slice(0, 2) } : null,
      worldMarkets: w ? { gatheredAt: w.at, mood: w.mood, headline: w.headline, indiaRead: w.indiaRead, cues: w.cues.slice(0, 8), events: w.events.slice(0, 4) } : null,
      note: n || w ? "From a web search by the paid model — can be stale, incomplete or wrong." : "No web context: the paid model was not used, or found nothing.",
    };
  }

  async _you(/** @type {string} */ symbol, /** @type {boolean} */ withAccount = true) {
    if (!withAccount) return null;
    try {
      return typeof this.account === "function" ? await this.account(symbol) : null;
    } catch (_) {
      return null;
    }
  }

  /** The evidence desk's board in brief, when the app has given one (never holds an answer up for long). */
  async _deskEvidence(/** @type {string} */ symbol) {
    if (typeof this.ai.deskEvidence !== "function") return null;
    try {
      return await this.ai.deskEvidence(symbol); // the app bounds how long this may take
    } catch (_) {
      return null;
    }
  }

  async _liveBrief(/** @type {string} */ symbol, /** @type {Det} */ pulse) {
    const market = this.ai.market;
    const v = await market.verdict(symbol);
    const day = /** @type {LiveDay} */ (v.day);
    const m = day.movement;
    let t5 = null;
    let t1 = null;
    try {
      t5 = await market.tape(symbol, /** @type {string} */ (/** @type {unknown} */ (5)));
    } catch (_) {
      t5 = null;
    }
    try {
      t1 = await market.tape(symbol, /** @type {string} */ (/** @type {unknown} */ (1)));
    } catch (_) {
      t1 = null;
    }
    let india = null;
    try {
      const c = /** @type {Context} */ (await market.context());
      if (c && c.available) india = { tide: c.tide, nifty: c.nifty, indiaVix: c.vix };
    } catch (_) {
      india = null;
    }
    const you = pulse.you || null;
    return {
      symbol,
      timeIST: pulse.session ? pulse.session.ist : null,
      session: pulse.session ? { phase: pulse.session.label, minutesToEntryCutOff: pulse.session.minutesToCutoff, minutesToSquareOff: pulse.session.minutesToSquareOff } : null,
      price: { last: m.last, changePct: m.changePct, sinceOpenPct: m.fromOpenPct, vwap: m.vwap, vsVwapPct: m.vsVwapPct, dayHigh: m.dayHigh, dayLow: m.dayLow, openingRange: [m.orLow, m.orHigh], dailyATR: m.atr, rsi5min: m.rsi5, last15minPct: m.m15Pct, last30minPct: m.m30Pct, volumePace: m.volumePace },
      circuit: v.circuit || null,
      deskLiveCall: { call: day.headline, state: day.state, side: day.side, score: day.score, factors: (day.factors || []).map((/** @type {{ name: string, pts: number, max: number, reading: string }} */ f) => ({ name: f.name, points: f.pts, of: f.max, reading: f.reading })), earlyWarnings: (day.early || []).map((/** @type {{ text: string }} */ e) => e.text), dailyTrend: day.withDaily, notes: day.notes || [] },
      deskArithmeticRead: { lean: pulse.lean, score: pulse.score, agreement: pulse.agreement, call: pulse.call, headline: pulse.headline, gates: pulse.gates, components: pulse.components.map((c) => ({ name: c.label, vote: c.vote, weight: c.weight, reading: c.why })), patterns: pulse.patterns, expected30MinWindow: pulse.window, plans: { long: { entry: pulse.plans.long.entry, stop: pulse.plans.long.stop, targets: pulse.plans.long.targets }, short: { entry: pulse.plans.short.entry, stop: pulse.plans.short.stop, targets: pulse.plans.short.targets } } },
      last12FiveMinuteBars: t5 && t5.available ? { columns: ["time", "open", "high", "low", "close", "volume", "vwap"], rows: /** @type {TapeOut} */ (t5.tape).bars.slice(-12).map((b) => [b.t, b.o, b.h, b.l, b.c, b.v, b.w]) } : null,
      last15OneMinuteBars: t1 && t1.available ? { columns: ["time", "open", "high", "low", "close", "volume"], rows: /** @type {TapeOut} */ (t1.tape).bars.slice(-15).map((b) => [b.t, b.o, b.h, b.l, b.c, b.v]) } : null,
      indianMarket: india,
      web: this._web(symbol),
      newsAndSocial: this._social(symbol),
      theTrader: traderView(you && { position: you.hasPosition ? { side: you.side, quantity: you.quantity, average: you.average, last: m.last, note: you.why } : null, cash: you.cash, sizing: you.sizing }),
      // the knowledge base's checks on this stock now (market/situation.js), with the rules behind them
      knowledge: KC.forVerdict(/** @type {Parameters<typeof KC.forVerdict>[0]} */ (/** @type {unknown} */ (v)), /** @type {Parameters<typeof KC.forVerdict>[1]} */ (india)),
      // the evidence desk's board (server/evidence.js): the order book price by price, open interest, the techniques with their records
      deskEvidenceNext15min: await this._deskEvidence(symbol),
    };
  }

  /** What the Social Media feed said about this stock in the last day, and the market's news mood (or null). */
  _social(/** @type {string} */ symbol) {
    const soc = this.ai.market && /** @type {{ social?: Social }} */ (/** @type {unknown} */ (this.ai.market)).social;
    if (!soc) return null;
    try {
      const st = soc.forSymbol(symbol);
      const sig = soc.signal();
      if (!st && !sig) return null;
      return {
        thisStock: st ? { mentions: st.mentions, tone: st.tone, sentiment: st.sentiment, highImpact: st.high, items: st.items.map((/** @type {any} */ x) => ({ at: x.at, source: x.source, title: x.title, summary: x.summary, impact: x.impact })) } : "no item about it in the last day",
        marketMood: sig ? { label: sig.mood.label, score: sig.mood.score, items: sig.items, brief: sig.brief ? sig.brief.headline : null } : null,
        note: "Headlines and posts as published; social posts are unverified.",
      };
    } catch (_) {
      return null;
    }
  }

  async _researchBrief(/** @type {string} */ symbol, /** @type {Det} */ out, /** @type {boolean} */ withAccount = true) {
    const you = await this._you(symbol, withAccount);
    const mk = this.ai.market;
    let edgeSummary = null;
    try {
      const e = /** @type {EdgeRead | null} */ (typeof mk.edge === "function" ? await mk.edge(symbol) : null);
      if (e && e.available) edgeSummary = { best: e.best, warning: e.warning, nextSessionAfterSimilarDays: e.kinds && e.kinds.swing ? e.kinds.swing.forward : null };
    } catch (_) {
      edgeSummary = null;
    }
    return {
      symbol,
      dataSheet: out.brief,
      researchDirection: out.direction,
      deskNextSessionOutlook: { asOf: out.asOf, lean: out.lean, score: out.score, agreement: out.agreement, call: out.call, headline: out.headline, gates: out.gates, components: out.components.map((c) => ({ name: c.label, vote: c.vote, weight: c.weight, reading: c.why })), expectedRange: out.range, gapHabit: out.gap, pivots: out.pivots, plans: { long: { entry: out.plans.long.entry, stop: out.plans.long.stop, targets: out.plans.long.targets }, short: { entry: out.plans.short.entry, stop: out.plans.short.stop, targets: out.plans.short.targets } }, scenarios: out.scenarios },
      measuredOdds: edgeSummary,
      web: this._web(symbol),
      newsAndSocial: this._social(symbol),
      theTrader: traderView(you && { position: you.position ? { ...you.position, last: out.last } : null, cash: you.funds ? you.funds.available : null }),
    };
  }

  /* ---------------------------------------------------------------------------------- jobs */

  _view(/** @type {Job} */ job) {
    const { _promise, ...rest } = job;
    void _promise;
    return rest;
  }

  job(/** @type {string} */ id) {
    const j = this.jobs.get(String(id || ""));
    if (!j) throw new AiError("No such AI run (it may have been cleared). Start it again.", "not_found", 404);
    return this._view(j);
  }

  /** The last finished AI run for a stock and kind, for the page to show on arrival. Costs nothing. */
  last(/** @type {string} */ kind, /** @type {string} */ symbol) {
    const all = this.ai.docs.read(LAST, {});
    return (all && all[`${kind}|${symbol}`]) || null;
  }

  /** Start an AI run for the stock that is open. One at a time per stock and kind. */
  start(/** @type {string} */ kind, /** @type {string} */ symbol, /** @type {{ engineOnly?: boolean, withAccount?: boolean }} */ { engineOnly = false, withAccount = true } = {}) {
    if (kind !== "live" && kind !== "research") throw new AiError("Unknown kind.", "invalid", 400);
    if (!SYMBOL_RE.test(symbol)) throw new AiError("That is not a valid symbol.", "invalid", 400);
    for (const j of this.jobs.values()) if (j.kind === kind && j.symbol === symbol && !j.finishedAt && (j.withAccount !== false) === Boolean(withAccount)) return this._view(j);
    if ([...this.jobs.values()].filter((j) => !j.finishedAt).length >= 4) throw new AiError("Four AI runs are already going. Wait for one to finish.", "busy", 429);
    /** @type {Job} */ const job = { id: crypto.randomBytes(6).toString("hex"), kind, symbol, startedAt: new Date(this.ai.now()).toISOString(), finishedAt: null, engineOnly: Boolean(engineOnly), withAccount: Boolean(withAccount), stage: "data", steps: [], analysts: [], det: null, result: null, error: "" };
    this.jobs.set(job.id, job);
    if (this.jobs.size > MAX_JOBS) for (const [id, j] of this.jobs) if (j.finishedAt && this.jobs.size > MAX_JOBS) this.jobs.delete(id);
    job._promise = this._run(job).catch((err) => {
      job.error = err && err.message ? err.message : "The run failed.";
      job.code = err && err.code ? err.code : "failed";
    }).finally(() => {
      job.finishedAt = new Date(this.ai.now()).toISOString();
      job.stage = job.error ? "failed" : "done";
    });
    return this._view(job);
  }

  _step(/** @type {Job} */ job, /** @type {string} */ id, /** @type {string} */ label, /** @type {string} */ status, /** @type {string} */ note = "") {
    const s = job.steps.find((x) => x.id === id);
    if (s) Object.assign(s, { status, note, label });
    else job.steps.push({ id, label, status, note });
    job.stage = id;
  }

  async _run(/** @type {Job} */ job) {
    const ai = this.ai;
    const { kind, symbol } = job;
    const live = kind === "live";

    /* 1. the desk's own arithmetic — the floor that needs no AI */
    this._step(job, "data", "The desk's own arithmetic read", "running");
    const det = live ? await this.pulse(symbol, { withAccount: job.withAccount !== false }) : await this.outlook(symbol);
    if (!det.available) {
      this._step(job, "data", "The desk's own arithmetic read", "failed", det.reason || "");
      throw new AiError(det.reason || "Not enough data.", "unavailable", 409);
    }
    job.det = live ? det : this._compactOutlook(det);
    this._step(job, "data", "The desk's own arithmetic read", "done", det.headline);

    const roster = this.roster();
    // a run for a list of stocks (the screener) is the desk's arithmetic only: no AI credits are spent
    if (job.engineOnly) {
      roster.lead = null;
      roster.analysts = [];
      roster.fallbacks = [];
    }
    const state = this._state();
    const today = istDate(ai.now());
    if (state.day.date !== today) state.day = { date: today, paid: 0 };
    /** @type {string[]} */ const notes = [];
    let analysts = roster.analysts.slice();
    if (!analysts.length) {
      const s = roster.settings;
      notes.push(job.engineOnly ? "A run for a list of stocks is the desk's own arithmetic: no AI credits are spent." : !s.usePaid ? "The AI analyst is switched off in the AI Engine settings: this run is the desk's own arithmetic." : "No AI key is saved, so this run is the desk's own arithmetic. Save the Anthropic key (Claude Sonnet 5.5 is the default model) on the AI page to bring the analyst in.");
    }

    /* 2. the paid lead's web research (news and world markets, kept 30 minutes) */
    const lead = roster.lead && analysts.some((a) => a.lead) ? roster.lead : null;
    /** @type {{ used: boolean, news?: News, world?: World }} */ const web = { used: false };
    if (lead && state.day.paid >= roster.settings.paidDailyCap) {
      notes.push(`The AI model has done its ${roster.settings.paidDailyCap} runs for today (a limit you can change): it sat this one out.`);
      analysts = analysts.filter((a) => !a.lead);
    } else if (lead && lead.search) {
      this._step(job, "web", `Web research by ${lead.name}`, "running");
      try {
        const spec = { providerId: lead.provider, apiKey: ai._key(lead.provider), model: lead.model, timeoutMs: 120000 };
        const lc = ai.engine ? ai.engine.client(spec) : makeClient({ ...spec, fetchImpl: ai.fetch });
        const via = { searcher: lc, shaper: lc };
        const [n, w] = await Promise.allSettled([ai.news(symbol, { via }), ai.worldBrief({ via })]);
        web.used = true;
        web.news = n.status === "fulfilled" ? { tone: n.value.tone, headline: n.value.headline, repeated: Boolean(n.value.repeated) } : { error: n.reason && n.reason.message };
        web.world = w.status === "fulfilled" ? { mood: w.value.mood, headline: w.value.headline, repeated: Boolean(w.value.repeated) } : { error: w.reason && w.reason.message };
        const bad = [n, w].filter((x) => x.status === "rejected").length;
        this._step(job, "web", `Web research by ${lead.name}`, bad === 2 ? "failed" : "done", bad === 2 ? "Both searches failed; carrying on without web context." : bad ? "One search failed; the other is used." : "News and world markets gathered (reused for 30 minutes).");
      } catch (err) {
        this._step(job, "web", `Web research by ${lead.name}`, "failed", err.message);
      }
    } else if (lead) {
      this._step(job, "web", `Web research by ${lead.name}`, "skipped", `${lead.company} has no web search in its API.`);
    }

    /* 3. every analyst, in parallel, on the identical brief */
    /** @type {Voted[]} */ let votes = [];
    let askedAt = /** @type {number | null} */ (null);
    if (analysts.length) {
      const brief = live ? await this._liveBrief(symbol, det) : await this._researchBrief(symbol, det, job.withAccount !== false);
      const user = `${live ? "Live" : "Next-session"} snapshot for ${symbol}:\n\n${JSON.stringify(markOutside(brief))}\n\n---\n\nGive your reading.`;
      const sent = G.contextOf(brief, { last: det.last, atr: live ? det.stats && det.stats.dailyAtr : det.range && det.range.atr, circuit: live ? det.circuit : null });
      askedAt = ai.now();
      const system = live ? LIVE_SYSTEM : RESEARCH_SYSTEM;
      const schema = live ? LIVE_SCHEMA : RESEARCH_SCHEMA;
      const sec = roster.settings.deadlineSec;
      this._step(job, "analysts", `${analysts.length} analyst${analysts.length === 1 ? "" : "s"} reading the same numbers`, "running");
      job.analysts = analysts.map((a) => ({ id: a.id, name: a.name, company: a.company, lead: true, status: "waiting" }));
      // the default model reads; when it fails, the fallback models are tried in turn (one at a time)
      const queue = [...analysts, ...(roster.fallbacks || [])];
      const i = 0;
      for (let k = 0; k < queue.length; k += 1) {
        const a = queue[k];
        job.analysts[i] = { ...job.analysts[i], id: a.id, name: a.name, company: a.company, status: "reading", ...(k ? { fallbackFrom: queue[0].name } : typeof ai.whoAnswered === "function" && ai.whoAnswered(a.provider) ? { fallbackFrom: ai.defaultModel().name } : {}) };
        const t0 = Date.now();
        try {
          const spec = { providerId: a.provider, apiKey: ai._key(a.provider), model: a.model, timeoutMs: sec * 1000, repair: false };
          // through the AI Engine: the owner's brains for AI Live / AI Research, and the shared lane
          const client = ai.engine ? ai.engine.client(spec) : ai.brains ? ai.brains.wrap(makeClient({ ...spec, fetchImpl: ai.fetch })) : makeClient({ ...spec, fetchImpl: ai.fetch });
          // 30 Dec 2026 (server/ai/grounded.js): its prices must be ones it was given and in order; asked once more with the reasons, then left out
          const { answer: r, problems } = await G.askTwice((more) => client.ask({ system, user: user + more, schema, maxTokens: 3500, effort: "low", ...(ai.engine ? { subject: { symbol, last: det.last, own: job.withAccount !== false } } : {}) }), (x) => voteProblems(x.data, sent));
          const v = { ...groundedVote(cleanVote(r.data), problems, sent), id: a.id, name: a.name, company: a.company, lead: true, usage: r.usage, cached: Boolean(r.cached), ms: Date.now() - t0 };
          votes.push(v);
          // each vote is an opinion of its own: followed after costs every evening (server/ai/opinions.js)
          const side = v.bias === "up" ? "long" : v.bias === "down" ? "short" : "avoid";
          if (!v.cached) tell(ai, { feature: `ensemble-${kind}`, by: a.id, symbol, price: det.last, side, minutes: live ? 30 : null, ...(side === "avoid" || !v[side].take ? {} : planOf(v[side])) });
          const track = trackOf(ai, `ensemble-${kind}`, a.id);
          job.analysts[i] = { ...job.analysts[i], status: "answered", bias: v.bias, confidence: v.confidence, summary: v.summary, reasons: v.reasons, risks: v.risks, change: v.change, low: v.low, high: v.high, long: v.long, short: v.short, ...(v.planNote ? { planNote: v.planNote } : {}), levels: v.levels, gap: v.gap, ms: v.ms, usage: v.usage, ...(track ? { track: track.text, helps: track.helps } : {}) };
          break;
        } catch (err) {
          job.analysts[i] = { ...job.analysts[i], status: "failed", error: err && err.message ? err.message : "failed", ms: Date.now() - t0 };
        }
      }
      const ok = votes.length;
      this._step(job, "analysts", `${analysts.length} analyst${analysts.length === 1 ? "" : "s"} reading the same numbers`, ok ? "done" : "failed", `${ok} answered${ok < analysts.length ? `, ${analysts.length - ok} did not` : ""}`);
      if (!ok) notes.push("Every analyst failed or timed out: this is the desk's own arithmetic read.");
      // a run counts against the daily limit only when the model was really paid (not a reused answer)
      if (votes.some((v) => v.lead && !v.cached)) state.day.paid += 1;
    }

    /* 4. the combination: arithmetic, with the same plan checks as every other plan */
    this._step(job, "combine", "Weighing everything together", "running");
    const weights = this._weights(state);
    const ctx = live
      ? { last: det.last, atr: det.stats ? det.stats.dailyAtr : null, circuit: det.circuit || null, session: det.session || null, checkPlan: this.checkPlan }
      : { last: det.last, atr: det.range ? det.range.atr : null, circuit: null, session: null, checkPlan: this.checkPlan };
    const late = live && votes.length ? await onArrival(ai, { symbol, askedAt: /** @type {number} */ (askedAt), last: det.last }) : null;
    const final = combine({ kind, det, votes, weights, ctx: { ...ctx, now: late ? late.last : null } });
    final.notes.unshift(...(late ? [late.note] : []), ...notes);
    const tokens = (/** @type {Vote[]} */ xs) => xs.reduce((s, v) => ({ inputTokens: s.inputTokens + ((v.usage && v.usage.inputTokens) || 0), outputTokens: s.outputTokens + ((v.usage && v.usage.outputTokens) || 0) }), { inputTokens: 0, outputTokens: 0 });
    const result = {
      id: job.id,
      kind,
      symbol,
      at: new Date(ai.now()).toISOString(),
      last: det.last,
      final,
      analysts: job.analysts,
      web,
      usage: { paid: tokens(votes) },
      disclaimer: "This is a summary of evidence — arithmetic and the AI model's reading of the same numbers — not a forecast and not advice. Agreement is not a probability of profit. No method wins every trade; keep the stop.",
    };
    job.result = result;
    this._step(job, "combine", "Weighing everything together", "done", final.headline);

    /* 5. keep it: the record scores it later against real prices */
    /** @type {Shape2} */ const pred = { id: job.id, kind, symbol, at: result.at, date: live ? istDate(ai.now()) : /** @type {string} */ (det.asOf), price: det.last, call: final.call, lean: final.lean, score: final.score, agreement: final.agreement, votes: { engine: det.lean === "up" ? "up" : det.lean === "down" ? "down" : "sideways", ...Object.fromEntries(votes.map((v) => [v.id, v.bias])) }, scored: null };
    /** @type {Record<string, string>} */ const names = { engine: "The desk's engine", ...Object.fromEntries(votes.map((v) => [v.id, `${v.name} (${v.company})`])) };
    pred.names = names;
    const fresh = this._state();
    fresh.day = state.day;
    fresh.preds = [...fresh.preds, pred].slice(-MAX_PREDS);
    this._save(fresh);
    const all = ai.docs.read(LAST, {});
    const keep = { ...(all && typeof all === "object" ? all : {}), [`${kind}|${symbol}`]: { ...result, withAccount: job.withAccount !== false } };
    const keys = Object.keys(keep);
    if (keys.length > 60) keys.slice(0, keys.length - 60).forEach((k) => delete keep[k]);
    ai.docs.write(LAST, keep);
    ai.log.log(`[ai] ensemble ${kind} ${symbol}: ${final.call} (${final.agreement === null ? "no AI" : `${final.agreement}% agree`}, ${votes.length}/${analysts.length} analysts, engine ${det.lean})`);
  }

  _compactOutlook(/** @type {Det} */ o) {
    const { brief, verdict, sheet: sh, ...rest } = o;
    void brief;
    void verdict;
    void sh;
    return rest;
  }

  /* --------------------------------------------------------------------------- scoring */

  /** The round-trip cost at a price, in %: the one the AI's other opinions are counted with. */
  _cost(/** @type {number} */ price) {
    return this.ai.opinions ? this.ai.opinions.cost(price) : costPct(price);
  }

  /** Calls whose time is over and whose result is not written yet. One older than ten days is left: its prices never came. */
  due() {
    const now = this.ai.now();
    const today = istDate(now);
    return this._state().preds.filter((/** @type {ReadPred} */ p) => {
      if (p.scored || !(now - Date.parse(p.at) < 10 * 86400000)) return false;
      if (p.kind === "live") return now >= Date.parse(p.at) + 30 * 60000;
      const next = nextTradingDay(p.date);
      return next < today || (next === today && now >= Date.parse(`${today}T15:45:00+05:30`));
    });
  }

  /** The evening duty: everything that is due, eight calls at a time. */
  async scoreAll() {
    let n = 0;
    for (let i = 0; i < 60; i += 1) {
      const k = await this.score();
      if (!k) break;
      n += k;
    }
    return n;
  }

  /**
   * Score what has come due against real prices: a live call 30 minutes after it was made, a
   * next-session call once that session has closed. Arithmetic only; at most eight per call.
   */
  score() {
    if (!this._scoring) this._scoring = this._score().finally(() => (this._scoring = null)); // two at once counted a call twice
    return this._scoring;
  }

  async _score() {
    const ai = this.ai;
    const market = ai.market;
    if (typeof market.mode === "function" && market.mode() !== "kite") return 0;
    const st = this._state();
    const now = ai.now();
    /** @type {{ id: string, at: string, out: Scored }[]} */ const found = [];
    for (const p of st.preds) {
      if (p.scored || found.length >= 8) continue;
      try {
        let move = null;
        let basis = "";
        if (p.kind === "live") {
          if (now < Date.parse(p.at) + 30 * 60000) continue;
          const bars = await market.intradayOn(p.symbol, p.date);
          const want = Date.parse(p.at) + 30 * 60000;
          const hit = bars.find((/** @type {Shape3} */ b) => {
            const s = barStart(b.t);
            return s !== null && s + 5 * 60000 >= want;
          });
          const px = hit ? hit.c : bars.length && istDate(now) > p.date ? bars[bars.length - 1].c : null;
          if (!num(px)) continue;
          move = ((px - p.price) / p.price) * 100;
          basis = `price ${r2(px)} thirty minutes later`;
        } else {
          const d = await market.daily(p.symbol);
          const i = d.candles.findIndex((/** @type {{ t: string }} */ c) => c.t > p.date);
          if (i < 1) continue;
          const next = d.candles[i];
          const base = d.candles[i - 1];
          // a session still being written is not an outcome yet
          if (next.t >= istDate(now) && typeof market._inProgress === "function" && market._inProgress(d)) continue;
          move = ((next.c - base.c) / base.c) * 100;
          basis = `${next.t} closed ${r2(next.c)} against ${r2(base.c)}`;
        }
        found.push({ id: p.id, at: p.at, out: { movePct: r2(move), basis, at: new Date(now).toISOString(), results: resultsOf(p, move, this._cost(p.price)) } });
      } catch (_) {
        /* scored next time */
      }
    }
    if (!found.length) return 0;
    // written into the record as it is now: a call made while the prices were being read stays in it
    const cur = this._state();
    for (const f of found) {
      const p = cur.preds.find((/** @type {Shape2} */ x) => x.id === f.id && x.at === f.at);
      if (!p || p.scored) continue;
      p.scored = f.out;
      book(cur.days, cur.names, p);
    }
    for (const d of Object.keys(cur.days).sort().slice(0, -KEEP_DAYS)) delete cur.days[d];
    this._save(cur);
    return found.length;
  }

  async record() {
    await this.score();
    return this._recordRows(this._state());
  }
}

// the owner's AI brains reach these instructions automatically (server/ai/brains.js)
require("./brains").register("ensemble-live", LIVE_SYSTEM, "AI Live analysts");
require("./brains").register("ensemble-research", RESEARCH_SYSTEM, "AI Research analysts");

module.exports = { Ensemble, combine, weigh, cleanVote, consensusPlan, sanePlan, judge, tallyOf, weightFromRecord, voteProblems, groundedVote, LIVE_SCHEMA, RESEARCH_SCHEMA, LIVE_SYSTEM, RESEARCH_SYSTEM };

// ---------------------------------------------------------------- shapes, for the type check only
/** A stock's measured odds, as kept by the market service. @typedef {{ available?: boolean, best?: unknown, warning?: unknown, kinds?: { swing?: { forward?: unknown } } }} EdgeRead */
/** @typedef {InstanceType<typeof import("./service").AiService>} AiService */
/** @typedef {import("../types/records").Stored} ReadPred */
/** @typedef {any} AskData */
/** @typedef {import("./client").Usage} UsageOfOut */
/** @typedef {import("./grounded").ContextOfOut} ContextOfOut */
/** @typedef {{ take: boolean, entry?: number | null, stop?: number | null, target?: number | null }} Shape */
/** @typedef {{ lean: string, confidence: number, gates: string[], last: number, window?: Window, plans: { long: Long, short: Long }, stats?: Stats, circuit?: null, session?: Session, range?: { low: number, high: number, atr: number }, available?: boolean, symbol?: string, at: string, call?: string, score: number, agreement?: number, headline: string, components: Component[], you?: Pulse | null, reason?: string, asOf?: string, gap?: unknown, pivots?: unknown, scenarios?: unknown, brief?: any, verdict?: unknown, sheet?: unknown, direction?: unknown, patterns?: { name: string, bias: string, note: string }[], rule?: string }} Det */
/** @typedef {{ low: number, high: number, minutes?: number, typicalMove?: number, basis?: string }} Window */
/** @typedef {{ side: string, entry: number | null, stop: number | null, targets: (number | null)[], target?: number, riskPerShare?: number | null, clipped?: string, riskPct?: number | null, rewardToRisk?: number | null, worth?: boolean, no?: string, basis?: string, matchesEngine?: boolean, engine?: null, source?: string, n?: number, checks?: { name: string, ok: boolean, detail: string }[], checkStatus?: string }} Long */
/** @typedef {{ dailyAtr: number, atr5?: number, m15Pct: number, m30Pct: number, rsi5: number, volumeSurge?: number, vsVwapPct: number }} Stats */
/** @typedef {{ ist: string, phase: string, label: string, open: boolean, entries: boolean, minutesToCutoff: number, minutesToSquareOff: number }} Session */
/** @typedef {{ id: string, label: string, weight: number, vote: number, why: string }} Component */
/** The account's cash and this stock's position, as the app reads them. @typedef {{ position?: (Held & { note?: string }) | null, funds?: { available?: number | null } | null }} Account */
/** What the pulse says about the account. @typedef {{ hasPosition?: boolean, side?: string, quantity?: number, average?: number, why?: string, cash?: number | null, sizing?: Sizing | null }} Pulse */
/** @typedef {{ riskPct: number, qty: number }} Sizing */
/** @typedef {{ position: (Held & { last?: number, note?: string }) | null, cash?: number | null, sizing?: Sizing | null }} You */
/** @typedef {{ id: string, name: string, bias?: string, confidence?: string, long?: Shape, short?: Shape, low?: number | null, high?: number | null, lead?: boolean, summary?: string, levels?: number[], reasons?: string[], risks?: string[], change?: string[], gap?: string | null, planNote?: string, company?: string, usage?: UsageOfOut, cached?: boolean, ms?: number, status?: string, track?: unknown, helps?: boolean | null, error?: string, fallbackFrom?: string }} Vote */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof cleanVote>>["long"]>} CleanVoteLong */
/** @typedef {NonNullable<ReturnType<typeof cleanVote>>} CleanVoteOut */
/** @typedef {{ side: string, entry: number | null, stop: number | null, targets: (number | null)[], source?: string, n?: number }} Plan */
/** @typedef {NonNullable<ReturnType<Ensemble["_weights"]>>} WeightsOut */
/** @typedef {{ last: number, atr: number | null, circuit: Circuit | null, session: Session | null, checkPlan?: (raw: Raw, ctx: Ctx) => CheckPlan, now?: number | null }} Ctx */
/** @typedef {{ upper: number | null, lower: number | null, toUpperPct?: number | null, toLowerPct?: number | null, positionPct?: number }} Circuit */
/** @typedef {{ horizon: string, action: string, entry_type: string, entry: number | null, stop: number | null, targets: (number | null)[], rationale: string, invalidation: string }} Raw */
/** @typedef {import("./service").Checked} CheckPlan */
/** @typedef {Record<string, Record<string, Record<string, number>>>} StateDays */
/** @typedef {{ id: string, kind: string, symbol: string, at: string, date: string, price: number, call: string, lean?: string, score?: number, agreement?: number | null, votes: Record<string, string>, scored: Scored | null, names?: Record<string, string> }} Shape2 */
/** @typedef {{ movePct: number, basis?: string, at: string, results: ResultsOfOut }} Scored */
/** @typedef {Record<string, string>} ResultsOfOut */
/** @typedef {NonNullable<ReturnType<Ensemble["_state"]>>} StateOut */
/** @typedef {{ id: string, kind: string, symbol: string, startedAt: string, finishedAt: string | null, engineOnly: boolean, withAccount: boolean, stage: string, steps: Step[], analysts: Vote[], det: Det | null, result: Result | null, error: string, _promise?: Promise<unknown>, code?: string }} Job */
/** @typedef {{ id: string, label: string, status: string, note: string }} Step */
/** @typedef {{ id: string, kind: string, symbol: string, at: string, last: number, final: Final, analysts: Vote[], web: { used: boolean, news?: News, world?: World }, usage: { paid: { inputTokens: number, outputTokens: number } }, disclaimer: string }} Result */
/** @typedef {{ mode: string, call: string, lean: string, score: number, agreement: number | null, confidence: number, shares: WeighShares, headline: string, gates: string[], dissent: unknown[], plans: Record<string, Long>, expected: { low: number | null, high: number | null, basis: string }, weights: { id: string, weight: number }[], notes: string[] }} Final */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof weigh>>["shares"]>} WeighShares */
/** @typedef {{ tone?: string, headline?: string, repeated?: boolean, error?: string }} News */
/** @typedef {{ mood?: string, headline?: string, repeated?: boolean, error?: string }} World */
/** @typedef {{ t: string, o?: number, h?: number, l?: number, c: number, v?: number, w?: number }} Shape3 */
/** @typedef {NonNullable<ReturnType<typeof side>>} SideOut */
/** @typedef {import("./private").Held} Held */
/** An analyst's cleaned answer. @typedef {Vote & { bias: string, long: Shape, short: Shape }} Voted */
/** @typedef {"long" | "short"} SideName */
/** @typedef {Record<string, number>} Weights */
/** @typedef {"right" | "wrong"} Outcome */
/** @typedef {{ right: number, wrong: number }} Tally */
/** The settings as saved. @typedef {{ usePaid?: boolean, paidDailyCap?: number | null, deadlineSec?: number }} Saved */
/** @typedef {ReturnType<AiService["modelChain"]>[number]} Model */
/** @typedef {{ available?: boolean, tide?: unknown, nifty?: unknown, vix?: unknown }} Context */
/** @typedef {import("../market/intraday").TapeOut} TapeOut */
/** @typedef {NonNullable<Awaited<ReturnType<AiService["market"]["verdict"]>>["day"]>} VerdictDay */
/** A live day that is available has these. @typedef {VerdictDay & { session: NonNullable<VerdictDay["session"]>, movement: NonNullable<VerdictDay["movement"]> }} LiveDay */
/** The Social Media feed, as read here. @typedef {{ forSymbol: (s: string) => { mentions: unknown, tone: unknown, sentiment: unknown, high: unknown, items: any[] } | null, signal: () => { mood: { label: unknown, score: unknown }, items: unknown, brief?: { headline: unknown } | null } | null }} Social */
