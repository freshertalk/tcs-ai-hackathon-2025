"use strict";
// The AI strategist. On request — never on a timer — it:
//   1. gathers a brief for one stock from the market service (live quote, today's
//      tape, daily history, every indicator, the rule engine's own reading, backtests)
//   2. asks Claude for a strategy as structured JSON, with the trading-skills file
//   3. checks every number in the answer mechanically, and rejects plans that fail
//   4. writes the plan to a journal, so it can later be scored against real prices
//   5. ("Score & learn") scores past plans by arithmetic and asks Claude to turn the
//      results into lessons, which are appended to the trading-skills file
//
//   6. ("Live co-pilot", copilot.js) gives a short second reading of the stock that is
//      open, when the page asks for one — bounded by a minimum gap and a daily limit
//   7. ("Why is it moving?") checks the news on one company by web search
//   8. ("Day debrief", debrief.js) reads back the day's scorecard — the rule engine replayed
//      over the session by arithmetic — as a short review
//
// It reads and writes analysis only. There is no order, basket or broker call in
// this folder, and the only outside hosts it talks to are the AI companies in providers.js.

const path = require("path");
const { exitHmFor, sessionFor, OPEN_MIN } = require("../market/session");
const { isTradingDay } = require("../market/nse-holidays");
const { onArrival, gone } = require("./arrival");
const crypto = require("crypto");

const { AiError, MODELS: ANTHROPIC_MODELS, DEFAULT_MODEL } = require("./client");
const { PROVIDERS, FREE_PREFERENCE, isFree, providerOf, DEFAULT_PROVIDER, SEARCH_ORDER, checkKey, makeClient } = require("./providers");
const { Lessons, PLANS: LESSON_PLANS, DAYS: LESSON_DAYS } = require("./lessons");
const { Playbook } = require("./playbook");
const { Brains } = require("./brains");
const { Engine, tag } = require("./engine");
const { TradeAI } = require("./tradeai");
const { SocialAI } = require("./social");
const { ExitAdvisor } = require("./exitadvisor");
const { SpendGuard } = require("./spend");
const { SharedResearch } = require("./shared");
const { IndexForecaster } = require("./indexai");
const { PicksReviewer } = require("./picksai");
const { ScanReviewer } = require("./scanai");
const { RobotCoach } = require("./robotai");
const whatsappAi = require("./whatsapp-ai");
const { Journal, scorePlan, summarize, summarizeByModel, SWING_MAX_BARS } = require("./journal");
const { Copilot } = require("./copilot");
const { Debrief } = require("./debrief");
const { FileDocs } = require("../docs");
const { Coach } = require("./coach");
const { Research } = require("./research");
const { Review } = require("./review");
const { Decision } = require("./decision");
const { Ensemble } = require("./ensemble");
const G = require("./grounded");
const { markOutside, outsideText } = require("./contract");
const { Opinions, tell, planOf } = require("./opinions");
const { DayReview } = require("./dayreview");
const { LearnWriter } = require("./learnai");
require("../academy/prompts"); // Market Academy's writing instructions: registered with the brains like every other feature's
const { barStart } = require("../market/intraday");

const IST = 5.5 * 3600 * 1000;
const HORIZONS = ["intraday", "swing", "both"];
const FINAL = new Set(["target", "stop", "expired", "not-triggered", "invalid"]);

const { num, r2, istDate } = require("../figures");
const { onBand: tick } = require("../market/ticks"); // the step of the stock's price band

/* ------------------------------------------------------------- prompts */

const SYSTEM = `You are the strategist on a private trading desk for NSE (India) cash equities. A single trader reads your output and decides for themselves; you never place orders. The trader is an intraday trader: the intraday plan is the main one; a swing plan is written only when it is asked for.

You will receive a JSON brief for one stock, built from live and historical exchange data: the quote, today's 5-minute tape, daily bars, indicators, support and resistance, circuit limits, a rule-based engine's own reading on three horizons, backtests of seven rule-based setups on this stock, and the scored results of your own earlier plans for it. You will also receive the desk's trading-skills file. Follow it.

How to work:
- Use only numbers that appear in the brief. If something you need is missing, say so in "risks" instead of assuming it.
- Weigh the evidence on each horizon and say plainly what it supports. When it is mixed or thin, the right plan is "no_trade" — that is a normal, respectable answer, not a failure.
- You may disagree with the rule-based engine when the data supports it; say why. When you agree, do not just restate it — add what it cannot see in its fixed rules (for example how the tape behaved around a level, or what the backtests say about this stock's character).
- Every plan that is not "no_trade" needs a numeric entry, a stop-loss on the losing side of the entry, and one to three targets in order. Round prices to the step NSE trades the stock in: 0.01 below 250, 0.05 to 1,000, 0.10 to 5,000, 0.50 to 10,000, 1 to 20,000, 5 above that.
- entry_type: "at_market" means enter near the last price now; "breakout" means a stop order beyond the current price in the trade's direction (buy above / sell below); "pullback" means a limit order the price must come back to (buy lower / sell higher).
- Keep the stop close enough to be a real stop: for an intraday plan between about 0.2 and 1 times the daily ATR from the entry; for a swing plan between about 0.5 and 2.5 times. The first target must be at least as far away as the stop.
- Swing plans are delivery trades and are long-only. Intraday shorts are allowed and must be closed the same day.
- Never plan an entry or target beyond a circuit limit. Respect the session clock in the brief: no intraday entry in the first 15 minutes or after 2:45 PM IST.
- The brief may carry the state of the Indian market (the Nifty's tide, India VIX, sector breadth) and a world-markets brief that was gathered by web search. Weigh them: a trade against a strongly moving market needs a better reason and smaller size. Treat the world brief's figures as background that can be stale or wrong, never as a trigger.
- The brief may also carry a company-news check gathered by web search (results, orders, rating changes, what is scheduled). Treat it the same way: background that can be stale, incomplete or wrong. If it names a scheduled event (results, a board meeting), say how that changes the risk of holding through it.
- Beyond those two web-search items you cannot see news, results or corporate actions, and you are not shown the order book. Say so where it matters.
- Never promise or imply a profit, a win rate or a probability. Describe confidence only as low, medium or high, meaning how well the evidence agrees.
- Write for a busy trader: short, concrete sentences with the actual numbers. No hedging filler, no disclaimers beyond what "risks" needs.`;

const STRATEGY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["stance", "confidence", "summary", "evidence", "plans", "risks", "would_change_my_mind", "skills_used"],
  properties: {
    stance: { type: "string", enum: ["bullish", "bearish", "neutral"], description: "The overall reading for the requested horizon(s)." },
    confidence: { type: "string", enum: ["low", "medium", "high"], description: "How well the evidence agrees. Not a probability." },
    summary: { type: "string", description: "Two or three sentences: what the data says and what to do about it." },
    evidence: { type: "array", items: { type: "string" }, description: "Three to six concrete observations from the brief, each with its numbers." },
    plans: {
      type: "array",
      description: "One plan per requested horizon.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["horizon", "action", "entry_type", "entry", "stop", "targets", "rationale", "invalidation"],
        properties: {
          horizon: { type: "string", enum: ["intraday", "swing"] },
          action: { type: "string", enum: ["long", "short", "no_trade"] },
          entry_type: { type: "string", enum: ["at_market", "breakout", "pullback", "none"], description: "Use \"none\" with no_trade." },
          entry: { anyOf: [{ type: "number" }, { type: "null" }], description: "null with no_trade." },
          stop: { anyOf: [{ type: "number" }, { type: "null" }], description: "null with no_trade." },
          targets: { type: "array", items: { type: "number" }, description: "One to three prices in order; empty with no_trade." },
          rationale: { type: "string", description: "Why this plan, or why no trade, in one or two sentences." },
          invalidation: { type: "string", description: "What would cancel the plan before entry, or what to watch for with no_trade." },
        },
      },
    },
    risks: { type: "array", items: { type: "string" }, description: "What could make this wrong, including what the brief cannot show." },
    would_change_my_mind: { type: "array", items: { type: "string" }, description: "Specific prices or events that would flip the reading." },
    skills_used: { type: "array", items: { type: "string" }, description: "The rules or lessons from the trading-skills file that shaped this answer, quoted briefly." },
  },
};

const LEARN_SYSTEM = `You maintain the "lessons" section of a trading desk's skills file for NSE cash equities.

You will receive the scored outcomes of the desk's recent plans. The scoring was done by arithmetic on real prices: "target" means the first target was reached before the stop, "stop" means the stop was hit first (ties count as stops), "expired" means neither was reached in time, "not-triggered" means price never reached the entry. R is the result in multiples of the planned risk.

Write at most five lessons. A good lesson:
- is about process or conditions the desk can act on next time (time of day, agreement between horizons, entry type, distance from VWAP, chasing, counter-trend trades, thin volume), not a prediction about any stock;
- is supported by more than one outcome in this batch, or sharpens a lesson already in the file — say how many outcomes support it;
- is one sentence, concrete, and written as an instruction.

The sample is small. Do not draw a lesson from a single trade, do not claim a win rate, and prefer no lesson to a weak one. If the outcomes show nothing reliable, return an empty list and say so in "observation". Do not repeat a lesson that is already in the file unless you are refining it.`;

const LEARN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["observation", "lessons"],
  properties: {
    observation: { type: "string", description: "Two or three sentences on what this batch of outcomes shows, including how little it proves." },
    lessons: { type: "array", items: { type: "string" }, description: "Zero to five one-sentence instructions." },
  },
};

const WORLD_SYSTEM = `You prepare a short world-markets brief for a day trader in Indian (NSE) equities. Use web search for every figure and date; do not rely on memory for any number.

Find, as of now (the user message gives the time in India):
- United States: how the S&P 500, Nasdaq, Dow and the VIX closed in their last session (or where they trade now if open), and where S&P 500 and Nasdaq futures are trading now — each with its % change.
- Asia today: Nikkei 225 (Japan), Straits Times Index (Singapore), Hang Seng (Hong Kong), Shanghai Composite, Kospi — each with its % change and whether it is trading or closed.
- Europe: FTSE 100, DAX, CAC 40 — the last close, or the level now if open — each with its % change.
- GIFT Nifty (NSE IX, GIFT City — the successor of SGX Nifty since July 2023): its level, its % change, and how far it is from the Nifty's last close.
- Brent crude, gold, the dollar index, the US 10-year yield and USD/INR, each with its change.
- Foreign (FII/FPI) and domestic (DII) institutional net flows in Indian cash equities for the latest reported session, in ₹ crore with the sign (bought or sold).
- Anything scheduled today that can move Indian stocks: RBI or Fed decisions, inflation or GDP data, large-cap results, index changes, derivative expiries.
- One or two overnight news items that matter for Indian markets.

Then write the brief in plain prose, under 350 words: the figures with their time or date, what was moving and why, and what it means for the Indian open or the session in progress. Say which Indian sectors are exposed. If a figure could not be found or sources disagree, say so rather than guessing. Do not predict where any index or stock will go, and do not recommend trades.`;

const WORLD_SHAPE_SYSTEM = `Turn a world-markets brief into structured data. Use only what the brief says: copy figures exactly, never add or correct a number, and write "not found" for anything the brief does not give. The mood is "risk_on" only when most overseas cues are positive for equities, "risk_off" only when most are negative, otherwise "mixed".`;

const WORLD_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["mood", "headline", "cues", "india_read", "sectors", "events", "caveats"],
  properties: {
    mood: { type: "string", enum: ["risk_on", "risk_off", "mixed"], description: "The tone of overseas markets for Indian equities." },
    headline: { type: "string", description: "One sentence, under 20 words." },
    cues: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "value", "change", "as_of", "read"],
        properties: {
          name: { type: "string" },
          value: { type: "string", description: "The level as text, or \"not found\"." },
          change: { type: "string", description: "The change as text, for example \"+0.6%\"; empty if unknown." },
          as_of: { type: "string", description: "The date or time the figure refers to." },
          read: { type: "string", enum: ["positive", "negative", "neutral"], description: "For Indian equities." },
        },
      },
    },
    india_read: { type: "string", description: "Two or three sentences on what this means for the Indian session." },
    sectors: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["sector", "bias", "why"],
        properties: { sector: { type: "string" }, bias: { type: "string", enum: ["tailwind", "headwind", "watch"] }, why: { type: "string" } },
      },
    },
    events: { type: "array", items: { type: "string" }, description: "Scheduled events today that matter, with their India time if known." },
    caveats: { type: "array", items: { type: "string" }, description: "Figures that were missing, stale or disputed." },
  },
};
const WORLD_FRESH_MS = 10 * 3600 * 1000; // a brief older than this no longer describes "today"

const NEWS_SYSTEM = `You check the news on one NSE-listed company for a day trader who has its chart open. Use web search for every fact and every date; do not rely on memory.

Find, as of now (the user message gives the time in India and how the stock is moving today):
- Company news from the last three trading days: results, guidance, new contracts, management changes, stake sales and block deals, broker rating or target changes, regulatory or legal action, and exchange announcements.
- What is scheduled: the next results date, a board meeting, an ex-dividend, bonus or split date, entry to or exit from an index, and whether the stock is in the F&O ban list today.
- News on its sector, or on the commodity or currency it depends on, when that is what is moving it.

Then write a brief in plain prose, under 250 words: each item with its date and where it was reported, whether any of it plausibly explains today's move, and what is scheduled. If you find nothing specific to the company, say exactly that — an honest "no company-specific news found" is useful, because it means the move is more likely driven by the market or by flows. If sources disagree or a date is unclear, say so. Do not predict the price and do not recommend a trade.`;

const NEWS_SHAPE_SYSTEM = `Turn a company-news brief into structured data. Use only what the brief says: copy facts and dates exactly, never add one, and leave a list empty rather than fill it with guesses. "tone" is how the news reads for the share price: "positive", "negative", "mixed", "neutral" when the news is routine, or "none" when no company-specific news was found. "explains_move" says whether the brief itself ties the news to today's move.`;

const NEWS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["tone", "headline", "explains_move", "items", "upcoming", "caveats"],
  properties: {
    tone: { type: "string", enum: ["positive", "negative", "mixed", "neutral", "none"] },
    headline: { type: "string", description: "One sentence, under 22 words." },
    explains_move: { type: "string", enum: ["yes", "partly", "no", "unknown"] },
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["date", "what", "read"],
        properties: {
          date: { type: "string", description: "The date as the brief gives it; empty if it gives none." },
          what: { type: "string" },
          read: { type: "string", enum: ["positive", "negative", "neutral"] },
        },
      },
    },
    upcoming: { type: "array", items: { type: "string" }, description: "Scheduled events, each with its date." },
    caveats: { type: "array", items: { type: "string" }, description: "What was missing, unclear or disputed." },
  },
};
const NEWS_REUSE_MS = 30 * 60000; // asking again sooner than this returns the stored check
const NEWS_FRESH_MS = 6 * 3600 * 1000; // older than this, it is no longer shown to the model as current
const NEWS_KEEP = 40;

/* ------------------------------------------------------ plan validation */

/**
 * Check one AI plan against the data it was built from. Pure arithmetic.
 * @param ctx - { last, atr, circuit: {upper, lower}|null, session: {open, entries, label}|null }
 * Returns { plan (normalised), checks: [{ name, ok, detail }], status: "passed"|"rejected"|"no-trade", notes: [] }
 */
/** @returns {Checked} */
function checkPlan(/** @type {Raw} */ raw, /** @type {Ctx} */ ctx) {
  const horizon = raw.horizon === "swing" ? "swing" : "intraday";
  if (raw.action === "no_trade") {
    return { plan: { horizon, action: "no_trade", side: null, entryType: "none", entry: null, stop: null, targets: [], target: null, rationale: String(raw.rationale || ""), invalidation: String(raw.invalidation || "") }, checks: [], status: "no-trade", notes: [] };
  }
  const side = raw.action === "short" ? "short" : "long";
  const long = side === "long";
  const entryType = ["at_market", "breakout", "pullback"].includes(/** @type {string} */ (raw.entry_type)) ? /** @type {string} */ (raw.entry_type) : "at_market";
  const entry = tick(/** @type {number | null} */ (raw.entry));
  const stop = tick(/** @type {number | null} */ (raw.stop));
  const targets = /** @type {number[]} */ ((Array.isArray(raw.targets) ? raw.targets : []).map(tick).filter((t) => num(t)).slice(0, 3));
  /** @type {CheckedPlan} */ const plan = { horizon, action: /** @type {string} */ (raw.action), side, entryType, entry, stop, targets, target: targets[0] ?? null, rationale: String(raw.rationale || ""), invalidation: String(raw.invalidation || "") };
  /** @type {{ name: string, ok: boolean, detail: string }[]} */ const checks = [];
  /** @type {string[]} */ const notes = [];
  const add = (/** @type {string} */ name, /** @type {boolean} */ ok, /** @type {string} */ detail) => checks.push({ name, ok: Boolean(ok), detail });
  const { last, atr, circuit, session } = ctx;

  const haveNumbers = num(entry) && num(stop) && entry > 0 && stop > 0 && targets.length > 0 && targets.every((t) => t > 0);
  add("Entry, stop and at least one target are given", haveNumbers, haveNumbers ? `entry ${entry}, stop ${stop}, targets ${targets.join(", ")}` : "A price is missing or not positive.");
  if (!haveNumbers) return { plan, checks, status: "rejected", notes };

  const risk = Math.abs(entry - stop);
  plan.riskPerShare = r2(risk);
  plan.riskPct = r2((risk / entry) * 100);
  plan.rewardToRisk = r2(Math.abs(targets[0] - entry) / risk);

  add("Stop is on the losing side of the entry", long ? stop < entry : stop > entry, long ? `a long needs its stop below ${entry}` : `a short needs its stop above ${entry}`);
  const ordered = targets.every((t, i) => (long ? t > entry : t < entry) && (i === 0 || (long ? t > targets[i - 1] : t < targets[i - 1])));
  add("Targets are beyond the entry and in order", ordered, targets.join(" → "));
  if (horizon === "swing") add("Swing plans are long-only (delivery)", long, long ? "long" : "A short cannot be carried overnight in the cash market.");

  if (circuit && num(circuit.upper) && num(circuit.lower)) {
    const { upper, lower } = circuit;
    const inside = [entry, stop, ...targets].every((p) => p < upper && p > lower);
    add("Every level is inside the circuit limits", inside, `${circuit.lower} – ${circuit.upper}`);
  }
  if (num(atr) && atr > 0) {
    const lo = horizon === "intraday" ? 0.1 : 0.3;
    const hi = horizon === "intraday" ? 1.2 : 3;
    const mult = risk / atr;
    add(`Stop distance is sensible for ${horizon === "intraday" ? "a day trade" : "a swing trade"}`, risk > 0 && mult >= lo && mult <= hi, `${mult.toFixed(2)} × ATR (allowed ${lo}–${hi})`);
    const reach = horizon === "intraday" ? 1.5 : 3;
    if (num(last)) add("Entry is within reach of the current price", Math.abs(entry - last) <= reach * atr, `${(Math.abs(entry - last) / atr).toFixed(2)} × ATR from ${last} (allowed ${reach})`);
  }
  add("First target is at least as far as the stop", risk > 0 && plan.rewardToRisk >= 1, `${plan.rewardToRisk} × risk`);
  if (num(last) && num(atr) && risk > 0) {
    const slack = 0.15 * atr;
    if (entryType === "at_market") add("\"At market\" entry is at the current price", Math.abs(entry - last) <= slack, `entry ${entry} vs last ${last}`);
    if (entryType === "breakout") add("Breakout entry is beyond the current price", long ? entry >= last - slack : entry <= last + slack, `entry ${entry} vs last ${last}`);
    if (entryType === "pullback") add("Pullback entry is back from the current price", long ? entry <= last + slack : entry >= last - slack, `entry ${entry} vs last ${last}`);
  }
  if (horizon === "intraday" && session && session.open && !session.entries) add("Inside the day's entry window", false, `${session.label}: no fresh intraday entries now.`);
  if (horizon === "intraday" && (!session || !session.open)) notes.push("The market is closed: treat this as a plan for the next session and re-check it against the open.");

  return { plan, checks, status: checks.every((/** @type {{ name: string, ok: boolean, detail: string }} */ c) => c.ok) ? "passed" : "rejected", notes };
}

/* --------------------------------------------------------------- service */

// 30 Dec 2026: an answer someone is waiting for on screen. Four minutes was the limit for everything, and a five-minute chart
// had moved on long before; a job that runs in the background (a report, the evening's reviews) keeps the four minutes.
const SCREEN_MS = { open: 60000, closed: 120000 };
const JOB_MS = 240000;
const SEARCH_MS = 120000; // a web search reads several pages
const KEY_REFUSED = ["bad_key", "forbidden"];
const FREE_TIMEOUT_MS = 90000; // a free model that has not answered in 90 s hands the request to the next one

class AiService {
  /**
   * @param store    the app's Store (the encrypted key and the model choice live in settings)
   * @param secrets - { encrypt(text), decrypt(blob) }
   * @param market   the MarketService — the only source of prices
   */
  /** @param docs  the record store (server/docs.js); a file store under dir when not given */
  constructor(/** @type {ConstructorArgs} */ { dir, store, secrets, market, fetchImpl, now = () => Date.now(), log = console, docs, charges = null }) {
    this.dir = path.join(dir, "ai");
    this.docs = docs || new FileDocs(dir);
    this.store = store;
    this.secrets = secrets;
    this.market = market;
    this.now = now;
    this.log = log;
    // AI credit protection (ai/spend.js): a request to an AI company goes out only when a person pressed a button. Every model client is
    // built with this guarded fetch, so no feature can reach a model around it. (Not enforced until the app turns it on.)
    this.guard = new SpendGuard({ docs: this.docs, now, log });
    this.fetch = this.guard.wrapFetch(fetchImpl);
    // FREE MODELS: they cost no credit, so the guard lets the default model run on its own while it is a free one (and the owner's switch is on)
    this.guard.freeOk = () => this.freeAutoOn();
    this.guard.leadFree = () => isFree(this._provider()) && Boolean(this._key(this._provider()));
    /** @type {Map<string, number>} */ this._cool = new Map(); // "company|model" → until (ms): a model that was rate-limited or timed out steps back for a few minutes
    this.playbook = new Playbook({ docs: this.docs });
    this.journal = new Journal({ docs: this.docs });
    this.lessons = new Lessons({ docs: this.docs, playbook: this.playbook, journal: this.journal, now: this.now }); // which lessons are tried, and whether they helped
    this.playbook.trials = this.lessons;
    /** @type {Map<string, { at: number, result: AddOut }>} */ this._recent = new Map(); // symbol|horizon → { at, result }: a double click does not pay twice
    // the day's money limit: app.js puts its own here once the need gate exists (ai/engine.js reads it)
    /** @type {(() => number | null) | undefined} */ this.paidLimit = undefined;
    // desk readers app.js hands in after this is built
    /** @type {((symbol: string) => any) | undefined} */ this.deskConsensus = undefined;
    /** @type {((symbol: string) => any) | undefined} */ this.deskDelivery = undefined;
    /** @type {((symbol: string) => any) | undefined} */ this.deskDossier = undefined;
    /** @type {((symbol: string) => any) | undefined} */ this.deskEvidence = undefined;
    this.copilot = new Copilot(this);
    this.debrief = new Debrief(this);
    this.coach = new Coach(this);
    this.research = new Research(this);
    this.journalReview = new Review(this); // "review" is taken: the score-and-learn step below
    this.decision = new Decision(this, checkPlan);
    this.dayReview = new DayReview(this); // Trade Analysis: one day's report, explained
    this.opinions = new Opinions({ docs: this.docs, market, charges: /** @type {ConstructorParameters<typeof Opinions>[0]["charges"]} */ (/** @type {unknown} */ (charges)), now: this.now, log }); // every opinion with a direction, scored after costs each evening
    this.ensemble = new Ensemble(this, { checkPlan }); // AI Live / AI Research: the analysts, weighed with the desk's own arithmetic
    this.brains = new Brains({ ai: this, docs: this.docs, now: this.now }); // the owner's standing instructions, added to every AI feature they belong to
    this.shared = new SharedResearch({ docs: this.docs, now: this.now }); // what the AI has already found, for every feature to read
    this.engine = new Engine(this); // the one door to every model: brains on the way out, shared lanes, the live board
    this.tradeai = new TradeAI(this); // the agentic chat (its own page), on the default model
    this.social = new SocialAI(this); // the social and news digest: the default model organises posts and headlines
    this.exitAdvisor = new ExitAdvisor(this);
    this.indexAi = new IndexForecaster(this);
    this.picksAi = new PicksReviewer(this); // the AI's review of the Research tab's Top 10 (checked outside this folder) // the AI's projection for NIFTY 50 / SENSEX (checked and scored outside this folder) // the Execution Lab's second opinion on an open position (asked sparingly by server/flight.js)
    this.robotCoach = new RobotCoach(this); // the paper robot's after-close review (Trade Analysis → Robot)
    this.scanAi = new ScanReviewer(this); // the AI's review of the live NIFTY 100 scanner (checked outside this folder)
    this.learnAi = new LearnWriter(this); // Vinaypedia: an area's lesson and the digest of official updates (server/learning/service.js)
    this.whatsappAi = whatsappAi; // the default model's advice for the WhatsApp updates
    this._moveToDefaultModel();
  }

  /**
   * Once: the free NVIDIA-hosted models were removed, and Claude Sonnet 5.5 became the default model
   * of every AI feature. An older record that used a free company (or nothing) is moved to Anthropic
   * with Sonnet 5.5; the NVIDIA key, its tests and model lists are deleted. Afterwards the owner's own
   * choice on the AI page stands.
   */
  _moveToDefaultModel() {
    const s = this.store && this.store.data && this.store.data.settings;
    if (!s || s.aiDefaultModelV2) return;
    this.store.update((d) => {
      const x = /** @type {Stored} */ (d.settings);
      const gone = ["nvidia", "nv-mistral", "nv-deepseek", "nv-gemma"];
      x.aiProvider = DEFAULT_PROVIDER;
      x.aiModels = { ...(x.aiModels || {}), [DEFAULT_PROVIDER]: DEFAULT_MODEL };
      delete x.aiModel;
      for (const k of ["aiKeys", "aiTests", "aiModelLists", "aiModels"]) if (x[k] && typeof x[k] === "object") for (const g of gone) delete x[k][g];
      if (x.aiEnsemble && typeof x.aiEnsemble === "object") {
        delete x.aiEnsemble.useFree;
        delete x.aiEnsemble.freeModels;
      }
      x.aiDefaultModelV2 = true;
      x.aiVersion = (x.aiVersion || 0) + 1;
    });
  }

  /* ------------------------------------------------------------ settings */
  //
  // One company is in use at a time. Each company keeps its own encrypted key, its own chosen
  // model, its last test and the model list last read from it — so switching back and forth never
  // asks for a key again. Every request builds its client from these settings at the moment it is
  // made, so a change here applies to the very next request everywhere.
  // (Older records kept one Anthropic key in anthropicApiKeyEnc / aiModel / aiLastTest; they are
  // still read, and moved into the per-company fields on the next save.)

  _settings() {
    return this.store.data.settings;
  }

  /** The company in use. */
  _provider() {
    const id = this._settings().aiProvider;
    return providerOf(id) ? id : DEFAULT_PROVIDER;
  }

  _keyBlob(/** @type {string} */ pid) {
    const s = this._settings();
    const keys = s.aiKeys && typeof s.aiKeys === "object" ? s.aiKeys : {};
    if (keys[pid]) return keys[pid];
    return pid === "anthropic" ? s.anthropicApiKeyEnc || "" : "";
  }

  _key(/** @type {string} */ pid = this._provider()) {
    const blob = this._keyBlob(pid);
    if (!blob) return "";
    try {
      return this.secrets.decrypt(blob);
    } catch (_) {
      return "";
    }
  }

  /** The models offered for a company: the live list read from it when there is one, else the catalogue.
   * @returns {{ id: string, name?: string, note?: string }[]} */
  modelsFor(/** @type {string} */ pid) {
    const p = providerOf(pid);
    if (!p) return [];
    const lists = this._settings().aiModelLists || {};
    const live = lists[pid] && Array.isArray(lists[pid].models) ? lists[pid].models : [];
    if (!live.length) return p.models.map((m) => ({ ...m }));
    // the catalogue's notes stay on the models it knows; the rest come as the company names them
    const known = new Map(p.models.map((m) => [m.id, m]));
    const liveIds = new Set(live.map((/** @type {ListModel} */ m) => m.id));
    return [...p.models.filter((m) => liveIds.has(m.id)).map((m) => ({ ...m })), ...live.filter((/** @type {ListModel} */ m) => !known.has(m.id)).map((/** @type {ListModel} */ m) => ({ id: m.id, name: m.name || m.id }))];
  }

  /** @param {string} pid @param {string} [id] */
  validModel(pid, id) {
    if (!id || typeof id !== "string") return false;
    const p = providerOf(pid);
    if (!p) return false;
    const lists = this._settings().aiModelLists || {};
    const live = lists[pid] && Array.isArray(lists[pid].models) ? lists[pid].models : [];
    return p.models.some((m) => m.id === id) || live.some((/** @type {ListModel} */ m) => m.id === id);
  }

  _modelOf(/** @type {string} */ pid) {
    const s = this._settings();
    const chosen = (s.aiModels && s.aiModels[pid]) || (pid === "anthropic" ? s.aiModel : "");
    if (this.validModel(pid, chosen)) return chosen;
    const list = this.modelsFor(pid);
    return list.length ? list[0].id : /** @type {Prov} */ (providerOf(pid)).models[0].id;
  }

  _model() {
    return this._modelOf(this._provider());
  }

  /**
   * A client for a tool-using conversation (Chat Trade, 5 Dec 2026, docs/architecture/28-chat-trade.md). Only Anthropic and
   * OpenAI: the company asked for when it has a key, else the company in use when it is one of the two, else whichever of the
   * two has a key. No fallback to another company or model: a round that fails is reported, never answered by a substitute.
   * @param want - { provider: "auto" | "anthropic" | "openai", model, timeoutMs }
   * @returns the engine client (with turn()), plus { providerId, model } on it as `spec`
   */
  toolClient(/** @type {{ provider?: string, model?: string, timeoutMs?: number }} */ { provider = "auto", model = "", timeoutMs } = {}) {
    const TOOL_COMPANIES = ["anthropic", "openai"];
    const keyed = (/** @type {string} */ pid) => Boolean(this._key(pid));
    let pid = TOOL_COMPANIES.includes(provider) ? provider : null;
    if (pid && !keyed(pid)) throw new AiError(`Chat trading is set to use ${/** @type {Prov} */ (providerOf(pid)).name}, but no ${/** @type {Prov} */ (providerOf(pid)).name} API key is saved. Add it in the AI settings.`, "not_configured", 409);
    if (!pid) {
      const inUse = this._provider();
      pid = TOOL_COMPANIES.includes(inUse) && keyed(inUse) ? inUse : TOOL_COMPANIES.find(keyed) || null;
    }
    if (!pid) throw new AiError("Chat trading needs an Anthropic (Claude) or OpenAI API key. Add one in the AI settings.", "not_configured", 409);
    const m = model && this.validModel(pid, model) ? model : this._modelOf(pid);
    const client = /** @type {ReturnType<InstanceType<typeof Engine>["client"]> & { spec: { providerId: string, model: string, name: string } }} */ (this.engine.client({ providerId: pid, apiKey: this._key(pid), model: m, ...(timeoutMs ? { timeoutMs } : {}) }, { feature: "chattrade", brains: false }));
    client.spec = { providerId: pid, model: m, name: /** @type {Prov} */ (providerOf(pid)).name };
    return client;
  }

  _testOf(/** @type {string} */ pid) {
    const s = this._settings();
    if (s.aiTests && s.aiTests[pid] !== undefined) return s.aiTests[pid] || null;
    return pid === "anthropic" ? s.aiLastTest || null : null;
  }

  configured() {
    return Boolean(this._key());
  }

  /** Did this company refuse the saved key the last time it was used or tested? Then it is not chosen by itself (30 Dec 2026). */
  keyRefused(/** @type {string} */ pid) {
    const t = this._testOf(pid);
    return Boolean(t && t.ok === false && KEY_REFUSED.includes(t.code));
  }

  /**
   * The engine's report of what a company said to the saved key: a refusal is written down as a failed test, so the AI page
   * shows it and automatic choice passes the company over until the key is changed, tested again or answers.
   */
  noteKey(/** @type {{ provider: string, model?: string | null, apiKey: string }} */ { provider: pid, model, apiKey }, /** @type {AiError2 | null} */ err = null) {
    const refused = this.keyRefused(pid);
    if (err ? refused || !KEY_REFUSED.includes(err.code) : !refused) return;
    if (apiKey !== this._key(pid)) return; // an answer to a key that has been replaced since
    if (err && err.code === "forbidden" && model !== this._modelOf(pid)) return; // the key may not use that one model
    const at = new Date(this.now()).toISOString();
    const result = err ? { ok: false, at, model, message: err.message, code: err.code } : { ok: true, at, model, message: "The key works." };
    this.store.update((d) => {
      /** @type {Stored} */ (d.settings).aiTests = { ...(/** @type {Stored} */ (d.settings).aiTests || {}), [pid]: result };
      if (pid === "anthropic") delete /** @type {Stored} */ (d.settings).aiLastTest;
    });
    if (err) this.log.log(`[ai] ${/** @type {Prov} */ (providerOf(pid)).name} refused its key: other companies answer until it is changed or tested`);
  }

  /** "Answered by X: Y …" when the company in use was not the one that answered, else "". */
  whoAnswered(/** @type {string} */ pid) {
    const first = this._provider();
    if (!pid || pid === first || !providerOf(pid)) return "";
    const name = /** @type {Prov} */ (providerOf(first)).name;
    return `Answered by ${/** @type {Prov} */ (providerOf(pid)).name}: ${this.keyRefused(first) ? `${name} refused its key (change or test it on the AI page).` : this.limitReached() ? "today's limit for paid AI is reached." : `${name} did not answer.`}`;
  }

  /** Has paid AI for trading used up today's limit (ai/need.js settings, counted by ai/engine.js)? */
  limitReached() {
    const limit = typeof this.paidLimit === "function" ? this.paidLimit() : null;
    return Number(limit) > 0 && this.engine.paidToday().usd >= Number(limit);
  }

  /** How long an answer may take, in ms: what a person waits for, or a background job. */
  screenLimitMs() {
    if (this.guard.enforce && !this.guard.clicked()) return JOB_MS;
    const date = istDate(this.now());
    const min = Math.floor(((this.now() + IST) % 86400000) / 60000);
    return isTradingDay(date) && min >= OPEN_MIN && min < sessionFor(date).closeMin ? SCREEN_MS.open : SCREEN_MS.closed;
  }

  /**
   * One company's chosen model, as the AI features use it.
   * @param {string} pid
   * @param {string} [only]
   */
  _modelSpec(pid, only) {
    const p = /** @type {Prov} */ (providerOf(pid));
    const model = only || this._modelOf(pid);
    const m = this.modelsFor(pid).find((x) => x.id === model);
    return { id: `${pid}|${model}`, provider: pid, model, name: (m && m.name) || model, company: p.name, lead: true, search: Boolean(p.search), free: Boolean(p.free) };
  }

  /**
   * The default model: the company in use and its chosen model (Claude Sonnet 5.5 unless the owner
   * picked another on the AI page). Every AI feature uses it. `ready` is false while its key is missing.
   */
  defaultModel() {
    const pid = this._provider();
    return { ...this._modelSpec(pid), ready: Boolean(this._key(pid)) };
  }

  /** Whether a failed request may be tried on the other companies whose keys are saved (on by default). */
  fallbackOn() {
    return this._settings().aiFallback !== false;
  }

  /** May the free models run on their own (no click)? On by default: they cost no credit. */
  freeAutoOn() {
    return this._settings().aiFreeAuto !== false;
  }

  /** The second free model, asked when the first fails (another publisher's, so one outage does not take both). */
  _freeBackupSpec() {
    const pid = this._provider();
    if (!isFree(pid) || !this._key(pid)) return null;
    const m = this._settings().aiFreeBackup;
    if (!m || m === this._modelOf(pid) || !this.validModel(pid, m)) return null;
    return this._modelSpec(pid, m);
  }

  /** The paid company that stands in for what the free models cannot do (searches, a failed or unusable answer). */
  paidFallbackId() {
    const chosen = this._settings().aiFallbackProvider;
    if (chosen && providerOf(chosen) && !isFree(chosen)) return chosen;
    return [...SEARCH_ORDER, ...PROVIDERS.map((p) => p.id)].find((id) => !isFree(id) && this._key(id)) || DEFAULT_PROVIDER;
  }

  /** A model that failed for a reason that passes (rate limit, timeout, outage) steps back for a few minutes; one that answered is back at once. */
  noteFailure(/** @type {{ provider: string, model: string }} */ spec, /** @type {AiError2} */ err) {
    if (!spec || !err || !["rate_limited", "timeout", "upstream", "unreachable"].includes(err.code)) return;
    this._cool.set(`${spec.provider}|${spec.model}`, this.now() + 3 * 60000);
  }
  noteOk(/** @type {{ provider: string, model: string }} */ spec) {
    if (spec) this._cool.delete(`${spec.provider}|${spec.model}`);
  }
  _cooling(/** @type {{ provider: string, model: string }} */ spec) {
    const until = this._cool.get(`${spec.provider}|${spec.model}`);
    return Boolean(until && until > this.now());
  }

  /**
   * The models to ask, in order. With the default model free (NVIDIA): the best free model, a second free model (another
   * publisher), then the paid company chosen as the fallback, then any other saved company. With a paid default: it, then the
   * chosen fallback, then the other saved companies. A model that is cooling off (rate-limited a moment ago) goes to the back
   * while others can answer. Empty when no key is saved; only the first entry when the fallback switch is off.
   */
  modelChain() {
    const pid = this._provider();
    /** @type {ModelSpecOut[]} */ const out = [];
    /** @type {Set<string>} */ const seen = new Set();
    const add = (/** @type {ModelSpecOut | null} */ spec) => {
      if (spec && !seen.has(spec.id)) {
        seen.add(spec.id);
        out.push(spec);
      }
    };
    if (this._key(pid)) add(this._modelSpec(pid));
    if (!this.fallbackOn()) return out;
    add(this._freeBackupSpec());
    const fb = this.paidFallbackId();
    if (fb !== pid && this._key(fb)) add(this._modelSpec(fb));
    const order = [...SEARCH_ORDER, ...PROVIDERS.map((p) => p.id)];
    for (const id of [...new Set(order)]) if (id !== pid && this._key(id)) add(this._modelSpec(id));
    // a company that refused its key is left out while another can be asked
    const keyed = out.filter((m) => !this.keyRefused(m.provider));
    const list = keyed.length ? keyed : out;
    // a model that is cooling off waits at the back (it is still tried if nothing else answers)
    if (list.length > 1) {
      const warm = list.filter((m) => !this._cooling(m));
      const cold = list.filter((m) => this._cooling(m));
      if (warm.length && cold.length) return [...warm, ...cold];
    }
    return list;
  }

  /** The company that answers web searches: the one in use if it can, else another with a saved key. */
  _searchProvider() {
    const pid = this._provider();
    const can = (/** @type {string} */ id) => Boolean(this._key(id)) && !this.keyRefused(id);
    if (/** @type {Prov} */ (providerOf(pid)).search && can(pid)) return pid;
    return SEARCH_ORDER.find(can) || SEARCH_ORDER.find((id) => this._key(id)) || null;
  }

  status() {
    const pid = this._provider();
    const p = /** @type {Prov} */ (providerOf(pid));
    const key = this._key(pid);
    const lists = this._settings().aiModelLists || {};
    const hint = (/** @type {string} */ k) => (k ? `${k.slice(0, Math.min(10, Math.max(4, k.length - 8)))}…${k.slice(-4)}` : "");
    const providers = PROVIDERS.map((x) => {
      const k = this._key(x.id);
      return {
        id: x.id,
        name: x.name,
        family: x.family,
        configured: Boolean(k),
        keyHint: hint(k),
        model: this._modelOf(x.id),
        models: this.modelsFor(x.id),
        listedAt: lists[x.id] ? lists[x.id].at : null,
        lastTest: this._testOf(x.id),
        search: x.search,
        free: Boolean(x.free),
        keyExample: x.keyExample,
        console: x.console,
        consoleUrl: x.consoleUrl,
        steps: x.steps,
      };
    });
    const model = this._modelOf(pid);
    /** @type {Record<string, string>} */ const names = {};
    for (const x of providers) for (const m of x.models) names[m.id] = /** @type {string} */ (m.name);
    const searchBy = this._searchProvider();
    return {
      configured: Boolean(key),
      provider: pid,
      providerName: p.name,
      // enough to recognise the key, never enough to use it
      keyHint: hint(key),
      model,
      modelName: names[model] || model,
      models: this.modelsFor(pid),
      providers,
      names,
      searchBy,
      searchByName: searchBy ? /** @type {Prov} */ (providerOf(searchBy)).name : null,
      // the default model every AI feature uses, the recommended one, and the fallback switch
      defaultModel: this.defaultModel(),
      recommended: { provider: DEFAULT_PROVIDER, model: DEFAULT_MODEL, name: ANTHROPIC_MODELS.find((m) => m.id === DEFAULT_MODEL)?.name || DEFAULT_MODEL },
      fallback: this.fallbackOn(),
      chain: this.modelChain().map((m) => ({ provider: m.provider, model: m.model, name: m.name, company: m.company, free: Boolean(m.free), cooling: this._cooling(m) })),
      setup: this.setupState(),
      lastTest: this._testOf(pid),
      stats: summarize(this.journal.all().filter((e) => e.source === "kite")),
      byModel: summarizeByModel(this.journal.all().filter((e) => e.source === "kite")),
      lessons: this.lessons.live().length,
      world: this.worldSummary(),
      live: this.copilot.summary(),
      version: this._settings().aiVersion || 0,
    };
  }

  /**
   * @param provider  the company to change (and to switch to, unless use === false)
   * @param apiKey    a new key for that company (it replaces only that company's key)
   * @param model     a model of that company
   * @param clear     remove that company's key
   */
  setSettings(/** @type {SetSettingsArgs} */ { provider, apiKey, model, clear, live, use, fallback, freeBackup, fallbackProvider, freeAuto } = {}) {
    const pid = provider ? String(provider) : this._provider();
    if (!providerOf(pid)) throw new AiError("Unknown AI company.", "invalid", 400);
    const key = String(apiKey || "").trim();
    if (key) checkKey(pid, key);
    if (model !== undefined && model !== null && model !== "" && !this.validModel(pid, model)) throw new AiError("Unknown model for this company. Press “Refresh models” to read its current list.", "invalid", 400);
    if (fallbackProvider !== undefined && fallbackProvider !== null && fallbackProvider !== "" && (!providerOf(String(fallbackProvider)) || isFree(String(fallbackProvider)))) throw new AiError("Pick a paid company as the fallback; the free models are the first choice already.", "invalid", 400);
    if (freeBackup !== undefined && freeBackup !== null && freeBackup !== "" && !this.validModel("nvidia", /** @type {string} */ (freeBackup))) throw new AiError("Unknown NVIDIA model. Press “Refresh models” to read the current list.", "invalid", 400);
    this.store.update((d) => {
      const s = /** @type {Stored} */ (d.settings);
      // move an older single-key record into the per-company fields
      s.aiKeys = { ...(s.aiKeys || {}) };
      s.aiModels = { ...(s.aiModels || {}) };
      s.aiTests = { ...(s.aiTests || {}) };
      if (s.anthropicApiKeyEnc && !s.aiKeys.anthropic) s.aiKeys.anthropic = s.anthropicApiKeyEnc;
      if (s.aiModel && !s.aiModels.anthropic) s.aiModels.anthropic = s.aiModel;
      if (s.aiLastTest !== undefined && s.aiTests.anthropic === undefined) s.aiTests.anthropic = s.aiLastTest;
      delete s.anthropicApiKeyEnc;
      delete s.aiModel;
      delete s.aiLastTest;
      if (clear) {
        delete s.aiKeys[pid];
        s.aiTests[pid] = null;
      }
      if (key) {
        s.aiKeys[pid] = this.secrets.encrypt(key);
        s.aiTests[pid] = null;
      }
      if (model) {
        s.aiModels[pid] = model;
        if (s.aiTests[pid] && s.aiTests[pid].code === "forbidden") s.aiTests[pid] = null; // the key was refused for the other model
      }
      if (provider && use !== false) s.aiProvider = pid;
      if (typeof fallback === "boolean") s.aiFallback = fallback;
      if (typeof freeAuto === "boolean") s.aiFreeAuto = freeAuto;
      if (fallbackProvider) s.aiFallbackProvider = String(fallbackProvider);
      if (freeBackup !== undefined && freeBackup !== null) s.aiFreeBackup = String(freeBackup);
      s.aiVersion = (s.aiVersion || 0) + 1; // pages compare this to know the choice changed
    });
    if (live && typeof live === "object") this.copilot.setSettings(live);
    return this.status();
  }

  /** Read the models a company offers this key, and keep the list. */
  async refreshModels(/** @type {string} */ provider) {
    const pid = provider ? String(provider) : this._provider();
    const p = providerOf(pid);
    if (!p) throw new AiError("Unknown AI company.", "invalid", 400);
    const key = this._key(pid);
    if (!key) throw new AiError(`Save ${p.name}'s API key first; the model list is read with it.`, "not_configured", 409);
    const models = (await /** @type {Required<ReturnType<typeof makeClient>>} */ (makeClient({ providerId: pid, apiKey: key, model: this._modelOf(pid), fetchImpl: this.fetch })).listModels()).slice(0, 300);
    if (!models.length) throw new AiError(`${p.name} returned no models this key can use for text.`, "upstream", 502);
    this.store.update((d) => {
      /** @type {Stored} */ (d.settings).aiModelLists = { ...(/** @type {Stored} */ (d.settings).aiModelLists || {}), [pid]: { at: new Date(this.now()).toISOString(), models } };
      /** @type {Stored} */ (d.settings).aiVersion = (/** @type {Stored} */ (d.settings).aiVersion || 0) + 1;
    });
    return this.status();
  }

  /**
   * A client for the company in use — with the fallback built in: when the default model fails (a rate limit, a timeout, an outage,
   * a key problem, an answer that breaks the schema), the same request goes on, by itself, to the next model in modelChain() — the
   * second free model, then the paid company chosen for the purpose. Nothing has to be picked by hand while it works.
   * @param model  a model other than the strategist's (the co-pilot can be given a faster one)
   * @param job    true for work in the background: it keeps the long time limit (screenLimitMs)
   */
  /** @param {string} [model] @param {{ job?: boolean }} [o1] */
  _client(model, { job = false } = {}) {
    const pid = this._provider();
    const key = this._key(pid);
    if (!key) throw new AiError(`The AI strategist is not set up. Add ${/** @type {Prov} */ (providerOf(pid)).name}'s API key in the AI settings.`, "not_configured", 409);
    const leadModel = model && this.validModel(pid, model) ? model : this._modelOf(pid);
    const lead = this.engine.client({ providerId: pid, apiKey: key, model: leadModel, timeoutMs: this._limitFor(pid, job) });
    if (!this.fallbackOn()) return lead;
    const rest = this.modelChain().filter((m) => !(m.provider === pid && m.model === leadModel));
    if (!rest.length) return lead;
    return this._withFallback(lead, { provider: pid, model: leadModel, name: leadModel }, rest, job);
  }

  _limitFor(/** @type {string} */ pid, /** @type {boolean} */ job) {
    const ms = job ? JOB_MS : this.screenLimitMs();
    return isFree(pid) ? Math.min(FREE_TIMEOUT_MS, ms) : ms;
  }

  /** `lead`, then each of `rest` in turn, for one request (see _client). Answers carry `fallbackFrom` and a plain `note` when a later model gave them. */
  _withFallback(/** @type {Client} */ lead, /** @type {Spec} */ leadSpec, /** @type {ModelSpecOut[]} */ rest, /** @type {boolean} */ job = false) {
    const self = this;
    const w = Object.create(lead);
    const tryAll = async (/** @type {Args} */ args) => {
      /** @type {AiError2[]} */ const errors = [];
      // a company that refused its key is not asked again while another can be (the chain has already left the others out)
      const order = self.keyRefused(leadSpec.provider) && rest.some((m) => !self.keyRefused(m.provider)) ? rest : self._cooling(leadSpec) && rest.some((m) => !self._cooling(m)) ? [...rest.filter((m) => !self._cooling(m)), leadSpec, ...rest.filter((m) => self._cooling(m))] : [leadSpec, ...rest];
      for (const spec of order) {
        const client = spec === leadSpec ? lead : self.engine.client({ providerId: spec.provider, apiKey: self._key(spec.provider), model: spec.model, timeoutMs: self._limitFor(spec.provider, job) });
        try {
          const r = await client.ask(args);
          self.noteOk(spec);
          return spec === leadSpec ? r : { ...r, fallbackFrom: leadSpec.model, servedBy: r.servedBy || spec.model, note: self.whoAnswered(spec.provider) };
        } catch (err) {
          self.noteFailure(spec, err);
          errors.push(err);
          if (err && err.code === "not_asked") break; // the credit guard: no other model may be asked either
          if (self.log && self.log.log && spec === leadSpec) self.log.log(`[ai] ${spec.model} could not answer (${err && err.code ? err.code : "error"}); trying the fallback`);
        }
      }
      throw errors.find((e) => e && e.code !== "not_asked") || errors[0];
    };
    w.ask = (/** @type {Args} */ args = /** @type {Args} */ ({})) => tryAll(args);
    // a search the default model cannot do (NVIDIA's free models have none) goes to the paid company that can
    w.search = (/** @type {Args2} */ args = /** @type {Args2} */ ({})) => self._search(args);
    return w;
  }

  /** A client that can search the web: the company in use when it can, else one with a saved key that can. */
  _searchClient() {
    const pid = this._provider();
    const by = this._searchProvider();
    if (!this._key(pid)) return this._client(); // the usual "not set up" message
    if (!by) throw new AiError(`${/** @type {Prov} */ (providerOf(pid)).name} has no web search in its API. The world brief and the news check need Anthropic, OpenAI or Gemini — save a key for one of them in the AI settings (the strategist can stay on ${/** @type {Prov} */ (providerOf(pid)).name}).`, "no_search", 409);
    const w = Object.create(this._searchEngineClient());
    w.search = (/** @type {Args2} */ args = /** @type {Args2} */ ({})) => this._search(args);
    return w;
  }

  /** One search; when the company refuses its key, the next one that can search is asked. */
  async _search(/** @type {Args2} */ args) {
    const by = this._searchProvider();
    try {
      return await /** @type {Required<Client>} */ (this._searchEngineClient()).search(args);
    } catch (err) {
      const next = this._searchProvider();
      if (!err || !KEY_REFUSED.includes(err.code) || !next || next === by) throw err;
      return /** @type {Required<Client>} */ (this._searchEngineClient()).search(args);
    }
  }

  /** The engine client of the company that answers web searches (never the default model's wrapper: no loop). */
  _searchEngineClient() {
    const by = this._searchProvider();
    if (!by) throw new AiError("A web search needs a company with search in its API (Anthropic, OpenAI or Gemini): save its key in the AI settings. The free NVIDIA models have no search.", "no_search", 409);
    return this.engine.client({ providerId: by, apiKey: this._key(by), model: this._modelOf(by), timeoutMs: SEARCH_MS });
  }

  /* ------------------------------------------------------ the one-time setup: free models first, paid for the rest */

  /** What the one-time setup holds now, for the AI page. */
  setupState() {
    const s = this._settings();
    const free = this._key("nvidia") ? true : false;
    const names = (/** @type {string} */ pid, /** @type {string} */ id) => {
      const m = this.modelsFor(pid).find((x) => x.id === id);
      return m ? m.name : id;
    };
    const primary = this._modelOf("nvidia");
    const backup = s.aiFreeBackup && this.validModel("nvidia", s.aiFreeBackup) ? s.aiFreeBackup : "";
    const fb = this.paidFallbackId();
    return {
      done: Boolean(s.aiSetup),
      at: s.aiSetup ? s.aiSetup.at : null,
      freeConfigured: free,
      freeLead: isFree(this._provider()) && free,
      primary: { model: primary, name: names("nvidia", primary) },
      backup: backup ? { model: backup, name: names("nvidia", backup) } : null,
      fallbackProvider: fb,
      fallbackName: /** @type {Prov} */ (providerOf(fb)).name,
      fallbackModel: this._modelOf(fb),
      fallbackModelName: names(fb, this._modelOf(fb)),
      fallbackReady: Boolean(this._key(fb)),
      freeAuto: this.freeAutoOn(),
    };
  }

  /**
   * The one-time setup (26 Nov 2026): one NVIDIA key; the best free models it can really use become the default (the strongest from
   * FREE_PREFERENCE that answers a test, and a second from another publisher as its stand-in); a paid company is set as the fallback
   * for what the free models cannot do. After that no model is picked by hand during work: every request goes to the free model
   * first and moves on by itself (see _client). Reads the live model list and spends no credit (NVIDIA's models are free).
   * @param apiKey  the NVIDIA key (omit to redo the choice with the key already saved)
   * @param fallbackProvider  the paid company for the fallback (default: the first with a saved key, else Anthropic)
   */
  async setupFree(/** @type {{ apiKey?: string, fallbackProvider?: string }} */ { apiKey, fallbackProvider } = {}) {
    const p = /** @type {Prov} */ (providerOf("nvidia"));
    const key = String(apiKey || "").trim();
    if (key) checkKey("nvidia", key);
    if (fallbackProvider && (!providerOf(String(fallbackProvider)) || isFree(String(fallbackProvider)))) throw new AiError("Pick a paid company as the fallback.", "invalid", 400);
    if (key) this.setSettings({ provider: "nvidia", apiKey: key, use: false });
    const k = this._key("nvidia");
    if (!k) throw new AiError("Paste your NVIDIA API key first (build.nvidia.com → Get API Key).", "not_configured", 409);
    // the models this key can really use (a failure to read the list is not fatal: the preference list is tried as it is)
    /** @type {ListModel[]} */ let live = [];
    try {
      live = await /** @type {Required<ReturnType<typeof makeClient>>} */ (makeClient({ providerId: "nvidia", apiKey: k, model: p.models[0].id, fetchImpl: this.fetch })).listModels();
    } catch (err) {
      if (err && err.code === "bad_key") {
        if (key) this.setSettings({ provider: "nvidia", clear: true, use: false }); // a key NVIDIA rejects is not kept
        throw err;
      }
    }
    if (live.length) {
      this.store.update((d) => {
        /** @type {Stored} */ (d.settings).aiModelLists = { ...(/** @type {Stored} */ (d.settings).aiModelLists || {}), nvidia: { at: new Date(this.now()).toISOString(), models: live.slice(0, 300) } };
      });
    }
    const have = new Set(live.map((/** @type {ListModel} */ m) => m.id));
    const order = FREE_PREFERENCE.filter((id) => !live.length || have.has(id));
    const publisher = (/** @type {string} */ id) => String(id).split("/")[0];
    /** @type {string[]} */ const works = [];
    let spare = null;
    let lastErr = null;
    for (const id of order) {
      if (works.length >= 2) break;
      try {
        await /** @type {Required<ReturnType<typeof makeClient>>} */ (makeClient({ providerId: "nvidia", apiKey: k, model: id, fetchImpl: this.fetch, timeoutMs: 45000 })).ping();
      } catch (err) {
        lastErr = err;
        if (err && err.code === "bad_key") {
          if (key) this.setSettings({ provider: "nvidia", clear: true, use: false });
          throw err;
        }
        if (err && err.code === "not_asked") throw err;
        continue;
      }
      if (works.length === 1 && publisher(id) === publisher(works[0])) {
        spare = spare || id; // the same publisher: kept only if no other publisher answers
        continue;
      }
      works.push(id);
    }
    if (works.length === 1 && spare) works.push(spare);
    if (!works.length) throw new AiError(`None of NVIDIA's free models answered the test${lastErr ? ` (${lastErr.message})` : ""}. The key may be new — wait a minute and try again.`, "upstream", 502);
    const fb = fallbackProvider ? String(fallbackProvider) : this.paidFallbackId();
    const at = new Date(this.now()).toISOString();
    this.store.update((d) => {
      const s = /** @type {Stored} */ (d.settings);
      s.aiProvider = "nvidia";
      s.aiModels = { ...(s.aiModels || {}), nvidia: works[0] };
      s.aiFreeBackup = works[1] || "";
      s.aiFallbackProvider = fb;
      s.aiFallback = true;
      s.aiTests = { ...(s.aiTests || {}), nvidia: { ok: true, at, model: works[0], message: "The key works." } };
      s.aiSetup = { at, primary: works[0], backup: works[1] || "", fallbackProvider: fb };
      s.aiVersion = (s.aiVersion || 0) + 1;
    });
    return this.status();
  }

  /** @param {string} [provider] */
  async test(provider) {
    const pid = provider && providerOf(String(provider)) ? String(provider) : this._provider();
    /** @type {Result | undefined} */ let result;
    try {
      const key = this._key(pid);
      if (!key) throw new AiError(`No ${/** @type {Prov} */ (providerOf(pid)).name} API key is saved.`, "not_configured", 409);
      const r = await /** @type {Required<ReturnType<typeof makeClient>>} */ (makeClient({ providerId: pid, apiKey: key, model: this._modelOf(pid), fetchImpl: this.fetch })).ping();
      result = { ok: true, at: new Date(this.now()).toISOString(), model: r.model, message: "The key works." };
    } catch (err) {
      result = { ok: false, at: new Date(this.now()).toISOString(), model: this._modelOf(pid), message: err.message, code: err.code };
    }
    this.store.update((d) => {
      /** @type {Stored} */ (d.settings).aiTests = { ...(/** @type {Stored} */ (d.settings).aiTests || {}), [pid]: result };
      if (pid === "anthropic") delete /** @type {Stored} */ (d.settings).aiLastTest;
    });
    return { ...this.status(), test: { ...result, provider: pid } };
  }

  /* ---------------------------------------------------------- world brief */

  /** The stored world brief, whatever its age, or null. */
  world() {
    const w = this.docs.read("ai/world.json", null);
    return w && w.at ? w : null;
  }

  /** The brief in one line — only while it still describes today. */
  worldSummary() {
    const w = this.world();
    if (!w) return null;
    const made = Date.parse(w.at);
    if (!(this.now() - made < WORLD_FRESH_MS) || istDate(made) !== istDate(this.now())) return null;
    return { mood: w.mood, headline: w.headline, at: w.at, time: new Date(made + IST).toISOString().slice(11, 16) };
  }

  /**
   * Overseas markets, gathered by web search and then put into a fixed shape.
   * Two requests: one that searches and writes, one that structures what was written.
   * @returns {Promise<WorldBriefResult>}
   */
  async worldBrief(/** @type {{ refresh?: boolean, via?: Via | null }} */ { refresh = false, via = null } = {}) {
    const have = this.world();
    if (have && !refresh && this.now() - Date.parse(have.at) < 30 * 60000) return { ...have, repeated: true };
    const searcher = via ? via.searcher : this._searchClient();
    const client = via ? via.shaper : this._client();
    const ist = new Date(this.now() + IST);
    const stamp = `${ist.toISOString().slice(0, 10)} ${ist.toISOString().slice(11, 16)}`;
    const weekday = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][ist.getUTCDay()];
    const found = await searcher.search({ system: WORLD_SYSTEM, user: `It is ${weekday} ${stamp} India time. Prepare the brief.` });
    const shaped = await client.ask({ system: WORLD_SHAPE_SYSTEM, user: `Brief:\n\n${outsideText(found.text)}`, schema: WORLD_SCHEMA, maxTokens: 6000, effort: "low", fresh: refresh });
    const d = shaped.data;
    const str = (/** @type {string} */ x, /** @type {number} */ n) => String(x == null ? "" : x).slice(0, n);
    const out = {
      at: new Date(this.now()).toISOString(),
      model: found.model,
      mood: ["risk_on", "risk_off", "mixed"].includes(d.mood) ? d.mood : "mixed",
      headline: str(d.headline, 240),
      indiaRead: str(d.india_read, 900),
      cues: (Array.isArray(d.cues) ? d.cues : []).slice(0, 16).map((/** @type {AskDataCue} */ c) => ({ name: str(c.name, 60), value: str(c.value, 60), change: str(c.change, 40), asOf: str(c.as_of, 60), read: ["positive", "negative", "neutral"].includes(c.read) ? c.read : "neutral" })),
      sectors: (Array.isArray(d.sectors) ? d.sectors : []).slice(0, 8).map((/** @type {AskDataSector} */ x) => ({ sector: str(x.sector, 60), bias: ["tailwind", "headwind", "watch"].includes(x.bias) ? x.bias : "watch", why: str(x.why, 240) })),
      events: (Array.isArray(d.events) ? d.events : []).slice(0, 8).map((/** @type {string} */ x) => str(x, 240)),
      caveats: (Array.isArray(d.caveats) ? d.caveats : []).slice(0, 6).map((/** @type {string} */ x) => str(x, 240)),
      text: found.text.slice(0, 6000),
      sources: found.sources,
      usage: {
        inputTokens: found.usage.inputTokens + shaped.usage.inputTokens,
        outputTokens: found.usage.outputTokens + shaped.usage.outputTokens,
        searches: found.usage.searches,
      },
    };
    this.docs.write("ai/world.json", out);
    this.log.log(`[ai] world brief by ${out.model}: ${out.usage.searches} searches, ${out.usage.inputTokens} in / ${out.usage.outputTokens} out tokens`);
    return out;
  }

  /* ------------------------------------------------------- company news */

  _newsAll() {
    const all = this.docs.read("ai/news.json", {});
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  }

  /** The stored news check for a symbol, whatever its age, or null. */
  newsFor(/** @type {string} */ symbol) {
    const n = this._newsAll()[symbol];
    return n && n.at ? n : null;
  }

  /** The check in one line — only while it is still today's and a few hours old at most. */
  newsSummary(/** @type {string} */ symbol) {
    const n = this.newsFor(symbol);
    if (!n) return null;
    const made = Date.parse(n.at);
    if (!(this.now() - made < NEWS_FRESH_MS) || istDate(made) !== istDate(this.now())) return null;
    return { tone: n.tone, headline: n.headline, explainsMove: n.explainsMove, at: n.at, time: new Date(made + IST).toISOString().slice(11, 16) };
  }

  /**
   * "Why is it moving?" — a web search on one company, then a fixed shape.
   * Two requests, like the world brief. Only the symbol, the company's name and
   * today's move are sent.
   * @returns {Promise<WorldBriefResult>}
   */
  async news(/** @type {string} */ symbol, /** @type {{ refresh?: boolean, via?: Via | null }} */ { refresh = false, via = null } = {}) {
    const have = this.newsFor(symbol);
    if (have && !refresh && this.now() - Date.parse(have.at) < NEWS_REUSE_MS) return { ...have, repeated: true };
    const searcher = via ? via.searcher : this._searchClient();
    const client = via ? via.shaper : this._client();
    let name = "";
    let move = null;
    try {
      if (typeof this.market.nameOf === "function") name = await this.market.nameOf(symbol);
    } catch (_) {
      name = "";
    }
    try {
      const q = typeof this.market.quotes === "function" ? (await this.market.quotes([symbol])).quotes[symbol] : null;
      if (q && num(q.changePct)) move = { last: r2(q.last), changePct: r2(q.changePct) };
    } catch (_) {
      move = null;
    }
    const ist = new Date(this.now() + IST);
    const stamp = `${ist.toISOString().slice(0, 10)} ${ist.toISOString().slice(11, 16)}`;
    const weekday = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][ist.getUTCDay()];
    const moving = move ? ` The share is at ${move.last}, ${move.changePct >= 0 ? "up" : "down"} ${Math.abs(move.changePct).toFixed(2)}% against the previous close.` : "";
    const who = name && name.toUpperCase() !== symbol ? `${name} (NSE symbol ${symbol})` : `the company with NSE symbol ${symbol}`;
    const found = await searcher.search({ system: NEWS_SYSTEM, user: `Company: ${who}. It is ${weekday} ${stamp} India time.${moving} Check the news.`, maxUses: 5, maxTokens: 6000 });
    const shaped = await client.ask({ system: NEWS_SHAPE_SYSTEM, user: `Brief:\n\n${outsideText(found.text)}`, schema: NEWS_SCHEMA, maxTokens: 4000, effort: "low", fresh: refresh });
    const d = shaped.data;
    const str = (/** @type {string | number | null} */ x, /** @type {number} */ n) => String(x == null ? "" : x).slice(0, n);
    const out = {
      symbol,
      name,
      at: new Date(this.now()).toISOString(),
      model: found.model,
      move,
      tone: ["positive", "negative", "mixed", "neutral", "none"].includes(d.tone) ? d.tone : "neutral",
      headline: str(d.headline, 260),
      explainsMove: ["yes", "partly", "no", "unknown"].includes(d.explains_move) ? d.explains_move : "unknown",
      items: (Array.isArray(d.items) ? d.items : []).slice(0, 8).map((/** @type {AskDataItem | null} */ x) => ({ date: str(x && x.date, 40), what: str(x && x.what, 300), read: ["positive", "negative", "neutral"].includes(x && x.read) ? x.read : "neutral" })),
      upcoming: (Array.isArray(d.upcoming) ? d.upcoming : []).slice(0, 6).map((/** @type {string} */ x) => str(x, 240)),
      caveats: (Array.isArray(d.caveats) ? d.caveats : []).slice(0, 6).map((/** @type {string} */ x) => str(x, 240)),
      text: found.text.slice(0, 5000),
      sources: found.sources,
      usage: {
        inputTokens: found.usage.inputTokens + shaped.usage.inputTokens,
        outputTokens: found.usage.outputTokens + shaped.usage.outputTokens,
        searches: found.usage.searches,
      },
    };
    const all = this._newsAll();
    all[symbol] = out;
    const keys = Object.keys(all);
    if (keys.length > NEWS_KEEP) keys.sort((a, b) => Date.parse(all[a].at) - Date.parse(all[b].at)).slice(0, keys.length - NEWS_KEEP).forEach((k) => delete all[k]);
    this.docs.write("ai/news.json", all);
    this.log.log(`[ai] news check for ${symbol} by ${out.model}: ${out.usage.searches} searches, ${out.usage.inputTokens} in / ${out.usage.outputTokens} out tokens`);
    return out;
  }

  /**
   * A news read made elsewhere (the Desk's News & events panel, server/desknews.js) is kept here too, in this check's shape:
   * every feature that reads "the news check" (the strategist, AI Research, TradeAI) then finds the newest read and does not
   * pay for a second search of the same stock within the half hour.
   */
  adoptNews(/** @type {Stored} */ n) {
    if (!n || !n.symbol || !n.at) return false;
    const all = this._newsAll();
    all[n.symbol] = n;
    const keys = Object.keys(all);
    if (keys.length > NEWS_KEEP) keys.sort((a, b) => Date.parse(all[a].at) - Date.parse(all[b].at)).slice(0, keys.length - NEWS_KEEP).forEach((k) => delete all[k]);
    this.docs.write("ai/news.json", all);
    return true;
  }

  /* --------------------------------------------------------------- brief */

  /** Everything the strategist is shown about one stock. Market data only — nothing personal. */
  async brief(/** @type {string} */ symbol) {
    const v = await this.market.verdict(symbol);
    if (!v.available) throw new AiError(v.reason || "There is not enough data for this symbol.", "no_data", 409);
    const a = await this.market.analysis(symbol, { chartBars: 60 });
    /** @type {{ trades: number, avgPerTradePct?: number | null }[]} */ let backtests = [];
    try {
      const bt = await this.market.backtestAll(symbol, /** @type {{ costPct: number }} */ ({}));
      backtests = bt.rows.map((r) => ({
        setup: r.name,
        trades: r.stats.trades,
        winRatePct: r.stats.winRatePct,
        avgPerTradePct: r.stats.expectancyPct,
        profitFactor: r.stats.profitFactor,
        returnPerYearPct: r.stats.cagrPct,
        buyAndHoldPerYearPct: r.stats.buyHoldCagrPct,
        worstFallPct: r.stats.maxDrawdownPct,
        evidence: r.stats.reliability,
      }));
    } catch (_) {
      /* a brief without backtests is still a brief */
    }
    const daily = (await this.market.daily(symbol)).candles.slice(-30).map((/** @type {DayBar} */ c) => [c.t, r2(c.o), r2(c.h), r2(c.l), r2(c.c), c.v]);
    const mine = this.journal.all().filter((e) => e.symbol === symbol && e.source === "kite");
    /** @type {Partial<NonNullable<typeof v.day>>} */ const day = v.day || { available: false, reason: "not available" };
    const lt = v.longTerm || { available: false };
    // the market around the stock, when the feed has it
    let indianMarket = null;
    if (typeof this.market.context === "function") {
      try {
        const c = /** @type {IndianContext} */ (await this.market.context());
        if (c.available) {
          indianMarket = {
            tide: c.tide,
            nifty: c.nifty,
            indiaVix: c.vix,
            instruments: c.items.filter((x) => x.available).map((x) => ({ name: x.name, last: x.last, changePct: x.changePct, fromOpenPct: x.fromOpenPct })),
            sectors: c.sectors.map((x) => ({ sector: x.name, changePct: x.changePct })),
            notes: c.notes,
          };
        }
      } catch (_) {
        indianMarket = null;
      }
    }
    const w = this.worldSummary() ? this.world() : null;
    const news = this.newsSummary(symbol) ? this.newsFor(symbol) : null;

    const brief = {
      symbol,
      asOf: v.at,
      dataSource: v.source === "demo" ? "DEMO — synthetic prices, not a real stock" : "Zerodha Kite",
      dataNotes: [v.stale ? `STALE DAILY DATA: ${v.staleReason}` : null, v.quoteNote || null, a.barInProgress ? "Today's daily bar is unfinished." : null].filter(Boolean),
      price: { last: v.last, live: Boolean(v.quoteLive), prevClose: a.price.prevClose, open: a.price.open, dayHigh: /** @type {Move} */ (v.movement).dayHigh, dayLow: /** @type {Move} */ (v.movement).dayLow },
      circuit: v.circuit,
      session: day.session || null,
      atr: /** @type {Move} */ (v.movement).atr,
      indianMarket,
      worldBrief: w ? { gatheredAt: w.at, source: "web search — figures can be stale or wrong", mood: w.mood, headline: w.headline, indiaRead: w.indiaRead, cues: w.cues, events: w.events, caveats: w.caveats } : null,
      companyNews: news ? { gatheredAt: news.at, source: "web search — can be stale, incomplete or wrong", tone: news.tone, headline: news.headline, explainsTodaysMove: news.explainsMove, items: news.items, scheduled: news.upcoming, caveats: news.caveats } : null,
      ruleEngine: {
        intraday: day.available
          ? { call: day.headline, state: day.state, tapeScore: day.score, needs: day.threshold, factors: day.factors, plan: day.plan, triggers: day.triggers && day.triggers.shut ? null : day.triggers, movement: day.movement, earlyWarnings: (day.early || []).map((/** @type {{ text: string }} */ e) => e.text), oneMinuteTape: day.fast ? day.fast.summary : null, notes: day.notes }
          : { available: false, reason: day.reason, nextSessionLevels: v.intraday },
        swing: { stance: v.stance, score: v.composite, conviction: v.conviction, timeFrames: v.frames, plan: v.swing, against: v.against },
        longTerm: lt.available ? { stance: lt.stance, checksMet: `${lt.met}/${lt.total}`, checks: lt.checks, levels: lt.levels, returns: lt.returns, risk: lt.risk } : { available: false },
      },
      daily: {
        reading: { score: a.score.value, label: a.score.label },
        indicators: a.indicators,
        levels: { pivots: /** @type {Levels} */ (a.levels).pivots, supports: /** @type {Levels} */ (a.levels).supports, resistances: /** @type {Levels} */ (a.levels).resistances, movingAverages: /** @type {Levels} */ (a.levels).movingAverages, week52: /** @type {Levels} */ (a.levels).week52 },
        setups: a.setups.map((/** @type {SetupsTodayRow} */ s) => ({ name: s.name, triggered: s.triggered, conditionsMet: `${s.met}/${s.total}` })),
        warnings: (a.bearish || []).map((b) => b.name),
        patterns: a.patterns,
        returns: a.returns,
        volatilityPct: a.volatilityPct,
        liquidity: a.liquidity,
        relativeStrength: a.relative,
      },
      backtestsOnThisStock: backtests,
      last30DailyBars: { columns: ["date", "open", "high", "low", "close", "volume"], rows: daily },
      todayTape5min: v.tape && /** @type {{ today?: unknown }} */ (v.tape).today ? { columns: ["time", "open", "high", "low", "close", "volume", "vwap"], rows: v.tape.bars.map((/** @type {TapeBar} */ b) => [b.t, b.o, b.h, b.l, b.c, b.v, b.w]), openingRange: [v.tape.orLow, v.tape.orHigh] } : null,
      yourEarlierPlansHere: {
        record: summarize(mine),
        latest: mine.slice(-5).flatMap((e) => e.plans.filter((/** @type {AddPlan} */ p) => p.action !== "no_trade").map((/** @type {AddPlan} */ p) => ({ date: e.at.slice(0, 10), horizon: p.horizon, side: p.side, entry: p.entry, stop: p.stop, target: p.target, outcome: p.outcome ? p.outcome.status : "pending", r: p.outcome ? p.outcome.r : null }))),
      },
    };
    // the evidence desk's board for the next 5 and 15 minutes (server/evidence.js): its call with measured chances, the
    // techniques speaking with their records, the order book price by price, open interest, the sector, GIFT NIFTY, Wall Street
    try {
      if (typeof this.deskEvidence === "function") /** @type {typeof brief & Later} */ (brief).deskEvidenceNext15min = await this.deskEvidence(symbol); // the app bounds how long this may take
    } catch (_) {
      /* the brief stands without it */
    }
    // the knowledge base's checks on this stock now (market/situation.js), with the full rules of the topics
    // behind them: what the rules of the trade say about these exact readings — read by the strategist, the
    // AI decision, the research note and the AI Research analysts beside the trading-skills file
    try {
      const KC = require("../market/situation");
      /** @type {typeof brief & Later} */ (brief).knowledge = KC.forAi(KC.check(KC.fromBrief(/** @type {Situation} */ (/** @type {unknown} */ (brief)), { horizon: "intraday" })));
    } catch (_) {
      /** @type {typeof brief & Later} */ (brief).knowledge = null; // the knowledge base never stops a brief
    }
    return { brief: /** @type {typeof brief & Later} */ (brief), verdict: v };
  }

  /** The knowledge base's checks on a stock as a screen shows them (null when there is nothing to say). */
  knowledgeOf(/** @type {BriefBrief} */ brief) {
    try {
      const KC = require("../market/situation");
      return KC.brief(KC.check(KC.fromBrief(/** @type {Situation} */ (/** @type {unknown} */ (brief)), { horizon: "intraday" })), { limit: 8 });
    } catch (_) {
      return null;
    }
  }

  /* ------------------------------------------------------------ strategy */

  /** @returns {Promise<AddOut>} */
  async strategy(/** @type {string} */ symbol, /** @type {string} */ horizon = "intraday") {
    const h = HORIZONS.includes(horizon) ? horizon : "both";
    const cacheKey = `${symbol}|${h}`;
    const hit = this._recent.get(cacheKey);
    if (hit && this.now() - hit.at < 60000) return { ...hit.result, repeated: true };

    const client = this._client(); // fails fast, before any data is fetched, when no key is set
    const { brief, verdict } = await this.brief(symbol);
    const askedAt = this.now();
    const want = h === "both" ? "an intraday plan and a swing plan" : `${h === "intraday" ? "an intraday" : "a swing"} plan only`;
    const lessonKey = `${symbol}|${istDate(this.now())}`; // which half of the lessons on trial this request is given (lessons.js)
    const user = `Trading-skills file:\n\n${this.playbook.forPrompt(lessonKey)}\n\n---\n\nBrief for ${symbol}:\n\n${JSON.stringify(markOutside(brief))}\n\n---\n\nBuild the strategy for ${symbol}. Give ${want}.`;

    /** @type {Partial<NonNullable<typeof verdict.day>>} */ const day = verdict.day || {};
    const ctx = { last: verdict.last, atr: /** @type {Move} */ (verdict.movement).atr, circuit: verdict.circuit, session: day.session || null };
    const wanted = h === "both" ? ["intraday", "swing"] : [h];
    // 30 Dec 2026 (server/ai/grounded.js): the prices must also be ones that were in the brief. A plan that fails is asked for
    // once more with the reasons; one that fails again stays in the journal as rejected, as every rejected plan does.
    const sent = G.contextOf(brief, ctx);
    /** @returns {Checked} */
    const checked = (/** @type {AskDataPlan} */ p) => {
      const c = checkPlan(p, ctx);
      if (c.status !== "passed") return c;
      const bad = G.planProblems(/** @type {Parameters<typeof G.planProblems>[0]} */ (c.plan), p.horizon === "swing" ? { ...sent, band: null } : sent);
      return bad.length ? { ...c, status: "rejected", checks: [...c.checks, { name: "Its prices are in the data it was given", ok: false, detail: bad.join("; ") }] } : c;
    };
    const plansOf = (/** @type {Properties} */ x) => (Array.isArray(x.plans) ? x.plans : []).filter((p) => p && wanted.includes(p.horizon)).slice(0, 2);
    const failedOn = (/** @type {Checked} */ c) => c.checks.filter((/** @type {{ name: string, ok: boolean, detail: string }} */ x) => !x.ok && x.name !== "Inside the day's entry window").map((/** @type {{ name: string, ok: boolean, detail: string }} */ x) => `${c.plan.horizon}: ${x.name.toLowerCase()}: ${x.detail}`);
    const { answer } = await G.askTwice((more) => client.ask({ system: SYSTEM, user: user + more, schema: STRATEGY_SCHEMA }), (a) => plansOf(a.data).flatMap((p) => failedOn(checked(p))));
    const d = G.markAll(answer.data, sent, { skip: ["stance", "confidence", "skills_used", "plans"] }).answer;
    const late = await onArrival(this, { symbol, askedAt, last: verdict.last });
    const plans = plansOf(d).map((p) => {
        const c = checked(p);
        const why = late && p.horizon === "intraday" ? gone(/** @type {Parameters<typeof gone>[0]} */ (c.plan), /** @type {number} */ (verdict.last), late.last) : "";
        if (why) Object.assign(c, { status: "rejected", checks: [...c.checks, { name: "Its entry is still ahead", ok: false, detail: why }] });
        // where the fixed rules and the model disagree, say so rather than hide it
        const engineSide = p.horizon === "intraday" ? (day.available ? day.side : null) : verdict.direction === "bullish" ? "long" : verdict.direction === "bearish" ? "avoid" : "none";
        if (c.plan.side && engineSide && engineSide !== "none" && engineSide !== c.plan.side) c.notes.push(`The rule-based engine reads this horizon differently (${engineSide === "avoid" ? "no longs" : engineSide}). Two methods disagreeing is a reason for smaller size or no trade.`);
        return { ...c.plan, checks: c.checks, checkStatus: c.status, notes: c.notes, outcome: null };
      });

    const entry = /** @type {AddOut} */ (/** @type {unknown} */ ({
      id: crypto.randomBytes(8).toString("hex"),
      at: new Date(this.now()).toISOString(),
      symbol,
      source: verdict.source,
      horizon: h,
      provider: this._provider(),
      model: answer.model,
      servedBy: answer.servedBy,
      ...(answer.note ? { answeredBy: answer.note } : {}),
      ...(late ? { moved: late.note } : {}),
      stance: ["bullish", "bearish", "neutral"].includes(d.stance) ? d.stance : "neutral",
      confidence: ["low", "medium", "high"].includes(d.confidence) ? d.confidence : "low",
      summary: String(d.summary || ""),
      evidence: (d.evidence || []).map(String).slice(0, 8),
      risks: (d.risks || []).map(String).slice(0, 8),
      changeMind: (d.would_change_my_mind || []).map(String).slice(0, 6),
      skillsUsed: (d.skills_used || []).map(String).slice(0, 6),
      plans,
      lessons: this.lessons.live(lessonKey).map((l) => l.id),
      context: { last: verdict.last, atr: /** @type {Move} */ (verdict.movement).atr, live: Boolean(verdict.quoteLive), stale: Boolean(verdict.stale), phase: day.session ? day.session.phase : null, engineIntraday: day.available ? day.state : null, engineSwing: verdict.direction },
      // the knowledge base's checks the strategist was shown (market/situation.js), for the screen
      knowledge: this.knowledgeOf(brief),
      usage: answer.usage,
      learnedAt: null,
    }));
    this.journal.add(entry);
    // 30 Dec 2026: its opinion for the session is written down and followed after costs (server/ai/opinions.js)
    const day0 = plans.find((p) => p.horizon === "intraday");
    if (day0 && (day0.action === "no_trade" || day0.checkStatus === "passed")) tell(this, { feature: "strategist", by: /** @type {string} */ (answer.askedOf), symbol, price: verdict.last, side: day0.action === "no_trade" ? "avoid" : /** @type {string} */ (day0.side), ...planOf(/** @type {Parameters<typeof planOf>[0]} */ (day0)) });
    this.log.log(`[ai] strategy for ${symbol} (${h}) by ${answer.model}: ${answer.usage.inputTokens} in / ${answer.usage.outputTokens} out tokens`);
    this._recent.set(cacheKey, { at: this.now(), result: entry });
    if (this._recent.size > 50) this._recent.clear();
    return entry;
  }

  /* ------------------------------------------------------ score and learn */

  /** Score every unresolved plan against the bars that followed it. Arithmetic only. */
  async score() {
    const now = this.now();
    const today = istDate(now);
    let scored = 0;
    const errors = [];
    /** @type {Map<string, DayBar[]>} */ const dailyCache = new Map();
    /** @type {Map<string, DayBar[]>} */ const tapeCache = new Map();

    for (const e of this.journal.all()) {
      if (e.source !== "kite") continue; // demo plans are not evidence of anything
      for (const p of e.plans) {
        if (p.action === "no_trade" || p.checkStatus !== "passed") continue;
        if (p.outcome && FINAL.has(p.outcome.status)) continue;
        const madeAt = Date.parse(e.at);
        const madeOn = istDate(madeAt);
        try {
          let bars;
          let expire;
          if (p.horizon === "intraday") {
            const key = `${e.symbol}|${madeOn}`;
            if (!tapeCache.has(key)) tapeCache.set(key, await this.market.intradayOn(e.symbol, madeOn));
            // only bars that began after the plan, and nothing from the bar of the broker's square-off on (market/session.js)
            const outHm = exitHmFor(madeOn);
            bars = /** @type {DayBar[]} */ (tapeCache.get(key)).filter((b) => {
              const s = barStart(b.t);
              return s !== null && s >= madeAt && String(b.t).slice(11, 16) < outHm;
            });
            expire = madeOn < today || new Date(now + IST).getUTCHours() * 60 + new Date(now + IST).getUTCMinutes() >= 15 * 60 + 30;
          } else {
            if (!dailyCache.has(e.symbol)) dailyCache.set(e.symbol, (await this.market.daily(e.symbol)).candles);
            // sessions after the day the plan was made
            bars = /** @type {DayBar[]} */ (dailyCache.get(e.symbol)).filter((c) => c.t > madeOn).slice(0, SWING_MAX_BARS);
            expire = bars.length >= SWING_MAX_BARS;
          }
          p.outcome = { ...scorePlan({ side: p.side, entry: p.entry, stop: p.stop, target: p.target, entryType: p.entryType }, bars, { expire }), scoredAt: new Date(now).toISOString() };
          scored += 1;
        } catch (err) {
          errors.push(`${e.symbol} (${madeOn}): ${err.message}`);
        }
      }
    }
    if (scored) this.journal.save();
    return { scored, errors };
  }

  /** New lessons, written into the skills file; they are tried when there is enough to compare them with. @returns the new ones */
  addLessons(/** @type {string[]} */ texts, /** @type {string} */ date = istDate(this.now()), /** @type {string} */ by = "you") {
    const added = this.lessons.add(texts, { date, by });
    this.lessons.judge();
    return added;
  }

  /** Plans of a finished session without a result (looked at once after each close: a swing plan stays open for days). */
  plansDue() {
    const now = this.now();
    const today = istDate(now);
    const upTo = now >= Date.parse(`${today}T15:45:00+05:30`) ? istDate(now + 86400000) : today; // sessions before this date have ended
    if (this._plansSeen === upTo) return 0;
    return this.journal.all().filter((e) => e.source === "kite" && istDate(Date.parse(e.at)) < upTo && e.plans.some((/** @type {Plan2} */ p) => p.action !== "no_trade" && p.checkStatus === "passed" && !(p.outcome && FINAL.has(p.outcome.status)))).length;
  }

  /** The evening duty: score the plans, then see which lessons on trial helped. Arithmetic only. */
  async scorePlans() {
    const now = this.now();
    const r = await this.score();
    this._plansSeen = now >= Date.parse(`${istDate(now)}T15:45:00+05:30`) ? istDate(now + 86400000) : istDate(now);
    return { ...r, ...this.lessons.judge() };
  }

  /**
   * Score, then — if enough new results exist and a key is set — ask for lessons and append them.
   * @returns {Promise<Base>}
   */
  async review() {
    const { scored, errors } = await this.score();
    /** @type {{ e: Entry, done: Plan2[] }[]} */ const fresh = [];
    for (const e of this.journal.all()) {
      if (e.source !== "kite" || e.learnedAt) continue;
      const done = e.plans.filter((/** @type {Plan2} */ p) => p.checkStatus === "passed" && p.outcome && FINAL.has(p.outcome.status) && p.outcome.status !== "invalid");
      const waiting = e.plans.some((/** @type {Plan2} */ p) => p.checkStatus === "passed" && p.action !== "no_trade" && !(p.outcome && FINAL.has(p.outcome.status)));
      if (done.length && !waiting) fresh.push({ e, done });
    }
    const outcomes = fresh.flatMap(({ e, done }) =>
      done.map((p) => ({
        symbol: e.symbol,
        date: /** @type {string} */ (e.at).slice(0, 10),
        horizon: p.horizon,
        side: p.side,
        entryType: p.entryType,
        sessionPhaseWhenPlanned: e.context ? e.context.phase : null,
        aiStance: e.stance,
        aiConfidence: e.confidence,
        ruleEngineIntraday: e.context ? e.context.engineIntraday : null,
        ruleEngineSwing: e.context ? e.context.engineSwing : null,
        rewardToRisk: p.rewardToRisk,
        result: /** @type {Outcome} */ (p.outcome).status,
        r: /** @type {Outcome} */ (p.outcome).r,
        note: /** @type {Outcome} */ (p.outcome).note,
        rationale: /** @type {string} */ (p.rationale).slice(0, 240),
      }))
    );
    const stats = summarize(this.journal.all().filter((x) => x.source === "kite"));
    /** @type {Base} */ const base = { scored, errors, newOutcomes: outcomes.length, stats, lessonsAdded: [], observation: "" };

    // 30 Dec 2026: three plans were enough before; a lesson now needs 20 over 10 different days, and is then only tried (lessons.js)
    const days = new Set(outcomes.map((o) => o.date)).size;
    this.lessons.judge();
    if (outcomes.length < LESSON_PLANS || days < LESSON_DAYS) return { ...base, learned: false, why: `Only ${outcomes.length} newly finished plan${outcomes.length === 1 ? "" : "s"} on ${days} day${days === 1 ? "" : "s"}. Lessons are drawn from at least ${LESSON_PLANS} plans over ${LESSON_DAYS} different days, so a lucky or unlucky run cannot rewrite the rules.` };
    if (!this.configured()) return { ...base, learned: false, why: "Plans were scored. Add an AI API key in the AI settings to turn results into lessons." };

    const user = `Lessons already written down (tried, waiting or dropped):\n${this.playbook.lessons().map((l) => `- ${l}`).join("\n") || "(none)"}\n\nOverall record so far: ${JSON.stringify(stats)}\n\nNewly scored outcomes (${outcomes.length}):\n${JSON.stringify(outcomes.slice(-40))}`;
    const answer = await this._client(undefined, { job: true }).ask({ system: LEARN_SYSTEM, user, schema: LEARN_SCHEMA, maxTokens: 8000, effort: "medium" });
    const lessons = (Array.isArray(answer.data.lessons) ? answer.data.lessons : []).map(String).slice(0, 5);
    const stamp = new Date(this.now()).toISOString();
    const added = this.addLessons(lessons, istDate(this.now()), "ai");
    fresh.forEach(({ e }) => {
      e.learnedAt = stamp;
    });
    this.journal.save();
    this.log.log(`[ai] review: ${outcomes.length} outcomes → ${added.length} lesson(s)`);
    return { ...base, learned: true, lessonsAdded: added, observation: String(answer.data.observation || ""), usage: answer.usage };
  }

  entries(/** @type {{ symbol?: string | null, limit?: number }} */ { symbol = null, limit = 30 } = {}) {
    return { entries: this.journal.list({ symbol, limit }), stats: summarize(this.journal.all().filter((e) => e.source === "kite" && (!symbol || e.symbol === symbol))) };
  }
}

// the owner's AI brains reach these instructions automatically (server/ai/brains.js)
require("./brains").register("strategist", SYSTEM, "AI strategist");
// the web searches take no brains, but are named on the AI Engine's live board
tag(WORLD_SYSTEM, "world", "World brief (web search)");
tag(WORLD_SHAPE_SYSTEM, "world", "World brief (web search)");
tag(NEWS_SYSTEM, "news", "News check (web search)");
tag(NEWS_SHAPE_SYSTEM, "news", "News check (web search)");
require("./brains").register("learn", LEARN_SYSTEM, "Score & learn");

module.exports = { AiService, AiError, checkPlan, SYSTEM, HORIZONS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs2 */
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("../store").Store>} Store */
/** @typedef {InstanceType<typeof import("./client").AiClient>} AiClient */
/** @typedef {InstanceType<typeof import("./client").AiError>} AiError2 */
/** @typedef {import("../academy/writer").FreeModel} FreeModel */
/** @typedef {import("../market/analyze").SetupsTodayRow} SetupsTodayRow */
/** @typedef {import("../market/intraday").TapeBar} TapeBar */
/** @typedef {import("../trading/journal").FinishOut} FinishOut */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("../types/market").DayBar} DayBar */
/** @typedef {any} AskDataCue */
/** @typedef {any} AskDataItem */
/** @typedef {any} AskDataPlan */
/** @typedef {any} AskDataSector */
/** @typedef {import("./client").Usage} UsageOfOut */
/** @typedef {import("./journal").AddOut} AddOut */
/** @typedef {import("./journal").AddPlan} AddPlan */
/** @typedef {import("./journal").SummarizeOut} SummarizeOut */
/** @typedef {{ last?: number, atr: number | null, circuit?: Circuit | null, session?: any }} Ctx */
/** @typedef {{ upper: number | null, lower: number | null, toUpperPct?: number | null, toLowerPct?: number | null, positionPct?: number }} Circuit */
/** @typedef {{ ist: string, phase: string, label: string, note?: string, open: boolean, entries: boolean, elapsedPct?: number, minutesToCutoff: number, minutesToSquareOff: number, squareOffClock?: string, minutesToClose?: number }} Session */
/** @typedef {{ y1: number, cagr3: null, cagr5: null, cagrAll: number, years: number, since: string, vsIndex1y: null, indexName: null }} Returns */
/** @typedef {{ dir: string, store: Store, secrets: { encrypt: (t: string) => string, decrypt: (b: string) => string }, market: MarketService, fetchImpl?: () => Promise<void>, now?: () => number, log?: Log, docs: FileDocs2, charges?: ((t: FinishOut) => number) | null }} ConstructorArgs */
/** @typedef {NonNullable<ReturnType<AiService["_modelSpec"]>>} ModelSpecOut */
/** @typedef {{ provider: string, model: string, name: string, id?: string, company?: string, lead?: boolean, search?: boolean, free?: boolean }} Spec */
/** @typedef {{ minGapSec?: number, dailyCap?: number, model?: string, refreshMin?: number }} Live */
/** @typedef {{ system: string, user: string, schema: Schema, maxTokens?: number, fresh?: boolean, effort?: string }} Args */
/** @typedef {{ type: string, additionalProperties: boolean, required: string[], properties: Properties }} Schema */
/** @typedef {{ mood?: { type: string }, headline?: { type: string, description: string }, bias?: { type: string, enum: string[], description: string }, confidence?: string | { type: string, enum: string[], description: string }, agrees_with_engine?: { type: string, enum: string[] }, reading?: { type: string, description: string }, what_changed?: { type: string, description: string }, watch?: { type: string, items: { type: string }, description: string }, caution?: { type: string, description: string }, stance?: string | { type: string, enum: string[], description: string }, summary?: string | { type: string, description: string }, evidence?: string[] | { type: string, items: { type: string }, description: string }, plans?: AskDataPlan[] | { type: string, description: string, items: Schema }, risks?: string[] | { type: string, items: { type: string }, description: string }, would_change_my_mind?: string[] | { type: string, items: { type: string }, description: string }, skills_used?: string[] | { type: string, items: { type: string }, description: string }, a?: { type: string } }} Properties */
/** @typedef {{ system: string, user: string, maxUses?: number, maxTokens?: number }} Args2 */
/** @typedef {{ searcher: import("./client").Client, shaper: import("./client").Client }} Via */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<AiService["brief"]>>>["brief"]>} BriefBrief */
/** @typedef {{ ok: boolean, at: string, model: string, message: string, code?: string }} Result */
/** @typedef {{ last: number, atr: number, live: boolean, stale: boolean, phase: string, engineIntraday: string, engineSwing: string }} Context2 */
/** @typedef {{ scored: number, errors: unknown[], newOutcomes: number, stats: SummarizeOut, lessonsAdded: string[], observation: string, learned?: boolean, why?: string, usage?: UsageOfOut }} Base */
/** @typedef {{ at: string, model: string, mood?: string, headline: string, indiaRead?: string, cues?: Cue[], sectors?: { sector: string, bias: string, why: string }[], events?: string[], caveats: string[], text: string, sources: Source[], usage: { inputTokens: number, outputTokens: number, searches: number }, repeated?: boolean, symbol?: string, name?: string, move?: { last: number, changePct: number } | null, tone?: string, explainsMove?: string, items?: { date: string, what: string, read: string }[], upcoming?: string[] }} WorldBriefResult */
/** @typedef {{ name: string, value: string, change: string, asOf: string, read: string }} Cue */
/** @typedef {{ url: string, title: string, age: string | null, cited: boolean }} Source */
/** A plan as a model wrote it, or one already in the journal. @typedef {{ horizon?: string, action?: string, side?: string | null, entry_type?: string, entry?: number | null, stop?: number | null, targets?: (number | null)[], rationale?: string, invalidation?: string }} Raw */
/** @typedef {{ horizon: string, action: string, side: string | null, entryType: string, entry: number | null, stop: number | null, targets: number[], target: number | null, rationale: string, invalidation: string, riskPerShare?: number, riskPct?: number, rewardToRisk?: number }} CheckedPlan */
/** What checkPlan says of one plan. @typedef {{ plan: CheckedPlan, checks: { name: string, ok: boolean, detail: string }[], status: string, notes: string[] }} Checked */
/** @typedef {{ provider?: string, apiKey?: string, model?: string, clear?: boolean, live?: Live, use?: boolean, fallback?: unknown, freeBackup?: unknown, fallbackProvider?: unknown, freeAuto?: unknown }} SetSettingsArgs */
/** @typedef {import("./journal").Entry} Entry */
/** @typedef {import("./journal").Plan2} Plan2 */
/** @typedef {import("./journal").Outcome} Outcome */
/** @typedef {import("./providers").Provider} Prov */
/** @typedef {{ id: string, name?: string }} ListModel */
/** @typedef {import("../types/records").Stored} Stored */
/** @typedef {{ dayHigh?: number, dayLow?: number, atr: number }} Move */
/** @typedef {NonNullable<Awaited<ReturnType<MarketService["analysis"]>>["levels"]>} Levels */
/** @typedef {{ deskEvidenceNext15min?: unknown, knowledge?: unknown }} Later */
/** @typedef {Parameters<typeof import("../market/situation").fromBrief>[0]} Situation */
/** @typedef {{ available: boolean, tide?: unknown, nifty?: unknown, vix?: unknown, items: { available: boolean, name: string, last?: number, changePct?: number, fromOpenPct?: number }[], sectors: { name: string, changePct?: number }[], notes?: unknown }} IndianContext */
/** @typedef {import("./client").Client} Client */
