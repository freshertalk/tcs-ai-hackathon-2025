"use strict";
// One plan (server/market/planner.js) and one cost (server/market/costs.js): docs/architecture/52-one-plan.md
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
const P = require("../market/planner");
const COSTS = require("../market/costs");
const { costOf } = require("../setuplab");
const { liveCall } = require("../market/intraday");
const { pictureOf } = require("../market/picture");

const near = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ eps) => Math.abs(a - b) <= eps;

test("one cost: the desk's rates are the journal's own, for any size, and slippage is counted on both legs", () => {
  for (const [entry, exit, qty] of [
    [500, 505, 200],
    [2000, 1990, 50],
    [101.5, 101.2, 5000],
    [3300, 3350, 1],
  ]) {
    assert.ok(near(COSTS.chargesRs(entry * qty, exit * qty), costOf(entry, exit, qty, true), 0.01), `${entry} → ${exit} × ${qty}`);
  }
  assert.ok(near(COSTS.roundTripPct(), 0.123, 0.002), `${COSTS.roundTripPct()}% at ₹1 lakh`);
  assert.ok(COSTS.roundTripPct({ value: 500000 }) < COSTS.roundTripPct({ value: 50000 }), "the flat ₹20 weighs less on a larger order");
  assert.ok(near(COSTS.roundTripPct() - COSTS.roundTripPct({ slip: 0 }), 2 * COSTS.SLIP_PCT, 0.0011));
  // the desk's own fills take the allowance's place; a figure that cannot be right is refused
  assert.equal(COSTS.useSlip(0.05), 0.05);
  assert.ok(COSTS.roundTripPct() > 0.17);
  assert.equal(COSTS.useSlip(3), COSTS.SLIP_PCT);
  assert.equal(COSTS.useSlip(null), COSTS.SLIP_PCT);
});

test("the stop is where the idea is wrong, and never inside the day's noise or the charges", () => {
  const own = must(P.planOf({ side: "long", entry: 1000, stop: 988, atr: 30 }));
  assert.deepEqual([own.ok, own.stop, own.risk, own.widened], [true, 988, 12, false]);
  // a stop two rupees away on a stock that swings thirty a day
  const tight = must(P.planOf({ side: "long", entry: 1000, stop: 998, atr: 30 }));
  assert.equal(tight.risk, 10.5, "0.35 of the day's range");
  assert.equal(tight.widened, true);
  // on a quieter one the charges set it: a round trip may cost at most 15% of the risk
  const quiet = must(P.planOf({ side: "long", entry: 1000, stop: 998, atr: 16 }));
  assert.ok(quiet.costR <= 0.151 && quiet.risk > 0.35 * 16, JSON.stringify(quiet));
  // the short side is the mirror
  const short = must(P.planOf({ side: "short", entry: 1000, stop: 1012, atr: 30 }));
  assert.deepEqual([short.stop, short.risk, short.rr], [1012, 12, own.rr]);
  assert.ok(short.targets[0] < 1000 && short.targets[1] < short.targets[0]);
});

test("the targets are where a strong run ends, they come nearer as the day goes on, and then there is no trade", () => {
  const at = (/** @type {number} */ min) => P.planOf({ side: "long", entry: 1000, stop: 990, atr: 25, min });
  const goes = [570, 600, 660, 720].map((m) => must(at(m)).targets[0] - 1000);
  assert.ok(
    goes.every((g, i) => i === 0 || g < goes[i - 1]),
    goes.join(" ")
  );
  assert.equal(must(at(570)).ok, true);
  assert.deepEqual([must(at(840)).ok, must(at(840)).why], [false, "late"]);
  assert.match(P.whyNot(must(at(840))), /too little of the day is left/i);
  // 1 Jan 2027: a stock that just paid at 9:30 and no longer does at 9:40 is a quiet stock, not a late hour
  const edgy = must(Array.from({ length: 60 }, (_, i) => 10 + i * 0.25).find((atr) => must(P.planOf({ side: "long", entry: 1000, stop: null, atr, min: 570 })).ok && !must(P.planOf({ side: "long", entry: 1000, stop: null, atr, min: 580 })).ok));
  assert.ok(edgy > 0);
  assert.equal(must(P.planOf({ side: "long", entry: 1000, atr: edgy, min: 580 })).why, "quiet");
  assert.equal(must(P.planOf({ side: "long", entry: 1000, atr: edgy, min: 720 })).why, "late");
  // a stop so far away that the day cannot pay for it
  const wide = must(P.planOf({ side: "long", entry: 1000, stop: 970, atr: 25 }));
  assert.deepEqual([wide.ok, wide.why, wide.stop], [false, "wide", 970]);
  assert.match(P.whyNot(wide), /so far away/);
  // a stock that hardly moves: it is not the hour, it is the stock
  const still = must(P.planOf({ side: "long", entry: 1000, stop: 995, atr: 8 }));
  assert.deepEqual([still.ok, still.why], [false, "quiet"]);
  assert.match(P.whyNot(still), /moves too little in a day/);
  assert.equal(P.whyNot(must(at(570))), "");
  // the reward is counted after costs
  const p = must(at(570));
  assert.ok(p.rrNet < p.rr && p.rrNet >= P.MIN_REWARD - 0.005);
  // the last minute a plan drawn for 9:30 may be entered is the last one the rule still allows
  const until = P.goodUntil({ entry: 1000, risk: 10, atr: 25 });
  assert.equal(must(at(until)).ok, true);
  assert.equal(must(at(until + 5)).ok, false);
});

test("a target of the idea's own is kept when it pays and is within the day's reach; a trade held for minutes is judged by its clock", () => {
  const vwap = must(P.planOf({ side: "long", entry: 1000, stop: 990, atr: 30, natural: 1016 }));
  assert.equal(vwap.targets[0], 1016);
  assert.notEqual(must(P.planOf({ side: "long", entry: 1000, stop: 990, atr: 30, natural: 1004 })).targets[0], 1004, "too near to pay for the risk");
  assert.notEqual(must(P.planOf({ side: "long", entry: 1000, stop: 990, atr: 30, natural: 1200 })).targets[0], 1200, "beyond any day's run");
  const half = must(P.planOf({ side: "long", entry: 1000, stop: 990, atr: 30, min: 700, left: 30 }));
  assert.equal(half.ok, true);
  assert.ok(half.targets[0] < must(P.planOf({ side: "long", entry: 1000, stop: 990, atr: 30, min: 700 })).targets[0]);
  // 1 Jan 2027: a share of three rupees had both targets on its own entry price, and the plan said "ok"
  const cheap = must(P.planOf({ side: "long", entry: 3.07, atr: 0.064, stop: 3.037, min: 556, left: 0.85, natural: 3.1277, value: 20000 }));
  assert.equal(cheap.ok, false);
  assert.ok(cheap.targets.every((t) => t > 3.07));
  const two = must(P.planOf({ side: "long", entry: 4.38, atr: 0.0338, min: 878, left: 25 }));
  assert.ok(two.targets.length < 2 || two.targets[1] > two.targets[0], JSON.stringify(two.targets));
  // nothing to work with: no plan, never NaN
  for (const x of [{}, { side: "long" }, { side: "long", entry: 100 }, { side: "both", entry: 100, atr: 2 }, { side: "long", entry: NaN, atr: 2 }, { side: "short", entry: 100, atr: 0 }]) assert.equal(P.planOf(/** @type {any} */ (x)), null, JSON.stringify(x));
});

test("the live call and the picture refuse a trade that the day can no longer pay for, and say why", () => {
  // a steady climb above VWAP and the opening range, on a stock with a normal day of 2.2%, at 2:00 PM
  const IST = 5.5 * 3600 * 1000;
  const day = Date.parse("2026-11-12T00:00:00Z") - IST;
  const bars = Array.from({ length: 57 }, (_, i) => {
    const o = 1000 + i * 0.4;
    return { t: new Date(day + IST + (555 + i * 5) * 60000).toISOString().slice(0, 19) + "+0530", o, h: o + 1.2, l: o - 0.8, c: o + 0.4, v: 1000 };
  });
  const last = bars[56].c;
  const quote = { last, open: 1000, high: last + 1, low: 999, prevClose: 1000, volume: 57000, time: null };
  const done = { t: "2026-11-11", o: 995, h: 1005, l: 985, c: 1000, v: 80000 };
  const ask = (/** @type {number} */ min, /** @type {number | undefined} */ n) => liveCall({ bars: bars.slice(0, n), quote: { ...quote, last: bars[/** @type {NonNullable<typeof n>} */ (n) - 1].c }, atr: 22, done, pivots: /** @type {any} */ ({ s1: 980, r1: 1010 }), nowMs: day + min * 60000, avgVolume: 80000 });
  const late = ask(840, 57);
  assert.equal(late.state, "no-trade");
  assert.equal(late.plan, null);
  assert.match(/** @type {NonNullable<typeof late.headline>} */ (late.headline), /too little of the day is left/i);
  assert.match(/** @type {NonNullable<typeof late.detail>} */ (late.detail), /leans long/);
  const pic = pictureOf({ day: /** @type {any} */ ({ ...late, reach: 0.006 }), next: { long: { entry: 1030, stop: 1020 }, short: { entry: 990, stop: 1000 }, forSession: "today" }, last, atr: 22, min: 840 });
  assert.ok(pic.buy === null && pic.sell === null, "no price is drawn that nobody should take");
  assert.match(pic.say, /No new trade today: even a strong run from here would earn less than 1.5 times what it risks/);
});
