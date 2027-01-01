"use strict";
// The Advisor's and the Screener's AI review and your record on their stocks (server/page-review.js). Made-up data only.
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
const { PageReview } = require("../page-review");
const { recordsBySymbol } = require("../analysis/retro-days");

const row = (/** @type {string} */ date, /** @type {number} */ n, /** @type {string} */ symbol, /** @type {any} */ o) => ({ id: `${date}:${n}`, date, symbol, side: "long", qty: 10, entryAt: Date.parse(`${date}T04:00:00Z`) + n, exitAt: Date.parse(`${date}T05:00:00Z`) + n, net: o.net, pnl: o.net, peakPnl: o.peak, outcome: o.outcome, flags: o.flags || [] });
const ROWS = [
  row("2026-11-02", 1, "ALPHA", { net: -200, peak: 400, outcome: "winner-to-loser" }),
  row("2026-11-03", 1, "BETA", { net: -100, peak: 300, outcome: "winner-to-loser" }),
  row("2026-11-05", 1, "ALPHA", { net: 500, peak: 600, outcome: "near-best" }),
];

test("your record by stock: trades, wins, net and each habit with its count on the stock and in the whole record", () => {
  const r = recordsBySymbol({ rows: /** @type {any} */ (ROWS), symbols: ["ALPHA", "GAMMA"] });
  assert.deepEqual(Object.keys(r), ["ALPHA"]);
  assert.deepEqual([r.ALPHA.trades, r.ALPHA.wins, r.ALPHA.net, r.ALPHA.repeats], [2, 1, 300, 0]);
  assert.deepEqual(recordsBySymbol({ rows: /** @type {any} */ (ROWS) }).BETA.habits, [{ id: "o:winner-to-loser", title: "Winner turned loser", onThisStock: 1, ever: 2 }]);
  assert.equal(recordsBySymbol({ rows: /** @type {any} */ (ROWS) }).BETA.repeats, 1);
});

test("each page's free review starts by itself once per page, index and phase; a press can choose a paid model; the record is the owner's", async () => {
  const store = new Map();
  const docs = { read: (/** @type {any} */ k, /** @type {any} */ d) => (store.has(k) ? JSON.parse(store.get(k)) : d), write: (/** @type {any} */ k, /** @type {any} */ v) => store.set(k, JSON.stringify(v)) };
  /**
   * @type {any}
   */
  const asked = [];
  const ai = {
    _provider: () => "nvidia",
    _key: (/** @type {string} */ pid) => (pid === "nvidia" || pid === "openai" ? "k" : ""),
    modelsFor: (/** @type {any} */ pid) => [{ id: `${pid}-a`, name: "A" }],
    _modelOf: (/** @type {any} */ pid) => `${pid}-a`,
    validModel: (/** @type {string} */ pid, /** @type {any} */ id) => String(id).startsWith(pid),
    _settings: () => ({}),
    engine: { client: (/** @type {any} */ cfg, /** @type {any} */ meta) => ({ ask: async (/** @type {any} */ req) => (asked.push([cfg.providerId, meta.feature, req.user.length]), { data: { summary: `${meta.feature} by ${cfg.providerId}` }, model: cfg.model }) }) },
  };
  const market = {
    edgeBoard: async () => ({ rows: [{ symbol: "ALPHA", available: true, best: { grade: "A", kind: "day", side: "long", winPct: 70, n: 50 } }] }),
    screenerBoard: async (/** @type {any} */ { index }) => ({ index: { name: index }, breadth: { advances: 1, declines: 0 }, rows: [{ symbol: "ALPHA", changePct: 2, rsi: 70 }] }),
  };
  const pr = new PageReview({ docs: /** @type {any} */ (docs), ai: /** @type {any} */ (ai), market: /** @type {any} */ (market), records: (s) => recordsBySymbol({ rows: /** @type {any} */ (ROWS), symbols: /** @type {any} */ (s) }), now: () => Date.parse("2026-11-28T05:00:00Z") });
  const a1 = await pr.view("advisor", { isOwner: true, symbols: ["ALPHA"] });
  assert.equal(a1.ai.running, true);
  assert.equal(/** @type {{ ALPHA: { trades: number } }} */ (must(a1.records)).ALPHA.trades, 2);
  assert.equal((await pr.view("advisor", { isOwner: false })).records, null);
  await pr.view("screener", { index: "niftybank" });
  await new Promise((r) => setTimeout(r, 10));
  const a2 = await pr.view("advisor");
  assert.deepEqual([must(a2.ai.review).summary, a2.ai.by.free, a2.ai.current], ["review-advisor by nvidia", true, true]);
  assert.equal(must((await pr.view("screener", { index: "niftybank" })).ai.review).summary, "review-screener by nvidia");
  assert.equal((await pr.view("screener", { index: "nifty50" })).ai.review, null, "another index has its own review");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(asked.filter((/** @type {any} */ x) => x[1] === "review-advisor").length, 1, "not asked twice in one phase");
  // a paid company is the superadmin's choice alone: a member is refused, sees only the free one, and may still ask the free one
  await assert.rejects(pr.analyse("screener", { index: "niftybank", provider: "openai", model: "openai-a" }), (/** @type {any} */ e) => e.status === 403 && /superadmin/.test(e.message));
  assert.ok(!asked.some((/** @type {any} */ x) => x[0] === "openai"), "nothing went to the paid company");
  assert.deepEqual((await pr.view("advisor")).ai.choices.companies.map((c) => c.free), [true]);
  assert.ok((await pr.view("advisor", { isOwner: true })).ai.choices.companies.some((c) => !c.free));
  assert.equal((await pr.analyse("screener", { index: "niftybank", provider: "nvidia" })).by.free, true);
  const paid = await pr.analyse("screener", { index: "niftybank", provider: "openai", model: "openai-a", isOwner: true });
  assert.deepEqual([paid.by.company, paid.by.free], ["OpenAI", false]);
  await assert.rejects(pr.view("nope"), /no review/);
});

test("Trade setup and Positions: the setup's brief and each trader's own account, each reviewed by itself and kept per person", async () => {
  const store = new Map();
  const docs = { read: (/** @type {any} */ k, /** @type {any} */ d) => (store.has(k) ? JSON.parse(store.get(k)) : d), write: (/** @type {any} */ k, /** @type {any} */ v) => store.set(k, JSON.stringify(v)) };
  /**
   * @type {any}
   */
  const seen = [];
  const ai = {
    _provider: () => "nvidia",
    _key: (/** @type {string} */ pid) => (pid === "nvidia" ? "k" : ""),
    modelsFor: (/** @type {any} */ pid) => [{ id: `${pid}-a`, name: "A" }],
    _modelOf: (/** @type {any} */ pid) => `${pid}-a`,
    validModel: (/** @type {string} */ pid, /** @type {any} */ id) => String(id).startsWith(pid),
    _settings: () => ({}),
    engine: { client: (/** @type {any} */ cfg, /** @type {any} */ meta) => ({ ask: async (/** @type {any} */ req) => (seen.push([meta.feature, req.user]), { data: { summary: meta.feature }, model: cfg.model }) }) },
  };
  const setup = { brief: () => ({ lean: { label: "Mildly up" }, buildNow: { top: { "long build-up": ["ALPHA +1.2% OI +8%"] } }, highDelivery: ["BETA 62% (1.6× avg, +0.4%)"], fnoBan: ["GAMMA"] }) };
  const trading = (/** @type {string} */ sym) => ({ summary: async () => ({ at: "2026-11-28T05:00:00Z", positions: { net: [{ symbol: sym, exchange: "NSE", product: "MIS", quantity: 10, average: 100, last: 104, pnl: 40 }] }, holdings: [], orders: [{ status: "COMPLETE" }], trades: [], funds: { equity: { net: 5000 } }, status: { enabled: false } }) });
  const pr = new PageReview({ docs: /** @type {any} */ (docs), ai: /** @type {any} */ (ai), market: /** @type {any} */ ({}), setup: /** @type {any} */ (setup), records: (s) => recordsBySymbol({ rows: /** @type {any} */ (ROWS), symbols: /** @type {any} */ (s) }), now: () => Date.parse("2026-11-28T05:00:00Z") });
  await pr.view("setup");
  // since 4 Dec 2026 (phase 8) opening Positions sends nothing: your own account goes to an AI company only on a press
  const opened = await pr.view("positions", { trading: /** @type {any} */ (trading("ALPHA")), who: "one" });
  assert.equal(opened.ai.pressOnly, true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(seen.filter((/** @type {any} */ x) => x[0] === "review-positions").length, 0, "nothing sent on opening");
  await pr.analyse("positions", { trading: /** @type {any} */ (trading("ALPHA")), who: "one" });
  await pr.analyse("positions", { trading: /** @type {any} */ (trading("BETA")), who: "two" });
  assert.equal(must((await pr.view("setup")).ai.review).summary, "review-setup");
  assert.match(seen.find((/** @type {any} */ x) => x[0] === "review-setup")[1], /GAMMA/);
  const pos = seen.filter((/** @type {any} */ x) => x[0] === "review-positions").map((/** @type {any} */ x) => x[1]);
  assert.equal(pos.length, 2, "one review per person, each on a press");
  assert.match(pos[0], /ALPHA/);
  assert.doesNotMatch(pos[0], /BETA/);
  assert.equal((await pr.view("positions", { who: "one" })).ai.current, true);
  const none = await pr.view("positions", { who: "three" });
  assert.equal(none.ai.review, null, "another person never sees someone else's review");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(none.ai.error, null, "and nothing was tried for them");
});

test("the Calendar: your results by kind of day and weekday, and a free review of the coming expiries and holidays", async () => {
  const { dayTypeStats } = require("../analysis/retro-days");
  const s = dayTypeStats({ rows: /** @type {any} */ (ROWS), expiries: [{ date: "2026-11-03", kind: "weekly" }, { date: "2026-11-05", kind: "monthly" }] });
  assert.deepEqual([s.byType.weekly.trades, s.byType.weekly.net, s.byType.monthly.winPct, s.byType.normal.trades], [1, -100, 100, 1]);
  assert.deepEqual(s.byWeekday.map((d) => d.day), ["Monday", "Tuesday", "Thursday"]);
  const store = new Map();
  const docs = { read: (/** @type {any} */ k, /** @type {any} */ d) => (store.has(k) ? JSON.parse(store.get(k)) : d), write: (/** @type {any} */ k, /** @type {any} */ v) => store.set(k, JSON.stringify(v)) };
  let read = "";
  const ai = { _provider: () => "nvidia", _key: (/** @type {string} */ pid) => (pid === "nvidia" ? "k" : ""), modelsFor: (/** @type {any} */ pid) => [{ id: `${pid}-a` }], _modelOf: (/** @type {any} */ pid) => `${pid}-a`, validModel: () => true, _settings: () => ({}), engine: { client: (/** @type {any} */ cfg, /** @type {any} */ meta) => ({ ask: async (/** @type {any} */ req) => ((read = req.user), { data: { summary: meta.feature }, model: cfg.model }) }) } };
  const calendar = () => ({ today: "2026-11-28", expiries: [{ date: "2026-12-02", kind: "weekly", exchange: "NSE", daysLeft: 4 }], holidays: [{ date: "2026-12-25", name: "Christmas" }], stats: s });
  const pr = new PageReview({ docs: /** @type {any} */ (docs), ai: /** @type {any} */ (ai), market: /** @type {any} */ ({}), calendar, now: () => Date.parse("2026-11-28T05:00:00Z") });
  const v = await pr.view("calendar", { isOwner: false });
  assert.equal(/** @type {any} */ (must(v.calendar)).expiries.length, 1);
  assert.equal(must(v.calendar).stats, null, "your results are the owner's only");
  assert.equal(/** @type {any} */ (must((await pr.view("calendar", { isOwner: true })).calendar)).stats.byType.weekly.trades, 1);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(must((await pr.view("calendar", { isOwner: true })).ai.review).summary, "review-calendar");
  assert.equal((await pr.view("calendar")).ai.review, null, "it reads your results: the owner's only");
  assert.match(read, /Christmas/);
});

test("8 Dec 2026: the Ten at 8 AM has its own free review, one per stock group; Stocks of the Day's review is per group too", async () => {
  const store = new Map();
  const docs = { read: (/** @type {any} */ k, /** @type {any} */ d) => (store.has(k) ? JSON.parse(store.get(k)) : d), write: (/** @type {any} */ k, /** @type {any} */ v) => store.set(k, JSON.stringify(v)) };
  /**
   * @type {any}
   */
  const asked = [];
  const ai = {
    _provider: () => "nvidia",
    _key: (/** @type {string} */ pid) => (pid === "nvidia" ? "k" : ""),
    modelsFor: (/** @type {any} */ pid) => [{ id: `${pid}-a`, name: "A" }],
    _modelOf: (/** @type {any} */ pid) => `${pid}-a`,
    validModel: (/** @type {string} */ pid, /** @type {any} */ id) => String(id).startsWith(pid),
    _settings: () => ({}),
    engine: { client: (/** @type {any} */ cfg, /** @type {any} */ meta) => ({ ask: async (/** @type {any} */ req) => (asked.push([meta.feature, req.user]), { data: { summary: `${meta.feature}` }, model: cfg.model }) }) },
  };
  /**
   * @type {string[]}
   */
  const tenGroups = [];
  const ten = (/** @type {string} */ group) => (tenGroups.push(group), { date: "2026-11-30", group: { id: group || "nifty100", name: group === "niftyit" ? "NIFTY IT" : "NIFTY 100" }, picks: [{ symbol: group === "niftyit" ? "TCS" : "ALPHA", rank: 1 }] });
  /**
   * @type {string[]}
   */
  const dpGroups = [];
  const daypicks = { brief: (/** @type {any} */ { group }) => (dpGroups.push(group), { phase: "open", picks: [{ symbol: "ALPHA" }], callsToday: [] }) };
  const pr = new PageReview({ docs: /** @type {any} */ (docs), ai: /** @type {any} */ (ai), market: /** @type {any} */ ({}), ten, daypicks: /** @type {any} */ (daypicks), records: (s) => recordsBySymbol({ rows: /** @type {any} */ (ROWS), symbols: /** @type {any} */ (s) }), now: () => Date.parse("2026-11-28T05:00:00Z") });
  await pr.view("ten", {});
  await pr.view("ten", { index: "niftyit" });
  await pr.view("daypicks", { index: "niftyit" });
  await new Promise((r) => setTimeout(r, 10));
  const tenAsks = asked.filter((/** @type {any} */ x) => x[0] === "review-ten");
  assert.equal(tenAsks.length, 2, "one review per group");
  assert.ok(tenAsks.some((/** @type {any} */ x) => /TCS/.test(x[1])) && tenAsks.some((/** @type {any} */ x) => /ALPHA/.test(x[1])));
  assert.ok(tenGroups.includes("niftyit"));
  assert.ok(tenGroups.includes("nifty100") || tenGroups.includes(""), "no group: the Ten's own list, not the NIFTY 50's");
  assert.ok(!tenGroups.includes("nifty50"));
  assert.ok(dpGroups.includes("niftyit"));
  assert.equal(must((await pr.view("ten", { index: "niftyit" })).ai.review).summary, "review-ten");
  await pr.view("ten", { index: "niftyit" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(asked.filter((/** @type {any} */ x) => x[0] === "review-ten").length, 2, "not asked twice in one phase");
});
