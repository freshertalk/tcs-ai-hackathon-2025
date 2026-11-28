"use strict";
// The Advisor's and the Screener's AI review and your record on their stocks (server/page-review.js). Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { PageReview } = require("../page-review");
const { recordsBySymbol } = require("../analysis/retro-days");

const row = (date, n, symbol, o) => ({ id: `${date}:${n}`, date, symbol, side: "long", qty: 10, entryAt: Date.parse(`${date}T04:00:00Z`) + n, exitAt: Date.parse(`${date}T05:00:00Z`) + n, net: o.net, pnl: o.net, peakPnl: o.peak, outcome: o.outcome, flags: o.flags || [] });
const ROWS = [
  row("2026-11-02", 1, "ALPHA", { net: -200, peak: 400, outcome: "winner-to-loser" }),
  row("2026-11-03", 1, "BETA", { net: -100, peak: 300, outcome: "winner-to-loser" }),
  row("2026-11-05", 1, "ALPHA", { net: 500, peak: 600, outcome: "near-best" }),
];

test("your record by stock: trades, wins, net and each habit with its count on the stock and in the whole record", () => {
  const r = recordsBySymbol({ rows: ROWS, symbols: ["ALPHA", "GAMMA"] });
  assert.deepEqual(Object.keys(r), ["ALPHA"]);
  assert.deepEqual([r.ALPHA.trades, r.ALPHA.wins, r.ALPHA.net, r.ALPHA.repeats], [2, 1, 300, 0]);
  assert.deepEqual(recordsBySymbol({ rows: ROWS }).BETA.habits, [{ id: "o:winner-to-loser", title: "Winner turned loser", onThisStock: 1, ever: 2 }]);
  assert.equal(recordsBySymbol({ rows: ROWS }).BETA.repeats, 1);
});

test("each page's free review starts by itself once per page, index and phase; a press can choose a paid model; the record is the owner's", async () => {
  const store = new Map();
  const docs = { read: (k, d) => (store.has(k) ? JSON.parse(store.get(k)) : d), write: (k, v) => store.set(k, JSON.stringify(v)) };
  const asked = [];
  const ai = {
    _key: (pid) => (pid === "nvidia" || pid === "openai" ? "k" : ""),
    modelsFor: (pid) => [{ id: `${pid}-a`, name: "A" }],
    _modelOf: (pid) => `${pid}-a`,
    validModel: (pid, id) => String(id).startsWith(pid),
    _settings: () => ({}),
    engine: { client: (cfg, meta) => ({ ask: async (req) => (asked.push([cfg.providerId, meta.feature, req.user.length]), { data: { summary: `${meta.feature} by ${cfg.providerId}` }, model: cfg.model }) }) },
  };
  const market = {
    edgeBoard: async () => ({ rows: [{ symbol: "ALPHA", available: true, best: { grade: "A", kind: "day", side: "long", winPct: 70, n: 50 } }] }),
    screenerBoard: async ({ index }) => ({ index: { name: index }, breadth: { advances: 1, declines: 0 }, rows: [{ symbol: "ALPHA", changePct: 2, rsi: 70 }] }),
  };
  const pr = new PageReview({ docs, ai, market, records: (s) => recordsBySymbol({ rows: ROWS, symbols: s }), now: () => Date.parse("2026-11-28T05:00:00Z") });
  const a1 = await pr.view("advisor", { isOwner: true, symbols: ["ALPHA"] });
  assert.equal(a1.ai.running, true);
  assert.equal(a1.records.ALPHA.trades, 2);
  assert.equal((await pr.view("advisor", { isOwner: false })).records, null);
  await pr.view("screener", { index: "niftybank" });
  await new Promise((r) => setTimeout(r, 10));
  const a2 = await pr.view("advisor");
  assert.deepEqual([a2.ai.review.summary, a2.ai.by.free, a2.ai.current], ["review-advisor by nvidia", true, true]);
  assert.equal((await pr.view("screener", { index: "niftybank" })).ai.review.summary, "review-screener by nvidia");
  assert.equal((await pr.view("screener", { index: "nifty50" })).ai.review, null, "another index has its own review");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(asked.filter((x) => x[1] === "review-advisor").length, 1, "not asked twice in one phase");
  const paid = await pr.analyse("screener", { index: "niftybank", provider: "openai", model: "openai-a" });
  assert.deepEqual([paid.by.company, paid.by.free], ["OpenAI", false]);
  await assert.rejects(pr.view("nope"), /no review/);
});
