"use strict";
// The numbers in an AI's answer are checked against the data it was given (server/ai/grounded.js). Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../ai/grounded");
const { surely } = require("./helpers/surely");

const DATA = { quote: { last: 1000, high: 1012, low: 991, vwap: 1002.4, volume: 1025500, changePct: 1.2 }, levels: { supports: [{ price: 996 }, { price: 985 }], resistances: [{ price: 1018 }, { price: 1030 }] }, record: { trades: 42, winPct: 57 }, notes: ["Opening range high 1008.5"] };
const ctx = G.contextOf(DATA, { last: 1000, atr: 20 });

test("a plan in order, with prices that were sent, passes; targets at a multiple of the risk pass too", () => {
  assert.deepEqual(G.planProblems({ side: "long", entry: 1002, stop: 996, targets: [1018, 1030] }, ctx), []);
  assert.deepEqual(G.planProblems({ side: "short", entry: 996, stop: 1002.4, targets: [985] }, ctx), []);
  assert.deepEqual(G.planProblems({ side: "long", entry: 1012, stop: 1002, targets: [1022] }, ctx), [], "1022 is entry + 1 x risk");
});

test("a plan fails on its order, on a price out of reach and on a price from thin air", () => {
  assert.match(G.planProblems({ side: "long", entry: 1002, stop: 1008, targets: [1018] }, ctx).join("; "), /stop 1008 is on the wrong side/);
  assert.match(G.planProblems({ side: "short", entry: 1002, stop: 1008, targets: [1018] }, ctx).join("; "), /target 1018 is on the wrong side/);
  assert.match(G.planProblems({ side: "long", entry: 1002, stop: 996, targets: [1090] }, ctx).join("; "), /1090 is outside the range the price can reach \(940 to 1060\)/);
  assert.match(G.planProblems({ side: "long", entry: 1002, stop: 978, targets: [1018] }, ctx).join("; "), /stop 978 is not a price in the data/);
  // the day's circuit limits come before the ATR
  const tight = G.contextOf(DATA, { last: 1000, atr: 20, circuit: { lower: 980, upper: 1020 } });
  assert.match(G.planProblems({ side: "long", entry: 1002, stop: 996, targets: [1030] }, tight).join("; "), /980 to 1020/);
});

test("volumes, percentages and counts never vouch for a price", () => {
  const c = G.contextOf({ last: 1000, volume: 1050, rsi: 1049, trades: 1051 }, { last: 1000, atr: 20 });
  assert.equal(G.wasSent(1050, c), false);
  assert.equal(G.wasSent(1001, c), true);
});

test("a plan written in words is read: entry, stop, targets; times, percentages and averages are not prices", () => {
  assert.deepEqual(G.planInText("Buy above 1,012.50 with a stop at ₹1004 (0.8%), targets 1025 and 1032 before 3:25 PM"), { entry: 1012.5, stop: 1004, targets: [1025, 1032] });
  assert.deepEqual(G.planInText("Short below 996, stop above 1002.4, first target 985"), { entry: 996, stop: 1002.4, targets: [985] });
  assert.deepEqual(G.planInText("Entry 1012; SL 1004; T1 1025 / 1030"), { entry: 1012, stop: 1004, targets: [1025, 1030] });
  assert.deepEqual(G.planInText("none"), { entry: null, stop: null, targets: [] });
  assert.deepEqual(
    G.plainNumbers("RSI 62, EMA20 rising, the 200-day average, 52-week high, 3 trades, on 30 Dec 2026 at 10:15").map((x) => x.v),
    []
  );
});

test("a success rate that was not in the data is marked, one that was is left alone", () => {
  assert.equal(G.markText("This setup wins 70% of the time.", ctx).text, "This setup wins 70% (not in the data) of the time.");
  assert.equal(G.markText("Such calls won 57% of 42 trades.", ctx).text, "Such calls won 57% of 42 trades.");
  assert.deepEqual(G.markText("It works 8 times out of 10.", ctx).marked.length, 1);
  assert.deepEqual(G.markText("Price is 1.9% above the low.", ctx).marked, [], "a plain percentage is not a claim about success");
});

test("a price in a sentence that was not sent is marked; one that was sent, and a round number named as one, are not", () => {
  assert.equal(G.markText("Watch 1018 and then 1044.", ctx).text, "Watch 1018 and then 1044 (not in the data).");
  assert.deepEqual(G.markText("The round number 1050 is far.", ctx).marked, []);
  const all = G.markAll({ stance: "bullish", list: ["Above 1044 it runs"], n: 3 }, ctx, { skip: ["stance"] });
  assert.deepEqual(all, { answer: { stance: "bullish", list: ["Above 1044 (not in the data) it runs"], n: 3 }, marked: ["1044"] });
});

test("a failed plan is asked for once more with the reason, and never a third time", async () => {
  /**
   * @type {string[]}
   */
  const asks = [];
  const bad = { stop: 2 };
  const r = await G.askTwice(
    async (more) => (asks.push(more), { stop: asks.length === 1 ? 2 : 1, usage: { inputTokens: 10 * asks.length } }),
    (a) => (a.stop === bad.stop ? ["the stop 2 is not a price in the data"] : [])
  );
  assert.equal(asks.length, 2);
  assert.equal(asks[0], "");
  assert.match(asks[1], /the stop 2 is not a price in the data/);
  assert.deepEqual([r.problems, r.asked, r.answer.stop, r.answer.usage.inputTokens], [[], 2, 1, 30]);
  let n = 0;
  const still = await G.askTwice(
    async () => ((n += 1), { a: 1 }),
    () => ["no"]
  );
  assert.deepEqual([n, still.problems], [2, ["no"]]);
  // the second request failing leaves the first answer, whose plan is then not shown
  let k = 0;
  const lost = await G.askTwice(
    async () => {
      k += 1;
      if (k === 2) throw new Error("down");
      return { a: 1 };
    },
    () => ["no"]
  );
  assert.deepEqual([lost.answer.a, lost.problems], [1, ["no"]]);
});

test("the lines of a failed plan leave a written answer, with the plain sentence in their place", () => {
  const w = G.withoutPlanLines("It is above VWAP.\n- Entry above 1012, stop 970, target 1099\nVolume is thin.");
  assert.equal(w.text, `It is above VWAP.\nVolume is thin.\n\n${G.PLAN_NOTE}`);
  assert.equal(G.withoutPlanLines("Nothing here to stop.").dropped, 0);
  assert.equal(G.withoutPlanLines("The trend is up. Buy above 1012, stop 970, target 1099. Volume is thin.").text, `The trend is up. Volume is thin.\n\n${G.PLAN_NOTE}`, "a paragraph keeps its other sentences");
});

test("plans written line by line are read with their side; a held position's trailing stop may stand beyond its entry", () => {
  assert.deepEqual(G.textPlanProblems("Buy above 1012, stop 1002.4, target 1030", ctx), []);
  assert.match(G.textPlanProblems("Buy above 1012, stop 1002.4, target 996", ctx, { side: "long" }).join(), /target 996 is on the wrong side/);
  assert.deepEqual(G.textPlanProblems("Your long from 991: stop 1002.4, target 1018", ctx, { ordered: false }), []);
  assert.match(G.textPlanProblems("Stop 975 and target 1018", ctx).join(), /stop 975 is not a price in the data/);
});

test("a reviewer's note on one stock is read against that stock, not the others", () => {
  const input = {
    market: { nifty: 24000 },
    candidates: [
      { symbol: "ALPHA", last: 500, plan: { stop: 495 } },
      { symbol: "BETA", last: 510, plan: { stop: 505 } },
    ],
  };
  const out = G.markPicks({ picks: [{ symbol: "ALPHA", thesis: "Holds 495 well.", risk: "Fails under 505." }], summary: "Longs win 80% here.", marketView: "" }, input);
  assert.deepEqual([out.picks[0].thesis, out.picks[0].risk, out.summary], ["Holds 495 well.", "Fails under 505 (not in the data).", "Longs win 80% (not in the data) here."]);
});

test("data that is too long loses whole sections, the least important first, and says which", () => {
  const sections = { news: "n".repeat(3000), quote: { last: 1 }, tape: Array.from({ length: 900 }, (_, i) => ({ i, c: 100 })), plan: { entry: 1 } };
  const f = G.fitJson(sections, 6000, ["quote", "plan", "tape"]);
  const back = JSON.parse(f.text);
  assert.ok(f.text.length <= 6000);
  assert.deepEqual([back.quote.last, back.plan.entry, back.news], [1, 1, undefined]);
  assert.ok(back.tape.length > 50 && back.tape.length < 900, "a long list loses rows, never half a row");
  assert.match(f.leftOut.join(", "), /of 900 rows of tape, news/);
  assert.match(G.fitText(sections, 6000, ["quote"]), /Left out because the data was too long: .*do not guess it/);
  assert.equal(G.fitText({ a: 1 }, 100), '{"a":1}');
});

/* ------------------------------------------------------------------- where it is used */

const { StockDesk } = require("../ai/stockdesk");
const { ExitAdvisor, exitProblems } = require("../ai/exitadvisor");
const { voteProblems, groundedVote, cleanVote } = require("../ai/ensemble");

const deskAi = (/** @type {string | any[]} */ answers, /** @type {any[]} */ seen) => ({
  _provider: () => "nvidia", _key: () => "k",
  _modelOf: () => "m",
  _settings: () => ({}),
  validModel: () => true,
  modelsFor: () => [],
  engine: { client: () => ({ ask: async (/** @type {any} */ req) => (seen.push(req), { data: answers[Math.min(seen.length, answers.length) - 1] }) }) },
});
const DOSSIER = { symbol: "ALPHA", quote: { last: 1000, high: 1012, low: 991, vwap: 1002.4, upperCircuit: 1100, lowerCircuit: 900 }, daily: { atrPct: 2, supports: [{ price: 985 }], resistances: [{ price: 1018 }] } };
const REVIEW = {
  summary: "Firm.",
  stance: "bullish",
  conviction: "medium",
  levels: [
    { kind: "support", price: "985", why: "x" },
    { kind: "resistance", price: "1,077", why: "y" },
  ],
  plan: { long: "Above 1012, stop 1002.4, target 1018", short: "none", standAside: "z" },
  events: "none in view",
  yourRecord: "",
  risks: ["Wins 80% of the time."],
  checklist: [],
};

test("the Research page's reading: a good plan passes at once, an invented level goes, an unknown success rate is marked", async () => {
  /**
   * @type {string | any[]}
   */
  const seen = [];
  const r = await new StockDesk(/** @type {any} */ ({ ai: deskAi([REVIEW], seen) })).review({ dossier: DOSSIER, events: [], yourRecord: null });
  assert.equal(seen.length, 1);
  assert.deepEqual([r.data.plan.long, r.data.planNote, r.data.levels.map((/** @type {{ price: any; }} */ l) => l.price), r.data.risks[0]], [REVIEW.plan.long, undefined, ["985"], "Wins 80% (not in the data) of the time."]);
});

test("the Research page's reading: a plan out of order is asked for again; what still fails is not shown", async () => {
  const bad = { ...REVIEW, plan: { long: "Above 1012, stop 1018, target 1030", short: "Below 991, stop 1002.4, target 985", standAside: "z" } };
  /**
   * @type {string | any[]}
   */
  const seen = [];
  const r = await new StockDesk(/** @type {any} */ ({ ai: deskAi([bad, bad], seen) })).review(/** @type {any} */ ({ dossier: DOSSIER }));
  assert.equal(seen.length, 2);
  assert.match(seen[1].user, /stop 1018 is on the wrong side of the entry 1012 for a long/);
  assert.deepEqual([r.data.plan.long, r.data.plan.short, r.data.planNote], ["not shown", bad.plan.short, G.PLAN_NOTE], "the side that passed stays");
  /**
   * @type {never[]}
   */
  const mended = [];
  const ok = await new StockDesk(/** @type {any} */ ({ ai: deskAi([bad, REVIEW], mended) })).review(/** @type {any} */ ({ dossier: DOSSIER }));
  assert.deepEqual([ok.data.plan.long, ok.data.planNote], [REVIEW.plan.long, undefined]);
});

test("the Research page's data is cut by whole sections, the price and the plan first", async () => {
  /**
   * @type {{ user: string; }[]}
   */
  const seen = [];
  await new StockDesk(/** @type {any} */ ({ ai: deskAi([REVIEW], seen) })).review(/** @type {any} */ ({ dossier: { news: Array.from({ length: 200 }, (_, i) => `${i} ${"n".repeat(500)}`), ...DOSSIER } }));
  assert.ok(seen[0].user.length < 61000);
  assert.match(seen[0].user, /"quote":\{"last":1000/);
  assert.match(seen[0].user, /Left out because the data was too long: news\./);
});

test("an exit opinion's stop: on the losing side of the price, no wider than the coach's, and a price that was sent", () => {
  const snap = { position: { symbol: "ALPHA", side: "long", last: 1000 }, deskExitCoach: { stop: 994, exit: { price: 1012 } }, levels: [{ price: 996 }, { price: 985 }] };
  const c = G.contextOf(snap, { last: 1000 });
  assert.deepEqual(exitProblems({ stop: 996, exit_price: 1012 }, snap, c), []);
  assert.match(exitProblems({ stop: 1012, exit_price: 1012 }, snap, c).join(), /wrong side of the last price/);
  assert.match(exitProblems({ stop: 985, exit_price: 1012 }, snap, c).join(), /further from the price than the coach's stop 994/);
  assert.match(exitProblems({ stop: 996, exit_price: 1030 }, snap, c).join(), /exit price 1030 is not a price in the data/);
});

test("an exit opinion whose stop fails twice keeps its words and loses its prices", async () => {
  const snap = { position: { symbol: "ALPHA", side: "long", last: 1000 }, deskExitCoach: { stop: 994 }, levels: [] };
  const seen = [];
  const ai = /** @type {any} */ ({
    modelChain: () => [{ id: "a|m", name: "A", provider: "anthropic", model: "m" }],
    _provider: () => "nvidia", _key: () => "k",
    engine: { client: () => ({ ask: async (/** @type {any} */ r) => (seen.push(r), { data: { action: "tighten", exit_price: 1000, stop: 1040, confidence: "low", reason: "The tape turned.", watch: "994" } }) }) },
  });
  const r = await new ExitAdvisor(ai).advise(snap);
  assert.deepEqual([seen.length, surely(r).action, surely(r).stop, surely(r).exitPrice, surely(r).reason], [2, "tighten", null, null, `The tape turned. ${G.PLAN_NOTE}`]);
});

test("an analyst's vote keeps its bias when its plan fails; only the failing side is left out", () => {
  const raw = { bias: "up", confidence: "high", summary: "Up.", long: { take: true, entry: 1002.4, stop: 996, target: 1018 }, short: { take: true, entry: 996, stop: 991, target: 985 }, key_levels: [1018, 1077], reasons: [], risks: [], change_my_mind: [] };
  const bad = voteProblems(raw, ctx);
  assert.match(bad.join(), /stop 991 is on the wrong side of the entry 996 for a short/);
  const v = groundedVote(cleanVote(raw), bad, ctx);
  assert.deepEqual([v.bias, v.long.take, v.short.take, v.levels, v.planNote], ["up", true, false, [1018], G.PLAN_NOTE]);
});

test("1 Jan 2027: the side a plan says in words is held to its prices", () => {
  assert.match(G.textPlanProblems("Buy at 1002.4, stop 1008.5, target 996", ctx).join("; "), /stop 1008\.5 is on the wrong side of the entry 1002\.4 for a long/);
  assert.match(G.textPlanProblems("Short below 996, stop 991", ctx).join("; "), /wrong side/);
  for (const good of ["Short below 996, stop 1002.4, target 985", "For the short term, above 1012: stop 1002.4, target 1030", "Buy above 1012, stop 1002.4; sell half at 1030", "Don't buy here; short below 996 with a stop at 1002.4", "Buy to cover at 985, stop 996"]) assert.deepEqual(G.textPlanProblems(good, ctx), [], good);
});

test("an answer about several stocks: each line is held to its own stock's price, and only the line that failed goes", () => {
  const many = { ...G.contextOf({ a: { last: 815, low: 806, high: 822 }, b: { last: 1450, low: 1430, high: 1470 } }), band: null };
  const how = { many: true, lasts: { SBIN: 815, INFY: 1450 } };
  assert.deepEqual(G.textPlanProblems("SBIN: above 815, stop 806, target 822\nINFY: above 1450, stop 1430, target 1470", many, how), []);
  assert.deepEqual(G.textPlanProblems("INFY above 1450, stop 1430; SBIN above 815, target 822", many, how), [], "two stocks in one line are not read as one plan");
  assert.match(G.textPlanProblems("Buy SBIN at 1450, stop 1430", many, how).join("; "), /1450 is outside the range/);
  const text = "- SBIN: above 815, stop 806\n- INFY: above 1450, stop 1210";
  assert.equal(G.withoutPlanLines(text, (l) => G.textPlanProblems(l, many, how).length > 0).text, `- SBIN: above 815, stop 806\n\n${G.PLAN_NOTE}`);
});

test("a promise of profit is taken out; a sentence that denies one stays", () => {
  assert.equal(G.withoutPromises("SBIN is above VWAP. This is a guaranteed profit. Watch 1012."), "SBIN is above VWAP. Watch 1012.\n\nNo trade is certain; a promise of profit was taken out of this answer.");
  assert.equal(G.withoutPromises("A sure shot trade.", false), "");
  assert.equal(G.withoutPromises("You cannot lose here.", false), "");
  for (const ok of ["Nothing is guaranteed.", "Koi guarantee nahi hai.", "The risk-free rate is 6.5%.", "No trade is risk-free.", "A stop is not a guaranteed price."]) assert.equal(G.withoutPromises(ok), ok);
});
