"use strict";
// /vdesk's market briefing (server/home-brief.js): what the AI reads, and the review kept per phase. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { homeBrief } = require("../home-brief");
const { PageReview } = require("../page-review");
const { surely } = require("./helpers/surely");

const CONTEXT = { available: true, session: { open: true }, tide: { score: 40, label: "Rising" }, nifty: { last: 25100 }, vix: { last: 13 }, sectors: [{ name: "IT", changePct: 1.2 }, { name: "Auto", changePct: -0.4 }], items: [{ name: "GIFT Nifty", group: "world", available: true, changePct: 0.3 }, { name: "Nifty 50", group: "india", available: true, changePct: 0.5 }], notes: ["A made-up note."] };
const BOARD = { live: true, breadth: { advances: 2, declines: 1 }, rows: [{ symbol: "ALPHA", changePct: 3.1, rsi: 74, vsVwapPct: 0.4 }, { symbol: "BETA", changePct: -2, rsi: 28, vsVwapPct: -1 }, { symbol: "GAMMA", changePct: 0.5, rsi: 55, vsVwapPct: 0.1 }] };
const market = (over = {}) => ({ mode: () => "kite", context: async () => CONTEXT, screenerBoard: async () => BOARD, ...over });
const daypicks = { brief: () => ({ picks: [{ symbol: "DELTA", side: "long" }], watchBeforeOpen: [] }), stage: () => "list" };

test("the briefing reads the market, the picks and the news; what cannot be read is named, never guessed", async () => {
  const out = await homeBrief(/** @type {any} */ ({ market: market(), daypicks, social: { digest: () => ({ items: 3, mood: { label: "Positive" }, radar: [{ symbol: "ALPHA", mentions: 2, tone: "bullish" }], events: [] }) }, setup: { brief: () => { throw new Error("not yet"); } }, expiries: () => ({ exchanges: [{ id: "NSE", next: { date: "2026-03-17", daysLeft: 3, kind: "weekly" } }] }) }));
  assert.deepEqual(out.symbols.slice(0, 2), ["DELTA", "ALPHA"]);
  assert.equal(surely(out.figures.nifty500).advances, 2);
  assert.deepEqual([surely(out.figures.nifty500).overbought, surely(out.figures.nifty500).oversold, surely(out.figures.nifty500).aboveVwap], [1, 1, 2]);
  assert.match(surely(surely(out.figures.nifty500).gainers)[0], /^ALPHA \+3\.1% RSI 74/);
  assert.deepEqual(out.figures.world, ["GIFT Nifty +0.3%"]);
  assert.deepEqual(out.figures.notRead, ["the morning setup"]);
  assert.equal(JSON.stringify(out.figures).includes("symbols"), false);
});

test("without the market itself there is no briefing", async () => {
  await assert.rejects(homeBrief(/** @type {any} */ ({ market: market({ context: async () => ({ available: false }), screenerBoard: async () => { throw new Error("not connected"); } }) })), (/** @type {Error & { code?: string }} */ e) => e.code === "not_ready" && /Zerodha/.test(e.message));
});

test("the free briefing starts by itself once per phase, and again once Zerodha connects", async () => {
  const store = new Map();
  const docs = { read: (/** @type {any} */ k, /** @type {any} */ d) => (store.has(k) ? JSON.parse(store.get(k)) : d), write: (/** @type {any} */ k, /** @type {any} */ v) => store.set(k, JSON.stringify(v)) };
  /**
   * @type {any[][]}
   */
  const asked = [];
  const ai = { _provider: () => "nvidia", _key: (/** @type {string} */ pid) => (pid === "nvidia" ? "k" : ""), modelsFor: () => [{ id: "nvidia-a" }], _modelOf: () => "nvidia-a", validModel: () => true, _settings: () => ({}), engine: { client: (/** @type {{ model: any; }} */ cfg, /** @type {{ feature: any; }} */ meta) => ({ ask: async (/** @type {{ user: any; }} */ req) => (asked.push([meta.feature, req.user]), { data: { summary: "brief" }, model: cfg.model }) }) } };
  let mode = "off";
  const m = market({ mode: () => mode });
  const pr = new PageReview(/** @type {any} */ ({ docs, ai, market: m, daypicks, home: () => (mode === "kite" ? homeBrief(/** @type {any} */ ({ market: m, daypicks })) : homeBrief(/** @type {any} */ ({ market: market({ context: async () => null, screenerBoard: async () => null }) }))), now: () => Date.parse("2026-03-10T05:00:00Z") }));
  await pr.view("home");
  await new Promise((r) => setTimeout(r, 10));
  assert.match((await pr.view("home")).ai.error, /log in to Zerodha/);
  assert.equal(asked.length, 0);
  mode = "kite";
  await pr.view("home");
  await new Promise((r) => setTimeout(r, 10));
  const v = await pr.view("home");
  assert.equal(surely(v.ai.review).summary, "brief");
  assert.equal(asked.length, 1);
  assert.equal(asked[0][0], "review-home");
  assert.match(asked[0][1], /DELTA/);
});
