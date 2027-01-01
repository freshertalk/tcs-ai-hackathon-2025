"use strict";
// What the recorded tape adds beside the forecaster's lesson (31 Dec 2026): each stock's usual spread in every cost, and the pre-open
// auction's lean measured session by session — docs/architecture/61-what-the-tape-adds.md

const test = require("node:test");
const assert = require("node:assert/strict");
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

const T = require("../market/tapeflow");
const S = require("../market/tapestudy");
const COSTS = require("../market/costs");
const PLAN = require("../market/planner");
const SCAN = require("../market/scan");
const { splitOf, sortsOf } = require("../market/standing");

const NAMES = Array.from({ length: 36 }, (_, i) => `S${i}`);
/** A book `bps` wide around 100, with the same quantity on both sides. */
const depth = (/** @type {number} */ bps) => ({ b: [[100 - bps / 200, 500, 3]], a: [[100 + bps / 200, 500, 3]] });

/**
 * A recorded session: every stock's spread through the day, and an auction whose lean `tells` what the first minutes do.
 * @param spread (i, slot) => basis points
 * @param tells how much of the lean shows in the price from 9:16, % a unit of lean
 * @param {string} date
 */
function session(date, /** @type {{ spread?: (i: number, slot: number) => number, tells?: number, auction?: boolean }} */ { spread = () => 4, tells = 0, auction = true } = {}) {
  const day = T.emptyDay(date, NAMES);
  const lean = (/** @type {number} */ i) => ((i * 7) % NAMES.length) / (NAMES.length - 1) - 0.5; // −0.5 to 0.5, in no order of the names
  if (auction) {
    for (const min of [541, 543, 545, 547, 548]) {
      const eq = Object.fromEntries(NAMES.map((s, i) => [s, { last: 100, volume: 0, buyQty: Math.round(1000 * (1 + lean(i))), sellQty: Math.round(1000 * (1 - lean(i))) }]));
      // at 9:08 the auction is matched: what is left of the book says nothing, and must not be read
      if (min === 548) for (const s of NAMES) Object.assign(eq[s], { buyQty: 10, sellQty: 990, volume: 500 });
      T.putAuction(day, min, /** @type {any} */ (eq));
    }
  }
  for (let slot = 0; slot < T.SLOTS; slot += 1) {
    const eq = Object.fromEntries(
      NAMES.map((s, i) => {
        const drift = slot <= 1 ? 0 : tells * lean(i) * Math.min(1, (slot - 1) / 15); // all of it by 9:31
        return [s, { last: 100 * (1 + drift / 100), volume: slot * 100, avgPrice: 100, buyQty: 1000, sellQty: 1000, depth: depth(spread(i, slot)) }];
      })
    );
    T.putSnapshot(day, slot, eq, {}, "x", 5);
  }
  return day;
}
const dates = (/** @type {number} */ n, from = Date.parse("2027-01-04")) => Array.from({ length: n }, (_, k) => new Date(from + k * 86400000).toISOString().slice(0, 10));

test("a stock's usual spread is measured in three parts of the day, and used only after three sessions", () => {
  // S0 trades 4 basis points wide, 16 in the first half hour; S1 trades 24 wide all day
  const spread = (/** @type {number} */ i, /** @type {number} */ slot) => (i === 1 ? 24 : slot < 30 ? 16 : 4);
  const one = S.spreadsOf(session("2027-01-04", { spread: spread }));
  assert.deepEqual(one.S0, [16, 4, 4]);
  assert.deepEqual(one.S1, [24, 24, 24]);
  let study = S.empty();
  for (const d of dates(2)) study = /** @type {any} */ (S.addDay(study, session(d, { spread: spread })));
  assert.deepEqual(S.spreadBook(study), {}, "two sessions are not yet a habit");
  assert.equal(S.report(study).spread.stocks, 0);
  assert.match(S.lessons(study)[0], /2 of 3 recorded sessions carry the bid-ask spread/);
  study = /** @type {any} */ (S.addDay(study, session("2027-01-06", { spread: spread })));
  const book = S.spreadBook(study);
  assert.deepEqual([book.S0, book.S1], [[16, 4, 4], [24, 24, 24]]);
  // the same session handed in again changes nothing
  const again = JSON.stringify(S.addDay(JSON.parse(JSON.stringify(study)), session("2027-01-06", { spread: () => 99 })));
  assert.equal(again, JSON.stringify(study));
  const r = S.report(study);
  assert.deepEqual([r.spread.sessions, r.spread.stocks, r.spread.medianBps, r.spread.over10], [3, 36, { open: 16, day: 4, close: 4 }, 1]);
  assert.deepEqual(r.spread.widest[0], { symbol: "S1", bps: 24 });
  assert.match(S.lessons(study)[0], /16 basis points in the first half hour, 4 through the day and 4 in the last hour; 1 stock trades wider than 10/);
  // a day recorded before the book was kept has no spread, and counts for none
  const old = session("2027-01-07");
  for (const c of Object.values(old.cols)) delete c.sp;
  assert.equal(S.addDay(study, old).spreadDays, 3);
});

test("every cost counts the stock's own spread once it is known, and nothing changes for a stock that is not", () => {
  const flat = COSTS.roundTripPct();
  try {
    assert.equal(COSTS.useSpreads({ WIDE: [30, 12, 14], TIGHT: [3, 1.5, 2], PART: [null, 20, null] }), 3);
    assert.equal(COSTS.spreadPct("WIDE", 600), 0.12);
    assert.equal(COSTS.slipFor("WIDE", 600), 0.06, "half the spread on each leg");
    assert.equal(COSTS.slipFor("WIDE", 560), 0.15, "wider in the first half hour");
    assert.equal(COSTS.slipFor("WIDE", 880), 0.07);
    assert.equal(COSTS.slipFor("PART", 560), 0.1, "a part of the day not measured takes the day's figure");
    assert.equal(COSTS.slipFor("TIGHT", 600), COSTS.slipPct(), "never less than the desk's own allowance");
    assert.equal(COSTS.slipFor("UNKNOWN", 600), COSTS.slipPct());
    assert.equal(COSTS.roundTripPct({ symbol: "TIGHT" }), flat);
    assert.equal(COSTS.roundTripPct({ symbol: "WIDE", min: 600 }), Math.round((flat + 2 * (0.06 - COSTS.slipPct())) * 1000) / 1000);
    assert.equal(COSTS.roundTripPct({ symbol: "WIDE", slip: 0 }), COSTS.roundTripPct({ slip: 0 }), "a figure handed in is used as it is");
    // the one plan engine: the same idea on a wide stock costs more, so its stop may not be as near and it pays less after costs
    const idea = { side: "long", entry: 500, stop: 498.6, atr: 9, min: 600 };
    const tight = present(PLAN.planOf({ ...idea, symbol: "TIGHT" }));
    const wide = present(PLAN.planOf({ ...idea, symbol: "WIDE" }));
    assert.deepEqual(tight, PLAN.planOf(idea), "a stock inside the allowance plans as before");
    assert.ok(wide.costPct > tight.costPct && wide.rrNet < tight.rrNet, `${wide.costPct} against ${tight.costPct}`);
    assert.ok(PLAN.minRisk({ entry: 500, atr: 1, symbol: "WIDE", min: 560 }) > PLAN.minRisk({ entry: 500, atr: 1 }));
    // a scanner call is charged its own stock's cost at the hour it was made
    const call = (/** @type {string} */ symbol) => ({ symbol, at: Date.parse("2027-01-04T10:00:00+05:30"), side: "long", entry: 100, stop: 99, t1: 102, outcome: "target", moveR: 2 });
    assert.equal(SCAN.netOf(/** @type {any} */ (call("TIGHT"))), Math.round((2 - flat) * 1000) / 1000);
    assert.equal(SCAN.netOf(/** @type {any} */ (call("WIDE"))), Math.round((2 - COSTS.roundTripPct({ symbol: "WIDE", min: 600 })) * 1000) / 1000);
    assert.equal(SCAN.netOf(/** @type {any} */ (call("WIDE")), 0.1), 1.9);
  } finally {
    COSTS.useSpreads(null);
  }
  assert.equal(COSTS.roundTripPct({ symbol: "WIDE", min: 600 }), flat);
});

test("the pre-open auction's lean is set against what the stocks did from 9:16, and says nothing before twenty sessions", () => {
  const day = session("2027-01-04", { tells: 0.6 });
  const pre = present(S.preOf(day));
  assert.equal(pre.n, 36);
  assert.equal(pre.k, 12);
  assert.ok(pre.lean[0] < -0.3 && pre.lean[1] > 0.3, "the book of 9:07, not what is left after the match at 9:08");
  // the top third leaned 0.34 on average: 0.6% of that is in the price fifteen minutes on, and stays
  assert.ok(Math.abs(pre.after[0][1] - 0.6 * pre.lean[1]) < 0.01 && Math.abs(pre.after[0][0] - 0.6 * pre.lean[0]) < 0.01, JSON.stringify(pre.after));
  assert.deepEqual(pre.after[1], pre.after[0]);
  assert.equal(S.preOf(session("2027-01-04", { auction: false })), null, "a session whose auction was not read counts for nothing");

  let study = S.empty();
  for (const d of dates(19)) study = /** @type {any} */ (S.addDay(study, session(d, { tells: 0.6 })));
  let v = S.preVerdict(study, 15);
  assert.deepEqual([v.word, v.sessions], ["too early", 19]);
  assert.match(v.text, /being measured \(19 of 20 sessions\)/);
  // the sessions differ a little, as real ones do; the lean still shows in every one
  for (const [k, d] of dates(6, Date.parse("2027-02-01")).entries()) study = /** @type {any} */ (S.addDay(study, session(d, { tells: 0.5 + 0.05 * k })));
  v = S.preVerdict(study, 15);
  assert.equal(v.word, "leads");
  assert.ok(/** @type {NonNullable<typeof v.t>} */ (v.t) >= 3 && /** @type {NonNullable<typeof v.hi>} */ (v.hi) > 0 && /** @type {NonNullable<typeof v.lo>} */ (v.lo) < 0);
  assert.match(v.text, /^the auction's lean has carried on: over the 15 minutes from 9:16 the stocks the auction leaned to buy did \+0\.\d\d% against the rest and those it leaned to sell −0\.\d\d% \(25 sessions\)$/);
  assert.equal(/** @type {{ m45: { word: string } }} */ (/** @type {unknown} */ (S.report(study).preopen)).m45.word, "leads");
  assert.match(S.lessons(study)[1], /^Pre-open auction: the auction's lean has carried on/);

  // an auction that tells nothing is said to tell nothing, however many sessions there are
  let none = S.empty();
  for (const [k, d] of dates(24).entries()) none = /** @type {any} */ (S.addDay(none, session(d, { tells: k % 2 ? 0.3 : -0.3 })));
  assert.equal(S.preVerdict(none).word, "not shown");
  let back = S.empty();
  for (const [k, d] of dates(24).entries()) back = /** @type {any} */ (S.addDay(back, session(d, { tells: -0.5 - 0.02 * k })));
  assert.equal(S.preVerdict(back).word, "fades");
});

test("splitOf is the arithmetic sortsOf speaks from", () => {
  const pairs = Array.from({ length: 22 }, (_, k) => ({ hi: { n: 10, net: 0.3 + 0.01 * (k % 3) }, lo: { n: 20, net: -0.1 } }));
  const s = splitOf(pairs);
  assert.deepEqual([s.sessions, s.hi, s.lo, s.diff], [22, 0.31, -0.1, 0.41]);
  const { word, text, ...same } = sortsOf(pairs);
  assert.deepEqual(same, s);
  assert.equal(word, "sorts");
  assert.deepEqual(splitOf([]), { sessions: 0, hi: null, lo: null, diff: null, t: null });
});
