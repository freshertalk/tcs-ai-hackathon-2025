"use strict";
// Your own orders, told to your phone (trade-notes.js). Zerodha is not here: its updates and its list of trades are made up.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { TradeNotes, walk } = require("../trade-notes");
const { Voice } = require("../messages");

const T0 = Date.parse("2027-01-04T10:30:00+05:30");
function desk(over = {}) {
  const x = /** @type {any} */ ({ t: T0, sent: [], trades: [], rows: [], reads: 0, n: 0, wanted: true });
  const now = () => x.t;
  x.notes = new TradeNotes({ voice: new Voice({ now }), send: (m) => x.sent.push(m), wanted: () => x.wanted, trades: async () => ((x.reads += 1), x.trades), rows: () => x.rows, now, quiet: 1e6, soon: 0, log: /** @type {any} */ ({ error: (/** @type {string} */ m) => assert.fail(m) }), ...over });
  /** an order that filled: in the trades list (unless late), and told */
  x.fill = async (/** @type {string} */ side, /** @type {number} */ qty, /** @type {number} */ price, /** @type {any} */ o = {}) => {
    const id = `o${(x.n += 1)}`;
    const base = { exchange: "NSE", symbol: "SBIN", product: "MIS", ...(o.of || {}) };
    if (!o.late) x.trades.push({ id: `t${x.n}`, orderId: id, ...base, side, quantity: qty, price, at: new Date(x.t + 5.5 * 3600000).toISOString().slice(0, 19).replace("T", " ") });
    x.notes.order({ order_id: id, status: "COMPLETE", exchange: base.exchange, tradingsymbol: base.symbol, product: base.product, transaction_type: side, order_type: o.type || "MARKET", quantity: qty, filled_quantity: qty });
    if (!o.hold) await x.settle(base.symbol, base.product);
    return id;
  };
  x.settle = async (symbol = "SBIN", product = "MIS") => {
    await x.notes.settle(`NSE:${symbol}:${product}`);
    await new Promise((r) => setImmediate(r));
  };
  x.stop = async (/** @type {string} */ side, /** @type {number} */ at, id = "s1") => {
    x.notes.order({ order_id: id, status: "TRIGGER PENDING", exchange: "NSE", tradingsymbol: "SBIN", product: "MIS", transaction_type: side, order_type: "SL-M", quantity: 10, filled_quantity: 0, trigger_price: at });
    await new Promise((r) => setTimeout(r, 4));
  };
  return x;
}

test("bought, protected, locked in, and closed by the trailing stop: one message for each, with the true figures", async () => {
  const d = desk();
  await d.fill("BUY", 10, 800);
  assert.match(d.sent[0], /BUY EXECUTED · SBIN\*\n10 shares at ₹800[\s\S]*No stop-loss at Zerodha yet/);
  await d.stop("SELL", 795);
  assert.match(d.sent[1], /STOP-LOSS PLACED · SBIN\* · ₹795/);
  await d.stop("SELL", 797);
  assert.equal(d.sent.length, 2, "a stop still under the entry moves in silence");
  await d.stop("SELL", 804);
  assert.match(d.sent[2], /about ₹40 secured/);
  await d.stop("SELL", 806);
  assert.equal(d.sent.length, 3, "a minute later: silence");
  d.t += 16 * 60000;
  await d.stop("SELL", 810);
  assert.match(d.sent[3], /TRAILING STOP RAISED · SBIN\* · ₹810\n.*about ₹100 secured/);
  await d.fill("SELL", 10, 809.5, { type: "SL-M" });
  assert.match(d.sent[4], /TRAILING STOP EXECUTED · SBIN\* · \*\+₹\d+\*.*\nSold 10 at ₹809\.5 · entry ₹800 · held 16 min\nNet of estimated charges · \+\d\.\d× the initial risk/);
  assert.equal(d.sent.length, 5);
});

test("a stop that rests before the fill is told goes into the same message", async () => {
  const d = desk();
  await d.fill("SELL", 10, 800, { hold: true });
  await d.stop("BUY", 804);
  await d.settle();
  assert.equal(d.sent.length, 1);
  assert.match(d.sent[0], /SHORT SELL EXECUTED · SBIN[\s\S]*Stop-loss ₹804 · risk about ₹40/);
});

test("added, part closed, closed: the result is of the whole round trip", async () => {
  const d = desk();
  await d.fill("BUY", 10, 800);
  await d.fill("BUY", 10, 810);
  assert.match(d.sent[1], /10 shares at ₹810 · Intraday\nPosition now long 20 at ₹805/);
  await d.fill("SELL", 5, 815);
  assert.match(d.sent[2], /PART CLOSED · SBIN\* · \+₹\d+\nSold 5 at ₹815 · 15 long remain/);
  await d.fill("SELL", 15, 795);
  assert.match(d.sent[3], /POSITION CLOSED · SBIN\* · \*−₹1\d\d\*/, "5 × 10 − 15 × 10 = −100, and the charges");
});

test("one order in many pieces, or a list of trades that lags: one message, and only when the figures are there", async () => {
  const d = desk();
  const id = await d.fill("BUY", 10, 800, { late: true });
  assert.equal(d.sent.length, 0);
  d.trades.push({ id: "a", orderId: id, exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", quantity: 4, price: 800, at: "2027-01-04 10:30:00" });
  await d.settle();
  assert.equal(d.sent.length, 0, "four of ten are in the list");
  d.trades.push({ id: "b", orderId: id, exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", quantity: 6, price: 801, at: "2027-01-04 10:30:01" });
  await d.settle();
  assert.match(d.sent[0], /10 shares at ₹800\.6/);
  // it never comes: said without figures
  await d.fill("SELL", 10, 805, { late: true });
  for (let i = 0; i < 6; i += 1) await d.settle();
  assert.match(d.sent[1], /ORDER EXECUTED · SBIN[\s\S]*delayed/);
});

test("more sold than held: closed, and the turn is said loudly", async () => {
  const d = desk();
  await d.fill("BUY", 10, 800);
  await d.fill("SELL", 15, 805);
  assert.match(d.sent[1], /POSITION CLOSED · SBIN\* · \*\+₹/);
  assert.match(d.sent[2], /^⚠️ \*POSITION REVERSED · SBIN\*\nNow short 5 at ₹805/);
});

test("shares sold from the demat account are no short sale", async () => {
  const d = desk();
  await d.fill("SELL", 10, 800, { of: { product: "CNC" } });
  assert.match(d.sent[0], /SELL EXECUTED · SBIN\*\n10 shares at ₹800 · Delivery, from holdings/);
});

test("a position opened before this was listening: its stop is known from the live book, and its result from the trades", async () => {
  const d = desk();
  d.rows = [{ exchange: "NSE", symbol: "SBIN", product: "MIS", quantity: 10, average: 800, overnight: 0 }];
  await d.stop("SELL", 802);
  assert.match(d.sent[0], /secured/);
});

test("a refusal is told once; a refused exit is urgent", async () => {
  const d = desk();
  const no = (/** @type {string} */ id, /** @type {string} */ side) => d.notes.order({ order_id: id, status: "REJECTED", exchange: "NSE", tradingsymbol: "SBIN", product: "MIS", transaction_type: side, order_type: "MARKET", quantity: 10, filled_quantity: 0, status_message: "No funds." });
  no("r1", "BUY");
  no("r2", "BUY");
  await new Promise((r) => setImmediate(r));
  assert.equal(d.sent.length, 1);
  await d.fill("BUY", 10, 800);
  no("r3", "SELL");
  await new Promise((r) => setImmediate(r));
  assert.match(d.sent[2], /^🛑 \*EXIT ORDER REJECTED · SBIN/);
});

test("with nobody to tell, nothing is read", async () => {
  const d = desk();
  d.wanted = false;
  await d.fill("BUY", 10, 800);
  assert.deepEqual([d.reads, d.sent.length], [0, 0]);
});

test("walk: what was carried into the day has no known cost, and its result is not guessed", () => {
  const t = (/** @type {string} */ id, /** @type {"BUY" | "SELL"} */ side, /** @type {number} */ quantity, /** @type {number} */ price) => /** @type {any} */ ({ orderId: id, side, quantity, price });
  const w = walk([t("a", "SELL", 10, 810)], new Set(["a"]), 10);
  assert.equal(w.after.qty, 0);
  assert.equal(w.trips[0].gross, null);
});

/* 1 Jan 2027, the second look of the same day: each of these was told wrongly before */
const piece = (/** @type {any} */ d, /** @type {string} */ id, /** @type {string} */ side, /** @type {number} */ quantity, /** @type {number} */ price) => d.trades.push({ id: `p${d.trades.length}`, orderId: id, exchange: "NSE", symbol: "SBIN", product: "MIS", side, quantity, price, at: "2027-01-04 10:31:00" });

test("an exit that fills in pieces is told for all its shares at their average price, not for the last piece", async () => {
  const d = desk();
  await d.fill("BUY", 10, 800);
  const id = await d.fill("SELL", 10, 810, { late: true });
  piece(d, id, "SELL", 7, 810);
  piece(d, id, "SELL", 3, 805);
  await d.settle();
  assert.match(d.sent[1], /Sold 10 at ₹808\.5 · entry ₹800/);
});

test("in and out within three seconds: each side at its own price", async () => {
  const d = desk();
  await d.fill("BUY", 10, 800, { hold: true });
  await d.fill("SELL", 10, 810);
  assert.equal(d.sent.length, 1);
  assert.match(d.sent[0], /Sold 10 at ₹810 · entry ₹800/);
});

test("a stop order that OPENS a position is not taken for the stop of it", async () => {
  const d = desk();
  await d.stop("BUY", 805, "b1"); // buy when it breaks above 805
  await d.fill("BUY", 10, 805.2, { type: "SL-M" });
  assert.match(d.sent[0], /BUY EXECUTED[\s\S]*No stop-loss at Zerodha yet/);
});

test("a cancelled stop is not counted on any more, and one put back at once is not told twice", async () => {
  const d = desk();
  const gone = (/** @type {string} */ id) => d.notes.order({ order_id: id, status: "CANCELLED", exchange: "NSE", tradingsymbol: "SBIN", product: "MIS", transaction_type: "SELL", order_type: "SL-M", quantity: 10, filled_quantity: 0, trigger_price: 795 });
  await d.fill("BUY", 10, 800);
  await d.stop("SELL", 795);
  gone("s1");
  await d.stop("SELL", 795, "s2");
  assert.equal(d.sent.length, 2, "cancelled and placed again within the minute");
  gone("s2");
  await d.fill("BUY", 10, 802);
  assert.match(d.sent[2], /now long 20[\s\S]*No stop-loss at Zerodha yet/);
  await d.stop("SELL", 796, "s3");
  assert.match(d.sent[3], /₹796\n.*\n⚠️ It covers 10 of 20 shares/);
});

test("a refused exit of a position opened before this was listening is urgent too; a refused stop says so", async () => {
  const d = desk();
  d.rows = [{ exchange: "NSE", symbol: "SBIN", product: "MIS", quantity: 10, average: 800, overnight: 0 }];
  const no = (/** @type {string} */ id, /** @type {string} */ type) => d.notes.order({ order_id: id, status: "REJECTED", exchange: "NSE", tradingsymbol: "SBIN", product: "MIS", transaction_type: "SELL", order_type: type, quantity: 10, filled_quantity: 0, status_message: type });
  no("r1", "MARKET");
  no("r2", "SL-M");
  await new Promise((r) => setImmediate(r));
  assert.match(d.sent[0], /^🛑 \*EXIT ORDER REJECTED/);
  assert.match(d.sent[1], /^🛑 \*STOP-LOSS ORDER REJECTED/);
});

/* ── 1 Jan 2027, a second look at the day's messages ─────────────────────────────────────────────────────────────────────────────── */
const update = (/** @type {any} */ d, /** @type {any} */ o) => d.notes.order({ exchange: "NSE", tradingsymbol: "SBIN", product: "MIS", transaction_type: "SELL", order_type: "SL-M", quantity: 10, filled_quantity: 0, ...o });
const soon = () => new Promise((r) => setTimeout(r, 8));

test("two stops for one position are one message with what both cover; when one goes, the other still counts", async () => {
  const d = desk();
  await d.fill("BUY", 10, 800);
  update(d, { order_id: "a", status: "TRIGGER PENDING", quantity: 4, trigger_price: 790 });
  update(d, { order_id: "b", status: "TRIGGER PENDING", quantity: 6, trigger_price: 790 });
  await soon();
  assert.equal(d.sent.length, 2);
  assert.match(d.sent[1], /₹790/);
  assert.doesNotMatch(d.sent[1], /covers/);
  update(d, { order_id: "a", status: "CANCELLED", quantity: 4 });
  await d.fill("BUY", 1, 801);
  assert.match(d.sent[2], /Stop-loss ₹790 for 6 of 11/);
});

test("the rest of a part-filled entry is cancelled: its stop already rests, and that is what is said", async () => {
  const d = desk();
  d.trades.push({ id: "t", orderId: "e", exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", quantity: 4, price: 800, at: "2027-01-04 10:29:00" });
  d.rows = [{ exchange: "NSE", symbol: "SBIN", product: "MIS", quantity: 4, average: 800 }];
  update(d, { order_id: "s", status: "TRIGGER PENDING", quantity: 4, trigger_price: 790 });
  await soon();
  update(d, { order_id: "e", status: "CANCELLED", transaction_type: "BUY", order_type: "LIMIT", filled_quantity: 4 });
  await d.settle();
  assert.match(d.sent[1], /BUY EXECUTED[\s\S]*Stop-loss ₹790/);
});

test("a stop changed into a limit exit is no stop; an exit refused while the position closes is not told as still open; two orders are no reversal", async () => {
  const d = desk();
  await d.fill("BUY", 10, 800);
  await d.stop("SELL", 790, "x");
  update(d, { order_id: "x", status: "OPEN", order_type: "LIMIT", trigger_price: 0 });
  d.trades.push({ id: "t9", orderId: "x", exchange: "NSE", symbol: "SBIN", product: "MIS", side: "SELL", quantity: 10, price: 830, at: "2027-01-04 10:31:00" });
  update(d, { order_id: "x", status: "COMPLETE", order_type: "LIMIT", filled_quantity: 10, trigger_price: 0 });
  update(d, { order_id: "y", status: "REJECTED", order_type: "MARKET", status_message: "no holdings" });
  await d.settle();
  await soon();
  assert.equal(d.sent.length, 3);
  assert.match(d.sent[2], /POSITION CLOSED/);
  d.t += 60000;
  await d.fill("BUY", 10, 800);
  d.t += 60000;
  await d.fill("SELL", 10, 805, { hold: true });
  await d.fill("SELL", 5, 805);
  const last = d.sent.slice(-2);
  assert.match(last[0], /POSITION CLOSED/);
  assert.match(last[1], /SHORT SELL EXECUTED[\s\S]*5 shares/);
  // one order through zero is one
  d.t += 60000;
  await d.fill("BUY", 8, 805);
  assert.match(d.sent[d.sent.length - 1], /POSITION REVERSED[\s\S]*long 3/);
});

test("after a restart a stop that goes is no longer counted, also one on record in the old shape", async () => {
  for (const old of [false, true]) {
    const d = desk();
    const file = /** @type {any} */ ({ day: "2027-01-04", told: {}, open: { "NSE:SBIN:MIS": { side: "long", avg: 800, qty: 15, most: 15, stop: 790, cover: 5, first: 790, past: false, said: 0, saidStop: null, at: T0, ...(old ? { stopId: "s1" } : { stops: { s1: { at: 790, qty: 5 } } }) } } });
    d.notes = new TradeNotes({ voice: new Voice({ now: () => d.t }), send: (m) => d.sent.push(m), trades: async () => d.trades, rows: () => [], docs: /** @type {any} */ ({ read: () => file, write: () => {} }), now: () => d.t, quiet: 1e6, soon: 1, log: /** @type {any} */ (console) });
    d.notes.order({ order_id: "s1", status: "CANCELLED", exchange: "NSE", tradingsymbol: "SBIN", product: "MIS", transaction_type: "SELL", order_type: "SL-M", quantity: 5, filled_quantity: 0 });
    d.t += 5 * 60000;
    await d.stop("SELL", 785, "s2");
    assert.match(d.sent[0], /₹785/);
    assert.equal(Object.keys(file.open["NSE:SBIN:MIS"].stops).join(), "s2");
  }
});
