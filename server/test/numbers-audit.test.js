"use strict";
// The arithmetic the audit of 28 December 2026 found wrong (docs/architecture/39-sniper-desk.md, findings N1 to N14): each
// test fails on the code as it was.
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
const J = require("../trading/journal");
const L = require("../riskguardian/limits");
const R = require("../trading/exitguard-rules");
const S = require("../market/scan");
const SU = require("../market/setups");
const T = require("../market/tradecore");
const { bandTick, onBand } = require("../market/ticks");
const { nextWeekday } = require("../market/intraplan");
const predict = require("../robot/predict");
const nse = require("../market/nse-holidays");
const { dayShare, exitMinFor } = require("../market/session");
const gate = require("../risk-gate");

const at = (/** @type {string} */ day, /** @type {string} */ hm) => Date.parse(`${day}T${hm}:00+05:30`);
let n = 0;
const fill = (/** @type {string} */ day, /** @type {string} */ hm, /** @type {string} */ side, /** @type {number} */ qty, /** @type {number} */ price, /** @type {string} */ product, orderId = `o${(n += 1)}`) => ({ id: `t${(n += 1)}`, orderId, at: at(day, hm), exchange: "NSE", symbol: "SBIN", side, qty, price, product, source: "kite" });

test("N1: an intraday short beside a delivery holding is its own trade, not a part-sale of the holding", () => {
  const trips = J.roundTrips([fill("2026-12-21", "10:00", "BUY", 100, 800, "CNC"), fill("2026-12-22", "10:00", "SELL", 50, 830, "MIS"), fill("2026-12-22", "11:00", "BUY", 50, 820, "MIS"), fill("2026-12-23", "10:00", "SELL", 100, 810, "CNC")]);
  assert.deepEqual(trips.map((t) => [t.product, t.side, t.qty, t.pnl]), [["CNC", "long", 100, 1000], ["MIS", "short", 50, 500]]);
});
test("N1: a position converted from intraday to delivery stays one trade", () => {
  const trips = J.roundTrips([fill("2026-12-21", "10:00", "BUY", 100, 800, "MIS"), fill("2026-12-23", "10:00", "SELL", 100, 810, "CNC")]);
  assert.equal(trips.length, 1);
  assert.deepEqual([trips[0].open, trips[0].pnl], [false, 1000]);
});
test("N1: an intraday position still open today is shown apart from the holding", () => {
  const trips = J.roundTrips([fill("2026-12-21", "10:00", "BUY", 100, 800, "CNC"), fill("2026-12-28", "10:00", "SELL", 50, 830, "MIS")]);
  assert.deepEqual(trips.map((t) => [t.product, t.side, t.open, t.pnl]), [["CNC", "long", true, 0], ["MIS", "short", true, 0]]);
});

test("N2: the live scanner keeps enough sessions for the set-up that needs this time of day in earlier ones", () => {
  // eleven quiet sessions, then a bar four times the usual at 11:00
  const bars = [];
  const days = [];
  for (let d = "2026-12-11"; days.length < 12; d = nse.nextTradingDay(d)) days.push(d);
  for (const day of days) {
    for (let i = 0; i < 75; i += 1) {
      const t = at(day, "09:15") + i * 300000;
      const up = i % 2 ? 0.2 : -0.2;
      bars.push({ t, o: 500, h: 500.4, l: 499.6, c: 500 + up, v: 10000 });
    }
  }
  const today = days[11];
  const now = at(today, "11:05");
  const seen = bars.filter((b) => b.t < now);
  const last = seen[seen.length - 1];
  Object.assign(last, { o: 500, l: 492, h: 500.2, c: 492.5 });
  const st = S.newState(/** @type {any} */ ({ symbol: "SBIN", token: 1 }));
  S.seed(st, /** @type {any} */ (seen.map((b) => ({ ...b }))), now + 1000);
  assert.ok(st.bars.length >= 750, `${st.bars.length} bars kept`);
  assert.ok(S.liveSetups(st, now + 1000).some((x) => x.id === "shock-fade" && x.side === "long"));
});

test("N3: at the square-off the trade leaves at that bar's open; what the bar does afterwards does not count", () => {
  const day = "2026-12-22";
  const exitMin = exitMinFor(day);
  assert.equal(exitMin, 15 * 60 + 25);
  const src = SU.backtest.toString();
  assert.ok(src.indexOf("exitOf(P.day[i])") < src.indexOf("s.stop : z.h >= s.stop"), "the clock is asked before the stop");
  const { walk } = require("../robot/levels");
  {
    const bar = (/** @type {string} */ hm, /** @type {number} */ o, /** @type {number} */ h, /** @type {number} */ l, /** @type {number} */ c) => ({ t: at(day, hm), o, h, l, c });
    const r = walk([bar("15:20", 100, 100.2, 99.9, 100.1), bar("15:25", 100.1, 109, 90, 105)], 0, 100, 98, 103, 1);
    assert.deepEqual([r.why, Math.round(r.r * 100)], ["time", 5]);
  }
});

test("N4: the break-even price counts the brokerage of every entry order", () => {
  const pos = { side: "long", qty: 1000, avg: 500, exchange: "NSE", product: "MIS" };
  const one = R.money(pos, 502);
  const four = R.money({ ...pos, entryBrokerage: 80 }, 502);
  assert.equal(one.charges.brokerage, 40);
  assert.equal(four.charges.brokerage, 100);
  assert.ok(four.net < one.net);
  assert.ok(must(R.floorOf({ ...pos, entryBrokerage: 80 })) >= must(R.floorOf(pos)));
});

test("N5: shares bought and sold the same day in CNC pay intraday charges; only the rest pays delivery", () => {
  const t = (/** @type {string} */ side, /** @type {number} */ quantity, /** @type {string} */ product, /** @type {string} */ orderId) => ({ exchange: "NSE", symbol: "SBIN", side, quantity, price: 800, product, orderId });
  const mis = L.chargesOf([t("BUY", 100, "MIS", "a"), t("SELL", 100, "MIS", "b")]);
  const cnc = L.chargesOf([t("BUY", 100, "CNC", "a"), t("SELL", 100, "CNC", "b")]);
  assert.equal(cnc.total, mis.total);
  const part = L.chargesOf([t("BUY", 100, "CNC", "a"), t("SELL", 40, "CNC", "b")]);
  assert.equal(part.dp, 0, "nothing left the account");
  const held = L.chargesOf([t("SELL", 100, "CNC", "b")]);
  assert.ok(held.dp > 0);
  assert.ok(part.total < L.chargesOf([t("BUY", 100, "CNC", "a")]).total + held.total);
});

test("1 Jan 2027: a stock with a curve of its own is read on the average of that and the one table; any other on the table", () => {
  const S = require("../market/session");
  try {
    // a stock whose volume comes evenly through the day, one with a hole in its day, one with too short a record
    const even = new Array(75).fill(1000);
    assert.equal(S.useShares({ EVEN: even, HOLES: even.map((v, i) => (i % 3 ? v : 0)), SHORT: [1, 2, 3], NONE: null }), 1);
    assert.equal(S.dayShare(0.2), dayShare(0.2));
    assert.ok(Math.abs(S.dayShare(0.2, "EVEN") - (S.dayShare(0.2) + 0.2) / 2) < 1e-12, "the average of the table and its own even curve");
    assert.equal(S.dayShare(0.2, "HOLES"), S.dayShare(0.2));
    assert.equal(S.dayShare(0.2, "UNKNOWN"), S.dayShare(0.2));
    assert.equal(S.dayShare(1, "EVEN"), 1);
    assert.equal(S.dayShare(0, "EVEN"), 0);
    // the scanner and the live call read it for their stock: the same volume at 10:15 is "more than usual" for a stock whose own mornings are quiet
    const I = require("../market/intraday");
    const bars = Array.from({ length: 12 }, (_, i) => ({ t: new Date(Date.parse("2026-12-01T09:15:00+05:30") + i * 300000).toISOString(), o: 100, h: 100.5, l: 99.5, c: 100 + i * 0.05, v: 1000 }));
    const call = (/** @type {string | null} */ symbol) => /** @type {any} */ (I.liveCall(/** @type {any} */ ({ symbol, bars, quote: { last: 100.6, open: 100, high: 100.6, low: 99.5, prevClose: 99.8, avgPrice: 100.2, volume: 12000, time: "2026-12-01T10:15:00+05:30" }, atr: 2, done: { o: 99, h: 100, l: 98, c: 99.8, v: 75000 }, nowMs: Date.parse("2026-12-01T10:15:00+05:30"), avgVolume: 75000 })));
    const plain = call(null);
    const own = call("EVEN");
    assert.ok(plain.available && own.available);
    assert.ok(own.movement.volumePace > plain.movement.volumePace, `${own.movement.volumePace} against ${plain.movement.volumePace}`);
  } finally {
    S.useShares(null);
  }
  assert.equal(S.dayShare(0.2, "EVEN"), S.dayShare(0.2), "put back");
});

test("N6, N9: one volume curve for the desk and the scanner", () => {
  assert.equal(dayShare(0), 0);
  assert.equal(dayShare(1), 1);
  assert.equal(dayShare(2), 1);
  // 1 Jan 2027: the curve is the day's U-shape that Stocks of the Day used, for every page (it was a smooth one here)
  assert.ok(dayShare(0.1) > 0.17 && dayShare(0.1) < 0.185, "a tenth of the day has traded about 18% of its volume");
  assert.ok(dayShare(0.5) > 0.5 && dayShare(0.5) < 0.53, "half the session has traded about half the volume (the smooth curve said 57%)");
  assert.ok(dayShare(0.8) > 0.72 && dayShare(0.8) < 0.75, "by 2:15 PM about 73% (the smooth curve said 84%)");
  const { CUM_SHARE } = require("../market/session");
  assert.equal(require("../market/daypicks").CUM_SHARE, CUM_SHARE, "Stocks of the Day reads the same table");
  for (const slot of [0, 2, 11, 35, 59, 74]) assert.ok(Math.abs(dayShare((slot + 1) / 75) - CUM_SHARE[slot]) < 1e-12, `the end of slot ${slot}`);
  let before = 0;
  for (let k = 1; k <= 375; k += 1) {
    const v = dayShare(k / 375);
    assert.ok(v > before, `it only rises (minute ${k})`);
    before = v;
  }
});

test("N7: the next session skips NSE's holidays, not only weekends", () => {
  let holiday = "";
  for (let d = "2026-01-01"; d < "2027-01-01" && !holiday; d = new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10)) {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (dow >= 2 && dow <= 5 && !nse.isTradingDay(d)) holiday = d;
  }
  assert.ok(holiday, "the built-in list has a weekday holiday in 2026");
  const before = nse.prevTradingDay(holiday);
  for (const next of [nextWeekday(before), predict.nextWeekday(before)]) {
    assert.equal(next, nse.nextTradingDay(before));
    assert.notEqual(next, holiday);
  }
});

test("N10: a trigger is a price the stock can trade at: the step follows the price band", () => {
  assert.deepEqual([120, 500, 1200, 6000, 12000, 25000].map(bandTick), [0.01, 0.05, 0.1, 0.5, 1, 5]);
  assert.deepEqual([onBand(1200.05 + 1e-9), onBand(120.013), onBand(6000.3), onBand(null)], [1200.1, 120.01, 6000.5, null]);
});

test("N12: a budget that buys exactly 100 shares buys 100", () => {
  // an entry whose distance to the stop is a hair over 30 paise in floating point
  let entry = 101;
  while (Math.floor(30 / (entry - (Math.round(entry * 10 - 3) / 10))) !== 99) entry = Math.round(entry * 10 + 1) / 10;
  const stop = Math.round(entry * 10 - 3) / 10;
  const out = gate.gate({ symbol: "SBIN", side: "long", entry, stop, targets: [entry + 1], settings: /** @type {any} */ ({ capital: 6000, riskPct: 0.5, maxPositionPct: 1000, maxSectorPct: 1000, maxGrossPct: 1000 }), positions: [], standing: null });
  assert.equal(out.qty, 100);
});

test("N13: the plan's risk is measured between the prices that are sent", () => {
  const p = must(T.planOf({ day: /** @type {any} */ ({ state: "long", plan: { entry: 3301.23, stop: 3300.94, targets: [{ price: 3301.9 }] } }), tickSize: 0.1 }));
  assert.equal(p.riskPerShare, Math.round((/** @type {NonNullable<typeof p.entry>} */ (p.entry) - /** @type {NonNullable<typeof p.stop>} */ (p.stop)) * 100) / 100);
  assert.equal(T.planOf({ day: /** @type {any} */ ({ state: "long", plan: { entry: 3301.02, stop: 3300.98, targets: [{ price: 3303 }] } }), tickSize: 0.1 }), null, "entry and stop on the same step: no plan");
});

test("N14: a stop the price gapped through is settled at the open it would have filled at", () => {
  const call = { side: "long", entry: 100, stop: 98, target: 106, riskPerShare: 2, at: 1000 };
  const out = must(T.settle(/** @type {any} */ (call), [{ t: 1000, o: 100, h: 100.5, l: 99.8, c: 100.2 }, { t: 61000, o: 96, h: 96.5, l: 95, c: 96 }]));
  assert.equal(out.how, "stop");
  assert.equal(out.price, 95.98, "the open, less the slippage of a market exit");
});

test("N9: with a bar missing the opening range is still the bars before 9:30, not the first three bars", () => {
  const all = Array.from({ length: 75 }, (_, i) => ({ t: at("2026-12-24", "09:15") + i * 300000, o: 100, h: 101 + (i === 3 ? 5 : 0), l: 99, c: 100, v: 1000 }));
  const gap = all.filter((_, i) => i !== 1); // nothing traded from 9:20 to 9:25
  const orh = (/** @type {import("../types/market").Bar[]} */ bars) => require("../market/levelmap").formed(bars).find((x) => x.kind === "orh");
  assert.deepEqual([must(orh(all)).price, must(orh(all)).from], [101, 3]);
  assert.deepEqual([must(orh(gap)).price, must(orh(gap)).from], [101, 2], "the 9:30 bar's high of 106 is not part of it");
  assert.equal(orh(all.slice(0, 3)), undefined, "still forming at 9:29");
});

test("N17: a session whose last bar is 3:10 PM is complete: an F&O stock's trading ends at 3:15 PM", () => {
  const { lastBarIn } = require("../market/replay");
  assert.deepEqual(["15:05", "15:10", "15:25"].map((x) => lastBarIn(`2026-12-24T${x}:00+0530`)), [false, true, true]);
  assert.equal(lastBarIn(/** @type {any} */ (undefined)), false);
});
