"use strict";
// The paper robot: the Level Book (what each level has done), the gate and the rulebook, running a
// position, what became of each best moment, the mistakes and the corrections, the comparison with the
// trader's real day, and the service that ties them together. Everything is faked: no network, no broker.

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
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const present = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};
const fs = require("fs");
const os = require("os");
const path = require("path");

const L = require("../robot/levels");
const E = require("../robot/engine");
const I = require("../robot/improve");
const T = require("../robot/trial");
const C = require("../robot/compare");
const { PaperRobot } = require("../robot/service");
const { FileDocs, COLLECTIONS } = require("../docs");

const IST = 5.5 * 3600 * 1000;
const at = (/** @type {string} */ date, /** @type {string} */ hhmm, sec = 0) => Date.parse(`${date}T${hhmm}:${String(sec).padStart(2, "0")}+05:30`);
const D = "2026-11-16"; // a Monday

/* ----------------------------------------------------------------------------- the Level Book */

/**
 * 75 five-minute bars from 9:15 through `keys` ([bar, price] points, linear in between).
 * @param {string} date
 * @param {string | any[]} keys
 */
function session(date, keys, { spread = 0.3 } = {}) {
  /** @type {any[]} */
  const bars = [];
  for (let i = 0; i < 75; i += 1) {
    let k = 0;
    while (k + 1 < keys.length - 1 && keys[k + 1][0] <= i) k += 1;
    const [a, pa] = keys[k];
    const [b, pb] = keys[k + 1];
    const c = i <= a ? pa : i >= b ? pb : pa + ((pb - pa) * (i - a)) / (b - a);
    bars.push({ t: at(date, "09:15") + i * 300000, o: c, h: c + spread, l: c - spread, c, v: 1000 });
  }
  return bars;
}

test("the Level Book: a level tested and held pays the bounce, one that gives way pays the break — each with its costs", () => {
  // yesterday: high 105, low 95, close 100 → pdl 95. Today the price falls onto 95 and bounces.
  const prev = { h: 105, l: 95, c: 100 };
  const up = L.studySession(session("2026-11-10", [[0, 100], [8, 100], [14, 95.2], [16, 95], [30, 99], [74, 101]]), prev, { costPct: 0.1, atr5: 0.6 });
  const b = up.trials.find((t) => t.k === "pdl" && t.p === "bounce");
  assert.ok(b, "the first test of yesterday's low was traded");
  assert.equal(b.s, "long");
  assert.ok(b.r > 1 && b.why === "target", `the bounce reached its target: ${JSON.stringify(b)}`);
  // the same level giving way: the price closes well below it, and keeps going
  const down = L.studySession(session("2026-11-11", [[0, 100], [8, 100], [14, 95.2], [16, 94], [30, 90], [74, 88]]), prev, { costPct: 0.1, atr5: 0.6 });
  const bounce = down.trials.find((t) => t.k === "pdl" && t.p === "bounce");
  const brk = down.trials.find((t) => t.k === "pdl" && t.p === "break");
  assert.ok(bounce && bounce.r <= -1 && bounce.why === "stop", "the bounce was stopped out");
  assert.ok(brk && brk.s === "short" && brk.r > 1, "the break paid");
  assert.equal(L.studySession([], prev).trials.length, 0, "no bars, no trials");
  assert.equal(L.studySession(session("2026-11-11", [[0, 100], [74, 100]]), /** @type {any} */ (null)).trials.length, 0, "no levels without yesterday");
});

test("the book adds sessions up, shrinks a stock's own record towards the pooled one, and ranks tomorrow's levels", () => {
  const mkSession = (/** @type {string} */ date, /** @type {number} */ wins, /** @type {number} */ n, /** @type {number} */ perR) => ({ date, pooled: { "pdl|bounce|long": [n, wins, perR * n] }, stock: { AAA: { "pdl|bounce|long": [2, 2, 3] } }, lasts: { AAA: { h: 105, l: 95, c: 100, atr5: 0.6 } } });
  const list = Array.from({ length: 12 }, (_, i) => mkSession(`2026-11-${String(i + 2).padStart(2, "0")}`, 6, 10, 0.2));
  const book = L.buildBook(list);
  assert.equal(book.sessions, 12);
  assert.equal(book.pooled["pdl|bounce|long"][0], 120);
  const e = present(L.edge(book, "AAA", "pdl", "bounce", "long"));
  assert.ok(e.n === 24 && e.pooledN === 120, "the stock's own tests and the pooled ones");
  assert.ok(e.ev > 0.2 && e.ev < 3 / 2 + 0.01, "the stock's own +1.5R a test is shrunk towards the pooled +0.2R");
  assert.equal(L.edge(book, "AAA", "pdh", "bounce", "short"), null, "a kind with too few tests has no edge");
  const rows = L.suggestFor(book, "AAA", { h: 105, l: 95, c: 100, atr5: 0.6 });
  const top = rows[0];
  assert.equal(top.kind, "pdl");
  assert.equal(top.play, "bounce");
  assert.equal(top.side, "long");
  assert.ok(top.entry === 95 && top.stop < top.entry && top.target > top.entry);
  assert.match(top.trigger, /falls to 95/);
});

test("skill is counted out of sample, and graduation needs fifteen sessions and a real gap over the average level", () => {
  const days = Array.from({ length: 18 }, (_, i) => {
    const date = `2026-10-${String(i + 5).padStart(2, "0")}`;
    return { date, pooled: { "pdl|bounce|long": [10, 6, 3] }, stock: { AAA: { "pdl|bounce|long": [8, 6, 6.4], "p|bounce|long": [8, 2, -4] } }, lasts: { AAA: { h: 105, l: 95, c: 100, atr5: 0.6 } } };
  });
  const series = L.skillSeries(days);
  assert.equal(series.filter((x) => x.evaluated).length, 13, "the first five sessions have no book before them");
  const ev = series.filter((x) => x.evaluated);
  assert.ok(ev.every((x) => /** @type {NonNullable<typeof x.triggered>} */ (x.triggered) > 0 && /** @type {NonNullable<typeof x.gap>} */ (x.gap) > 0), "the chosen level beat the average one each session");
  const early = L.graduation(series.slice(0, 8), 8, { sessions: 15 });
  assert.equal(early.state, "learning");
  assert.match(early.text, /8 of 15 sessions studied/);
  // 31 Dec 2026: ahead of the average level is not enough: twenty sessions of its own, a profit after costs, and a t of 3
  const soon = L.graduation(series, 18, { sessions: 15 });
  assert.deepEqual([soon.state, /** @type {NonNullable<typeof soon.meanGap>} */ (soon.meanGap) > 0, soon.better >= 6], ["not-yet", true, true]);
  assert.match(soon.text, /that is not proof they pay\. Its suggestions themselves made .* over 13 sessions; it needs twenty/);
  const wobble = (/** @type {number} */ sign) =>
    L.skillSeries(
      Array.from({ length: 32 }, (_, i) => ({ ...days[0], date: new Date(Date.UTC(2026, 9, 5 + i)).toISOString().slice(0, 10), stock: { AAA: { "pdl|bounce|long": [8, 6, sign * (6 + (i % 3))], "p|bounce|long": [8, 2, sign * 6 - 10] } } }))
    );
  const grad = L.graduation(wobble(1), 32, { sessions: 15 });
  assert.equal(grad.state, "graduated");
  assert.ok(/** @type {NonNullable<typeof grad.meanGap>} */ (grad.meanGap) > 0 && grad.better >= 6 && /** @type {NonNullable<typeof grad.net>} */ (grad.net) > 0 && /** @type {NonNullable<typeof grad.t>} */ (grad.t) >= 3);
  assert.match(grad.text, /Its suggestions themselves made \+0\.\d+R a test over 27 sessions\./);
  // the same sessions with the chosen level doing worse than the rest: not graduated
  const flip = days.map((d) => ({ ...d, stock: { AAA: { "pdl|bounce|long": [8, 0, -8], "p|bounce|long": [8, 8, 8] } } }));
  assert.notEqual(L.graduation(L.skillSeries(flip), 18, { sessions: 15 }).state, "graduated");
});

test("a long history is marked exactly as if each session's book were added up afresh, past the book's window too", () => {
  // 31 Dec 2026: the book of every session was added up again from the 120 before it: 4.5 s with every page waiting
  let seed = 11;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  /**
   * @type {string[]}
   */
  /** @type {any[]} */
  const keys = [];
  for (const k of L.PRE_OPEN) for (const play of Object.keys(L.PLAYS)) for (const side of ["long", "short"]) keys.push(`${k}|${play}|${side}`);
  const days = Array.from({ length: L.WINDOW + 25 }, (_, i) => {
    const day = { date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), pooled: /** @type {Record<string, any>} */ ({}), stock: /** @type {Record<string, any>} */ ({}), lasts: /** @type {Record<string, any>} */ ({}) };
    for (const sym of ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF", "GGG", "HHH"]) {
      if (rnd() < 0.1) continue; // a stock without bars that day
      const c = 100 + rnd() * 900;
      day.lasts[sym] = { h: c * 1.01, l: c * 0.99, c, atr5: c * 0.002 };
      day.stock[sym] = {};
      for (const key of keys) {
        if (rnd() < 0.4) continue;
        const n = 1 + Math.floor(rnd() * 3);
        const v = [n, Math.floor(rnd() * (n + 1)), Math.round((rnd() * 3 - 1.4) * 1000) / 1000];
        day.stock[sym][key] = v;
        const a = day.pooled[key] || (day.pooled[key] = [0, 0, 0]);
        v.forEach((x, j) => (a[j] += x));
      }
    }
    if (i % 37 === 9) delete /** @type {Record<string, unknown>} */ (day).lasts; // a session with no levels to draw from: not marked, still part of later books
    return day;
  });
  const series = L.skillSeries(days.slice().reverse()); // in any order
  assert.equal(series.length, days.length);
  let marked = 0;
  days.forEach((s, i) => {
    const x = series[i];
    assert.equal(x.date, s.date);
    assert.equal(x.sessionsBefore, i);
    if (i < 5 || !s.lasts) return assert.equal(x.evaluated, false);
    const picked = L.suggestAll(L.buildBook(days.slice(0, i)), s.lasts, { top: 2, limit: 60 });
    let n = 0;
    let sr = 0;
    for (const r of picked) {
      const a = (s.stock[r.symbol] || {})[r.key];
      if (a) {
        n += a[0];
        sr += a[2];
      }
    }
    assert.deepEqual([x.suggested, x.triggered, x.sumR], [picked.length, n, Math.round(sr * 1000) / 1000], `session ${i} (${s.date})`);
    marked += 1;
  });
  assert.ok(marked > L.WINDOW, "sessions past the window were marked too, each with its oldest session taken out of the book again");
});

test("a live entry's nearest level is named, within a third of an ATR", () => {
  const f = { pdh: 105, pdl: 95, orh: 101, orl: 99, vwap: 100.2, pivots: { p: 100, r1: 104, s1: 96 } };
  assert.equal(present(L.nearestLevel(f, 100.15, 0.5)).kind, "vwap");
  assert.equal(present(L.nearestLevel(f, 96.1, 0.5)).kind, "s1");
  assert.equal(L.nearestLevel(f, 102.5, 0.5), null, "nothing close");
});

/* ------------------------------------------------------------------------------- the rulebook */

const pick = (o = {}) => ({ symbol: "SBIN", side: "long", eligible: true, score: 60, agree: 0.8, plan: { side: "long", entry: 100, stop: 99, t1: 101.5, t2: 102.5, risk: 1, level: { name: "R1", roomR: 2 } }, reasons: [{ text: "above VWAP" }], ai: null, ...o });
const ctxAt = (/** @type {string} */ hhmm, o = {}) => ({ now: at(D, hhmm), openSymbols: new Set(), open: 0, today: 0, dayNetPct: 0, lastClosed: {}, date: D, lean: null, levelEdge: null, ...o });

test("the gate: every check in order, and the first that fails is the reason written down", () => {
  const r = E.clampRules({});
  assert.deepEqual(E.gate(pick(), r, ctxAt("10:30")), { ok: true, why: "" });
  const why = (/** @type {any} */ p, /** @type {any} */ c, rules = r) => E.gate(p, rules, c).why;
  assert.match(why(pick({ eligible: false }), ctxAt("10:30")), /not eligible/);
  assert.match(why(pick({ plan: null }), ctxAt("10:30")), /no priced plan/);
  assert.match(why(pick(), ctxAt("09:20")), /before 9:30/);
  assert.match(why(pick(), ctxAt("14:40")), /too late/);
  assert.match(why(pick(), ctxAt("10:30", { dayNetPct: -1.6 })), /loss limit/);
  assert.match(why(pick(), ctxAt("10:30", { today: 8 })), /trade limit/);
  assert.match(why(pick(), ctxAt("10:30", { open: 3 })), /as many positions/);
  assert.match(why(pick(), ctxAt("10:30", { openSymbols: new Set(["SBIN"]) })), /already holding/);
  assert.match(why(pick(), ctxAt("10:30", { lastClosed: { SBIN: at(D, "10:10") } })), /closed it a moment ago/);
  assert.match(why(pick({ score: 40 }), ctxAt("10:30")), /score 40 is under the 45/);
  assert.match(why(pick({ score: 50 }), ctxAt("12:00")), /under the 53 needed in the midday lull/);
  assert.match(why(pick({ agree: 0.5 }), ctxAt("10:30")), /50% of the engines/);
  assert.match(why(pick({ ai: { keep: false } }), ctxAt("10:30")), /AI's review dropped it/);
  assert.match(why(pick({ plan: { ...pick().plan, level: { name: "R1", roomR: 0.4 } } }), ctxAt("10:30")), /R1 is only 0.4R away/);
  assert.match(why(pick({ plan: { entry: 100, stop: 99.9, t1: 100.15, t2: 100.25, risk: 0.1 } }), ctxAt("10:30")), /charges would take [0-9.]+R of a stopped trade \(the stop is only 0.1% away\)/);
  assert.match(why(pick(), ctxAt("10:30", { levelEdge: { ev: -0.3, pooledN: 90 } })), /Level Book/);
  assert.match(why(pick(), ctxAt("10:30", { lean: -50 }), E.clampRules({ requireMarket: true })), /against the market/);
  // its own corrections close doors
  assert.match(why(pick(), ctxAt("10:30"), E.clampRules({ blockHours: [10] })), /10:00 hour blocked/);
  assert.match(why(pick(), ctxAt("10:30"), E.clampRules({ blockSymbols: { SBIN: "2026-11-20" } })), /kept out of SBIN until 2026-11-20/);
  assert.match(why(pick({ score: 47 }), ctxAt("10:30"), E.clampRules({ sideBump: { long: 5 } })), /under the 50 needed/);
});

test("the rulebook keeps every number inside its bounds", () => {
  const r = E.clampRules({ minScore: 5, giveBackPct: 99, riskPct: 9, sideBump: { long: 99 }, blockHours: [3, 10, 10, 11, 20], capital: 5 });
  assert.equal(r.minScore, 35);
  assert.equal(r.giveBackPct, 60);
  assert.equal(r.riskPct, 1);
  assert.equal(r.sideBump.long, 15);
  assert.deepEqual(r.blockHours, [10, 11]);
  assert.equal(r.capital, 10000);
});

test("a position: sized from the risk, half booked at the first target, the stop to the entry, then the rest out", () => {
  const rules = E.clampRules({ slipPct: 0 });
  const pos = present(E.openPosition(pick(), rules, { now: at(D, "10:30"), id: "t1" }));
  assert.equal(pos.entryAvg, 100);
  assert.equal(present(E.openPosition(pick({ side: "short", score: -60, plan: { entry: 100, stop: 101, t1: 98.5, t2: 97.5, risk: 1 } }), rules, { now: at(D, "10:30"), id: "sc" })).score, 60, "the score kept is the call's strength, not its sign");
  assert.equal(pos.qty, Math.min(Math.floor((1000000 * 0.005) / 1), Math.floor((1000000 * 0.25) / 100)), "risk 0.5% of the capital, capped at a quarter of it in one stock");
  assert.equal(pos.riskRs, pos.qty * 1);
  E.step(/** @type {NonNullable<typeof pos>} */ (pos), 100.5, at(D, "10:31"), rules);
  assert.equal(pos.status, "open");
  E.step(/** @type {NonNullable<typeof pos>} */ (pos), 101.5, at(D, "10:35"), rules);
  assert.equal(pos.t1Hit, true);
  assert.equal(pos.qty, pos.qty0 - Math.round(pos.qty0 / 2));
  assert.ok(pos.stop >= 100, "the stop is at the entry or better after the first target");
  E.step(/** @type {NonNullable<typeof pos>} */ (pos), 102.5, at(D, "10:40"), rules);
  assert.equal(pos.status, "closed");
  assert.equal(pos.why, "target");
  const t = E.finish(/** @type {NonNullable<typeof pos>} */ (pos));
  assert.ok(t.pnl > 0 && t.net < t.pnl && t.charges > 0, "costs come off every trade");
  assert.equal(t.netR, Math.round((t.net / pos.riskRs) * 100) / 100);
  assert.equal(t.peak.price, 102.5);
});


test("the robot's fill: its own 0.03% a side at least, and half the stock's recorded spread where that is wider", () => {
  const COSTS = require("../market/costs");
  const rules = { ...E.DEFAULTS };
  const plain = /** @type {any} */ (E.openPosition(pick(), rules, { now: at(D, "10:30"), id: "a" }));
  try {
    COSTS.useSpreads({ SBIN: [40, 40, 40], TIGHT: [2, 2, 2] });
    const wide = /** @type {any} */ (E.openPosition(pick(), rules, { now: at(D, "10:30"), id: "b" }));
    assert.equal(plain.entryAvg, 100.03);
    assert.equal(wide.entryAvg, 100.2, "a 0.40% spread: 0.20% a side");
    assert.equal(/** @type {any} */ (E.openPosition(pick({ symbol: "TIGHT" }), rules, { now: at(D, "10:30"), id: "c" })).entryAvg, 100.03, "never under the robot's own figure");
  } finally {
    COSTS.useSpreads(null);
  }
});

test("a position: the stop, the trailing stop, the give-back, a flip of the call, the square-off", () => {
  const rules = E.clampRules({ slipPct: 0 });
  const fresh = () => E.openPosition(pick(), rules, { now: at(D, "10:30"), id: "x" });
  let p = fresh();
  E.step(/** @type {NonNullable<typeof p>} */ (p), 98.9, at(D, "10:33"), rules);
  assert.equal(present(p).status, "closed");
  assert.equal(present(p).why, "stop");
  assert.ok(E.finish(/** @type {NonNullable<typeof p>} */ (p)).net < 0);
  // up to +1R: the stop moves to the entry; the price then falls back through it
  p = fresh();
  E.step(/** @type {NonNullable<typeof p>} */ (p), 101, at(D, "10:33"), rules);
  assert.equal(present(p).stop, 100);
  E.step(/** @type {NonNullable<typeof p>} */ (p), 99.9, at(D, "10:36"), rules);
  assert.equal(present(p).why, "break-even");
  // a gain given back: best +1.4R, then half of it is gone
  p = fresh();
  E.step(/** @type {NonNullable<typeof p>} */ (p), 101.4, at(D, "10:33"), rules);
  E.step(/** @type {NonNullable<typeof p>} */ (p), 100.7, at(D, "10:36"), rules);
  assert.equal(present(p).why, "giveback");
  // the trailing stop after the first target
  p = fresh();
  E.step(/** @type {NonNullable<typeof p>} */ (p), 101.5, at(D, "10:33"), rules);
  E.step(/** @type {NonNullable<typeof p>} */ (p), 102.2, at(D, "10:35"), rules);
  assert.ok(present(p).stop > 100, "the stop trails behind the best price");
  E.step(/** @type {NonNullable<typeof p>} */ (p), 101.3, at(D, "10:40"), E.clampRules({ slipPct: 0, giveBackPct: 60 }));
  assert.equal(present(p).status, "closed");
  assert.match(present(p).why, /trail|giveback/);
  // the advisor turning against it
  p = fresh();
  E.step(/** @type {NonNullable<typeof p>} */ (p), 100.1, at(D, "10:33"), rules, { flip: true, reason: "The scanner now has an eligible call on the other side" });
  assert.equal(present(p).why, "flip");
  // 3:15 PM
  p = fresh();
  E.step(/** @type {NonNullable<typeof p>} */ (p), 100.2, at(D, "15:15"), rules);
  assert.equal(present(p).why, "square-off");
  // a short mirrors a long
  const s = present(E.openPosition(pick({ side: "short", plan: { entry: 100, stop: 101, t1: 98.5, t2: 97.5, risk: 1 } }), rules, { now: at(D, "10:30"), id: "s" }));
  E.step(/** @type {NonNullable<typeof s>} */ (s), 97.5, at(D, "10:40"), rules);
  assert.equal(s.status, "closed");
  assert.ok(E.finish(s).pnl > 0);
});

test("what became of the best moment: the robot's trades are classed the way the trader's are, and the 45 minutes after the exit decide 'left early'", () => {
  const rules = E.clampRules({ slipPct: 0 });
  // up, then closed under the entry: a winner turned loser needs a loss
  const p = present(E.openPosition(pick(), rules, { now: at(D, "10:30"), id: "w" }));
  E.step(/** @type {NonNullable<typeof p>} */ (p), 100.7, at(D, "10:32"), rules);
  p.stop = 99.6;
  E.step(/** @type {NonNullable<typeof p>} */ (p), 99.5, at(D, "10:50"), rules);
  const t = E.finish(/** @type {NonNullable<typeof p>} */ (p));
  assert.equal(t.outcome.id, "winner-to-loser", "up 0.7% and closed under the entry");
  const n = E.openPosition(pick(), rules, { now: at(D, "10:30"), id: "n" });
  E.step(/** @type {NonNullable<typeof n>} */ (n), 100.1, at(D, "10:32"), rules);
  E.step(/** @type {NonNullable<typeof n>} */ (n), 98.9, at(D, "10:40"), rules);
  assert.equal(E.finish(/** @type {NonNullable<typeof n>} */ (n)).outcome.id, "never-paid", "a best moment of 0.1% is noise: the price never paid");
  // a real peak that ended in a loss
  const q = present(E.openPosition(pick({ plan: { entry: 100, stop: 98, t1: 103, t2: 104, risk: 2 } }), rules, { now: at(D, "10:30"), id: "w2" }));
  q.peak = { price: 101.2, at: at(D, "10:40"), clock: "10:40" };
  q.stop = 99.4;
  E.step(/** @type {NonNullable<typeof q>} */ (q), 99.3, at(D, "11:00"), E.clampRules({ slipPct: 0, giveBackPct: 60 }));
  assert.equal(E.finish(q).outcome.id, "winner-to-loser");
  // closed small, and the price ran 4R further inside 45 minutes
  const r = E.openPosition(pick(), rules, { now: at(D, "10:30"), id: "e" });
  E.step(/** @type {NonNullable<typeof r>} */ (r), 101.5, at(D, "10:35"), rules);
  E.step(/** @type {NonNullable<typeof r>} */ (r), 101.6, at(D, "10:36"), rules, { flip: true });
  const done = E.finish(/** @type {NonNullable<typeof r>} */ (r));
  done.after = { until: done.exitAt + 45 * 60000, best: null, worst: null };
  E.watchAfter(done, 104, done.exitAt + 20 * 60000);
  assert.equal(E.outcomeOf(done).id, "left-early");
  assert.equal(E.watchAfter(done, 105, done.exitAt + 50 * 60000), false, "the watch ends after 45 minutes");
});

/* ----------------------------------------------------------------------------- the corrections */

let tid = 0;
/**
 * @param {string} date
 */
function trade(date, /** @type {any} */ o = {}) {
  tid += 1;
  const id = `${date}:T${tid}`;
  const base = { id, date, symbol: "SBIN", side: "long", qty0: 100, entryAt: at(date, "10:30"), exitAt: at(date, "11:00"), entryAvg: 100, exitAvg: 100, pnl: 0, net: 0, netR: 0, peakPnl: 0, peakR: 0, hour: 10, score: 60, midday: false, lean: 0, why: "stop", outcome: { id: "scratch", name: "No real move", tone: "flat" }, riskRs: 500 };
  const t = { ...base, ...o };
  if (o.outcomeId) t.outcome = { id: o.outcomeId, name: o.outcomeId, tone: ["winner-to-loser", "gave-back", "left-early", "never-paid"].includes(o.outcomeId) ? "bad" : "good" };
  return t;
}
const sessions = Array.from({ length: 10 }, (_, i) => `2026-11-${String(i + 2).padStart(2, "0")}`);

const many = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 8, 1 + i + 2 * Math.floor(i / 5))).toISOString().slice(0, 10)); // 30 weekdays or so
const wobble = (/** @type {number} */ i) => [0, 0.1, -0.1, 0.05, -0.05][i % 5];
/** Two noon trades a session that lose, two at ten that win. */
const hourly = (/** @type {any[]} */ days, noon = -0.6, ten = 0.5) => days.flatMap((d, /** @type {number} */ i) => [0, 1].flatMap((k) => [trade(d, { hour: 12, netR: noon + wobble(i + k), net: -300, pnl: -250 }), trade(d, { hour: 10, netR: ten + wobble(i + 2 * k), net: 250, pnl: 300, symbol: i % 2 ? "TCS" : "INFY", side: (i + k) % 2 ? "short" : "long" })]));

test("a change is proposed only over 20 trades it touches in 8 sessions, gaining by twice its error; before that it says what is missing", () => {
  const rules = E.clampRules({});
  const few = present(I.candidates({ trades: hourly(many.slice(0, 9)), rules, dates: many.slice(0, 9) }).find((x) => x.key === "hour:12"));
  assert.equal(few.ok, false);
  assert.match(few.text, /Not proven yet: it touches 18 trades over 9 sessions; 20 over 8 are needed/);
  const p = I.propose({ trades: hourly(many.slice(0, 12)), rules, today: "2026-09-17", dates: many.slice(0, 12) });
  const hour = present(p.find((x) => x.key === "hour:12"));
  assert.equal(hour.v, I.VERSION);
  assert.deepEqual([hour.evidence.n, hour.evidence.sessions, hour.evidence.avgR], [24, 12, 0.6]);
  assert.match(hour.why, /keeping those trades out is worth \+0\.6R a trade after charges, over twice its margin of error \(24 trades over 12 sessions\)/);
  assert.equal(E.clampRules(I.applyChanges(rules, hour.changes)).blockHours.includes(12), true);
  assert.ok(p.length <= 2, "at most two a day");
  // two bad sessions are not twenty-four trades: the error is counted by whole sessions
  const lumpy = many.slice(0, 12).flatMap((d, i) => [0, 1].flatMap(() => [trade(d, { hour: 12, netR: i < 2 ? -4 : 0.05 }), trade(d, { hour: 10, netR: 0.3 + wobble(i) })]));
  const l = present(I.candidates({ trades: lumpy, rules, dates: many.slice(0, 12) }).find((x) => x.key === "hour:12"));
  assert.equal(l.ok, false);
  assert.match(l.text, /less than twice its margin of error/);
  // an hour that loses no more than every other hour is not the hour's fault
  const all = present(I.candidates({ trades: hourly(many.slice(0, 12), -0.5, -0.5), rules, dates: many.slice(0, 12) }).find((x) => x.key === "hour:12"));
  assert.match(all.text, /do not lose clearly more than the others/);
  // a part that is on trial, or failed lately, is left alone; one stock is never a rule
  assert.equal(I.propose({ trades: hourly(many.slice(0, 12)), rules, today: "2026-09-17", dates: many.slice(0, 12), corrections: [{ ...hour, status: "trial" }] }).find((x) => x.key === "hour:12"), undefined);
  const sym = many.slice(0, 12).flatMap((d, i) => [trade(d, { symbol: "ZEEL", net: -200, netR: -1 + wobble(i), why: "stop", hour: 10 + (i % 4) }), trade(d, { symbol: "TCS", net: 300, netR: 0.8, hour: 10 + (i % 4) })]);
  assert.ok(I.register(sym, [], many.slice(0, 12)).some((x) => x.id === "symbol:ZEEL"));
  assert.equal(I.candidates({ trades: sym, rules, dates: many.slice(0, 12) }).some((x) => x.key.startsWith("symbol:")), false);
});

/** 75 five-minute bars of a session: up to 100 + `up`, then down to 100 − `down`. */
const updown = (/** @type {string} */ date, /** @type {number} */ up, /** @type {number} */ down) =>
  Array.from({ length: 75 }, (_, i) => {
    const at0 = (/** @type {number} */ k) => (k <= 15 ? 100 : k <= 27 ? 100 + (up * (k - 15)) / 12 : Math.max(100 - down, 100 + up - ((up + down) * (k - 27)) / 12));
    const [o, c] = [at0(i), at0(i + 1)];
    return { t: at(date, "09:15") + i * 300000, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 1 };
  });

test("an exit rule is weighed by running the same trades again on their own bars, with and without it", () => {
  const rules = E.clampRules({});
  const day = many[0];
  const t = trade(day, { entryAvg: 100, stop0: 99, t1: 101.5, t2: 102.5, risk: 1, riskRs: 100, qty0: 100, exitAt: at(day, "12:30") });
  const bars = updown(day, 0.9, 1.2);
  const was = present(T.replay(t, rules, bars));
  const now = present(T.replay(t, E.clampRules({ beR: 0.85 }), bars));
  assert.ok(was < -1, "0.9R up, then the stop: the whole risk and the charges");
  assert.ok(now > -0.3 && now < 0, "the stop at the entry costs only the charges and the slippage");
  assert.equal(T.replay({ ...t, entryAvg: 200, stop0: 199 }, rules, bars), null, "bars on another scale are not used");
  assert.equal(T.replay(t, rules, null), null);

  const trades = many.slice(0, 12).flatMap((d, i) => [0, 1].map((k) => trade(d, { outcomeId: "winner-to-loser", netR: -1, net: -110, pnl: -100, peakPnl: 90, entryAvg: 100, stop0: 99, t1: 101.5, t2: 102.5, risk: 1, riskRs: 100, qty0: 100, hour: 10 + ((i + k) % 5) })));
  const weigh = (/** @type {any} */ barsOf) => I.candidates({ trades: trades, rules, dates: many.slice(0, 12), barsOf }).find((x) => x.key === "winner-to-loser");
  assert.match(present(weigh(() => null)).text, /price history to run these trades again is not there/);
  const good = present(weigh((/** @type {any} */ x) => updown(x.date, 0.9, 1.2 + (x.hour % 3) / 10)));
  assert.equal(good.ok, true);
  assert.equal(good.changes[0].param, "beR");
  assert.match(good.text, /the same trades run again with it is worth \+[\d.]+R a trade after charges/);
  // trades that went on to win after the dip: the sooner stop costs, and is not proposed
  assert.equal(present(weigh((/** @type {any} */ x) => updown(x.date, 0.5, 0.2))).ok, false);
});

/** @param {number | undefined} [days] */
const found = (days, extra = {}) => ({ id: "c1", v: I.VERSION, key: "hour:12", touch: "hour:12", date: many[11], status: "trial", summary: "No entries at 12:00–12:59", changes: [{ op: "add", param: "blockHours", to: 12 }], ...extra });

test("a proposed change is tried on later sessions before it is used: in when it gains there too, dropped when it does not", () => {
  const rules = E.clampRules({});
  const look = (/** @type {number | undefined} */ upTo, /** @type {number | undefined} */ noon) => I.evaluate(/** @type {any} */ ({ corrections: [found()], trades: [...hourly(many.slice(0, 12)), ...hourly(many.slice(12, upTo), noon)], today: many[/** @type {NonNullable<typeof upTo>} */ (upTo) - 1], dates: many.slice(0, upTo), rules }));
  const early = look(16, -0.6);
  assert.equal(early.corrections[0].status, "trial", "eight trades in four sessions decide nothing");
  assert.match(present(early.corrections[0].result).text, /not in use yet/);
  assert.deepEqual([early.starts.length, early.reverts.length], [0, 0]);
  const pass = look(20, -0.4);
  assert.equal(pass.corrections[0].status, "active");
  assert.equal(pass.corrections[0].appliedOn, many[19]);
  assert.equal(pass.starts.length, 1);
  const fail = look(20, 0.3);
  assert.equal(fail.corrections[0].status, "dropped");
  assert.match(present(fail.corrections[0].result).text, /Did not hold on later sessions: −0\.3R a trade after charges, 16 trades over 8 sessions\. Never used\./);
  assert.equal(fail.reverts.length, 0, "it was never in the rulebook");
});

test("a correction in use is measured on the trades it keeps out: kept when it still gains, undone by itself when it does not help or is not shown to", () => {
  const rules = E.clampRules({ blockHours: [12] });
  const c = (/** @type {number} */ netR, /** @type {any[]} */ days) => found(0, { status: "active", appliedOn: many[0], shadow: days.flatMap((date, /** @type {number} */ i) => [{ date, symbol: "SBIN", side: "long", netR: netR + wobble(i) }, { date, symbol: "TCS", side: "long", netR: netR + wobble(i + 1) }]) });
  const look = (/** @type {any} */ cor, /** @type {number} */ n) => I.evaluate(/** @type {any} */ ({ corrections: [cor], trades: [], today: many[n], dates: many.slice(0, n + 1), rules }));
  assert.equal(look(c(-0.4, many.slice(1, 5)), 6).corrections[0].status, "active", "eight trades: not a reason to keep it, nor to undo it");
  const kept = look(c(-0.4, many.slice(1, 11)), 11);
  assert.equal(kept.corrections[0].status, "kept");
  assert.match(present(kept.corrections[0].result).text, /Still gains in use: \+0\.4R a trade after charges, 20 trades over 10 sessions/);
  const undone = look(c(0.3, many.slice(1, 7)), 7);
  assert.equal(undone.corrections[0].status, "reverted", "it keeps winners out: undone at once");
  assert.equal(undone.reverts.length, 1);
  assert.deepEqual(E.clampRules(I.revertChanges(rules, undone.reverts[0].changes)).blockHours, []);
  const long = Array.from({ length: 45 }, (_, i) => `2026-0${i < 25 ? 5 : 6}-${String((i % 25) + 1).padStart(2, "0")}`);
  const silent = I.evaluate(/** @type {any} */ ({ corrections: [{ ...c(-0.4, []), appliedOn: long[0] }], trades: [], today: long[44], dates: long, rules }));
  assert.equal(silent.corrections[0].status, "reverted");
  assert.match(present(silent.corrections[0].result).text, /Not shown to help in 40 sessions \(no trade it touched\)/);
  // the corrections of before: they rested on two to four trades
  const old = I.evaluate(/** @type {any} */ ({ corrections: [{ id: "a", key: "never-paid", date: many[0], status: "kept", changes: [{ param: "minScore", from: 45, to: 48 }] }, { id: "b", key: "thin", date: many[6], status: "active", changes: [{ param: "minScore", from: 48, to: 51 }] }], trades: [], today: many[8], dates: many.slice(0, 9), rules: E.clampRules({ minScore: 51 }) }));
  assert.deepEqual(old.reverts.map((x) => x.id), ["b", "a"], "newest first, so each finds the value it set");
  assert.equal(old.reverts.reduce((r, x) => I.revertChanges(r, x.changes), E.clampRules({ minScore: 51 })).minScore, 45);
});

test("the register says whether each mistake is open, corrected, fixed or back after its correction; the curve follows the sessions", () => {
  /** @type {any[]} */
  const trades = [];
  for (const d of sessions) trades.push(trade(d, { outcomeId: "gave-back", netR: 0.1, net: 50, pnl: 80, peakPnl: 400, tone: "bad" }));
  const cor = [{ id: "c9", key: "gave-back", date: "2026-11-05", status: "active", summary: "Give-back exit 50% → 45%" }];
  const reg = I.register(trades, /** @type {any} */ (cor), sessions);
  const g = present(reg.find((x) => x.id === "gave-back"));
  assert.equal(g.count, 10);
  assert.equal(g.state, "relapse", "it kept happening after the correction");
  assert.equal(present(g.correction).id, "c9");
  assert.equal(present(I.register(trades, [], sessions).find((x) => x.id === "gave-back")).state, "open");
  const curve = I.progress(trades);
  assert.equal(curve.length, 10);
  assert.equal(curve[9].cum, 500);
  assert.ok(curve[9].rollBad === 100);
});

/* ------------------------------------------------------------------------------- the comparison */

test("the robot against you: stocks both traded, calls you skipped, trades it skipped and why, your habits and the rule that answers each", () => {
  const robot = [
    trade(D, { symbol: "SBIN", side: "long", entryAt: at(D, "10:00"), exitAt: at(D, "10:40"), entryAvg: 100, exitAvg: 103, net: 280, pnl: 300, peakPnl: 320, outcome: { id: "near-best", name: "Booked near the best", tone: "good" } }),
    trade(D, { symbol: "INFY", side: "long", entryAt: at(D, "11:00"), exitAt: at(D, "11:30"), entryAvg: 50, exitAvg: 52, net: 150, pnl: 170, peakPnl: 200 }),
  ];
  const actual = [
    { key: "a", symbol: "SBIN", side: "long", entryAt: at(D, "10:12"), exitAt: at(D, "10:50"), entryAvg: 100.6, exitAvg: 102.5, net: 160, pnl: 190, peak: { clock: "10:30", pnl: 320 }, leftOnTable: 130, efficiency: 59, flags: ["chased"], outcome: { id: "gave-back", name: "Stayed past the peak", tone: "bad" } },
    { key: "b", symbol: "TCS", side: "short", entryAt: at(D, "12:00"), exitAt: at(D, "12:20"), entryAvg: 3000, exitAvg: 3010, net: -150, pnl: -120, peak: { clock: "12:05", pnl: 20 }, leftOnTable: 0, efficiency: null, flags: ["revenge"], outcome: { id: "never-paid", name: "Never paid", tone: "bad" } },
  ];
  const c = C.compareDay({ date: D, robot, actual, skips: [{ symbol: "TCS", action: "skip", why: "score 38 is under the 45 needed" }] });
  assert.equal(c.pairs.length, 1);
  assert.equal(c.pairs[0].symbol, "SBIN");
  assert.equal(c.pairs[0].youLaterMin, 12);
  assert.equal(c.pairs[0].better, "robot");
  assert.ok(c.pairs[0].entryEdgePct < 0, "you came in at the worse price");
  assert.equal(c.robotOnly.length, 1);
  assert.equal(c.robotOnly[0].symbol, "INFY");
  assert.equal(c.youOnly[0].symbol, "TCS");
  assert.match(c.youOnly[0].reason, /score 38/);
  assert.equal(c.robot.net, 430);
  assert.equal(c.you.net, 10);
  assert.equal(c.gap, 420);
  assert.equal(c.habits[0].id, "revenge");
  assert.match(c.habits[0].answer, /waits 30 minutes/);
  assert.ok(c.lessons.some((l) => /robot made ₹420 more/.test(l)));
  assert.ok(c.lessons.some((l) => /five minutes or more after the robot/.test(l)) === false, "one late entry is not a pattern");
  assert.match(C.compareDay({ date: D, robot, actual: [] }).lessons[0], /you took none/);
  assert.match(C.compareDay({ date: D, robot: [], actual }).lessons[0], /the robot took none/);
  const r = C.compareRange([c, C.compareDay({ date: "2026-11-13", robot: [], actual: [] })]);
  assert.equal(r.days, 2);
  assert.equal(r.gap, 420);
});

/* --------------------------------------------------------------------------------- the service */

function bootRobot({ ai = null, actual = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-robot-"));
  const docs = new FileDocs(dir);
  const clock = { ms: at(D, "10:30") };
  const px = { SBIN: 100, TCS: 3000 };
  const picks = [pick()];
  const rows = { SBIN: { symbol: "SBIN", eligible: true, side: "long", score: 60, agree: 0.8 } };
  const feed = { live: () => true, picks: () => picks, rowOf: (/** @type {string | number} */ s) => rows[/** @type {keyof typeof rows} */ (s)] || null, priceOf: (/** @type {string | number} */ s) => px[/** @type {keyof typeof px} */ (s)] ?? null, detail: () => ({ f: { atr5: 0.5, pivots: {}, vwap: 100.1 } }), lean: () => 10 };
  const robot = new PaperRobot({ docs, feed, actual, ai, now: () => clock.ms, log: /** @type {any} */ ({ log() {} }), gapMs: 0 });
  return { robot, docs, clock, px, picks, rows, dir };
}

test("the robot trades the advisor's call end to end: entered, recorded frame by frame, booked at the targets, landed in its table — and the same stock is not re-entered at once", () => {
  const b = bootRobot();
  assert.equal(b.robot.tick(), "session");
  let board = b.robot.board();
  assert.equal(board.open.length, 1);
  assert.equal(board.open[0].symbol, "SBIN");
  assert.equal(board.paperOnly, true);
  assert.match(board.open[0].events[0].text, /Bought \d+ SBIN at ₹100\.03/);
  b.clock.ms += 20000;
  b.px.SBIN = 100.6;
  b.robot.tick();
  b.clock.ms += 20000;
  b.px.SBIN = 101.6;
  b.robot.tick();
  board = b.robot.board();
  assert.equal(board.open[0].t1Hit, true, "half booked at the first target");
  b.clock.ms += 20000;
  b.px.SBIN = 102.7;
  b.robot.tick();
  board = b.robot.board();
  assert.equal(board.open.length, 0);
  assert.equal(board.closed.length, 1);
  assert.ok(board.closed[0].net > 0 && board.closed[0].why === "target");
  assert.equal(board.day.trades, 1);
  assert.ok(/** @type {NonNullable<typeof board.day.net>} */ (board.day.net) > 0);
  // the flight record: frames every 15 seconds, events, decisions
  const day = b.robot.day(D);
  assert.equal(day.available, true);
  assert.ok(day.trades[0].frames.length >= 3, "a frame every 15 seconds");
  assert.ok(day.trades[0].events.some((/** @type {any} */ e) => e.kind === "target"));
  assert.ok(day.decisions.some((/** @type {any} */ d) => d.action === "enter"));
  assert.equal(b.docs.items("robot_trades").length, 1, "the finished trade is in its own table");
  // the same stock straight away: skipped, with the reason written down
  b.clock.ms += 20000;
  b.robot.tick();
  assert.equal(b.robot.board().open.length, 0);
  assert.ok(b.robot.board().decisions.some((/** @type {any} */ d) => d.action === "skip" && /closed it a moment ago/.test(d.why)));
});

test("the robot is off, or has no connection: it takes nothing; open positions are still run to their exit", () => {
  const b = bootRobot();
  b.robot.setSettings({ on: false });
  assert.equal(b.robot.tick(), null);
  assert.equal(b.robot.board().open.length, 0);
  b.robot.setSettings({ on: true });
  b.robot.tick();
  b.robot.setSettings({ on: false });
  b.clock.ms += 20000;
  b.px.SBIN = 98.5;
  assert.equal(b.robot.tick(), "session", "an open position is still managed");
  assert.equal(b.robot.board().closed[0].why, "stop");
  const off = bootRobot();
  off.robot.feed.live = () => false;
  assert.equal(off.robot.tick(), null);
  assert.throws(() => b.robot.setSettings({ capital: 5 }), /paper capital/);
  assert.throws(() => b.robot.setSettings({ riskPct: 5 }), /risk per trade/);
});

test("after 3:31 PM the robot still closes out, compares and corrects even though the scanner has stopped at 3:40", async () => {
  const actual = async () => [];
  const b = bootRobot({ actual: /** @type {any} */ (actual) });
  b.robot.tick();
  b.clock.ms += 20000;
  b.px.SBIN = 98.5;
  b.robot.tick();
  b.robot.feed.live = () => false; // the scanner is closed
  b.clock.ms = at(D, "15:56");
  assert.equal(b.robot.tick(), "after");
  await new Promise((r) => setTimeout(r, 80));
  const f = b.robot.s.finished[D];
  assert.ok(f.close && f.compare && f.improve, "the close, the comparison and the corrections ran by themselves");
  assert.equal(b.robot.days()[0].compared, true);
  assert.equal(b.robot.s.finished[D].study, undefined, "no market connection here: no study");
});

test("open positions and the rulebook survive a restart", () => {
  const b = bootRobot();
  b.robot.tick();
  b.robot._save();
  const again = new PaperRobot({ docs: b.docs, feed: b.robot.feed, now: () => b.clock.ms, log: /** @type {any} */ ({ log() {} }), gapMs: 0 });
  assert.equal(again.board().open.length, 1);
  assert.equal(again.s.rules.minScore, 45);
});

test("after the close: the comparison with the trader's day, the corrections (the AI may veto one by id), and the table of days", async () => {
  /** @type {Record<string, any>} */ const sections = {};
  /** @type {any} filled by a callback below */ let seen = null;
  const ai = { configured: () => true, playbook: { setSection: (/** @type {string | number} */ h, /** @type {any} */ t) => (sections[h] = t) }, robotCoach: { review: async (/** @type {any} */ input) => { seen = input; return { review: "A fair day.", vetoes: [{ id: input.proposals[0] ? input.proposals[0].id : "none", why: "too few trades" }, { id: "c:not-proposed", why: "invented" }], lessons: ["x"], watch: [] }; } } };
  const actual = async () => [{ key: "a", symbol: "TCS", side: "short", entryAt: at(D, "12:00"), exitAt: at(D, "12:20"), entryAvg: 3000, exitAvg: 3010, net: -150, pnl: -120, flags: [], outcome: { id: "never-paid", name: "Never paid", tone: "bad" } }];
  const b = bootRobot({ ai: /** @type {any} */ (ai), actual: /** @type {any} */ (actual) });
  b.robot.tick();
  b.clock.ms += 20000;
  b.px.SBIN = 98.5;
  b.robot.tick();
  const c = await b.robot.compare(D);
  assert.equal(c.youOnly[0].symbol, "TCS");
  assert.equal(c.robotOnly[0].symbol, "SBIN");
  assert.equal((await b.robot.comparison(D)).date, D);
  const days = b.robot.days();
  assert.equal(days[0].open, 0);
  assert.equal(days[0].date, D);
  assert.equal(days[0].compared, true);
  // twelve sessions of noon trades that lose: a change goes on trial, and is written into the skills file as not in use
  const twelve = many.slice(0, 12);
  b.docs.putItems("robot_trades", hourly(twelve));
  const r = await b.robot.improveDay(twelve[11], { by: "manual" });
  assert.ok(r.proposals.length >= 1 && r.proposals.length <= 2);
  assert.ok(seen && seen.proposals.length === r.proposals.length, "the AI was shown the proposals");
  assert.deepEqual(Object.keys(seen.trialRule), ["proposedAfter", "entersAfter", "staysAfter", "what"], "and the rule a correction must pass");
  assert.ok(Array.isArray(seen.onTrial));
  assert.equal(r.vetoed.length, 1, "the AI's veto of a real id counts; the invented id is ignored");
  assert.ok(b.robot.learning().corrections.some((x) => x.status === "vetoed"));
  assert.match(sections["## The paper robot (written by itself)"] || "", /Paper trades/);
  // without the AI the arithmetic stands
  const plain = bootRobot();
  plain.docs.putItems("robot_trades", hourly(twelve));
  const p2 = await plain.robot.improveDay(twelve[11]);
  assert.equal(p2.applied.length, 0);
  assert.equal(p2.trials[0].key, "hour:12");
  assert.deepEqual(plain.robot.s.rules.blockHours, [], "on trial: the rulebook has not moved");
  assert.equal(present(plain.robot.learning().mistakes.find((m) => m.id === "hour:12")).state, "trial");
  // eight later sessions say the same: only then it goes in
  plain.docs.putItems("robot_trades", hourly(many.slice(12, 20)));
  const p3 = await plain.robot.improveDay(many[19]);
  assert.equal(p3.applied[0].key, "hour:12");
  assert.deepEqual(plain.robot.s.rules.blockHours, [12]);
  assert.ok(plain.robot.learning().rules.rows.some((x) => x.param === "blockHours" && x.changed));
});

test("a call only its own correction keeps out is followed to its exit on the correction's account, and never counted as a trade", () => {
  const b = bootRobot();
  const c = { id: "c1", v: I.VERSION, key: "hour:10", touch: "hour:10", date: "2026-11-01", appliedOn: "2026-11-02", status: "active", summary: "x", changes: [{ op: "add", param: "blockHours", to: 10 }], shadow: [] };
  b.robot.s.corrections = [/** @type {any} */ (c), { ...c, id: "c2", key: "side:short", changes: [{ param: "sideBump.short", from: 0, to: 5 }] }];
  b.robot.s.rules = E.clampRules({ blockHours: [10], sideBump: { long: 0, short: 5 } });
  b.robot.tick();
  assert.equal(b.robot.board().open.length, 0, "the correction keeps it out");
  assert.equal(b.robot.s.shadow.length, 1);
  assert.deepEqual(b.robot.s.shadow[0].by, ["c1"], "only the correction that kept it out is charged with it");
  b.clock.ms += 20000;
  b.px.SBIN = 98.5;
  b.robot.tick();
  assert.equal(b.robot.s.shadow.length, 0);
  const [x] = must(b.robot.s.corrections[0].shadow);
  assert.ok(Number(x.netR) < -0.9 && x.symbol === "SBIN" && x.date === D);
  assert.equal(present(b.robot.s.corrections[1].shadow).length, 0);
  assert.equal(b.docs.items("robot_trades").length, 0);
  assert.equal(b.robot.board().closed.length, 0);
  b.clock.ms += 20000;
  b.robot.tick();
  assert.equal(b.robot.s.shadow.length, 0, "the same stock is not followed again at once");
});

/**
 * A fake Zerodha history: `n` weekdays of 75 five-minute bars for any stock, ending the day before `now`.
 * @param {number} n
 * @param {number} now
 */
function history(n, now) {
  /**
   * @type {string[]}
   */
  /** @type {any[]} */
  const days = [];
  let d = new Date(`${new Date(now + IST).toISOString().slice(0, 10)}T00:00:00Z`);
  while (days.length < n) {
    d = new Date(d.getTime() - 86400000);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) days.unshift(d.toISOString().slice(0, 10));
  }
  const seeded = (/** @type {number} */ seed) => () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  return (/** @type {string} */ token) => {
    const rnd = seeded(token.length * 977 + token.charCodeAt(0));
    let px = 100 + rnd() * 50;
    /** @type {any[]} */
    const rows = [];
    for (const date of days) {
      for (let i = 0; i < 75; i += 1) {
        const t = at(date, "09:15") + i * 300000;
        const o = px;
        px += (rnd() - 0.5) * 1.2;
        rows.push({ t: new Date(t).toISOString().replace("Z", "+00:00"), o, h: Math.max(o, px) + rnd() * 0.3, l: Math.min(o, px) - rnd() * 0.3, c: px, v: 1000 + Math.floor(rnd() * 500) });
      }
    }
    return rows;
  };
}

test("the study: every stock's levels traded session by session into the Level Book, the suggestions, and the skill counted out of sample", async () => {
  /** @type {Record<string, any>} */ const sections = {};
  const ai = { configured: () => false, playbook: { setSection: (/** @type {string | number} */ h, /** @type {any} */ t) => (sections[h] = t) } };
  const b = bootRobot({ ai: /** @type {any} */ (ai) });
  b.clock.ms = at(D, "17:00");
  const bars = history(24, b.clock.ms);
  const syms = ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF"];
  b.robot.market = /** @type {any} */ ({ instruments: async () => {}, _instrument: async (/** @type {any} */ s) => (({ t: s })), _call: async (/** @type {any} */ fn) => fn({ historical: async (/** @type {any} */ token) => bars(token) }), indexList: { list: () => syms } });
  const r = await b.robot.study({ trigger: "manual" });
  assert.ok(r.sessions >= 20, `sessions studied: ${r.sessions}`);
  const l = b.robot.levels();
  assert.equal(l.available, true);
  assert.ok(l.sessions >= 20 && l.kinds.length > 4);
  assert.ok(l.kinds.every((/** @type {any} */ k) => k.n >= L.MIN_POOLED));
  const sk = b.robot.learning().skill;
  assert.ok(sk.studied >= 20 && sk.series.some((x) => x.evaluated), "the early sessions are not marked; later ones are, against the book before them");
  assert.ok(["graduated", "not-yet", "learning"].includes(sk.graduation.state));
  assert.equal(sk.backfilled, sk.studied, "history is labelled as backfill, not as live sessions");
  // the skill is worked out once for a state of the study table, however many pages ask for it
  const real = L.skillSeries;
  let worked = 0;
  const counted = (/** @type {any[]} */ ...a) => {
    worked += 1;
    return real(.../** @type {Parameters<typeof real>} */ (a));
  };
  L.skillSeries = counted;
  try {
    b.robot.levels();
    assert.deepEqual(b.robot.learning().skill.series, sk.series);
    b.robot.levels({ symbol: "AAA" });
    assert.equal(worked, 0, "the Level Book, one stock's levels and the learning page read the series already worked out");
  } finally {
    L.skillSeries = real;
  }
  assert.match(sections["## Entry levels measured on the NIFTY 100 (written by itself)"] || "", /Measured on the NIFTY 100's last/);
  assert.equal(l.gated, false);
  assert.equal(l.minSessions, 8);
  // a book of fewer than eight sessions gives no suggestion and is not consulted by the robot
  const young = bootRobot({ ai: /** @type {any} */ (ai) });
  young.clock.ms = at(D, "17:00");
  const few = history(6, young.clock.ms);
  young.robot.market = /** @type {any} */ ({ instruments: async () => {}, _instrument: async (/** @type {any} */ s) => (({ t: s })), _call: async (/** @type {any} */ fn) => fn({ historical: async (/** @type {any} */ token) => few(token) }), indexList: { list: () => syms } });
  await young.robot.study({ trigger: "manual" });
  const y = young.robot.levels();
  assert.equal(y.gated, true);
  assert.deepEqual(y.rows, []);
  assert.equal(young.robot._book(), null);
  // a second run adds nothing it has already seen
  L.skillSeries = counted;
  let again;
  try {
    again = await b.robot.study({ trigger: "manual" });
    b.robot.levels();
    b.robot.learning();
    assert.equal(worked, 1, "after a study it is worked out again, once");
  } finally {
    L.skillSeries = real;
  }
  assert.equal(again.sessions, 0);
  // one stock's levels
  const one = b.robot.levels({ symbol: "aaa" });
  assert.equal(one.symbol, "AAA");
  assert.ok(Array.isArray(one.rows) && one.stock.records.length > 0);
  // no connection to the market: it says so
  const none = bootRobot();
  await assert.rejects(() => none.robot.study(), /market connection/);
});

test("the paper robot cannot place an order: its folder holds no broker, no trading service and no order endpoint; its tables are collections of their own", () => {
  const dir = path.join(__dirname, "..", "robot");
  for (const f of fs.readdirSync(dir)) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    assert.ok(!/require\(["']\.\.\/trading\/(broker|service|routes)/.test(src), `${f} loads no broker or trading service`);
    assert.ok(!/placeOrder|\/orders|tradingSwitch|\.enabled\b/.test(src), `${f} names no order endpoint or trading switch`);
  }
  const ai = fs.readFileSync(path.join(__dirname, "..", "ai", "robotai.js"), "utf8");
  assert.ok(!/setInterval|setTimeout|cron/.test(ai), "server/ai holds no timers");
  for (const name of ["robot_trades", "robot_days", "robot_study"]) assert.ok(COLLECTIONS.includes(name), `${name} is loaded from MongoDB at start`);
});

test("1 Jan 2027: an evening's look opens each stock's record beforehand, one at a time, and answers between them", async () => {
  const b = bootRobot();
  const day = (/** @type {number} */ i) => `2026-${i < 30 ? "09" : i < 60 ? "10" : i < 90 ? "11" : "12"}-${String((i % 30) + 1).padStart(2, "0")}`;
  // 100 sessions of trades: OLD was traded only in the first ten, the other three in the latest eighty
  const trades = Array.from({ length: 100 }, (_, i) => ({ symbol: i < 10 ? "OLD" : ["SBIN", "TCS", "INFY"][i % 3], date: day(i) }));
  /** @type {string[]} */ const opened = [];
  const bar = (/** @type {string} */ date, /** @type {number} */ k) => ({ t: at(date, "09:15") + k * 300000, o: 100, h: 101, l: 99, c: 100, v: 10 });
  /** @type {any} */ (b.robot).history = {
    record: (/** @type {string} */ s) => s !== "TCS", // TCS has no stored record
    bars: (/** @type {string} */ s) => {
      opened.push(s);
      if (s === "INFY") throw new Error("unreadable");
      return Array.from({ length: 75 }, (_, k) => bar(day(99), k));
    },
  };
  let between = 0;
  const beat = setInterval(() => (between += 1), 0);
  const pending = /** @type {any} */ (b.robot)._barsReady(trades);
  let turns = 0;
  const count = () => {
    turns += 1;
    if (turns < 50) setImmediate(count);
  };
  setImmediate(count);
  const barsOf = await pending;
  clearInterval(beat);
  assert.deepEqual([...opened].sort(), ["INFY", "SBIN"], "each recently traded stock with a record is opened once; the one traded only long ago is not");
  assert.ok(turns >= 2, `other work ran between the stocks (${turns})`);
  assert.equal(must(barsOf({ symbol: "SBIN", date: day(99) })).length, 75);
  assert.equal(barsOf({ symbol: "SBIN", date: day(98) }), null, "a session that is not stored");
  assert.equal(barsOf({ symbol: "TCS", date: day(99) }), null);
  assert.equal(barsOf({ symbol: "INFY", date: day(99) }), null, "an unreadable record: its trades are not weighed");
  assert.deepEqual([...opened].sort(), ["INFY", "SBIN"], "nothing is opened twice");
  // a stock traded only long ago is still opened at its first look, as before
  assert.equal(must(barsOf({ symbol: "OLD", date: day(99) })).length, 75);
  assert.equal(opened.filter((s) => s === "OLD").length, 1);
  // with no history store at all the look-up says null, as it did
  /** @type {any} */ (b.robot).history = null;
  assert.equal((await /** @type {any} */ (b.robot)._barsReady(trades))({ symbol: "SBIN", date: day(99) }), null);
});
