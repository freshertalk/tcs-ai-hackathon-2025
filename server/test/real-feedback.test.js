"use strict";
// Real fills come back (30 Dec 2026): what the owner's orders gave away against the price they were sent at, when that figure replaces the
// assumed one, and the owner's own trades beside the desk's record: server/trading/ownrecord.js and server/realfeedback.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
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
const O = require("../trading/ownrecord");
const COSTS = require("../market/costs");
const CP = require("../market/callproof");
const { RealFeedback, DOC, SLIP } = require("../realfeedback");
const { TradeJournal } = require("../trading/journal");
const { TradingService } = require("../trading/service");
const { FileDocs } = require("../docs");

const quiet = { log() {}, warn() {}, error() {} };
const docsIn = () => new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "own-")));
const at = (/** @type {string} */ day, hm = "10:00") => Date.parse(`${day}T${hm}:00+05:30`);
const DAYS = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29"];
const order = (/** @type {any} */ o) => ({ id: "1", at: at(DAYS[0]), exchange: "NSE", symbol: "SBIN", side: "BUY", product: "MIS", type: "MARKET", qty: 10, limit: null, trigger: null, shown: 800, last: 800, ...o });
test.afterEach(() => COSTS.useSlip(null));

test("an order's fill is held against the price shown at the press, a stop's against its trigger; worse is positive", () => {
  const pct = (/** @type {any} */ o, /** @type {number} */ price) => (O.rowOf(order(o), /** @type {any} */ ({ qty: 10, price })) || {}).pct;
  assert.equal(pct({}, 800.4), 0.05, "a buy that paid more");
  assert.equal(pct({ side: "SELL" }, 800.4), -0.05, "a sale that got more");
  assert.equal(pct({ shown: null, last: 799.6 }, 800), 0.05, "no price from the page: the last one on the stream");
  assert.equal(pct({ type: "SL-M", side: "SELL", trigger: 790 }, 789.21), 0.1);
  assert.equal(pct({ shown: null, last: null }, 800), undefined, "no price known: not measured");
  assert.equal(pct({}, 840), undefined, "five percent away is another price, not slippage");
  assert.equal(pct({ mixed: true }, 800.4), undefined, "changed after it had filled in part");
  assert.equal(O.rowOf(order({ exchange: "NFO" }), /** @type {any} */ ({ qty: 10, price: 800.4 })), null);
  // a limit that could fill at once is held against the price shown; one left waiting is a row of its own kind
  assert.deepEqual([must(O.rowOf(order({ type: "LIMIT", limit: 801 }), /** @type {any} */ ({ qty: 1, price: 800.8 }))).kind, pct({ type: "LIMIT", limit: 801 }, 800.8)], ["limit", 0.1]);
  assert.equal(must(O.rowOf(order({ type: "LIMIT", limit: 795 }), /** @type {any} */ ({ qty: 1, price: 795 }))).kind, "waiting");
});

const rows = (/** @type {number} */ n, /** @type {number} */ pct, { days = 6, kind = "market", wave = 0 } = {}) => Array.from({ length: n }, (_, i) => ({ day: DAYS[i % days], min: 600 + (i % 4) * 60, side: i % 2 ? "SELL" : "BUY", kind, pct: pct + (i % 2 ? wave : -wave) }));

test("the measured figure replaces the assumed one from 30 orders over 5 sessions, inside its bounds, never below zero", () => {
  assert.equal(O.slippage(/** @type {any} */ (rows(29, 0.06))).usedPct, null);
  assert.equal(O.slippage(/** @type {any} */ (rows(60, 0.06, { days: 4 }))).usedPct, null, "four sessions are too few, however many orders");
  const s = O.slippage(/** @type {any} */ (rows(42, 0.06)));
  assert.equal(s.usedPct, 0.06);
  assert.equal(s.text, "measured on 42 of your own orders over 6 sessions");
  assert.match(O.slippage(/** @type {any} */ (rows(12, 0.06, { days: 3 }))).text, /^assumed; 12 of the 30 real orders and 3 of the 5 sessions/);
  assert.equal(O.slippage(/** @type {any} */ (rows(40, 0.9))).usedPct, O.RULE.max);
  assert.equal(O.slippage(/** @type {any} */ (rows(40, -0.2))).usedPct, O.RULE.min, "orders that filled better than shown never make a trade free");
  // a lower cost makes every plan look better: it is believed only as far as the orders prove it
  const day = (/** @type {number} */ d, /** @type {number} */ pct) => rows(8, pct).map((r) => ({ ...r, day: DAYS[d] }));
  const unsure = O.slippage(/** @type {any} */ ([0.09, -0.07, 0.08, -0.06, 0.02].flatMap((p, d) => day(d, p))));
  assert.ok(/** @type {NonNullable<typeof unsure.avgPct>} */ (unsure.avgPct) < COSTS.SLIP_PCT);
  assert.equal(unsure.usedPct, COSTS.SLIP_PCT);
  // resting limits are shown and not counted
  const w = O.slippage(/** @type {any} */ ([...rows(30, 0.05), ...rows(50, 0, { kind: "waiting" })]));
  assert.deepEqual([w.n, w.usedPct, w.waiting.n], [30, 0.05, 50]);
  assert.deepEqual(
    w.byType.map((x) => x.id),
    ["waiting", "market"]
  );
  assert.equal(
    w.bySide.reduce((a, x) => a + x.n, 0),
    30
  );
  assert.ok(w.byTime.length >= 2);
});

test("the costs of every engine follow the measured figure, and say where it comes from", () => {
  const base = COSTS.roundTripPct();
  assert.deepEqual(COSTS.slipSource(), { pct: 0.02, measured: false, text: "assumed" });
  const days = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`2026-11-${String(i + 1).padStart(2, "0")}`, [100, 60, 50, 40, 35, i % 2 ? 6 : 8]]));
  const was = CP.trustOf(days);
  COSTS.useSlip(0.07, "measured on 42 of your own orders over 6 sessions");
  assert.ok(Math.abs(COSTS.roundTripPct() - base - 0.1) < 0.0011);
  assert.match(COSTS.slipSource().text, /42 of your own orders/);
  assert.equal(require("../market/edge").KINDS.day.costPct, COSTS.roundTripPct());
  assert.equal(require("../market/daypicks").COST_PCT, COSTS.roundTripPct());
  assert.equal(require("../market/replay").defaultCostPct(), COSTS.roundTripPct());
  // the live call's own record pays the difference on the same legs: 0.05% on the entry, and again where it left at market
  const now = CP.trustOf(days);
  assert.equal(was.net, 0.07);
  assert.equal(now.net, 0); // 0.07 − 0.05 × (2 − 0.6)
  COSTS.useSlip(null);
  assert.equal(CP.trustOf(days).net, 0.07);
});

const fill = (/** @type {string} */ id, /** @type {string} */ orderId, /** @type {string} */ side, /** @type {number} */ qty, /** @type {number} */ price, /** @type {number} */ ms, o = {}) => ({ id, orderId, exchange: "NSE", symbol: "SBIN", side, qty, price, at: ms, product: "MIS", source: "kite", ...o });

test("orders and the journal's fills meet: measured, kept, used by the costs, and there again after a restart", () => {
  const docs = docsIn();
  docs.write(SLIP, { rows: [{ paper: true, pct: 5 }], n: 0, slipPct: 0.09 }); // what the shots alone had made of it
  const journal = new TradeJournal(docs);
  const clock = { t: at(DAYS[5], "15:00") };
  const plan = { grade: "B", setup: { id: "orb", name: "Opening range break" }, plan: { side: "long" } };
  const f = new RealFeedback({ docs, journal, planOf: () => plan, now: () => clock.t, log: quiet });
  assert.equal(COSTS.slipPct(), 0.02);
  const fills = [];
  let id = 0;
  for (const day of DAYS)
    for (let k = 0; k < 4; k += 1) {
      const t = at(day, `1${k}:05`);
      const [a, b] = [`e${(id += 1)}`, `x${id}`];
      f.sent(order({ id: a, at: t, opens: true, shown: 800, last: 799 }));
      f.sent(order({ id: b, at: t + 600000, side: "SELL", shown: null, last: 810 }));
      // two fills of one order: the average counts, once
      fills.push(fill(`${a}-1`, a, "BUY", 60, 800.4, t + 1000), fill(`${a}-2`, a, "BUY", 40, 800.4, t + 2000), fill(b, b, "SELL", 100, 809.595, t + 601000));
    }
  journal.add(fills, "kite");
  const v = f.refresh();
  assert.deepEqual([v.slippage.n, v.slippage.sessions, v.slippage.usedPct, v.slippage.measured], [48, 6, 0.05, true]);
  assert.equal(COSTS.slipPct(), 0.05);
  assert.equal(docs.read(SLIP).slipPct, 0.05, "what the evening's own processes read");
  assert.equal(docs.read(SLIP).rows.length, 1, "the shots' own fills stay");
  assert.equal(docs.read(DOC).slip.n, 48);
  // the trades, after charges, under the plan's grade and set-up; judged by whole sessions and not proven in six
  const t = v.trades;
  assert.deepEqual([t.all.n, t.all.sessions, t.all.wonPct, t.all.proof], [24, 6, 100, "not proven"]);
  assert.ok(/** @type {NonNullable<typeof t.all.avgPct>} */ (t.all.avgPct) > 1 && /** @type {NonNullable<typeof t.all.avgPct>} */ (t.all.avgPct) < 1.15);
  assert.deepEqual([t.byGrade[0].id, t.byGrade[0].n, t.bySetup[0].label], ["B", 24, "Opening range break"]);
  assert.match(f.line({ grade: "B", setup: "orb" }), /^Your own trades, Opening range break: 24 trades over 6 sessions made 1\.\d\d% each after charges\. Not proven yet\.$/);
  assert.match(f.line({ grade: "B", setup: "vwap" }), /^Your own trades, grade B: 24 trades/);
  assert.match(f.line(/** @type {any} */ ({ grade: "A" })), /^Your own trades: 24 trades/);
  // a restart starts with the kept figure, before anything is measured again
  COSTS.useSlip(null);
  new RealFeedback({ docs, journal, now: () => clock.t, log: quiet });
  assert.equal(COSTS.slipPct(), 0.05);
  // too old to count: the assumed figure is back
  clock.t += 260 * 86400000;
  assert.equal(f.refresh().slippage.usedPct, null);
  assert.equal(COSTS.slipPct(), 0.02);
  assert.equal(docs.items("own_orders").length, 0);
});

test("no trade yet: nothing is said; a hand-typed fill is never a real one", () => {
  const docs = docsIn();
  const journal = new TradeJournal(docs);
  const f = new RealFeedback({ docs, journal, now: () => at(DAYS[5]), log: quiet });
  assert.equal(f.line(/** @type {any} */ ({ grade: "A" })), "");
  f.sent(order({ id: "m1" }));
  journal.add([fill("m", "m1", "BUY", 10, 801, at(DAYS[0]), { source: "manual" })], "kite");
  assert.equal(f.refresh().slippage.n, 0);
  assert.match(f.view().trades.all.text, /no finished trade yet/);
});

test("a stop moved or placed in Kite is measured at the trigger it had when it fired", () => {
  const docs = docsIn();
  const journal = new TradeJournal(docs);
  const f = new RealFeedback({ docs, journal, now: () => at(DAYS[1]), log: quiet });
  const kite = (/** @type {string} */ id, /** @type {number} */ trigger, o = {}) => ({ order_id: id, status: "COMPLETE", order_type: "SL-M", trigger_price: trigger, transaction_type: "SELL", tradingsymbol: "SBIN", exchange: "NSE", product: "MIS", quantity: 10, ...o });
  f.sent(order({ id: "s1", type: "SL-M", side: "SELL", trigger: 790 }));
  f.noteOrder(kite("s1", 795));
  f.noteOrder(kite("s2", 700));
  f.noteOrder(kite("s3", 0));
  f.noteOrder(kite("s4", 700, { status: "CANCELLED" }));
  f.noteOrder(/** @type {any} */ ({ order_id: "m9", status: "COMPLETE", order_type: "MARKET", trigger_price: 0 }));
  journal.add([fill("1", "s1", "SELL", 10, 794.2, at(DAYS[0], "11:00")), fill("2", "s2", "SELL", 10, 699.3, at(DAYS[1]))], "kite");
  const s = f.refresh().slippage;
  assert.deepEqual([s.n, s.byType[0].id, s.avgPct], [2, "stop", 0.101]);
});

/* ------------------------------------------------------------------ the order path */
function desk() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-svc-"));
  const store = { data: { trading: { enabled: true, maxQty: 1000, maxValue: 1e7, protection: 2, shield: { on: false } } }, update: (/** @type {any} */ fn) => fn(store.data) };
  /**
   * @type {import("../trading/service").Sent[]}
   */
  const sent = [];
  const json = (/** @type {any} */ data) => ({ ok: true, status: 200, json: async () => ({ status: "success", data }), text: async () => "" });
  let n = 0;
  /**
   * @type {any}
   */
  const book = [];
  /**
   * @type {any}
   */
  const net = [];
  const fetchImpl = async (/** @type {any} */ url, /** @type {any} */ init = {}) => {
    const p = new URL(url).pathname;
    if ((init.method || "GET") === "GET") return json(p === "/orders" ? book : p === "/portfolio/positions" ? { net, day: net } : p === "/user/margins" ? { equity: { net: 1e6, available: {}, utilised: {} } } : []);
    n += 1;
    return json({ order_id: init.method === "PUT" ? p.split("/").pop() : `Z${n}` });
  };
  const market = { kiteAuth: () => ({ apiKey: "k", accessToken: "t", apiSecret: "s" }), kiteState: () => ({ connected: true }), forgetSession() {}, _liveQuote: (/** @type {string} */ s) => ({ last: s === "SBIN" ? 801 : 0 }), quotes: async () => ({ quotes: {} }) };
  const svc = new TradingService({ dir, store: /** @type {any} */ (store), market: /** @type {any} */ (market), fetchImpl, now: () => at(DAYS[0], "11:00"), log: quiet, gapMs: 0 });
  svc.onSent = (o) => sent.push(o);
  return { svc, sent, book, net };
}

test("every order sent notes the price shown at the press and the stream's last; a fault in the note never reaches the order", async () => {
  const d = desk();
  const ref = (/** @type {string} */ k) => `own-ref-${k}-0001`;
  const r = await d.svc.place({ confirm: true, clientRef: ref("a"), exchange: "NSE", symbol: "SBIN", side: "BUY", product: "MIS", type: "MARKET", quantity: 5, refPrice: 800.5 }, "t");
  assert.deepEqual(d.sent, [{ id: r.orderId, at: at(DAYS[0], "11:00"), exchange: "NSE", symbol: "SBIN", side: "BUY", product: "MIS", type: "MARKET", qty: 5, limit: null, trigger: null, shown: 800.5, last: 801, opens: true }]);
  // an after-market order fills tomorrow: not measured
  await d.svc.place({ confirm: true, clientRef: ref("b"), exchange: "NSE", symbol: "SBIN", side: "BUY", product: "CNC", type: "LIMIT", price: 790, quantity: 5, variety: "amo", refPrice: 800 }, "t");
  assert.equal(d.sent.length, 1);
  // an exit has the stream's price; a waiting order moved is measured at its new price
  d.net.push({ tradingsymbol: "SBIN", exchange: "NSE", product: "MIS", quantity: 5, average_price: 800, last_price: 801, buy_quantity: 5, sell_quantity: 0 });
  await d.svc.exit({ confirm: true, clientRef: ref("c"), exchange: "NSE", symbol: "SBIN", product: "MIS" }, "t");
  assert.deepEqual([d.sent[1].side, d.sent[1].shown, d.sent[1].last, d.sent[1].opens], ["SELL", null, 801, false]);
  d.book.push({
    order_id: "250099",
    status: "OPEN",
    variety: "regular",
    exchange: "NSE",
    tradingsymbol: "INFY",
    transaction_type: "BUY",
    order_type: "LIMIT",
    product: "MIS",
    validity: "DAY",
    quantity: 5,
    pending_quantity: 5,
    filled_quantity: 0,
    price: 1400,
    trigger_price: 0,
    average_price: 0,
    order_timestamp: "2026-12-21 10:00:00",
    tag: "",
  });
  await d.svc.modify("regular", "250099", { confirm: true, clientRef: ref("d"), price: 1390 }, "t");
  assert.deepEqual([d.sent[2].id, d.sent[2].limit, d.sent[2].type], ["250099", 1390, "LIMIT"]);
  d.svc.onSent = () => {
    throw new Error("the record could not be written");
  };
  const ok = await d.svc.place({ confirm: true, clientRef: ref("e"), exchange: "NSE", symbol: "INFY", side: "BUY", product: "MIS", type: "LIMIT", price: 1400, quantity: 5 }, "t");
  assert.ok(ok.orderId);
});
