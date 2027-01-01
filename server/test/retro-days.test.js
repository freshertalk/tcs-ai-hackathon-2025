"use strict";
// The Journal's Retrospective (server/analysis/retro-days.js, service retro/retroAi). Made-up trades only.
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
const { retroDays, eventsByDate, repeatsOf } = require("../analysis/retro-days");
const { DayAnalysis, retroFigures } = require("../analysis/service");

const row = (/** @type {string} */ date, /** @type {number} */ n, /** @type {any} */ o) => ({ id: `${date}:${n}`, date, key: String(n), symbol: o.symbol || "ALPHA", side: "long", qty: 10, entryAt: Date.parse(`${date}T04:00:00Z`) + n * 60000, exitAt: Date.parse(`${date}T05:00:00Z`) + n * 60000, entryClock: "09:30", exitClock: o.exitClock || "10:30", holdMin: 60, net: o.net, pnl: o.pnl ?? o.net, peakClock: o.peakClock || "10:05", peakPnl: o.peak, leftOnTable: o.peak != null ? Math.max(0, o.peak - (o.pnl ?? o.net)) : null, outcome: o.outcome, text: "", flags: o.flags || [] });
const ROWS = [
  row("2026-10-20", 1, { net: -300, peak: 500, outcome: "winner-to-loser" }),
  row("2026-11-03", 1, { net: -200, peak: 400, outcome: "winner-to-loser", flags: ["revenge"] }),
  row("2026-11-03", 2, { net: 900, peak: 1000, outcome: "near-best", symbol: "BETA", exitClock: "11:10", peakClock: "11:05" }),
  row("2026-11-10", 1, { net: -500, peak: -100, outcome: "never-paid", flags: ["revenge"] }),
];

test("each day sets its best moments against what was booked, with the time, and every habit says which time it is", () => {
  const events = eventsByDate({ expiries: [{ date: "2026-11-03", kind: "weekly", exchange: "NSE" }, { date: "2026-11-03", kind: "weekly", exchange: "NSE" }], custom: [{ date: "2026-11-10", kind: "results", title: "Results", symbols: ["ALPHA"] }], from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(events["2026-11-03"], [{ kind: "weekly", label: "NSE weekly expiry" }]);
  assert.deepEqual(events["2026-11-10"], [{ kind: "results", label: "Results · ALPHA" }]);
  const r = retroDays({ rows: /** @type {any} */ (ROWS), days: [{ date: "2026-11-03", net: 700, gross: 700, charges: 0, trades: 2 }, { date: "2026-11-12", net: 150, gross: 160, charges: 10, trades: 1 }], events, from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(r.days.map((d) => d.date), ["2026-11-12", "2026-11-10", "2026-11-03"], "newest first; a day without a replay still shows what it booked");
  const d3 = must(r.days.find((d) => d.date === "2026-11-03"));
  assert.equal(d3.weekday, "Tuesday");
  assert.equal(d3.booked, 700);
  assert.equal(d3.peak, 1400);
  assert.equal(d3.left, 700); // 600 given back on ALPHA + 100 on BETA
  assert.deepEqual(d3.bestTrade, { symbol: "BETA", pnl: 1000, clock: "11:05", bookedAt: "11:10", booked: 900 });
  assert.equal(d3.capture, Math.round((900 / 1400) * 100));
  const alpha = must(d3.tradesList.find((t) => t.symbol === "ALPHA"));
  // the 20 Oct one is outside the range but counts: this is the 2nd winner turned loser
  assert.deepEqual(alpha.habits.map((h) => [h.title, h.nth, h.repeat]), [["Winner turned loser", 2, true], ["Revenge trade", 1, false]]);
  const d10 = must(r.days.find((d) => d.date === "2026-11-10"));
  assert.equal(d10.leastLoss, -100);
  assert.equal(d10.extraLoss, 400, "booked −500 when −100 was the least loss on offer");
  assert.equal(must(d10.tradesList[0].habits.find((h) => h.title === "Revenge trade")).nth, 2);
  assert.equal(must(r.days.find((d) => d.date === "2026-11-12")).peak, null);
  // Booked before charges, with the net and the charges between them (11 Dec 2026)
  const d12 = must(r.days.find((d) => d.date === "2026-11-12"));
  assert.deepEqual([d12.gross, d12.booked, d12.charges], [160, 150, 10], "the journal's gross, net and charges");
  assert.deepEqual([d10.gross, d10.charges], [-500, 0], "no journal day: the trades' own gross");
  assert.deepEqual([r.totals.gross, r.totals.charges], [160 + -500 + 700, 10], "the period's P&L before charges and its charges");
  const w2l = must(r.habits.find((h) => h.title === "Winner turned loser"));
  assert.deepEqual([w2l.count, w2l.ever, w2l.repeating], [1, 2, true]);
  assert.equal(r.totals.winnersToLosers, 1);
  assert.equal(r.totals.repeats, 2);
  assert.ok(r.eventKinds.some((k) => k.key === "Weekly expiry") && r.eventKinds.some((k) => k.key === "Results day"));
  assert.equal(repeatsOf(/** @type {any} */ (ROWS)).totals["f:revenge"], 2);
});

test("the service starts a free review by itself, keeps it by its figures, and a press can choose another model", async () => {
  const store = new Map();
  const docs = { read: (/** @type {any} */ k, /** @type {any} */ d) => (store.has(k) ? JSON.parse(store.get(k)) : d), write: (/** @type {any} */ k, /** @type {any} */ v) => store.set(k, JSON.stringify(v)), items: (/** @type {string} */ n) => (n === "analysis_outcomes" ? ROWS : []) };
  /**
   * @type {any}
   */
  const asked = [];
  const fakeAi = {
    _provider: () => "nvidia",
    _key: (/** @type {string} */ pid) => (pid === "nvidia" || pid === "openai" ? "k" : ""),
    modelsFor: (/** @type {any} */ pid) => [{ id: `${pid}-m1`, name: "M1" }, { id: `${pid}-m2`, name: "M2" }],
    _modelOf: (/** @type {any} */ pid) => `${pid}-m1`,
    validModel: (/** @type {string} */ pid, /** @type {any} */ id) => String(id).startsWith(pid),
    _settings: () => ({ aiFreeBackup: "nvidia-m2" }),
    engine: { client: (/** @type {any} */ cfg) => ({ ask: async (/** @type {any} */ req) => (asked.push({ p: cfg.providerId, m: cfg.model, user: req.user }), { data: { summary: `from ${cfg.model}`, repeating: [], keep: [], rules: [], events: "", timing: "", next: [] }, model: cfg.model }) }) },
  };
  const a = new DayAnalysis({ docs: /** @type {any} */ (docs), ai: /** @type {any} */ (fakeAi), now: () => Date.parse("2026-11-28T10:00:00Z"), source: /** @type {any} */ ({ journalDays: async () => [], events: async () => ({ expiries: [], custom: [] }) }) });
  const first = await a.retro({ from: "2026-11-01", to: "2026-11-30" });
  assert.equal(first.ai.review, null);
  assert.equal(first.ai.running, true);
  assert.deepEqual(first.ai.choices.companies.map((c) => [c.id, c.free]), [["nvidia", true], ["openai", false]]);
  await new Promise((r) => setTimeout(r, 10));
  const second = await a.retro({ from: "2026-11-01", to: "2026-11-30" });
  assert.equal(second.ai.review.summary, "from nvidia-m1");
  assert.deepEqual([second.ai.current, must(second.ai.by).free, must(second.ai.by).auto], [true, true, true]);
  assert.equal(asked.length, 1, "the same figures are not reviewed twice");
  assert.ok(!/ALPHA.*1523|apiKey/.test(asked[0].user));
  const paid = await a.retroAi({ from: "2026-11-01", to: "2026-11-30" }, { provider: "openai", model: "openai-m2" });
  assert.deepEqual([paid.by.company, paid.by.model, paid.by.free], ["OpenAI", "openai-m2", false]);
  assert.equal(retroFigures(first).days.length, first.days.length);
});
