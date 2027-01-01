"use strict";
// Trading 2.0 (6 Dec 2026): every trade before 1 Nov 2026 against every one since, measured the same way. Made-up trades only
// (no one's account); the journal's own summarize() and health score.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { compareEras, welch, twoProp, wilson, tP, normCdf, SPLIT } = require("../trading/eras");
const { summarize, TradeJournal } = require("../trading/journal");
const { FileDocs } = require("../docs");
const { surely } = require("./helpers/surely");

const at = (/** @type {string} */ day, /** @type {string} */ hhmm) => Date.parse(`${day}T${hhmm}:00+05:30`);
let seq = 0;
/**
 * A closed intraday trip: entered at `inAt`, held `hold` minutes, net result `net` (charges 20 on top of it).
 * @param {string} day
 * @param {string} inAt
 * @param {number} hold
 * @param {number} net
 */
function trip(day, inAt, hold, net, { symbol = "SBIN", side = "long", value = 100000, setup = "" } = {}) {
  seq += 1;
  const entryAt = at(day, inAt);
  return { key: `t${seq}`, symbol, exchange: "NSE", side, intraday: true, open: false, entryAt, exitAt: entryAt + hold * 60000, entryAvg: value / 100, qty: 100, maxQty: 100, pnl: net + 20, charges: 20, brokerage: 10, net, holdMin: hold, tags: setup ? { setup } : null };
}
const days = (/** @type {string} */ from, /** @type {number} */ n) => {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); out.length < n; t += 86400000) {
    const w = new Date(t).getUTCDay();
    if (w !== 0 && w !== 6) out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
};

test("the tests against chance give the textbook answers", () => {
  assert.ok(Math.abs(normCdf(1.96) - 0.975) < 1e-4);
  assert.ok(Math.abs(surely(tP(2.306, 8)) - 0.05) < 2e-3, "t = 2.306 with 8 degrees of freedom is the 5% line");
  assert.ok(Math.abs(surely(welch([1, 2, 3, 4, 5], [6, 7, 8, 9, 10])) - 0.00105) < 2e-4);
  assert.ok(Math.abs(surely(twoProp(50, 100, 70, 100)) - 0.0039) < 3e-4);
  assert.equal(welch([1], [2, 3]), null, "too little to test");
  assert.deepEqual(wilson(50, 100), [40.4, 59.6]);
});

test("two eras split on 1 Nov 2026 by the day a trade closed, each measured as the Journal measures a period, and the habits read", () => {
  const trips = /** @type {any} */ ([]);
  // before: 2017 to Oct 2026 — many trades a day, the opening rush, re-entries straight after a loss, losers held long
  for (const d of days("2017-04-03", 30)) {
    trips.push(trip(d, "09:16", 40, -900), trip(d, "09:20", 5, 300), trip(d, "09:58", 30, -700), trip(d, "10:05", 6, 200), trip(d, "13:30", 20, 250, { side: "short", symbol: "INFY" }));
  }
  for (const d of days("2026-09-01", 20)) trips.push(trip(d, "09:17", 45, -800), trip(d, "11:10", 10, 400), trip(d, "11:40", 8, 350, { symbol: "TCS" }));
  // bought on Friday 30 Oct, sold on Monday 2 Nov: it counts after (Zerodha's P&L counts the day a trade closed)
  trips.push({ ...trip("2026-10-30", "15:00", 0, 500, { symbol: "ITC" }), intraday: false, exitAt: at("2026-11-02", "09:40"), holdMin: 4000 });
  // after: from 1 Nov 2026 — fewer trades, no opening rush, losers cut fast, winners kept, a named setup
  for (const d of days("2026-11-02", 12)) trips.push(trip(d, "10:15", 4, -300, { symbol: "HDFCBANK", setup: "VWAP pullback" }), trip(d, "11:00", 35, 900, { symbol: "ITC", setup: "VWAP pullback" }));
  const r = compareEras(trips, { summarize, now: Date.parse("2026-12-06T12:00:00+05:30") });

  assert.equal(r.split, SPLIT);
  assert.equal(r.before.trades, 30 * 5 + 20 * 3);
  assert.equal(r.after.trades, 12 * 2 + 1);
  assert.equal(r.before.fromDay, "2017-04-03");
  assert.equal(surely(r.before.toDay) < "2026-11-01", true);
  assert.equal(r.after.fromDay, "2026-11-02");
  // the same figures the Journal shows for a period, and its health score
  assert.deepEqual(r.after.summary, summarize(trips.filter((/** @type {{ exitAt: number; }} */ t) => t.exitAt >= at("2026-11-01", "00:00"))));
  assert.ok(surely(r.after.health).score > surely(r.before.health).score);
  // the habits
  const hb = r.before.habits;
  const ha = r.after.habits;
  assert.deepEqual([hb.tradesPerDay, ha.tradesPerDay], [4.2, 2.1]); // 210 trades on 50 days; 25 on 12
  assert.deepEqual([hb.slots[0].trades, ha.openShare], [30 * 2 + 20, 0]); // the opening rush
  // 9:58 and 10:05 come 2 and 9 minutes after the 9:56 loss; 11:10 is an hour after the 10:02 loss
  assert.deepEqual([hb.quick.trades, ha.quick.trades], [30 * 2, 0]);
  assert.deepEqual([hb.again.trades, ha.again.trades], [30 * 2 + 20, 0]); // SBIN again after an SBIN loss
  assert.deepEqual([hb.holdLoss, hb.holdWin, ha.holdLoss, ha.holdWin], [40, 8, 4, 35]);
  assert.equal(ha.setups.top[0].key, "VWAP pullback");
  assert.equal(surely(ha.kinds.find((k) => k.key === "delivery")).trades, 1);
  // the changes: results tested against chance, habits judged as behaviour
  const c = Object.fromEntries(r.changes.map((x) => [x.key, x]));
  assert.equal(c.expectancy.verdict, "better");
  assert.equal(c.expectancy.sure, "clear");
  assert.ok(surely(c.expectancy.p) < 0.05);
  assert.equal(c.winRate.verdict, "worse"); // 62% before, 52% now: fewer wins, bigger ones
  assert.deepEqual([c.quickShare.verdict, c.quickShare.sure], ["better", "real"]);
  assert.deepEqual([c.holdLoss.verdict, c.holdWin.verdict, c.tradesPerDay.verdict], ["better", "better", "better"]);
  assert.equal(c.worstLossRun.verdict, "info", "shown, not judged");
  assert.equal(r.verdict.early, false);
  assert.ok(r.verdict.clearBetter >= 1);
  assert.match(r.verdict.line, /^Trading 2\.0 so far \(25 trades over 12 days\): \d+ of \d+ measures are better than before/);
  const b = Object.fromEntries(r.behaviour.map((x) => [x.key, x]));
  assert.equal(b.quick.tone, "up");
  assert.equal(b.hold.tone, "up");
  assert.match(b.hold.text, /Losers go faster than winners/);
});

test("too few trades after the split: the results are too early to judge, the read says so; another split day can be asked for", () => {
  const trips = /** @type {any} */ ([]);
  for (const d of days("2025-01-06", 40)) trips.push(trip(d, "10:00", 10, d.endsWith("2") ? -400 : 300));
  for (const d of days("2026-11-03", 3)) trips.push(trip(d, "10:30", 12, 500));
  const r = compareEras(trips, { summarize, now: Date.parse("2026-12-06T12:00:00+05:30") });
  assert.equal(r.after.trades, 3);
  assert.equal(r.verdict.early, true);
  assert.ok(r.changes.filter((x) => x.kind === "result" && x.verdict !== "na").every((x) => x.sure === "early")); // "na": no losses yet, so no profit factor
  assert.match(r.verdict.line, /too few to tell skill from luck/);
  // a different first day of Trading 2.0
  const r2 = compareEras(trips, { summarize, split: "2025-02-01", now: Date.parse("2026-12-06T12:00:00+05:30") });
  assert.equal(r2.split, "2025-02-01");
  assert.ok(r2.after.trades > 3);
  // nothing after the split yet
  const none = compareEras(trips.filter((/** @type {{ exitAt: number; }} */ t) => t.exitAt < at("2026-11-01", "00:00")), { summarize });
  assert.equal(none.after.trades, 0);
  assert.deepEqual(none.changes, []);
  assert.match(none.verdict.line, /No trade has closed since Trading 2\.0 began/);
});

test("the journal compares every trade on record, whatever the period, and kind narrows both eras", () => {
  const j = new TradeJournal(new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-eras-"))));
  let n = 0;
  const fill = (/** @type {string} */ time, /** @type {string} */ side, /** @type {number} */ qty, /** @type {number} */ price, /** @type {string} */ symbol, product = "MIS") => ({ id: `f${(n += 1)}`, exchange: "NSE", symbol, side, qty, price, at: Date.parse(`${time}+05:30`), product, source: "kite" });
  j.add([fill("2018-01-24T09:30:00", "BUY", 100, 250, "SBIN"), fill("2018-01-24T10:00:00", "SELL", 100, 248, "SBIN")], "kite");
  j.add([fill("2026-11-20T09:45:00", "BUY", 10, 1500, "INFY"), fill("2026-11-20T10:30:00", "SELL", 10, 1512, "INFY")], "kite");
  j.add([fill("2026-11-23T09:45:00", "BUY", 5, 3000, "TCS", "CNC"), fill("2026-11-25T10:30:00", "SELL", 5, 3050, "TCS", "CNC")], "kite");
  const all = j.eras({}, Date.parse("2026-12-06T12:00:00+05:30"));
  assert.deepEqual([all.before.trades, all.after.trades, all.before.fromDay], [1, 2, "2018-01-24"]);
  assert.ok(all.before.summary.net < 0 && all.after.summary.net > 0);
  const intra = j.eras({ kind: "intraday" }, Date.parse("2026-12-06T12:00:00+05:30"));
  assert.deepEqual([intra.before.trades, intra.after.trades, intra.kind], [1, 1, "intraday"]);
});
