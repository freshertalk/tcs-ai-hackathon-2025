"use strict";
// What the live call is worth (server/market/callproof.js): replayed from earlier bars only, counted once a session, the built-in figure until there is enough
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../market/callproof");
const LM = require("../market/levelmap");
const B = require("../market/bench");
const { costOf } = require("../setuplab");
const { surely } = require("./helpers/surely");

/** 100 sessions of one made-up stock. `after`: change the last session from this bar on. */
function sessions({ after = null } = {}) {
  const next = B.rng(11);
  const bars = [];
  let p = 500;
  let n = 0;
  for (let t = Date.parse("2026-03-02T00:00:00+05:30"); n < 100; t += 86400000) {
    if ([0, 6].includes(new Date(t + 19800000).getUTCDay())) continue;
    n += 1;
    const lean = (next() - 0.5) * 0.0012;
    for (let k = 0; k < 75; k += 1) {
      const o = p;
      p *= 1 + lean + (next() - 0.5) * 0.004 + (after !== null && n === 100 && k >= after ? 0.01 : 0);
      bars.push({ t: t + (555 + 5 * k) * 60000, o, h: Math.max(o, p) * 1.0004, l: Math.min(o, p) * 0.9996, c: p, v: 1000 + 500 * next() });
    }
  }
  return LM.sessionsOf(bars);
}

test("calls are found, each with its odds and its result; charges are paid; too little history gives none", () => {
  const S = sessions();
  const base = C.baseOf(S);
  /**
   * @type {any[]}
   */
  const all = [];
  for (let k = 60; k < 100; k += 1) all.push(...C.callsOf(S, k, { cost: costOf, base }));
  assert.ok(all.length > 20, `${all.length} calls`);
  for (const c of all) {
    assert.ok(c.odds[0] >= c.odds[1] && c.odds[0] > 0 && c.odds[0] <= 100);
    assert.ok(c.hit[1] <= c.hit[0], "target 2 is only reached through target 1");
    assert.ok(Number.isFinite(c.net));
    assert.equal(typeof /** @type {import("./helpers/surely").With<typeof c, "strong">} */ (c).strong, "boolean", "whether its score was 70 or more");
  }
  const free = [];
  for (let k = 60; k < 100; k += 1) free.push(...C.callsOf(S, k, { cost: () => 0, base }));
  assert.ok(free.every((c, i) => c.net > all[i].net));
  assert.deepEqual(C.callsOf(S, 40, { cost: costOf, base }), []);
  // 1 Jan 2027: a stock that trades wide pays its own half spread on every market leg; one the book does not know pays the desk's figure
  const COSTS = require("../market/costs");
  try {
    COSTS.useSpreads({ WIDE: [40, 40, 40] });
    const known = C.callsOf(S, 99, { cost: costOf, base, symbol: "WIDE" });
    const plain = C.callsOf(S, 99, { cost: costOf, base });
    assert.deepEqual(C.callsOf(S, 99, { cost: costOf, base, symbol: "UNKNOWN" }), plain);
    assert.equal(known.length, plain.length);
    const extra = 0.2 - COSTS.slipPct();
    known.forEach((c, i) => assert.ok(Math.abs(plain[i].net - c.net - extra * (c.hit[0] ? 1 : 2)) < 1e-9, `call ${i}`));
    assert.ok(known.length > 0);
  } finally {
    COSTS.useSpreads(null);
  }
});

test("later bars change no earlier call", () => {
  const [a, b] = [sessions(), sessions(/** @type {any} */ ({ after: 50 }))];
  const [x, y] = [a, b].map((S) => C.callsOf(S, 99, { cost: costOf }));
  // bar 50 opens at 1:25 PM: what was called by then is the same; only how it ended may differ
  const early = (/** @type {any[]} */ list) => list.filter((/** @type {{ min: number; }} */ c) => c.min <= 555 + 50 * 5).map((/** @type {{ min: any; side: any; odds: any; }} */ c) => [c.min, c.side, ...c.odds]);
  assert.ok(early(x).length > 0);
  assert.deepEqual(early(x), early(y));
  assert.notDeepEqual(x, y);
});

test("each session is counted once, the newest first; the figure is the server's own from twenty sessions on", () => {
  const dates = Array.from({ length: 80 }, (_, i) => `d${String(i).padStart(2, "0")}`);
  const first = C.missing({}, dates, 20);
  assert.deepEqual([first.length, first[0], first[19]], [20, "d60", "d79"]);
  const days = Object.fromEntries(first.map((d) => [d, [10, 4, 300, 1, 100, -0.5, 4, -0.1, 6, -0.4]]));
  assert.deepEqual(C.missing(days, dates, 8), dates.slice(52, 60));
  assert.deepEqual(C.missing(Object.fromEntries(dates.map((d) => [d, new Array(10).fill(0)])), dates, 8), []);
  const { score, ...figure } = C.trustOf(days);
  assert.deepEqual(figure, { sessions: 20, calls: 200, hit1: 40, chance1: 30, hit2: 10, chance2: 10, net: -0.05, t: null, own: true });
  // 31 Dec 2026: whether a higher score did better, a session at a time: here −0.025% a call against −0.067%, every day alike
  assert.deepEqual([surely(score).sessions, surely(score).hi, surely(score).lo, surely(score).diff, surely(score).word], [20, -0.025, -0.067, 0.042, "not shown"]);
  assert.equal(surely(score).text, "a higher score has not done better: −0.03% a call against −0.07% for the rest (20 sessions)");
  // a day counted before its calls were kept in two parts is replayed again, the newest first, and says nothing of the score until then
  const old = Object.fromEntries(first.map((d) => [d, [10, 4, 300, 1, 100, -0.5]]));
  assert.deepEqual(C.missing(old, dates, 8), dates.slice(72, 80));
  assert.deepEqual([C.trustOf(old).net, surely(C.trustOf(old).score).sessions, surely(C.trustOf(old).score).word], [-0.05, 0, "too early"]);
  // the average over its own error, a day counted as one: twenty equal days have no error; two kinds of day do
  const mixed = Object.fromEntries(first.map((d, i) => [d, [10, 4, 300, 1, 100, i % 2 ? 2 : -1]]));
  assert.deepEqual([C.trustOf(mixed).net, C.trustOf(mixed).t], [0.05, 1.45]);
  assert.equal(C.trustOf({}), C.BUILT_IN);
  assert.equal(C.trustOf(Object.fromEntries(first.slice(0, 19).map((d) => [d, days[d]]))), C.BUILT_IN);
  assert.deepEqual(C.add([1, 1, 30, 0, 10, 0.2], /** @type {any} */ ([{ hit: [1, 1], odds: [40, 12], net: -0.1 }])), [2, 2, 70, 1, 22, 0.1, 0, 0, 1, -0.1]);
  assert.deepEqual(C.add(undefined, /** @type {any} */ ([{ hit: [1, 0], odds: [40, 12], net: 0.3, strong: true }])), [1, 1, 40, 0, 12, 0.3, 1, 0.3, 0, 0]);
});
