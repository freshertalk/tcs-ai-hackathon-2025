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
  x.notes = new TradeNotes({ voice: new Voice({ now }), send: (m) => x.sent.push(m), wanted: () => x.wanted, trades: async () => ((x.reads += 1), x.trades), rows: () => x.rows, now, quiet: 1e6, log: /** @type {any} */ ({ error: (/** @type {string} */ m) => assert.fail(m) }), ...over });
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
    await new Promise((r) => setImmediate(r));
  };
  return x;
}

test("bought, protected, locked in, and closed by the trailing stop: one message for each, with the true figures", async () => {
  const d = desk();
  await d.fill("BUY", 10, 800);
  assert.match(d.sent[0], /Bought 10 SBIN\* at ₹800[\s\S]*No stop at Zerodha yet/);
  await d.stop("SELL", 795);
  assert.match(d.sent[1], /is protected\*: stop ₹795/);
  await d.stop("SELL", 797);
  assert.equal(d.sent.length, 2, "a stop still under the entry moves in silence");
  await d.stop("SELL", 804);
  assert.match(d.sent[2], /about ₹40 is locked in/);
  await d.stop("SELL", 806);
  assert.equal(d.sent.length, 3, "a minute later: silence");
  d.t += 16 * 60000;
  await d.stop("SELL", 810);
  assert.match(d.sent[3], /stop moved up to ₹810\*\nAbout ₹100 is locked in now/);
  await d.fill("SELL", 10, 809.5, { type: "SL-M" });
  assert.match(d.sent[4], /SBIN closed: \+₹\d+\*.*\nTrailing stop hit 10 at ₹809\.5, entry ₹800 · held 16 min\nAfter charges \(estimate\) · \+\d\.\d times the first risk/);
  assert.equal(d.sent.length, 5);
});

test("a stop that rests before the fill is told goes into the same message", async () => {
  const d = desk();
  await d.fill("SELL", 10, 800, { hold: true });
  await d.stop("BUY", 804);
  await d.settle();
  assert.equal(d.sent.length, 1);
  assert.match(d.sent[0], /Sold short 10 SBIN[\s\S]*Stop ₹804, risk about ₹40/);
});

test("added, part closed, closed: the result is of the whole round trip", async () => {
  const d = desk();
  await d.fill("BUY", 10, 800);
  await d.fill("BUY", 10, 810);
  assert.match(d.sent[1], /added 10\*, now long 20 at ₹805/);
  await d.fill("SELL", 5, 815);
  assert.match(d.sent[2], /closed 5, 15 left\*\nAt ₹815 · \+₹\d+ on this part, after charges · still long/);
  await d.fill("SELL", 15, 795);
  assert.match(d.sent[3], /SBIN closed: −₹1\d\d\*/, "5 × 10 − 15 × 10 = −100, and the charges");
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
  assert.match(d.sent[0], /Bought 10 SBIN\* at ₹800\.6/);
  // it never comes: said without figures
  await d.fill("SELL", 10, 805, { late: true });
  for (let i = 0; i < 6; i += 1) await d.settle();
  assert.match(d.sent[1], /your order filled[\s\S]*late/);
});

test("more sold than held: closed, and the turn is said loudly", async () => {
  const d = desk();
  await d.fill("BUY", 10, 800);
  await d.fill("SELL", 15, 805);
  assert.match(d.sent[1], /SBIN closed: \+₹/);
  assert.match(d.sent[2], /^⚠️ \*SBIN has turned SHORT\*: 5 at ₹805/);
});

test("shares sold from the demat account are no short sale", async () => {
  const d = desk();
  await d.fill("SELL", 10, 800, { of: { product: "CNC" } });
  assert.match(d.sent[0], /Sold 10 SBIN from your holdings/);
});

test("a position opened before this was listening: its stop is known from the live book, and its result from the trades", async () => {
  const d = desk();
  d.rows = [{ exchange: "NSE", symbol: "SBIN", product: "MIS", quantity: 10, average: 800, overnight: 0 }];
  await d.stop("SELL", 802);
  assert.match(d.sent[0], /locked in/);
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
  assert.match(d.sent[2], /^🛑 \*SBIN: your exit was refused/);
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
