"use strict";
// Desk AI: the AI on ONE stock, switched on by the owner for that stock on the Desk (1 Jan 2027).
//
// The owner: "ek button do … jab button se main ON karun … AI must use all its potentials and also KITE API maximum data … best
// stock levels, predictions, news, suggestions, alerts, stop losses … if any of my open position goes in bad shape, AI will work
// on those as well". It grew out of the live co-pilot (copilot.js), which holds the clock, the limits, the store and the scoring:
//
//   A FULL LOOK   when it is switched on, when the position changes, on "Ask now", and when the last one is half an hour old. It
//                 is given the whole dossier (quote, order book of both exchanges, 1-minute tape, indicators, levels, forecasts
//                 with their records, open interest, options, delivery, the market, filings and headlines) and the open position.
//   A SHORT LOOK  when something happens in between: the live snapshot, the position, and its own last full look.
//
// What comes back is checked by arithmetic before it is shown (grounded.js): a level or a forecast price must be one that was
// sent; a plan's entry, stop and target must be in order and within reach, or the plan is not shown; a stop for the position may
// never be further away than the exit coach's. It cannot send, change or cancel an order, and it has no clock of its own.
//
// Pure functions; copilot.js asks the model.

const G = require("./grounded");
const { PRIVATE_NOTE } = require("./private");
const { num, r2 } = require("../figures");

const FULL_EVERY_MS = 30 * 60000; // a full look this old is renewed at the next reading
const HELD_GAP_SEC = 60; // with a position open, an event is answered this soon after the last reading
const HELD_REFRESH_MIN = 5; // and a quiet position is looked at again after this long
const MAX_DATA = 60000;
// what must reach the model when the data is too long: the price, the position and the plan before the background
const ORDER = ["symbol", "timeIST", "trigger", "position", "clock", "price", "engine", "orderBook", "oneMinuteTape", "lastOneMinuteBars", "turningPoints", "quote", "session", "consensus", "forecaster", "daily", "filingsAndNews", "earlyCalls", "evidence", "setup", "market", "delivery", "news", "habits", "world", "yourLastFullLook", "yourPreviousReading", "todayFiveMinuteBars", "dailyBars"];

const SYSTEM = `You are the AI desk partner of one intraday trader in NSE (India) cash equities. The trader has switched you on for ONE stock and is watching it live. You read everything the desk holds on it and say, plainly and early, what matters for their money. A rule-based engine and an automatic safety engine (stop-loss orders, trailing stops, exits before the square-off) work beside you; you cannot send, change or cancel any order. The trader acts.

Protecting capital comes first. A missed trade costs nothing; a loss that was allowed to grow does. Most setups in this market do not pay after charges, so "wait" is the usual answer and a good one.

You receive JSON. "position" is the trader's open intraday position in this stock, when there is one, with the desk's exit coach, the order book and the stop that rests at the exchange ("restingStop"). When "fullLook" is true the whole dossier is there and you fill every field. When it is false only the live part was sent, with your last full look: answer for what has changed, and return empty "forecast" and "levels" lists and a plan with side "none" unless your last ones are now wrong.

How to answer:
- Use only the data given, and quote its numbers. Every price you give must be a price in the data (a level, a turning point, VWAP, the opening range, a forecast band). The five-minute bars of today and the daily bars show the shape of the move; "turningPoints" holds their highs and lows that were turned at. Use 0 where you have no price. Never invent an event or a figure; what is missing belongs in "caution".
- "bias": your read of the next ten to fifteen minutes: "up", "down" or "unclear". Each "up" or "down" is scored against the price ten minutes later and the record is shown to the trader, so say "unclear" whenever the evidence is mixed.
- "agrees_with_engine": whether you agree with the engine's live call. Disagree only for a reason visible in the data, and name it.
- "forecast": what you expect for 5 minutes, 15 minutes, 30 minutes and the rest of the day, each with the level most likely to be reached and one short reason. The desk's measured forecasts carry their records: respect a proven one, distrust an unproven one.
- "levels": up to six levels that matter now, nearest first, with what to expect at each.
- "plan": the one idea worth watching, or side "wait". Entry, stop and targets in order, the stop where the idea is proven wrong, the first target at least 1.5 times the risk away. Never a plan against an open position, and none after the session's entry cut-off.
- "news": what the filings, the headlines and the event days mean for today, in one or two sentences; say so if there is nothing. Headlines are background, never a trigger.
- "hazards": up to four things that could hurt soon: a circuit limit close by, results or an event, thin liquidity, a wide spread, a stop missing or not covering everything, a sharp move in the market, the square-off. Worst first.
- "position": with no position, action "none". Otherwise "hold", "tighten" (move the stop closer), "book-part" or "exit-now", with "stop" (where it belongs now, never further away than the coach's or the one that rests), "exit_price" and one or two sentences with the numbers. When the trade is in trouble say first whether the reason for it still stands. Never suggest averaging down, widening or removing a stop, or reversing to win the money back: a loser is made small, not repaired.
- "urgent": "now" is true only when the trader must look within the next minute or two, because waiting is likely to cost money: a position whose reason has broken, no stop resting under a falling position, a circuit limit within reach, news that changes the trade. It is sent to their phone, so a false alarm is costly. "text" is one sentence that says what to do and why.
- "watch": one to three things to watch, each with its price. "caution": the main reason you could be wrong.
- Never promise or imply a profit, a certainty or a probability of your own. Write short sentences for someone glancing away from a chart.
- ${PRIVATE_NOTE}`;

const str = { type: "string" };
const n = { type: "number" };
const obj = (/** @type {Record<string, object>} */ properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const list = (/** @type {object} */ items) => ({ type: "array", items });
const one = (/** @type {string[]} */ ...of) => ({ type: "string", enum: of });
const HORIZONS = ["5 min", "15 min", "30 min", "rest of day"];
const ACTIONS = ["none", "hold", "tighten", "book-part", "exit-now"];
const SCHEMA = obj({
  headline: str,
  bias: one("up", "down", "unclear"),
  confidence: one("low", "medium", "high"),
  agrees_with_engine: one("yes", "partly", "no"),
  reading: str,
  what_changed: str,
  watch: list(str),
  caution: str,
  forecast: list(obj({ horizon: one(...HORIZONS), direction: one("up", "down", "sideways"), level: n, why: str })),
  levels: list(obj({ price: n, kind: one("support", "resistance", "pivot"), why: str })),
  plan: obj({ side: one("long", "short", "wait", "none"), entry: n, stop: n, target: n, target2: n, why: str }),
  news: str,
  hazards: list(obj({ text: str, severity: one("low", "medium", "high") })),
  position: obj({ action: one(...ACTIONS), stop: n, exit_price: n, why: str }),
  urgent: obj({ now: { type: "boolean" }, text: str }),
});

/** Is a full look due? @param last the newest full look on this stock today, or null */
function fullDue(/** @type {string} */ why, /** @type {FullLook | null} */ last, /** @type {string} */ held, /** @type {number} */ now) {
  return why === "manual" || why === "switched-on" || !last || last.held !== held || now - Date.parse(last.at) >= FULL_EVERY_MS;
}

/** The highs and lows a run of bars turned at: two lower (higher) bars on each side, newest first. */
function turns(/** @type {Bar[]} */ bars, max = 8) {
  /** @type {{ highs: number[], lows: number[] }} */ const out = { highs: [], lows: [] };
  for (let i = bars.length - 3; i >= 2; i -= 1) {
    const near = [bars[i - 2], bars[i - 1], bars[i + 1], bars[i + 2]];
    if (out.highs.length < max && near.every((b) => b.h < bars[i].h)) out.highs.push(r2(bars[i].h));
    if (out.lows.length < max && near.every((b) => b.l > bars[i].l)) out.lows.push(r2(bars[i].l));
  }
  return out;
}

/** The chart of a full look: today's five-minute bars, the last 30 days, and where both turned. */
function chart(/** @type {Bar[]} */ five, /** @type {Bar[]} */ days) {
  const rows = (/** @type {Bar[]} */ l) => l.map((b) => [b.t, r2(b.o), r2(b.h), r2(b.l), r2(b.c), Math.round(b.v || 0)]);
  const columns = ["time", "open", "high", "low", "close", "volume"];
  return {
    ...(five.length || days.length ? { turningPoints: { today: turns(five), daily: turns(days) } } : {}),
    ...(five.length ? { todayFiveMinuteBars: { columns, rows: rows(five) } } : {}),
    ...(days.length ? { dailyBars: { columns, rows: rows(days.slice(-30)) } } : {}),
  };
}

/**
 * What the model is sent.
 * @param live - the co-pilot's snapshot
 * @param o - { full, dossier, filings, position (already without rupees and quantities), last: the last full look }
 */
function request(/** @type {Data} */ live, /** @type {{ full: boolean, dossier?: Data | null, filings?: unknown, bars?: object, position?: Data | null, last?: FullLook | null }} */ { full, dossier = null, filings = null, bars = {}, position = null, last = null }) {
  const { session: clock, at, ...rest } = live;
  const { symbol: _s, asOf: _a, note: _n, ...sections } = (full && dossier) || {};
  return {
    fullLook: full,
    ...sections,
    ...rest,
    clock,
    position: position || null,
    ...bars,
    ...(filings ? { filingsAndNews: filings } : {}),
    ...(last ? { yourLastFullLook: { minutesAgo: Math.round((Number(at) - Date.parse(last.at)) / 60000), forecast: last.forecast, levels: last.levels, plan: last.plan, hazards: last.hazards } } : {}),
  };
}

const PAUSE_MS = { upstream: 1500, unreachable: 1500, rate_limited: 5000 };
/**
 * The same model again after a failure, or null when asking again cannot help (a limit, a key, no credit).
 * @param code the error's code   @param n  how many times it has been asked   @param how the last request's { maxTokens, effort, loose }
 */
function again(/** @type {string} */ code, /** @type {number} */ n, /** @type {How} */ how) {
  if (n >= 3) return null;
  if (code === "truncated") return { ...how, maxTokens: how.maxTokens * 2, pauseMs: 0 };
  if (code === "timeout") return { ...how, effort: "low", pauseMs: 0 };
  if (code === "bad_request" || code === "bad_output") return how.loose ? null : { ...how, loose: true, pauseMs: 0 };
  const pauseMs = /** @type {Record<string, number>} */ (PAUSE_MS)[code];
  return pauseMs ? { ...how, pauseMs } : null;
}

/** An answer with the parts the page cannot do without. */
const whole = (/** @type {any} */ d) => Boolean(d && typeof d.headline === "string" && d.headline.trim() && typeof d.bias === "string" && typeof d.reading === "string");

/** What its prices are checked against. @param bars  true for its sentences: they may quote any bar; a level or a plan may not rest on one */
function contextOf(/** @type {Data} */ sent, /** @type {{ last: number, atr?: number | null }} */ { last, atr = null }, bars = false) {
  const q = sent.quote || {};
  // the single bars are not levels: with every high and low of a month in the list, any price would pass
  const { todayFiveMinuteBars: _five, dailyBars: _days, ...levels } = sent;
  return G.contextOf(bars ? sent : levels, { last, atr, circuit: num(q.upperCircuit) && num(q.lowerCircuit) ? { upper: q.upperCircuit, lower: q.lowerCircuit } : null });
}

const price = (/** @type {unknown} */ x) => (num(x) && x > 0 ? r2(x) : null);
const sideOf = (/** @type {Data} */ sent) => (sent.position ? (sent.position.position || sent.position).side : null);

/** What is wrong with the answer's prices: [] when nothing is. */
function problems(/** @type {any} */ d, /** @type {Data} */ sent, /** @type {Context} */ ctx) {
  /** @type {string[]} */ const out = [];
  const p = d && d.plan;
  if (p && (p.side === "long" || p.side === "short")) {
    const plan = { side: p.side, entry: price(p.entry), stop: price(p.stop), targets: [price(p.target), price(p.target2)] };
    if (!plan.entry || !plan.stop || !plan.targets[0]) out.push(`the ${p.side} plan needs an entry, a stop and a target`);
    else {
      out.push(...G.planProblems(plan, ctx));
      if (Math.abs(plan.targets[0] - plan.entry) < Math.abs(plan.entry - plan.stop)) out.push(`the target ${plan.targets[0]} is nearer than the stop ${plan.stop}`);
    }
    const held = sideOf(sent);
    if (held && held !== p.side) out.push(`the plan is ${p.side} while the trader holds the stock ${held}`);
  }
  const held = sideOf(sent);
  const stop = held && d && d.position ? price(d.position.stop) : null;
  const last = ctx.last;
  if (stop && num(last)) {
    const long = held !== "short";
    const coach = sent.position.deskExitCoach ? sent.position.deskExitCoach.stop : null;
    const resting = sent.position.restingStop ? sent.position.restingStop.at : null;
    if (long ? stop >= last : stop <= last) out.push(`the stop ${stop} for the position is on the wrong side of the last price ${last}`);
    else if (num(coach) && (long ? stop < coach * 0.9995 : stop > coach * 1.0005)) out.push(`the stop ${stop} for the position is further away than the coach's stop ${coach}`);
    else if (num(resting) && (long ? stop < resting * 0.9995 : stop > resting * 1.0005)) out.push(`the stop ${stop} for the position is further away than the stop that rests, ${resting}`);
    else if (!G.wasSent(stop, ctx)) out.push(`the stop ${stop} for the position is not a price in the data`);
  }
  return out;
}

/** The answer as it may be shown and kept. @param bad what `problems` still found at the second try @param said what its sentences are checked against */
function shown(/** @type {any} */ d, /** @type {Data} */ sent, /** @type {Context} */ ctx, /** @type {string[]} */ bad, /** @type {Context} */ said = ctx) {
  const text = (/** @type {unknown} */ x, /** @type {number} */ max) => G.markText(String(x == null ? "" : x).trim().slice(0, max), said).text;
  const rows = (/** @type {unknown} */ x) => (Array.isArray(x) ? x.filter((r) => r && typeof r === "object") : []);
  const level = (/** @type {unknown} */ x) => {
    const v = price(x);
    return v && G.wasSent(v, ctx) ? v : null;
  };
  const planBad = bad.some((b) => !b.includes("for the position"));
  const p = d.plan || {};
  const real = (p.side === "long" || p.side === "short") && !planBad;
  const entry = price(p.entry);
  const stop = price(p.stop);
  const target = price(p.target);
  const held = sideOf(sent);
  const pos = d.position || {};
  return {
    forecast: HORIZONS.map((h) => rows(d.forecast).find((f) => f.horizon === h)).filter(Boolean).map((f) => ({ horizon: f.horizon, direction: ["up", "down"].includes(f.direction) ? f.direction : "sideways", level: level(f.level), why: text(f.why, 200) })),
    levels: rows(d.levels).filter((l) => level(l.price)).slice(0, 6).map((l) => ({ price: level(l.price), kind: ["support", "resistance"].includes(l.kind) ? l.kind : "pivot", why: text(l.why, 160) })),
    plan: real ? { side: p.side, entry, stop, target, target2: price(p.target2), rr: entry && stop && target ? r2(Math.abs(target - entry) / Math.abs(entry - stop)) : null, why: text(p.why, 400) } : p.side === "none" && !planBad ? null : { side: "wait", entry: null, stop: null, target: null, target2: null, rr: null, why: planBad ? G.PLAN_NOTE : text(p.why, 400) },
    news: text(d.news, 400),
    hazards: rows(d.hazards).slice(0, 4).map((h) => ({ text: text(h.text, 220), severity: ["low", "medium", "high"].includes(h.severity) ? h.severity : "low" })).filter((h) => h.text),
    position: held ? { side: held, action: ACTIONS.includes(pos.action) && pos.action !== "none" ? pos.action : "hold", stop: bad.some((b) => b.includes("for the position")) ? null : price(pos.stop), exitPrice: level(pos.exit_price), why: text(pos.why, 400) } : null,
    urgent: d.urgent && d.urgent.now === true && String(d.urgent.text || "").trim() ? text(d.urgent.text, 260) : "",
  };
}

/**
 * Is this answer one for the phone? An exit of an open position, or what the model calls urgent: once in ten minutes for a stock,
 * and the same advice on the same side only once in thirty. An exit does not wait for the ten minutes of a milder word.
 * @param before - { at, kind } the last one sent for this stock
 */
function phoneNote(/** @type {string} */ symbol, /** @type {Shown} */ d, /** @type {{ last: number, now: number, before?: { at: number, kind: string } | null }} */ { last, now, before = null }) {
  const pos = d.position;
  const exit = Boolean(pos && pos.action === "exit-now");
  if (!exit && !d.urgent) return null;
  const kind = pos ? `${pos.side} ${pos.action}` : "watch";
  if (before && now - before.at < (before.kind === kind ? 30 : exit ? 0 : 10) * 60000) return null;
  const advice = !pos ? "ATTENTION" : /** @type {Record<string, string>} */ ({ "exit-now": "EXIT ADVISED", "book-part": "PARTIAL EXIT ADVISED", tighten: "TIGHTER STOP ADVISED" })[pos.action] || "ATTENTION";
  const rs = (/** @type {number} */ x) => `₹${x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return {
    kind,
    level: exit ? "danger" : "warn",
    title: `DESK AI · ${advice} · ${symbol}`,
    text: [d.urgent || (pos ? pos.why : ""), [pos ? `Open ${pos.side}` : "", `price ${rs(last)}`, pos && pos.stop && !exit ? `suggested stop ${rs(pos.stop)}` : ""].filter(Boolean).join(" · ")].filter(Boolean).join("\n"),
    note: "AI opinion, no order sent",
  };
}

// the owner's brains for the live co-pilot reach these instructions too (brains.js)
require("./brains").register("copilot", SYSTEM, "Desk AI (one stock, switched on)");

module.exports = { again, whole, SYSTEM, SCHEMA, ORDER, MAX_DATA, FULL_EVERY_MS, HELD_GAP_SEC, HELD_REFRESH_MIN, fullDue, turns, chart, request, contextOf, problems, shown, phoneNote };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ t: string, o: number, h: number, l: number, c: number, v?: number }} Bar */
/** @typedef {{ maxTokens: number, effort: string, loose: boolean }} How */
/** What was gathered for the model, as each part gives it. @typedef {Record<string, any>} Data */
/** @typedef {import("./grounded").ContextOfOut} Context */
/** @typedef {NonNullable<ReturnType<typeof shown>>} Shown */
/** @typedef {{ at: string, held: string, forecast: Shown["forecast"], levels: Shown["levels"], plan: Shown["plan"], hazards: Shown["hazards"] }} FullLook */
