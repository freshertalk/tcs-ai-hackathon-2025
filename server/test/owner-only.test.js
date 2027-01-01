"use strict";
// 31 December 2026: what comes from the owner's own trades and account is the owner's alone. Readings are made once and shown to every
// admin, and one was sent to a free company with rupees in it. Made-up trades; no request leaves the test.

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
const { StockResearch } = require("../stock-research");
const { PageReview } = require("../page-review");
const { TradeCore } = require("../tradecore");
const { SharedResearch } = require("../ai/shared");
const { stockHistory } = require("../analysis/retro-days");

const copy = (/** @type {undefined} */ x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const mem = () => {
  const m = new Map();
  const lists = new Map();
  return {
    read: (/** @type {any} */ n, /** @type {any} */ d) => (m.has(n) ? copy(m.get(n)) : d),
    write: (/** @type {any} */ n, /** @type {any} */ v) => m.set(n, copy(v)),
    items: (/** @type {any} */ n) => lists.get(n) || [],
    putItems: (/** @type {any} */ n, /** @type {any[]} */ r) => lists.set(n, [...(lists.get(n) || []).filter((/** @type {any} */ x) => !r.some((y) => y.id === x.id)), ...r]),
    removeItems() {},
  };
};
const soon = () => new Promise((r) => setTimeout(r, 60));

test("a stock's reading: the free company gets counts and never a rupee; another admin never sees the owner's record", async () => {
  const rows = [1, 2, 3].map((i) => ({ id: `t${i}`, symbol: "SBIN", date: `2026-12-2${i}`, side: "long", qty: 900, entryClock: `10:0${i}`, exitClock: "11:00", net: -16083.33, peakPnl: 4100.5, peakClock: "10:30", outcome: "gave-back" }));
  /** @type {any} */
  let asked = null;
  const s = new StockResearch({ docs: /** @type {any} */ (mem()), ai: /** @type {any} */ ({ now: () => Date.now(), docs: mem() }), dossier: async () => ({ symbol: "SBIN" }), events: () => ({ expiries: [], custom: [] }), history: (x) => stockHistory({ rows: /** @type {any} */ (rows), symbol: x }) });
  s.desk = /** @type {any} */ ({ choices: () => ({ ready: true, lead: { id: "nvidia", free: true }, auto: true, companies: [{ id: "nvidia", free: true }] }), track: () => null, review: async (/** @type {any} */ f) => (((asked = f), { data: { summary: "s", yourRecord: "3 trades, none won" }, company: "NVIDIA", model: "m", free: true, by: "nvidia|m" })) });
  s.view("SBIN", { isOwner: false });
  await soon();
  const sent = JSON.stringify(must(asked).yourRecord);
  assert.match(sent, /"trades":3/);
  assert.ok(!/4825|48249|16083|4100|12301|"net"|"peak"/.test(sent), sent);
  const member = s.view("SBIN", { isOwner: false });
  assert.equal(must(member.ai.review).summary, "s");
  assert.equal(must(member.ai.review).yourRecord, "");
  assert.equal(member.history, null);
  assert.equal(must(s.view("SBIN", { isOwner: true }).ai.review).yourRecord, "3 trades, none won");
  assert.equal((await s.analyse("SBIN", { isOwner: false })).review.yourRecord, "");
});

test("a page's review: where the owner's mistakes repeat, and the calendar's reading of the owner's results, stay the owner's", async () => {
  const p = new PageReview({
    docs: /** @type {any} */ (mem()),
    ai: /** @type {any} */ ({ now: () => Date.now() }),
    market: /** @type {any} */ ({ mode: () => "kite", edgeBoard: async () => ({ rows: [{ symbol: "SBIN", available: true }] }) }),
    calendar: () => ({ today: "2026-12-31", expiries: [], holidays: [], stats: { byKind: [] } }),
    records: () => ({ SBIN: { trades: 12, wins: 3, repeats: 7, habits: [{ title: "Held a loser", onThisStock: 5, ever: 9 }] } }),
  });
  p.desk = /** @type {any} */ ({ choices: () => (({ lead: { id: "nvidia", free: true }, auto: true, companies: [] })), review: async () => (({ data: { summary: "s", best: [], repeating: [{ symbol: "SBIN", habit: "Held a loser", times: "5", fix: "x" }] }, company: "NVIDIA", model: "m", free: true })) });
  await p.view("advisor", { isOwner: false });
  await p.view("calendar", { isOwner: false });
  await soon();
  assert.deepEqual(must((await p.view("advisor", { isOwner: false })).ai.review).repeating, []);
  assert.equal(must(must((await p.view("advisor", { isOwner: true })).ai.review).repeating).length, 1);
  assert.equal((await p.view("calendar", { isOwner: false })).ai.review, null);
  assert.equal(must((await p.view("calendar", { isOwner: true })).ai.review).summary, "s");
  assert.deepEqual(must((await p.analyse("advisor", { isOwner: false })).review).repeating, []);
});

test("the graded calls: what a call made in rupees is shown to the owner only", () => {
  const now = Date.parse("2026-12-30T12:00:00+05:30");
  const t = new TradeCore({ docs: /** @type {any} */ (mem()), market: /** @type {any} */ ({}), now: () => now, log: { log() {}, error() {}, warn() {} } });
  t._recs().set("x", { id: "x", date: "2026-12-30", at: now - 3600000, symbol: "SBIN", side: "long", grade: "A", setup: null, entry: 800, stop: 795, target: 810, riskPerShare: 5, qty: 1200, outcome: { how: "stop", r: -1.05, price: 794.9 } });
  const [m] = t.board({ owner: false }).today;
  assert.deepEqual([must(m.outcome).r, must(m.outcome).rupees, "qty" in m], [-1.05, null, false]);
  assert.equal(must(t.board({ owner: true }).today[0].outcome).rupees, -6300);
});

test("the shared findings: one read with the owner's account is the owner's, whatever the feature; one from before that was marked too", () => {
  const sh = new SharedResearch({ docs: /** @type {any} */ (mem()) });
  const r = (/** @type {string} */ summary) => ({ data: { bias: "down", summary }, model: "m" });
  /** @param {boolean | undefined} [own] */
  const on = (/** @type {string} */ symbol, own) => ({ symbol, last: 800, ...(own === undefined ? {} : { own }) });
  sh.capture("ensemble-live", { user: "" }, r("You are long SBIN, 38% of capital."), on("SBIN", true));
  sh.capture("ensemble-research", { user: "" }, r("The stock leans down."), on("TCS", false));
  sh.capture("decision", { user: "" }, r("Wait."), on("INFY"));
  const names = (/** @type {boolean} */ owner) =>
    sh
      .recent({ all: true, owner })
      .map((f) => f.symbol)
      .sort();
  assert.deepEqual(names(false), ["INFY", "TCS"]);
  assert.deepEqual(names(true), ["INFY", "SBIN", "TCS"]);
  assert.deepEqual(sh.forSymbol("SBIN", { owner: false }), []);
  for (const x of sh._load()) if (x.symbol === "TCS") delete x.own;
  assert.deepEqual(names(false), ["INFY"], "kept before the mark: not shown");
});
