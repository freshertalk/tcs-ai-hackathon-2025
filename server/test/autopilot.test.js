"use strict";
// The autopilot: the trading calendar and event list, the regime and the playbook's scenarios, the risk gate, the grading of
// the outlook, and the service that watches live prices, proposes (never orders), grades its own proposals and learns.
// No network: the market is a stand-in with scripted prices and 1-minute bars.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const nse = require("../market/nse-holidays");
const ev = require("../market/events");
const sc = require("../market/scenarios");
const { gate, cleanSettings, correlation } = require("../risk-gate");
const { calibrate, sentenceFor, bucketOf } = require("../market/calibrate");
const { sectorOf } = require("../market/sectors");
const { Autopilot, COLLECTION } = require("../autopilot");
const { FileDocs, COLLECTIONS } = require("../docs");
const { surely } = require("./helpers/surely");

/* ------------------------------------------------------------- made-up but repeatable history */
/**
 * @param {number} seed
 */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (/** @type {(...args: any[]) => any} */ r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
const dayAfter = (/** @type {string} */ date) => {
  let t = Date.parse(`${date}T00:00:00Z`) + 86400000;
  while ([0, 6].includes(new Date(t).getUTCDay())) t += 86400000;
  return new Date(t).toISOString().slice(0, 10);
};
/** A daily series: drift per day (%), noise (%), and an optional range multiplier. */
function series({ days = 300, drift = 0, noise = 1, range = 1, seed = 3, start = "2025-06-02", c0 = 500 } = {}) {
  const r = rng(seed);
  const out = [];
  let c = c0;
  let d = start;
  for (let i = 0; i < days; i += 1) {
    const o = c * (1 + (gauss(r) * 0.2) / 100);
    const cl = o * (1 + (drift + gauss(r) * noise) / 100);
    const h = Math.max(o, cl) * (1 + (Math.abs(gauss(r)) * 0.4 * range) / 100);
    const l = Math.min(o, cl) * (1 - (Math.abs(gauss(r)) * 0.4 * range) / 100);
    out.push({ t: d, o, h, l, c: cl, v: 1e5 });
    c = cl;
    d = dayAfter(d);
  }
  return out;
}

/* ------------------------------------------------------------- the calendar */

test("the trading calendar: weekends and listed holidays are closed, a special session is open, an unknown year says so", () => {
  assert.equal(nse.isTradingDay("2026-11-17"), true); // Tuesday
  assert.equal(nse.isTradingDay("2026-11-14"), false); // Saturday
  assert.equal(nse.isTradingDay("2026-11-10"), false); // Diwali Balipratipada
  assert.equal(nse.isTradingDay("2026-11-08"), false); // Sunday, and Muhurat only
  assert.equal(nse.isTradingDay("2026-02-01"), true); // the Budget Sunday
  assert.equal(nse.holidayName("2026-12-25"), "Christmas");
  assert.equal(nse.nextTradingDay("2026-11-09"), "2026-11-11");
  assert.equal(nse.prevTradingDay("2026-11-11"), "2026-11-09");
  assert.equal(nse.nextTradingDay("2026-11-20"), "2026-11-23");
  assert.equal(nse.lastTradingDayOfMonth("2026-11-05"), "2026-11-30");
  assert.equal(nse.lastTradingDayOfMonth("2026-10-05"), "2026-10-30");
  assert.deepEqual(nse.closuresBetween("2026-11-09", 3).map((c) => c.date), ["2026-11-10"]);
  assert.equal(nse.known("2026-06-01"), true);
  assert.equal(nse.known("2031-06-02"), false);
  assert.equal(nse.isTradingDay("2031-06-02"), true, "an unknown year: weekdays are trading days");
});

/* ------------------------------------------------------------- the events */

const NFO = [
  { n: "NIFTY", y: "CE", e: "2026-11-17" },
  { n: "NIFTY", y: "PE", e: "2026-11-17" },
  { n: "NIFTY", y: "CE", e: "2026-11-24" },
  { n: "NIFTY", y: "CE", e: "2026-11-30" },
  { n: "BANKNIFTY", y: "CE", e: "2026-11-24" },
  { n: "SBIN", y: "FUT", e: "2026-11-24" },
  { n: "TCS", y: "FUT", e: "2026-11-24" },
  { n: "NIFTY", y: "CE", e: "2027-03-30" },
];

test("expiries come from the NFO list: index weeklies and monthlies, and only the stocks asked for", () => {
  const x = ev.expiriesFrom(NFO, { today: "2026-11-16", days: 45, symbols: ["SBIN"] });
  assert.deepEqual(x.map((e) => `${e.name} ${e.date} ${e.kind}`), ["NIFTY 2026-11-17 weekly", "BANKNIFTY 2026-11-24 monthly", "NIFTY 2026-11-24 weekly", "SBIN 2026-11-24 monthly", "NIFTY 2026-11-30 monthly"]);
  assert.ok(!x.some((e) => e.name === "TCS" || e.date > "2026-12-31"));
});

test("1 Jan 2027: a weekend holiday closes nothing; two in a row have one session before; the Budget, the RBI and the Fed are known", () => {
  const of = (/** @type {string} */ today, /** @type {number} */ days, typed = []) => ev.autoEvents({ today, days, typed });
  assert.equal(ev.eventsOn(of("2027-03-01", 10), "2027-03-05").sizeFactor, 1, "Mahashivratri is on a Saturday");
  assert.equal(ev.eventsOn(of("2027-04-12", 10), "2027-04-13").sizeFactor, 0.85, "14 and 15 April: once");
  assert.equal(ev.eventsOn(of("2027-01-20", 10), "2027-01-25").sizeFactor, 0.85, "the session before Republic Day, as before");
  const budget = ev.eventsOn(of("2027-01-25", 20), "2027-02-01");
  assert.ok(budget.avoidNew && budget.sizeFactor === 0.6 && /Budget/.test(budget.top));
  const rbi = ev.eventsOn(of("2027-01-25", 20), "2027-02-05");
  assert.ok(!rbi.avoidNew && rbi.sizeFactor === 1 && /RBI/.test(rbi.top), "an ordinary day, measured");
  const fed = ev.eventsOn(of("2027-01-25", 20), "2027-01-27");
  assert.ok(fed.noOvernight && fed.sizeFactor === 1);
  // the owner's own word replaces it: the Budget moved to another day
  const typed = [{ date: "2027-02-08", kind: "budget", title: "Budget", symbols: [] }];
  assert.ok(!of("2027-01-25", 30, typed).some((e) => e.sub === "budget") && of("2027-01-25", 30, typed).some((e) => e.sub === "rbi"));
  const nseDays = require("../market/policydays").DAYS.filter((d) => !nse.isTradingDay(d.date));
  assert.deepEqual(nseDays, [], "each is a session here");
});

test("automatic events: closures and the session before, expiries with a size factor, the month's last session", () => {
  const expiries = ev.expiriesFrom(NFO, { today: "2026-11-06", days: 45, symbols: [] });
  const list = ev.autoEvents({ today: "2026-11-06", days: 25, expiries });
  const kinds = list.map((e) => e.kind);
  for (const k of ["holiday", "pre-holiday", "expiry", "month-end"]) assert.ok(kinds.includes(k), k);
  const pre = list.find((e) => e.kind === "pre-holiday" && e.date === "2026-11-09");
  assert.match(surely(pre).title, /Last session before Market closed|before Diwali/i);
  assert.ok(surely(pre).sizeFactor < 1);
  const monthly = list.find((e) => e.kind === "expiry" && /monthly/.test(e.title));
  assert.equal(surely(monthly).impact, "high");
  assert.equal(surely(monthly).sizeFactor, 0.75);
  assert.match(surely(monthly).advice, /Monthly expiry: on the last 59/);
  const eom = list.find((e) => e.kind === "month-end");
  assert.equal(surely(eom).date, "2026-11-30");
});

test("the owner's events: validated, and the advice depends on how close the date is", () => {
  assert.match(surely(ev.cleanCustom({ date: "17 Nov", kind: "fed" }).error), /YYYY-MM-DD/);
  assert.match(surely(ev.cleanCustom({ date: "2026-11-20", kind: "results" }).error), /symbol/);
  const c = ev.cleanCustom(/** @type {any} */ ({ date: "2026-11-20", kind: "results", symbols: "sbin, tcs", time: "15:45", title: "<b>Q2 results</b>" }));
  assert.deepEqual(c.symbols, ["SBIN", "TCS"]);
  assert.equal(c.time, "15:45");
  assert.ok(!/[<>]/.test(surely(c.title)));
  const today = ev.fromCustom({ ...c, id: "x" }, "2026-11-20");
  assert.equal(today.sizeFactor, 0.5);
  assert.equal(today.noOvernight, true);
  assert.equal(today.avoidNew, true);
  assert.match(today.advice, /Results today at 15:45/);
  const eve = ev.fromCustom({ ...c, id: "x" }, "2026-11-19");
  assert.equal(eve.sizeFactor, 0.7);
  assert.match(eve.advice, /Results tomorrow/);
  const fed = ev.fromCustom(ev.cleanCustom({ date: "2026-11-19", kind: "fed" }), "2026-11-19");
  assert.equal(fed.sizeFactor, 0.6);
  assert.equal(fed.scope.market, true);
});

test("what applies to a stock on a day: market events, its own, and 'results tomorrow' banning an overnight hold", () => {
  const events = [
    ...ev.autoEvents({ today: "2026-11-16", days: 10, expiries: [{ name: "NIFTY", date: "2026-11-17", kind: "weekly", index: true }] }),
    ev.fromCustom(ev.cleanCustom({ date: "2026-11-18", kind: "results", symbols: ["SBIN"] }), "2026-11-17"),
    ev.fromCustom(ev.cleanCustom({ date: "2026-11-17", kind: "rbi" }), "2026-11-17"),
  ];
  const sbin = ev.eventsOn(events, "2026-11-17", "SBIN");
  assert.equal(sbin.noOvernight, true, "SBIN's results are tomorrow");
  assert.ok(sbin.events.some((e) => e.title.includes("NIFTY")));
  assert.equal(sbin.avoidNew, true, "the RBI announcement is today");
  assert.ok(sbin.sizeFactor <= 0.55 && sbin.sizeFactor >= 0.25, `size ${sbin.sizeFactor}`);
  const tcs = ev.eventsOn(events, "2026-11-17", "TCS");
  assert.equal(tcs.noOvernight, false, "not TCS's results");
  assert.ok(ev.upcoming(events, "2026-11-16", { symbol: "SBIN", days: 5 }).every((e, i, a) => !i || a[i - 1].date <= e.date));
  assert.equal(ev.upcoming(events, "2026-11-16", { symbol: "TCS", days: 5 }).some((e) => e.title.includes("results")), false);
});

/* ------------------------------------------------------------- the regime */

test("the regime: a steady climb is trending, a drifting sideways stock is a range, quiet-then-wide shows squeeze and volatile", () => {
  const up = sc.regimeOf(series({ drift: 0.5, noise: 0.5, seed: 1 }));
  assert.equal(surely(up).kind, "trending-up");
  assert.ok(surely(up).er >= 0.35);
  const down = sc.regimeOf(series({ drift: -0.5, noise: 0.5, seed: 2 }));
  assert.equal(surely(down).kind, "trending-down");
  const flat = sc.regimeOf(series({ drift: 0, noise: 1.1, seed: 4 }).map((b, i, a) => ({ ...b, c: 500 + 8 * Math.sin(i / 3) + (b.c - 500) * 0.0, o: 500 + 8 * Math.sin((i - 1) / 3), h: 512, l: 488 })));
  assert.ok(["range", "squeeze", "volatile"].includes(surely(flat).kind));
  // quiet for a long stretch, then ranges blow out: volatile
  const wide = Array.from({ length: 300 }, (_, i) => ({ t: String(i), o: 500, h: 500.6, l: 499.4, c: 500 + (i % 2 ? 0.2 : -0.2) + (i % 7) * 0.01 }));
  for (let i = wide.length - 12; i < wide.length; i += 1) Object.assign(wide[i], { h: 530, l: 470 });
  assert.equal(surely(sc.regimeOf(wide)).kind, "volatile");
  // compressed: the last 20 closes barely move after a long, wide history
  const sq = series({ drift: 0, noise: 1.5, seed: 6 });
  const base = sq[sq.length - 21].c;
  for (let i = sq.length - 20; i < sq.length; i += 1) Object.assign(sq[i], { o: base, c: base * (1 + ((i % 2) - 0.5) * 0.001), h: base * 1.002, l: base * 0.998 });
  assert.equal(surely(sc.regimeOf(sq)).kind, "squeeze");
  assert.ok(surely(up).doThis.length >= 3 && surely(up).word);
  assert.equal(sc.regimeOf(series({ days: 30 })), null, "too little history");
});

/* ------------------------------------------------------------- the playbook's scenarios */

const planFor = (over = {}) => ({
  available: true,
  nextSession: "2026-11-17",
  last: 500,
  lean: { call: "long-bias", score: 34, agreement: 71, chartBucket: "up" },
  plans: {
    long: /** @type {any} */ ({ side: "long", entry: 502, stop: 497, targets: [510, 515], riskPerShare: 5, riskPct: 1, rewardToRisk: 1.6 }),
    short: { side: "short", entry: 492, stop: 497, targets: [484, 479], riskPerShare: 5, riskPct: 1, rewardToRisk: 1.6 },
  },
  open: { expected: 504, low: 502, high: 506, gapPct: 0.8 },
  habits: { gapFillPct: 62, gaps: 40, openingRange: { note: "The 9:15–9:30 range broke on 83% of days; the first break held to the close 61% of the time." }, firstHourExtremePct: 58, trendDayPct: 22, vwapHoldPct: 54 },
  record: { lean: { trades: 24, avgR: 0.21, winRate: 54, verdict: "positive, not proven", long: { trades: 14, avgR: 0.3, winRate: 57, verdict: "positive, not proven" }, short: { trades: 10, avgR: 0.05, winRate: 50, verdict: "too few to judge" } }, orb: { trades: 60, avgR: 0.12, winRate: 49, verdict: "positive, not proven" }, both: {} },
  options: { resistance: 520, support: 480, maxPain: 500, pcr: 1.2, label: "Leans up" },
  dayRangePct: 2,
  ...over,
});
const noEvents = { sizeFactor: 1, noOvernight: false, avoidNew: false, events: [] };

test("the scenarios: break and opening-range entries with triggers, advice for gaps, walls, events and the market turning", () => {
  const list = sc.buildScenarios(/** @type {any} */ ({ symbol: "ABC", plan: planFor(), regime: { kind: "trending-up", bbRank: 40 }, events: noEvents, dayRs: 10 }));
  const ids = list.map((s) => s.id);
  for (const id of ["break-long", "break-short", "orb-up", "orb-down", "gap-up", "call-wall", "put-wall", "risk-off"]) assert.ok(ids.includes(id), id);
  const bl = list.find((s) => s.id === "break-long");
  assert.equal(surely(bl).kind, "entry");
  assert.deepEqual(surely(bl).trigger, { type: "break", side: "long", level: 502, after: "09:30", before: "14:45", hold: 2 });
  assert.equal(surely(surely(bl).plan).stop, 497);
  assert.equal(surely(bl).sizeFactor, 1, "with the lean and the trend");
  assert.match(surely(bl).measured, /24|14 past sessions/);
  assert.deepEqual(surely(bl).edge && surely(surely(bl).edge).n, 14);
  const bs = list.find((s) => s.id === "break-short");
  assert.ok(surely(bs).sizeFactor < 0.5, `against the lean and the trend: ${surely(bs).sizeFactor}`);
  assert.ok(surely(surely(bs).sizeNotes).some((n) => /against the trend/.test(n)) && surely(surely(bs).sizeNotes).some((n) => /against the chart/.test(n)));
  assert.match(surely(list.find((s) => s.id === "orb-up")).measured, /83% of days/);
  assert.ok(surely(surely(list.find((s) => s.id === "gap-up")).then).length === 3);
  // a setup whose replayed record lost money is not proposed
  const bad = planFor();
  bad.record.lean.long = { trades: 20, avgR: -0.2, winRate: 38, verdict: "did not pay" };
  const bl2 = sc.buildScenarios(/** @type {any} */ ({ symbol: "ABC", plan: bad, events: noEvents, dayRs: 10 })).find((s) => s.id === "break-long");
  assert.equal(surely(bl2).sizeFactor, 0);
  assert.ok(surely(surely(bl2).sizeNotes).some((n) => /not proposed/.test(n)));
  // events scale the day
  const withEv = sc.buildScenarios(/** @type {any} */ ({ symbol: "ABC", plan: planFor(), events: { ...noEvents, sizeFactor: 0.5, events: [{ kind: "custom", date: "2026-11-17", title: "Results", advice: "Careful.", sizeFactor: 0.5, noOvernight: true }] }, dayRs: 10 }));
  assert.equal(surely(withEv.find((s) => s.id === "break-long")).sizeFactor, 0.5);
  assert.ok(withEv.some((s) => s.event));
  assert.deepEqual(sc.buildScenarios(/** @type {any} */ ({ symbol: "ABC", plan: { available: false } })), []);
});

test("the day's script: every window, this stock's own numbers in it, and the events first", () => {
  const s = sc.scriptFor(/** @type {any} */ ({ open: { expected: 504, gapPct: 0.8 }, habits: planFor().habits, events: { events: [{ title: "Results", advice: "Be flat." }] } }));
  assert.equal(s[0].title, "Before you start");
  assert.deepEqual(s.slice(1).map((x) => x.from), ["08:45", "09:15", "09:30", "11:30", "13:30", "14:45", "15:25"]);
  assert.match(surely(s.find((x) => x.title === "Pre-open")).do, /62% of its gaps/);
  assert.match(surely(s.find((x) => x.title === "Opening range")).happens, /83% of days/);
  assert.match(surely(s.find((x) => x.title === "Prime window")).happens, /58% of days/);
  assert.match(surely(s.find((x) => x.title === "Midday lull")).happens, /54%/);
});

test("watching a break live: waiting, armed, breaking, held, late, spoiled — and the opening range", () => {
  const long = sc.buildScenarios(/** @type {any} */ ({ symbol: "ABC", plan: planFor(), events: noEvents, dayRs: 10 })).find((s) => s.id === "break-long");
  const bar = (/** @type {number} */ min, /** @type {number} */ c) => ({ t: Date.parse("2026-11-17T00:00:00Z") - 19800000 + min * 60000, o: c, h: c + 0.2, l: c - 0.2, c });
  const live = (/** @type {number} */ minute, /** @type {number} */ price, closes = [], extra = {}) => (/** @type {any} */ ({ minute, price, bars1: closes.map((c, i) => bar(570 + i, c)), orb: null, fired: false, ...extra }));
  assert.equal(sc.evaluate(surely(long), live(9 * 60 + 20, 500)).state, "waiting");
  assert.equal(sc.evaluate(surely(long), live(15 * 60, 503)).state, "expired");
  const armed = sc.evaluate(surely(long), live(10 * 60, 500));
  assert.equal(armed.state, "armed");
  assert.match(armed.note, /below the trigger ₹502/);
  assert.equal(sc.evaluate(surely(long), live(10 * 60, 502.5, [501, 501.5])).state, "breaking", "through, but the closes have not held");
  assert.equal(sc.evaluate(surely(long), live(10 * 60, 502.6, [502.3, 502.5])).state, "triggered");
  assert.equal(sc.evaluate(surely(long), live(10 * 60, 502.6, [502.3, 501.9])).state, "breaking", "one close back under the level breaks the hold");
  assert.equal(sc.evaluate(surely(long), live(10 * 60, 506, [505, 505.5])).state, "late", "more than half the risk beyond the trigger: no chasing");
  assert.equal(sc.evaluate(surely(long), live(10 * 60, 496.5)).state, "invalid", "through the stop first");
  assert.equal(sc.evaluate(surely(long), live(10 * 60, 500, [], { fired: true })).state, "triggered");
  assert.equal(sc.evaluate(/** @type {any} */ ({ kind: "advice" }), live(600, 500)).state, "info");
  const short = sc.buildScenarios(/** @type {any} */ ({ symbol: "ABC", plan: planFor(), events: noEvents, dayRs: 10 })).find((s) => s.id === "break-short");
  assert.equal(sc.evaluate(surely(short), live(10 * 60, 491.4, [491.7, 491.5])).state, "triggered");

  // the opening range: only known from 9:30, with at least ten minutes of bars
  const day0 = Date.parse("2026-11-17T00:00:00Z") - 19800000;
  const bars = Array.from({ length: 15 }, (_, i) => ({ t: day0 + (555 + i) * 60000, o: 500, h: 503 - (i % 3) * 0.1, l: 498 + (i % 4) * 0.1, c: 500 }));
  const orb = sc.openingRange(bars, day0);
  assert.equal(surely(orb).high, 503);
  assert.equal(surely(orb).low, 498);
  assert.equal(sc.openingRange(bars.slice(0, 6), day0), null);
  const up = sc.buildScenarios(/** @type {any} */ ({ symbol: "ABC", plan: planFor(), events: noEvents, dayRs: 10 })).find((s) => s.id === "orb-up");
  const hit = sc.evaluate(surely(up), /** @type {any} */ ({ minute: 9 * 60 + 31, price: 503.3, bars1: [{ t: 0, c: 503.2 }], orb, fired: false }));
  assert.equal(hit.state, "triggered");
  assert.equal(surely(hit.plan).entry, 503);
  assert.equal(surely(hit.plan).stop, 498, "the other side of the range (5 is within half a day's 10)");
  assert.deepEqual(surely(hit.plan).targets, [511.15, 515.2], "where a strong run from 9:30 ends (market/planner.js)");
  const wide = sc.evaluate(surely(up), /** @type {any} */ ({ minute: 10 * 60, price: 503.3, bars1: [], orb: { high: 510, low: 498 }, fired: false }));
  assert.equal(wide.state, "invalid");
  assert.match(wide.note, /wider than half a normal day/);
  // 31 Dec 2026: the same break once too little of the day is left for its target to pay for the risk: no trade, as in the replayed record
  const lateBreak = sc.evaluate(surely(up), /** @type {any} */ ({ minute: 13 * 60, price: 503.3, bars1: [{ t: 0, c: 503.2 }], orb, fired: false }));
  assert.equal(lateBreak.state, "expired");
  assert.match(lateBreak.note, /too little of the day is left/);
  const timed = planFor();
  timed.plans.long.untilMin = 11 * 60 + 5;
  const until = sc.buildScenarios(/** @type {any} */ ({ symbol: "ABC", plan: timed, events: noEvents, dayRs: 10 })).find((s) => s.id === "break-long");
  assert.ok(surely(until).cancels.some((c) => /^After 11:05 AM/.test(c)), surely(until).cancels.join(" | "));
  assert.equal(sc.evaluate(surely(until), live(11 * 60 + 5, 502.6, [502.3, 502.5])).state, "triggered");
  assert.equal(sc.evaluate(surely(until), live(11 * 60 + 6, 502.6, [502.3, 502.5])).state, "expired");
  assert.equal(sc.evaluate(surely(up), /** @type {any} */ ({ minute: 10 * 60, price: 500, bars1: [], orb: null, fired: false })).state, "waiting");
});

/* ------------------------------------------------------------- the risk gate */

const S0 = { capital: 1000000, riskPct: 0.5, maxPositionPct: 60, maxSectorPct: 60, maxGrossPct: 150, minRR: 1.5, maxProposals: 6 };
const base = (over = {}) => ({ symbol: "SBIN", side: "long", entry: 800, stop: 790, targets: [820, 830], sizeFactor: 1, settings: S0, positions: [], ...over });

test("the gate sizes from the risk budget and never lets a trade through that breaks a rule", () => {
  const ok = gate(base());
  assert.equal(ok.allowed, true);
  assert.equal(ok.qty, 500, "₹5,000 budget ÷ ₹10 risk per share");
  assert.equal(ok.riskRs, 5000);
  assert.equal(ok.rr, 2);
  assert.equal(ok.valueRs, 400000);
  assert.equal(ok.reasons[0].level, "ok");

  const blocked = (/** @type {{} | undefined} */ over, /** @type {RegExp} */ re) => {
    const g = gate(base(over));
    assert.equal(g.allowed, false);
    assert.equal(g.qty, 0);
    assert.ok(g.reasons.some((r) => r.level === "block" && re.test(r.text)), JSON.stringify(g.reasons));
  };
  blocked({ settings: { ...S0, capital: 0 } }, /Set your trading capital/);
  blocked({ stop: 810 }, /valid trade/);
  blocked({ targets: [805] }, /pays 0\.5× the risk/);
  blocked({ standing: { locked: true, lock: { reason: "daily loss reached" } } }, /locked the day: daily loss reached/);
  blocked({ events: { avoidNew: true } }, /announcement/);
  blocked({ proposalsToday: 6 }, /quota/);
  blocked({ positions: [{ symbol: "SBIN", qty: 100, avg: 790, last: 800 }] }, /already hold SBIN/);
  blocked({ standing: { room: { open: 0 } } }, /open-positions limit/);
  assert.equal(gate(base({ side: "short", entry: 800, stop: 810, targets: [780], positions: [{ symbol: "SBIN", qty: 100, avg: 790, last: 800 }] })).allowed, true, "the other side of a position is not 'already hold'");
});

test("the gate cuts: size factor, position cap, sector concentration, correlated holdings — and only ever downward", () => {
  const f = gate(base({ sizeFactor: 0.5 }));
  assert.equal(f.qty, 250);
  assert.ok(f.reasons.some((r) => r.level === "cut" && /×0\.5/.test(r.text)));
  assert.equal(gate(base({ sizeFactor: 7 })).qty, 500, "a factor above 1 is read as 1");
  assert.equal(gate(base({ sizeFactor: -2 })).allowed, false);

  const tight = gate(base({ stop: 799, entry: 800, targets: [802] , settings: { ...S0, riskPct: 2, minRR: 1, maxPositionPct: 25 } }));
  assert.equal(tight.valueRs, 249600, "the 25% position cap: 312 shares of ₹800");
  assert.ok(tight.reasons.some((r) => /limited to 25%/.test(r.text)));

  // banks are already 30% of capital: 5% more fits, not more
  const S35 = { ...S0, maxSectorPct: 35 };
  const heavy = gate(base({ settings: S35, positions: [{ symbol: "HDFCBANK", qty: 200, avg: 1500, last: 1500 }] }));
  assert.equal(sectorOf("HDFCBANK"), "Banks");
  assert.ok(heavy.valueRs <= 50000 + 800, `value ${heavy.valueRs}`);
  assert.ok(heavy.reasons.some((r) => /Banks would pass 35%/.test(r.text)));
  const full = gate(base({ settings: S35, positions: [{ symbol: "HDFCBANK", qty: 240, avg: 1500, last: 1500 }] }));
  assert.equal(full.allowed, false);

  // correlation: one bet, not two
  const corr = (/** @type {string} */ a, /** @type {string} */ b) => (a === "SBIN" && b === "ICICIBANK" ? 0.9 : null);
  const together = gate(base({ positions: [{ symbol: "ICICIBANK", qty: 50, avg: 1000, last: 1000 }], corr }));
  assert.equal(together.qty, 250);
  assert.ok(together.reasons.some((r) => /ICICIBANK \(correlation 0\.9\)/.test(r.text)));
  const hedge = gate(base({ positions: [{ symbol: "ICICIBANK", qty: -50, avg: 1000, last: 1000 }], corr }));
  assert.equal(hedge.qty, 500);
  assert.ok(hedge.reasons.some((r) => r.level === "warn" && /partly hedges/.test(r.text)));
  // a day that is already losing says so
  const losing = gate(base({ standing: { dayPnl: -8000, room: { loss: 12000, open: 3 } } }));
  assert.ok(losing.reasons.some((r) => r.level === "warn" && /down ₹8,000 today/.test(r.text)));
  // one share more than the budget
  assert.equal(gate(base({ entry: 800, stop: 100, targets: [1500], settings: { ...S0, riskPct: 0.05 } })).allowed, false);
});

test("the settings are cleaned to sane limits, and correlation is measured from returns", () => {
  const s = cleanSettings(/** @type {any} */ ({ capital: "2500000", riskPct: 9, maxPositionPct: 0, minRR: 0.2, maxProposals: 99 }));
  assert.deepEqual(s, { capital: 2500000, practice: 20000, riskPct: 2, maxPositionPct: 1, maxSectorPct: 35, maxGrossPct: 150, minRR: 1, maxProposals: 30 });
  assert.equal(cleanSettings({ capital: -5 }).capital, 0);
  assert.equal(cleanSettings(/** @type {any} */ ({ riskPct: "abc" }), { ...S0, riskPct: 0.7 }).riskPct, 0.7, "a bad value keeps the current one");
  const a = series({ seed: 1, noise: 1 }).map((b) => b.c);
  assert.equal(correlation(a, a), 1);
  assert.ok(surely(correlation(a, a.map((x) => 1000 - x))) < -0.9);
  assert.ok(Math.abs(surely(correlation(a, series({ seed: 99, noise: 1 }).map((b) => b.c)))) < 0.4);
  assert.equal(correlation(a.slice(0, 10), a.slice(0, 10)), null, "too few pairs");
});

/* ------------------------------------------------------------- is the research any good? */

test("calibration grades the outlook on history: buckets, an overall hit rate and each voice's edge", () => {
  const set = [1, 2, 3, 4].map((seed) => ({ symbol: `S${seed}`, daily: series({ seed, drift: 0.05, noise: 1.1 }) }));
  const cal = calibrate(set, { lookback: 150 });
  assert.equal(cal.available, true);
  assert.equal(surely(cal.buckets).length, 7);
  assert.equal(surely(cal.buckets).reduce((s, b) => s + b.n, 0), surely(cal.overall).n);
  assert.equal(surely(cal.overall).stocks, 4);
  assert.ok(surely(cal.overall).n >= 400);
  assert.ok(surely(cal.overall).hitPct === null || (surely(surely(cal.overall).hitPct) >= 0 && surely(surely(cal.overall).hitPct) <= 100));
  assert.ok(surely(cal.voices).length >= 5);
  for (const v of surely(cal.voices)) {
    assert.ok(v.multiplier >= 0.5 && v.multiplier <= 1.5, `${v.id} ${v.multiplier}`);
    assert.ok(["too few to judge", "has paid", "has been wrong", "noise so far"].includes(v.verdict));
  }
  assert.equal(bucketOf(30), "up");
  assert.equal(bucketOf(-50), "strong-down");
  const text = sentenceFor(cal, 30);
  assert.ok(text === "" || /When the outlook's lean was \+22 to \+40/.test(text));
  assert.equal(calibrate([{ symbol: "X", daily: series({ days: 50 }) }]).available, false);
  assert.equal(sentenceFor(null, 30), "");
});

/* ------------------------------------------------------------- the service */

const istMs = (/** @type {string} */ date, /** @type {string} */ hhmm) => Date.parse(`${date}T${hhmm}:00+05:30`);
const DAY = "2026-11-17"; // a Tuesday, a trading day in the table

function desk({ capital = 1000000 } = {}) {
  const daily = { ABC: series({ days: 330, seed: 21, drift: 0.1, noise: 1, start: "2025-07-01" }), "NIFTY 50": series({ days: 330, seed: 22, noise: 0.7, start: "2025-07-01" }) };
  // the last completed bar is the evening before DAY, so DAY's plan is for DAY
  for (const k of Object.keys(daily)) {
    const keep = daily[/** @type {keyof typeof daily} */ (k)].filter((/** @type {{ t: number; }} */ b) => b.t < DAY);
    daily[/** @type {keyof typeof daily} */ (k)] = keep;
  }
  const clock = { t: istMs(DAY, "08:50") };
  const price = { ABC: 500 };
  /**
   * @type {{ t: number; o: any; h: any; l: number; c: any; }[]}
   */
  const bars = []; // 1-minute bars of DAY for ABC, as { t, o, h, l, c }
  /**
   * @type {any[]}
   */
  const sent = [];
  const m = {
    state: "kite",
    mode: () => m.state,
    watchlist: () => ["ABC"],
    daily: async (/** @type {string | number} */ s) => ({ candles: daily[/** @type {keyof typeof daily} */ (s)] || [] }),
    intradayPlan: async (/** @type {string} */ s) => (s === "ABC" ? planFor({ nextSession: DAY }) : { available: false, reason: "none" }),
    quotes: async (/** @type {{ map: (arg0: (s: any) => any[]) => Iterable<readonly [PropertyKey, any]>; }} */ syms) => ({ quotes: Object.fromEntries(syms.map((/** @type {string | number} */ s) => [s, { last: price[/** @type {keyof typeof price} */ (s)] }])) }),
    minuteBarsBetween: async (/** @type {any} */ s, /** @type {number} */ from, /** @type {number} */ to) => bars.filter((b) => b.t >= from && b.t <= to),
    derivatives: async () => NFO,
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-ap-"));
  const docs = new FileDocs(dir);
  /**
   * @type {never[]}
   */
  const written = [];
  const ap = new Autopilot(/** @type {any} */ ({
    market: m,
    docs,
    trading: { positions: async () => (/** @type {any} */ ({ net: [] })), riskStatus: async () => (/** @type {any} */ ({ standing: { locked: false, dayPnl: 0, room: { loss: 20000, open: 5 } } })) },
    notifier: { send: async (/** @type {any} */ t) => (sent.push(t), true) },
    playbook: { setSection: (/** @type {any} */ head, /** @type {any} */ body) => written.push(/** @type {any} */ /** @type {any} */ ((/** @type {any} */ ({ head, body })))) },
    now: () => clock.t,
    log: { log() {}, error() {} },
  }));
  ap.setSettings({ capital, riskPct: 0.5 }, "owner");
  // a minute bar at HH:MM of DAY
  const at = (/** @type {any} */ hhmm) => istMs(DAY, hhmm);
  const put = (/** @type {string} */ hhmm, /** @type {number} */ c, spread = 0.2) => bars.push({ t: at(hhmm), o: c, h: c + spread, l: c - spread, c });
  /** play minutes from..to closing at `c`, then tick the clock to just after `to` and run one watch pass */
  const run = async (/** @type {string} */ from, /** @type {string} */ to, /** @type {number} */ c) => {
    const [fh, fm] = from.split(":").map(Number);
    const [th, tm] = to.split(":").map(Number);
    for (let x = fh * 60 + fm; x <= th * 60 + tm; x += 1) put(`${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`, c);
    clock.t = at(to) + 20000;
    price.ABC = c;
    return ap.watch();
  };
  return { m, docs, ap, clock, price, bars, sent, written, put, run, at, dir, daily };
}

test("the collections the autopilot keeps are ones the database loads", () => {
  assert.ok(COLLECTIONS.includes(COLLECTION));
});

test("the morning: the playbook is made before the open, with its regime, script, events and where each scenario stands", async () => {
  const s = desk();
  await s.ap.tick(); // 08:50 — prepares
  const pb = await s.ap.playbook("ABC", { withAccount: true });
  assert.equal(pb.available, true);
  assert.equal(pb.date, DAY);
  assert.ok(pb.regime && pb.regime.kind);
  assert.equal(surely(pb.script).some((x) => x.title === "Opening range"), true);
  const bl = pb.scenarios.find((x) => x.id === "break-long");
  assert.equal(surely(surely(bl).status).state, "waiting");
  assert.ok(pb.scenarios.some((x) => x.id === "orb-up"));
  assert.equal(surely(pb.events).today.events.some((e) => /NIFTY weekly expiry/.test(e.title)), true, "NIFTY expires this Tuesday in the made-up list");
  assert.ok(pb.sizing && pb.sizing.allowed, JSON.stringify(pb.sizing));
  assert.ok(pb.sizing.qty > 0 && pb.sizing.sizeFactor <= 0.85, `the expiry day trims the size: ${pb.sizing.sizeFactor}`);
  assert.equal((await s.ap.playbook("ABC")).sizing, null, "the account's numbers are for the owner only");
  assert.equal((await s.ap.playbook("NOPE")).available, false);
  await assert.rejects(s.ap.playbook("bad symbol!"), { code: "invalid" });
});

test("a break that holds becomes a proposal with its size, stop, targets and reasons — and a notice; nothing is ordered", async () => {
  const s = desk();
  await s.ap.tick();
  s.clock.t = s.at("09:31");
  // before 9:30 nothing happens; at 9:35 the price is 1.2% under the trigger: armed
  // (the opening range is 495–501: its break and the one of yesterday's high come in the same move)
  s.put("09:16", 498, 3);
  let r = await s.run("09:15", "09:35", 498);
  assert.equal(r.created, 0);
  assert.equal(surely(surely((await s.ap.playbook("ABC")).scenarios.find((x) => x.id === "break-long")).status).state, "armed");
  // through the level on 1 minute: breaking, not held
  r = await s.run("09:36", "09:40", 500);
  r = await s.run("09:41", "09:41", 502.4);
  assert.equal(r.created, 0);
  assert.equal(surely(surely((await s.ap.playbook("ABC")).scenarios.find((x) => x.id === "break-long")).status).state, "breaking");
  // two closed minutes above 502: held
  r = await s.run("09:42", "09:44", 502.1);
  assert.equal(r.created, 1);
  const [p] = s.ap.proposals({ days: 0 });
  assert.equal(p.status, "new");
  assert.equal(p.symbol, "ABC");
  assert.equal(p.scenario, "break-long");
  assert.equal(p.side, "long");
  assert.equal(p.stop, 497);
  assert.equal(p.targets[0], 510);
  assert.ok(p.qty > 0 && p.riskRs > 0 && p.riskRs <= 5000, `risk ${p.riskRs}`);
  assert.ok(p.sizeFactor < 1, "NIFTY's expiry trims it");
  assert.deepEqual({ symbol: p.ticket.symbol, side: p.ticket.side, product: p.ticket.product, quantity: p.ticket.quantity }, { symbol: "ABC", side: "BUY", product: "MIS", quantity: p.qty });
  assert.equal(p.ticket.plan.stop, 497);
  assert.match(p.ticket.plan.source, /Autopilot/);
  assert.match(p.why, /previous session's high/);
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0], /BUY \d+ ABC.*nothing is sent until you place it/);
  // it fires once a day, however long the price stays there
  r = await s.run("09:45", "09:50", 503);
  assert.equal(r.created, 0);
  // 30 Dec 2026: the opening range's break held a minute later. It is the same move: written down with its reason, and not a second trade
  const all = s.ap.proposals({ days: 0 });
  assert.deepEqual(all.filter((x) => x.status === "new").map((x) => x.scenario), ["break-long"]);
  assert.ok(all.filter((x) => x.status !== "new").every((x) => x.scenario === "orb-up" && /Already proposed on this side today/.test(x.reasons[0].text)), JSON.stringify(all.map((x) => [x.scenario, x.status, x.reasons[0]])));
  assert.equal(s.sent.length, 1, "announced once");
  assert.equal(surely(surely((await s.ap.playbook("ABC")).scenarios.find((x) => x.id === "break-long")).status).state, "triggered");
});

test("30 Dec 2026: a proposal is sized, judged and graded at the price the order would get, not at the trigger", async () => {
  // just past the trigger (₹502.10 on ₹502, the stop ₹497, the first target ₹510): proposed, with the real risk a share
  const s = desk();
  await s.ap.tick();
  await s.run("09:15", "09:35", 498);
  await s.run("09:36", "09:44", 502.1);
  const [p] = s.ap.proposals({ days: 0 });
  assert.deepEqual([p.status, p.entry, p.trigger, p.riskPerShare, p.ticket.price], ["new", 502.1, 502, 5.1, 502.1]);
  assert.equal(p.rr, 1.55, "(510 − 502.10) ÷ 5.10, not the 1.6 of the trigger");
  assert.ok(p.riskRs <= 5000 && Math.abs(p.riskRs - p.qty * 5.1) < 1, `the budget is kept at the real risk: ${p.qty} × ₹5.10 = ₹${p.riskRs}`);
  assert.ok(p.reasons.some((/** @type {{ level: string; text: string; }} */ r) => r.level === "warn" && /Priced at ₹502\.1, the price now: ₹0\.1 past the ₹502 trigger\. The risk is ₹5\.1 a share \(₹5 from the trigger\)/.test(r.text)), JSON.stringify(p.reasons));
  // the grade is from that entry: the first target pays (510 − 502.10 − costs) ÷ 5.10, under 1.5R (it was called 1.5R from ₹502)
  for (let x = 585; x <= 600; x += 1) s.put(`${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`, 505 + (x - 585) * 0.4, 0.3);
  s.clock.t = s.at("10:05");
  await s.ap.grade();
  const g = s.ap.proposals({ days: 0 })[0].outcome;
  assert.ok(g.how === "target" && g.r > 1.4 && g.r < 1.5, `R ${g.r}`);

  // half a rupee past it: the first target pays 1.36× from there, under the owner's 1.5× minimum. It was proposed as "1.6×"
  const late = desk();
  await late.ap.tick();
  await late.run("09:15", "09:35", 498);
  await late.run("09:36", "09:44", 502.5);
  const [q] = late.ap.proposals({ days: 0 });
  assert.deepEqual([q.status, q.entry, q.qty, q.rr], ["blocked", 502.5, 0, 1.36]);
  assert.ok(q.reasons.some((/** @type {{ level: string; text: string; }} */ r) => r.level === "block" && /pays 1\.36× the risk; the minimum is 1\.5×/.test(r.text)));
  assert.equal(late.sent.length, 0, "nothing is announced");
});

test("a refused proposal is recorded with its reason and never notified; the owner's answers are kept", async () => {
  const s = desk({ capital: 0 });
  s.ap.setSettings({ practice: 0 }, "owner"); // no play money either
  await s.ap.tick();
  await s.run("09:15", "09:35", 498);
  await s.run("09:36", "09:44", 502.1);
  const [p] = s.ap.proposals({ days: 0 });
  assert.equal(p.status, "blocked");
  assert.equal(p.qty, 0);
  assert.equal(p.ticket, null);
  assert.ok(p.reasons.some((/** @type {{ level: string; text: string; }} */ r) => r.level === "block" && /Set your trading capital/.test(r.text)));
  assert.equal(s.sent.length, 0);
  assert.throws(() => s.ap.decide(p.id, "opened"), { code: "invalid" });
  // an allowed one can be opened or ignored
  const t = desk();
  await t.ap.tick();
  await t.run("09:15", "09:35", 498);
  await t.run("09:36", "09:44", 502.1);
  const [q] = t.ap.proposals({ days: 0 });
  assert.equal(t.ap.decide(q.id, "opened", "owner").response.action, "opened");
  assert.equal(t.ap.decide(q.id, "ignored", "owner").response.action, "ignored");
  assert.throws(() => t.ap.decide(q.id, "place"), { code: "invalid" });
  assert.throws(() => t.ap.decide("nope", "opened"), { code: "not_found" });
});

test("the risk guard's lock stops proposals; a results day for the stock cuts the size; a holiday means no watching", async () => {
  const s = desk();
  s.ap.trading = /** @type {any} */ ({ positions: async () => (/** @type {any} */ ({ net: [] })), riskStatus: async () => (/** @type {any} */ ({ standing: { locked: true, lock: { reason: "the daily loss limit was reached" } } })) });
  await s.ap.tick();
  await s.run("09:15", "09:35", 498);
  await s.run("09:36", "09:44", 502.1);
  const [p] = s.ap.proposals({ days: 0 });
  assert.equal(p.status, "blocked");
  assert.ok(p.reasons.some((/** @type {{ text: string; }} */ r) => /locked the day: the daily loss limit was reached/.test(r.text)));

  const t = desk();
  t.ap.addEvent({ date: DAY, kind: "results", symbols: ["ABC"], time: "15:45" }, "owner");
  await t.ap.tick();
  const pb = await t.ap.playbook("ABC", { withAccount: true });
  assert.equal(surely(pb.events).today.noOvernight, true);
  assert.ok(surely(pb.scenarios.find((x) => x.id === "break-long")).sizeFactor <= 0.43, "results today and the expiry: ×0.5 × ×0.85");
  assert.ok(surely(pb.events).today.events.some((e) => e.source === "yours"));
  assert.throws(() => t.ap.addEvent({ date: "tomorrow", kind: "fed" }), { code: "invalid" });
  const ev1 = t.ap.customEvents()[0];
  t.ap.removeEvent(ev1.id);
  assert.equal(t.ap.customEvents().length, 0);
  assert.throws(() => t.ap.removeEvent("nope"), { code: "not_found" });

  const h = desk();
  h.clock.t = istMs("2026-11-10", "09:50"); // Diwali Balipratipada
  assert.deepEqual(await h.ap.watch(), { watched: 0 });
  h.m.state = "none";
  h.clock.t = istMs(DAY, "09:50");
  assert.deepEqual(await h.ap.watch(), { watched: 0 }, "no Zerodha: nothing to watch");
});

test("a stock's results day is known from the companies' own filings, without typing it; a date the owner typed stays (30 Dec 2026)", async () => {
  const t = desk();
  const out = { at: null };
  const next = dayAfter(DAY);
  t.ap.filed = () => [
    { symbol: "ABC", date: DAY, title: "Financial Results", results: true, outAt: out.at },
    { symbol: "XYZ", date: DAY, title: "Fund Raising", results: false, outAt: null },
    { symbol: "LMN", date: next, title: "Financial Results/Dividend", results: true, outAt: null },
  ];
  t.clock.t = istMs(DAY, "10:00");
  const on = async (/** @type {string | null | undefined} */ sym, date = DAY) => ev.eventsOn((await t.ap.events({ days: 5, symbols: [surely(sym)] })).filter((e) => e.kind === "custom"), date, sym);
  const a = await on("ABC");
  assert.deepEqual([a.top, a.avoidNew, a.sizeFactor, a.events[0].source], ["Results", false, 0.5, "filing"], "the hour is not known: a smaller size, not a closed day");
  const x = await on("XYZ");
  assert.deepEqual([x.top, x.avoidNew, x.sizeFactor, x.noOvernight], ["Board meeting", false, 0.75, false]);
  assert.match(x.events[0].advice, /outcome can move the stock at any minute.*Fund Raising/);
  const l = await on("LMN");
  assert.deepEqual([l.top, l.noOvernight, l.avoidNew], ["Results", true, false], "results tomorrow: nothing carried over tonight");
  assert.deepEqual((await on("SBIN")).events, []);
  assert.equal((await t.ap.events({ days: 5 })).filter((e) => e.source === "filing").length, 3, "without a name: every stock's");
  out.at = /** @type {any} */ (istMs(DAY, "10:20"));
  assert.deepEqual([(await on("ABC")).sizeFactor, (await on("ABC")).top], [0.5, "Results out at 10:20"]);
  // the owner's own entry for the same stock and day is the one that counts
  t.ap.addEvent({ date: DAY, kind: "results", symbols: ["ABC"], time: "15:45" }, "owner");
  const both = await on("ABC");
  assert.deepEqual(both.events.map((e) => e.source), ["yours"]);
  assert.equal(both.avoidNew, true);
  assert.match(both.events[0].advice, /Results today at 15:45 IST/);
  t.ap.filed = () => {
    throw new Error("not read");
  };
  assert.equal((await on("LMN")).events.length, 0);
});

test("every proposal is graded on the minute bars to its stop, its target or 3:15, in R after costs — and the record is kept", async () => {
  const s = desk();
  await s.ap.tick();
  await s.run("09:15", "09:35", 498);
  await s.run("09:36", "09:44", 502.1);
  const [p] = s.ap.proposals({ days: 0 });
  // the price climbs to the first target
  for (let x = 585; x <= 600; x += 1) s.put(`${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`, 505 + (x - 585) * 0.4, 0.3);
  s.clock.t = s.at("10:05");
  assert.equal(await s.ap.grade(), 1);
  const g = s.ap.proposals({ days: 0 })[0];
  assert.equal(g.outcome.how, "target");
  assert.equal(g.outcome.price, 510);
  assert.ok(g.outcome.r > 1.4 && g.outcome.r < 1.6, `R ${g.outcome.r}`);
  const L = s.ap.learned();
  assert.equal(L.overall.n, 1);
  assert.equal(L.byScenario["break-long"].n, 1);
  assert.equal(L.byScenario["break-long"].paused, false);
  assert.equal(await s.ap.grade(), 0, "graded once");
  // a minute that touches both the stop and the target is a loss
  const t = desk();
  await t.ap.tick();
  await t.run("09:15", "09:35", 498);
  await t.run("09:36", "09:44", 502.1);
  t.bars.push({ t: t.at("09:46"), o: 503, h: 511, l: 496, c: 505 });
  t.clock.t = t.at("09:50");
  await t.ap.grade();
  assert.equal(t.ap.proposals({ days: 0 })[0].outcome.how, "stop");
  assert.ok(t.ap.proposals({ days: 0 })[0].outcome.r <= -1);
  // nothing resolved by 3:15: out at the last price
  const u = desk();
  await u.ap.tick();
  await u.run("09:15", "09:35", 498);
  await u.run("09:36", "09:44", 502.1);
  for (let x = 585; x <= 915; x += 5) u.put(`${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`, 503.5, 0.4);
  u.clock.t = u.at("15:16");
  await u.ap.grade();
  assert.equal(u.ap.proposals({ days: 0 })[0].outcome.how, "time");
});

test("a setup whose recent proposals lost money is paused, and what it has measured is written for the AI", async () => {
  const s = desk();
  const recs = [];
  for (let i = 0; i < 14; i += 1) {
    const day = `2026-10-${String(1 + i).padStart(2, "0")}`;
    recs.push({ id: `${day}|ABC|break-long`, date: day, createdAt: `${day}T04:30:00.000Z`, symbol: "ABC", scenario: "break-long", label: "x", side: "long", status: "new", entry: 500, stop: 495, targets: [510], riskPerShare: 5, qty: 100, outcome: { how: "stop", price: 495, r: i < 2 ? 1.5 : -1.1, at: `${day}T08:00:00.000Z` } });
  }
  s.docs.putItems(COLLECTION, recs);
  const fresh = new Autopilot(/** @type {any} */ ({ market: s.m, docs: s.docs, playbook: { setSection: (/** @type {any} */ h, /** @type {any} */ b) => s.written.push(/** @type {any} */ /** @type {any} */ ((/** @type {any} */ ({ h, b })))) }, now: () => s.clock.t, log: { log() {}, error() {} } }));
  const L = fresh.relearn();
  assert.equal(L.byScenario["break-long"].n, 14);
  assert.equal(L.byScenario["break-long"].paused, true);
  assert.ok(L.byScenario["break-long"].avgR < -0.15);
  assert.equal(surely(s.written.at(-1)).h, "## What the autopilot has measured (written by itself after every close)");
  assert.match(surely(s.written.at(-1)).b, /Autopilot proposals graded so far: 14.*break-long: 14 proposals.*paused/s);
  assert.ok(!/guarantee|sure shot|risk-free|always wins|never loses/i.test(surely(s.written.at(-1)).b));
  // and the paused setup is refused when it fires
  s.ap._learn = L;
  s.docs.write("autopilot/learn.json", L);
  await s.ap.tick();
  await s.run("09:15", "09:35", 498);
  await s.run("09:36", "09:44", 502.1);
  const p = s.ap.proposals({ days: 0 })[0];
  assert.equal(p.status, "blocked");
  assert.ok(p.reasons.some((/** @type {{ text: string; }} */ r) => /Paused: this setup's last 12 proposals averaged/.test(r.text)));
});

test("settings are the owner's, cleaned, and the board shows the day: events, the record and the calibration", async () => {
  const s = desk();
  const set = s.ap.setSettings({ capital: 2000000, riskPct: 0.25, exclude: ["tcs", "bad sym!"], on: true, notify: false }, "owner");
  assert.equal(set.capital, 2000000);
  assert.equal(set.riskPct, 0.25);
  assert.deepEqual(set.exclude, ["TCS"]);
  assert.equal(set.notify, false);
  s.ap.setSettings({ on: false }, "owner");
  await s.ap.tick();
  assert.equal(s.ap._prep.size, 0, "switched off: it does nothing");
  s.ap.setSettings({ on: true }, "owner");
  const cal = await s.ap.recalibrate();
  assert.equal(cal.available, true);
  const b = await s.ap.board({ withAccount: true });
  assert.equal(b.settings.capital, 2000000);
  assert.equal(b.today.date, DAY);
  assert.equal(b.today.tradingDay, true);
  assert.deepEqual(b.universe, ["ABC"]);
  assert.ok(b.events.some((e) => /expiry/.test(e.title)));
  assert.equal(b.calibration.available, true);
  assert.equal((await s.ap.board({ withAccount: false })).proposals.length, 0);
  assert.deepEqual((await s.ap.board({ withAccount: false })).settings, { on: true }, "an admin who is not the owner sees no capital");
});

test("30 Dec 2026: the outlook is graded once a day after the close, and a restart does not grade it again", async () => {
  const s = desk();
  s.clock.t = istMs(DAY, "16:00");
  let runs = 0;
  const grade = s.ap.recalibrate.bind(s.ap);
  s.ap.recalibrate = () => ((runs += 1), grade());
  await s.ap.tick();
  assert.equal(runs, 1);
  s.ap._calibAt = 0; // as a new process begins
  s.ap._cal = null;
  await s.ap.tick();
  assert.equal(runs, 1, "graded a moment ago, by the server that was here before");
});

/* ------------------------------------------------------------- practice money and the record of every trigger (31 Dec 2026) */

const REC = require("../pilotrecord");

test("with no capital set the proposals are made on play money: sized on it, no ticket, no message, and the account is never read", async () => {
  const s = desk({ capital: 0 });
  assert.equal(s.ap.settings().practice, 20000, "unless the owner changes it");
  assert.equal(s.ap.settings().capital, 0, "the desk's own sizes (tradecore.js) still see that no capital is set");
  s.ap.trading = /** @type {any} */ ({ positions: async () => assert.fail("the real account"), riskStatus: async () => assert.fail("the real account") });
  await s.ap.tick();
  await s.run("09:15", "09:35", 498);
  await s.run("09:36", "09:44", 502.1);
  const p = s.ap.proposals({ days: 0 }).find((x) => x.scenario === "break-long");
  assert.deepEqual([p.status, p.practice, p.ticket], ["new", true, null]);
  assert.ok(p.qty >= 1 && p.valueRs <= 5000 && p.riskRs <= 100, `${p.qty} shares, ₹${p.valueRs}, risk ₹${p.riskRs}: a quarter and half a percent of ₹20,000`);
  assert.equal(s.sent.length, 0);
  assert.equal(surely((await s.ap.playbook("ABC", { withAccount: true })).sizing).practice, true);
  // a losing setup goes on practising, and says what would happen with real money
  const t = desk({ capital: 0 });
  t.ap._learn = { byScenario: { "break-long": { n: 30, avgR: -0.3, paused: true } }, overall: null };
  await t.ap.tick();
  await t.run("09:15", "09:35", 498);
  await t.run("09:36", "09:44", 502.1);
  const q = t.ap.proposals({ days: 0 }).find((x) => x.scenario === "break-long");
  assert.equal(q.status, "new");
  assert.ok(q.reasons.some((/** @type {{ text: string; }} */ r) => /With real capital it would be paused/.test(r.text)));
  // real capital: the account is read again and the ticket is there
  const u = desk();
  await u.ap.tick();
  await u.run("09:15", "09:35", 498);
  await u.run("09:36", "09:44", 502.1);
  const w = u.ap.proposals({ days: 0 }).find((x) => x.scenario === "break-long");
  assert.ok(w.practice === false && w.ticket && w.qty > p.qty);
});

const NO_CAPITAL = [{ level: "block", text: "Set your trading capital in the autopilot settings: without it a safe size cannot be worked out." }];
const past = (/** @type {string} */ date, /** @type {string} */ symbol, /** @type {{ scenario?: any }} */ o = {}) => ({ id: `${date}|${symbol}|${o.scenario || "break-long"}`, date, createdAt: `${date}T04:15:00.000Z`, symbol, scenario: "break-long", label: "x", side: "long", status: "blocked", price: 500.5, entry: 500, stop: 495, targets: [510, 515], riskPerShare: 5, qty: 0, sizeFactor: 0, sizeNotes: [], reasons: NO_CAPITAL, outcome: null, ...o });

test("refused triggers are followed on their own day's bars once it is over; a day without bars is asked for no more than it must be", async () => {
  const s = desk({ capital: 0 });
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const asked = [];
  s.m.minuteBarsBetween = async (sym, from, to) => {
    const date = new Date(from + 19800000).toISOString().slice(0, 10);
    asked.push(`${date} ${sym}`);
    if (sym === "GONE") throw new Error("no such stock");
    if (sym === "EMPTY") return [];
    const up = sym === "UP";
    return Array.from({ length: 300 }, (_, i) => ({ t: istMs(date, "09:15") + i * 60000, o: 500, h: up && i > 60 ? 511 : 501, l: up || i < 60 ? 499 : 494, c: 500 })).filter((b) => b.t >= from && b.t <= to);
  };
  s.docs.putItems(COLLECTION, [past("2026-11-12", "UP"), past("2026-11-12", "UP", { scenario: "orb-up" }), past("2026-11-12", "DOWN"), past("2026-11-12", "GONE"), past("2026-11-12", "EMPTY"), past(DAY, "UP")]);
  const ap = new Autopilot(/** @type {any} */ ({ market: s.m, docs: s.docs, now: () => s.clock.t, log: { log() {}, error() {} } }));
  s.clock.t = s.at("11:00");
  assert.equal(await ap.gradeRefused(), 4);
  assert.deepEqual(asked, ["2026-11-12 UP", "2026-11-12 GONE", "2026-11-12 EMPTY", "2026-11-12 DOWN"], "one request a stock and day; today is not over");
  const got = (/** @type {string} */ id) => ap._recs().get(id).would;
  assert.equal(got("2026-11-12|UP|break-long").how, "target");
  assert.ok(got("2026-11-12|UP|break-long").r < 9.5 / 5.5 && got("2026-11-12|UP|break-long").r > 1.5, "from ₹500.50, the price it fired at, after costs");
  assert.equal(got("2026-11-12|DOWN|break-long").how, "stop");
  assert.equal(got("2026-11-12|EMPTY|break-long").how, "none");
  await ap.gradeRefused();
  await ap.gradeRefused();
  assert.equal(asked.length, 5, "one more try for the one that failed, then no more");
  const L = ap.learned();
  assert.equal(L.byScenario["break-long"].n, 2);
  assert.equal(L.overall.n, 2, "the opening-range break of the same move is not a second trade");
  assert.equal(L.practice.trades, 2);
  const r = ap.record();
  assert.deepEqual([r.fired, r.graded, r.refusedFor.capital], [6, 3, 6]);
  assert.ok(!/UP|DOWN|20000|₹/.test(JSON.stringify(r)), "the live report names no stock and no amount");
});

test("a refusal that rejects the trade itself is kept out of the record; the older records' reasons are read from their words", () => {
  const block = (/** @type {string} */ text) => [{ level: "block", text }];
  assert.equal(REC.counts(past("2026-11-12", "A")), true);
  assert.equal(REC.counts(past("2026-11-12", "A", /** @type {any} */ ({ reasons: [...NO_CAPITAL, ...block("The first target pays 1.2× the risk; the minimum is 1.5×.")] }))), false);
  assert.equal(REC.counts(past("2026-11-12", "A", /** @type {any} */ ({ reasons: block("An announcement window: no new trades around it.") }))), false);
  assert.equal(REC.counts(past("2026-11-12", "A", /** @type {any} */ ({ sizeNotes: ["its replayed record lost money (-0.2R over 30 sessions) — not proposed"] }))), false);
  assert.equal(REC.codeOf(/** @type {any} */ ({ text: "One share risks ₹120, more than the whole budget for this trade (₹100)." })), "share");
  assert.equal(REC.codeOf(/** @type {any} */ ({ code: "quota", text: "x" })), "quota");
  assert.ok(Math.abs(REC.factorOf(past("2026-11-12", "A", /** @type {any} */ ({ sizeNotes: ["events today ×0.5", "against the trend ×0.6"] }))) - 0.3) < 1e-9);
});

test("practice money keeps the gate's limits and pays the charges of small orders; a set-up that loses over twenty sessions is paused", () => {
  const res = (/** @type {number} */ r, /** @type {number} */ gross, /** @type {number} */ end) => ({ how: gross > 0 ? "target" : "stop", price: 0, gross, net: gross / 5 - 0.12, r, end });
  const day = (/** @type {number} */ i) => `2026-10-${String(1 + i).padStart(2, "0")}`;
  const list = Array.from({ length: 22 }, (_, i) => past(day(i), "A", /** @type {any} */ ({ would: res(i % 4 ? -1.1 : 1.3, i % 4 ? -5 : 7, Date.parse(`${day(i)}T05:00:00Z`)) })));
  const p = REC.practise(list, /** @type {any} */ ({ ...require("../risk-gate").DEFAULTS, capital: 20000 }));
  assert.deepEqual([surely(p).trades, surely(p).sessions], [22, 22]);
  const cost = 0.146 * 5.005; // ₹ a share on an order of about ₹4,500
  assert.ok(Math.abs(surely(p).rs - 9 * (6 * 7 - 16 * 5 - 22 * cost)) < 3, `nine shares each time: ₹${surely(p).rs}`);
  assert.ok(surely(p).pct < 0 && surely(p).fallPct > 0 && surely(p).worstDayPct < 0);
  assert.equal(REC.practise(list, /** @type {any} */ ({ ...require("../risk-gate").DEFAULTS, capital: 0 })), null);
  // the day's quota and the price of one share
  const many = Array.from({ length: 9 }, (_, i) => past("2026-10-01", `S${i}`, /** @type {any} */ ({ would: res(-1.1, -5, Date.parse("2026-10-01T04:15:00Z") - 1) })));
  assert.deepEqual(surely(REC.practise(many, /** @type {any} */ ({ ...require("../risk-gate").DEFAULTS, capital: 20000 }))).left, { quota: 3 });
  assert.deepEqual(surely(REC.practise([past("2026-10-01", "BIG", /** @type {any} */ ({ entry: 9000, price: 9000, stop: 8950, targets: [9100], would: res(1, 90, 0) }))], /** @type {any} */ ({ ...require("../risk-gate").DEFAULTS, capital: 20000 }))).left, { share: 1 });
  const s = desk({ capital: 0 });
  s.docs.putItems(COLLECTION, list.map((r, i) => ({ ...r, would: { .../** @type {import("./helpers/surely").With<typeof r, "would">} */ (r).would, r: i % 2 ? -0.2 : 0.1, net: i % 2 ? -0.1 : 0.05 } })));
  const L = new Autopilot(/** @type {any} */ ({ market: s.m, docs: s.docs, now: () => s.clock.t, log: { log() {}, error() {} } })).relearn();
  assert.deepEqual([L.byScenario["break-long"].proof, L.byScenario["break-long"].paused], ["losing", true], "a small loss, but on 22 sessions");
});

test("two stocks are compared day against the same day, also when one copy is a session behind (31 Dec 2026)", async () => {
  const { Autopilot } = require("../autopilot");
  const a = series({ seed: 5, noise: 1 }).map((b, i) => ({ t: new Date(Date.parse("2026-01-01T00:00:00Z") + i * 86400000).toISOString(), c: b.c }));
  const daily = { ONE: a, TWIN: a.slice(0, -1) };
  const self = { market: { daily: async (/** @type {string | number} */ s) => ({ candles: daily[/** @type {keyof typeof daily} */ (s)] || [] }) }, _closes: Autopilot.prototype._closes };
  const corr = await Autopilot.prototype._corrFor.call(self, "ONE", ["TWIN", "NONE"]);
  assert.equal(corr("ONE", "TWIN"), 1);
  assert.equal(corr("ONE", "NONE"), null, "no days in common: not known");
  assert.equal(corr("ONE", "OTHER"), null);
});

test("31 Dec 2026: the ideas nearest to an edge are picked by their own record, never by name", () => {
  const now = istMs(DAY, "10:00");
  const su = (/** @type {string} */ id, o = {}) => ({ id, name: id, side: "long", entry: 100, stop: 99, target: 102, ...o });
  const rows = [
    { symbol: "AAA", f: { last: 100.1, setups: [su("gap-go"), su("orb")] } },
    { symbol: "BBB", f: { last: 100.1, setups: [su("gap-go", { again: true })] } },
    { symbol: "CCC", f: { last: 100.1, setups: [su("gap-go")] } },
    { symbol: "DDD", f: null },
  ];
  const bench = [{ id: "setup:gap-go", avgR: 0.24, n: 111, verdict: "not proven" }, { id: "setup:orb", avgR: -0.1, n: 5000, verdict: "loses money" }];
  const call = (/** @type {string} */ symbol, /** @type {number} */ side, o = {}) => ({ symbol, side, at: now - 60000, entry: 200, stop: 200 - 2 * side, target: 200 + 4 * side, outcome: null, live: { last: 199.9, hit: null }, ...o });
  const calls = [call("SH", -1), call("LO", 1), call("OLD", -1, { at: now - 600000 }), call("HIT", -1, { live: { last: 1, hit: "stop" } })];
  const got = REC.nearIdeas(/** @type {any} */ ({ bench, rows, calls, sides: { long: { avgR: -0.2, n: 100 }, short: { avgR: 0.23, n: 108 } }, now, bar: (/** @type {string} */ s) => (s === "CCC" ? { text: "x" } : null) }));
  assert.deepEqual(got.map((x) => `${x.symbol} ${x.side} ${x.id}`), ["AAA long near-gap-go", "SH short near-day-short"]);
  assert.deepEqual(REC.nearIdeas({ now }), []);
  assert.deepEqual(REC.nearIdeas({ bench: [], rows, calls, sides: { short: { avgR: 0.4, n: 12 } }, now }), [], "a dozen calls are no record");
});

test("31 Dec 2026: practice money goes only to those ideas; the other triggers are followed without it, and real capital changes nothing", async () => {
  const s = desk({ capital: 0 });
  const idea = { id: "near-gap-go", label: "Gap and go (near an edge)", symbol: "ABC", side: "short", entry: 498, stop: 500, target: 495, price: 498, why: "its record" };
  s.ap.near = () => [idea];
  await s.ap.tick();
  await s.run("09:15", "09:35", 498);
  const p = s.ap.proposals({ days: 0 }).find((x) => x.scenario === "near-gap-go");
  assert.deepEqual([p.status, p.practice, p.ticket, p.targets[0]], ["new", true, null, 495]);
  await s.run("09:36", "09:44", 502.1);
  const all = s.ap.proposals({ days: 0 });
  assert.equal(all.filter((x) => x.scenario === "near-gap-go").length, 1, "once a day");
  const brk = all.find((x) => x.scenario === "break-long");
  assert.equal(brk.status, "blocked");
  assert.equal(REC.codeOf(brk.reasons.find((/** @type {{ level: string; }} */ r) => r.level === "block")), "watch");
  assert.equal(REC.counts(brk), true, "it is still graded in the record");
  await s.ap.grade();
  assert.equal(s.ap.learned().near.all.n, 1);
  assert.equal(surely(s.ap.record().near).n, 1);
  const u = desk();
  u.ap.near = () => assert.fail("not asked with real capital");
  await u.ap.tick();
  await u.run("09:15", "09:35", 498);
  await u.run("09:36", "09:44", 502.1);
  assert.equal(u.ap.proposals({ days: 0 }).find((x) => x.scenario === "break-long").status, "new");
});

test("31 Dec 2026: the kind of day says what choosing by it has been worth, and nothing before it is measured", () => {
  const row = { id: "stack", avgR: -0.099, n: 689, sessions: 184, verdict: "not proven" };
  assert.match(REC.kindSaid([row]), /-0.099R a trade after costs over 689 replayed trades in 184 sessions \(not proven\)\. So it picks no trade here/);
  assert.doesNotMatch(REC.kindSaid([{ ...row, avgR: 0.2, verdict: "proven" }]), /picks no trade/);
  assert.equal(REC.kindSaid([]), "");
  assert.equal(REC.kindSaid(undefined), "");
});
