"use strict";
// The Research page's one-stock view (server/stock-research.js): event days, your record, the AI's reading. Made-up data only.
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
const { StockResearch, stockEvents, phaseOf } = require("../stock-research");
const { stockHistory } = require("../analysis/retro-days");

const row = (/** @type {string} */ date, /** @type {number} */ n, /** @type {string} */ symbol, /** @type {any} */ o) => ({ id: `${date}:${n}`, date, symbol, side: "long", qty: 10, entryAt: Date.parse(`${date}T04:00:00Z`) + n, exitAt: Date.parse(`${date}T05:00:00Z`) + n, entryClock: "09:30", exitClock: "10:30", net: o.net, pnl: o.net, peakPnl: o.peak, peakClock: "10:05", outcome: o.outcome, flags: o.flags || [] });
const ROWS = [
  row("2026-11-02", 1, "ALPHA", { net: -200, peak: 400, outcome: "winner-to-loser" }),
  row("2026-11-03", 1, "BETA", { net: -100, peak: 300, outcome: "winner-to-loser" }),
  row("2026-11-05", 1, "ALPHA", { net: -300, peak: 500, outcome: "winner-to-loser", flags: ["revenge"] }),
  row("2026-11-06", 1, "ALPHA", { net: 800, peak: 900, outcome: "near-best" }),
];

test("a stock's events: its own results and the expiries in the next 30 days; another stock's results are not its", () => {
  const ev = stockEvents({ symbol: "ALPHA", today: "2026-11-28", expiries: [{ date: "2026-12-01", kind: "weekly", exchange: "NSE" }, { date: "2026-12-29", kind: "monthly", exchange: "NSE" }, { date: "2027-02-01", kind: "monthly", exchange: "NSE" }], custom: [{ date: "2026-12-05", kind: "results", title: "Results", symbols: ["ALPHA"] }, { date: "2026-12-06", kind: "results", title: "Results", symbols: ["BETA"] }, { date: "2026-12-04", kind: "rbi", title: "RBI policy", symbols: [] }] });
  assert.deepEqual(ev.map((e) => [e.date, e.kind, e.daysAway]), [["2026-12-01", "weekly", 3], ["2026-12-04", "yours", 6], ["2026-12-05", "results", 7]], "29 Dec is 31 days away: outside the window");
  assert.deepEqual([phaseOf(Date.parse("2026-11-28T03:00:00Z")), phaseOf(Date.parse("2026-11-28T05:00:00Z")), phaseOf(Date.parse("2026-11-28T11:00:00Z"))], ["pre", "open", "post"]);
});

test("your record on a stock: each habit says which time it is over your whole record", () => {
  const h = stockHistory({ rows: /** @type {any} */ (ROWS), symbol: "ALPHA" });
  assert.deepEqual([h.totals.trades, h.totals.wins, h.totals.net], [3, 1, 300]);
  const w2l = must(must(h.trades.find((t) => t.date === "2026-11-05")).habits.find((x) => x.title === "Winner turned loser"));
  assert.equal(w2l.nth, 3, "the BETA trade counts too: it is the 3rd time in the whole record");
  assert.deepEqual(h.habits.find((x) => x.title === "Winner turned loser"), { id: "o:winner-to-loser", title: "Winner turned loser", onThisStock: 2, ever: 3 });
});

test("the free reading starts by itself once per stock and phase; a press can choose a paid model", async () => {
  const store = new Map();
  const docs = { read: (/** @type {any} */ k, /** @type {any} */ d) => (store.has(k) ? JSON.parse(store.get(k)) : d), write: (/** @type {any} */ k, /** @type {any} */ v) => store.set(k, JSON.stringify(v)) };
  /**
   * @type {any}
   */
  const asked = [];
  const ai = {
    _provider: () => "nvidia",
    _key: (/** @type {string} */ pid) => (pid === "nvidia" || pid === "anthropic" ? "k" : ""),
    modelsFor: (/** @type {any} */ pid) => [{ id: `${pid}-a`, name: "A" }],
    _modelOf: (/** @type {any} */ pid) => `${pid}-a`,
    validModel: (/** @type {string} */ pid, /** @type {any} */ id) => String(id).startsWith(pid),
    _settings: () => ({}),
    engine: { client: (/** @type {any} */ cfg) => ({ ask: async () => (asked.push(cfg.providerId), { data: { summary: `by ${cfg.providerId}` }, model: cfg.model }) }) },
  };
  const sr = new StockResearch({ docs: /** @type {any} */ (docs), ai: /** @type {any} */ (ai), dossier: async (s) => ({ symbol: s, quote: { last: 100 } }), events: () => ({ expiries: [], custom: [] }), history: (s) => stockHistory({ rows: /** @type {any} */ (ROWS), symbol: s }), now: () => Date.parse("2026-11-28T05:00:00Z") });
  const v1 = sr.view("ALPHA", { isOwner: true });
  assert.equal(v1.ai.running, true);
  assert.equal(/** @type {{ totals: { trades: number } }} */ (v1.history).totals.trades, 3);
  assert.equal(sr.view("ALPHA", { isOwner: false }).history, null, "someone else's view carries no record");
  await new Promise((r) => setTimeout(r, 10));
  const v2 = sr.view("ALPHA");
  assert.deepEqual([must(v2.ai.review).summary, v2.ai.by.free, v2.ai.current], ["by nvidia", true, true]);
  assert.deepEqual(asked, ["nvidia"], "not asked twice in the same phase");
  // a paid company is the superadmin's choice alone
  await assert.rejects(sr.analyse("ALPHA", { provider: "anthropic", model: "anthropic-a" }), (/** @type {any} */ e) => e.status === 403 && /superadmin/.test(e.message));
  assert.deepEqual(asked, ["nvidia"], "nothing went to the paid company");
  assert.deepEqual(sr.view("ALPHA").ai.choices.companies.map((c) => c.free), [true]);
  const paid = await sr.analyse("ALPHA", { provider: "anthropic", model: "anthropic-a", isOwner: true });
  assert.deepEqual([paid.by.company, paid.by.free], ["Anthropic", false]);
});
