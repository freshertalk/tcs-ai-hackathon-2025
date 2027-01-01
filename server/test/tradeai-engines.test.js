"use strict";
// TradeAI with the engines the rest of DrishtiAI shows (5 Dec 2026): the desk verdict (call card + consensus + level map +
// range lines, no model), the new instant answers (Stocks of the Day, the Ten at 8 AM, the calendar), the agent's new readers,
// the call card seeded for every stock a question names, and private chats that are never listed.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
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
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);

const { classify, instantAnswer } = require("../ai/route");
const { deskVerdict, agreement } = require("../ai/verdict");
const { AiService } = require("../ai/service");

const CARD = {
  card: {
    symbol: "SBIN",
    available: true,
    price: 806,
    horizons: [
      { id: "intraday", h: 0, name: "Rest of today", direction: "up", probability: 0.58, range68: { low: 800, high: 812 }, entry: { low: 804.5, high: 806 }, stop: 799.5, targets: [{ price: 812.5, rr: 1 }, { price: 819, rr: 2 }], tradeable: true, tradeNote: "A target pays 2 times the risk.", setup: "Opening-range breakout", proven: true, verdict: "passes the bench" },
      { id: "next", h: 1, name: "Next session", direction: null, probability: null, range68: { low: 795, high: 818 }, entry: null, stop: null, targets: [], tradeable: false, tradeNote: "No clear lean.", proven: false, verdict: "not measured yet" },
      { id: "week", h: 5, name: "Week", direction: "up", probability: 0.6, range68: { low: 790, high: 830 }, entry: { low: 798, high: 806 }, stop: 781, targets: [{ price: 830, rr: 1.4 }, { price: 845, rr: 2.2 }], tradeable: true, proven: false, verdict: "no better than a random walk" },
    ],
    trend: { available: false },
    levels: { available: true, forSession: "today", price: 806, resistances: [{ price: 812, names: ["Day high", "R1"], awayPct: 0.74, proven: true, holdPct: 61, tests: 140 }], supports: [{ price: 803.2, names: ["VWAP"], awayPct: -0.35, proven: false, holdPct: null, tests: 0 }, { price: 799, names: ["Prev low"], awayPct: -0.87, proven: true, holdPct: 58, tests: 90 }] },
    range: { available: true, forSession: "today", fromWhat: "today's open", high: { half: 809, p68: 814, p90: 820 }, low: { half: 801, p68: 797, p90: 791 }, proven: false },
  },
  live: { rows: [{ h: 1, scored: 12, leaning: 10, hitPct: 60 }, { h: 5, scored: 0 }, { h: 21, scored: 0 }] },
};
const FC = { symbol: "SBIN", horizons: [{ key: "5", minutesAhead: 5, price: 806.9, low: 805.2, high: 808.4, pUp: 0.61, tier: "clear", leads: "forecaster", record: { checks: 0 } }, { key: "15", minutesAhead: 15, price: 808.5, low: 804.9, high: 811.6, pUp: 0.64, tier: "clear", leads: "blend", record: { checks: 40, blend: { dirAcc: 0.57 } } }], firstUp: { price: 810, p15: 0.42 }, firstDown: { price: 803.2, p15: 0.3 } };

test("the router: forecast, target and stop questions about a stock get the desk verdict at once; a judgement still goes to the model", () => {
  const c = (/** @type {string} */ q, /** @type {any} */ symbols = []) => classify(q, { symbols });
  assert.deepEqual([c("forecast SBIN today", ["SBIN"]).tier, c("forecast SBIN today", ["SBIN"]).intent], ["instant", "forecast"]);
  assert.equal(c("target and stop loss for TCS", ["TCS"]).intent, "forecast");
  assert.equal(c("where will INFY go today?", ["INFY"]).tier, "instant");
  assert.equal(c("why will SBIN fall? forecast it", ["SBIN"]).tier, "advice", "why… asks for a judgement");
  assert.equal(c("forecast?").intent, null, "a forecast of what? no symbol, no verdict");
  assert.equal(c("Research SBIN in depth — where will it be in the next 15 minutes?", ["SBIN"]).tier, "deep", "depth still thinks longer");
  assert.deepEqual([c("stocks of the day").tier, c("stocks of the day").intent], ["instant", "daypicks"]);
  assert.equal(c("what should I trade today?").intent, "daypicks");
  assert.equal(c("show the ten at 8 am list").intent, "ten");
  assert.equal(c("is the market open tomorrow?").intent, "session");
  assert.equal(c("when is the next trading day?").intent, "session");
  // the old routes are unchanged
  assert.equal(c("what is the outlook for SBIN next session?", ["SBIN"]).intent, "outlook");
  assert.equal(c("support and resistance of SBIN", ["SBIN"]).intent, "levels");
  assert.equal(c("should I buy more SBIN?", ["SBIN"]).tier, "advice");
});

test("the desk verdict: calls by horizon with the bench's word, the next 15 minutes, the measured levels, the range lines — and a card for the page", () => {
  const d = { card_SBIN: CARD, forecast_SBIN: FC, stock_SBIN: { quote: { last: 806, changePct: 0.7 }, verdict: { stance: "Bullish" } } };
  const v = must(deskVerdict("SBIN", d));
  assert.match(v.answer, /\*\*SBIN ₹806\.00 \(\+0\.70%\): the desk's engines lean \*\*up\*\*/);
  assert.match(v.answer, /\| Rest of today \| ▲ up 58% \| ₹800\.00 – ₹812\.00 \| ₹804\.50 – ₹806\.00 · ₹799\.50 · ₹812\.50 \/ ₹819\.00 \| ✓ proven \|/);
  assert.match(v.answer, /\| Week \| ▲ up 60% .* \| no better than a random walk \|/, "an unproven call says so");
  assert.match(v.answer, /\| Next session \| ◆ no clear lean \|/);
  assert.match(v.answer, /\*\*15 min:\*\* ₹808\.50 \(band ₹804\.90 – ₹811\.60\), chance of a rise 64%/);
  assert.match(v.answer, /\| ▲ Day high · R1 \| ₹812\.00 \| \+0\.74% \| 61% of 140 \|/);
  assert.match(v.answer, /\| ▼ VWAP \| ₹803\.20 \| −?-?0\.35% \| not proven \|/);
  assert.match(v.answer, /\| \*\*Price now\*\* \| \*\*₹806\.00\*\* \|/);
  assert.match(v.answer, /high ₹814\.00 \(68%\)/);
  assert.match(v.answer, /no AI model/);
  assert.equal(v.forecast.lean, "up");
  assert.equal(v.desk.symbol, "SBIN");
  assert.deepEqual(v.desk.ladder.map((l) => l.price), [812, 803.2, 799]);
  assert.equal(v.desk.horizons[0].proven, true);
  assert.equal(v.desk.next[1].price, 808.5);
  assert.ok(v.confidence === "medium" || v.confidence === "low");
  assert.equal(deskVerdict("SBIN", {}), null, "nothing read: no verdict (the model answers instead)");
  // through the router: "levels" uses the measured map when the card is there, the old ladder otherwise
  assert.match(must(instantAnswer("levels", d, { symbol: "SBIN" })).answer, /Held when tested/);
  assert.match(must(instantAnswer("levels", { stock_SBIN: { quote: { last: 812 }, levels: [{ name: "R1", price: 818, awayPct: 0.74 }] } }, { symbol: "SBIN" })).answer, /\| R1 ▲ \| ₹818\.00/);
});

test("agreement counts only the engines that lean, never more", () => {
  const a = agreement(/** @type {any} */ ({ card: CARD.card, fc: FC, st: { verdict: { stance: "Bearish" } }, play: null, morning: null }));
  assert.deepEqual([a.up, a.down, a.of], [2, 1, 3]);
  assert.equal(a.lean, "up");
  const b = agreement(/** @type {any} */ ({ card: null, fc: null, st: null, play: null, morning: null }));
  assert.equal(b.lean, "none");
});

test("Stocks of the Day, the Ten at 8 AM and the calendar are answered at once from the desk's own lists", () => {
  const dp = must(instantAnswer("daypicks", { daypicks: { phase: "Open", asOf: "2026-12-04T05:00:00.000Z", picks: [{ symbol: "TATASTEEL", side: "long", score: 82, chancePct: 61, changePct: 1.4, entry: 151.2, stop: 149.8, target: 154, reasons: ["Long build-up", "Above VWAP"] }], callsToday: [{ symbol: "TATASTEEL", side: "long", at: "10:05", result: "target", netR: 1.6 }], record: { forecast15RightPct: 58 }, modelProven: false } }));
  assert.match(dp.answer, /\| 1 \| \*\*TATASTEEL\*\* \+1\.40% \| ▲ long \| 82 · 61% \| ₹151\.20 · ₹149\.80 · ₹154\.00 \| Long build-up; Above VWAP \|/);
  assert.match(dp.answer, /TATASTEEL long 10:05 → target \(\+1\.6R\)/);
  assert.match(must(instantAnswer("daypicks", { daypicks: { phase: "Before the open", picks: [], watchBeforeOpen: ["SBIN", "INFY"] } })).answer, /no list for this session yet.*SBIN, INFY/);
  const ten = must(instantAnswer("ten", { ten: { session: "2026-12-07", forToday: false, picks: [{ rank: 1, symbol: "ADANIENT", sector: "Metals", expRangePct: 3.1, usualRangePct: 2.2, lean: "up", leanProven: false, upAbove: 2410, downBelow: 2350, expOpen: 2380 }], record: null } }));
  assert.match(ten.answer, /\| 1 \| \*\*ADANIENT\*\* · Metals \| 3\.10% \(usual 2\.20%\) \| up \| ₹2,410\.00 · ₹2,350\.00 \| ₹2,380\.00 \|/);
  assert.match(must(instantAnswer("ten", { ten: { session: "2026-12-07", picks: [], why: "Published at 8:00 AM." } })).answer, /no list for 2026-12-07 yet/);
  const { nextSession } = require("../market/next-session");
  const s = must(instantAnswer("session", { session: nextSession({ now: Date.parse("2026-12-05T06:00:00Z") }) }));
  assert.match(s.answer, /Next trading day: Monday, 7 December 2026\*\* \(in 2 days\)/);
  assert.equal(instantAnswer("session", {}), null);
});

function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-tai-eng-"));
  const market = {
    mode: () => "kite",
    now: () => Date.now(),
    watchlist: () => ["SBIN"],
    instruments: async () => [{ symbol: "SBIN" }, { symbol: "INFY" }],
    async verdict() {
      return { available: true, last: 806, stance: "Bullish", summary: "Bullish.", frames: [], day: { available: true, state: "long", headline: "LONG", score: 52, movement: { vwap: 803.2, rsi5: 61 } }, ladder: [{ label: "VWAP", price: 803.2 }], movement: { atr: 14 } };
    },
    async analysis() {
      return { enoughData: true, score: { value: 48, label: "Bullish" }, indicators: { rsi14: 63 }, patterns: [], setups: [], bearish: [], levels: {} };
    },
    /**
     * @param {any} s
     */
    async quotes(s) {
      return { quotes: Object.fromEntries(s.map((/** @type {any} */ x) => [x, { last: 806, changePct: 0.7 }])) };
    },
    async context() {
      return { available: true, tide: { score: 30, label: "Rising", summary: "Rising tide" }, sectors: [] };
    },
    alerts: () => ({ alerts: [] }),
  };
  const store = { data: { settings: {} }, /**
     * @param {any} fn
     */
 update(/** @type {any} */ fn) { fn(this.data); } };
  const ai = new AiService(/** @type {any} */ ({ dir, store: store, secrets: { encrypt: (/** @type {any} */ x) => x, decrypt: (/** @type {any} */ x) => x }, market: market, fetchImpl: async () => new Response("{}", { status: 404 }), now: () => Date.now(), log: { log() {} } }));
  ai.ensemble.outlook = async () => /** @type {any} */ (({ available: true, lean: "up", score: 30, scenarios: [] }));
  /**
   * @type {string[]}
   */
  const read = [];
  ai.tradeai.desk = {
    callcard: async (s) => (read.push(`card ${s}`), CARD),
    autopilot: async (/** @type {any} */ s) => (read.push(`playbook ${s}`), { available: true, symbol: s, lean: { call: "long-bias", score: 30 }, scenarios: [{ id: "break-up", label: "Break above 812", kind: "entry", side: "long", plan: { entry: 812.2, stop: 806, targets: [818, 824] }, status: { state: "armed" } }] }),
    morning: async (/** @type {any} */ s) => (read.push(`morning ${s}`), { morning: { available: false, reason: "The morning call covers 9:00 – 9:45 AM" }, open: null }),
    daypicks: () => (read.push("daypicks"), { phase: "Open", picks: [{ symbol: "SBIN", side: "long", score: 70, entry: 806, stop: 801, target: 815, reasons: ["Above VWAP"] }], callsToday: [], record: {} }),
    ten: () => ({ session: "2026-12-07", picks: [] }),
    session: () => null,
  };
  ai.deskConsensus = async () => FC;
  return { ai, read };
}

test("TradeAI: a forecast question is answered at once from the engines (no model), with the card for the page; the agent offers the new readers", async () => {
  const { ai, read } = boot();
  const r = await ai.tradeai.answer("forecast SBIN today", { owner: false });
  assert.equal(must(r.meta).tier, "instant");
  assert.equal(must(r.meta).intent, "forecast");
  assert.deepEqual(must(r.meta).models, []);
  assert.ok(read.includes("card SBIN") && read.includes("playbook SBIN") && read.includes("morning SBIN"));
  assert.match(r.answer, /Calls by horizon/);
  assert.match(r.answer, /Playbook scenarios/);
  assert.match(r.answer, /Break above 812/);
  assert.equal(must(r.desk).symbol, "SBIN");
  const sod = await ai.tradeai.answer("stocks of the day", { owner: false });
  assert.equal(must(sod.meta).tier, "instant");
  assert.match(sod.answer, /\*\*SBIN\*\*/);
  const ids = ai.tradeai.agent.catalogue({ owner: true }).map((x) => x.id);
  for (const id of ["callcard", "morning", "autopilot", "daypicks", "ten", "session"]) assert.ok(ids.includes(id), id);
});

test("the call card is seeded for every stock a question names before any model is asked", async () => {
  const { ai, read } = boot();
  const plan = { symbols: ["SBIN", "INFY"], named: ["SBIN", "INFY"], tools: [], positions: [] };
  const data = harness({});
  /**
   * @type {string | string[]}
   */
  const used = [];
  await ai.tradeai.agent.seed(plan, /** @type {any} */ (data), used, { owner: false, onStep() {} });
  assert.ok(data.card_SBIN && data.card_INFY && data.autopilot_SBIN);
  assert.ok(read.includes("card INFY"));
  assert.ok(used.includes("call card SBIN"));
});

test("a private chat is answered and kept for its own thread, but never listed", async () => {
  const { ai } = boot();
  const a = await ai.tradeai.start({ text: "stocks of the day", owner: "o@example.com", temp: true });
  const b = await ai.tradeai.start({ text: "forecast SBIN today", owner: "o@example.com" });
  for (let i = 0; i < 50 && (!ai.tradeai.job(a.job.id).finishedAt || !ai.tradeai.job(b.job.id).finishedAt); i += 1) await new Promise((r) => setTimeout(r, 20));
  const list = (await ai.tradeai.list("o@example.com")).convs.map((/** @type {any} */ c) => c.id);
  assert.ok(list.includes(b.conv));
  assert.ok(!list.includes(a.conv), "the private chat is not in the list");
  const got = await ai.tradeai.get(a.conv, "o@example.com");
  assert.equal(got.temp, true);
  assert.equal(got.messages.length, 2);
  // the Desk cards panel: the forecast's card is kept, from the saved chat only
  const cards = (await ai.tradeai.cards("o@example.com")).cards;
  assert.deepEqual(cards.map((c) => [c.symbol, c.conv]), [["SBIN", b.conv]]);
  assert.equal(cards[0].lean, "up");
});
