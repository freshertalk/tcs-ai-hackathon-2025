"use strict";
// TradeAI's router (server/ai/route.js): which way a question goes, and the instant answers.

const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const must = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};

const { classify, instantAnswer } = require("../ai/route");

test("data questions are instant; judgement goes to one model; depth to the merged mixture", () => {
  const c = (/** @type {string} */ q, o = {}) => classify(q, o);
  assert.deepEqual([c("show my positions").tier, c("show my positions").intent], ["instant", "positions"]);
  assert.equal(c("how am I doing against my daily target?").intent, "goal");
  assert.equal(c("what is my available margin").intent, "funds");
  assert.equal(c("price of SBIN", { symbols: ["SBIN"] }).tier, "instant");
  assert.equal(c("price?").tier, "fast", "a price of what? no symbol, no instant answer");
  assert.equal(c("option chain of RELIANCE", { symbols: ["RELIANCE"] }).intent, "options");
  assert.equal(c("should I buy as per the option chain of SBIN?", { symbols: ["SBIN"] }).tier, "instant", "the chain is the desk's own analysis");
  assert.equal(c("intraday plan for TATASTEEL", { symbols: ["TATASTEEL"] }).intent, "plan");
  // managing an open position is answered at once from the exit coach's live reading (when there is
  // none, TradeAI sends the question on to the model)
  assert.deepEqual([c("should I exit my positions now?").tier, c("should I exit my positions now?").intent], ["instant", "exit"]);
  assert.equal(c("when should I book SBIN?", { symbols: ["SBIN"] }).intent, "exit");
  assert.equal(c("where do I trail my stop on INFY", { symbols: ["INFY"] }).intent, "exit");
  assert.equal(c("what should I do with my SBIN long?", { symbols: ["SBIN"] }).intent, "exit");
  assert.equal(c("should I buy more SBIN?", { symbols: ["SBIN"] }).tier, "advice", "judgement words need a model");
  assert.equal(c("should I exit my positions now?", { mode: "deep" }).tier, "deep", "Deep chosen: the model thinks about it");
  assert.equal(c("why is SBIN falling?", { symbols: ["SBIN"] }).tier, "advice");
  assert.equal(c("what should I expect from the market next week?").tier, "deep");
  // a comparison is the desk's own side-by-side table (6 Dec 2026); asked for in depth, or in Deep, it is still the long answer
  assert.deepEqual([c("compare SBIN and HDFCBANK", { symbols: ["SBIN", "HDFCBANK"] }).tier, c("compare SBIN and HDFCBANK", { symbols: ["SBIN", "HDFCBANK"] }).intent], ["instant", "compare"]);
  assert.equal(c("compare SBIN and HDFCBANK in depth", { symbols: ["SBIN", "HDFCBANK"] }).tier, "deep");
  assert.equal(c("compare SBIN and HDFCBANK", { symbols: ["SBIN", "HDFCBANK"], mode: "deep" }).tier, "deep");
  assert.equal(c("hello there").tier, "fast");
  assert.equal(c("show my positions", { mode: "deep" }).tier, "deep", "Deep chosen: always the combination");
  assert.equal(c("should I buy more SBIN?", { mode: "fast", symbols: ["SBIN"] }).tier, "fast", "Fast chosen: one quick model");
  assert.equal(c("should I hold SBIN?", { mode: "fast", symbols: ["SBIN"] }).tier, "instant", "a position to manage: the exit coach answers at once");
});

test("instant answers are tables from the data, or nothing when the data is missing", () => {
  const g = { available: true, enabled: true, pnl: 2600, target: 3000, stop: 1500, peak: 3100, floor: 1550, progressPct: 87, state: "near-target", level: "warning", title: "Close to the target", text: "Today is +₹2,600.", action: "Trail the stops.", positions: [], base: 100000, config: { targetPct: 3, stopPct: 1.5 } };
  const a = must(instantAnswer("goal", { goal: g }));
  assert.match(a.answer, /\| \*\*\+₹2,600\*\* \| ₹3,000 \(3%\)/);
  assert.equal(a.actions[0].kind, "corrective");
  assert.equal(instantAnswer("goal", {}), null);
  assert.equal(must(instantAnswer("positions", { positions: [] })).answer.includes("no open positions"), true);
  assert.equal(instantAnswer("quote", { stock_SBIN: { quote: null } }, { symbol: "SBIN" }), null);
  const o = must(instantAnswer("options", { options: { available: false, reason: "SBIN has no options on NSE" } }));
  assert.match(o.answer, /no options/);
});

test("world-market questions are answered at once from the forecast", () => {
  for (const q of ["How will the market open tomorrow?", "What is GIFT Nifty saying?", "sgx nifty?", "How are US markets?", "Nikkei and Singapore markets today"]) assert.deepEqual([q, classify(q).tier, classify(q).intent], [q, "instant", "global"]);
  assert.equal(classify("What should I expect from the market next week?").tier, "deep", "depth still goes to the merged mixture");
  const f = { available: true, headline: "NSE likely to see a gap-up open (+0.60%); the day leans UP", for: "the session on 2026-11-17", lean: { word: "up" }, open: { expected: 24144, low: 24100, high: 24190, gapPct: 0.6, basis: "GIFT Nifty +0.60%." }, nifty: { prevClose: 24000 }, markets: [{ region: "Singapore", name: "Straits Times (STI)", last: 3900, changePct: 0.4, session: "live" }], votes: [{ label: "GIFT Nifty", vote: 1, why: "GIFT Nifty +0.60%" }], sectors: [], cautions: [], measured: { us: { beta: 0.32, days: 240, followedPct: 66, minMove: 0.5 } } };
  const a = must(instantAnswer("global", { forecast: f }));
  assert.match(a.answer, /\*\*₹24,144\.00\*\*/);
  assert.match(a.answer, /\| Singapore \| Straits Times \(STI\) \|/);
  assert.match(a.answer, /moved 0\.32× the S&P 500/);
  assert.equal(a.forecast.lean, "up");
});

test("more answers straight from the desk's data: levels, the desk's reading, the outlook, the market, your results", () => {
  const c = (/** @type {string} */ q, /** @type {any} */ symbols = []) => classify(q, { symbols });
  assert.deepEqual([c("support and resistance of SBIN", ["SBIN"]).tier, c("support and resistance of SBIN", ["SBIN"]).intent], ["instant", "levels"]);
  assert.deepEqual([c("what is the outlook for SBIN next session?", ["SBIN"]).tier, c("what is the outlook for SBIN next session?", ["SBIN"]).intent], ["instant", "outlook"]);
  assert.deepEqual([c("RSI and VWAP of INFY", ["INFY"]).tier, c("RSI and VWAP of INFY", ["INFY"]).intent], ["instant", "call"]);
  assert.equal(c("should I buy INFY on this RSI?", ["INFY"]).tier, "advice", "a judgement still goes to the model");
  assert.deepEqual([c("how is the market today?").tier, c("how is the market today?").intent], ["instant", "market"]);
  assert.equal(c("which sectors are leading?").tier, "instant");
  assert.equal(c("why is the market falling?").tier, "advice");
  assert.deepEqual([c("how did I do last week?").tier, c("how did I do last week?").intent], ["instant", "pnl"]);
  assert.equal(c("support of what?").intent, null, "levels of what? no symbol, no instant answer");

  const stock = { quote: { last: 812, changePct: 0.6 }, levels: [{ name: "R1", price: 818, awayPct: 0.74 }, { name: "VWAP", price: 809.5, awayPct: -0.31 }, { name: "S1", price: 801, awayPct: -1.35 }], liveCall: { headline: "Long setup forming", score: 58, threshold: 65, vwap: 809.5, vsVwapPct: 0.31, rsi5: 61 }, daily: { score: { value: 64, label: "Bullish" }, rsi14: 58.2, macdHist: 1.4, adx: 24 }, outlook: { lean: "up", score: 32, agreement: 71, headline: "Leans up", range: { low: 798, high: 826 }, pivots: { p: 810, r1: 818, s1: 801 }, scenarios: ["Above 818: 826 is next"] } };
  const lv = must(instantAnswer("levels", { stock_SBIN: stock }, { symbol: "SBIN" }));
  assert.match(lv.answer, /\| R1 ▲ \| ₹818\.00 \| \+0\.74% \|/);
  assert.match(lv.answer, /no model/);
  const call = must(instantAnswer("call", { stock_SBIN: stock }, { symbol: "SBIN" }));
  assert.match(call.answer, /Live call:\*\* Long setup forming — score 58 of 65 needed/);
  assert.match(call.answer, /RSI 14 58/);
  const ol = must(instantAnswer("outlook", { stock_SBIN: stock }, { symbol: "SBIN" }));
  assert.match(ol.answer, /next session: Leans up/);
  assert.equal(ol.forecast.lean, "up");
  const mk = must(instantAnswer("market", { market: { tide: { score: 35, label: "Buyers in control", summary: "Breadth is positive." }, sectors: [{ name: "Bank", changePct: 1.2 }, { name: "IT", changePct: -0.8 }] } }));
  assert.match(mk.answer, /Buyers in control/);
  assert.match(mk.answer, /\| Bank ▲ \| \+1\.20% \|/);
  const pnl = must(instantAnswer("pnl", { pnl: { last30: { days: 12, net: 18400, profit: 52000, loss: -33600, charges: 4200, trades: 61 }, recentDays: [{ date: "2026-11-13", net: 2100, trades: 5 }], journal3m: { trades: 180, winRate: 54, profitFactor: 1.32, expectancy: 220, maxDrawdown: -21000 } } }));
  assert.match(pnl.answer, /Last 30 days: net \+₹18,400/);
  assert.match(pnl.answer, /win rate 54%/);
  assert.equal(instantAnswer("levels", { stock_SBIN: {} }, { symbol: "SBIN" }), null, "no levels: no instant answer (a model answers instead)");
});

test("when the desk's data cannot be read, the answer says why at once — no model is paid to say the same", () => {
  assert.match(must(instantAnswer("market", { market: { available: false, reason: "Zerodha is not connected." } })).answer, /No market reading right now: Zerodha is not connected/);
  assert.match(must(instantAnswer("levels", { stock_SBIN: { symbol: "SBIN", liveError: "Zerodha is not connected." } }, { symbol: "SBIN" })).answer, /No reading for SBIN right now/);
  assert.match(must(instantAnswer("pnl", { pnl: { last30: { days: 0, net: 0 } } })).answer, /No saved Trade Analysis days/);
  assert.equal(classify("key levels for SBIN", { symbols: ["SBIN"] }).intent, "levels");
  assert.equal(classify("intraday plan for SBIN", { symbols: ["SBIN"] }).intent, "plan");
});

test("instant answers (8 Dec 2026): the day's charges & taxes and the net P&L under the positions and in the briefing's day", () => {
  const dayCharges = { dayPnl: 17081.65, chargesAndTaxes: 289.86, brokerage: 40.33, taxesAndFees: 249.53, onOrdersToday: 68.76, toCloseOpen: 221.1, netPnl: 16791.79, note: "estimate" };
  const positions = [{ symbol: "TECHM", side: "long", quantity: 410, average: 1634.5, last: 1676.2, pnl: 17081.65 }];
  const a = must(instantAnswer("positions", { positions, dayCharges })).answer;
  assert.match(a, /charges & taxes about \*\*₹289\.86\*\* \(₹68\.76 on today's orders \+ ₹221\.10 to close what is open\) · net P&L \*\*\+₹16,791\.79\*\* if everything were closed now/);
  assert.match(a, /estimate by Zerodha's published rates/);
  // without the figures the answer is as it was
  assert.doesNotMatch(must(instantAnswer("positions", { positions })).answer, /charges/i);
  // nothing open: no closing cost, no "if closed now"
  const flat = must(instantAnswer("positions", { positions, dayCharges: { ...dayCharges, toCloseOpen: 0, chargesAndTaxes: 68.76, netPnl: 17012.89 } })).answer;
  assert.match(flat, /about \*\*₹68\.76\*\* \(₹68\.76 on today's orders\) · net P&L \*\*\+₹17,012\.89\*\*\./);
});

test("a question about the market NOW is one for the live data, not for the knowledge base; a definition stays a definition", () => {
  const { asksForNow, isKnowledgeQuestion } = require("../ai/route");
  const book = (/** @type {string} */ q) => isKnowledgeQuestion(q) && !asksForNow(q, classify(q, {}));
  // the first four are the desk's own ready-made questions
  for (const q of ["How is the market today?", "What does the market look like?", "Explain today's market mood in simple words", "Which sectors are leading and lagging today?", "What is GIFT Nifty saying?", "how are the markets doing", "What is the option chain showing now?"]) assert.equal(book(q), false, q);
  for (const q of ["What is open interest?", "Explain VWAP in simple words", "What is the F&O ban list?", "How does the closing auction work?", "what is a pivot point", "How is VWAP calculated?", "How are markets regulated?", "How is the market cap calculated?"]) assert.equal(book(q), true, q);
});

test("1 Jan 2027: a size's target is a level at least as far as the stop; the nearer ones are said to be on the way", () => {
  const level = (/** @type {string} */ name, /** @type {number} */ price) => ({ name, price, awayPct: 0 });
  const d = {
    funds: { available: 500000 },
    stock_SBIN: { quote: { last: 800 }, levels: [level("Last price", 800), level("Day high", 800.2), level("Previous day high", 804), level("52-week high", 812), level("VWAP", 795), level("Day low", 780)] },
  };
  const a = must(instantAnswer("size", d, { symbol: "SBIN", question: "how much should i buy" }));
  assert.match(a.answer, /₹812\.00 · 1\.\dR/);
  assert.match(a.answer, /On the way: ₹800\.20 \(Day high\), ₹804\.00 \(Previous day high\)/);
  // no level that far: the nearest one, and it is said that it does not pay for the risk
  d.stock_SBIN.levels = [level("Day high", 800.2), level("VWAP", 795)];
  const b = must(instantAnswer("size", d, { symbol: "SBIN", question: "how much should i buy" }));
  assert.match(b.answer, /The target is nearer than the stop/);
  // money in the account, with nothing used: no empty table
  assert.ok(!/\| Used/.test(must(instantAnswer("funds", { funds: { available: 5000, used: { a: 0 } } })).answer));
});

test("1 Jan 2027: holding an intraday position overnight is answered first: it is closed the same day", () => {
  const p = { symbol: "SBIN", side: "long", qty: 20, avg: 800, coach: { state: "hold", word: "HOLD", pressure: 0, exit: { price: 810, note: "" }, stop: 795, stopKind: "first stop", whyLeave: [], whyStay: [] }, numbers: { last: 802, pnl: 40, gainPct: 0.25, minutesIn: 5 } };
  const say = (/** @type {string} */ question) => must(instantAnswer("exit", { position_SBIN: p }, { symbol: "SBIN", question })).answer;
  assert.match(say("should I hold SBIN overnight"), /^\*\*Not overnight\.\*\*[\s\S]*HOLD/);
  assert.doesNotMatch(say("should I hold SBIN"), /overnight/i);
});

test("1 Jan 2027: a size uses the money and the risk that were named, and never leaves a number out", () => {
  const level = (/** @type {string} */ name, /** @type {number} */ price) => ({ name, price, awayPct: 0 });
  const d = { funds: { available: 500000 }, stock_SBIN: { quote: { last: 816 }, levels: [level("Previous day high", 820), level("52-week high", 826), level("VWAP", 809)] } };
  const L = require("../ai/lingo");
  const size = (/** @type {string} */ q) => instantAnswer("size", d, { symbol: "SBIN", question: L.gloss(q) });
  assert.match(must(size("50000 me SBIN kitna lu")).answer, /58 shares long[\s\S]*1% of ₹50,000 \(the capital you named\)/);
  assert.match(must(size("50 hazar me SBIN kitna lu")).answer, /1% of ₹50,000/);
  assert.match(must(size("how many shares of SBIN can I buy for 25000")).answer, /1% of ₹25,000/);
  assert.match(must(size("100 rupay risk par SBIN kitna lu")).answer, /11 shares long[\s\S]*the risk you named/);
  assert.match(must(size("SBIN kitna lu 20,000 me stop 811.35")).answer, /₹811\.35[\s\S]*your stop/, "the point inside a number is kept");
  assert.match(must(size("SBIN kitna lu 20,000 me stop 811.35")).answer, /1% of ₹20,000/);
  assert.match(must(size("SBIN kitna lu max loss 2000")).answer, /₹2,000 \(the risk you named/);
  assert.match(must(size("SBIN 816 par kitna lu")).answer, /your available margin/, "the price itself is not money");
  assert.equal(size("SBIN kitna lu 3 lot"), null, "a number that is not understood goes to the model");
  // a very near stop: no more than five times the money can be bought
  const near = must(size("how many shares of SBIN should I buy at 816 with stop 815.5")).answer;
  assert.match(near, /3063 shares long/);
  assert.match(near, /Held to what five times ₹5,00,000 buys/);
});
