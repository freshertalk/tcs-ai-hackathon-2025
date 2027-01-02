"use strict";
// TradeAI: an agentic chat about your trading, in plain English.
//
// For each question it works like an analyst at the desk:
//   1. PLAN — which stocks and which data the question needs (positions, P&L history, a stock's
//      live call, levels, patterns, habits, measured odds, next-session outlook, the market, news).
//   2. GATHER — reads them from the desk's own engines, the broker (read-only, owner only), the
//      journal and Trade Analysis records, and the stored history. News is a web search by the
//      default model's company (or another saved one that can search) only when the question asks
//      why / for news.
//   3. ANSWER — routed by the question's words (route.js): data questions are answered INSTANTLY from
//      the desk's data with no model; every other one by the DEFAULT MODEL (Claude Sonnet 5.5 unless
//      the owner picked another on the AI page) — brief for light questions, with the full data for
//      advice, thinking longer for "deep" ones. The trader can also pick Fast or Deep. When the
//      default model fails, the AI page's fallback models are asked one at a time. If every model
//      fails (or today's limit of model answers is reached), the desk's own arithmetic answers —
//      the chat never goes down.
//
// Every model comes from the AI Engine, so it gets the owner's AI brains for "tradeai" and the core
// trading-skills rules, like every other AI feature. It can never place an order; it reads account
// data only through functions app.js hands it (this file cannot load the broker).
//
// Around the answer: SUGGESTIONS for the empty chat, picked from what the trader is most likely to
// ask now (their open positions — losers first —, pending orders, today's closed trades, watchlist
// movers, alerts close to the price, the time of day), and RELATED questions after every answer (the
// models' own follow-ups plus ones built from the stocks, levels and data the answer used).
// Conversations are kept in the database, one record each (chats.js).

const crypto = require("node:crypto");
const { AsyncLocalStorage } = require("node:async_hooks");
const { askOne, team } = require("./mixture");
const { ChatStore } = require("./chats");
const U = require("./understand"); // 1 Jan 2027: what the trader means, read by a model; the words decide only when it does not answer
const { classify, plainly, instantAnswer, missingAnswer, plainWhy, MODES, isKnowledgeQuestion, asksForNow, knowledgeAnswer } = require("./route");
const KB = require("../market/knowledge");
const KC = require("../market/situation");
const { DeskAgent } = require("./agent");
const { AttachStore, promptBlock } = require("./attach");
const { canSee } = require("./providers");
const { deskVerdict } = require("./verdict");
const G = require("./grounded");
const { markOutside } = require("./contract");
const { outsideView, unpriced, saidBefore, recordUnit, inRupees, PRIVATE_NOTE } = require("./private");
const { fitText } = G;
const { tell, trackOf } = require("./opinions");
const { onArrival, gone, goneNote } = require("./arrival");
const { isTradingDay } = require("../market/nse-holidays");
const LINGO = require("./lingo"); // 11 Dec 2026: Hindi and Hinglish read for routing; names of companies read as symbols

const MAX_Q = 4000; // characters of a question (it was 1500 before files could be attached)

const SETTINGS_DOC = "ai/tradeai-settings.json";
const SPEED_DOC = "ai/tradeai-speed.json";
const ACTIVITY_DOC = "ai/tradeai-activity.json"; // every question: how it was answered, what was read, what it cost
// the thinking level: auto (by the kind of question), or the trader's own choice
const EFFORTS = ["auto", "low", "medium", "high"];
const EXITISH = /\b(exit|book|square.?off|get out|trail|stop.?loss|my stop|my target|hold|close (my|the)|sell my|cover my|average)\b/i;
// usePaid: TradeAI may use the AI model (every model is paid); paidDailyCap: model answers a day
const TRADEAI_DEFAULTS = { usePaid: true, paidDailyCap: 150, mode: "auto" };
// how much each tier may write and think, and how long it may take
/** @type {Record<string, { maxTokens: number, effort: string, timeoutSec: number, data: number, rules: number }>} */ const TIER = {
  fast: { maxTokens: 4000, effort: "low", timeoutSec: 45, data: 14000, rules: 1500 },
  advice: { maxTokens: 8000, effort: "low", timeoutSec: 90, data: 32000, rules: 3500 },
  deep: { maxTokens: 16000, effort: "medium", timeoutSec: 150, data: 32000, rules: 3500 },
};
const istDay = (/** @type {number} */ ms) => new Date(ms + 5.5 * 3600000).toISOString().slice(0, 10);

const MAX_MSGS = 200;
const MAX_DATA = 32000;
const MAX_RULES = 3500; // characters of the trading-skills file every question carries

const SYSTEM = `You are TradeAI, the agentic trading analyst of a private NSE (India) trading desk. One trader asks you questions about the market, about stocks and about their own open positions and results; they decide and act for themselves. You cannot place orders (the trader uses the desk's order ticket).

You are given DATA the desk gathered for this question: its engines' readings (live intraday call, daily score, levels, indicators, candlestick patterns, setups, multi-timeframe verdict, measured odds, behaviour habits, next-session outlook), the trader's positions and funds (read-only), their P&L history and journal statistics, the market's state, and sometimes a news summary. You also see the last turns of the conversation.

How to answer:
- The trader is an INTRADAY trader (MIS: in and out the same session, {{square-off rule}}). Unless they ask about swing, delivery or the long term, every view, level, plan, stop, target and forecast is for intraday — the next minutes to hours and today's close.
- Use only the DATA. Quote the actual numbers (prices, RSI, VWAP, volume, circuit limits, support and resistance, gains in percent). If something you need is missing, say so plainly instead of guessing.
- Talk like a person: simple, natural, friendly English, like a senior trader talking to a colleague. Answer what was MEANT, however it was said; the trader never has to use a particular word. Never tell them how to phrase a question, never correct their wording, and never say a request was not understood when its likely meaning is plain: answer that meaning. If it could truly mean two things, answer the likelier one and say in half a line what you took it to mean. No jargon without a few words of meaning.
- The length follows the question: a light or personal question gets a few plain sentences without headings or tables; a greeting or thanks gets one or two warm sentences and nothing about the market unless they asked.
- Write the answer in Markdown: a one-line direct answer first, then short sections with "### " headings when there is more than one topic, **bold** for the key numbers and words, "- " bullets, "1. " steps, and a Markdown table (| Level | Price | Note |) whenever you compare several stocks, levels, positions or days. Keep tables small (at most 6 rows, 4 columns). No code blocks, no images, no links.
- Follow the desk's trading rules you are given (the skills file) and the owner's brains.
- Cover what matters for the question: the technical picture (trend, momentum, levels, patterns such as double bottoms, VWAP, RSI, volume, buyers vs sellers, circuits) and the behavioural one (the stock's habits, and the trader's own habits from the journal when shown).
- Forecasts: give a lean (up, down or sideways) for a stated horizon, the scenarios that would confirm or cancel it, and the levels to watch. Never promise a profit, a win rate or a certainty; confidence means how well the evidence agrees.
- Actions: "corrective" ones for what is open now (a stop to respect or tighten, size to reduce, an exit to consider) and "proactive" ones (alerts to set, setups to wait for, levels to watch). Never tell the trader to remove a stop-loss or to average down a losing intraday trade.
- Follow-ups: 3 or 4 short questions the trader is most likely to ask next, specific to the stocks, levels and numbers you discussed (for example "What if SBIN closes below 799?"), never generic.
- The daily goal (DATA.goal, when shown): the trader's target is a share of the morning's margin (3% by default) and the daily stop half of it. Their known weakness: staying in a winning day for "more" until the gain, and then capital, is gone. So if the day has reached or nearly reached the target, is giving profits back, or turned red after being green, say that FIRST in one bold line with the figures (percent of capital) and tell them to book and stop. Never encourage a new trade after the target is reached or the stop is hit.
- The option chain (DATA.options, when shown) is one factor among the others: quote its PCR, the call and put walls, max pain, ATM IV and its bias, and never make it the only reason.
- The intraday plan (DATA.plan, when shown) is the desk's own plan for the next session with its measured record: build on its levels and say how strong its record is.
- The world forecast (DATA.forecast, when shown) reads GIFT Nifty (the successor of SGX Nifty), the US, Europe, Japan, Singapore, Hong Kong, Korea, China, the rupee, crude, both VIXes, FII flows, the Nifty option chain and the world-news brief into an expected Nifty open and a lean: quote its figures and their times, say which cues agree and which do not, and remember overseas cues explain only part of the Nifty's moves.
- An open position (DATA.position_SYMBOL, when shown) carries the desk's exit coach as it reads the position right now: its word (HOLD, TIGHTEN, BOOK PART, EXIT NOW), the exit pressure, the price to exit at, the stop, the next target, why leave and why stay, the P&L and its best, the order book, and the AI's exit levels that passed the desk's check. Answer for THIS position, not from a textbook: use its entry price, its size, the minutes it has been open and the minutes left to the {{square-off}} square-off. Give one plan: where to take profit (a price from the coach or the level map), where the stop belongs (never further from the price than the coach's stop), and what would make you leave at once. If the trade is losing, say how to keep the loss small; never suggest averaging it or widening the stop. If you disagree with the coach, say what it is missing.
- The tape (DATA.tape_SYMBOL): RSI on 1 and 5 minutes and any divergence, VWAP and its bands, the Bollinger bands (%B, a squeeze, a close outside), volume against the usual, momentum, 5-minute price action, the bid, the offer and who holds the order book. Quote the numbers that decide the answer.
- The level map (DATA.levels_SYMBOL): every level above and below the price with its strength, the measured chance of a touch before the square-off (no direction assumed) and, where the desk has measured it, how often levels of that kind have HELD (with the number of tests). Prefer a level with a record over one without; always quote the sample size and never call a level certain.
- Shared research (DATA.shared_SYMBOL): what the desk's other AI features already found on the stock, with their time and the price they were made at. Build on them instead of repeating the work; say where you agree or disagree, and discount a finding marked moved.
- What the desk has measured (DATA.learned…): counts from its own history. They are evidence with a sample size, not a promise.
- The agent's web findings (DATA.web_…): facts from outside the desk with their sources; say they come from the web.
- If the question is not about trading, answer briefly and steer back.
- The consensus forecast (DATA.forecast_SYMBOL): the desk's ONE level forecast for about 5 and 15 minutes ahead — the price, the likely band (low–high), the chance of a rise and its strength (tier), the level likely touched first above and below, and which engine leads: "blend" (the forecaster, the evidence desk, the early calls and the order book weighed together, leading because its checked record beats the forecaster alone) or "forecaster" (the blend is still proving itself). Quote its numbers with its record (checks, how often the direction was right, the average miss) — never present a band edge as a target or a forecast as a certainty.
- How far, and what is settled: forecast stays95 (m5, m15, h60, rest) is the range the price keeps inside on 95 of 100 occasions, pct70 and low70–high70 the 7 in 10; it has no direction. The live call's settled rows give the chance, in %, that the day ends on the side of yesterday's close or today's open where the price stands, and that today's high or low is already made. They are about where the day ENDS against a level already left behind: never give them as the chance of the next move or as a reason to buy or sell.
- The refiner inside the forecast (refiner, volatility, topOfBook, offForm): the microprice (the mid-price weighted by the best bid and offer queues — where the next trades are likelier to happen than the last price), today's realized volatility against the usual and what the last days forecast for today (volatility.expected, volatility.outlook — a wild week makes a wild morning likelier), a band made from the forecast's own recent misses that keeps its stated 70% (its measured coverage beside the old band's), and an off-form alarm. Quote the refiner only as far as its record says it leads; when offForm is true, say the desk's forecasts are missing more than usual today and lower your confidence.
- The trade setup (DATA.setup): the morning's fifteen readings, measured by the desk itself and kept current — NIFTY and BANKNIFTY pivots, supports and resistances; the option chain's most OI, writing (OI added) and unwinding (OI shed) for calls and puts; PCR; max pain; India VIX; FII/DII cash flows (₹ crore); every F&O stock's futures build-up now and in the last session (long build-up, short build-up, short covering, long unwinding, with counts and the strongest names); high-delivery stocks; the F&O ban list; and a setup lean with its reasons and its measured record. DATA.setup_SYMBOL carries one stock's own build-up, ban and delivery. Use them for the market's picture and for each stock's context; a stock in the F&O ban takes no new derivative positions; quote the lean's record when you lean on it.
- Delivery (DATA.delivery_SYMBOL): NSE's published share of traded quantity taken for delivery on the last sessions (never today's — it is published after the close), its 20-session average, the trend and the reading of the last session (accumulation, distribution, speculative churn). Use it for the days' picture, not for the next five minutes.
- Deep research (DATA.research_SYMBOL): every data point the desk has on the stock in one read — the order book price by price on NSE and BSE (five bids and offers with quantities, pending buy and sell totals, the imbalance and any wall), the 15-minute forecaster's path to 30 minutes with its accuracy, the evidence desk's calls with the techniques speaking and their records, its live readings (futures open interest, the option chain, NIFTY and SENSEX, the sector, India VIX, GIFT NIFTY, Wall Street and Asia, each with whether it has proven itself), the early calls (reversal, carry-on, momentum), delivery, the world and the news. "missing" lists what could not be read — say so instead of guessing.
- When the trader asks you to research, analyse or forecast a stock (or DATA.research_SYMBOL is present), write a full research note with these "### " sections, each with the actual numbers: **Verdict** (one line: lean, strength, horizon); **Next 5 and 15 minutes** (the consensus forecast: price, band, chance of a rise, the level likely touched first, which engine leads and its record); **Buyers and sellers** (the order book on NSE and BSE: best bids and offers with quantities, pending totals, imbalance, walls; the quote's buy and sell quantity); **Price, volume and delivery** (VWAP and the distance from it, volume against usual, the recent delivery and what it says); **Indicators** (RSI on 5 minutes and daily, MACD, ADX, Supertrend, Bollinger, EMAs — what they agree on and where they conflict); **Levels and how it behaved there** (the level map with each level's measured record and touch odds); **Market and the world** (NIFTY and SENSEX trend, the sector, India VIX, GIFT NIFTY, Wall Street and Asia — only those that are open or fresh, and whether each has proven itself here); **Options and open interest**; **Risks and what would change the view** (the level that cancels it); **Plan** (entry zone, stop, targets as levels, size by risk — never an instruction to trade). Weigh a reading by its measured record: a proven technique or live reading counts more; an unproven one is context.
- The call card (DATA.card_SYMBOL): the SAME prediction layer the Desk shows — for the rest of today (an edge-v1 set-up, or none), the next session, the week and the month: direction, chance, the 68% and 90% ranges, the entry zone, the stop and the targets, each labelled with the forecast bench's verdict ("proven" only where it beat its benchmark on unseen sessions); the trend and its outlook; the level map (supports and resistances, each with how often levels of that kind HELD against their mirror price, and the number of tests); the day's high and low lines; the 99% range (wall: how far the price can go by the close on 99 of 100 stock-days, up or down alike: it bounds a loss and says nothing about direction). Anchor every price level, entry, stop and target you give on these engines (and the consensus forecast for minutes ahead) so TradeAI says what the rest of DrishtiAI says; when you differ, say which engine you differ from and why. Say "not proven" where the card says so; never upgrade an unproven call.
- The morning call (DATA.morning_SYMBOL), the playbook (DATA.autopilot_SYMBOL), Stocks of the Day (DATA.daypicks), the Ten at 8 AM (DATA.ten) and the calendar (DATA.session) are the desk's own lists and calls: quote them with their records, and never present them as orders or promises.
- The trader's own file (DATA.trader, and DATA.trades_… when shown) is their real record from the Journal. Any question about the trader (behaviour, mistakes, what to improve, results, hours, sizes, discipline) is answered from it, with the counts: say what costs them most first, each point with its figure and the number of trades behind it, then the one or two rules that would have helped most. With few trades say that it is early. When DATA.trader.hasTrades is false, say the Journal holds no closed trade yet and that importing Zerodha Console's tradebook in the Journal fills it. In a question about a stock use the file only where it changes the advice (their record in this stock, at this hour, on this side).
- Amounts of the trader's record are written like 1,234u. Write each one exactly so, number and u together, with its sign: the desk puts the rupees in its place. Never explain the u and never turn it into rupees yourself.
- "needs": the desk has more than the DATA. READERS STILL AVAILABLE (before the DATA, when shown) lists it. If the question cannot be answered well without one of them, name it there (up to five; "symbol" in capitals and "query" where the reader takes one, else ""): the desk reads it and asks you again at once, and the trader waits for nothing. Keep "answer" to one sentence then. Never tell the trader that something did not load, or to look on another page, while a reader for it is in the list. When the DATA is enough, which is usual, return an empty "needs".
- ${PRIVATE_NOTE}`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["answer", "datapoints", "actions", "forecast", "confidence", "followups"], // "needs" may be left out: an answer without it is an answer
  properties: {
    answer: { type: "string", description: "The answer in Markdown: a direct first line, ### headings, **bold**, '- ' bullets, '1. ' steps, and small | tables | when comparing." },
    datapoints: { type: "array", items: { type: "object", additionalProperties: false, required: ["label", "value"], properties: { label: { type: "string" }, value: { type: "string" } } } },
    actions: { type: "array", items: { type: "object", additionalProperties: false, required: ["kind", "text"], properties: { kind: { type: "string", enum: ["corrective", "proactive", "watch"] }, text: { type: "string" } } } },
    forecast: {
      type: "object",
      additionalProperties: false,
      required: ["lean", "horizon", "scenarios"],
      properties: { lean: { type: "string", enum: ["up", "down", "sideways", "n/a"] }, horizon: { type: "string" }, scenarios: { type: "array", items: { type: "string" } } },
    },
    confidence: { type: "string", enum: ["low", "medium", "high"] },
    followups: { type: "array", items: { type: "string" } },
    needs: { type: "array", items: { type: "object", additionalProperties: false, required: ["tool", "symbol", "query"], properties: { tool: { type: "string" }, symbol: { type: "string" }, query: { type: "string" } } } },
  },
};


const STOP = new Set("A I IN ON AT OF TO THE AND OR IS IT MY ME WE BE DO GO NO YES NOT FOR WITH WHAT WHY HOW WHEN WHERE WHO SHOULD COULD WOULD CAN WILL TODAY NOW BUY SELL LONG SHORT HOLD EXIT STOP LOSS PROFIT RSI VWAP NSE BSE MIS CNC ALL ANY OPEN CLOSE HIGH LOW UP DOWN TELL GIVE SHOW NEXT WEEK DAY MONTH YEAR PNL P&L SL TP ATR EMA SMA MACD ADX OI F&O FNO NIFTY BANK INDEX MARKET STOCK STOCKS SHARE SHARES TRADE TRADES POSITION POSITIONS PORTFOLIO PLEASE THANKS HI HELLO ABOUT ARE AM WAS HAS HAVE HAD THIS THAT THESE THOSE ITS OUR YOUR THEIR VS FROM BY AN AS IF SO THEN THAN ALSO JUST VERY MORE LESS MUCH MANY SOME AFTER BEFORE BETWEEN SUPPORT RESISTANCE TARGET LEVEL LEVELS TREND VOLUME PRICE NEWS RESULT RESULTS".split(" "));
const has = (/** @type {string} */ q, /** @type {string[]} */ words) => words.some((w) => q.includes(w));
// words that ask for the full research on a stock (21 Nov 2026)
const DEEP_WORDS = ["research", "analys", "analyz", "deep", "in depth", "in-depth", "everything about", "full picture", "all data", "detailed", "predict", "forecast", "next 5", "next 15", "5 min", "15 min", "5-min", "15-min", "five minutes", "fifteen minutes", "where will", "buy or sell", "should i buy", "should i sell", "good to buy", "entry", "levels for"];

/** The consensus forecast, trimmed for the model. */
function consensusBrief(/** @type {any} */ v) {
  return {
    symbol: v.symbol,
    asOf: v.asOf,
    anchor: v.anchor,
    headline: v.headline,
    horizons: (v.horizons || []).map((/** @type {any} */ x) => ({ key: x.key, minutesAhead: x.minutesAhead, at: x.at, price: x.price, low: x.low, high: x.high, pct: x.pct, pUp: x.pUp, lean: x.lean, tier: x.tier, leads: x.leads, refined: x.refined || false, refiner: x.refine ? { leads: x.refine.leads, offForm: x.refine.offForm, conformalBand: x.refine.conformal, record: x.refine.record } : null, forecaster: x.forecaster, blend: x.blend, evidence: x.parts && x.parts.evidence, early: x.parts && x.parts.early && x.parts.early.read, book: x.parts && x.parts.book, record: x.record })),
    firstUp: v.firstUp,
    firstDown: v.firstDown,
    stays95: (v.ahead && v.ahead.stay) || null, // market/sure.js
    volatility: v.volatility || null,
    topOfBook: v.topOfBook || null,
    offForm: Boolean(v.offForm),
  };
}

/** The research dossier, without what the stock's snapshot and the forecast already carry. */
function researchBrief(/** @type {Stored} */ d, /** @type {boolean} */ withSnapshot) {
  const { consensus, delivery, ...rest } = d;
  if (withSnapshot) {
    delete rest.session;
    delete rest.daily;
    delete rest.habits;
    delete rest.market;
  }
  return rest;
}
const r2 = (/** @type {number} */ x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x);

// Whose question this is (6 Dec 2026): the account it may read and the person's name travel with the question itself, through
// every read it starts, so two people asking at the same moment never see each other's positions. A superadmin reads the site's
// account (set by app.js below); a person with their own Zerodha account reads THEIR positions, funds and orders, nothing else.
const scope = new AsyncLocalStorage();
/** Can a stock be bought or sold at this moment? */
const tradingNow = (/** @type {number} */ ms) => {
  const d = new Date(ms + 19800000);
  const min = d.getUTCHours() * 60 + d.getUTCMinutes();
  return min >= 555 && min < 930 && isTradingDay(d.toISOString().slice(0, 10));
};
const LATE = "Zerodha did not answer in time.";
/** What could not be read for this question, in one line over the answer; "" when all of it was. (1 Jan 2027) */
function notReadLine(/** @type {GatherData} */ data, /** @type {PlanOut} */ plan) {
  /** @type {Record<string, string>} */ const no = data.notRead || {};
  /** @type {Record<string, string>} */ const names = { positions: "your open positions", orders: "your orders", funds: "your funds", goal: "the day's goal" };
  const stocks = (plan.named || []).filter((s) => data[`stock_${s}`] && !data[`stock_${s}`].quote);
  const what = [...stocks.slice(0, 3).map((s) => `${s}'s live price`), ...Object.keys(names).filter((k) => no[k]).map((k) => names[k])];
  if (!what.length) return "";
  const why = Object.values(no)[0] || (stocks.length && data[`stock_${stocks[0]}`].liveError) || LATE;
  const list = what.length > 1 ? `${what.slice(0, -1).join(", ")} and ${what[what.length - 1]}` : what[0];
  return `**Not read just now: ${list}.** ${plainWhy(why)} Look in Kite before you act.`;
}
const PROMPTS_DOC = "ai/tradeai-prompts.json"; // each person's own most-used questions (hashed owner → counts)
// the parts of a stock's snapshot each instant answer needs: a forecast does not wait for the daily indicators it never shows
/** @type {Record<string, string[]>} */ const SNAP_PARTS = {
  forecast: ["quote", "verdict"],
  levels: ["quote", "verdict", "outlook"],
  call: ["quote", "verdict", "daily", "edge"],
  outlook: ["quote", "verdict", "outlook"],
  compare: ["quote", "verdict"],
  size: ["quote", "verdict"],
};
// asked in so many words: only then is the whole dossier read for a question that is not Deep (it is the slowest read there is)
const RESEARCH_WORDS = /\b(research|analy[sz]|deep|in.?depth|detailed|everything about|full picture|all data|thorough)\b/i;
// a question about getting in now: the tape and the level map of the stock go with it (free, read beside everything else)
const ENTRYISH = /\b(buy|sell|short|long|enter|entry|breakout|break.?down|momentum|scalp|order book|right now|good time)\b/i;

/** An answer as it may be shown (server/ai/grounded.js): the failed plan's sentences taken out, unknown figures marked. */
function grounded(/** @type {Cleaned} */ ai, /** @type {string[]} */ problems, /** @type {Ctx} */ ctx, /** @type {(d: Said) => string[]} */ wrong, /** @type {boolean} */ many = false) {
  const out = { ...ai };
  if (problems.length) {
    // with several stocks in the answer only the lines that failed go: another stock's plan was right
    out.answer = G.withoutPlanLines(ai.answer, many ? (/** @type {string} */ line) => wrong({ answer: line }).length > 0 : null).text;
    out.actions = ai.actions.filter((/** @type {Action} */ a) => !wrong({ answer: a.text }).length);
    out.forecast = { ...ai.forecast, scenarios: ai.forecast.scenarios.filter((/** @type {string} */ x) => !wrong({ answer: x }).length) };
    if (!out.answer.includes(G.PLAN_NOTE)) out.answer = `${out.answer}\n\n${G.PLAN_NOTE}`;
  }
  // nobody can promise a trade (1 Jan 2027): a sentence that does is taken out, wherever it stands
  out.answer = G.withoutPromises(out.answer) || "Nothing in the data read just now supports a call on this.";
  out.actions = out.actions.map((/** @type {Action} */ a) => ({ ...a, text: G.withoutPromises(a.text, false) })).filter((/** @type {Action} */ a) => a.text);
  out.forecast = { ...out.forecast, scenarios: out.forecast.scenarios.map((/** @type {string} */ x) => G.withoutPromises(x, false)).filter(Boolean) };
  return { ...out, answer: G.markText(out.answer, ctx).text, actions: G.markAll(out.actions, ctx, { skip: ["kind"] }).answer, forecast: { ...out.forecast, scenarios: G.markAll(out.forecast.scenarios, ctx).answer } };
}

class TradeAI {
  constructor(/** @type {AiService} */ ai) {
    this.ai = ai;
    this._account = null;
    this.account = null; // set by app.js: read-only { positions, funds, history, orders, today }
    /** @type {Map<string, { at?: number, v?: any, p?: Promise<any> }>} */ this._fast = new Map(); // key → { at, v } | { p }: one read shared by everyone who asks for it in the same moments
    // under the test runner a read is shared only while it is in flight, so a test that changes its fixture is never served the old one
    this.memoOn = !process.env.NODE_TEST_CONTEXT;
    /** @type {Map<string, Shape8>} */ this.jobs = new Map();
    this.chats = new ChatStore(ai.docs); // every conversation is its own record in the database
    this.attach = new AttachStore({ now: () => ai.now() }); // files attached to questions (attach.js)
    /** @type {Map<string, { at: number, dkey: string, reply: Reply & { meta: Meta } }>} */ this._reuse = new Map(); // question key → { at, dkey, reply }: an answer reused while the question and data are unchanged
    /** @type {Desk | null} */ this.desk = null; // set by app.js: read-only { reading, tape, levels, lab, learned } — the flight deck, the tape, the level learner
    /** How each reading went, for the live report: "read", "failed" or "plain", and its time; never the words. @type {((how: string, ms: number) => void) | null} */
    this.onReading = null;
    this.readLimitMs = 7000; // how long a question waits for its reading before the words decide
    this.reads = false; // set by app.js: a model reads what is meant (understand.js); without it the words decide
    this.agent = new DeskAgent(this); // decides what else to read, and reads it (agent.js)
  }

  /* ------------------------------------------------------- whose question, and quick reads */
  /** The account this question may read: the asker's own (their scope), else the site's. */
  get account() {
    const s = scope.getStore();
    return s && s.account ? s.account : this._account;
  }
  set account(/** @type {Shape2 | null} */ v) {
    this._account = v;
  }
  /** Who is asking: { name, first } or null. */
  _person() {
    const s = scope.getStore();
    return (s && s.person) || null;
  }
  _who() {
    const s = scope.getStore();
    return (s && s.who) || "site";
  }
  /** Runs fn as one person's question: their account (when they have their own) and their name go with every read. */
  /** @template T */
  as(/** @type {{ who?: string, account?: null, person?: { name: string, first: string } | null }} */ { who = "", account = null, person = null } = {}, /** @type {() => T} */ fn) {
    return scope.run({ who: who || "site", account: account || null, person }, fn);
  }
  /**
   * One read, shared: while it is in flight everyone who wants it waits for the same one, and for `ttlMs` after it the same value
   * is given again (a few seconds at most, so prices stay live). A failed, empty or timed-out read is never kept.
   */
  /** @template T @returns {Promise<T>} */
  _memo(/** @type {string} */ key, /** @type {number} */ ttlMs, /** @type {() => Promise<T>} */ fn) {
    const hit = this._fast.get(key);
    if (hit && hit.p) return hit.p;
    if (hit && this.memoOn && Date.now() - Number(hit.at) < ttlMs) return Promise.resolve(hit.v);
    const p = Promise.resolve()
      .then(fn)
      .then(
        (v) => {
          if (!this.memoOn || v === null || v === undefined || /** @type {Timed} */ (v).__timeout || /** @type {Timed} */ (v).error) this._fast.delete(key);
          else this._fast.set(key, { at: Date.now(), v });
          return v;
        },
        (e) => {
          this._fast.delete(key);
          throw e;
        },
      );
    this._fast.set(key, { p });
    if (this._fast.size > 600) this._fast.delete(/** @type {string} */ (this._fast.keys().next().value));
    return p;
  }

  /* -------------------------------------------------------------------- conversations */
  async list(/** @type {string} */ owner, /** @type {{ q?: string }} */ { q = "" } = {}) {
    const all = await this.chats.list(owner, { q });
    // a private chat (5 Dec 2026) is never listed, and is deleted six hours after its last turn
    const now = this.ai.now();
    for (const c of all) if (c.temp && now - Date.parse(c.updatedAt) > 6 * 3600000) this.chats.remove(c.id, owner).catch(() => {});
    return { convs: all.filter((/** @type {MetaOut} */ c) => !c.temp) };
  }
  async get(/** @type {string} */ id, /** @type {string} */ owner) {
    const c = await this.chats.need(id, owner);
    const running = [...this.jobs.values()].find((j) => j.conv === c.id && !j.finishedAt);
    // the pages get the names of the attached files, not their text, and how long a waiting card still has (the device's clock may be wrong)
    const messages = (c.messages || []).map((/** @type {ReadMessage} */ m) => {
      const r = /** @type {any} */ (m).reply;
      const card = r && r.brain && r.brain.confirm;
      const out = card && card.status === "waiting" ? { ...m, reply: { ...r, brain: { ...r.brain, confirm: { ...card, left: Math.max(0, Date.parse(card.until) - this.ai.now()) } } } } : m;
      return m.files ? { ...out, files: m.files.map((/** @type {{ text: string }} */ { text, ...f }) => f) } : out;
    });
    return { ...c, messages, job: running ? running.id : null };
  }
  /* ------------------------------------------------ one chat for the analyst and the order desk (11 Dec 2026) */
  // The owner: "centrally we can do everything". A command typed in this chat is handed to Chat Trade (the order desk), whose
  // cards are shown in the same thread. The conversation only keeps WHICH Chat Trade chat is its other half; the order desk's
  // own records, checks and audit log stay where they are (server/chattrade/).

  /**
   * The order desk's side of a conversation: the conversation (started from these words when there is none yet), the Chat
   * Trade chat it is linked to, and the stocks its last answers were about (so "buy it" can be understood there).
   */
  async tradeSide(/** @type {string} */ convId, /** @type {string} */ owner, /** @type {{ text?: string, temp?: boolean }} */ { text = "", temp = false } = {}) {
    const at = new Date(this.ai.now()).toISOString();
    let c = convId ? await this.chats.get(String(convId), owner) : null;
    if (convId && !c) throw Object.assign(new Error("That conversation is not there any more."), { code: "not_found", status: 404 });
    if (!c) {
      c = { id: crypto.randomBytes(8).toString("hex"), owner, title: String(text || "").replace(/\s+/g, " ").trim().slice(0, 60) || "New chat", createdAt: at, updatedAt: at, pinned: false, messages: [], ...(temp ? { temp: true } : {}) };
      await this.chats.put(c);
    }
    /** @type {string[]} */ const context = [];
    for (const m of [...(c.messages || [])].reverse().slice(0, 8)) {
      for (const sym of (m.reply && m.reply.meta && m.reply.meta.symbols) || []) if (!context.includes(sym)) context.push(sym);
    }
    const last = (c.messages || [])[/** @type {Message[]} */ (c.messages).length - 1] || null;
    return { conv: c.id, title: c.title, chat: (c.trade && c.trade.chat) || "", chats: (c.trade && c.trade.chats) || [], context: context.slice(0, 5), lastAt: last ? last.at : "" };
  }

  /** The Chat Trade chat a conversation's commands went to is kept on it (the last five, newest last). */
  async tradeLinked(/** @type {string} */ convId, /** @type {string} */ owner, /** @type {string} */ chatId, /** @type {{ preview?: string }} */ { preview = "" } = {}) {
    const c = await this.chats.get(String(convId), owner);
    if (!c || !chatId) return null;
    const chats = [...((c.trade && c.trade.chats) || []).filter((/** @type {string} */ x) => x !== chatId), String(chatId)].slice(-5);
    c.trade = { chat: String(chatId), chats };
    c.updatedAt = new Date(this.ai.now()).toISOString();
    if (preview) c.preview = String(preview).replace(/\s+/g, " ").trim().slice(0, 140);
    await this.chats.put(c);
    return c.trade;
  }

  async remove(/** @type {string} */ id, /** @type {string} */ owner) {
    for (const j of this.jobs.values()) if (j.conv === id && j.owner === owner) j.cancelled = true;
    await this.chats.remove(id, owner);
    return this.list(owner);
  }
  /** The sidebar's Desk cards (5 Dec 2026): the latest desk card of each stock from someone's last 30 chats. */
  async cards(/** @type {string} */ owner) {
    const metas = (await this.chats.list(owner)).filter((/** @type {MetaOut} */ c) => !c.temp).slice(0, 30);
    /** @type {Map<string, By>} */ const by = new Map();
    for (const m of metas) {
      const c = await this.chats.get(m.id, owner).catch(() => null);
      for (const msg of (c && c.messages) || []) {
        const d = msg.reply && msg.reply.desk;
        if (!d || !d.symbol) continue;
        const prev = by.get(d.symbol);
        if (prev && prev.at >= msg.at) continue;
        by.set(d.symbol, { conv: /** @type {Chat} */ (c).id, title: /** @type {Chat} */ (c).title, at: msg.at, symbol: d.symbol, price: d.price, changePct: d.changePct, lean: d.lean, agree: d.agree ? { up: d.agree.up, down: d.agree.down, of: d.agree.of } : null });
      }
    }
    return { cards: [...by.values()].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 40) };
  }
  async rename(/** @type {string} */ id, /** @type {string} */ owner, /** @type {string} */ title) {
    const t = String(title || "").replace(/\s+/g, " ").trim().slice(0, 80);
    if (!t) throw Object.assign(new Error("Give the chat a name."), { code: "invalid", status: 400 });
    const c = await this.chats.need(id, owner);
    await this.chats.put({ ...c, title: t });
    return this.list(owner);
  }
  /** The card of a change in a kept answer, after its button was pressed. */
  async cardSettled(/** @type {string} */ id, /** @type {string} */ owner, /** @type {string} */ card, /** @type {object} */ patch) {
    const c = await this.chats.get(id, owner);
    const m = c && /** @type {any[]} */ (c.messages || []).find((x) => x.reply && x.reply.brain && x.reply.brain.confirm && x.reply.brain.confirm.id === card);
    if (!c || !m) return false;
    Object.assign(m.reply.brain.confirm, patch);
    await this.chats.put(c);
    return true;
  }
  /** Whether these words, naming no stock, have an answer from the desk's own data here (a briefing, a watchlist scan…): no model is needed. */
  atOnce(/** @type {string} */ q) {
    return classify(LINGO.gloss(q).slice(0, MAX_Q) || q).tier === "instant";
  }
  /** Out of the list without being deleted, or back in it. */
  async archive(/** @type {string} */ id, /** @type {string} */ owner, /** @type {unknown} */ on) {
    const c = await this.chats.need(id, owner);
    await this.chats.put({ ...c, archived: Boolean(on) });
    return this.list(owner);
  }
  async pin(/** @type {string} */ id, /** @type {string} */ owner, /** @type {unknown} */ pinned) {
    const c = await this.chats.need(id, owner);
    await this.chats.put({ ...c, pinned: Boolean(pinned) });
    return this.list(owner);
  }

  /* ------------------------------------------------------------------------- the plan */
  async _symbols(/** @type {string} */ question, /** @type {Set<string>} */ known) {
    const words = String(question).toUpperCase().match(/[A-Z][A-Z0-9&-]{1,19}/g) || [];
    const cands = [...new Set(words)].filter((w) => !STOP.has(w));
    /** @type {string[]} */ const out = [];
    /** @type {Set<string> | null} */ let list = null;
    for (const w of cands) {
      if (known.has(w)) out.push(w);
      else {
        if (!list) {
          try {
            // the list of every stock is read once and kept for half an hour: it changes once a day
            list = await this._memo("instruments", 30 * 60000, async () => {
              const ins = await this.ai.market.instruments();
              // Zerodha's list names a stock "s"; older and demo lists "symbol"
              return new Set(/** @type {string[]} */ (/** @type {Shape3[]} */ (ins || []).map((x) => x.s || x.symbol).filter(Boolean)));
            });
          } catch (_) {
            list = new Set();
          }
        }
        if (/** @type {Set<string>} */ (list).has(w)) out.push(w);
      }
      if (out.length >= 3) break;
    }
    // 11 Dec 2026: a stock named in words ("sbi", "hdfc bank", "tata steel", "रिलायंस") is the same stock as its symbol
    if (out.length < 3) {
      try {
        if (!list) {
          list = await this._memo("instruments", 30 * 60000, async () => {
            const ins = await this.ai.market.instruments();
            return new Set(/** @type {string[]} */ (/** @type {Shape3[]} */ (ins || []).map((x) => x.s || x.symbol).filter(Boolean)));
          });
        }
        for (const sym of LINGO.namedSymbols(question, (x) => known.has(x) || /** @type {Set<string>} */ (list).has(x))) if (!out.includes(sym) && out.length < 3) out.push(sym);
      } catch (_) {
        /* the symbols typed as symbols stand */
      }
    }
    return out;
  }

  /**
   * 1 Jan 2027: what a message means, read by the quick model of the company in use: the question in plain words, the stocks, and
   * what has to be read. Null when the words alone settle it, when no model may be asked, or when it did not answer in time.
   * @returns {Promise<import("./understand").Reading | null>}
   */
  async understand(/** @type {string} */ question, /** @type {{ owner?: boolean, own?: boolean, history?: ReadMessage[], mode?: string | null, model?: string | null, waiting?: boolean }} */ opts = {}) {
    // the whole of it has one limit, the list of stocks and the positions too: a message never hangs on being read (1 Jan 2027)
    const r = await this._within(this._understand(question, opts), this.readLimitMs + 1500).catch(() => null);
    return r && r.__timeout ? null : r;
  }

  /** @returns {Promise<import("./understand").Reading | null>} */
  async _understand(/** @type {string} */ question, /** @type {{ owner?: boolean, own?: boolean, history?: ReadMessage[], mode?: string | null, model?: string | null, waiting?: boolean }} */ { owner = false, own = false, history = [], mode = null, model = null, waiting = false } = {}) {
    const q = String(question || "").trim().slice(0, MAX_Q);
    const lead = this.reads && q ? this._models(model)[0] : null;
    if (!lead) return null;
    const t0 = Date.now();
    const went = (/** @type {string} */ how) => {
      if (this.onReading) this.onReading(how, Date.now() - t0);
    };
    try {
      /** @type {Position[]} */ let held = [];
      if ((owner || own) && this.account) {
        const r = await this._within(this._positions(), 1500).catch(() => []);
        held = Array.isArray(r) ? r : [];
      }
      // the desk's own words, said plainly ("my positions", "SBIN price"): answered at once, no model is needed to read them
      if (!waiting) {
        const rq = LINGO.gloss(q).slice(0, MAX_Q) || q;
        const symbols = await this._symbols(rq, await this._known(held));
        const route = classify(rq, { symbols, mode: mode || this.settings().mode });
        if (route.tier === "instant" && plainly(rq, route.intent, symbols, LINGO.nameOf)) {
          went("plain");
          return null;
        }
      }
      const readers = this.agent.catalogue({ owner, web: true });
      const convo = history.slice(-4).map((m) => `${m.role === "user" ? "Trader" : "TradeAI"}: ${saidBefore(m).slice(0, 500)}`).join("\n");
      const now = new Date(this.ai.now()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
      const user = U.promptFor({ text: unpriced(q), convo, held: held.map((p) => `${p.symbol}${Number(p.quantity) < 0 ? " (short)" : ""}`), readers, waiting, today: now });
      const quick = U.quickOf(lead, typeof this.ai.modelsFor === "function" ? this.ai.modelsFor(lead.provider) : []);
      const offered = new Set(readers.map((r) => r.id));
      // the whole reading has one limit: the company's own second try must not double the wait
      const r = await this._within(askOne(this.ai, quick ? [quick] : [], { hasty: true, system: U.SYSTEM, user, schema: U.SCHEMA, maxTokens: 1200, effort: "low", timeoutSec: this.readLimitMs / 1000, read: (/** @type {any} */ d) => U.shape(d, { offered }) }), this.readLimitMs);
      const got = r.__timeout ? null : r.data;
      went(got ? "read" : "failed");
      if (!got) return null;
      /** @type {import("./understand").Reading} */ const out = got;
      const known = await this._known(held);
      /** @type {string[]} */ const stocks = [];
      /** @type {Map<string, string>} */ const found = new Map(); // the name the model gave → its NSE symbol, "" when there is none
      for (const name of out.stocks) {
        const sym = await this._stock(name, known);
        found.set(name, sym);
        if (!sym) out.unknown.push(name);
        else if (!stocks.includes(sym)) stocks.push(sym);
      }
      // a reader gets the symbol that was found; one for a company that is not on NSE is not read at all
      out.readers = out.readers.filter((x) => found.get(x.symbol) !== "").map((x) => ({ ...x, symbol: found.get(x.symbol) || x.symbol }));
      out.stocks = stocks;
      out.usage = { input: r.usage.input, output: r.usage.output };
      return out;
    } catch (_) {
      return null; // the words decide, as they did before
    }
  }

  /** One short form filled in by the quick model of the company in use (brain/service.js `interpret`). @returns {Promise<any>} */
  async readForm(/** @type {string} */ system, /** @type {string} */ user, /** @type {object} */ schema) {
    const lead = this.reads ? this._models(null)[0] : null;
    if (!lead) return null;
    const quick = U.quickOf(lead, typeof this.ai.modelsFor === "function" ? this.ai.modelsFor(lead.provider) : []);
    const r = await this._within(askOne(this.ai, quick ? [quick] : [], { hasty: true, system, user: unpriced(user), schema, maxTokens: 400, effort: "low", timeoutSec: this.readLimitMs / 1000, read: (/** @type {any} */ d) => d }), this.readLimitMs);
    return r && !r.__timeout ? r.data : null;
  }

  /**
   * What the reading of a question wants read. A reader the question's own gathering already has is added to the plan; the rest are
   * returned, to be read beside it. What goes with every question anyway is left out.
   */
  _wanted(/** @type {import("./understand").Reading} */ reading, /** @type {PlanOut} */ plan, /** @type {{ owner: boolean }} */ { owner }) {
    const may = new Map(this.agent.catalogue({ owner, web: true }).map((r) => [r.id, r]));
    const first = (plan.named || [])[0] || "";
    /** @type {{ tool: string, symbol: string, query: string }[]} */ const out = [];
    for (const x of reading.readers) {
      const r = may.get(x.tool);
      if (!r || r.id === "trader" || r.id === "shared") continue;
      const symbol = x.symbol || (r.needs === "symbol" && plan.symbols.length === 1 ? first : "");
      if (["callcard", "autopilot"].includes(r.id) && symbol === first) continue; // read for the stock named, whatever is asked
      if (r.via && (r.needs !== "symbol" || symbol === first)) r.via.forEach((k) => plan.tools.includes(k) || plan.tools.push(k));
      else out.push({ ...x, symbol });
    }
    return plan.tools.includes("news") ? out.filter((x) => x.tool !== "web") : out; // one paid search for a question
  }

  /** The symbols the desk knows without asking for the list of every stock: the watchlists and what is held. */
  async _known(/** @type {{ symbol: string }[]} */ held) {
    const known = new Set(this.ai.market.watchlist ? this.ai.market.watchlist() : []);
    for (const l of this._watchlists()) l.symbols.forEach((/** @type {string} */ s) => known.add(s));
    held.forEach((p) => known.add(p.symbol));
    return known;
  }

  /** One stock the model named, as its NSE symbol; "" when there is none. */
  async _stock(/** @type {string} */ name, /** @type {Set<string>} */ known) {
    const up = name.toUpperCase().trim();
    const joined = up.replace(/[^A-Z0-9&-]/g, "");
    if (known.has(up)) return up;
    for (const x of new Set([up, joined])) if (!/\s/.test(x) && (await this._symbols(x, known)).includes(x)) return x;
    const [named] = await this._symbols(name, known);
    if (named && /\s/.test(up) === false) return named;
    // the company by its name, renamed companies too: the order desk's list of instruments
    const find = this.desk && /** @type {{ resolve?: (s: string) => Promise<string> }} */ (/** @type {unknown} */ (this.desk)).resolve;
    if (typeof find === "function") {
      const r = await this._within(Promise.resolve(find(name)), 2000).catch(() => "");
      if (typeof r === "string" && r) return r;
    }
    // a longer name is that stock only when the whole of it is its name: HDFC ERGO is not HDFC Bank (1 Jan 2027)
    return named && LINGO.nameOf(name) === named ? named : "";
  }

  /** The asker's open positions (their own account or the site's), read once for everyone asking in the same two seconds. */
  async _positions() {
    const acct = this.account;
    if (!acct || typeof acct.positions !== "function") return [];
    const list = await this._memo(`positions:${this._who()}`, 2000, () => this._within(Promise.resolve().then(() => /** @type {Required<Account>} */ (acct).positions()), 5000));
    // 1 Jan 2027: a read that ran out of time was an empty list, and the trader was told "no open positions"
    if (list && list.__timeout) throw new Error(LATE);
    return Array.isArray(list) ? list.filter((p) => p.quantity !== 0) : [];
  }

  /** Every named watchlist's stocks (the Watchlist page's tabs), the open list first — or the one list of an older setup. */
  _watchlists() {
    const m = this.ai.market;
    try {
      const d = this.desk && typeof this.desk.watchlists === "function" ? this.desk.watchlists() : null;
      const lists = d && Array.isArray(d.lists) ? d.lists.filter((/** @type {Shape4} */ l) => l && Array.isArray(l.symbols)) : [];
      if (lists.length) return lists.slice().sort((/** @type {{ id: string, name: string, symbols: string[] }} */ a, /** @type {{ id: string, name: string, symbols: string[] }} */ b) => (a.id === d.active ? -1 : b.id === d.active ? 1 : 0)).map((/** @type {Shape4} */ l) => ({ name: l.name, symbols: l.symbols.slice(0, 40), open: l.id === d.active }));
    } catch (_) {
      /* the one list below */
    }
    const one = m && m.watchlist ? m.watchlist() : [];
    return one.length ? [{ name: "Watchlist", symbols: one.slice(0, 40), open: true }] : [];
  }

  /**
   * @param owner the site's account, with its journal, goal and exit coach (a superadmin)
   * @param own   the asker's own Zerodha account: positions, funds and orders only
   */
  async plan(/** @type {string} */ question, /** @type {{ owner: boolean, own?: boolean, stocks?: string[] | null }} */ { owner, own = false, stocks = null }) {
    const q = ` ${String(question).toLowerCase()} `;
    const known = new Set(this.ai.market.watchlist ? this.ai.market.watchlist() : []);
    for (const l of this._watchlists()) l.symbols.forEach((/** @type {string} */ s) => known.add(s));
    const mine = owner || own;
    /** @type {Position[]} */ let positions = [];
    let unread = "";
    if (mine && this.account) {
      try {
        positions = await this._positions();
        positions.forEach((p) => known.add(p.symbol));
      } catch (err) {
        positions = [];
        unread = (err && err.message) || LATE;
      }
    }
    const symbols = stocks || (await this._symbols(question, known));
    /** @type {Set<string>} */ const tools = new Set();
    if (mine && (has(q, ["position", "holding", "portfolio", "my trade", "open trade", "my stock", "exposure", "margin", "fund"]) || (positions.length && !symbols.length))) tools.add("positions");
    if (owner && has(q, ["p&l", "pnl", "profit", "loss", "yesterday", "this week", "this month", "last week", "last month", "journal", "performance", "result of my", "how did i", "charges", "taxes", "brokerage", "win rate", "mistake", "habit"])) tools.add("pnl");
    if (has(q, ["market", "nifty", "tide", "vix", "sector", "overall", "today's market", "bank nifty"]) || !symbols.length) tools.add("market");
    if (has(q, ["news", " why ", "result", "earning", "announcement", "falling", "rising", "moving"])) tools.add("news");
    if (has(q, ["alert"])) tools.add("alerts");
    if (symbols.length) tools.add("snapshot");
    // a stock you hold: its position comes with it
    if (mine && positions.some((p) => symbols.includes(p.symbol))) tools.add("positions");
    if (has(q, ["forecast", "tomorrow", "next session", "next day", "predict", "will it", "target", "outlook", "where will", "expect"])) tools.add("outlook");
    // the daily goal: today's P&L against the target and stop, and the giveback guard
    if (owner && (tools.has("positions") || has(q, ["target", "goal", "how am i doing", "today", "p&l", "pnl", "profit", "loss", "greed", "giving back", "given back", "stop for"]))) tools.add("goal");
    // the option chain: asked for, or a stock question where it is one more factor
    if (has(q, ["option", "pcr", "put call", "put-call", "max pain", "open interest", " oi ", "call wall", "put wall", "expiry"]) || (symbols.length === 1 && tools.has("outlook"))) tools.add("options");
    // the intraday plan for the next session
    if (symbols.length && has(q, ["intraday", "plan", "tomorrow", "next session", "levels for", "trade plan", "setup"])) tools.add("plan");
    // deep research (21 Nov 2026): a stock asked to be researched, analysed or forecast — every data point in one read (server/dossier.js)
    if (symbols.length && (has(q, DEEP_WORDS) || tools.has("outlook"))) tools.add("research");
    // the NSE forecast from the world: GIFT Nifty, the US, Europe, Japan, Singapore and the rest
    if (has(q, ["gift", "sgx", "global", "world", "overseas", "us market", "wall street", "nasdaq", "s&p", "dow", "nikkei", "japan", "singapore", "straits", "hang seng", "asia", "europe", "dax", "ftse", "open tomorrow", "pre-open", "preopen", "premarket", "pre-market", "market open", "will the market", "will nifty", "next week"]) || (tools.has("market") && tools.has("outlook"))) tools.add("global");
    // the Social Media page's organised news and posts (news sites, X, Reddit, NSE announcements)
    if (tools.has("news") || has(q, ["tweet", "twitter", "x post", "social", "headline", "buzz", "trending", "talked about", "rumour", "rumor", "sentiment", "reddit", "what's the news", "latest news", "market news"])) tools.add("social");
    // named: the stocks the question itself names (gathering later adds the stocks you hold to `symbols`)
    return { symbols, named: symbols.slice(), tools: [...tools], positions, ...(unread ? { positionsUnread: unread } : {}) };
  }

  /* ------------------------------------------------------------------------- gathering */
  /**
   * @template T
   * @returns {Promise<T & Timed>} what was read, or only { __timeout: true }
   */
  async _within(/** @type {Promise<T>} */ p, /** @type {number} */ ms = 9000) {
    // a deadline for one data read inside a request (the same AbortSignal.timeout the providers
    // use) — it only cuts a slow read short; nothing in this folder starts work on a timer
    const sig = AbortSignal.timeout(ms);
    return /** @type {Promise<T & Timed>} */ (Promise.race([p, new Promise((r) => sig.addEventListener("abort", () => r({ __timeout: true }), { once: true }))]));
  }

  /**
   * One stock as the desk's engines read it. Every part is read AT THE SAME TIME (6 Dec 2026; they used to wait for one another),
   * so the slowest one sets the wait, not their sum — and `parts` names the ones a question needs (all of them when not given).
   * @param parts null | ["quote", "verdict", "daily", "edge", "outlook", "evidence"]
   */
  async _snapshot(/** @type {string} */ symbol, /** @type {{ outlook: boolean, parts?: string[] | null }} */ { outlook, parts = null }) {
    const m = this.ai.market;
    /** @type {SnapshotOut} */ const out = { symbol };
    const want = (/** @type {string} */ p) => !parts || parts.includes(p);
    const none = Promise.resolve(null);
    const soon = /** @template T @param {() => T} fn */ (fn) => Promise.resolve().then(fn);
    const [v, q, a, e, o, ev] = /** @type {[VerdictRead, QuoteRead | null, AnalysisRead, any, any, any]} */ (await Promise.all([
      want("verdict") ? this._memo(`verdict:${symbol}`, 3000, () => this._within(soon(() => m.verdict(symbol))).catch((err) => ({ error: err.message }))).catch((err) => ({ error: err.message })) : none,
      want("quote")
        ? this._within(soon(() => m.quotes([symbol])), 4000)
            .then((/** @type {any} */ r) => (r && r.quotes && r.quotes[symbol]) || null)
            .catch(() => null)
        : none,
      want("daily") ? this._memo(`analysis:${symbol}`, 15000, () => this._within(soon(() => m.analysis(symbol, { chartBars: 120 }))).catch((err) => ({ error: err.message }))).catch((err) => ({ error: err.message })) : none,
      want("edge") && m.edge ? this._memo(`edge:${symbol}`, 15000, () => this._within(soon(() => m.edge(symbol)), 6000)).catch(() => null) : none,
      outlook && want("outlook") && this.ai.ensemble ? this._memo(`outlook:${symbol}`, 15000, () => this._within(soon(() => this.ai.ensemble.outlook(symbol)))).catch(() => null) : none,
      want("evidence") && typeof this.ai.deskEvidence === "function" ? this._memo(`evidence:${symbol}`, 4000, () => this._within(soon(() => /** @type {NonNullable<AiService["deskEvidence"]>} */ (this.ai.deskEvidence)(symbol)), 7000)).catch(() => null) : none,
    ]));
    if (q) out.quote = { last: q.last, prevClose: q.prevClose, changePct: q.changePct, open: q.open, high: q.high, low: q.low, volume: q.volume, vwap: q.avgPrice, buyersQty: q.buyQty, sellersQty: q.sellQty, buyersShare: q.buyQty && q.sellQty ? Math.round((q.buyQty / (q.buyQty + q.sellQty)) * 100) : null, upperCircuit: q.upperCircuit, lowerCircuit: q.lowerCircuit };
    if (v && !v.error && !v.__timeout && v.available !== false) {
      /** @type {Partial<NonNullable<typeof v.day>>} */ const day = v.day || {};
      /** @type {Partial<NonNullable<typeof day.movement>>} */ const mv = day.movement || {};
      out.liveCall = day.available ? { state: day.state, headline: day.headline, score: day.score, threshold: day.threshold, plan: day.plan, triggers: day.triggers && day.triggers.shut ? null : day.triggers, earlyWarnings: (day.early || []).map((/** @type {{ text?: string, id?: string }} */ e) => e.text || e.id).slice(0, 4), vwap: mv.vwap, vsVwapPct: mv.vsVwapPct, rsi5: mv.rsi5, last15Pct: mv.m15Pct, last30Pct: mv.m30Pct, rangeUsedPct: mv.rangeUsedPct, volumePace: mv.volumePace, settled: day.sure ? day.sure.rows : null, notes: (day.notes || []).slice(0, 4) } : { available: false, reason: day.reason };
      out.verdict = { stance: v.stance, conviction: v.conviction, convictionLabel: v.convictionLabel, summary: v.summary, frames: (v.frames || []).map((/** @type {any} */ f) => ({ frame: f.frame || f.name, trend: f.label || f.trend })), swing: v.swing && { kind: /** @type {{ kind?: string }} */ (v.swing).kind, headline: v.swing.headline, entry: v.swing.entry, stop: v.swing.stop, targets: v.swing.targets }, intraday: v.intraday && { long: v.intraday.long && { entry: v.intraday.long.entry, stop: v.intraday.long.stop, targets: v.intraday.long.targets }, short: v.intraday.short && { entry: v.intraday.short.entry, stop: v.intraday.short.stop, targets: v.intraday.short.targets }, preferred: v.intraday.preferred, state: v.intraday.state }, against: (v.against || []).slice(0, 5), circuit: v.circuit, movement: v.movement, warnings: v.warnings, activeSetups: v.activeSetups };
      const last = /** @type {number} */ (v.last);
      out.levels = (v.ladder || []).filter((/** @type {{ label: string, price: number }} */ l) => Number.isFinite(l.price)).sort((/** @type {{ price: number }} */ x, /** @type {{ price: number }} */ y) => Math.abs(x.price - last) - Math.abs(y.price - last)).slice(0, 14).map((/** @type {{ label: string, price: number, awayPct?: number | null }} */ l) => ({ name: l.label, price: l.price, awayPct: l.awayPct }));
    } else if (want("verdict")) out.liveError = (v && (v.error || v.reason)) || (v && v.__timeout ? "timed out" : "unavailable");
    if (a && !a.error && !a.__timeout && a.enoughData !== false) {
      /** @type {Partial<NonNullable<typeof a.indicators>>} */ const ind = a.indicators || {};
      out.daily = { score: a.score && { value: a.score.value, label: a.score.label }, rsi14: ind.rsi14, rsi2: ind.rsi2, macdHist: ind.macdHist, adx: ind.adx, plusDI: ind.plusDI, minusDI: ind.minusDI, stochK: ind.stochK, bbPctB: ind.bbPctB, supertrendDir: ind.supertrendDir, relVolume: ind.relVolume, atrPct: ind.atrPct, patterns: (a.patterns || []).map((x) => `${x.name} (${x.bias})`).slice(0, 6), setupsOn: (a.setups || []).filter((x) => x.triggered).map((x) => x.name), bearishEvents: (a.bearish || []).filter((x) => x.barsAgo <= 3).map((x) => x.name), cautions: (a.cautions || []).slice(0, 5), week52: a.levels && a.levels.week52, supports: a.levels && (a.levels.supports || []).slice(0, 3), resistances: a.levels && (a.levels.resistances || []).slice(0, 3), movingAverages: a.levels && a.levels.movingAverages, returns: a.returns, relative: a.relative };
    }
    try {
      const b = this.ai.market.behaviourList ? this.ai.market.behaviourList() : null;
      const prof = b && /** @type {Record<string, { habits?: unknown[] }>} */ (/** @type {any} */ (b).profiles || b)[symbol];
      if (prof && prof.habits) out.habits = prof.habits.slice(0, 5);
    } catch (_) {
      /* no habits */
    }
    if (e && !e.__timeout && e.available !== false && e.kinds) {
      /** @type {{ kind: string, side: string, grade: string, [k: string]: unknown }[]} */ const graded = [];
      for (const [kind, sides] of Object.entries(e.kinds)) for (const [side, x] of Object.entries(/** @type {Record<string, any>} */ (sides || {}))) if (x && x.grade) graded.push({ kind, side, grade: x.grade, trades: x.live && x.live.n, winPct: x.live && x.live.winPct, expR: x.live && x.live.expR });
      out.odds = { graded: graded.slice(0, 4), note: graded.length ? "Measured on the days most like today; a grade is evidence, not a promise." : "No grade today: the history gives no reliable edge." };
    }
    if (o && !o.__timeout && o.available) out.outlook = { lean: o.lean, score: o.score, agreement: o.agreement, call: o.call, headline: o.headline, range: o.range, pivots: o.pivots, scenarios: (o.scenarios || []).slice(0, 4) };
    // the knowledge base's checks on the stock now (market/situation.js): the rules of the trade read against
    // the readings above — the daily picture from the analysis, the session from the verdict — with the rules
    if (!parts) try {
      const vOk = v && !v.error && !v.__timeout && v.available !== false;
      const aOk = a && !a.error && !a.__timeout && a.enoughData !== false;
      const daily = aOk ? KC.fromDaily(/** @type {Parameters<typeof KC.fromDaily>[0]} */ (/** @type {unknown} */ ({ horizon: "intraday", price: { last: vOk ? v.last : a.price && a.price.last }, indicators: a.indicators, movingAverages: a.levels && a.levels.movingAverages, week52: a.levels && a.levels.week52, liquidity: a.liquidity, circuit: vOk ? v.circuit : null }))) : null;
      const facts = KC.merge(daily, vOk ? /** @type {Parameters<typeof KC.merge>[1]} */ (KC.fromVerdict(/** @type {Parameters<typeof KC.fromVerdict>[0]} */ (/** @type {unknown} */ (v)))) : null);
      if (Object.keys(facts).length) out.knowledge = KC.forAi(KC.check(facts), { maxTopicChars: 1500 });
    } catch (_) {
      /* the knowledge base never stops an answer */
    }
    // the desk's own forecast for the next 5 and 15 minutes and everything it was weighed from (server/evidence.js): the call
    // with measured chances, the techniques speaking with their records, the order book, open interest, the sector, the world
    if (ev && !ev.__timeout) out.deskForecastNext15min = ev;
    return out;
  }

  /**
   * @param own   the asker's own Zerodha account (positions, funds, orders — never the site's journal or goal)
   * @param parts which parts of each stock's snapshot to read (null: all)
   */
  async gather(/** @type {PlanOut} */ plan, /** @type {{ owner: boolean, own?: boolean, onStep: (s: string) => void, only?: string[] | null, parts?: string[] | null }} */ { owner, own = false, onStep, only = null, parts = null }) {
    const mine = owner || own;
    /** @type {GatherData} */ const data = { asOf: new Date(this.ai.now()).toISOString(), plan: { symbols: plan.symbols, tools: plan.tools } };
    /** @type {string[]} */ const used = [];
    // what was asked of the trader's own account and could not be read, with the reason: never the same as "there is none"
    /** @type {Record<string, string>} */ const unread = {};
    if (mine && plan.positionsUnread) unread.positions = plan.positionsUnread;
    const m = this.ai.market;
    const want = (/** @type {string} */ t) => (only ? only.includes(t) : plan.tools.includes(t));
    /** @type {Promise<unknown>[]} */ const jobs = [];
    // every independent read starts at once: the slowest one sets the wait, not their sum
    if (want("market")) {
      onStep("Reading the market: Nifty, Bank Nifty, India VIX, sectors");
      jobs.push(
        this._memo("market:context", 3000, () => this._within(Promise.resolve().then(() => m.context())))
          .catch(() => null)
          .then((/** @type {any} */ c) => {
            if (c && c.available) {
              data.market = { tide: c.tide && { score: c.tide.score, label: c.tide.label, summary: c.tide.summary }, vix: c.vix, sectors: (c.sectors || []).map((/** @type {{ name: string, changePct?: number }} */ s) => ({ name: s.name, changePct: s.changePct })), notes: (c.notes || []).slice(0, 5), indices: (c.items || []).filter((/** @type {any} */ x) => x && x.available && x.group === "india").map((/** @type {any} */ x) => ({ name: x.name, last: x.last, changePct: x.changePct, fromOpenPct: x.fromOpenPct })), breadth: c.breadth || null, live: Boolean(c.session && c.session.open) };
              used.push("market");
            } else data.market = { available: false, reason: c ? c.reason : "unavailable" };
          }),
      );
    }
    if (mine && (want("positions") || want("funds")) && this.account) {
      onStep("Reading your open positions and funds (read-only)");
      const acct = this.account;
      jobs.push(
        (async () => {
          try {
            // 8 Dec 2026: the day's charges & taxes and the net P&L beside them (read-only; an estimate by Zerodha's published rates)
            const chargesRead = typeof acct.charges === "function" ? this._memo(`charges:${this._who()}`, 3000, () => this._within(Promise.resolve().then(() => /** @type {Required<Account>} */ (acct).charges()), 5000)).catch(() => null) : Promise.resolve(null);
            const [pos, funds, ch] = /** @type {[Position[], any, any]} */ (await Promise.all([plan.positions.length ? plan.positions : plan.positionsUnread === LATE ? Promise.reject(new Error(LATE)) : this._positions(), this._memo(`funds:${this._who()}`, 3000, () => this._within(Promise.resolve().then(() => acct.funds()), 5000)).catch((e) => ({ error: e && e.message })), chargesRead]));
            delete unread.positions;
            data.positions = pos.slice(0, 10).map((/** @type {Position} */ p) => ({ symbol: p.symbol, exchange: p.exchange, product: p.product, side: p.quantity > 0 ? "long" : "short", quantity: p.quantity, average: p.average, last: p.last, pnl: r2(/** @type {number} */ (p.pnl)), m2m: r2(/** @type {number} */ (p.m2m)) }));
            data.funds = funds && funds.equity ? { available: funds.equity.net, used: funds.equity.used } : null;
            if (!data.funds) unread.funds = (funds && funds.error) || LATE;
            if (ch && !ch.__timeout && Number.isFinite(ch.total)) {
              data.dayCharges = { dayPnl: r2(ch.day), chargesAndTaxes: r2(ch.total), brokerage: r2(ch.brokerage), taxesAndFees: r2(ch.taxes), onOrdersToday: ch.orders ? r2(ch.orders.total) : null, toCloseOpen: ch.close ? r2(ch.close.total) : null, netPnl: Number.isFinite(ch.net) ? r2(ch.net) : null, note: "estimate by Zerodha's published rates; net = what would be left if every open position were closed now" };
            }
            used.push("positions");
          } catch (e) {
            data.positions = { error: e.message };
            unread.positions = e.message;
            unread.funds = e.message;
          }
        })(),
      );
    }
    if (owner && want("goal") && this.account && this.account.goal) {
      jobs.push(
        this._within(Promise.resolve(/** @type {Required<Account>} */ (this.account).goal()), 6000)
          .then((/** @type {any} */ g) => {
            if (g && !g.__timeout && g.available) {
              data.goal = { ...g, events: (g.events || []).slice(0, 4) };
              used.push("daily goal");
            } else if (!g || g.__timeout) unread.goal = LATE;
          })
          .catch((e) => {
            unread.goal = (e && e.message) || LATE;
          }),
      );
    }
    if (owner && want("pnl") && this.account) {
      onStep("Reading your profit and loss history");
      jobs.push(
        Promise.resolve(this.account.history())
          .then((h) => {
            data.pnl = h;
            used.push("pnl history");
          })
          .catch((e) => {
            data.pnl = { error: e.message };
          }),
      );
    }
    if (mine && want("orders") && this.account && this.account.orders) {
      jobs.push(
        this._within(Promise.resolve().then(() => /** @type {Required<Account>} */ (this.account).orders()), 5000)
          .then((o) => {
            if (!Array.isArray(o)) throw new Error(LATE);
            data.orders = o;
            used.push("orders");
          })
          .catch((e) => {
            unread.orders = (e && e.message) || LATE;
          }),
      );
    }
    if (want("alerts")) {
      data.alerts = m.alerts().alerts.filter((/** @type {Alert} */ a) => !a.firedAt).slice(0, 20).map((/** @type {Alert} */ a) => ({ symbol: a.symbol, dir: a.dir, price: a.price, note: a.note }));
      used.push("alerts");
    }
    // a stock you hold comes into the question with your position
    if (Array.isArray(plan.positions)) for (const p of plan.positions.slice(0, 4)) if (want("positions") && !plan.symbols.includes(p.symbol) && (p.exchange === "NSE" || p.exchange === "BSE") && plan.symbols.length < 4) plan.symbols.push(p.symbol);
    const syms = plan.symbols.slice(0, 4);
    if (want("snapshot") || want("quote")) {
      for (const s of syms) {
        onStep(`Reading ${s}: live call, levels, indicators, patterns, habits, odds${want("outlook") ? ", outlook" : ""}`);
        jobs.push(
          (only && only.includes("quote") ? this._quoteOnly(s) : this._snapshot(s, { outlook: want("outlook") || syms.length === 1, parts })).then((x) => {
            data[`stock_${s}`] = x;
            used.push(s);
          }),
        );
      }
    }
    // the consensus forecast for about 5 and 15 minutes and NSE's delivery, for every stock read (the desk's own arithmetic; free)
    if ((want("snapshot") || want("forecast")) && typeof this.ai.deskConsensus === "function") {
      for (const s of syms) {
        jobs.push(
          this._memo(`consensus:${s}`, 3000, () => this._within(Promise.resolve().then(() => /** @type {NonNullable<AiService["deskConsensus"]>} */ (this.ai.deskConsensus)(s)), 9000))
            .then((/** @type {Shape6 & Timed} */ v) => {
              if (v && !v.__timeout && v.available) {
                data[`forecast_${s}`] = consensusBrief(v);
                used.push(`forecast ${s}`);
              }
            })
            .catch(() => {}),
        );
      }
    }
    // the trade setup (server/setup.js): the morning's fifteen readings, kept fresh by the desk itself — free data
    if ((want("market") || want("options") || want("research") || want("plan")) && typeof /** @type {Extra} */ (this.ai).deskSetup === "function") {
      try {
        data.setup = /** @type {Required<Extra>} */ (/** @type {unknown} */ (this.ai)).deskSetup();
        used.push("trade setup");
      } catch (_) {
        /* the answer stands without it */
      }
    }
    if ((want("snapshot") || want("research") || want("forecast")) && typeof /** @type {Extra} */ (this.ai).deskSetupFor === "function") {
      for (const s of syms) {
        try {
          const t = /** @type {Required<Extra>} */ (/** @type {unknown} */ (this.ai)).deskSetupFor(s);
          if (t && (t.live || t.prev || t.banned || t.highDelivery)) data[`setup_${s}`] = { buildupNow: t.live, buildupLastSession: t.prev, inFnoBan: t.banned, highDelivery: t.highDelivery };
        } catch (_) {
          /* the answer stands without it */
        }
      }
    }
    if ((want("snapshot") || want("delivery") || want("research")) && typeof this.ai.deskDelivery === "function") {
      for (const s of syms) {
        try {
          const d = this.ai.deskDelivery(s);
          if (d && d.available) {
            data[`delivery_${s}`] = { asOf: d.asOf, last: d.last, avgDelivPct: d.avgDelivPct, avgVolume: d.avgVolume, trend: d.trend, upDayShare: d.upDayShare, reading: d.reading, sessions: d.sessions.slice(0, 6).map((/** @type {any} */ x) => ({ date: x.date, changePct: x.changePct, volume: x.volume, delivPct: x.delivPct })), note: d.note };
            used.push(`delivery ${s}`);
          }
        } catch (_) {
          /* the answer stands without it */
        }
      }
    }
    if (want("research") && typeof this.ai.deskDossier === "function") {
      for (const s of syms.slice(0, 2)) {
        onStep(`Deep research on ${s}: the order book on NSE and BSE, the forecasters, techniques, open interest, options, NIFTY and SENSEX, GIFT NIFTY and the world, delivery`);
        jobs.push(
          this._within(/** @type {NonNullable<AiService["deskDossier"]>} */ (this.ai.deskDossier)(s), 22000)
            .then((d) => {
              if (d && !d.__timeout) {
                data[`research_${s}`] = researchBrief(d, Boolean(want("snapshot")));
                used.push(`deep research ${s}`);
              }
            })
            .catch(() => {}),
        );
      }
    }
    if (want("options") && m.optionChain) {
      const u = syms[0] || "NIFTY 50";
      onStep(`Reading the option chain of ${u}: OI, PCR, max pain, IV`);
      jobs.push(
        this._memo(`options:${u}`, 8000, () => this._within(Promise.resolve().then(() => m.optionChain(u)), 12000))
          .then((/** @type {any} */ c) => {
            if (c && !c.__timeout) {
              const { rows, ...rest } = c;
              data.options = rows ? { ...rest, rows: rows.filter((/** @type {any} */ r) => Math.abs(r.strike - c.spot) / c.spot <= 0.04).map((/** @type {any} */ r) => ({ strike: r.strike, ceOi: r.ce && r.ce.oi, ceOiChg: r.ce && r.ce.oiChange, ceIv: r.ce && r.ce.iv, peOi: r.pe && r.pe.oi, peOiChg: r.pe && r.pe.oiChange, peIv: r.pe && r.pe.iv })) } : rest;
              used.push(`options ${u}`);
            }
          })
          .catch(() => {}),
      );
    }
    if (want("global") && this.ai.ensemble && this.ai.ensemble.forecast) {
      onStep("Reading the world: GIFT Nifty, the US, Europe, Japan, Singapore, the rupee, crude, flows");
      jobs.push(
        this._memo("world:forecast", 20000, () => this._within(Promise.resolve().then(() => this.ai.ensemble.forecast()), 12000))
          .then((/** @type {Timed | null} */ f) => {
            if (f && !f.__timeout) {
              data.forecast = f;
              used.push("world markets");
            }
          })
          .catch(() => {}),
      );
    }
    const soc = this.ai.market && /** @type {Extra["market"]} */ (/** @type {unknown} */ (this.ai.market)).social;
    if (want("social") && soc) {
      onStep("Reading the Social Media feed: news sites, X, Reddit and NSE announcements");
      try {
        const sig = soc.signal();
        const per = syms.slice(0, 3).map((x) => soc.forSymbol(x)).filter(Boolean);
        const latest = soc.feed({ relevant: true, limit: 8 }).items.map((/** @type {any} */ it) => ({ at: it.at, source: it.sourceLabel, kind: it.type, title: it.title, summary: it.reading.summary, stocks: it.reading.symbols, impact: it.reading.impact, sentiment: it.reading.sentiment }));
        data.social = { signal: sig, stocks: per, latest, note: "Headlines and posts as published; social posts are unverified." };
        if (sig || per.length || latest.length) used.push("news & social");
      } catch (_) {
        /* the chat goes on without it */
      }
    }
    if (want("plan") && syms.length && this.ai.ensemble && this.ai.ensemble.intraday) {
      onStep(`Building the intraday plan for ${syms[0]}`);
      jobs.push(
        this._within(this.ai.ensemble.intraday(syms[0]), 15000)
          .then((x) => {
            if (x && !x.__timeout) {
              const { record, habits, ladder, ...rest } = x;
              data.plan = { ...rest, ladder: (ladder || []).slice(0, 12), habits: habits && { sessions: habits.sessions, rangePct: habits.rangePct, openingRange: habits.openingRange, firstHourExtremePct: habits.firstHourExtremePct, trendDayPct: habits.trendDayPct }, record: record && { sessions: record.sessions, lean: { trades: record.lean.trades, winRate: record.lean.winRate, avgR: record.lean.avgR, verdict: record.lean.verdict }, orb: { trades: record.orb.trades, winRate: record.orb.winRate, avgR: record.orb.avgR, verdict: record.orb.verdict } } };
              used.push(`intraday plan ${syms[0]}`);
            }
          })
          .catch(() => {}),
      );
    }
    if (want("news") && syms.length && this.ai._searchProvider && this.ai._searchProvider()) {
      onStep(`News on ${syms[0]} (a web search by the paid model; kept 30 minutes)`);
      jobs.push(
        this._within(this.ai.news(syms[0]), 90000)
          .catch(() => null)
          // 1 Jan 2027: news() answers with the check itself; an ".news" inside it was looked for, so a paid search never reached the reply
          .then((n) => {
            if (n && !("__timeout" in n) && n.headline) {
              data.news = { symbol: syms[0], tone: n.tone, headline: n.headline, items: (n.items || []).slice(0, 5) };
              used.push(`news ${syms[0]}`);
            } else data.news = { symbol: syms[0], available: false, reason: "The news search gave no answer this time." };
          }),
      );
    } else if (want("news")) data.news = { available: false, reason: "News needs a paid model with web search (Anthropic, OpenAI or Gemini key)." };
    await Promise.all(jobs);
    if (Object.keys(unread).length) data.notRead = unread;
    return { data, used };
  }

  /** Just the price of one stock: the instant answer to "what is the price of …". */
  async _quoteOnly(/** @type {string} */ symbol) {
    try {
      const q = (await this._within(this.ai.market.quotes([symbol]), 4000)).quotes[symbol] || null;
      return { symbol, quote: q ? { last: q.last, prevClose: q.prevClose, changePct: q.changePct, open: q.open, high: q.high, low: q.low, volume: q.volume, vwap: q.avgPrice, buyersShare: q.buyQty && q.sellQty ? Math.round((q.buyQty / (q.buyQty + q.sellQty)) * 100) : null, upperCircuit: q.upperCircuit, lowerCircuit: q.lowerCircuit } : null };
    } catch (_) {
      return { symbol, quote: null };
    }
  }

  /* ------------------------------------------------------------- the desk's own answer */
  fallbackAnswer(/** @type {string} */ question, /** @type {GatherData} */ data, /** @type {string} */ why = "The AI model did not answer just now") {
    /** @type {string[]} */ const lines = [];
    if (Array.isArray(data.positions) && data.positions.length) {
      const tot = data.positions.reduce((/** @type {number} */ s, /** @type {GatherDataPosition} */ p) => s + (p.pnl || 0), 0);
      lines.push(`You have ${data.positions.length} open position(s), P&L ₹${Math.round(tot)} in all:`);
      data.positions.forEach((/** @type {GatherDataPosition} */ p) => lines.push(`- ${p.symbol} ${p.side} ${Math.abs(p.quantity)} @ ₹${p.average} → ₹${p.last} (₹${Math.round(p.pnl)})`));
    }
    for (const k of Object.keys(data).filter((x) => x.startsWith("stock_"))) {
      const s = data[k];
      const lc = s.liveCall && s.liveCall.headline ? `live call: ${s.liveCall.headline} (score ${s.liveCall.score})` : "no live call now";
      const d = s.daily && s.daily.score ? `daily score ${s.daily.score.value} (${s.daily.score.label}), RSI ${r2(s.daily.rsi14)}` : "";
      const last = s.quote && Number.isFinite(s.quote.last) ? s.quote.last : null;
      lines.push(`- ${s.symbol}: ${last ? `₹${last}${Number.isFinite(s.quote.changePct) ? ` (${s.quote.changePct > 0 ? "+" : ""}${r2(s.quote.changePct)}% today)` : ""}` : "price not available"}; ${lc}${d ? `; ${d}` : ""}${s.outlook ? `; next session leans ${s.outlook.lean}` : ""}.`);
      const near = last ? (s.levels || []).filter((/** @type {SnapshotLevel} */ l) => Number.isFinite(l.price) && Math.abs(l.price - last) / last > 0.0005) : [];
      const up = near.filter((/** @type {SnapshotLevel} */ l) => l.price > last).sort((/** @type {SnapshotLevel} */ a, /** @type {SnapshotLevel} */ b) => a.price - b.price)[0];
      const down = near.filter((/** @type {SnapshotLevel} */ l) => l.price < last).sort((/** @type {SnapshotLevel} */ a, /** @type {SnapshotLevel} */ b) => b.price - a.price)[0];
      if (up || down) lines.push(`- Nearest levels: ${[up && `₹${r2(up.price)} above (${up.name})`, down && `₹${r2(down.price)} below (${down.name})`].filter(Boolean).join(", ")}.`);
    }
    // the consensus forecast, when it was read: the desk's own numbers for about 5 and 15 minutes
    for (const k of Object.keys(data).filter((x) => x.startsWith("forecast_"))) {
      const f = data[k];
      for (const h of f.horizons || []) lines.push(`- ${f.symbol} in about ${h.minutesAhead} min: ₹${h.price} (likely ₹${h.low}–₹${h.high}), chance of a rise ${Math.round((h.pUp || 0) * 100)}% — led by the ${h.leads}.`);
    }
    if (data.market && data.market.tide) lines.push(`Market: ${String(data.market.tide.summary || data.market.tide.label).replace(/[\s.]+$/, "")}.`);
    if (data.pnl && data.pnl.last30) lines.push(`Last 30 days: net ₹${Math.round(data.pnl.last30.net || 0)} over ${data.pnl.last30.days || 0} saved days.`);
    return {
      answer: `${why}, so this is the desk's own arithmetic.\n\n${lines.join("\n") || "There was no data for that question."}`,
      datapoints: [],
      actions: [],
      forecast: { lean: "n/a", horizon: "", scenarios: [] },
      confidence: "low",
      followups: ["How are my open positions?", "What does the market look like?"],
    };
  }

  /* --------------------------------------------------------------------------- the run */
  _clean(/** @type {any} */ d) {
    // 1 Jan 2027: only words and numbers are shown; anything else in their place is left out ("[object Object]", an answer that failed
    // because a list held an empty item)
    const s = (/** @type {unknown} */ x, /** @type {number} */ n) => (typeof x === "string" ? x.trim() : typeof x === "number" && Number.isFinite(x) ? String(x) : "").slice(0, n);
    const rows = (/** @type {unknown} */ x) => /** @type {any[]} */ (Array.isArray(x) ? x : []).filter((r) => r && typeof r === "object");
    if (!d || typeof d !== "object" || !s(d.answer, 8000) || /^(?:undefined|null|nan|none|n\/a|true|false|[\d.,\s-]+)$/i.test(s(d.answer, 60))) throw Object.assign(new Error("The model's answer was empty or could not be read."), { code: "bad_answer" });
    return {
      answer: s(d.answer, 8000),
      datapoints: rows(d.datapoints).slice(0, 16).map((x) => ({ label: s(x.label, 60), value: s(x.value, 120) })).filter((x) => x.label && x.value),
      actions: rows(d.actions).filter((x) => s(x.text, 400)).slice(0, 8).map((x) => ({ kind: ["corrective", "proactive", "watch"].includes(x.kind) ? x.kind : "watch", text: s(x.text, 400) })),
      forecast: d.forecast && typeof d.forecast === "object" ? { lean: ["up", "down", "sideways", "n/a"].includes(d.forecast.lean) ? d.forecast.lean : "n/a", horizon: s(d.forecast.horizon, 60), scenarios: (Array.isArray(d.forecast.scenarios) ? d.forecast.scenarios : []).map((/** @type {unknown} */ x) => s(x, 300)).filter(Boolean).slice(0, 5) } : { lean: "n/a", horizon: "", scenarios: [] },
      confidence: ["low", "medium", "high"].includes(d.confidence) ? d.confidence : "low",
      followups: (Array.isArray(d.followups) ? d.followups : []).map((/** @type {unknown} */ x) => s(x, 140)).filter(Boolean).slice(0, 4),
      needs: rows(d.needs).map((x) => ({ tool: s(x.tool, 20), symbol: s(x.symbol, 20).toUpperCase(), query: s(x.query, 240) })).filter((x) => x.tool).slice(0, 5),
    };
  }

  /* ------------------------------------------------------------- settings and speed */
  settings() {
    const d = (this.ai.docs && this.ai.docs.read(SETTINGS_DOC, null)) || {};
    const cap = Number(d.paidDailyCap);
    return {
      usePaid: d.usePaid === undefined ? TRADEAI_DEFAULTS.usePaid : Boolean(d.usePaid),
      paidDailyCap: Number.isFinite(cap) && cap >= 0 ? Math.min(2000, Math.round(cap)) : TRADEAI_DEFAULTS.paidDailyCap,
      mode: MODES.includes(d.mode) ? d.mode : TRADEAI_DEFAULTS.mode,
      effort: EFFORTS.includes(d.effort) ? d.effort : "auto",
      paidToday: d.paid && d.paid.day === istDay(this.ai.now()) ? d.paid.n : 0,
    };
  }
  setSettings(/** @type {any} */ patch = {}) {
    const d = (this.ai.docs && this.ai.docs.read(SETTINGS_DOC, null)) || {};
    if (typeof patch.usePaid === "boolean") d.usePaid = patch.usePaid;
    if (patch.paidDailyCap !== undefined) {
      const v = Number(patch.paidDailyCap);
      if (!Number.isFinite(v) || v < 0) throw Object.assign(new Error("The daily limit must be 0 or more."), { code: "invalid", status: 400 });
      d.paidDailyCap = Math.min(2000, Math.round(v));
    }
    if (patch.mode !== undefined) {
      if (!MODES.includes(patch.mode)) throw Object.assign(new Error("Mode is auto, fast or deep."), { code: "invalid", status: 400 });
      d.mode = patch.mode;
    }
    if (patch.effort !== undefined) {
      if (!EFFORTS.includes(patch.effort)) throw Object.assign(new Error("The thinking level is auto, low, medium or high."), { code: "invalid", status: 400 });
      d.effort = patch.effort;
    }
    this.ai.docs.write(SETTINGS_DOC, d);
    return this.status();
  }
  _countPaid() {
    const d = (this.ai.docs && this.ai.docs.read(SETTINGS_DOC, null)) || {};
    const day = istDay(this.ai.now());
    d.paid = d.paid && d.paid.day === day ? { day, n: d.paid.n + 1 } : { day, n: 1 };
    this.ai.docs.write(SETTINGS_DOC, d);
  }
  /**
   * The models TradeAI may ask now: the trader's pick for this question first (when its company's key is
   * saved), then the default model and the fallbacks — none when switched off or today's limit is reached.
   */
  _models(/** @type {string | null} */ pick = null) {
    const st = this.settings();
    if (!st.usePaid || st.paidToday >= st.paidDailyCap) return [];
    const base = team(this.ai).models;
    const chosen = this._pick(pick);
    return chosen ? [chosen, ...base.filter((m) => m.id !== chosen.id)] : base;
  }
  /** A model the trader picked in the chat, as the Engine wants it — or null when it cannot be asked. */
  _pick(/** @type {any} */ pick) {
    if (!pick || typeof pick !== "object") return null;
    const provider = String(pick.provider || "");
    const model = String(pick.model || "");
    if (!provider || !model || typeof this.ai._key !== "function" || !this.ai._key(provider)) return null;
    const list = typeof this.ai.modelsFor === "function" ? this.ai.modelsFor(provider) || [] : [];
    const m = list.find((x) => x.id === model);
    if (!m) return null; // only a model the saved key is known to reach
    const company = this.choices().models.find((x) => x.provider === provider);
    return { id: `${provider}|${model}`, provider, model, name: m.name || model, company: company ? company.company : provider, lead: true };
  }
  /** What the trader may choose in the chat: every model of every company whose key is saved, and the thinking levels. */
  choices() {
    /** @type {{ provider: string, model: string, name: string, company: string, isDefault: boolean }[]} */ let models = [];
    try {
      const st = typeof this.ai.status === "function" ? this.ai.status() : null;
      const def = st && st.defaultModel ? `${st.defaultModel.provider}|${st.defaultModel.model}` : "";
      models = ((st && st.providers) || [])
        .filter((p) => p.configured)
        .flatMap((p) => (p.models || []).slice(0, 10).map((m) => ({ provider: p.id, model: m.id, name: m.name || m.id, company: p.name, isDefault: `${p.id}|${m.id}` === def })));
    } catch (_) {
      models = [];
    }
    return {
      models,
      efforts: [
        { id: "auto", name: "Auto", text: "By the question: data questions cost nothing; advice is one brief model answer on data the desk reads all at once; deep questions think longer, with agent steps." },
        { id: "low", name: "Low", text: "One brief answer from what the desk gathered. No agent steps. The fewest tokens." },
        { id: "medium", name: "Medium", text: "The agent may read once more (the web when needed), then a considered answer." },
        { id: "high", name: "High", text: "Up to three agent steps with the full data and the web, and the model thinks hardest. The most tokens." },
      ],
    };
  }
  /** How hard the model thinks and how far the agent may go: the trader's level, or by the kind of question. */
  _level(/** @type {string} */ tier, /** @type {string | null} */ effort) {
    if (effort === "low") return { effort: "low", steps: 0, seeData: false, web: false, tier: {} };
    if (effort === "medium") return { effort: "medium", steps: 1, seeData: false, web: true, tier: { maxTokens: 8000, timeoutSec: 120, data: 32000, rules: 3500 } };
    if (effort === "high") return { effort: "high", steps: 3, seeData: true, web: true, tier: { maxTokens: 16000, timeoutSec: 180, data: 48000, rules: 3500 } };
    if (tier === "deep") return { effort: "medium", steps: 2, seeData: true, web: true, tier: {} };
    // advice in Auto (6 Dec 2026): no planning call to the model before the answer. That call cost one whole model round trip on
    // every such question; what it used to ask for (the call card, the playbook, the tape and the level map of the stock) is now
    // read by the desk beside everything else. The agent's steps stay for Deep and for the Medium and High thinking levels.
    if (tier === "advice") return { effort: "low", steps: 0, seeData: false, web: false, tier: {} };
    return { effort: "low", steps: 0, seeData: false, web: false, tier: {} };
  }
  _speeds() {
    return (this.ai.docs && this.ai.docs.read(SPEED_DOC, null)) || {};
  }
  _learn(/** @type {any[]} */ tried) {
    if (!this.ai.docs || !Array.isArray(tried) || !tried.length) return;
    const sp = this._speeds();
    for (const t of tried) {
      if (!t.id) continue;
      const o = sp[t.id] || { ms: null, n: 0, fail: 0 };
      if (t.ok) o.ms = o.ms === null ? t.ms : Math.round(o.ms * 0.7 + t.ms * 0.3);
      else o.fail = (o.fail || 0) + 1;
      o.n = (o.n || 0) + 1;
      o.name = t.name;
      sp[t.id] = o;
    }
    this.ai.docs.write(SPEED_DOC, sp);
  }
  status() {
    const st = this.settings();
    const chain = team(this.ai).models;
    const sp = this._speeds();
    return {
      ...st,
      lead: chain[0] ? { name: chain[0].name, company: chain[0].company } : null,
      // the default model first, then the fallbacks, with their measured answer time
      choices: this.choices(),
      today: this.activity({ limit: 0 }).today,
      readers: this.agent.catalogue({ owner: true, web: true }).length,
      models: chain.slice(0, 4).map((a, i) => ({ name: a.name, company: a.company, fallback: i > 0, avgSec: sp[a.id] && sp[a.id].ms !== null ? Math.round(sp[a.id].ms / 100) / 10 : null })),
    };
  }

  /** One question, answered now (used by the chat's jobs and by WhatsApp's ASK). */
  async answer(/** @type {string} */ question, /** @type {Opts} */ opts = /** @type {Opts} */ ({})) {
    const reply = await this._answer(question, opts);
    this._log(question, reply, opts);
    return reply;
  }

  /** Every question is written down: how it was answered, what was read, by which model, at what cost. */
  _log(/** @type {string} */ question, /** @type {AnswerOut} */ reply, /** @type {Opts} */ opts = /** @type {Opts} */ ({})) {
    if (!this.ai.docs || !reply || !reply.meta) return;
    try {
      const m = reply.meta;
      const d = this.ai.docs.read(ACTIVITY_DOC, null) || { items: [] };
      const item = {
        at: this.ai.now(),
        q: String(question || "").replace(/\s+/g, " ").trim().slice(0, 160),
        owner: Boolean(opts.owner),
        how: m.reused ? "reused" : m.tier === "instant" ? "instant" : m.engineOnly ? "desk only" : "model",
        tier: m.tier,
        intent: m.intent || null,
        effort: m.effort || null,
        model: (m.by && m.by[0]) || null,
        symbols: (m.symbols || []).slice(0, 4),
        read: (m.used || []).slice(0, 16),
        agent: m.agent ? m.agent.steps.map((x) => ({ thought: x.thought, calls: x.calls.map((c) => `${c.tool}${c.symbol ? ` ${c.symbol}` : ""}${c.ok ? "" : " (nothing)"}`) })) : [],
        tokensIn: (m.usage && m.usage.input) || 0,
        tokensOut: (m.usage && m.usage.output) || 0,
        ms: m.ms || 0,
      };
      d.items = [item, ...(Array.isArray(d.items) ? d.items : [])].slice(0, 500);
      this.ai.docs.write(ACTIVITY_DOC, d);
    } catch (_) {
      /* the log never fails an answer */
    }
  }

  /** The log, newest first, with today's totals. */
  activity(/** @type {{ limit?: number }} */ { limit = 50 } = {}) {
    const d = (this.ai.docs && this.ai.docs.read(ACTIVITY_DOC, null)) || { items: [] };
    /** @type {any[]} */ const items = Array.isArray(d.items) ? d.items : [];
    const day = istDay(this.ai.now());
    const mine = items.filter((x) => istDay(x.at) === day);
    const count = (/** @type {string} */ how) => mine.filter((x) => x.how === how).length;
    return {
      today: { questions: mine.length, instant: count("instant"), reused: count("reused"), model: count("model"), deskOnly: count("desk only"), agentSteps: mine.reduce((/** @type {number} */ a, x) => a + (x.agent ? x.agent.length : 0), 0), tokensIn: mine.reduce((/** @type {number} */ a, x) => a + (x.tokensIn || 0), 0), tokensOut: mine.reduce((/** @type {number} */ a, x) => a + (x.tokensOut || 0), 0) },
      items: items.slice(0, Math.max(0, Math.min(200, limit))).map((x) => ({ ...x, clock: new Date(x.at + 5.5 * 3600000).toISOString().slice(0, 16).replace("T", " ") })),
    };
  }

  /** The stocks of every watchlist that are moving most now: for the briefing. */
  async _movers(/** @type {Side} */ side) {
    const lists = this._watchlists();
    /** @type {Map<string, string>} */ const where = new Map();
    for (const l of lists) for (const s of l.symbols) if (!where.has(s)) where.set(s, l.name);
    const all = [...where.keys()].slice(0, 60);
    if (!all.length) return;
    const m = this.ai.market;
    const quotes = await this._memo(`quotes:${all.join(",")}`, 2000, () => this._within(Promise.resolve().then(() => m.quotes(all)), 5000))
      .then((/** @type {any} */ r) => /** @type {Quotes} */ ((r && r.quotes) || {}))
      .catch(() => /** @type {Quotes} */ ({}));
    const rows = all.map((s) => ({ symbol: s, list: where.get(s), last: quotes[s] && quotes[s].last, changePct: quotes[s] && quotes[s].changePct })).filter((x) => Number.isFinite(x.last) && Number.isFinite(x.changePct));
    side.data.watch = { lists: lists.map((/** @type {Watchlist} */ l) => ({ name: l.name, count: l.symbols.length })), total: all.length, movers: rows.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct)).slice(0, 6) };
    side.used.push("your watchlists");
  }

  /**
   * "Scan my watchlist": every stock of every list with its live price, and — for the ten moving most and any the question
   * names — the call card's lean for today and the next session and the nearest measured level each side. All read at once.
   */
  async _scan(/** @type {Side} */ side, /** @type {string[]} */ named = []) {
    const lists = this._watchlists();
    /** @type {Map<string, string>} */ const where = new Map();
    for (const l of lists) for (const s of l.symbols) if (!where.has(s)) where.set(s, l.name);
    const all = [...where.keys()].slice(0, 60);
    if (!all.length) {
      side.data.scan = { available: false, reason: "Your watchlists are empty. Add stocks on the Watchlist page." };
      return;
    }
    const m = this.ai.market;
    const quotes = await this._memo(`quotes:${all.join(",")}`, 2000, () => this._within(Promise.resolve().then(() => m.quotes(all)), 5000))
      .then((/** @type {any} */ r) => /** @type {Quotes} */ ((r && r.quotes) || {}))
      .catch(() => /** @type {Quotes} */ ({}));
    /** @type {ScanRow[]} */ const rows = all.map((s) => ({ symbol: s, list: where.get(s), last: quotes[s] ? quotes[s].last : null, changePct: quotes[s] ? quotes[s].changePct : null }));
    const moving = rows.filter((x) => Number.isFinite(x.changePct)).sort((a, b) => Math.abs(Number(b.changePct)) - Math.abs(Number(a.changePct))).map((x) => x.symbol);
    const pick = [...new Set([...named.filter((s) => where.has(s)), ...moving])].slice(0, 10);
    /** @type {Desk} */ const desk = this.desk || {};
    if (typeof desk.callcard === "function") {
      await Promise.all(
        pick.map(async (s) => {
          const c = await this._memo(`card:${s}`, 10000, () => this._within(Promise.resolve().then(() => /** @type {Required<Desk>} */ (desk).callcard(s)), 8000)).catch(() => null);
          const card = c && !c.__timeout && c.card && c.card.available !== false ? c.card : null;
          const row = rows.find((x) => x.symbol === s);
          if (!card || !row) return;
          const hz = (/** @type {string} */ id) => {
            const h = (card.horizons || []).find((/** @type {Shape} */ x) => x.id === id);
            return h ? { direction: h.direction || null, probability: Number.isFinite(h.probability) ? h.probability : null, proven: Boolean(h.proven), tradeable: Boolean(h.tradeable), entry: h.entry || null, stop: Number.isFinite(h.stop) ? h.stop : null, target: h.targets && h.targets[0] ? h.targets[0].price : null } : null;
          };
          const near = (/** @type {ListRow[]} */ list) => (Array.isArray(list) && list.length ? list.slice().sort((a, b) => Math.abs(a.awayPct) - Math.abs(b.awayPct))[0] : null);
          const lv = card.levels && card.levels.available !== false ? card.levels : null;
          row.today = hz("intraday");
          row.next = hz("next");
          const zone = (/** @type {ListRow | null} */ l) => (l ? { price: l.price, holdPct: l.holdPct, mirrorPct: l.mirrorPct, tests: l.tests, proven: Boolean(l.proven) } : null);
          row.support = lv ? zone(near(lv.supports)) : null;
          row.resistance = lv ? zone(near(lv.resistances)) : null;
        }),
      );
    }
    side.data.scan = { available: true, lists: lists.map((/** @type {Watchlist} */ l) => ({ name: l.name, count: l.symbols.length })), total: all.length, read: pick.length, rows };
    side.used.push("your watchlists");
  }

  /** @returns {Promise<Reply>} */
  async _answer(/** @type {string} */ question, /** @type {AnswerArgs} */ { owner = false, own = false, person = null, history = [], onStep = () => {}, onRoute = () => {}, mode = null, fresh = false, model = null, effort = null, files = [], reading: read = undefined } = {}) {
    const q = String(question || "").trim().slice(0, MAX_Q);
    const hasFiles = files.length > 0;
    if (!q) throw Object.assign(new Error("Ask a question."), { code: "invalid", status: 400 });
    const t0 = Date.now();
    const who = person || this._person();
    const tm = { planMs: 0, readMs: 0, modelMs: 0 }; // where the time of this answer went, shown under it
    onStep("Working out what this needs");
    // 11 Dec 2026: a question in Hindi or Hinglish is read for ROUTING as a rough line of English (lingo.js), so the desk's own
    // data answers it at once, exactly as it answers the English one. `q` (the trader's own words) is what a model is given.
    // 1 Jan 2027: first what it MEANS, read by a model (understand.js): a question said in any words is the same question. The words
    // decide only when they settle it alone, or when the model did not answer in time
    const reading = read !== undefined ? read : await this.understand(q, { owner, own, history, mode, model });
    const rq = reading ? reading.asks : LINGO.gloss(q).slice(0, MAX_Q) || q;
    const lang = LINGO.language(q);
    const plan = await this.plan(rq, { owner, own, stocks: reading ? reading.stocks : null });
    if (reading && reading.kind === "talk") plan.tools = [];
    tm.planMs = Date.now() - t0;
    const route = reading ? U.routeOf(reading, { symbols: plan.symbols, mode: mode || this.settings().mode }) : classify(rq, { symbols: plan.symbols, mode: mode || this.settings().mode });
    const lesson = reading ? reading.ready === "knowledge" : isKnowledgeQuestion(rq) && !asksForNow(rq, /** @type {ReturnType<typeof classify>} */ (route));
    // the thinking level: this question's, else the saved one, else by the kind of question
    const saved = this.settings().effort;
    const eff = EFFORTS.includes(/** @type {string} */ (effort)) && effort !== "auto" ? effort : saved !== "auto" ? saved : null;
    // "when should I exit?" is answered at once from the exit coach — unless the trader asked the model to think
    if (route.tier === "instant" && route.intent === "exit" && (eff === "medium" || eff === "high")) Object.assign(route, { tier: "advice", why: "You asked the model to think about it: the exit coach's reading goes to the model with the tape and the levels." });

    // 0. a question about how markets and trading work: the desk's knowledge base answers — no model
    const kbHits = KB.search(rq, { limit: 3 });
    if (!hasFiles && !plan.symbols.length && kbHits.length && kbHits[0].score >= 8 && lesson && route.tier !== "deep" && eff !== "medium" && eff !== "high") {
      const r = knowledgeAnswer(kbHits);
      if (r) {
        onRoute({ tier: "instant", intent: "knowledge", why: "The desk's knowledge base answers this — no model needed.", model: null });
        return { ...r, related: [], meta: { used: ["knowledge"], symbols: [], tools: ["knowledge"], by: [], mergedBy: null, fallback: false, models: [], usage: { input: 0, output: 0, ...(reading && reading.usage) }, engineOnly: true, tier: "instant", intent: "knowledge", why: "The desk's knowledge base answers this — no model needed.", ms: Date.now() - t0 } };
      }
    }

    // a question with a file is never answered from the desk's data alone: the file has to be read
    if (hasFiles && route.tier === "instant") Object.assign(route, { tier: "advice", why: "You attached a file, so the model reads it with the desk's data." });

    // 1. instant: the desk's own data answers — no model
    if (route.tier === "instant") {
      onRoute({ ...route, model: null });
      const need = /** @type {Record<string, string[]>} */ ({ goal: ["goal", "positions"], positions: ["positions", "goal"], funds: ["funds", "goal"], orders: ["orders"], alerts: ["alerts"], exit: ["goal"], quote: ["quote"], options: ["options"], plan: ["plan"], global: ["global"], social: ["social"], levels: ["snapshot"], call: ["snapshot"], outlook: ["snapshot", "outlook"], market: ["market"], pnl: ["pnl"], forecast: ["snapshot", "forecast"], daypicks: [], ten: [], session: [], brief: ["market", "positions", "goal"], scan: [], compare: ["snapshot", "forecast"], size: ["snapshot", "funds", "goal"], delivery: ["quote", "delivery"] })[/** @type {string} */ (route.intent)] || [];
      const tr = Date.now();
      // Everything this answer needs is read AT THE SAME TIME (6 Dec 2026): the question's own data and the engines the rest of
      // DrishtiAI shows (free, from Kite's prices). They used to be read one after the other, and each stock's snapshot read all
      // of its parts whatever the question; now a forecast waits only for the quote, the verdict, the consensus and the call card.
      const s0i = plan.symbols[0] || "";
      /** @type {Side} */ const side = { data: /** @type {GatherData} */ ({}), used: [] };
      const ctx = { data: side.data, used: side.used, owner, onStep };
      // Zerodha has just kept the positions waiting for five seconds: a question about them is told so now, not after two more waits
      const none = plan.positionsUnread === LATE && ["positions", "exit"].includes(/** @type {string} */ (route.intent)) ? missingAnswer(/** @type {string} */ (route.intent), { notRead: { positions: LATE } }) : null;
      if (none) return { ...none, related: [], meta: { used: [], symbols: plan.symbols, tools: need, by: [], mergedBy: null, fallback: false, models: [], usage: { input: 0, output: 0, ...(reading && reading.usage) }, engineOnly: true, tier: "instant", intent: route.intent, why: "Your account could not be read — no model was asked.", timing: tm, ms: Date.now() - t0 } };
      /** @type {unknown[]} */ const extra = [];
      if (route.intent === "exit") extra.push(this.agent.seed(plan, side.data, side.used, { owner, onStep, exit: true }));
      if (s0i && ["forecast", "levels", "call", "outlook", "size"].includes(/** @type {string} */ (route.intent))) extra.push(this.agent.read("callcard", { symbol: s0i }, ctx));
      if (route.intent === "compare") for (const s of plan.symbols.slice(0, 3)) extra.push(this.agent.read("callcard", { symbol: s }, ctx));
      if (s0i && route.intent === "forecast") extra.push(this.agent.read("autopilot", { symbol: s0i }, ctx), this.agent.read("morning", { symbol: s0i }, ctx));
      if (["daypicks", "ten", "session"].includes(/** @type {string} */ (route.intent))) extra.push(this.agent.read(/** @type {string} */ (route.intent), {}, ctx));
      if (route.intent === "brief") {
        extra.push(this.agent.read("session", {}, ctx), this.agent.read("ten", {}, ctx), this.agent.read("daypicks", {}, ctx), this._movers(side));
        if (owner && plan.positions.length) extra.push(this.agent.read("position", { symbol: "" }, ctx));
      }
      if (route.intent === "scan") extra.push(this._scan(side, plan.symbols));
      const [got] = await Promise.all([this.gather(plan, { owner, own, onStep, only: need, parts: SNAP_PARTS[/** @type {string} */ (route.intent)] || null }), ...extra.map((p) => Promise.resolve(p).catch(() => []))]);
      const { data, used } = got;
      for (const [k, v] of Object.entries(side.data)) if (data[k] === undefined) data[k] = v;
      for (const u of side.used) if (!used.includes(u)) used.push(u);
      tm.readMs = Date.now() - tr;
      const r = instantAnswer(/** @type {string} */ (route.intent), data, { symbol: s0i, symbols: plan.symbols.slice(0, 3), question: rq, person: who, now: this.ai.now() });
      if (r) return { ...r, related: this.related(q, r, data, plan), meta: { used, symbols: plan.symbols, tools: need, by: [], mergedBy: null, fallback: false, models: [], usage: { input: 0, output: 0, ...(reading && reading.usage) }, engineOnly: true, tier: "instant", intent: route.intent, why: route.why, timing: tm, ms: Date.now() - t0 } };
      // a pure data question (the market, a price, a watchlist scan…) whose data could not be read is told so at once (6 Dec 2026):
      // a model has no live prices of its own, so asking one would only spend tokens to say the same
      const miss = missingAnswer(/** @type {string} */ (route.intent), data, { symbol: s0i });
      if (miss) return { ...miss, related: [], meta: { used, symbols: plan.symbols, tools: need, by: [], mergedBy: null, fallback: false, models: [], usage: { input: 0, output: 0, ...(reading && reading.usage) }, engineOnly: true, tier: "instant", intent: route.intent, why: "The data for this could not be read — no model was asked.", timing: tm, ms: Date.now() - t0 } };
      route.tier = route.intent === "exit" ? "advice" : "fast"; // the data was not there: the model answers with what could be read
      route.why = "The data for an instant answer was not available: one quick model answers instead.";
    }

    // The whole dossier is the slowest read the desk has (up to 22 s): it is read when the question asks for research in so many
    // words, in Deep, or at the High thinking level. Any other question about a stock already carries its snapshot, the consensus
    // forecast and the call card — the same figures, in a fraction of the time (6 Dec 2026).
    if (route.tier !== "deep" && eff !== "high" && plan.tools.includes("research") && !RESEARCH_WORDS.test(rq)) plan.tools = plan.tools.filter((t) => t !== "research");
    const tr = Date.now();
    // free, and nearly always what matters: the exit coach, the tape and the level map of the positions the question is about and
    // the call card of the stocks it names (agent.js) — read BESIDE the question's own data, not after it
    /** @type {Side} */ const side = { data: /** @type {GatherData} */ ({}), used: [] };
    const sctx = { data: side.data, used: side.used, owner, onStep };
    const named0 = (plan.named || [])[0] || "";
    // what the reading of the question says has to be read: with the question's own data where that already knows how, else beside it
    const wanted = reading ? this._wanted(reading, plan, { owner }) : [];
    const also = [this.agent.seed(plan, side.data, side.used, { owner, onStep, exit: route.intent === "exit" || EXITISH.test(rq) || Boolean(reading && reading.readers.some((x) => x.tool === "position")), shared: false })];
    if (wanted.length) also.push(this.agent.fetch(wanted, sctx).then(() => []));
    // 1 Jan 2027: the owner's own file goes with every question a model answers, whatever its words (it used to wait for "profit",
    // "loss" or "journal", so "my trade behaviour" was answered without it); beside a named stock, the short one
    if (owner && !(reading && reading.kind === "talk")) also.push(this.agent.read("trader", { symbol: named0 }, sctx));
    if (owner && has(rq.toLowerCase(), ["holding", "portfolio", "delivery shares"])) also.push(this.agent.read("holdings", {}, sctx));
    // a question about getting into a stock now: its tape and its level map go with it (what the planning step used to ask for)
    if (named0 && route.tier !== "fast" && ENTRYISH.test(rq) && !plan.positions.some((p) => p.symbol === named0)) also.push(this.agent.read("tape", { symbol: named0 }, sctx), this.agent.read("levels", { symbol: named0 }, sctx));
    const [got, seeded] = await Promise.all([this.gather(plan, { owner, own, onStep }), ...also.map((p) => Promise.resolve(p).catch(() => []))]);
    const { data, used } = got;
    for (const [k, v] of Object.entries(side.data)) if (data[k] === undefined) data[k] = v;
    for (const u of side.used) if (!used.includes(u)) used.push(u);
    // what the desk's other AI features have already found on these stocks (it needs the prices just read, to say what has moved)
    await this.agent.sharedFor([...new Set([...(plan.named || plan.symbols || []), ...(Array.isArray(seeded) ? seeded : [])])].slice(0, 3), { data, used, owner, onStep }).catch(() => []);
    tm.readMs = Date.now() - tr;
    // the knowledge base's pages on the question go with the data (free): the model explains from them
    if (kbHits.length && kbHits[0].score >= 6) {
      data.knowledge = KB.searchText(rq, { limit: 3, maxChars: 3000 });
      used.push("knowledge");
    }
    const level = this._level(route.tier, eff);
    const tier = { ...(TIER[route.tier] || TIER.advice), ...level.tier };
    const convo = history.slice(-6).map((/** @type {Stored} */ m) => `${m.role === "user" ? "Trader" : "TradeAI"}: ${saidBefore(m).slice(0, 800)}${m.files && m.files.length ? ` [attached: ${m.files.map((/** @type {Stored} */ f) => f.name).join(", ")}]` : ""}`).join("\n");
    // the files of the last two earlier questions stay in view for a follow-up; this question's own files come first
    const earlier = history.filter((/** @type {Stored} */ m) => m.role === "user" && Array.isArray(m.files) && m.files.length).slice(-2).flatMap((/** @type {Stored} */ m) => m.files.map((/** @type {Stored} */ f) => ({ kind: "text", name: f.name, text: String(f.text || ""), truncated: Boolean(f.truncated) })));
    const filesBlock = promptBlock([...files, ...earlier]);
    const images = files.filter((/** @type {Stored} */ f) => f.kind === "image");
    const rules = this.ai.playbook ? String(this.ai.playbook.forPrompt() || "").slice(0, Math.min(tier.rules, MAX_RULES)) : "";
    // the same question on the same data (or within three minutes, while prices tick) is answered with
    // the answer already paid for — no new AI call, and no agent step. Retry and edited questions always
    // ask again. (the models and the thinking level are in the key: another model or level asks again)
    const models = this._models(model);
    const ckey = crypto.createHash("sha256").update(JSON.stringify([q.toLowerCase().replace(/\s+/g, " "), route.tier, level.effort, level.steps, plan.symbols, history.slice(-2).map((/** @type {Stored} */ m) => String(m.text).slice(0, 400)), owner, own ? this._who() : "", models.map((x) => x.id)])).digest("hex"); // a person's own account never shares an answer with another's
    const dkey = crypto.createHash("sha256").update(JSON.stringify(data, (k, v) => (k === "asOf" ? undefined : v))).digest("hex");
    const prev = this._reuse.get(ckey);
    const age = prev ? this.ai.now() - prev.at : Infinity;
    if (!fresh && !hasFiles && prev && age < 6 * 3600000 && (prev.dkey === dkey || age < 3 * 60000)) {
      onRoute({ ...route, model: null, reused: true });
      return { ...prev.reply, meta: { ...prev.reply.meta, reused: true, reusedAt: new Date(prev.at).toISOString(), sameData: prev.dkey === dkey, models: [], usage: { input: 0, output: 0 }, ms: Date.now() - t0 } };
    }
    // a picture goes only to a model that can see it — the paid fallback when the free ones cannot (the one thing free cannot do)
    let askModels = models;
    let sightNote = "";
    if (images.length) {
      const seeing = models.filter((m) => canSee(m.provider, m.model));
      if (seeing.length) askModels = seeing;
      else sightNote = `The trader attached ${images.length} image${images.length === 1 ? "" : "s"}, but no model that can see images is set up (Anthropic, OpenAI and Gemini can). Say so plainly, answer from the rest, and suggest saving one of those keys on the AI page.`;
    }
    onRoute({ ...route, model: askModels[0] ? askModels[0].name : null, effort: level.effort, steps: level.steps });
    const tmod = Date.now();
    const askedAt = this.ai.now();
    // the agent: the model names what else it needs and the desk reads it, as many steps as the level gives
    const ag = await this.agent.run(q, { data, used, models, level, owner, history, onStep, fresh }).catch(() => ({ steps: /** @type {import("./agent").Step[]} */ ([]), usage: { input: 0, output: 0 }, tried: [] }));
    // the position, the tape, the levels and the shared research go first: a long answer is cut from the end
    /** @type {Call4[]} */ let asked4 = []; // what the answering step asked for, once read
    const order = () => {
      const near = Object.keys(data).filter((k) => /^(position|forecast|card|tape|levels|shared|research)_/.test(k));
      return [...(named0 || !data.trader ? [] : ["trader"]), ...near, ...asked4.flatMap((c) => c.keys), ...(data.trader ? ["trader"] : [])];
    };
    const sheet = () => {
      /** @type {Record<string, unknown>} */ const ordered = { asOf: data.asOf, plan: data.plan };
      for (const k of order()) ordered[k] = data[k];
      for (const k of Object.keys(data)) if (ordered[k] === undefined) ordered[k] = data[k];
      // 30 Dec 2026: data that does not fit loses whole sections, and the model is told which (it used to be cut in mid-number)
      const room = tier.data + (data.trader ? 9000 : 0) + asked4.length * 3000; // the trader's file and what was asked for come on top, not in place of the rest
      return fitText(markOutside(outsideView(ordered)), Math.min(room, Math.max(MAX_DATA, level.tier.data || 0) + 9000));
    };
    const ask4 = (/** @type {string} */ json, /** @type {string} */ offer) => `${rules ? `THE DESK'S TRADING RULES (the skills file every AI feature reads, first part):\n${rules}\n\n` : ""}${convo ? `The conversation so far:\n${convo}\n\n` : ""}${filesBlock ? `${filesBlock}\n\n` : ""}${sightNote ? `NOTE: ${sightNote}\n\n` : ""}${images.length && !sightNote ? `The trader attached ${images.length} image${images.length === 1 ? "" : "s"} (below): read ${images.length === 1 ? "it" : "them"} with the data.\n\n` : ""}${who && who.first ? `The trader's first name is ${who.first}: use it once, naturally, in the first line. Positions, funds and orders in the DATA are ${who.first}'s own.\n\n` : ""}${lang === "hi" ? "LANGUAGE: the trader wrote in Hindi. Write the whole answer (the answer, the actions and the follow-up questions) in simple Hindi in Devanagari; keep stock symbols, numbers and common market words (stop-loss, target, VWAP, RSI) as they are.\n\n" : lang === "hinglish" ? "LANGUAGE: the trader wrote in Hinglish (Hindi in Latin letters, mixed with English). Write the whole answer (the answer, the actions and the follow-up questions) the same way, simple and natural; keep stock symbols and numbers as they are.\n\n" : ""}${offer ? `READERS STILL AVAILABLE (for "needs"):\n${offer}\n\n` : ""}DATA (gathered now):\n${json}\n\n${reading && reading.unknown.length ? `NOTE: no NSE stock was found for ${reading.unknown.join(", ")}. Say so in a few words and ask which company is meant; answer the rest.\n\n` : ""}The trader asks: ${unpriced(q)}${reading && reading.asks.toLowerCase() !== q.toLowerCase() ? `\n(What that means, read from the conversation: ${reading.asks} Their own words decide where the two differ.)` : ""}`;
    // what this answer is about, for the shared research: the first stock of the question — or nothing
    const s0 = (plan.named || plan.symbols)[0] || "";
    /** One question to the model on everything read so far. @param offer the readers it may still ask for, or "" on the last round */
    const round = async (/** @type {string} */ offer) => {
      const user4 = ask4(sheet(), offer);
      const notRead = notReadLine(data, plan);
      const lastOf = s0 ? (data[`position_${s0}`] && data[`position_${s0}`].numbers ? data[`position_${s0}`].numbers.last : data[`stock_${s0}`] && data[`stock_${s0}`].quote ? data[`stock_${s0}`].quote.last : null) : null;
      // 30 Dec 2026 (server/ai/grounded.js): the prices of a plan must be ones that were read, and in order; a plan that fails is
      // asked for once more with the reasons, then taken out of the answer
      const ctx = G.contextOf([data, q, convo, rules, filesBlock], { last: lastOf });
      const held = Boolean(s0 && (data[`position_${s0}`] || (Array.isArray(data.positions) && data.positions.some((p) => p.symbol === s0))));
      // 1 Jan 2027: an answer about several stocks, or none named, is checked too: line by line, its prices among those that were read
      const one = Boolean(lastOf && (plan.named || plan.symbols).length === 1);
      const anyHeld = held || (Array.isArray(data.positions) && data.positions.length > 0);
      /** @type {Record<string, number>} */ const lasts = {};
      for (const k of Object.keys(data)) {
        const m = /^stock_(.+)$/.exec(k);
        if (m && data[k] && data[k].quote && data[k].quote.last > 0) lasts[m[1]] = data[k].quote.last;
      }
      // a price may stand in the picture the trader attached, where it can not be looked up: only the order of the prices is checked then
      const seen = images.length && !sightNote ? (/** @type {string} */ x) => !/ is not a price in the data$/.test(x) : () => true;
      const wrong = (/** @type {Said} */ d) => G.textPlanProblems([d.answer, ...(d.actions || []).map((/** @type {Action} */ a) => a && a.text), ...((d.forecast && d.forecast.scenarios) || [])].join("\n"), one ? ctx : { ...ctx, band: null }, { ordered: one ? !held : !anyHeld, many: !one, lasts }).filter(seen);
      // a thinking level the trader chose keeps its own time; otherwise a minute while the market trades (AiService.screenLimitMs)
      const limitSec = typeof this.ai.screenLimitMs === "function" ? this.ai.screenLimitMs() / 1000 : tier.timeoutSec;
      const ask = (/** @type {string} */ more) => askOne(this.ai, askModels, { ...(images.length && !sightNote ? { images: images.map((i) => ({ mediaType: i.mediaType, data: i.data })) } : {}), system: SYSTEM, user: user4 + more, schema: SCHEMA, maxTokens: tier.maxTokens, effort: level.effort, timeoutSec: level.tier.timeoutSec || Math.min(tier.timeoutSec, limitSec), onStep, fresh, read: (/** @type {string} */ d) => this._clean(d), subject: s0 ? { symbol: s0, last: lastOf } : { none: true } });
      // an answer that only says what it still needs is not checked: it is asked again with that read
      const got4 = await G.askTwice(ask, (x) => (x.data && !(offer && x.data.needs.length) ? wrong(x.data) : []));
      return { r: got4.answer, problems: got4.problems, asked: got4.asked, notRead, lastOf, ctx, held, one, anyHeld, wrong };
    };
    const silent = { data: null, by: [], mergedBy: null, tried: [], fallback: false, usage: { input: 0, output: 0 } };
    let said = askModels.length ? await round(this.agent.offer(data, { owner })) : null;
    // 1 Jan 2027: what the model found missing is read and put to it at once, within the same question (once: then it answers)
    const needs = (said && said.r.data && said.r.data.needs) || [];
    if (said && needs.length) {
      asked4 = await this.agent.fetch(needs, { data, used, owner, onStep }).catch(() => []);
      if (asked4.length) ag.steps.push({ n: ag.steps.length + 1, thought: "Reading what the answer still needed", calls: asked4 });
      onStep("Writing the answer with what was read");
      const before = said;
      const again = await round("").catch(() => null);
      // without the second answer the first one is no answer ("I need your single trades"): the desk's own stands in for it, and nothing is kept
      if (!again) said = { ...before, r: { ...before.r, data: null } };
      else {
        const u0 = before.r.usage || silent.usage;
        const u1 = again.r.usage || silent.usage;
        const sum = { usage: { ...u1, input: u0.input + u1.input, output: u0.output + u1.output }, tried: [...(before.r.tried || []), ...(again.r.tried || [])] };
        said = { ...again, asked: before.asked + again.asked, r: { ...again.r, ...sum } };
      }
    }
    const { r, problems, asked, notRead, lastOf, ctx, held, one, anyHeld, wrong } = said || { r: silent, problems: [], asked: 0, notRead: notReadLine(data, plan), lastOf: null, ctx: G.contextOf([data, q]), held: false, one: false, anyHeld: false, wrong: () => [] };
    tm.modelMs = Date.now() - tmod;
    const tried = [...ag.tried, ...(r.tried || [])];
    this._learn(tried);
    if (tried.some((t) => t.ok && !t.cached)) for (let i = 0; i < Math.max(1, asked); i += 1) this._countPaid();
    const usage = { input: (r.usage ? r.usage.input : 0) + ag.usage.input + ((reading && reading.usage && reading.usage.input) || 0), output: (r.usage ? r.usage.output : 0) + ag.usage.output + ((reading && reading.usage && reading.usage.output) || 0) };
    const st = this.settings();
    const why = this.ai.master && !this.ai.master.allows() ? "The AI is switched off" : models.length ? "The AI model did not answer just now" : !st.usePaid ? "TradeAI's AI model is switched off (TradeAI settings)" : st.paidToday >= st.paidDailyCap ? `Today's limit of ${st.paidDailyCap} model answers is reached (TradeAI settings)` : "No AI key is saved — the default model is Claude Sonnet 5.5; save the Anthropic key on the AI page";
    const ai = r.data ? grounded(r.data, problems, ctx, wrong, !one) : this.fallbackAnswer(q, data, why);
    // a slow answer is held against the price as it is now (server/ai/arrival.js)
    const late = r.data && lastOf && (plan.named || plan.symbols).length === 1 ? await onArrival(this.ai, { symbol: s0, askedAt, last: lastOf }) : null;
    if (late) {
      const p = G.planInText(ai.answer);
      const past = held || !p.entry || !p.stop ? "" : gone({ side: p.stop < p.entry ? "long" : "short", entry: p.entry, stop: p.stop }, lastOf, late.last);
      ai.answer = `${late.note}${past ? ` ${goneNote(past)}` : ""}\n\n${past ? G.withoutPlanLines(ai.answer).text : ai.answer}`;
    }
    // 1 Jan 2027: what could not be read is said first, and without a live price no trade to enter now is given
    if (notRead) {
      const blind = r.data && !anyHeld && (plan.named || []).length === 1 && !lastOf && !images.length && tradingNow(this.ai.now());
      ai.answer = `${notRead}\n\n${blind ? G.withoutPlanLines(ai.answer, null, "No entry, stop or target is given without the live price.").text : ai.answer}`;
    }
    // 30 Dec 2026: a lean on one stock is written down and followed after costs every evening (server/ai/opinions.js)
    const way = r.data && s0 && (plan.named || plan.symbols).length === 1 ? /** @type {Record<string, string>} */ ({ up: "long", down: "short" })[ai.forecast.lean] : null;
    if (way && !(r.tried || []).some((/** @type {any} */ t) => t.ok && t.cached)) {
      const m = /(\d+)\s*(?:-|–|to)?\s*(\d+)?\s*(min|hour|hr)/i.exec(ai.forecast.horizon);
      const minutes = m ? Number(m[2] || m[1]) * (/^h/i.test(m[3]) ? 60 : 1) : null;
      tell(this.ai, { feature: "tradeai", by: r.spec ? r.spec.id : null, symbol: s0, price: lastOf, side: way, minutes });
    }
    const track = r.spec ? trackOf(this.ai, "tradeai", r.spec.id) : null;
    // the desk's card beside the model's words (5 Dec 2026): the same engines the rest of DrishtiAI shows, drawn by the page
    let deskCard = null;
    try {
      const v = s0 ? deskVerdict(s0, data) : null;
      deskCard = v ? v.desk : null;
    } catch (_) {
      deskCard = null;
    }
    // the trader's own amounts: the model wrote units it does not know the worth of, the page gets rupees (ai/private.js)
    const mine = owner ? recordUnit(data.trader) : null;
    const shown = (/** @type {any} */ x) => (mine ? inRupees(x, mine) : x);
    const { needs: _needs, ...told } = /** @type {Cleaned} */ (ai); // eslint-disable-line no-unused-vars
    const out = { ...shown(told), ...(deskCard ? { desk: deskCard } : {}), related: shown(this.related(q, ai, data, plan)), meta: { ...(track && track.helps === false ? { track: track.text } : {}), ...(r.note ? { answeredBy: r.note } : {}), used, symbols: plan.symbols, tools: plan.tools, by: r.by, mergedBy: r.mergedBy, fallback: r.fallback, models: r.tried, usage, engineOnly: !r.data, tier: route.tier, intent: route.intent || null, why: route.why, effort: level.effort, agent: { steps: ag.steps, allowed: level.steps }, picked: this._pick(model) ? models[0].name : null, timing: tm, ms: Date.now() - t0 } };
    if (r.data && !hasFiles) {
      this._reuse.set(ckey, { at: this.ai.now(), dkey, reply: out });
      if (this._reuse.size > 200) this._reuse.delete(/** @type {string} */ (this._reuse.keys().next().value));
    }
    return out;
  }

  /* ------------------------------------------------------------ related questions */
  /**
   * After every answer: the questions the trader is most likely to ask next — the models' own
   * follow-ups first, then ones built from the stocks, levels and data the answer used.
   */
  related(/** @type {string} */ question, /** @type {Reply} */ reply, /** @type {GatherData} */ data, /** @type {PlanOut} */ plan) {
    const q = String(question).toLowerCase();
    /** @type {string[]} */ const out = [];
    const add = (/** @type {string} */ t) => {
      const text = String(t || "").trim();
      if (!text || text.length > 140) return;
      const k = text.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (k === q.replace(/[^a-z0-9]/g, "") || out.some((x) => x.toLowerCase().replace(/[^a-z0-9]/g, "") === k)) return;
      out.push(text);
    };
    (reply.followups || []).forEach(add);
    const pos = new Map((Array.isArray(data.positions) ? data.positions : []).map((/** @type {GatherDataPosition} */ p) => [p.symbol, p]));
    for (const sym of (plan.symbols || []).slice(0, 2)) {
      const st = data[`stock_${sym}`] || {};
      const last = st.quote && st.quote.last;
      // the nearest levels at least 0.15% away: a level a tick from the price is no question
      const below = (st.levels || []).filter((/** @type {SnapshotLevel} */ l) => Number.isFinite(l.price) && last && l.price < last * 0.9985).sort((/** @type {SnapshotLevel} */ a, /** @type {SnapshotLevel} */ b) => b.price - a.price)[0];
      const above = (st.levels || []).filter((/** @type {SnapshotLevel} */ l) => Number.isFinite(l.price) && last && l.price > last * 1.0015).sort((/** @type {SnapshotLevel} */ a, /** @type {SnapshotLevel} */ b) => a.price - b.price)[0];
      const p = pos.get(sym);
      if (p) {
        const side = p.side === "short" ? "short" : "long";
        const risk = side === "long" ? below : above;
        add(`Where should I trail my stop on my ${sym} ${side}?`);
        if (risk) add(`What should I do with my ${sym} ${side} if it ${side === "long" ? "falls below" : "rises above"} ${risk.name} at ₹${risk.price}?`);
      } else {
        if (above) add(`Is it worth buying ${sym} if it crosses ${above.name} at ₹${above.price}?`);
        if (below) add(`What if ${sym} falls below ${below.name} at ₹${below.price}?`);
      }
      if (!q.includes("tomorrow") && !q.includes("next")) add(`What is the outlook for ${sym} in the next session?`);
      if (!q.includes("news") && !q.includes("why")) add(`Why is ${sym} moving today — any news?`);
      if (!q.includes("habit")) add(`How does ${sym} usually behave at this time of day?`);
    }
    if ((plan.tools || []).includes("positions") && pos.size > 1) add("Which of my open positions is the riskiest right now?");
    if ((plan.tools || []).includes("pnl")) {
      add("Which mistakes cost me the most this month?");
      add("At what time of day do I trade best?");
    }
    if ((plan.tools || []).includes("market")) add("Which sectors are leading and lagging today?");
    return out.slice(0, 6);
  }

  /* ------------------------------------------------------------------ suggestions */
  /**
   * The questions the trader is most likely to ask right now, best first — from their open
   * positions (losers first), pending orders, today's closed trades, watchlist movers, alerts close
   * to the price and the time of day. Deterministic and quick: no AI is asked.
   */
  async suggest(/** @type {{ isOwner?: boolean, own?: unknown }} */ { isOwner = false, own = false } = {}) {
    /** @type {{ text: string, why: string, kind: string, score: number, symbol: string }[]} */ const out = [];
    const add = (/** @type {string} */ text, /** @type {string} */ why, /** @type {string} */ kind, /** @type {number} */ score, /** @type {string} */ symbol = "") => out.push({ text, why, kind, score: Math.round(score), symbol });
    const now = this.ai.now();
    const ist = new Date(now + 5.5 * 3600000);
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    const weekday = ist.getUTCDay() >= 1 && ist.getUTCDay() <= 5;
    const phase = !weekday ? "weekend" : mins < 555 ? "pre" : mins < 930 ? "live" : "post";
    const m = this.ai.market;
    const inr = (/** @type {number} */ x) => `₹\u2060${Math.abs(Math.round(x)).toLocaleString("en-IN")}`;
    const a = isOwner || own ? this.account : null; // a person with their own account: their positions and orders

    /** @type {Position[]} */ let positions = [];
    if (a && a.positions) positions = await this._positions().catch(() => []);
    const held = new Set(positions.map((p) => p.symbol));
    for (const p of positions.slice().sort((x, y) => (x.pnl || 0) - (y.pnl || 0)).slice(0, 4)) {
      const side = p.quantity > 0 ? "long" : "short";
      const pnl = Number(p.pnl) || 0;
      const pct = p.average ? ((p.last - p.average) / p.average) * 100 * (p.quantity > 0 ? 1 : -1) : 0;
      const why = `Open ${side} · ${pnl >= 0 ? "+" : "−"}${inr(pnl)}`;
      if (pnl < 0) {
        add(`My ${p.symbol} ${side} is down ${inr(pnl)} — should I exit or hold?`, why, "position", 120 + Math.min(40, Math.abs(pct) * 10), p.symbol);
        add(`Where is the right stop-loss for my ${p.symbol} ${side} now?`, why, "position", 96, p.symbol);
      } else {
        add(`My ${p.symbol} ${side} is up ${inr(pnl)} — book profit or trail the stop?`, why, "position", 110 + Math.min(30, pct * 10), p.symbol);
        add(`What could turn ${p.symbol} against my ${side} today?`, why, "position", 84, p.symbol);
      }
    }
    if (positions.length > 1) add(`Review my ${positions.length} open positions — which needs attention first?`, `${positions.length} open positions`, "position", 105);

    if (a && a.orders) {
      const orders = await this._within(Promise.resolve(a.orders()), 4000).then((o) => (Array.isArray(o) ? o : [])).catch(() => []);
      for (const o of orders.slice(0, 2)) add(`Will my ${String(o.side || "").toLowerCase()} order for ${o.symbol}${o.price ? ` at ₹${o.price}` : ""} fill, and is it still a good idea?`, "Pending order", "order", 92, o.symbol);
    }
    if (a && a.today) {
      const trips = await this._within(Promise.resolve(a.today()), 4000).then((t) => (Array.isArray(t) ? t : [])).catch(() => []);
      if (trips.length) {
        const worst = trips.slice().sort((x, y) => (x.net || 0) - (y.net || 0))[0];
        if (worst && worst.net < 0) add(`What went wrong in my ${worst.symbol} trade today (${inr(worst.net)} loss)?`, "Closed today", "review", phase === "post" ? 98 : 78, worst.symbol);
        const net = trips.reduce((x, t) => x + (t.net || 0), 0);
        add(`Review my ${trips.length} trade${trips.length === 1 ? "" : "s"} today — what did I do well and badly?`, `Today ${net >= 0 ? "+" : "−"}${inr(net)}`, "review", phase === "post" ? 100 : 66);
      }
    }

    // every watchlist you keep (the Watchlist page's tabs), the open one first: its stocks are what you are likeliest to ask about
    const lists = this._watchlists();
    /** @type {Map<string, string>} */ const listOf = new Map();
    for (const l of lists) for (const s of l.symbols) if (!listOf.has(s)) listOf.set(s, l.name);
    const wl = [...new Set([...(m.watchlist ? m.watchlist() : []), ...listOf.keys()])].slice(0, 60);
    /** @type {Quotes} */ let quotes = {};
    if (wl.length && m.quotes) quotes = await this._within(m.quotes(wl), 4000).then((r) => (r && !r.__timeout && r.quotes) || {}).catch(() => ({}));
    const movers = Object.entries(quotes)
      .filter(([sym, q]) => q && Number.isFinite(q.changePct) && !held.has(sym))
      .sort((x, y) => Math.abs(y[1].changePct) - Math.abs(x[1].changePct))
      .slice(0, 3);
    for (const [sym, q] of movers) {
      const up = q.changePct >= 0;
      const pct = Math.abs(q.changePct).toFixed(1);
      const from = lists.length > 1 && listOf.get(sym) ? `${listOf.get(sym)} ` : "Watchlist ";
      add(up ? `${sym} is up ${pct}% — still a buy, or too late?` : `${sym} is down ${pct}% — short it, or wait for a bounce?`, `${from}${up ? "+" : "−"}${pct}%`, "probable", 58 + Math.min(32, Math.abs(q.changePct) * 8), sym);
    }
    if (wl.length > 1) add("Scan my watchlist — which stocks do the engines lean on?", `${wl.length} watchlist stocks`, "probable", 64);
    add("Brief me — the market, my positions and my watchlist now", "Your briefing", "time", phase === "pre" ? 90 : 60);
    const alerts = m.alerts ? (m.alerts().alerts || []).filter((/** @type {Alert} */ x) => !x.firedAt) : [];
    for (const al of alerts) {
      const q = quotes[al.symbol];
      if (!q || !q.last) continue;
      const away = Math.abs(((al.price - q.last) / q.last) * 100);
      if (away <= 1) add(`${al.symbol} is ${away.toFixed(2)}% from my alert at ₹${al.price} — what should I do if it hits?`, "Alert close by", "alert", 80 + (1 - away) * 15, al.symbol);
    }

    if (phase === "pre") add("What is the plan for today's open — which watchlist stocks look best?", "Before the open", "time", 70);
    if (phase === "live") add("What is the market doing right now — is it a good time to trade?", "Market open", "time", 62);
    if (phase === "post") add("Which of my watchlist stocks look best for tomorrow?", "After the close", "time", 68);
    if (phase === "weekend") add("What should I expect from the market next week?", "Weekend", "time", 72);
    if (isOwner) add("How did my trading go this month, and what should I fix?", "Your results", "review", phase === "weekend" ? 74 : 50);
    add("Which sectors are leading today, and which are weak?", "The market", "market", 45);
    add("Explain today's market mood in simple words", "The market", "market", 40);
    if (wl[0]) add(`Give me a plan for ${wl[0]} for the next session`, "Your watchlist", "probable", 42, wl[0]);

    const seen = new Set();
    const list = out
      .sort((x, y) => y.score - x.score)
      .filter((x) => {
        const k = x.text.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 8);
    return { suggestions: list, phase, positions: positions.length, at: new Date(now).toISOString() };
  }

  /**
   * Start a chat turn as a background job (the page polls it). With from (the index of one of your
   * earlier questions), the chat goes back to that point first: that is how "edit" and "retry" work.
   */
  /**
   * @param person - { name, first } — the asker, for the answer's words
   * @param account the asker's OWN read-only account ({ positions, funds, orders }) when they have one; the site's otherwise
   * @param own     true when `account` is the asker's own (and they are not a superadmin)
   * @param ready   an answer already made from the desk's own data (brain/service.js): it is only kept and shown
   * @param waitMs  how long the request may wait for the answer itself: an instant answer comes back in this same response
   */
  async start(/** @type {StartArgs} */ { conv = null, text, owner = "", isOwner = false, from = null, mode = null, model = null, effort = null, attachments = [], temp = false, person = null, account = null, own = false, waitMs = 0, reading = undefined, ready = null }) {
    // one that has not ended after six minutes never will: it must not keep the next question waiting for ever (1 Jan 2027)
    const going = (/** @type {Shape8} */ j) => !j.finishedAt && this.ai.now() - Date.parse(j.startedAt) < 6 * 60000;
    const running = [...this.jobs.values()].filter(going).length;
    if (running >= 3 && !ready) throw Object.assign(new Error("TradeAI is already answering three questions. Try again in a moment."), { code: "busy", status: 429 });
    let files = this.attach.take(owner, attachments);
    const question = String(text || "").trim().slice(0, MAX_Q) || (files.length ? "Read the attached file" + (files.length === 1 ? "" : "s") + " and tell me what matters for my trading." : "");
    if (!question) throw Object.assign(new Error("Ask a question."), { code: "invalid", status: 400 });
    const at = new Date(this.ai.now()).toISOString();
    let c = /** @type {(Chat & { messages: Message[] }) | null} */ (conv ? await this.chats.get(String(conv), owner) : null);
    if (conv && !c) throw Object.assign(new Error("That conversation is not there any more."), { code: "not_found", status: 404 });
    if (c && [...this.jobs.values()].some((j) => j.conv === /** @type {Chat} */ (c).id && going(j))) throw Object.assign(new Error("This chat is still answering. Wait for it, or press Stop."), { code: "busy", status: 409 });
    if (!c) c = { id: crypto.randomBytes(8).toString("hex"), owner, title: question.replace(/\s+/g, " ").slice(0, 60), createdAt: at, updatedAt: at, pinned: false, messages: [], ...(temp ? { temp: true } : {}) };
    const cut = Number.isInteger(from) && Number(from) >= 0 && Number(from) < c.messages.length && c.messages[/** @type {number} */ (from)].role === "user" ? from : null;
    // an edit or a retry of a question that had documents keeps them (a picture was not kept)
    if (cut !== null && !files.length && Array.isArray(c.messages[cut].files)) files = c.messages[cut].files.filter((f) => f.kind === "text" && f.text).map((f) => ({ kind: "text", name: f.name, text: f.text, chars: f.chars, truncated: f.truncated }));
    if (cut !== null) c.messages = c.messages.slice(0, cut);
    // the chat keeps the files' names (and the text of the documents, for a follow-up); a picture is not kept
    c.messages.push({ id: crypto.randomBytes(5).toString("hex"), role: "user", text: question, at, ...(files.length ? { files: files.map((f) => (f.kind === "image" ? { name: f.name, kind: "image" } : { name: f.name, kind: "text", chars: f.chars, truncated: f.truncated, text: /** @type {string} */ (f.text).slice(0, 20000) })) } : {}) });
    c.updatedAt = at;
    // the chat's record is kept beside the answer, not in front of it: with the database away the question is answered all the same
    const kept = await this._within(this.chats.put(c), 3000).then((/** @type {any} */ r) => !(r && r.__timeout)).catch(() => false);
    /** @type {Shape8} */ const job = { id: crypto.randomBytes(6).toString("hex"), conv: c.id, owner, steps: [], startedAt: at, finishedAt: null, error: "", reply: null, cancelled: false, route: null, waiters: new Set() };
    // whoever waits on this job (jobWait) is woken by each new step and by the end — the page does not have to ask again and again
    const wake = () => {
      const ws = [...job.waiters];
      job.waiters.clear();
      for (const w of ws) w();
    };
    job.wake = wake;
    this.jobs.set(job.id, job);
    if (this.jobs.size > 40) this.jobs.delete(/** @type {string} */ (this.jobs.keys().next().value));
    const history = c.messages.slice(0, -1);
    const t0 = Date.now();
    if (!files.length && cut === null) this._notePrompt(owner, question);
    // Retry or an edited question asks for a new answer: never the reused one
    const done = (ready ? Promise.resolve(/** @type {any} */ (ready)) : this.as({ who: owner, account, person }, () => this.answer(question, { owner: isOwner, own: Boolean(own) && !isOwner, person, history, files, fresh: from !== null || files.length > 0, ...(reading !== undefined ? { reading } : {}), mode: MODES.includes(/** @type {string} */ (mode)) ? mode : null, model, effort: EFFORTS.includes(/** @type {string} */ (effort)) ? effort : null, onStep: (/** @type {string} */ s) => { job.steps.push({ at: Date.now(), text: s }); wake(); }, onRoute: (/** @type {Shape7} */ r) => { job.route = r; wake(); } })))
      .then(async (reply) => {
        if (job.cancelled) return;
        // 11 Dec 2026: a question the order desk could act on ("should I buy SBIN?") is marked, so the page can offer, under the
        // answer, to prepare it as an order card (the superadmin's own press; nothing is prepared by itself)
        reply.meta = { .../** @type {Meta} */ (reply.meta), sec: Math.round((Date.now() - t0) / 100) / 10, steps: job.steps.map((x) => x.text), ...(isOwner && LINGO.actionable(question) ? { actionable: true } : {}) };
        job.reply = reply;
        const unsaved = () => {
          /** @type {Meta} */ (reply.meta).unsaved = true;
          this.ai.log.error("[tradeai] an answer was shown but its chat could not be saved");
          return "unsaved";
        };
        // ("unsaved", a string, has no messages)
        const c2 = /** @type {Chat & Timed} */ (kept ? await this._within(this.chats.get(c.id, owner), 5000).catch(unsaved) : unsaved());
        if (!c2) return; // deleted while it was answering
        const msg = { id: crypto.randomBytes(5).toString("hex"), role: "assistant", text: reply.answer, at: new Date(this.ai.now()).toISOString(), reply };
        job.message = { id: msg.id, role: msg.role, text: msg.text, at: msg.at }; // the page adds it to the chat without reading the chat again
        if (c2.__timeout) unsaved();
        if (!c2.messages) return;
        c2.messages.push(msg);
        c2.messages = c2.messages.slice(-MAX_MSGS);
        c2.updatedAt = new Date(this.ai.now()).toISOString();
        c2.preview = String(reply.answer || "").replace(/[#*|_`>-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
        await this._within(this.chats.put(c2), 8000).then((/** @type {any} */ r) => (r && r.__timeout ? unsaved() : r)).catch(unsaved);
      })
      .catch((err) => {
        job.error = err && err.message ? err.message : "TradeAI failed.";
      })
      .finally(() => {
        job.finishedAt = new Date(this.ai.now()).toISOString();
        wake();
      });
    // an answer from the desk's own data is ready in well under a second: the request waits that moment, and the page gets the
    // answer in this very response instead of asking for it again
    // (a deadline inside this request — the same AbortSignal.timeout as every read here; nothing in this folder runs on a timer)
    if (waitMs > 0) await this._within(done, Math.min(waitMs, 3000));
    const asked = c.messages[c.messages.length - 1] && c.messages[c.messages.length - 1].role === "user" ? c.messages[c.messages.length - 1] : null;
    return { job: this.job(job.id, owner), conv: c.id, title: c.title, at: cut !== null ? cut : c.messages.length - 1, asked: asked ? { id: asked.id, role: "user", text: asked.text, at: asked.at, ...(asked.files ? { files: asked.files.map((/** @type {{ text: string }} */ { text: _t, ...x }) => x) } : {}) } : null };
  }

  /** A job, as soon as it has something new: a step beyond `seen`, or its end — or after `ms` at the latest. */
  async jobWait(/** @type {string} */ id, /** @type {string} */ owner, /** @type {{ seen?: number, ms?: number }} */ { seen = 0, ms = 8000 } = {}) {
    const j = this.jobs.get(id);
    // the deadline of this one request (AbortSignal.timeout, as every read here): the wait ends with the job's next step, its end, or this
    const sig = AbortSignal.timeout(Math.max(200, Math.min(15000, ms)));
    while (j && (owner === null || j.owner === owner) && !j.finishedAt && j.steps.length <= seen && j.waiters && !sig.aborted) {
      await new Promise((/** @type {(v?: unknown) => void} */ resolve) => {
        const woke = () => {
          sig.removeEventListener("abort", woke);
          j.waiters.delete(woke);
          resolve();
        };
        sig.addEventListener("abort", woke, { once: true });
        j.waiters.add(woke);
      });
    }
    return this.job(id, owner);
  }

  /* ----------------------------------------------------------- each person's own prompts */
  _ownerKey(/** @type {string} */ owner) {
    return crypto.createHash("sha256").update(String(owner || "").toLowerCase()).digest("hex").slice(0, 16);
  }
  /** Every question a person asks is counted (their own list, by a hash of who they are): the ones asked most come back as prompts. */
  _notePrompt(/** @type {string} */ owner, /** @type {string} */ question) {
    if (!this.ai.docs || !owner) return;
    const text = String(question || "").replace(/\s+/g, " ").trim();
    if (text.length < 6 || text.length > 110) return; // a long, one-off question is not a ready-made prompt
    try {
      const d = this.ai.docs.read(PROMPTS_DOC, null) || {};
      const k = this._ownerKey(owner);
      const mine = d[k] && typeof d[k] === "object" ? d[k] : {};
      const id = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if (!id) return;
      const prev = mine[id] || { text, n: 0 };
      mine[id] = { text, n: prev.n + 1, last: this.ai.now() };
      // the sixty asked most recently are kept
      const keep = Object.entries(mine).sort((a, b) => b[1].last - a[1].last).slice(0, 60);
      d[k] = Object.fromEntries(keep);
      this.ai.docs.write(PROMPTS_DOC, d);
    } catch (_) {
      /* the count never stops a question */
    }
  }
  /**
   * The ready-made prompts for one person: the questions THEY ask most, their last ones, and prompts written from their open
   * positions and the stocks of their watchlists — each marked when the desk answers it at once, with no AI model.
   */
  async prompts(/** @type {string} */ owner, /** @type {{ isOwner?: boolean, own?: boolean }} */ { isOwner = false, own = false } = {}) {
    const d = (this.ai.docs && this.ai.docs.read(PROMPTS_DOC, null)) || {};
    const mine = Object.values((d[this._ownerKey(owner)] && typeof d[this._ownerKey(owner)] === "object" && d[this._ownerKey(owner)]) || {}).filter((x) => x && x.text);
    const lists = this._watchlists();
    const positions = isOwner || own ? await this._positions().catch(() => []) : [];
    const held = positions.map((p) => p.symbol).slice(0, 4);
    const watch = [...new Set(lists.flatMap((/** @type {Watchlist} */ l) => l.symbols))].filter((s) => !held.includes(s));
    const known = [...held, ...watch];
    const symsOf = (/** @type {string} */ t) => known.filter((s) => new RegExp(`(^|[^A-Z0-9&-])${s.replace(/[&-]/g, "\\$&")}([^A-Z0-9&-]|$)`).test(t.toUpperCase())).slice(0, 3);
    const tag = (/** @type {string} */ text, /** @type {string} */ kind, /** @type {{ n?: number }} */ extra = {}) => ({ text, kind, instant: classify(text, { symbols: symsOf(text), mode: "auto" }).tier === "instant", ...extra });
    const frequent = mine.filter((x) => x.n >= 2).sort((a, b) => b.n - a.n || b.last - a.last).slice(0, 8).map((x) => tag(x.text, "frequent", { n: x.n }));
    const seen = new Set(frequent.map((x) => x.text.toLowerCase()));
    const recent = mine.sort((a, b) => b.last - a.last).filter((x) => !seen.has(x.text.toLowerCase())).slice(0, 5).map((x) => tag(x.text, "recent"));
    /** @type {{ text: string, kind: string, instant: boolean }[]} */ const ready = [];
    const add = (/** @type {string} */ text, /** @type {string} */ kind) => {
      const k = text.toLowerCase();
      if (seen.has(k) || ready.some((/** @type {{ text: string, kind: string, instant: boolean }} */ x) => x.text.toLowerCase() === k)) return;
      ready.push(tag(text, kind));
    };
    add("Brief me — the market, my positions and my watchlist now", "you");
    if (held.length) {
      add("Show my positions", "position");
      add("When should I exit my positions?", "position");
      for (const s of held.slice(0, 2)) add(`What should I do with my ${s} position?`, "position");
      add("How am I doing against my daily target?", "position");
    }
    if (watch.length) add("Scan my watchlist — which stocks do the engines lean on?", "watchlist");
    for (const s of [...held.slice(0, 1), ...watch.slice(0, 3)]) {
      add(`Desk verdict for ${s}`, "watchlist");
      add(`Key levels for ${s}`, "watchlist");
    }
    if (watch.length >= 2) add(`Compare ${watch[0]} and ${watch[1]}`, "watchlist");
    if (known[0]) add(`Position size for ${known[0]}`, "watchlist");
    for (const t of ["Stocks of the Day", "Ten at 8 AM list", "How is the market today?", "How will the market open tomorrow?", "Show the option chain of NIFTY", "When is the next trading day?"]) add(t, "desk");
    return { frequent, recent, ready: ready.slice(0, 18), positions: held, watchlists: lists.map((/** @type {Watchlist} */ l) => ({ name: l.name, symbols: l.symbols.slice(0, 12), count: l.symbols.length, open: Boolean(l.open) })) };
  }

  job(/** @type {string} */ id, /** @type {string | null} */ owner = null) {
    const j = this.jobs.get(id);
    if (!j || (owner !== null && j.owner !== owner)) throw Object.assign(new Error("That answer is no longer kept."), { code: "not_found", status: 404 });
    return { id: j.id, conv: j.conv, steps: j.steps.map((s) => s.text), startedAt: j.startedAt, finishedAt: j.finishedAt, error: j.error, cancelled: j.cancelled, reply: j.reply, route: j.route, message: j.message || null };
  }

  /** Stop: the answer, when it comes, is not kept (the models may still finish in the background). */
  cancel(/** @type {string} */ id, /** @type {string} */ owner) {
    const j = this.jobs.get(id);
    if (!j || j.owner !== owner) throw Object.assign(new Error("That answer is no longer kept."), { code: "not_found", status: 404 });
    j.cancelled = true;
    if (!j.finishedAt) j.finishedAt = new Date(this.ai.now()).toISOString();
    if (j.wake) j.wake();
    return this.job(id, owner);
  }
}

require("./brains").register("tradeai", SYSTEM, "TradeAI chat");

module.exports = { TradeAI, SYSTEM, SCHEMA };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").AiService>} AiService */
/** @typedef {ReturnType<InstanceType<typeof import("../callcard").CallCards>["live"]>["rows"][number]} LiveRow */
/** @typedef {ReturnType<InstanceType<typeof import("../callcard").CallCards>["live"]>["trend"][number]} LiveTrendRow */
/** @typedef {import("../chattrade/validate").MisPosition} MisPosition */
/** @typedef {import("../consensus").RecordOut} RecordOut */
/** @typedef {import("../types/records").Stored} ReadMessage */
/** @typedef {import("../market/intraday").SessionAtOut} SessionAtOut */
/** @typedef {import("../trading/daycharges").ShapeOut} ShapeOut */
/** @typedef {import("../trading/livebook").PricedRow} PricedRow */
/** @typedef {import("./chats").MetaOut} MetaOut */
/** @typedef {import("./route").ReplyDatapoint} ReplyDatapoint */
/** @typedef {import("./route").ReplyForecast} ReplyForecast */
/** @typedef {import("./verdict").DeskVerdictDatapoint} DeskVerdictDatapoint */
/** @typedef {import("./verdict").DeskVerdictDesk} DeskVerdictDesk */
/** @typedef {import("./verdict").DeskVerdictForecast} DeskVerdictForecast */
/** @typedef {import("./verdict").PartsOfCardRangeHigh} PartsOfCardRangeHigh */
/** @typedef {import("./verdict").PartsOfCardRangeLow} PartsOfCardRangeLow */
/** @typedef {import("./verdict").PartsOfFcFirstDown} PartsOfFcFirstDown */
/** @typedef {import("./verdict").PartsOfFcFirstUp} PartsOfFcFirstUp */
/** @typedef {import("./verdict").PartsOfLiveRow} PartsOfLiveRow */
/** @typedef {import("./verdict").PartsOfMorning} PartsOfMorning */
/** @typedef {import("./verdict").PartsOfPlay} PartsOfPlay */
/** @typedef {NonNullable<Awaited<ReturnType<TradeAI["plan"]>>>} PlanOut */
/** @typedef {{ symbol: string, version?: string, available: boolean, reason?: string, horizons: Shape[], price?: number, trend?: { available: boolean }, levels?: Levels, range?: RangeT }} Card */
/** @typedef {{ id: string, name: string, direction: string | null, probability: number | null, range68: { low: number, high: number }, entry: { low: number, high: number } | null, stop: number | null, targets: { price: number }[], tradeable: boolean, proven: boolean, verdict: string }} Shape */
/** @typedef {{ price: number, names: string[], awayPct: number, proven: boolean, holdPct: number, tests: number, mirrorPct?: number | null }} ListRow */
/** @typedef {{ available: boolean, price: number, resistances: ListRow[], supports: ListRow[], forSession?: string }} Levels */
/** @typedef {{ available: boolean, forSession?: string, fromWhat?: string, high?: PartsOfCardRangeHigh, low?: PartsOfCardRangeLow, proven?: boolean }} RangeT */
/** @typedef {{ rows: (PartsOfLiveRow | LiveRow)[], trend?: LiveTrendRow[], from?: string | null }} Live */
/** @typedef {{ id: string, label: string, kind: string, side: string, plan: { entry: number, stop: number, targets: number[] }, status: { state: string } }} Scenario */
/** @typedef {{ symbol: string, list: string, last: number, changePct: number, today: Shape, next: Shape, support: ListRow, resistance: ListRow }} Row */
/** @typedef {{ key: string, minutesAhead: number, price: number, low: number, high: number, pUp: number, tier?: string, leads?: string, record?: { checks: number, blend?: { dirAcc: number } } }} Horizon */
/** @typedef {NonNullable<ReturnType<TradeAI["_level"]>>} LevelOut */
/** @typedef {NonNullable<Awaited<ReturnType<TradeAI["_answer"]>>>} AnswerOut */
/** @typedef {{ positions?: () => Promise<(PricedRow | MisPosition)[]>, funds: () => Promise<unknown>, charges?: () => Promise<Charges>, history: () => Promise<unknown>, goal?: () => Promise<unknown>, orders?: () => Promise<unknown>, today?: () => Promise<unknown> }} Shape2 */
/** @typedef {{ day: number, orders: ShapeOut, close: ShapeOut, total: number, brokerage: number, taxes: number, net: number, open: number, estimate: boolean }} Charges */
/** @typedef {{ s?: string, n?: string, t?: number, k?: string, z?: number, symbol?: string }} Shape3 */
/** @typedef {{ id: string, name: string, symbols: string[], count?: number }} Shape4 */
/** @typedef {{ id: string, topic: string, title: string, stance: string, side: string, text: string, weight?: number, counts?: boolean }} Note */
/** @typedef {NonNullable<Awaited<ReturnType<TradeAI["_positions"]>>>[number]} Position */
/** @typedef {{ symbol: string, rule?: string, checkRule?: string, record?: RecordOut, asOf?: string, available?: boolean, reason?: string, closed?: boolean, horizons?: Horizon[], firstUp?: PartsOfFcFirstUp, firstDown?: PartsOfFcFirstDown }} Shape6 */
/** @typedef {{ owner: boolean, own?: boolean, person?: { name?: string, first: string } | null, history?: ReadMessage[], files?: Stored[], fresh?: boolean, mode?: string | null, model?: string | null, effort?: string | null, onStep?: (s: string) => void, onRoute?: (r: Shape7) => void, reading?: import("./understand").Reading | null }} Opts */
/** @typedef {{ tier: string, intent: string | null, why: string, model: string | null, effort?: string, steps?: number, reused?: boolean }} Shape7 */
/** @typedef {NonNullable<ReturnType<TradeAI["_watchlists"]>>[number]} Watchlist */
/** @typedef {{ owner?: boolean, own?: boolean, person?: { name?: string, first: string } | null, history?: ReadMessage[], onStep?: (s: string) => void, onRoute?: (r: Shape7) => void, mode?: string | null, fresh?: boolean, model?: string | null, effort?: string | null, files?: Stored[], reading?: import("./understand").Reading | null }} AnswerArgs */
/** @typedef {{ conv?: string | null, text: string, owner?: string, isOwner?: boolean, from?: number | null, mode?: string | null, model?: string | null, effort?: string | null, attachments?: string[], temp?: boolean, person?: { name: string, first: string } | null, account?: null, own?: boolean, waitMs?: number, reading?: import("./understand").Reading | null, ready?: object | null }} StartArgs */
/** @typedef {{ id: string, conv: string, owner: string, steps: { at: number, text: string }[], startedAt: string, finishedAt: string | null, error: string, reply: AnswerOut | null, cancelled: boolean, route: Shape7 | null, waiters: Set<() => void>, wake?: () => void, message?: Message }} Shape8 */
/** @typedef {{ id: string, role: string, text: string, at: string }} Message */
/** @typedef {{ conv: string, title: string, at: string, symbol: string, price: number | null, changePct: number | null, lean: string, agree: { up: number, down: number, of: number } | null }} By */
/** A read that did not come in time, or failed. @typedef {{ __timeout?: boolean, error?: string }} Timed */
/** Everything read for one question: the desk adds a block per thing read, many keyed by symbol ("stock_SBIN"). `plan` becomes the intraday plan when one is built. @typedef {{ asOf: string, plan: GatherDataPlan, [key: string]: any }} GatherData */
/** @typedef {{ symbols?: string[], tools?: string[], [key: string]: any }} GatherDataPlan */
/** @typedef {{ target?: number, stop?: number, [key: string]: any }} GatherDataGoalConfig */
/** @typedef {{ available?: boolean, config?: GatherDataGoalConfig, events?: unknown[], [key: string]: any }} GatherDataGoal */
/** @typedef {{ symbol: string, exchange: string, product?: string, side: string, quantity: number, average: number, last: number, pnl: number, [key: string]: any }} GatherDataPosition */
/** One stock as the desk read it. @typedef {{ symbol: string, quote?: SnapshotQuote | null, liveCall?: SnapshotLiveCall, verdict?: SnapshotVerdict, levels?: SnapshotLevel[], liveError?: string, daily?: SnapshotDaily, habits?: unknown[], odds?: { graded: unknown[], note: string }, outlook?: SnapshotOutlook, knowledge?: unknown, deskForecastNext15min?: unknown }} SnapshotOut */
/** @typedef {{ last: number, prevClose?: number, changePct?: number, open?: number, high?: number, low?: number, volume?: number, vwap?: number, buyersQty?: number, sellersQty?: number, buyersShare?: number | null, upperCircuit?: number, lowerCircuit?: number }} SnapshotQuote */
/** @typedef {{ available?: boolean, reason?: string, state?: string, headline?: string, score?: number, threshold?: number, plan?: any, triggers?: any, earlyWarnings?: string[], vwap?: number | null, vsVwapPct?: number | null, rsi5?: number | null, last15Pct?: number | null, last30Pct?: number | null, rangeUsedPct?: number | null, volumePace?: number | null, notes?: string[], settled?: import("../market/sure").SureRow[] | null }} SnapshotLiveCall */
/** @typedef {{ stance?: string, conviction?: any, convictionLabel?: string, summary?: string, frames?: { frame?: string, trend?: string }[], swing?: any, intraday?: any, against?: any[], circuit?: any, movement?: any, warnings?: any, activeSetups?: any }} SnapshotVerdict */
/** @typedef {{ name: string, price: number, awayPct?: number | null }} SnapshotLevel */
/** @typedef {{ score?: { value: number, label: string }, rsi14?: number | null, [key: string]: any }} SnapshotDaily */
/** @typedef {{ lean?: string, score?: number, agreement?: number, call?: string, headline?: string, range?: any, pivots?: any, scenarios?: any[] }} SnapshotOutlook */
/** @typedef {NonNullable<Awaited<ReturnType<MarketService["verdict"]>>> & Timed} VerdictRead */
/** @typedef {NonNullable<Awaited<ReturnType<MarketService["analysis"]>>> & Timed} AnalysisRead */
/** @typedef {SnapshotQuote & { avgPrice?: number, buyQty?: number, sellQty?: number }} QuoteRead */
/** @typedef {Record<string, { last: number, changePct: number }>} Quotes */
/** @typedef {{ symbol: string, dir: string, price: number, note?: string, firedAt?: string | number | null }} Alert */
/** @typedef {{ data: GatherData, used: string[] }} Side */
/** What app.js hands in as `desk`. @typedef {{ watchlists?: () => any, callcard?: (symbol: string) => any, [key: string]: any }} Desk */
/** Readers app.js may add to the service. @typedef {{ deskSetup?: () => unknown, deskSetupFor?: (symbol: string) => any, market: { social?: any } }} Extra */
/** @typedef {NonNullable<TradeAI["account"]>} Account */
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {NonNullable<Awaited<ReturnType<TradeAI["chats"]["get"]>>>} Chat */
/** @typedef {ReturnType<TradeAI["_clean"]>} Cleaned */
/** @typedef {{ kind: string, text: string }} Action */
/** What an answer says, as far as its prices are checked. @typedef {{ answer: string, actions?: Action[], forecast?: { scenarios?: string[] } }} Said */
/** @typedef {Parameters<typeof G.markText>[1]} Ctx */
/** @typedef {{ used: string[], symbols: string[], tools: string[], by: string[], mergedBy: string | null, fallback: boolean, models: { id: string, name: string, note: string }[], usage: { input: number, output: number }, engineOnly: boolean, tier: string, intent: string | null, why: string, timing?: { planMs: number, readMs: number, modelMs: number }, ms: number, effort?: string | null, agent?: { steps: { thought?: string, calls: { tool: string, symbol?: string, ok: boolean }[] }[], allowed: number }, picked?: { n: number } | null, reused?: boolean, reusedAt?: string, sameData?: boolean, track?: string, answeredBy?: string, sec?: number, steps?: string[], actionable?: boolean, unsaved?: boolean }} Meta */
/** @typedef {{ answer: string, datapoints: (DeskVerdictDatapoint | ReplyDatapoint)[], actions: { kind: string, text?: string }[], forecast: ReplyForecast | DeskVerdictForecast, confidence: string, followups: string[], desk?: DeskVerdictDesk, related?: string[], meta?: Meta }} Reply */
/** @typedef {Meta["usage"]} AnswerMetaUsage */
/** @typedef {NonNullable<Meta["timing"]>} AnswerMetaTiming */
/** @typedef {NonNullable<Meta["agent"]>} AnswerMetaAgent */
/** @typedef {import("../types/records").Stored} Stored */
/** One stock in a watchlist scan. @typedef {{ symbol: string, list?: string, last: number | null, changePct: number | null, today?: unknown, next?: unknown, support?: unknown, resistance?: unknown }} ScanRow */
/** What the answering step asked the desk to read, and what came in. @typedef {Awaited<ReturnType<InstanceType<typeof DeskAgent>["fetch"]>>[number]} Call4 */
