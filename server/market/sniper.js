"use strict";
// The sniper's rules (28 Dec 2026): when is a stock worth one shot?
//
// WHAT   For a stock the owner chose to watch, on each side, one of these states:
//          idle     nothing is building on this side
//          forming  the live reading leans this way, or a set-up has fired, but the ground is not ready
//          armed    the ground is ready (index, sector, news, time, limits, room); it waits only for the trigger or the price
//          ready    every check holds at once, on two readings in a row. Only then is an order proposed, and only a press sends it
//        Each check comes with its figure, and one plain line says what is still missing.
//
// WHY    Most of the losses of a day come from trades that had one or two reasons and not the rest. Here one missing check is
//        enough to keep the desk quiet. "No shot today" is a normal answer.
//
// This file is arithmetic only: no clock of its own, no prices fetched, nothing sent. server/sniper.js feeds it.

const { backdropOf, bucketOf, bandOf, DEAD } = require("./shotodds");

const { num, r2 } = require("../figures");
const px = (/** @type {number} */ x) => `₹${Number(x).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hm = (/** @type {number} */ min) => `${Math.floor(min / 60) > 12 ? Math.floor(min / 60) - 12 : Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")} ${min >= 720 ? "PM" : "AM"}`;
const pc = (/** @type {number} */ x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}%`;

/** The one place the sniper's figures live. All of them are cautious first values, not measured ones. */
/** @type {Input} */ const DEFAULTS = {
  enabled: true,
  stocks: [], // the owner's pins
  group: "", // or a group of the Watchlist ("" = the pins only)
  maxShots: 3, // shots taken in a day
  grade: "A", // the lowest grade of the trade plan that counts
  fromMin: 9 * 60 + 30, // no shot before this, unless the set-up belongs to the opening
  toMin: 14 * 60 + 45, // no shot after this
  leftMin: 45, // …and at least this many minutes before the square-off
  chaseR: 0.25, // how far past the entry the price may be, in units of the plan's risk
  spreadR: 0.1, // the widest spread, in units of the plan's risk
  room: 0.9, // no level may stand before this share of the way to the target
  countdownSec: 90, // how long a ready shot may be taken
  fillSec: 45, // an entry not filled in this time is withdrawn
  practice: true, // a shot whose odds are not measured yet is graded, and may be taken on paper only
  phone: true, // a message to the phone when a shot is ready
  half: true, // offer "book half, stop to entry" at 1R
};
const RANGE = { maxShots: [1, 10], fromMin: [9 * 60 + 15, 13 * 60], toMin: [10 * 60, 15 * 60], leftMin: [15, 180], chaseR: [0.05, 0.5], spreadR: [0.02, 0.3], room: [0.5, 1], countdownSec: [30, 300], fillSec: [15, 300] };
const MAX_STOCKS = 15;
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&-]{0,24}$/;

function clean(/** @type {Partial<Input>} */ input = {}, /** @type {Input} */ cur = DEFAULTS) {
  const src = /** @type {Record<string, any>} */ (input && typeof input === "object" ? input : {});
  const out = { ...DEFAULTS, ...cur };
  for (const k of ["enabled", "practice", "phone", "half"]) if (typeof src[k] === "boolean") /** @type {Record<string, any>} */ (out)[k] = src[k];
  for (const [k, [lo, hi]] of Object.entries(RANGE)) {
    if (src[k] === undefined || src[k] === null || src[k] === "") continue;
    const v = Number(src[k]);
    if (Number.isFinite(v)) /** @type {Record<string, any>} */ (out)[k] = Math.min(hi, Math.max(lo, k === "chaseR" || k === "spreadR" || k === "room" ? r2(v) : Math.round(v)));
  }
  if (src.grade === "A" || src.grade === "B") out.grade = src.grade;
  if (Array.isArray(src.stocks)) out.stocks = [...new Set(src.stocks.map((/** @type {unknown} */ s) => String(s || "").trim().toUpperCase()).filter((/** @type {string} */ s) => SYMBOL_RE.test(s)))].slice(0, MAX_STOCKS);
  if (typeof src.group === "string") out.group = src.group.slice(0, 60);
  if (out.toMin <= out.fromMin) out.toMin = Math.min(RANGE.toMin[1], out.fromMin + 60);
  return out;
}

/* ------------------------------------------------------------------------------------------- the order */

/**
 * The limit price of an entry, and where the price stands now.
 * The limit is the chase line itself: the most a shot may pay. It fills at the price on offer or better, it does not change while
 * the owner reads the popup, and the size is worked out from it, so the risk is never more than shown.
 * Returns { price, touch, chase } — chase in units of the plan's risk (negative = better than the plan's entry), or null
 */
function priceOf(/** @type {{ plan: Plan | null, bid: number, ask: number, last: number, chaseR?: number }} */ { plan, bid, ask, last, chaseR = DEFAULTS.chaseR }) {
  if (!plan || !(plan.riskPerShare > 0)) return null;
  const long = plan.side === "long";
  const touch = long ? (num(ask) && ask > 0 ? ask : last) : num(bid) && bid > 0 ? bid : last;
  if (!num(touch) || !(touch > 0)) return null;
  const sg = long ? 1 : -1;
  const step = num(plan.tickSize) && plan.tickSize > 0 ? plan.tickSize : 0.05;
  const line = plan.entry + sg * chaseR * plan.riskPerShare;
  // on the stock's price step, rounded towards the entry: never past the line
  const n = long ? Math.floor(line / step + 1e-6) : Math.ceil(line / step - 1e-6);
  return { price: r2(n * step), touch: r2(touch), chase: r2(((touch - plan.entry) * sg) / plan.riskPerShare) };
}

/** The plan measured at the price the order would carry. */
function planAt(/** @type {Plan} */ plan, /** @type {number} */ price) {
  if (!plan || !num(price)) return null;
  const sg = plan.side === "long" ? 1 : -1;
  const risk = (price - plan.stop) * sg;
  const gain = (plan.target - price) * sg;
  if (!(risk > 0) || !(gain > 0)) return null;
  return { ...plan, entry: r2(price), riskPerShare: r2(risk), rr: r2(gain / risk) };
}

/* ------------------------------------------------------------------------------------------- the checklist */

const LEVEL_NAMES = { pdh: "yesterday's high", pdl: "yesterday's low", orh: "the opening range's high", orl: "the opening range's low", dayHigh: "today's high", dayLow: "today's low" };
/** The levels the price can stall at, from the scanner's readings. */
function levelsOf(/** @type {Shape} */ f, /** @type {SettledRangeOut | undefined} */ own = undefined) {
  if (!f) return [];
  /** @type {{ name: string, price: number }[]} */ const out = [];
  const of = own ? { ...f, dayHigh: own.high, dayLow: own.low } : f;
  for (const [k, name] of Object.entries(LEVEL_NAMES)) if (num(/** @type {Record<string, unknown>} */ (of)[k])) out.push({ name, price: /** @type {Record<string, number>} */ (/** @type {unknown} */ (of))[k] });
  /** @type {Partial<NonNullable<typeof f.pivots>>} */ const p = f.pivots || {};
  for (const k of ["p", "r1", "r2", "r3", "s1", "s2", "s3"]) if (num(p[k])) out.push({ name: k === "p" ? "the pivot" : k.toUpperCase(), price: p[k] });
  return out;
}

/**
 * Today's high and low as LEVELS: made at least a quarter of an hour ago. A break makes the day's high itself, tick by tick; counted
 * at once, that high stood just ahead of the price of nearly every breakout and refused it (found on the made-up day, 28 Dec 2026).
 * @param bars today's and earlier 5-minute bars { t (ms), h, l }   Returns { high, low }, null while nothing is that old
 */
function settledRange(/** @type {Bar[]} */ bars, /** @type {number} */ now, /** @type {number} */ dayStart) {
  let high = null;
  let low = null;
  for (const b of bars || []) {
    if (!(b.t >= dayStart) || b.t + 5 * 60000 > now - 15 * 60000) continue;
    if (num(b.h) && (high === null || b.h > high)) high = b.h;
    if (num(b.l) && (low === null || b.l < low)) low = b.l;
  }
  return { high, low };
}

/**
 * The first level standing between the price and the target, or null.
 * @returns {{ name: string, price: number, share: number } | null}
 */
function firstLevel(/** @type {{ side: string, price: number, target: number, levels: { name: string, price: number }[], room?: number }} */ { side, price, target, levels, room = DEFAULTS.room }) {
  const sg = side === "long" ? 1 : -1;
  const way = (target - price) * sg;
  if (!(way > 0)) return null;
  let best = null;
  for (const l of levels || []) {
    const d = (l.price - price) * sg;
    if (!(d > 0) || d >= way * room) continue;
    if (!best || d < best.d) best = { ...l, d };
  }
  return best ? { name: best.name, price: r2(best.price), share: r2(best.d / way) } : null;
}

const OPENING_RE = /open|orb|gap/i;
const rank = (/** @type {string} */ g) => (g === "A" ? 3 : g === "B" ? 2 : g === "C" ? 1 : 0);

/**
 * Every condition of a shot, each with its figure.
 * @param x - { side, lean, setup:{id,name}|null, triggered, grade, plan, at (priceOf), marketPct, sectorPct, sector, levels, spreadR,
 *            depth, qty, sizeWhy, event, min, minsLeft, shield:{ok,text}, gate:{allowed,text}, odds, taken, stoppedOut, quoteAgeSec, open }
 * Returns [{ id, name, ok, text, kind }]  kind "ground" (must hold before arming), "trigger" (what an armed stock waits for),
 *          "hard" (fails at once, without waiting for a second reading)
 */
function check(/** @type {Shape2} */ x, /** @type {CleanOut} */ cfg = DEFAULTS) {
  /** @type {Check[]} */ const out = [];
  const add = (/** @type {string} */ id, /** @type {string} */ name, /** @type {boolean | null} */ ok, /** @type {string} */ text, /** @type {string} */ kind = "ground", /** @type {boolean} */ hard = false) => out.push({ id, name, ok: Boolean(ok), text, kind, hard });
  const long = x.side === "long";
  const word = long ? "long" : "short";

  add("fresh", "Live price", num(x.quoteAgeSec) && x.quoteAgeSec <= 15, num(x.quoteAgeSec) ? (x.quoteAgeSec <= 15 ? `The price is ${Math.max(0, Math.round(x.quoteAgeSec))} s old.` : `The price is ${Math.round(x.quoteAgeSec)} s old; it must be under 15 s.`) : "No live price is arriving.", "ground", true);

  const opening = Boolean(x.setup && OPENING_RE.test(`${x.setup.id} ${x.setup.name || ""}`));
  const from = opening ? 9 * 60 + 20 : cfg.fromMin;
  const early = x.min < from;
  const late = x.min >= cfg.toMin;
  const short = num(x.minsLeft) && x.minsLeft < cfg.leftMin;
  add("time", "Time of day", !early && !late && !short, early ? `Too early: shots start at ${hm(from)}.` : late ? `No new shot after ${hm(cfg.toMin)}.` : short ? `Only ${x.minsLeft} minutes are left before the square-off; ${cfg.leftMin} are needed.` : `${hm(x.min)}, inside ${hm(from)} to ${hm(cfg.toMin)}.`, "ground", true);

  const back = backdropOf(x.side, x.marketPct, x.sectorPct);
  const mk = num(x.marketPct) ? `the market ${pc(x.marketPct)} from the open` : "the market is not read yet";
  const sc = num(x.sectorPct) ? `${x.sector || "its sector"} ${pc(x.sectorPct)}` : "its sector is not read";
  add("backdrop", "Market and sector", back === "with", `${back === "with" ? "They agree" : back === "against" ? "One of them leans the other way" : "The market does not lean this way yet"}: ${mk}, ${sc}.`);

  add("event", "News and events", !x.event, x.event ? x.event.text : "No results, corporate action, F&O ban or adverse news is flagged today.", "ground", true);

  const left = cfg.maxShots - (x.taken || 0);
  add("limit", "Shots left", left > 0 && !x.stoppedOut && !x.open, x.open ? "You already hold this stock." : x.stoppedOut ? "This stock was stopped out today: no second shot in it." : left > 0 ? `${left} of ${cfg.maxShots} left today.` : `All ${cfg.maxShots} shots of today are used.`, "ground", true);

  const hasSetup = Boolean(x.setup && x.triggered);
  add("setup", "Set-up", hasSetup, hasSetup ? `${/** @type {{ name: string }} */ (x.setup).name || /** @type {{ id: string }} */ (x.setup).id} has triggered.` : x.again ? `${x.again} fired again, but it already fired here earlier today: its odds count only the first one of a day, so this one is not a shot.` : `No proven ${word} set-up has triggered yet.`, "trigger");
  add("grade", "Grade", Boolean(x.plan) && rank(/** @type {string} */ (x.grade)) >= rank(/** @type {string} */ (cfg.grade)), x.plan ? `The trade plan is graded ${x.grade === "none" || !x.grade ? "below C" : x.grade}; ${cfg.grade} is needed.` : `The live call does not say ${word}, so there is no plan to grade.`, "trigger");

  const at = x.at;
  const chased = at && at.chase > cfg.chaseR;
  const fell = at && at.chase < -0.5;
  add("price", "Price at entry", at && !chased && !fell, !at ? "No entry price yet." : chased ? `The price has run ${at.chase}R past the entry; ${cfg.chaseR}R is the most.` : fell ? `The price has gone ${Math.abs(at.chase)}R against the plan already.` : at.chase > 0 ? `${px(at.touch)}, ${at.chase}R past the entry.` : `${px(at.touch)}, at the entry or better.`, "trigger");

  const plan = x.plan;
  const lvl = plan && at ? firstLevel({ side: x.side, price: at.touch, target: plan.target, levels: x.levels, room: cfg.room }) : null;
  add("room", "Room to the target", plan && at && !lvl, !plan || !at ? "Measured once there is a plan." : lvl ? `${lvl.name.charAt(0).toUpperCase() + lvl.name.slice(1)} (${px(lvl.price)}) stands ${Math.round(lvl.share * 100)}% of the way to the target.` : `Nothing stands before ${px(plan.target)}.`, "trigger");

  const tight = num(x.spreadR) && x.spreadR <= cfg.spreadR;
  const deep = num(x.depth) && num(x.qty) && x.qty > 0 && x.depth >= x.qty;
  add("book", "Spread and size", tight && deep, !num(x.spreadR) || !num(x.depth) ? "The order book is not read yet." : !tight ? `The spread costs ${r2(x.spreadR)}R; ${cfg.spreadR}R is the most.` : !(x.qty > 0) ? x.sizeWhy || "No size can be worked out yet." : !deep ? `${x.depth.toLocaleString("en-IN")} shares are on offer near the price; your size is ${x.qty.toLocaleString("en-IN")}.` : `The spread costs ${r2(x.spreadR)}R and ${x.depth.toLocaleString("en-IN")} shares are on offer for your ${x.qty.toLocaleString("en-IN")}.`, "trigger");

  const sh = x.shield;
  add("shield", "Loss Shield", sh && sh.ok, !sh ? "Checked once there is a size." : sh.text || "It allows this order at this size.", sh && !sh.ok && sh.standing ? "ground" : "trigger", Boolean(sh && !sh.ok));
  const o = x.odds;
  const practice = Boolean(o && !o.enough && cfg.practice);
  add("odds", "Measured odds", Boolean(o && o.clears) || practice, !o ? "Looked up once a set-up has triggered." : o.clears ? `${o.words} ${o.why}` : !o.enough ? `${o.words}.${o.why ? ` ${o.why}` : ""}${practice ? " Practice only: no real order is offered." : ""}` : `${o.words} ${o.why}`, "trigger");
  return out;
}

/* ------------------------------------------------------------------------------------------- the states */

/** @type {Record<string, number>} */ const RANK = { idle: 0, forming: 1, armed: 2, ready: 3 };
const newMemory = () => ({ state: "idle", since: 0, okN: 0, badN: 0, until: 0, key: "", quietKey: "", quietUntil: 0 });

/**
 * One reading → the next state, with the hysteresis that keeps it from flickering: two good readings to become ready, two bad ones
 * to fall back, except when a check marked "hard" fails, which counts at once.
 * @param mem   the memory of this stock and side
 * @param x - { checks, lean (this side leans or has a set-up), key (what a shot is about: the set-up and its bar) }
 * Returns { memory, state, missing, became } — `became` "ready" | "lost" | "expired" | null
 */
function step(/** @type {Mem} */ mem, /** @type {Shape2} */ x, /** @type {number} */ now, /** @type {CleanOut} */ cfg = DEFAULTS) {
  const m = { ...newMemory(), ...(mem || {}) };
  const bad = /** @type {Check[]} */ (x.checks).filter((/** @type {Check} */ c) => !c.ok);
  const ground = bad.filter((/** @type {Check} */ c) => c.kind === "ground");
  const all = bad.length === 0;
  const was = m.state;
  let became = null;
  const go = (/** @type {string} */ s) => {
    if (m.state !== s) {
      m.state = s;
      m.since = now;
    }
  };
  const settle = () => go(!x.lean ? "idle" : ground.length ? "forming" : "armed");
  if (was === "ready") {
    m.badN = all ? 0 : m.badN + 1;
    if (now >= m.until) {
      became = "expired";
      m.quietKey = m.key;
      m.quietUntil = now + 15 * 60000;
      m.okN = 0;
      settle();
    } else if (bad.some((/** @type {Check} */ c) => c.hard) || m.badN >= 2) {
      became = "lost";
      // offered once, whichever way it ended (31 Dec 2026): back four seconds later, it was a second alert and a second loss on the record
      m.quietKey = m.key;
      m.quietUntil = now + 15 * 60000;
      m.okN = 0;
      settle();
    }
  } else {
    m.okN = all && x.lean ? m.okN + 1 : 0;
    const quiet = m.quietKey && m.quietKey === x.key && now < m.quietUntil;
    if (m.okN >= 2 && !quiet) {
      became = "ready";
      m.key = x.key;
      m.badN = 0;
      m.until = now + cfg.countdownSec * 1000;
      go("ready");
    } else settle();
    if (quiet && all) return { memory: m, state: m.state, missing: "This shot was already offered; it is not offered twice within 15 minutes.", became };
  }
  return { memory: m, state: m.state, missing: missingOf(x, m.state), became };
}

/** The answered shot is over: the same one is not offered again for a while. */
function answered(/** @type {Mem} */ mem, /** @type {number} */ now, /** @type {number} */ minutes = 15) {
  return { ...mem, state: "forming", since: now, okN: 0, badN: 0, until: 0, quietKey: mem.key, quietUntil: now + minutes * 60000 };
}

/** One plain line: what is still missing. */
function missingOf(/** @type {Shape2} */ x, /** @type {string} */ state) {
  if (state === "ready") return "Everything lines up.";
  const bad = /** @type {Check[]} */ (x.checks).filter((c) => !c.ok);
  if (!x.lean) return "Nothing is building here.";
  if (!bad.length) return "Everything lines up; one more reading confirms it.";
  const first = bad.find((c) => c.kind === "ground") || bad[0];
  const more = bad.length - 1;
  return `${first.text}${more ? ` (${more} more check${more > 1 ? "s" : ""} open.)` : ""}`;
}

/* ------------------------------------------------------------------------------------------- after a shot */

/** Is "book half, stop to the entry" due: 1R has been reached and still stands, and half was not booked or declined already. */
function halfDue(/** @type {{ side: string, entry: number, risk: number, last: number, qty: number, done: boolean }} */ { side, entry, risk, last, qty, done }) {
  if (done || !(qty >= 2) || !(risk > 0) || !num(last)) return false;
  return ((last - entry) * (side === "long" ? 1 : -1)) / risk >= 1;
}

/** Slippage of one fill against the price expected, in per cent (positive = worse), or null. */
function slipOf(/** @type {{ side: string, expected: number, filled: number }} */ { side, expected, filled }) {
  if (!(expected > 0) || !(filled > 0)) return null;
  return Math.round((((filled - expected) * (side === "BUY" ? 1 : -1)) / expected) * 1e5) / 1e3;
}

module.exports = { DEFAULTS, RANGE, MAX_STOCKS, SYMBOL_RE, DEAD, RANK, clean, priceOf, planAt, levelsOf, settledRange, firstLevel, check, newMemory, step, answered, halfDue, slipOf, bucketOf, bandOf, backdropOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../sniper").TriggerOut} TriggerOut */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("./shotodds").OddsFamily} OddsFamily */
/** @typedef {{ stocks?: string[], enabled?: boolean, group?: string, maxShots: number, grade?: string, fromMin: number, toMin: number, leftMin: number, chaseR: number, spreadR: number, room: number, countdownSec: number, fillSec?: number, practice?: boolean, phone?: boolean, half?: boolean }} Input */
/** @typedef {{ side: string, entry: number, stop: number, target: number, riskPerShare: number, rr: number, tickSize: number, source: string, holdMin: number | null }} Plan */
/** @typedef {{ last: number, dayOpen: number, vwap: number, tickAge: number, chgPct: number, orh: number, orl: number, pdh: number, pdl: number, dayHigh: number, dayLow: number, pivots: Record<string, number>, setups: Setup[] }} Shape */
/** @typedef {{ id: string, name: string, side: string, entry: number, stop: number, target: number, quality: number }} Setup */
/** @typedef {NonNullable<ReturnType<typeof settledRange>>} SettledRangeOut */
/** @typedef {{ symbol?: string, side: string, lean: boolean, key: string, setup: { id: string, name: string, why?: string } | null, triggered: boolean, again?: null, grade: string | null, plan: Plan | null, atPlan?: PlanAtOut | null, at: PriceOfOut | null, last?: number, chgPct?: number, qty: number, sizeWhy?: string, riskRs?: number, spreadR: number | null, depth: number, marketPct: number, sectorPct: number, sector: string, levels: { name: string, price: number }[], event: { text: string } | null, min: number, minsLeft: number, shield: Shield | null, odds: Odds | null, shot?: Shot | null, quoteAgeSec: number, taken: number, stoppedOut: boolean, open: boolean, trigger?: TriggerOut | null, card?: Card, checks?: Check[] }} Shape2 */
/** @typedef {NonNullable<ReturnType<typeof planAt>> & { protectAt?: number, riskPct?: number, entryNote?: string }} PlanAtOut */
/** @typedef {NonNullable<ReturnType<typeof priceOf>>} PriceOfOut */
/** @typedef {{ ok: boolean, text: string, qty?: number, standing?: boolean }} Shield */
/** @typedef {{ enough: boolean, clears: boolean, words: string, why: string, known?: boolean, p?: number | null, lo?: number | null, hi?: number | null, n?: number, days?: number, avgR?: number | null, breakEven?: number | null, hits?: number, independent?: number, family?: OddsFamily, range?: string }} Odds */
/** @typedef {{ setup: string, side: string, backdrop: string, bucket: string, band: string, rr: number, costR: number }} Shot */
/** @typedef {{ symbol: string, grade: string, side: string, plan: Plan, setup: { id: string, name: string, why: string }, size: { qty: number, riskRs: number, charges: number }, gate: { allowed: boolean, reasons: string[] }, event: string | null, margin: null }} Card */
/** @typedef {{ id: string, name: string, ok: boolean, text: string, kind: string, hard: boolean }} Check */
/** @typedef {NonNullable<ReturnType<typeof clean>>} CleanOut */
/** @typedef {{ state: string, since: number, okN: number, badN: number, until: number, key: string, quietKey: string, quietUntil: number }} Mem */
