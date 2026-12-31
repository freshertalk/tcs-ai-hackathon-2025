"use strict";
// One clear picture of a stock (29 December 2026) — docs/architecture/48-one-clear-picture.md. The owner: "if I open any stock in the Desk,
// I should get a clear picture". What the Desk already knows, said once and in the order a day trader asks it:
//
//   SAY       what to do now, in a sentence or two
//   SIGNS     which way each reading points: week, day, 5 minutes, VWAP, opening range, market; and the day's volume
//   BOTH      the buy AND the sell at any moment: where in, where out if wrong, two targets, and how often each comes before the stop
//   LIKELY    how low and how high the rest of today usually goes; each end is passed about one time in ten
//   CHANCE    on every level of the ladder: how often a level that far is reached before the close
//
// The chances are of a trade with no edge (market/race.js, market/wall.js). Checked on 415,000 levels, 100 stocks, 60 sessions: right within
// 4 points for pivots, averages, yesterday's and today's highs and lows alike. And no kind of level turned the price more often (46 to 50 in
// 100) than a price drawn at random (49): a level is a place to decide at, not a wall.
// Pure: no clock, no network, no record, no order.

const WALL = require("./wall");
const PLAN = require("./planner");
const RACE = require("./race");
const { onBand } = require("./ticks");
const { BUILT_IN } = require("./callproof");
const { standing } = require("./standing");

const { num, round2: r2 } = require("../figures");
const fx = (/** @type {number} */ x) => `₹${x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const TENTH = 0.952; // of one side's usual reach: a level that far is reached 10 times in 100 (wall.js TOUCH)

/** Which way each reading points: 1 up, -1 down, 0 neither, null not a direction. */
function signsOf(/** @type {{ frames?: FrameOut[], day: Day | null }} */ { frames = [], day }) {
  /** @type {({ name: string, dir: number | null, text: string })[]} */ const out = [];
  const add = (/** @type {string} */ name, /** @type {number | null} */ dir, /** @type {string} */ text) => out.push({ name, dir, text });
  /** @type {Record<string, string>} */ const NAMES = { Weekly: "Week", Daily: "Day", "Intraday (5 min)": "5 minutes" };
  for (const f of frames || []) if (f && NAMES[f.name]) add(NAMES[f.name], f.dir === "up" ? 1 : f.dir === "down" ? -1 : 0, f.dir === "up" ? "up" : f.dir === "down" ? "down" : "sideways");
  const m = (day && day.available && day.movement) || null;
  if (!m) return out;
  if (num(m.vsVwapPct)) add("VWAP", Math.abs(m.vsVwapPct) < 0.05 ? 0 : Math.sign(m.vsVwapPct), `${Math.abs(m.vsVwapPct).toFixed(2)}% ${m.vsVwapPct >= 0 ? "above" : "below"}`);
  if (m.orSet && num(m.orHigh) && num(m.orLow)) add("Opening range", m.last > m.orHigh ? 1 : m.last < m.orLow ? -1 : 0, m.last > m.orHigh ? "above it" : m.last < m.orLow ? "below it" : "inside it");
  if (num(day.marketAdj)) add("Market", Math.abs(day.marketAdj) < 2 ? 0 : Math.sign(day.marketAdj), Math.abs(day.marketAdj) < 2 ? "no help either way" : day.marketAdj > 0 ? "helps buyers" : "helps sellers");
  if (num(m.volumePace)) add("Volume", null, `${m.volumePace.toFixed(1)}× the usual by now`);
  return out;
}

/** One side: its plan as it stands, whether or not it is the call's side. */
function sideOf(/** @type {string} */ side, /** @type {SideOfArgs} */ { day, next, last, reach, near, table, atr, min }) {
  const long = side === "long";
  const live = Boolean(day && day.available);
  const p = live && day.plan && day.plan.side === side ? day.plan : null;
  const n = next && next[side];
  /** @type {number | null} */ let entry = null;
  /** @type {number | null} */ let stop = null;
  let how = "";
  let state = "waits";
  if (p) {
    entry = p.entry;
    stop = p.stop;
    how = p.entryNote || "";
    if (day.state === side) state = "in play";
  } else if (n && num(n.entry) && num(n.stop)) {
    entry = live && day.triggers && num(day.triggers[side]) ? day.triggers[side] : n.entry;
    stop = onBand(entry + (n.stop - n.entry));
    how = `after a 5-minute close ${long ? "above" : "below"} it`;
    // already past its trigger, and the desk's call still does not agree: buying here would be chasing
    if (live && num(last) && (long ? last > entry : last < entry)) state = "past";
  }
  const risk = num(entry) && num(stop) ? (long ? entry - stop : stop - entry) : null;
  if (!(risk > 0)) return null;
  // the targets are the call's own, or the same rule's for the side that waits (market/planner.js); with too little of the day left there
  // is no price to offer at all (30 Dec 2026)
  const own = p && Array.isArray(p.targets) ? p.targets.map((/** @type {{ label: string, price: number, rr?: number }} */ t) => t.price).filter(num) : [];
  const plan = own.length ? null : PLAN.planOf({ side, entry, stop, atr: atr > 0 ? atr : 2 * risk, min: live && num(min) ? Math.max(min, PLAN.NEXT) : PLAN.NEXT, reach: live ? reach : null });
  if (plan && !plan.ok) return null;
  if (plan) stop = plan.stop;
  const at = (/** @type {number} */ price) => {
    const o = live && reach > 0 ? RACE.odds({ entry, stop, target: price }, reach, table) : null;
    return { price, first: o ? o.target : null, stop: o ? o.stop : null };
  };
  const targets = (plan ? plan.targets : own).slice(0, 2).map(at);
  if (!targets.length) return null;
  return { side, state, entry, how, stop, riskPct: r2((Math.abs(entry - stop) / entry) * 100), chance: state === "waits" && live ? WALL.touchPct(last, entry, near) : null, targets };
}

// what is said while the market trades and there is no live reading (29 Dec 2026: it said "Market closed. For the next session …")
/** @type {Record<string, string>} */ const BLIND = {
  opening: "The market has just opened. No trade yet: the opening range is set at 9:30 AM.",
  other: "No live reading right now, so no trade from here. The market is open: this fills in by itself when Zerodha answers.",
};

function sayOf(/** @type {SayOfArgs} */ { day, buy, sell, signs, blind, shut, next, opensToday, stand }) {
  const up = signs.filter((s) => s.dir === 1).length;
  const down = signs.filter((s) => s.dir === -1).length;
  const all = signs.filter((s) => s.dir !== null).length;
  const lean = all && (up === all || down === all) ? `All ${all} readings point ${up ? "up" : "down"}` : `Of ${all} readings ${up} point${up === 1 ? "s" : ""} up and ${down} down`;
  const pair = [buy && `a buy above ${fx(buy.entry)}`, sell && `a sell below ${fx(sell.entry)}`].filter(Boolean).join(" or ");
  if (blind) return BLIND[blind] || BLIND.other;
  // 29 Dec 2026: on the morning of a trading day the session ahead is today's, and it has an hour: it said "Market closed. For the next session"
  // and the two prices shown with the market shut are the last session's high and low: the live call takes the opening range's from 9:30 AM
  if ((!day || !day.available) && opensToday) return pair ? `The market opens at 9:15 AM. From the last session's high and low: ${pair}. Today's own prices are set at 9:30 AM; no entry before then.` : "The market opens at 9:15 AM. Today's prices are set from 9:30 AM.";
  if (!day || !day.available) return pair ? `Market closed. From the last session's high and low: ${pair}. The next session sets its own prices at 9:30 AM.` : "The session is over. The next one sets new prices from 9:30 AM.";
  /** @type {Partial<NonNullable<typeof day.session>>} */ const s = day.session || {};
  // after 2:45 PM nothing new is started: no entry prices are offered, so none are drawn (it said "the prices below are for managing what is open")
  if (shut) {
    const at = s.squareOffClock ? ` at ${s.squareOffClock}` : "";
    return s.phase === "squareoff"
      ? `${lean}. No new intraday trade: the broker is closing intraday positions${s.squareOffClock ? ` from ${s.squareOffClock}` : ""}. Be flat.`
      : `${lean}. No new intraday trade now: after 2:45 PM there is too little time before the broker squares off${at}. If you hold a position, keep to its stop.`;
  }
  if (day.triggers && day.triggers.rangeSet === false && !s.entries) return `${lean}. No trade yet: the opening range is set at 9:30 AM.`;
  if (!s.entries) return `${lean}. No new intraday trade at this time: the prices below are for managing what is open.`;
  const on = day.state === "long" ? buy : day.state === "short" ? sell : null;
  if (on && on.state === "in play") {
    const long = on.side === "long";
    // 30 Dec 2026: it said "in play" whatever such calls had been worth; the record decides (market/standing.js). Its figures and the
    // targets' odds stand under this sentence, once: said here as well, the sentence was eight lines on a phone
    if (!stand.act) return `${lean}. The ${long ? "buy" : "sell"} side has triggered near ${fx(on.entry)}. Watch only: such calls ${stand.proof === "losing" ? "have lost money" : "are not proven to pay"} after charges. Wrong ${long ? "below" : "above"} ${fx(on.stop)}.`;
    return `${lean}. The ${long ? "buy" : "sell"} is in play near ${fx(on.entry)}: wrong ${long ? "below" : "above"} ${fx(on.stop)}.`;
  }
  const wait = day.plan && day.plan.side === "long" ? buy : day.plan && day.plan.side === "short" ? sell : null;
  if (wait) return `${lean}. Wait: ${wait.side === "long" ? "buy" : "sell"} at ${fx(wait.entry)} ${wait.how}${num(wait.chance) ? `, reached about ${wait.chance} times in 100 from here` : ""}. No trade before that.`;
  if (!pair) return `${lean}. No new trade today: even a strong run from here would earn less than 1.5 times what it risks.`;
  return `${lean}. No trade now${pair ? `: the next one is ${pair}, on a 5-minute close` : ""}.`;
}

/**
 * @param day    the live call (market/intraday.js), with `reach` (one side's usual further move from now, in logs)
 * @param next   the day plan of both sides ({ long, short, forSession }), from the verdict
 * @param ladder the verdict's rungs; returned with `chance` on each while the market is open
 * @param trust  what the live call has been worth (market/callproof.js trustOf)
 * @param trading true while the exchange trades (a trading day, 9:15 AM to 3:30 PM); a missing live call is then not "closed"
 * @param atr the stock's daily range, ₹  @param min the minute of the day
 * @param opensToday true on a trading day before 9:15 AM: the session ahead is today's
 * Returns { say, signs, buy, sell, likely, trust, ladder }
 */
function pictureOf(/** @type {PictureOfArgs} */ { day = null, next = null, frames = [], ladder = [], last = null, table = RACE.TABLE, trust = BUILT_IN, trading = false, opensToday = false, atr = null, min = null } = {}) {
  const live = Boolean(day && day.available);
  const reach = live && num(day.reach) && day.reach > 0 ? day.reach : null;
  const near = reach && num(day.touchReach) && day.touchReach > 0 ? day.touchReach : reach; // for the chance of a touch
  const signs = signsOf({ frames, day });
  const o = { day, next, last, reach, near, table, atr, min };
  const blind = !live && trading ? (day && day.session && day.session.phase) || "other" : null;
  const over = blind || (!live && (!next || next.forSession === "today")); // today's prices say nothing once the session is over
  const shut = live && Boolean(day.session) && (day.session.phase === "late" || day.session.phase === "squareoff");
  // 9:15 to 9:30 AM: the range the two prices come from is still forming, so they would move under the reader
  const forming = live && Boolean(day.triggers) && day.triggers.rangeSet === false && !day.session?.entries;
  const buy = over || shut || forming ? null : sideOf("long", o);
  const sell = over || shut || forming ? null : sideOf("short", o);
  const m = (live && day.movement) || {};
  const likely =
    reach && num(last) ? { low: r2(Math.min(num(m.dayLow) ? m.dayLow : last, last * Math.exp(-TENTH * near))), high: r2(Math.max(num(m.dayHigh) ? m.dayHigh : last, last * Math.exp(TENTH * near))) } : null;
  const stand = standing(trust);
  return { say: sayOf({ day, buy, sell, signs, blind, shut, next, opensToday, stand }), signs, buy, sell, likely, trust: { ...trust, proof: stand.proof, act: stand.act }, ladder: reach ? ladder.map((r) => (r.kind === "price" ? r : { ...r, chance: WALL.touchPct(last, r.price, near) })) : ladder };
}

/**
 * The derivatives' side of it, for a stock in the F&O list: what the future's open interest did today, and the strikes with the most calls
 * and puts open. Shown as facts, not as votes: whether they lean the price is measured on its own (oistudy.js).
 * @param v a verdict with its picture  @param chain market/options.js buildOptionChain  @returns v, or a copy with them on it
 * @returns {WithOptionsResult}
 */
function withOptions(/** @type {VerdictOut} */ v, /** @type {Chain} */ chain) {
  if (!v || !v.picture || !chain || !chain.available) return v;
  const signs = [...v.picture.signs];
  const f = chain.future;
  if (f && f.buildup) signs.push({ name: "Futures", dir: null, text: `${f.buildup} (price ${f.changePct >= 0 ? "up" : "down"}, open interest ${f.oiChange >= 0 ? "up" : "down"})` });
  const { support, resistance, pcr } = chain;
  const walls = [support && `most puts at ₹${support.strike}`, resistance && `most calls at ₹${resistance.strike}`].filter(Boolean).join(", ");
  if (walls) signs.push({ name: "Options", dir: null, text: `${walls}${num(pcr) ? `, put-call ratio ${pcr}` : ""}` });
  const reach = v.day && v.day.available && num(v.day.reach) ? v.day.touchReach || v.day.reach : null;
  const rung = (/** @type {string} */ label, /** @type {{ strike: number }} */ w) => w && w.strike > 0 && { label, price: w.strike, kind: "options", awayPct: num(v.last) && v.last > 0 ? r2((w.strike / v.last - 1) * 100) : null, ...(reach ? { chance: WALL.touchPct(v.last, w.strike, reach) } : {}) };
  const ladder = [...(v.ladder || []), rung("Most calls open", resistance), rung("Most puts open", support)].filter(Boolean).sort((x, y) => y.price - x.price || (x.kind === "price" ? -1 : 1));
  return { ...v, picture: { ...v.picture, signs }, ladder };
}

module.exports = { pictureOf, withOptions };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./intraday").FastReadOut} FastReadOut */
/** @typedef {import("./intraday").SessionAtOut} SessionAtOut */
/** @typedef {import("./intraday").TapeOut} TapeOut */
/** @typedef {import("./service").VerdictOut} VerdictOut */
/** @typedef {import("./standing").StandingOut} StandingOut */
/** @typedef {import("./standing").WithStandingOut} WithStandingOut */
/** @typedef {import("./verdict").FrameOut} FrameOut */
/** @typedef {import("./verdict").VerdictCircuit} VerdictCircuit */
/** @typedef {import("./verdict").VerdictIntraday} VerdictIntraday */
/** @typedef {import("./verdict").VerdictMovement} VerdictMovement */
/** @typedef {import("./verdict").VerdictSwing} VerdictSwing */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof pictureOf>>["ladder"]>[number]} PictureOfLadderRow */
/** @typedef {{ available: boolean, session: SessionAtOut | null, state?: string, side?: string, headline?: string, detail?: string, score?: number, tapeScore?: number, marketAdj?: number, marketFactors?: MarketFactor[], threshold?: number, bias?: string, withDaily?: string, factors?: MarketFactor[], early?: { id: string, against: string, text: string }[], weakening?: boolean, tapeSpeed?: null, fast?: FastReadOut | null, plan?: Plan | null, triggers: Triggers, movement?: Movement, notes?: string[], stand?: StandingOut, reach?: number, touchReach?: number, reason?: string }} Day */
/** @typedef {{ name: string, reading: string, pts: number, max: number }} MarketFactor */
/** @typedef {{ side: string, entry: number, entryNote: string, stop: number, riskPerShare?: number, riskPct?: number, costR?: number, no?: null, targets?: { label: string, price: number, rr?: number }[], clipped?: boolean, nextLevels?: { label: string, price: number }[] }} Plan */
/** @typedef {{ long?: number, short?: number, rangeSet: boolean, closedAbove?: boolean, closedBelow?: boolean, shut?: string | null }} Triggers */
/** @typedef {{ last: number, changePct?: number, gapPct?: number, fromOpenPct?: number, open?: number, vwap?: number, vsVwapPct: number, dayHigh: number, dayLow: number, dayPosPct?: number, rangeUsedPct?: number, atr?: number, m15Pct?: number, m30Pct?: number, orHigh: number, orLow: number, orSet: boolean, rsi5?: number | null, volume?: number, volumePace: number, volumeSurge?: number | null, bars?: number, lastBarAt?: string, quoteAgeSec?: number | null }} Movement */
/** @typedef {{ basedOn?: string, forSession: string, preferred?: string, preferredNote?: string, state?: string, long: Long, short: Long, vwap?: number | null, stopRule?: string }} Next */
/** @typedef {{ entry: number, stop: number, riskPerShare?: number, targets?: number[], rr?: number, ok?: boolean, note?: string }} Long */
/** @typedef {{ day: WithStandingOut | null, next: Next, last: number, reach: number | null, near: number | null, table: number[][][], atr: number | null, min: number | null }} SideOfArgs */
/** @typedef {NonNullable<ReturnType<typeof sideOf>>} SideOfOut */
/** @typedef {{ day: Day | null, buy: SideOfOut | null, sell: SideOfOut | null, signs: ({ name: string, dir: number | null, text: string })[], blind: string | null, shut: boolean, next: Next | null, opensToday: boolean, stand: StandingOut }} SayOfArgs */
/** @typedef {{ label: string, price: number, kind: string, awayPct?: number, chance?: number }} LadderRow */
/** @typedef {{ sessions: number, calls: number, hit1: number, chance1: number, hit2: number, chance2: number, net: number, t: number, own: boolean }} Trust */
/** @typedef {{ day?: Day | null, next?: Next | null, frames?: FrameOut[], ladder?: LadderRow[], last?: number | null, table?: number[][][], trust?: Trust, trading?: boolean, opensToday?: boolean, atr?: number | null, min?: number | null }} PictureOfArgs */
/** @typedef {{ available: boolean, future: { changePct: number, oiChange: number, buildup: string }, support: { strike: number }, resistance: { strike: number }, pcr: number, at: string }} Chain */
/** @typedef {{ last: number, day: Day, ladder: LadderRow[], picture: Picture, symbol?: string, source?: string, fetchedAt?: string, stale?: boolean, staleReason?: string, at?: string, marketHours?: boolean, quoteLive?: boolean, quoteNote?: string, streaming?: boolean, tape?: TapeOut, available?: boolean, direction?: string, stance?: string, composite?: number, conviction?: number, convictionLabel?: string, summary?: string, live?: boolean, asOf?: string, completedSession?: string, frames?: FrameOut[], dailyScore?: number, swing?: VerdictSwing, intraday?: VerdictIntraday, longTerm?: LongTerm, circuit?: VerdictCircuit, movement?: VerdictMovement, against?: string[], activeSetups?: string[], warnings?: unknown[] }} WithOptionsResult */
/** @typedef {{ say: string, signs: ({ name: string, dir: number | null, text: string })[], buy: SideOfOut, sell: SideOfOut | null, likely: PictureOfLikely, trust: PictureOfTrust, ladder?: PictureOfLadderRow[] }} Picture */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof pictureOf>>["likely"]>} PictureOfLikely */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof pictureOf>>["trust"]>} PictureOfTrust */
/** @typedef {{ available: boolean, trend: string, stance: string, met: number, total: number, checks: { name: string, ok: boolean, reading: string }[], rule: string, notes: string[], levels: Levels, returns: Returns, risk: { maxDrawdownPct: number, currentDrawdownPct: number, volatilityPct: number }, caveat: string }} LongTerm */
/** @typedef {{ ema200: number, ema50: number, week30: number, week40: number, line: number, lineName: string, zoneLow: number, zoneHigh: number, week52High: number, week52Low: number, peak: number, peakDate: string, fromPeakPct: number, stretchPct: number }} Levels */
/** @typedef {{ y1: number, cagr3: null, cagr5: null, cagrAll: number | null, years: number, since: string, vsIndex1y: number, indexName: string }} Returns */
