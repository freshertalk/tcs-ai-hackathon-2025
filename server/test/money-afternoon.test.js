"use strict";
// 31 Dec 2026: what the afternoon's look at the day's money found. Shares sold out of the holdings are no short; a holding of months
// is no day trade; and the paper test, the Level Book, the exit coach's replay and "Kept" say what really happened.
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
const { boot } = require("./chattrade-helpers");
const { LIVE_WORDS } = require("../riskguardian/engine");
const { shapePosition } = require("../trading/broker");
const { TradeJournal } = require("../trading/journal");
const { PaperService, sizeDay, summarize } = require("../paper/service");
const { retroDays } = require("../analysis/retro-days");
const { replay } = require("../trading/exitcoach");
const COSTS = require("../market/costs");
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);

const mem = () => {
  /** @type {Record<string, any>} */ const m = {};
  return { m, read: (/** @type {string} */ k, /** @type {any} */ d) => (k in m ? JSON.parse(JSON.stringify(m[k])) : d), write: (/** @type {string | number} */ k, /** @type {any} */ v) => (m[k] = JSON.parse(JSON.stringify(v))) };
};
let id = 0;
const kite = (/** @type {string} */ symbol, /** @type {string} */ side, /** @type {number} */ quantity, /** @type {number} */ price, /** @type {string} */ at, product = "MIS") => ({ id: String((id += 1)), orderId: `o${(id += 1)}`, exchange: "NSE", symbol, side, quantity, price, at, product });

test("shares sold out of the holdings: the row comes closed, with only what was both bought and sold today as its P&L", () => {
  const raw = { exchange: "NSE", tradingsymbol: "INFY", product: "CNC", quantity: -400, average_price: 1500, last_price: 1530, pnl: -12000, m2m: -12000, unrealised: -12000, sell_quantity: 400, sell_price: 1500, sell_value: 600000 };
  const p = shapePosition(raw);
  assert.deepEqual([p.quantity, p.soldHolding, p.pnl, p.m2m, p.unrealised], [0, 400, 0, 0, 0]);
  const both = shapePosition({ ...raw, quantity: -300, buy_quantity: 100, buy_price: 1490, buy_value: 149000 });
  assert.deepEqual([both.quantity, both.soldHolding, both.m2m], [0, 300, 1000], "100 bought at 1,490 and sold at 1,500");
  assert.equal(shapePosition({ ...raw, product: "MIS" }).quantity, -400, "an intraday short is one");
  assert.equal(shapePosition({ ...raw, product: "NRML", exchange: "NFO" }).m2m, -12000);
});

test("the Risk Guardian and \"Exit all\" never buy back shares sold out of the holdings, and the day's loss is not theirs", async (t) => {
  const s = harness(await boot({ clockAt: Date.parse("2026-12-07T05:00:00Z") }));
  t.after(() => s.close());
  await s.switchOn();
  const mode = await s.request("PUT", "/api/admin/trading/risk-guardian/mode", { cookie: s.admin, body: { mode: "live", confirm: LIVE_WORDS } });
  assert.equal(mode.status, 200);
  const rg = s.made.riskGuardian;
  s.sim.manual({ symbol: "INFY", side: "SELL", quantity: 400, product: "CNC" }); // sold in Kite, at 1,500
  s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10, product: "MIS" });
  const tick = async () => {
    s.clock.t += 3000;
    await rg.tick();
  };
  await tick();
  s.sim.price("NSE", "INFY", 1530); // ₹12,000 above the sale: past the day's limit of ₹10,000, had it been a short
  for (let i = 0; i < 3; i += 1) await tick();
  assert.deepEqual([must(rg.state().day).gross, must(rg.state().day).lock], [0, null]);
  assert.equal(s.sim.position("INFY", "CNC").quantity, -400);
  const out = await s.made.trading.exitAll({ confirm: "EXIT ALL", clientRef: "money-exit-all-1" }, "o@t");
  assert.deepEqual(out.results.filter((/** @type {{ kind: string }} */ r) => r.kind === "exit").map((/** @type {{ symbol: string }} */ r) => r.symbol), ["SBIN"]);
  assert.equal(s.sim.position("INFY", "CNC").quantity, -400, "the 400 shares were bought back at the market");
  const book = await s.made.trading.riskStatus();
  assert.equal(book.dayPnl, 0);
});

test("the Guardian's charges for closing now: a CNC share bought today leaves as an intraday sale", async (t) => {
  const s = harness(await boot());
  t.after(() => s.close());
  await s.switchOn();
  const rg = s.made.riskGuardian;
  s.sim.funds.opening = 1000000;
  s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 1000, product: "CNC" });
  const tick = async (ms = 3000) => {
    s.clock.t += ms;
    await rg.tick();
  };
  await tick();
  await tick(20000);
  const open = must(rg.state().day).net;
  s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 1000, product: "CNC" });
  await tick();
  await tick(130000);
  assert.ok(Math.abs(open - must(rg.state().day).net) < 1, `₹${open} while open, ₹${must(rg.state().day).net} once sold at the same price`);
});

test("a tradebook without products: a stock held for delivery and day-traded shows its intraday losses on their days", () => {
  const HEAD = "symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time\n";
  const row = (/** @type {string} */ side, /** @type {number} */ q, /** @type {number} */ p, /** @type {string | any[]} */ at) => `SBIN,I,${at.slice(0, 10)},NSE,EQ,EQ,${side},false,${q},${p},${(id += 1)},9${id},${at}`;
  const days = ["2026-10-05", "2026-10-06", "2026-10-07"].flatMap((d) => [row("buy", 500, 830, `${d}T10:00:00`), row("sell", 500, 824, `${d}T11:00:00`)]);
  const j = new TradeJournal(mem());
  j.importCsv(HEAD + [row("buy", 100, 800, "2026-09-01T10:00:00"), ...days, row("buy", 50, 810, "2026-11-02T10:00:00"), row("sell", 150, 850, "2026-12-10T10:00:00")].join("\n"));
  const closed = j.trips({}).filter((x) => !x.open);
  assert.deepEqual(closed.filter((x) => x.intraday).map((x) => Math.round(x.pnl)), [-3000, -3000, -3000]);
  assert.deepEqual(closed.filter((x) => !x.intraday).map((x) => [x.maxQty || x.qty, Math.round(x.pnl)]), [[150, 7000]], "the holding stays one trade, added to in November");
});

test("the Loss Shield's week and losing run are the day trader's: a holding of months sold this week is neither", async (t) => {
  const s = harness(await boot({ clockAt: Date.parse("2026-12-09T05:00:00Z") })); // Wednesday
  t.after(() => s.close());
  const d = s.made.trading;
  d.positions = async () => ({ net: [], day: [] });
  d.livePositions = () => d.positions();
  d.trades = async () => [];
  const add = (/** @type {any} */ ...fills) => fills.forEach((/** @type {any} */ f) => d.journal.ingestKite([f]));
  add(kite("INFY", "BUY", 200, 1800, "2026-06-01 10:00:00", "CNC"), kite("INFY", "SELL", 200, 1500, "2026-12-08 10:00:00", "CNC")); // −60,000 made over six months
  for (const [i, sym] of ["ITC", "WIPRO", "TCS"].entries()) add(kite(sym, "BUY", 10, 500, "2026-06-01 10:00:00", "CNC"), kite(sym, "SELL", 10, 480, `2026-12-09 10:1${i}:00`, "CNC"));
  let st = await d.shieldStatus();
  assert.deepEqual([st.locked, st.streak.count, st.streak.cooling], [false, 0, false]);
  add(kite("SBIN", "BUY", 1000, 828, "2026-12-08 10:00:00"), kite("SBIN", "SELL", 1000, 800, "2026-12-08 11:00:00"));
  add(kite("HDFC", "BUY", 200, 1200, "2026-06-01 10:00:00", "CNC"), kite("HDFC", "SELL", 200, 1500, "2026-12-08 12:00:00", "CNC")); // +60,000
  st = await d.shieldStatus();
  assert.ok(/** @type {NonNullable<typeof st.week.pnl>} */ (st.week.pnl) < -28000 && st.locked, `the week's intraday loss was hidden by the holding's profit: ${st.week.pnl}`);
});

const call = (/** @type {string} */ at, /** @type {string | null} */ exitAt, /** @type {number} */ entry, /** @type {number | null} */ exit, o = {}) => ({ at, exitAt, side: "long", entry, stop: entry - 5, exit, riskPerShare: 5, why: /** @type {NonNullable<typeof exit>} */ (exit) < entry ? "stop" : "target", netR: (/** @type {NonNullable<typeof exit>} */ (exit) - entry) / 5, ...o });

test("the paper test: one capital for all the stocks, the deepest fall in time order, the measured cost until the owner sets one", async () => {
  const settings = { capital: 1000000, riskPct: 1, costPct: 0 };
  const six = sizeDay(Array.from({ length: 6 }, () => call("10:15", "10:40", 1000, 990)), settings);
  assert.deepEqual(six.map((x) => x.qty), [1000, 0, 0, 0, 0, 0], "₹60 lakh of stock was bought with ₹10 lakh");
  const later = sizeDay([call("11:00", "11:30", 1000, 1010), call("10:15", "10:40", 2000, 1990, { riskPerShare: 20 }), call("10:30", null, 500, null, { why: "open" })], settings);
  assert.deepEqual(later.map((x) => x.qty), [1000, 500, 0], "the 10:15 one holds it all at 10:30; its money is back by 11:00");
  const t = (/** @type {string} */ symbol, /** @type {string} */ at, /** @type {number} */ pnl) => ({ symbol, date: "2026-12-30", at, pnl, netR: pnl / 1000, why: "target" });
  assert.equal(summarize([t("A", "10:00", -1000), t("A", "14:00", 4000), t("B", "10:30", -1000), t("B", "14:30", 4000)]).deepestDip, -2000);

  const docs = mem();
  /**
   * @type {any[]}
   */
  const asked = [];
  const market = { mode: () => "kite", watchlist: () => ["A"], replay: async (/** @type {any} */ s, /** @type {any} */ o) => (asked.push(o.costPct), { available: true, date: "2026-12-30", trades: [] }) };
  const p = new PaperService({ market: /** @type {any} */ (market), docs: /** @type {any} */ (docs), now: () => Date.parse("2026-12-30T05:30:00Z"), log: /** @type {any} */ ({ log() {} }) });
  const first = p.setSettings({ capital: 500000, costPct: COSTS.roundTripPct() }); // the form sends the cost it was shown
  const was = COSTS.roundTripPct();
  COSTS.useSlip(0.06);
  try {
    assert.ok(COSTS.roundTripPct() > was);
    await p.liveStep({ force: true });
    assert.equal(asked.pop(), COSTS.roundTripPct(), "saving the capital froze the day's cost");
    assert.equal(p.status().setup, first.setup, "a cost that is measured again is the same set-up");
    const own = p.setSettings({ costPct: 0.3 });
    assert.notEqual(own.setup, first.setup);
    await p.liveStep({ force: true });
    assert.equal(asked.pop(), 0.3);
  } finally {
    COSTS.useSlip(null);
  }
});

test("the Retrospective's \"Kept\": a delivery sale that was never replayed is not set against the best possible", () => {
  const D = "2026-12-29";
  const at = (/** @type {string} */ h) => Date.parse(`${D}T${h}:00+05:30`);
  const row = (/** @type {string} */ sym, /** @type {any} */ o) => ({ id: sym, date: D, symbol: sym, side: "long", qty: 100, entryAt: at("10:00"), exitAt: at("11:00"), entryClock: "10:00", exitClock: "11:00", net: o.pnl - 50, charges: 50, outcome: "sold-early", flags: [], ...o });
  const r = retroDays({ rows: [row("SBIN", { pnl: 2000, peakPnl: null, outcome: "unmeasured" }), row("INFY", { pnl: 300, peakPnl: 1500 })], days: [{ date: D, net: 2200, gross: 2300, charges: 100, trades: 2 }], from: D, to: D });
  assert.deepEqual([r.days[0].bookedProfit, r.days[0].capture, r.totals.capture], [2300, 20, 20]);
});

test("the exit coach's replay: a minute that opens beyond the stop is left at its open, and its own high never raises the stop it then hits", () => {
  const T0 = Date.parse("2026-12-30T09:15:00+05:30");
  const bar = (/** @type {number} */ i, /** @type {number} */ o, /** @type {number} */ h, /** @type {number} */ l, /** @type {number} */ c) => ({ t: T0 + i * 60000, o, h, l, c, v: 1000 });
  const calm = Array.from({ length: 30 }, (_, i) => bar(i, 1000, 1000.5, 999.5, 1000));
  const trade = { symbol: "X", side: "long", qty: 100, entryAvg: 1000, entryAt: T0 + 30 * 60000 };
  const jump = must(replay(trade, [...calm, bar(30, 1000, 1000.5, 999.5, 1000), bar(31, 985, 986, 984, 985)]).exit);
  assert.deepEqual([jump.kind, jump.price, jump.pnl], ["stop", 985, -1500], "it was filled at the stop, a price that never traded");
  // up 1.2% within the minute, from a low at the entry's price: the trailing stop hangs from the high only from the next minute on
  const rise = replay(trade, [...calm, bar(30, 1000, 1000.5, 999.5, 1000), bar(31, 1000, 1012, 999.8, 1011)]);
  assert.equal(rise.exit, null);
});
