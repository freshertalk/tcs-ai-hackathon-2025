"use strict";
// "Day's trades" (trading/daytrades.js, daytrades.js): what became of each stock traded on a day, and the record kept of it. Made-up trades only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const D = require("../trading/daytrades");
const { DayTrades } = require("../daytrades");
const { TradeJournal } = require("../trading/journal");
const { TradingError } = require("../trading/service");
const { Supervisor } = require("../supervisor");
const { FileDocs } = require("../docs");

const quiet = { log() {}, error() {}, warn() {} };
const DAY = "2027-01-04"; // a Monday
const ms = (/** @type {string} */ hm, day = DAY) => Date.parse(`${day}T${hm}:00+05:30`);
let n = 0;
/** One fill. */
const fill = (/** @type {string} */ symbol, /** @type {string} */ side, /** @type {number} */ qty, /** @type {number} */ price, /** @type {string} */ hm, /** @type {any} */ x = {}) => ({ id: `k:NSE:${(n += 1)}`, orderId: `o${n}`, exchange: "NSE", symbol, product: "MIS", side, qty, price, at: ms(hm), ...x });
const rows = (/** @type {any[]} */ fills, /** @type {any} */ more = {}) => Object.fromEntries(D.rowsOf({ fills, ...more }).map((r) => [`${r.symbol}:${r.product}`, r]));

test("a long and a short, closed, open and partly closed, with quantity and average of each side", () => {
  const r = rows([
    fill("AAA", "BUY", 100, 10, "09:20"), fill("AAA", "BUY", 300, 12, "09:30"), fill("AAA", "SELL", 400, 13, "10:00"),
    fill("BBB", "SELL", 50, 20, "09:40"), fill("BBB", "BUY", 50, 19, "11:00"),
    fill("CCC", "BUY", 10, 5, "09:50"),
    fill("DDD", "SELL", 30, 7, "10:10"), fill("DDD", "BUY", 10, 6, "10:20"),
  ]);
  assert.deepEqual([r["AAA:MIS"].status, r["AAA:MIS"].ways, r["AAA:MIS"].bought, r["AAA:MIS"].sold, r["AAA:MIS"].open], ["closed", ["long"], { qty: 400, avg: 11.5 }, { qty: 400, avg: 13 }, 0]);
  assert.deepEqual([r["BBB:MIS"].status, r["BBB:MIS"].ways], ["closed", ["short"]]);
  assert.deepEqual([r["CCC:MIS"].status, r["CCC:MIS"].sold, r["CCC:MIS"].open], ["open", null, 10]);
  assert.deepEqual([r["DDD:MIS"].status, r["DDD:MIS"].ways, r["DDD:MIS"].open], ["partly", ["short"], 20]);
  const list = D.rowsOf({ fills: [fill("AAA", "BUY", 1, 1, "09:20"), fill("BBB", "BUY", 1, 1, "09:30")] });
  assert.deepEqual(list.map((x) => x.symbol), ["BBB", "AAA"], "the stock traded last stands first");
  assert.deepEqual(D.countsOf(D.rowsOf({ fills: [fill("AAA", "BUY", 1, 1, "09:20"), fill("AAA", "SELL", 1, 1, "09:21"), fill("AAA", "BUY", 1, 1, "09:22", { product: "CNC" }), fill("BBB", "BUY", 1, 1, "09:30"), fill("BBB", "SELL", 1, 1, "09:31")] })), { stocks: 2, open: 1, closed: 1 });
});

test("both ways in a day, also through nothing in one order; several fills of an order are one line; a repeated fill counts once", () => {
  const a = fill("AAA", "BUY", 100, 10, "09:20");
  const r = rows([a, a, fill("AAA", "SELL", 60, 11, "09:30", { orderId: "S1" }), fill("AAA", "SELL", 90, 12, "09:30", { orderId: "S1" })])["AAA:MIS"];
  assert.deepEqual([r.ways, r.open, r.status, r.bought], [["long", "short"], 50, "partly", { qty: 100, avg: 10 }]);
  assert.deepEqual(r.orders.map((o) => [o.side, o.qty, o.avg, o.n]), [["BUY", 100, 10, 1], ["SELL", 150, 11.6, 2]]);
});

test("delivery: shares sold that were already held are never a short; the same stock in two products is two rows; only shares are listed", () => {
  const c = { product: "CNC" };
  const r = rows([fill("AAA", "SELL", 20, 10, "09:20", c), fill("BBB", "BUY", 5, 10, "09:25", c), fill("BBB", "SELL", 8, 11, "10:25", c), fill("AAA", "BUY", 7, 9, "09:30"), fill("NIFTY27JANFUT", "BUY", 75, 24000, "09:31", { exchange: "NFO", product: "NRML" })]);
  assert.deepEqual(Object.keys(r).sort(), ["AAA:CNC", "AAA:MIS", "BBB:CNC"]);
  assert.deepEqual([r["AAA:CNC"].ways, r["AAA:CNC"].status, r["AAA:CNC"].open, r["AAA:CNC"].squares], [["holdings"], "closed", 0, false]);
  assert.deepEqual([r["BBB:CNC"].ways, r["BBB:CNC"].open], [["long", "holdings"], 0]);
  assert.equal(r["AAA:MIS"].squares, true);
  // an old Console file names no product
  const old = rows([fill("AAA", "SELL", 5, 10, "09:20", { product: "" }), fill("AAA", "BUY", 5, 9, "09:30", { product: "" }), fill("BBB", "SELL", 5, 9, "09:30", { product: "" })]);
  assert.deepEqual([old["AAA:"].intraday, old["AAA:"].ways, old["BBB:"].intraday, old["BBB:"].ways], [true, ["short"], false, ["holdings"]]);
});

test("shares converted to delivery are said to be, and no longer have a square-off; a fill not yet in the positions is no conversion", () => {
  const fills = [fill("AAA", "BUY", 100, 10, "09:20")];
  const marks = { "NSE:AAA": { lower: 9, upper: 11, squareOff: "3:25 PM" } };
  const r = rows(fills, { marks, held: { "NSE:AAA:MIS": 0, "NSE:AAA:CNC": 100 } })["AAA:MIS"];
  assert.deepEqual([r.moved, r.open, r.status, r.squareOff], [{ to: "CNC", qty: 100 }, 100, "open", null]);
  const part = rows(fills, { marks, held: { "NSE:AAA:MIS": 60, "NSE:AAA:CNC": 40 } })["AAA:MIS"];
  assert.deepEqual([part.moved, part.squareOff, part.lower, part.upper], [{ to: "CNC", qty: 40 }, "3:25 PM", 9, 11]);
  assert.equal(rows(fills, { marks, held: { "NSE:AAA:MIS": 0 } })["AAA:MIS"].moved, null);
});

/** A trading service with made-up answers and its own record. */
function account() {
  const a = /** @type {any} */ ({ trades: [], net: [], quotes: {}, on: true, fail: "", reads: 0 });
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-days-")));
  a.docs = docs;
  a.service = {
    docs,
    journal: new TradeJournal(docs),
    market: { kiteAuth: () => (a.on ? {} : null), quotes: async () => ({ quotes: a.quotes }) },
    trades: async () => {
      a.reads += 1;
      if (a.fail) throw new Error(a.fail);
      return a.trades;
    },
    positions: async () => ({ net: a.net }),
    squareOffMinOf: () => 925,
  };
  return a;
}
const kite = (/** @type {string} */ id, /** @type {string} */ symbol, /** @type {string} */ side, /** @type {number} */ quantity, /** @type {number} */ price, /** @type {string} */ hm, day = DAY) => ({ id, orderId: `o-${id}`, exchange: "NSE", symbol, side, product: "MIS", quantity, price, at: new Date(ms(hm, day)).toISOString() });

test("the running day is read and kept; a failed, empty or shorter answer takes nothing away, and saving again makes no second copy", async () => {
  const a = account();
  let now = ms("10:00");
  const book = new DayTrades({ services: () => [a.service], now: () => now, log: quiet }).of(a.service);
  a.trades = [kite("1", "AAA", "BUY", 10, 100, "09:30"), kite("2", "AAA", "SELL", 4, 101, "09:40"), kite("0", "OLD", "BUY", 1, 1, "15:00", "2027-01-01")];
  a.quotes = { AAA: { lowerCircuit: 90, upperCircuit: 110 } };
  let v = await book.view();
  assert.deepEqual([v.date, v.live, v.source, v.counts, v.rows.length], [DAY, true, "record", { stocks: 1, open: 1, closed: 0 }, 1]);
  assert.deepEqual([v.rows[0].status, v.rows[0].open, v.rows[0].lower, v.rows[0].upper, v.rows[0].squareOff], ["partly", 6, 90, 110, "3:25 PM"]);
  const saved = v.savedAt;
  now += 2 * 60000;
  a.quotes = {}; // no answer for the levels: the last known stay
  v = await book.view();
  assert.deepEqual([v.savedAt, v.rows[0].upper], [saved, 110], "nothing new: nothing written");
  a.fail = "down";
  v = await book.view();
  assert.deepEqual([v.live, v.rows.length, /did not answer/.test(v.error)], [false, 1, true]);
  a.fail = "";
  a.trades = [];
  v = await book.view();
  assert.equal(v.rows[0].open, 6);
  a.trades = [kite("3", "AAA", "SELL", 6, 102, "10:30")];
  now = ms("10:31");
  v = await book.view();
  assert.deepEqual([v.rows[0].status, v.rows[0].sold], ["closed", { qty: 10, avg: 101.6 }]);
  a.on = false; // not logged in: the record is still there
  v = await book.view();
  assert.deepEqual([v.connected, v.live, v.rows[0].status], [false, false, "closed"]);
});

test("a day before the record comes from the Journal, without levels; the fuller of the two is shown; the days lead to one another", async () => {
  const a = account();
  let now = ms("18:00");
  const book = new DayTrades({ services: () => [a.service], now: () => now, log: quiet }).of(a.service);
  a.service.journal.ingestKite([kite("7", "AAA", "SELL", 5, 50, "11:00", "2026-12-30"), kite("8", "AAA", "BUY", 5, 48, "12:00", "2026-12-30")]);
  let v = await book.view("2026-12-30");
  assert.deepEqual([v.source, v.rows[0].ways, v.rows[0].status, v.rows[0].lower, v.rows[0].squareOff, v.savedAt], ["journal", ["short"], "closed", null, null, null]);
  a.trades = [kite("1", "BBB", "BUY", 10, 100, "09:30")];
  a.quotes = { BBB: { lowerCircuit: 90, upperCircuit: 110 } };
  v = await book.view();
  assert.deepEqual([v.first, v.last, v.prev, v.next, v.closed], ["2026-12-30", "2026-12-30", "2027-01-01", null, ""]);
  // the next day a Console file brings what was missed
  now = ms("10:00", "2027-01-05");
  a.service.journal.ingestKite([...a.trades, kite("2", "BBB", "SELL", 10, 104, "14:00")]);
  v = await book.view(DAY);
  assert.deepEqual([v.source, v.rows[0].status, v.rows[0].upper, v.next, v.live], ["journal", "closed", 110, "2027-01-05", false]);
  const sunday = await book.view("2027-01-03");
  assert.deepEqual([sunday.rows.length, sunday.closed, sunday.source, sunday.last], [0, "Weekend", "none", "2026-12-30"]);
  for (const bad of ["2027-02-30", "x", "2030-01-01", "1999-01-01"]) await assert.rejects(book.view(bad), TradingError);
});

test("kept without the page open: every five minutes in the session, once after it, and not on a holiday or without a login", async () => {
  const a = account();
  const b = account();
  b.on = false;
  let now = ms("09:10");
  const all = new DayTrades({ services: () => [a.service, b.service], now: () => now, log: quiet });
  assert.equal(all.due(), "");
  now = ms("09:20");
  a.trades = [kite("1", "AAA", "BUY", 10, 100, "09:18")];
  assert.match(all.due(), /of 1 account to be read/);
  assert.deepEqual(await all.run(), { read: 1 });
  assert.equal(all.due(), "");
  now = ms("09:26");
  a.fail = "down";
  assert.deepEqual(await all.run(), { read: 0 });
  assert.equal(all.due(), "", "a failed read waits for its next turn");
  a.fail = "";
  now = ms("15:46");
  a.trades.push(kite("2", "AAA", "SELL", 10, 101, "15:25"));
  await all.run();
  now = ms("20:00");
  assert.equal(all.due(), "", "the last read of the day is done");
  b.on = true; // someone logs in during the evening: their day is still saved
  assert.match(all.due(), /of 1 account/);
  a.on = false;
  assert.equal((await all.of(a.service).view(DAY)).rows[0].status, "closed");
  assert.equal(b.docs.read("trading/day-trades/2027-01.json", null), null, "one account's day is never in another's record");
  now = ms("11:00", "2027-01-03");
  assert.equal(all.due(), "");
});

test("the supervisor tells of a duty that runs all day only when it fails", async () => {
  let fail = false;
  let now = ms("10:00");
  const s = new Supervisor(/** @type {any} */ ({ docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-often-"))), now: () => now, log: quiet, graceMs: 0, isTradingDay: () => true, duties: [{ id: "x", name: "X", what: "", light: true, often: true, every: 60000, due: () => "now", run: async () => { if (fail) throw new Error("no"); } }] }));
  await s.tick();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(s.status().events.length, 0);
  fail = true;
  now += 3600000;
  await s.tick();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(s.status().events.map((/** @type {any} */ e) => e.kind), ["failed"]);
});
