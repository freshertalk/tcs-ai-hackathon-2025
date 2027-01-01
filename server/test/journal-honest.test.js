"use strict";
// The Journal tells what the account really did (30 Dec 2026): a missed exit, a sale without its purchase, a charge correction and
// the orders' own rates no longer turn into profits and losses that never were. One test for each fault found that evening.
const test = require("node:test");
const assert = require("node:assert/strict");
const { TradeJournal, roundTrips } = require("../trading/journal");
const { PaperService } = require("../paper/service");
const RD = require("../analysis/retro-days");
const { surely } = require("./helpers/surely");

const mem = () => {
  const m = /** @type {Record<string, any>} */ ({});
  return { read: (/** @type {string} */ k, /** @type {any} */ d) => (k in m ? JSON.parse(JSON.stringify(m[k])) : d), write: (/** @type {string | number} */ k, /** @type {any} */ v) => (m[k] = JSON.parse(JSON.stringify(v))) };
};
let id = 0;
const kite = (/** @type {string} */ symbol, /** @type {string} */ side, /** @type {number} */ quantity, /** @type {number} */ price, /** @type {string} */ at, product = "MIS", tid = null) => ({ id: String(tid || (id += 1)), orderId: `o${(id += 1)}`, exchange: "NSE", symbol, side, quantity, price, at, product });
const HEAD = "symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time\n";
const row = (/** @type {string} */ s, /** @type {string} */ ex, /** @type {string} */ side, /** @type {number} */ q, /** @type {number} */ p, /** @type {string | any[]} */ at) => `${s},I,${at.slice(0, 10)},${ex},EQ,EQ,${side},false,${q},${p},${(id += 1)},9${id},${at}`;
const csv = (/** @type {string[]} */ ...rows) => HEAD + rows.join("\n");
const LEDGER = (/** @type {string} */ day, /** @type {number} */ credit) => Buffer.from(`particulars,posting_date,cost_center,voucher_type,debit,credit,net_balance\nNet settlement for Equity with settlement number: 1,${day},NSE-EQ - Z,Book Voucher,0,${credit},0\n`);

test("one exit that was never read does not turn the later days inside out", () => {
  const j = new TradeJournal(mem());
  j.ingestKite(/** @type {any} */ ([kite("SBIN", "BUY", 100, 800, "2026-12-01 10:00:00")])); // its sale was not captured
  for (const d of ["02", "03", "04"]) j.ingestKite(/** @type {any} */ ([kite("SBIN", "SELL", 100, 780, `2026-12-${d} 10:00:00`), kite("SBIN", "BUY", 100, 790, `2026-12-${d} 11:00:00`)]));
  const closed = j.trips({}).filter((t) => !t.open);
  assert.deepEqual(closed.map((t) => [t.side, t.pnl]), [["short", -1000], ["short", -1000], ["short", -1000]]);
  // two days in a row without their exits: the first is set aside, not joined to the second
  const k = new TradeJournal(mem());
  k.ingestKite(/** @type {any} */ ([kite("TCS", "BUY", 10, 3000, "2026-12-01 10:00:00"), kite("TCS", "SELL", 10, 3100, "2026-12-02 10:00:00")]));
  assert.equal(k.trips({}).filter((t) => !t.open).length, 0);
  assert.deepEqual(k.periods(Date.parse("2026-12-07T10:00:00+05:30")).unmatched.map((u) => [u.symbol, u.side, u.qty, u.why]), [["TCS", "long", 10, "exit"]]);
});

test("shares sold without a purchase on record are set aside, never a short; bought on NSE and sold on BSE is one holding", () => {
  const j = new TradeJournal(mem());
  j.importCsv(csv(row("IPOCO", "NSE", "sell", 100, 500, "2026-01-05T10:00:00"), row("IPOCO", "NSE", "buy", 100, 300, "2026-06-05T10:00:00"), row("IPOCO", "NSE", "sell", 100, 330, "2026-07-06T10:00:00")));
  const closed = j.trips({}).filter((t) => !t.open);
  assert.deepEqual(closed.map((t) => [t.side, t.pnl]), [["long", 3000]], "not a ₹20,000 short");
  assert.deepEqual(j.unmatched().map((u) => [u.why, u.qty, u.price]), [["sold", 100, 500]]);
  assert.equal(j.view().stats.trades, 1);
  const b = new TradeJournal(mem());
  b.importCsv(csv(row("ITC", "NSE", "buy", 100, 400, "2026-01-05T10:00:00"), row("ITC", "BSE", "sell", 100, 380, "2026-02-05T10:00:00")));
  assert.deepEqual(b.trips({}).map((t) => [t.side, t.open, t.pnl]), [["long", false, -2000]]);
  assert.equal(b.unmatched().length, 0);
  // an option may be sold first and bought back weeks later: that is a real short
  const f = (/** @type {string} */ side, /** @type {number} */ price, /** @type {string} */ day) => ({ id: `${side}${day}`, orderId: day, exchange: "NFO", symbol: "NIFTY26DECFUT", side, qty: 75, price, at: Date.parse(`${day}T10:00:00+05:30`), product: "NRML", source: "kite" });
  assert.equal(roundTrips([f("SELL", 24000, "2026-12-01"), f("BUY", 23900, "2026-12-10")])[0].pnl, 7500);
});

test("the same trade number on another day is another trade", () => {
  const j = new TradeJournal(mem());
  j.ingestKite(/** @type {any} */ ([kite("SBIN", "BUY", 100, 800, "2026-12-01 10:00:00", "MIS", /** @type {any} */ ("777")), kite("SBIN", "SELL", 100, 810, "2026-12-01 11:00:00", "MIS", /** @type {any} */ ("778"))]));
  const again = /** @type {any} */ ([kite("SBIN", "BUY", 100, 800, "2026-12-02 10:00:00", "MIS", /** @type {any} */ ("777")), kite("SBIN", "SELL", 100, 805, "2026-12-02 11:00:00", "MIS", /** @type {any} */ ("778"))]);
  assert.equal(j.ingestKite(again), 2);
  assert.equal(j.ingestKite(again), 0, "read again, they are the same two");
  assert.deepEqual(j.trips({}).map((t) => t.pnl), [1000, 500]);
});

/** What Zerodha's calculator answers for one order, by its product (published rates). */
const calc = (/** @type {{ product: any; order_id?: string; exchange?: string; tradingsymbol?: string; transaction_type: any; variety?: string; order_type?: string; quantity: any; average_price: any; }} */ o) => {
  const v = o.quantity * o.average_price;
  const buy = o.transaction_type === "BUY";
  const mis = o.product === "MIS";
  const r = (/** @type {number} */ x) => Math.round(x * 100) / 100;
  const parts = { brokerage: r(mis ? Math.min(20, v * 0.0003) : 0), stt: r(mis ? (buy ? 0 : v * 0.00025) : v * 0.001), exchange: r(v * 0.0000307), sebi: r(v * 1e-6), gst: 0, stamp: r(buy ? v * (mis ? 0.00003 : 0.00015) : 0) };
  parts.gst = r(0.18 * (parts.brokerage + parts.exchange + parts.sebi));
  return { parts, total: r(Object.values(parts).reduce((a, b) => a + b, 0)) };
};
const price = (/** @type {InstanceType<typeof TradeJournal>} */ j) => {
  const q = j.chargeQueue(1000);
  j.setKiteCharges(q.map((/** @type {{ key: any; sig: any; order: any; }} */ x) => ({ key: x.key, sig: x.sig, ...calc(x.order) })));
  return q.map((/** @type {{ order: { product: any; }; }} */ x) => x.order.product);
};

test("a tradebook's delivery orders are priced as delivery, its day trades as intraday; an answer taken at the wrong rates is asked for again", () => {
  const j = new TradeJournal(mem());
  j.importCsv(csv(row("ITC", "NSE", "buy", 500, 400, "2024-01-05T10:00:00"), row("ITC", "NSE", "sell", 500, 402, "2024-02-05T10:00:00"), row("SBIN", "NSE", "buy", 100, 600, "2024-01-08T10:00:00"), row("SBIN", "NSE", "sell", 100, 603, "2024-01-08T11:00:00")));
  // answers of before: every order was asked for as MIS, under a mark without a product
  j.setKiteCharges(j.chargeQueue(100).map((x) => ({ key: x.key, sig: surely(x.sig).replace("|CNC|", "||"), ...calc({ ...x.order, product: "MIS" }) })));
  assert.deepEqual(price(j).sort(), ["CNC", "CNC"], "the two delivery orders again, not the day trade's");
  const [itc, sbin] = j.trips({});
  assert.deepEqual([itc.chargeSource, surely(itc.parts).brokerage, surely(itc.parts).stt > 390], ["kite", 0, true]);
  assert.deepEqual([sbin.chargeSource, surely(sbin.parts).stt], ["kite", 15.08]);
  assert.equal(j.chargeQueue(100).length, 0);
});

test("a day put right by the ledger stays right when Zerodha's own charges arrive later", () => {
  const j = new TradeJournal(mem());
  j.importCsv(csv(row("ITC", "NSE", "buy", 500, 400, "2024-01-05T10:00:00"), row("ITC", "NSE", "sell", 500, 402, "2024-01-05T11:00:00")));
  j.importLedger(LEDGER("2024-01-05", 900));
  j.applyMatch();
  assert.equal(j.trips({})[0].net, 900);
  j.setKiteCharges(/** @type {any} */ (j.chargeQueue(10).map((x) => ({ key: x.key, sig: x.sig, parts: x.order.transaction_type === "BUY" ? { brokerage: 20, stt: 0, exchange: 6, sebi: 0.2, gst: 4.7, stamp: 3 } : { brokerage: 20, stt: 32.2, exchange: 6, sebi: 0.2, gst: 4.7, stamp: 0 }, total: 0 }))));
  assert.equal(j.trips({})[0].net, 900, "the ledger is Zerodha's own word");
  assert.equal(j.reconcile().days[0].status, "corrected");
  assert.equal(j.reconcile().days[0].appNow, 900);
  // the costs chart adds up to the charges shown
  const costs = j.analytics({}).costs;
  assert.ok(Math.abs(Object.values(costs).reduce((a, b) => a + b, 0) - j.view().stats.charges) < 0.02, JSON.stringify(costs));
  // the day turns out to have had another trade: the correction does not hide it
  j.importCsv(csv(row("SBIN", "NSE", "buy", 1000, 600, "2024-01-05T12:00:00"), row("SBIN", "NSE", "sell", 1000, 590, "2024-01-05T13:00:00")));
  assert.equal(j.reconcile().days[0].status, "check");
});

test("interest and dividends are part of the net, never of what a trade earns on average", () => {
  const j = new TradeJournal(mem());
  j.importCsv(csv(row("ITC", "NSE", "buy", 100, 400, "2026-10-07T10:00:00"), row("ITC", "NSE", "sell", 100, 399.5, "2026-10-07T11:00:00")));
  j.importLedger(Buffer.from("particulars,posting_date,cost_center,voucher_type,debit,credit,net_balance\nInterest credit for the quarter,2026-10-07,NSE-EQ - Z,Journal Entry,0,5000,0\n"));
  const m = j.periods(Date.parse("2026-10-20T10:00:00+05:30"));
  const p = Object.values(/** @type {import("./helpers/surely").With<typeof m, "periods">} */ (m).periods || m.rows || {}).flat().find((x) => x && x.trades === 1 && "expectancy" in x);
  assert.ok(p, "a period with the trade");
  assert.ok(p.net > 4000, `${p.net}`);
  assert.ok(p.expectancy < 0 && p.netPct < 0, `${p.expectancy} ${p.netPct}`);
});

test("a winner that became a loser is counted once in what the habit cost", () => {
  const rows = [{ id: "a", date: "2026-12-01", symbol: "X", side: "long", qty: 1, entryAt: 1, exitAt: 2, net: -200, pnl: -180, peakPnl: 300, peakClock: "10:10", leftOnTable: 480, missed: 0, outcome: "winner-to-loser", flags: [], holdMin: 5 }];
  const v = RD.retroDays({ rows: /** @type {any} */ (rows), days: [], from: "2026-12-01", to: "2026-12-31" });
  const h = v.habits.find((x) => x.id === "o:winner-to-loser");
  assert.equal(surely(h).cost, 480);
});

test("paper trading: a failed read keeps the stock's trades of the day; a session followed live is not counted twice", async () => {
  const T = (/** @type {string} */ date) => ({ side: "long", at: "10:00", entry: 100, stop: 99, target: 101, riskPerShare: 1, exit: 99, exitAt: "10:30", why: "stop", r: -1, netR: -1.1, withDaily: true, date });
  let fail = false;
  let t = Date.parse("2026-12-01T15:00:00+05:30");
  const market = { mode: () => "kite", watchlist: () => ["AAA", "BBB"], replay: async (/** @type {string} */ s) => { if (fail && s === "AAA") throw new Error("Too many requests"); return { available: true, date: new Date(t + 19800000).toISOString().slice(0, 10), trades: s === "AAA" ? [T("2026-12-01")] : [] }; }, replayHistory: async (/** @type {string} */ s) => ({ available: true, sessions: s === "AAA" ? [{ date: "2026-12-01", trades: [T("2026-12-01")] }] : [] }) };
  const p = new PaperService(/** @type {any} */ ({ market, docs: mem(), now: () => t, log: { log() {}, error() {} } }));
  await p.liveStep({ force: true });
  assert.equal(p.status().today.trades.length, 1);
  t += 45 * 60000;
  fail = true;
  await p.liveStep({ force: true });
  assert.equal(p.status().today.trades.length, 1, "it was wiped before");
  // the next day: yesterday's trade is in the ledger, and the history run finds the same one
  fail = false;
  t += 24 * 3600000;
  await p.liveStep({ force: true });
  const s = p._state();
  s.history = { at: "", setup: p.status().setup, trades: [{ ...T("2026-12-01"), symbol: "AAA", setup: p.status().setup, source: "history" }], sessions: 1, symbols: ["AAA"], from: null, to: null };
  p._save(s);
  assert.equal(s.ledger.length, 1);
  assert.equal(p.status().tested.history.trades, 0);
  assert.equal(p.status().tested.total, p.status().tested.live.trades);
});
