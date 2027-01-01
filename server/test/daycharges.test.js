"use strict";
// The day's charges & taxes beside the day's P&L (trading/daycharges.js) and the live book that carries them
// (trading/livebook.js). Fake trading service and ticker: no network, no order.

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { dayCharges, tradesMatch, fillsSig } = require("../trading/daycharges");
const { LiveBook } = require("../trading/livebook");
const { surely } = require("./helpers/surely");

const sbinOpen = { exchange: "NSE", symbol: "SBIN", token: 779521, product: "MIS", quantity: 50, multiplier: 1, average: 990, last: 1000, pnl: 500, m2m: 500, realised: 0, unrealised: 500, buyValue: 49500, sellValue: 0, dayBuyQty: 50, daySellQty: 0 };
const sbinBuy = { exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", quantity: 50, price: 990, orderId: "A1" };

test("dayCharges: an open intraday long — the charges on the buy, the cost of selling at the live price, the net", () => {
  const c = dayCharges(/** @type {any} */ ({ trades: [sbinBuy], positions: [sbinOpen], day: 500 }));
  // the buy (₹49,500): brokerage 0.03% (under ₹20), no STT on an intraday buy, stamp 0.003% of the buy
  assert.equal(surely(c).orders.brokerage, 14.85);
  assert.equal(surely(c).orders.stt, 0);
  assert.equal(surely(c).orders.stamp, 1.49);
  assert.equal(surely(c).orders.count, 1);
  // closing at ₹1,000 (₹50,000): ₹15 brokerage, STT 0.025% of the sell, no stamp duty on a sell
  assert.equal(surely(c).close.brokerage, 15);
  assert.equal(surely(c).close.stt, 12.5);
  assert.equal(surely(c).close.stamp, 0);
  assert.equal(surely(c).close.count, 1);
  assert.equal(surely(c).open, 1);
  assert.equal(surely(c).total, Math.round((surely(c).orders.total + surely(c).close.total) * 100) / 100);
  assert.equal(surely(c).brokerage, 29.85);
  assert.equal(surely(c).taxes, Math.round((surely(c).total - surely(c).brokerage) * 100) / 100);
  assert.equal(surely(c).net, Math.round((500 - surely(c).total) * 100) / 100);
  assert.equal(surely(c).estimate, true);
  // every head of a part adds up to its total
  for (const part of [surely(c).orders, surely(c).close]) {
    const sum = ["brokerage", "stt", "exchange", "sebi", "gst", "stamp", "dp"].reduce((a, h) => a + part[/** @type {keyof typeof part} */ (h)], 0);
    assert.ok(Math.abs(sum - part.total) < 0.011, `${sum} vs ${part.total}`);
  }
});

test("dayCharges: the cost of closing moves with the price; nothing open means no closing cost", () => {
  const at1000 = dayCharges(/** @type {any} */ ({ trades: [sbinBuy], positions: [sbinOpen], day: 500 }));
  const at1100 = dayCharges(/** @type {any} */ ({ trades: [sbinBuy], positions: [{ ...sbinOpen, last: 1100 }], day: 5500 }));
  assert.ok(surely(at1100).close.stt > surely(at1000).close.stt); // STT is a share of the sell value
  assert.equal(surely(at1100).orders.total, surely(at1000).orders.total); // what was paid does not move
  const closed = { ...sbinOpen, quantity: 0, sellValue: 50000, daySellQty: 50 };
  const sold = { ...sbinBuy, side: "SELL", price: 1000, orderId: "A2" };
  const c = dayCharges(/** @type {any} */ ({ trades: [sbinBuy, sold], positions: [closed], day: 500 }));
  assert.equal(surely(c).close.total, 0);
  assert.equal(surely(c).open, 0);
  assert.equal(surely(c).total, surely(c).orders.total);
  assert.equal(surely(c).orders.count, 2);
  // the round trip costs the same whether it is closed or worked out as "if closed now" at the same price
  assert.ok(Math.abs(surely(c).total - surely(at1000).total) < 0.03, `${surely(c).total} vs ${surely(at1000).total}`);
  assert.equal(surely(c).net, Math.round((500 - surely(c).total) * 100) / 100);
});

test("dayCharges: brokerage is per executed order (₹20 or 0.03%, whichever is lower)", () => {
  const pos = { ...sbinOpen, quantity: 200, last: 1000, dayBuyQty: 200 };
  const trades = [
    { ...sbinBuy, quantity: 100, price: 1000, orderId: "B1" }, // ₹1,00,000 → ₹20 (capped)
    { ...sbinBuy, quantity: 50, price: 1000, orderId: "B2" }, // ₹50,000 → ₹15
    { ...sbinBuy, quantity: 50, price: 1000, orderId: "B2" }, // a second fill of the same order: one order, ₹1,00,000 in all → ₹20
  ];
  const c = dayCharges(/** @type {any} */ ({ trades, positions: [pos], day: 0 }));
  assert.equal(surely(c).orders.count, 2);
  assert.equal(surely(c).orders.brokerage, 40);
});

test("dayCharges: a delivery bought and sold today pays no DP charge; a carried delivery does", () => {
  const cnc = { exchange: "NSE", symbol: "INFY", product: "CNC", quantity: 10, multiplier: 1, last: 1500, m2m: 0, dayBuyQty: 10, daySellQty: 0 };
  const bought = { exchange: "NSE", symbol: "INFY", product: "CNC", side: "BUY", quantity: 10, price: 1500, orderId: "C1" };
  const sameDay = dayCharges(/** @type {any} */ ({ trades: [bought], positions: [cnc], day: 0 }));
  assert.equal(surely(sameDay).close.dp, 0);
  // 28 Dec 2026 (audit N5): sold the day it was bought it is an intraday trade whatever the product: STT 0.025% on the sale
  // only and brokerage on both orders, not the delivery rates this test used to expect
  assert.equal(surely(sameDay).orders.stt + surely(sameDay).close.stt, 3.75);
  assert.equal(surely(sameDay).brokerage, 9); // 0.03% of 15,000, twice
  // held overnight instead, the buy pays delivery STT and no brokerage
  const held = dayCharges(/** @type {any} */ ({ trades: [bought], positions: [{ ...cnc, quantity: 0 }], day: 0 }));
  assert.deepEqual([surely(held).orders.stt, surely(held).orders.brokerage], [15, 0]);
  // carried from an earlier day: no trade today, the sale is a delivery out of the account
  const carried = dayCharges(/** @type {any} */ ({ trades: [], positions: [{ ...cnc, dayBuyQty: 0 }], day: 0 }));
  assert.ok(surely(carried).close.dp > 15, `DP ${surely(carried).close.dp}`);
  assert.equal(surely(carried).orders.total, 0);
});

test("dayCharges: options at the F&O rates — ₹20 an order, STT on the sold premium", () => {
  const opt = { exchange: "NFO", symbol: "NIFTY26DEC24000CE", product: "MIS", quantity: 75, multiplier: 1, last: 120, m2m: 1500, dayBuyQty: 75, daySellQty: 0 };
  const buy = { exchange: "NFO", symbol: "NIFTY26DEC24000CE", product: "MIS", side: "BUY", quantity: 75, price: 100, orderId: "O1" };
  const c = dayCharges(/** @type {any} */ ({ trades: [buy], positions: [opt], day: 1500 }));
  assert.equal(surely(c).orders.brokerage, 20);
  assert.equal(surely(c).close.brokerage, 20);
  assert.equal(surely(c).orders.stt, 0);
  assert.equal(surely(c).close.stt, 13.5); // 0.15% of 75 × ₹120
});

test("dayCharges: no trades list → null (nothing to show); a bad trade row is skipped; no day → no net", () => {
  assert.equal(dayCharges(/** @type {any} */ ({ trades: null, positions: [sbinOpen], day: 1 })), null);
  assert.equal(dayCharges(/** @type {any} */ ({})), null);
  const c = dayCharges(/** @type {any} */ ({ trades: [sbinBuy, { ...sbinBuy, quantity: 0 }, { ...sbinBuy, price: NaN }, /** @type {any} */ (null)], positions: [sbinOpen], day: /** @type {any} */ (null) }));
  assert.equal(surely(c).orders.count, 1);
  assert.equal(surely(c).net, null);
});

test("tradesMatch / fillsSig: the trades list agrees with the positions' quantities today; a fill changes the signature", () => {
  assert.equal(tradesMatch(/** @type {any} */ ([sbinBuy]), /** @type {any} */ ([sbinOpen])), true);
  assert.equal(tradesMatch([], /** @type {any} */ ([sbinOpen])), false); // the fill has not reached the trades list yet
  assert.equal(tradesMatch(/** @type {any} */ ([sbinBuy, sbinBuy]), /** @type {any} */ ([sbinOpen])), false);
  // a position without the day's quantities is not judged
  assert.equal(tradesMatch([], /** @type {any} */ ([{ ...sbinOpen, dayBuyQty: /** @type {any} */ (undefined) }])), true);
  const a = fillsSig(/** @type {any} */ ([sbinOpen]));
  assert.equal(fillsSig(/** @type {any} */ ([{ ...sbinOpen, last: 1234 }])), a); // a price is not a fill
  assert.notEqual(fillsSig(/** @type {any} */ ([{ ...sbinOpen, daySellQty: 50, quantity: 0 }])), a);
});

/* ------------------------------------------------------------------ the live book carries them */
function rig({ trades = [sbinBuy], fail = false, noTrades = false } = {}) {
  const ticker = /** @type {any} */ (new EventEmitter());
  ticker.subscribe = () => {};
  ticker.unsubscribe = () => {};
  ticker.isLive = () => true;
  let clock = Date.parse("2026-12-08T05:20:00Z"); // 10:50 IST, a Tuesday
  const trading = /** @type {any} */ ({
    net: [sbinOpen],
    list: trades,
    tradeReads: 0,
    listeners: new Set(),
    status: () => ({ connected: true }),
    async positions() {
      return { net: this.net.map((/** @type {any} */ p) => ({ ...p })), day: [] };
    },
    stream() {
      return () => {};
    },
  });
  if (!noTrades)
    trading.trades = async function () {
      this.tradeReads += 1;
      if (fail) throw new Error("Zerodha did not answer.");
      return this.list.map((/** @type {any} */ t) => ({ ...t }));
    };
  const book = new LiveBook(/** @type {any} */ ({ trading, market: { ticker }, now: () => clock, log: { log() {}, error() {} }, isOpen: () => true, emitMs: 0, loopMs: 60000, afterOrder: [0] }));
  book.start(); // listens to the ticker (its own loop is slowed right down here)
  return { book, trading, ticker, tick: (/** @type {number} */ ms) => (clock += ms) };
}

test("live book: the view carries the day's charges and the net, and the closing cost moves with each tick", async () => {
  const { book, ticker, tick } = rig();
  await book.refresh();
  let v = book.view();
  assert.ok(v.charges, "charges are in the view once the trades are read");
  assert.equal(v.charges.orders.count, 1);
  assert.equal(v.charges.net, Math.round((surely(v.day) - v.charges.total) * 100) / 100);
  assert.ok(v.chargesAt);
  const before = v.charges.close.total;
  tick(1000);
  ticker.emit("tick", { token: 779521, last: 1100 });
  v = book.view();
  assert.equal(v.day, 5500);
  assert.ok(surely(v.charges).close.total > before);
  assert.equal(surely(v.charges).net, Math.round((5500 - surely(v.charges).total) * 100) / 100);
  book.stop();
});

test("live book: today's trades are read again only when a fill changes the positions (or the safety net is due)", async () => {
  const { book, trading, tick } = rig();
  await book.refresh();
  assert.equal(trading.tradeReads, 1);
  tick(20000);
  await book.refresh();
  assert.equal(trading.tradeReads, 1, "no fill, no new read");
  // SBIN is sold: the positions show it before the trades list does
  trading.net = [{ ...sbinOpen, quantity: 0, sellValue: 50000, daySellQty: 50, m2m: 500, pnl: 500 }];
  tick(1000);
  await book.refresh();
  assert.equal(trading.tradeReads, 2);
  assert.equal(surely(book.view().charges).orders.count, 1, "the trades list has not caught up yet");
  trading.list = [sbinBuy, { ...sbinBuy, side: "SELL", price: 1000, orderId: "A2" }];
  tick(1500);
  await book.refresh();
  assert.equal(trading.tradeReads, 3, "read again until the trades agree with the positions");
  const v = book.view();
  assert.equal(surely(v.charges).orders.count, 2);
  assert.equal(surely(v.charges).open, 0);
  assert.equal(surely(v.charges).close.total, 0);
  tick(20000);
  await book.refresh();
  assert.equal(trading.tradeReads, 3, "they agree now: no more reads");
  tick(125000);
  await book.refresh();
  assert.equal(trading.tradeReads, 4, "the two-minute safety net");
});

test("live book: a failed trades read leaves the P&L as it was and charges null; no trades reader → null", async () => {
  const a = rig({ fail: true });
  await a.book.refresh();
  const v = a.book.view();
  assert.equal(v.available, true);
  assert.equal(v.day, 500);
  assert.equal(v.charges, null);
  assert.equal(v.chargesAt, null);
  a.tick(20000);
  await a.book.refresh();
  assert.equal(a.trading.tradeReads, 1, "the next try waits a minute");
  const b = rig({ noTrades: true });
  await b.book.refresh();
  assert.equal(b.book.view().charges, null);
  assert.equal(b.book.view().day, 500);
});
