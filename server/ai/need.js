"use strict";
// Paid AI on a need basis (27 Dec 2026, the owner: "use paid AI API for real time decision making on need basis", "no fixed
// daily cap … AI will be used on need basis").
//
// Two things live here, and neither can reach a model by itself:
//
//   THE NEED TEST   plain rules, tested, that say whether a second opinion is worth paying for RIGHT NOW:
//                   · a trade decision: the engines disagree on a call that would otherwise be taken, an event raises the
//                     risk, volume is far above the usual, the grade sits on a border, or the call goes against a position
//                     you hold. An A with nothing against it, a weak C, or no call at all never needs the AI
//                   · news: a decision is needed and there is no fresh news; or the stock moves unusually with none
//   THE GATE        what keeps "need basis" from becoming a bill:
//                   · ONE off switch                       · a cool-down per stock and kind (15 minutes unless changed)
//                   · never twice for the same facts       · a breaker: more than 8 automatic requests in 10 minutes stops
//                   · an OPTIONAL limit on requests a day    everything automatic until the owner presses Resume
//                   · A DAY'S LIMIT IN DOLLARS (30 Dec 2026): US$3 unless the owner changes or empties it. It covers every paid
//                     request for trading, presses too (counted by ai/engine.js); then the desk's own answer or a free model stands
//                   · a pause when the AI's answers have not separated winners from losers on the record
//                   and THE METER: every request of today with what it was for, its tokens, searches, time and estimated cost
//
// The spend guard (ai/spend.js) stays the one door: an automatic request passes only inside the named context "need", and only
// while this gate has opened it. A press is still a press. No timers here; no order can come from here.

const { costOf } = require("./prices");

const NAME = "ai/need.json";
const IST = 5.5 * 3600 * 1000;
/** @type {Patch} */ const DEFAULTS = { on: true, gapMin: 15, limitUsd: 5, limitCalls: null }; // 1 Jan 2027, the owner: "make daily limit as 5 dollar" (it was 3)
const BREAKER = { windowMs: 10 * 60000, max: 8 };
const KEEP_ITEMS = 300;
const KEEP_DAYS = 30;
const JUDGE_MIN = 30; // settled calls with an AI answer before the AI itself is judged
const { num, istDate, r1 } = require("../figures");

/* ----------------------------------------------------------------------------------------- the need tests */
/**
 * Does this trade plan need a second opinion now?
 * @param card   the trading core's card (tradecore.js card())
 * @param holds  the side of the position the person holds in this stock ("long" | "short"), or null
 * Returns { need, why: [text], skip }
 */
function tradeNeed(/** @type {Card} */ card, /** @type {{ holds?: string | null }} */ { holds = null } = {}) {
  if (!card || !card.available || !card.plan || !card.grade || card.grade === "none") return { need: false, why: [], skip: "There is no graded call to decide on." };
  /** @type {string[]} */ const why = [];
  const checks = card.checks || [];
  /** @type {Partial<NonNullable<typeof card.facts>>} */ const facts = card.facts || {};
  const heavy = checks.filter((c) => c.ok === false && ["market", "daily", "forecast"].includes(c.id));
  if (card.grade !== "C" && heavy.length) why.push(`The call is graded ${card.grade}, but ${heavy.map((c) => lower(c.text)).join(" and ")}.`);
  if (card.event && card.event.level === "caution") why.push(`Event risk: ${card.event.text}`);
  if (num(facts.volumePace) && facts.volumePace >= 2.5) why.push(`Volume is ${r1(facts.volumePace)}× the usual by this time: something is moving the stock.`);
  const capped = (card.caps || []).length > 0;
  if (!capped && num(card.score) && ((card.score >= 72 && card.score < 78) || (card.score >= 52 && card.score < 58))) why.push(`The grade sits on a border (${card.score} of 100): a second opinion could tip it.`);
  if (holds && holds !== card.plan.side) why.push(`The call is ${card.plan.side} and you hold the stock ${holds}.`);
  if (!why.length) return { need: false, why, skip: card.grade === "A" ? "Everything lines up: the AI would add nothing." : "Nothing in the readings calls for a second opinion." };
  return { need: true, why, skip: "" };
}
const lower = (/** @type {string} */ s) => String(s || "").replace(/^./, (c) => c.toLowerCase());

/**
 * Does the stock need the paid AI to look for news now?
 * @param decisionNeeded  the trade need test said yes
 * @param newsAgeMin      minutes since the last AI news read of this stock (null: never)
 * @param changePct       today's move in %;  usualPct the stock's usual daily range in %
 * @param volumePace      volume against the usual by this time
 */
function newsNeed(/** @type {{ decisionNeeded?: boolean, newsAgeMin?: number | null, changePct?: number | null, usualPct?: number | null, volumePace?: number | null, event?: CardEvent | null }} */ { decisionNeeded = false, newsAgeMin = null, changePct = null, usualPct = null, volumePace = null, event = null } = {}) {
  const fresh = num(newsAgeMin) && newsAgeMin < 30;
  if (fresh) return { need: false, why: [], skip: "The news was read less than half an hour ago." };
  /** @type {string[]} */ const why = [];
  if (decisionNeeded) why.push("A trade decision is being weighed and there is no fresh news for it.");
  if (num(changePct) && num(usualPct) && usualPct > 0 && Math.abs(changePct) >= 1.2 * usualPct && Math.abs(changePct) >= 2) why.push(`The stock has moved ${r1(changePct)}% today, more than its usual day: is there a reason?`);
  if (num(volumePace) && volumePace >= 3) why.push(`Volume is ${r1(volumePace)}× the usual: is there a reason?`);
  if (event && event.level === "caution" && !why.length) why.push(`Event risk: ${event.text}`);
  return why.length ? { need: true, why, skip: "" } : { need: false, why, skip: "Nothing unusual in the price or the volume." };
}

/** The same facts are never paid for twice: what a decision was asked about, as one string. */
function factsKey(/** @type {Card} */ card) {
  if (!card || !card.plan) return "";
  const against = (card.checks || []).filter((c) => c.ok === false).map((c) => c.id).sort().join(",");
  return [card.symbol, card.plan.side, card.setup ? card.setup.id : "level", card.grade, against, card.event ? card.event.level : ""].join("|");
}

/**
 * Has the AI helped? From the review's calls grouped by what the AI said (take / wait / avoid).
 * It helps when the calls it said "take" to have paid more than the ones it said "wait" or "avoid" to, by more than twice the
 * error of that difference (28 Dec 2026: any gap above zero was "The AI has helped"). "No" stays quick: it only stops spending.
 * Returns { helps: "yes"|"no"|"unknown", n, note }
 * @returns {AiVerdictResult}
 */
function aiVerdict(/** @type {Graded[]} */ byAi = []) {
  const of = (/** @type {string} */ id) => byAi.find((g) => g.id === id) || /** @type {Graded} */ ({ n: 0, avgR: null });
  const take = of("take");
  const other = [of("wait"), of("avoid")].filter((g) => g.n > 0);
  const n = take.n + other.reduce((s, g) => s + g.n, 0);
  const otherN = other.reduce((s, g) => s + g.n, 0);
  if (n < JUDGE_MIN || take.n < 8 || otherN < 8) return { helps: "unknown", n, note: `${n} settled call${n === 1 ? "" : "s"} carry an AI answer; ${JUDGE_MIN} are needed (at least 8 "take" and 8 "wait" or "avoid") before the AI is judged.` };
  const otherAvg = other.reduce((s, g) => s + Number(g.avgR) * g.n, 0) / otherN;
  const gap = Math.round((Number(take.avgR) - otherAvg) * 100) / 100;
  const errs = [take, ...other].map((g) => g.se);
  const error = errs.every((x) => typeof x === "number") ? Math.sqrt(Number(take.se) ** 2 + other.reduce((s, g) => s + ((g.n / otherN) * Number(g.se)) ** 2, 0)) : null;
  if (gap > 0 && (error === null || gap <= 2 * error)) return { helps: "unknown", n, gap, note: `Calls the AI said "take" to are ahead by ${gap}R each over ${n} settled calls, but a gap that size can still be luck.` };
  return gap > 0
    ? { helps: "yes", n, gap, note: `Calls the AI said "take" to made ${gap}R more each than the ones it said "wait" or "avoid" to (${n} settled calls).` }
    : { helps: "no", n, gap, note: `Calls the AI said "take" to did no better than the ones it said "wait" or "avoid" to (${n} settled calls, ${gap}R).` };
}

/* ------------------------------------------------------------------------------------------------ the gate */
class NeedGate {
  /**
   * @param docs     the record store
   * @param modelOk  () => boolean — is any model set up? (1 Jan 2027: the default model answers, whatever it costs)
   * @param verdict  () => aiVerdict(...) — has the AI helped on the record? (optional)
   * @param spent    () => { usd, assumed } — what all paid AI for trading has cost today (ai/engine.js); optional: this meter's own
   * @param onTrip   (why) => void — tell the owner the breaker has stopped the automatic AI (optional)
   */
  constructor(/** @type {ConstructorArgs} */ { docs, modelOk = () => true, verdict = null, spent = null, onTrip = null, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.modelOk = modelOk;
    this.verdict = verdict;
    this.spent = spent;
    this.onTrip = onTrip;
    this.now = now;
    this.log = log;
    this.off = () => false; // () => boolean: is the owner's AI switch OFF? (ai/master.js; set by the app)
    this._rec = null;
    this._open = 0; // automatic requests in flight: the spend guard lets "need" through only while this is above zero
    /** @type {Map<string, { at: number, key: string }>} */ this._last = new Map(); // "kind|symbol" -> { at, key }
    /** @type {number[]} */ this._recent = []; // times of the newest automatic requests (the breaker's window)
    this._rev = 0;
  }

  _load() {
    if (!this._rec) this._rec = (this.docs && this.docs.read(NAME, null)) || {};
    const r = this._rec;
    const today = istDate(this.now());
    if (!r.settings) r.settings = { ...DEFAULTS };
    if (!r.day || r.day.date !== today) {
      if (r.day && r.day.items && r.day.items.length) {
        r.history = [{ date: r.day.date, calls: r.day.items.length, usd: sumUsd(r.day.items), unpriced: r.day.items.filter((/** @type {NoteOut} */ i) => i.usd === null).length }, ...(r.history || [])].slice(0, KEEP_DAYS);
      }
      r.day = { date: today, items: [] };
    }
    if (!r.breaker) r.breaker = { tripped: false, at: null, why: "" };
    return r;
  }
  _save() {
    this._rev += 1;
    if (this.docs) this.docs.write(NAME, this._rec);
  }
  fingerprint() {
    return String(this._rev);
  }

  settings() {
    const s = { ...DEFAULTS, ...this._load().settings };
    // settings saved before 30 Dec 2026 hold "no limit" because that was the default, not because the owner chose it
    if (s.limitUsd === null && !s.limitChosen) s.limitUsd = DEFAULTS.limitUsd;
    // and those saved before 1 Jan 2027 hold the old default of $3
    if (s.limitUsd === 3 && !s.limitRev) s.limitUsd = DEFAULTS.limitUsd;
    return s;
  }
  /**
   * What counts towards the day's limit so far.
   * @returns {{ usd: number, assumed: number, calls?: number }}
   */
  used() {
    if (typeof this.spent === "function") return this.spent();
    return { usd: sumUsd(this._load().day.items.filter((/** @type {NoteOut} */ i) => !i.free)), assumed: 0 };
  }
  setSettings(/** @type {Patch} */ patch = {}, /** @type {string} */ by = "") {
    const cur = this.settings();
    // null or "" is "no limit", on purpose. Anything else has to be an amount above zero: 0, a negative figure or a word took the limit
    // away instead of being refused (1 Jan 2027).
    const lim = (/** @type {unknown} */ v, /** @type {number} */ hi) => {
      if (v === null || v === "" || v === undefined) return null;
      const n = typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN;
      if (!(n > 0) || !Number.isFinite(n)) throw Object.assign(new Error("Give the limit as an amount above zero, or leave it empty for no limit."), { status: 400, code: "invalid" });
      return Math.min(hi, n);
    };
    const next = {
      on: patch.on === undefined ? cur.on : Boolean(patch.on),
      gapMin: patch.gapMin === undefined || !(Number(patch.gapMin) >= 5) ? cur.gapMin : Math.min(240, Math.round(Number(patch.gapMin))),
      limitUsd: patch.limitUsd === undefined ? cur.limitUsd : lim(patch.limitUsd, 10000),
      limitRev: 1,
      limitChosen: Boolean(cur.limitChosen) || patch.limitUsd !== undefined,
      limitCalls: patch.limitCalls === undefined ? cur.limitCalls : lim(patch.limitCalls, 100000) === null ? null : Math.round(/** @type {number} */ (lim(patch.limitCalls, 100000))),
      by,
      at: new Date(this.now()).toISOString(),
    };
    this._load().settings = next;
    this._save();
    this.log.log(`[ai] need-based AI is now ${next.on ? "ON" : "OFF"}${next.limitUsd ? `, limit $${next.limitUsd} a day` : ""}${next.limitCalls ? `, limit ${next.limitCalls} requests a day` : ""} (${by || "unknown"})`);
    return this.status();
  }

  /** The owner starts the automatic AI again after the breaker (or the "has not helped" pause). */
  resume(/** @type {string} */ by = "") {
    const r = this._load();
    r.breaker = { tripped: false, at: null, why: "" };
    r.judgedFrom = istDate(this.now());
    this._recent = [];
    this._save();
    this.log.log(`[ai] need-based AI resumed (${by || "unknown"})`);
    return this.status();
  }

  /** Is an automatic request of this kind allowed now? Nothing is counted yet. Returns { ok, why } */
  may(/** @type {string} */ kind, /** @type {string} */ symbol, /** @type {string} */ key = "") {
    const r = this._load();
    const s = this.settings();
    const now = this.now();
    if (!s.on) return { ok: false, why: "Need-based AI is switched off." };
    if (!this.modelOk()) return { ok: false, why: "No AI model is set up." };
    if (this.off()) return { ok: false, why: "The AI switch is off." };
    if (r.breaker.tripped) return { ok: false, why: `Stopped by the breaker: ${r.breaker.why} Press Resume to start it again.` };
    const paid = r.day.items.filter((/** @type {NoteOut} */ i) => i.auto && !i.free);
    if (num(s.limitCalls) && paid.length >= s.limitCalls) return { ok: false, why: `Your limit of ${s.limitCalls} automatic requests a day is reached.` };
    if (num(s.limitUsd) && this.used().usd >= s.limitUsd) return { ok: false, why: `Today's limit of $${s.limitUsd} for paid AI is reached.` };
    const last = this._last.get(`${kind}|${symbol}`);
    if (last && now - last.at < s.gapMin * 60000) return { ok: false, why: `Asked ${Math.max(1, Math.round((now - last.at) / 60000))} min ago: one request per stock every ${s.gapMin} minutes.` };
    if (last && key && last.key === key && now - last.at < 60 * 60000) return { ok: false, why: "Nothing has changed since the last answer." };
    if (kind === "decision" && typeof this.verdict === "function") {
      let v = null;
      try {
        v = this.verdict();
      } catch (_) {
        v = null;
      }
      if (v && v.helps === "no") return { ok: false, why: `Paused: ${v.note} Press Resume to try it again.` };
    }
    return { ok: true, why: "" };
  }

  /** An automatic request starts: the cool-down begins and the breaker counts it. @returns false when the breaker trips instead */
  begin(/** @type {string} */ kind, /** @type {string} */ symbol, /** @type {string} */ key = "") {
    const now = this.now();
    this._recent = this._recent.filter((t) => now - t < BREAKER.windowMs);
    if (this._recent.length >= BREAKER.max) {
      const why = `${this._recent.length} automatic requests in ${BREAKER.windowMs / 60000} minutes.`;
      this._load().breaker = { tripped: true, at: new Date(now).toISOString(), why };
      this._save();
      this.log.error(`[ai] need-based AI stopped by its breaker: ${why}`);
      if (typeof this.onTrip === "function") {
        try {
          this.onTrip(why);
        } catch (_) {
          /* the stop stands even if nobody could be told */
        }
      }
      return false;
    }
    this._recent.push(now);
    this._last.set(`${kind}|${symbol}`, { at: now, key });
    if (this._last.size > 400) this._last.delete(/** @type {string} */ (this._last.keys().next().value));
    this._open += 1;
    return true;
  }
  end() {
    this._open = Math.max(0, this._open - 1);
  }
  /** The spend guard asks this: is the gate holding an automatic request open right now? */
  open() {
    return this._open > 0;
  }

  /**
   * Put one request on the meter.
   * @param e - { kind: "decision"|"news"|"triage", symbol, why, auto, provider, model, name, usage: { input, output, cacheRead, searches }, ms, ok, error }
   */
  note(/** @type {Shape} */ e) {
    const r = this._load();
    const c = costOf({ provider: e.provider, model: e.model, usage: e.usage || {} });
    /** @type {Partial<NonNullable<typeof e.usage>>} */ const u = e.usage || {};
    r.day.items.unshift({
      at: new Date(this.now()).toISOString(),
      kind: e.kind,
      symbol: e.symbol || "",
      why: String(e.why || "").slice(0, 240),
      auto: Boolean(e.auto),
      model: e.name || e.model || "",
      free: Boolean(c.free),
      input: u.input || 0,
      output: u.output || 0,
      cacheRead: u.cacheRead || 0,
      searches: u.searches || 0,
      usd: c.usd,
      sec: num(e.ms) ? Math.round(e.ms / 100) / 10 : null,
      ok: e.ok !== false,
      ...(e.error ? { error: String(e.error).slice(0, 160) } : {}),
    });
    r.day.items = r.day.items.slice(0, KEEP_ITEMS);
    this._save();
    return r.day.items[0];
  }

  /** The meter: today's requests and total, the switch, the limits, the breaker and the last days. */
  status() {
    const r = this._load();
    const items = r.day.items;
    let verdict = null;
    try {
      verdict = typeof this.verdict === "function" ? this.verdict() : null;
    } catch (_) {
      verdict = null;
    }
    return {
      settings: this.settings(),
      configured: Boolean(this.modelOk()),
      breaker: r.breaker,
      limit: { usd: this.settings().limitUsd, used: this.used().usd, assumed: this.used().assumed, reached: num(this.settings().limitUsd) && this.used().usd >= this.settings().limitUsd },
      today: {
        date: r.day.date,
        calls: items.length,
        automatic: items.filter((/** @type {NoteOut} */ i) => i.auto).length,
        usd: sumUsd(items),
        unpriced: items.filter((/** @type {NoteOut} */ i) => i.usd === null).length,
        free: items.filter((/** @type {NoteOut} */ i) => i.free).length,
        searches: items.reduce((/** @type {number} */ s, /** @type {NoteOut} */ i) => s + (i.searches || 0), 0),
        items: items.slice(0, 60),
      },
      history: r.history || [],
      verdict,
      rule: "The AI is asked by itself only when the need test says a second opinion is worth it: the engines disagree, an event raises the risk, the stock moves unusually. One request per stock every few minutes, never twice for the same facts, and a breaker stops everything automatic after 8 requests in 10 minutes. Costs are estimates in US dollars at list prices; a model whose price is not on file shows its tokens only.",
    };
  }
}
const sumUsd = (/** @type {NoteOut[]} */ items) => Math.round(items.reduce((s, i) => s + (num(i.usd) ? i.usd : 0), 0) * 10000) / 10000;

module.exports = { NeedGate, tradeNeed, newsNeed, factsKey, aiVerdict, DEFAULTS, BREAKER, NAME };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {import("../market/standing").StandingOut} StandingOut */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("./engine").PaidTodayOut} PaidTodayOut */
/** @typedef {{ symbol: string, at?: string, available: boolean, reason?: string, core?: CoreRow[], rule?: string, grade: string, action?: string, score: number, max?: number, headline?: string, checks: ({ id: string, ok: boolean | null, text: string })[], caps: string[], state?: string, stand?: StandingOut, side?: string, last: number, facts: Facts, setup: CoreRow | null, losing?: null, alone?: boolean, setupsNote?: string, plan: Plan, odds?: Odds, size: Size, gate?: { allowed: boolean, reasons: { level: string, text: string }[] }, clock: Clock, event: CardEvent | null, ai?: null, callId: string, record?: RecordT, management?: { tradingOn: boolean, guardian: string, exitGuard: boolean }, ticket?: Ticket, margin?: null }} Card */
/** @typedef {{ id: string, name: string, what: string, proof: string, why?: string }} CoreRow */
/** @typedef {{ volumePace: number, rangeUsedPct: number, vsVwapPct?: number, changePct?: number, gapPct?: number, usualPct?: number, rsi5?: number | null, marketLean: number, dailyTrend?: string, rr: number, spreadR?: number | null, chaseR?: number }} Facts */
/** @typedef {{ side: string, entry: number, stop: number, target: number, protectAt?: number, tickSize?: number, riskPerShare?: number, riskPct: number, rr: number, source: string, entryNote?: string, holdMin?: number | null }} Plan */
/** @typedef {{ target: number, stop: number, neither: number, need: number, costRs: number, setup: string | null }} Odds */
/** @typedef {{ qty: number, value: number, riskRs: number, charges?: number, atTarget?: number, atStop?: number, rrAfterCosts: number, capital: number, capitalFrom?: string, riskPct?: number }} Size */
/** @typedef {{ minsToSquareOff: number, squareOffClock?: string, minsToCutoff: number, bucket: string }} Clock */
/** @typedef {{ setup: string | null, grade: string | null, gradesNote: string, settled: number, own: string }} RecordT */
/** @typedef {{ symbol: string, exchange: string, side: string, product: string, type: string, quantity: number, price: number, tick: number, plan: Plan2, proven: boolean, note: string }} Ticket */
/** @typedef {{ stop: number, target: number, risk: number, source: string }} Plan2 */
/** @typedef {NonNullable<ReturnType<typeof aiVerdict>>} AiVerdictOut */
/** @typedef {{ docs: FileDocs, modelOk?: () => boolean, verdict?: (() => AiVerdictOut) | null, spent?: (() => PaidTodayOut) | null, onTrip?: ((why: string) => unknown) | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {NonNullable<ReturnType<NeedGate["note"]>>} NoteOut */
/** @typedef {{ limitUsd?: number | null, on?: boolean, gapMin?: number, limitCalls?: string | number | null }} Patch */
/** @typedef {{ kind: string, symbol: string, why: string, auto: boolean, provider: string, model?: string, name?: string, usage?: Partial<Usage>, ms: number, ok?: boolean, error?: string }} Shape */
/** @typedef {{ input: number, output: number, cacheRead: number, searches?: number }} Usage */
/** @typedef {{ helps: string, n: number, note: string, gap?: number }} AiVerdictResult */
/** @typedef {{ level: string, text: string }} CardEvent */
/** One group of the review's calls, by what the AI said. @typedef {{ id?: string, n: number, avgR: number | null, se?: number | null }} Graded */
